# Reminders that a person asks for

Owner's decision, 2026-12-26: "Only reminders I ask for". The coach never writes first. A person says
"remind me to stretch every weekday at 8", and their phone reminds them, also when the app is closed.
There are no nudges, streaks or offers to come back. This is the part of F-114 that is built.

## What a person sees

- **In a chat.** "Remind me to take the chicken out at 5 pm." The coach sets it and shows it on a card, with Undo.
  "What reminders do I have?" gets the list, "make that 9" changes one, and "delete my stretch reminder"
  takes it away, each with Undo.
- **On the phone.** At that minute: *JADOS · Your reminder for 5:00 pm. Tap to read it.* A tap opens the reminder.
- **Settings › Reminders** (`/settings/reminders`). A switch for this phone, a second switch that shows
  the words on the lock screen, **Turn off there** for the other phones, and the list with **Delete**.

## Rules

1. **Only what they asked for.** One reminder comes from one request, in their own words. The coach
   sets none by itself, and it never adds an amount, a food or a reason that they did not say.
2. **No words on the lock screen**, unless they turn that on for that phone. What a person wants to
   remember can tell others about their health.
3. **Never twice, and never late without saying so.** A reminder is moved on before it is sent. One that
   is more than an hour late is not sent; Settings says that it did not come.
4. **Off is off.** The switch takes the phone's address away at once. So do sign-out on that phone,
   another person who signs in there, and deleting the account. A browser can give out a new address by
   itself; the app then gives it to the server the next time it opens, unless this phone was turned off,
   here or from another one.
5. **At most 20 waiting reminders** an account, of at most 140 characters each. One that is done stays
   in the list for a week.

## How it works

- `reminders` holds a time of day and one date or the days of the week, in the time zone where it was
  set. The database works out the next moment, so a change of the clock in spring or autumn is right.
  Somebody who travels keeps the zone where they set it; the list shows it when it is another one.
  When the database does not know a zone any more, that one reminder ends ("It did not come") and the
  others go out.
- `notification_devices` holds the address that the browser gives out after "Allow", with its two keys.
  Only the server reads it. When the service of the browser ends an address, the row is marked and stays
  90 days, so that this phone can come back with a new one. A phone that somebody turned off has no row.
- A job runs every minute (`/api/jobs/reminders`), takes what is due with `reminders_claim`, and sends it.
  A busy service is asked a second time. When no answer comes, the phone may have the message already,
  so it is not sent again, and the list says that no phone took it. The service of a phone that is off
  holds the message until an hour after its time.
- In a chat the model sends the action `set_reminder`. The server checks it with words only, no second
  model: they asked for one, they named a time, the time is still to come, and they said every word and
  number of it. The time of the reminder is no amount, and a "not" is never added or lost. The model may
  put it right once. After that nothing is set, and the reply says so.
- "What reminders do I have?" is answered from the table, without a model. When the talk is about
  reminders, the model gets the list with its ids. It changes one with `set_reminder` and the id, and
  takes some away with `delete_reminder`. The server lets that through only when the person asked for it,
  and only for reminders of this account. When their words or their time name one, no other one changes.
  A new time leaves the words and the days as they were. One day of a reminder that comes again cannot
  change or be left out, and it cannot pause: "cancel tomorrow's", "until January" and "for a week"
  change nothing, and the coach asks if they want it for all days, from now on.
- A reply that says "done" with nothing done does not go out. The model may put it right once, then our
  own line says how it is. The line about one that is deleted names it, unless it is for a medicine.
- "Remind me to take my medication at 8" is set, when the message has nothing but such a request. The
  person then reads only when it comes, never a word of the model. An amount, a symptom, a question or
  another person in the message, and the answer is to ask a doctor, as before.
- Nothing is set for harm to themselves, for purging, or for a change to a medicine. What the coach
  says about it stays in the reply. So do its words that send a person to help, whatever they asked for.
- On an iPhone, notifications of a website need iOS 16.4 and the app on the Home Screen. The app says
  so where the switch would be. The iPhone app has its own meal reminders (JA-008) and is not changed.

## Privacy review

| Question | Answer |
|---|---|
| Who gets something new? | The push service of the phone's browser: Apple, Google, Mozilla or Microsoft. |
| What do they see? | That this app sends a message to this phone, when, and about how big it is. |
| Can they read it? | No. It is encrypted for that one browser (RFC 8291), and only that browser has the key. |
| What is on the lock screen? | The name of the app and the time. The words only after a second switch. |
| What is stored? | The words, the time and the address of the phone, until the person deletes them, turns the phone off or deletes the account. A reminder that is done goes after a week. |
| Does a model get it? | The coach sees the waiting reminders when the person talks about them, as it sees their plan. |
| What does it cost? | Nothing for each message. The job runs once a minute on the servers that are there. |

## What the owner does once

1. Apply the migration `20270202090000_reminders.sql`.
2. Put one key in Vercel: `VAPID_PRIVATE_KEY`, 32 random bytes in base64 (`openssl rand -base64 32`). The
   public key follows from it. Until it is there, the app offers no reminders and the coach says so.
   Keep it: with another key, each phone has to turn reminders on again.

## In which order it is built

1. The tables and functions (this page and the migration).
2. Set, read and delete a reminder (`/api/reminders`).
3. The switch for a phone in Settings, and the service worker that shows the message.
4. The job that sends.
5. The coach: set, change and delete a reminder, and an honest answer when it cannot.
