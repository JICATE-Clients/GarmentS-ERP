/**
 * The shapes the Home cards render. Client-safe: the preview panel is a client island
 * and receives `PreviewRow[]` straight from the server.
 */

/** A card's data, or why it has none. "access" hides nothing silently: the card says so. */
export type Got<T> = { ok: true; data: T } | { ok: false; reason: "access" | "error"; message?: string };

/** One row of the side panel a tile or a Needs-you item opens. */
export type PreviewRow = { key: string; label: string; sub?: string; aside?: string; href?: string };

export type Mood = "bad" | "warn" | "good" | "plain";

/** One "Needs you" item: something waiting on the person looking. */
export type NeedItem = {
  key: string;
  count: number;
  label: string;
  mood: Mood;
  href: string;
  preview: PreviewRow[];
};

/** One KPI tile. `delta` is shown only where an earlier figure really exists. */
export type KpiTile = {
  key: string;
  label: string;
  value: string;
  /** e.g. "▲ 8.4% vs last month"; `good` colours it. */
  delta?: { text: string; good: boolean };
  /** A line under the figure when there is no delta. */
  note?: string;
  /** Weekly points, oldest first — only for a figure with dated history. */
  spark?: number[];
  mood?: Mood;
  href: string;
  preview: PreviewRow[];
};

export type BarRow = { key: string; label: string; value: number; display: string; mood: Mood; href?: string; marker?: number };

export type TrendData = { labels: string[]; orders: number[]; po: number[]; grn: number[]; finding: string };

export type DonutSlice = { label: string; count: number; mood: Mood };

export type RiskRow = { key: string; reNo: string; buyer: string; cause: string; days: string; mood: Mood; href: string };

export type ShipDay = { date: string; label: string; orders: number; unpacked: number };

export type TaskRow = { key: string; title: string; module: string; due: string; group: "Overdue" | "Today" | "This week" | "Later"; mood: Mood; href: string };

export type SupplierRow = { key: string; vendor: string; value: number; open: number; onTime: number | null; graded: number };

export type CashWeek = { label: string; inflow: number; outflow: number };

export type InboundRow = { key: string; when: string; vendor: string; po: string; value: number; mood: Mood; href: string };

export type ActivityRow = { key: string; title: string; detail: string; at: string; href: string | null; badge: string };
