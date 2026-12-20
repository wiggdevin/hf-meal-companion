/** Strip closed-list cut/shape words from photo labels into notes; preserve "whole" before dairy/grain nouns. */
import type { CaptureItems } from "@/lib/ai/schemas";

const CUT_WORDS = new Set([
  "sliced", "slice", "slices", "chunk", "chunks", "piece", "pieces", "floret", "florets",
  "wedge", "wedges", "cube", "cubes", "cubed", "diced", "halves", "halved", "chopped", "whole",
]);
const WHOLE_KEEPS = new Set(["milk", "wheat", "grain", "grains", "yogurt", "yoghurt", "fat"]);

function stripCut(label: string): { label: string; cut: string[] } {
  const tokens = label.trim().split(/\s+/);
  const cut: string[] = [];
  const kept = tokens.filter((token, i) => {
    const word = token.toLowerCase();
    if (!CUT_WORDS.has(word)) return true;
    if (word === "whole" && tokens.slice(i + 1).some((t) => WHOLE_KEEPS.has(t.toLowerCase().replace(/-.*/, "").replace(/[^a-z]/g, "")))) return true;
    cut.push(word);
    return false;
  });
  if (cut.length > 0 && kept[0]?.toLowerCase() === "of") kept.shift();
  return kept.length === 0 ? { label, cut: [] } : { label: kept.join(" "), cut };
}

export function withoutCutWords(parsed: CaptureItems): CaptureItems {
  const moved: string[] = [];
  const items = parsed.items.map((item) => {
    const { label, cut } = stripCut(item.label);
    if (cut.length === 0) return item;
    moved.push(`${item.label}: ${cut.join(", ")}`);
    return { ...item, label };
  });
  return moved.length === 0 ? parsed : { items, notes: [...parsed.notes, ...moved] };
}
