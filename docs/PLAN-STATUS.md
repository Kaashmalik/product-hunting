# The master plan and what is built

Compared with the plan documents (requirements FR01 to FR22, tests T01 to T18) on 25 December 2026, updated on 26 December. "Built" means the code exists and the checks named in the README cover it on this computer. Nothing has been deployed, and no paid or live service was called.

## Requirements

| | State | Where, and what is different |
| --- | --- | --- |
| FR01 Sign-up, sessions | Built | Sign-up code, emailed or copied invitations, confirmed addresses, forgotten passwords, recovery codes. Sessions end after a day unused; people see and end their devices. An owner can require two-step sign-in. No live email was sent yet |
| FR02 Roles, separate companies | Built | Owner, admin, member, viewer. Seats are decided in the database, open invitations included. Members export only when allowed |
| FR03 CSV import | Built | Mapping, preview, reasons, repeats skipped, do-not-contact list applied |
| FR04 Search | Built | Country, city, trade, word in the name, limit. OpenStreetMap is the only source and is free, so there is no cost estimate |
| FR05 Runs | Built | Progress, partly finished, stop, try the failed ones again. No spend per run: checks and searches cost nothing per use |
| FR06 Company detail | Built | Edit, source, age of the check, missing values, merge |
| FR07 Website check | Built | A failed lookup is kept apart from a missing website, which needs two looks hours apart. An empty website field is unknown until a person has searched and written down where. Home page and up to two more, robots.txt obeyed, pages listed. A check ends within 45 seconds, and reading a page has its own time and memory limit. **Not measured:** Lighthouse, screenshots, anything that needs a browser |
| FR08 Score | Built | Parts, weights, unknowns, version, confidence. No score without evidence about the website. Weights are 60/20/20, not the plan's |
| FR09 Prospect list | Built | Search, filters, saved views, tags, owner, selection, export. Businesses that asked not to be contacted are marked in lists and exports, without contact details |
| FR10 Notes, tasks, decisions | Built | Opening a decision again needs a reason |
| FR11 Overview | Built | 7, 30 or 90 days, 12-week chart with a table |
| FR12 Spending limits | Built | Reserved before each AI call, per company and for everyone |
| FR13 Evidence for AI | Built | A draft is thrown away when a fact cites no stored finding or a number is not in the material. Whether the words match the finding still needs a person |
| FR14 Proposals | Built | Prices only inside an offer's range, approval of one exact version, print or PDF. No shared proposal links |
| FR15 Concept pages | Built | Private, expiring, can be turned off |
| FR16 CRM send | Partly | Signed webhooks work. Sending to the MTK CRM checks both do-not-contact lists and is off until the owner turns it on; results from that CRM are not reported back yet. The send must match the preview. The approval does not expire after 24 hours; any change ends it instead |
| FR17 Drafts to send by hand | Built | The app has no way to send messages. That is deliberate |
| FR18 Results from the CRM | Built | Signed events, each counted once. The stage is a copy; the CRM decides |
| FR19 Repeating work | Built | Weekly or monthly searches, with pause. Nothing else repeats |
| FR20 Plans and billing | Built | Paid before each month or year, in dollars or rupees. Staff confirm bank and wallet transfers, in parts if needed. Trials, renewals, grace days, upgrades, changes at the next term, ending, refunds and credits. Invoices cannot be edited. No card payments and no provider; only the shape of a connection is written down |
| FR21 Public pages | Built | Next.js, not Astro. The sample is made up and says so |
| FR22 Staff tools | Built | A portal at `/staff` with named accounts, required two-step sign-in and three roles ([how](OPERATIONS.md)). Companies, plans, limits, features, invoices, failed work, usage, switches, people and a log. Staff cannot open a company's data |

## Tests

T01 to T14 are covered by `npm test` and `npm run test:app`, with stand-ins for the AI, map and CRM servers. T15: a licensed list can carry a last day, after which its prospects are deleted. T16 was checked once in Chrome on 25 December 2026: accepting a prospect, search and the phone menu by keyboard, visible focus, and the main screens at 360, 768, 1024 and 1440 pixels. It is not part of the automatic checks. T18 runs in GitHub Actions once pushed, and has not run yet. **T17, the restore drill, has not been done**; it needs a real Supabase project.

## Other differences from the plan

- One Next.js app with a queue in Postgres, instead of several apps and a separate worker.
- MTK Codex green and teal, instead of the plan's provisional indigo.
- Staff switches start as "running". AI is off until its key is set, and a CRM needs a connection and a person who presses send.
- The list uses numbered pages, not a cursor. The speed target (under 500 ms with 10,000 records and 15 people) has not been measured.

## Only the owner can do these

1. Review at least 100 prospects per market and reach 75% agreement on high scores. **Results** counts it.
2. Have a lawyer read the privacy and terms pages and the contact notes per country.
3. Confirm prices in `src/lib/plans.ts`. The public page shows limits, not prices.
4. Get written rights for any bought list, and a paid or own OpenStreetMap server.
5. Create the Supabase and Vercel projects, then do a restore drill ([steps](OPERATIONS.md)).
6. Agree the CRM connection with whoever runs the MTK CRM, and test it with one business you own.
7. Choose the email provider and set its domain records.
8. Approve any deployment, live AI use and first outreach.
