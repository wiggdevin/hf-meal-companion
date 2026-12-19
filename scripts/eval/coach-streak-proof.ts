import type { Assertion } from "./coach-streak-state";

export function persistedBlockEvidence(actual: { blocks?: readonly unknown[]; persistedBlocks?: readonly unknown[] }): {
  persistedBlocks: readonly unknown[]; assertion: Assertion;
} {
  const ok = Array.isArray(actual.persistedBlocks);
  return { persistedBlocks: ok ? actual.persistedBlocks ?? [] : [], assertion: {
    name: "persisted block proof", passed: ok, detail: ok ? "actual.persistedBlocks is present"
      : "actual.persistedBlocks is missing; client-view blocks are not accepted" } };
}
