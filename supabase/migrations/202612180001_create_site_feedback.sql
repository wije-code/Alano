-- Feedback sent from the site's floating "Feedback" button.
-- Anyone may send feedback, signed in or not. Nobody can read it back through
-- the API: review it in the Supabase dashboard or with the service role.
-- Review the local schema and policies before applying this migration.

begin;

create table public.site_feedback (
  id uuid primary key default gen_random_uuid(),
  message text not null
    check (char_length(btrim(message)) between 1 and 1000),
  email text
    check (email is null or (char_length(email) <= 254 and email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')),
  -- Set from the session, never from the request body.
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  page_path text check (page_path is null or char_length(page_path) <= 300),
  created_at timestamptz not null default now()
);

alter table public.site_feedback enable row level security;

revoke all on table public.site_feedback
  from anon, public, authenticated;

-- Insert only, and only these columns: no select, update or delete.
grant insert (message, email, page_path)
  on table public.site_feedback to anon, authenticated;

create policy site_feedback_insert_anyone
  on public.site_feedback
  for insert
  to anon, authenticated
  with check (user_id is not distinct from (select auth.uid()));

commit;
