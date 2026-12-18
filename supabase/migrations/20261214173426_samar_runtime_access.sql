-- Keep grants and the migration history row in the same runner transaction.
set local role samar_migrator;
set local search_path = samar, pg_catalog, pg_temp;

revoke all on all tables in schema samar from public;
revoke all on all sequences in schema samar from public;
revoke all on all functions in schema samar from public;
revoke all on type version_reason from public;

-- Supabase API roles may be absent in a stock PostgreSQL test cluster.
do $$
declare api_role text;
begin
  for api_role in select rolname from pg_catalog.pg_roles where rolname in ('anon', 'authenticated', 'service_role', 'authenticator') loop
    execute format('revoke all on schema samar from %I', api_role);
    execute format('revoke all on all tables in schema samar from %I', api_role);
    execute format('revoke all on all sequences in schema samar from %I', api_role);
    execute format('revoke all on all functions in schema samar from %I', api_role);
    execute format('revoke all on type samar.version_reason from %I', api_role);
    execute format('alter default privileges in schema samar revoke all on tables from %I', api_role);
    execute format('alter default privileges in schema samar revoke all on sequences from %I', api_role);
    execute format('alter default privileges in schema samar revoke all on functions from %I', api_role);
    execute format('alter default privileges in schema samar revoke all on types from %I', api_role);
  end loop;
end;
$$;

grant usage on schema samar to samar_web, samar_admin, samar_worker;
grant usage on type version_reason to samar_admin;
grant select (id, environment, instance_id) on db_meta to samar_web, samar_admin, samar_worker;
create policy service_identity on db_meta for select to samar_web, samar_admin, samar_worker using (id = 1);

-- The public site can see the live snapshot, the published image class and
-- maintenance state. No access to the author, shared draft or historic documents.
grant select (id, revision, published_version_id, published_at) on site_state to samar_web;
grant select (id, version_no, document, checksum) on content_versions to samar_web;
grant select (id, status, message, revision, updated_at) on site_status to samar_web;
grant select (id, storage_key, url, mime_type, size_bytes, sha256, status, published_at, storage_class, width, height)
  on media_assets to samar_web;
grant insert (event_id, hour_start, event_type, source, device, target) on analytics_events to samar_web, samar_admin;
create policy web_state on site_state for select to samar_web using (id = 1);
create policy web_version on content_versions for select to samar_web using (
  id = (select published_version_id from samar.site_state where id = 1)
);
create policy web_status on site_status for select to samar_web using (id = 1);
create policy web_media on media_assets for select to samar_web using (status = 'active' and published_at is not null);
create policy ingest_events on analytics_events for insert to samar_web, samar_admin with check (true);

-- HTTP authorization within this trusted backend keeps the Samar Owner,
-- Editor and Viewer roles. Its SQL login does not own rows or schema objects.
grant select (id, email, password_hash, display_name, role, is_active) on app_users to samar_admin;
grant select, insert, delete on admin_sessions to samar_admin;
grant update (last_used_at) on admin_sessions to samar_admin;
grant select, insert, delete on content_versions, content_drafts, content_blocks,
  menu_categories, menu_items, media_references, media_reference_scans to samar_admin;
grant select, update on site_state, site_status, operations to samar_admin;
grant insert on operations to samar_admin;
grant select, insert, update on menu_settings, media_assets, media_uploads, media_operations to samar_admin;
grant update on content_drafts, media_reference_scans, media_references to samar_admin;
grant insert on audit_log to samar_admin, samar_worker;
grant select, delete on analytics_events to samar_admin;

-- The worker only drains existing media operations and upload staging.
grant select on media_assets, media_uploads, media_operations to samar_worker;
grant update (status, storage_class, trashed_at, trashed_by, deleted_at, deleted_by, updated_at, private_cleanup_pending)
  on media_assets to samar_worker;
grant update (status, staging_cleaned_at) on media_uploads to samar_worker;
grant update (status, http_status, result, asset_id, completed_at, error) on media_operations to samar_worker;

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'app_users', 'admin_sessions', 'content_versions', 'content_drafts', 'content_blocks',
    'menu_categories', 'menu_items', 'media_references', 'media_reference_scans',
    'site_state', 'site_status', 'operations', 'menu_settings', 'media_assets',
    'media_uploads', 'media_operations', 'audit_log', 'analytics_events'
  ] loop
    execute format('create policy service_admin on samar.%I to samar_admin using (true) with check (true)', table_name);
  end loop;
  foreach table_name in array array['media_assets', 'media_uploads', 'media_operations', 'audit_log'] loop
    execute format('create policy service_worker on samar.%I to samar_worker using (true) with check (true)', table_name);
  end loop;
end;
$$;
-- PostgreSQL identity defaults do not require direct sequence access.
reset role;
