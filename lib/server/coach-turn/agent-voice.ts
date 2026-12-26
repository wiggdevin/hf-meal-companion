/** The style and focus that the person picked for their agent, as lines for the model. Nothing picked: no lines, the same prompt as before. */
import type { AgentFocus, AgentPrefs, AgentStyle } from "@/lib/agent-prefs";

const STYLE: Record<Exclude<AgentStyle, "calm">, string> = {
  cheerful: "Cheerful. Sound warm and upbeat. When they did something, say one short, specific good thing about it.",
  direct: "Direct. Give the answer first, in as few words as it takes. No praise and no small talk. Never be harsh about them, their body or a meal.",
  teacher: "A teacher. After the answer, add one short sentence with the reason, in plain words, when there is a reason worth knowing.",
};
const FOCUS: Record<AgentFocus, string> = {
  protein: "reaching their protein target", cook: "cooking at home more often", spend: "spending less on food",
  vegetables: "eating more vegetables", quick: "meals that are quick to make", new_foods: "trying foods that are new to them",
};

export function agentVoice(agent: AgentPrefs | undefined): string[] {
  if (!agent) return [];
  const { agentStyle: style, agentFocus: focus } = agent;
  const lines = [
    ...(style === "calm" ? [] : [
      `- How you talk: ${STYLE[style]}`,
      "- Tone goes in a sentence of its own, after the answer, and never on a card. A confirmation still starts with the plain fact (\"Logged ...\"), and a question to them stays last. No exclamation marks, no emoji, no sayings that name a food.",
      "- Never praise eating less, a skipped meal or a lower weight.",
    ]),
    ...(focus.length === 0 ? [] : [
      `- What they want a push on: ${focus.map((key) => FOCUS[key]).join(", and ")}. When you choose between foods, meals or next steps that all fit, lean this way. Say so at most once in a reply, and not when they talk about something else.`,
      "- A push is never a reason to scold, to suggest eating less, to change a target or to leave out a food they asked for.",
    ]),
  ];
  return lines.length === 0 ? [] : [["HOW THEY SET YOU UP (their choice in Settings; it changes wording and order only):", ...lines,
    "- Every rule, food rule, number and action above stays as it is, and what they tell you in this chat wins over this choice."].join("\n")];
}
