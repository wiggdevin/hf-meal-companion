// @vitest-environment jsdom
/** Phase 9 slice 1 r2 finding 6: export fetches bind the rendered account instead of reading the shared cookie. */
import { File as NodeFile } from "node:buffer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, bindAccount, unbindAccount } from "@/lib/device/account";
import { downloadEverything, downloadExport, exportHref, MAX_EXPORT_PAGES } from "@/lib/export-client";
import { claimsOf, expectJson } from "./_helpers";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", getClaims = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createRequestClient: () => ({ auth: { getClaims }, from: () => { throw new Error("no query may run"); } }),
}));
beforeEach(() => { unbindAccount(); getClaims.mockResolvedValue(claimsOf(B)); });
const deps = (fetchImpl: unknown) => ({ fetchImpl: fetchImpl as typeof fetch });
const page = (rows: string[], notices: string[], next: string | null) => {
  const headers = new Headers({ "x-export-notice-lines": String(notices.length) });
  if (next) headers.set("x-export-next-cursor", next);
  return new Response(["local_date,note", ...rows, ...notices.map((n) => `# ${n}`)].join("\r\n") + "\r\n", { status: 200, headers });
};
describe("downloadExport (client)", () => {
  it("builds query, rejects stale handle, aborts on mid-flight switch, and attaches account header", async () => {
    expect(exportHref("meals", "2026-09-01", "")).toBe("/api/export?kind=meals&format=csv&from=2026-09-01");
    const stale = bindAccount(A), d1 = deps(vi.fn());
    bindAccount(B);
    await expect(downloadExport(stale, "meals", "", "", d1)).rejects.toBeInstanceOf(AccountChanged);
    expect(d1.fetchImpl).not.toHaveBeenCalled();
    let answer!: (r: Response) => void;
    const d2 = deps(vi.fn(() => new Promise<Response>((r) => { answer = r; })));
    const pending = downloadExport(bindAccount(A), "meals", "", "", d2);
    bindAccount(B);
    answer(new Response("id,grams\n", { status: 200 }));
    await expect(pending).rejects.toBeInstanceOf(AccountChanged);
    const fetchImpl = vi.fn(async () => new Response("id,grams\n", { status: 200 })), d3 = deps(fetchImpl);
    const file = await downloadExport(bindAccount(A), "progress", "2026-09-01", "2026-09-22", d3);
    expect(new Headers((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].headers).get("x-smc-account")).toBe(A);
    expect([file.name, file.type]).toEqual(["progress-2026-09-01-2026-09-22.csv", "text/csv"]);
  });
});
describe("downloadExport over several CSV pages (W012, A086)", () => {
  it("follows cursors, merges header and notices once, caps pages, and makes no file on error", async () => {
    const f1 = vi.fn()
      .mockResolvedValueOnce(page(["2026-09-01,a", '2026-09-02,"two\r\n# lines"'],
        ["ODbL", "Export truncated: more rows exist. Re-request with cursor=c1 to get the rest."], "c1"))
      .mockResolvedValueOnce(page(["2026-09-03,c"], ["ODbL"], null)), d1 = deps(f1);
    const whole = await downloadExport(bindAccount(A), "meals", "", "", d1);
    expect([f1.mock.calls.length, (f1.mock.calls[1] as unknown as [string])[0]])
      .toEqual([2, "/api/export?kind=meals&format=csv&cursor=c1"]);
    expect(await whole.text()).toBe(
      ["local_date,note", "2026-09-01,a", '2026-09-02,"two', '# lines"', "2026-09-03,c", "# ODbL"].join("\r\n") + "\r\n");
    let n = 0;
    const d2 = deps(vi.fn(async () => page([`row-${++n}`], [`Export truncated: cursor=c${n}`], `c${n}`)));
    const text = await (await downloadExport(bindAccount(A), "meals", "", "", d2)).text();
    expect([vi.mocked(d2.fetchImpl).mock.calls.length, text.trimEnd().split("\r\n").at(-1),
      text.match(/Export truncated/g)?.length]).toEqual([MAX_EXPORT_PAGES, `# Export truncated: cursor=c${MAX_EXPORT_PAGES}`, 1]);
    const f3 = vi.fn().mockResolvedValueOnce(page(["2026-09-01,a"], ["Export truncated: cursor=c1"], "c1"))
      .mockResolvedValueOnce(new Response("{}", { status: 429 })), d3 = deps(f3);
    await expect(downloadExport(bindAccount(A), "meals", "", "", d3)).rejects.toThrow(/429/);
  });
});
describe("downloadEverything (client)", () => {
  const file = (end: string) => deps(vi.fn(async () => new Response(`{"data":{\n"Workouts":[\n{"title":"Synthetic run, 5 km"}\n]\n},\n${end}`)));
  it("reads the file, and names the parts that are missing from it", async () => {
    vi.stubGlobal("File", NodeFile); // Node made the answer, and the File of jsdom does not take a Blob of Node.
    const answer = file('"complete":true,"missing":[]}'), whole = await downloadEverything(bindAccount(A), answer);
    expect((vi.mocked(answer.fetchImpl).mock.calls[0] as unknown as [string])[0]).toBe("/api/export?kind=all");
    expect(JSON.parse(await whole.file.text())).toMatchObject({ data: { Workouts: [{ title: "Synthetic run, 5 km" }] }, complete: true });
    expect([whole.missing, whole.file.name, whole.file.type]).toEqual(["", "jados-my-data.json", "application/json"]);
    expect((await downloadEverything(bindAccount(A), file('"complete":false,"missing":["Workouts","Weight"]}'))).missing).toBe("Workouts, Weight");
    vi.unstubAllGlobals();
  });
  it("makes no file when it was cut off, was refused, or belongs to an account that left", async () => {
    const refused = deps(vi.fn(async () => new Response("{}", { status: 429 })));
    for (const d of [file(""), file('"complete":tr'), file("}"), refused]) await expect(downloadEverything(bindAccount(A), d)).rejects.toThrow();
    const late = deps(vi.fn(async () => { const res = new Response('\n"complete":true,"missing":[]}'); bindAccount(B); return res; }));
    await expect(downloadEverything(bindAccount(A), late)).rejects.toBeInstanceOf(AccountChanged);
  });
});
describe("GET /api/export account check", () => {
  it("answers 409 account_mismatch for another account's header and runs no export query", async () => {
    const { GET } = await import("@/app/api/export/route");
    const res = await GET(new Request("https://app.test/api/export?kind=meals", { headers: { "x-smc-account": A } }));
    expect(await expectJson(res, 409)).toMatchObject({ error: "account_mismatch" });
  });
});
