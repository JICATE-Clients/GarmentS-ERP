/**
 * WHICH CONSIGNEE A NEW DESTINATION LINE STARTS ON (client 2026-12-01:
 * "Default Consignee automatically fetches from the Customer Master / previous
 * buyer records in the Quantities tab").
 *
 * Pure and client-safe: the screen calls it with what it already holds, so the
 * answer is synchronous at row-creation time and the cell is born filled.
 *
 * The answer is only a DEFAULT. The cell stays an ordinary picker, and a line
 * whose only content is this default still counts as blank (`consigneeTyped`
 * in the screen), so the blank end row is never saved as a phantom line.
 *
 * @param linked      the consignees linked to this customer on the Consignee
 *                    master, ACTIVE ones only (already filtered by the caller)
 * @param lastOrderId the consignee on this customer's most recent order, or
 *                    null when they have none / it could not be read yet
 * @returns the consignee id to pre-fill, or null to leave the cell blank
 */
export function defaultConsigneeFor(
  linked: readonly { id: string }[],
  lastOrderId: string | null,
): string | null {
  /* 1. The buyer's last order — but only while that consignee is still linked
        to them and active; a party since unlinked or retired is not offered.
     2. Otherwise the customer's ONE linked consignee, when there is exactly one.
     3. Otherwise blank: with several and no history, a guess would be a wrong
        answer the operator has to notice, so they choose. */
  if (lastOrderId && linked.some((c) => c.id === lastOrderId)) return lastOrderId;
  if (linked.length === 1) return linked[0].id;
  return null;
}
