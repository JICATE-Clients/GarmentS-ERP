"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Check, ChevronDown, FileX, RotateCcw, X, TriangleAlert } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { FILE_NOT_RECEIVED } from "@/lib/sales/pd-requests/words";
import { Textarea } from "@/components/ui/textarea";
import { Truncated } from "@/components/ui/truncated";
import { Field } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { actOnRun } from "@/lib/approvals/actions";
import type { ApprovalRun, CanActVerdict, RunAction } from "@/lib/approvals/types";

/**
 * APPROVE / RETURN / REJECT for the current step of one run.
 *
 * Mount it unconditionally on a document's detail screen — it renders NOTHING
 * unless the server said this user may act, so there is no permission check to
 * write at the call site and none to get wrong.
 *
 * ## TWO THINGS ARE LOAD-BEARING. Do not "simplify" either.
 *
 * 1. `lock_version` IS READ FROM THE RUN AND SENT BACK WITH EVERY ACTION. It is
 *    required all the way down to SQL, with no default anywhere. Two approvers
 *    with the page open at once is the normal case, not the exotic one; without
 *    this the second click silently double-advances the run past a step nobody
 *    approved. The second approver gets "someone else acted on this while you
 *    had it open", which is the correct answer.
 *
 * 2. WHETHER THE BAR RENDERS AT ALL COMES FROM `approval_can_act` — the SAME
 *    predicate the inbox queue is built from. Deriving it here from a role check
 *    is precisely how a queue and a gate drift apart: the request appears in
 *    someone's list and then refuses them when they open it, or worse, offers a
 *    button to someone the database will reject.
 *
 * ## THE VERDICT IS FETCHED BY THE PAGE, NOT BY THIS COMPONENT
 *
 * `canAct()` is `server-only`. The page awaits it and passes it down, which also
 * means the bar has no loading state to flicker through — on a server-rendered
 * screen the answer is already there when the markup is.
 */
/**
 * THE THREE FIELDS THIS BAR ACTUALLY READS.
 *
 * Widened from `ApprovalRun` (0601) so the approvals INBOX can mount the bar
 * too: a queue row already carries `run_id`, `lock_version` and — by being in
 * the queue at all — `in_progress`, and fetching the whole run per row to
 * satisfy a type would be three extra round trips per card for fields nothing
 * renders. A full `ApprovalRun` still satisfies this, so no existing call site
 * changes.
 *
 * `lock_version` is the one that must keep coming from a fresh read — see the
 * numbered note above. A queue row IS a fresh read; a cached one is not.
 */
export type ActionBarRun = Pick<ApprovalRun, "id" | "lock_version" | "status">;

/**
 * THE REMARK AN OVERRIDE APPROVE CARRIES when the approver typed none — the
 * database demands one on every override. ONE sentence for every place that
 * approves (this bar, and the phone card's two-tap Approve), so the audit trail
 * reads the same whichever button was pressed.
 */
export function overrideApproveRemark(stepLabel?: string | null): string {
  return `Approved as an override — not an approver on ${stepLabel ? `the ${stepLabel} step` : "this step"}.`;
}

/** A document's own decision action (e.g. `approvePo`, `declinePo`). */
type DocResult = { ok: boolean; error?: string };
/** The bar's confirmable decisions: the engine's three, plus a document's reject-for-good. */
type BarAction = RunAction | "decline" | "forward";

export function ApprovalActionBar({
  run,
  verdict,
  subjectPath,
  onDone,
  rework = false,
  acknowledge = false,
  compact = false,
  overrideNote = true,
  onApprove,
  onRejectForGood,
  onRework,
  forward,
  approveLabel,
}: {
  run: ActionBarRun;
  verdict: CanActVerdict;
  /** The document's own route, so its page revalidates with the queue. */
  subjectPath?: string;
  /** After a decision lands — e.g. close the sheet holding this bar, whose
   *  run and verdict were read before the decision and are now stale. */
  onDone?: () => void;
  /**
   * THE ORDER-BUDGET WORDING (client 2026-09-29, "Request Rework"): two
   * buttons, Approve and Request Rework — no Return.
   *
   * Request Rework IS the engine's `reject`, relabelled, not a new action: on
   * a first-time budget it sends the budget back to the merchandiser
   * (`rejected`, editable, resubmittable); on a revision the terminal trigger
   * restores V0 (`order_amendment_revert`). Return is withheld because on the
   * one-step MD flow it restarts the run at step 1 — the MD's own queue —
   * while the budget stays `submitted` and the merchandiser cannot touch it:
   * a button that reads "send it back" and sends it nowhere.
   *
   * `"revise"` — A CONFIRMED ORDER'S BUDGET (client directive 2026-11-20: "for confirmed order
   * budgets there should be no Reject option … any budget modification must strictly go through
   * Revise"). The same engine `reject`, but the terminal trigger (0916) no longer restores V0 for
   * it: the budget goes back to the merchandiser as a draft INSIDE the open revision. Worded
   * Revise, so nothing on screen says reject.
   */
  rework?: boolean | "revise";
  /**
   * THE SAMPLE DEPARTMENT'S WORDING (Sample ▸ Acknowledge PD Request, client
   * spec 2026-10-14): Acknowledge and Not Acknowledged — the engine's approve
   * and reject, relabelled, exactly as `rework` relabels reject. No Return,
   * for `rework`'s reason: on a one-step flow it re-queues the request to the
   * same department while the merchandiser can do nothing with it.
   */
  acknowledge?: boolean;
  /** Drop the "Step n · label" line — for a card that already says whose
   *  decision it is. The override warning is never dropped. */
  compact?: boolean;
  /**
   * `false` ONLY when the caller prints the override warning itself, beside
   * the figures (the desktop approval page puts this bar in its header and the
   * warning in its right column). Never false with nothing else saying it:
   * someone who did not realise they were overriding cannot explain it later.
   */
  overrideNote?: boolean;
  /**
   * APPROVE THROUGH THE DOCUMENT'S OWN ACTION (PO, user 2026-10-31: "Approve = one
   * click, no reason, for every PO"). When given, Approve is ONE CLICK — no confirm,
   * even on an override — and calls this instead of `actOnRun`. It exists for a
   * document whose approve carries gates of its own (`approvePo`: signature, TBA,
   * reopened budget) and which ends the run itself through `actOnSubject`, which
   * writes the override remark the database demands. Never pass a function that
   * bypasses the run.
   */
  onApprove?: (note?: string) => Promise<DocResult>;
  /**
   * REQUEST REWORK / REJECT THROUGH THE DOCUMENT'S OWN ACTION (PO: `rejectPo` — the run's
   * reject plus the PO's own audit row and its no-run fallback). The reason is mandatory.
   */
  onRework?: (reason: string) => Promise<DocResult>;
  /**
   * A SEPARATE "REJECT" THAT CLOSES THE DOCUMENT FOR GOOD (PO: `declinePo` — the PO
   * is cancelled and its requirement goes back on Raise PO's Pending list). Shown
   * beside Request Rework, which still sends it back to draft. The reason is
   * mandatory. The action ends the run itself (`actOnSubject`).
   */
  onRejectForGood?: (reason: string) => Promise<DocResult>;
  /**
   * SEND IT TO THE NEXT PERSON INSTEAD OF DECIDING (HR requests, 0820 / 0821 —
   * user 2026-11-06: the HOD approves and it closes, or sends it to the HR
   * Manager, who may send it to the ED). `to` is the stage it lands on, as the
   * database named it. Takes Return's place: on an escalation there is no
   * earlier stage to return to. The note is optional.
   */
  forward?: { to: string; send: (note: string) => Promise<DocResult> };
  /**
   * APPROVE SAYS WHAT IT DOES (Knitting rate, client 2026-11-21): when approving also releases the
   * document — 0931: the MD's Approve issues the Knitting Order — the button says so ("Approve Rate
   * & Issue KO"). `done` is the toast; leave it out where a flow may have a later step, since only the
   * run's LAST approve releases the document. Still the engine's approve, still one click.
   */
  approveLabel?: { verb: string; done?: string };
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, start] = useTransition();
  const [pending, setPending] = useState<BarAction | null>(null);
  const [comment, setComment] = useState("");
  /** `acknowledge` only: the reject being confirmed is File Not Received. */
  const [fileMissing, setFileMissing] = useState(false);

  if (!verdict.can_act || run.status !== "in_progress") return null;

  const isOverride = Boolean(verdict.is_override);

  /**
   * A COMMENT IS MANDATORY FOR EVERY NEGATIVE OUTCOME, AND FOR EVERY OVERRIDE.
   *
   * The database enforces both — an override with no explanation is an audit
   * gap, and "returned for changes" with no reason tells the requester nothing.
   * Asking here as well is not a duplicate rule; it is what stops the operator
   * committing to a decision and only then being refused.
   */
  const COPY: Record<BarAction, { title: string; verb: string; needsComment: boolean }> = {
    approve: acknowledge
      ? { title: "Acknowledge this request?", verb: "Acknowledge", needsComment: false }
      : { title: "Approve this request?", verb: approveLabel?.verb ?? "Approve", needsComment: false },
    return: { title: "Return for changes?", verb: "Return", needsComment: true },
    reject: acknowledge
      ? fileMissing
        ? /* The reason IS the choice — written for them (see `submit`); a note is optional. */
          { title: "Mark this request File Not Received?", verb: "File Not Received", needsComment: false }
        : { title: "Mark this request Not Acknowledged?", verb: "Not Acknowledged", needsComment: true }
      : rework === "revise"
      ? { title: "Send back to revise?", verb: "Revise", needsComment: true }
      : rework
      ? { title: "Send back for rework?", verb: "Request Rework", needsComment: true }
      : { title: "Reject this request?", verb: "Reject", needsComment: true },
    decline: { title: "Reject for good?", verb: "Reject", needsComment: true },
    forward: { title: `Send to the ${forward?.to ?? "next stage"}?`, verb: `Send to ${forward?.to ?? "next stage"}`, needsComment: false },
  };

  /* AN OVERRIDE APPROVE NEEDS NO TYPED REASON (user 2026-10-31: Approve is one
     click everywhere, and the super admin decides from My Approvals ▸ All open).
     The database still demands a remark on an override, so `submit` writes one
     that names it; Reject and Return keep their own required reason. */
  const commentRequired = pending
    ? COPY[pending].needsComment || (isOverride && pending !== "approve" && pending !== "forward")
    : false;
  const canSubmit = !commentRequired || comment.trim().length > 0;

  /** A document's own action: its errors are refusals to show, and a throw (a
   *  server action's "Forbidden") is one too rather than an unhandled rejection. */
  function runDoc(call: () => Promise<DocResult>, done: string) {
    start(async () => {
      let res: DocResult;
      try {
        res = await call();
      } catch (e) {
        res = { ok: false, error: e instanceof Error ? e.message : "Could not record the decision" };
      }
      if (res.ok) {
        success(done);
        setPending(null);
        setComment("");
        /* Both PO actions end the run through `actOnSubject`, which revalidates
           /approvals in the same response — the refresh is only for a caller
           with no `subjectPath`, as in `submit` below. */
        if (!subjectPath) router.refresh();
        onDone?.();
      } else {
        toastError(res.error ?? "Could not record the decision");
      }
    });
  }

  function submit(direct?: RunAction) {
    const action = direct ?? pending;
    if (!action) return;
    const note = comment.trim();
    if (action === "decline") {
      if (onRejectForGood) runDoc(() => onRejectForGood(note), "Rejected");
      return;
    }
    if (action === "forward") {
      if (forward) runDoc(() => forward.send(note), `Sent to ${forward.to}`);
      return;
    }
    if (action === "reject" && onRework) {
      runDoc(() => onRework(note), rework === "revise" ? "Sent back to revise" : rework ? "Sent back for rework" : "Rejected");
      return;
    }
    // Approve with a reason through the document's own action (a PO over budget).
    if (action === "approve" && onApprove) {
      runDoc(() => onApprove(note || undefined), "Approved");
      return;
    }
    /* FILE NOT RECEIVED leads the remark with the fixed reason — the marker
       `isFileNotReceived` reads back on every PD screen (lib/sales/pd-requests/words.ts). */
    const sent = acknowledge && fileMissing && action === "reject" ? (note ? `${FILE_NOT_RECEIVED} — ${note}` : FILE_NOT_RECEIVED) : note;
    /* The remark the database requires on an override approve, written for the
       approver when they typed none (see `commentRequired`). */
    const remark = sent || (action === "approve" && isOverride ? overrideApproveRemark(verdict.step_label) : "");
    start(async () => {
      const res = await actOnRun({
        runId: run.id,
        action,
        lockVersion: run.lock_version,
        comment: remark || undefined,
        subjectPath,
      });
      if (res.ok) {
        success(
          action === "approve"
            ? acknowledge
              ? "Acknowledged"
              : (approveLabel?.done ?? "Approved")
            : action === "reject"
              ? acknowledge
                ? fileMissing
                  ? "Marked File Not Received"
                  : "Marked Not Acknowledged"
                : rework === "revise"
                ? "Sent back to revise"
                : rework
                ? "Sent back for rework"
                : "Rejected"
              : "Returned for changes",
        );
        setPending(null);
        setComment("");
        setFileMissing(false);
        /* NO SECOND PAGE LOAD WHEN THE ACTION ALREADY SENT ONE (2026-09-24,
           "approving takes 3 s"). `actOnRun` calls `revalidatePath` on
           /approvals and on `subjectPath`, and a server action that revalidates
           the CURRENT page returns its fresh render in the SAME response — so
           a `router.refresh()` here fetched the whole page a second time
           (~8 round trips, ~2 s) with the buttons still disabled. Every caller
           passes its own page as `subjectPath`; only a caller that passes none
           still needs the refresh. */
        if (!subjectPath) router.refresh();
        onDone?.();
      } else {
        toastError(res.error);
      }
    });
  }

  return (
    <>
      {/* ONE SHAPE ON A PHONE (user 2026-11-04, screenshot 4042: "unaligned grouped
          message section … compacted, clean"): the step and the override note on ONE
          compact line, then the buttons laid out for a thumb — the secondary decisions
          side by side at equal widths, Approve full width beneath them. From `sm` up it
          is the one right-aligned row it always was. Every approval screen mounts this
          bar, so every one of them changes together. */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {(!compact || (isOverride && overrideNote)) && (
          /* ONE LINE: the step on the left, the override flag on the right of the SAME
             line (approved plan 2026-11-04) — two lines, not four, above the buttons. */
          <div className="flex min-w-0 items-center justify-between gap-2 sm:justify-start">
            {/* THE STEP IS NAMED, not just the buttons offered. "Approve" with no
                context is a button an operator presses without knowing what they
                are signing as — the step label is the whole answer to "on whose
                behalf am I doing this". */}
            {!compact && (
              <Truncated className="min-w-0 text-xs text-muted-foreground">
                {verdict.step_label ?? `Step ${verdict.step_order}`}
              </Truncated>
            )}

            {/* AN OVERRIDE SAYS SO, LOUDLY AND BEFORE THE CLICK. A super admin acting
                on a run they were not routed to is recorded `is_override = true` in
                the event log for ever. Someone who did not realise they were
                overriding cannot explain it afterwards, and the comment the database
                demands would be written without knowing what it was for. Shorter
                words, the same fact — it now fits one line beside the step. */}
            {isOverride && overrideNote && (
              <span
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-warning/40 bg-warning/10 px-2 py-0.5 text-xs font-semibold text-warning"
                title="You are not an approver on this step — acting here is recorded as an override"
              >
                <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
                Override
                <span className="sr-only"> — you are not an approver on this step; acting here is recorded as an override</span>
              </span>
            )}
          </div>
        )}

        {/* THE DEPARTMENT'S ANSWER IS ONE DROPDOWN (user 2026-10-16: "acknowledged,
            not acknowledged, file not received in dropdown"). Three answers, one
            control — each opens the same confirm below. File Not Received is the
            engine's reject with its reason filled in. */}
        {acknowledge ? (
          /* Full width on a phone, as Approve is in the other bars (the thumb's button);
             the menu itself flips up when the footer leaves no room below it. */
          <div className="w-full sm:ml-auto sm:w-auto">
            <DropdownMenu
              label="Decision"
              align="right"
              menuWidth={208}
              triggerClassName={`${buttonClasses({ variant: "primary", size: "sm" })} w-full sm:w-auto`}
              trigger={
                <>
                  Decision <ChevronDown aria-hidden />
                </>
              }
              items={[
                { label: "Acknowledged", icon: Check, onClick: () => { setFileMissing(false); setPending("approve"); }, disabled: isPending },
                { label: "Not Acknowledged", icon: X, danger: true, onClick: () => { setFileMissing(false); setPending("reject"); }, disabled: isPending },
                { label: "File Not Received", icon: FileX, danger: true, onClick: () => { setFileMissing(true); setPending("reject"); }, disabled: isPending },
              ]}
            />
          </div>
        ) : (
        <div className="grid grid-cols-1 gap-2 sm:ml-auto sm:flex sm:items-center">
          {/* The secondary decisions share a row at equal widths on a phone. */}
          <div className="grid auto-cols-fr grid-flow-col gap-2 sm:flex sm:items-center">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full sm:w-auto"
            onClick={() => setPending("reject")}
            disabled={isPending}
          >
            {rework ? <RotateCcw className="h-4 w-4" aria-hidden /> : <X className="h-4 w-4" aria-hidden />}
            {COPY.reject.verb}
          </Button>
          {onRejectForGood && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full sm:w-auto"
              onClick={() => setPending("decline")}
              disabled={isPending}
            >
              <X className="h-4 w-4" aria-hidden />
              {COPY.decline.verb}
            </Button>
          )}
          {forward && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full sm:w-auto"
              onClick={() => setPending("forward")}
              disabled={isPending}
            >
              <ArrowUpRight className="h-4 w-4" aria-hidden />
              Send to {forward.to}
            </Button>
          )}
          {!rework && !acknowledge && !forward && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full sm:w-auto"
              onClick={() => setPending("return")}
              disabled={isPending}
            >
              <RotateCcw className="h-4 w-4" aria-hidden />
              Return
            </Button>
          )}
          </div>
          {/* Approve takes its own full-width row on a phone — the thumb's button. */}
          <Button
            type="button"
            size="sm"
            className="w-full sm:w-auto"
            /* APPROVE IS ONE CLICK, EVERYWHERE (user 2026-11-06: "no need ask reason
               for every approval in application … approve immediately"). No confirm,
               no reason — on an override too, where `submit` writes the remark the
               database demands. Reject / Return / Request Rework keep their confirm:
               a negative outcome still needs its reason. */
            onClick={() => (onApprove ? runDoc(() => onApprove(), "Approved") : submit("approve"))}
            disabled={isPending}
          >
            <Check className="h-4 w-4" aria-hidden />
            {COPY.approve.verb}
          </Button>
        </div>
        )}
      </div>

      {/* A `Sheet`, not a hand-rolled overlay: it already registers with
          `lib/reload-guard.ts`, so a silent PWA auto-update cannot reload the tab
          over a half-typed rejection reason (AGENTS.md, Auto-reload guard). A
          bare `fixed inset-0` div would need `useModalGuard` written by hand and
          would be invisible to the guard's DOM scan. */}
      <Sheet
        open={pending !== null}
        onClose={() => {
          setPending(null);
          setComment("");
          setFileMissing(false);
        }}
        title={pending ? COPY[pending].title : ""}
        /* A CENTRED POP-UP, NOT A SIDE DRAWER (user 2026-10-16: "approval now as
           side screen — update it as center pop-up while approving"). It was
           `fullScreen={false}`, Sheet's right-hand slide-over; `sm` on its own is
           Sheet's centred box over the content pane — the shape the buyer's
           Customer Approved / Rejected confirm already takes. Still `sm`: one
           textarea and two buttons, never a full-bleed takeover. One component,
           so every approval screen (inbox, budget, plan, fines, IWO BOMs, sample
           decisions) changes together. */
        size="sm"
        alignToPane
        /* The bar is often mounted INSIDE a sheet (the inbox's decision sheet,
           Sample ▸ decision) — the confirm must stack above its host. 120 is the
           level every nested sheet in this app uses. */
        zIndexBase={120}
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="md"
              onClick={() => {
                setPending(null);
                setComment("");
                setFileMissing(false);
              }}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="md"
              onClick={() => submit()}
              disabled={!canSubmit || isPending}
            >
              {pending ? COPY[pending].verb : ""}
            </Button>
          </div>
        }
      >
        {/* NO `size` HERE. `size` is a SPAN across a `FieldGrid`'s 12 columns,
            and this sheet has no grid — a lone `size="full"` outside one applies
            nothing and reads as a width that was set (`--check field-track`
            catches exactly that). The sheet body is already one column wide, so
            the field fills it without being told to. */}
        {acknowledge && fileMissing && pending === "reject" ? (
          <p className="text-sm">
            The merchandiser sees <b>{FILE_NOT_RECEIVED}</b> as the reason, with your note after it.
          </p>
        ) : null}
        <Field
          label={commentRequired ? "Reason" : acknowledge && fileMissing ? "Note (optional)" : "Comment"}
          required={commentRequired}
          htmlFor="approval-comment"
        >
          <Textarea
            id="approval-comment"
            rows={4}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </Field>
        {commentRequired && (
          <p className="text-xs text-muted-foreground">
            {pending === "decline"
              ? "The document is closed for good, not sent back. The requester sees this reason."
              : isOverride
              ? "This is an override, so the reason is recorded against your name in the audit trail."
              : "The requester sees this, and it is what tells them what to change."}
          </p>
        )}
      </Sheet>
    </>
  );
}
