/** Settings sync contract tests: cuisines/country and mascot. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CUISINES } from "@/lib/foods/universe/vocabulary";
import { cuisinesFrom, parseCountryCode, parseCuisines } from "@/lib/profile/cuisines";
import { DEFAULT_MASCOT, isMascotKey, MASCOT_KEYS, MASCOT_NAMES, mascotKeyOf, mascotNameOf } from "@/lib/profile/mascot";
import { settingsProfileFromRow, settingsProfileToRow, type ProfileSettings } from "@/lib/sync/user-settings";
import { PET_ART, PET_NAME, petState, type PetDay } from "@/lib/today/pet-mood";

const BASE: ProfileSettings = { heightCm: null, birthYear: null, sex: null };

describe("cuisines, country, and mascot sync contracts", () => {
  it("parses cuisines/countries and obeys omit/null/round-trip without region fields", () => {
    expect([parseCuisines([]), parseCuisines(["korean", "italian"]), parseCuisines(CUISINES.slice(0, 6))])
      .toEqual([[], ["korean", "italian"], CUISINES.slice(0, 6)]);
    for (const bad of [CUISINES.slice(0, 7), ["korean", "korean"], ["klingon"], ["Korean"],
      ["Mexican and Latin American"], [null], "korean", null]) expect(parseCuisines(bad)).toBeNull();
    expect([cuisinesFrom(["korean", "klingon", "korean", ...CUISINES]), cuisinesFrom(null)])
      .toEqual([["korean", ...CUISINES.filter((c) => c !== "korean").slice(0, 5)], []]);
    expect([parseCountryCode("US"), parseCountryCode("CA")]).toEqual(["US", "CA"]);
    for (const bad of ["us", "USA", "U", " US", "U1", "", null, undefined, 1]) expect(parseCountryCode(bad)).toBeNull();

    for (const s of [BASE, { ...BASE, cuisines: undefined, countryCode: undefined }]) {
      const row = settingsProfileToRow(s);
      expect(row).not.toHaveProperty("cuisines");
      expect(row).not.toHaveProperty("country_code");
    }
    expect(settingsProfileToRow({ ...BASE, cuisines: ["japanese"], countryCode: "US" }))
      .toMatchObject({ cuisines: ["japanese"], country_code: "US" });
    expect([settingsProfileToRow({ ...BASE, cuisines: [] }).cuisines, settingsProfileToRow({ ...BASE, cuisines: null }).cuisines,
      settingsProfileToRow({ ...BASE, countryCode: null }).country_code]).toEqual([[], [], null]);
    const invalid = settingsProfileToRow({ ...BASE, cuisines: [...CUISINES.slice(0, 7)], countryCode: "usa" } as ProfileSettings);
    expect(invalid).not.toHaveProperty("cuisines");
    expect(invalid).not.toHaveProperty("country_code");
    expect(settingsProfileFromRow({ cuisines: ["african"], country_code: "GH" }))
      .toMatchObject({ cuisines: ["african"], countryCode: "GH" });
    expect(settingsProfileFromRow({ country_code: null })).toMatchObject({ countryCode: null });
    expect(settingsProfileFromRow({})).not.toHaveProperty("cuisines");
    expect(settingsProfileFromRow({})).not.toHaveProperty("countryCode");
    expect(settingsProfileToRow(settingsProfileFromRow({ cuisines: ["mediterranean", "south_asian"], country_code: "US" })))
      .toMatchObject({ cuisines: ["mediterranean", "south_asian"], country_code: "US" });
    const keys = Object.keys(settingsProfileToRow({ ...BASE, cuisines: ["american"], countryCode: "US" }));
    expect(keys.filter((k) => /state|region|race|ethnic|zip|postal|city/i.test(k))).toEqual([]);
  });

  it("matches mascot catalog, validates keys/names/petState lines, and obeys sync omit/round-trip", () => {
    const day = (kcal: number, protein: number, cups?: number): PetDay => ({
      targets: { kcal: 2000, protein: 150, carbs: 0, fat: 0 }, consumed: { kcal, protein, carbs: 0, fat: 0 },
      ...(cups !== undefined ? { water: { cups, goal: 8 } } : {}),
    });
    expect([MASCOT_KEYS, DEFAULT_MASCOT]).toEqual([["sprout", "blueberry", "mushroom", "peapod"], "sprout"]);
    let mascotsTs: string | null = null;
    try { mascotsTs = readFileSync("components/today/island/mascots.ts", "utf8"); } catch { mascotsTs = null; }
    if (mascotsTs !== null) {
      expect([...mascotsTs.matchAll(/^\s*([a-z]+): \{ key: "\1"/gm)].map((m) => m[1]).sort()).toEqual([...MASCOT_KEYS].sort());
    }
    for (const k of MASCOT_KEYS) expect([isMascotKey(k), mascotKeyOf(k)]).toEqual([true, k]);
    for (const bad of ["Sprout", "SPROUT", "klingon", "", null, undefined, 7, ["sprout"]]) {
      expect([isMascotKey(bad), mascotKeyOf(bad)]).toEqual([false, "sprout"]);
    }
    expect(["sprout", "blueberry", "mushroom", "peapod", "unknown", null].map((k) => mascotNameOf(k)))
      .toEqual(["Sprout", "Blu", "Button", "Pod", "Sprout", "Sprout"]);
    expect([new Set(Object.values(MASCOT_NAMES)).size, PET_NAME, Object.keys(PET_ART).sort()])
      .toEqual([MASCOT_KEYS.length, "Sprout", ["content", "joyful", "sleepy"]]);
    expect([
      petState(day(0, 0, 0), 8).line, petState(day(0, 0), 10, "future").line, petState(day(300, 20, 1), 23, "past").line,
      petState(day(0, 0, 0), 8, "today", "blueberry").line, petState(day(0, 0), 10, "future", "mushroom").line,
      petState(day(300, 20, 1), 17, "today", "peapod").line, petState(day(2000, 150, 8), 22, "today", "blueberry").line,
      petState(day(0, 0, 0), 8, "today", "klingon" as never).line,
    ]).toEqual([
      "Sprout is thriving today.", "Sprout is waiting for this day.", "A steady day.",
      "Blu is thriving today.", "Button is waiting for this day.", "Pod is doing fine.",
      "Blu is asleep. Rest well.", "Sprout is thriving today.",
    ]);
    expect([settingsProfileToRow(BASE), settingsProfileToRow({ ...BASE, mascot: undefined })]
      .every((r) => !("mascot" in r))).toBe(true);
    expect([settingsProfileToRow({ ...BASE, mascot: "blueberry" }).mascot,
      settingsProfileToRow({ ...BASE, mascot: "klingon" as never }).mascot,
      settingsProfileFromRow({ mascot: "peapod" }).mascot, settingsProfileFromRow({ mascot: "sprout" }).mascot,
      settingsProfileFromRow({ mascot: "something-new" }).mascot, settingsProfileFromRow({}).mascot])
      .toEqual(["blueberry", "sprout", "peapod", "sprout", "sprout", "sprout"]);
    for (const k of MASCOT_KEYS) expect(settingsProfileToRow(settingsProfileFromRow({ mascot: k }))).toMatchObject({ mascot: k });
  });
});
