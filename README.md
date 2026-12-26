# MTK Prospect AI

Find businesses, check their websites, score them with evidence, draft an offer, and send accepted prospects to a CRM. A separate MTK Codex product that other companies can buy. It never contacts anyone by itself.

## Run it on this computer

```bash
npm install
npm run dev:db     # terminal 1: a real Postgres in .data/dev-db, no Supabase needed
npm run dev        # terminal 2
```

First copy `.env.example` to `.env.local` and set: `SUPABASE_URL=http://127.0.0.1:54399`, any `SUPABASE_SERVICE_ROLE_KEY`, `SIGNUP_CODE`, `APP_URL=http://localhost:3000`, and `TOKEN_ENCRYPTION_KEY` from
`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Then open `/signup`.

To see emails, run [Mailpit](https://mailpit.axllent.org) and set `EMAIL_PROVIDER=mailpit` and `EMAIL_FROM=no-reply@example.test`. It catches them at http://localhost:8025 and sends nothing on. Without it, the app shows links to copy.

If a migration that already ran is edited before the first deployment, stop `dev:db` and delete `.data/dev-db`.

## Check a change

| Command | What it proves |
| --- | --- |
| `npm run typecheck`, `npm run lint` | types and style |
| `npm test` | rules: phones, imports, website findings, scores, AI draft checks, proposals, invoices |
| `npm run build && npm run test:app` | the built app over HTTP with two companies: neither sees the other's data; checks, reviews, sends, drafts, proposals, repeating searches, CRM events, concept pages and billing work. Hostile websites, killed workers, people who asked not to be contacted and guessed secrets are covered too. So are invitations, seats, new passwords, recovery codes, who may export, every staff role, and prepaid subscriptions from the first payment to a refund. Uses an in-memory database and stand-in AI and map servers, so it costs nothing |

## Where things are

| | |
| --- | --- |
| `src/lib/markets.ts` | trades, cities, score weights and contact notes per country |
| `src/lib/audit.ts`, `score.ts` | website findings and the score. Rules only, no AI |
| `src/lib/draft.ts`, `server/ai.ts` | AI drafts, the evidence check, spending limits |
| `src/lib/server/safe-fetch.ts` | the only way to open an address someone else chose |
| `src/lib/server/page-reader.ts` | reads a fetched page in a thread that can be stopped |
| `src/lib/server/jobs.ts`, `sweeps.ts` | background queue in Postgres, daily work |
| `src/lib/proposal.ts` | proposal lines and agreed prices |
| `src/lib/server/switches.ts` | what staff paused for everyone or left out for one company |
| `src/lib/staff.ts`, `server/staff.ts` | MTK staff: roles, sign-in, and the wrapper for every staff route |
| `supabase/migrations/0010_staff.sql` | what staff change, checked and logged in the database |
| `supabase/migrations/0011_prepaid.sql` | subscriptions, terms, payments, refunds and credits |
| `src/lib/server/deliver.ts`, `mtk-crm.ts` | webhook sends; the MTK CRM and do-not-contact marks |
| `src/lib/email.ts`, `server/mail.ts` | emails to people who use the app, and the providers |
| `src/lib/server/session.ts` | sign-in: ends after a day unused and after 14 days |
| `supabase/migrations/0008_people.sql` | who gets a seat, decided in the database |
| `supabase/migrations/` | database |

More: [the plan and what is built](docs/PLAN-STATUS.md), [deploying](docs/DEPLOY.md), [running it day to day](docs/OPERATIONS.md), [webhook format](docs/WEBHOOK.md).

Parts are adapted from MTK Tijarat (accounts, billing, queue), MTK Codex (website check, safe fetch, CRM form) and mtk-leads (markets). They are copies; those projects are not changed from here.
