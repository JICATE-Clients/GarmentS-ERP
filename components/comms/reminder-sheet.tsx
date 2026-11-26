"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { setReminder } from "@/lib/comms/reminder-actions";
import { REMINDER_TIMES, customReminderTime, reminderInputValue } from "@/lib/comms/reminders";
import { fmtDateTime } from "@/lib/format";

/**
 * ⌄ ▸ Add a reminder (user 2026-11-23, artifact "Pulse: Message reminders", A).
 * A sheet rather than a fly-out, because the same choices must work from a
 * phone's hold → ⋮, where a menu has no side to open towards.
 */
export function ReminderSheet({ messageId, onClose }: { messageId: string | null; onClose: () => void }) {
  const toast = useToast();
  const [busy, start] = useTransition();
  // `min` is set when Custom is opened, since a render may not read the clock.
  const [customMin, setCustomMin] = useState<string | null>(null);
  const [custom, setCustom] = useState("");
  const [error, setError] = useState<string | null>(null);

  function close() {
    setCustomMin(null);
    setCustom("");
    setError(null);
    onClose();
  }

  function save(at: Date) {
    if (!messageId) return;
    setError(null);
    start(async () => {
      const r = await setReminder(messageId, at.toISOString());
      if (!r.ok) {
        setError(r.error);
        return;
      }
      toast.success(`Reminder set for ${fmtDateTime(at.toISOString())}.`);
      close();
    });
  }

  function saveCustom() {
    const at = customReminderTime(custom);
    if (!at || at.getTime() <= Date.now()) {
      setError("Pick a time in the future.");
      return;
    }
    save(at);
  }

  return (
    <Sheet open={!!messageId} onClose={close} title="Add a reminder" size="sm" alignToPane>
      <div className="flex flex-col gap-1">
        {REMINDER_TIMES.map((t) => (
          <Button key={t.label} variant="ghost" className="w-full justify-start" disabled={busy} onClick={() => save(t.at(new Date()))}>
            {t.label}
          </Button>
        ))}
        <Button
          variant="ghost"
          className="w-full justify-start"
          disabled={busy}
          aria-expanded={customMin !== null}
          onClick={() => setCustomMin((m) => (m === null ? reminderInputValue(new Date()) : null))}
        >
          Custom…
        </Button>
        {customMin !== null && (
          <div className="mt-1 space-y-2 border-t border-border pt-3">
            <Field label="Date and time (India time)">
              <Input type="datetime-local" min={customMin} value={custom} onChange={(e) => setCustom(e.target.value)} />
            </Field>
            <Button className="w-full" disabled={busy || !custom} onClick={saveCustom}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Set reminder
            </Button>
          </div>
        )}
        {error && (
          <p className="pt-1 text-sm text-danger" role="alert">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}
