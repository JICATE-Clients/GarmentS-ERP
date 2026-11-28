"use client";

import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type RefObject,
} from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RowIconAction } from "@/components/ui/row-actions";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { DataTable, type Column } from "@/components/ui/data-table";
import { PersonCell } from "@/components/ui/person-avatar";
import { useToast } from "@/components/ui/toast";
import { fmtMoney } from "@/lib/format";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { usePageSize } from "@/lib/page-size";
import {
  saveBulkAllowances,
  type BulkAllowanceChange,
} from "@/lib/hr/allowance-bulk-actions";

export type BulkPerson = {
  kind: "staff" | "worker";
  id: string;
  code: string | null;
  name: string;
  department: string | null;
};
export type BulkLine = { amount: number; basis: "day" | "month" };
type Basis = "day" | "month";
type Edit = { amount: string; basis: Basis };
type Who = "all" | "staff" | "worker";

const keyOf = (p: { kind: string; id: string }) => `${p.kind}:${p.id}`;
const NO_DEPT = "__none__";

/**
 * PAY ▸ AMENDMENTS ▸ ALLOWANCES — ONE ALLOWANCE, EVERYONE AT ONCE (user 2026-11-28: "they can't go
 * individually every people salary registry and add them an allowance … edit individual, all at
 * once same value, or dept wise").
 *
 * Pick the allowance (Pay Setup's Allowance Types). Every staff member and worker is listed with
 * what they get today. Three ways to change it, all on one screen:
 *  - one person — type in their row;
 *  - everyone — "Set for all shown";
 *  - a department (or only staff / only workers, or a name) — narrow the list first, then the
 *    same button applies to exactly the people shown.
 * Nothing is written until Save; the rows read and write the same lines as Salary Registry.
 */
/** A ₹ drawn inside the box, so an EMPTY amount box still says what it is for (user 2026-11-28,
 *  screenshot 155545). Not a placeholder: those are off app-wide (lib/ui/placeholders.ts). */
function Rupee({ children }: { children: React.ReactNode }) {
  return (
    <span className="relative inline-block">
      <span
        aria-hidden
        className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-sm text-muted-foreground"
      >
        ₹
      </span>
      {children}
    </span>
  );
}

/**
 * WHOLE ROWS ONLY (user 2026-11-28: "only 6 people … exactly 6, no half row"). The list's card is
 * sized to the screen's height, so its scroll area usually ends part-way through a person. This
 * caps that area at the last FULL row; what is left becomes plain space under it, as on a short
 * page. Re-measured whenever the card or the rows change size. Desktop only — on a phone the
 * people are cards that scroll with the page.
 */
function useWholeRows(wrapRef: RefObject<HTMLDivElement | null>, key: unknown) {
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const card = wrap?.querySelector<HTMLElement>("[data-table-frame]");
    const body = card?.firstElementChild as HTMLElement | null | undefined;
    if (!card || !body) return;
    const fit = () => {
      body.style.maxHeight = "";
      if (!window.matchMedia("(min-width: 768px)").matches) return;
      const head =
        body.querySelector("thead")?.getBoundingClientRect().height ?? 0;
      const row =
        body.querySelector("tbody tr")?.getBoundingClientRect().height ?? 0;
      const bar =
        card.lastElementChild !== body
          ? (card.lastElementChild as HTMLElement).offsetHeight
          : 0;
      const room = card.clientHeight - bar;
      const table = body.scrollHeight;
      if (!row || table <= room) return; // everything already fits: nothing is cut
      const whole = Math.max(1, Math.floor((room - head) / row));
      body.style.maxHeight = `${Math.ceil(head + whole * row)}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(card);
    return () => {
      ro.disconnect();
      body.style.maxHeight = "";
    };
  }, [wrapRef, key]);
}

export function AllowanceBulk({
  people,
  allowanceTypes,
  current,
  canEdit,
}: {
  people: BulkPerson[];
  allowanceTypes: { id: string; name: string }[];
  /** allowance id → person key → their active line */
  current: Record<string, Record<string, BulkLine>>;
  canEdit: boolean;
}) {
  const router = useRouter();
  const { success, error } = useToast();
  const [isPending, startTransition] = useTransition();

  const [allowanceId, setAllowanceId] = useState(allowanceTypes[0]?.id ?? "");
  // Edits survive switching allowance: keyed by allowance then person.
  const [edits, setEdits] = useState<Record<string, Record<string, Edit>>>({});
  const [q, setQ] = useState("");
  const [who, setWho] = useState<Who>("all");
  const [dept, setDept] = useState("");
  const [bulkAmount, setBulkAmount] = useState("");
  const [bulkBasis, setBulkBasis] = useState<Basis>("month");

  const departments = useMemo(
    () =>
      [
        ...new Set(
          people.map((p) => p.department).filter((d): d is string => !!d),
        ),
      ].sort(),
    [people],
  );

  const base = current[allowanceId] ?? {};
  const mine = edits[allowanceId] ?? {};
  const valueOf = (p: BulkPerson): Edit => {
    const e = mine[keyOf(p)];
    if (e) return e;
    const b = base[keyOf(p)];
    return b
      ? { amount: String(b.amount), basis: b.basis }
      : { amount: "", basis: "month" };
  };
  /** A person's edit differs from what is stored. */
  const isChanged = (aid: string, k: string, e: Edit) => {
    const b = current[aid]?.[k];
    const amt = e.amount.trim() === "" ? null : Number(e.amount);
    if (!b) return amt != null && amt > 0;
    return amt == null || amt !== b.amount || e.basis !== b.basis;
  };

  const changes: BulkAllowanceChange[] = [];
  for (const [aid, byPerson] of Object.entries(edits))
    for (const [k, e] of Object.entries(byPerson)) {
      if (!isChanged(aid, k, e)) continue;
      const p = people.find((x) => keyOf(x) === k);
      if (!p) continue;
      const amt = e.amount.trim() === "" ? null : Number(e.amount);
      changes.push({
        allowance_id: aid,
        kind: p.kind,
        id: p.id,
        name: p.name,
        amount: amt === 0 ? null : amt,
        basis: e.basis,
      });
    }
  const dirty = changes.length > 0;
  // The list draws its Rows / Prev / Next bar only past one page; Save rides in it then.
  const [pageSize] = usePageSize();
  useUnsavedGuard(dirty || isPending);

  const shown = people.filter(
    (p) =>
      (who === "all" || p.kind === who) &&
      (!dept || (dept === NO_DEPT ? !p.department : p.department === dept)) &&
      (!q.trim() ||
        p.name.toUpperCase().includes(q.trim().toUpperCase()) ||
        (p.code ?? "").toUpperCase().includes(q.trim().toUpperCase())),
  );
  const inBar = shown.length > pageSize;
  const listRef = useRef<HTMLDivElement>(null);
  useWholeRows(listRef, `${shown.length}:${pageSize}:${allowanceId}`);

  const put = (list: BulkPerson[], next: (p: BulkPerson) => Edit) =>
    setEdits((all) => {
      const cur = { ...(all[allowanceId] ?? {}) };
      for (const p of list) cur[keyOf(p)] = next(p);
      return { ...all, [allowanceId]: cur };
    });

  const applyBulk = () => {
    if (bulkAmount.trim() === "" || !(Number(bulkAmount) >= 0)) {
      error("Type the amount to set first.");
      return;
    }
    put(shown, () => ({ amount: bulkAmount, basis: bulkBasis }));
  };

  const save = () =>
    startTransition(async () => {
      const r = await saveBulkAllowances(changes);
      if (!r.ok) {
        error(r.error);
        return;
      }
      success(
        `Saved — ${r.saved} ${r.saved === 1 ? "person" : "people"} updated.`,
      );
      setEdits({});
      router.refresh();
    });

  /* COLUMNS SHARE THE WIDTH (user 2026-11-28: first "name and code in between space shrink it",
     then "these columns share the remaining space … more clean and neat"). Fixed shares of the
     table, so no column leaves a wide gap and no blank strip is left after the icons:
     Name 24 · Code 10 · Department 13 · Now 12 · Amount 15 · Per 15 · Remove 11 = 100%. */
  const columns: Column<BulkPerson>[] = [
    {
      className: "w-[24%] whitespace-nowrap",
      header: "Name",
      cell: (p) => (
        <PersonCell name={p.name} person={keyOf(p)}>
          <span className="text-sm">{p.name}</span>
        </PersonCell>
      ),
    },
    {
      className: "w-[10%] whitespace-nowrap",
      header: "Code",
      cell: (p) => <span className="font-mono text-xs">{p.code ?? "—"}</span>,
    },
    {
      className: "w-[13%] whitespace-nowrap",
      header: "Department",
      cell: (p) => <span className="text-sm">{p.department ?? "—"}</span>,
    },
    {
      className: "w-[12%] whitespace-nowrap",
      header: "Now",
      align: "right",
      cell: (p) => {
        const b = base[keyOf(p)];
        return (
          <span className="tabular-nums text-sm">
            {b
              ? `${fmtMoney(b.amount)} / ${b.basis === "day" ? "day" : "month"}`
              : "—"}
          </span>
        );
      },
    },
    {
      className: "w-[15%] whitespace-nowrap",
      header: "Amount",
      align: "right",
      cell: (p) => {
        const v = valueOf(p);
        const changed = isChanged(allowanceId, keyOf(p), v);
        return (
          <Rupee>
            <Input
              type="number"
              min="0"
              step="0.01"
              decimals={2}
              disabled={!canEdit}
              value={v.amount}
              onChange={(e) =>
                put([p], () => ({ ...v, amount: e.target.value }))
              }
              aria-label={`Amount for ${p.name}`}
              className={
                changed
                  ? "w-32 border-warning pl-6 text-right"
                  : "w-32 pl-6 text-right"
              }
            />
          </Rupee>
        );
      },
    },
    {
      className: "w-[15%] whitespace-nowrap",
      header: "Per",
      cell: (p) => {
        const v = valueOf(p);
        return (
          <Select
            className="w-32"
            disabled={!canEdit}
            value={v.basis}
            onChange={(e) =>
              put([p], () => ({ ...v, basis: e.target.value as Basis }))
            }
            aria-label={`Per for ${p.name}`}
          >
            <option value="month">Per Month</option>
            <option value="day">Per Day</option>
          </Select>
        );
      },
    },
    {
      /* ONE PERSON: remove from their own row (user 2026-11-28). No Edit icon — the Amount and Per boxes
         are typed into directly ("this edit symbol no need"). Remove empties the Amount — this allowance only, saved on Save like everything else. */
      header: "",
      className: "w-[11%]",
      cell: (p) => {
        const v = valueOf(p);
        const none = canEdit ? null : "You can view pay, not change it.";
        return (
          <div className="flex gap-1">
            <RowIconAction
              label="Remove"
              name={p.name}
              icon={Trash2}
              danger
              disabledReason={
                none ?? (v.amount.trim() === "" ? "Nothing to remove." : null)
              }
              onClick={() => put([p], () => ({ amount: "", basis: "month" }))}
            />
          </div>
        );
      },
    },
  ];

  if (allowanceTypes.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        No allowance types yet — add them in Pay ▸ Pay Setup ▸ Allowance Types
        first.
      </p>
    );

  return (
    <div className="space-y-3" data-focus-scope="">
      {/* Which allowance, and who to show. */}
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-0.5">
          <span className="text-xs font-medium text-muted-foreground">
            Staff / Workers
          </span>
          <Select
            className="h-9 w-48"
            value={who}
            onChange={(e) => setWho(e.target.value as Who)}
            aria-label="Staff or workers"
          >
            <option value="all">Staff &amp; Workers</option>
            <option value="staff">Staff only</option>
            <option value="worker">Workers only</option>
          </Select>
        </label>
        <label className="grid gap-0.5">
          <span className="text-xs font-medium text-muted-foreground">
            Allowance
          </span>
          <Select
            className="h-9 w-56"
            value={allowanceId}
            onChange={(e) => setAllowanceId(e.target.value)}
            aria-label="Allowance"
          >
            {allowanceTypes.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="grid gap-0.5">
          <span className="text-xs font-medium text-muted-foreground">
            Department
          </span>
          <Select
            className="h-9 w-56"
            value={dept}
            onChange={(e) => setDept(e.target.value)}
            aria-label="Department"
          >
            <option value="">All departments</option>
            {departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
            <option value={NO_DEPT}>No department</option>
          </Select>
        </label>
        <label className="grid gap-0.5">
          <span className="text-xs font-medium text-muted-foreground">
            Search
          </span>
          {/* `type="search"`: a query is not a stored value, so CAPITALS exempts it. */}
          <Input
            type="search"
            className="h-9 w-56"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Name or code"
            aria-label="Search name or code"
          />
        </label>
      </div>

      {/* Everyone shown at once — all, a department, staff or workers, whatever the list holds. */}
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface-muted px-3 py-2">
          <span className="text-sm font-medium">
            Set for all {shown.length} shown:
          </span>
          <Rupee>
            <Input
              type="number"
              min="0"
              step="0.01"
              decimals={2}
              className="h-9 w-32 pl-6 text-right"
              value={bulkAmount}
              onChange={(e) => setBulkAmount(e.target.value)}
              aria-label="Amount for everyone shown"
            />
          </Rupee>
          <Select
            className="h-9 w-36"
            value={bulkBasis}
            onChange={(e) => setBulkBasis(e.target.value as Basis)}
            aria-label="Per, for everyone shown"
          >
            <option value="month">Per Month</option>
            <option value="day">Per Day</option>
          </Select>
          <Button
            variant="outline"
            onClick={applyBulk}
            disabled={shown.length === 0}
          >
            Apply to {shown.length}
          </Button>
          {/* Take THIS allowance off everyone shown — same look as Apply (user 2026-11-28: "how can i
              remove them … make the button look like other button"). Saved only on Save. */}
          <Button
            variant="outline"
            onClick={() => put(shown, () => ({ amount: "", basis: "month" }))}
            disabled={shown.length === 0}
          >
            Remove from {shown.length}
          </Button>
        </div>
      )}

      {/* SAVE INSIDE THE LIST'S OWN BOTTOM BAR, between Rows and Prev / Next (user 2026-11-28:
          screenshot 160943 "fix this", then 161224 "move this a little lower so 6 people fit").
          A paged list stretches to the pane's bottom and runs through its bottom padding with a
          negative margin (data-table-frame.tsx `bleed`), so a row placed after it slid up over
          Prev / Next — and one placed clear of it cost a row of people. Here it takes no height:
          the list keeps its designed bleed (screenshot 161502: giving the padding back left the
          card open-bottomed and 24px short), and the group sits in the empty middle of the pager
          bar. The card's negative margin passes through this wrapper, so the wrapper's bottom IS the
          card's bottom (measured): 6px up centres a 36px Save on the bar's 32px Prev / Next. Only while that bar is drawn (more than one page) and on
          desktop; otherwise it follows the list as an ordinary row. */}
      <div ref={listRef} className={inBar ? "relative" : undefined}>
        <DataTable
          columns={columns}
          rows={shown}
          getKey={keyOf}
          empty="Nobody matches these filters."
        />
        {canEdit && (
          <div
            className={
              inBar
                ? "mt-3 flex items-center justify-end gap-2 md:absolute md:bottom-1.5 md:left-1/2 md:mt-0 md:-translate-x-1/2"
                : "mt-3 flex items-center justify-end gap-2"
            }
          >
            {dirty && (
              <span className="whitespace-nowrap text-sm text-muted-foreground">
                {changes.length} unsaved{" "}
                {changes.length === 1 ? "change" : "changes"}
              </span>
            )}
            <Button
              variant="outline"
              onClick={() => setEdits({})}
              disabled={!dirty || isPending}
            >
              Cancel
            </Button>
            <Button onClick={save} disabled={!dirty || isPending}>
              {isPending ? "Saving…" : "Save"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
