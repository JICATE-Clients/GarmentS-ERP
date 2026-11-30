"use client";

import { createContext, useContext } from "react";
import type { ConversationSummary } from "@/lib/comms/types";

/**
 * Pulse's chat list as the shell holds it NOW — the layout's read, then kept
 * current from Realtime (lib/comms/list-patch.ts). Home's feed is built from
 * the same rows, so it reads them here instead of asking the server again
 * (2026-11-30: a new message used to re-render the whole route on Home just to
 * redraw that feed). Null outside the Pulse shell.
 */
export const LiveChatsContext = createContext<ConversationSummary[] | null>(null);

export function useLiveChats(): ConversationSummary[] | null {
  return useContext(LiveChatsContext);
}
