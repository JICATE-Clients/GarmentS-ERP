"use client";

import { useEffect, useRef, useState } from "react";
import { Circle, Loader2, Send, Square, SwitchCamera, X } from "lucide-react";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { ATTACHMENT_MAX_BYTES } from "@/lib/comms/types";
import { cn } from "@/lib/utils";

/**
 * SLACK'S 📹 AND 🎤 IN THE PULSE PILL (user 2026-11-20, artifact "Pulse Audio
 * Video Clips": "apply"). Tap one, speak, Stop, listen back, Send.
 *
 * - The bar REPLACES the pill while it is open; nothing uploads until Send, so
 *   a clip is never posted by accident. Cancel / Esc throws it away.
 * - A clip stops by itself at its limit — voice 5:00, video 2:00 — and the
 *   bitrates keep the longest video near 13 MB, under ATTACHMENT_MAX_BYTES
 *   (20 MB). A clip over the limit is refused here, not after an upload.
 * - The file is an ordinary attachment (WebM where the browser records it,
 *   MP4 / M4A on Safari) and goes through the composer's upload + byte check
 *   (0761) like any file, so readers get the players Pulse already has.
 * - `useUnsavedGuard` holds the silent auto-reload off while a clip exists.
 * - BACK CAMERA (user 2026-11-23, artifact "Pulse Back Camera", option A): a
 *   video clip opens as a preview, not recording. Flip the lens, then Record;
 *   the choice is remembered on this device. The lens cannot change mid-clip
 *   because a MediaRecorder stops when its video track is replaced.
 */

export type ClipKind = "audio" | "video";
export type Facing = "user" | "environment";

export const FACING_KEY = "pulse.clip.camera";

export function savedFacing(): Facing {
  try {
    return window.localStorage.getItem(FACING_KEY) === "environment" ? "environment" : "user";
  } catch {
    return "user";
  }
}

export const LIMIT_SEC: Record<ClipKind, number> = { audio: 300, video: 120 };

const CANDIDATES: Record<ClipKind, string[]> = {
  audio: ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"],
  video: ["video/webm;codecs=vp8,opus", "video/webm", "video/mp4"],
};

export function pickMime(kind: ClipKind): string {
  if (typeof MediaRecorder === "undefined") return "";
  return CANDIDATES[kind].find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
}

export function clock(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

export function deviceProblem(kind: ClipKind | "photo", err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  const what = kind === "video" ? "camera and microphone" : kind === "photo" ? "camera" : "microphone";
  if (name === "NotAllowedError" || name === "SecurityError")
    return `Pulse could not use your ${what} — allow it in the browser's site settings and try again.`;
  // A desk PC with speakers only is the usual case (2026-11-20: the client's
  // own PC had no mic or camera, and the clip "did not work").
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return kind === "photo"
      ? "No camera is connected to this computer. Plug in a webcam, or use your phone."
      : kind === "video"
      ? "No camera or microphone is connected to this computer. Plug in a webcam, or record from your phone."
      : "No microphone is connected to this computer. Plug in a headset or webcam, or record from your phone.";
  if (name === "NotReadableError") return `Your ${what} is being used by another app.`;
  return `Recording could not start on this browser.`;
}

export function ClipRecorder({
  kind,
  onSend,
  onClose,
  onProblem,
}: {
  kind: ClipKind;
  /** Uploads and posts the clip; true when it was sent. */
  onSend: (file: File) => Promise<boolean>;
  onClose: () => void;
  /** A sentence for the composer's problem line (device refused, too big …). */
  onProblem: (text: string) => void;
}) {
  const [phase, setPhase] = useState<"starting" | "ready" | "recording" | "stopped" | "sending">("starting");
  const [sec, setSec] = useState(0);
  const [clip, setClip] = useState<{ file: File; url: string } | null>(null);
  const [facing, setFacing] = useState<Facing>(savedFacing);
  // What the browser actually opened: a laptop webcam reports no direction.
  const [lens, setLens] = useState<Facing | null>(null);
  const [canFlip, setCanFlip] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const liveRef = useRef<HTMLVideoElement | null>(null);
  const primaryRef = useRef<HTMLButtonElement | null>(null);
  const cancelled = useRef(false);
  useUnsavedGuard(phase === "recording" || phase === "stopped" || phase === "sending" || !!clip);

  function startRecording(stream: MediaStream) {
    const mime = pickMime(kind);
    const rec = new MediaRecorder(stream, {
      mimeType: mime,
      audioBitsPerSecond: kind === "video" ? 64_000 : 32_000,
      ...(kind === "video" ? { videoBitsPerSecond: 800_000 } : {}),
    });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (cancelled.current) return;
      const type = mime.split(";")[0];
      const blob = new Blob(chunks, { type });
      const ext = type.endsWith("webm") ? "webm" : kind === "video" ? "mp4" : "m4a";
      const label = kind === "video" ? "Video clip" : "Voice clip";
      const stamp = new Date().toTimeString().slice(0, 5).replace(":", "");
      const file = new File([blob], `${label} ${stamp}.${ext}`, { type });
      if (file.size > ATTACHMENT_MAX_BYTES) {
        onProblem(`That clip is ${Math.ceil(file.size / 1024 / 1024)} MB; a file can be at most ${ATTACHMENT_MAX_BYTES / 1024 / 1024} MB.`);
        onClose();
        return;
      }
      setClip({ file, url: URL.createObjectURL(blob) });
      setPhase("stopped");
    };
    rec.start(1000);
    recRef.current = rec;
    setPhase("recording");
  }

  // Open the device. A voice clip starts at once; a video clip waits on its
  // preview so the lens can be chosen. A flip closes this stream and reopens.
  useEffect(() => {
    let alive = true;
    cancelled.current = false; // StrictMode runs this twice; the second run is the real one
    const mime = pickMime(kind);
    // Browsers hide the mic and camera from a page that is not https (a phone
    // opening http://192.168.x.x), so say that rather than blame the browser.
    if (!window.isSecureContext) {
      onProblem("Recording works only on the secure (https) Pulse address.");
      onClose();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || !mime) {
      onProblem("This browser cannot record clips. Try Chrome, Edge or Safari.");
      onClose();
      return;
    }
    const constraints: MediaStreamConstraints =
      kind === "video"
        ? { audio: true, video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: { ideal: facing } } }
        : { audio: true };
    navigator.mediaDevices
      .getUserMedia(constraints)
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
        if (kind === "audio") {
          startRecording(stream);
          return;
        }
        const opened = stream.getVideoTracks()[0]?.getSettings().facingMode;
        setLens(opened === "environment" ? "environment" : opened === "user" ? "user" : null);
        setPhase("ready");
        // Only a camera that reports its direction can be flipped by direction,
        // so a desk PC's webcam shows no button that would do nothing.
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
        onProblem(deviceProblem(kind, err));
        onClose();
      });
    return () => {
      alive = false;
      cancelled.current = true;
      if (recRef.current && recRef.current.state !== "inactive") recRef.current.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
    // Opened once per mount and per flip; the composer remounts it for each new clip.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facing]);

  // The lens opens asynchronously, so Record takes the keyboard once it can act.
  useEffect(() => {
    if (phase === "ready") primaryRef.current?.focus();
  }, [phase]);

  // The timer, and the stop at the limit.
  useEffect(() => {
    if (phase !== "recording") return;
    const t = window.setInterval(() => {
      setSec((s) => {
        const next = s + 1;
        if (next >= LIMIT_SEC[kind] && recRef.current?.state === "recording") recRef.current.stop();
        return next;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [phase, kind]);

  useEffect(() => () => {
    if (clip) URL.revokeObjectURL(clip.url);
  }, [clip]);

  function stop() {
    if (recRef.current?.state === "recording") recRef.current.stop();
  }

  function record() {
    if (!streamRef.current) return;
    try {
      startRecording(streamRef.current);
    } catch (err) {
      onProblem(deviceProblem(kind, err));
      onClose();
    }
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

  function cancel() {
    cancelled.current = true;
    if (recRef.current?.state === "recording") recRef.current.stop();
    onClose();
  }

  async function send() {
    if (!clip) return;
    setPhase("sending");
    const ok = await onSend(clip.file);
    if (ok) onClose();
    else setPhase("stopped");
  }

  const live = phase === "starting" || phase === "ready" || phase === "recording";
  // A video clip's preview, before Record: nothing is being captured yet.
  const waiting = kind === "video" && (phase === "starting" || phase === "ready");

  return (
    <div
      className={cn(
        "relative flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-3xl border-2 bg-surface py-1 pl-4 pr-1",
        waiting ? "border-border" : "border-danger",
      )}
      role="group"
      aria-label={kind === "video" ? "Video clip" : "Voice clip"}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          cancel();
        }
      }}
    >
      {kind === "video" && (
        <div className={cn("absolute bottom-full right-0 z-20 mb-2 w-[min(280px,70vw)] overflow-hidden rounded-xl border-2 bg-black shadow-lg", waiting ? "border-border" : "border-danger")}>
          {/* The live view before and during recording; the recorded clip after Stop. */}
          {clip ? (
            <video src={clip.url} controls playsInline aria-label="Recorded video clip" className="aspect-[4/3] w-full" />
          ) : (
            <>
              {/* Only a self-view is mirrored: a back camera shows the world as it is. */}
              <video ref={liveRef} muted playsInline aria-label="Camera" className={cn("aspect-[4/3] w-full", lens !== "environment" && "-scale-x-100")} />
              {canFlip && (
                <span className="absolute left-2 top-2 rounded-md bg-black/70 px-2 py-0.5 text-xs font-semibold text-white">
                  {lens === "environment" ? "Back camera" : "Front camera"}
                </span>
              )}
              {canFlip && waiting && (
                // button-shape: exempt -- a round 44px icon over the camera picture
                <button
                  type="button"
                  onClick={flip}
                  disabled={phase !== "ready"}
                  aria-label={facing === "user" ? "Switch to back camera" : "Switch to front camera"}
                  title="Switch camera"
                  className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full bg-white text-black shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                >
                  <SwitchCamera className="h-5 w-5" aria-hidden />
                </button>
              )}
            </>
          )}
        </div>
      )}
      {live ? (
        <>
          {!waiting && <span aria-hidden className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-danger motion-reduce:animate-none" />}
          <span className="shrink-0 text-sm font-semibold tabular-nums" role="timer" aria-live="off">
            {clock(sec)}
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {phase === "starting" ? "Starting…" : phase === "ready" ? `Ready · up to ${clock(LIMIT_SEC[kind])}` : `Recording · up to ${clock(LIMIT_SEC[kind])}`}
          </span>
        </>
      ) : kind === "audio" && clip ? (
        <audio src={clip.url} controls aria-label="Recorded voice clip" className="h-9 min-w-0 flex-1" />
      ) : (
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {kind === "video" ? "Video clip" : "Voice clip"} · {clock(sec)}
        </span>
      )}
      {/* button-shape: exempt -- text actions inside the round recording bar that stands in the pill's place */}
      <button
        type="button"
        onClick={cancel}
        disabled={phase === "sending"}
        aria-label="Cancel the clip"
        title="Cancel (Esc)"
        className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-surface-muted hover:text-foreground"
      >
        <X className="h-4 w-4" />
      </button>
      {live ? (
        // button-shape: exempt -- the round Record / Stop inside the recording bar
        <button
          ref={primaryRef}
          type="button"
          onClick={waiting ? record : stop}
          disabled={waiting ? phase !== "ready" : phase !== "recording"}
          autoFocus
          aria-label={waiting ? "Start recording" : "Stop recording"}
          title={waiting ? "Record" : "Stop"}
          className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-danger text-white disabled:opacity-50"
        >
          {waiting ? <Circle className="h-3.5 w-3.5 fill-current" /> : <Square className="h-3.5 w-3.5 fill-current" />}
        </button>
      ) : (
        // button-shape: exempt -- the round Send for the clip, Pulse's round Send
        <button
          type="button"
          onClick={() => void send()}
          disabled={phase === "sending"}
          autoFocus
          aria-label="Send the clip"
          title="Send"
          className={cn("flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-primary text-white hover:bg-primary/90")}
        >
          {phase === "sending" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      )}
    </div>
  );
}
