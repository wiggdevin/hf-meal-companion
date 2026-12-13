// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import AiConnectorsSection, { connectorSnippets } from "@/components/settings/AiConnectorsSection";
import AgentConnectorSheet from "@/components/settings/AgentConnectorSheet";

const fetcher = vi.fn();
beforeEach(() => {
  unbindAccount();
  markAccountReady(bindAccount(TEST_USER));
  fetcher.mockReset();
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {},
    addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("keeps copy snippets separate from a personal token and matches the plugin", () => {
  const examples = connectorSnippets("${MEAL_COMPANION_URL}");
  expect(JSON.parse(examples["Claude Code / Claude Plugin"])).toEqual(JSON.parse(readFileSync("plugin/.mcp.json", "utf8")));
  expect(JSON.parse(examples.Antigravity).mcpServers["meal-companion"].serverUrl).toBe("${MEAL_COMPANION_URL}/api/mcp");
  expect(JSON.parse(examples["Claude Desktop"]).mcpServers["meal-companion"].command).toBe("mcp-remote");
  expect(examples["AG-UI 1.0"]).toBe("${MEAL_COMPANION_URL}/api/ag-ui");
});

it("mints only chosen scopes, dismisses the one-time value, then revokes", async () => {
  const token = { id: "one", label: "Home", scopes: ["read", "log:write"] };
  fetcher.mockResolvedValueOnce(Response.json({ tokens: [] }))
    .mockResolvedValueOnce(Response.json({ connectors: [] }))
    .mockResolvedValueOnce(Response.json({ token, raw: "one-time-fixture" }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  render(<AiConnectorsSection />);
  fireEvent.click(await screen.findByText("Personal MCP tokens"));
  fireEvent.click(await screen.findByText("New token"));
  fireEvent.change(await screen.findByLabelText("Token name"), { target: { value: "Home" } });
  fireEvent.click(screen.getByLabelText(/Set water totals/));
  fireEvent.click(screen.getByText("Create token"));
  expect(await screen.findByText("one-time-fixture")).toBeTruthy();
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({ label: "Home", scopes: token.scopes });
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(screen.queryByText("one-time-fixture")).toBeNull());
  fireEvent.click(screen.getByText("Revoke"));
  fireEvent.click(screen.getByText("Revoke now"));
  await waitFor(() => expect(screen.queryByText("Home")).toBeNull());
  expect(fetcher.mock.calls[3][0]).toBe("/api/connectors/tokens/one");
  expect(fetcher.mock.calls[3][1].method).toBe("DELETE");
  for (const [, init] of fetcher.mock.calls) expect(init.headers.get("x-smc-account")).toBe(TEST_USER);
});

it("requires consent again after changing the data or destination", async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  render(<AgentConnectorSheet onClose={vi.fn()} onSave={save} />);
  fireEvent.change(await screen.findByLabelText("Connector name"), { target: { value: "Bridge" } });
  fireEvent.change(screen.getByLabelText("Endpoint URL"), { target: { value: "http://localhost" } });
  const consent = screen.getByLabelText(/I agree/) as HTMLInputElement;
  expect(consent.checked).toBe(false);
  fireEvent.click(consent);
  fireEvent.click(screen.getByLabelText("Daily targets"));
  expect(consent.checked).toBe(false);
  fireEvent.click(consent);
  fireEvent.change(screen.getByLabelText("Endpoint URL"), { target: { value: "http://localhost:3000" } });
  expect(consent.checked).toBe(false);
  fireEvent.click(consent);
  fireEvent.click(screen.getByText("Save connector"));
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
    transport: "local_bridge", enabled: false, allowedData: ["message", "targets"], consentVersion: "1.0",
  })));
});

it("keeps PATs usable when agents fails and shows honest copy for saved connectors", async () => {
  const token = { id: "tok-1", label: "CLI", scopes: ["read"], revoked_at: null, expires_at: null };
  fetcher.mockResolvedValueOnce(Response.json({ tokens: [token] }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }));
  render(<AiConnectorsSection />);
  expect(await screen.findByText("Agent connectors unavailable right now")).toBeTruthy();
  fireEvent.click(screen.getByText("Personal MCP tokens"));
  expect(screen.getByText("CLI")).toBeTruthy();
  expect(screen.getByText("New token")).toBeTruthy();

  cleanup();
  fetcher.mockReset();
  fetcher.mockResolvedValueOnce(Response.json({ tokens: [] }))
    .mockResolvedValueOnce(Response.json({ connectors: [{
      id: "c1", label: "Bridge", endpoint: "http://localhost:3030", model: "",
      kind: "ag_ui", transport: "local_bridge", enabled: false,
      allowedData: ["message"], consentVersion: "1.0",
    }] }));
  render(<AiConnectorsSection />);
  expect(await screen.findByText(/Saved locally for upcoming transport support/)).toBeTruthy();
});
