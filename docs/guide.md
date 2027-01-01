# Looking after Proxima

For Bukky. Proxima runs by itself: on your phones, Supabase and Expo. It doesn't need Claude to keep working.

## Now and then

- **An email from Supabase about pausing?** The free plan pauses a project that is hardly used for a week. Using the app normally should prevent it. If it is paused, open supabase.com, your project, and press the button to restore or resume it. Do it soon, and always within 90 days. Everything comes back.
- **There are no backups.** Never delete the Supabase project or a table, and don't run SQL you don't understand.
- **Keep the accounts:** Supabase, Expo, Firebase, GitHub and the Gmail address that sends the codes. Expo holds the key that signs the app. Without it, a new build can't replace the one on your phones.

## Get a new phone ready

1. On expo.dev, your project, Builds, open the newest one and install it from there.
2. Sign in. Everything is on the server, so it all comes back.

Also download the newest build's `.apk` file once and keep it in your own Google Drive. Then you still have it if Expo's link stops working.

## Let your friend in

Follow `docs/join.md`, section 8, in order. To put the install link on the invite page yourself:

1. Open `site/app-link.js` and put the link between the quotes: `const APP_LINK = 'https://...';`
2. In Terminal:
   ```
   cd ~/Proxima
   git add site/app-link.js
   git commit -m "Link the newest build"
   git push
   git subtree push --prefix site origin gh-pages
   ```
3. GitHub, this repo, Settings, Pages: "Deploy from a branch", `gh-pages`, `/ (root)`, Save. You only do this the first time.
4. Wait a few minutes, then share an invite from the app.

After you two are paired: Supabase, Authentication, Sign In / Providers, turn off new sign-ups. Then nobody else can make an account.

## Change words or colors

1. Get the newest code, then change a word or color in `src`.
   ```
   cd ~/Proxima
   git checkout main
   git pull
   npm install
   ```
2. Check it, and stop if either one shows an error:
   ```
   npm run typecheck
   npm run test:app
   ```
   A test can fail only because it looks for the old words. Then change them there too.
3. Save it and send it to both phones:
   ```
   git add -A
   git commit -m "What I changed"
   git push
   npx eas-cli@latest update --channel phone --platform android --environment preview --message "What I changed"
   ```
4. On each phone, close Proxima fully and open it twice.

A new icon, a new package or anything in `app.json` needs a new build instead: `npx eas-cli@latest build --platform android --profile phone`. Then install it on top of the old one.

**To undo an update,** run `npx eas-cli@latest update:rollback` and pick the one before.

## Add your own questions

There are 150. In Supabase, SQL Editor:

```sql
insert into public.questions (id, words) values
  (151, 'What should we cook next time?'),
  (152, 'Which trip do you think about most?');
```

Use the next free numbers and at most 80 characters. For a word like don't, type the apostrophe twice: `don''t`. They turn up two days later, before any question repeats. No app update needed.

## When something is wrong

| What you see | What to do |
| --- | --- |
| Nothing loads, but the internet works | Look in Supabase if the project is paused |
| "The app is newer than the database" | The newest file in `supabase/migrations` wasn't run yet. Paste it in the SQL Editor and run it |
| No notifications | Phone settings, Apps, Proxima: allow notifications, and battery "Unrestricted". Then run `select * from private.push_check();` in the SQL Editor |
| No email codes | Look in spam. If you changed the Gmail password, make a new app password and put it in Supabase |
| An update doesn't arrive | Close the app fully and open it twice. If it still doesn't, that change needs a new build |

## Coming back to build more

The rules and plans are in `CLAUDE.md` and `docs`, so any coding helper can pick it up from the repo. Two rules protect your data:

- Never change a migration that already ran. Add a new one.
- Run new SQL before you send out an app update.

Never put the Supabase secret or service role key, the Gmail app password or the Firebase service account file in the repo or in a chat.
