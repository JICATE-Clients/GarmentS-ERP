"use client";

import { useEffect, useState } from "react";
import CompletenessSheet, { type PayDraft } from "./completeness-sheet";
import type { CompletenessKind } from "./completeness-client";
import { loadPersonPayEditor, type PersonPayEditor } from "@/lib/hr/management-pay-actions";

type Loaded = { ok: true; data: PersonPayEditor } | { ok: false; error: string };

/* OPENS AT ONCE, NOT "Loading…" (user 2026-11-28: "when i click every time salary registry it
   should open normal"). The editor mounts only the open page, so each click re-mounted this and
   fetched again. One load per record, kept here: the record starts it when it opens
   (`prefetchPersonPay`), and every later visit to either page reads it straight away. */
const loaded = new Map<string, Loaded>();
const inFlight = new Map<string, Promise<Loaded>>();
const keyOf = (personKind: string, id: string | null) => `${personKind}:${id ?? "new"}`;

export function prefetchPersonPay(personKind: "staff" | "worker", id: string | null): Promise<Loaded> {
  const k = keyOf(personKind, id);
  const have = loaded.get(k);
  if (have) return Promise.resolve(have);
  let p = inFlight.get(k);
  if (!p) {
    p = loadPersonPayEditor(personKind, id).then((r) => {
      loaded.set(k, r);
      inFlight.delete(k);
      return r;
    });
    inFlight.set(k, p);
  }
  return p;
}

/** After a save the stored values changed: the next open reads them fresh. */
export function forgetPersonPay(personKind: "staff" | "worker", id: string | null) {
  loaded.delete(keyOf(personKind, id));
}

/**
 * SALARY REGISTRY / BANK DETAILS INSIDE A MANAGEMENT STAFF RECORD (user 2026-11-28: "for only
 * management staff bring them inside"). Not a copy of either screen's fields — the very form
 * those screens open, shown in the page with no Save of its own: each change goes to
 * `onDraft`, and the record's Save stores it.
 */
export function PersonPayPane({
  kind,
  personKind,
  id,
  onDraft,
  draft,
}: {
  kind: CompletenessKind;
  personKind: "staff" | "worker";
  /** Null for a record not saved yet: the form opens blank. */
  id: string | null;
  onDraft: (d: PayDraft) => void;
  /** What was typed here before leaving the page. The editor mounts only the open page, so
   *  coming back refills the form from this rather than from the database. */
  draft?: PayDraft;
}) {
  const want = keyOf(personKind, id);
  const [state, setState] = useState<{ for: string; r: Loaded } | null>(() => {
    const have = loaded.get(want);
    return have ? { for: want, r: have } : null;
  });

  useEffect(() => {
    if (loaded.has(want)) return;
    let live = true;
    prefetchPersonPay(personKind, id).then((r) => {
      if (live) setState({ for: want, r });
    });
    return () => {
      live = false;
    };
  }, [personKind, id, want]);

  const label = kind === "salary" ? "Salary Registry" : "Bank Details";
  const cur = state?.for === want ? state.r : loaded.get(want);
  if (!cur) return <p className="text-sm text-muted-foreground">Loading {label}…</p>;
  if (!cur.ok) return <p className="text-sm text-danger">{cur.error}</p>;
  const data = cur.data;
  const { banks, allowanceTypes } = data;
  const row = draft ? { ...data.row, salary: draft.salary, account: draft.account, payMode: draft.payMode } : data.row;
  const allowances = draft ? draft.allowances : data.allowances;
  return (
    <CompletenessSheet
      kind={kind}
      row={row}
      banks={banks}
      allowanceTypes={allowanceTypes}
      allowances={allowances}
      onClose={() => {}}
      onDraft={onDraft}
    />
  );
}
