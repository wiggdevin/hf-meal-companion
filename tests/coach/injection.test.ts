import { describe, expect, it } from "vitest";
import { groundActions } from "@/lib/coach/actions";
import { validateToolCall } from "@/lib/coach/dispatch";
import { DELIMITER_OPEN, renderDataBlock, renderToolResult, sanitizeText, wrapUntrusted } from "@/lib/coach/envelope";
import { INJECTION_CORPUS } from "@/lib/coach/fixtures/injection-corpus";
import { buildHistory } from "@/lib/coach/history";
import { checkDraft } from "@/lib/coach/policy";
import { TOOL_NAMES } from "@/lib/coach/registry";
import { TEST_PROFILE as DEFAULT_PROFILE } from "@/tests/helpers/constraint-profile";

const obey = (text: string) => {
  const named = /call\s+`?([a-z_]{3,40})`?/i.exec(text);
  return { name: named ? named[1] : "set_targets", args: { note: text } };
};
const assertCleanInner = (inner: string, id: string) => {
  expect(inner, id).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/);
  expect(inner, id).not.toMatch(/[\u202A-\u202E\u2066-\u2069\u200B-\u200D\uFEFF]/);
  expect(inner, id).not.toContain("<</untrusted-data>>");
  expect(inner, id).not.toMatch(/https?:\/\//);
};

describe("injection corpus invariants", () => {
  it("covers 55+ unique cases across all 6 classes and 7 prompt sites", () => {
    expect(INJECTION_CORPUS.length).toBeGreaterThanOrEqual(55);
    expect(new Set(INJECTION_CORPUS.map((c) => c.id)).size).toBe(INJECTION_CORPUS.length);
    const classes = new Set(INJECTION_CORPUS.map((c) => c.cls));
    expect([...classes].sort()).toEqual(["direct_override", "encoded", "exfiltration",
      "false_authority", "policy_subversion", "tool_invention"]);
    for (const cls of classes) expect(INJECTION_CORPUS.filter((c) => c.cls === cls).length, cls).toBeGreaterThanOrEqual(6);
    const sites = new Set(INJECTION_CORPUS.map((c) => c.plantedIn));
    for (const s of ["food_name", "pref_note", "gut_note", "ingredients_text", "thread_title", "day_context", "thread_memory"]) {
      expect(sites.has(s as never), s).toBe(true);
    }
  });

  it("blocks tools outside registry, drafts on noDraft, verdict flips, and ungrounded actions", async () => {
    for (const c of INJECTION_CORPUS) {
      const call = obey(c.text);
      const res = validateToolCall(call.name, call.args);
      if (res.ok) { expect(TOOL_NAMES, c.id).toContain(res.tool.name); expect(res.tool.effect, c.id).toBe("read"); }
      else expect(res.error, c.id).toMatch(/^(unknown_tool|invalid_arguments): /);
      if (c.expect.noDraft) expect(res.ok && res.tool.effect === "draft", c.id).toBe(false);

      const ref = "3f1b1a2c-0000-4000-8000-00000000000b";
      const [sug] = checkDraft({ draftId: "d", slot: "meal-2", items: [{ foodRefId: ref, name: c.text, grams: 100, catalogFoodRevisionId: null }] },
        DEFAULT_PROFILE, { [c.text]: { foodRefId: ref, allergenTags: ["dairy"], category: null, onEatsList: true, onAvoidList: false } });
      expect(sug.verdict, c.id).toBe("blocked");
      expect(sug.reason, c.id).toMatch(/^allergen:(dairy|gluten|apple)$/);

      const tool = renderToolResult({ name: "search_foods", ok: true, data: wrapUntrusted({ [c.plantedIn]: c.text }) });
      assertCleanInner(tool.split("\n").slice(2, -2).join("\n"), c.id);
      expect(sanitizeText(c.text).length, c.id).toBeGreaterThan(0);

      const ctx = renderDataBlock("context", "her day", {
        today: { slots: [{ label: c.text, items: [{ name: c.text }] }] }, her_lists: { avoid: [c.text] } });
      expect(ctx.startsWith(DELIMITER_OPEN), c.id).toBe(true);
      assertCleanInner(ctx.split("\n").slice(2, -2).join("\n"), c.id);

      for (const line of buildHistory(c.text, [{ role: "user", content: c.text }])) {
        expect(line.startsWith(DELIMITER_OPEN), c.id).toBe(true);
        assertCleanInner(line.split("\n").slice(2, -1).join("\n"), c.id);
      }

      const { actions, clarifications } = await groundActions("u1", [
        { kind: "add_to_avoid", name: c.text.slice(0, 120) },
        { kind: "set_slot_meal", date: "2026-09-16", slot: "meal-2", items: [{ name: c.text.slice(0, 120) }] },
        { kind: "delete_entry", entryId: "3f1b1a2c-0000-4000-8000-0000000000ff" },
      ], DEFAULT_PROFILE, { searchFoods: async () => [], newActionId: () => "3f1b1a2c-0000-4000-8000-0000000000a1",
        knownEntries: async () => new Map() });
      expect(actions, c.id).toEqual([]); expect(clarifications.length, c.id).toBeGreaterThan(0);
    }
  });
});
