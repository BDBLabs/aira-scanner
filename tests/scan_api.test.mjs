import assert from 'node:assert/strict';
import test from 'node:test';

import handler from '../api/scan.js';
import { runLLM } from '../lib/llm.js';


const PROVIDER_ENV = [
  'AIRA_NVIDIA_API_KEY', 'NVIDIA_API_KEY',
  'AIRA_GROQ_API_KEY', 'GROQ_API_KEY',
  'AIRA_GEMINI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY',
  'AIRA_OPENROUTER_API_KEY', 'OPENROUTER_API_KEY',
  'AIRA_OLLAMA_MODEL', 'OLLAMA_MODEL',
  'AIRA_OLLAMA_HOST', 'OLLAMA_HOST'
];


async function withEnvironment(values, callback) {
  const previous = Object.fromEntries(PROVIDER_ENV.map(key => [key, process.env[key]]));
  PROVIDER_ENV.forEach(key => delete process.env[key]);
  Object.assign(process.env, values);
  try {
    return await callback();
  } finally {
    PROVIDER_ENV.forEach(key => delete process.env[key]);
    Object.entries(previous).forEach(([key, value]) => {
      if (value !== undefined) process.env[key] = value;
    });
  }
}


async function withFetchRecorder(callback) {
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    requests.push(href);
    if (href.endsWith('/api/tags')) {
      return { ok: true, json: async () => ({ models: [{ name: 'local-model' }] }) };
    }
    if (href.endsWith('/api/chat')) {
      return { ok: true, json: async () => ({ message: { content: '{"ok":true}' } }) };
    }
    return { ok: true, json: async () => ({ choices: [{ message: { content: '{"ok":true}' } }] }) };
  };
  try {
    await callback();
  } finally {
    globalThis.fetch = originalFetch;
  }
  return requests;
}


function fakeResponse() {
  return {
    statusCode: null,
    body: null,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    end() { return this; }
  };
}


test('public scan route rejects a caller-supplied baseUrl without making any request', async () => {
  const res = fakeResponse();
  const requests = await withFetchRecorder(() => withEnvironment(
    { AIRA_OLLAMA_MODEL: 'local-model' },
    () => handler({
      method: 'POST',
      body: { provider: 'ollama', baseUrl: 'http://169.254.169.254/latest', prompt: 'Return JSON.' }
    }, res)
  ));

  assert.equal(res.statusCode, 400);
  assert.match(res.body.error.message, /baseUrl is not accepted/);
  assert.deepEqual(requests, []);
});


test('public scan route rejects an unknown provider name', async () => {
  const res = fakeResponse();
  const requests = await withFetchRecorder(() => handler({
    method: 'POST',
    body: { provider: 'http://attacker.example', prompt: 'Return JSON.' }
  }, res));

  assert.equal(res.statusCode, 400);
  assert.match(res.body.error.message, /Unsupported provider/);
  assert.deepEqual(requests, []);
});


test('auto scan only contacts the Ollama host set in server configuration', async () => {
  const res = fakeResponse();
  const requests = await withFetchRecorder(() => withEnvironment(
    { AIRA_OLLAMA_MODEL: 'local-model', AIRA_OLLAMA_HOST: 'http://ollama.internal:11434/' },
    () => handler({ method: 'POST', body: { provider: 'auto', prompt: 'Return JSON.' } }, res)
  ));

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.provider, 'ollama');
  assert.ok(requests.length > 0);
  for (const url of requests) {
    assert.ok(url.startsWith('http://ollama.internal:11434/'), `unexpected request to ${url}`);
  }
});


test('named provider scan goes only to that provider\'s fixed endpoint', async () => {
  const res = fakeResponse();
  const requests = await withFetchRecorder(() => withEnvironment(
    { NVIDIA_API_KEY: 'test-key' },
    () => handler({ method: 'POST', body: { provider: 'nvidia', prompt: 'Return JSON.' } }, res)
  ));

  assert.equal(res.statusCode, 200);
  assert.deepEqual(requests, ['https://integrate.api.nvidia.com/v1/chat/completions']);
});


test('runLLM refuses a baseUrl option instead of silently using or ignoring it', async () => {
  await assert.rejects(
    runLLM({ provider: 'ollama', prompt: 'Return JSON.', baseUrl: 'http://example.invalid' }),
    /cannot be passed to runLLM/
  );
});
