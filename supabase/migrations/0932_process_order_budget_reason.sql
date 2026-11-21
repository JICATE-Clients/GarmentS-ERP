-- 0932 · WHY A KNITTING / PROCESSING RATE IS MORE THAN BUDGET (client 2026-11-21).
--
-- "When a rate exceeds the approved budget the system shows 'More than budget', lets it be saved and sent,
-- and the operator gives a brief Reason / Note" — Raise PO already keeps one (purchase_orders.budget_reason);
-- the Knitting Order and the Processing Delivery (both process_orders) now do too. Written on the draft
-- before Issue / Delivery Now, read by the MD on the rate card in My Approvals. Nothing else reads it, and
-- the budget check that sends the order to the MD is unchanged.

alter table public.process_orders
  add column if not exists budget_reason text check (budget_reason is null or length(budget_reason) <= 300);
comment on column public.process_orders.budget_reason is
  'Why a rate is more than budget (or has none) — typed before the order goes to the MD (0932).';
