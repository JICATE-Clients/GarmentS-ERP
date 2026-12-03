"use client";

import { useState, type ChangeEvent, type FocusEvent } from "react";
import { tamilWord } from "@/lib/tamil-translit";

/**
 * TAMIL LETTERS FROM AN ENGLISH KEYBOARD, for any text box. Lifted out of
 * `voice-textarea.tsx` (user 2026-12-03: Ask GarmentS should convert Tanglish too), so
 * the HR reason boxes and the chat type Tamil the same way.
 *
 * While `on`, a word typed in English letters turns into Tamil script the moment it
 * ends — space, Enter, punctuation, or leaving the box. The rules are
 * `lib/tamil-translit.ts`, in the browser; nothing is sent anywhere.
 *
 * `keepCodes` leaves a word in CAPITALS, or one carrying a digit or / & @ _, exactly as
 * typed: a question names records ("RE 0038", "PO", "T&A", "ASMARA"), and a code in
 * Tamil letters finds nothing.
 */
export function useTamilTyping({
  on,
  onValueChange,
  keepCodes = false,
}: {
  on: boolean;
  onValueChange: (next: string) => void;
  keepCodes?: boolean;
}) {
  // The English-letter word just before the caret, still being typed.
  const [typing, setTyping] = useState("");

  /** The English-letter word that ends at `end`, unless it is one to leave alone. */
  function wordBefore(text: string, end: number): string {
    const before = text.slice(0, end);
    const word = /[A-Za-z]+$/.exec(before)?.[0] ?? "";
    if (!word || !keepCodes) return word;
    const token = /\S+$/.exec(before)?.[0] ?? word;
    return word === word.toUpperCase() || /[\d/&@_]/.test(token) ? "" : word;
  }

  /** Convert the word that ends at `end` in `text`, if there is one. */
  function convertBefore(text: string, end: number): { text: string; caret: number } | null {
    const word = wordBefore(text, end);
    if (!word) return null;
    const ta = tamilWord(word);
    const at = end - word.length;
    return { text: text.slice(0, at) + ta + text.slice(end), caret: at + ta.length };
  }

  function onChange(e: ChangeEvent<HTMLTextAreaElement>) {
    const el = e.target;
    const text = el.value;
    if (!on) {
      setTyping("");
      onValueChange(text);
      return;
    }
    const caret = el.selectionStart ?? text.length;
    const last = text[caret - 1] ?? "";
    // A word just ended — turn the English letters before it into Tamil.
    if (/[\s.,!?;:)\]-]/.test(last)) {
      const done = convertBefore(text, caret - 1);
      if (done) {
        setTyping("");
        onValueChange(done.text);
        // Put the caret back after the space / mark the operator just typed.
        requestAnimationFrame(() => {
          try {
            // Unless more was typed meanwhile — then the caret is already further on.
            if (el.value === done.text) el.setSelectionRange(done.caret + 1, done.caret + 1);
          } catch {
            // the box was closed in between
          }
        });
        return;
      }
    }
    setTyping(wordBefore(text, caret));
    onValueChange(text);
  }

  function onBlur(e: FocusEvent<HTMLTextAreaElement>) {
    if (!on || !typing) return;
    const el = e.target;
    const done = convertBefore(el.value, el.selectionStart ?? el.value.length);
    setTyping("");
    if (done) onValueChange(done.text);
  }

  /** The text with its last, still-open word converted — for sending without a final space. */
  function finish(text: string): string {
    if (!on || !typing) return text;
    setTyping("");
    return convertBefore(text, text.length)?.text ?? text;
  }

  return { typing: on ? typing : "", preview: on && typing ? tamilWord(typing) : "", onChange, onBlur, finish };
}
