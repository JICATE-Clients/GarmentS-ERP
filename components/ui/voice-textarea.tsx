"use client";

import { useEffect, useRef, type ComponentProps } from "react";
import { Mic, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup } from "@/components/ui/segmented";
import { useTamilTyping } from "@/components/ui/use-tamil-typing";
import { useVoiceTyping, type VoiceLang as Lang } from "@/components/ui/use-voice-typing";
import { cn } from "@/lib/utils";
import { toTamil } from "@/lib/tamil-translit";

/**
 * A REASON BOX YOU CAN SPEAK INTO, IN TAMIL OR ENGLISH (user 2026-11-05: "in
 * all request reasons I want Tamil and English typing, and also voice — if
 * they click the mic and talk it should print as letters in the reason box").
 *
 * Typing: the box takes whatever the keyboard sends, so Tamil typing is the
 * device's Tamil keyboard (Gboard on a phone, the Windows Tamil keyboard on a
 * PC). Tamil has no capitals, so the CAPITALS rule leaves it exactly as typed.
 *
 * Voice: the browser's own speech recognition (Chrome, Edge, Android; Safari
 * where it ships it) in `ta-IN` or `en-IN`, chosen with the தமிழ் / EN switch
 * beside the mic. Each finished phrase is ADDED after what is already in the
 * box — never replacing it — so a reason can be part typed, part spoken, and
 * in both languages. The words still being heard show greyed under the box
 * until the phrase ends. English that is spoken is capitalised like English
 * that is typed, so the stored value obeys the same rule either way.
 *
 * Needs internet (the browser sends the audio to its own speech service) and
 * a one-time microphone permission. Where the browser has no recognition
 * (Firefox), the mic does not render — the box is a plain reason box there.
 *
 * TAMIL LETTERS FROM AN ENGLISH KEYBOARD (same day: "if I select Tamil the
 * letters can be English or Tamil, the wording should show the Tamil
 * letters"). With தமிழ் on, a word typed in English letters turns into Tamil
 * script the moment it ends (space, Enter, punctuation, or leaving the box) —
 * "thalaivali " becomes "தலைவலி ". The word being typed shows its Tamil under
 * the box first, so the operator sees it before it lands. Voice in Tamil does
 * the same to any English words the recogniser hears ("fever"). The rules are
 * `lib/tamil-translit.ts`, in the browser — nothing is sent anywhere. English
 * keeps the CAPITALS rule; Tamil mode turns it off for this box, because case
 * picks the letter there (n ந/ன, N ண; l ல, L ள).
 *
 * The listening is `use-voice-typing.ts` and the Tamil letters are
 * `use-tamil-typing.ts`, both shared with Ask GarmentS.
 *
 * The mic and the switch are buttons, so Tab still lands only on fields
 * (AGENTS.md "Tab lands on fields"); they are mouse / touch controls.
 */

const LANG_KEY = "raagam.voice-lang";

export function VoiceTextarea({
  value,
  onValueChange,
  className,
  ...props
}: Omit<ComponentProps<typeof Textarea>, "value" | "onChange"> & {
  value: string;
  onValueChange: (next: string) => void;
}) {
  // The latest box value, for a phrase that finishes after more was typed.
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);

  function add(text: string, l: Lang) {
    const said = text.trim();
    if (!said) return;
    // Lower-cased first: a recogniser's "Fever" must not read F/E as the long-vowel keys.
    const words = l === "en-IN" ? said.toUpperCase() : toTamil(said.toLowerCase());
    const before = latest.current;
    const next = before && !/\s$/.test(before) ? `${before} ${words}` : `${before}${words}`;
    latest.current = next;
    onValueChange(next);
  }

  const { supported, lang, pickLang, listening, heard, problem, start, stop } = useVoiceTyping({
    onPhrase: add,
    langKey: LANG_KEY,
    defaultLang: "ta-IN",
  });
  const tamil = lang === "ta-IN";
  const { typing, preview, onChange, onBlur } = useTamilTyping({ on: tamil, onValueChange });

  return (
    <div className="space-y-1.5">
      <Textarea
        {...props}
        className={className}
        // caps-input: exempt -- in Tamil mode case picks the Tamil letter (n ந/ன, N ண), and the English letters are converted to Tamil script; English mode keeps capitals
        uppercase={tamil ? false : props.uppercase}
        lang={tamil ? "ta" : undefined}
        value={value}
        onChange={onChange}
        onBlur={(e) => {
          onBlur(e);
          props.onBlur?.(e);
        }}
      />
      {typing && (
        <p className="text-sm text-muted-foreground">
          <span className="font-mono text-xs">{typing}</span> → <span className="font-medium text-foreground">{preview}</span>
          <span className="ml-2 text-xs">space to place it</span>
        </p>
      )}
      {heard && <p className="text-sm italic text-muted-foreground">{heard}…</p>}
      {supported && (
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup<Lang>
            label="Voice language"
            value={lang}
            onChange={pickLang}
            options={[
              { value: "ta-IN", label: "தமிழ்" },
              { value: "en-IN", label: "English" },
            ]}
          />
          <Button
            type="button"
            size="sm"
            variant={listening ? "primary" : "outline"}
            aria-pressed={listening}
            aria-label={listening ? "Stop voice typing" : "Speak the reason"}
            onClick={() => (listening ? stop() : start())}
            className={cn(listening && "bg-rose-600 hover:bg-rose-700")}
          >
            {listening ? <Square className="size-3.5 fill-current" /> : <Mic className="size-4" />}
            {listening ? "Stop" : "Speak"}
          </Button>
          {listening && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">
              <span className="size-2 rounded-full bg-rose-500 motion-safe:animate-pulse" />
              Listening in {lang === "ta-IN" ? "Tamil" : "English"}…
            </span>
          )}
          {problem && !listening && <span className="text-xs text-rose-600 dark:text-rose-400">{problem}</span>}
        </div>
      )}
    </div>
  );
}
