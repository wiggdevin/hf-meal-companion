import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRequestClient } from "@/lib/supabase/server";
import { HttpError, requireUser } from "./auth";
import { err, ok, req } from "@/tests/helpers/coloc/lib/server/_harness";

vi.mock("@/lib/supabase/server", () => ({ createRequestClient: vi.fn() }));
const mockedCreate = vi.mocked(createRequestClient);
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const S = "11111111-1111-1111-1111-111111111111";
const clientWith = (result: unknown) => ({ auth: { getClaims: vi.fn().mockResolvedValue(result) } } as never);
const acctReq = (id?: string) => req("/api/x", id ? { headers: { "x-smc-account": id } } : undefined);

describe("HttpError", () => {
  it("carries a status and a code, and defaults the message to the code", () => {
    const e = new HttpError(403, "forbidden");
    expect(e).toBeInstanceOf(Error);
    expect(e).toMatchObject({ status: 403, code: "forbidden", message: "forbidden" });
  });
});
describe("requireUser", () => {
  beforeEach(() => mockedCreate.mockReset());
  it.each([[S, S], [B, B]])("returns userId %s for matching header", async (sub, header) => {
    const client = clientWith(ok({ claims: { sub } }));
    mockedCreate.mockReturnValue(client);
    expect(await requireUser(acctReq(header))).toEqual({ userId: sub, client });
  });
  it.each([
    ["no claims", { data: null, error: null }, undefined, { status: 401, code: "unauthorized" }],
    ["account mismatch (Phase 9 §0.5a)", ok({ claims: { sub: B } }), A, { status: 409, code: "account_mismatch" }],
    ["missing header (old tabs)", ok({ claims: { sub: B } }), undefined, { status: 401, code: "account_header_required" }],
  ])("rejects %s", async (_l, result, header, expected) => {
    mockedCreate.mockReturnValue(clientWith(result));
    await expect(requireUser(acctReq(header))).rejects.toMatchObject(expected);
  });
  it("throws 401 when getClaims errors", async () => {
    mockedCreate.mockReturnValue(clientWith(err({ message: "bad jwt" })));
    await expect(requireUser(acctReq())).rejects.toBeInstanceOf(HttpError);
  });
});
