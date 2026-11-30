"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Image as ImageIcon, Loader2, Send, SwitchCamera, X, Zap, ZapOff } from "lucide-react";
import { Input } from "@/components/ui/input";
import { ToggleGroup } from "@/components/ui/segmented";
import { useModalGuard, useUnsavedGuard } from "@/lib/reload-guard";
import { ATTACHMENT_MAX_BYTES } from "@/lib/comms/types";
import { cn } from "@/lib/utils";
import type { CommMember } from "@/lib/comms/types";
import { clock, deviceProblem, FACING_KEY, LIMIT_SEC, pickMime, savedFacing, type Facing } from "./clip-recorder";
import { MentionList, mentionBest, mentionCandidates, mentionOftenCount } from "./mention-list";

/**
 * THE CAMERA FILLS THE SCREEN, LIKE WHATSAPP'S (user 2026-11-24, screenshot of
 * WhatsApp's camera + artifact "Chat camera — full screen": "apply"). Before
 * this, 📹 opened a 280px box above the message bar, so most of what the
 * operator pointed at was hidden behind the chat.
 *
 * - One screen for both: Photo · Video switch at the bottom. 📹 opens it on
 *   Video, 📎 ▸ Camera on Photo.
 * - The picture is edge to edge (`object-cover`); ✕, flash and switch-camera
 *   float over it. Nothing uploads until Send on the check screen, which shows
 *   the photo / clip full screen with a caption box.
 * - Photo mode opens the camera WITHOUT the microphone, so a webcam with no
 *   mic can still take a photo; Video reopens with sound.
 * - The camera stays open on the check screen, so Retake is instant.
 * - Esc is one layer: check screen → camera, recording → discard, camera → close.
 * - Portaled to <body> (a fixed overlay inside a transformed pane would be
 *   clipped) and registered with the reload guard, being a hand-rolled overlay.
 */

export type CameraMode = "photo" | "video";
type Phase = "starting" | "ready" | "recording" | "review" | "sending";
type Shot = { file: File; url: string; kind: CameraMode };

function stamp(): string {
  return new Date().toTimeString().slice(0, 5).replace(":", "");
}

export function CameraScreen({
  initialMode,
  onSend,
  onClose,
  onProblem,
  onGallery,
  members = [],
  meId,
  frequentMentions = [],
}: {
  initialMode: CameraMode;
  /** The chat's members, for the caption's @ list — the message box's own. */
  members?: CommMember[];
  meId?: string;
  frequentMentions?: string[];
  /** Uploads and posts the file with its caption; true when it was sent. */
  onSend: (file: File, caption: string | null) => Promise<boolean>;
  onClose: () => void;
  onProblem: (text: string) => void;
  /** Opens the device's photo / video chooser instead. */
  onGallery: () => void;
}) {
  const [mode, setMode] = useState<CameraMode>(initialMode);
  const [phase, setPhase] = useState<Phase>("starting");
  const [sec, setSec] = useState(0);
  const [shot, setShot] = useState<Shot | null>(null);
  const [caption, setCaption] = useState("");
  const [facing, setFacing] = useState<Facing>(savedFacing);
  const [lens, setLens] = useState<Facing | null>(null);
  const [canFlip, setCanFlip] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const [torch, setTorch] = useState(false);
  const [failed, setFailed] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const discardRef = useRef(false);
  const liveRef = useRef<HTMLVideoElement | null>(null);
  const shutterRef = useRef<HTMLButtonElement | null>(null);
  const sendRef = useRef<HTMLButtonElement | null>(null);
  useModalGuard(true);
  useUnsavedGuard(phase === "recording" || phase === "sending" || !!shot);

  /* @ IN THE CAPTION (user 2026-11-30, screenshot 1000267277, artifact "Camera
     Caption Mentions": "camera field in no visible in mentions"). The caption was
     a plain box, so "@P" offered nobody while the message box beside it lists the
     chat's members. Same list, same order (mention-list.tsx); a pick inserts
     "@Name ", and the composer's `withTokens` turns it into a real mention on
     Send, as it already did for a name typed out in full. */
  const captionRef = useRef<HTMLInputElement | null>(null);
  const [mention, setMention] = useState<{ query: string; from: number } | null>(null);
  const [hi, setHi] = useState(0);
  const candidates = mention ? mentionCandidates(members, mention.query, meId, frequentMentions) : [];

  function readMention(el: HTMLInputElement) {
    const at = el.selectionStart ?? el.value.length;
    if (at !== (el.selectionEnd ?? at)) {
      setMention(null);
      return;
    }
    const before = el.value.slice(0, at);
    const hit = /(^|\s)@([\p{L}\p{N}._-]{0,30})$/u.exec(before);
    if (!hit) {
      setMention(null);
      setHi(0);
      return;
    }
    setMention({ query: hit[2], from: before.length - hit[2].length - 1 });
    setHi(mentionBest(mentionCandidates(members, hit[2], meId, frequentMentions), hit[2]));
  }

  function pickMention(m: CommMember) {
    const el = captionRef.current;
    if (!mention || !el) return;
    const name = (m.full_name ?? "someone").trim();
    const end = el.selectionStart ?? caption.length;
    const next = `${caption.slice(0, mention.from)}@${name} ${caption.slice(end)}`;
    const caret = mention.from + name.length + 2;
    setCaption(next);
    setMention(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }

  // Open the camera — again on a flip, and on a switch between Photo (no mic)
  // and Video (with sound).
  useEffect(() => {
    let alive = true;
    if (!window.isSecureContext) {
      onProblem("The camera works only on the secure (https) Pulse address.");
      onClose();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || (mode === "video" && !pickMime("video"))) {
      onProblem("This browser cannot open the camera. Try Chrome, Edge or Safari.");
      onClose();
      return;
    }
    navigator.mediaDevices
      .getUserMedia({
        audio: mode === "video",
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: { ideal: facing } },
      })
      .then((stream) => {
        if (!alive) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (liveRef.current) {
          liveRef.current.srcObject = stream;
          void liveRef.current.play().catch(() => {});
        }
        const track = stream.getVideoTracks()[0];
        const opened = track?.getSettings().facingMode;
        setLens(opened === "environment" ? "environment" : opened === "user" ? "user" : null);
        const caps = (track?.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean };
        setHasTorch(!!caps.torch);
        setTorch(false);
        setPhase((p) => (p === "starting" ? "ready" : p));
        if (opened) {
          void navigator.mediaDevices
            .enumerateDevices()
            .then((all) => {
              if (alive) setCanFlip(all.filter((d) => d.kind === "videoinput").length > 1);
            })
            .catch(() => {});
        }
      })
      .catch((err) => {
        if (!alive) return;
        onProblem(deviceProblem(mode === "video" ? "video" : "photo", err));
        onClose();
      });
    return () => {
      alive = false;
      discardRef.current = true;
      if (recRef.current && recRef.current.state !== "inactive") recRef.current.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
    // Reopened per lens and per mode; the composer remounts this for each use.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facing, mode]);

  // The keyboard lands on the button that acts next.
  useEffect(() => {
    if (phase === "ready") shutterRef.current?.focus();
    if (phase === "review") sendRef.current?.focus();
  }, [phase]);

  // The timer, and the stop at the limit.
  useEffect(() => {
    if (phase !== "recording") return;
    const t = window.setInterval(() => {
      setSec((s) => {
        const next = s + 1;
        if (next >= LIMIT_SEC.video && recRef.current?.state === "recording") recRef.current.stop();
        return next;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [phase]);

  useEffect(() => () => {
    if (shot) URL.revokeObjectURL(shot.url);
  }, [shot]);

  // The page behind does not scroll while the camera covers it.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  function takePhoto() {
    const v = liveRef.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext("2d")?.drawImage(v, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `Photo ${stamp()}.jpg`, { type: "image/jpeg" });
        setShot({ file, url: URL.createObjectURL(blob), kind: "photo" });
        setPhase("review");
      },
      "image/jpeg",
      0.9,
    );
  }

  function startRecording() {
    const stream = streamRef.current;
    if (!stream) return;
    const mime = pickMime("video");
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 64_000, videoBitsPerSecond: 800_000 });
    } catch (err) {
      onProblem(deviceProblem("video", err));
      return;
    }
    const chunks: Blob[] = [];
    discardRef.current = false;
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    rec.onstop = () => {
      recRef.current = null;
      if (discardRef.current) return;
      const type = mime.split(";")[0];
      const blob = new Blob(chunks, { type });
      const file = new File([blob], `Video clip ${stamp()}.${type.endsWith("webm") ? "webm" : "mp4"}`, { type });
      if (file.size > ATTACHMENT_MAX_BYTES) {
        onProblem(`That clip is ${Math.ceil(file.size / 1024 / 1024)} MB; a file can be at most ${ATTACHMENT_MAX_BYTES / 1024 / 1024} MB.`);
        setPhase("ready");
        return;
      }
      setShot({ file, url: URL.createObjectURL(blob), kind: "video" });
      setPhase("review");
    };
    rec.start(1000);
    recRef.current = rec;
    setSec(0);
    setPhase("recording");
  }

  function shutter() {
    if (phase === "recording") {
      if (recRef.current?.state === "recording") recRef.current.stop();
      return;
    }
    if (phase !== "ready") return;
    if (mode === "photo") takePhoto();
    else startRecording();
  }

  function flip() {
    const next: Facing = facing === "user" ? "environment" : "user";
    try {
      window.localStorage.setItem(FACING_KEY, next);
    } catch {
      // Private browsing: the flip still works, it is just not remembered.
    }
    setPhase("starting");
    setFacing(next);
  }

  function switchMode(next: CameraMode) {
    if (next === mode || phase === "recording") return;
    setPhase("starting");
    setMode(next);
  }

  function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const on = !torch;
    void track
      .applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] })
      .then(() => setTorch(on))
      .catch(() => setHasTorch(false));
  }

  function retake() {
    setShot(null);
    setCaption("");
    setFailed(false);
    setSec(0);
    setPhase(streamRef.current ? "ready" : "starting");
  }

  function discardRecording() {
    discardRef.current = true;
    if (recRef.current?.state === "recording") recRef.current.stop();
    setSec(0);
    setPhase("ready");
  }

  async function send() {
    if (!shot || phase === "sending") return;
    setPhase("sending");
    setFailed(false);
    const ok = await onSend(shot.file, caption.trim() || null);
    if (ok) onClose();
    else {
      // The reason is on the composer's problem line, under this screen.
      setFailed(true);
      setPhase("review");
    }
  }

  const reviewing = (phase === "review" || phase === "sending") && !!shot;
  const recording = phase === "recording";
  // Only a self-view is mirrored: a back camera shows the world as it is.
  const mirror = lens !== "environment";
  const round = "flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50";

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={reviewing ? (shot?.kind === "video" ? "Check the video clip" : "Check the photo") : "Camera"}
      className="fixed inset-0 z-[100] overflow-hidden bg-black text-white"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        if (reviewing) retake();
        else if (recording) discardRecording();
        else onClose();
      }}
    >
      {/* The live picture stays mounted under the check screen so Retake is instant. */}
      <video
        ref={liveRef}
        muted
        playsInline
        aria-label="Camera"
        className={cn("absolute inset-0 h-full w-full object-cover", mirror && "-scale-x-100", reviewing && "invisible")}
      />

      {reviewing && shot ? (
        <>
          {shot.kind === "photo" ? (
            // eslint-disable-next-line @next/next/no-img-element -- a local blob: URL, nothing for next/image to optimise
            <img src={shot.url} alt="The photo you took" className="absolute inset-0 h-full w-full object-contain" />
          ) : (
            <video src={shot.url} controls playsInline aria-label="The video clip you recorded" className="absolute inset-0 h-full w-full object-contain" />
          )}
          <div className="absolute inset-x-4 top-[max(1rem,env(safe-area-inset-top))] flex items-center justify-between">
            {/* button-shape: exempt -- a round 44px icon over the full-screen picture */}
            <button type="button" onClick={retake} disabled={phase === "sending"} aria-label="Retake" title="Retake (Esc)" className={round}>
              <X className="h-6 w-6" aria-hidden />
            </button>
          </div>
          <div className="absolute inset-x-0 bottom-0 bg-black/70 px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3">
            {failed && (
              <p role="alert" className="mx-auto mb-2 max-w-xl text-sm text-red-300">
                Not sent. Close the camera to see why, or press Send to try again.
              </p>
            )}
            <div className="relative mx-auto flex max-w-xl items-center gap-2">
              {mention && candidates.length > 0 && (
                <MentionList
                  candidates={candidates}
                  oftenCount={mentionOftenCount(candidates, mention.query, frequentMentions)}
                  hi={hi}
                  onPick={pickMention}
                  className="absolute bottom-full left-0 z-20 mb-2 text-foreground"
                />
              )}
              <Input
                ref={captionRef}
                value={caption}
                onChange={(e) => {
                  setCaption(e.target.value);
                  readMention(e.target);
                }}
                onSelect={(e) => readMention(e.currentTarget)}
                onKeyDown={(e) => {
                  // An open @ list owns ↑ ↓, Enter, Tab and Esc; Enter sends only when it is shut.
                  if (mention && candidates.length > 0 && !e.nativeEvent.isComposing) {
                    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                      e.preventDefault();
                      e.stopPropagation();
                      setHi((h) => (h + (e.key === "ArrowDown" ? 1 : candidates.length - 1)) % candidates.length);
                      return;
                    }
                    if (e.key === "Enter" || e.key === "Tab") {
                      e.preventDefault();
                      e.stopPropagation();
                      pickMention(candidates[Math.min(hi, candidates.length - 1)]);
                      return;
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setMention(null);
                      return;
                    }
                  }
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void send();
                  }
                }}
                placeholder="Add a caption…"
                aria-label="Caption"
                disabled={phase === "sending"}
                className="h-12 flex-1 rounded-full border-0 bg-white/15 px-4 text-base text-white placeholder:text-white/70"
              />
              {/* button-shape: exempt -- the round Send beside the caption, Pulse's round Send */}
              <button
                ref={sendRef}
                type="button"
                onClick={() => void send()}
                disabled={phase === "sending"}
                aria-label={shot.kind === "video" ? "Send the video clip" : "Send the photo"}
                title="Send"
                className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full bg-primary text-white hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-60"
              >
                {phase === "sending" ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : <Send className="h-5 w-5" aria-hidden />}
              </button>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="absolute inset-x-4 top-[max(1rem,env(safe-area-inset-top))] flex items-center justify-between">
            {/* button-shape: exempt -- a round 44px icon over the full-screen picture */}
            <button type="button" onClick={recording ? discardRecording : onClose} aria-label={recording ? "Discard the recording" : "Close the camera"} title="Close (Esc)" className={round}>
              <X className="h-6 w-6" aria-hidden />
            </button>
            {recording && (
              <span role="timer" aria-live="off" className="flex items-center gap-2 rounded-full bg-danger px-3.5 py-1.5 text-base font-semibold tabular-nums">
                <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-white motion-reduce:animate-none" />
                {clock(sec)} / {clock(LIMIT_SEC.video)}
              </span>
            )}
            {hasTorch ? (
              // button-shape: exempt -- a round 44px icon over the full-screen picture
              <button type="button" onClick={toggleTorch} aria-label={torch ? "Turn the flash off" : "Turn the flash on"} title="Flash" className={round}>
                {torch ? <Zap className="h-5 w-5" aria-hidden /> : <ZapOff className="h-5 w-5" aria-hidden />}
              </button>
            ) : (
              <span className="h-11 w-11" aria-hidden />
            )}
          </div>

          {phase === "starting" && (
            <div className="absolute inset-0 flex items-center justify-center">
              <Loader2 className="h-8 w-8 animate-spin text-white/80" aria-label="Opening the camera" />
            </div>
          )}

          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-10">
            <div className="mx-auto flex max-w-md items-center justify-between px-7">
              {recording ? (
                <span className="h-[52px] w-[52px]" aria-hidden />
              ) : (
                // button-shape: exempt -- a round 52px icon in the camera's control row
                <button type="button" onClick={onGallery} aria-label="Pick from the gallery" title="Gallery" className={cn(round, "h-[52px] w-[52px]")}>
                  <ImageIcon className="h-6 w-6" aria-hidden />
                </button>
              )}
              {/* button-shape: exempt -- the camera's round 80px shutter */}
              <button
                ref={shutterRef}
                type="button"
                onClick={shutter}
                disabled={phase !== "ready" && !recording}
                aria-label={recording ? "Stop recording" : mode === "video" ? "Start recording" : "Take photo"}
                title={recording ? "Stop" : mode === "video" ? "Record" : "Take photo"}
                className="flex h-20 w-20 items-center justify-center rounded-full border-[5px] border-white p-[5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60"
              >
                <span
                  aria-hidden
                  className={cn(
                    "transition-all motion-reduce:transition-none",
                    recording ? "h-7 w-7 rounded-md bg-red-600" : cn("h-full w-full rounded-full", mode === "video" ? "bg-red-600" : "bg-white"),
                  )}
                />
              </button>
              {canFlip && !recording ? (
                // button-shape: exempt -- a round 52px icon in the camera's control row
                <button
                  type="button"
                  onClick={flip}
                  disabled={phase !== "ready"}
                  aria-label={facing === "user" ? "Switch to the back camera" : "Switch to the front camera"}
                  title="Switch camera"
                  className={cn(round, "h-[52px] w-[52px]")}
                >
                  <SwitchCamera className="h-6 w-6" aria-hidden />
                </button>
              ) : (
                <span className="h-[52px] w-[52px]" aria-hidden />
              )}
            </div>
            <div className={cn("mt-4 flex justify-center", recording && "invisible")}>
              <ToggleGroup<CameraMode>
                label="Camera mode"
                value={mode}
                onChange={switchMode}
                options={[
                  { value: "video", label: "Video" },
                  { value: "photo", label: "Photo" },
                ]}
                className="border-0 bg-white/10 text-white"
              />
            </div>
          </div>
        </>
      )}
    </div>,
    document.body,
  );
}
