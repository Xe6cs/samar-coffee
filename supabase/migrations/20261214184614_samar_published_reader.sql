-- Provision the dedicated, confirmed Storage reader before applying this migration.
-- Resolve its identity once; recreating an account never inherits this grant.
do $samar_reader_policy$
declare
  reader_id uuid;
begin
  select u.id into strict reader_id
    from auth.users u
    where u.email = 'samar-published-reader@storage.invalid'
      and u.role = 'authenticated' and u.email_confirmed_at is not null
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now());
  if not exists (select from storage.buckets where id = 'samar-published' and public is false)
     or not exists (select from storage.buckets where id = 'samar-private' and public is false)
     or not exists (select from pg_catalog.pg_class where oid = 'storage.objects'::regclass and relrowsecurity)
     or exists (select from pg_catalog.pg_policies where schemaname = 'storage' and tablename = 'objects') then
    raise exception 'Unexpected Samar Storage configuration; review before granting access';
  end if;
  execute format(
    'create policy samar_published_reader on storage.objects for select to authenticated using (bucket_id = %L and (select auth.uid()) = %L::uuid)',
    'samar-published', reader_id
  );
end;
$samar_reader_policy$;
