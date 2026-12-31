// Next puts 110 KB of stand-ins for old browsers into every build. Only a browser without JavaScript modules
// runs them, and Next 16 does not support such a browser (Safari 16.4+, Chrome 111+). But the page names the file,
// and our service worker saves every file that the page names when it installs, so each phone downloaded it.
// After the build the file stays where the page looks for it, empty.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EMPTY = "/* Only for browsers that this app does not support. */\n";

/** Empties the old-browser files of a build. Throws when one is not the file that Next ships, so nothing else is ever emptied. */
export function dropOldBrowserCode(nextDir, shipped) {
  const { polyfillFiles, rootMainFiles } = JSON.parse(readFileSync(path.join(nextDir, "build-manifest.json"), "utf8"));
  if (!Array.isArray(polyfillFiles) || !Array.isArray(rootMainFiles)) throw new Error("The build manifest changed: read scripts/drop-old-browser-code.mjs again.");
  const files = polyfillFiles.map((name) => path.join(nextDir, name));
  for (const [i, file] of files.entries()) {
    if (rootMainFiles.includes(polyfillFiles[i]) || readFileSync(file, "utf8") !== shipped) throw new Error(`${polyfillFiles[i]} is not only for old browsers.`);
  }
  for (const file of files) writeFileSync(file, EMPTY);
  return polyfillFiles;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const shipped = readFileSync(createRequire(import.meta.url).resolve("next/dist/build/polyfills/polyfill-nomodule.js"), "utf8");
  console.log(`Emptied for old browsers: ${dropOldBrowserCode(".next", shipped).join(", ") || "nothing, the build has no such file"}`);
}
