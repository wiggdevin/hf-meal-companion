import { assertSocialProfileReady, requireAdultSocialUser } from "@/lib/server/social-auth";
import { listFeedPosts } from "@/lib/server/social-store";
import { parseLimit } from "@/lib/server/validate";
import { decodeCursor } from "@/lib/social/ranker";
import { enforceRateLimit, HttpError, requireUser, socialRun } from "../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_FILTERS = new Set(["for_you", "following", "sweet", "salty"]);
const clean = (raw: string | null, max = 120): string | undefined => raw?.trim().slice(0, max) || undefined;

export const GET = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:feed:${auth.userId}`, 60, 60);
  const social = await requireAdultSocialUser(req, auth);
  assertSocialProfileReady(social);
  const sp = new URL(req.url).searchParams;
  const filter = clean(sp.get("filter"), 24) ?? "for_you";
  if (!ALLOWED_FILTERS.has(filter)) throw new HttpError(400, "invalid_filter", "filter must be for_you, following, sweet, or salty.");
  const cursor = sp.get("cursor") || undefined;
  if (cursor !== undefined && !decodeCursor(cursor)) throw new HttpError(400, "invalid_cursor", "Invalid feed cursor.");
  return listFeedPosts(social.admin, social, {
    filter: filter as "for_you" | "following" | "sweet" | "salty",
    city: clean(sp.get("city"), 60), circle: clean(sp.get("circle"), 64), tag: clean(sp.get("tag"), 32),
    cursor, limit: parseLimit(sp.get("limit"), { max: 50, fallback: 20 }),
  });
});
