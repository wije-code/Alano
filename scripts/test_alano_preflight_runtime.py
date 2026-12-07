import sys
import unittest
from pathlib import Path
import hashlib
import stat
import tempfile
from datetime import datetime, timedelta, timezone

sys.path.insert(0, str(Path(__file__).resolve().parent))
from run_alano_local_preflight import (  # noqa: E402
    DB_CONTAINER,
    DB_VOLUME,
    EVIDENCE_LOGS,
    NETWORK,
    PROJECT,
    REST_CONTAINER,
    STAGING_DB_CONTAINER,
    STAGING_DB_ID,
    STAGING_NETWORK,
    STAGING_VOLUME,
    RuntimeEvidenceError,
    _write_log,
    make_attestation,
    issue_runtime_attestation,
    valid_attestation,
    validate_runtime_attestation,
    validate_runtime_inspections,
    verify_help_offer_proposal_hash,
)


def container(name, project, service, network, container_id, *, env=None):
    return {
        "Name": f"/{name}",
        "Id": container_id,
        "Config": {
            "Labels": {
                "com.docker.compose.project": project,
                "com.docker.compose.service": service,
            },
            "Env": env or [],
        },
        "State": {"Status": "running", "Health": {"Status": "healthy"}},
        "NetworkSettings": {"Networks": {network: {}}},
        "Mounts": [],
    }


def good_inspections():
    rest = container(
        REST_CONTAINER, PROJECT, "rest", NETWORK, "a" * 64,
        env=[
            "PGRST_DB_SCHEMAS=public,graphql_public",
            "PGRST_DB_EXTRA_SEARCH_PATH=public",
            "UNRELATED_SECRET=never-display-this",
        ],
    )
    db = container(DB_CONTAINER, PROJECT, "db", NETWORK, "b" * 64)
    db["Mounts"] = [{"Destination": "/var/lib/postgresql/data", "Name": DB_VOLUME}]
    network = {
        "Name": NETWORK,
        "Driver": "bridge",
        "Labels": {"com.docker.compose.project": PROJECT},
    }
    volume = {"Name": DB_VOLUME, "Labels": {"com.docker.compose.project": PROJECT}}
    staging = container(
        STAGING_DB_CONTAINER,
        "alano-local-supabase-test",
        None,
        STAGING_NETWORK,
        STAGING_DB_ID,
    )
    staging["Mounts"] = [{"Destination": "/var/lib/postgresql/data", "Name": STAGING_VOLUME}]
    return {"rest": rest, "db": db, "network": network, "volume": volume, "staging_db": staging}


class RuntimePreflightEvidenceTests(unittest.TestCase):
    def validate(self, objects):
        return validate_runtime_inspections(**objects)

    def test_approved_live_configuration_produces_attestation(self):
        evidence = self.validate(good_inspections())
        self.assertEqual(evidence["pgrst_db_schemas"], "public,graphql_public")
        self.assertEqual(evidence["pgrst_db_extra_search_path"], "public")
        issued, digest = issue_runtime_attestation(evidence)
        self.assertTrue(valid_attestation(digest))
        self.assertTrue(validate_runtime_attestation(issued, digest))

    def test_missing_runtime_configuration_is_blocked(self):
        objects = good_inspections()
        objects["rest"]["Config"]["Env"] = ["PGRST_DB_EXTRA_SEARCH_PATH=public"]
        with self.assertRaisesRegex(RuntimeEvidenceError, "schema list is missing"):
            self.validate(objects)
        objects = good_inspections()
        objects["rest"]["Config"]["Env"] = ["PGRST_DB_SCHEMAS=public,graphql_public"]
        with self.assertRaisesRegex(RuntimeEvidenceError, "extra search path is missing"):
            self.validate(objects)

    def test_ambiguous_duplicate_runtime_configuration_is_blocked(self):
        objects = good_inspections()
        objects["rest"]["Config"]["Env"].append("PGRST_DB_SCHEMAS=public")
        with self.assertRaisesRegex(RuntimeEvidenceError, "schema list is missing, ambiguous, or differs"):
            self.validate(objects)

    def test_unexpected_schema_list_is_blocked(self):
        objects = good_inspections()
        objects["rest"]["Config"]["Env"][0] = "PGRST_DB_SCHEMAS=public,graphql_public,alano_private"
        with self.assertRaisesRegex(RuntimeEvidenceError, "schema list is missing, ambiguous, or differs"):
            self.validate(objects)

    def test_wrong_container_or_project_is_blocked(self):
        objects = good_inspections()
        objects["rest"]["Name"] = "/unrelated-rest"
        with self.assertRaisesRegex(RuntimeEvidenceError, "Unexpected container name"):
            self.validate(objects)
        objects = good_inspections()
        objects["rest"]["Config"]["Labels"]["com.docker.compose.project"] = "other-project"
        with self.assertRaisesRegex(RuntimeEvidenceError, "not labelled for the approved"):
            self.validate(objects)

    def test_missing_or_malformed_runtime_attestation_is_blocked(self):
        self.assertFalse(valid_attestation(None))
        self.assertFalse(valid_attestation(""))
        self.assertFalse(valid_attestation("approved"))

    def test_missing_mismatched_or_tampered_runtime_evidence_is_blocked(self):
        base = self.validate(good_inspections())
        issued, digest = issue_runtime_attestation(base)
        self.assertFalse(validate_runtime_attestation(None, digest))
        changed = dict(issued, pgrst_db_schemas="public,graphql_public,alano_private")
        self.assertFalse(validate_runtime_attestation(changed, digest))
        self.assertFalse(validate_runtime_attestation(issued, "0" * 64))

    def test_stale_runtime_attestation_is_blocked(self):
        now = datetime.now(timezone.utc)
        base = self.validate(good_inspections())
        issued, digest = issue_runtime_attestation(base, issued_at=now - timedelta(minutes=6))
        self.assertFalse(validate_runtime_attestation(issued, digest, now=now))

    def test_fresh_runtime_attestation_is_bound_to_project_and_container_identity(self):
        base = self.validate(good_inspections())
        issued, digest = issue_runtime_attestation(base)
        self.assertTrue(validate_runtime_attestation(issued, digest))
        wrong_project = dict(issued, compose_project="other-project")
        wrong_digest = make_attestation(wrong_project)
        self.assertFalse(validate_runtime_attestation(wrong_project, wrong_digest))
        wrong_rest_id = dict(issued, rest_container_id="bad")
        self.assertFalse(validate_runtime_attestation(wrong_rest_id, make_attestation(wrong_rest_id)))

    def test_preflight_uses_new_protected_log_and_never_overwrites_evidence(self):
        self.assertEqual(EVIDENCE_LOGS["preflight"].name, "preflight-runtime-attested-v3.log")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "preflight.log"
            _write_log(path, {"safe": "evidence"}, "attestation", 0, "read-only result", "preflight")
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            with self.assertRaises(FileExistsError):
                _write_log(path, {"safe": "replacement"}, "attestation", 0, "changed", "preflight")
            self.assertIn("read-only result", path.read_text(encoding="utf-8"))


class HelpOfferProposalHashTests(unittest.TestCase):
    filename = "202612030011_help_request_action_insert_rls_fix.sql"

    def test_manifest_digest_is_checked_against_file_bytes(self):
        content = b"review-only SQL bytes\n"
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            proposal = root / self.filename
            manifest = root / "approved.sha256"
            proposal.write_bytes(content)
            digest = hashlib.sha256(content).hexdigest()
            manifest.write_text(f"{digest}  {self.filename}\n", encoding="ascii")
            self.assertEqual(verify_help_offer_proposal_hash(proposal_path=proposal, manifest_path=manifest), digest)

    def test_malformed_digest_and_changed_bytes_fail_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            proposal = root / self.filename
            manifest = root / "approved.sha256"
            proposal.write_bytes(b"current bytes\n")
            manifest.write_text(f"{'a' * 63}  {self.filename}\n", encoding="ascii")
            with self.assertRaises(RuntimeEvidenceError):
                verify_help_offer_proposal_hash(proposal_path=proposal, manifest_path=manifest)
            manifest.write_text(f"{'a' * 64}  {self.filename}\n", encoding="ascii")
            with self.assertRaisesRegex(RuntimeEvidenceError, "do not match"):
                verify_help_offer_proposal_hash(proposal_path=proposal, manifest_path=manifest)


if __name__ == "__main__":
    unittest.main()
