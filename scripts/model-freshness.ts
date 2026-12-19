/** Weekly model-freshness report (.github/workflows/model-freshness.yml). Never mutates pins or prints keys. */
import {
  freshnessFindings, freshnessIssueBody, parseModelIds, type FreshnessProvider, watchedPins,
} from "@/lib/ai/model-freshness";
import { openOrUpdateIssue } from "@/scripts/model-freshness-github";

const LISTS: Record<FreshnessProvider, { label: string; env: string; url: string; headers: (k: string) => Record<string, string> }> = {
  google: {
    label: "Gemini", env: "GEMINI_API_KEY",
    url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
    headers: (k) => ({ "x-goog-api-key": k }),
  },
  typesafe: {
    label: "Jev", env: "TYPESAFE_API_KEY", url: "https://api.typesafe.ai/v1/models",
    headers: (k) => ({ Authorization: `Bearer ${k}` }),
  },
};

async function modelIds(provider: FreshnessProvider): Promise<string[]> {
  const { label, env, url, headers } = LISTS[provider];
  const key = process.env[env];
  if (!key) { console.log(`model freshness: ${env} not set, skipping ${label}`); return []; }
  const res = await fetch(url, { headers: headers(key) });
  if (!res.ok) throw new Error(`${label} models list returned ${res.status}`);
  return parseModelIds(await res.json());
}

async function main(): Promise<void> {
  const pins = watchedPins();
  const [google, typesafe] = await Promise.all((["google", "typesafe"] as const).map(modelIds));
  const findings = freshnessFindings(pins, { google, typesafe });
  if (!findings.length) return console.log(`model freshness: every watched pin is current (${pins.length} pins checked)`);
  for (const { pin, newer } of findings) {
    console.log(`model freshness: ${pin.lane} pinned to ${pin.model}; newer: ${newer.join(", ")}`);
  }
  const { GITHUB_REPOSITORY: repo, GITHUB_TOKEN: token } = process.env;
  if (!repo || !token) return console.log("model freshness: GITHUB_TOKEN / GITHUB_REPOSITORY not set, skipping issue");
  console.log(`model freshness: ${await openOrUpdateIssue(repo, token, freshnessIssueBody(findings))}`);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : "model freshness failed"); process.exit(1); });
