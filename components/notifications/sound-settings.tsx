"use client";

import { useState } from "react";
import { Play, Volume2, VolumeX } from "lucide-react";
import { ToggleGroup } from "@/components/ui/segmented";
import {
  ALERT_TONES,
  playAlertTone,
  readSoundPrefs,
  writeSoundPrefs,
  type AlertTone,
  type SoundPrefs,
} from "@/lib/notifications/sound";

/**
 * The alert sound, set from the bell (user 2026-12-02, artifact "Notifications &
 * Sound"): on / off, which tone, how loud, and a Test. It is this BROWSER's
 * choice — the shop-floor PC can ring loud while the office laptop stays soft.
 * It governs the tone the app plays while open; the phone's own sound for a
 * background alert is set in the phone's settings, which no site can reach.
 *
 * Mounted only while the bell is open, so reading localStorage in the initial
 * state never meets a server render.
 */
export function SoundSettings() {
  const [prefs, setPrefs] = useState<SoundPrefs>(readSoundPrefs);
  const save = (p: Partial<SoundPrefs>) => {
    const next = { ...prefs, ...p };
    setPrefs(next);
    writeSoundPrefs(next);
    return next;
  };

  return (
    <div className="space-y-1.5 px-2 py-1.5">
      {/* button-shape: exempt -- a menu row, the same shape as PushToggle beside it */}
      <button
        type="button"
        onClick={() => {
          const next = save({ on: !prefs.on });
          if (next.on) playAlertTone(next.tone, next.volume);
        }}
        className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded px-2 py-1.5 text-xs text-muted-foreground hover:bg-surface-muted hover:text-foreground"
      >
        {prefs.on ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
        {prefs.on ? "Turn off the alert sound" : "Turn on the alert sound"}
      </button>
      {prefs.on && (
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup<AlertTone>
            label="Alert sound"
            quiet
            value={prefs.tone}
            options={ALERT_TONES}
            onChange={(tone) => {
              const next = save({ tone });
              playAlertTone(next.tone, next.volume);
            }}
          />
          <label className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
            <Volume2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="sr-only">Volume</span>
            {/* autofill: exempt -- a range slider has no suggestion list */}
            <input
              type="range"
              min={10}
              max={100}
              step={5}
              value={prefs.volume}
              onChange={(e) => save({ volume: Number(e.target.value) })}
              onPointerUp={() => playAlertTone(prefs.tone, prefs.volume)}
              className="min-w-0 flex-1 accent-[var(--primary)]"
              aria-label="Alert volume"
            />
          </label>
          {/* button-shape: exempt -- a small inline Test link in a menu row */}
          <button
            type="button"
            onClick={() => playAlertTone(prefs.tone, prefs.volume)}
            className="flex items-center gap-1 rounded px-1.5 py-1 text-xs font-semibold text-primary hover:bg-surface-muted"
          >
            <Play className="h-3 w-3" aria-hidden /> Test
          </button>
        </div>
      )}
    </div>
  );
}
