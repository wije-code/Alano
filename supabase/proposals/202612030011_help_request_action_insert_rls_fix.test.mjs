import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const proposal = readFileSync(new URL("./202612030011_help_request_action_insert_rls_fix.sql", import.meta.url), "utf8");
const base = readFileSync(new URL("./202612030006_help_request_base.sql", import.meta.url), "utf8");
const blocks = readFileSync(new URL("./202612030009_user_safety_reports_blocks.sql", import.meta.url), "utf8");
const pairLock = readFileSync(new URL("./202612030007_alano_private_pair_lock.sql", import.meta.url), "utf8");
const runtime = readFileSync(new URL("../../scripts/test_alano_help_offer_runtime.py", import.meta.url), "utf8");
const preflightScript = readFileSync(new URL("../../scripts/run_alano_local_preflight.py", import.meta.url), "utf8");
const proposalBytes = readFileSync(new URL("./202612030011_help_request_action_insert_rls_fix.sql", import.meta.url));
const proposalHashManifest = readFileSync(new URL("./202612030011_help_request_action_insert_rls_fix.sha256", import.meta.url), "utf8");
const runtimeMatrix = readFileSync(new URL("../../scripts/alano_safety_runtime_validation_plan.md", import.meta.url), "utf8");

function functionBody(sql, signature, delimiter) {
  const start = sql.indexOf(signature);
  const bodyStart = sql.indexOf(`as ${delimiter}`, start);
  const bodyEnd = sql.indexOf(`${delimiter};`, bodyStart);
  assert.ok(start >= 0 && bodyStart > start && bodyEnd > bodyStart, `Could not find ${signature}`);
  return sql.slice(bodyStart + `as ${delimiter}`.length, bodyEnd);
}

test("preflight compares the complete old trigger body with the canonical base definition", () => {
  const canonical = functionBody(base, "create function public.guard_help_request_action_insert()", "$function$");
  const expected = proposal.match(/v_expected_source:=\$expected_source\$([\s\S]*?)\$expected_source\$;/)?.[1];
  assert.ok(expected, "Expected old function source is missing from the preflight.");
  assert.equal(expected.trim(), canonical.trim());
  assert.match(proposal, /v_proc\.prosrc is distinct from v_expected_source/);
  assert.doesNotMatch(proposal, /position\(['"](?:forshare|v_owner=new\.user_id|v_status)/i);
});

test("preflight pins SHA-256 to the proposal's actual bytes using a strict manifest", () => {
  const manifest = proposalHashManifest.match(/^([0-9a-f]{64})  202612030011_help_request_action_insert_rls_fix\.sql\n$/);
  assert.ok(manifest, "Proposal digest manifest must contain exactly one valid 64-character lowercase SHA-256.");
  const actual = createHash("sha256").update(proposalBytes).digest("hex");
  assert.equal(actual.length, 64);
  assert.equal(manifest[1], actual, "Digest manifest must match the current SQL file bytes.");
  assert.match(preflightScript, /hashlib\.sha256\(proposal_bytes\)\.hexdigest\(\)/);
  assert.match(preflightScript, /manifest = manifest_path\.read_text\(encoding="ascii"\)/);
  const mainStart = preflightScript.indexOf("def main()");
  const hashCheck = preflightScript.indexOf("verify_help_offer_proposal_hash()", mainStart);
  const dockerInspection = preflightScript.indexOf("rest = _inspect", mainStart);
  assert.ok(hashCheck > mainStart && hashCheck < dockerInspection,
    "Hash verification must happen before Docker inspection or database preflight.");
});

test("new trigger rejects a null actor, mismatched actor, and null/unsupported action before FOR SHARE", () => {
  const replacement = proposal.slice(proposal.indexOf("create or replace function public.guard_help_request_action_insert()"), proposal.indexOf("alter function public.guard_help_request_action_insert() owner"));
  const lockAt = replacement.indexOf("for share");
  assert.ok(lockAt > 0);
  for (const guard of [
    "v_actor is null or new.user_id is distinct from v_actor",
    "new.action is null or new.action not in('offered','passed')"
  ]) {
    assert.ok(replacement.indexOf(guard) >= 0 && replacement.indexOf(guard) < lockAt, `${guard} must execute before the row lock`);
  }
  assert.match(replacement, /v_owner=v_actor or v_status<>'open'/);
  assert.match(replacement, /alano_private\.current_user_blocks_help_request\(new\.request_id\)/);
  const postflight = proposal.slice(proposal.indexOf("do $postflight$"));
  const expectedNew = postflight.match(/v_expected_source:=\$expected_source\$([\s\S]*?)\$expected_source\$;/)?.[1];
  const replacementBody = functionBody(proposal, "create or replace function public.guard_help_request_action_insert()", "$function$");
  assert.equal(expectedNew, replacementBody, "Postflight must compare the exact installed function body.");
  assert.match(postflight, /v_proc\.prosrc is distinct from v_expected_source/);
});

test("preflight checks complete owner, helper, and block policy predicates and role modes", () => {
  assert.match(proposal, /p\.polroles=array\[v_authenticated_oid\]::oid\[\] and p\.polpermissive/);
  assert.match(proposal, /user_id=auth\.uid/);
  assert.match(proposal, /user_id=auth\.uidandaction=anyarray\[''offered'',''passed''\]andexists1frompublic\.help_requestsrwhere r\.id=request_idandr\.status=''open''andr\.user_id<>auth\.uid/);
  assert.match(proposal, /user_id=auth\.uidandnotalano_private\.current_user_blocks_help_requestrequest_id/);
  assert.match(proposal, /and not p\.polpermissive/);
  assert.match(proposal, /An unexpected permissive request UPDATE, help-action INSERT, or action UPDATE policy/);
  assert.match(proposal, /pg_has_role\('authenticated',granted_role\.role_oid,'MEMBER'\)/);
  assert.match(proposal, /v_block_helper\.prosrc is distinct from v_block_expected_source/);
  assert.match(proposal, /has_function_privilege\('authenticated','alano_private\.current_user_blocks_help_request\(uuid\)','EXECUTE'\)/);
  assert.match(blocks, /create policy alano_blocked_help_action_insert on public\.help_request_actions as restrictive for insert to authenticated\s+with check\(user_id=\(select auth\.uid\(\)\) and not alano_private\.current_user_blocks_help_request\(request_id\)\)/i);
});

test("preflight pins the blocking helper to the exact canonical 009 definition", () => {
  const canonical = functionBody(blocks, "create function alano_private.current_user_blocks_help_request(p_request_id uuid)", "$$");
  const expected = proposal.match(/v_block_expected_source:=\$expected_block_source\$([\s\S]*?)\$expected_block_source\$;/)?.[1];
  assert.ok(expected, "Expected block-helper source is missing from preflight.");
  assert.equal(expected.trim(), canonical.trim());
});

test("preflight pins the nested users_blocked function and private table security", () => {
  const canonical = functionBody(blocks, "create function alano_private.users_blocked(p_a uuid,p_b uuid)", "$$");
  const expected = proposal.match(/v_users_blocked_expected_source:=\$expected_users_blocked_source\$([\s\S]*?)\$expected_users_blocked_source\$;/)?.[1];
  assert.ok(expected, "Expected nested users_blocked source is missing from preflight.");
  assert.equal(expected, canonical);
  assert.match(proposal, /v_users_blocked\.prosrc is distinct from v_users_blocked_expected_source/);
  assert.match(proposal, /v_users_blocked\.prosecdef/);
  assert.match(proposal, /v_users_blocked\.owner::text<>'postgres'/);
  assert.match(proposal, /coalesce\(v_users_blocked\.proconfig,'\{\}'\) is distinct from array\['search_path=pg_catalog'\]/);
  assert.equal((proposal.match(/into v_users_blocked/g) ?? []).length, 1, "Nested helper validation should appear exactly once.");
  assert.match(proposal, /has_function_privilege\('authenticated','alano_private\.users_blocked\(uuid,uuid\)','EXECUTE'\)/);
  assert.match(proposal, /has_function_privilege\('anon','alano_private\.users_blocked\(uuid,uuid\)','EXECUTE'\)/);
  assert.match(proposal, /has_function_privilege\('service_role','alano_private\.users_blocked\(uuid,uuid\)','EXECUTE'\)/);
  assert.match(proposal, /alano_private\.user_blocks'::regclass/);
  assert.match(proposal, /v_user_blocks\.relrowsecurity or v_user_blocks\.relforcerowsecurity/);
  assert.match(proposal, /The private block table must retain default-deny RLS without client policies/);
});

test("preflight verifies the existing block trigger, its complete definition, and trigger-only grants", () => {
  const canonical = functionBody(blocks, "create function alano_private.guard_help_action_block()", "$$");
  const expected = proposal.match(/v_block_guard_expected_source:=\$expected_block_guard_source\$([\s\S]*?)\$expected_block_guard_source\$;/)?.[1];
  assert.ok(expected, "Expected existing block-guard definition is missing from preflight.");
  assert.equal(expected.trim(), canonical.trim());
  assert.match(proposal, /tgname='alano_guard_help_action_block'[\s\S]*?tgfoid='alano_private\.guard_help_action_block\(\)'::regprocedure[\s\S]*?tgtype=23/);
  assert.match(proposal, /t\.tgattr::smallint\[\][\s\S]*?a\.attname::text order by a\.attname::text[\s\S]*?array\['action','request_id','user_id'\]::text\[\]/);
  assert.match(proposal, /\(t\.tgtype & 6\)=6[\s\S]*?t\.tgname not in \('alano_guard_help_action_block','help_request_actions_guard_insert'\)/);
  assert.match(proposal, /An unexpected enabled BEFORE INSERT trigger is present on help_request_actions/);
  assert.match(proposal, /v_block_guard\.prosrc is distinct from v_block_guard_expected_source/);
  assert.match(proposal, /v_block_guard\.prosecdef/);
  assert.match(proposal, /v_block_guard\.owner::text<>'postgres'/);
  assert.match(proposal, /coalesce\(v_block_guard\.proconfig,'\{\}'\) is distinct from array\['search_path=pg_catalog'\]/);
  assert.match(proposal, /v_block_guard\.language<>'plpgsql' or v_block_guard\.provolatile<>'v'/);
  assert.match(proposal, /v_block_guard\.prosrc is distinct from v_expected_block_guard/);
  for (const role of ["anon", "authenticated", "service_role"]) {
    assert.match(proposal, new RegExp(`has_function_privilege\\('${role}','alano_private\\.guard_help_action_block\\(\\)','EXECUTE'\\)`));
  }
});

test("both BEFORE INSERT trigger guards reject invalid identity/action before privileged reads or locks", () => {
  const replacement = proposal.slice(
    proposal.indexOf("create or replace function alano_private.guard_help_action_block()"),
    proposal.indexOf("alter function alano_private.guard_help_action_block() owner")
  );
  const selectAt = replacement.indexOf("select user_id into v_owner");
  const lockAt = replacement.indexOf("lock_user_pair");
  assert.ok(selectAt > 0 && lockAt > selectAt);
  for (const guard of [
    "v_actor is null or new.user_id is distinct from v_actor",
    "new.action is null or new.action not in('offered','passed')"
  ]) {
    assert.ok(replacement.indexOf(guard) >= 0 && replacement.indexOf(guard) < selectAt,
      `${guard} must precede the block guard's privileged lookup and pair lock`);
  }
  const requestGuard = proposal.slice(
    proposal.indexOf("create or replace function public.guard_help_request_action_insert()"),
    proposal.indexOf("alter function public.guard_help_request_action_insert() owner")
  );
  assert.ok(requestGuard.indexOf("v_actor is null or new.user_id is distinct from v_actor") < requestGuard.indexOf("for share"));
  assert.ok(requestGuard.indexOf("new.action is null or new.action not in('offered','passed')") < requestGuard.indexOf("for share"));
  assert.ok("alano_guard_help_action_block" < "help_request_actions_guard_insert",
    "PostgreSQL's alphabetical trigger order places the block guard first; both guards must validate before privileged work.");
  assert.match(replacement, /if new\.action='offered'[\s\S]*?alano_private\.users_blocked\(v_owner,new\.user_id\)/);
  assert.match(replacement, /perform alano_private\.lock_user_pair\(v_owner,new\.user_id\)/,
    "The existing pair-lock serialization with block operations must remain.");
});

test("preflight pins lock_user_pair owner, SECURITY DEFINER, search_path, definition, and grants", () => {
  const canonical = functionBody(pairLock, "create function alano_private.lock_user_pair(p_a uuid,p_b uuid)", "$function$");
  const expected = proposal.match(/v_pair_lock_expected_source:=\$expected_pair_lock_source\$([\s\S]*?)\$expected_pair_lock_source\$;/)?.[1];
  assert.ok(expected, "Expected lock helper definition is missing from preflight.");
  assert.equal(expected.trim(), canonical.trim());
  assert.match(proposal, /v_pair_lock\.prosrc is distinct from v_pair_lock_expected_source/);
  assert.match(proposal, /v_pair_lock\.prosecdef/);
  assert.match(proposal, /v_pair_lock\.owner::text<>'postgres'/);
  assert.match(proposal, /coalesce\(v_pair_lock\.proconfig,'\{\}'\) is distinct from array\['search_path=pg_catalog'\]/);
  assert.match(proposal, /v_pair_lock\.return_type::text<>'void'/);
  for (const role of ["anon", "authenticated", "service_role"]) {
    assert.match(proposal, new RegExp(`has_function_privilege\\('${role}','alano_private\\.lock_user_pair\\(uuid,uuid\\)','EXECUTE'\\)`));
  }
});

test("SELECT preflight fails closed when either expected action-read policy is missing", () => {
  for (const name of ["help_request_actions_select_own", "help_request_actions_request_owner_pending_offers", "alano_blocked_help_action_visibility"]) {
    assert.match(proposal, new RegExp(`p\\.polname='${name}'[\\s\\S]*?if not found or v_policy is distinct from`),
      `Missing/changed policy must fail closed: ${name}`);
  }
  assert.match(proposal, /user_id=auth\.uid/);
  assert.match(proposal, /action=''offered''andrequester_responseisnullandexists1frompublic\.help_requestsrequestwhererequest\.id=request_idandrequest\.user_id=auth\.uidandrequest\.status=''open''/);
  assert.match(proposal, /notalano_private\.current_user_blockeduser_idandnotalano_private\.current_user_blocks_help_requestrequest_id/);
});

test("SELECT preflight rejects unexpected or overly broad permissive action-read policies", () => {
  assert.match(proposal, /p\.polcmd in \('r','\*'\)/);
  assert.match(proposal, /p\.polname not in \([\s\S]*?'help_request_actions_select_own'[\s\S]*?'help_request_actions_request_owner_pending_offers'[\s\S]*?'alano_blocked_help_action_visibility'[\s\S]*?\)/);
  assert.match(proposal, /An unexpected authenticated help-action SELECT policy is present/);
  assert.match(proposal, /pg_has_role\('authenticated',granted_role\.role_oid,'MEMBER'\)/);
});

test("UPDATE-path limitation remains documented for separate runtime verification", () => {
  // This is a source-coverage assertion only; it does not establish that
  // helper pass/withdraw requests succeed against PostgreSQL.
  const updateStart = base.indexOf("create function public.guard_help_request_action_update()");
  const updateEnd = base.indexOf("revoke all on function public.guard_help_request_action_update()", updateStart);
  assert.ok(updateStart >= 0 && updateEnd > updateStart, "Existing action UPDATE guard must remain present.");
  const updateDefinition = base.slice(updateStart, updateEnd);
  assert.match(updateDefinition, /language plpgsql set search_path=pg_catalog as \$function\$/i);
  assert.doesNotMatch(updateDefinition, /security definer/i, "The existing UPDATE guard remains invoker-rights.");
  assert.match(functionBody(base, "create function public.guard_help_request_action_update()", "$function$"), /for share/i);
  assert.doesNotMatch(proposal, /create or replace function public\.guard_help_request_action_update\(\)/i,
    "This corrective proposal must not silently change UPDATE behavior.");

  // The runner contains these cases for a separately approved runtime run;
  // their presence here is not evidence that they have executed or passed.
  for (const scenario of ["offered-to-withdrawn update", "denied passed-to-withdrawn update preserved state"]) {
    assert.ok(runtime.includes(scenario), `Runtime verification must cover: ${scenario}`);
  }
});

test("preflight rejects effective, PUBLIC, column, and private-schema default grants", () => {
  assert.match(proposal, /array\['anon','authenticated','service_role'\]/);
  assert.match(proposal, /has_table_privilege\(v_role_name::name,v_relation,v_privilege\)/);
  assert.match(proposal, /has_column_privilege\(v_role_name::name,v_relation,v_column\.attname,v_privilege\)/);
  assert.match(proposal, /aclexplode\(coalesce\(c\.relacl,acldefault/);
  assert.match(proposal, /acl\.grantee=0::oid/);
  assert.match(proposal, /where case\s+when acl\.grantee=0::oid then true\s+else pg_has_role\(v_anon_oid,acl\.grantee,'MEMBER'\)/);
  assert.doesNotMatch(proposal, /where acl\.grantee=0::oid\s+or pg_has_role/);
  assert.match(proposal, /acldefault\(k\.objtype,'postgres'::regrole\)/);
  assert.match(proposal, /left join pg_default_acl d[\s\S]*defaclnamespace=0::oid/);
  assert.match(proposal, /d\.defaclnamespace='alano_private'::regnamespace::oid/);
  assert.match(proposal, /acl\.grantee=0::oid/);
  assert.match(proposal, /pg_has_role\(v_anon_oid,acl\.grantee,'MEMBER'\)/);
  assert.match(proposal, /pg_has_role\(v_service_role_oid,acl\.grantee,'MEMBER'\)/);
  assert.match(proposal, /has_schema_privilege\('authenticated','alano_private','USAGE'\)/);
  assert.match(proposal, /Unexpected postgres default privileges could expose private-schema tables or functions/);
  assert.match(proposal, /has_table_privilege\('authenticated',v_relation,v_privilege\) is distinct from v_expected_privilege/);
  assert.match(proposal, /has_column_privilege\('authenticated',v_relation,v_column\.attname,v_privilege\) is distinct from v_expected_privilege/);
  assert.match(proposal, /foreach v_privilege in array array\['SELECT','INSERT','UPDATE','REFERENCES'\] loop\s+v_expected_privilege := case\s+when v_privilege='SELECT' then true/,
    "Authenticated column-level SELECT inherited from the intended table SELECT grant must be checked on every column.");
  for (const column of ["user_id", "title", "description", "amount_requested", "currency", "status", "request_id", "action"]) {
    assert.ok(proposal.includes(`'${column}'`), `Expected least-privilege column contract missing ${column}.`);
  }
});

test("proposal preserves least-privilege grants and trigger-only execute access", () => {
  assert.match(proposal, /has_function_privilege\('authenticated','alano_private\.current_user_blocks_help_request\(uuid\)','EXECUTE'\)/);
  assert.match(proposal, /has_function_privilege\('authenticated','public\.guard_help_request_action_insert\(\)','EXECUTE'\)/);
  assert.match(proposal, /security definer\s+set search_path=pg_catalog/i);
  assert.match(proposal, /alter function public\.guard_help_request_action_insert\(\) owner to postgres/i);
  assert.match(proposal, /revoke all privileges on function public\.guard_help_request_action_insert\(\)\s+from public,anon,authenticated,service_role/i);
  assert.doesNotMatch(proposal, /grant\s+[^;]+\bon\s+table\s+public\.help_request_actions/i);
});

test("runtime runner covers null/malformed inserts, blocked requests, and pass/withdraw updates with readbacks", () => {
  for (const scenario of ["null action", "omitted action", "unsupported action", "blocked-pair offer", "cannot withdraw a passed action"]) {
    assert.ok(runtime.includes(scenario), `Missing runtime case: ${scenario}`);
  }
  assert.match(runtime, /ALANO_TEST_HELPER_UPDATE_REQUEST_ID/);
  assert.match(runtime, /ALANO_TEST_BLOCKED_REQUEST_ID/);
  assert.match(runtime, /ALANO_TEST_FIXTURE_DB_URL/);
  assert.match(runtime, /host != "127\.0\.0\.1"/);
  assert.match(runtime, /port != 55422/);
  assert.match(runtime, /verify_block_fixture\(fixture_db, owner_id, helper_id, blocked_request\)/);
  assert.match(runtime, /pair_is_blocked/);
  assert.match(runtime, /fixture_action_state\(database_env, user_id, request_id\)/);
  assert.match(runtime, /subprocess\.run\([\s\S]*?capture_output=True[\s\S]*?env=database_env/);
  assert.match(runtime, /PGHOST": host[\s\S]*?PGPORT": str\(port\)[\s\S]*?PGPASSWORD": password/);
  assert.match(runtime, /default_transaction_read_only=on/);
  assert.match(runtime, /fixture_lifecycle_snapshot\(database_env, user_ids, request_ids\)/);
  assert.match(runtime, /'actions',[\s\S]*?'requests',[\s\S]*?'connections',[\s\S]*?'help_conversations'/);
  assert.match(runtime, /verify_action_write\([\s\S]*?expected_new_row=True/);
  assert.match(runtime, /expect_db_state_unchanged\([\s\S]*?privileged action\/request\/connection\/conversation state unchanged/);
  assert.match(runtime, /HTTP 204 changed zero rows \(verified RLS no-op\), not an authorised mutation/);
  assert.match(runtime, /blocked request visibility is checked through caller RLS; privileged read-only before\/after checks independently verify action-row state/);
  assert.doesNotMatch(runtime, /blocked-action row absence is checked through caller RLS/,
    "Blocked action-row state must not be described as verified only through caller RLS.");
  assert.match(runtime, /denied passed-to-withdrawn update preserved state/);
  assert.match(runtime, /offered-to-withdrawn update/);
  assert.match(runtime, /unauthorised PATCH of another user's action/);
  assert.match(runtime, /unexpected server errors are never accepted/);
  assert.match(runtime, /Prefer.*return=minimal/);
  assert.doesNotMatch(runtime, /print\([^\n]*(?:token|ANON_KEY|password|response body)/i);
});

test("runtime safety matrix covers blocked lifecycle, races, privacy, and unsupported account deletion honestly", () => {
  for (const scenario of [
    "Block lifecycle", "Unblock lifecycle", "Concurrent acceptances",
    "Acceptance versus block race", "Report storage privacy",
    "Report submission", "Account access (existing profiles)",
    "Account access/deletion", "Unexpected server error",
  ]) {
    assert.ok(runtimeMatrix.includes(scenario), `Missing runtime matrix scenario: ${scenario}`);
  }
  assert.match(runtimeMatrix, /Currently blocked by design/);
  assert.match(runtimeMatrix, /No account-deletion workflow or retention implementation exists/);
  assert.match(runtimeMatrix, /No runtime test is passed by this matrix or by static\/unit tests/);
  assert.match(runtimeMatrix, /HTTP 204 with\s+an unchanged snapshot is an RLS-filtered zero-row no-op/);
});

test("runtime harness treats unexpected HTTP 5xx responses as failures", () => {
  for (const helper of ["expect_denied", "expect_no_mutation", "update_action", "create_action"]) {
    const start = runtime.indexOf(`def ${helper}(`);
    assert.ok(start >= 0, `Missing mutation/error helper ${helper}`);
    const next = runtime.indexOf("\ndef ", start + 5);
    const body = runtime.slice(start, next < 0 ? runtime.length : next);
    assert.match(body, /if status not in \(/, `${helper} must use an explicit status allowlist`);
    assert.match(body, /unexpected server errors are never accepted/,
      `${helper} must reject HTTP 500/5xx rather than treating it as expected denial`);
  }
});
