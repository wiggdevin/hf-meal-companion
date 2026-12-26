/** How the agent talks and what it pushes on: `diet_prefs.agentStyle` and `diet_prefs.agentFocus`. Closed lists, so no free text reaches the coach. */
export const AGENT_STYLES = ["calm", "cheerful", "direct", "teacher"] as const;
export type AgentStyle = (typeof AGENT_STYLES)[number];
export const AGENT_FOCUS = ["protein", "cook", "spend", "vegetables", "quick", "new_foods"] as const;
export type AgentFocus = (typeof AGENT_FOCUS)[number];
export type AgentPrefs = { agentStyle: AgentStyle; agentFocus: AgentFocus[] };
export type StoredAgentPrefs = Partial<AgentPrefs>;
const MAX_FOCUS = 2;

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** The choice in force. Anything this app does not know reads as the start: a calm agent that pushes on nothing. */
export function agentPrefsOf(dietPrefs: unknown): AgentPrefs {
  const { agentStyle, agentFocus } = recordOf(dietPrefs), chosen: unknown[] = Array.isArray(agentFocus) ? agentFocus : [];
  return {
    agentStyle: AGENT_STYLES.find((style) => style === agentStyle) ?? "calm",
    agentFocus: [...new Set(chosen.flatMap((focus) => AGENT_FOCUS.find((known) => known === focus) ?? []))].slice(0, MAX_FOCUS),
  };
}
/** What is worth saving: a key is there only when the choice differs from the start. */
export function agentToStore(dietPrefs: unknown): StoredAgentPrefs {
  const { agentStyle, agentFocus } = agentPrefsOf(dietPrefs);
  return { ...(agentStyle === "calm" ? {} : { agentStyle }), ...(agentFocus.length > 0 ? { agentFocus } : {}) };
}
/**
 * Only the choices in `patch` change. The rest stays as it is stored: also a style that a newer app wrote, and a damaged
 * list of diet flags, because the food rules hold back while that list cannot be read.
 */
export function dietPrefsWithAgent(dietPrefs: unknown, patch: StoredAgentPrefs): Record<string, unknown> {
  const next: Record<string, unknown> = { flags: [], ...recordOf(dietPrefs) };
  for (const key of Object.keys(patch)) delete next[key];
  return { ...next, ...agentToStore(patch) };
}
/** A tap on one more than fits takes the place of the oldest choice. */
export const toggleFocus = (focus: readonly AgentFocus[], tapped: AgentFocus): AgentFocus[] =>
  focus.includes(tapped) ? focus.filter((f) => f !== tapped) : [...focus, tapped].slice(-MAX_FOCUS);
