import { describe, expect, it } from "vitest";
import { validateAudio, validateImage } from "@/lib/media/validate";

function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  b.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
}

function jpeg(width: number, height: number): Uint8Array {
  const b = new Uint8Array(20);
  b.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08], 0);
  new DataView(b.buffer).setUint16(7, height);
  new DataView(b.buffer).setUint16(9, width);
  return b;
}

/** 16-bit mono 16 kHz: byteRate 32000, so `seconds` is dataBytes / 32000. */
function wav(seconds: number): Uint8Array {
  const data = Math.round(seconds * 32000);
  const b = new Uint8Array(44 + 4);
  const v = new DataView(b.buffer);
  b.set([0x52, 0x49, 0x46, 0x46], 0);           // RIFF
  b.set([0x57, 0x41, 0x56, 0x45], 8);           // WAVE
  b.set([0x66, 0x6d, 0x74, 0x20], 12);          // "fmt "
  v.setUint32(16, 16, true);                    // fmt chunk size
  v.setUint16(20, 1, true);                     // PCM
  v.setUint16(22, 1, true);                     // mono
  v.setUint32(24, 16000, true);                 // sample rate
  v.setUint32(28, 32000, true);                 // byteRate
  v.setUint16(32, 2, true);                     // block align
  v.setUint16(34, 16, true);                    // bits per sample
  b.set([0x64, 0x61, 0x74, 0x61], 36);          // "data"
  v.setUint32(40, data, true);                  // data size
  return b;
}

/** One ISO-BMFF box: <size><type><body>. */
function box(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + body.length);
  new DataView(out.buffer).setUint32(0, out.length);
  out.set([...type].map((c) => c.charCodeAt(0)), 4);
  out.set(body, 8);
  return out;
}

/** ftyp + a version-0 mvhd claiming `claimedSeconds` + an mdat padded to `totalBytes`. */
function mp4(claimedSeconds: number, totalBytes: number): Uint8Array {
  const ftyp = box("ftyp", new Uint8Array([0x4d, 0x34, 0x41, 0x20, 0, 0, 0, 0])); // "M4A "
  const mvhdBody = new Uint8Array(100);
  const v = new DataView(mvhdBody.buffer);
  v.setUint32(12, 1000);                          // timescale
  v.setUint32(16, Math.round(claimedSeconds * 1000)); // duration
  const mvhd = box("mvhd", mvhdBody);
  const mdat = box("mdat", new Uint8Array(totalBytes - ftyp.length - mvhd.length - 8));
  const out = new Uint8Array(totalBytes);
  out.set(ftyp, 0); out.set(mvhd, ftyp.length); out.set(mdat, ftyp.length + mvhd.length);
  return out;
}

/** A WAV whose header declares `declaredSeconds` but which carries `actualSeconds` of data. */
function wavWithData(declaredSeconds: number, actualSeconds: number): Uint8Array {
  const header = wav(declaredSeconds).subarray(0, 44);
  const out = new Uint8Array(44 + Math.round(actualSeconds * 32000));
  out.set(header, 0);
  return out;
}

describe("validateImage", () => {
  it("accepts a JPEG and reports its dimensions", () => {
    expect(validateImage(jpeg(1600, 1200), "image/jpeg"))
      .toEqual({ ok: true, width: 1600, height: 1200 });
  });

  it("fails a PNG renamed .jpg", () => {
    expect(validateImage(png(100, 100), "image/jpeg"))
      .toEqual({ ok: false, reason: "declared image/jpeg but the bytes are image/png" });
  });

  it("fails a 4001 px image", () => {
    expect(validateImage(png(4001, 10), "image/png"))
      .toEqual({ ok: false, reason: "image is 4001x10; the limit is 4000 px on either edge" });
  });

  it("fails bytes that are no image at all", () => {
    expect(validateImage(new Uint8Array([1, 2, 3, 4]), "image/png").ok).toBe(false);
  });
});

describe("validateAudio", () => {
  it("accepts a 29 s WAV and reports its duration", () => {
    const out = validateAudio(wav(29), "audio/wav");
    expect(out.ok).toBe(true);
    expect(out.ok && Math.round(out.seconds)).toBe(29);
  });

  it("fails a 31 s clip", () => {
    expect(validateAudio(wav(31), "audio/wav"))
      .toEqual({ ok: false, kind: "duration", reason: "audio is 31.0 s; the limit is 30 s" });
  });

  it("fails an MP3 whose size alone proves it is over 30 s", () => {
    const mp3 = new Uint8Array(1_000_000);
    mp3.set([0x49, 0x44, 0x33], 0);           // ID3
    expect(validateAudio(mp3, "audio/mpeg").ok).toBe(false);
  });

  it("accepts a 20 s MP4 of a size a 30 s recorder clip can have (480 KB)", () => {
    const out = validateAudio(mp4(20, 480_000), "audio/mp4");
    expect(out).toEqual({ ok: true, seconds: 20 });
  });

  // Audit L4-3: the mvhd duration is a claim. 8 MB at the 256 kbit/s ceiling is over 4 minutes.
  it("fails an 8 MB MP4 whose mvhd header claims 1 s", () => {
    const out = validateAudio(mp4(1, 8 * 1024 * 1024 - 200), "audio/mp4");
    expect(out).toMatchObject({ ok: false, kind: "duration" });
  });

  it("fails an MP4 whose mvhd header claims 0 s but whose size proves it is over 30 s", () => {
    expect(validateAudio(mp4(0, 1_000_000), "audio/aac")).toMatchObject({ ok: false, kind: "duration" });
  });

  it("accepts a 29 s WAV whose data matches its header", () => {
    const out = validateAudio(wavWithData(29, 29), "audio/wav");
    expect(out.ok && Math.round(out.seconds)).toBe(29);
  });

  // Audit L4-3: a WAV header declaring 1 s of data in front of 60 s of samples.
  it("fails a WAV whose data runs past the size its header declares", () => {
    expect(validateAudio(wavWithData(1, 60), "audio/wav"))
      .toEqual({ ok: false, kind: "duration", reason: "audio is 60.0 s; the limit is 30 s" });
  });

  // Sol review of audit L4-3: the WAV byteRate is a claim as well.
  it("fails an 8 MiB WAV whose header claims a 10 MB/s byte rate", () => {
    const b = wavWithData(0.01, 8 * 1024 * 1024 / 32000);
    new DataView(b.buffer).setUint32(28, 10_000_000, true);
    expect(validateAudio(b, "audio/wav")).toMatchObject({ ok: false });
  });

  it("fails a WAV whose sample rate is over 48 kHz, even with a consistent byte rate", () => {
    const b = wavWithData(1, 1);
    const v = new DataView(b.buffer);
    v.setUint32(24, 384_000, true); v.setUint16(22, 2, true); v.setUint16(34, 32, true);
    v.setUint32(28, 384_000 * 2 * 4, true);
    expect(validateAudio(b, "audio/wav")).toMatchObject({ ok: false, kind: "type" });
  });

  it("fails an audio MIME the bucket does not allow", () => {
    expect(validateAudio(wav(1), "audio/ogg"))
      .toEqual({ ok: false, kind: "type", reason: "audio/ogg is not an accepted audio type" });
  });
});
