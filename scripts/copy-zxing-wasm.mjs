#!/usr/bin/env node
// postinstall, predev and build: copy zxing-wasm *.wasm assets into public/zxing/<version>/ (skip silently if package missing).
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "zxing-wasm", "dist", "reader");
const dest = process.argv[2] ?? join(root, "public", "zxing");
if (!existsSync(src)) { console.log("copy-zxing-wasm: zxing-wasm not installed, skipping"); process.exit(0); }
const files = readdirSync(src).filter((n) => n.endsWith(".wasm"));
if (!files.length) { console.log("copy-zxing-wasm: no .wasm files found under dist/reader, skipping"); process.exit(0); }
const { version } = JSON.parse(readFileSync(join(root, "node_modules", "zxing-wasm", "package.json"), "utf8"));
// A page opened before the version was in the path still asks for /zxing/<name>, and its code is 3.1.6: never give it another version.
const dirs = [join(dest, version), ...(version === "3.1.6" ? [dest] : [])];
for (const dir of dirs) {
  mkdirSync(dir, { recursive: true });
  for (const name of files) copyFileSync(join(src, name), join(dir, name));
}
console.log(`copy-zxing-wasm: copied ${files.length} file(s) to ${join(dest, version)}`);
