"""Network-free unit checks for the disposable runtime runner's state assertions."""

import contextlib
import importlib.util
from io import StringIO
from pathlib import Path
import unittest
from unittest.mock import patch


RUNNER_PATH = Path(__file__).with_name("test_alano_help_offer_runtime.py")
SPEC = importlib.util.spec_from_file_location("alano_help_offer_runtime", RUNNER_PATH)
runner = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runner)


def snapshot(actions=None, *, request_status="open", connections=None, conversations=None):
    return {
        "actions": list(actions or []),
        "requests": [{"id": "request-1", "user_id": "owner-1", "status": request_status}],
        "connections": list(connections or []),
        "help_conversations": list(conversations or []),
    }


def action(action_name, response=None):
    return {"user_id": "helper-1", "request_id": "request-1",
            "action": action_name, "requester_response": response}


class LifecycleSnapshotTests(unittest.TestCase):
    def test_insert_requires_exact_new_action_and_unchanged_related_state(self):
        before = snapshot()
        after = snapshot([action("offered")])
        runner.verify_action_write("insert", before, after, "helper-1", "request-1",
                                   "offered", expected_new_row=True)

    def test_update_requires_exact_transition_and_preserves_other_state(self):
        before = snapshot([action("passed")])
        after = snapshot([action("offered")])
        runner.verify_action_write("update", before, after, "helper-1", "request-1", "offered")

    def test_unchanged_row_does_not_count_as_a_successful_insert(self):
        before = snapshot()
        with contextlib.redirect_stdout(StringIO()), self.assertRaises(SystemExit):
            runner.verify_action_write("zero-row", before, before, "helper-1", "request-1",
                                       "offered", expected_new_row=True)

    def test_request_connection_or_conversation_side_effect_fails_snapshot_assertion(self):
        before = snapshot([action("offered")])
        after = snapshot([action("offered")], connections=[{"id": "unexpected", "status": "accepted"}])
        with contextlib.redirect_stdout(StringIO()), self.assertRaises(SystemExit):
            runner.verify_action_write("unexpected-side-effect", before, after,
                                       "helper-1", "request-1", "offered")

    def test_http_204_with_zero_rows_is_reported_as_noop_not_successful_mutation(self):
        baseline = snapshot([action("offered")])
        runner.FIXTURE_DB_ENV = object()
        runner.FIXTURE_SCOPE = (["owner-1", "helper-1"], ["request-1"])
        output = StringIO()
        with patch.object(runner, "fixture_lifecycle_snapshot", side_effect=[baseline, baseline]), \
             patch.object(runner, "call", return_value=(204, b"")), \
             contextlib.redirect_stdout(output):
            runner.expect_no_mutation("unauthorised PATCH", "/rest/v1/help_request_actions", "token", {})
        self.assertIn("HTTP 204 changed zero rows", output.getvalue())
        self.assertIn("not an authorised mutation", output.getvalue())

    def test_http_500_is_never_an_expected_denial_or_noop(self):
        baseline = snapshot()
        runner.FIXTURE_DB_ENV = object()
        runner.FIXTURE_SCOPE = (["owner-1", "helper-1"], ["request-1"])
        with patch.object(runner, "fixture_lifecycle_snapshot", return_value=baseline), \
             patch.object(runner, "call", return_value=(500, b"")), \
             contextlib.redirect_stdout(StringIO()), self.assertRaises(SystemExit):
            runner.expect_no_mutation("server failure", "/rest/v1/help_request_actions", "token", {})


if __name__ == "__main__":
    unittest.main()
