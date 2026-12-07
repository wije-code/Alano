-- Review the live Supabase schema and policies before applying.
-- This intentionally uses CREATE TABLE (without IF NOT EXISTS) so an existing
-- table causes a visible error instead of being silently assumed compatible.

begin;

create function public.companionship_text_array_has_no_blank_items(input_values text[])
returns boolean
language sql
immutable
parallel safe
set search_path = pg_catalog
as $function$
  select coalesce(
    bool_and(item is not null and btrim(item) <> ''),
    false
  )
  from unnest(input_values) as entries(item);
$function$;

revoke execute on function public.companionship_text_array_has_no_blank_items(text[])
  from public, anon;
grant execute on function public.companionship_text_array_has_no_blank_items(text[])
  to authenticated;

create table public.companionship_listings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  display_name text not null
    check (char_length(btrim(display_name)) between 2 and 60),
  role text not null
    check (role in ('seeking', 'offering')),
  introduction text not null
    check (char_length(btrim(introduction)) between 10 and 500),
  interests text[] not null
    check (
      cardinality(interests) between 1 and 8
      and public.companionship_text_array_has_no_blank_items(interests)
    ),
  virtual_formats text[] not null
    check (
      cardinality(virtual_formats) between 1 and 2
      and virtual_formats <@ array['text', 'voice']::text[]
      and public.companionship_text_array_has_no_blank_items(virtual_formats)
      and cardinality(virtual_formats)
        = cardinality(array_remove(virtual_formats, virtual_formats[1])) + 1
    ),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index companionship_listings_active_created_idx
  on public.companionship_listings (created_at desc)
  where is_active = true;

alter table public.companionship_listings enable row level security;

revoke all on table public.companionship_listings from anon, public, authenticated;
revoke insert, update on table public.companionship_listings from anon, public, authenticated;
revoke insert (id, user_id, display_name, role, introduction, interests, virtual_formats, is_active, created_at)
  on table public.companionship_listings from anon, public, authenticated;
revoke update (id, user_id, display_name, role, introduction, interests, virtual_formats, is_active, created_at)
  on table public.companionship_listings from anon, public, authenticated;

grant select on table public.companionship_listings to authenticated;
grant insert (user_id, display_name, role, introduction, interests, virtual_formats, is_active)
  on table public.companionship_listings to authenticated;
grant update (display_name, role, introduction, interests, virtual_formats, is_active)
  on table public.companionship_listings to authenticated;

create policy companionship_listings_select_active_or_owner
  on public.companionship_listings
  for select
  to authenticated
  using (is_active = true or user_id = (select auth.uid()));

create policy companionship_listings_insert_own
  on public.companionship_listings
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy companionship_listings_update_own
  on public.companionship_listings
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

commit;
