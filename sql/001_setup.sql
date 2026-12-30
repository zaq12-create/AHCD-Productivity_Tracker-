-- =====================================================================
-- AHCD Productivity Tracker: database setup (build 3.3)
-- Run once in a NEW Supabase project: SQL Editor, paste, Run.
-- Safe to run again: it only adds what is missing and replaces functions.
-- The last result lists every check with "ok". Anything else means stop.
--
-- How the rules work
--   * Sites first, then locations inside a site. People see only the sites
--     they are members of, and inside a site only their assigned locations,
--     unless their role has "all_locations" or they are a site admin.
--   * Seven roles: chargehand, super_foreman (shown as Foreman), engineer, manager, project_manager, executive, quantity_surveyor.
--     What a role can do is a tick per site (role_permissions), and a person
--     can be given or refused a tick on their own (user_permissions).
--   * Admin is a separate tick per site (site_members.is_admin). The main
--     admin (profiles.is_main_admin) can also create sites.
--   * The app reads through row-level security and writes ONLY through the
--     functions below, which check the ticks. Nobody can insert or update a
--     table directly, so a phone calling the API cannot skip a rule.
-- =====================================================================

set client_min_messages = warning;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------- tables
create table if not exists public.sites (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9-]{2,12}$'),
  name text not null check (length(name) between 2 and 80),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (length(full_name) between 2 and 80),
  login_id text not null unique,                 -- employee ID or email, lower case
  role text not null check (role in ('chargehand','super_foreman','engineer','manager','project_manager','executive','quantity_surveyor','plant_manager','plant_supervisor')),
  is_main_admin boolean not null default false,
  language text not null default 'en' check (language in ('en','hi','ur','ar')),
  phone text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- build 3: each person's own daily reminder (time in UAE time, days 1=Mon .. 7=Sun)
alter table public.profiles add column if not exists remind_at time;
alter table public.profiles add column if not exists remind_days smallint[] not null default '{1,2,3,4,6,7}';

create table if not exists public.site_members (
  site_id uuid not null references public.sites (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  is_admin boolean not null default false,
  added_at timestamptz not null default now(),
  primary key (site_id, user_id)
);
create index if not exists site_members_user on public.site_members (user_id);

create table if not exists public.locations (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  code text not null check (length(code) between 1 and 12),
  name text not null check (length(name) between 1 and 60),
  sort_order integer not null default 0,
  active boolean not null default true,
  unique (site_id, code)
);

create table if not exists public.user_locations (
  user_id uuid not null references public.profiles (id) on delete cascade,
  location_id uuid not null references public.locations (id) on delete cascade,
  primary key (user_id, location_id)
);
create index if not exists user_locations_loc on public.user_locations (location_id);

create table if not exists public.permission_keys (
  key text primary key,
  label text not null,
  sort_order integer not null
);

create table if not exists public.role_permissions (
  site_id uuid not null references public.sites (id) on delete cascade,
  role text not null check (role in ('chargehand','super_foreman','engineer','manager','project_manager','executive','quantity_surveyor','plant_manager','plant_supervisor')),
  perm text not null references public.permission_keys (key) on delete cascade,
  allowed boolean not null,
  primary key (site_id, role, perm)
);

create table if not exists public.user_permissions (
  site_id uuid not null references public.sites (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  perm text not null references public.permission_keys (key) on delete cascade,
  allowed boolean not null,
  primary key (site_id, user_id, perm)
);

-- Lists. site_id null = shared by every site; a site can add its own.
create table if not exists public.trades (
  id uuid primary key default gen_random_uuid(),
  site_id uuid references public.sites (id) on delete cascade,
  key text not null,
  labels jsonb not null default '{}',             -- {"en":..,"hi":..,"ur":..,"ar":..}
  sort_order integer not null default 0,
  active boolean not null default true
);
create unique index if not exists trades_key on public.trades (coalesce(site_id, '00000000-0000-0000-0000-000000000000'::uuid), key);

create table if not exists public.idle_reasons (
  id uuid primary key default gen_random_uuid(),
  site_id uuid references public.sites (id) on delete cascade,
  key text not null,
  labels jsonb not null default '{}',
  sort_order integer not null default 0,
  active boolean not null default true
);
alter table public.idle_reasons add column if not exists party text check (party in ('client', 'us', 'sub', 'neutral'));
create unique index if not exists idle_reasons_key on public.idle_reasons (coalesce(site_id, '00000000-0000-0000-0000-000000000000'::uuid), key);

create table if not exists public.activities (
  id uuid primary key default gen_random_uuid(),
  site_id uuid references public.sites (id) on delete cascade,
  key text not null,
  labels jsonb not null default '{}',
  unit text not null check (length(unit) between 1 and 12),
  main_trade_key text,
  reference_rate numeric(12,3),                   -- the prototype's figure: a hint only, never used for efficiency
  sort_order integer not null default 0,
  active boolean not null default true
);
create unique index if not exists activities_key on public.activities (coalesce(site_id, '00000000-0000-0000-0000-000000000000'::uuid), key);

create table if not exists public.agencies (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  active boolean not null default true,
  unique (site_id, name)
);

-- Approved norms: output per man-hour, per site and activity, with history.
create table if not exists public.activity_norms (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  activity_id uuid not null references public.activities (id) on delete cascade,
  rate numeric(12,3) not null check (rate > 0),
  effective_from date not null,
  note text,
  set_by uuid references public.profiles (id),
  set_by_name text,
  set_at timestamptz not null default now(),
  unique (site_id, activity_id, effective_from)
);
-- build 5.6: a norm is set as a crew and what it finishes in a day: crew [{trade_id, key, workers}], hours, quantity (in the
-- activity's unit). rate stays the one figure every calculation reads: quantity / (workers x hours), now with 6 decimals so
-- that 20 blocks in 30 man-hours is not rounded. A norm from before has only its rate; crew, hours and quantity stay empty.
alter table public.activity_norms add column if not exists crew jsonb;
alter table public.activity_norms add column if not exists hours numeric(5,2);
alter table public.activity_norms add column if not exists quantity numeric(14,4);
do $$ begin if (select numeric_scale from information_schema.columns where table_schema = 'public' and table_name = 'activity_norms' and column_name = 'rate') < 6 then
  alter table public.activity_norms alter column rate type numeric(18,6); end if; end $$;

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null unique,                 -- made on the phone, so a report sent twice is saved once
  site_id uuid not null references public.sites (id),
  report_date date not null,
  shift text not null check (shift in ('day','night')),
  location_id uuid not null references public.locations (id),
  floor text not null default '' check (length(floor) <= 40),
  agency_id uuid references public.agencies (id),
  author_id uuid not null references public.profiles (id),
  author_name text not null,
  normal_hours numeric(4,1) not null check (normal_hours between 0 and 16),
  ot_hours numeric(4,1) not null default 0 check (ot_hours between 0 and 12),
  workers integer not null check (workers between 1 and 5000),
  idle_workers integer not null default 0 check (idle_workers >= 0),
  idle_reason_id uuid references public.idle_reasons (id),
  remarks text not null default '' check (length(remarks) <= 1000),
  status text not null default 'submitted' check (status in ('submitted','verified','approved','returned')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists reports_site_date on public.reports (site_id, report_date desc);
create index if not exists reports_loc_date on public.reports (location_id, report_date);
create index if not exists reports_author on public.reports (author_id, report_date desc);

create table if not exists public.report_labour (
  report_id uuid not null references public.reports (id) on delete cascade,
  trade_id uuid not null references public.trades (id),
  workers integer not null check (workers between 1 and 5000),
  primary key (report_id, trade_id)
);

create table if not exists public.report_work (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports (id) on delete cascade,
  activity_id uuid not null references public.activities (id),
  quantity numeric(12,2) not null check (quantity > 0),
  workers integer not null check (workers between 1 and 5000),
  line_no integer not null default 0
);
create index if not exists report_work_report on public.report_work (report_id);
-- build 4.4: how many of each trade worked on the line, [{trade_id, workers}]; empty for a one-trade crew and older lines
alter table public.report_work add column if not exists trades jsonb default '[]';
-- build 5.1: rework, marked by the engineer who checks the report (never by the foreman). rework_qty = how much of the
-- line's quantity was redone work (null = none). rework_report = the earlier report it redoes, same activity (null = work
-- from before the app). No foreign key: the link must survive the bin and a report sent again.
alter table public.report_work add column if not exists rework_qty numeric(12,2);
alter table public.report_work add column if not exists rework_report uuid;
alter table public.report_work add column if not exists rework_reason text;
alter table public.report_work add column if not exists rework_by text;
alter table public.report_work add column if not exists rework_at timestamptz;
alter table public.report_work drop constraint if exists report_work_rework_ok;
alter table public.report_work add constraint report_work_rework_ok check (rework_qty is null or (rework_qty > 0 and quantity is not null and rework_qty <= quantity));
alter table public.report_work drop constraint if exists report_work_rework_reason_ok;
alter table public.report_work add constraint report_work_rework_reason_ok check (rework_reason is null or rework_reason in ('poor', 'damaged', 'drawing', 'other'));
create index if not exists report_work_rework on public.report_work (rework_report) where rework_qty is not null;

create table if not exists public.report_photos (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports (id) on delete cascade,
  storage_path text not null unique,
  added_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
create index if not exists report_photos_report on public.report_photos (report_id);

-- Every step on a report: the audit trail and the sign-off table.
create table if not exists public.report_events (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports (id) on delete cascade,
  action text not null check (action in ('submit','edit','resubmit','verify','approve','verify_approve','return','reopen')),
  actor_id uuid not null references public.profiles (id),
  actor_name text not null,
  actor_role text not null,
  signature text,                                 -- data:image/png;base64,... drawn on the phone
  comment text not null default '' check (length(comment) <= 1000),
  at timestamptz not null default now()
);
create index if not exists report_events_report on public.report_events (report_id, at);

-- ------------------------------------------------------- build 2: settings
-- Company name and logo (one row): shown on the sign-in screen, so it is readable before sign-in
-- through public.public_branding() only.
create table if not exists public.app_settings (
  id integer primary key default 1 check (id = 1),
  company_name text not null default 'Al Hamra Construction & Development' check (length(company_name) between 2 and 80),
  logo text check (logo is null or (logo ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' and length(logo) <= 400000)),
  updated_at timestamptz not null default now(),
  updated_by_name text
);
insert into public.app_settings (id) values (1) on conflict do nothing;
-- build 5.5: each company decides what is a good efficiency: very good from, good from, low from (%); very low is everything under the last.
-- These three numbers are the only efficiency limits in the system: colours, words, filters and alerts all read them.
alter table public.app_settings add column if not exists eff_limits integer[] not null default '{90,80,70}';
alter table public.app_settings drop constraint if exists eff_limits_order;
alter table public.app_settings add constraint eff_limits_order check (array_length(eff_limits, 1) = 3 and array_position(eff_limits, null) is null
  and eff_limits[1] <= 200 and eff_limits[1] > eff_limits[2] and eff_limits[2] > eff_limits[3] and eff_limits[3] >= 1);
-- An efficiency that is under "good" needs attention. Compared as the whole % people see on the screen.
create schema if not exists private;
create or replace function private.eff_is_low(p numeric)
returns boolean language sql stable security definer set search_path = '' as $$
  select round(p * 100) < (select eff_limits[2] from public.app_settings where id = 1)
$$;

-- Site settings: branding, project details for printouts, working day and report rules.
alter table public.sites add column if not exists logo text;
alter table public.sites add column if not exists project_name text not null default '';
alter table public.sites add column if not exists project_code text not null default '';
alter table public.sites add column if not exists client text not null default '';
alter table public.sites add column if not exists main_contractor text not null default '';
alter table public.sites add column if not exists consultant text not null default '';
alter table public.sites add column if not exists report_prefix text not null default '';
alter table public.sites add column if not exists default_language text not null default 'en';
alter table public.sites add column if not exists default_hours numeric(4,1) not null default 8;
alter table public.sites add column if not exists cutoff_time time;          -- reports sent after this time on the report day are "late"
alter table public.sites add column if not exists photos_required boolean not null default false;
alter table public.sites add column if not exists idle_remark_pct integer;    -- remarks needed when idle is above this % of workers
alter table public.sites add column if not exists settings_updated_at timestamptz;
alter table public.sites add column if not exists settings_updated_by text;
do $$ begin
  alter table public.sites add constraint sites_settings_ok check (
    (logo is null or (logo ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' and length(logo) <= 400000))
    and length(project_name) <= 120 and length(project_code) <= 30 and length(client) <= 120
    and length(main_contractor) <= 120 and length(consultant) <= 120 and report_prefix ~ '^[A-Z0-9-]{0,12}$'
    and default_language in ('en','hi','ur','ar') and default_hours between 1 and 16
    and (idle_remark_pct is null or idle_remark_pct between 1 and 100));
exception when duplicate_object then null; end $$;

-- Report numbers (WF-TA-0001: prefix, location code, running number per location) and "late".
alter table public.reports add column if not exists report_no integer;
alter table public.reports add column if not exists report_code text;
alter table public.reports add column if not exists late boolean not null default false;
alter table public.reports add column if not exists idle_other text not null default '';   -- typed reason when "Other" is picked
do $$ begin alter table public.reports add constraint reports_idle_other_len check (length(idle_other) <= 200);
exception when duplicate_object then null; end $$;
create unique index if not exists reports_location_no on public.reports (location_id, report_no);
create index if not exists reports_code on public.reports (site_id, report_code);
-- Number any reports made before build 2, oldest first.
with n as (
  select r.id, l.code loc_code, coalesce(nullif(s.report_prefix, ''), s.code) prefix,
         coalesce((select max(x.report_no) from public.reports x where x.location_id = r.location_id), 0)
           + row_number() over (partition by r.location_id order by r.created_at, r.id) no
  from public.reports r join public.locations l on l.id = r.location_id join public.sites s on s.id = r.site_id
  where r.report_no is null)
update public.reports r set report_no = n.no, report_code = n.prefix || '-' || n.loc_code || '-' || lpad(n.no::text, 4, '0')
from n where n.id = r.id;

-- Attachments: photos and files (PDF, Word, Excel...) on a report.
alter table public.report_photos add column if not exists file_name text not null default '';
alter table public.report_photos add column if not exists mime text not null default 'image/jpeg';
alter table public.report_photos add column if not exists size_bytes integer;

-- In-app notifications (the bell): new reports for checkers, returned reports for writers.
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  report_id uuid references public.reports (id) on delete cascade,
  kind text not null check (kind in ('submitted','resubmitted','verified','returned','approved','reopened')),
  report_code text, location text, actor_name text, comment text not null default '',
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists notifications_user on public.notifications (user_id, created_at desc);

-- ------------------------------------------------------- build 3: richer reports
-- Hours per work line (empty = the report's normal + overtime hours).
alter table public.report_work add column if not exists hours numeric(4,1);
alter table public.report_work drop constraint if exists report_work_hours_ok;
alter table public.report_work add constraint report_work_hours_ok check (hours is null or hours between 0.5 and 28);
-- build 4.6: a work line's hours are worked out for you (idle time taken off), so they keep more decimals
alter table public.report_work alter column hours type numeric(8,4);

-- Idle time, one line per cause: how many workers stood idle and for how long. Lost man-hours = workers x hours.
-- reports.idle_workers / idle_reason_id / idle_other stay filled (total and first cause) for older screens.
create table if not exists public.report_idle (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports (id) on delete cascade,
  reason_id uuid references public.idle_reasons (id),
  workers integer not null check (workers between 1 and 5000),
  hours numeric(4,1) not null check (hours between 0.5 and 28),
  note text not null default '' check (length(note) <= 200),
  line_no integer not null default 0
);
create index if not exists report_idle_report on public.report_idle (report_id);
-- build 4.6: idle time can be a quarter of an hour (20 minutes = 0.33 h)
alter table public.report_idle alter column hours type numeric(6,2);
-- build 4.3: whose time was lost: the trade of the idle workers (e.g. steel fixers waiting for material while the
-- carpenters worked). Costed at that trade's rate. Lines sent before 4.3 have none and use the crew's average.
alter table public.report_idle add column if not exists trade_id uuid references public.trades (id);
-- build 4.8: a foreman can always send. What is missing or does not add up is kept on the report as a list of gaps
-- [{code, ...}] for the engineer to complete before he approves; a quantity not known is empty, never zero.
--   incomplete: a gap that touches the figures, so the report stays out of efficiency until it is completed
--   sent_as:    the lines exactly as the foreman sent them, when they had gaps (kept after the engineer completes them)
alter table public.reports add column if not exists gaps jsonb default '[]';
alter table public.reports add column if not exists incomplete boolean default false;
alter table public.reports add column if not exists sent_as jsonb;
alter table public.report_work alter column quantity drop not null;
alter table public.report_work drop constraint if exists report_work_workers_check;
alter table public.report_work add constraint report_work_workers_check check (workers between 0 and 5000);
alter table public.report_idle drop constraint if exists report_idle_workers_check;
alter table public.report_idle add constraint report_idle_workers_check check (workers between 0 and 5000);
alter table public.report_idle drop constraint if exists report_idle_hours_check;
alter table public.report_idle add constraint report_idle_hours_check check (hours between 0 and 28);
insert into public.report_idle (report_id, reason_id, workers, hours, note, line_no)
select r.id, r.idle_reason_id, r.idle_workers, least(greatest(r.normal_hours + r.ot_hours, 0.5), 28), r.idle_other, 1
from public.reports r where r.idle_workers > 0 and not exists (select 1 from public.report_idle i where i.report_id = r.id);

-- Cranes and equipment: a list like trades (shared or per site), and the hours on each report.
create table if not exists public.equipment_types (
  id uuid primary key default gen_random_uuid(),
  site_id uuid references public.sites (id) on delete cascade,
  key text not null,
  labels jsonb not null default '{}',
  sort_order integer not null default 0,
  active boolean not null default true
);
create unique index if not exists equipment_types_key on public.equipment_types (coalesce(site_id, '00000000-0000-0000-0000-000000000000'::uuid), key);

create table if not exists public.report_equipment (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports (id) on delete cascade,
  equipment_id uuid not null references public.equipment_types (id),
  units integer not null default 1 check (units between 1 and 50),
  hours_used numeric(4,1) not null default 0 check (hours_used between 0 and 24),     -- per unit
  hours_idle numeric(4,1) not null default 0 check (hours_idle between 0 and 24),     -- per unit, standing by
  note text not null default '' check (length(note) <= 200),
  line_no integer not null default 0,
  check (hours_used + hours_idle <= 24)
);
create index if not exists report_equipment_report on public.report_equipment (report_id);

-- Floors / zones per location: picked from a list, and a new one typed on a report is added to it.
create table if not exists public.location_floors (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations (id) on delete cascade,
  name text not null check (length(name) between 1 and 40),
  sort_order integer not null default 0
);
create unique index if not exists location_floors_name on public.location_floors (location_id, lower(name));
insert into public.location_floors (location_id, name)
select distinct on (location_id, lower(trim(floor))) location_id, trim(floor) from public.reports where trim(floor) <> ''
on conflict do nothing;

-- Planned quantities: % complete and a forecast finish. location_id null = the whole site.
create table if not exists public.activity_plans (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  activity_id uuid not null references public.activities (id),
  location_id uuid references public.locations (id) on delete cascade,
  planned_qty numeric(14,2) not null check (planned_qty > 0),
  start_date date,
  finish_date date,
  note text not null default '' check (length(note) <= 300),
  updated_at timestamptz not null default now(),
  updated_by_name text
);
create unique index if not exists activity_plans_key on public.activity_plans (site_id, activity_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- Weather: the site's position (for the forecast service) and the weather saved on each report.
alter table public.sites add column if not exists latitude numeric(8,5);
alter table public.sites add column if not exists longitude numeric(8,5);
alter table public.sites add column if not exists midday_break boolean not null default true;   -- UAE summer midday break, 15 Jun to 15 Sep, 12:30 to 15:00
alter table public.reports add column if not exists weather jsonb;

-- Photos and files can belong to one work line, idle cause or machine: w:<activity id>, i:<idle reason id>, e:<equipment id>.
alter table public.report_photos add column if not exists tag text not null default '';

-- QR sign-in: a one-time code an admin gives a person. Only a hash of the code is kept.
create table if not exists public.login_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  code_hash text not null unique,
  created_by uuid references public.profiles (id),
  created_by_name text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists login_codes_user on public.login_codes (user_id, created_at desc);

-- Deleting (admins only, with their password): a deleted report goes to the bin as a full copy and can be
-- put back for 30 days; a deleted site is hidden for 30 days, then removed. Every delete and restore is logged.
alter table public.sites add column if not exists deleted_at timestamptz;
alter table public.sites add column if not exists deleted_by_name text;
create table if not exists public.deleted_reports (
  id uuid primary key,                            -- the report's own id
  site_id uuid not null references public.sites (id) on delete cascade,
  location_id uuid,
  report_no integer,
  report_code text,
  report_date date,
  location text,
  author_name text,
  data jsonb not null,                            -- the report and all its lines, to put back exactly
  reason text not null default '',
  deleted_by uuid,
  deleted_by_name text,
  deleted_at timestamptz not null default now()
);
create index if not exists deleted_reports_site on public.deleted_reports (site_id, deleted_at desc);
create table if not exists public.admin_log (
  id bigint generated always as identity primary key,
  site_id uuid,
  site_name text,
  action text not null,
  detail text not null default '',
  actor_id uuid,
  actor_name text,
  at timestamptz not null default now()
);
create index if not exists admin_log_site on public.admin_log (site_id, at desc);

-- build 3.1: announcements on the Home screen (news, milestones, celebrations), with an optional photo
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  kind text not null default 'news' check (kind in ('news','milestone','achievement','celebration','safety')),
  title text not null check (length(title) between 2 and 80),
  body text not null default '' check (length(body) <= 600),
  photo text check (photo is null or (photo like 'data:image/%' and length(photo) <= 900000)),   -- small JPEG made on the phone
  show_until date,
  pinned boolean not null default false,
  author_id uuid references public.profiles (id) on delete set null,
  author_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists announcements_site on public.announcements (site_id, created_at desc);

-- ===================================================== build 3.3: tables
-- Who reports to whom, away, own deadline (per site).
alter table public.site_members add column if not exists reports_to uuid references public.profiles (id) on delete set null;
alter table public.site_members add column if not exists away boolean not null default false;
alter table public.site_members add column if not exists due_time time;
-- Deadlines for combined reports (crew reports keep cutoff_time).
alter table public.sites add column if not exists area_due_time time;
alter table public.sites add column if not exists manager_due_time time;
-- build 3.4: the weekly day off (no report expected) and the overtime pay factor for labour cost
alter table public.sites add column if not exists days_off smallint[] not null default '{5}';
alter table public.sites add column if not exists ot_factor numeric(4,2) not null default 1.25;
-- build 4.1: every hour worked on a site day off or a public holiday is paid at this factor (no overtime factor on top)
alter table public.sites add column if not exists offday_factor numeric(4,2) not null default 1.5;
-- build 4.3: a contractor can have its own overtime and day-off factors; empty means the site's
alter table public.agencies add column if not exists ot_factor numeric(4,2);
alter table public.agencies add column if not exists offday_factor numeric(4,2);
do $$ begin alter table public.agencies add constraint agencies_b43_ok check ((ot_factor is null or ot_factor between 1 and 3) and (offday_factor is null or offday_factor between 1 and 3));
exception when duplicate_object then null; end $$;
do $$ begin alter table public.sites add constraint sites_b41_ok check (offday_factor between 1 and 3);
exception when duplicate_object then null; end $$;
-- build 3.7: the plant team logs machines (foremen stop), and when plant logs are due
alter table public.sites add column if not exists plant_team boolean not null default false;
-- build 4.5: each Reports tab shows what comes up to that person (engineer: crew reports; construction manager:
-- engineers' area reports; PM and executives: the manager report, plant and QS reports). Off: everyone sees crew reports.
alter table public.sites add column if not exists reports_by_level boolean not null default true;
-- build 4.7: the QS screen (BOQ quantities, man-hours statements, delay record) is off unless a site turns it on
alter table public.sites add column if not exists qs_screen boolean not null default false;
-- build 4.8: the company report covers direct labour; when on, it can also show subcontractors, or everyone together
alter table public.sites add column if not exists report_all_labour boolean not null default false;
-- build 5.2: warn when an activity is heading over its planned man-hours by more than this percentage; empty = no warning
do $$ begin if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'sites' and column_name = 'over_plan_pct') then
  alter table public.sites add column over_plan_pct numeric default 10 check (over_plan_pct between 1 and 100); end if; end $$;
-- build 4.6: the units an activity can be measured in, picked from a list that admin keeps
alter table public.sites add column if not exists units text[] not null default array['m²','m³','m','kg','t','no','set','bag'];
alter table public.sites add column if not exists plant_due_time time;
do $$ begin alter table public.sites add constraint sites_b34_ok check (ot_factor between 1 and 3 and days_off <@ '{1,2,3,4,5,6,7}'::smallint[]);
exception when duplicate_object then null; end $$;
-- Contractors (the old "agencies"): direct labour or subcontractor.
alter table public.agencies add column if not exists kind text not null default 'sub';
alter table public.agencies drop constraint if exists agencies_kind_ok;
alter table public.agencies add constraint agencies_kind_ok check (kind in ('direct', 'sub', 'supply', 'plant'));   -- build 3.6: manpower supply, plant hire
-- A removed location stays only for the reports that used it.
alter table public.locations add column if not exists removed_at timestamptz;

-- Combined reports: an engineer's area report (from approved crew reports) and a manager's report (from approved area reports).
create table if not exists public.rollups (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  level text not null check (level in ('area', 'manager')),
  report_date date not null,
  title text not null check (length(title) between 1 and 120),
  location_ids uuid[] not null default '{}',
  report_ids uuid[] not null default '{}',
  child_ids uuid[] not null default '{}',
  author_id uuid not null references public.profiles (id),
  author_name text not null, author_role text not null,
  notes text not null default '' check (length(notes) <= 2000),
  status text not null default 'sent' check (status in ('sent', 'verified', 'approved', 'returned')),
  code text,
  late boolean not null default false,
  sent_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.rollups add column if not exists signed_totals jsonb;   -- build 4.0: the totals at the moment it was signed
-- build 4.9: an approved engineer's report goes straight to the project manager. "cover": sent by the construction manager
-- in the engineer's place (or his own crew reports), approved by the same signature. "approved_late": approved after the approve-by time.
alter table public.rollups add column if not exists cover boolean not null default false;
alter table public.rollups add column if not exists approved_late boolean not null default false;
create index if not exists rollups_site_date on public.rollups (site_id, report_date desc);

create table if not exists public.rollup_events (
  id uuid primary key default gen_random_uuid(),
  rollup_id uuid not null references public.rollups (id) on delete cascade,
  action text not null check (action in ('send', 'resend', 'verify', 'approve', 'verify_approve', 'return', 'send_back', 'accept')),
  actor_id uuid not null references public.profiles (id), actor_name text not null, actor_role text not null,
  signature text, comment text not null default '' check (length(comment) <= 1000),
  at timestamptz not null default now()
);
create index if not exists rollup_events_rollup on public.rollup_events (rollup_id, at);

-- Comments, questions, answers, send-backs and flags, on a crew report or a combined report.
create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  report_id uuid references public.reports (id) on delete cascade,
  rollup_id uuid references public.rollups (id) on delete cascade,
  kind text not null check (kind in ('comment', 'question', 'answer', 'send_back', 'flag')),
  author_id uuid not null references public.profiles (id), author_name text not null, author_role text not null,
  body text not null check (length(body) between 1 and 1000),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  check (report_id is not null or rollup_id is not null)
);
create index if not exists comments_report on public.comments (report_id, created_at);
create index if not exists comments_rollup on public.comments (rollup_id, created_at);

-- Targets: a quantity per day, or per week (split over the working days that are left).
create table if not exists public.targets (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  activity_id uuid not null references public.activities (id) on delete cascade,
  location_id uuid references public.locations (id) on delete cascade,
  period text not null check (period in ('day', 'week')),
  quantity numeric(14,2) not null check (quantity > 0),
  days smallint[] not null default '{1,2,3,4,6,7}',
  start_date date not null,
  end_date date,
  note text not null default '' check (length(note) <= 300),
  set_by_name text,
  updated_at timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);
create index if not exists targets_site on public.targets (site_id);

-- Labour rates per hour (AED), per trade, optionally per contractor. Seen only with the "see costs" tick.
create table if not exists public.labour_rates (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  trade_id uuid not null references public.trades (id) on delete cascade,
  agency_id uuid references public.agencies (id) on delete cascade,
  rate numeric(10,2) not null check (rate > 0 and rate < 10000)
);
-- build 3.6: a rate applies from a date; each report is costed at the rate in force on its day
alter table public.labour_rates add column if not exists valid_from date not null default '2000-01-01';
drop index if exists public.labour_rates_one;
create unique index if not exists labour_rates_one_from on public.labour_rates (site_id, trade_id, coalesce(agency_id, '00000000-0000-0000-0000-000000000000'::uuid), valid_from);
-- build 3.6: a crew report sent by someone who sends the manager's daily report counts as approved at once
alter table public.reports add column if not exists self_approved boolean not null default false;
-- build 4.0: part of the crew worked longer (e.g. 4 of 10 carpenters did 4 more hours: overtime) or shorter
-- (late_hours below 0, e.g. 2 joined at 10:00 or left early: their missing hours come off overtime first, then normal hours).
alter table public.reports add column if not exists late_workers integer not null default 0 check (late_workers >= 0);
alter table public.reports add column if not exists late_hours numeric(4,1) not null default 0 check (late_hours between -16 and 12);
alter table public.reports add column if not exists late_trade_id uuid references public.trades (id);   -- the trade of those who stayed
-- paid man-hours of the report: the whole crew's hours plus the extra hours of those who stayed longer
alter table public.reports add column if not exists paid_mh numeric generated always as (workers * (normal_hours + ot_hours) + late_workers * late_hours) stored;
-- build 4.2: worked longer or shorter is one line per trade (e.g. 1 carpenter +3 h, 1 steel fixer +2 h, 1 helper +4 h),
-- each paid at its own trade's rate. The crew's day gets as much longer as the longest line, not the sum of the lines.
create table if not exists public.report_late (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.reports (id) on delete cascade,
  trade_id uuid not null references public.trades (id),
  workers integer not null check (workers > 0),
  hours numeric(4,1) not null check (hours between -16 and 12 and hours <> 0)
);
create index if not exists report_late_report on public.report_late (report_id);
-- paid man-hours are now kept by a trigger (the crew's hours plus every line's people x hours)
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reports' and column_name = 'paid_mh' and is_generated = 'ALWAYS') then
    alter table public.reports alter column paid_mh drop expression;
  end if;
end $$;
insert into public.report_late (report_id, trade_id, workers, hours)
  select r.id, coalesce(r.late_trade_id, (select rl.trade_id from public.report_labour rl where rl.report_id = r.id order by rl.workers desc limit 1)), r.late_workers, r.late_hours
  from public.reports r
  where r.late_workers > 0 and r.late_hours <> 0 and not exists (select 1 from public.report_late x where x.report_id = r.id)
    and exists (select 1 from public.report_labour rl where rl.report_id = r.id);
create or replace function private.reports_paid_mh()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.paid_mh := new.workers * (new.normal_hours + new.ot_hours) + coalesce((select sum(x.workers * x.hours) from public.report_late x where x.report_id = new.id), 0);
  return new;
end $$;
drop trigger if exists reports_paid_mh on public.reports;
create trigger reports_paid_mh before insert or update on public.reports for each row execute function private.reports_paid_mh();
update public.reports set late_workers = 0, late_hours = 0, late_trade_id = null where late_workers <> 0 or late_hours <> 0 or late_trade_id is not null;
-- build 3.6: what a QS signature was given on (totals), to show when the figures change after signing

-- Quantity surveyor (build 3.3): a BOQ reference per activity, and the QS sign-off of a period's statements.
create table if not exists public.activity_boq (
  site_id uuid not null references public.sites (id) on delete cascade,
  activity_id uuid not null references public.activities (id) on delete cascade,
  code text not null check (length(code) between 1 and 40),
  description text not null default '' check (length(description) <= 300),
  set_by_name text,
  updated_at timestamptz not null default now(),
  primary key (site_id, activity_id)
);

create table if not exists public.qs_signoffs (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  kind text not null check (kind in ('quantities', 'manhours', 'delays')),
  from_date date not null,
  to_date date not null,
  agency_id uuid references public.agencies (id) on delete set null,
  note text not null default '' check (length(note) <= 300),
  signature text not null,
  user_id uuid references public.profiles (id),
  name text not null,
  role text,
  at timestamptz not null default now(),
  check (to_date >= from_date)
);
create index if not exists qs_signoffs_site on public.qs_signoffs (site_id, from_date);
alter table public.qs_signoffs drop constraint if exists qs_signoffs_kind_check;
alter table public.qs_signoffs add constraint qs_signoffs_kind_check check (kind in ('quantities', 'manhours', 'delays'));
alter table public.qs_signoffs add column if not exists figures jsonb;
-- build 4.0: the project manager (or an executive) approves or returns a statement the QS signed
alter table public.qs_signoffs add column if not exists status text not null default 'signed' check (status in ('signed', 'approved', 'returned'));
alter table public.qs_signoffs add column if not exists review_name text;
alter table public.qs_signoffs add column if not exists review_role text;
alter table public.qs_signoffs add column if not exists review_signature text;
alter table public.qs_signoffs add column if not exists review_note text;
alter table public.qs_signoffs add column if not exists review_at timestamptz;

-- build 3.5: stopped days. A planned holiday, bad weather, an incident or an authority order stops the whole site
-- (location_ids null) or some places for one or more days. Nothing is expected from a stopped place on a stopped day:
-- no missing report, no reminder, no target, no late flag.
create table if not exists public.site_stops (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  from_date date not null,
  to_date date not null,
  location_ids uuid[],
  reason text not null check (reason in ('holiday', 'weather', 'incident', 'authority', 'other')),
  note text not null default '' check (length(note) <= 300),
  created_by uuid references public.profiles (id) on delete set null,
  created_name text not null default '',
  created_at timestamptz not null default now(),
  check (to_date >= from_date and to_date - from_date <= 60),
  check (location_ids is null or cardinality(location_ids) > 0)
);
create index if not exists site_stops_site on public.site_stops (site_id, from_date, to_date);

alter table public.notifications add column if not exists rollup_id uuid references public.rollups (id) on delete cascade;
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('submitted','resubmitted','verified','returned','approved','reopened',
  'rollup_sent','rollup_verified','rollup_approved','rollup_ready','rollup_returned','sent_back','flag','question','comment','answer','over_plan'));
alter table public.notifications add column if not exists data jsonb;   -- build 5.2: the figures of an over_plan alert
alter table public.rollup_events drop constraint if exists rollup_events_action_check;
alter table public.rollup_events add constraint rollup_events_action_check check (action in ('send', 'resend', 'verify', 'approve', 'verify_approve', 'return', 'send_back', 'accept'));
alter table public.report_events drop constraint if exists report_events_action_check;
alter table public.report_events add constraint report_events_action_check check (action in ('submit','edit','resubmit','verify','approve','verify_approve','return','reopen','complete'));
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('chargehand','super_foreman','engineer','manager','project_manager','executive','quantity_surveyor','plant_manager','plant_supervisor'));
alter table public.role_permissions drop constraint if exists role_permissions_role_check;
alter table public.role_permissions add constraint role_permissions_role_check check (role in ('chargehand','super_foreman','engineer','manager','project_manager','executive','quantity_surveyor','plant_manager','plant_supervisor'));

-- One-off changes to data already in a database (each runs once, even if this file is run again).
create table if not exists private.applied_changes (key text primary key, at timestamptz not null default now());

-- -------------------------------------------------------------- seed keys
insert into public.permission_keys (key, label, sort_order) values
  ('submit',         'Submit a daily report', 1),
  ('view_location',  'See every report in their locations, not only their own', 2),
  ('edit_own',       'Edit own report until it is verified', 3),
  ('verify',         'Verify or return a report (signed)', 4),
  ('approve',        'Approve or return a verified report (signed)', 5),
  ('loc_dashboard',  'Location dashboard (their locations)', 6),
  ('exec_dashboard', 'Executive dashboard (all locations of the site)', 7),
  ('export',         'Export Excel, CSV, PDF and the WhatsApp summary', 8),
  ('set_norms',      'Propose a productivity norm, or flag one for review with a reason', 9),
  ('all_locations',  'See all locations of the site without being assigned', 10),
  ('area_report',    'Send a combined area report from approved crew reports (signed)', 11),
  ('review_area',    'Verify and approve the area reports of engineers, or send one in an engineer''s place (signed)', 12),
  ('manager_report', 'Own crew reports count as approved when sent; finish manager reports from before build 4.9', 13),
  ('send_back',      'Send a combined report back for review with a comment', 14),
  ('flag',           'Flag a report with a question', 15),
  ('see_costs',      'See rates and cost (labour and plant)', 16),
  ('set_targets',    'Set daily and weekly targets', 17),
  ('manage_team',    'Manage the people who report to them (ticks, deadlines, away)', 18),
  ('all_sites',      'Dashboard across all their sites', 19),
  ('qs_view',        'QS screen: read BOQ codes, monthly quantities, man-hours and delays', 20),
  ('stop_days',      'Mark stopped days (holidays, weather, incidents) for their places', 21),
  ('set_rates',      'Set labour and machine rates (includes seeing costs)', 22),
  ('plant_log',      'Log machines: hours working and standing, activity served and plant crew', 23),
  ('plant_check',    'Check plant logs (a construction manager only when no plant manager is on site)', 24),
  ('plant_report',   'Send the plant manager''s daily report and manage the machines list', 25),
  ('plant_view',     'See the plant figures of the whole site', 26),
  ('approve_norms',  'Approve productivity norms (one norm per activity for every site)', 27),
  ('qs_edit',        'QS: sign QS statements and edit BOQ codes', 28),
  ('qs_approve',     'Approve or return a signed QS statement (signed)', 29),
  ('crew_reports',   'Open the Crew reports list (every foreman''s report), besides the reports that come up to them', 30),
  ('see_plans',      'See the planned quantities of their places', 31),
  ('set_plans',      'Set planned quantities and add activities', 32),
  ('see_split',      'See why extra man-hours were spent, and the warning before an activity goes over', 33),
  ('alert_over',     'Get an alert when an activity is heading over its planned man-hours', 34)
on conflict (key) do update set label = excluded.label, sort_order = excluded.sort_order;

-- Starting ticks for a new site (Abdul's table, 14 Dec 2026).
create or replace function private.default_allowed(p_role text, p_perm text)
returns boolean language sql immutable set search_path = '' as $$
  select case p_perm
    when 'submit'         then p_role in ('chargehand','super_foreman','engineer')   -- build 4.6: not the construction manager
    when 'view_location'  then true
    when 'edit_own'       then p_role in ('engineer','manager')   -- charge hands and foremen change a report only when it is returned to them
    when 'verify'         then p_role in ('engineer','manager')   -- build 3.3: the engineer checks and approves crew reports,
    when 'approve'        then p_role in ('engineer','manager')   --   the manager can step in when the engineer is away
    when 'loc_dashboard'  then p_role in ('engineer','manager','project_manager','executive','quantity_surveyor')
    when 'exec_dashboard' then p_role in ('project_manager','executive','quantity_surveyor')
    when 'export'         then p_role in ('super_foreman','engineer','manager','project_manager','executive','quantity_surveyor','plant_manager')
    when 'set_norms'      then p_role in ('engineer','manager','quantity_surveyor')
    when 'all_locations'  then p_role in ('project_manager','executive','quantity_surveyor','plant_manager','plant_supervisor')
    when 'area_report'    then p_role = 'engineer'
    when 'review_area'    then p_role = 'manager'
    when 'manager_report' then p_role = 'manager'
    when 'send_back'      then p_role in ('project_manager','executive')
    when 'flag'           then p_role in ('project_manager','executive','quantity_surveyor')
    when 'see_costs'      then p_role in ('project_manager','executive','quantity_surveyor')
    when 'set_targets'    then p_role in ('engineer','manager','project_manager')
    when 'manage_team'    then p_role in ('manager','project_manager','plant_manager')
    when 'all_sites'      then p_role = 'executive'
    when 'qs_view'        then p_role in ('project_manager','executive','quantity_surveyor')
    when 'stop_days'      then p_role in ('manager','project_manager')
    when 'set_rates'      then p_role = 'quantity_surveyor'
    when 'qs_edit'        then p_role = 'quantity_surveyor'
    when 'qs_approve'     then p_role in ('project_manager','executive')
    when 'plant_log'      then p_role in ('plant_manager','plant_supervisor')
    when 'plant_check'    then p_role in ('plant_manager','manager')
    when 'plant_report'   then p_role in ('plant_manager','manager')
    when 'approve_norms'  then p_role in ('project_manager','executive')
    when 'plant_view'     then p_role in ('plant_manager','plant_supervisor','manager','project_manager','executive','quantity_surveyor')
    when 'crew_reports'   then p_role in ('manager','project_manager','executive','quantity_surveyor')
    when 'see_plans'      then p_role in ('manager','project_manager','executive')
    when 'set_plans'      then p_role = 'project_manager'
    when 'see_split'      then p_role in ('manager','project_manager','executive')
    when 'alert_over'     then p_role in ('manager','project_manager')
    else false end
$$;

create or replace function private.seed_site_permissions(p_site uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.role_permissions (site_id, role, perm, allowed)
  select p_site, r, k.key, private.default_allowed(r, k.key)
  from unnest(array['chargehand','super_foreman','engineer','manager','project_manager','executive','quantity_surveyor','plant_manager','plant_supervisor']) r
  cross join public.permission_keys k
  on conflict do nothing;
$$;

-- ------------------------------------------------------------- who am I
create or replace function private.me_active()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select active from public.profiles where id = (select auth.uid())), false)
$$;

create or replace function private.is_main_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select is_main_admin and active from public.profiles where id = (select auth.uid())), false)
$$;

create or replace function private.is_member(p_site uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.me_active() and not exists (select 1 from public.sites d where d.id = p_site and d.deleted_at is not null)
    and (private.is_main_admin() or exists (
    select 1 from public.site_members m join public.sites s on s.id = m.site_id
    where m.site_id = p_site and m.user_id = (select auth.uid()) and s.active))
$$;

create or replace function private.is_site_admin(p_site uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.me_active() and (private.is_main_admin() or exists (
    select 1 from public.site_members m where m.site_id = p_site and m.user_id = (select auth.uid()) and m.is_admin))
$$;

-- A tick for the signed-in person on a site: their own override first, then their role's.
create or replace function private.can_tick(p_site uuid, p_perm text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_member(p_site) and coalesce(
    (select allowed from public.user_permissions where site_id = p_site and user_id = (select auth.uid()) and perm = p_perm),
    (select rp.allowed from public.role_permissions rp join public.profiles p on p.role = rp.role
      where rp.site_id = p_site and p.id = (select auth.uid()) and rp.perm = p_perm),
    false)
$$;
-- build 3.6: "Set labour rates" also lets you see costs
create or replace function private.can(p_site uuid, p_perm text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_tick(p_site, p_perm) or (p_perm = 'see_costs' and private.can_tick(p_site, 'set_rates'))
      or (p_perm = 'see_plans' and private.can_tick(p_site, 'set_plans'))
$$;

create or replace function private.can_see_location(p_loc uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.locations l
    where l.id = p_loc and private.is_member(l.site_id) and (
      private.is_site_admin(l.site_id) or private.can(l.site_id, 'all_locations')
      or exists (select 1 from public.user_locations ul where ul.location_id = l.id and ul.user_id = (select auth.uid()))))
$$;

create or replace function private.can_see_report(p_report uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.reports r
    where r.id = p_report and (
      (r.author_id = (select auth.uid()) and private.is_member(r.site_id))
      or (private.can_see_location(r.location_id) and (
            private.can(r.site_id, 'view_location') or private.can(r.site_id, 'verify')
            or private.can(r.site_id, 'approve') or private.is_site_admin(r.site_id)))))
$$;

-- Locations the signed-in person may see on a site (for lists and dashboards).
create or replace function private.my_locations(p_site uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select l.id from public.locations l
  where l.site_id = p_site and private.is_member(p_site) and (
    private.is_site_admin(p_site) or private.can(p_site, 'all_locations')
    or exists (select 1 from public.user_locations ul where ul.location_id = l.id and ul.user_id = (select auth.uid())))
$$;

-- Planned quantities and targets: people work only in their own locations. The whole site
-- (no location) is for site admins and people ticked for all locations.
create or replace function private.check_my_location(p_site uuid, p_loc uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_loc is null then
    if not (private.is_site_admin(p_site) or private.can(p_site, 'all_locations')) then
      raise exception 'LOCATION_NEEDED' using hint = 'Pick one of your locations. Only admins set the whole site.'; end if;
  elsif p_loc not in (select private.my_locations(p_site)) then
    raise exception 'LOCATION_NOT_YOURS' using hint = 'You can only do this for your own locations.';
  end if;
end $$;

grant execute on all functions in schema private to authenticated;

-- ------------------------------------------------------ row-level security
do $$ declare t text; begin
  foreach t in array array['sites','profiles','site_members','locations','user_locations','permission_keys',
    'role_permissions','user_permissions','trades','idle_reasons','activities','agencies','activity_norms',
    'reports','report_labour','report_work','report_photos','report_events','app_settings','notifications',
    'report_idle','equipment_types','report_equipment','location_floors','activity_plans','login_codes','deleted_reports','admin_log','announcements',
    'rollups','rollup_events','comments','targets','labour_rates','activity_boq','qs_signoffs','site_stops','report_late'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

drop policy if exists sel on public.sites;
create policy sel on public.sites for select to authenticated using (private.is_member(id));
drop policy if exists sel on public.profiles;
create policy sel on public.profiles for select to authenticated using (
  id = (select auth.uid()) or private.is_main_admin() or exists (
    select 1 from public.site_members a join public.site_members b on a.site_id = b.site_id
    where a.user_id = (select auth.uid()) and b.user_id = profiles.id));
drop policy if exists sel on public.site_members;
create policy sel on public.site_members for select to authenticated using (private.is_member(site_id));
drop policy if exists sel on public.locations;
create policy sel on public.locations for select to authenticated using (private.is_member(site_id));
drop policy if exists sel on public.user_locations;
create policy sel on public.user_locations for select to authenticated using (
  user_id = (select auth.uid()) or exists (select 1 from public.locations l where l.id = location_id and private.is_site_admin(l.site_id)));
drop policy if exists sel on public.permission_keys;
create policy sel on public.permission_keys for select to authenticated using (private.me_active());
drop policy if exists sel on public.role_permissions;
create policy sel on public.role_permissions for select to authenticated using (private.is_member(site_id));
drop policy if exists sel on public.user_permissions;
create policy sel on public.user_permissions for select to authenticated using (
  (user_id = (select auth.uid()) and private.is_member(site_id)) or private.is_site_admin(site_id));
drop policy if exists sel on public.trades;
create policy sel on public.trades for select to authenticated using (private.me_active() and (site_id is null or private.is_member(site_id)));
drop policy if exists sel on public.idle_reasons;
create policy sel on public.idle_reasons for select to authenticated using (private.me_active() and (site_id is null or private.is_member(site_id)));
drop policy if exists sel on public.activities;
create policy sel on public.activities for select to authenticated using (private.me_active() and (site_id is null or private.is_member(site_id)));
drop policy if exists sel on public.agencies;
create policy sel on public.agencies for select to authenticated using (private.is_member(site_id));
drop policy if exists sel on public.activity_norms;
create policy sel on public.activity_norms for select to authenticated using (private.is_member(site_id));
drop policy if exists sel on public.reports;
create policy sel on public.reports for select to authenticated using (private.can_see_report(id));
drop policy if exists sel on public.report_labour;
create policy sel on public.report_labour for select to authenticated using (private.can_see_report(report_id));
drop policy if exists sel on public.report_late;
create policy sel on public.report_late for select to authenticated using (private.can_see_report(report_id));
drop policy if exists sel on public.report_work;
create policy sel on public.report_work for select to authenticated using (private.can_see_report(report_id));
drop policy if exists sel on public.report_photos;
create policy sel on public.report_photos for select to authenticated using (private.can_see_report(report_id));
drop policy if exists sel on public.report_events;
create policy sel on public.report_events for select to authenticated using (private.can_see_report(report_id));
drop policy if exists sel on public.notifications;
create policy sel on public.notifications for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists sel on public.app_settings;
create policy sel on public.app_settings for select to authenticated using (true);
-- build 3.3
drop policy if exists sel on public.rollups;
create policy sel on public.rollups for select to authenticated using (private.is_member(site_id));
drop policy if exists sel on public.rollup_events;
create policy sel on public.rollup_events for select to authenticated using (exists (select 1 from public.rollups r where r.id = rollup_id and private.is_member(r.site_id)));
drop policy if exists sel on public.comments;
create policy sel on public.comments for select to authenticated using (private.is_member(site_id));
drop policy if exists sel on public.targets;
create policy sel on public.targets for select to authenticated using (private.is_member(site_id));
drop policy if exists sel on public.labour_rates;
create policy sel on public.labour_rates for select to authenticated using (private.can(site_id, 'see_costs') or private.is_site_admin(site_id));
drop policy if exists sel on public.activity_boq;
create policy sel on public.activity_boq for select to authenticated using (private.is_member(site_id));
drop policy if exists sel on public.qs_signoffs;
create policy sel on public.qs_signoffs for select to authenticated using (private.can(site_id, 'qs_view') or private.is_site_admin(site_id));
drop policy if exists sel on public.site_stops;
create policy sel on public.site_stops for select to authenticated using (private.is_member(site_id));
drop policy if exists sel on public.deleted_reports;
create policy sel on public.deleted_reports for select to authenticated using (private.is_site_admin(site_id));
drop policy if exists sel on public.announcements;
create policy sel on public.announcements for select to authenticated using (private.is_member(site_id));
drop policy if exists sel on public.admin_log;
create policy sel on public.admin_log for select to authenticated using (private.is_main_admin() or private.is_site_admin(site_id));
drop policy if exists sel on public.login_codes;
create policy sel on public.login_codes for select to authenticated using (false);   -- read only through the admin functions
drop policy if exists sel on public.report_idle;
create policy sel on public.report_idle for select to authenticated using (private.can_see_report(report_id));
drop policy if exists sel on public.report_equipment;
create policy sel on public.report_equipment for select to authenticated using (private.can_see_report(report_id));
drop policy if exists sel on public.equipment_types;
create policy sel on public.equipment_types for select to authenticated using (private.me_active() and (site_id is null or private.is_member(site_id)));
drop policy if exists sel on public.location_floors;
create policy sel on public.location_floors for select to authenticated using (private.can_see_location(location_id));
drop policy if exists sel on public.activity_plans;
-- only people who may see plans, and only for their own places (the whole-site figure: those who see every place)
create policy sel on public.activity_plans for select to authenticated using (private.is_site_admin(site_id)
  or (private.can(site_id, 'see_plans') and case when location_id is null then private.can(site_id, 'all_locations') else private.can_see_location(location_id) end));

-- ======================================================= app functions
-- Every function checks the signed-in person itself. They return JSON so a
-- screen needs one request, which keeps the app quick on a weak signal.

-- Turns a report's numbers into totals. Efficiency = earned hours / spent hours,
-- using the norm in force on the report date; lines with no approved norm are
-- left out of efficiency (labour and man-hours still count).
-- build 4.8: so are the lines of a report that is still incomplete (rate given, target, earned and spent empty).
create or replace function private.work_lines(p_reports uuid[])
returns table (report_id uuid, work_id uuid, activity_id uuid, quantity numeric, workers integer,
               hours numeric, rate numeric, target numeric, earned numeric, spent numeric)
language sql stable security definer set search_path = '' as $$
  select w.report_id, w.id, w.activity_id, w.quantity, w.workers, h.hours, n.rate,
         case when n.rate is not null and r.incomplete is not true then w.workers * h.hours * n.rate end,
         case when n.rate is not null and r.incomplete is not true and h.hours > 0 then w.quantity / n.rate end,
         case when n.rate is not null and r.incomplete is not true then w.workers * h.hours end
  from public.report_work w
  join public.reports r on r.id = w.report_id
  cross join lateral (select coalesce(w.hours, r.normal_hours + r.ot_hours) as hours) h   -- the line's own hours, else the report's
  left join lateral (
    -- build 3.9: one agreed norm per activity for every site
    select an.rate from public.activity_norms an
    where an.activity_id = w.activity_id and an.effective_from <= r.report_date
    order by an.effective_from desc, an.set_at desc limit 1) n on true
  where w.report_id = any (p_reports)
$$;
revoke execute on function private.work_lines(uuid[]) from public, authenticated;

create or replace function private.label(p_labels jsonb, p_key text, p_lang text)
returns text language sql immutable set search_path = '' as $$
  select coalesce(nullif(p_labels ->> p_lang, ''), nullif(p_labels ->> 'en', ''), p_key)
$$;

-- -------------------------------------------------------------- start-up
create or replace function public.app_bootstrap()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me public.profiles; v_sites jsonb;
begin
  select * into v_me from public.profiles where id = (select auth.uid());
  if v_me.id is null then raise exception 'NO_PROFILE' using hint = 'This account has no profile yet. Ask your admin.'; end if;
  if not v_me.active then raise exception 'INACTIVE' using hint = 'This account is switched off. Ask your admin.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'code', s.code, 'name', s.name,
      'is_admin', private.is_site_admin(s.id),
      'perms', (select jsonb_object_agg(k.key, private.can(s.id, k.key)) from public.permission_keys k)
    ) order by s.name), '[]')
  into v_sites
  from public.sites s
  where s.active and s.deleted_at is null and (v_me.is_main_admin or exists (select 1 from public.site_members m where m.site_id = s.id and m.user_id = v_me.id));
  return jsonb_build_object('me', jsonb_build_object('id', v_me.id, 'full_name', v_me.full_name, 'login_id', v_me.login_id,
      'role', v_me.role, 'is_main_admin', v_me.is_main_admin, 'language', v_me.language,
      'remind_at', to_char(v_me.remind_at, 'HH24:MI'), 'remind_days', to_jsonb(v_me.remind_days)),
    'sites', v_sites, 'server_date', (now() at time zone 'Asia/Dubai')::date,
    'company', public.public_branding());
end $$;

-- Lists for one site: my locations, trades, activities with current norm, agencies, idle reasons.
create or replace function public.site_data(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_lang text; v_today date := (now() at time zone 'Asia/Dubai')::date;
begin
  if not private.is_member(p_site) then raise exception 'NOT_ON_SITE'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  return jsonb_build_object(
    'locations', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'code', l.code, 'name', l.name, 'mine', l.id in (select private.my_locations(p_site)),
                    'floors', private.floor_list(l.id)) order by l.sort_order, l.code), '[]')
                  from public.locations l where l.site_id = p_site and l.active),
    'equipment', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'key', e.key, 'labels', e.labels) order by e.sort_order, e.key), '[]')
               from public.equipment_types e where e.active and (e.site_id is null or e.site_id = p_site)),
    'trades', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'key', t.key, 'labels', t.labels, 'plant', t.plant) order by t.sort_order, t.key), '[]')
               from public.trades t where t.active and (t.site_id is null or t.site_id = p_site)),
    'idle_reasons', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'key', i.key, 'labels', i.labels) order by i.sort_order, i.key), '[]')
               from public.idle_reasons i where i.active and (i.site_id is null or i.site_id = p_site)),
    'activities', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'key', a.key, 'labels', a.labels, 'unit', a.unit,
                      'main_trade_key', a.main_trade_key, 'reference_rate', a.reference_rate,
                      'rate', (select n.rate from public.activity_norms n where n.activity_id = a.id and n.effective_from <= v_today order by n.effective_from desc, n.set_at desc limit 1),
                      'norms', (select coalesce(jsonb_agg(jsonb_build_object('rate', n.rate, 'from', n.effective_from, 'by', n.set_by_name, 'at', n.set_at, 'note', n.note,
                                  'crew', private.crew_named(n.crew), 'hours', n.hours, 'quantity', n.quantity) order by n.effective_from desc), '[]')
                                from public.activity_norms n where n.activity_id = a.id)
                    ) order by a.sort_order, a.key), '[]')
               from public.activities a where a.active and (a.site_id is null or a.site_id = p_site)),
    'agencies', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'kind', g.kind) order by g.name), '[]')
               from public.agencies g where g.site_id = p_site and g.active),
    'settings', (select private.site_settings(s) from public.sites s where s.id = p_site),
    'language', v_lang);
end $$;

create or replace function public.set_my_language(p_lang text)
returns void language sql security definer set search_path = '' as $$
  update public.profiles set language = p_lang where id = (select auth.uid()) and p_lang in ('en','hi','ur','ar');
$$;

-- ------------------------------------------------------------ reporting
create or replace function private.check_signature(p_sig text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_sig is null or p_sig !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' or length(p_sig) < 300 then
    raise exception 'SIGNATURE_NEEDED' using hint = 'Sign in the box before you continue.';
  end if;
  if length(p_sig) > 300000 then raise exception 'SIGNATURE_TOO_BIG'; end if;
end $$;

-- Save a new report, or change one I wrote that is not yet verified.
-- p: {client_id, report_date, shift, location_id, floor, agency_id, normal_hours, ot_hours, remarks, note, attachments, weather,
--     labour:[{trade_id, workers}], work:[{activity_id, quantity, workers, hours}],
--     idle:[{reason_id, workers, hours, note}], equipment:[{equipment_id, units, hours_used, hours_idle, note}]}
-- Phones from before build 3 send idle_workers / idle_reason_id / idle_other instead of idle: that becomes one idle line.
create or replace function private.clean_weather(p jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
begin
  if p is null or jsonb_typeof(p) <> 'object' then return null; end if;
  return nullif(jsonb_strip_nulls(jsonb_build_object(
    'temp', round((p ->> 'temp')::numeric, 1), 'temp_max', round((p ->> 'temp_max')::numeric, 1),
    'humidity', round((p ->> 'humidity')::numeric), 'wind', round((p ->> 'wind')::numeric, 1),
    'feels', round((p ->> 'feels')::numeric, 1), 'code', (p ->> 'code')::integer, 'rain', round((p ->> 'rain')::numeric, 1),
    'at', left(p ->> 'at', 30))), '{}'::jsonb);
exception when others then return null;
end $$;

-- build 4.8: one check that did not pass. Strict: refused, as before. Otherwise it joins the report's list of gaps.
create or replace function private.gap(p_strict boolean, p_gaps jsonb, p_error text, p_hint text, p_gap jsonb)
returns jsonb language plpgsql set search_path = '' as $$
begin
  if p_strict then raise exception using message = p_error, hint = p_hint; end if;
  return p_gaps || jsonb_build_array(p_gap);
end $$;
revoke execute on function private.gap(boolean, jsonb, text, text, jsonb) from public, anon, authenticated;

create or replace function public.save_report(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_rework jsonb := '[]';
  v_me public.profiles; v_loc public.locations; v_old public.reports; v_id uuid;
  v_workers integer; v_action text; v_today date := (now() at time zone 'Asia/Dubai')::date;
  v_date date := (p ->> 'report_date')::date; v_site public.sites; v_no integer;
  v_hours numeric := coalesce((p ->> 'normal_hours')::numeric, 0) + coalesce((p ->> 'ot_hours')::numeric, 0);
  v_idle jsonb; v_idle_mh numeric; v_work_mh numeric; v_idle_workers integer; v_first_reason uuid; v_first_note text;
  v_floor text := left(trim(coalesce(p ->> 'floor', '')), 40); v_due time; v_plant_w integer := 0;
  v_late_w integer := coalesce(nullif(p ->> 'late_workers', '')::integer, 0);
  v_late_h numeric := coalesce(nullif(p ->> 'late_hours', '')::numeric, 0); v_paid numeric; v_late_t uuid; v_late_tw integer;
  v_late jsonb := coalesce(p -> 'late', '[]'); v_late_sum numeric;
  v_strict boolean; v_complete boolean := false; v_gaps jsonb := '[]'; v_sent jsonb; v_work jsonb := coalesce(p -> 'work', '[]'); v_new jsonb;
  v_equip jsonb := coalesce(p -> 'equipment', '[]'); v_x jsonb; v_g jsonb; v_n bigint; v_q numeric; v_w integer; v_h numeric; v_max numeric; v_bad boolean; v_unsure boolean;
begin
  select * into v_me from public.profiles where id = (select auth.uid()) and active;
  if v_me.id is null then raise exception 'INACTIVE'; end if;
  select * into v_loc from public.locations where id = (p ->> 'location_id')::uuid and active;
  if v_loc.id is null or not private.can_see_location(v_loc.id) then raise exception 'LOCATION_NOT_YOURS'; end if;
  if v_date is null or v_date > v_today + 1 or v_date < v_today - 60 then raise exception 'BAD_DATE'; end if;

  select * into v_old from public.reports where client_id = (p ->> 'client_id')::uuid for update;
  if v_old.id is null and p ? 'id' then select * into v_old from public.reports where id = (p ->> 'id')::uuid for update; end if;
  -- build 4.8: whoever may verify or approve here completes a report the foreman sent with gaps; it stays the foreman's report
  if v_old.id is not null and v_old.author_id <> v_me.id then
    if not private.can_see_report(v_old.id) or not (private.can(v_old.site_id, 'verify') or private.can(v_old.site_id, 'approve')) then raise exception 'NOT_YOUR_REPORT'; end if;
    if v_old.status <> 'submitted' or coalesce(v_old.gaps, '[]') = '[]' then
      if coalesce((p ->> 'complete')::boolean, false) then raise exception 'WRONG_STATUS'; end if;
      raise exception 'NOT_YOUR_REPORT';
    end if;
    v_complete := true;
  end if;
  -- the full checks hold for the one who completes a report, and for an engineer's or manager's own crew report, which
  -- counts as approved when sent. Anyone else can always send: what is missing becomes a gap.
  v_strict := v_complete or private.can(v_loc.site_id, 'manager_report') or private.can(v_loc.site_id, 'area_report');

  select coalesce(sum((x ->> 'workers')::integer), 0) into v_workers from jsonb_array_elements(coalesce(p -> 'labour', '[]')) x where (x ->> 'workers')::integer > 0;
  if v_workers < 1 then raise exception 'NO_WORKERS' using hint = 'Add at least one worker.'; end if;
  -- build 4.0: some of the crew stayed longer. build 4.2: one line per trade in p.late [{trade_id, workers, hours}];
  -- a 4.0/4.1 phone sends one line as late_workers, late_hours and late_trade_id (the crew's biggest trade if none).
  if jsonb_typeof(v_late) <> 'array' then v_late := '[]'; end if;
  if jsonb_array_length(v_late) = 0 and v_late_w > 0 and v_late_h <> 0 then
    select (x ->> 'trade_id')::uuid into v_late_t
    from jsonb_array_elements(coalesce(p -> 'labour', '[]')) with ordinality l(x, o) join public.trades t on t.id = nullif(x ->> 'trade_id', '')::uuid and not t.plant
    where coalesce((x ->> 'workers')::integer, 0) > 0 and (nullif(p ->> 'late_trade_id', '') is null or t.id = (p ->> 'late_trade_id')::uuid)
    order by (x ->> 'workers')::integer desc, o limit 1;
    v_late := jsonb_build_array(jsonb_build_object('trade_id', v_late_t, 'workers', v_late_w, 'hours', v_late_h));
  end if;
  v_sent := jsonb_build_object('late', v_late, 'work', v_work, 'equipment', v_equip);
  -- lines with no people or no hours are left out
  v_late := coalesce((select jsonb_agg(x) from jsonb_array_elements(v_late) x
                      where coalesce(nullif(x ->> 'workers', '')::integer, 0) <> 0 or coalesce(nullif(x ->> 'hours', '')::numeric, 0) <> 0), '[]');
  -- each line: a trade of the crew (not operators or riggers), 1 or more of its people, 0.5 to 12 more hours (24 in all)
  -- or fewer hours than the crew's day; the people of one trade's lines no more than that trade's workers
  if exists (select 1 from jsonb_array_elements(v_late) x
       left join public.trades t on t.id = nullif(x ->> 'trade_id', '')::uuid
       left join lateral (select sum((l ->> 'workers')::integer) w from jsonb_array_elements(coalesce(p -> 'labour', '[]')) l
                          where nullif(l ->> 'trade_id', '')::uuid = t.id and coalesce((l ->> 'workers')::integer, 0) > 0) lw on true
       where t.id is null or t.plant or lw.w is null or coalesce(nullif(x ->> 'workers', '')::integer, 0) < 1 or (x ->> 'workers')::integer > lw.w
          or abs(coalesce(nullif(x ->> 'hours', '')::numeric, 0)) < 0.5 or (x ->> 'hours')::numeric > 12 or v_hours + (x ->> 'hours')::numeric > 24
          or ((x ->> 'hours')::numeric < 0 and v_hours + (x ->> 'hours')::numeric < 0.5))
     or exists (select 1 from (select x ->> 'trade_id' tid, sum((x ->> 'workers')::integer) w from jsonb_array_elements(v_late) x group by 1) z
       where z.w > (select coalesce(sum((l ->> 'workers')::integer), 0) from jsonb_array_elements(coalesce(p -> 'labour', '[]')) l
                    where l ->> 'trade_id' = z.tid and coalesce((l ->> 'workers')::integer, 0) > 0)) then
    v_gaps := private.gap(v_strict, v_gaps, 'BAD_LATE', 'Longer or shorter: for each line pick a trade of the crew, up to its workers, 0.5 to 12 more hours (24 in all), or fewer hours than the crew''s day.',
                          '{"code":"late"}');
    v_late := '[]';   -- not counted until it is right
  end if;
  select coalesce(sum((x ->> 'workers')::integer), 0), coalesce(sum((x ->> 'workers')::integer * (x ->> 'hours')::numeric), 0),
         coalesce(max((x ->> 'hours')::numeric) filter (where (x ->> 'hours')::numeric > 0), 0)
    into v_late_w, v_late_sum, v_late_h from jsonb_array_elements(v_late) x;
  -- paid man-hours add every person's own extra hours; the day is as much longer as the longest line (v_late_h)
  v_paid := v_workers * v_hours + v_late_sum;
  v_max := v_hours + greatest(v_late_h, 0);   -- the longest anyone worked
  v_new := '[]';
  for v_x, v_n in select x.v, x.n from jsonb_array_elements(v_work) with ordinality x(v, n) order by x.n loop
    v_q := nullif(v_x ->> 'quantity', '')::numeric; v_w := coalesce(nullif(v_x ->> 'workers', '')::integer, 0); v_h := nullif(v_x ->> 'hours', '')::numeric;
    v_g := jsonb_build_object('line', v_n, 'activity_id', v_x ->> 'activity_id');
    if coalesce(v_q, 0) <= 0 then
      v_gaps := private.gap(v_strict, v_gaps, 'WORK_LINE_INCOMPLETE', 'Every activity needs a quantity and the number of workers.', v_g || '{"code":"quantity"}');
      v_q := null;
    end if;
    if v_w < 1 then
      v_gaps := private.gap(v_strict, v_gaps, 'WORK_LINE_INCOMPLETE', 'Every activity needs a quantity and the number of workers.', v_g || '{"code":"workers"}');
      v_w := 0; v_x := v_x || '{"trades":[]}';
    end if;
    if v_h is not null and (v_h < 0.5 or v_h > v_max) then
      v_gaps := private.gap(v_strict, v_gaps, 'WORK_HOURS', 'Hours on an activity must be between 0.5 and the hours worked.', v_g || '{"code":"hours"}');
      v_h := least(greatest(least(v_h, v_max), 0.5), 28);
    end if;
    v_new := v_new || jsonb_build_array(v_x || jsonb_build_object('quantity', v_q, 'workers', v_w, 'hours', v_h));
  end loop;
  v_work := v_new;
  -- man-hours on activities cannot be more than the crew worked
  select coalesce(sum((x ->> 'workers')::integer * coalesce(nullif(x ->> 'hours', '')::numeric, v_hours)), 0) into v_work_mh
  from jsonb_array_elements(v_work) x;
  if v_strict and v_work_mh > v_paid + 0.01 then raise exception 'TOO_MANY_ON_WORK' using hint = 'More workers (or hours) on activities than the crew worked.'; end if;

  -- idle lines
  if p ? 'idle' then
    v_idle := coalesce(p -> 'idle', '[]');
  elsif coalesce((p ->> 'idle_workers')::integer, 0) > 0 then
    v_idle := jsonb_build_array(jsonb_build_object('reason_id', p ->> 'idle_reason_id', 'workers', (p ->> 'idle_workers')::integer,
                'hours', least(greatest(v_hours, 0.5), 28), 'note', coalesce(p ->> 'idle_other', '')));
  else
    v_idle := '[]';
  end if;
  v_sent := v_sent || jsonb_build_object('idle', v_idle);
  v_max := greatest(v_max, 0.5); v_new := '[]';
  for v_x, v_n in select x.v, x.n from jsonb_array_elements(v_idle) with ordinality x(v, n) order by x.n loop
    v_w := coalesce(nullif(v_x ->> 'workers', '')::integer, 0); v_h := coalesce(nullif(v_x ->> 'hours', '')::numeric, 0);
    v_g := jsonb_build_object('code', 'idle', 'line', v_n, 'reason_id', nullif(v_x ->> 'reason_id', '')); v_bad := false;
    if v_w > v_workers then v_gaps := private.gap(v_strict, v_gaps, 'TOO_MANY_IDLE', '', v_g); v_bad := true;
    elsif v_w < 1 or v_h < 0.25 or v_h > v_max then
      v_gaps := private.gap(v_strict, v_gaps, 'IDLE_LINE_INCOMPLETE', 'Every idle line needs workers and hours (up to the hours worked).', v_g); v_bad := true;
    end if;
    -- build 4.3: an idle line's trade must be in the crew (not operators or riggers); no more idle people than the trade has,
    -- and no more idle man-hours for a trade than that trade worked
    if nullif(v_x ->> 'trade_id', '') is not null and not exists (
         select 1 from public.trades t join lateral (select sum((l ->> 'workers')::integer) w from jsonb_array_elements(coalesce(p -> 'labour', '[]')) l
                                                     where nullif(l ->> 'trade_id', '')::uuid = t.id and coalesce((l ->> 'workers')::integer, 0) > 0) lw on true
         where t.id = (v_x ->> 'trade_id')::uuid and not t.plant and v_w <= lw.w) then
      if not v_bad then v_gaps := private.gap(v_strict, v_gaps, 'IDLE_TRADE', 'Each idle line: pick a trade of the crew, and no more idle workers than that trade has.', v_g); end if;
      v_x := v_x || '{"trade_id":null}';
    end if;
    v_new := v_new || jsonb_build_array(v_x || jsonb_build_object('workers', least(greatest(v_w, 0), v_workers), 'hours', least(greatest(v_h, 0), least(v_max, 28))));
  end loop;
  v_idle := v_new;
  -- once a line has a gap of its own, the sums below cannot be right either and are not reported on top of it
  v_unsure := v_gaps @? '$[*] ? (@.code != "quantity")';
  if not v_unsure and exists (select 1 from (select x ->> 'trade_id' tid, sum((x ->> 'workers')::integer * (x ->> 'hours')::numeric) mh
                            from jsonb_array_elements(v_idle) x where nullif(x ->> 'trade_id', '') is not null group by 1) z
       where z.mh > (select coalesce(sum((l ->> 'workers')::integer), 0) from jsonb_array_elements(coalesce(p -> 'labour', '[]')) l
                     where l ->> 'trade_id' = z.tid and coalesce((l ->> 'workers')::integer, 0) > 0) * v_hours
                  + coalesce((select sum((y ->> 'workers')::integer * (y ->> 'hours')::numeric) from jsonb_array_elements(v_late) y where y ->> 'trade_id' = z.tid), 0) + 0.01) then
    v_gaps := private.gap(v_strict, v_gaps, 'IDLE_TRADE', 'Idle time for a trade comes to more man-hours than that trade worked.', '{"code":"trade_hours"}'); v_unsure := true;
  end if;
  -- build 4.4: a work line may say how many of each trade worked on it: trades of the crew (not plant), adding up to the
  -- line's workers, no more than the trade has; and no trade booked (work plus idle) for more man-hours than it worked
  v_new := '[]';
  for v_x, v_n in select x.v, x.n from jsonb_array_elements(v_work) with ordinality x(v, n) order by x.n loop
    if jsonb_array_length(coalesce(v_x -> 'trades', '[]')) > 0
         and ((select coalesce(sum((y ->> 'workers')::integer), 0) from jsonb_array_elements(v_x -> 'trades') y) <> (v_x ->> 'workers')::integer
              or exists (select 1 from jsonb_array_elements(v_x -> 'trades') y
                   left join public.trades t on t.id = nullif(y ->> 'trade_id', '')::uuid
                   left join lateral (select sum((l ->> 'workers')::integer) n from jsonb_array_elements(coalesce(p -> 'labour', '[]')) l
                                      where nullif(l ->> 'trade_id', '')::uuid = t.id and coalesce((l ->> 'workers')::integer, 0) > 0) lw on true
                   where t.id is null or t.plant or lw.n is null or coalesce((y ->> 'workers')::integer, 0) < 1 or (y ->> 'workers')::integer > lw.n)) then
      v_gaps := private.gap(v_strict, v_gaps, 'WORK_TRADES', 'Each activity: how many of each trade of the crew worked on it, adding up to its workers.',
                            jsonb_build_object('code', 'trades', 'line', v_n, 'activity_id', v_x ->> 'activity_id'));
      v_x := v_x || '{"trades":[]}'; v_unsure := true;
    end if;
    v_new := v_new || jsonb_build_array(v_x);
  end loop;
  v_work := v_new;
  if not v_unsure and exists (select 1 from (
         select y ->> 'trade_id' tid, sum((y ->> 'workers')::integer * coalesce(nullif(y ->> 'hours', '')::numeric, nullif(w ->> 'hours', '')::numeric, v_hours)) mh
         from jsonb_array_elements(v_work) w cross join lateral jsonb_array_elements(coalesce(w -> 'trades', '[]')) y group by 1) z
       where z.mh + coalesce((select sum((x ->> 'workers')::integer * (x ->> 'hours')::numeric) from jsonb_array_elements(v_idle) x where x ->> 'trade_id' = z.tid), 0)
             > (select coalesce(sum((l ->> 'workers')::integer), 0) from jsonb_array_elements(coalesce(p -> 'labour', '[]')) l
                where l ->> 'trade_id' = z.tid and coalesce((l ->> 'workers')::integer, 0) > 0) * v_hours
               + coalesce((select sum((y ->> 'workers')::integer * (y ->> 'hours')::numeric) from jsonb_array_elements(v_late) y where y ->> 'trade_id' = z.tid), 0) + 0.01) then
    v_gaps := private.gap(v_strict, v_gaps, 'WORK_TRADES_HOURS', 'One trade has more man-hours on activities and idle time than it worked.', '{"code":"trade_hours"}'); v_unsure := true;
  end if;
  if exists (select 1 from jsonb_array_elements(v_idle) x join public.idle_reasons i on i.id = nullif(x ->> 'reason_id', '')::uuid
             where i.key = 'other' and length(trim(coalesce(x ->> 'note', ''))) < 3) then
    v_gaps := private.gap(v_strict, v_gaps, 'IDLE_OTHER_NEEDED', 'You picked Other: type the reason.', '{"code":"idle_other"}');
  end if;
  select coalesce(sum((x ->> 'workers')::integer * (x ->> 'hours')::numeric), 0), coalesce(sum((x ->> 'workers')::integer), 0)
  into v_idle_mh, v_idle_workers from jsonb_array_elements(v_idle) x;
  -- new phones: every man-hour is on an activity or idle, never more than worked
  if not v_unsure and v_work_mh + (case when p ? 'idle' then v_idle_mh else 0 end) > v_paid + 0.01 then
    v_gaps := private.gap(v_strict, v_gaps, 'TOO_MANY_HOURS', 'Activities plus idle time come to more man-hours than the crew worked.',
                          jsonb_build_object('code', 'hours_over', 'n', round(v_work_mh + (case when p ? 'idle' then v_idle_mh else 0 end) - v_paid, 1)));
    v_unsure := true;
  end if;
  v_idle_workers := least(v_idle_workers, v_workers);
  select nullif(x.v ->> 'reason_id', '')::uuid, trim(coalesce(x.v ->> 'note', '')) into v_first_reason, v_first_note
  from jsonb_array_elements(v_idle) with ordinality x(v, n) order by x.n limit 1;
  if exists (select 1 from jsonb_array_elements(v_equip) x
             where coalesce((x ->> 'hours_used')::numeric, 0) + coalesce((x ->> 'hours_idle')::numeric, 0) > 24
                or coalesce((x ->> 'hours_used')::numeric, 0) < 0 or coalesce((x ->> 'hours_idle')::numeric, 0) < 0
                or coalesce((x ->> 'units')::integer, 1) not between 1 and 50) then
    v_gaps := private.gap(v_strict, v_gaps, 'EQUIP_HOURS', 'Machine hours (working plus standing) must be 24 or less.', '{"code":"equip"}');
    select jsonb_agg(z.x || jsonb_build_object('units', least(greatest(coalesce((z.x ->> 'units')::integer, 1), 1), 50), 'hours_used', z.u,
                       'hours_idle', least(greatest(coalesce((z.x ->> 'hours_idle')::numeric, 0), 0), 24 - z.u)) order by z.n) into v_equip
    from (select x, n, least(greatest(coalesce((x ->> 'hours_used')::numeric, 0), 0), 24) u from jsonb_array_elements(v_equip) with ordinality q(x, n)) z;
  end if;

  -- the site's own rules (Admin > Site settings)
  select * into v_site from public.sites where id = v_loc.site_id;
  -- build 3.7: once the plant team logs machines, a crew report carries no plant trades and no machine lines
  if v_site.plant_team then
    if jsonb_array_length(coalesce(p -> 'equipment', '[]')) > 0 then
      raise exception 'PLANT_TEAM_LOGS' using hint = 'The plant team logs machines on this site. Leave machines out of the crew report.'; end if;
    if exists (select 1 from public.trades t where t.plant and t.id in (select (x ->> 'trade_id')::uuid from jsonb_array_elements(coalesce(p -> 'labour', '[]')) x
                                                                         where coalesce((x ->> 'workers')::integer, 0) > 0)) then
      raise exception 'PLANT_TEAM_LOGS' using hint = 'Operators, riggers, flagmen and signalmen are counted by the plant team on this site.'; end if;
  end if;
  -- build 4.0: every paid man-hour is on an activity or in idle time, so efficiency is measured on all the hours paid.
  -- Operators, riggers, flagmen and signalmen are plant cost and stay off the work lines.
  select coalesce(sum((x ->> 'workers')::integer), 0) into v_plant_w from jsonb_array_elements(coalesce(p -> 'labour', '[]')) x
    join public.trades t on t.id = nullif(x ->> 'trade_id', '')::uuid and t.plant where coalesce((x ->> 'workers')::integer, 0) > 0;
  if v_late_w > v_workers - v_plant_w then raise exception 'BAD_LATE' using hint = 'Operators and riggers are counted by the plant team: leave them out of "stayed longer".'; end if;
  if not v_unsure and p ? 'idle' and v_work_mh + v_idle_mh < v_paid - v_plant_w * v_hours - 0.01 then
    v_gaps := private.gap(v_strict, v_gaps, 'UNBOOKED_HOURS', 'Some paid hours are on no activity and no idle line. Put every worker''s hours on a work line or in idle time.',
                          jsonb_build_object('code', 'hours_short', 'n', round(v_paid - v_plant_w * v_hours - v_work_mh - v_idle_mh, 1)));
  end if;
  if v_site.idle_remark_pct is not null and v_hours > 0 and v_idle_mh * 100.0 / v_paid > v_site.idle_remark_pct
     and length(trim(coalesce(p ->> 'remarks', ''))) < 3 then
    v_gaps := private.gap(v_strict, v_gaps, 'REMARKS_NEEDED_IDLE', 'Many workers were idle: say why in the remarks.', '{"code":"remark"}');
  end if;
  if v_site.photos_required and coalesce((p ->> 'attachments')::integer, 0) < 1
     and not exists (select 1 from public.reports r join public.report_photos ph on ph.report_id = r.id where r.client_id = (p ->> 'client_id')::uuid) then
    v_gaps := private.gap(v_strict, v_gaps, 'PHOTO_NEEDED', 'Add at least one photo or file.', '{"code":"photo"}');
  end if;

  -- build 3.3: whoever sends a report signs it (an engineer's later edit needs no new signature)
  if v_old.id is null or v_old.status = 'returned' then perform private.check_signature(p ->> 'signature'); end if;
  select due_time into v_due from public.site_members where site_id = v_loc.site_id and user_id = v_me.id;
  if v_old.id is null then
    if not private.can(v_loc.site_id, 'submit') then raise exception 'NOT_ALLOWED_SUBMIT'; end if;
    perform pg_advisory_xact_lock(hashtext('wf-report-no:' || v_loc.id::text));   -- one running number per location
    select greatest(coalesce((select max(report_no) from public.reports where location_id = v_loc.id), 0),
                    coalesce((select max(report_no) from public.deleted_reports where location_id = v_loc.id), 0)) + 1 into v_no;
    insert into public.reports (client_id, site_id, report_date, shift, location_id, floor, agency_id, author_id, author_name,
      normal_hours, ot_hours, workers, idle_workers, idle_reason_id, remarks, report_no, report_code, late, idle_other, weather, late_workers, late_hours, late_trade_id)
    values ((p ->> 'client_id')::uuid, v_loc.site_id, v_date, p ->> 'shift', v_loc.id, v_floor,
      (select id from public.agencies where id = nullif(p ->> 'agency_id', '')::uuid and site_id = v_loc.site_id),
      v_me.id, v_me.full_name, coalesce((p ->> 'normal_hours')::numeric, 0), coalesce((p ->> 'ot_hours')::numeric, 0), v_workers,
      v_idle_workers, (select id from public.idle_reasons where id = v_first_reason),
      left(coalesce(p ->> 'remarks', ''), 1000),
      v_no, coalesce(nullif(v_site.report_prefix, ''), v_site.code) || '-' || v_loc.code || '-' || lpad(v_no::text, 4, '0'),
      coalesce(v_due, v_site.cutoff_time) is not null and (now() at time zone 'Asia/Dubai') > (v_date + coalesce(v_due, v_site.cutoff_time))
        and not private.stopped(v_loc.site_id, v_loc.id, v_date),
      left(coalesce(v_first_note, ''), 200), private.clean_weather(p -> 'weather'), 0, 0, null)
    returning id into v_id;
    v_action := 'submit';
  else
    -- build 3.6: a manager may still correct his own self-approved report until it goes into a daily report
    if v_old.status not in ('submitted', 'returned') and not (v_old.self_approved and v_old.author_id = v_me.id
         and not exists (select 1 from public.rollups x where v_old.id = any (x.report_ids) and x.status <> 'returned')) then
      -- the same report sent twice from a phone after it was already checked: nothing to change
      return jsonb_build_object('id', v_old.id, 'status', v_old.status, 'unchanged', true);
    end if;
    if not v_complete and not private.can(v_old.site_id, 'edit_own') and v_old.status <> 'returned' and not v_old.self_approved then raise exception 'NOT_ALLOWED_EDIT'; end if;
    if v_loc.site_id <> v_old.site_id then raise exception 'LOCATION_NOT_YOURS'; end if;
    update public.reports set report_date = v_date, shift = p ->> 'shift', location_id = v_loc.id, floor = v_floor,
      agency_id = (select id from public.agencies where id = nullif(p ->> 'agency_id', '')::uuid and site_id = v_loc.site_id),
      normal_hours = coalesce((p ->> 'normal_hours')::numeric, 0), ot_hours = coalesce((p ->> 'ot_hours')::numeric, 0),
      workers = v_workers, idle_workers = v_idle_workers, late_workers = 0, late_hours = 0, late_trade_id = null,
      idle_reason_id = (select id from public.idle_reasons where id = v_first_reason),
      remarks = left(coalesce(p ->> 'remarks', ''), 1000), idle_other = left(coalesce(v_first_note, ''), 200),
      weather = case when p ? 'weather' then private.clean_weather(p -> 'weather') else weather end,
      status = 'submitted', updated_at = now()
    where id = v_old.id;
    v_id := v_old.id;
    v_action := case when v_complete then 'complete' when v_old.status = 'returned' or v_old.self_approved then 'resubmit' else 'edit' end;
    delete from public.report_labour where report_id = v_id;
    -- build 5.1: a report sent again keeps its rework marks (below), so the engineer does not mark them twice
    select coalesce(jsonb_agg(to_jsonb(w)), '[]') into v_rework from public.report_work w where w.report_id = v_id and w.rework_qty is not null;
    delete from public.report_work where report_id = v_id;
    delete from public.report_idle where report_id = v_id;
    delete from public.report_equipment where report_id = v_id;
  end if;

  insert into public.report_labour (report_id, trade_id, workers)
  select v_id, t.id, sum((x ->> 'workers')::integer)
  from jsonb_array_elements(coalesce(p -> 'labour', '[]')) x
  join public.trades t on t.id = (x ->> 'trade_id')::uuid and (t.site_id is null or t.site_id = v_loc.site_id)
  where (x ->> 'workers')::integer > 0
  group by t.id;
  if (select coalesce(sum(workers), 0) from public.report_labour where report_id = v_id) <> v_workers then raise exception 'UNKNOWN_TRADE'; end if;
  -- build 4.2: the longer or shorter lines, then paid man-hours worked out again with them
  delete from public.report_late where report_id = v_id;
  insert into public.report_late (report_id, trade_id, workers, hours)
    select v_id, (x ->> 'trade_id')::uuid, (x ->> 'workers')::integer, (x ->> 'hours')::numeric from jsonb_array_elements(v_late) x;
  update public.reports set paid_mh = null, gaps = v_gaps, incomplete = v_gaps @? '$[*] ? (@.code != "photo" && @.code != "remark" && @.code != "idle_other")',
    sent_as = case when v_complete then sent_as when v_gaps <> '[]' then v_sent end where id = v_id;

  insert into public.report_work (report_id, activity_id, quantity, workers, line_no, hours, trades)
  select v_id, a.id, (x.v ->> 'quantity')::numeric, (x.v ->> 'workers')::integer, x.n, nullif(x.v ->> 'hours', '')::numeric,
         (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('trade_id', (y ->> 'trade_id')::uuid, 'workers', (y ->> 'workers')::integer,
                                          'hours', round(nullif(y ->> 'hours', '')::numeric, 4)))), '[]')
          from jsonb_array_elements(coalesce(x.v -> 'trades', '[]')) y where coalesce((y ->> 'workers')::integer, 0) > 0)
  from jsonb_array_elements(v_work) with ordinality x(v, n)
  join public.activities a on a.id = (x.v ->> 'activity_id')::uuid and (a.site_id is null or a.site_id = v_loc.site_id);
  if (select count(*) from public.report_work where report_id = v_id) <> jsonb_array_length(v_work) then
    raise exception 'UNKNOWN_ACTIVITY';
  end if;
  update public.report_work w set rework_qty = o.rework_qty, rework_report = o.rework_report, rework_reason = o.rework_reason, rework_by = o.rework_by, rework_at = o.rework_at
  from jsonb_populate_recordset(null::public.report_work, v_rework) o
  where w.report_id = v_id and w.activity_id = o.activity_id and w.quantity >= o.rework_qty
    and (select count(*) from public.report_work x where x.report_id = v_id and x.activity_id = o.activity_id) = 1
    and (select count(*) from jsonb_array_elements(v_rework) x where (x ->> 'activity_id')::uuid = o.activity_id) = 1;

  insert into public.report_idle (report_id, reason_id, workers, hours, note, line_no, trade_id)
  select v_id, (select i.id from public.idle_reasons i where i.id = nullif(x.v ->> 'reason_id', '')::uuid and (i.site_id is null or i.site_id = v_loc.site_id)),
         (x.v ->> 'workers')::integer, (x.v ->> 'hours')::numeric, left(trim(coalesce(x.v ->> 'note', '')), 200), x.n, nullif(x.v ->> 'trade_id', '')::uuid
  from jsonb_array_elements(v_idle) with ordinality x(v, n);

  insert into public.report_equipment (report_id, equipment_id, units, hours_used, hours_idle, note, line_no)
  select v_id, e.id, coalesce((x.v ->> 'units')::integer, 1), coalesce((x.v ->> 'hours_used')::numeric, 0),
         coalesce((x.v ->> 'hours_idle')::numeric, 0), left(trim(coalesce(x.v ->> 'note', '')), 200), x.n
  from jsonb_array_elements(v_equip) with ordinality x(v, n)
  join public.equipment_types e on e.id = (x.v ->> 'equipment_id')::uuid and (e.site_id is null or e.site_id = v_loc.site_id);
  if (select count(*) from public.report_equipment where report_id = v_id) <> jsonb_array_length(v_equip) then
    raise exception 'UNKNOWN_EQUIPMENT';
  end if;

  -- a floor typed for the first time joins the location's list
  if v_floor <> '' then
    insert into public.location_floors (location_id, name, sort_order) values (v_loc.id, v_floor, 500) on conflict do nothing;
  end if;

  insert into public.report_events (report_id, action, actor_id, actor_name, actor_role, signature, comment)
  values (v_id, v_action, v_me.id, v_me.full_name, v_me.role, case when v_action in ('submit', 'resubmit') then p ->> 'signature' end,
          left(coalesce(p ->> 'note', ''), 1000));
  -- build 3.6: whoever sends the manager's daily report needs no one to approve his own crew report:
  -- it counts as approved when he signs and sends it, is marked self-approved, and goes into his own daily report
  -- build 4.6: the same for the engineer: his own crew report is sent and approved by him, and goes into his area report
  if v_action in ('submit', 'resubmit') and (private.can(v_loc.site_id, 'manager_report') or private.can(v_loc.site_id, 'area_report')) then
    update public.reports set status = 'approved', self_approved = true, updated_at = now() where id = v_id;
    insert into public.report_events (report_id, action, actor_id, actor_name, actor_role, signature, comment)
    values (v_id, 'approve', v_me.id, v_me.full_name, v_me.role, p ->> 'signature', 'Own report: counts as approved when sent');
    return jsonb_build_object('id', v_id, 'status', 'approved', 'self_approved', true, 'action', v_action,
      'report_code', (select report_code from public.reports where id = v_id));
  end if;
  if v_action in ('submit', 'resubmit') then
    perform private.notify_report(v_id, case when v_action = 'submit' then 'submitted' else 'resubmitted' end);
  end if;
  return jsonb_build_object('id', v_id, 'status', 'submitted', 'action', v_action, 'gaps', v_gaps,
    'report_code', (select report_code from public.reports where id = v_id));
end $$;

-- Other reports for the same place, shift and day (a warning on the phone, never a block).
create or replace function public.same_place_reports(p_location uuid, p_date date, p_shift text, p_floor text, p_exclude uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'author_name', r.author_name, 'floor', r.floor, 'workers', r.workers,
      'agency', (select name from public.agencies where id = r.agency_id),
      'activity_ids', (select coalesce(jsonb_agg(distinct w.activity_id), '[]') from public.report_work w where w.report_id = r.id))), '[]')
  from public.reports r
  where r.location_id = p_location and r.report_date = p_date and r.shift = p_shift and r.status <> 'returned'
    and lower(trim(r.floor)) = lower(trim(coalesce(p_floor, ''))) and r.client_id is distinct from p_exclude
    and private.can_see_location(p_location)
$$;

-- build 4.0: other reports for the same place, day and floor that claim the same activity (shown to the checker).
create or replace function private.same_work(p_report uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'code', o.report_code, 'author', o.author_name, 'shift', o.shift,
      'agency', (select name from public.agencies where id = o.agency_id), 'activity', z.act, 'quantity', z.q, 'unit', z.unit)
      order by o.report_code), '[]')
  from public.reports r
  join public.reports o on o.location_id = r.location_id and o.report_date = r.report_date and o.id <> r.id and o.status <> 'returned'
       and lower(trim(o.floor)) = lower(trim(r.floor))
  cross join lateral (select string_agg(a.labels ->> 'en', ', ') act, sum(w2.quantity) q, min(a.unit) unit
                      from public.report_work w2 join public.activities a on a.id = w2.activity_id
                      where w2.report_id = o.id and w2.rework_qty is null and w2.activity_id in (select activity_id from public.report_work where report_id = r.id and rework_qty is null)) z
  where r.id = p_report and z.act is not null
$$;
revoke execute on function private.same_work(uuid) from public, anon, authenticated;

-- Verify, approve, return or reopen, always with a drawn signature.
create or replace function public.review_report(p_report uuid, p_action text, p_signature text, p_comment text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles; v_r public.reports; v_new text;
begin
  select * into v_me from public.profiles where id = (select auth.uid()) and active;
  if v_me.id is null then raise exception 'INACTIVE'; end if;
  select * into v_r from public.reports where id = p_report for update;
  if v_r.id is null or not private.can_see_report(v_r.id) or not private.can_see_location(v_r.location_id) then raise exception 'NOT_FOUND'; end if;
  -- build 4.5: verify and approve in one signed step, for someone allowed both: two sign-offs, same person and time
  -- build 3.3: verify means "I checked the work" (no signature); approving and reopening are signed
  if p_action in ('approve', 'reopen', 'verify_approve') then perform private.check_signature(p_signature); else p_signature := nullif(p_signature, ''); end if;
  p_comment := left(trim(coalesce(p_comment, '')), 1000);
  -- build 4.8: what the foreman could not give is completed (or the report sent back) before anyone checks it off
  if p_action in ('verify', 'verify_approve', 'approve') and coalesce(v_r.gaps, '[]') <> '[]' then
    raise exception 'REPORT_INCOMPLETE' using hint = 'Complete what is missing first, or send the report back.'; end if;

  if p_action = 'verify' then
    if not private.can(v_r.site_id, 'verify') then raise exception 'NOT_ALLOWED_VERIFY'; end if;
    if v_r.status <> 'submitted' then raise exception 'WRONG_STATUS'; end if;
    if v_r.author_id = v_me.id then raise exception 'OWN_REPORT' using hint = 'Someone else must check your own report.'; end if;
    v_new := 'verified';
  -- build 4.5: someone allowed both checks and approves in one signed step: one sign-off line, "Verified and approved"
  elsif p_action = 'verify_approve' then
    if not private.can(v_r.site_id, 'verify') then raise exception 'NOT_ALLOWED_VERIFY'; end if;
    if not private.can(v_r.site_id, 'approve') then raise exception 'NOT_ALLOWED_APPROVE'; end if;
    if v_r.status <> 'submitted' then raise exception 'WRONG_STATUS'; end if;
    if v_r.author_id = v_me.id then raise exception 'OWN_REPORT' using hint = 'Someone else must check your own report.'; end if;
    v_new := 'approved';
  elsif p_action = 'approve' then
    if not private.can(v_r.site_id, 'approve') then raise exception 'NOT_ALLOWED_APPROVE'; end if;
    if v_r.status <> 'verified' then raise exception 'WRONG_STATUS'; end if;
    if v_r.author_id = v_me.id then raise exception 'OWN_REPORT' using hint = 'Someone else must check your own report.'; end if;
    v_new := 'approved';
  elsif p_action = 'return' then
    if p_comment = '' then raise exception 'COMMENT_NEEDED' using hint = 'Say what needs fixing.'; end if;
    if v_r.status = 'submitted' and not private.can(v_r.site_id, 'verify') then raise exception 'NOT_ALLOWED_VERIFY'; end if;
    if v_r.status = 'verified' and not private.can(v_r.site_id, 'approve') then raise exception 'NOT_ALLOWED_APPROVE'; end if;
    if v_r.status not in ('submitted', 'verified') then raise exception 'WRONG_STATUS'; end if;
    v_new := 'returned';
  elsif p_action = 'reopen' then
    if not private.is_site_admin(v_r.site_id) then raise exception 'ADMINS_ONLY'; end if;
    if v_r.status <> 'approved' then raise exception 'WRONG_STATUS'; end if;
    if p_comment = '' then raise exception 'COMMENT_NEEDED' using hint = 'Give the reason for reopening.'; end if;
    v_new := 'returned';
  else
    raise exception 'BAD_ACTION';
  end if;

  update public.reports set status = v_new, updated_at = now() where id = v_r.id;
  insert into public.report_events (report_id, action, actor_id, actor_name, actor_role, signature, comment)
  values (v_r.id, p_action, v_me.id, v_me.full_name, v_me.role, p_signature, p_comment);
  perform private.notify_report(v_r.id, case p_action when 'verify' then 'verified' when 'approve' then 'approved' when 'verify_approve' then 'approved'
                                                       when 'return' then 'returned' else 'reopened' end, p_comment);
  return jsonb_build_object('id', v_r.id, 'status', v_new);
end $$;

-- Reports I may see, filtered, 50 at a time, newest first, with totals per row.
-- f: {from, to, locations:[uuid], status, mine (bool), agency_id, shift, q}
create or replace function public.list_reports(p_site uuid, f jsonb, p_offset integer default 0, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[]; v_total integer; v_rows jsonb;
begin
  if not private.is_member(p_site) then raise exception 'NOT_ON_SITE'; end if;
  select array_agg(id order by report_date desc, created_at desc), count(*) into v_ids, v_total from (
    select r.id, r.report_date, r.created_at from public.reports r
    where r.site_id = p_site and private.can_see_report(r.id)
      and (f ->> 'from' is null or r.report_date >= (f ->> 'from')::date)
      and (f ->> 'to' is null or r.report_date <= (f ->> 'to')::date)
      and (coalesce(jsonb_array_length(f -> 'locations'), 0) = 0 or r.location_id in (select (jsonb_array_elements_text(f -> 'locations'))::uuid))
      and (coalesce(f ->> 'author_role', '') = '' or (select p.role from public.profiles p where p.id = r.author_id) = f ->> 'author_role')
      and (coalesce(f ->> 'status', '') = '' or r.status = f ->> 'status')
      and (coalesce(f ->> 'shift', '') = '' or r.shift = f ->> 'shift')
      and (coalesce(f ->> 'agency_id', '') = '' or r.agency_id = (f ->> 'agency_id')::uuid)
      and (coalesce(f ->> 'trade_id', '') = '' or exists (select 1 from public.report_labour rl where rl.report_id = r.id and rl.trade_id = (f ->> 'trade_id')::uuid))
      and (coalesce(f ->> 'activity_id', '') = '' or exists (select 1 from public.report_work w where w.report_id = r.id and w.activity_id = (f ->> 'activity_id')::uuid))
      and (not coalesce((f ->> 'idle')::boolean, false) or r.idle_workers > 0)
      and (coalesce(f ->> 'idle_reason_id', '') = '' or exists (select 1 from public.report_idle ri where ri.report_id = r.id and ri.reason_id = (f ->> 'idle_reason_id')::uuid))
      and (coalesce(f ->> 'equipment_id', '') = '' or exists (select 1 from public.report_equipment re where re.report_id = r.id and re.equipment_id = (f ->> 'equipment_id')::uuid))
      and (not coalesce((f ->> 'low_eff')::boolean, false) or private.eff_is_low((select sum(wl.earned) / nullif(sum(wl.spent), 0) from private.work_lines(array[r.id]) wl)))
      and (not coalesce((f ->> 'mine')::boolean, false) or r.author_id = (select auth.uid()))
      and (not coalesce((f ->> 'gaps')::boolean, false) or coalesce(r.gaps, '[]') <> '[]')
      and (not coalesce((f ->> 'todo')::boolean, false) or private.waiting_on_me(r.id)
           or (r.author_id = (select auth.uid()) and r.status = 'returned'))
      and (coalesce(f ->> 'q', '') = '' or r.floor ilike '%' || (f ->> 'q') || '%' or r.author_name ilike '%' || (f ->> 'q') || '%'
           or r.remarks ilike '%' || (f ->> 'q') || '%' or r.report_code ilike '%' || (f ->> 'q') || '%')
    order by r.report_date desc, r.created_at desc) x;
  v_ids := coalesce(v_ids[p_offset + 1 : p_offset + least(p_limit, 200)], '{}');
  with w as (select report_id, sum(earned) e, sum(spent) s, count(*) filter (where rate is null) pending from private.work_lines(v_ids) group by report_id)
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'report_date', r.report_date, 'shift', r.shift, 'location', l.name, 'location_id', l.id, 'floor', r.floor,
      'agency', g.name, 'agency_kind', g.kind, 'author_name', r.author_name, 'author_id', r.author_id, 'workers', r.workers,
      'author_role', (select p.role from public.profiles p where p.id = r.author_id),
      'hours', r.normal_hours + r.ot_hours, 'manhours', r.paid_mh, 'late_workers', (select coalesce(sum(x.workers), 0) from public.report_late x where x.report_id = r.id),
      'late_mh', (select coalesce(sum(x.workers * x.hours), 0) from public.report_late x where x.report_id = r.id),
      'idle', r.idle_workers, 'lost', (select sum(i.workers * i.hours) from public.report_idle i where i.report_id = r.id),
      'status', r.status, 'updated_at', r.updated_at, 'report_code', r.report_code, 'late', r.late,
      'gaps', jsonb_array_length(coalesce(r.gaps, '[]')),   -- build 4.8
      -- build 4.3: why it was sent back, on the list itself
      'return_note', case when r.status = 'returned' then (select e.actor_name || ': ' || e.comment from public.report_events e
                     where e.report_id = r.id and e.action in ('return', 'reopen') order by e.at desc limit 1) end,
      'files', (select count(*) from public.report_photos ph where ph.report_id = r.id),
      'eff', case when w.s > 0 then round(w.e / w.s, 4) end, 'norm_pending', coalesce(w.pending, 0))
      order by array_position(v_ids, r.id)), '[]')
  into v_rows
  from public.reports r join public.locations l on l.id = r.location_id
  left join public.agencies g on g.id = r.agency_id left join w on w.report_id = r.id
  where r.id = any (v_ids);
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

-- One report in full, with what the signed-in person may do with it.
create or replace function public.get_report(p_report uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_r public.reports; v_me uuid := (select auth.uid()); v_open boolean; v_rw boolean;
begin
  select * into v_r from public.reports where id = p_report;
  if v_r.id is null or not private.can_see_report(v_r.id) then raise exception 'NOT_FOUND'; end if;
  v_open := coalesce(v_r.gaps, '[]') <> '[]';
  v_rw := private.can_mark_rework(v_r);
  return jsonb_build_object(
    'report', to_jsonb(v_r) || jsonb_build_object(
       'location', (select name from public.locations where id = v_r.location_id),
       'agency', (select name from public.agencies where id = v_r.agency_id),
       'idle_reason', (select jsonb_build_object('key', key, 'labels', labels) from public.idle_reasons where id = v_r.idle_reason_id)),
    'labour', (select coalesce(jsonb_agg(jsonb_build_object('trade_id', t.id, 'key', t.key, 'labels', t.labels, 'workers', rl.workers) order by t.sort_order), '[]')
               from public.report_labour rl join public.trades t on t.id = rl.trade_id where rl.report_id = v_r.id),
    'late', (select coalesce(jsonb_agg(jsonb_build_object('trade_id', t.id, 'key', t.key, 'labels', t.labels, 'workers', x.workers, 'hours', x.hours) order by t.sort_order, x.hours desc), '[]')
             from public.report_late x join public.trades t on t.id = x.trade_id where x.report_id = v_r.id),
    'work', (select coalesce(jsonb_agg(jsonb_build_object('activity_id', a.id, 'key', a.key, 'labels', a.labels, 'unit', a.unit,
                'work_id', rw.id, 'rework', private.rework_info(rw), 'rework_hint', v_rw and private.rework_likely(rw),
                'quantity', wl.quantity, 'workers', wl.workers, 'hours', wl.hours, 'own_hours', rw.hours, 'rate', wl.rate, 'target', round(wl.target, 2),
                'trades', (select coalesce(jsonb_agg(jsonb_build_object('trade_id', t.id, 'key', t.key, 'labels', t.labels, 'workers', (y ->> 'workers')::integer, 'hours', (y ->> 'hours')::numeric) order by t.sort_order), '[]')
                           from jsonb_array_elements(rw.trades) y join public.trades t on t.id = (y ->> 'trade_id')::uuid),
                'eff', case when wl.target > 0 then round(wl.quantity / wl.target, 4) end,
                -- build 5.6: the crew of the norm in force that day, to show beside the crew that did the work
                'norm_crew', (select private.crew_named(an.crew) from public.activity_norms an where an.activity_id = a.id and an.effective_from <= v_r.report_date
                              order by an.effective_from desc, an.set_at desc limit 1)) order by rw.line_no), '[]')
             from private.work_lines(array[v_r.id]) wl join public.report_work rw on rw.id = wl.work_id join public.activities a on a.id = wl.activity_id),
    'eff', (select case when sum(spent) > 0 then round(sum(earned) / sum(spent), 4) end from private.work_lines(array[v_r.id])),
    'idle', (select coalesce(jsonb_agg(jsonb_build_object('reason_id', i.reason_id, 'key', ir.key, 'labels', ir.labels, 'workers', i.workers,
                'hours', i.hours, 'note', i.note, 'lost', i.workers * i.hours, 'trade_id', i.trade_id, 'trade_key', tr.key, 'trade_labels', tr.labels) order by i.line_no), '[]')
             from public.report_idle i left join public.idle_reasons ir on ir.id = i.reason_id left join public.trades tr on tr.id = i.trade_id where i.report_id = v_r.id),
    'equipment', (select coalesce(jsonb_agg(jsonb_build_object('equipment_id', e.equipment_id, 'key', et.key, 'labels', et.labels, 'units', e.units,
                'hours_used', e.hours_used, 'hours_idle', e.hours_idle, 'note', e.note) order by e.line_no), '[]')
             from public.report_equipment e join public.equipment_types et on et.id = e.equipment_id where e.report_id = v_r.id),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('action', e.action, 'name', e.actor_name, 'role', e.actor_role,
                'signature', e.signature, 'comment', e.comment, 'at', e.at) order by e.at), '[]')
               from public.report_events e where e.report_id = v_r.id),
    'photos', (select coalesce(jsonb_agg(jsonb_build_object('id', ph.id, 'path', ph.storage_path, 'name', ph.file_name, 'mime', ph.mime, 'size', ph.size_bytes, 'tag', ph.tag) order by ph.created_at), '[]')
               from public.report_photos ph where ph.report_id = v_r.id),
    'same_work', private.same_work(v_r.id),
    -- build 4.8: 'complete' instead of verify and approve while something is missing
    'can', jsonb_build_object(
       'rework', v_rw,
       'complete', v_r.status = 'submitted' and v_open and v_r.author_id <> v_me and (private.can(v_r.site_id, 'verify') or private.can(v_r.site_id, 'approve')) and private.can_see_location(v_r.location_id),
       'edit', v_r.author_id = v_me and (v_r.status = 'returned' or (v_r.status = 'submitted' and private.can(v_r.site_id, 'edit_own'))),
       'verify', not v_open and v_r.status = 'submitted' and v_r.author_id <> v_me and private.can(v_r.site_id, 'verify') and private.can_see_location(v_r.location_id),
       'approve', not v_open and v_r.status = 'verified' and v_r.author_id <> v_me and private.can(v_r.site_id, 'approve') and private.can_see_location(v_r.location_id),
       'verify_approve', not v_open and v_r.status = 'submitted' and v_r.author_id <> v_me and private.can(v_r.site_id, 'verify') and private.can(v_r.site_id, 'approve') and private.can_see_location(v_r.location_id),
       'return', ((v_r.status = 'submitted' and private.can(v_r.site_id, 'verify')) or (v_r.status = 'verified' and private.can(v_r.site_id, 'approve'))) and private.can_see_location(v_r.location_id),
       'reopen', v_r.status = 'approved' and private.is_site_admin(v_r.site_id),
       'photos', private.may_attach(v_r.id)));
end $$;

-- My most recent report on a site, for "Copy yesterday".
create or replace function public.my_last_report(p_site uuid, p_location uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.get_report(r.id) from public.reports r
  where r.site_id = p_site and r.author_id = (select auth.uid()) and (p_location is null or r.location_id = p_location)
  order by r.report_date desc, r.created_at desc limit 1
$$;

-- --------------------------------------------------------------- dashboard
-- p_mode 'loc' = my locations; 'exec' = every location of the site (needs exec_dashboard).
-- f: {from, to, locations:[uuid], trade_id, activity_id, agency_id, shift, approved_only}
-- build 4.0: people who usually report for a place (they sent a report there in the last 14 days) and have not on a day
-- the place is expected to report. Checkers and approvers are not chased.
create or replace function private.missing_people(p_site uuid, p_locs uuid[], p_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('name', z.author_name, 'location', z.loc) order by z.lso, z.author_name), '[]')
  from (select distinct on (r.author_id) r.author_id, r.author_name, l.name loc, l.sort_order lso
        from public.reports r join public.locations l on l.id = r.location_id
        join public.profiles pr on pr.id = r.author_id and pr.active
        where r.site_id = p_site and r.location_id = any (p_locs) and r.report_date between p_date - 14 and p_date - 1
          and not r.self_approved and private.report_expected(r.location_id, p_date)
          and private.user_can(r.author_id, p_site, 'submit') and not private.user_can(r.author_id, p_site, 'verify')
          and not exists (select 1 from public.reports x where x.author_id = r.author_id and x.site_id = p_site and x.report_date = p_date)
        order by r.author_id, r.report_date desc) z);
end $$;
revoke execute on function private.missing_people(uuid, uuid[], date) from public, anon, authenticated;

-- build 4.0: workers and man-hours per contractor and trade, with the work each contractor did, for summaries.

-- build 4.0: hours per worker of one trade added (or taken off) by "some worked longer or shorter". They belong to
-- the trade of those people, shared over that trade's workers; other trades get none. Longer = overtime. Shorter comes
-- off each person's overtime first, then normal hours. late_ot + late_n = late_h.
create or replace function private.late_ot(p_report uuid, p_trade uuid)
returns numeric language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce((select sum(case when l.hours > 0 then l.workers * l.hours else - l.workers * least(- l.hours, r.ot_hours) end)
                      / nullif((select x.workers from public.report_labour x where x.report_id = r.id and x.trade_id = p_trade), 0)
          from public.reports r join public.report_late l on l.report_id = r.id and l.trade_id = p_trade where r.id = p_report group by r.id), 0);
end $$;
create or replace function private.late_n(p_report uuid, p_trade uuid)
returns numeric language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce((select sum(case when l.hours > 0 then 0 else - l.workers * (- l.hours - least(- l.hours, r.ot_hours)) end)
                      / nullif((select x.workers from public.report_labour x where x.report_id = r.id and x.trade_id = p_trade), 0)
          from public.reports r join public.report_late l on l.report_id = r.id and l.trade_id = p_trade where r.id = p_report group by r.id), 0);
end $$;
create or replace function private.late_h(p_report uuid, p_trade uuid)
returns numeric language plpgsql stable security definer set search_path = '' as $$
begin return private.late_ot(p_report, p_trade) + private.late_n(p_report, p_trade); end $$;
revoke execute on function private.late_h(uuid, uuid), private.late_ot(uuid, uuid), private.late_n(uuid, uuid) from public, anon, authenticated;

-- build 4.6: the engineer(s) looking after a place, for crew reports a manager files in the engineer's place
create or replace function private.location_engineers(p_loc uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(string_agg(p.full_name, ', ' order by p.full_name), '')
  from public.user_locations ul join public.profiles p on p.id = ul.user_id and p.active and p.role = 'engineer'
  where ul.location_id = p_loc
$$;
revoke execute on function private.location_engineers(uuid) from public, anon, authenticated;

create or replace function private.contractor_table(p_ids uuid[], p_lang text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', coalesce(g.name, '—'), 'kind', g.kind, 'reports', z.n, 'workers', z.w, 'manhours', z.mh,
      'trades', (select coalesce(jsonb_agg(jsonb_build_object('label', private.label(t.labels, t.key, p_lang), 'workers', y.w, 'manhours', y.mh) order by y.w desc), '[]')
                 from (select rl.trade_id, sum(rl.workers) w, sum(rl.workers * (r.normal_hours + r.ot_hours + private.late_h(r.id, rl.trade_id))) mh
                       from public.report_labour rl join public.reports r on r.id = rl.report_id
                       where rl.report_id = any (p_ids) and r.agency_id is not distinct from z.agency_id group by 1) y
                 join public.trades t on t.id = y.trade_id),
      'work', (select coalesce(jsonb_agg(jsonb_build_object('label', private.label(a.labels, a.key, p_lang), 'unit', a.unit, 'quantity', y.q) order by a.sort_order), '[]')
               from (select w.activity_id, sum(w.quantity) q from public.report_work w join public.reports r on r.id = w.report_id
                     where w.report_id = any (p_ids) and r.agency_id is not distinct from z.agency_id group by 1) y
               join public.activities a on a.id = y.activity_id))
      order by z.w desc), '[]')
  from (select r.agency_id, count(*) n, sum(r.workers) w, sum(r.paid_mh) mh
        from public.reports r where r.id = any (p_ids) group by 1) z
  left join public.agencies g on g.id = z.agency_id
$$;
revoke execute on function private.contractor_table(uuid[], text) from public, anon, authenticated;

create or replace function public.dashboard(p_site uuid, p_mode text, f jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_from date := (f ->> 'from')::date; v_to date := (f ->> 'to')::date;
  v_today date := (now() at time zone 'Asia/Dubai')::date; v_lang text;
  v_locs uuid[]; v_reports uuid[]; v_all_reports boolean; v_days integer; v_weekly boolean; v_missing_day date;
  v_trade uuid := nullif(f ->> 'trade_id', '')::uuid; v_act uuid := nullif(f ->> 'activity_id', '')::uuid;
  v_trade_key text;
  out jsonb;
begin
  if v_from is null or v_to is null or v_to < v_from or v_to - v_from > 1100 then raise exception 'BAD_RANGE'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  if p_mode = 'exec' then
    if not private.can(p_site, 'exec_dashboard') then raise exception 'NOT_ALLOWED_EXEC'; end if;
    select array_agg(id) into v_locs from public.locations where site_id = p_site and active;
    v_all_reports := true;
  else
    if not private.can(p_site, 'loc_dashboard') then raise exception 'NOT_ALLOWED_DASHBOARD'; end if;
    select array_agg(l) into v_locs from private.my_locations(p_site) l join public.locations x on x.id = l and x.active;
    v_all_reports := private.can(p_site, 'view_location') or private.can(p_site, 'verify') or private.can(p_site, 'approve') or private.is_site_admin(p_site);
  end if;
  if coalesce(jsonb_array_length(f -> 'locations'), 0) > 0 then
    select array_agg(x) into v_locs from unnest(v_locs) x where x in (select (jsonb_array_elements_text(f -> 'locations'))::uuid);
  end if;
  v_locs := coalesce(v_locs, '{}');
  select key into v_trade_key from public.trades where id = v_trade;

  select coalesce(array_agg(r.id), '{}') into v_reports from public.reports r
  where r.site_id = p_site and r.location_id = any (v_locs) and r.report_date between v_from and v_to
    and r.status <> 'returned'   -- build 4.0: a returned report counts nowhere until it is sent again
    and (v_all_reports or r.author_id = (select auth.uid()))
    and (coalesce(f ->> 'shift', '') = '' or r.shift = f ->> 'shift')
    and (coalesce(f ->> 'agency_id', '') = '' or r.agency_id = (f ->> 'agency_id')::uuid)
    and (not coalesce((f ->> 'approved_only')::boolean, false) or r.status = 'approved')
    and (v_act is null or exists (select 1 from public.report_work w where w.report_id = r.id and w.activity_id = v_act))
    and (v_trade is null or exists (select 1 from public.report_labour rl where rl.report_id = r.id and rl.trade_id = v_trade));

  v_days := greatest(least(v_to, v_today) - v_from + 1, 0);
  v_weekly := v_to - v_from > 60;
  v_missing_day := least(v_to, v_today);

  create temporary table if not exists _wl (report_id uuid, activity_id uuid, quantity numeric, workers integer, hours numeric,
    rate numeric, target numeric, earned numeric, spent numeric) on commit drop;
  truncate _wl;
  insert into _wl select wl.report_id, wl.activity_id, wl.quantity, wl.workers, wl.hours, wl.rate, wl.target, wl.earned, wl.spent
  from private.work_lines(v_reports) wl join public.activities a on a.id = wl.activity_id
  where (v_act is null or wl.activity_id = v_act) and (v_trade_key is null or a.main_trade_key = v_trade_key);

  select jsonb_build_object(
    'kpi', (select jsonb_build_object(
        'reports', count(*), 'location_days', count(distinct (r.location_id, r.report_date)), 'self_approved', count(*) filter (where r.self_approved),
        -- build 3.5: a place that sent a report on a day off or a stopped day counts on both sides ("11 of 11", not "11 of 10")
        'expected', (select count(*) from unnest(v_locs) x, generate_series(v_from, least(v_to, v_today), interval '1 day') g
                     where private.report_expected(x, g::date)
                        or exists (select 1 from public.reports r2 where r2.location_id = x and r2.report_date = g::date)),
        'workers', coalesce(sum(case when v_trade is null then r.workers else (select rl.workers from public.report_labour rl where rl.report_id = r.id and rl.trade_id = v_trade) end), 0),
        'manhours', coalesce(sum(case when v_trade is null then r.paid_mh else (select rl.workers from public.report_labour rl where rl.report_id = r.id and rl.trade_id = v_trade)
                                 * (r.normal_hours + r.ot_hours + private.late_h(r.id, v_trade)) end), 0),
        'idle', case when v_trade is null then coalesce(sum(r.idle_workers), 0)
                else (select coalesce(sum(i.workers), 0) from public.report_idle i where i.report_id = any (v_reports) and (i.trade_id = v_trade or i.trade_id is null)) end,
        'lost_hours', (select coalesce(sum(i.workers * i.hours), 0) from public.report_idle i where i.report_id = any (v_reports) and (v_trade is null or i.trade_id = v_trade or i.trade_id is null)),
        'equip_used', (select coalesce(sum(e.units * e.hours_used), 0) from public.report_equipment e where e.report_id = any (v_reports)),
        'equip_idle', (select coalesce(sum(e.units * e.hours_idle), 0) from public.report_equipment e where e.report_id = any (v_reports)),
        'eff', (select case when sum(spent) > 0 then round(sum(earned) / sum(spent), 4) end from _wl),
        'pending_lines', (select count(*) from _wl where rate is null),
        'days', v_days, 'weekly', v_weekly)
      from public.reports r where r.id = any (v_reports)),
    -- build 3.4: crew man-hours booked neither to an activity nor to idle time (only without an activity or trade filter)
    'unaccounted', case when v_act is null and v_trade is null then (
        select jsonb_build_object('manhours', coalesce(sum(greatest(u.mh - u.booked - u.idle, 0)), 0),
          'by_author', coalesce(jsonb_agg(jsonb_build_object('name', u.author_name, 'manhours', u.mh, 'booked', u.booked, 'idle', u.idle,
                'unaccounted', u.mh - u.booked - u.idle, 'reports', u.n) order by u.mh - u.booked - u.idle desc) filter (where u.mh - u.booked - u.idle > 0), '[]'))
        from (select r.author_name, count(*) n, sum(r.paid_mh) mh,
                coalesce(sum((select sum(w.workers * coalesce(w.hours, r.normal_hours + r.ot_hours)) from public.report_work w where w.report_id = r.id)), 0) booked,
                coalesce(sum((select sum(i.workers * i.hours) from public.report_idle i where i.report_id = r.id)), 0) idle
              from public.reports r where r.id = any (v_reports) group by r.author_name) u) end,
    'trend', (select coalesce(jsonb_agg(jsonb_build_object('d', a.d, 'eff', b.eff, 'workers', a.workers) order by a.d), '[]') from
        (select case when v_weekly then date_trunc('week', r.report_date)::date else r.report_date end d, sum(r.workers) workers
         from public.reports r where r.id = any (v_reports) group by 1) a
        left join
        (select case when v_weekly then date_trunc('week', r.report_date)::date else r.report_date end d,
                case when sum(w.spent) > 0 then round(sum(w.earned) / sum(w.spent), 4) end eff
         from _wl w join public.reports r on r.id = w.report_id group by 1) b on b.d = a.d),
    'by_location', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'workers', coalesce(x.workers, 0), 'manhours', coalesce(x.mh, 0),
          'reports', coalesce(x.n, 0), 'eff', y.eff) order by l.sort_order, l.code), '[]')
        from public.locations l
        left join (select r.location_id, sum(r.workers) workers, sum(r.paid_mh) mh, count(*) n
                   from public.reports r where r.id = any (v_reports) group by 1) x on x.location_id = l.id
        left join (select r.location_id, case when sum(w.spent) > 0 then round(sum(w.earned) / sum(w.spent), 4) end eff
                   from _wl w join public.reports r on r.id = w.report_id group by 1) y on y.location_id = l.id
        where l.id = any (v_locs)),
    'by_trade', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'key', t.key, 'label', private.label(t.labels, t.key, v_lang), 'workers', s) order by s desc), '[]')
        from (select rl.trade_id, sum(rl.workers) s from public.report_labour rl where rl.report_id = any (v_reports)
              and (v_trade is null or rl.trade_id = v_trade) group by 1) z join public.trades t on t.id = z.trade_id),
    'by_activity', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'key', a.key, 'label', private.label(a.labels, a.key, v_lang), 'unit', a.unit,
          'quantity', q, 'target', round(tg, 2), 'workers', wk, 'eff', case when tg > 0 then round(eff, 4) end, 'norm_pending', no_norm, 'open_qty', oq,
          -- build 4.5: which contractors did it
          'contractors', (select coalesce(jsonb_agg(jsonb_build_object('name', coalesce(g.name, '—'), 'quantity', y.q, 'workers', y.wk,
               'eff', case when y.s > 0 then round(y.e / y.s, 4) end) order by y.q desc), '[]')
             from (select r.agency_id, sum(w.quantity) q, sum(w.workers) wk, sum(w.earned) e, sum(w.spent) s from _wl w join public.reports r on r.id = w.report_id
                   where w.activity_id = z.activity_id group by 1) y left join public.agencies g on g.id = y.agency_id))
          order by (tg is null), eff nulls last), '[]')
        from (select w.activity_id, count(w.rate) = 0 no_norm, sum(w.quantity) filter (where w.rate is not null and w.spent is null) oq, sum(w.quantity) q, sum(w.target) tg, sum(w.workers) wk,
                     case when sum(w.spent) > 0 then sum(w.earned) / sum(w.spent) end eff
              from _wl w group by 1) z join public.activities a on a.id = z.activity_id),
    'idle', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'key', i.key, 'label', coalesce(private.label(i.labels, i.key, v_lang), '—'),
          'workers', z.w, 'hours', z.h,
          -- build 4.5: which trade of which contractor stood idle
          'who', (select coalesce(jsonb_agg(jsonb_build_object('contractor', coalesce(g.name, '—'), 'trade', private.label(t.labels, t.key, v_lang), 'workers', y.w, 'hours', y.h) order by y.h desc), '[]')
             from (select r.agency_id, ri.trade_id, sum(ri.workers) w, sum(ri.workers * ri.hours) h from public.report_idle ri join public.reports r on r.id = ri.report_id
                   where ri.report_id = any (v_reports) and ri.reason_id is not distinct from z.reason_id
                     and (v_trade is null or ri.trade_id = v_trade or ri.trade_id is null) group by 1, 2) y
             left join public.agencies g on g.id = y.agency_id left join public.trades t on t.id = y.trade_id)) order by z.h desc), '[]')
        from (select ri.reason_id, sum(ri.workers) w, sum(ri.workers * ri.hours) h from public.report_idle ri where ri.report_id = any (v_reports)
                and (v_trade is null or ri.trade_id = v_trade or ri.trade_id is null) group by 1) z
        left join public.idle_reasons i on i.id = z.reason_id),
    'equipment', (select coalesce(jsonb_agg(jsonb_build_object('id', et.id, 'key', et.key, 'label', private.label(et.labels, et.key, v_lang),
          'used', z.u, 'idle', z.i, 'reports', z.n) order by z.u + z.i desc), '[]')
        from (select e.equipment_id, sum(e.units * e.hours_used) u, sum(e.units * e.hours_idle) i, count(distinct e.report_id) n
              from public.report_equipment e where e.report_id = any (v_reports) group by 1) z
        join public.equipment_types et on et.id = z.equipment_id),
    'plans', case when private.can(p_site, 'see_plans') or private.is_site_admin(p_site) then private.plan_progress(p_site, v_locs, v_lang) else '[]'::jsonb end,
    'by_agency', (select coalesce(jsonb_agg(jsonb_build_object('id', z.agency_id, 'name', coalesce(g.name, '—'), 'kind', g.kind, 'workers', z.workers, 'manhours', z.manhours, 'eff', y.eff) order by y.eff desc nulls last), '[]')
        from (select r.agency_id, sum(r.workers) workers, sum(r.paid_mh) manhours from public.reports r where r.id = any (v_reports) group by 1) z
        left join (select r.agency_id, case when sum(w.spent) > 0 then round(sum(w.earned) / sum(w.spent), 4) end eff
                   from _wl w join public.reports r on r.id = w.report_id group by 1) y on y.agency_id is not distinct from z.agency_id
        left join public.agencies g on g.id = z.agency_id),
    'missing_day', v_missing_day,
    -- build 4.0: returned reports, listed apart, and the people whose report is missing (not only the places)
    'returned', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'code', r.report_code, 'author', r.author_name, 'date', r.report_date) order by r.report_date, r.report_code), '[]')
        from public.reports r where r.site_id = p_site and r.location_id = any (v_locs) and r.report_date between v_from and v_to and r.status = 'returned'
          and (v_all_reports or r.author_id = (select auth.uid()))),
    'missing_people', case when v_missing_day >= v_from then private.missing_people(p_site, v_locs, v_missing_day) else '[]'::jsonb end,
    'stops', private.stops_in(p_site, v_locs, v_from, v_to),
    'missing', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name) order by l.sort_order, l.code), '[]')
        from public.locations l where l.id = any (v_locs) and v_missing_day >= v_from and private.report_expected(l.id, v_missing_day)
          and not exists (select 1 from public.reports r where r.location_id = l.id and r.report_date = v_missing_day)),
    'first_report', (select min(report_date) from public.reports where site_id = p_site)
  ) into out;
  return out;
end $$;

-- Flat rows for Excel and CSV, same scope rules as the dashboard (needs the export tick).
create or replace function public.export_data(p_site uuid, p_mode text, f jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[]; v_lang text;
  -- build 3.4: norm figures only for people who see norms (not foremen or charge hands)
  v_hide text[] := case when private.can(p_site, 'set_norms') or private.can(p_site, 'loc_dashboard') or private.can(p_site, 'exec_dashboard')
                          or private.is_site_admin(p_site) then '{}'::text[] else array['Norm per man-hour', 'Expected (norm)'] end;
begin
  if not private.can(p_site, 'export') then raise exception 'NOT_ALLOWED_EXPORT'; end if;
  if p_mode = 'exec' and not private.can(p_site, 'exec_dashboard') then raise exception 'NOT_ALLOWED_EXEC'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  select coalesce(array_agg(r.id), '{}') into v_ids from public.reports r
  where r.site_id = p_site and r.report_date between (f ->> 'from')::date and (f ->> 'to')::date
    and (case when p_mode = 'exec' then true else private.can_see_report(r.id) and r.location_id in (select private.my_locations(p_site)) end)
    and (coalesce(jsonb_array_length(f -> 'locations'), 0) = 0 or r.location_id in (select (jsonb_array_elements_text(f -> 'locations'))::uuid))
    and (coalesce(f ->> 'shift', '') = '' or r.shift = f ->> 'shift')
    and (coalesce(f ->> 'agency_id', '') = '' or r.agency_id = (f ->> 'agency_id')::uuid)
    and (not coalesce((f ->> 'approved_only')::boolean, false) or r.status = 'approved');
  if cardinality(v_ids) > 20000 then raise exception 'TOO_MANY_ROWS' using hint = 'Pick a shorter date range.'; end if;
  return jsonb_build_object(
    'reports', (select coalesce(jsonb_agg(jsonb_build_object('Report no.', r.report_code, 'Date', r.report_date, 'Shift', r.shift, 'Location', l.name, 'Floor / zone', r.floor,
        'Contractor', g.name, 'Contractor type', case g.kind when 'direct' then 'Direct labour' when 'sub' then 'Subcontractor' when 'supply' then 'Manpower supply' when 'plant' then 'Plant hire' end, 'Written by', r.author_name, 'Workers', r.workers, 'Normal hours', r.normal_hours, 'OT hours', r.ot_hours, 'Stayed longer (workers)', r.late_workers, 'Extra hours', r.late_hours,
        'Man-hours', r.paid_mh, 'Idle workers', r.idle_workers,
        'Lost man-hours', (select sum(ri.workers * ri.hours) from public.report_idle ri where ri.report_id = r.id),
        'Idle reason', private.idle_text(r.id, v_lang), 'Efficiency %', round(100 * e.eff, 1), 'Status', r.status,
        'Max temp °C', r.weather ->> 'temp_max',
        'Sent late', case when r.late then 'yes' else '' end, 'Remarks', r.remarks,
        'Report ID', r.id) order by r.report_date, l.sort_order), '[]')
      from public.reports r join public.locations l on l.id = r.location_id left join public.agencies g on g.id = r.agency_id
      left join (select report_id, case when sum(spent) > 0 then sum(earned) / sum(spent) end eff from private.work_lines(v_ids) group by 1) e on e.report_id = r.id
      where r.id = any (v_ids)),
    'work', (select coalesce(jsonb_agg(jsonb_build_object('Report no.', r.report_code, 'Date', r.report_date, 'Shift', r.shift, 'Location', l.name, 'Floor / zone', r.floor,
        'Contractor', g.name, 'Activity', private.label(a.labels, a.key, v_lang), 'Unit', a.unit, 'Quantity', w.quantity, 'Of which rework', (select x.rework_qty from public.report_work x where x.id = w.work_id), 'Workers', w.workers, 'Hours', w.hours,
        'Norm per man-hour', w.rate, 'Expected (norm)', round(w.target, 2), 'Efficiency %', case when w.target > 0 then round(100 * w.quantity / w.target, 1) end,
        'Status', r.status, 'Report ID', r.id) - v_hide order by r.report_date, l.sort_order), '[]')
      from private.work_lines(v_ids) w join public.reports r on r.id = w.report_id join public.locations l on l.id = r.location_id
      left join public.agencies g on g.id = r.agency_id join public.activities a on a.id = w.activity_id),
    -- build 3.4: the targets set in Plan and targets, against what was done, for the same dates
    'targets', (select coalesce(jsonb_agg(jsonb_build_object('Activity', x ->> 'activity', 'Location', coalesce(nullif(x ->> 'location', ''), 'Whole site'),
        'Unit', x ->> 'unit', 'Target', round((x ->> 'target')::numeric, case when (x ->> 'target')::numeric >= 10 then 0 else 1 end), 'Actual', (x ->> 'actual')::numeric,
        '% of target', case when (x ->> 'target')::numeric > 0 then round(100 * (x ->> 'actual')::numeric / (x ->> 'target')::numeric, 1) end)), '[]')
      from jsonb_array_elements(case when (f ->> 'to')::date - (f ->> 'from')::date <= 400 then public.target_progress(p_site, (f ->> 'from')::date, (f ->> 'to')::date, null) else '[]' end) x),
    'labour', (select coalesce(jsonb_agg(jsonb_build_object('Report no.', r.report_code, 'Date', r.report_date, 'Shift', r.shift, 'Location', l.name, 'Floor / zone', r.floor,
        'Contractor', g.name, 'Trade', private.label(t.labels, t.key, v_lang), 'Workers', rl.workers, 'Report ID', r.id) order by r.report_date, l.sort_order), '[]')
      from public.report_labour rl join public.reports r on r.id = rl.report_id join public.locations l on l.id = r.location_id
      left join public.agencies g on g.id = r.agency_id
      join public.trades t on t.id = rl.trade_id where rl.report_id = any (v_ids)),
    'idle', (select coalesce(jsonb_agg(jsonb_build_object('Report no.', r.report_code, 'Date', r.report_date, 'Shift', r.shift, 'Location', l.name, 'Floor / zone', r.floor,
        'Contractor', g.name, 'Trade', private.label(tr.labels, tr.key, v_lang),
        'Idle cause', coalesce(private.label(ir.labels, ir.key, v_lang), ''), 'Note', ri.note, 'Workers', ri.workers, 'Hours', ri.hours,
        'Lost man-hours', ri.workers * ri.hours, 'Report ID', r.id) order by r.report_date, l.sort_order, ri.line_no), '[]')
      from public.report_idle ri join public.reports r on r.id = ri.report_id join public.locations l on l.id = r.location_id
      left join public.agencies g on g.id = r.agency_id left join public.trades tr on tr.id = ri.trade_id
      left join public.idle_reasons ir on ir.id = ri.reason_id where ri.report_id = any (v_ids)),
    'equipment', (select coalesce(jsonb_agg(jsonb_build_object('Report no.', r.report_code, 'Date', r.report_date, 'Shift', r.shift, 'Location', l.name,
        'Contractor', (select g.name from public.agencies g where g.id = r.agency_id), 'Equipment', private.label(et.labels, et.key, v_lang), 'Units', e.units, 'Hours working', e.hours_used, 'Hours standing', e.hours_idle,
        'Machine-hours working', e.units * e.hours_used, 'Note', e.note, 'Report ID', r.id) order by r.report_date, l.sort_order, e.line_no), '[]')
      from public.report_equipment e join public.reports r on r.id = e.report_id join public.locations l on l.id = r.location_id
      join public.equipment_types et on et.id = e.equipment_id where e.report_id = any (v_ids)));
end $$;

-- ------------------------------------------------------------------ norms
create or replace function private.norm_approver(p_site uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can(p_site, 'approve_norms') or private.is_site_admin(p_site)
$$;
-- build 5.6: a crew with its trades' names, for the screens
create or replace function private.crew_named(p_crew jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_agg(jsonb_build_object('trade_id', y.value ->> 'trade_id', 'key', coalesce(t.key, y.value ->> 'key'), 'labels', coalesce(t.labels, '{}'), 'workers', (y.value ->> 'workers')::integer) order by y.ordinality)
  from jsonb_array_elements(case when jsonb_typeof(p_crew) = 'array' then p_crew end) with ordinality y left join public.trades t on t.id = (y.value ->> 'trade_id')::uuid
$$;

-- build 5.6: reads a norm given as {crew: [{trade_id, workers} or {labels, workers}], hours, quantity} and works out its rate.
-- Returns {crew, hours, quantity, rate}, or null when p has no crew. A trade given by its name is found on the list, or added
-- to this site's list when p_make is true (only for people who put norms in force).
create or replace function private.norm_basis(p_site uuid, p jsonb, p_make boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare y jsonb; v_id uuid; v_key text; v_n integer; v_all integer := 0; v_crew jsonb := '[]'; v_h numeric; v_q numeric; v_rate numeric;
begin
  if coalesce(jsonb_typeof(p -> 'crew'), 'null') = 'null' then return null; end if;
  if jsonb_typeof(p -> 'crew') <> 'array' or jsonb_array_length(p -> 'crew') not between 1 and 12 then raise exception 'CREW_NEEDED'; end if;
  for y in select value from jsonb_array_elements(p -> 'crew') loop
    v_n := nullif(y ->> 'workers', '')::integer; v_id := nullif(y ->> 'trade_id', '')::uuid; v_key := null;
    if v_n is null or v_n not between 1 and 500 then raise exception 'CREW_NEEDED'; end if;
    if v_id is not null then
      select key into v_key from public.trades where id = v_id and (site_id is null or private.is_member(site_id));
    else
      v_key := trim(both '_' from regexp_replace(lower(trim(coalesce(y -> 'labels' ->> 'en', ''))), '[^a-z0-9]+', '_', 'g'));
      if length(v_key) < 2 then raise exception 'CREW_NEEDED'; end if;
      select id into v_id from public.trades where key = v_key and (site_id is null or site_id = p_site) order by active desc, site_id nulls first limit 1;
      if v_id is null then
        if not p_make then raise exception 'NOT_ALLOWED_NORMS'; end if;
        insert into public.trades (site_id, key, labels, sort_order)
        values (p_site, v_key, (select jsonb_object_agg(k, left(trim(y -> 'labels' ->> k), 60)) from unnest(array['en', 'hi', 'ur', 'ar']) k where trim(coalesce(y -> 'labels' ->> k, '')) <> ''), 500)
        returning id into v_id;
      elsif p_make then update public.trades set active = true where id = v_id and site_id = p_site and not active;
      end if;
    end if;
    if v_key is null then raise exception 'CREW_NEEDED'; end if;
    if exists (select 1 from jsonb_array_elements(v_crew) x where x ->> 'trade_id' = v_id::text) then   -- the same trade twice is one line
      select jsonb_agg(case when x.value ->> 'trade_id' = v_id::text then x.value || jsonb_build_object('workers', (x.value ->> 'workers')::integer + v_n) else x.value end order by x.ordinality)
      into v_crew from jsonb_array_elements(v_crew) with ordinality x;
    else v_crew := v_crew || jsonb_build_array(jsonb_build_object('trade_id', v_id, 'key', v_key, 'workers', v_n)); end if;
    v_all := v_all + v_n;
  end loop;
  v_h := round(nullif(p ->> 'hours', '')::numeric, 2); v_q := round(nullif(p ->> 'quantity', '')::numeric, 4);
  if v_h is null or v_h <= 0 or v_h > 24 then raise exception 'NORM_HOURS'; end if;
  if v_q is null or v_q <= 0 then raise exception 'NORM_QUANTITY'; end if;
  v_rate := round(v_q / (v_all * v_h), 6);
  if v_rate <= 0 then raise exception 'NORM_QUANTITY'; end if;
  return jsonb_build_object('crew', v_crew, 'hours', v_h, 'quantity', v_q, 'rate', v_rate);
end $$;

-- build 5.6: whether an activity's unit is already used by figures; changing it then would change what they mean
create or replace function private.unit_used(p_activity uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin return exists (select 1 from public.report_work where activity_id = p_activity) or exists (select 1 from public.activity_plans where activity_id = p_activity)
    or exists (select 1 from public.activity_boq where activity_id = p_activity) or exists (select 1 from public.sub_rates where activity_id = p_activity)
    or exists (select 1 from public.targets where activity_id = p_activity);
end $$;
create or replace function private.set_unit(p_activity uuid, p_unit text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if nullif(trim(p_unit), '') is null or exists (select 1 from public.activities where id = p_activity and unit = trim(p_unit)) then return; end if;
  if length(trim(p_unit)) > 12 then raise exception 'UNIT_NEEDED'; end if;
  if private.unit_used(p_activity) then raise exception 'UNIT_IN_USE'; end if;
  update public.activities set unit = trim(p_unit) where id = p_activity;
end $$;

-- p_basis: {crew, hours, quantity} from norm_basis, or null for a norm given only as a rate
create or replace function private.put_norm(p_site uuid, p_activity uuid, p_rate numeric, p_from date, p_note text, p_basis jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles;
begin
  -- build 3.9: only the project manager or an executive (or a site admin) puts a norm in force
  if not private.norm_approver(p_site) then raise exception 'NOT_ALLOWED_NORMS'; end if;
  if p_rate is null or p_rate <= 0 then raise exception 'BAD_RATE'; end if;
  if p_from is null then raise exception 'BAD_DATE'; end if;
  if not exists (select 1 from public.activities where id = p_activity and (site_id is null or site_id = p_site)) then raise exception 'NOT_FOUND'; end if;
  select * into v_me from public.profiles where id = (select auth.uid());
  insert into public.activity_norms (site_id, activity_id, rate, effective_from, note, set_by, set_by_name, crew, hours, quantity)
  values (p_site, p_activity, p_rate, p_from, left(coalesce(p_note, ''), 300), v_me.id, v_me.full_name, p_basis -> 'crew', (p_basis ->> 'hours')::numeric, (p_basis ->> 'quantity')::numeric)
  on conflict (site_id, activity_id, effective_from) do update
    set rate = excluded.rate, note = excluded.note, set_by = excluded.set_by, set_by_name = excluded.set_by_name, set_at = now(),
        crew = excluded.crew, hours = excluded.hours, quantity = excluded.quantity;
end $$;
create or replace function public.set_norm(p_site uuid, p_activity uuid, p_rate numeric, p_from date, p_note text default '')
returns void language sql security definer set search_path = '' as $$ select private.put_norm(p_site, p_activity, p_rate, p_from, p_note, null) $$;
revoke execute on function private.crew_named(jsonb), private.norm_basis(uuid, jsonb, boolean), private.unit_used(uuid), private.set_unit(uuid, text),
  private.put_norm(uuid, uuid, numeric, date, text, jsonb) from public, anon, authenticated;

-- What crews actually achieved over the last p_days days: the middle (median)
-- output per man-hour per activity, to help management set a norm.
create or replace function public.suggested_norms(p_site uuid, p_days integer default 28)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when not private.can(p_site, 'set_norms') then '[]'::jsonb else coalesce(jsonb_agg(jsonb_build_object(
      'activity_id', activity_id, 'median', round(med::numeric, 3), 'lines', n, 'reports', nr)), '[]') end
  from (select w.activity_id,
               percentile_cont(0.5) within group (order by w.quantity / nullif(w.workers * coalesce(w.hours, r.normal_hours + r.ot_hours), 0)) med,
               count(*) n, count(distinct r.id) nr
        from public.report_work w join public.reports r on r.id = w.report_id
        where r.site_id = p_site and r.report_date >= (now() at time zone 'Asia/Dubai')::date - p_days
          and coalesce(w.hours, r.normal_hours + r.ot_hours) > 0 and r.status <> 'returned' and r.incomplete is not true
        group by 1 having count(*) >= 5) z
$$;

-- ------------------------------------------------------------------ admin
create or replace function public.admin_site(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  return jsonb_build_object(
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'login_id', p.login_id, 'role', p.role,
        'active', p.active, 'is_admin', m.is_admin, 'is_main_admin', p.is_main_admin,
        'reports_to', m.reports_to, 'away', m.away, 'due_time', to_char(m.due_time, 'HH24:MI'),
        'locations', (select coalesce(jsonb_agg(ul.location_id), '[]') from public.user_locations ul join public.locations l on l.id = ul.location_id
                      where ul.user_id = p.id and l.site_id = p_site),
        'overrides', (select coalesce(jsonb_object_agg(up.perm, up.allowed), '{}') from public.user_permissions up where up.user_id = p.id and up.site_id = p_site)
      ) order by p.full_name), '[]')
      from public.site_members m join public.profiles p on p.id = m.user_id where m.site_id = p_site),
    'role_permissions', (select coalesce(jsonb_object_agg(role || ':' || perm, allowed), '{}') from public.role_permissions where site_id = p_site),
    'permission_keys', (select jsonb_agg(jsonb_build_object('key', key, 'label', label) order by sort_order) from public.permission_keys),
    'locations', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'sort_order', sort_order, 'active', active,
                    'floors', private.floor_list(id)) order by sort_order, code), '[]')
                  from public.locations where site_id = p_site and removed_at is null),
    'equipment_types', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'key', key, 'labels', labels, 'active', active, 'shared', site_id is null) order by sort_order, key), '[]')
               from public.equipment_types where site_id is null or site_id = p_site),
    'agencies', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active, 'kind', kind, 'ot_factor', ot_factor, 'offday_factor', offday_factor) order by name), '[]') from public.agencies where site_id = p_site),
    'trades', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'key', key, 'labels', labels, 'active', active, 'shared', site_id is null) order by sort_order, key), '[]')
               from public.trades where site_id is null or site_id = p_site),
    'idle_reasons', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'key', key, 'labels', labels, 'active', active, 'shared', site_id is null, 'party', party) order by sort_order, key), '[]')
               from public.idle_reasons where site_id is null or site_id = p_site),
    'activities', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'key', key, 'labels', labels, 'unit', unit, 'main_trade_key', main_trade_key,
                   'reference_rate', reference_rate, 'active', active, 'shared', site_id is null) order by sort_order, key), '[]')
               from public.activities where site_id is null or site_id = p_site),
    'settings', (select private.site_settings(s) from public.sites s where s.id = p_site),
    'company', public.public_branding(),
    'is_main_admin', private.is_main_admin());
end $$;

-- Change a person on this site: role, admin tick, locations, switched on or off.
create or replace function public.admin_update_member(p_site uuid, p_user uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  if not exists (select 1 from public.site_members where site_id = p_site and user_id = p_user) then raise exception 'NOT_ON_SITE'; end if;
  if p_user = (select auth.uid()) and (p ? 'is_admin') and not (p ->> 'is_admin')::boolean and not private.is_main_admin() then
    raise exception 'CANNOT_REMOVE_OWN_ADMIN';
  end if;
  if (select is_main_admin from public.profiles where id = p_user) and not private.is_main_admin() then raise exception 'MAIN_ADMIN_ONLY'; end if;
  if p ? 'role' then update public.profiles set role = p ->> 'role' where id = p_user; end if;
  if p ? 'full_name' then update public.profiles set full_name = trim(p ->> 'full_name') where id = p_user; end if;
  if p ? 'active' then
    if p_user = (select auth.uid()) then raise exception 'CANNOT_SWITCH_OFF_SELF'; end if;
    update public.profiles set active = (p ->> 'active')::boolean where id = p_user;
  end if;
  if p ? 'is_admin' then update public.site_members set is_admin = (p ->> 'is_admin')::boolean where site_id = p_site and user_id = p_user; end if;
  perform private.set_member_extras(p_site, p_user, p);
  if p ? 'locations' then
    delete from public.user_locations ul using public.locations l where ul.location_id = l.id and l.site_id = p_site and ul.user_id = p_user;
    insert into public.user_locations (user_id, location_id)
    select p_user, l.id from public.locations l where l.site_id = p_site and l.id in (select (jsonb_array_elements_text(p -> 'locations'))::uuid)
    on conflict do nothing;
  end if;
end $$;

-- Put a person who already has an account (for example on another site) on this site.
create or replace function public.admin_add_existing(p_site uuid, p_login text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  select id into v_id from public.profiles where login_id = lower(trim(p_login));
  if v_id is null then raise exception 'NO_SUCH_PERSON'; end if;
  insert into public.site_members (site_id, user_id) values (p_site, v_id) on conflict do nothing;
  -- build 3.3: someone coming back to site is switched on again with the same ID
  update public.profiles set active = true where id = v_id and not active;
  update auth.users set banned_until = null, updated_at = now() where id = v_id and banned_until is not null;
  return v_id;
end $$;

create or replace function public.admin_remove_member(p_site uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  if p_user = (select auth.uid()) then raise exception 'CANNOT_REMOVE_SELF'; end if;
  delete from public.user_locations ul using public.locations l where ul.location_id = l.id and l.site_id = p_site and ul.user_id = p_user;
  delete from public.user_permissions where site_id = p_site and user_id = p_user;
  delete from public.site_members where site_id = p_site and user_id = p_user;
end $$;

create or replace function public.admin_set_role_perm(p_site uuid, p_role text, p_perm text, p_allowed boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  insert into public.role_permissions (site_id, role, perm, allowed) values (p_site, p_role, p_perm, p_allowed)
  on conflict (site_id, role, perm) do update set allowed = excluded.allowed;
end $$;

-- p_allowed null = back to the role's tick.
create or replace function public.admin_set_user_perm(p_site uuid, p_user uuid, p_perm text, p_allowed boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  if not exists (select 1 from public.site_members where site_id = p_site and user_id = p_user) then raise exception 'NOT_ON_SITE'; end if;
  if p_allowed is null then
    delete from public.user_permissions where site_id = p_site and user_id = p_user and perm = p_perm;
  else
    insert into public.user_permissions (site_id, user_id, perm, allowed) values (p_site, p_user, p_perm, p_allowed)
    on conflict (site_id, user_id, perm) do update set allowed = excluded.allowed;
  end if;
end $$;

create or replace function public.admin_save_location(p_site uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  if v_id is null then
    insert into public.locations (site_id, code, name, sort_order, active)
    values (p_site, upper(trim(p ->> 'code')), trim(p ->> 'name'), coalesce((p ->> 'sort_order')::integer, 0), coalesce((p ->> 'active')::boolean, true))
    returning id into v_id;
  else
    update public.locations set code = upper(trim(p ->> 'code')), name = trim(p ->> 'name'),
      sort_order = coalesce((p ->> 'sort_order')::integer, sort_order), active = coalesce((p ->> 'active')::boolean, active)
    where id = v_id and site_id = p_site;
    if not found then raise exception 'NOT_FOUND'; end if;
  end if;
  -- floors / zones, in the order given (reports keep their own floor text, so removing one is safe)
  if p ? 'floors' then
    delete from public.location_floors f where f.location_id = v_id
      and lower(f.name) not in (select lower(trim(x)) from jsonb_array_elements_text(p -> 'floors') x);
    insert into public.location_floors (location_id, name, sort_order)
    select v_id, left(trim(x.v), 40), x.n from jsonb_array_elements_text(p -> 'floors') with ordinality x(v, n) where trim(x.v) <> ''
    on conflict (location_id, lower(name)) do update set sort_order = excluded.sort_order;
  end if;
  return v_id;
end $$;

create or replace function public.admin_save_agency(p_site uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  if v_id is null then
    insert into public.agencies (site_id, name) values (p_site, trim(p ->> 'name')) returning id into v_id;
  else
    update public.agencies set name = coalesce(trim(p ->> 'name'), name), active = coalesce((p ->> 'active')::boolean, active)
    where id = v_id and site_id = p_site;
  end if;
  return v_id;
end $$;

-- Trades, activities and idle reasons. A site admin adds items for their site;
-- only the main admin changes the shared ones.
create or replace function public.admin_save_list_item(p_site uuid, p_kind text, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid; v_shared boolean; v_key text;
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  if p_kind not in ('trades', 'activities', 'idle_reasons', 'equipment_types') then raise exception 'BAD_KIND'; end if;
  v_key := coalesce(nullif(p ->> 'key', ''), regexp_replace(lower(trim(p -> 'labels' ->> 'en')), '[^a-z0-9]+', '_', 'g'));
  if v_id is not null then
    execute format('select site_id is null from public.%I where id = $1 and (site_id is null or site_id = $2)', p_kind) into v_shared using v_id, p_site;
    if v_shared is null then raise exception 'NOT_FOUND'; end if;
    if v_shared and not private.is_main_admin() then raise exception 'MAIN_ADMIN_ONLY'; end if;
    execute format('update public.%I set labels = coalesce($2, labels), active = coalesce($3, active), sort_order = coalesce($4, sort_order) where id = $1', p_kind)
      using v_id, p -> 'labels', (p ->> 'active')::boolean, (p ->> 'sort_order')::integer;
    if p_kind = 'idle_reasons' and p ? 'party' then
      update public.idle_reasons set party = case when p ->> 'party' in ('client', 'us', 'sub', 'neutral') then p ->> 'party' end where id = v_id;
    end if;
    if p_kind = 'activities' then
      update public.activities set unit = coalesce(nullif(p ->> 'unit', ''), unit), main_trade_key = coalesce(p ->> 'main_trade_key', main_trade_key),
        reference_rate = coalesce((p ->> 'reference_rate')::numeric, reference_rate) where id = v_id;
    end if;
  else
    if coalesce(v_key, '') = '' then raise exception 'NAME_NEEDED'; end if;
    if p_kind = 'activities' then
      insert into public.activities (site_id, key, labels, unit, main_trade_key, reference_rate, sort_order)
      values (p_site, v_key, p -> 'labels', coalesce(nullif(p ->> 'unit', ''), 'no'), p ->> 'main_trade_key', (p ->> 'reference_rate')::numeric, 500)
      returning id into v_id;
    else
      execute format('insert into public.%I (site_id, key, labels, sort_order) values ($1, $2, $3, 500) returning id', p_kind)
        into v_id using p_site, v_key, p -> 'labels';
      if p_kind = 'idle_reasons' and p ->> 'party' in ('client', 'us', 'sub', 'neutral') then
        update public.idle_reasons set party = p ->> 'party' where id = v_id; end if;
    end if;
  end if;
  return v_id;
end $$;

-- Main admin only: a new site, with the starting ticks.
-- p_copy_from: an existing site whose setup the new site starts with. p_copy says what to copy:
--   {"settings":true, "locations":true, "lists":true, "norms":true, "ticks":true, "people":true}
-- Reports, plans and notifications are never copied.
drop function if exists public.admin_create_site(text, text);
create or replace function public.admin_create_site(p_code text, p_name text, p_copy_from uuid default null, p_copy jsonb default '{}')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_src public.sites; c jsonb := coalesce(p_copy, '{}'); k text;
begin
  if not private.is_main_admin() then raise exception 'MAIN_ADMIN_ONLY'; end if;
  if upper(trim(coalesce(p_code, ''))) !~ '^[A-Z0-9-]{1,12}$' then raise exception 'BAD_CODE' using hint = 'Use 1 to 12 letters or numbers for the site code.'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'NAME_NEEDED'; end if;
  perform private.free_site_code(p_code);
  if exists (select 1 from public.sites where code = upper(trim(p_code))) then raise exception 'CODE_TAKEN' using hint = 'Another site already has this code.'; end if;
  -- build 3.9: a new site starts with the plant team logging machines (the admin can switch it off in Site settings)
  insert into public.sites (code, name, plant_team) values (upper(trim(p_code)), trim(p_name), true) returning id into v_id;
  perform private.seed_site_permissions(v_id);
  insert into public.site_members (site_id, user_id, is_admin) values (v_id, (select auth.uid()), true) on conflict do nothing;
  if p_copy_from is null then return v_id; end if;
  select * into v_src from public.sites where id = p_copy_from;
  if v_src.id is null then raise exception 'NOT_FOUND'; end if;

  if coalesce((c ->> 'settings')::boolean, false) then
    update public.sites n set logo = v_src.logo, client = v_src.client, main_contractor = v_src.main_contractor, consultant = v_src.consultant,
      default_language = v_src.default_language, default_hours = v_src.default_hours, cutoff_time = v_src.cutoff_time,
      photos_required = v_src.photos_required, idle_remark_pct = v_src.idle_remark_pct, latitude = v_src.latitude, longitude = v_src.longitude,
      midday_break = v_src.midday_break, plant_team = v_src.plant_team, qs_screen = v_src.qs_screen, report_all_labour = v_src.report_all_labour, over_plan_pct = v_src.over_plan_pct, plant_due_time = v_src.plant_due_time, settings_updated_at = now(), settings_updated_by = (select full_name from public.profiles where id = (select auth.uid()))
    where n.id = v_id;
  end if;
  if coalesce((c ->> 'locations')::boolean, false) then
    insert into public.locations (site_id, code, name, sort_order, active)
    select v_id, code, name, sort_order, active from public.locations where site_id = p_copy_from;
    insert into public.location_floors (location_id, name, sort_order)
    select nl.id, f.name, f.sort_order from public.location_floors f join public.locations ol on ol.id = f.location_id
    join public.locations nl on nl.site_id = v_id and nl.code = ol.code where ol.site_id = p_copy_from on conflict do nothing;
  end if;
  if coalesce((c ->> 'lists')::boolean, false) then
    insert into public.agencies (site_id, name, active) select v_id, name, active from public.agencies where site_id = p_copy_from;
    foreach k in array array['trades', 'idle_reasons', 'equipment_types'] loop
      execute format('insert into public.%I (site_id, key, labels, sort_order, active) select $1, key, labels, sort_order, active from public.%I where site_id = $2', k, k)
      using v_id, p_copy_from;
    end loop;
    insert into public.activities (site_id, key, labels, unit, main_trade_key, reference_rate, sort_order, active)
    select v_id, key, labels, unit, main_trade_key, reference_rate, sort_order, active from public.activities where site_id = p_copy_from;
  end if;
  if coalesce((c ->> 'norms')::boolean, false) then
    -- shared activities keep their id; the site's own activities are matched by key (copied with the lists)
    insert into public.activity_norms (site_id, activity_id, rate, effective_from, note, set_by, set_by_name, crew, hours, quantity)
    select v_id, coalesce(na.id, n.activity_id), n.rate, n.effective_from, n.note, n.set_by, n.set_by_name, n.crew, n.hours, n.quantity
    from public.activity_norms n join public.activities oa on oa.id = n.activity_id
    left join public.activities na on oa.site_id is not null and na.site_id = v_id and na.key = oa.key
    where n.site_id = p_copy_from and (oa.site_id is null or na.id is not null)
    on conflict do nothing;
  end if;
  if coalesce((c ->> 'ticks')::boolean, false) then
    update public.role_permissions n set allowed = o.allowed from public.role_permissions o
    where n.site_id = v_id and o.site_id = p_copy_from and o.role = n.role and o.perm = n.perm;
  end if;
  if coalesce((c ->> 'people')::boolean, false) then
    insert into public.site_members (site_id, user_id, is_admin) select v_id, user_id, is_admin from public.site_members where site_id = p_copy_from
    on conflict do nothing;
    insert into public.user_permissions (site_id, user_id, perm, allowed) select v_id, user_id, perm, allowed from public.user_permissions where site_id = p_copy_from
    on conflict do nothing;
    insert into public.user_locations (user_id, location_id)
    select ul.user_id, nl.id from public.user_locations ul join public.locations ol on ol.id = ul.location_id
    join public.locations nl on nl.site_id = v_id and nl.code = ol.code where ol.site_id = p_copy_from on conflict do nothing;
  end if;
  return v_id;
end $$;

create or replace function public.admin_rename_site(p_site uuid, p_name text, p_active boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_main_admin() then raise exception 'MAIN_ADMIN_ONLY'; end if;
  update public.sites set name = trim(p_name), active = p_active where id = p_site;
end $$;

-- Used only by the admin-users Edge Function (signed in as the caller): may I manage this person?
create or replace function public.can_manage_user(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_main_admin() or exists (
    select 1 from public.site_members m where m.user_id = p_user and private.is_site_admin(m.site_id))
$$;

-- ------------------------------------------------------------- attachments
-- Photos and files on a report. The file goes to storage first (its own rules check the path),
-- then this records it. Up to 10 per report, 15 MB each.
create or replace function private.attachment_ext_ok(p_path text)
returns boolean language sql immutable set search_path = '' as $$
  select p_path ~ '\.(jpg|jpeg|png|webp|heic|pdf|doc|docx|xls|xlsx|csv|txt|ppt|pptx)$'
$$;

drop function if exists public.add_attachment(uuid, text, text, text, integer);
-- the sender, or whoever completed the report (build 4.8), while it waits to be checked
create or replace function private.may_attach(p_report uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.reports r where r.id = p_report and (
    (r.author_id = (select auth.uid()) and r.status in ('submitted', 'returned'))
    or (r.status = 'submitted' and private.can_see_report(r.id)
        and exists (select 1 from public.report_events e where e.report_id = r.id and e.action = 'complete' and e.actor_id = (select auth.uid())))))
$$;
grant execute on function private.may_attach(uuid) to authenticated;
create or replace function public.add_attachment(p_report uuid, p_path text, p_name text default '', p_mime text default '', p_size integer default null,
                                                 p_tag text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare v_r public.reports;
begin
  select * into v_r from public.reports where id = p_report;
  if v_r.id is null or not private.may_attach(v_r.id) then raise exception 'NOT_ALLOWED_PHOTO'; end if;
  if p_path !~ ('^' || v_r.site_id || '/' || v_r.id || '/[0-9a-f-]{36}\.[a-z]{3,4}$') or not private.attachment_ext_ok(p_path) then raise exception 'BAD_PATH'; end if;
  if (select count(*) from public.report_photos where report_id = p_report) >= 10 then raise exception 'TOO_MANY_PHOTOS'; end if;
  if p_size is not null and p_size > 15 * 1024 * 1024 then raise exception 'FILE_TOO_BIG'; end if;
  insert into public.report_photos (report_id, storage_path, added_by, file_name, mime, size_bytes, tag)
  values (p_report, p_path, (select auth.uid()), left(coalesce(nullif(trim(p_name), ''), 'photo.jpg'), 120),
          left(coalesce(nullif(p_mime, ''), 'image/jpeg'), 100), p_size,
          case when coalesce(p_tag, '') ~ '^[wie]:[0-9a-f-]{36}$' then p_tag else '' end)
  on conflict do nothing;
end $$;

-- Build 1 phones still call this for photos.
create or replace function public.add_photo(p_report uuid, p_path text)
returns void language sql security definer set search_path = '' as $$
  select public.add_attachment(p_report, p_path, 'photo.jpg', 'image/jpeg', null)
$$;

-- ------------------------------------------------ sign-in accounts (no Edge Function needed)
-- Admins add people, reset passwords and switch people off from inside the app. These functions
-- write Supabase's own sign-in tables directly, so there is no Edge Function and no secret key anywhere.
create or replace function private.login_to_email(p_login text)
returns text language plpgsql immutable set search_path = '' as $$
declare v text := lower(trim(coalesce(p_login, '')));
begin
  if v like '%@%' then
    if v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'BAD_LOGIN_ID'; end if;
    return v;
  end if;
  if v !~ '^[a-z0-9._-]{2,40}$' then raise exception 'BAD_LOGIN_ID'; end if;
  return v || '@wf.local';
end $$;

create or replace function private.check_password(p_password text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_password is null or length(p_password) < 8 or length(p_password) > 72 then raise exception 'PASSWORD_8_CHARACTERS'; end if;
end $$;

-- Makes a confirmed email/password sign-in account, the same rows Supabase's own "Add user" makes.
create or replace function private.make_login(p_email text, p_password text, p_full_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := gen_random_uuid();
begin
  perform private.check_password(p_password);
  if exists (select 1 from auth.users where lower(email) = lower(p_email)) then raise exception 'LOGIN_TAKEN'; end if;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', lower(p_email),
    extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now(),
    '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', p_full_name), now(), now(),
    '', '', '', '', '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id, v_id::text, 'email',
    jsonb_build_object('sub', v_id::text, 'email', lower(p_email), 'email_verified', true, 'phone_verified', false),
    now(), now(), now());
  return v_id;
end $$;
revoke execute on function private.login_to_email(text), private.check_password(text), private.make_login(text, text, text) from public, anon, authenticated;

create or replace function public.admin_create_person(p_site uuid, p_login text, p_password text, p_full_name text,
  p_role text, p_is_admin boolean default false, p_locations uuid[] default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_email text; v_login text; v_id uuid; v_name text := trim(coalesce(p_full_name, ''));
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  if length(v_name) < 2 or length(v_name) > 80 then raise exception 'NAME_NEEDED'; end if;
  if p_role not in ('chargehand', 'super_foreman', 'engineer', 'manager', 'project_manager', 'executive', 'quantity_surveyor', 'plant_manager', 'plant_supervisor') then raise exception 'BAD_ROLE'; end if;
  v_email := private.login_to_email(p_login);
  v_login := case when v_email like '%@wf.local' then left(v_email, length(v_email) - 9) else v_email end;
  v_id := private.make_login(v_email, p_password, v_name);
  insert into public.profiles (id, full_name, login_id, role, language)
  values (v_id, v_name, v_login, p_role, (select default_language from public.sites where id = p_site));
  insert into public.site_members (site_id, user_id, is_admin) values (p_site, v_id, coalesce(p_is_admin, false));
  insert into public.user_locations (user_id, location_id)
    select v_id, l.id from public.locations l where l.site_id = p_site and l.id = any(coalesce(p_locations, '{}'));
  return jsonb_build_object('id', v_id, 'login', v_login);
end $$;

create or replace function public.admin_reset_password(p_user uuid, p_password text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_manage_user(p_user) then raise exception 'ADMINS_ONLY'; end if;
  perform private.check_password(p_password);
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = now()
  where id = p_user;
end $$;

create or replace function public.admin_set_active(p_user uuid, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_manage_user(p_user) then raise exception 'ADMINS_ONLY'; end if;
  if p_user = (select auth.uid()) then raise exception 'CANNOT_SWITCH_OFF_SELF'; end if;
  update auth.users set banned_until = case when p_active then null else 'infinity'::timestamptz end, updated_at = now()
  where id = p_user;
  if not p_active then delete from auth.sessions where user_id = p_user; end if;   -- signs them out on every phone
  update public.profiles set active = coalesce(p_active, false) where id = p_user;
end $$;

-- ------------------------------------------------------ notifications
-- A tick for any person (not only the signed-in one): their own override first, then their role's.
create or replace function private.user_can(p_user uuid, p_site uuid, p_perm text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select allowed from public.user_permissions where site_id = p_site and user_id = p_user and perm = p_perm),
    (select rp.allowed from public.role_permissions rp join public.profiles p on p.role = rp.role
      where rp.site_id = p_site and p.id = p_user and rp.perm = p_perm),
    false)
$$;

-- Tell the right people about a step on a report.
--   submitted / resubmitted -> those who may verify it; verified -> those who may approve it;
--   returned / approved / reopened -> the person who wrote it.
create or replace function private.notify_report(p_report uuid, p_kind text, p_comment text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare v_r public.reports; v_loc text; v_actor uuid := (select auth.uid()); v_actor_name text;
begin
  select * into v_r from public.reports where id = p_report;
  select name into v_loc from public.locations where id = v_r.location_id;
  select full_name into v_actor_name from public.profiles where id = v_actor;
  insert into public.notifications (user_id, site_id, report_id, kind, report_code, location, actor_name, comment)
  select u, v_r.site_id, v_r.id, p_kind, v_r.report_code, v_loc, v_actor_name, left(coalesce(p_comment, ''), 300)
  from (
    select m.user_id u from public.site_members m join public.profiles pr on pr.id = m.user_id and pr.active
    where p_kind in ('submitted', 'resubmitted', 'verified') and m.site_id = v_r.site_id
      and private.user_can(m.user_id, v_r.site_id, case when p_kind = 'verified' then 'approve' else 'verify' end)
      and (m.is_admin or pr.is_main_admin or private.user_can(m.user_id, v_r.site_id, 'all_locations')
           or exists (select 1 from public.user_locations ul where ul.user_id = m.user_id and ul.location_id = v_r.location_id))
    union
    select v_r.author_id where p_kind in ('returned', 'approved', 'reopened')
  ) x
  where u is distinct from v_actor;
  -- keep the bell light: drop read notifications older than 60 days for these people
  delete from public.notifications where read_at < now() - interval '60 days' and site_id = v_r.site_id;
end $$;
revoke execute on function private.notify_report(uuid, text, text), private.user_can(uuid, uuid, text) from public, anon, authenticated;

-- The bell: stored notifications, plus alerts worked out now (nothing runs in the background):
--   waiting  - reports waiting for me to verify or approve
--   missing  - my locations with no report today, once the site's cut-off time (or 6 pm) has passed
--   low_eff  - reports from today and yesterday in my locations under the company's "good" efficiency (for checkers and managers)
drop function if exists public.my_notifications(integer);
create or replace function public.my_notifications(p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me uuid := (select auth.uid()); v_now timestamp := now() at time zone 'Asia/Dubai'; v_alerts jsonb := '[]'; s record;
  v_n integer; v_names jsonb; v_ids uuid[]; v_rem time; v_days smallint[];
begin
  select p.remind_at, p.remind_days into v_rem, v_days from public.profiles p where p.id = v_me;
  for s in select x.id, x.name, coalesce(x.cutoff_time, '18:00'::time) cut from public.sites x
           where x.active and private.is_member(x.id) order by x.name loop
    if private.can(s.id, 'verify') or private.can(s.id, 'approve') then
      select count(*) into v_n from public.reports r
      where r.site_id = s.id and r.status in ('submitted', 'verified') and private.waiting_on_me(r.id);
      if v_n > 0 then v_alerts := v_alerts || jsonb_build_object('kind', 'waiting', 'site_id', s.id, 'site_name', s.name, 'n', v_n); end if;
    end if;
    if v_now::time >= s.cut and (private.can(s.id, 'submit') or private.can(s.id, 'verify') or private.is_site_admin(s.id)) then
      select count(*), coalesce(jsonb_agg(l.name order by l.sort_order, l.code), '[]') into v_n, v_names
      from public.locations l
      where l.site_id = s.id and l.active and l.id in (select private.my_locations(s.id)) and private.report_expected(l.id, v_now::date)
        and not exists (select 1 from public.reports r where r.location_id = l.id and r.report_date = v_now::date);
      if v_n > 0 then v_alerts := v_alerts || jsonb_build_object('kind', 'missing', 'site_id', s.id, 'site_name', s.name, 'n', v_n,
                                    'names', v_names, 'date', v_now::date); end if;
    end if;
    if v_rem is not null and v_now::time >= v_rem and extract(isodow from v_now)::smallint = any (v_days) and private.can(s.id, 'submit')
       -- build 3.5: no reminder when every one of my places (or the whole site) is stopped today
       and (exists (select 1 from private.my_locations(s.id) ml where not private.stopped(s.id, ml, v_now::date))
            or (not exists (select 1 from private.my_locations(s.id)) and not private.stopped(s.id, null, v_now::date)))
       and not exists (select 1 from public.reports r where r.site_id = s.id and r.author_id = v_me and r.report_date = v_now::date) then
      v_alerts := v_alerts || jsonb_build_object('kind', 'reminder', 'site_id', s.id, 'site_name', s.name, 'n', 1, 'at', to_char(v_rem, 'HH24:MI'));
    end if;
    if private.can(s.id, 'verify') or private.can(s.id, 'approve') or private.can(s.id, 'exec_dashboard') then
      select coalesce(array_agg(r.id), '{}') into v_ids from public.reports r
      where r.site_id = s.id and r.report_date >= v_now::date - 1 and r.status <> 'returned'
        and r.location_id in (select private.my_locations(s.id)) and private.can_see_report(r.id);
      select count(*) into v_n from (select wl.report_id from private.work_lines(v_ids) wl group by 1
                                     having sum(wl.spent) > 0 and private.eff_is_low(sum(wl.earned) / sum(wl.spent))) z;
      if v_n > 0 then v_alerts := v_alerts || jsonb_build_object('kind', 'low_eff', 'site_id', s.id, 'site_name', s.name, 'n', v_n,
                                    'from', v_now::date - 1, 'to', v_now::date); end if;
    end if;
  end loop;
  return jsonb_build_object(
    'unread', (select count(*) from public.notifications where user_id = v_me and read_at is null),
    'alerts', v_alerts,
    'items', (select coalesce(jsonb_agg(to_jsonb(n) - 'user_id' order by n.created_at desc), '[]') from (
        select n.*, x.name site_name from public.notifications n join public.sites x on x.id = n.site_id
        where n.user_id = v_me order by n.created_at desc limit least(greatest(p_limit, 1), 100)) n));
end $$;

-- Mark some (or, with null, all) of my notifications read.
-- Opening the bell marks everything read; only the newest 5 are kept, newer ones replace older ones.
drop function if exists public.read_notifications(uuid[]);
create or replace function public.read_notifications(p_ids uuid[] default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.notifications set read_at = now()
  where user_id = (select auth.uid()) and read_at is null and (p_ids is null or id = any (p_ids));
  delete from public.notifications where user_id = (select auth.uid()) and id not in (
    select id from public.notifications where user_id = (select auth.uid()) order by created_at desc limit 5);
end $$;

-- ---------------------------------------------------- build 2: settings
create or replace function private.site_settings(s public.sites)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('code', s.code, 'name', s.name, 'logo', s.logo, 'project_name', s.project_name, 'project_code', s.project_code,
    'client', s.client, 'main_contractor', s.main_contractor, 'consultant', s.consultant,
    'report_prefix', coalesce(nullif(s.report_prefix, ''), s.code), 'default_language', s.default_language,
    'default_hours', s.default_hours, 'cutoff_time', to_char(s.cutoff_time, 'HH24:MI'), 'photos_required', s.photos_required,
    'idle_remark_pct', s.idle_remark_pct, 'latitude', s.latitude, 'longitude', s.longitude, 'midday_break', s.midday_break,
    'area_due_time', to_char(s.area_due_time, 'HH24:MI'), 'manager_due_time', to_char(s.manager_due_time, 'HH24:MI'),
    'days_off', to_jsonb(s.days_off), 'ot_factor', s.ot_factor, 'offday_factor', s.offday_factor, 'plant_team', s.plant_team, 'qs_screen', s.qs_screen, 'report_all_labour', s.report_all_labour, 'over_plan_pct', s.over_plan_pct, 'eff_limits', (select to_jsonb(a.eff_limits) from public.app_settings a where a.id = 1), 'reports_by_level', s.reports_by_level, 'units', to_jsonb(s.units), 'plant_due_time', to_char(s.plant_due_time, 'HH24:MI'),
    'updated_at', s.settings_updated_at, 'updated_by', s.settings_updated_by)
$$;

-- Company name and logo, for the sign-in screen (works before sign-in).
create or replace function public.public_branding()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', company_name, 'logo', logo, 'eff_limits', eff_limits, 'updated_at', updated_at) from public.app_settings where id = 1
$$;

create or replace function private.clean_logo(p text)
returns text language plpgsql immutable set search_path = '' as $$
begin
  if p is null or p = '' then return null; end if;
  if p !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' then raise exception 'BAD_LOGO'; end if;
  if length(p) > 400000 then raise exception 'LOGO_TOO_BIG'; end if;
  return p;
end $$;

-- Main admin: company name, logo and efficiency limits; only the keys sent are changed.
-- p: {name, logo (data URL, or "" for none: the name is shown instead), eff_limits: [very good, good, low]}
create or replace function public.admin_save_company(p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_l integer[];
begin
  if not private.is_main_admin() then raise exception 'MAIN_ADMIN_ONLY'; end if;
  if (p ? 'name' or not p ? 'eff_limits') and length(trim(coalesce(p ->> 'name', ''))) < 2 then raise exception 'NAME_NEEDED'; end if;
  if p ? 'eff_limits' then
    if jsonb_typeof(p -> 'eff_limits') <> 'array' or (select count(*) <> 3 or bool_or(x !~ '^[0-9]{1,3}$' or x is null) from jsonb_array_elements_text(p -> 'eff_limits') x) then raise exception 'BAD_LIMITS'; end if;
    select array_agg(x::integer order by n) into v_l from jsonb_array_elements_text(p -> 'eff_limits') with ordinality z(x, n);
    if not (v_l[1] <= 200 and v_l[1] > v_l[2] and v_l[2] > v_l[3] and v_l[3] >= 1) then raise exception 'BAD_LIMITS'; end if;
  end if;
  update public.app_settings set company_name = case when p ? 'name' then left(trim(p ->> 'name'), 80) else company_name end,
    eff_limits = coalesce(v_l, eff_limits),
    logo = case when p ? 'logo' then private.clean_logo(p ->> 'logo') else logo end,
    updated_at = now(), updated_by_name = (select full_name from public.profiles where id = (select auth.uid()))
  where id = 1;
end $$;

-- Site admin: the site's settings. Only the keys sent are changed.
create or replace function public.admin_save_site_settings(p_site uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_s public.sites; v_cut text := nullif(trim(coalesce(p ->> 'cutoff_time', '')), '');
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  select * into v_s from public.sites where id = p_site;
  if p ? 'name' and length(trim(p ->> 'name')) < 2 then raise exception 'NAME_NEEDED'; end if;
  if p ? 'report_prefix' and upper(trim(p ->> 'report_prefix')) !~ '^[A-Z0-9-]{0,12}$' then raise exception 'BAD_PREFIX'; end if;
  if p ? 'cutoff_time' and v_cut is not null and v_cut !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'BAD_TIME'; end if;
  if (p ? 'latitude' and nullif(p ->> 'latitude', '')::numeric not between -90 and 90)
     or (p ? 'longitude' and nullif(p ->> 'longitude', '')::numeric not between -180 and 180) then raise exception 'BAD_PLACE'; end if;
  update public.sites set
    name = case when p ? 'name' then left(trim(p ->> 'name'), 80) else name end,
    logo = case when p ? 'logo' then private.clean_logo(p ->> 'logo') else logo end,
    project_name = case when p ? 'project_name' then left(trim(p ->> 'project_name'), 120) else project_name end,
    project_code = case when p ? 'project_code' then left(trim(p ->> 'project_code'), 30) else project_code end,
    client = case when p ? 'client' then left(trim(p ->> 'client'), 120) else client end,
    main_contractor = case when p ? 'main_contractor' then left(trim(p ->> 'main_contractor'), 120) else main_contractor end,
    consultant = case when p ? 'consultant' then left(trim(p ->> 'consultant'), 120) else consultant end,
    report_prefix = case when p ? 'report_prefix' then upper(trim(p ->> 'report_prefix')) else report_prefix end,
    default_language = case when p ->> 'default_language' in ('en','hi','ur','ar') then p ->> 'default_language' else default_language end,
    default_hours = case when p ? 'default_hours' then (p ->> 'default_hours')::numeric else default_hours end,
    cutoff_time = case when p ? 'cutoff_time' then v_cut::time else cutoff_time end,
    photos_required = case when p ? 'photos_required' then (p ->> 'photos_required')::boolean else photos_required end,
    idle_remark_pct = case when p ? 'idle_remark_pct' then nullif(p ->> 'idle_remark_pct', '')::integer else idle_remark_pct end,
    latitude = case when p ? 'latitude' then nullif(p ->> 'latitude', '')::numeric else latitude end,
    longitude = case when p ? 'longitude' then nullif(p ->> 'longitude', '')::numeric else longitude end,
    midday_break = case when p ? 'midday_break' then (p ->> 'midday_break')::boolean else midday_break end,
    area_due_time = case when p ? 'area_due_time' then nullif(trim(p ->> 'area_due_time'), '')::time else area_due_time end,
    manager_due_time = case when p ? 'manager_due_time' then nullif(trim(p ->> 'manager_due_time'), '')::time else manager_due_time end,
    days_off = case when p ? 'days_off' then coalesce((select array_agg(distinct x::smallint order by x::smallint) from jsonb_array_elements_text(p -> 'days_off') x), '{}') else days_off end,
    ot_factor = case when p ? 'ot_factor' then (p ->> 'ot_factor')::numeric else ot_factor end,
    offday_factor = case when p ? 'offday_factor' then (p ->> 'offday_factor')::numeric else offday_factor end,
    plant_team = case when p ? 'plant_team' then coalesce((p ->> 'plant_team')::boolean, false) else plant_team end,
    qs_screen = case when p ? 'qs_screen' then coalesce((p ->> 'qs_screen')::boolean, false) else qs_screen end,
    over_plan_pct = case when p ? 'over_plan_pct' then nullif(trim(p ->> 'over_plan_pct'), '')::numeric else over_plan_pct end,
    report_all_labour = case when p ? 'report_all_labour' then coalesce((p ->> 'report_all_labour')::boolean, false) else report_all_labour end,
    reports_by_level = case when p ? 'reports_by_level' then coalesce((p ->> 'reports_by_level')::boolean, true) else reports_by_level end,
    units = case when jsonb_typeof(p -> 'units') = 'array' and jsonb_array_length(p -> 'units') between 1 and 40
                 then (select array_agg(distinct left(trim(u), 12)) from jsonb_array_elements_text(p -> 'units') u where trim(u) <> '') else units end,
    plant_due_time = case when p ? 'plant_due_time' then nullif(trim(p ->> 'plant_due_time'), '')::time else plant_due_time end,
    settings_updated_at = now(), settings_updated_by = (select full_name from public.profiles where id = (select auth.uid()))
  where id = p_site;
  return (select private.site_settings(s) from public.sites s where s.id = p_site);
exception when check_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then
  raise exception 'BAD_SETTING' using hint = 'One of the values is not allowed. Check hours (1 to 16) and the idle % (1 to 100).';
end $$;

-- build 3.4: a report is expected from a place only on a working day (not a site day off) and only when it has a
-- crew: a crew lead (may send reports, does not check them) is assigned there, or a report came from it in the 14 days before.
-- build 3.5: is a place (or, with p_loc null, the whole site) stopped on a day?
create or replace function private.stopped(p_site uuid, p_loc uuid, p_date date)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.site_stops s where s.site_id = p_site and p_date between s.from_date and s.to_date
    and (s.location_ids is null or (p_loc is not null and p_loc = any (s.location_ids))))
$$;

-- build 4.1: was a report's day a site day off, or a public holiday (a 'holiday' stop) for its place?
create or replace function private.offday(p_report uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce((select extract(isodow from r.report_date)::smallint = any (s.days_off)
      or exists (select 1 from public.site_stops x where x.site_id = r.site_id and x.reason = 'holiday'
                 and r.report_date between x.from_date and x.to_date
                 and (x.location_ids is null or r.location_id = any (x.location_ids)))
    from public.reports r join public.sites s on s.id = r.site_id where r.id = p_report), false);
end $$;

-- build 4.1: paid hours of one worker of a trade on a report, with the premiums: normal + overtime x the overtime
-- factor on a working day; every hour x the off-day factor on a day off or a holiday.
create or replace function private.pay_h(p_report uuid, p_trade uuid)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare v_n numeric; v_o numeric; v_ot numeric; v_off numeric;
begin
  select r.normal_hours + private.late_n(r.id, p_trade), r.ot_hours + private.late_ot(r.id, p_trade), coalesce(a.ot_factor, s.ot_factor), coalesce(a.offday_factor, s.offday_factor)
    into v_n, v_o, v_ot, v_off
    from public.reports r join public.sites s on s.id = r.site_id left join public.agencies a on a.id = r.agency_id where r.id = p_report;
  if v_n is null then return 0; end if;
  if private.offday(p_report) then return (v_n + v_o) * v_off; end if;
  return v_n + v_o * v_ot;
end $$;

-- build 3.5: a working day for a place: not a site day off and not stopped.
create or replace function private.work_day(p_site uuid, p_loc uuid, p_date date)
returns boolean language sql stable security definer set search_path = '' as $$
  select not (extract(isodow from p_date)::smallint = any (coalesce((select days_off from public.sites where id = p_site), '{}'::smallint[])))
     and not private.stopped(p_site, p_loc, p_date)
$$;

-- The n-th working day after a date (for finish forecasts). Gives up after five years.
create or replace function private.work_day_after(p_site uuid, p_loc uuid, p_from date, p_n integer)
returns date language plpgsql stable security definer set search_path = '' as $$
declare d date := p_from; k integer := 0;
begin
  if p_n <= 0 then return p_from; end if;
  while k < p_n loop
    d := d + 1;
    if d > p_from + 1830 then return null; end if;
    if private.work_day(p_site, p_loc, d) then k := k + 1; end if;
  end loop;
  return d;
end $$;

-- Stopped days touching a range, for the places given (null = every place).
create or replace function private.stops_in(p_site uuid, p_locs uuid[], p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'from', s.from_date, 'to', s.to_date, 'reason', s.reason, 'note', s.note,
      'whole_site', s.location_ids is null, 'location_ids', to_jsonb(coalesce(s.location_ids, '{}')),
      'locations', (select coalesce(jsonb_agg(l.name order by l.sort_order, l.code), '[]') from public.locations l where l.id = any (s.location_ids)),
      'by', s.created_name, 'at', s.created_at) order by s.from_date, s.created_at), '[]')
  from public.site_stops s
  where s.site_id = p_site and s.from_date <= p_to and s.to_date >= p_from
    and (s.location_ids is null or p_locs is null or s.location_ids && p_locs)
$$;

create or replace function private.report_expected(p_loc uuid, p_date date)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.locations l join public.sites s on s.id = l.site_id
    where l.id = p_loc and l.active and not (extract(isodow from p_date)::smallint = any (s.days_off))
      and not private.stopped(l.site_id, l.id, p_date)
      and (exists (select 1 from public.user_locations ul join public.site_members m on m.user_id = ul.user_id and m.site_id = l.site_id
                   join public.profiles pr on pr.id = ul.user_id and pr.active
                   where ul.location_id = l.id and private.user_can(ul.user_id, l.site_id, 'submit')
                     and not private.user_can(ul.user_id, l.site_id, 'verify') and not private.user_can(ul.user_id, l.site_id, 'approve'))
        or exists (select 1 from public.reports r where r.location_id = l.id and r.report_date between p_date - 14 and p_date - 1)))
$$;

-- Locations (mine, or all with the executive tick) with no report on a day.
create or replace function public.missing_reports(p_site uuid, p_date date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'code', l.code) order by l.sort_order, l.code), '[]')
  from public.locations l
  where l.site_id = p_site and l.active and private.is_member(p_site)
    and (l.id in (select private.my_locations(p_site)) or private.can(p_site, 'exec_dashboard'))
    and private.report_expected(l.id, p_date)
    and not exists (select 1 from public.reports r where r.location_id = l.id and r.report_date = p_date)
$$;

-- build 3.5: stopped days I may see in a range, and whether I may add one.
create or replace function public.stops(p_site uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_all boolean; v_locs uuid[];
begin
  if not private.is_member(p_site) then raise exception 'NOT_ON_SITE'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'BAD_RANGE'; end if;
  v_all := private.is_site_admin(p_site) or private.can(p_site, 'all_locations') or private.can(p_site, 'exec_dashboard');
  select coalesce(array_agg(l), '{}') into v_locs from private.my_locations(p_site) l;
  return jsonb_build_object(
    'can_add', private.can(p_site, 'stop_days') or private.is_site_admin(p_site),
    'whole_site', private.is_site_admin(p_site) or private.can(p_site, 'all_locations'),
    'list', (select coalesce(jsonb_agg(x || jsonb_build_object('can_delete',
                (private.can(p_site, 'stop_days') or private.is_site_admin(p_site))
                and case when (x ->> 'whole_site')::boolean then private.is_site_admin(p_site) or private.can(p_site, 'all_locations')
                         else private.is_site_admin(p_site) or private.can(p_site, 'all_locations')
                              or not exists (select 1 from jsonb_array_elements_text(x -> 'location_ids') e where e::uuid <> all (v_locs)) end)), '[]')
             from jsonb_array_elements(private.stops_in(p_site, case when v_all then null else v_locs end, p_from, p_to)) x));
end $$;

-- p: {from, to, location_ids [] (empty = the whole site), reason, note}
create or replace function public.save_stop(p_site uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_from date := nullif(p ->> 'from', '')::date; v_to date := coalesce(nullif(p ->> 'to', '')::date, nullif(p ->> 'from', '')::date);
  v_locs uuid[]; v_today date := (now() at time zone 'Asia/Dubai')::date; v_id uuid; l uuid;
begin
  if not (private.can(p_site, 'stop_days') or private.is_site_admin(p_site)) then raise exception 'NOT_ALLOWED'; end if;
  if v_from is null or v_to < v_from or v_to - v_from > 60 then raise exception 'BAD_RANGE' using hint = 'Pick a start and an end date, at most 60 days apart.'; end if;
  if v_from < v_today - 60 or v_from > v_today + 400 then raise exception 'BAD_RANGE' using hint = 'Pick dates from the last 60 days or ahead.'; end if;
  if coalesce(p ->> 'reason', '') not in ('holiday', 'weather', 'incident', 'authority', 'other') then raise exception 'BAD_REASON'; end if;
  if coalesce(p ->> 'reason', '') = 'other' and trim(coalesce(p ->> 'note', '')) = '' then raise exception 'NOTE_NEEDED' using hint = 'Say why work stopped.'; end if;
  select array_agg(distinct x::uuid) into v_locs from jsonb_array_elements_text(coalesce(p -> 'location_ids', '[]')) x;
  if v_locs is null then
    perform private.check_my_location(p_site, null);
  else
    foreach l in array v_locs loop
      if not exists (select 1 from public.locations where id = l and site_id = p_site) then raise exception 'NOT_FOUND'; end if;
      perform private.check_my_location(p_site, l);
    end loop;
  end if;
  insert into public.site_stops (site_id, from_date, to_date, location_ids, reason, note, created_by, created_name)
  values (p_site, v_from, v_to, v_locs, p ->> 'reason', left(trim(coalesce(p ->> 'note', '')), 300), (select auth.uid()),
          coalesce((select full_name from public.profiles where id = (select auth.uid())), ''))
  returning id into v_id;
  perform private.log(p_site, 'stop_add', (p ->> 'reason') || ' ' || v_from || ' – ' || v_to || ' · ' ||
    coalesce((select string_agg(name, ', ' order by sort_order, code) from public.locations where id = any (v_locs)), 'whole site'));
  return v_id;
end $$;

create or replace function public.delete_stop(p_site uuid, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare x public.site_stops; l uuid;
begin
  if not (private.can(p_site, 'stop_days') or private.is_site_admin(p_site)) then raise exception 'NOT_ALLOWED'; end if;
  select * into x from public.site_stops where id = p_id and site_id = p_site;
  if x.id is null then raise exception 'NOT_FOUND'; end if;
  if x.location_ids is null then perform private.check_my_location(p_site, null);
  else foreach l in array x.location_ids loop perform private.check_my_location(p_site, l); end loop; end if;
  delete from public.site_stops where id = p_id;
  perform private.log(p_site, 'stop_remove', x.reason || ' ' || x.from_date || ' – ' || x.to_date || ' · ' ||
    coalesce((select string_agg(name, ', ' order by sort_order, code) from public.locations where id = any (x.location_ids)), 'whole site'));
end $$;

-- One day on one site, for the printed daily summary.
create or replace function public.daily_summary(p_site uuid, p_date date)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_all boolean; v_locs uuid[]; v_ids uuid[]; v_lang text;
begin
  if not private.can(p_site, 'loc_dashboard') and not private.can(p_site, 'exec_dashboard') then raise exception 'NOT_ALLOWED_DASHBOARD'; end if;
  v_all := private.can(p_site, 'exec_dashboard');
  select language into v_lang from public.profiles where id = (select auth.uid());
  select coalesce(array_agg(l.id), '{}') into v_locs from public.locations l
  where l.site_id = p_site and l.active and (v_all or l.id in (select private.my_locations(p_site)));
  select coalesce(array_agg(r.id), '{}') into v_ids from public.reports r
  where r.site_id = p_site and r.report_date = p_date and r.location_id = any (v_locs) and private.can_see_report(r.id)
    and r.status <> 'returned';   -- build 4.0: returned reports are listed apart, not counted
  create temporary table if not exists _ds (report_id uuid, earned numeric, spent numeric, pending integer) on commit drop;
  truncate _ds;
  insert into _ds select report_id, sum(earned), sum(spent), count(*) filter (where rate is null)::integer from private.work_lines(v_ids) group by 1;
  return jsonb_build_object(
    'date', p_date, 'scope', case when v_all then 'site' else 'mine' end,
    'totals', (select jsonb_build_object('reports', count(*), 'workers', coalesce(sum(r.workers), 0),
        'manhours', coalesce(sum(r.paid_mh), 0), 'idle', coalesce(sum(r.idle_workers), 0),
        'lost_hours', (select coalesce(sum(i.workers * i.hours), 0) from public.report_idle i where i.report_id = any (v_ids)),
        'eff', (select case when sum(spent) > 0 then round(sum(earned) / sum(spent), 4) end from _ds),
        'approved', count(*) filter (where r.status = 'approved'), 'late', count(*) filter (where r.late), 'incomplete', count(*) filter (where r.incomplete))
      from public.reports r where r.id = any (v_ids)),
    'by_location', (select coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'reports', coalesce(x.n, 0), 'incomplete', coalesce(x.inc, 0), 'workers', coalesce(x.w, 0),
          'manhours', coalesce(x.mh, 0), 'idle', coalesce(x.idle, 0), 'eff', x.eff) order by l.sort_order, l.code), '[]')
        from public.locations l left join (
          select r.location_id, count(*) n, count(*) filter (where r.incomplete) inc, sum(r.workers) w, sum(r.paid_mh) mh, sum(r.idle_workers) idle,
                 case when sum(d.spent) > 0 then round(sum(d.earned) / sum(d.spent), 4) end eff
          from public.reports r left join _ds d on d.report_id = r.id where r.id = any (v_ids) group by 1) x on x.location_id = l.id
        where l.id = any (v_locs)),
    'by_trade', (select coalesce(jsonb_agg(jsonb_build_object('label', private.label(t.labels, t.key, v_lang), 'workers', z.s) order by z.s desc), '[]')
        from (select trade_id, sum(workers) s from public.report_labour where report_id = any (v_ids) group by 1) z join public.trades t on t.id = z.trade_id),
    'reports', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'code', r.report_code, 'location', l.name, 'floor', r.floor, 'shift', r.shift,
          'author', r.author_name, 'workers', r.workers, 'manhours', r.paid_mh, 'idle', r.idle_workers,
          'contractor', (select g.name from public.agencies g where g.id = r.agency_id), 'pending', coalesce(d.pending, 0) > 0 and d.spent is null,
          'eff', case when d.spent > 0 then round(d.earned / d.spent, 4) end, 'status', r.status, 'late', r.late,
          'gaps', jsonb_array_length(coalesce(r.gaps, '[]')), 'idle_reason', private.idle_text(r.id, v_lang), 'remarks', r.remarks, 'weather', r.weather)
          order by l.sort_order, r.shift, r.floor), '[]')
        from public.reports r join public.locations l on l.id = r.location_id left join _ds d on d.report_id = r.id
        where r.id = any (v_ids)),
    'stops', private.stops_in(p_site, v_locs, p_date, p_date),
    'returned', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'code', r.report_code, 'author', r.author_name, 'location', l.name) order by l.sort_order, r.report_code), '[]')
        from public.reports r join public.locations l on l.id = r.location_id
        where r.site_id = p_site and r.report_date = p_date and r.location_id = any (v_locs) and r.status = 'returned' and private.can_see_report(r.id)),
    'missing_people', private.missing_people(p_site, v_locs, p_date),
    'by_contractor', private.contractor_table(v_ids, v_lang),
    'made', jsonb_build_object('by', (select full_name from public.profiles where id = (select auth.uid())), 'at', now(),
                               'reports', cardinality(v_ids), 'approved', (select count(*) from public.reports where id = any (v_ids) and status = 'approved')),
    'missing', (select coalesce(jsonb_agg(l.name order by l.sort_order, l.code), '[]') from public.locations l
        where l.id = any (v_locs) and private.report_expected(l.id, p_date)
          and not exists (select 1 from public.reports r where r.location_id = l.id and r.report_date = p_date)));
end $$;

-- ---------------------------------------------------- build 3: helpers and plans
-- A location's floors / zones in a sensible order (Basement, G, L1, L2 ... L10).
create or replace function private.floor_list(p_loc uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(name order by sort_order, nullif(regexp_replace(name, '\D', '', 'g'), '')::numeric nulls first, name), '[]')
  from public.location_floors where location_id = p_loc
$$;

-- Idle causes of a report as one line of text: "Material shortage 5 x 2h; Other: crane broke 3 x 1h".
create or replace function private.idle_text(p_report uuid, p_lang text)
returns text language sql stable security definer set search_path = '' as $$
  select string_agg(concat_ws(': ', coalesce(private.label(ir.labels, ir.key, p_lang), '—'), nullif(i.note, ''))
                    || ' ' || i.workers || ' x ' || trim(to_char(i.hours, 'FM990.0')) || 'h', '; ' order by i.line_no)
  from public.report_idle i left join public.idle_reasons ir on ir.id = i.reason_id where i.report_id = p_report
$$;

-- The part of a work line that counts as progress against the plan. Everything asks here, so work that is done but
-- is not progress (rework, later) can be left out in this one place.
create or replace function private.plan_quantity(w public.report_work)
returns numeric language sql immutable set search_path = '' as $$ select w.quantity - coalesce(w.rework_qty, 0) $$;   -- build 5.1: redone work is not new progress
-- Planned quantities against what was done, and whether each one is on track. p_locs: the places the person sees.
-- One plan per activity: a site total, tower shares of that total, or both. Shares are never added on top of the total.
--   * done = approved quantities; quantities still waiting for approval are shown apart.
--   * the whole-site row is shown only when p_locs covers every active place, and counts the whole site's work.
--   * pace = approved quantity of the last 14 days over its working days (days off and stopped days left out),
--     counted from the first approved day, so work that has just started is not made to look slow. Today counts once
--     something of today is approved.
--   * status compares the finish date at that pace with the planned finish (a tower without its own uses the site's).
create or replace function private.plan_progress(p_site uuid, p_locs uuid[], p_lang text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with td as (select (now() at time zone 'Asia/Dubai')::date d),
  pl as (
    select x.*, coalesce(x.finish_date, st.finish_date) fin
    from public.activity_plans x
    left join public.activity_plans st on x.location_id is not null and st.site_id = x.site_id and st.activity_id = x.activity_id and st.location_id is null
    where x.site_id = p_site and case when x.location_id is not null then x.location_id = any (p_locs)
      else not exists (select 1 from public.locations l where l.site_id = p_site and l.active and l.id <> all (p_locs)) end),
  q as (
    select pl.*, d.done, d.pending, d.last14, d.today,
      case when d.last14 > 0 then d.last14 / greatest((select count(*) from generate_series(greatest(d.first_day, td.d - 13), case when d.today > 0 then td.d else td.d - 1 end, interval '1 day') g
                                                        where private.work_day(p_site, pl.location_id, g::date)), 1) end pace,
      case when pl.fin >= td.d and d.done < pl.planned_qty then (select count(*) from generate_series(case when d.today > 0 then td.d + 1 else td.d end, pl.fin, interval '1 day') g
                                                        where private.work_day(p_site, pl.location_id, g::date)) end days_left
    from pl cross join td cross join lateral (
      select coalesce(sum(private.plan_quantity(w)) filter (where r.status = 'approved'), 0) done,
             coalesce(sum(private.plan_quantity(w)) filter (where r.status <> 'approved'), 0) pending,
             coalesce(sum(private.plan_quantity(w)) filter (where r.status = 'approved' and r.report_date between td.d - 13 and td.d), 0) last14,
             coalesce(sum(private.plan_quantity(w)) filter (where r.status = 'approved' and r.report_date = td.d), 0) today,
             min(r.report_date) filter (where r.status = 'approved' and w.quantity > 0) first_day
      from public.report_work w join public.reports r on r.id = w.report_id
      where r.site_id = p_site and w.activity_id = pl.activity_id and r.status <> 'returned'
        and (pl.start_date is null or r.report_date >= pl.start_date)
        and (pl.location_id is null or r.location_id = pl.location_id)) d),
  z as (select q.*, case when q.done < q.planned_qty and q.pace > 0
                         then private.work_day_after(p_site, q.location_id, case when q.today > 0 then td.d else td.d - 1 end, least(ceil((q.planned_qty - q.done) / q.pace), 5000)::integer) end forecast
        from q cross join td)
  select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'activity_id', a.id, 'activity', private.label(a.labels, a.key, p_lang), 'unit', a.unit,
      'location_id', z.location_id, 'location', l.name, 'planned', z.planned_qty, 'done', z.done, 'pending', z.pending, 'pct', round(least(z.done / z.planned_qty, 9.99), 4),
      'per_day', round(coalesce(z.pace, 0), 2), 'start_date', z.start_date, 'finish_date', z.fin, 'own_finish', z.finish_date, 'note', z.note,
      'need_per_day', case when z.days_left > 0 then round((z.planned_qty - z.done) / z.days_left, 2) end,
      'forecast', z.forecast, 'complete', z.done >= z.planned_qty,
      'status', case when z.done >= z.planned_qty then 'done' when z.fin < td.d or z.days_left = 0 then 'late' when z.fin is null then 'no_date'
                     when z.pace is null then case when z.done > 0 then 'stopped' else 'not_started' end
                     when z.forecast is null or z.forecast > z.fin then 'behind' else 'on_track' end,
      'updated_by', z.updated_by_name, 'updated_at', z.updated_at)
      order by l.sort_order nulls first, l.code, a.sort_order, a.key), '[]')
  from z cross join td join public.activities a on a.id = z.activity_id left join public.locations l on l.id = z.location_id
$$;
revoke execute on function private.floor_list(uuid), private.idle_text(uuid, text), private.plan_progress(uuid, uuid[], text),
  private.clean_weather(jsonb) from public, anon, authenticated;

-- The places whose plans the signed-in person sees; empty without the "see planned quantities" tick.
create or replace function private.plan_locations(p_site uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(l.id), '{}') from public.locations l
  where l.site_id = p_site and l.active and (private.can(p_site, 'see_plans') or private.is_site_admin(p_site)) and l.id in (select private.my_locations(p_site))
$$;
revoke execute on function private.plan_locations(uuid) from public, anon, authenticated;

create or replace function public.plans(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_lang text; v_locs uuid[] := private.plan_locations(p_site);
begin
  if not private.is_member(p_site) then raise exception 'NOT_ON_SITE'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  return case when cardinality(v_locs) = 0 then '[]'::jsonb else private.plan_progress(p_site, v_locs, v_lang) end;
end $$;

-- The planning screen: the plans, what was approved per activity and place (also where nothing is planned yet), and
-- the activities planned for the whole site but not shared to one of the person's places.
create or replace function public.plan_board(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_locs uuid[] := private.plan_locations(p_site);
begin
  if not private.is_member(p_site) then raise exception 'NOT_ON_SITE'; end if;
  if not (private.can(p_site, 'see_plans') or private.is_site_admin(p_site)) then raise exception 'NOT_ALLOWED_PLANS'; end if;
  return jsonb_build_object(
    'can_set', private.can(p_site, 'set_plans') or private.is_site_admin(p_site),
    'whole_site', private.can(p_site, 'all_locations') or private.is_site_admin(p_site),
    'plans', public.plans(p_site),
    'done', (select coalesce(jsonb_agg(jsonb_build_object('activity_id', x.activity_id, 'location_id', x.location_id, 'done', x.q)), '[]')
             from (select w.activity_id, r.location_id, sum(private.plan_quantity(w)) q from public.report_work w join public.reports r on r.id = w.report_id
                   where r.site_id = p_site and r.status = 'approved' and r.location_id = any (v_locs) group by 1, 2) x),
    'unshared', (select coalesce(jsonb_agg(jsonb_build_object('activity_id', s.activity_id, 'location_id', l.id)), '[]')
             from public.activity_plans s cross join unnest(v_locs) l(id)
             where s.site_id = p_site and s.location_id is null
               and not exists (select 1 from public.activity_plans x where x.site_id = p_site and x.activity_id = s.activity_id and x.location_id = l.id)
               and s.planned_qty > (select coalesce(sum(x.planned_qty), 0) from public.activity_plans x where x.site_id = p_site and x.activity_id = s.activity_id and x.location_id is not null)));
end $$;

create or replace function private.need_set_plans(p_site uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.can(p_site, 'set_plans') or private.is_site_admin(p_site)) then raise exception 'NOT_ALLOWED_PLANS'; end if;
end $$;
revoke execute on function private.need_set_plans(uuid) from public, anon, authenticated;

-- Save the changed boxes of the planning screen in one go: all of them, or none.
-- p: {rows: [{activity_id, location_id (empty = whole site), planned_qty (empty = no plan), start_date, finish_date}]}
create or replace function public.save_plans(p_site uuid, p jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare x jsonb; n integer := 0; v_loc uuid; v_act uuid;
begin
  perform private.need_set_plans(p_site);
  if jsonb_typeof(p -> 'rows') is distinct from 'array' or jsonb_array_length(p -> 'rows') > 2000 then raise exception 'BAD_QTY'; end if;
  for x in select * from jsonb_array_elements(p -> 'rows') loop
    v_loc := nullif(x ->> 'location_id', '')::uuid; v_act := (x ->> 'activity_id')::uuid;
    if coalesce(nullif(x ->> 'planned_qty', '')::numeric, 0) = 0 then
      perform private.check_my_location(p_site, v_loc);
      delete from public.activity_plans where site_id = p_site and activity_id = v_act and location_id is not distinct from v_loc;
    else
      perform public.admin_save_plan(p_site, jsonb_build_object('activity_id', v_act, 'location_id', v_loc, 'planned_qty', x -> 'planned_qty',
        'start_date', x -> 'start_date', 'finish_date', x -> 'finish_date'));
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Add or change a planned quantity (needs the "set planned quantities" tick, or site admin).
-- p: {id, activity_id, location_id (empty = whole site), planned_qty, start_date, finish_date, note}
create or replace function public.admin_save_plan(p_site uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid; v_loc uuid := nullif(p ->> 'location_id', '')::uuid; v_name text;
begin
  perform private.need_set_plans(p_site);
  if coalesce(nullif(p ->> 'planned_qty', '')::numeric, 0) <= 0 then raise exception 'BAD_QTY'; end if;
  if not exists (select 1 from public.activities where id = (p ->> 'activity_id')::uuid and (site_id is null or site_id = p_site)) then raise exception 'NOT_FOUND'; end if;
  if v_loc is not null and not exists (select 1 from public.locations where id = v_loc and site_id = p_site) then raise exception 'NOT_FOUND'; end if;
  perform private.check_my_location(p_site, v_loc);
  if v_id is not null then perform private.check_my_location(p_site, (select location_id from public.activity_plans where id = v_id and site_id = p_site)); end if;
  if nullif(p ->> 'finish_date', '')::date < nullif(p ->> 'start_date', '')::date then raise exception 'BAD_RANGE'; end if;
  select full_name into v_name from public.profiles where id = (select auth.uid());
  if v_id is null then
    insert into public.activity_plans (site_id, activity_id, location_id, planned_qty, start_date, finish_date, note, updated_by_name)
    values (p_site, (p ->> 'activity_id')::uuid, v_loc, (p ->> 'planned_qty')::numeric, nullif(p ->> 'start_date', '')::date,
            nullif(p ->> 'finish_date', '')::date, left(coalesce(p ->> 'note', ''), 300), v_name)
    on conflict (site_id, activity_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update
      set planned_qty = excluded.planned_qty, start_date = excluded.start_date, finish_date = excluded.finish_date,
          note = excluded.note, updated_at = now(), updated_by_name = excluded.updated_by_name
    returning id into v_id;
  else
    update public.activity_plans set activity_id = (p ->> 'activity_id')::uuid, location_id = v_loc, planned_qty = (p ->> 'planned_qty')::numeric,
      start_date = nullif(p ->> 'start_date', '')::date, finish_date = nullif(p ->> 'finish_date', '')::date,
      note = left(coalesce(p ->> 'note', ''), 300), updated_at = now(), updated_by_name = v_name
    where id = v_id and site_id = p_site;
    if not found then raise exception 'NOT_FOUND'; end if;
  end if;
  return v_id;
exception when unique_violation then raise exception 'PLAN_EXISTS' using hint = 'This activity already has a plan for that location.';
end $$;

create or replace function public.admin_delete_plan(p_site uuid, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.need_set_plans(p_site);
  if not exists (select 1 from public.activity_plans where id = p_id and site_id = p_site) then raise exception 'NOT_FOUND'; end if;
  perform private.check_my_location(p_site, (select location_id from public.activity_plans where id = p_id));
  delete from public.activity_plans where id = p_id and site_id = p_site;
end $$;

-- ---------------------------------------------------- build 3: QR sign-in
-- An admin makes a sign-in code for a person and shares it as a QR code (or a link).
-- The code works once, runs out after p_hours (1 to 168), and the admin can cancel it.
-- Making a new code cancels the person's older unused codes.
create or replace function public.admin_make_login_code(p_user uuid, p_hours integer default 72)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_code text; v_exp timestamptz; v_me public.profiles;
begin
  if not public.can_manage_user(p_user) then raise exception 'ADMINS_ONLY'; end if;
  if p_user = (select auth.uid()) then raise exception 'NOT_FOR_SELF' using hint = 'Make sign-in codes for other people only.'; end if;
  if not exists (select 1 from public.profiles where id = p_user and active) then raise exception 'INACTIVE'; end if;
  select * into v_me from public.profiles where id = (select auth.uid());
  update public.login_codes set revoked_at = now() where user_id = p_user and used_at is null and revoked_at is null;
  v_code := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_');
  v_exp := now() + make_interval(hours => least(greatest(coalesce(p_hours, 72), 1), 168));
  insert into public.login_codes (user_id, code_hash, created_by, created_by_name, expires_at)
  values (p_user, encode(extensions.digest(v_code, 'sha256'), 'hex'), v_me.id, v_me.full_name, v_exp);
  return jsonb_build_object('code', v_code, 'expires_at', v_exp);
end $$;

create or replace function public.admin_cancel_login_codes(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_manage_user(p_user) then raise exception 'ADMINS_ONLY'; end if;
  update public.login_codes set revoked_at = now() where user_id = p_user and used_at is null and revoked_at is null;
end $$;

-- The open (unused, not expired, not cancelled) code of each person on a site, for the People list.
create or replace function public.admin_login_codes(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  return (select coalesce(jsonb_object_agg(c.user_id, jsonb_build_object('expires_at', c.expires_at, 'by', c.created_by_name)), '{}')
          from public.login_codes c join public.site_members m on m.user_id = c.user_id and m.site_id = p_site
          where c.used_at is null and c.revoked_at is null and c.expires_at > now());
end $$;

-- Called by the phone that scanned the QR code, before anyone is signed in.
-- A good code is used up, the person gets a new random password, and the phone signs in with it once.
-- (Their old password stops working; they can set their own later under More > Change password.)
create or replace function public.qr_sign_in(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c public.login_codes; v_pw text; v_email text;
begin
  if p_code is null or length(p_code) < 20 or length(p_code) > 64 then raise exception 'QR_BAD'; end if;
  select * into v_c from public.login_codes where code_hash = encode(extensions.digest(p_code, 'sha256'), 'hex') for update;
  if v_c.id is null then raise exception 'QR_BAD' using hint = 'This sign-in code is not known. Ask your admin for a new one.'; end if;
  if v_c.used_at is not null then raise exception 'QR_USED' using hint = 'This sign-in code was already used. Ask your admin for a new one.'; end if;
  if v_c.revoked_at is not null then raise exception 'QR_CANCELLED' using hint = 'This sign-in code was cancelled. Ask your admin for a new one.'; end if;
  if v_c.expires_at < now() then raise exception 'QR_EXPIRED' using hint = 'This sign-in code has run out. Ask your admin for a new one.'; end if;
  if not exists (select 1 from public.profiles where id = v_c.user_id and active) then raise exception 'INACTIVE'; end if;
  update public.login_codes set used_at = now() where id = v_c.id;
  v_pw := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_');
  update auth.users set encrypted_password = extensions.crypt(v_pw, extensions.gen_salt('bf', 10)), banned_until = null, updated_at = now()
  where id = v_c.user_id returning email into v_email;
  return jsonb_build_object('email', v_email, 'password', v_pw);
end $$;

-- ---------------------------------------------------- build 3: add an activity with its norm
-- For people with the norms or the planning tick (not only admins): a new activity for this site, and its first norm.
-- p: {labels:{en,hi,ur,ar}, unit, main_trade_key, rate or crew + hours + quantity, from, note}
create or replace function public.add_activity(p_site uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_key text := regexp_replace(lower(trim(coalesce(p -> 'labels' ->> 'en', ''))), '[^a-z0-9]+', '_', 'g');
begin
  if not (private.can(p_site, 'set_norms') or private.can(p_site, 'set_plans') or private.is_site_admin(p_site)) then raise exception 'NOT_ALLOWED_NORMS'; end if;
  v_key := trim(both '_' from v_key);
  if length(v_key) < 2 then raise exception 'NAME_NEEDED'; end if;
  if length(trim(coalesce(p ->> 'unit', ''))) < 1 then raise exception 'UNIT_NEEDED' using hint = 'Give the unit, for example m², m³, kg, m or no.'; end if;
  if exists (select 1 from public.activities where key = v_key and (site_id is null or site_id = p_site)) then
    raise exception 'ACTIVITY_EXISTS' using hint = 'An activity with this name is already on the list.';
  end if;
  insert into public.activities (site_id, key, labels, unit, main_trade_key, sort_order)
  values (p_site, v_key, jsonb_strip_nulls(jsonb_build_object('en', trim(p -> 'labels' ->> 'en'), 'hi', nullif(trim(p -> 'labels' ->> 'hi'), ''),
            'ur', nullif(trim(p -> 'labels' ->> 'ur'), ''), 'ar', nullif(trim(p -> 'labels' ->> 'ar'), ''))),
          left(trim(p ->> 'unit'), 12), nullif(p ->> 'main_trade_key', ''), 500)
  returning id into v_id;
  if coalesce(nullif(p ->> 'rate', '')::numeric, 0) > 0 or coalesce(jsonb_typeof(p -> 'crew'), 'null') <> 'null' then
    -- build 3.9: an approver's figure is the norm; anyone else's goes for approval
    perform public.propose_norm(p_site, jsonb_build_object('activity_id', v_id, 'rate', nullif(p ->> 'rate', '')::numeric, 'crew', p -> 'crew', 'hours', p -> 'hours', 'quantity', p -> 'quantity', 'reason', coalesce(nullif(trim(p ->> 'note'), ''), 'New activity'),
      'from', nullif(p ->> 'from', '')));
    -- build 5.6: the first trade of the crew is the activity's main trade, unless one was given
    update public.activities a set main_trade_key = n.crew -> 0 ->> 'key' from public.norm_proposals n
    where a.id = v_id and a.main_trade_key is null and n.activity_id = v_id and n.crew is not null;
  end if;
  return v_id;
end $$;

-- One-off: in sites made before build 3, switch the dashboard and "edit own report before it is checked" off for
-- charge hands and super foremen (they start on the Home screen; they change a report only when it is returned to them). Admins can tick it back on per role or per person.
do $$ begin
  if not exists (select 1 from private.applied_changes where key = 'b3_dashboard_off_for_foremen') then
    update public.role_permissions set allowed = false where perm in ('loc_dashboard', 'edit_own') and role in ('chargehand', 'super_foreman');
    insert into private.applied_changes (key) values ('b3_dashboard_off_for_foremen');
  end if;
end $$;

-- ---------------------------------------------------- build 3.1: announcements
-- Everyone on the site sees them on Home; photos come one by one (they are large).
create or replace function public.announcements(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_today date := (now() at time zone 'Asia/Dubai')::date;
begin
  if not private.is_member(p_site) then raise exception 'NOT_ON_SITE'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'body', a.body,
      'has_photo', a.photo is not null, 'show_until', a.show_until, 'pinned', a.pinned, 'by', a.author_name,
      'at', a.created_at, 'v', extract(epoch from a.updated_at)::bigint,
      'expired', a.show_until is not null and a.show_until < v_today)
      order by a.pinned desc, a.created_at desc), '[]')
    from (select * from public.announcements x where x.site_id = p_site
            and (x.show_until is null or x.show_until >= v_today or private.is_site_admin(p_site))
          order by x.pinned desc, x.created_at desc limit 30) a);
end $$;

create or replace function public.announcement_photo(p_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select a.photo from public.announcements a where a.id = p_id and private.is_member(a.site_id)
$$;

-- Site admins add or change one. p: kind, title, body, show_until, pinned, photo ('keep' leaves it, '' removes it).
create or replace function public.admin_save_announcement(p_site uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid; v_title text := trim(coalesce(p ->> 'title', '')); v_photo text := p ->> 'photo';
  v_name text := (select full_name from public.profiles where id = (select auth.uid()));
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  if length(v_title) < 2 then raise exception 'TITLE_NEEDED'; end if;
  if v_photo is not null and v_photo not in ('keep', '') and (v_photo not like 'data:image/%' or length(v_photo) > 900000) then raise exception 'BAD_PHOTO'; end if;
  if v_id is null then
    insert into public.announcements (site_id, kind, title, body, photo, show_until, pinned, author_id, author_name)
    values (p_site, coalesce(nullif(p ->> 'kind', ''), 'news'), v_title, left(trim(coalesce(p ->> 'body', '')), 600),
            nullif(nullif(v_photo, 'keep'), ''), nullif(p ->> 'show_until', '')::date, coalesce((p ->> 'pinned')::boolean, false),
            (select auth.uid()), coalesce(v_name, ''))
    returning id into v_id;
  else
    update public.announcements set kind = coalesce(nullif(p ->> 'kind', ''), kind), title = v_title,
      body = left(trim(coalesce(p ->> 'body', '')), 600),
      photo = case when v_photo is null or v_photo = 'keep' then photo when v_photo = '' then null else v_photo end,
      show_until = nullif(p ->> 'show_until', '')::date, pinned = coalesce((p ->> 'pinned')::boolean, false), updated_at = now()
    where id = v_id and site_id = p_site;
    if not found then raise exception 'NOT_FOUND'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.admin_delete_announcement(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_site uuid := (select site_id from public.announcements where id = p_id);
begin
  if v_site is null or not private.is_site_admin(v_site) then raise exception 'ADMINS_ONLY'; end if;
  perform private.log(v_site, 'delete_announcement', (select title from public.announcements where id = p_id));
  delete from public.announcements where id = p_id;
end $$;

-- ---------------------------------------------------- build 3: my reminder and my week
-- Each person sets their own reminder time. null switches it off.
create or replace function public.set_my_reminder(p_time text, p_days smallint[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_t time; v_d smallint[];
begin
  v_t := nullif(trim(coalesce(p_time, '')), '')::time;
  select coalesce(array_agg(distinct d order by d), '{}') into v_d from unnest(coalesce(p_days, '{}')) d where d between 1 and 7;
  if v_t is not null and cardinality(v_d) = 0 then raise exception 'PICK_DAYS'; end if;
  update public.profiles set remind_at = v_t, remind_days = case when cardinality(v_d) = 0 then remind_days else v_d end
  where id = (select auth.uid());
  return jsonb_build_object('remind_at', to_char(v_t, 'HH24:MI'), 'remind_days', to_jsonb(v_d));
end $$;

-- My own reports at one site: this week (last 7 days) against the 7 days before. For the home screen.
create or replace function public.my_week(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_today date := (now() at time zone 'Asia/Dubai')::date; v_me uuid := (select auth.uid());
  v_now uuid[]; v_prev uuid[]; v_e numeric; v_pe numeric;
  v_mon date := v_today - (extract(isodow from v_today)::integer - 1);   -- build 3.4: this week is Monday to Sunday, like Summary › Week
begin
  if not private.is_member(p_site) then raise exception 'NOT_ON_SITE'; end if;
  select coalesce(array_agg(id) filter (where report_date >= v_mon), '{}'),
         coalesce(array_agg(id) filter (where report_date < v_mon), '{}')
  into v_now, v_prev
  from public.reports where site_id = p_site and author_id = v_me and report_date >= v_mon - 7 and report_date <= v_mon + 6;
  select case when sum(spent) > 0 then round(sum(earned) / sum(spent), 3) end into v_e from private.work_lines(v_now);
  select case when sum(spent) > 0 then round(sum(earned) / sum(spent), 3) end into v_pe from private.work_lines(v_prev);
  return jsonb_build_object('eff', v_e, 'prev_eff', v_pe, 'reports', cardinality(v_now), 'from', v_mon, 'to', v_mon + 6,
    'days', (select count(distinct report_date) from public.reports where id = any (v_now)),
    'workers', (select coalesce(sum(workers), 0) from public.reports where id = any (v_now)),
    'lost', (select coalesce(sum(i.workers * i.hours), 0) from public.report_idle i where i.report_id = any (v_now)),
    'approved', (select count(*) from public.reports where id = any (v_now) and status = 'approved'),
    'returned', (select count(*) from public.reports where id = any (v_now) and status = 'returned'));
end $$;

-- ---------------------------------------------------- build 3: deleting, the bin and the log
-- The signed-in person's own password, asked again before anything is deleted.
create or replace function private.check_my_password(p_password text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_password is null or not exists (select 1 from auth.users where id = (select auth.uid())
       and encrypted_password is not null and encrypted_password = extensions.crypt(p_password, encrypted_password)) then
    raise exception 'WRONG_PASSWORD' using hint = 'That is not your password.';
  end if;
end $$;
create or replace function private.log(p_site uuid, p_action text, p_detail text)
returns void language sql security definer set search_path = '' as $$
  insert into public.admin_log (site_id, site_name, action, detail, actor_id, actor_name)
  values (p_site, (select name from public.sites where id = p_site), p_action, left(coalesce(p_detail, ''), 500),
          (select auth.uid()), (select full_name from public.profiles where id = (select auth.uid())))
$$;
-- Anything in the bin for more than 30 days goes for good (runs whenever an admin deletes or opens the bin).
create or replace function private.purge_bin()
returns void language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  delete from public.deleted_reports where deleted_at < now() - interval '30 days';
  for v in select id from public.sites where deleted_at < now() - interval '30 days' loop
    delete from public.notifications where site_id = v;
    delete from public.reports where site_id = v;
    delete from public.sites where id = v;
  end loop;
end $$;
revoke execute on function private.check_my_password(text), private.log(uuid, text, text), private.purge_bin() from public, anon, authenticated;

-- Site admin: delete reports (one or many) from the register. They go to the bin for 30 days.
create or replace function public.admin_delete_reports(p_site uuid, p_ids uuid[], p_password text, p_reason text default '')
returns integer language plpgsql security definer set search_path = '' as $$
declare r public.reports; n integer := 0; v_me public.profiles;
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  perform private.check_my_password(p_password);
  if coalesce(cardinality(p_ids), 0) = 0 then return 0; end if;
  if cardinality(p_ids) > 500 then raise exception 'TOO_MANY_ROWS' using hint = 'Delete up to 500 reports at a time.'; end if;
  select * into v_me from public.profiles where id = (select auth.uid());
  perform private.purge_bin();
  for r in select * from public.reports where site_id = p_site and id = any (p_ids) for update loop
    insert into public.deleted_reports (id, site_id, location_id, report_no, report_code, report_date, location, author_name, data, reason, deleted_by, deleted_by_name)
    values (r.id, r.site_id, r.location_id, r.report_no, r.report_code, r.report_date, (select name from public.locations where id = r.location_id), r.author_name,
      jsonb_build_object('report', to_jsonb(r),
        'labour', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.report_labour x where x.report_id = r.id),
        'late', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.report_late x where x.report_id = r.id),
        'work', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.report_work x where x.report_id = r.id),
        'idle', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.report_idle x where x.report_id = r.id),
        'equipment', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.report_equipment x where x.report_id = r.id),
        'photos', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.report_photos x where x.report_id = r.id),
        'events', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.report_events x where x.report_id = r.id)),
      left(coalesce(p_reason, ''), 300), v_me.id, v_me.full_name)
    on conflict (id) do nothing;
    delete from public.reports where id = r.id;
    n := n + 1;
  end loop;
  perform private.log(p_site, 'delete_reports', n || ' report(s): ' || coalesce((select string_agg(report_code, ', ') from public.deleted_reports where id = any (p_ids)), '')
                                                  || case when coalesce(p_reason, '') <> '' then ' · ' || p_reason else '' end);
  return n;
end $$;

-- Site admin: put a deleted report back exactly as it was.
create or replace function public.admin_restore_report(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.deleted_reports;
begin
  select * into d from public.deleted_reports where id = p_id for update;
  if d.id is null then raise exception 'NOT_FOUND'; end if;
  if not private.is_site_admin(d.site_id) then raise exception 'ADMINS_ONLY'; end if;
  if not exists (select 1 from public.locations where id = d.location_id) then raise exception 'LOCATION_GONE' using hint = 'The location of this report was removed.'; end if;
  -- every column except the worked-out ones (paid man-hours)
  execute format('insert into public.reports (%1$s) select %1$s from jsonb_populate_record(null::public.reports, $1)',
    (select string_agg(quote_ident(column_name), ', ' order by ordinal_position) from information_schema.columns
     where table_schema = 'public' and table_name = 'reports' and is_generated = 'NEVER')) using d.data -> 'report';
  insert into public.report_labour select * from jsonb_populate_recordset(null::public.report_labour, d.data -> 'labour');
  insert into public.report_late select * from jsonb_populate_recordset(null::public.report_late, coalesce(d.data -> 'late', '[]'));
  update public.reports set paid_mh = null where id = d.id;
  -- a report deleted before 4.2 kept its one line on the report itself
  if not exists (select 1 from public.report_late where report_id = d.id) and coalesce((d.data -> 'report' ->> 'late_workers')::integer, 0) > 0 then
    insert into public.report_late (report_id, trade_id, workers, hours)
      select d.id, coalesce(nullif(d.data -> 'report' ->> 'late_trade_id', '')::uuid, (select rl.trade_id from public.report_labour rl where rl.report_id = d.id order by rl.workers desc limit 1)),
             (d.data -> 'report' ->> 'late_workers')::integer, (d.data -> 'report' ->> 'late_hours')::numeric;
    update public.reports set late_workers = 0, late_hours = 0, late_trade_id = null, paid_mh = null where id = d.id;
  end if;
  insert into public.report_work select * from jsonb_populate_recordset(null::public.report_work, d.data -> 'work');
  insert into public.report_idle select * from jsonb_populate_recordset(null::public.report_idle, coalesce(d.data -> 'idle', '[]'));
  insert into public.report_equipment select * from jsonb_populate_recordset(null::public.report_equipment, coalesce(d.data -> 'equipment', '[]'));
  insert into public.report_photos select * from jsonb_populate_recordset(null::public.report_photos, d.data -> 'photos');
  insert into public.report_events select * from jsonb_populate_recordset(null::public.report_events, d.data -> 'events');
  delete from public.deleted_reports where id = p_id;
  perform private.log(d.site_id, 'restore_report', coalesce(d.report_code, '') || ' · ' || coalesce(d.location, '') || ' · ' || d.report_date);
end $$;

-- Main admin: delete a site. It is hidden at once and removed with its reports after 30 days, unless put back.
create or replace function public.admin_delete_site(p_site uuid, p_password text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_s public.sites;
begin
  if not private.is_main_admin() then raise exception 'MAIN_ADMIN_ONLY'; end if;
  perform private.check_my_password(p_password);
  select * into v_s from public.sites where id = p_site and deleted_at is null;
  if v_s.id is null then raise exception 'NOT_FOUND'; end if;
  if (select count(*) from public.sites where deleted_at is null) <= 1 then raise exception 'LAST_SITE' using hint = 'Make another site before deleting the last one.'; end if;
  perform private.purge_bin();
  update public.sites set deleted_at = now(), deleted_by_name = (select full_name from public.profiles where id = (select auth.uid())) where id = p_site;
  perform private.log(p_site, 'delete_site', v_s.code || ' · ' || v_s.name || ' (' || (select count(*) from public.reports where site_id = p_site) || ' reports)');
end $$;

create or replace function public.admin_restore_site(p_site uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_main_admin() then raise exception 'MAIN_ADMIN_ONLY'; end if;
  update public.sites set deleted_at = null, deleted_by_name = null where id = p_site and deleted_at is not null;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform private.log(p_site, 'restore_site', (select code || ' · ' || name from public.sites where id = p_site));
end $$;

-- The bin and the log for one site (and, for the main admin, deleted sites).
-- build 4.0: what is waiting for my approval beyond crew reports (for Home): norms, QS statements, managers' daily reports
create or replace function public.my_approvals(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if not private.is_member(p_site) then raise exception 'NOT_FOUND'; end if;
  return jsonb_build_object(
    'norms', case when private.norm_approver(p_site) then (select count(*) from public.norm_proposals n where n.site_id = p_site and n.status = 'open' and n.by_id <> v_me) else 0 end,
    'qs', case when private.qs_on(p_site) and private.can(p_site, 'qs_approve') then (select count(*) from public.qs_signoffs q where q.site_id = p_site and q.status = 'signed' and q.user_id <> v_me) else 0 end,
    'rollups', case when private.can(p_site, 'send_back') then (select count(*) from public.rollups x where x.site_id = p_site and x.level = 'manager' and x.status = 'sent' and x.author_id <> v_me) else 0 end,
    -- build 4.9: engineers' reports approved today, for Home
    'ready', case when private.can(p_site, 'send_back') then (select count(distinct x.id) from public.rollups x join public.rollup_events e on e.rollup_id = x.id and e.action in ('approve', 'verify_approve')
      where x.site_id = p_site and x.level = 'area' and x.status = 'approved' and (e.at at time zone 'Asia/Dubai')::date = (now() at time zone 'Asia/Dubai')::date) else 0 end);
end $$;

-- build 4.0: Backup. Every table of one site as rows, for analysts (Excel or CSV). Site admins only.
-- Signatures, logos, photos and password data are left out; everything else is as stored.
create or replace function public.admin_backup(p_site uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_out jsonb := '{}'; v_rows jsonb; r record;
  v_drop text[] := array['signature','review_signature','logo','photo','code_hash','data'];
  v_reports text := 'report_id in (select id from public.reports where site_id = $1)';
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  for r in select * from (values
      ('sites', 'id = $1'), ('locations', 'site_id = $1'), ('location_floors', 'location_id in (select id from public.locations where site_id = $1)'),
      ('agencies', 'site_id = $1 or site_id is null'), ('trades', 'site_id = $1 or site_id is null'), ('activities', 'site_id = $1 or site_id is null'),
      ('idle_reasons', 'site_id = $1 or site_id is null'), ('equipment_types', 'site_id = $1 or site_id is null'),
      ('profiles', 'id in (select user_id from public.site_members where site_id = $1)'), ('site_members', 'site_id = $1'),
      ('user_locations', 'location_id in (select id from public.locations where site_id = $1)'),
      ('reports', 'site_id = $1'), ('report_labour', v_reports), ('report_late', v_reports), ('report_work', v_reports), ('report_idle', v_reports),
      ('report_equipment', v_reports), ('report_events', v_reports), ('report_photos', v_reports), ('comments', 'site_id = $1'),
      ('rollups', 'site_id = $1'), ('rollup_events', 'rollup_id in (select id from public.rollups where site_id = $1)'),
      ('machines', 'site_id = $1'), ('plant_logs', 'site_id = $1'), ('plant_log_work', 'log_id in (select id from public.plant_logs where site_id = $1)'),
      ('plant_log_crew', 'log_id in (select id from public.plant_logs where site_id = $1)'), ('plant_reports', 'site_id = $1'),
      ('labour_rates', 'site_id = $1'), ('sub_rates', 'site_id = $1'), ('plant_rates', 'site_id = $1'),
      ('activity_norms', 'site_id = $1'), ('norm_proposals', 'site_id = $1'), ('activity_boq', 'site_id = $1'), ('activity_plans', 'site_id = $1'),
      ('targets', 'site_id = $1'), ('site_stops', 'site_id = $1'), ('qs_signoffs', 'site_id = $1'), ('announcements', 'site_id = $1'),
      ('role_permissions', 'site_id = $1'), ('user_permissions', 'site_id = $1'), ('admin_log', 'site_id = $1')) as x(tbl, cond)
  loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x) - $2), ''[]'') from public.%I x where %s', r.tbl, r.cond) into v_rows using p_site, v_drop;
    v_out := v_out || jsonb_build_object(r.tbl, v_rows);
  end loop;
  perform private.log(p_site, 'backup', (select count(*) from public.reports where site_id = p_site) || ' reports');
  return jsonb_build_object('made_at', now(), 'made_by', (select full_name from public.profiles where id = (select auth.uid())), 'tables', v_out);
end $$;

create or replace function public.admin_bin(p_site uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  perform private.purge_bin();
  return jsonb_build_object(
    'reports', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', report_code, 'date', report_date, 'location', location, 'author', author_name,
                  'reason', reason, 'by', deleted_by_name, 'at', deleted_at, 'until', deleted_at + interval '30 days') order by deleted_at desc), '[]')
                from public.deleted_reports where site_id = p_site),
    'sites', case when private.is_main_admin() then (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'by', deleted_by_name,
                  'at', deleted_at, 'until', deleted_at + interval '30 days') order by deleted_at desc), '[]') from public.sites where deleted_at is not null) else '[]'::jsonb end,
    'log', (select coalesce(jsonb_agg(jsonb_build_object('action', action, 'detail', detail, 'by', actor_name, 'at', at, 'site', site_name) order by at desc), '[]') from (
              select * from public.admin_log where site_id = p_site or (private.is_main_admin() and action like '%site%') order by at desc limit 100) l));
end $$;


-- ===================================================== build 3.3: report flow
-- One-off: engineers now approve crew reports; "Direct labour" contractors are marked direct.
do $$ begin
  if not exists (select 1 from private.applied_changes where key = 'b33_flow') then
    update public.role_permissions set allowed = true where role = 'engineer' and perm = 'approve';
    update public.agencies set kind = 'direct' where lower(name) like 'direct%';
    insert into private.applied_changes (key) values ('b33_flow');
  end if;
end $$;

-- People under someone on a site (everyone below them, at any depth).
create or replace function private.team_of(p_site uuid, p_user uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  with recursive t(u, depth) as (
    select m.user_id, 1 from public.site_members m where m.site_id = p_site and m.reports_to = p_user
    union
    select m.user_id, t.depth + 1 from public.site_members m join t on m.reports_to = t.u where m.site_id = p_site and t.depth < 10)
  select distinct u from t where u <> p_user
$$;
create or replace function private.in_my_team(p_site uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_user in (select private.team_of(p_site, (select auth.uid())))
$$;

-- Is this crew report waiting on me? Yes when I may check it and it goes to me: I am the sender's engineer,
-- or the sender has nobody set, or their engineer is switched off, removed or away and I am the engineer's boss.
create or replace function private.waiting_on_me(p_report uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.reports r
    left join public.site_members m on m.site_id = r.site_id and m.user_id = r.author_id
    left join public.site_members b on b.site_id = r.site_id and b.user_id = m.reports_to
    left join public.profiles bp on bp.id = m.reports_to
    where r.id = p_report and r.author_id <> (select auth.uid())
      and ((r.status = 'submitted' and private.can(r.site_id, 'verify')) or (r.status = 'verified' and private.can(r.site_id, 'approve')))
      and private.can_see_location(r.location_id)
      and (m.reports_to is null or m.reports_to = (select auth.uid()) or b.user_id is null or not coalesce(bp.active, false)
           or (b.away and b.reports_to = (select auth.uid()))))
$$;

-- Reports to, away and deadline for one person (admin, or the manager they report to).
create or replace function private.set_member_extras(p_site uuid, p_user uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_to uuid := nullif(p ->> 'reports_to', '')::uuid;
begin
  if p ? 'reports_to' then
    if v_to = p_user then raise exception 'BAD_REPORTS_TO' using hint = 'A person cannot report to themselves.'; end if;
    if v_to is not null and not exists (select 1 from public.site_members where site_id = p_site and user_id = v_to) then raise exception 'NOT_ON_SITE'; end if;
    if v_to is not null and v_to in (select private.team_of(p_site, p_user)) then raise exception 'BAD_REPORTS_TO' using hint = 'That would make a loop: this person is above them.'; end if;
    update public.site_members set reports_to = v_to where site_id = p_site and user_id = p_user;
  end if;
  if p ? 'away' then update public.site_members set away = coalesce((p ->> 'away')::boolean, false) where site_id = p_site and user_id = p_user; end if;
  if p ? 'due_time' then update public.site_members set due_time = nullif(trim(p ->> 'due_time'), '')::time where site_id = p_site and user_id = p_user; end if;
exception when invalid_datetime_format or datetime_field_overflow then raise exception 'BAD_TIME';
end $$;

-- Who reports to whom, notified on a crew report: the sender's engineer first; else everyone who may check it.
create or replace function private.notify_report(p_report uuid, p_kind text, p_comment text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare v_r public.reports; v_loc text; v_actor uuid := (select auth.uid()); v_actor_name text; v_boss uuid; v_boss_ok boolean;
begin
  select * into v_r from public.reports where id = p_report;
  select name into v_loc from public.locations where id = v_r.location_id;
  select full_name into v_actor_name from public.profiles where id = v_actor;
  select m.reports_to, coalesce(bp.active, false) and not coalesce(b.away, false) and b.user_id is not null into v_boss, v_boss_ok
  from public.site_members m left join public.site_members b on b.site_id = m.site_id and b.user_id = m.reports_to
  left join public.profiles bp on bp.id = m.reports_to
  where m.site_id = v_r.site_id and m.user_id = v_r.author_id;
  insert into public.notifications (user_id, site_id, report_id, kind, report_code, location, actor_name, comment)
  select u, v_r.site_id, v_r.id, p_kind, v_r.report_code, v_loc, v_actor_name, left(coalesce(p_comment, ''), 300)
  from (
    select v_boss u where p_kind in ('submitted', 'resubmitted', 'verified') and coalesce(v_boss_ok, false)
      and private.user_can(v_boss, v_r.site_id, case when p_kind = 'verified' then 'approve' else 'verify' end)
    union
    select m.user_id from public.site_members m join public.profiles pr on pr.id = m.user_id and pr.active
    where p_kind in ('submitted', 'resubmitted', 'verified') and not coalesce(v_boss_ok, false) and m.site_id = v_r.site_id
      and private.user_can(m.user_id, v_r.site_id, case when p_kind = 'verified' then 'approve' else 'verify' end)
      and (m.is_admin or pr.is_main_admin or private.user_can(m.user_id, v_r.site_id, 'all_locations')
           or exists (select 1 from public.user_locations ul where ul.user_id = m.user_id and ul.location_id = v_r.location_id))
    union
    select v_r.author_id where p_kind in ('returned', 'approved', 'reopened')
  ) x
  where u is not null and u is distinct from v_actor;
  delete from public.notifications where read_at < now() - interval '60 days' and site_id = v_r.site_id;
end $$;

-- Tell people about a combined report.
create or replace function private.notify_rollup(p_rollup uuid, p_kind text, p_users uuid[], p_comment text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare v public.rollups;
begin
  select * into v from public.rollups where id = p_rollup;
  insert into public.notifications (user_id, site_id, rollup_id, kind, report_code, location, actor_name, comment)
  select distinct u, v.site_id, v.id, p_kind, v.code, v.title, (select full_name from public.profiles where id = (select auth.uid())), left(coalesce(p_comment, ''), 300)
  from unnest(p_users) u join public.profiles pr on pr.id = u and pr.active
  where u is distinct from (select auth.uid());
end $$;

-- People on a site with a tick (for notifications).
create or replace function private.members_with(p_site uuid, p_perm text)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(m.user_id), '{}') from public.site_members m join public.profiles p on p.id = m.user_id and p.active
  where m.site_id = p_site and private.user_can(m.user_id, p_site, p_perm)
$$;

-- The figures of a set of crew reports: totals, one section per sender, activities (target vs actual), trades, contractors.
create or replace function private.crew_figures(p_ids uuid[], p_lang text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with wl as (select * from private.work_lines(p_ids)),
  rep as (select r.*, l.name loc_name, g.name agency_name, g.kind agency_kind from public.reports r join public.locations l on l.id = r.location_id
          left join public.agencies g on g.id = r.agency_id where r.id = any (p_ids))
  select jsonb_build_object(
    'totals', (select jsonb_build_object('reports', count(*), 'workers', coalesce(sum(workers), 0),
        'manhours', coalesce(sum(paid_mh), 0),
        'lost', coalesce((select sum(i.workers * i.hours) from public.report_idle i where i.report_id = any (p_ids)), 0),
        'eff', (select case when sum(spent) > 0 then round(sum(earned) / sum(spent), 4) end from wl),
        'approved', count(*) filter (where status = 'approved'), 'incomplete', count(*) filter (where incomplete)) from rep),
    'by_author', (select coalesce(jsonb_agg(x order by x ->> 'author_name'), '[]') from (
        select jsonb_build_object('author_id', rep.author_id, 'author_name', min(rep.author_name),
          'workers', sum(rep.workers), 'manhours', sum(rep.paid_mh),
          'eff', (select case when sum(w.spent) > 0 then round(sum(w.earned) / sum(w.spent), 4) end from wl w join public.reports r2 on r2.id = w.report_id where r2.author_id = rep.author_id),
          'reports', jsonb_agg(jsonb_build_object('id', rep.id, 'code', rep.report_code, 'location', rep.loc_name, 'floor', rep.floor, 'workers', rep.workers,
              'status', rep.status, 'shift', rep.shift, 'contractor', coalesce(rep.agency_name, '—'), 'kind', rep.agency_kind, 'manhours', rep.paid_mh,
              'eff', (select case when sum(w.spent) > 0 then round(sum(w.earned) / sum(w.spent), 4) end from wl w where w.report_id = rep.id)) order by rep.report_code)) x
        from rep group by rep.author_id) z),
    -- build 4.5: one row per activity and contractor, so the reader sees who did the work
    'by_activity', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'label', private.label(a.labels, a.key, p_lang), 'unit', a.unit,
          'contractor', coalesce(g.name, '—'), 'kind', g.kind, 'workers', z.wk,
          'quantity', round(z.q, 2), 'target', round(z.tg, 2), 'eff', case when z.s > 0 then round(z.e / z.s, 4) end, 'no_norm', z.nn, 'open_qty', z.oq)
          order by private.label(a.labels, a.key, p_lang), g.name nulls first), '[]')
        from (select wl.activity_id, r.agency_id, count(wl.rate) = 0 nn,
                     sum(wl.quantity) filter (where wl.rate is not null and wl.spent is null) oq,   -- build 4.8: in reports still incomplete, so not in the target
                     sum(wl.quantity) q, sum(wl.target) tg, sum(wl.earned) e, sum(wl.spent) s, sum(wl.workers) wk
              from wl join public.reports r on r.id = wl.report_id group by 1, 2) z
        join public.activities a on a.id = z.activity_id left join public.agencies g on g.id = z.agency_id),
    'by_trade', (select coalesce(jsonb_agg(jsonb_build_object('label', private.label(t.labels, t.key, p_lang), 'workers', z.w) order by z.w desc), '[]')
        from (select trade_id, sum(workers) w from public.report_labour where report_id = any (p_ids) group by 1) z join public.trades t on t.id = z.trade_id),
    'by_contractor', private.contractor_table(p_ids, p_lang))
$$;

-- ===================================================== build 4.9: who approves an engineer's report
-- Everyone above a person on a site, at any depth.
create or replace function private.bosses_of(p_site uuid, p_user uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  with recursive t(u, depth) as (
    select m.reports_to, 1 from public.site_members m where m.site_id = p_site and m.user_id = p_user and m.reports_to is not null
    union
    select m.reports_to, t.depth + 1 from public.site_members m join t on m.user_id = t.u where m.site_id = p_site and m.reports_to is not null and t.depth < 10)
  select distinct u from t where u <> p_user
$$;
-- On the site, switched on and not away.
create or replace function private.present(p_site uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.site_members m join public.profiles p on p.id = m.user_id and p.active
    where m.site_id = p_site and m.user_id = p_user and not m.away)
$$;
create or replace function private.site_pms(p_site uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(m.user_id), '{}') from public.site_members m join public.profiles p on p.id = m.user_id
  where m.site_id = p_site and p.role = 'project_manager' and private.present(p_site, m.user_id)
$$;
-- May this person approve or return this engineer's report?
--   the construction manager the engineer reports to (or one further up, with the tick); with nobody set, anyone with the tick;
--   while that person is away, the one above them, or else the project manager.
create or replace function private.reviews_rollup(p_rollup uuid, p_user uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare x public.rollups; v_boss uuid; v_up uuid; v_away boolean; v_tick boolean;
begin
  select * into x from public.rollups where id = p_rollup;
  if x.id is null or x.level <> 'area' or x.cover or x.author_id = p_user then return false; end if;
  v_tick := private.user_can(p_user, x.site_id, 'review_area');
  select m.reports_to into v_boss from public.site_members m where m.site_id = x.site_id and m.user_id = x.author_id;
  select b.away, b.reports_to into v_away, v_up from public.site_members b join public.profiles p on p.id = b.user_id and p.active
    where b.site_id = x.site_id and b.user_id = v_boss;
  if not found then return v_tick; end if;   -- nobody set, or that person was removed or switched off
  if p_user = v_boss then return v_tick or private.user_can(p_user, x.site_id, 'send_back'); end if;
  if v_tick and p_user in (select private.bosses_of(x.site_id, x.author_id)) then return true; end if;
  if not v_away then return false; end if;
  if v_up is not null and private.present(x.site_id, v_up)
     and (private.user_can(v_up, x.site_id, 'review_area') or private.user_can(v_up, x.site_id, 'send_back')) then return p_user = v_up; end if;
  if cardinality(private.site_pms(x.site_id)) > 0 then return p_user = any (private.site_pms(x.site_id)); end if;
  return v_tick;
end $$;
-- Who is told that an engineer's report waits: the engineer's own manager when present, else everyone who may approve it.
create or replace function private.rollup_reviewers(p_rollup uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  with x as (select * from public.rollups where id = p_rollup),
  boss as (select m.reports_to u from x join public.site_members m on m.site_id = x.site_id and m.user_id = x.author_id
           where private.present(x.site_id, m.reports_to) and private.reviews_rollup(x.id, m.reports_to))
  select coalesce(array_agg(u), '{}') from (
    select u from boss
    union
    select m.user_id from x join public.site_members m on m.site_id = x.site_id join public.profiles p on p.id = m.user_id and p.active
    where not exists (select 1 from boss) and private.present(x.site_id, m.user_id) and private.reviews_rollup(x.id, m.user_id)) z
$$;
-- Who gets an approved report: the person above the one who approved it, else the project managers. A project manager passes it to nobody.
create or replace function private.rollup_upward(p_site uuid, p_actor uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select case
    when (select role from public.profiles where id = p_actor) = 'project_manager' then '{}'::uuid[]
    when private.present(p_site, (select reports_to from public.site_members where site_id = p_site and user_id = p_actor))
      then array[(select reports_to from public.site_members where site_id = p_site and user_id = p_actor)]
    when cardinality(private.site_pms(p_site)) > 0 then private.site_pms(p_site)
    else private.members_with(p_site, 'send_back') end
$$;
-- Approved crew reports I may send up in an engineer's place: my own, and those of my places that are in no engineer's report
-- and do not belong to another construction manager who is present.
create or replace function private.cover_reports(p_site uuid, p_date date)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select r.id from public.reports r
  where r.site_id = p_site and r.report_date = p_date and r.status = 'approved'
    and ((r.author_id = (select auth.uid()) and r.self_approved)
      or (r.location_id in (select private.my_locations(p_site))
          and (not exists (select 1 from private.bosses_of(p_site, r.author_id) b where private.user_can(b, p_site, 'review_area') and private.present(p_site, b))
               or (select auth.uid()) in (select private.bosses_of(p_site, r.author_id)))))
$$;
-- Is the engineer who should send this crew report up at work? (then it is his to send)
create or replace function private.engineer_here(p_report uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.reports r where r.id = p_report and r.author_id <> (select auth.uid()) and exists (
    select 1 from (select r.author_id u union select private.bosses_of(r.site_id, r.author_id)) z
    where z.u <> (select auth.uid()) and private.user_can(z.u, r.site_id, 'area_report') and private.present(r.site_id, z.u)))
$$;
revoke execute on function private.bosses_of(uuid, uuid), private.present(uuid, uuid), private.site_pms(uuid), private.reviews_rollup(uuid, uuid),
  private.rollup_reviewers(uuid), private.rollup_upward(uuid, uuid), private.cover_reports(uuid, date), private.engineer_here(uuid) from public, anon, authenticated;

-- What I can put in a combined report for a day.
--   area:    approved crew reports of that day in my locations (and those still waiting, as a warning)
--   cover:   build 4.9, for the construction manager: approved crew reports with no engineer to send them up
--   manager: only to fix a manager report from before build 4.9
create or replace function public.rollup_candidates(p_site uuid, p_level text, p_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if not private.is_member(p_site) then raise exception 'NOT_ON_SITE'; end if;
  if p_level = 'area' then
    if not private.can(p_site, 'area_report') then raise exception 'NOT_ALLOWED'; end if;
    return jsonb_build_object(
      'locations', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'code', l.code,
          'reports', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'code', r.report_code, 'author', r.author_name, 'floor', r.floor,
                         'workers', r.workers, 'status', r.status, 'own', r.author_id = v_me,
                         'used_in', (select x.code from public.rollups x where r.id = any (x.report_ids) and x.status <> 'returned'
                                       and (x.level = 'area' or not exists (select 1 from public.rollups c where c.id = any (x.child_ids) and r.id = any (c.report_ids))) limit 1)) order by r.report_code), '[]')
                      from public.reports r where r.location_id = l.id and r.report_date = p_date and r.status <> 'returned'
                        and (not r.self_approved or r.author_id = v_me)
                        and private.can_see_report(r.id))
        ) order by l.sort_order, l.code), '[]')
        from public.locations l where l.site_id = p_site and l.active and l.id in (select private.my_locations(p_site))),
      'mine', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'status', x.status, 'code', x.code)), '[]')
               from public.rollups x where x.site_id = p_site and x.level = 'area' and x.report_date = p_date and x.author_id = v_me));
  elsif p_level = 'cover' then
    if not private.can(p_site, 'review_area') then raise exception 'NOT_ALLOWED'; end if;
    return jsonb_build_object(
      'own', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'code', r.report_code, 'location', l.name, 'floor', r.floor, 'workers', r.workers, 'status', r.status,
                    'author', r.author_name, 'mine', r.author_id = v_me, 'engineer', private.location_engineers(l.id), 'engineer_here', private.engineer_here(r.id),
                    'used_in', (select x.code from public.rollups x where r.id = any (x.report_ids) and x.status <> 'returned' order by x.level limit 1)) order by l.sort_order, r.report_code), '[]')
              from public.reports r join public.locations l on l.id = r.location_id where r.id in (select private.cover_reports(p_site, p_date))),
      'mine', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'status', x.status, 'code', x.code)), '[]')
               from public.rollups x where x.site_id = p_site and x.level = 'area' and x.report_date = p_date and x.author_id = v_me));
  elsif p_level = 'manager' then
    if not private.can(p_site, 'manager_report') then raise exception 'NOT_ALLOWED'; end if;
    return jsonb_build_object(
      'areas', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'code', x.code, 'author', x.author_name, 'status', x.status,
                    'totals', private.crew_figures(x.report_ids, 'en') -> 'totals',
                    'used_in', (select m.code from public.rollups m where x.id = any (m.child_ids) and m.level = 'manager' and m.status <> 'returned' limit 1)) order by x.title), '[]')
                from public.rollups x where x.site_id = p_site and x.level = 'area' and x.report_date = p_date
                  and (x.author_id in (select private.team_of(p_site, v_me)) or private.can(p_site, 'review_area'))),
      -- build 4.6: approved crew reports of the day that are in no engineer's report (the engineer was away), and the
      -- manager's own from before 4.6. They are filed under the engineer of that place.
      'own', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'code', r.report_code, 'location', l.name, 'floor', r.floor, 'workers', r.workers, 'status', r.status,
                    'author', r.author_name, 'mine', r.author_id = v_me, 'engineer', private.location_engineers(l.id),
                    'used_in', (select m.code from public.rollups m where r.id = any (m.report_ids) and m.level = 'manager' and m.status <> 'returned' limit 1)) order by l.sort_order, r.report_code), '[]')
              from public.reports r join public.locations l on l.id = r.location_id
              where r.site_id = p_site and r.report_date = p_date and r.status = 'approved'
                and ((r.author_id = v_me and r.self_approved)
                     or (l.id in (select private.my_locations(p_site))
                         and not exists (select 1 from public.rollups x where x.level = 'area' and x.status <> 'returned' and r.id = any (x.report_ids))))),
      'mine', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'status', x.status, 'code', x.code)), '[]')
               from public.rollups x where x.site_id = p_site and x.level = 'manager' and x.report_date = p_date and x.author_id = v_me));
  end if;
  raise exception 'BAD_LEVEL';
end $$;

-- Send (or send again) a combined report, signed.
-- p: {id?, level, report_date, title, report_ids (area) | child_ids (manager), notes, signature}
create or replace function public.send_rollup(p_site uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles; v_id uuid := nullif(p ->> 'id', '')::uuid; v_old public.rollups; v_level text := p ->> 'level';
  v_date date := (p ->> 'report_date')::date; v_ids uuid[]; v_kids uuid[]; v_locs uuid[]; v_title text := left(trim(coalesce(p ->> 'title', '')), 120);
  v_s public.sites; v_due time; v_n integer; v_code text; v_to uuid[]; v_own uuid[] := '{}'; v_cover boolean := false;
begin
  select * into v_me from public.profiles where id = (select auth.uid()) and active;
  if v_me.id is null then raise exception 'INACTIVE'; end if;
  if not private.is_member(p_site) then raise exception 'NOT_ON_SITE'; end if;
  if v_id is not null then
    select * into v_old from public.rollups where id = v_id and site_id = p_site for update;
    if v_old.id is null then raise exception 'NOT_FOUND'; end if;
    if v_old.author_id <> v_me.id then raise exception 'NOT_YOURS'; end if;
    v_level := v_old.level;
  end if;
  if v_level not in ('area', 'manager') then raise exception 'BAD_LEVEL'; end if;
  -- build 4.9: approved engineers' reports go straight to the project manager; only an older manager report can be sent again
  if v_level = 'manager' and v_id is null then raise exception 'MANAGER_REPORT_OFF' using hint = 'Approved engineers'' reports now go straight to the project manager.'; end if;
  v_cover := v_level = 'area' and case when v_id is null then coalesce((p ->> 'cover')::boolean, false) else v_old.cover end;
  if not private.can(p_site, case when v_cover then 'review_area' when v_level = 'area' then 'area_report' else 'manager_report' end) then raise exception 'NOT_ALLOWED'; end if;
  if v_date is null then raise exception 'BAD_DATE'; end if;
  perform private.check_signature(p ->> 'signature');
  select * into v_s from public.sites where id = p_site;
  if v_level = 'area' then
    select coalesce(array_agg(r.id), '{}'), coalesce(array_agg(distinct r.location_id), '{}') into v_ids, v_locs from public.reports r
    where r.site_id = p_site and r.report_date = v_date and r.id in (select (jsonb_array_elements_text(coalesce(p -> 'report_ids', '[]')))::uuid)
      and (private.can_see_report(r.id) or v_cover) and (not v_cover or r.id in (select private.cover_reports(p_site, v_date)));
    if cardinality(v_ids) = 0 then raise exception 'NOTHING_TO_SEND' using hint = 'Pick at least one crew report.'; end if;
    -- build 3.6: a crew report goes up in one engineer's daily report only; self-approved reports go in the manager's own
    if exists (select 1 from public.reports where id = any (v_ids) and self_approved and author_id <> v_me.id and not v_cover) then raise exception 'NOT_ALLOWED'; end if;
    if exists (select 1 from public.rollups x where x.level = 'area' and x.status <> 'returned' and x.id is distinct from v_id and x.report_ids && v_ids)
       -- build 4.6: or the manager already put it in his report while the engineer was away
       or exists (select 1 from public.rollups m cross join unnest(m.report_ids) u where m.level = 'manager' and m.status <> 'returned' and u = any (v_ids)
                  and not exists (select 1 from public.rollups c where c.id = any (m.child_ids) and u = any (c.report_ids))) then
      raise exception 'ALREADY_SENT' using hint = 'One of these reports is already in another daily report.'; end if;
    if exists (select 1 from public.reports where id = any (v_ids) and status <> 'approved') then
      raise exception 'NOT_ALL_APPROVED' using hint = 'Approve every crew report first, or leave it out.'; end if;
    if v_title = '' then select string_agg(name, ' + ' order by sort_order, code) into v_title from public.locations where id = any (v_locs); end if;
    v_due := v_s.area_due_time;
  else
    select coalesce(array_agg(x.id), '{}') into v_kids from public.rollups x
    where x.site_id = p_site and x.level = 'area' and x.report_date = v_date and x.id in (select (jsonb_array_elements_text(coalesce(p -> 'child_ids', '[]')))::uuid);
    -- build 3.6: plus the manager's own self-approved crew reports of that day
    -- build 4.6: and approved crew reports that are in no engineer's report (the engineer was away)
    select coalesce(array_agg(r.id), '{}') into v_own from public.reports r
    where r.site_id = p_site and r.report_date = v_date and r.status = 'approved'
      and ((r.author_id = v_me.id and r.self_approved)
           or (r.location_id in (select private.my_locations(p_site))
               and not exists (select 1 from public.rollups x where x.level = 'area' and x.status <> 'returned' and r.id = any (x.report_ids))))
      and r.id in (select (jsonb_array_elements_text(coalesce(p -> 'report_ids', '[]')))::uuid);
    if cardinality(v_kids) + cardinality(v_own) = 0 then raise exception 'NOTHING_TO_SEND' using hint = 'Pick at least one report.'; end if;
    if exists (select 1 from public.rollups where id = any (v_kids) and status <> 'approved') then
      raise exception 'NOT_ALL_APPROVED' using hint = 'Approve every engineer''s daily report first, or leave it out.'; end if;
    if exists (select 1 from public.rollups x where x.level = 'manager' and x.status <> 'returned' and x.id is distinct from v_id
               and (x.child_ids && v_kids or x.report_ids && v_own)) then
      raise exception 'ALREADY_SENT' using hint = 'One of these reports is already in another daily report.'; end if;
    select coalesce(array_agg(distinct u), '{}') into v_ids from (select unnest(x.report_ids) u from public.rollups x where x.id = any (v_kids) union select unnest(v_own)) z;
    select coalesce(array_agg(distinct u), '{}') into v_locs from (select unnest(x.location_ids) u from public.rollups x where x.id = any (v_kids)
                                                                   union select location_id from public.reports where id = any (v_own)) z;
    if v_title = '' then select string_agg(name, ' + ' order by sort_order, code) into v_title from public.locations where id = any (v_locs); end if;
    v_due := v_s.manager_due_time;
  end if;
  v_title := left(coalesce(nullif(v_title, ''), 'Report'), 120);
  if v_id is not null then
    update public.rollups set report_date = v_date, title = v_title, location_ids = v_locs, report_ids = v_ids, child_ids = coalesce(v_kids, '{}'),
      notes = left(coalesce(p ->> 'notes', ''), 2000), status = case when v_cover then 'approved' else 'sent' end, sent_at = now(), updated_at = now(), approved_late = false,
      signed_totals = private.crew_figures(v_ids, 'en') -> 'totals'
    where id = v_id;
  else
    select count(*) + 1 into v_n from public.rollups where site_id = p_site and level = v_level;
    v_code := coalesce(nullif(v_s.report_prefix, ''), v_s.code) || case when v_level = 'area' then '-AR-' else '-MR-' end || lpad(v_n::text, 4, '0');
    insert into public.rollups (site_id, level, report_date, title, location_ids, report_ids, child_ids, author_id, author_name, author_role, notes, code, cover, status, late)
    values (p_site, v_level, v_date, v_title, v_locs, v_ids, coalesce(v_kids, '{}'), v_me.id, v_me.full_name, v_me.role, left(coalesce(p ->> 'notes', ''), 2000), v_code,
            v_cover, case when v_cover then 'approved' else 'sent' end,
            v_due is not null and (now() at time zone 'Asia/Dubai') > (v_date + v_due + case when v_level = 'manager' and v_due < '12:00' then interval '1 day' else interval '0' end)
              and not private.stopped(p_site, null, v_date))
    returning id into v_id;
    update public.rollups set signed_totals = private.crew_figures(v_ids, 'en') -> 'totals' where id = v_id;
  end if;
  insert into public.rollup_events (rollup_id, action, actor_id, actor_name, actor_role, signature, comment)
  values (v_id, case when v_old.id is null then 'send' else 'resend' end, v_me.id, v_me.full_name, v_me.role, p ->> 'signature', left(coalesce(p ->> 'notes', ''), 1000));
  -- build 4.9: sent in the engineer's place: the same signature approves it, and it goes on to the project manager
  if v_cover then
    insert into public.rollup_events (rollup_id, action, actor_id, actor_name, actor_role, signature, comment)
    values (v_id, 'approve', v_me.id, v_me.full_name, v_me.role, p ->> 'signature', '');
    perform private.notify_rollup(v_id, 'rollup_ready', private.rollup_upward(p_site, v_me.id));
    return jsonb_build_object('id', v_id, 'code', (select code from public.rollups where id = v_id), 'status', 'approved');
  end if;
  -- area report: to my manager (while away, whoever stands in); older manager report: to the project manager
  if v_level = 'area' then
    v_to := private.rollup_reviewers(v_id);
  else
    -- build 3.4: the manager report goes to the person the manager reports to (else everyone who may send it back),
    -- not to the QS and everyone with the flag tick
    select array_remove(array[(select reports_to from public.site_members where site_id = p_site and user_id = v_me.id)], null) into v_to;
    if coalesce(cardinality(v_to), 0) = 0 then v_to := private.members_with(p_site, 'send_back'); end if;
  end if;
  perform private.notify_rollup(v_id, 'rollup_sent', v_to);
  return jsonb_build_object('id', v_id, 'code', (select code from public.rollups where id = v_id));
end $$;

-- Combined reports I may see, newest first.
create or replace function public.list_rollups(p_site uuid, f jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if not private.is_member(p_site) then raise exception 'NOT_ON_SITE'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'level', x.level, 'code', x.code, 'title', x.title, 'date', x.report_date,
      'author', x.author_name, 'status', x.status, 'late', x.late, 'sent_at', x.sent_at,
      'totals', private.crew_figures(x.report_ids, 'en') -> 'totals',
      'open_questions', (select count(*) from public.comments c where c.rollup_id = x.id and c.kind in ('question', 'flag', 'send_back') and c.resolved_at is null),
      -- build 4.9: whose engineer it is (to filter by), who approved it, and an older manager report it already went up in
      'manager', case when x.level = 'manager' or x.cover then x.author_name else coalesce(
          (select b.full_name from public.site_members m join public.profiles b on b.id = m.reports_to where m.site_id = p_site and m.user_id = x.author_id), ap.actor_name) end,
      'approved_by', ap.actor_name, 'approved_at', ap.at, 'approved_late', x.approved_late, 'cover', x.cover,
      'in_manager', case when x.level = 'area' then (select m.code from public.rollups m where m.site_id = p_site and m.level = 'manager' and m.status <> 'returned' and x.id = any (m.child_ids) limit 1) end,
      'waiting_on_me', (x.status in ('sent', 'verified') and private.reviews_rollup(x.id, v_me))
                       or (x.status = 'returned' and x.author_id = v_me))
      order by x.report_date desc, x.sent_at desc), '[]')
    from (select * from public.rollups x where x.site_id = p_site
            and (f ->> 'from' is null or x.report_date >= (f ->> 'from')::date) and (f ->> 'to' is null or x.report_date <= (f ->> 'to')::date)
            and (coalesce(f ->> 'level', '') = '' or x.level = f ->> 'level')
            and (x.author_id = v_me or (x.level = 'area' and x.author_id in (select private.team_of(p_site, v_me))) or private.can(p_site, 'review_area') or private.reviews_rollup(x.id, v_me)
                 or private.can(p_site, 'exec_dashboard') or private.can(p_site, 'send_back') or private.can(p_site, 'flag') or private.is_site_admin(p_site)
                 or (x.level = 'area' and private.can(p_site, 'manager_report')))
            order by x.report_date desc, x.sent_at desc limit least(coalesce((f ->> 'limit')::integer, 100), 300)) x
    left join lateral (select e.actor_name, e.at from public.rollup_events e where e.rollup_id = x.id and x.status = 'approved'
                         and e.action in ('approve', 'verify_approve', 'accept') order by e.at desc limit 1) ap on true);
end $$;

-- One combined report in full, with what I may do with it.
create or replace function public.get_rollup(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare x public.rollups; v_me uuid := (select auth.uid()); v_lang text; v_review boolean;
begin
  select * into x from public.rollups where id = p_id;
  if x.id is null or not private.is_member(x.site_id) then raise exception 'NOT_FOUND'; end if;
  select language into v_lang from public.profiles where id = v_me;
  v_review := private.reviews_rollup(x.id, v_me);   -- build 4.9: also while the engineer's manager is away
  return jsonb_build_object(
    'rollup', to_jsonb(x),
    'engineers', case when x.cover then (select coalesce(string_agg(distinct n, ', '), '') from unnest(x.location_ids) l, lateral (select private.location_engineers(l) n) q where n <> '') end,
    'figures', private.crew_figures(x.report_ids, v_lang),
    'children', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'title', c.title, 'author', c.author_name, 'status', c.status,
                   'figures', private.crew_figures(c.report_ids, v_lang)) order by c.title), '[]') from public.rollups c where c.id = any (x.child_ids)),
    -- build 4.6: crew reports in a manager report with no engineer's report, by place and its engineer
    'loose', (select coalesce(jsonb_agg(jsonb_build_object('location', z.name, 'engineer', private.location_engineers(z.location_id),
                   'figures', private.crew_figures(z.ids, v_lang)) order by z.sort_order), '[]')
              from (select r.location_id, l.name, l.sort_order, array_agg(r.id) ids from public.reports r join public.locations l on l.id = r.location_id
                    where x.level = 'manager' and r.id = any (x.report_ids)
                      and not exists (select 1 from public.rollups c where c.id = any (x.child_ids) and r.id = any (c.report_ids))
                    group by 1, 2, 3) z),
    'changed', exists (select 1 from unnest(x.report_ids) u left join public.reports r on r.id = u where r.id is null or r.updated_at > x.sent_at or r.status <> 'approved'),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('action', e.action, 'name', e.actor_name, 'role', e.actor_role, 'signature', e.signature,
                 'comment', e.comment, 'at', e.at) order by e.at), '[]') from public.rollup_events e where e.rollup_id = x.id),
    'comments', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'by', c.author_name, 'role', c.author_role, 'body', c.body,
                 'at', c.created_at, 'resolved', c.resolved_at is not null) order by c.created_at), '[]') from public.comments c where c.rollup_id = x.id),
    'can', jsonb_build_object(
      'verify', x.level = 'area' and x.status = 'sent' and v_review,
      'verify_approve', x.level = 'area' and x.status = 'sent' and v_review,
      'approve', x.level = 'area' and x.status = 'verified' and v_review,
      'return', x.level = 'area' and x.status in ('sent', 'verified', 'approved') and v_review,
      -- build 4.9: the project manager can also send back an approved engineer's report (not one inside an older manager report)
      'send_back', x.author_id <> v_me and private.can(x.site_id, 'send_back') and (
        (x.level = 'manager' and x.status = 'sent')
        or (x.level = 'area' and x.status = 'approved' and not v_review
            and not exists (select 1 from public.rollups m where m.level = 'manager' and m.status <> 'returned' and x.id = any (m.child_ids)))),
      -- build 3.4: the project manager accepts the manager report, so it does not stay "sent" for ever
      -- build 3.5: only the person the manager reports to (or, with no one set, anyone who may send it back)
      'accept', x.level = 'manager' and x.status = 'sent' and x.author_id <> v_me and private.can(x.site_id, 'send_back')
                and coalesce((select m.reports_to from public.site_members m join public.profiles p on p.id = m.reports_to and p.active
                              where m.site_id = x.site_id and m.user_id = x.author_id), v_me) = v_me,
      'flag', x.author_id <> v_me and private.can(x.site_id, 'flag'),
      'resend', x.author_id = v_me and (x.status in ('returned', 'sent') or (x.cover and x.status = 'approved')),
      'comment', true));
end $$;

-- Check a combined report: verify (no signature), approve (signed), return or send back (with a comment).
create or replace function public.review_rollup(p_id uuid, p_action text, p_signature text, p_comment text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare x public.rollups; v_can jsonb; v_me public.profiles; v_new text; v_due time; v_by timestamp;
begin
  select * into v_me from public.profiles where id = (select auth.uid()) and active;
  if v_me.id is null then raise exception 'INACTIVE'; end if;
  select * into x from public.rollups where id = p_id for update;
  if x.id is null then raise exception 'NOT_FOUND'; end if;
  v_can := public.get_rollup(p_id) -> 'can';
  p_comment := left(trim(coalesce(p_comment, '')), 1000);
  -- build 4.5: verify and approve an area report in one signed step
  if p_action = 'verify_approve' and (v_can ->> 'verify_approve')::boolean then perform private.check_signature(p_signature); v_new := 'approved';
  elsif p_action = 'verify' and (v_can ->> 'verify')::boolean then v_new := 'verified';
  elsif p_action = 'approve' and (v_can ->> 'approve')::boolean then perform private.check_signature(p_signature); v_new := 'approved';
  elsif p_action = 'accept' and (v_can ->> 'accept')::boolean then v_new := 'approved';
  elsif p_action in ('return', 'send_back') and (v_can ->> (case when p_action = 'return' then 'return' else 'send_back' end))::boolean then
    if p_comment = '' then raise exception 'COMMENT_NEEDED' using hint = 'Say what needs looking at.'; end if;
    v_new := 'returned';
    insert into public.comments (site_id, rollup_id, kind, author_id, author_name, author_role, body)
    values (x.site_id, x.id, 'send_back', v_me.id, v_me.full_name, v_me.role, p_comment);
  else
    raise exception 'NOT_ALLOWED';
  end if;
  -- build 4.9: approved after the site's approve-by time, though it was sent before it
  if v_new = 'approved' and x.level = 'area' then
    select manager_due_time into v_due from public.sites where id = x.site_id;
    v_by := x.report_date + v_due + case when v_due < '12:00' then interval '1 day' else interval '0' end;
  end if;
  update public.rollups set status = v_new, updated_at = now(),
    approved_late = v_by is not null and (now() at time zone 'Asia/Dubai') > v_by and (x.sent_at at time zone 'Asia/Dubai') <= v_by
      and not private.stopped(x.site_id, null, x.report_date)
  where id = x.id;
  insert into public.rollup_events (rollup_id, action, actor_id, actor_name, actor_role, signature, comment)
  values (x.id, p_action, v_me.id, v_me.full_name, v_me.role, case when p_action in ('approve', 'verify_approve') then p_signature end, p_comment);
  perform private.notify_rollup(x.id, case p_action when 'verify' then 'rollup_verified' when 'approve' then 'rollup_approved' when 'verify_approve' then 'rollup_approved' when 'accept' then 'rollup_approved'
    when 'return' then 'rollup_returned' else 'sent_back' end,
    -- build 4.9: a report the project manager sends back goes to the engineer, and the one who approved it is told
    array[x.author_id] || case when p_action = 'send_back' then coalesce((select array_agg(distinct e.actor_id) from public.rollup_events e
      where e.rollup_id = x.id and e.action in ('approve', 'verify_approve') and e.actor_id <> x.author_id), '{}') else '{}'::uuid[] end, p_comment);
  -- build 4.9: an approved engineer's report goes straight up; there is no second report to build
  if v_new = 'approved' and x.level = 'area' then
    perform private.notify_rollup(x.id, 'rollup_ready', private.rollup_upward(x.site_id, v_me.id));
  end if;
  return jsonb_build_object('id', x.id, 'status', v_new);
end $$;

-- A comment, question, answer or flag on a crew report or a combined report.
-- p: {report_id | rollup_id, kind, body}
create or replace function public.add_comment(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles; v_site uuid; v_kind text := coalesce(p ->> 'kind', 'comment'); v_rep uuid := nullif(p ->> 'report_id', '')::uuid;
  v_rol uuid := nullif(p ->> 'rollup_id', '')::uuid; v_id uuid; v_to uuid[]; v_body text := left(trim(coalesce(p ->> 'body', '')), 1000);
begin
  select * into v_me from public.profiles where id = (select auth.uid()) and active;
  if v_me.id is null then raise exception 'INACTIVE'; end if;
  if v_kind not in ('comment', 'question', 'answer', 'flag') then raise exception 'BAD_KIND'; end if;
  if v_body = '' then raise exception 'COMMENT_NEEDED'; end if;
  if v_rep is not null then
    if not private.can_see_report(v_rep) then raise exception 'NOT_FOUND'; end if;
    select site_id into v_site from public.reports where id = v_rep;
  elsif v_rol is not null then
    select site_id into v_site from public.rollups where id = v_rol;
    if v_site is null or not private.is_member(v_site) then raise exception 'NOT_FOUND'; end if;
  else raise exception 'NOT_FOUND'; end if;
  if v_kind = 'flag' and not private.can(v_site, 'flag') then raise exception 'NOT_ALLOWED'; end if;
  insert into public.comments (site_id, report_id, rollup_id, kind, author_id, author_name, author_role, body)
  values (v_site, v_rep, v_rol, v_kind, v_me.id, v_me.full_name, v_me.role, v_body) returning id into v_id;
  -- an answer closes the open questions and flags on the same report
  if v_kind = 'answer' then
    update public.comments set resolved_at = now() where resolved_at is null and kind in ('question', 'flag', 'send_back')
      and report_id is not distinct from v_rep and rollup_id is not distinct from v_rol;
  end if;
  -- who hears: the writer of the report, everyone who already wrote on it, and for a flag the project managers
  select coalesce(array_agg(distinct u), '{}') into v_to from (
    select author_id u from public.reports where id = v_rep
    union select author_id from public.rollups where id = v_rol
    union select actor_id from public.rollup_events where rollup_id = v_rol and action in ('approve', 'verify_approve')
    union select author_id from public.comments where report_id is not distinct from v_rep and rollup_id is not distinct from v_rol
    union select unnest(case when v_kind = 'flag' then private.members_with(v_site, 'send_back') else '{}'::uuid[] end)) z;
  if v_rol is not null then perform private.notify_rollup(v_rol, case when v_kind in ('flag', 'question', 'answer') then v_kind else 'comment' end, v_to, v_body);
  else
    insert into public.notifications (user_id, site_id, report_id, kind, report_code, location, actor_name, comment)
    select distinct u, v_site, v_rep, case when v_kind in ('flag', 'question', 'answer') then v_kind else 'comment' end,
      r.report_code, (select name from public.locations where id = r.location_id), v_me.full_name, left(v_body, 300)
    from unnest(v_to) u, public.reports r where r.id = v_rep and u <> v_me.id;
  end if;
  return v_id;
end $$;

create or replace function public.report_comments(p_report uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'by', c.author_name, 'role', c.author_role, 'body', c.body,
      'at', c.created_at, 'resolved', c.resolved_at is not null) order by c.created_at), '[]')
  from public.comments c where c.report_id = p_report and private.can_see_report(p_report)
$$;

-- ----------------------------------------------- my people (managers)
create or replace function public.my_team(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me uuid := (select auth.uid());
begin
  if not (private.can(p_site, 'manage_team') or private.is_site_admin(p_site)) then raise exception 'NOT_ALLOWED'; end if;
  return jsonb_build_object(
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'login_id', p.login_id, 'role', p.role, 'active', p.active,
        'reports_to', m.reports_to, 'reports_to_name', (select full_name from public.profiles where id = m.reports_to), 'away', m.away,
        'due_time', to_char(m.due_time, 'HH24:MI'),
        'overrides', (select coalesce(jsonb_object_agg(up.perm, up.allowed), '{}') from public.user_permissions up where up.user_id = p.id and up.site_id = p_site),
        'perms', (select jsonb_object_agg(k.key, private.user_can(p.id, p_site, k.key)) from public.permission_keys k)
      ) order by p.role, p.full_name), '[]')
      from public.site_members m join public.profiles p on p.id = m.user_id
      where m.site_id = p_site and m.user_id in (select private.team_of(p_site, v_me))),
    'can_assign', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'role', p.role) order by p.full_name), '[]')
      from public.profiles p where p.id = v_me or p.id in (select private.team_of(p_site, v_me))),
    'perm_keys', (select jsonb_agg(jsonb_build_object('key', key, 'label', label) order by sort_order) from public.permission_keys
                  where key in ('submit','view_location','edit_own','verify','approve','export','loc_dashboard','area_report','set_targets')));
end $$;

-- A manager changes someone under them: away, deadline, who they report to (inside the team), and ticks.
-- p: {away, due_time, reports_to, perms: {key: true|false|null}}
create or replace function public.team_update(p_site uuid, p_user uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare k text; v jsonb; v_to uuid := nullif(p ->> 'reports_to', '')::uuid;
begin
  if not ((private.can(p_site, 'manage_team') and private.in_my_team(p_site, p_user)) or private.is_site_admin(p_site)) then raise exception 'NOT_ALLOWED'; end if;
  if p ? 'reports_to' and v_to is not null and not private.is_site_admin(p_site)
     and v_to <> (select auth.uid()) and not private.in_my_team(p_site, v_to) then raise exception 'NOT_ALLOWED'; end if;
  perform private.set_member_extras(p_site, p_user, p);
  for k, v in select * from jsonb_each(coalesce(p -> 'perms', '{}')) loop
    if k not in ('submit','view_location','edit_own','verify','approve','export','loc_dashboard','area_report','set_targets') and not private.is_site_admin(p_site) then
      raise exception 'NOT_ALLOWED'; end if;
    if jsonb_typeof(v) = 'null' then delete from public.user_permissions where site_id = p_site and user_id = p_user and perm = k;
    else insert into public.user_permissions (site_id, user_id, perm, allowed) values (p_site, p_user, k, (v #>> '{}')::boolean)
         on conflict (site_id, user_id, perm) do update set allowed = excluded.allowed; end if;
  end loop;
  perform private.log(p_site, 'team_update', (select full_name from public.profiles where id = p_user));
end $$;

-- ----------------------------------------------- executive: all my sites
create or replace function public.portfolio(f jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_from date := (f ->> 'from')::date; v_to date := (f ->> 'to')::date;
begin
  if v_from is null or v_to is null or v_to < v_from or v_to - v_from > 400 then raise exception 'BAD_RANGE'; end if;
  return (select coalesce(jsonb_agg(z order by z ->> 'name'), '[]') from (
    select jsonb_build_object('id', s.id, 'code', s.code, 'name', s.name,
      'totals', private.crew_figures(coalesce((select array_agg(r.id) from public.reports r where r.site_id = s.id and r.report_date between v_from and v_to
                                               and r.status <> 'returned'), '{}'), 'en') -> 'totals',
      'locations', (select count(*) from public.locations l where l.site_id = s.id and l.active and private.report_expected(l.id, v_to)),
      'missing_today', (select count(*) from public.locations l where l.site_id = s.id and l.active and private.report_expected(l.id, v_to)
                          and not exists (select 1 from public.reports r where r.location_id = l.id and r.report_date = v_to)),
      'area_reports', (select count(*) from public.rollups x where x.site_id = s.id and x.level = 'area' and x.status = 'approved' and x.report_date between v_from and v_to),
      'open_flags', (select count(*) from public.comments c where c.site_id = s.id and c.kind in ('flag', 'question', 'send_back') and c.resolved_at is null)) z
    from public.sites s
    where s.active and s.deleted_at is null and private.is_member(s.id) and (private.can(s.id, 'all_sites') or private.can(s.id, 'exec_dashboard'))) q);
end $$;

-- ----------------------------------------------- targets
-- The target for one day: a daily target on its working days; a weekly target split over the working days left,
-- so what was not done earlier in the week is spread over the remaining days.
create or replace function private.target_for_day(t public.targets, d date)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare v_ws date := d - (extract(isodow from d)::integer - 1); v_done numeric; v_left integer; v_plan integer; v_open integer;
begin
  if d < t.start_date or (t.end_date is not null and d > t.end_date) or not (extract(isodow from d)::smallint = any (t.days)) then return 0; end if;
  if private.stopped(t.site_id, t.location_id, d) then return 0; end if;   -- build 3.5: nothing is due on a stopped day
  if t.period = 'day' then return t.quantity; end if;
  -- build 3.5: a weekly target shrinks by the share of its stopped days, so a stop never counts against the crew
  select count(*), count(*) filter (where not private.stopped(t.site_id, t.location_id, g::date)) into v_plan, v_open
  from generate_series(v_ws, v_ws + 6, interval '1 day') g
  where extract(isodow from g)::smallint = any (t.days) and g::date >= t.start_date and (t.end_date is null or g::date <= t.end_date);
  select coalesce(sum(private.plan_quantity(w)), 0) into v_done from public.report_work w join public.reports r on r.id = w.report_id
  where r.site_id = t.site_id and w.activity_id = t.activity_id and (t.location_id is null or r.location_id = t.location_id)
    and r.report_date >= greatest(v_ws, t.start_date) and r.report_date < d and r.status <> 'returned';
  select count(*) into v_left from generate_series(d, v_ws + 6, interval '1 day') g
  where extract(isodow from g)::smallint = any (t.days) and (t.end_date is null or g::date <= t.end_date)
    and not private.stopped(t.site_id, t.location_id, g::date);
  return greatest(0, round((t.quantity * v_open / greatest(v_plan, 1) - v_done) / greatest(v_left, 1), 2));
end $$;

-- The plain share of a target on one day, for a range of days: a weekly target split evenly over its working days that week.
create or replace function private.target_share(t public.targets, d date)
returns numeric language sql stable security definer set search_path = '' as $$
  select case when d < t.start_date or (t.end_date is not null and d > t.end_date) or not (extract(isodow from d)::smallint = any (t.days)) then 0
              when private.stopped(t.site_id, t.location_id, d) then 0
              when t.period = 'day' then t.quantity
              else t.quantity / greatest(1, (select count(*) from generate_series(d - (extract(isodow from d)::integer - 1), d - (extract(isodow from d)::integer - 1) + 6, interval '1 day') g
                     where extract(isodow from g)::smallint = any (t.days) and g::date >= t.start_date and (t.end_date is null or g::date <= t.end_date))) end
$$;

create or replace function public.targets(p_site uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'activity_id', t.activity_id, 'location_id', t.location_id, 'period', t.period,
      'quantity', t.quantity, 'days', to_jsonb(t.days), 'start_date', t.start_date, 'end_date', t.end_date, 'note', t.note, 'by', t.set_by_name,
      'activity', private.label(a.labels, a.key, (select language from public.profiles where id = (select auth.uid()))), 'unit', a.unit,
      'location', (select name from public.locations where id = t.location_id)) order by t.start_date desc), '[]')
  from public.targets t join public.activities a on a.id = t.activity_id
  where t.site_id = p_site and private.is_member(p_site)
    and (t.location_id in (select private.my_locations(p_site)) or (t.location_id is null and (private.is_site_admin(p_site) or private.can(p_site, 'all_locations'))))
$$;

create or replace function public.save_target(p_site uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid; v_days smallint[];
begin
  if not (private.can(p_site, 'set_targets') or private.is_site_admin(p_site)) then raise exception 'NOT_ALLOWED'; end if;
  if coalesce(nullif(p ->> 'quantity', '')::numeric, 0) <= 0 then raise exception 'BAD_QTY'; end if;
  if not exists (select 1 from public.activities where id = (p ->> 'activity_id')::uuid and (site_id is null or site_id = p_site)) then raise exception 'NOT_FOUND'; end if;
  if nullif(p ->> 'location_id', '') is not null and not exists (select 1 from public.locations where id = (p ->> 'location_id')::uuid and site_id = p_site) then raise exception 'NOT_FOUND'; end if;
  perform private.check_my_location(p_site, nullif(p ->> 'location_id', '')::uuid);
  if v_id is not null then perform private.check_my_location(p_site, (select location_id from public.targets where id = v_id and site_id = p_site)); end if;
  select coalesce(array_agg(distinct d::smallint order by d::smallint), '{}') into v_days from jsonb_array_elements_text(coalesce(p -> 'days', '[1,2,3,4,6,7]')) d where d::integer between 1 and 7;
  if cardinality(v_days) = 0 then raise exception 'PICK_DAYS'; end if;
  if nullif(p ->> 'end_date', '')::date < coalesce(nullif(p ->> 'start_date', '')::date, (now() at time zone 'Asia/Dubai')::date) then raise exception 'BAD_RANGE'; end if;
  if v_id is null then
    insert into public.targets (site_id, activity_id, location_id, period, quantity, days, start_date, end_date, note, set_by_name)
    values (p_site, (p ->> 'activity_id')::uuid, nullif(p ->> 'location_id', '')::uuid, coalesce(nullif(p ->> 'period', ''), 'day'), (p ->> 'quantity')::numeric, v_days,
            coalesce(nullif(p ->> 'start_date', '')::date, (now() at time zone 'Asia/Dubai')::date), nullif(p ->> 'end_date', '')::date,
            left(coalesce(p ->> 'note', ''), 300), (select full_name from public.profiles where id = (select auth.uid())))
    returning id into v_id;
  else
    update public.targets set activity_id = (p ->> 'activity_id')::uuid, location_id = nullif(p ->> 'location_id', '')::uuid, period = coalesce(nullif(p ->> 'period', ''), period),
      quantity = (p ->> 'quantity')::numeric, days = v_days, start_date = coalesce(nullif(p ->> 'start_date', '')::date, start_date), end_date = nullif(p ->> 'end_date', '')::date,
      note = left(coalesce(p ->> 'note', ''), 300), set_by_name = (select full_name from public.profiles where id = (select auth.uid())), updated_at = now()
    where id = v_id and site_id = p_site;
    if not found then raise exception 'NOT_FOUND'; end if;
  end if;
  return v_id;
exception when check_violation then raise exception 'BAD_PERIOD';
end $$;

create or replace function public.delete_target(p_site uuid, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (private.can(p_site, 'set_targets') or private.is_site_admin(p_site)) then raise exception 'NOT_ALLOWED'; end if;
  if not exists (select 1 from public.targets where id = p_id and site_id = p_site) then raise exception 'NOT_FOUND'; end if;
  perform private.check_my_location(p_site, (select location_id from public.targets where id = p_id));
  delete from public.targets where id = p_id and site_id = p_site;
end $$;

-- Target against actual for a range of days (one day for Home and the report form), in my locations.
create or replace function public.target_progress(p_site uuid, p_from date, p_to date, p_location uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_lang text;
begin
  if not private.is_member(p_site) then raise exception 'NOT_ON_SITE'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'BAD_RANGE'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  return (select coalesce(jsonb_agg(z order by z ->> 'activity'), '[]') from (
    select jsonb_build_object('id', t.id, 'activity_id', t.activity_id, 'activity', private.label(a.labels, a.key, v_lang), 'unit', a.unit,
      'location_id', t.location_id, 'location', coalesce((select name from public.locations where id = t.location_id), ''), 'period', t.period, 'quantity', t.quantity,
      -- one day: what is left of the week spread over the days left; a range: the even share of each day
      'target', (select round(sum(case when p_from = p_to then private.target_for_day(t, g::date) else private.target_share(t, g::date) end), 2)
                 from generate_series(p_from, p_to, interval '1 day') g),
      'actual', (select round(coalesce(sum(private.plan_quantity(w)), 0), 2) from public.report_work w join public.reports r on r.id = w.report_id
                 where r.site_id = p_site and w.activity_id = t.activity_id and (t.location_id is null or r.location_id = t.location_id)
                   and r.report_date between p_from and p_to and r.status <> 'returned')) z
    from public.targets t join public.activities a on a.id = t.activity_id
    where t.site_id = p_site and t.start_date <= p_to and (t.end_date is null or t.end_date >= p_from)
      and (p_location is null or t.location_id is null or t.location_id = p_location)
      and (t.location_id is null or t.location_id in (select private.my_locations(p_site)) or private.can(p_site, 'all_locations'))) q
    where (z ->> 'target')::numeric > 0 or (z ->> 'actual')::numeric > 0);
end $$;

-- ----------------------------------------------- labour cost
create or replace function public.labour_rates(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.can(p_site, 'see_costs') or private.is_site_admin(p_site)) then raise exception 'NOT_ALLOWED'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'trade_id', trade_id, 'agency_id', agency_id, 'rate', rate, 'from', valid_from)
            order by agency_id nulls first, trade_id, valid_from), '[]') from public.labour_rates where site_id = p_site);
end $$;

-- build 3.6: who may set rates; the last day a QS signed a man-hours statement for a contractor (or for all)
create or replace function private.can_set_rates(p_site uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_site_admin(p_site) or private.can(p_site, 'set_rates')   -- build 4.0: the QS sets rates
$$;
-- build 4.7: does the site use the QS screen? While it is off, signed statements do not lock the rates.
create or replace function private.qs_on(p_site uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select qs_screen from public.sites where id = p_site), false)
$$;
revoke execute on function private.qs_on(uuid) from public, anon, authenticated;
create or replace function private.rates_signed_until(p_site uuid, p_agency uuid)
returns date language sql stable security definer set search_path = '' as $$
  select max(to_date) from public.qs_signoffs where private.qs_on(p_site) and site_id = p_site and kind = 'manhours' and (agency_id is null or p_agency is null or agency_id = p_agency)
$$;

-- p: {trade_id, agency_id (null = every contractor), rate (empty = remove the rate starting that day), from (start date)}
-- build 3.6: a new rate starts on a date and never changes a month a QS has signed. With no start date, the
-- first rate for a trade covers every day; a change starts today.
create or replace function public.admin_save_rate(p_site uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_ag uuid := nullif(p ->> 'agency_id', '')::uuid; v_rate numeric := nullif(p ->> 'rate', '')::numeric;
  v_tr uuid := (p ->> 'trade_id')::uuid; v_from date := nullif(p ->> 'from', '')::date; v_lock date;
begin
  if not private.can_set_rates(p_site) then raise exception 'NOT_ALLOWED'; end if;
  if not exists (select 1 from public.trades where id = v_tr and (site_id is null or site_id = p_site)) then raise exception 'NOT_FOUND'; end if;
  if v_ag is not null and not exists (select 1 from public.agencies where id = v_ag and site_id = p_site) then raise exception 'NOT_FOUND'; end if;
  if v_from is null then
    v_from := case when exists (select 1 from public.labour_rates where site_id = p_site and trade_id = v_tr and agency_id is not distinct from v_ag)
                   then (now() at time zone 'Asia/Dubai')::date else '2000-01-01'::date end;
  end if;
  v_lock := private.rates_signed_until(p_site, v_ag);
  -- no date given: start after the last signed month, so signed figures never move
  if p ->> 'from' is null and v_lock is not null and v_from <= v_lock then v_from := v_lock + 1; end if;
  if v_lock is not null and v_from <= v_lock then
    raise exception 'RATE_SIGNED' using hint = 'The QS signed man-hours up to ' || to_char(v_lock, 'DD Mon YYYY') || '. Pick a start date after that.';
  end if;
  delete from public.labour_rates where site_id = p_site and trade_id = v_tr and agency_id is not distinct from v_ag and valid_from = v_from;
  if v_rate is not null then
    if v_rate <= 0 or v_rate >= 10000 then raise exception 'BAD_RATE'; end if;
    insert into public.labour_rates (site_id, trade_id, agency_id, rate, valid_from) values (p_site, v_tr, v_ag, v_rate, v_from);
  end if;
  perform private.log(p_site, 'rate_set', coalesce((select name from public.agencies where id = v_ag), 'all contractors') || ' · ' ||
    coalesce((select key from public.trades where id = v_tr), '') || ' · ' || coalesce(v_rate::text, 'removed') || ' from ' || v_from);
end $$;

-- build 3.6: the rate for a trade on a day: the contractor's own rate in force that day, else the general one.
create or replace function private.rate_on(p_site uuid, p_trade uuid, p_agency uuid, p_date date)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select rate from public.labour_rates where site_id = p_site and trade_id = p_trade and p_agency is not null and agency_id = p_agency and valid_from <= p_date order by valid_from desc limit 1),
    (select rate from public.labour_rates where site_id = p_site and trade_id = p_trade and agency_id is null and valid_from <= p_date order by valid_from desc limit 1))
$$;

-- build 3.8: subcontractors are paid for the work they do, not by the hour: quantity done x their unit rate for
-- that activity (per m², kg, ...), with a start date like the other rates.
create table if not exists public.sub_rates (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  agency_id uuid not null references public.agencies (id) on delete cascade,
  activity_id uuid not null references public.activities (id) on delete cascade,
  rate numeric(12,2) not null check (rate > 0 and rate < 1000000),
  valid_from date not null default '2000-01-01',
  unique (site_id, agency_id, activity_id, valid_from)
);
alter table public.sub_rates enable row level security;
revoke all on public.sub_rates from anon, authenticated;
grant all on public.sub_rates to service_role;
grant select on public.sub_rates to authenticated;
drop policy if exists sel on public.sub_rates;
create policy sel on public.sub_rates for select to authenticated using (private.can(site_id, 'see_costs') or private.is_site_admin(site_id));

create or replace function private.sub_rate_on(p_site uuid, p_agency uuid, p_activity uuid, p_date date)
returns numeric language sql stable security definer set search_path = '' as $$
  select rate from public.sub_rates where site_id = p_site and agency_id = p_agency and activity_id = p_activity and valid_from <= p_date
  order by valid_from desc limit 1
$$;

alter table public.trades add column if not exists plant boolean not null default false;   -- build 3.7 (needed here by build 3.9)
-- Cost of a set of reports: each trade's workers x hours x rate (the contractor's own rate, else the trade's).
create or replace function private.report_costs(p_ids uuid[])
returns table (report_id uuid, cost numeric, manhours numeric, missing integer)
language sql stable security definer set search_path = '' as $$
  -- build 3.4: overtime hours are paid at the site's overtime factor (1.25 by default)
  -- build 3.8: a subcontractor's report costs its quantities x the subcontractor's unit rates, never hours x rate;
  -- "missing" then counts work lines with no unit rate
  select r.id,
         case when g.kind = 'sub' then max(sw.cost) else sum(rl.workers * private.pay_h(r.id, rl.trade_id) * rr.rate) end,
         sum(rl.workers * (r.normal_hours + r.ot_hours + private.late_h(r.id, rl.trade_id))),
         (case when g.kind = 'sub' then max(sw.missing) else count(*) filter (where rr.rate is null) end)::integer
  from public.reports r join public.sites s on s.id = r.site_id join public.report_labour rl on rl.report_id = r.id
  join public.trades tr on tr.id = rl.trade_id
  left join public.agencies g on g.id = r.agency_id
  cross join lateral (select case when g.kind = 'sub' then null else private.rate_on(r.site_id, rl.trade_id, r.agency_id, r.report_date) end rate) rr
  cross join lateral (select sum(w.quantity * x.rate) cost, count(*) filter (where x.rate is null) missing
                      from public.report_work w cross join lateral (select private.sub_rate_on(r.site_id, r.agency_id, w.activity_id, r.report_date) rate) x
                      where w.report_id = r.id and g.kind = 'sub') sw
  -- build 3.9: operators, riggers, flagmen and signalmen on a crew report are plant cost, never the crew's labour cost
  where r.id = any (p_ids) and not tr.plant group by r.id, g.kind
$$;
-- build 3.9: the plant crew a foreman listed on his crew report (when the plant team does not log machines):
-- their hours x rate is plant cost. A subcontractor's own operators are inside its unit rates.
create or replace function private.report_plant_crew(p_ids uuid[])
returns table (report_id uuid, cost numeric, manhours numeric, missing integer)
language sql stable security definer set search_path = '' as $$
  select r.id, sum(rl.workers * private.pay_h(r.id, rl.trade_id) * rr.rate), sum(rl.workers * (r.normal_hours + r.ot_hours + private.late_h(r.id, rl.trade_id))),
         count(*) filter (where rr.rate is null)::integer
  from public.reports r join public.sites s on s.id = r.site_id join public.report_labour rl on rl.report_id = r.id
  join public.trades tr on tr.id = rl.trade_id and tr.plant
  left join public.agencies g on g.id = r.agency_id
  cross join lateral (select private.rate_on(r.site_id, rl.trade_id, r.agency_id, r.report_date) rate) rr
  where r.id = any (p_ids) and g.kind is distinct from 'sub' and rl.workers > 0 group by r.id
$$;
revoke execute on function private.report_plant_crew(uuid[]) from public, anon, authenticated;

-- build 4.3: what one man-hour of a trade cost on a report (null for subcontractors and missing rates)
create or replace function private.trade_mh_cost(p_report uuid, p_trade uuid)
returns numeric language plpgsql stable security definer set search_path = '' as $$
begin
  if p_trade is null then return null; end if;
  return (select private.rate_on(r.site_id, p_trade, r.agency_id, r.report_date) * private.pay_h(r.id, p_trade)
                 / nullif(r.normal_hours + r.ot_hours + private.late_h(r.id, p_trade), 0)
          from public.reports r left join public.agencies g on g.id = r.agency_id
          where r.id = p_report and g.kind is distinct from 'sub');
end $$;
revoke execute on function private.trade_mh_cost(uuid, uuid) from public, anon, authenticated;
-- build 4.3: idle time of each report, costed at the idle trade's own rate (the crew's average when no trade)
create or replace function private.idle_costs(p_ids uuid[])
returns table (report_id uuid, manhours numeric, cost numeric)
language sql stable security definer set search_path = '' as $$
  select ri.report_id, sum(ri.workers * ri.hours),
         sum(ri.workers * ri.hours * coalesce(private.trade_mh_cost(ri.report_id, ri.trade_id), c.cost / nullif(c.manhours, 0)))
  from public.report_idle ri join private.report_costs(p_ids) c on c.report_id = ri.report_id
  where ri.report_id = any (p_ids) group by 1
$$;
revoke execute on function private.idle_costs(uuid[]) from public, anon, authenticated;

-- build 4.4: the labour cost of each work line (not subcontractors). A line that says which trades did it costs
-- their workers x hours x that trade's man-hour cost; the other lines share what is left of the report's cost
-- (after idle time and those lines) by man-hours.
create or replace function private.work_costs(p_ids uuid[])
returns table (work_id uuid, cost numeric)
language sql stable security definer set search_path = '' as $$
  with c as (select * from private.report_costs(p_ids)),
  ic as (select * from private.idle_costs(p_ids)),
  w as (select w.id, w.report_id, w.workers * coalesce(w.hours, r.normal_hours + r.ot_hours) mh,
               (select case when count(*) > 0 and bool_and(k.v is not null) then sum(k.v) end
                from jsonb_array_elements(w.trades) y
                cross join lateral (select (y ->> 'workers')::integer * coalesce((y ->> 'hours')::numeric, w.hours, r.normal_hours + r.ot_hours) * private.trade_mh_cost(r.id, (y ->> 'trade_id')::uuid) v) k) own
        from public.report_work w join public.reports r on r.id = w.report_id left join public.agencies g on g.id = r.agency_id
        where w.report_id = any (p_ids) and g.kind is distinct from 'sub'
          and r.incomplete is not true),   -- build 4.8: an incomplete report's cost waits, not booked to any activity
  pool as (select c.report_id, (c.cost - coalesce(ic.cost, 0) - coalesce(sum(w.own), 0))
                    / nullif(c.manhours - coalesce(ic.manhours, 0) - coalesce(sum(w.mh) filter (where w.own is not null), 0), 0) rate
           from c left join ic on ic.report_id = c.report_id left join w on w.report_id = c.report_id
           group by c.report_id, c.cost, c.manhours, ic.cost, ic.manhours)
  select w.id, coalesce(w.own, w.mh * pool.rate) from w join pool on pool.report_id = w.report_id
$$;
revoke execute on function private.work_costs(uuid[]) from public, anon, authenticated;

-- Labour cost and cost per unit of work, same filters as the dashboard (from, to, locations).
create or replace function public.cost_summary(p_site uuid, f jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[]; v_lang text; v_plocs uuid[];
begin
  if not private.can(p_site, 'see_costs') then raise exception 'NOT_ALLOWED'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  select coalesce(array_agg(r.id), '{}') into v_ids from public.reports r
  where r.site_id = p_site and r.report_date between (f ->> 'from')::date and (f ->> 'to')::date and r.status <> 'returned'
    and r.location_id in (select private.my_locations(p_site))
    and (coalesce(jsonb_array_length(f -> 'locations'), 0) = 0 or r.location_id in (select (jsonb_array_elements_text(f -> 'locations'))::uuid))
    and (not coalesce((f ->> 'approved_only')::boolean, false) or r.status = 'approved');
  select coalesce(array_agg(x), '{}') into v_plocs from private.my_locations(p_site) x
  where coalesce(jsonb_array_length(f -> 'locations'), 0) = 0 or x in (select (jsonb_array_elements_text(f -> 'locations'))::uuid);
  return (with c as (select * from private.report_costs(v_ids)),
    pl_lines as (select * from private.plant_lines(p_site, (f ->> 'from')::date, (f ->> 'to')::date, v_plocs)
                 where (not coalesce((f ->> 'approved_only')::boolean, false) or status in ('approved', 'stopped'))
                   and coalesce(jsonb_array_length(f -> 'locations'), 0) = 0),   -- build 3.9: plant is for the whole site
    -- build 3.8: a subcontractor's work line costs its quantity x unit rate; everyone else shares the report's cost by man-hours
    lines as (select w.activity_id, r.agency_id, w.quantity, case when g.kind = 'sub' or r.incomplete is not true then w.quantity end cq,
                     case when g.kind = 'sub' then w.quantity * private.sub_rate_on(r.site_id, r.agency_id, w.activity_id, r.report_date)
                          else wc.cost end cost
              from public.report_work w join public.reports r on r.id = w.report_id left join public.agencies g on g.id = r.agency_id
              join c on c.report_id = r.id left join private.work_costs(v_ids) wc on wc.work_id = w.id where w.report_id = any (v_ids)),
    hc as (select c.* from c join public.reports r on r.id = c.report_id left join public.agencies g on g.id = r.agency_id where g.kind is distinct from 'sub'),
    -- build 3.9: plant crew on crew reports, charged as plant cost to the report's activities by man-hours
    pc as (select * from private.report_plant_crew(v_ids)),
    pcl as (select w.activity_id, w.workers * coalesce(w.hours, r.normal_hours + r.ot_hours) * (pc.cost / nullif(wm.mh, 0)) cost
            from pc join public.reports r on r.id = pc.report_id join public.report_work w on w.report_id = r.id
            cross join lateral (select sum(w2.workers * coalesce(w2.hours, r.normal_hours + r.ot_hours)) mh from public.report_work w2 where w2.report_id = r.id) wm),
    plc as (select coalesce((select sum(machine_cost + idle_cost + crew_cost + crew_idle_cost) from pl_lines), 0) + coalesce((select sum(cost) from pc), 0) total)
    select jsonb_build_object(
      'total', round(coalesce((select sum(cost) from c), 0), 2),
      'manhours', coalesce((select sum(manhours) from c), 0),
      'per_mh', (select round(sum(cost) / nullif(sum(manhours) filter (where cost is not null), 0), 2) from hc),
      'sub_cost', round(coalesce((select sum(cost) from c) - (select coalesce(sum(cost), 0) from hc), 0), 2),
      'missing_rates', coalesce((select sum(missing) from c), 0),
      'ot_factor', (select ot_factor from public.sites where id = p_site), 'offday_factor', (select offday_factor from public.sites where id = p_site),
      -- build 3.4: crew time not booked to any activity (idle time included), so the table adds up to the total
      'unbooked', round(coalesce((select sum(cost) from c), 0) - coalesce((select sum(cost) from lines), 0), 2),
      'unbooked_mh', coalesce((select sum(manhours) from c), 0) - coalesce((select sum(w.workers * coalesce(w.hours, r.normal_hours + r.ot_hours))
                       from public.report_work w join public.reports r on r.id = w.report_id where w.report_id = any (v_ids) and r.incomplete is not true), 0),
      -- build 4.0: cost per unit is labour only. Plant is a site total (machine hours x rate), not split over activities.
      'by_activity', (select coalesce(jsonb_agg(jsonb_build_object('label', private.label(a.labels, a.key, v_lang), 'unit', a.unit, 'quantity', round(coalesce(z.q, 0), 2),
            'contractor', coalesce(g.name, '—'), 'kind', g.kind,   -- build 4.5: per contractor
            'cost', round(z.c, 2), 'per_unit', case when z.cq > 0 and z.c is not null then round(z.c / z.cq, 2) end) order by coalesce(z.c, 0) desc), '[]')
          from (select activity_id, agency_id, sum(quantity) q, sum(cq) cq, sum(cost) c from lines group by 1, 2) z
          join public.activities a on a.id = z.activity_id left join public.agencies g on g.id = z.agency_id),
      'plant', jsonb_build_object('cost', round((select total from plc), 2),
          'idle_loss', round(coalesce((select sum(idle_cost + crew_idle_cost) from pl_lines), 0), 2),
          'crew_on_reports', round(coalesce((select sum(cost) from pc), 0), 2),
          'missing_rates', (select count(*) from pl_lines where missing_rate) + coalesce((select sum(missing) from pc), 0)),
      'site_total', round(coalesce((select sum(cost) from c), 0) + (select total from plc), 2),
      'plant_site_only', coalesce(jsonb_array_length(f -> 'locations'), 0) > 0,
      'by_contractor', (select coalesce(jsonb_agg(jsonb_build_object('name', coalesce(g.name, '—'), 'kind', g.kind, 'cost', round(z.c, 2), 'manhours', z.mh) order by z.c desc nulls last), '[]')
          from (select r.agency_id, sum(c.cost) c, sum(c.manhours) mh from c join public.reports r on r.id = c.report_id group by 1) z left join public.agencies g on g.id = z.agency_id)));
end $$;

-- ----------------------------------------------- weekly and monthly summary
-- Like the daily summary, for any range, with the same length of time before it for comparison.
create or replace function public.period_summary(p_site uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_all boolean; v_ids uuid[]; v_prev uuid[]; v_len integer := p_to - p_from + 1; v_lang text;
begin
  if not private.can(p_site, 'loc_dashboard') and not private.can(p_site, 'exec_dashboard') then raise exception 'NOT_ALLOWED_DASHBOARD'; end if;
  if p_to < p_from or v_len > 400 then raise exception 'BAD_RANGE'; end if;
  v_all := private.can(p_site, 'exec_dashboard');
  select language into v_lang from public.profiles where id = (select auth.uid());
  select coalesce(array_agg(r.id), '{}') into v_ids from public.reports r
  where r.site_id = p_site and r.report_date between p_from and p_to and r.status <> 'returned' and r.location_id in (select private.my_locations(p_site));
  select coalesce(array_agg(r.id), '{}') into v_prev from public.reports r
  where r.site_id = p_site and r.report_date between p_from - v_len and p_from - 1 and r.status <> 'returned' and r.location_id in (select private.my_locations(p_site));
  return jsonb_build_object('from', p_from, 'to', p_to, 'scope', case when v_all then 'site' else 'mine' end,
    'now', private.crew_figures(v_ids, v_lang), 'before', private.crew_figures(v_prev, v_lang) -> 'totals',
    -- build 4.0: per contractor and trade, and who made the summary from how many reports
    'contractors', private.contractor_table(v_ids, v_lang),
    'made', jsonb_build_object('by', (select full_name from public.profiles where id = (select auth.uid())), 'at', now(), 'reports', cardinality(v_ids),
                               'approved', (select count(*) from public.reports where id = any (v_ids) and status = 'approved')),
    'by_location', (select coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'reports', (z.f -> 'totals' ->> 'reports')::integer,
          'workers', (z.f -> 'totals' ->> 'workers')::numeric, 'manhours', (z.f -> 'totals' ->> 'manhours')::numeric, 'lost', (z.f -> 'totals' ->> 'lost')::numeric,
          'eff', z.f -> 'totals' -> 'eff', 'incomplete', z.f -> 'totals' -> 'incomplete') order by l.sort_order, l.code), '[]')
        from public.locations l cross join lateral (select private.crew_figures(coalesce((select array_agg(id) from public.reports where id = any (v_ids) and location_id = l.id), '{}'), v_lang) f) z
        where l.site_id = p_site and l.active and l.id in (select private.my_locations(p_site))),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('date', g::date,
          'workers', (select coalesce(sum(workers), 0) from public.reports where id = any (v_ids) and report_date = g::date),
          'eff', (select case when sum(spent) > 0 then round(sum(earned) / sum(spent), 4) end from private.work_lines(
                   coalesce((select array_agg(id) from public.reports where id = any (v_ids) and report_date = g::date), '{}')))) order by g), '[]')
        from generate_series(p_from, p_to, interval '1 day') g),
    'targets', public.target_progress(p_site, p_from, p_to, null),
    'stops', private.stops_in(p_site, case when v_all then null else (select coalesce(array_agg(l), '{}') from private.my_locations(p_site) l) end, p_from, p_to),
    'missing_days', (select count(*) from generate_series(p_from, least(p_to, (now() at time zone 'Asia/Dubai')::date), interval '1 day') g, public.locations l
                     where l.site_id = p_site and l.active and l.id in (select private.my_locations(p_site)) and private.report_expected(l.id, g::date)
                       and not exists (select 1 from public.reports r where r.location_id = l.id and r.report_date = g::date)));
end $$;

-- ----------------------------------------------- build 4.8: company report
-- One page on the workers for a day, a week or a month: how much of the expected work was done, activity by activity,
-- the hours lost and why, and the reports to follow up. p_kind: direct (our own workers; a report that names no
-- contractor counts as direct), or, when the site setting is on, sub (subcontractors) or all.
-- p_agency: one contractor alone (setting on as well).
create or replace function public.labour_report(p_site uuid, p_from date, p_to date, p_kind text default 'direct', p_agency uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[]; v_prev uuid[]; v_lang text; v_pf date; v_pt date; v_last date := least(p_to, (now() at time zone 'Asia/Dubai')::date);
  v_open boolean := coalesce((select report_all_labour from public.sites where id = p_site), false);
begin
  if not private.can(p_site, 'loc_dashboard') and not private.can(p_site, 'exec_dashboard') then raise exception 'NOT_ALLOWED_DASHBOARD'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then raise exception 'BAD_RANGE'; end if;
  if p_kind is null or p_kind not in ('direct', 'sub', 'all') or ((p_kind <> 'direct' or p_agency is not null) and not v_open) then raise exception 'NOT_ALLOWED'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  -- the period before: the calendar month before a whole month, else as many days
  v_pt := p_from - 1;
  v_pf := case when p_from = date_trunc('month', p_from)::date and p_to = (date_trunc('month', p_from) + interval '1 month - 1 day')::date
               then date_trunc('month', v_pt)::date else p_from - (p_to - p_from + 1) end;
  select coalesce(array_agg(r.id) filter (where r.report_date >= p_from), '{}'), coalesce(array_agg(r.id) filter (where r.report_date < p_from), '{}')
    into v_ids, v_prev
  from public.reports r left join public.agencies g on g.id = r.agency_id
  where r.site_id = p_site and r.report_date between v_pf and p_to and r.status <> 'returned' and (case when p_agency is not null then r.agency_id = p_agency else p_kind = 'all' or coalesce(g.kind, 'direct') = p_kind end)
    and r.location_id in (select private.my_locations(p_site));
  return (with wl as (select * from private.work_lines(v_ids)),
    rep as (select r.*, l.name loc, l.sort_order lso from public.reports r join public.locations l on l.id = r.location_id where r.id = any (v_ids)),
    idle as (select ri.reason_id, sum(ri.workers * ri.hours) h from public.report_idle ri where ri.report_id = any (v_ids) group by 1),
    act as (select activity_id, count(rate) = 0 no_norm, sum(workers) wk, sum(quantity) q, sum(target) tg, sum(earned) e, sum(spent) s,
              sum(quantity) filter (where rate is not null and spent is null) oq,
              sum(quantity) filter (where quantity is not null and workers > 0) pq, sum(workers) filter (where quantity is not null) pw
            from wl group by 1)
    select jsonb_build_object('from', p_from, 'to', p_to, 'kind', p_kind, 'agency_id', p_agency, 'agency', (select name from public.agencies where id = p_agency and site_id = p_site),
      'choose', v_open, 'contractors', case when v_open then (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'kind', kind) order by array_position(array['direct', 'sub', 'supply'], kind), name), '[]')
            from public.agencies where site_id = p_site and kind <> 'plant' and (active or id in (select agency_id from rep))) end,
      'scope', case when private.can(p_site, 'exec_dashboard') then 'site' else 'mine' end,
      'totals', (select jsonb_build_object('reports', count(*), 'approved', count(*) filter (where status = 'approved'), 'days', count(distinct report_date),
            'workers', coalesce(sum(workers), 0), 'manhours', coalesce(sum(paid_mh), 0),
            'work_mh', coalesce((select sum(workers * hours) from wl), 0), 'lost', coalesce((select sum(h) from idle), 0),
            'eff', (select case when sum(spent) > 0 then round(sum(earned) / sum(spent), 4) end from wl)) from rep),
      'before', jsonb_build_object('from', v_pf, 'to', v_pt, 'eff', (select case when sum(spent) > 0 then round(sum(earned) / sum(spent), 4) end from private.work_lines(v_prev))),
      'activities', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'key', a.key, 'label', private.label(a.labels, a.key, v_lang), 'unit', a.unit,
            'workers', act.wk, 'quantity', act.q, 'target', round(act.tg, 1), 'open_qty', act.oq, 'per_worker', round(act.pq / nullif(act.pw, 0), 2),
            'eff', case when act.s > 0 then round(act.e / act.s, 4) end, 'no_norm', act.no_norm)
            order by act.no_norm, act.e / nullif(act.s, 0) nulls last, a.sort_order), '[]') from act join public.activities a on a.id = act.activity_id),
      -- every company side by side, when more than one is asked for
      'by_contractor', case when p_agency is null and p_kind <> 'direct' then (select coalesce(jsonb_agg(jsonb_build_object('id', z.agency_id, 'name', coalesce(g.name, '—'), 'kind', g.kind,
            'reports', z.n, 'workers', z.wk, 'manhours', z.mh, 'lost', z.lost, 'eff', z.eff, 'incomplete', z.inc) order by z.wk desc, g.name), '[]')
            from (select rep.agency_id, count(*) n, sum(rep.workers) wk, sum(rep.paid_mh) mh, count(*) filter (where rep.incomplete) inc,
                    coalesce(sum((select sum(ri.workers * ri.hours) from public.report_idle ri where ri.report_id = rep.id)), 0) lost,
                    (select case when sum(wl.spent) > 0 then round(sum(wl.earned) / sum(wl.spent), 4) end from wl join public.reports r2 on r2.id = wl.report_id
                      where r2.agency_id is not distinct from rep.agency_id) eff
                  from rep group by 1) z left join public.agencies g on g.id = z.agency_id) end,
      'lost_by', (select coalesce(jsonb_agg(jsonb_build_object('key', i.key, 'label', coalesce(private.label(i.labels, i.key, v_lang), '—'), 'hours', idle.h) order by idle.h desc), '[]')
            from idle left join public.idle_reasons i on i.id = idle.reason_id where idle.h > 0),
      'incomplete', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', report_code, 'date', report_date, 'location', loc, 'floor', floor, 'author', author_name, 'gaps', gaps)
            order by report_date, lso, report_code), '[]') from rep where coalesce(gaps, '[]') <> '[]'),
      'returned', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'code', r.report_code, 'date', r.report_date, 'location', l.name, 'floor', r.floor, 'author', r.author_name)
            order by r.report_date, l.sort_order, r.report_code), '[]')
            from public.reports r join public.locations l on l.id = r.location_id left join public.agencies g on g.id = r.agency_id
            where r.site_id = p_site and r.report_date between p_from and p_to and r.status = 'returned' and (case when p_agency is not null then r.agency_id = p_agency else p_kind = 'all' or coalesce(g.kind, 'direct') = p_kind end)
              and r.location_id in (select private.my_locations(p_site))),
      'missing', case when p_agency is not null or p_kind = 'sub' then '[]'::jsonb else (select coalesce(jsonb_agg(jsonb_build_object('location', z.name, 'dates', z.ds) order by z.so, z.code), '[]')
            from (select l.name, l.code, l.sort_order so, jsonb_agg(d::date order by d) ds
                  from public.locations l cross join generate_series(p_from, v_last, interval '1 day') d
                  where l.site_id = p_site and l.active and l.id in (select private.my_locations(p_site)) and private.report_expected(l.id, d::date)
                    and not exists (select 1 from public.reports r where r.location_id = l.id and r.report_date = d::date)
                  group by l.id, l.name, l.code, l.sort_order) z) end,
      'made', jsonb_build_object('by', (select full_name from public.profiles where id = (select auth.uid())), 'at', now(), 'reports', cardinality(v_ids),
                                 'approved', (select count(*) from rep where status = 'approved'))));
end $$;

-- ----------------------------------------------- build 5.2: the dashboard for project managers and executives
-- What dashboard() does not give: the reports with their remarks and photos, what to follow up, the hours lost place
-- by place, the period before, and efficiency month by month. Read only, whole site, needs the executive dashboard tick.
-- f: the same filters as dashboard(), plus prev_from and prev_to (the period to compare with; for one day the last day
-- with reports is used). A subcontractor is picked with agency_id, like any other company.
create or replace function private.board_reports(p_site uuid, p_locs uuid[], f jsonb, p_from date, p_to date)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(r.id), '{}') from public.reports r
  where r.site_id = p_site and r.location_id = any (p_locs) and r.report_date between p_from and p_to and r.status <> 'returned'
    and (coalesce(f ->> 'shift', '') = '' or r.shift = f ->> 'shift')
    and (coalesce(f ->> 'agency_id', '') = '' or r.agency_id = (f ->> 'agency_id')::uuid)
    and (not coalesce((f ->> 'approved_only')::boolean, false) or r.status = 'approved')
    and (coalesce(f ->> 'activity_id', '') = '' or exists (select 1 from public.report_work w where w.report_id = r.id and w.activity_id = (f ->> 'activity_id')::uuid))
    and (coalesce(f ->> 'trade_id', '') = '' or exists (select 1 from public.report_labour rl where rl.report_id = r.id and rl.trade_id = (f ->> 'trade_id')::uuid))
$$;
-- The work lines of those reports that the activity and trade filters keep (the same rule as in dashboard()).
create or replace function private.board_lines(p_ids uuid[], f jsonb)
returns table (report_id uuid, activity_id uuid, earned numeric, spent numeric) language sql stable security definer set search_path = '' as $$
  select wl.report_id, wl.activity_id, wl.earned, wl.spent
  from private.work_lines(p_ids) wl join public.activities a on a.id = wl.activity_id
  where (coalesce(f ->> 'activity_id', '') = '' or wl.activity_id = (f ->> 'activity_id')::uuid)
    and (coalesce(f ->> 'trade_id', '') = '' or a.main_trade_key = (select key from public.trades where id = (f ->> 'trade_id')::uuid))
$$;
revoke execute on function private.board_reports(uuid, uuid[], jsonb, date, date), private.board_lines(uuid[], jsonb) from public, anon, authenticated;

create or replace function public.site_board(p_site uuid, f jsonb, p_offset integer default 0, p_limit integer default 8)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from date := (f ->> 'from')::date; v_to date := (f ->> 'to')::date; v_pf date := (f ->> 'prev_from')::date; v_pt date := (f ->> 'prev_to')::date;
  v_today date := (now() at time zone 'Asia/Dubai')::date; v_lang text; v_locs uuid[]; v_ids uuid[]; v_page uuid[]; v_prev uuid[]; v_months uuid[]; v_last date;
  v_trade uuid := nullif(f ->> 'trade_id', '')::uuid; v_act uuid := nullif(f ->> 'activity_id', '')::uuid;
  v_plain boolean := coalesce(f ->> 'trade_id', '') = '' and coalesce(f ->> 'activity_id', '') = '' and coalesce(f ->> 'agency_id', '') = ''
                     and coalesce(f ->> 'shift', '') = '' and not coalesce((f ->> 'approved_only')::boolean, false);
begin
  if not private.can(p_site, 'exec_dashboard') then raise exception 'NOT_ALLOWED_EXEC'; end if;
  if v_from is null or v_to is null or v_to < v_from or v_to - v_from > 1100 or v_pt - v_pf > 1100 then raise exception 'BAD_RANGE'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  select coalesce(array_agg(l.id), '{}') into v_locs from public.locations l where l.site_id = p_site and l.active
    and (coalesce(jsonb_array_length(f -> 'locations'), 0) = 0 or l.id in (select (jsonb_array_elements_text(f -> 'locations'))::uuid));
  v_ids := private.board_reports(p_site, v_locs, f, v_from, v_to);
  select coalesce(array_agg(z.id order by z.n), '{}') into v_page from (
    select r.id, row_number() over (order by r.report_date desc, l.sort_order, l.code, r.shift, r.floor, r.report_code) n
    from public.reports r join public.locations l on l.id = r.location_id where r.id = any (v_ids)
    order by 2 offset greatest(p_offset, 0) limit least(greatest(p_limit, 0), 50)) z;
  if v_from = v_to then
    select max(r.report_date) into v_pf from public.reports r where r.id = any (private.board_reports(p_site, v_locs, f, v_from - 14, v_from - 1));
    v_pt := v_pf;
  end if;
  v_prev := case when v_pf is null or v_pt is null or v_pt < v_pf then '{}'::uuid[] else private.board_reports(p_site, v_locs, f, v_pf, v_pt) end;
  v_months := private.board_reports(p_site, v_locs, f, (date_trunc('month', v_today) - interval '5 months')::date, v_today);
  -- today is not missing yet when a longer period runs up to it
  v_last := case when v_from = v_to then least(v_to, v_today) else least(v_to, v_today - 1) end;
  return (with wl as (select * from private.board_lines(v_ids, f)),
    rep as (select r.*, l.name loc, l.sort_order lso, l.code lco, coalesce(r.gaps, '[]') <> '[]' open from public.reports r join public.locations l on l.id = r.location_id where r.id = any (v_ids)),
    idle as (select ri.report_id, rep.location_id, ri.reason_id, ri.trade_id, ri.workers * ri.hours h from public.report_idle ri join rep on rep.id = ri.report_id
             where v_trade is null or ri.trade_id = v_trade or ri.trade_id is null)
    select jsonb_build_object('from', v_from, 'to', v_to, 'total', cardinality(v_ids), 'plain', v_plain,
      'days', (select count(distinct report_date) from rep),
      'day_off', v_from = v_to and (select extract(isodow from v_from)::smallint = any (days_off) from public.sites where id = p_site),
      'before', case when cardinality(v_prev) > 0 then jsonb_build_object('from', v_pf, 'to', v_pt,
          'eff', (select case when sum(spent) > 0 then round(sum(earned) / sum(spent), 4) end from private.board_lines(v_prev, f))) end,
      'months', (select coalesce(jsonb_agg(jsonb_build_object('month', z.m, 'eff', z.eff) order by z.m), '[]') from (
          select date_trunc('month', r.report_date)::date m, round(sum(b.earned) / nullif(sum(b.spent), 0), 4) eff
          from private.board_lines(v_months, f) b join public.reports r on r.id = b.report_id group by 1) z where z.eff is not null),
      'lost_by_location', (select coalesce(jsonb_object_agg(z.location_id, z.h), '{}') from (select location_id, sum(h) h from idle group by 1) z),
      -- each cause, and where and which trade waited
      'lost', (select coalesce(jsonb_agg(jsonb_build_object('id', z.reason_id, 'key', i.key, 'label', coalesce(private.label(i.labels, i.key, v_lang), '—'), 'hours', z.h,
            'who', (select jsonb_agg(jsonb_build_object('location', l.name, 'trade', private.label(t.labels, t.key, v_lang), 'hours', y.h) order by y.h desc, l.sort_order)
                    from (select location_id, trade_id, sum(h) h from idle where idle.reason_id is not distinct from z.reason_id group by 1, 2) y
                    join public.locations l on l.id = y.location_id left join public.trades t on t.id = y.trade_id)) order by z.h desc), '[]')
          from (select reason_id, sum(h) h from idle group by 1 having sum(h) > 0) z left join public.idle_reasons i on i.id = z.reason_id),
      'follow', jsonb_build_object(
        'missing', case when v_plain then (select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'n', z.n) order by z.so, z.code), '[]') from (
            select l.id, l.name, l.code, l.sort_order so, count(*) n from public.locations l cross join generate_series(v_from, v_last, interval '1 day') d
            where l.id = any (v_locs) and private.report_expected(l.id, d::date) and not exists (select 1 from public.reports r where r.location_id = l.id and r.report_date = d::date)
            group by 1, 2, 3, 4) z) else '[]'::jsonb end,
        'incomplete', (select coalesce(jsonb_agg(jsonb_build_object('id', z.location_id, 'name', z.loc, 'n', z.n, 'report', z.one) order by z.lso, z.lco), '[]') from (
            select location_id, loc, lso, lco, count(*) n, case when count(*) = 1 then min(id::text) end one from rep where open group by 1, 2, 3, 4) z),
        'returned', (select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'n', z.n, 'report', z.one) order by z.so, z.code), '[]') from (
            select l.id, l.name, l.code, l.sort_order so, count(*) n, case when count(*) = 1 then min(r.id::text) end one
            from public.reports r join public.locations l on l.id = r.location_id
            where r.site_id = p_site and l.id = any (v_locs) and r.report_date between v_from and v_to and r.status = 'returned'
              and (coalesce(f ->> 'agency_id', '') = '' or r.agency_id = (f ->> 'agency_id')::uuid) and (coalesce(f ->> 'shift', '') = '' or r.shift = f ->> 'shift') group by 1, 2, 3, 4) z),
        'waiting', (select count(*) from rep where status in ('submitted', 'verified') and not open),
        -- work under the company's "good" efficiency, with the cause that cost that work's reports the most hours
        'low', (select coalesce(jsonb_agg(jsonb_build_object('id', z.location_id, 'name', z.loc, 'activity_id', z.activity_id, 'activity', private.label(a.labels, a.key, v_lang), 'eff', z.eff,
              'reason', w.reason, 'hours', w.h) order by z.eff, z.lso), '[]')
            from (select rep.location_id, rep.loc, rep.lso, wl.activity_id, round(sum(wl.earned) / nullif(sum(wl.spent), 0), 4) eff, array_agg(distinct wl.report_id) ids
                  from wl join rep on rep.id = wl.report_id group by 1, 2, 3, 4) z
            join public.activities a on a.id = z.activity_id
            left join lateral (select coalesce(private.label(i.labels, i.key, v_lang), '—') reason, sum(idle.h) h from idle left join public.idle_reasons i on i.id = idle.reason_id
                               where idle.report_id = any (z.ids) group by i.id, i.labels, i.key having sum(idle.h) > 0 order by 2 desc limit 1) w on true
            where private.eff_is_low(z.eff))),
      'reports', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'code', r.report_code, 'date', r.report_date, 'location', r.loc, 'floor', r.floor, 'shift', r.shift,
            'author', r.author_name, 'contractor', (select g.name from public.agencies g where g.id = r.agency_id), 'workers', r.workers, 'manhours', r.paid_mh, 'status', r.status,
            'open', r.open, 'remarks', r.remarks, 'can_open', c.ok,
            'lost', (select coalesce(sum(ri.workers * ri.hours), 0) from public.report_idle ri where ri.report_id = r.id),
            'eff', (select case when sum(x.spent) > 0 then round(sum(x.earned) / sum(x.spent), 4) end from private.work_lines(array[r.id]) x),
            'files', (select count(*) from public.report_photos ph where ph.report_id = r.id),
            'photos', case when c.ok then (select coalesce(jsonb_agg(ph.storage_path order by ph.created_at), '[]') from (select p.storage_path, p.created_at from public.report_photos p
                        where p.report_id = r.id and coalesce(nullif(p.mime, ''), 'image/jpeg') like 'image/%' order by p.created_at limit 3) ph) else '[]'::jsonb end)
            order by array_position(v_page, r.id)), '[]')
          from rep r cross join lateral (select private.can_see_report(r.id) ok) c where r.id = any (v_page))));
end $$;

-- ----------------------------------------------- softer admin rules
-- Add a person. If the ID was used before (switched off, removed from the site, or on another site),
-- the same person is brought back with the same ID instead of being refused.
create or replace function public.admin_create_person(p_site uuid, p_login text, p_password text, p_full_name text,
  p_role text, p_is_admin boolean default false, p_locations uuid[] default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_email text; v_login text; v_id uuid; v_name text := trim(coalesce(p_full_name, '')); v_back boolean := false;
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  if length(v_name) < 2 or length(v_name) > 80 then raise exception 'NAME_NEEDED'; end if;
  if p_role not in ('chargehand', 'super_foreman', 'engineer', 'manager', 'project_manager', 'executive', 'quantity_surveyor', 'plant_manager', 'plant_supervisor') then raise exception 'BAD_ROLE'; end if;
  v_email := private.login_to_email(p_login);
  v_login := case when v_email like '%@wf.local' then left(v_email, length(v_email) - 9) else v_email end;
  select id into v_id from auth.users where lower(email) = lower(v_email);
  if v_id is null then
    v_id := private.make_login(v_email, p_password, v_name);
  else
    v_back := true;
    if (select is_main_admin from public.profiles where id = v_id) and not private.is_main_admin() then raise exception 'MAIN_ADMIN_ONLY'; end if;
    if exists (select 1 from public.profiles pr join public.site_members m on m.user_id = pr.id where pr.id = v_id and pr.active and m.site_id = p_site) then
      raise exception 'LOGIN_TAKEN' using hint = 'This ID is already on this site. Find the person in People.'; end if;
    if exists (select 1 from public.profiles pr join public.site_members m on m.user_id = pr.id where pr.id = v_id and pr.active) then
      -- active on another site: add them here, keep their name, role and password
      insert into public.site_members (site_id, user_id, is_admin) values (p_site, v_id, coalesce(p_is_admin, false)) on conflict (site_id, user_id) do nothing;
      insert into public.user_locations (user_id, location_id)
        select v_id, l.id from public.locations l where l.site_id = p_site and l.id = any(coalesce(p_locations, '{}')) on conflict do nothing;
      perform private.log(p_site, 'add_person', v_name || ' (' || v_login || ')');
      return jsonb_build_object('id', v_id, 'login', v_login, 'reinstated', false, 'existing', true);
    end if;
    if coalesce(p_password, '') <> '' then
      perform private.check_password(p_password);
      update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)) where id = v_id;
    end if;
    update auth.users set banned_until = null, updated_at = now() where id = v_id;
  end if;
  insert into public.profiles (id, full_name, login_id, role, language)
  values (v_id, v_name, v_login, p_role, (select default_language from public.sites where id = p_site))
  on conflict (id) do update set full_name = excluded.full_name, role = excluded.role, active = true;
  insert into public.site_members (site_id, user_id, is_admin) values (p_site, v_id, coalesce(p_is_admin, false))
  on conflict (site_id, user_id) do update set is_admin = excluded.is_admin;
  insert into public.user_locations (user_id, location_id)
    select v_id, l.id from public.locations l where l.site_id = p_site and l.id = any(coalesce(p_locations, '{}')) on conflict do nothing;
  if v_back then perform private.log(p_site, 'reinstate_person', v_name || ' (' || v_login || ')'); end if;
  return jsonb_build_object('id', v_id, 'login', v_login, 'reinstated', v_back);
end $$;

-- Contractors: Direct labour or Subcontractor. Adding a name that exists switches it back on.
create or replace function public.admin_save_agency(p_site uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid; v_kind text := case when p ->> 'kind' in ('direct', 'sub', 'supply', 'plant') then p ->> 'kind' else 'sub' end;
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  if length(trim(coalesce(p ->> 'name', ''))) < 1 then raise exception 'NAME_NEEDED'; end if;
  if v_id is null then
    select id into v_id from public.agencies where site_id = p_site and lower(name) = lower(trim(p ->> 'name'));
    if v_id is not null then
      update public.agencies set active = true, kind = v_kind, name = trim(p ->> 'name') where id = v_id;
    else
      insert into public.agencies (site_id, name, kind) values (p_site, trim(p ->> 'name'), v_kind) returning id into v_id;
    end if;
  else
    if exists (select 1 from public.agencies where site_id = p_site and lower(name) = lower(trim(p ->> 'name')) and id <> v_id) then
      raise exception 'NAME_TAKEN' using hint = 'Another contractor has this name.'; end if;
    update public.agencies set name = coalesce(trim(p ->> 'name'), name), active = coalesce((p ->> 'active')::boolean, active),
      kind = case when p ? 'kind' then v_kind else kind end
    where id = v_id and site_id = p_site;
  end if;
  -- build 4.3: its own overtime and day-off factors (empty: the site's)
  if p ? 'ot_factor' or p ? 'offday_factor' then
    if coalesce(nullif(p ->> 'ot_factor', '')::numeric, 1) not between 1 and 3 or coalesce(nullif(p ->> 'offday_factor', '')::numeric, 1) not between 1 and 3 then
      raise exception 'BAD_FACTOR'; end if;
    update public.agencies set
      ot_factor = case when p ? 'ot_factor' then nullif(p ->> 'ot_factor', '')::numeric else ot_factor end,
      offday_factor = case when p ? 'offday_factor' then nullif(p ->> 'offday_factor', '')::numeric else offday_factor end
    where id = v_id and site_id = p_site;
  end if;
  return v_id;
end $$;

-- Locations: adding a code that exists (even a removed location) brings it back instead of refusing.
create or replace function public.admin_save_location(p_site uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid; v_code text := upper(trim(coalesce(p ->> 'code', '')));
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  if v_code = '' or length(trim(coalesce(p ->> 'name', ''))) < 1 then raise exception 'NAME_NEEDED'; end if;
  if v_id is null then
    select id into v_id from public.locations where site_id = p_site and code = v_code;
    if v_id is not null then
      update public.locations set name = trim(p ->> 'name'), active = true, removed_at = null,
        sort_order = coalesce((p ->> 'sort_order')::integer, sort_order) where id = v_id;
    else
      insert into public.locations (site_id, code, name, sort_order, active)
      values (p_site, v_code, trim(p ->> 'name'), coalesce((p ->> 'sort_order')::integer, 0), coalesce((p ->> 'active')::boolean, true))
      returning id into v_id;
    end if;
  else
    if exists (select 1 from public.locations where site_id = p_site and code = v_code and id <> v_id) then
      -- the code belongs to a removed location: free it
      update public.locations set code = left(code, 7) || '~' || substr(md5(id::text), 1, 4) where site_id = p_site and code = v_code and id <> v_id and removed_at is not null;
      if exists (select 1 from public.locations where site_id = p_site and code = v_code and id <> v_id) then
        raise exception 'CODE_TAKEN' using hint = 'Another location has this code.'; end if;
    end if;
    update public.locations set code = v_code, name = trim(p ->> 'name'),
      sort_order = coalesce((p ->> 'sort_order')::integer, sort_order), active = coalesce((p ->> 'active')::boolean, active)
    where id = v_id and site_id = p_site;
    if not found then raise exception 'NOT_FOUND'; end if;
  end if;
  -- floors and areas (sub-locations), in the order given (reports keep their own text, so removing one is safe)
  if p ? 'floors' then
    delete from public.location_floors f where f.location_id = v_id
      and lower(f.name) not in (select lower(trim(x)) from jsonb_array_elements_text(p -> 'floors') x);
    insert into public.location_floors (location_id, name, sort_order)
    select v_id, left(trim(x.v), 40), x.n from jsonb_array_elements_text(p -> 'floors') with ordinality x(v, n) where trim(x.v) <> ''
    on conflict (location_id, lower(name)) do update set sort_order = excluded.sort_order;
  end if;
  return v_id;
end $$;

-- Remove a location. With no reports it is deleted; otherwise it is hidden and kept for its old reports.
create or replace function public.admin_remove_location(p_site uuid, p_loc uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  select name into v_name from public.locations where id = p_loc and site_id = p_site;
  if v_name is null then raise exception 'NOT_FOUND'; end if;
  perform private.log(p_site, 'remove_location', v_name);
  if not exists (select 1 from public.reports where location_id = p_loc) and not exists (select 1 from public.deleted_reports where location_id = p_loc) then
    delete from public.locations where id = p_loc;
    return 'deleted';
  end if;
  update public.locations set active = false, removed_at = now() where id = p_loc;
  delete from public.user_locations where location_id = p_loc;
  return 'hidden';
end $$;

-- A new site may reuse the code of a deleted one (the deleted one's code is changed).
create or replace function private.free_site_code(p_code text)
returns void language sql security definer set search_path = '' as $$
  update public.sites set code = left(code, 6) || '-' || upper(substr(md5(id::text), 1, 4)) where code = upper(trim(p_code)) and deleted_at is not null
$$;

-- ----------------------------------------------- bin and clean-up
-- Empty the bin now: deleted reports of this site (and, for the main admin, deleted sites) are removed for good.
create or replace function public.admin_empty_bin(p_site uuid, p_password text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_r integer; v_s integer := 0; v uuid;
begin
  if not private.is_site_admin(p_site) then raise exception 'ADMINS_ONLY'; end if;
  perform private.check_my_password(p_password);
  delete from public.deleted_reports where site_id = p_site; get diagnostics v_r = row_count;
  if private.is_main_admin() then
    for v in select id from public.sites where deleted_at is not null loop
      delete from public.deleted_reports where site_id = v;
      delete from public.notifications where site_id = v;
      delete from public.rollups where site_id = v;
      delete from public.comments where site_id = v;
      delete from public.reports where site_id = v;
      delete from public.admin_log where site_id = v;
      delete from public.sites where id = v;
      v_s := v_s + 1;
    end loop;
  end if;
  perform private.log(p_site, 'empty_bin', v_r || ' report(s)' || case when v_s > 0 then ', ' || v_s || ' site(s)' else '' end);
  return jsonb_build_object('reports', v_r, 'sites', v_s);
end $$;

-- build 5.4: photo files whose report is gone for good (not on the register, not in the bin), for this site and for sites
-- that no longer exist. The database only names them: the app removes them through the storage API, as Supabase requires.
create or replace function private.file_left_over(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_name like '%/%/%'
    and not exists (select 1 from public.reports where id::text = split_part(p_name, '/', 2))
    and not exists (select 1 from public.deleted_reports where id::text = split_part(p_name, '/', 2))
$$;
revoke execute on function private.file_left_over(text) from public, anon;
grant execute on function private.file_left_over(text) to authenticated;
create or replace function public.admin_left_files(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_main_admin() then raise exception 'MAIN_ADMIN_ONLY'; end if;
  return (select coalesce(jsonb_agg(x.name), '[]') from (
    select o.name from storage.objects o where o.bucket_id = 'report-photos' and private.file_left_over(o.name)
      and (split_part(o.name, '/', 1) = p_site::text or not exists (select 1 from public.sites s where s.id::text = split_part(o.name, '/', 1)))
    order by o.name limit 500) x);
end $$;

-- Main admin: clean test data off a site for good. p: {mode: 'range'|'all', from, to, plant (bool), log (bool), dry_run (bool)}
--   range: reports (and their combined reports, comments, alerts, QS statements) between from and to
--   all:   every report, combined report, comment, notification, QS statement and announcement on the site
--   plant: the plant reports and machine logs of the same days too
-- The setup stays: people, locations, lists, norms, rates, plans, targets, stopped days, machines, ticks and settings.
create or replace function public.admin_cleanup(p_site uuid, p jsonb, p_password text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[]; v_from date; v_to date; v_all boolean := p ->> 'mode' = 'all'; v_dry boolean := coalesce((p ->> 'dry_run')::boolean, false);
  v_plant boolean := coalesce((p ->> 'plant')::boolean, false); out jsonb;
begin
  if not private.is_main_admin() then raise exception 'MAIN_ADMIN_ONLY'; end if;
  if not v_dry then perform private.check_my_password(p_password); end if;
  if not v_all then
    v_from := (p ->> 'from')::date; v_to := (p ->> 'to')::date;
    if v_from is null or v_to is null or v_to < v_from then raise exception 'BAD_RANGE'; end if;
  end if;
  select coalesce(array_agg(id), '{}') into v_ids from public.reports where site_id = p_site and (v_all or report_date between v_from and v_to);
  out := jsonb_build_object(
    'reports', cardinality(v_ids),
    'rollups', (select count(*) from public.rollups where site_id = p_site and (v_all or report_date between v_from and v_to)),
    'comments', (select count(*) from public.comments where site_id = p_site and (v_all or report_id = any (v_ids) or rollup_id in (
                   select id from public.rollups where site_id = p_site and report_date between v_from and v_to))),
    'bin', (select count(*) from public.deleted_reports where site_id = p_site and (v_all or report_date between v_from and v_to)),
    'announcements', case when v_all then (select count(*) from public.announcements where site_id = p_site) else 0 end,
    'qs', (select count(*) from public.qs_signoffs where site_id = p_site and (v_all or (from_date <= v_to and to_date >= v_from))),
    'plant_reports', case when v_plant then (select count(*) from public.plant_reports where site_id = p_site and (v_all or report_date between v_from and v_to)) else 0 end,
    'plant_logs', case when v_plant then (select count(*) from public.plant_logs where site_id = p_site and (v_all or log_date between v_from and v_to)) else 0 end,
    'files', (select count(*) from storage.objects o where o.bucket_id = 'report-photos' and (
                (split_part(o.name, '/', 1) = p_site::text and (private.file_left_over(o.name)
                  or split_part(o.name, '/', 2) in (select i::text from unnest(v_ids) i)
                  or split_part(o.name, '/', 2) in (select id::text from public.deleted_reports where site_id = p_site and (v_all or report_date between v_from and v_to))))
                or (private.file_left_over(o.name) and not exists (select 1 from public.sites s where s.id::text = split_part(o.name, '/', 1))))),
    'log', case when coalesce((p ->> 'log')::boolean, false) then (select count(*) from public.admin_log where site_id = p_site) else 0 end);
  if v_dry then return out; end if;
  delete from public.rollups where site_id = p_site and (v_all or report_date between v_from and v_to);
  delete from public.notifications where site_id = p_site and (v_all or report_id = any (v_ids));
  delete from public.comments where site_id = p_site and (v_all or report_id = any (v_ids));
  delete from public.reports where id = any (v_ids);
  if v_all or cardinality(v_ids) > 0 then   -- build 5.2's over-plan warnings were worked out from these reports
    delete from public.over_plan_alerts where site_id = p_site;
    delete from public.notifications where site_id = p_site and kind = 'over_plan';
  end if;
  delete from public.deleted_reports where site_id = p_site and (v_all or report_date between v_from and v_to);
  delete from public.qs_signoffs where site_id = p_site and (v_all or (from_date <= v_to and to_date >= v_from));
  if v_plant then
    delete from public.plant_reports where site_id = p_site and (v_all or report_date between v_from and v_to);
    delete from public.plant_logs where site_id = p_site and (v_all or log_date between v_from and v_to);
  end if;
  if v_all then
    delete from public.announcements where site_id = p_site;
  end if;
  if coalesce((p ->> 'log')::boolean, false) then delete from public.admin_log where site_id = p_site; end if;
  perform private.log(p_site, 'cleanup', out::text);
  return out;
end $$;
revoke execute on function private.team_of(uuid, uuid), private.in_my_team(uuid, uuid), private.waiting_on_me(uuid),
  private.set_member_extras(uuid, uuid, jsonb), private.notify_rollup(uuid, text, uuid[], text), private.members_with(uuid, text),
  private.crew_figures(uuid[], text), private.target_for_day(public.targets, date), private.target_share(public.targets, date), private.report_costs(uuid[]),
  private.free_site_code(text) from public, anon, authenticated;

-- ----------------------------------------------- quantity surveyor
-- The QS screen: anyone with the "QS screen" tick (QS, project manager, executive by default) and site admins.
create or replace function private.qs_ok(p_site uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.qs_on(p_site) and (private.can(p_site, 'qs_view') or private.is_site_admin(p_site))
$$;

-- build 4.5: the QS statements of a period, for the Reports tab of the PM and executives
create or replace function public.qs_statement_list(p_site uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.qs_ok(p_site) then raise exception 'NOT_ALLOWED'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'from', q.from_date, 'to', q.to_date, 'name', q.name, 'role', q.role,
      'contractor', g.name, 'status', q.status, 'at', q.at, 'waiting_on_me', q.status = 'signed' and private.can(p_site, 'qs_approve'))
      order by q.at desc), '[]')
    from public.qs_signoffs q left join public.agencies g on g.id = q.agency_id
    where q.site_id = p_site and q.to_date >= p_from and q.from_date <= p_to);
end $$;

-- The site's activities with their BOQ code and description.
create or replace function public.qs_boq(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_lang text;
begin
  if not private.qs_ok(p_site) then raise exception 'NOT_ALLOWED'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  return (select coalesce(jsonb_agg(jsonb_build_object('activity_id', a.id, 'activity', private.label(a.labels, a.key, v_lang), 'unit', a.unit,
      'code', b.code, 'description', b.description, 'set_by', b.set_by_name, 'updated_at', b.updated_at) order by a.sort_order, a.key), '[]')
    from public.activities a left join public.activity_boq b on b.site_id = p_site and b.activity_id = a.id
    where a.active and (a.site_id is null or a.site_id = p_site));
end $$;

-- p: {activity_id, code (empty = remove), description}
create or replace function public.qs_save_boq(p_site uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_act uuid := (p ->> 'activity_id')::uuid; v_code text := nullif(trim(coalesce(p ->> 'code', '')), '');
begin
  if not private.qs_on(p_site) or not (private.can(p_site, 'qs_edit') or private.is_site_admin(p_site)) then raise exception 'NOT_ALLOWED'; end if;
  if not exists (select 1 from public.activities where id = v_act and (site_id is null or site_id = p_site)) then raise exception 'NOT_FOUND'; end if;
  if v_code is null then
    delete from public.activity_boq where site_id = p_site and activity_id = v_act;
  else
    if length(v_code) > 40 then raise exception 'BOQ_CODE_TOO_LONG'; end if;
    insert into public.activity_boq (site_id, activity_id, code, description, set_by_name, updated_at)
    values (p_site, v_act, v_code, left(trim(coalesce(p ->> 'description', '')), 300), (select full_name from public.profiles where id = (select auth.uid())), now())
    on conflict (site_id, activity_id) do update set code = excluded.code, description = excluded.description,
      set_by_name = excluded.set_by_name, updated_at = now();
  end if;
  perform private.log(p_site, 'qs_boq', coalesce(v_code, 'removed'));
end $$;

-- Quantities done in a period, by activity (with its BOQ code), location and contractor.
-- "all" counts every report that is not returned; "approved" only approved ones.
create or replace function public.qs_quantities(p_site uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_lang text;
begin
  if not private.qs_ok(p_site) then raise exception 'NOT_ALLOWED'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'BAD_RANGE'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  return private.qs_mark('quantities', (with w as (
      select w.activity_id, r.location_id, r.agency_id, private.plan_quantity(w) quantity, r.status
      from public.report_work w join public.reports r on r.id = w.report_id
      where r.site_id = p_site and r.report_date between p_from and p_to and r.status <> 'returned'
        and r.location_id in (select private.my_locations(p_site))),
    g as (select activity_id, location_id, agency_id, sum(quantity) q_all, coalesce(sum(quantity) filter (where status = 'approved'), 0) q_ok
          from w group by 1, 2, 3)
    select jsonb_build_object('from', p_from, 'to', p_to,
      'rows', (select coalesce(jsonb_agg(jsonb_build_object('activity_id', g.activity_id, 'activity', private.label(a.labels, a.key, v_lang), 'unit', a.unit,
            'boq', b.code, 'boq_text', b.description, 'location', l.name, 'location_id', g.location_id,
            'contractor', coalesce(c.name, '—'), 'kind', c.kind, 'quantity', round(g.q_all, 2), 'approved', round(g.q_ok, 2))
            order by b.code nulls last, a.sort_order, l.sort_order, l.code, c.name), '[]')
          from g join public.activities a on a.id = g.activity_id join public.locations l on l.id = g.location_id
          left join public.agencies c on c.id = g.agency_id left join public.activity_boq b on b.site_id = p_site and b.activity_id = g.activity_id),
      'totals', (select coalesce(jsonb_agg(jsonb_build_object('activity', private.label(a.labels, a.key, v_lang), 'unit', a.unit, 'boq', b.code,
            'quantity', round(z.q_all, 2), 'approved', round(z.q_ok, 2)) order by b.code nulls last, a.sort_order), '[]')
          from (select activity_id, sum(q_all) q_all, sum(q_ok) q_ok from g group by 1) z join public.activities a on a.id = z.activity_id
          left join public.activity_boq b on b.site_id = p_site and b.activity_id = z.activity_id),
      'signoffs', private.qs_signoff_list(p_site, 'quantities', p_from, p_to))));
end $$;

-- Contractor man-hours by trade for a period: worker-days, normal and overtime man-hours (and cost with the "see costs" tick).
create or replace function public.qs_manhours(p_site uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_lang text; v_cost boolean := private.can(p_site, 'see_costs') or private.is_site_admin(p_site);
begin
  if not private.qs_ok(p_site) then raise exception 'NOT_ALLOWED'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'BAD_RANGE'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  return private.qs_mark('manhours', (with x as (
      select r.agency_id, rl.trade_id, r.status, rl.workers, rl.workers * (r.normal_hours + private.late_n(r.id, rl.trade_id)) nmh, rl.workers * (r.ot_hours + private.late_ot(r.id, rl.trade_id)) omh,
             case when private.offday(r.id) then rl.workers * (r.normal_hours + r.ot_hours + private.late_h(r.id, rl.trade_id)) else 0 end dmh,
             rl.workers * private.pay_h(r.id, rl.trade_id) * rr.rate cost, ag.kind is distinct from 'sub' and rr.rate is null no_rate
      from public.reports r join public.sites s on s.id = r.site_id join public.report_labour rl on rl.report_id = r.id
      left join public.agencies ag on ag.id = r.agency_id
      cross join lateral (select case when ag.kind = 'sub' then null else private.rate_on(r.site_id, rl.trade_id, r.agency_id, r.report_date) end rate) rr
      where r.site_id = p_site and r.report_date between p_from and p_to and r.status <> 'returned'
        and r.location_id in (select private.my_locations(p_site))),
    -- build 3.8: subcontractors are costed by quantity x unit rate, per contractor (not per trade)
    sc as (select r.agency_id, sum(k.cost) cost, sum(k.missing) miss
           from private.report_costs((select coalesce(array_agg(r2.id), '{}') from public.reports r2 join public.agencies g2 on g2.id = r2.agency_id and g2.kind = 'sub'
                  where r2.site_id = p_site and r2.report_date between p_from and p_to and r2.status <> 'returned'
                    and r2.location_id in (select private.my_locations(p_site)))) k
           join public.reports r on r.id = k.report_id group by 1),
    g as (select agency_id, trade_id, sum(workers) wd, sum(nmh) nmh, sum(omh) omh, sum(dmh) dmh,
            coalesce(sum(nmh + omh) filter (where status = 'approved'), 0) amh, sum(cost) cost, bool_or(no_rate) no_rate
          from x group by 1, 2)
    select jsonb_build_object('from', p_from, 'to', p_to, 'costs', v_cost, 'ot_factor', (select ot_factor from public.sites where id = p_site),
      'offday_factor', (select offday_factor from public.sites where id = p_site),
      'contractors', (select coalesce(jsonb_agg(jsonb_build_object('agency_id', z.agency_id, 'contractor', coalesce(c.name, '—'), 'kind', c.kind,
            'worker_days', z.wd, 'normal', z.nmh, 'ot', z.omh, 'offday', z.dmh, 'total', z.nmh + z.omh, 'approved', z.amh,
            'cost', case when v_cost then round(coalesce(z.cost, sc.cost), 2) end, 'missing_rates', v_cost and (z.no_rate or coalesce(sc.miss, 0) > 0),
            'unit_rates', c.kind = 'sub',
            'trades', (select jsonb_agg(jsonb_build_object('trade', private.label(t.labels, t.key, v_lang), 'worker_days', g.wd,
                  'normal', g.nmh, 'ot', g.omh, 'offday', g.dmh, 'total', g.nmh + g.omh, 'approved', g.amh, 'cost', case when v_cost then round(g.cost, 2) end)
                  order by t.sort_order) from g join public.trades t on t.id = g.trade_id where g.agency_id is not distinct from z.agency_id))
            order by c.name nulls last), '[]')
          from (select agency_id, sum(wd) wd, sum(nmh) nmh, sum(omh) omh, sum(dmh) dmh, sum(amh) amh, sum(cost) cost, bool_or(no_rate) no_rate from g group by 1) z
          left join public.agencies c on c.id = z.agency_id left join sc on sc.agency_id = z.agency_id),
      'signoffs', private.qs_signoff_list(p_site, 'manhours', p_from, p_to))));
end $$;

-- build 3.4: the delay record. Every idle line (lost man-hours by cause, with the foreman's note) and machines standing,
-- by day, location and contractor, with totals by cause and contractor, for delay and claim records.
create or replace function public.qs_delays(p_site uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_lang text; v_cost boolean := private.can(p_site, 'see_costs') or private.is_site_admin(p_site); v_ids uuid[];
begin
  if not private.qs_ok(p_site) then raise exception 'NOT_ALLOWED'; end if;
  if p_to < p_from or p_to - p_from > 400 then raise exception 'BAD_RANGE'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  select coalesce(array_agg(r.id), '{}') into v_ids from public.reports r
  where r.site_id = p_site and r.report_date between p_from and p_to and r.status <> 'returned' and r.location_id in (select private.my_locations(p_site));
  return private.qs_mark('delays', (with c as (select * from private.report_costs(v_ids)),
    x as (select r.report_date, r.report_code, r.status, l.name loc, l.sort_order lso, coalesce(g.name, '—') contractor, g.kind, r.author_name,
            coalesce(private.label(ir.labels, ir.key, v_lang), '') cause, coalesce(ir.party, '') party, ri.note, ri.workers, ri.hours, ri.workers * ri.hours mh,
            case when g.kind = 'sub' then null else ri.workers * ri.hours * coalesce(private.trade_mh_cost(r.id, ri.trade_id), c.cost / nullif(c.manhours, 0)) end cost,
            coalesce(private.label(itr.labels, itr.key, v_lang), '') trade,
            -- build 3.8: the work those hours should have produced, on the crew's main activity that day
            -- (the approved norm, else the crew's own output per man-hour that day)
            round(ri.workers * ri.hours * wk.per_mh, 2) lost, wk.unit lost_unit, wk.act lost_activity
          from public.report_idle ri join public.reports r on r.id = ri.report_id join public.locations l on l.id = r.location_id
          left join public.agencies g on g.id = r.agency_id left join public.idle_reasons ir on ir.id = ri.reason_id
          left join public.trades itr on itr.id = ri.trade_id
          left join c on c.report_id = r.id
          left join lateral (select a.unit, private.label(a.labels, a.key, v_lang) act,
                coalesce((select n.rate from public.activity_norms n where n.activity_id = w.activity_id and n.effective_from <= r.report_date
                          order by n.effective_from desc, n.set_at desc limit 1),
                         w.quantity / nullif(w.workers * coalesce(w.hours, r.normal_hours + r.ot_hours), 0)) per_mh
              from public.report_work w join public.activities a on a.id = w.activity_id where w.report_id = r.id
              order by w.workers * coalesce(w.hours, r.normal_hours + r.ot_hours) desc, w.line_no limit 1) wk on true
          where ri.report_id = any (v_ids))
    select jsonb_build_object('from', p_from, 'to', p_to, 'costs', v_cost,
      'total_mh', coalesce((select sum(mh) from x), 0), 'total_cost', case when v_cost then round((select sum(cost) from x), 2) end,
      'lines', (select coalesce(jsonb_agg(jsonb_build_object('date', report_date, 'code', report_code, 'status', status, 'location', loc,
            'contractor', contractor, 'kind', kind, 'by', author_name, 'cause', cause, 'trade', trade, 'party', party, 'note', note, 'workers', workers, 'hours', hours, 'manhours', mh,
            'cost', case when v_cost then round(cost, 2) end, 'lost', lost, 'lost_unit', lost_unit, 'lost_activity', lost_activity)
            order by report_date, lso, contractor), '[]') from x),
      'lost_by_activity', (select coalesce(jsonb_agg(jsonb_build_object('activity', lost_activity, 'unit', lost_unit, 'lost', lost) order by lost desc), '[]')
          from (select lost_activity, lost_unit, sum(lost) lost from x where lost > 0 group by 1, 2) z),
      'by_cause', (select coalesce(jsonb_agg(jsonb_build_object('cause', cause, 'manhours', mh, 'lines', n,
            'cost', case when v_cost then round(cost, 2) end) order by mh desc), '[]')
          from (select cause, sum(mh) mh, count(*) n, sum(cost) cost from x group by 1) z),
      'by_contractor', (select coalesce(jsonb_agg(jsonb_build_object('contractor', contractor, 'kind', kind, 'manhours', mh,
            'cost', case when v_cost then round(cost, 2) end) order by mh desc), '[]')
          from (select contractor, kind, sum(mh) mh, sum(cost) cost from x group by 1, 2) z),
      -- build 4.3: lost time by trade (lines sent before 4.3 show as "whole crew")
      'by_trade', (select coalesce(jsonb_agg(jsonb_build_object('trade', trade, 'manhours', mh, 'cost', case when v_cost then round(cost, 2) end) order by mh desc), '[]')
          from (select trade, sum(mh) mh, sum(cost) cost from x group by 1) z),
      -- build 4.0: whose risk the lost time was (set per cause in Lists)
      'by_party', (select coalesce(jsonb_agg(jsonb_build_object('party', party, 'manhours', mh, 'cost', case when v_cost then round(cost, 2) end) order by mh desc), '[]')
          from (select party, sum(mh) mh, sum(cost) cost from x group by 1) z),
      'machines', (select coalesce(jsonb_agg(jsonb_build_object('date', r.report_date, 'code', r.report_code, 'location', l.name,
            'equipment', private.label(et.labels, et.key, v_lang), 'units', e.units, 'hours_standing', e.hours_idle, 'note', e.note)
            order by r.report_date, l.sort_order), '[]')
          from public.report_equipment e join public.reports r on r.id = e.report_id join public.locations l on l.id = r.location_id
          join public.equipment_types et on et.id = e.equipment_id where e.report_id = any (v_ids) and e.hours_idle > 0),
      -- build 3.5: stopped days other than holidays, for delay claims
      'stops', (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(private.stops_in(p_site, null, p_from, p_to)) x where x ->> 'reason' <> 'holiday'),
      'signoffs', private.qs_signoff_list(p_site, 'delays', p_from, p_to))));
end $$;

create or replace function private.qs_signoff_list(p_site uuid, p_kind text, p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'from', s.from_date, 'to', s.to_date, 'agency_id', s.agency_id,
      'contractor', c.name, 'note', s.note, 'name', s.name, 'role', s.role, 'signature', s.signature, 'at', s.at, 'figures', s.figures,
      'status', s.status, 'review_name', s.review_name, 'review_role', s.review_role, 'review_signature', s.review_signature,
      'review_note', s.review_note, 'review_at', s.review_at) order by s.at desc), '[]')
  from public.qs_signoffs s left join public.agencies c on c.id = s.agency_id
  where s.site_id = p_site and s.kind = p_kind and s.from_date <= p_to and s.to_date >= p_from
$$;

-- Sign a statement. p: {kind 'quantities'|'manhours', from, to, agency_id (optional, one contractor), note, signature}
create or replace function public.qs_sign(p_site uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles; v_ag uuid := nullif(p ->> 'agency_id', '')::uuid; v_id uuid;
  v_from date := (p ->> 'from')::date; v_to date := (p ->> 'to')::date;
begin
  if not private.qs_on(p_site) or not (private.can(p_site, 'qs_edit') or private.is_site_admin(p_site)) then raise exception 'NOT_ALLOWED' using hint = 'Only the QS signs QS statements.'; end if;
  if coalesce(p ->> 'kind', '') not in ('quantities', 'manhours', 'delays') then raise exception 'BAD_KIND'; end if;
  if v_from is null or v_to is null or v_to < v_from or v_to - v_from > 400 then raise exception 'BAD_RANGE'; end if;
  if v_ag is not null and not exists (select 1 from public.agencies where id = v_ag and site_id = p_site) then raise exception 'NOT_FOUND'; end if;
  perform private.check_signature(p ->> 'signature');
  select * into v_me from public.profiles where id = (select auth.uid());
  insert into public.qs_signoffs (site_id, kind, from_date, to_date, agency_id, note, signature, user_id, name, role, figures)
  values (p_site, p ->> 'kind', v_from, v_to, v_ag, left(coalesce(p ->> 'note', ''), 300), p ->> 'signature', v_me.id, v_me.full_name, v_me.role,
          private.qs_fp(p ->> 'kind', case p ->> 'kind' when 'quantities' then public.qs_quantities(p_site, v_from, v_to)
                                                         when 'manhours' then public.qs_manhours(p_site, v_from, v_to)
                                                         else public.qs_delays(p_site, v_from, v_to) end, v_ag))
  returning id into v_id;
  perform private.log(p_site, 'qs_sign', (p ->> 'kind') || ' ' || v_from || ' – ' || v_to);
  return jsonb_build_object('id', v_id);
end $$;
revoke execute on function private.qs_ok(uuid), private.qs_signoff_list(uuid, text, date, date) from public, anon, authenticated;

-- build 4.0: approve or return a signed QS statement (signed, with a comment when returning).
create or replace function public.qs_review(p_id uuid, p_action text, p_signature text, p_note text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_s public.qs_signoffs; v_me public.profiles;
begin
  select * into v_s from public.qs_signoffs where id = p_id for update;
  if v_s.id is null or not private.is_member(v_s.site_id) then raise exception 'NOT_FOUND'; end if;
  if not private.qs_on(v_s.site_id) or not private.can(v_s.site_id, 'qs_approve') then raise exception 'NOT_ALLOWED'; end if;
  if v_s.status <> 'signed' then raise exception 'WRONG_STATUS'; end if;
  if p_action not in ('approve', 'return') then raise exception 'BAD_ACTION'; end if;
  select * into v_me from public.profiles where id = (select auth.uid());
  if v_s.user_id = v_me.id then raise exception 'OWN_REPORT' using hint = 'Someone else must approve your own statement.'; end if;
  perform private.check_signature(p_signature);
  if p_action = 'return' and trim(coalesce(p_note, '')) = '' then raise exception 'COMMENT_NEEDED' using hint = 'Say what needs fixing.'; end if;
  update public.qs_signoffs set status = case when p_action = 'approve' then 'approved' else 'returned' end,
    review_name = v_me.full_name, review_role = v_me.role, review_signature = p_signature, review_note = left(trim(coalesce(p_note, '')), 300), review_at = now()
  where id = p_id;
  perform private.log(v_s.site_id, 'qs_' || p_action, v_s.kind || ' ' || v_s.from_date || ' – ' || v_s.to_date);
  return jsonb_build_object('id', p_id, 'status', case when p_action = 'approve' then 'approved' else 'returned' end);
end $$;

-- build 3.6: the totals a QS signature covers (one contractor, or all), and the statement with each signature
-- marked "changed" when today's figures for the same period differ from what was signed.
create or replace function private.qs_fp(p_kind text, v jsonb, p_agency uuid)
returns jsonb language sql immutable set search_path = '' as $$
  select case p_kind
    when 'quantities' then jsonb_build_object('quantity', (select coalesce(sum((x ->> 'quantity')::numeric), 0) from jsonb_array_elements(v -> 'totals') x),
                                              'approved', (select coalesce(sum((x ->> 'approved')::numeric), 0) from jsonb_array_elements(v -> 'totals') x))
    when 'manhours' then (select jsonb_build_object('manhours', coalesce(sum((x ->> 'total')::numeric), 0), 'cost', coalesce(round(sum((x ->> 'cost')::numeric), 2), 0))
                          from jsonb_array_elements(v -> 'contractors') x where p_agency is null or (x ->> 'agency_id')::uuid = p_agency)
    else jsonb_build_object('manhours', coalesce((v ->> 'total_mh')::numeric, 0), 'cost', coalesce((v ->> 'total_cost')::numeric, 0)) end
$$;
create or replace function private.qs_mark(p_kind text, v jsonb)
returns jsonb language sql stable set search_path = '' as $$
  select v || jsonb_build_object('signoffs', (select coalesce(jsonb_agg(s || jsonb_build_object('changed',
      s -> 'figures' is not null and (v ->> 'from') = (s ->> 'from') and (v ->> 'to') = (s ->> 'to')
      and s -> 'figures' is distinct from private.qs_fp(p_kind, v, nullif(s ->> 'agency_id', '')::uuid))), '[]')
    from jsonb_array_elements(v -> 'signoffs') s))
$$;
revoke execute on function private.qs_fp(text, jsonb, uuid), private.qs_mark(text, jsonb) from public, anon, authenticated;

-- ================================================================ build 3.7: the plant team
-- A plant supervisor logs each machine every day (hours working, hours standing and why, the activity it
-- served, and its crew: operators, riggers, flagmen, signalmen). The plant manager checks the logs and sends
-- the plant manager's daily report straight to the project manager. A construction manager covers when no
-- plant manager is on site. When the site turns the plant team on, foremen stop counting plant trades and
-- machines, so nothing is counted twice. Plant hours never enter efficiency; plant cost is charged to the
-- activity the machine served, and standing time is shown as idle loss in AED.
alter table public.trades add column if not exists plant boolean not null default false;

create table if not exists public.machines (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  equipment_id uuid not null references public.equipment_types (id),
  code text not null check (length(code) between 1 and 30),          -- fleet or plate number
  agency_id uuid references public.agencies (id),                     -- supplier (empty = our own plant)
  location_id uuid references public.locations (id),                  -- where it usually works
  on_hire date not null default current_date,
  off_hire date,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint machines_hire_ok check (off_hire is null or off_hire >= on_hire)
);
create unique index if not exists machines_code on public.machines (site_id, lower(code));

create table if not exists public.plant_logs (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  machine_id uuid not null references public.machines (id) on delete cascade,
  log_date date not null,
  shift text not null default 'day' check (shift in ('day', 'night')),
  location_id uuid not null references public.locations (id),
  activity_id uuid references public.activities (id),
  hours_working numeric(4,1) not null default 0 check (hours_working between 0 and 24),
  hours_idle numeric(4,1) not null default 0 check (hours_idle between 0 and 24),
  idle_reason_id uuid references public.idle_reasons (id),
  note text not null default '',
  status text not null default 'sent' check (status in ('sent', 'approved', 'returned')),
  author_id uuid not null references public.profiles (id),
  author_name text not null,
  checked_by uuid references public.profiles (id),
  checked_name text,
  checked_at timestamptz,
  return_note text not null default '',
  late boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint plant_logs_day_ok check (hours_working + hours_idle <= 24)
);
create unique index if not exists plant_logs_one on public.plant_logs (machine_id, log_date, shift);
create index if not exists plant_logs_site_date on public.plant_logs (site_id, log_date);

create table if not exists public.plant_log_crew (
  log_id uuid not null references public.plant_logs (id) on delete cascade,
  trade_id uuid not null references public.trades (id),
  workers integer not null check (workers between 1 and 50),
  hours numeric(4,1) not null check (hours between 0.5 and 24),
  primary key (log_id, trade_id)
);

-- Machine rates by type and supplier, per working hour and per standing hour, each from a date.
create table if not exists public.plant_rates (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  equipment_id uuid not null references public.equipment_types (id),
  agency_id uuid references public.agencies (id) on delete cascade,
  rate numeric(10,2) not null check (rate > 0 and rate < 100000),
  idle_rate numeric(10,2) check (idle_rate >= 0 and idle_rate < 100000),   -- empty = same as working
  valid_from date not null default '2000-01-01'
);
create unique index if not exists plant_rates_one on public.plant_rates (site_id, equipment_id, coalesce(agency_id, '00000000-0000-0000-0000-000000000000'::uuid), valid_from);

create table if not exists public.plant_reports (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  report_date date not null,
  code text,
  log_ids uuid[] not null default '{}',
  notes text not null default '',
  author_id uuid not null references public.profiles (id),
  author_name text not null,
  author_role text not null,
  signature text not null,
  status text not null default 'sent' check (status in ('sent', 'accepted', 'returned')),
  late boolean not null default false,
  reviewed_by uuid references public.profiles (id),
  reviewed_name text,
  reviewed_at timestamptz,
  review_note text not null default '',
  sent_at timestamptz not null default now()
);
create index if not exists plant_reports_site on public.plant_reports (site_id, report_date);

-- build 3.8: plant overtime rate (empty = same as working); a hired machine that comes with its own operator
alter table public.plant_rates add column if not exists ot_rate numeric(10,2) check (ot_rate >= 0 and ot_rate < 100000);
alter table public.machines add column if not exists with_operator boolean not null default false;
-- build 3.9: where a machine worked is a note, not a location; its working hours can be split over activities
alter table public.plant_logs alter column location_id drop not null;
alter table public.plant_logs add column if not exists place text not null default '';
create table if not exists public.plant_log_work (
  id uuid primary key default gen_random_uuid(),
  log_id uuid not null references public.plant_logs (id) on delete cascade,
  activity_id uuid not null references public.activities (id),
  hours numeric(4,1) not null check (hours > 0 and hours <= 24),
  line_no integer not null default 0
);
create index if not exists plant_log_work_log on public.plant_log_work (log_id);
alter table public.plant_log_work enable row level security;
revoke all on public.plant_log_work from anon, authenticated;
grant all on public.plant_log_work to service_role;
grant select on public.plant_log_work to authenticated;
drop policy if exists sel on public.plant_log_work;
create policy sel on public.plant_log_work for select to authenticated using (exists (select 1 from public.plant_logs l where l.id = log_id and private.is_member(l.site_id)));
alter table public.machines enable row level security;
alter table public.plant_logs enable row level security;
alter table public.plant_log_crew enable row level security;
alter table public.plant_rates enable row level security;
alter table public.plant_reports enable row level security;
-- Supabase gives new tables full rights to the app by default; take them back (reads only).
revoke all on public.machines, public.plant_logs, public.plant_log_crew, public.plant_rates, public.plant_reports from anon, authenticated;
grant all on public.machines, public.plant_logs, public.plant_log_crew, public.plant_rates, public.plant_reports to service_role;
grant select on public.machines to authenticated;
drop policy if exists sel on public.machines;
create policy sel on public.machines for select to authenticated using (private.is_member(site_id));
grant select on public.plant_logs, public.plant_log_crew, public.plant_reports, public.plant_rates to authenticated;
drop policy if exists sel on public.plant_logs;
create policy sel on public.plant_logs for select to authenticated using (private.is_member(site_id));
drop policy if exists sel on public.plant_log_crew;
create policy sel on public.plant_log_crew for select to authenticated using (exists (select 1 from public.plant_logs l where l.id = log_id and private.is_member(l.site_id)));
drop policy if exists sel on public.plant_reports;
create policy sel on public.plant_reports for select to authenticated using (private.is_member(site_id));
drop policy if exists sel on public.plant_rates;
create policy sel on public.plant_rates for select to authenticated using (private.can(site_id, 'see_costs') or private.is_site_admin(site_id));

-- A construction manager covers the plant team's checks only when no plant manager is on site
-- (none active, or every plant manager marked away).
create or replace function private.plant_cover(p_site uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.site_members m join public.profiles p on p.id = m.user_id
                     where m.site_id = p_site and p.active and p.role = 'plant_manager' and not m.away)
$$;
create or replace function private.plant_can(p_site uuid, p_perm text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_site_admin(p_site) or (private.can(p_site, p_perm) and (
    p_perm in ('plant_log', 'plant_view')
    or coalesce((select role from public.profiles where id = (select auth.uid())), '') <> 'manager'
    or private.plant_cover(p_site)))
$$;
create or replace function private.plant_rate_on(p_site uuid, p_equipment uuid, p_agency uuid, p_date date)
returns numeric[] language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select array[rate, coalesce(idle_rate, rate), coalesce(ot_rate, rate)] from public.plant_rates where site_id = p_site and equipment_id = p_equipment and p_agency is not null
       and agency_id = p_agency and valid_from <= p_date order by valid_from desc limit 1),
    (select array[rate, coalesce(idle_rate, rate), coalesce(ot_rate, rate)] from public.plant_rates where site_id = p_site and equipment_id = p_equipment and agency_id is null
       and valid_from <= p_date order by valid_from desc limit 1))
$$;

-- Every plant line in a range: one per log, plus a machine on hire with no log on a stopped day (all standing).
-- On a stopped day every hour on hire counts as standing, with the stop as its cause.
create or replace function private.plant_lines(p_site uuid, p_from date, p_to date, p_locs uuid[])
returns table (log_id uuid, log_date date, location_id uuid, activity_id uuid, machine_id uuid, equipment_id uuid, agency_id uuid,
               status text, work_h numeric, idle_h numeric, cause text, crew_workers integer, crew_mh numeric,
               machine_cost numeric, idle_cost numeric, crew_cost numeric, crew_idle_cost numeric, missing_rate boolean)
language sql stable security definer set search_path = '' as $$
  -- build 3.9: plant is counted for the whole site (where a machine worked is only a note), so p_locs is not used;
  -- only a whole-site stopped day turns machines to standing. A log's working hours can be split over activities:
  -- one row per activity, its share of the working cost; standing time, crew and standing cost sit on the first row.
  with base as (
    select l.id log_id, l.log_date, l.location_id, l.activity_id, l.machine_id, m.equipment_id, m.agency_id, l.status,
           st.reason stop_reason, l.hours_working hw, l.hours_idle hi,
           (select coalesce(i.key, '') from public.idle_reasons i where i.id = l.idle_reason_id) idle_key, m.with_operator wo
    from public.plant_logs l join public.machines m on m.id = l.machine_id
    left join lateral (select s.reason from public.site_stops s where s.site_id = p_site and l.log_date between s.from_date and s.to_date
                         and s.location_ids is null order by s.created_at limit 1) st on true
    where l.site_id = p_site and l.log_date between p_from and p_to and l.status <> 'returned'
    union all
    select null, d::date, null, null, m.id, m.equipment_id, m.agency_id, 'stopped', st.reason, 0, s.default_hours, '', m.with_operator
    from public.machines m join public.sites s on s.id = m.site_id
    cross join generate_series(p_from, least(p_to, (now() at time zone 'Asia/Dubai')::date), interval '1 day') d
    join lateral (select x.reason from public.site_stops x where x.site_id = p_site and d::date between x.from_date and x.to_date
                    and x.location_ids is null order by x.created_at limit 1) st on true
    where m.site_id = p_site and m.active and m.on_hire <= d::date and (m.off_hire is null or m.off_hire >= d::date)
      and not exists (select 1 from public.plant_logs l where l.machine_id = m.id and l.log_date = d::date)
  ), b as (
    select base.*, case when stop_reason is not null then 0 else hw end w, case when stop_reason is not null then hw + hi else hi end i,
           private.plant_rate_on(p_site, equipment_id, agency_id, log_date) pr,
           (select default_hours from public.sites where id = p_site) nh
    from base
  ), crew as (
    select c.log_id, sum(c.workers)::integer n, sum(c.workers * c.hours) mh,
           -- build 3.8: the operator and crew that come with a hired machine cost nothing beyond the machine rate
           -- build 4.0: a crew that does not come with the machine is ours, so it is costed at our own (general) rate
           sum(case when b.wo then 0 else c.workers * c.hours * private.rate_on(p_site, c.trade_id, null, b.log_date) end) cost,
           bool_or(not b.wo and private.rate_on(p_site, c.trade_id, null, b.log_date) is null) miss
    from public.plant_log_crew c join b on b.log_id = c.log_id group by c.log_id
  ), t as (
    select b.*, crew.n, crew.mh, crew.miss,
           -- build 3.8: working hours past the site's normal hours are paid at the overtime rate
           least(b.w, b.nh) * b.pr[1] + greatest(b.w - b.nh, 0) * b.pr[3] mc, b.i * b.pr[2] ic,
           coalesce(crew.cost, 0) * case when b.w + b.i > 0 then b.w / (b.w + b.i) else 0 end cc,
           coalesce(crew.cost, 0) * case when b.w + b.i > 0 then b.i / (b.w + b.i) else 1 end cic
    from b left join crew on crew.log_id = b.log_id
  )
  select t.log_id, t.log_date, t.location_id, k.activity_id, t.machine_id, t.equipment_id, t.agency_id, t.status,
         case when t.stop_reason is not null then 0 else k.hours end, case when k.rn = 1 then t.i else 0 end,
         case when t.stop_reason is not null then 'stop:' || t.stop_reason else nullif(t.idle_key, '') end,
         case when k.rn = 1 then coalesce(t.n, 0) else 0 end, case when k.rn = 1 then coalesce(t.mh, 0) else 0 end,
         round(t.mc * k.share, 2), case when k.rn = 1 then round(t.ic, 2) else 0 end,
         round(t.cc * k.share, 2), case when k.rn = 1 then round(t.cic, 2) else 0 end,
         k.rn = 1 and ((t.pr is null and t.w + t.i > 0) or coalesce(t.miss, false))
  from t cross join lateral (
    select x.activity_id, x.hours, x.hours / nullif(t.w, 0) share, row_number() over (order by x.line_no, x.id) rn
    from public.plant_log_work x where t.log_id is not null and x.log_id = t.log_id and t.stop_reason is null
    union all
    select t.activity_id, t.w, 1, 1
    where t.log_id is null or t.stop_reason is not null or not exists (select 1 from public.plant_log_work x where x.log_id = t.log_id)
  ) k
$$;

-- Figures of a set of plant lines (no costs unless asked).
create or replace function private.plant_figures(p_site uuid, p_from date, p_to date, p_locs uuid[], p_logs uuid[], p_costs boolean, p_lang text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with x as (select * from private.plant_lines(p_site, p_from, p_to, p_locs) z where p_logs is null or z.log_id = any (p_logs))
  select jsonb_build_object(
    'totals', jsonb_build_object('logs', (select count(log_id) from x), 'machines', (select count(distinct machine_id) from x),
        'work_h', coalesce((select sum(work_h) from x), 0), 'idle_h', coalesce((select sum(idle_h) from x), 0),
        'crew_workers', coalesce((select sum(crew_workers) from x), 0), 'crew_mh', coalesce((select sum(crew_mh) from x), 0),
        'pending', (select count(*) from x where status = 'sent'),
        'cost', case when p_costs then coalesce((select sum(machine_cost + idle_cost + crew_cost + crew_idle_cost) from x), 0) end,
        'work_cost', case when p_costs then coalesce((select sum(machine_cost + crew_cost) from x), 0) end,
        'idle_loss', case when p_costs then coalesce((select sum(idle_cost + crew_idle_cost) from x), 0) end,
        'missing_rates', case when p_costs then (select count(*) from x where missing_rate) end),
    'by_machine', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'code', m.code, 'type', private.label(e.labels, e.key, p_lang), 'type_key', e.key,
          'supplier', g.name, 'work_h', z.w, 'idle_h', z.i, 'crew', z.n,
          'cost', case when p_costs then z.c end, 'idle_loss', case when p_costs then z.l end) order by m.code), '[]')
        from (select machine_id, sum(work_h) w, sum(idle_h) i, sum(crew_workers) n, sum(machine_cost + idle_cost + crew_cost + crew_idle_cost) c, sum(idle_cost + crew_idle_cost) l
              from x group by 1) z join public.machines m on m.id = z.machine_id join public.equipment_types e on e.id = m.equipment_id
        left join public.agencies g on g.id = m.agency_id),
    'by_cause', (select coalesce(jsonb_agg(jsonb_build_object('cause', z.cause,
          'label', case when z.cause like 'stop:%' then z.cause else coalesce((select private.label(i.labels, i.key, p_lang) from public.idle_reasons i
                     where i.key = z.cause and (i.site_id is null or i.site_id = p_site) limit 1), z.cause) end,
          'idle_h', z.h, 'idle_loss', case when p_costs then z.l end) order by z.h desc), '[]')
        from (select coalesce(cause, '') cause, sum(idle_h) h, sum(idle_cost + crew_idle_cost) l from x where idle_h > 0 group by 1) z),
    'by_activity', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'label', private.label(a.labels, a.key, p_lang), 'unit', a.unit,
          'work_h', z.w, 'cost', case when p_costs then z.c end) order by z.w desc), '[]')
        from (select activity_id, sum(work_h) w, sum(machine_cost + crew_cost) c from x where activity_id is not null group by 1) z
        join public.activities a on a.id = z.activity_id),
    'no_activity_h', coalesce((select sum(work_h) from x where activity_id is null), 0))
$$;

-- Machines on hire with no log on a day (not a day off, not stopped).
create or replace function private.plant_missing(p_site uuid, p_date date, p_locs uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'code', m.code, 'type_key', e.key, 'type_labels', e.labels) order by m.code), '[]')
  from public.machines m join public.equipment_types e on e.id = m.equipment_id
  where m.site_id = p_site and m.active and m.on_hire <= p_date and (m.off_hire is null or m.off_hire >= p_date)
    and private.work_day(p_site, null, p_date)   -- build 3.9: the whole site (only a whole-site stop counts)
    and not exists (select 1 from public.plant_logs l where l.machine_id = m.id and l.log_date = p_date)
$$;

create or replace function private.plant_locs(p_site uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(l.id), '{}') from public.locations l where l.site_id = p_site and l.active
    and (private.plant_can(p_site, 'plant_view') or private.plant_can(p_site, 'plant_log') or private.can(p_site, 'exec_dashboard')
         or l.id in (select private.my_locations(p_site)))
$$;

-- The plant screen for one day: every machine on hire with its log, what I may do, and the plant trades.
create or replace function public.plant_board(p_site uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_lang text; v_locs uuid[];
begin
  if not private.is_member(p_site) then raise exception 'NOT_ON_SITE'; end if;
  if not (private.plant_can(p_site, 'plant_log') or private.plant_can(p_site, 'plant_check') or private.plant_can(p_site, 'plant_view')
          or private.plant_can(p_site, 'plant_report')) then raise exception 'NOT_ALLOWED'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  v_locs := private.plant_locs(p_site);
  return jsonb_build_object(
    'date', p_date,
    'plant_team', (select plant_team from public.sites where id = p_site),
    'can', jsonb_build_object('log', private.plant_can(p_site, 'plant_log'), 'check', private.plant_can(p_site, 'plant_check'),
                              'report', private.plant_can(p_site, 'plant_report'), 'machines', private.is_site_admin(p_site) or private.plant_can(p_site, 'plant_report'),
                              'rates', private.can_set_rates(p_site), 'costs', private.can(p_site, 'see_costs'), 'cover', private.plant_cover(p_site)),
    'machines', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'code', m.code, 'equipment_id', m.equipment_id, 'type_key', e.key, 'type_labels', e.labels,
        'agency_id', m.agency_id, 'supplier', g.name, 'location_id', m.location_id, 'on_hire', m.on_hire, 'off_hire', m.off_hire,
        'with_operator', m.with_operator, 'stopped', private.stopped(p_site, null, p_date),
        'logs', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'shift', l.shift, 'location_id', l.location_id, 'activity_id', l.activity_id,
                   'hours_working', l.hours_working, 'hours_idle', l.hours_idle, 'idle_reason_id', l.idle_reason_id, 'note', l.note, 'status', l.status,
                   'place', l.place, 'work', (select coalesce(jsonb_agg(jsonb_build_object('activity_id', x.activity_id, 'hours', x.hours) order by x.line_no, x.id), '[]')
                                              from public.plant_log_work x where x.log_id = l.id),
                   'author', l.author_name, 'checked_name', l.checked_name, 'return_note', l.return_note, 'late', l.late,
                   'used_in', (select r.code from public.plant_reports r where l.id = any (r.log_ids) and r.status <> 'returned' limit 1),
                   'crew', (select coalesce(jsonb_agg(jsonb_build_object('trade_id', c.trade_id, 'workers', c.workers, 'hours', c.hours)), '[]')
                            from public.plant_log_crew c where c.log_id = l.id)) order by l.shift), '[]')
                 from public.plant_logs l where l.machine_id = m.id and l.log_date = p_date)
      ) order by e.sort_order, m.code), '[]')
      from public.machines m join public.equipment_types e on e.id = m.equipment_id left join public.agencies g on g.id = m.agency_id
      where m.site_id = p_site and m.active
        and m.on_hire <= p_date and (m.off_hire is null or m.off_hire >= p_date)),
    'all_machines', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'code', m.code, 'equipment_id', m.equipment_id, 'agency_id', m.agency_id,
        'location_id', m.location_id, 'on_hire', m.on_hire, 'off_hire', m.off_hire, 'active', m.active, 'with_operator', m.with_operator) order by m.code), '[]')
      from public.machines m where m.site_id = p_site),
    'missing', private.plant_missing(p_site, p_date, v_locs),
    'pending', (select count(*) from public.plant_logs l where l.site_id = p_site and l.status = 'sent'),
    'reports', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code, 'status', r.status, 'author', r.author_name)), '[]')
                from public.plant_reports r where r.site_id = p_site and r.report_date = p_date),
    'plant_trades', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'key', t.key, 'labels', t.labels) order by t.sort_order, t.key), '[]')
                     from public.trades t where t.active and t.plant and (t.site_id is null or t.site_id = p_site)));
end $$;

-- Save one machine's log for a day. p: {id?, machine_id, log_date, shift, location_id, activity_id, hours_working,
-- hours_idle, idle_reason_id, note, crew:[{trade_id, workers, hours}]}. A plant manager's own log counts as checked.
create or replace function public.save_plant_log(p_site uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles; v_m public.machines; v_old public.plant_logs; v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_date date := (p ->> 'log_date')::date; v_today date := (now() at time zone 'Asia/Dubai')::date;
  v_loc uuid := nullif(p ->> 'location_id', '')::uuid; v_w numeric := coalesce(nullif(p ->> 'hours_working', '')::numeric, 0);
  v_i numeric := coalesce(nullif(p ->> 'hours_idle', '')::numeric, 0); v_reason uuid := nullif(p ->> 'idle_reason_id', '')::uuid;
  v_act uuid := nullif(p ->> 'activity_id', '')::uuid; v_shift text := coalesce(nullif(p ->> 'shift', ''), 'day');
  v_check boolean; v_status text; v_due time; v_n integer;
begin
  select * into v_me from public.profiles where id = (select auth.uid()) and active;
  if v_me.id is null then raise exception 'INACTIVE'; end if;
  if not (private.plant_can(p_site, 'plant_log') or private.plant_can(p_site, 'plant_check')) then raise exception 'NOT_ALLOWED'; end if;
  select * into v_m from public.machines where id = (p ->> 'machine_id')::uuid and site_id = p_site;
  if v_m.id is null then raise exception 'NOT_FOUND'; end if;
  if v_date is null or v_date > v_today or v_date < v_today - 60 then raise exception 'BAD_DATE'; end if;
  if v_m.on_hire > v_date or (v_m.off_hire is not null and v_m.off_hire < v_date) then raise exception 'NOT_ON_HIRE'; end if;
  if v_shift not in ('day', 'night') then raise exception 'BAD_SHIFT'; end if;
  -- build 3.9: where it worked is a note (place); a location is no longer needed
  if v_loc is not null and not exists (select 1 from public.locations where id = v_loc and site_id = p_site) then raise exception 'NOT_FOUND'; end if;
  -- build 3.9: working hours can be split over activities: work = [{activity_id, hours}]
  if jsonb_array_length(coalesce(p -> 'work', '[]')) > 0 then
    if exists (select 1 from jsonb_array_elements(p -> 'work') x left join public.activities a on a.id = nullif(x ->> 'activity_id', '')::uuid
               where a.id is null or (a.site_id is not null and a.site_id <> p_site)) then raise exception 'ACTIVITY_NEEDED' using hint = 'Pick the activity for each line.'; end if;
    if exists (select 1 from jsonb_array_elements(p -> 'work') x where coalesce(nullif(x ->> 'hours', '')::numeric, 0) <= 0) then raise exception 'BAD_HOURS'; end if;
    select sum((x ->> 'hours')::numeric) into v_w from jsonb_array_elements(p -> 'work') x;
    v_act := (p -> 'work' -> 0 ->> 'activity_id')::uuid;
  end if;
  if v_w < 0 or v_i < 0 or v_w + v_i > 24 then raise exception 'BAD_HOURS'; end if;
  if v_w + v_i = 0 and not private.stopped(p_site, null, v_date) then raise exception 'HOURS_NEEDED'; end if;
  if v_i > 0 and v_reason is null and not private.stopped(p_site, null, v_date) then raise exception 'IDLE_REASON_NEEDED'; end if;
  -- build 4.0: a machine is costed on its own hours for the whole site; which activity it served is no longer asked
  if v_act is not null and not exists (select 1 from public.activities where id = v_act and (site_id is null or site_id = p_site)) then raise exception 'NOT_FOUND'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p -> 'crew', '[]')) c left join public.trades t on t.id = (c ->> 'trade_id')::uuid
             where t.id is null or not t.plant) then raise exception 'PLANT_TRADE_ONLY'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p -> 'crew', '[]')) c
             where coalesce((c ->> 'workers')::integer, 0) not between 1 and 50 or coalesce((c ->> 'hours')::numeric, 0) not between 0.5 and 24) then raise exception 'BAD_CREW'; end if;
  if v_w + v_i + coalesce((select sum(l.hours_working + l.hours_idle) from public.plant_logs l
                            where l.machine_id = v_m.id and l.log_date = v_date and l.shift <> v_shift and l.id is distinct from v_id), 0) > 24 then
    raise exception 'DAY_OVER_24' using hint = 'Day and night logs of one machine come to more than 24 hours.';
  end if;
  v_check := private.plant_can(p_site, 'plant_check');
  if v_id is null then select * into v_old from public.plant_logs where machine_id = v_m.id and log_date = v_date and shift = v_shift;
  else select * into v_old from public.plant_logs where id = v_id and site_id = p_site; end if;
  if v_id is not null and v_old.id is null then raise exception 'NOT_FOUND'; end if;
  if v_old.id is not null then
    if v_old.status = 'approved' and not v_check then raise exception 'NOT_ALLOWED_EDIT' using hint = 'This log is checked. Ask the plant manager to return it.'; end if;
    if v_old.author_id <> v_me.id and not v_check then raise exception 'NOT_YOURS'; end if;
    if exists (select 1 from public.plant_reports r where v_old.id = any (r.log_ids) and r.status <> 'returned') then
      raise exception 'ALREADY_SENT' using hint = 'This log is in a plant manager''s daily report.'; end if;
  end if;
  v_status := case when v_check then 'approved' else 'sent' end;
  select plant_due_time into v_due from public.sites where id = p_site;
  if v_old.id is null then
    insert into public.plant_logs (site_id, machine_id, log_date, shift, location_id, activity_id, hours_working, hours_idle, idle_reason_id, note,
                                   status, author_id, author_name, checked_by, checked_name, checked_at, late, place)
    values (p_site, v_m.id, v_date, v_shift, v_loc, v_act, v_w, v_i, case when v_i > 0 then v_reason end, left(coalesce(p ->> 'note', ''), 500),
            v_status, v_me.id, v_me.full_name, case when v_check then v_me.id end, case when v_check then v_me.full_name end, case when v_check then now() end,
            (v_due is not null and (now() at time zone 'Asia/Dubai') > v_date + v_due) or (v_due is null and v_date < v_today),
            left(trim(coalesce(p ->> 'place', '')), 120))
    returning id into v_id;
  else
    v_id := v_old.id;
    update public.plant_logs set log_date = v_date, shift = v_shift, location_id = v_loc, activity_id = v_act, hours_working = v_w, hours_idle = v_i,
      idle_reason_id = case when v_i > 0 then v_reason end, note = left(coalesce(p ->> 'note', ''), 500), status = v_status, return_note = '',
      place = left(trim(coalesce(p ->> 'place', '')), 120),
      checked_by = case when v_check then v_me.id end, checked_name = case when v_check then v_me.full_name end, checked_at = case when v_check then now() end,
      updated_at = now()
    where id = v_id;
    delete from public.plant_log_crew where log_id = v_id;
    delete from public.plant_log_work where log_id = v_id;
  end if;
  insert into public.plant_log_work (log_id, activity_id, hours, line_no)
  select v_id, (x ->> 'activity_id')::uuid, (x ->> 'hours')::numeric, o::integer
  from jsonb_array_elements(coalesce(p -> 'work', '[]')) with ordinality w(x, o);
  insert into public.plant_log_crew (log_id, trade_id, workers, hours)
  select v_id, (c ->> 'trade_id')::uuid, sum((c ->> 'workers')::integer), max((c ->> 'hours')::numeric)
  from jsonb_array_elements(coalesce(p -> 'crew', '[]')) c group by 2;
  return jsonb_build_object('id', v_id, 'status', v_status);
end $$;

-- The plant manager (or the construction manager covering) checks a log: approve, or return with a note.
create or replace function public.check_plant_log(p_id uuid, p_action text, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.plant_logs; v_me public.profiles;
begin
  select * into v from public.plant_logs where id = p_id;
  if v.id is null then raise exception 'NOT_FOUND'; end if;
  select * into v_me from public.profiles where id = (select auth.uid()) and active;
  if not private.plant_can(v.site_id, 'plant_check') then raise exception 'NOT_ALLOWED'; end if;
  if p_action not in ('approve', 'return') then raise exception 'BAD_ACTION'; end if;
  if p_action = 'return' and length(trim(coalesce(p_note, ''))) < 3 then raise exception 'COMMENT_NEEDED'; end if;
  if exists (select 1 from public.plant_reports r where v.id = any (r.log_ids) and r.status <> 'returned') then raise exception 'ALREADY_SENT'; end if;
  update public.plant_logs set status = case when p_action = 'approve' then 'approved' else 'returned' end,
    checked_by = v_me.id, checked_name = v_me.full_name, checked_at = now(), return_note = case when p_action = 'return' then left(trim(p_note), 500) else '' end,
    updated_at = now()
  where id = p_id;
  return jsonb_build_object('status', case when p_action = 'approve' then 'approved' else 'returned' end);
end $$;

-- Logs waiting for a check, newest day first.
create or replace function public.plant_to_check(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.plant_can(p_site, 'plant_check') then raise exception 'NOT_ALLOWED'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'date', l.log_date, 'shift', l.shift, 'machine', m.code, 'type_key', e.key, 'type_labels', e.labels,
      'hours_working', l.hours_working, 'hours_idle', l.hours_idle, 'author', l.author_name, 'late', l.late,
      'crew', (select coalesce(sum(c.workers), 0) from public.plant_log_crew c where c.log_id = l.id)) order by l.log_date desc, m.code), '[]')
    from public.plant_logs l join public.machines m on m.id = l.machine_id join public.equipment_types e on e.id = m.equipment_id
    where l.site_id = p_site and l.status = 'sent');
end $$;

-- Machines on the site: the plant manager or an admin adds and changes them.
create or replace function public.save_machine(p_site uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid; v_code text := upper(trim(coalesce(p ->> 'code', ''))); v_ag uuid := nullif(p ->> 'agency_id', '')::uuid;
  v_loc uuid := nullif(p ->> 'location_id', '')::uuid; v_eq uuid := (p ->> 'equipment_id')::uuid;
begin
  if not (private.is_site_admin(p_site) or private.plant_can(p_site, 'plant_report')) then raise exception 'NOT_ALLOWED'; end if;
  if length(v_code) < 1 then raise exception 'CODE_NEEDED'; end if;
  if not exists (select 1 from public.equipment_types where id = v_eq and (site_id is null or site_id = p_site)) then raise exception 'NOT_FOUND'; end if;
  if v_ag is not null and not exists (select 1 from public.agencies where id = v_ag and site_id = p_site) then raise exception 'NOT_FOUND'; end if;
  if v_loc is not null and not exists (select 1 from public.locations where id = v_loc and site_id = p_site) then raise exception 'NOT_FOUND'; end if;
  if nullif(p ->> 'off_hire', '')::date < coalesce(nullif(p ->> 'on_hire', '')::date, (now() at time zone 'Asia/Dubai')::date) then raise exception 'BAD_RANGE'; end if;
  if exists (select 1 from public.machines where site_id = p_site and lower(code) = lower(v_code) and id is distinct from v_id) then
    raise exception 'NAME_TAKEN' using hint = 'Another machine has this number.'; end if;
  if v_id is null then
    insert into public.machines (site_id, equipment_id, code, agency_id, location_id, on_hire, off_hire, with_operator)
    values (p_site, v_eq, v_code, v_ag, v_loc, coalesce(nullif(p ->> 'on_hire', '')::date, (now() at time zone 'Asia/Dubai')::date), nullif(p ->> 'off_hire', '')::date,
            v_ag is not null and coalesce((p ->> 'with_operator')::boolean, false))
    returning id into v_id;
  else
    update public.machines set equipment_id = v_eq, code = v_code, agency_id = v_ag, location_id = v_loc,
      on_hire = coalesce(nullif(p ->> 'on_hire', '')::date, on_hire), off_hire = nullif(p ->> 'off_hire', '')::date,
      active = coalesce((p ->> 'active')::boolean, active),
      with_operator = v_ag is not null and coalesce((p ->> 'with_operator')::boolean, with_operator)
    where id = v_id and site_id = p_site;
    if not found then raise exception 'NOT_FOUND'; end if;
  end if;
  perform private.log(p_site, 'machine_save', v_code);
  return v_id;
end $$;

-- Machine rates: same people who set labour rates.
create or replace function public.plant_rates(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.can(p_site, 'see_costs') or private.is_site_admin(p_site)) then raise exception 'NOT_ALLOWED'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'equipment_id', equipment_id, 'agency_id', agency_id, 'rate', rate, 'idle_rate', idle_rate, 'ot_rate', ot_rate, 'from', valid_from)
            order by agency_id nulls first, equipment_id, valid_from), '[]') from public.plant_rates where site_id = p_site);
end $$;
create or replace function public.save_plant_rate(p_site uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_ag uuid := nullif(p ->> 'agency_id', '')::uuid; v_eq uuid := (p ->> 'equipment_id')::uuid; v_rate numeric := nullif(p ->> 'rate', '')::numeric;
  v_idle numeric := nullif(p ->> 'idle_rate', '')::numeric; v_from date := nullif(p ->> 'from', '')::date;
  v_ot numeric := nullif(p ->> 'ot_rate', '')::numeric;
begin
  if not private.can_set_rates(p_site) then raise exception 'NOT_ALLOWED'; end if;
  if not exists (select 1 from public.equipment_types where id = v_eq and (site_id is null or site_id = p_site)) then raise exception 'NOT_FOUND'; end if;
  if v_ag is not null and not exists (select 1 from public.agencies where id = v_ag and site_id = p_site) then raise exception 'NOT_FOUND'; end if;
  if v_from is null then
    v_from := case when exists (select 1 from public.plant_rates where site_id = p_site and equipment_id = v_eq and agency_id is not distinct from v_ag)
                   then (now() at time zone 'Asia/Dubai')::date else '2000-01-01'::date end;
  end if;
  delete from public.plant_rates where site_id = p_site and equipment_id = v_eq and agency_id is not distinct from v_ag and valid_from = v_from;
  if v_rate is not null then
    if v_rate <= 0 or v_rate >= 100000 or (v_idle is not null and (v_idle < 0 or v_idle >= 100000))
       or (v_ot is not null and (v_ot < 0 or v_ot >= 100000)) then raise exception 'BAD_RATE'; end if;
    insert into public.plant_rates (site_id, equipment_id, agency_id, rate, idle_rate, ot_rate, valid_from) values (p_site, v_eq, v_ag, v_rate, v_idle, v_ot, v_from);
  end if;
  perform private.log(p_site, 'plant_rate_set', coalesce((select name from public.agencies where id = v_ag), 'all suppliers') || ' · ' ||
    coalesce((select key from public.equipment_types where id = v_eq), '') || ' · ' || coalesce(v_rate::text, 'removed') || ' from ' || v_from);
end $$;

-- Plant figures for the dashboard (same dates and places), with the site total when costs may be seen.
create or replace function public.plant_summary(p_site uuid, f jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_from date := (f ->> 'from')::date; v_to date := (f ->> 'to')::date; v_locs uuid[]; v_lang text; v_costs boolean;
  v_today date := (now() at time zone 'Asia/Dubai')::date; v_fig jsonb; v_lab numeric; v_workers numeric; v_pc numeric := 0; v_ids uuid[];
begin
  if not private.is_member(p_site) then raise exception 'NOT_ON_SITE'; end if;
  if not (private.plant_can(p_site, 'plant_view') or private.plant_can(p_site, 'plant_log') or private.can(p_site, 'loc_dashboard') or private.can(p_site, 'exec_dashboard'))
    then raise exception 'NOT_ALLOWED'; end if;
  if v_from is null or v_to is null or v_to < v_from or v_to - v_from > 1100 then raise exception 'BAD_RANGE'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  v_costs := private.can(p_site, 'see_costs');
  v_locs := private.plant_locs(p_site);
  if coalesce(jsonb_array_length(f -> 'locations'), 0) > 0 then
    select coalesce(array_agg(x), '{}') into v_locs from unnest(v_locs) x where x in (select (jsonb_array_elements_text(f -> 'locations'))::uuid);
  end if;
  v_fig := private.plant_figures(p_site, v_from, v_to, v_locs, null, v_costs, v_lang);
  select coalesce(sum(r.workers), 0) into v_workers from public.reports r
  where r.site_id = p_site and r.report_date between v_from and v_to and r.status <> 'returned' and r.location_id = any (v_locs);
  if v_costs then
    select coalesce(array_agg(r.id), '{}') into v_ids from public.reports r
      where r.site_id = p_site and r.report_date between v_from and v_to and r.status <> 'returned' and r.location_id = any (v_locs);
    select coalesce(sum(c.cost), 0) into v_lab from private.report_costs(v_ids) c;
    -- build 3.9: operators and riggers on crew reports are plant cost
    select coalesce(sum(c.cost), 0) into v_pc from private.report_plant_crew(v_ids) c;
  end if;
  return v_fig || jsonb_build_object(
    'has_machines', exists (select 1 from public.machines where site_id = p_site),
    'plant_site_only', coalesce(jsonb_array_length(f -> 'locations'), 0) > 0,
    'crew_on_reports', case when v_costs then round(v_pc, 2) end,
    'missing', case when v_to >= v_today and v_from <= v_today then private.plant_missing(p_site, v_today, v_locs) else '[]'::jsonb end,
    'site_total', jsonb_build_object('construction_workers', v_workers, 'plant_workers', v_fig -> 'totals' -> 'crew_workers',
        'workers', v_workers + (v_fig -> 'totals' ->> 'crew_workers')::numeric,
        'labour_cost', case when v_costs then round(v_lab, 2) end, 'plant_cost', case when v_costs then round((v_fig -> 'totals' ->> 'cost')::numeric + v_pc, 2) end,
        'total_cost', case when v_costs then round(v_lab + (v_fig -> 'totals' ->> 'cost')::numeric + v_pc, 2) end));
end $$;

-- The plant manager's daily report: checked logs of one day, signed, straight to the project manager.
create or replace function public.send_plant_report(p_site uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles; v_date date := (p ->> 'report_date')::date; v_ids uuid[]; v_id uuid := nullif(p ->> 'id', '')::uuid; v_old public.plant_reports;
  v_n integer; v_code text; v_s public.sites;
begin
  select * into v_me from public.profiles where id = (select auth.uid()) and active;
  if v_me.id is null then raise exception 'INACTIVE'; end if;
  if not private.plant_can(p_site, 'plant_report') then raise exception 'NOT_ALLOWED'; end if;
  if v_date is null then raise exception 'BAD_DATE'; end if;
  perform private.check_signature(p ->> 'signature');
  select coalesce(array_agg(l.id), '{}') into v_ids from public.plant_logs l
  where l.site_id = p_site and l.log_date = v_date and l.id in (select (jsonb_array_elements_text(coalesce(p -> 'log_ids', '[]')))::uuid);
  if cardinality(v_ids) = 0 then raise exception 'NOTHING_TO_SEND' using hint = 'Pick at least one machine log.'; end if;
  if exists (select 1 from public.plant_logs where id = any (v_ids) and status <> 'approved') then
    raise exception 'NOT_ALL_APPROVED' using hint = 'Check every log first, or leave it out.'; end if;
  if exists (select 1 from public.plant_reports r where r.status <> 'returned' and r.id is distinct from v_id and r.log_ids && v_ids) then
    raise exception 'ALREADY_SENT' using hint = 'One of these logs is already in another daily report.'; end if;
  select * into v_s from public.sites where id = p_site;
  if v_id is not null then
    select * into v_old from public.plant_reports where id = v_id and site_id = p_site for update;
    if v_old.id is null then raise exception 'NOT_FOUND'; end if;
    if v_old.author_id <> v_me.id then raise exception 'NOT_YOURS'; end if;
    update public.plant_reports set log_ids = v_ids, notes = left(coalesce(p ->> 'notes', ''), 2000), signature = p ->> 'signature', status = 'sent',
      sent_at = now(), review_note = '', reviewed_by = null, reviewed_name = null, reviewed_at = null where id = v_id;
  else
    select count(*) + 1 into v_n from public.plant_reports where site_id = p_site;
    v_code := coalesce(nullif(v_s.report_prefix, ''), v_s.code) || '-PR-' || lpad(v_n::text, 4, '0');
    insert into public.plant_reports (site_id, report_date, code, log_ids, notes, author_id, author_name, author_role, signature, late)
    values (p_site, v_date, v_code, v_ids, left(coalesce(p ->> 'notes', ''), 2000), v_me.id, v_me.full_name, v_me.role, p ->> 'signature',
            v_s.manager_due_time is not null and (now() at time zone 'Asia/Dubai') > (v_date + v_s.manager_due_time
              + case when v_s.manager_due_time < '12:00' then interval '1 day' else interval '0' end))
    returning id into v_id;
  end if;
  perform private.log(p_site, 'plant_report', coalesce(v_code, v_old.code));
  return jsonb_build_object('id', v_id, 'code', (select code from public.plant_reports where id = v_id));
end $$;

-- Who accepts a plant report: the person its author reports to, else anyone who may send reports back.
create or replace function private.plant_report_reviewer(p_report uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.plant_reports r left join public.site_members m on m.site_id = r.site_id and m.user_id = r.author_id
    where r.id = p_report and r.author_id <> (select auth.uid()) and (
      (m.reports_to is not null and m.reports_to = (select auth.uid()))
      or (m.reports_to is null and private.can(r.site_id, 'send_back'))
      or private.is_site_admin(r.site_id)))
$$;

create or replace function public.list_plant_reports(p_site uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.plant_can(p_site, 'plant_view') or private.plant_can(p_site, 'plant_report') or private.can(p_site, 'send_back') or private.can(p_site, 'exec_dashboard'))
    then raise exception 'NOT_ALLOWED'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code, 'date', r.report_date, 'status', r.status, 'author', r.author_name, 'late', r.late,
      'machines', cardinality(r.log_ids), 'waiting_on_me', r.status = 'sent' and private.plant_report_reviewer(r.id)) order by r.report_date desc, r.code desc), '[]')
    from public.plant_reports r where r.site_id = p_site and r.report_date between p_from and p_to);
end $$;

create or replace function public.get_plant_report(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.plant_reports; v_lang text;
begin
  select * into v from public.plant_reports where id = p_id;
  if v.id is null then raise exception 'NOT_FOUND'; end if;
  if not (private.plant_can(v.site_id, 'plant_view') or private.plant_can(v.site_id, 'plant_report') or private.can(v.site_id, 'send_back')
          or private.can(v.site_id, 'exec_dashboard') or private.plant_report_reviewer(p_id)) then raise exception 'NOT_ALLOWED'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  return jsonb_build_object(
    'report', to_jsonb(v) - 'signature' || jsonb_build_object('signature', v.signature),
    'figures', private.plant_figures(v.site_id, v.report_date, v.report_date, (select coalesce(array_agg(id), '{}') from public.locations where site_id = v.site_id),
                                     v.log_ids, private.can(v.site_id, 'see_costs'), v_lang),
    'logs', (select coalesce(jsonb_agg(jsonb_build_object('machine', m.code, 'type_key', e.key, 'type_labels', e.labels, 'location', coalesce(nullif(l.place, ''), lo.name, ''),
        'activity', coalesce((select string_agg(private.label(a.labels, a.key, v_lang) || ' ' || x.hours || ' h', ', ' order by x.line_no) from public.plant_log_work x
                               join public.activities a on a.id = x.activity_id where x.log_id = l.id),
                             (select private.label(a.labels, a.key, v_lang) from public.activities a where a.id = l.activity_id)),
        'hours_working', l.hours_working, 'hours_idle', l.hours_idle,
        'idle_reason', (select private.label(i.labels, i.key, v_lang) from public.idle_reasons i where i.id = l.idle_reason_id),
        'crew', (select coalesce(sum(c.workers), 0) from public.plant_log_crew c where c.log_id = l.id), 'author', l.author_name, 'note', l.note) order by m.code), '[]')
      from public.plant_logs l join public.machines m on m.id = l.machine_id join public.equipment_types e on e.id = m.equipment_id
      left join public.locations lo on lo.id = l.location_id where l.id = any (v.log_ids)),
    'can', jsonb_build_object('accept', v.status = 'sent' and private.plant_report_reviewer(p_id), 'return', v.status = 'sent' and private.plant_report_reviewer(p_id),
                              'resend', v.status = 'returned' and v.author_id = (select auth.uid())));
end $$;

create or replace function public.review_plant_report(p_id uuid, p_action text, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.plant_reports; v_me public.profiles;
begin
  select * into v from public.plant_reports where id = p_id for update;
  if v.id is null then raise exception 'NOT_FOUND'; end if;
  if v.status <> 'sent' or not private.plant_report_reviewer(p_id) then raise exception 'NOT_ALLOWED'; end if;
  if p_action not in ('accept', 'return') then raise exception 'BAD_ACTION'; end if;
  if p_action = 'return' and length(trim(coalesce(p_note, ''))) < 3 then raise exception 'COMMENT_NEEDED'; end if;
  select * into v_me from public.profiles where id = (select auth.uid());
  update public.plant_reports set status = case when p_action = 'accept' then 'accepted' else 'returned' end, reviewed_by = v_me.id,
    reviewed_name = v_me.full_name, reviewed_at = now(), review_note = left(coalesce(trim(p_note), ''), 1000) where id = p_id;
  return jsonb_build_object('status', case when p_action = 'accept' then 'accepted' else 'returned' end);
end $$;
revoke execute on function private.plant_cover(uuid), private.plant_can(uuid, text), private.plant_rate_on(uuid, uuid, uuid, date),
  private.plant_lines(uuid, date, date, uuid[]), private.plant_figures(uuid, date, date, uuid[], uuid[], boolean, text),
  private.plant_missing(uuid, date, uuid[]), private.plant_locs(uuid), private.plant_report_reviewer(uuid) from public, anon, authenticated;

-- ------------------------------------------------------ build 3.9: agreeing norms
-- Anyone with the norms tick (engineers, construction managers ...) proposes a norm or asks for one to be reviewed,
-- with a reason and a figure. Either side can answer with its own figure. Only the project manager or an executive
-- approves: the agreed figure becomes the one norm for the activity on every site. The old norm stays in force until then.
-- A project manager or executive can set a norm straight away; the others can still question it.
create table if not exists public.norm_proposals (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  activity_id uuid not null references public.activities (id) on delete cascade,
  kind text not null check (kind in ('new', 'review')),
  rate numeric(12,3) not null check (rate > 0),
  status text not null default 'open' check (status in ('open', 'agreed', 'withdrawn')),
  reason text not null default '',
  by_id uuid references public.profiles (id), by_name text not null, by_role text,
  thread jsonb not null default '[]',
  decided_name text, decided_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.norm_proposals add column if not exists crew jsonb;   -- build 5.6, as in activity_norms
alter table public.norm_proposals add column if not exists hours numeric(5,2);
alter table public.norm_proposals add column if not exists quantity numeric(14,4);
do $$ begin if (select numeric_scale from information_schema.columns where table_schema = 'public' and table_name = 'norm_proposals' and column_name = 'rate') < 6 then
  alter table public.norm_proposals alter column rate type numeric(18,6); end if; end $$;
create unique index if not exists norm_proposals_one_open on public.norm_proposals (activity_id) where status = 'open';
alter table public.norm_proposals enable row level security;
revoke all on public.norm_proposals from anon, authenticated;
grant all on public.norm_proposals to service_role;
grant select on public.norm_proposals to authenticated;
drop policy if exists sel on public.norm_proposals;
create policy sel on public.norm_proposals for select to authenticated using (private.is_member(site_id));

-- p: {activity_id, rate or crew + hours + quantity, reason, from and unit (approvers only)}
create or replace function public.propose_norm(p_site uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_act uuid := (p ->> 'activity_id')::uuid; v_rate numeric := nullif(p ->> 'rate', '')::numeric; v_me public.profiles;
  v_id uuid; v_appr boolean := private.norm_approver(p_site); v_has boolean; v_b jsonb;
begin
  if not (private.can(p_site, 'set_norms') or v_appr) then raise exception 'NOT_ALLOWED_NORMS'; end if;
  v_b := private.norm_basis(p_site, p, v_appr); v_rate := coalesce((v_b ->> 'rate')::numeric, v_rate);
  if v_rate is null or v_rate <= 0 then raise exception 'BAD_RATE'; end if;
  if not exists (select 1 from public.activities where id = v_act and (site_id is null or site_id = p_site)) then raise exception 'NOT_FOUND'; end if;
  if exists (select 1 from public.norm_proposals where activity_id = v_act and status = 'open') then
    raise exception 'NORM_OPEN' using hint = 'This norm is already being reviewed. Answer there.'; end if;
  if not v_appr and length(trim(coalesce(p ->> 'reason', ''))) < 3 then raise exception 'REASON_NEEDED'; end if;
  select * into v_me from public.profiles where id = (select auth.uid());
  v_has := exists (select 1 from public.activity_norms where activity_id = v_act);
  insert into public.norm_proposals (site_id, activity_id, kind, rate, status, reason, by_id, by_name, by_role, decided_name, decided_at, crew, hours, quantity)
  values (p_site, v_act, case when v_has then 'review' else 'new' end, v_rate, case when v_appr then 'agreed' else 'open' end,
          left(trim(coalesce(p ->> 'reason', '')), 300), v_me.id, v_me.full_name, v_me.role,
          case when v_appr then v_me.full_name end, case when v_appr then now() end, v_b -> 'crew', (v_b ->> 'hours')::numeric, (v_b ->> 'quantity')::numeric)
  returning id into v_id;
  if v_appr then
    perform private.set_unit(v_act, p ->> 'unit');
    perform private.put_norm(p_site, v_act, v_rate, coalesce(nullif(p ->> 'from', '')::date, (now() at time zone 'Asia/Dubai')::date), coalesce(p ->> 'reason', ''), v_b);
  end if;
  perform private.log(p_site, case when v_appr then 'norm_set' else 'norm_proposed' end, (select key from public.activities where id = v_act) || ' · ' || v_rate);
  return v_id;
end $$;

-- p: {action: counter | approve | withdraw, rate or crew + hours + quantity (counter; approve may change it), note, from and unit (approve)}
create or replace function public.respond_norm(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.norm_proposals; v_me public.profiles; v_rate numeric := nullif(p ->> 'rate', '')::numeric; v_act text := p ->> 'action'; v_b jsonb;
begin
  select * into v from public.norm_proposals where id = p_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v.status <> 'open' then raise exception 'NORM_CLOSED'; end if;
  select * into v_me from public.profiles where id = (select auth.uid());
  if v_act = 'approve' then
    if not private.norm_approver(v.site_id) then raise exception 'NOT_ALLOWED_NORMS'; end if;
    v_b := private.norm_basis(v.site_id, p, true);
    if v_b is null and (v_rate is null or v_rate = v.rate) and v.crew is not null then v_b := jsonb_build_object('crew', v.crew, 'hours', v.hours, 'quantity', v.quantity, 'rate', v.rate); end if;
    v_rate := coalesce((v_b ->> 'rate')::numeric, v_rate, v.rate);
    perform private.set_unit(v.activity_id, p ->> 'unit');
    perform private.put_norm(v.site_id, v.activity_id, v_rate, coalesce(nullif(p ->> 'from', '')::date, (now() at time zone 'Asia/Dubai')::date),
      left(coalesce(nullif(trim(p ->> 'note'), ''), v.reason), 300), v_b);
    update public.norm_proposals set status = 'agreed', rate = v_rate, crew = v_b -> 'crew', hours = (v_b ->> 'hours')::numeric, quantity = (v_b ->> 'quantity')::numeric, decided_name = v_me.full_name, decided_at = now(),
      thread = thread || jsonb_build_array(jsonb_build_object('by', v_me.full_name, 'role', v_me.role, 'action', 'approve', 'rate', v_rate, 'crew', v_b -> 'crew', 'hours', v_b -> 'hours', 'quantity', v_b -> 'quantity', 'note', left(coalesce(p ->> 'note', ''), 300), 'at', now()))
    where id = p_id;
  elsif v_act = 'counter' then
    if not (private.can(v.site_id, 'set_norms') or private.norm_approver(v.site_id)) then raise exception 'NOT_ALLOWED_NORMS'; end if;
    v_b := private.norm_basis(v.site_id, p, private.norm_approver(v.site_id)); v_rate := coalesce((v_b ->> 'rate')::numeric, v_rate);
    if v_rate is null or v_rate <= 0 then raise exception 'BAD_RATE'; end if;
    if length(trim(coalesce(p ->> 'note', ''))) < 3 then raise exception 'REASON_NEEDED'; end if;
    update public.norm_proposals set rate = v_rate, crew = v_b -> 'crew', hours = (v_b ->> 'hours')::numeric, quantity = (v_b ->> 'quantity')::numeric,
      thread = thread || jsonb_build_array(jsonb_build_object('by', v_me.full_name, 'role', v_me.role, 'action', 'counter', 'rate', v_rate, 'crew', v_b -> 'crew', 'hours', v_b -> 'hours', 'quantity', v_b -> 'quantity', 'note', left(p ->> 'note', 300), 'at', now()))
    where id = p_id;
  elsif v_act = 'withdraw' then
    if not (v.by_id = v_me.id or private.norm_approver(v.site_id)) then raise exception 'NOT_ALLOWED_NORMS'; end if;
    update public.norm_proposals set status = 'withdrawn', decided_name = v_me.full_name, decided_at = now(),
      thread = thread || jsonb_build_array(jsonb_build_object('by', v_me.full_name, 'role', v_me.role, 'action', 'withdraw', 'note', left(coalesce(p ->> 'note', ''), 300), 'at', now()))
    where id = p_id;
  else raise exception 'BAD_ACTION';
  end if;
  perform private.log(v.site_id, 'norm_' || v_act, (select key from public.activities where id = v.activity_id) || coalesce(' · ' || v_rate, ''));
end $$;

-- Open proposals and the last decisions, for the Norms screen.
create or replace function public.norm_proposals(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.can(p_site, 'set_norms') or private.norm_approver(p_site)) then raise exception 'NOT_ALLOWED_NORMS'; end if;
  return jsonb_build_object('approver', private.norm_approver(p_site), 'me', (select auth.uid()),
    -- build 5.6: activities whose unit is already used by figures, and the ones switched off
    'unit_used', (select coalesce(jsonb_agg(a.id), '[]') from public.activities a where a.active and (a.site_id is null or a.site_id = p_site) and private.unit_used(a.id)),
    'off', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'key', a.key, 'labels', a.labels) order by a.sort_order, a.key), '[]')
            from public.activities a where not a.active and (a.site_id is null or a.site_id = p_site)),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'activity_id', n.activity_id, 'kind', n.kind, 'rate', n.rate, 'status', n.status,
        'crew', private.crew_named(n.crew), 'hours', n.hours, 'quantity', n.quantity,
        'reason', n.reason, 'by', n.by_name, 'by_id', n.by_id, 'role', n.by_role, 'thread', (select coalesce(jsonb_agg(x.value || jsonb_build_object('crew', private.crew_named(x.value -> 'crew')) order by x.ordinality), '[]') from jsonb_array_elements(n.thread) with ordinality x), 'site', s.name, 'decided', n.decided_name,
        'decided_at', n.decided_at, 'at', n.created_at) order by n.created_at desc), '[]')
      from public.norm_proposals n join public.sites s on s.id = n.site_id
      where n.status = 'open' or n.created_at > now() - interval '60 days'));
end $$;
revoke execute on function private.norm_approver(uuid) from public, anon, authenticated;

-- build 5.6: from the Norms screen, whoever puts norms in force renames an activity or switches it off or on. The same list
-- is used by every site, like the norms. p: {labels, active}
create or replace function public.save_norm_activity(p_site uuid, p_activity uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_labels jsonb;
begin
  if not private.norm_approver(p_site) then raise exception 'NOT_ALLOWED_NORMS'; end if;
  if p ? 'labels' then
    select jsonb_object_agg(k, left(trim(p -> 'labels' ->> k), 60)) into v_labels from unnest(array['en', 'hi', 'ur', 'ar']) k where trim(coalesce(p -> 'labels' ->> k, '')) <> '';
    if length(coalesce(v_labels ->> 'en', '')) < 2 then raise exception 'NAME_NEEDED'; end if;
  end if;
  update public.activities set labels = coalesce(v_labels, labels), active = coalesce((p ->> 'active')::boolean, active)
  where id = p_activity and (site_id is null or site_id = p_site);
  if not found then raise exception 'NOT_FOUND'; end if;
  perform private.log(p_site, 'norm_activity', (select key || case when active then '' else ' (off)' end from public.activities where id = p_activity));
end $$;

-- ------------------------------------------------------ build 3.8: subcontractor unit rates
create or replace function public.sub_rates(p_site uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.can(p_site, 'see_costs') or private.is_site_admin(p_site)) then raise exception 'NOT_ALLOWED'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'agency_id', agency_id, 'activity_id', activity_id, 'rate', rate, 'from', valid_from)
            order by agency_id, activity_id, valid_from), '[]') from public.sub_rates where site_id = p_site);
end $$;

-- p: {agency_id (a subcontractor), activity_id, rate (empty = remove the rate starting that day), from}
create or replace function public.save_sub_rate(p_site uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_ag uuid := nullif(p ->> 'agency_id', '')::uuid; v_act uuid := (p ->> 'activity_id')::uuid;
  v_rate numeric := nullif(p ->> 'rate', '')::numeric; v_from date := nullif(p ->> 'from', '')::date; v_lock date;
begin
  if not private.can_set_rates(p_site) then raise exception 'NOT_ALLOWED'; end if;
  if not exists (select 1 from public.agencies where id = v_ag and site_id = p_site and kind = 'sub') then raise exception 'NOT_FOUND'; end if;
  if not exists (select 1 from public.activities where id = v_act and (site_id is null or site_id = p_site)) then raise exception 'NOT_FOUND'; end if;
  if v_from is null then
    v_from := case when exists (select 1 from public.sub_rates where site_id = p_site and agency_id = v_ag and activity_id = v_act)
                   then (now() at time zone 'Asia/Dubai')::date else '2000-01-01'::date end;
  end if;
  v_lock := private.rates_signed_until(p_site, v_ag);
  if p ->> 'from' is null and v_lock is not null and v_from <= v_lock then v_from := v_lock + 1; end if;
  if v_lock is not null and v_from <= v_lock then
    raise exception 'RATE_SIGNED' using hint = 'The QS signed man-hours up to ' || to_char(v_lock, 'DD Mon YYYY') || '. Pick a start date after that.';
  end if;
  delete from public.sub_rates where site_id = p_site and agency_id = v_ag and activity_id = v_act and valid_from = v_from;
  if v_rate is not null then
    if v_rate <= 0 or v_rate >= 1000000 then raise exception 'BAD_RATE'; end if;
    insert into public.sub_rates (site_id, agency_id, activity_id, rate, valid_from) values (p_site, v_ag, v_act, v_rate, v_from);
  end if;
  perform private.log(p_site, 'sub_rate_set', (select name from public.agencies where id = v_ag) || ' · ' ||
    coalesce((select key from public.activities where id = v_act), '') || ' · ' || coalesce(v_rate::text, 'removed') || ' from ' || v_from);
end $$;
revoke execute on function private.sub_rate_on(uuid, uuid, uuid, date) from public, anon, authenticated;


-- ================================================================ build 5.1: rework
-- The foreman only logs the work his crew did. The engineer who checks the report says whether some of it was rework and
-- which earlier work it redoes. The redone quantity stays in efficiency, workers and man-hours (the crew did it), and is
-- left out of progress, targets and QS quantities (private.plan_quantity). Time and labour cost of rework: rework_summary.
create or replace function private.can_mark_rework(r public.reports)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(r.gaps, '[]') = '[]' and private.can_see_report(r.id) and private.can_see_location(r.location_id)
    and (private.can(r.site_id, 'verify') or private.can(r.site_id, 'approve'))
    and ((r.status in ('submitted', 'verified') and r.author_id <> (select auth.uid()))
      -- his own crew report counts as approved when he sends it: he can mark it until it is in a daily report
      or (r.self_approved and r.status = 'approved' and r.author_id = (select auth.uid())
          and not exists (select 1 from public.rollups x where r.id = any (x.report_ids) and x.status <> 'returned')))
$$;
create or replace function private.rework_info(w public.report_work)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when w.rework_qty is not null then jsonb_build_object('qty', w.rework_qty, 'reason', w.rework_reason, 'by', w.rework_by, 'at', w.rework_at,
    'of', w.rework_report, 'first', (select jsonb_build_object('code', o.report_code, 'date', o.report_date, 'floor', o.floor, 'author', o.author_name,
             'quantity', (select sum(private.plan_quantity(x)) from public.report_work x where x.report_id = o.id and x.activity_id = w.activity_id))
           from public.reports o where o.id = w.rework_report)) end
$$;
-- A hint for the engineer: the planned quantity of this place (or the site) was already approved before this report.
create or replace function private.rework_likely(w public.report_work)
returns boolean language sql stable security definer set search_path = '' as $$
  select w.rework_qty is null and coalesce((
    select (select coalesce(sum(private.plan_quantity(x)), 0) from public.report_work x join public.reports o on o.id = x.report_id
            where o.site_id = r.site_id and x.activity_id = w.activity_id and o.status = 'approved' and o.id <> r.id and o.report_date <= r.report_date
              and (pl.location_id is null or o.location_id = pl.location_id) and (pl.start_date is null or o.report_date >= pl.start_date)) >= pl.planned_qty
    from public.reports r join public.activity_plans pl on pl.site_id = r.site_id and pl.activity_id = w.activity_id and (pl.location_id = r.location_id or pl.location_id is null)
    where r.id = w.report_id order by pl.location_id nulls last limit 1), false)
$$;

-- The earlier work a line may be redoing: same place and activity, the same floor first, then the latest.
create or replace function public.rework_choices(p_work uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_w public.report_work; v_r public.reports;
begin
  select * into v_w from public.report_work where id = p_work;
  select * into v_r from public.reports where id = v_w.report_id;
  if v_r.id is null or not private.can_mark_rework(v_r) then raise exception 'NOT_ALLOWED'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(z) - 'same' - 'n' order by z.same desc, z.date desc, z.n desc), '[]') from (
    select o.id, o.report_code code, o.report_date date, o.floor, o.author_name author, x.q quantity, o.created_at n, lower(trim(o.floor)) = lower(trim(v_r.floor)) same,
      (select coalesce(sum(y.rework_qty), 0) from public.report_work y join public.reports yr on yr.id = y.report_id
       where y.rework_report = o.id and y.activity_id = v_w.activity_id and y.id <> v_w.id and yr.status <> 'returned') redone
    from public.reports o cross join lateral (select sum(private.plan_quantity(y)) q from public.report_work y where y.report_id = o.id and y.activity_id = v_w.activity_id) x
    where o.site_id = v_r.site_id and o.location_id = v_r.location_id and o.id <> v_r.id and o.status <> 'returned' and o.report_date <= v_r.report_date and x.q > 0
    order by 8 desc, o.report_date desc, o.created_at desc limit 40) z);
end $$;

-- p: {qty (empty or 0 = not rework), of (the earlier report; empty = from before the app), reason}
create or replace function public.mark_rework(p_work uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_w public.report_work; v_r public.reports; v_qty numeric := round(coalesce(nullif(p ->> 'qty', '')::numeric, 0), 2);
  v_of uuid := nullif(p ->> 'of', '')::uuid; v_reason text := nullif(p ->> 'reason', '');
begin
  select r.* into v_r from public.reports r where r.id = (select report_id from public.report_work where id = p_work) for update;
  select * into v_w from public.report_work where id = p_work;
  if v_r.id is null or v_w.id is null or not private.can_mark_rework(v_r) then raise exception 'NOT_ALLOWED'; end if;
  if v_qty < 0 or v_qty > coalesce(v_w.quantity, 0) then raise exception 'REWORK_QTY' using hint = 'The rework cannot be more than the quantity on this line.'; end if;
  if v_reason not in ('poor', 'damaged', 'drawing', 'other') then raise exception 'BAD_ACTION'; end if;
  if v_qty > 0 and v_of is not null and not exists (
      select 1 from public.reports o join public.report_work x on x.report_id = o.id and x.activity_id = v_w.activity_id
      where o.id = v_of and o.id <> v_r.id and o.site_id = v_r.site_id and o.location_id = v_r.location_id and o.status <> 'returned' and o.report_date <= v_r.report_date) then
    raise exception 'NOT_FOUND'; end if;
  update public.report_work set rework_qty = nullif(v_qty, 0), rework_report = case when v_qty > 0 then v_of end, rework_reason = case when v_qty > 0 then v_reason end,
    rework_by = case when v_qty > 0 then (select full_name from public.profiles where id = (select auth.uid())) end, rework_at = case when v_qty > 0 then now() end
  where id = p_work returning * into v_w;
  return coalesce(private.rework_info(v_w), '{}');
end $$;

-- Labour cost of each work line. "missing": a trade on the line (or the subcontractor's activity) has no rate, so the cost
-- is not known and is left empty rather than shown too low.
create or replace function private.line_costs(p_works uuid[])
returns table (work_id uuid, cost numeric)
language sql stable security definer set search_path = '' as $$
  with w as materialized (select w.id, w.report_id, w.activity_id, w.quantity, w.trades, r.site_id, r.report_date, r.agency_id, g.kind from public.report_work w
             join public.reports r on r.id = w.report_id left join public.agencies g on g.id = r.agency_id where w.id = any (p_works)),
  wc as materialized (select * from private.work_costs(array(select distinct report_id from w))),
  -- the trades of each report without a rate, looked up once
  nr as materialized (select rl.report_id, rl.trade_id from public.report_labour rl join public.trades t on t.id = rl.trade_id and not t.plant
         where rl.report_id in (select report_id from w where kind is distinct from 'sub') and rl.workers > 0 and private.trade_mh_cost(rl.report_id, rl.trade_id) is null)
  select w.id, case when w.kind = 'sub' then w.quantity * private.sub_rate_on(w.site_id, w.agency_id, w.activity_id, w.report_date)
                    when not exists (select 1 from nr where nr.report_id = w.report_id and (jsonb_array_length(coalesce(w.trades, '[]')) = 0
                           or nr.trade_id in (select (y ->> 'trade_id')::uuid from jsonb_array_elements(w.trades) y))) then wc.cost end
  from w left join wc on wc.work_id = w.id
$$;

-- The approved work lines that the man-hour figures are built from. mh = man-hours booked on the line, rework_mh = the part
-- of them that was rework, good = the quantity counted once, rate = the norm on the report's date (its first norm, if it was
-- set later), counts = not before the plan's "count from" date.
create or replace function private.approved_lines(p_site uuid, p_locs uuid[], p_activity uuid, p_agency uuid)
returns table (id uuid, report_id uuid, activity_id uuid, location_id uuid, agency_id uuid, report_date date, shift text, q numeric, good numeric, rq numeric,
               reason text, mh numeric, rmh numeric, rate numeric, counts boolean)
language sql stable security definer set search_path = '' as $$
  select w.id, w.report_id, w.activity_id, r.location_id, r.agency_id, r.report_date, r.shift, w.quantity, private.plan_quantity(w), coalesce(w.rework_qty, 0),
    w.rework_reason, h.mh, h.mh * coalesce(w.rework_qty, 0) / w.quantity, n.rate, r.report_date >= coalesce(pt.start_date, ps.start_date, r.report_date)
  from public.report_work w join public.reports r on r.id = w.report_id
  cross join lateral (select w.workers * coalesce(w.hours, r.normal_hours + r.ot_hours) mh) h
  left join public.activity_plans pt on pt.site_id = p_site and pt.activity_id = w.activity_id and pt.location_id = r.location_id
  left join public.activity_plans ps on ps.site_id = p_site and ps.activity_id = w.activity_id and ps.location_id is null
  left join lateral (select an.rate from public.activity_norms an where an.activity_id = w.activity_id
    order by an.effective_from <= r.report_date desc, case when an.effective_from <= r.report_date then an.effective_from end desc nulls last, an.effective_from, an.set_at desc limit 1) n on true
  where r.site_id = p_site and r.status = 'approved' and r.incomplete is not true and w.quantity > 0 and r.location_id = any (p_locs)
    and (p_activity is null or w.activity_id = p_activity) and (p_agency is null or r.agency_id = p_agency)
$$;

-- For each activity: the man-hours it should have taken, the man-hours spent, and the rework inside them. Approved reports only.
--   to_date (from the start of the project, or the plan's "count from" date):
--     plan_mh    planned quantity / the norm in force today (empty without a plan or a norm)
--     should_mh  good work, counted once / the norm on each report's date (its first norm, if it was set later)
--     spent_mh   all man-hours booked on the activity, rework included; idle time is not in it
--     over_mh    spent_mh - should_mh; rework_mh is inside it, other_mh is the rest (minus = quicker than the norm)
--     rework_cost, spent_cost  labour cost of the rework, and of all the hours spent; no_rate_mh and spent_no_rate_mh are the
--                hours in each whose cost is not known because a labour rate is missing
--   Each activity also comes per location and per contractor, so a subcontractor needs no new code.
--   period, items: the rework in the chosen dates. Costs only with "see costs".
-- f: the dashboard's filters. locations, activity_id and agency_id change everything; dates, shift and trade_id only period and items.
create or replace function public.rework_summary(p_site uuid, f jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_lang text; v_locs uuid[]; v_cost boolean := private.can(p_site, 'see_costs'); v_plans boolean := private.can(p_site, 'see_plans') or private.is_site_admin(p_site);
  v_today date := (now() at time zone 'Asia/Dubai')::date; v_from date := coalesce(nullif(f ->> 'from', '')::date, '2000-01-01'); v_to date; v_out jsonb;
  v_act uuid := nullif(f ->> 'activity_id', '')::uuid; v_ag uuid := nullif(f ->> 'agency_id', '')::uuid; v_trade text; v_all boolean;
begin
  if not private.is_member(p_site) then raise exception 'NOT_ON_SITE'; end if;
  if not (private.can(p_site, 'exec_dashboard') or private.can(p_site, 'loc_dashboard')) then raise exception 'NOT_ALLOWED_DASHBOARD'; end if;
  v_to := coalesce(nullif(f ->> 'to', '')::date, v_today);
  select language into v_lang from public.profiles where id = (select auth.uid());
  select coalesce(array_agg(x), '{}') into v_locs from private.my_locations(p_site) x
  where coalesce(jsonb_array_length(f -> 'locations'), 0) = 0 or x in (select (jsonb_array_elements_text(f -> 'locations'))::uuid);
  v_all := not exists (select 1 from public.locations l where l.site_id = p_site and l.active and l.id <> all (v_locs));
  select key into v_trade from public.trades where id = nullif(f ->> 'trade_id', '')::uuid;
  with w as materialized (select * from private.approved_lines(p_site, v_locs, v_act, v_ag)),
  c as materialized (select * from private.line_costs(case when v_cost then array(select id from w) else '{}' end)),
  d as materialized (select w.*, c.cost is null nr, c.cost all_cost, c.cost * w.rq / w.q cost from w left join c on c.work_id = w.id),
  e as (select d.* from d join public.activities y on y.id = d.activity_id where d.report_date between v_from and v_to
          and (coalesce(f ->> 'shift', '') = '' or d.shift = f ->> 'shift') and (v_trade is null or y.main_trade_key = v_trade)),
  t as (select activity_id, location_id, agency_id, sum(q) q, sum(good) good, sum(rq) rq, sum(mh) mh, coalesce(sum(rmh), 0) rmh, case when bool_and(rate is not null) then sum(good / rate) end should,
          sum(cost) cost, coalesce(sum(rmh) filter (where nr), 0) nrmh, sum(all_cost) acost, coalesce(sum(mh) filter (where nr), 0) anr from d where counts group by 1, 2, 3),
  tl as (select activity_id, location_id, sum(q) q, sum(good) good, sum(rq) rq, sum(mh) mh, sum(rmh) rmh, sum(should) should, sum(cost) cost, sum(nrmh) nrmh, sum(acost) acost, sum(anr) anr from t group by 1, 2),
  tg as (select activity_id, agency_id, sum(q) q, sum(good) good, sum(rq) rq, sum(mh) mh, sum(rmh) rmh, sum(should) should, sum(cost) cost, sum(nrmh) nrmh, sum(acost) acost, sum(anr) anr from t group by 1, 2),
  a as (select activity_id, sum(q) q, sum(good) good, sum(rq) rq, sum(mh) mh, sum(rmh) rmh, sum(should) should, sum(cost) cost, sum(nrmh) nrmh, sum(acost) acost, sum(anr) anr from t group by 1),
  -- a plan is for the work, not for one contractor, so it is left out when one contractor is picked
  pl as (select a.activity_id, coalesce(
            case when v_all then (select planned_qty from public.activity_plans x where x.site_id = p_site and x.activity_id = a.activity_id and x.location_id is null) end,
            (select sum(planned_qty) from public.activity_plans x where x.site_id = p_site and x.activity_id = a.activity_id and x.location_id = any (v_locs))) planned,
          (select an.rate from public.activity_norms an where an.activity_id = a.activity_id and an.effective_from <= v_today order by an.effective_from desc, an.set_at desc limit 1) rate
         from a where v_plans and v_ag is null),
  p as (select activity_id, sum(rq) rq, sum(mh) mh, coalesce(sum(rmh), 0) rmh, sum(cost) cost, coalesce(sum(rmh) filter (where nr), 0) nrmh from e group by 1 having sum(rq) > 0)
  select jsonb_build_object('from', v_from, 'to', v_to, 'costs', v_cost, 'plans', v_plans,
    'to_date', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('activity_id', x.id, 'key', x.key, 'label', private.label(x.labels, x.key, v_lang), 'unit', x.unit,
        'planned', pl.planned, 'plan_mh', round(pl.planned / pl.rate, 1), 'all_qty', a.q, 'good_qty', a.good, 'rework_qty', a.rq,
        'should_mh', round(a.should, 1), 'spent_mh', round(a.mh, 1), 'over_mh', round(a.mh - a.should, 1), 'rework_mh', round(a.rmh, 1), 'other_mh', round(a.mh - a.should, 1) - round(a.rmh, 1),
        'rework_cost', case when v_cost and a.rq > 0 then round(coalesce(a.cost, 0), 2) end, 'no_rate_mh', case when v_cost then round(a.nrmh, 1) end,
        'spent_cost', case when v_cost then round(coalesce(a.acost, 0), 2) end, 'spent_no_rate_mh', case when v_cost then round(a.anr, 1) end,
        'locations', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', l.id, 'name', l.name, 'all_qty', t.q, 'good_qty', t.good, 'rework_qty', t.rq, 
             'planned', (select z.planned_qty from public.activity_plans z where v_plans and v_ag is null and z.site_id = p_site and z.activity_id = x.id and z.location_id = l.id),
             'should_mh', round(t.should, 1), 'spent_mh', round(t.mh, 1), 'over_mh', round(t.mh - t.should, 1), 'rework_mh', round(t.rmh, 1), 'other_mh', round(t.mh - t.should, 1) - round(t.rmh, 1),
             'rework_cost', case when v_cost and t.rq > 0 then round(coalesce(t.cost, 0), 2) end, 'no_rate_mh', case when v_cost then round(t.nrmh, 1) end,
             'spent_cost', case when v_cost then round(coalesce(t.acost, 0), 2) end, 'spent_no_rate_mh', case when v_cost then round(t.anr, 1) end)) order by l.sort_order, l.code)
           from tl t join public.locations l on l.id = t.location_id where t.activity_id = x.id),
        'contractors', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', g.id, 'name', coalesce(g.name, '—'), 'kind', g.kind, 'all_qty', t.q, 'good_qty', t.good, 'rework_qty', t.rq, 
             'should_mh', round(t.should, 1), 'spent_mh', round(t.mh, 1), 'over_mh', round(t.mh - t.should, 1), 'rework_mh', round(t.rmh, 1), 'other_mh', round(t.mh - t.should, 1) - round(t.rmh, 1),
             'rework_cost', case when v_cost and t.rq > 0 then round(coalesce(t.cost, 0), 2) end, 'no_rate_mh', case when v_cost then round(t.nrmh, 1) end,
             'spent_cost', case when v_cost then round(coalesce(t.acost, 0), 2) end, 'spent_no_rate_mh', case when v_cost then round(t.anr, 1) end)) order by t.rmh desc, g.name)
           from tg t left join public.agencies g on g.id = t.agency_id where t.activity_id = x.id)))
        order by a.rmh desc, a.mh - a.should desc nulls last, x.sort_order), '[]')
      from a join public.activities x on x.id = a.activity_id left join pl on pl.activity_id = a.activity_id),
    'period', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('activity_id', x.id, 'key', x.key, 'label', private.label(x.labels, x.key, v_lang), 'unit', x.unit,
        'rework_qty', p.rq, 'rework_mh', round(p.rmh, 1), 'spent_mh', round(p.mh, 1), 'share', round(p.rmh / nullif(p.mh, 0), 4),
        'reason', (select e.reason from e where e.activity_id = x.id and e.reason is not null group by 1 order by sum(e.rmh) desc, 1 limit 1),
        'rework_cost', case when v_cost then round(coalesce(p.cost, 0), 2) end, 'no_rate_mh', case when v_cost then round(p.nrmh, 1) end)) order by p.rmh desc), '[]')
      from p join public.activities x on x.id = p.activity_id),
    'items', (select coalesce(jsonb_agg(z.j order by z.report_date desc, z.code), '[]') from (
        select r.report_date, r.report_code code, jsonb_strip_nulls(jsonb_build_object('report_id', r.id, 'code', r.report_code, 'date', r.report_date, 'location', l.name, 'floor', nullif(r.floor, ''),
          'activity', private.label(x.labels, x.key, v_lang), 'unit', x.unit, 'mh', round(d.rmh, 1), 'cost', case when v_cost then round(d.cost, 2) end) || private.rework_info(w)) j
        from e d join public.report_work w on w.id = d.id join public.reports r on r.id = d.report_id join public.locations l on l.id = r.location_id join public.activities x on x.id = d.activity_id
        where d.rq > 0 order by r.report_date desc, r.report_code limit 100) z)) into v_out;
  return v_out;
end $$;
revoke execute on function private.can_mark_rework(public.reports), private.rework_info(public.report_work), private.rework_likely(public.report_work),
  private.line_costs(uuid[]), private.approved_lines(uuid, uuid[], uuid, uuid) from public, anon, authenticated;

-- ----------------------------------------------- build 5.2: why extra man-hours were spent, and a warning in time
-- Idle time does not name an activity, so it is linked here: to the activities that the idle trade worked on in the same
-- report (a line that names its trades, else the activity's main trade); when none fits, to all of the report's work.
-- Where several fit it is shared by their man-hours. shared = that part is an estimate.
create or replace function private.waiting_lines(p_ids uuid[])
returns table (report_id uuid, work_id uuid, activity_id uuid, mh numeric, shared boolean) language sql stable security definer set search_path = '' as $$
  with i as (select ri.id, ri.report_id, ri.trade_id, ri.workers * ri.hours h, t.key from public.report_idle ri left join public.trades t on t.id = ri.trade_id
             where ri.report_id = any (p_ids) and ri.workers * ri.hours > 0),
  w as (select w.id, w.report_id, w.activity_id, w.trades, a.main_trade_key, greatest(w.workers * coalesce(w.hours, r.normal_hours + r.ot_hours), 0) m
        from public.report_work w join public.reports r on r.id = w.report_id join public.activities a on a.id = w.activity_id where w.report_id = any (p_ids)),
  m as (select i.id iid, i.report_id, i.h, w.id wid, w.activity_id, w.m,
          i.trade_id is not null and case when jsonb_array_length(coalesce(w.trades, '[]')) > 0
            then exists (select 1 from jsonb_array_elements(w.trades) y where (y ->> 'trade_id')::uuid = i.trade_id and coalesce((y ->> 'workers')::numeric, 0) > 0)
            else w.main_trade_key = i.key end fit
        from i join w on w.report_id = i.report_id),
  k as (select m.*, bool_or(coalesce(fit, false)) over (partition by iid) any_fit from m),
  s as (select k.*, sum(k.m) over (partition by iid) tm, count(*) over (partition by iid) n, min(activity_id::text) over (partition by iid) <> max(activity_id::text) over (partition by iid) many
        from k where coalesce(fit, false) or not any_fit)
  select s.report_id, s.wid, s.activity_id, case when s.tm > 0 then s.h * s.m / s.tm else s.h / s.n end, s.many from s
$$;

-- One row per activity and location, from the approved lines that count. The site's figure is these rows added up.
create or replace function private.split_rows(p_site uuid, p_locs uuid[], p_activity uuid, p_agency uuid, p_cost boolean)
returns table (activity_id uuid, location_id uuid, good numeric, should numeric, worked numeric, rework numeric, waiting numeric, shared numeric,
               rework_cost numeric, rework_no_rate numeric, hour_cost numeric, hour_mh numeric)
language sql stable security definer set search_path = '' as $$
  with l as materialized (select * from private.approved_lines(p_site, p_locs, null, p_agency) x where x.counts),
  v as (select w.work_id, sum(w.mh) mh, sum(w.mh) filter (where w.shared) sh from private.waiting_lines(array(select distinct report_id from l)) w group by 1),
  c as (select * from private.line_costs(case when p_cost then array(select id from l where p_activity is null or l.activity_id = p_activity) else '{}'::uuid[] end))
  select l.activity_id, l.location_id, sum(l.good), case when bool_and(l.rate is not null) then sum(l.good / l.rate) end, sum(l.mh), coalesce(sum(l.rmh), 0),
    coalesce(sum(v.mh), 0), coalesce(sum(v.sh), 0),
    sum(c.cost * l.rq / l.q) filter (where l.rq > 0), sum(l.rmh) filter (where c.cost is null and l.rq > 0),
    -- what an extra man-hour costs: a subcontractor is paid for the work done, so its extra hours cost nothing more
    sum(c.cost) filter (where g.kind is distinct from 'sub'), sum(l.mh) filter (where c.cost is not null or g.kind = 'sub')
  from l left join v on v.work_id = l.id left join c on c.work_id = l.id left join public.agencies g on g.id = l.agency_id
  where p_activity is null or l.activity_id = p_activity group by 1, 2
$$;

-- The same rows with the plan of each place (location_id null = the whole site or, with some locations picked, those together)
-- and where the man-hours are heading: spent so far, plus the work left at the hours it has taken until now.
-- over: heading for more than the site's percentage above the planned man-hours, once 5% of the plan is done.
create or replace function private.split_plan(p_site uuid, p_locs uuid[], p_activity uuid, p_agency uuid, p_cost boolean)
returns table (activity_id uuid, location_id uuid, good numeric, should numeric, worked numeric, rework numeric, waiting numeric, shared numeric, rework_cost numeric,
               rework_no_rate numeric, hour_cost numeric, hour_mh numeric, planned numeric, planned_h numeric, forecast_h numeric, warn_h numeric, ratio numeric, partly boolean)
language sql stable security definer set search_path = '' as $$
  with s as materialized (select * from private.split_rows(p_site, p_locs, p_activity, p_agency, p_cost)),
  n as (select x.activity_id, (select an.rate from public.activity_norms an where an.activity_id = x.activity_id and an.effective_from <= (now() at time zone 'Asia/Dubai')::date
                               order by an.effective_from desc, an.set_at desc limit 1) rate from (select distinct activity_id from s) x),
  -- a plan is for the work of all companies together, so it is left out when one company is picked
  pl as (select ap.activity_id, ap.location_id, ap.planned_qty from public.activity_plans ap where ap.site_id = p_site and p_agency is null
           and case when ap.location_id is null then not exists (select 1 from public.locations l where l.site_id = p_site and l.active and l.id <> all (p_locs)) else ap.location_id = any (p_locs) end),
  z as (select s.*, pl.planned_qty planned, false partly from s left join pl on pl.activity_id = s.activity_id and pl.location_id = s.location_id
        union all
        select s.activity_id, null, sum(s.good), case when bool_and(s.should is not null) then sum(s.should) end, sum(s.worked), sum(s.rework), sum(s.waiting), sum(s.shared), sum(s.rework_cost),
          sum(s.rework_no_rate), sum(s.hour_cost), sum(s.hour_mh), max(sp.planned_qty), false from s left join pl sp on sp.activity_id = s.activity_id and sp.location_id is null group by 1),
  f as (select z.*, z.planned / n.rate ph, case when z.should > 0 and z.planned > 0 and n.rate > 0 then z.worked + z.waiting + greatest(z.planned - z.good, 0) / n.rate * (z.worked + z.waiting) / z.should end fh
        from z join n on n.activity_id = z.activity_id),
  -- no total typed for the site: the planned places added up
  t as (select f.activity_id, sum(f.ph) ph, sum(f.fh) fh, sum(f.planned) planned, sum(f.good) good from f where f.location_id is not null and f.planned is not null group by 1),
  w as (select t.activity_id, exists (select 1 from s where s.activity_id = t.activity_id and not exists (select 1 from pl where pl.activity_id = s.activity_id and pl.location_id = s.location_id))
            or exists (select 1 from pl where pl.activity_id = t.activity_id and pl.location_id is not null and not exists (select 1 from s where s.activity_id = pl.activity_id and s.location_id = pl.location_id)) part from t)
  select f.activity_id, f.location_id, f.good, f.should, f.worked, f.rework, f.waiting, f.shared, f.rework_cost, f.rework_no_rate, f.hour_cost, f.hour_mh,
    coalesce(f.planned, t.planned), case when f.planned is not null then f.ph when not w.part then t.ph end, coalesce(f.fh, t.fh), coalesce(case when f.fh is not null then f.ph end, t.ph),
    case when coalesce(f.good, 0) >= 0.05 * f.planned then f.fh / nullif(f.ph, 0) when f.planned is null and t.good >= 0.05 * t.planned then t.fh / nullif(t.ph, 0) end,
    f.planned is null and coalesce(w.part, false)
  from f left join t on t.activity_id = f.activity_id and f.location_id is null left join w on w.activity_id = f.activity_id
$$;

create or replace function public.hours_split(p_site uuid, p_mode text, f jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_lang text; v_locs uuid[]; v_cost boolean := private.can(p_site, 'see_costs'); v_plans boolean := private.can(p_site, 'see_plans') or private.is_site_admin(p_site);
  v_pct numeric := (select over_plan_pct from public.sites where id = p_site); v_act uuid := nullif(f ->> 'activity_id', '')::uuid; v_ag uuid := nullif(f ->> 'agency_id', '')::uuid;
begin
  if not private.can(p_site, 'see_split') or not private.can(p_site, case when p_mode = 'exec' then 'exec_dashboard' else 'loc_dashboard' end) then raise exception 'NOT_ALLOWED_DASHBOARD'; end if;
  select language into v_lang from public.profiles where id = (select auth.uid());
  select coalesce(array_agg(l.id), '{}') into v_locs from public.locations l where l.site_id = p_site and l.active
    and (p_mode = 'exec' or l.id in (select private.my_locations(p_site)))
    and (coalesce(jsonb_array_length(f -> 'locations'), 0) = 0 or l.id in (select (jsonb_array_elements_text(f -> 'locations'))::uuid));
  return (with z as materialized (select * from private.split_plan(p_site, v_locs, v_act, v_ag, v_cost)),
    j as (select z.activity_id, z.location_id, jsonb_strip_nulls(jsonb_build_object('done', z.good, 'should', round(z.should, 1), 'worked', round(z.worked, 1), 'rework', round(z.rework, 1),
        'waiting', round(z.waiting, 1), 'waiting_shared', round(z.shared, 1), 'slower', round(z.worked - z.rework - z.should, 1), 'spent', round(z.worked + z.waiting, 1),
        'rework_cost', case when v_cost and z.rework > 0 then round(coalesce(z.rework_cost, 0), 2) end, 'rework_no_rate', case when v_cost and z.rework_no_rate > 0 then round(z.rework_no_rate, 1) end)
        || case when v_plans then jsonb_build_object('planned', z.planned, 'planned_h', round(z.planned_h, 1), 'forecast_h', round(z.forecast_h, 1), 'warn_h', round(z.warn_h, 1), 'complete', z.good >= z.planned and not z.partly,
             'over', coalesce(z.ratio > 1 + v_pct / 100, false), 'extra_cost', case when v_cost and z.hour_cost > 0 then round((z.forecast_h - z.warn_h) * z.hour_cost / nullif(z.hour_mh, 0)) end) else '{}'::jsonb end) o from z)
    select jsonb_build_object('pct', v_pct, 'activities', coalesce(jsonb_agg(j.o || jsonb_build_object('activity_id', a.id, 'label', private.label(a.labels, a.key, v_lang), 'unit', a.unit,
        'locations', (select coalesce(jsonb_agg(k.o || jsonb_build_object('id', l.id, 'name', l.name) order by l.sort_order, l.code), '[]') from j k join public.locations l on l.id = k.location_id where k.activity_id = a.id))
        order by a.sort_order, a.key), '[]'),
      -- idle hours in approved reports that list no work at all
      'waiting_unlinked', (select coalesce(sum(i.workers * i.hours), 0) from public.report_idle i join public.reports r on r.id = i.report_id
         where r.site_id = p_site and r.status = 'approved' and r.location_id = any (v_locs) and v_act is null and (v_ag is null or r.agency_id = v_ag)
           and not exists (select 1 from public.report_work w where w.report_id = r.id)))
    from j join public.activities a on a.id = j.activity_id where j.location_id is null);
end $$;

-- What is heading over its planned man-hours now, so the same alert is not sent again every day. location_id null = the whole site.
create table if not exists public.over_plan_alerts (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  activity_id uuid not null references public.activities (id) on delete cascade,
  location_id uuid references public.locations (id) on delete cascade,
  since timestamptz not null default now()
);
create unique index if not exists over_plan_alerts_one on public.over_plan_alerts (site_id, activity_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table public.over_plan_alerts enable row level security;
revoke all on public.over_plan_alerts from anon, authenticated;

-- Runs once a report is approved, for the activities in it. People who cover the whole site get the site's figure, the others their own places'.
-- An alert is sent again only after the forecast has come back to half of the allowed percentage.
create or replace function private.check_over_plan(p_site uuid, p_acts uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare v_pct numeric := (select over_plan_pct from public.sites where id = p_site); v_locs uuid[]; v_act uuid; z record; v_new uuid;
begin
  if v_pct is null then return; end if;
  select coalesce(array_agg(id), '{}') into v_locs from public.locations where site_id = p_site and active;
  foreach v_act in array p_acts loop
    for z in select * from private.split_plan(p_site, v_locs, v_act, null, false) loop
      if z.ratio is null or z.ratio <= 1 + v_pct / 200 then
        delete from public.over_plan_alerts o where o.site_id = p_site and o.activity_id = v_act and o.location_id is not distinct from z.location_id;
      elsif z.ratio > 1 + v_pct / 100 then
        v_new := null;
        insert into public.over_plan_alerts (site_id, activity_id, location_id) values (p_site, v_act, z.location_id) on conflict do nothing returning id into v_new;
        if v_new is not null then
          insert into public.notifications (user_id, site_id, kind, location, data)
          select p.id, p_site, 'over_plan', (select name from public.locations where id = z.location_id),
            jsonb_build_object('activity', private.label(a.labels, a.key, p.language), 'hours', round(z.forecast_h), 'planned', round(z.warn_h))
          from public.profiles p join public.activities a on a.id = v_act join public.site_members m on m.user_id = p.id and m.site_id = p_site
          where p.active and private.user_can(p.id, p_site, 'alert_over')
            and case when z.location_id is null then private.user_can(p.id, p_site, 'all_locations')
                     else not private.user_can(p.id, p_site, 'all_locations') and exists (select 1 from public.user_locations ul where ul.user_id = p.id and ul.location_id = z.location_id) end;
        end if;
      end if;
    end loop;
  end loop;
end $$;
create or replace function private.on_report_approved()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_over_plan(new.site_id, array(select distinct w.activity_id from public.report_work w where w.report_id = new.id));
  return null;
exception when others then
  raise warning 'over plan check: %', sqlerrm; return null;   -- an alert must never stop an approval
end $$;
drop trigger if exists over_plan_check on public.reports;
create constraint trigger over_plan_check after insert or update of status on public.reports deferrable initially deferred
  for each row when (new.status = 'approved') execute function private.on_report_approved();
revoke execute on function private.waiting_lines(uuid[]), private.split_rows(uuid, uuid[], uuid, uuid, boolean), private.split_plan(uuid, uuid[], uuid, uuid, boolean),
  private.check_over_plan(uuid, uuid[]), private.on_report_approved() from public, anon, authenticated;

-- Grants: the app calls only these functions.
revoke execute on all functions in schema public from public, anon;
do $$ declare f text; begin
  foreach f in array array['propose_norm(uuid,jsonb)','save_norm_activity(uuid,uuid,jsonb)','respond_norm(uuid,jsonb)','norm_proposals(uuid)','sub_rates(uuid)','save_sub_rate(uuid,jsonb)','plant_board(uuid,date)','save_plant_log(uuid,jsonb)','check_plant_log(uuid,text,text)','plant_to_check(uuid)',
    'save_machine(uuid,jsonb)','plant_rates(uuid)','save_plant_rate(uuid,jsonb)','plant_summary(uuid,jsonb)','send_plant_report(uuid,jsonb)',
    'list_plant_reports(uuid,date,date)','get_plant_report(uuid)','review_plant_report(uuid,text,text)','stops(uuid,date,date)','save_stop(uuid,jsonb)','delete_stop(uuid,uuid)','app_bootstrap()','site_data(uuid)','set_my_language(text)','save_report(jsonb)',
    'same_place_reports(uuid,date,text,text,uuid)','review_report(uuid,text,text,text)','list_reports(uuid,jsonb,integer,integer)',
    'get_report(uuid)','my_last_report(uuid,uuid)','dashboard(uuid,text,jsonb)','export_data(uuid,text,jsonb)',
    'set_norm(uuid,uuid,numeric,date,text)','suggested_norms(uuid,integer)','admin_site(uuid)','admin_update_member(uuid,uuid,jsonb)',
    'admin_add_existing(uuid,text)','admin_remove_member(uuid,uuid)','admin_set_role_perm(uuid,text,text,boolean)',
    'admin_set_user_perm(uuid,uuid,text,boolean)','admin_save_location(uuid,jsonb)','admin_save_agency(uuid,jsonb)',
    'admin_save_list_item(uuid,text,jsonb)','admin_create_site(text,text,uuid,jsonb)','admin_delete_site(uuid,text)','admin_delete_reports(uuid,uuid[],text,text)',
    'admin_restore_report(uuid)','admin_restore_site(uuid)','admin_bin(uuid)','admin_rename_site(uuid,text,boolean)',
    'can_manage_user(uuid)','add_photo(uuid,text)','admin_create_person(uuid,text,text,text,text,boolean,uuid[])',
    'admin_reset_password(uuid,text)','admin_set_active(uuid,boolean)','add_attachment(uuid,text,text,text,integer,text)',
    'admin_save_site_settings(uuid,jsonb)','admin_save_company(jsonb)','missing_reports(uuid,date)','daily_summary(uuid,date)',
    'my_notifications(integer)','read_notifications(uuid[])','admin_save_plan(uuid,jsonb)','admin_delete_plan(uuid,uuid)',
    'plans(uuid)','rework_choices(uuid)','mark_rework(uuid,jsonb)','rework_summary(uuid,jsonb)','plan_board(uuid)','save_plans(uuid,jsonb)','admin_make_login_code(uuid,integer)','admin_cancel_login_codes(uuid)','admin_login_codes(uuid)',
    'add_activity(uuid,jsonb)','set_my_reminder(text,smallint[])','my_week(uuid)',
    'announcements(uuid)','announcement_photo(uuid)','admin_save_announcement(uuid,jsonb)','admin_delete_announcement(uuid)',
    'rollup_candidates(uuid,text,date)','send_rollup(uuid,jsonb)','list_rollups(uuid,jsonb)','get_rollup(uuid)',
    'review_rollup(uuid,text,text,text)','add_comment(jsonb)','report_comments(uuid)','my_team(uuid)','team_update(uuid,uuid,jsonb)',
    'portfolio(jsonb)','targets(uuid)','save_target(uuid,jsonb)','delete_target(uuid,uuid)','target_progress(uuid,date,date,uuid)',
    'labour_rates(uuid)','admin_save_rate(uuid,jsonb)','cost_summary(uuid,jsonb)','period_summary(uuid,date,date)','labour_report(uuid,date,date,text,uuid)','site_board(uuid,jsonb,integer,integer)','hours_split(uuid,text,jsonb)',
    'admin_remove_location(uuid,uuid)','admin_empty_bin(uuid,text)','admin_cleanup(uuid,jsonb,text)','admin_left_files(uuid)',
    'qs_boq(uuid)','qs_save_boq(uuid,jsonb)','qs_quantities(uuid,date,date)','qs_manhours(uuid,date,date)','qs_sign(uuid,jsonb)','qs_delays(uuid,date,date)','qs_review(uuid,text,text,text)','qs_statement_list(uuid,date,date)','admin_backup(uuid)','my_approvals(uuid)'] loop
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
grant execute on function public.public_branding() to anon, authenticated;   -- the sign-in screen logo
grant execute on function public.qr_sign_in(text) to anon, authenticated;       -- a phone that scanned a sign-in QR code

-- ------------------------------------------------------- photo storage
insert into storage.buckets (id, name, public) values ('report-photos', 'report-photos', false) on conflict (id) do nothing;
update storage.buckets set file_size_limit = 15 * 1024 * 1024 where id = 'report-photos';   -- 15 MB a file

create or replace function private.report_from_path(p_name text)
returns uuid language sql immutable set search_path = '' as $$
  select case when p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.[a-z]{3,4}$' and private.attachment_ext_ok(p_name)
              then split_part(p_name, '/', 2)::uuid end
$$;
grant execute on function private.report_from_path(text) to authenticated;

drop policy if exists "wf_photos_read" on storage.objects;
create policy "wf_photos_read" on storage.objects for select to authenticated
  using (bucket_id = 'report-photos' and private.can_see_report(private.report_from_path(name)));
drop policy if exists "wf_photos_add" on storage.objects;
create policy "wf_photos_add" on storage.objects for insert to authenticated
  with check (bucket_id = 'report-photos' and exists (
    select 1 from public.reports r where r.id = private.report_from_path(name) and private.may_attach(r.id) and split_part(name, '/', 1) = r.site_id::text));
-- build 5.4: the main admin removes the files of reports that are gone for good, and no others (storage needs both rules)
drop policy if exists "wf_photos_left_read" on storage.objects;
create policy "wf_photos_left_read" on storage.objects for select to authenticated
  using (bucket_id = 'report-photos' and (select private.is_main_admin()) and private.file_left_over(name));
drop policy if exists "wf_photos_left_delete" on storage.objects;
create policy "wf_photos_left_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'report-photos' and (select private.is_main_admin()) and private.file_left_over(name));

-- ------------------------------------------------- first admin (SQL editor only)
-- Run once, after this file, with your own details (the password is your first password, 8+ characters):
--   select public.setup_main_admin('you@example.com', 'Your Name', 'manager', 'YourPassword1');
-- Roles: chargehand, super_foreman, engineer, manager, project_manager, executive, quantity_surveyor.
drop function if exists public.setup_main_admin(text, text, text);
create or replace function public.setup_main_admin(p_email text, p_full_name text, p_role text default 'manager', p_password text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_email text := lower(trim(p_email));
begin
  if p_role not in ('chargehand', 'super_foreman', 'engineer', 'manager', 'project_manager', 'executive', 'quantity_surveyor', 'plant_manager', 'plant_supervisor') then
    raise exception 'The role must be one of: chargehand, super_foreman, engineer, manager, project_manager, executive, quantity_surveyor, plant_manager, plant_supervisor'; end if;
  select id into v_id from auth.users where lower(email) = v_email;
  if v_id is null then
    if p_password is null or length(p_password) < 8 then
      raise exception 'Add a password of at least 8 characters as the 4th value, for example: select public.setup_main_admin(''%'', ''%'', ''%'', ''YourPassword1'');', v_email, p_full_name, p_role;
    end if;
    v_id := private.make_login(v_email, p_password, trim(p_full_name));
  elsif p_password is not null then
    perform private.check_password(p_password);
    update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), banned_until = null, updated_at = now() where id = v_id;
  end if;
  insert into public.profiles (id, full_name, login_id, role, is_main_admin)
  values (v_id, trim(p_full_name), v_email, p_role, true)
  on conflict (id) do update set is_main_admin = true, active = true, full_name = excluded.full_name, role = excluded.role;
  insert into public.site_members (site_id, user_id, is_admin) select id, v_id, true from public.sites
  on conflict (site_id, user_id) do update set is_admin = true;
  return 'ok: ' || v_email || ' is the main admin. Sign in to the app with this email and password.';
end $$;
revoke execute on function public.setup_main_admin(text, text, text, text) from public, anon, authenticated;

-- ------------------------------------------------------------------ seed
insert into public.sites (code, name) values ('WF', 'Al Hamra Waterfront') on conflict (code) do nothing;
do $$ begin perform private.seed_site_permissions(id) from public.sites; end $$;

insert into public.locations (site_id, code, name, sort_order)
select s.id, x.code, x.name, x.n from public.sites s,
  (values ('TA','Tower A',1),('TB','Tower B',2),('TC','Tower C',3),('TD','Tower D',4),('TE','Tower E',5),('POD','Podium',6)) x(code, name, n)
where s.code = 'WF' on conflict (site_id, code) do nothing;

insert into public.agencies (site_id, name) select id, 'Direct labour' from public.sites where code = 'WF' on conflict do nothing;
-- build 3.8: subcontractors are no longer costed by the hour, so the starting "Direct labour" contractor
-- (which was left as the default type) becomes Direct labour, once.
do $$ begin
  if not exists (select 1 from private.applied_changes where key = 'b40_cost_rates_norms') then
    update public.role_permissions set allowed = private.default_allowed(role, perm)
    where perm in ('see_costs', 'set_rates', 'set_norms', 'qs_edit', 'qs_approve');
    insert into private.applied_changes (key) values ('b40_cost_rates_norms');
  end if;
end $$;
do $$ begin
  if not exists (select 1 from private.applied_changes where key = 'b46_manager_no_crew') then
    update public.role_permissions set allowed = false where role = 'manager' and perm = 'submit';
    insert into private.applied_changes (key) values ('b46_manager_no_crew');
  end if;
end $$;
do $$ begin
  if not exists (select 1 from private.applied_changes where key = 'b38_direct_kind') then
    update public.agencies set kind = 'direct' where name = 'Direct labour' and kind = 'sub';
    insert into private.applied_changes (key) values ('b38_direct_kind');
  end if;
end $$;

insert into public.trades (key, labels, sort_order) values
 ('carpenter',   '{"en":"Carpenter","hi":"बढ़ई","ur":"بڑھئی","ar":"نجار"}', 1),
 ('steel_fixer', '{"en":"Steel fixer","hi":"स्टील फिक्सर","ur":"اسٹیل فکسر","ar":"مركّب حديد"}', 2),
 ('mason',       '{"en":"Mason","hi":"राजमिस्त्री","ur":"مستری","ar":"بنّاء"}', 3),
 ('helper',      '{"en":"Helper","hi":"हेल्पर","ur":"ہیلپر","ar":"مساعد"}', 4),
 ('plasterer',   '{"en":"Plasterer","hi":"पलस्तर मिस्त्री","ur":"پلستر مستری","ar":"مليّس"}', 5),
 ('tiler',       '{"en":"Tiler","hi":"टाइल मिस्त्री","ur":"ٹائل مستری","ar":"مبلّط"}', 6),
 ('painter',     '{"en":"Painter","hi":"पेंटर","ur":"پینٹر","ar":"دهّان"}', 7),
 ('electrician', '{"en":"Electrician","hi":"इलेक्ट्रीशियन","ur":"الیکٹریشن","ar":"كهربائي"}', 8),
 ('plumber',     '{"en":"Plumber","hi":"प्लंबर","ur":"پلمبر","ar":"سبّاك"}', 9),
 ('duct_hvac',   '{"en":"Duct / HVAC","hi":"डक्ट / एचवीएसी","ur":"ڈکٹ / ایچ وی اے سی","ar":"مجاري الهواء / تكييف"}', 10),
 ('scaffolder',  '{"en":"Scaffolder","hi":"मचान कारीगर","ur":"سکیفولڈر","ar":"عامل سقالات"}', 11),
 ('operator',    '{"en":"Operator / rigger","hi":"ऑपरेटर / रिगर","ur":"آپریٹر / رگر","ar":"مشغّل / مربّط أحمال"}', 12)
on conflict do nothing;

insert into public.idle_reasons (key, labels, sort_order) values
 ('material',  '{"en":"Material shortage","hi":"सामग्री की कमी","ur":"سامان کی کمی","ar":"نقص المواد"}', 1),
 ('drawings',  '{"en":"Waiting for drawings / approval","hi":"ड्रॉइंग / मंज़ूरी का इंतज़ार","ur":"ڈرائنگ / منظوری کا انتظار","ar":"انتظار المخططات / الموافقة"}', 2),
 ('equipment', '{"en":"Equipment / crane not available","hi":"उपकरण / क्रेन उपलब्ध नहीं","ur":"آلات / کرین دستیاب نہیں","ar":"المعدات / الرافعة غير متوفرة"}', 3),
 ('access',    '{"en":"Access or permit delay","hi":"पहुँच या परमिट में देरी","ur":"رسائی یا پرمٹ میں تاخیر","ar":"تأخير الوصول أو التصريح"}', 4),
 ('weather',   '{"en":"Weather / heat break","hi":"मौसम / गर्मी का ब्रेक","ur":"موسم / گرمی کا وقفہ","ar":"الطقس / استراحة الحر"}', 5),
 ('rework',    '{"en":"Rework","hi":"दोबारा काम","ur":"دوبارہ کام","ar":"إعادة العمل"}', 6),
 ('previous',  '{"en":"Previous trade not complete","hi":"पिछला काम पूरा नहीं","ur":"پچھلا کام مکمل نہیں","ar":"الأعمال السابقة غير مكتملة"}', 7),
 ('other',     '{"en":"Other","hi":"अन्य","ur":"دیگر","ar":"أخرى"}', 8)
on conflict do nothing;
-- build 4.0: who usually carries each starting cause (an admin can change it in Lists)
update public.idle_reasons set party = v.party from (values ('material', 'us'), ('drawings', 'client'), ('equipment', 'us'), ('access', 'client'),
  ('weather', 'neutral'), ('rework', 'sub'), ('previous', 'sub')) v(key, party)
where idle_reasons.site_id is null and idle_reasons.key = v.key and idle_reasons.party is null;

insert into public.activities (key, labels, unit, main_trade_key, reference_rate, sort_order) values
 ('shuttering',  '{"en":"Shuttering","hi":"शटरिंग","ur":"شٹرنگ","ar":"الشدّات الخشبية"}', 'm²', 'carpenter', 1.25, 1),
 ('rebar',       '{"en":"Rebar fixing","hi":"सरिया बांधना","ur":"سریا باندھنا","ar":"تركيب حديد التسليح"}', 'kg', 'steel_fixer', 35, 2),
 ('concrete',    '{"en":"Concrete pouring","hi":"कंक्रीट डालना","ur":"کنکریٹ ڈالنا","ar":"صب الخرسانة"}', 'm³', 'helper', 1.2, 3),
 ('easy_panel',  '{"en":"Easy Panel","hi":"ईज़ी पैनल","ur":"ایزی پینل","ar":"ألواح إيزي بانل"}', 'm²', 'mason', 1.6, 4),
 ('blockwork',   '{"en":"Blockwork","hi":"ब्लॉकवर्क","ur":"بلاک ورک","ar":"أعمال البلوك"}', 'm²', 'mason', 1.1, 5),
 ('plastering',  '{"en":"Plastering","hi":"पलस्तर","ur":"پلستر","ar":"اللياسة"}', 'm²', 'plasterer', 1.4, 6),
 ('screed',      '{"en":"Floor screed","hi":"फ़्लोर स्क्रीड","ur":"فرش سکریڈ","ar":"تسوية الأرضيات"}', 'm²', 'mason', 2.5, 7),
 ('tiling',      '{"en":"Tiling","hi":"टाइलिंग","ur":"ٹائلنگ","ar":"التبليط"}', 'm²', 'tiler', 0.9, 8),
 ('painting',    '{"en":"Painting","hi":"पेंटिंग","ur":"پینٹنگ","ar":"الدهان"}', 'm²', 'painter', 3, 9),
 ('waterproof',  '{"en":"Waterproofing","hi":"वॉटरप्रूफ़िंग","ur":"واٹر پروفنگ","ar":"العزل المائي"}', 'm²', 'helper', 2, 10),
 ('conduit',     '{"en":"Conduit / wiring","hi":"कंड्यूट / वायरिंग","ur":"کنڈیوٹ / وائرنگ","ar":"التمديدات / الأسلاك"}', 'm', 'electrician', 4, 11),
 ('pipe',        '{"en":"Pipe installation","hi":"पाइप लगाना","ur":"پائپ لگانا","ar":"تركيب الأنابيب"}', 'm', 'plumber', 2, 12),
 ('duct',        '{"en":"Duct installation","hi":"डक्ट लगाना","ur":"ڈکٹ لگانا","ar":"تركيب مجاري الهواء"}', 'm²', 'duct_hvac', 1.5, 13)
on conflict do nothing;

-- build 3.7
-- Plant trades: operators, riggers, flagmen and signalmen belong to the plant team.
insert into public.trades (key, labels, sort_order, plant) values
 ('rigger',    '{"en":"Rigger","hi":"रिगर","ur":"رگر","ar":"مربّط أحمال"}', 13, true),
 ('flagman',   '{"en":"Flagman / banksman","hi":"फ्लैगमैन","ur":"فلیگ مین","ar":"عامل إشارة بالعلم"}', 14, true),
 ('signalman', '{"en":"Signalman","hi":"सिग्नलमैन","ur":"سگنل مین","ar":"مُرشد الرافعة"}', 15, true)
on conflict do nothing;
do $$ begin
  if not exists (select 1 from private.applied_changes where key = 'b37_plant_trades') then
    update public.trades set plant = true where site_id is null and key in ('operator', 'rigger', 'flagman', 'signalman');
    update public.trades set labels = '{"en":"Operator","hi":"ऑपरेटर","ur":"آپریٹر","ar":"مشغّل"}' where site_id is null and key = 'operator';
    insert into private.applied_changes (key) values ('b37_plant_trades');
  end if;
end $$;

insert into public.equipment_types (key, labels, sort_order) values
 ('tower_crane',   '{"en":"Tower crane","hi":"टावर क्रेन","ur":"ٹاور کرین","ar":"رافعة برجية"}', 1),
 ('mobile_crane',  '{"en":"Mobile crane","hi":"मोबाइल क्रेन","ur":"موبائل کرین","ar":"رافعة متحركة"}', 2),
 ('concrete_pump', '{"en":"Concrete pump","hi":"कंक्रीट पंप","ur":"کنکریٹ پمپ","ar":"مضخة خرسانة"}', 3),
 ('hoist',         '{"en":"Passenger / material hoist","hi":"होइस्ट","ur":"ہوسٹ","ar":"مصعد مواد / ركاب"}', 4),
 ('telehandler',   '{"en":"Telehandler / forklift","hi":"टेलीहैंडलर / फोर्कलिफ्ट","ur":"ٹیلی ہینڈلر / فورک لفٹ","ar":"رافعة تلسكوبية / شوكية"}', 5),
 ('manlift',       '{"en":"Manlift / scissor lift","hi":"मैनलिफ्ट / सीज़र लिफ्ट","ur":"مین لفٹ / سیزر لفٹ","ar":"رافعة أفراد / مقصية"}', 6),
 ('excavator',     '{"en":"Excavator / JCB","hi":"एक्सकेवेटर / जेसीबी","ur":"ایکسکیویٹر / جے سی بی","ar":"حفارة / جي سي بي"}', 7),
 ('generator',     '{"en":"Generator","hi":"जनरेटर","ur":"جنریٹر","ar":"مولد كهربائي"}', 8)
on conflict do nothing;
update public.sites set latitude = 25.69, longitude = 55.78 where code = 'WF' and latitude is null;   -- Al Hamra Waterfront, Ras Al Khaimah

-- ------------------------------------------------------------------ checks
select check_name, case when ok then 'ok' else 'MISSING' end as result from (values
  ('tables', (select count(*) from pg_tables where schemaname = 'public' and tablename in ('sites','profiles','site_members','locations',
     'user_locations','permission_keys','role_permissions','user_permissions','trades','idle_reasons','activities','agencies',
     'activity_norms','reports','report_labour','report_work','report_photos','report_events',
     'report_idle','equipment_types','report_equipment','location_floors','activity_plans','login_codes','deleted_reports','admin_log','announcements',
     'rollups','rollup_events','comments','targets','labour_rates','activity_boq','qs_signoffs')) = 34),
  ('row-level security on every table', not exists (select 1 from pg_tables where schemaname = 'public' and not rowsecurity
     and tablename in ('sites','profiles','reports','report_events','role_permissions','user_permissions','app_settings',
       'report_idle','report_equipment','equipment_types','location_floors','activity_plans'))),
  ('no direct writes for the app', not exists (select 1 from information_schema.role_table_grants where grantee in ('authenticated','anon')
     and table_schema = 'public' and privilege_type in ('INSERT','UPDATE','DELETE'))),
  ('ticks for every site', (select count(*) from public.role_permissions) = (select count(*) from public.sites) * 9 * (select count(*) from public.permission_keys)),
  ('Al Hamra Waterfront locations', (select count(*) from public.locations l join public.sites s on s.id = l.site_id where s.code = 'WF') >= 6),
  ('trades, activities, idle reasons', (select count(*) from public.trades) >= 12 and (select count(*) from public.activities) >= 13 and (select count(*) from public.idle_reasons) >= 8),
  ('equipment list', (select count(*) from public.equipment_types) >= 8),
  ('photo bucket is private', exists (select 1 from storage.buckets where id = 'report-photos' and not public)),
  ('photo rules', (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'wf_photos_%') = 4)
) c(check_name, ok);
