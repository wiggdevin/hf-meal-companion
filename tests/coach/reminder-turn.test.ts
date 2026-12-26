import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MEDICAL_DEFLECTION } from "@/lib/coach/deflect";
import { REMINDERS_OFF } from "@/lib/server/coach-turn/reminder-gate";
import { basePorts, CHEESE_REF, emptyPorts, finalStep, makeDb, noClassify, noVerify, promptOf, replyOf, RESTRICTED, TEST_ID, type Row } from "@/tests/coach/_w4c3_turn_harness";
import { runTurn } from "@/tests/coach/fixtures/run-turn";

// The private key of the example in RFC 8291. Noon on a Friday in Denver.
const KEY = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", NOW = "2026-09-18T12:00:00-06:00";
const PHONE = { notification_devices: [{ user_id: "u1", endpoint: "https://example.test/1", show_words: false }] };
const chicken = { kind: "set_reminder", text: "Take the chicken out", time: "17:00", date: "2026-09-18" };
beforeEach(() => {
  vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); vi.stubEnv("VAPID_PRIVATE_KEY", KEY); vi.stubGlobal("fetch", vi.fn());
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function ask(text: string, steps: unknown[], { tables = PHONE as Record<string, Row[]>, req = {} as Row, classifyIntent = noClassify(), ports = emptyPorts() } = {}) {
  const model = vi.fn(); for (const step of steps) model.mockResolvedValueOnce(step);
  const { client } = makeDb(tables, { spend: true });
  const result = await runTurn(client, client, "u1", { threadId: null, messageId: TEST_ID, text, now: NOW, tz: "America/Denver", ...req } as never,
    { generate: model as never, ports: ports as never, classifyIntent, verifyReply: noVerify() });
  return { said: replyOf(result), actions: result.actions, deflected: result.deflected, model };
}
it("sets what they asked for and says when it comes, not what the model wrote", async () => {
  const { said, actions, model } = await ask("remind me to take the chicken out at 5", [finalStep("Sure! Reminder for the chicken at 6 pm.", { actions: [chicken] })]);
  expect(actions).toEqual([{ ...chicken, actionId: expect.any(String), flagged: [] }]);
  expect(said).toBe("I'll remind you today at 5:00 pm.");
  expect(promptOf(model)).toContain("set_reminder { date or weekdays");
  expect(promptOf(model)).toContain("FOR A REMINDER: it is 12:00 on Friday, 2026-09-18 for them now.");
});
it("knows the day of today when they look at another day", async () => {
  const { model } = await ask("remind me to stretch at 5", [finalStep("When?")], { req: { scope: { kind: "page", page: "today", date: "2026-09-21" } } });
  expect(promptOf(model)).toContain("it is 12:00 on Friday, 2026-09-18 for them now.");
  expect(promptOf((await ask("what's for lunch?", [finalStep("Rice.")])).model)).not.toContain("FOR A REMINDER");
});
it("reminds a person of a food that their rules leave out, because the words are their own", async () => {
  const cheese = { ...chicken, text: "Buy cheese for my mother" }, over = { suggestions: [{ name: "cheese", grams: null }], actions: [cheese] };
  const hit = { foodRefId: CHEESE_REF, name: "cheese", brand: null, kcalPer100g: 400, prefStatus: null, allergenTags: ["dairy"], category: null };
  const rules = { tables: { ...PHONE, ...RESTRICTED }, ports: basePorts({ searchFoods: async () => [hit] }) as never };
  const plain = await ask("remind me to buy cheese for my mother at 5", [finalStep("I'll remind you to buy cheese at 5 pm.", over)], rules);
  expect(plain).toMatchObject({ said: "I'll remind you today at 5:00 pm.", actions: [cheese] });
  const both = await ask("is cheese good? and remind me to buy cheese for my mother at 5", [finalStep("Cheese is a good choice. I'll remind you at 5 pm.", over)], rules);
  expect(both.actions, "the advice goes, the reminder stays").toMatchObject([cheese]);
  expect(both.said).not.toContain("good choice");
  expect(both.said).toMatch(/I'll remind you today at 5:00 pm\.$/);
});
it("keeps the rest of the answer", async () => {
  const { said } = await ask("how are you? remind me to take the chicken out at 5", [finalStep("I am well. I'll remind you at 5 p.m. to take it out.", { actions: [chicken] })]);
  expect(said).toBe("I am well. I'll remind you today at 5:00 pm.");
});
it("asks the model once to put it right, then sets none and says so", async () => {
  const wrong = finalStep("I'll remind you at 5.", { actions: [{ ...chicken, text: "Take the 500 g chicken out" }] });
  const again = await ask("remind me to take the chicken out at 5", [wrong, finalStep("I'll remind you at 5.", { actions: [chicken] })]);
  expect(again.actions).toHaveLength(1); expect(again.model).toHaveBeenCalledTimes(2);
  expect(promptOf(again.model, 1)).toContain("they did not say: 500, g.");
  const never = await ask("remind me to take the chicken out at 5", [wrong, wrong]);
  expect(never).toMatchObject({ actions: [], said: "I have not set a reminder yet. What should it say? I use your own words." });
});
it("says that no phone gets reminders", async () =>
  expect((await ask("remind me to take the chicken out at 5", [finalStep("Ok.", { actions: [chicken] })], { tables: {} })).said).toContain("reminders are off on every phone"));
it("sets a reminder about a medicine, and still sends a question about it to the doctor", async () => {
  const pills = { ...chicken, text: "Take my medication", time: "20:00" };
  const set = await ask("remind me to take my medication at 8 pm", [finalStep("I'll remind you to take your medication, 2 pills.", { actions: [pills] })]);
  expect(set).toMatchObject({ deflected: false, actions: [pills], said: "I'll remind you today at 8:00 pm." });
  const asked = await ask("remind me how much medication I should take", []);
  expect(asked).toMatchObject({ deflected: true, actions: [], said: MEDICAL_DEFLECTION }); expect(asked.model).not.toHaveBeenCalled();
});
it("logs nothing for a reminder to log", async () => {
  const classifyIntent = vi.fn().mockResolvedValue({ intent: "log_water", confidence: 1, args: { ml: 250 }, argumentConfidence: { ml: 1 } }) as never;
  const water = { ...chicken, text: "Log 250 ml water", time: "13:00" };
  const { actions } = await ask("remind me to log 250 ml water at 1", [finalStep("Ok.", { actions: [water] })], { classifyIntent });
  expect(actions).toMatchObject([water]);
});
it("changes nothing while this server has no key", async () => {
  vi.stubEnv("VAPID_PRIVATE_KEY", "");
  const off = await ask("remind me to take the chicken out at 5", [finalStep("I'll remind you at 5.", { actions: [chicken] })]);
  expect(off).toMatchObject({ actions: [], said: REMINDERS_OFF }); expect(promptOf(off.model)).not.toContain("set_reminder {");
  expect((await ask("remind me to take my medication at 8", [])).deflected).toBe(true);
});

const ID = "3f1b1a2c-0000-4000-8000-000000000777", row = { id: ID, user_id: "u1", body: "Buy cheese for my mother", at_time: "08:00:00", on_date: null, on_days: [1, 2, 3, 4, 5], time_zone: "America/Denver", next_at: "2026-09-21T14:00:00Z", last_at: null, last_result: "missed" };
const done = { ...row, id: ID.replace("777", "778"), body: "Call the gym", next_at: null, last_at: "2026-09-17T14:00:00Z", last_result: "sent" };
const THERE = { ...PHONE, reminders: [row, done, { ...row, id: ID.replace("777", "779"), user_id: "u2", body: "Somebody else" }] };
it("lists what is waiting, in their own words and without a model", async () => {
  const list = await ask("What reminders do I have?", [], { tables: { ...THERE, ...RESTRICTED } });
  expect(list.said).toBe("1 reminder is waiting:\n• Every weekday at 8:00 am: Buy cheese for my mother\nTell me which one to change or delete.");
  expect(list.model).not.toHaveBeenCalled();
  expect((await ask("my reminders", [], { tables: { reminders: [row] } })).said).toContain("Reminders are off on every phone");
  expect((await ask("my reminders", [])).said).toMatch(/^No reminder is waiting\./);
});
it("shows the model their reminders when they talk about them, and only then", async () => {
  const about = promptOf((await ask("when does my cheese reminder come?", [finalStep("On weekdays at 8.")], { tables: THERE })).model);
  expect(about).toContain(ID); expect(about).toContain("Every weekday at 8:00 am"); expect(about).toContain("Call the gym"); expect(about).not.toContain("Somebody else");
  expect(promptOf((await ask("what is for lunch?", [finalStep("Rice.")], { tables: THERE })).model)).not.toContain(ID);
});
it("changes one and deletes one, and says which", async () => {
  const at9 = { kind: "set_reminder", entryId: ID, text: row.body, time: "09:00", weekdays: [1, 2, 3, 4, 5] };
  const was = { id: ID, text: row.body, time: "08:00", date: null, days: [1, 2, 3, 4, 5], zone: "America/Denver" };
  const changed = await ask("move my cheese reminder to 9 am", [finalStep("Ok.", { actions: [at9] })], { tables: THERE });
  expect(changed).toMatchObject({ said: "Changed. I'll remind you every weekday at 9:00 am.", actions: [{ kind: "set_reminder", time: "09:00", was }] });
  const gone = await ask("delete my cheese reminder", [finalStep("Done. I deleted your cheese reminder.", { actions: [{ kind: "delete_reminder", ids: [ID] }] })], { tables: THERE });
  expect(gone).toMatchObject({ said: "I deleted your reminder: Every weekday at 8:00 am.", actions: [{ kind: "delete_reminder", reminders: [was] }] });
});
it("touches no reminder of another account", async () => {
  const theirs = finalStep("Gone.", { actions: [{ kind: "delete_reminder", ids: [ID.replace("777", "779")] }] });
  expect(await ask("delete my reminder", [theirs, theirs], { tables: THERE })).toMatchObject({ actions: [], said: "Gone. I could not find that reminder. Which one do you mean?" });
});
