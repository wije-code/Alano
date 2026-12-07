-- REVIEW ONLY / READ ONLY. Run only after a separately approved isolated-local
-- apply. Any exception is a failed postflight; do not release a feature.
-- Catalog checks do not replace two-/three-account RLS and concurrency tests.
-- Runtime schema exposure belongs to the separate PostgREST process. This gate
-- accepts only fresh evidence supplied by scripts/run_alano_local_preflight.py.
-- Direct SQL invocation without the wrapper's runtime evidence fails closed.
\set ON_ERROR_STOP on
\if :{?alano_runtime_config_evidence}
\else
  \echo 'ERROR: Runtime PostgREST evidence is required; use the verified local wrapper.'
  select 1 / 0 as runtime_evidence_required;
\endif
\if :{?alano_runtime_config_attestation}
\else
  \echo 'ERROR: Runtime PostgREST attestation is required; use the verified local wrapper.'
  select 1 / 0 as runtime_attestation_required;
\endif
with runtime_evidence as (
  select :'alano_runtime_config_evidence'::jsonb as doc
)
select coalesce(
  doc->>'compose_project' = 'alano-schema-verify-20261202-compose'
  and doc->>'rest_container' = 'alano-schema-verify-20261202-compose-rest'
  and doc->>'db_container' = 'alano-schema-verify-20261202-compose-db'
  and doc->>'network' = 'alano-schema-verify-20261202-compose-net'
  and doc->>'db_volume' = 'alano-schema-verify-20261202-compose-db-data'
  and doc->>'pgrst_db_schemas' = 'public,graphql_public'
  and doc->>'pgrst_db_extra_search_path' = 'public'
  and doc->>'staging_db_container_id' = '049b38d1703b01e8e562452935539dd6459008ee08b6b87ef0d26fd075a6eaa1'
  and doc->>'staging_network' = 'supabase_network_alano-local-supabase-test'
  and doc->>'staging_db_volume' = 'supabase_db_alano-local-supabase-test'
  and doc->>'rest_container_id' ~ '^[0-9a-f]{64}$'
  and doc->>'db_container_id' ~ '^[0-9a-f]{64}$'
  and doc->>'attested_at_utc' ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9:.+-]+(Z|\+00:00)$'
  and (doc->>'attested_at_utc')::timestamptz between statement_timestamp() - interval '5 minutes'
                                                    and statement_timestamp() + interval '30 seconds'
  and encode(extensions.digest(convert_to(concat_ws('|',
      doc->>'compose_project', doc->>'rest_container', doc->>'rest_container_id',
      doc->>'db_container', doc->>'db_container_id', doc->>'network', doc->>'db_volume',
      doc->>'pgrst_db_schemas', doc->>'pgrst_db_extra_search_path', doc->>'attested_at_utc',
      doc->>'staging_db_container_id', doc->>'staging_network', doc->>'staging_db_volume'
    ), 'UTF8'), 'sha256'), 'hex') = :'alano_runtime_config_attestation'
  and :'alano_runtime_config_attestation' ~ '^[0-9a-f]{64}$', false
) as alano_runtime_attestation_valid
from runtime_evidence
\gset
\if :alano_runtime_attestation_valid
\else
  \echo 'ERROR: Runtime PostgREST evidence is stale, malformed, mismatched, or not from the approved local project.'
  select 1 / 0 as runtime_evidence_invalid;
\endif

select current_database() as database_name,current_user as database_role,
       inet_server_addr() as server_address,inet_server_port() as server_port;

select n.nspname as schema_name,c.relname as object_name,c.relrowsecurity,
       c.relforcerowsecurity,pg_get_userbyid(c.relowner) as owner
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where (n.nspname='public' and c.relname in (
 'companionship_listings','companionship_connections','companionship_messages',
 'community_posts','help_requests','help_request_actions',
 'help_request_conversations','help_request_messages'))
   or (n.nspname='alano_private' and c.relname in (
 'user_blocks','user_safety_reports','safety_moderators',
 'safety_report_events','safety_report_notes'))
order by 1,2;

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
       k.convalidated,pg_get_constraintdef(k.oid) as definition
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

-- Effective table and column ACLs: has_* includes PUBLIC and membership grants.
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
 ('public.companionship_messages'),('public.community_posts'),('public.help_requests'),
 ('public.help_request_actions'),('public.help_request_conversations'),('public.help_request_messages'),
 ('alano_private.user_blocks'),('alano_private.user_safety_reports'),
 ('alano_private.safety_moderators'),('alano_private.safety_report_events'),('alano_private.safety_report_notes')) tables(table_name)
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
  'user_blocks','user_safety_reports','safety_moderators','safety_report_events','safety_report_notes'))
order by role_name,c.table_schema,c.table_name,c.ordinal_position;

select n.nspname as schema_name,p.oid::regprocedure as signature,
       pg_get_userbyid(p.proowner) as owner,p.prosecdef,p.proconfig,
       has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as auth_execute,
       has_function_privilege('service_role',p.oid,'EXECUTE') as service_execute,
       pg_get_functiondef(p.oid) as definition
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where p.proname in (
 'companionship_text_array_has_no_blank_items','request_companionship_connection',
 'transition_companionship_connection','send_help_request_message','respond_to_help_offer',
 'close_help_request_conversation','lock_user_pair','users_blocked','current_user_blocked',
 'current_user_blocks_help_request','block_alano_user','unblock_alano_user',
 'list_my_alano_blocked_users','submit_alano_safety_report','moderator_list_safety_reports',
 'moderator_get_safety_report','moderator_review_safety_report')
order by 1,2;

select r.rolname,config.setting as role_setting
from pg_roles r left join lateral unnest(coalesce(r.rolconfig,'{}'::text[])) as config(setting) on true
where r.rolname='authenticator' and (config.setting is null or config.setting like 'pgrst.db_schemas=%')
order by config.setting;
select current_setting('pgrst.db_schemas',true) as session_db_schemas;

select to_regclass('supabase_migrations.schema_migrations') as supabase_migration_ledger,
       'proposal files are not migration history; retain an immutable external apply manifest' as application_history_requirement;
select n.nspname as schema_name,c.relname as history_table
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname in ('supabase_migrations','alano_private')
  and (c.relname like '%migration%' or c.relname like '%deployment%')
order by 1,2;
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

-- Fail-closed postflight contract. Effective checks catch inherited and PUBLIC
-- ACLs; reports alone are not sufficient evidence to release these features.
do $postflight_gate$
  declare t record; expected record; v_oid oid;
begin
  for t in select * from (values
   ('public.companionship_listings'),('public.companionship_connections'),
   ('public.companionship_messages'),('public.community_posts'),('public.help_requests'),
   ('public.help_request_actions'),('public.help_request_conversations'),('public.help_request_messages'),
   ('alano_private.user_blocks'),('alano_private.user_safety_reports'),
   ('alano_private.safety_moderators'),('alano_private.safety_report_events'),('alano_private.safety_report_notes')
  ) x(object_name)
  loop
    v_oid:=to_regclass(t.object_name);
    if v_oid is null then raise exception 'Required Alano relation is missing: %.',t.object_name; end if;
    if not exists(select 1 from pg_class c where c.oid=v_oid and c.relrowsecurity) then
      raise exception 'RLS is not enabled on %.',t.object_name;
    end if;
    if not exists(select 1 from pg_constraint c where c.conrelid=v_oid and c.contype='p' and c.convalidated) then
      raise exception 'A validated primary key is missing on %.',t.object_name;
    end if;
    if exists(select 1 from pg_constraint c where c.conrelid=v_oid and not c.convalidated) then
      raise exception 'An unvalidated constraint remains on %.',t.object_name;
    end if;
    if exists(select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p(privilege)
       where has_table_privilege('anon',v_oid,p.privilege)
          or has_table_privilege('service_role',v_oid,p.privilege)) then
      raise exception 'Unexpected effective anon/service_role table privilege on %.',t.object_name;
    end if;
    if exists(select 1 from pg_attribute a where a.attrelid=v_oid and a.attnum>0 and not a.attisdropped
       and (has_column_privilege('anon',v_oid,a.attname,'SELECT')
         or has_column_privilege('anon',v_oid,a.attname,'INSERT')
         or has_column_privilege('anon',v_oid,a.attname,'UPDATE')
         or has_column_privilege('anon',v_oid,a.attname,'REFERENCES')
         or has_column_privilege('service_role',v_oid,a.attname,'SELECT')
         or has_column_privilege('service_role',v_oid,a.attname,'INSERT')
         or has_column_privilege('service_role',v_oid,a.attname,'UPDATE')
         or has_column_privilege('service_role',v_oid,a.attname,'REFERENCES'))) then
      raise exception 'Unexpected effective anon/service_role column privilege on %.',t.object_name;
    end if;
  end loop;

  -- Private report/identity tables must remain deny-by-default (no client
  -- policies); only reviewed RPCs may access them through SECURITY DEFINER.
  if exists(select 1 from pg_policy p join pg_class c on c.oid=p.polrelid
            join pg_namespace n on n.oid=c.relnamespace
            where n.nspname='alano_private'
              and c.relname in ('user_blocks','user_safety_reports','safety_moderators','safety_report_notes','safety_report_events')) then
    raise exception 'A client policy exposes a private safety table.';
  end if;
  if not has_schema_privilege('authenticated','alano_private','USAGE')
     or has_schema_privilege('anon','alano_private','USAGE')
     or has_schema_privilege('service_role','alano_private','USAGE') then
    raise exception 'alano_private schema USAGE grants differ from the reviewed RLS-helper contract.';
  end if;
  if has_function_privilege('anon','public.companionship_text_array_has_no_blank_items(text[])','EXECUTE')
     or has_function_privilege('service_role','public.companionship_text_array_has_no_blank_items(text[])','EXECUTE')
     or not has_function_privilege('authenticated','public.companionship_text_array_has_no_blank_items(text[])','EXECUTE') then
    raise exception 'Companionship listing validation helper ACL is unexpected.';
  end if;
  if has_function_privilege('anon','public.guard_help_request_update()','EXECUTE')
     or has_function_privilege('authenticated','public.guard_help_request_update()','EXECUTE')
     or has_function_privilege('service_role','public.guard_help_request_update()','EXECUTE')
     or has_function_privilege('anon','public.guard_help_request_action_update()','EXECUTE')
     or has_function_privilege('authenticated','public.guard_help_request_action_update()','EXECUTE')
     or has_function_privilege('service_role','public.guard_help_request_action_update()','EXECUTE')
     or has_function_privilege('anon','public.guard_help_request_action_insert()','EXECUTE')
     or has_function_privilege('authenticated','public.guard_help_request_action_insert()','EXECUTE')
     or has_function_privilege('service_role','public.guard_help_request_action_insert()','EXECUTE') then
    raise exception 'A trigger-only help guard function is directly executable by an API role.';
  end if;

  -- Required named indexes encode the reviewed query and uniqueness contracts.
  for expected in select * from (values
   ('public.companionship_listings_active_created_idx'),
   ('public.companionship_listings_id_user_id_connection_fk_idx'),
   ('public.companionship_connections_requester_status_idx'),
   ('public.companionship_connections_recipient_status_idx'),
   ('public.community_posts_created_at_idx'),
   ('public.companionship_messages_connection_created_idx'),
   ('public.help_requests_status_created_idx'),('public.help_requests_owner_created_idx'),
   ('public.help_request_actions_request_action_idx'),
   ('public.help_request_actions_pending_offers_request_idx'),
   ('public.help_request_actions_one_accepted_per_request_idx'),
   ('public.help_request_conversations_requester_created_idx'),
   ('public.help_request_conversations_helper_created_idx'),
   ('public.help_request_messages_conversation_created_idx'),
   ('alano_private.user_safety_reports_created_idx'),
   ('alano_private.user_safety_reports_reporter_target_idx'),
   ('alano_private.user_safety_reports_status_created_idx'),
   ('alano_private.user_safety_reports_assignee_status_idx'),
   ('alano_private.safety_report_notes_report_created_idx'),
   ('alano_private.safety_report_events_report_created_idx')
  ) x(index_name)
  loop
    if to_regclass(expected.index_name) is null then raise exception 'Required index is missing: %.',expected.index_name; end if;
  end loop;

  -- Named business/security constraints most directly tied to ownership,
  -- workflow state, and accepted-helper uniqueness must exist and be validated.
  for expected in select * from (values
   ('public.companionship_listings','companionship_listings_user_id_key'),
   ('public.companionship_connections','companionship_connections_not_self'),
   ('public.companionship_connections','companionship_connections_one_request_per_pair'),
   ('public.companionship_connections','companionship_connections_response_timestamp'),
   ('public.companionship_connections','companionship_connections_listing_owner_fk'),
   ('public.community_posts','community_posts_body_check'),
   ('public.companionship_messages','companionship_messages_body_check'),
   ('public.help_requests','help_requests_currency_check'),
   ('public.help_requests','help_requests_status_check'),
   ('public.help_request_actions','help_request_actions_action_check'),
   ('public.help_request_actions','help_request_actions_pkey'),
   ('public.help_request_actions','help_request_actions_requester_response_check'),
   ('public.help_request_actions','help_request_actions_requester_response_time_check'),
   ('public.help_request_actions','help_request_actions_accepted_offer_remains_offered_check'),
   ('public.help_request_conversations','help_request_conversations_status_time'),
   ('public.help_request_conversations','help_request_conversations_one_per_offer'),
   ('public.help_request_conversations','help_request_conversations_offer_fk')
  ) x(table_name,constraint_name)
  loop
    if not exists(select 1 from pg_constraint c
      where c.conrelid=to_regclass(expected.table_name)
        and c.conname=expected.constraint_name and c.convalidated) then
      raise exception 'Required validated constraint is missing: %.%.',expected.table_name,expected.constraint_name;
    end if;
  end loop;

  -- Critical row policies must exist under the intended authenticated role.
  for expected in select * from (values
   ('public.companionship_listings','companionship_listings_select_active_or_owner'),
   ('public.companionship_listings','companionship_listings_insert_own'),
   ('public.companionship_listings','companionship_listings_update_own'),
   ('public.companionship_connections','companionship_connections_select_participant'),
   ('public.community_posts','community_posts_select_authenticated'),
   ('public.community_posts','community_posts_insert_own'),
   ('public.community_posts','community_posts_update_own'),
   ('public.community_posts','community_posts_delete_own'),
   ('public.companionship_messages','companionship_messages_select_accepted_participant'),
   ('public.companionship_messages','companionship_messages_insert_accepted_participant'),
   ('public.help_requests','help_requests_select_authenticated'),
   ('public.help_requests','help_requests_insert_own_open'),
   ('public.help_requests','help_requests_update_own'),
   ('public.help_requests','help_requests_delete_own'),
   ('public.help_request_actions','help_request_actions_select_own'),
   ('public.help_request_actions','help_request_actions_insert_own_open_request'),
   ('public.help_request_actions','help_request_actions_update_own'),
   ('public.help_request_actions','help_request_actions_request_owner_pending_offers'),
   ('public.help_request_conversations','help_request_conversations_select_participant'),
   ('public.help_request_messages','help_request_messages_select_participant'),
   ('public.help_request_messages','help_request_messages_insert_active_participant'),
   ('public.companionship_listings','alano_blocked_listing_visibility'),
   ('public.community_posts','alano_blocked_post_visibility'),
   ('public.companionship_connections','alano_blocked_connection_visibility'),
   ('public.companionship_messages','alano_blocked_companion_message_select'),
   ('public.companionship_messages','alano_blocked_companion_message_insert'),
   ('public.help_requests','alano_blocked_help_request_visibility'),
   ('public.help_request_actions','alano_blocked_help_action_visibility'),
   ('public.help_request_actions','alano_blocked_help_action_insert'),
   ('public.help_request_actions','alano_blocked_help_action_update'),
   ('public.help_request_conversations','alano_blocked_help_conversation_visibility'),
   ('public.help_request_messages','alano_blocked_help_message_select'),
   ('public.help_request_messages','alano_blocked_help_message_insert')
  ) x(table_name,policy_name)
  loop
    if not exists(select 1 from pg_policy p where p.polrelid=to_regclass(expected.table_name)
                  and p.polname=expected.policy_name
                  and p.polroles @> array[(select oid from pg_roles where rolname='authenticated')]::oid[]
                  and ((expected.policy_name like 'alano_blocked_%' and not p.polpermissive)
                    or (expected.policy_name not like 'alano_blocked_%' and p.polpermissive))) then
      raise exception 'Required authenticated policy is missing: %.%.',expected.table_name,expected.policy_name;
    end if;
  end loop;

  -- SECURITY DEFINER entry points must be postgres-owned, pinned to pg_catalog,
  -- executable by authenticated users only, and not reachable by service_role.
  for expected in select * from (values
   ('public.request_companionship_connection(uuid)',true),
   ('public.transition_companionship_connection(uuid,text)',true),
   ('public.send_help_request_message(uuid,text)',true),
   ('public.respond_to_help_offer(uuid,uuid,text)',true),
   ('public.close_help_request_conversation(uuid)',true),
   ('public.block_alano_user(uuid,uuid)',true),('public.unblock_alano_user(uuid,uuid)',true),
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
    v_oid:=to_regprocedure(expected.signature);
    if v_oid is null then raise exception 'Required reviewed function is missing: %.',expected.signature; end if;
    if not exists(select 1 from pg_proc p where p.oid=v_oid and p.prosecdef
        and pg_get_userbyid(p.proowner)='postgres' and p.proconfig @> array['search_path=pg_catalog']) then
      raise exception 'SECURITY DEFINER owner/search_path invariant failed for %.',expected.signature;
    end if;
    if has_function_privilege('anon',v_oid,'EXECUTE')
       or has_function_privilege('service_role',v_oid,'EXECUTE') then
      raise exception 'Unexpected effective anon/service_role EXECUTE grant on %.',expected.signature;
    end if;
    if has_function_privilege('authenticated',v_oid,'EXECUTE') is distinct from expected.auth_execute then
      raise exception 'Unexpected authenticated EXECUTE grant on %.',expected.signature;
    end if;
  end loop;

end;
$postflight_gate$;

-- Authenticated client DML is deliberately column-scoped. These assertions
-- catch broad privileges inherited through role memberships as well as ACLs.
do $authenticated_acl_gate$
declare t record; c record; expected record; v_oid oid; v_allowed boolean; v_authenticated_oid oid;
begin
  select oid into v_authenticated_oid from pg_roles where rolname='authenticated';
  if v_authenticated_oid is null then raise exception 'authenticated role is missing.'; end if;

  -- These two owner-delete grants are intentional, but only with RLS enabled,
  -- the exact auth.uid() ownership predicate, and no broader permissive DELETE
  -- or ALL policy applying to authenticated or PUBLIC.
  for expected in select * from (values
    ('public.community_posts','community_posts_delete_own','author_id'),
    ('public.help_requests','help_requests_delete_own','user_id')
  ) x(table_name,policy_name,owner_column)
  loop
    v_oid:=to_regclass(expected.table_name);
    if v_oid is null or not (select relrowsecurity from pg_class where oid=v_oid) then
      raise exception 'Owner-only DELETE requires RLS on %.',expected.table_name;
    end if;
    if not has_table_privilege('authenticated',v_oid,'DELETE') then
      raise exception 'Expected owner-scoped DELETE grant is missing on %.',expected.table_name;
    end if;
    if not exists(select 1 from pg_policy p
      where p.polrelid=v_oid and p.polname=expected.policy_name and p.polcmd='d'
        and p.polpermissive and p.polwithcheck is null
        and (v_authenticated_oid=any(p.polroles) or 0::oid=any(p.polroles))
        and regexp_replace(lower(pg_get_expr(p.polqual,p.polrelid)),'[[:space:]]','','g')
            = '('||expected.owner_column||'=(selectauth.uid()asuid))') then
      raise exception 'Exact authenticated owner-only DELETE policy is missing or changed on %.',expected.table_name;
    end if;
    if exists(select 1 from pg_policy p
      where p.polrelid=v_oid and p.polcmd in ('*','d') and p.polpermissive
        and (v_authenticated_oid=any(p.polroles) or 0::oid=any(p.polroles))
        and not (p.polname=expected.policy_name and p.polcmd='d'
          and regexp_replace(lower(pg_get_expr(p.polqual,p.polrelid)),'[[:space:]]','','g')
              = '('||expected.owner_column||'=(selectauth.uid()asuid))')) then
      raise exception 'Unexpected broader permissive DELETE/ALL policy applies on %.',expected.table_name;
    end if;
  end loop;

  for t in select * from (values
   ('public.companionship_listings',true,false),
   ('public.companionship_connections',true,false),
   ('public.companionship_messages',true,false),
   ('public.community_posts',true,true),
   ('public.help_requests',true,true),
   ('public.help_request_actions',true,false),
   ('public.help_request_conversations',true,false),
   ('public.help_request_messages',true,false),
   ('alano_private.user_blocks',false,false),
   ('alano_private.user_safety_reports',false,false),
   ('alano_private.safety_moderators',false,false),
   ('alano_private.safety_report_notes',false,false),
   ('alano_private.safety_report_events',false,false)
  ) x(object_name,allow_select,allow_delete)
  loop
    v_oid:=to_regclass(t.object_name);
    if has_table_privilege('authenticated',v_oid,'SELECT') is distinct from t.allow_select
       or has_table_privilege('authenticated',v_oid,'INSERT')
       or has_table_privilege('authenticated',v_oid,'UPDATE')
       or has_table_privilege('authenticated',v_oid,'DELETE') is distinct from t.allow_delete
       or has_table_privilege('authenticated',v_oid,'TRUNCATE')
       or has_table_privilege('authenticated',v_oid,'REFERENCES')
       or has_table_privilege('authenticated',v_oid,'TRIGGER') then
      raise exception 'Authenticated table-level access differs from the narrow contract on %.',t.object_name;
    end if;
    for c in select a.attname from pg_attribute a
      where a.attrelid=v_oid and a.attnum>0 and not a.attisdropped
    loop
      if has_column_privilege('authenticated',v_oid,c.attname,'SELECT') is distinct from t.allow_select
         or has_column_privilege('authenticated',v_oid,c.attname,'REFERENCES') then
        raise exception 'Authenticated SELECT/REFERENCES column ACL is unexpected on %.%.',t.object_name,c.attname;
      end if;
      for expected in select * from (values
       ('public.companionship_listings','user_id','INSERT'),
       ('public.companionship_listings','display_name','INSERT'),('public.companionship_listings','role','INSERT'),
       ('public.companionship_listings','introduction','INSERT'),('public.companionship_listings','interests','INSERT'),
       ('public.companionship_listings','virtual_formats','INSERT'),('public.companionship_listings','is_active','INSERT'),
       ('public.community_posts','author_id','INSERT'),('public.community_posts','body','INSERT'),
       ('public.companionship_messages','connection_id','INSERT'),
       ('public.companionship_messages','sender_id','INSERT'),('public.companionship_messages','body','INSERT'),
       ('public.help_requests','user_id','INSERT'),('public.help_requests','title','INSERT'),
       ('public.help_requests','description','INSERT'),('public.help_requests','amount_requested','INSERT'),
       ('public.help_requests','currency','INSERT'),('public.help_requests','status','INSERT'),
       ('public.help_request_actions','user_id','INSERT'),('public.help_request_actions','request_id','INSERT'),
       ('public.help_request_actions','action','INSERT')
      ) allowed(table_name,column_name,privilege)
      loop
        if expected.table_name=t.object_name and expected.column_name=c.attname then
          if expected.privilege='INSERT' and has_column_privilege('authenticated',v_oid,c.attname,'INSERT') then v_allowed:=true; end if;
        end if;
      end loop;
      if has_column_privilege('authenticated',v_oid,c.attname,'INSERT') is distinct from coalesce(v_allowed,false) then
        raise exception 'Authenticated INSERT column ACL is unexpected on %.%.',t.object_name,c.attname;
      end if;
      v_allowed:=false;
      for expected in select * from (values
       ('public.companionship_listings','display_name','UPDATE'),('public.companionship_listings','role','UPDATE'),
       ('public.companionship_listings','introduction','UPDATE'),('public.companionship_listings','interests','UPDATE'),
       ('public.companionship_listings','virtual_formats','UPDATE'),('public.companionship_listings','is_active','UPDATE'),
       ('public.community_posts','body','UPDATE'),
       ('public.help_requests','title','UPDATE'),('public.help_requests','description','UPDATE'),
       ('public.help_requests','amount_requested','UPDATE'),('public.help_requests','status','UPDATE'),
       ('public.help_request_actions','action','UPDATE')
      ) allowed(table_name,column_name,privilege)
      loop
        if expected.table_name=t.object_name and expected.column_name=c.attname then v_allowed:=true; end if;
      end loop;
      if has_column_privilege('authenticated',v_oid,c.attname,'UPDATE') is distinct from v_allowed then
        raise exception 'Authenticated UPDATE column ACL is unexpected on %.%.',t.object_name,c.attname;
      end if;
      v_allowed:=false;
    end loop;
  end loop;
end;
$authenticated_acl_gate$;
