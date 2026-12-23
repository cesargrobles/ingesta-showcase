# Ingesta

Reads scanned supplier documents (Spanish delivery notes, *albaranes*) with vision
models, and lets a person check every extracted value side by side with the
original page.

> **About this repository.** This is the public, anonymised version of a private
> project. The company ("Acme"), its tax id, the suppliers and all sample data are
> invented, and the commit history was rewritten to match. It contains no real
> documents.

The interface is in Spanish because its users are; code, comments and the
database schema are in English. Phases: **Subir → Extraer → Enriquecer → Cargar en
ERP** (upload, extract, enrich, load into the ERP). The first two are built; the
last two are placeholders.

![Review screen: the scanned delivery note on the left with its number marked, the extracted fields on the right](docs/images/review.png)

*Reviewing a document. Selecting a field marks where its value was read on the page.*

<details>
<summary>More screenshots</summary>

![Review screen with a warning under the net amount](docs/images/warning.png)

*The printed net amount does not match the sum of the lines, so the rules flag it.*

![Dashboard with the number of documents at each stage and the document list](docs/images/dashboard.png)

*The dashboard. One merged PDF was split into two documents, and one unreadable scan was stopped before extraction.*

</details>

The screenshots show the real app and real model output, on invented documents.

## Where to look first

| Problem | Approach | Code |
|---|---|---|
| Models invent values | Every field carries its source text, page and confidence. Deterministic rules then check tax ids, dates and arithmetic, whichever model answered | [`finalize.ts`](src/lib/extraction/albaran/finalize.ts) |
| One model can be wrong and sure of it | Optional consensus: two extractors read each document, and disagreements lower the confidence and go to the reviewer | [`merge.ts`](src/lib/consensus/merge.ts) |
| Scans arrive rotated, merged or unreadable | A stage before extraction fixes orientation, splits merged PDFs and stops illegible pages | [`src/lib/preprocess`](src/lib/preprocess) |
| Workers crash and providers fail | Postgres job queue with leases, heartbeats and backoff; stages are safe to run twice; one status machine | [`src/lib/pipeline`](src/lib/pipeline), [`src/lib/jobs`](src/lib/jobs) |
| Reviewers must find each value on the page | Local OCR word positions matched to the source text, marked only when most of the text is really there | [`locate.ts`](src/lib/source/locate.ts) |
| Two people edit one document | One SQL function saves the data, its audit trail and the summary together, with a revision check | [`review.sql`](supabase/migrations/20261214100000_review.sql) |
| Documents may not leave the network or the EU | Each extractor declares its data residency, and policy blocks the ones not allowed | [`src/lib/config`](src/lib/config) |

The commit history follows the build step by step. It was developed with Claude
Code as a coding assistant, as the commit trailers show.

## Stack

Next.js 16 (App Router, Cache Components) · TypeScript · Tailwind v4 · shadcn/ui ·
Supabase (Postgres, Storage, Auth, Realtime) · Zod · Vitest · pnpm.

> Next.js 16 differs from earlier versions (for example `middleware` is now
> `proxy`). Read `node_modules/next/dist/docs/` before changing framework code.

## Run it locally

Works the same on Windows, macOS and Linux. **On Windows, follow the
step-by-step guide in Spanish: [docs/instalacion-windows.md](docs/instalacion-windows.md).**

You need:

- [Git](https://git-scm.com/downloads)
- [Node.js](https://nodejs.org) 22 or newer (the LTS version is fine)
- pnpm: `npm install -g pnpm@10.33.0`
- [Docker Desktop](https://www.docker.com/products/docker-desktop/), open and
  running. The database (Supabase) runs inside it; its command-line tool is
  installed with the project, so there is nothing else to install.

Then, in a terminal:

```bash
git clone https://github.com/cesargrobles/ingesta-showcase.git
cd ingesta-showcase
pnpm install
pnpm db:start
pnpm db:env
pnpm user:create --email you@example.com --name "Your Name"
pnpm dev
```

| Step | What it does |
|---|---|
| `pnpm install` | Downloads the project's packages. |
| `pnpm db:start` | Starts the database in Docker and creates its tables. The first time it downloads several GB and takes 10 to 20 minutes. |
| `pnpm db:env` | Creates `.env.local` (from `.env.example`) with the address and keys of that database. |
| `pnpm user:create` | Creates your account and prints its password once. The first account is the administrator. Sign-up is disabled on purpose: this is the only way to add people. |
| `pnpm dev` | Starts the app at http://localhost:3000. Leave the terminal open; Ctrl+C stops it. |

**To extract documents the app needs a model and its API key.** Open
`.env.local` and fill in the `LLM_*` lines and the key they point to, as
explained in `.env.example` and in "Try extraction on files" below. Restart
`pnpm dev` after changing the file. Keys are never committed: `.env.local` is
git-ignored, so pass them to a colleague privately, not through the repository.

Each machine has its own database: documents uploaded on one computer are not
visible on another.

### Every day

Open Docker Desktop, wait until it is running, then:

```bash
pnpm db:start
pnpm dev
```

`pnpm db:stop` stops the database and keeps its data. `pnpm db:reset` deletes
all of it and starts clean.

### Getting a new version

```bash
git pull
pnpm install
pnpm db:migrate
```

`pnpm db:migrate` applies database changes that arrived with the new version,
without touching the data. The database must be running.

### Other devices on the same network

Someone on the same network can use the app from their browser without
installing anything: see the `DEV_ALLOWED_ORIGINS` section at the end of
`.env.example`. They then share this machine's database.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` / `pnpm build` / `pnpm start` | Next.js dev server, production build, production server |
| `pnpm test` | Unit tests plus the migration tests (run on an in-process Postgres, no Docker needed) |
| `pnpm typecheck` / `pnpm lint` | TypeScript and ESLint |
| `pnpm db:start` / `db:stop` / `db:reset` | Local Supabase stack; `db:reset` deletes the data and re-applies all migrations |
| `pnpm db:env` | Writes the local stack's address and keys into `.env.local` (values already set are kept) |
| `pnpm db:migrate` | Applies migrations that are not in the local database yet, keeping the data |
| `pnpm db:types` | Regenerates `src/lib/supabase/database.types.ts` from the local database |
| `pnpm user:create` | Creates a user (invite-only access) |
| `pnpm ingest <files or folders>` | Uploads files as a batch: stores them, registers the documents and queues them |
| `pnpm worker` | Runs the pipeline worker (`--once` to process the queue and exit) |
| `pnpm extract <files or folders>` | Runs stage 0 and extraction on local files without touching the database (see below) |
| `pnpm words` | Reads word positions for pages that do not have them yet (documents processed before that feature, or while it was off) |

## Screens

- **Inicio**: the pipeline as a line with the number of documents at each station
  (click one to filter), the figures of the day, and the document list with
  search and filters. It updates live.
- **Carga de documentos**: drag files in; each is checked in the browser (type
  from its content, size, duplicates by hash) and sent straight to private
  storage with a one-time signed URL. Then the batch view shows each document
  moving through the pipeline and what the batch cost.
- **Revisión** (click any document): the scanned page on the left, the extracted
  data as an editable form on the right, and the other documents of the batch in
  a list. Selecting a field shows the page and the text it was read from. See
  "Reviewing a document" below.
- **Ajustes**: extractors (with a connection test that never shows a key), data
  residency, preprocess, thresholds, formats and Acme's entities. Read-only
  unless you are an administrator.

Design notes: colour only ever means state (green, amber and red like signal
aspects, petrol while the system works), and the typeface is Atkinson
Hyperlegible because the job is telling 0 from O and 1 from I in NIFs and order
numbers.

## The pipeline

Extraction never runs inside a user request. Uploading a file creates a
document in status `uploaded` and a job; a worker does the rest:

```
uploaded → preprocessing → queued → extracting → extracted → in_review → validated → exported
                │  └→ split (one child document per albarán in the file)
                └→ illegible ("Ilegible – reescanear", not extracted)        any step → failed
```

```bash
pnpm ingest path/to/folder --label "Julio"   # what the upload page does
pnpm worker --once                           # process the queue and exit
```

- **Status machine**: `src/lib/domain/status.ts` is the only place that says which
  changes are allowed, and `transitionDocument` the only code that writes a status
  (compare-and-set, with an audit entry).
- **Jobs** live in the `jobs` table behind the `JobQueue` interface. A failed job is
  retried with exponential backoff; a job whose worker dies is picked up again when
  its lease expires. When attempts run out the document goes to `failed` with an
  error code (never a raw message). One document failing never stops the others.
- **Stages** (`src/lib/pipeline/stages`) are safe to run twice, because delivery is
  at-least-once.
- **Starting the work**: after an upload the web server starts processing by itself
  (`WORKER_INLINE`, on by default), so nothing else has to be running. The queue
  stays the source of truth: `pnpm worker` or the scheduled endpoint finish whatever
  a request did not.
- **Where the worker runs**: `pnpm worker` anywhere that can reach the database
  (inside your network when local models are used), or the `/api/worker` endpoint
  called by a scheduler with `Authorization: Bearer $WORKER_SECRET`. Both run the
  same loop.

## Reviewing a document

The review screen is also the tool for labelling the gold set.

- **Two copies of the data.** `extractions.data` is what the extractor read and
  never changes. `extractions.reviewed_data` is the reviewer's working copy. A
  field is "edited" when the two differ, so putting the original value back
  un-edits it.
- **Saving.** Every correction is saved when the field is left. One database
  function (`save_review`) writes the working copy, one `field_corrections` row
  per change (who, when, from what, to what) and the document's summary columns
  together. Two people saving the same document at once cannot overwrite each
  other: the later save is applied on top of the earlier one.
- **Validation rules** are the same ones every extraction goes through
  (`finalizeAlbaran`), run again after each save. What a person types is checked
  but never changed and needs no source text. Acme can never be saved as the
  supplier.
- **Confidence** is shown as a lamp per field (thresholds in Ajustes); a pencil
  replaces it on values a person wrote. "Solo campos a revisar" hides everything
  that is confident and has no issue.
- **Validar** moves the document to `validated` and opens the next one that still
  needs review. With an error-level issue pending it asks for a written reason,
  which is stored. A validated document is read-only until it is reopened.
- **Other actions**: extract again (optionally with another extractor; versions
  are kept and can be compared field by field), change the document type, mark
  the document for the gold set with its split, and — administrators only —
  send an illegible document to extraction anyway with a logged reason.
- **Page images** are served by `/api/documents/[id]/pages/[page]`, which checks
  the session and redirects to a signed URL that expires in five minutes.

### Where a value was read

Selecting a field always shows its page and the text it was read from. When the
place can be found, it is also marked on the page, and clicking a marked area
selects its field.

- During preprocess a **word reader** stores the words of each page with their
  positions (`document_pages.words`, as fractions of the upright page image).
  Today that is Tesseract running locally as WebAssembly: no page leaves the
  machine and its Spanish language data ships as an npm package, so nothing is
  downloaded at run time. It can be turned off in Ajustes → Preproceso. A
  failure here never stops a document.
- The review screen then looks for each field's source text among those words
  (`src/lib/source/locate.ts`). A field is only marked when most of its text is
  really found there, so a mark means "this text is here", never a guess.
  Handwriting and very faint print are usually not found; those fields fall
  back to page and text.
- The reader is an interface (`WordReader`). A PDF text layer, another OCR
  engine or an extractor that reports positions can fill the same column.

## Two extractors and consensus

Extractors are profiles in Ajustes (or the `LLM_*` env vars). Two provider
adapters exist: Anthropic (Claude) and Google Gemini; each profile names its
model, the env var that holds its key, where it processes data and its prices.

With **"Contrastar cada documento con un segundo extractor"** on, every
document is read by both at the same time:

- Each result is saved as its own extraction version, and a third version of
  kind `consensus` merges them (`src/lib/consensus/merge.ts`). The first
  extractor's values are the working values; nothing is ever taken from the
  second one automatically.
- Where both read the same, the field's confidence goes up to at least 0.95.
  Where they differ, it is capped at 0.5 and the field gets a warning; the
  review screen shows what the second extractor read, with a button to use it.
- Numbers, dates, codes and tax ids must match exactly (ignoring punctuation
  and trailing zeros); names and descriptions may differ slightly.
- Lines are paired in document order by article code and description, so a row
  one extractor skipped does not misalign the rest. Rows only one of them read
  are flagged, and the second extractor's extra rows can be added with a click.
- If one extractor cannot answer after the job's retries, the document carries
  on with the other alone and says it was not cross-checked. What the other
  one already produced is never paid for twice.
- The document's cost is the sum of both runs. A re-extraction that names an
  extractor runs that one alone.

## Exporting

"Exportar" is in the review screen (one document) and in the batch view (the
whole batch). The exporter is a module of its own (`src/lib/export`): it takes
documents and returns bytes, and its formats are listed in `registry.ts`, so an
ERP's import layout is one more entry there.

| Format | What you get |
| --- | --- |
| Excel | A workbook with a "Documentos" sheet and a "Líneas" sheet. Numbers and dates are real cells. |
| CSV, one file | A row per line, with its document's columns repeated. |
| CSV, split | A ZIP with `documentos.csv` and `lineas.csv`; each line points back at its document. |
| JSON | Everything, with the source text, page and confidence of every field. |

- **What is exported** is the reviewer's working copy: the extractor's reading
  with the corrections applied.
- **CSV and Excel are in Spanish**: headings, sheet names, statuses and units.
  CSV uses semicolons, a decimal comma and dd/mm/aaaa, and carries a byte order
  mark, so it opens correctly in Excel set to Spanish. JSON keeps the stored
  values (ISO dates, exact decimal strings).
- **Amounts stay exact.** Excel files are written directly as XML, so "387.71"
  goes in as those digits.
- **No formulas.** Text that starts like a formula is neutralised in CSV and is
  always stored as text in Excel.
- **Status.** Exporting a validated document moves it to `exported`. A document
  that is not validated can be exported as it is and keeps its status; a batch
  export leaves those out unless asked to include them.
- **Where files go.** Each export is stored in the private `exports` bucket with
  a row in `exports` (who, what, how many documents) and is downloaded through
  a signed link that works for one minute.

### Gold set

"Exportar conjunto de referencia" (in Ajustes) downloads a ZIP for the
evaluation harness: one `gold/<id>.json` per validated document marked for the
gold set, plus a `manifest.csv`. A gold file holds the confirmed header values,
lines and transport block (no evidence, no confidence), the split, subtype,
legibility and scan quality, and an empty `pedido` block
(`pedido_id`, `no_order`, `line_mapping`) to be filled when albaranes are
matched to purchase orders.

## Try extraction on files

Needs the database running (settings and Acme's tax ids come from it) and an
extractor in `.env.local`, for example:

```bash
LLM_PROVIDER=anthropic
LLM_MODEL=<model id as the provider names it>
LLM_API_KEY_ENV=ANTHROPIC_API_KEY
ANTHROPIC_API_KEY=<key>
LLM_DATA_RESIDENCY=non_eu
LLM_PRICE_INPUT_PER_MTOK=4      # optional, for cost estimates
LLM_PRICE_OUTPUT_PER_MTOK=20
```

```bash
pnpm extract path/to/albaran.pdf path/to/folder --concurrency 2
```

For each file the script runs stage 0 (Preproceso) and then extraction:

1. hashes the file and skips exact duplicates;
2. renders every page at `preprocess.renderDpi` (250 dpi by default);
3. asks the page analyzer for orientation, legibility, document boundaries and
   type, turns sideways and upside-down pages upright, and splits merged PDFs
   into their documents;
4. sends documents with an unreadable page to "illegible" instead of extracting
   them (threshold: `preprocess.legibilityThreshold`);
5. extracts each remaining albarán.

Flags: `--only-preprocess` stops after stage 0, `--no-analysis` skips the page
analyzer (no rotation fix, split or gate), `--force` also extracts documents not
classified as albaranes.

One JSON per input file is written to `.extractions/` (git-ignored: it contains
personal data). The terminal shows only counts, confidence, tokens and cost.
`LOG_LEVEL=info` adds structured logs (no document content).

## Layout

```
src/app/              routes: (auth)/login, (app)/inicio, carga (upload, batch, revision/[id]), ajustes, api/worker, api/documents
src/components/       UI (shadcn components in components/ui)
src/i18n/es.ts        every user-facing string
src/lib/config/       env (Zod), settings schema, extractor profiles and residency policy
src/lib/domain/       document vocabulary (statuses, types, subtypes)
src/lib/supabase/     browser, server and service-role clients, session proxy
src/lib/auth/         session reading and sign-in / sign-out actions
src/lib/pipeline/     phases, stages (preprocess, extract), worker loop, store interface and its Supabase implementation
src/lib/jobs/         job queue interface and its Postgres implementation
src/lib/documents/    registering uploaded files as a batch, list queries and actions
src/lib/review/       the reviewer's working copy: edits, validation, version comparison, actions
src/lib/consensus/    merging two extractions: comparing values, pairing lines, differences to review
src/lib/export/       exporters (Excel, CSV, JSON, gold set), their registry and the export actions
src/lib/source/       where values are on the page: word reader (local OCR), text matching
src/lib/extraction/   Extractor contract, albarán schema, shared rules, LLM extractor and provider adapters, prompts
src/lib/preprocess/   file type detection, PDF/image rendering, fitting images to provider limits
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
- **The company's own NIF** (`A11111119`, invented, in `company_entities`) must never be extracted
  as the supplier.
