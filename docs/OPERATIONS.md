# Running it day to day

MTK staff work at `/staff`, each with their own account. It is separate from the customer app: other accounts, another cookie, and no way from one to the other.

**The first platform owner** is made once, on a trusted computer with the production settings. The command prints a link that works once, for 24 hours, and refuses while an owner can sign in:

```bash
node --env-file=.env.local scripts/staff-owner.mjs name@example.com "Full Name"
```

Everyone else is added under People and roles. Nobody sees anything before setting up two-step sign-in. **Make a second platform owner on the first day:** owners reset each other, and nobody can change their own access.

| | Support | Administrator | Owner |
| --- | --- | --- | --- |
| Companies, invoices and background work | See | See | See |
| Try failed work again; email an owner a new password link | Yes | Yes | Yes |
| Remove an owner's lost authenticator; pass on a link when email is off | | Yes | Yes |
| Plans, limits, features, suspending, payments | | Yes | Yes |
| Usage and costs, people, staff log | | See | See |
| Refunds and credits; platform switches; add, change and remove staff | | | Yes |
| A customer's prospects, notes, drafts or contacts | Never | Never | Never |

- **Sessions** end after 30 minutes without use and after 8 hours. A change needs a reason, and a code from the last 10 minutes.
- **The log** holds who, what, for whom, why and from which network, for 2 years. The app can add to it and cannot change it. Someone with the database password can, so give that to as few people as possible.
- **Someone leaves:** turn their access off. They are signed out at once.
- **Lost phone:** a recovery code signs them in, then "Move to a new phone" under My staff account. Without codes, another owner presses "Lost phone".
- **No owner can sign in:** in the Supabase SQL editor run `update staff set active = false where role = 'owner'`, then the command above.
- **A payment:** see the money in the bank first, then confirm it with the bank's reference. A mistake is corrected with a refund, not by deleting.
- **Suspending** stops new work at once; people can still read and export.

Owners and admins make password links for their own team under Settings. With email on, the link goes to the person alone, and anyone can use "Forgot your password?".

- **Billing:** companies pay before each month or year. The app takes no payments: money arrives at your bank or wallet, and staff confirm it.
  1. *Start a subscription* on the company's page makes the first invoice, with a free trial if you want. The plan starts on the day you confirm the payment, or after the trial.
  2. The next invoice is made 7 days before the paid time ends. After that day people can work for 7 more days (*Renewal due*); then new work stops and the invoice is cancelled. Reading and exporting always stay open.
  3. *Upgrade now* makes an invoice for the days left: the new price less what is already paid. It starts when that is paid.
  4. *Change the next term* is for a smaller plan, another price, or a year instead of a month.
  5. *End it* lets the plan run to the end of the paid time. The company's owner can do this too, under Billing.
- **Confirming a payment:** enter only what you saw arrive, with its reference. Parts add up. Each reference counts once; if one transfer pays two invoices, add `-2` to the second. A mistake is corrected with a refund.
- **Refunds and credits** (owners only): send the money first, then record it, or keep it as credit for a later invoice. The invoice and the paid time stay as they are.
- **Paying after the month:** companies that already did so go on until you start a subscription for them and its first invoice is paid. The last invoice covers the days before. For them, each day at 02:00 UTC the app creates any missing invoice for last month, and after 14 unpaid days new work stops until it is paid.
- **Seats:** everyone with access and every open invitation uses one. When a plan gets smaller nobody is removed; nobody new can join until there is room, and people with an open invitation get in while seats last. A suspended or cancelled company takes nobody new.
- **Export:** owners and admins always, viewers never, members when an owner or admin ticks "May export". Exports, and refused tries, are in the activity log.
- **Email:** Settings shows each invitation as sent or not delivered. "Sent" means the provider took it; look for bounces with the provider. A busy provider is tried 5 times over about 15 minutes; then there is a `job email` row in `error_log`. We keep who got what kind of email and when for 90 days, never the text.
- **Sessions:** a sign-in ends after a day without use and after 14 days in any case. Everyone sees their devices under My account and can end them; a new password ends all others.
- **Database trouble:** while limits cannot be counted, sign-in, sign-up, links, staff routes and other limited work answer "Try again in a minute" (503) instead of running without a limit. Look for `limits` in `error_log`. It clears by itself.
- **Websites:** "Not found once" gets a second look 6 hours later, without using up the plan. Only then is a web address called gone. An empty website field means our records list none, not that there is none, so it gives no score. Search the web for the name and city, look in one more place, then write that down under **Website check**: only that makes it an opportunity, for 90 days. An email address on the business's own domain outweighs a search that found nothing. If you find their website, add it under Business.
- **MTK CRM:** off until `MTK_CRM_SENDING=on` here and `PROSPECT_AI_INTEGRATION=on` in the CRM.
  1. The CRM's owner makes a key there under Settings, MTK Prospect AI. An admin here pastes it under Settings, CRM connections.
  2. Our do-not-contact list is checked before each lead, and the CRM checks its own while saving. If either says no, or cannot be asked, nothing is sent.
  3. Marks go both ways by themselves. New leads wait while marks are waiting; Settings shows how many. `crm_notices` holds who they are about only until the CRM has them.
  4. **New key:** make it in the CRM, then *Change key* here within 24 hours. If a key leaked, turn the connection off in the CRM: that stops it at once.
  5. **Stop everything:** pause *CRM* in the staff portal, or empty either setting.
- **Lost phone:** a recovery code signs the person in once. Without codes, an owner needs `clearTwoStep` above.
- **Suspending:** stops new work, queued work and concept pages, and no new invoice is made meanwhile. Time already paid for runs on; give credit if you want to make up for it. Nothing automatic ends a suspension. Reading and exporting continue.
- **Prices** in `src/lib/plans.ts` apply to plans that start later. A company keeps the price it started with.
- **Errors:** look at the `error_log` table weekly. `discover` means the map server was busy; `ai draft` means Anthropic did not answer; `secret` means someone is guessing the cron secret. Wrong staff sign-ins are in the staff log, under Security.
- **Stuck work:** failed jobs are tried 5 times over about 15 minutes. Work that ends its worker is picked up again after 5 minutes, and after the fifth time marked failed with a `job` row in `error_log`; people can try it again from the app. If "Checking websites" never falls, look at the Vercel cron log.
- **Removal requests from a business:** reject the prospect with "Asked not to be contacted" to keep it from being used again. Other records with the same phone, email, website or name and city close too. Exports keep the row, marked, without contact details. Or delete it if they ask for deletion.
- **Health:** `stuck` should be 0 and `oldestWaitingMinutes` under 5. If not, look at the Vercel cron log.
- **Repeating searches** are queued by the daily job, 30 seconds apart. Use your own `OVERPASS_URL` before many companies use them.
- **Licensed lists** with a last day: the daily job deletes their prospects the day after, and writes it in the activity log.
- **Is it ready to sell?** Results shows the two tests from the plan: at least 100 reviews per market with 75% agreement on high scores, then real replies and one won deal.

## Something went wrong

1. Stop the harm: pause the switch for that kind of work, or go back to the previous deployment in Vercel.
2. Look at `/staff`, the staff log and the newest rows of `error_log` and `audit_log`. Write down times.
3. If a secret leaked, replace it at its source and in Vercel, then deploy. A new `TOKEN_ENCRYPTION_KEY` means every company adds its CRM again and sets up two-step sign-in again.
4. If data of a company was seen by someone else, tell the owner of MTK the same day; the law may give 72 hours or less to report it.

## Restore drill (before launch, then every three months)

Not done yet. Aim: lose at most 24 hours, be back within 4.

1. Note the time. Restore the newest backup into a **new** Supabase project, never over the live one.
2. Start the app on your computer with that project's address and the live `TOKEN_ENCRYPTION_KEY`, and **without** `ANTHROPIC_API_KEY` or `CRON_SECRET`, so nothing is sent or spent.
3. Before any queued work can run: `update jobs set status = 'failed' where status in ('pending', 'running');`
4. Sign in, compare the number of prospects with the live app, open one prospect, and open a CRM connection.
5. Write down how old the backup was and how long this took. Delete the test project.
