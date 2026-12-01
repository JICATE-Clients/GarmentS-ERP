import "server-only";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { addDays } from "@/lib/calendar";
import { resolveDateWindow } from "@/lib/date-filter";
import type { SampleListPage, SampleListQuery, SampleListStatus } from "./list-query";
import { listCountries } from "@/lib/masters/country-service";
import { listCurrencies } from "@/lib/masters/service";
import { listConfigLookups } from "@/lib/masters/extras-service";
import { listOrderPeople } from "@/lib/people/order-people";
import { withCreators } from "@/lib/created-by";
import type { Country } from "@/lib/masters/country-types";
import type { Currency } from "@/lib/masters/types";
import type { ConfigLookup } from "@/lib/masters/extras-types";
import type { Deactivatable } from "@/lib/masters/inactive";
import { isUnitKind } from "@/lib/orders/styles/rules";
import { isProcessKind, type ComponentOption, type ProcessOption } from "@/lib/orders/amendments/style-processes";
import { listSampleStyleProcesses } from "./style-processes";
import { DEFAULT_SAMPLE_TYPE, INHERITED, headerValueFor } from "./types";
import type {
  AssortLineDraft,
  ComboDraft,
  QuantityDraft,
  SampleEntryListRow,
  SampleEntryRecord,
  StyleDraft,
} from "./types";

/**
 * Sample Entry — the list, the option lists and one record (0683).
 *
 * Every option list selects its switched-off flag and filters NOTHING in SQL
 * (AGENTS.md "Disabled rows"): a value a saved entry already holds must still
 * resolve, or the field renders empty and the next save blanks the FK. The
 * pickers hide the switched-off rows themselves.
 *
 * A failed option query THROWS rather than handing back `[]` — an empty
 * Customer or Merchandiser list reads as "nobody has been set up yet", a real
 * and unremarkable answer that nobody reports (the reasoning on
 * `getCustomerRows` in lib/orders/amendments/service.ts).
 */

export type PickerRow = { id: string; code: string | null; name: string } & Deactivatable;
export type CustomerOption = PickerRow & { country_id: string | null };
export type MerchandiserOption = PickerRow & { is_merchandiser: boolean };
export type ConsigneeOption = PickerRow & { customer_id: string | null };
export type FabricOption = PickerRow & { category_id: string | null };

export type SampleEntryFormData = {
  customers: CustomerOption[];
  merchandisers: MerchandiserOption[];
  countries: Country[];
  currencies: Currency[];
  /** Every config_lookups kind — ship_type, size, assortment_type, fabric_color. */
  lookups: ConfigLookup[];
  /** Season master rows (0686) — the quarterly buying cycles Q1–Q4. */
  seasons: PickerRow[];
  /** Agent = a VENDOR classified Service Provider ▸ Buying Agent / Service
   *  Agent (client 2026-10-06), plus any vendor a saved entry already names. */
  agents: (PickerRow & { qualifies: boolean })[];
  consignees: ConsigneeOption[];
  ports: PickerRow[];
  /** A COORDINATE IS A GARMENT (0396) — `items` of class GAR. */
  coordinates: PickerRow[];
  /** Fabric Structure = a FABRIC-class category (Order Entry's Structure, 0405). */
  fabricStructures: PickerRow[];
  /** Style Category = a GARMENT-class category (0951) — the same list Order
   *  Entry's Style Category picks from, so the id carries straight across. */
  styleCategories: PickerRow[];
  /** Composition per structure (0726) — the FABRIC-class Composition master (0225). */
  compositions: PickerRow[];
  /** Fabric Code — FABRIC-class items, narrowed on the screen by the Structure. */
  fabrics: FabricOption[];
  /** STYLE → ARTICLE NO (client spec 2026-10-12 §1: "auto-fetch Article No
   *  when Style Name / No is entered"). Every known pairing, the Garment Style
   *  master first and earlier sample styles after; one per name (upper-cased). */
  articles: { name: string; article_no: string }[];
  /** Combos ▸ Embellishments (0722): processes flagged for garments and/or
   *  components, and the Components master for a Component Process's panel. */
  processes: ProcessOption[];
  components: ComponentOption[];
};

/** The Style → Article No pairings the Style Name box fills from (§1). */
/**
 * Combos ▸ Embellishments' two lists (0722) — Order Entry's Style ▸ Process
 * feeds (`getProcessRows`, amendments/service.ts). The flags ride along so the
 * grid narrows by Type without a round trip. Nothing is filtered in SQL —
 * not `inactive`, not the flags — so a process a saved row names still resolves
 * after it is switched off or re-flagged ("Disabled rows"); `processesForKind`
 * does the narrowing and re-admits the held value.
 */
async function getEmbellishmentProcesses(): Promise<ProcessOption[]> {
  const s = await createClient();
  const { data, error } = await s
    .from("processes")
    .select("id, name, inactive, for_garments, for_components")
    .order("name");
  if (error) throw new Error(`Could not load processes: ${error.message}`);
  return ((data ?? []) as { id: string; name: string; inactive: boolean | null; for_garments: boolean | null; for_components: boolean | null }[]).map(
    (p) => ({
      id: p.id,
      code: null,
      name: p.name,
      inactive: p.inactive ?? false,
      for_garments: p.for_garments ?? false,
      for_components: p.for_components ?? false,
    }),
  );
}

/** The cut panels a Component Process is done on — the Components master. A
 *  sample style declares no component list of its own (Order Entry's
 *  `garment_style_components`), so the whole master is offered. */
async function getComponents(): Promise<ComponentOption[]> {
  const s = await createClient();
  const { data, error } = await s.from("components").select("id, short_name, inactive").order("short_name");
  if (error) throw new Error(`Could not load components: ${error.message}`);
  return ((data ?? []) as { id: string; short_name: string; inactive: boolean | null }[]).map((c) => ({
    id: c.id,
    code: null,
    name: c.short_name,
    inactive: c.inactive ?? false,
  }));
}

async function getArticles(): Promise<{ name: string; article_no: string }[]> {
  const s = await createClient();
  const [master, earlier] = await Promise.all([
    s.from("garment_styles").select("style_name, article_no").not("article_no", "is", null),
    s.from("styles").select("name, article_no").not("article_no", "is", null).order("created_at", { ascending: false }),
  ]);
  if (master.error) throw new Error(`Could not load garment styles: ${master.error.message}`);
  if (earlier.error) throw new Error(`Could not load earlier styles: ${earlier.error.message}`);
  const out = new Map<string, string>();
  const add = (name: string | null, art: string | null) => {
    const k = (name ?? "").trim().toUpperCase();
    const v = (art ?? "").trim();
    if (k && v && !out.has(k)) out.set(k, v);
  };
  for (const r of (master.data ?? []) as { style_name: string | null; article_no: string | null }[]) add(r.style_name, r.article_no);
  for (const r of (earlier.data ?? []) as { name: string | null; article_no: string | null }[]) add(r.name, r.article_no);
  return [...out].map(([name, article_no]) => ({ name, article_no }));
}

async function classIds(code: string): Promise<Set<string>> {
  const s = await createClient();
  const { data, error } = await s.from("config_lookups").select("id, code").eq("kind", "item_class");
  if (error) throw new Error(`Could not load item classes: ${error.message}`);
  return new Set(
    ((data ?? []) as { id: string; code: string | null }[])
      .filter((c) => (c.code ?? "").toUpperCase() === code)
      .map((c) => c.id),
  );
}

/* THE CUSTOMER-AGENT PREFILL IS GONE (0686). `customer_agents.agent_id` names
   the old `agent` config lookup, and Agent is a vendor now — an id from one
   list cannot fill a picker over the other. */
async function getCustomers(): Promise<CustomerOption[]> {
  const s = await createClient();
  const { data, error } = await s.from("customers").select("id, code, name, inactive, country_id").order("name");
  if (error) throw new Error(`Could not load customers: ${error.message}`);
  return (data ?? []) as CustomerOption[];
}

/** Season master (0308; Q1–Q4 seeded by 0686). The flag is SELECTED, never
 *  filtered: a season an entry already holds must still resolve. */
async function getSeasons(): Promise<PickerRow[]> {
  const s = await createClient();
  // Same order as Orders' Season box (0717): entry order — Q1–Q4, then the
  // four named seasons — so both modules list the seasons alike.
  const { data, error } = await s
    .from("seasons")
    .select("id, code:season, name:season_name, inactive")
    .order("created_at", { ascending: true })
    .order("season_name", { ascending: true });
  if (error) throw new Error(`Could not load seasons: ${error.message}`);
  return ((data ?? []) as (PickerRow & { name: string | null })[]).map((r) => ({ ...r, name: r.name ?? r.code ?? "" }));
}

/** The vendor service types that make a vendor an Agent (0686 seeds both). */
const AGENT_SERVICE_TYPES = ["BUYING AGENT", "SERVICE AGENT"];

/**
 * Agent — Vendor master, Service Provider ▸ Buying Agent / Service Agent
 * (client 2026-10-06). A vendor qualifies when it Is Service Provider AND one
 * of its Service rows names either type. Every vendor is fetched so a held
 * agent the vendor master has since re-classified still resolves; the screen
 * offers only the qualifying ones plus the one a record holds.
 */
async function getAgents(): Promise<(PickerRow & { qualifies: boolean })[]> {
  const s = await createClient();
  const [{ data: vendors, error }, { data: services, error: svcError }, { data: types, error: typeError }] =
    await Promise.all([
      s.from("master_vendors").select("id, code, name, inactive, is_service_provider").order("name"),
      s.from("master_vendor_services").select("vendor_id, service_type_id"),
      s.from("config_lookups").select("id, name").eq("kind", "vendor_service_type"),
    ]);
  if (error) throw new Error(`Could not load vendors: ${error.message}`);
  if (svcError) throw new Error(`Could not load vendor services: ${svcError.message}`);
  if (typeError) throw new Error(`Could not load vendor service types: ${typeError.message}`);
  const agentTypes = new Set(
    ((types ?? []) as { id: string; name: string }[])
      .filter((t) => AGENT_SERVICE_TYPES.includes(t.name.trim().toUpperCase()))
      .map((t) => t.id),
  );
  const agentVendors = new Set(
    ((services ?? []) as { vendor_id: string; service_type_id: string | null }[])
      .filter((r) => r.service_type_id && agentTypes.has(r.service_type_id))
      .map((r) => r.vendor_id),
  );
  return ((vendors ?? []) as (PickerRow & { is_service_provider: boolean | null })[]).map(
    ({ is_service_provider, ...v }) => ({ ...v, qualifies: !!is_service_provider && agentVendors.has(v.id) }),
  );
}

/** HR ▸ Staff (0674) — the same people and the same narrowing as Order Entry. */
async function getMerchandisers(): Promise<MerchandiserOption[]> {
  const people = await listOrderPeople();
  return people.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    inactive: r.inactive,
    is_merchandiser:
      (r.designation ?? "").toUpperCase().includes("MERCHANDISER") ||
      ["MERCHANDISING", "MERCHANDISER"].includes((r.department_name ?? "").trim().toUpperCase()),
  }));
}

async function getConsignees(): Promise<ConsigneeOption[]> {
  const s = await createClient();
  const { data, error } = await s.from("consignees").select("id, code, name, inactive, customer_id").order("name");
  if (error) throw new Error(`Could not load consignees: ${error.message}`);
  return (data ?? []) as ConsigneeOption[];
}

async function getPorts(): Promise<PickerRow[]> {
  const s = await createClient();
  // `code:short_name` — `ports` has no `code` column. And NO `inactive`: the
  // migration that adds it (supabase/migrations/0547_*) collided with two other
  // 0547s and was never applied to the live database (checked against the
  // catalog 2026-10-06). Selecting it rejects the whole query.
  const { data, error } = await s.from("ports").select("id, code:short_name, name").order("name");
  if (error) throw new Error(`Could not load ports: ${error.message}`);
  return (data ?? []) as PickerRow[];
}

async function getItemsOfClass(code: string): Promise<(PickerRow & { category_id: string | null })[]> {
  const ids = await classIds(code);
  if (ids.size === 0) return [];
  const s = await createClient();
  const { data, error } = await s
    .from("items")
    .select("id, code, name, is_active, item_class_id, category_id")
    .in("item_class_id", [...ids])
    .order("name");
  if (error) throw new Error(`Could not load ${code} items: ${error.message}`);
  return ((data ?? []) as (PickerRow & { category_id: string | null; is_active: boolean | null })[]).map(
    ({ id, code: c, name, is_active, category_id }) => ({ id, code: c, name, is_active, category_id }),
  );
}

/** The Composition master's FABRIC-class rows (0726): "COTTON 95%, ELASTANE 5%". */
async function getFabricCompositions(): Promise<PickerRow[]> {
  const ids = await classIds("FABRIC");
  if (ids.size === 0) return [];
  const s = await createClient();
  const { data, error } = await s
    .from("compositions")
    .select("id, code:short_name, name, inactive")
    .in("item_class_id", [...ids])
    .order("name");
  if (error) throw new Error(`Could not load compositions: ${error.message}`);
  return ((data ?? []) as (PickerRow & { name: string | null })[]).map((r) => ({ ...r, name: r.name ?? r.code ?? "" }));
}

/** GARMENT-class categories — Order Entry's Style Category list (0951). */
async function getStyleCategories(): Promise<PickerRow[]> {
  const ids = await classIds("GAR");
  if (ids.size === 0) return [];
  const s = await createClient();
  const { data, error } = await s
    .from("categories")
    .select("id, code:short_name, name, inactive")
    .in("item_class_id", [...ids])
    .order("name");
  if (error) throw new Error(`Could not load style categories: ${error.message}`);
  return (data ?? []) as PickerRow[];
}

async function getFabricStructures(): Promise<PickerRow[]> {
  const ids = await classIds("FABRIC");
  if (ids.size === 0) return [];
  const s = await createClient();
  const { data, error } = await s
    .from("categories")
    .select("id, code:short_name, name, inactive")
    .in("item_class_id", [...ids])
    .order("name");
  if (error) throw new Error(`Could not load fabric structures: ${error.message}`);
  return (data ?? []) as PickerRow[];
}

export async function getSampleEntryFormData(): Promise<SampleEntryFormData> {
  const [customers, merchandisers, countries, currencies, lookups, consignees, ports, coordinates, fabricStructures, fabrics, seasons, agents, articles, processes, components, compositions, styleCategories] =
    await Promise.all([
      getCustomers(),
      getMerchandisers(),
      listCountries(),
      listCurrencies(),
      listConfigLookups(),
      getConsignees(),
      getPorts(),
      getItemsOfClass("GAR"),
      getFabricStructures(),
      getItemsOfClass("FABRIC"),
      getSeasons(),
      getAgents(),
      getArticles(),
      getEmbellishmentProcesses(),
      getComponents(),
      getFabricCompositions(),
      getStyleCategories(),
    ]);
  return {
    customers,
    merchandisers,
    countries,
    currencies,
    lookups,
    consignees,
    ports,
    coordinates: coordinates.map(({ id, code, name, is_active }) => ({ id, code, name, is_active })),
    fabricStructures,
    styleCategories,
    compositions,
    fabrics,
    seasons,
    agents,
    articles,
    processes,
    components,
  };
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------
type ListDbRow = {
  id: string;
  code: string | null;
  received_date: string | null;
  customer_id: string | null;
  enquiry_against: string | null;
  enquiry_action: string | null;
  season: string | null;
  season_year: number | null;
  is_draft: boolean | null;
  created_at: string;
  created_by: string | null;
  title: string | null;
  customer: { name: string | null } | { name: string | null }[] | null;
  styles: { sample_qty: number | null; billable: boolean | null }[] | null;
};

/**
 * WHY EACH SAMPLE IS LOCKED, FOR A WHOLE LIST AT ONCE — two queries, never one
 * `sample_entry_refusal` call per row. It mirrors that function (0716, with
 * 0725's `sample_is_approved`): an open SMP revision decides first, then a
 * costing the buyer accepted (the current version, or one Revise superseded
 * that still carries `approved_at`). The editor still asks the RPC itself, so
 * the database stays the guard; this only greys the list's pencil and bin.
 *
 * `costingId` is the costing whose Raise Revise the lock points at — the
 * latest live (not superseded) sample costing, the one "Cost this sample"
 * opens — or null when there is none.
 */
export type SampleLock = { reason: string | null; costingId: string | null; stage: "approved" | "costing" | null };

export async function sampleLocks(
  opps: { id: string; code: string | null }[],
): Promise<Map<string, SampleLock>> {
  const out = new Map<string, SampleLock>();
  if (!opps.length) return out;
  const s = await createClient();
  const ids = opps.map((o) => o.id);
  // SCOPED TO THE IDS ASKED ABOUT. The list now asks for one page (≤100 ids,
  // user 2026-11-27), which fits an `in` filter's URL easily; it used to ask
  // for every sample, and read every costing of the kind to answer — a read
  // that stops at 1,000 rows. Past 200 ids it still reads the whole kind.
  let sheetQ = s
    .from("cost_sheets")
    .select("id, opportunity_id, status, approved_at, created_at")
    .eq("costing_type", "sample")
    .order("created_at", { ascending: true });
  let revQ = s
    .from("sample_revisions")
    .select("opportunity_id, status, kinds, revision_code")
    .in("status", ["draft", "pending"]);
  if (ids.length === 1) {
    sheetQ = sheetQ.eq("opportunity_id", ids[0]);
    revQ = revQ.eq("opportunity_id", ids[0]);
  } else if (ids.length <= 200) {
    sheetQ = sheetQ.in("opportunity_id", ids);
    revQ = revQ.in("opportunity_id", ids);
  }
  const [sheets, revs] = await Promise.all([sheetQ, revQ]);
  if (sheets.error) throw new Error(`Could not load sample costings: ${sheets.error.message}`);
  if (revs.error) throw new Error(`Could not load sample revisions: ${revs.error.message}`);

  type Sheet = { id: string; opportunity_id: string | null; status: string | null; approved_at: string | null };
  type Rev = { opportunity_id: string; status: string; kinds: string[] | null; revision_code: string };
  const sheetsOf = new Map<string, Sheet[]>();
  for (const c of (sheets.data ?? []) as Sheet[]) {
    if (!c.opportunity_id) continue;
    sheetsOf.set(c.opportunity_id, [...(sheetsOf.get(c.opportunity_id) ?? []), c]);
  }
  const revOf = new Map(((revs.data ?? []) as Rev[]).map((r) => [r.opportunity_id, r]));

  for (const o of opps) {
    const own = sheetsOf.get(o.id) ?? [];
    const live = own.filter((c) => c.status !== "superseded");
    const costingId = (live.findLast((c) => c.status === "approved") ?? live.at(-1))?.id ?? null;
    const name = o.code ?? "This sample";
    const rev = revOf.get(o.id);
    let reason: string | null = null;
    if (rev) {
      if (rev.status === "pending") {
        reason = `${name} is with the MD under Sample Revision ${rev.revision_code} — nothing in it can change until it is decided.`;
      } else if (!(rev.kinds ?? []).includes("sample_info")) {
        reason = `Sample Revision ${rev.revision_code} does not open Sample Info & Qty — add that module to the revision to change the sample entry.`;
      }
    }
    // 0725: any version the buyer accepted counts, a superseded one included.
    const accepted = own.some((c) => c.status === "approved" || (c.status === "superseded" && !!c.approved_at));
    if (!rev && accepted) {
      reason = `${name} is approved by the buyer, so its entry is locked. A price, fabric or trim change goes through its costing's Raise Revise.`;
    }
    out.set(o.id, { reason, costingId, stage: accepted ? "approved" : live.length ? "costing" : null });
  }
  return out;
}

const LIST_SELECT =
  "id, code, received_date, customer_id, enquiry_against, enquiry_action, season, season_year, is_draft, " +
  "created_at, created_by, title, customer:customers!customer_id(name), styles(sample_qty, billable)";

/** A PostgREST `or()` value is comma- and paren-delimited; a search term may hold neither. */
const searchTerm = (q: string) => q.replace(/[,()*%\\]/g, " ").replace(/\s+/g, " ").trim();

/** `YYYY-MM-DD` at the factory's midnight, as a timestamptz bound. */
const istMidnight = (day: string) => `${day}T00:00:00+05:30`;

/**
 * ONE PAGE OF ENQUIRIES (user 2026-11-27: "if the page having 10000 records it
 * should load lightly"). Replaces `listSampleEntries`, which read every enquiry
 * — stopping silently at 1,000 — and left the browser to search, count and
 * page them all. Every narrowing the screen offers is a WHERE here:
 *
 * - Search: Enquiry No, the legacy title, or a customer whose name matches.
 *   The customer half is a first query for their ids, because PostgREST's
 *   `or()` cannot reach into an embedded table.
 * - Updated / Draft: `is_draft`. Its two figures are `count` queries over the
 *   same filters minus the status, so they are right at any size.
 * - The Filters panel: dates, Against, Action, Billable (a style with
 *   `billable`, through an inner / anti join), Created Date, Created By.
 *
 * Still "Listings in ENTRY order" — oldest first, `id` breaking ties so a
 * page boundary never shuffles. Costing locks and creator names are looked up
 * for the page's rows only.
 *
 * A FAILED QUERY IS AN ERROR, NOT AN EMPTY LIST.
 */
export async function listSampleEntriesPage(query: SampleListQuery): Promise<SampleListPage> {
  const s = await createClient();

  const term = searchTerm(query.q);
  let customerIds: string[] = [];
  if (term) {
    const { data, error } = await s.from("customers").select("id").ilike("name", `%${term}%`).limit(200);
    if (error) throw new Error(`Could not search customers: ${error.message}`);
    customerIds = (data ?? []).map((c) => c.id as string);
  }

  const f = query.filters;
  const billable = f.billable === "yes" || f.billable === "no" ? f.billable : null;
  const select = (base: string) =>
    billable === "yes" ? `${base}, bill:styles!inner(id)` : billable === "no" ? `${base}, bill:styles(id)` : base;

  // Typed loosely on purpose: one builder narrows two different selects.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const narrow = (q: any, status: SampleListStatus | null) => {
    if (status) q = q.eq("is_draft", status === "draft");
    if (term) {
      const ors = [`code.ilike.%${term}%`, `title.ilike.%${term}%`];
      if (customerIds.length) ors.push(`customer_id.in.(${customerIds.join(",")})`);
      q = q.or(ors.join(","));
    }
    if (f.against) q = q.eq("enquiry_against", f.against);
    if (f.action) q = q.eq("enquiry_action", f.action);
    if (billable) {
      q = q.eq("bill.billable", true);
      if (billable === "no") q = q.is("bill", null);
    }
    const received = resolveDateWindow(f.date);
    if (received?.from) q = q.gte("received_date", received.from);
    if (received?.to) q = q.lte("received_date", received.to);
    const created = resolveDateWindow(f.createdDate);
    if (created?.from) q = q.gte("created_at", istMidnight(created.from));
    if (created?.to) q = q.lt("created_at", istMidnight(addDays(created.to, 1)));
    if (f.createdBy) q = q.eq("created_by", f.createdBy);
    return q;
  };

  const countOf = async (status: SampleListStatus): Promise<number> => {
    const { count, error } = await narrow(
      s.from("opportunities").select(select("id"), { count: "exact", head: true }),
      status,
    );
    if (error) throw new Error(`Could not count sample entries: ${error.message}`);
    return (count as number | null) ?? 0;
  };
  const pageOf = async (page: number): Promise<ListDbRow[]> => {
    const from = (page - 1) * query.size;
    const { data, error } = await narrow(
      s
        .from("opportunities")
        .select(select(LIST_SELECT))
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
      query.status,
    ).range(from, from + query.size - 1);
    if (error) throw new Error(`Could not load sample entries: ${error.message}`);
    return (data ?? []) as unknown as ListDbRow[];
  };

  const [updated, draft, first] = await Promise.all([countOf("updated"), countOf("draft"), pageOf(query.page)]);
  const total = query.status === "draft" ? draft : updated;
  // A filter that leaves fewer pages than the one asked for lands on the last.
  const lastPage = Math.max(1, Math.ceil(total / query.size));
  const page = Math.min(query.page, lastPage);
  const dbRows = page === query.page ? first : await pageOf(page);

  const rows = dbRows.map((r) => {
    const cust = Array.isArray(r.customer) ? r.customer[0] : r.customer;
    const styles = r.styles ?? [];
    return {
      id: r.id,
      code: r.code,
      received_date: r.received_date,
      customer_id: r.customer_id,
      // An enquiry raised on the old bulk screen names a `buyers` row, not a
      // customer; its title is that buyer's name, so it still reads correctly.
      customer_name: cust?.name ?? r.title,
      enquiry_against: r.enquiry_against,
      enquiry_action: r.enquiry_action,
      season: r.season,
      season_year: r.season_year,
      style_count: styles.length,
      sample_qty: styles.reduce((t, x) => t + (Number(x.sample_qty) || 0), 0),
      billable_count: styles.filter((x) => !!x.billable).length,
      is_draft: !!r.is_draft,
      created_at: r.created_at,
      created_by: r.created_by,
      locked_reason: null,
      costing_stage: null,
    } satisfies SampleEntryListRow;
  });
  const locks = await sampleLocks(rows);
  const finished = await withCreators(
    rows.map((r) => ({ ...r, locked_reason: locks.get(r.id)?.reason ?? null, costing_stage: locks.get(r.id)?.stage ?? null })),
  );
  return { rows: finished, total, counts: { updated, draft }, page, size: query.size };
}

/**
 * The Created By filter's options — every app user with a name. It used to be
 * the creators found in the rows on hand; with one page on hand that would
 * offer only this page's people. `profiles` is a few dozen people, and
 * `profiles_read_own` lets a user read only their own row, so this reads
 * through the service role and returns nothing but id + name — what
 * `creator_names()` already tells any signed-in user about a creator.
 */
export async function listSampleCreatorOptions(): Promise<{ id: string; name: string }[]> {
  const { data, error } = await createAdminClient()
    .from("profiles")
    // unbounded-read: exempt -- the app's users, a few dozen people; never grows with orders
    .select("id, full_name")
    .not("full_name", "is", null)
    .order("full_name", { ascending: true });
  if (error) return [];
  return (data ?? []).map((p) => ({ id: p.id as string, name: String(p.full_name) }));
}

// ---------------------------------------------------------------------------
// One record, as the editor's state
// ---------------------------------------------------------------------------
type Num = number | string | null;
const str = (v: Num | undefined) => (v == null ? "" : String(v));
type StyleDb = Record<string, unknown> & {
  id: string;
  sno: number | null;
  coordinates: { sno: number; coordinate_id: string | null }[] | null;
  sizes: { sno: number; garment_size: string | null }[] | null;
  combos:
    | {
        sno: number;
        combo: string | null;
        sizes: { sno: number; garment_size: string | null; order_qty: Num }[] | null;
      }[]
    | null;
  files:
    | {
        sno: number;
        doc_kind: string | null;
        file_name: string;
        storage_path: string;
        mime_type: string | null;
        size_bytes: number | null;
        is_primary: boolean | null;
        print_on_report: boolean | null;
      }[]
    | null;
  /** 0715 — the structures picked, each with its GSM. */
  structures: { sno: number; structure_id: string | null; gsm: Num; composition_id: string | null }[] | null;
  quantities:
    | (Record<string, unknown> & {
        sno: number;
        lines:
          | {
              sno: number;
              combo: string | null;
              style_ref: string | null;
              no_of_cartons: Num;
              inners_per_carton: Num;
              sizes: { sno: number; garment_size: string | null; qty: Num }[] | null;
            }[]
          | null;
      })[]
    | null;
};

const bySno = <T extends { sno: number | null }>(xs: T[] | null | undefined) =>
  [...(xs ?? [])].sort((a, b) => (a.sno ?? 0) - (b.sno ?? 0));

export async function getSampleEntryRecord(id: string): Promise<SampleEntryRecord | null> {
  const s = await createClient();
  const { data, error } = await s
    .from("opportunities")
    .select(
      "id, code, received_date, enquiry_against, enquiry_action, customer_id, country_id, season_id, season_year, " +
        "customer_reference, agent_id, receipt_mode, receipt_date, delivery_to, delivery_mode, multi_order, merchandiser_id, " +
        "styles(*, coordinates:sample_style_coordinates(sno, coordinate_id), sizes:style_sizes(sno, garment_size), " +
        "structures:sample_style_fabric_structures(sno, structure_id, gsm, composition_id), " +
        "combos:style_combos(sno, combo, sizes:style_combo_sizes(sno, garment_size, order_qty)), " +
        "files:sample_style_files(sno, doc_kind, file_name, storage_path, mime_type, size_bytes, is_primary, print_on_report), " +
        "quantities:sample_style_quantities(*, lines:sample_quantity_assort_lines(sno, combo, style_ref, no_of_cartons, inners_per_carton, " +
        "sizes:sample_quantity_assort_sizes(sno, garment_size, qty))))",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not load the sample entry: ${error.message}`);
  if (!data) return null;
  const r = data as unknown as Record<string, unknown> & { id: string; code: string | null; styles: StyleDb[] | null };
  // 0722's rows, read beside the embed — see listSampleStyleProcesses.
  const processRows = await listSampleStyleProcesses(s, (r.styles ?? []).map((st) => st.id));
  const g = (k: string) => (r[k] == null ? "" : String(r[k]));
  const gid = (k: string) => (r[k] == null ? null : String(r[k]));

  let seq = 0;
  const key = () => `r${seq++}`;

  const styles: StyleDraft[] = bySno(r.styles).map((st) => {
    const v = (k: string) => (st[k] == null ? "" : String(st[k]));
    const vid = (k: string) => (st[k] == null ? null : String(st[k]));
    const sizes = bySno(st.sizes)
      .map((z) => z.garment_size ?? "")
      .filter(Boolean);
    const combos: ComboDraft[] = bySno(st.combos).map((c) => ({
      key: key(),
      combo: c.combo ?? "",
      sizes: Object.fromEntries((c.sizes ?? []).map((z) => [z.garment_size ?? "", str(z.order_qty)])),
    }));
    const quantities: QuantityDraft[] = bySno(st.quantities).map((q) => {
      const qv = (k: string) => (q[k] == null ? "" : String(q[k]));
      const qid = (k: string) => (q[k] == null ? null : String(q[k]));
      const lines: AssortLineDraft[] = bySno(q.lines).map((l) => ({
        key: key(),
        combo: l.combo ?? "",
        style_ref: l.style_ref ?? "",
        no_of_cartons: str(l.no_of_cartons),
        inners_per_carton: str(l.inners_per_carton),
        sizes: Object.fromEntries((l.sizes ?? []).map((z) => [z.garment_size ?? "", str(z.qty)])),
      }));
      return {
        key: key(),
        country_id: qid("country_id"),
        ref_no: qv("ref_no"),
        consignee_id: qid("consignee_id"),
        assortment_type_id: qid("assortment_type_id"),
        po_qty: qv("po_qty"),
        delivery_date: qv("delivery_date"),
        earlier_shipment_date: qv("earlier_shipment_date"),
        discharge_port_id: qid("discharge_port_id"),
        final_destination_id: qid("final_destination_id"),
        pack: qv("pack"),
        no_of_cartons: qv("no_of_cartons"),
        master_carton_name: qv("master_carton_name"),
        po_no: qv("po_no"),
        ratio_for: qv("ratio_for") === "inner" || qv("ratio_for") === "master" ? (qv("ratio_for") as "inner" | "master") : "",
        // Defaulted TRUE in 0685, so a row from before then reads as Single.
        is_single_style_pack: q.is_single_style_pack !== false,
        lines,
      };
    });
    const unit = v("unit_kind");
    return {
      key: key(),
      id: st.id,
      sample_no: vid("sample_no"),
      name: v("name"),
      article_no: v("article_no"),
      description: v("description"),
      // Unanswered stays blank — never guessed as PCS (Order Entry, rules.ts).
      unit_kind: isUnitKind(unit) ? unit : "",
      sample_qty: v("sample_qty"),
      delivery_date: v("delivery_date"),
      merchandiser_id: vid("merchandiser_id"),
      order_date: v("order_date"),
      fabric_structure_id: vid("fabric_structure_id"),
      style_category_id: vid("style_category_id"), // 0951
      fabric_id: vid("fabric_id"),
      gsm: v("gsm"),
      // 0715's rows; a line saved before them reads its one structure + GSM.
      structures: (() => {
        const rows = bySno(st.structures).filter((x) => !!x.structure_id);
        // `key` is the grid row's identity on screen only — never saved.
        if (rows.length) return rows.map((x, xi) => ({ key: `fs-${xi}`, structure_id: x.structure_id as string, gsm: str(x.gsm), composition_id: x.composition_id ?? null }));
        return vid("fabric_structure_id") ? [{ key: "fs-0", structure_id: vid("fabric_structure_id") as string, gsm: v("gsm"), composition_id: null }] : [];
      })(),
      tech_pack: v("tech_pack"),
      customer_reference: v("customer_reference"),
      receipt_mode: v("receipt_mode"),
      receipt_date: v("receipt_date"),
      delivery_to: v("delivery_to"),
      agent_id: vid("agent_id"),
      delivery_mode: v("delivery_mode"),
      delivery_through: v("delivery_through"),
      accessories_reqd: !!st.accessories_reqd,
      billable: !!st.billable,
      ship_type_id: vid("ship_type_id"),
      ship_mode: v("ship_mode"),
      currency_code: vid("currency_code"),
      price: v("price"),
      exchange_rate: v("exchange_rate"),
      files: bySno(st.files).map((f) => ({
        key: key(),
        // Stored `tech_pack` shows in the component's `order_sheet` slot (types.ts).
        doc_kind: f.doc_kind === "sketch" ? "sketch" : f.doc_kind === "tech_pack" ? "order_sheet" : "",
        file_name: f.file_name,
        storage_path: f.storage_path,
        mime_type: f.mime_type ?? "",
        size_bytes: Number(f.size_bytes) || 0,
        style_ref_no: null,
        is_primary: !!f.is_primary,
        print_on_report: !!f.print_on_report,
      })),
      coordinates: bySno(st.coordinates).map((c) => ({ key: key(), coordinate_id: c.coordinate_id })),
      sizes,
      combos,
      // 0722. None saved → the one seeded row (AGENTS.md "Editable sub-tables
      // open with a row"), seeded HERE rather than by ChildGrid's `seedRow`,
      // whose onAdd would mark a just-opened entry dirty.
      processes: (() => {
        const rows = (processRows.get(st.id) ?? []).map((x) => ({
          key: key(),
          kind: isProcessKind(x.kind) ? x.kind : null,
          process_id: x.process_id,
          component_id: x.component_id,
          details: x.details ?? "",
        }));
        return rows.length ? rows : [{ key: key(), kind: null, process_id: null, component_id: null, details: "" }];
      })(),
      quantities,
    };
  });

  const header = {
    received_date: g("received_date"),
    enquiry_against: g("enquiry_against"),
    enquiry_action: g("enquiry_action"),
    customer_id: gid("customer_id"),
    country_id: gid("country_id"),
    season_id: gid("season_id"),
    season_year: g("season_year"),
    customer_reference: g("customer_reference"),
    agent_id: gid("agent_id"),
    receipt_mode: g("receipt_mode"),
    receipt_date: g("receipt_date"),
    delivery_to: g("delivery_to"),
    delivery_mode: g("delivery_mode"),
    multi_order: r.multi_order === true,
    // Sample Info's Merchandiser (§2): the header's, else — an entry saved while
    // it was per line — the first line's.
    merchandiser_id: gid("merchandiser_id") ?? styles.find((x) => !!x.merchandiser_id)?.merchandiser_id ?? null,
    sample_type: String(bySno(r.styles).find((x) => x.sample_type)?.sample_type ?? DEFAULT_SAMPLE_TYPE),
    // One Tech Pack status for the entry: the first line that states one.
    tech_pack: styles.find((x) => !!x.tech_pack)?.tech_pack ?? "",
  };

  /* THE SAVE STORES THE RESOLVED VALUE, so on the way back a line value equal
     to the header's is read as "inherits" again — otherwise the first save
     would freeze every line at that day's header and a later header change
     would silently stop reaching them (spec §2.3, Data Inheritance). */
  for (const st of styles) {
    for (const f of INHERITED) {
      if ((st[f] ?? "") !== "" && (st[f] ?? "") === headerValueFor(header, f)) {
        if (f === "agent_id") st.agent_id = null;
        else st[f] = "";
      }
    }
  }

  return { id: r.id, code: r.code, header, styles };
}
