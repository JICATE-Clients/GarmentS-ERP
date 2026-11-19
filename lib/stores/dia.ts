/**
 * A KNITTED FABRIC'S DIA ON STOCK (0886 / 0890). Stock carries the finished dia and the machine
 * (knitting) dia of the Knitting Order line it came from; NULL on both = not dia-tracked (yarn,
 * trims, bought cloth, fabric posted before 0886). One wording everywhere: "Fin 74 · Knit 30".
 * Client-safe — no server imports.
 */
export type DiaPair = { finishing_dia: string | null; knitting_dia: string | null };

/** "Fin 74 · Knit 30", "Fin 74", or null when the stock is not dia-tracked. */
export function diaLabel(d: DiaPair): string | null {
  const parts = [d.finishing_dia ? `Fin ${d.finishing_dia}` : null, d.knitting_dia ? `Knit ${d.knitting_dia}` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** A key part that keeps two dias of one item apart (and is "" for undiaed stock). */
export const diaKey = (d: DiaPair) => `${d.finishing_dia ?? ""}/${d.knitting_dia ?? ""}`;
