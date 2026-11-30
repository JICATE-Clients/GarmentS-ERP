"use client";

import { useCallback, useSyncExternalStore } from "react";
import { Type } from "lucide-react";
import { cn } from "@/lib/utils";
import { DropdownMenu, type DropdownItem } from "@/components/ui/dropdown-menu";
import { useTypeScale } from "@/components/shell/type-scale-toggle";
import { PAGE_SIZE_OPTIONS, usePageSize } from "@/lib/page-size";
import {
  ACCENTS,
  ACCENT_ATTR,
  ACCENT_STORAGE_KEY,
  FONTS,
  FONT_ATTR,
  FONT_STORAGE_KEY,
  STYLES,
  STYLE_ATTR,
  STYLE_STORAGE_KEY,
  isAccentId,
  isFontId,
  isStyleId,
} from "@/lib/appearance";

/**
 * One preference held in localStorage and on <html> — the same external-store
 * shape as `useTypeScale`: APPEARANCE_INIT_SCRIPT has already applied it
 * before React exists. The default id writes no attribute, so the default look
 * is globals.css and nothing else.
 */
function createPreference(key: string, attr: string, fallback: string, valid: (v: unknown) => boolean) {
  const listeners = new Set<() => void>();

  const read = (): string => {
    try {
      const raw = localStorage.getItem(key);
      return valid(raw) ? (raw as string) : fallback;
    } catch {
      return fallback;
    }
  };

  const apply = (id: string) => {
    if (id === fallback) document.documentElement.removeAttribute(attr);
    else document.documentElement.setAttribute(attr, id);
  };

  const subscribe = (onChange: () => void) => {
    listeners.add(onChange);
    // Keeps other tabs of the app in step.
    const onStorage = (e: StorageEvent) => {
      if (e.key !== key) return;
      apply(read());
      onChange();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(onChange);
      window.removeEventListener("storage", onStorage);
    };
  };

  const write = (id: string) => {
    try {
      localStorage.setItem(key, id);
    } catch {
      /* preference just won't persist */
    }
    apply(id);
    for (const l of listeners) l();
  };

  return { read, subscribe, write, server: () => fallback };
}

const fontPref = createPreference(FONT_STORAGE_KEY, FONT_ATTR, FONTS[0].id, isFontId);
const accentPref = createPreference(ACCENT_STORAGE_KEY, ACCENT_ATTR, ACCENTS[0].id, isAccentId);
const stylePref = createPreference(STYLE_STORAGE_KEY, STYLE_ATTR, STYLES[0].id, isStyleId);

function usePreference(pref: ReturnType<typeof createPreference>) {
  const value = useSyncExternalStore(pref.subscribe, pref.read, pref.server);
  const set = useCallback((id: string) => pref.write(id), [pref]);
  return [value, set] as const;
}

/**
 * The topbar "T" button (client 2026-09-17: "use it as the theme changer").
 * Three sections in one menu, each an independent choice:
 *
 *   Look    New look / Classic      — sizes and weights (lib/type-scale.ts)
 *   Font    five faces              — each name drawn in its own face
 *   Colour  six hues                — each with a swatch
 *   Rows    10 / 30 / 50 / 100      — rows per page on every list (lib/page-size.ts)
 *
 * Rows per page is here because it is the one GLOBAL home for a choice every
 * list otherwise offers locally: the "Rows" picker under a paginated list
 * writes the same key, so either control changes every list at once (user,
 * 2026-09-22: "global pagination option").
 *
 * Choosing applies at once, so the screen behind the menu IS the preview, and
 * any font meets any colour. The sun/moon button beside it stays light/dark;
 * every colour has both.
 *
 * Built on `DropdownMenu`, so ↑/↓/Enter/Esc behave as in every other menu. The
 * button stays tinted while New look is on, as the old toggle was.
 */
/**
 * The appearance choices as menu items — ONE list, read by `AppearanceMenu`
 * (the phone's top bar) and by the sidebar dock's Appearance section on a
 * desktop (user 2026-10-01: "move the theme and appearance to the bottom
 * area"), so the two can never offer different options.
 */
export function useAppearanceItems() {
  const { scale, setScale } = useTypeScale();
  const [font, setFont] = usePreference(fontPref);
  const [accent, setAccent] = usePreference(accentPref);
  const [style, setStyle] = usePreference(stylePref);
  const [pageSize, setPageSize] = usePageSize();
  const compact = scale === "compact";

  const items: DropdownItem[] = [
    { label: "New look", section: "Look", checked: compact, onClick: () => setScale("compact") },
    { label: "Classic", section: "Look", checked: !compact, onClick: () => setScale("standard") },
    ...STYLES.map(
      (st): DropdownItem => ({
        label: st.label,
        section: "Style",
        checked: style === st.id,
        onClick: () => setStyle(st.id),
      }),
    ),
    ...FONTS.map(
      (f): DropdownItem => ({
        label: f.label,
        section: "Font",
        checked: font === f.id,
        labelStyle: { fontFamily: `${f.family}, sans-serif` },
        onClick: () => setFont(f.id),
      }),
    ),
    ...ACCENTS.map(
      (a): DropdownItem => ({
        label: a.label,
        section: "Colour",
        checked: accent === a.id,
        swatch: a.swatch ?? a.light.primary,
        onClick: () => setAccent(a.id),
      }),
    ),
    ...PAGE_SIZE_OPTIONS.map(
      (n): DropdownItem => ({
        label: `${n} rows`,
        section: "Rows per page",
        checked: pageSize === n,
        onClick: () => setPageSize(n),
      }),
    ),
  ];

  const fontLabel = FONTS.find((f) => f.id === font)?.label ?? FONTS[0].label;
  const accentLabel = ACCENTS.find((a) => a.id === accent)?.label ?? ACCENTS[0].label;
  const styleLabel = STYLES.find((st) => st.id === style)?.label ?? STYLES[0].label;
  const summary = `${compact ? "New look" : "Classic"} · ${styleLabel} · ${fontLabel} · ${accentLabel} · ${pageSize} rows`;

  return { items, summary, compact, styleLabel };
}

export function AppearanceMenu() {
  const { items, summary, compact } = useAppearanceItems();

  return (
    <span title={`Appearance: ${summary}`}>
      <DropdownMenu
        items={items}
        label={`Appearance: ${summary}. Change look, font, colour or rows per page.`}
        trigger={<Type className="h-4 w-4" />}
        triggerClassName={cn(
          "flex h-8 w-8 items-center justify-center rounded-md hover:bg-surface-muted hover:text-foreground",
          compact ? "bg-primary-soft text-primary" : "text-muted-foreground",
        )}
      />
    </span>
  );
}
