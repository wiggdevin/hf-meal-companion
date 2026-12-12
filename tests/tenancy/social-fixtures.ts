/**
 * Row builders for the JADAS private social tables (`social_accounts`, `social_metric_consents`),
 * split out of fixtures.ts so that file stays concise. Same contract as the builders there: the
 * row is returned, not inserted.
 */
import type { Fixture } from "./fixtures";

type Builder = (owner: string) => Promise<Fixture>;

export const socialFixtures: Record<string, Builder> = {
  social_accounts: async (owner) => ({
    table: "social_accounts",
    row: { user_id: owner, adult_verified: false, tribe: "sweet", social_opted_in: false },
    match: { user_id: owner },
    touch: () => ({ tribe: "salty", social_opted_in: true }),
  }),
  social_metric_consents: async (owner) => ({
    table: "social_metric_consents",
    row: { user_id: owner, metric: "active_streak", enabled: false, consent_version: 1 },
    match: { user_id: owner, metric: "active_streak" },
    touch: () => ({ enabled: true }),
  }),
};
