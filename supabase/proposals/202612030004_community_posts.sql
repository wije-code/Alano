-- REVIEW ONLY. Consolidated community-post proposal; NOT applied.
-- All signed-in members may read. Authors may create, edit body, and delete own.
begin;
create table public.community_posts (
 id uuid primary key default gen_random_uuid(),
 author_id uuid not null references auth.users(id) on delete cascade,
 body text not null check(char_length(body) between 1 and 1000 and body ~ '[^[:space:]]'),
 created_at timestamptz not null default now()
);
create index community_posts_created_at_idx on public.community_posts(created_at desc);
alter table public.community_posts enable row level security;
revoke all on table public.community_posts from public,anon,authenticated,service_role;
revoke insert,update,delete on table public.community_posts from public,anon,authenticated,service_role;
revoke insert(id,author_id,body,created_at) on public.community_posts from public,anon,authenticated,service_role;
revoke update(id,author_id,body,created_at) on public.community_posts from public,anon,authenticated,service_role;
grant select,delete on public.community_posts to authenticated;
grant insert(author_id,body) on public.community_posts to authenticated;
grant update(body) on public.community_posts to authenticated;
create policy community_posts_select_authenticated on public.community_posts
 for select to authenticated using(true);
create policy community_posts_insert_own on public.community_posts
 for insert to authenticated with check(author_id=(select auth.uid()));
create policy community_posts_update_own on public.community_posts
 for update to authenticated using(author_id=(select auth.uid()))
 with check(author_id=(select auth.uid()));
create policy community_posts_delete_own on public.community_posts
 for delete to authenticated using(author_id=(select auth.uid()));
commit;
