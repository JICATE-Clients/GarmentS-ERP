"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, BellRing, Check, Clock, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { deleteReminder, finishReminder, setReminder } from "@/lib/comms/reminder-actions";
import { messageHref } from "@/lib/comms/search";
import type { ReminderItem } from "@/lib/comms/service";
import { fmtDateTime } from "@/lib/format";
import { MessageBody } from "./message-body";

const HOUR = 60 * 60 * 1000;

/**
 * Pulse ▸ Reminders (0934): what has come due, what is coming, and what was
 * finished in the last 30 days. Private to the person. A message they can no
 * longer read stays listed as unavailable, with Delete, and names nothing.
 */
export function RemindersView({ initial, meId }: { initial: ReminderItem[]; meId: string }) {
  const toast = useToast();
  const [items, setItems] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);

  async function run(id: string, act: () => Promise<{ ok: true } | { ok: false; error: string }>, apply: (r: ReminderItem[]) => ReminderItem[]) {
    if (busy) return;
    setBusy(id);
    const r = await act();
    setBusy(null);
    if (!r.ok) toast.error(r.error);
    else setItems(apply);
  }

  function snooze(it: ReminderItem) {
    const at = new Date(Date.now() + HOUR).toISOString();
    void run(it.id, () => setReminder(it.message_id, at), (list) =>
      list
        .map((x) => (x.id === it.id ? { ...x, remind_at: at, fired_at: null, done_at: null } : x))
        .sort((a, b) => Date.parse(a.remind_at) - Date.parse(b.remind_at)),
    );
  }
  function done(it: ReminderItem) {
    const at = new Date().toISOString();
    void run(it.id, () => finishReminder(it.id), (list) => list.map((x) => (x.id === it.id ? { ...x, done_at: at } : x)));
  }
  function remove(it: ReminderItem) {
    void run(it.id, () => deleteReminder(it.id), (list) => list.filter((x) => x.id !== it.id));
  }

  const due = items.filter((x) => !x.done_at && x.fired_at);
  const upcoming = items.filter((x) => !x.done_at && !x.fired_at);
  const finished = items.filter((x) => x.done_at);
  const names = new Map(items.flatMap((x) => (x.hit ? [[x.hit.message.author_id ?? "", x.hit.message.author_name] as const] : [])));

  function section(title: string, list: ReminderItem[]) {
    if (list.length === 0) return null;
    return (
      <section aria-label={title}>
        <h2 className="bg-surface-muted px-3 py-1.5 text-xs font-semibold text-heading">{title}</h2>
        <ul className="divide-y divide-border">
          {list.map((it) => {
            const live = !!it.hit && !it.hit.message.deleted_at;
            return (
              <li key={it.id} className="flex flex-wrap items-start gap-2 px-3 py-2.5">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="text-xs font-semibold text-primary">{fmtDateTime(it.remind_at)}</p>
                  {it.hit && live ? (
                    <Link href={messageHref(it.hit.message)} className="block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="block text-xs text-muted-foreground">
                        {it.hit.message.author_name ?? "Former user"} · {it.hit.conversation_kind === "direct" ? `DM · ${it.hit.conversation_title}` : it.hit.conversation_title}
                      </span>
                      {/* truncate-reveal: exempt -- a preview row; the whole message is one tap away in its conversation */}
                      <MessageBody body={it.hit.message.body} names={names} meId={meId} className="line-clamp-2" recordLinks={false} />
                    </Link>
                  ) : (
                    <p className="text-sm italic text-muted-foreground">This message is no longer available.</p>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  {busy === it.id && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Working" />}
                  {live && !it.done_at && (
                    <Button variant="outline" size="sm" disabled={!!busy} onClick={() => snooze(it)} title="Remind me again in 1 hour">
                      <Clock aria-hidden /> Snooze 1 hour
                    </Button>
                  )}
                  {!it.done_at && (
                    <Button variant="outline" size="sm" disabled={!!busy} onClick={() => done(it)}>
                      <Check aria-hidden /> Done
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => remove(it)} aria-label="Delete reminder" title="Delete reminder">
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Link href="/comms" className="rounded-md p-2.5 text-muted-foreground hover:bg-surface-muted @3xl/comms:hidden [@media(hover:hover)]:p-1.5" aria-label="Back to conversations">
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <h1 className="flex-1 text-sm font-semibold text-heading">Reminders</h1>
        <Link href="/comms/saved" className="text-xs font-medium text-primary hover:underline">
          Saved messages
        </Link>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-muted-foreground">
            <BellRing className="h-6 w-6" aria-hidden />
            <p>No reminders yet. Open any message&apos;s menu and choose Add a reminder.</p>
          </div>
        ) : (
          <>
            {section("Due", due)}
            {section("Upcoming", upcoming)}
            {section("Done", finished)}
          </>
        )}
      </div>
    </div>
  );
}
