-- REVIEW-ONLY DATABASE TEST SCRIPT. NOT EXECUTED.
--
-- Run only after the payment proposal has been reviewed and applied to a fresh,
-- disposable Supabase local project on PostgreSQL 17. The project must use a new
-- project ID and empty project-specific volumes. First audit the merged Compose
-- file and actual port mappings; connect only through its verified 127.0.0.1 DB
-- port. Never use a hosted Supabase URL.
--
-- SQL cannot prove that its client connected through loopback or identify the
-- Supabase project ID. The invocation below is therefore part of the safety
-- preflight, not an optional convenience. `application_name` and the explicit
-- confirmation are additional guards, not substitutes for auditing Compose.
--
-- This psql script requires two existing disposable local Auth test users.
-- Supply their UUIDs with -v alano_user_a=... and -v alano_user_b=...; no
-- credentials belong in this file. Local Auth user creation/cleanup is a
-- separate Auth API/Edge Runtime setup step and is not tested here.
--
-- Example invocation template (replace the port and UUID placeholders only
-- after local-only endpoint and fixture review):
-- PGAPPNAME=alano-local-payment-validation psql -X -h 127.0.0.1 \
--   -p <audited-loopback-db-port> -U postgres -d postgres \
--   -v ON_ERROR_STOP=1 \
--   -v alano_local_confirmation=I_CONFIRM_FRESH_LOCAL_PG17 \
--   -v alano_user_a=<local-auth-user-a-uuid> \
--   -v alano_user_b=<local-auth-user-b-uuid> \
--   -f supabase/proposals/202611280001_alano_stripe_test_payments_local_validation.sql

\set ON_ERROR_STOP on

\if :{?alano_local_confirmation}
\else
  \echo 'STOP: missing local disposable database confirmation.'
  \quit 3
\endif
\if :{?alano_user_a}
\else
  \echo 'STOP: missing first disposable local Auth user UUID.'
  \quit 3
\endif
\if :{?alano_user_b}
\else
  \echo 'STOP: missing second disposable local Auth user UUID.'
  \quit 3
\endif

SELECT :'alano_local_confirmation' = 'I_CONFIRM_FRESH_LOCAL_PG17' AS alano_confirmed \gset
\if :alano_confirmed
\else
  \echo 'STOP: confirmation value does not match.'
  \quit 3
\endif

BEGIN;

CREATE TEMP TABLE alano_validation_users ON COMMIT DROP AS
SELECT :'alano_user_a'::uuid AS user_a, :'alano_user_b'::uuid AS user_b;

DO $preflight$
DECLARE
  v_user_a uuid;
  v_user_b uuid;
BEGIN
  SELECT user_a, user_b INTO v_user_a, v_user_b FROM alano_validation_users;
  IF v_user_a = v_user_b THEN
    RAISE EXCEPTION 'Preflight failed: two distinct Auth fixtures are required.';
  END IF;
  IF current_setting('server_version_num')::integer / 10000 <> 17 THEN
    RAISE EXCEPTION 'Preflight failed: this script requires PostgreSQL 17.';
  END IF;
  IF current_setting('application_name') <> 'alano-local-payment-validation' THEN
    RAISE EXCEPTION 'Preflight failed: wrong application_name; use the documented local invocation.';
  END IF;
  IF current_database() <> 'postgres' OR session_user <> 'postgres' THEN
    RAISE EXCEPTION 'Preflight failed: expected the disposable local Supabase postgres database and role.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres' AND rolsuper) THEN
    RAISE EXCEPTION 'Preflight failed: postgres superuser role is unavailable.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    RAISE EXCEPTION 'Preflight failed: expected local Supabase API roles are missing.';
  END IF;
  IF to_regclass('auth.users') IS NULL
     OR to_regclass('public.alano_payment_orders') IS NULL
     OR to_regclass('public.alano_payment_webhook_events') IS NULL
     OR to_regclass('public.alano_payment_refunds') IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: Supabase Auth or the reviewed payment proposal is missing.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_user_a)
     OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_user_b) THEN
    RAISE EXCEPTION 'Preflight failed: supplied Auth fixture UUIDs are not present in this database.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.alano_payment_orders)
     OR EXISTS (SELECT 1 FROM public.alano_payment_webhook_events)
     OR EXISTS (SELECT 1 FROM public.alano_payment_refunds) THEN
    RAISE EXCEPTION 'Preflight failed: payment tables are not empty; use a fresh disposable project.';
  END IF;
END;
$preflight$;

-- Effective client grants, RLS state, service-role column scope, and RPC grants.
DO $privileges$
DECLARE
  v_role text;
  v_table text;
  v_fn regprocedure;
  v_col record;
  v_allowed_select text[];
  v_allowed_update text[];
  v_grant record;
BEGIN
  FOR v_table IN
    SELECT unnest(ARRAY[
      'public.alano_payment_orders',
      'public.alano_payment_webhook_events',
      'public.alano_payment_refunds'
    ])
  LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = v_table::regclass) THEN
      RAISE EXCEPTION 'RLS is not enabled on %.', v_table;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=split_part(v_table,'.',2)) THEN
      RAISE EXCEPTION 'Unexpected client policy exists on %.', v_table;
    END IF;

    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF has_table_privilege(v_role, v_table, 'SELECT') OR has_any_column_privilege(v_role, v_table, 'SELECT')
         OR has_table_privilege(v_role, v_table, 'INSERT') OR has_any_column_privilege(v_role, v_table, 'INSERT')
         OR has_table_privilege(v_role, v_table, 'UPDATE') OR has_any_column_privilege(v_role, v_table, 'UPDATE')
         OR has_table_privilege(v_role, v_table, 'DELETE')
         OR has_table_privilege(v_role, v_table, 'TRUNCATE')
         OR has_table_privilege(v_role, v_table, 'REFERENCES')
         OR has_table_privilege(v_role, v_table, 'TRIGGER') THEN
        RAISE EXCEPTION 'Unexpected effective table privilege for % on %.', v_role, v_table;
      END IF;
    END LOOP;
  END LOOP;

  IF NOT (SELECT rolbypassrls FROM pg_roles WHERE rolname='service_role') THEN
    RAISE EXCEPTION 'Expected Supabase service_role BYPASSRLS attribute is missing.';
  END IF;

  FOR v_grant IN
    SELECT * FROM (VALUES
      ('public.alano_payment_orders',
       ARRAY['id','user_id','amount','currency','status','refunded_amount','created_at','stripe_session_id']::text[],
       ARRAY['stripe_session_id','status','updated_at']::text[]),
      ('public.alano_payment_refunds',
       ARRAY['id','user_id','order_id','amount','status']::text[],
       ARRAY['status','updated_at']::text[]),
      ('public.alano_payment_webhook_events', ARRAY[]::text[], ARRAY[]::text[])
    ) AS expected(table_name, select_columns, update_columns)
  LOOP
    v_table := v_grant.table_name;
    v_allowed_select := v_grant.select_columns;
    v_allowed_update := v_grant.update_columns;

    IF has_table_privilege('service_role', v_table, 'INSERT')
       OR has_any_column_privilege('service_role', v_table, 'INSERT')
       OR has_table_privilege('service_role', v_table, 'DELETE')
       OR has_table_privilege('service_role', v_table, 'TRUNCATE')
       OR has_table_privilege('service_role', v_table, 'REFERENCES')
       OR has_table_privilege('service_role', v_table, 'TRIGGER') THEN
      RAISE EXCEPTION 'Unexpected service_role write/admin privilege on %.', v_table;
    END IF;

    FOR v_col IN
      SELECT attname::text AS column_name
        FROM pg_attribute
       WHERE attrelid = v_table::regclass AND attnum > 0 AND NOT attisdropped
    LOOP
      IF has_column_privilege('service_role', v_table, v_col.column_name, 'SELECT')
         IS DISTINCT FROM (v_col.column_name = ANY(v_allowed_select)) THEN
        RAISE EXCEPTION 'Unexpected service_role SELECT scope on %.%.', v_table, v_col.column_name;
      END IF;
      IF has_column_privilege('service_role', v_table, v_col.column_name, 'UPDATE')
         IS DISTINCT FROM (v_col.column_name = ANY(v_allowed_update)) THEN
        RAISE EXCEPTION 'Unexpected service_role UPDATE scope on %.%.', v_table, v_col.column_name;
      END IF;
    END LOOP;
  END LOOP;

  FOREACH v_fn IN ARRAY ARRAY[
    'public.get_or_create_alano_payment_order(uuid,uuid)'::regprocedure,
    'public.reserve_alano_payment_refund(uuid,uuid,uuid,integer)'::regprocedure,
    'public.attach_alano_stripe_refund(uuid,text)'::regprocedure,
    'public.apply_alano_stripe_event(text,text,jsonb)'::regprocedure
  ]
  LOOP
    IF NOT has_function_privilege('service_role', v_fn::oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'service_role cannot execute required RPC %.', v_fn;
    END IF;
    IF has_function_privilege('anon', v_fn::oid, 'EXECUTE')
       OR has_function_privilege('authenticated', v_fn::oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'Client role can execute service-only RPC %.', v_fn;
    END IF;
    IF NOT (SELECT prosecdef AND proowner = 'postgres'::regrole
              FROM pg_proc WHERE oid = v_fn::oid) THEN
      RAISE EXCEPTION 'RPC % is not SECURITY DEFINER owned by postgres.', v_fn;
    END IF;
  END LOOP;
END;
$privileges$;

-- All persistent test writes below are inside this transaction and are rolled
-- back at the end. Supplied Auth users are pre-existing local fixtures.
CREATE TEMP TABLE alano_validation_orders (test_key text PRIMARY KEY, order_id uuid NOT NULL) ON COMMIT DROP;
CREATE TEMP TABLE alano_validation_refunds (test_key text PRIMARY KEY, refund_id uuid NOT NULL) ON COMMIT DROP;

-- Checkout order idempotency and active-order reuse.
INSERT INTO alano_validation_orders
SELECT 'user_a_pending', order_id
  FROM public.get_or_create_alano_payment_order(
    (SELECT user_a FROM alano_validation_users), 'b1111111-1111-4111-8111-111111111111'
  );
DO $checkout$
DECLARE v_order_id uuid; v_retry_id uuid; v_active_id uuid;
BEGIN
  SELECT order_id INTO v_order_id FROM alano_validation_orders WHERE test_key='user_a_pending';
  SELECT order_id INTO v_retry_id
    FROM public.get_or_create_alano_payment_order(
      (SELECT user_a FROM alano_validation_users), 'b1111111-1111-4111-8111-111111111111'
    );
  SELECT order_id INTO v_active_id
    FROM public.get_or_create_alano_payment_order(
      (SELECT user_a FROM alano_validation_users), 'b2222222-2222-4222-8222-222222222222'
    );
  IF v_retry_id <> v_order_id OR v_active_id <> v_order_id THEN
    RAISE EXCEPTION 'Checkout retry/active-order reuse returned a different order.';
  END IF;
END;
$checkout$;

-- A second user gets a separate order for paid/refund/event tests.
INSERT INTO alano_validation_orders
SELECT 'user_b_paid', order_id
  FROM public.get_or_create_alano_payment_order(
    (SELECT user_b FROM alano_validation_users), 'c1111111-1111-4111-8111-111111111111'
  );
UPDATE public.alano_payment_orders
   SET stripe_session_id='cs_alano_local_validation_b'
 WHERE id=(SELECT order_id FROM alano_validation_orders WHERE test_key='user_b_paid');

DO $paid_event$
DECLARE v_order_id uuid; v_user_id uuid; v_result boolean;
BEGIN
  SELECT order_id INTO v_order_id FROM alano_validation_orders WHERE test_key='user_b_paid';
  SELECT user_b INTO v_user_id FROM alano_validation_users;
  v_result := public.apply_alano_stripe_event(
    'evt_alano_local_validation_paid', 'checkout.session.completed',
    jsonb_build_object('kind','paid','orderId',v_order_id,'userId',v_user_id,
      'sessionId','cs_alano_local_validation_b','paymentIntentId','pi_alano_local_validation_b',
      'amount',1000,'currency','gbp')
  );
  IF NOT v_result THEN RAISE EXCEPTION 'First paid event was incorrectly marked duplicate.'; END IF;
  v_result := public.apply_alano_stripe_event(
    'evt_alano_local_validation_paid', 'checkout.session.completed',
    jsonb_build_object('kind','paid','orderId',v_order_id,'userId',v_user_id,
      'sessionId','cs_alano_local_validation_b','paymentIntentId','pi_alano_local_validation_b',
      'amount',1000,'currency','gbp')
  );
  IF v_result THEN RAISE EXCEPTION 'Duplicate event was applied twice.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.alano_payment_orders WHERE id=v_order_id AND status='paid'
                 AND stripe_payment_intent_id='pi_alano_local_validation_b') THEN
    RAISE EXCEPTION 'Paid event did not transition the matching order.';
  END IF;
END;
$paid_event$;

-- Runtime constraint checks: fixed price/currency/status, unique keys, the
-- one-pending-order index, refund bounds/source checks, and composite ownership FK.
DO $constraints$
DECLARE v_order_a uuid; v_order_b uuid; v_user_a uuid; v_user_b uuid;
BEGIN
  SELECT order_id INTO v_order_a FROM alano_validation_orders WHERE test_key='user_a_pending';
  SELECT order_id INTO v_order_b FROM alano_validation_orders WHERE test_key='user_b_paid';
  SELECT user_a, user_b INTO v_user_a, v_user_b FROM alano_validation_users;

  BEGIN
    INSERT INTO public.alano_payment_orders(user_id,request_id,amount)
      VALUES(v_user_a,'d1111111-1111-4111-8111-111111111111',999);
    RAISE EXCEPTION 'Expected fixed-price constraint to reject amount 999.';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.alano_payment_orders(user_id,request_id,currency)
      VALUES(v_user_a,'d2222222-2222-4222-8222-222222222222','usd');
    RAISE EXCEPTION 'Expected currency constraint to reject usd.';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.alano_payment_orders(user_id,request_id,status)
      VALUES(v_user_a,'d3333333-3333-4333-8333-333333333333','refunded');
    RAISE EXCEPTION 'Expected order status constraint to reject refunded.';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.alano_payment_orders(user_id,request_id,status)
      VALUES(v_user_a,'d4444444-4444-4444-8444-444444444444','pending');
    RAISE EXCEPTION 'Expected one-pending-order index to reject a second pending order.';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.alano_payment_orders(user_id,request_id,status)
      VALUES(v_user_a,'b1111111-1111-4111-8111-111111111111','failed');
    RAISE EXCEPTION 'Expected user/request unique constraint to reject a duplicate.';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.alano_payment_orders(user_id,request_id,status,stripe_session_id)
      VALUES(v_user_a,'d9999999-9999-4999-8999-999999999999','failed','cs_alano_local_validation_b');
    RAISE EXCEPTION 'Expected Stripe Checkout session uniqueness to reject a duplicate.';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.alano_payment_orders(user_id,request_id,status,stripe_payment_intent_id)
      VALUES(v_user_a,'daaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','failed','pi_alano_local_validation_b');
    RAISE EXCEPTION 'Expected Stripe payment-intent uniqueness to reject a duplicate.';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    UPDATE public.alano_payment_orders SET refunded_amount=1001 WHERE id=v_order_b;
    RAISE EXCEPTION 'Expected refunded_amount bound to reject 1001.';
  EXCEPTION WHEN check_violation THEN NULL; END;

  BEGIN
    INSERT INTO public.alano_payment_refunds(user_id,order_id,request_id,amount)
      VALUES(v_user_b,v_order_b,'d5555555-5555-4555-8555-555555555555',0);
    RAISE EXCEPTION 'Expected refund amount constraint to reject zero.';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.alano_payment_refunds(user_id,order_id,request_id,amount)
      VALUES(v_user_b,v_order_b,'d6666666-6666-4666-8666-666666666666',1001);
    RAISE EXCEPTION 'Expected refund amount constraint to reject 1001.';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.alano_payment_refunds(user_id,order_id,request_id,source,amount)
      VALUES(v_user_b,v_order_b,NULL,'alano',10);
    RAISE EXCEPTION 'Expected Alano refund request-id check to reject NULL.';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.alano_payment_refunds(user_id,order_id,request_id,source,amount)
      VALUES(v_user_b,v_order_b,'d7777777-7777-4777-8777-777777777777','external',10);
    RAISE EXCEPTION 'Expected external refund request-id check to reject non-NULL.';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.alano_payment_refunds(user_id,order_id,request_id,amount)
      VALUES(v_user_a,v_order_b,'d8888888-8888-4888-8888-888888888888',10);
    RAISE EXCEPTION 'Expected composite order/user FK to reject the wrong owner.';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END;
$constraints$;

-- Failed webhook work must roll back its event receipt as well as the state change.
DO $rollback_test$
DECLARE v_event_id text := 'evt_alano_local_validation_rollback';
BEGIN
  BEGIN
    PERFORM public.apply_alano_stripe_event(
      v_event_id, 'checkout.session.completed',
      jsonb_build_object('kind','paid','orderId','ffffffff-ffff-4fff-8fff-ffffffffffff',
        'userId',(SELECT user_b FROM alano_validation_users),'sessionId','cs_missing',
        'paymentIntentId','pi_missing','amount',1000,'currency','gbp')
    );
    RAISE EXCEPTION 'Expected invalid paid event to fail.';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'Paid event order/user does not exist' THEN RAISE; END IF;
  END;
  IF EXISTS (SELECT 1 FROM public.alano_payment_webhook_events WHERE event_id=v_event_id) THEN
    RAISE EXCEPTION 'Failed webhook left a committed event receipt.';
  END IF;
END;
$rollback_test$;

-- Refund reservation reuse, ownership, bounds, attachment, and successful ledger accounting.
INSERT INTO alano_validation_refunds
SELECT 'refund_400', refund_id
  FROM public.reserve_alano_payment_refund(
    (SELECT user_b FROM alano_validation_users),
    (SELECT order_id FROM alano_validation_orders WHERE test_key='user_b_paid'),
    'e1111111-1111-4111-8111-111111111111', 400
  );
DO $refund_reservation$
DECLARE v_refund_id uuid; v_retry_id uuid; v_wrong_owner_id uuid;
BEGIN
  SELECT refund_id INTO v_refund_id FROM alano_validation_refunds WHERE test_key='refund_400';
  SELECT refund_id INTO v_retry_id FROM public.reserve_alano_payment_refund(
    (SELECT user_b FROM alano_validation_users),
    (SELECT order_id FROM alano_validation_orders WHERE test_key='user_b_paid'),
    'e1111111-1111-4111-8111-111111111111', 400
  );
  IF v_retry_id <> v_refund_id THEN RAISE EXCEPTION 'Same request retry created a new reservation.'; END IF;

  SELECT refund_id INTO v_retry_id FROM public.reserve_alano_payment_refund(
    (SELECT user_b FROM alano_validation_users),
    (SELECT order_id FROM alano_validation_orders WHERE test_key='user_b_paid'),
    'e2222222-2222-4222-8222-222222222222', 400
  );
  IF v_retry_id <> v_refund_id THEN RAISE EXCEPTION 'Same-amount active retry did not reuse reservation.'; END IF;

  BEGIN
    PERFORM public.reserve_alano_payment_refund(
      (SELECT user_b FROM alano_validation_users),
      (SELECT order_id FROM alano_validation_orders WHERE test_key='user_b_paid'),
      'e3333333-3333-4333-8333-333333333333', 600
    );
    RAISE EXCEPTION 'Expected a different active refund amount to be rejected.';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'A different refund is still pending' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.reserve_alano_payment_refund(
      (SELECT user_a FROM alano_validation_users),
      (SELECT order_id FROM alano_validation_orders WHERE test_key='user_b_paid'),
      'e4444444-4444-4444-8444-444444444444', 10
    );
    RAISE EXCEPTION 'Expected wrong-owner reservation to be rejected.';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'Payment not found' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.reserve_alano_payment_refund(
      (SELECT user_b FROM alano_validation_users),
      (SELECT order_id FROM alano_validation_orders WHERE test_key='user_b_paid'),
      'e5555555-5555-4555-8555-555555555555', 1001
    );
    RAISE EXCEPTION 'Expected hard refund limit to reject 1001.';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'Invalid refund amount' THEN RAISE; END IF;
  END;
END;
$refund_reservation$;

SELECT public.attach_alano_stripe_refund(
  (SELECT refund_id FROM alano_validation_refunds WHERE test_key='refund_400'),
  're_alano_local_validation_400'
);
SELECT public.apply_alano_stripe_event(
  'evt_alano_local_validation_refund_400', 'refund.updated',
  jsonb_build_object('kind','refund','paymentIntentId','pi_alano_local_validation_b',
    'refundId','re_alano_local_validation_400',
    'reservationId',(SELECT refund_id FROM alano_validation_refunds WHERE test_key='refund_400'),
    'amount',400,'status','succeeded','eventCreated',2000)
);
DO $refund_accounting$
DECLARE v_order_id uuid; v_total integer;
BEGIN
  SELECT order_id INTO v_order_id FROM alano_validation_orders WHERE test_key='user_b_paid';
  SELECT refunded_amount INTO v_total FROM public.alano_payment_orders WHERE id=v_order_id;
  IF v_total <> 400 THEN RAISE EXCEPTION 'Expected partial successful refund total 400; got %.', v_total; END IF;
  BEGIN
    PERFORM public.reserve_alano_payment_refund(
      (SELECT user_b FROM alano_validation_users), v_order_id,
      'e6666666-6666-4666-8666-666666666666', 601
    );
    RAISE EXCEPTION 'Expected reservation beyond remaining balance to fail.';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'Refund exceeds refundable balance' THEN RAISE; END IF;
  END;
END;
$refund_accounting$;

INSERT INTO alano_validation_refunds
SELECT 'refund_600', refund_id
  FROM public.reserve_alano_payment_refund(
    (SELECT user_b FROM alano_validation_users),
    (SELECT order_id FROM alano_validation_orders WHERE test_key='user_b_paid'),
    'e7777777-7777-4777-8777-777777777777', 600
  );
SELECT public.attach_alano_stripe_refund(
  (SELECT refund_id FROM alano_validation_refunds WHERE test_key='refund_600'),
  're_alano_local_validation_600'
);
SELECT public.apply_alano_stripe_event(
  'evt_alano_local_validation_refund_600', 'refund.updated',
  jsonb_build_object('kind','refund','paymentIntentId','pi_alano_local_validation_b',
    'refundId','re_alano_local_validation_600',
    'reservationId',(SELECT refund_id FROM alano_validation_refunds WHERE test_key='refund_600'),
    'amount',600,'status','succeeded','eventCreated',2100)
);
DO $refund_full_balance$
DECLARE v_order_id uuid; v_total integer;
BEGIN
  SELECT order_id INTO v_order_id FROM alano_validation_orders WHERE test_key='user_b_paid';
  SELECT refunded_amount INTO v_total FROM public.alano_payment_orders WHERE id=v_order_id;
  IF v_total <> 1000 THEN RAISE EXCEPTION 'Expected full refund total 1000; got %.', v_total; END IF;
  BEGIN
    PERFORM public.reserve_alano_payment_refund(
      (SELECT user_b FROM alano_validation_users), v_order_id,
      'e8888888-8888-4888-8888-888888888888', 1
    );
    RAISE EXCEPTION 'Expected any further refund to exceed the balance.';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'Refund exceeds refundable balance' THEN RAISE; END IF;
  END;
END;
$refund_full_balance$;

-- Pending expiration and terminal behavior. This checks the database RPC, not
-- the Edge Function's call to Stripe Checkout; that requires local Edge Runtime.
UPDATE public.alano_payment_orders
   SET stripe_session_id='cs_alano_local_validation_a'
 WHERE id=(SELECT order_id FROM alano_validation_orders WHERE test_key='user_a_pending');
SELECT public.apply_alano_stripe_event(
  'evt_alano_local_validation_expired', 'checkout.session.expired',
  jsonb_build_object('kind','expired',
    'orderId',(SELECT order_id FROM alano_validation_orders WHERE test_key='user_a_pending'),
    'userId',(SELECT user_a FROM alano_validation_users),
    'sessionId','cs_alano_local_validation_a')
);
DO $expiration$
DECLARE v_order_id uuid; v_status text; v_retry_status text; v_new_id uuid;
BEGIN
  SELECT order_id INTO v_order_id FROM alano_validation_orders WHERE test_key='user_a_pending';
  SELECT status INTO v_status FROM public.alano_payment_orders WHERE id=v_order_id;
  IF v_status <> 'expired' THEN RAISE EXCEPTION 'Pending order did not expire.'; END IF;
  SELECT order_status INTO v_retry_status FROM public.get_or_create_alano_payment_order(
    (SELECT user_a FROM alano_validation_users), 'b1111111-1111-4111-8111-111111111111'
  );
  IF v_retry_status <> 'expired' THEN RAISE EXCEPTION 'Retry did not preserve terminal expired state.'; END IF;
  SELECT order_id INTO v_new_id FROM public.get_or_create_alano_payment_order(
    (SELECT user_a FROM alano_validation_users), 'b3333333-3333-4333-8333-333333333333'
  );
  IF v_new_id = v_order_id THEN RAISE EXCEPTION 'New request did not create a new terminal-cycle order.'; END IF;

  BEGIN
    PERFORM public.apply_alano_stripe_event(
      'evt_alano_local_validation_paid_after_expiry', 'checkout.session.completed',
      jsonb_build_object('kind','paid','orderId',v_order_id,
        'userId',(SELECT user_a FROM alano_validation_users),
        'sessionId','cs_alano_local_validation_a','paymentIntentId','pi_expired_not_paid',
        'amount',1000,'currency','gbp')
    );
    RAISE EXCEPTION 'Expected a paid event after expiration to be rejected.';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'Paid event does not match the pending Stripe session' THEN RAISE; END IF;
  END;

  -- Expiration notification for an already-paid matching session is a no-op.
  PERFORM public.apply_alano_stripe_event(
    'evt_alano_local_validation_expired_after_paid', 'checkout.session.expired',
    jsonb_build_object('kind','expired',
      'orderId',(SELECT order_id FROM alano_validation_orders WHERE test_key='user_b_paid'),
      'userId',(SELECT user_b FROM alano_validation_users),
      'sessionId','cs_alano_local_validation_b')
  );
  IF NOT EXISTS (SELECT 1 FROM public.alano_payment_orders WHERE id=(SELECT order_id FROM alano_validation_orders WHERE test_key='user_b_paid') AND status='paid') THEN
    RAISE EXCEPTION 'Expiration notification changed a paid terminal order.';
  END IF;
END;
$expiration$;

-- External refund accounting and stale-event ordering on the new user-A order.
UPDATE public.alano_payment_orders
   SET stripe_session_id='cs_alano_local_validation_a2'
 WHERE id=(SELECT order_id FROM public.alano_payment_orders
           WHERE user_id=(SELECT user_a FROM alano_validation_users)
             AND request_id='b3333333-3333-4333-8333-333333333333');
SELECT public.apply_alano_stripe_event(
  'evt_alano_local_validation_paid_a2', 'checkout.session.completed',
  jsonb_build_object('kind','paid',
    'orderId',(SELECT order_id FROM public.alano_payment_orders
               WHERE user_id=(SELECT user_a FROM alano_validation_users)
                 AND request_id='b3333333-3333-4333-8333-333333333333'),
    'userId',(SELECT user_a FROM alano_validation_users),
    'sessionId','cs_alano_local_validation_a2','paymentIntentId','pi_alano_local_validation_a2',
    'amount',1000,'currency','gbp')
);
SELECT public.apply_alano_stripe_event(
  'evt_alano_local_validation_external_refund', 'refund.updated',
  jsonb_build_object('kind','refund','paymentIntentId','pi_alano_local_validation_a2',
    'refundId','re_alano_local_validation_external','reservationId',NULL,
    'amount',250,'status','succeeded','eventCreated',3000)
);
SELECT public.apply_alano_stripe_event(
  'evt_alano_local_validation_external_refund_stale', 'refund.updated',
  jsonb_build_object('kind','refund','paymentIntentId','pi_alano_local_validation_a2',
    'refundId','re_alano_local_validation_external','reservationId',NULL,
    'amount',250,'status','pending','eventCreated',2000)
);
DO $external_refund$
DECLARE v_order_id uuid; v_total integer;
BEGIN
  SELECT id INTO v_order_id FROM public.alano_payment_orders
   WHERE user_id=(SELECT user_a FROM alano_validation_users)
     AND request_id='b3333333-3333-4333-8333-333333333333';
  SELECT refunded_amount INTO v_total FROM public.alano_payment_orders WHERE id=v_order_id;
  IF v_total <> 250 THEN RAISE EXCEPTION 'External/stale refund accounting expected 250; got %.', v_total; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.alano_payment_refunds
                 WHERE order_id=v_order_id AND source='external' AND request_id IS NULL
                   AND status='succeeded' AND stripe_refund_id='re_alano_local_validation_external') THEN
    RAISE EXCEPTION 'External refund ledger row was not preserved as succeeded.';
  END IF;
END;
$external_refund$;

ROLLBACK;
\echo 'Sequential database checks passed and their transaction was rolled back.'
\echo 'Checkout concurrency, Auth/Edge HTTP ownership, Stripe signature verification, and provider recovery remain separate tests.'

-- MANUAL CONCURRENCY TEST (not run by this single-session script):
-- Use two psql sessions against the same audited local endpoint and the supplied
-- user_a fixture. Session 1:
--   BEGIN;
--   SET LOCAL ROLE service_role;
--   SELECT * FROM public.get_or_create_alano_payment_order(
--     '<user-a-uuid>'::uuid, 'f1111111-1111-4111-8111-111111111111'::uuid);
-- Keep session 1 open. Session 2, before session 1 commits:
--   BEGIN;
--   SET LOCAL ROLE service_role;
--   SELECT * FROM public.get_or_create_alano_payment_order(
--     '<user-a-uuid>'::uuid, 'f2222222-2222-4222-8222-222222222222'::uuid);
-- It should block on the per-user advisory lock. Commit session 1; session 2
-- should return the same order_id. Commit session 2, then verify exactly one
-- pending row exists for user_a and both returned IDs match. Clean up only the
-- exact returned row in this disposable database, or discard the fresh project.
