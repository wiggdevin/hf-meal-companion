/** Chef partners: words and shapes for the phone and the server (docs/specs/chef-partners.md). No zod here, the phone loads this. */
export const PAPERS = ["food_safety", "kitchen", "insurance"] as const;
export type PaperKind = (typeof PAPERS)[number];
export type CheckKind = PaperKind | "identity" | "background" | "tasting";
export type CheckState = "given" | "refused" | "verified";
export type ChefService = "home" | "delivery";
export type ChefStatus = "draft" | "submitted" | "changes" | "approved" | "declined";
export type FeaturedAs = "pick" | "paid";

/** What the food is like. No diet or allergy words: a tag here must never read as a promise about safety. */
export const CHEF_STYLES = {
  high_protein: "High protein", family: "Family meals", comfort: "Comfort food", vegetables: "Lots of vegetables",
  mediterranean: "Mediterranean", athletes: "For athletes", batch: "Batch cooking",
} as const;
export type ChefStyle = keyof typeof CHEF_STYLES;

export type ChefContact = { kind: "web" | "email" | "phone"; value: string };
/** What other people read. The contact is never in it: `/api/chefs` hands that out one chef at a time. */
export type ChefListing = {
  name: string; service: ChefService; city: string; state: string; about: string; styles: ChefStyle[];
  weekFrom: number; weekTo: number;
};
export type ChefPaper = { kind: PaperKind; issuer: string; reference: string; expiresOn: string };
export type ChefDetails = { legalName: string; phone: string };
/** What the chef fills in. A draft holds only the steps that are done. */
export type ChefDraft = {
  listing: Partial<ChefListing & { contact: ChefContact }>; details: Partial<ChefDetails>; papers: ChefPaper[];
};

/** Chefs on a page at first, how many each "show more" adds (`?take=`), and the longest page. `more` in an answer says that
 *  there are others. */
export const CHEF_PAGE = 50, CHEF_MOST = 500;

/** The checks a listing needs, in the order they are done. The database holds the same list and decides (`chef_partner_missing`). */
export const checksFor = (service: ChefService): CheckKind[] => service === "home"
  ? ["identity", "food_safety", "insurance", "background", "tasting"]
  : ["identity", "food_safety", "kitchen", "insurance", "tasting"];
export const papersFor = (service: ChefService): PaperKind[] => PAPERS.filter((k) => checksFor(service).includes(k));

export type ShownCheck = { kind: CheckKind; checkedOn: string; expiresOn: string | null };
export type ShownChef = ChefListing & {
  id: string; mine: boolean; featured: { as: FeaturedAs; why: string } | null; checks: ShownCheck[];
};
/** The page of chefs, and what this account may open from it. `asked`: chefs whose contact this person got before and who
 *  are not on the list now. They can still be reported. */
export type ChefList = { chefs: ShownChef[]; more: boolean; asked: Pick<ShownChef, "id" | "name">[]; applied: boolean; reviewer: boolean };
/** `person`: the legal name the answer was for. `fits`: that is the person, and for a kitchen the state, the chef names now.
 *  A check that does not fit, a yes or a no, says nothing about what is on the screen. */
export type ChefCheck = { kind: CheckKind; state: CheckState; issuer: string | null; reference: string | null; expiresOn: string | null;
  person: string | null; fits: boolean };
/** A chef's own row, as the chef sees it. `live`: an approved copy exists. `listed`: people can see it right now. */
export type MyChef = ChefDraft & {
  rev: number; status: ChefStatus; checks: ChefCheck[]; missing: CheckKind[];
  live: boolean; listed: boolean; away: boolean;
  /** `note`: what a reviewer asked to change, or why it was declined. `heldWhy`: what a reviewer said about the pause, if anything. */
  held: boolean; heldWhy: string; note: string;
};
export type ChefMe = { chef: MyChef | null; leads: number; reviewer: boolean };
export const REPORT_KINDS = {
  illness: "I got sick", allergy: "An allergen was in the food", safety: "I felt unsafe", other: "Something else",
} as const;
export type ReportKind = keyof typeof REPORT_KINDS;
export type ReviewChef = MyChef & {
  id: string; mine: boolean; submittedAt: string | null; heldBy: "report" | "reviewer" | null; liveName: string | null;
  featured: ShownChef["featured"]; reports: { kind: ReportKind; detail: string; at: string }[];
};
export type ReviewList = { chefs: ReviewChef[]; more: boolean };
export type ReviewAction =
  | { action: "verify"; kind: CheckKind; expiresOn?: string } | { action: "refuse"; kind: CheckKind }
  | { action: "approve" } | { action: "release" } | { action: "changes" | "reopen" | "decline" | "hold"; note: string }
  | { action: "feature"; as: FeaturedAs; why: string } | { action: "unfeature" };
