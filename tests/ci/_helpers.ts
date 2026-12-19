import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
export const ROOT = path.join(__dirname, "..", "..");
export const ciWorkflow = () => readFileSync(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
export const ciJob = (id: string): string => {
  const block = ciWorkflow().match(new RegExp(`^  ${id}:\\n([\\s\\S]*?)(?=^  [\\w-]+:|$(?![\\s\\S]))`, "m"))?.[1];
  if (!block) throw new Error(`no job ${id}`);
  return block;
};
export const tmpWrite = (prefix: string, name: string, text: string) => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), prefix)), name);
  writeFileSync(file, text);
  return file;
};
export const runTsx = (script: string, ...args: string[]): { code: number; out: string } => {
  try {
    return { code: 0, out: execFileSync("npx", ["tsx", script, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) };
  } catch (e) {
    const err = e as { status?: number; stderr?: string };
    return { code: err.status ?? 1, out: String(err.stderr ?? "") };
  }
};
