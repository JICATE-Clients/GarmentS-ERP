"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useOverlayFocus } from "@/lib/use-overlay-focus";
import { useRouter } from "next/navigation";
import {
  Search,
  Loader2,
  ArrowRight,
  Building2,
  Truck,
  Users,
  Package,
  ClipboardList,
  FileText,
  Star,
  Clock,
  type LucideIcon,
} from "lucide-react";
import { searchNav } from "@/components/shell/nav-search";
import { visibleModules } from "@/components/navigation/navigation-config";
import { useAppUser } from "@/lib/auth/permission-context";
import { useFavorites } from "@/lib/use-favorites";
import { useRecent, recordRecent } from "@/lib/use-recent";
import type { SearchEntity, SearchResult } from "@/lib/search/types";
import { cn } from "@/lib/utils";

/** Client-side group label + icon per record entity. */
const ENTITY_META: Record<SearchEntity, { label: string; icon: LucideIcon }> = {
  order: { label: "Orders", icon: ClipboardList },
  invoice: { label: "Invoices", icon: FileText },
  customer: { label: "Customers", icon: Building2 },
  vendor: { label: "Vendors", icon: Truck },
  product: { label: "Products", icon: Package },
  employee: { label: "Employees", icon: Users },
};

/** Fixed group order (records) — mirrors the ranking priority. */
const ENTITY_ORDER: SearchEntity[] = [
  "order",
  "invoice",
  "customer",
  "vendor",
  "product",
  "employee",
];

const DEBOUNCE_MS = 250;
const MIN_QUERY = 2;

/** A normalized, selectable palette row (nav or record). */
interface FlatItem {
  key: string;
  icon: LucideIcon;
  title: string;
  sub: string;
  href: string;
  /** Nav rows can be pinned to Favorites; records can't. */
  pinnable?: boolean;
}

interface Group {
  label: string;
  items: FlatItem[];
}

export function SearchPalette({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const user = useAppUser();
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const [query, setQuery] = useState("");
  const [records, setRecords] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  // Permission-filtered modules for local nav search — the same filter as the
  // sidebar (a module with none of its pages ticked is not offered, 2026-11-16).
  const modules = useMemo(() => visibleModules(user), [user]);

  // Favorites (pinned modules) + recent items — re-read from storage on open.
  const { favorites, toggle, isFavorite } = useFavorites(isOpen);
  const recent = useRecent(isOpen);

  // Reset transient state each time the palette opens; focus the input.
  useEffect(() => {
    if (isOpen) {
      setQuery("");
      setRecords([]);
      setActiveIndex(0);
      // Focus after the portal paints.
      const t = setTimeout(() => inputRef.current?.focus(), 20);
      return () => clearTimeout(t);
    }
  }, [isOpen]);

  // Hand focus back to whatever opened the palette. ⌘K then Escape without
  // navigating used to leave focus on <body>, so the next Tab restarted from the
  // top of the document (client 2026-07-25). The input focus above already
  // covers focus-IN, so this is only about the return trip; the hook's own
  // Escape defers to the input's, which preventDefaults first.
  useOverlayFocus(isOpen, onClose, panelRef);

  // Lock body scroll while open.
  useEffect(() => {
    if (!isOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [isOpen]);

  // Debounced record fetch, with stale-response cancellation.
  useEffect(() => {
    const q = query.trim();
    if (q.length < MIN_QUERY) {
      setRecords([]);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          setRecords([]);
          return;
        }
        const data = (await res.json()) as { results: SearchResult[] };
        setRecords(data.results ?? []);
      } catch (err) {
        if ((err as Error).name !== "AbortError") setRecords([]);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, DEBOUNCE_MS);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [query]);

  // Build grouped, ordered results: Navigation first, then record entities.
  const groups = useMemo<Group[]>(() => {
    const out: Group[] = [];

    // Default view (no/short query): Recent, then Favorites (pinned modules).
    if (query.trim().length < MIN_QUERY) {
      if (recent.length)
        out.push({
          label: "Recent",
          items: recent.map((r) => ({
            key: `recent:${r.href}`,
            icon: Clock,
            title: r.title,
            sub: r.sub ?? "",
            href: r.href,
          })),
        });
      const favModules = modules.filter((m) => favorites.includes(m.href));
      if (favModules.length)
        out.push({
          label: "Favorites",
          items: favModules.map((m) => ({
            key: `fav:${m.href}`,
            icon: m.icon,
            title: m.label,
            sub: m.href,
            href: m.href,
            pinnable: true,
          })),
        });
      return out;
    }

    const navRows = searchNav(query, modules, undefined, user);
    if (navRows.length)
      out.push({
        label: "Navigation",
        items: navRows.map((r) => ({
          key: r.key,
          icon: r.icon,
          title: r.title,
          sub: r.sub,
          href: r.href,
          pinnable: true,
        })),
      });

    for (const type of ENTITY_ORDER) {
      const items = records.filter((r) => r.type === type);
      if (!items.length) continue;
      const icon = ENTITY_META[type].icon;
      out.push({
        label: ENTITY_META[type].label,
        items: items.map((r) => ({
          key: `${r.type}:${r.id}`,
          icon,
          title: r.title,
          sub: r.subtitle,
          href: r.href,
        })),
      });
    }

    return out;
  }, [query, modules, records, recent, favorites, user]);

  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  // Keep the highlight in range as the list changes.
  useEffect(() => {
    setActiveIndex((i) => (i >= flat.length ? 0 : i));
  }, [flat.length]);

  function go(item: FlatItem) {
    recordRecent({ href: item.href, title: item.title, sub: item.sub });
    onClose();
    router.push(item.href);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (flat.length ? (i + 1) % flat.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) =>
        flat.length ? (i - 1 + flat.length) % flat.length : 0,
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = flat[activeIndex];
      if (target) go(target);
    }
  }

  if (!mounted || !isOpen) return null;

  const q = query.trim();
  const showEmpty = q.length >= MIN_QUERY && !loading && flat.length === 0;
  let runningIndex = -1;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-start justify-center">
      {/* Scrim */}
      <div
        className="absolute inset-0 bg-black/40"
        onClick={onClose}
        aria-hidden
      />

      {/* Panel */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Search everywhere"
        className="relative mt-[10vh] flex max-h-[70vh] w-[92%] max-w-xl flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-lg"
      >
        {/* Input row. The input keeps `outline-none` — a ring across a
            full-width palette row reads as noise — so the divider carries the
            focus signal instead of nothing. */}
        <div className="flex items-center gap-2 border-b border-border px-3 focus-within:border-primary">
          {loading ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
          ) : (
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          )}
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search customers, orders, invoices, pages…"
            className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="hidden shrink-0 rounded border border-border bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">
            Esc
          </kbd>
        </div>

        {/* Results */}
        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {q.length < MIN_QUERY && groups.length === 0 && (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">
              Type at least {MIN_QUERY} characters to search records and pages.
              <br />
              Pin a page with the ★ to see it here.
            </p>
          )}

          {showEmpty && (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">
              No results for “{q}”.
            </p>
          )}

          {groups.map((group) => (
            <div key={group.label} className="py-1">
              <p className="px-4 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {group.label}
              </p>
              {group.items.map((item) => {
                runningIndex += 1;
                const active = runningIndex === activeIndex;
                const idx = runningIndex;
                const Icon = item.icon;
                const pinned = item.pinnable && isFavorite(item.href);
                return (
                  <div
                    key={item.key}
                    onMouseEnter={() => setActiveIndex(idx)}
                    className={cn(
                      "flex items-center gap-1 pr-2",
                      active ? "bg-surface-muted" : "hover:bg-surface-muted",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => go(item)}
                      className="flex min-w-0 flex-1 items-center gap-3 px-4 py-2 text-left text-sm"
                    >
                      <span
                        className={cn(
                          "flex h-8 w-8 shrink-0 items-center justify-center rounded-md",
                          active
                            ? "bg-primary/10 text-primary"
                            : "bg-surface-muted text-muted-foreground",
                        )}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-foreground">
                          {item.title}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {item.sub}
                        </span>
                      </span>
                      {active && !item.pinnable && (
                        <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                      )}
                    </button>
                    {item.pinnable && (
                      <button
                        type="button"
                        aria-label={pinned ? "Unpin" : "Pin to favorites"}
                        title={pinned ? "Unpin" : "Pin to favorites"}
                        onClick={() => toggle(item.href)}
                        className={cn(
                          "flex h-8 w-8 shrink-0 items-center justify-center rounded-md hover:bg-surface",
                          pinned ? "text-warning" : "text-muted-foreground",
                        )}
                      >
                        <Star className={cn("h-4 w-4", pinned && "fill-current")} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
