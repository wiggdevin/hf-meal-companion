/** A queued write without its baseline can be older than the server's row. Its cuisines must not push out a newer pick. */
import { expect, it } from "vitest";
import { looseRecovery, payloadOf, type SettingsOp } from "@/lib/sync/settings-intents";

const rest = ["italian", "mexican", "greek", "indian", "japanese"];

it("keeps a cuisine that another phone picked later", () => {
  const row = { rev: 9, time_zone: "Europe/Lisbon", cuisines: [...rest, "african"] };
  const queued = [{
    op_id: "op-1", entity: "user_settings", entity_id: "me", kind: "update", base_rev: 7, client_ts: "2026-12-12T10:00:00.000Z",
    payload: { time_zone: "America/Denver", cuisines: ["thai", ...rest] },
  }] as unknown as SettingsOp[];
  const after = payloadOf(row, looseRecovery(row, queued), []);
  expect(after.cuisines).toEqual([...rest, "african"]);
  expect(after.time_zone).toBe("America/Denver");
});
