"use client";

import { useEffect, useState } from "react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import type { Connector } from "@/lib/ag-ui/connectors";
import { accountFetch, accountHandle, accountJson, onAccountGone } from "@/lib/device/account";
import { TOKEN_SCOPES, type TokenScope } from "@/lib/mcp/scopes";
import AgentConnectorSheet, { type ConnectorInput } from "./AgentConnectorSheet";
import Card from "./Card";
import SettingsSection from "./Section";
import { ALERT, CAPTION, FIELD_LABEL, ROW_TITLE } from "./settings-styles";

type Token = { id: string; label: string; scopes: TokenScope[]; revoked_at: string | null; expires_at: string | null };
const scopeNames: Record<TokenScope, string> = {
  read: "Read meals, targets, health data and coach chats. Ask the coach.",
  "log:write": "Set water totals", "constraints:write": "Change food and health rules",
  "shopping:read": "Read shopping lists", "shopping:write": "Add and check items",
  "foods:write": "Edit foods (reserved)", "health:read": "Read workouts, sleep and dynamic nutrition",
  "health:write": "Log workouts and sleep",
};

async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const account = accountHandle();
  const response = await accountFetch(account, `/api/connectors/${path}`, {
    method, cache: "no-store", ...(body ? { headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error(response.status === 409 && path === "tokens"
    ? "You can have 10 active tokens. Revoke one first." : "Could not save. Try again.");
  return response.status === 204 ? undefined as T : accountJson<T>(account, response);
}

function Copy({ text, target }: { text: string; target?: string }) {
  const copy = useButtonStatus();
  return <Button size="sm" status={copy.status} confirmLabel="Copied" errorLabel="Select manually"
    aria-label={target ? `Copy ${target}` : undefined}
    onClick={() => void copy.run(() => navigator.clipboard.writeText(text))}>Copy</Button>;
}

function TokenSheet({ created, close }: { created: (token: Token) => void; close: () => void }) {
  const [raw, setRaw] = useState("");
  const [error, setError] = useState("");
  const mint = useButtonStatus();
  if (raw) return (
    <Sheet title="Copy your token" onClose={close}>
      <div className="flex flex-col gap-4">
        <p className={CAPTION}>This is the only time you can see this token. Save it in a password manager.</p>
        <code className="well select-all break-all p-3 text-caption text-charcoal">{raw}</code>
        <Copy text={raw} target="token" />
        <Button variant="primary" onClick={close}>Done</Button>
      </div>
    </Sheet>
  );
  return (
    <Sheet title="New personal token" onClose={close}>
      <form className="flex flex-col gap-3" onSubmit={async event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const scopes = data.getAll("scope");
        if (!scopes.length) return setError("Choose at least one permission.");
        const result = await mint.run(() => request<{ token: Token; raw: string }>("tokens", "POST",
          { label: data.get("label"), scopes }));
        if (result.ok) { created(result.value.token); setRaw(result.value.raw); }
        else setError(result.error instanceof Error ? result.error.message : "Could not create the token.");
      }}>
        <Field id="token-label" name="label" label="Token name" maxLength={80} required />
        <p className={CAPTION}>Choose the minimum permissions. MCP setup and tool discovery require read.</p>
        {TOKEN_SCOPES.map(scope => (
          <label key={scope} className="flex min-h-11 items-center gap-3">
            <input type="checkbox" name="scope" value={scope} defaultChecked={scope === "read"} />
            <span className={FIELD_LABEL}>{scope}<span className={`block ${CAPTION}`}>{scopeNames[scope]}</span></span>
          </label>
        ))}
        {error && <p className={ALERT} role="alert">{error}</p>}
        <Button variant="primary" block size="lg" type="submit" status={mint.status}>Create token</Button>
      </form>
    </Sheet>
  );
}

export function connectorSnippets(origin: string) {
  const url = `${origin}/api/mcp`;
  const headers = { Authorization: "Bearer \${MEAL_COMPANION_TOKEN}" };
  const config = (entry: object) => JSON.stringify({ mcpServers: { "meal-companion": entry } }, null, 2);
  return {
    "Claude Code / Claude Plugin": config({ type: "http", url, headers }),
    "Claude Desktop": config({ command: "mcp-remote", args: [url, "--header", "Authorization:Bearer \${MEAL_COMPANION_TOKEN}"] }),
    Antigravity: config({ serverUrl: url, headers, variables: [{ name: "MEAL_COMPANION_TOKEN",
      title: "Personal Meal Companion token", link: `${origin}/settings` }] }),
    "AG-UI 1.0": `${origin}/api/ag-ui`,
  };
}

function Remove({ label, target, remove }: { label: string; target?: string; remove: () => Promise<void> }) {
  const [confirm, setConfirm] = useState(false);
  const action = useButtonStatus();
  const verb = confirm ? `${label} now` : label;
  return (
    <div className="flex flex-wrap gap-1">
      <Button variant="danger" size="sm" status={action.status} errorLabel="Try again"
        aria-label={target ? `${verb} ${target}` : undefined}
        onClick={() => confirm ? void action.run(remove) : setConfirm(true)}>
        {verb}
      </Button>
      {confirm && <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>}
    </div>
  );
}

export function AiConnectorsSection() {
  const [tokens, setTokens] = useState<Token[]>([]);
  const [agents, setAgents] = useState<Connector[]>([]);
  const [agentsError, setAgentsError] = useState(false);
  const [sheet, setSheet] = useState<"token" | "new" | Connector | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    const unsubscribe = onAccountGone(() => {
      live = false;
      setSheet(null); setTokens([]); setAgents([]); setAgentsError(false); setState("failed");
    });
    void Promise.allSettled([
      request<{ tokens: Token[] }>("tokens"),
      request<{ connectors: Connector[] }>("agents"),
    ]).then(([personal, saved]) => {
      if (!live) return;
      if (personal.status === "rejected") {
        setState("failed");
        return;
      }
      setTokens(personal.value.tokens.filter(t => !t.revoked_at && (!t.expires_at || Date.parse(t.expires_at) > Date.now())));
      if (saved.status === "fulfilled") {
        setAgents(saved.value.connectors);
        setAgentsError(false);
      } else {
        setAgents([]);
        setAgentsError(true);
      }
      setState("ready");
    });
    return () => { live = false; unsubscribe(); };
  }, [retry]);

  const close = () => setSheet(null);
  const editing = typeof sheet === "object" && sheet ? sheet : undefined;
  async function save(input: ConnectorInput) {
    const { connector } = await request<{ connector: Connector }>(
      editing ? `agents/${editing.id}` : "agents", editing ? "PATCH" : "POST", input);
    setAgentsError(false);
    setAgents(rows => [connector, ...rows.filter(row => row.id !== connector.id)]);
  }
  return (
    <SettingsSection title="AI Connectors & MCP">
      <Card>
        <p className={CAPTION}>Give each app its own token so you can revoke access separately.</p>
        {state === "loading" && <p role="status" className={CAPTION}>Loading connections…</p>}
        {state === "failed" && <Button onClick={() => { setState("loading"); setRetry(n => n + 1); }}>Retry connections</Button>}
        {state === "ready" && <>
          <Disclosure variant="row" title="Personal MCP tokens" aside={String(tokens.length)}>
            {tokens.map(t => (
              <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0 break-words">
                  <p className={ROW_TITLE}>{t.label}</p><p className={CAPTION}>{t.scopes.join(", ")}</p>
                </div>
                <Remove label="Revoke" target={t.label} remove={async () => {
                  await request(`tokens/${t.id}`, "DELETE");
                  setTokens(rows => rows.filter(row => row.id !== t.id));
                }} />
              </div>
            ))}
            <Button onClick={() => setSheet("token")} aria-haspopup="dialog">New token</Button>
          </Disclosure>
          <Disclosure variant="row" divider title="Connect an app">
            <p className={CAPTION}>Set MEAL_COMPANION_TOKEN privately. Claude Desktop needs mcp-remote on your PATH.
              Use a bearer token with read access for AG-UI.</p>
            {Object.entries(connectorSnippets(window.location.origin)).map(([title, text]) => (
              <div key={title} className="py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={FIELD_LABEL}>{title}</span><Copy text={text} target={title} />
                </div>
                <pre className="well mt-2 whitespace-pre-wrap break-all p-3 text-tiny text-charcoal">{text}</pre>
              </div>
            ))}
            <p className={CAPTION}>ChatGPT’s native connector is pending OAuth 2.1 support.</p>
          </Disclosure>
          <Disclosure variant="row" divider title="Connect your own AI" aside={agentsError ? "Unavailable" : undefined}>
            <p className={CAPTION}>Configure a subscription bridge on this device or a trusted remote service.</p>
            {agents.map(agent => (
              <div key={agent.id} className="flex flex-wrap items-center gap-2 py-2">
                <div className="min-w-0 flex-1 break-words">
                  <span className={`block ${FIELD_LABEL}`}>{agent.label} · {agent.enabled ? "Enabled" : "Off"}</span>
                  <span className={`block ${CAPTION}`}>Saved locally for upcoming transport support (outbound dispatch is off until enabled).</span>
                </div>
                <Button size="sm" aria-label={`Edit ${agent.label}`} onClick={() => setSheet(agent)}>Edit</Button>
                <Remove label="Delete" target={agent.label} remove={async () => {
                  await request(`agents/${agent.id}`, "DELETE");
                  setAgents(rows => rows.filter(row => row.id !== agent.id));
                }} />
              </div>
            ))}
            <Button onClick={() => setSheet("new")} aria-haspopup="dialog">Add connector</Button>
          </Disclosure>
          {agentsError && <p role="status" className={`${CAPTION} pt-2`}>Agent connectors unavailable right now</p>}
        </>}
      </Card>
      {sheet === "token" && <TokenSheet created={token => setTokens(rows => [token, ...rows])} close={close} />}
      {(sheet === "new" || editing) && <AgentConnectorSheet current={editing} onSave={save} onClose={close} />}
    </SettingsSection>
  );
}
export default AiConnectorsSection;
