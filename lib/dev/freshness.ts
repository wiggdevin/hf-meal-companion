export type Freshness = { branch: string; behind: number };
type Git = (args: string) => string;
export function readFreshness(git: Git): Freshness | null {
  try {
    const branch = git("rev-parse --abbrev-ref HEAD").trim();
    const behind = Number(git("rev-list --count HEAD..origin/main").trim());
    return Number.isSafeInteger(behind) ? { branch, behind } : null;
  } catch { return null; }
}
export function freshnessLine(value: Freshness | null): string | null {
  if (!value || value.behind === 0) return null;
  const commits = value.behind === 1 ? "1 commit" : `${value.behind} commits`;
  return `Old code: ${value.branch} is ${commits} behind main. Pull, or open the current checkout.`;
}
