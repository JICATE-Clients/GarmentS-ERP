/**
 * check:list-patch — the vectors for lib/comms/list-patch.ts (2026-11-30).
 *
 * The chat list is patched in the browser from the Realtime row instead of
 * re-read, so these rules must match `comm_my_conversations` (0764) and
 * `comm_parse_mentions` (0750) exactly, and must answer null — "re-read" —
 * wherever they cannot. Run: npx --yes tsx scripts/check-list-patch.mts
 */
import { knownNames, mentionsUser, patchChatList, patchChatRead } from "../lib/comms/list-patch";
import type { ConversationSummary } from "../lib/comms/types";

const ME = "11111111-1111-4111-8111-111111111111";
const RAVI = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const chat = (id: string, at: string, extra: Partial<ConversationSummary> = {}): ConversationSummary => ({
  id, kind: "group", name: "G", topic: null, visibility: "private", department_id: null, department_name: null,
  is_archived: false, last_message_at: at, created_at: "2026-11-01T00:00:00Z", my_role: "member", muted: false,
  last_read_at: null, unread_count: 0, mention_count: 0, other_user_id: null, member_count: 3, title: "G",
  favorite: false, archived: false, last_body: "old", last_author_id: RAVI, last_author_name: "Ravi",
  last_deleted: false, last_has_file: false, ...extra,
});
const LIST = [chat(A, "2026-11-30T09:00:00Z"), chat(B, "2026-11-30T08:00:00Z")];
const NAMES = new Map([...knownNames(LIST), [ME, "Roja"]]);
const msg = (o: Record<string, unknown>) => ({ id: "m1", conversation_id: B, author_id: RAVI, parent_id: null, kind: "message", body: "hello", created_at: "2026-11-30T10:00:00Z", deleted_at: null, ...o });

let bad = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "ok  " : "FAIL"}  ${name}`); if (!cond) bad++; };

let r = patchChatList(LIST, msg({}), ME, NAMES, null);
ok("someone else's message: +1 unread, moves to the top, preview + author", !!r && r[0].id === B && r[0].unread_count === 1 && r[0].last_body === "hello" && r[0].last_author_name === "Ravi" && r[1].id === A);
r = patchChatList(LIST, msg({ author_id: ME }), ME, NAMES, null);
ok("my own message: no unread, author 'You', still moves up", !!r && r[0].id === B && r[0].unread_count === 0 && r[0].last_author_name === "You");
r = patchChatList(LIST, msg({}), ME, NAMES, B);
ok("the chat on screen: no unread (it marks itself read)", !!r && r[0].unread_count === 0 && r[0].id === B);
r = patchChatList(LIST, msg({ body: `hi <@${ME}>` }), ME, NAMES, null);
ok("a mention of me: +1 mention, preview names me", !!r && r[0].mention_count === 1 && r[0].last_body === "hi @Roja");
r = patchChatList(LIST, msg({ parent_id: "p1" }), ME, NAMES, null);
ok("a thread reply without a mention changes nothing (same array)", r === LIST);
r = patchChatList(LIST, msg({ parent_id: "p1", body: `<@${ME}> look` }), ME, NAMES, null);
ok("a thread reply mentioning me: +1 mention, no move, no unread", !!r && r[1].id === B && r[1].mention_count === 1 && r[1].unread_count === 0 && r[1].last_body === "old");
ok("a chat not in the list: re-read", patchChatList(LIST, msg({ conversation_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }), ME, NAMES, null) === null);
ok("a system note: re-read", patchChatList(LIST, msg({ kind: "system" }), ME, NAMES, null) === null);
ok("a file-only message (no text): re-read", patchChatList(LIST, msg({ body: "" }), ME, NAMES, null) === null);
ok("an author the list has no name for: re-read", patchChatList(LIST, msg({ author_id: STRANGER }), ME, NAMES, null) === null);
ok("a preview naming someone unknown: re-read", patchChatList(LIST, msg({ body: `cc <@${STRANGER}>` }), ME, NAMES, null) === null);
ok("my own mention of myself does not count", !mentionsUser(msg({ author_id: ME, body: `<@${ME}>` }), ME));

const unread = [chat(A, "2026-11-30T09:00:00Z", { unread_count: 4 })];
r = patchChatRead(unread, A, "2026-11-30T09:00:05Z");
ok("read past the newest message: unread 0", !!r && r[0].unread_count === 0);
ok("read short of the newest message (Mark as unread): re-read", patchChatRead(unread, A, "2026-11-30T08:00:00Z") === null);
ok("read on a chat with mentions: re-read", patchChatRead([chat(A, "2026-11-30T09:00:00Z", { unread_count: 2, mention_count: 1 })], A, "2026-11-30T09:00:05Z") === null);

console.log(bad ? `\ncheck:list-patch — ${bad} failure(s)` : "\ncheck:list-patch — all vectors hold");
process.exit(bad ? 1 : 0);
