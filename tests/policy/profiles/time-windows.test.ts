import rawDoc from "@/docs/research/dietary-profiles.draft.json";
import { describe, expect, it } from "vitest";
import { PROFILE_DEFINITIONS, profileDefinition } from "@/lib/policy/profiles/catalog";
import { buildProfileInstance, profileDefinitionFrom } from "@/lib/policy/profiles/loader";
import type { RawProfile } from "@/lib/policy/profiles/schema";
import { PROFILE_TIME_WINDOWS } from "@/lib/policy/profiles/time-windows";
import { isActiveHardRule } from "@/lib/policy/profiles/types";

const AT = "2026-03-06T12:00:00Z";
const params = { source: "user_stated" as const, confirmedAt: "2026-02-01T00:00:00Z" };

describe("profile time windows (§9 R5)", () => {
  it("classifies all windowed draft profiles, rejects unclassified ones, and enforces bounds", () => {
    const windowed = (rawDoc as { profiles: { id: string; time_window: unknown }[] }).profiles
      .filter((p) => p.time_window !== null).map((p) => p.id).sort();
    expect(Object.keys(PROFILE_TIME_WINDOWS).sort()).toEqual(windowed);
    for (const id of windowed) expect(profileDefinition(id)?.timeWindow).toBe(PROFILE_TIME_WINDOWS[id]);
    const lent = rawDoc.profiles.find((p) => p.id === "lent_catholic") as unknown as RawProfile;
    expect(() => profileDefinitionFrom({ ...lent, id: "new_unclassified_fast" })).toThrow(/time_window/);
    for (const id of ["lent_catholic", "orthodox_fasting"]) {
      const def = PROFILE_DEFINITIONS.get(id)!;
      const inst = buildProfileInstance(def, { ...params,
        confirmations: def.templates.map((t) => ({ facet: t.facet, confirmed: true })) });
      for (const r of inst.rules) {
        expect(r.confirmation).toBe("unconfirmed");
        expect(isActiveHardRule(r, new Date(AT))).toBe(false);
      }
    }
    const [lr] = buildProfileInstance(PROFILE_DEFINITIONS.get("lent_catholic")!, { ...params,
      confirmations: [{ facet: "land_animal_flesh", confirmed: true,
        activeWindows: [{ start: "2026-03-06T00:00:00Z", end: "2026-03-07T00:00:00Z" }] }] }).rules;
    expect(lr.confirmation).toBe("confirmed");
    expect(isActiveHardRule(lr, new Date(AT))).toBe(true);
    expect(isActiveHardRule(lr, new Date("2026-03-07T12:00:00Z"))).toBe(false);
    expect(isActiveHardRule(lr, new Date("2026-03-05T12:00:00Z"))).toBe(false);
    const md = PROFILE_DEFINITIONS.get("metronidazole")!;
    expect(buildProfileInstance(md, { ...params, confirmations: [{ facet: "alcohol", confirmed: true }] })
      .rules.find((r) => r.facet === "alcohol")!.confirmation).toBe("unconfirmed");
    const mr = buildProfileInstance(md, { ...params,
      confirmations: [{ facet: "alcohol", confirmed: true, expiresAt: "2026-03-10T00:00:00Z" }] })
      .rules.find((r) => r.facet === "alcohol")!;
    expect(mr.confirmation).toBe("confirmed");
    expect(isActiveHardRule(mr, new Date(AT))).toBe(true);
    expect(isActiveHardRule(mr, new Date("2026-03-11T00:00:00Z"))).toBe(false);
    const kd = PROFILE_DEFINITIONS.get("kosher")!;
    expect(kd.timeWindow).toBe("option_only");
    expect(isActiveHardRule(buildProfileInstance(kd, { ...params, confirmations: [{ facet: "pork", confirmed: true }] })
      .rules.find((r) => r.facet === "pork")!, new Date(AT))).toBe(true);
  });
});
