# Alano MVP schema consolidation — REVIEW ONLY

Status: design/review only. This file is not migration history and must not be
applied. No database changes or runtime verification were performed. The local project configuration identifies
`alano-local-supabase-test`; the baseline audit reports the social/help/safety
objects below were reported absent locally. Re-run the read-only schema and
privilege audit before any local application.

## Owner-approved product decisions (2 December 2026)

- Help requests use only the current UI fields and limits, currencies GBP/USD/
  EUR/CAD/AUD, statuses `open`/`closed`/`fulfilled`, and permanent owner delete
  cascading to action history. Actions remain `offered`/`passed`/`withdrawn`.
  Requester response remains separate; one helper may be accepted per open
  request.
- Community posts are readable by authenticated members only; authors may
  create, edit their own body, and delete their own posts.
- Blocks are symmetric across all listed discovery and interaction surfaces.
  Active companionship connections are cancelled, active help conversations
  closed, and pending pair offers permanently withdrawn. While blocked, both
  parties cannot read protected history; unblocking does not reopen a
  conversation or restore a connection/offer.
- Reports are private. The project owner is initial moderator; future
  moderators require least-privilege authorization and audited access. The
  proposed workflow has `new`, `under_review`, `resolved`, and `dismissed`
  states. Reporting remains disabled until end-to-end review works.
- Twelve-month post-closure retention is provisional. Do not implement any
  retention purge until privacy/legal review; account deletion must not
  cascade away necessary evidence and should remove direct account linkage
  where feasible.

## Scope and source files

This draft consolidates the existing companionship, community, messaging,
requester-offer, and report/block proposals. Sources reviewed:

- `supabase/migrations/202611120001_create_companionship_listings.sql`
- `supabase/deployment/202611120002_companionship_connections.sql`
- `supabase/proposals/202611120002_companionship_connections_proposal.sql`
- `supabase/deployment/202611120003_community_posts.sql`
- `supabase/proposals/20261112_community_posts_proposal.sql`
- `supabase/proposals/202611190001_community_posts_owner_edit_proposal.sql`
- `supabase/proposals/202611160001_companionship_messages_proposal.sql`
- `supabase/proposals/202611190002_companionship_messages.sql`
- `supabase/proposals/202611260001_requester_help_offers.sql`
- `supabase/proposals/202611260001_requester_help_offers_preflight.sql`
- `supabase/proposals/202611260001_requester_help_offers_review.md`
- `supabase/proposals/202611260002_user_safety_reports_blocks.sql`
- `supabase/config.toml`
- `index.html` (help request reads/writes and release flag)
- `scripts/check-static.js` (static assertions for release gates)

Payments and profiles are outside this social-feature consolidation. Their
existing migrations and launch gates remain separate.

## Canonical dependency order

The review-only drafts now have these exact paths. They are not migration
history and are not applied. Keep older proposal/deployment files as reference
material; do not execute both versions of duplicate definitions.

1. **Prerequisite audit (read only).**
   `supabase/proposals/202612030001_alano_mvp_preflight.sql` records database/server identity for comparison with the verified local CLI target; it does not alone prove the project ID. Audit `auth.users`,
   existing tables, columns, constraints, policies, effective grants, function
   owners/ACLs, configured PostgREST schemas, and migration history. Confirm
   whether any proposal objects already exist. The current baseline says the
   local help base tables and social/safety objects are absent; verify that
   before any application.
2. **Companionship listings.** Reuse
   `supabase/migrations/202611120001_create_companionship_listings.sql` as the
   base design: owner-bound row, RLS, authenticated discovery of active rows,
   owner write access, limited column grants and no anonymous access.
3. **Companionship connections.** Use consolidated draft
   `supabase/proposals/202612030003_companionship_connections.sql`, merging
   `supabase/deployment/202611120002_companionship_connections.sql` and
   `supabase/proposals/202611120002_companionship_connections_proposal.sql`
   into one source. Keep the composite listing-owner FK, participant-only
   SELECT, no client DML, authenticated-only RPC execution, fixed
   `search_path`, and explicit `postgres` ownership. Prefer the deployment
   script's `FOR UPDATE` read of the existing request over the proposal's
   unlocked `ORDER BY ... LIMIT 1`; carry over the proposal's explicit owner
   transfer and full table/column privilege revocations.
4. **Community posts.** Use consolidated draft
   `supabase/proposals/202612030004_community_posts.sql`, consolidating
   `supabase/deployment/202611120003_community_posts.sql` or
   `supabase/proposals/20261112_community_posts_proposal.sql`; their DDL and
   base access policies are materially equivalent. The approved contract is
   authenticated-only community-wide reads plus owner create/edit-body/delete;
   retain the narrow UPDATE grant and owner `USING`/`WITH CHECK` from
   `supabase/proposals/202611190001_community_posts_owner_edit_proposal.sql`.
5. **Companionship messages.** Use
   `supabase/proposals/202612030005_companionship_messages.sql` after
   connections exist. Consolidate
   `supabase/proposals/202611160001_companionship_messages_proposal.sql` and
   `supabase/proposals/202611190002_companionship_messages.sql`. Use participant
   reads and sender-bound writes only for accepted connections. Use the first
   file's explicit column-level revocations as well as the second file's
   narrow grants. The 19 November file says the project owner reports manual
   execution; that is not evidence of current local state and makes a fresh
   conflict audit mandatory.
6. **Help-request base schema and policies.** Use
   `supabase/proposals/202612030006_help_request_base.sql`. No file
   in `supabase/migrations/`, `supabase/deployment/`, or `supabase/proposals/`
   creates `public.help_requests` or the initial
   `public.help_request_actions`. The UI and the requester-offer proposal
   establish only the contract below. Do not apply the offer proposal until a
   canonical base migration and its policies/grants have been designed and
   tested.
7. **Private pair-lock helper.** Use
   `supabase/proposals/202612030007_alano_private_pair_lock.sql` after the base
   help schema and before the offer workflow. The offer and safety SECURITY
   DEFINER functions use this shared advisory-lock helper; safety must not
   recreate it.
8. **Help-request requester-offer workflow and private conversations.** Use
   `supabase/proposals/202612030008_requester_help_offers_and_conversations.sql`
   after steps 6–7 match the audited schema. Review and adapt
   `supabase/proposals/202611260001_requester_help_offers.sql`; it adds
   response state, enforces one accepted helper, creates separate help
   conversations/messages, and provides three authenticated RPCs. Preserve
   helper-own-action access, requester visibility only for open pending
   offers, RPC-only response/message/conversation writes, and explicit
   `postgres` ownership. Keep `HELP_OFFER_WORKFLOW_RELEASED` false in
   `index.html` until database and multi-account browser tests pass.
9. **Safety reports and blocks last.** Use
   `supabase/proposals/202612030009_user_safety_reports_blocks.sql` after
   all interaction tables and RPCs exist. It consolidates
   `supabase/proposals/202611260002_user_safety_reports_blocks.sql` and has cross-feature foreign
   references and restrictive policies for listing, connection, post, message,
   help-request and conversation access. Do not apply before all referenced
   tables, columns and policies are reconciled.
10. **Minimal moderation workflow.** Use
   `supabase/proposals/202612030010_safety_moderation_workflow.sql` after the
   private reports/blocks schema. It is role-gated, but no moderator is seeded;
   initial-owner enrollment needs a separately reviewed trusted operation.
   Retention scheduling/purge and account-deletion policy are not implemented.
11. **Read-only post-migration verification and isolated integration tests.**
   Use `supabase/proposals/202612030002_alano_mvp_postflight.sql` after all
   migrations. Verify effective grants and RLS as `anon`, `authenticated` and trusted
   database owner; then run two- and three-account tests in an isolated local
   database. Never treat static/mocked tests as database/RLS evidence.

## Help-request base schema: observed contract and approved design

### Observed in the current UI and later proposals

`index.html` reads `help_requests.id`, `user_id`, `title`, `description`,
`amount_requested`, `currency`, `status`, and `created_at`. The form inserts
`user_id`, `title`, `description`, positive `amount_requested`, `currency`, and
`status = 'open'`; owner editing changes title, description, and amount only.
The UI creates `open` requests and lets the owner close or mark them fulfilled;
it does not offer a reopen action. Its delete control permanently deletes the
request and says the action history is deleted too. The offer proposal
additionally assumes `updated_at` and an owner/helper action
table with `user_id`, `request_id`, `action`, `created_at`, `updated_at`, a
composite primary key `(user_id, request_id)`, and existing action values
`offered`, `passed`, `withdrawn`.

### Canonical contract approved; implementation remains a review-only draft

There is no canonical local definition for either base table. The following
are product-approved and now represented in the review-only base draft; they
remain unverified against any live/local database catalog:

- `help_requests`: UUID primary key; owner references `auth.users(id)`;
  title 1–80 characters, description 1–600, amount 0.01–1,000,000 with at
  most two decimal places, currency limited to GBP/USD/EUR/CAD/AUD, and
  `open`/`closed`/`fulfilled` status. Owners may edit content without changing
  status, transition only open to closed or fulfilled, or permanently delete
  (cascading to actions). No reopen state is added.
- `help_request_actions`: composite key `(user_id, request_id)`; user and
  request foreign keys; actions restricted to `offered`, `passed`, and
  `withdrawn`; helper can update only their own action; delete is not granted.
  A helper may change a passed/withdrawn action while the request remains open;
  an offered action must first be withdrawn before changing it. Requester
  response is separate and only the requester-offer RPC may set it.
- RLS/grants: authenticated members can read help requests; owners alone may
  create/edit/close/fulfil/delete their requests; helpers see and write their
  own actions. The requester sees only pending offers when the offer workflow
  is enabled. Anonymous and direct service-role table access are revoked in
  the review draft; direct client writes cannot set requester response or
  conversation state.

The base-help draft is executable SQL text but remains review-only. The offer
proposal is not a substitute for this base schema. Final SQL review must confirm
the local catalog and that the UI still matches the contract.

## Feature inventory to carry into migrations

| Feature | Tables / indexes | RPCs / Edge Functions | RLS, grants and policies |
|---|---|---|---|
| Companionship listings | `public.companionship_listings`; partial active-created index; composite unique `(id,user_id)` index required by connection FK | Helper `companionship_text_array_has_no_blank_items(text[])`; no Edge Function | RLS; authenticated SELECT active rows or own; INSERT/UPDATE own; narrow insert/update columns; helper EXECUTE authenticated only |
| Connections | `public.companionship_connections`; requester/recipient status indexes; FK `(listing_id,recipient_id)` to listing owner | `request_companionship_connection(uuid)`, `transition_companionship_connection(uuid,text)` | RLS; authenticated participants SELECT; no direct client writes; RPCs SECURITY DEFINER, fixed search path, postgres owner, execute only authenticated |
| Community | `public.community_posts`; created-at index | No RPC or Edge Function | RLS; all authenticated members SELECT; owner INSERT/DELETE and body-only UPDATE; no anon grants |
| Companion messaging | `public.companionship_messages`; connection/time index | No RPC or Edge Function | RLS; SELECT and INSERT only for accepted participants; sender must equal auth.uid(); no UPDATE/DELETE; narrow grants and column-level revokes |
| Help requests (base missing) | `public.help_requests`, `public.help_request_actions`; owner/status and action/request indexes | Current interest-only UI writes directly; no help-specific Edge Function | Authenticated read; owner request writes; helper-own action; no anon/service-role grants; action and status triggers plus RLS enforce lifecycle |
| Requester offers/conversations | Adds `requester_response`, `requester_responded_at`, constraints and partial indexes; `public.help_request_conversations`, `public.help_request_messages` | `respond_to_help_offer(uuid,uuid,text)`, `send_help_request_message(uuid,text)`, `close_help_request_conversation(uuid)` | RLS participant reads; requester-only pending offers; no direct conversation/message writes; RPC-only writes; SECURITY DEFINER with fixed search path, postgres owner and authenticated EXECUTE |
| Safety and moderation | `alano_private.user_blocks`, `user_safety_reports`, `safety_moderators`, `safety_report_notes`, `safety_report_events`; report and audit indexes; interaction triggers | Block/unblock/list/report RPCs; moderator list/get/review RPCs; private predicates/locks/trigger functions; no Edge Function in draft | Private tables have no client/service-role grants; block RPCs authenticated; moderator RPCs require membership; report-submission EXECUTE intentionally withheld pending verification; restrictive block policies plus trigger guards |

No production endpoint or payment Edge Function is required for these social
features. The Stripe functions in `supabase/config.toml` remain separate.

## Conflicting definitions and migration hazards

### Security-correction review (2 December 2026)

- The fresh official Compose baseline uses permissive default ACLs. The
  companionship-listings migration and canonical help-offer migration now
  revoke `PUBLIC`, `anon`, `authenticated`, and `service_role` explicitly on
  their scoped objects before granting the narrow required access. Their
  in-transaction `has_*_privilege` gates test effective grants, including
  inherited membership and `PUBLIC`; a grant inherited from another role is a
  stop condition that cannot be fixed by revoking only one direct ACL.
- The preflight and postflight now inspect effective table/column/function
  privileges, role memberships/default ACLs, RLS, policies, constraints,
  indexes, function owners/settings/definitions, schema exposure settings and
  migration-history availability. Postflight raises on missing critical
  security invariants. The database cannot prove a running PostgREST process
  has no environment override, so its effective process configuration must
  still be checked separately.
- The authenticated `alano_private.current_user_blocked` and
  `current_user_blocks_help_request` predicates reveal a boolean about the
  caller for a supplied identifier. This is accepted only for RLS evaluation
  while `alano_private` is excluded from every PostgREST schema list and
  application users have no direct SQL credentials. If that boundary cannot
  be proven, replace the callable helper design before applying 009.
- Older feature SQL is now marked superseded in its own header and points to
  the canonical 003–010 sequence. Do not execute a legacy file alongside its
  canonical replacement.
- The baseline has no Supabase migration ledger. Proposal filenames are not
  application history; retain a separate immutable apply manifest with file
  hashes, order, target identity, and results before a future local apply.

- Connections are defined twice under the same date/name in deployment and
  proposals. Both are non-idempotent. The deployment version locks the
  conflicting existing row; the proposal version assigns owners explicitly
  but uses an unlocked lookup. Merge the stronger properties; never run both.
- Community base is duplicated in deployment and proposal directories. The
  owner-edit proposal is an additional change, not part of the base schema.
- Companion-message table/policy DDL is duplicated. A source file reports
  manual execution outside migration history; verify local catalog state before
  creating anything. Merge the narrowest grants and explicit column revokes.
- Requester-offer SQL assumes a specific pre-existing help schema, action
  constraint, RLS and helper policies. It is not a base-schema migration and
  will fail or be unsafe if those assumptions differ.
- Safety SQL assumes all eight interaction tables and two connection RPCs,
  exact column types, existing RLS, and a status/timestamp constraint. Its
  preflight does not fully verify all effective permissive policies/grants or
  every trigger/function name conflict; extend that audit before execution.
- DDL uses `CREATE TABLE`, `CREATE POLICY`, `CREATE FUNCTION`, and
  `CREATE TRIGGER` without general idempotency. This is intentional fail-fast
  behavior but makes reruns inappropriate. Do not use `IF NOT EXISTS` to mask a
  schema mismatch.
- No reviewed file contains a blanket `DROP` or `TRUNCATE`. Runtime RPCs do
  mutate state: blocking cancels/ closes interactions, unblocking deletes the
  caller's block row, offers/messages change workflow state. Rollback after
  user content exists can destroy records and requires an explicit retention
  and export decision.

## Safety and privacy review

### Reporting confidentiality and operations

- `user_safety_reports` has RLS enabled, no direct client/service-role table
  grants, and no user-facing SELECT policy in the new draft. Report details and
  notes are returned only through moderator RPCs after active membership check.
  The draft provides the approved minimal state flow and append-only notes and
  status events, but no moderator dashboard, escalation/appeal path, or response
  time commitment. Reporting stays disabled until the moderator RPC path is
  verified end to end and the initial moderator is securely enrolled.
- `target_id` is polymorphic and has no FK; deleted content can leave a report
  whose target no longer exists. Decide evidence snapshots and deletion
  behavior without copying unnecessary sensitive content into reports.
- The new draft uses `ON DELETE SET NULL` for reporter/reported-user references;
  user-target reports keep the subject only in that nullable field. This
  preserves the record while removing direct account linkage at deletion, but
  details may still identify people and need review. There is no 12-month purge
  job or retention enforcement. Keep reporting disabled until legal/privacy
  review approves the retention behavior. The five-per-reporter-per-24-hour
  cap and one-report-per-reporter/target rule are retained from the proposal.

### Blocks and conversation enforcement

- The safety proposal uses symmetric block lookup in either direction and
  restrictive RLS policies on listing/post/connection/message/help rows. Its
  triggers guard direct and SECURITY DEFINER write paths, while pair advisory
  locks serialize block and interaction creation. Preserve these checks and
  test races, not only ordinary sequential requests.
- Blocking cancels pending/accepted companionship connections, closes active
  help conversations, hides protected history while the block exists, and
  permanently withdraws pending offers between the pair. After unblock, normal
  participant read rules apply to closed help history, but conversations remain
  closed and connections/offers are not restored. The offer RPC takes the pair
  advisory lock before request/action row locks to share lock order with block
  and avoid accept/block deadlocks; concurrent tests remain required.
- Verify every way to read or write request actions and conversations is
  blocked symmetrically, including request owners, helpers, direct table
  operations, all RPCs, and concurrent sends/acceptances. Test whether old
  messages remain readable after block; the current restrictive SELECT
  policies hide conversation history for either blocked participant.

### SECURITY DEFINER, search path, grants and RLS bypass

- The proposals generally use `SECURITY DEFINER`, `SET search_path=pg_catalog`,
  schema-qualified application objects, explicit owner transfer to `postgres`,
  and revoke/grant EXECUTE. Preserve all four. Ownership transfer is mandatory;
  if unavailable, stop for security review rather than choosing an arbitrary
  owner. Verify `prosecdef`, `proconfig`, owner, and ACL from catalogs.
- A SECURITY DEFINER owner can bypass RLS. Each public RPC therefore needs
  explicit `auth.uid()` checks, participant/owner checks, validated state
  transitions, fixed search path, qualified relations, and authenticated-only
  EXECUTE. Never grant EXECUTE to `PUBLIC` or `anon`; never grant client table
  writes that bypass the reviewed RPC invariants.
- The safety proposal grants authenticated EXECUTE on
  `alano_private.current_user_blocked(uuid)` and
  `alano_private.current_user_blocks_help_request(uuid)` so RLS can call them.
  Both accept caller-chosen object IDs and return booleans, creating a
  relationship-presence oracle if `alano_private` is exposed through
  PostgREST. `supabase/config.toml` does not specify `[api].schemas`, so this
  file alone cannot prove the schema is unexposed. Before adoption, positively
  verify runtime PostgREST exposure and ensure no RPC path exposes those
  helpers; otherwise redesign the policy predicates. Do not grant EXECUTE to
  `service_role` unnecessarily.
- The SQL preflight currently checks required tables/types/RLS and some
  constraints, but does not establish the full effective policy/grant contract
  or all SECURITY DEFINER ownership behavior. Extend it with effective
  privilege, policy composition (permissive and restrictive), function owner,
  `search_path`, execute ACL, schema exposure, trigger coverage, and object
  collision assertions.

## Feature release gates and smallest viable scope

The owner-approved goal is the full MVP: help requests/offers, companionship,
matching, messaging, community, reporting, blocking, and payments. Preserve
that scope, but gate each user-to-user feature until its corresponding backend,
privacy controls, moderation operations, and isolated multi-account tests have
passed. Payment/profile migrations remain separate and unchanged.

Keep `HELP_OFFER_WORKFLOW_RELEASED = false`, `SAFETY_REPORTING_RELEASED = false`,
and the unreleased-help disclosure
until the base help schema, requester-offer migration, report/block controls,
moderation RPC workflow, and multi-account tests all pass. The request UI's current interest-only
behavior should remain accurately described as interest only; do not imply a
match, contact, or transfer of money.

The goal remains the full MVP. Release each capability only after its database
and UI behavior, ownership checks, moderation path where applicable, and
isolated multi-account verification pass. Existing profile/payment work stays
in place and is not a substitute for the social-feature gates.

## Test plan and acceptance checklist

All tests below are future acceptance criteria; none are claimed as run here.

1. **Source consolidation** — exact one canonical migration per object; no
   duplicate definitions; clean SQL parse/static review; fresh isolated local
   database applies in dependency order; second application fails safely at an
   explicit conflict guard rather than silently altering state.
2. **Least-privilege audit** — `anon` has no social/help access; authenticated
   has only reviewed column/table privileges; effective grants include no
   unintended `TRUNCATE`, `REFERENCES`, or `TRIGGER`; no service-role grant is
   broader than server operations need.
3. **Companionship** — two accounts can discover only active listings; cannot
   modify another listing; self-request rejected; only participants read a
   connection; only allowed recipient/requester transitions work; duplicate
   requests and concurrent transitions do not create duplicate/invalid rows.
4. **Community** — test the approved visibility rule with owner, other
   authenticated user and anon; forged author rejected; body validation and
   owner-only update/delete enforced; blocked content is hidden both ways.
5. **Messages** — accepted participants can read/send; pending/closed/nonmember
   reads and writes fail; forged sender and direct update/delete fail; both
   users lose visibility after block as specified.
6. **Help base and interest actions** — owner can create/edit/close only own
   requests; request privacy and status transitions match decisions; helper
   can only write own action; invalid request, self-action, closed request,
   forged user and duplicate race are rejected.
7. **Requester offers** — pending offer visible only to owner and helper; decline
   creates no conversation; exactly one accepted helper under concurrency;
   accepted action cannot be changed; only participants can read/message;
   closed conversations reject sends but preserve history until retention
   policy says otherwise; closed requests reject responses.
8. **Safety** — reports reject own/unknown/nonparticipant targets and over-limit
   submissions; no client can list reports or blocks of another user; block
   hides discovery, posts, requests, actions, connections and old messages;
   direct writes and all RPC writes are blocked; block/accept/send races end in
   a consistent closed/blocked state; unblock behavior matches the chosen
   pending-offer policy.
9. **Moderation and retention** — approved staff workflow can inspect only
   authorized reports, access is audited, retention/deletion behavior is tested,
   and support operations have a documented response process.
10. **UI/browser** — two- and three-account real local sessions verify RLS,
    ownership, block/report behavior, messaging, reload persistence, and
    visibility. Keep offer-release flag off until all help-specific criteria
    pass.

The existing `npm test` suite is static/mocked according to the audit baseline;
it cannot establish database RLS, grants, function ownership, PostgREST schema
exposure or real multi-account browser behavior. Add isolated disposable local
database integration coverage before a social launch.

## Technical gates before any local application

1. Verify the actual PostgREST exposed schema list and ensure `alano_private` is
   excluded; if not, redesign caller-queryable RLS predicates.
2. Verify deployment ability to
   assign SECURITY DEFINER function ownership to `postgres`.
3. Confirm the local schema is still free of conflicts and identify a
   disposable isolated database for integration tests.
4. Complete privacy/legal review of report retention and account deletion
   before public launch; drafts contain no purge scheduler. Seed the initial
   moderator only through a separately reviewed trusted-owner action.
5. Review the connection/message/help lock ordering and run concurrent
   block/accept/send tests; particularly ensure the offer RPC takes the pair
   advisory lock before its action-row lock.
6. Review database transition triggers and confirm they match every action the
   current browser UI permits, including owner edits and request deletion.
