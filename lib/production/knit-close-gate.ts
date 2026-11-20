/**
 * KNITTING ORDER CLOSE GATE — the Admin's process loss / gain limit (client 2026-11-20, 0917).
 *
 * Within the limit a Stores user closes the order directly; past it (loss OR gain) only an Admin
 * (`system_admin:edit`, which every Super Admin holds) may close. The database refuses the same
 * thing in `knitting_order_close` — this is the screen's twin, so the button is greyed and worded
 * before the operator presses it. Edit both together.
 *
 *   limit = least(Admin rule `app_rules.max_allowed_loss_pct`, the order's own Allowed Loss %)
 *   pct   = (yarn sent − fabric − yarn returned) ÷ yarn sent × 100   (negative = gain)
 */
export const DEFAULT_MAX_ALLOWED_LOSS_PCT = 3;

/** The limit one order is closed against: the Admin rule is the ceiling; an order may only tighten it. */
export function knitCloseLimit(adminPct: number, orderAllowedPct: number | null | undefined): number {
  return orderAllowedPct == null ? adminPct : Math.min(adminPct, orderAllowedPct);
}

export type CloseGate = {
  /** The caller may close now. */
  allowed: boolean;
  /** The variance is past the limit — a close is an Admin's alone (allowed iff isAdmin). */
  adminOnly: boolean;
  /** One operator sentence when past the limit (refusal, or the Admin's notice); null within it. */
  message: string | null;
};

const p2 = (x: number) => String(Math.round(x * 100) / 100);

/** Mirrors 0917's gate in `knitting_order_close`. `pct` null (no yarn sent) is never over. */
export function closeGate({ pct, limit, isAdmin }: { pct: number | null; limit: number; isAdmin: boolean }): CloseGate {
  if (pct == null || Math.abs(pct) <= limit + 0.0005) return { allowed: true, adminOnly: false, message: null };
  const words = `Process ${pct < 0 ? "gain" : "loss"} ${p2(Math.abs(pct))}% is over the ${p2(limit)}% limit`;
  return isAdmin
    ? { allowed: true, adminOnly: true, message: `${words} — you are closing it as an Admin.` }
    : { allowed: false, adminOnly: true, message: `${words} — only an Admin can close this order.` };
}
