/** Pure model-version comparison for the weekly model-freshness report (never mutates pins). */
import { LANES, type Lane, type LaneName } from "@/lib/ai/lanes";

export type FreshnessProvider = "google" | "typesafe";
const WATCHED: readonly string[] = ["google", "typesafe"];
export const ALIAS_BENCHED: Readonly<Record<string, string | null>> = { [LANES.judge.model]: null };
const ALIAS = /-latest$/;
const VERSION_TOKEN = /\d+(?:\.\d+)*/g;
export type ModelPin = { lane: LaneName; provider: FreshnessProvider; model: string };
export type FreshnessFinding = { pin: ModelPin; newer: readonly string[] };
export const FRESHNESS_ISSUE_TITLE = "Model freshness: a newer pinned-family model is available";
export const FRESHNESS_ISSUE_LABEL = "model-freshness";
export const watchedPins = (): ModelPin[] =>
  (Object.entries(LANES) as [LaneName, Lane][])
    .filter((e): e is [LaneName, Lane & { provider: FreshnessProvider; model: string }] =>
      e[1].provider !== null && WATCHED.includes(e[1].provider) && e[1].model !== null)
    .map(([lane, def]) => ({ lane, provider: def.provider, model: def.model }));
export const modelFamily = (modelId: string): string =>
  modelId.toLowerCase().replace(ALIAS, "-0").replace(VERSION_TOKEN, "\u0000");
export const modelVersion = (modelId: string): number[][] =>
  (modelId.toLowerCase().match(VERSION_TOKEN) ?? []).map((t) => t.split(".").map(Number));
function compareVersions(a: readonly number[][], b: readonly number[][]): number {
  for (let t = 0; t < Math.max(a.length, b.length); t++) {
    const [x, y] = [a[t] ?? [], b[t] ?? []];
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const diff = (x[i] ?? 0) - (y[i] ?? 0);
      if (diff !== 0) return diff;
    }
  }
  return 0;
}

export function newerModelsFor(
  pinned: string, available: readonly string[],
  benched: Readonly<Record<string, string | null>> = ALIAS_BENCHED,
): string[] {
  const family = modelFamily(pinned);
  const alias = ALIAS.test(pinned.toLowerCase());
  const reference = alias ? benched[pinned.toLowerCase()] ?? null : pinned;
  const pinnedVersion = reference === null ? [] : modelVersion(reference);
  return available
    .filter((id) => id.toLowerCase() !== pinned.toLowerCase() && modelFamily(id) === family
      && (!alias || modelVersion(id).length > 0) && compareVersions(modelVersion(id), pinnedVersion) > 0)
    .sort((a, b) => compareVersions(modelVersion(b), modelVersion(a)));
}

export function parseModelIds(body: unknown): string[] {
  const list = Array.isArray(body) ? body
    : body && typeof body === "object"
      ? (body as { data?: unknown; models?: unknown }).data ?? (body as { models?: unknown }).models : [];
  if (!Array.isArray(list)) return [];
  return list.map((e) => typeof e === "string" ? e
    : e && typeof e === "object" ? (e as { id?: unknown; name?: unknown }).id ?? (e as { name?: unknown }).name : undefined)
    .filter((id): id is string => typeof id === "string" && id.length > 0)
    .map((id) => id.replace(/^models\//, ""));
}
export const freshnessFindings = (
  pins: readonly ModelPin[],
  availableByProvider: Readonly<Partial<Record<FreshnessProvider, readonly string[]>>>,
): FreshnessFinding[] => pins.flatMap((pin) => {
  const newer = newerModelsFor(pin.model, availableByProvider[pin.provider] ?? []);
  return newer.length > 0 ? [{ pin, newer }] : [];
});
export function freshnessIssueBody(findings: readonly FreshnessFinding[]): string {
  const lines = findings.map(({ pin, newer }) => {
    const benched = ALIAS.test(pin.model) ? ALIAS_BENCHED[pin.model] ?? null : undefined;
    const pinned = benched === undefined ? `\`${pin.model}\``
      : `the moving alias \`${pin.model}\` (last benched as ${benched ? `\`${benched}\`` : "nothing recorded"})`;
    return `- **${pin.lane}** is pinned to ${pinned}; newer available: ${newer.map((id) => `\`${id}\``).join(", ")}`;
  });
  return [
    "The weekly model-freshness check found a newer model in a pinned family.", "", ...lines, "",
    "This never changes a pin. A pin changes only through a PR carrying a lane-bench report",
    "(`scripts/eval/lane-bench.ts`, Phase 13 §3.2).",
  ].join("\n");
}
