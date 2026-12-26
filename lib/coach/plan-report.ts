import { hitNamesPhrase } from "@/lib/coach/reply-mentions";
import { occasionAt } from "@/lib/meals/occasion";

export type PlanRead = { date: string; slots: { slot: string; label: string; title: string; time: string; state: string; items: string[]; rule_mark?: string; from_phone?: true }[] };
const key = (s: string) => s.toLowerCase().trim().replace(/\s+/g, " ");
const clean = (s: string) => !/[.!?;]/.test(s.replace(/(\d)\.(?=\d)/g, "$1"))
  && !/\b(?:try|should|eat|have|then|instead|safe|allowed|fine|ok|okay|compliant|recommend\w*|healthy)\b|-free\b/i.test(s);
const REQUEST = /^(?:what['’]s|what is|show me) my (breakfast|lunch|dinner|snack|plan|meal[- ]?[1-6])(?: (.*?))?[.!?]?$/i;
const MONTHS = "january february march april may june july august september october november december".split(" ");
const CALENDAR = new Set([...("today tomorrow yesterday tonight on a an the in next this last week weeks day days from now monday tuesday wednesday thursday friday saturday sunday".split(" ")), ...MONTHS]);

export function isPlanReadRequest(message: string): boolean {
  const match = REQUEST.exec(message.trim());
  if (!match) return false;
  const tail = (match[2] ?? "").toLowerCase().replace(/[.!?]$/, "");
  return !tail || tail.split(/\s+/).every((t) => CALENDAR.has(t) || /^\d+(?:-\d+){0,2}$/.test(t));
}

export function planReadsForRequest(reads: readonly PlanRead[], message: string, today: string): PlanRead[] {
  if (!isPlanReadRequest(message)) return [];
  const match = REQUEST.exec(message.trim())!;
  const meal = match[1].toLowerCase().replace(/meal[- ]?/, "meal-");
  const tail = (match[2] ?? "").toLowerCase().replace(/[.!?]$/, "");
  let date: string | undefined;
  const offsets: Record<string, number> = { "": 0, today: 0, tomorrow: 1, yesterday: -1, "a week from today": 7, "in a week": 7 };
  if (tail in offsets) date = new Date(Date.parse(`${today}T12:00:00Z`) + offsets[tail] * 86_400_000).toISOString().slice(0, 10);
  else if (/^(?:on )?\d{4}-\d{2}-\d{2}$/.test(tail)) date = tail.replace(/^on /, "");
  else {
    const dated = /^(?:on )?([a-z]+) (\d{1,2})(?: (\d{4}))?$/.exec(tail);
    if (dated && MONTHS.includes(dated[1])) {
      const value = new Date(Date.UTC(Number(dated[3] ?? today.slice(0, 4)), MONTHS.indexOf(dated[1]), Number(dated[2]), 12));
      if (value.getUTCDate() === Number(dated[2])) date = value.toISOString().slice(0, 10);
    }
  }
  if (!date) return [];
  return reads.filter((r) => r.date === date).map((r) => ({ ...r, slots: r.slots.filter((s) =>
    meal === "plan" || s.slot === meal || (s.slot === "snack" ? meal === "snack" : occasionAt(s.time) === meal)) }));
}

export function planRead(value: unknown): PlanRead | null {
  if (!value || typeof value !== "object") return null;
  const v = value as PlanRead;
  if (typeof v.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.date) || !Array.isArray(v.slots)) return null;
  return v.slots.every((s) => s && [s.slot, s.label, s.title, s.time, s.state].every((x) => typeof x === "string")
    && Array.isArray(s.items) && s.items.every((x) => typeof x === "string")) ? v : null;
}

export function withoutPlanReports(text: string, reads: readonly PlanRead[], onExempt?: () => void): string {
  const sentences = text.split(/(?<=[.!?])\s+/);
  let reported: PlanRead["slots"][number] | undefined;
  return sentences.filter((sentence, index) => {
    const body = key(sentence.replace(/[.!]$/, ""));
    for (const read of reads) for (const slot of read.slots) {
      // A meal that Today marks against the food rules gets no pass, and a meal that only the phone knows gets none either: a rule that was
      // added on another device can be missing there. The reply that names it is checked like any other.
      if (slot.state === "empty" || slot.rule_mark || slot.from_phone || !clean(slot.title)) continue;
      const date = new Date(`${read.date}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" }).toLowerCase();
      const title = key(slot.title);
      const labels = [key(slot.label), key(slot.slot), occasionAt(slot.time)].filter(Boolean);
      const planned = `it is planned for ${slot.time} on ${date}`;
      const pairedTitle = body === title && key((sentences[index + 1] ?? "").replace(/[.!]$/, "")) === planned;
      const forms = [planned, ...labels.flatMap((l) => [`on ${date}, your ${l} is ${title}`, `on ${date}, your ${l} is ${title} at ${slot.time}`])];
      if ((pairedTitle || forms.includes(body)) && (!body.startsWith("it is planned") || reported === slot)) {
        reported = slot; onExempt?.(); return false;
      }
    }
    if (reported && body.startsWith("it includes ")) {
      const rest = body.slice(12);
      const portions = [...rest.matchAll(/(?:^|,\s*(?:and\s+)?|\s+and\s+)(\d+(?:\.\d+)?)\s*g\s+(?:of\s+)?(.+?)(?=,\s*(?:and\s+)?\d+(?:\.\d+)?\s*g\b|\s+and\s+\d+(?:\.\d+)?\s*g\b|$)/g)];
      const actual = reported.items.map((item) => /^(\d+(?:\.\d+)?)\s*g\s+(.+?)\s+-\s+/.exec(item));
      const used = new Set<number>();
      if (clean(body) && portions[0]?.index === 0 && portions.reduce((n, m) => n + m[0].length, 0) === rest.length
          && portions.length === actual.length && portions.length > 0 && portions.every((p) => {
            const i = actual.findIndex((item, j) => !used.has(j) && item && Number(item[1]) === Number(p[1]) && clean(p[2]) && hitNamesPhrase(item[2], p[2]));
            if (i < 0) return false; used.add(i); return true;
          })) { onExempt?.(); return false; }
    }
    reported = undefined;
    return true;
  }).join(" ");
}

const TITLE_FILLER = new Set("and & with plus on over of a the side bowl plate meal dinner lunch breakfast snack grilled roasted baked steamed boiled fried pan-fried sauteed sautéed scrambled poached toasted cooked raw fresh plain".split(" "));
const NON_IDENTITY = new Set("white brown wild long-grain basmati jasmine lean boneless skinless large small medium fresh frozen organic baby extra virgin unsalted salted unsweetened sweetened breast breasts thigh thighs fillet fillets filet leg legs wing wings drumstick drumsticks loin tenderloin cutlet cutlets ground whole regular canned drained prepared".split(" "));

export function plannedMealTitles(actions: readonly { kind: string }[]): string[] {
  return actions.flatMap((action) => {
    if (action.kind === "plan_meals") return (action as unknown as { meals: object[] }).meals.flatMap((m) => plannedMealTitles([{ ...m, kind: "set_slot_meal" }]));
    if (action.kind !== "set_slot_meal") return [];
    const { title, items } = action as { title?: unknown; items?: unknown };
    if (typeof title !== "string" || !clean(title) || !Array.isArray(items) || !items.length) return [];
    if (!items.every((i: { foodRefId?: unknown; verdict?: unknown; name?: unknown }) =>
      typeof i.foodRefId === "string" && i.verdict === "allowed" && typeof i.name === "string")) return [];
    const words = (s: string) => key(s).split(/[^\p{L}\p{N}&'-]+/u).filter(Boolean);
    const singular = (w: string) => w.replace(/(?:es|s)$/, "");
    const own = new Set(items.flatMap((i: { name: string }) => words(i.name)).flatMap((w) => [w, singular(w)]));
    const titleWords = words(title);
    const inTitle = new Set(titleWords.flatMap((w) => [w, singular(w)]));
    // Every identity word of every item must appear in the title so "Milk" never stands for "Milk, cashew".
    const keepsIdentity = items.every((i: { name: string }) => words(i.name).every((w) =>
      inTitle.has(w) || inTitle.has(singular(w)) || NON_IDENTITY.has(w) || TITLE_FILLER.has(w)));
    return keepsIdentity && titleWords.every((w) => TITLE_FILLER.has(w) || own.has(w) || own.has(singular(w))) ? [title] : [];
  });
}

const CONFIRMS = /\b(?:set|planned|put|added|changed|updated|swapped|moved|replaced|scheduled)\b|\bis now\b/i;
export function withoutPlannedMealTitles(text: string, titles: readonly string[]): string {
  const sentences = text.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [text];
  for (const title of titles) {
    const pattern = key(title).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${pattern}(?=\\s*(?:$|[.,;:!?)]|(?:and|for|on|at|with|today|tonight|tomorrow|this|instead)\\b))`, "iu");
    const at = sentences.findIndex((s) => re.test(s) && CONFIRMS.test(s));
    if (at >= 0) sentences[at] = sentences[at].replace(re, "$1");
  }
  return sentences.join("");
}
