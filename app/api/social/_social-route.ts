import { HttpError, type requireUser } from "@/lib/server/auth";
import {
  assertSocialProfileReady, requireAdultSocialUser, type AdultSocialContext, type SocialProfileRow,
} from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import { socialFreeTextEnabled } from "@/lib/social/launch";
import type { SocialProfilePublic } from "@/lib/social/types";

export { HttpError, requireUser } from "@/lib/server/auth";
export { readJson } from "@/lib/server/http";
export { enforceRateLimit } from "@/lib/server/ratelimit";
export { parseOptionalIsoBefore, socialJson } from "@/lib/server/social-http";
export { parseUuid } from "@/lib/server/validate";

export type IdContext = { params: Promise<{ id: string }> };
export type ReadySocialContext = AdultSocialContext & {
  publicProfileId: string; profile: SocialProfilePublic; profileRow: SocialProfileRow;
};
type Auth = Awaited<ReturnType<typeof requireUser>>;

export function assertFreeTextEnabled(): void {
  if (!socialFreeTextEnabled()) {
    throw new HttpError(403, "launch_restricted", "Free-text comments and direct messages are not enabled at launch.");
  }
}

export async function readySocial(req: Request, auth: Auth): Promise<ReadySocialContext> {
  const social = await requireAdultSocialUser(req, auth);
  assertSocialProfileReady(social);
  return social;
}

export async function socialRun(fn: () => Promise<unknown>, status = 200): Promise<Response> {
  try {
    const out = await fn();
    return out instanceof Response ? out : socialJson(out, { status });
  } catch (err) {
    return socialError(err);
  }
}
