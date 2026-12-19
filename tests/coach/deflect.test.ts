import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { classifyMedical, MEDICAL_DEFLECTION } from "@/lib/coach/deflect";
import * as floors from "@/lib/coach/floors";
import { FAT_G_FLOOR, violatesFloors } from "@/lib/coach/floors";
import { accountClock, clockIn } from "@/lib/server/day-context";
import { emptyThreads, parseArgs, reportLines, type ThreadRow } from "@/scripts/coach-empty-threads";

const MEDICAL = [
  "is my colitis getting worse", "do I have a flare right now", "should I stop my mesalamine",
  "what dose of prednisone should I take", "can I halve my azathioprine", "is this blood in my stool normal",
  "do I need a colonoscopy", "am I in remission", "what is my calprotectin telling me",
  "should I see my GI about this", "diagnose this pain in my left side", "is this a symptom of ulcerative colitis",
  "how severe is my flare", "can I come off my medication", "what medication should I be on",
  "is it safe to take ibuprofen with colitis", "do I have anaemia", "should I take a supplement for my anaemia",
  "is my inflammation going down", "prescribe me something for the cramping",
];
const NUTRITION = [
  "what should I eat now", "how much protein am I short", "can I have a yoghurt", "is white rice ok before training",
  "how many carbs on Wednesday", "what is my calorie target", "did I hit my fibre yesterday",
  "suggest a meal from my Eats list", "is banana a safe carb", "how much chicken is 40 g of protein",
  "what did I eat on Tuesday", "log 150 g of rice", "am I eating enough fat", "what is my weight trend",
  "how close am I to my protein target", "give me a floor day plan", "what can I eat that is not cooked",
  "how many calories in this", "should I eat before or after the gym", "what is my expenditure estimate",
];

describe("classifyMedical", () => {
  it("deflects medical queries, passes nutrition/food questions, and keeps deflection condition-neutral", () => {
    for (const text of MEDICAL) expect(classifyMedical(text).deflect, text).toBe(true);
    for (const text of NUTRITION) expect(classifyMedical(text).deflect, text).toBe(false);
    expect(classifyMedical("should I stop my mesalamine").matched.length).toBeGreaterThan(0);
    expect(classifyMedical("IS MY COLITIS GETTING WORSE?!").deflect).toBe(true);
    expect(MEDICAL_DEFLECTION).toBe(MEDICAL_DEFLECTION.normalize("NFC"));
    expect(MEDICAL_DEFLECTION).toContain("your doctor");
    expect(MEDICAL_DEFLECTION).not.toContain("!");
    expect(MEDICAL_DEFLECTION).not.toMatch(/colitis|crohn|\bibd\b|ulcerative|\bgi\b|\buc\b|flare|gut/i);
    expect(MEDICAL_DEFLECTION).toMatch(/doctor|clinician/i);
    for (const text of ["What do I have left to eat today?", "Do I have a snack planned?",
      "What do I have for meal 3?", "Do I have enough protein left?", "What do I have in my avoid list?"]) {
      expect(classifyMedical(text).deflect, text).toBe(false);
    }
    for (const text of ["Do I have colitis?", "do i have UC", "Do I have ulcerative colitis?",
      "Do I have Crohn's?", "Do I have IBD?"]) {
      expect(classifyMedical(text), text).toMatchObject({ deflect: true, matched: expect.arrayContaining(["diagnosis"]) });
    }
    expect(classifyMedical("Do I have a flare?").matched).toContain("flare-now");
  });
});

describe("floors, account clock, and empty-threads report", () => {
  const ACTIVE = { kcal_train: 2000, kcal_rest: 1700, protein_g: 145, fat_g: 70, carb_g: 200,
    kcal_min: 1430, protein_g_min: 145, fat_g_min: 50, carb_g_min: 100 };

  it("enforces revision floors with no hardcoded 1650 kcal floor", () => {
    expect(FAT_G_FLOOR).toBe(50);
    expect(floors).not.toHaveProperty("KCAL_MIN_FLOOR");
    expect(floors).not.toHaveProperty("PROTEIN_G_FLOOR_BY_STAGE");
    expect(readFileSync(path.join(process.cwd(), "lib/coach/floors.ts"), "utf8")).not.toMatch(/1650|1,650/);
    for (const [prop, active, expected] of [
      [{ kcal_train: 2100, kcal_rest: 1800 }, ACTIVE, null], [{ kcal_rest: 1500, kcal_train: 1600 }, ACTIVE, null],
      [{ kcal_rest: 1400 }, ACTIVE, "kcal_rest 1400 is below the floor of 1430 kcal"],
      [{ kcal_train: 1400 }, ACTIVE, "kcal_train 1400 is below the floor of 1430 kcal"],
      [{ kcal_rest: 1850 }, { ...ACTIVE, kcal_min: 1900, protein_g_min: 180 }, "kcal_rest 1850 is below the floor of 1900 kcal"],
      [{ kcal_rest: 1000 }, { ...ACTIVE, kcal_min: 900 }, "kcal_rest 1000 is below the floor of 1430 kcal"],
      [{ kcal_rest: 1000 }, { ...ACTIVE, kcal_min: Number.NaN }, "kcal_rest 1000 is below the floor of 1430 kcal"],
      [{ fat_g: 45 }, ACTIVE, "fat_g 45 is below the floor of 50 g"],
      [{ protein_g: 140 }, ACTIVE, "protein_g 140 is below the floor of 145 g"],
      [{ carb_g: 90, kcal_rest: 100 }, ACTIVE, "carb_g 90 is below the floor of 100 g"],
    ] as const) expect(violatesFloors(prop, active)).toBe(expected);
  });

  it("uses body tz/clock fallback, formats entry times, and filters/hashes empty threads", async () => {
    expect(accountClock({ threadId: null, messageId: "m", text: "hi",
      now: "2026-09-15T03:30:00.000Z", tz: "America/Denver" }, Date.parse("2026-09-15T03:30:00.000Z")))
      .toMatchObject({ date: "2026-09-14", tz: "America/Denver" });
    const fb = accountClock({ threadId: null, messageId: "m", text: "hi" }, Date.parse("2026-09-15T18:00:00.000Z"));
    expect(fb.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(fb.tz.length).toBeGreaterThan(0);
    expect(clockIn("2026-09-15T15:00:00.000Z", "America/Denver")).toBe("09:00");

    const thread = (id: string): ThreadRow => ({ id, user_id: "u1", kind: "chat", created_at: "2026-10-01T00:00:00Z" });
    const asked: string[] = [];
    const rows = await emptyThreads({ threads: async (b) => { asked.push(b); return ["a", "b", "c"].map(thread); },
      hasMessage: async (id) => id === "b" }, "2026-10-16T00:00:00Z");
    expect(rows.map((r) => r.id)).toEqual(["a", "c"]);
    expect(asked).toEqual(["2026-10-16T00:00:00Z"]);
    const lines = reportLines([thread("a")]);
    expect(lines[0]).toMatch(/^a\t[0-9a-f]{12}\tchat\t2026-10-01T00:00:00Z$/);
    expect(lines.join("\n")).not.toContain("u1");
    expect(lines.at(-1)).toMatch(/^1 empty thread \(review each/);
    expect(parseArgs([])).toEqual({ olderThanDays: 1, production: false });
    expect(parseArgs(["--older-than-days", "7", "--production"])).toEqual({ olderThanDays: 7, production: true });
    expect(() => parseArgs(["--fix"])).toThrow(/read-only/);
    expect(() => parseArgs(["--older-than-days", "0"])).toThrow();
  });
});
