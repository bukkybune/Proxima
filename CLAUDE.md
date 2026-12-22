# Proxima

Mobile app (Android and iPhone) for exactly two people per pair. Expo, Expo Router, TypeScript strict, Supabase.
`docs/contract.md` is the source of truth. If code and contract disagree, stop and raise it.

## Commands
- `npm install`
- `npm start` runs the app (needs `.env`, see `.env.example`)
- `npm run typecheck`
- `npm run lint`
- `npm test`, or `npm run test:db` / `npm run test:app`. No Docker or live Supabase needed.

## Rules
- Pairing changes only through the Postgres functions. The app never reads or writes tables directly.
- Every table has RLS on and its grants to `anon` and `authenticated` revoked. A partner never sees an email.
- Expected failures are returned as `{ ok: false, error }`, never raised: raising would roll back the wrong-code count.
- Never edit a migration that has been run. Add a new one.
- Error codes and messages live only in `src/types/pairing.ts`.
- Visual design is on hold: plain React Native components, no styling beyond basic spacing.
- App tests go next to the code but never inside `src/app`, where every file is a route.
- Add Expo packages with `npx expo install`, not `npm install`.
- Never commit `.env` or a Supabase service role key. Only the anon/publishable key goes in the app.
- Copy is short and plain. It does not explain how the app works inside.
- Build only the current slice.
