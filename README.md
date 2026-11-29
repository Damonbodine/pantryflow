# PantryFlow

Food pantry operations for nonprofits: donations, inventory, distributions, client check-in and impact reporting, across one or more organizations.

Built with Next.js 16 (App Router), Clerk for sign-in, and Convex for the database and backend functions.

## Roles

- **Admin**: everything in their organization, including users, locations, food categories and the audit log.
- **Pantry Manager**: donations, inventory, distributions and clients at the locations an Admin assigns them.
- **Volunteer Lead**: runs distributions they lead, logs donations and inventory.
- **Volunteer**: checks clients in and fulfills orders during active distributions; sees only the client details check-in needs.
- **Client Services**: registers and updates client records.

Anyone can create a sign-in, but new accounts start inactive with no organization and see a "Waiting for access" screen. An Admin adds them on the Users page by the email they signed in with, which also sets their role. Nobody can pick their own organization or role.

On a brand-new deployment with no organization yet, create one first: `npx convex run organizations:create '{"name":"Your Food Bank"}' --prod`.

## Local development

```bash
npm ci
cp .env.example .env.local   # fill in your dev Convex and Clerk values
npx convex dev               # pushes functions and keeps them in sync
npm run dev
```

## Production setup

1. **Clerk:** create a production instance on your own domain, add a JWT template named `convex`, and copy its issuer URL.
2. **Convex:** create a production deployment, then:
   ```bash
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://clerk.<your-domain> --prod
   npx convex env set OPENROUTER_API_KEY ... --prod
   npx convex env set OPENROUTER_MODEL nvidia/nemotron-3-super-120b-a12b:free --prod   # optional
   npx convex deploy
   ```
3. **Vercel:** set the variables in `.env.example` for Production, pointing at the production Convex URL and the `pk_live_`/`sk_live_` Clerk keys.
4. **First admin:** sign in once on the live site, then activate yourself from the CLI:
   ```bash
   npx convex run users:activateAdmin '{"email":"you@example.org"}' --prod
   ```
   After that, manage everyone else from the app.

`convex/seed.ts` is an internal mutation that deletes every table and loads demo data. It is for development only and refuses to run on a deployment that already has data.
