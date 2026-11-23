import { compoundedLoss } from "@/lib/process/processing-types";

/**
 * STAGE-BY-STAGE LOSS ON A CHAIN GRN LINE (doc/process/processing-multi-stage-plan.md D2, user
 * 2026-11-20). A Multiple Process DC goes to ONE processor through N steps and comes back on ONE GRN;
 * the processor's paper gives a weight in and out at every step, and each step's loss is judged against
 * that step's own allowed `loss_pct` (process_order_chain_steps).
 *
 *   step 1 Received   = the line's USED kg (what the processor consumed of what was sent)
 *   step k+1 Received = step k Delivered — derived, never typed twice
 *   last Delivered    = the line's RECEIVED kg into stock — one value, not a second box
 *
 * Only the Delivered column is typed. Loss is computed, never stored (0922). Pure: the screen and the
 * server action (lib/process/processing-receipt-actions.ts) read the same sentences, and the receipt
 * RPC refuses the same shapes again.
 */

export type StageStep = { sno: number; process_id: string; process_name: string; loss_pct_allowed: number };

export type StageCalc = StageStep & {
  received_kg: number;
  /** Null = not typed yet. */
  delivered_kg: number | null;
  loss_kg: number | null;
  loss_pct: number | null;
  over: boolean;
};

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const pct = (loss: number, base: number) => (base > 0 ? Math.round((loss / base) * 100 * 100) / 100 : null);

/** Walk the chain: each step receives what the one before delivered. `delivered[i]` null = blank. */
export function computeStages(steps: readonly StageStep[], usedKg: number, delivered: readonly (number | null)[]): StageCalc[] {
  const ordered = [...steps].sort((a, b) => a.sno - b.sno);
  let inKg = r3(usedKg);
  return ordered.map((s, i) => {
    const d = delivered[i] ?? null;
    const received = inKg;
    const loss = d == null ? null : r3(received - d);
    const lossPct = loss == null ? null : pct(loss, received);
    if (d != null) inKg = r3(d);
    return {
      ...s,
      received_kg: received,
      delivered_kg: d,
      loss_kg: loss,
      loss_pct: lossPct,
      over: lossPct != null && lossPct > (s.loss_pct_allowed || 0) + 1e-9 && (s.loss_pct_allowed || 0) > 0,
    };
  });
}

/** The line's received kg — the last step's Delivered (0 until every step is typed). */
export function chainReceived(calc: readonly StageCalc[]): number {
  const last = calc[calc.length - 1];
  return last && calc.every((c) => c.delivered_kg != null) ? (last.delivered_kg ?? 0) : 0;
}

/** Null when the steps hold together; otherwise the sentence the screen shows and the action refuses with. */
export function stagesProblem(calc: readonly StageCalc[]): string | null {
  const typed = calc.filter((c) => c.delivered_kg != null).length;
  if (typed === 0) return null;
  for (const c of calc) {
    if (c.delivered_kg == null) return `Enter what step ${c.sno} (${c.process_name}) delivered`;
    if (c.delivered_kg < 0) return `Step ${c.sno} delivered less than nothing`;
    if (c.delivered_kg > c.received_kg + 1e-9) return `Step ${c.sno} delivered more than it received`;
  }
  return null;
}

/** Sent → received across the chain, against the steps' allowances compounded. */
export function stageSummary(calc: readonly StageCalc[]) {
  const sent = calc[0]?.received_kg ?? 0;
  const received = chainReceived(calc);
  const loss = r3(sent - received);
  const lossPct = pct(loss, sent);
  const allowed = compoundedLoss(calc.map((c) => c.loss_pct_allowed));
  return { sent, received, loss, loss_pct: lossPct, allowed, over: lossPct != null && allowed > 0 && lossPct > allowed + 1e-9 };
}

/** What is posted per step (0922 `…_stages`): received is carried so the RPC can check the chain. */
export function stagePayload(calc: readonly StageCalc[]): { sno: number; received_kg: number; delivered_kg: number }[] {
  return calc.map((c) => ({ sno: c.sno, received_kg: c.received_kg, delivered_kg: c.delivered_kg ?? 0 }));
}

/**
 * Server-side re-check of a posted stage list against the line (the RPC refuses the same shapes):
 * in order 1..n, step-1 received = used, step k+1 received = step k delivered, last delivered = received.
 */
export function stagePayloadProblem(
  stages: readonly { sno: number; received_kg: number; delivered_kg: number }[],
  stepCount: number,
  usedKg: number,
  receivedKg: number,
): string | null {
  if (stages.length !== stepCount) return `A chain line needs all ${stepCount} steps`;
  const eq = (a: number, b: number) => Math.abs(a - b) < 0.0005;
  for (let i = 0; i < stages.length; i++) {
    const s = stages[i];
    if (s.sno !== i + 1) return "The steps are out of order";
    const expectIn = i === 0 ? usedKg : stages[i - 1].delivered_kg;
    if (!eq(s.received_kg, expectIn)) return i === 0 ? "Step 1 must receive what the line used" : `Step ${s.sno} must receive what step ${i} delivered`;
    if (s.delivered_kg < 0 || s.delivered_kg > s.received_kg + 0.0005) return `Step ${s.sno} delivered more than it received`;
  }
  if (!eq(stages[stages.length - 1].delivered_kg, receivedKg)) return "The last step's delivered must be the line's received kg";
  return null;
}
