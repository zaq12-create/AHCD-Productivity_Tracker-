# WF Labour & Productivity Tracker

Build 2. A phone app for daily labour and productivity reports on construction sites. It runs on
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
- **Build 2:** site settings (logo, project name and code, client, contractor, consultant), company logo on the
  sign-in screen, report numbers (WF-TA-0001), "late" after a due time, photos and files (PDF, Word, Excel) on
  reports, "Other" reason box, a notification bell, missing-report banner, printable daily summary, report rules,
  dropdown filters, tap any tile or bar to open the matching reports, colour by efficiency, faster start.
- English, Hindi, Urdu, Arabic (Urdu and Arabic right to left), sunlight mode.

Efficiency = earned hours ÷ spent hours (earned = quantity ÷ norm; spent = workers on the line × hours),
using the norm in force on the report date. It is never an average of percentages.

## Files

| Path | What it is |
| --- | --- |
| `index.html`, `app.js`, `lang.js`, `config.js`, `supabase.js`, `sw.js`, `manifest.json`, icons | The app. Upload these to Netlify. |
| `config.js` | Your Supabase project URL and publishable key. The only file you edit. |
| `lang.js` | Screen words in four languages (Hindi, Urdu, Arabic machine-translated: please have them checked). |
| `sql/001_setup.sql` | The whole database: tables, rules, functions, starting data, and adding people (no Edge Function). |
| `netlify.toml` | Netlify settings (no build; setup and test files are not served). |
| `tests/` | Database checks and browser checks (see below). |

## Setting it up (once)

Only two things to do: run one SQL file in Supabase, and drag one folder into Netlify.

1. **Supabase:** in **Authentication › Sign In / Providers**, turn **off** "Allow new users to sign up"
   (people are added by admins inside the app).
2. **Database:** SQL Editor › paste all of `sql/001_setup.sql` › Run. The last result lists 8 checks; every row must say `ok`.
3. **You as main admin:** in the SQL Editor run this one line with your own email, name, role and first password:
   `select public.setup_main_admin('you@example.com', 'Your Name', 'manager', 'YourPassword1');`
   (roles: `chargehand`, `super_foreman`, `engineer`, `manager`, `executive`).
4. **App settings:** `config.js` holds the Project URL and the **publishable** key (already filled in for the WF project).
   Never the secret / service_role key.
5. **Netlify:** Add new site › Deploy manually › drag in the app folder (or connect this repo, no build command, publish folder `.`).
6. Open the Netlify address on a phone, sign in, and use "Add to Home Screen" / "Install app".

There is no Edge Function: adding people, resetting passwords and switching people off are database functions
that only site admins can use, so no secret key exists anywhere in the app.

## Adding people

More › Admin › People › **Add a person**: employee ID (for example `WF1234`) or email, first password, name,
role, locations and the admin tick. People with an ID sign in with the ID; behind the scenes it is
`wf1234@wf.local`. Tap a person to change their role, locations, own ticks or password, or to switch them off.
Someone already on another site is added with **Add someone from another site**.

## Checks

- Database rules, on a throwaway local Postgres: `PGHOST=127.0.0.1 PGUSER=tester PGPASSWORD=tester bash tests/run_db_tests.sh` (97 checks).
- The real app in Chromium against a real Postgres: `cd tests && npm install && bash run_ui_tests.sh` (54 checks).

## Status

Build 2 is ready to try. Run `sql/001_setup.sql` again to upgrade a Build 1 database (it is safe to re-run). It has been checked on a local copy of the database and in a phone-sized browser,
not yet on a live Supabase project or on real phones. The productivity norms start empty, and Hindi, Urdu and
Arabic need checking by site staff.
