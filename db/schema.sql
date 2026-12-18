-- Samar local database schema (PostgreSQL 16).
-- This file is intentionally additive/idempotent so it can be applied to a
-- local database more than once without dropping data.

create extension if not exists pgcrypto;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'version_reason') then
    create type version_reason as enum ('initial', 'import', 'publish', 'restore', 'reset');
  end if;
end $$;

-- Identifies this local database. Destructive test helpers (db:reset,
-- test:e2e) refuse to run unless environment = 'test'. The instance id lets
-- test:e2e prove that BASE_URL points at a server bound to this same database.
create table if not exists db_meta (
  id          smallint primary key default 1 check (id = 1),
  environment text not null default 'local' check (environment in ('local', 'test')),
  instance_id uuid not null default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
insert into db_meta (id) values (1) on conflict (id) do nothing;

-- Each id is for deduplication of a single public event, with hourly precision.
-- No visitor/session identifiers, free text, URLs or browser headers.
create table if not exists analytics_events (
  event_id   uuid primary key,
  hour_start timestamptz not null check (isfinite(hour_start) and hour_start = date_trunc('hour', hour_start, 'UTC')),
  event_type text not null check (event_type in ('pageview', 'section', 'click')),
  source     text check (source in ('direct', 'qr', 'instagram', 'google', 'facebook', 'whatsapp', 'tiktok',
                                    'snapchat', 'x', 'telegram', 'bing', 'yahoo', 'duckduckgo', 'other')),
  device     text check (device in ('desktop', 'mobile', 'tablet')),
  target     text,
  constraint analytics_event_shape check (
    (event_type = 'pageview' and source is not null and device is not null and target is null) or
    (event_type = 'section' and source is null and device is null and target is not null and
       target in ('hero', 'story', 'signatures', 'menu', 'craft', 'voices', 'gallery', 'visit')) or
    (event_type = 'click' and source is null and device is null and target is not null and
       target in ('maps', 'instagram', 'whatsapp', 'phone', 'email', 'social', 'menu-tab', 'gallery', 'cta', 'nav', 'external'))
  )
);
create index if not exists analytics_events_hour_idx on analytics_events (hour_start);

create table if not exists app_users (
  id            uuid primary key default gen_random_uuid(),
  email         text not null unique,
  password_hash text not null,
  display_name  text not null default '',
  role          text not null check (role in ('owner', 'editor', 'viewer')),
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists admin_sessions (
  token_hash text primary key,
  user_id    uuid not null references app_users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create index if not exists admin_sessions_user_idx on admin_sessions (user_id);
create index if not exists admin_sessions_expiry_idx on admin_sessions (expires_at);

create table if not exists content_versions (
  id               uuid primary key default gen_random_uuid(),
  version_no       bigint not null unique,
  document         jsonb not null,
  checksum         text not null,
  reason           version_reason not null,
  base_version_id  uuid,
  restored_from_id uuid,
  created_by       uuid references app_users(id),
  created_at       timestamptz not null default now(),
  constraint content_document_object check (jsonb_typeof(document) = 'object')
);

-- Version documents are complete snapshots. These ids record provenance even
-- after a historical snapshot is deleted; the live public pointer still has a FK.
alter table content_versions drop constraint if exists content_versions_base_version_id_fkey;
alter table content_versions drop constraint if exists content_versions_restored_from_id_fkey;

create table if not exists site_state (
  id                   smallint primary key default 1 check (id = 1),
  published_version_id uuid references content_versions(id),
  published_at         timestamptz,
  published_by         uuid references app_users(id),
  revision             bigint not null default 0 check (revision >= 0),
  updated_at           timestamptz not null default now()
);
insert into site_state (id) values (1) on conflict (id) do nothing;
-- Keep the draft token even when the draft is removed. Published revisions
-- and draft revisions advance independently.
alter table site_state add column if not exists draft_revision bigint not null default 0
  check (draft_revision >= 0);

-- Public site status (running / stopped for maintenance). The revision here is
-- independent from both the published revision and the draft token. Existing
-- databases get a running row on the first schema application.
create table if not exists site_status (
  id         smallint primary key default 1 check (id = 1),
  status     text not null default 'running' check (status in ('running', 'stopped')),
  message    text,
  revision   bigint not null default 0 check (revision >= 0),
  updated_by uuid references app_users(id),
  updated_at timestamptz not null default now(),
  constraint site_status_message_length check (message is null or char_length(message) <= 300)
);
insert into site_status (id) values (1) on conflict (id) do nothing;

-- The optional shared draft has a fixed id for media reference tracking.
create table if not exists content_drafts (
  id         uuid primary key default '00000000-0000-0000-0000-000000000001',
  document   jsonb not null,
  updated_by uuid references app_users(id),
  updated_at timestamptz not null default now(),
  constraint content_drafts_single check (id = '00000000-0000-0000-0000-000000000001'::uuid),
  constraint content_draft_document_object check (jsonb_typeof(document) = 'object')
);

create table if not exists content_blocks (
  key         text primary key,
  data        jsonb not null,
  row_version bigint not null default 1,
  updated_by  uuid references app_users(id),
  updated_at  timestamptz not null default now()
);

create table if not exists menu_settings (
  id          smallint primary key default 1 check (id = 1),
  data        jsonb not null default '{}'::jsonb,
  row_version bigint not null default 1,
  updated_by  uuid references app_users(id),
  updated_at  timestamptz not null default now()
);
insert into menu_settings (id) values (1) on conflict (id) do nothing;

create table if not exists menu_categories (
  id          uuid primary key default gen_random_uuid(),
  name        text not null default '',
  sort_order  integer not null,
  extra       jsonb not null default '{}'::jsonb,
  row_version bigint not null default 1,
  updated_by  uuid references app_users(id),
  updated_at  timestamptz not null default now()
);

create index if not exists menu_categories_order_idx on menu_categories (sort_order, id);

create table if not exists menu_items (
  id          uuid primary key default gen_random_uuid(),
  category_id uuid not null references menu_categories(id) on delete cascade,
  name        text not null default '',
  description text not null default '',
  price_text  text not null default '',
  badge       text not null default '',
  featured    boolean not null default false,
  sort_order  integer not null,
  extra       jsonb not null default '{}'::jsonb,
  row_version bigint not null default 1,
  updated_by  uuid references app_users(id),
  updated_at  timestamptz not null default now()
);

create index if not exists menu_items_category_order_idx on menu_items (category_id, sort_order, id);

-- Idempotency ledger for version and draft writes. A repeated operation id with
-- the same request hash returns the stored result; a different hash is rejected.
create table if not exists operations (
  operation_id  text primary key,
  operation_type text not null check (operation_type in
    ('publish', 'restore', 'import', 'reset', 'draft_save', 'draft_discard', 'version_delete', 'history_clear',
     'site_stop', 'site_start')),
  request_hash  text not null,
  status        text not null default 'pending' check (status in ('pending', 'completed')),
  http_status   integer,
  result        jsonb,
  version_id    uuid,
  created_by    uuid references app_users(id),
  created_at    timestamptz not null default now(),
  completed_at  timestamptz
);

-- Keep receipts bound to their original operation and version id, even after
-- the version has been removed (without keeping its content in the receipt).
alter table operations drop constraint if exists operations_version_id_fkey;

-- Extend the existing constraint in installations from before history deletion.
do $$
begin
  if exists (
    select 1 from pg_constraint where conrelid = 'operations'::regclass
      and conname = 'operations_operation_type_check'
      and pg_get_constraintdef(oid) not like '%history_clear%'
  ) then
    alter table operations drop constraint operations_operation_type_check;
    alter table operations add constraint operations_operation_type_check
      check (operation_type in
        ('publish', 'restore', 'import', 'reset', 'draft_save', 'draft_discard', 'version_delete', 'history_clear'));
  end if;
end $$;

-- Add the maintenance status operations for databases created before them.
do $$
begin
  if exists (
    select 1 from pg_constraint where conrelid = 'operations'::regclass
      and conname = 'operations_operation_type_check'
      and (pg_get_constraintdef(oid) not like '%site_stop%' or pg_get_constraintdef(oid) not like '%site_start%')
  ) then
    alter table operations drop constraint operations_operation_type_check;
    alter table operations add constraint operations_operation_type_check
      check (operation_type in
        ('publish', 'restore', 'import', 'reset', 'draft_save', 'draft_discard', 'version_delete', 'history_clear',
         'site_stop', 'site_start'));
  end if;
end $$;

create table if not exists audit_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid references app_users(id),
  action      text not null,
  entity_type text,
  entity_id   text,
  operation_id text,
  detail      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists audit_log_created_idx on audit_log (created_at);
create index if not exists audit_log_operation_idx on audit_log (operation_id);

-- Snapshots cannot be edited. The explicit history transaction opts in to
-- historical deletion; the public pointer's FK always protects the live row.
create or replace function prevent_version_mutation()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' and current_setting('samar.history_delete', true) = 'on' then
    return old;
  end if;
  raise exception 'content_versions snapshots are immutable outside history deletion';
end;
$$;

drop trigger if exists content_versions_immutable on content_versions;
create trigger content_versions_immutable
before update or delete on content_versions
for each row execute function prevent_version_mutation();

-- ======================================================================
-- Media library
-- ----------------------------------------------------------------------
-- Bytes live in a storage backend (local for now). The database stores only
-- metadata plus the text URL that is embedded inside content versions. The
-- storage layer (src/media/storage.js) can be replaced by a cloud driver
-- later without changing content documents or version snapshots.
-- ======================================================================

create table if not exists media_assets (
  id            uuid primary key default gen_random_uuid(),
  original_name text not null default '',
  storage_key   text not null unique,
  url           text not null,
  mime_type     text not null,
  size_bytes    bigint not null check (size_bytes >= 0),
  width         integer,
  height        integer,
  sha256        text not null,
  kind          text not null default 'managed' check (kind in ('managed', 'legacy')),
  status        text not null default 'active'
                check (status in ('active', 'trashing', 'trashed', 'restoring', 'purging', 'deleted')),
  uploaded_by   uuid references app_users(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  trashed_at    timestamptz,
  trashed_by    uuid references app_users(id),
  deleted_at    timestamptz,
  deleted_by    uuid references app_users(id)
);

/* Cloud readiness: an asset is private until it appears in a successful
   publication. published_at is a one-way marker so an image that was public in
   any historical version keeps a public copy, even after it leaves the current
   version. status gains `pending` for direct uploads that have not completed
   validation yet. */
alter table media_assets add column if not exists storage_class text not null default 'private';
alter table media_assets add column if not exists published_at timestamptz;
alter table media_assets add column if not exists private_cleanup_pending boolean not null default false;

do $$
begin
  if exists (
    select 1 from pg_constraint where conrelid = 'media_assets'::regclass
      and conname = 'media_assets_status_check'
      and pg_get_constraintdef(oid) not like '%pending%'
  ) then
    alter table media_assets drop constraint media_assets_status_check;
    alter table media_assets add constraint media_assets_status_check
      check (status in ('pending', 'active', 'trashing', 'trashed', 'restoring', 'purging', 'deleted'));
  end if;
  if not exists (
    select 1 from pg_constraint where conrelid = 'media_assets'::regclass
      and conname = 'media_assets_storage_class_check'
  ) then
    alter table media_assets add constraint media_assets_storage_class_check
      check (storage_class in ('private', 'public'));
  end if;
end $$;

create index if not exists media_assets_status_idx on media_assets (status, created_at desc);
create index if not exists media_assets_sha_idx on media_assets (sha256);
create index if not exists media_assets_url_idx on media_assets (url);
create index if not exists media_assets_published_idx on media_assets (published_at) where published_at is not null;

/* Direct-upload capability ledger. The browser receives a random token; only
   its SHA-256 is stored. A token can be retried until completion/expiry, but
   cannot be used for a different object or by a different upload session. */
create table if not exists media_uploads (
  upload_id      uuid primary key,
  token_hash     text not null unique,
  asset_id       uuid not null references media_assets(id) on delete cascade,
  storage_key    text not null,
  declared_mime  text not null,
  declared_size  bigint not null check (declared_size > 0),
  declared_sha   text,
  actual_size    bigint,
  actual_sha     text,
  status         text not null default 'pending'
                 check (status in ('pending', 'uploaded', 'completed', 'expired', 'failed')),
  expires_at     timestamptz not null,
  uploaded_at    timestamptz,
  completed_at   timestamptz,
  created_by     uuid references app_users(id),
  created_at     timestamptz not null default now()
);

create index if not exists media_uploads_asset_idx on media_uploads (asset_id);
create index if not exists media_uploads_status_idx on media_uploads (status, expires_at);
alter table media_uploads add column if not exists staging_cleaned_at timestamptz;

-- Image URLs in content versions and the saved draft are recorded here.
-- Rows with asset_id null are built-in theme images (/assets/img/...) and are
-- never managed or deleted by the library.
create table if not exists media_references (
  id          bigint generated always as identity primary key,
  asset_id    uuid references media_assets(id),
  source_type text not null check (source_type in ('content_version')),
  source_id   uuid not null,
  path        text not null,
  url         text not null,
  created_at  timestamptz not null default now(),
  unique (source_type, source_id, path)
);

-- Extend the existing constraint to cover the live draft.
do $$
begin
  if exists (
    select 1 from pg_constraint where conrelid = 'media_references'::regclass
      and conname = 'media_references_source_type_check'
      and pg_get_constraintdef(oid) not like '%content_draft%'
  ) then
    alter table media_references drop constraint media_references_source_type_check;
    alter table media_references add constraint media_references_source_type_check
      check (source_type in ('content_version', 'content_draft'));
  end if;
end $$;

create index if not exists media_references_asset_idx on media_references (asset_id);
create index if not exists media_references_source_idx on media_references (source_type, source_id);

-- Marks versions whose image references have already been extracted. Without
-- it, versions that contain no images would be rescanned on every startup.
create table if not exists media_reference_scans (
  source_type text not null check (source_type in ('content_version')),
  source_id   uuid not null,
  scanned_at  timestamptz not null default now(),
  primary key (source_type, source_id)
);

-- Idempotency + crash recovery ledger for media mutations. Kept separate from
-- the content `operations` table so media can be retried independently.
create table if not exists media_operations (
  operation_id   text primary key,
  operation_type text not null check (operation_type in ('upload', 'trash', 'restore', 'purge')),
  request_hash   text not null,
  status         text not null default 'pending' check (status in ('pending', 'completed', 'failed')),
  http_status    integer,
  result         jsonb,
  asset_id       uuid references media_assets(id),
  created_by     uuid references app_users(id),
  created_at     timestamptz not null default now(),
  completed_at   timestamptz,
  error          text
);

create index if not exists media_operations_asset_idx on media_operations (asset_id);
create index if not exists media_operations_status_idx on media_operations (status);

-- A readable trash view. The actual state is stored on media_assets so that
-- listing the trash can never diverge from the asset lifecycle.
create or replace view media_trash as
  select id, original_name, storage_key, url, mime_type, size_bytes, width, height,
         sha256, trashed_at, trashed_by, deleted_at
    from media_assets
   where status = 'trashed';

-- Menu items may point at one optional managed image. image_url is the value
-- embedded in content versions; image_id is the stable asset reference used
-- for deletion protection and future cloud migration.
alter table menu_items add column if not exists image_url text not null default '';
alter table menu_items add column if not exists image_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'menu_items_image_id_fkey'
  ) then
    alter table menu_items
      add constraint menu_items_image_id_fkey
      foreign key (image_id) references media_assets(id);
  end if;
end $$;

-- Defense in depth: a physical row delete is refused while any version or the
-- saved draft still references the asset. Normal purge only flips status to
-- 'deleted'.
create or replace function prevent_media_delete_with_references()
returns trigger
language plpgsql
as $$
begin
  if exists (select 1 from media_references where asset_id = old.id) then
    raise exception 'media asset % is still referenced by content versions or the draft', old.id;
  end if;
  return old;
end;
$$;

drop trigger if exists media_assets_delete_guard on media_assets;
create trigger media_assets_delete_guard
before delete on media_assets
for each row execute function prevent_media_delete_with_references();
