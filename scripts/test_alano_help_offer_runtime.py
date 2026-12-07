#!/usr/bin/env python3
"""Disposable-local authenticated API regressions for help-action INSERT.

Run only after the corrective SQL proposal is separately approved/applied.
The runner accepts credentials and fixture IDs through environment variables,
prints only case names and HTTP statuses, and refuses non-disposable endpoints.
Successful action transitions use dedicated disposable fixtures; the primary
valid offer insert runs last. A pre-existing block fixture is required because
this runner never creates or removes a block relationship. A read-only
privileged fixture connection is used only for synthetic row-state and block
verification; it must point to loopback port 55422 and is never logged.
Additional fixture inputs are ALANO_TEST_HELPER_UPDATE_REQUEST_ID,
ALANO_TEST_BLOCKED_REQUEST_ID, and ALANO_TEST_FIXTURE_DB_URL.
"""

import json
import os
import re
import subprocess
import uuid
import urllib.error
import urllib.parse
import urllib.request


BASE = "http://127.0.0.1:55421"
PROJECT = "alano-schema-verify-20261202-compose"
NETWORK = "alano-schema-verify-20261202-compose-net"
EXPECTED_BINDINGS = {
    "alano-schema-verify-20261202-compose-gateway": {"8000/tcp": [("127.0.0.1", "55421")]},
    "alano-schema-verify-20261202-compose-supavisor": {
        "5432/tcp": [("127.0.0.1", "55422")],
        "6543/tcp": [("127.0.0.1", "56423")],
    },
}
UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
NONEXISTENT_REQUEST_ID = "00000000-0000-4000-8000-000000000011"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


LOCAL_OPENER = urllib.request.build_opener(NoRedirect)
FIXTURE_DB_ENV = None
FIXTURE_SCOPE = None


def fail(message):
    print(f"BLOCKED: {message}")
    raise SystemExit(2)


def local_project_is_running():
    try:
        listed = subprocess.run(
            ["docker", "ps", "-q", "--filter", f"label=com.docker.compose.project={PROJECT}"],
            check=True, capture_output=True, text=True,
        )
        ids = listed.stdout.split()
        if not ids:
            fail("no running containers were found for the disposable project")
        inspected = subprocess.run(["docker", "inspect", *ids], check=True, capture_output=True, text=True)
        containers = json.loads(inspected.stdout)
    except (OSError, subprocess.CalledProcessError, json.JSONDecodeError):
        fail("disposable Compose container identity could not be verified")

    names = set()
    actual_bindings = {}
    for container in containers:
        name = container["Name"].lstrip("/")
        names.add(name)
        if container["State"].get("Running") is not True:
            fail("a disposable project container is not running")
        if container["Config"].get("Labels", {}).get("com.docker.compose.project") != PROJECT:
            fail("a container has an unexpected Compose project identity")
        if set(container["NetworkSettings"].get("Networks", {})) != {NETWORK}:
            fail("a disposable project container has an unexpected network attachment")

        port_map = {}
        for container_port, bindings in (container["HostConfig"].get("PortBindings") or {}).items():
            if not bindings:
                continue
            checked = []
            for binding in bindings:
                host_ip = binding.get("HostIp", "")
                host_port = binding.get("HostPort", "")
                if host_ip not in ("127.0.0.1", "::1") or not host_port:
                    fail("a published disposable port is not bound exclusively to loopback")
                checked.append((host_ip, host_port))
            port_map[container_port] = sorted(checked)
        runtime_map = {
            port: sorted((binding.get("HostIp", ""), binding.get("HostPort", "")) for binding in bindings or [])
            for port, bindings in (container["NetworkSettings"].get("Ports") or {}).items()
            if bindings
        }
        if runtime_map != port_map:
            fail("Docker configured and runtime published-port mappings differ")
        if port_map:
            actual_bindings[name] = port_map

    required_containers = {
        f"{PROJECT}-gateway", f"{PROJECT}-rest", f"{PROJECT}-db", f"{PROJECT}-supavisor"
    }
    if not required_containers.issubset(names):
        fail("gateway, PostgREST, database, or Supavisor container is missing")
    if actual_bindings != EXPECTED_BINDINGS:
        fail("published ports differ from the approved loopback-only mapping")


def required(name):
    value = os.environ.get(name, "")
    if not value:
        fail(f"required test input is missing: {name}")
    return value


def valid_uuid(name):
    value = required(name)
    if not UUID_RE.fullmatch(value):
        fail(f"invalid UUID input: {name}")
    try:
        return str(uuid.UUID(value))
    except ValueError:
        fail(f"invalid UUID input: {name}")


def fixture_db_environment():
    raw_url = required("ALANO_TEST_FIXTURE_DB_URL")
    try:
        parsed = urllib.parse.urlsplit(raw_url)
        host = parsed.hostname
        port = parsed.port
        username = urllib.parse.unquote(parsed.username or "")
        password = urllib.parse.unquote(parsed.password or "")
        database = urllib.parse.unquote(parsed.path.lstrip("/"))
    except (ValueError, UnicodeError):
        fail("local privileged fixture database configuration is malformed")
    if (
        parsed.scheme not in ("postgres", "postgresql")
        or host != "127.0.0.1"
        or port != 55422
        or not username
        or not password
        or not database
        or parsed.query
        or parsed.fragment
    ):
        fail("privileged fixture database must target the approved loopback database port")

    # Do not forward browser/API tokens or the original connection URL to the
    # psql process. Its session is read-only even if a later query is edited.
    child_env = {"PATH": os.environ.get("PATH", "")}
    child_env.update({
        "PGHOST": host,
        "PGPORT": str(port),
        "PGDATABASE": database,
        "PGUSER": username,
        "PGPASSWORD": password,
        "PGOPTIONS": "-c default_transaction_read_only=on",
        "PGSSLMODE": "disable",
    })
    return child_env


def fixture_query(database_env, sql):
    try:
        result = subprocess.run(
            ["psql", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"],
            input=sql,
            check=False,
            capture_output=True,
            text=True,
            env=database_env,
            timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired):
        fail("read-only privileged fixture check could not run")
    if result.returncode != 0:
        fail("read-only privileged fixture check failed; database diagnostics were suppressed")
    return result.stdout.strip()


def fixture_action_state(database_env, user_id, request_id):
    # UUIDs are canonicalized by valid_uuid() or auth_user_id(); values cannot
    # alter SQL syntax. The query returns only synthetic fixture state.
    sql = f"""
select json_build_object(
  'count',count(*),
  'actions',coalesce(json_agg(json_build_object(
    'action',a.action,'requester_response',a.requester_response
  ) order by a.action,a.requester_response),'[]'::json)
)::text
from public.help_request_actions a
where a.user_id='{user_id}'::uuid and a.request_id='{request_id}'::uuid;
"""
    output = fixture_query(database_env, sql)
    try:
        state = json.loads(output)
        if set(state) != {"count", "actions"}:
            raise ValueError("unexpected fixture state")
        return state
    except (TypeError, ValueError, json.JSONDecodeError):
        fail("privileged fixture action state response was malformed")


def _uuid_array(values):
    """Build a SQL UUID array only from canonical UUIDs validated by the runner."""
    canonical = [str(uuid.UUID(value)) for value in values]
    if not canonical:
        fail("read-only fixture snapshot requires a non-empty UUID scope")
    return "array[" + ",".join(f"'{value}'::uuid" for value in canonical) + "]"


def fixture_lifecycle_snapshot(database_env, user_ids, request_ids):
    """Read synthetic action/request/connection/conversation state independently of caller RLS."""
    users = _uuid_array(user_ids)
    requests = _uuid_array(request_ids)
    sql = f"""
select json_build_object(
  'actions',coalesce((select json_agg(json_build_object(
    'user_id',a.user_id,'request_id',a.request_id,'action',a.action,
    'requester_response',a.requester_response
  ) order by a.request_id,a.user_id)
    from public.help_request_actions a
   where a.user_id=any({users}) and a.request_id=any({requests})), '[]'::json),
  'requests',coalesce((select json_agg(json_build_object(
    'id',r.id,'user_id',r.user_id,'status',r.status
  ) order by r.id) from public.help_requests r where r.id=any({requests})), '[]'::json),
  'connections',coalesce((select json_agg(json_build_object(
    'id',c.id,'requester_id',c.requester_id,'recipient_id',c.recipient_id,'status',c.status
  ) order by c.id) from public.companionship_connections c
   where c.requester_id=any({users}) and c.recipient_id=any({users})), '[]'::json),
  'help_conversations',coalesce((select json_agg(json_build_object(
    'id',c.id,'request_id',c.request_id,'requester_id',c.requester_id,
    'helper_id',c.helper_id,'status',c.status
  ) order by c.id) from public.help_request_conversations c
   where c.request_id=any({requests})
      or (c.requester_id=any({users}) and c.helper_id=any({users}))), '[]'::json)
)::text;
"""
    output = fixture_query(database_env, sql)
    try:
        state = json.loads(output)
        if set(state) != {"actions", "requests", "connections", "help_conversations"}:
            raise ValueError("unexpected lifecycle snapshot shape")
        return state
    except (TypeError, ValueError, json.JSONDecodeError):
        fail("privileged lifecycle snapshot response was malformed")


def expect_lifecycle_unchanged(name, database_env, before):
    if FIXTURE_SCOPE is None:
        fail("read-only lifecycle snapshot scope is unavailable")
    after = fixture_lifecycle_snapshot(database_env, *FIXTURE_SCOPE)
    if after != before:
        print(f"FAIL {name}: privileged action/request/connection/conversation state changed unexpectedly")
        raise SystemExit(1)
    return after


def verify_action_write(name, before, after, user_id, request_id, expected_action,
                        expected_response=None, expected_new_row=False):
    for collection in ("requests", "connections", "help_conversations"):
        if after[collection] != before[collection]:
            print(f"FAIL {name}: unexpected {collection} state change")
            raise SystemExit(1)
    before_actions = before["actions"]
    after_actions = after["actions"]
    pair_before = [row for row in before_actions if row["user_id"] == user_id and row["request_id"] == request_id]
    pair_after = [row for row in after_actions if row["user_id"] == user_id and row["request_id"] == request_id]
    if expected_new_row:
        expected_row = {"user_id": user_id, "request_id": request_id,
                        "action": expected_action, "requester_response": expected_response}
        if len(pair_before) != 0 or pair_after != [expected_row]:
            print(f"FAIL {name}: privileged state did not show exactly the expected new action")
            raise SystemExit(1)
        other_before = [row for row in before_actions if row not in pair_before]
        other_after = [row for row in after_actions if row not in pair_after]
        if other_after != other_before:
            print(f"FAIL {name}: unrelated action state changed")
            raise SystemExit(1)
    else:
        if len(pair_before) != 1 or len(pair_after) != 1:
            print(f"FAIL {name}: expected one pre-existing action row")
            raise SystemExit(1)
        expected_row = dict(pair_before[0])
        expected_row["action"] = expected_action
        if expected_response is not None:
            expected_row["requester_response"] = expected_response
        expected_actions = [dict(row) for row in before_actions]
        target_index = next(i for i, row in enumerate(expected_actions)
                            if row["user_id"] == user_id and row["request_id"] == request_id)
        expected_actions[target_index] = expected_row
        expected_actions.sort(key=lambda row: (row["request_id"], row["user_id"]))
        if after_actions != expected_actions or pair_after != [expected_row]:
            print(f"FAIL {name}: privileged state did not show exactly the expected action transition")
            raise SystemExit(1)


def verify_block_fixture(database_env, owner_id, helper_id, request_id):
    sql = f"""
select json_build_object(
  'request_owner_matches',r.user_id='{owner_id}'::uuid and r.status='open',
  'pair_is_blocked',exists(
    select 1 from alano_private.user_blocks b
     where (b.blocker_id='{owner_id}'::uuid and b.blocked_id='{helper_id}'::uuid)
        or (b.blocker_id='{helper_id}'::uuid and b.blocked_id='{owner_id}'::uuid)
  )
)::text
from public.help_requests r where r.id='{request_id}'::uuid;
"""
    output = fixture_query(database_env, sql)
    try:
        state = json.loads(output)
    except (TypeError, ValueError, json.JSONDecodeError):
        fail("privileged blocked-pair fixture response was malformed")
    if state != {"request_owner_matches": True, "pair_is_blocked": True}:
        fail("blocked-pair fixture is not independently verified for the supplied accounts")


def expect_db_state_unchanged(name, database_env, before):
    expect_lifecycle_unchanged(name, database_env, before)
    print(f"PASS {name}: privileged action/request/connection/conversation state unchanged")


def call(path, token=None, method="GET", body=None):
    headers = {"apikey": ANON_KEY, "Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        headers["Prefer"] = "return=minimal"
        data = json.dumps(body).encode("utf-8")
    request = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with LOCAL_OPENER.open(request, timeout=10) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()
    except (OSError, urllib.error.URLError):
        fail("local API request failed; response details were suppressed")


def auth_user_id(token):
    status, body = call("/auth/v1/user", token)
    if status != 200:
        fail(f"authenticated identity check returned HTTP {status}")
    try:
        user_id = json.loads(body).get("id", "")
    except (UnicodeDecodeError, json.JSONDecodeError):
        fail("authenticated identity response was malformed")
    if not UUID_RE.fullmatch(user_id):
        fail("authenticated identity did not contain a valid user UUID")
    return str(uuid.UUID(user_id))


def action_state(token, user_id, request_id):
    query = urllib.parse.urlencode({
        "user_id": f"eq.{user_id}",
        "request_id": f"eq.{request_id}",
        "select": "request_id,action",
        "limit": "1",
    })
    status, body = call(f"/rest/v1/help_request_actions?{query}", token)
    if status != 200:
        fail(f"fixture read returned HTTP {status}; details were suppressed")
    try:
        rows = json.loads(body)
        return rows[0].get("action") if rows else None
    except (UnicodeDecodeError, json.JSONDecodeError):
        fail("fixture read response was malformed")


def request_info(token, request_id):
    query = urllib.parse.urlencode({
        "id": f"eq.{request_id}",
        "select": "id,user_id,status",
        "limit": "1",
    })
    status, body = call(f"/rest/v1/help_requests?{query}", token)
    if status != 200:
        fail(f"request fixture read returned HTTP {status}; details were suppressed")
    try:
        rows = json.loads(body)
    except (UnicodeDecodeError, json.JSONDecodeError):
        fail("request fixture response was malformed")
    return rows[0] if rows else None


def expect_denied(name, path, token, body, method="POST", expected_sqlstate=None,
                  fixture_db=None, fixture_user_id=None, fixture_request_id=None,
                  fixture_before=None):
    fixture_db = fixture_db or FIXTURE_DB_ENV
    if fixture_db is not None and FIXTURE_SCOPE is not None and fixture_before is None:
        fixture_before = fixture_lifecycle_snapshot(fixture_db, *FIXTURE_SCOPE)
    status, response = call(path, token, method, body)
    if status not in (400, 401, 403):
        print(f"FAIL {name}: HTTP {status} (expected a denial; unexpected server errors are never accepted)")
        raise SystemExit(1)
    try:
        code = json.loads(response).get("code")
    except (UnicodeDecodeError, json.JSONDecodeError, AttributeError):
        code = None
    if expected_sqlstate and code != expected_sqlstate:
        print(f"FAIL {name}: expected SQLSTATE {expected_sqlstate}; received {code or 'unavailable'}")
        raise SystemExit(1)
    print(f"PASS {name}: denied with HTTP {status}" + (f", SQLSTATE {code}" if code else ""))
    if fixture_db is not None and fixture_before is not None:
        expect_db_state_unchanged(f"{name} database readback", fixture_db, fixture_before)


def expect_no_mutation(name, path, token, body, method="PATCH"):
    """Accept a denial or RLS-filtered 204 only when privileged state is unchanged."""
    if FIXTURE_DB_ENV is None or FIXTURE_SCOPE is None:
        fail("no-mutation test lacks its privileged read-only fixture scope")
    before = fixture_lifecycle_snapshot(FIXTURE_DB_ENV, *FIXTURE_SCOPE)
    status, response = call(path, token, method, body)
    if status not in (204, 400, 401, 403):
        print(f"FAIL {name}: HTTP {status}; unexpected server errors are never accepted")
        raise SystemExit(1)
    try:
        code = json.loads(response).get("code")
    except (UnicodeDecodeError, json.JSONDecodeError, AttributeError):
        code = None
    expect_db_state_unchanged(f"{name} privileged readback", FIXTURE_DB_ENV, before)
    if status == 204:
        print(f"PASS {name}: HTTP 204 changed zero rows (verified RLS no-op), not an authorised mutation")
    else:
        print(f"PASS {name}: rejected with HTTP {status}" + (f", SQLSTATE {code}" if code else ""))


def expect_action_state(name, token, user_id, request_id, expected):
    actual = action_state(token, user_id, request_id)
    if actual != expected:
        print(f"FAIL {name}: action state differed from expected")
        raise SystemExit(1)
    label = "no visible action" if expected is None else f"action={expected}"
    print(f"PASS {name}: {label}")


def update_action(token, user_id, request_id, action):
    if FIXTURE_DB_ENV is None or FIXTURE_SCOPE is None:
        fail("action update lacks its privileged read-only fixture scope")
    before = fixture_lifecycle_snapshot(FIXTURE_DB_ENV, *FIXTURE_SCOPE)
    before_pair = [row for row in before["actions"]
                   if row["user_id"] == user_id and row["request_id"] == request_id]
    if len(before_pair) != 1:
        fail("action update fixture must contain exactly one pre-existing action")
    query = urllib.parse.urlencode({"user_id": f"eq.{user_id}", "request_id": f"eq.{request_id}"})
    status, _ = call(f"/rest/v1/help_request_actions?{query}", token, "PATCH", {"action": action})
    if status not in (200, 204):
        print(f"FAIL action update to {action}: HTTP {status}; unexpected server errors are never accepted")
        raise SystemExit(1)
    after = fixture_lifecycle_snapshot(FIXTURE_DB_ENV, *FIXTURE_SCOPE)
    verify_action_write(f"action update to {action}", before, after, user_id, request_id, action)
    print(f"PASS action update to {action}: HTTP {status}; privileged state transition confirmed")
    return status


def create_action(token, user_id, request_id, action, name):
    if FIXTURE_DB_ENV is None or FIXTURE_SCOPE is None:
        fail("action creation lacks its privileged read-only fixture scope")
    before = fixture_lifecycle_snapshot(FIXTURE_DB_ENV, *FIXTURE_SCOPE)
    pass_before = fixture_lifecycle_snapshot(fixture_db, *FIXTURE_SCOPE)
    status, _ = call(
        "/rest/v1/help_request_actions", token, "POST",
        {"user_id": user_id, "request_id": request_id, "action": action},
    )
    if status not in (201, 204):
        print(f"FAIL {name}: HTTP {status}; unexpected server errors are never accepted")
        raise SystemExit(1)
    after = fixture_lifecycle_snapshot(FIXTURE_DB_ENV, *FIXTURE_SCOPE)
    verify_action_write(name, before, after, user_id, request_id, action,
                        expected_new_row=True)
    print(f"PASS {name}: HTTP {status}; privileged state transition confirmed")


def main():
    global ANON_KEY, FIXTURE_DB_ENV, FIXTURE_SCOPE
    if BASE != "http://127.0.0.1:55421":
        fail("API target is not the approved loopback endpoint")
    local_project_is_running()
    ANON_KEY = required("ALANO_TEST_ANON_KEY")
    fixture_db = fixture_db_environment()
    FIXTURE_DB_ENV = fixture_db
    owner_token = required("ALANO_TEST_OWNER_TOKEN")
    helper_token = required("ALANO_TEST_HELPER_TOKEN")
    other_token = required("ALANO_TEST_OTHER_TOKEN")
    owner_request = valid_uuid("ALANO_TEST_OWNER_OPEN_REQUEST_ID")
    helper_request = valid_uuid("ALANO_TEST_HELPER_OPEN_REQUEST_ID")
    closed_request = valid_uuid("ALANO_TEST_CLOSED_REQUEST_ID")
    update_request = valid_uuid("ALANO_TEST_HELPER_UPDATE_REQUEST_ID")
    blocked_request = valid_uuid("ALANO_TEST_BLOCKED_REQUEST_ID")
    if len({owner_request, helper_request, closed_request, update_request, blocked_request, NONEXISTENT_REQUEST_ID}) != 6:
        fail("test request fixtures must use distinct request IDs")

    owner_id = auth_user_id(owner_token)
    helper_id = auth_user_id(helper_token)
    other_id = auth_user_id(other_token)
    if len({owner_id, helper_id, other_id}) != 3:
        fail("test accounts must be three distinct authenticated users")
    FIXTURE_SCOPE = (
        sorted({owner_id, helper_id, other_id}),
        sorted({owner_request, helper_request, closed_request, update_request,
                blocked_request, NONEXISTENT_REQUEST_ID}),
    )

    helper_request_info = request_info(helper_token, helper_request)
    owner_request_info = request_info(owner_token, owner_request)
    closed_request_info = request_info(helper_token, closed_request)
    update_request_info = request_info(helper_token, update_request)
    blocked_request_info = request_info(owner_token, blocked_request)
    if not helper_request_info or helper_request_info.get("status") != "open" or helper_request_info.get("user_id") == helper_id:
        fail("helper request fixture is not an open request owned by another user")
    if not owner_request_info or owner_request_info.get("status") != "open" or owner_request_info.get("user_id") != owner_id:
        fail("owner request fixture is not an open request owned by the owner account")
    if not closed_request_info or closed_request_info.get("status") != "closed" or closed_request_info.get("user_id") == helper_id:
        fail("closed request fixture is not a closed request owned by another user")
    if not update_request_info or update_request_info.get("status") != "open" or update_request_info.get("user_id") == helper_id:
        fail("helper update fixture is not an open request owned by another user")
    if not blocked_request_info or blocked_request_info.get("status") != "open" or blocked_request_info.get("user_id") != owner_id:
        fail("blocked request fixture is not an open request owned by the owner account")
    verify_block_fixture(fixture_db, owner_id, helper_id, blocked_request)
    if request_info(helper_token, blocked_request) is not None:
        fail("the blocked helper can read the blocked request fixture")
    if request_info(helper_token, NONEXISTENT_REQUEST_ID) is not None:
        fail("the fixed nonexistent-request test ID is already in use")

    # Ensure the successful write is safe and will be the last mutation.
    if action_state(helper_token, helper_id, helper_request):
        fail("the valid helper/request fixture already has an action")
    if action_state(owner_token, owner_id, owner_request):
        fail("the owner/request fixture already has an action")
    if action_state(other_token, other_id, helper_request):
        fail("the cross-account verification fixture already has an action")
    if action_state(helper_token, helper_id, update_request):
        fail("the helper update fixture already has an action")

    # Use the local privileged connection to establish actual empty baselines;
    # caller RLS visibility alone is not proof that an action row is absent.
    initial_pairs = (
        (helper_id, helper_request),
        (other_id, helper_request),
        (owner_id, owner_request),
        (helper_id, closed_request),
        (helper_id, NONEXISTENT_REQUEST_ID),
        (helper_id, blocked_request),
        (helper_id, update_request),
    )
    for user_id, request_id in initial_pairs:
        if fixture_action_state(fixture_db, user_id, request_id) != {"count": 0, "actions": []}:
            fail("a disposable fixture already contains an action; refusing to mutate it")

    expect_denied(
        "unauthenticated insert",
        "/rest/v1/help_request_actions",
        None,
        {"user_id": helper_id, "request_id": helper_request, "action": "offered"},
    )
    expect_action_state("unauthenticated denial left fixture state unchanged", helper_token, helper_id, helper_request, None)
    expect_denied(
        "unauthenticated null identity",
        "/rest/v1/help_request_actions",
        None,
        {"user_id": None, "request_id": helper_request, "action": "offered"},
        fixture_user_id=helper_id,
        fixture_request_id=helper_request,
    )
    expect_action_state("unauthenticated null-identity denial left fixture state unchanged", helper_token, helper_id, helper_request, None)
    expect_denied(
        "cross-account user_id",
        "/rest/v1/help_request_actions",
        helper_token,
        {"user_id": other_id, "request_id": helper_request, "action": "offered"},
        expected_sqlstate="42501",
    )
    expect_action_state("cross-account denial left target state unchanged", other_token, other_id, helper_request, None)

    for label, payload in (
        ("null action", {"user_id": helper_id, "request_id": helper_request, "action": None}),
        ("omitted action", {"user_id": helper_id, "request_id": helper_request}),
        ("unsupported action", {"user_id": helper_id, "request_id": helper_request, "action": "unexpected"}),
    ):
        expect_denied(label, "/rest/v1/help_request_actions", helper_token, payload, expected_sqlstate="42501")
        expect_action_state(f"{label} denial left fixture state unchanged", helper_token, helper_id, helper_request, None)

    expect_denied(
        "owner cannot offer on own request",
        "/rest/v1/help_request_actions",
        owner_token,
        {"user_id": owner_id, "request_id": owner_request, "action": "offered"},
    )
    expect_action_state("owner self-offer denial left state unchanged", owner_token, owner_id, owner_request, None)

    expect_denied(
        "closed request",
        "/rest/v1/help_request_actions",
        helper_token,
        {"user_id": helper_id, "request_id": closed_request, "action": "offered"},
    )
    expect_action_state("closed-request denial left state unchanged", helper_token, helper_id, closed_request, None)
    expect_denied(
        "nonexistent request",
        "/rest/v1/help_request_actions",
        helper_token,
        {"user_id": helper_id, "request_id": NONEXISTENT_REQUEST_ID, "action": "offered"},
    )
    expect_action_state("nonexistent-request denial left state unchanged", helper_token, helper_id, NONEXISTENT_REQUEST_ID, None)

    expect_denied(
        "blocked-pair offer",
        "/rest/v1/help_request_actions",
        helper_token,
        {"user_id": helper_id, "request_id": blocked_request, "action": "offered"},
        expected_sqlstate="42501",
    )
    if request_info(helper_token, blocked_request) is not None:
        fail("blocked request became visible after the denied offer")
    expect_action_state("blocked-pair denial left helper-visible action state unchanged", helper_token, helper_id, blocked_request, None)
    print("NOTE blocked request visibility is checked through caller RLS; privileged read-only before/after checks independently verify action-row state.")

    # Verify the update trigger's allowed pass/offer/withdraw lifecycle and a
    # denied transition without changing fixture state on that denial.
    status, _ = call(
        "/rest/v1/help_request_actions",
        helper_token,
        "POST",
        {"user_id": helper_id, "request_id": update_request, "action": "passed"},
    )
    if status not in (201, 204):
        print(f"FAIL valid pass action: HTTP {status}")
        raise SystemExit(1)
    pass_snapshot = fixture_lifecycle_snapshot(fixture_db, *FIXTURE_SCOPE)
    # The privileged state check catches PostgREST's successful-looking 204
    # response when RLS filtered the UPDATE to zero rows.
    verify_action_write("valid pass action", pass_before, pass_snapshot,
                        helper_id, update_request, "passed", expected_new_row=True)
    expect_action_state("pass action creation", helper_token, helper_id, update_request, "passed")
    update_query = urllib.parse.urlencode({"user_id": f"eq.{helper_id}", "request_id": f"eq.{update_request}"})
    expect_no_mutation(
        "unauthorised PATCH of another user's action",
        f"/rest/v1/help_request_actions?{update_query}",
        other_token,
        {"action": "offered"},
    )
    expect_denied(
        "cannot withdraw a passed action",
        f"/rest/v1/help_request_actions?{update_query}",
        helper_token,
        {"action": "withdrawn"},
        method="PATCH",
        expected_sqlstate="22023",
        fixture_user_id=helper_id,
        fixture_request_id=update_request,
    )
    expect_action_state("denied passed-to-withdrawn update preserved state", helper_token, helper_id, update_request, "passed")
    update_action(helper_token, helper_id, update_request, "offered")
    expect_action_state("passed-to-offered update", helper_token, helper_id, update_request, "offered")
    update_action(helper_token, helper_id, update_request, "withdrawn")
    expect_action_state("offered-to-withdrawn update", helper_token, helper_id, update_request, "withdrawn")

    create_action(helper_token, helper_id, helper_request, "offered", "valid helper offer")
    if action_state(helper_token, helper_id, helper_request) != "offered":
        print("FAIL valid helper offer was not visible to its owner")
        raise SystemExit(1)
    print("PASS valid helper offer caller read-back confirmed")


if __name__ == "__main__":
    main()
