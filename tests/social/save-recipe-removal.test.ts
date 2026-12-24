import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { interactPost } from "@/components/social/social-client";
import type { AccountHandle } from "@/lib/device/account";
import { allOps } from "@/lib/sync/idb";
import { enqueueWithRow } from "@/lib/sync/outbox";
import { resetTestAccount } from "@/tests/helpers/account";

const at = "2026-12-24T01:00:00.000Z";
const id = (n: number) => `33333333-3333-4333-8333-${String(n).padStart(12, "0")}`;

describe("saving a recipe from a post while a removed recipe waits on the phone", () => {
  let account: AccountHandle;
  let saved: unknown[];

  beforeEach(async () => {
    globalThis.indexedDB = new IDBFactory();
    account = await resetTestAccount();
    saved = [];
    // The sync never gets through, as on a weak network. A save must not wait for it.
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!new URL(String(input), "http://localhost").pathname.endsWith("/interact")) return new Promise<Response>(() => {});
      saved.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: true });
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  const queue = (recipe: string, kind: "update" | "delete") => enqueueWithRow(account, { id: recipe, name: "Rice bowl", rev: 2 }, {
    op_id: crypto.randomUUID(), entity: "recipes", entity_id: recipe, kind, base_rev: 1, payload: kind === "delete" ? {} : { id: recipe }, client_ts: at,
  });

  it("names the removed recipes, so the server does not answer with one of them", async () => {
    await queue(id(1), "delete");
    await queue(id(2), "update");
    await interactPost("post-1", { action: "save_recipe" });
    expect(saved).toEqual([{ action: "save_recipe", removed: [id(1)] }]);
    expect(await allOps(account)).toHaveLength(2);
  });

  it("names no more than the server takes, and drops the oldest", async () => {
    for (let n = 0; n < 102; n += 1) await queue(id(n), "delete");
    await interactPost("post-1", { action: "save_recipe" });
    const { removed } = saved[0] as { removed: string[] };
    expect([removed.length, removed[0], removed[99]]).toEqual([100, id(2), id(101)]);
  });

  it("names nothing without a removal, or for a like", async () => {
    await interactPost("post-1", { action: "save_recipe" });
    await queue(id(1), "delete");
    await interactPost("post-1", { action: "like" });
    expect(saved).toEqual([{ action: "save_recipe", removed: [] }, { action: "like" }]);
  });
});
