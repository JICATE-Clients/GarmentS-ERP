"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useModalGuard } from "@/lib/reload-guard";
import { initials } from "./message-body";
import { PhotoImg, useUserPhoto } from "./person-photo";

/**
 * VIEW PHOTO, WHATSAPP'S WAY (user 2026-12-03, artifact "Pulse — view profile
 * photo": "apply this to the app"). The person's photo, large, at the top of
 * Contact info; a click opens it whole. No photo: the initials, and nothing to open.
 */
export function ProfilePhoto({ userId, name }: { userId: string | null; name: string }) {
  const src = useUserPhoto(userId);
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      {src ? (
        // button-shape: exempt -- the round photo itself
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`View photo of ${name}`}
          className="group relative h-44 w-44 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <span className="block h-full w-full overflow-hidden rounded-full">
            <PhotoImg src={src} />
          </span>
          {/* Under the photo, and only while the mouse is on it (user 2026-12-03). */}
          {/* responsive: exempt -- a hint; on a phone a tap on the photo opens it */}
          <span className="pointer-events-none absolute left-1/2 top-full z-10 mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-[#14213a] px-3 py-1.5 text-[13px] font-medium text-white opacity-0 transition-opacity group-hover:opacity-100">
            View photo
          </span>
        </button>
      ) : (
        <span aria-hidden className="flex h-44 w-44 items-center justify-center rounded-full bg-primary-soft text-5xl font-semibold text-primary">
          {initials(name)}
        </span>
      )}
      <p className="max-w-full break-words text-xl font-semibold text-heading">{name}</p>
      {open && src && <PhotoViewer src={src} name={name} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** Pulse's faces are fetched small (`avatarUrl`, lib/comms/photos.ts); this is the stored photo itself. */
function fullPhoto(url: string): string {
  return url.includes("/storage/v1/render/image/public/")
    ? url.replace("/storage/v1/render/image/public/", "/storage/v1/object/public/").replace(/[?&]width=\d+&height=\d+&resize=cover&quality=\d+$/, "")
    : url;
}

function PhotoViewer({ src, name, onClose }: { src: string; name: string; onClose: () => void }) {
  useModalGuard(true);
  const rootRef = useRef<HTMLDivElement>(null);
  const [small, setSmall] = useState(false);

  // Take the keys on open; hand focus back to the photo on close.
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    rootRef.current?.focus();
    return () => back?.focus?.();
  }, []);

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    onClose();
  }

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Photo of ${name}`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      // A click anywhere but the photo closes it, and never reaches the sheet beneath.
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      className="fixed inset-0 z-[120] flex flex-col bg-surface/95 outline-none"
    >
      <div className="flex min-h-16 shrink-0 items-center gap-3 px-4">
        <span aria-hidden className="h-10 w-10 shrink-0 overflow-hidden rounded-full">
          <PhotoImg src={src} />
        </span>
        <p className="min-w-0 flex-1 break-words text-base font-semibold text-heading">{name}</p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close photo"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-foreground hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-6 w-6" aria-hidden />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center px-4 pb-6">
        {/* eslint-disable-next-line @next/next/no-img-element -- a Supabase storage public URL. */}
        <img
          src={small ? src : fullPhoto(src)}
          onError={() => setSmall(true)}
          alt={`Photo of ${name}`}
          onClick={(e) => e.stopPropagation()}
          className="max-h-full min-h-0 max-w-full object-contain"
        />
      </div>
    </div>,
    document.body,
  );
}
