/** Env-key checks kept inside lib/ai to satisfy the provider boundary test. */
export const jevConfigured = (): boolean => Boolean(process.env.TYPESAFE_API_KEY);
export const openRouterConfigured = (): boolean => Boolean(process.env.OPENROUTER_API_KEY);
