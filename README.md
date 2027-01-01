# Proxima

A mobile app for two people to stay close. React Native (Expo), TypeScript and Supabase.

1. `npm install`
2. Copy `.env.example` to `.env` and fill in the two values from your Supabase project.
3. In a new Supabase project, open the SQL Editor and run each file in `supabase/migrations`, oldest first. In a project you already use, run only the new ones, before updating the app.
4. `npm start`, then open the app on your phone.

An installed Android app, with notifications: [docs/nudges.md](docs/nudges.md), section 10.

Looking after it, without a developer: [docs/guide.md](docs/guide.md).

How it is built: [docs/contract.md](docs/contract.md).

The city list in `src/data/cities.ts` is made from [GeoNames](https://www.geonames.org) data, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
