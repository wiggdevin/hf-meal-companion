export const CONSENT_VERSION = "1.0";
export const KINDS = ["ag_ui", "openai_compatible", "anthropic", "gemini"] as const;
export const TRANSPORTS = ["approved_remote", "local_bridge"] as const;
export const DATA = ["message", "targets", "totals"] as const;

export type Connector = {
  id: string; label: string; endpoint: string; model: string; enabled: boolean;
  kind: typeof KINDS[number]; transport: typeof TRANSPORTS[number];
  allowedData: (typeof DATA[number])[]; consentVersion: string;
};
