/** Request bodies of /api/chefs, /api/chefs/me and /api/chefs/review: shapes and sizes. What is wrong with the words is said by
 *  ./words, which the phone runs too, so a person never gets only "that didn't fit". */
import { z } from "zod";
import { CHEF_TERMS } from "./terms";
import { CHEF_MOST, CHEF_PAGE, CHEF_STYLES, PAPERS, REPORT_KINDS, type ChefStyle, type ReportKind } from "./types";

const keys = <K extends string>(of: Record<K, string>) => Object.keys(of) as [K, ...K[]];
/** No control, invisible or direction-changing characters, which could make a name read as another one. The joiner (200d)
 *  stays: the cook emoji is made with it. */
const line = (max: number) => z.string().trim().min(1).max(max).regex(/^(?:[^\p{C}\p{Zl}\p{Zp}]|\u200d)+$/u);
const words = (max: number) => z.string().trim().min(1).max(max).regex(/^(?:[^\p{C}\p{Zl}\p{Zp}]|\u200d|\n)+$/u);
const rev = z.number().int().min(0).max(1_000_000);
const day = z.iso.date();
const dollars = z.number().int().min(0).max(100_000);

const listing = z.strictObject({
  name: line(60), service: z.enum(["home", "delivery"]), city: line(60), state: line(2), about: words(600),
  styles: z.array(z.enum(keys<ChefStyle>(CHEF_STYLES))).min(1).max(3).refine((s) => new Set(s).size === s.length),
  weekFrom: dollars, weekTo: dollars,
  contact: z.strictObject({ kind: z.enum(["web", "email", "phone"]), value: line(200) }),
}).partial();
const draft = {
  rev, listing, details: z.strictObject({ legalName: line(80), phone: line(30) }).partial(),
  papers: z.array(z.strictObject({ kind: z.enum(PAPERS), issuer: line(120), reference: line(80), expiresOn: day })).max(PAPERS.length)
    .refine((p) => new Set(p.map((x) => x.kind)).size === p.length),
};
export const chefMeSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("save"), ...draft }),
  z.strictObject({ action: z.literal("send"), ...draft, terms: z.literal(CHEF_TERMS) }),
  z.strictObject({ action: z.literal("away"), away: z.boolean() }),
]);
export type ChefMeInput = z.infer<typeof chefMeSchema>;

/** How many chefs a page asks for. Anything else reads as the first page. */
const take = z.coerce.number().int().min(CHEF_PAGE).max(CHEF_MOST).catch(CHEF_PAGE);
export const chefTake = (req: Request): number => take.parse(new URL(req.url).searchParams.get("take"));

const id = z.uuid();
/** The chef a reviewer has open (`?also=`), who stays in the answer wherever the row went meanwhile. */
export const chefAlso = (req: Request): string | null => id.nullable().catch(null).parse(new URL(req.url).searchParams.get("also"));
export const chefAskSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("contact"), id }),
  z.strictObject({ action: z.literal("report"), id, kind: z.enum(keys<ReportKind>(REPORT_KINDS)), detail: z.string().trim().max(1000) }),
]);

const kind = z.enum(["identity", "background", "tasting", ...PAPERS]);
const on = { id, rev };
export const chefReviewSchema = z.discriminatedUnion("action", [
  z.strictObject({ ...on, action: z.literal("verify"), kind, expiresOn: day.optional() }),
  z.strictObject({ ...on, action: z.literal("refuse"), kind }),
  z.strictObject({ ...on, action: z.literal("approve") }),
  z.strictObject({ ...on, action: z.literal("release") }),
  z.strictObject({ ...on, action: z.enum(["changes", "reopen", "decline"]), note: words(500) }),
  // A pause may come without words, so a pause without words never means that somebody reported the chef.
  z.strictObject({ ...on, action: z.literal("hold"), note: z.literal("").or(words(500)) }),
  // No paid spot: money from a chef can make the app a job agency (docs/specs/chef-partners.md, "Featured").
  z.strictObject({ ...on, action: z.literal("feature"), as: z.literal("pick"), why: line(160) }),
  z.strictObject({ ...on, action: z.literal("unfeature") }),
]);
export type ChefReviewInput = z.infer<typeof chefReviewSchema>;
