import { describe, expect, it } from "vitest";
import { remindersOn, vapidKeys } from "@/lib/server/vapid";

// The key pair of the example in RFC 8291, appendix A.
const PRIVATE = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", PUBLIC = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
describe("the key for the push services", () => {
  it("is one secret, and the public half follows from it", () => {
    expect(vapidKeys({ VAPID_PRIVATE_KEY: PRIVATE })?.publicKey).toBe(PUBLIC);
    expect(vapidKeys({ VAPID_PRIVATE_KEY: ` ${Buffer.from(PRIVATE, "base64url").toString("base64")}\n` })?.publicKey, "as openssl writes it").toBe(PUBLIC);
  });
  it("is not there when it is missing, cut off, or no key", () => {
    const wrong = [undefined, "", "your-key", PRIVATE.slice(0, 40), `${PRIVATE.slice(0, -1)}wAAA`, Buffer.alloc(32).toString("base64"), Buffer.alloc(32, 0xff).toString("base64")];
    for (const key of wrong) expect(remindersOn({ VAPID_PRIVATE_KEY: key }), String(key)).toBe(false);
  });
});
