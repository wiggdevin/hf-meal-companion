import Link from "next/link";
import CardFrame from "@/components/ui/CardFrame";
import PageTitle from "@/components/ui/PageTitle";
import Tag from "@/components/ui/Tag";
import { PROCESSORS } from "@/components/settings/ProcessorsSection";
import { DELETED_ITEMS } from "@/components/settings/deleted-items";
import { APP_NAME } from "@/lib/brand";
import { Kit, Wordmark } from "@/components/jados/Kit";

const BODY = "m-0 text-body font-normal text-charcoal [text-wrap:pretty]";
const LIST = "m-0 flex list-disc flex-col gap-1.5 pl-5 text-body font-normal text-charcoal";
const CAPTION = "m-0 text-caption font-normal text-muted";

const HEALTH_ITEMS = [
  "Food rules, allergies and conditions you enter are stored with your account and used to plan your meals.",
  "When the coach recognises a medical question, it gives a fixed reply that points you to your doctor "
    + "and does not send that question to an AI model. The check can miss some questions, so a missed one "
    + "goes to the coach like any other message.",
  "A coach message that involves your health notes can go to Google Gemini on a paid plan, with request "
    + "log storage turned off in our project settings.",
  "Routine coach starts on this device. Turning on conversational AI shares your message and up to five recent AI exchanges with the selected AI provider. You can also share training, recovery, a personal list and one report. The last 24 exchanges are saved for this account on this browser until cleared. In main Coach, separate controls share your training, readings, medicine names, supplement records or selected findings. Replies can remain in your saved conversation after sharing is turned off. Saving a routine, a reading or a day change syncs it to your account.",
  "When your question needs them, the coach looks up your sleep, heart rate, heart rate variability, readiness, "
    + "steps, active calories, weight, water, workouts and saved routines for the days it needs, and sends them with your question to "
    + "the AI model that answers.",
  "What the coach remembers about you, health facts included, goes with your messages to the AI model that answers "
    + "as the coach. Delete a fact or switch the memory off in Settings and the coach stops using it. "
    + "A chat that already repeats it keeps it until you delete the chat.",
  "The weekly review sends only seven days of nutrition totals and an energy estimate, not your conditions or notes.",
  "TypeSafe (Jev) sorts and checks requests. It gets only the text a question needs, such as what you type "
    + "to the coach, meal names and the coach's replies, so that text can include health details you wrote or that the coach read back to you. "
    + "The app does not add your name, email, saved health conditions, gut notes or stored notes.",
  "Requests through OpenRouter ask to go only to model providers that do not train on them and keep no copy "
    + "(OpenRouter's \u201cdeny data collection\u201d and \u201czero data retention\u201d settings).",
];

/** What `delete_account` and the billing and Community tables leave behind. Name no time limit: the daily export is never removed. */
const KEPT_ITEMS = [
  "If you ever paid: your plan, the dates and amounts, the payment provider's reference numbers and the partner whose link brought you, "
    + "for our bookkeeping. They hold no name, email address or card number. Stripe also keeps its own record of you and your payments.",
  "Reports other people sent about your Community profile or what you shared there, what was decided, and the results of safety checks. What you shared is deleted.",
  "What somebody else already copied from you, such as a workout or a recipe they saved.",
  "Foods you put on somebody else\u2019s shopping list. They belong to that list.",
  "If an email to you could not be delivered or was marked as spam: a scrambled form of your address, so we do not write to it again.",
  "Copies on another phone or browser where you signed in. We can only clear the one you use to delete your account.",
  "If you connected Oura or signed in with Google: the permission you gave there. We delete our side of it and do not cancel it there.",
  "Lines in the log of our server that name your account by a random number.",
  "Backup copies of the database and of your photos and voice notes. We do not edit them, so your data can stay in them after you delete your account.",
];

const Section = ({ title, id, children }: { title: string; id?: string; children: React.ReactNode }) => (
  <CardFrame as="section" id={id} className="scroll-mt-[calc(var(--safe-top)+16px)]" size="md" title={title} titleAs="h2"><div className="flex flex-col gap-3">{children}</div></CardFrame>
);

export default function PrivacyNotice({ deletionEnabled }: { deletionEnabled: boolean }) {
  const deleteCopy = deletionEnabled
    ? "In Settings, under Account, Delete account removes your account and everything in it for good, "
      + "except what is listed below. A running membership ends at once. You can download your data first."
    : "Self-serve deletion is not switched on in this test version yet. "
      + "Send feedback from Settings asking us to delete your account.";
  return <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-10">
    <div className="privacy-brand px-1"><Kit><Wordmark /></Kit></div>
    <PageTitle eyebrow={APP_NAME} title="Privacy" />
    <div className="flex flex-col gap-2">
      <Tag tone="yellow" className="self-start">Test version</Tag>
      <p className={CAPTION}>
        {APP_NAME} is being tested with a small group. This page explains, in plain words, what the app
        does with your data today. It is not a legal agreement and it may change before a wider release.
      </p>
    </div>
    <Section title="What the app stores">
      <p className={BODY}>When you use {APP_NAME}, your account holds:</p>
      <ul className={LIST}><li>Your email address, used to sign you in</li>{DELETED_ITEMS.map((item) => <li key={item}>{item}</li>)}</ul>
      <p className={CAPTION}>
        Some of it, such as your meals, is also kept on your phone so the app works offline.
        When the app crashes it sends an error code, the screen and the app version, with no account details.
      </p>
      <p className={CAPTION}>
        The app also keeps technical records with your account: how long a step takes and on what kind of device, which
        suggestions you picked, and when an AI model was asked and what that cost.
        If you buy a membership, it keeps what you bought, your payments and which emails we sent you about it.
        If the link of a campaign or a partner brought you, it keeps which one.
        The person who pays for a household sees part of the email address of each member, and nothing they do in the app.
        If you share your shopping list, the people on it see your lists, the store you picked and part of your email address.
        If you shop from somebody else&rsquo;s list, they see what you add and tick there, the store you pick for it and part of your email address.
      </p>
      <p className={CAPTION}>
        Other members of Community can see your profile there and what you share. If somebody reports a post, a comment or
        a message, the people who check reports can read it and see who wrote it. They do not see who reported it.
      </p>
      <p className={CAPTION}>
        If you apply as a chef, the people who check chefs read your application once you sent it, and any change you
        save after that. Other people see your listing once it is approved.
        A chef does not see who asked for their contact or who reported a problem.
      </p>
      <p className={CAPTION}>
        If you join Community, other members see your profile and what you post. When someone reports one of them, the app keeps
        its text as it was at that moment, for the people who act on reports. It keeps that text until they find nothing wrong
        with it, or until you delete your account.
      </p>
    </Section>
    <Section title="Health information">
      <ul className={LIST}>{HEALTH_ITEMS.map((item) => <li key={item}>{item}</li>)}</ul>
    </Section>
    <Section title="Who handles your data">
      <p className={BODY}>These services process what you enter so the app can work:</p>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">{PROCESSORS.map((p) =>
        <li key={p.name} className="flex flex-col gap-1">
          <span className="text-body font-medium text-charcoal">{p.name}</span><span className={CAPTION}>{p.what}</span>
        </li>)}</ul>
      <p className={CAPTION}>
        If you turn on a calendar address in Settings, the company behind your calendar and anyone who has the address can read
        when your meals and planned workouts are. They see names only if you allow it.
      </p>
    </Section>
    <Section title="Download your data">
      <p className={BODY}>
        In Settings, under Account, Download your data saves what your account holds in one file. The file starts with a list of
        what it leaves out, such as photos. Your logged meals and your daily totals are also there as spreadsheets.</p>
    </Section>
    <Section title="Delete your account" id="delete"><p className={BODY}>{deleteCopy}</p>
      <p className={BODY}>This stays after an account is deleted:</p>
      <ul className={LIST}>{KEPT_ITEMS.map((item) => <li key={item}>{item}</li>)}</ul></Section>
    <Section title="Questions">
      <p className={BODY}>
        Use Send feedback in Settings, under Account. Your message is saved with your account so we can reply.</p>
    </Section>
    <Link href="/" className="tap inline-flex min-h-11 min-w-11 items-center justify-center self-center rounded-full
      px-4 text-caption font-medium text-link underline underline-offset-2">Back to {APP_NAME}</Link>
  </main>;
}
