"""The JS/TS checker's AST checks need esprima; a clean install must provide it.

Before Dec 2026 esprima was imported but not declared, so every JS file on a
clean install ran on the lexical fallback and was reported as partial.
"""

import re
import tempfile
import unittest
from pathlib import Path

from aira.scanner import AIRAScanner

CLI_DIR = Path(__file__).resolve().parents[1]


class JsParserDependencyTests(unittest.TestCase):
    def test_esprima_is_a_declared_dependency(self):
        pyproject = (CLI_DIR / "pyproject.toml").read_text(encoding="utf-8")
        block = re.search(r"^dependencies = \[(.*?)^\]", pyproject, re.S | re.M)
        self.assertIsNotNone(block)
        self.assertRegex(block.group(1), r'"esprima[=<>~!]')

    def test_homebrew_formula_installs_esprima(self):
        formula = next((CLI_DIR.parent / "Formula").glob("*.rb")).read_text(encoding="utf-8")
        self.assertIn('resource "esprima"', formula)
        self.assertIn('resource("esprima")', formula)

    def test_plain_javascript_is_parsed_not_lexical_fallback(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            target = Path(tmpdir) / "sample.js"
            target.write_text(
                "async function save(record) {\n"
                "  try {\n"
                "    await db.insert(record);\n"
                "  } catch (err) {\n"
                "    console.log(err);\n"
                "  }\n"
                "}\n",
                encoding="utf-8",
            )
            result = AIRAScanner(str(target)).scan(mode="static")
        artifact = result.metadata["artifacts"][0]
        self.assertEqual(artifact["parser"], "esprima")
        self.assertEqual(artifact["status"], "analyzed")
        self.assertTrue(any(f["check_id"] == "C03" for f in result.findings))


if __name__ == "__main__":
    unittest.main()
