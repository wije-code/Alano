-- PROPOSAL ONLY. Review the live schema and policies before applying.
-- This migration is separate from financial-help actions and companionship messages.
-- SUPERSEDED / DO NOT APPLY alongside the canonical sequence.
-- Use supabase/proposals/202612030003_companionship_connections.sql instead.

begin;

-- The existing listing table has id as its primary key and user_id as its owner.
-- This composite key lets each connection row prove that recipient_id owns listing_id.
create unique index companionship_listings_id_user_id_connection_fk_idx
  on public.companionship_listings (id, user_id);

create table public.companionship_connections (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null,
  requester_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint companionship_connections_not_self
    check (requester_id <> recipient_id),
  constraint companionship_connections_one_request_per_pair
    unique (listing_id, requester_id),
  constraint companionship_connections_response_timestamp
    check ((status = 'pending' and responded_at is null)
      or (status <> 'pending' and responded_at is not null)),
  constraint companionship_connections_listing_owner_fk
    foreign key (listing_id, recipient_id)
    references public.companionship_listings (id, user_id)
    on delete cascade
);

create index companionship_connections_requester_status_idx
  on public.companionship_connections (requester_id, status, updated_at desc);

create index companionship_connections_recipient_status_idx
  on public.companionship_connections (recipient_id, status, updated_at desc);

alter table public.companionship_connections enable row level security;

revoke all on table public.companionship_connections from anon, public, authenticated;
revoke insert, update on table public.companionship_connections from anon, public, authenticated;
revoke insert (id, listing_id, requester_id, recipient_id, status, created_at, updated_at, responded_at)
  on table public.companionship_connections from anon, public, authenticated;
revoke update (id, listing_id, requester_id, recipient_id, status, created_at, updated_at, responded_at)
  on table public.companionship_connections from anon, public, authenticated;
grant select on table public.companionship_connections to authenticated;

create policy companionship_connections_select_participant
  on public.companionship_connections
  for select
  to authenticated
  using (
    requester_id = (select auth.uid())
    or recipient_id = (select auth.uid())
  );

-- No direct INSERT, UPDATE, or DELETE grants/policies are given to clients.
-- The RPCs below validate the allowed transition and run atomically in the database.

create function public.request_companionship_connection(p_listing_id uuid)
returns public.companionship_connections
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_requester_id uuid := auth.uid();
  v_recipient_id uuid;
  v_connection public.companionship_connections%rowtype;
begin
  if v_requester_id is null then
    raise exception 'Sign in to request a connection.' using errcode = '42501';
  end if;

  select listing.user_id
    into v_recipient_id
    from public.companionship_listings as listing
   where listing.id = p_listing_id
     and listing.is_active = true
   for share;

  if not found then
    raise exception 'The listing is unavailable.' using errcode = 'P0002';
  end if;
  if v_requester_id = v_recipient_id then
    raise exception 'You cannot request a connection to your own listing.' using errcode = '22023';
  end if;

  insert into public.companionship_connections (listing_id, requester_id, recipient_id)
  values (p_listing_id, v_requester_id, v_recipient_id)
  on conflict (listing_id, requester_id)
  do nothing
  returning * into v_connection;

  if not found then
    select connection.*
      into v_connection
      from public.companionship_connections as connection
     where connection.listing_id = p_listing_id
       and connection.requester_id = v_requester_id
     order by connection.created_at desc
     limit 1;
  end if;

  if v_connection.id is null then
    raise exception 'The connection request could not be created.' using errcode = '40001';
  end if;
  if v_connection.status in ('declined', 'cancelled') then
    raise exception 'A request for this listing has already been finalized.' using errcode = '23505';
  end if;
  return v_connection;
end;
$function$;

-- Keep SECURITY DEFINER execution under the trusted Supabase database owner.
-- Apply this proposal using a role permitted to transfer ownership to postgres.
alter function public.request_companionship_connection(uuid) owner to postgres;

create function public.transition_companionship_connection(
  p_connection_id uuid,
  p_next_status text
)
returns public.companionship_connections
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_actor_id uuid := auth.uid();
  v_connection public.companionship_connections%rowtype;
  v_listing_id uuid;
  v_listing_active boolean;
  v_now timestamptz := clock_timestamp();
begin
  if v_actor_id is null then
    raise exception 'Sign in to update a connection request.' using errcode = '42501';
  end if;
  if p_next_status is null or p_next_status not in ('accepted', 'declined', 'cancelled') then
    raise exception 'That connection status transition is not allowed.' using errcode = '22023';
  end if;

  select connection.*
    into v_connection
    from public.companionship_connections as connection
   where connection.id = p_connection_id
     and (connection.requester_id = v_actor_id or connection.recipient_id = v_actor_id);

  if not found or v_connection.status <> 'pending' then
    raise exception 'The request was not found or is no longer pending.' using errcode = '55000';
  end if;
  if p_next_status = 'cancelled' then
    if v_connection.requester_id <> v_actor_id then
      raise exception 'Only the requester can cancel a pending request.' using errcode = '42501';
    end if;
  elsif v_connection.recipient_id <> v_actor_id then
    raise exception 'Only the recipient can accept or decline a pending request.' using errcode = '42501';
  end if;

  v_listing_id := v_connection.listing_id;
  select listing.is_active
    into v_listing_active
    from public.companionship_listings as listing
   where listing.id = v_listing_id
   for share;
  if not found then
    raise exception 'The listing is no longer available.' using errcode = '55000';
  end if;

  -- Lock the listing before the connection row, matching request creation's lock order.
  select connection.*
    into v_connection
    from public.companionship_connections as connection
   where connection.id = p_connection_id
     and (connection.requester_id = v_actor_id or connection.recipient_id = v_actor_id)
   for update;
  if not found or v_connection.status <> 'pending' then
    raise exception 'The request was not found or is no longer pending.' using errcode = '55000';
  end if;
  if (p_next_status = 'cancelled' and v_connection.requester_id <> v_actor_id)
     or (p_next_status <> 'cancelled' and v_connection.recipient_id <> v_actor_id) then
    raise exception 'You are not allowed to make this transition.' using errcode = '42501';
  end if;
  if p_next_status = 'accepted' and not v_listing_active then
    raise exception 'The listing is no longer active.' using errcode = '55000';
  end if;

  update public.companionship_connections
     set status = p_next_status,
         updated_at = v_now,
         responded_at = v_now
   where id = p_connection_id
     and status = 'pending'
  returning * into v_connection;

  if not found then
    raise exception 'The request changed before the transition completed.' using errcode = '40001';
  end if;
  return v_connection;
end;
$function$;

alter function public.transition_companionship_connection(uuid, text) owner to postgres;

revoke all on function public.request_companionship_connection(uuid) from public, anon;
grant execute on function public.request_companionship_connection(uuid) to authenticated;

revoke all on function public.transition_companionship_connection(uuid, text) from public, anon;
grant execute on function public.transition_companionship_connection(uuid, text) to authenticated;

commit;
