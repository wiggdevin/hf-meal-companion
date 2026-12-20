import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { profileFromRow, profileToColumns } from "@/lib/body-profile-client";
import BodyProfileFields, { BodyProfileFieldsView } from "@/components/BodyProfileFields";
import {
  blurAction, blurOnEnter, commitPlan, draftsFromProfile, draftWith, EMPTY_DRAFTS,
  INVALID_NUMBER, INVALID_YEAR, NUMBER_FIELDS, numberDraft, refreshDrafts, SAVE_ERROR, sexChange,
  sexOrNull, type Drafts,
} from "@/lib/body-profile-fields";
import { expectText } from "./_fixtures";

const [HEIGHT, YEAR, BODY_FAT] = NUMBER_FIELDS;
const EMPTY = { heightCm: null, birthYear: null, sex: null, bodyFatPct: null };
const FULL = { heightCm: 165, birthYear: 1996, sex: "female" as const, bodyFatPct: 25 };

describe("the typed body-profile client", () => {
  it("reads valid columns, treats missing/null as empty, rejects malformed rows, and writes in order", () => {
    expect(profileFromRow({ height_cm: 165, birth_year: 1996, sex: "female", body_fat_pct: 25 })).toEqual(FULL);
    expect(profileFromRow(undefined)).toEqual(EMPTY);
    expect(profileFromRow({ height_cm: null, birth_year: null, sex: null, body_fat_pct: null })).toEqual(EMPTY);
    expect(() => profileFromRow({ height_cm: "", birth_year: null, sex: "other", body_fat_pct: "x" })).toThrow();
    expect(profileToColumns(FULL)).toEqual({ height_cm: 165, birth_year: 1996, sex: "female", body_fat_pct: 25 });
    expect(Object.keys(profileToColumns(EMPTY))).toEqual(["height_cm", "birth_year", "sex", "body_fat_pct"]);
  });
});

describe("blur parsing, commit planning, and drafts", () => {
  const year = new Date().getFullYear();

  it("parses clears, integers, fractions, invalid text, and enforces range and current-year ceiling", () => {
    expect(YEAR.max).toBe(year);
    for (const [field, raw, expected] of [
      [HEIGHT, "", { kind: "clear" }], [HEIGHT, "   ", { kind: "clear" }],
      [HEIGHT, "abc", { kind: "invalid", message: INVALID_NUMBER }], [YEAR, "1996", { kind: "value", value: 1996 }],
      [YEAR, "1996.5", { kind: "invalid", message: INVALID_YEAR }], [YEAR, "abc", { kind: "invalid", message: INVALID_NUMBER }],
      [YEAR, String(year), { kind: "value", value: year }], [BODY_FAT, "25.5", { kind: "value", value: 25.5 }],
      [HEIGHT, "165", { kind: "value", value: 165 }],
    ] as const) expect(numberDraft(field, raw)).toEqual(expected);
    for (const [field, raw] of [[HEIGHT, "1"], [HEIGHT, "999"], [BODY_FAT, "1"], [YEAR, String(year + 1)]] as const) {
      expect(numberDraft(field, raw)).toMatchObject({ kind: "invalid" });
    }
    expect(commitPlan(HEIGHT, "999", 165)).toMatchObject({ kind: "keep" });
    expect(commitPlan(HEIGHT, "999", 165)).not.toHaveProperty("patch");
    expect(commitPlan(YEAR, String(year + 1), null)).not.toHaveProperty("patch");
  });

  it.each([
    [YEAR, "1996.5", 1996, { kind: "keep", error: INVALID_YEAR }, { kind: "keep", error: INVALID_YEAR }],
    [HEIGHT, "abc", 165, { kind: "keep", error: INVALID_NUMBER }, { kind: "keep", error: INVALID_NUMBER }],
    [HEIGHT, "Infinity", 165, { kind: "keep", error: INVALID_NUMBER }, { kind: "keep", error: INVALID_NUMBER }],
    [HEIGHT, "165", null, { kind: "save", patch: { height_cm: 165 } }, { kind: "write", patch: { height_cm: 165 } }],
    [HEIGHT, "", 165, { kind: "save", patch: { height_cm: null } }, { kind: "write", patch: { height_cm: null } }],
    [HEIGHT, "", null, { kind: "unchanged" }, { kind: "write", patch: null }],
    [HEIGHT, "165", 165, { kind: "unchanged" }, { kind: "write", patch: null }],
  ])("plans commit and blurAction for %o %j", (field, raw, stored, plan, action) => {
    const actual = commitPlan(field, raw, stored);
    expect(actual).toEqual(plan);
    if (plan.kind === "keep") expect(actual).not.toHaveProperty("patch");
    expect(blurAction(field, raw, stored)).toEqual(action);
  });

  it("keeps raw keystrokes unclamped, commits Enter only, validates sex, and refreshes only unheld fields", () => {
    const one = draftWith(EMPTY_DRAFTS, HEIGHT.key, "1");
    const sixteen = draftWith(one, HEIGHT.key, "16");
    const full = draftWith(sixteen, HEIGHT.key, "165");
    expect([one.heightCm, sixteen.heightCm, full.heightCm]).toEqual(["1", "16", "165"]);
    expect(commitPlan(HEIGHT, full.heightCm, null)).toEqual({ kind: "save", patch: { height_cm: 165 } });
    expect(draftWith(EMPTY_DRAFTS, "heightCm", "999").heightCm).toBe("999");
    expect(numberDraft(HEIGHT, "999")).toMatchObject({ kind: "invalid" });
    expect(numberDraft(BODY_FAT, "25")).toEqual({ kind: "value", value: 25 });

    const blur = vi.fn();
    blurOnEnter("Escape", blur);
    expect(blur).not.toHaveBeenCalled();
    blurOnEnter("Enter", blur);
    expect(blur).toHaveBeenCalledOnce();

    expect(draftsFromProfile(FULL)).toEqual({ heightCm: "165", birthYear: "1996", bodyFatPct: "25", sex: "female" });
    expect(draftsFromProfile(null)).toEqual(EMPTY_DRAFTS);
    expect(draftsFromProfile({ heightCm: 165, birthYear: null, sex: null, bodyFatPct: 25 }))
      .toEqual({ heightCm: "165", birthYear: "", bodyFatPct: "25", sex: "" });
    for (const [raw, expected] of [
      ["female", "female"], ["male", "male"], ["unspecified", "unspecified"], ["", null], ["other", undefined],
    ] as const) expect(sexOrNull(raw)).toBe(expected);
    expect(sexChange(EMPTY_DRAFTS, "female", null))
      .toEqual({ drafts: { ...EMPTY_DRAFTS, sex: "female" }, patch: { sex: "female" } });
    expect(sexChange({ ...EMPTY_DRAFTS, sex: "male" }, "female", "female"))
      .toEqual({ drafts: { ...EMPTY_DRAFTS, sex: "female" }, patch: null });

    const typed: Drafts = { heightCm: "165", birthYear: "16", bodyFatPct: "", sex: "" };
    const next = draftsFromProfile({ heightCm: 170, birthYear: 1996, sex: "female", bodyFatPct: 25 });
    expect(refreshDrafts(typed, next, new Set(["birthYear"])))
      .toEqual({ heightCm: "170", birthYear: "16", bodyFatPct: "25", sex: "female" });
    expect(refreshDrafts(typed, next, new Set()))
      .toEqual({ heightCm: "170", birthYear: "1996", bodyFatPct: "25", sex: "female" });
    expect(refreshDrafts(typed, draftsFromProfile(null), new Set(["heightCm", "sex"])))
      .toEqual({ heightCm: "165", birthYear: "", bodyFatPct: "", sex: "" });
  });
});

describe("BodyProfileFieldsView and BodyProfileFields", () => {
  const props = { drafts: EMPTY_DRAFTS, error: null, onEdit: () => {}, onCommit: () => {}, onSex: () => {}, onRetry: () => {} };
  const drafts = { heightCm: "165", birthYear: "1996", bodyFatPct: "25", sex: "female" as const };
  const markup = renderToStaticMarkup(<BodyProfileFieldsView {...props} drafts={drafts} />);

  it("renders accessible controls, disclosures, wells, muted placeholders, errors, and mounted root", () => {
    expectText(markup, [
      'aria-label="Height"', 'aria-label="Birth year"', 'aria-label="Body fat"',
      'aria-label="Sex used in formula"', 'aria-label="Feet"', 'aria-label="Inches"',
      "Targets change only through the weekly proposal.", "not medical advice", "your clinician",
      "physiological formula input, not your gender identity", 'inputMode="decimal"', 'inputMode="numeric"',
    ], ["Try again"]);
    expect(markup).toMatch(/role="combobox" aria-label="Sex used in formula"[^>]*>\s*<span[^>]*>Female<\/span>/);
    expect(markup.match(/value="5"/g) ?? []).toHaveLength(2);
    expect(markup.match(/type="text"/g) ?? []).toHaveLength(4);
    for (const label of ["Feet", "Inches", "Birth year", "Body fat"]) {
      const input = markup.match(new RegExp(`<input[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? "";
      expect(input).toContain("well");
      expect(input).toContain("placeholder:text-muted");
      expect(input).toMatch(/placeholder="[^"]+"/);
    }
    expectText(renderToStaticMarkup(<BodyProfileFieldsView {...props} error={SAVE_ERROR} />),
      [SAVE_ERROR.replace("'", "&#x27;"), 'role="alert"', "Try again", "min-h-11"]);
    const invalid = renderToStaticMarkup(
      <BodyProfileFieldsView {...props} drafts={{ ...drafts, birthYear: "1e" }} draftErrors={{ birthYear: INVALID_NUMBER }} />,
    );
    expectText(invalid, ['value="1e"', INVALID_NUMBER, 'id="body-profile-birthYear-error"'], ["Try again"]);
    expect(invalid).toMatch(/aria-label="Birth year"[^>]*aria-invalid="true"[^>]*aria-describedby="body-profile-birthYear-error"/);
    expect(invalid.match(/role="alert"/g) ?? []).toHaveLength(1);
    expectText(renderToStaticMarkup(<BodyProfileFields />),
      ['aria-label="Height"', "Targets change only through the weekly proposal."]);
  });
});
