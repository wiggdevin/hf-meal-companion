/** Chef partners (`social.chef_*`, service role only). Every function takes the signed-in user's id. Who is listed, who may
 *  review and what a paper needs is decided in the database (migration 20270129090000); this file asks and puts it in words. */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChefMeInput, ChefReviewInput } from "@/lib/chefs/schema";
import { checksFor, type ChefCheck, type ChefContact, type ChefDetails, type ChefDraft, type ChefList, type ChefListing, type ChefMe,
  type ChefPaper, type ChefStatus, type CheckKind, type FeaturedAs, type MyChef, type ReportKind, type ReviewChef, type ReviewList,
  type ShownCheck, type ShownChef } from "@/lib/chefs/types";
import { draftProblem, wordsProblem } from "@/lib/chefs/words";
import { HttpError } from "@/lib/server/auth";
import { isMissingFunction, isMissingSchemaOrTable } from "@/lib/server/query-helpers";

type Env = { CHEF_PARTNERS_ENABLED?: string; CHEF_REVIEWER_USER_IDS?: string; CHEF_STATES?: string; NODE_ENV?: string };
/** A row as `social.chef_partner_row` answers it. */
type Row = { id: string; user_id: string; status: ChefStatus; listing: ChefDraft["listing"]; details: Partial<ChefDetails>;
  live: ChefListing | null; away: boolean; held: "report" | "reviewer" | null; held_why: string; featured: FeaturedAs | null;
  featured_why: string | null; note: string; submitted_at: string | null; rev: number; reports: number;
  listed: boolean; missing: CheckKind[]; checks: ChefCheck[] };
type ReviewRow = Row & { open: ReviewChef["reports"] };
type ShownRow = { id: string; mine: boolean; live: ChefListing; featured: FeaturedAs | null; featured_why: string | null; checks: ShownCheck[] };

export const chefsOpen = (env: Env = process.env): boolean => env.CHEF_PARTNERS_ENABLED === "1";
/** Off everywhere until it is switched on. Off reads as "there is no such page". */
export function assertChefsOpen(env: Env = process.env): void {
  if (!chefsOpen(env)) throw new HttpError(404, "chefs_unavailable", "Chefs are not available yet.");
}
/** Named accounts only. There is no "everyone" value, and nobody is a reviewer by default. */
export const isChefReviewer = (userId: string, env: Env = process.env): boolean =>
  (env.CHEF_REVIEWER_USER_IDS ?? "").split(",").some((id) => id.trim() === userId);
export function assertChefReviewer(userId: string, env: Env = process.env): void {
  if (!isChefReviewer(userId, env)) throw new HttpError(404, "not_found", "There is nothing here.");
}
/** Food rules differ by state, so a state is closed until somebody read its rules. Taking one out hides its chefs at once. */
const openStates = (env: Env = process.env): string[] => (env.CHEF_STATES ?? "").split(",").map((s) => s.trim());

const SAID: Record<string, [status: number, message: string]> = {
  chef_not_found: [404, "This chef is not listed right now."],
  chef_declined: [409, "This application was declined, so it can't be changed."],
  chef_changed: [409, "This changed somewhere else. Open it again to see the latest."],
  chef_terms: [400, "Agree to the terms first."],
  chef_papers: [400, "A paper is missing, has run out or was refused. Send a current one."],
  chef_invalid: [400, "That does not fit. Check it and try again."],
  chef_own: [403, "You can't review your own application."],
  chef_no_paper: [409, "The chef has not sent this paper."],
  chef_not_waiting: [409, "This application is not waiting for an answer."],
  chef_unchecked: [409, "Not every check is done yet."],
  chef_expired: [409, "This paper has run out. The chef has to send a new one."],
  chef_note: [400, "Write the chef a note first."],
  chef_not_live: [409, "Only an approved chef can be featured or paused."],
};
type DbError = { code?: string; message?: string };
function fail(what: string, error: DbError): never {
  if (isMissingSchemaOrTable(error) || isMissingFunction(error)) throw new HttpError(503, "unavailable", "Chefs are not available yet.");
  const said = error.code === "P0001" && error.message ? SAID[error.message] : undefined;
  if (said) throw new HttpError(said[0], error.message!, said[1]);
  if (error.code === "23514" || error.code === "23502" || error.code === "22P02") {
    throw new HttpError(400, "chef_invalid", SAID.chef_invalid[1]);
  }
  throw new Error(`${what}: database error (${error.code || "unknown"})`);
}
async function call<T>(admin: SupabaseClient, name: string, args: object = {}): Promise<T> {
  const { data, error } = await admin.schema("social").rpc(name, args);
  if (error) fail(name, error);
  return data as T;
}
const utcDay = () => new Date().toISOString().slice(0, 10);
const featuredOf = (r: Pick<Row, "featured" | "featured_why">): ShownChef["featured"] =>
  r.featured && r.featured_why ? { as: r.featured, why: r.featured_why } : null;

export async function listChefs(admin: SupabaseClient, userId: string, take: number): Promise<ChefList> {
  const { chefs, more, asked, applied } = await call<Omit<ChefList, "chefs" | "reviewer"> & { chefs: ShownRow[] }>(admin,
    "chef_partners_list", { p_user_id: userId, p_states: openStates(), p_take: take });
  return { more, asked, applied, reviewer: isChefReviewer(userId), chefs: chefs.map(({ id, mine, live, checks, ...r }) => ({
    id, mine, name: live.name, service: live.service, city: live.city, state: live.state, about: live.about,
    styles: live.styles, weekFrom: live.weekFrom, weekTo: live.weekTo,
    featured: featuredOf(r), checks: checks.filter((c) => checksFor(live.service).includes(c.kind)),
  })) };
}
export const chefContact = (admin: SupabaseClient, userId: string, id: string) =>
  call<ChefContact>(admin, "chef_partner_contact", { p_user_id: userId, p_partner_id: id, p_states: openStates() });
export const reportChef = (admin: SupabaseClient, userId: string, id: string, kind: ReportKind, detail: string) =>
  call<boolean>(admin, "chef_partner_report", { p_user_id: userId, p_partner_id: id, p_kind: kind, p_detail: detail });

function view({ checks, ...r }: Row): MyChef {
  // The newest paper of each kind is the one the chef edits; the verified one it replaces stays in `checks`.
  const papers = checks.filter((c): c is ChefCheck & ChefPaper => c.issuer !== null && c.reference !== null && c.expiresOn !== null
    && !(c.state === "verified" && checks.some((o) => o.kind === c.kind && o.state !== "verified")))
    .map(({ kind, issuer, reference, expiresOn }) => ({ kind, issuer, reference, expiresOn }));
  return { rev: r.rev, status: r.status, listing: r.listing, details: r.details, papers, checks, missing: r.missing,
    live: r.live !== null, listed: r.listed, away: r.away, held: r.held !== null, heldWhy: r.held_why, note: r.note };
}
export async function myChef(admin: SupabaseClient, userId: string): Promise<ChefMe> {
  const row = await call<(Row & { leads: number }) | null>(admin, "chef_partner_mine", { p_user_id: userId, p_states: openStates() });
  return { chef: row && view(row), leads: row?.leads ?? 0, reviewer: isChefReviewer(userId) };
}
export async function saveChef(admin: SupabaseClient, userId: string, input: Exclude<ChefMeInput, { action: "away" }>): Promise<number> {
  const send = input.action === "send";
  const wrong = draftProblem(input, utcDay(), send);
  if (wrong) throw new HttpError(400, "chef_words", wrong);
  const { state } = input.listing;
  if (state && !openStates().includes(state)) throw new HttpError(400, "chef_state", `We can't list chefs in ${state} yet. We read each state's food rules first.`);
  return call<number>(admin, "chef_partner_save", { p_user_id: userId, p_rev: input.rev, p_listing: input.listing, p_details: input.details,
    p_papers: input.papers, p_terms: send ? input.terms : null, p_submit: send });
}
export const setChefAway = (admin: SupabaseClient, userId: string, away: boolean) =>
  call<number>(admin, "chef_partner_away", { p_user_id: userId, p_away: away });

/** Everything that was sent at least once, most urgent first (`social.chef_partners_to_review` holds the order). `also`: the
 *  row the reviewer has open, which stays on the page. */
export async function chefsToReview(admin: SupabaseClient, reviewerId: string, take: number, also: string | null = null): Promise<ReviewList> {
  const { chefs, more } = await call<{ chefs: ReviewRow[]; more: boolean }>(admin, "chef_partners_to_review",
    { p_reviewer: reviewerId, p_states: openStates(), p_take: take, p_also: also });
  return { more, chefs: chefs.map((r) => {
    const mine = r.user_id === reviewerId;
    // A reviewer answers to the row and its reports, so a new report makes an older screen out of date. A reviewer who is
    // also a chef does not learn that somebody reported them: the person who did was promised that.
    return { ...view(r), rev: mine ? r.rev : r.rev + r.reports, id: r.id, mine, submittedAt: r.submitted_at,
      heldBy: mine && r.held ? "reviewer" : r.held, liveName: r.live?.name ?? null, featured: featuredOf(r), reports: r.open };
  }) };
}
export function reviewChef(admin: SupabaseClient, reviewerId: string, { id, rev, action, ...data }: ChefReviewInput): Promise<number> {
  if ("expiresOn" in data && data.expiresOn && data.expiresOn < utcDay()) throw new HttpError(400, "chef_expired", "This end date has already passed.");
  // The line on a featured card is the app speaking, so it holds to the same rule as the chef's own words.
  const wrong = "why" in data ? wordsProblem(data.why) : null;
  if (wrong) throw new HttpError(400, "chef_words", wrong);
  return call<number>(admin, "chef_partner_review", { p_reviewer: reviewerId, p_partner_id: id, p_rev: rev,
    p_action: action === "unfeature" ? "feature" : action, p_data: data });
}
