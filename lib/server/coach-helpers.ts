import type { CoachAction } from "@/lib/coach/actions";
import { occasionAt } from "@/lib/meals/occasion";

export const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
export const escapeLike = (text: string): string => text.trim().replace(/[\\%_]/g, "\\$&");
export const normNameKey = (name: string): string => name.trim().toLowerCase().replace(/\s+/g, " ");
export const withSignal = <T>(
  call: PromiseLike<T> & { abortSignal?: (s: AbortSignal) => PromiseLike<T> }, signal: AbortSignal | undefined,
): PromiseLike<T> => signal && typeof call.abortSignal === "function" ? call.abortSignal(signal) : call;
export const errMsg = (e: unknown, max = 200): string => e instanceof Error ? e.message.slice(0, max) : "unknown error";
export const logErr = (label: string, error: unknown, max = 300): void => console.error(label, {
  error: error instanceof Error ? { name: error.name, message: error.message.slice(0, max) }
    : { name: "UnknownError", message: "non-Error rejection" },
});
type SlotContext = { day: { date: string; slots: readonly { slot: string; time?: string | null }[] } } | null | undefined;
export const logItemsOf = (actions: readonly CoachAction[], ctx?: SlotContext) => actions.flatMap((a) =>
  a.kind === "log_meal" ? a.items.map((item) => ({
    ...item, slot: a.slot, at: a.at, title: a.title,
    occasion: a.slot === "snack" ? "snack" as const
      : occasionAt(a.at ?? (ctx?.day.date === a.date ? ctx.day.slots.find((s) => s.slot === a.slot)?.time ?? undefined : undefined)),
  })) : []);
