-- ============================================================================
-- Schema fingerprint, DEFINITIONS — the stronger half of schema-fingerprint.sql.
-- That one hashes NAMES; two databases can share every policy name while one
-- lets every user read and the other does not (lab_test_standards, 2026-12-02:
-- 0039 and 0333 both create `lab_test_standards_read`, with different rules).
-- These two rows hash every policy's full RULE and every function's full CODE.
-- Run identically on Raagam (read-only, by the user) and on GarmentS
-- (`npx tsx scripts/replay-migrations.mts --compare`).
-- ============================================================================
select 'policy_defs' k, count(*) n, md5(string_agg(tablename||'.'||policyname||':'||cmd||':'||coalesce(qual,'')||':'||coalesce(with_check,''), '|' order by tablename, policyname)) fp from pg_policies where schemaname='public'
union all
select 'function_defs', count(*), md5(string_agg(replace(pg_get_functiondef(p.oid), chr(13), ''), '|' order by p.proname, pg_get_function_identity_arguments(p.oid))) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind in ('f','p') and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e');
