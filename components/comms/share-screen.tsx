"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, FileText, Hash, Loader2, Lock, Send, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Truncated } from "@/components/ui/truncated";
import { useToast } from "@/components/ui/toast";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { createClient } from "@/lib/supabase/client";
import { forwardTargets, type ForwardTarget } from "@/lib/comms/forward-actions";
import { sendMessage } from "@/lib/comms/actions";
import { verifyUpload, discardUpload } from "@/lib/comms/attachment-actions";
import { uploadWithProgress } from "@/lib/comms/upload";
import { shrinkImage } from "@/lib/files/shrink-image";
import { nameCase } from "@/lib/comms/name-case";
import { ATTACHMENTS_PER_MESSAGE, attachmentPath, attachmentProblem, type AttachmentInput } from "@/lib/comms/types";
import { SHARE_CACHE, shareFileKey, shareMetaKey, shareFileType, type ShareMeta } from "@/lib/comms/share-inbox";
import { cn } from "@/lib/utils";
import { avatarStyle } from "./conversation-list";
import { fileSize } from "./message-body";
import { Face } from "./person-photo";

// Each chat gets its own copy of every file (a key belongs to ONE conversation,
// attachmentPath), and verifyUpload allows 60 a minute: 5 chats × 10 files fits.
const MAX_PICK = 5;

type Shared = { file: File; problem: string | null };

/**
 * SEND TO… — files shared into Raagam from another app (user 2026-11-19,
 * artifact "Pulse – Share files from WhatsApp and other apps": "apply").
 * The service worker parked them on this phone (lib/comms/share-inbox.ts);
 * here the person ticks up to five chats, adds a message if they like, and
 * Send uploads and posts them exactly as the composer would. A file Pulse
 * cannot take (type, size) is listed with the reason and left out.
 */
export function ShareScreen() {
  const params = useSearchParams();
  const id = params.get("id");
  const failed = params.get("failed") === "1";
  const router = useRouter();
  const toast = useToast();
  const supabase = useMemo(() => createClient(), []);

  const [loaded, setLoaded] = useState<"loading" | "ready" | "missing">(id ? "loading" : "missing");
  const [files, setFiles] = useState<Shared[]>([]);
  const [caption, setCaption] = useState("");
  const [targets, setTargets] = useState<ForwardTarget[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  // The parked files.
  useEffect(() => {
    if (!id) return;
    let live = true;
    void (async () => {
      try {
        const cache = await caches.open(SHARE_CACHE);
        const metaRes = await cache.match(shareMetaKey(id));
        if (!metaRes) {
          if (live) setLoaded("missing");
          return;
        }
        const meta = (await metaRes.json()) as ShareMeta;
        const out: Shared[] = [];
        for (let i = 0; i < meta.files.length; i++) {
          const res = await cache.match(shareFileKey(id, i));
          if (!res) continue;
          const f = meta.files[i];
          const type = shareFileType(f.name, f.type);
          const file = new File([await res.blob()], f.name || `file-${i + 1}`, { type });
          out.push({ file, problem: attachmentProblem(file) });
        }
        if (!live) return;
        setFiles(out);
        setCaption([meta.text, meta.url].map((s) => s.trim()).filter(Boolean).join("\n"));
        setLoaded("ready");
      } catch {
        if (live) setLoaded("missing");
      }
    })();
    return () => {
      live = false;
    };
  }, [id]);

  useEffect(() => {
    let live = true;
    void forwardTargets().then((r) => {
      if (!live) return;
      if (r.ok) setTargets(r.targets);
      else setLoadError(r.error);
    });
    return () => {
      live = false;
    };
  }, []);

  const good = files.filter((f) => !f.problem);
  const tooMany = good.length > ATTACHMENTS_PER_MESSAGE;
  const hasSomething = good.length > 0 || caption.trim().length > 0;
  useUnsavedGuard((loaded === "ready" && !sent && hasSomething) || !!busy);

  const lower = q.trim().toLowerCase();
  const shown = (targets ?? []).filter((t) => !lower || t.title.toLowerCase().includes(lower));
  const byId = new Map((targets ?? []).map((t) => [t.id, t]));
  const labelOf = (t: ForwardTarget) => (t.kind === "channel" ? `#${t.title}` : t.kind === "direct" ? nameCase(t.title) : t.title);

  function toggle(tid: string) {
    setError(null);
    setPicked((prev) => (prev.includes(tid) ? prev.filter((x) => x !== tid) : prev.length >= MAX_PICK ? prev : [...prev, tid]));
  }

  async function clearInbox() {
    if (!id) return;
    try {
      const cache = await caches.open(SHARE_CACHE);
      const prefix = shareMetaKey(id).slice(0, -"meta".length);
      for (const k of await cache.keys()) if (new URL(k.url).pathname.startsWith(prefix)) await cache.delete(k);
    } catch {
      // Left for the next share's clean-up (SHARE_MAX_AGE_MS).
    }
  }

  /** One chat: its own copy of each file, then the message. */
  async function sendTo(convId: string, ready: File[]): Promise<string | null> {
    const uploaded: AttachmentInput[] = [];
    for (const file of ready) {
      const path = attachmentPath(convId, file.name, crypto.randomUUID());
      const up = await uploadWithProgress(supabase, path, file, () => {});
      if (!up.ok) return `${file.name}: ${up.error}`;
      const v = await verifyUpload(path);
      if (!v.ok) return `${file.name}: ${v.error}`;
      uploaded.push({ storage_path: path, file_name: file.name, mime_type: file.type, size_bytes: file.size });
    }
    const r = await sendMessage({
      conversation_id: convId,
      client_id: crypto.randomUUID(),
      body: caption.trim() || null,
      parent_id: null,
      thread_reply_id: null,
      attachments: uploaded,
    });
    if (!r.ok) {
      // Uploaded but not sent: delete them now rather than leave them for the sweep.
      for (const a of uploaded) void discardUpload(a.storage_path);
      return r.error;
    }
    return null;
  }

  async function send() {
    if (busy || picked.length === 0 || !hasSomething || tooMany) return;
    setError(null);
    const failures: string[] = [];
    const done: string[] = [];
    // Photos shared from the phone's gallery are shrunk ONCE, before the first
    // chat, and the same copies go to every chat picked (lib/files/shrink-image.ts).
    setBusy("…");
    const ready = await Promise.all(good.map(({ file }) => shrinkImage(file)));
    for (const tid of picked) {
      const t = byId.get(tid);
      setBusy(t ? labelOf(t) : "…");
      const why = await sendTo(tid, ready);
      if (why) failures.push(`${t ? labelOf(t) : "A chat"}: ${why}`);
      else done.push(tid);
    }
    setBusy(null);
    const ok = done.length;
    if (ok === 0) {
      setError(failures[0] ?? "Nothing was sent. Try again.");
      return;
    }
    setSent(true);
    await clearInbox();
    toast.success(ok === 1 ? "Sent." : `Sent to ${ok} chats.`);
    if (failures.length) toast.error(failures.join(" · "));
    router.replace(done.length === 1 ? `/comms/c/${done[0]}` : "/comms");
  }

  async function cancel() {
    await clearInbox();
    router.replace("/comms");
  }

  if (loaded === "missing") {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-16 text-center">
        <FileText className="h-10 w-10 text-muted-foreground" aria-hidden />
        <h1 className="text-lg font-semibold text-heading">{failed ? "The shared files did not reach Raagam" : "Nothing to send"}</h1>
        <p className="text-sm text-muted-foreground">
          {failed
            ? "Open Raagam once, then share the files again from WhatsApp or your file manager."
            : "Share a file to Raagam from WhatsApp, Gallery or your file manager, and pick the chat here. Shared files are kept on this phone for one day."}
        </p>
        <Button variant="outline" onClick={() => router.replace("/comms")}>
          Go to Pulse
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-3 px-4 py-4">
      <h1 className="text-xl font-semibold text-heading">Send to…</h1>

      {loaded === "loading" ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Reading the shared files…
        </p>
      ) : (
        files.length > 0 && (
          <ul aria-label="Shared files" className="flex flex-col gap-1.5">
            {files.map(({ file, problem }, i) => (
              <li
                key={`${file.name}-${i}`}
                className={cn("flex items-center gap-3 rounded-lg border px-3 py-2", problem ? "border-danger/40 bg-danger-soft/40" : "border-border")}
              >
                <FileText className={cn("h-5 w-5 shrink-0", problem ? "text-danger" : "text-primary")} aria-hidden />
                <span className="min-w-0 flex-1">
                  <Truncated text={file.name} className="block text-sm font-medium text-foreground" />
                  <span className={cn("block text-xs", problem ? "text-danger" : "text-muted-foreground")}>
                    {problem ? `${problem.replace(`${file.name}: `, "").replace(file.name, "It")} Not sent.` : fileSize(file.size)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )
      )}
      {tooMany && (
        <p className="text-sm text-danger" role="alert">
          Send at most {ATTACHMENTS_PER_MESSAGE} files at a time. Share fewer and try again.
        </p>
      )}

      {/* caps-input: exempt -- a search for a chat, not a stored value */}
      <Input
        uppercase={false}
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search a name or #channel"
        aria-label="Search chats"
      />
      <div role="list" aria-label="Chats" className="scrollbar-hairline -mx-1 max-h-[22rem] min-h-24 overflow-y-auto">
        {targets === null && !loadError && (
          <p className="flex items-center gap-2 px-2 py-3 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading your chats…
          </p>
        )}
        {loadError && <p className="px-2 py-3 text-sm text-danger">{loadError}</p>}
        {targets && shown.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">No chat matches.</p>}
        {shown.map((t) => {
          const on = picked.includes(t.id);
          return (
            <div role="listitem" key={t.id}>
              {/* button-shape: exempt -- a full-width chat row ticked on or off, the Forward sheet's own row */}
              <button
                type="button"
                onClick={() => toggle(t.id)}
                role="checkbox"
                aria-checked={on}
                className="flex h-12 w-full items-center gap-3 rounded-lg px-2 text-left hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                {t.kind === "channel" ? (
                  <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-muted-foreground">
                    {t.visibility === "private" ? <Lock className="h-4 w-4" /> : <Hash className="h-4 w-4" />}
                  </span>
                ) : t.kind === "group" ? (
                  <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
                    <Users className="h-4 w-4" />
                  </span>
                ) : (
                  <span
                    aria-hidden
                    style={avatarStyle(t.title)}
                    className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--ink)] text-[11px] font-bold text-white"
                  >
                    <Face userId={t.other_user_id} name={t.title} />
                  </span>
                )}
                <Truncated text={labelOf(t)} className="min-w-0 flex-1 text-sm font-semibold text-foreground" />
                <span
                  aria-hidden
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2",
                    on ? "border-primary bg-primary text-white" : "border-border-strong",
                  )}
                >
                  {on && <Check className="h-3 w-3" strokeWidth={3} />}
                </span>
              </button>
            </div>
          );
        })}
      </div>
      {picked.length >= MAX_PICK && <p className="text-xs text-muted-foreground">You can send to {MAX_PICK} chats at a time.</p>}

      {/* caps-input: exempt -- a chat message is prose, not a stored value (lib/comms/types.ts) */}
      <Textarea
        uppercase={false}
        value={caption}
        rows={2}
        maxLength={4000}
        onChange={(e) => setCaption(e.target.value)}
        placeholder="Add a message (optional)"
        aria-label="Message"
      />
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}

      <div className="flex items-center gap-2">
        {/* truncate-reveal: exempt -- the chosen chats are also ticked in the list above */}
        <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {busy
            ? `Sending to ${busy}…`
            : picked.length === 0
              ? "Pick a chat"
              : picked.map((tid) => (byId.get(tid) ? labelOf(byId.get(tid)!) : "")).filter(Boolean).join(", ")}
        </p>
        <Button variant="outline" onClick={() => void cancel()} disabled={!!busy}>
          Cancel
        </Button>
        <Button onClick={() => void send()} disabled={!!busy || picked.length === 0 || !hasSomething || tooMany || loaded !== "ready"}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send
        </Button>
      </div>
    </div>
  );
}
