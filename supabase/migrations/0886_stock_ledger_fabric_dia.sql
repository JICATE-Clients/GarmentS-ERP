-- 0886 · STOCK CARRIES THE FABRIC'S DIA (client 2026-11-19, multi-dia cross-check).
--
-- A knitted fabric is dia-specific: a 30" finish roll and a 32" finish roll of the same fabric have
-- different table widths and behave differently in dyeing. Until now the GRN posted both as the same
-- item_id, kept apart only if the keeper happened to use another bin or lot. Decision (client): add
-- finishing_dia + knitting_dia to stock_ledger, filled at the knitting GRN from the Knitting Order
-- line, so statements, bin balances and process DCs can group by dia.
--
-- THIS MIGRATION IS COLUMNS + BACKFILL ONLY. The writer is the knitting stock-in path, which another
-- session's 0882/0883 rewrites (knitting_fabric_stock_in); it writes these columns there, so the two
-- bodies are never edited twice. RULE for every later fabric movement: a reversal or an issue COPIES
-- the dia of the stock it takes, so a dia's balance nets to zero — a NULL-dia issue against a
-- dia-tagged receipt leaves a phantom per-dia balance.
--
-- NULL means "not dia-tracked" (yarn, trims, opening stock, anything bought). Values are stored the
-- way the KO stores them, upper(btrim()), so "30" and " 30 " are one dia.

alter table public.stock_ledger
  add column if not exists finishing_dia text,
  add column if not exists knitting_dia text;

comment on column public.stock_ledger.finishing_dia is
  'Knitted fabric only: the finished dia of the Knitting Order line it came from (0886). NULL = not dia-tracked.';
comment on column public.stock_ledger.knitting_dia is
  'Knitted fabric only: the machine (knitting) dia of the Knitting Order line it came from (0886). NULL = not dia-tracked.';

create index if not exists stock_ledger_item_dia_idx
  on public.stock_ledger (item_id, finishing_dia, knitting_dia)
  where finishing_dia is not null or knitting_dia is not null;

-- BACKFILL: the knitting GRN rows already posted. A receipt is matched to its KO line through
-- knitting_receipt_fabrics (receipt_id, fabric_item_id); a receipt holding one fabric at two dias
-- is ambiguous by item alone and is left NULL rather than guessed (0 such receipts on 2026-11-19).
with one_line as (
  select rf.receipt_id, rf.fabric_item_id,
         min(upper(btrim(pf.finished_dia))) as fin, min(upper(btrim(pf.knit_dia))) as knit
    from public.knitting_receipt_fabrics rf
    join public.process_order_knit_fabrics pf on pf.id = rf.knit_fabric_id
   group by rf.receipt_id, rf.fabric_item_id
  having count(distinct rf.knit_fabric_id) = 1
)
update public.stock_ledger sl
   set finishing_dia = nullif(o.fin, ''),
       knitting_dia  = nullif(o.knit, '')
  from one_line o
 where sl.reference_type = 'knitting_receipt'
   and sl.reference_id = o.receipt_id
   and sl.item_id = o.fabric_item_id
   and sl.finishing_dia is null and sl.knitting_dia is null;

-- THE STAMP (team finding 2026-11-19): carry the dia the way fabric_stage_id is carried
-- (stamp_stock_stage / stock_stage_for) — one BEFORE INSERT trigger, so process_dc_dispatch,
-- stock_transfer_post, stock_adjustment_post, the reversals and the TS inserts in lib/stores need
-- no edit. Resolution order, first hit wins:
--   1. the insert named a dia itself (the knitting stock-in writes it explicitly) — kept;
--   2. origin_ledger_id — FIFO transfers / adjustments take exactly the row they draw from;
--   3. a knitting GRN receipt row — its KO line, through knitting_receipt_fabrics (lot first);
--   4. a processed-fabric return (dc_receipt) — the dia its DC sent out, if the DC sent ONE;
--   5. the lot — the inflows of this item + lot in the store it leaves (transfer_in: the store it
--      came from), IF they agree on one dia. Two dias on one lot is refused as a guess and left
--      NULL: a wrong dia is worse than none, and the Processing DC names its dia explicitly.
-- Fires LAST of the BEFORE triggers (name sorts after trg_stamp_stock_stage), so lot_no is stamped.
create or replace function public.stamp_stock_dia()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_look uuid := case when new.movement_type = 'transfer_in' then coalesce(new.counterparty_store_id, new.store_id) else new.store_id end;
  v_n int;
  v_fin text;
  v_knit text;
begin
  if new.finishing_dia is not null or new.knitting_dia is not null then
    new.finishing_dia := nullif(upper(btrim(new.finishing_dia)), '');
    new.knitting_dia := nullif(upper(btrim(new.knitting_dia)), '');
    return new;
  end if;
  if not public.is_fabric_item(new.item_id) then
    return new;
  end if;

  if new.origin_ledger_id is not null then
    select l.finishing_dia, l.knitting_dia into v_fin, v_knit
      from public.stock_ledger l where l.id = new.origin_ledger_id;
  elsif new.reference_type = 'knitting_receipt' and new.movement_type = 'receipt' and new.reference_id is not null then
    select count(distinct pf.id), min(upper(btrim(pf.finished_dia))), min(upper(btrim(pf.knit_dia)))
      into v_n, v_fin, v_knit
      from public.knitting_receipt_fabrics rf
      join public.process_order_knit_fabrics pf on pf.id = rf.knit_fabric_id
     where rf.receipt_id = new.reference_id and rf.fabric_item_id = new.item_id
       and (new.lot_no is null or upper(btrim(rf.lot_no)) is not distinct from new.lot_no
            or not exists (select 1 from public.knitting_receipt_fabrics x
                            where x.receipt_id = new.reference_id and x.fabric_item_id = new.item_id
                              and upper(btrim(x.lot_no)) = new.lot_no));
    if v_n <> 1 then v_fin := null; v_knit := null; end if;
  elsif new.reference_type = 'dc_receipt' and new.reference_id is not null then
    select count(distinct (l.finishing_dia, l.knitting_dia)), min(l.finishing_dia), min(l.knitting_dia)
      into v_n, v_fin, v_knit
      from public.dc_receipts r
      join public.stock_ledger l on l.reference_type = 'delivery_challan' and l.reference_id = r.delivery_challan_id
     where r.id = new.reference_id
       and (l.finishing_dia is not null or l.knitting_dia is not null)
       and (new.lot_no is null or l.lot_no is not distinct from new.lot_no);
    if v_n <> 1 then v_fin := null; v_knit := null; end if;
  end if;

  if v_fin is null and v_knit is null and new.lot_no is not null then
    select count(distinct (l.finishing_dia, l.knitting_dia)), min(l.finishing_dia), min(l.knitting_dia)
      into v_n, v_fin, v_knit
      from public.stock_ledger l
     where l.item_id = new.item_id and l.lot_no = new.lot_no and l.store_id = v_look
       and (l.finishing_dia is not null or l.knitting_dia is not null)
       and l.movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in');
    if v_n <> 1 then v_fin := null; v_knit := null; end if;
  end if;

  new.finishing_dia := v_fin;
  new.knitting_dia := v_knit;
  return new;
end;
$function$;

revoke all on function public.stamp_stock_dia() from public, anon;

drop trigger if exists trg_stamp_stock_stage_dia on public.stock_ledger;
create trigger trg_stamp_stock_stage_dia
  before insert on public.stock_ledger
  for each row execute function public.stamp_stock_dia();
