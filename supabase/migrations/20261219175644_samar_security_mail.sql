-- Delivery is independent of the website, login response and media worker.
-- Never store passwords, attempt identifiers, IPs, or session tokens here.
set local lock_timeout = '2s';
create schema samar_alerts authorization samar_migrator;
set local role samar_migrator;
set local search_path = pg_catalog, pg_temp;
revoke all on schema samar_alerts from public, samar_admin, samar_web, samar_worker;

create table samar_alerts.failures (
  singleton boolean primary key default true check(singleton),
  attempts timestamptz[] not null default '{}',
  last_alert timestamptz
);
insert into samar_alerts.failures default values;
alter table samar_alerts.failures enable row level security;

create table samar_alerts.outbox (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default clock_timestamp(),
  event text not null check(event in ('login','login_failures','version_delete','history_clear',
      'media_purge','analytics_clear','site_stop','site_start')),
  actor_role text,
  recipient uuid not null,
  address_hash bytea not null,
  lease uuid,
  lease_until timestamptz,
  attempts integer not null default 0
);
alter table samar_alerts.outbox enable row level security;
create index outbox_created_idx on samar_alerts.outbox(created_at);

-- A separately paired mailer. No API keys, bearer tokens or plaintext email
-- addresses are retained in this schema. A null fingerprint is disabled.
create table samar_alerts.sender (
  singleton boolean primary key default true check(singleton),
  first_contact timestamptz,
  fingerprint bytea check(octet_length(fingerprint)=32)
);
alter table samar_alerts.sender enable row level security;
insert into samar_alerts.sender default values;

create function samar_alerts.enqueue(kind text, actor uuid) returns void
language sql set search_path = pg_catalog, pg_temp as $$
  insert into samar_alerts.outbox(event,actor_role,recipient,address_hash)
  select kind, (select role from samar.app_users where id=actor), u.id,
         sha256(convert_to(lower(btrim(u.email)),'UTF8'))
  from samar.app_users u
  where exists(select 1 from samar_alerts.sender where fingerprint is not null)
    and u.is_active and u.role in ('owner','editor','viewer')
    and btrim(u.email) ~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][^[:space:]@,;<>]+$'
$$;

-- A single rolling window across the admin endpoint, including unknown users.
-- The row lock serializes concurrent failures from different instances.
create function samar_alerts.record_failure() returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  f samar_alerts.failures%rowtype;
  t timestamptz;
  hits timestamptz[];
begin
  if not exists(select 1 from samar_alerts.sender where fingerprint is not null) then return; end if;
  select * into strict f from samar_alerts.failures where singleton for update;
  t := clock_timestamp();
  if f.last_alert > t - interval '10 minutes' then return; end if;
  hits := array(select x from unnest(f.attempts) x where x >= t - interval '10 minutes') || t;
  if cardinality(hits) >= 5 then
    perform samar_alerts.enqueue('login_failures', null);
    update samar_alerts.failures set attempts='{}', last_alert=t where singleton;
  else
    update samar_alerts.failures set attempts=hits where singleton;
  end if;
end $$;

-- Queue only committed changes. A rollback also removes the alert.
create function samar_alerts.capture() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if tg_table_name='admin_sessions' then
    perform samar_alerts.enqueue('login', new.user_id);
  elsif tg_table_name='analytics_events' then
    perform samar_alerts.enqueue('analytics_clear', null);
  else
    perform samar_alerts.enqueue(new.action, new.actor_id);
  end if;
  return null;
exception when others then
  raise warning 'Samar alert capture failed: %', sqlstate;
  return null;
end $$;

create trigger security_login after insert on samar.admin_sessions
  for each row execute function samar_alerts.capture();
create trigger security_action after insert on samar.audit_log
  for each row when (new.action in ('media_purge','version_delete','history_clear','site_stop','site_start'))
  execute function samar_alerts.capture();
create trigger security_analytics_clear after delete on samar.analytics_events
  for each statement execute function samar_alerts.capture();

create function samar_alerts.dispatch(proof bytea, receipts uuid[], capacity integer)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare messages jsonb;
begin
  if not exists (select 1 from samar_alerts.sender where fingerprint=proof) then
    return null;
  end if;
  if cardinality(receipts)>10 or capacity is null or capacity not between 0 and 10 then
    raise exception 'invalid batch';
  end if;

  update samar_alerts.sender set first_contact=now() where first_contact is null;
  delete from samar_alerts.outbox o
    where o.lease = any(receipts)
       or o.created_at < now() - interval '48 hours'
       or not exists (
         select 1 from samar.app_users u
         where u.id=o.recipient and u.is_active and u.role in ('owner','editor','viewer')
           and sha256(convert_to(lower(btrim(u.email)),'UTF8'))=o.address_hash
       );

  with ready as (
    select o.id, btrim(u.email) as address from samar_alerts.outbox o
      join samar.app_users u on u.id=o.recipient
    where (o.lease_until is null or o.lease_until<=now())
      and u.is_active and u.role in ('owner','editor','viewer')
      and sha256(convert_to(lower(btrim(u.email)),'UTF8'))=o.address_hash
    order by o.created_at, o.id limit capacity for update of o skip locked
  ), claimed as (
    update samar_alerts.outbox o set
      lease=gen_random_uuid(), lease_until=now()+interval '10 minutes',
      attempts=o.attempts+1
    from ready r where r.id=o.id
    returning o.created_at,o.lease,o.event,o.actor_role,r.address
  )
  select jsonb_agg(jsonb_build_object(
    'lease',lease,'email',address,'kind',event,'role',actor_role,
    'time',to_char(created_at at time zone 'Asia/Baghdad','YYYY-MM-DD HH24:MI:SS')
  ) order by created_at) into messages from claimed;
  return coalesce(messages, '[]'::jsonb);
end $$;

revoke all on all tables in schema samar_alerts from public, samar_admin, samar_web, samar_worker;
revoke all on all functions in schema samar_alerts from public, samar_admin, samar_web, samar_worker;
do $$
declare api_role text;
begin
  foreach api_role in array array['anon','authenticated','service_role','authenticator'] loop
    if exists(select 1 from pg_roles where rolname=api_role) then
      execute format('revoke all on schema samar_alerts from %I', api_role);
      execute format('revoke all on all tables in schema samar_alerts from %I', api_role);
      execute format('revoke all on all functions in schema samar_alerts from %I', api_role);
    end if;
  end loop;
end $$;
grant usage on schema samar_alerts to samar_admin;
grant execute on function samar_alerts.record_failure() to samar_admin;
grant execute on function samar_alerts.dispatch(bytea,uuid[],integer) to samar_admin;
reset role;
