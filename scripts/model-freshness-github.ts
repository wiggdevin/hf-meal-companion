/** GitHub issue lookup/upsert for scripts/model-freshness.ts (oldest match wins across pages). */
import { FRESHNESS_ISSUE_LABEL, FRESHNESS_ISSUE_TITLE } from "@/lib/ai/model-freshness";

export type GithubIssue = { number: number; title: string };
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export const githubHeaders = (token: string): Record<string, string> => ({
  Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "model-freshness-workflow",
});

async function ghJson<T>(url: string, token: string, label: string, fetchImpl: FetchLike, init?: RequestInit): Promise<T> {
  const res = await fetchImpl(url, { ...init, headers: githubHeaders(token) });
  if (!res.ok) throw new Error(`GitHub ${label} returned ${res.status}`);
  return (await res.json()) as T;
}

export async function findOpenIssue(repo: string, token: string, fetchImpl: FetchLike = fetch): Promise<GithubIssue | null> {
  const matches: GithubIssue[] = [];
  for (let page = 1; page <= 20; page++) {
    const qs = new URLSearchParams({ labels: FRESHNESS_ISSUE_LABEL, state: "open", per_page: "100", page: String(page) });
    const issues = await ghJson<GithubIssue[]>(`https://api.github.com/repos/${repo}/issues?${qs}`, token, "issues list", fetchImpl);
    matches.push(...issues.filter((i) => i.title === FRESHNESS_ISSUE_TITLE));
    if (issues.length < 100) break;
  }
  return matches.sort((a, b) => a.number - b.number)[0] ?? null;
}

export async function openOrUpdateIssue(repo: string, token: string, body: string, fetchImpl: FetchLike = fetch): Promise<string> {
  const existing = await findOpenIssue(repo, token, fetchImpl);
  if (existing) {
    await ghJson(`https://api.github.com/repos/${repo}/issues/${existing.number}`, token, "issue update",
      fetchImpl, { method: "PATCH", body: JSON.stringify({ body }) });
    return `updated issue #${existing.number}`;
  }
  const created = await ghJson<GithubIssue>(`https://api.github.com/repos/${repo}/issues`, token, "issue create",
    fetchImpl, { method: "POST", body: JSON.stringify({ title: FRESHNESS_ISSUE_TITLE, body, labels: [FRESHNESS_ISSUE_LABEL] }) });
  return `opened issue #${created.number}`;
}
