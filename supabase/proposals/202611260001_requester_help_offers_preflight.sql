-- READ-ONLY PRE-MIGRATION PREFLIGHT for the proposal beside this file.
-- Run only in the Pink-staging SQL Editor. Every statement is SELECT-only.

-- 1. Detect proposed table/index/policy/function conflicts and table owners.
select n.nspname::text, c.relname::text, c.relkind::text, pg_get_userbyid(c.relowner)::text as owner,
       c.relrowsecurity, c.relforcerowsecurity
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in (
  'help_request_conversations','help_request_messages',
  'help_request_actions_pending_offers_request_idx',
  'help_request_actions_one_accepted_per_request_idx'
)
union all
select 'public'::text, ('help_request_actions.'||a.attname)::text, 'column'::text,
       null::text, null::boolean, null::boolean
from pg_attribute a
where a.attrelid='public.help_request_actions'::regclass and a.attnum>0 and not a.attisdropped
  and a.attname in ('requester_response','requester_responded_at')
union all
select 'public'::text, polname::text, 'policy'::text, null::text, null::boolean, null::boolean
from pg_policy where polrelid='public.help_request_actions'::regclass
  and polname='help_request_actions_request_owner_pending_offers'
union all
select 'public'::text, ('constraint:'||conname)::text, 'constraint'::text,
       null::text, null::boolean, null::boolean
from pg_constraint
where conrelid='public.help_request_actions'::regclass
  and conname in (
    'help_request_actions_requester_response_check',
    'help_request_actions_requester_response_time_check',
    'help_request_actions_accepted_offer_remains_offered_check'
  )
union all
select n.nspname::text, (p.proname||'('||pg_get_function_identity_arguments(p.oid)||')')::text,
       'function'::text, pg_get_userbyid(p.proowner)::text, null::boolean, null::boolean
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in (
  'respond_to_help_offer','send_help_request_message','close_help_request_conversation'
)
order by 1,2;

-- 2. Confirm the base tables exist, their RLS flags, ownership and full columns.
select n.nspname as schema_name,c.relname as table_name,
       pg_get_userbyid(c.relowner) as owner,c.relrowsecurity,c.relforcerowsecurity
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in ('help_requests','help_request_actions')
order by c.relname;

select table_name,ordinal_position,column_name,data_type,is_nullable,column_default
from information_schema.columns
where table_schema='public' and table_name in ('help_requests','help_request_actions')
order by table_name,ordinal_position;

-- 3. Show existing primary, foreign-key, unique, check and other constraints.
select conrelid::regclass as table_name,conname as constraint_name,contype,
       pg_get_constraintdef(oid) as definition
from pg_constraint
where connamespace='public'::regnamespace
  and conrelid in ('public.help_requests'::regclass,'public.help_request_actions'::regclass)
order by table_name,constraint_name;

-- 4. Show direct table ACLs (including PUBLIC) and all direct column ACLs.
select c.relname::text as table_name, 'TABLE'::text as scope, null::text as column_name,
       (case when x.grantee=0 then 'PUBLIC' else grantee.rolname end)::text as grantee,
       grantor.rolname::text as grantor, x.privilege_type::text, x.is_grantable
from pg_class c join pg_namespace n on n.oid=c.relnamespace
cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) x
left join pg_roles grantee on grantee.oid=x.grantee
left join pg_roles grantor on grantor.oid=x.grantor
where n.nspname='public' and c.relname='help_request_actions'
union all
select c.relname::text, 'COLUMN'::text, a.attname::text,
       (case when x.grantee=0 then 'PUBLIC' else grantee.rolname end)::text,
       grantor.rolname::text, x.privilege_type::text, x.is_grantable
from pg_class c join pg_namespace n on n.oid=c.relnamespace
join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
cross join lateral aclexplode(a.attacl) x
left join pg_roles grantee on grantee.oid=x.grantee
left join pg_roles grantor on grantor.oid=x.grantor
where n.nspname='public' and c.relname='help_request_actions'
order by 1,2,3 nulls first,4,6;

-- 5. Effective privileges include inherited grants. Expected after migration:
-- anon has no privileges; authenticated has SELECT, column INSERT on the three
-- action fields and column UPDATE(action), but no table writes or dangerous
-- TRUNCATE/REFERENCES/TRIGGER privileges. The pre-migration values are evidence
-- to review, not a claim that the proposal has been applied.
select role_name,
  has_table_privilege(role_name,'public.help_request_actions','SELECT') as table_select,
  has_table_privilege(role_name,'public.help_request_actions','INSERT') as table_insert,
  has_table_privilege(role_name,'public.help_request_actions','UPDATE') as table_update,
  has_table_privilege(role_name,'public.help_request_actions','DELETE') as table_delete,
  has_table_privilege(role_name,'public.help_request_actions','TRUNCATE') as table_truncate,
  has_table_privilege(role_name,'public.help_request_actions','REFERENCES') as table_references,
  has_table_privilege(role_name,'public.help_request_actions','TRIGGER') as table_trigger
from (values ('anon'),('authenticated'),('service_role'),('postgres')) roles(role_name)
where exists(select 1 from pg_roles where rolname=role_name)
order by role_name;

select role_name,a.attname as column_name,
  has_column_privilege(role_name,'public.help_request_actions',a.attname,'SELECT') as can_select,
  has_column_privilege(role_name,'public.help_request_actions',a.attname,'INSERT') as can_insert,
  has_column_privilege(role_name,'public.help_request_actions',a.attname,'UPDATE') as can_update
from (values ('anon'),('authenticated'),('service_role'),('postgres')) roles(role_name)
cross join pg_attribute a
where a.attrelid='public.help_request_actions'::regclass and a.attnum>0 and not a.attisdropped
  and exists(select 1 from pg_roles where rolname=role_name)
order by role_name,a.attnum;

-- 6. Transitive role memberships. Effective has_* results above are decisive;
-- review any inherited grant role that has broader table privileges.
with recursive memberships(member_oid,granted_role_oid,path) as (
  select m.member,m.roleid,array[m.member,m.roleid]::oid[] from pg_auth_members m
  union all
  select memberships.member_oid,m.roleid,memberships.path||m.roleid
  from memberships join pg_auth_members m on m.member=memberships.granted_role_oid
  where not m.roleid=any(memberships.path)
)
select member.rolname as member_role,granted.rolname as inherited_role,member.rolinherit
from memberships join pg_roles member on member.oid=memberships.member_oid
join pg_roles granted on granted.oid=memberships.granted_role_oid
where member.rolname in ('anon','authenticated','service_role')
order by member_role,inherited_role;

-- 7. Current deployment identity and role metadata relevant to ownership.
-- Superuser, membership and schema CREATE are screening facts only: catalog
-- inspection cannot prove this session can transfer function ownership under
-- its role-switching rules. Ownership transfer is mandatory; if any ALTER OWNER
-- fails, the migration transaction must be rolled back with no fallback owner.
select current_user,session_user,
       deploy_role.rolsuper as deployment_role_is_superuser,
       pg_has_role(current_user,'postgres','MEMBER') as deployment_role_is_member_of_postgres,
       has_schema_privilege(current_user,'public','CREATE') as deployment_role_can_create_in_public,
       postgres_role.rolsuper as postgres_is_superuser,
       has_schema_privilege(postgres_role.oid,'public','CREATE') as postgres_can_create_in_public
from pg_roles deploy_role
cross join pg_roles postgres_role
where deploy_role.rolname=current_user and postgres_role.rolname='postgres';

-- 8. Existing help-request policies and action data counts. This confirms the
-- live owner/helper predicates and which existing offers become pending.
select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
from pg_policies where schemaname='public'
  and tablename in ('help_requests','help_request_actions')
order by tablename,policyname;

select count(*) filter(where a.action='offered' and r.status='open') as offers_that_become_pending,
       count(*) filter(where a.action='offered' and r.status<>'open') as offered_on_nonopen_requests,
       count(*) filter(where a.action not in ('offered','passed','withdrawn')) as unexpected_actions
from public.help_request_actions a join public.help_requests r on r.id=a.request_id;

-- 9. Existing SECURITY DEFINER functions with these names and ACLs (normally
-- zero rows before this proposal). Include the message RPC name in the conflict
-- check. These rows cannot establish the owner of functions not yet created.
select p.oid::regprocedure as signature,pg_get_userbyid(p.proowner) as owner,
       p.prosecdef as security_definer,p.proconfig as function_settings,
       pg_get_functiondef(p.oid) as definition,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
       has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in (
  'respond_to_help_offer','send_help_request_message','close_help_request_conversation'
);
-- SUPERSEDED: use supabase/proposals/202612030001_alano_mvp_preflight.sql
-- followed by the in-transaction preflight in 202612030008_requester_help_offers_and_conversations.sql.
