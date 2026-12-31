import { assertSocialProfileReady, requireAdultSocialUser } from "@/lib/server/social-auth";
import { readClubPage } from "@/lib/server/social-clubs";
import { isPostList, listMarkedPosts, listPostsOf } from "@/lib/server/social-lists";
import { withRuleChecks } from "@/lib/server/social-rule-check";
import { listFeedPosts } from "@/lib/server/social-store";
import { parseLimit } from "@/lib/server/validate";
import { isDiscoverPick } from "@/lib/social/discover";
import { decodeCursor } from "@/lib/social/ranker";
import type { SocialPostView } from "@/lib/social/types";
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
  const cursor = sp.get("cursor") || undefined, limit = parseLimit(sp.get("limit"), { max: 50, fallback: 20 });
  const checked = async <P extends { items: SocialPostView[] }>(page: P): Promise<P> =>
    ({ ...page, items: await withRuleChecks(social.client, social.userId, page.items) });
  const author = clean(sp.get("author"), 40);
  if (author) return checked(await listPostsOf(social.admin, social.publicProfileId, author, { cursor, limit }));
  const club = clean(sp.get("club"), 48)?.toLowerCase();
  if (club) return checked(await readClubPage(social.admin, social.publicProfileId, club, { cursor, limit }, social.userId));
  const list = sp.get("list");
  if (list !== null) {
    if (!isPostList(list)) throw new HttpError(400, "invalid_list", "list must be saved, liked, or hidden.");
    return checked(await listMarkedPosts(social.admin, social.publicProfileId, list, { cursor, limit }));
  }
  if (cursor !== undefined && !decodeCursor(cursor)) throw new HttpError(400, "invalid_cursor", "Invalid feed cursor.");
  const pick = sp.get("pick"), sort = sp.get("sort");
  if (pick !== null && !isDiscoverPick(pick)) throw new HttpError(400, "invalid_pick", "pick must be high_protein, quick, or routines.");
  if (sort !== null && sort !== "price") throw new HttpError(400, "invalid_sort", "sort must be price.");
  const maxCost = sp.get("maxCostCents");
  if (maxCost !== null && !/^\d{1,5}$/.test(maxCost)) throw new HttpError(400, "invalid_price", "maxCostCents must be a whole number of cents.");
  return checked(await listFeedPosts(social.admin, social, {
    filter: filter as "for_you" | "following" | "sweet" | "salty",
    city: clean(sp.get("city"), 60), circle: clean(sp.get("circle"), 64), tag: clean(sp.get("tag"), 32),
    maxCostCents: maxCost === null ? undefined : Number(maxCost),
    q: clean(sp.get("q"), 60), pick: pick ?? undefined, sort: sort ?? undefined,
    cursor, limit,
  }));
});
