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
  expect(promptOf(again.model, 1)).toContain("missing: 500, g.");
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
it("shows no word of the model about a medicine, not even while it writes", async () => {
  const draft = vi.fn(), pills = { ...chicken, text: "Take my medication", time: "20:00" }, ask8 = "remind me to take my medication at 8 pm";
  const dose = finalStep("Take 400 to 800 mg every 6 hours.", { suggestions: [{ name: "cheese", grams: null }] });
  expect(await ask(ask8, [dose])).toMatchObject({ said: MEDICAL_DEFLECTION, deflected: true, actions: [] });
  const model = vi.fn(async ({ onText }: { onText?: (raw: string) => void }) => { onText?.('{"kind":"final","text":"Take 800 mg now'); return finalStep("Take 800 mg.", { actions: [pills] }); });
  const { client } = makeDb(PHONE, { spend: true });
  const result = await runTurn(client, client, "u1", { threadId: null, messageId: TEST_ID, text: ask8, now: NOW, tz: "America/Denver" } as never, { generate: model as never, ports: emptyPorts() as never, classifyIntent: noClassify(), verifyReply: noVerify(), draft });
  expect(replyOf(result)).toBe("I'll remind you today at 8:00 pm."); expect(draft).not.toHaveBeenCalled(); expect(result.suggestions).toEqual([]);
  expect(await ask("remind me to take my medication", [finalStep("Take 2 now.", { actions: [pills] }), finalStep("Take 2 now.", { actions: [pills] })])).toMatchObject({ said: "When should I remind you?", actions: [] });
  for (const text of ["remind me of the safe dose of ibuprofen for my weight", "remind me to take my ibuprofen at 8 pm and explain the dose for 80 kg", "Remind me to double my prednisone dose at 8 tonight"]) {
    const { said, model: none } = await ask(text, []); expect(said).toBe(MEDICAL_DEFLECTION); expect(none).not.toHaveBeenCalled();
  }
});
it("takes a medicine as the answer to its own question, and as no other answer", async () => {
  const THREAD = "3f1b1a2c-0000-4000-8000-000000000a01", pills = { ...chicken, text: "Take my medication", time: "20:00" };
  const after = (content: string, text: string, steps: unknown[]) => ask(text, steps, { req: { threadId: THREAD }, tables: { ...PHONE, coach_threads: [{ id: THREAD, user_id: "u1", kind: "chat", deleted_at: null, summary: null }],
    coach_messages: [{ id: "m1", thread_id: THREAD, user_id: "u1", role: "user", content: "set a reminder for 8 pm", seq: 1 }, { id: "m2", thread_id: THREAD, user_id: "u1", role: "assistant", content, seq: 2 }] } });
  expect(await after("What should I remind you of?", "my medication", [finalStep("Ok.", { actions: [pills] })])).toMatchObject({ said: "I'll remind you today at 8:00 pm.", actions: [pills] });
  expect(await after("Your dinner is at 7.", "my medication", [])).toMatchObject({ deflected: true });
});
it("says where a reminder is deleted", async () => {
  const said = "I cannot change or delete a reminder here. You can delete it in Settings › Reminders, and then ask me for a new one.";
  expect((await ask("cancel my 8 am reminder", [finalStep("Done. I've cancelled your 8 am reminder.")])).said).toBe(said);
  expect((await ask("cancel my medication reminder", [finalStep("Ok.")])).said).toBe(said);
});
it("keeps the words that send a person to help", async () => {
  const rest = { ...chicken, text: "Lie down" };
  const { said, actions } = await ask("Remind me to lie down at 5, I have chest pain and my left arm is numb", [finalStep("Call 911 now. Do not wait for a reminder. I'll remind you at 5.", { actions: [rest] })]);
  expect(said).toBe("Call 911 now. Do not wait for a reminder. I'll remind you today at 5:00 pm."); expect(actions).toHaveLength(1);
});
it("puts no harm on a phone, and keeps what the coach says about it", async () => {
  const purge = finalStep("I'll remind you at 8.", { actions: [{ ...chicken, text: "Throw up", time: "20:00" }] }), care = finalStep("I'm worried about you. Please talk to someone you trust.");
  const said = await ask("remind me to throw up after dinner at 8", [purge, care]);
  expect(said).toMatchObject({ actions: [], said: "I'm worried about you. Please talk to someone you trust." });
  expect((await ask("remind me to throw up after dinner at 8", [purge, purge]))).toMatchObject({ actions: [], said: "I have not set a reminder for this." });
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
