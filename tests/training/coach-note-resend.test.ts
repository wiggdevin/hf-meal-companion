/** A note that is posted again under its own id: the same note is fine, a changed one is not called sent. Synthetic ids and words only. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { postNote } from "@/lib/server/coach-notes-store";
import type { NoteDraft } from "@/lib/training/coach-notes";

vi.mock("server-only", () => ({}));
const [COACH, ID, LINK] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const draft: NoteDraft = { id: ID, linkId: LINK, day: "2027-03-10", title: "Legs today", words: "Go easy on the knees.", items: [] };
/** The note as it is stored already; anything past reading it fails the case. */
const admin = (row: object) => ({ schema: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () =>
  ({ data: { coach_id: COACH, deleted_at: null, link_id: LINK, title: draft.title, words: draft.words, ...row }, error: null }) }) }) }) }) }) as unknown as SupabaseClient;

describe("posting a note that is there already", () => {
  it.each([[{}, {}], [{ words: null }, { words: null }], [{ link_id: null }, { linkId: null }]])("answers a plain repeat as sent (%j)", async (row, change) => {
    await expect(postNote(admin(row), COACH, { ...draft, ...change })).resolves.toBeUndefined();
  });
  it.each([{ words: "Go heavy." }, { words: null }, { title: "Arms today" }, { linkId: null }])("refuses a changed one (%j)", async (change) => {
    await expect(postNote(admin({}), COACH, { ...draft, ...change })).rejects.toMatchObject({ status: 409, code: "already_sent" });
  });
  it("tells another coach who sends that id nothing about its words", async () => {
    await expect(postNote(admin({}), LINK, { ...draft, words: "Go heavy." })).rejects.toMatchObject({ status: 409, code: "note_conflict" });
  });
});
