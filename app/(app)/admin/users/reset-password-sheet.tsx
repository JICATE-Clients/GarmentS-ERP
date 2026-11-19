"use client";

import { useState, useTransition } from "react";
import { KeyRound, Mail, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, type SheetOrigin } from "@/components/ui/sheet";
import { Segmented } from "@/components/ui/segmented";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { adminResetPassword } from "@/lib/users/actions";

/**
 * RESET PASSWORD (client 2026-11-19) — the key on a Users row. Two ways back in
 * for someone who forgot their password:
 *
 *   Send reset link      — the same one-time mail as the sign-in page's
 *                          "Forgot password?"; nothing changes until they open it.
 *   Set temporary password — typed, or Generate; the admin passes it on. It is
 *                          shown here and nowhere else, and signs them out of
 *                          every device. "Change it at next sign-in" is ticked
 *                          by default.
 *
 * The server action holds every rule (permission, own login, super admin);
 * this sheet only asks. Rules: `adminResetPassword` in lib/users/actions.ts.
 */

type Mode = "link" | "temp";

/** 12 characters with no look-alikes (no 0/O, 1/l/I), at least one of each
 *  kind — the same alphabet as the welcome mail's temporary password. */
function generate(): string {
  const sets = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz", "23456789", "@#$%&*"];
  const all = sets.join("");
  const rnd = (n: number) => {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return a[0] % n;
  };
  const chars = sets.map((s) => s[rnd(s.length)]);
  while (chars.length < 12) chars.push(all[rnd(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

export function ResetPasswordSheet({
  userId,
  name,
  email,
  origin,
  onClose,
}: {
  userId: string;
  name: string;
  email: string | null;
  origin: SheetOrigin | null;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<Mode>(email ? "link" : "temp");
  const [password, setPassword] = useState("");
  const [requireChange, setRequireChange] = useState(true);
  const [done, setDone] = useState<{ mode: Mode; email: string; signedOut: boolean; password?: string } | null>(null);
  const [isPending, start] = useTransition();
  const { error: toastError } = useToast();
  useUnsavedGuard((!done && password !== "") || isPending);

  function submit() {
    start(async () => {
      const res = await adminResetPassword({ userId, mode, password, requireChange });
      if (!res.ok) {
        toastError(res.error);
        return;
      }
      setDone({ ...res, password: mode === "temp" ? password : undefined });
    });
  }

  return (
    <Sheet
      open
      onClose={onClose}
      origin={origin}
      alignToPane
      size="sm"
      title={`Reset password · ${name}`}
      footer={
        done ? (
          <Button size="md" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="outline" size="md" onClick={onClose}>
              Cancel
            </Button>
            <Button size="md" disabled={isPending || (mode === "temp" && !password)} onClick={submit}>
              {mode === "link" ? <Mail className="h-4 w-4" aria-hidden /> : <KeyRound className="h-4 w-4" aria-hidden />}
              {isPending ? "Working…" : mode === "link" ? "Send reset link" : "Set password"}
            </Button>
          </>
        )
      }
    >
      {done ? (
        <div role="status" className="space-y-3 text-sm">
          {done.mode === "link" ? (
            <p>
              A reset link went to <strong>{done.email}</strong>. Their password stays as it is until they open it
              and choose a new one.
            </p>
          ) : (
            <>
              <p>Give {name} this password yourself — it is shown only now:</p>
              <code className="block rounded-md bg-surface px-3 py-2 font-mono text-lg font-semibold">{done.password}</code>
              <p className="text-muted-foreground">
                {requireChange ? "They will choose their own password when they sign in. " : ""}
                {done.signedOut
                  ? "They have been signed out of every device (a device already open may keep working for up to an hour)."
                  : "Their other sign-ins could not be ended — ask an administrator to apply migration 0871."}
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <Segmented<Mode>
            name="reset-mode"
            value={mode}
            onChange={setMode}
            options={[
              { value: "link", label: "Send reset link", disabled: !email },
              { value: "temp", label: "Set temporary password" },
            ]}
          />

          {mode === "link" ? (
            <p className="text-sm text-muted-foreground">
              {email ? (
                <>
                  A one-time link goes to <strong className="text-foreground">{email}</strong>. Their password does
                  not change until they open it.
                </>
              ) : (
                "This login has no email — set a temporary password instead."
              )}
            </p>
          ) : (
            <>
              <div className="flex items-end gap-2">
                <Field label="Temporary password" required className="flex-1">
                  {/* caps-input: exempt -- a password is case-sensitive; capitals would set a different one */}
                  <Input
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    uppercase={false}
                    spellCheck={false}
                    className="font-mono"
                  />
                </Field>
                <Button type="button" variant="outline" size="md" onClick={() => setPassword(generate())}>
                  <RefreshCw className="h-4 w-4" aria-hidden />
                  Generate
                </Button>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--primary)]"
                  checked={requireChange}
                  onChange={(e) => setRequireChange(e.target.checked)}
                />
                Make them choose a new password at next sign-in
              </label>
              <p className="text-sm text-muted-foreground">
                At least 8 characters, with letters and a number. Setting it signs {name} out of every device.
              </p>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}
