-- 5001 — ASK GARMENTS IS BILLED LIKE EVERY OTHER CLAUDE CALL (GarmentS-only, 2026-12-02).
--
-- 0942 logs every Claude call in `ai_usage`; its check names the features that
-- exist (0943 added costing_read). Ask GarmentS logs as 'ask_agent' — without it
-- every chat's usage insert is refused and `recordAiUsage` only logs the refusal,
-- so the client would use a feature nobody is billed for. Widened, nothing else.
-- Same shape as 0943: drop and re-add the one check, keeping every older value.

alter table public.ai_usage drop constraint if exists ai_usage_feature_check;
alter table public.ai_usage
  add constraint ai_usage_feature_check
  check (feature in ('po_import', 'smart_reply', 'costing_read', 'ask_agent'));
