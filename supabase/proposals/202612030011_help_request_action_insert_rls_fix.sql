-- REVIEW ONLY. Corrective proposal for the authenticated helper-offer row-lock
-- failure observed in the isolated Compose database. NOT APPLIED.
-- Do not run until separately approved. This is not a replacement for, or a
-- reason to rerun, the original nine-file migration manifest.
--
-- Cause: an invoker-rights trigger SELECT ... FOR SHARE is subject to the
-- requester's owner-only UPDATE RLS policy. A helper can SELECT an open request
-- but cannot see it through this row-locking query. The trigger then raises its
-- generic unavailable error. Column UPDATE grants do not bypass RLS.
--
-- This replaces two trigger-function bodies without changing trigger wiring,
-- table grants, policies, or data. The help-action INSERT guard runs its
-- request row lock as postgres while preserving actor, owner, open-status,
-- action allow-list, and block checks. The earlier alano_private block guard
-- now validates INSERT actor/action before its privileged request lookup and
-- pair lock; its UPDATE path and block concurrency lock are preserved. There
-- is no dynamic SQL and neither function returns result data to callers.

begin;

do $preflight$
declare
  v_proc record;
  v_expected_source text;
  v_block_expected_source text;
  v_users_blocked_expected_source text;
  v_policy text;
  v_update_using text;
  v_update_check text;
  v_block_helper record;
  v_block_guard record;
  v_pair_lock record;
  v_users_blocked record;
  v_user_blocks record;
  v_authenticated_oid oid;
  v_anon_oid oid;
  v_service_role_oid oid;
  v_relation oid;
  v_role_name text;
  v_privilege text;
  v_expected_privilege boolean;
  v_column record;
  v_block_guard_expected_source text;
  v_pair_lock_expected_source text;
begin
  if to_regprocedure('public.guard_help_request_action_insert()') is null
     or to_regclass('public.help_requests') is null
     or to_regclass('public.help_request_actions') is null then
    raise exception 'Expected help-request trigger objects are missing.';
  end if;

  if not exists (
    select 1 from pg_trigger t
     where t.tgrelid='public.help_request_actions'::regclass
       and t.tgname='help_request_actions_guard_insert'
       and t.tgfoid='public.guard_help_request_action_insert()'::regprocedure
       and t.tgenabled in ('O','A')
       and not t.tgisinternal
  ) then
    raise exception 'The expected enabled help-action INSERT trigger is missing or changed.';
  end if;

  -- The block guard is another BEFORE trigger on the same table. Pin its
  -- trigger events and definition because it runs before or after this guard
  -- according to trigger-name order, and it participates in pair-lock
  -- serialization with block_alano_user().
  if not exists (
    select 1 from pg_trigger t
     where t.tgrelid='public.help_request_actions'::regclass
       and t.tgname='alano_guard_help_action_block'
       and t.tgfoid='alano_private.guard_help_action_block()'::regprocedure
       and t.tgtype=23
       and t.tgenabled in ('O','A')
       and not t.tgisinternal
       and (
         select array_agg(a.attname::text order by a.attname::text)
           from unnest(t.tgattr::smallint[]) as attr(attnum)
           join pg_attribute a on a.attrelid=t.tgrelid and a.attnum=attr.attnum
       )=array['action','request_id','user_id']::text[]
  ) then
    raise exception 'The enabled help-action block INSERT/UPDATE trigger is missing or changed.';
  end if;
  if exists (
    select 1 from pg_trigger t
     where t.tgrelid='public.help_request_actions'::regclass
       and (t.tgtype & 6)=6 -- enabled BEFORE ROW/STATEMENT INSERT trigger
       and t.tgenabled in ('O','A') and not t.tgisinternal
       and t.tgname not in ('alano_guard_help_action_block','help_request_actions_guard_insert')
  ) then
    raise exception 'An unexpected enabled BEFORE INSERT trigger is present on help_request_actions.';
  end if;

  if not exists(select 1 from pg_class where oid='public.help_requests'::regclass and relrowsecurity)
     or not exists(select 1 from pg_class where oid='public.help_request_actions'::regclass and relrowsecurity) then
    raise exception 'RLS must remain enabled on help requests and actions.';
  end if;
  if exists (
    select 1 from pg_class c
     where c.oid in ('public.help_requests'::regclass,'public.help_request_actions'::regclass)
       and (c.relowner<>'postgres'::regrole or c.relforcerowsecurity)
  ) then
    raise exception 'Help-request table ownership or forced-RLS mode differs from the reviewed trigger assumptions.';
  end if;

  select oid into v_authenticated_oid from pg_roles where rolname='authenticated';
  select oid into v_anon_oid from pg_roles where rolname='anon';
  select oid into v_service_role_oid from pg_roles where rolname='service_role';
  if v_authenticated_oid is null then
    raise exception 'A required API role is missing.';
  end if;
  if v_anon_oid is null or v_service_role_oid is null then
    raise exception 'A required API role is missing.';
  end if;

  -- Match the intended effective authenticated grants exactly. The
  -- has_*_privilege checks include PUBLIC and inherited role memberships.
  foreach v_relation in array array[
    'public.help_requests'::regclass::oid,
    'public.help_request_actions'::regclass::oid
  ] loop
    foreach v_privilege in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
      v_expected_privilege :=
        (v_relation='public.help_requests'::regclass::oid and v_privilege in ('SELECT','DELETE'))
        or (v_relation='public.help_request_actions'::regclass::oid and v_privilege='SELECT');
      if has_table_privilege('authenticated',v_relation,v_privilege) is distinct from v_expected_privilege then
        raise exception 'Effective authenticated table privileges differ from the reviewed least-privilege contract.';
      end if;
    end loop;
    for v_column in
      select a.attname from pg_attribute a
       where a.attrelid=v_relation and a.attnum>0 and not a.attisdropped
    loop
      -- SELECT is a table-level authenticated grant in the reviewed base
      -- schema, so every live column must report effective column SELECT.
      foreach v_privilege in array array['SELECT','INSERT','UPDATE','REFERENCES'] loop
        v_expected_privilege := case
          when v_privilege='SELECT' then true
          when v_relation='public.help_requests'::regclass::oid and v_privilege='INSERT'
            then v_column.attname in ('user_id','title','description','amount_requested','currency','status')
          when v_relation='public.help_requests'::regclass::oid and v_privilege='UPDATE'
            then v_column.attname in ('title','description','amount_requested','status')
          when v_relation='public.help_request_actions'::regclass::oid and v_privilege='INSERT'
            then v_column.attname in ('user_id','request_id','action')
          when v_relation='public.help_request_actions'::regclass::oid and v_privilege='UPDATE'
            then v_column.attname='action'
          else false
        end;
        if has_column_privilege('authenticated',v_relation,v_column.attname,v_privilege) is distinct from v_expected_privilege then
          raise exception 'Effective authenticated column privileges differ from the reviewed least-privilege contract.';
        end if;
      end loop;
    end loop;
  end loop;

  -- The two application tables must not be accessible to anon or
  -- service_role, whether grants are direct, inherited through memberships,
  -- or inherited from PUBLIC. Check table and every column privilege. Also
  -- inspect PUBLIC's explicit ACL entries because PUBLIC is not a normal role
  -- name accepted by has_*_privilege().
  foreach v_relation in array array[
    'public.help_requests'::regclass::oid,
    'public.help_request_actions'::regclass::oid,
    'alano_private.user_blocks'::regclass::oid
  ] loop
    if v_relation='alano_private.user_blocks'::regclass::oid then
      foreach v_role_name in array array['anon','authenticated','service_role'] loop
        foreach v_privilege in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
          if has_table_privilege(v_role_name::name,v_relation,v_privilege) then
            raise exception 'Unexpected effective table privilege on the private block table.';
          end if;
        end loop;
        for v_column in
          select a.attname from pg_attribute a
           where a.attrelid=v_relation and a.attnum>0 and not a.attisdropped
        loop
          foreach v_privilege in array array['SELECT','INSERT','UPDATE','REFERENCES'] loop
            if has_column_privilege(v_role_name::name,v_relation,v_column.attname,v_privilege) then
              raise exception 'Unexpected effective column privilege on the private block table.';
            end if;
          end loop;
        end loop;
      end loop;
    else
      foreach v_role_name in array array['anon','service_role'] loop
      foreach v_privilege in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
        if has_table_privilege(v_role_name::name,v_relation,v_privilege) then
          raise exception 'Unexpected effective table privilege for an API role on a help-request table.';
        end if;
      end loop;
      for v_column in
        select a.attname from pg_attribute a
         where a.attrelid=v_relation and a.attnum>0 and not a.attisdropped
      loop
        foreach v_privilege in array array['SELECT','INSERT','UPDATE','REFERENCES'] loop
          if has_column_privilege(v_role_name::name,v_relation,v_column.attname,v_privilege) then
            raise exception 'Unexpected effective column privilege for an API role on a help-request table.';
          end if;
        end loop;
      end loop;
    end loop;
    end if;
  end loop;

  if exists (
    select 1
      from pg_class c
      cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) acl
     where c.oid in ('public.help_requests'::regclass,'public.help_request_actions'::regclass,'alano_private.user_blocks'::regclass)
       and acl.grantee=0::oid
  ) or exists (
    select 1
      from pg_attribute a
      cross join lateral aclexplode(a.attacl) acl
     where a.attrelid in ('public.help_requests'::regclass,'public.help_request_actions'::regclass,'alano_private.user_blocks'::regclass)
       and a.attnum>0 and not a.attisdropped and a.attacl is not null
       and acl.grantee=0::oid
  ) then
    raise exception 'Unexpected PUBLIC table or column privileges exist on a help-request table.';
  end if;

  -- Default ACLs do not change an existing object's ACL during CREATE OR
  -- REPLACE. Inspect the effective postgres defaults for alano_private anyway:
  -- reject any API-role grants and all PUBLIC grants for tables or functions.
  -- In particular, PostgreSQL's default PUBLIC EXECUTE is not accepted for
  -- future private-schema functions. The proposal makes no new private object
  -- and does not alter any default ACL.
  if exists (
    with kinds(objtype) as (values ('r'::"char"),('f'::"char")),
    global_acl as (
      select k.objtype,
             coalesce(d.defaclacl,acldefault(k.objtype,'postgres'::regrole)) as acl
        from kinds k
        left join pg_default_acl d on d.defaclrole='postgres'::regrole
         and d.defaclnamespace=0::oid and d.defaclobjtype=k.objtype
    ),
    effective_acl as (
      select g.objtype,g.acl from global_acl g
      union all
      select d.defaclobjtype,d.defaclacl from pg_default_acl d
       where d.defaclrole='postgres'::regrole
         and d.defaclnamespace='alano_private'::regnamespace::oid
         and d.defaclobjtype in ('r','f')
    )
    select 1 from effective_acl e
      cross join lateral aclexplode(e.acl) acl
     where case
       when acl.grantee=0::oid then true
       else pg_has_role(v_anon_oid,acl.grantee,'MEMBER')
         or pg_has_role(v_authenticated_oid,acl.grantee,'MEMBER')
         or pg_has_role(v_service_role_oid,acl.grantee,'MEMBER')
     end
  ) then
    raise exception 'Unexpected postgres default privileges could expose private-schema tables or functions.';
  end if;

  if not has_schema_privilege('authenticated','alano_private','USAGE')
     or has_schema_privilege('authenticated','alano_private','CREATE')
     or has_schema_privilege('anon','alano_private','USAGE')
     or has_schema_privilege('anon','alano_private','CREATE')
     or has_schema_privilege('service_role','alano_private','USAGE')
     or has_schema_privilege('service_role','alano_private','CREATE') then
    raise exception 'Effective private-schema privileges differ from the reviewed policy-helper contract.';
  end if;
  if not exists(
    select 1 from pg_namespace n
     where n.nspname='alano_private' and n.nspowner='postgres'::regrole
  ) then
    raise exception 'The private schema must remain owned by postgres.';
  end if;

  select c.relowner::regrole as owner,c.relrowsecurity,c.relforcerowsecurity
    into v_user_blocks
    from pg_class c where c.oid=to_regclass('alano_private.user_blocks');
  if not found or v_user_blocks.owner::text<>'postgres'
     or not v_user_blocks.relrowsecurity or v_user_blocks.relforcerowsecurity then
    raise exception 'The private block table owner or RLS mode differs from the reviewed contract.';
  end if;
  if exists(select 1 from pg_policy p where p.polrelid='alano_private.user_blocks'::regclass) then
    raise exception 'The private block table must retain default-deny RLS without client policies.';
  end if;

  if exists (
    select 1 from pg_policy p
     where p.polrelid='public.help_requests'::regclass and p.polcmd in ('w','*')
       and p.polpermissive and p.polname<>'help_requests_update_own'
       and (0=any(p.polroles) or exists (
         select 1 from unnest(p.polroles) as granted_role(role_oid)
          where granted_role.role_oid<>0 and pg_has_role('authenticated',granted_role.role_oid,'MEMBER')
       ))
  ) or exists (
    select 1 from pg_policy p
     where p.polrelid='public.help_request_actions'::regclass and p.polcmd in ('a','*')
       and p.polpermissive and p.polname<>'help_request_actions_insert_own_open_request'
       and (0=any(p.polroles) or exists (
         select 1 from unnest(p.polroles) as granted_role(role_oid)
          where granted_role.role_oid<>0 and pg_has_role('authenticated',granted_role.role_oid,'MEMBER')
       ))
  ) or exists (
    select 1 from pg_policy p
     where p.polrelid='public.help_request_actions'::regclass and p.polcmd in ('w','*')
       and p.polpermissive and p.polname<>'help_request_actions_update_own'
       and (0=any(p.polroles) or exists (
         select 1 from unnest(p.polroles) as granted_role(role_oid)
          where granted_role.role_oid<>0 and pg_has_role('authenticated',granted_role.role_oid,'MEMBER')
       ))
  ) then
    raise exception 'An unexpected permissive request UPDATE, help-action INSERT, or action UPDATE policy applies to authenticated users.';
  end if;

  -- Pin the complete SELECT policy set. In particular, an extra permissive
  -- policy could expose helper action rows to unrelated authenticated users.
  if exists (
    select 1 from pg_policy p
     where p.polrelid='public.help_request_actions'::regclass
       and p.polcmd in ('r','*')
       and (0=any(p.polroles) or exists (
         select 1 from unnest(p.polroles) as granted_role(role_oid)
          where granted_role.role_oid<>0 and pg_has_role('authenticated',granted_role.role_oid,'MEMBER')
       ))
       and p.polname not in (
         'help_request_actions_select_own',
         'help_request_actions_request_owner_pending_offers',
         'alano_blocked_help_action_visibility'
       )
  ) then
    raise exception 'An unexpected authenticated help-action SELECT policy is present.';
  end if;

  select regexp_replace(lower(pg_get_expr(p.polqual,p.polrelid)),'[[:space:]()]','','g')
    into v_policy
    from pg_policy p
   where p.polrelid='public.help_request_actions'::regclass
     and p.polname='help_request_actions_select_own' and p.polcmd='r'
     and p.polroles=array[v_authenticated_oid]::oid[] and p.polpermissive;
  v_policy:=replace(replace(v_policy,'select',''),'asuid','');
  if not found or v_policy is distinct from 'user_id=auth.uid' then
    raise exception 'The helper-own action SELECT policy is missing or broader than expected.';
  end if;

  select regexp_replace(lower(pg_get_expr(p.polqual,p.polrelid)),'[[:space:]()]','','g')
    into v_policy
    from pg_policy p
   where p.polrelid='public.help_request_actions'::regclass
     and p.polname='help_request_actions_request_owner_pending_offers' and p.polcmd='r'
     and p.polroles=array[v_authenticated_oid]::oid[] and p.polpermissive;
  v_policy:=replace(replace(replace(replace(v_policy,'select',''),'asuid',''),'::text',''),'help_request_actions.','');
  if not found or v_policy is distinct from 'action=''offered''andrequester_responseisnullandexists1frompublic.help_requestsrequestwhererequest.id=request_idandrequest.user_id=auth.uidandrequest.status=''open''' then
    raise exception 'The requester pending-offer SELECT policy is missing or broader than expected.';
  end if;

  select regexp_replace(lower(pg_get_expr(p.polqual,p.polrelid)),'[[:space:]()]','','g')
    into v_policy
    from pg_policy p
   where p.polrelid='public.help_request_actions'::regclass
     and p.polname='alano_blocked_help_action_visibility' and p.polcmd='r'
     and p.polroles=array[v_authenticated_oid]::oid[] and not p.polpermissive;
  v_policy:=replace(replace(v_policy,'select',''),'asuid','');
  if not found or v_policy is distinct from 'notalano_private.current_user_blockeduser_idandnotalano_private.current_user_blocks_help_requestrequest_id' then
    raise exception 'The restrictive blocked-action SELECT policy is missing or changed.';
  end if;

  select regexp_replace(lower(pg_get_expr(p.polqual,p.polrelid)),'[[:space:]()]','','g'),
         regexp_replace(lower(pg_get_expr(p.polwithcheck,p.polrelid)),'[[:space:]()]','','g')
    into v_update_using,v_update_check
    from pg_policy p
   where p.polrelid='public.help_requests'::regclass
     and p.polname='help_requests_update_own' and p.polcmd='w'
     and p.polroles=array[v_authenticated_oid]::oid[] and p.polpermissive;
  v_update_using:=replace(replace(v_update_using,'select',''),'asuid','');
  v_update_check:=replace(replace(v_update_check,'select',''),'asuid','');
  if not found or v_update_using is distinct from 'user_id=auth.uid'
     or v_update_check is distinct from 'user_id=auth.uid' then
    raise exception 'The complete help_requests owner UPDATE USING/WITH CHECK policy differs from the reviewed contract.';
  end if;

  select regexp_replace(lower(pg_get_expr(p.polwithcheck,p.polrelid)),'[[:space:]()]','','g')
    into v_policy
    from pg_policy p
   where p.polrelid='public.help_request_actions'::regclass
     and p.polname='help_request_actions_insert_own_open_request' and p.polcmd='a'
     and p.polroles=array[v_authenticated_oid]::oid[] and p.polpermissive;
  v_policy:=replace(replace(replace(replace(v_policy,'select',''),'asuid',''),'::text',''),'help_request_actions.','');
  if not found or v_policy not in (
    'user_id=auth.uidandaction=anyarray[''offered'',''passed'']andexists1frompublic.help_requestsrwhere r.id=request_idandr.status=''open''andr.user_id<>auth.uid',
    'user_id=auth.uidandactionin''offered'',''passed''andexists1frompublic.help_requestsrwhere r.id=request_idandr.status=''open''andr.user_id<>auth.uid'
  ) then
    raise exception 'The complete helper-own, allowed-action, open-request, other-owner INSERT policy differs from the reviewed contract.';
  end if;

  select regexp_replace(lower(pg_get_expr(p.polqual,p.polrelid)),'[[:space:]()]','','g'),
         regexp_replace(lower(pg_get_expr(p.polwithcheck,p.polrelid)),'[[:space:]()]','','g')
    into v_update_using,v_update_check
    from pg_policy p
   where p.polrelid='public.help_request_actions'::regclass
     and p.polname='help_request_actions_update_own' and p.polcmd='w'
     and p.polroles=array[v_authenticated_oid]::oid[] and p.polpermissive;
  v_update_using:=replace(replace(v_update_using,'select',''),'asuid','');
  v_update_check:=replace(replace(v_update_check,'select',''),'asuid','');
  if not found or v_update_using is distinct from 'user_id=auth.uid'
     or v_update_check is distinct from 'user_id=auth.uid' then
    raise exception 'The complete help-action owner UPDATE USING/WITH CHECK policy differs from the reviewed contract.';
  end if;

  select regexp_replace(lower(pg_get_expr(p.polwithcheck,p.polrelid)),'[[:space:]()]','','g')
    into v_policy
    from pg_policy p
   where p.polrelid='public.help_request_actions'::regclass
     and p.polname='alano_blocked_help_action_insert' and p.polcmd='a'
     and p.polroles=array[v_authenticated_oid]::oid[] and not p.polpermissive;
  v_policy:=replace(replace(replace(v_policy,'select',''),'asuid',''),'help_request_actions.','');
  if not found or v_policy is distinct from 'user_id=auth.uidandnotalano_private.current_user_blocks_help_requestrequest_id' then
    raise exception 'The complete restrictive block-aware help-action INSERT policy differs from the reviewed contract.';
  end if;

  select p.prosecdef,p.proowner::regrole as owner,p.proconfig,p.prosrc,
         p.provolatile,l.lanname as language,p.prorettype::regtype as return_type
    into v_block_helper
    from pg_proc p join pg_language l on l.oid=p.prolang
   where p.oid=to_regprocedure('alano_private.current_user_blocks_help_request(uuid)');
  v_block_expected_source:=$expected_block_source$ select auth.uid() is not null and exists(
  select 1 from public.help_requests r
  where r.id=p_request_id and alano_private.users_blocked(auth.uid(),r.user_id)
) $expected_block_source$;
  if not found or not v_block_helper.prosecdef or v_block_helper.owner::text<>'postgres'
     or v_block_helper.language<>'sql' or v_block_helper.provolatile<>'s'
     or v_block_helper.return_type::text<>'boolean'
     or coalesce(v_block_helper.proconfig,'{}') is distinct from array['search_path=pg_catalog']
     or v_block_helper.prosrc is distinct from v_block_expected_source
     or not has_function_privilege('authenticated','alano_private.current_user_blocks_help_request(uuid)','EXECUTE')
     or has_function_privilege('anon','alano_private.current_user_blocks_help_request(uuid)','EXECUTE')
     or has_function_privilege('service_role','alano_private.current_user_blocks_help_request(uuid)','EXECUTE') then
    raise exception 'The block-check helper definition, owner, path, or effective EXECUTE grants differ from the reviewed contract.';
  end if;

  select p.prosecdef,p.proowner::regrole as owner,p.proconfig,p.prosrc,
         p.provolatile,l.lanname as language,p.prorettype::regtype as return_type
    into v_users_blocked
    from pg_proc p join pg_language l on l.oid=p.prolang
   where p.oid=to_regprocedure('alano_private.users_blocked(uuid,uuid)');
  v_users_blocked_expected_source:=$expected_users_blocked_source$ select p_a is not null and p_b is not null and exists(
  select 1 from alano_private.user_blocks b where (b.blocker_id=p_a and b.blocked_id=p_b) or (b.blocker_id=p_b and b.blocked_id=p_a)
) $expected_users_blocked_source$;
  if not found or not v_users_blocked.prosecdef or v_users_blocked.owner::text<>'postgres'
     or v_users_blocked.language<>'sql' or v_users_blocked.provolatile<>'s'
     or v_users_blocked.return_type::text<>'boolean'
     or coalesce(v_users_blocked.proconfig,'{}') is distinct from array['search_path=pg_catalog']
     or v_users_blocked.prosrc is distinct from v_users_blocked_expected_source
     or has_function_privilege('anon','alano_private.users_blocked(uuid,uuid)','EXECUTE')
     or has_function_privilege('authenticated','alano_private.users_blocked(uuid,uuid)','EXECUTE')
     or has_function_privilege('service_role','alano_private.users_blocked(uuid,uuid)','EXECUTE') then
    raise exception 'The nested users_blocked definition, owner, path, security mode, or effective EXECUTE grants differ from the reviewed contract.';
  end if;

  select p.prosecdef,p.proowner::regrole as owner,p.proconfig,p.prosrc,p.provolatile,
         l.lanname as language,p.prorettype::regtype as return_type
    into v_proc
    from pg_proc p join pg_language l on l.oid=p.prolang
   where p.oid='public.guard_help_request_action_insert()'::regprocedure;
  if v_proc.prosecdef
     or v_proc.owner::text<>'postgres'
     or v_proc.language<>'plpgsql'
     or v_proc.return_type::text<>'trigger'
     or coalesce(v_proc.proconfig,'{}') is distinct from array['search_path=pg_catalog'] then
    raise exception 'The existing trigger function has unexpected language, return type, owner, security mode, or search_path.';
  end if;
  v_expected_source:=$expected_source$
declare v_owner uuid; v_status text;
begin
 select r.user_id,r.status into v_owner,v_status from public.help_requests r
  where r.id=new.request_id for share;
 if not found or v_owner=new.user_id or v_status<>'open'
    or new.action not in('offered','passed') then
  raise exception 'This request cannot receive that action.' using errcode='42501';
 end if;
 if new.user_id is distinct from (select auth.uid()) then
  raise exception 'An action must belong to the signed-in helper.' using errcode='42501';
 end if;
 return new;
end $expected_source$;
  if v_proc.prosrc is distinct from v_expected_source then
    raise exception 'The existing trigger source differs from the audited authorization checks.';
  end if;

  if has_function_privilege('anon','public.guard_help_request_action_insert()','EXECUTE')
     or has_function_privilege('authenticated','public.guard_help_request_action_insert()','EXECUTE')
     or has_function_privilege('service_role','public.guard_help_request_action_insert()','EXECUTE') then
    raise exception 'An API role has unexpected direct EXECUTE privilege on the trigger function.';
  end if;

  select p.prosecdef,p.proowner::regrole as owner,p.proconfig,p.prosrc,
         p.provolatile,l.lanname as language,p.prorettype::regtype as return_type
    into v_block_guard
    from pg_proc p join pg_language l on l.oid=p.prolang
   where p.oid=to_regprocedure('alano_private.guard_help_action_block()');
  v_block_guard_expected_source:=$expected_block_guard_source$
declare v_owner uuid;
begin
 select user_id into v_owner from public.help_requests where id=new.request_id;
 if v_owner is not null then perform alano_private.lock_user_pair(v_owner,new.user_id); end if;
 if new.action='offered' and ((select auth.uid()) is null or new.user_id<>(select auth.uid()) or v_owner is null or alano_private.users_blocked(v_owner,new.user_id)) then raise exception 'Help request unavailable' using errcode='42501'; end if;
 return new;
end $expected_block_guard_source$;
  if not found or not v_block_guard.prosecdef or v_block_guard.owner::text<>'postgres'
     or v_block_guard.language<>'plpgsql' or v_block_guard.provolatile<>'v'
     or v_block_guard.return_type::text<>'trigger'
     or coalesce(v_block_guard.proconfig,'{}') is distinct from array['search_path=pg_catalog']
     or v_block_guard.prosrc is distinct from v_block_guard_expected_source
     or has_function_privilege('anon','alano_private.guard_help_action_block()','EXECUTE')
     or has_function_privilege('authenticated','alano_private.guard_help_action_block()','EXECUTE')
     or has_function_privilege('service_role','alano_private.guard_help_action_block()','EXECUTE') then
    raise exception 'The existing help-action block guard definition, owner, path, security mode, or grants differ from the reviewed contract.';
  end if;

  select p.prosecdef,p.proowner::regrole as owner,p.proconfig,p.prosrc,
         p.provolatile,l.lanname as language,p.prorettype::regtype as return_type
    into v_pair_lock
    from pg_proc p join pg_language l on l.oid=p.prolang
   where p.oid=to_regprocedure('alano_private.lock_user_pair(uuid,uuid)');
  v_pair_lock_expected_source:=$expected_pair_lock_source$
begin
 if p_a is null or p_b is null or p_a=p_b then
  raise exception 'Invalid user pair.' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(least(p_a::text,p_b::text)||':'||greatest(p_a::text,p_b::text),0));
end $expected_pair_lock_source$;
  if not found or not v_pair_lock.prosecdef or v_pair_lock.owner::text<>'postgres'
     or v_pair_lock.language<>'plpgsql' or v_pair_lock.provolatile<>'v'
     or v_pair_lock.return_type::text<>'void'
     or coalesce(v_pair_lock.proconfig,'{}') is distinct from array['search_path=pg_catalog']
     or v_pair_lock.prosrc is distinct from v_pair_lock_expected_source
     or has_function_privilege('anon','alano_private.lock_user_pair(uuid,uuid)','EXECUTE')
     or has_function_privilege('authenticated','alano_private.lock_user_pair(uuid,uuid)','EXECUTE')
     or has_function_privilege('service_role','alano_private.lock_user_pair(uuid,uuid)','EXECUTE') then
    raise exception 'The pair-lock helper definition, owner, path, security mode, or grants differ from the reviewed contract.';
  end if;
end;
$preflight$;

create or replace function public.guard_help_request_action_insert() returns trigger
language plpgsql
security definer
set search_path=pg_catalog
as $function$
declare v_actor uuid := (select auth.uid()); v_owner uuid; v_status text;
begin
 -- Reject unauthenticated and cross-account input before taking a privileged
 -- row lock, preventing invalid inserts from locking an arbitrary request.
 if v_actor is null or new.user_id is distinct from v_actor then
  raise exception 'An action must belong to the signed-in helper.' using errcode='42501';
 end if;
 if new.action is null or new.action not in('offered','passed') then
  raise exception 'This request cannot receive that action.' using errcode='42501';
 end if;

 select r.user_id,r.status into v_owner,v_status
   from public.help_requests r
  where r.id=new.request_id
  for share;

 if not found or v_owner=v_actor or v_status<>'open' then
  raise exception 'This request cannot receive that action.' using errcode='42501';
 end if;

 -- SECURITY DEFINER bypasses help_requests RLS for the row lock. Preserve the
 -- restrictive block invariant explicitly as well as through the INSERT RLS
 -- policies and the separately installed block guard trigger.
 if alano_private.current_user_blocks_help_request(new.request_id) then
  raise exception 'This request cannot receive that action.' using errcode='42501';
 end if;

 return new;
end
$function$;

alter function public.guard_help_request_action_insert() owner to postgres;
revoke all privileges on function public.guard_help_request_action_insert()
  from public,anon,authenticated,service_role;

-- The separately-installed block trigger is ordered before the request guard
-- by name. Validate all INSERT identity/action inputs there too, before its
-- privileged request lookup and pair advisory lock. Its existing UPDATE
-- behavior remains unchanged so block_alano_user() can permanently withdraw
-- another user's pending offer while holding the same pair lock.
create or replace function alano_private.guard_help_action_block() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare v_owner uuid; v_actor uuid := (select auth.uid());
begin
 if tg_op='INSERT' then
  if v_actor is null or new.user_id is distinct from v_actor then
   raise exception 'Help request unavailable' using errcode='42501';
  end if;
  if new.action is null or new.action not in('offered','passed') then
   raise exception 'Help request unavailable' using errcode='42501';
  end if;
 end if;
 select user_id into v_owner from public.help_requests where id=new.request_id;
 if v_owner is not null then perform alano_private.lock_user_pair(v_owner,new.user_id); end if;
 if new.action='offered' and (v_actor is null or new.user_id is distinct from v_actor or v_owner is null or alano_private.users_blocked(v_owner,new.user_id)) then
  raise exception 'Help request unavailable' using errcode='42501';
 end if;
 return new;
end $$;
alter function alano_private.guard_help_action_block() owner to postgres;
revoke all privileges on function alano_private.guard_help_action_block()
  from public,anon,authenticated,service_role;

do $postflight$
declare v_proc record; v_expected_source text; v_block_guard record; v_expected_block_guard text;
begin
  select p.prosecdef,p.proowner::regrole as owner,p.proconfig,p.prosrc,
         l.lanname as language,p.prorettype::regtype as return_type
    into v_proc from pg_proc p join pg_language l on l.oid=p.prolang
   where p.oid='public.guard_help_request_action_insert()'::regprocedure;
  v_expected_source:=$expected_source$
declare v_actor uuid := (select auth.uid()); v_owner uuid; v_status text;
begin
 -- Reject unauthenticated and cross-account input before taking a privileged
 -- row lock, preventing invalid inserts from locking an arbitrary request.
 if v_actor is null or new.user_id is distinct from v_actor then
  raise exception 'An action must belong to the signed-in helper.' using errcode='42501';
 end if;
 if new.action is null or new.action not in('offered','passed') then
  raise exception 'This request cannot receive that action.' using errcode='42501';
 end if;

 select r.user_id,r.status into v_owner,v_status
   from public.help_requests r
  where r.id=new.request_id
  for share;

 if not found or v_owner=v_actor or v_status<>'open' then
  raise exception 'This request cannot receive that action.' using errcode='42501';
 end if;

 -- SECURITY DEFINER bypasses help_requests RLS for the row lock. Preserve the
 -- restrictive block invariant explicitly as well as through the INSERT RLS
 -- policies and the separately installed block guard trigger.
 if alano_private.current_user_blocks_help_request(new.request_id) then
  raise exception 'This request cannot receive that action.' using errcode='42501';
 end if;

 return new;
end
$expected_source$;
  if not v_proc.prosecdef or v_proc.owner::text<>'postgres'
     or v_proc.language<>'plpgsql' or v_proc.return_type::text<>'trigger'
     or coalesce(v_proc.proconfig,'{}') is distinct from array['search_path=pg_catalog']
     or v_proc.prosrc is distinct from v_expected_source
     or has_function_privilege('anon','public.guard_help_request_action_insert()','EXECUTE')
     or has_function_privilege('authenticated','public.guard_help_request_action_insert()','EXECUTE')
     or has_function_privilege('service_role','public.guard_help_request_action_insert()','EXECUTE')
     or not exists (
       select 1 from pg_trigger t
        where t.tgrelid='public.help_request_actions'::regclass
          and t.tgname='help_request_actions_guard_insert'
          and t.tgfoid='public.guard_help_request_action_insert()'::regprocedure
          and t.tgenabled in ('O','A') and not t.tgisinternal
     ) then
    raise exception 'Postflight failed: trigger function ownership, path, ACL, or wiring is unsafe.';
  end if;

  select p.prosecdef,p.proowner::regrole as owner,p.proconfig,p.prosrc,p.provolatile,
         l.lanname as language,p.prorettype::regtype as return_type
    into v_block_guard from pg_proc p join pg_language l on l.oid=p.prolang
   where p.oid=to_regprocedure('alano_private.guard_help_action_block()');
  v_expected_block_guard:=$expected_block_guard$
declare v_owner uuid; v_actor uuid := (select auth.uid());
begin
 if tg_op='INSERT' then
  if v_actor is null or new.user_id is distinct from v_actor then
   raise exception 'Help request unavailable' using errcode='42501';
  end if;
  if new.action is null or new.action not in('offered','passed') then
   raise exception 'Help request unavailable' using errcode='42501';
  end if;
 end if;
 select user_id into v_owner from public.help_requests where id=new.request_id;
 if v_owner is not null then perform alano_private.lock_user_pair(v_owner,new.user_id); end if;
 if new.action='offered' and (v_actor is null or new.user_id is distinct from v_actor or v_owner is null or alano_private.users_blocked(v_owner,new.user_id)) then
  raise exception 'Help request unavailable' using errcode='42501';
 end if;
 return new;
end $expected_block_guard$;
  if not found or not v_block_guard.prosecdef or v_block_guard.owner::text<>'postgres'
     or v_block_guard.language<>'plpgsql' or v_block_guard.provolatile<>'v'
     or v_block_guard.return_type::text<>'trigger'
     or coalesce(v_block_guard.proconfig,'{}') is distinct from array['search_path=pg_catalog']
     or v_block_guard.prosrc is distinct from v_expected_block_guard
     or has_function_privilege('anon','alano_private.guard_help_action_block()','EXECUTE')
     or has_function_privilege('authenticated','alano_private.guard_help_action_block()','EXECUTE')
     or has_function_privilege('service_role','alano_private.guard_help_action_block()','EXECUTE')
     or not exists (
       select 1 from pg_trigger t
        where t.tgrelid='public.help_request_actions'::regclass
          and t.tgname='alano_guard_help_action_block'
          and t.tgfoid='alano_private.guard_help_action_block()'::regprocedure
          and t.tgtype=23 and t.tgenabled in ('O','A') and not t.tgisinternal
          and (
            select array_agg(a.attname::text order by a.attname::text)
              from unnest(t.tgattr::smallint[]) as attr(attnum)
              join pg_attribute a on a.attrelid=t.tgrelid and a.attnum=attr.attnum
          )=array['action','request_id','user_id']::text[]
     ) then
    raise exception 'Postflight failed: help-action block guard ownership, path, grants, or wiring is unsafe.';
  end if;
  if exists (
    select 1 from pg_trigger t
     where t.tgrelid='public.help_request_actions'::regclass
       and (t.tgtype & 6)=6
       and t.tgenabled in ('O','A') and not t.tgisinternal
       and t.tgname not in ('alano_guard_help_action_block','help_request_actions_guard_insert')
  ) then
    raise exception 'Postflight failed: unexpected enabled BEFORE INSERT trigger is present.';
  end if;
end;
$postflight$;

commit;

-- Runtime regression matrix to run only after this correction is separately
-- approved and applied to the disposable database, using distinct Auth users:
-- 1. Other user's open request + helper identity => INSERT offered succeeds once.
-- 2. Caller submits a different user_id => denied; no action row is created.
-- 3. Own request, closed request, and nonexistent request => denied; no row.
-- 4. Blocked owner/helper pair => denied; no row.
-- 5. Request owner attempts to create their own helper action => denied.
-- Record HTTP/SQLSTATE and read-only row counts; do not seed production data.
