/** Reads the viewed day once for a suggestion build and exposes its slot clock and formatted time. */
import type { SupabaseClient } from "@supabase/supabase-js";

export function viewedDay(admin: SupabaseClient, userId: string,
  clock: { tz: string; date: string; now?: string }, slot: string | undefined) {
  const viewed = import("@/lib/server/day-context").then(({ buildDayContext }) =>
    buildDayContext(admin, userId, clock.date, clock.tz, slot));
  return { viewed,
    slotClock: async (id: string) => (await viewed).slots.find((row) => row.slot === id)?.time ?? null,
    timeOfDay: () => new Intl.DateTimeFormat("en-US", { timeZone: clock.tz, hour: "numeric", minute: "2-digit" })
      .format(clock.now ? new Date(clock.now) : new Date()) };
}
