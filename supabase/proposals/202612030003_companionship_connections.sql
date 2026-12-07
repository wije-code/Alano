-- REVIEW ONLY. Canonical consolidation draft; NOT a migration history entry.
-- Reuses the deployment proposal's locked state transitions and the companion
-- proposal's explicit owner/privilege controls. Apply only in isolated local
-- staging after preflight; do not run both legacy definitions.
begin;

do $preflight$
begin
 if to_regclass('public.companionship_listings') is null then
  raise exception 'The reviewed companionship-listings prerequisite is missing.';
 end if;
 if not exists(select 1 from information_schema.columns where table_schema='public'
      and table_name='companionship_listings' and column_name='id' and udt_name='uuid')
    or not exists(select 1 from information_schema.columns where table_schema='public'
      and table_name='companionship_listings' and column_name='user_id' and udt_name='uuid')
    or not exists(select 1 from information_schema.columns where table_schema='public'
      and table_name='companionship_listings' and column_name='is_active' and udt_name='bool') then
  raise exception 'The companionship-listings schema differs from the reviewed prerequisite.';
 end if;
 if not exists(select 1 from pg_class where oid='public.companionship_listings'::regclass and relrowsecurity) then
  raise exception 'RLS must be enabled on companionship_listings before connections are added.';
 end if;
 if exists(select 1 from public.companionship_listings group by id,user_id having count(*)>1)
    or exists(select 1 from public.companionship_listings group by id having count(distinct user_id)>1) then
  raise exception 'Existing listing identity rows do not support the owner-bound foreign key.';
 end if;
 if to_regclass('public.companionship_listings_id_user_id_connection_fk_idx') is not null then
  raise exception 'The required listing-owner index name already exists; inspect before continuing.';
 end if;
end;
$preflight$;

create unique index companionship_listings_id_user_id_connection_fk_idx
  on public.companionship_listings(id,user_id);

create table public.companionship_connections (
 id uuid primary key default gen_random_uuid(),
 listing_id uuid not null,
 requester_id uuid not null references auth.users(id) on delete cascade,
 recipient_id uuid not null references auth.users(id) on delete cascade,
 status text not null default 'pending'
   check(status in ('pending','accepted','declined','cancelled')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 responded_at timestamptz,
 constraint companionship_connections_not_self check(requester_id<>recipient_id),
 constraint companionship_connections_one_request_per_pair unique(listing_id,requester_id),
 constraint companionship_connections_response_timestamp check(
   (status='pending' and responded_at is null) or
   (status<>'pending' and responded_at is not null)),
 constraint companionship_connections_listing_owner_fk
   foreign key(listing_id,recipient_id)
   references public.companionship_listings(id,user_id) on delete cascade
);
create index companionship_connections_requester_status_idx
 on public.companionship_connections(requester_id,status,updated_at desc);
create index companionship_connections_recipient_status_idx
 on public.companionship_connections(recipient_id,status,updated_at desc);

alter table public.companionship_connections enable row level security;
revoke all on table public.companionship_connections from public,anon,authenticated,service_role;
revoke insert,update,delete on table public.companionship_connections from public,anon,authenticated,service_role;
revoke insert(id,listing_id,requester_id,recipient_id,status,created_at,updated_at,responded_at)
 on public.companionship_connections from public,anon,authenticated,service_role;
revoke update(id,listing_id,requester_id,recipient_id,status,created_at,updated_at,responded_at)
 on public.companionship_connections from public,anon,authenticated,service_role;
grant select on public.companionship_connections to authenticated;
create policy companionship_connections_select_participant
 on public.companionship_connections for select to authenticated
 using(requester_id=(select auth.uid()) or recipient_id=(select auth.uid()));

create function public.request_companionship_connection(p_listing_id uuid)
returns public.companionship_connections language plpgsql security definer
set search_path=pg_catalog as $function$
declare v_requester uuid:=auth.uid(); v_recipient uuid;
        v_connection public.companionship_connections%rowtype;
begin
 if v_requester is null then raise exception 'Sign in to request a connection.' using errcode='42501'; end if;
 select l.user_id into v_recipient from public.companionship_listings l
  where l.id=p_listing_id and l.is_active for share;
 if not found then raise exception 'The listing is unavailable.' using errcode='P0002'; end if;
 if v_requester=v_recipient then raise exception 'You cannot request your own listing.' using errcode='22023'; end if;
 insert into public.companionship_connections(listing_id,requester_id,recipient_id)
 values(p_listing_id,v_requester,v_recipient)
 on conflict(listing_id,requester_id) do nothing returning * into v_connection;
 if not found then
  select c.* into v_connection from public.companionship_connections c
   where c.listing_id=p_listing_id and c.requester_id=v_requester for update;
 end if;
 if not found or v_connection.id is null then raise exception 'The request could not be created.' using errcode='40001'; end if;
 if v_connection.status in('declined','cancelled') then
  raise exception 'A request for this listing has already been finalized.' using errcode='23505';
 end if;
 return v_connection;
end $function$;
alter function public.request_companionship_connection(uuid) owner to postgres;

create function public.transition_companionship_connection(p_connection_id uuid,p_next_status text)
returns public.companionship_connections language plpgsql security definer
set search_path=pg_catalog as $function$
declare v_actor uuid:=auth.uid(); v_connection public.companionship_connections%rowtype;
        v_listing_active boolean; v_now timestamptz:=clock_timestamp();
begin
 if v_actor is null then raise exception 'Sign in to update a connection request.' using errcode='42501'; end if;
 if p_next_status is null or p_next_status not in('accepted','declined','cancelled') then
  raise exception 'That connection status transition is not allowed.' using errcode='22023';
 end if;
 select c.* into v_connection from public.companionship_connections c
  where c.id=p_connection_id and (c.requester_id=v_actor or c.recipient_id=v_actor);
 if not found or v_connection.status<>'pending' then raise exception 'The request was not found or is no longer pending.' using errcode='55000'; end if;
 if p_next_status='cancelled' then
  if v_connection.requester_id<>v_actor then raise exception 'Only the requester can cancel.' using errcode='42501'; end if;
 elsif v_connection.recipient_id<>v_actor then raise exception 'Only the recipient can accept or decline.' using errcode='42501'; end if;
 select l.is_active into v_listing_active from public.companionship_listings l
  where l.id=v_connection.listing_id for share;
 if not found then raise exception 'The listing is no longer available.' using errcode='55000'; end if;
 select c.* into v_connection from public.companionship_connections c
  where c.id=p_connection_id and (c.requester_id=v_actor or c.recipient_id=v_actor) for update;
 if not found or v_connection.status<>'pending' then raise exception 'The request was not found or is no longer pending.' using errcode='55000'; end if;
 if (p_next_status='cancelled' and v_connection.requester_id<>v_actor)
    or (p_next_status<>'cancelled' and v_connection.recipient_id<>v_actor) then
  raise exception 'You are not allowed to make this transition.' using errcode='42501';
 end if;
 if p_next_status='accepted' and not v_listing_active then raise exception 'The listing is no longer active.' using errcode='55000'; end if;
 update public.companionship_connections set status=p_next_status,updated_at=v_now,responded_at=v_now
  where id=p_connection_id and status='pending' returning * into v_connection;
 if not found then raise exception 'The request changed before the transition completed.' using errcode='40001'; end if;
 return v_connection;
end $function$;
alter function public.transition_companionship_connection(uuid,text) owner to postgres;

revoke all on function public.request_companionship_connection(uuid) from public,anon,authenticated,service_role;
revoke all on function public.transition_companionship_connection(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.request_companionship_connection(uuid) to authenticated;
grant execute on function public.transition_companionship_connection(uuid,text) to authenticated;
commit;
