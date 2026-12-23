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

# An owner forgot their password: a link that works once, for 24 hours.
# Confirm who is asking first. "clearTwoStep":true also removes a lost authenticator.
curl -X POST -H "$AUTH" -d '{"tenantId":"ID"}' $BASE/api/platform/companies
```

Owners and admins make password links for their own team under Settings.

- **Billing:** each day at 02:00 UTC the app creates any missing invoice for last month. After 14 unpaid days the company is past due: new checks, drafts, sends and concept pages stop; reading and exporting continue. Paying turns it back on.
- **Errors:** look at the `error_log` table weekly. `discover` means the map server was busy; `ai draft` means Anthropic did not answer.
- **Stuck work:** failed jobs are tried 5 times over about 15 minutes. If "Checking websites" never falls, look at the Vercel cron log.
- **Removal requests from a business:** reject the prospect with "Asked not to be contacted" to keep it from being used again, or delete it if they ask for deletion.
- **Is it ready to sell?** Results shows the two tests from the plan: at least 100 reviews per market with 75% agreement on high scores, then real replies and one won deal.
