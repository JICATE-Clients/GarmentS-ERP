import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { AI_FEATURE_LABEL, type AiFeature } from "./usage";
import { fetchAll } from "@/lib/supabase/fetch-all";
import { istBounds, istClock, monthEnd } from "./month";
import { getUsdInr, type UsdInr } from "./fx";

/**
 * AI billing (0942 · 0945, MD decision 2026-11-27): the client pays for BILLABLE tokens =
 * real tokens × the provider's multiplier, at the provider's price per 1,000 billable tokens
 * (INR). Anthropic bills US in USD at list price; today's live USD→INR (lib/ai/fx.ts) shows
 * that cost in rupees.
 *
 * Every figure on both pages comes from `getAiUsageReport` — one reader, so the AI Usage page
 * (the client's view) and AI Billing (the provider's) can never disagree on a total.
 */

export type AiBillingSettings = {
  multiplier: number;
  price_per_1k: number;
  updated_at: string | null;
  updated_by: string | null;
};

export async function getAiBillingSettings(): Promise<AiBillingSettings> {
  const { data, error } = await createAdminClient().from("ai_billing_settings").select("*").eq("id", true).maybeSingle();
  if (error && error.code !== "PGRST205" && error.code !== "42P01") throw new Error(`Could not read AI billing settings: ${error.message}`);
  const row = (data ?? null) as Record<string, unknown> | null;
  const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
  return {
    multiplier: num(row?.multiplier) ?? 2,
    price_per_1k: num(row?.price_per_1k) ?? 0,
    updated_at: (row?.updated_at as string | undefined) ?? null,
    updated_by: (row?.updated_by as string | undefined) ?? null,
  };
}

/**
 * Anthropic's list price, USD per 1M tokens (platform.claude.com/docs/en/about-claude/pricing,
 * read 2026-11-27). Haiku 5.5 is quoted at its ≤100k-token prompt tier — every prompt this app
 * sends to it is far below that. A model missing here is reported on the page, never priced at 0.
 */
const USD_PER_MTOK: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  // Read 2026-12-03 — offered as AI_READER_MODEL / ASK_MODEL (lib/ai/models.ts).
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
};

function priceFor(model: string) {
  const key = Object.keys(USD_PER_MTOK).find((k) => model.startsWith(k));
  return key ? USD_PER_MTOK[key] : null;
}

/** One row of either table — a feature, a day, or the total. */
export type UsageLine = {
  key: string;
  label: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Cache read + cache write — prompt tokens served from or written to the prompt cache. */
  cacheTokens: number;
  totalTokens: number;
  billableTokens: number;
  costUsd: number;
  /** Null while the USD→INR rate is not set. */
  costInr: number | null;
  clientInr: number;
  marginInr: number | null;
};

export type UsageReport = {
  from: string;
  to: string;
  feature: AiFeature | null;
  settings: AiBillingSettings;
  /** Today's live USD→INR; null when no rate source answered — INR costs then show "—". */
  fx: UsdInr | null;
  byFeature: UsageLine[];
  byDay: UsageLine[];
  total: UsageLine;
  /** Models seen in the range with no price in USD_PER_MTOK — their cost is NOT in the totals. */
  unpricedModels: string[];
};

type TokenRow = {
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
};
type DailyRow = TokenRow & { day: string; feature: AiFeature; calls: number };

type Acc = { calls: number; input: number; output: number; cacheRead: number; cacheWrite: number; costUsd: number };
const empty = (): Acc => ({ calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 });

const round2 = (n: number) => Math.round(n * 100) / 100;

function toAcc(r: TokenRow, calls: number): Acc {
  const p = priceFor(r.model);
  const a = {
    calls,
    input: Number(r.input_tokens),
    output: Number(r.output_tokens),
    cacheRead: Number(r.cache_read_tokens),
    cacheWrite: Number(r.cache_write_tokens),
  };
  const micro = p ? a.input * p.input + a.output * p.output + a.cacheRead * p.cacheRead + a.cacheWrite * p.cacheWrite : 0;
  return { ...a, costUsd: micro / 1_000_000 };
}

function bucket<K>(map: Map<K, Acc>, key: K): Acc {
  let acc = map.get(key);
  if (!acc) map.set(key, (acc = empty()));
  return acc;
}

function finish(key: string, label: string, a: Acc, s: AiBillingSettings, fx: number | null): UsageLine {
  const total = a.input + a.output + a.cacheRead + a.cacheWrite;
  const billable = Math.round(total * s.multiplier);
  const clientInr = round2((billable / 1000) * s.price_per_1k);
  const costInr = fx == null ? null : round2(a.costUsd * fx);
  return {
    key,
    label,
    calls: a.calls,
    inputTokens: a.input,
    outputTokens: a.output,
    cacheTokens: a.cacheRead + a.cacheWrite,
    totalTokens: total,
    billableTokens: billable,
    costUsd: a.costUsd,
    costInr,
    clientInr,
    marginInr: costInr == null ? null : round2(clientInr - costInr),
  };
}

/** `from` / `to` are inclusive IST dates, "YYYY-MM-DD". `feature` null = every feature. */
export async function getAiUsageReport(from: string, to: string, feature: AiFeature | null = null): Promise<UsageReport> {
  const b = istBounds(from, to);
  const [settings, fx, { data, error }] = await Promise.all([
    getAiBillingSettings(),
    getUsdInr(),
    createAdminClient().rpc("ai_usage_daily", { p_from: b.from, p_to: b.to }),
  ]);
  const rate = fx?.rate ?? null;
  // Before 0945 is applied the function is absent — an empty report, not a crashed page.
  if (error && error.code !== "PGRST202" && error.code !== "42883") throw new Error(`Could not read AI usage: ${error.message}`);

  const features = (Object.keys(AI_FEATURE_LABEL) as AiFeature[]).filter((f) => !feature || f === feature);
  const byFeature = new Map<AiFeature, Acc>(features.map((f) => [f, empty()]));
  const byDay = new Map<string, Acc>();
  const all = empty();
  const unpriced = new Set<string>();

  for (const r of (data ?? []) as DailyRow[]) {
    if (feature && r.feature !== feature) continue;
    if (!priceFor(r.model)) unpriced.add(r.model);
    const add = toAcc(r, Number(r.calls));
    for (const acc of [bucket(byFeature, r.feature), bucket(byDay, r.day), all]) {
      acc.calls += add.calls;
      acc.input += add.input;
      acc.output += add.output;
      acc.cacheRead += add.cacheRead;
      acc.cacheWrite += add.cacheWrite;
      acc.costUsd += add.costUsd;
    }
  }

  return {
    from,
    to,
    feature,
    settings,
    fx,
    byFeature: [...byFeature].map(([f, a]) => finish(f, AI_FEATURE_LABEL[f] ?? f, a, settings, rate)),
    byDay: [...byDay].sort(([a], [b2]) => (a < b2 ? 1 : -1)).map(([d, a]) => finish(d, d, a, settings, rate)),
    total: finish("total", "Total", all, settings, rate),
    unpricedModels: [...unpriced],
  };
}

/** Every single read of one feature, newest first. `label` is its IST date and time. */
export async function getAiReads(report: UsageReport, feature: AiFeature): Promise<UsageLine[]> {
  const b = istBounds(report.from, report.to);
  const { data, error } = await fetchAll<TokenRow & { id: string; created_at: string }>((from, to) =>
    createAdminClient()
      .from("ai_usage")
      .select("id, created_at, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens")
      .eq("feature", feature)
      .gte("created_at", b.from)
      .lt("created_at", b.to)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to),
  );
  if (error) throw new Error(`Could not read AI usage: ${error.message}`);
  return data.map((r) => finish(String(r.id), istClock(r.created_at), toAcc(r, 1), report.settings, report.fx?.rate ?? null));
}

/** The client's bill for one "YYYY-MM": billable tokens and the amount only. */
export type ClientUsageLine = Pick<UsageLine, "key" | "label" | "calls" | "billableTokens" | "clientInr"> & {
  /** OUR cost. Present only when asked for by the provider — it must never reach the client. */
  costInr?: number | null;
};

export async function getClientMonth(
  month: string,
  withCost = false,
): Promise<{ lines: ClientUsageLine[]; total: ClientUsageLine; priceSet: boolean }> {
  const r = await getAiUsageReport(`${month}-01`, monthEnd(month));
  const pick = ({ key, label, calls, billableTokens, clientInr, costInr }: UsageLine): ClientUsageLine => ({
    key,
    label,
    calls,
    billableTokens,
    clientInr,
    ...(withCost ? { costInr } : {}),
  });
  return { lines: r.byFeature.map(pick), total: pick(r.total), priceSet: r.settings.price_per_1k > 0 };
}
