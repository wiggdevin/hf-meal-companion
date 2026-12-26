/** A browser that can show notifications, for jsdom: the permission, the service worker, and the address that the browser gives out. */
import { vi } from "vitest";

export const KEY = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
const bytes = (key: string) => new Uint8Array(Buffer.from(key, "base64url")).buffer;
type Address = { endpoint: string; options: { applicationServerKey: ArrayBuffer | null }; toJSON: () => object; unsubscribe: () => Promise<boolean> };
export const phone = {
  permission: "default" as NotificationPermission, /** What the person taps when the browser asks. */ taps: "granted" as NotificationPermission,
  /** The worker is one that knows reminders. */ current: true, address: null as Address | null, made: 0,
  asked: vi.fn(), subscribe: vi.fn(), unsubscribed: vi.fn(),
};
export function giveAddress(endpoint: string, key: string | null = KEY): Address {
  phone.address = {
    endpoint, options: { applicationServerKey: key === null ? null : bytes(key) },
    toJSON: () => ({ endpoint, keys: { p256dh: `p-${endpoint}`, auth: `a-${endpoint}` } }),
    unsubscribe: async () => { phone.unsubscribed(endpoint); phone.address = null; return true; },
  };
  return phone.address;
}
export function installPhone(): void {
  Object.assign(phone, { permission: "default", taps: "granted", current: true, address: null, made: 0 });
  phone.asked.mockReset(); phone.unsubscribed.mockReset(); phone.subscribe.mockReset().mockImplementation(async () => giveAddress(`https://service.test/${++phone.made}`));
  const registration = {
    active: { postMessage: (_said: unknown, [port]: MessagePort[]) => { if (phone.current) port.postMessage("yes"); } },
    pushManager: { getSubscription: async () => phone.address, subscribe: (options: object) => phone.subscribe(options) },
  };
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { ready: Promise.resolve(registration), getRegistration: async () => registration } });
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", Object.defineProperty({ requestPermission: async () => { phone.asked(); if (phone.permission === "default") phone.permission = phone.taps; return phone.permission; } }, "permission", { get: () => phone.permission }));
}
export function removePhone(): void { Reflect.deleteProperty(navigator, "serviceWorker"); vi.unstubAllGlobals(); }
