import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const listings = read("supabase/migrations/202611120001_create_companionship_listings.sql");
const offers = read("supabase/proposals/202612030008_requester_help_offers_and_conversations.sql");
const preflight = read("supabase/proposals/202612030001_alano_mvp_preflight.sql");
const postflight = read("supabase/proposals/202612030002_alano_mvp_postflight.sql");
const safety = read("supabase/proposals/202612030009_user_safety_reports_blocks.sql");
const review = read("supabase/proposals/202612020001_alano_mvp_schema_consolidation_review.md");
const runtimePreflight = read("scripts/run_alano_local_preflight.py");
const community = read("supabase/proposals/202612030004_community_posts.sql");
const helpRequests = read("supabase/proposals/202612030006_help_request_base.sql");
const helpActionTriggerFix = read("supabase/proposals/202612030011_help_request_action_insert_rls_fix.sql");
const helpOfferRuntimeTests = read("scripts/test_alano_help_offer_runtime.py");

test("companionship listing ACLs revoke permissive defaults and assert effective grants", () => {
  assert.match(listings, /revoke all privileges on function public\.companionship_text_array_has_no_blank_items\(text\[\]\)\s+from public, anon, authenticated, service_role/i);
  assert.match(listings, /revoke all privileges on table public\.companionship_listings\s+from public, anon, authenticated, service_role/i);
  assert.match(listings, /has_function_privilege\('service_role'[\s\S]*?EXECUTE/i);
  assert.match(listings, /has_table_privilege\('service_role'[\s\S]*?TRIGGER/i);
  assert.match(listings, /has_column_privilege\('service_role'/i);
  assert.match(listings, /raise exception '.*effective/i);
  assert.doesNotMatch(listings, /grant\s+\w+[\s\S]{0,100}\bto\s+service_role\b/i);
});

test("offer/conversation objects revoke service_role and verify inherited/PUBLIC grants", () => {
  for (const table of ["help_request_actions", "help_request_conversations", "help_request_messages"]) {
    assert.match(offers, new RegExp(`revoke all privileges on table public\\.${table} from public,anon,authenticated,service_role`, "i"));
    assert.match(offers, new RegExp(`has_table_privilege\\('service_role','public\\.${table}'`, "i"));
  }
  for (const signature of [
    "send_help_request_message(uuid,text)",
    "respond_to_help_offer(uuid,uuid,text)",
    "close_help_request_conversation(uuid)"
  ]) {
    const escaped = signature.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(offers, new RegExp(`revoke all privileges on function public\\.${escaped} from public,anon,authenticated,service_role`, "i"));
    assert.match(offers, new RegExp(`has_function_privilege\\('service_role','public\\.${escaped}'`, "i"));
  }
  assert.match(offers, /has_column_privilege\('service_role'/i);
  assert.match(offers, /has_column_privilege\('authenticated',a\.attrelid,a\.attname,'REFERENCES'\)/i);
  assert.match(offers, /references\(id,request_id,requester_id,helper_id,status,created_at,closed_at\)/i);
  assert.match(offers, /raise exception 'An inherited or remaining broad grant/i);
  assert.match(offers, /raise exception 'An offer\/conversation RPC has an unexpected effective EXECUTE privilege/i);
});

test("preflight and postflight inspect catalogs and use effective ACLs", () => {
  for (const sql of [preflight, postflight]) {
    for (const invariant of [
      /has_table_privilege/i,
      /has_column_privilege/i,
      /has_function_privilege/i,
      /pg_policies/i,
      /pg_constraint/i,
      /pg_indexes/i,
      /relrowsecurity/i,
      /pgrst\.db_schemas/i,
      /supabase_migrations\.schema_migrations/i,
      /pg_auth_members/i,
      /pg_default_acl/i
    ]) assert.match(sql, invariant);
    assert.doesNotMatch(sql, /^\s*(?:insert|update|delete|create|alter|drop|grant|revoke|truncate)\b/im);
  }
  assert.match(preflight, /do \$effective_acl_gate\$[\s\S]*?raise exception/i);
  assert.match(preflight, /for f in select[\s\S]*?has_function_privilege/i);
  assert.match(preflight, /\\if :\{\?alano_runtime_config_attestation\}[\s\S]*?\\set ON_ERROR_STOP on[\s\S]*?select 1 \/ 0/i);
  assert.match(preflight, /alano_runtime_attestation_valid[\s\S]*?\\set ON_ERROR_STOP on[\s\S]*?select 1 \/ 0/i);
  assert.doesNotMatch(preflight, /do \$postgrest_exposure_gate\$/i);
  assert.match(runtimePreflight, /docker", "inspect"/);
  assert.match(runtimePreflight, /PGRST_DB_SCHEMAS/);
  assert.match(runtimePreflight, /EXPECTED_SCHEMAS = "public,graphql_public"/);
  assert.match(runtimePreflight, /PGRST_DB_EXTRA_SEARCH_PATH/);
  assert.match(runtimePreflight, /EXPECTED_EXTRA_SEARCH_PATH = "public"/);
  assert.match(runtimePreflight, /com\.docker\.compose\.project/);
  assert.match(postflight, /do \$postflight_gate\$[\s\S]*?raise exception/i);
  assert.match(postflight, /do \$authenticated_acl_gate\$[\s\S]*?has_column_privilege/i);
  assert.match(postflight, /not p\.polpermissive/i, "Block policies must remain restrictive.");
  assert.match(postflight, /convalidated/i);
});

test("postflight requires fresh, exact runtime evidence from the verified wrapper", () => {
  assert.match(postflight, /\\if :\{\?alano_runtime_config_evidence\}[\s\S]*?runtime_evidence_required/);
  assert.match(postflight, /\\if :\{\?alano_runtime_config_attestation\}[\s\S]*?runtime_attestation_required/);
  assert.match(postflight, /pgrst_db_schemas' = 'public,graphql_public'/);
  assert.match(postflight, /pgrst_db_extra_search_path' = 'public'/);
  assert.match(postflight, /doc->>'compose_project' = 'alano-schema-verify-20261202-compose'/);
  assert.match(postflight, /doc->>'rest_container' = 'alano-schema-verify-20261202-compose-rest'/);
  assert.match(postflight, /doc->>'db_container' = 'alano-schema-verify-20261202-compose-db'/);
  assert.match(postflight, /interval '5 minutes'/);
  assert.match(postflight, /extensions\.digest\(convert_to\(concat_ws/);
  assert.match(postflight, /runtime_evidence_invalid/);
  assert.doesNotMatch(postflight, /if v_schemas is null[\s\S]*?PostgREST schema exposure is unknown/);
  assert.match(runtimePreflight, /--mode=postflight/);
  assert.match(runtimePreflight, /validate_runtime_attestation\(evidence, attestation\)/);
});

test("postflight permits only the two owner-scoped authenticated DELETE contracts", () => {
  assert.match(community, /grant select,delete on public\.community_posts to authenticated/i);
  assert.match(community, /create policy community_posts_delete_own[\s\S]*?using\(author_id=\(select auth\.uid\(\)\)\)/i);
  assert.match(helpRequests, /grant select,delete on public\.help_requests to authenticated/i);
  assert.match(helpRequests, /create policy help_requests_delete_own[\s\S]*?using\(user_id=\(select auth\.uid\(\)\)\)/i);
  assert.match(postflight, /\('public\.community_posts','community_posts_delete_own','author_id'\)/);
  assert.match(postflight, /\('public\.help_requests','help_requests_delete_own','user_id'\)/);
  assert.match(postflight, /p\.polcmd in \('\*','d'\)[\s\S]*?Unexpected broader permissive DELETE\/ALL policy/i);
  assert.match(postflight, /Exact authenticated owner-only DELETE policy is missing or changed/);
  assert.match(postflight, /\('public\.community_posts',true,true\)/);
  assert.match(postflight, /\('public\.help_requests',true,true\)/);
  assert.match(postflight, /\('alano_private\.user_blocks',false,false\)/);
  assert.match(postflight, /\('alano_private\.user_safety_reports',false,false\)/);
});

test("private RLS helper exposure is explicitly bounded and gated", () => {
  assert.match(safety, /SECURITY NOTE:[\s\S]*?caller is blocked with a supplied target[\s\S]*?absent from every PostgREST/i);
  assert.match(safety, /revoke all on all functions in schema alano_private from public,anon,authenticated,service_role/i);
  assert.match(safety, /grant execute on function alano_private\.current_user_blocked\(uuid\) to authenticated/i);
  assert.match(review, /relationship-presence/i);
  assert.match(review, /separate immutable apply manifest/i);
});

test("help-action trigger correction keeps the definer lookup narrowly constrained", () => {
  const functionBody = helpActionTriggerFix.slice(helpActionTriggerFix.indexOf("as $function$"));
  assert.match(helpActionTriggerFix, /REVIEW ONLY[\s\S]*NOT APPLIED/i);
  assert.match(helpActionTriggerFix, /create or replace function public\.guard_help_request_action_insert\(\)[\s\S]*?security definer[\s\S]*?set search_path=pg_catalog/i);
  assert.match(helpActionTriggerFix, /alter function public\.guard_help_request_action_insert\(\) owner to postgres/i);
  assert.match(helpActionTriggerFix, /revoke all privileges on function public\.guard_help_request_action_insert\(\)[\s\S]*?from public,anon,authenticated,service_role/i);
  assert.match(helpActionTriggerFix, /where r\.id=new\.request_id[\s\S]*?for share/i);
  assert.match(helpActionTriggerFix, /new\.user_id is distinct from \(select auth\.uid\(\)\)/i);
  assert.match(helpActionTriggerFix, /v_owner=new\.user_id[\s\S]*?v_status<>'open'/i);
  assert.ok(functionBody.indexOf("new.user_id is distinct from (select auth.uid())") < functionBody.indexOf("for share"), "actor identity must be checked before taking the privileged row lock");
  assert.ok(functionBody.indexOf("new.action not in('offered','passed')") < functionBody.indexOf("for share"), "unsupported actions must be rejected before taking the privileged row lock");
  assert.match(helpActionTriggerFix, /current_user_blocks_help_request\(new\.request_id\)/i);
  assert.match(helpActionTriggerFix, /An action must belong to the signed-in helper/i);
  assert.match(helpActionTriggerFix, /Owner-only request update, helper insert, or restrictive block policy/i);
  assert.match(helpActionTriggerFix, /Runtime regression matrix[\s\S]*?different user_id[\s\S]*?closed request[\s\S]*?nonexistent request[\s\S]*?Blocked owner\/helper pair/i);
  assert.doesNotMatch(helpActionTriggerFix, /^\s*(?:grant|alter table|create policy|drop policy|update|delete|insert)\b/im);
  assert.doesNotMatch(helpActionTriggerFix, /execute\s+format|\bexecute\s+immediate/i);
});

test("help-offer runtime regressions are restricted to disposable loopback and redact credentials", () => {
  assert.match(helpOfferRuntimeTests, /BASE = "http:\/\/127\.0\.0\.1:55421"/);
  assert.match(helpOfferRuntimeTests, /PROJECT = "alano-schema-verify-20261202-compose"/);
  assert.match(helpOfferRuntimeTests, /docker", "inspect"/);
  assert.match(helpOfferRuntimeTests, /NoRedirect/);
  for (const scenario of [
    "unauthenticated insert",
    "cross-account user_id",
    "owner cannot offer on own request",
    "closed request",
    "nonexistent request",
    "valid helper offer"
  ]) assert.ok(helpOfferRuntimeTests.includes(scenario), `missing runtime scenario: ${scenario}`);
  assert.doesNotMatch(helpOfferRuntimeTests, /print\([^\n]*(?:token|ANON_KEY|password|secret)/i);
});

test("legacy duplicate SQL points to its canonical replacement", () => {
  const superseded = [
    "supabase/deployment/202611120002_companionship_connections.sql",
    "supabase/deployment/202611120003_community_posts.sql",
    "supabase/proposals/202611120002_companionship_connections_proposal.sql",
    "supabase/proposals/20261112_community_posts_proposal.sql",
    "supabase/proposals/202611160001_companionship_messages_proposal.sql",
    "supabase/proposals/202611190001_community_posts_owner_edit_proposal.sql",
    "supabase/proposals/202611190002_companionship_messages.sql",
    "supabase/proposals/202611260001_requester_help_offers.sql",
    "supabase/proposals/202611260001_requester_help_offers_preflight.sql",
    "supabase/proposals/202611260002_user_safety_reports_blocks.sql"
  ];
  for (const path of superseded) assert.match(read(path), /SUPERSEDED/i, `${path} needs a superseded warning`);
  assert.match(read("index.html"), /const HELP_OFFER_WORKFLOW_RELEASED = false/);
  assert.match(read("index.html"), /const SAFETY_REPORTING_RELEASED = false/);
  assert.match(read("supabase/proposals/202611260001_requester_help_offers_review.md"), /SUPERSEDED TECHNICAL REVIEW/i);
});
