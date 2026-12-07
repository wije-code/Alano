-- READ-ONLY POST-DEPLOYMENT VERIFICATION QUERIES for companionship and community features.
-- Run each SELECT in Supabase SQL Editor after deployment. This file performs no writes.
-- LEGACY VERIFICATION ONLY: use supabase/proposals/202612030002_alano_mvp_postflight.sql
-- for the consolidated canonical sequence; this file does not verify the later help/safety objects.

-- 1. Confirm target tables and exact named indexes exist; inspect ownership and RLS.
select
  n.nspname as schema_name,
  c.relname as object_name,
  case c.relkind
    when 'r' then 'table'
    when 'p' then 'partitioned table'
    when 'i' then 'index'
    else c.relkind::text
  end as object_type,
  pg_get_userbyid(c.relowner) as owner,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in (
    'companionship_listings',
    'companionship_listings_id_user_id_connection_fk_idx',
    'companionship_connections',
    'companionship_connections_requester_status_idx',
    'companionship_connections_recipient_status_idx',
    'companionship_messages',
    'companionship_messages_connection_created_idx',
    'community_posts',
    'community_posts_created_at_idx'
  )
order by c.relname;

-- 2. Verify actual columns, types, nullability and defaults.
select table_name, ordinal_position, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in ('companionship_listings', 'companionship_connections', 'companionship_messages', 'community_posts')
order by table_name, ordinal_position;

-- 3. Verify primary, unique, check and foreign-key constraints, including the
-- connection foreign key back to companionship_listings(id, user_id).
select
  conrelid::regclass as table_name,
  conname as constraint_name,
  contype as constraint_type,
  pg_get_constraintdef(oid) as definition
from pg_constraint
where connamespace = 'public'::regnamespace
  and conrelid in (
    select c.oid
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('companionship_listings', 'companionship_connections', 'companionship_messages', 'community_posts')
  )
order by table_name, constraint_name;

-- 4. Verify indexes on each table (including index definitions and predicates).
select schemaname, tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and tablename in ('companionship_listings', 'companionship_connections', 'companionship_messages', 'community_posts')
order by tablename, indexname;

-- 5. Verify RLS policy commands, roles, USING and WITH CHECK expressions.
select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('companionship_listings', 'companionship_connections', 'companionship_messages', 'community_posts')
order by tablename, policyname;

-- 6. Verify effective table-level and column-level grants.
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('companionship_connections', 'companionship_messages', 'community_posts')
order by table_name, grantee, privilege_type;

select table_name, column_name, grantee, privilege_type
from information_schema.column_privileges
where table_schema = 'public'
  and table_name in ('companionship_connections', 'companionship_messages', 'community_posts')
order by table_name, column_name, grantee, privilege_type;

-- 7. Verify both RPC signatures, trusted owner, SECURITY DEFINER flag,
-- fixed search_path and deployed function source.
select
  p.oid::regprocedure as signature,
  pg_get_userbyid(p.proowner) as owner,
  p.prosecdef as security_definer,
  p.proconfig as function_settings,
  pg_get_functiondef(p.oid) as definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'request_companionship_connection',
    'transition_companionship_connection'
  )
order by p.proname, p.oid::regprocedure::text;

-- 8. Check effective EXECUTE for Supabase runtime roles that exist in this project.
select
  p.oid::regprocedure as signature,
  r.rolname as role_name,
  has_function_privilege(r.oid, p.oid, 'EXECUTE') as can_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
cross join pg_roles r
where n.nspname = 'public'
  and p.proname in (
    'request_companionship_connection',
    'transition_companionship_connection'
  )
  and r.rolname in ('anon', 'authenticated', 'service_role', 'postgres')
order by signature, r.rolname;

-- 9. Show explicit function ACL entries, including PUBLIC (grantee OID 0).
select
  p.oid::regprocedure as signature,
  case when acl.grantee = 0 then 'PUBLIC' else grantee.rolname end as grantee,
  grantor.rolname as grantor,
  acl.privilege_type,
  acl.is_grantable
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
cross join lateral aclexplode(
  coalesce(p.proacl, acldefault('f', p.proowner))
) as acl
left join pg_roles grantee on grantee.oid = acl.grantee
left join pg_roles grantor on grantor.oid = acl.grantor
where n.nspname = 'public'
  and p.proname in (
    'request_companionship_connection',
    'transition_companionship_connection'
  )
order by signature, grantee;
