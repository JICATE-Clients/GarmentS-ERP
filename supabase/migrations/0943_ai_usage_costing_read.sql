-- 0943 — THE TECH PACK READER IS BILLED LIKE THE PO READER (user 2026-11-27,
-- doc/sample/ai-costing-implementation-plan.md Part A).
--
-- 0942 logs every Claude call in `ai_usage`, and its check names the two features
-- that existed then. The sample costing's "Read tech pack" is a third; without it
-- every read's usage insert is refused (and `recordAiUsage` only logs the refusal),
-- so the client would be using a feature nobody is billed for. Widened, nothing else.

alter table public.ai_usage drop constraint if exists ai_usage_feature_check;
alter table public.ai_usage
  add constraint ai_usage_feature_check check (feature in ('po_import', 'smart_reply', 'costing_read'));
