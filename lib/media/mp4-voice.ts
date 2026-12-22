/** Reads an MP4 voice recording's own tables (no decoder): one AAC sound track, nothing else, and how long it really is.
 *  Every stretch of time must have a frame of sound with bytes in the file. Whether those bytes sound like speech is not checked. */
type Box = { type: string; from: number; to: number };
type Track = { id: number; scale: number };
/** Time, frames and the bytes those frames take. */
type Sound = { ticks: number; bytes: number };

const HOLDERS_MAX = 20_000;
const AAC = 0x40;
/** AAC-LC and its two HE extensions: what every phone's browser plays. */
const PLAYED = new Set([2, 5, 29]);
const NO_SOUND = () => new RangeError("a frame without sound");

export function voiceSeconds(b: Uint8Array): number | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tag = (at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
  let read = 0;
  /** The boxes between two positions; a size that does not fit throws, and so refuses the file. */
  const boxes = (from: number, to: number): Box[] => {
    const out: Box[] = [];
    for (let at = from; at + 8 <= to;) {
      if ((read += 1) > HOLDERS_MAX) throw new RangeError("too many boxes");
      const short = v.getUint32(at); const head = short === 1 ? 16 : 8;
      const size = short === 1 ? Number(v.getBigUint64(at + 8)) : short === 0 ? to - at : short;
      if (size < head || at + size > to) throw new RangeError("box size");
      out.push({ type: tag(at + 4), from: at + head, to: at + size }); at += size;
    }
    return out;
  };
  const inside = (box: Box | undefined, ...path: string[]): Box | undefined =>
    path.reduce<Box | undefined>((held, type) => held && boxes(held.from, held.to).find((x) => x.type === type), box);

  /** `mp4a` also covers MP3 and others, so the codec named inside `esds` is checked too. */
  const isAac = (stsd: Box): boolean => {
    if (v.getUint32(stsd.from + 4) !== 1) return false;
    const [entry] = boxes(stsd.from + 8, stsd.to); if (entry?.type !== "mp4a") return false;
    const esds = boxes(entry.from + 28, entry.to).find((x) => x.type === "esds"); if (!esds) return false;
    const size = (at: number) => { while (b[at] & 0x80) at += 1; return at + 1; };
    let at = esds.from + 4; if (b[at] !== 0x03) return false;
    at = size(at + 1); const flags = b[at + 2]; at += 3;
    if (flags & 0x80) at += 2; if (flags & 0x40) at += 1 + b[at]; if (flags & 0x20) at += 2;
    if (b[at] !== 0x04) return false; at = size(at + 1); if (b[at] !== AAC) return false;
    at += 13; return b[at] === 0x05 && PLAYED.has(b[size(at + 1)] >> 3);
  };
  /** What the frames take in the file; every one of them has to take something. */
  const sizesOf = (stsz: Box | undefined, frames: number): number => {
    if (!stsz || v.getUint32(stsz.from + 8) !== frames) throw NO_SOUND();
    const each = v.getUint32(stsz.from + 4); if (each > 0) return frames * each;
    if (stsz.from + 12 + frames * 4 > stsz.to) throw new RangeError("stsz");
    return listed(stsz.from + 12, frames, 4);
  };
  const listed = (from: number, count: number, step: number): number => {
    let sum = 0;
    for (let i = 0; i < count; i += 1) { const n = v.getUint32(from + i * step); if (n === 0) throw NO_SOUND(); sum += n; }
    return sum;
  };
  const trackOf = (trak: Box): Track & Sound | null => {
    const mdia = inside(trak, "mdia"); const mdhd = inside(mdia, "mdhd"); const hdlr = inside(mdia, "hdlr");
    const tkhd = inside(trak, "tkhd"); const stbl = inside(mdia, "minf", "stbl"); const stsd = inside(stbl, "stsd");
    if (!mdhd || !hdlr || !tkhd || !stsd || tag(hdlr.from + 8) !== "soun" || !isAac(stsd)) return null;
    const scale = v.getUint32(mdhd.from + (b[mdhd.from] === 1 ? 20 : 12)); if (scale === 0) return null;
    const stts = inside(stbl, "stts"); let ticks = 0, frames = 0;
    if (stts) {
      const count = v.getUint32(stts.from + 4); if (stts.from + 8 + count * 8 > stts.to) throw new RangeError("stts");
      for (let i = 0; i < count; i += 1) {
        const n = v.getUint32(stts.from + 8 + i * 8); frames += n; ticks += n * v.getUint32(stts.from + 12 + i * 8);
      }
    }
    return { id: v.getUint32(tkhd.from + (b[tkhd.from] === 1 ? 20 : 12)), scale, ticks, bytes: frames > 0 ? sizesOf(inside(stbl, "stsz"), frames) : 0 };
  };
  /** A browser writes its recording in fragments, with the lengths there and none in the header. */
  const fragment = (traf: Box, track: Track, preset: Sound): Sound => {
    const parts = boxes(traf.from, traf.to); const tfhd = parts.find((x) => x.type === "tfhd");
    if (!tfhd || v.getUint32(tfhd.from + 4) !== track.id) throw new RangeError("tfhd");
    const flags = v.getUint32(tfhd.from) & 0xffffff;
    let at = tfhd.from + 8 + (flags & 0x01 ? 8 : 0) + (flags & 0x02 ? 4 : 0);
    const each = flags & 0x08 ? v.getUint32(at) : preset.ticks; if (flags & 0x08) at += 4;
    const size = flags & 0x10 ? v.getUint32(at) : preset.bytes;
    let ticks = 0, bytes = 0;
    for (const run of parts.filter((x) => x.type === "trun")) {
      const has = v.getUint32(run.from) & 0xffffff; const count = v.getUint32(run.from + 4);
      const step = [0x100, 0x200, 0x400, 0x800].filter((f) => has & f).length * 4;
      const first = run.from + 8 + (has & 0x01 ? 4 : 0) + (has & 0x04 ? 4 : 0);
      if (first + count * step > run.to) throw new RangeError("trun");
      if (has & 0x200) bytes += listed(first + (has & 0x100 ? 4 : 0), count, step);
      else if (size > 0) bytes += count * size; else if (count > 0) throw NO_SOUND();
      if (!(has & 0x100)) { ticks += count * each; continue; }
      for (let i = 0; i < count; i += 1) ticks += v.getUint32(first + i * step);
    }
    return { ticks, bytes };
  };
  try {
    const top = boxes(0, b.length); const moov = top.find((x) => x.type === "moov");
    if (top[0]?.type !== "ftyp" || !moov || !top.some((x) => x.type === "mdat")) return null;
    const held = top.reduce((sum, x) => sum + (x.type === "mdat" ? x.to - x.from : 0), 0);
    const traks = boxes(moov.from, moov.to).filter((x) => x.type === "trak"); if (traks.length !== 1) return null;
    const track = trackOf(traks[0]); if (!track) return null;
    const trex = inside(moov, "mvex", "trex"); const preset = trex ? { ticks: v.getUint32(trex.from + 12), bytes: v.getUint32(trex.from + 16) } : { ticks: 0, bytes: 0 };
    let { ticks, bytes } = track;
    for (const moof of top.filter((x) => x.type === "moof")) {
      for (const traf of boxes(moof.from, moof.to).filter((x) => x.type === "traf")) {
        const more = fragment(traf, track, preset); ticks += more.ticks; bytes += more.bytes;
      }
    }
    return ticks > 0 && bytes <= held ? ticks / track.scale : null;
  } catch (error) {
    if (error instanceof RangeError) return null; // A table that points outside the file.
    throw error;
  }
}
