import { vi } from "vitest";
import type { CoachBlockContext } from "@/components/coach/blocks";

export const blockContext = (overrides: Partial<CoachBlockContext> = {}): CoachBlockContext => ({
  tz: "America/Denver", isLatestAssistant: true,
  onBlockStatus: vi.fn(), onSearchManually: vi.fn(), rerunAsLabel: vi.fn(), sendText: vi.fn(),
  logFood: vi.fn(), markEats: vi.fn(), markAvoid: vi.fn(), applyAction: vi.fn(),
  ...overrides,
});
