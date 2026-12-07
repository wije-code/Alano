-- REVIEW ONLY. Canonical help-offer/conversation migration draft; NOT applied.
-- Adapted from 202611260001_requester_help_offers.sql to depend on the approved
-- base contract in 202612030006_help_request_base.sql and pair-lock helper in
-- 202612030007_alano_private_pair_lock.sql. Do not execute until preflight,
-- policy/grant review and isolated-local tests are approved.
-- One-shot and atomic. Do not add IF NOT EXISTS to mask schema conflicts.
--
-- Depends on base tables/columns/constraints and helper RLS/grants created by
-- 202612030006_help_request_base.sql. Existing offered actions on open requests
-- become pending offers. A separate safety migration permanently withdraws
-- pending offers between a pair when either blocks the other.
--
-- Approved MVP: at most one accepted helper per request while the request is
-- open. The request remains open so other offers may be declined.
-- The RPC locks the request before checking/updating an offer; a partial unique
-- index is the final backstop. Other pending offers may still be declined.
-- Accepted offers must retain action='offered', preventing direct helper
-- UPDATE(action) from withdrawing or changing them.

begin;

do $preflight$
declare v_action_pk text[];
begin
  if to_regclass('public.help_requests') is null
     or to_regclass('public.help_request_actions') is null then
    raise exception 'Expected staging help request tables are missing.';
  end if;
  if not exists (select 1 from pg_class where oid='public.help_requests'::regclass and relrowsecurity)
     or not exists (select 1 from pg_class where oid='public.help_request_actions'::regclass and relrowsecurity) then
    raise exception 'RLS must remain enabled on both help request tables.';
  end if;
  select array_agg(a.attname::text order by k.ordinality) into v_action_pk
    from pg_constraint c
    join lateral unnest(c.conkey) with ordinality k(attnum,ordinality) on true
    join pg_attribute a on a.attrelid=c.conrelid and a.attnum=k.attnum
   where c.conrelid='public.help_request_actions'::regclass and c.contype='p';
  if v_action_pk is distinct from array['user_id','request_id']::text[] then
    raise exception 'help_request_actions primary key differs from the audited composite key.';
  end if;
  if not exists(select 1 from information_schema.columns where table_schema='public'
       and table_name='help_requests' and column_name='user_id' and data_type='uuid')
     or not exists(select 1 from information_schema.columns where table_schema='public'
       and table_name='help_requests' and column_name='status' and data_type='text')
     or not exists(select 1 from information_schema.columns where table_schema='public'
       and table_name='help_request_actions' and column_name='action' and data_type='text')
     or not exists(select 1 from information_schema.columns where table_schema='public'
       and table_name='help_request_actions' and column_name='updated_at') then
    raise exception 'The live help-request columns differ from the audited contract.';
  end if;
  -- Refuse even an effective pre-existing API-role TRUNCATE grant. The later
  -- migration guard repeats these checks after revocation to catch inheritance.
  if has_table_privilege('anon','public.help_request_actions','TRUNCATE')
     or has_table_privilege('authenticated','public.help_request_actions','TRUNCATE')
     or has_table_privilege('anon','public.help_request_actions','REFERENCES')
     or has_table_privilege('authenticated','public.help_request_actions','REFERENCES')
     or has_table_privilege('anon','public.help_request_actions','TRIGGER')
     or has_table_privilege('authenticated','public.help_request_actions','TRIGGER') then
    raise exception 'An API role has effective TRUNCATE, REFERENCES, or TRIGGER privilege; stop for grant-source review.';
  end if;
  if exists (
    select 1 from information_schema.columns
     where table_schema='public' and table_name='help_request_actions'
       and column_name in ('requester_response','requester_responded_at')
  ) or to_regclass('public.help_request_conversations') is not null
     or to_regclass('public.help_request_messages') is not null
     or to_regclass('public.help_request_actions_pending_offers_request_idx') is not null
     or to_regclass('public.help_request_actions_one_accepted_per_request_idx') is not null
     or exists (select 1 from pg_policy where polrelid='public.help_request_actions'::regclass
                and polname='help_request_actions_request_owner_pending_offers')
     or to_regprocedure('public.respond_to_help_offer(uuid,uuid,text)') is not null
     or to_regprocedure('public.send_help_request_message(uuid,text)') is not null
     or to_regprocedure('public.close_help_request_conversation(uuid)') is not null then
    raise exception 'A proposed object name already exists; inspect staging and revise this one-time proposal.';
  end if;
end;
$preflight$;

alter table public.help_request_actions
  add column requester_response text,
  add column requester_responded_at timestamptz;

alter table public.help_request_actions
  add constraint help_request_actions_requester_response_check
    check (requester_response is null or requester_response in ('accepted','declined')) not valid,
  add constraint help_request_actions_requester_response_time_check
    check ((requester_response is null and requester_responded_at is null)
        or (requester_response is not null and requester_responded_at is not null)) not valid,
  add constraint help_request_actions_accepted_offer_remains_offered_check
    check (requester_response is distinct from 'accepted' or action='offered') not valid;

alter table public.help_request_actions
  validate constraint help_request_actions_requester_response_check,
  validate constraint help_request_actions_requester_response_time_check,
  validate constraint help_request_actions_accepted_offer_remains_offered_check;

-- Existing helper-own-row SELECT and helper INSERT/UPDATE policies are retained.
create policy help_request_actions_request_owner_pending_offers
  on public.help_request_actions for select to authenticated
  using (
    action='offered' and requester_response is null
    and exists (
      select 1 from public.help_requests request
       where request.id=help_request_actions.request_id
         and request.user_id=(select auth.uid()) and request.status='open'
    )
  );

create index help_request_actions_pending_offers_request_idx
  on public.help_request_actions(request_id,created_at,user_id)
  where action='offered' and requester_response is null;

-- Partial uniqueness enforces one accepted helper per request.
create unique index help_request_actions_one_accepted_per_request_idx
  on public.help_request_actions(request_id) where requester_response='accepted';

-- Revoke table-wide and audited column-level write privileges from API roles.
-- SELECT remains available under RLS. Helpers may insert action keys/action and
-- update only action; response fields are writable only inside the RPC.
revoke all privileges on table public.help_request_actions from public,anon,authenticated,service_role;
revoke select(user_id,request_id,action,created_at,updated_at,requester_response,requester_responded_at),
       insert(user_id,request_id,action,created_at,updated_at,requester_response,requester_responded_at),
       update(user_id,request_id,action,created_at,updated_at,requester_response,requester_responded_at),
       references(user_id,request_id,action,created_at,updated_at,requester_response,requester_responded_at)
  on table public.help_request_actions from public,anon,authenticated,service_role;
grant select on table public.help_request_actions to authenticated;
grant insert(user_id,request_id,action) on table public.help_request_actions to authenticated;
grant update(action) on table public.help_request_actions to authenticated;

do $grant_check$
begin
  if has_table_privilege('anon','public.help_request_actions','SELECT')
     or has_table_privilege('anon','public.help_request_actions','INSERT')
     or has_table_privilege('anon','public.help_request_actions','UPDATE')
     or has_table_privilege('anon','public.help_request_actions','DELETE')
     or has_table_privilege('anon','public.help_request_actions','TRUNCATE')
     or has_table_privilege('anon','public.help_request_actions','REFERENCES')
     or has_table_privilege('anon','public.help_request_actions','TRIGGER')
     or has_table_privilege('authenticated','public.help_request_actions','INSERT')
     or has_table_privilege('authenticated','public.help_request_actions','UPDATE')
     or has_table_privilege('authenticated','public.help_request_actions','DELETE')
     or has_table_privilege('authenticated','public.help_request_actions','TRUNCATE')
     or has_table_privilege('authenticated','public.help_request_actions','REFERENCES')
     or has_table_privilege('authenticated','public.help_request_actions','TRIGGER')
     or has_table_privilege('service_role','public.help_request_actions','SELECT')
     or has_table_privilege('service_role','public.help_request_actions','INSERT')
     or has_table_privilege('service_role','public.help_request_actions','UPDATE')
     or has_table_privilege('service_role','public.help_request_actions','DELETE')
     or has_table_privilege('service_role','public.help_request_actions','TRUNCATE')
     or has_table_privilege('service_role','public.help_request_actions','REFERENCES')
     or has_table_privilege('service_role','public.help_request_actions','TRIGGER')
     or has_column_privilege('authenticated','public.help_request_actions','requester_response','INSERT')
     or has_column_privilege('authenticated','public.help_request_actions','requester_responded_at','INSERT')
     or has_column_privilege('authenticated','public.help_request_actions','requester_response','UPDATE')
     or has_column_privilege('authenticated','public.help_request_actions','requester_responded_at','UPDATE')
     or exists(
       select 1 from pg_attribute a
        where a.attrelid='public.help_request_actions'::regclass
          and a.attnum>0 and not a.attisdropped
          and has_column_privilege('anon','public.help_request_actions',a.attname,'SELECT')
     )
     or exists(
       select 1 from pg_attribute a
        where a.attrelid='public.help_request_actions'::regclass
          and a.attnum>0 and not a.attisdropped
          and has_column_privilege('anon','public.help_request_actions',a.attname,'INSERT')
     )
     or exists(
       select 1 from pg_attribute a
        where a.attrelid='public.help_request_actions'::regclass
          and a.attnum>0 and not a.attisdropped
          and has_column_privilege('anon','public.help_request_actions',a.attname,'UPDATE')
     )
     or exists(
       select 1 from pg_attribute a
        where a.attrelid='public.help_request_actions'::regclass
          and a.attnum>0 and not a.attisdropped
          and has_column_privilege('authenticated','public.help_request_actions',a.attname,'UPDATE')
          and a.attname<>'action'
     )
     or exists(
       select 1 from pg_attribute a
        where a.attrelid='public.help_request_actions'::regclass
          and a.attnum>0 and not a.attisdropped
          and has_column_privilege('authenticated','public.help_request_actions',a.attname,'INSERT')
          and a.attname not in ('user_id','request_id','action')
     )
     or exists(
       select 1 from pg_attribute a
        where a.attrelid='public.help_request_actions'::regclass
          and a.attnum>0 and not a.attisdropped
          and (has_column_privilege('anon','public.help_request_actions',a.attname,'REFERENCES')
            or has_column_privilege('authenticated','public.help_request_actions',a.attname,'REFERENCES')
            or has_column_privilege('service_role','public.help_request_actions',a.attname,'SELECT')
            or has_column_privilege('service_role','public.help_request_actions',a.attname,'INSERT')
            or has_column_privilege('service_role','public.help_request_actions',a.attname,'UPDATE')
            or has_column_privilege('service_role','public.help_request_actions',a.attname,'REFERENCES'))
     ) then
    raise exception 'An inherited or remaining broad grant defeats the intended help action column protection and least-privilege contract.';
  end if;
end;
$grant_check$;

create table public.help_request_conversations (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.help_requests(id) on delete cascade,
  requester_id uuid not null references auth.users(id) on delete cascade,
  helper_id uuid not null,
  status text not null default 'active' check(status in ('active','closed')),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  constraint help_request_conversations_not_self check(requester_id<>helper_id),
  constraint help_request_conversations_status_time check(
    (status='active' and closed_at is null) or (status='closed' and closed_at is not null)
  ),
  constraint help_request_conversations_one_per_offer unique(request_id,helper_id),
  constraint help_request_conversations_offer_fk foreign key(helper_id,request_id)
    references public.help_request_actions(user_id,request_id) on delete cascade
);
create index help_request_conversations_requester_created_idx
  on public.help_request_conversations(requester_id,created_at desc);
create index help_request_conversations_helper_created_idx
  on public.help_request_conversations(helper_id,created_at desc);

alter table public.help_request_conversations enable row level security;
revoke all privileges on table public.help_request_conversations from public,anon,authenticated,service_role;
revoke select(id,request_id,requester_id,helper_id,status,created_at,closed_at),
       insert(id,request_id,requester_id,helper_id,status,created_at,closed_at),
       update(id,request_id,requester_id,helper_id,status,created_at,closed_at),
       references(id,request_id,requester_id,helper_id,status,created_at,closed_at)
  on table public.help_request_conversations from public,anon,authenticated,service_role;
grant select on table public.help_request_conversations to authenticated;
create policy help_request_conversations_select_participant
  on public.help_request_conversations for select to authenticated
  using(requester_id=(select auth.uid()) or helper_id=(select auth.uid()));

create table public.help_request_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.help_request_conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check(char_length(body) between 1 and 500 and body ~ '[^[:space:]]'),
  created_at timestamptz not null default now()
);
create index help_request_messages_conversation_created_idx
  on public.help_request_messages(conversation_id,created_at,id);

alter table public.help_request_messages enable row level security;
revoke all privileges on table public.help_request_messages from public,anon,authenticated,service_role;
revoke select(id,conversation_id,sender_id,body,created_at),
       insert(id,conversation_id,sender_id,body,created_at),
       update(id,conversation_id,sender_id,body,created_at),
       references(id,conversation_id,sender_id,body,created_at)
  on table public.help_request_messages from public,anon,authenticated,service_role;
grant select on table public.help_request_messages to authenticated;

-- Fail closed if a default or inherited grant leaves an API role able to write
-- directly. Message INSERT must be RPC-only; authenticated SELECT is intended.
do $conversation_grant_check$
begin
  if has_table_privilege('anon','public.help_request_conversations','SELECT')
     or has_table_privilege('anon','public.help_request_conversations','INSERT')
     or has_table_privilege('anon','public.help_request_conversations','UPDATE')
     or has_table_privilege('anon','public.help_request_conversations','DELETE')
     or has_table_privilege('anon','public.help_request_conversations','TRUNCATE')
     or has_table_privilege('anon','public.help_request_conversations','REFERENCES')
     or has_table_privilege('anon','public.help_request_conversations','TRIGGER')
     or has_table_privilege('authenticated','public.help_request_conversations','INSERT')
     or has_table_privilege('authenticated','public.help_request_conversations','UPDATE')
     or has_table_privilege('authenticated','public.help_request_conversations','DELETE')
     or has_table_privilege('authenticated','public.help_request_conversations','TRUNCATE')
     or has_table_privilege('authenticated','public.help_request_conversations','REFERENCES')
     or has_table_privilege('authenticated','public.help_request_conversations','TRIGGER')
     or has_table_privilege('anon','public.help_request_messages','SELECT')
     or has_table_privilege('anon','public.help_request_messages','INSERT')
     or has_table_privilege('anon','public.help_request_messages','UPDATE')
     or has_table_privilege('anon','public.help_request_messages','DELETE')
     or has_table_privilege('anon','public.help_request_messages','TRUNCATE')
     or has_table_privilege('anon','public.help_request_messages','REFERENCES')
     or has_table_privilege('anon','public.help_request_messages','TRIGGER')
     or has_table_privilege('authenticated','public.help_request_messages','INSERT')
     or has_table_privilege('authenticated','public.help_request_messages','UPDATE')
     or has_table_privilege('authenticated','public.help_request_messages','DELETE')
     or has_table_privilege('authenticated','public.help_request_messages','TRUNCATE')
     or has_table_privilege('authenticated','public.help_request_messages','REFERENCES')
     or has_table_privilege('authenticated','public.help_request_messages','TRIGGER')
     or has_table_privilege('service_role','public.help_request_conversations','SELECT')
     or has_table_privilege('service_role','public.help_request_conversations','INSERT')
     or has_table_privilege('service_role','public.help_request_conversations','UPDATE')
     or has_table_privilege('service_role','public.help_request_conversations','DELETE')
     or has_table_privilege('service_role','public.help_request_conversations','TRUNCATE')
     or has_table_privilege('service_role','public.help_request_conversations','REFERENCES')
     or has_table_privilege('service_role','public.help_request_conversations','TRIGGER')
     or has_table_privilege('service_role','public.help_request_messages','SELECT')
     or has_table_privilege('service_role','public.help_request_messages','INSERT')
     or has_table_privilege('service_role','public.help_request_messages','UPDATE')
     or has_table_privilege('service_role','public.help_request_messages','DELETE')
     or has_table_privilege('service_role','public.help_request_messages','TRUNCATE')
     or has_table_privilege('service_role','public.help_request_messages','REFERENCES')
     or has_table_privilege('service_role','public.help_request_messages','TRIGGER')
     or exists(
       select 1 from pg_attribute a
        where a.attrelid in ('public.help_request_conversations'::regclass,'public.help_request_messages'::regclass)
          and a.attnum>0 and not a.attisdropped
          and (has_column_privilege('anon',a.attrelid,a.attname,'SELECT')
            or has_column_privilege('anon',a.attrelid,a.attname,'INSERT')
            or has_column_privilege('anon',a.attrelid,a.attname,'UPDATE')
            or has_column_privilege('anon',a.attrelid,a.attname,'REFERENCES')
            or has_column_privilege('authenticated',a.attrelid,a.attname,'INSERT')
            or has_column_privilege('authenticated',a.attrelid,a.attname,'UPDATE')
            or has_column_privilege('authenticated',a.attrelid,a.attname,'REFERENCES')
            or has_column_privilege('service_role',a.attrelid,a.attname,'SELECT')
            or has_column_privilege('service_role',a.attrelid,a.attname,'INSERT')
            or has_column_privilege('service_role',a.attrelid,a.attname,'UPDATE')
            or has_column_privilege('service_role',a.attrelid,a.attname,'REFERENCES'))
     )
     or exists(
       select 1 from pg_attribute a
        where a.attrelid in ('public.help_request_conversations'::regclass,'public.help_request_messages'::regclass)
          and a.attnum>0 and not a.attisdropped
          and (has_column_privilege('service_role',a.attrelid,a.attname,'SELECT')
            or has_column_privilege('service_role',a.attrelid,a.attname,'INSERT')
            or has_column_privilege('service_role',a.attrelid,a.attname,'UPDATE'))
     ) then
    raise exception 'An API role retains a direct conversation/message privilege; stop for grant-source review.';
  end if;
end;
$conversation_grant_check$;

create policy help_request_messages_select_participant
  on public.help_request_messages for select to authenticated
  using(exists(
    select 1 from public.help_request_conversations conversation
     where conversation.id=help_request_messages.conversation_id
       and (conversation.requester_id=(select auth.uid()) or conversation.helper_id=(select auth.uid()))
  ));
-- Defense-in-depth predicate only: API roles have no direct INSERT privilege,
-- so all client message writes must pass through the locking RPC below.
create policy help_request_messages_insert_active_participant
  on public.help_request_messages for insert to authenticated
  with check(sender_id=(select auth.uid()) and exists(
    select 1 from public.help_request_conversations conversation
     where conversation.id=help_request_messages.conversation_id and conversation.status='active'
       and (conversation.requester_id=(select auth.uid()) or conversation.helper_id=(select auth.uid()))
  ));

create function public.send_help_request_message(p_conversation_id uuid,p_body text)
returns public.help_request_messages
language plpgsql security definer set search_path=pg_catalog
as $function$
declare
  v_actor_id uuid:=auth.uid();
  v_requester_id uuid;
  v_helper_id uuid;
  v_status text;
  v_message public.help_request_messages%rowtype;
begin
  if v_actor_id is null then
    raise exception 'Sign in to send a message.' using errcode='42501';
  end if;
  if p_body is null or char_length(p_body) not between 1 and 500
     or p_body !~ '[^[:space:]]' then
    raise exception 'Message must contain 1 to 500 characters and cannot be blank.' using errcode='22023';
  end if;

  -- This is the same row lock used by close_help_request_conversation().
  -- If close commits first, this lock returns the closed row and sending fails;
  -- if sending locks first, close waits until the message transaction commits.
  select conversation.requester_id,conversation.helper_id,conversation.status
    into v_requester_id,v_helper_id,v_status
    from public.help_request_conversations conversation
   where conversation.id=p_conversation_id
   for update;
  if not found or (v_requester_id<>v_actor_id and v_helper_id<>v_actor_id) then
    raise exception 'The conversation was not found for this account.' using errcode='42501';
  end if;
  if v_status<>'active' then
    raise exception 'This conversation is closed.' using errcode='55000';
  end if;

  insert into public.help_request_messages(conversation_id,sender_id,body)
  values(p_conversation_id,v_actor_id,p_body)
  returning * into v_message;
  return v_message;
end;
$function$;

-- Ownership transfer is mandatory. There is no fallback owner or swallowed
-- error: if this ALTER fails, the transaction is aborted and must not commit.
-- The read-only role preflight is a screening check, not proof of ALTER OWNER
-- capability; the deployment operator must know this transfer is permitted.
alter function public.send_help_request_message(uuid,text) owner to postgres;
revoke all privileges on function public.send_help_request_message(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.send_help_request_message(uuid,text) to authenticated;

create function public.respond_to_help_offer(p_request_id uuid,p_helper_id uuid,p_response text)
returns table(requester_response text,conversation_id uuid)
language plpgsql security definer set search_path=pg_catalog
as $function$
declare
  v_actor_id uuid:=auth.uid();
  v_requester_id uuid;
  v_request_status text;
  v_action text;
  v_existing_response text;
  v_initial_action text;
  v_initial_response text;
  v_conversation_id uuid;
  v_now timestamptz:=clock_timestamp();
begin
  if v_actor_id is null then raise exception 'Sign in to respond to this offer.' using errcode='42501'; end if;
  if p_response is null or p_response not in ('accepted','declined') then
    raise exception 'Choose accepted or declined.' using errcode='22023';
  end if;

  -- Read the request to establish its owner, but do not lock it yet. Every
  -- interaction path takes the user-pair advisory lock before request/action
  -- row locks, matching block_alano_user and preventing accept/block deadlocks.
  select request.user_id,request.status into v_requester_id,v_request_status
    from public.help_requests request where request.id=p_request_id;
  if not found or v_requester_id<>v_actor_id then
    raise exception 'The pending offer was not found.' using errcode='42501';
  end if;
  if v_request_status<>'open' then raise exception 'This request is no longer open.' using errcode='55000'; end if;
  if p_helper_id=v_actor_id then raise exception 'You cannot respond to your own offer.' using errcode='42501'; end if;

  -- Read without locking to identify the pair, then acquire the shared pair
  -- lock. Both request and action rows are re-read under lock afterwards.
  select action_row.action,action_row.requester_response
    into v_initial_action,v_initial_response
    from public.help_request_actions action_row
   where action_row.user_id=p_helper_id and action_row.request_id=p_request_id;
  if not found or v_initial_action<>'offered' or v_initial_response is not null then
    raise exception 'This offer is no longer pending.' using errcode='55000';
  end if;
  perform alano_private.lock_user_pair(v_actor_id,p_helper_id);

  select request.user_id,request.status into v_requester_id,v_request_status
    from public.help_requests request where request.id=p_request_id for update;
  if not found or v_requester_id<>v_actor_id then
    raise exception 'The pending offer was not found.' using errcode='42501';
  end if;
  if v_request_status<>'open' then raise exception 'This request is no longer open.' using errcode='55000'; end if;

  select action_row.action,action_row.requester_response into v_action,v_existing_response
    from public.help_request_actions action_row
   where action_row.user_id=p_helper_id and action_row.request_id=p_request_id for update;
  if not found or v_action<>'offered' or v_existing_response is not null then
    raise exception 'This offer is no longer pending.' using errcode='55000';
  end if;
  if p_response='accepted' and exists(
    select 1 from public.help_request_actions accepted_action
     where accepted_action.request_id=p_request_id and accepted_action.requester_response='accepted'
  ) then raise exception 'Another helper has already been accepted for this request.' using errcode='55000'; end if;

  update public.help_request_actions as action_row
     set requester_response=p_response,requester_responded_at=v_now,updated_at=v_now
   where action_row.user_id=p_helper_id and action_row.request_id=p_request_id
     and action_row.action='offered' and action_row.requester_response is null;
  if not found then raise exception 'This offer changed before the response completed.' using errcode='40001'; end if;

  if p_response='accepted' then
    insert into public.help_request_conversations(request_id,requester_id,helper_id)
    values(p_request_id,v_actor_id,p_helper_id) returning id into v_conversation_id;
  end if;
  return query select p_response,v_conversation_id;
end;
$function$;

-- Only proceed if preflight proves the deployment role can transfer ownership
-- to postgres (or stop and review another trusted RLS-bypassing owner explicitly).
alter function public.respond_to_help_offer(uuid,uuid,text) owner to postgres;
revoke all privileges on function public.respond_to_help_offer(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.respond_to_help_offer(uuid,uuid,text) to authenticated;

create function public.close_help_request_conversation(p_conversation_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog
as $function$
declare v_actor_id uuid:=auth.uid();
begin
  if v_actor_id is null then raise exception 'Sign in to close this conversation.' using errcode='42501'; end if;
  perform 1 from public.help_request_conversations conversation
   where conversation.id=p_conversation_id
     and (conversation.requester_id=v_actor_id or conversation.helper_id=v_actor_id) for update;
  if not found then raise exception 'The conversation was not found for this account.' using errcode='42501'; end if;
  update public.help_request_conversations set status='closed',closed_at=clock_timestamp()
   where id=p_conversation_id and status='active';
end;
$function$;

alter function public.close_help_request_conversation(uuid) owner to postgres;
revoke all privileges on function public.close_help_request_conversation(uuid) from public,anon,authenticated,service_role;
grant execute on function public.close_help_request_conversation(uuid) to authenticated;

-- PUBLIC and inherited membership grants are reflected by effective privilege
-- checks. Any unexpected service/anon execute path aborts the transaction.
do $function_grant_check$
begin
  if has_function_privilege('anon','public.send_help_request_message(uuid,text)','EXECUTE')
     or has_function_privilege('service_role','public.send_help_request_message(uuid,text)','EXECUTE')
     or not has_function_privilege('authenticated','public.send_help_request_message(uuid,text)','EXECUTE')
     or has_function_privilege('anon','public.respond_to_help_offer(uuid,uuid,text)','EXECUTE')
     or has_function_privilege('service_role','public.respond_to_help_offer(uuid,uuid,text)','EXECUTE')
     or not has_function_privilege('authenticated','public.respond_to_help_offer(uuid,uuid,text)','EXECUTE')
     or has_function_privilege('anon','public.close_help_request_conversation(uuid)','EXECUTE')
     or has_function_privilege('service_role','public.close_help_request_conversation(uuid)','EXECUTE')
     or not has_function_privilege('authenticated','public.close_help_request_conversation(uuid)','EXECUTE') then
    raise exception 'An offer/conversation RPC has an unexpected effective EXECUTE privilege.';
  end if;
end;
$function_grant_check$;

-- Closing a help request prevents new offer responses. An already accepted
-- conversation remains active until either participant explicitly closes it;
-- closing a request does not automatically close the conversation.

commit;

-- Rollback is safe only before response/message data exists. Afterwards,
-- preserve/export consent and conversation history before removing objects.
-- Never restore table-wide UPDATE; restore only reviewed original column grants.
-- If any statement fails, stop and roll back the open transaction. After a
-- successful commit, reruns must stop at the conflict guard for manual review.
