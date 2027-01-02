import "server-only";
/** A list that somebody else owns (`list-people.ts`): who may open it, what a guest sees of it, and what a guest may change.
 * A guest sees the foods, their amounts, the store and the ticks. Which meals a food is for, the owner's kitchen, food rules and own
 * foods stay the owner's. The marks on the rows are those of the person who looks. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { isOnlyHousehold } from "@/lib/foods/aisle";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { listRole, type ListRole } from "@/lib/server/list-people";
import { markShoppingItems } from "@/lib/server/shopping-rule-marks";
import { listStores, putStore } from "@/lib/server/stores";
import { createPeriod, listPeriods, type getPeriod, type LineDraft, type LinePatch, type PeriodDraft } from "@/lib/shopping/repository";
import { unknownStore } from "@/lib/shopping/saved-store-check";
import { MAX_SAVED_STORES, type SavedStore } from "@/lib/shopping/saved-stores";
import { netGrams } from "@/lib/shopping/shared";
import type { IngredientIdentity, ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import { boughtByWeek } from "@/lib/shopping/week/rows";

/** Who asks: their own client, which reads nothing of anybody else, and their account. */
export type Asker = { client: SupabaseClient; userId: string };
/** Whose list it is, and the client that can read it. */
export type ListAccess = { client: SupabaseClient; ownerId: string; guest: boolean };

const unavailable = (cause: unknown) => new HttpError(503, "shopping_unavailable", "Shopping is unavailable. Try again shortly.", { cause });
const ownerOnly = (message = "Only the person whose list this is can do that.") => new HttpError(403, "not_your_list", message);
/** A plan for a month is ticked week by week, and the two would not see each other's ticks. So it stays with its owner. */
async function isMonthPlan(client: SupabaseClient, ownerId: string, period: Pick<ShoppingPeriod, "id" | "startDate" | "endDate">): Promise<boolean> {
  if (!boughtByWeek(period)) return false;
  const { data, error } = await client.from("shopping_purchase_windows").select("id").eq("user_id", ownerId).eq("period_id", period.id).is("deleted_at", null).limit(1);
  if (error) throw unavailable(error);
  return (data ?? []).length > 0;
}
async function hostList({ userId }: Asker, periodId: string): Promise<ListAccess | null> {
  const { host } = await listRole(userId);
  if (!host) return null;
  const admin = adminClient();
  const { data, error } = await admin.from("shopping_periods").select("id, start_date, end_date").eq("id", periodId).eq("user_id", host.ownerId)
    .is("deleted_at", null).gte("end_date", host.since).maybeSingle();
  if (error) throw unavailable(error);
  if (!data || await isMonthPlan(admin, host.ownerId, { id: periodId, startDate: data.start_date as string, endDate: data.end_date as string })) return null;
  return { client: admin, ownerId: host.ownerId, guest: true };
}
/** Does the work on the person's own list. When they have no such list, on the one that is shared with them. A store of that
 * list need not be a saved store of theirs, and that is looked at before the list is. */
export async function onList<T>(asker: Asker, periodId: string, work: (at: ListAccess) => Promise<T>): Promise<T> {
  try { return await work({ client: asker.client, ownerId: asker.userId, guest: false }); } catch (cause) {
    if (!(cause instanceof HttpError && (cause.status === 404 || cause.code === "unknown_store"))) throw cause;
    const theirs = await hostList(asker, periodId);
    if (!theirs) throw cause;
    return work(theirs);
  }
}

/** The name and the dates. The budget, who eats, and how the owner cooks are not a guest's to see. */
const guestPeriod = ({ id, startDate, endDate, timezone, title, updatedAt, planRevision, revision, currency, locale }: ShoppingPeriod, userId: string): ShoppingPeriod => ({
  id, userId, startDate, endDate, timezone, title: title ?? null, ...(updatedAt === undefined ? {} : { updatedAt }), planRevision, revision, currency, locale, people: 1,
  mealCoverage: [], mode: "simple", effort: "standard", maxActiveMinutes: null, variety: "balanced", budgetAmount: null, lockMode: "none", shared: "theirs" });
/** Says of an own list that others shop from it, or that this person shops from somebody else's. */
async function ownPeriod({ client, userId }: Asker, period: ShoppingPeriod, { host, sharedSince }: ListRole): Promise<ShoppingPeriod> {
  if (host) return { ...period, shared: "aside" };
  return sharedSince !== null && period.endDate >= sharedSince && !await isMonthPlan(client, userId, period) ? { ...period, shared: "mine" } : period;
}
/** The person's own lists, and the ones that are shared with them. */
export async function allPeriods(asker: Asker, start?: string, end?: string): Promise<ShoppingPeriod[]> {
  const { client, userId } = asker, [own, role] = await Promise.all([listPeriods(client, userId, start, end), listRole(userId)]), { host } = role;
  const mine = await Promise.all(own.map((period) => ownPeriod(asker, period, role)));
  if (!host) return mine;
  const admin = adminClient(), theirs = await listPeriods(admin, host.ownerId, start && start > host.since ? start : host.since, end);
  const month = await Promise.all(theirs.map((period) => isMonthPlan(admin, host.ownerId, period)));
  return [...theirs.flatMap((period, i) => (month[i] ? [] : [guestPeriod(period, userId)])), ...mine];
}
/** Whoever shops from somebody else's list makes a new one for all of them. */
export async function newPeriod(asker: Asker, { mealPeople, ...draft }: PeriodDraft, requestId: string): Promise<ShoppingPeriod> {
  const { client, userId } = asker, role = await listRole(userId), { host } = role;
  if (!host) return ownPeriod(asker, await createPeriod(client, userId, { ...draft, ...(mealPeople === undefined ? {} : { mealPeople }) }, requestId), role);
  // They could not open it.
  if (draft.endDate < host.since) throw ownerOnly("These days are over. Pick later ones for a shared list.");
  // How many eat is the owner's to say. Their kitchen counts with it, and a guest does not know it.
  const admin = adminClient(), [last] = await listPeriods(admin, host.ownerId), eat = last ? { people: last.people, ...(last.mealPeople && { mealPeople: last.mealPeople }) } : {};
  return guestPeriod(await createPeriod(admin, host.ownerId, { ...draft, ...eat, budgetAmount: null }, requestId), userId);
}
/** A food of an account is that account's alone. A record that everybody has can go along. */
async function openIdentities(admin: SupabaseClient, rows: readonly { identity: IngredientIdentity | null }[]) {
  const ids = [...new Set(rows.flatMap((r) => r.identity?.foodRefId ?? []))], open = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await admin.from("food_refs").select("id").eq("kind", "catalog").in("id", ids.slice(i, i + 100));
    if (error) throw unavailable(error);
    for (const row of data ?? []) open.add(row.id as string);
  }
  return (identity: IngredientIdentity | null) => (!identity?.foodRefId || open.has(identity.foodRefId) ? identity : null);
}
/** Neither of the two chose what the other one put on the list, so the app says what it cannot check. Soap is no food. */
const offered = <T extends Pick<ShoppingLine, "name" | "origin" | "purchaseConversionStatus">>(line: T): T =>
  (line.origin === "manual" && !isOnlyHousehold(line.name) ? { ...line, purchaseConversionStatus: "estimated" } : line);

/** The rows as the person who asks may see them, with the marks of their food rules. */
export async function shownLines({ client, userId }: Asker, at: ListAccess, lines: readonly ShoppingLine[]): Promise<ShoppingLine[]> {
  if (!at.guest) return markShoppingItems(client, userId, lines);
  // The owner's plan was checked for the owner alone, so a planned food that nobody can check says so too.
  const [marked, open] = await Promise.all([markShoppingItems(client, userId, lines.map((line) => offered({ ...line, origin: "manual" }))), openIdentities(at.client, lines)]);
  // The name that a meal has for a food can say more than the row does, so it was read for the mark and goes no further.
  return marked.map((line, i) => {
    const { origin, purchaseConversionStatus } = offered(lines[i]), toBuy = netGrams(line);
    // What is left to buy, without saying what the owner has at home.
    return { ...line, origin, purchaseConversionStatus, identity: open(line.identity), sources: [], confirmedStockGrams: null, needGrams: toBuy, buyGrams: toBuy };
  });
}
/** The stores that the foods are for, by name and place. */
async function storesOf(at: ListAccess, lines: readonly ShoppingLine[]): Promise<SavedStore[]> {
  const used = new Set(lines.flatMap((l) => l.storePlaceId ?? []));
  return used.size ? (await listStores(at.client, at.ownerId)).filter((s) => used.has(s.placeId))
    .map((s) => ({ ...s, aisleOrder: null, suggestedOrder: null, suggestedAt: null })) : [];
}
/** One whole list as the person who asks may see it. */
export async function shownList(asker: Asker, at: ListAccess, list: Awaited<ReturnType<typeof getPeriod>>) {
  if (at.guest) {
    const [lines, stores] = await Promise.all([shownLines(asker, at, list.lines), storesOf(at, list.lines)]);
    return { period: guestPeriod(list.period, asker.userId), lines, purchaseWindows: [], readComplete: list.readComplete, stores };
  }
  const [lines, role] = await Promise.all([shownLines(asker, at, list.lines), listRole(asker.userId)]);
  return { ...list, period: await ownPeriod(asker, list.period, role), lines };
}

/** The store of a guest has to be one of the owner's stores too, or their list cannot name it. */
async function lendStore(asker: Asker, at: ListAccess, placeId: string): Promise<void> {
  if ((await listStores(at.client, at.ownerId)).some((s) => s.placeId === placeId)) return;
  const own = (await listStores(asker.client, asker.userId)).find((s) => s.placeId === placeId);
  if (!own) throw unknownStore();
  await putStore(at.ownerId, { placeId, name: own.name, ...(own.lat !== null && own.lon !== null ? { lat: own.lat, lon: own.lon } : {}) }).catch((cause: unknown) => {
    // Their stores are full, and a guest can remove none of them.
    throw cause instanceof HttpError && cause.code === "store_limit"
      ? new HttpError(409, "store_limit", `The person whose list this is has ${MAX_SAVED_STORES} stores already. Pick a store that is on the list.`) : cause;
  });
}
/** What a guest puts on the list. `estimated`: the taste of the owner is not learned from it. */
export async function guestDraft(asker: Asker, at: ListAccess, draft: LineDraft): Promise<LineDraft> {
  if (draft.origin !== "manual") throw ownerOnly();
  let { storePlaceId } = draft;
  if (storePlaceId) await lendStore(asker, at, storePlaceId).catch((cause: unknown) => {
    if (!(cause instanceof HttpError && cause.code === "store_limit")) throw cause;
    storePlaceId = null; // The food is what counts.
  });
  const open = await openIdentities(at.client, [draft]);
  // Its meals are the guest's. On the owner's list they would read as meals of the owner.
  return offered({ ...draft, storePlaceId: storePlaceId ?? null, identity: open(draft.identity), sources: [], purchaseConversionStatus: "unknown" });
}
/** A guest ticks, renames a typed food, and says how much and where. The rest of a row is the owner's plan. */
export async function guestPatch(asker: Asker, at: ListAccess, lineId: string, { name, note, checked, storePlaceId }: LinePatch): Promise<LinePatch> {
  const patch: LinePatch = { ...(name === undefined ? {} : { name }), ...(note === undefined ? {} : { note }), ...(checked === undefined ? {} : { checked }),
    ...(storePlaceId === undefined ? {} : { storePlaceId }) };
  if (!Object.keys(patch).length) throw ownerOnly();
  if (storePlaceId) await lendStore(asker, at, storePlaceId);
  if (name === undefined) return patch;
  const { data, error } = await at.client.from("shopping_lines").select("origin").eq("id", lineId).eq("user_id", at.ownerId).maybeSingle();
  if (error) throw unavailable(error);
  // A planned food keeps the record that it was checked by, so another name on it would pass as checked.
  if (data && data.origin !== "manual") throw ownerOnly();
  // The owner did not choose the new food, so their page says when nobody could check it.
  return { ...patch, purchaseConversionStatus: offered({ name, origin: "manual", purchaseConversionStatus: "unknown" }).purchaseConversionStatus };
}
/** Somebody else shops from this list too. */
export const sharedWithOthers = async (at: ListAccess, period: ShoppingPeriod): Promise<boolean> =>
  at.guest || (await ownPeriod({ client: at.client, userId: at.ownerId }, period, await listRole(at.ownerId))).shared === "mine";
