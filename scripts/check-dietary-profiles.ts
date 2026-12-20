// Build-time validator for dietary-profiles JSON (Phase 13 §9 R5).
import { readFileSync } from "node:fs";
import { loadProfileCatalog } from "@/lib/policy/profiles/loader";
import { validateDietaryProfilesDocument } from "@/lib/policy/profiles/schema";
import { errMsg } from "./_root-a-cli";

const FILE = process.argv[2] ?? "docs/research/dietary-profiles.draft.json";
function fail(lines: readonly string[]): never {
  process.stderr.write(`${FILE}: dietary-profile check failed\n${lines.map((l) => `  ${l}`).join("\n")}\n`);
  process.exit(1);
}

let raw: unknown;
try { raw = JSON.parse(readFileSync(FILE, "utf8")); }
catch (e) { fail([`cannot read JSON: ${errMsg(e)}`]); }

const result = validateDietaryProfilesDocument(raw);
if (!result.valid) fail(result.issues.map((i) => `${i.path}: ${i.message}`));

try {
  const catalog = loadProfileCatalog(result.data.profiles);
  process.stdout.write(`${FILE}: ${catalog.size} profiles valid\n`);
} catch (e) { fail([errMsg(e)]); }
