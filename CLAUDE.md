@AGENTS.md

# MTK Prospect AI

Read README.md first. Rules that are easy to break:

- **Companies are kept apart in code, not by database policies.** Use `tenantDb(session.tenantId)`; never take a tenant id from a request. `systemDb` is only for sessions, invites, sign-up, `tenants`, `platform_switches`, cron, staff routes, and finding the CRM connection that signed an event. A new table needs row security and grants in its migration, and a two-company test in one of the `scripts/check-*.mjs`.
- **Open outside addresses only through `safeFetch`.** The exceptions are the fixed OpenStreetMap server and the fixed email providers in `mail.ts`.
- **Unknown is not a fault.** A website we could not check gets no score. Findings say what was seen.
- **An empty website field means unknown and gets no score.** `no_website` needs a search that a person wrote down (`settleWithoutWebsite`, `record_website_search`); the database refuses it otherwise. Only two looks hours apart make a website `dead`; checks are finished through `finish_audit`.
- **A lead goes to the MTK CRM only through `sendLead` in `mtk-crm.ts`,** after `sendNotices` has delivered every waiting mark and `is_suppressed` has been asked again. Only an outcome we know counts as sent; every doubt is "not sent". Off unless `MTK_CRM_SENDING=on`. The contract is shared with the mtk-codex repository: change both together.
- **A limit that cannot be counted refuses.** Wrap routes outside `withMember` in `guarded`.
- **AI may only state stored evidence.** Reserve the cost before the call; keep `draftProblem` strict.
- **Nothing is sent to a prospect by the app.** "Asked not to be contacted" is permanent.
- **Emails go to people who use the app, only through `queueEmail`** (MTK staff: `mailStaff`)**.** Never log or store a link or token in plain text, and build links with `linkTo`, never from the request.
- **Seats and invitations change only through the functions in migration 0008,** which lock the company first.
- **Lists and details go through `hideContacts`,** so people who asked not to be contacted are never shown with contact details.
- **A page from outside is read in `page-reader.ts`,** with readers that only move forward. No pattern that searches on from every tag.
- **Staff routes use `withStaff` with one named permission,** and change things only through the `staff_…` functions in migrations 0010 and 0011, which check again and write the log. A new permission goes in `staff.ts` and `staff_can`. No staff answer may hold a prospect, or error text.
- **What a company may use is `limitsFor(tenant)`,** not `PLANS` directly.
- **Billing is prepaid:** a confirmed payment or a trial approved by staff opens an account, never an invoice or a screen. Plan and status follow from the dates in `subscriptions` and `terms` (`settle_subscription`, migration 0011); do not set them by hand. Only staff end a suspension.
- **Money records are only added to.** Invoices, payments, refunds and credits are never edited; amounts are minor units. Payments go through `staff_record_payment`, which takes each reference once.
- Companies that pay after the month (`subscription_periods`, `set_plan`, `arrears` invoices) stay as they were until staff move them. Nobody new starts that way.
- No Google Maps data. Keep the OpenStreetMap credit wherever its data is shown or exported.
- After the first deployment, never edit an applied migration; add a new one.
- Interface text: sentence case, plain words, errors say what to do.
