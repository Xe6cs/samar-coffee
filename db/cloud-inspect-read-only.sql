-- Read-only preflight for the separately verified Supabase project.
-- Does not print session settings, stored rows, credentials or function bodies.
begin read only;
set local search_path = pg_catalog, pg_temp;
select current_database() as database, current_setting('server_version') as server_version,
       current_setting('server_version_num')::int between 170000 and 179999 as expected_pg17,
       to_regnamespace('samar') is not null as samar_exists,
       to_regclass('supabase_migrations.schema_migrations') is not null as migration_ledger_exists;

select current_user as executor, session_user as authenticated_executor, r.rolsuper, r.rolcreaterole,
       r.rolcreatedb, r.rolbypassrls,
       has_database_privilege(current_user, current_database(), 'CREATE') as can_create_schema,
       has_schema_privilege(current_user, to_regnamespace('supabase_migrations'), 'USAGE') as ledger_schema_usage,
       has_table_privilege(current_user, to_regclass('supabase_migrations.schema_migrations'), 'SELECT') as ledger_select,
       has_table_privilege(current_user, to_regclass('supabase_migrations.schema_migrations'), 'INSERT') as ledger_insert
  from pg_roles r where r.rolname = current_user;

select case when to_regclass('supabase_migrations.schema_migrations') is null then 'absent'
            when not has_table_privilege(to_regclass('supabase_migrations.schema_migrations'), 'SELECT') then 'unreadable'
            else 'readable' end as ledger_status,
       case when has_table_privilege(to_regclass('supabase_migrations.schema_migrations'), 'SELECT')
            then query_to_xml('select version from supabase_migrations.schema_migrations order by version', true, false, '') end
            as recorded_versions;

select n.nspname, pg_get_userbyid(n.nspowner) as owner, n.nspacl
  from pg_namespace n where n.nspname in ('samar', 'supabase_migrations');

select rolname, rolcanlogin, rolcreaterole, rolsuper, rolbypassrls, rolcreatedb, rolreplication
  from pg_roles where rolname in ('samar_migrator', 'samar_web', 'samar_admin', 'samar_worker');

select target.rolname as existing_role, member.rolname as member,
       grantor.rolname as grantor, m.admin_option, m.inherit_option, m.set_option
  from pg_auth_members m
  join pg_roles target on target.oid = m.roleid
  join pg_roles member on member.oid = m.member
  join pg_roles grantor on grantor.oid = m.grantor
 where target.rolname in ('samar_migrator', 'samar_web', 'samar_admin', 'samar_worker')
    or member.rolname in ('samar_migrator', 'samar_web', 'samar_admin', 'samar_worker');

select pg_get_userbyid(a.defaclrole) as owner, coalesce(n.nspname, '(global)') as scope,
       a.defaclobjtype as object_kind, a.defaclacl as privileges
  from pg_default_acl a left join pg_namespace n on n.oid = a.defaclnamespace
 where n.nspname in ('samar', 'public', 'supabase_migrations') or
       (a.defaclnamespace = 0 and pg_get_userbyid(a.defaclrole) in (current_user, 'samar_migrator'));

select n.nspname as schema_name, c.relname as object_name, c.relkind, c.relrowsecurity,
       pg_get_userbyid(c.relowner) as owner, c.relacl
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
 where n.nspname in ('public', 'samar') and c.relkind in ('r', 'p', 'v', 'm', 'S')
 order by n.nspname, c.relkind, c.relname;

select n.nspname, t.typname, pg_get_userbyid(t.typowner) as owner
  from pg_type t join pg_namespace n on n.oid = t.typnamespace
 where n.nspname = 'samar' and t.typtype = 'e';

select p.oid::regprocedure, pg_get_userbyid(p.proowner) as owner, p.prosecdef, p.proacl
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'samar';

select t.evtname, t.evtevent, t.evtenabled, t.evttags, t.evtfoid::regprocedure as function
  from pg_event_trigger t where t.evtname = 'ensure_rls';

select t.relname as table_name, c.conname as constraint_name,
       pg_get_constraintdef(c.oid) as definition
  from pg_catalog.pg_constraint c join pg_catalog.pg_class t on t.oid = c.conrelid
  join pg_catalog.pg_namespace n on n.oid = t.relnamespace
 where n.nspname = 'samar'
 order by t.relname, c.conname;

select tablename, indexname, indexdef from pg_catalog.pg_indexes
 where schemaname = 'samar' order by tablename, indexname;

select t.relname as table_name, tr.tgname as trigger_name, p.proname as function_name,
       pg_get_triggerdef(tr.oid) as definition
  from pg_catalog.pg_trigger tr join pg_catalog.pg_class t on t.oid = tr.tgrelid
  join pg_catalog.pg_namespace n on n.oid = t.relnamespace
  join pg_catalog.pg_proc p on p.oid = tr.tgfoid
 where n.nspname = 'samar' and not tr.tgisinternal
 order by t.relname, tr.tgname;

select tablename, policyname, roles, cmd, qual, with_check
  from pg_catalog.pg_policies where schemaname = 'samar' order by tablename, policyname;

select p.oid::regprocedure as signature, p.prorettype::regtype as return_type,
       p.prosecdef as security_definer, pg_get_userbyid(p.proowner) as owner,
       t.evtname as event_trigger, t.evtevent, t.evtenabled, t.evttags
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  left join pg_catalog.pg_event_trigger t on t.evtfoid = p.oid
 where n.nspname = 'public' and p.proname = 'rls_auto_enable';

select r.role_name, has_function_privilege(r.role_name, p.oid, 'EXECUTE') as effective_execute
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
 cross join (select rolname as role_name from pg_catalog.pg_roles
             where rolname in ('anon', 'authenticated', 'service_role', 'authenticator')) r
 where n.nspname = 'public' and p.proname = 'rls_auto_enable';

select case when acl.grantee = 0 then 'PUBLIC' else pg_get_userbyid(acl.grantee) end as grantee,
       acl.privilege_type, acl.is_grantable
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
 cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
 where n.nspname = 'public' and p.proname = 'rls_auto_enable';
rollback;
