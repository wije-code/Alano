-- REVIEW ONLY. Consolidated from duplicate companionship-message proposals.
-- Create only after canonical connections migration; NOT applied.
begin;
create table public.companionship_messages (
 id uuid primary key default gen_random_uuid(),
 connection_id uuid not null references public.companionship_connections(id) on delete cascade,
 sender_id uuid not null references auth.users(id) on delete cascade,
 body text not null check(char_length(body) between 1 and 500 and body ~ '[^[:space:]]'),
 created_at timestamptz not null default now()
);
create index companionship_messages_connection_created_idx
 on public.companionship_messages(connection_id,created_at,id);
alter table public.companionship_messages enable row level security;
revoke all on table public.companionship_messages from public,anon,authenticated,service_role;
revoke insert,update,delete on table public.companionship_messages from public,anon,authenticated,service_role;
revoke insert(id,connection_id,sender_id,body,created_at)
 on public.companionship_messages from public,anon,authenticated,service_role;
revoke update(id,connection_id,sender_id,body,created_at)
 on public.companionship_messages from public,anon,authenticated,service_role;
grant select on public.companionship_messages to authenticated;
grant insert(connection_id,sender_id,body) on public.companionship_messages to authenticated;
create policy companionship_messages_select_accepted_participant
 on public.companionship_messages for select to authenticated using(exists(
  select 1 from public.companionship_connections c where c.id=connection_id
   and c.status='accepted' and (c.requester_id=(select auth.uid()) or c.recipient_id=(select auth.uid()))));
create policy companionship_messages_insert_accepted_participant
 on public.companionship_messages for insert to authenticated with check(
  sender_id=(select auth.uid()) and exists(
   select 1 from public.companionship_connections c where c.id=connection_id
    and c.status='accepted' and (c.requester_id=(select auth.uid()) or c.recipient_id=(select auth.uid()))));
commit;
