/** Byte-length-only telemetry for outbound photos. */
export type ImageBytesRecord = { purpose: string; image_bytes: number };

export function recordImageBytes(purpose: string, bytes: Uint8Array): ImageBytesRecord {
  const record: ImageBytesRecord = { purpose, image_bytes: bytes.byteLength };
  console.info("[media-telemetry]", record);
  return record;
}
