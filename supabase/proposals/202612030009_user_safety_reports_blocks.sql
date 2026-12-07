-- REVIEW ONLY. Consolidated safety/blocking migration draft; NOT applied.
-- Depends on 202612030003 through 202612030008 and on an approved private
-- PostgREST schema configuration. Never run against a hosted database.
-- Report retention automation is deliberately absent pending privacy/legal review.
-- SECURITY NOTE: authenticated EXECUTE on current_user_blocked(uuid) and
-- current_user_blocks_help_request(uuid) is needed by RLS predicates. These
-- functions reveal whether the caller is blocked with a supplied target, so
-- they are safe only while alano_private is absent from every PostgREST
-- exposed-schema list and clients have no direct PostgreSQL credentials.
-- The SQL pre/postflight checks require the authenticator schema setting to
-- exclude alano_private; deployments must also verify the running PostgREST
-- process configuration. Never expose this schema to authenticated RPC calls.

begin;

do $preflight$
declare requirement record; column_requirement record; actual_type text; connection_checks text;
begin
  for requirement in
    select * from (values
      ('public.companionship_listings','id,user_id,is_active'),
      ('public.companionship_connections','id,listing_id,requester_id,recipient_id,status,responded_at,updated_at'),
      ('public.companionship_messages','id,connection_id,sender_id'),
      ('public.community_posts','id,author_id'),
      ('public.help_requests','id,user_id,status'),
      ('public.help_request_actions','request_id,user_id,action,requester_response'),
      ('public.help_request_conversations','id,request_id,requester_id,helper_id,status,closed_at'),
      ('public.help_request_messages','id,conversation_id,sender_id')
    ) as required(table_name, columns_csv)
  loop
    if to_regclass(requirement.table_name) is null then
      raise exception 'Safety proposal preflight failed: required table % is absent', requirement.table_name;
    end if;
    if not (select c.relrowsecurity from pg_class c where c.oid=to_regclass(requirement.table_name)) then
      raise exception 'Safety proposal preflight failed: RLS is not enabled on %', requirement.table_name;
    end if;
    if exists (
      select 1 from unnest(string_to_array(requirement.columns_csv, ',')) as needed(column_name)
      where not exists (select 1 from pg_attribute a where a.attrelid=to_regclass(requirement.table_name)
        and a.attname=needed.column_name and a.attnum>0 and not a.attisdropped)
    ) then raise exception 'Safety proposal preflight failed: columns differ on %', requirement.table_name; end if;
  end loop;
  for column_requirement in
    select * from (values
      ('public.companionship_listings','id','uuid'),('public.companionship_listings','user_id','uuid'),('public.companionship_listings','is_active','bool'),
      ('public.companionship_connections','id','uuid'),('public.companionship_connections','listing_id','uuid'),
      ('public.companionship_connections','requester_id','uuid'),('public.companionship_connections','recipient_id','uuid'),
      ('public.companionship_connections','status','text'),('public.companionship_connections','responded_at','timestamptz'),('public.companionship_connections','updated_at','timestamptz'),
      ('public.companionship_messages','id','uuid'),('public.companionship_messages','connection_id','uuid'),('public.companionship_messages','sender_id','uuid'),
      ('public.community_posts','id','uuid'),('public.community_posts','author_id','uuid'),
      ('public.help_requests','id','uuid'),('public.help_requests','user_id','uuid'),('public.help_requests','status','text'),
      ('public.help_request_actions','request_id','uuid'),('public.help_request_actions','user_id','uuid'),('public.help_request_actions','action','text'),
      ('public.help_request_conversations','id','uuid'),('public.help_request_conversations','request_id','uuid'),
      ('public.help_request_conversations','requester_id','uuid'),('public.help_request_conversations','helper_id','uuid'),
      ('public.help_request_conversations','status','text'),('public.help_request_conversations','closed_at','timestamptz'),
      ('public.help_request_messages','id','uuid'),('public.help_request_messages','conversation_id','uuid'),('public.help_request_messages','sender_id','uuid')
    ) as expected(table_name,column_name,udt_name)
  loop
    select c.udt_name into actual_type from information_schema.columns c
     where c.table_schema=split_part(column_requirement.table_name,'.',1)
       and c.table_name=split_part(column_requirement.table_name,'.',2)
       and c.column_name=column_requirement.column_name;
    if actual_type is distinct from column_requirement.udt_name then
      raise exception 'Safety proposal preflight failed: %.% has type %, expected %',
        column_requirement.table_name,column_requirement.column_name,actual_type,column_requirement.udt_name;
    end if;
  end loop;
  if not exists(select 1 from pg_constraint c where c.conrelid='public.companionship_connections'::regclass
       and c.conname='companionship_connections_response_timestamp' and c.contype='c') then
    raise exception 'Safety proposal preflight failed: connection response timestamp constraint is absent';
  end if;
  select string_agg(pg_get_constraintdef(c.oid),' ') into connection_checks
    from pg_constraint c where c.conrelid='public.companionship_connections'::regclass and c.contype='c';
  if connection_checks not ilike '%pending%' or connection_checks not ilike '%accepted%'
     or connection_checks not ilike '%declined%' or connection_checks not ilike '%cancelled%' then
    raise exception 'Safety proposal preflight failed: connection states differ from the reviewed RPC';
  end if;
  if not exists(select 1 from pg_constraint c where c.conrelid='public.help_request_conversations'::regclass
       and c.conname='help_request_conversations_status_time' and c.contype='c') then
    raise exception 'Safety proposal preflight failed: help conversation status/timestamp constraint is absent';
  end if;
  if to_regprocedure('public.request_companionship_connection(uuid)') is null
     or to_regprocedure('public.transition_companionship_connection(uuid,text)') is null then
    raise exception 'Safety proposal preflight failed: expected companionship RPCs are absent';
  end if;
  if to_regnamespace('alano_private') is null
     or to_regprocedure('alano_private.lock_user_pair(uuid,uuid)') is null then
    raise exception 'Safety proposal preflight failed: private pair-lock prerequisite is missing';
  end if;
  if exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='alano_private' and c.relname in (
      'user_blocks','user_safety_reports','safety_moderators','safety_report_notes','safety_report_events')) then
    raise exception 'Safety proposal preflight failed: a safety object already exists; inspect and reconcile';
  end if;
end;
$preflight$;

revoke all on schema alano_private from public,anon,authenticated,service_role;
grant usage on schema alano_private to authenticated;

create table alano_private.user_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key(blocker_id,blocked_id), check(blocker_id<>blocked_id)
);
alter table alano_private.user_blocks enable row level security;
revoke all on alano_private.user_blocks from public,anon,authenticated,service_role;

create table alano_private.user_safety_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references auth.users(id) on delete set null,
  target_type text not null check(target_type in ('user','community_post','companionship_listing','companionship_message','help_request','help_request_message')),
  target_id uuid,
  reported_user_id uuid references auth.users(id) on delete set null,
  reason text not null check(reason in ('harassment','spam','threats','sexual_content','other')),
  details text check(details is null or char_length(details)<=1000),
  created_at timestamptz not null default now(),
  status text not null default 'new' check(status in ('new','under_review','resolved','dismissed')),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  resolution_summary text check(resolution_summary is null or char_length(resolution_summary)<=1000),
  check(reporter_id<>reported_user_id),
  check((status in ('new','under_review') and closed_at is null)
     or (status in ('resolved','dismissed') and closed_at is not null)),
  check(target_type<>'user' or target_id is null)
);
create index user_safety_reports_created_idx on alano_private.user_safety_reports(created_at desc);
create unique index user_safety_reports_reporter_target_idx
 on alano_private.user_safety_reports(reporter_id,target_type,(coalesce(target_id,reported_user_id)))
 where reporter_id is not null;
alter table alano_private.user_safety_reports enable row level security;
revoke all on alano_private.user_safety_reports from public,anon,authenticated,service_role;

create function alano_private.users_blocked(p_a uuid,p_b uuid) returns boolean
language sql stable security definer set search_path=pg_catalog
as $$ select p_a is not null and p_b is not null and exists(
  select 1 from alano_private.user_blocks b where (b.blocker_id=p_a and b.blocked_id=p_b) or (b.blocker_id=p_b and b.blocked_id=p_a)
) $$;
alter function alano_private.users_blocked(uuid,uuid) owner to postgres;
revoke all on function alano_private.users_blocked(uuid,uuid) from public,anon;

-- RLS needs a policy-callable predicate, but clients must not be able to ask
-- about arbitrary pairs. This wrapper limits the query to auth.uid().
create function alano_private.current_user_blocked(p_other_user_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog
as $$ select auth.uid() is not null and alano_private.users_blocked(auth.uid(),p_other_user_id) $$;
alter function alano_private.current_user_blocked(uuid) owner to postgres;
revoke all on function alano_private.current_user_blocked(uuid) from public,anon;
grant execute on function alano_private.current_user_blocked(uuid) to authenticated;

-- help_requests has its own restrictive visibility policy, so an inline RLS
-- subquery cannot reliably resolve the owner for an already-blocked request.
-- Return only a boolean for the caller, never the owner's identity.
create function alano_private.current_user_blocks_help_request(p_request_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog
as $$ select auth.uid() is not null and exists(
  select 1 from public.help_requests r
  where r.id=p_request_id and alano_private.users_blocked(auth.uid(),r.user_id)
) $$;
alter function alano_private.current_user_blocks_help_request(uuid) owner to postgres;
revoke all on function alano_private.current_user_blocks_help_request(uuid) from public,anon;
grant execute on function alano_private.current_user_blocks_help_request(uuid) to authenticated;

create function public.block_alano_user(p_expected_user_id uuid,p_blocked_user_id uuid) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare v_actor uuid:=auth.uid();
begin
  if v_actor is null or p_expected_user_id is distinct from v_actor then raise exception 'Sign in again before blocking this account' using errcode='42501'; end if;
  if p_blocked_user_id is null or p_blocked_user_id=v_actor then raise exception 'Invalid account to block' using errcode='22023'; end if;
  perform alano_private.lock_user_pair(v_actor,p_blocked_user_id);
  if not exists(select 1 from auth.users u where u.id=p_blocked_user_id) then raise exception 'Account not found' using errcode='P0002'; end if;
  insert into alano_private.user_blocks(blocker_id,blocked_id) values(v_actor,p_blocked_user_id) on conflict do nothing;
  -- Permanently withdraw pending offers between these two accounts. The offer
  -- RPC takes the same pair lock before locking its action row; this fixed lock
  -- order avoids an accept-versus-block deadlock and prevents resurrection.
  update public.help_request_actions a set action='withdrawn',updated_at=clock_timestamp()
    from public.help_requests r
   where r.id=a.request_id and a.action='offered' and a.requester_response is null
     and ((r.user_id=v_actor and a.user_id=p_blocked_user_id)
       or (r.user_id=p_blocked_user_id and a.user_id=v_actor));
  update public.companionship_connections c set status='cancelled',responded_at=coalesce(responded_at,clock_timestamp()),updated_at=clock_timestamp()
    where status in ('pending','accepted') and ((requester_id=v_actor and recipient_id=p_blocked_user_id) or (requester_id=p_blocked_user_id and recipient_id=v_actor));
  update public.help_request_conversations c set status='closed',closed_at=coalesce(closed_at,clock_timestamp())
    where status='active' and ((requester_id=v_actor and helper_id=p_blocked_user_id)
      or (requester_id=p_blocked_user_id and helper_id=v_actor));
  return true;
end $$;
alter function public.block_alano_user(uuid,uuid) owner to postgres;

create function public.unblock_alano_user(p_expected_user_id uuid,p_blocked_user_id uuid) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare v_actor uuid:=auth.uid(); v_count integer;
begin
  if v_actor is null or p_expected_user_id is distinct from v_actor then raise exception 'Sign in again before unblocking this account' using errcode='42501'; end if;
  if p_blocked_user_id is null or p_blocked_user_id=v_actor then raise exception 'Invalid account to unblock' using errcode='22023'; end if;
  perform alano_private.lock_user_pair(v_actor,p_blocked_user_id);
  delete from alano_private.user_blocks where blocker_id=v_actor and blocked_id=p_blocked_user_id;
  get diagnostics v_count=row_count; return v_count=1;
end $$;
alter function public.unblock_alano_user(uuid,uuid) owner to postgres;

create function public.list_my_alano_blocked_users(p_expected_user_id uuid)
returns table(blocked_user_id uuid,blocked_at timestamptz)
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  if auth.uid() is null or p_expected_user_id is distinct from auth.uid() then raise exception 'Sign in again before viewing blocked accounts' using errcode='42501'; end if;
  return query select b.blocked_id,b.created_at from alano_private.user_blocks b where b.blocker_id=auth.uid() order by b.created_at desc;
end $$;
alter function public.list_my_alano_blocked_users(uuid) owner to postgres;

create function public.submit_alano_safety_report(p_expected_user_id uuid,p_target_type text,p_target_id uuid,p_reason text,p_details text default null)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare v_reporter uuid:=auth.uid(); v_target_user uuid; v_pair record; v_report uuid;
begin
  if v_reporter is null or p_expected_user_id is distinct from v_reporter then
    raise exception 'Sign in again before submitting this report.' using errcode='42501';
  end if;
  if p_target_id is null or p_target_type is null or p_reason is null
     or p_target_type not in ('user','community_post','companionship_listing','companionship_message','help_request','help_request_message')
     or p_reason not in ('harassment','spam','threats','sexual_content','other') or (p_details is not null and char_length(p_details)>1000) then
    raise exception 'Invalid report' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('report:'||v_reporter::text,0));
  if (select count(*) from alano_private.user_safety_reports r where r.reporter_id=v_reporter and r.created_at>clock_timestamp()-interval '24 hours')>=5 then
    raise exception 'Report limit reached' using errcode='54000';
  end if;
  if p_target_type='user' then select u.id into v_target_user from auth.users u where u.id=p_target_id;
  elsif p_target_type='community_post' then select p.author_id into v_target_user from public.community_posts p where p.id=p_target_id;
  elsif p_target_type='companionship_listing' then select l.user_id into v_target_user from public.companionship_listings l where l.id=p_target_id;
  elsif p_target_type='companionship_message' then
    select c.requester_id,c.recipient_id,m.sender_id into v_pair from public.companionship_messages m join public.companionship_connections c on c.id=m.connection_id where m.id=p_target_id;
    if found and (v_pair.requester_id=v_reporter or v_pair.recipient_id=v_reporter) and v_pair.sender_id<>v_reporter then v_target_user:=v_pair.sender_id; end if;
  elsif p_target_type='help_request' then select r.user_id into v_target_user from public.help_requests r where r.id=p_target_id;
  elsif p_target_type='help_request_message' then
    select c.requester_id,c.helper_id,m.sender_id into v_pair from public.help_request_messages m join public.help_request_conversations c on c.id=m.conversation_id where m.id=p_target_id;
    if found and (v_pair.requester_id=v_reporter or v_pair.helper_id=v_reporter) and v_pair.sender_id<>v_reporter then v_target_user:=v_pair.sender_id; end if;
  end if;
  if v_target_user is null then raise exception 'Target not found or not reportable' using errcode='P0002'; end if;
  if v_target_user=v_reporter then raise exception 'Cannot report own account or content' using errcode='22023'; end if;
  insert into alano_private.user_safety_reports(reporter_id,target_type,target_id,reported_user_id,reason,details)
   values(v_reporter,p_target_type,case when p_target_type='user' then null else p_target_id end,
          v_target_user,p_reason,nullif(btrim(p_details),'')) returning id into v_report;
  return v_report;
end $$;
alter function public.submit_alano_safety_report(uuid,text,uuid,text,text) owner to postgres;

revoke all on function public.block_alano_user(uuid,uuid),public.unblock_alano_user(uuid,uuid),public.list_my_alano_blocked_users(uuid),public.submit_alano_safety_report(uuid,text,uuid,text,text) from public,anon,authenticated,service_role;
-- Reporting remains disabled until a separate release decision after the
-- submission path, private storage and moderator workflow pass end-to-end.
grant execute on function public.block_alano_user(uuid,uuid),public.unblock_alano_user(uuid,uuid),public.list_my_alano_blocked_users(uuid) to authenticated;

-- Preserve the existing transition checks while acquiring the same pair lock
-- before row locks, preventing block/accept races and lock-order deadlocks.
create or replace function public.transition_companionship_connection(p_connection_id uuid,p_next_status text)
returns public.companionship_connections language plpgsql security definer set search_path=pg_catalog
as $$
declare
 v_actor uuid:=auth.uid(); v_connection public.companionship_connections%rowtype;
 v_listing_active boolean; v_now timestamptz:=clock_timestamp();
begin
 if v_actor is null then raise exception 'Sign in to update a connection request.' using errcode='42501'; end if;
 if p_next_status is null or p_next_status not in('accepted','declined','cancelled') then raise exception 'That connection status transition is not allowed.' using errcode='22023'; end if;
 select c.* into v_connection from public.companionship_connections c where c.id=p_connection_id and (c.requester_id=v_actor or c.recipient_id=v_actor);
 if not found or v_connection.status<>'pending' then raise exception 'The request was not found or is no longer pending.' using errcode='55000'; end if;
 if p_next_status='cancelled' then
   if v_connection.requester_id<>v_actor then raise exception 'Only the requester can cancel a pending request.' using errcode='42501'; end if;
 elsif v_connection.recipient_id<>v_actor then raise exception 'Only the recipient can accept or decline a pending request.' using errcode='42501'; end if;
 perform alano_private.lock_user_pair(v_connection.requester_id,v_connection.recipient_id);
 select l.is_active into v_listing_active from public.companionship_listings l where l.id=v_connection.listing_id for share;
 if not found then raise exception 'The listing is no longer available.' using errcode='55000'; end if;
 select c.* into v_connection from public.companionship_connections c where c.id=p_connection_id and (c.requester_id=v_actor or c.recipient_id=v_actor) for update;
 if not found or v_connection.status<>'pending' then raise exception 'The request was not found or is no longer pending.' using errcode='55000'; end if;
 if (p_next_status='cancelled' and v_connection.requester_id<>v_actor) or (p_next_status<>'cancelled' and v_connection.recipient_id<>v_actor) then
   raise exception 'You are not allowed to make this transition.' using errcode='42501';
 end if;
 if p_next_status='accepted' and not v_listing_active then raise exception 'The listing is no longer active.' using errcode='55000'; end if;
 update public.companionship_connections set status=p_next_status,updated_at=v_now,responded_at=v_now where id=p_connection_id and status='pending' returning * into v_connection;
 if not found then raise exception 'The request changed before the transition completed.' using errcode='40001'; end if;
 return v_connection;
end $$;
alter function public.transition_companionship_connection(uuid,text) owner to postgres;
revoke all on function public.transition_companionship_connection(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.transition_companionship_connection(uuid,text) to authenticated;

-- Restrictive policies intersect with existing permissive access policies.
create policy alano_blocked_listing_visibility on public.companionship_listings as restrictive for select to authenticated
 using(not alano_private.current_user_blocked(user_id));
create policy alano_blocked_post_visibility on public.community_posts as restrictive for select to authenticated
 using(not alano_private.current_user_blocked(author_id));
create policy alano_blocked_connection_visibility on public.companionship_connections as restrictive for select to authenticated
 using(not alano_private.current_user_blocked(requester_id) and not alano_private.current_user_blocked(recipient_id));
create policy alano_blocked_companion_message_select on public.companionship_messages as restrictive for select to authenticated
 using(exists(select 1 from public.companionship_connections c where c.id=connection_id and not alano_private.current_user_blocked(c.requester_id) and not alano_private.current_user_blocked(c.recipient_id)));
create policy alano_blocked_companion_message_insert on public.companionship_messages as restrictive for insert to authenticated
 with check(exists(select 1 from public.companionship_connections c where c.id=connection_id and c.status='accepted' and sender_id=(select auth.uid()) and (c.requester_id=(select auth.uid()) or c.recipient_id=(select auth.uid())) and not alano_private.current_user_blocked(case when c.requester_id=(select auth.uid()) then c.recipient_id else c.requester_id end)));
create policy alano_blocked_help_request_visibility on public.help_requests as restrictive for select to authenticated
 using(not alano_private.current_user_blocked(user_id));
create policy alano_blocked_help_action_visibility on public.help_request_actions as restrictive for select to authenticated
 using(not alano_private.current_user_blocked(user_id) and not alano_private.current_user_blocks_help_request(request_id));
create policy alano_blocked_help_action_insert on public.help_request_actions as restrictive for insert to authenticated
 with check(user_id=(select auth.uid()) and not alano_private.current_user_blocks_help_request(request_id));
create policy alano_blocked_help_action_update on public.help_request_actions as restrictive for update to authenticated
 using(not alano_private.current_user_blocks_help_request(request_id))
 with check(not alano_private.current_user_blocks_help_request(request_id));
create policy alano_blocked_help_conversation_visibility on public.help_request_conversations as restrictive for select to authenticated
 using(not alano_private.current_user_blocked(requester_id) and not alano_private.current_user_blocked(helper_id));
create policy alano_blocked_help_message_select on public.help_request_messages as restrictive for select to authenticated
 using(exists(select 1 from public.help_request_conversations c where c.id=conversation_id and not alano_private.current_user_blocked(c.requester_id) and not alano_private.current_user_blocked(c.helper_id)));
create policy alano_blocked_help_message_insert on public.help_request_messages as restrictive for insert to authenticated
 with check(sender_id=(select auth.uid()) and exists(select 1 from public.help_request_conversations c where c.id=conversation_id and c.status='active' and (c.requester_id=(select auth.uid()) or c.helper_id=(select auth.uid())) and not alano_private.current_user_blocked(case when c.requester_id=(select auth.uid()) then c.helper_id else c.requester_id end)));

-- SECURITY DEFINER RPCs bypass RLS, so these guards enforce blocked-pair
-- restrictions for RPC-mediated interaction writes as well as direct writes.
create function alano_private.guard_connection_block() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if new.status in ('pending','accepted') then perform alano_private.lock_user_pair(new.requester_id,new.recipient_id); end if;
 if new.status in ('pending','accepted') and alano_private.users_blocked(new.requester_id,new.recipient_id) then raise exception 'Interaction unavailable' using errcode='42501'; end if;
 return new;
end $$;
alter function alano_private.guard_connection_block() owner to postgres;
create trigger alano_guard_connection_block before insert or update of status,requester_id,recipient_id on public.companionship_connections
 for each row execute function alano_private.guard_connection_block();

create function alano_private.guard_companion_message_block() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare c record;
begin
 select requester_id,recipient_id,status into c from public.companionship_connections where id=new.connection_id;
 if found then perform alano_private.lock_user_pair(c.requester_id,c.recipient_id); end if;
 if not found or c.status<>'accepted' or new.sender_id not in(c.requester_id,c.recipient_id) or alano_private.users_blocked(c.requester_id,c.recipient_id) then raise exception 'Conversation unavailable' using errcode='42501'; end if;
 return new;
end $$;
alter function alano_private.guard_companion_message_block() owner to postgres;
create trigger alano_guard_companion_message_block before insert or update of connection_id,sender_id on public.companionship_messages
 for each row execute function alano_private.guard_companion_message_block();

create function alano_private.guard_help_action_block() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare v_owner uuid;
begin
 select user_id into v_owner from public.help_requests where id=new.request_id;
 if v_owner is not null then perform alano_private.lock_user_pair(v_owner,new.user_id); end if;
 if new.action='offered' and ((select auth.uid()) is null or new.user_id<>(select auth.uid()) or v_owner is null or alano_private.users_blocked(v_owner,new.user_id)) then raise exception 'Help request unavailable' using errcode='42501'; end if;
 return new;
end $$;
alter function alano_private.guard_help_action_block() owner to postgres;
create trigger alano_guard_help_action_block before insert or update of request_id,user_id,action on public.help_request_actions
 for each row execute function alano_private.guard_help_action_block();

create function alano_private.guard_help_conversation_block() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if new.status='active' then perform alano_private.lock_user_pair(new.requester_id,new.helper_id); end if;
 if new.status='active' and alano_private.users_blocked(new.requester_id,new.helper_id) then raise exception 'Conversation unavailable' using errcode='42501'; end if;
 return new;
end $$;
alter function alano_private.guard_help_conversation_block() owner to postgres;
create trigger alano_guard_help_conversation_block before insert or update of status,requester_id,helper_id on public.help_request_conversations
 for each row execute function alano_private.guard_help_conversation_block();

create function alano_private.guard_help_message_block() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare c record;
begin
 -- send_help_request_message takes FOR UPDATE on this conversation, and the
 -- block RPC updates that same row while holding the pair advisory lock. Do
 -- not take the pair lock here: the row lock serializes sends vs. closure and
 -- a second lock here would invert lock order and risk a deadlock.
 select requester_id,helper_id,status into c from public.help_request_conversations where id=new.conversation_id;
 if not found or c.status<>'active' or new.sender_id not in(c.requester_id,c.helper_id) or alano_private.users_blocked(c.requester_id,c.helper_id) then raise exception 'Conversation unavailable' using errcode='42501'; end if;
 return new;
end $$;
alter function alano_private.guard_help_message_block() owner to postgres;
create trigger alano_guard_help_message_block before insert or update of conversation_id,sender_id on public.help_request_messages
 for each row execute function alano_private.guard_help_message_block();

revoke all on all functions in schema alano_private from public,anon,authenticated,service_role;
grant execute on function alano_private.current_user_blocked(uuid) to authenticated;
grant execute on function alano_private.current_user_blocks_help_request(uuid) to authenticated;
commit;
