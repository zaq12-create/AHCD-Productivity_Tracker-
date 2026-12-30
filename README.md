# AHCD Productivity Tracker

Build 5.6. A phone app for daily labour and productivity reports on construction sites. It runs on
**Netlify** (the app) and **Supabase** (the database, sign-in and photos), the same way as the Site
Observation Tracker, and installs on a phone from the browser. It has no build step and no other server.

## What it does

- **Sites, then locations.** People see only the sites they are on, and inside a site only their assigned
  locations (towers, podium…). Floors and zones are typed on each report.
- **Seven roles:** charge hand, foreman, engineer, manager, project manager, executive, quantity surveyor. What each role can do is a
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
- **Build 3:**
  - **Home screen** with a big New report button, what is waiting on me, what was sent back, and which places
    have no report yet. Charge hands and foremen also see **My crew today** (start a report with yesterday's crew
    in one tap) and **My crew this week** (their own efficiency against last week) instead of a dashboard.
  - **New defaults for charge hands and foremen:** Home, New report and a read-only register. No dashboard,
    and they change a report only when it is sent back to them. All still adjustable in the ticks.
  - **Lost man-hours by cause:** several idle lines per report (cause from picture tiles, workers, hours, note),
    hours per work line, and an "every worker accounted for" bar.
  - **Cranes and equipment:** hours working and hours standing idle per machine.
  - **Floors list** per location (admin adds L1 to L40 in one go), **planned quantities** with % complete and a
    forecast finish, **weather and heat** on each report (Open-Meteo, no key), the UAE summer midday break.
  - **Alerts** in the bell: reports waiting, missing reports, efficiency below the company's "good" limit, and each person's own
    **daily reminder** (see below).
  - **Quantity calculator** (sum, wall area minus openings, volume, rebar weight d²/162), **pictograms**, colour
    coded steps, a **?** help on each step in four languages, **voice to text** for remarks, big status icons.
  - **Norms:** "+ Add new activity and norm" in one step, search, activities waiting for a norm shown first.
  - **QR sign-in:** admin makes a single-use QR code for a person (1, 3 or 7 days) and shares it by WhatsApp or
    print. Making a new code or pressing Cancel stops the old one. Switching a person off signs them out everywhere.
  - **Sites:** the main admin can make a site by copying the setup of another (settings, locations and floors,
    lists, norms, ticks, people; never reports), and delete a site.
  - **Deleting:** admins can delete one report or tick several in the register (computer screen), and the main
    admin can delete a site. Every delete asks for the admin's own password, is written in a log, and goes to
    **Recently deleted** for 30 days, where it can be put back.
  - **Phone and computer:** the phone shows the essentials; wide tables (location comparison, agency league,
    the ticks grid, extra register columns) are on the computer. The menu sits above the Netlify badge.
- English, Hindi, Urdu, Arabic (Urdu and Arabic right to left), sunlight mode.
- **Build 3.1:**
  - **Computer layout** like the AHCD Permit System: logo on the left, menu tabs in the black top bar (the active
    one is a red pill), round buttons for language, sunlight and the bell on the right, full-width pages.
  - **Phone layout:** a slim menu at the bottom (half the old height) that slides away while you scroll down
    and comes back when you scroll up. The top bar scrolls away with the page.
  - Tap the logo to go Home. The site button shows only the project code. The bell, language and site lists open
    just under their buttons. The submit bar no longer covers the form.
  - **Home:** weather and heat under the greeting, and **announcements** (news, milestone, achievement,
    celebration, safety) with an optional photo, a "show until" date and pinning. Only site admins add or edit
    them. "My crew today" was removed.
  - New app icon: the company logo with "Productivity Tracker".
- **Build 3.2:**
  - **Updates reach every installed app by itself:** the app checks for a new version when it opens, when it comes
    back to the screen and every 30 minutes, then reloads (or offers "Update now" while someone is typing a report).
    Install the app from the main address (`https://<name>.netlify.app`), never from a deploy address with a long
    code in front (`abc123…--<name>.netlify.app`): that is one fixed deploy and never updates. The app now warns
    when it is opened from one.
  - Phone: the bottom menu vanishes fully while scrolling down and comes back when scrolling up.
  - Computer Home: greeting and weather in a card beside a big New report button, bigger tiles, even spacing,
    No report yet today and Latest reports on the left, announcements on the right.
  - Dashboard, Daily summary and Report register shortcuts removed from Home; Daily summary is on the Reports page.
  - "Super foreman" is shown as **Foreman** (the stored role name stays `super_foreman`).
  - Language, reminder days and announcement type are dropdowns.
  - One **Download** button on Reports, Dashboard and Daily summary: Excel, PDF or CSV.
  - The same heading on every print and download: logo, title and date, then Project, Client, Main contractor
    and Consultant each on its own line. The daily summary prints on one A4 page.
  - Netlify's "Powered by Netlify" badge: turn it off under Project configuration › General › Powered by Netlify
    badge (if the plan allows); it is kept out of prints.
- **Build 5.6 (norms by crew and day):** More › Productivity norms
  - A norm is a crew and what it should finish in a day: 1 mason + 2 helpers, 10 hours, 20 blocks. The app works out the
    man-hours per unit (1.5) and, as before, one figure is behind efficiency, plans and alerts (`activity_norms.rate`,
    quantity per man-hour). Older norms keep their value and are shown as one worker for a normal day.
  - The company chooses the crew, hours, quantity and unit. Approvers can also type their own trade or unit, rename an
    activity, or take it off the site's lists and bring it back. A unit cannot change once a report or plan uses it.
  - Each activity is one line until it is opened. What needs a decision or a norm comes first.
  - In a report, a crew of a different mix than the norm's is shown beside it, for those who see norms. The efficiency is
    not corrected: every worker's hour counts the same.
  - The code is in `norms.js`; `tests/norms.sql` covers the database side.
- **Build 5.5 (the new look):**
  - Every dashboard and report page is made of white cards with borders. Parts that can fold start folded, with a count or a
    short result on the title; the main figures and what needs attention stay in view. The app remembers what each person
    opened. Prints and PDFs hold everything, folded or not. A part folds by adding `data-fold="name"` to a card whose first
    child is its `h2` (`data-unfolded` = starts open).
  - The main figures can be pressed and lead to the part that explains them.
  - **Efficiency colours by the company's own limits** (`app_settings.eff_limits`, start 90, 80 and 70; main admin, Admin ›
    Sites › Efficiency colours, or "Change limits" beside the key). One set of limits for screens, prints, downloads, the
    register filter and the alert. Use `effClass` in the app and `private.eff_is_low` in the database, never a fixed number.
  - **Only the uploaded logo** is shown: header, sign-in, prints, PDF and Excel. Without one the company's name is written.
    `logo.png` is no longer part of the app. The home-screen icons (`icon-192.png`, `icon-512.png`) are separate files.
  - **Planned works:** activities with a plan first, the others under "Not planned yet", each with a button to set its plan.
  - Short titles; the explanation is behind the "?" beside them.
- **Build 5.4 (the main admin can clean the system completely):** Admin › Recently deleted › **Clean up test data**
  - Also counts and removes signed QS statements and the photo and document files in storage, including files left by
    earlier deletions. A tick adds plant reports and machine logs. The count says what stays; changing a date or tick
    asks for a new count, so what is removed is always what was counted.
  - Files are removed through the storage API. Two new storage rules let only the main admin do it, and only for files
    whose report is neither on the register nor in the bin.
  - `tests/cleanup.sql` fails when a later build adds a table that the clean-up neither empties nor names as setup.
- **Build 5.3 (figures that keep themselves up to date):**
  - **Every worker accounted for** and every figure on the report form follow each change at once. Clearing a crew box to type
    a new number no longer loses the idle ticks and numbers typed further down; people on no work line take the idle time
    first (10 in the crew, 8 working, 2 idle all day = nobody missing); a line that has the whole crew keeps following it,
    also when a sent report is corrected; a number above the crew is corrected when the box is left; removing a trade
    removes its idle and extra time.
  - Today's targets on the form follow the place and the date. The plant crew's hours follow the machine's until typed.
  - **Open screens refresh themselves** (`live.js`): Home, dashboards, reports, plan progress, stopped days, plant and QS ask
    again every minute, and straight after a save, on return to the app and when the signal is back. A screen is drawn again
    only when a figure changed, in place, and never while someone is typing, choosing or has a window open. Lists, norms
    and settings are asked for every five minutes, also for an open report form. A new screen joins by adding its view to
    `LIVE_VIEWS` and its read functions to `LIVE_READS`.
- **Build 5.2 (the dashboard for project managers and executives):**
  - **Dashboard** opens on yesterday. Buttons for today, yesterday, week, month, whole project or chosen dates; filters for
    location, trade, activity, contractor, shift and approved only. One page: the main figures, what needs attention, each
    location, the work, why hours were lost, rework, and what the foremen wrote with their photos (`site_board`).
  - **Planned works** (first called "How the project is going"), always up to today and from approved reports: planned against done, the man-hours it should
    have taken, and where the extra ones went: rework, waiting, slower than expected (`hours_split`). It works without plans.
    Idle time names no activity, so it goes to the activity of the idle trade in the same report, or is shared by man-hours;
    the screen says when it is an estimate. Construction managers get the same for their own towers.
  - **Warning before work goes over:** spent so far, plus the work left at the hours it has taken until now. Shown above 10%
    over the planned man-hours once 5% of the plan is done. The percentage is a site setting; empty turns it off. The alert in
    the bell comes once, and again only if the work recovers and goes over a second time. It shows hours, never cost.
  - **Two ticks** in Admin choose who sees the split and who gets the alert. Money shows only with "See rates and cost".
  - A subcontractor added in Admin appears in the contractor filter by itself.
- **Build 5.1 (rework, marked by the engineer):**
  - The foreman's form gains nothing: he logs the work his crew did. "Rework" is no longer offered as an idle cause, so the
    same hours are not logged twice (older reports keep theirs).
  - Whoever checks a report has **This was rework** under each line of work. He picks the earlier work at that place (or
    "Older work, not in the app"), says how much of the line it was, and may give a reason. The app gives a hint when the
    planned quantity was already approved before the report. It can be changed until the report is approved.
  - Redone work stays in efficiency, workers and man-hours. It is left out of progress against the plan, targets and the QS
    quantities (`private.plan_quantity`).
  - `rework_summary(site, filters)` gives, for each activity, also per place and per contractor, from approved reports: the
    man-hours the plan and the good work should have taken by the norm, the man-hours spent, and the rework inside them.
    Labour cost only for people with "See rates and cost"; hours without a rate are counted apart. The
    project manager and executive dashboards show it (Build 5.2).
- **Build 5.0 (planned quantities by the project manager):**
  - **More › Planned quantities:** every activity with a box for its quantity and planned finish, for the whole site or
    one tower at a time. Paste a column from Excel, search, or show only what is not planned yet. Work that is reported
    but not planned is marked. **+ Add activity** puts a new activity on the list and in the report form at once.
  - **No double counting:** tower quantities are shares of the site total; the screen shows what is not shared yet and
    warns when the towers add up to more. With no site total typed, the planned towers are added up.
  - **Two new ticks:** "See the planned quantities" (construction manager, project manager, executive to start with) and
    "Set planned quantities and add activities" (project manager). Before, whoever could propose norms set the plan.
    People see the plan of their own places only, also when reading the database directly.
  - **On track or behind:** approved quantity / planned quantity is the %; waiting quantities are shown apart. The finish
    date at the recent pace (approved work of the last 14 days per working day, from the day the work started) is
    compared with the planned finish, beside the quantity needed per working day.
  - Fixed: someone who sees only some towers got a whole-site % that was too low. The whole-site row now shows only to
    people who see every place.
- **Build 4.9 (no second combined report for construction managers):**
  - Foreman, engineer, that engineer's construction manager, project manager. Once the construction manager signs an engineer's
    report it is with the project manager straight away. Nobody builds a manager's report any more.
  - Each engineer's **Reports to** (Admin, People) says which construction manager approves. With nobody set, any construction manager can.
  - Construction manager marked away: the person above, else the project manager, approves. Another construction manager does not.
  - Engineer away: the construction manager approves the crew reports and uses **Send for an engineer**; one signature sends and
    approves it. A construction manager's own crew report goes up the same way.
  - **Approve several** signs a batch of waiting engineers' reports once; each is approved on its own.
  - The project manager's Reports list the approved engineers' reports with a construction manager filter. They can comment, or
    send one back: it goes to the engineer and through the construction manager again.
  - The manager's deadline is now "Construction manager approves by"; an approval after it is marked late. The plant manager's report keeps using the same time.
  - Manager reports from before stay, open as before, and any still waiting can be accepted, sent back or fixed.
- **Build 4.8 (a foreman can always send; the company report):**
  - Missing or wrong efficiency data no longer stops a foreman. The form keeps every section; above Send it lists what is
    missing, and the report goes. Still required: date, place, at least one worker, an activity on every work line, and the signature.
  - The engineer (or whoever may verify or approve there) sees what is missing and fills it in with **Complete the report**. It stays the
    foreman's report, the step is in the sign-offs, and verifying or approving waits until it is complete. It can also be sent back.
    What the foreman first sent is kept (`reports.sent_as`).
  - An incomplete report's quantities, workers and man-hours count; it stays out of efficiency, suggested norms and cost per unit until
    completed. A missing photo, remark or typed "Other" reason does not touch the efficiency.
  - An engineer's or manager's own crew report counts as approved when sent, so it keeps the full checks.
  - **Company report**, the first page of Summary and a button on Home for whoever may open the dashboard: efficiency against the period before,
    workers, man-hours, hours lost and why, each activity's done and expected quantity and output per worker, and the reports to follow up.
    Day, week or month; print, PDF, Excel. Everything Summary showed before is under **Full summary**.
  - It covers direct labour (a report with no contractor counts as direct). **Company report: also subcontractors** (Settings, Report
    rules, off to start with) adds all subcontractors, everyone side by side, or one company at a time, each printed on its own.
- **Build 4.7 (the QS screen is hidden):**
  - The QS screen, its statements to approve, its entries in Reports and its three ticks are hidden for everyone. Nothing is deleted.
    A site admin brings it back with **Show the QS screen** (Settings, Report rules).
  - While it is off, signed man-hours statements do not lock labour rates. Rates stay under More, Labour rates.
- **Build 4.6 (figures that follow each other, simpler norms, managers approve instead of reporting):**
  - The report form updates live: change the crew and each activity's "who did it" counts follow, up or down;
    change or fix idle time and the hours follow. Work-line hours are worked out for you (10 h with 1 h idle gives 9),
    per trade, so idle for masons does not take hours off the helpers. Type your own hours and ↺ brings back the worked-out figure.
  - One idle line can cover several trades: tick the trades, and each defaults to the whole of that trade (change the count if fewer).
  - Norms say plainly what they are: work ONE worker does in ONE hour, not money, with a worked example that updates as you type.
  - Units come from a dropdown; the site admin keeps the list (Settings, Units).
  - New activities: type the English name and Hindi, Urdu and Arabic fill in from a built-in site glossary (words it does not know stay empty to type).
  - Every table has grid lines and wrapping headers; efficiency shows only the coloured %, status only an icon, with a legend under the table.
  - Construction managers no longer write crew reports (the admin can tick it back). A manager can approve crew reports in an
    engineer's place; those stay filed under that engineer and show in the manager's daily report as "no engineer has sent up".
  - An engineer's own crew report is approved when he sends it and goes into his area report; engineers see their own and their
    crews' daily reports, not the manager's. The up-the-line picker shows only that day's reports, today by default.
  - Catch up missed days: pick a date range, sign once, and one daily report is sent for each day with that day's reports only.
- **Build 4.5 (who did what, reports by level, one-tap sign-off, tips on every number):**
  - Verify and approve in one tap, on crew reports and area reports: review, comment, sign once. The sign-offs show
    one "Verified and approved" line with one signature. "Verify only" stays for passing a report up.
  - The Reports tab shows what comes up to you: the construction manager sees the engineers' area reports; the PM
    and executives see the manager's report, plant reports and QS statements. "Crew reports" is one tap away for
    whoever has that permission (new tick, on for managers, PM, executives and QS). Admin can switch it off in
    Site settings. A "Whose report" filter and a coloured tag on every row (foreman, charge hand, engineer,
    construction manager, plant, QS).
  - Contractor everywhere: on every report row of an area or manager report, productivity by activity split by
    contractor, a full contractor table (trades, workers, man-hours, work) instead of loose lines, the same inside
    each area of a manager report, the register on a phone, the daily summary's reports table, dashboard activities
    (which contractors) and lost time (which contractor and trade), weekly and monthly summaries, QS labour cost by
    activity, and the Excel labour, idle and equipment sheets.
  - "No norm set" instead of a dash wherever there is no agreed norm. The norm column is now called "Expected".
  - A tappable "?" on every number card and number column (dashboard, reports, summaries, QS, plant) saying what the
    number is and how it is worked out.
  - Role-by-role walkthrough fixes: efficiency showed "–" with no reason (now "No norm set"); "Norm pending" and
    "–" said the same thing two ways; "Target" meant both the norm quantity and the planned target (the norm one is
    now "Expected"); a manager report did not say which contractors were in each area; the combined report's Excel
    had no report rows or contractors; lost time did not say whose time it was; the PM's Reports mixed every
    foreman's report with the manager report.
- **Build 4.4 (which trades did each work line):**
  - When the crew has two or more trades, each work line asks "Who did it: how many of each trade" (e.g. shuttering:
    3 carpenters + 1 helper; rebar: 1 helper). The line's workers are their sum. Each line is then costed at those
    trades' own rates, so cost per m² or kg no longer mixes in other trades' rates; lines without it (one-trade crews,
    older reports) share what is left of the report's cost as before.
  - The app checks that no trade is booked on activities and idle time for more man-hours than it worked.
  - The report view shows who did each line; Copy yesterday and editing a returned report keep it.
- **Build 4.3 (idle time per trade, reasons for sending back, one form for several contractors):**
  - **Idle time per trade:** each idle line says whose time was lost (e.g. the 2 steel fixers waiting 3 h for rebar,
    not the carpenters). It is costed at that trade's rate (the line's trade, or the crew average for older lines),
    and the work lines carry the rest. The QS delay record shows the trade and a "Lost time by trade" table. The
    dashboard's trade filter now shows only that trade's lost time.
  - **Reasons for sending back, everywhere:** a returned crew report, area or manager rollup, plant report or QS
    statement shows a red box at the top, "Sent back by ... on ...: reason", and the reason sits in the checker's
    signature box in the sign-offs. The register shows the reason under "Returned".
  - **One form for several contractors:** "Add another contractor to this form" adds a tab for each contractor
    (direct, manpower supply, subcontract). Each tab has its own crew, hours, work, lost time, machines and notes;
    the day, shift, place and the sender's signature are shared. One "Send 2 reports" checks every tab first and
    saves one report per contractor. Home lists the form once.
  - **Overtime and day off per contractor:** a contractor can have its own overtime and day-off factors (e.g. 1
    for a manpower supply firm that bills overtime at its plain rate); empty uses the site's.
- **Build 4.2 (worked longer or shorter, one line per trade):**
  - "Did some of the crew work longer or shorter?" now sits below the crew and takes one line per trade, with
    "+ Add another trade" (e.g. 1 carpenter +3 h, 1 steel fixer +2 h, 1 helper +4 h). Each person's extra hours are costed at their own trade's rate for
    efficiency and labour cost (not payroll). The lines add up as extra man-hours (+9), never as a longer crew day;
    only the longest stay limits how long a work line may be.
  - The trade list said nothing until the crew was entered; it now says "Add the crew above first" and fills in
    as trades are added. Reports, drafts and queued reports from 4.0 and 4.1 keep their one line.
- **Build 4.1 (reports through the day, day off and holiday pay):**
  - **Reports in progress:** a foreman can start a report in the morning and add work as it is done; it is saved
    on the phone with every change and stays through closing the app, no signal and signing out (kept per person).
    Several can be open at once (one per place or contractor). Home lists them with Continue and Throw away; a
    report left from an earlier day asks to be sent or have its date changed.
  - **Day off and holiday rate:** every hour worked on the site's day off or a public holiday (a stopped day
    marked as holiday) is costed at the site's day off rate (Site settings, 1.5 by default), with no overtime
    factor on top. The QS man-hours statement says how many man-hours were on such days.
- **Build 4.0 (figures you can trust, ready for a 1 to 2 week field test):**
  - **Every paid hour is booked:** a report's man-hours go on work lines or idle time. Hours left over show as
    unbooked, count against efficiency and are costed apart as "not on any activity".
  - **Part of the crew works longer or shorter:** say how many people stayed on or came late / left early, by how
    many hours and in which trade. Longer hours are overtime; shorter hours come off overtime first. Paid,
    normal and overtime hours, cost and the QS statement all follow.
  - **Returned reports** are left out of every figure until sent again. Progress counts approved quantities only.
    Two reports claiming the same work on the same place and floor are flagged.
  - **QS proposes, PM approves:** only the QS sets norms and rates; engineers and construction managers can flag a
    norm with a reason. The PM sees the QS screen read-only and approves or returns QS statements. Cost is seen by
    the QS, PM and executives (others by permission).
  - **Machines** are costed on their own logged hours as one site plant cost, not split over activities. Labour
    cost per unit is labour only. Plant logs saved in 3.9 still total correctly.
  - **Numbers explain themselves:** contractor × trade table on summaries, "made by ... from N approved reports",
    signed vs now on combined reports, norm pending, rate missing.
  - **Admin:** every section folds; the header and permission headings stay on screen; a **Backup** page
    downloads the whole site as Excel or a zip of CSV files; "Another contractor, same place".
  - **Screens:** a "Today on site" card and approval tiles on the home screen for managers (the PM home no longer
    leans left); dashboard cards no longer leave gaps.
  - **Test day:** a realistic day on a clean site with every figure worked out by hand (`tests/test_day.sql`).
- **Build 3.9 (rates in one place, agreed norms, plant for the whole site):**
  - **Labour rates** (Admin and More): the general rate per trade on top, used for anyone paid by the hour who
    has no own rate. Below it, the contractors grouped by kind; tapping one opens its own rates (hourly rates per
    trade, or unit rates per activity for a subcontractor). Plant machine rates stay under Plant › Machine rates.
  - **One agreed norm per activity for the whole company.** Engineers and construction managers propose a norm,
    or flag one for review, with a reason and their figure. The other side can counter with a figure and a
    reason. Only the project manager or an executive (or the site admin) approves; their own figure is in force at
    once. While a proposal is open the old norm stays in force; an activity with no norm shows "Norm pending" and
    no efficiency. Who can propose and approve is set by ticks ("Propose a productivity norm" and the new
    "Approve productivity norms").
  - **Plant is for the whole site.** The plant log has a "Where it worked" note instead of a location, and the
    working hours can be split over several activities (activity + hours), each charged to its activity. Only a
    whole-site stop turns machines to standing. With a location picked on the dashboard, plant cost is left out
    and a note says why.
  - **Plant summary** tab for the plant manager: machine and crew hours, standing time by cause, and plant cost
    by machine and by activity, over any dates.
  - New sites start with the plant team on. Existing sites keep their setting (Admin › Site settings › Plant team).
  - When the plant team is off, operators, riggers, flagmen and signalmen on a foreman's report are costed as
    plant, not as crew labour, and the work-done step reminds the foreman not to count them in a work line.
  - Help on the report's photos: the 📷 on a work-done line is the proof of its quantity, and "Remarks, photos
    and files" lists what to attach.
- **Build 3.8 (cost that matches how each group is paid):**
  - **Paid by the hour** (direct labour, manpower supply, our own operators and riggers): workers × hours × the
    trade's rate, as before.
  - **Subcontractors** are paid for the work done: Labour rates › pick the subcontractor › a price per unit for
    each activity (per m², m³, kg ...), with start dates. Their cost = quantity done × unit rate. Their workers and
    hours still count for headcount and productivity but are never costed by the hour, and are kept out of the
    cost per man-hour. Old hourly rates on a subcontractor are ignored (the screen says so).
  - **Subcontractor delays** show hours lost and **work lost** (idle man-hours × the norm for the crew's main
    activity that day, else the crew's own output that day), with no AED. Work lost shows for every contractor on
    the QS delay record.
  - **Plant:** an optional overtime rate per machine type; working hours past the site's normal hours in one log
    are paid at it. A hired machine can be ticked "Comes with its own operator": its crew hours are logged but
    cost nothing beyond the machine rate.
  - The starting "Direct labour" contractor is set to type Direct labour (it was left as Subcontractor).
- **Build 3.7 (plant team):**
  - **Two new roles:** Plant manager and Plant supervisor, with their own ticks (plant log, plant check, plant
    report, see plant). When the site has no active plant manager (or he is away), the Construction manager does
    the plant checks and report.
  - **Turn it on per site:** Admin › Site settings › Plant team › "The plant team logs machines", with the time
    logs are due. While it is on, foremen no longer list machines or plant crew (operators, riggers, flagmen,
    signalmen); the plant team logs them instead.
  - **Daily plant log per machine:** shift, location, hours working, activity served, hours standing and why, and
    the plant crew. The plant supervisor logs, the plant manager checks (approve or send back), and a missing-log
    alert shows each machine on hire with no log.
  - **Plant manager's daily report** (WF-PR-0001) goes straight to the project manager to review.
  - **Rates:** machine rates by supplier with start dates (Plant › Machine rates); plant crew rates in Labour rates.
  - **Cost:** plant cost is charged to the activity served. Standing hours show as plant idle loss in AED.
    Plant hours are kept out of productivity. A machine on hire on a stopped day counts as standing, with the
    stop as the cause.
  - **Totals:** the dashboard cost card shows Construction, Plant and Site total, and cost per unit split into
    labour and plant. The same totals show for the plant manager, construction manager, PM, executive and QS
    (checked in the tests).
  - Help and tips on every plant screen, in English, Hindi, Urdu and Arabic.
- **Build 3.6:**
  - **A manager's own crew report** counts as approved when he sends it (marked "Own report, approved"), skips the
    engineer, and goes straight into his own manager's daily report. Every crew report goes up in one daily
    report only; a report already used is greyed out with where it went. The dashboard counts managers' own reports.
  - **Clearer names:** Engineer's daily report, Manager's daily report, "Daily reports up the line", and the
    Manager role shows as Construction manager. Headcount says Workers (Workers engaged, Workers by location,
    Workers by trade); Labour cost and man-hours keep their names.
  - **Report form:** Workers engaged lists only the trades added with "+ Add trade"; your usual trades come back
    next time; × takes a trade off.
  - **Labour rates with a start date:** a general rate per trade and a contractor's own rate per trade, on the
    contractor's form and on More › Labour rates. A new rate starts on a date; earlier days and months the QS
    signed never change. New "Set labour rates" tick (on for construction managers, project managers and QS;
    it includes seeing costs).
  - **Contractor types:** Direct labour, Subcontractor, Manpower supply, Plant hire, each its own group in the
    split, costs and QS man-hours.
  - **Phone dashboard:** the filter stays frozen at the very top on a solid band and shrinks to one slim line
    when you scroll; tap it to open the full filter.
  - A QS signature is marked "Figures changed since signing" if a report in that period changes afterwards.
- **Build 3.5:**
  - **Stopped days** (More › Stopped days): a holiday, weather, an incident or a client/authority order stops the
    whole site or some places for one or more days, entered ahead of time or afterwards (up to 60 days back).
    Managers stop their own places; the project manager and admins can stop the whole site ("Mark stopped days" tick).
    On a stopped day nothing counts: no missing report, no reminder, no late flag, no target; weekly targets shrink
    by the stopped days and planned-quantity finish dates skip them. Efficiency and man-hours only ever come from
    reports, so they are unchanged. Stops show on Home (today and tomorrow), dashboards, summaries, the WhatsApp
    text and, except holidays, the QS delay record.
  - A report on a day off or a stopped day counts on both sides of the tile ("11 of 11", not "11 of 10").
  - Only the person the manager reports to accepts a manager report.
  - One missing-reports list on the dashboard; targets rounded in exports.
- **Build 3.4:** fixes from the role-by-role check.
  - **Places reported:** the reports tile and missing reports count only places with a crew lead (or a report in
    the last 14 days) on working days. **Days off** (Friday by default) are set in Admin › Settings.
  - **Labour cost adds up:** a "Time not on any activity (incl. idle)" row and a total; overtime is costed at an
    **overtime rate** set by the admin (1.25 × by default).
  - **Man-hours not accounted for:** a dashboard card shows hours on no activity and not idle, by foreman.
  - **Exports:** "Expected (norm)" instead of "Target", Contractor and Direct / Sub columns, a Targets sheet;
    foremen's exports have no norm columns.
  - **Manager reports:** the project manager **accepts** them (no signature) or sends them back; only the person
    the manager reports to is alerted, not executives or QS.
  - **My week** runs Monday to Sunday. **QS delay record:** lost time by cause and contractor, machines standing,
    signed monthly.
  - Report numbers stay in send order.
- **Build 3.3:**
  - **Report flow:** the charge hand or foreman signs and sends; the engineer verifies (no signature) and approves
    (signed); the engineer sends a signed **area report** (one section per foreman) to the manager; the manager
    verifies and approves it and sends a **manager report** to the project manager, who can send it back with a
    comment. Executives can flag any report. The manager can approve when the engineer is away.
  - **New roles:** project manager and **quantity surveyor**. "Reports to" on each person, **My people** for
    managers (ticks, deadlines, away), comments and questions on reports.
  - **Targets:** daily or weekly targets per activity and location, with carry-over; target against actual on
    Home, the report form, the dashboard and the summaries. Foremen see the target, not the norm.
  - **Plan and targets** on one screen (two screens since build 5.0). People set them only for their own locations; the whole site is for admins
    and people with the all-locations tick.
  - **Contractors** (was Agency), each Direct or Sub, with a split view; **labour rates** and labour cost per unit.
  - **Summary** with Day, Week and Month; one **Share** button (Excel, PDF, CSV, WhatsApp, print).
  - **QS screen** (QS, project manager and executive by default, "QS screen" tick): BOQ code per activity, the
    monthly quantities sheet by BOQ item, location and contractor (all and approved), the contractor man-hours
    statement by trade (normal and overtime, cost with the costs tick), signed by the QS and shared as Excel or PDF.
    The QS can also set labour rates, comment and flag, but never sends or approves crew reports.
  - **Bell:** opening it clears the number, and only the newest 5 are kept.
  - **Help page** for every role, Home tip of the day (close it with ×), calculator help, sunlight button on phones.
  - **Admin:** re-add or reinstate the same ID, remove locations, "Floors and areas", deadlines, empty the bin,
    and (main admin) a clean-up of test data with a dry run first.

### How norms work

A norm is a crew and what it should finish in a day (1 mason + 2 helpers, 10 hours, 20 blocks). The app keeps it as
quantity per man-hour (20 ÷ 30 man-hours). For each work line the app works out the target (workers × hours × norm) and compares it with the
quantity done. A norm applies from a date: changing it never changes older reports. Until an activity has a
norm it shows "Norm pending" and is left out of efficiency. Engineers, managers and executives (the "set norms"
tick) add activities and norms under More › Productivity norms.

### The daily reminder

Each person sets their own time and days under More › My daily reminder. After that time, if they have not
sent a report that day, the bell shows a reminder and, while the app is open, the phone shows a notification.
For an alarm that rings even when the app is closed, they add it once to their phone calendar (iPhone/Outlook
file or Google Calendar link). Real push notifications to a closed app need a small server function and are
not part of this build.

Efficiency = earned hours ÷ spent hours (earned = quantity ÷ norm; spent = workers on the line × hours),
using the norm in force on the report date. It is never an average of percentages.

## Files

| Path | What it is |
| --- | --- |
| `index.html`, `app.js`, `tools.js`, `glossary.js`, `flow.js`, `plan.js`, `board.js`, `norms.js`, `live.js`, `lang.js`, `config.js`, `supabase.js`, `sw.js`, `manifest.json`, icons, `vendor/` | The app. Upload these to Netlify. |
| `vendor/qrcode.js` | QR code maker (MIT licence, Kazuhiko Arase). |
| `config.js` | Your Supabase project URL and publishable key. The only file you edit. |
| `lang.js` | Screen words in four languages (Hindi, Urdu, Arabic machine-translated: please have them checked). |
| `sql/001_setup.sql` | The whole database: tables, rules, functions, starting data, and adding people (no Edge Function). |
| `netlify.toml` | Netlify settings (no build; setup and test files are not served). |
| `tests/` | Database checks and browser checks (see below). |

## Setting it up (once)

Only two things to do: run one SQL file in Supabase, and drag one folder into Netlify.

1. **Supabase:** in **Authentication › Sign In / Providers**, turn **off** "Allow new users to sign up"
   (people are added by admins inside the app).
2. **Database:** SQL Editor › paste all of `sql/001_setup.sql` › Run. The last result lists 9 checks; every row must say `ok`.
   Run the same file again to upgrade an older build: it keeps all data.
3. **You as main admin:** in the SQL Editor run this one line with your own email, name, role and first password:
   `select public.setup_main_admin('you@example.com', 'Your Name', 'manager', 'YourPassword1');`
   (roles: `chargehand`, `super_foreman` (shown as Foreman), `engineer`, `manager`, `project_manager`, `executive`, `quantity_surveyor`).
4. **App settings:** `config.js` holds the Project URL and the **publishable** key (already filled in for the WF project).
   Never the secret / service_role key.
5. **Netlify:** Add new site › Deploy manually › drag in the app folder (or connect this repo, no build command, publish folder `.`).
6. Open the Netlify address on a phone, sign in, and use "Add to Home Screen" / "Install app".
7. Optional: to hide the Netlify badge, Netlify › Project configuration › Collaboration tools (Netlify Drawer) › off.
   The app already lifts its menu above the badge, so nothing is hidden either way.

There is no Edge Function: adding people, resetting passwords and switching people off are database functions
that only site admins can use, so no secret key exists anywhere in the app.

## Hosting it yourself

The `server` folder runs the app, the database, sign-in and photos on one computer of your own, with free
software: Docker Engine, self-hosted Supabase (pinned release) and Caddy. The app files are the same; the server
fills in `config.js` for itself.

- **Trial on a Windows PC:** install Ubuntu inside Windows (`wsl --install -d Ubuntu`), then double-click
  `server/ahcd-windows.cmd` and choose 1. It gives a temporary link for phones.
- **Real server on Ubuntu Server LTS:** `sudo bash server/ahcd install`, then `sudo ahcd help` for the rest:
  `move-data` (copies people, passwords, reports and photos from Supabase cloud, which is only read),
  `backup`, `restore`, `update`, `status`.
- **Check a server:** `ADDRESS=... LOGIN=... PASSWORD=... node tests/server_smoke.js fill` on a test server only.

## Adding people

More › Admin › People › **Add a person**: employee ID (for example `WF1234`) or email, name, role, locations
and the admin tick. Type a first password, or leave it empty and the app shows a **QR code** to send instead. People with an ID sign in with the ID; behind the scenes it is
`wf1234@wf.local`. Tap a person to change their role, locations, own ticks or password, or to switch them off.
Typing the ID of someone already on another site adds them here and keeps their name, role and password;
an ID that was switched off is brought back.

## Checks

- Database rules, on a throwaway local Postgres: `PGHOST=127.0.0.1 PGUSER=tester PGPASSWORD=tester bash tests/run_db_tests.sh` (694 checks).
- The real app in Chromium against a real Postgres: `cd tests && npm install && bash run_ui_tests.sh` (255 checks, on a 360 px phone screen and a computer screen, with screenshots when `SHOTS=folder` is set).

## Planned (not built yet)

- **Later, once the field test is done:** machine cost per activity, a trade on each work line, and named
  workers (so a shared helper is not counted twice).
- **Parked for later:** full payroll cost, plant hire contracts, and a full site-rules setup (holiday list,
  off-day and holiday rates, midday-break dates, week start, currency).

## Status

Build 5.6 is ready to field-test. Run `sql/001_setup.sql` again to upgrade an older database (it is safe to
re-run). It has been checked on a local copy of the database and in phone-sized and computer-sized browsers,
not yet on a live Supabase project or on real phones. The productivity norms start empty and are agreed per activity, and Hindi, Urdu and
Arabic need checking by site staff.
