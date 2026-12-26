/** What a posted photo or video looks like once it is stored: its picture and sound, and only what a player needs to show them. */
import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { postMedia, UnreadableMedia } from "@/lib/media/post-media";
import { syntheticJpeg, syntheticPng } from "../helpers/synthetic-images";
import { EXTRA, extraFragments, extraJpeg, extraMp4, extraPng, extraWebm, extraWebp, FRAMES, manyParts, tiffRecord } from "../helpers/synthetic-media";

const latin1 = (b: Uint8Array) => Buffer.from(b).toString("latin1");
/** `postMedia` works in the bytes it gets, so it gets a copy. */
const stored = (file: Uint8Array) => postMedia(file.slice());
const PLAYED = [...FRAMES.picture, ...FRAMES.sound];
/** The record that only says how to turn the photo. */
const turned = (n: number) => `MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0${String.fromCharCode(n)}\0\0\0\0\0\0`;

describe("postMedia", () => {
  it("photos: keeps the picture, its colours and which way up it goes", () => {
    for (const [make, type] of [[extraJpeg, "image/jpeg"], [extraPng, "image/png"], [extraWebp, "image/webp"]] as const) {
      const upright = stored(make()), rotated = stored(make(6));
      expect([upright.type, rotated.type]).toEqual([type, type]);
      for (const { bytes } of [upright, rotated]) { expect(latin1(bytes)).not.toContain(EXTRA); expect(latin1(bytes)).toContain("COLOURS"); }
      expect(latin1(upright.bytes)).not.toMatch(/exif/i); expect(latin1(rotated.bytes)).toContain(turned(6));
      expect(latin1(stored(make(9)).bytes)).not.toMatch(/exif/i);
      expect([...stored(rotated.bytes).bytes]).toEqual([...rotated.bytes]);
    }
    expect(latin1(stored(extraJpeg()).bytes)).toContain("\xff\xee\0\x0eAdobe\0\0\0\0\0\0\0\xff");
    expect([...stored(syntheticJpeg()).bytes]).toEqual([...syntheticJpeg()]);
    expect([...stored(syntheticPng()).bytes]).toEqual([...syntheticPng()]);
  });

  it("photos: reads a segment after the picture, and goes by the first record of how to turn it", () => {
    const exif = (turn?: number) => { const body = Buffer.concat([Buffer.from("Exif\0\0"), tiffRecord(turn)]); return [0xff, 0xe1, 0, body.length + 2, ...body]; };
    const twice = syntheticJpeg([...exif(6), ...exif(3)]), noted = [...twice.slice(0, -2), 0xff, 0xfe, 0, 6, ...Buffer.from("NOTE"), 0xff, 0xd9, ...syntheticJpeg(exif())];
    const after = latin1(stored(new Uint8Array(noted)).bytes);
    expect(after).toBe(latin1(stored(twice).bytes)); expect(after).toContain(turned(6)); expect(after).not.toContain(turned(3));
  });

  it("photos: writes headers that fit what follows them", () => {
    const png = Buffer.from(stored(extraPng(8)).bytes), at = png.indexOf("eXIf");
    expect(at).toBe(37); expect(png.readUInt32BE(at - 4)).toBe(26);
    expect(png.readUInt32BE(at + 30)).toBe(crc32(png.subarray(at, at + 30)));
    for (const [turn, flags] of [[undefined, 0x20], [3, 0x28]] as const) {
      const webp = Buffer.from(stored(extraWebp(turn)).bytes);
      expect(webp.readUInt32LE(4)).toBe(webp.length - 8); expect(webp[20]).toBe(flags); expect(webp.includes("VP8 ")).toBe(true);
    }
  });

  it.each([
    ["MP4", extraMp4(), "video/mp4"], ["H.265 in MOV", extraMp4({ brand: "qt  ", h265: true }), "video/mp4"], ["a recorded MP4", extraFragments(), "video/mp4"],
    ["WebM", extraWebm(), "video/webm"], ["a recorded WebM", extraWebm(true), "video/webm"],
  ])("videos: %s keeps every frame of picture and sound where it was", (_name, file, type) => {
    const out = stored(file), before = latin1(file), after = latin1(out.bytes);
    expect(out.type).toBe(type); expect(before).toContain(EXTRA); expect(after).not.toContain(EXTRA);
    for (const frame of PLAYED) { expect(before).toContain(frame); expect(after.indexOf(frame)).toBe(before.indexOf(frame)); }
    expect([...stored(out.bytes).bytes]).toEqual([...out.bytes]);
  });

  it("videos: empties the third track and the dates, and leaves out what follows the video", () => {
    const file = extraMp4(), out = Buffer.from(stored(file).bytes);
    expect(out.toString("latin1").match(/trak/g)).toHaveLength(2);
    expect(out.length).toBe(file.length - 4 - EXTRA.length);
    for (const type of ["mvhd", "tkhd", "mdhd"]) expect([...out.subarray(out.indexOf(type) + 8, out.indexOf(type) + 16)]).toEqual(Array(8).fill(0));
  });

  it("videos: keeps what players read next to a picture, and empties the names of makers and programs", () => {
    for (const file of [extraMp4(), extraMp4({ h265: true }), extraFragments()]) {
      const before = latin1(file), after = latin1(stored(file).bytes);
      for (const word of ["TIME", "OK", "avcC|hvcC", "vide", "soun"]) expect(after.match(new RegExp(word, "g"))!.length).toBeGreaterThan(0);
      expect(before).toContain("VEND"); expect(after).not.toContain("VEND");
      // The zeros and the 3 stay, so what follows is still where the player looks for it.
      expect(after).toMatch(/TIME\x05.\0\0\x03\xff+\0\0\x03\xff+\x01\x02OK\x80/);
    }
  });

  it.each([0, 1, 2] as const)("videos: keeps exactly the sound whose table states one byte for each frame (description %i)", (oneByteFrames) => {
    const after = latin1(stored(extraMp4({ oneByteFrames })).bytes);
    for (const frame of PLAYED) expect(after).toContain(frame);
    expect(after).not.toContain(EXTRA);
  });

  it.each(["mvhd", "mdhd", "tkhd", "tfhd"])("refuses a video whose %s is too short for its dates or numbers", (type) => {
    const b = Buffer.from(type === "tfhd" ? extraFragments() : extraMp4()), at = b.indexOf(type) - 4;
    // One says that a number follows, and the others end after 4 bytes: the rest is a box of its own.
    if (type === "tfhd") b[at + 11] |= 1;
    else { b.writeUInt32BE(b.readUInt32BE(at) - 12, at + 12); b.write("free", at + 16); b.writeUInt32BE(12, at); }
    expect(() => stored(new Uint8Array(b))).toThrow(new UnreadableMedia(type));
  });

  it("refuses a file with far more parts than a short video has", () => {
    for (const file of manyParts()) expect(() => stored(file)).toThrow("too many parts");
  });

  it("refuses a file it cannot read to the end, one without a picture, and another type", () => {
    const soundOnly = Buffer.from(extraMp4()); for (let at; (at = soundOnly.indexOf("vide")) >= 0;) soundOnly.write("text", at);
    const matroska = Buffer.from(extraWebm()); matroska.write("V_MP4", matroska.indexOf("V_VP9"));
    const refused = [new Uint8Array(), new Uint8Array([1, 2, 3]), Buffer.from("GIF89a0000000000"), Buffer.from("\0\0\0\x18ftypheic0000000000000000", "latin1"),
      extraJpeg().slice(0, 60), extraPng().slice(0, 60), extraWebp().slice(0, 60), extraMp4().slice(0, 700), extraWebm().slice(0, 100), soundOnly, matroska];
    for (const file of refused) expect(() => stored(new Uint8Array(file))).toThrow(UnreadableMedia);
  });

  it("never throws anything else, wherever a file is cut or damaged", () => {
    for (const file of [extraJpeg(6), extraPng(6), extraWebp(6), extraMp4(), extraFragments(), extraWebm(), extraWebm(true)]) {
      for (let at = 0; at < file.length; at += 1) {
        const damaged = file.slice(); damaged[at] ^= 0xff;
        for (const input of [file.slice(0, at), damaged]) {
          try { postMedia(input); } catch (error) { expect(error).toBeInstanceOf(UnreadableMedia); }
        }
      }
    }
  });
});
