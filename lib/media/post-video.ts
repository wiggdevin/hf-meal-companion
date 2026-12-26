/** The stored form of a posted video. The file is changed in place, so every position its own tables name stays right:
 *  what a player does not need to show the picture and play the sound becomes empty space of the same length. */
type Part = { type: string; at: number; from: number; to: number };
type Run = { start: number; end: number };
/** What a track says about its frames. `prefix`: each part of an H.264 or H.265 picture starts with its own length, in this many bytes. */
type Form = { bytes: number; prefix: number; h265: boolean };

/** Far more parts than a short video has. */
const MOST_PARTS = 500_000;
/** Bytes of one value of sound, for the formats whose description often states 16 bits whatever they use. */
const SOUND_BYTES: Readonly<Record<string, number>> = { ulaw: 1, alaw: 1, in24: 3, in32: 4, fl32: 4, fl64: 8 };

/** What a player reads, by the box that holds it. Anything else is emptied. */
const MP4_KEEPS: Readonly<Record<string, readonly string[]>> = {
  file: ["ftyp", "styp", "moov", "moof", "mdat", "sidx", "ssix", "mfra"],
  moov: ["mvhd", "iods", "mvex", "trak"], mvex: ["mehd", "trex", "leva"],
  trak: ["tkhd", "tapt", "edts", "mdia"], mdia: ["mdhd", "hdlr", "elng", "minf"],
  minf: ["vmhd", "smhd", "hdlr", "dinf", "stbl"],
  stbl: ["stsd", "stts", "ctts", "cslg", "stss", "stps", "stsc", "stsz", "stco", "co64", "sdtp", "sgpd", "sbgp", "subs"],
  moof: ["mfhd", "traf"], traf: ["tfhd", "tfdt", "trun", "sdtp", "sgpd", "sbgp", "subs"],
  // How a picture is written: its format, shape, colours, brightness, and the two sides of a 3D one.
  picture: ["avcC", "hvcC", "lhvC", "vvcC", "vpcC", "av1C", "esds", "d263", "dvcC", "dvvC", "dvwC", "pasp", "clap", "fiel", "btrt",
    "colr", "gama", "mdcv", "clli", "amve", "cclv", "SmDm", "CoLL", "st3d", "sv3d", "vexu", "hfov", "ACLR", "glbl", "mjqt", "mjht"],
};

export function plainMp4(b: Buffer): Buffer {
  const u32 = (at: number) => b.readUInt32BE(at);
  let end = b.length, made = 0, walked = 0;
  const make = (more: number) => { made += more; if (made > MOST_PARTS) throw new RangeError("too many parts"); };
  const boxes = (from: number, to: number, holder?: "file" | "picture"): Part[] => {
    const out: Part[] = [];
    let at = from;
    while (at + 8 <= to) {
      const short = u32(at), head = short === 1 ? 16 : 8;
      const size = short === 1 ? Number(b.readBigUInt64BE(at + 8)) : short === 0 ? to - at : short;
      if (size < head || at + size > to) {
        // Bytes that some cameras add after the video itself are left out, and so is the end of a description that is no box.
        if (holder === "picture" || (holder === "file" && out.some((x) => x.type === "moov") && out.some((x) => x.type === "mdat"))) break;
        throw new RangeError("box size");
      }
      if (holder === "picture" && !u32(at + 4)) break;
      make(1); out.push({ type: b.toString("latin1", at + 4, at + 8), at, from: at + head, to: at + size });
      at += size;
    }
    if (holder === "file") end = at; else b.fill(0, at, to);
    return out;
  };
  const empty = (x: Part) => { b.write("free", x.at + 4, "latin1"); b.fill(0, x.from, x.to); };
  const keep = (parts: readonly Part[], holder: string) => parts.filter((x) => {
    if (MP4_KEEPS[holder].includes(x.type)) return true;
    empty(x); return false;
  });
  const need = (parts: readonly Part[], type: string): Part => {
    const found = parts.find((x) => x.type === type);
    if (!found) throw new RangeError(`no ${type}`);
    return found;
  };
  const inside = (x: Part) => boxes(x.from, x.to);
  const fits = (x: Part, bytes: number) => { if (x.from + bytes > x.to) throw new RangeError(x.type); };
  const undated = (x: Part) => { const dates = b[x.from] === 1 ? 20 : 12; fits(x, dates); b.fill(0, x.from + 4, x.from + dates); };
  const blankAfter = (x: Part, bytes: number, until = x.to) => { b.fill(0, Math.min(x.from + bytes, x.to), Math.min(until, x.to)); };

  /** Message 5 inside an H.264 or H.265 picture is free text of the encoder. It becomes 0xff, which no player reads. */
  const emptyMessages = (from: number, to: number) => {
    let at = from, zeros = 0;
    while (to > from && b[to - 1] === 0) to -= 1;
    // After two zeros a 3 is only there to keep them apart from a start code.
    const next = () => {
      if (zeros >= 2 && b[at] === 3) { at += 1; zeros = 0; }
      if (at >= to) return -1;
      zeros = b[at] === 0 ? zeros + 1 : 0; at += 1;
      return at - 1;
    };
    const number = () => { let sum = 0, i = next(); for (; i >= 0 && b[i] === 0xff; i = next()) sum += 0xff; return i < 0 ? sum : sum + b[i]; };
    while (at < to - 1) {
      const message = number();
      for (let left = number(), i = 0; left > 0 && (i = next()) >= 0; left -= 1) {
        const apart = b[i] === 0 && ((b[i + 1] === 0 && b[i + 2] === 3) || (b[i - 1] === 0 && b[i + 1] === 3));
        if (message === 5 && !apart) b[i] = 0xff;
      }
    }
  };
  const readPicture = (start: number, bytes: number, form: Form) => {
    const to = Math.min(b.length, start + bytes);
    walked += bytes + 1; if (walked > 3 * b.length) throw new RangeError("frames overlap");
    for (let at = start; at + form.prefix < to;) {
      const from = at + form.prefix, next = from + b.readUIntBE(at, form.prefix), kind = form.h265 ? (b[from] >> 1) & 63 : b[from] & 31;
      if (next > to) return;
      if (form.h265 ? kind === 39 || kind === 40 : kind === 6) emptyMessages(from + (form.h265 ? 2 : 1), next);
      at = next;
    }
  };

  /** How each kind of frame of a track is written. The names of the maker and the encoder in it are emptied. */
  const formsOf = (stbl: readonly Part[], sound: boolean): Form[] => {
    const stsd = need(stbl, "stsd");
    return boxes(stsd.from + 8, stsd.to).map((x) => {
      fits(x, 20); blankAfter(x, 12, x.from + 16);
      if (!sound) {
        blankAfter(x, 42, x.from + 74);
        // A picture of at most 256 colours lists them first.
        const listed = x.from + 86 <= x.to && [1, 2, 4, 8].includes(b.readUInt16BE(x.from + 74)) && b.readUInt16BE(x.from + 76) === 0;
        const parts = keep(boxes(x.from + 78 + (listed ? 16 + b.readUInt16BE(x.from + 84) * 8 : 0), x.to, "picture"), "picture");
        const setup = parts.find((part) => part.type === "avcC" || part.type === "hvcC"), h265 = setup?.type === "hvcC";
        if (!setup) return { bytes: 0, prefix: 0, h265 };
        fits(setup, h265 ? 22 : 5);
        return { bytes: 0, prefix: (b[setup.from + (h265 ? 21 : 4)] & 3) + 1, h265 };
      }
      // Bytes in one moment of sound. QuickTime states them again, for packets, in its versions 1 and 2.
      const version = b.readUInt16BE(x.from + 8), [size, moments] = version === 2 ? [56, 60] : [36, 28];
      const packets = (version === 2 || (version === 1 && b[stsd.from] === 0)) && x.from + size + 8 <= x.to && u32(x.from + size) && u32(x.from + moments);
      const bytes = packets ? u32(x.from + size) / packets : b.readUInt16BE(x.from + 16) * (SOUND_BYTES[x.type] ?? b.readUInt16BE(x.from + 18) / 8);
      return { bytes, prefix: 0, h265: false };
    });
  };
  /** Where a track's frames lie. Sound of one fixed size often states 1 for it, so its form says how long it is. */
  const chunksOf = (stbl: readonly Part[], forms: readonly Form[]): Run[] => {
    const long = stbl.find((x) => x.type === "co64"), where = long ?? need(stbl, "stco"), count = u32(where.from + 4);
    const sizes = need(stbl, "stsz"), per = need(stbl, "stsc");
    const each = u32(sizes.from + 4), frames = u32(sizes.from + 8), steps = u32(per.from + 4);
    fits(where, 8 + count * (long ? 8 : 4)); fits(sizes, 12 + (each ? 0 : frames * 4)); fits(per, 8 + steps * 12);
    make(count); if (count && !steps) throw new RangeError("stsc");
    let step = 0, frame = 0;
    return Array.from({ length: count }, (_, chunk) => {
      while (step + 1 < steps && u32(per.from + 8 + (step + 1) * 12) <= chunk + 1) step += 1;
      const start = long ? Number(b.readBigUInt64BE(where.from + 8 + chunk * 8)) : u32(where.from + 8 + chunk * 4);
      const last = Math.min(frames, frame + u32(per.from + 12 + step * 12)), form = forms[u32(per.from + 16 + step * 12) - 1] ?? forms[0];
      let to = start;
      if (each && !form?.prefix) to += Math.ceil((last - frame) * Math.max(each, form?.bytes ?? 0));
      else for (let i = frame; i < last; i += 1) {
        const bytes = each || u32(sizes.from + 12 + i * 4);
        if (form?.prefix) readPicture(to, bytes, form);
        to += bytes;
      }
      frame = last;
      return { start, end: to };
    });
  };

  const file = keep(boxes(0, b.length, "file"), "file");
  const runs: Run[] = [];
  const played = new Map<number, readonly Form[]>(), usual = new Map<number, { bytes: number; form: number }>();
  let picture = false;
  for (const moov of file.filter((x) => x.type === "moov")) {
    for (const x of keep(inside(moov), "moov")) {
      if (x.type === "mvhd") undated(x);
      if (x.type === "mvex") {
        for (const t of keep(inside(x), "mvex")) if (t.type === "trex") { fits(t, 20); usual.set(u32(t.from + 4), { bytes: u32(t.from + 16), form: u32(t.from + 8) }); }
      }
      if (x.type !== "trak") continue;
      const trak = inside(x), head = need(trak, "tkhd"), mdia = inside(need(trak, "mdia")), hdlr = need(mdia, "hdlr");
      const minf = inside(need(mdia, "minf")), stbl = inside(need(minf, "stbl"));
      fits(hdlr, 12); fits(head, 24);
      const kind = b.toString("latin1", hdlr.from + 8, hdlr.from + 12);
      if (kind !== "vide" && kind !== "soun") { empty(x); continue; }
      const forms = formsOf(stbl, kind === "soun");
      picture ||= kind === "vide"; played.set(u32(head.from + (b[head.from] === 1 ? 20 : 12)), forms);
      for (const run of chunksOf(stbl, forms)) runs.push(run);
      keep(trak, "trak"); keep(stbl, "stbl");
      // Names of programs, and of files on the computer that wrote this one.
      for (const part of [...keep(mdia, "mdia"), ...keep(minf, "minf")]) {
        if (part.type === "hdlr") blankAfter(part, 24);
        if (part.type === "dinf") for (const dref of inside(part)) for (const source of boxes(dref.from + 8, dref.to)) blankAfter(source, 4);
      }
      undated(head); undated(need(mdia, "mdhd"));
    }
  }
  if (!picture) throw new RangeError("no picture");

  for (const moof of file.filter((x) => x.type === "moof")) {
    let before = moof.at;
    for (const traf of keep(inside(moof), "moof").filter((x) => x.type === "traf")) {
      const parts = inside(traf), head = need(parts, "tfhd"), flags = u32(head.from) & 0xffffff, id = u32(head.from + 4);
      fits(head, 8 + (flags & 0x1 ? 8 : 0) + [0x2, 0x8, 0x10].filter((flag) => flags & flag).length * 4);
      let at = head.from + 8;
      const base = flags & 0x1 ? Number(b.readBigUInt64BE(at)) : flags & 0x20000 ? moof.at : before;
      if (flags & 0x1) at += 8;
      const forms = played.get(id), form = forms?.[(flags & 0x2 ? u32(at) : usual.get(id)?.form ?? 1) - 1] ?? forms?.[0];
      for (const flag of [0x2, 0x8]) if (flags & flag) at += 4;
      const each = flags & 0x10 ? u32(at) : usual.get(id)?.bytes ?? 0;
      before = base;
      for (const trun of parts.filter((x) => x.type === "trun")) {
        const has = u32(trun.from) & 0xffffff, frames = u32(trun.from + 4);
        const width = [0x100, 0x200, 0x400, 0x800].reduce((sum, f) => sum + (has & f ? 4 : 0), 0);
        const first = trun.from + 8 + (has & 0x1 ? 4 : 0) + (has & 0x4 ? 4 : 0);
        fits(trun, first - trun.from + frames * width);
        const start = has & 0x1 ? base + b.readInt32BE(trun.from + 8) : before;
        before = start;
        if (!(has & 0x200) && !form?.prefix) before += frames * each;
        else for (let i = 0; i < frames; i += 1) {
          const bytes = has & 0x200 ? u32(first + i * width + (has & 0x100 ? 4 : 0)) : each;
          if (form?.prefix) readPicture(before, bytes, form);
          before += bytes;
        }
        if (played.has(id)) runs.push({ start, end: before });
      }
      if (played.has(id)) keep(parts, "traf"); else empty(traf);
    }
  }

  // Between the frames that are played, the media itself is emptied too.
  runs.sort((x, y) => x.start - y.start);
  let next = 0;
  for (const mdat of file.filter((x) => x.type === "mdat")) {
    let at = mdat.from;
    for (; next < runs.length && runs[next].start < mdat.to; next += 1) {
      const run = runs[next], stop = Math.min(mdat.to, run.end);
      if (stop <= at) continue;
      if (run.start > at) b.fill(0, at, run.start);
      at = stop;
    }
    b.fill(0, at, mdat.to);
  }
  return b.subarray(0, end);
}

const EBML = 0x1a45dfa3, SEGMENT = 0x18538067, SEEK_HEAD = 0x114d9b74, INFO = 0x1549a966, TRACKS = 0x1654ae6b;
const CLUSTER = 0x1f43b675, CUES = 0x1c53bb6b, BLOCK_GROUP = 0xa0, BLOCK = 0xa1, SIMPLE_BLOCK = 0xa3;
const SECTIONS = new Set([SEEK_HEAD, INFO, TRACKS, CLUSTER, CUES]);
/** A cluster without a stated length ends where one of these starts: a section, chapters, attachments or tags. */
const AFTER_CLUSTER = new Set([...SECTIONS, 0x1043a770, 0x1941a469, 0x1254c367, SEGMENT, EBML]);
const INFO_KEEPS = new Set([0x2ad7b1, 0x4489, 0x4d80, 0x5741]);
/** The names of the programs that made the file: a video needs the fields, and not what they say. */
const PROGRAMS = new Set([0x4d80, 0x5741]);
const WEBM_PICTURES = /^V_(VP8|VP9|AV1)\0*$/;
/** The names of a track and of its format. */
const TRACK_NAMES = new Set([0x536e, 0x258688]);
const CLUSTER_KEEPS = new Set([0xe7, 0xa7, 0xab, BLOCK_GROUP, SIMPLE_BLOCK]);
type Element = { id: number; at: number; from: number; to: number };

export function plainWebm(b: Buffer): Buffer {
  let made = 0;
  const width = (at: number, most: number) => {
    const bytes = Math.clz32(b.readUInt8(at)) - 23;
    if (bytes > most) throw new RangeError("number width");
    return bytes;
  };
  const elements = (from: number, to: number, inCluster = false): Element[] => {
    const out: Element[] = [];
    for (let at = from; at < to;) {
      const idWidth = width(at, 4), id = b.readUIntBE(at, idWidth);
      if (inCluster && AFTER_CLUSTER.has(id)) break;
      const sizeAt = at + idWidth, sizeWidth = width(sizeAt, 8), start = sizeAt + sizeWidth, mask = 0xff >> sizeWidth;
      let size = b[sizeAt] & mask, open = size === mask;
      for (let i = sizeAt + 1; i < start; i += 1) { size = size * 256 + b.readUInt8(i); open &&= b[i] === 0xff; }
      let stop = start + size;
      if (open && id === SEGMENT) stop = to;
      else if (open && id === CLUSTER) stop = elements(start, to, true).at(-1)?.to ?? start;
      else if (open) throw new RangeError("open element");
      if (stop > to) throw new RangeError("element size");
      made += 1; if (made > MOST_PARTS) throw new RangeError("too many parts");
      out.push({ id, at, from: start, to: stop }); at = stop;
    }
    return out;
  };
  const inside = (x: Element) => elements(x.from, x.to);
  const empty = (x: Element) => {
    const length = x.to - x.at, short = length < 128;
    b.fill(0, x.at, x.to); b[x.at] = 0xec;
    if (short) b[x.at + 1] = 0x80 | (length - 2); else { b[x.at + 1] = 0x01; b.writeUIntBE(length - 9, x.at + 3, 6); }
  };
  const keep = (parts: readonly Element[], wanted: (x: Element) => boolean) => parts.filter((x) => { if (wanted(x)) return true; empty(x); return false; });
  const number = (x: Element | undefined) => (x ? b.subarray(x.from, x.to).reduce((sum, byte) => sum * 256 + byte, 0) : -1);

  let picture = false;
  for (const segment of keep(elements(0, b.length), (x) => x.id === EBML || x.id === SEGMENT).filter((x) => x.id === SEGMENT)) {
    const sections = keep(inside(segment), (x) => SECTIONS.has(x.id)), played = new Set<number>();
    for (const x of sections) {
      if (x.id === SEEK_HEAD) keep(inside(x), (seek) => seek.id === 0x4dbb && SECTIONS.has(number(inside(seek).find((e) => e.id === 0x53ab))));
      if (x.id === INFO) for (const e of keep(inside(x), (e) => INFO_KEEPS.has(e.id))) if (PROGRAMS.has(e.id)) b.fill(0x20, e.from, e.to);
      if (x.id === TRACKS) keep(inside(x), (track) => {
        const parts = track.id === 0xae ? inside(track) : [], kind = number(parts.find((e) => e.id === 0x83));
        if (kind !== 1 && kind !== 2) return false;
        // Matroska looks the same, and can hold pictures that WebM does not have.
        const format = parts.find((e) => e.id === 0x86);
        if (kind === 1 && !(format && WEBM_PICTURES.test(b.toString("latin1", format.from, format.to)))) throw new RangeError("not WebM");
        picture ||= kind === 1; played.add(number(parts.find((e) => e.id === 0xd7))); keep(parts, (e) => !TRACK_NAMES.has(e.id));
        return true;
      });
    }
    const isPlayed = (block: Element | undefined) => {
      if (!block) return false;
      const bytes = width(block.from, 4);
      return played.has(b.readUIntBE(block.from, bytes) - 2 ** (7 * bytes));
    };
    for (const cluster of sections.filter((x) => x.id === CLUSTER)) {
      keep(inside(cluster), (x) => CLUSTER_KEEPS.has(x.id) && (x.id === SIMPLE_BLOCK ? isPlayed(x)
        : x.id !== BLOCK_GROUP || isPlayed(inside(x).find((e) => e.id === BLOCK))));
    }
  }
  if (!picture) throw new RangeError("no picture");
  return b;
}
