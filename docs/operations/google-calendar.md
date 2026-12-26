# Turn on the Google Calendar connection

The app asks Google for one permission, `calendar.freebusy`: when a person is busy, and never what, where or
with whom. Code: `lib/server/google-calendar.ts`, `app/api/calendar`. Until every step here is done, the app
offers no calendar and nothing else changes. This is an owner step. A cloud thread never does it.

Best is a Google Cloud project of its own for the calendar. When a person disconnects, Google ends **every**
permission that they gave to that project, not only this one. If the project of "Sign in with Google" is used,
never set it back to **Testing**: then only listed test users can sign in.

1. Apply migration `20270131090000_calendar_connections.sql` (backup first).
2. In that Google Cloud project, turn on the **Google Calendar API**.
3. Under **Google Auth Platform → Data Access**, add the scope `https://www.googleapis.com/auth/calendar.freebusy`.
   The page shows if Google wants to review the app for it. Until a review is done, Google shows a warning
   page to new people and limits how many can connect.
4. Under **Clients**, make a client of the type **Web application** with this redirect address, exactly:
   `https://<the app>/api/calendar/callback`. `<the app>` is the address where people are signed in. On another
   address the browser has no session, and the connection ends with "signed_out".
5. In Vercel (Production), set `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET` and
   `GOOGLE_CALENDAR_REDIRECT_URI` (the address of step 4). `HEALTH_TOKEN_KEY` must be there too; it seals the
   tokens. Redeploy.
6. Check with one account under **Settings → Health connections → Google Calendar**: connect, see that it says connected, disconnect. Then look at
   <https://myaccount.google.com/connections>: the app must be gone from the list.

While the publishing status of the Google project is **Testing**, only the listed test users can connect, and
each connection ends after 7 days. Set it to **In production** before other people use it.

To turn it off, remove `GOOGLE_CALENDAR_CLIENT_ID` and redeploy. The rows stay, and nothing reads them. A
person can still disconnect (`DELETE /api/calendar` works without the variables).

`HEALTH_TOKEN_KEY` also seals these tokens: `docs/operations/reseal-health-tokens.md` re-seals them too.
