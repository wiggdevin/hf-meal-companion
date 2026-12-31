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
  created_at: string };
type Decision = { subject_type: string; subject_id: string; reason_codes: string[] | null; created_at: string };
type Group = Target & { reports: { reason: string; detail: string; at: string }[]; urgent?: boolean; decided?: ReviewItem["decided"] };
type Person = { public_profile_id: string; user_id: string; handle: string; display_name: string; is_active: boolean };
/** The reported thing in one shape. `up`: people can see it; null: there is nothing to take down or put back. */
type Thing = { ownerId: string; title: string; text: string; up: boolean | null; media: string | null; poster: string | null };
type Place = { table: string; id: string; owner: string; cols: string; title: string; hide?: { column: string; up: unknown; down: unknown } };

export const REVIEW_PAGE = 30, REVIEW_MOST = 300;
const POLICY = "review-1";
const OPEN: ModerationReportStatus[] = ["open", "reviewing"];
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
  (env.SOCIAL_REVIEWER_USER_IDS ?? "").split(",").some((id) => id.trim().toLowerCase() === userId.toLowerCase());
export function assertSocialReviewer(userId: string): void {
  if (!isSocialReviewer(userId)) throw new HttpError(404, "not_found", "There is nothing here.");
}
const readOpen = (admin: SupabaseClient) =>
  socAll<Report>(admin, "moderation_reports", (q) => q.select("id,target_kind,target_id,reason,detail,created_at")
    .in("status", OPEN).order("created_at", { ascending: false }).order("id"), "Could not load reports.");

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

/** What waits: a child's safety first, then the most reports, then the longest wait. */
async function openGroups(admin: SupabaseClient): Promise<Group[]> {
  const groups = new Map<string, Group & { reports: Group["reports"] }>();
  for (const r of await readOpen(admin)) {
    const target = { targetKind: r.target_kind, targetId: r.target_id }, was = groups.get(keyOf(target));
    groups.set(keyOf(target), { ...target, urgent: was?.urgent || r.reason === "minor_safety",
      reports: [...(was?.reports ?? []), { reason: REASONS[r.reason] ?? REASONS.other, detail: r.detail ?? "", at: r.created_at }] });
  }
  const since = (g: Group) => g.reports.at(-1)?.at ?? "";
  return [...groups.values()].sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.reports.length - a.reports.length || since(a).localeCompare(since(b)));
}
/** The record of a decision names a club on its creator: that table has no kind for a club. */
const decidedOn = (d: Decision): Target => {
  const club = d.reason_codes?.find((code) => code.startsWith("club:"));
  return club ? { targetKind: "club", targetId: club.slice(5) } : { targetKind: d.subject_type as Kind, targetId: d.subject_id };
};
/** What was decided, the newest first and each thing once. Read from the record, so it is there after the reports are gone. */
async function decidedGroups(admin: SupabaseClient): Promise<Group[]> {
  const groups = new Map<string, Group>();
  for (const d of await socAll<Decision>(admin, "moderation_audit", (q) => q.select("id,subject_type,subject_id,reason_codes,created_at")
    .eq("policy_version", POLICY).order("created_at", { ascending: false }).order("id"), "Could not load the decisions.")) {
    const target = decidedOn(d), codes = d.reason_codes ?? [], key = keyOf(target);
    if (groups.has(key)) continue;
    const reasons = codes.filter((c) => c.startsWith("reported:")).map((c) => REASONS[c.slice(9) as ModerationReportReason] ?? REASONS.other);
    groups.set(key, { ...target, reports: reasons.map((reason) => ({ reason, detail: "", at: d.created_at })),
      decided: { action: (codes.find((c) => c.startsWith("review:")) ?? "review:keep").slice(7) as ReviewAction, at: d.created_at } });
  }
  return [...groups.values()];
}
/** One entry for each reported thing. */
export async function listReports(admin: SupabaseClient, reviewerId: string, closed: boolean, take = REVIEW_PAGE): Promise<ReviewList> {
  const all = await (closed ? decidedGroups : openGroups)(admin);
  const page = all.slice(0, Math.min(Math.max(take, REVIEW_PAGE), REVIEW_MOST)), things = await readThings(admin, page);
  const people = await readPeople(admin, [...things.values()].map((t) => t.ownerId));
  const items = await Promise.all(page.map(async ({ targetKind, targetId, reports, urgent, decided }): Promise<ReviewItem> => {
    const place = PLACES[targetKind], thing = things.get(keyOf({ targetKind, targetId })), person = thing && people.get(thing.ownerId);
    const [mediaUrl, posterUrl] = await Promise.all([thing?.media, thing?.poster].map((path) => signSocialMediaUrl(admin, path, true)));
    const you = person?.user_id === reviewerId;
    return {
      targetKind, targetId, title: place.title, text: thing?.text ?? "", mediaUrl, posterUrl, urgent: urgent === true, ...(decided && { decided }),
      media: !thing?.media ? null : mimeOfPath(thing.media).startsWith("video/") ? "video" : "photo",
      up: thing?.up ?? null, gone: !thing || (Boolean(place.hide) && thing.up === null),
      person: person ? { handle: person.handle, name: person.display_name, active: person.is_active, you } : null,
      // The words of a report can give away who wrote it, so the person they are about does not read them.
      reports: you ? reports.map((r) => ({ ...r, detail: "" })) : reports,
    };
  }));
  return { items, total: all.length };
}
/** For the reviewer's own profile page. Null when it cannot be read, so a failure never looks like "nothing waits". */
export async function countOpenReports(admin: SupabaseClient): Promise<number | null> {
  try { return new Set((await readOpen(admin)).map((r) => `${r.target_kind}:${r.target_id}`)).size; } catch { return null; }
}

/** Why the thing was reported. Only what somebody reported can be decided; an undo also goes by the record, which outlives the reports. */
async function readReasons(admin: SupabaseClient, target: Target, undo: boolean, ownerId: string | undefined): Promise<string[]> {
  const rows = (await mustData(soc(admin, "moderation_reports").select("reason").eq("target_kind", target.targetKind)
    .eq("target_id", target.targetId).limit(50), "Could not load reports.") ?? []) as { reason: string }[];
  if (rows.length || !undo) return [...new Set(rows.map((r) => `reported:${r.reason}`))];
  const club = target.targetKind === "club";
  const past = (await mustData(soc(admin, "moderation_audit").select("subject_type,subject_id,reason_codes,created_at").eq("policy_version", POLICY)
    .eq("subject_type", club ? "profile" : target.targetKind).eq("subject_id", club ? ownerId ?? "" : target.targetId)
    .order("created_at", { ascending: false }).limit(50), "Could not load the decisions.") ?? []) as Decision[];
  return past.find((d) => keyOf(decidedOn(d)) === keyOf(target))?.reason_codes?.filter((c) => c.startsWith("reported:")) ?? [];
}
const changed = () => new HttpError(409, "report_changed", "This changed in the meantime. Look at it again.");

/** `remove` and `suspend` hide, `restore` and `readmit` show again, `keep` changes nothing but the reports. The reports close last,
 *  so a decision that failed half way still waits and can be sent again. `seen` is the newest report on the reviewer's screen:
 *  one that came in later stays open. */
export async function decideReport(admin: SupabaseClient, reviewerId: string, input: Target & { action: ReviewAction; seen?: string }): Promise<void> {
  const { targetKind, targetId, action } = input, { table, id, hide } = PLACES[targetKind];
  const undo = action === "restore" || action === "readmit", hides = action === "remove" || action === "suspend";
  const thing = (await readThings(admin, [input])).get(keyOf(input));
  const person = thing && (await readPeople(admin, [thing.ownerId])).get(thing.ownerId);
  const reasons = await readReasons(admin, input, undo, thing?.ownerId);
  if (!reasons.length) throw fail404("not_found", "Nobody reported this.");
  if (person?.user_id === reviewerId) throw new HttpError(403, "own_report", "This is about you. Another reviewer has to decide.");
  if ((action === "remove" || action === "restore") && !hide) throw new HttpError(400, "bad_request", "That does not fit this report.");
  if (action !== "keep" && (!thing || !person)) throw fail404("report_target_not_found", "It is no longer there.");
  // "It is fine" about something that is hidden would close the reports and leave it hidden.
  if (action === "keep" && (thing?.up === false || (!hide && person?.is_active === false))) throw changed();
  const now = new Date().toISOString();
  if (hide && (hides || action === "restore")) {
    // Only from shown to hidden and back. What its author took down stays down.
    // The date of a post stays: it says when its author last changed it, and a decision is not a change of the text.
    const moved = await mustData(soc(admin, table).update({ [hide.column]: hides ? hide.down : hide.up, ...(targetKind === "club" && { updated_at: now }) })
      .eq(id, targetId).eq(hide.column, hides ? hide.up : hide.down).select(id) as never, "Could not save the decision.") as unknown[] | null;
    if (action === "restore" && !moved?.length && thing?.up !== true) throw changed();
  }
  if (thing && (action === "suspend" || action === "readmit")) {
    await mustOk(soc(admin, "profiles").update({ is_active: action === "readmit", updated_at: now })
      .eq("public_profile_id", thing.ownerId), "Could not save the decision.");
  }
  const club = targetKind === "club";
  await mustOk(soc(admin, "moderation_audit").insert({
    subject_type: club ? "profile" : targetKind, subject_id: club ? thing?.ownerId ?? targetId : targetId, created_at: now,
    spectrum_score: null, passed: !hides, domain_ok: !hides, visual_ok: !hides, policy_version: POLICY,
    reason_codes: [`review:${action}`, ...(club ? [`club:${targetId}`] : []), `by:${reviewerId}`, ...reasons],
  }), "Could not save the record of this decision.");
  // Letting the account back in says nothing yet about its post.
  if (action === "readmit" && hide) return;
  const close = soc(admin, "moderation_reports").update({ status: hides ? "resolved" : "dismissed" })
    .eq("target_kind", targetKind).eq("target_id", targetId).in("status", OPEN);
  await mustOk(input.seen ? close.lte("created_at", input.seen) : close, "Could not close the reports.");
}
