"""Regression tests for C13 and C06 false positives found in the Dec 2026 self-scan.

Each class pairs cases that must stop firing with cases that must keep firing,
so the narrowing cannot hide real findings.
"""

import tempfile
import unittest
from pathlib import Path

from aira.scanner import AIRAScanner


def _findings_for(code: str, check_id: str, suffix: str = ".py"):
    with tempfile.TemporaryDirectory() as tmpdir:
        target = Path(tmpdir) / f"sample{suffix}"
        target.write_text(code, encoding="utf-8")
        result = AIRAScanner(str(target)).scan(mode="static")
    return [finding for finding in result.findings if finding["check_id"] == check_id]


class ConfidenceMisrepresentationNarrowingTests(unittest.TestCase):
    # ── must no longer fire ──────────────────────────────────────
    def test_resolve_of_a_path_is_not_c13(self):
        findings = _findings_for(
            "from pathlib import Path\n"
            "def _resolve_ui_dir(base):\n"
            "    return Path(base) / 'ui'\n",
            "C13",
        )
        self.assertEqual(findings, [])

    def test_resolve_of_environment_setting_is_not_c13(self):
        findings = _findings_for(
            "import os\n"
            "def _resolve_environment():\n"
            "    return os.getenv('APP_ENV', 'production')\n",
            "C13",
        )
        self.assertEqual(findings, [])

    def test_generate_of_an_identifier_is_not_c13(self):
        findings = _findings_for(
            "import uuid\n"
            "def _generate_event_id():\n"
            "    return str(uuid.uuid4())\n",
            "C13",
        )
        self.assertEqual(findings, [])

    def test_resolver_factory_is_not_c13(self):
        findings = _findings_for(
            "def get_tenant_resolver(app):\n"
            "    return app.state.resolver\n",
            "C13",
        )
        self.assertEqual(findings, [])

    def test_function_that_returns_no_value_is_not_c13(self):
        findings = _findings_for(
            "def evaluate_alerts(alerts):\n"
            "    for alert in alerts:\n"
            "        if alert.muted:\n"
            "            return\n"
            "        alert.fire()\n"
            "    return None\n",
            "C13",
        )
        self.assertEqual(findings, [])

    # ── must keep firing ─────────────────────────────────────────
    def test_resolve_of_a_decision_still_fires(self):
        findings = _findings_for(
            "def resolve_final_decision(votes):\n"
            "    return max(votes, key=votes.count)\n",
            "C13",
        )
        self.assertEqual(len(findings), 1)

    def test_generate_of_an_explanation_still_fires(self):
        findings = _findings_for(
            "def generate_explanation(model, case):\n"
            "    return model.explain(case)\n",
            "C13",
        )
        self.assertEqual(len(findings), 1)

    def test_bare_generate_still_fires(self):
        findings = _findings_for(
            "async def generate(prompt):\n"
            "    return await llm.complete(prompt)\n",
            "C13",
        )
        self.assertEqual(len(findings), 1)

    def test_predict_without_confidence_still_fires(self):
        findings = _findings_for(
            "def predict_risk(features):\n"
            "    return model.predict(features)\n",
            "C13",
        )
        self.assertEqual(len(findings), 1)

    def test_predict_with_confidence_still_passes(self):
        findings = _findings_for(
            "def predict_risk(features):\n"
            "    return {'label': model.predict(features), 'confidence': 0.7}\n",
            "C13",
        )
        self.assertEqual(findings, [])


class AmbiguousReturnNarrowingTests(unittest.TestCase):
    # ── must no longer fire ──────────────────────────────────────
    def test_procedure_annotated_none_with_bare_returns_is_not_c06(self):
        findings = _findings_for(
            "def flush(queue) -> None:\n"
            "    if not queue:\n"
            "        return\n"
            "    if queue.closed:\n"
            "        return\n"
            "    queue.drain()\n",
            "C06",
        )
        self.assertEqual(findings, [])

    def test_async_procedure_annotated_none_is_not_c06(self):
        findings = _findings_for(
            "async def stop(self) -> None:\n"
            "    if self.task is None:\n"
            "        return None\n"
            "    if self.task.done():\n"
            "        return\n"
            "    self.task.cancel()\n",
            "C06",
        )
        self.assertEqual(findings, [])

    # ── must keep firing ─────────────────────────────────────────
    def test_unannotated_none_returns_still_fire(self):
        findings = _findings_for(
            "def load(key):\n"
            "    if key is None:\n"
            "        return None\n"
            "    try:\n"
            "        return store[key]\n"
            "    except KeyError:\n"
            "        return None\n",
            "C06",
        )
        self.assertEqual(len(findings), 1)

    def test_optional_annotation_still_fires(self):
        findings = _findings_for(
            "from typing import Optional\n"
            "def load(key) -> Optional[dict]:\n"
            "    if key is None:\n"
            "        return None\n"
            "    if key not in store:\n"
            "        return None\n"
            "    return store[key]\n",
            "C06",
        )
        self.assertEqual(len(findings), 1)

    def test_none_annotation_that_also_returns_a_value_still_fires(self):
        findings = _findings_for(
            "def load(key) -> None:\n"
            "    if key is None:\n"
            "        return None\n"
            "    if key not in store:\n"
            "        return None\n"
            "    return store[key]\n",
            "C06",
        )
        self.assertEqual(len(findings), 1)


if __name__ == "__main__":
    unittest.main()
