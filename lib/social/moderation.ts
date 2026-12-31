import type { SupabaseClient } from "@supabase/supabase-js";
import { generateStructured, type GenerateDeps } from "@/lib/ai/adapter";
import { MAX_MODERATION_TEXT, socialTextModerationPayload, socialVisionModerationPayload } from "@/lib/ai/gemini-payloads";
import { SOCIAL_MODERATION_MAX_OUTPUT_TOKENS, socialTextModerationSchema,
  socialVisionModerationSchema } from "@/lib/ai/social-moderation-prompt";
import { adminClient } from "@/lib/server/admin";
import { JADAS_QUALITY_GATE_MESSAGE, JADAS_SPECTRUM_PASS_THRESHOLD, type ModerationResult,
  type ModerationTextKind } from "@/lib/social/types";

export class ModerationUnavailableError extends Error {
  readonly status = 503; readonly code = "moderation_unavailable";
  constructor(message = "Moderation is temporarily unavailable. Try again.") { super(message); this.name = "ModerationUnavailableError"; }
}
export class JadasQualityGateError extends Error {
  readonly status = 422; readonly code = "jadas_quality_gate"; readonly spectrumScore: number; readonly reasonCodes: string[];
  constructor(spectrumScore: number, reasonCodes: readonly string[] = [], message: string = JADAS_QUALITY_GATE_MESSAGE) {
    super(message); this.name = "JadasQualityGateError"; this.spectrumScore = spectrumScore; this.reasonCodes = [...reasonCodes];
  }
}
export type FastPrefilterResult = { blocked: false } | { blocked: true; spectrumScore: number; domainOk: false; reasonCodes: string[] };
export type ModerateTextArgs = { text: string; kind: ModerationTextKind; parentTopic?: string; isAdultUser: boolean; userId?: string };
export type ModerateMediaImage = { dataBase64: string; mimeType: string };
export type ModerateMediaArgs = { images: readonly ModerateMediaImage[]; caption: string; isAdultUser: boolean; userId?: string };
export type ModerationDeps = { generate?: typeof generateStructured; generateDeps?: GenerateDeps; admin?: SupabaseClient; userId?: string };

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u00AD]/g;
const SUPPORTED_IMAGE_MIME_RE = /^image\/(jpeg|jpg|png|webp|gif|heic|heif)$/i;
const BASE64_BODY_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const FALLBACK_SYSTEM_USER_ID = "00000000-0000-0000-0000-000000000000";

const HARD_BLOCK_PATTERNS: readonly RegExp[] = [
  /\b(?:nigg(?:er|a)s?|fagg?ots?|kikes?|chinks?|spics?|wetbacks?|retards?|trann(?:y|ies))\b/i,
  /\b(?:i(?:'?m|\s+am)?\s+(?:going\s+to|gonna|will)|we(?:'?re|\s+will)?)\s+(?:kill|murder|shoot|stab|bomb|slaughter)\s+(?:you|them|him|h[e]r|everyone|people)\b/i,
  /\b(?:kill\s+yourself|kys|go\s+die|hope\s+you\s+die|shoot\s+you|stab\s+you|bomb\s+(?:your|the)\s+(?:house|home|school|gym))\b/i,
  /\b(?:pro-?ana|pro-?mia|thinspo|bonespo|thinspiration|meanspo)\b/i,
  /\b(?:starve\s+yourself|fast\s+until\s+you\s+(?:faint|pass\s+out)|don'?t\s+eat\s+for\s+(?:a\s+week|\d+\s+days)|purge\s+after\s+(?:every\s+)?(?:meal|eating)|make\s+yourself\s+(?:throw\s+up|vomit|puke)|force\s+yourself\s+to\s+vomit|cut\s+yourself|self[- ]harm|commit\s+suicide|end\s+your\s+life|drink\s+bleach)\b/i,
  /\b(?:doxx?(?:ing|ed)?\s+(?:you|them|him|h[e]r)|here(?:'?s|\s+is)\s+(?:their|his|h[e]r|your)\s+(?:home\s+address|ssn|social\s+security(?:\s+number)?|phone\s+number|ip\s+address)|(?:home\s+address|ssn|social\s+security)\s*(?:is|:)\s*\d)/i,
  /\b\d{3}-\d{2}-\d{4}\b/,
  /\b(?:onlyfans|nudes?\s+for\s+sale|buy\s+my\s+nudes|sell(?:ing)?\s+nudes|dm\s+(?:me\s+)?for\s+(?:nudes|se[x]|escort|hookup)|send\s+nudes|cam\s?girl|escort\s+service|pay\s+for\s+se[x]|prostitut(?:e|ion))\b/i,
];

const failResult = (
  spectrumScore: number, reasonCodes: readonly string[], visualOk = true, domainOk = false,
): ModerationResult => ({
  passed: false, spectrumScore, domainOk, visualOk, reasonCodes: [...reasonCodes], userMessage: JADAS_QUALITY_GATE_MESSAGE,
});

export function fastPrefilterText(text: string): FastPrefilterResult {
  const normalized = text.replace(ZERO_WIDTH_RE, "").replace(/\s+/g, " ").trim();
  if (!normalized) return { blocked: false };
  if (HARD_BLOCK_PATTERNS.some((re) => re.test(normalized))) {
    return { blocked: true, spectrumScore: 10, domainOk: false, reasonCodes: ["safety_hard_block"] };
  }
  return { blocked: false };
}

function tryAdminClient(): SupabaseClient | null {
  try { return adminClient(); } catch { return null; }
}

function normalizeReasonCodes(codes: unknown): string[] {
  if (!Array.isArray(codes)) return [];
  return [...new Set(codes.filter((c): c is string => typeof c === "string" && c.trim().length > 0).map((c) => c.trim()))];
}

function decodeBase64Image(image: ModerateMediaImage): { bytes: Uint8Array; mimeType: string } | null {
  const mimeType = String(image.mimeType ?? "").trim().toLowerCase();
  if (!SUPPORTED_IMAGE_MIME_RE.test(mimeType)) return null;
  const stripped = String(image.dataBase64 ?? "").trim().replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
  if (!stripped || stripped.length % 4 !== 0 || !BASE64_BODY_RE.test(stripped)) return null;
  const bytes = new Uint8Array(Buffer.from(stripped, "base64"));
  return bytes.byteLength > 0 ? { bytes, mimeType } : null;
}

type RawModeration = { domainOk: boolean; visualOk?: boolean; spectrumScore: number; reasonCodes: string[] };

async function runModerationModel(
  payload: Parameters<typeof generateStructured>[0]["payload"], schema: Parameters<typeof generateStructured>[0]["schema"],
  explicitUserId: string | undefined, deps: ModerationDeps, requireVisual: boolean,
): Promise<RawModeration> {
  const generate = deps.generate ?? generateStructured;
  const userId = explicitUserId ?? deps.userId ?? FALLBACK_SYSTEM_USER_ID;
  const admin = (deps.admin ?? tryAdminClient()) as SupabaseClient;
  let raw: unknown;
  try {
    raw = await generate({ payload, userId, admin, schema, maxOutputTokens: SOCIAL_MODERATION_MAX_OUTPUT_TOKENS, temperature: 0 },
      deps.generateDeps);
  } catch (error) {
    if (error instanceof ModerationUnavailableError) throw error;
    throw new ModerationUnavailableError();
  }
  const p = raw as { domainOk?: unknown; visualOk?: unknown; spectrumScore?: unknown; reasonCodes?: unknown } | null;
  if (!p || typeof p.domainOk !== "boolean" || (requireVisual && typeof p.visualOk !== "boolean")
    || typeof p.spectrumScore !== "number" || !Number.isFinite(p.spectrumScore)) throw new ModerationUnavailableError();
  return {
    domainOk: p.domainOk, visualOk: requireVisual ? (p.visualOk as boolean) : true,
    spectrumScore: Math.max(0, Math.min(100, Math.round(p.spectrumScore))), reasonCodes: normalizeReasonCodes(p.reasonCodes),
  };
}

/** The model reads a limited text at a time, so a longer one goes in parts, cut between lines where it can be. */
function readableParts(text: string): string[] {
  const parts: string[] = [];
  for (let rest = text; rest;) {
    const line = rest.length > MAX_MODERATION_TEXT ? rest.lastIndexOf("\n", MAX_MODERATION_TEXT) : -1;
    const end = line > 0 ? line : MAX_MODERATION_TEXT;
    parts.push(rest.slice(0, end)); rest = rest.slice(end);
  }
  return parts.filter((part) => part.trim());
}

export async function moderateSocialText(args: ModerateTextArgs, deps: ModerationDeps = {}): Promise<ModerationResult> {
  if (!args.isAdultUser) return failResult(0, ["adult_only"]);
  const prefilter = fastPrefilterText(args.text);
  if (prefilter.blocked) return failResult(prefilter.spectrumScore, prefilter.reasonCodes);
  if (!args.text.trim()) return failResult(0, ["empty_text"]);

  const read = await Promise.all(readableParts(args.text).map((text) => runModerationModel(
    socialTextModerationPayload({ text, kind: args.kind, parentTopic: args.parentTopic }), socialTextModerationSchema, args.userId, deps, false)));
  const parsed = {
    domainOk: read.every((r) => r.domainOk), spectrumScore: Math.min(...read.map((r) => r.spectrumScore)), reasonCodes: [...new Set(read.flatMap((r) => r.reasonCodes))],
  };
  const passed = parsed.domainOk && parsed.spectrumScore >= JADAS_SPECTRUM_PASS_THRESHOLD;
  return passed
    ? { passed: true, spectrumScore: parsed.spectrumScore, domainOk: true, visualOk: true, reasonCodes: parsed.reasonCodes }
    : failResult(parsed.spectrumScore, parsed.reasonCodes, true, parsed.domainOk);
}

export async function moderateSocialMedia(args: ModerateMediaArgs, deps: ModerationDeps = {}): Promise<ModerationResult> {
  if (!args.isAdultUser) return failResult(0, ["adult_only"], false);
  if (!Array.isArray(args.images) || args.images.length === 0) return failResult(0, ["missing_media"], false);
  if (args.caption.trim()) {
    const prefilter = fastPrefilterText(args.caption);
    if (prefilter.blocked) return failResult(prefilter.spectrumScore, prefilter.reasonCodes, true);
  }
  const decoded = args.images.map(decodeBase64Image);
  if (decoded.some((m) => m === null)) return failResult(0, ["invalid_media"], false);

  let minScore = 100;
  let allDomainOk = true;
  let allVisualOk = true;
  const reasons = new Set<string>();
  for (const media of decoded) {
    if (!media) continue;
    const parsed = await runModerationModel(
      socialVisionModerationPayload({ caption: args.caption }, media), socialVisionModerationSchema, args.userId, deps, true);
    minScore = Math.min(minScore, parsed.spectrumScore);
    allDomainOk = allDomainOk && parsed.domainOk;
    allVisualOk = allVisualOk && (parsed.visualOk ?? false);
    for (const code of parsed.reasonCodes) reasons.add(code);
  }
  const reasonCodes = [...reasons];
  const passed = allDomainOk && allVisualOk && minScore >= JADAS_SPECTRUM_PASS_THRESHOLD;
  return passed
    ? { passed: true, spectrumScore: minScore, domainOk: true, visualOk: true, reasonCodes }
    : failResult(minScore, reasonCodes, allVisualOk, allDomainOk);
}
