import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OnboardingInviteCard, inviteDisposition } from "@/components/Onboarding/OnboardingInvite";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import {
  accountDisposition, dismissOnboardingInvite, onboardingInviteDismissedKey, shouldShowOnboardingInvite,
} from "@/lib/profile/onboarding-state";

const NOW = new Date("2026-10-20T18:20:00.000Z");
const EXISTING = "2026-09-19T18:19:59.999Z";
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; }, clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null, key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => { m.delete(k); }, setItem: (k, v) => { m.set(k, v); },
  };
}

describe("the existing-account onboarding invitation", () => {
  it("is offered as the one-line Today card for a grandfathered unfinished account", () => {
    expect(shouldShowOnboardingInvite("invite", null, NOW)).toBe(true);
    const markup = renderToStaticMarkup(createElement(OnboardingInviteCard, { onSetUp: () => {}, onDismiss: () => {} }));
    for (const s of ["Set up your profile so the coach can size your day — 2 minutes", "Set up", "Not now"]) {
      expect(markup).toContain(s);
    }
    expect(markup.match(/\bbtn-md\b/g)).toHaveLength(2);
    expect(accountDisposition({ first_opened_at: EXISTING, onboarded_at: null })).toBe("invite");
  });

  it("stays dismissed for 30 days once Not now is stored locally", () => {
    unbindAccount(); bindAccount("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    const storage = memoryStorage();
    const dismissedAt = dismissOnboardingInvite(NOW, storage);
    const key = onboardingInviteDismissedKey()!;
    expect([storage.getItem(key), key]).toEqual([
      NOW.toISOString(), "smc:u:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:onboarding-invite-dismissed-at",
    ]);
    expect([
      shouldShowOnboardingInvite("invite", dismissedAt, new Date("2026-11-19T18:19:59.999Z")),
      shouldShowOnboardingInvite("invite", dismissedAt, new Date("2026-11-19T18:20:00.000Z")),
    ]).toEqual([false, true]);
  });

  it("stays hidden after completion, never shows when forced, and resolves row-only disposition", () => {
    expect([
      shouldShowOnboardingInvite("none", null, NOW), shouldShowOnboardingInvite("force", null, NOW),
      inviteDisposition(undefined), inviteDisposition(null),
      inviteDisposition({ first_opened_at: EXISTING, onboarded_at: null }),
      inviteDisposition({ first_opened_at: EXISTING, onboarded_at: NOW.toISOString() }),
    ]).toEqual([false, false, null, "force", "invite", "none"]);
  });
});
