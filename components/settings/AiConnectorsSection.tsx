"use client";
import { useEffect, useRef, useState } from "react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import type { Connector } from "@/lib/ag-ui/connectors";
import { accountFetch, accountHandle, accountJson, onAccountGone } from "@/lib/device/account";
import { TOKEN_SCOPES, type TokenScope } from "@/lib/mcp/scopes";
import OnPage from "./OnPage";
import SettingsSection from "./Section";
import { ALERT, CAPTION, FIELD_LABEL, ROW_TITLE } from "./settings-styles";

type Token = { id: string; label: string; scopes: TokenScope[]; revoked_at: string | null; expires_at: string | null };
const SCOPE_NAMES: Record<TokenScope, string> = {
  read: "Read meals, targets, health data and coach chats", "log:write": "Set water totals. Ask the coach (also needs read)",
  "constraints:write": "Change food and health rules", "shopping:read": "Read shopping lists", "shopping:write": "Add and check items",
  "foods:write": "Edit foods (reserved)", "health:read": "Read workouts, sleep and dynamic nutrition", "health:write": "Log workouts and sleep",
};
async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const account = accountHandle();
  const res = await accountFetch(account, `/api/connectors/${path}`, {
    method, cache: "no-store", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new Error(res.status === 409 && path === "tokens"
    ? "You can have 10 active tokens. Revoke one first." : "Could not save. Try again.");
  return res.status === 204 ? undefined as T : accountJson<T>(account, res);
}
export function connectorSnippets(origin: string) {
  const url = `${origin}/api/mcp`, headers = { Authorization: "Bearer \${MEAL_COMPANION_TOKEN}" };
  const cfg = (entry: object) => JSON.stringify({ mcpServers: { "meal-companion": entry } }, null, 2);
  return {
    "Claude Code / Claude Plugin": cfg({ type: "http", url, headers }),
    "Claude Desktop": cfg({ command: "mcp-remote", args: [url, "--header", "Authorization:Bearer \${MEAL_COMPANION_TOKEN}"] }),
    Antigravity: cfg({ serverUrl: url, headers, variables: [{ name: "MEAL_COMPANION_TOKEN", title: "Personal Meal Companion token", link: `${origin}/settings#health` }] }),
    "AG-UI 1.0": `${origin}/api/ag-ui`,
  };
}
function Copy({ text, target }: { text: string; target?: string }) {
  const c = useButtonStatus();
  return <Button size="sm" status={c.status} confirmLabel="Copied" errorLabel="Select manually"
    aria-label={target ? `Copy ${target}` : undefined} onClick={() => void c.run(() => navigator.clipboard.writeText(text))}>Copy</Button>;
}
export function Remove({ label, target, disabled, remove }: { label: string; target?: string; disabled?: boolean; remove: () => Promise<void> }) {
  const [confirm, setConfirm] = useState(false), act = useButtonStatus(), verb = confirm ? `${label} now` : label;
  return <div className="flex flex-wrap gap-1">
    <Button variant="danger" size="sm" status={act.status} disabled={disabled} errorLabel="Try again" aria-label={target ? `${verb} ${target}` : undefined}
      onClick={() => (confirm ? void act.run(remove) : setConfirm(true))}>{verb}</Button>
    {confirm && <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>}
  </div>;
}
function TokenSheet({ created, close }: { created: (t: Token) => void; close: () => void }) {
  const [raw, setRaw] = useState(""), [error, setError] = useState(""), mint = useButtonStatus();
  // The token takes the place of the form, so the pressed button is gone: the warning takes focus and is read out.
  const once = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (raw) once.current?.focus(); }, [raw]);
  if (raw) return <Sheet title="Copy your token" onClose={close}><div className="flex flex-col gap-4">
    <p ref={once} tabIndex={-1} className={`outline-none ${CAPTION}`}>This is the only time you can see this token. Save it in a password manager.</p>
    <code className="well select-all break-all p-3 text-caption text-charcoal">{raw}</code>
    <Copy text={raw} target="token" /><Button variant="primary" onClick={close}>Done</Button>
  </div></Sheet>;
  return <Sheet title="New personal token" onClose={close}><form className="flex flex-col gap-3" onSubmit={async (e) => {
    e.preventDefault(); const data = new FormData(e.currentTarget), scopes = data.getAll("scope");
    if (!scopes.length) return setError("Choose at least one permission.");
    const res = await mint.run(() => request<{ token: Token; raw: string }>("tokens", "POST", { label: data.get("label"), scopes }));
    if (res.ok) { created(res.value.token); setRaw(res.value.raw); }
    else setError(res.error instanceof Error ? res.error.message : "Could not create the token.");
  }}>
    <Field id="token-label" name="label" label="Token name" maxLength={80} required />
    <p className={CAPTION}>Choose the minimum permissions. MCP setup and tool discovery require read.</p>
    {TOKEN_SCOPES.map((s) => <label key={s} className="flex min-h-11 items-center gap-3">
      <input type="checkbox" name="scope" value={s} defaultChecked={s === "read"} />
      <span className={FIELD_LABEL}>{s}<span className={`block ${CAPTION}`}>{SCOPE_NAMES[s]}</span></span>
    </label>)}
    {error && <p className={ALERT} role="alert">{error}</p>}
    <Button variant="primary" block size="lg" type="submit" status={mint.status}>Create token</Button>
  </form></Sheet>;
}

export default function AiConnectorsSection() {
  const [tokens, setTokens] = useState<Token[]>([]), [agents, setAgents] = useState<Connector[] | null>([]), [minting, setMinting] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading"), [retry, setRetry] = useState(0);
  // Take the focus of a token or a connector that is gone.
  const add = useRef<HTMLButtonElement>(null), saved = useRef<HTMLDivElement>(null), connect = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    const off = onAccountGone(() => { live = false; setMinting(false); setTokens([]); setAgents([]); setState("failed"); });
    void Promise.allSettled([request<{ tokens: Token[] }>("tokens"), request<{ connectors: Connector[] }>("agents")]).then(([p, a]) => {
      if (!live) return;
      if (p.status === "rejected") { setState("failed"); return; }
      setTokens(p.value.tokens.filter((t) => !t.revoked_at && (!t.expires_at || Date.parse(t.expires_at) > Date.now())));
      setAgents(a.status === "fulfilled" ? a.value.connectors : null); setState("ready");
    });
    return () => { live = false; off(); };
  }, [retry]);
  return <SettingsSection title="Other AI apps">
    <p className={`m-0 ${CAPTION}`}>Let an app such as Claude use your meals and your plan. You choose what each app can read or change, and you can take its token back at any time.</p>
    {state === "loading" && <p role="status" className={`m-0 ${CAPTION}`}>Loading connections…</p>}
    {state === "failed" && <Button onClick={() => { setState("loading"); setRetry((n) => n + 1); }}>Retry connections</Button>}
    {state === "ready" && <div className="flex flex-col">
      <Disclosure variant="row" title="Personal MCP tokens" aside={String(tokens.length)}>
        {tokens.map((t) => <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div className="min-w-0 break-words"><p className={ROW_TITLE}>{t.label}</p><p className={CAPTION}>{t.scopes.join(", ")}</p></div>
          <Remove label="Revoke" target={t.label} remove={async () => {
            await request(`tokens/${t.id}`, "DELETE"); setTokens((rows) => rows.filter((r) => r.id !== t.id)); add.current?.focus();
          }} />
        </div>)}
        <Button ref={add} onClick={() => setMinting(true)} aria-haspopup="dialog">New token</Button>
      </Disclosure>
      <div ref={connect}><Disclosure variant="row" divider title="Connect an app">
        <p className={CAPTION}>Set MEAL_COMPANION_TOKEN privately. Claude Desktop needs mcp-remote on your PATH. AG-UI needs a token with read and log:write.</p>
        {Object.entries(connectorSnippets(window.location.origin)).map(([title, text]) => <div key={title} className="py-2">
          <div className="flex flex-wrap items-center justify-between gap-2"><span className={FIELD_LABEL}>{title}</span><Copy text={text} target={title} /></div>
          <pre className="well mt-2 whitespace-pre-wrap break-all p-3 text-tiny text-charcoal">{text}</pre>
        </div>)}
        <p className={CAPTION}>ChatGPT’s native connector is pending OAuth 2.1 support.</p>
      </Disclosure></div>
      {agents === null && <p className={`m-0 border-t border-hairline pt-4 ${CAPTION}`}>Couldn’t load your saved AI connectors.</p>}
      {agents !== null && agents.length > 0 && <div ref={saved}><Disclosure variant="row" divider title="Saved AI connectors" aside={String(agents.length)}>
        <p className={CAPTION}>These are saved but not in use: the app sends nothing to them.</p>
        {agents.map((a) => <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span className={`min-w-0 break-words ${ROW_TITLE}`}>{a.label}</span>
          <Remove label="Delete" target={a.label} remove={async () => {
            await request(`agents/${a.id}`, "DELETE"); setAgents((rows) => rows && rows.filter((r) => r.id !== a.id));
            (agents.length > 1 ? saved : connect).current?.querySelector("button")?.focus();
          }} />
        </div>)}
      </Disclosure></div>}
    </div>}
    {minting && <OnPage><TokenSheet created={(t) => setTokens((rows) => [t, ...rows])} close={() => setMinting(false)} /></OnPage>}
  </SettingsSection>;
}
