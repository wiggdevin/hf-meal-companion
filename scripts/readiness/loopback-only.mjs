/**
 * Preloaded into the app server by ui-explore.mjs: every connection that is not to this machine is
 * refused and written down, so a random click can never reach a store, a map, a model or a mail host.
 */
import { appendFileSync } from "node:fs";
import net from "node:net";

const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "::", "0.0.0.0"]);
const connect = net.Socket.prototype.connect;

net.Socket.prototype.connect = function loopbackOnly(...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof first === "object" && first !== null ? (first.path ? "localhost" : first.host ?? "localhost")
    : typeof first === "number" && typeof args[1] === "string" ? args[1] : "localhost";
  if (LOCAL.has(host)) return connect.apply(this, args);
  if (process.env.UI_EXPLORE_BLOCKED_LOG) appendFileSync(process.env.UI_EXPLORE_BLOCKED_LOG, `${host}\n`);
  const error = Object.assign(new Error(`ui-explore: ${host} is outside this machine`), { code: "ECONNREFUSED" });
  process.nextTick(() => this.destroy(error));
  return this;
};
