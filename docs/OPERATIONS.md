# Running it day to day

Staff commands use `PLATFORM_ADMIN_SECRET`. Run them from a trusted computer.

```bash
BASE=https://YOUR-DOMAIN; AUTH="Authorization: Bearer $PLATFORM_ADMIN_SECRET"

# Companies and unpaid invoices
curl -H "$AUTH" $BASE/api/platform/companies

# Start a paid plan: starter, growth or agency. Status: active, past_due or cancelled.
curl -X PATCH -H "$AUTH" -d '{"tenantId":"ID","plan":"starter","status":"active"}' $BASE/api/platform/companies

# A payment arrived (or use "void")
curl -X PATCH -H "$AUTH" -d '{"id":"INVOICE_ID","action":"mark_paid","reference":"Bank 1234"}' $BASE/api/platform/invoices

# Queue, errors, AI spending and totals per company
curl -H "$AUTH" $BASE/api/platform/health

# Stop one kind of work for every company: search, checks, ai, crm or concepts. Queued work waits.
curl -X PATCH -H "$AUTH" -d '{"name":"ai","paused":true,"reason":"Too many errors"}' $BASE/api/platform/switches

# An owner forgot their password: a link that works once, for 24 hours.
# Confirm who is asking first. "clearTwoStep":true also removes a lost authenticator.
curl -X POST -H "$AUTH" -d '{"tenantId":"ID"}' $BASE/api/platform/companies
```

Owners and admins make password links for their own team under Settings.

- **Billing:** each day at 02:00 UTC the app creates any missing invoice for last month. After 14 unpaid days the company is past due: new checks, drafts, sends and concept pages stop; reading and exporting continue. Paying turns it back on.
- **Errors:** look at the `error_log` table weekly. `discover` means the map server was busy; `ai draft` means Anthropic did not answer.
- **Stuck work:** failed jobs are tried 5 times over about 15 minutes. If "Checking websites" never falls, look at the Vercel cron log.
- **Removal requests from a business:** reject the prospect with "Asked not to be contacted" to keep it from being used again, or delete it if they ask for deletion.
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
