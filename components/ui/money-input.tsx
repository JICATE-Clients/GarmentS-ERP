"use client";

import { forwardRef, type ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { currencySymbol } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * A NUMBER BOX THAT SAYS WHICH MONEY IT HOLDS (client 2026-11-25): with USD
 * picked, the operator sees `$ 5.50`; with EUR, `€ 5.50`; with INR, `₹ 45.00`.
 *
 * The symbol is DRAWN, not typed into the value. The value stays a plain number
 * string, so nothing that reads it (the order's value, the budget, the save)
 * learns a second format. The box is still the `Input` primitive, so the
 * keyboard contract, the required hold and the sheet look all come with it.
 *
 * `currency` is the document's currency CODE. Blank draws no symbol and pads
 * nothing, so an order whose currency is not chosen yet looks exactly as it did
 * before (`currencySymbol` never guesses ₹).
 *
 * The symbol sits left and the digits stay right-aligned: one fixed place for
 * the eye to find which money, and the decimals still line up down a column.
 */
export const MoneyInput = forwardRef<
  HTMLInputElement,
  Omit<ComponentProps<typeof Input>, "type"> & { currency: string | null | undefined }
>(function MoneyInput({ currency, className, style, ...props }, ref) {
  const sym = currencySymbol(currency);
  /* The wrapper is ALWAYS rendered, symbol or not: switching the tree shape
     when the currency is picked would remount the input and drop its focus. */
  return (
    <div className="relative w-full">
      <Input
        ref={ref}
        type="number"
        inputMode="decimal"
        className={cn("text-right tabular-nums", className)}
        /* Inline, so no padding class on the call site (a grid's `px-1`) can
           outrank it and slide the digits under the symbol. ~0.6em per glyph,
           plus the gap: "$" and "₹" take one, "AED" three. */
        style={sym ? { ...style, paddingLeft: `${0.6 + sym.length * 0.6}em` } : style}
        {...props}
      />
      {sym && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-2 flex items-center text-xs text-muted-foreground"
        >
          {sym}
        </span>
      )}
    </div>
  );
});
