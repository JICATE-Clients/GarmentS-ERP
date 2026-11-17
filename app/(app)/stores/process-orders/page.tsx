import { redirect } from "next/navigation";

/**
 * Stores ▸ Processing ▸ Process Orders MOVED to Process ▸ Processing ▸ Processing Delivery (user
 * 2026-11-17, decision S2 — one place to raise dyeing / finishing work). This list redirects; an order's
 * own page (`./[orderId]`) still answers, and the deliveries open it.
 */
export default function ProcessOrdersPage() {
  redirect("/process/processing-delivery");
}
