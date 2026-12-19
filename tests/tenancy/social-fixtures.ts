import type { Fixture } from "./fixtures";

type Builder = (owner: string) => Promise<Fixture>;
export const socialFixtures: Record<string, Builder> = {
  social_accounts: async (user_id) => ({ table: "social_accounts",
    row: { user_id, adult_verified: false, tribe: "sweet", social_opted_in: false },
    match: { user_id }, touch: () => ({ tribe: "salty", social_opted_in: true }) }),
  social_metric_consents: async (user_id) => ({ table: "social_metric_consents",
    row: { user_id, metric: "active_streak", enabled: false, consent_version: 1 },
    match: { user_id, metric: "active_streak" }, touch: () => ({ enabled: true }) }), };
