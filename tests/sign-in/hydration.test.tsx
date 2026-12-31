// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://app.example/sign-in" }
/** The server draws the sign-in page without its address. What the address says is added once the page is up. */
import { act } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import SignInPage from "@/app/sign-in/page";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import { CALLBACK_ERRORS, callbackErrorText } from "@/app/auth/callback/errors";

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ""; });

/** The server's page first, then the browser taking it over at this address. */
async function hydrate(search: string) {
  act(() => root?.unmount()); document.body.innerHTML = "";
  window.history.replaceState(null, "", "/sign-in");
  const host = document.body.appendChild(document.createElement("div"));
  host.innerHTML = renderToString(<SignInPage />);
  window.history.replaceState(null, "", `/sign-in${search}`);
  const mismatch = vi.fn();
  await act(async () => { root = hydrateRoot(host, <SignInPage />, { onRecoverableError: mismatch }); });
  expect(mismatch).not.toHaveBeenCalled();
  return { alert: host.querySelector('[role="alert"]')?.textContent ?? null, status: host.querySelector('[role="status"]')?.textContent ?? null };
}

describe("the links under the sign-in form", () => {
  const links = (html: string) => [...new DOMParser().parseFromString(html, "text/html").querySelectorAll("main a")].map((a) => a.getAttribute("href"));
  const capabilities = { coach: false, scan: false, captureMethods: [] };
  it.each([
    ["on", { ...capabilities, membership: true as const }, ["/privacy", "/pricing", "/refunds"]], ["off", capabilities, ["/privacy"]],
  ])("memberships %s: links to the pages that are there", (_, value, hrefs) => {
    const html = renderToString(<CapabilitiesProvider value={value}><SignInPage /></CapabilitiesProvider>);
    expect(links(html)).toEqual(hrefs);
    expect(html).not.toContain("never see your data");
  });
});

describe("the sign-in page with a message in its address", () => {
  it.each(Object.keys(CALLBACK_ERRORS))("shows the line for %s, and matches what the server drew", async (code) => {
    const { alert } = await hydrate(`?error=${code}`);
    expect(alert).not.toBeNull();
    expect(alert).toBe(callbackErrorText(code));
  });
  it("words a dead link and a rate limit in plain language", async () => {
    const dead = (await hydrate("?error=exchange_failed")).alert;
    expect(dead).toContain("That link didn't work");
    expect(dead).toContain("use the code from the email");
    expect((await hydrate("?error=rate_limited")).alert).toContain("Wait a minute");
  });
  it("says that the account was deleted, and matches what the server drew", async () => {
    expect((await hydrate("?deleted=1")).status).toContain("Your account was deleted");
  });
  it.each(["", "?error=toString"])("shows no message for %j", async (search) => {
    expect(await hydrate(search)).toEqual({ alert: null, status: null });
  });
});
