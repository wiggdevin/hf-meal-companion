/** The stored form of a posted photo or video: the picture and sound themselves, with only what a player needs to show them. */
import { crc32 } from "node:zlib";
import { plainMp4, plainWebm } from "@/lib/media/post-video";
import { stripImageMetadata } from "@/lib/media/strip-metadata";

export type PostMedia = { bytes: Uint8Array; type: "image/jpeg" | "image/png" | "image/webp" | "video/mp4" | "video/webm" };
/** The file is not one of the accepted types, or its structure cannot be read to the end. */
export class UnreadableMedia extends Error {}

/** Colour, precision and animation frames, next to what `stripImageMetadata` keeps. */
const PNG_ALSO = new Set(["iCCP", "sBIT", "cICP", "mDCV", "cLLI", "acTL", "fcTL", "fdAT"]);
const WEBP_KEEPS = new Set(["VP8X", "ICCP", "ANIM", "ANMF", "ALPH", "VP8 ", "VP8L"]);
/** Far more frames than a short animation has. */
const MOST_FRAMES = 10_000;
/** The whole segment that says how a JPEG writes its colours. */
const ADOBE_SIZE = 16;
const EXIF = "Exif\0\0", TURN_TAG = 0x0112;
const text = (b: Buffer, from: number, length: number) => b.toString("latin1", from, from + length);
const written = (word: string) => Buffer.from(word, "latin1");

/** Phones store a photo as the sensor saw it and say here how to turn it: 1 (as it is) to 8. */
function turnOf(tiff: Buffer): number {
  if (tiff.length < 14) return 1;
  const little = text(tiff, 0, 2) === "II";
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const list = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (list + 2 > tiff.length) return 1;
  for (let i = 0, at = list + 2; i < u16(list) && at + 12 <= tiff.length; i += 1, at += 12) {
    if (u16(at) !== TURN_TAG) continue;
    const turn = u16(at + 8);
    return turn >= 1 && turn <= 8 ? turn : 1;
  }
  return 1;
}
/** A new record that says how to turn the photo, and nothing else. */
const turnRecord = (turn: number) => Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0]);

function plainJpeg(b: Buffer): Uint8Array {
  const plain = stripImageMetadata(b, "image/jpeg"), kept: Uint8Array[] = [];
  let turn = 0;
  for (let at = 2; b[at + 1] !== 0xda;) {
    const marker = b[at + 1];
    if (marker === 0xff) { at += 1; continue; }
    if (marker >= 0xd0 && marker <= 0xd7) { at += 2; continue; }
    const end = at + 2 + b.readUInt16BE(at + 2), name = text(b, at + 4, 12);
    if (marker === 0xe1 && name.startsWith(EXIF)) turn ||= turnOf(b.subarray(at + 10, end));
    // How to read the colours.
    if (marker === 0xe2 && name === "ICC_PROFILE\0") kept.push(b.subarray(at, end));
    if (marker === 0xee && name.startsWith("Adobe") && end >= at + ADOBE_SIZE) kept.push(Buffer.from([0xff, 0xee, 0, ADOBE_SIZE - 2]), b.subarray(at + 4, at + ADOBE_SIZE));
    at = end;
  }
  const record = turn <= 1 ? [] : [Buffer.from([0xff, 0xe1, 0, 34]), written(EXIF), turnRecord(turn)];
  return Buffer.concat([plain.subarray(0, 2), ...record, ...kept, plain.subarray(2)]);
}

function plainPng(b: Buffer): Uint8Array {
  const plain = stripImageMetadata(b, "image/png", PNG_ALSO);
  let turn = 1;
  for (let at = 8; at + 12 <= b.length;) {
    const size = b.readUInt32BE(at), type = text(b, at + 4, 4);
    if (type === "eXIf") turn = turnOf(b.subarray(at + 8, at + 8 + size));
    if (type === "IEND") break;
    at += 12 + size;
  }
  if (turn === 1) return plain;
  const body = Buffer.concat([written("eXIf"), turnRecord(turn)]), length = Buffer.alloc(4), check = Buffer.alloc(4);
  length.writeUInt32BE(body.length - 4); check.writeUInt32BE(crc32(body));
  // Right after the 8-byte signature and the 25 bytes of the first chunk.
  return Buffer.concat([plain.subarray(0, 33), length, body, check, plain.subarray(33)]);
}

function plainWebp(b: Buffer): Uint8Array {
  const end = 8 + b.readUInt32LE(4);
  if (end > b.length) throw new RangeError("short file");
  const chunk = (type: string, body: Uint8Array) => {
    const out = Buffer.alloc(8 + body.length + (body.length & 1));
    out.write(type, 0, "latin1"); out.writeUInt32LE(body.length, 4); out.set(body, 8);
    return out;
  };
  const kept: { type: string; bytes: Buffer }[] = [];
  let turn = 1;
  for (let at = 12; at + 8 <= end;) {
    const type = text(b, at, 4), size = b.readUInt32LE(at + 4), body = b.subarray(at + 8, at + 8 + size);
    if (at + 8 + size > end) throw new RangeError("chunk size");
    if (type === "EXIF") turn = turnOf(text(body, 0, 6) === EXIF ? body.subarray(6) : body);
    if (WEBP_KEEPS.has(type)) kept.push({ type, bytes: chunk(type, body) });
    if (kept.length > MOST_FRAMES) throw new RangeError("too many parts");
    at += 8 + size + (size & 1);
  }
  if (!kept.some((x) => /^(VP8 |VP8L|ANMF)$/.test(x.type))) throw new RangeError("no picture");
  const extended = kept.find((x) => x.type === "VP8X")?.bytes, turned = extended !== undefined && turn !== 1;
  // The header lists what follows: 0x08 is the record about the photo, 0x04 the descriptive text.
  if (extended) extended[8] = (extended[8] & ~0x0c) | (turned ? 0x08 : 0);
  const body = Buffer.concat([written("WEBP"), ...kept.map((x) => x.bytes), ...(turned ? [chunk("EXIF", turnRecord(turn))] : [])]);
  return chunk("RIFF", body);
}

const PLAIN = { "image/jpeg": plainJpeg, "image/png": plainPng, "image/webp": plainWebp, "video/mp4": plainMp4, "video/webm": plainWebm };
function typeOf(b: Buffer): PostMedia["type"] | null {
  if (text(b, 0, 2) === "\xff\xd8") return "image/jpeg";
  if (text(b, 1, 3) === "PNG") return "image/png";
  if (text(b, 0, 4) === "RIFF" && text(b, 8, 4) === "WEBP") return "image/webp";
  if (text(b, 0, 4) === "\x1a\x45\xdf\xa3") return "video/webm";
  return /^(ftyp|moov|mdat|wide|free|skip)$/.test(text(b, 4, 4)) ? "video/mp4" : null;
}
/** Goes by the bytes and not by the file's name. A video's bytes are changed in place. `only`: refuses the other kind, unread. */
export function postMedia(bytes: Uint8Array, only?: "image" | "video"): PostMedia {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), type = typeOf(b);
  if (!type || (only && !type.startsWith(only))) throw new UnreadableMedia("not an accepted type");
  try { return { bytes: PLAIN[type](b), type }; } catch (cause) {
    throw new UnreadableMedia(cause instanceof Error ? cause.message : "unreadable", { cause });
  }
}
