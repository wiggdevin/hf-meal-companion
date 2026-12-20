/** Mint one PAT for an explicit account id (SHA-256 hash stored; raw token printed once). */
import { adminClient } from "@/lib/server/admin";
import { mintToken, toBytea } from "@/lib/server/tokens";
import { TOKEN_SCOPES } from "@/lib/mcp/scopes";

const ALLOWED = new Set<string>(TOKEN_SCOPES);

async function main(): Promise<void> {
  const [flag, userId, label, ...scopes] = process.argv.slice(2);
  if (flag !== "--user-id" || !userId || !label) {
    throw new Error('usage: mint-token.ts --user-id <uuid> "<label>" [scope ...]');
  }
  const wanted = scopes.length ? scopes : ["read"];
  const bad = wanted.find((s) => !ALLOWED.has(s));
  if (bad) throw new Error(`Unknown scope "${bad}". Use ${TOKEN_SCOPES.join(", ")}.`);
  const { raw, hash } = mintToken();
  const { data, error } = await adminClient().from("api_tokens")
    .insert({ label, user_id: userId, token_hash: toBytea(hash), scopes: wanted }).select("id").single();
  if (error) throw new Error(`Insert failed: ${error.message}`);
  console.log(`token id: ${data.id}\nlabel:    ${label}\nscopes:   ${wanted.join(" ")}\ntoken:    ${raw}\n`
    + "Shown once. Store it now; the database holds only the hash.");
}

main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : String(e)); process.exit(1); });
