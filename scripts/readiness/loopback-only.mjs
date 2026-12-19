/** Preloaded by ui-explore.mjs: blocks and logs any non-loopback socket connection. */
import { appendFileSync } from "node:fs";
import net from "node:net";
const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "::", "0.0.0.0"]), connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function loopbackOnly(...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof first === "object" && first ? (first.path ? "localhost" : first.host ?? "localhost")
    : typeof first === "number" && typeof args[1] === "string" ? args[1] : "localhost";
  if (LOCAL.has(host)) return connect.apply(this, args);
  if (process.env.UI_EXPLORE_BLOCKED_LOG) appendFileSync(process.env.UI_EXPLORE_BLOCKED_LOG, `${host}\n`);
  const err = Object.assign(new Error(`ui-explore: ${host} is outside this machine`), { code: "ECONNREFUSED" });
  process.nextTick(() => this.destroy(err)); return this; };
