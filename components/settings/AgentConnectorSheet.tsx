"use client";
import { useState } from "react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import GlassSelect from "@/components/ui/GlassSelect";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import { CONSENT_VERSION, type Connector } from "@/lib/ag-ui/connectors";
import { ALERT, CAPTION, FIELD_LABEL } from "./settings-styles";

export type ConnectorInput = Omit<Connector, "id">;
const PROVIDERS = [{ value: "ag_ui", label: "AG-UI 1.0" }, { value: "anthropic", label: "Claude" },
  { value: "openai_compatible", label: "ChatGPT-compatible" }, { value: "gemini", label: "Gemini / Antigravity" }];
const TRANSPORTS = [{ value: "local_bridge", label: "Subscription bridge on this device" },
  { value: "approved_remote", label: "Approved remote service" }];

export default function AgentConnectorSheet({ current, onClose, onSave }: {
  current?: Connector; onClose: () => void; onSave: (input: ConnectorInput) => Promise<void>;
}) {
  const [kind, setKind] = useState(current?.kind ?? "ag_ui"), [transport, setTransport] = useState(current?.transport ?? "local_bridge");
  const [allowedData, setAllowed] = useState<Connector["allowedData"]>(current?.allowedData ?? ["message"]);
  const [consent, setConsent] = useState(false), [error, setError] = useState(""), save = useButtonStatus();
  const select = (id: string, label: string, options: typeof PROVIDERS, value: string, onChange: (v: string) => void) => (
    <div className="flex flex-col gap-1"><label htmlFor={id} className={FIELD_LABEL}>{label}</label>
      <GlassSelect id={id} aria-label={label} options={options} value={value} onChange={(v) => { onChange(v); setConsent(false); }} /></div>
  );
  return <Sheet title={current ? "Edit connector" : "Connect your own AI"} onClose={onClose}>
    <form className="flex flex-col gap-4" onChange={() => setConsent(false)} onSubmit={async (e) => {
      e.preventDefault(); if (!consent) return; const d = new FormData(e.currentTarget); setError("");
      const res = await save.run(() => onSave({
        label: String(d.get("label")).trim(), endpoint: String(d.get("endpoint")).trim(), model: String(d.get("model")).trim(),
        kind, transport, enabled: d.has("enabled"), allowedData, consentVersion: CONSENT_VERSION,
      }));
      if (res.ok) onClose(); else setError("Could not save. Check the address and your connection.");
    }}>
      <Field id="agent-label" name="label" label="Connector name" required maxLength={80} defaultValue={current?.label} />
      {select("agent-kind", "Agent", PROVIDERS, kind, (v) => setKind(v as Connector["kind"]))}
      {select("agent-transport", "Connection", TRANSPORTS, transport, (v) => setTransport(v as Connector["transport"]))}
      <Field id="agent-endpoint" name="endpoint" type="url" label="Endpoint URL" required maxLength={2048}
        defaultValue={current?.endpoint} autoComplete="off"
        hint={transport === "local_bridge" ? "Use http://127.0.0.1 or http://localhost with your bridge port. Only this device can reach it."
          : "Use a trusted HTTPS address. Leave out keys, query parameters and passwords."} />
      <Field id="agent-model" name="model" label="Model (optional)" maxLength={128} defaultValue={current?.model} />
      <fieldset className="well p-3"><legend className={FIELD_LABEL}>Data to share</legend>
        <p className={CAPTION}>Your message is required. Choose any additional context.</p>
        {(["targets", "totals"] as const).map((v) => <label key={v} className={`flex min-h-11 items-center gap-3 ${FIELD_LABEL}`}>
          <input type="checkbox" checked={allowedData.includes(v)}
            onChange={(e) => setAllowed(e.target.checked ? [...allowedData, v] : allowedData.filter((i) => i !== v))} />
          {v === "targets" ? "Daily targets" : "Logged nutrition totals"}</label>)}
      </fieldset>
      <label className={`flex min-h-11 items-center gap-3 ${FIELD_LABEL}`}>
        <input name="enabled" type="checkbox" defaultChecked={current?.enabled} /> Enable this connector</label>
      <p className={CAPTION}>Saving records your choices. This version does not send messages to your agent.</p>
      <label className={`flex min-h-11 items-center gap-3 ${FIELD_LABEL}`}>
        <input type="checkbox" checked={consent} required onChange={(e) => { e.stopPropagation(); setConsent(e.target.checked); }} />
        I agree to share the selected data with this agent when enabled.</label>
      {error && <p className={ALERT} role="alert">{error}</p>}
      <Button type="submit" variant="primary" size="lg" block disabled={!consent} status={save.status}>Save connector</Button>
    </form>
  </Sheet>;
}
