/** W125 / L4-3: EXIF shot time, metadata stripping (JPEG/progressive/PNG), and image/audio validation. */
import { describe, expect, it } from "vitest";
import { exifShotTime, readExifShotFields } from "@/lib/media/exif-time";
import { stripImageMetadata, UnparseableImage } from "@/lib/media/strip-metadata";
import { validateAudio, validateImage } from "@/lib/media/validate";
import {
  syntheticJpeg, syntheticJpegWithExif, syntheticJpegWithStuffedScan, syntheticPng,
  syntheticPngWithEmptyIdat, syntheticPngWithIccProfile, syntheticPngWithMetadata,
  syntheticPngWithNoImageData, syntheticPngWithTrailingMetadataAfterIdat, syntheticPngWithZeroDimensions,
  syntheticProgressiveJpegWithExif,
} from "../helpers/synthetic-images";

function jpegWithExif(fields: { local?: string; offset?: string }, little = true): Uint8Array {
  const u16 = (v: number) => (little ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff]);
  const u32 = (v: number) => (little ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24]
    : [v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]);
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0)).concat(0);
  const tags: [number, number[]][] = [...(fields.local ? [[0x9003, ascii(fields.local)] as [number, number[]]] : []),
    ...(fields.offset ? [[0x9011, ascii(fields.offset)] as [number, number[]]] : [])];
  let data = 32 + tags.length * 12;
  const blobs: number[] = [];
  const tiff = [...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8), ...u16(1), ...u16(0x8769),
    ...u16(4), ...u32(1), ...u32(26), ...u32(0), ...u16(tags.length)];
  for (const [tag, b] of tags) {
    if (b.length <= 4) tiff.push(...u16(tag), ...u16(2), ...u32(b.length), ...[...b, 0, 0, 0, 0].slice(0, 4));
    else { tiff.push(...u16(tag), ...u16(2), ...u32(b.length), ...u32(data)); blobs.push(...b); data += b.length; }
  }
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff, ...u32(0), ...blobs];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0x4a, 0x46, 0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 0xff, ...exif, 0xff, 0xd9]);
}
const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");
const pngBytes = (w: number, h: number) => {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0);
  const v = new DataView(b.buffer); v.setUint32(16, w); v.setUint32(20, h); return b;
};
const jpegBytes = (w: number, h: number) => {
  const b = new Uint8Array(20); b.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08], 0);
  const v = new DataView(b.buffer); v.setUint16(7, h); v.setUint16(9, w); return b;
};
const wavBytes = (declaredSec: number, actualSec = 0) => {
  const b = new Uint8Array(44 + (actualSec ? Math.round(actualSec * 32000) : 4));
  const v = new DataView(b.buffer);
  b.set([0x52, 0x49, 0x46, 0x46], 0); b.set([0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20], 8);
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true);
  v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  b.set([0x64, 0x61, 0x74, 0x61], 36); v.setUint32(40, Math.round(declaredSec * 32000), true); return b;
};
const box = (type: string, body: Uint8Array) => {
  const out = new Uint8Array(8 + body.length); new DataView(out.buffer).setUint32(0, out.length);
  out.set([...type].map((c) => c.charCodeAt(0)), 4); out.set(body, 8); return out;
};
const mp4Bytes = (sec: number, total: number) => {
  const ftyp = box("ftyp", new Uint8Array([0x4d, 0x34, 0x41, 0x20, 0, 0, 0, 0]));
  const mvhdBody = new Uint8Array(100); const v = new DataView(mvhdBody.buffer);
  v.setUint32(12, 1000); v.setUint32(16, Math.round(sec * 1000));
  const mvhd = box("mvhd", mvhdBody), out = new Uint8Array(total);
  out.set(ftyp, 0); out.set(mvhd, ftyp.length);
  out.set(box("mdat", new Uint8Array(total - ftyp.length - mvhd.length - 8)), ftyp.length + mvhd.length); return out;
};

describe("exifShotTime, stripImageMetadata, validateImage, validateAudio", () => {
  it("reads EXIF instants (LE/BE), local times, rejects bad inputs, and survives truncation", () => {
    for (const le of [true, false]) {
      expect(exifShotTime(jpegWithExif({ local: "2026:10:17 08:15:30", offset: "+02:00" }, le))?.toISOString())
        .toBe("2026-10-17T06:15:30.000Z");
    }
    const local = exifShotTime(jpegWithExif({ local: "2026:10:17 08:15:30" }));
    expect([local?.getHours(), local?.getMinutes(), local?.getDate()]).toEqual([8, 15, 17]);
    for (const bad of [new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]), jpegWithExif({}),
      jpegWithExif({ local: "0000:00:00 00:00:00" }), jpegWithExif({ local: "2026:02:30 08:00:00" }),
      new TextEncoder().encode("\x89PNG not a jpeg")]) expect(exifShotTime(bad)).toBeNull();
    const whole = jpegWithExif({ local: "2026:10:17 08:15:30", offset: "+02:00" });
    for (let cut = 0; cut < whole.length; cut += 3) expect(() => readExifShotFields(whole.subarray(0, cut))).not.toThrow();
  });

  it("strips JPEG/progressive/PNG metadata, keeps scans and allowlisted chunks, and round-trips clean inputs", () => {
    const j = stripImageMetadata(syntheticJpegWithExif(), "image/jpeg");
    expect(latin1(j)).not.toMatch(/Exif|GPS_LAT_LONG/);
    expect([...j.slice(0, 2), ...j.slice(-2)]).toEqual([0xff, 0xd8, 0xff, 0xd9]);
    expect([...j]).toContain(0xc0);
    const prog = syntheticProgressiveJpegWithExif(), progOut = stripImageMetadata(prog, "image/jpeg");
    expect(latin1(progOut)).not.toMatch(/Exif|GPS_LAT_LONG/);
    expect([...progOut]).toEqual([0xff, 0xd8, ...prog.slice(2 + 2 + ((prog[4] << 8) | prog[5]))]);
    for (const plain of [syntheticJpeg(), syntheticJpegWithStuffedScan()]) {
      expect([...stripImageMetadata(plain, "image/jpeg")]).toEqual([...plain]);
    }
    const padded = new Uint8Array(256); padded.set(syntheticJpeg());
    const fill = new Uint8Array([...syntheticJpeg().slice(0, -1), 0xff, 0xd9]);
    for (const out of [stripImageMetadata(padded, "image/jpeg"), stripImageMetadata(fill, "image/jpeg")]) {
      expect([...out.slice(-2)]).toEqual([0xff, 0xd9]);
    }
    expect([...stripImageMetadata(syntheticPng(), "image/png")]).toEqual([...syntheticPng()]);
    expect(latin1(stripImageMetadata(syntheticPngWithMetadata(), "image/png"))).not.toMatch(/eXIf|tEXt|Comment/);
    expect(latin1(stripImageMetadata(syntheticPngWithMetadata(), "image/png"))).toMatch(/IHDR.*IDAT.*IEND/);
    const icc = latin1(stripImageMetadata(syntheticPngWithIccProfile(), "image/png"));
    expect(icc).not.toMatch(/iCCP|NOT_METADATA_BUT_NOT_NEEDED/);
    expect(icc).toContain("IHDR"); expect(icc).toContain("IDAT");
    const trailing = stripImageMetadata(syntheticPngWithTrailingMetadataAfterIdat(), "image/png");
    expect(latin1(trailing)).not.toContain("trailing");
    const types: string[] = [];
    for (let i = 8; i < trailing.length; ) {
      const len = (trailing[i] << 24 | trailing[i + 1] << 16 | trailing[i + 2] << 8 | trailing[i + 3]) >>> 0;
      types.push(String.fromCharCode(trailing[i + 4], trailing[i + 5], trailing[i + 6], trailing[i + 7])); i += 8 + len + 4;
    }
    expect(types).toEqual(["IHDR", "IDAT", "IDAT", "IEND"]);
  });

  it.each([
    ["non-JPEG", new Uint8Array([0, 1, 2, 3]), "image/jpeg"], ["truncated JPEG", syntheticJpegWithExif().slice(0, 10), "image/jpeg"],
    ["non-PNG", new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), "image/png"], ["PNG no IEND", syntheticPng().slice(0, 16), "image/png"],
    ["PNG no IHDR/IDAT", syntheticPngWithNoImageData(), "image/png"], ["0x0 PNG", syntheticPngWithZeroDimensions(), "image/png"],
    ["PNG empty IDAT", syntheticPngWithEmptyIdat(), "image/png"],
  ] as const)("refuses %s", (_label, input, mime) => expect(() => stripImageMetadata(input, mime)).toThrow(UnparseableImage));

  it("validates image magic/dimensions and audio duration, byteRate, sampleRate, and MIME", () => {
    expect(validateImage(jpegBytes(1600, 1200), "image/jpeg")).toEqual({ ok: true, width: 1600, height: 1200 });
    expect(validateImage(pngBytes(100, 100), "image/jpeg"))
      .toEqual({ ok: false, reason: "declared image/jpeg but the bytes are image/png" });
    expect(validateImage(pngBytes(4001, 10), "image/png"))
      .toEqual({ ok: false, reason: "image is 4001x10; the limit is 4000 px on either edge" });
    expect(validateImage(new Uint8Array([1, 2, 3, 4]), "image/png").ok).toBe(false);
    const okW = validateAudio(wavBytes(29), "audio/wav"), okM = validateAudio(wavBytes(29, 29), "audio/wav");
    expect([okW.ok && Math.round(okW.seconds), okM.ok && Math.round(okM.seconds)]).toEqual([29, 29]);
    expect(validateAudio(mp4Bytes(20, 480_000), "audio/mp4")).toEqual({ ok: true, seconds: 20 });
    expect(validateAudio(wavBytes(31), "audio/wav")).toEqual({ ok: false, kind: "duration", reason: "audio is 31.0 s; the limit is 30 s" });
    expect(validateAudio(wavBytes(1, 60), "audio/wav"))
      .toEqual({ ok: false, kind: "duration", reason: "audio is 60.0 s; the limit is 30 s" });
    expect(validateAudio(wavBytes(1), "audio/ogg"))
      .toEqual({ ok: false, kind: "type", reason: "audio/ogg is not an accepted audio type" });
    const mp3 = new Uint8Array(1_000_000); mp3.set([0x49, 0x44, 0x33], 0);
    expect(validateAudio(mp3, "audio/mpeg").ok).toBe(false);
    expect(validateAudio(mp4Bytes(1, 8 * 1024 * 1024 - 200), "audio/mp4")).toMatchObject({ ok: false, kind: "duration" });
    expect(validateAudio(mp4Bytes(0, 1_000_000), "audio/aac")).toMatchObject({ ok: false, kind: "duration" });
    const fakeRate = wavBytes(0.01, (8 * 1024 * 1024) / 32000); new DataView(fakeRate.buffer).setUint32(28, 10_000_000, true);
    expect(validateAudio(fakeRate, "audio/wav")).toMatchObject({ ok: false });
    const highHz = wavBytes(1, 1); const hv = new DataView(highHz.buffer);
    hv.setUint32(24, 384_000, true); hv.setUint16(22, 2, true); hv.setUint16(34, 32, true); hv.setUint32(28, 384_000 * 8, true);
    expect(validateAudio(highHz, "audio/wav")).toMatchObject({ ok: false, kind: "type" });
  });
});
