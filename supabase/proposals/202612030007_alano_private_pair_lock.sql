-- REVIEW ONLY. Private concurrency primitive required by help offers and
-- safety blocking; NOT applied. This creates only the private schema and lock
-- helper. The later safety migration adds predicates, data and triggers.
begin;
do $preflight$
begin
 if to_regnamespace('alano_private') is not null then
  raise exception 'alano_private already exists; inspect and reconcile before proceeding.';
 end if;
end
;
$preflight$;

create schema alano_private;
alter schema alano_private owner to postgres;
revoke all on schema alano_private from public,anon,authenticated,service_role;

create function alano_private.lock_user_pair(p_a uuid,p_b uuid) returns void
language plpgsql security definer set search_path=pg_catalog as $function$
begin
 if p_a is null or p_b is null or p_a=p_b then
  raise exception 'Invalid user pair.' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(least(p_a::text,p_b::text)||':'||greatest(p_a::text,p_b::text),0));
end $function$;
alter function alano_private.lock_user_pair(uuid,uuid) owner to postgres;
revoke all on function alano_private.lock_user_pair(uuid,uuid)
 from public,anon,authenticated,service_role;
commit;
