"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ListBand } from "@/components/ui/list-band";
import { useCreateIntent } from "@/lib/use-create-intent";
import type { BudgetForPicker } from "@/lib/purchase/po-service";
import { NewRfqForm } from "./new-rfq-form";

/**
 * THE RFQ REGISTER IN THE SAMPLE ENTRY BAND (2026-11-30, Purchase wave). "+ New RFQ" sits
 * on the band; an open form REPLACES the register (the Raise PO / GRN / DC rule), so the
 * band and the table go while it is open and come back on Cancel or Create. The table is
 * built by the server page and handed in as `children`.
 */
export function RfqRegister({
  budgets,
  canCreate,
  children,
}: {
  budgets: BudgetForPicker[];
  canCreate: boolean;
  children: ReactNode;
}) {
  const [show, setShow] = useState(false);
  // The mobile ＋ (?new=1) opens the form, as it did when the form owned this.
  useCreateIntent(() => {
    if (canCreate) setShow(true);
  });

  if (canCreate && show) return <NewRfqForm budgets={budgets} onClose={() => setShow(false)} />;
  return (
    <ListBand
      title="RFQ"
      actions={canCreate ? <Button onClick={() => setShow(true)}>+ New RFQ</Button> : undefined}
    >
      {children}
    </ListBand>
  );
}
