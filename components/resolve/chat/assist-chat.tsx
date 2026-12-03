"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUp,
  BookOpen,
  Check,
  ChevronRight,
  LocateFixed,
  MapPin,
  PencilLine,
  Search,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useAppUser } from "@/lib/auth/permission-context";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { fmtDateTime } from "@/lib/format";
import { findSimilar, joinTicket } from "@/lib/resolve/actions";
import { kbFeedback, searchKnowledgeBase } from "@/lib/resolve/desk-actions";
import { submitAssist } from "@/lib/resolve/assist-actions";
import type { SimilarTicket } from "@/lib/resolve/types";
import type { KbSearchHit } from "@/lib/resolve/desk-types";
import {
  NEEDED_BY_LABEL,
  RQ_REASONS,
  RQ_REASON_LABEL,
  type AssistArea,
  type AssistItem,
  type AssistLane,
  type AssistReceipt,
  type NeededBy,
  type RqReason,
} from "@/lib/resolve/assist-types";
import { PhotoCapture, type CapturedPhoto } from "@/components/resolve/report/photo-capture";
import { SimilarReports } from "@/components/resolve/report/similar-reports";
import type { ReportPlaceOption } from "@/components/resolve/report/broken-report-form";
import { AnonymousReceipt } from "@/components/resolve/complaint/anonymous-receipt";
import { KbSteps } from "@/components/resolve/kb/kb-steps";
import { ResolveBackLink } from "@/components/resolve/resolve-back-bar";
import {
  ANSWER_BAR,
  AssistHeader,
  Bot,
  CHAT_BOX_ID,
  Chip,
  Chips,
  PRIMARY_LINK,
  ReviewRow,
  ROUTE_LOOK,
  softLabel,
} from "./assist";
import { assistIcon, searchCatalog } from "./assist-icons";
import { AssistBuddy, type BuddyMood } from "./assist-buddy";
import { AssistBackContext } from "./assist-back";

type Impact = "cannot_work" | "degraded" | "request";
const OTHER = "__other__";
const SHOW_ITEMS = 6;
const SHOW_PLACES = 6;

/** The chat box on each question that can be answered by typing; on any
 *  other it stays in place, switched off, saying to tap a choice. */
const BOX: Partial<Record<Step, { hint: string; max: number }>> = {
  lane: { hint: "Type your problem — needle, printer, salary", max: 80 },
  area: { hint: "Type your problem — needle, printer, salary", max: 80 },
  item: { hint: "Type your problem — needle, printer, salary", max: 80 },
  custom: { hint: "Say it in a few words", max: 120 },
  detail: { hint: "Or type it in your own words", max: 200 },
  place: { hint: "Type the place — building, floor, line, machine", max: 120 },
  qty: { hint: "Or type how many", max: 9 },
  note: { hint: "Type a note, or tap No", max: 2000 },
};
const QTY_CHIPS = [1, 2, 5, 10, 25, 50];
const IMPACTS: { value: Impact; label: string; sub: string; tile: string }[] = [
  { value: "cannot_work", label: "I can't work at all", sub: "Everything is stopped", tile: "bg-red-100 text-red-800 dark:bg-red-400/15 dark:text-red-300" },
  { value: "degraded", label: "Working, with difficulty", sub: "Slower, or a workaround", tile: "bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300" },
  { value: "request", label: "Just a request", sub: "Nothing is broken", tile: "bg-surface-muted text-foreground" },
];

/**
 * The Yes / No quick fixes — asked right after the problem is picked, before
 * anything is raised ("Yes or No Helper", user 2026-11-25). Keyed by catalog
 * AREA code (0751). A "No" shows the fix and asks "Is it working now?"; a Yes
 * there ends the chat with nothing sent. Never asked on a dangerous item —
 * nobody is told to go and touch a live fault.
 */
const QUICK_CHECKS: Record<string, { q: string; fix: string }[]> = {
  "I-PC": [{ q: "Have you restarted the computer?", fix: "Restart it once." }],
  "I-PRN": [
    { q: "Is the printer switched on?", fix: "Switch it on and wait 1 minute." },
    { q: "Is there paper inside?", fix: "Put paper in the tray." },
  ],
  "I-NET": [{ q: "Is the cable plugged in, or WiFi on?", fix: "Plug in the cable or turn WiFi on." }],
  "F-SEW": [{ q: "Is the power switch on?", fix: "Switch the power on at the wall." }],
  "F-MAC": [{ q: "Is the power switch on?", fix: "Switch the power on at the wall." }],
};

/**
 * The first question is "What do you need?" — the four lanes as compact
 * square tiles, all in one row (user 2026-11-26, mock-up
 * https://claude.ai/artifact/KF2czi3YR9oSChv3CojqQ5). It replaced the six
 * Printer / Computer / Internet / Machine / Need to buy / A concern tiles of
 * 2026-11-25. Each tile opens its lane; the IT lane then asks which area
 * (printer, computer, network …), so the Yes / No quick checks still run.
 * Each lane's one-line description is the tile's tooltip. The search box
 * still searches the whole catalog.
 */
type TileKey = AssistLane;
const TILES: { key: TileKey; label: string; lane: AssistLane; area: string | null; icon: LucideIcon }[] = (
  ["fix", "it", "buy", "concern"] as const
).map((lane) => ({ key: lane, label: ROUTE_LOOK[lane].label, lane, area: null, icon: ROUTE_LOOK[lane].icon }));

type Step =
  | "lane"| "area" | "item" | "custom" | "check" | "checkFix" | "detail" | "kb" | "place" | "similar" | "danger"
  | "impact" | "qty" | "needed" | "reason" | "superior" | "anon" | "photo" | "note"
  | "review" | "sent" | "fixed";

/** Everything answered so far. `null` = not asked yet; "" = skipped. */
type State = {
  step: Step;
  lane: AssistLane | null;
  /** The opening tile tapped, if any — it stands in for the lane (and area) lines. */
  tile: TileKey | null;
  areaId: string | null;
  itemId: string | null; // OTHER = "Something else"
  custom: string | null;
  /** How many QUICK_CHECKS the picked item gets (0 = none). */
  quickCount: number;
  /** One per check answered: "yes" = it was already fine, "tried" = the fix did not help. */
  checks: ("yes" | "tried")[];
  /** The current check was answered No — showing its fix and asking "Is it working now?". */
  checkFix: boolean;
  detail: string | null;
  kbHits: KbSearchHit[] | null;
  kbDone: boolean;
  placeId: string | null;
  placeText: string | null;
  similar: SimilarTicket[] | null;
  similarAt: number;
  similarDone: boolean;
  danger: boolean | null;
  impact: Impact | null;
  qty: number | null;
  neededBy: NeededBy | null;
  reason: RqReason | null;
  superior: boolean | null;
  anonymous: boolean | null;
  /** The chosen concern's category accepts anonymous complaints (0751 catalog flag). */
  anonOk: boolean;
  photoDone: boolean;
  noteAsked: boolean;
};

const EMPTY: Omit<State, "step" | "lane"> = {
  tile: null, areaId: null, itemId: null, custom: null, quickCount: 0, checks: [], checkFix: false, detail: null, kbHits: null, kbDone: false,
  placeId: null, placeText: null, similar: null, similarAt: 0, similarDone: false, danger: null,
  impact: null, qty: null, neededBy: null, reason: null, superior: null, anonymous: null, anonOk: false,
  photoDone: false, noteAsked: false,
};

/**
 * RAAGAM ASSIST — the ONE chat for everything a person raises (plan:
 * doc/resolve/assist-catalog-plan.md, user 2026-10-26 "one unified chat mode
 * … tapping with pre-built options"). It replaces the four separate chats.
 *
 * Every lane runs the same beats — lane → area → problem (the subject) →
 * what happened (a chip) → the ONE question that lane needs → photo where it
 * helps → review → send — and the only typing is "Something else" and
 * "Add a note". The catalog item already knows its team / IT category /
 * complaint category, so routing words never reach the reporter.
 *
 * THE STEP IS DERIVED, never pushed: `nextStep()` returns the first question
 * still unanswered for the lane. "Change" on the review clears that answer
 * and the chat walks back to it, then straight on to the review again — one
 * rule for every lane instead of a back-button per beat.
 */
export function AssistChat({
  areas,
  places,
  canReport,
  replyMinutes,
  emergencyContact,
  startLane = null,
}: {
  areas: AssistArea[];
  places: ReportPlaceOption[];
  canReport: boolean;
  replyMinutes: number;
  emergencyContact: string | null;
  /** A lane's own page (sidebar) starts there instead of asking. */
  startLane?: AssistLane | null;
}) {
  const router = useRouter();
  const { fullName } = useAppUser();
  const firstName = (fullName ?? "").trim().split(/\s+/)[0] ?? "";
  const { error: toastError, success } = useToast();
  const [isPending, startTransition] = useTransition();

  const [s, setS] = useState<State>(() => {
    const init: State = { ...EMPTY, lane: startLane, step: "lane" };
    return { ...init, step: nextStep(init) };
  });
  /** What is in the chat box — a search on the first three questions, the
   *  person's own words on the rest. One box, so one value. */
  const [draft, setDraft] = useState("");
  /** Every state before an answer, newest last — "Change" pops one. */
  const [history, setHistory] = useState<State[]>([]);
  const [moreItems, setMoreItems] = useState(false);
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<CapturedPhoto | null>(null);
  const [gps, setGps] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsNote, setGpsNote] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<AssistReceipt | null>(null);
  const [tracking, setTracking] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  /** IT "Since when, and who's affected?" — the two halves picked before the answer is sent. */
  const [pickSince, setPickSince] = useState<string | null>(null);
  const [pickWho, setPickWho] = useState<string | null>(null);
  /** EASY QUESTIONS (user 2026-11-26, mock-up
   *  https://claude.ai/artifact/NjtdFse8gKWtaKZ9q9iy4h): a three-way choice is
   *  asked as two Yes / No questions. `true` = the first was answered No and
   *  the second is showing ("Has your work stopped?" then "Is something not
   *  working right?"; "Today?" then "This week?"). Cleared with every answer. */
  const [secondAsk, setSecondAsk] = useState(false);

  const logRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const laneAreas = useMemo(() => areas.filter((a) => a.lane === s.lane), [areas, s.lane]);
  const area = areas.find((a) => a.id === s.areaId) ?? null;
  const item: AssistItem | null = area?.items.find((i) => i.id === s.itemId) ?? null;
  const subject = s.itemId === OTHER ? (s.custom ?? "") : (item?.label ?? "");
  const dangerous = !!item?.dangerous || s.danger === true;
  const place = places.find((p) => p.id === s.placeId) ?? null;
  const look = s.lane ? ROUTE_LOOK[s.lane] : null;
  const searching = s.step === "lane" || s.step === "area" || s.step === "item";
  const hits = useMemo(
    () => (searching ? searchCatalog(s.lane ? laneAreas : areas, draft) : []),
    [areas, laneAreas, draft, s.lane, searching],
  );
  const shownPlaces = useMemo(() => {
    const q = draft.trim().toLowerCase();
    const list = q ? places.filter((p) => p.name.toLowerCase().includes(q) || (p.code ?? "").toLowerCase().includes(q)) : places;
    return list.slice(0, SHOW_PLACES);
  }, [places, draft]);
  const box = BOX[s.step];
  const boxOn = !!box && !isPending;
  // The questions answered by typing take the cursor to the box; the rest
  // put it on their first choice, so a phone's keyboard opens only when
  // there is something to type.
  const typeFirst = s.step === "custom" || s.step === "note" || (s.step === "place" && places.length === 0);

  const dirty = s.lane !== null && s.step !== "sent" && s.step !== "fixed" && s.lane !== startLane;
  // The one-time anonymous link must survive a silent deploy reload.
  useUnsavedGuard(dirty || isPending || tracking !== null || (s.step === "review" && s.lane !== null));

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
    if (typeFirst) {
      document.getElementById(CHAT_BOX_ID)?.focus({ preventScroll: true });
      return;
    }
    const rows = logRef.current?.querySelectorAll("[data-assist-chips]");
    rows?.[rows.length - 1]?.querySelector<HTMLElement>("[data-assist-chip]")?.focus({ preventScroll: true });
  }, [s.step, typeFirst, secondAsk]);

  /** Merge answers, then walk to the first open question (unless told where). */
  function answer(patch: Partial<State>) {
    setHistory((h) => [...h, s]);
    setS((prev) => {
      const n = { ...prev, ...patch } as State;
      return { ...n, step: patch.step ?? nextStep(n) };
    });
    setDraft("");
    setMoreItems(false);
    setPickSince(null);
    setPickWho(null);
    setSecondAsk(false);
  }
  /** "Change" on the newest answer: the chat exactly as it was before it. */
  function back() {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory(history.slice(0, -1));
    setS(prev);
    setDraft("");
    setMoreItems(false);
    setPickSince(null);
    setPickWho(null);
    setSecondAsk(false);
  }
  const canBack = history.length > 0 && !isPending && s.step !== "sent" && s.step !== "fixed";
  function focusBox() {
    document.getElementById(CHAT_BOX_ID)?.focus();
  }
  /** Send what is in the box, as the answer to whichever question is open. */
  function sendBox() {
    const t = draft.trim();
    if (!t || !boxOn) return;
    switch (s.step) {
      case "lane":
      case "area":
      case "item":
        if (hits.length > 0) return pickItem(hits[0].area, hits[0].item);
        if (!s.lane) return; // nothing to file it under yet — the line above the box says so
        return answer({
          areaId: area?.id ?? OTHER,
          itemId: OTHER,
          custom: t.toUpperCase(),
          detail: null,
          kbHits: null,
          kbDone: false,
          anonOk: false,
          anonymous: false,
        });
      case "custom":
        return answer({ custom: t.toUpperCase() });
      case "detail":
        return answer({ detail: t.toUpperCase() });
      case "place":
        if (shownPlaces.length === 1) return pickPlace(shownPlaces[0].id);
        return answer({ placeId: null, placeText: t.toUpperCase(), similar: [], similarDone: true });
      case "qty": {
        const n = Number(t);
        if (n > 0) answer({ qty: n });
        return;
      }
      case "note":
        setNote(t.toUpperCase());
        return answer({ noteAsked: true, step: "review" });
    }
  }

  function pickTile(t: (typeof TILES)[number]) {
    const a = t.area ? areas.find((x) => x.lane === t.lane && x.code === t.area) : null;
    answer({ ...EMPTY, lane: t.lane, tile: t.key, areaId: a?.id ?? null });
  }
  function pickItem(a: AssistArea, i: AssistItem | null) {
    // A search hit may sit in another lane: switching lanes clears that lane's answers.
    const base: Partial<State> = s.lane === a.lane ? {} : { ...EMPTY, lane: a.lane };
    answer({
      ...base,
      areaId: a.id,
      itemId: i ? i.id : OTHER,
      custom: null,
      quickCount: i && !i.dangerous ? (QUICK_CHECKS[a.code]?.length ?? 0) : 0,
      checks: [],
      checkFix: false,
      detail: null,
      kbHits: null,
      kbDone: false,
      anonOk: !!i?.anonymous_ok,
      anonymous: i?.anonymous_ok ? null : false,
    });
    // IT: look for a self-help article while they answer "what happened".
    if (a.lane === "it" && i) {
      void searchKnowledgeBase(i.label, null).then((res) =>
        setS((prev) => (prev.itemId === i.id ? { ...prev, kbHits: res.ok ? res.data.slice(0, 1) : [] } : prev)),
      );
    }
  }
  /** "Something else" before any area: the person says it in their own words,
   *  and the ticket goes to the lane's sorting queue (no catalog item). */
  function pickOther() {
    answer({ areaId: OTHER, itemId: OTHER, custom: null, detail: null, kbHits: null, kbDone: false, anonOk: false, anonymous: false });
  }
  function pickPlace(id: string) {
    if (!id) return;
    answer({ placeId: id, placeText: null, similar: null, similarDone: false, step: "place" });
    startTransition(async () => {
      const res = await findSimilar(id);
      setS((prev) => {
        if (prev.placeId !== id) return prev;
        const n = { ...prev, similar: res.ok ? res.data : [], similarAt: Date.now() };
        return { ...n, step: nextStep(n) };
      });
    });
  }
  function join(id: string) {
    setJoiningId(id);
    startTransition(async () => {
      const res = await joinTicket(id);
      if (!res.ok) {
        setJoiningId(null);
        toastError(res.error);
        return;
      }
      success("You have joined this report. You will be told when it is fixed.");
      router.push(`/resolve/tickets/${id}`);
    });
  }
  function attachLocation() {
    setGpsNote(null);
    if (!navigator.geolocation) return setGpsNote("This device cannot share its location.");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setGps({ lat: Math.round(pos.coords.latitude * 1e4) / 1e4, lng: Math.round(pos.coords.longitude * 1e4) / 1e4 });
      },
      () => {
        setLocating(false);
        setGpsNote("Location was not shared — the report works without it.");
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  }

  function restart(lane: AssistLane | null = null) {
    setS({ ...EMPTY, lane, step: lane ? "area" : "lane" });
    setHistory([]);
    setDraft("");
    setNote("");
    setPhoto(null);
    setGps(null);
    setReceipt(null);
    setTracking(null);
    setServerError(null);
  }

  function submit() {
    if (!s.lane) return;
    const fd = new FormData();
    fd.set("lane", s.lane);
    fd.set("item_id", s.itemId && s.itemId !== OTHER ? s.itemId : "");
    fd.set("title", s.itemId === OTHER ? (s.custom ?? "") : "");
    fd.set("detail", s.detail ?? "");
    // What was already tried travels with the note, so the desk does not ask again.
    fd.set("note", [triedFixes.length ? `ALREADY TRIED: ${triedFixes.join(" ").toUpperCase()}` : "", note.trim()].filter(Boolean).join("\n"));
    fd.set("place_id", s.placeId ?? "");
    fd.set("place_text", s.placeText ?? "");
    fd.set("dangerous", dangerous ? "true" : "false");
    fd.set("gps_lat", gps ? String(gps.lat) : "");
    fd.set("gps_lng", gps ? String(gps.lng) : "");
    fd.set("impact", s.impact ?? "");
    fd.set("qty", s.qty ? String(s.qty) : "");
    fd.set("needed_by", s.neededBy ?? "");
    fd.set("reason", s.reason ?? "");
    fd.set("anonymous", s.anonymous ? "true" : "false");
    fd.set("about_superior", s.superior ? "true" : "false");
    if (photo && (s.lane === "fix" || s.lane === "it")) fd.set("photo", photo.file);
    setServerError(null);
    startTransition(async () => {
      const res = await submitAssist(fd);
      if (!res.ok) {
        setServerError(res.error);
        toastError(res.error);
        return;
      }
      setReceipt(res.data);
      // Built in the browser from where the person is now — never routed
      // through a URL of this app, so it cannot land in history or logs.
      if (res.data.tracking_token) setTracking(`${window.location.origin}/p/track/${res.data.tracking_token}`);
      answer({ step: "sent" });
    });
  }

  // ── Nool's mood — read off the chat, never stored ─────────────────────────
  // Order matters: a send in flight outranks everything, and danger outranks
  // typing (a worker describing a live wire should see "careful", not "listening").
  const mood: BuddyMood = isPending
    ? "thinking"
    : s.step === "sent" || s.step === "fixed"
      ? "happy"
      : s.step === "danger" || (dangerous && s.lane === "fix")
        ? "worried"
        : draft.trim()
          ? "listening"
          : "idle";

  // ── The conversation so far ────────────────────────────────────────────────
  const at = (step: Step) => s.step === step;
  const shownItems = area ? (moreItems ? area.items : area.items.slice(0, SHOW_ITEMS)) : [];
  const tile = TILES.find((t) => t.key === s.tile) ?? null;
  /** The tapped tile already named the area — no "What kind?" line for it. */
  const tileOwnsArea = !!tile?.area && area?.code === tile.area;
  const quick = area ? (QUICK_CHECKS[area.code] ?? []).slice(0, s.quickCount) : [];
  /** The fixes the person tried that did not help — shown on the review and sent in the note. */
  const triedFixes = quick.filter((_, i) => s.checks[i] === "tried").map((c) => c.fix);
  const detailChips =item?.details.length ? item.details : (area?.items[0]?.details ?? DETAIL_FALLBACK[s.lane ?? "fix"]);
  // IT asks "Since when, and who's affected?" — two questions, so two rows,
  // and the answer is sent only once both are picked (one tap used to answer
  // only half). An item whose chips carry no "Since…" (New setup) keeps one row.
  const sinceChips = s.lane === "it" ? detailChips.filter((d) => /^since\b/i.test(d)) : [];
  const whoChips = s.lane === "it" ? detailChips.filter((d) => !/^since\b/i.test(d)) : [];
  const splitDetail = sinceChips.length > 0 && whoChips.length > 0;
  function pickHalf(since: string | null, who: string | null) {
    setPickSince(since);
    setPickWho(who);
    if (since && who) answer({ detail: `${since} · ${who}`.toUpperCase() });
  }

  // ── The card look: answers so far as rows, the open question in a card ────
  const canEdit = !isPending && s.step !== "sent" && s.step !== "fixed";
  const showTrail = s.step !== "review" && s.step !== "sent" && s.step !== "fixed";
  const cardNo = showTrail;
  const photoQ = s.lane === "fix" ? "Take a photo?" : "Take a photo of the screen?";
  const DETAIL_CLEAR: Partial<State> = { quickCount: 0, checks: [], checkFix: false, detail: null, kbHits: null, kbDone: false };
  /** Every question answered so far, in the order asked, with what "Change" clears. */
  const trail: { key: string; q: string; a: string; img?: string; clear: Partial<State> }[] = [];
  if (s.lane && look && s.lane !== startLane) {
    trail.push({ key: "lane", q: "Problem with", a: tile ? tile.label : look.label, clear: { ...EMPTY, lane: null } });
  }
  if (s.lane && s.areaId && !tileOwnsArea) {
    trail.push({ key: "area", q: AREA_Q[s.lane].split("?")[0], a: s.areaId === OTHER ? "Something else" : (area?.label ?? ""), clear: { areaId: null, itemId: null, custom: null, ...DETAIL_CLEAR } });
  }
  if (area && s.itemId) {
    trail.push({ key: "item", q: "Which one", a: s.itemId === OTHER ? "Something else" : softLabel(subject), clear: { itemId: null, custom: null, ...DETAIL_CLEAR } });
  }
  if (s.itemId === OTHER && s.custom) trail.push({ key: "custom", q: "In a few words", a: s.custom, clear: { custom: null } });
  quick.forEach((c, i) => {
    if (s.checks[i]) {
      trail.push({ key: `check${i}`, q: c.q, a: s.checks[i] === "yes" ? "Yes" : "No — tried it, still not working", clear: { checks: s.checks.slice(0, i), checkFix: false } });
    }
  });
  if (s.lane && s.detail !== null && s.lane !== "buy") {
    trail.push({ key: "detail", q: DETAIL_Q[s.lane].replace(/\?$/, ""), a: s.detail || "Skipped", clear: { detail: null } });
  }
  if (s.kbDone && s.kbHits?.length) trail.push({ key: "kb", q: "Tried the fix", a: "Still need help", clear: { kbDone: false } });
  if (s.lane === "fix" && (s.placeId || s.placeText)) {
    trail.push({ key: "place", q: "Where", a: place?.name ?? s.placeText ?? "", clear: { placeId: null, placeText: null, similar: null, similarDone: false } });
  }
  if (s.lane === "fix" && s.similarDone && (s.similar?.length ?? 0) > 0) {
    trail.push({ key: "similar", q: "Open reports here", a: "Mine is different", clear: { similarDone: false } });
  }
  if (s.lane === "fix" && s.danger !== null) trail.push({ key: "danger", q: "Could it hurt someone", a: s.danger ? "Yes — dangerous" : "No", clear: { danger: null } });
  if (s.lane === "it" && s.impact) {
    trail.push({ key: "impact", q: "Effect on work", a: IMPACTS.find((o) => o.value === s.impact)?.label ?? "", clear: { impact: null } });
  }
  if (s.lane === "buy" && s.qty) trail.push({ key: "qty", q: "How many", a: String(s.qty), clear: { qty: null } });
  if (s.lane === "buy" && s.neededBy) trail.push({ key: "needed", q: "Needed by", a: NEEDED_BY_LABEL[s.neededBy], clear: { neededBy: null } });
  if (s.lane === "buy" && s.reason) trail.push({ key: "reason", q: "Why", a: RQ_REASON_LABEL[s.reason], clear: { reason: null } });
  if (s.lane === "concern" && s.superior !== null) trail.push({ key: "superior", q: "About my superior", a: s.superior ? "Yes" : "No", clear: { superior: null } });
  if (s.lane === "concern" && s.anonOk && s.anonymous !== null) {
    trail.push({ key: "anon", q: "Sent as", a: s.anonymous ? "Anonymously" : "With my name", clear: { anonymous: null } });
  }
  if ((s.lane === "fix" || s.lane === "it") && s.photoDone) {
    trail.push({ key: "photo", q: "Photo", a: photo ? "1 photo" : "Skipped", img: photo?.url, clear: { photoDone: false } });
  }
  /** The open question's heading — the same words the chat bubbles used. */
  const heading: { q: string; help?: string } =
    s.step === "lane"
      ? { q: `Hi${firstName ? ` ${firstName}` : ""}! What do you need?`, help: "Tap one — or search below." }
      : s.step === "area"
        ? { q: s.lane ? AREA_Q[s.lane] : "", help: s.lane === "concern" ? "Only the people who handle it will see this." : undefined }
        : s.step === "item"
          ? { q: "Which one?" }
          : s.step === "custom"
            ? { q: "Tell us in a few words.", help: "Type it in the box below." }
            : s.step === "check"
              ? { q: quick[s.checks.length]?.q ?? "" }
              : s.step === "checkFix"
                ? { q: "Is it working now?" }
                : s.step === "detail"
                  ? { q: splitDetail ? "When did it start? Who has this problem?" : DETAIL_Q[s.lane ?? "fix"], help: splitDetail ? "Pick one from each row." : undefined }
                  : s.step === "kb"
                    ? { q: "Try this fix first?", help: "It usually works." }
                    : s.step === "place"
                      ? { q: "Where is it?" }
                      : s.step === "similar"
                        ? { q: "Someone already reported a problem here.", help: "Is it the same as yours? Tap it to join." }
                        : s.step === "danger"
                          ? { q: "Is it dangerous?", help: "Fire, shock, gas smell, something falling." }
                          : s.step === "impact"
                            ? { q: secondAsk ? "Is something not working right?" : "Has your work stopped?" }
                            : s.step === "qty"
                              ? { q: "How many?" }
                              : s.step === "needed"
                                ? { q: secondAsk ? "Do you need it this week?" : "Do you need it today?" }
                                : s.step === "reason"
                                  ? { q: "Why do you need it?" }
                                  : s.step === "superior"
                                    ? { q: "Is it about your boss?" }
                                    : s.step === "anon"
                                      ? { q: "Hide your name?", help: "If Yes, nobody will know it was you." }
                                      : s.step === "photo"
                                        ? { q: photoQ, help: s.lane === "fix" ? "It helps them bring the right tools." : "It helps them see the error." }
                                        : s.step === "note"
                                          ? { q: "Want to say more?", help: "Type it below, or tap No." }
                                          : { q: "Ready to send?", help: "Tap anything to change it." };

  if (!canReport) {
    return (
      <Frame lane={null} replyMinutes={replyMinutes} mood="worried">
        <div className="flex flex-col gap-3 px-3.5 py-4">
          <Bot>
            Hi{firstName ? ` ${firstName}` : ""}. Your login doesn&apos;t have access to Help &amp; Repairs yet, so I can&apos;t
            send anything for you. Ask your administrator to give you a role — until then, tell your supervisor.
          </Bot>
        </div>
      </Frame>
    );
  }

  return (
    <Frame lane={s.lane} replyMinutes={replyMinutes} mood={mood}>
      <AssistBackContext.Provider value={canBack ? back : null}>
      <div
        ref={logRef}
        // The question sits in the middle (`my-auto` on it, which stays safe
        // when a long list does overflow) and the log scrolls without a bar
        // (user 2026-11-26: "remove the scroll bar"). Wheel and touch still scroll.
        className="flex min-h-[40dvh] flex-col gap-2.5 px-3.5 pt-3.5 pb-3 [scrollbar-width:none] md:min-h-0 md:flex-1 md:overflow-y-auto [&::-webkit-scrollbar]:hidden"
        style={SPOOL_GLOW}
        aria-live="polite"
      >
        {/* ── The answers so far — one row each, "Change" walks back to it ──
            (user 2026-11-25: the "Yes or No Helper" card look, one question
            at a time). Read off the state, like the review, so a changed
            answer replaces its row instead of adding one. */}
        {showTrail && trail.length > 0 && (
          <ol aria-label="Your answers" className="flex flex-col gap-1.5">
            {trail.map((t) => (
              <li key={t.key}>
                {/* button-shape: exempt -- a row of the answers list, not an action button */}
                <button
                  type="button"
                  onClick={() => answer(t.clear)}
                  disabled={!canEdit}
                  className="flex w-full items-center gap-2.5 rounded-xl border border-border bg-surface/90 px-3 py-2 text-left text-[13px] shadow-sm backdrop-blur-sm hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-70"
                >
                  <span className="min-w-0 flex-1 text-muted-foreground">{t.q}</span>
                  <span className="flex min-w-0 items-center gap-1.5 text-right font-semibold text-foreground">
                    {t.img && (
                      // eslint-disable-next-line @next/next/no-img-element -- a local object URL preview
                      <img src={t.img} alt="" className="size-7 rounded-md border border-border object-cover" />
                    )}
                    {t.a}
                  </span>
                  {canEdit && <span className="text-xs font-semibold text-primary">Change</span>}
                </button>
              </li>
            ))}
          </ol>
        )}

        {/* ── The one question now open, in its card ─────────────────────── */}
        <div className="my-auto flex flex-col gap-3 px-2 py-3 motion-safe:animate-rise [&_[data-assist-chips]]:mx-auto [&_[data-assist-chips]]:justify-center [&_[data-assist-chips]]:pl-0">
          {at("lane") && <AssistBuddy size={52} className="mx-auto text-foreground" />}
          {cardNo && (
            <span className="text-center text-xs font-bold uppercase tracking-wider text-primary">Question {trail.length + 1}</span>
          )}

          {dangerous && s.lane === "fix" && !at("sent") && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 px-3 py-2.5 text-sm text-red-900 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-200"
            >
              <TriangleAlert className="mt-0.5 size-4 flex-none" aria-hidden="true" />
              <span>
                <b>Marked urgent</b> — whoever fixes it is alerted now and it is due today.{" "}
                {emergencyContact
                  ? `If anyone is hurt or in danger right now, call ${emergencyContact} first.`
                  : "If anyone is hurt or in danger right now, call your supervisor and the first-aider first."}
              </span>
            </div>
          )}

          {at("checkFix") && quick[s.checks.length] && (
            <div className="flex items-start gap-2.5 rounded-xl bg-amber-50 px-3.5 py-3 text-sm text-amber-950 dark:bg-amber-400/10 dark:text-amber-100">
              <span aria-hidden="true">👉</span>
              <span>
                <b className="text-amber-700 dark:text-amber-300">Try this:</b> {quick[s.checks.length].fix}
              </span>
            </div>
          )}

          {at("fixed") ? (
            <div className="flex flex-col items-center gap-2 text-center">
              <span className="flex size-16 items-center justify-center rounded-full bg-emerald-600 text-white">
                <Check className="size-8" strokeWidth={3} aria-hidden="true" />
              </span>
              <h2 className="text-xl font-extrabold text-balance">Great, it&apos;s working!</h2>
              <p className="text-sm text-muted-foreground">No request was raised, so nobody will chase you about it.</p>
            </div>
          ) : at("sent") ? null : (
            <div className="flex flex-col gap-1.5 text-center">
              <h2 className="text-xl font-extrabold leading-snug text-balance">{heading.q}</h2>
              {heading.help && <p className="text-sm text-muted-foreground">{heading.help}</p>}
            </div>
          )}

          {at("kb") &&
            s.kbHits?.map((h) => (
              <div key={h.id} className="overflow-hidden rounded-xl border border-sky-200 bg-surface text-left shadow-sm dark:border-sky-500/30">
                <div className="flex items-start gap-2.5 px-3 pt-2.5">
                  <span className="flex size-7 flex-none items-center justify-center rounded-lg bg-sky-100 text-sky-800 dark:bg-sky-400/15 dark:text-sky-300">
                    <BookOpen className="size-4" aria-hidden="true" />
                  </span>
                  <span className="flex flex-col gap-0.5">
                    <span className="text-sm font-semibold leading-5">{h.title}</span>
                    <span className="text-xs text-muted-foreground">{h.code}</span>
                  </span>
                </div>
                <div className="px-3 py-2.5">
                  <KbSteps steps={h.steps} />
                </div>
              </div>
            ))}

          {at("similar") && s.similar && (
            <SimilarReports items={s.similar} checkedAtMs={s.similarAt} dangerous={dangerous} joiningId={joiningId} onJoin={join} />
          )}

          {at("superior") && item?.sensitive && (
            <p className="rounded-xl bg-surface-muted px-3 py-2.5 text-center text-sm">
              This is a <b>sensitive</b> kind: only its named handler and committee can read it — not managers, not triage.
            </p>
          )}
          {at("anon") && s.superior && (
            <p className="rounded-xl bg-surface-muted px-3 py-2.5 text-center text-sm">
              It goes to a handler outside your reporting line. Your manager and anyone above them will not see it.
            </p>
          )}

          {at("review") && s.lane && (
            <>
              <div className="flex flex-col rounded-xl border border-border bg-surface text-left">
                <ReviewRow label="Problem" value={subject} onEdit={() => answer({ areaId: null, itemId: null, custom: null, quickCount: 0, checks: [], checkFix: false, detail: null, kbHits: null, kbDone: false })} />
                {triedFixes.length > 0 && <ReviewRow label="Already tried" plain value={triedFixes.join(" ")} />}
                {s.detail !== null && s.lane !== "buy" && (
                  <ReviewRow label={s.lane === "it" ? "Since when · who" : "What happened"} value={s.detail || "—"} onEdit={() => answer({ detail: null })} />
                )}
                {s.lane === "fix" && (
                  <>
                    <ReviewRow label="Where" value={place?.name ?? s.placeText ?? "—"} onEdit={() => answer({ placeId: null, placeText: null, similar: null, similarDone: false })} />
                    <ReviewRow
                      label="Dangerous"
                      plain
                      value={dangerous ? "Yes — urgent, due today" : "No"}
                      onEdit={s.itemId === OTHER ? () => answer({ danger: null }) : undefined}
                    />
                    <ReviewRow
                      label="Location (optional)"
                      plain
                      value={gps ? `Attached (${gps.lat.toFixed(3)}, ${gps.lng.toFixed(3)})` : (gpsNote ?? "Not attached")}
                      onEdit={gps ? () => setGps(null) : attachLocation}
                    />
                  </>
                )}
                {s.lane === "it" && (
                  <ReviewRow label="Effect on work" plain value={IMPACTS.find((o) => o.value === s.impact)?.label ?? "—"} onEdit={() => answer({ impact: null })} />
                )}
                {s.lane === "buy" && (
                  <>
                    <ReviewRow label="How many" plain value={String(s.qty ?? "—")} onEdit={() => answer({ qty: null })} />
                    <ReviewRow label="Needed by" plain value={s.neededBy ? NEEDED_BY_LABEL[s.neededBy] : "—"} onEdit={() => answer({ neededBy: null })} />
                    <ReviewRow label="Why" plain value={s.reason ? RQ_REASON_LABEL[s.reason] : "—"} onEdit={() => answer({ reason: null })} />
                  </>
                )}
                {s.lane === "concern" && (
                  <>
                    <ReviewRow label="About my superior" plain value={s.superior ? "Yes" : "No"} onEdit={() => answer({ superior: null })} />
                    {s.anonOk && (
                      <ReviewRow label="Sent as" plain value={s.anonymous ? "Anonymous — no name kept" : "With my name"} onEdit={() => answer({ anonymous: null })} />
                    )}
                  </>
                )}
                {(s.lane === "fix" || s.lane === "it") && (
                  <ReviewRow label="Photo" plain value={photo ? "1 photo attached" : "None"} onEdit={() => answer({ photoDone: false })} />
                )}
                <ReviewRow label="Note (optional)" value={note.trim() || "—"} onEdit={() => answer({ step: "note" })} />
              </div>
              {s.lane === "concern" && (
                <p className="rounded-xl border border-border bg-surface-muted/60 px-3 py-2.5 text-xs leading-5 text-muted-foreground">
                  {s.anonymous
                    ? "Anonymous: your name is not stored anywhere, so nobody can see who sent it. You get a private link once to follow it — keep it safe."
                    : "With your name: the person looking into it can reply to you, and you can follow it under My Reports."}{" "}
                  {s.superior || item?.sensitive
                    ? "Only the person looking into it" + (s.superior ? "" : " and a small committee") + " can read it."
                    : "The person looking into it and your unit's managers can read it."}
                </p>
              )}
            </>
          )}

          {serverError && at("review") && (
            <p role="alert" className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
              {serverError}
            </p>
          )}

          {at("sent") && receipt && !tracking && <Receipt r={receipt} />}
          {at("sent") && receipt && tracking && (
            <AnonymousReceipt
              refNo={receipt.ref_no}
              trackingUrl={tracking}
              responseDueAt={receipt.response_due_at}
              onDone={() => {
                setTracking(null);
                restart();
              }}
            />
          )}
        {/* ── The choices for the current question — right under it ──────── */}
        {at("lane") && (
          <>
            <div
              role="group"
              aria-label="What do you need"
              data-assist-chips
              className="ml-[34px] grid grid-cols-[repeat(2,6rem)] gap-2 motion-safe:animate-[rise_0.3s_ease_0.45s_both] sm:grid-cols-[repeat(4,6rem)]"
            >
              {TILES.map((t) => {
                const r = ROUTE_LOOK[t.lane];
                const Icon = t.icon;
                return (
                  // button-shape: exempt -- a picture tile answering the chat's first question, not an action button
                  <button
                    key={t.key}
                    type="button"
                    data-assist-chip
                    onClick={() => pickTile(t)}
                    title={r.sub}
                    className={`flex h-20 flex-col items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-border bg-surface px-1.5 text-xs font-semibold leading-tight shadow-sm transition hover:-translate-y-px hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${r.ring}`}
                  >
                    <span className={`flex size-8 items-center justify-center rounded-lg ${r.tile}`} aria-hidden="true">
                      <Icon className="size-[17px]" />
                    </span>
                    {t.label}
                  </button>
                );
              })}
            </div>
          </>
        )}

        {at("area") && (
          <Chips>
            {laneAreas.map((a) => (
              <Chip
                key={a.id}
                label={a.label}
                icon={assistIcon(a.icon)}
                tile={look?.tile}
                ring={look?.ring}
                onClick={() => answer({ areaId: a.id, itemId: null })}
              />
            ))}
            <Chip label="Something else" icon={PencilLine} onClick={pickOther} />
          </Chips>
        )}

        {at("item") && area && (
          <Chips>
            {shownItems.map((i) => (
              <Chip key={i.id} label={softLabel(i.label)} danger={i.dangerous} ring={look?.ring} onClick={() => pickItem(area, i)} />
            ))}
            {area.items.length > SHOW_ITEMS && !moreItems && (
              <Chip label={`More (${area.items.length - SHOW_ITEMS})`} onClick={() => setMoreItems(true)} />
            )}
            <Chip label="Something else" icon={PencilLine} onClick={() => pickItem(area, null)} />
          </Chips>
        )}

        {/* Typing in the box searches the whole catalog; the matches answer
            the same question the chips above do. */}
        {searching && draft.trim().length >= 2 &&
          (hits.length === 0 ? (
            <p className="pl-[34px] text-xs text-muted-foreground">
              {s.lane
                ? "Nothing matches — pick a choice, or press Send to say it in your own words."
                : "Nothing matches — pick what kind of help first."}
            </p>
          ) : (
            <Chips label="Matches" instant>
              {hits.map(({ area: a, item: i }) => (
                <Chip
                  key={i.id}
                  label={softLabel(i.label)}
                  sub={`${ROUTE_LOOK[a.lane].label} · ${a.label}`}
                  icon={assistIcon(a.icon)}
                  tile={ROUTE_LOOK[a.lane].tile}
                  danger={i.dangerous}
                  onClick={() => pickItem(a, i)}
                />
              ))}
            </Chips>
          ))}

        {at("check") && (
          <YesNo label="Yes or No" onYes={() => answer({ checks: [...s.checks, "yes"] })} onNo={() => answer({ checkFix: true })} />
        )}

        {at("checkFix") && (
          <YesNo
            label="Is it working now"
            onYes={() => answer({ step: "fixed" })}
            onNo={() => answer({ checks: [...s.checks, "tried"], checkFix: false })}
          />
        )}

        {at("detail") && splitDetail && (
          <>
            <span className="pl-[34px] text-xs font-semibold uppercase tracking-wide text-muted-foreground">When did it start</span>
            <Chips label="Since when">
              {sinceChips.map((d) => (
                <Chip key={d} label={d} ring={look?.ring} selected={pickSince === d} onClick={() => pickHalf(d, pickWho)} />
              ))}
            </Chips>
            <span className="pl-[34px] text-xs font-semibold uppercase tracking-wide text-muted-foreground">Who has this problem</span>
            <Chips label="Who's affected">
              {whoChips.map((d) => (
                <Chip key={d} label={d} ring={look?.ring} selected={pickWho === d} onClick={() => pickHalf(pickSince, d)} />
              ))}
            </Chips>
            <Chips>
              <Chip label="Type it" icon={PencilLine} onClick={focusBox} />
              <Chip label="Skip" onClick={() => answer({ detail: "" })} />
            </Chips>
          </>
        )}
        {at("detail") && !splitDetail && (
          <Chips>
            {detailChips.map((d) => (
              <Chip key={d} label={d} ring={look?.ring} onClick={() => answer({ detail: d.toUpperCase() })} />
            ))}
            <Chip label="Type it" icon={PencilLine} onClick={focusBox} />
            <Chip label="Skip" onClick={() => answer({ detail: "" })} />
          </Chips>
        )}

        {at("kb") && s.kbHits?.[0] && (
          <Chips>
            <Chip
              label="It worked"
              icon={Check}
              tile={ROUTE_LOOK.it.tile}
              onClick={() => {
                void kbFeedback(s.kbHits![0].id, true);
                answer({ step: "fixed" });
              }}
            />
            <Chip label="Still not working" onClick={() => answer({ kbDone: true })} />
          </Chips>
        )}

        {/* A list in the chat, narrowed by what is typed in the box; Send
            with a name that is not on it keeps the words as the place. */}
        {at("place") && !s.placeId && (
          <div
            role="group"
            aria-label="Places"
            data-assist-chips
            className="ml-[34px] flex max-w-md flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-sm motion-safe:animate-[rise_0.3s_ease_0.45s_both]"
          >
            <span className="px-3 py-2 text-xs text-muted-foreground">
              {places.length > 0
                ? "Pick the place, or type it below if it isn't listed"
                : "Type it below — building, floor, line, machine"}
            </span>
            {shownPlaces.map((p) => (
              // button-shape: exempt -- a row of the place list, not an action button
              <button
                key={p.id}
                type="button"
                data-assist-chip
                onClick={() => pickPlace(p.id)}
                className="flex min-h-10 items-center gap-2.5 border-t border-border px-3 py-1.5 text-left text-[13.5px] font-medium hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <MapPin className="size-4 flex-none text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1">{p.name}</span>
                {p.code && <span className="text-xs tabular-nums text-muted-foreground">{p.code}</span>}
              </button>
            ))}
          </div>
        )}

        {at("similar") && (
          <Chips>
            <Chip label="No, mine is different" onClick={() => answer({ similarDone: true })} disabled={joiningId !== null} />
          </Chips>
        )}

        {at("danger") && (
          <YesNo label="Is it dangerous" onYes={() => answer({ danger: true })} onNo={() => answer({ danger: false })} />
        )}

        {at("impact") && (
          // Two Yes / No questions for the three answers: stopped = cannot_work,
          // not stopped but not right = degraded, neither = a plain request.
          <YesNo
            label={secondAsk ? "Is something not working right" : "Has your work stopped"}
            onYes={() => answer({ impact: secondAsk ? "degraded" : "cannot_work" })}
            onNo={() => (secondAsk ? answer({ impact: "request" }) : setSecondAsk(true))}
          />
        )}

        {at("qty") && (
          <Chips>
            {QTY_CHIPS.map((n) => (
              <Chip key={n} label={String(n)} ring={look?.ring} onClick={() => answer({ qty: n })} />
            ))}
            <Chip label="Other" icon={PencilLine} onClick={focusBox} />
          </Chips>
        )}

        {at("needed") && (
          // Today? then This week? — otherwise this month.
          <YesNo
            label={secondAsk ? "Do you need it this week" : "Do you need it today"}
            onYes={() => answer({ neededBy: secondAsk ? "week" : "today" })}
            onNo={() => (secondAsk ? answer({ neededBy: "month" }) : setSecondAsk(true))}
          />
        )}

        {at("reason") && (
          <Chips>
            {RQ_REASONS.map((k) => (
              <Chip key={k} label={RQ_REASON_LABEL[k]} ring={look?.ring} onClick={() => answer({ reason: k })} />
            ))}
          </Chips>
        )}

        {at("superior") && (
          <YesNo label="Is it about your boss" onYes={() => answer({ superior: true })} onNo={() => answer({ superior: false })} />
        )}

        {at("anon") && (
          <YesNo label="Hide your name" onYes={() => answer({ anonymous: true })} onNo={() => answer({ anonymous: false })} />
        )}

        {at("photo") && (
          <Chips label="Photo">
            <PhotoCapture
              value={photo}
              onChange={(p) => {
                if (!p) return;
                setPhoto(p);
                answer({ photoDone: true });
              }}
              takeLabel="Yes, take photo"
            />
            <Chip label="No" onClick={() => answer({ photoDone: true })} />
          </Chips>
        )}

        {at("note") && (
          <Chips>
            <Chip label={note.trim() ? "Keep my note" : "No"} onClick={() => answer({ noteAsked: true, step: "review" })} />
          </Chips>
        )}

        {at("review") && (
          <Chips label="Send">
            {s.lane === "fix" && !gps && (
              <Chip
                label={locating ? "Finding you…" : "Attach my location (optional)"}
                icon={LocateFixed}
                onClick={attachLocation}
                disabled={locating}
              />
            )}
            <Button type="button" data-assist-chip onClick={submit} disabled={isPending}>
              {isPending ? "Sending…" : SEND_LABEL(s.lane, dangerous, s.anonymous === true)}
            </Button>
          </Chips>
        )}

        {at("sent") && receipt && !tracking && (
          <Chips label="What next">
            {receipt.ticket_id && (
              <Link href={`/resolve/tickets/${receipt.ticket_id}`} data-assist-chip className={PRIMARY_LINK}>
                Open it <ChevronRight className="size-4" aria-hidden="true" />
              </Link>
            )}
            <Chip label="Something else" icon={PencilLine} onClick={() => restart()} />
          </Chips>
        )}

        {at("fixed") && (
          <Chips>
            <Chip label="Ask about something else" onClick={() => restart()} />
          </Chips>
        )}


          {canBack && (
            // button-shape: exempt -- a quiet text link under the question, not an action button
            <button type="button" onClick={back} className="mx-auto text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground">
              ← Back
            </button>
          )}
        </div>

        <div ref={endRef} />
      </div>
      </AssistBackContext.Provider>

      {/* ── One chat box, the same on every step ─────────────────────────── */}
      <div className={ANSWER_BAR}>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            sendBox();
          }}
        >
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            {/* caps-input: exempt -- one chat box for a search query and free text; every answer it stores is upper-cased on send */}
            <Input
              id={CHAT_BOX_ID}
              value={draft}
              uppercase={false}
              disabled={!boxOn}
              placeholder={box?.hint ?? "Tap a choice above"}
              aria-label={box?.hint ?? "Tap a choice above"}
              inputMode={at("qty") ? "numeric" : undefined}
              maxLength={box?.max}
              className="rounded-full pl-8"
              onChange={(e) => {
                setDraft(e.target.value);
                if (searching) requestAnimationFrame(() => endRef.current?.scrollIntoView({ block: "end" }));
              }}
              onKeyDown={(e) => {
                // ↑ from an empty box steps up into the newest row of choices.
                if (e.key !== "ArrowUp" || draft) return;
                const rows = logRef.current?.querySelectorAll("[data-assist-chips]");
                const first = rows?.[rows.length - 1]?.querySelector<HTMLElement>("[data-assist-chip]");
                if (first) {
                  e.preventDefault();
                  first.focus();
                }
              }}
            />
          </div>
          <Button type="submit" aria-label="Send" className="w-9 flex-none px-0" disabled={!boxOn || !draft.trim()}>
            <ArrowUp aria-hidden="true" />
          </Button>
        </form>
      </div>
    </Frame>
  );
}

// ── The derived step ──────────────────────────────────────────────────────────

/** The first question the lane still needs answered. */
function nextStep(s: State): Step {
  if (s.step === "sent" || s.step === "fixed") return s.step;
  if (!s.lane) return "lane";
  if (!s.areaId) return "area";
  if (!s.itemId) return "item";
  if (s.itemId === OTHER && !s.custom) return "custom";
  if (s.checks.length < s.quickCount) return s.checkFix ? "checkFix" : "check";
  if (s.lane !== "buy" && s.detail === null) return "detail";
  if (s.lane === "it" && s.kbHits && s.kbHits.length > 0 && !s.kbDone) return "kb";
  if (s.lane === "fix") {
    if (!s.placeId && !s.placeText) return "place";
    if (s.similar === null && s.placeId) return "place"; // still checking
    if ((s.similar?.length ?? 0) > 0 && !s.similarDone) return "similar";
    if (s.itemId === OTHER && s.danger === null) return "danger";
  }
  if (s.lane === "it" && !s.impact) return "impact";
  if (s.lane === "buy") {
    if (!s.qty) return "qty";
    if (!s.neededBy) return "needed";
    if (!s.reason) return "reason";
  }
  if (s.lane === "concern") {
    if (s.superior === null) return "superior";
    if (s.anonOk && s.anonymous === null) return "anon";
  }
  if ((s.lane === "fix" || s.lane === "it") && !s.photoDone) return "photo";
  return "review";
}

const AREA_Q: Record<AssistLane, string> = {
  fix: "What is broken?",
  it: "What is not working?",
  buy: "What do you need?",
  concern: "What is it about?",
};
/** "What happened" choices when no catalog item supplies its own — the person
 *  picked "Something else" before choosing an area. */
const DETAIL_FALLBACK: Record<AssistLane, string[]> = {
  fix: ["Just started", "Since yesterday", "Keeps happening"],
  it: ["Just me", "My whole team", "Since today"],
  buy: [],
  concern: ["Happened once", "Keeps happening"],
};
const DETAIL_Q: Record<AssistLane, string> = {
  fix: "What is wrong with it?",
  it: "What is wrong?",
  buy: "",
  concern: "What happened?",
};
function SEND_LABEL(lane: AssistLane | null, dangerous: boolean, anonymous: boolean) {
  if (lane === "fix") return dangerous ? "Send urgent report" : "Send report";
  if (lane === "it") return "Send to IT desk";
  if (lane === "buy") return "Send request";
  return anonymous ? "Send anonymously" : "Send";
}

// ── Pieces ────────────────────────────────────────────────────────────────────

/**
 * "Thread spools" — the conversation's background (user 2026-11-25, picked
 * from the background artifact): four soft glows in thread colours, like
 * spools out of focus, over the page's own background token. Each glow is a
 * colour mixed toward transparent, so it sits as lightly on the dark theme as
 * on the light one. The default `background-attachment: scroll` keeps the
 * glows still while the messages scroll over them.
 */
const SPOOL_GLOW: React.CSSProperties = {
  backgroundImage: [
    "radial-gradient(160px 160px at 8% 18%, color-mix(in srgb, #f59e0b 18%, transparent), transparent 70%)",
    "radial-gradient(200px 200px at 92% 30%, color-mix(in srgb, #ec4899 14%, transparent), transparent 70%)",
    "radial-gradient(220px 220px at 20% 92%, color-mix(in srgb, #10b981 16%, transparent), transparent 70%)",
    "radial-gradient(180px 180px at 85% 95%, color-mix(in srgb, #3b82f6 16%, transparent), transparent 70%)",
  ].join(", "),
};

/**
 * Green Yes, red No — for the quick-fix questions.
 *
 * A COMPACT, MATCHED PAIR (user 2026-11-30, screenshot 103326, artifact "Yes No
 * Answers": "compacted and neat"). The card centres its answer row
 * (`[&_[data-assist-chips]]:mx-auto`), and a centred grid of `1fr` columns
 * shrinks to its words, so the two came out uneven, bulky and 16px-round. Two
 * FIXED 112px columns make the pair the same size whatever the word, at 40px
 * tall with the app's 8px button corner. The 34px left indent was from when the
 * answers sat under a chat bubble; the centring already overrode it.
 */
function YesNo({ label, onYes, onNo }: { label: string; onYes: () => void; onNo: () => void }) {
  const base =
    "flex h-10 items-center justify-center gap-1.5 rounded-control border-[1.5px] text-[15px] font-bold transition hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
  return (
    <div
      role="group"
      aria-label={label}
      data-assist-chips
      className="grid grid-cols-[repeat(2,7rem)] gap-2 motion-safe:animate-[rise_0.3s_ease_0.45s_both]"
    >
      {/* button-shape: exempt -- the big Yes / No answer of the quick-fix check, not an action button */}
      <button
        type="button"
        data-assist-chip
        onClick={onYes}
        className={`${base} border-emerald-600 bg-emerald-50 text-emerald-700 dark:border-emerald-400 dark:bg-emerald-400/10 dark:text-emerald-300`}
      >
        <Check className="size-4" strokeWidth={3} aria-hidden="true" />
        Yes
      </button>
      {/* button-shape: exempt -- the big Yes / No answer of the quick-fix check, not an action button */}
      <button
        type="button"
        data-assist-chip
        onClick={onNo}
        className={`${base} border-red-600 bg-red-50 text-red-700 dark:border-red-400 dark:bg-red-400/10 dark:text-red-300`}
      >
        <X className="size-4" strokeWidth={3} aria-hidden="true" />
        No
      </button>
    </div>
  );
}

function Frame({
  lane,
  replyMinutes,
  mood,
  children,
}: {
  lane: AssistLane | null;
  replyMinutes: number;
  mood: BuddyMood;
  children: React.ReactNode;
}) {
  return (
    // EDGE TO EDGE on a desktop (user 2026-11-26): no gap above, left, right or
    // below — <main> drops its padding while this frame is on screen
    // (app/(app)/layout.tsx), so no border or rounding of its own either.
    // One screen on a desktop: the conversation scrolls inside the frame and
    // the answers stay docked at its foot, so the page itself never scrolls.
    // The frame FILLS what is left of <main> (flex-1, down from the page and
    // AssistLayout) rather than guessing it as 100dvh minus a constant — the
    // constant missed the Help & Repairs Back bar (2026-11-04) and the page
    // grew a scrollbar (user 2026-11-26).
    <section
      aria-label="Garment Assist"
      data-assist-frame
      className="flex w-full flex-col overflow-hidden bg-background md:min-h-[26rem] md:flex-1"
    >
      <AssistHeader
        back={<ResolveBackLink />}
        mood={mood}
        status={
          lane === "it"
            ? `IT desk replies in about ${replyMinutes} min`
            : lane === "concern"
              ? "Goes to an independent handler"
              : lane === "buy"
                ? "Goes to Stores"
                : "Goes straight to the right person"
        }
      />
      {children}
    </section>
  );
}

function Receipt({ r }: { r: AssistReceipt }) {
  const firstBy = r.lane === "it" || r.lane === "concern" ? r.response_due_at : null;
  return (
    <div className="flex flex-col gap-3">
      {/* The "Sent!" card of the Yes or No Helper: a big tick and the number to quote. */}
      <div className="flex flex-col items-center gap-1.5 text-center">
        <span className="flex size-16 items-center justify-center rounded-full bg-emerald-600 text-white">
          <Check className="size-8" strokeWidth={3} aria-hidden="true" />
        </span>
        <h2 className="mt-1 text-xl font-extrabold">Sent!</h2>
        <span className="text-2xl font-extrabold tabular-nums text-primary">{r.ref_no}</span>
        <span className="text-sm text-muted-foreground">
          {r.needs_sorting ? "It will be passed to the right person shortly" : `${r.owner_name ?? "The right person"} has it`}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {firstBy && (
          <div className="flex flex-col gap-0.5 rounded-lg bg-surface-muted px-2.5 py-2">
            <span className="text-[11px] text-muted-foreground">First reply by</span>
            <span className="text-sm font-semibold">{fmtDateTime(firstBy)}</span>
          </div>
        )}
        {r.due_at && r.lane !== "concern" && (
          <div className="flex flex-col gap-0.5 rounded-lg bg-surface-muted px-2.5 py-2">
            <span className="text-[11px] text-muted-foreground">{r.lane === "buy" ? "Needed by" : "Due by"}</span>
            <span className="text-sm font-semibold">{fmtDateTime(r.due_at)}</span>
          </div>
        )}
      </div>
      <p className="text-xs leading-5 text-muted-foreground">You&apos;ll get a notification as it moves. Follow it under My Reports.</p>
    </div>
  );
}
