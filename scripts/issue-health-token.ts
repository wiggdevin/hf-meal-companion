// CLI for issuing a health source token once (plaintext is printed and never stored).
import { adminClient } from "@/lib/server/admin";
import { issueSourceToken } from "@/lib/server/health-tokens";
import { toBytea } from "@/lib/server/tokens";
import { errMsg } from "./_root-a-cli";

const KINDS = new Set(["health_auto_export", "apple_health_shortcut", "manual"]);

async function main(): Promise<void> {
  const [userId, kind, deviceLabel] = process.argv.slice(2);
  if (!userId || !KINDS.has(kind ?? "")) {
    throw new Error("usage: issue-health-token.ts <user_id> <health_auto_export|apple_health_shortcut|manual> [device_label]");
  }
  const { raw, hash } = issueSourceToken();
  const { data, error } = await adminClient().from("health_sources")
    .insert({ user_id: userId, kind, device_label: deviceLabel ?? null, token_hash: toBytea(hash) }).select("id").single();
  if (error) throw error;
  console.log(`source ${data.id}\ntoken  ${raw}\n\nPaste the token into the Authorization header now; it is not stored.`);
}

main().catch((e: unknown) => { console.error(errMsg(e)); process.exit(1); });
