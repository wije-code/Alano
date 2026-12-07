# Requester help-offer workflow: review and staging verification

Status: local proposal and UI only. The migration has not been applied, the UI
release flag in `index.html` is `false`, and no database/browser verification
has been performed for this workflow. Keep the existing interest-only/no-contact
disclosure until the migration is deployed and these checks pass.

## Design decisions

- A requester response is stored separately from the helper's `action`.
- Existing `offered` rows with no response become pending only while their
  request is open. The supplied pre-migration staging count was zero.
- MVP allows at most one accepted helper per request. The RPC locks the request
  row before checking and setting a response, then a unique partial index backs
  up the invariant. The request remains open so other offers can be declined;
  additional acceptance attempts are rejected server-side.
- Accepted action rows must remain `offered`; helpers cannot change or withdraw
  an accepted action, including through a direct update.
- Help conversations and messages are separate from companionship messaging.
  Participants can read history after closure, while RLS blocks further inserts.
- Functions are intended to be owned by `postgres`. Run the read-only preflight
  first; if the deployment role cannot assign that owner, stop for review.

## Manual staging verification still required

Only after a reviewed migration is separately approved and applied to
Pink-staging:

1. Run read-only post-deployment verification queries. Confirm the new columns,
   constraints, indexes, policies, narrow action grants, message and conversation
   RLS, both function definitions/owners, and execute ACLs. In the preflight,
   object-name conflicts should now be present; privilege/policy/function outputs
   should match the reviewed design.
2. With two existing staging accounts, create an open request and helper offer.
   Confirm only the requester sees the pending offer and helper sees only their
   own action/response. Confirm declining creates no conversation.
3. Accept an offer. Confirm one conversation exists for that request/helper,
   both participants can see and message it, a nonparticipant cannot read either
   table, and a forged sender is rejected.
4. Attempt to accept a second helper for the same request, retry the accepted
   offer, and race two acceptances. Confirm all but the first acceptance fail
   and no duplicate conversation is created.
5. Attempt to withdraw/change an accepted action directly as its helper; verify
   the database rejects it. Close the conversation and verify new messages fail
   while both participants can still read prior history.
6. Close the request in another session and try to respond to a pending offer;
   verify the RPC rejects it. Verify declined offers and remaining pending rows
   behave as intended.
7. Keep the staging-specific third-account privacy test deferred until the
   sign-up rate limit clears; do not treat the original-project test as staging
   evidence.
8. Only after database and UI behavior is verified should a separate release
   change enable the frontend flag and retire the old disclosure.
# SUPERSEDED TECHNICAL REVIEW

The technical SQL plan and preflight in this note are superseded by the
canonical 202612030001–202612030010 review sequence. The owner-approved product
decisions remain recorded in
`supabase/proposals/202612020001_alano_mvp_schema_consolidation_review.md`.
Do not use this note as an apply checklist.
