/** Deterministic RFC 4122 UUIDv5 op/food ids shared by browser and server (no `node:crypto`). */
export const OP_NAMESPACE = "6f3c0f27-0e4a-41e8-9a64-2b0e0d6c9a11";
const HEX = "0123456789abcdef";

const rotl = (n: number, bits: number) => ((n << bits) | (n >>> (32 - bits))) >>> 0;

function sha1(bytes: Uint8Array): Uint8Array {
  const bitLength = bytes.length * 8;
  const padded = new Uint8Array((((bytes.length + 8) >> 6) + 1) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 4, bitLength >>> 0);
  view.setUint32(padded.length - 8, Math.floor(bitLength / 0x1_0000_0000));
  let [h0, h1, h2, h3, h4] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Uint32Array(80);
  for (let chunk = 0; chunk < padded.length; chunk += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(chunk + i * 4);
    for (let i = 16; i < 80; i += 1) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = [h0, h1, h2, h3, h4];
    for (let i = 0; i < 80; i += 1) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999]
        : i < 40 ? [b ^ c ^ d, 0x6ed9eba1]
        : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc]
        : [b ^ c ^ d, 0xca62c1d6];
      const next = (rotl(a, 5) + f + e + k + w[i]) >>> 0;
      e = d; d = c; c = rotl(b, 30); b = a; a = next;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  const out = new Uint8Array(20);
  const dv = new DataView(out.buffer);
  [h0, h1, h2, h3, h4].forEach((h, i) => dv.setUint32(i * 4, h));
  return out;
}

function uuidV5(name: string, namespace: string): string {
  const clean = namespace.replace(/-/g, "");
  const ns = new Uint8Array(clean.length / 2);
  for (let i = 0; i < ns.length; i += 1) ns[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  const suffix = new TextEncoder().encode(name);
  const input = new Uint8Array(ns.length + suffix.length);
  input.set(ns);
  input.set(suffix, ns.length);
  const bytes = sha1(input).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  let out = "";
  for (let i = 0; i < 16; i += 1) {
    out += HEX[bytes[i] >> 4] + HEX[bytes[i] & 15];
    if (i === 3 || i === 5 || i === 7 || i === 9) out += "-";
  }
  return out;
}

export const opIdFor = (entryId: string, baseRev: number | undefined): string =>
  uuidV5(`log_entries:${entryId.toLowerCase()}:${baseRev ?? 0}`, OP_NAMESPACE);

export const labelFoodIdFor = (userId: string, entryId: string): string =>
  uuidV5(`label_food:${userId.toLowerCase()}:${entryId.toLowerCase()}`, OP_NAMESPACE);
