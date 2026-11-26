"use client";

import { useState, useTransition } from "react";
import { Bell, BellOff, BellRing } from "lucide-react";
import { DropdownMenu, type DropdownItem } from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import { setConversationPrefs } from "@/lib/comms/channel-actions";
import { NOTIFY_HINT, NOTIFY_LABEL, NOTIFY_LEVELS, type NotifyLevel } from "@/lib/comms/channels";

const ICON = { all: BellRing, mentions: Bell, none: BellOff } as const;

/**
 * The channel header's 🔔 (user 2026-11-26, artifact "Pulse Channel Notify
 * Menu", from Slack's "Notify you about…"): All new posts · Just mentions ·
 * Mute and hide (no More options, user 2026-11-26). It writes the SAME per-member setting as
 * Channel info ▸ Notification settings (0751 `notify_level`), so nothing new is
 * stored; the bell's own glyph shows the level the person is on.
 */
export function ChannelNotifyMenu({
  conversationId,
  level: initial,
}: {
  conversationId: string;
  level: NotifyLevel;
}) {
  const { error: toastError } = useToast();
  const [level, setLevel] = useState<NotifyLevel>(initial);
  // A refresh after the save (or a change made in Channel info) hands down a
  // new level; follow it. Adjusted during render, React's documented pattern.
  const [seen, setSeen] = useState(initial);
  if (initial !== seen) {
    setSeen(initial);
    setLevel(initial);
  }
  const [pending, start] = useTransition();

  function choose(next: NotifyLevel) {
    if (next === level) return;
    const before = level;
    setLevel(next);
    start(async () => {
      const r = await setConversationPrefs({ conversation_id: conversationId, notify_level: next });
      if (!r.ok) {
        setLevel(before);
        toastError(r.error);
      }
    });
  }

  const items: DropdownItem[] = NOTIFY_LEVELS.map((l) => ({
      label: NOTIFY_LABEL[l],
      hint: NOTIFY_HINT[l],
      icon: ICON[l],
      checked: level === l,
      disabled: pending,
      section: "Notify you about…",
      onClick: () => choose(l),
    }));

  const Glyph = level === "none" ? BellOff : Bell;
  return (
    <DropdownMenu
      label={`Notifications: ${NOTIFY_LABEL[level]}`}
      trigger={<Glyph className="h-[18px] w-[18px]" />}
      menuWidth={300}
      triggerClassName="inline-flex h-8 w-8 items-center justify-center rounded-control text-foreground hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      items={items}
    />
  );
}
