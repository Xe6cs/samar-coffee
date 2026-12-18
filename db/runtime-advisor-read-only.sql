-- Read-only inventory for later review. Statistics on an empty database do
-- not justify dropping any index. This file is not a migration.
begin read only;
set local search_path = pg_catalog, pg_temp;
set local statement_timeout = '10s';
set local lock_timeout = '2s';

select policyname, permissive, roles, cmd, qual, with_check
  from pg_policies where schemaname = 'samar' and tablename = 'analytics_events'
  order by policyname;
select has_any_column_privilege('samar_web', to_regclass('samar.analytics_events'), 'INSERT') as web_insert,
       has_any_column_privilege('samar_admin', to_regclass('samar.analytics_events'), 'INSERT') as admin_insert,
       has_table_privilege('samar_web', to_regclass('samar.analytics_events'), 'INSERT') as web_table_insert,
       has_table_privilege('samar_admin', to_regclass('samar.analytics_events'), 'INSERT') as admin_table_insert;

-- A valid, ready, unfiltered B-tree with the FK columns in its leading keys
-- is a basic candidate to support equality checks for a parent-side change.
select c.conrelid::regclass as referencing_table, c.conname as foreign_key,
       c.confrelid::regclass as referenced_table, pg_get_constraintdef(c.oid) as definition
  from pg_constraint c
 where c.contype = 'f' and c.connamespace = to_regnamespace('samar')
   and not exists (
     select 1
       from pg_index i
       join pg_class idx on idx.oid = i.indexrelid
       join pg_am am on am.oid = idx.relam
      where i.indrelid = c.conrelid and i.indisvalid and i.indisready and i.indislive
        and i.indpred is null and am.amname = 'btree' and i.indnkeyatts >= cardinality(c.conkey)
        and (select array_agg(k.attnum order by k.attnum)
               from unnest(i.indkey) with ordinality as k(attnum, pos)
              where k.pos <= cardinality(c.conkey))
            = (select array_agg(attnum order by attnum) from unnest(c.conkey) as fk(attnum))
   )
 order by referencing_table, foreign_key;

select s.relname as table_name, s.indexrelname, s.idx_scan, s.last_idx_scan,
       pg_relation_size(s.indexrelid) as bytes, i.indisunique, i.indisprimary,
       exists (select 1 from pg_constraint c where c.conindid = s.indexrelid) as used_by_constraint
  from pg_stat_user_indexes s join pg_index i on i.indexrelid = s.indexrelid
 where s.schemaname = 'samar'
 order by s.relname, s.indexrelname;
select stats_reset from pg_stat_database where datname = current_database();
rollback;
