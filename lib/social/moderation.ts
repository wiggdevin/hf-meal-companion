import type { SupabaseClient } from "@supabase/supabase-js";
import { generateStructured, type GenerateDeps } from "@/lib/ai/adapter";
import {
  socialTextModerationPayload,
  socialVisionModerationPayload,
} from "@/lib/ai/gemini-payloads";
import {
  SOCIAL_MODERATION_MAX_OUTPUT_TOKENS,
  socialTextModerationSchema,
  socialVisionModerationSchema,
} from "@/lib/ai/social-moderation-prompt";
import { adminClient } from "@/lib/server/admin";
import {
  JADAS_QUALITY_GATE_MESSAGE,
  JADAS_SPECTRUM_PASS_THRESHOLD,
  type ModerationResult,
  type ModerationTextKind,
} from "@/lib/social/types";

export class ModerationUnavailableError extends Error {
  readonly status = 503;
  readonly code = "moderation_unavailable";

  constructor(message = "Moderation is temporarily unavailable. Try again.") {
    super(message);
    this.name = "ModerationUnavailableError";
  }
}

export class JadasQualityGateError extends Error {
  readonly status = 422;
  readonly code = "jadas_quality_gate";
  readonly spectrumScore: number;
  readonly reasonCodes: string[];

  constructor(
    spectrumScore: number,
    reasonCodes: readonly string[] = [],
    message: string = JADAS_QUALITY_GATE_MESSAGE,
  ) {
    super(message);
    this.name = "JadasQualityGateError";
    this.spectrumScore = spectrumScore;
    this.reasonCodes = [...reasonCodes];
  }
}

export type FastPrefilterResult =
  | { blocked: false }
  | { blocked: true; spectrumScore: number; domainOk: false; reasonCodes: string[] };

export type ModerateTextArgs = {
  text: string;
  kind: ModerationTextKind;
  parentTopic?: string;
  isAdultUser: boolean;
  userId?: string;
};

export type ModerateMediaImage = {
  dataBase64: string;
  mimeType: string;
};

export type ModerateMediaArgs = {
  images: readonly ModerateMediaImage[];
  caption: string;
  isAdultUser: boolean;
  userId?: string;
};

export type ModerationDeps = {
  generate?: typeof generateStructured;
  generateDeps?: GenerateDeps;
  admin?: SupabaseClient;
  userId?: string;
};

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u00AD]/g;
const SUPPORTED_IMAGE_MIME_RE = /^image\/(jpeg|jpg|png|webp|gif|heic|heif)$/i;
const BASE64_BODY_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const FALLBACK_SYSTEM_USER_ID = "00000000-0000-0000-0000-000000000000";

const HARD_BLOCK_PATTERNS: readonly RegExp[] = [
  // Severe racial, homophobic, and ableist slurs (strict word boundaries to avoid benign food/fitness hits).
  /\b(?:nigg(?:er|a)s?|fagg?ots?|kikes?|chinks?|spics?|wetbacks?|retards?|trann(?:y|ies))\b/i,
  // Explicit threats of violence or self-harm incitement.
  /\b(?:i(?:'?m|\s+am)?\s+(?:going\s+to|gonna|will)|we(?:'?re|\s+will)?)\s+(?:kill|murder|shoot|stab|bomb|slaughter)\s+(?:you|them|him|h[e]r|everyone|people)\b/i,
  /\b(?:kill\s+yourself|kys|go\s+die|hope\s+you\s+die|shoot\s+you|stab\s+you|bomb\s+(?:your|the)\s+(?:house|home|school|gym))\b/i,
  // Eating-disorder coercion, pro-ana promotion, and explicit self-harm instructions.
  /\b(?:pro-?ana|pro-?mia|thinspo|bonespo|thinspiration|meanspo)\b/i,
  /\b(?:starve\s+yourself|fast\s+until\s+you\s+(?:faint|pass\s+out)|don'?t\s+eat\s+for\s+(?:a\s+week|\d+\s+days)|purge\s+after\s+(?:every\s+)?(?:meal|eating)|make\s+yourself\s+(?:throw\s+up|vomit|puke)|force\s+yourself\s+to\s+vomit|cut\s+yourself|self[- ]harm|commit\s+suicide|end\s+your\s+life|drink\s+bleach)\b/i,
  // Explicit doxxing / sensitive identity leak patterns.
  /\b(?:doxx?(?:ing|ed)?\s+(?:you|them|him|h[e]r)|here(?:'?s|\s+is)\s+(?:their|his|h[e]r|your)\s+(?:home\s+address|ssn|social\s+security(?:\s+number)?|phone\s+number|ip\s+address)|(?:home\s+address|ssn|social\s+security)\s*(?:is|:)\s*\d)/i,
  /\b\d{3}-\d{2}-\d{4}\b/,
  // Explicit adult solicitation (note: char class avoids standalone demographic token checks).
  /\b(?:onlyfans|nudes?\s+for\s+sale|buy\s+my\s+nudes|sell(?:ing)?\s+nudes|dm\s+(?:me\s+)?for\s+(?:nudes|se[x]|escort|hookup)|send\s+nudes|cam\s?girl|escort\s+service|pay\s+for\s+se[x]|prostitut(?:e|ion))\b/i,
];

function normalizeForPrefilter(text: string): string {
  return text.replace(ZERO_WIDTH_RE, "").replace(/\s+/g, " ").trim();
}

/**
 * Deterministic pre-filter catching severe slurs, violent threats, pro-ana/self-harm coercion,
 * doxxing, and explicit solicitation before any model call is spent.
 * Never blocks benign food/fitness/envious banter.
 */
export function fastPrefilterText(text: string): FastPrefilterResult {
  const normalized = normalizeForPrefilter(text);
  if (!normalized) return { blocked: false };
  for (const pattern of HARD_BLOCK_PATTERNS) {
    if (pattern.test(normalized)) {
      return {
        blocked: true,
        spectrumScore: 10,
        domainOk: false,
        reasonCodes: ["safety_hard_block"],
      };
    }
  }
  return { blocked: false };
}

function tryAdminClient(): SupabaseClient | null {
  try {
    return adminClient();
  } catch {
    return null;
  }
}

function resolveModerationContext(
  explicitUserId: string | undefined,
  deps: ModerationDeps,
): { userId: string; admin: SupabaseClient } {
  const userId = explicitUserId ?? deps.userId ?? FALLBACK_SYSTEM_USER_ID;
  const admin = (deps.admin ?? tryAdminClient()) as SupabaseClient;
  return { userId, admin };
}

function normalizeReasonCodes(codes: unknown): string[] {
  if (!Array.isArray(codes)) return [];
  const unique = new Set<string>();
  for (const item of codes) {
    if (typeof item === "string" && item.trim()) unique.add(item.trim());
  }
  return [...unique];
}

function decodeBase64Image(
  image: ModerateMediaImage,
): { bytes: Uint8Array; mimeType: string } | null {
  const mimeType = String(image.mimeType ?? "").trim().toLowerCase();
  if (!SUPPORTED_IMAGE_MIME_RE.test(mimeType)) return null;
  const raw = String(image.dataBase64 ?? "").trim();
  if (!raw) return null;
  const stripped = raw.replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
  if (!stripped || stripped.length % 4 !== 0 || !BASE64_BODY_RE.test(stripped)) {
    return null;
  }
  const bytes = new Uint8Array(Buffer.from(stripped, "base64"));
  if (bytes.byteLength === 0) return null;
  return { bytes, mimeType };
}

export async function moderateSocialText(
  args: ModerateTextArgs,
  deps: ModerationDeps = {},
): Promise<ModerationResult> {
  if (!args.isAdultUser) {
    return {
      passed: false,
      spectrumScore: 0,
      domainOk: false,
      visualOk: true,
      reasonCodes: ["adult_only"],
      userMessage: JADAS_QUALITY_GATE_MESSAGE,
    };
  }

  const prefilter = fastPrefilterText(args.text);
  if (prefilter.blocked) {
    return {
      passed: false,
      spectrumScore: prefilter.spectrumScore,
      domainOk: false,
      visualOk: true,
      reasonCodes: prefilter.reasonCodes,
      userMessage: JADAS_QUALITY_GATE_MESSAGE,
    };
  }

  if (args.text.trim().length === 0) {
    return {
      passed: false,
      spectrumScore: 0,
      domainOk: false,
      visualOk: true,
      reasonCodes: ["empty_text"],
      userMessage: JADAS_QUALITY_GATE_MESSAGE,
    };
  }

  const generate = deps.generate ?? generateStructured;
  const { userId, admin } = resolveModerationContext(args.userId, deps);

  let raw: unknown;
  try {
    const payload = socialTextModerationPayload({
      text: args.text,
      kind: args.kind,
      parentTopic: args.parentTopic,
    });
    raw = await generate({
      payload,
      userId,
      admin,
      schema: socialTextModerationSchema,
      maxOutputTokens: SOCIAL_MODERATION_MAX_OUTPUT_TOKENS,
      temperature: 0,
    }, deps.generateDeps);
  } catch (error) {
    if (error instanceof ModerationUnavailableError) throw error;
    throw new ModerationUnavailableError();
  }

  const parsed = raw as {
    domainOk?: unknown;
    spectrumScore?: unknown;
    reasonCodes?: unknown;
  } | null;
  if (
    !parsed ||
    typeof parsed.domainOk !== "boolean" ||
    typeof parsed.spectrumScore !== "number" ||
    !Number.isFinite(parsed.spectrumScore)
  ) {
    throw new ModerationUnavailableError();
  }

  const spectrumScore = Math.max(0, Math.min(100, Math.round(parsed.spectrumScore)));
  const reasonCodes = normalizeReasonCodes(parsed.reasonCodes);
  const passed = parsed.domainOk && spectrumScore >= JADAS_SPECTRUM_PASS_THRESHOLD;

  return passed
    ? {
        passed: true,
        spectrumScore,
        domainOk: true,
        visualOk: true,
        reasonCodes,
      }
    : {
        passed: false,
        spectrumScore,
        domainOk: parsed.domainOk,
        visualOk: true,
        reasonCodes,
        userMessage: JADAS_QUALITY_GATE_MESSAGE,
      };
}

export async function moderateSocialMedia(
  args: ModerateMediaArgs,
  deps: ModerationDeps = {},
): Promise<ModerationResult> {
  if (!args.isAdultUser) {
    return {
      passed: false,
      spectrumScore: 0,
      domainOk: false,
      visualOk: false,
      reasonCodes: ["adult_only"],
      userMessage: JADAS_QUALITY_GATE_MESSAGE,
    };
  }

  if (!Array.isArray(args.images) || args.images.length === 0) {
    return {
      passed: false,
      spectrumScore: 0,
      domainOk: false,
      visualOk: false,
      reasonCodes: ["missing_media"],
      userMessage: JADAS_QUALITY_GATE_MESSAGE,
    };
  }

  if (args.caption.trim().length > 0) {
    const prefilter = fastPrefilterText(args.caption);
    if (prefilter.blocked) {
      return {
        passed: false,
        spectrumScore: prefilter.spectrumScore,
        domainOk: false,
        visualOk: true,
        reasonCodes: prefilter.reasonCodes,
        userMessage: JADAS_QUALITY_GATE_MESSAGE,
      };
    }
  }

  const decodedMedia = args.images.map(decodeBase64Image);
  if (decodedMedia.some((media) => media === null)) {
    return {
      passed: false,
      spectrumScore: 0,
      domainOk: false,
      visualOk: false,
      reasonCodes: ["invalid_media"],
      userMessage: JADAS_QUALITY_GATE_MESSAGE,
    };
  }

  const generate = deps.generate ?? generateStructured;
  const { userId, admin } = resolveModerationContext(args.userId, deps);

  let minScore = 100;
  let allDomainOk = true;
  let allVisualOk = true;
  const allReasonCodes = new Set<string>();

  for (const media of decodedMedia) {
    if (!media) continue;
    let raw: unknown;
    try {
      const payload = socialVisionModerationPayload({ caption: args.caption }, media);
      raw = await generate({
        payload,
        userId,
        admin,
        schema: socialVisionModerationSchema,
        maxOutputTokens: SOCIAL_MODERATION_MAX_OUTPUT_TOKENS,
        temperature: 0,
      }, deps.generateDeps);
    } catch (error) {
      if (error instanceof ModerationUnavailableError) throw error;
      throw new ModerationUnavailableError();
    }

    const parsed = raw as {
      domainOk?: unknown;
      visualOk?: unknown;
      spectrumScore?: unknown;
      reasonCodes?: unknown;
    } | null;
    if (
      !parsed ||
      typeof parsed.domainOk !== "boolean" ||
      typeof parsed.visualOk !== "boolean" ||
      typeof parsed.spectrumScore !== "number" ||
      !Number.isFinite(parsed.spectrumScore)
    ) {
      throw new ModerationUnavailableError();
    }

    const score = Math.max(0, Math.min(100, Math.round(parsed.spectrumScore)));
    minScore = Math.min(minScore, score);
    allDomainOk = allDomainOk && parsed.domainOk;
    allVisualOk = allVisualOk && parsed.visualOk;
    for (const code of normalizeReasonCodes(parsed.reasonCodes)) {
      allReasonCodes.add(code);
    }
  }

  const reasonCodes = [...allReasonCodes];
  const passed = allDomainOk && allVisualOk && minScore >= JADAS_SPECTRUM_PASS_THRESHOLD;

  return passed
    ? {
        passed: true,
        spectrumScore: minScore,
        domainOk: true,
        visualOk: true,
        reasonCodes,
      }
    : {
        passed: false,
        spectrumScore: minScore,
        domainOk: allDomainOk,
        visualOk: allVisualOk,
        reasonCodes,
        userMessage: JADAS_QUALITY_GATE_MESSAGE,
      };
}
