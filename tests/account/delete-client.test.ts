// @vitest-environment jsdom
/** What the delete screen learns about a membership before it asks for the last confirmation. */
import { beforeEach, expect, it } from "vitest";
import { readAccountDeletionEnabled, readRunningMembership } from "@/lib/account-delete-client";
import type { Membership } from "@/lib/billing/contracts";
import { bindAccount, markAccountReady, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";

let account: AccountHandle;
beforeEach(() => { unbindAccount(); account = bindAccount(TEST_USER); markAccountReady(account); });
const answering = (body: unknown, status = 200) => ({ fetchImpl: (async () => Response.json(body, { status })) as typeof fetch });
const offline = { fetchImpl: (async () => { throw new TypeError("offline"); }) as typeof fetch };

it.each<[unknown, number, { enabled: boolean; membership: boolean }]>([
  [{ enabled: true, membership: true }, 200, { enabled: true, membership: true }],
  [{ enabled: true }, 200, { enabled: true, membership: false }],
  [{ enabled: false, membership: true }, 200, { enabled: false, membership: false }],
  [null, 200, { enabled: false, membership: false }],
  [{ enabled: true, membership: true }, 500, { enabled: false, membership: false }],
])("the switch: %j with %d", async (body, status, expected) => {
  expect(await readAccountDeletionEnabled(account, answering(body, status))).toEqual(expected);
});

it.each<[Membership["status"], Membership["tier"], boolean | "unknown"]>([
  ["free", "free", false], ["expired", "individual", false],
  ["active", "individual", true], ["active", "household", true], ["grace", "individual", true], ["suspended", "individual", true],
  ["pending", "individual", true], ["pending", "free", "unknown"],
])("a %s membership of the tier %s: %s", async (status, tier, expected) => {
  expect(await readRunningMembership(account, answering({ status, tier }))).toBe(expected);
});

it("a membership that cannot be read is unknown, and one that is switched off is none", async () => {
  expect(await readRunningMembership(account, answering({ error: "not_available" }, 404))).toBe(false);
  for (const failing of [answering({ error: "access_unavailable" }, 503), answering({}, 429), answering({}), answering(null), offline]) {
    expect(await readRunningMembership(account, failing)).toBe("unknown");
  }
});
