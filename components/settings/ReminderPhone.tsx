"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Notice from "@/components/ui/Notice";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import { APP_NAME } from "@/lib/brand";
import { AccountChanged, accountHandle, AccountNotBound, onAccountGone } from "@/lib/device/account";
import type { Cannot } from "@/lib/reminders/phone";
import type { PhoneAnswer } from "@/lib/reminders/types";
import { CAPTION, CARD_TITLE, ROW_TITLE } from "./settings-styles";

const WHY: Record<Cannot, string> = {
  in_app: `This iPhone app cannot show these reminders yet. Open ${APP_NAME} in Safari, add it to your Home Screen, and turn them on there.`,
  home_screen: `On an iPhone or iPad this works in the app on your Home Screen. Tap Share in your browser, then Add to Home Screen, and open ${APP_NAME} from there.`,
  unsupported: "This browser cannot show reminders. On an iPhone it needs iOS 16.4 or later.",
  denied: `Notifications are blocked for ${APP_NAME}. Allow them in the settings of your phone or browser, then come back here.`,
  not_now: "Nothing was turned on, because your browser did not get your permission.",
  old_app: "The app has a new version. Close it, open it again, and turn reminders on.",
  no_answer: "The notification service of this browser did not answer. Try again.",
};
/** The chat uses this file too, so it is loaded on its own. The switches come after it, so that a tap asks the browser at once. */
let phoneFile: typeof import("@/lib/reminders/phone") | null = null;
const loaded = async () => (phoneFile ??= await import("@/lib/reminders/phone").catch(() => { throw new Error("Could not check this phone. Try again."); }));
const file = () => { if (!phoneFile) throw new Error("Could not check this phone. Try again."); return phoneFile; };
const said = (error: unknown): string => (phoneFile && error instanceof phoneFile.PhoneCannot ? WHY[error.why] : error instanceof Error ? error.message : "That did not work. Try again.");

function Switch({ id, label, detail, on, disabled, status, onTap }: {
  id: string; label: string; detail: string; on: boolean; disabled?: boolean; status: ReturnType<typeof useButtonStatus>["status"]; onTap: () => void;
}) {
  return <div className="flex items-center justify-between gap-3">
    <div className="flex min-w-0 flex-col"><span id={id} className={ROW_TITLE}>{label}</span><span id={`${id}-detail`} className={CAPTION}>{detail}</span></div>
    <Button variant="secondary" size="sm" className="shrink-0" role="switch" aria-checked={on} aria-labelledby={id} aria-describedby={`${id}-detail`}
      disabled={disabled} status={status} confirmLabel={on ? "On" : "Off"} errorLabel="Try again" onClick={onTap}>{on ? "On" : "Off"}</Button>
  </div>;
}

/** Both switches of this phone. The browser asks for its permission only after the tap. */
export default function ReminderPhone({ serverKey }: { serverKey: string }) {
  const [phone, setPhone] = useState<PhoneAnswer | null>(null), [cannot, setCannot] = useState<Cannot | null>(null), [problem, setProblem] = useState<string | null>(null), asked = useRef(0);
  const power = useButtonStatus(), words = useButtonStatus(), others = useButtonStatus();
  const look = useCallback(async () => {
    const run = ++asked.current;
    try {
      const h = accountHandle(), { lookHere, phoneCannot } = await loaded(), next = await lookHere(h, serverKey);
      if (run === asked.current) { setCannot(phoneCannot()); setPhone(next); setProblem(null); }
    } catch (error) {
      if (run === asked.current && !(error instanceof AccountChanged) && !(error instanceof AccountNotBound)) { setCannot(phoneFile?.phoneCannot() ?? null); setProblem(said(error)); }
    }
  }, [serverKey]);
  useEffect(() => {
    // They can allow notifications in the settings of the phone and come back.
    const back = () => { if (document.visibilityState === "visible") void look(); };
    const off = onAccountGone(() => { asked.current += 1; setPhone(null); });
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void look(); document.addEventListener("visibilitychange", back);
    return () => { asked.current += 1; off(); document.removeEventListener("visibilitychange", back); };
  }, [look]);
  const change = async (control: ReturnType<typeof useButtonStatus>, op: () => Promise<PhoneAnswer>) => {
    setProblem(null);
    const res = await control.run(op);
    asked.current += 1; // The question of the browser hides the page for a moment, and a look that began then is older than this.
    if (!res.ok && res.error instanceof AccountChanged) return;
    setCannot(file().phoneCannot()); // Also after a change that worked: the other phones can be turned off from one that is blocked.
    if (res.ok) setPhone(res.value); else setProblem(said(res.error));
  };
  const on = phone?.here ?? false, showsWords = phone?.words ?? false, more = phone?.others ?? 0;
  return <CardFrame as="section" aria-label="On this phone"><AutoHeight><div className="flex flex-col gap-4">
    <h2 className={`m-0 ${CARD_TITLE}`}>On this phone</h2>
    {phone === null && !problem ? <p role="status" className={`m-0 ${CAPTION}`}>Checking this phone…</p>
      : cannot ? <p className={`m-0 ${CAPTION}`}>{WHY[cannot]}</p>
      : phone && <>
        <Switch id="reminders-here" label="Show my reminders" on={on} status={power.status} disabled={words.status === "pending"}
          detail={on ? "At their time, also when the app is closed." : "Off. They stay in this list."}
          onTap={() => void change(power, () => (on ? file().turnOffHere(accountHandle()) : file().turnOnHere(accountHandle(), serverKey)))} />
        {on && <Switch id="reminders-words" label="Show the words on the lock screen" on={showsWords} status={words.status} disabled={power.status === "pending"}
          detail={showsWords ? "Anyone who sees your phone can read them." : "The lock screen says only that there is a reminder."}
          onTap={() => void change(words, () => file().turnOnHere(accountHandle(), serverKey, !showsWords))} />}
      </>}
    {more > 0 && <div className="flex items-center justify-between gap-3">
      <span className={CAPTION}>{`Also on for ${more} other ${more === 1 ? "phone or browser" : "phones or browsers"}.`}</span>
      <Button variant="ghost" size="sm" className="shrink-0" status={others.status} errorLabel="Try again" onClick={() => void change(others, () => file().turnOffOthers(accountHandle()))}>Turn off there</Button></div>}
    {problem && <Notice tone="error" title={problem} {...(phone === null && { action: { label: "Try again", onClick: () => { setProblem(null); void look(); } } })} />}
  </div></AutoHeight></CardFrame>;
}
