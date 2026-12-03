"use client";

import { useState, type ReactNode } from "react";
import { ChevronRight, Crop, ImageIcon, Sparkles } from "lucide-react";
import { ChildGrid, type ChildGridColumn } from "@/components/masters/child-grid";
import { RecordPicker } from "@/components/masters/record-picker";
import { SubDetailSheet } from "@/components/orders/sub-detail-sheet";
import { Button } from "@/components/ui/button";
import { Field, FieldRow, FIELD_WIDTH_CSS, fieldWidthStep } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PdfImagePicker } from "@/components/ui/pdf-image-picker";
import { Truncated } from "@/components/ui/truncated";
import { isAnswered, type AnswerContext } from "@/lib/sales/costing-read/answers";
import type { AskAnswer, TechPackAsk, TechPackReport } from "@/lib/sales/costing-read/types";
import { useAccordion } from "@/lib/ui/use-accordion";
import { cn } from "@/lib/utils";

/**
 * WHAT THE TECH PACK READ LEFT TO DO (user 2026-12-03, screenshot 4479: "this page looks
 * much confusing … if something is missing, ask in an open panel and fill"). The old panel
 * printed five lists of sentences with nothing to act on. Now, in the order a merchandiser
 * needs them: the garment's picture, what to check, then ONE TABLE of what is missing with
 * the box to fill it in. What went in by itself, and the notes, are folded beneath.
 */

const UNIT: Record<TechPackAsk["kind"], string> = { fabric: "₹ / kg", part: "g / pc", trim: "₹ / pc", process: "₹ / pc" };
const KIND: Record<TechPackAsk["kind"], string> = { fabric: "Fabric", part: "Component", trim: "Trim", process: "Process" };

export function TechPackPanel({
  open,
  onClose,
  report,
  error,
  file,
  pictureUrl,
  options,
  onReadAnother,
  onFill,
  onPicture,
}: {
  open: boolean;
  onClose: () => void;
  report?: TechPackReport;
  error?: string;
  /** The tech pack as uploaded, for picking another picture out of it. */
  file?: { name: string; path: string; pdf: boolean };
  pictureUrl: string | null;
  options: Pick<AnswerContext, "fabrics" | "components" | "trims" | "garmentProcesses">;
  onReadAnother: () => void;
  onFill: (answers: Record<string, AskAnswer>) => void;
  onPicture: (picture: Blob) => Promise<void>;
}) {
  const [typed, setTyped] = useState<Record<string, AskAnswer>>({});
  const [picking, setPicking] = useState(false);
  const fold = useAccordion();

  const asks = report?.asks ?? [];
  /** One near match is offered already chosen; several are the merchandiser's to pick from. */
  const answerOf = (q: TechPackAsk): AskAnswer => typed[q.key] ?? { id: q.near.length === 1 ? q.near[0] : null, value: "" };
  const set = (q: TechPackAsk, patch: Partial<AskAnswer>) => setTyped((t) => ({ ...t, [q.key]: { ...answerOf(q), ...patch } }));
  const answers = Object.fromEntries(asks.map((q) => [q.key, answerOf(q)]));
  const ready = asks.filter((q) => isAnswered(q, answers[q.key])).length;

  const optionsOf = (q: TechPackAsk) => {
    const all =
      q.kind === "fabric"
        ? options.fabrics
        : q.kind === "part"
          ? options.components
          : q.kind === "trim"
            ? options.trims
            : options.garmentProcesses.filter((p) => p.garment_kind === q.processKind);
    const near = new Set(q.near);
    return [...all]
      .sort((a, b) => Number(near.has(b.id)) - Number(near.has(a.id)) || a.name.localeCompare(b.name))
      .map((o) => ({ id: o.id, code: null, name: o.name }));
  };

  // 200 + 200 + 112 + 88 = 600, no # and no ✕: inside a 42rem sheet.
  const techPackAskColumns: ChildGridColumn<TechPackAsk>[] = [
    {
      header: "On the tech pack",
      width: FIELD_WIDTH_CSS.party,
      cell: (q) => (
        <div className="min-w-0">
          <Truncated className="text-sm">{q.label}</Truncated>
          <div className="text-xs text-muted-foreground">{KIND[q.kind]}</div>
        </div>
      ),
    },
    {
      header: "Use",
      width: FIELD_WIDTH_CSS.party,
      // pick-once: exempt -- two parts of one garment may be the same component, and two labels the same item
      cell: (q) =>
        // No trims in the master: the tech pack's own name is used, not an empty list.
        q.fixed || (q.kind === "trim" && !options.trims.length) ? (
          <Truncated className="text-sm font-medium">{q.fixed ?? q.label}</Truncated>
        ) : (
          <RecordPicker label={KIND[q.kind]} compact keepOrder items={optionsOf(q)} value={answerOf(q).id} onChange={(id) => set(q, { id })} />
        ),
    },
    {
      header: "Value",
      width: FIELD_WIDTH_CSS.range,
      align: "right",
      cell: (q) =>
        q.grams.length ? (
          <span className="text-sm tabular-nums">{Math.round(q.grams[Math.floor((q.grams.length - 1) / 2)].grams * 10) / 10}</span>
        ) : (
          <Input
            type="number"
            min="0"
            step="any"
            className="text-right tabular-nums"
            aria-label={`${q.fixed ?? q.label}, ${UNIT[q.kind]}`}
            value={answerOf(q).value}
            onChange={(e) => set(q, { value: e.target.value })}
          />
        ),
    },
    { header: "Unit", width: FIELD_WIDTH_CSS.hug, cell: (q) => <span className="text-sm text-muted-foreground">{UNIT[q.kind]}</span> },
  ];

  const folded = (key: string, title: string, lines: string[]): ReactNode =>
    lines.length ? (
      <div className="border-t border-border pt-2">
        <button
          type="button"
          tabIndex={-1}
          aria-expanded={fold.isOpen(key)}
          onClick={() => fold.toggle(key)}
          className="flex w-full items-center gap-1.5 text-left text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRight aria-hidden className={cn("size-4 text-muted-foreground transition-transform", fold.isOpen(key) && "rotate-90")} />
          {title}
          <span className="font-normal text-muted-foreground">{lines.length}</span>
        </button>
        {fold.isOpen(key) ? (
          <ul className="mt-1 space-y-1 pl-6 text-sm text-muted-foreground">
            {lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        ) : null}
      </div>
    ) : null;

  return (
    <SubDetailSheet
      open={open}
      onClose={onClose}
      parent="costing"
      grid
      maxWidthClass="max-w-2xl"
      title="Tech pack"
      footer={
        asks.length ? (
          <div className="flex w-full items-center justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Later
            </Button>
            <Button
              type="button"
              disabled={!ready}
              onClick={() => {
                setTyped({});
                onFill(answers);
              }}
            >
              {ready ? `Fill ${ready} of ${asks.length}` : "Fill"}
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {error ? (
          <div className="space-y-3">
            <p className="text-sm text-danger">{error}</p>
            <Button type="button" variant="outline" onClick={onReadAnother}>
              <Sparkles aria-hidden />
              Choose another file
            </Button>
          </div>
        ) : null}
        {report ? (
          <>
            <div className="flex items-start gap-4">
              <div className="grid size-28 flex-none place-items-center overflow-hidden rounded-lg border border-border bg-white">
                {pictureUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a signed URL from a private bucket
                  <img src={pictureUrl} alt="The garment" className="size-full object-contain" />
                ) : (
                  <ImageIcon aria-hidden className="size-7 text-muted-foreground" />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                {file ? <Truncated className="text-sm text-muted-foreground">{file.name}</Truncated> : null}
                {report.warnings.length ? (
                  <ul className="space-y-1 text-sm text-warning">
                    {report.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                ) : null}
                {file?.pdf ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => setPicking(true)}>
                    <Crop aria-hidden />
                    {pictureUrl ? "Change picture" : "Pick picture"}
                  </Button>
                ) : null}
              </div>
            </div>

            {asks.length ? (
              <section className="space-y-2" aria-label="Missing from the tech pack">
                <h3 className="text-sm font-semibold text-foreground">Missing from the tech pack: {asks.length}</h3>
                {/* default-row: exempt -- the rows are the read's own questions; none is added here */}
                <ChildGrid<TechPackAsk>
                  // grid-cells: exempt -- every row is a question; flat empty cells gave nothing to show where to answer
                  cells="boxed"
                  columns={techPackAskColumns}
                  rows={asks}
                  hideAdd
                  hideRemove
                  hideIndex
                  keepOne={false}
                  onAdd={() => false}
                  onRemove={() => {}}
                  renderMobileRow={(q, i) => (
                    <FieldRow align="start" gap="tight">
                      {techPackAskColumns.map((c) => (
                        <Field key={c.header} label={c.header} w={fieldWidthStep(c.width) ?? "hug"}>
                          {c.cell(q, i)}
                        </Field>
                      ))}
                    </FieldRow>
                  )}
                />
              </section>
            ) : (
              <p className="text-sm text-success">Nothing is missing. Check the sheet, then save.</p>
            )}

            <div className="space-y-2">
              {folded("filled", "Filled from the tech pack", report.filled)}
              {folded("kept", "Already on the sheet, left as typed", report.kept)}
              {folded("info", "Notes", report.info)}
            </div>
          </>
        ) : null}
      </div>
      {picking && file ? (
        <PdfImagePicker
          bucket="sample-docs"
          path={file.path}
          fileName={file.name}
          onClose={() => setPicking(false)}
          onPick={async (blob) => {
            await onPicture(blob);
            setPicking(false);
          }}
        />
      ) : null}
    </SubDetailSheet>
  );
}
