import type { ReactNode } from "react";

import { SkinProvider } from "@/components/ui/skin";

/**
 * HR & PAYROLL WEARS THE RAAGAM SKIN — the third module to, after Orders
 * (`app/(app)/orders/layout.tsx`, which carries the full reasoning) and Master
 * Data (`app/(app)/masters/layout.tsx`).
 *
 * It is deliberately the SAME ONE LINE, not anything HR-specific. The skin is
 * `[data-skin="raagam"]` in `app/globals.css`, keyed entirely on PRIMITIVES
 * (`[data-card]`, `[role="tab"]`, `input`, `label.block`, `[data-grid-card]`,
 * `[data-md-list-item]`) — nothing in it names a screen or a module, which is
 * why extending it costs a file rather than a sweep.
 *
 * WHY IT WAS NEEDED HERE. The new Staff editor is the same `MasterFullScreen`
 * rail that Orders ▸ Order Entry uses, built from the same primitives — and it
 * still came up grey beside a green-and-blue Orders screen, because the skin
 * reaches a subtree only through one of these layouts (client 2026-09-07: "the
 * ui is not like actual skill ... this is the exact ui i want which is in order
 * module"). The structure was already right; the module simply had nothing
 * turning the skin on.
 *
 * IT IS A PROVIDER, NOT A WRAPPER, and on this module that is load-bearing:
 * every HR record edits in a `Sheet` or a `MasterFullScreen` overlay, and both
 * `createPortal` to `document.body` — OUTSIDE this wrapper in the DOM however
 * deep inside it they sit in the render tree. `SkinProvider` also puts the name
 * on React context, the one thing that crosses a portal, and those surfaces
 * re-stamp `data-skin` from it. A bare `<div data-skin="raagam">` would skin the
 * list behind the editor and leave the editor itself grey.
 *
 * TO REVERT: delete this file. Every HR screen returns to the app's default
 * styling in one step, because nothing under `app/(app)/hr` names the skin.
 */
/**
 * HR IN CAPITALS (user 2026-11-28: "all the dropdown make them capital letters, in whole HR
 * module, wherever letters typing happens only should be in capital letters"). Typed values
 * are already STORED in capitals (the Input primitive, AGENTS.md "CAPITALS"); this makes every
 * field, dropdown and list option READ in capitals too, including the word lists (Own Bank,
 * Salary, Yes / No) whose stored values stay as they are.
 *
 * Display only — `text-transform` — so no enum or saved value changes. Scoped by
 * `body:has([data-module="hr"])`: on while an HR screen is mounted and nowhere else; the
 * portaled sheets and dropdown lists sit outside the wrapper, so they are named by role. An
 * e-mail, password or URL keeps its case (case matters there, same carve-out as the
 * primitive). Declared here, not in globals.css, so it lives and dies with the module.
 */
const HR_CAPS = `
body:has([data-module="hr"]) :is([data-module="hr"], [role="dialog"], [role="listbox"], [data-skin])
  :is(input:not([type="email"]):not([type="password"]):not([type="url"]), textarea, select, option, [data-field-trigger], [role="option"]) {
  text-transform: uppercase;
}
`;

export default function HrSkinLayout({ children }: { children: ReactNode }) {
  return (
    <SkinProvider skin="raagam">
      {/* `data-module="hr"` scopes the HR-only rules in globals.css (no
          visible scrollbars, client 2026-10-28). display:contents, like the
          skin wrapper, so it adds no box and changes no layout. */}
      <div data-module="hr" style={{ display: "contents" }}>
        <style>{HR_CAPS}</style>
        {children}
      </div>
    </SkinProvider>
  );
}
