/** Offline workspace path resolution enforcing git-ignore when inside the repo (H1). */
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";

export const DEFAULT_WORKSPACE = join(homedir(), "Data", "nhanes");
export const IN_REPO_WORKSPACE = ".priors-work";
export function gitIgnores(repoRoot: string, path: string): boolean {
  try { execFileSync("git", ["check-ignore", "-q", relative(repoRoot, resolve(path))], { cwd: repoRoot, stdio: "ignore" }); return true; }
  catch { return false; }
}
export function resolveWorkspace(repoRoot: string, requested = process.env.PRIORS_WORKSPACE): string {
  const path = resolve(requested ?? DEFAULT_WORKSPACE), rel = relative(resolve(repoRoot), path);
  if ((rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) && !gitIgnores(repoRoot, join(path, "probe.xpt"))) {
    throw new Error(`priors workspace ${path} is inside the repository and not ignored by git (H1)`);
  }
  return path;
}
