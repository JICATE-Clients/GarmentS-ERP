"use client";

import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { DataPicker, type ManageConfig } from "@/components/ui/data-picker";
import { createHrBank, deleteHrBank, updateHrBank } from "@/lib/hr/hr-bank-actions";
import { Field, FieldGrid } from "@/components/ui/field";
import { Tabs } from "@/components/ui/tabs";
import { DetailSection } from "@/components/masters/detail-section";
import { useToast } from "@/components/ui/toast";
import {
  saveBankDetails,
  saveSalaryAllowances,
  saveSalaryRegistry,
} from "@/lib/hr/completeness-actions";
import {
  PAY_MODES,
  AC_TYPES,
  BANK_ACCOUNT_TYPES,
  STATUTORY_STATUSES,
  type StatutoryStatus,
} from "@/lib/hr/types";
import type {
  AccountValues,
  PersonCompleteness,
  SalaryValues,
} from "@/lib/hr/completeness-types";
import type { CompletenessKind } from "./completeness-client";

/**
 * FILLING IN A SALARY REGISTRY / BANK ACCOUNT WITHOUT LEAVING THE LIST
 * (client 2026-09-12: "from here itself i wanna fill up the details").
 *
 * A `Sheet` rather than a route: the operator is working THROUGH a list, and a
 * sheet returns them to their place in it. `MasterFullScreen` is the shape for a
 * record with sections; this is one pane of one, opened per row.
 *
 * ## IT WRITES THE SAME COLUMNS THE RECORD DOES
 *
 * Not a copy of the record's fields — the same ones, through server actions
 * whose schemas are `pick`ed from `personInput` and `staffBankAccountInput`. So
 * the money coercion, the IFSC regex and the Yes/No/Exempted vocabulary are one
 * definition with one place to change them.
 */
/**
 * THE FIELD TABS, TIDY (user 2026-11-26, screenshot 161825: "shrink the gaps and small down
 * the lines"). At full width a label sat ~12rem from its line and each line ran ~30rem, so
 * four figures spread across the whole sheet. Here: a label column just wide enough for
 * "Date of Leaving :" (8rem), a 13rem line right after it, the two columns 2.5rem apart and
 * rows 0.75rem apart. Classes on the pane rather than globals.css, so it shows at once.
 */
const TIGHT_PANE =
  "max-w-[46rem] [&_[data-field-grid]]:!gap-x-10 [&_[data-field-grid]]:!gap-y-3 " +
  // Every label column is the pane's LONGEST label, measured (`AlignedPane`): each line starts
  // at the same place, right after the longest label (user 2026-11-28: "so much space in
  // between the field name and lines", then "every line should start from same place").
  "[&_[data-field]:has(>[data-field-label])]:!grid-cols-[var(--label-w,8rem)_minmax(0,13rem)] " +
  "[&_[data-field]:has(>[data-field-label])]:!gap-x-2";

/**
 * A field pane whose label column is exactly as wide as its longest label. CSS cannot size one
 * column across fields that each own a grid, so the widest label is measured and handed to
 * them all as `--label-w`; re-measured when the pane's content changes (a tab, a field).
 */
function AlignedPane({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pane = ref.current;
    if (!pane) return;
    const measure = () => {
      const range = document.createRange();
      let widest = 0;
      pane.querySelectorAll<HTMLElement>("[data-field-label]").forEach((l) => {
        range.selectNodeContents(l);
        widest = Math.max(widest, range.getBoundingClientRect().width);
      });
      // + the " :" the lines style draws after every label (a pseudo-element, not measured).
      const w = widest > 0 ? `${Math.ceil(widest) + 14}px` : "";
      if (w && pane.style.getPropertyValue("--label-w") !== w) pane.style.setProperty("--label-w", w);
    };
    measure();
    const mo = new MutationObserver(measure);
    mo.observe(pane, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  return (
    <div ref={ref} data-field-style="lines" data-compact-lines className={TIGHT_PANE}>
      {children}
    </div>
  );
}

/** What the form holds, handed to a record that saves it (see `onDraft`). */
export type PayDraft = {
  salary: SalaryValues;
  allowances: { allowance_id: string; amount: number; rate_basis: "day" | "month" }[];
  payMode: string;
  account: AccountValues;
};

function BankSection({ inline, children }: { inline: boolean; children: React.ReactNode }) {
  // Inside a record the page already says Bank Details: no section heading, not even its bar.
  if (inline) return <>{children}</>;
  return (
    <DetailSection label="Bank Account" frameless className="[--sec-on:#0d9488]">
      {children}
    </DetailSection>
  );
}

export default function CompletenessSheet({
  kind,
  row,
  banks,
  allowanceTypes = [],
  allowances = [],
  onClose,
  onDraft,
}: {
  kind: CompletenessKind;
  row: PersonCompleteness;
  /** HR's own bank names (0947), maintained from the Bank dropdown itself. */
  banks: { id: string; name: string; inactive?: boolean }[];
  allowanceTypes?: { id: string; name: string; inactive: boolean }[];
  allowances?: { allowance_id: string; amount: number; rate_basis: "day" | "month" }[];
  onClose: () => void;
  /**
   * INSIDE A MANAGEMENT STAFF RECORD (user 2026-11-28: "for only management staff bring them
   * inside"). Given this, the form renders in the page with no Save or Cancel of its own:
   * every change is handed up, and the record's Save stores it.
   */
  onDraft?: (d: PayDraft) => void;
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, startTransition] = useTransition();
  const [salary, setSalary] = useState<SalaryValues>(row.salary);
  // A/c Type starts as Salary (user 2026-11-27: "account type can be salary account default");
  // a type already saved stays. The save does not count it as an account on its own.
  /* THE BANK LIST IS HR'S OWN (0947, user 2026-11-27: "it is bringing something from master,
     not needed here … + button, they can add themselves the bank names, if they want delete
     also"). Kept locally so an added / renamed / deleted name shows at once; router.refresh()
     reconciles. A name switched off stays on the account already holding it, greyed. */
  const [bankList, setBankList] = useState(banks);
  const bankRows = bankList.map((b) => ({ id: b.id, label: b.name, inactive: !!b.inactive }));
  const bankManage: ManageConfig = {
    canCreate: true,
    canEdit: true,
    canDelete: true,
    dupCheck: { table: "hr_banks" },
    onCreate: (d) => createHrBank(d.name),
    onUpdate: (id, d) => updateHrBank(id, d.name),
    onDelete: (id) => deleteHrBank(id),
    onCreated: (id, d) => {
      setBankList((xs) => [...xs, { id, name: d.name.trim().toUpperCase(), inactive: false }]);
      router.refresh();
    },
    onUpdated: (id, d) => {
      setBankList((xs) => xs.map((b) => (b.id === id ? { ...b, name: d.name.trim().toUpperCase() } : b)));
      router.refresh();
    },
    onDeleted: (id, inactive) => {
      setBankList((xs) => (inactive ? xs.map((b) => (b.id === id ? { ...b, inactive: true } : b)) : xs.filter((b) => b.id !== id)));
      router.refresh();
    },
    draftOf: (r) => ({ code: "", name: bankList.find((b) => b.id === r.id)?.name ?? "" }),
  };
  /* OWN BANK IS STATE BANK OF INDIA (user 2026-11-28: "if select bank type own bank, in bank
     name STATE BANK OF INDIA should show default"). Found by NAME in HR's own bank list, so it
     follows the row if it is ever re-created. A default, not evidence of an account: see
     `withoutDefaults`. */
  const ownBankId = banks.find((b) => b.name.trim().toUpperCase() === "STATE BANK OF INDIA")?.id ?? null;
  const [account, setAccount] = useState<AccountValues>(() => {
    const bank_type = row.account.bank_type || "Own Bank"; // user 2026-11-27: "default bank could be own bank"
    return {
      ...row.account,
      ac_type: row.account.ac_type || "Salary",
      bank_type,
      hr_bank_id: row.account.hr_bank_id || (bank_type === "Own Bank" ? ownBankId : null),
    };
  });
  /** The pre-filled Bank on an account nobody typed (no A/c No, IFSC or Branch) is the
   *  default speaking, not an account — it must not create a bank-account row on Save. */
  const withoutDefaults = (a: AccountValues): AccountValues =>
    !a.ac_no?.trim() && !a.ifsc_code?.trim() && !a.branch?.trim() && a.hr_bank_id === ownBankId && !row.account.hr_bank_id
      ? { ...a, hr_bank_id: null }
      : a;
  const [payMode, setPayMode] = useState<string>(row.payMode ?? "Bank"); // Bank by default (user 2026-11-27); a saved Cash stays

  /* THE ALLOWANCES TAB (user 2026-11-26): one line per allowance this person draws, the
     type picked from Pay Setup's Allowance Types. Opens with a blank line ready to type
     (AGENTS.md "Editable sub-tables open with a row"); a line with no type is not saved. */
  type AllowanceLine = { key: string; allowance_id: string; rate_basis: "day" | "month"; amount: string };
  const lineKey = () => Math.random().toString(36).slice(2);
  const blankLine = (): AllowanceLine => ({ key: lineKey(), allowance_id: "", rate_basis: "month", amount: "" });
  const [lines, setLines] = useState<AllowanceLine[]>(() =>
    allowances.length
      ? allowances.map((a) => ({
          key: lineKey(),
          allowance_id: a.allowance_id,
          rate_basis: a.rate_basis,
          amount: a.amount ? String(a.amount) : "",
        }))
      : [blankLine()],
  );
  useEffect(() => {
    onDraft?.({
      salary,
      allowances: lines
        .filter((l) => l.allowance_id)
        .map((l) => ({ allowance_id: l.allowance_id, amount: Number(l.amount || 0), rate_basis: l.rate_basis })),
      payMode,
      account: withoutDefaults(account),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- withoutDefaults reads only props
  }, [onDraft, salary, lines, payMode, account]);
  const setLine = (key: string, patch: Partial<AllowanceLine>) =>
    setLines((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  const isSalary = kind === "salary";
  const setS = (patch: Partial<SalaryValues>) =>
    setSalary((v) => ({ ...v, ...patch }));
  const setA = (patch: Partial<AccountValues>) =>
    setAccount((v) => ({ ...v, ...patch }));

  function save() {
    startTransition(async () => {
      let r = isSalary
        ? await saveSalaryRegistry(row.kind, row.id, salary)
        : await saveBankDetails(
            row.kind,
            row.id,
            { pay_mode: payMode as (typeof PAY_MODES)[number] },
            withoutDefaults(account),
          );
      if (r.ok && isSalary) {
        r = await saveSalaryAllowances(
          row.kind,
          row.id,
          row.name,
          lines
            .filter((l) => l.allowance_id)
            .map((l) => ({ allowance_id: l.allowance_id, amount: Number(l.amount || 0), rate_basis: l.rate_basis })),
        );
      }
      if (r.ok) {
        success(isSalary ? "Salary registry saved." : "Bank details saved.");
        onClose();
        // The list is server-rendered, so the new value and the recomputed
        // pending count come from the same query that drew the row.
        router.refresh();
      } else {
        toastError(r.error);
      }
    });
  }

  /**
   * A money box shows BLANK at zero, not "0".
   *
   * The same call the record editor's `MoneyField` makes, and for the reason
   * recorded there: a column default rendered as a figure reads as one somebody
   * entered (client 2026-09-09, "why evrwhere this 0 is showing").
   */
  const money = (label: string, key: keyof SalaryValues, id: string) => (
    <Field label={label} size="sm" htmlFor={id}>
      <Input
        id={id}
        type="number"
        min={0}
        step="0.01"
        decimals={2}
        value={(salary[key] as number) === 0 ? "" : String(salary[key])}
        onChange={(e) =>
          setS({ [key]: Number(e.target.value || 0) } as Partial<SalaryValues>)
        }
      />
    </Field>
  );


  const text = (
    label: string,
    key: keyof SalaryValues,
    id: string,
    size: "sm" | "md" = "sm",
  ) => (
    <Field label={label} size={size} htmlFor={id}>
      <Input
        id={id}
        value={(salary[key] as string | null) ?? ""}
        onChange={(e) =>
          setS({ [key]: e.target.value } as Partial<SalaryValues>)
        }
      />
    </Field>
  );

  const date = (label: string, key: keyof SalaryValues, id: string) => (
    <Field label={label} size="sm" htmlFor={id}>
      <Input
        id={id}
        type="date"
        value={(salary[key] as string | null) ?? ""}
        onChange={(e) =>
          setS({ [key]: e.target.value || null } as Partial<SalaryValues>)
        }
      />
    </Field>
  );

  const status = (
    label: string,
    key: "esi_status" | "pf_status",
    id: string,
  ) => (
    <Field label={label} size="sm" htmlFor={id}>
      <Select
        id={id}
        value={salary[key]}
        onChange={(e) => setS({ [key]: e.target.value as StatutoryStatus })}
      >
        {STATUTORY_STATUSES.map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </Select>
    </Field>
  );

  const body = (
    <div
      data-compact-lines
      className="space-y-4 [&_[role=tablist]]:!gap-8 [&_[role=tablist]]:!mb-4"
    >
      {isSalary ? (
        <div className="space-y-4">
          {/* FOUR TABS, NOT FOUR PANELS (user 2026-11-26, screenshot 114344: the New Staff
              inner tabs, "first pay actual, pf details, then esi, then pay statutory"). One
              section on screen at a time, so the editor never scrolls; every field stays in
              the form state, so Save still writes all four. */}
          <Tabs
            defaultKey="actual"
            items={[
              {
                key: "actual",
                label: "Pay",
                content: (
                  /* ACTUAL AND STATUTORY IN ONE PLACE (user 2026-11-28: "make pay actual and pay
                     stat in same place not separately"). Each heading a tinted band with an edge, so it
                     belongs to its column rather than hanging above it (same day). Side by side — the same four figures
                     under each heading, so a row reads Actual against Statutory; one label
                     width across both (AlignedPane). */
                  <AlignedPane>
                  <div className="grid gap-x-10 gap-y-3 md:grid-cols-2">
                    <div className="space-y-2">
                      <div className="rounded-sm border-l-[3px] border-primary bg-primary/10 px-2.5 py-1.5 text-xs font-semibold uppercase tracking-wide text-primary">Pay - Actual</div>
                      <FieldGrid>
                        {money("Gross Salary", "act_gross", "sr-act-gross")}
                        {money("Basic", "act_basic", "sr-act-basic")}
                        {money("DA", "act_da", "sr-act-da")}
                        {money("HRA", "act_hra", "sr-act-hra")}
                      </FieldGrid>
                    </div>
                    <div className="space-y-2">
                      <div className="rounded-sm border-l-[3px] border-primary bg-primary/10 px-2.5 py-1.5 text-xs font-semibold uppercase tracking-wide text-primary">Pay - Statutory</div>
                      <FieldGrid>
                        {money("Gross Salary", "stat_gross", "sr-stat-gross")}
                        {money("Basic", "stat_basic", "sr-stat-basic")}
                        {money("DA", "stat_da", "sr-stat-da")}
                        {money("HRA", "stat_hra", "sr-stat-hra")}
                      </FieldGrid>
                    </div>
                  </div>
                  </AlignedPane>
                ),
              },
              {
                key: "allowances",
                label: "Allowances",
                content: (
                  /* THE SAME UNDERLINE LOOK AS PAY - ACTUAL, NOT A BOXED GRID (user 2026-11-26:
                     "why this whole box thing, remove it … normal like pay actual"). One line per
                     allowance — Allowance · Per · Amount — under one row of captions. A select
                     under the lines style keeps its arrow on screen, which the grid's
                     spreadsheet cells showed only on hover. Hand-rolled, so it carries the
                     contract markers itself: data-grid-row, data-row-remove (Ctrl+Del),
                     data-row-add; and a type another line holds is greyed (pick once). */
                  <div data-field-style="lines" data-compact-lines className="w-fit max-w-full space-y-3 overflow-x-auto">
                    {lines.map((l, i) => {
                      const usedElsewhere = new Set(
                        lines.filter((x) => x.key !== l.key && x.allowance_id).map((x) => x.allowance_id),
                      );
                      return (
                        <div
                          key={l.key}
                          data-grid-row
                          // Each control FILLS its column (the lines style caps a field at 75%), so it
                          // sits exactly under its caption; set here, not in globals.css.
                          // LABEL BESIDE ITS LINE, as on Pay - Actual (user 2026-11-26: "near to the name
                          // itself the line and dropdown should come"): "Allowance : ____ ⌄".
                          // CLOSE TOGETHER (user 2026-11-28, screenshot 123242): the label tracks were `auto`, and an
                          // auto track STRETCHES to take a grid's spare width, so each label stood far from
                          // the field before it. `max-content` + `w-fit` keep every label against its line.
                          // Per is 9.5rem: in capitals "PER MONTH" ran into its arrow at 8.5rem. Tightened again the
                          // same day ("bring them more close"): 6px between a label and its line, 14px
                          // between one field and the next label, Allowance 13rem. A dropdown's WRAPPER (line + ▼) is
                          // capped at 75% by the lines style, which left a quarter of each track blank
                          // before the next label (screenshot 123533); it fills its track here, and the tracks are the lines'
                          // own lengths (Allowance 12rem — 14rem was too long; at 9.75rem "MOBILE ALLOWANCE" ran into its arrow; Per 7.25rem — what showed before), so a line keeps
                          // its length and the next label moves up to it ("move the Per close to the previous
                          // line, not line extend").
                          className="grid w-fit grid-cols-[1.25rem_max-content_12rem_max-content_7.25rem_max-content_8rem_1.75rem] items-center gap-x-1.5 text-sm [&>*]:min-w-0 [&>div]:w-full [&_input]:!w-full [&_input]:!max-w-full [&_select]:!w-full [&_select]:!max-w-full [&_[data-field-trigger]]:!w-full [&_[data-field-trigger]]:!max-w-full [&_*:has(>[data-field-affordance])]:!w-full [&_*:has(>[data-field-affordance])]:!max-w-full"
                        >
                          <span className="text-sm tabular-nums text-muted-foreground">{i + 1}</span>
                          <label htmlFor={`sr-al-${l.key}`} className="whitespace-nowrap font-medium">
                            Allowance&nbsp;:
                          </label>
                          <Select
                            id={`sr-al-${l.key}`}
                            aria-label="Allowance"
                            value={l.allowance_id}
                            onChange={(e) => setLine(l.key, { allowance_id: e.target.value })}
                          >
                            <option value="">
                              {allowanceTypes.length ? "Select allowance" : "No allowance types on Pay Setup yet"}
                            </option>
                            {allowanceTypes
                              .filter((t) => !t.inactive || t.id === l.allowance_id)
                              .map((t) => (
                                <option key={t.id} value={t.id} disabled={usedElsewhere.has(t.id)}>
                                  {t.name}
                                  {usedElsewhere.has(t.id) ? " (already added)" : ""}
                                </option>
                              ))}
                          </Select>
                          <label htmlFor={`sr-per-${l.key}`} className="ml-2 whitespace-nowrap font-medium">
                            Per&nbsp;:
                          </label>
                          <Select
                            id={`sr-per-${l.key}`}
                            aria-label="Per"
                            value={l.rate_basis}
                            onChange={(e) =>
                              setLine(l.key, { rate_basis: e.target.value === "day" ? "day" : "month" })
                            }
                          >
                            <option value="month">Per Month</option>
                            <option value="day">Per Day</option>
                          </Select>
                          <label htmlFor={`sr-amt-${l.key}`} className="ml-2 whitespace-nowrap font-medium">
                            Amount&nbsp;:
                          </label>
                          <Input
                            id={`sr-amt-${l.key}`}
                            aria-label="Amount"
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="0.01"
                            className="text-right"
                            decimals={2}
                            value={l.amount}
                            onChange={(e) => setLine(l.key, { amount: e.target.value })}
                          />
                          {/* keepOne: the last line is cleared, never removed */}
                          <button
                            type="button"
                            data-row-remove
                            aria-label="Remove allowance"
                            className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-danger-soft hover:text-danger"
                            onClick={() =>
                              setLines((xs) =>
                                xs.length > 1 ? xs.filter((x) => x.key !== l.key) : [blankLine()],
                              )
                            }
                          >
                            ✕
                          </button>
                        </div>
                      );
                    })}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-row-add
                      // toolbar-size: exempt -- a grid "+ Add", not a header row
                      onClick={() => setLines((xs) => [...xs, blankLine()])}
                    >
                      + Add allowance
                    </Button>
                  </div>
                ),
              },
              {
                key: "pf",
                label: "PF Details",
                content: (
                  <AlignedPane>
                  <FieldGrid>
                    {status("PF", "pf_status", "sr-pf")}
                    {text("PF No.", "pf_no", "sr-pf-no")}
                    {date("Date of Joining", "pf_date_of_joining", "sr-pf-doj")}
                    {date("Date of Leaving", "pf_date_of_leaving", "sr-pf-dol")}
                  </FieldGrid>
                  </AlignedPane>
                ),
              },
              {
                key: "esi",
                label: "ESI Details",
                content: (
                  <AlignedPane>
                  <FieldGrid>
                    {status("ESI", "esi_status", "sr-esi")}
                    {text("ESI No.", "esi_no", "sr-esi-no")}
                    {date("Date of Joining", "esi_date_of_joining", "sr-esi-doj")}
                    {date("Date of Leaving", "esi_date_of_leaving", "sr-esi-dol")}
                    {text("Dispensary", "esi_dispensary", "sr-esi-disp")}
                  </FieldGrid>
                  </AlignedPane>
                ),
              },
            ]}
          />
        </div>
      ) : (
        /* One DetailSection, per the surface table: 7 fields, no child grid.
         Rows: 3+6+3 = 12, then 3+3+3+3 = 12 — every row closes, which is what
         keeps mixed widths from reading as ragged whitespace. */
        <AlignedPane>
        <BankSection inline={!!onDraft}>
          {/* TWO COLUMNS, EVEN LINES (user 2026-11-27, screenshot 155339: "this alignment is
              not looking so good"): one column of lines each ending somewhere different read
              as ragged. Now the salary tabs' shape — pairs side by side, every line one
              length. Left: Pay Mode, Bank, Branch, Bank Type; right: the last three — A/c Type,
              A/c No, IFSC (same day: "last 3 can be in right side"). */}
          {/* TWO REAL COLUMNS. A single FieldGrid stayed one column at this width, so the
              columns are built explicitly; they stack on a phone. */}
          <div className="grid gap-x-10 gap-y-3 md:grid-cols-2">
            <FieldGrid>
              <Field label="Pay Mode" htmlFor="bd-pay-mode">
                <Select
                  id="bd-pay-mode"
                  value={payMode}
                  onChange={(e) => setPayMode(e.target.value)}
                >
                  {PAY_MODES.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Bank Type" htmlFor="bd-bank-type">
                <Select
                  id="bd-bank-type"
                  value={account.bank_type ?? ""}
                  onChange={(e) => {
                    const t = e.target.value || null;
                    // Own Bank fills State Bank of India into an empty Bank; leaving Own Bank
                    // takes back only that default, never a bank the operator picked.
                    if (t === "Own Bank" && !account.hr_bank_id) setA({ bank_type: t, hr_bank_id: ownBankId });
                    else if (t !== "Own Bank" && account.hr_bank_id === ownBankId) setA({ bank_type: t, hr_bank_id: null });
                    else setA({ bank_type: t });
                  }}
                >
                  <option value=""></option>
                  {[
                    ...BANK_ACCOUNT_TYPES,
                    ...(account.bank_type && !(BANK_ACCOUNT_TYPES as readonly string[]).includes(account.bank_type)
                      ? [account.bank_type]
                      : []),
                  ].map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Bank" htmlFor="bd-bank">
                <DataPicker
                  compact
                  id="bd-bank"
                  label="Bank"
                  rows={bankRows}
                  value={account.hr_bank_id ?? null}
                  onChange={(id) => setA({ hr_bank_id: id })}
                  manage={bankManage}
                />
              </Field>
              <Field label="Branch" htmlFor="bd-branch">
                <Input
                  id="bd-branch"
                  value={account.branch ?? ""}
                  onChange={(e) => setA({ branch: e.target.value })}
                />
              </Field>
            </FieldGrid>
            <FieldGrid>
              <Field label="A/c Type" htmlFor="bd-ac-type">
                <Select
                  id="bd-ac-type"
                  value={account.ac_type ?? ""}
                  onChange={(e) => setA({ ac_type: e.target.value })}
                >
                  <option value=""></option>
                  {/* A value saved before the list keeps its place on the record. */}
                  {[
                    ...AC_TYPES,
                    ...(account.ac_type && !(AC_TYPES as readonly string[]).includes(account.ac_type) ? [account.ac_type] : []),
                  ].map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="A/c No" htmlFor="bd-ac-no">
                <Input
                  id="bd-ac-no"
                  value={account.ac_no ?? ""}
                  onChange={(e) => setA({ ac_no: e.target.value })}
                />
              </Field>
              <Field label="IFSC Code" htmlFor="bd-ifsc">
                <Input
                  id="bd-ifsc"
                  value={account.ifsc_code ?? ""}
                  onChange={(e) => setA({ ifsc_code: e.target.value })}
                />
              </Field>
            </FieldGrid>
          </div>
        </BankSection>
        </AlignedPane>
      )}
    </div>
  );

  if (onDraft) return body;

  return (
    <Sheet
      open
      onClose={onClose}
      title={`${isSalary ? "Salary Registry" : "Bank Details"} - ${row.name}`}
      // `Sheet`'s own default (`lg`). AGENTS.md's `size="sm"` rule is for a
      // `[Click]`-opened SUB-detail inside an already-open editor; this is a
      // record editor opened from a list row, which is the shape `lg` is the
      // default for. At `sm` (448px) the 12-column field track renders ~112px
      // boxes — the "starved field" bug LAYOUT.md §3 records.
      footer={
        <>
          <Button variant="outline" size="md" onClick={onClose}>
            Cancel
          </Button>
          <Button size="md" disabled={isPending} onClick={save}>
            {isPending ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      {/* THE SAME FORM LOOK AS THE RECORD EDITOR (client 2026-09-16: "for
          salary and bank also do the same ui changes"). `data-field-style`
          is the one attribute the whole treatment keys on — underlines
          instead of boxes, the label beside the line ending in a colon, and
          a section's fields one per line. Declared on a wrapper because
          `Sheet` takes no class for its body; every rule is a descendant
          selector, so the wrapper is all they need. */}
      {/* The underline style is put on each FIELD pane, not round the whole editor: the
          Allowances tab is a grid, and the lines rules restyle every input under them —
          the Amount cell came out as an inset underline (user 2026-11-26, screenshot
          145714: "misaligned"). `data-compact-lines` stays here for the tab strip. */}
      {/* Space between the tabs (user 2026-11-26: "the headers make them space in between
          all") — set here so it shows without the globals.css rule reloading. */}
      {body}
    </Sheet>
  );
}
