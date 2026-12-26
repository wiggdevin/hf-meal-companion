/** Reminders on this phone or browser: whether it can show them, whether it does, and both switches (docs/specs/reminders.md). */
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { formatUserError, parseRetryAfterHeader } from "@/lib/errors/user-message";
import { readErrorBody } from "@/lib/health/feature-off";
import { addressHere, giveUpAddress, keepOwner, keptAddress } from "./this-phone";
import type { PhoneAnswer } from "./types";

/** in_app: the iPhone app. home_screen: Safari shows notifications only for an app on the Home Screen. old_app: the part of the app that shows them is an older version. */
export type Cannot = "in_app" | "home_screen" | "unsupported" | "denied" | "not_now" | "old_app" | "no_answer";
export class PhoneCannot extends Error {
  constructor(public readonly why: Cannot) { super(why); this.name = "PhoneCannot"; }
}
export class RequestRefused extends Error {
  constructor(message: string, public readonly status: number) { super(message); this.name = "RequestRefused"; }
}
const WAIT_MS = 10_000, ANSWER_MS = 3_000;

export async function remindersRequest<T>(h: AccountHandle, path: string, method = "GET", body?: object): Promise<T> {
  const res = await accountFetch(h, `/api/reminders${path}`, { method, cache: "no-store", ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  if (res.ok) return accountJson<T>(h, res);
  const { code, message } = await readErrorBody(res);
  throw new RequestRefused(formatUserError({ status: res.status, code, message, retryAfterSeconds: parseRetryAfterHeader(res.headers.get("retry-after")), subject: "your reminders", fallback: "That did not work. Try again." }), res.status);
}
/** The server calls only the services that it knows, so it takes no other address. */
const notTaken = (error: unknown) => error instanceof RequestRefused && error.status === 400;
/** An address that the server does not take is on no list there, so this browser counts as one without an address. */
async function askAbout(h: AccountHandle, method: "POST" | "DELETE", endpoint: string | null, more?: object): Promise<PhoneAnswer> {
  const ask = (at: string | null) => remindersRequest<PhoneAnswer>(h, "/devices", method, { endpoint: at, ...more });
  try { return await ask(endpoint); } catch (error) { if (endpoint === null || !notTaken(error)) throw error; return ask(null); }
}

const onHomeScreen = () => (navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia?.("(display-mode: standalone)").matches === true;
/** What is in the way before anybody taps, or null. */
export function phoneCannot(): Cannot | null {
  if (window.jadasNative?.isNativeIOS) return "in_app";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    return apple && !onHomeScreen() ? "home_screen" : "unsupported";
  }
  return Notification.permission === "denied" ? "denied" : null;
}

const base64url = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const bytesOf = (key: string) => Uint8Array.from(atob(key.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
/** An address works with one key only. A browser that does not say with which is taken at its word. */
const madeFor = ({ options }: PushSubscription, key: string) => !options?.applicationServerKey || base64url(options.applicationServerKey) === key;
/** An older worker would get the message and show nothing. */
const showsReminders = (worker: ServiceWorker | null) => new Promise<boolean>((resolve) => {
  if (!worker) return resolve(false);
  const { port1, port2 } = new MessageChannel(), over = setTimeout(() => { port1.close(); resolve(false); }, ANSWER_MS);
  port1.onmessage = () => { clearTimeout(over); port1.close(); resolve(true); };
  worker.postMessage({ type: "REMINDERS" }, [port2]);
});
const inTime = <T>(work: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
  const over = setTimeout(() => reject(new PhoneCannot("no_answer")), WAIT_MS);
  work.then(resolve, () => reject(new PhoneCannot("no_answer"))).finally(() => clearTimeout(over));
});

/** Its address, or the last one that it gave out: a browser that is blocked has none any more, and must not count as another phone. */
const hereOrLast = (h: AccountHandle, address: PushSubscription | null) => address?.endpoint ?? keptAddress(h.userId);
/** Whether the server sends to this browser, for this account. Looking changes nothing. */
export async function lookHere(h: AccountHandle, key: string): Promise<PhoneAnswer> {
  const address = await addressHere().catch(() => null), answer = await askAbout(h, "POST", hereOrLast(h, address));
  return address && madeFor(address, key) ? answer : { ...answer, here: false };
}
/** Call it from a tap: the browser asks the person only then. `words`: show their words on the lock screen; null leaves that as it was. */
export async function turnOnHere(h: AccountHandle, key: string, words: boolean | null = null): Promise<PhoneAnswer> {
  if ((await Notification.requestPermission()) !== "granted") throw new PhoneCannot(Notification.permission === "denied" ? "denied" : "not_now");
  const app = await inTime(navigator.serviceWorker.ready);
  if (!(await showsReminders(app.active))) throw new PhoneCannot("old_app");
  let address = await inTime(app.pushManager.getSubscription());
  if (address && !madeFor(address, key)) { await inTime(address.unsubscribe()); address = null; }
  address ??= await inTime(app.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesOf(key) }));
  const { endpoint } = address, { keys } = address.toJSON();
  keepOwner(h.userId, endpoint, false); // Before the request: its answer can be lost, and the next person here must not get these reminders.
  try {
    const answer = await remindersRequest<PhoneAnswer>(h, "/devices", "PUT", { endpoint, p256dh: keys?.p256dh, auth: keys?.auth, words });
    keepOwner(h.userId, endpoint, true);
    return answer;
  } catch (error) {
    if (!notTaken(error)) throw error;
    await giveUpAddress(); throw new PhoneCannot("unsupported");
  }
}
/** Off also without a connection: then the browser gives the address up, and the server finds out when it sends. */
export async function turnOffHere(h: AccountHandle): Promise<PhoneAnswer> {
  const address = await addressHere();
  const [said] = await Promise.allSettled([askAbout(h, "DELETE", address?.endpoint ?? null, { which: "this" })]);
  await giveUpAddress();
  if (said.status === "fulfilled") return said.value;
  if (await addressHere()) throw said.reason;
  return { here: false, words: false, others: 0 };
}
export async function turnOffOthers(h: AccountHandle): Promise<PhoneAnswer> {
  const address = await addressHere().catch(() => null), answer = await askAbout(h, "DELETE", hereOrLast(h, address), { which: "others" });
  return address ? answer : { ...answer, here: false };
}
