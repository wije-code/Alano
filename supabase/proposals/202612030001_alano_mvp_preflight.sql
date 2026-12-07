-- REVIEW ONLY / READ ONLY. Never run against a hosted database.
-- This is an inspection gate, not a migration. Any exception is a stop signal.
-- Runtime schema exposure is not a PostgreSQL catalog property. Run only with
-- scripts/run_alano_local_preflight.py, which inspects the live disposable
-- PostgREST container and supplies a one-run attestation. Direct psql/SQL-editor
-- invocation without that evidence must fail closed.
\if :{?alano_runtime_config_attestation}
\else
  \echo 'ERROR: Runtime PostgREST evidence is required; use the verified local wrapper.'
  \set ON_ERROR_STOP on
  select 1 / 0 as runtime_attestation_required;
\endif
select :'alano_runtime_config_attestation' ~ '^[0-9a-f]{64}$' as alano_runtime_attestation_valid \gset
\if :alano_runtime_attestation_valid
\else
  \echo 'ERROR: Runtime PostgREST attestation is missing or malformed.'
  \set ON_ERROR_STOP on
  select 1 / 0 as runtime_attestation_malformed;
\endif

select current_database() as database_name, current_user as database_role,
       inet_server_addr() as server_address, inet_server_port() as server_port;

-- Existing/proposed relations, ownership and RLS state.
select n.nspname as schema_name, c.relname as object_name, c.relkind,
       c.relrowsecurity, c.relforcerowsecurity, pg_get_userbyid(c.relowner) as owner
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where (n.nspname='public' and c.relname in (
 'companionship_listings','companionship_connections','companionship_messages',
 'community_posts','help_requests','help_request_actions',
 'help_request_conversations','help_request_messages'))
   or (n.nspname='alano_private' and c.relname in (
 'user_blocks','user_safety_reports','safety_moderators',
 'safety_report_events','safety_report_notes'))
order by n.nspname,c.relname;

select table_schema,table_name,ordinal_position,column_name,data_type,udt_name,
       is_nullable,column_default
from information_schema.columns
where (table_schema='public' and table_name in (
 'companionship_listings','companionship_connections','companionship_messages',
 'community_posts','help_requests','help_request_actions',
 'help_request_conversations','help_request_messages'))
   or (table_schema='alano_private' and table_name in (
 'user_blocks','user_safety_reports','safety_moderators',
 'safety_report_events','safety_report_notes'))
order by table_schema,table_name,ordinal_position;

select n.nspname as schema_name,c.relname as table_name,k.conname,k.contype,
       pg_get_constraintdef(k.oid) as definition
from pg_constraint k join pg_class c on c.oid=k.conrelid
join pg_namespace n on n.oid=c.relnamespace
where (n.nspname='public' and c.relname in (
 'companionship_listings','companionship_connections','companionship_messages',
 'community_posts','help_requests','help_request_actions',
 'help_request_conversations','help_request_messages'))
   or (n.nspname='alano_private' and c.relname in (
 'user_blocks','user_safety_reports','safety_moderators',
 'safety_report_events','safety_report_notes'))
order by 1,2,3;

select schemaname,tablename,indexname,indexdef
from pg_indexes
where (schemaname='public' and tablename in (
 'companionship_listings','companionship_connections','companionship_messages',
 'community_posts','help_requests','help_request_actions',
 'help_request_conversations','help_request_messages'))
   or (schemaname='alano_private' and tablename in (
 'user_blocks','user_safety_reports','safety_moderators',
 'safety_report_events','safety_report_notes'))
order by schemaname,tablename,indexname;

select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
from pg_policies
where (schemaname='public' and tablename in (
 'companionship_listings','companionship_connections','companionship_messages',
 'community_posts','help_requests','help_request_actions',
 'help_request_conversations','help_request_messages'))
   or (schemaname='alano_private' and tablename in (
 'user_blocks','user_safety_reports','safety_moderators',
 'safety_report_events','safety_report_notes'))
order by schemaname,tablename,policyname;

select n.nspname as schema_name,c.relname as table_name,t.tgname,
       pg_get_triggerdef(t.oid) as definition
from pg_trigger t join pg_class c on c.oid=t.tgrelid
join pg_namespace n on n.oid=c.relnamespace
where not t.tgisinternal and (
 (n.nspname='public' and c.relname in (
  'companionship_connections','companionship_messages','help_requests',
  'help_request_actions','help_request_conversations','help_request_messages'))
 or (n.nspname='auth' and c.relname='users'))
order by 1,2,3;

-- Effective grants include PUBLIC ACLs and inherited role memberships.
select role_name,table_name,
 has_table_privilege(role_name,table_name,'SELECT') as can_select,
 has_table_privilege(role_name,table_name,'INSERT') as can_insert,
 has_table_privilege(role_name,table_name,'UPDATE') as can_update,
 has_table_privilege(role_name,table_name,'DELETE') as can_delete,
 has_table_privilege(role_name,table_name,'TRUNCATE') as can_truncate,
 has_table_privilege(role_name,table_name,'REFERENCES') as can_reference,
 has_table_privilege(role_name,table_name,'TRIGGER') as can_trigger
from (values ('anon'),('authenticated'),('service_role')) roles(role_name)
cross join (values
 ('public.companionship_listings'),('public.companionship_connections'),
 ('public.companionship_messages'),('public.community_posts'),
 ('public.help_requests'),('public.help_request_actions'),
 ('public.help_request_conversations'),('public.help_request_messages'),
 ('alano_private.user_blocks'),('alano_private.user_safety_reports'),
 ('alano_private.safety_moderators'),('alano_private.safety_report_events'),
 ('alano_private.safety_report_notes')) tables(table_name)
where to_regclass(table_name) is not null
order by role_name,table_name;

select role_name,c.table_schema,c.table_name,c.column_name,
 has_column_privilege(role_name,format('%I.%I',c.table_schema,c.table_name),c.column_name,'SELECT') as can_select,
 has_column_privilege(role_name,format('%I.%I',c.table_schema,c.table_name),c.column_name,'INSERT') as can_insert,
 has_column_privilege(role_name,format('%I.%I',c.table_schema,c.table_name),c.column_name,'UPDATE') as can_update,
 has_column_privilege(role_name,format('%I.%I',c.table_schema,c.table_name),c.column_name,'REFERENCES') as can_reference
from (values ('anon'),('authenticated'),('service_role')) roles(role_name)
join information_schema.columns c on
 (c.table_schema='public' and c.table_name in (
  'companionship_listings','companionship_connections','companionship_messages',
  'community_posts','help_requests','help_request_actions',
  'help_request_conversations','help_request_messages')) or
 (c.table_schema='alano_private' and c.table_name in (
  'user_blocks','user_safety_reports','safety_moderators',
  'safety_report_events','safety_report_notes'))
order by role_name,c.table_schema,c.table_name,c.ordinal_position;

-- SECURITY DEFINER and other reviewed RPC/helper definitions, ownership,
-- pinned settings and effective EXECUTE grants (including PUBLIC/inheritance).
select n.nspname as schema_name,p.oid::regprocedure as signature,
       pg_get_userbyid(p.proowner) as owner,p.prosecdef as security_definer,
       p.proconfig as function_settings,pg_get_functiondef(p.oid) as definition,
       has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as auth_execute,
       has_function_privilege('service_role',p.oid,'EXECUTE') as service_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where p.proname in (
 'companionship_text_array_has_no_blank_items','request_companionship_connection',
 'transition_companionship_connection','send_help_request_message',
 'respond_to_help_offer','close_help_request_conversation','lock_user_pair',
 'users_blocked','current_user_blocked','current_user_blocks_help_request',
 'guard_help_request_update','guard_help_request_action_update','guard_help_request_action_insert',
 'guard_connection_block','guard_companion_message_block','guard_help_action_block',
 'guard_help_conversation_block','guard_help_message_block','audit_new_safety_report',
 'is_active_safety_moderator',
 'block_alano_user','unblock_alano_user','list_my_alano_blocked_users',
 'submit_alano_safety_report','moderator_list_safety_reports',
 'moderator_get_safety_report','moderator_review_safety_report')
order by n.nspname,p.proname,p.oid::regprocedure::text;

select role_name,schema_name,
       has_schema_privilege(role_name,schema_name,'USAGE') as can_usage,
       has_schema_privilege(role_name,schema_name,'CREATE') as can_create
from (values ('anon'),('authenticated'),('service_role')) roles(role_name)
cross join (values ('public'),('alano_private')) schemas(schema_name)
where to_regnamespace(schema_name) is not null
order by schema_name,role_name;

-- Database-level settings are diagnostic only, not proof of runtime exposure.
select r.rolname,config.setting as role_setting
from pg_roles r left join lateral unnest(coalesce(r.rolconfig,'{}'::text[])) as config(setting) on true
where r.rolname='authenticator' and (config.setting is null or config.setting like 'pgrst.db_schemas=%')
order by config.setting;
select current_setting('pgrst.db_schemas',true) as session_db_schemas,
       'diagnostic only; runtime exposure was independently attested by the wrapper' as exposure_review;

-- Role membership and default ACL sources explain inherited access. Do not
-- infer safety from direct GRANT/REVOKE text alone.
select member.rolname as member_role,granted.rolname as granted_role,
       m.admin_option,m.set_option,m.inherit_option
from pg_auth_members m join pg_roles granted on granted.oid=m.roleid
join pg_roles member on member.oid=m.member
where member.rolname in ('anon','authenticated','service_role')
   or granted.rolname in ('anon','authenticated','service_role')
order by member_role,granted_role;
select pg_get_userbyid(d.defaclrole) as owner,n.nspname as schema_name,
       d.defaclobjtype,aclexplode(d.defaclacl) as effective_default_acl
from pg_default_acl d left join pg_namespace n on n.oid=d.defaclnamespace
where d.defaclnamespace=to_regnamespace('public') or d.defaclnamespace=to_regnamespace('alano_private')
order by owner,schema_name,d.defaclobjtype;

-- Application history is not implied by filenames. Supabase CLI history may
-- be absent for this Compose baseline; absence is a stop condition until the
-- operator supplies a separate immutable apply manifest.
select to_regclass('supabase_migrations.schema_migrations') as supabase_migration_ledger,
       'proposal files are not migration history; retain an immutable external apply manifest' as application_history_requirement;
select n.nspname as schema_name,c.relname as history_table
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname in ('supabase_migrations','alano_private')
  and (c.relname like '%migration%' or c.relname like '%deployment%')
order by 1,2;

-- Fail closed on known effective service_role/anon grants inherited directly,
-- through role membership or PUBLIC for any existing Alano target table.
do $effective_acl_gate$
declare t record; f record; v_oid oid;
        p text[] := array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'];
begin
  for t in select * from (values
   ('public.companionship_listings'),('public.companionship_connections'),
   ('public.companionship_messages'),('public.community_posts'),('public.help_requests'),
   ('public.help_request_actions'),('public.help_request_conversations'),('public.help_request_messages'),
   ('alano_private.user_blocks'),('alano_private.user_safety_reports'),
   ('alano_private.safety_moderators'),('alano_private.safety_report_events'),('alano_private.safety_report_notes')
  ) x(object_name)
  loop
    if to_regclass(t.object_name) is not null and not exists (
      select 1 from pg_class c where c.oid=to_regclass(t.object_name) and c.relrowsecurity
    ) then raise exception 'RLS is not enabled on existing Alano object %.',t.object_name; end if;
    if to_regclass(t.object_name) is not null and exists (
      select 1 from unnest(p) as perms(privilege)
       where has_table_privilege('anon',t.object_name,privilege)
          or has_table_privilege('service_role',t.object_name,privilege)
    ) then raise exception 'Unexpected effective anon/service_role privilege on %.',t.object_name; end if;
    if to_regclass(t.object_name) is not null and exists (
      select 1 from pg_attribute a
       where a.attrelid=to_regclass(t.object_name) and a.attnum>0 and not a.attisdropped
         and (has_column_privilege('anon',t.object_name,a.attname,'SELECT')
           or has_column_privilege('anon',t.object_name,a.attname,'INSERT')
           or has_column_privilege('anon',t.object_name,a.attname,'UPDATE')
           or has_column_privilege('anon',t.object_name,a.attname,'REFERENCES')
           or has_column_privilege('service_role',t.object_name,a.attname,'SELECT')
           or has_column_privilege('service_role',t.object_name,a.attname,'INSERT')
           or has_column_privilege('service_role',t.object_name,a.attname,'UPDATE')
           or has_column_privilege('service_role',t.object_name,a.attname,'REFERENCES'))
    ) then raise exception 'Unexpected effective anon/service_role column grant on %.',t.object_name; end if;
  end loop;

  -- Inspect existing canonical functions only; absent functions are normal
  -- before their dependency-ordered proposal is applied.
  for f in select * from (values
    ('public.companionship_text_array_has_no_blank_items(text[])',true),
    ('public.request_companionship_connection(uuid)',true),
    ('public.transition_companionship_connection(uuid,text)',true),
    ('public.send_help_request_message(uuid,text)',true),
    ('public.respond_to_help_offer(uuid,uuid,text)',true),
    ('public.close_help_request_conversation(uuid)',true),
    ('public.guard_help_request_update()',false),
    ('public.guard_help_request_action_update()',false),
    ('public.guard_help_request_action_insert()',false),
    ('public.block_alano_user(uuid,uuid)',true),
    ('public.unblock_alano_user(uuid,uuid)',true),
    ('public.list_my_alano_blocked_users(uuid)',true),
    ('public.submit_alano_safety_report(uuid,text,uuid,text,text)',false),
    ('public.moderator_list_safety_reports(text,timestamptz,uuid,integer)',true),
    ('public.moderator_get_safety_report(uuid)',true),
    ('public.moderator_review_safety_report(uuid,text,text)',true),
    ('alano_private.lock_user_pair(uuid,uuid)',false),
    ('alano_private.users_blocked(uuid,uuid)',false),
    ('alano_private.current_user_blocked(uuid)',true),
    ('alano_private.current_user_blocks_help_request(uuid)',true),
    ('alano_private.is_active_safety_moderator(uuid)',false),
    ('alano_private.audit_new_safety_report()',false),
    ('alano_private.guard_connection_block()',false),
    ('alano_private.guard_companion_message_block()',false),
    ('alano_private.guard_help_action_block()',false),
    ('alano_private.guard_help_conversation_block()',false),
    ('alano_private.guard_help_message_block()',false)
  ) x(signature,auth_execute)
  loop
    v_oid:=to_regprocedure(f.signature);
    if v_oid is not null then
      if has_function_privilege('anon',v_oid,'EXECUTE')
         or has_function_privilege('service_role',v_oid,'EXECUTE')
         or has_function_privilege('authenticated',v_oid,'EXECUTE') is distinct from f.auth_execute then
        raise exception 'Unexpected effective API-role EXECUTE privilege on %.',f.signature;
      end if;
      if exists(select 1 from pg_proc p where p.oid=v_oid and p.prosecdef
         and (pg_get_userbyid(p.proowner)<>'postgres'
           or p.proconfig is null or not p.proconfig @> array['search_path=pg_catalog'])) then
        raise exception 'Existing SECURITY DEFINER function owner/search_path is unsafe: %.',f.signature;
      end if;
    end if;
  end loop;
end;
$effective_acl_gate$;
