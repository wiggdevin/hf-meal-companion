#!/usr/bin/env node
// postinstall: copy zxing-wasm *.wasm assets into public/zxing/ (skip silently if package missing).
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "zxing-wasm", "dist", "reader");
const dest = join(root, "public", "zxing");
if (!existsSync(src)) { console.log("copy-zxing-wasm: zxing-wasm not installed, skipping"); process.exit(0); }
const files = readdirSync(src).filter((n) => n.endsWith(".wasm"));
if (!files.length) { console.log("copy-zxing-wasm: no .wasm files found under dist/reader, skipping"); process.exit(0); }
mkdirSync(dest, { recursive: true });
for (const name of files) copyFileSync(join(src, name), join(dest, name));
console.log(`copy-zxing-wasm: copied ${files.length} file(s) to public/zxing/`);
