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

-- The official local bootstrap installs permissive default ACLs for API roles.
-- Revoke PUBLIC and each API role explicitly; effective-privilege checks below
-- also catch inherited grants that a direct REVOKE cannot remove.
revoke all privileges on function public.companionship_text_array_has_no_blank_items(text[])
  from public, anon, authenticated, service_role;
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

revoke all privileges on table public.companionship_listings
  from public, anon, authenticated, service_role;
revoke insert, update on table public.companionship_listings
  from public, anon, authenticated, service_role;
revoke insert (id, user_id, display_name, role, introduction, interests, virtual_formats, is_active, created_at)
  on table public.companionship_listings from public, anon, authenticated, service_role;
revoke update (id, user_id, display_name, role, introduction, interests, virtual_formats, is_active, created_at)
  on table public.companionship_listings from public, anon, authenticated, service_role;
revoke references (id, user_id, display_name, role, introduction, interests, virtual_formats, is_active, created_at)
  on table public.companionship_listings from public, anon, authenticated, service_role;

grant select on table public.companionship_listings to authenticated;
grant insert (user_id, display_name, role, introduction, interests, virtual_formats, is_active)
  on table public.companionship_listings to authenticated;
grant update (display_name, role, introduction, interests, virtual_formats, is_active)
  on table public.companionship_listings to authenticated;

-- Fail closed if PUBLIC, an API role, or a role inherited by an API role still
-- supplies an unintended privilege. has_*_privilege includes effective ACLs.
do $acl_check$
begin
  if has_function_privilege('anon', 'public.companionship_text_array_has_no_blank_items(text[])', 'EXECUTE')
     or has_function_privilege('service_role', 'public.companionship_text_array_has_no_blank_items(text[])', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.companionship_text_array_has_no_blank_items(text[])', 'EXECUTE') then
    raise exception 'Companionship listing helper has an unexpected effective EXECUTE grant.';
  end if;
  if has_table_privilege('anon','public.companionship_listings','SELECT')
     or has_table_privilege('anon','public.companionship_listings','INSERT')
     or has_table_privilege('anon','public.companionship_listings','UPDATE')
     or has_table_privilege('anon','public.companionship_listings','DELETE')
     or has_table_privilege('service_role','public.companionship_listings','SELECT')
     or has_table_privilege('service_role','public.companionship_listings','INSERT')
     or has_table_privilege('service_role','public.companionship_listings','UPDATE')
     or has_table_privilege('service_role','public.companionship_listings','DELETE')
     or has_table_privilege('service_role','public.companionship_listings','TRUNCATE')
     or has_table_privilege('service_role','public.companionship_listings','REFERENCES')
     or has_table_privilege('service_role','public.companionship_listings','TRIGGER')
     or exists (
       select 1 from pg_attribute a
        where a.attrelid='public.companionship_listings'::regclass
          and a.attnum>0 and not a.attisdropped
          and (has_column_privilege('anon','public.companionship_listings',a.attname,'SELECT')
            or has_column_privilege('anon','public.companionship_listings',a.attname,'INSERT')
            or has_column_privilege('anon','public.companionship_listings',a.attname,'UPDATE')
            or has_column_privilege('anon','public.companionship_listings',a.attname,'REFERENCES')
            or has_column_privilege('service_role','public.companionship_listings',a.attname,'SELECT')
            or has_column_privilege('service_role','public.companionship_listings',a.attname,'INSERT')
            or has_column_privilege('service_role','public.companionship_listings',a.attname,'UPDATE')
            or has_column_privilege('service_role','public.companionship_listings',a.attname,'REFERENCES'))
     ) then
    raise exception 'Companionship listings have an unintended effective anon/service_role privilege.';
  end if;
  if not has_table_privilege('authenticated','public.companionship_listings','SELECT')
     or has_table_privilege('authenticated','public.companionship_listings','INSERT')
     or has_table_privilege('authenticated','public.companionship_listings','UPDATE')
     or has_table_privilege('authenticated','public.companionship_listings','DELETE')
     or has_table_privilege('authenticated','public.companionship_listings','TRUNCATE')
     or has_table_privilege('authenticated','public.companionship_listings','REFERENCES')
     or has_table_privilege('authenticated','public.companionship_listings','TRIGGER')
     or exists (
       select 1 from pg_attribute a
        where a.attrelid='public.companionship_listings'::regclass
          and a.attnum>0 and not a.attisdropped
          and ((has_column_privilege('authenticated','public.companionship_listings',a.attname,'INSERT')
                and a.attname not in ('user_id','display_name','role','introduction','interests','virtual_formats','is_active'))
            or (has_column_privilege('authenticated','public.companionship_listings',a.attname,'UPDATE')
                and a.attname not in ('display_name','role','introduction','interests','virtual_formats','is_active')))
     ) then
    raise exception 'Authenticated companionship listing grants exceed the reviewed narrow-column contract.';
  end if;
end;
$acl_check$;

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
