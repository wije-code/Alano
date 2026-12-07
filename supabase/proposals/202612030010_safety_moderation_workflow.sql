-- REVIEW ONLY. Minimal private moderation workflow; NOT applied.
-- Depends on 202612030009_user_safety_reports_blocks.sql. No account-deletion
-- trigger, retention job, or purge policy is included. The provisional
-- 12-month-after-closure policy requires privacy/legal review before release.
begin;

create table alano_private.safety_moderators (
 user_id uuid primary key references auth.users(id) on delete cascade,
 active boolean not null default true,
 created_at timestamptz not null default now()
);
alter table alano_private.safety_moderators enable row level security;
revoke all on alano_private.safety_moderators from public,anon,authenticated,service_role;

alter table alano_private.user_safety_reports
 add column assigned_moderator_id uuid references alano_private.safety_moderators(user_id) on delete set null;
create index user_safety_reports_status_created_idx
 on alano_private.user_safety_reports(status,created_at desc,id desc);
create index user_safety_reports_assignee_status_idx
 on alano_private.user_safety_reports(assigned_moderator_id,status,created_at desc);

create table alano_private.safety_report_notes (
 id uuid primary key default gen_random_uuid(),
 report_id uuid not null references alano_private.user_safety_reports(id) on delete cascade,
 author_id uuid references auth.users(id) on delete set null,
 note text not null check(char_length(btrim(note)) between 1 and 2000),
 created_at timestamptz not null default now()
);
create index safety_report_notes_report_created_idx
 on alano_private.safety_report_notes(report_id,created_at,id);
alter table alano_private.safety_report_notes enable row level security;
revoke all on alano_private.safety_report_notes from public,anon,authenticated,service_role;

create table alano_private.safety_report_events (
 id uuid primary key default gen_random_uuid(),
 report_id uuid not null references alano_private.user_safety_reports(id) on delete cascade,
 actor_id uuid references auth.users(id) on delete set null,
 from_status text check(from_status is null or from_status in('new','under_review','resolved','dismissed')),
 to_status text not null check(to_status in('new','under_review','resolved','dismissed')),
 event_note text not null check(char_length(btrim(event_note)) between 1 and 2000),
 created_at timestamptz not null default now()
);
create index safety_report_events_report_created_idx
 on alano_private.safety_report_events(report_id,created_at,id);
alter table alano_private.safety_report_events enable row level security;
revoke all on alano_private.safety_report_events from public,anon,authenticated,service_role;

create function alano_private.audit_new_safety_report() returns trigger
language plpgsql security definer set search_path=pg_catalog
as $function$
begin
 insert into alano_private.safety_report_events(
  report_id,actor_id,from_status,to_status,event_note)
 values(new.id,new.reporter_id,null,'new','Report submitted.');
 return new;
end $function$;
alter function alano_private.audit_new_safety_report() owner to postgres;
revoke all on function alano_private.audit_new_safety_report()
 from public,anon,authenticated,service_role;
create trigger safety_report_initial_event after insert on alano_private.user_safety_reports
 for each row execute function alano_private.audit_new_safety_report();

create function alano_private.is_active_safety_moderator(p_user_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog
as $function$
 select p_user_id is not null and exists(
  select 1 from alano_private.safety_moderators m where m.user_id=p_user_id and m.active)
$function$;
alter function alano_private.is_active_safety_moderator(uuid) owner to postgres;
revoke all on function alano_private.is_active_safety_moderator(uuid)
 from public,anon,authenticated,service_role;

create function public.moderator_list_safety_reports(
 p_status text default null,
 p_before_created_at timestamptz default null,
 p_before_id uuid default null,
 p_limit integer default 50)
returns table(
 report_id uuid,created_at timestamptz,updated_at timestamptz,status text,
 target_type text,target_id uuid,reporter_id uuid,reported_user_id uuid,
 reason text,details text,assigned_moderator_id uuid,closed_at timestamptz,
 resolution_summary text)
language plpgsql stable security definer set search_path=pg_catalog
as $function$
begin
 if auth.uid() is null or not alano_private.is_active_safety_moderator(auth.uid()) then
  raise exception 'Moderator access required.' using errcode='42501';
 end if;
 if p_status is not null and p_status not in('new','under_review','resolved','dismissed') then
  raise exception 'Invalid report status filter.' using errcode='22023';
 end if;
 if p_limit is null or p_limit not between 1 and 100 then
  raise exception 'Page size must be between 1 and 100.' using errcode='22023';
 end if;
 return query
 select r.id,r.created_at,r.updated_at,r.status,r.target_type,r.target_id,
        r.reporter_id,r.reported_user_id,r.reason,r.details,
        r.assigned_moderator_id,r.closed_at,r.resolution_summary
 from alano_private.user_safety_reports r
 where (p_status is null or r.status=p_status)
   and (p_before_created_at is null or p_before_id is null
     or (r.created_at,r.id)<(p_before_created_at,p_before_id))
 order by r.created_at desc,r.id desc limit p_limit;
end $function$;
alter function public.moderator_list_safety_reports(text,timestamptz,uuid,integer) owner to postgres;

create function public.moderator_get_safety_report(p_report_id uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog
as $function$
declare v_result jsonb;
begin
 if auth.uid() is null or not alano_private.is_active_safety_moderator(auth.uid()) then
  raise exception 'Moderator access required.' using errcode='42501';
 end if;
 select jsonb_build_object(
   'report',to_jsonb(r),
   'notes',coalesce((select jsonb_agg(to_jsonb(n) order by n.created_at,n.id)
                     from alano_private.safety_report_notes n where n.report_id=r.id),'[]'::jsonb),
   'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at,e.id)
                      from alano_private.safety_report_events e where e.report_id=r.id),'[]'::jsonb))
   into v_result from alano_private.user_safety_reports r where r.id=p_report_id;
 if v_result is null then raise exception 'Report not found.' using errcode='P0002'; end if;
 return v_result;
end $function$;
alter function public.moderator_get_safety_report(uuid) owner to postgres;

create function public.moderator_review_safety_report(
 p_report_id uuid,p_next_status text,p_note text)
returns text language plpgsql security definer set search_path=pg_catalog
as $function$
declare v_actor uuid:=auth.uid(); v_old_status text; v_now timestamptz:=clock_timestamp();
begin
 if v_actor is null or not alano_private.is_active_safety_moderator(v_actor) then
  raise exception 'Moderator access required.' using errcode='42501';
 end if;
 if p_next_status not in('under_review','resolved','dismissed')
    or p_note is null or char_length(btrim(p_note)) not between 1 and 2000 then
  raise exception 'Choose a valid review state and provide a bounded internal record.' using errcode='22023';
 end if;
 select r.status into v_old_status from alano_private.user_safety_reports r
  where r.id=p_report_id for update;
 if not found then raise exception 'Report not found.' using errcode='P0002'; end if;
 if not ((v_old_status='new' and p_next_status='under_review')
      or (v_old_status='under_review' and p_next_status in('resolved','dismissed'))) then
  raise exception 'That report transition is not allowed.' using errcode='55000';
 end if;
 update alano_private.user_safety_reports
  set status=p_next_status,updated_at=v_now,
      assigned_moderator_id=case when p_next_status='under_review' then v_actor else assigned_moderator_id end,
      closed_at=case when p_next_status in('resolved','dismissed') then v_now else null end,
      resolution_summary=case when p_next_status in('resolved','dismissed') then btrim(p_note) else null end
  where id=p_report_id;
 insert into alano_private.safety_report_notes(report_id,author_id,note)
  values(p_report_id,v_actor,btrim(p_note));
 insert into alano_private.safety_report_events(report_id,actor_id,from_status,to_status,event_note)
  values(p_report_id,v_actor,v_old_status,p_next_status,btrim(p_note));
 return p_next_status;
end $function$;
alter function public.moderator_review_safety_report(uuid,text,text) owner to postgres;

revoke all on function public.moderator_list_safety_reports(text,timestamptz,uuid,integer)
 from public,anon,authenticated,service_role;
revoke all on function public.moderator_get_safety_report(uuid)
 from public,anon,authenticated,service_role;
revoke all on function public.moderator_review_safety_report(uuid,text,text)
 from public,anon,authenticated,service_role;
grant execute on function public.moderator_list_safety_reports(text,timestamptz,uuid,integer) to authenticated;
grant execute on function public.moderator_get_safety_report(uuid) to authenticated;
grant execute on function public.moderator_review_safety_report(uuid,text,text) to authenticated;

-- No moderator is seeded. After legal/privacy review and local application,
-- enroll the initial owner only through a separately reviewed trusted-owner
-- operation that records who approved the enrollment. Do not grant client DML
-- on safety_moderators. No retention scheduler/purge is implemented here.
commit;
