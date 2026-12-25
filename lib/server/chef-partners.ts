/** Chef partners (`social.chef_*`, service role only). Every function takes the signed-in user's id. Who is listed, who may
 *  review and what a paper needs is decided in the database (migration 20270129090000); this file asks and puts it in words. */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChefMeInput, ChefReviewInput } from "@/lib/chefs/schema";
import { checksFor, type ChefCheck, type ChefContact, type ChefDetails, type ChefDraft, type ChefList, type ChefListing, type ChefMe,
  type ChefPaper, type ChefStatus, type CheckKind, type CheckState, type FeaturedAs, type MyChef, type ReportKind, type ReviewChef,
  type ShownCheck, type ShownChef } from "@/lib/chefs/types";
import { draftProblem, wordsProblem } from "@/lib/chefs/words";
import { HttpError } from "@/lib/server/auth";
import { fetchAllRows } from "@/lib/server/paged-read";
import { isMissingFunction, isMissingSchemaOrTable } from "@/lib/server/query-helpers";

type Env = { CHEF_PARTNERS_ENABLED?: string; CHEF_REVIEWER_USER_IDS?: string; CHEF_STATES?: string; NODE_ENV?: string };
const DAY_MS = 86_400_000;
const LEAD_DAYS = 30;
/** Chefs on the review page from each of its questions. The reports of a chef on the page are never cut. */
const REVIEW_ROWS = 100;
/** The chefs a person can still report: from the newest days they asked for a contact. */
const LEAD_ROWS = 200;
const COLS = "id, user_id, status, listing, details, live, live_name, away, held, held_why, featured, featured_why, note, submitted_at, rev, reports, "
  + "chef_partner_checks (kind, state, issuer, reference, expires_on)";
type CheckRow = { kind: CheckKind; state: CheckState; issuer: string | null; reference: string | null; expires_on: string | null };
type Row = { id: string; user_id: string; status: ChefStatus; listing: ChefDraft["listing"]; details: Partial<ChefDetails>;
  live: ChefListing | null; live_name: string | null; away: boolean; held: "report" | "reviewer" | null; held_why: string;
  featured: FeaturedAs | null; featured_why: string | null; note: string; submitted_at: string | null; rev: number; reports: number; chef_partner_checks: CheckRow[] };
type ReportRow = { partner_id: string; kind: ReportKind; detail: string; created_at: string };
type ShownRow = { id: string; live: ChefListing; featured: FeaturedAs | null; featured_why: string | null; checks: ShownCheck[] };

/** Off everywhere until it is switched on. Off reads as "there is no such page". */
export function assertChefsOpen(env: Env = process.env): void {
  if (env.CHEF_PARTNERS_ENABLED !== "1") throw new HttpError(404, "chefs_unavailable", "Chefs are not available yet.");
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
  chef_other_name: [409, "The legal name changed. Check the identity and the background again."],
  chef_note: [400, "Write the chef a note first."],
  chef_not_live: [409, "Only an approved chef can be featured."],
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
/** Every row, past the 1,000 the database API answers at once. The page needs an order without ties. */
const everyRow = <T>(what: string, page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: DbError | null }>) =>
  fetchAllRows<T>(async (from, to) => { const { data, error } = await page(from, to); if (error) fail(what, error); return { data, error: null }; });
const partners = (admin: SupabaseClient) => admin.schema("social").from("chef_partners");
const utcDay = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
/** Who is on the list right now. Everything that says "listed" asks here. */
const shownRows = (admin: SupabaseClient, id: string | null = null) =>
  call<ShownRow[]>(admin, "chef_partners_shown", { p_states: openStates(), p_partner_id: id });
const featuredOf = (r: Pick<Row, "featured" | "featured_why">): ShownChef["featured"] =>
  r.featured && r.featured_why ? { as: r.featured, why: r.featured_why } : null;

export async function listChefs(admin: SupabaseClient, userId: string): Promise<ChefList> {
  const [rows, own, leads] = await Promise.all([shownRows(admin), partners(admin).select("id").eq("user_id", userId).maybeSingle<{ id: string }>(),
    admin.schema("social").from("chef_leads").select("chef_partners (id, live_name)").eq("user_id", userId).order("day", { ascending: false })
      .limit(LEAD_ROWS).returns<{ chef_partners: Pick<Row, "id" | "live_name"> }[]>()]);
  if (own.error) fail("chef_partners", own.error);
  if (leads.error) fail("chef_leads", leads.error);
  const asked = new Map(leads.data.flatMap(({ chef_partners: { id, live_name } }): [string, string][] =>
    (live_name && !rows.some((r) => r.id === id) ? [[id, live_name]] : [])));
  const chefs = rows.map(({ id, live, checks, ...r }) => ({
    id, mine: own.data?.id === id, name: live.name, service: live.service, city: live.city, state: live.state, about: live.about,
    styles: live.styles, weekFrom: live.weekFrom, weekTo: live.weekTo,
    featured: featuredOf(r), checks: checks.filter((c) => checksFor(live.service).includes(c.kind)),
  }));
  return { chefs, asked: [...asked].map(([id, name]) => ({ id, name })), applied: own.data !== null, reviewer: isChefReviewer(userId) };
}
export const chefContact = (admin: SupabaseClient, userId: string, id: string) =>
  call<ChefContact>(admin, "chef_partner_contact", { p_user_id: userId, p_partner_id: id, p_states: openStates() });
export const reportChef = (admin: SupabaseClient, userId: string, id: string, kind: ReportKind, detail: string) =>
  call<boolean>(admin, "chef_partner_report", { p_user_id: userId, p_partner_id: id, p_kind: kind, p_detail: detail });

/** For the screen only: what still stands between this application and the list. The database decides (`chef_partner_missing`). */
function missingOf(service: ChefListing["service"] | undefined, checks: CheckRow[], today: string): CheckKind[] {
  const person = checks.find((c) => c.kind === "identity" && c.state === "verified")?.reference;
  return service ? checksFor(service).filter((kind) => !checks.some((c) => c.kind === kind && c.state === "verified"
    && (c.expires_on === null || c.expires_on >= today) && (kind !== "background" || c.reference === person))) : [];
}
function view(r: Row, listed: boolean): MyChef {
  const checks: ChefCheck[] = r.chef_partner_checks.map(({ expires_on, ...c }) => ({ ...c, expiresOn: expires_on }));
  // The newest paper of each kind is the one the chef edits; the verified one it replaces stays in `checks`.
  const papers = checks.filter((c): c is ChefCheck & ChefPaper => c.issuer !== null && c.reference !== null && c.expiresOn !== null
    && !(c.state === "verified" && checks.some((o) => o.kind === c.kind && o.state !== "verified")))
    .map(({ kind, issuer, reference, expiresOn }) => ({ kind, issuer, reference, expiresOn }));
  return { rev: r.rev, status: r.status, listing: r.listing, details: r.details, papers, checks,
    missing: missingOf(r.listing.service, r.chef_partner_checks, utcDay()), live: r.live !== null, listed, away: r.away,
    held: r.held !== null, heldWhy: r.held_why, note: r.note };
}
export async function myChef(admin: SupabaseClient, userId: string): Promise<ChefMe> {
  const reviewer = isChefReviewer(userId);
  const { data: row, error } = await partners(admin).select(COLS).eq("user_id", userId).maybeSingle<Row>();
  if (error) fail("chef_partners", error);
  if (!row) return { chef: null, leads: 0, reviewer };
  const [shown, leads] = await Promise.all([row.live ? shownRows(admin, row.id) : [],
    everyRow<{ user_id: string }>("chef_leads", (from, to) => admin.schema("social").from("chef_leads").select("user_id").eq("partner_id", row.id)
      .gte("day", utcDay(Date.now() - LEAD_DAYS * DAY_MS)).order("day").order("user_id").range(from, to).returns<{ user_id: string }[]>())]);
  // A count of people and never who: one person can ask on more than one day.
  return { chef: view(row, shown.length > 0), leads: new Set(leads.map((l) => l.user_id)).size, reviewer };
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

/** Everything that was sent at least once, what waits first. A draft nobody sent is the chef's own business. What waits is
 *  read on its own, the longest wait first, so newer rows never crowd a report or an application out. A reviewer who is also
 *  a chef does not read the reports about their own listing: the person who wrote one was promised that. */
export async function chefsToReview(admin: SupabaseClient, reviewerId: string): Promise<ReviewChef[]> {
  const reports = await everyRow<ReportRow>("chef_reports", (from, to) => admin.schema("social").from("chef_reports")
    .select("partner_id, kind, detail, created_at").is("closed_at", null).order("created_at").order("id").range(from, to).returns<ReportRow[]>());
  // Somebody got hurt goes before "something else" when there are more chefs than fit.
  const about = (serious: boolean) => reports.filter((r) => (r.kind !== "other") === serious).map((r) => r.partner_id);
  const reported = [...new Set([...about(true), ...about(false)])].slice(0, REVIEW_ROWS);
  const sent = (oldestFirst: boolean) => partners(admin).select(COLS).not("submitted_at", "is", null)
    .order("submitted_at", { ascending: oldestFirst }).limit(REVIEW_ROWS);
  const [urgent, waiting, newest, shown] = await Promise.all([
    sent(true).or(["held.not.is.null", ...(reported.length > 0 ? [`id.in.(${reported.join(",")})`] : [])].join(",")).returns<Row[]>(),
    sent(true).eq("status", "submitted").returns<Row[]>(), sent(false).returns<Row[]>(), shownRows(admin)]);
  const rows = new Map<string, Row>();
  for (const part of [urgent, waiting, newest]) {
    if (part.error) fail("chef_partners", part.error);
    for (const row of part.data) rows.set(row.id, row);
  }
  const listed = new Set(shown.map((s) => s.id));
  const all = [...rows.values()].map((r): ReviewChef => {
    const mine = r.user_id === reviewerId;
    // A reviewer answers to the row and its reports, so a new report makes an older screen out of date.
    return { ...view(r, listed.has(r.id)), rev: mine ? r.rev : r.rev + r.reports, id: r.id, mine, submittedAt: r.submitted_at, heldBy: mine && r.held ? "reviewer" : r.held,
      liveName: r.live?.name ?? null, featured: featuredOf(r), reports: mine ? [] : reports.filter((p) => p.partner_id === r.id)
        .map(({ kind, detail, created_at }) => ({ kind, detail, at: created_at })) };
  });
  const urgency = (c: ReviewChef) => (c.heldBy === "report" || c.reports.length > 0 ? 0 : c.status === "submitted" ? 1 : 2);
  return all.sort((a, b) => urgency(a) - urgency(b));
}
export function reviewChef(admin: SupabaseClient, reviewerId: string, { id, rev, action, ...data }: ChefReviewInput): Promise<number> {
  if ("expiresOn" in data && data.expiresOn && data.expiresOn < utcDay()) throw new HttpError(400, "chef_expired", "This end date has already passed.");
  // The line on a featured card is the app speaking, so it holds to the same rule as the chef's own words.
  const wrong = "why" in data ? wordsProblem(data.why) : null;
  if (wrong) throw new HttpError(400, "chef_words", wrong);
  return call<number>(admin, "chef_partner_review", { p_reviewer: reviewerId, p_partner_id: id, p_rev: rev,
    p_action: action === "unfeature" ? "feature" : action, p_data: data });
}
