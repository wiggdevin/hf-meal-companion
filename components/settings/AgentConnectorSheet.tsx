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
const providers = [
  { value: "ag_ui", label: "AG-UI 1.0" }, { value: "anthropic", label: "Claude" },
  { value: "openai_compatible", label: "ChatGPT-compatible" },
  { value: "gemini", label: "Gemini / Antigravity" },
];
const transports = [
  { value: "local_bridge", label: "Subscription bridge on this device" },
  { value: "approved_remote", label: "Approved remote service" },
];

export default function AgentConnectorSheet({ current, onClose, onSave }: {
  current?: Connector; onClose: () => void; onSave: (input: ConnectorInput) => Promise<void>;
}) {
  const [kind, setKind] = useState(current?.kind ?? "ag_ui");
  const [transport, setTransport] = useState(current?.transport ?? "local_bridge");
  const [allowedData, setAllowed] = useState<Connector["allowedData"]>(current?.allowedData ?? ["message"]);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState("");
  const save = useButtonStatus();
  const local = transport === "local_bridge";
  return (
    <Sheet title={current ? "Edit connector" : "Connect your own AI"} onClose={onClose}>
      <form className="flex flex-col gap-4" onChange={() => setConsent(false)}
        onSubmit={async event => {
          event.preventDefault();
          if (!consent) return;
          const data = new FormData(event.currentTarget);
          setError("");
          const result = await save.run(() => onSave({
            label: String(data.get("label")).trim(), endpoint: String(data.get("endpoint")).trim(),
            model: String(data.get("model")).trim(), kind, transport, enabled: data.has("enabled"),
            allowedData, consentVersion: CONSENT_VERSION,
          }));
          if (result.ok) onClose();
          else setError("Could not save. Check the address and your connection.");
        }}>
        <Field id="agent-label" name="label" label="Connector name" required maxLength={80} defaultValue={current?.label} />
        <div className="flex flex-col gap-1">
          <label htmlFor="agent-kind" className={FIELD_LABEL}>Agent</label>
          <GlassSelect id="agent-kind" aria-label="Agent" options={providers} value={kind}
            onChange={v => { setKind(v as Connector["kind"]); setConsent(false); }} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="agent-transport" className={FIELD_LABEL}>Connection</label>
          <GlassSelect id="agent-transport" aria-label="Connection" options={transports} value={transport}
            onChange={v => { setTransport(v as Connector["transport"]); setConsent(false); }} />
        </div>
        <Field id="agent-endpoint" name="endpoint" type="url" label="Endpoint URL" required
          maxLength={2048} defaultValue={current?.endpoint} autoComplete="off"
          hint={local ? "Use http://127.0.0.1 or http://localhost with your bridge port. Only this device can reach it."
            : "Use a trusted HTTPS address. Leave out keys, query parameters and passwords."} />
        <Field id="agent-model" name="model" label="Model (optional)" maxLength={128} defaultValue={current?.model} />
        <fieldset className="well p-3">
          <legend className={FIELD_LABEL}>Data to share</legend>
          <p className={CAPTION}>Your message is required. Choose any additional context.</p>
          {(["targets", "totals"] as const).map(value => (
            <label key={value} className={`flex min-h-11 items-center gap-3 ${FIELD_LABEL}`}>
              <input type="checkbox" checked={allowedData.includes(value)}
                onChange={event => setAllowed(event.target.checked
                  ? [...allowedData, value] : allowedData.filter(item => item !== value))} />
              {value === "targets" ? "Daily targets" : "Logged nutrition totals"}
            </label>
          ))}
        </fieldset>
        <label className={`flex min-h-11 items-center gap-3 ${FIELD_LABEL}`}>
          <input name="enabled" type="checkbox" defaultChecked={current?.enabled} /> Enable this connector
        </label>
        <p className={CAPTION}>Saving records your choices. This version does not send messages to your agent.</p>
        <label className={`flex min-h-11 items-center gap-3 ${FIELD_LABEL}`}>
          <input type="checkbox" checked={consent} required
            onChange={event => { event.stopPropagation(); setConsent(event.target.checked); }} />
          I agree to share the selected data with this agent when enabled.
        </label>
        {error && <p className={ALERT} role="alert">{error}</p>}
        <Button type="submit" variant="primary" size="lg" block disabled={!consent} status={save.status}>
          Save connector
        </Button>
      </form>
    </Sheet>
  );
}
