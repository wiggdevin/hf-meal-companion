/** What an uploaded voice note says about itself: only one AAC sound track counts, and its length comes from its own tables. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { voiceSeconds } from "@/lib/media/mp4-voice";

const plain = readFileSync("tests/fixtures/coach-note.m4a");
const RATE = 22_050; const LENGTH = (66 * 1024) / RATE;
const changed = (find: string, to: string | number, offset = 0) => {
  const b = Buffer.from(plain); const at = b.indexOf(find); if (at < 0) throw new Error(find);
  if (typeof to === "string") b.write(to, at + offset, "latin1"); else b[at + offset] = to; return b;
};
const box = (type: string, ...parts: Buffer[]) => { const body = Buffer.concat(parts); const head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8); head.write(type, 4, "latin1"); return Buffer.concat([head, body]); };
const words = (...n: number[]) => { const b = Buffer.alloc(n.length * 4); n.forEach((v, i) => b.writeUInt32BE(v, i * 4)); return b; };
const track = plain.readUInt32BE(plain.indexOf("tkhd") + 4 + 12);
/** As a browser writes it: more sound in a fragment, with a length and size per frame or one for all of them, then the sound itself. */
const fragment = (tfhd: Buffer, trun: Buffer, sound: number) => Buffer.concat([plain, box("moof", box("traf", box("tfhd", tfhd), box("trun", trun))), box("mdat", Buffer.alloc(sound, 1))]);

describe("voiceSeconds", () => {
  it("reads the length from the recording's tables, and adds what a browser put in fragments", () => {
    expect(voiceSeconds(plain)).toBeCloseTo(LENGTH, 3);
    expect(voiceSeconds(fragment(words(0, track), words(0x300, 2, RATE, 50, RATE, 50), 100))).toBeCloseTo(LENGTH + 2, 3);
    expect(voiceSeconds(fragment(words(0x08, track, RATE), words(0x200, 3, 9, 9, 9), 27))).toBeCloseTo(LENGTH + 3, 3);
    expect(voiceSeconds(fragment(words(0x18, track, RATE, 9), words(0, 3), 27))).toBeCloseTo(LENGTH + 3, 3);
  });
  it("refuses time that has no sound behind it", () => {
    const longer = Buffer.from(plain); const stts = longer.indexOf("stts"); longer.writeUInt32BE(longer.readUInt32BE(stts + 12) + 1000, stts + 12);
    const empty = Buffer.from(plain); empty.writeUInt32BE(0, empty.indexOf("stsz") + 16);
    for (const [name, bytes] of Object.entries({ "more frames than sizes": longer, "an empty frame": empty,
      "no sizes": fragment(words(0, track), words(0x100, 2, RATE, RATE), 100), "a size of zero": fragment(words(0, track), words(0x300, 2, RATE, 50, RATE, 0), 100),
      "sizes past the sound in the file": fragment(words(0, track), words(0x300, 2, RATE, 50, RATE, 5000), 100) })) expect(voiceSeconds(bytes), name).toBeNull();
  });
  it("refuses video, sound that isn't AAC, a second track, and a file with no sound in it", () => {
    const esds = plain.indexOf("esds"); const codec = plain.indexOf(0x40, esds + 8) - esds;
    const profile = plain.indexOf(0x05, esds + codec + 13) - esds; let config = profile + 1; while (plain[esds + config] & 0x80) config += 1; config += 1;
    const moov = plain.indexOf("moov") - 4; const trak = plain.indexOf("trak") - 4; const size = plain.readUInt32BE(trak);
    const two = Buffer.concat([plain.subarray(0, trak + size), plain.subarray(trak, trak + size), plain.subarray(trak + size)]); two.writeUInt32BE(plain.readUInt32BE(moov) + size, moov);
    for (const [name, bytes] of Object.entries({ video: changed("soun", "vide"), "another codec": changed("mp4a", "ac-3"), "MP3 in MP4": changed("esds", 0x6b, codec), "a kind of AAC most phones can't play": changed("esds", (23 << 3) | 2, config),
      "two tracks": two, "no sound": changed("mdat", "free"), "no header": changed("ftyp", "junk"), text: Buffer.from("not a recording"), empty: Buffer.alloc(0) })) expect(voiceSeconds(bytes), name).toBeNull();
  });
  it("refuses tables that point outside the file, and never throws on a damaged one", () => {
    expect(voiceSeconds(fragment(words(0, track), words(0x100, 0xffffffff, 1), 9))).toBeNull();
    for (let cut = 0; cut < plain.length; cut += 97) expect(() => voiceSeconds(plain.subarray(0, cut))).not.toThrow();
    for (let at = 0; at < plain.length; at += 1) { const b = Buffer.from(plain); b[at] ^= 0xff; expect(() => voiceSeconds(b)).not.toThrow(); }
  });
});
