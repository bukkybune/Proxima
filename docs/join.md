# Contract: before someone new joins

It builds on [contract.md](contract.md), [nudges.md](nudges.md) and [widget.md](widget.md). Types: `src/types/join.ts`. If something here is wrong or missing, raise it with the architect.

Email codes, deleting an account, the invite link, and opening without internet. **JavaScript and one SQL file only:** no package, no change to `app.json`, `.gitignore` or the scripts in `package.json`. All of these change the Android fingerprint, which must stay `922f51f0a5391644248fd1c065a3be0160abbf97` (`npx expo-updates runtimeversion:resolve --platform android`).

**Not here:** links in emails, changing an email address or a name, backups, CAPTCHA, blocking, changes made offline that are sent later.

## 1. Codes by email

A code, typed in the app. Never a link: mail scanners open links and use them up. `EMAIL_CODE` takes 6 to 10 digits, so the length can follow Supabase. Take spaces out of what is typed or pasted.

**Never say whether an address has an account.** So "sent" is shown after every request that reached the server, also after `over_email_send_rate_limit`, which only comes for a real account. Only `network`, `email_invalid` and `over_request_rate_limit` are shown. Sign-up with a taken address already answers like a new one once confirmation is on. Only a new address is sent an email there, so when sending fails, or 30 emails went out this hour, Sign up goes on to the code page as well. The account was not made then, so "Send it again" signs up once more with what was typed.

**"Send it again"** waits 60 seconds after each send, for any address, counted in the app: "Send it again in 42 s".

### After signing up: `/check-email`
- "A code should be on its way to {email}. It can take a minute. Look in spam too." A field "Code", "Confirm", "Send it again", and the link "Wrong address?", which goes back to Sign up with everything still typed.
- Small: "Nothing came? This address may already have an account. Or too many emails went out: try again in an hour." And the link "Try signing in".
- **Nobody is let in before their own password is saved.** Supabase keeps the password of the first sign-up, so someone who signed up with this address earlier would know it. On `freshClient()`: `verifyOtp({ email, token, type: 'email' })`, `updateUser({ password })`, `signOut({ scope: 'global' })`. Then `signIn` on the app's client, and they go where `goal` says. Each try goes on from the step that failed.
- The password is the one from Sign up, or from the Sign in that led here. If there is none, or the server refuses it, the page asks for one after the code: "That code worked. Now pick a password."
- The answer to a good code can get lost. Then the code is used up, and the next try signs in with the password.
- Left between the code and the password: "Forgot password?" works.
- After closing the app: signing in gives `email_not_confirmed`, which opens this page. So does signing up again.
- Wrong address: that account stays unconfirmed and can do nothing.

### `/forgot-password`, from "Forgot password?" on Sign in
1. Email, "Send a code". `resetPasswordForEmail(email)`.
2. "If {email} has an account, a code is on its way." Fields "Code" and "New password (at least 8 characters)", "Save". "I have a code" on the first step goes there without sending, for someone whose app was closed meanwhile. Small: **"This signs you out on every other phone, a lost one too."**
3. On `freshClient()`: `verifyOtp` with type `recovery`, `updateUser({ password })`, `signOut({ scope: 'global' })`. Then `signIn` on the app's client, which opens Home.

The app's own client must not do step 3: it would be signed in before there is a new password. Once the code worked it is used up, so keep the fresh client while the page is open, and go on from the step that failed. `same_password` counts as saved. Leaving the page drops it.

`otp_expired` is `email_code_wrong`, whatever was wrong. Supabase's codes last an hour.

**Other phones:** `get_my_status` now refuses a sign-in that was ended, so an open app there signs itself out within 15 seconds, and the widget with its next run. Without internet a phone keeps what it has. Someone who takes the app apart could use the old token for up to an hour.

**Accounts from before** count as confirmed and keep working.

**Older versions of the app** have no field for a code. They fetch the update by themselves, but use it only at the next start. So the email says to close Proxima and open it twice, and signing in then opens the code page.

## 2. Delete my account

In Settings, under "Sign out" and "Unpair", with room in between: the quiet link "Delete my account" to `/delete-account`.

- "This deletes your name, pictures, moods, goals and notes, for good. {name} keeps what they made, and you are unpaired." Solo without the second sentence.
- "Your password", and "Delete my account". Then the alert "Delete everything?", with "Cancel" and "Delete".
- On `freshClient()`: `signInWithPassword` with the session's email. `invalid_credentials` is shown as `password_wrong`.
- Then `delete_account()` on that client, remove `data.remove` through the Storage API with the same client, and call again until the list is empty. Show "Deleting" meanwhile. If the same list comes twice, stop with `unexpected`.
- **Honest limit:** a picture that another phone is uploading at the very moment of the last call stays in storage. Nobody can open it, and only whoever runs the database can remove it. Waiting for uploads could block a deletion.
- At the end `leaveForGood()` from `useSession()`. It clears the phone, the widget and the token.

**Cut off halfway:** the first call already unpairs and deletes everything but the name, the sign-in and the files. Nobody can see those any more. The same button goes on, on any phone. Someone who never comes back leaves an empty account and files nobody can open. Say "deleted" only when the list is empty.

`delete_account()` returns `DeleteAccountResult`. Errors: `not_signed_in`, `password_needed`, `changed`.
- **The password is checked by the database too:** the token must say that it was typed in the last 10 minutes (`amr`). A phone left open is not enough.
- No service role key. The function runs as the owner of the database and deletes from `auth.users`. **Only the live project can prove that it may.** The SQL file stops if it has no right to, but try it with a test account.
- **Locks:** the row in `redeem_attempts`, then both profiles in the order of their ids, then the pair, as `redeem_invite` does. Tried with everything else at once on Postgres 16, 16 connections: 31,615 rounds, no deadlock. Someone who enters the code of an account that disappears in that instant gets `unexpected`, and the next try says the code doesn't work.
- It is the one place that deletes rows from `moods` and `pictures`: all at once, so no older one comes up.

## 3. Migration

`supabase/migrations/20270101000000_join.sql`, level 10. All before it **have been run live: never edit them.** The whole file, tested, is `/tmp/j1/proto.sql` on the build machine. 43 public functions. It stops by itself if nobody is signed in, because then it could not see sign-ins at all and would sign everybody out.

## 4. The invite link

`INVITE_PAGE` and the code: `https://bukkybune.github.io/proxima/#K7M4-2RXH`. What is after the # never leaves the browser. The page is in `site/` and is done: plain HTML, its own fonts, nothing from elsewhere, no tracking. GitHub can see that someone opened it, never the code.

- **The message:** "Pair with me on Proxima: {link}", a new line, "Or type this code in the app: K7M4-2RXH. It stops working in 23 hours." Older versions still read the code from the pasted message.
- **The page** shows the code, "Open Proxima" and "Get the app". Without the app, Chrome comes back to the page, which then says to get it first, until they look at it again.
- **`src/app/+native-intent.ts`:** for `enter-code?code=` keep the code if it fits the pattern, and give back `/` at a start and `''` otherwise, so nothing that is open closes. **Any other address opens the app and nothing in it.** Anyone can make a link, so it only ever fills in the field. Tapped notifications and the widget come without an address. Only in development does a bare path such as `/settings` open a screen, for the tests.
- **Kept on the phone** as `proxima.invite.v1`, at most 24 hours, so it survives closing the app for the email.
- **`OpenInvite`** is in the root layout already, like `OpenTapped`:

| Who is here | What happens |
| --- | --- |
| signed out, guest | `goal` is `enter-code`, and Sign up opens with "Create your account first. Your code is kept." Signing in instead works too |
| signed in, solo | "Enter a code" with the code filled in. **They tap "Pair".** |
| paired | the alert "You're already paired with {name}." |

- It opens **once** for each link, then the kept code is deleted. Android hands out the same link at every start from "Recents", so the codes of the last 20 opened links stay in `proxima.invite-opened.v1`, and a start with one of those is ignored. Tapping it while the app is open works again.
- It waits while the status `isOld`, because the last pair may have ended.
- Without a link the page never opens by itself. Signing out or deleting the account deletes it too, but not the sign-out a guest starts from.
- Expired, unknown and own code: the messages there are.

**"Get the app"** is one line, `APP_LINK` in `site/app-link.js`. While it is empty the page says to ask for the app. Publish with `git subtree push --prefix site origin gh-pages`.

## 5. Opening without internet

**What is kept,** one file for each of `SEEN_KINDS`: the status, the goals, the first page of Memories and of Notes, as the server gave them. Written a second after each new answer that is different.
- **Never kept:** `ready` in Notes, which has the words of envelopes that were not opened yet, and a list with more than the first page.
- **Where:** `pictures/{user id}/seen-{kind}`, so it goes wherever the pictures go: sign-out, another person, another pair. Android may empty this folder when it needs room. Then the app opens as today.
- **Encrypted** with the key that locks the session, which the app already has. Put `seal` and `open` of `secure-session.ts` to use, not a second key. Pictures and `widget.json` stay as they are, in the app's private folder. `allowBackup` is off.
- Read it with the checks for server answers. Anything odd counts as nothing.

**When it is shown:** only if the first answer fails with `network`, or takes 3 seconds. With internet nothing old flashes by.

**The session:** if it can't be renewed and there is a saved one, they count as signed in with that user id. Calls then fail with `network` by themselves. Only without anything kept there is the error page of today.

**What is different while it is old** (`isOld` beside the status):
- One line above the bottom bar of the four tabs, in handwriting: **"No internet. This is from 3:40 PM."**, or "from Tuesday". Only the scroll area gets shorter, nothing on Home moves. It goes with the first fresh answer, also after the internet was lost while the app was open.
- "You're both up" is hidden: it is about now. The countdown counts by today.
- **Nothing is sent because of an old status:** no place, time zone, phone token, guest things or "seen". The widget is not redrawn from it.
- Tapping what needs the internet gives the message of `network`, and nothing stays changed. What was typed stays.
- It asks again every 15 seconds while open, and when it comes to the front.
- A picture that is not on the phone is a heart without one.

**Honest limit:** if the other person unpaired or deleted something meanwhile, the last Home still shows it until the phone is online. The same is true of the widget.

## 6. The crash page

The content goes in a plain `ScrollView` with `flexGrow: 1`, centered when there is room.

## 7. Who does what, and tests

Two builders who never edit the same file. The new routes, `OpenInvite`, `freshClient` and `leaveForGood` are there already, empty or done.

| | Files |
| --- | --- |
| **Door** | `supabase/`, the line `NEEDED_DATABASE_LEVEL = 10` **in the commit of the migration**; `sign-in`, `sign-up`, `check-email`, `forgot-password`, `delete-account`, `enter-code`, `pair`, `settings`, `+native-intent`; `resend-email`, `crash-page`; `src/lib/` `auth`, `errors`, `invite-code`, `supabase` and a new one for deleting; `src/state/invite-link`; `src/integration/`; the tests of all these, and `navigation.test` |
| **Offline** | `_layout`, `(tabs)/`; everything else in `src/state/` and `src/lib/`; the other components |
| **Architect** | `src/types/`, `src/data/`, `src/test/`, `docs/`, `site/`, `jest/`, configs |

**Door, database:** the password typed 9 and 11 minutes ago, by code only, no `amr`, nonsense in it; every table of theirs empty and every row of the other person unchanged; more than 100 files; cut off after the first call, then tried again and from another phone; files readable and removable by their owner only; two calls at once; a lost last answer; an ended sign-in, one without `session_id`; the file on an empty database, one in use, one where nobody is signed in.
**Door, app:** no answer tells if an address has an account; 6, 8 and 10 digits, pasted with spaces; each step of a new password failing and going on; the minute, also after coming back; deleting cut off at each step; no "please sign in again" after it; links when signed out, solo, paired, at a start, while writing a note, twice, with nonsense; the app closed between link, email and sign-in; the largest text on a small phone.
**Offline:** a start without internet with a good and with an expired session; slow; nothing kept; a broken, old or foreign file; unreadable without the key; nothing of an envelope's words in any file; everything gone after sign-out, unpair, another person; nothing sent from an old status; coming back online, unpaired meanwhile, signed out meanwhile; the line on each tab.

**What only the live project and a phone can show:** Gmail's emails arriving, deleting for real, the link from WhatsApp, Samsung's browser.

## 8. Order, and setup for Bukky

Names in the menus can be slightly different. Do not change the order: confirmation goes on last.

1. **Supabase**, SQL Editor: run `20270101000000_join.sql`. It should end with "Database level 10".
2. Send out the update (`docs/nudges.md`, section 10). Close and open Proxima twice on your phone.
3. **Make a new Gmail address** only for Proxima. Turn on 2-Step Verification (myaccount.google.com, Security), with your phone number, not only a key.
4. Open **myaccount.google.com/apppasswords** and make one called "Supabase". It has 16 letters. It goes only into Supabase. Don't send it to us.
5. **Supabase**, Authentication, Emails, SMTP Settings: turn on custom SMTP.
   - Sender email: the new address. Sender name: Proxima
   - Host: `smtp.gmail.com`. Port: `465`. If that fails, `587`
   - Username: the new address. Password: the 16 letters without spaces
6. Authentication, Emails, Templates. Replace all of the text in these two and save.

   **Confirm sign up.** Subject: `Your Proxima code`
   ```html
   <h2>Welcome to Proxima</h2>
   <p>Type this code in the app:</p>
   <p style="font-size:28px;letter-spacing:4px"><strong>{{ .Token }}</strong></p>
   <p>It works for one hour. If there is no place for it in the app, close Proxima and open it twice, then sign in.</p>
   <p>Not you? Then do nothing.</p>
   ```
   **Reset password.** Subject: `A new password for Proxima`
   ```html
   <h2>A new password</h2>
   <p>Type this code in the app:</p>
   <p style="font-size:28px;letter-spacing:4px"><strong>{{ .Token }}</strong></p>
   <p>It works for one hour. Not you? Then do nothing, your password stays as it is.</p>
   ```
7. Authentication, Sign In / Providers, Email: set the code length to 8 and the time it lasts to 3600 seconds. **Leave "Confirm email" off for now.**
8. Try "Forgot password?" in the app with your own address. Only if the email comes and works, go on. Look in spam too.
9. In the same place, turn on **"Confirm email"**. Create a test account with another address of yours, enter the code, then delete it in Settings. In Supabase, Authentication, Users, it should be gone.
10. **GitHub**, this repo, Settings, Pages: "Deploy from a branch", branch `gh-pages`, folder `/ (root)`, Save.
11. Make one new build: `npx eas-cli@latest build --platform android --profile phone`. You keep the app you have. It is so that your friend's first start already has all this. On expo.dev, your project, Builds, open the newest one and copy its install link. Send it to us for the page.
12. **Only once we tell you that the install link is on the page:** in Proxima, Invite, Create a code, Share. Before that, the page can only tell your friend to ask you for the app.

**Good to know**
- Changing that Gmail account's password cancels the 16 letters. Then make new ones and put them in Supabase.
- Everyone's addresses and codes are in its Sent folder, so let nobody else in.
- Supabase sends at most 30 emails an hour this way, and Gmail has a daily limit. Plenty for now.
- Anyone who has the page can get the app. We found nothing about how long Expo keeps a build, so if "Get the app" stops working, make a new one and send us the link.
