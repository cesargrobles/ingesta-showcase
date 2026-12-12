# Ingesta

Internal tool for Acme: takes in supplier documents (albaranes first, facturas
later), extracts their data with a vision model, and lets a person check the
result side by side with the original. The whole UI is in Spanish; code,
comments and the database schema are in English.

Phases: **Subir → Extraer → Enriquecer → Cargar en ERP**. The first two are being
built now; the last two are placeholders.

## Stack

Next.js 16 (App Router, Cache Components) · TypeScript · Tailwind v4 · shadcn/ui ·
Supabase (Postgres, Storage, Auth, Realtime) · Zod · Vitest · pnpm.

> Next.js 16 differs from earlier versions (for example `middleware` is now
> `proxy`). Read `node_modules/next/dist/docs/` before changing framework code.

## Run it locally

Requirements: Node 22+, pnpm, Docker (for the local Supabase stack) and the
Supabase CLI.

```bash
pnpm install
pnpm db:start                 # starts Supabase and applies supabase/migrations
cp .env.example .env.local    # then paste the URL and keys that db:start printed
pnpm user:create --email you@example.com --name "Your Name"   # first user = admin
pnpm dev                      # http://localhost:3000
```

Sign-up is disabled on purpose: users are created with `pnpm user:create`.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` / `pnpm build` / `pnpm start` | Next.js dev server, production build, production server |
| `pnpm test` | Unit tests plus the migration tests (run on an in-process Postgres, no Docker needed) |
| `pnpm typecheck` / `pnpm lint` | TypeScript and ESLint |
| `pnpm db:start` / `db:stop` / `db:reset` | Local Supabase stack; `db:reset` re-applies all migrations |
| `pnpm db:types` | Regenerates `src/lib/supabase/database.types.ts` from the local database |
| `pnpm user:create` | Creates a user (invite-only access) |

## Layout

```
src/app/              routes: (auth)/login, (app)/inicio, carga, ajustes
src/components/       UI (shadcn components in components/ui)
src/i18n/es.ts        every user-facing string
src/lib/config/       env (Zod), settings schema, extractor profiles and residency policy
src/lib/domain/       document vocabulary (statuses, types, subtypes)
src/lib/supabase/     browser, server and service-role clients, session proxy
src/lib/auth/         session reading and sign-in / sign-out actions
src/lib/pipeline/     phases (stages are added in later steps)
supabase/migrations/  schema, RLS, storage buckets
scripts/              CLI tools
tests/                Vitest
```

## Rules worth knowing

- **Access model.** RLS is on for every table. Signed-in, active users can only
  read. All writes go through server code that uses the service-role client
  after checking the user, so the status state machine and the audit log are
  enforced in one place.
- **Secrets.** API keys live only in env. An extractor profile stores the *name*
  of the env var that holds its key, and only names ending in `_API_KEY` are
  accepted.
- **No model names in code.** Models are named in extractor profiles (settings)
  or in the `LLM_*` env vars.
- **Data residency.** Each extractor profile declares where it processes data
  (`local`, `eu`, `non_eu`). `ALLOWED_DATA_RESIDENCY` (env) and the setting of the
  same name decide which ones may run, so a local-only or EU-only deployment is a
  configuration change.
- **Personal data.** Never log document content. Originals live in private
  buckets and are served through short-lived signed URLs.
- **Acme's own NIF** (`A11111119`, in `company_entities`) must never be extracted
  as the supplier.
