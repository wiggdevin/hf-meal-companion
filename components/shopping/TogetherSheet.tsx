"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Sheet from "@/components/Sheet";
import { copyOrShare } from "@/components/shopping/share";
import { errMsg } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { AccountChanged, type AccountHandle } from "@/lib/device/account";
import { GUESTS_MAX, listLink, type ListPeople } from "@/lib/shopping/list-people";
import { changeListPeople, readListPeople, type PeopleChange } from "@/lib/shopping/people-client";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
const nameOf = (name: string | null) => name ?? "Somebody without an address";
const RULES = "Food warnings follow the food rules of the person who looks. Tell each other about allergies.";
const FAILED = "That did not work. Check your connection and try again.";
type Told = Awaited<ReturnType<typeof copyOrShare>>;
type Question = { title: string; text: string; label: string; change: PeopleChange };

/** One list for the people who shop together: sends the link to it, says who is on it, and joins or leaves one. A question takes the
 * place of the sheet, so no sheet opens on this one. */
export default function TogetherSheet({ account, code: linked, month = false, onLists, onInvited, onClose }: {
  account: AccountHandle;
  /** From the link that the person opened. It works once. */ code: string | null; /** The open list is a plan for a month, which is not shared. */ month?: boolean;
  /** They joined or left, so their lists are other ones now. */ onLists: () => void;
  /** Whether a link is out, so that somebody can come on the list any moment. */ onInvited: (open: boolean) => void; onClose: () => void;
}) {
  const [people, setPeople] = useState<ListPeople | "failed" | null>(null), [reads, setReads] = useState(0);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), [asked, ask] = useState<Question | null>(null);
  /** The link that was made just now. Only this phone knows it, and only while the sheet is open. */
  const [link, setLink] = useState<string | null>(null), [said, setSaid] = useState<Told>(null);
  const [used, setUsed] = useState(false), code = used ? null : linked;
  const body = useRef<HTMLDivElement>(null), refocus = useRef(false);
  useEffect(() => {
    let live = true;
    readListPeople(account).then((next) => { if (live) setPeople(next); }, () => { if (live) setPeople("failed"); });
    return () => { live = false; };
  }, [account, reads]);
  useEffect(() => { if (people && people !== "failed") onInvited(people.role !== "guest" && people.link !== null); }, [people, onInvited]);
  // The pressed button can be gone after a change.
  useEffect(() => { if (refocus.current && !busy && !asked) { refocus.current = false; if (document.activeElement === document.body) body.current?.focus({ preventScroll: true }); } });

  async function change(next: PeopleChange): Promise<string | null> {
    if (busy) return null;
    setBusy(true); setProblem(null); setSaid(null); refocus.current = true;
    try {
      const answer = await changeListPeople(account, next), made = answer.code ? listLink(window.location.origin, answer.code) : null;
      // Taking somebody off ends the open link too.
      setPeople(answer.people); setLink(made);
      if (next.action === "join") setUsed(true);
      if (next.action === "join" || next.action === "leave") onLists();
      return made;
    } catch (cause) {
      // The answer can get lost after the server took them in, and the link works only once.
      const now = next.action === "join" && !(cause instanceof AccountChanged) ? await readListPeople(account).catch(() => null) : null;
      if (now?.role === "guest") { setPeople(now); setUsed(true); onLists(); } else if (!(cause instanceof AccountChanged)) setProblem(errMsg(cause, FAILED));
      return null;
    } finally { setBusy(false); ask(null); }
  }
  /** The phone can refuse to share that long after the tap. The link stays on screen, and the button sends the same one. */
  async function send() {
    const url = link ?? await change({ action: "link" });
    if (!url) return;
    const told = await copyOrShare("Shop from my list", `Shop from my list with me: ${url}`, "The link");
    setSaid(told);
  }

  if (asked) return <ConfirmSheet title={asked.title} confirmLabel={asked.label} destructive busy={busy} onCancel={() => ask(null)} onConfirm={() => void change(asked.change)}>{asked.text}</ConfirmSheet>;
  const joining = code !== null && people !== null && people !== "failed" && people.role === "alone";
  const text = (words: ReactNode) => <p className="m-0 text-body text-graphite">{words}</p>, small = (words: string) => <p className="m-0 text-caption text-muted">{words}</p>;
  const until = people && people !== "failed" && people.role !== "guest" ? people.link : null;
  const invite = <>
    {month && small("Your plan for the month stays yours alone. They see the lists that start from now on.")}
    {link && <Field id="shop-together-link" label="Your link" readOnly value={link} onFocus={(e) => e.target.select()} />}
    {until && small(link ? `It works once, for one person, until ${day(until)}. Send it only to somebody you know.` : `A link that you sent works until ${day(until)}. A new one ends it.`)}
    {said && <Notice tone={said.tone === "error" ? "error" : "success"} title={said.message} />}
    <Button variant="primary" block disabled={busy} status={busy ? "pending" : "idle"} onClick={() => void send()}>{link ? "Send the link" : until ? "Send a new link" : "Send a link"}</Button>
    {until && <Button variant="tertiary" block disabled={busy} onClick={() => void change({ action: "end" })}>Stop the link</Button>}</>;
  return <Sheet title="Shop together" subtitle="One list for the people you shop with." onClose={onClose}>
    <div ref={body} role="group" aria-label="Shop together" tabIndex={-1} className="flex flex-col gap-4 outline-none">
      {problem && <Notice tone="error" title={problem} />}
      {people === null && <p role="status" className="m-0 text-caption text-muted">Looking who shops with you…</p>}
      {people === "failed" && <Notice tone="error" title="This did not load." action={{ label: "Try again", onClick: () => { refocus.current = true; setPeople(null); setReads((n) => n + 1); } }} />}
      {joining && <>
        {text("Somebody sent you a link to their shopping list. You both see it, tick it and change it.")}
        {small("They see the foods you add and tick, the store you pick for them, and a short form of your email address. They see nothing else of you.")}{small(RULES)}
        <Button variant="primary" block disabled={busy} status={busy ? "pending" : "idle"} onClick={() => void change({ action: "join", code })}>Join the list</Button></>}
      {people && people !== "failed" && !joining && <>
        {code !== null && people.role === "owner" && <Notice tone="attention" title="Others shop from your list, so you cannot join another one. Take them off first, then open the link again." />}
        {people.role === "alone" && <>
          {text("Send a link to the person you shop with. You both see your list, tick it and change it.")}
          {small("They see the foods, the amounts, the store and a short form of your email address. They do not see your meals, your kitchen or your food rules.")}{small(RULES)}{invite}</>}
        {people.role === "owner" && <>
          <ul aria-label="On your list" className="m-0 flex list-none flex-col gap-1 p-0">{people.people.map((p) => <li key={p.id} className="flex min-h-11 items-center justify-between gap-3">
            <span className="flex min-w-0 flex-col"><span className="break-words text-body text-charcoal">{nameOf(p.name)}</span><span className="text-tiny text-muted">Since {day(p.joinedAt)}</span></span>
            <Button size="sm" className="shrink-0" disabled={busy} aria-label={`Take off ${nameOf(p.name)}`} onClick={() => ask({ title: "Take this person off your list?", label: "Take off",
              text: "They do not see your lists any more, and an open link ends. What they added stays.", change: { action: "remove", personId: p.id } })}>Take off</Button></li>)}</ul>
          {small(RULES)}{people.people.length < GUESTS_MAX && invite}</>}
        {people.role === "guest" && <>
          {text(<>You shop from the list of <span className="inline-block max-w-full break-words">{people.host ?? "somebody else"}</span>. You both see it, tick it and change it.</>)}
          {small("New lists that you start are for both of you. What you tick goes into their kitchen in the app.")}{small(RULES)}{code !== null && small("To join another list, leave this one first. Then open the link again.")}
          <Button block disabled={busy} onClick={() => ask({ title: "Leave this list?", label: "Leave",
            text: "You go back to your own lists. What you added stays on theirs.", change: { action: "leave" } })}>Leave this list</Button></>}
      </>}
    </div>
  </Sheet>;
}
