/**
 * Pulse ▸ Analytics (0857, user 2026-11-17, artifact "Pulse Analytics" v2).
 * The shape `comm_analytics` returns, and the small rules the page draws with.
 * Shared by the server read and the client page.
 */

export const ANALYTICS_RANGES = [7, 30, 90] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

export function parseRange(v: string | undefined | null): AnalyticsRange {
  const n = Number(v);
  return (ANALYTICS_RANGES as readonly number[]).includes(n) ? (n as AnalyticsRange) : 30;
}

export interface PeriodKpis {
  messages: number;
  active: number;
  /** Working minutes; null when nobody replied in the period. */
  median_reply: number | null;
  within_hour: number | null;
  within_target: number | null;
  replies: number;
  mentions: number;
  mentions_answered: number | null;
  /** 0870: working minutes to a person's first reaction; absent before 0870. */
  median_react?: number | null;
  reactions?: number;
}

export interface AnalyticsDay {
  day: string; // YYYY-MM-DD, India time
  channel: number;
  direct: number;
  active: number;
  median_reply: number | null;
  within_hour: number | null;
  mentions_answered: number | null;
}

export interface PulseAnalytics {
  days: number;
  department: string | null;
  from: string;
  to: string;
  target_minutes: number;
  departments: string[];
  people_total: number;
  kpis: { cur: PeriodKpis; prev: PeriodKpis };
  waiting_count: number;
  daily: AnalyticsDay[];
  buckets: { under5: number; to15: number; to60: number; to240: number; over240: number };
  heat: { dow: number; hour: number; n: number }[];
  by_department: { name: string; replies: number; median_reply: number | null; messages: number }[];
  top_channels: { id: string; name: string; messages: number; people: number; median_reply: number | null }[];
  /** 0870: one row per person active in the period, most messages first. Absent before 0870. */
  people?: AnalyticsPerson[];
  quickest: { id: string; name: string | null; department: string; replies: number; median_reply: number | null }[];
  waiting: {
    conversation_id: string;
    kind: "channel";
    name: string | null;
    from: string | null;
    to: string | null;
    at: string;
    work_minutes: number;
    excerpt: string | null;
  }[];
}

export interface AnalyticsPerson {
  id: string;
  name: string | null;
  department: string;
  sent_channel: number;
  sent_direct: number;
  replies: number;
  median_reply: number | null;
  fastest_reply: number | null;
  slowest_reply: number | null;
  reactions: number;
  median_react: number | null;
  /** @mentions still waiting on this person after 4 working hours. */
  waiting: number;
}

/** Fast ≤ 10 min, on target ≤ 15, slow beyond — the page's three colours. */
export function speedClass(min: number | null | undefined, target = 15): "fast" | "ok" | "slow" | "none" {
  if (min == null) return "none";
  if (min <= 10) return "fast";
  if (min <= target) return "ok";
  return "slow";
}

/** 11 min · 1 h 20 min · 2 days (working minutes read as minutes). */
export function fmtMinutes(min: number | null | undefined): string {
  if (min == null) return "—";
  if (min < 1) return "< 1 min";
  if (min < 60) return `${Math.round(min)} min`;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** How long ago, in wall-clock time: 5 h, 2 days. */
export function fmtAge(fromIso: string, nowIso: string): string {
  const ms = Date.parse(nowIso) - Date.parse(fromIso);
  const h = ms / 3_600_000;
  if (h < 1) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  if (h < 24) return `${Math.round(h)} h`;
  const d = Math.round(h / 24);
  return `${d} ${d === 1 ? "day" : "days"}`;
}

/** Percentage change, or null when there is nothing to compare with. */
export function pctChange(cur: number | null, prev: number | null): number | null {
  if (cur == null || prev == null || prev === 0) return null;
  return ((cur - prev) / prev) * 100;
}
