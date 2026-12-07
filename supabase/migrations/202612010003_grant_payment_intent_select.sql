-- Allow the authenticated fee-reconciliation function's server-side,
-- owner-scoped lookup to read the stored PaymentIntent ID.
begin;

grant select (stripe_payment_intent_id)
  on table public.alano_payment_orders
  to service_role;

commit;
