/** Finding #86: copyIssuedToken surfaces clipboard failures so a one-time token isn't lost silently. */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { copyIssuedToken, CopyTokenButton, healthSourceLabel, ingestAddress } from "@/components/HealthSourcesSheet";

const stubClip = (writeText: ReturnType<typeof vi.fn>) => vi.stubGlobal("navigator", { clipboard: { writeText } });
describe("HealthSourcesSheet token helpers", () => {
  beforeEach(() => stubClip(vi.fn().mockResolvedValue(undefined)));
  it("reports copied vs error from clipboard writeText", async () => {
    await expect(copyIssuedToken("tok-123")).resolves.toBe("copied");
    stubClip(vi.fn().mockRejectedValue(new Error("denied")));
    await expect(copyIssuedToken("tok-123")).resolves.toBe("error");
  });
  it.each([["idle", [">Copy<"]], ["copied", ["Copied"]], ["error", ["copy manually", "Couldn"]]] as const)(
    "renders CopyTokenButton status %s", (status, tokens) => {
      const markup = renderToStaticMarkup(<CopyTokenButton status={status} onCopy={() => {}} />);
      for (const token of tokens) expect(markup).toContain(token);
    },
  );
  it.each([
    ["the site itself", "https://app.example", undefined, "https://app.example"],
    ["another domain of production", "https://app.example", "https://www.app.example", "https://app.example"],
    ["the production address on vercel.app", "https://app.vercel.app", "https://app.vercel.app", "https://app.vercel.app"],
    ["one deployment of production", "https://app-1a2b3c.vercel.app", "https://app.example", "https://app.example"],
    ["a preview", "https://app-git-topic.vercel.app", null, null],
    ["a preview on its own domain", "https://staging.app.example", null, null],
    ["a developer's machine", "http://localhost:3000", undefined, null],
    ["a developer's machine with a certificate", "https://localhost:3000", undefined, null],
    ["a phone on a developer's network", "http://192.168.1.20:3000", undefined, null],
  ])("gives %s the address to keep, or none", (_page, page, site, kept) => {
    expect(ingestAddress(page, site)).toBe(kept && `${kept}/api/health/ingest`);
  });
  it("labels Shortcut and revoked Health Auto Export rows", () => {
    const row = (id: string, kind: "apple_health_shortcut" | "health_auto_export", device_label: string, revoked: boolean) =>
      healthSourceLabel({ id, kind, device_label, last_received_at: null, revoked });
    expect(row("shortcut", "apple_health_shortcut", "Apple Watch", false)).toBe("Apple Health Shortcut");
    expect(row("hae", "health_auto_export", "Health Auto Export", true)).toBe("Health Auto Export · revoked");
  });
});
