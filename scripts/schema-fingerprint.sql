-- ============================================================================
-- Schema fingerprint — the SAME query run on Raagam (read-only, 2026-12-02) and
-- on GarmentS, so the two databases' structure can be compared without copying
-- anything between them. Count = how many objects; fp = md5 of every name
-- (columns: name + type), so an equal fp means every name is identical.
-- Raagam's result is kept in scripts/raagam-schema-baseline.json.
-- Run on GarmentS with: npx tsx scripts/replay-migrations.mts --compare
-- On Raagam: start with `set transaction read only;` and run it read-only.
-- ============================================================================
with
t as (select c.relname, c.oid from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p')),
cols as (select t.relname||'.'||a.attname||':'||format_type(a.atttypid,a.atttypmod) s from t join pg_attribute a on a.attrelid=t.oid and a.attnum>0 and not a.attisdropped),
f as (select p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' s from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')),
v as (select c.relname s from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('v','m')),
tr as (select c.relname||'.'||tg.tgname s from pg_trigger tg join pg_class c on c.oid=tg.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not tg.tgisinternal),
pol as (select tablename||'.'||policyname s from pg_policies where schemaname='public'),
idx as (select indexname s from pg_indexes where schemaname='public'),
ty as (select t2.typname s from pg_type t2 join pg_namespace n on n.oid=t2.typnamespace where n.nspname='public' and t2.typtype in ('e','d','c') and not exists (select 1 from pg_class c where c.reltype=t2.oid)),
sp as (select policyname s from pg_policies where schemaname='storage'),
b as (select id s from storage.buckets),
pub as (select schemaname||'.'||tablename s from pg_publication_tables where pubname='supabase_realtime'),
ext as (select extname s from pg_extension)
select 'tables' k, (select count(*) from t) n, (select md5(string_agg(relname,',' order by relname)) from t) fp
union all select 'columns',(select count(*) from cols),(select md5(string_agg(s,',' order by s)) from cols)
union all select 'functions',(select count(*) from f),(select md5(string_agg(s,',' order by s)) from f)
union all select 'views',(select count(*) from v),(select md5(string_agg(s,',' order by s)) from v)
union all select 'triggers',(select count(*) from tr),(select md5(string_agg(s,',' order by s)) from tr)
union all select 'policies',(select count(*) from pol),(select md5(string_agg(s,',' order by s)) from pol)
union all select 'indexes',(select count(*) from idx),(select md5(string_agg(s,',' order by s)) from idx)
union all select 'types',(select count(*) from ty),(select md5(string_agg(s,',' order by s)) from ty)
union all select 'storage_policies',(select count(*) from sp),(select md5(string_agg(s,',' order by s)) from sp)
union all select 'buckets',(select count(*) from b),(select string_agg(s,',' order by s) from b)
union all select 'realtime_tables',(select count(*) from pub),(select md5(string_agg(s,',' order by s)) from pub)
union all select 'extensions',(select count(*) from ext),(select string_agg(s,',' order by s) from ext);
