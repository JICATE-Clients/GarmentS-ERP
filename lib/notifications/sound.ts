"use client";

/**
 * THE IN-APP ALERT SOUND (user 2026-12-02, artifact "Notifications & Sound",
 * https://claude.ai/artifact/8ouyrCAm48mqrYHEEutdpy — "send an urgent one, apply").
 *
 * With the app OPEN an alert used to make no sound at all — the bell count rose
 * and nothing else. This plays a tone the moment a new alert arrives. With the app
 * in the BACKGROUND or CLOSED the phone plays its own sound: no browser lets a
 * site choose that one, so this file never runs there (app/sw.ts does vibration).
 *
 * The tones are SYNTHESISED, not files: nothing to download, nothing to cache, and
 * the same tone on every device. They sit between 1 and 3 kHz — where a phone
 * speaker is loudest and machine noise on a factory floor is thinnest — with a hard
 * attack so they cut through, and pass a limiter so a loud setting never clips.
 *
 * "Urgent" (the artifact's urgent alert: three rising notes, twice) is the default
 * for every alert, by the user's choice. A person can change tone, volume or turn
 * it off from the bell; that choice lives in this browser only.
 */
export type AlertTone = "urgent" | "bell" | "clear" | "soft";

export const ALERT_TONES: { value: AlertTone; label: string }[] = [
  { value: "urgent", label: "Urgent" },
  { value: "bell", label: "Bell" },
  { value: "clear", label: "Clear" },
  { value: "soft", label: "Soft" },
];

type Note = [freq: number, at: number, dur: number];
const TONES: Record<AlertTone, { wave: OscillatorType; level: number; notes: Note[] }> = {
  urgent: {
    wave: "square",
    // Measured 2026-12-02 (headless render): at 0.35 Urgent peaked at -9 dBFS,
    // the quietest of the four, while being the default. 1.0 brings it to the
    // limiter's ceiling with Bell — the limiter, not this number, stops clipping.
    level: 1.0,
    notes: [[1047, 0, 0.1], [1319, 0.13, 0.1], [1568, 0.26, 0.16], [1047, 0.55, 0.1], [1319, 0.68, 0.1], [1568, 0.81, 0.16]],
  },
  bell: { wave: "sine", level: 0.8, notes: [[988, 0, 0.9], [1976, 0, 0.5], [1480, 0, 0.35]] },
  clear: { wave: "triangle", level: 0.8, notes: [[1319, 0, 0.11], [1760, 0.12, 0.22]] },
  soft: { wave: "sine", level: 1.0, notes: [[880, 0, 0.35]] },
};

export type SoundPrefs = { on: boolean; volume: number; tone: AlertTone };
const KEY = "raagam.alertSound";
const DEFAULTS: SoundPrefs = { on: true, volume: 85, tone: "urgent" };

export function readSoundPrefs(): SoundPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const p = JSON.parse(raw) as Partial<SoundPrefs>;
    return {
      on: typeof p.on === "boolean" ? p.on : DEFAULTS.on,
      volume: typeof p.volume === "number" ? Math.min(100, Math.max(0, p.volume)) : DEFAULTS.volume,
      tone: p.tone && p.tone in TONES ? p.tone : DEFAULTS.tone,
    };
  } catch {
    return DEFAULTS; // private window / blocked storage: the default still sounds
  }
}

export function writeSoundPrefs(p: SoundPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* not saved — the choice holds for this page only */
  }
}

let ctx: AudioContext | null = null;
let out: GainNode | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.15;
    out = ctx.createGain();
    out.connect(limiter);
    limiter.connect(ctx.destination);
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

/**
 * BROWSERS MUTE A PAGE UNTIL THE PERSON HAS TOUCHED IT. An AudioContext made
 * before any tap starts `suspended`, so the first alert of the day would be
 * silent. The first pointer or key press anywhere wakes it; after that every
 * alert sounds. Called once from the app shell.
 */
export function unlockAlertSound(): () => void {
  const stop = () => {
    window.removeEventListener("pointerdown", wake, true);
    window.removeEventListener("keydown", wake, true);
  };
  function wake() {
    audio();
    stop();
  }
  window.addEventListener("pointerdown", wake, true);
  window.addEventListener("keydown", wake, true);
  return stop;
}

export function playAlertTone(tone: AlertTone, volume: number): void {
  const c = audio();
  if (!c || !out) return;
  out.gain.value = (volume / 100) * 0.9;
  const t = TONES[tone];
  const t0 = c.currentTime + 0.03;
  for (const [f, at, dur] of t.notes) {
    const o = c.createOscillator();
    const g = c.createGain();
    const lp = c.createBiquadFilter();
    o.type = t.wave;
    o.frequency.value = f;
    lp.type = "lowpass";
    lp.frequency.value = 4200;
    g.gain.setValueAtTime(0, t0 + at);
    g.gain.linearRampToValueAtTime(t.level, t0 + at + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + at + dur + 0.12);
    o.connect(lp);
    lp.connect(g);
    g.connect(out);
    o.start(t0 + at);
    o.stop(t0 + at + dur + 0.15);
  }
}

/**
 * ONE TAB RINGS, NOT EVERY TAB. Each open tab receives the same Realtime row, so
 * three tabs meant three tones on top of each other. The first tab to claim the
 * alert's id plays it; the claim is a short-lived localStorage key all tabs share.
 * Only a tab in FRONT may claim — anything else is the phone's job (the push).
 */
export function playForAlert(id: string): void {
  // In FRONT means visible AND focused — the same test app/sw.ts uses to stay quiet.
  // A visible window behind another app gets the phone's own pop-up and sound, so
  // ringing here as well would sound twice.
  if (typeof document === "undefined" || document.visibilityState !== "visible" || !document.hasFocus()) return;
  const prefs = readSoundPrefs();
  if (!prefs.on) return;
  try {
    const k = `raagam.rang:${id}`;
    if (localStorage.getItem(k)) return;
    localStorage.setItem(k, String(Date.now()));
    setTimeout(() => {
      try {
        localStorage.removeItem(k);
      } catch {
        /* ignore */
      }
    }, 60_000);
  } catch {
    /* no storage: ring anyway — a doubled tone beats a missed one */
  }
  playAlertTone(prefs.tone, prefs.volume);
}
