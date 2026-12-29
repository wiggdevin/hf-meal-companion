import { describe, expect, it } from "vitest";
import { asksMedicineDose } from "@/lib/coach/medicine-questions";

describe("dose questions in other wordings", () => {
  it.each([
    "What's the right dose of ibuprofen?",
    "What dose of metformin should I take?",
    "My metformin dose, should I change it?",
    "Can I double my dose tonight?",
    "I forgot my dose, should I take two?",
    "I forgot my metformin dose, should I take two?",
    "Can I drink alcohol with metronidazole?",
  ])("gives %s the doctor reply", (text) => expect(asksMedicineDose(text)).toBe(true));

  it.each([
    "What's a good dose of creatine?",
    "Can I double my dose of creatine?",
    "Should I skip my dose of fish oil?",
    "I forgot my creatine dose, should I take two?",
    "Can I double my recipe tonight?",
    "My protein is low, should I change it?",
    "I forgot my lunch, should I take two snacks?",
    "Can I drink alcohol with dinner?",
    "What should I drink with my salad?",
  ])("leaves %s to the coach", (text) => expect(asksMedicineDose(text)).toBe(false));
});
