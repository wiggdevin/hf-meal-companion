/** SyncCard account email label and non-zero held-changes notice. */
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SyncCard, type SyncStatusState } from "@/components/SyncStatus";

describe("Data & account SyncCard", () => {
  it("labels the account email beside Sync now and reports held changes only when non-zero", () => {
    const base: SyncStatusState = { email: "signed-in@example.test", pending: 0,
      lastSync: "2026-09-20T12:00:00.000Z", error: null, syncing: false, loaded: true };
    const normal = html(<SyncCard state={base} onSync={() => {}} />);
    for (const s of ["Account email", "signed-in@example.test", "Sync now"]) expect(normal).toContain(s);
    expect(html(<SyncCard state={{ ...base, lastSync: null, held: 2 }} onSync={() => {}} />))
      .toContain("2 changes from before the update are held on this phone.");
    expect(html(<SyncCard state={{ ...base, lastSync: null, held: 0 }} onSync={() => {}} />))
      .not.toContain("held on this phone");
  });
});
