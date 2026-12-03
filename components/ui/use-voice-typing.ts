"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/**
 * THE ONE MICROPHONE (user 2026-12-03: "the mic is already there in HR, use that as
 * a shared component"). Lifted out of `voice-textarea.tsx` unchanged, so the HR
 * reason boxes and Ask GarmentS listen through the same code.
 *
 * It hears and reports; it never writes. Each finished phrase is handed to
 * `onPhrase` exactly as recognised, and the caller decides what that means — a
 * reason box capitalises it or turns it into Tamil script, a chat keeps it as said.
 *
 * Browser speech recognition (Chrome, Edge, Android; Safari where it ships it).
 * Needs internet and a one-time microphone permission. `supported` is false where
 * the browser has none (Firefox), and the caller then draws no mic.
 */

export type VoiceLang = "ta-IN" | "en-IN";

// The Web Speech API is not in TypeScript's DOM library yet — the slice we use.
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type RecognitionCtor = new () => Recognition;
function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const noSubscribe = () => () => {};
function savedLang(key: string, fallback: VoiceLang): VoiceLang {
  if (typeof window === "undefined") return fallback;
  try {
    const saved = localStorage.getItem(key);
    if (saved === "ta-IN" || saved === "en-IN") return saved;
  } catch {
    // private window / blocked storage — the default stands
  }
  return fallback;
}

const MIC_ERRORS: Record<string, string> = {
  "not-allowed": "Microphone is blocked — allow it from the lock icon in the address bar.",
  "service-not-allowed": "Microphone is blocked — allow it from the lock icon in the address bar.",
  "no-speech": "Didn't hear anything — tap the mic and speak again.",
  "audio-capture": "No microphone found on this device.",
  network: "Voice typing needs internet.",
};

export function useVoiceTyping({
  onPhrase,
  langKey,
  defaultLang,
}: {
  onPhrase: (text: string, lang: VoiceLang) => void;
  /** Where this kind of box remembers its language. */
  langKey: string;
  defaultLang: VoiceLang;
}) {
  // Known only in the browser: the server (and hydration) say no mic, then the
  // browser's answer takes over — so the two renders never disagree.
  const supported = useSyncExternalStore(noSubscribe, () => !!recognitionCtor(), () => false);
  // Read lazily; a language switch is not drawn until `supported`, so it never hydrates.
  const [lang, setLang] = useState<VoiceLang>(() => savedLang(langKey, defaultLang));
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [problem, setProblem] = useState("");
  const rec = useRef<Recognition | null>(null);
  // The latest handler, for a phrase that finishes several renders after the mic started.
  const phrase = useRef(onPhrase);
  useEffect(() => {
    phrase.current = onPhrase;
  });

  // Leaving the screen mid-sentence turns the microphone off.
  useEffect(() => () => rec.current?.abort(), []);

  function start(l: VoiceLang = lang) {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = l;
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) phrase.current(res[0].transcript, l);
        else interim += res[0].transcript;
      }
      setHeard(interim);
    };
    r.onerror = (e) => {
      if (e.error !== "aborted") setProblem(MIC_ERRORS[e.error] ?? "Voice typing stopped — tap the mic to try again.");
    };
    r.onend = () => {
      if (rec.current === r) {
        rec.current = null;
        setListening(false);
        setHeard("");
      }
    };
    rec.current = r;
    setProblem("");
    setHeard("");
    setListening(true);
    try {
      r.start();
    } catch {
      setListening(false);
      setProblem("Voice typing could not start — tap the mic again.");
    }
  }

  function pickLang(next: VoiceLang) {
    setLang(next);
    try {
      localStorage.setItem(langKey, next);
    } catch {
      // per-viewer convenience only
    }
    // Switching mid-sentence restarts the mic in the new language.
    if (listening) {
      rec.current?.abort();
      start(next);
    }
  }

  return {
    supported,
    lang,
    pickLang,
    listening,
    /** The words still being heard, before the phrase ends. */
    heard,
    problem,
    start: () => start(),
    /** Finish: the phrase in progress still arrives. */
    stop: () => rec.current?.stop(),
    /** Drop: whatever was being said is thrown away. */
    cancel: () => rec.current?.abort(),
  };
}
