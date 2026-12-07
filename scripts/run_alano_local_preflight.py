#!/usr/bin/env python3
"""Verify disposable local Docker runtime facts, attest them, then run read-only preflight.

This wrapper is required because PostgreSQL cannot inspect the environment of
the separate PostgREST process. It never prints or stores complete container
environment arrays. Only the two approved, non-secret PostgREST settings and
container/resource identities enter the local evidence log.
"""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone


PROJECT = "alano-schema-verify-20261202-compose"
NETWORK = f"{PROJECT}-net"
DB_VOLUME = f"{PROJECT}-db-data"
REST_CONTAINER = f"{PROJECT}-rest"
DB_CONTAINER = f"{PROJECT}-db"
STAGING_DB_CONTAINER = "supabase_db_alano-local-supabase-test"
STAGING_DB_ID = "049b38d1703b01e8e562452935539dd6459008ee08b6b87ef0d26fd075a6eaa1"
STAGING_NETWORK = "supabase_network_alano-local-supabase-test"
STAGING_VOLUME = "supabase_db_alano-local-supabase-test"
EXPECTED_SCHEMAS = "public,graphql_public"
EXPECTED_EXTRA_SEARCH_PATH = "public"
WORK_DIR = Path("/private/tmp/alano-schema-verify-20261202-compose")
EVIDENCE_LOGS = {
    "preflight": WORK_DIR / "preflight-runtime-attested-v3.log",
    "postflight": WORK_DIR / "postflight-runtime-attested-v4.log",
}
APPLY_LOG = WORK_DIR / "alano-migration-apply-20261202.log"
HELP_OFFER_PROPOSAL = Path(__file__).resolve().parents[1] / "supabase/proposals/202612030011_help_request_action_insert_rls_fix.sql"
HELP_OFFER_SHA256_FILE = HELP_OFFER_PROPOSAL.with_suffix(".sha256")
ATTESTATION_FIELDS = (
    "compose_project", "rest_container", "rest_container_id",
    "db_container", "db_container_id", "network", "db_volume",
    "pgrst_db_schemas", "pgrst_db_extra_search_path", "attested_at_utc",
    "staging_db_container_id", "staging_network", "staging_db_volume",
)


class RuntimeEvidenceError(RuntimeError):
    """Runtime identity/configuration did not meet the preflight contract."""


def verify_help_offer_proposal_hash(*, proposal_path: Path | None = None,
                                    manifest_path: Path | None = None) -> str:
    """Compare a strict SHA-256 manifest entry with the proposal's actual bytes."""
    proposal_path = proposal_path or HELP_OFFER_PROPOSAL
    manifest_path = manifest_path or HELP_OFFER_SHA256_FILE
    expected_filename = "202612030011_help_request_action_insert_rls_fix.sql"
    try:
        proposal_bytes = proposal_path.read_bytes()
        manifest = manifest_path.read_text(encoding="ascii")
    except OSError as exc:
        raise RuntimeEvidenceError("Approved help-offer SQL or SHA-256 manifest is unavailable.") from exc
    match = re.fullmatch(
        r"([0-9a-f]{64})  202612030011_help_request_action_insert_rls_fix\.sql\n",
        manifest,
    )
    if match is None or proposal_path.name != expected_filename:
        raise RuntimeEvidenceError("Help-offer SHA-256 manifest is malformed or names an unexpected file.")
    actual = hashlib.sha256(proposal_bytes).hexdigest()
    if actual != match.group(1):
        raise RuntimeEvidenceError("Help-offer SQL bytes do not match the approved SHA-256 manifest.")
    return actual


def _one_inspect(document: object, label: str) -> dict:
    if not isinstance(document, list) or len(document) != 1 or not isinstance(document[0], dict):
        raise RuntimeEvidenceError(f"Docker inspection did not return exactly one {label}.")
    return document[0]


def _network_names(resource: dict) -> list[str]:
    networks = resource.get("NetworkSettings", {}).get("Networks") or {}
    return sorted(networks.keys())


def _validate_container(resource: dict, *, name: str, service: str | None,
                        project: str, network: str, require_healthy: bool) -> None:
    labels = resource.get("Config", {}).get("Labels") or {}
    if resource.get("Name") != f"/{name}":
        raise RuntimeEvidenceError(f"Unexpected container name for {service}.")
    if labels.get("com.docker.compose.project") != project:
        raise RuntimeEvidenceError(f"{service} container is not labelled for the approved Compose project.")
    if service is not None and labels.get("com.docker.compose.service") != service:
        raise RuntimeEvidenceError(f"Unexpected Compose service label for {service}.")
    state = resource.get("State") or {}
    if state.get("Status") != "running":
        raise RuntimeEvidenceError(f"{service} container is not running.")
    if require_healthy and (state.get("Health") or {}).get("Status") != "healthy":
        raise RuntimeEvidenceError(f"{service} container is not healthy.")
    if _network_names(resource) != [network]:
        raise RuntimeEvidenceError(f"{service} container is not isolated to the approved network.")


def _environment_values(resource: dict, key: str) -> list[str]:
    env = resource.get("Config", {}).get("Env") or []
    return [entry.split("=", 1)[1] for entry in env
            if isinstance(entry, str) and entry.startswith(f"{key}=")]


def validate_runtime_inspections(*, rest: dict, db: dict, network: dict,
                                 volume: dict, staging_db: dict) -> dict:
    """Validate independently inspected Docker objects and return safe evidence."""
    _validate_container(rest, name=REST_CONTAINER, service="rest", project=PROJECT,
                        network=NETWORK, require_healthy=True)
    _validate_container(db, name=DB_CONTAINER, service="db", project=PROJECT,
                        network=NETWORK, require_healthy=True)

    schema_values = _environment_values(rest, "PGRST_DB_SCHEMAS")
    extra_values = _environment_values(rest, "PGRST_DB_EXTRA_SEARCH_PATH")
    if len(schema_values) != 1 or schema_values[0] != EXPECTED_SCHEMAS:
        raise RuntimeEvidenceError("PostgREST schema list is missing, ambiguous, or differs from the approved value.")
    if len(extra_values) != 1 or extra_values[0] != EXPECTED_EXTRA_SEARCH_PATH:
        raise RuntimeEvidenceError("PostgREST extra search path is missing, ambiguous, or differs from the approved value.")

    network_labels = network.get("Labels") or {}
    if network.get("Name") != NETWORK or network.get("Driver") != "bridge":
        raise RuntimeEvidenceError("Disposable Compose network identity or driver is unexpected.")
    if network_labels.get("com.docker.compose.project") != PROJECT:
        raise RuntimeEvidenceError("Disposable network is not labelled for the approved Compose project.")

    volume_labels = volume.get("Labels") or {}
    if volume.get("Name") != DB_VOLUME or volume_labels.get("com.docker.compose.project") != PROJECT:
        raise RuntimeEvidenceError("Disposable database volume identity is unexpected.")
    db_mounts = [mount for mount in db.get("Mounts", [])
                 if mount.get("Destination") == "/var/lib/postgresql/data"]
    if len(db_mounts) != 1 or db_mounts[0].get("Name") != DB_VOLUME:
        raise RuntimeEvidenceError("Disposable Postgres is not using its dedicated database volume.")

    _validate_container(staging_db, name=STAGING_DB_CONTAINER, service=None,
                        project="alano-local-supabase-test", network=STAGING_NETWORK,
                        require_healthy=True)
    if staging_db.get("Id") != STAGING_DB_ID:
        raise RuntimeEvidenceError("Existing staging database container identity differs from the recorded baseline.")
    staging_mounts = [mount for mount in staging_db.get("Mounts", [])
                      if mount.get("Destination") == "/var/lib/postgresql/data"]
    if len(staging_mounts) != 1 or staging_mounts[0].get("Name") != STAGING_VOLUME:
        raise RuntimeEvidenceError("Existing staging database volume differs from the recorded baseline.")
    if NETWORK == STAGING_NETWORK or DB_VOLUME == STAGING_VOLUME:
        raise RuntimeEvidenceError("Disposable and staging resources are not isolated.")

    return {
        "compose_project": PROJECT,
        "rest_container": REST_CONTAINER,
        "rest_container_id": rest.get("Id"),
        "rest_service_label": "rest",
        "db_container": DB_CONTAINER,
        "db_container_id": db.get("Id"),
        "network": NETWORK,
        "db_volume": DB_VOLUME,
        "pgrst_db_schemas": schema_values[0],
        "pgrst_db_extra_search_path": extra_values[0],
        "staging_db_container_id": staging_db.get("Id"),
        "staging_network": STAGING_NETWORK,
        "staging_db_volume": STAGING_VOLUME,
    }


def _attestation_payload(evidence: dict) -> bytes:
    """Canonical payload shared with the SQL-side digest check."""
    try:
        values = [evidence[field] for field in ATTESTATION_FIELDS]
    except (KeyError, TypeError) as exc:
        raise RuntimeEvidenceError("Runtime attestation evidence is incomplete.") from exc
    if any(not isinstance(value, str) or "|" in value for value in values):
        raise RuntimeEvidenceError("Runtime attestation evidence contains an invalid field.")
    return "|".join(values).encode("utf-8")


def make_attestation(evidence: dict) -> str:
    """Digest validated Docker facts and a fresh issue time for SQL comparison."""
    return hashlib.sha256(_attestation_payload(evidence)).hexdigest()


def valid_attestation(value: object) -> bool:
    """The SQL gate requires a lowercase SHA-256 runtime evidence digest."""
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value) is not None


def issue_runtime_attestation(evidence: dict, *, issued_at: datetime | None = None) -> tuple[dict, str]:
    """Bind the inspected runtime facts to a short-lived timestamp and digest."""
    issued_at = issued_at or datetime.now(timezone.utc)
    if issued_at.tzinfo is None:
        raise RuntimeEvidenceError("Runtime attestation timestamp must include a timezone.")
    attested = dict(evidence)
    attested["attested_at_utc"] = issued_at.astimezone(timezone.utc).isoformat()
    digest = make_attestation(attested)
    return attested, digest


def validate_runtime_attestation(evidence: object, digest: object, *, now: datetime | None = None) -> bool:
    """Fail closed on incomplete, malformed, mismatched, or stale evidence."""
    if not isinstance(evidence, dict) or not valid_attestation(digest):
        return False
    try:
        expected = {
            "compose_project": PROJECT,
            "rest_container": REST_CONTAINER,
            "db_container": DB_CONTAINER,
            "network": NETWORK,
            "db_volume": DB_VOLUME,
            "pgrst_db_schemas": EXPECTED_SCHEMAS,
            "pgrst_db_extra_search_path": EXPECTED_EXTRA_SEARCH_PATH,
            "staging_db_container_id": STAGING_DB_ID,
            "staging_network": STAGING_NETWORK,
            "staging_db_volume": STAGING_VOLUME,
        }
        if any(evidence.get(key) != value for key, value in expected.items()):
            return False
        if not re.fullmatch(r"[0-9a-f]{64}", evidence.get("rest_container_id", "")):
            return False
        if not re.fullmatch(r"[0-9a-f]{64}", evidence.get("db_container_id", "")):
            return False
        if make_attestation(evidence) != digest:
            return False
        issued = datetime.fromisoformat(evidence["attested_at_utc"].replace("Z", "+00:00"))
        if issued.tzinfo is None:
            return False
        now = now or datetime.now(timezone.utc)
        if now.tzinfo is None:
            return False
        age = now.astimezone(timezone.utc) - issued.astimezone(timezone.utc)
        return timedelta(seconds=-30) <= age <= timedelta(minutes=5)
    except (RuntimeEvidenceError, KeyError, TypeError, ValueError):
        return False


def _inspect(kind: str, name: str) -> dict:
    result = subprocess.run(["docker", "inspect", "--type", kind, name],
                            capture_output=True, text=True, check=False)
    if result.returncode:
        raise RuntimeEvidenceError(f"Docker could not inspect required local resource ({kind}).")
    try:
        return _one_inspect(json.loads(result.stdout), kind)
    except (json.JSONDecodeError, TypeError) as exc:
        raise RuntimeEvidenceError(f"Docker returned invalid inspection data for {kind}.") from exc


def _write_log(path: Path, evidence: dict, attestation: str,
               psql_status: int, psql_output: str, mode: str) -> None:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
    fd = os.open(path, flags, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write("Validated Docker runtime evidence (secret-free subset):\n")
        handle.write(json.dumps(evidence, indent=2, sort_keys=True) + "\n")
        handle.write(f"runtime_attestation_sha256={attestation}\n")
        handle.write(f"{mode}_exit_status={psql_status}\n")
        handle.write("--- read-only psql output ---\n")
        handle.write(psql_output)
        if psql_output and not psql_output.endswith("\n"):
            handle.write("\n")
        handle.flush()
        os.fsync(handle.fileno())
    os.chmod(path, 0o600)


def main() -> int:
    mode = "preflight"
    if len(sys.argv) == 2 and sys.argv[1] == "--mode=postflight":
        mode = "postflight"
    elif len(sys.argv) > 1 and sys.argv[1] not in ("--mode=preflight",):
        print("Usage: run_alano_local_preflight.py [--mode=preflight|--mode=postflight]", file=sys.stderr)
        return 2
    try:
        verify_help_offer_proposal_hash()
    except RuntimeEvidenceError as exc:
        print(f"BLOCKED: {exc}", file=sys.stderr)
        return 2
    try:
        rest = _inspect("container", REST_CONTAINER)
        db = _inspect("container", DB_CONTAINER)
        network = _inspect("network", NETWORK)
        volume = _inspect("volume", DB_VOLUME)
        staging_db = _inspect("container", STAGING_DB_CONTAINER)
        evidence = validate_runtime_inspections(rest=rest, db=db, network=network,
                                                volume=volume, staging_db=staging_db)
    except RuntimeEvidenceError as exc:
        print(f"BLOCKED: {exc}", file=sys.stderr)
        return 2

    evidence, attestation = issue_runtime_attestation(evidence)
    if not validate_runtime_attestation(evidence, attestation):
        print("BLOCKED: runtime attestation is absent, malformed, mismatched, or stale.", file=sys.stderr)
        return 2
    if mode == "postflight":
        apply_log = APPLY_LOG.read_text(encoding="utf-8") if APPLY_LOG.exists() else ""
        if apply_log.count("outcome=SUCCESS") != 9 or "all_nine_migrations=SUCCESS" not in apply_log:
            print("BLOCKED: protected apply log does not record all nine approved migrations as successful.", file=sys.stderr)
            return 2
        sql_path = Path(__file__).resolve().parents[1] / "supabase/proposals/202612030002_alano_mvp_postflight.sql"
    else:
        sql_path = Path(__file__).resolve().parents[1] / "supabase/proposals/202612030001_alano_mvp_preflight.sql"
    evidence_log = EVIDENCE_LOGS[mode]
    if evidence_log.exists():
        print(f"BLOCKED: protected {mode} evidence log already exists; refusing to overwrite.", file=sys.stderr)
        return 2
    sql = sql_path.read_bytes()
    evidence_json = json.dumps(evidence, sort_keys=True, separators=(",", ":"))
    command = [
        "docker", "exec", "-i", DB_CONTAINER,
        "psql", "-X", "-U", "postgres", "-d", "postgres",
        "-v", "ON_ERROR_STOP=1", "-v", "alano_runtime_config_attestation=" + attestation,
        "-v", "alano_runtime_config_evidence=" + evidence_json,
        "-A", "-F", "|", "-f", "/dev/stdin",
    ]
    if mode == "preflight":
        command[command.index("-A"):command.index("-A")] = ["-t"]
    result = subprocess.run(command, input=sql, capture_output=True, check=False)
    stdout = result.stdout.decode("utf-8", errors="replace")
    stderr = result.stderr.decode("utf-8", errors="replace")
    combined = stdout + stderr
    try:
        _write_log(evidence_log, evidence, attestation, result.returncode, combined, mode)
    except FileExistsError:
        print(f"BLOCKED: protected {mode} evidence log already exists; refusing to overwrite.", file=sys.stderr)
        return 2
    except OSError:
        print("BLOCKED: could not create protected preflight evidence log.", file=sys.stderr)
        return 2

    print(f"runtime_identity=PASS project={PROJECT} rest={evidence['rest_container_id']} db={evidence['db_container_id']}")
    print(f"runtime_schemas={evidence['pgrst_db_schemas']} extra_search_path={evidence['pgrst_db_extra_search_path']}")
    print(f"staging_unchanged=PASS container={evidence['staging_db_container_id']} network={STAGING_NETWORK} volume={STAGING_VOLUME}")
    print(f"{mode}={'PASS' if result.returncode == 0 else 'FAIL'} exit={result.returncode} log={evidence_log}")
    if result.returncode:
        tail = combined.splitlines()[-8:]
        for line in tail:
            if re.search(r"password|token|secret|key=|postgres://|postgresql://", line, re.IGNORECASE):
                print("[redacted log line]")
            else:
                print(line)
    return result.returncode


if __name__ == "__main__":
    raise SystemExit(main())
