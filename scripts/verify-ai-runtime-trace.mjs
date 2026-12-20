import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(path.join(process.cwd(), "noop.js"));
let dir = path.dirname(require.resolve("@google/genai")), manifest = null;
for (let depth = 0; depth < 8 && !manifest; depth++, dir = path.dirname(dir)) {
  try {
    const c = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
    if (c.name === "@google/genai") manifest = c;
  } catch { /* walk up */ }
}
if (!manifest) throw new Error("Build cannot locate the installed @google/genai manifest");
const pinned = JSON.parse(readFileSync("lib/ai/sdk-version.json", "utf8"));
if (manifest.version !== pinned.version || Number(manifest.version.split(".")[0]) !== pinned.major) {
  console.error("AI SDK version pin does not match the installed package", {
    pinnedVersion: pinned.version, pinnedMajor: pinned.major, installedVersion: manifest.version,
  });
  process.exit(1);
}
const trace = JSON.parse(readFileSync(".next/server/app/api/coach/route.js.nft.json", "utf8"));
if ((Array.isArray(trace.files) ? trace.files : []).some((f) => String(f).replaceAll("\\", "/").includes("@google/genai"))) {
  console.error("AI runtime trace externalizes @google/genai; Vercel cannot resolve it from /var/task");
  process.exit(1);
}
console.log(`AI runtime: bundled Google SDK ${pinned.version}; build-time version pin matched`);
