import { describe, expect, it } from "vitest";
import { z } from "zod";
import { HttpError } from "./auth";
import { jsonError, readJson, safeNextPath } from "./http";
import { req, withMutedError } from "@/tests/helpers/coloc/lib/server/_harness";

const schema = z.object({ name: z.string() });
const jsonReq = (body: string, headers: Record<string, string> = {}) => req("/api/x", { method: "POST", body, headers });

describe("jsonError", () => {
  it.each([
    ["maps HttpError to status/code/message", new HttpError(403, "forbidden", "Token lacks the scope."), 403,
      { error: "forbidden", message: "Token lacks the scope." }],
    ["maps anything else to generic 500", new Error("connection string postgres://user:secret@host"), 500,
      { error: "internal", message: "Something went wrong." }],
  ])("%s", async (_l, e, status, body) => {
    const res = jsonError(e);
    expect(res.status).toBe(status);
    if (status === 403) expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toEqual(body);
  });
  describe("server-side log", () => {
    it.each<[string, HttpError, string[], string[]]>([
      ["500 HttpError with cause name/code/message",
        new HttpError(500, "profile_read_failed", "Could not read profiles.", { cause: Object.assign(
          new Error('relation "user_dietary_profiles" does not exist'), { name: "PostgrestError", code: "42P01" }) }),
        ["profile_read_failed", "PostgrestError", "42P01", 'relation \\"user_dietary_profiles\\" does not exist'], []],
      ["503 HttpError with no cause", new HttpError(503, "nous_unconfirmed", "Refused."), ["nous_unconfirmed"], []],
      ["plain-object cause message only", new HttpError(500, "write_failed", "Could not save.",
        { cause: { message: "insert failed", details: "Key (email)=(someone@example.com)" } }),
      ["insert failed"], ["someone@example.com"]],
      ["does not log 4xx HttpError", new HttpError(404, "not_found", "No such row.", { cause: new Error("x") }), [], []],
    ])("%s", async (_l, e, inc, exc) => withMutedError(async (spy) => {
      const res = jsonError(e);
      if (e.code === "profile_read_failed") {
        expect([res.status, await res.json()])
          .toEqual([500, { error: "profile_read_failed", message: "Could not read profiles." }]);
      }
      if (e.status < 500) { expect(spy).not.toHaveBeenCalled(); return; }
      expect(spy).toHaveBeenCalledTimes(1);
      const line = spy.mock.calls[0].join(" ");
      for (const s of inc) expect(line).toContain(s);
      for (const s of exc) expect(line).not.toContain(s);
    }));
  });
});
describe("readJson", () => {
  it("returns the parsed body", async () => {
    await expect(readJson(jsonReq('{"name":"oats"}'), schema, 1024)).resolves.toEqual({ name: "oats" });
  });
  it.each([
    ["declared content-length over limit", jsonReq('{"name":"oats"}', { "content-length": "99999" }), 1024,
      { status: 413, code: "too_large" }],
    ["actual body over limit", jsonReq(`{"name":"${"x".repeat(80)}"}`), 32, { status: 413 }],
    ["non-JSON body", jsonReq("not json"), 1024, { status: 400, code: "bad_request" }],
  ])("rejects %s", async (_l, r, limit, exp) => { await expect(readJson(r, schema, limit)).rejects.toMatchObject(exp); });
  it("rejects a body that does not match the schema, without echoing it", async () => {
    const p = readJson(jsonReq('{"name":42,"secret":"hunter2"}'), schema, 1024);
    await expect(p).rejects.toMatchObject({ status: 400, code: "bad_request" });
    await p.catch((e: HttpError) => expect(e.message).not.toContain("hunter2"));
  });
});
describe("safeNextPath", () => {
  it("keeps a root-relative path", () => expect(safeNextPath("/foods?tab=eats")).toBe("/foods?tab=eats"));
  it("falls back to / for anything leaving origin", () => {
    for (const b of [null, "", "//evil.test/x", "/\\evil.test", "https://evil.test", "week", "/we\nek"]) {
      expect(safeNextPath(b)).toBe("/");
    }
  });
});
