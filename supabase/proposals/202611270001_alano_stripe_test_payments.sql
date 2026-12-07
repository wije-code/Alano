-- PROPOSAL ONLY: Alano Stripe test-mode service purchases and refunds.
-- Do not execute until reviewed and approved. This is a paid service from Alano,
-- not a person-to-person transfer. Repeat purchases are allowed after a prior
-- order is terminal; only one pending checkout per user is allowed at a time.
begin;

create table public.alano_payment_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  request_id uuid not null,
  amount integer not null default 1000 check (amount = 1000),
  currency text not null default 'gbp' check (currency = 'gbp'),
  status text not null default 'pending' check (status in ('pending','paid','expired','failed')),
  stripe_session_id text unique,
  stripe_payment_intent_id text unique,
  refunded_amount integer not null default 0 check (refunded_amount between 0 and amount),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, request_id),
  unique (id, user_id)
);

create unique index alano_payment_orders_one_pending_user_idx
  on public.alano_payment_orders(user_id) where status='pending';
create index alano_payment_orders_user_created_idx on public.alano_payment_orders(user_id, created_at desc);

create table public.alano_payment_webhook_events (
  event_id text primary key,
  event_type text not null,
  received_at timestamptz not null default now()
);

create table public.alano_payment_refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null,
  user_id uuid not null references auth.users(id) on delete restrict,
  request_id uuid,
  source text not null default 'alano' check (source in ('alano','external')),
  amount integer not null check (amount between 1 and 1000),
  status text not null default 'reserved' check (status in ('reserved','requires_action','pending','succeeded','failed','canceled')),
  stripe_refund_id text unique,
  stripe_event_created bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (order_id, user_id) references public.alano_payment_orders(id, user_id) on delete restrict,
  unique (user_id, order_id, request_id),
  check ((source='alano' and request_id is not null) or (source='external' and request_id is null))
);

create index alano_payment_refunds_order_status_idx on public.alano_payment_refunds(order_id, status);

-- Service-only tables: RLS with no client policies and no grants to API roles.
alter table public.alano_payment_orders enable row level security;
alter table public.alano_payment_webhook_events enable row level security;
alter table public.alano_payment_refunds enable row level security;
revoke all on public.alano_payment_orders, public.alano_payment_webhook_events, public.alano_payment_refunds from public, anon, authenticated;
revoke all on table public.alano_payment_orders, public.alano_payment_webhook_events, public.alano_payment_refunds from service_role;
grant select (id, user_id, amount, currency, status, refunded_amount, created_at, stripe_session_id)
  on table public.alano_payment_orders to service_role;
grant update (stripe_session_id, status, updated_at)
  on table public.alano_payment_orders to service_role;
grant select (id, user_id, order_id, amount, status)
  on table public.alano_payment_refunds to service_role;
grant update (status, updated_at)
  on table public.alano_payment_refunds to service_role;

-- Idempotently return this request's order, or reuse the user's single active
-- order. A transaction advisory lock plus the partial unique index closes races.
create or replace function public.get_or_create_alano_payment_order(p_user_id uuid, p_request_id uuid)
returns table(order_id uuid, owner_id uuid, price_pence integer, payment_currency text,
              order_status text, checkout_session_id text, order_created_at timestamptz)
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_order public.alano_payment_orders%rowtype;
begin
  if p_user_id is null or p_request_id is null then raise exception 'User and request IDs are required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  select o.* into v_order from public.alano_payment_orders as o
   where o.user_id=p_user_id and o.request_id=p_request_id for update;
  if found then
    return query select v_order.id, v_order.user_id, v_order.amount, v_order.currency, v_order.status, v_order.stripe_session_id, v_order.created_at;
    return;
  end if;

  select o.* into v_order from public.alano_payment_orders as o
   where o.user_id=p_user_id and o.status='pending' for update;
  if found then
    return query select v_order.id, v_order.user_id, v_order.amount, v_order.currency, v_order.status, v_order.stripe_session_id, v_order.created_at;
    return;
  end if;

  insert into public.alano_payment_orders(user_id,request_id,amount,currency,status)
    values(p_user_id,p_request_id,1000,'gbp','pending') returning * into v_order;
  return query select v_order.id, v_order.user_id, v_order.amount, v_order.currency, v_order.status, v_order.stripe_session_id, v_order.created_at;
end;
$$;
alter function public.get_or_create_alano_payment_order(uuid,uuid) owner to postgres;
revoke all on function public.get_or_create_alano_payment_order(uuid,uuid) from public, anon, authenticated;
grant execute on function public.get_or_create_alano_payment_order(uuid,uuid) to service_role;

-- Serializes each user's refund reservations on the order row. Existing active
-- reservations are reused for same-amount retries, even if the browser lost its
-- original response/request ID. Only one refund can be in flight per order.
create unique index alano_payment_refunds_one_active_per_order_idx
  on public.alano_payment_refunds(order_id)
  where status in ('reserved','requires_action','pending');

create or replace function public.reserve_alano_payment_refund(
  p_user_id uuid, p_order_id uuid, p_request_id uuid, p_amount integer
) returns table(refund_id uuid, stripe_payment_intent_id text, reserved_amount integer,
                refund_status text, stripe_refund_id text, refund_request_id uuid, refund_created_at timestamptz)
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_order public.alano_payment_orders%rowtype;
  v_refund public.alano_payment_refunds%rowtype;
  v_reserved integer;
begin
  if p_amount is null or p_amount < 1 or p_amount > 1000 then raise exception 'Invalid refund amount'; end if;
  select o.* into v_order from public.alano_payment_orders as o
   where o.id=p_order_id and o.user_id=p_user_id for update;
  if not found then raise exception 'Payment not found'; end if;

  select r.* into v_refund from public.alano_payment_refunds as r
   where r.user_id=p_user_id and r.order_id=p_order_id and r.request_id=p_request_id for update;
  if found then
    if v_refund.amount <> p_amount then raise exception 'Refund request ID already used'; end if;
    return query select v_refund.id, v_order.stripe_payment_intent_id, v_refund.amount,
      v_refund.status, v_refund.stripe_refund_id, v_refund.request_id, v_refund.created_at;
    return;
  end if;

  select r.* into v_refund from public.alano_payment_refunds as r
   where r.order_id=p_order_id and r.status in ('reserved','requires_action','pending') for update;
  if found then
    if v_refund.amount <> p_amount then raise exception 'A different refund is still pending'; end if;
    return query select v_refund.id, v_order.stripe_payment_intent_id, v_refund.amount,
      v_refund.status, v_refund.stripe_refund_id, v_refund.request_id, v_refund.created_at;
    return;
  end if;

  if v_order.status <> 'paid' or v_order.stripe_payment_intent_id is null then raise exception 'Payment is not refundable'; end if;
  select coalesce(sum(r.amount) filter (where r.status in ('reserved','requires_action','pending','succeeded')),0)
    into v_reserved from public.alano_payment_refunds as r where r.order_id=p_order_id;
  if v_reserved + p_amount > v_order.amount then raise exception 'Refund exceeds refundable balance'; end if;

  insert into public.alano_payment_refunds(user_id,order_id,request_id,source,amount,status)
   values(p_user_id,p_order_id,p_request_id,'alano',p_amount,'reserved') returning * into v_refund;
  return query select v_refund.id, v_order.stripe_payment_intent_id, v_refund.amount,
    v_refund.status, v_refund.stripe_refund_id, v_refund.request_id, v_refund.created_at;
end;
$$;
alter function public.reserve_alano_payment_refund(uuid,uuid,uuid,integer) owner to postgres;
revoke all on function public.reserve_alano_payment_refund(uuid,uuid,uuid,integer) from public, anon, authenticated;
grant execute on function public.reserve_alano_payment_refund(uuid,uuid,uuid,integer) to service_role;

-- Record the Stripe refund ID while leaving the reservation active until a
-- verified refund event establishes its current status.
create or replace function public.attach_alano_stripe_refund(p_refund_id uuid, p_stripe_refund_id text)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.alano_payment_refunds as r set stripe_refund_id=coalesce(r.stripe_refund_id,p_stripe_refund_id), updated_at=now()
   where r.id=p_refund_id and r.source='alano'
     and (r.stripe_refund_id is null or r.stripe_refund_id=p_stripe_refund_id);
  if not found then raise exception 'Refund reservation no longer matches Stripe'; end if;
end;
$$;
alter function public.attach_alano_stripe_refund(uuid,text) owner to postgres;
revoke all on function public.attach_alano_stripe_refund(uuid,text) from public, anon, authenticated;
grant execute on function public.attach_alano_stripe_refund(uuid,text) to service_role;

-- Event receipt, order transition/refund-ledger update, and event de-duplication
-- commit atomically. Any raised error rolls back the event ID insert too.
create or replace function public.apply_alano_stripe_event(p_event_id text, p_event_type text, p_action jsonb)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_order public.alano_payment_orders%rowtype;
  v_refund public.alano_payment_refunds%rowtype;
  v_count integer;
  v_incoming_status text;
  v_current_rank integer;
  v_incoming_rank integer;
  v_total_refunded integer;
begin
  insert into public.alano_payment_webhook_events(event_id,event_type) values(p_event_id,p_event_type)
   on conflict do nothing;
  if not found then return false; end if;

  if p_action->>'kind'='paid' then
    select o.* into v_order from public.alano_payment_orders as o
     where o.id=(p_action->>'orderId')::uuid and o.user_id=(p_action->>'userId')::uuid for update;
    if not found then raise exception 'Paid event order/user does not exist'; end if;
    if v_order.amount <> 1000 or v_order.currency <> 'gbp'
       or p_action->>'amount' <> '1000' or p_action->>'currency' <> 'gbp' then
      raise exception 'Paid event amount/currency does not match order';
    end if;
    if v_order.status='paid'
       and v_order.stripe_session_id=p_action->>'sessionId'
       and v_order.stripe_payment_intent_id=p_action->>'paymentIntentId' then return true; end if;
    if v_order.status <> 'pending'
       or (v_order.stripe_session_id is not null and v_order.stripe_session_id <> p_action->>'sessionId')
       or (v_order.stripe_payment_intent_id is not null and v_order.stripe_payment_intent_id <> p_action->>'paymentIntentId') then
      raise exception 'Paid event does not match the pending Stripe session';
    end if;
    update public.alano_payment_orders as o set status='paid',
      stripe_session_id=p_action->>'sessionId', stripe_payment_intent_id=p_action->>'paymentIntentId', updated_at=now()
     where o.id=v_order.id and o.user_id=v_order.user_id and o.status='pending'
       and o.amount=1000 and o.currency='gbp'
       and (o.stripe_session_id is null or o.stripe_session_id=p_action->>'sessionId')
       and (o.stripe_payment_intent_id is null or o.stripe_payment_intent_id=p_action->>'paymentIntentId');
    get diagnostics v_count = row_count;
    if v_count <> 1 then raise exception 'Paid event did not update exactly one order'; end if;

  elsif p_action->>'kind' in ('expired','failed') then
    select o.* into v_order from public.alano_payment_orders as o
     where o.id=(p_action->>'orderId')::uuid and o.user_id=(p_action->>'userId')::uuid for update;
    if not found then raise exception 'Terminal event order/user does not exist'; end if;
    if v_order.status='paid' or v_order.status in ('expired','failed') then
      if v_order.stripe_session_id=p_action->>'sessionId' then return true; end if;
      raise exception 'Terminal event session does not match order';
    end if;
    update public.alano_payment_orders as o set status=case p_action->>'kind' when 'expired' then 'expired' else 'failed' end,
      stripe_session_id=coalesce(o.stripe_session_id,p_action->>'sessionId'), updated_at=now()
     where o.id=v_order.id and o.user_id=v_order.user_id and o.status='pending'
       and (o.stripe_session_id is null or o.stripe_session_id=p_action->>'sessionId');
    get diagnostics v_count = row_count;
    if v_count <> 1 then raise exception 'Terminal event did not update exactly one pending order'; end if;

  elsif p_action->>'kind'='refund' then
    select o.* into v_order from public.alano_payment_orders as o
     where o.stripe_payment_intent_id=p_action->>'paymentIntentId' for update;
    -- Events for other Stripe products on the same account are safely ignored.
    if not found then
      if p_action->>'reservationId' is not null then raise exception 'Alano refund payment does not exist'; end if;
      return true;
    end if;
    if v_order.amount <> 1000 or v_order.currency <> 'gbp'
       or (p_action->>'amount')::integer < 1 or (p_action->>'amount')::integer > v_order.amount then
      raise exception 'Refund event does not match payment amount';
    end if;
    v_incoming_status := p_action->>'status';
    if v_incoming_status not in ('pending','requires_action','succeeded','failed','canceled') then raise exception 'Unknown Stripe refund status'; end if;

    if p_action->>'reservationId' is not null then
      select r.* into v_refund from public.alano_payment_refunds as r
       where r.id=(p_action->>'reservationId')::uuid and r.order_id=v_order.id for update;
      if not found or v_refund.amount <> (p_action->>'amount')::integer then raise exception 'Refund reservation does not match Stripe refund'; end if;
      if v_refund.stripe_refund_id is not null and v_refund.stripe_refund_id <> p_action->>'refundId' then raise exception 'Stripe refund ID mismatch'; end if;
    else
      select r.* into v_refund from public.alano_payment_refunds as r
       where r.stripe_refund_id=p_action->>'refundId' for update;
      if found and (v_refund.order_id <> v_order.id or v_refund.amount <> (p_action->>'amount')::integer) then
        raise exception 'External refund identity mismatch';
      end if;
    end if;

    if found then
      v_current_rank := case v_refund.status when 'succeeded' then 3 when 'failed' then 2 when 'canceled' then 2 else 1 end;
      v_incoming_rank := case v_incoming_status when 'succeeded' then 3 when 'failed' then 2 when 'canceled' then 2 else 1 end;
      if v_refund.stripe_event_created is null
         or v_incoming_rank > v_current_rank
         or (v_incoming_rank = v_current_rank and (p_action->>'eventCreated')::bigint > v_refund.stripe_event_created) then
        update public.alano_payment_refunds as r set status=v_incoming_status,
          stripe_refund_id=p_action->>'refundId',
          stripe_event_created=greatest(coalesce(r.stripe_event_created,0),(p_action->>'eventCreated')::bigint), updated_at=now()
         where r.id=v_refund.id;
      end if;
    else
      insert into public.alano_payment_refunds(order_id,user_id,request_id,source,amount,status,stripe_refund_id,stripe_event_created)
       values(v_order.id,v_order.user_id,null,'external',(p_action->>'amount')::integer,v_incoming_status,
              p_action->>'refundId',(p_action->>'eventCreated')::bigint);
    end if;

    select coalesce(sum(r.amount) filter (where r.status='succeeded'),0)::integer
      into v_total_refunded from public.alano_payment_refunds as r where r.order_id=v_order.id;
    update public.alano_payment_orders as o set refunded_amount=v_total_refunded, updated_at=now()
     where o.id=v_order.id;
  end if;
  return true;
end;
$$;
alter function public.apply_alano_stripe_event(text,text,jsonb) owner to postgres;
revoke all on function public.apply_alano_stripe_event(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.apply_alano_stripe_event(text,text,jsonb) to service_role;

commit;
