# Alano web (React + TypeScript + Vite)

A React port of the single-file app in `../index.html`. The original page is
left untouched; this folder is a separate app with the same markup, CSS and
Supabase behaviour.

## Run

```sh
cd web
npm install
npm run dev           # http://localhost:3001 → hosted staging Supabase
# or
cp .env.example .env.local   # fill in your `supabase start` URL + publishable key
npm run dev:local     # http://localhost:5173 → local Supabase
```

The origin rules are the same as `../supabase.js`: only `http://localhost:3001`
(`:50585` for the original page) talks to hosted staging, other localhost origins use local Supabase, and
anything else is refused (production is not configured yet).

`npm run typecheck` and `npm run build` check and bundle the app.

## Layout

- `src/styles.css`: the original stylesheet, unchanged.
- `src/lib/`: Supabase client, release flags, the cross-feature event bus,
  a `<dialog>` wrapper, and `domain.ts`, which re-exports `../ui-domain.mjs`
  and `../safety-domain.mjs` (still the tested source of truth).
- `src/app/`: `App` (section order), `AuthProvider` (session, per-account
  reloads), `SafetyProvider` (report and block dialogs).
- `src/features/`: one folder per area: `account` (auth, payments, profile),
  `help-requests`, `request-feed` (swipe feed, detail, My Activity),
  `companionship`, `community`, `static`.

Sections no longer call each other directly: they emit `help-requests-changed`
or `alano-blocked` (see `src/lib/events.ts`), and each feature reloads itself
when the signed-in account changes.

## Deploy to GitHub Pages

`.github/workflows/deploy-pages.yml` builds `web/` and publishes it on every
push to `main`, at `https://<owner>.github.io/<repo>/` (here
https://wije-code.github.io/Alano/). One-time setup:

1. GitHub → Settings → Pages → Build and deployment → Source: **GitHub Actions**.
2. Supabase (staging) → Edge Functions → Secrets: set
   `ALANO_APP_ORIGINS=http://localhost:50585,http://localhost:3001,https://wije-code.github.io/Alano/`
   and redeploy the functions (`supabase functions deploy`). This allows CORS
   from each listed site and sends Stripe Checkout back to the site that
   started it. Without it the functions fall back to `ALANO_APP_ORIGIN`.
3. Supabase → Authentication → URL Configuration → Redirect URLs: add
   `https://wije-code.github.io/Alano/` (and `http://localhost:3001/`), so
   sign-up confirmation emails can return there.
