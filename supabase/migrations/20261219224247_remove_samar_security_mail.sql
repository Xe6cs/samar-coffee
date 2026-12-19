-- Revert only the two alert migrations. Keep the deployed migration ledger.
-- Fail atomically on an unexpected dependency or busy application table.
set local lock_timeout = '2s';
set local search_path = pg_catalog, pg_temp;
drop function public.samar_mail_status();
set local role samar_migrator;
drop trigger security_login on samar.admin_sessions;
drop trigger security_action on samar.audit_log;
drop trigger security_analytics_clear on samar.analytics_events;
drop function samar_alerts.probe();
drop function samar_alerts.capture();
drop function samar_alerts.record_failure();
drop function samar_alerts.enqueue(text, uuid);
drop function samar_alerts.dispatch(bytea, uuid[], integer);
drop table samar_alerts.outbox, samar_alerts.failures, samar_alerts.sender;
drop schema samar_alerts restrict;
reset role;
notify pgrst, 'reload schema';
