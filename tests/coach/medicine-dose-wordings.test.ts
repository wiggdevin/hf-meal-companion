import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { deflect } from "@/lib/server/coach-turn/deflect";

const reply = (text: string) => deflect({ req: { text } as never })?.kind;

describe("dose questions in other wordings", () => {
  it.each([
    "What's the right dose of ibuprofen?",
    "What dose of metformin should I take?",
    "My metformin dose, should I change it?",
    "Can I double my dose tonight?",
    "I forgot my dose, should I take two?",
    "I forgot my metformin dose, should I take two?",
    "Can I drink alcohol with metronidazole?",
    "I forgot to take my metformin, should I take two?",
  ])("gives %s the doctor reply", (text) => expect(reply(text)).toBe("deflected"));

  it.each([
    "My protein is low, should I change it?",
    "I forgot my lunch, should I take two snacks?",
    "Can I drink alcohol with dinner?",
    "What should I drink with my salad?",
  ])("leaves %s to the coach", (text) => expect(reply(text)).toBeUndefined());
});
