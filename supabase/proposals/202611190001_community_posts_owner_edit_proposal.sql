-- PROPOSAL ONLY. Do not execute until reviewed and approved for deployment.
-- The live community_posts schema was reported to have no UPDATE grant or policy.
-- This grants users permission to update only body; RLS keeps the row owned by auth.uid().
-- SUPERSEDED: its owner-edit behavior is consolidated into
-- supabase/proposals/202612030004_community_posts.sql. Do not apply separately.

begin;

revoke update on table public.community_posts from public, anon, authenticated;
revoke update (id, author_id, body, created_at)
  on table public.community_posts from public, anon, authenticated;

grant update (body) on table public.community_posts to authenticated;

create policy community_posts_update_own
  on public.community_posts
  for update
  to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()));

commit;
