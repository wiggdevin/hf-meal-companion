// Isolated with zero imports so the probe route checks the flag without pulling model code.
export function tasteChipsEnabled(): boolean {
  return process.env.TASTE_CHIPS_ENABLED === "1";
}
