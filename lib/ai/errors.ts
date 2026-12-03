/**
 * One reading of a failed Claude call, shared by every AI feature (GarmentS,
 * go-live hardening 2026-12-03): the PO reader, the tech-pack reader and Ask
 * GarmentS.
 *
 * WHY IT EXISTS: an account with no credit answers `400 invalid_request_error`
 * — the same class as a genuinely unreadable file. Each reader mapped every 400
 * to "The file could not be read", so the day credit ran out every PO upload
 * would have been marked FAILED and blamed on the buyer's PDF. An account
 * problem is now `unavailable` (503, "the reader is not available"), never the
 * file's fault.
 *
 * `label` is how the operator knows the feature: "The PO reader", "The tech pack
 * reader", "Ask GarmentS".
 */

export type AiFailure = {
  /** unavailable = key / credit / account: an admin fixes it, the operator cannot. */
  reason: "unavailable" | "busy" | "unreadable" | "timeout" | "failed";
  detail: string;
};

/** Phrases the API uses for account-level refusals that arrive as a 400 / 403. */
const ACCOUNT_PROBLEM = /credit balance|billing|spend(ing)? limit|usage limit|organization.*(disabled|suspended)|workspace.*(archived|disabled)/i;

export function describeAiError(error: unknown, label: string): AiFailure {
  const admin = "Tell your administrator.";
  // Read the STATUS and NAME, never `instanceof Anthropic.*Error`: when the SDK is
  // loaded twice (ESM + CJS — tsx scripts, some bundles) the classes differ and every
  // instanceof is false. Found by feeding a real out-of-credit 400 through this
  // function (2026-12-03): it fell through to "failed".
  const e = (error ?? {}) as { status?: unknown; name?: unknown; message?: unknown };
  const status = typeof e.status === "number" ? e.status : undefined;
  const name = typeof e.name === "string" ? e.name : "";
  const message = typeof e.message === "string" ? e.message : String(error);

  // The SDK's abort (our deadline firing) arrives as "Request was aborted." with no status.
  if (name === "AbortError" || name === "APIUserAbortError" || (status === undefined && /aborted/i.test(message))) {
    return { reason: "timeout", detail: `${label} took too long and was stopped. Try again, or try a smaller file.` };
  }
  if (name === "APIConnectionTimeoutError") {
    return { reason: "timeout", detail: `${label} took too long to answer. Try again in a minute.` };
  }
  if (status !== undefined && ACCOUNT_PROBLEM.test(message)) {
    return { reason: "unavailable", detail: `${label} is not available: the Anthropic account is out of credit or over its limit. ${admin}` };
  }
  if (status === 401 || status === 403) {
    return { reason: "unavailable", detail: `${label} is not available: the ANTHROPIC_API_KEY was refused. ${admin}` };
  }
  if (status === 429) return { reason: "busy", detail: `${label} is busy. Try again in a minute.` };
  if (status === 529 || status === 503 || (status !== undefined && status >= 500)) {
    return { reason: "busy", detail: `${label} is overloaded right now. Try again in a few minutes.` };
  }
  if (status === 400 || status === 413 || status === 422) {
    return { reason: "unreadable", detail: `The file could not be read: ${message}` };
  }
  if (name === "APIConnectionError") {
    return { reason: "failed", detail: `${label} could not be reached. Check the internet connection and try again.` };
  }
  if (status !== undefined) return { reason: "failed", detail: `${label} answered ${status}: ${message}` };
  return { reason: "failed", detail: message };
}

/** HTTP status for a failure the route returns: account problems are 503, never "your file". */
export function aiFailureStatus(reason: AiFailure["reason"] | "not_configured" | "refused"): number {
  switch (reason) {
    case "not_configured":
    case "unavailable":
      return 503;
    case "busy":
      return 429;
    case "timeout":
      return 504;
    case "failed":
      return 502;
    default:
      return 422;
  }
}

/**
 * ONE deadline for a whole reader call, retries included. A route may run 120 s;
 * a 110 s per-attempt timeout plus one retry could run 220 s and be killed
 * mid-retry with no message at all. Pass as `{ signal: aiDeadline() }`.
 */
export const AI_READER_DEADLINE_MS = 105_000;
export function aiDeadline(ms = AI_READER_DEADLINE_MS): AbortSignal {
  return AbortSignal.timeout(ms);
}
