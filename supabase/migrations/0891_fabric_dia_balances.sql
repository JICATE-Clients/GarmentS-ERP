-- 0891 · STOCK GROUPED BY DIA (file renumbered from 0890: number taken by a peer; the "0890:" re-run markers inside are kept) (client 2026-11-19, Build 1 "stock grouped by dia").
--
-- 0886 put finishing_dia / knitting_dia on stock_ledger and stamps them on every insert
-- (stamp_stock_dia). This migration makes the balances SEE them and makes the Processing DC
-- name the dia it draws, so a dia's balance nets to zero instead of leaving a phantom:
--
--   1. dc_line_items gains finishing_dia / knitting_dia — the dia a DC line sends.
--   2. The four balance views group by dia too. The two columns are APPENDED LAST so
--      `create or replace view` is legal and positional readers keep working. A NULL dia
--      (yarn, trims, bought cloth, pre-0886 fabric) is one bucket, exactly as before.
--      Every SQL reader of these views SUMS (process_dc_dispatch, grn_edit_posted's
--      negative-lot test), checked against pg_proc on 2026-11-19; no view depends on them.
--   3. process_dc_dispatch writes the line's dia onto its transfer_out / transfer_in rows and,
--      when the line names a dia, refuses more than that dia holds. A line with NO dia is
--      untouched: both values are NULL, so the trigger resolves the dia exactly as before.
--      (Applied AFTER 0884, which also rewrote it — the patch reads the live body, so 0884's
--      changes are kept.)
--   4. process_receipt_post copies its DC line's dia onto the 'issue' at the processor and the
--      'receipt' of what came back. 0886's dc_receipt branch resolves a dia only when the DC
--      sent ONE (and does not filter by item), so a two-dia DC came back with NULL dia; the
--      DC line is the exact answer. A pre-0890 DC line (NULL dia) still falls to the trigger.
--
-- Both functions are patched from their LIVE body (pg_get_functiondef), every anchor asserted
-- to occur exactly once — the 0838 / 0857 idiom — so nothing a peer added since is lost.
-- NOT CHANGED: report_stock_statement* / report_stock_layers* (RETURNS TABLE: drop + recreate
-- of five functions carrying their own permission checks — out of scope for this build).

-- ---------------------------------------------------------------------------
-- 1. The dia a DC line sends
-- ---------------------------------------------------------------------------
alter table public.dc_line_items
  add column if not exists finishing_dia text,
  add column if not exists knitting_dia text;

comment on column public.dc_line_items.finishing_dia is
  'Knitted fabric only: the finished dia of the stock this line sends (0890). NULL = not dia-tracked / any.';
comment on column public.dc_line_items.knitting_dia is
  'Knitted fabric only: the machine (knitting) dia of the stock this line sends (0890). NULL = not dia-tracked / any.';

-- ---------------------------------------------------------------------------
-- 2. Balances by dia (rebuilt from the live definitions of 2026-11-19, dia appended last)
-- ---------------------------------------------------------------------------
create or replace view public.stock_bin_balances
with (security_invoker = true) as
 select store_id,
    bin_id,
    item_id,
    location_id,
    sum(
        case
            when movement_type = any (array['receipt'::text, 'return'::text, 'transfer_in'::text, 'adjust_in'::text]) then quantity
            else - quantity
        end) as quantity,
    min(txn_date) filter (where movement_type = any (array['receipt'::text, 'return'::text, 'transfer_in'::text, 'adjust_in'::text])) as first_in_date,
    max(txn_date) as last_movement_date,
    finishing_dia,
    knitting_dia
   from public.stock_ledger sl
  group by store_id, bin_id, item_id, location_id, finishing_dia, knitting_dia;

create or replace view public.stock_lot_balances
with (security_invoker = true) as
 select location_id,
    store_id,
    bin_id,
    item_id,
    lot_no,
    sum(
        case
            when movement_type = any (array['receipt'::text, 'return'::text, 'transfer_in'::text, 'adjust_in'::text]) then quantity
            else - quantity
        end) as quantity,
    sum(
        case
            when movement_type = any (array['receipt'::text, 'return'::text, 'transfer_in'::text, 'adjust_in'::text]) then coalesce(value, 0::numeric)
            else - coalesce(value, 0::numeric)
        end) as value,
    min(txn_date) filter (where movement_type = any (array['receipt'::text, 'return'::text, 'transfer_in'::text, 'adjust_in'::text])) as first_in_date,
    max(txn_date) as last_movement_date,
    finishing_dia,
    knitting_dia
   from public.stock_ledger sl
  group by location_id, store_id, bin_id, item_id, lot_no, finishing_dia, knitting_dia;

create or replace view public.stock_owner_balances
with (security_invoker = true) as
 select location_id,
    store_id,
    bin_id,
    item_id,
    lot_no,
    garment_order_id,
    iwo_id,
    sum(
        case
            when movement_type = any (array['receipt'::text, 'return'::text, 'transfer_in'::text, 'adjust_in'::text]) then quantity
            else - quantity
        end) as quantity,
    sum(
        case
            when movement_type = any (array['receipt'::text, 'return'::text, 'transfer_in'::text, 'adjust_in'::text]) then coalesce(value, 0::numeric)
            else - coalesce(value, 0::numeric)
        end) as value,
    min(txn_date) filter (where movement_type = any (array['receipt'::text, 'return'::text, 'transfer_in'::text, 'adjust_in'::text])) as first_in_date,
    max(txn_date) as last_movement_date,
    finishing_dia,
    knitting_dia
   from public.stock_ledger sl
  group by location_id, store_id, bin_id, item_id, lot_no, garment_order_id, iwo_id, finishing_dia, knitting_dia;

create or replace view public.fabric_stage_balances
with (security_invoker = true) as
 select l.location_id,
    l.store_id,
    l.bin_id,
    l.item_id,
    l.lot_no,
    l.garment_order_id,
    l.iwo_id,
    l.fabric_stage_id,
    sum(
        case
            when l.movement_type = any (array['receipt'::text, 'return'::text, 'transfer_in'::text, 'adjust_in'::text]) then l.quantity
            else - l.quantity
        end) as qty,
    min(l.txn_date) filter (where l.movement_type = any (array['receipt'::text, 'return'::text, 'transfer_in'::text, 'adjust_in'::text])) as first_in,
    l.finishing_dia,
    l.knitting_dia
   from public.stock_ledger l
     join public.items i on i.id = l.item_id
     join public.categories c on c.id = i.category_id
     join public.config_lookups k on k.id = c.item_class_id and k.code = 'FABRIC'::text
  group by l.location_id, l.store_id, l.bin_id, l.item_id, l.lot_no, l.garment_order_id, l.iwo_id, l.fabric_stage_id,
           l.finishing_dia, l.knitting_dia;

-- ---------------------------------------------------------------------------
-- 3. process_dc_dispatch — the line's dia onto both ledger rows, and a per-dia balance check
-- ---------------------------------------------------------------------------
do $$
declare
  v_def text := pg_get_functiondef('public.process_dc_dispatch(uuid)'::regprocedure);
  v_hits int;
  r record;
begin
  if position('0890:' in v_def) > 0 then
    return; -- already applied
  end if;
  for r in
    select * from (values
      -- a. two locals
      (E'  v_lot text;\n',
       E'  v_lot text;\n  v_fin text;   -- 0890: the dia the line sends\n  v_knit text;\n'),
      -- b. read the line's dia beside its lot
      (E'    v_lot := nullif(upper(btrim(coalesce(l.lot_no, \'\'))), \'\');\n',
       E'    v_lot := nullif(upper(btrim(coalesce(l.lot_no, \'\'))), \'\');\n'
       || E'    v_fin := nullif(upper(btrim(coalesce(l.finishing_dia, \'\'))), \'\');\n'
       || E'    v_knit := nullif(upper(btrim(coalesce(l.knitting_dia, \'\'))), \'\');\n'),
      -- c. a line naming a dia draws from that dia only — checked before the stock moves
      (E'\n    insert into public.stock_ledger\n',
       E'\n    -- 0890: a line that names a dia may take no more than that dia holds — in its lot, else\n'
       || E'    -- its bin, else the whole store. A line with no dia is not checked here (as before).\n'
       || E'    if v_fin is not null or v_knit is not null then\n'
       || E'      select coalesce(sum(b.quantity), 0) into v_have\n'
       || E'        from public.stock_lot_balances b\n'
       || E'       where b.store_id = l.from_store_id\n'
       || E'         and b.item_id = l.item_id\n'
       || E'         and b.finishing_dia is not distinct from v_fin\n'
       || E'         and b.knitting_dia is not distinct from v_knit\n'
       || E'         and case when v_lot is not null then b.lot_no = v_lot and b.bin_id is not distinct from l.bin_id\n'
       || E'                  when l.bin_id is not null then b.bin_id = l.bin_id\n'
       || E'                  else true end;\n'
       || E'      if l.sent_qty > v_have + 0.0005 then\n'
       || E'        raise exception \'%: dia % holds only % here\', coalesce(l.description, \'A line\'),\n'
       || E'          concat_ws(\' / \', \'Fin \' || v_fin, \'Knit \' || v_knit), round(v_have, 3)\n'
       || E'          using errcode = \'P0001\';\n'
       || E'      end if;\n'
       || E'    end if;\n'
       || E'\n    insert into public.stock_ledger\n'),
      -- d. both ledger rows carry it (NULL, NULL = the trigger resolves it, as before)
      (E'       reference_type, reference_id, note, lot_no, garment_order_id, iwo_id)\n    values\n',
       E'       reference_type, reference_id, note, lot_no, garment_order_id, iwo_id, finishing_dia, knitting_dia)\n    values\n'),
      (E'v_lot, v_re, v_iwo),\n',
       E'v_lot, v_re, v_iwo, v_fin, v_knit),\n'),
      (E'v_lot, v_re, v_iwo);\n',
       E'v_lot, v_re, v_iwo, v_fin, v_knit);\n')
    ) t(old_s, new_s)
  loop
    v_hits := (length(v_def) - length(replace(v_def, r.old_s, ''))) / length(r.old_s);
    if v_hits <> 1 then
      raise exception '0890: process_dc_dispatch — anchor found % times, expected once: %', v_hits, r.old_s;
    end if;
    v_def := replace(v_def, r.old_s, r.new_s);
  end loop;
  execute v_def;
end $$;

-- ---------------------------------------------------------------------------
-- 4. process_receipt_post — the DC line's dia on the issue at the processor and on what came back
-- ---------------------------------------------------------------------------
do $$
declare
  v_def text := pg_get_functiondef('public.process_receipt_post(uuid,jsonb,jsonb)'::regprocedure);
  v_hits int;
  r record;
begin
  if position('0890:' in v_def) > 0 then
    return; -- already applied
  end if;
  for r in
    select * from (values
      -- the 'issue' of the input used, at the Processing store
      (E'      (store_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id, note)\n',
       E'      (store_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id, note,\n'
       || E'       finishing_dia, knitting_dia)  -- 0890: the DC line''s dia (NULL = the trigger resolves it)\n'),
      (E'         || case when v_loss > 0 then \' (loss \' || v_loss || \')\' else \'\' end);\n',
       E'         || case when v_loss > 0 then \' (loss \' || v_loss || \')\' else \'\' end,\n'
       || E'       l.finishing_dia, l.knitting_dia);\n'),
      -- the 'receipt' of what came back
      (E'        (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id, note)\n',
       E'        (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id, note,\n'
       || E'         finishing_dia, knitting_dia)\n'),
      (E'         \'Back from \' || coalesce(o.process_type, \'processing\') || \' on \' || coalesce(d.code, \'\'));\n',
       E'         \'Back from \' || coalesce(o.process_type, \'processing\') || \' on \' || coalesce(d.code, \'\'),\n'
       || E'         l.finishing_dia, l.knitting_dia);\n')
    ) t(old_s, new_s)
  loop
    v_hits := (length(v_def) - length(replace(v_def, r.old_s, ''))) / length(r.old_s);
    if v_hits <> 1 then
      raise exception '0890: process_receipt_post — anchor found % times, expected once: %', v_hits, r.old_s;
    end if;
    v_def := replace(v_def, r.old_s, r.new_s);
  end loop;
  execute v_def;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Grants — `create or replace` keeps the ACL, but say it (AGENTS.md "Function grants")
-- ---------------------------------------------------------------------------
revoke all on function public.process_dc_dispatch(uuid) from public, anon;
revoke all on function public.process_receipt_post(uuid, jsonb, jsonb) from public, anon;
