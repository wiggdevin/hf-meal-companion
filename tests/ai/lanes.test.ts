/** Phase 13 §3, §3.4: lane pin table, model freshness helpers/workflow, and env/docs pin checks. */
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { MODELS } from "@/lib/ai/adapter";
import { LANES, OPENROUTER_PINS, laneCleared } from "@/lib/ai/lanes";
import {
  FRESHNESS_ISSUE_LABEL, FRESHNESS_ISSUE_TITLE, freshnessFindings, freshnessIssueBody,
  modelFamily, modelVersion, newerModelsFor, parseModelIds, watchedPins,
} from "@/lib/ai/model-freshness";
import {
  captureOpenRouterModel, captureVoiceOpenRouterModel, coachOpenRouterFallbackModel,
  COACH_FALLBACK_MODEL_ID, COACH_PROVIDER, COACH_MODEL_ID, GEMINI_COACH, GEMINI_FLASH, JEV_MODEL,
  planDocumentModel, planPhotoModel, PRICE_PER_MILLION_TOKENS,
} from "@/lib/ai/models";
import { findOpenIssue } from "@/scripts/model-freshness-github";
import { sourceFiles, stripComments } from "./_helpers";

const codeFiles = (dir: string) => sourceFiles(dir, /\.(ts|tsx|js|mjs)$/, /\.test\.(ts|tsx|js|mjs)$/);
function stringLiterals(file: string): string[] {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n))
      && !ts.isImportDeclaration(n.parent) && !ts.isExportDeclaration(n.parent)) out.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}
describe("the lane table (Phase 13 §3)", () => {
  it("keeps every existing pin, lane config, clearance, and pricing intact", () => {
    const f = "gemini-3.8-flash", c = "gemini-3.6-flash";
    expect([GEMINI_FLASH, GEMINI_COACH, COACH_FALLBACK_MODEL_ID, JEV_MODEL]).toEqual([f, c, f, "jev-latest"]);
    expect(COACH_MODEL_ID).toBe(COACH_PROVIDER === "openrouter" ? OPENROUTER_PINS.coach : c);
    expect(MODELS).toEqual({
      textToItems: f, voiceToItems: f, labelToNutrients: f, photoToItems: f, coach: c, weeklyReview: c,
      "coach-transcribe": f, lookup: f, "photoToIdeas-gemini": f, "documentToPlan-gemini": f,
      "onboarding-extract": f, "social-text-moderation": f, "social-vision-moderation": f,
    });
    expect(Object.keys(LANES)).toEqual(["route", "mechanical", "converse", "capture", "plan", "lookup", "judge"]);
    expect(LANES.converse).toMatchObject({ provider: "google", model: GEMINI_COACH, fallback: GEMINI_FLASH, wired: true });
    expect(LANES.capture).toMatchObject({ provider: "google", model: GEMINI_FLASH, wired: true });
    expect(LANES.plan).toMatchObject({ provider: "openrouter", fallback: GEMINI_FLASH, wired: true });
    expect(LANES.lookup).toMatchObject({ provider: "google", model: GEMINI_FLASH, budgetMs: 8_000, wired: true });
    expect(LANES.route).toMatchObject({ provider: "typesafe", model: "jev-latest", budgetMs: 3_000 });
    expect(LANES.judge).toMatchObject({ provider: "typesafe", model: "jev-latest", budgetMs: 3_000 });
    expect(LANES.mechanical).toMatchObject({ provider: null, model: null });
    expect([laneCleared("converse"), laneCleared("judge"), laneCleared("mechanical")]).toEqual([["D0", "D1", "D2"], ["D0", "D1"], []]);
    expect(Object.values(LANES).flatMap((l) => (l.provider === "google" ? [l.model] : []))
      .filter((m) => !PRICE_PER_MILLION_TOKENS[m])).toEqual([]);
    for (const l of Object.values(LANES)) {
      if (l.model !== null && l.provider !== "typesafe") expect(l.model).not.toMatch(/latest|\$\{/);
    }
  });
  it("pins Plan and OpenRouter ids in LANES despite retired env overrides", () => {
    vi.stubEnv("PLAN_PHOTO_MODEL_ID", "unreviewed-photo");
    vi.stubEnv("PLAN_DOCUMENT_MODEL_ID", "unreviewed-document");
    const slug = "google/gemini-3-flash-preview";
    try {
      expect(OPENROUTER_PINS).toEqual({ coach: slug, coachFallback: slug, planPhoto: slug, planDocument: slug,
        capture: slug, onboardingExtract: slug, captureVoice: slug });
      expect([coachOpenRouterFallbackModel(), planPhotoModel(), planDocumentModel(),
        captureOpenRouterModel(), captureVoiceOpenRouterModel()]).toEqual(Array(5).fill(slug));
      expect([planPhotoModel(), planDocumentModel(), OPENROUTER_PINS.planPhoto, OPENROUTER_PINS.planDocument])
        .toEqual(Array(4).fill(LANES.plan.model));
    } finally { vi.unstubAllEnvs(); }
  });
  it("holds every model id literal in the lane table", () => {
    const MODEL_ID = /["'`](?:gemini-\d[\w.-]*|deepseek-[\w.-]+|jev-(?:latest|\d[\w.-]*)|(?:anthropic|google|openai)\/[\w.-]+)["'`]/;
    const VENDOR_MODEL = /^[a-z][\w.-]*\/[a-z0-9][\w.-]*$/i;
    expect(["meta-llama/llama-3", "mistralai/mistral-small", "x-ai/grok-4"].every((s) => VENDOR_MODEL.test(s))).toBe(true);
    const nonModels = new Set([
      "America/Denver", "America/Los_Angeles", "America/New_York", "n/a", "km/h", "docs/evals", "docs/features.md",
      "supabase/migrations", "tools/call", "tools/list", "io.modelcontextprotocol/protocolVersion",
      "io.modelcontextprotocol/clientInfo", "io.modelcontextprotocol/clientCapabilities", "application/json", "application/octet-stream", "application/pdf", "application/x-ndjson",
      "application/x-www-form-urlencoded", "application/xml", "audio/aac", "audio/mp4", "audio/mpeg", "audio/wav", "image/gif", "image/jpeg",
      "image/png", "image/webp", "text/calendar", "text/csv", "text/event-stream", "text/plain",
      "video/mp4", "video/quicktime", "video/webm",
    ]);
    /** "Asia/Kolkata" has the shape of a model id. */
    const isTimeZone = (l: string) => { try { new Intl.DateTimeFormat("en", { timeZone: l }); return true; } catch { return false; } };
    expect(["meta-llama/llama-3", "mistralai/mistral-small", "x-ai/grok-4"].some(isTimeZone)).toBe(false);
    const allowed = ["lib/ai/lanes.ts", "lib/ai/models.ts", "lib/foods/facet-thresholds.ts"];
    expect(["app", "lib", "components"].flatMap(codeFiles)
      .filter((f) => !allowed.includes(f) && MODEL_ID.test(stripComments(f)))).toEqual([]);
    expect(["app", "lib", "components", "scripts"].flatMap(codeFiles)
      .filter((f) => f !== "lib/ai/lanes.ts" && stringLiterals(f).some((l) => VENDOR_MODEL.test(l) && !nonModels.has(l) && !isTimeZone(l))))
      .toEqual([]);
    expect(stripComments("lib/ai/models.ts").replace(/PRICE_PER_MILLION_TOKENS[\s\S]*?\n\};/, "")).not.toMatch(MODEL_ID);
  }, 20_000);
  it("reads no retired model-id env vars in runtime or scripts", () => {
    const n = "COACH_MODEL_ID|COACH_OPENROUTER_FALLBACK_MODEL|PLAN_PHOTO_MODEL_ID|PLAN_DOCUMENT_MODEL_ID|CAPTURE_OPENROUTER_MODEL";
    const retired = new RegExp(`process\\s*\\.\\s*env\\s*(?:\\.\\s*(?:${n})\\b|\\[\\s*["'\\x60](?:${n})["'\\x60]\\s*\\])`);
    expect([retired.test("process.env['COACH_MODEL_ID']"), retired.test('process.env["PLAN_PHOTO_MODEL_ID"]')])
      .toEqual([true, true]);
    expect(["app", "lib", "components", "scripts"].flatMap(codeFiles).filter((f) => retired.test(stripComments(f)))).toEqual([]);
  });
});
describe("model freshness & issue sync", () => {
  it("parses families, versions, and newerModelsFor edge cases", () => {
    expect(modelFamily("gemini-3.6-flash")).toBe(modelFamily("gemini-3.8-flash"));
    expect(modelFamily("gemini-3.6-flash")).not.toBe(modelFamily("gemini-3.6-pro"));
    expect(modelFamily("jev-latest")).toBe(modelFamily("jev-2.1"));
    expect([modelVersion("gemini-3.6-flash"), modelVersion("gemini-4.0-flash"), modelVersion("deepseek-flash")])
      .toEqual([[[3, 6]], [[4, 0]], []]);
    expect([
      newerModelsFor("gemini-3.6-flash", ["gemini-3.6-flash", "gemini-3.8-flash", "gemini-3.6-pro"]),
      newerModelsFor("gemini-3.6-flash", ["gemini-3.7-flash", "gemini-4.0-flash"]),
      newerModelsFor("gemini-3.8-flash", ["gemini-3.6-flash", "gemini-3.8-flash"]),
      newerModelsFor("deepseek-flash", ["gemini-4.0-flash"]),
      newerModelsFor("gemini-3.9-flash", ["gemini-3.10-flash"]),
      newerModelsFor("gemini-3.10-flash", ["gemini-3.9-flash"]),
      newerModelsFor("jev-latest", ["jev-latest", "jev-1.9", "jev-2.0", "jev-2.1"], { "jev-latest": "jev-2.0" }),
      newerModelsFor("jev-latest", ["jev-latest", "jev-1.0"], { "jev-latest": null }),
      newerModelsFor("gemini-3.6-flash", ["Gemini-3.8-Flash"]),
    ]).toEqual([["gemini-3.8-flash"], ["gemini-4.0-flash", "gemini-3.7-flash"], [], [], ["gemini-3.10-flash"], [],
      ["jev-2.1"], ["jev-1.0"], ["Gemini-3.8-Flash"]]);
  });
  it("watches LANES pins, builds findings/bodies, parses model lists, and paginates issues", async () => {
    const watched = watchedPins(), pins = [
      { lane: "converse" as const, provider: "google" as const, model: "gemini-3.6-flash" },
      { lane: "capture" as const, provider: "google" as const, model: "gemini-3.8-flash" },
      { lane: "judge" as const, provider: "typesafe" as const, model: "jev-latest" },
    ];
    expect([watched.every((p) => ["google", "typesafe"].includes(p.provider)),
      watched.find((p) => p.lane === "converse"), watched.find((p) => p.lane === "capture"),
      watched.find((p) => p.lane === "judge")]).toEqual([true,
      expect.objectContaining({ model: "gemini-3.6-flash" }), expect.objectContaining({ model: "gemini-3.8-flash" }),
      expect.objectContaining({ provider: "typesafe", model: "jev-latest" })]);
    expect([freshnessFindings(pins, { google: ["gemini-3.6-flash", "gemini-3.8-flash"], typesafe: ["jev-latest"] }),
      freshnessFindings([pins[1], pins[2]], { google: ["gemini-3.8-flash"], typesafe: ["jev-latest"] }),
      freshnessFindings(pins, { google: ["gemini-3.8-flash", "gemini-4.0-flash"], typesafe: ["jev-latest"] })
        .map((f) => f.pin.lane).sort()]).toEqual([[{ pin: pins[0], newer: ["gemini-3.8-flash"] }], [], ["capture", "converse"]]);
    const body = freshnessIssueBody([{ pin: pins[0], newer: ["gemini-3.8-flash", "gemini-4.0-flash"] }]);
    for (const s of ["converse", "gemini-3.6-flash", "gemini-3.8-flash", "gemini-4.0-flash", "never changes a pin"]) {
      expect(body).toContain(s);
    }
    expect(body.toLowerCase()).not.toMatch(/key|token/);
    expect([FRESHNESS_ISSUE_TITLE.length > 0, FRESHNESS_ISSUE_LABEL]).toEqual([true, "model-freshness"]);
    expect([parseModelIds({ models: [{ name: "models/gemini-3.8-flash" }] }),
      parseModelIds({ data: [{ id: "jev-2.1" }, { id: "" }] }), parseModelIds(["jev-latest", 3]), parseModelIds(null)])
      .toEqual([["gemini-3.8-flash"], ["jev-2.1"], ["jev-latest"], []]);
    const page1 = Array.from({ length: 100 }, (_, i) => ({ number: 500 + i, title: "other" }));
    const paged = vi.fn(async (url: string) => {
      const p = Number(new URL(url).searchParams.get("page"));
      return new Response(JSON.stringify(p === 1 ? page1 : p === 2 ? [{ number: 42, title: FRESHNESS_ISSUE_TITLE }] : []));
    });
    expect([(await findOpenIssue("o/r", "t", paged as never))?.number, paged.mock.calls.length]).toEqual([42, 2]);
    const dupes = vi.fn(async () => new Response(JSON.stringify(
      [{ number: 9, title: FRESHNESS_ISSUE_TITLE }, { number: 3, title: FRESHNESS_ISSUE_TITLE }])));
    expect((await findOpenIssue("o/r", "t", dupes as never))?.number).toBe(3);
  });
  it("guards workflow secrets/concurrency, .env.example retired vars, and docs/ai-data-handling.md pins", () => {
    const wf = readFileSync(".github/workflows/model-freshness.yml", "utf8");
    const sc = readFileSync("scripts/model-freshness.ts", "utf8");
    expect([wf.includes("TYPESAFE_API_KEY: ${{ secrets.TYPESAFE_API_KEY }}"), /concurrency:\s*\n\s*group: model-freshness/.test(wf),
      sc.includes("api.typesafe.ai/v1/models"), /[?&]key=/.test(sc)]).toEqual([true, true, true, false]);
    const retired = ["COACH_MODEL_ID", "COACH_OPENROUTER_FALLBACK_MODEL", "VOICE_ENABLED", "NOUS_API_KEY",
      "NOUS_BASE_URL", "NOUS_COACH_MODEL_ID", "NOUS_REVIEW_MODEL_ID", "NOUS_RETENTION_CONFIRMED"];
    const envNames = readFileSync(".env.example", "utf8").split("\n")
      .map((l) => /^#?\s*([A-Z][A-Z0-9_]+)=/.exec(l)?.[1]).filter((n): n is string => !!n);
    const doc = readFileSync("docs/ai-data-handling.md", "utf8").replace(/\s+/g, " ");
    expect([envNames.filter((n) => retired.includes(n) || n.startsWith("NOUS_")),
      /routes the coach's PRIMARY turn there, with the pinned `([^`]+)` slug/.exec(doc)?.[1],
      /Model: `([^`]+)`, pinned in `lib\/ai\/lanes\.ts`/.exec(doc)?.[1],
      doc.includes("Model ids are code pins, not env vars")]).toEqual([[], OPENROUTER_PINS.coach, OPENROUTER_PINS.capture, true]);
  });
});
