# Running it day to day

Staff commands use `PLATFORM_ADMIN_SECRET`. Run them from a trusted computer. Every change needs `by`, your name; it goes to the staff log (`audit_log` rows without a company) with the reason. The company sees only that MTK support did it.

**This is a stopgap, not staff accounts.** Everyone shares one secret, so the name is only what was typed. After 10 wrong tries a network waits 15 minutes. Give the secret to as few people as possible, and replace it in Vercel when one of them leaves or every three months.

```bash
BASE=https://YOUR-DOMAIN; AUTH="Authorization: Bearer $PLATFORM_ADMIN_SECRET"

# Companies and unpaid invoices
curl -H "$AUTH" $BASE/api/platform/companies

# Start or change a paid plan from today: starter, growth or agency. Status: active, suspended or cancelled.
# Days already used are billed at the plan and price of that day. "suspended" needs a reason.
curl -X PATCH -H "$AUTH" -d '{"tenantId":"ID","plan":"starter","status":"active","by":"NAME"}' $BASE/api/platform/companies

# A payment arrived (or use "void")
curl -X PATCH -H "$AUTH" -d '{"id":"INVOICE_ID","action":"mark_paid","reference":"Bank 1234","by":"NAME"}' $BASE/api/platform/invoices

# Queue, errors, AI spending and totals per company
curl -H "$AUTH" $BASE/api/platform/health

# Stop one kind of work for every company: search, checks, ai, crm or concepts. Queued work waits.
curl -X PATCH -H "$AUTH" -d '{"name":"ai","paused":true,"reason":"Too many errors","by":"NAME"}' $BASE/api/platform/switches

# An owner forgot their password: a link that works once, for 24 hours.
# Confirm who is asking first. "clearTwoStep":true also removes a lost authenticator.
curl -X POST -H "$AUTH" -d '{"tenantId":"ID","by":"NAME","reason":"Rang from the number on file"}' $BASE/api/platform/companies
```

The owner gets an email that support made a link, when email is on.

Owners and admins make password links for their own team under Settings. With email on, the link goes to the person alone, and anyone can use "Forgot your password?".

- **Billing:** each day at 02:00 UTC the app creates any missing invoice for last month. After 14 unpaid days the company is past due: new checks, drafts, sends and concept pages stop; reading and exporting continue. Paying turns it back on. A company that changed or cancelled its plan is still billed for the days it used. Invoices cannot be edited: void a wrong one with a reason.
- **Seats:** everyone with access and every open invitation uses one. When a plan gets smaller nobody is removed; nobody new can join until there is room, and people with an open invitation get in while seats last. A suspended or cancelled company takes nobody new.
- **Export:** owners and admins always, viewers never, members when an owner or admin ticks "May export". Exports, and refused tries, are in the activity log.
- **Email:** Settings shows each invitation as sent or not delivered. "Sent" means the provider took it; look for bounces with the provider. A busy provider is tried 5 times over about 15 minutes; then there is a `job email` row in `error_log`. We keep who got what kind of email and when for 90 days, never the text.
- **Sessions:** a sign-in ends after a day without use and after 14 days in any case. Everyone sees their devices under My account and can end them; a new password ends all others.
- **Database trouble:** while limits cannot be counted, sign-in, sign-up, links, staff routes and other limited work answer "Try again in a minute" (503) instead of running without a limit. Look for `limits` in `error_log`. It clears by itself.
- **Websites:** "Not found once" gets a second look 6 hours later, without using up the plan. Only then is a web address called gone. An empty website field means our records list none, not that there is none.
- **Lost phone:** a recovery code signs the person in once. Without codes, an owner needs `clearTwoStep` above.
- **Suspending:** stops new work, queued work and concept pages, and stops billing from that day. Nothing automatic ends it; set `active` again. Reading and exporting continue.
- **Prices** in `src/lib/plans.ts` apply to plans that start later. A company keeps the price it started with.
- **Errors:** look at the `error_log` table weekly. `discover` means the map server was busy; `ai draft` means Anthropic did not answer; `secret` means someone is guessing a staff or cron secret.
- **Stuck work:** failed jobs are tried 5 times over about 15 minutes. Work that ends its worker is picked up again after 5 minutes, and after the fifth time marked failed with a `job` row in `error_log`; people can try it again from the app. If "Checking websites" never falls, look at the Vercel cron log.
- **Removal requests from a business:** reject the prospect with "Asked not to be contacted" to keep it from being used again. Other records with the same phone, email, website or name and city close too. Exports keep the row, marked, without contact details. Or delete it if they ask for deletion.
- **Health:** `stuck` should be 0 and `oldestWaitingMinutes` under 5. If not, look at the Vercel cron log.
- **Repeating searches** are queued by the daily job, 30 seconds apart. Use your own `OVERPASS_URL` before many companies use them.
- **Licensed lists** with a last day: the daily job deletes their prospects the day after, and writes it in the activity log.
- **Is it ready to sell?** Results shows the two tests from the plan: at least 100 reviews per market with 75% agreement on high scores, then real replies and one won deal.

## Something went wrong

1. Stop the harm: pause the switch for that kind of work, or go back to the previous deployment in Vercel.
2. Look at `/api/platform/health` and the newest rows of `error_log` and `audit_log`. Write down times.
3. If a secret leaked, replace it at its source and in Vercel, then deploy. A new `TOKEN_ENCRYPTION_KEY` means every company adds its CRM again and sets up two-step sign-in again.
4. If data of a company was seen by someone else, tell the owner of MTK the same day; the law may give 72 hours or less to report it.

## Restore drill (before launch, then every three months)

Not done yet. Aim: lose at most 24 hours, be back within 4.

1. Note the time. Restore the newest backup into a **new** Supabase project, never over the live one.
2. Start the app on your computer with that project's address and the live `TOKEN_ENCRYPTION_KEY`, and **without** `ANTHROPIC_API_KEY` or `CRON_SECRET`, so nothing is sent or spent.
3. Before any queued work can run: `update jobs set status = 'failed' where status in ('pending', 'running');`
4. Sign in, compare the number of prospects with the live app, open one prospect, and open a CRM connection.
5. Write down how old the backup was and how long this took. Delete the test project.
