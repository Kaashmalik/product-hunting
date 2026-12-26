# Deploying

Use a new Supabase project and a new Vercel project for this product only. Vercel needs a Pro plan: the queue runs every minute, and the Hobby plan allows one cron run a day.

1. **Database.** Create the Supabase project near most customers. In its SQL editor run every file in `supabase/migrations/`, in number order. Or use the CLI: `supabase link`, then `supabase db push`.
2. **Code.** Commit and push this folder to a private Git repository. Import it in Vercel as a Next.js project; the defaults are right. Set the function region next to the Supabase region.
3. **Settings.** Add every "Required" value from `.env.example` in Vercel for Production. Generate the two bearer secrets and the encryption key fresh; do not reuse values from another MTK product. Leave `ANTHROPIC_API_KEY` empty at first.
4. **Deploy**, add the domain, set `APP_URL` to it, and deploy again. The public pages read `CONTACT_EMAIL` while building, so changing it needs a new deployment too.
5. **Check it.**
   - `/` and `/bot` open, and the contact address shows.
   - Sign up with the code. Turn on two-step sign-in under My account.
   - Add one offer, find businesses in one city, and check their websites. The count should fall to zero.
   - `curl -H "Authorization: Bearer $CRON_SECRET" https://YOUR-DOMAIN/api/cron/daily` answers with `"failed":[]`.
   - Supabase > Advisors > Security: "RLS enabled, no policy" notices are expected. Nothing else should be listed.
6. **Connect the MTK CRM.** In the CRM create a capture token, as for the browser extension. Here, add it under Settings > CRM connections, accept one test business you own, preview, and send it. It should appear once in Raw leads.
7. **Turn email on.** Verify a domain with the provider (SPF and DKIM records, and add DMARC yourself), set `EMAIL_PROVIDER`, `EMAIL_API_KEY` and `EMAIL_FROM`, and redeploy. Use a key that may only send. Then confirm your own address under My account and try "Forgot your password?" once.
8. **Turn AI on** when ready: set `ANTHROPIC_API_KEY` from a workspace with its own spending limit and redeploy. Drafts use `claude-opus-5-6`, which needs 30-day data retention at Anthropic; the privacy page says so.

**Before real customers join:** do the restore drill in [OPERATIONS.md](OPERATIONS.md).

**Before selling:** confirm the prices in `src/lib/plans.ts`, have the privacy and terms pages read by a lawyer, and set `OVERPASS_URL` to your own or a paid server. The public one is for light use.

**Going back:** in Vercel, promote the previous deployment. Database changes only add things, so older code keeps working. Turn on Supabase backups before real customers join.
