/** One stored `constraint_profiles` row behind the real `putProfile`, so that several phones can write one after the other. */
import type { Profile, SaveResult } from "@/lib/constraints-client";
import type { DietChoices } from "@/lib/profile/choice-rules";
import { putProfile } from "@/lib/server/constraints";

type Row = Record<string, unknown>;
type Stored = Row & { rev: number; avoid_allergens: string[]; banned_categories: string[] };
/** `column: false`: the migration that adds `choice_rules` is not there yet. */
export function rulesAccount(over: Row = {}, column = true) {
  const at = { row: { rev: 2, conditions: [], notes: null, avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [],
    custom_rules: [], rule_review_required: false, rule_reviewed_at: null, ...over } as Stored };
  const from = () => {
    let write: Row | null = null, asked = "";
    const chain = { eq: () => chain, select: (cols: string) => { asked = cols; return chain; }, update: (p: Row) => { write = p; return chain; },
      maybeSingle: async () => {
        if (!column && asked === "choice_rules") return { data: null, error: { code: "42703", message: "no such column" } };
        if (write) at.row = { ...at.row, ...write };
        return { data: at.row, error: null };
      } };
    return chain;
  };
  const put = (body: Row = {}, choices?: Partial<DietChoices>) => putProfile({ from } as never, "u1",
    { baseRev: at.row.rev, ...body } as never, choices ? { choices: { on: [], off: [], ...choices } } : {});
  const now = () => ({ profile: at.row as unknown as Profile, rev: at.row.rev });
  return {
    at, put, rules: () => [...at.row.avoid_allergens, ...at.row.banned_categories],
    /** The two calls of a phone, answered as the route does. */
    load: async () => now(),
    save: async ({ dietChoices, ...body }: Row & { dietChoices?: DietChoices }): Promise<SaveResult> =>
      ({ status: (await put(body, dietChoices ?? {})).status, ...now() }),
  };
}
