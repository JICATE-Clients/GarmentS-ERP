"use client";

import { useState } from "react";
import { BellRing, Play, Volume2, VolumeX } from "lucide-react";
import { sendMyUrgentTestAlert } from "@/lib/notifications/actions";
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
  /** The urgent self-test's progress line ("Arrives in 10 s — switch away now"). */
  const [test, setTest] = useState<{ tone: "info" | "ok" | "err"; text: string } | null>(null);
  const [testing, setTesting] = useState(false);

  /**
   * SEND ME AN URGENT ALERT — the artifact's "Send an urgent one", for real.
   * `delayS` 0 tests the app OPEN (pop-up + tone here); 10 leaves time to switch
   * to another app or lock the screen, which tests the phone's own pop-up, sound
   * and buzz. The wait runs in this tab, so the tab must stay open meanwhile.
   */
  async function sendTest(delayS: number) {
    if (testing) return;
    setTesting(true);
    try {
      for (let s = delayS; s > 0; s--) {
        setTest({ tone: "info", text: `Arrives in ${s} s — switch to another app or lock the screen now.` });
        await new Promise((r) => setTimeout(r, 1000));
      }
      setTest({ tone: "info", text: "Sending…" });
      const res = await sendMyUrgentTestAlert();
      setTest(
        res.ok
          ? {
              tone: "ok",
              text: res.pushSent
                ? `Sent — to this screen and ${res.pushSent} device${res.pushSent === 1 ? "" : "s"}.`
                : "Sent to this screen. No device has alerts turned on, so nothing reaches the phone when the app is closed.",
            }
          : { tone: "err", text: res.error },
      );
    } catch {
      setTest({ tone: "err", text: "Could not send — check the connection and try again." });
    } finally {
      setTesting(false);
    }
  }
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
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {/* button-shape: exempt -- inline text actions in a menu row */}
        <button
          type="button"
          disabled={testing}
          onClick={() => void sendTest(0)}
          className="flex items-center gap-1 rounded px-1.5 py-1 text-xs font-semibold text-danger hover:bg-surface-muted disabled:opacity-60"
        >
          <BellRing className="h-3.5 w-3.5" aria-hidden /> Send me an urgent test alert
        </button>
        {/* button-shape: exempt -- inline text action in a menu row */}
        <button
          type="button"
          disabled={testing}
          onClick={() => void sendTest(10)}
          className="rounded px-1.5 py-1 text-xs font-semibold text-muted-foreground hover:bg-surface-muted hover:text-foreground disabled:opacity-60"
        >
          …in 10 s
        </button>
      </div>
      {test && (
        <p
          role="status"
          className={test.tone === "err" ? "text-xs text-danger" : test.tone === "ok" ? "text-xs text-success" : "text-xs text-muted-foreground"}
        >
          {test.text}
        </p>
      )}
    </div>
  );
}
