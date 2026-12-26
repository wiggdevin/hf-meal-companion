/** Small made-up photos and videos. `EXTRA` stands in every place that a player does not read, and `FRAMES` is what it does read. */
import { syntheticJpeg, syntheticPng } from "./synthetic-images";

export const EXTRA = "EXTRA-NOTE";
export const FRAMES = { picture: ["PICTURE-ONE", "PICTURE-TWO!"], sound: ["SOUND-01", "SOUND-02"], other: [`<${EXTRA}-a>`, `<${EXTRA}-bb>`] };
const s = (text: string) => Buffer.from(text, "latin1");
const u8 = (...n: number[]) => Buffer.from(n);
const u16 = (n: number) => u8((n >> 8) & 255, n & 255);
const u32 = (...n: number[]) => Buffer.concat(n.map((x) => { const b = Buffer.alloc(4); b.writeUInt32BE(x); return b; }));
const zeros = (n: number) => Buffer.alloc(n);

/** One entry list with a note and, when given, how to turn the photo. Little-endian, as many phones write it. */
export const tiffRecord = (turn?: number) => Buffer.concat([
  s("II"), u8(42, 0, 8, 0, 0, 0, turn ? 2 : 1, 0),
  u8(0x0f, 0x01, 2, 0, EXTRA.length, 0, 0, 0, 100, 0, 0, 0), ...(turn ? [u8(0x12, 0x01, 3, 0, 1, 0, 0, 0, turn, 0, 0, 0)] : []),
  zeros(100 - 10 - (turn ? 24 : 12)), s(EXTRA),
]);
const segment = (marker: number, body: Buffer) => [...u8(0xff, marker), ...u16(body.length + 2), ...body];
const ICC = Buffer.concat([s("ICC_PROFILE\0"), u8(1, 1), s("COLOURS")]), ADOBE = Buffer.concat([s("Adobe"), zeros(7), s(EXTRA)]);
export const extraJpeg = (turn?: number): Uint8Array => syntheticJpeg([
  ...segment(0xe0, Buffer.concat([s("JFIF\0"), zeros(9)])), ...segment(0xe1, Buffer.concat([s("Exif\0\0"), tiffRecord(turn)])),
  ...segment(0xe1, s(`http://ns.adobe.com/xap/1.0/\0${EXTRA}`)), ...segment(0xe2, ICC), ...segment(0xee, ADOBE), ...segment(0xfe, s(EXTRA)),
]);
const pngChunk = (type: string, body: Buffer) => [...u32(body.length), ...s(type), ...body, 0, 0, 0, 0];
export const extraPng = (turn?: number): Uint8Array => syntheticPng([
  ...pngChunk("iCCP", s("COLOURS")), ...pngChunk("eXIf", tiffRecord(turn)), ...pngChunk("tEXt", s(`Comment\0${EXTRA}`)),
]);
const webpChunk = (type: string, body: Buffer) => {
  const size = Buffer.alloc(4); size.writeUInt32LE(body.length);
  return Buffer.concat([s(type), size, body, zeros(body.length & 1)]);
};
export const extraWebp = (turn?: number): Uint8Array => new Uint8Array(Buffer.concat([webpChunk("RIFF", Buffer.concat([
  s("WEBP"), webpChunk("VP8X", u8(0x2c, 0, 0, 0, 0, 0, 0, 0, 0, 0)), webpChunk("ICCP", s("COLOURS")), webpChunk("VP8 ", s(FRAMES.picture[0])),
  webpChunk("EXIF", tiffRecord(turn)), webpChunk("XMP ", s(EXTRA)), webpChunk("NOTE", s(EXTRA)),
])), s(EXTRA)]));

const box = (type: string, ...body: Buffer[]) => { const b = Buffer.concat(body); return Buffer.concat([u32(b.length + 8), s(type), b]); };
/** A picture as H.264 and H.265 write it: parts with their length in front. One holds a message that players read (1) and a note (5). */
const coded = (frame: string, h265: boolean) => {
  const part = (head: number[], ...body: Buffer[]) => { const b = Buffer.concat([u8(...head), ...body]); return Buffer.concat([u32(b.length), b]); };
  const note = Buffer.concat([u8(0, 0, 1), s(`id-of-program${EXTRA}`), u8(0, 0, 2), s(EXTRA)]);
  // After two zeros a small number gets a 3 in front, which does not count.
  const written = Buffer.concat([u8(0, 0, 3), note.subarray(2, note.length - EXTRA.length - 1), u8(3), note.subarray(note.length - EXTRA.length - 1)]);
  return Buffer.concat([part(h265 ? [0x4e, 1] : [6], u8(1, 4), s("TIME"), u8(5, note.length), written, u8(1, 2), s("OK"), u8(0x80)),
    part(h265 ? [0x26, 1] : [0x65], s(frame))]).toString("latin1");
};
/** How the frames are written, with the names of a maker and a program. `sound`: the version of the description, for frames of one fixed size. */
function form(kind: string, h265: boolean, sound: 0 | 1 | 2 = 0): Buffer {
  const front = Buffer.concat([zeros(7), u8(1), u16(kind === "soun" ? sound : 0), zeros(2), s("VEND")]);
  // Four bytes in each moment: version 0 goes by the format, 1 and 2 state it.
  if (kind === "soun") return box(sound ? "sowt" : "fl32", front, u16(1), u16(16), zeros(8),
    ...(sound === 1 ? [u32(2, 0, 8, 0)] : sound === 2 ? [zeros(28), u32(12, 3)] : []));
  // A box that no player knows, and that names the next one, stands in front.
  return box(h265 ? "hvc1" : "avc1", front, zeros(26), u8(EXTRA.length), s(EXTRA), zeros(31 - EXTRA.length), zeros(4), box("note", s(`avcC\0\0\0\0\0${EXTRA}`)),
    // The second one ends with bytes that are no box.
    ...(h265 ? [box("hvcC", zeros(21), u8(0xff)), s(EXTRA)] : [box("avcC", u8(1, 66, 0, 30, 0xff))]));
}
type Track = { id: number; kind: string; frames: string[]; offsets?: number[]; h265?: boolean; oneByteFrames?: 0 | 1 | 2 };
function trak({ id, kind, frames, offsets = [], h265 = false, oneByteFrames }: Track): Buffer {
  const sizes = offsets.length ? frames.map((f) => f.length) : [], fixed = oneByteFrames !== undefined;
  return box("trak",
    box("tkhd", u32(0, 1111, 2222, id), zeros(64)), box("udta", box("\xa9abc", s(EXTRA))), box("meta", s(EXTRA)),
    box("mdia", box("mdhd", u32(0, 1111, 2222, 1000, 2000, 0)), box("hdlr", u32(0, 0), s(kind), zeros(12), s(EXTRA)),
      box("minf", box(kind === "vide" ? "vmhd" : "smhd", zeros(12)), box("dinf", box("dref", u32(0, 1), box("alis", u32(1), s(EXTRA)))),
        box("stbl", box("stsd", u32(0, 1), form(kind, h265, oneByteFrames)), box("stts", zeros(8)), box("note", s(EXTRA)),
          box("stsc", u32(0, sizes.length ? 1 : 0), ...(sizes.length ? [u32(1, fixed ? 2 : 1, 1)] : [])),
          // Sound in frames of one fixed size: the table says 1 byte each, and the frames are 4 bytes long.
          box("stsz", ...(fixed ? [u32(0, 1, 4)] : [u32(0, 0, sizes.length), u32(...sizes)])),
          box("stco", u32(0, offsets.length), u32(...offsets))))));
}
const TRACKS = [["vide", FRAMES.picture], ["soun", FRAMES.sound], ["meta", FRAMES.other]] as const;
const tracks = (h265 = false) => TRACKS.map(([kind, frames]) => [kind, kind === "vide" ? frames.map((f) => coded(f, h265)) : [...frames]] as const);
/** Picture, sound and a third track, in turns, with gaps and more notes around them. */
export function extraMp4({ h265, oneByteFrames, brand }: { h265?: boolean; oneByteFrames?: 0 | 1 | 2; brand?: string } = {}): Uint8Array {
  const front = box("ftyp", s(brand ?? "isom"), zeros(4));
  const moov = (offsets: number[][]) => box("moov", box("mvhd", u32(0, 1111, 2222), zeros(88)), box("meta", s(EXTRA)), box("abcd", s(EXTRA)),
    ...tracks(h265).map(([kind, frames], i) => trak({ id: i + 1, kind, frames, offsets: offsets[i], h265, ...(kind === "soun" ? { oneByteFrames } : {}) })),
    box("udta", box("\xa9abc", s(EXTRA))));
  const media = [0, 1].flatMap((round) => tracks(h265).flatMap(([, frames]) => [frames[round], `[gap ${EXTRA}]`]));
  const start = front.length + moov([[0, 0], [0, 0], [0, 0]]).length + 8;
  const at = media.map((_, i) => start + media.slice(0, i).join("").length);
  return new Uint8Array(Buffer.concat([front, moov([0, 1, 2].map((i) => [at[2 * i], at[2 * i + 6]])), box("mdat", s(media.join(""))),
    box("free", s(EXTRA)), box("uuid", s(EXTRA)), s(`....${EXTRA}`)]));
}
/** The same tracks as a recorder writes them: an empty list first, then the media in pieces. */
export function extraFragments(): Uint8Array {
  const moov = box("moov", box("mvhd", u32(0, 1111, 2222), zeros(88)), ...tracks().map(([kind, frames], i) => trak({ id: i + 1, kind, frames })),
    box("mvex", ...TRACKS.map((_, i) => box("trex", u32(0, i + 1, 1, 0, 0, 0)))), box("udta", s(EXTRA)));
  const piece = (round: number) => {
    const media = tracks().map(([, frames]) => frames[round]);
    const moof = (from: number) => box("moof", box("mfhd", u32(0, round + 1)), ...TRACKS.map((_, i) => box("traf",
      box("tfhd", u32(0x020000, i + 1)), box("uuid", s(EXTRA)),
      box("trun", u32(0x000301, 1, from + media.slice(0, i).join("").length, 1000, media[i].length)))));
    return Buffer.concat([moof(moof(0).length + 8), box("mdat", s(media.join("")))]);
  };
  return new Uint8Array(Buffer.concat([box("ftyp", s("iso5"), zeros(4)), moov, piece(0), box("emsg", s(EXTRA)), piece(1)]));
}

const el = (id: number, ...body: Buffer[]) => {
  const b = Buffer.concat(body), name = u32(id);
  return Buffer.concat([name.subarray(name.findIndex((x) => x > 0)), u8(0x40 | (b.length >> 8), b.length & 255), b]);
};
/** `live`: the whole and its pieces come without a length, as a browser records them. */
export function extraWebm(live = false): Uint8Array {
  const open = (id: number, ...body: Buffer[]) => (live ? Buffer.concat([u32(id), u8(0x01, 255, 255, 255, 255, 255, 255, 255), ...body]) : el(id, ...body));
  const block = (track: number, frame: string) => Buffer.concat([u8(0x80 | track, 0, 0, 0x80), s(frame)]);
  const cluster = (i: number) => open(0x1f43b675, el(0xe7, u8(i)), el(0xa3, block(1, FRAMES.picture[i])), el(0xa3, block(2, FRAMES.sound[i])),
    el(0xa0, el(0xa1, block(3, FRAMES.other[i])), el(0x9b, u8(9))), el(0xec, s(EXTRA)));
  const seek = (id: number) => el(0x4dbb, el(0x53ab, u32(id)), el(0x53ac, u8(9)));
  return new Uint8Array(Buffer.concat([el(0x1a45dfa3, el(0x4282, s("webm"))), open(0x18538067,
    el(0x114d9b74, seek(0x1549a966), seek(0x1254c367)),
    el(0x1549a966, el(0x2ad7b1, u8(15, 66, 64)), el(0x7ba9, s(EXTRA)), el(0x4461, zeros(8)), el(0x4d80, s(EXTRA)), el(0x5741, s(EXTRA))),
    el(0x1654ae6b, ...[1, 2, 0x11].map((kind, i) => el(0xae, el(0xd7, zeros(7), u8(i + 1)), el(0x83, u8(kind)), el(0x86, s(kind === 1 ? "V_VP9" : "A_OPUS")), el(0x536e, s(EXTRA)), el(0x258688, s(EXTRA))))),
    cluster(0), cluster(1),
    el(0x1254c367, el(0x7373, el(0x67c8, el(0x45a3, s("NOTE")), el(0x4487, s(`${EXTRA}${"-".repeat(200)}`)))))),
  ]));
}
/** Files of up to a few megabytes that say they have far more parts than a short video or animation. */
export const manyParts = (): Uint8Array[] => [
  Buffer.concat([el(0x1a45dfa3, el(0x4282, s("webm"))), u32(0x18538067), u8(0x01, 255, 255, 255, 255, 255, 255, 255), Buffer.from("ec80".repeat(500_001), "hex")]),
  Buffer.concat(Array(500_001).fill(box("free"))),
  webpChunk("RIFF", Buffer.concat([s("WEBP"), ...Array(10_001).fill(webpChunk("ALPH", zeros(0)))])),
];
