/** JG-002: a stamp, and a server whose rules still are what it says. For tests about other things. */
export const STAMP = { rulesVersion: 4, evidenceVersion: 9, ruleBoundaryAt: null } as const;

/** For `vi.mock("@/lib/foods/world/rules-version-client", …)`. */
export const unmovedRules = {
  readRulesState: async () => ({ token: { rulesVersion: 4, evidenceVersion: 9 }, world: "open" as const,
    ruleBoundaryAt: null }),
};
