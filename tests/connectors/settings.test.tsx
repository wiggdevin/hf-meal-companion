// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import AiConnectorsSection, { connectorSnippets } from "@/components/settings/AiConnectorsSection";

const fetcher = vi.fn();
const mockPair = (first: unknown, second: unknown) =>
  fetcher.mockResolvedValueOnce(Response.json(first)).mockResolvedValueOnce(Response.json(second));
beforeEach(() => {
  unbindAccount(); markAccountReady(bindAccount(TEST_USER)); fetcher.mockReset();
  vi.stubGlobal("fetch", fetcher); vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {},
    addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("keeps copy snippets separate from a personal token and matches the plugin", () => {
  const examples = connectorSnippets("${MEAL_COMPANION_URL}");
  expect(JSON.parse(examples["Claude Code / Claude Plugin"])).toEqual(JSON.parse(readFileSync("plugin/.mcp.json", "utf8")));
  expect([JSON.parse(examples.Antigravity).mcpServers["meal-companion"].serverUrl,
    JSON.parse(examples["Claude Desktop"]).mcpServers["meal-companion"].command, examples["AG-UI 1.0"]])
    .toEqual(["${MEAL_COMPANION_URL}/api/mcp", "mcp-remote", "${MEAL_COMPANION_URL}/api/ag-ui"]);
});
it("mints only chosen scopes, dismisses the one-time value, then revokes", async () => {
  const token = { id: "one", label: "Home", scopes: ["read", "log:write"] };
  mockPair({ tokens: [] }, { connectors: [] }).mockResolvedValueOnce(Response.json({ token, raw: "one-time-fixture" }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  render(<AiConnectorsSection />);
  for (const label of ["Personal MCP tokens", "New token"]) fireEvent.click(await screen.findByText(label));
  fireEvent.change(await screen.findByLabelText("Token name"), { target: { value: "Home" } });
  for (const el of [screen.getByLabelText(/Set water totals/), screen.getByText("Create token")]) fireEvent.click(el);
  expect(await screen.findByText("one-time-fixture")).toBeTruthy();
  // The focus moves just after the token is drawn, so the test waits for it.
  await waitFor(() => expect(document.activeElement).toBe(screen.getByText(/only time you can see this token/)));
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({ label: "Home", scopes: token.scopes });
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(screen.queryByText("one-time-fixture")).toBeNull());
  for (const label of ["Revoke", "Revoke now"]) fireEvent.click(screen.getByText(label));
  await waitFor(() => expect(screen.queryByText("Home")).toBeNull());
  expect([fetcher.mock.calls[3][0], fetcher.mock.calls[3][1].method]).toEqual(["/api/connectors/tokens/one", "DELETE"]);
  for (const [, init] of fetcher.mock.calls) expect(init.headers.get("x-smc-account")).toBe(TEST_USER);
});
it("keeps PATs usable when agents fails, adds no unused connector, and still deletes a saved one", async () => {
  fetcher.mockResolvedValueOnce(Response.json({ tokens: [{ id: "tok-1", label: "CLI", scopes: ["read"],
    revoked_at: null, expires_at: null }] }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }));
  render(<AiConnectorsSection />);
  fireEvent.click(await screen.findByText("Personal MCP tokens"));
  expect([screen.getByText("CLI"), screen.getByText("New token")].every(Boolean)).toBe(true);
  expect([screen.queryByText("Saved AI connectors"), screen.queryByText("Add connector")]).toEqual([null, null]);
  cleanup(); fetcher.mockReset();
  mockPair({ tokens: [] }, { connectors: [{ id: "c1", label: "Bridge", endpoint: "http://localhost:3030", model: "", kind: "ag_ui",
    transport: "local_bridge", enabled: false, allowedData: ["message"], consentVersion: "1.0" }] })
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  render(<AiConnectorsSection />);
  fireEvent.click(await screen.findByText("Saved AI connectors"));
  expect(screen.getByText(/the app sends nothing to them/)).toBeTruthy();
  for (const label of ["Delete Bridge", "Delete now Bridge"]) fireEvent.click(screen.getByRole("button", { name: label }));
  await waitFor(() => expect(screen.queryByText("Bridge")).toBeNull());
  expect([fetcher.mock.calls[2][0], fetcher.mock.calls[2][1].method]).toEqual(["/api/connectors/agents/c1", "DELETE"]);
});
it("keeps the focus in the list when a saved connector is deleted, also the last one", async () => {
  const saved = (id: string, label: string) => ({ id, label, endpoint: "http://localhost:3030", model: "", kind: "ag_ui",
    transport: "local_bridge", enabled: false, allowedData: ["message"], consentVersion: "1.0" });
  mockPair({ tokens: [] }, { connectors: [saved("c1", "Bridge"), saved("c2", "Lab")] });
  render(<AiConnectorsSection />);
  fireEvent.click(await screen.findByText("Saved AI connectors"));
  for (const [label, next] of [["Bridge", "Saved AI connectors1"], ["Lab", "Connect an app"]]) {
    fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
    for (const verb of ["Delete", "Delete now"]) fireEvent.click(screen.getByRole("button", { name: `${verb} ${label}` }));
    await waitFor(() => expect(screen.queryByText(label)).toBeNull());
    await waitFor(() => expect(document.activeElement?.textContent).toBe(next));
  }
});
