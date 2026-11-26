import { MATERIALS_CHILDREN } from "./registry";

/**
 * Master Data top level — the 6 legacy EDP2 "Configure" submodules and, for the
 * five non-Materials areas, their child masters.
 *
 * Materials owns a dedicated route (`/masters/materials`, richer — Attributes is
 * master-detail) so its children live in `registry.ts`. The other five render
 * through the generic `/masters/[submodule]` hub + `[entity]` resolver:
 *   - `link` children point at an existing editor (legacy `?tab=`) or another
 *     module, and simply redirect.
 *   - `todo` children aren't built yet and show a placeholder.
 */
/**
 * What every child carries, whatever kind it is. Factored out when `icon` was
 * added: the four identity fields were written three times over, so a fifth
 * would have been a fourth place to forget one.
 */
type SubChildBase = {
  slug: string;
  label: string;
  singular: string;
  description: string;
  /**
   * NAME of the hub-card icon — resolved by `components/masters/hub-icons.ts`,
   * never a component. This file is data: it is imported by server components
   * and read by tooling, and a React element here would drag `lucide-react`
   * into every consumer that only wanted a slug.
   *
   * Optional, and an unknown name is not an error — the card falls back to the
   * generic `Tag` it drew before. So icons can be filled in one sub-module at a
   * time rather than all at once.
   */
  icon?: string;
};

export type SubChild =
  | (SubChildBase & {
      type: "link";
      href: string;
      external?: boolean; // owned by another module (shown with ↗)
    })
  | (SubChildBase & { type: "todo" })
  | (SubChildBase & {
      type: "custom"; // rich master with its own table + dedicated screen
      custom: string; // dispatch key for /masters/[submodule]/[entity]
    });

export type SubmoduleDef = {
  slug: string;
  label: string;
  description: string;
  status: "ready" | "provisional";
  note?: string;
  children: SubChild[]; // empty for Materials (handled by its own route)
};

export const SUBMODULES: SubmoduleDef[] = [
  {
    slug: "materials",
    label: "Materials",
    description: "Yarn, fabric, trim & specification masters",
    status: "ready",
    children: [],
  },
  {
    slug: "associates",
    label: "Associates",
    description: "Trading partners, parties, banks & accounts",
    status: "ready",
    children: [
      { slug: "country", label: "Country", singular: "Country", description: "Country master", type: "custom", custom: "country", icon: "country" },
      { slug: "port", label: "Port", singular: "Port", description: "Shipping ports", type: "custom", custom: "port", icon: "port" },
      { slug: "destination", label: "Destination", singular: "Destination", description: "Shipment destinations", type: "custom", custom: "destination", icon: "destination" },
      { slug: "bank", label: "Bank", singular: "Bank", description: "Bank master", type: "custom", custom: "bank", icon: "bank" },
      { slug: "applicant", label: "Applicant", singular: "Applicant", description: "LC / document applicants", type: "custom", custom: "applicant", icon: "applicant" },
      { slug: "receivable-term", label: "Receivable Term", singular: "Receivable Term", description: "Receivable terms", type: "custom", custom: "receivable_term", icon: "receivable-term" },
      { slug: "customer", label: "Customer", singular: "Customer", description: "Customer / buyer master", type: "custom", custom: "customer", icon: "customer" },
      { slug: "notify", label: "Notify", singular: "Notify Party", description: "Export notify parties", type: "custom", custom: "notify", icon: "notify" },
      { slug: "consignee", label: "Consignee", singular: "Consignee", description: "Export consignees", type: "custom", custom: "consignee", icon: "consignee" },
      { slug: "payment-term", label: "Payment Term", singular: "Payment Term", description: "Payment terms", type: "custom", custom: "payment_term", icon: "payment-term" },
      { slug: "vendor", label: "Vendor", singular: "Vendor", description: "Suppliers / vendors", type: "custom", custom: "vendor", icon: "vendor" },
      // A test bench, not a master: type a GSTIN and every detail the system can
      // derive is listed, including the ones it CANNOT (those need the paid
      // lookup). Saves nothing, owns no table.
      { slug: "gst-number-check", label: "GST Number Check", singular: "GST Number Check", description: "Test what a GST number reveals — no data is saved", type: "custom", custom: "gstin_check", icon: "gst-number-check" },
      { slug: "our-banks", label: "Our Banks", singular: "Our Bank", description: "Company's own bank accounts", type: "custom", custom: "our_bank", icon: "our-banks" },
      { slug: "zones", label: "Zones", singular: "Zone", description: "Sales territory zones", type: "custom", custom: "zone", icon: "zones" },
      // ----------------------------------------------------------------------
      // REMOVED 2026-08-01 (client): Account Group, Account Head, Merchandising
      // Team, Courier Delivery Address, TCS Assign to Customers, GST Assign to
      // Vendors, GST Assign to Customers, Certifications and Default Account
      // Head are not part of this business process. Their TABLES were
      // deliberately KEPT, so the rows survive and the masters can be restored
      // from git if the decision reverses. Do not re-add one of these without
      // asking.
      //
      // **EMPLOYEE — REMOVED FULLY 2026-10-01 (user: "fully remove").** Removed
      // on 08-01, restored on 08-31 because Order Entry's Merchandiser and CAD
      // Lifecycle's pattern-maker pickers read `employees`, and removed again
      // here. This time the registry entry, the route branch,
      // `employee-master-screen.tsx`, `employee-actions.ts` and the
      // active-registry entry all went; `employee-{service,types}.ts` stay
      // because other screens read locations / employees through them. The
      // `employees` TABLE and its rows are kept. Nothing in the app creates an
      // employee now — the pickers offer only the rows that already exist. Do
      // not re-add it without asking.
      //
      // The 08-01 removal also proved that the sentence "screens, services,
      // actions and types are gone" was NEVER TRUE for the other entries above:
      // the screens for Account Group, Account Head, Merchandising Team and
      // Courier Delivery Address stayed. An unimported component is an ABSENCE,
      // and absences do not fail type checks.
      //
      // And a REMOVAL LEAVES A COMMENT, NOT A SYMBOL. Three of us grepped for
      // `custom: "employee"`, found nothing, read commit 918815a's message
      // (which is about truncation reveals and date filters and never mentions
      // dropping a master), and concluded it had been dropped by accident. The
      // reason was sitting in these lines the whole time. Grep can only find a
      // consequence; to find a DECISION you have to read where the thing used
      // to be.
      // ----------------------------------------------------------------------
    ],
  },
  {
    slug: "hr",
    label: "HR",
    description: "Designations, departments & classifications",
    status: "ready",
    // NO `note`. It read "the 12 children in legacy order. Each is a placeholder
    // until its form is built from the legacy screenshot" — true when the shells
    // were scaffolded, and false since: all twelve carry their real legacy form,
    // their own table and rows. It was drawn as a full-width stripe above the
    // cards, so a stale sentence sat at the top of the module telling the
    // operator none of it was finished (client 2026-09-04: "remove this stripe").
    // A `note` is for something the cards cannot say themselves; when the thing
    // it describes is done, the note goes with it.
    children: [
      // MOVED to HR ▸ Pay ▸ Pay Setup (0936, user 2026-11-24). The card stays and opens it there.
      { slug: "allowance", label: "Allowance", singular: "Allowance", description: "Salary allowance types — on HR ▸ Pay ▸ Pay Setup", type: "link", href: "/hr/pay-setup?tab=allowances", external: true, icon: "allowance" },
      { slug: "deduction", label: "Deduction", singular: "Deduction", description: "Salary deduction types — on HR ▸ Pay ▸ Pay Setup", type: "link", href: "/hr/pay-setup?tab=deductions", external: true, icon: "deduction" },
      { slug: "hostel-category", label: "Hostel Category", singular: "Hostel Category", description: "Hostel categories", type: "custom", custom: "hostel_category", icon: "hostel-category" },
      { slug: "holiday", label: "Holiday", singular: "Holiday", description: "Holiday calendar", type: "custom", custom: "holiday", icon: "holiday" },
      { slug: "work-timing", label: "Work Timing", singular: "Work Timing", description: "Punch In / Out for each Staff and Worker category", type: "custom", custom: "work_timing", icon: "work-timing" },
      { slug: "working-hour", label: "Working Hour", singular: "Working Hour", description: "Working-hour rules", type: "custom", custom: "working_hour", icon: "working-hour" },
      { slug: "leave-type", label: "Leave Type", singular: "Leave Type", description: "Leave types", type: "custom", custom: "leave_type", icon: "leave-type" },
      { slug: "advance-loan-type", label: "Advance and Loan Type", singular: "Advance / Loan Type", description: "Advance & loan types — on HR ▸ Pay ▸ Pay Setup", type: "link", href: "/hr/pay-setup?tab=advances", external: true, icon: "advance-loan-type" },
      { slug: "department", label: "Department", singular: "Department", description: "Org departments", type: "custom", custom: "department", icon: "department" },
      { slug: "designation", label: "Designation", singular: "Designation", description: "Job titles / designations", type: "custom", custom: "designation", icon: "designation" },
      { slug: "employee-category", label: "Employee Category", singular: "Employee Category", description: "Employee categories", type: "custom", custom: "employee_category", icon: "employee-category" },
      { slug: "pf-esi-control", label: "PF ESI Control", singular: "PF / ESI Control", description: "PF & ESI configuration", type: "custom", custom: "pf_esi_control", icon: "pf-esi-control" },
    ],
  },
  {
    slug: "currencies",
    label: "Currencies",
    description: "Currency master & FX",
    status: "ready",
    note: "Legacy Configure ▸ Currency — the currency master plus three exchange-rate registers (Quotes/Orders, Customs, Imports). Currency is built; the rate registers are placeholders until each legacy screen is captured.",
    children: [
      { slug: "currency", label: "Currency", singular: "Currency", description: "Code · name · symbol", type: "custom", custom: "currency" },
      { slug: "exchange-rate-quotes-orders", label: "Exchange rate (Quotes / Orders)", singular: "Exchange Rate (Quotes / Orders)", description: "FX rates used on quotations & orders", type: "custom", custom: "exchange_rate_quotes_orders" },
      { slug: "exchange-rate-customs", label: "Exchange rate (Customs)", singular: "Exchange Rate (Customs)", description: "Customs notified FX rates", type: "custom", custom: "exchange_rate_customs" },
      { slug: "exchange-rate-imports", label: "Exchange rate (Imports)", singular: "Exchange Rate (Imports)", description: "FX rates used on imports", type: "custom", custom: "exchange_rate_imports" },
    ],
  },
  {
    slug: "gst",
    label: "GST",
    description: "State codes, HSN classification & GST/HSN assignment",
    status: "ready",
    note: "Legacy Configure ▸ GST — State + HSN detail are masters; the two HSN Assign screens are bulk grids that set hsn_id on materials / processes. (Old provisional GST Rate / Tax Type entries dropped — GST rate likely rides on HSN detail. The two GST No Assign children were removed with the Associates screens they opened, 2026-08-01: a vendor's or customer's GSTIN is now set on that party's own master.)",
    children: [
      { slug: "state", label: "State", singular: "State", description: "GST state codes", type: "custom", custom: "gst_state" },
      { slug: "hsn-detail", label: "HSN detail", singular: "HSN Detail", description: "HSN master (code · description · GST rate)", type: "custom", custom: "hsn_detail" },
      { slug: "hsn-assign-material", label: "HSN Assign to Material", singular: "HSN Assignment (Material)", description: "Bulk-assign HSN codes to materials", type: "custom", custom: "hsn_assign_material" },
      { slug: "hsn-assign-process", label: "HSN Assign to Process", singular: "HSN Assignment (Process)", description: "Bulk-assign HSN codes to sub-contract processes", type: "custom", custom: "hsn_assign_process" },
    ],
  },
  {
    // ------------------------------------------------------------------------
    // SYSTEM IS BACK (client 2026-08-12), and the history matters because this
    // section previously held a note saying it never would be.
    //
    // The legacy Configure ▸ System submodule was DISSOLVED on 2026-07-18 and
    // its screens redistributed — Divisions and Document No Format to /admin,
    // Garment Rejection Rule to /masters/materials, the TODO items to /admin,
    // User to the /admin/users that already existed. That was a defensible read
    // of "these are administration concerns"; what it cost was the legacy shape
    // an operator migrating from RP-Software goes looking for.
    //
    // WHAT COMES BACK IS THE ROW, NEVER A SECOND COPY OF A SCREEN. Document No
    // Format MOVED here: /admin/document-no-formats is a `redirect()` (declared
    // in `REDIRECTED` in scripts/check-module-groups.mts, which asserts both the
    // page and its target), and its card is gone from the Admin ▸ Organisation
    // group. Two sidebar rows opening one page is exactly the duplication the
    // module-groups rules ban, so restoring System had to cost Admin a row
    // rather than add one to the app.
    //
    // The rest of the dissolved list stays where 07-18 put it unless asked for
    // by name. Re-parenting a screen is a claim about what it IS, and nothing
    // has been said about Divisions or the Updation utilities.
    // ------------------------------------------------------------------------
    slug: "system",
    label: "System",
    description: "Document numbering & system-wide configuration",
    status: "ready",
    note: "Legacy Configure ▸ System, restored 2026-08-12. Document No Format moved here from Administration (its old URL still redirects). More legacy System screens land here as each is captured.",
    children: [
      { slug: "document-no-format", label: "Document No Format", singular: "Document Format", description: "Numbering series per menu — track, segments and sample", type: "custom", custom: "document_no_format" },
      // Sample Entry's Season picks from here (client 2026-10-06): the
      // quarterly buying cycles Q1–Q4, seeded by 0686.
      { slug: "season", label: "Season", singular: "Season", description: "Buying seasons (Q1 – Q4) used by Sample Entry", type: "custom", custom: "season", icon: "season" },
      { slug: "ta-approvals", label: "TA Approvals", singular: "Approval", description: "Global technical approval milestones (Fit Sample, PP Sample, …) used by Orders' T&A engine", type: "custom", custom: "ta_approval", icon: "ta-approvals" },
    ],
  },
];

export function submoduleChildCount(s: SubmoduleDef): number {
  return s.slug === "materials" ? MATERIALS_CHILDREN.length : s.children.length;
}
export function findSubmodule(slug: string): SubmoduleDef | undefined {
  return SUBMODULES.find((s) => s.slug === slug);
}
export function findSubChild(sub: SubmoduleDef, slug: string): SubChild | undefined {
  return sub.children.find((c) => c.slug === slug);
}
