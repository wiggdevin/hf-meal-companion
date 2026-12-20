/** Strip EXIF/XMP/GPS/COM and non-essential PNG chunks before model calls; fail closed on malformed bytes. */
export class UnparseableImage extends Error {}
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_KEEP_CHUNKS = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "bKGD"]);
function copyScan(bytes: Uint8Array, start: number, out: number[]): number {
  for (let k = start; k + 1 < bytes.length;) {
    if (bytes[k] !== 0xff) { out.push(bytes[k]); k += 1; continue; }
    const next = bytes[k + 1];
    if (next === 0xff) { k += 1; continue; }
    if (next === 0xd9) { out.push(0xff, 0xd9); return -1; }
    if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) { out.push(bytes[k], next); k += 2; continue; }
    return k;
  }
  throw new UnparseableImage("malformed JPEG: no EOI after scan data");
}
function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new UnparseableImage("not a JPEG (missing SOI)");
  const out: number[] = [0xff, 0xd8];
  for (let i = 2; i < bytes.length;) {
    if (bytes[i] !== 0xff) throw new UnparseableImage("malformed JPEG: expected a marker");
    let j = i + 1;
    while (j < bytes.length && bytes[j] === 0xff) j += 1;
    if (j >= bytes.length) throw new UnparseableImage("truncated JPEG: fill bytes with no marker");
    i = j - 1;
    const marker = bytes[i + 1];
    if (marker === 0xd8) throw new UnparseableImage("malformed JPEG: unexpected SOI");
    if (marker >= 0xd0 && marker <= 0xd7) { out.push(0xff, marker); i += 2; continue; }
    if (i + 4 > bytes.length) throw new UnparseableImage("truncated JPEG segment");
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2 || i + 2 + length > bytes.length) throw new UnparseableImage("malformed JPEG: bad segment length");
    const isMetadata = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
    if (!isMetadata) for (let k = i; k < i + 2 + length; k++) out.push(bytes[k]);
    if (marker === 0xda) {
      const next = copyScan(bytes, i + 2 + length, out);
      if (next < 0) return Uint8Array.from(out);
      i = next;
      continue;
    }
    i += 2 + length;
  }
  throw new UnparseableImage("malformed JPEG: no scan (SOS) found");
}
function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 8 || !PNG_SIGNATURE.every((b, idx) => bytes[idx] === b)) throw new UnparseableImage("not a PNG (missing signature)");
  const out: number[] = [...PNG_SIGNATURE];
  let sawEnd = false;
  let idatBytes = 0;
  for (let i = 8, chunkCount = 0; i < bytes.length;) {
    if (i + 8 > bytes.length) throw new UnparseableImage("truncated PNG chunk header");
    const length = u32(bytes, i);
    const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
    if (chunkCount === 0 && type !== "IHDR") throw new UnparseableImage("malformed PNG: first chunk is not IHDR");
    chunkCount += 1;
    const total = 8 + length + 4;
    if (length < 0 || i + total > bytes.length) throw new UnparseableImage("truncated PNG chunk data");
    if (type === "IHDR") {
      if (length !== 13) throw new UnparseableImage("malformed PNG: IHDR is not 13 bytes");
      if (u32(bytes, i + 8) === 0 || u32(bytes, i + 12) === 0) throw new UnparseableImage("malformed PNG: zero width or height");
    }
    if (type === "IDAT") idatBytes += length;
    if (PNG_KEEP_CHUNKS.has(type)) for (let k = i; k < i + total; k++) out.push(bytes[k]);
    i += total;
    if (type === "IEND") { sawEnd = true; break; }
  }
  if (!sawEnd) throw new UnparseableImage("malformed PNG: no IEND found");
  if (idatBytes === 0) throw new UnparseableImage("malformed PNG: no image data in any IDAT chunk");
  return Uint8Array.from(out);
}
export const stripImageMetadata = (bytes: Uint8Array, mimeType: "image/jpeg" | "image/png"): Uint8Array =>
  mimeType === "image/jpeg" ? stripJpegMetadata(bytes) : stripPngMetadata(bytes);
