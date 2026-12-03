"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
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
import { loadMentionMembers, sendMessage } from "@/lib/comms/actions";
import { verifyUpload, discardUpload } from "@/lib/comms/attachment-actions";
import { fileId, fileKey } from "@/lib/comms/file-id";
import { fileInChat, uploadWithProgress, type UploadSession } from "@/lib/comms/upload";
import { shrinkImage } from "@/lib/files/shrink-image";
import { nameCase } from "@/lib/comms/name-case";
import {
  ATTACHMENTS_PER_MESSAGE,
  attachmentPath,
  attachmentProblem,
  withMemberMentions,
  type AttachmentInput,
  type CommMember,
} from "@/lib/comms/types";
import { SHARE_CACHE, shareFileKey, shareMetaKey, shareFileType, type ShareMeta } from "@/lib/comms/share-inbox";
import { cn } from "@/lib/utils";
import { avatarStyle } from "./conversation-list";
import { sendConfirmed, sendKey } from "@/lib/comms/send-key";
import { fileSize } from "./message-body";
import { MentionList, mentionBest, mentionCandidates } from "./mention-list";
import { Face } from "./person-photo";

// Each chat gets its own copy of every file (a key belongs to ONE conversation,
// attachmentPath), and verifyUpload allows 60 a minute: 5 chats × 10 files fits.
const MAX_PICK = 5;

type Shared = { file: File; problem: string | null };
type Ready = { id: string | null; file: File };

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
  // Kept between presses of Send (file-id.ts, upload.ts): the files as they go, how
  // far each got in each chat, and the chats already told they have one.
  const readyRef = useRef<Ready[] | null>(null);
  const jobs = useRef(new Map<string, { path: string; session: UploadSession; uploaded: boolean; checked: boolean }>());
  const told = useRef(new Set<string>());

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

  // @ IN THE MESSAGE (user 2026-11-30, artifact "Pulse Share Mentions": "this
  // place mention is not visible in members"). The message box here was a plain
  // textarea, so "@pri" offered nobody. It now opens the same list the chat's own
  // box uses (mention-list.tsx), filled with the members of the chats TICKED
  // above — loaded per chat as it is ticked, since this screen has no open chat
  // to read them from. A pick inserts "@Name "; on Send each chat's copy turns
  // the names of ITS members into real mentions (`withMemberMentions`, the rule
  // the composer applies to a typed or pasted @Name), so a person is notified
  // only in the chats they are in. Every hook sits above the early return below.
  const [membersOf, setMembersOf] = useState<Map<string, CommMember[]>>(() => new Map());
  const [meId, setMeId] = useState<string | undefined>(undefined);
  const [mention, setMention] = useState<{ query: string; from: number } | null>(null);
  const [hi, setHi] = useState(0);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const askedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    for (const tid of picked) {
      if (askedRef.current.has(tid)) continue;
      askedRef.current.add(tid);
      void loadMentionMembers(tid).then((r) => {
        if (!r.ok) {
          askedRef.current.delete(tid); // Asked again on the next tick.
          return;
        }
        setMembersOf((prev) => new Map(prev).set(tid, r.members));
        if (r.meId) setMeId(r.meId);
      });
    }
  }, [picked]);

  // One person once across the ticked chats; offered if any of them offers them.
  const pool: CommMember[] = [];
  {
    const at = new Map<string, number>();
    for (const tid of picked) {
      for (const m of membersOf.get(tid) ?? []) {
        if (m.removed_at) continue;
        const i = at.get(m.user_id);
        if (i === undefined) {
          at.set(m.user_id, pool.length);
          pool.push(m);
        } else if (pool[i].mentionable === false && m.mentionable !== false) pool[i] = m;
      }
    }
  }
  const candidates = mention ? mentionCandidates(pool, mention.query, meId) : [];

  function readMention(el: HTMLTextAreaElement) {
    if (el.selectionStart !== el.selectionEnd) {
      setMention(null);
      return;
    }
    const before = el.value.slice(0, el.selectionStart);
    const hit = /(^|\s)@([\p{L}\p{N}._-]{0,30})$/u.exec(before);
    if (!hit) {
      setMention(null);
      setHi(0);
      return;
    }
    setMention({ query: hit[2], from: before.length - hit[2].length - 1 });
    setHi(mentionBest(mentionCandidates(pool, hit[2], meId), hit[2]));
  }

  function pickMention(m: CommMember) {
    const el = boxRef.current;
    if (!mention || !el) return;
    const name = (m.full_name ?? "someone").trim();
    const next = `${caption.slice(0, mention.from)}@${name} ${caption.slice(el.selectionStart)}`;
    const caret = mention.from + name.length + 2;
    setCaption(next);
    setMention(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }

  function onMessageKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (!mention || candidates.length === 0 || e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      setHi((h) => (h + (e.key === "ArrowDown" ? 1 : candidates.length - 1)) % candidates.length);
    } else if ((e.key === "Enter" && !e.ctrlKey && !e.metaKey) || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      pickMention(candidates[Math.min(hi, candidates.length - 1)]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setMention(null);
    }
  }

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
  async function sendTo(convId: string, ready: Ready[]): Promise<string | null> {
    // A file the chat already has is sent only when Send is pressed a second time.
    if (!told.current.has(convId)) {
      const there: string[] = [];
      for (const { id: fid, file } of ready) if (fid && (await fileInChat(supabase, convId, fid))) there.push(file.name);
      // Asked once, before the first try: after it, the file found may be this very send.
      told.current.add(convId);
      if (there.length) {
        return `already has ${there.join(", ")}. Press Send again to send anyway.`;
      }
    }
    const uploaded: AttachmentInput[] = [];
    for (const [i, { id: fid, file }] of ready.entries()) {
      // Kept between tries: what is uploaded is not uploaded again.
      const slot = `${convId}:${i}`;
      const job = jobs.current.get(slot) ?? { path: attachmentPath(convId, file.name, fileKey(fid)), session: {}, uploaded: false, checked: false };
      jobs.current.set(slot, job);
      const { path } = job;
      if (!job.uploaded) {
        const up = await uploadWithProgress(supabase, path, file, () => {}, undefined, job.session);
        if (!up.ok) return `${file.name}: ${up.error}`;
        job.uploaded = true;
      }
      if (!job.checked) {
        const v = await verifyUpload(path);
        if (!v.ok) {
          jobs.current.delete(slot);
          return `${file.name}: ${v.error}`;
        }
        job.checked = true;
      }
      uploaded.push({ storage_path: path, file_name: file.name, mime_type: file.type, size_bytes: file.size });
    }
    // The same share to the same chat keeps its id until it is confirmed (send-key.ts).
    const key = JSON.stringify(["share", id, convId, caption.trim()]);
    const r = await sendMessage({
      conversation_id: convId,
      client_id: sendKey(key),
      body: withMemberMentions(caption.trim(), membersOf.get(convId) ?? [], meId) || null,
      parent_id: null,
      thread_reply_id: null,
      attachments: uploaded,
    });
    if (!r.ok) return r.error;
    sendConfirmed(key);
    // An earlier try had already landed: these files are a second copy.
    if (!r.created) for (const a of uploaded) void discardUpload(a.storage_path);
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
    const ready = (readyRef.current ??= await Promise.all(
      good.map(async ({ file }) => ({ id: await fileId(file), file: await shrinkImage(file) })),
    ));
    for (const tid of picked) {
      const t = byId.get(tid);
      setBusy(t ? labelOf(t) : "…");
      const why = await sendTo(tid, ready).catch(() => "No answer from the server. Check your internet and press Send again; it will not be sent twice.");
      if (why) failures.push(`${t ? labelOf(t) : "A chat"}: ${why}`);
      else done.push(tid);
    }
    setBusy(null);
    const ok = done.length;
    if (ok === 0) {
      setError(failures[0] ?? "Nothing was sent. Try again.");
      return;
    }
    toast.success(ok === 1 ? "Sent." : `Sent to ${ok} chats.`);
    if (failures.length) {
      // Only the chats that missed it stay ticked, so Send again reaches those alone.
      setPicked((prev) => prev.filter((x) => !done.includes(x)));
      setError(failures.join(" · "));
      return;
    }
    setSent(true);
    await clearInbox();
    router.replace(done.length === 1 ? `/comms/c/${done[0]}` : "/comms");
  }

  async function cancel() {
    // Uploaded but not sent: deleted now rather than left for the sweep.
    for (const j of jobs.current.values()) if (j.uploaded) void discardUpload(j.path);
    await clearInbox();
    router.replace("/comms");
  }

  if (loaded === "missing") {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-16 text-center">
        <FileText className="h-10 w-10 text-muted-foreground" aria-hidden />
        <h1 className="text-lg font-semibold text-heading">{failed ? "The shared files did not reach Garment ERP" : "Nothing to send"}</h1>
        <p className="text-sm text-muted-foreground">
          {failed
            ? "Open Garment ERP once, then share the files again from WhatsApp or your file manager."
            : "Share a file to Garment ERP from WhatsApp, Gallery or your file manager, and pick the chat here. Shared files are kept on this phone for one day."}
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

      {/* SEND IS ALWAYS ON SCREEN (user 2026-11-30, artifact "Pulse Send To":
          "this send icon button oru sila mobile la visible aagala"). The message
          and Send used to scroll with the list, so on a short phone, or inside
          WhatsApp's share popup, they sat below the fold behind the Pulse tab
          bar. They are now one DOCK, sticky just above that bar (h-14 = 3.5rem,
          mobile-nav.tsx PulseTabBar), so the list scrolls under it and Send
          never leaves the screen; from md up there is no tab bar and it docks
          at the bottom edge. `mt-auto` keeps it at the foot on a tall screen. */}
      <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-10 -mx-4 mt-auto flex flex-col gap-1.5 border-t border-border bg-surface px-4 pb-2 pt-2 shadow-[0_-6px_14px_rgba(0,0,0,0.06)] md:bottom-0">
        {/* truncate-reveal: exempt -- the chosen chats are also ticked in the list above */}
        <p className="min-w-0 truncate text-xs font-medium text-muted-foreground" aria-live="polite">
          {busy
            ? `Sending to ${busy}…`
            : picked.length === 0
              ? "Pick a chat"
              : picked.map((tid) => (byId.get(tid) ? labelOf(byId.get(tid)!) : "")).filter(Boolean).join(", ")}
        </p>
        <div className="relative flex items-end gap-2">
          {/* Above the box, so the phone's keyboard never covers it. */}
          {mention && candidates.length > 0 && (
            <MentionList candidates={candidates} hi={hi} onPick={pickMention} className="absolute bottom-full left-0 z-30 mb-1.5" />
          )}
          {mention && picked.length === 0 && (
            <p className="absolute bottom-full left-0 z-30 mb-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-xs text-muted-foreground shadow-xl">
              Pick a chat first to mention its members.
            </p>
          )}
          {/* caps-input: exempt -- a chat message is prose, not a stored value (lib/comms/types.ts) */}
          <Textarea
            ref={boxRef}
            uppercase={false}
            value={caption}
            rows={1}
            maxLength={4000}
            onChange={(e) => {
              setCaption(e.target.value);
              readMention(e.target);
            }}
            onKeyDown={onMessageKey}
            onSelect={(e) => readMention(e.currentTarget)}
            onBlur={() => setMention(null)}
            placeholder="Add a message (optional)"
            aria-label="Message"
            className="min-h-9 max-h-24 flex-1"
          />
          <Button onClick={() => void send()} disabled={!!busy || picked.length === 0 || !hasSomething || tooMany || loaded !== "ready"}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send
          </Button>
        </div>
        {error && (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        )}
        <Button variant="ghost" size="sm" className="self-center text-muted-foreground" onClick={() => void cancel()} disabled={!!busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
