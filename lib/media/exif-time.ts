/** Pure JPEG APP1 Exif DateTimeOriginal reader; runs locally before resize strips metadata. */
const TAG_EXIF_IFD = 0x8769;
const TAG_DATE_TIME_ORIGINAL = 0x9003;
const TAG_OFFSET_TIME_ORIGINAL = 0x9011;
export const EXIF_SCAN_BYTES = 128 * 1024;
type Tiff = { view: DataView; start: number; little: boolean };
const u16 = (t: Tiff, at: number) => t.view.getUint16(t.start + at, t.little);
const u32 = (t: Tiff, at: number) => t.view.getUint32(t.start + at, t.little);
function entries(t: Tiff, ifd: number) {
  const out = new Map<number, { type: number; count: number; field: number }>();
  const n = u16(t, ifd);
  for (let i = 0; i < n; i += 1) {
    const at = ifd + 2 + i * 12;
    out.set(u16(t, at), { type: u16(t, at + 2), count: u32(t, at + 4), field: at + 8 });
  }
  return out;
}
function ascii(t: Tiff, entry: { type: number; count: number; field: number } | undefined): string | null {
  if (!entry || entry.type !== 2 || entry.count === 0 || entry.count > 64) return null;
  const at = entry.count <= 4 ? entry.field : u32(t, entry.field);
  let text = "";
  for (let i = 0; i < entry.count; i += 1) {
    const code = t.view.getUint8(t.start + at + i);
    if (code === 0) break;
    text += String.fromCharCode(code);
  }
  return text;
}
function exifTiff(bytes: Uint8Array): Tiff | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 2; i + 4 <= bytes.length;) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker === 0xda || marker === 0xd9) return null;
    const length = view.getUint16(i + 2);
    if (length < 2) return null;
    const body = i + 4;
    if (marker === 0xe1 && body + 6 <= bytes.length
      && String.fromCharCode(...bytes.subarray(body, body + 4)) === "Exif"
      && bytes[body + 4] === 0 && bytes[body + 5] === 0) {
      const start = body + 6;
      if (start + 8 > bytes.length) return null;
      const order = String.fromCharCode(bytes[start], bytes[start + 1]);
      if (order !== "II" && order !== "MM") return null;
      const tiff = { view, start, little: order === "II" };
      return u16(tiff, 2) === 42 ? tiff : null;
    }
    i = body + length - 2;
  }
  return null;
}
export function readExifShotFields(bytes: Uint8Array): { local: string; offset: string | null } | null {
  try {
    const tiff = exifTiff(bytes);
    const pointer = tiff ? entries(tiff, u32(tiff, 4)).get(TAG_EXIF_IFD) : undefined;
    if (!tiff || !pointer || pointer.type !== 4) return null;
    const exif = entries(tiff, u32(tiff, pointer.field));
    const local = ascii(tiff, exif.get(TAG_DATE_TIME_ORIGINAL));
    return local === null ? null : { local, offset: ascii(tiff, exif.get(TAG_OFFSET_TIME_ORIGINAL)) };
  } catch { return null; }
}
const LOCAL = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;
const OFFSET = /^([+-])(\d{2}):(\d{2})$/;
export function exifShotTime(bytes: Uint8Array): Date | null {
  const fields = readExifShotFields(bytes);
  const m = fields ? LOCAL.exec(fields.local.trim()) : null;
  if (!fields || !m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  if (y < 1990 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  if (new Date(Date.UTC(y, mo - 1, d)).getUTCDate() !== d) return null;
  const offset = fields.offset ? OFFSET.exec(fields.offset.trim()) : null;
  const at = offset
    ? new Date(Date.UTC(y, mo - 1, d, h, mi, s) - (offset[1] === "-" ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3])) * 60_000)
    : new Date(y, mo - 1, d, h, mi, s);
  return Number.isFinite(at.getTime()) ? at : null;
}
export async function shotTimeOf(file: Blob): Promise<Date | null> {
  try { return exifShotTime(new Uint8Array(await file.slice(0, EXIF_SCAN_BYTES).arrayBuffer())); }
  catch { return null; }
}
