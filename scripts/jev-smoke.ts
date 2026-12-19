import { loadEnvFile } from "node:process";
import { runReactServerChild } from "./_root-a-cli";

loadEnvFile(".env.local");
const CHILD = "--jev-react-server-child";
const CASES = [
  "I woke up late, can you move all my meals by 30 minutes?", "add watermelon to my avoid list",
  "make me 5 suggestions from my eats list", "suggest a snack that fits my remaining macros",
  "what do I have left to eat today?",
] as const;

async function main(): Promise<void> {
  const { classifyIntent } = await import("@/lib/coach/intent");
  const now = new Date().toISOString();
  const rows = await Promise.all(CASES.map(async (message) => {
    const r = await classifyIntent(message, { now, ...(message.includes("watermelon") ? { foodsMentioned: ["watermelon"] } : {}) });
    return { message, intent: r?.intent ?? "unavailable", confidence: r?.confidence ?? null, args: r ? JSON.stringify(r.args) : "" };
  }));
  console.table(rows);
  const a0 = rows[0].intent === "shift_schedule" ? JSON.parse(rows[0].args) as { minutes?: number } : {};
  const a2 = rows[2].intent === "suggest_options" ? JSON.parse(rows[2].args) as { count?: number } : {};
  const ok = rows[0].intent === "shift_schedule" && a0.minutes === 30 && rows[2].intent === "suggest_options" && a2.count === 5;
  process.exitCode = ok ? 0 : 1;
}

if (!runReactServerChild(import.meta.url, CHILD)) {
  main().catch((e: unknown) => { console.error(e); process.exitCode = 1; });
}
