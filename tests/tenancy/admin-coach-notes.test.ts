import "./local-only";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { adminClient, HAS_BRANCH, userClient } from "../helpers/supabase";
import { pointRequestClientAtBranch, sessionCookieFor } from "../log/fixtures";
import { GET, POST } from "@/app/api/training/coach/route";
import { deleteAccount } from "@/lib/server/account-delete";
import { COACH_NOTES_BUCKET, coachFeed, isMissingObject, noteObject, postNote, sweepCoachNotes } from "@/lib/server/coach-notes-store";
import { coachFeedSchema, NOTE_MIME } from "@/lib/training/coach-notes";
import { authReq } from "./_admin-helpers";

vi.mock("server-only", () => ({}));
const PATH = "/api/training/coach";
const DAY = 86_400_000;
const voice = readFileSync("tests/fixtures/coach-note.m4a");
const created: string[] = [];
const ok = <T>({ data, error }: { data: T; error: unknown }) => { if (error) throw error; return data; };
const db = () => adminClient();
const social = (table: string) => db().schema("social").from(table);

async function person(adult = true) {
  const [email, password] = [randomUUID() + "@example.test", randomUUID()];
  const { data: { user }, error } = await db().auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !user) throw error ?? new Error("Could not create fixture");
  created.push(user.id); const client = await userClient({ id: user.id, email, password });
  if (adult) ok(await client.from("social_accounts").insert({ user_id: user.id, public_profile_id: randomUUID(), adult_verified: true,
    adult_birth_date: "1990-01-01", tribe: "sweet", social_opted_in: true }));
  return { id: user.id, client, cookie: await sessionCookieFor(client) };
}
type Person = Awaited<ReturnType<typeof person>>;
const post = (a: Person, body: unknown) => POST(authReq(a, PATH, { method: "POST", body }));
const good = async (res: Response) => {
  const data = await res.json(); expect(res.status, JSON.stringify(data)).toBe(200);
  expect(res.headers.get("Cache-Control")).toBe("no-store"); return data;
};
const feed = async (a: Person) => coachFeedSchema.parse(await good(await GET(authReq(a, PATH))));
const invite = async (coach: Person, clientLabel = "Sam") =>
  await good(await post(coach, { action: "invite", coachName: "Coach Ray", clientLabel })) as { id: string; token: string };
const pair = async (coach: Person, client: Person, label?: string) => {
  const link = await invite(coach, label); await good(await post(client, { action: "accept", token: link.token })); return link;
};
const draft = (id: string, linkId: string | null, more: object = {}) => ({ action: "post", id, linkId, day: new Date().toISOString().slice(0, 10),
  title: "Legs today", words: null, items: [{ name: "Squat", at: 1, cue: "Knees over toes" }, { name: "Row", at: 99, cue: null }], ...more });
const sign = async (coach: Person, id: string) => (await good(await post(coach, { action: "sign", id, bytes: voice.byteLength }))).uploadUrl as string;
const upload = async (coach: Person, id: string, bytes: Uint8Array = voice) => {
  const uploadUrl = await sign(coach, id);
  const put = await fetch(uploadUrl, { method: "PUT", body: new Blob([new Uint8Array(bytes)], { type: NOTE_MIME }), headers: { "content-type": NOTE_MIME } });
  expect(put.status, await put.text()).toBe(200);
};
const send = async (coach: Person, linkId: string | null, more?: object) => {
  const id = randomUUID(); await upload(coach, id); await good(await post(coach, draft(id, linkId, more))); return id;
};
const stored = async (coach: Person) => ok(await db().storage.from(COACH_NOTES_BUCKET).list(coach.id))!.map((f) => f.name);

describe.skipIf(!HAS_BRANCH)("coach voice notes, with real accounts and storage", () => {
  let coach: Person, client: Person, stranger: Person;
  beforeAll(async () => { pointRequestClientAtBranch(); [coach, client, stranger] = await Promise.all([person(), person(), person()]); });
  afterAll(async () => { for (const id of created) await db().auth.admin.deleteUser(id); });

  it("an invite links exactly one person, never its own coach, and does not leak once used", async () => {
    const { token } = await invite(coach);
    expect(ok(await social("coach_links").select("token_hash").eq("coach_id", coach.id).single())!.token_hash).not.toContain(token);
    expect((await post(coach, { action: "accept", token })).status).toBe(409);
    expect(await good(await post(client, { action: "look", token }))).toEqual({ coachName: "Coach Ray", accepted: false });
    const both = await Promise.all([post(client, { action: "accept", token }), post(stranger, { action: "accept", token })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 404]);
    const winner = both[0].status === 200 ? client : stranger; const loser = winner === client ? stranger : client;
    await good(await post(winner, { action: "accept", token })); expect((await post(loser, { action: "look", token })).status).toBe(404);
    expect((await feed(loser)).coaches).toEqual([]); const { coaches: [link] } = await feed(winner);
    await good(await post(loser, { action: "end", id: link.id })); expect((await feed(winner)).coaches).toHaveLength(1);
    await good(await post(winner, { action: "end", id: link.id })); expect((await feed(coach)).clients).toEqual([]);
  });
  it("an expired invite, a second link to the same coach and an unverified adult are refused", async () => {
    const late = await invite(coach); ok(await social("coach_links").update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq("id", late.id).select());
    expect((await post(client, { action: "accept", token: late.token })).status).toBe(404); await good(await post(coach, { action: "end", id: late.id }));
    const link = await pair(coach, client); const again = await invite(coach);
    expect((await post(client, { action: "accept", token: again.token })).status).toBe(409);
    for (const id of [link.id, again.id]) await good(await post(coach, { action: "end", id }));
    const young = await person(false); expect(await feed(young)).toEqual({ clients: [], coaches: [], notes: [] });
    expect((await post(young, { action: "invite", coachName: "A", clientLabel: "B" })).status).toBe(403);
  });
  it("a note reaches its client only, plays, counts who listened, and stops when the link ends", async () => {
    const [a, b] = [await pair(coach, client), await pair(coach, stranger, "Kim")];
    const id = await send(coach, a.id); await good(await post(coach, draft(id, a.id)));
    const [got] = (await feed(client)).notes;
    expect(got).toMatchObject({ id, mine: false, from: "Coach Ray", to: null, title: "Legs today", heard: 0,
      items: [{ name: "Squat", at: 1, cue: "Knees over toes" }, { name: "Row", at: null, cue: null }] });
    expect(got.seconds).toBe(4); // 3.07 s, read from the recording itself.
    expect((await feed(stranger)).notes).toEqual([]);
    for (const action of ["audio", "heard"]) expect((await post(stranger, { action, id })).status).toBe(404);
    expect((await post(stranger, draft(id, null))).status).toBe(409); await good(await post(stranger, { action: "delete", id }));
    const { audioUrl } = await good(await post(client, { action: "audio", id }));
    expect(Buffer.from(await (await fetch(audioUrl)).arrayBuffer()).equals(voice)).toBe(true);
    expect((await feed(coach)).notes[0]).toMatchObject({ mine: true, to: "Sam", listeners: 1, heard: 0 });
    for (let i = 0; i < 2; i++) await good(await post(client, { action: "heard", id })); await good(await post(coach, { action: "heard", id }));
    expect((await feed(coach)).notes[0].heard).toBe(1); expect((await feed(client)).notes[0].heard).toBe(1);
    const all = await send(coach, null); expect((await feed(stranger)).notes.map((n) => n.id)).toEqual([all]);
    expect((await feed(coach)).notes.find((n) => n.id === all)).toMatchObject({ to: null, listeners: 2 });
    await good(await post(client, { action: "end", id: a.id })); expect(await feed(client)).toEqual({ clients: [], coaches: [], notes: [] });
    expect((await post(client, { action: "audio", id })).status).toBe(404);
    // Linked again: earlier notes, also those to everyone, stay in the past.
    const back = await pair(coach, client); expect((await feed(client)).notes).toEqual([]);
    await good(await post(coach, { action: "delete", id: all })); expect((await feed(stranger)).notes).toEqual([]);
    expect(await stored(coach)).toEqual([`${id}.m4a`]); expect((await post(coach, draft(all, null))).status).toBe(404);
    for (const l of [back, b]) await good(await post(coach, { action: "end", id: l.id }));
  });
  it("a private canary in a note is seen by its client alone, and by nobody once the link ends", async () => {
    const canary = `canary-${randomUUID()}`; const [a, b] = [await pair(coach, client), await pair(coach, stranger, `Kim ${canary}`)];
    const id = await send(coach, a.id, { title: canary, words: canary, items: [{ name: canary, at: 1, cue: canary }] });
    const seen = async (who: Person) => JSON.stringify(await feed(who)).includes(canary);
    expect([await seen(client), await seen(stranger)]).toEqual([true, false]); // The coach's own label for a client stays with the coach.
    for (const action of ["audio", "heard", "delete"]) expect(await (await post(stranger, { action, id })).text()).not.toContain(canary);
    for (const l of [a, b]) await good(await post(coach, { action: "end", id: l.id }));
    expect([await seen(client), await seen(stranger)]).toEqual([false, false]); await good(await post(coach, { action: "delete", id }));
  });
  it("takes no note without a listener, a real recording, or a day near today", async () => {
    expect((await post(coach, { action: "sign", id: randomUUID(), bytes: 9 })).status).toBe(409);
    const link = await pair(coach, client); const id = randomUUID();
    expect((await post(coach, draft(id, link.id))).status).toBe(409);
    await upload(coach, id, Buffer.from("not a recording")); expect((await post(coach, draft(id, link.id))).status).toBe(415);
    await upload(coach, id); expect((await post(coach, draft(id, link.id, { day: "2026-01-01" }))).status).toBe(400);
    expect((await post(coach, draft(id, randomUUID()))).status).toBe(409); await good(await post(coach, draft(id, link.id)));
    expect(await good(await post(coach, { action: "sign", id, bytes: 9 }))).toEqual({ uploadUrl: null });
  });
  it("the upload link can't change a recording once it is posted", async () => {
    const [link] = (await feed(coach)).clients; const id = randomUUID(); const url = await sign(coach, id);
    const put = (bytes: Uint8Array) => fetch(url, { method: "PUT", body: new Blob([new Uint8Array(bytes)], { type: NOTE_MIME }), headers: { "content-type": NOTE_MIME } });
    expect((await put(voice)).status).toBe(200); await good(await post(coach, draft(id, link.id))); await put(Buffer.from("something else"));
    const { audioUrl } = await good(await post(client, { action: "audio", id }));
    expect(Buffer.from(await (await fetch(audioUrl)).arrayBuffer()).equals(voice)).toBe(true); await good(await post(coach, { action: "delete", id }));
    expect((await stored(coach)).filter((f) => f.startsWith(id))).toEqual([]);
  });
  it("the same note posted twice at once is one note", async () => {
    const [link] = (await feed(coach)).clients; const id = randomUUID(); await upload(coach, id);
    const both = await Promise.all([post(coach, draft(id, link.id)), post(coach, draft(id, link.id))]);
    expect(both.every((r) => r.status === 200 || r.status === 409)).toBe(true); expect(both.some((r) => r.status === 200)).toBe(true);
    expect((await feed(client)).notes.filter((n) => n.id === id)).toHaveLength(1); await good(await post(coach, { action: "delete", id }));
  });
  it("limits hold when everything arrives at once, and a link that just ended takes no note", async () => {
    const [busy, ben] = await Promise.all([person(), person()]); const link = await pair(busy, ben);
    const invites = await Promise.all(Array.from({ length: 34 }, (_, i) => post(busy, { action: "invite", coachName: "B", clientLabel: `P${i}` })));
    expect(invites.filter((r) => r.status === 200)).toHaveLength(29); expect((await feed(busy)).clients).toHaveLength(30);
    const ids = Array.from({ length: 12 }, () => randomUUID()); await Promise.all(ids.map((id) => upload(busy, id)));
    const posts = await Promise.all(ids.map((id) => post(busy, draft(id, link.id)))); expect(posts.map((r) => r.status).sort()).toEqual([...Array<number>(10).fill(200), 429, 429]);
    const at = new Date().toISOString(); await good(await post(ben, { action: "end", id: link.id }));
    const late = await db().schema("social").rpc("post_coach_note", { p_id: randomUUID(), p_coach: busy.id, p_link: link.id, p_day: at.slice(0, 10), p_title: "x",
      p_seconds: 3, p_words: null, p_items: [], p_now: at, p_max: 99 }); expect([late.error, late.data]).toEqual([null, "no_listener"]);
  });
  it("someone whose adult check no longer stands hears nothing, and can still end it", async () => {
    const [ray, kim] = await Promise.all([person(), person()]); const link = await pair(ray, kim); const id = await send(ray, link.id);
    expect((await feed(kim)).notes).toHaveLength(1); ok(await db().from("social_accounts").delete().eq("user_id", kim.id).select());
    expect(await feed(kim)).toEqual({ clients: [], coaches: [{ id: link.id, name: "Coach Ray" }], notes: [] });
    for (const body of [{ action: "audio", id }, { action: "heard", id }, { action: "look", token: link.token }]) expect((await post(kim, body)).status).toBe(403);
    const [own] = (await feed(ray)).notes; expect(own).toMatchObject({ items: [{ name: "Squat" }, { name: "Row" }], listeners: 1 });
    ok(await db().from("social_accounts").delete().eq("user_id", ray.id).select()); // A coach may still find and delete their own, and no more.
    expect((await feed(ray)).notes).toEqual([{ ...own, words: null, items: [], listeners: 0, heard: 0, playable: false }]);
    await good(await post(kim, { action: "end", id: link.id })); expect((await feed(ray)).clients).toEqual([]);
  });
  it("a link that ends while the feed is being read gives nothing away", async () => {
    const [ray, kim] = await Promise.all([person(), person()]); const link = await pair(ray, kim); await send(ray, link.id);
    const got = await coachFeed(db(), kim.id, async () => { await good(await post(ray, { action: "end", id: link.id })); return true; });
    expect(got).toEqual({ clients: [], coaches: [], notes: [] });
  });
  it("storage names a missing file as missing, so any other failure is only tried again", async () => {
    const bucket = db().storage.from(COACH_NOTES_BUCKET); const none = noteObject(coach.id, randomUUID());
    expect([isMissingObject((await bucket.info(none)).error), isMissingObject((await bucket.download(none)).error)]).toEqual([true, true]);
    for (const e of [null, new Error("fetch failed"), { status: 500 }, { status: 429, statusCode: "429" }]) expect(isMissingObject(e)).toBe(false);
  });
  it("a recording from an earlier try is used again the same day only", async () => {
    const [link] = (await feed(coach)).clients; const id = randomUUID(); await upload(coach, id); const bucket = db().storage.from(COACH_NOTES_BUCKET);
    ok(await bucket.upload(noteObject(coach.id, id), voice, { contentType: NOTE_MIME }));
    const { action: _, ...body } = draft(id, link.id); const later = Date.now() + 13 * 3_600_000;
    await expect(postNote(db(), coach.id, { ...body, day: new Date(later).toISOString().slice(0, 10) }, later)).rejects.toMatchObject({ code: "note_conflict" });
    await good(await post(coach, draft(id, link.id))); await good(await post(coach, { action: "delete", id }));
  });
  it("nobody reads or writes the tables or the recordings directly", async () => {
    const [name] = await stored(coach);
    for (const a of [coach, client]) {
      for (const t of ["coach_links", "coach_notes", "coach_note_plays"]) {
        const { data, error } = await a.client.schema("social").from(t).select("*"); expect(error !== null || data?.length === 0, t).toBe(true);
      }
      expect((await a.client.storage.from(COACH_NOTES_BUCKET).download(`${coach.id}/${name}`)).error).not.toBeNull();
      expect((await a.client.storage.from(COACH_NOTES_BUCKET).upload(`${a.id}/${randomUUID()}.m4a`, voice, { contentType: NOTE_MIME })).error).not.toBeNull();
    }
  });
  it("the sweep keeps what can be heard and removes old notes, deleted ones and recordings never posted", async () => {
    const bucket = db().storage.from(COACH_NOTES_BUCKET); const [link] = (await feed(coach)).clients;
    const [keep, old, deleted, orphan] = [await send(coach, link.id), await send(coach, link.id), await send(coach, link.id), randomUUID()];
    await upload(coach, orphan); ok(await social("coach_notes").update({ created_at: new Date(Date.now() - 16 * DAY).toISOString() }).eq("id", old).select());
    ok(await social("coach_notes").update({ deleted_at: new Date(Date.now() - 2 * DAY).toISOString() }).eq("id", deleted).select());
    expect(await sweepCoachNotes(db(), Date.now() + 30_000)).toMatchObject({ complete: true });
    expect(await stored(coach)).toEqual(expect.arrayContaining([`${keep}.m4a`, `${orphan}.up.m4a`])); // Uploaded today: may still be posted.
    expect(await stored(coach)).not.toEqual(expect.arrayContaining([`${old}.m4a`])); expect(await stored(coach)).not.toContain(`${deleted}.m4a`);
    await sweepCoachNotes(db(), Date.now() + 30_000, Date.now() + 2 * DAY);
    expect(await stored(coach)).toContain(`${keep}.m4a`); expect(await stored(coach)).not.toContain(`${orphan}.up.m4a`);
    expect((await bucket.download(noteObject(coach.id, keep))).error).toBeNull();
  });
  it("deleting the coach's account removes the recordings and the client's access", async () => {
    expect((await stored(coach)).length).toBeGreaterThan(0); await deleteAccount(db(), coach.id);
    expect(await stored(coach)).toEqual([]); expect(await feed(client)).toEqual({ clients: [], coaches: [], notes: [] });
  });
});
