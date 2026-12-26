/** One message to one browser: locked as in the example of RFC 8291, signed so that the service can check it, and sent once. */
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deliver, lock, MESSAGE_BYTES, signedFor } from "@/lib/server/phone-message";
import { vapidKeys } from "@/lib/server/vapid";

const b64 = (text: string) => Buffer.from(text, "base64url");
/** RFC 8291, section 5 and appendix A. */
const RFC = {
  text: "When I grow up, I want to be a watermelon", auth: "BTBZMqHH6r4Tts7J_aSIgg", salt: "DGv6ra1nlYgDCS1FRnbzlw",
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", phone: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  privateKey: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  locked: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};
/** What the browser does with it. */
function open(message: Buffer): string {
  const salt = message.subarray(0, 16), ours = message.subarray(21, 86), pair = createECDH("prime256v1"); pair.setPrivateKey(b64(RFC.phone));
  const key = (secret: Buffer, from: Buffer, info: Buffer | string, size: number) => Buffer.from(hkdfSync("sha256", secret, from, info, size));
  const secret = key(pair.computeSecret(ours), b64(RFC.auth), Buffer.concat([Buffer.from("WebPush: info\0"), b64(RFC.p256dh), ours]), 32);
  const box = createDecipheriv("aes-128-gcm", key(secret, salt, "Content-Encoding: aes128gcm\0", 16), key(secret, salt, "Content-Encoding: nonce\0", 12));
  box.setAuthTag(message.subarray(-16));
  const text = Buffer.concat([box.update(message.subarray(86, -16)), box.final()]);
  return text.subarray(0, text.lastIndexOf(2)).toString();
}
const KEYS = vapidKeys({ VAPID_PRIVATE_KEY: Buffer.alloc(32, 7).toString("base64") })!, SITE = "https://app.test", NOW = Date.UTC(2026, 11, 26, 12);
const PHONE = { endpoint: "https://fcm.googleapis.com/fcm/send/one", p256dh: RFC.p256dh, auth: RFC.auth };

describe("the lock", () => {
  it("makes the bytes of the example in the RFC", () => {
    expect(lock(RFC.text, RFC, 0, { salt: b64(RFC.salt), privateKey: b64(RFC.privateKey) }).toString("base64url")).toBe(RFC.locked);
    expect(open(b64(RFC.locked))).toBe(RFC.text);
  });
  it("only that browser opens it, and no two messages are alike, though all have one size", () => {
    const [short, long, again] = ["Hi", "ü".repeat(400), "Hi"].map((text) => lock(text, PHONE));
    expect([open(short), open(long)]).toEqual(["Hi", "ü".repeat(400)]);
    expect(short.equals(again)).toBe(false);
    expect(new Set([short, long, again].map((message) => message.length))).toEqual(new Set([86 + MESSAGE_BYTES + 16]));
  });
});

describe("the signature", () => {
  it("names the service, half a day and the app, and the public key proves it", () => {
    const [, token, k] = /^vapid t=(\S+), k=(\S+)$/.exec(signedFor(PHONE.endpoint, KEYS, SITE, NOW))!, [head, claims, signature] = token.split(".");
    expect(k).toBe(KEYS.publicKey);
    expect(JSON.parse(b64(head).toString())).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(b64(claims).toString())).toEqual({ aud: "https://fcm.googleapis.com", exp: NOW / 1_000 + 12 * 3_600, sub: SITE });
    const point = b64(k), key = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } });
    expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key, dsaEncoding: "ieee-p1363" }, b64(signature))).toBe(true);
  });
});

describe("sending it", () => {
  const send = vi.fn<typeof fetch>(), wait = vi.fn(async () => undefined);
  const answers = (...codes: (number | Error)[]) => { for (const code of codes) if (typeof code === "number") send.mockResolvedValueOnce(new Response(null, { status: code })); else send.mockRejectedValueOnce(code); };
  const go = (endpoint = PHONE.endpoint) => deliver({ ...PHONE, endpoint }, "Hi", KEYS, { site: SITE, keepS: 900, fetch: send, wait });
  beforeEach(() => { send.mockReset(); wait.mockClear(); vi.spyOn(console, "warn").mockImplementation(() => undefined); });
  afterEach(() => vi.restoreAllMocks());

  it("gives the service the locked message, how long to hold it, and who sends it", async () => {
    answers(201); expect(await go()).toBe("sent");
    const [address, asked] = send.mock.calls[0], headers = new Headers(asked!.headers);
    expect(address).toBe(PHONE.endpoint);
    expect(asked).toMatchObject({ method: "POST", redirect: "error" });
    expect(Object.fromEntries(headers)).toMatchObject({ "content-encoding": "aes128gcm", ttl: "900", urgency: "high", authorization: expect.stringMatching(/^vapid t=.+, k=.+$/) });
    expect(open(Buffer.from(asked!.body as Uint8Array))).toBe("Hi");
  });
  it.each([404, 410])("%i: the browser takes no more", async (code) => { answers(code); expect(await go()).toBe("gone"); expect(send).toHaveBeenCalledOnce(); });
  it.each([429, 503])("%i: asks a second time, and no third", async (code) => {
    answers(code, 201); expect(await go()).toBe("sent"); expect(wait).toHaveBeenCalledOnce();
    answers(code, code); expect(await go()).toBe("failed"); expect(send).toHaveBeenCalledTimes(4);
  });
  it.each([400, 403, 413])("%i: does not ask again", async (code) => { answers(code); expect(await go()).toBe("failed"); expect(send).toHaveBeenCalledOnce(); });
  it("without an answer it is not sent again, because the phone may have it", async () => { answers(new TypeError("cut off")); expect(await go()).toBe("failed"); expect(send).toHaveBeenCalledOnce(); });
  it("calls no address but those of the four services", async () => {
    for (const address of ["https://evil.test/x", "http://fcm.googleapis.com/x", "https://169.254.169.254/latest"]) expect(await go(address)).toBe("gone");
    expect(send).not.toHaveBeenCalled();
  });
  it("logs the service and the code, never the address or the words", async () => {
    answers(400); await go(); answers(new TypeError(`no way to ${PHONE.endpoint}`)); await go();
    const said = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(said).toContain("fcm.googleapis.com"); expect(said).not.toMatch(/send\/one|Hi/);
  });
});
