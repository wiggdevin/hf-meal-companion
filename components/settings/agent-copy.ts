import type { AgentFocus, AgentStyle } from "@/lib/agent-prefs";

export const STYLE_LABEL: Record<AgentStyle, string> = { calm: "Calm", cheerful: "Cheerful", direct: "Direct", teacher: "Teacher" };
/** The same news in each style, so a person hears the difference before they choose. */
export const STYLE_SAMPLE: Record<AgentStyle, string> = {
  calm: "Logged your lunch. That is 42 g of protein, with 78 g to go.",
  cheerful: "Logged your lunch. 42 g of protein by noon is a strong start, and the other 78 g is well within reach.",
  direct: "Logged. 42 g protein. 78 g left.",
  teacher: "Logged your lunch. That is 42 g of protein, with 78 g to go. Two meals share that more easily than one.",
};
export const FOCUS_LABEL: Record<AgentFocus, string> = {
  protein: "Protein", cook: "Cooking", spend: "Low cost", vegetables: "Vegetables", quick: "Quick meals", new_foods: "New foods" };

/** "Lose fat, steady. Extra push: protein and quick meals" */
export const withFocusSummary = (goal: string, focus: readonly AgentFocus[]): string =>
  focus.length === 0 ? goal : `${goal}. Extra push: ${focus.map((key) => FOCUS_LABEL[key].toLowerCase()).join(" and ")}`;
