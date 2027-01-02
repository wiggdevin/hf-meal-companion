/** Opt-in, account-scoped movement limitations stored outside strict Snapshot so older snapshot readers never break.
 * Personal reminders only — never diagnoses injuries or prescribes rehabilitation. */
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";

export type MovementLimitation = {
  id: string;
  area: string;
  note: string;
  /** Local ISO date YYYY-MM-DD when the user wants to review whether this limitation still applies. */
  reviewDate: string;
  addedAt: string;
};

const KEY = "routine:limitations";
const MAX_ITEMS = 8;
const MAX_AREA = 60;
const MAX_NOTE = 180;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const LIMITATIONS_DISCLAIMER =
  "Personal reminders only — not a diagnosis or rehab plan. Check with a clinician before loading painful movements.";

function validItem(raw: unknown): raw is MovementLimitation {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const r = raw as Record<string, unknown>;
  return typeof r.id === "string" && r.id.trim().length > 0 && r.id.length <= 80
    && typeof r.area === "string" && r.area.trim().length > 0 && r.area.trim().length <= MAX_AREA
    && typeof r.note === "string" && r.note.trim().length <= MAX_NOTE
    && typeof r.reviewDate === "string" && ISO_DATE.test(r.reviewDate)
    && typeof r.addedAt === "string" && ISO_DATE.test(r.addedAt);
}

export function readLimitations(h: AccountHandle | null): MovementLimitation[] {
  if (!h || !isCurrent(h)) return [];
  try {
    const raw = readAccountItem(h, KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(validItem).slice(0, MAX_ITEMS);
  } catch {
    return [];
  }
}

export function saveLimitations(h: AccountHandle, items: readonly MovementLimitation[]): boolean {
  if (!isCurrent(h)) return false;
  const clean = items.filter(validItem).slice(0, MAX_ITEMS);
  if (clean.length === 0) {
    removeAccountItem(h, KEY);
    return true;
  }
  return writeAccountItem(h, KEY, JSON.stringify(clean));
}

export function addLimitation(
  h: AccountHandle,
  input: { area: string; note: string; reviewDate: string; today: string; id?: string },
): MovementLimitation[] | null {
  const area = input.area.trim().slice(0, MAX_AREA);
  const note = input.note.trim().slice(0, MAX_NOTE);
  if (!area || !ISO_DATE.test(input.reviewDate) || !ISO_DATE.test(input.today)) return null;
  const current = readLimitations(h);
  if (current.length >= MAX_ITEMS) return null;
  const next: MovementLimitation[] = [
    ...current,
    { id: input.id ?? crypto.randomUUID(), area, note, reviewDate: input.reviewDate, addedAt: input.today },
  ];
  return saveLimitations(h, next) ? next : null;
}

export function updateLimitation(
  h: AccountHandle,
  id: string,
  patch: Partial<Pick<MovementLimitation, "area" | "note" | "reviewDate">>,
): MovementLimitation[] | null {
  const current = readLimitations(h);
  if (!current.some((item) => item.id === id)) return null;
  const next = current.map((item) => {
    if (item.id !== id) return item;
    const area = patch.area !== undefined ? patch.area.trim().slice(0, MAX_AREA) : item.area;
    const note = patch.note !== undefined ? patch.note.trim().slice(0, MAX_NOTE) : item.note;
    const reviewDate = patch.reviewDate !== undefined ? patch.reviewDate : item.reviewDate;
    return { ...item, area, note, reviewDate };
  });
  if (!next.every(validItem)) return null;
  return saveLimitations(h, next) ? next : null;
}

export function removeLimitation(h: AccountHandle, id: string): MovementLimitation[] | null {
  const current = readLimitations(h);
  const next = current.filter((item) => item.id !== id);
  return saveLimitations(h, next) ? next : null;
}

/** Returns limitations whose review date is today or in the past (local ISO date comparison). */
export function dueLimitations(items: readonly MovementLimitation[], today: string): MovementLimitation[] {
  return items.filter((item) => item.reviewDate <= today);
}
