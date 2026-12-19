// Mirrors SQL health_samples.dedupe_key (rounds epoch to match numeric->bigint cast; includes type + device_label).
export function epochSeconds(iso: string): number {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new Error(`not an ISO 8601 timestamp: ${iso}`);
  return Math.round(ms / 1000);
}

export function dedupeKey(s: { vendor_sample_id?: string; type: string; start_time: string; end_time: string; device_label?: string }): string {
  const rest = s.vendor_sample_id ? s.vendor_sample_id : `${epochSeconds(s.start_time)}|${epochSeconds(s.end_time)}|${s.device_label ?? ""}`;
  return `${s.type}:${rest}`;
}
