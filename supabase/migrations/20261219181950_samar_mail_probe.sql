-- Read-only poll, NOT a webhook. No app tables, addresses or mail leases
-- are exposed through PostgREST. An independent 256-bit probe key is required.
set local lock_timeout='2s';
set local search_path=pg_catalog,pg_temp;
set local role samar_migrator;
alter table samar_alerts.sender add column probe_fingerprint bytea
  check(octet_length(probe_fingerprint)=32);

create function samar_alerts.probe() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare k text;
begin
  k := nullif(current_setting('request.headers',true),'')::jsonb ->> 'x-samar-probe';
  if k is null or k !~ '^[0-9a-f]{64}$' or not exists (
    select 1 from samar_alerts.sender where singleton and fingerprint is not null
       and probe_fingerprint=sha256(convert_to(k,'UTF8'))
  ) then return null; end if;

  return (select jsonb_build_object(
    'ready', exists(select 1 from samar.db_meta where id=1 and environment='cloud')
             and exists(select 1 from samar.site_state where id=1),
    'pending', exists(select 1 from samar_alerts.outbox where lease_until is null or lease_until<=now()),
    'reset', stats_reset, 'boot', pg_postmaster_start_time(),
    'deadlock', deadlocks, 'fatal', sessions_fatal, 'killed', sessions_killed,
    'checksum', coalesce(checksum_failures,0), 'rollback', xact_rollback
  ) from pg_catalog.pg_stat_database where datname=current_database());
end $$;
revoke all on function samar_alerts.probe() from public,authenticated,anon,service_role;
grant execute on function samar_alerts.probe() to anon;
reset role;

-- SQL-standard RETURN binds the private function at definition time. No
-- schema USAGE to anon on samar or samar_alerts, no arbitrary SQL or writes.
create function public.samar_mail_status() returns jsonb
language sql stable security invoker set search_path=pg_catalog,pg_temp
return samar_alerts.probe();
revoke all on function public.samar_mail_status() from public,authenticated,anon,service_role;
grant execute on function public.samar_mail_status() to anon;
notify pgrst,'reload schema';
