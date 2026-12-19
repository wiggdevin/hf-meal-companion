import type { SupabaseClient } from "@supabase/supabase-js";
import type { ComposePorts } from "@/lib/coach/compose";

export function composePoolPorts(
  client: SupabaseClient, admin: SupabaseClient, now?: string, day?: string,
): Pick<ComposePorts, "pool" | "poolRefs" | "universeRefs" | "openWorld" | "focus"> {
  return {
    focus: async (uid, date) => {
      const viewed = date ?? day;
      if (!viewed) return undefined;
      const { focusRankingFor } = await import("@/lib/server/shopping-focus");
      return focusRankingFor(client, uid, viewed, now ? new Date(now) : new Date());
    },
    pool: async (uid) => {
      const [{ foodsFor }, { eligibleFoods }] = await Promise.all([
        import("@/lib/server/day-context"), import("@/lib/server/eligible-foods"),
      ]);
      const [foods, eligible] = await Promise.all([foodsFor(admin, uid), eligibleFoods(client, uid)]);
      const admitted = new Set(eligible.eligibleFoodIds);
      return Object.fromEntries(Object.entries(foods).filter(([id]) => admitted.has(id)));
    },
    poolRefs: async (uid) => (await import("@/lib/server/day-context")).userFoodRefIds(admin, uid),
    universeRefs: async (uid, poolIds) => (await import("@/lib/server/universe-refs")).universeFoodRefs(admin, uid, poolIds),
    openWorld: async (uid) => {
      const { mealSnapshotV3 } = await import("@/lib/server/meal-snapshot-v3");
      const snapshot = await mealSnapshotV3(client, uid, now ? new Date(now) : new Date());
      if (!("world" in snapshot) || snapshot.world !== "open") return null;
      const [{ openWorldInputs }, { foodsFor }] = await Promise.all([
        import("@/lib/meals/open-world"), import("@/lib/server/day-context"),
      ]);
      return openWorldInputs(snapshot, await foodsFor(admin, uid));
    },
  };
}
