-- Fresh database baseline. The checked-in local upgrade path remains db/schema.sql.
-- The runner must commit this file and its history row as one transaction.
-- Run with the privileged migration executor, never a runtime role.
create role samar_migrator nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create role samar_web nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create role samar_admin nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create role samar_worker nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
grant samar_migrator to current_user with set true;
create schema samar authorization samar_migrator;
set local role samar_migrator;
revoke all on schema samar from public;
alter default privileges revoke execute on functions from public;
alter default privileges revoke usage on types from public;
set local search_path = samar, pg_catalog, pg_temp;

create type version_reason as enum ('initial', 'import', 'publish', 'restore', 'reset');

create table db_meta (
  id smallint primary key default 1 check (id = 1),
  environment text not null default 'cloud' check (environment = 'cloud'),
  instance_id uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into db_meta (id) values (1);

create table analytics_events (
  event_id uuid primary key,
  hour_start timestamptz not null check (isfinite(hour_start) and hour_start = date_trunc('hour', hour_start, 'UTC')),
  event_type text not null check (event_type in ('pageview', 'section', 'click')),
  source text check (source in ('direct', 'qr', 'instagram', 'google', 'facebook', 'whatsapp', 'tiktok',
    'snapchat', 'x', 'telegram', 'bing', 'yahoo', 'duckduckgo', 'other')),
  device text check (device in ('desktop', 'mobile', 'tablet')),
  target text,
  constraint analytics_event_shape check (
    (event_type = 'pageview' and source is not null and device is not null and target is null) or
    (event_type = 'section' and source is null and device is null and target is not null and
      target in ('hero', 'story', 'signatures', 'menu', 'craft', 'voices', 'gallery', 'visit')) or
    (event_type = 'click' and source is null and device is null and target is not null and
      target in ('maps', 'instagram', 'whatsapp', 'phone', 'email', 'social', 'menu-tab', 'gallery', 'cta', 'nav', 'external'))
  )
);
create index analytics_events_hour_idx on analytics_events (hour_start);

create table app_users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  display_name text not null default '',
  role text not null check (role in ('owner', 'editor', 'viewer')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table admin_sessions (
  token_hash text primary key,
  user_id uuid not null references app_users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index admin_sessions_user_idx on admin_sessions (user_id);
create index admin_sessions_expiry_idx on admin_sessions (expires_at);

create table content_versions (
  id uuid primary key default gen_random_uuid(),
  version_no bigint not null unique,
  document jsonb not null,
  checksum text not null,
  reason version_reason not null,
  base_version_id uuid,
  restored_from_id uuid,
  created_by uuid references app_users(id),
  created_at timestamptz not null default now(),
  constraint content_document_object check (jsonb_typeof(document) = 'object')
);

create table site_state (
  id smallint primary key default 1 check (id = 1),
  published_version_id uuid references content_versions(id),
  published_at timestamptz,
  published_by uuid references app_users(id),
  revision bigint not null default 0 check (revision >= 0),
  updated_at timestamptz not null default now(),
  draft_revision bigint not null default 0 check (draft_revision >= 0)
);
insert into site_state (id) values (1);

create table site_status (
  id smallint primary key default 1 check (id = 1),
  status text not null default 'running' check (status in ('running', 'stopped')),
  message text,
  revision bigint not null default 0 check (revision >= 0),
  updated_by uuid references app_users(id),
  updated_at timestamptz not null default now(),
  constraint site_status_message_length check (message is null or char_length(message) <= 300)
);
insert into site_status (id) values (1);

create table content_drafts (
  id uuid primary key default '00000000-0000-0000-0000-000000000001',
  document jsonb not null,
  updated_by uuid references app_users(id),
  updated_at timestamptz not null default now(),
  constraint content_drafts_single check (id = '00000000-0000-0000-0000-000000000001'::uuid),
  constraint content_draft_document_object check (jsonb_typeof(document) = 'object')
);

create table content_blocks (
  key text primary key,
  data jsonb not null,
  row_version bigint not null default 1,
  updated_by uuid references app_users(id),
  updated_at timestamptz not null default now()
);

create table menu_settings (
  id smallint primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb,
  row_version bigint not null default 1,
  updated_by uuid references app_users(id),
  updated_at timestamptz not null default now()
);
insert into menu_settings (id) values (1);

create table menu_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  sort_order integer not null,
  extra jsonb not null default '{}'::jsonb,
  row_version bigint not null default 1,
  updated_by uuid references app_users(id),
  updated_at timestamptz not null default now()
);
create index menu_categories_order_idx on menu_categories (sort_order, id);

create table media_assets (
  id uuid primary key default gen_random_uuid(),
  original_name text not null default '',
  storage_key text not null unique,
  url text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  width integer,
  height integer,
  sha256 text not null,
  kind text not null default 'managed' check (kind in ('managed', 'legacy')),
  status text not null default 'active'
    check (status in ('pending', 'active', 'trashing', 'trashed', 'restoring', 'purging', 'deleted')),
  uploaded_by uuid references app_users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  trashed_at timestamptz,
  trashed_by uuid references app_users(id),
  deleted_at timestamptz,
  deleted_by uuid references app_users(id),
  storage_class text not null default 'private' check (storage_class in ('private', 'public')),
  published_at timestamptz,
  private_cleanup_pending boolean not null default false
);
create index media_assets_status_idx on media_assets (status, created_at desc);
create index media_assets_sha_idx on media_assets (sha256);
create index media_assets_url_idx on media_assets (url);
create index media_assets_published_idx on media_assets (published_at) where published_at is not null;

create table menu_items (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references menu_categories(id) on delete cascade,
  name text not null default '',
  description text not null default '',
  price_text text not null default '',
  badge text not null default '',
  featured boolean not null default false,
  sort_order integer not null,
  extra jsonb not null default '{}'::jsonb,
  row_version bigint not null default 1,
  updated_by uuid references app_users(id),
  updated_at timestamptz not null default now(),
  image_url text not null default '',
  image_id uuid references media_assets(id)
);
create index menu_items_category_order_idx on menu_items (category_id, sort_order, id);

create table operations (
  operation_id text primary key,
  operation_type text not null check (operation_type in
    ('publish', 'restore', 'import', 'reset', 'draft_save', 'draft_discard', 'version_delete',
     'history_clear', 'site_stop', 'site_start')),
  request_hash text not null,
  status text not null default 'pending' check (status in ('pending', 'completed')),
  http_status integer,
  result jsonb,
  version_id uuid,
  created_by uuid references app_users(id),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references app_users(id),
  action text not null,
  entity_type text,
  entity_id text,
  operation_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_created_idx on audit_log (created_at);
create index audit_log_operation_idx on audit_log (operation_id);

create table media_uploads (
  upload_id uuid primary key,
  token_hash text not null unique,
  asset_id uuid not null references media_assets(id) on delete cascade,
  storage_key text not null,
  declared_mime text not null,
  declared_size bigint not null check (declared_size > 0),
  declared_sha text,
  actual_size bigint,
  actual_sha text,
  status text not null default 'pending'
    check (status in ('pending', 'uploaded', 'completed', 'expired', 'failed')),
  expires_at timestamptz not null,
  uploaded_at timestamptz,
  completed_at timestamptz,
  created_by uuid references app_users(id),
  created_at timestamptz not null default now(),
  staging_cleaned_at timestamptz
);
create index media_uploads_asset_idx on media_uploads (asset_id);
create index media_uploads_status_idx on media_uploads (status, expires_at);

create table media_references (
  id bigint generated always as identity primary key,
  asset_id uuid references media_assets(id),
  source_type text not null check (source_type in ('content_version', 'content_draft')),
  source_id uuid not null,
  path text not null,
  url text not null,
  created_at timestamptz not null default now(),
  unique (source_type, source_id, path)
);
create index media_references_asset_idx on media_references (asset_id);
create index media_references_source_idx on media_references (source_type, source_id);

create table media_reference_scans (
  source_type text not null check (source_type in ('content_version')),
  source_id uuid not null,
  scanned_at timestamptz not null default now(),
  primary key (source_type, source_id)
);

create table media_operations (
  operation_id text primary key,
  operation_type text not null check (operation_type in ('upload', 'trash', 'restore', 'purge')),
  request_hash text not null,
  status text not null default 'pending' check (status in ('pending', 'completed', 'failed')),
  http_status integer,
  result jsonb,
  asset_id uuid references media_assets(id),
  created_by uuid references app_users(id),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  error text
);
create index media_operations_asset_idx on media_operations (asset_id);
create index media_operations_status_idx on media_operations (status);

create view media_trash with (security_invoker = true) as
  select id, original_name, storage_key, url, mime_type, size_bytes, width, height,
         sha256, trashed_at, trashed_by, deleted_at
    from media_assets where status = 'trashed';

create function prevent_version_mutation() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if tg_op = 'DELETE' and current_setting('samar.history_delete', true) = 'on' then
    return old;
  end if;
  raise exception 'content_versions snapshots are immutable outside history deletion';
end;
$$;
create trigger content_versions_immutable before update or delete on content_versions
for each row execute function prevent_version_mutation();

create function prevent_media_delete_with_references() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if exists (select 1 from samar.media_references where asset_id = old.id) then
    raise exception 'media asset % is still referenced by content versions or the draft', old.id;
  end if;
  return old;
end;
$$;
create trigger media_assets_delete_guard before delete on media_assets
for each row execute function prevent_media_delete_with_references();

-- Explicit RLS for every base table. Before the grants migration, only the
-- migration owner can access them. No dependency on public.ensure_rls.
do $$
declare table_name text;
begin
  for table_name in select tablename from pg_catalog.pg_tables where schemaname = 'samar' loop
    execute format('alter table samar.%I enable row level security', table_name);
  end loop;
end;
$$;
reset role;
