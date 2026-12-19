import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import { deriveItem, type UniverseItem } from "@/lib/foods/universe/derive";
import { UNIVERSE } from "@/lib/foods/universe/manifest";
import { ARTIFACT_DIR, GRAPH_FILE, MANIFEST_FILE, NHANES_RULING_PATH, PRIOR_FILE } from "@/lib/foods/universe/prior";

export type Rec = Record<string, unknown>;
export const cloneJson = <T>(x: T): T => JSON.parse(JSON.stringify(x));
export const readJson = (p: string) => JSON.parse(readFileSync(p, "utf8"));
export const walkFiles = (dir: string, skip?: (n: string, f: string) => boolean, keep?: (n: string) => boolean): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (skip?.(name, full)) return [];
    return statSync(full).isDirectory() ? walkFiles(full, skip, keep) : (!keep || keep(name) ? [full] : []);
  });
export const UNIVERSE_ITEMS: UniverseItem[] = UNIVERSE.map(deriveItem).filter((i): i is UniverseItem => i !== null);
export const UNIVERSE_BY_ID = new Map(UNIVERSE_ITEMS.map((item) => [item.entry.id, item]));
export const UNIVERSE_PARTS = Object.fromEntries(UNIVERSE_ITEMS.map((item) => [item.entry.id, item.parts]));
export function tempDirs(prefix: string): () => string {
  const dirs: string[] = [];
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
  return () => { const dir = mkdtempSync(path.join(tmpdir(), prefix)); dirs.push(dir); return dir; };
}
export function withTempDir<T>(prefix: string, run: (dir: string) => T): T {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  try { return run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}
export function copyRuling(root: string, content?: string): void {
  const dest = path.join(root, NHANES_RULING_PATH);
  mkdirSync(path.dirname(dest), { recursive: true });
  if (content === undefined) copyFileSync(NHANES_RULING_PATH, dest); else writeFileSync(dest, content);
}
export function priorCheckout(mkDir: () => string, withRuling: boolean, edit?: (m: Rec) => void): string {
  const root = mkDir(), dir = path.join(root, ARTIFACT_DIR);
  mkdirSync(dir, { recursive: true });
  for (const f of [PRIOR_FILE, GRAPH_FILE]) copyFileSync(path.join(ARTIFACT_DIR, f), path.join(dir, f));
  const mPath = path.join(ARTIFACT_DIR, MANIFEST_FILE);
  if (edit) { const m = readJson(mPath); edit(m); writeFileSync(path.join(dir, MANIFEST_FILE), JSON.stringify(m)); }
  else copyFileSync(mPath, path.join(dir, MANIFEST_FILE));
  if (withRuling) copyRuling(root);
  return root;
}
