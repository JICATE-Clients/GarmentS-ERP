import type { DashboardTone } from "../types";

/** The shapes the Home dashboard draws. Client-safe. */

/** A card's data, or why it has none. A card the person has no access to is not drawn. */
export type Got<T> = { ok: true; data: T } | { ok: false; reason: "access" | "error"; message?: string };

export type Mood = "bad" | "good" | "plain";

export type ActivityRow = { key: string; title: string; at: string; href: string | null };

/** The periods the date-range picker offers, in days ending today. */
export const PERIODS = [7, 30, 90] as const;
export type PeriodDays = (typeof PERIODS)[number];

/** One coloured tile. The tone is the tile's identity; `mood` colours its one line of news. */
export type BoardTile = {
  key: string;
  tone: DashboardTone;
  icon: string;
  label: string;
  value: string;
  line?: string;
  mood?: Mood;
  note?: string;
  href: string;
};

export type RingSlice = { label: string; count: number; tone: DashboardTone };

export type NoPoRow = { key: string; reNo: string; buyer: string; pcs: string; ships: string; late: boolean; href: string };

export type StoreRow = { name: string; items: number; share: number };

export type WeekBar = { label: string; placed: number; received: number };

export type TopSupplier = { vendor: string; value: string; share: number };

export type FlowStep = { icon: string; label: string; value: string; note: string; href: string };
