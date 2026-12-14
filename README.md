# WF Labour & Productivity Tracker

Build 1. A phone app for daily labour and productivity reports on construction sites. It runs on
**Netlify** (the app) and **Supabase** (the database, sign-in and photos), the same way as the Site
Observation Tracker, and installs on a phone from the browser. It has no build step and no other server.

## What it does

- **Sites, then locations.** People see only the sites they are on, and inside a site only their assigned
  locations (towers, podium…). Floors and zones are typed on each report.
- **Five roles:** charge hand, super foreman, engineer, manager, executive manager. What each role can do is a
  tick per site (Admin › What each role can do), and a person can get their own ticks.
- **Admin is a separate tick** per site. Executives view and export but change nothing unless also admin.
  The main admin can also create sites.
- **Daily report** in four short parts: where and when, labour by trade (+/− buttons), work done, idle and
  remarks, with optional photos. **Copy yesterday**, duplicate warnings, and it works with no signal.
- **Report register** like a spreadsheet; tap a row for the full report.
- **Signed approvals:** verify, approve, return and reopen each need a drawn signature, with the name, date,
  time and comment stamped and shown in a sign-off table.
- **Dashboards:** location dashboard (own locations) and executive dashboard (whole site). Filters for today,
  yesterday, this week, this month, project to date and custom dates, plus location, trade, activity, agency,
  shift and approved-only. Export to Excel and CSV, WhatsApp summary, print / PDF.
- **Norms** set by management, with history. Until a norm is set the activity shows "Norm pending" and is left
  out of efficiency. After a few weeks the app suggests a norm from what was achieved on site.
- English, Hindi, Urdu, Arabic (Urdu and Arabic right to left), sunlight mode.

Efficiency = earned hours ÷ spent hours (earned = quantity ÷ norm; spent = workers on the line × hours),
using the norm in force on the report date. It is never an average of percentages.

## Files

| Path | What it is |
| --- | --- |
| `index.html`, `app.js`, `lang.js`, `config.js`, `supabase.js`, `sw.js`, `manifest.json`, icons | The app. Upload these to Netlify. |
| `config.js` | Your Supabase project URL and publishable key. The only file you edit. |
| `lang.js` | Screen words in four languages (Hindi, Urdu, Arabic machine-translated: please have them checked). |
| `sql/001_setup.sql` | The whole database: tables, rules, functions, starting data. |
| `supabase/functions/admin-users/index.ts` | Edge Function for adding people and setting passwords. |
| `netlify.toml` | Netlify settings (no build; setup and test files are not served). |
| `tests/` | Database checks and browser checks (see below). |

## Setting it up (once)

1. **Supabase:** create a new project (separate from the health and safety one).
   In **Authentication › Sign In / Providers**, turn **off** "Allow new users to sign up" (people are added by admins only).
2. **Database:** SQL Editor › paste all of `sql/001_setup.sql` › Run. The last result lists 8 checks; every row must say `ok`.
3. **You as main admin:** Authentication › Users › **Add user** › your email and a password, tick "Auto confirm".
   Then in the SQL Editor run, with your details:
   `select public.setup_main_admin('you@example.com', 'Your Name', 'manager');`
   (the last word is your role: `chargehand`, `super_foreman`, `engineer`, `manager` or `executive`).
4. **Edge Function:** Edge Functions › Deploy a new function › Via editor › name it `admin-users` ›
   paste `supabase/functions/admin-users/index.ts` › Deploy. Leave "Verify JWT" on.
5. **App settings:** in `config.js`, put the Project URL and the **publishable (anon)** key from
   Project Settings › API. Never the secret / service_role key.
6. **Netlify:** new site › drag in the repo folder (or connect this repo with no build command and publish folder `.`).
7. Open the Netlify address on a phone, sign in, and use "Add to Home Screen" / "Install app".

## Adding people

More › Admin › People › **Add a person**: employee ID (for example `WF1234`) or email, first password, name,
role, locations and the admin tick. People with an ID sign in with the ID; behind the scenes it is
`wf1234@wf.local`. Tap a person to change their role, locations, own ticks or password, or to switch them off.
Someone already on another site is added with **Add someone from another site**.

## Checks

- Database rules, on a throwaway local Postgres: `PGHOST=127.0.0.1 PGUSER=tester PGPASSWORD=tester bash tests/run_db_tests.sh` (47 checks).
- The real app in Chromium against a real Postgres: `cd tests && npm install && bash run_ui_tests.sh` (38 checks).

## Status

Build 1 is ready to try. It has been checked on a local copy of the database and in a phone-sized browser,
not yet on a live Supabase project or on real phones. The productivity norms start empty, and Hindi, Urdu and
Arabic need checking by site staff.
