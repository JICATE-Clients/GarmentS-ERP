import { requireUser } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { loadAssistChat } from "@/lib/resolve/assist-service";
import { canRh } from "@/lib/resolve/auth";
import { AssistLayout } from "@/components/resolve/chat/assist";
import { AssistChat } from "@/components/resolve/chat/assist-chat";
import { LogCallSection } from "@/components/resolve/desk/log-call-section";
import { ViewSwitch } from "@/components/resolve/work/view-switch";

/**
 * REPORT A PROBLEM — Raagam Assist, the one tap-first chat
 * (doc/resolve/assist-catalog-plan.md). Every lane starts here. `requireUser`, not a permission
 * redirect: a login without Resolve Hub access is told so in the chat.
 *
 * `?for=call` is FOR SOMEONE WHO CALLED — the old Note a Phone Call row,
 * merged in as a tab (user 2026-11-26). Only people with resolve work see it,
 * the same people that page let in.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ for?: string }> }) {
  const [, sp, canCall] = await Promise.all([requireUser(), searchParams, canRh("work")]);
  const tab = sp.for === "call" && canCall ? "call" : "me";
  const tabs = (
    <ViewSwitch
      label="Who has the problem"
      value={tab}
      options={[
        { value: "me", label: "For me", href: "/resolve/report" },
        ...(canCall ? [{ value: "call" as const, label: "For someone who called", href: "/resolve/report?for=call" }] : []),
      ]}
    />
  );

  if (tab === "call") {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Tell a problem"
          description="Raise an IT request for someone on the phone, email, chat or WhatsApp"
          actions={tabs}
        />
        <LogCallSection />
      </div>
    );
  }

  const props = await loadAssistChat();
  return (
    <div className="space-y-4 md:flex md:min-h-0 md:flex-1 md:flex-col">
      <PageHeader title="Tell a problem" actions={tabs} />
      <AssistLayout>
        <AssistChat {...props} />
      </AssistLayout>
    </div>
  );
}
