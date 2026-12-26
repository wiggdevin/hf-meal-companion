"use client";
import { useSyncExternalStore } from "react";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import EmptyState from "@/components/ui/EmptyState";
import Notice from "@/components/ui/Notice";
import { ASSISTANT_NAME } from "@/lib/brand";
import { accountHandle } from "@/lib/device/account";
import { remindersRequest } from "@/lib/reminders/request";
import { whenOf, type Reminder, type ReminderResult, type RemindersAnswer, type ReminderSetStatus } from "@/lib/reminders/types";
import { localIsoDate } from "@/components/dock/chat-scope";
import ReminderPhone from "./ReminderPhone";
import { CAPTION, CARD_TITLE, ROW_TITLE } from "./settings-styles";
import { useReminders } from "./use-reminders";

/** The notification opens the page with the id of its reminder behind the `#`, which no server sees. A page that is open already gets only the new `#`. */
const onHash = (tell: () => void) => { window.addEventListener("hashchange", tell); return () => window.removeEventListener("hashchange", tell); };
const CAME: Record<ReminderResult, string> = {
  sent: "Sent.", no_phone: "It did not come, because reminders were off on every phone.",
  failed: "It did not come, because no phone took it.", missed: "It did not come, because it was more than an hour late.",
};
/** What became of the last one: "The last one did not come, …" where more follow. */
const resultOf = ({ lastResult, nextAt }: Reminder): string | null =>
  !lastResult ? (nextAt ? null : "It is not known if it came.") : nextAt && lastResult === "sent" ? null : nextAt ? CAME[lastResult].replace("It", "The last one") : CAME[lastResult];
const said = (error: unknown) => (error instanceof Error ? error.message : "That did not work. Try again.");

export default function RemindersView() {
  const { answer, failed, load, take } = useReminders(), feedback = useActionFeedback();
  const tapped = useSyncExternalStore(onHash, () => window.location.hash.slice(1), () => "");
  if (!answer) return failed
    ? <Notice tone="error" title="Couldn’t load your reminders." action={{ label: "Try again", onClick: () => void load() }} />
    : <p role="status" className={`m-0 px-1 ${CAPTION}`}>Loading your reminders…</p>;
  const here = { today: localIsoDate(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  const { key, reminders } = answer, opened = tapped ? reminders.find((one) => one.id === tapped) : undefined;
  const restore = (r: Reminder) => void feedback.run(async () => {
    const next = await remindersRequest<RemindersAnswer & { status: ReminderSetStatus }>(accountHandle(), "", "POST", { id: r.id, text: r.text, time: r.time, date: r.date, days: r.days, zone: r.zone });
    take(next);
    if (next.status !== "set") throw new Error(next.status === "past" ? "Its time is over, so it cannot come back." : "20 reminders are waiting. Delete one first.");
  }, { kind: "commit", confirm: "notice", successMessage: "The reminder is back.", failureMessage: said });
  const remove = (r: Reminder) => void feedback.run(async () => {
    take(await remindersRequest<RemindersAnswer>(accountHandle(), `?id=${r.id}`, "DELETE"));
  }, { kind: "commit", key: r.id, confirm: "notice", successMessage: "Reminder deleted.", failureMessage: said, ...(r.nextAt && key && { undo: { action: () => restore(r) } }) });
  return <>
    <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
    {opened && <CardFrame tone="ink" size="lg" title={opened.text} titleAs="h2">
      <p className={`m-0 ${CAPTION}`}>{whenOf(opened, here)}</p></CardFrame>}
    {tapped && !opened && <Notice tone="info" title="This reminder is not here any more." />}
    {key ? <ReminderPhone serverKey={key} /> : <Notice tone="attention" title="Reminders cannot be sent yet." />}
    {reminders.length === 0 ? <EmptyState title="No reminders yet"
      body={`Ask for one in a chat with ${ASSISTANT_NAME}: “Remind me to stretch every weekday at 8.” Nothing comes that you did not ask for.`} />
      : <CardFrame as="section" aria-label="Your reminders">
        <h2 className={`m-0 ${CARD_TITLE}`}>Your reminders</h2>
        <ul className="m-0 flex list-none flex-col divide-y divide-hairline p-0">{reminders.map((one) => <li key={one.id} className="flex items-center gap-3 py-2">
          <div className="flex min-w-0 flex-1 flex-col break-words"><span className={ROW_TITLE}>{one.text}</span>
            <span className={CAPTION}>{[whenOf(one, here), resultOf(one)].filter(Boolean).join(". ")}</span></div>
          <Button variant="ghost" size="sm" {...feedback.controlPropsFor(one.id)} aria-label={`Delete ${one.text}`} onClick={() => remove(one)}>Delete</Button>
        </li>)}</ul>
      </CardFrame>}
  </>;
}
