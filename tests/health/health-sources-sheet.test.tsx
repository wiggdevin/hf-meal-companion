/** Finding #86: copyIssuedToken surfaces clipboard failures so a one-time token isn't lost silently. */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { copyIssuedToken, CopyTokenButton, healthSourceLabel } from "@/components/HealthSourcesSheet";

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
  it("labels Shortcut and revoked Health Auto Export rows", () => {
    const row = (id: string, kind: "apple_health_shortcut" | "health_auto_export", device_label: string, revoked: boolean) =>
      healthSourceLabel({ id, kind, device_label, last_received_at: null, revoked });
    expect(row("shortcut", "apple_health_shortcut", "Apple Watch", false)).toBe("Apple Health Shortcut");
    expect(row("hae", "health_auto_export", "Health Auto Export", true)).toBe("Health Auto Export · revoked");
  });
});
