/**
 * ONE ID PER MESSAGE, KEPT THROUGH EVERY RETRY (user 2026-12-03, artifact "Pulse —
 * why every message has its own ID": "apply this to the app").
 *
 * The database stores one message per (author, client_id), so a retry is safe only
 * if it carries the id of the first try. The chat box has the outbox for that;
 * Forward and Share minted a new id on every press, so a send whose answer was lost
 * was posted again. They ask here instead: the same message to the same chat gets
 * the same id until that send is confirmed. After that it is a new message.
 */
const open = new Map<string, string>();

export function sendKey(what: string): string {
  const id = open.get(what) ?? crypto.randomUUID();
  open.set(what, id);
  return id;
}

export function sendConfirmed(what: string) {
  open.delete(what);
}
