-- Record provider-reported Stripe balance transactions separately from order
-- charges and refunds. Existing orders remain untouched and have NULL status.
begin;

alter table public.alano_payment_orders
  add column stripe_fee_status text,
  add column stripe_balance_transaction_id text,
  add column stripe_balance_amount integer,
  add column stripe_balance_currency text,
  add column stripe_processing_fee_amount integer,
  add column stripe_net_amount integer,
  add column stripe_fee_details jsonb;

alter table public.alano_payment_orders
  add constraint alano_payment_orders_fee_status_check
    check (stripe_fee_status is null or stripe_fee_status in ('pending','available')),
  add constraint alano_payment_orders_fee_values_check
    check (
      (stripe_fee_status = 'available'
        and stripe_balance_transaction_id is not null
        and stripe_balance_amount is not null
        and stripe_balance_amount > 0
        and stripe_balance_currency is not null
        and stripe_balance_currency ~ '^[a-z]{3}$'
        and stripe_processing_fee_amount is not null
        and stripe_processing_fee_amount >= 0
        and stripe_net_amount is not null
        and stripe_net_amount >= 0
        and stripe_net_amount = stripe_balance_amount - stripe_processing_fee_amount
        and stripe_fee_details is not null
        and jsonb_typeof(stripe_fee_details) = 'array')
      or (stripe_fee_status is distinct from 'available'
        and stripe_balance_transaction_id is null
        and stripe_balance_amount is null
        and stripe_balance_currency is null
        and stripe_processing_fee_amount is null
        and stripe_net_amount is null
        and stripe_fee_details is null)
    );

create unique index alano_payment_orders_balance_transaction_unique_idx
  on public.alano_payment_orders (stripe_balance_transaction_id)
  where stripe_balance_transaction_id is not null;

-- The payment/refund tables are service-role only. Grant the history function
-- access to fee fields while keeping direct client access revoked.
grant select (
  stripe_fee_status, stripe_balance_transaction_id, stripe_balance_amount,
  stripe_balance_currency, stripe_processing_fee_amount, stripe_net_amount,
  stripe_fee_details
) on table public.alano_payment_orders to service_role;
grant update (
  stripe_fee_status, stripe_balance_transaction_id, stripe_balance_amount,
  stripe_balance_currency, stripe_processing_fee_amount, stripe_net_amount,
  stripe_fee_details
) on table public.alano_payment_orders to service_role;

create or replace function public.mark_alano_payment_fee_pending(
  p_order_id uuid,
  p_payment_intent_id text
)
returns void
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.alano_payment_orders as o
     set stripe_fee_status = coalesce(o.stripe_fee_status, 'pending')
   where o.id = p_order_id
     and o.status = 'paid'
     and o.stripe_payment_intent_id = p_payment_intent_id;
  if not found then raise exception 'Paid Alano order does not match Stripe PaymentIntent'; end if;
end;
$$;
alter function public.mark_alano_payment_fee_pending(uuid,text) owner to postgres;
revoke all on function public.mark_alano_payment_fee_pending(uuid,text) from public, anon, authenticated;
grant execute on function public.mark_alano_payment_fee_pending(uuid,text) to service_role;

create or replace function public.record_alano_payment_fee(
  p_order_id uuid,
  p_payment_intent_id text,
  p_balance_transaction_id text,
  p_balance_amount integer,
  p_balance_currency text,
  p_fee_amount integer,
  p_net_amount integer,
  p_fee_details jsonb
)
returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_order public.alano_payment_orders%rowtype;
begin
  if p_balance_transaction_id is null or p_balance_transaction_id = ''
     or p_balance_amount is null or p_balance_amount <= 0
     or p_balance_currency is null or p_balance_currency !~ '^[a-z]{3}$'
     or p_fee_amount is null or p_fee_amount < 0
     or p_net_amount is null or p_net_amount < 0
     or p_balance_amount - p_fee_amount <> p_net_amount
     or p_fee_details is null or jsonb_typeof(p_fee_details) <> 'array' then
    raise exception 'Invalid Stripe balance transaction fee data';
  end if;

  select o.* into v_order
    from public.alano_payment_orders as o
   where o.id = p_order_id
     and o.status = 'paid'
     and o.stripe_payment_intent_id = p_payment_intent_id
   for update;
  if not found then raise exception 'Paid Alano order does not match Stripe PaymentIntent'; end if;

  if v_order.stripe_fee_status = 'available' then
    if v_order.stripe_balance_transaction_id = p_balance_transaction_id
       and v_order.stripe_balance_amount = p_balance_amount
       and v_order.stripe_balance_currency = p_balance_currency
       and v_order.stripe_processing_fee_amount = p_fee_amount
       and v_order.stripe_net_amount = p_net_amount
       and v_order.stripe_fee_details = p_fee_details then
      return false;
    end if;
    raise exception 'Known Stripe balance transaction fee cannot be overwritten';
  end if;
  if v_order.stripe_fee_status not in ('pending') and v_order.stripe_fee_status is not null then
    raise exception 'Stripe fee status is not recordable';
  end if;

  update public.alano_payment_orders as o
     set stripe_fee_status = 'available',
         stripe_balance_transaction_id = p_balance_transaction_id,
         stripe_balance_amount = p_balance_amount,
         stripe_balance_currency = p_balance_currency,
         stripe_processing_fee_amount = p_fee_amount,
         stripe_net_amount = p_net_amount,
         stripe_fee_details = p_fee_details,
         updated_at = now()
   where o.id = p_order_id;
  return true;
end;
$$;
alter function public.record_alano_payment_fee(uuid,text,text,integer,text,integer,integer,jsonb) owner to postgres;
revoke all on function public.record_alano_payment_fee(uuid,text,text,integer,text,integer,integer,jsonb) from public, anon, authenticated;
grant execute on function public.record_alano_payment_fee(uuid,text,text,integer,text,integer,integer,jsonb) to service_role;

commit;
