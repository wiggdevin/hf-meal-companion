/** What the person who acts on Community reports sees and does. Named accounts only (SOCIAL_REVIEWER_USER_IDS). A decision
 *  hides something and never deletes it, so each one can be taken back. Who reported is never shown. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { fail404, mimeOfPath, mustData, mustOk, signSocialMediaUrl, soc, socAll, socByKeys } from "@/lib/server/social-store";
import type { ModerationReportReason, ModerationReportStatus, ModerationReportTargetKind, ReviewAction, ReviewItem,
  ReviewList } from "@/lib/social/types";

type Kind = ModerationReportTargetKind;
type Target = { targetKind: Kind; targetId: string };
type Report = { target_kind: Kind; target_id: string; reason: ModerationReportReason; detail: string | null;
  status: ModerationReportStatus; created_at: string };
type Person = { public_profile_id: string; user_id: string; handle: string; display_name: string; is_active: boolean };
/** The reported thing in one shape. `up`: people can see it; null: there is nothing to take down or put back. */
type Thing = { ownerId: string; title: string; text: string; up: boolean | null; media: string | null; poster: string | null };
type Place = { table: string; id: string; owner: string; cols: string; title: string; hide?: { column: string; up: unknown; down: unknown } };

export const REVIEW_PAGE = 30;
const OPEN: ModerationReportStatus[] = ["open", "reviewing"];
const CLOSED: ModerationReportStatus[] = ["resolved", "dismissed"];
const PERSON_COLS = "public_profile_id,user_id,handle,display_name,is_active";
const REASONS: Record<ModerationReportReason, string> = {
  minor_safety: "Minor safety", harassment: "Harassment", unsafe_diet_advice: "Unsafe diet advice",
  impersonation: "Impersonation", spam: "Spam or scam", other: "Other",
};
/** Where each kind lives, who made it, and the one column that hides it. */
const PLACES: Record<Kind, Place> = {
  post: { table: "posts", id: "id", owner: "author_profile_id", cols: "caption,tags,recipe_payload,media_path,poster_path,status", title: "Post",
    hide: { column: "status", up: "published", down: "rejected" } },
  comment: { table: "comments", id: "id", owner: "author_profile_id", cols: "body,status", title: "Comment",
    hide: { column: "status", up: "published", down: "removed" } },
  club: { table: "clubs", id: "id", owner: "creator_profile_id", cols: "name,description,is_active", title: "Club",
    hide: { column: "is_active", up: true, down: false } },
  message: { table: "messages", id: "id", owner: "sender_profile_id", cols: "body", title: "Message" },
  profile: { table: "profiles", id: "public_profile_id", owner: "public_profile_id", cols: "display_name,bio", title: "Profile" },
};
const keyOf = (t: Target) => `${t.targetKind}:${t.targetId}`;
const words = (v: unknown) => (typeof v === "string" ? v : "");
/** Everything a reader of the post can read, for the reviewer to judge. */
const recipeWords = (v: unknown): string[] => {
  const { title, ingredients, steps } = (v ?? {}) as { title?: string; ingredients?: { name?: string }[]; steps?: string[] };
  return [words(title), Array.isArray(ingredients) ? ingredients.map((i) => words(i?.name)).join(", ") : "", ...(Array.isArray(steps) ? steps.map(words) : [])];
};
const pathOf = (v: unknown) => (typeof v === "string" && v ? v : null);

export const isSocialReviewer = (userId: string, env: { SOCIAL_REVIEWER_USER_IDS?: string; NODE_ENV?: string } = process.env): boolean =>
  (env.SOCIAL_REVIEWER_USER_IDS ?? "").split(",").some((id) => id.trim() === userId);
export function assertSocialReviewer(userId: string): void {
  if (!isSocialReviewer(userId)) throw new HttpError(404, "not_found", "There is nothing here.");
}
const readReports = (admin: SupabaseClient, statuses: ModerationReportStatus[]) =>
  socAll<Report>(admin, "moderation_reports", (q) => q.select("id,target_kind,target_id,reason,detail,status,created_at")
    .in("status", statuses).order("created_at", { ascending: false }).order("id"), "Could not load reports.");

async function readThings(admin: SupabaseClient, targets: readonly Target[]): Promise<Map<string, Thing>> {
  const things = new Map<string, Thing>();
  await Promise.all((Object.keys(PLACES) as Kind[]).map(async (kind) => {
    const { table, id, owner, cols, title, hide } = PLACES[kind];
    const ids = targets.filter((t) => t.targetKind === kind).map((t) => t.targetId);
    const rows = await socByKeys<Record<string, unknown>>(admin, table, ids,
      (q, b) => q.select([...new Set([id, owner])].join(",") + `,${cols}`).in(id, b) as never, "Could not load what was reported.");
    for (const r of rows) {
      const state = hide && r[hide.column];
      things.set(`${kind}:${String(r[id])}`, {
        ownerId: String(r[owner]), title, media: pathOf(r.media_path), poster: pathOf(r.poster_path),
        text: [r.name, r.display_name, r.caption, r.body, r.description, r.bio, ...recipeWords(r.recipe_payload),
          (Array.isArray(r.tags) ? r.tags : []).map((t) => `#${t}`).join(" ")].map(words).filter(Boolean).join("\n"),
        up: hide && state === hide.up ? true : hide && state === hide.down ? false : null,
      });
    }
  }));
  return things;
}
async function readPeople(admin: SupabaseClient, ids: readonly string[]): Promise<Map<string, Person>> {
  const rows = await socByKeys<Person>(admin, "profiles", [...new Set(ids)],
    (q, b) => q.select(PERSON_COLS).in("public_profile_id", b), "Could not load the people behind the reports.");
  return new Map(rows.map((r) => [r.public_profile_id, r]));
}

/** One entry for each reported thing. Open ones: a child's safety first, then the most reports, then the longest wait. */
export async function listReports(admin: SupabaseClient, reviewerId: string, closed: boolean): Promise<ReviewList> {
  const groups = new Map<string, Target & { reports: Report[] }>();
  for (const r of await readReports(admin, closed ? CLOSED : OPEN)) {
    const target = { targetKind: r.target_kind, targetId: r.target_id }, was = groups.get(keyOf(target));
    groups.set(keyOf(target), { ...target, reports: [...(was?.reports ?? []), r] });
  }
  const all = [...groups.values()];
  const urgent = (g: { reports: Report[] }) => Number(g.reports.some((r) => r.reason === "minor_safety"));
  const since = (g: { reports: Report[] }) => g.reports.at(-1)?.created_at ?? "";
  if (!closed) all.sort((a, b) => urgent(b) - urgent(a) || b.reports.length - a.reports.length || since(a).localeCompare(since(b)));
  const page = all.slice(0, REVIEW_PAGE), things = await readThings(admin, page);
  const people = await readPeople(admin, [...things.values()].map((t) => t.ownerId));
  const items = await Promise.all(page.map(async ({ targetKind, targetId, reports }): Promise<ReviewItem> => {
    const place = PLACES[targetKind], thing = things.get(`${targetKind}:${targetId}`), person = thing && people.get(thing.ownerId);
    const [mediaUrl, posterUrl] = await Promise.all([thing?.media, thing?.poster].map((path) => signSocialMediaUrl(admin, path, true)));
    return {
      targetKind, targetId, title: place.title, text: thing?.text ?? "", mediaUrl, posterUrl,
      mediaIsVideo: mimeOfPath(thing?.media ?? "").startsWith("video/"),
      up: thing?.up ?? null, gone: !thing || (Boolean(place.hide) && thing.up === null),
      person: person ? { handle: person.handle, name: person.display_name, active: person.is_active, you: person.user_id === reviewerId } : null,
      reports: reports.map((r) => ({ reason: REASONS[r.reason] ?? REASONS.other, detail: r.detail ?? "", at: r.created_at })),
    };
  }));
  return { items, total: all.length };
}
/** For the reviewer's own profile page. Null when it cannot be read, so a failure never looks like "nothing waits". */
export async function countOpenReports(admin: SupabaseClient): Promise<number | null> {
  try { return new Set((await readReports(admin, OPEN)).map((r) => `${r.target_kind}:${r.target_id}`)).size; } catch { return null; }
}

/** `remove` and `suspend` hide, `restore` and `readmit` show again, `keep` closes the reports and changes nothing else. The
 *  reports close last, so a decision that failed half way still waits and can be sent again. */
export async function decideReport(admin: SupabaseClient, reviewerId: string, input: Target & { action: ReviewAction }): Promise<void> {
  const { targetKind, targetId, action } = input, { table, id, hide } = PLACES[targetKind];
  const reported = (await mustData(soc(admin, "moderation_reports").select("reason").eq("target_kind", targetKind)
    .eq("target_id", targetId).limit(50), "Could not load reports.") ?? []) as { reason: string }[];
  if (!reported.length) throw fail404("not_found", "Nobody reported this.");
  const thing = (await readThings(admin, [input])).get(keyOf(input));
  const person = thing && (await readPeople(admin, [thing.ownerId])).get(thing.ownerId);
  if (person?.user_id === reviewerId) throw new HttpError(403, "own_report", "This is about you. Another reviewer has to decide.");
  if ((action === "remove" || action === "restore") && !hide) throw new HttpError(400, "bad_request", "That does not fit this report.");
  if (action !== "keep" && (!thing || !person)) throw fail404("report_target_not_found", "It is no longer there.");
  const now = new Date().toISOString(), hides = action === "remove" || action === "suspend";
  if (hide && (hides || action === "restore")) {
    // Only from shown to hidden and back. What its author took down stays down.
    await mustOk(soc(admin, table).update({ [hide.column]: hides ? hide.down : hide.up, ...(targetKind !== "comment" && { updated_at: now }) })
      .eq(id, targetId).eq(hide.column, hides ? hide.up : hide.down), "Could not save the decision.");
  }
  if (thing && (action === "suspend" || action === "readmit")) {
    await mustOk(soc(admin, "profiles").update({ is_active: action === "readmit", updated_at: now })
      .eq("public_profile_id", thing.ownerId), "Could not save the decision.");
  }
  // The table of the automatic checks holds this record too. It has no kind for a club, so a club is written on its creator.
  const club = targetKind === "club";
  await mustOk(soc(admin, "moderation_audit").insert({
    subject_type: club ? "profile" : targetKind, subject_id: club ? thing?.ownerId ?? targetId : targetId,
    spectrum_score: null, passed: !hides, domain_ok: !hides, visual_ok: !hides, policy_version: "review-1",
    reason_codes: [`review:${action}`, ...(club ? [`club:${targetId}`] : []), `by:${reviewerId}`,
      ...new Set(reported.map((r) => `reported:${r.reason}`))],
  }), "Could not save the record of this decision.");
  if (action === "restore" || action === "readmit") return;
  await mustOk(soc(admin, "moderation_reports").update({ status: action === "keep" ? "dismissed" : "resolved" })
    .eq("target_kind", targetKind).eq("target_id", targetId).in("status", OPEN), "Could not close the reports.");
}
