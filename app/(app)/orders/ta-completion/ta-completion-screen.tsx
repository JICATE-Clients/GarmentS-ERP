"use client";

import type { ReactNode } from "react";
import type { OrderOption, BuyerOption, TaCompletionRow } from "@/lib/orders/ta-completion/service";
import { NewTaCompletionForm } from "./new-ta-completion-form";
import { TaCompletionsList } from "./ta-completions-list";

/**
 * THE SAMPLE ENTRY BAND (2026-11-30, Orders wave). The form owns whether it is
 * open, the list owns its search and facets; this joins them so the form's
 * "New TA completion" sits on the list's band, and an open form replaces the
 * register. A client component because the join is a render function, which
 * cannot cross the server→client boundary.
 */
export function TaCompletionScreen({
  orders,
  buyers,
  rows,
  back,
}: {
  orders: OrderOption[];
  buyers: BuyerOption[];
  rows: TaCompletionRow[];
  back?: ReactNode;
}) {
  return (
    <NewTaCompletionForm
      orders={orders}
      buyers={buyers}
      list={(newButton) => (
        <TaCompletionsList
          rows={rows}
          actions={
            <>
              {back}
              {newButton}
            </>
          }
        />
      )}
    />
  );
}
