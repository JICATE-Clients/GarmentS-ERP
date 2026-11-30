"use client";

import { RowHoverRemove } from "@/components/ui/row-hover-remove";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createRfq } from "@/lib/purchase/po-actions";
import type { RfqInput, RfqLineInput } from "@/lib/purchase/types";
import type { BudgetForPicker } from "@/lib/purchase/po-service";
import { Button } from "@/components/ui/button";
import { gridKeyNav } from "@/components/masters/child-grid";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardHeader, CardTitle, CardBody } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";

type LineFields = {
  description: string;
  quantity: string;
};

function emptyLine(): LineFields {
  return { description: "", quantity: "1" };
}

/** The New RFQ form itself. Whether it is open is RfqRegister's (rfq-register.tsx):
 *  an open form replaces the register (2026-11-30, Purchase wave). */
export function NewRfqForm({ budgets, onClose }: { budgets: BudgetForPicker[]; onClose: () => void }) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, startTransition] = useTransition();
  const [title, setTitle] = useState("");
  const [budgetId, setBudgetId] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<LineFields[]>([emptyLine()]);

  function addLine() {
    setLines((prev) => [...prev, emptyLine()]);
  }

  function removeLine(idx: number) {
    setLines((prev) => prev.filter((_, i) => i !== idx));
  }

  function updateLine(idx: number, field: keyof LineFields, value: string) {
    setLines((prev) =>
      prev.map((l, i) => (i === idx ? { ...l, [field]: value } : l)),
    );
  }

  function reset() {
    setTitle("");
    setBudgetId("");
    setNotes("");
    setLines([emptyLine()]);
    onClose();
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    const rfqLines: RfqLineInput[] = lines
      .filter((l) => l.description.trim())
      .map((l, i) => ({
        description: l.description.trim(),
        quantity: parseFloat(l.quantity) || 1,
        item_id: null,
        uom_id: null,
        sort_order: i,
      }));

    const payload: RfqInput = {
      title: title.trim(),
      budget_id: budgetId || null,
      notes: notes.trim() || null,
      lines: rfqLines,
    };

    startTransition(async () => {
      const result = await createRfq(payload);
      if (result.ok) {
        success("RFQ created.");
        reset();
        router.push(`/purchase/rfq/${result.rfqId}`);
      } else {
        toastError(result.error);
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>New RFQ</CardTitle>
      </CardHeader>
      <CardBody>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor="rfq-title">Title *</Label>
              <Input
                id="rfq-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>

            {budgets.length > 0 && (
              <div>
                <Label htmlFor="rfq-budget">Budget (optional)</Label>
                <Select
                  id="rfq-budget"
                  value={budgetId}
                  onChange={(e) => setBudgetId(e.target.value)}
                >
                  <option value=""></option>
                  {budgets.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}

            <div className={budgets.length > 0 ? "" : "sm:col-span-2"}>
              <Label htmlFor="rfq-notes">Notes</Label>
              <Textarea
                id="rfq-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Specifications, delivery requirements…"
              />
            </div>
          </div>

          {/* Lines */}
          <div>
            <p className="mb-2 text-xs font-bold text-muted-foreground">
              Line items
            </p>
            {/* ↓/↑ walk a column across RFQ lines — gridKeyNav, see
                components/masters/child-grid.tsx. */}
            <div className="space-y-2" data-grid-body onKeyDown={(e) => gridKeyNav(e)}>
              {lines.map((line, idx) => (
                <div key={idx} data-grid-row className="flex items-center gap-2">
                  <div className="flex-1">
                    <Input
                      placeholder="Description *"
                      value={line.description}
                      onChange={(e) =>
                        updateLine(idx, "description", e.target.value)
                      }
                    />
                  </div>
                  <div className="w-24">
                    <Input
                      type="number"
                      min="0"
                      step="0.001"
                      placeholder="Qty"
                      value={line.quantity}
                      onChange={(e) =>
                        updateLine(idx, "quantity", e.target.value)
                      }
                    />
                  </div>
                  {/* Hover ✕ (user 2026-10-12, erp-row-hover-remove). */}
                  {lines.length > 1 && <RowHoverRemove label="Remove line" onClick={() => removeLine(idx)} />}
                </div>
              ))}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-2"
              data-row-add
              onClick={addLine}
            >
              + Add line
            </Button>
          </div>

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={reset}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isPending || !title.trim()}
            >
              {isPending ? "Creating…" : "Create RFQ"}
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
