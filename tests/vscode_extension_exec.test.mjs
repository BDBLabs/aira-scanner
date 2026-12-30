import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import Module from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const EXTENSION_PATH = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../CLI/vscode-extension/src/extension.js');
const MANIFEST_PATH = path.resolve(path.dirname(EXTENSION_PATH), '../package.json');


function makeVscodeStub({ workspacePath, activeFile, settings }) {
  const messages = [];
  return {
    messages,
    module: {
      DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2 },
      StatusBarAlignment: { Left: 1 },
      ProgressLocation: { Notification: 15 },
      Range: class {},
      Diagnostic: class {},
      Uri: { file: p => ({ fsPath: p }) },
      languages: { createDiagnosticCollection: () => ({ clear() {}, set() {}, dispose() {} }) },
      commands: { registerCommand: () => ({}), executeCommand() {} },
      window: {
        activeTextEditor: activeFile ? { document: { uri: { fsPath: activeFile } } } : undefined,
        createOutputChannel: () => ({ appendLine: line => messages.push(line) }),
        createStatusBarItem: () => ({ show() {} }),
        showWarningMessage: () => Promise.resolve(),
        showErrorMessage: () => Promise.resolve(),
        showInformationMessage: () => Promise.resolve(),
        withProgress: (_opts, task) => task()
      },
      workspace: {
        workspaceFolders: workspacePath ? [{ uri: { fsPath: workspacePath } }] : [],
        getConfiguration: () => ({ get: (key, fallback) => (key in settings ? settings[key] : fallback) })
      }
    }
  };
}


function loadExtension(vscodeModule) {
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'vscode') return vscodeModule;
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[EXTENSION_PATH];
    return require(EXTENSION_PATH);
  } finally {
    Module._load = originalLoad;
  }
}


async function runScan({ mode, workspacePath, activeFile, settings }) {
  const stub = makeVscodeStub({ workspacePath, activeFile, settings });
  const extension = loadExtension(stub.module);
  extension.activate({ subscriptions: [] });

  const childProcess = require('child_process');
  const originalExecFile = childProcess.execFile;
  const originalExec = childProcess.exec;
  const calls = [];
  childProcess.exec = () => { throw new Error('exec (shell string) must not be used'); };
  childProcess.execFile = (file, args, options, callback) => {
    calls.push({ file, args, options });
    callback(null, '', '');
  };
  try {
    await extension.scanTarget(mode);
  } finally {
    childProcess.execFile = originalExecFile;
    childProcess.exec = originalExec;
  }
  return calls;
}


test('workspace scan passes a hostile folder name as a single argument with no shell', async () => {
  const hostile = path.join(os.tmpdir(), 'repo"; touch /tmp/aira-pwned; echo "$(id)`id`');
  const calls = await runScan({
    mode: 'workspace',
    workspacePath: hostile,
    settings: { pythonPath: 'python3', excludeDirs: ['node_modules', 'x"; rm -rf ~; "'] }
  });

  assert.equal(calls.length, 1);
  const [{ file, args, options }] = calls;
  assert.equal(file, 'python3');
  assert.equal(options.shell, false);
  assert.equal(options.cwd, hostile);
  assert.equal(args[3], hostile);
  assert.deepEqual(args.slice(0, 3), ['-m', 'aira.cli', 'scan']);
  assert.deepEqual(args.slice(-2), ['--exclude', 'node_modules,x"; rm -rf ~; "']);
  assert.ok(args.every(arg => typeof arg === 'string'));
});


test('file scan runs from the file\'s folder and leaves out --exclude when none is set', async () => {
  const filePath = path.join(os.tmpdir(), 'my project', 'app.py');
  const calls = await runScan({
    mode: 'file',
    activeFile: filePath,
    settings: { pythonPath: '/opt/my python/bin/python3', excludeDirs: [] }
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, '/opt/my python/bin/python3');
  assert.equal(calls[0].options.cwd, path.dirname(filePath));
  assert.equal(calls[0].args[3], filePath);
  assert.ok(!calls[0].args.includes('--exclude'));
});


test('the interpreter path setting cannot be set by an opened workspace', () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  assert.equal(manifest.contributes.configuration.properties['aira.pythonPath'].scope, 'machine');
});


test('extension source no longer builds a shell command string', () => {
  const source = fs.readFileSync(EXTENSION_PATH, 'utf8');
  assert.doesNotMatch(source, /\bexec\(/);
  assert.match(source, /execFile\(/);
});
