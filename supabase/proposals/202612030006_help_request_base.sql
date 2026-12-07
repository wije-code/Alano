-- REVIEW ONLY. Proposed base schema extracted from index.html; NOT applied.
-- Do not execute until the documented help-request decisions and preflight are
-- approved. No new product fields/states are introduced by this draft.
-- Requests describe help wanted; they are not payment or transfer records.
begin;

create table public.help_requests (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 title text not null check(char_length(btrim(title)) between 1 and 80),
 description text not null check(char_length(btrim(description)) between 1 and 600),
 amount_requested numeric not null check(
  amount_requested between 0.01 and 1000000.00
  and amount_requested=round(amount_requested,2)),
 currency text not null check(currency in ('GBP','USD','EUR','CAD','AUD')),
 status text not null default 'open' check(status in ('open','closed','fulfilled')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index help_requests_status_created_idx on public.help_requests(status,created_at desc);
create index help_requests_owner_created_idx on public.help_requests(user_id,created_at desc);
alter table public.help_requests enable row level security;
revoke all on table public.help_requests from public,anon,authenticated,service_role;
revoke insert,update,delete on table public.help_requests from public,anon,authenticated,service_role;
revoke insert(id,user_id,title,description,amount_requested,currency,status,created_at,updated_at)
 on public.help_requests from public,anon,authenticated,service_role;
revoke update(id,user_id,title,description,amount_requested,currency,status,created_at,updated_at)
 on public.help_requests from public,anon,authenticated,service_role;
grant select,delete on public.help_requests to authenticated;
grant insert(user_id,title,description,amount_requested,currency,status)
 on public.help_requests to authenticated;
grant update(title,description,amount_requested,status)
 on public.help_requests to authenticated;
create policy help_requests_select_authenticated on public.help_requests
 for select to authenticated using(true);
create policy help_requests_insert_own_open on public.help_requests
 for insert to authenticated with check(user_id=(select auth.uid()) and status='open');
create policy help_requests_update_own on public.help_requests
 for update to authenticated using(user_id=(select auth.uid()))
 with check(user_id=(select auth.uid()));
create policy help_requests_delete_own on public.help_requests
 for delete to authenticated using(user_id=(select auth.uid()));

create function public.guard_help_request_update() returns trigger
language plpgsql set search_path=pg_catalog as $function$
begin
 if new.id<>old.id or new.user_id<>old.user_id or new.created_at<>old.created_at then
  raise exception 'Request identity and creation time are immutable.' using errcode='42501';
 end if;
 if new.status is distinct from old.status and
    (old.status<>'open' or new.status not in('closed','fulfilled')) then
  raise exception 'An open request may be closed or fulfilled; status cannot be reopened.' using errcode='22023';
 end if;
 new.updated_at:=clock_timestamp();
 return new;
end $function$;
revoke all on function public.guard_help_request_update() from public,anon,authenticated,service_role;
create trigger help_requests_guard_update before update on public.help_requests
 for each row execute function public.guard_help_request_update();

create table public.help_request_actions (
 user_id uuid not null references auth.users(id) on delete cascade,
 request_id uuid not null references public.help_requests(id) on delete cascade,
 action text not null check(action in('offered','passed','withdrawn')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint help_request_actions_pkey primary key(user_id,request_id)
);
create index help_request_actions_request_action_idx
 on public.help_request_actions(request_id,action,updated_at desc);
alter table public.help_request_actions enable row level security;
revoke all on table public.help_request_actions from public,anon,authenticated,service_role;
revoke insert,update,delete on table public.help_request_actions from public,anon,authenticated,service_role;
revoke insert(user_id,request_id,action,created_at,updated_at)
 on public.help_request_actions from public,anon,authenticated,service_role;
revoke update(user_id,request_id,action,created_at,updated_at)
 on public.help_request_actions from public,anon,authenticated,service_role;
grant select on public.help_request_actions to authenticated;
grant insert(user_id,request_id,action) on public.help_request_actions to authenticated;
grant update(action) on public.help_request_actions to authenticated;
create policy help_request_actions_select_own on public.help_request_actions
 for select to authenticated using(user_id=(select auth.uid()));
create policy help_request_actions_insert_own_open_request on public.help_request_actions
 for insert to authenticated with check(
  user_id=(select auth.uid()) and action in('offered','passed') and exists(
   select 1 from public.help_requests r where r.id=request_id
    and r.status='open' and r.user_id<>(select auth.uid())));
create policy help_request_actions_update_own on public.help_request_actions
 for update to authenticated using(user_id=(select auth.uid()))
 with check(user_id=(select auth.uid()));

create function public.guard_help_request_action_update() returns trigger
language plpgsql set search_path=pg_catalog as $function$
declare v_request_owner uuid; v_status text;
begin
 if new.user_id<>old.user_id or new.request_id<>old.request_id or new.created_at<>old.created_at then
  raise exception 'Action identity and creation time are immutable.' using errcode='42501';
 end if;
 -- The response column is added by the dependent offer migration. JSON access
 -- keeps this base trigger valid before that column exists and makes any
 -- requester-responded action immutable to direct helper UPDATE(action).
 if coalesce(to_jsonb(old)->>'requester_response','')<>'' then
  raise exception 'A requester-responded action cannot be changed.' using errcode='42501';
 end if;
 select r.user_id,r.status into v_request_owner,v_status
  from public.help_requests r where r.id=new.request_id for share;
 if not found or v_request_owner=new.user_id then
  raise exception 'This request action is unavailable.' using errcode='42501';
 end if;
 if new.action='withdrawn' then
  if old.action<>'offered' then raise exception 'Only an offered action can be withdrawn.' using errcode='22023'; end if;
 elsif new.action in('offered','passed') then
  if v_status<>'open' then raise exception 'Only an open request can receive an offer or pass.' using errcode='55000'; end if;
  if old.action='offered' then raise exception 'Withdraw an offer before changing its action.' using errcode='22023'; end if;
 else
  raise exception 'Unsupported request action.' using errcode='22023';
 end if;
 new.updated_at:=clock_timestamp();
 return new;
end $function$;
revoke all on function public.guard_help_request_action_update() from public,anon,authenticated,service_role;
create trigger help_request_actions_guard_update before update of action,user_id,request_id
 on public.help_request_actions for each row execute function public.guard_help_request_action_update();

create function public.guard_help_request_action_insert() returns trigger
language plpgsql set search_path=pg_catalog as $function$
declare v_owner uuid; v_status text;
begin
 select r.user_id,r.status into v_owner,v_status from public.help_requests r
  where r.id=new.request_id for share;
 if not found or v_owner=new.user_id or v_status<>'open'
    or new.action not in('offered','passed') then
  raise exception 'This request cannot receive that action.' using errcode='42501';
 end if;
 if new.user_id is distinct from (select auth.uid()) then
  raise exception 'An action must belong to the signed-in helper.' using errcode='42501';
 end if;
 return new;
end $function$;
revoke all on function public.guard_help_request_action_insert() from public,anon,authenticated,service_role;
create trigger help_request_actions_guard_insert before insert on public.help_request_actions
 for each row execute function public.guard_help_request_action_insert();

commit;
