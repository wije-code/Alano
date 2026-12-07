# Alano safety runtime validation matrix (disposable database only)

This is an execution specification, not evidence that any case ran. Do not run
it until the disposable project, API, fixture credentials, fixture rows, and
read-only privileged connection are independently verified. The help-offer
SQL proposal remains unapplied without separate approval. Every test write
must use a dedicated synthetic fixture. Stop on the first HTTP 500, unexpected
state, identity mismatch, or incomplete readback.

The current help-offer runner records case/status output and checks privileged
fixture snapshots that include synthetic action,
request, companionship-connection, and help-conversation states. API success
is established by those state deltas, never by HTTP 204 alone. HTTP 204 with
an unchanged snapshot is an RLS-filtered zero-row no-op, not a successful
mutation. Never log response bodies, tokens, report details, or personal data.

## Test matrix

| Area / case | Synthetic setup and authenticated role | Operation and expected outcome | Independent before/after assertions |
|---|---|---|---|
| Offer: valid insert | Open request owned by a different synthetic user; no action row; helper session | POST `help_request_actions` with own `user_id`, `action=offered`; 201/204 | Exactly one new helper action; request status, connection rows, and help conversations unchanged. A 204 with no new row fails. |
| Offer: self-offer | Request owner session and own open request | Insert offered action; deny (401/403, expected SQLSTATE 42501 where emitted) | No action, request, connection, or conversation delta. |
| Offer: cross-account actor | Helper session submits another account's `user_id` | Insert; deny (403 / 42501 where emitted) | Full scoped snapshot unchanged. |
| Offer: unauthenticated | No bearer token | Insert; 401/403 | Full scoped snapshot unchanged. |
| Offer: null / omitted / unsupported action | Helper session, dedicated open request | Insert each malformed payload; deny; verify SQLSTATE when the API exposes it | Full scoped snapshot unchanged for each payload. |
| Offer: closed / nonexistent request | Helper session; closed request and unused UUID | Insert offered action; deny | No action or related-state delta. Confirm the closed request remains closed. |
| Offer: blocked pair | Independently verified existing block fixture | Insert offered action; deny; blocked request must remain invisible under caller RLS | Privileged snapshot confirms no action; request and relationship state unchanged. |
| PATCH: helper pass/offer/withdraw | Helper-owned action on an open request, initially absent | Create `passed`; PATCH to `offered`; PATCH to `withdrawn`; each permitted operation must show the exact privileged delta | Confirm each successful action value from the privileged read-only snapshot. Confirm request, connection, and conversation state unchanged. This specifically runtime-tests the pre-existing invoker-rights `SELECT ... FOR SHARE` UPDATE guard. |
| PATCH: invalid transition | Same helper after `passed` | PATCH directly to `withdrawn`; reject (400 / SQLSTATE 22023) | Full action/request/connection/conversation state unchanged. |
| PATCH: unauthorised user | Existing helper action; a distinct third account | PATCH the helper's row. Accept 401/403, or a PostgREST 204 only when the privileged snapshot proves zero rows changed | Do not count 204 as mutation success. Snapshot must be byte-equivalent at the semantic-row level. |
| Block lifecycle | Dedicated pair with pending help offer, pending/accepted companionship connection, active help conversation, representative listings/posts/requests/messages | Block through authenticated `block_alano_user`; expect RPC success | Privileged snapshot must show block present, pending offers permanently withdrawn, active connections cancelled, active help conversations closed. Verify both parties cannot read protected counterpart listings/posts/requests/connections/messages while blocked and cannot initiate offer/message/connection writes. Each denied write has an unchanged snapshot. |
| Unblock lifecycle | Same dedicated blocked pair | Authenticated `unblock_alano_user`; expect true only when the block row is removed | Verify block absent; previously cancelled connections stay cancelled, closed conversations stay closed, withdrawn offers stay withdrawn, and no new rows or restored states appear. Verify only visibility allowed by the approved policy returns; do not assume conversation reopening. |
| Concurrent acceptances | One open request with two independently seeded pending offers from different helpers; no accepted response/conversation | Send both owner `respond_to_help_offer(...,'accepted')` RPCs concurrently | Exactly one accepted helper (including the partial unique constraint), at most one conversation, loser remains unaccepted/unchanged or is rejected with the documented conflict SQLSTATE. Request remains open unless the approved workflow says otherwise. Capture both statuses and snapshot. |
| Acceptance versus block race | Dedicated open request with one pending offer for the pair and no conversation | Concurrent owner acceptance and owner block RPC | Final state must contain the block; the offer is either accepted before block or withdrawn if block wins; any created conversation must be closed. No active conversation or duplicate accepted helper may remain. Both responses and final privileged state are required. |
| Report storage privacy | Only after the reviewed safety migration and private schema configuration are verified; synthetic reporter, target, and moderator identities | Ordinary user/anon attempts REST access to `alano_private.user_safety_reports`, notes, events, and moderator RPCs | Direct table reads/writes denied or schema unavailable; no report contents returned. Read-only privileged baseline proves no rows changed. Ordinary-user moderator list/get/review denied (403 / 42501), with report/notes/events unchanged. |
| Report submission | **Currently blocked by design:** 009 does not grant `submit_alano_safety_report` to authenticated; reporting gate remains disabled | Do not try to enable or invoke it as a successful flow. After separate review/approval only, submit a synthetic report through the authenticated RPC and verify moderator-only retrieval plus audit event | Before enablement: record as BLOCKED/NOT RUN. After approval: synthetic report appears once, private to moderator workflow, status `new`, audit event exists; reporter/reported user cannot read report/internal notes. Do not include report text in logs. |
| Account access (existing profiles) | Two synthetic authenticated users with separate profile rows | Each user reads/updates only their own profile; attempt cross-user read, insert and update | Owner's own read/write behaves as policy permits; other user's protected row is not returned or mutated. Verify with privileged read-only before/after snapshots. This does not prove access to `auth.users` internals or account deletion. |
| Account access/deletion | No account-deletion workflow or retention implementation exists in inspected app/schema | No deletion request/API test is currently defined; do not delete synthetic auth users | Mark NOT IMPLEMENTED / NOT TESTABLE until an approved deletion and evidence-retention contract exists. Current foreign-key cascades and `SET NULL` rules alone do not establish compliant account deletion or report retention. |
| Unexpected server error | Apply as a rule to every HTTP/RPC operation above | Any HTTP 500 (or unexpected 5xx) is immediate FAIL and stops sequence | Capture only status, case name, timestamp, and redacted server-side diagnostic reference. Do not treat 500 as an expected denial or retry automatically. |

## Prerequisites and evidence

Before runtime execution, verify through the already-authorised path: disposable
Compose project/container/network/volume identity; loopback-only API and DB
ports; exact applied migration/proposal hashes and outcomes; current runtime
schema list; proposal hash and approval state; separate synthetic account
identities and fixture ownership; moderator enrollment (if approved); and a
read-only privileged DB connection scoped to the disposable database only.

The existing offer runner currently requires `ALANO_TEST_ANON_KEY`, owner,
helper, and other-user bearer tokens; open/closed/update/blocked request IDs;
and `ALANO_TEST_FIXTURE_DB_URL`. The block/unblock, concurrency, report, and
profile cases still need a separately reviewed fixture contract and runner
implementation: dedicated pair/request IDs, pre-existing connection and
conversation IDs, two pending helper offers for competing acceptance, and
owner/other-user profile IDs. Do not infer these fixtures from production or
reuse existing payment/safety records. Report tests additionally need an
approved moderator identity. The proposal intentionally grants no authenticated
EXECUTE on report submission, so that positive submission test needs a separate
release/security approval and remains blocked. No account-deletion test can be
specified until that feature and retention behavior are designed.

For each case retain case name, account role (not account details), request
method/RPC, HTTP status, SQLSTATE if available, and semantic before/after
snapshots. Store logs with restrictive permissions. Never expose tokens,
passwords, database URLs, report text, customer/personal data, or full IDs.

No runtime test is passed by this matrix or by static/unit tests.
