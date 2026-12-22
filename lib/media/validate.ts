/** Header-only image and audio sniff/validation (never invokes a decoder). */
export const MAX_IMAGE_PIXELS = 4000;
export const MAX_AUDIO_SECONDS = 30;
const MAX_BITRATE_BPS = 256_000;
const IMAGE_TYPES = ["image/jpeg", "image/png"];
export const ACCEPTED_AUDIO_TYPES: readonly string[] = ["audio/mp4", "audio/aac", "audio/mpeg", "audio/wav"];
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
type ImageResult = { ok: true; width: number; height: number } | { ok: false; reason: string };
type AudioResult = { ok: true; seconds: number } | { ok: false; kind: "type" | "duration"; reason: string };
const ascii = (b: Uint8Array, at: number, len: number) => String.fromCharCode(...b.subarray(at, at + len));
const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
function sniffImage(b: Uint8Array): "image/png" | "image/jpeg" | null {
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === "PNG") return "image/png";
  return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "image/jpeg" : null;
}
function pngSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 24 || ascii(b, 12, 4) !== "IHDR") return null;
  const v = viewOf(b);
  return { width: v.getUint32(16), height: v.getUint32(20) };
}
function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  const v = viewOf(b);
  for (let at = 2; at + 9 < b.length;) {
    if (b[at] !== 0xff) { at += 1; continue; }
    const marker = b[at + 1];
    if (SOF.has(marker)) return { height: v.getUint16(at + 5), width: v.getUint16(at + 7) };
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
    at += 2 + v.getUint16(at + 2);
  }
  return null;
}
export function validateImage(bytes: Uint8Array, declared: string): ImageResult {
  if (!IMAGE_TYPES.includes(declared)) return { ok: false, reason: `${declared} is not an accepted image type` };
  const actual = sniffImage(bytes);
  if (!actual) return { ok: false, reason: "the bytes are not a JPEG or a PNG" };
  if (actual !== declared) return { ok: false, reason: `declared ${declared} but the bytes are ${actual}` };
  const size = actual === "image/png" ? pngSize(bytes) : jpegSize(bytes);
  if (!size) return { ok: false, reason: "the image header carries no dimensions" };
  if (size.width > MAX_IMAGE_PIXELS || size.height > MAX_IMAGE_PIXELS) {
    return { ok: false, reason: `image is ${size.width}x${size.height}; the limit is ${MAX_IMAGE_PIXELS} px on either edge` };
  }
  return { ok: true, width: size.width, height: size.height };
}
function sniffAudio(b: Uint8Array): "audio/wav" | "audio/mp4" | "audio/mpeg" | "audio/aac" | null {
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WAVE") return "audio/wav";
  if (b.length >= 12 && ascii(b, 4, 4) === "ftyp") return "audio/mp4";
  if (b.length >= 3 && ascii(b, 0, 3) === "ID3") return "audio/mpeg";
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0) {
    return (b[1] & 0x16) === 0x10 || (b[1] & 0x16) === 0x00 ? "audio/aac" : "audio/mpeg";
  }
  return null;
}
function wavByteRate(v: DataView, fmt: number): number {
  const channels = v.getUint16(fmt + 2, true);
  const sampleRate = v.getUint32(fmt + 4, true);
  const byteRate = v.getUint32(fmt + 8, true);
  const bits = v.getUint16(fmt + 14, true);
  const ok = channels >= 1 && channels <= 2 && sampleRate >= 8_000 && sampleRate <= 48_000 && [8, 16, 24, 32].includes(bits);
  return ok && byteRate === sampleRate * channels * (bits / 8) ? byteRate : 0;
}
function wavSeconds(b: Uint8Array): number | null {
  const v = viewOf(b);
  for (let at = 12, byteRate = 0; at + 8 <= b.length;) {
    const id = ascii(b, at, 4);
    const size = v.getUint32(at + 4, true);
    if (id === "fmt " && at + 24 <= b.length) byteRate = wavByteRate(v, at + 8);
    if (id === "data") return byteRate > 0 ? Math.max(size, b.length - (at + 8)) / byteRate : null;
    at += 8 + size + (size % 2);
  }
  return null;
}
/** The length an MP4 header states, 0 when its writer left it out, or null when there is none. */
export function mp4Seconds(b: Uint8Array): number | null {
  const v = viewOf(b);
  for (let at = 0; at + 32 <= b.length; at += 1) {
    if (ascii(b, at, 4) !== "mvhd") continue;
    const version = b[at + 4];
    const base = at + 8;
    if (version === 0 && base + 16 <= b.length) {
      const scale = v.getUint32(base + 8);
      return scale > 0 ? v.getUint32(base + 12) / scale : null;
    }
    if (version === 1 && base + 28 <= b.length) {
      const scale = v.getUint32(base + 16);
      return scale > 0 ? Number(v.getBigUint64(base + 20)) / scale : null;
    }
    return null;
  }
  return null;
}
export function validateAudio(bytes: Uint8Array, declared: string, maxSeconds = MAX_AUDIO_SECONDS): AudioResult {
  if (!ACCEPTED_AUDIO_TYPES.includes(declared)) return { ok: false, kind: "type", reason: `${declared} is not an accepted audio type` };
  const actual = sniffAudio(bytes);
  if (!actual) return { ok: false, kind: "type", reason: "the bytes are not a recognised audio container" };
  const family = (t: string) => (t === "audio/aac" ? "audio/mp4" : t);
  if (family(actual) !== family(declared)) return { ok: false, kind: "type", reason: `declared ${declared} but the bytes are ${actual}` };
  const byteBound = (bytes.length * 8) / MAX_BITRATE_BPS;
  const wav = actual === "audio/wav" ? wavSeconds(bytes) : null;
  if (actual === "audio/wav" && wav === null) return { ok: false, kind: "type", reason: "the WAV header is not one this can read" };
  // Enforce the byte lower bound on MP4 too so spoofed mvhd durations are caught.
  const seconds = wav ?? (actual === "audio/mp4" ? Math.max(mp4Seconds(bytes) ?? 0, byteBound) : byteBound);
  return seconds > maxSeconds
    ? { ok: false, kind: "duration", reason: `audio is ${seconds.toFixed(1)} s; the limit is ${maxSeconds} s` }
    : { ok: true, seconds };
}
