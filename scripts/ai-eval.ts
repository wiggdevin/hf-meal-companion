// Capture evaluation CLI. --dry-run runs offline inventory with no DB/provider calls.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { CaptureMethod } from "@/lib/capture/flags";
import type { ProposeResponse } from "@/lib/capture/types";
import { scoreCases, type CaptureCase, type CaptureMethodScore, type CapturePrediction, type MethodScore } from "./eval/capture-score";
import { createEvalManifest, renderEvalManifest, sha256, type EvalManifest } from "./eval/capture-manifest";
import { validateCaptureLiveTarget } from "./eval/capture-live-target";
import { errMsg, flagValue, mdTable } from "./_root-a-cli";
export { scoreMethod } from "./eval/capture-score";
export type { EvalResult, MethodScore } from "./eval/capture-score";

const METHODS: CaptureMethod[] = ["text", "voice", "label", "photo"];
const SET_PATH = "scripts/eval/phase-4-capture.jsonl";
const MIME: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
  ".m4a": "audio/mp4", ".aac": "audio/aac", ".mp3": "audio/mpeg", ".wav": "audio/wav" };
const lineSchema = z.object({
  id: z.string().trim().min(1).optional(), method: z.enum(["text", "voice", "label", "photo"]),
  slot: z.string(), localDate: z.string(), tz: z.string().optional(), text: z.string().optional(), media: z.string().optional(),
  expect: z.array(z.object({ label: z.string().min(1), grams: z.number().nonnegative().nullable(),
    ids: z.array(z.string().regex(/^[^:]+:.+$/)).min(1).optional(), aliases: z.array(z.string().trim().min(1)).min(1).optional(),
    quantitySource: z.enum(["stated_mass", "weighed", "printed_label", "reference_portion", "unknown"]).optional() })),
}).refine((l) => (l.method === "text" ? !!l.text && l.media === undefined : !!l.media && l.text === undefined),
  "text captures need only text; other methods need only a local media fixture");
export type EvalLine = z.infer<typeof lineSchema>;

export function readSet(path = SET_PATH): EvalLine[] {
  const lines = readFileSync(path, "utf8").split(/\r?\n/).filter((l) => l.trim()).map((line, i) => {
    const p = lineSchema.safeParse(JSON.parse(line));
    if (!p.success) throw new Error(`${path}:${i + 1}: ${p.error.message}`);
    return { ...p.data, id: p.data.id ?? `${p.data.method}-${i + 1}` };
  });
  if (new Set(lines.map((l) => l.id)).size !== lines.length) throw new Error(`${path}: duplicate case IDs`);
  return lines;
}
export const inventoryCases = (lines: EvalLine[]): CaptureCase[] => lines.map((l, i) => ({
  id: l.id ?? `${l.method}-${i + 1}`, method: l.method, expected: l.expect, predictions: [],
  status: l.media && !existsSync(l.media) ? "media_missing" : "not_run", ...(l.media ? { mediaPresent: existsSync(l.media) } : {}),
}));

const pct = (v: number | null) => (v === null ? "not measured" : `${(v * 100).toFixed(1)} %`);
const amt = (v: number | null, s = " g") => (v === null ? "not measured" : `${v.toFixed(1)}${s}`);
const u = (v: unknown) => v ?? "unknown";
export function renderReport(scores: MethodScore[], at: string, manifest?: EvalManifest): string {
  const full = scores as Partial<CaptureMethodScore>[];
  const mode = manifest?.execution === "offline_inventory" ? "Mode: offline inventory; no database or model calls."
    : "Identity and quantity are separate measurements. Missing evidence is not a zero error.";
  return [`# Capture eval — ${at}`, "", mode, "", renderEvalManifest(manifest), "",
    ...mdTable(["Method", "lines", "labelled", "unlabelled", "media present", "media missing", "not run",
      "confirmed provider failures", "scored cases", "unavailable service (unattributed)"],
    full.map((s) => [s.method, u(s.cases?.total), u(s.cases?.labelled), u(s.cases?.unlabelled), u(s.cases?.mediaPresent),
      u(s.cases?.mediaMissing), u(s.cases?.notRun), u(s.cases?.providerFailure), u(s.cases?.scored), u(s.cases?.serviceUnavailable)])),
    "", "Gold includes skipped cases; evaluated gold is the identity denominator.",
    ...mdTable(["Method", "all gold", "evaluated gold", "correct", "misidentified", "missing", "extras", "extras / case",
      "failed items", "failed cases", "parsed identity accuracy", "canonical matches", "label-only matches"],
    full.map((s) => [s.method, u(s.goldItems), s.n, u(s.correct), u(s.misidentified), u(s.missing), u(s.extra),
      s.extraPerCase == null ? "not measured" : s.extraPerCase.toFixed(2), s.failed, u(s.taskFailureCases),
      pct(s.itemAccuracy ?? null), u(s.canonicalMatches), u(s.labelOnlyMatches)])),
    "", "QTY requires unambiguous identity pairing and stated_mass, weighed or printed_label gold.",
    ...mdTable(["Method", "QTY n", "QTY unscored", "ambiguous identities", "gram MAE", "median abs", "P90 abs", "median % error",
      "P90 % error", "canonical auto precision", "auto coverage/gold", "top-3 containment", "top-3 n", "canonical incomplete cases"],
    full.map((s) => [s.method, u(s.quantityN), u(s.quantityUnscored), u(s.quantityAmbiguous), amt(s.gramMae ?? null),
      amt(s.quantityMedianAbs ?? null), amt(s.quantityP90Abs ?? null), amt(s.quantityMedianPercent ?? null, " %"),
      amt(s.quantityP90Percent ?? null, " %"),
      s.autoResolvePrecision == null ? `${s.autoResolved} auto-resolved of ${s.n}; precision not measured`
        : `${pct(s.autoResolvePrecision)} over ${s.autoResolveMeasured} canonically measured auto-resolved (${s.autoResolved} observed)`,
      `${pct(s.autoResolveCoverage ?? null)} (${s.autoResolveGold} canonical gold)`,
      `top-3 containment ${pct(s.top3Containment ?? null)}`, s.top3N, u(s.canonicalIncomplete)])),
    "", "Error codes by method:", "",
    ...mdTable(["Method", "Error code", "Cases"],
      full.flatMap((s) => Object.entries(s.errorCodes ?? {}).map(([c, n]) => [s.method, c, n]))),
  ].join("\n") + "\n";
}

async function predictionItems(client: SupabaseClient, draft: ProposeResponse): Promise<CapturePrediction[]> {
  const refs = [...new Set(draft.items.flatMap((i) => [i.foodRefId, ...i.alternatives.map((a) => a.foodRefId)])
    .filter((id): id is string => !!id))];
  const canonical = new Map<string, string[]>();
  if (refs.length) {
    const res = await client.from("food_refs").select("id,catalog_food_id").in("id", refs);
    if (res.error) throw new Error("could not read draft food references");
    const rows = res.data ?? [];
    const catIds = [...new Set(rows.map((r) => r.catalog_food_id).filter((id) => id !== null))];
    if (catIds.length) {
      const cat = await client.from("catalog_foods").select("id,source,source_id").in("id", catIds);
      if (cat.error) throw new Error("could not read draft canonical catalog identities");
      const byCat = new Map((cat.data ?? []).map((r) => [r.id, `${r.source}:${r.source_id}`]));
      for (const r of rows) if (byCat.has(r.catalog_food_id)) canonical.set(r.id, [byCat.get(r.catalog_food_id)!]);
    }
  }
  return draft.items.map((i) => ({ label: i.label, grams: i.grams, autoResolved: i.autoResolved,
    ids: i.foodRefId ? canonical.get(i.foodRefId) : undefined,
    alternatives: i.alternatives.map((a) => ({ label: a.label, grams: null, ids: canonical.get(a.foodRefId) })) }));
}

export async function runLine(client: SupabaseClient, admin: SupabaseClient, userId: string,
  line: EvalLine, inventory: CaptureCase): Promise<CaptureCase> {
  if (inventory.status === "media_missing") return inventory;
  const [{ proposeDraft }, { signUpload, deleteMedia }, { validateAudio, validateImage }, { putSignedUpload }] = await Promise.all([
    import("@/lib/server/capture"), import("@/lib/server/media"), import("@/lib/media/validate"), import("@/lib/capture/upload")]);
  let [mediaPath, captureInvoked]: [string | null, boolean] = [null, false];
  let stage: "setup_failure" | "capture_failure" | "evaluation_failure" = "setup_failure";
  let result: CaptureCase;
  try {
    if (line.media) {
      const [bytes, contentType] = [readFileSync(line.media), MIME[extname(line.media).toLowerCase()]];
      const valid = line.method === "voice" ? validateAudio(bytes, contentType) : validateImage(bytes, contentType);
      if (!valid.ok) throw new Error(`fixture validation failed: ${valid.reason}`);
      const signed = await signUpload(admin, userId, { kind: line.method === "voice" ? "audio" : "image",
        contentType, bytes: bytes.length });
      mediaPath = signed.path;
      const status = await putSignedUpload(signed.uploadUrl, new Blob([bytes], { type: contentType }), fetch);
      if (status !== null) throw new Error(`fixture upload failed (${status})`);
    }
    stage = "capture_failure";
    captureInvoked = true;
    const ctx = { localDate: line.localDate, tz: line.tz ?? "UTC", slot: line.slot };
    const draft = await proposeDraft(client, admin, userId, line.method === "text"
      ? { ...ctx, method: "text" as const, text: line.text! } : { ...ctx, method: line.method, mediaPath: mediaPath! });
    stage = "evaluation_failure";
    result = { ...inventory, captureInvoked, status: line.expect.length ? "scored" : "unlabelled",
      predictions: await predictionItems(client, draft) };
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    const errorCode = typeof code === "string" && /^[a-z0-9_]{1,64}$/.test(code) ? code : "unknown";
    result = { ...inventory, captureInvoked, errorCode, error: error instanceof Error ? error.name : "UnknownError",
      status: stage === "capture_failure" && errorCode === "provider_unavailable" ? "service_unavailable" : stage };
  }
  if (mediaPath !== null) {
    try { await deleteMedia(admin, mediaPath); }
    catch { result.cleanupError = "temporary fixture cleanup failed; test bucket sweep must retry"; }
  }
  return result;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes("--dry-run");
  if (!dryRun) validateCaptureLiveTarget(process.env);
  const [setPath, only] = [flagValue(argv, "--set", true) ?? SET_PATH, flagValue(argv, "--method", true)];
  if (only && !METHODS.includes(only as CaptureMethod)) throw new Error("unknown --method");
  const lines = readSet(setPath).filter((l) => !only || l.method === only);
  let cases = inventoryCases(lines);
  const manifest = createEvalManifest({ kind: "capture", execution: dryRun ? "offline_inventory" : "live", datasetPath: setPath });
  if (!dryRun && cases.some((c) => c.status !== "media_missing")) {
    const client = (await import("@supabase/supabase-js")).createClient(process.env.SUPABASE_TEST_URL!,
      process.env.SUPABASE_TEST_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    const signed = await client.auth.signInWithPassword({ email: process.env.SEARCH_EVAL_EMAIL!,
      password: process.env.SEARCH_EVAL_PASSWORD! });
    if (signed.error || !signed.data.user) throw new Error("test-account sign-in failed");
    const admin = (await import("@/lib/server/admin")).adminClientForCli();
    const out: CaptureCase[] = [];
    for (const [i, line] of lines.entries()) out.push(await runLine(client, admin, signed.data.user.id, line, cases[i]));
    cases = out;
  }
  manifest.routes = cases.map((c) => ({ caseId: c.id!, provider: null, model: null, fallbackUsed: null,
    source: c.captureInvoked ? "unknown" : "not_called" }));
  const at = new Date().toISOString();
  const count = (s: string) => cases.filter((c) => c.status === s).length;
  const report = [renderReport(METHODS.map((m) => scoreCases(m, cases)), at, manifest),
    `Method scope: ${only ?? "all four methods"}.`, "", `Setup failures: ${count("setup_failure")}.`,
    `Capture failures: ${count("capture_failure")}.`, `Post-draft evaluation failures: ${count("evaluation_failure")}.`,
    `Temporary-media cleanup failures: ${cases.filter((c) => c.cleanupError).length}.`].join("\n") + "\n";
  console.log(report);
  const out = flagValue(argv, "--out", true)
    ?? (dryRun ? undefined : `docs/evals/${at.slice(0, 10)}-capture-${at.slice(11, 19).replaceAll(":", "")}.md`);
  if (out) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, report);
    const meta = cases.map((c, i) => ({ ...c,
      mediaSha256: lines[i].media && c.mediaPresent ? sha256(readFileSync(lines[i].media!)) : null }));
    writeFileSync(`${out}.json`, `${JSON.stringify({ ...manifest, at, methodFilter: only ?? null,
      scores: METHODS.map((m) => scoreCases(m, cases)), cases: meta }, null, 2)}\n`);
  }
}
if (process.argv[1]?.endsWith("ai-eval.ts")) {
  main().catch((e: unknown) => { console.error(errMsg(e) || "evaluation failed"); process.exitCode = 1; });
}
