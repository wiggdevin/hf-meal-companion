/** W019 & W125: owned media paths, signed upload lifetimes, transcribe schema, and thumbnail URL caching. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { entryThumbnailUrl, resetThumbnailCache } from "@/lib/media/thumbnail-client";
import { transcribeRequestSchema } from "@/lib/server/coach-transcribe";
import { fetchOwnedObject, ownedObjectKey, signedUploadSeconds, signUpload, SIGNED_UPLOAD_MAX_SECONDS } from "@/lib/server/media";
import { resetTestAccount } from "../helpers/account";

const A = "aaaaaaaa-0000-4000-8000-00000000000a";
const B = "bbbbbbbb-0000-4000-8000-00000000000b";
const FILE = "3f1b1a2c-0000-4000-8000-000000000030";
const OWN = `media/${A}/${FILE}.jpg`;
const ENTRY = "22222222-2222-4222-8222-222222222222";
const NOT_OWN = [
  `media/${A}/../${B}/${FILE}.jpg`, `media/${A}/./${FILE}.jpg`, `media/${A}//${FILE}.jpg`,
  `media/${A}/${FILE}.jpg/../../${B}/${FILE}.jpg`, `media/${A}/%2e%2e/${B}/${FILE}.jpg`,
  `media/${A}/..%2F${B}/${FILE}.jpg`, `media/${A}\\..\\${B}/${FILE}.jpg`, `media/${A}/${FILE}.jpg?x=1`,
  `media/${A}/${FILE}.exe`, `media/${A}/not-a-uuid.jpg`, `media/${A}/${FILE}`, `media/${B}/${FILE}.jpg`,
  `${A}/${FILE}.jpg`, `backups/${A}/${FILE}.jpg`, `media/${A.toUpperCase()}/${FILE}.jpg`, `media/${A}/sub/${FILE}.jpg`, "",
];

function fakeBucket() {
  const bucket = {
    download: vi.fn().mockResolvedValue({ data: new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }), error: null }),
    createSignedUploadUrl: vi.fn(),
  };
  const table = { insert: vi.fn(async () => ({ error: null })), update: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })) };
  return { bucket, client: { storage: { from: () => bucket }, from: () => table } };
}
function tokenUrl(payload: object): string {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `https://s.test/storage/v1/object/upload/sign/media/${A}/${FILE}.jpg?token=${part({ alg: "HS256", typ: "JWT" })}.${part(payload)}.sig`;
}
const jsonFetch = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe("ownedObjectKey and fetchOwnedObject", () => {
  it("accepts the caller's own media paths and refuses empty/odd user ids", () => {
    for (const ext of ["jpg", "png", "m4a", "aac", "mp3", "wav", "jpeg"]) {
      expect(ownedObjectKey(`media/${A}/${FILE}.${ext}`, A)).toBe(`${A}/${FILE}.${ext}`);
    }
    expect(ownedObjectKey(OWN, "")).toBeNull();
    expect(ownedObjectKey(`media/../${FILE}.jpg`, "..")).toBeNull();
  });

  it.each(NOT_OWN)("refuses %j in ownedObjectKey and 403s in fetchOwnedObject", async (p) => {
    expect(ownedObjectKey(p, A)).toBeNull();
    const { client, bucket } = fakeBucket();
    await expect(fetchOwnedObject(client as never, A, p)).rejects.toMatchObject({ status: 403, code: "media_not_owned" });
    expect(bucket.download).not.toHaveBeenCalled();
  });

  it("downloads the caller's own object by bucket key and validates transcribe paths", async () => {
    const { client, bucket } = fakeBucket();
    const out = await fetchOwnedObject(client as never, A, OWN);
    expect(bucket.download).toHaveBeenCalledWith(`${A}/${FILE}.jpg`);
    expect(Array.from(out.bytes)).toEqual([1, 2, 3]);
    expect(transcribeRequestSchema.safeParse({ path: `media/${A}/${FILE}.m4a` }).success).toBe(true);
    for (const bad of [`media/${A}/../${B}/${FILE}.m4a`, `${A}/${FILE}.m4a`, "x".repeat(40)]) {
      expect(transcribeRequestSchema.safeParse({ path: bad }).success, bad).toBe(false);
    }
  });
});

describe("signedUploadSeconds and signUpload (P10)", () => {
  it("reports JWT expiry, falls back to 7200 s on unreadable/expired tokens, and feeds signUpload", async () => {
    const now = Date.UTC(2026, 9, 10, 12, 0, 0), iat = Math.floor(now / 1000);
    expect(signedUploadSeconds(tokenUrl({ iat, exp: iat + 7_200 }), now)).toBe(7_200);
    expect(signedUploadSeconds(tokenUrl({ iat, exp: iat + 60 }), now)).toBe(60);
    expect(SIGNED_UPLOAD_MAX_SECONDS).toBe(7_200);
    for (const u of ["https://s.test/upload", "https://s.test/upload?token=not-a-jwt",
      tokenUrl({ iat }), tokenUrl({ exp: "soon" }), tokenUrl({ exp: iat - 5 })]) {
      expect(signedUploadSeconds(u, now), u).toBe(SIGNED_UPLOAD_MAX_SECONDS);
    }
    const { client, bucket } = fakeBucket();
    bucket.createSignedUploadUrl.mockResolvedValue({ data: { signedUrl: tokenUrl({ exp: Math.floor(Date.now() / 1000) + 7_200 }), path: "x" }, error: null });
    const out = await signUpload(client as never, A, { kind: "image", contentType: "image/jpeg", bytes: 1_000 });
    expect(out.expiresInSeconds).toBeGreaterThan(7_100);
    expect(out.expiresInSeconds).toBeLessThanOrEqual(7_200);
  });
});

describe("entryThumbnailUrl (W125)", () => {
  beforeEach(async () => { resetThumbnailCache(); await resetTestAccount(); });

  it("caches URL for 55m, 'no picture' for 30s, rejects non-https, and retries failures", async () => {
    let t = 0;
    const hit = jsonFetch({ url: "https://x/s?t=1" });
    const hitOpts = { fetchImpl: hit as unknown as typeof fetch, now: () => t };
    expect(await entryThumbnailUrl(ENTRY, hitOpts)).toBe("https://x/s?t=1");
    t = 54 * 60_000; expect(await entryThumbnailUrl(ENTRY, hitOpts)).toBe("https://x/s?t=1");
    expect(hit).toHaveBeenCalledTimes(1);
    t = 56 * 60_000; await entryThumbnailUrl(ENTRY, hitOpts);
    expect(hit).toHaveBeenCalledTimes(2);

    resetThumbnailCache(); t = 0;
    const none = jsonFetch({ url: null });
    const noneOpts = { fetchImpl: none as unknown as typeof fetch, now: () => t };
    expect(await entryThumbnailUrl(ENTRY, noneOpts)).toBeNull();
    t = 29_000; expect(await entryThumbnailUrl(ENTRY, noneOpts)).toBeNull();
    expect(none).toHaveBeenCalledTimes(1);
    t = 31_000; await entryThumbnailUrl(ENTRY, noneOpts);
    expect(none).toHaveBeenCalledTimes(2);

    resetThumbnailCache();
    expect(await entryThumbnailUrl(ENTRY, { fetchImpl: jsonFetch({ url: "javascript:x" }) as unknown as typeof fetch })).toBeNull();
    resetThumbnailCache();
    const fail = jsonFetch({}, 503);
    await entryThumbnailUrl(ENTRY, { fetchImpl: fail as unknown as typeof fetch });
    await entryThumbnailUrl(ENTRY, { fetchImpl: fail as unknown as typeof fetch });
    expect(fail).toHaveBeenCalledTimes(2);
  });
});
