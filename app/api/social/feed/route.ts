import { HttpError, requireUser } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertSocialProfileReady, requireAdultSocialUser } from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import { listFeedPosts } from "@/lib/server/social-store";
import { parseLimit } from "@/lib/server/validate";
import { decodeCursor } from "@/lib/social/ranker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_FILTERS = new Set(["for_you", "following", "sweet", "salty"]);

function cleanQueryParam(raw: string | null, maxLen = 120): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

export async function GET(req: Request): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:feed:${auth.userId}`, 60, 60);

    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const url = new URL(req.url);
    const rawFilter = cleanQueryParam(url.searchParams.get("filter"), 24) ?? "for_you";
    if (!ALLOWED_FILTERS.has(rawFilter)) {
      throw new HttpError(400, "invalid_filter", "filter must be for_you, following, sweet, or salty.");
    }

    const filter = rawFilter as "for_you" | "following" | "sweet" | "salty";
    const city = cleanQueryParam(url.searchParams.get("city"), 60);
    const circle = cleanQueryParam(url.searchParams.get("circle"), 64);
    const tag = cleanQueryParam(url.searchParams.get("tag"), 32);
    const rawCursor = url.searchParams.get("cursor");
    const cursor = rawCursor !== null && rawCursor.length > 0 ? rawCursor : undefined;
    if (cursor !== undefined && !decodeCursor(cursor)) {
      throw new HttpError(400, "invalid_cursor", "Invalid feed cursor.");
    }
    const limit = parseLimit(url.searchParams.get("limit"), { max: 50, fallback: 20 });

    const feed = await listFeedPosts(social.admin, social, {
      filter,
      city,
      circle,
      tag,
      cursor,
      limit,
    });

    return socialJson(feed);
  } catch (err) {
    return socialError(err);
  }
}
