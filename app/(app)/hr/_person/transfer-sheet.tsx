"use client";

import { useEffect, useState, useTransition } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { fmtDate } from "@/lib/format";
import {
  listTransfers,
  myTransferUnits,
  transferPeople,
  type TransferKind,
  type TransferRow,
} from "@/lib/hr/transfer-actions";

/** Today in IST as YYYY-MM-DD — the date box's default. */
const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

/**
 * TRANSFER TO ANOTHER UNIT (user 2026-11-23) — for one person (the record's Transfer
 * button) or many (ticked on the Staff / Workers list). Pick the unit, the date and a
 * reason; `transferPeople` checks the caller may open both units, moves them and logs each
 * move. A small sub-detail sheet (AGENTS.md ▸ "A sub-detail Sheet's size").
 */
export function TransferSheet({
  kind,
  people,
  onClose,
  onDone,
}: {
  kind: TransferKind;
  /** Who is moving, with the unit they are in now (to leave out of the choices). */
  people: { id: string; name: string; locationId: string | null }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { success, error } = useToast();
  const [busy, start] = useTransition();
  const [units, setUnits] = useState<{ id: string; name: string }[] | null>(null);
  const [to, setTo] = useState("");
  const [date, setDate] = useState(todayIst);
  const [reason, setReason] = useState("");

  useEffect(() => {
    let live = true;
    myTransferUnits().then((u) => live && setUnits(u));
    return () => {
      live = false;
    };
  }, []);

  // A unit every one of them is already in is no move at all.
  const fromIds = new Set(people.map((p) => p.locationId));
  const choices = (units ?? []).filter((u) => !(fromIds.size === 1 && fromIds.has(u.id)));
  const nameOf = (id: string | null) => units?.find((u) => u.id === id)?.name ?? "—";
  const one = people.length === 1;

  const save = () =>
    start(async () => {
      const r = await transferPeople({ kind, ids: people.map((p) => p.id), toLocationId: to, effectiveDate: date, reason });
      if (!r.ok) return error(r.error);
      const unit = units?.find((u) => u.id === to)?.name ?? "the new unit";
      success(
        one
          ? `${people[0].name} moved to ${unit}.`
          : `${r.moved} moved to ${unit}${r.skipped ? ` · ${r.skipped} already there` : ""}.`,
      );
      onDone();
    });

  return (
    <Sheet
      open
      size="sm"
      alignToPane
      onClose={() => !busy && onClose()}
      title={one ? `Transfer ${people[0].name}` : `Transfer ${people.length} ${kind === "staff" ? "staff" : "workers"}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !to || !reason.trim() || !date} onClick={save}>
            {busy ? "Moving…" : one ? "Transfer" : `Transfer ${people.length}`}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {one ? (
            <>
              Now in <b className="text-foreground">{nameOf(people[0].locationId)}</b>. After the move they show only under
              the new unit, and the move is kept in their history.
            </>
          ) : (
            <>
              {people
                .slice(0, 6)
                .map((p) => p.name)
                .join(", ")}
              {people.length > 6 ? ` and ${people.length - 6} more` : ""}. After the move they show only under the new unit.
            </>
          )}
        </p>
        <Field label="Move to" required htmlFor="tr-to">
          <Select id="tr-to" value={to} onChange={(e) => setTo(e.target.value)} disabled={!units}>
            <option value="">{units ? "" : "Loading units…"}</option>
            {choices.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="From date" required htmlFor="tr-date">
          <Input id="tr-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Reason" required htmlFor="tr-reason">
          <Input
            id="tr-reason"
            placeholder="Why are they moving?"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        {units && choices.length === 0 && (
          <p className="rounded-control bg-warning/10 px-3 py-2 text-xs text-warning">
            You are allocated to no other unit, so there is nowhere to move them. Ask the Admin to give you the unit in
            Users &amp; Access.
          </p>
        )}
      </div>
    </Sheet>
  );
}

/** A person's moves between units, newest first — under Location on their record. */
export function TransferHistory({ kind, id, refreshKey }: { kind: TransferKind; id: string; refreshKey?: number }) {
  const [rows, setRows] = useState<TransferRow[] | null>(null);
  useEffect(() => {
    let live = true;
    listTransfers(kind, id).then((r) => live && setRows(r));
    return () => {
      live = false;
    };
  }, [kind, id, refreshKey]);
  if (!rows?.length) return null;
  return (
    <div data-full-row className="space-y-1.5">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Transfer history</h4>
      <ul className="divide-y divide-border rounded-control border border-border bg-surface text-sm">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2">
            <span className="tabular-nums text-muted-foreground">{fmtDate(r.effectiveDate)}</span>
            <span className="font-medium">{r.from}</span>
            <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden />
            <span className="font-medium">{r.to}</span>
            <span className="w-full text-xs text-muted-foreground">
              {r.reason}
              {r.by ? ` · by ${r.by}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
