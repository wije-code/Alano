-- MANUAL DEPLOYMENT SCRIPT. Review live schema, migration history and preflight
-- results before execution. Run this entire file once in a transaction.
-- Execute as a trusted database deployment role; this script does not alter existing tables.
-- SUPERSEDED / DO NOT APPLY alongside the canonical sequence.
-- Use supabase/proposals/202612030004_community_posts.sql instead.

begin;

create table public.community_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users(id) on delete cascade,
  body text not null
    check (
      char_length(body) between 1 and 1000
      and body ~ '[^[:space:]]'
    ),
  created_at timestamptz not null default now()
);

create index community_posts_created_at_idx
  on public.community_posts (created_at desc);

alter table public.community_posts enable row level security;

revoke all on table public.community_posts from anon, public, authenticated;
revoke insert, update, delete on table public.community_posts from anon, public, authenticated;
revoke insert (id, author_id, body, created_at)
  on table public.community_posts from anon, public, authenticated;
revoke update (id, author_id, body, created_at)
  on table public.community_posts from anon, public, authenticated;

grant select on table public.community_posts to authenticated;
grant insert (author_id, body) on table public.community_posts to authenticated;
grant delete on table public.community_posts to authenticated;

create policy community_posts_select_authenticated
  on public.community_posts
  for select
  to authenticated
  using (true);

create policy community_posts_insert_own
  on public.community_posts
  for insert
  to authenticated
  with check (author_id = (select auth.uid()));

create policy community_posts_delete_own
  on public.community_posts
  for delete
  to authenticated
  using (author_id = (select auth.uid()));

commit;
