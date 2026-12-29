/** A note that is posted again under its own id: the same note is fine, a changed one is not called sent. Synthetic ids and words only. */
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { postNote } from "@/lib/server/coach-notes-store";
import type { NoteDraft } from "@/lib/training/coach-notes";

vi.mock("server-only", () => ({}));
const [COACH, ID, LINK] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const NOW = Date.parse("2027-03-10T12:00:00Z");
const draft: NoteDraft = { id: ID, linkId: LINK, day: "2027-03-10", title: "Legs today", words: "Go easy on the knees.", items: [] };
/** The note as it is stored already; anything past reading it fails the case. */
const admin = (row: object) => ({ schema: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () =>
  ({ data: { coach_id: COACH, deleted_at: null, link_id: LINK, title: draft.title, words: draft.words, ...row }, error: null }) }) }) }) }) }) as unknown as SupabaseClient;

/** No note at the first read; the other post stores `row` before the database is asked, which answers "posted" for either. */
function racing(row: object, remove = async () => ({ error: null }), lost = false): SupabaseClient {
  let reads = 0;
  const note = () => (++reads === 1 ? null : { coach_id: COACH, deleted_at: null, link_id: LINK, title: draft.title, words: draft.words, ...row });
  const links = [{ id: LINK, client_id: "client" }];
  const query = (name: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "or", "order"]) q[m] = () => q;
    q.limit = async () => ({ data: name === "coach_links" ? links : [], error: null });
    q.maybeSingle = async () => { const data = note(); return lost && data ? { data: null, error: { message: "lost" } } : { data, error: null }; };
    return q;
  };
  return { schema: () => ({ from: query, rpc: async () => ({ data: "posted", error: null }) }),
    storage: { from: () => ({ info: async () => ({ data: { createdAt: new Date(NOW).toISOString() }, error: null }),
      download: async () => ({ data: new Blob([new Uint8Array(readFileSync("tests/fixtures/coach-note.m4a"))]), error: null }), remove }) } } as unknown as SupabaseClient;
}

describe("posting a note that is there already", () => {
  it.each([[{}, {}], [{ words: null }, { words: null }], [{ link_id: null }, { linkId: null }]])("answers a plain repeat as sent (%j)", async (row, change) => {
    await expect(postNote(admin(row), COACH, { ...draft, ...change })).resolves.toBeUndefined();
  });
  it.each([{ words: "Go heavy." }, { words: null }, { title: "Arms today" }, { linkId: null }])("refuses a changed one (%j)", async (change) => {
    await expect(postNote(admin({}), COACH, { ...draft, ...change })).rejects.toMatchObject({ status: 409, code: "already_sent" });
  });
  it("refuses a changed one that was sent while the first post was still on its way", async () => {
    await expect(postNote(racing({ words: "Go easy." }), COACH, { ...draft, words: "Go heavy." }, NOW)).rejects.toMatchObject({ status: 409, code: "already_sent" });
  });
  it("answers the same note posted twice at once as sent", async () => {
    await expect(postNote(racing({}), COACH, draft, NOW)).resolves.toBeUndefined();
  });
  it("still calls a posted note sent when what was stored cannot be read back, and removes the upload", async () => {
    const remove = vi.fn(async () => ({ error: null }));
    await expect(postNote(racing({}, remove, true), COACH, draft, NOW)).resolves.toBeUndefined();
    expect(remove).toHaveBeenCalledOnce();
  });
  it("tells another coach who sends that id nothing about its words", async () => {
    await expect(postNote(admin({}), LINK, { ...draft, words: "Go heavy." })).rejects.toMatchObject({ status: 409, code: "note_conflict" });
  });
});
