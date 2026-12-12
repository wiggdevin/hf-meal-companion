import { HttpError } from "@/lib/server/auth";
import { jsonError } from "@/lib/server/http";
import { SocialAdultRequiredError } from "@/lib/social/adult";
import { JadasQualityGateError, ModerationUnavailableError } from "@/lib/social/moderation";
import { JADAS_QUALITY_GATE_MESSAGE } from "@/lib/social/types";

const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export function parseOptionalIsoBefore(raw: string | null): string | undefined {
  if (raw === null) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!ISO_TIMESTAMP_RE.test(trimmed) || !Number.isFinite(Date.parse(trimmed))) {
    throw new HttpError(400, "invalid_before", "before must be an ISO-8601 timestamp.");
  }
  return trimmed;
}

export const SOCIAL_NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export function socialJson(body: unknown, init?: ResponseInit): Response {
  const headers = new Headers(init?.headers);
  headers.set("Cache-Control", "no-store");
  return Response.json(body, { ...init, headers });
}

export function socialError(err: unknown): Response {
  if (err instanceof JadasQualityGateError) {
    return socialJson(
      {
        error: "jadas_quality_gate",
        message: JADAS_QUALITY_GATE_MESSAGE,
        spectrumScore: err.spectrumScore,
        reasonCodes: err.reasonCodes,
      },
      { status: 422 },
    );
  }
  if (err instanceof ModerationUnavailableError) {
    return socialJson(
      {
        error: "moderation_unavailable",
        message: err.message,
      },
      { status: 503 },
    );
  }
  if (err instanceof SocialAdultRequiredError) {
    return socialJson(
      {
        error: "adult_required",
        message: err.message,
      },
      { status: 403 },
    );
  }

  const res = jsonError(err);
  const headers = new Headers(res.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}
