/** Minimal well-formed JPEG and PNG byte fixtures for lib/media/strip-metadata.ts tests. */
const b = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const seg = (m: number, p: number[]) => [0xff, m, ((p.length + 2) >> 8) & 0xff, (p.length + 2) & 0xff, ...p];
const ch = (t: string, d: number[]) => [...u32(d.length), ...b(t), ...d, 0, 0, 0, 0];
const DQT = seg(0xdb, [0x00, ...Array(64).fill(1)]);
const SOF0 = seg(0xc0, [0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00]);
const SOF2 = seg(0xc2, [0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00]);
const DHT = seg(0xc4, [0x00, 0x01, 0x01, ...Array(13).fill(0), 0x00]);
const SOS = seg(0xda, [0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]);
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ihdr = (w: number, h: number) => ch("IHDR", [...u32(w), ...u32(h), 8, 2, 0, 0, 0]);
const pngOf = (...parts: number[][]) => new Uint8Array([...PNG_SIG, ...parts.flat(), ...ch("IEND", [])]);
const jpegOf = (head: number[], sof: number[], body: number[]) =>
  new Uint8Array([0xff, 0xd8, ...head, ...DQT, ...sof, ...DHT, ...body, 0xff, 0xd9]);
export const syntheticJpeg = (extraMarkers: number[] = []): Uint8Array => jpegOf(extraMarkers, SOF0, [...SOS, 0x12]);
/** Scan carries byte-stuffed 0xFF (0xFF 0x00) and a restart marker (0xFF 0xD0). */
export const syntheticJpegWithStuffedScan = (): Uint8Array => jpegOf([], SOF0, [...SOS, 0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]);
export const syntheticProgressiveJpegWithExif = (): Uint8Array => jpegOf(
  seg(0xe1, [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...b("GPS_LAT_LONG")]), SOF2,
  [...seg(0xda, [0x01, 0x01, 0x00, 0x00, 0x00, 0x01]), 0x12, 0x34, ...DHT,
    ...seg(0xda, [0x01, 0x01, 0x00, 0x01, 0x3f, 0x10]), 0x56, 0xff, 0x00, 0x78],
);
export const syntheticJpegWithExif = (): Uint8Array => syntheticJpeg(seg(0xe1, [
  0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01,
  0x88, 0x25, 0x00, 0x04, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x1a, ...b("GPS_LAT_LONG"),
]));
export const syntheticPng = (extraChunks: number[] = []): Uint8Array => pngOf(ihdr(1, 1), extraChunks, ch("IDAT", [0x01]));
export const syntheticPngWithMetadata = (): Uint8Array => syntheticPng([
  ...ch("eXIf", [0x4d, 0x4d, 0x00, 0x2a, ...b("GPS")]), ...ch("tEXt", [...b("Comment"), 0, ...b("hi")]),
]);
export const syntheticPngWithTrailingMetadataAfterIdat = (): Uint8Array => pngOf(
  ihdr(1, 1), ch("IDAT", [0x01]), ch("IDAT", [0x02]), ch("tEXt", [...b("Comment"), 0, ...b("trailing")]),
);
export const syntheticPngWithIccProfile = (): Uint8Array => syntheticPng(
  ch("iCCP", [...b("sRGB"), 0, 0, ...b("NOT_METADATA_BUT_NOT_NEEDED")]),
);
export const syntheticPngWithNoImageData = (): Uint8Array => pngOf();
export const syntheticPngWithZeroDimensions = (): Uint8Array => pngOf(ihdr(0, 0), ch("IDAT", [0x01]));
export const syntheticPngWithEmptyIdat = (): Uint8Array => pngOf(ihdr(1, 1), ch("IDAT", []));
