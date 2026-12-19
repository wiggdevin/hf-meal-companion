/** Downloads public W1b and W4 USDA/CDC inputs into the offline workspace. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { FOUNDATION_SOURCE } from "@/scripts/priors/input-sources";
import { SOURCES } from "@/scripts/priors/sources";
import { resolveWorkspace } from "@/scripts/priors/workspace";

async function download(url: string, to: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, Buffer.from(await res.arrayBuffer()));
}
async function main(): Promise<void> {
  const force = process.argv.includes("--force"), ws = resolveWorkspace(process.cwd());
  for (const s of [...SOURCES, FOUNDATION_SOURCE]) {
    const missing = s.files.filter((f) => force || !existsSync(join(ws, f)));
    if (!missing.length) { console.log(`${s.id}: present`); continue; }
    if (s.kind === "nhanes") for (const f of missing) await download(`${s.url}${basename(f)}`, join(ws, f));
    else {
      const zip = join(ws, "downloads", basename(s.url)), into = join(ws, dirname(s.files[0]));
      await download(s.url, zip);
      mkdirSync(into, { recursive: true });
      execFileSync("unzip", ["-o", "-j", "-q", zip, "*.csv", "-d", into]);
    }
    console.log(`${s.id}: fetched`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
