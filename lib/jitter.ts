export type RandomSource = () => number;
export function equalJitter(delayMs: number, random: RandomSource = Math.random): number {
  if (!(delayMs > 0)) return 0;
  const drawn = random();
  const share = Number.isFinite(drawn) ? Math.min(1, Math.max(0, drawn)) : 1;
  const half = delayMs / 2;
  return Math.round(half + half * share);
}
