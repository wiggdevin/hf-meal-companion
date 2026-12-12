import { isIP } from "node:net";
import { z } from "zod";
import { CONSENT_VERSION, DATA, KINDS, TRANSPORTS, type Connector } from "@/lib/ag-ui/connectors";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";

/** Configuration only. No DNS lookup or outbound request. A future remote sender must pin
 * resolved public addresses and revalidate redirects. A local bridge is device-only. */
export function validateConnectorEndpoint(endpoint: string, transport: Connector["transport"]): boolean {
  if (/[\s\\?#@]/.test(endpoint) || !/^https?:\/\//.test(endpoint)) return false;
  let url: URL;
  try { url = new URL(endpoint); } catch { return false; }
  if (url.username || url.password || url.port === "0") return false;
  if (transport === "local_bridge") {
    return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(endpoint);
  }
  const host = url.hostname;
  // Only qualified DNS names on standard HTTPS port. URL normalizes decimal, short and hexadecimal IP literals.
  return transport === "approved_remote" && url.protocol === "https:"
    && (url.port === "" || url.port === "443") && !isIP(host)
    && host.length <= 253 && host.includes(".")
    && host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    && !/(^|\.)(localhost|local|internal|lan|home|localdomain|arpa|svc|nip\.io|sslip\.io|lvh\.me|xip\.io|localtest\.me|vcap\.me|traefik\.me|rbndr\.us)$/.test(host)
    && !/(^|[.-])metadata([.-]|$)/.test(host);
}

const consent = z.literal(CONSENT_VERSION);
const fields = z.strictObject({
  label: z.string().trim().min(1).max(80), kind: z.enum(KINDS), transport: z.enum(TRANSPORTS),
  endpoint: z.string().trim().min(1).max(2048), model: z.string().trim().max(128),
  allowedData: z.array(z.enum(DATA)).min(1).max(DATA.length)
    .refine(list => list.includes("message") && new Set(list).size === list.length),
  consentVersion: consent, enabled: z.boolean(),
});
export const patchSchema = fields.partial().extend({ consentVersion: consent })
  .refine(p => Object.keys(p).length > 1);
export const connectorSchema = fields.extend({
  model: fields.shape.model.default(""), enabled: fields.shape.enabled.default(false),
  allowedData: fields.shape.allowedData.default(["message"]),
}).refine(p => validateConnectorEndpoint(p.endpoint, p.transport));

// Project a fixed list even on writes. Sensitive columns never enter an API response.
const projection = "id,label,kind,transport,endpoint,model,enabled,allowedData:allowed_data,consentVersion:consent_version,created_at,updated_at";
const unavailable = () => new HttpError(503, "connectors_unavailable", "Could not access connectors.");
const missing = () => new HttpError(404, "not_found", "Connector not found.");
function row({ allowedData, consentVersion, ...rest }: z.infer<typeof connectorSchema>) {
  return { ...rest, allowed_data: allowedData, consent_version: consentVersion };
}

export const MAX_CONNECTORS_PER_USER = 20;

export async function listConnectors(userId: string) {
  const { data, error } = await adminClient().from("agent_connectors").select(projection)
    .eq("user_id", userId).order("created_at", { ascending: false }).limit(50);
  if (error) throw unavailable();
  return data ?? [];
}

export async function createConnector(userId: string, input: z.infer<typeof connectorSchema>) {
  const db = adminClient();
  const existing = await db.from("agent_connectors").select("id", { count: "exact", head: true })
    .eq("user_id", userId);
  if (existing.error) throw unavailable();
  if ((existing.count ?? 0) >= MAX_CONNECTORS_PER_USER) {
    throw new HttpError(409, "connector_limit", `You can keep up to ${MAX_CONNECTORS_PER_USER} connectors.`);
  }
  const { data, error } = await db.from("agent_connectors")
    .insert({ ...row(input), user_id: userId }).select(projection).single();
  if (error || !data) throw unavailable();
  return data;
}

export async function patchConnector(userId: string, id: string, patch: z.infer<typeof patchSchema>) {
  const db = adminClient();
  const previous = await db.from("agent_connectors").select(projection)
    .eq("user_id", userId).eq("id", id).maybeSingle();
  if (previous.error) throw unavailable();
  if (!previous.data) throw missing();
  const { label, kind, transport, endpoint, model, allowedData, enabled, updated_at } = previous.data;
  const input = connectorSchema.safeParse({ label, kind, transport, endpoint, model, allowedData, enabled, ...patch });
  if (!input.success) throw new HttpError(400, "invalid_connector", "Check the address and sharing options.");
  const { data, error } = await db.from("agent_connectors")
    .update({ ...row(input.data), updated_at: new Date().toISOString() })
    .eq("user_id", userId).eq("id", id).eq("updated_at", updated_at).select(projection).maybeSingle();
  if (error) throw unavailable();
  if (!data) throw new HttpError(409, "conflict", "This connector changed. Reload and try again.");
  return data;
}

export async function deleteConnector(userId: string, id: string) {
  const { data, error } = await adminClient().from("agent_connectors").delete()
    .eq("user_id", userId).eq("id", id).select("id").maybeSingle();
  if (error) throw unavailable();
  if (!data) throw missing();
}
