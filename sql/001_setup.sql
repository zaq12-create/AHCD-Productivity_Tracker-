-- =====================================================================
-- WF Labour & Productivity Tracker: database setup (build 1)
-- Run once in a NEW Supabase project: SQL Editor, paste, Run.
-- Safe to run again: it only adds what is missing and replaces functions.
-- The last result lists every check with "ok". Anything else means stop.
--
-- How the rules work
--   * Sites first, then locations inside a site. People see only the sites
--     they are members of, and inside a site only their assigned locations,
--     unless their role has "all_locations" or they are a site admin.
--   * Five roles: chargehand, super_foreman, engineer, manager, executive.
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
  role text not null check (role in ('chargehand','super_foreman','engineer','manager','executive')),
  is_main_admin boolean not null default false,
  language text not null default 'en' check (language in ('en','hi','ur','ar')),
  phone text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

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
  role text not null check (role in ('chargehand','super_foreman','engineer','manager','executive')),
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
  action text not null check (action in ('submit','edit','resubmit','verify','approve','return','reopen')),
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
  ('set_norms',      'Set productivity norms for the site', 9),
  ('all_locations',  'See all locations of the site without being assigned', 10)
on conflict (key) do update set label = excluded.label, sort_order = excluded.sort_order;

-- Starting ticks for a new site (Abdul's table, 14 Dec 2026).
create or replace function private.default_allowed(p_role text, p_perm text)
returns boolean language sql immutable set search_path = '' as $$
  select case p_perm
    when 'submit'         then p_role in ('chargehand','super_foreman','engineer','manager')
    when 'view_location'  then true
    when 'edit_own'       then p_role in ('chargehand','super_foreman','engineer','manager')
    when 'verify'         then p_role in ('engineer','manager')
    when 'approve'        then p_role = 'manager'
    when 'loc_dashboard'  then true
    when 'exec_dashboard' then p_role = 'executive'
    when 'export'         then p_role in ('super_foreman','engineer','manager','executive')
    when 'set_norms'      then p_role in ('engineer','manager','executive')
    when 'all_locations'  then p_role = 'executive'
    else false end
$$;

create or replace function private.seed_site_permissions(p_site uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.role_permissions (site_id, role, perm, allowed)
  select p_site, r, k.key, private.default_allowed(r, k.key)
  from unnest(array['chargehand','super_foreman','engineer','manager','executive']) r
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
  select private.me_active() and (private.is_main_admin() or exists (
    select 1 from public.site_members m join public.sites s on s.id = m.site_id
    where m.site_id = p_site and m.user_id = (select auth.uid()) and s.active))
$$;

create or replace function private.is_site_admin(p_site uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.me_active() and (private.is_main_admin() or exists (
    select 1 from public.site_members m where m.site_id = p_site and m.user_id = (select auth.uid()) and m.is_admin))
$$;

-- A tick for the signed-in person on a site: their own override first, then their role's.
create or replace function private.can(p_site uuid, p_perm text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_member(p_site) and coalesce(
    (select allowed from public.user_permissions where site_id = p_site and user_id = (select auth.uid()) and perm = p_perm),
    (select rp.allowed from public.role_permissions rp join public.profiles p on p.role = rp.role
      where rp.site_id = p_site and p.id = (select auth.uid()) and rp.perm = p_perm),
    false)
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

grant execute on all functions in schema private to authenticated;

-- ------------------------------------------------------ row-level security
do $$ declare t text; begin
  foreach t in array array['sites','profiles','site_members','locations','user_locations','permission_keys',
    'role_permissions','user_permissions','trades','idle_reasons','activities','agencies','activity_norms',
    'reports','report_labour','report_work','report_photos','report_events','app_settings','notifications'] loop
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

-- ======================================================= app functions
-- Every function checks the signed-in person itself. They return JSON so a
-- screen needs one request, which keeps the app quick on a weak signal.

-- Turns a report's numbers into totals. Efficiency = earned hours / spent hours,
-- using the norm in force on the report date; lines with no approved norm are
-- left out of efficiency (labour and man-hours still count).
create or replace function private.work_lines(p_reports uuid[])
returns table (report_id uuid, work_id uuid, activity_id uuid, quantity numeric, workers integer,
               hours numeric, rate numeric, target numeric, earned numeric, spent numeric)
language sql stable security definer set search_path = '' as $$
  select w.report_id, w.id, w.activity_id, w.quantity, w.workers,
         r.normal_hours + r.ot_hours,
         n.rate,
         case when n.rate is not null then w.workers * (r.normal_hours + r.ot_hours) * n.rate end,
         case when n.rate is not null and r.normal_hours + r.ot_hours > 0 then w.quantity / n.rate end,
         case when n.rate is not null then w.workers * (r.normal_hours + r.ot_hours) end
  from public.report_work w
  join public.reports r on r.id = w.report_id
  left join lateral (
    select an.rate from public.activity_norms an
    where an.site_id = r.site_id and an.activity_id = w.activity_id and an.effective_from <= r.report_date
    order by an.effective_from desc limit 1) n on true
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
  where s.active and (v_me.is_main_admin or exists (select 1 from public.site_members m where m.site_id = s.id and m.user_id = v_me.id));
  return jsonb_build_object('me', jsonb_build_object('id', v_me.id, 'full_name', v_me.full_name, 'login_id', v_me.login_id,
      'role', v_me.role, 'is_main_admin', v_me.is_main_admin, 'language', v_me.language),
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
    'locations', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'code', l.code, 'name', l.name, 'mine', l.id in (select private.my_locations(p_site))) order by l.sort_order, l.code), '[]')
                  from public.locations l where l.site_id = p_site and l.active),
    'trades', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'key', t.key, 'labels', t.labels) order by t.sort_order, t.key), '[]')
               from public.trades t where t.active and (t.site_id is null or t.site_id = p_site)),
    'idle_reasons', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'key', i.key, 'labels', i.labels) order by i.sort_order, i.key), '[]')
               from public.idle_reasons i where i.active and (i.site_id is null or i.site_id = p_site)),
    'activities', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'key', a.key, 'labels', a.labels, 'unit', a.unit,
                      'main_trade_key', a.main_trade_key, 'reference_rate', a.reference_rate,
                      'rate', (select n.rate from public.activity_norms n where n.site_id = p_site and n.activity_id = a.id and n.effective_from <= v_today order by n.effective_from desc limit 1),
                      'norms', (select coalesce(jsonb_agg(jsonb_build_object('rate', n.rate, 'from', n.effective_from, 'by', n.set_by_name, 'at', n.set_at, 'note', n.note) order by n.effective_from desc), '[]')
                                from public.activity_norms n where n.site_id = p_site and n.activity_id = a.id)
                    ) order by a.sort_order, a.key), '[]')
               from public.activities a where a.active and (a.site_id is null or a.site_id = p_site)),
    'agencies', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name) order by g.name), '[]')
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
-- p: {client_id, report_date, shift, location_id, floor, agency_id, normal_hours, ot_hours,
--     idle_workers, idle_reason_id, remarks, labour:[{trade_id, workers}], work:[{activity_id, quantity, workers}]}
create or replace function public.save_report(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me public.profiles; v_loc public.locations; v_old public.reports; v_id uuid;
  v_workers integer; v_work_workers integer; v_action text; v_today date := (now() at time zone 'Asia/Dubai')::date;
  v_date date := (p ->> 'report_date')::date; v_site public.sites; v_no integer;
begin
  select * into v_me from public.profiles where id = (select auth.uid()) and active;
  if v_me.id is null then raise exception 'INACTIVE'; end if;
  select * into v_loc from public.locations where id = (p ->> 'location_id')::uuid and active;
  if v_loc.id is null or not private.can_see_location(v_loc.id) then raise exception 'LOCATION_NOT_YOURS'; end if;
  if v_date is null or v_date > v_today + 1 or v_date < v_today - 60 then raise exception 'BAD_DATE'; end if;

  select coalesce(sum((x ->> 'workers')::integer), 0) into v_workers from jsonb_array_elements(coalesce(p -> 'labour', '[]')) x where (x ->> 'workers')::integer > 0;
  if v_workers < 1 then raise exception 'NO_WORKERS' using hint = 'Add at least one worker.'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p -> 'work', '[]')) x
             where coalesce((x ->> 'quantity')::numeric, 0) <= 0 or coalesce((x ->> 'workers')::integer, 0) <= 0) then
    raise exception 'WORK_LINE_INCOMPLETE' using hint = 'Every activity needs a quantity and the number of workers.';
  end if;
  select coalesce(sum((x ->> 'workers')::integer), 0) into v_work_workers from jsonb_array_elements(coalesce(p -> 'work', '[]')) x;
  if v_work_workers > v_workers then raise exception 'TOO_MANY_ON_WORK' using hint = 'More workers on activities than workers engaged.'; end if;
  if coalesce((p ->> 'idle_workers')::integer, 0) > v_workers then raise exception 'TOO_MANY_IDLE'; end if;
  -- "Other" as the idle reason needs the reason typed in
  if coalesce((p ->> 'idle_workers')::integer, 0) > 0 and length(trim(coalesce(p ->> 'idle_other', ''))) < 3
     and exists (select 1 from public.idle_reasons where id = nullif(p ->> 'idle_reason_id', '')::uuid and key = 'other') then
    raise exception 'IDLE_OTHER_NEEDED' using hint = 'You picked Other: type the reason.';
  end if;
  -- the site's own rules (Admin > Site settings)
  select * into v_site from public.sites where id = v_loc.site_id;
  if v_site.idle_remark_pct is not null and coalesce((p ->> 'idle_workers')::integer, 0) * 100.0 / v_workers > v_site.idle_remark_pct
     and length(trim(coalesce(p ->> 'remarks', ''))) < 3 then
    raise exception 'REMARKS_NEEDED_IDLE' using hint = 'Many workers were idle: say why in the remarks.';
  end if;
  if v_site.photos_required and coalesce((p ->> 'attachments')::integer, 0) < 1
     and not exists (select 1 from public.reports r join public.report_photos ph on ph.report_id = r.id where r.client_id = (p ->> 'client_id')::uuid) then
    raise exception 'PHOTO_NEEDED' using hint = 'Add at least one photo or file.';
  end if;

  select * into v_old from public.reports where client_id = (p ->> 'client_id')::uuid;
  if v_old.id is null and p ? 'id' then select * into v_old from public.reports where id = (p ->> 'id')::uuid; end if;

  if v_old.id is null then
    if not private.can(v_loc.site_id, 'submit') then raise exception 'NOT_ALLOWED_SUBMIT'; end if;
    perform pg_advisory_xact_lock(hashtext('wf-report-no:' || v_loc.id::text));   -- one running number per location
    select coalesce(max(report_no), 0) + 1 into v_no from public.reports where location_id = v_loc.id;
    insert into public.reports (client_id, site_id, report_date, shift, location_id, floor, agency_id, author_id, author_name,
      normal_hours, ot_hours, workers, idle_workers, idle_reason_id, remarks, report_no, report_code, late, idle_other)
    values ((p ->> 'client_id')::uuid, v_loc.site_id, v_date, p ->> 'shift', v_loc.id, left(trim(coalesce(p ->> 'floor', '')), 40),
      (select id from public.agencies where id = nullif(p ->> 'agency_id', '')::uuid and site_id = v_loc.site_id),
      v_me.id, v_me.full_name, coalesce((p ->> 'normal_hours')::numeric, 0), coalesce((p ->> 'ot_hours')::numeric, 0), v_workers,
      coalesce((p ->> 'idle_workers')::integer, 0),
      (select id from public.idle_reasons where id = nullif(p ->> 'idle_reason_id', '')::uuid),
      left(coalesce(p ->> 'remarks', ''), 1000),
      v_no, coalesce(nullif(v_site.report_prefix, ''), v_site.code) || '-' || v_loc.code || '-' || lpad(v_no::text, 4, '0'),
      v_site.cutoff_time is not null and (now() at time zone 'Asia/Dubai') > (v_date + v_site.cutoff_time),
      left(trim(coalesce(p ->> 'idle_other', '')), 200))
    returning id into v_id;
    v_action := 'submit';
  else
    if v_old.author_id <> v_me.id then raise exception 'NOT_YOUR_REPORT'; end if;
    if v_old.status not in ('submitted', 'returned') then
      -- the same report sent twice from a phone after it was already checked: nothing to change
      return jsonb_build_object('id', v_old.id, 'status', v_old.status, 'unchanged', true);
    end if;
    if not private.can(v_old.site_id, 'edit_own') and v_old.status <> 'returned' then raise exception 'NOT_ALLOWED_EDIT'; end if;
    if v_loc.site_id <> v_old.site_id then raise exception 'LOCATION_NOT_YOURS'; end if;
    update public.reports set report_date = v_date, shift = p ->> 'shift', location_id = v_loc.id,
      floor = left(trim(coalesce(p ->> 'floor', '')), 40),
      agency_id = (select id from public.agencies where id = nullif(p ->> 'agency_id', '')::uuid and site_id = v_loc.site_id),
      normal_hours = coalesce((p ->> 'normal_hours')::numeric, 0), ot_hours = coalesce((p ->> 'ot_hours')::numeric, 0),
      workers = v_workers, idle_workers = coalesce((p ->> 'idle_workers')::integer, 0),
      idle_reason_id = (select id from public.idle_reasons where id = nullif(p ->> 'idle_reason_id', '')::uuid),
      remarks = left(coalesce(p ->> 'remarks', ''), 1000), idle_other = left(trim(coalesce(p ->> 'idle_other', '')), 200),
      status = 'submitted', updated_at = now()
    where id = v_old.id;
    v_id := v_old.id;
    v_action := case when v_old.status = 'returned' then 'resubmit' else 'edit' end;
    delete from public.report_labour where report_id = v_id;
    delete from public.report_work where report_id = v_id;
  end if;

  insert into public.report_labour (report_id, trade_id, workers)
  select v_id, t.id, sum((x ->> 'workers')::integer)
  from jsonb_array_elements(coalesce(p -> 'labour', '[]')) x
  join public.trades t on t.id = (x ->> 'trade_id')::uuid and (t.site_id is null or t.site_id = v_loc.site_id)
  where (x ->> 'workers')::integer > 0
  group by t.id;
  if (select coalesce(sum(workers), 0) from public.report_labour where report_id = v_id) <> v_workers then raise exception 'UNKNOWN_TRADE'; end if;

  insert into public.report_work (report_id, activity_id, quantity, workers, line_no)
  select v_id, a.id, (x.v ->> 'quantity')::numeric, (x.v ->> 'workers')::integer, x.n
  from jsonb_array_elements(coalesce(p -> 'work', '[]')) with ordinality x(v, n)
  join public.activities a on a.id = (x.v ->> 'activity_id')::uuid and (a.site_id is null or a.site_id = v_loc.site_id);
  if (select count(*) from public.report_work where report_id = v_id) <> jsonb_array_length(coalesce(p -> 'work', '[]')) then
    raise exception 'UNKNOWN_ACTIVITY';
  end if;
  insert into public.report_events (report_id, action, actor_id, actor_name, actor_role, comment)
  values (v_id, v_action, v_me.id, v_me.full_name, v_me.role, left(coalesce(p ->> 'note', ''), 1000));
  if v_action in ('submit', 'resubmit') then
    perform private.notify_report(v_id, case when v_action = 'submit' then 'submitted' else 'resubmitted' end);
  end if;
  return jsonb_build_object('id', v_id, 'status', 'submitted', 'action', v_action,
    'report_code', (select report_code from public.reports where id = v_id));
end $$;

-- Other reports for the same place, shift and day (a warning on the phone, never a block).
create or replace function public.same_place_reports(p_location uuid, p_date date, p_shift text, p_floor text, p_exclude uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'author_name', r.author_name, 'floor', r.floor, 'workers', r.workers)), '[]')
  from public.reports r
  where r.location_id = p_location and r.report_date = p_date and r.shift = p_shift
    and lower(trim(r.floor)) = lower(trim(coalesce(p_floor, ''))) and r.client_id is distinct from p_exclude
    and private.can_see_location(p_location)
$$;

-- Verify, approve, return or reopen, always with a drawn signature.
create or replace function public.review_report(p_report uuid, p_action text, p_signature text, p_comment text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles; v_r public.reports; v_new text;
begin
  select * into v_me from public.profiles where id = (select auth.uid()) and active;
  if v_me.id is null then raise exception 'INACTIVE'; end if;
  select * into v_r from public.reports where id = p_report for update;
  if v_r.id is null or not private.can_see_report(v_r.id) or not private.can_see_location(v_r.location_id) then raise exception 'NOT_FOUND'; end if;
  perform private.check_signature(p_signature);
  p_comment := left(trim(coalesce(p_comment, '')), 1000);

  if p_action = 'verify' then
    if not private.can(v_r.site_id, 'verify') then raise exception 'NOT_ALLOWED_VERIFY'; end if;
    if v_r.status <> 'submitted' then raise exception 'WRONG_STATUS'; end if;
    if v_r.author_id = v_me.id then raise exception 'OWN_REPORT' using hint = 'Someone else must check your own report.'; end if;
    v_new := 'verified';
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
  perform private.notify_report(v_r.id, case p_action when 'verify' then 'verified' when 'approve' then 'approved'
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
      and (coalesce(f ->> 'status', '') = '' or r.status = f ->> 'status')
      and (coalesce(f ->> 'shift', '') = '' or r.shift = f ->> 'shift')
      and (coalesce(f ->> 'agency_id', '') = '' or r.agency_id = (f ->> 'agency_id')::uuid)
      and (coalesce(f ->> 'trade_id', '') = '' or exists (select 1 from public.report_labour rl where rl.report_id = r.id and rl.trade_id = (f ->> 'trade_id')::uuid))
      and (coalesce(f ->> 'activity_id', '') = '' or exists (select 1 from public.report_work w where w.report_id = r.id and w.activity_id = (f ->> 'activity_id')::uuid))
      and (not coalesce((f ->> 'idle')::boolean, false) or r.idle_workers > 0)
      and (coalesce(f ->> 'idle_reason_id', '') = '' or r.idle_reason_id = (f ->> 'idle_reason_id')::uuid)
      and (not coalesce((f ->> 'mine')::boolean, false) or r.author_id = (select auth.uid()))
      and (not coalesce((f ->> 'todo')::boolean, false) or (r.author_id <> (select auth.uid()) and (
             (r.status = 'submitted' and private.can(p_site, 'verify')) or (r.status = 'verified' and private.can(p_site, 'approve'))))
           or (r.author_id = (select auth.uid()) and r.status = 'returned'))
      and (coalesce(f ->> 'q', '') = '' or r.floor ilike '%' || (f ->> 'q') || '%' or r.author_name ilike '%' || (f ->> 'q') || '%'
           or r.remarks ilike '%' || (f ->> 'q') || '%' or r.report_code ilike '%' || (f ->> 'q') || '%')
    order by r.report_date desc, r.created_at desc) x;
  v_ids := coalesce(v_ids[p_offset + 1 : p_offset + least(p_limit, 200)], '{}');
  with w as (select report_id, sum(earned) e, sum(spent) s, count(*) filter (where rate is null) pending from private.work_lines(v_ids) group by report_id)
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'report_date', r.report_date, 'shift', r.shift, 'location', l.name, 'location_id', l.id, 'floor', r.floor,
      'agency', g.name, 'author_name', r.author_name, 'author_id', r.author_id, 'workers', r.workers,
      'hours', r.normal_hours + r.ot_hours, 'manhours', r.workers * (r.normal_hours + r.ot_hours),
      'idle', r.idle_workers, 'status', r.status, 'updated_at', r.updated_at, 'report_code', r.report_code, 'late', r.late,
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
declare v_r public.reports; v_me uuid := (select auth.uid());
begin
  select * into v_r from public.reports where id = p_report;
  if v_r.id is null or not private.can_see_report(v_r.id) then raise exception 'NOT_FOUND'; end if;
  return jsonb_build_object(
    'report', to_jsonb(v_r) || jsonb_build_object(
       'location', (select name from public.locations where id = v_r.location_id),
       'agency', (select name from public.agencies where id = v_r.agency_id),
       'idle_reason', (select jsonb_build_object('key', key, 'labels', labels) from public.idle_reasons where id = v_r.idle_reason_id)),
    'labour', (select coalesce(jsonb_agg(jsonb_build_object('trade_id', t.id, 'key', t.key, 'labels', t.labels, 'workers', rl.workers) order by t.sort_order), '[]')
               from public.report_labour rl join public.trades t on t.id = rl.trade_id where rl.report_id = v_r.id),
    'work', (select coalesce(jsonb_agg(jsonb_build_object('activity_id', a.id, 'key', a.key, 'labels', a.labels, 'unit', a.unit,
                'quantity', wl.quantity, 'workers', wl.workers, 'rate', wl.rate, 'target', round(wl.target, 2),
                'eff', case when wl.target > 0 then round(wl.quantity / wl.target, 4) end) order by rw.line_no), '[]')
             from private.work_lines(array[v_r.id]) wl join public.report_work rw on rw.id = wl.work_id join public.activities a on a.id = wl.activity_id),
    'eff', (select case when sum(spent) > 0 then round(sum(earned) / sum(spent), 4) end from private.work_lines(array[v_r.id])),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('action', e.action, 'name', e.actor_name, 'role', e.actor_role,
                'signature', e.signature, 'comment', e.comment, 'at', e.at) order by e.at), '[]')
               from public.report_events e where e.report_id = v_r.id),
    'photos', (select coalesce(jsonb_agg(jsonb_build_object('id', ph.id, 'path', ph.storage_path, 'name', ph.file_name, 'mime', ph.mime, 'size', ph.size_bytes) order by ph.created_at), '[]')
               from public.report_photos ph where ph.report_id = v_r.id),
    'can', jsonb_build_object(
       'edit', v_r.author_id = v_me and (v_r.status = 'returned' or (v_r.status = 'submitted' and private.can(v_r.site_id, 'edit_own'))),
       'verify', v_r.status = 'submitted' and v_r.author_id <> v_me and private.can(v_r.site_id, 'verify') and private.can_see_location(v_r.location_id),
       'approve', v_r.status = 'verified' and v_r.author_id <> v_me and private.can(v_r.site_id, 'approve') and private.can_see_location(v_r.location_id),
       'return', ((v_r.status = 'submitted' and private.can(v_r.site_id, 'verify')) or (v_r.status = 'verified' and private.can(v_r.site_id, 'approve'))) and private.can_see_location(v_r.location_id),
       'reopen', v_r.status = 'approved' and private.is_site_admin(v_r.site_id),
       'photos', v_r.author_id = v_me and v_r.status in ('submitted', 'returned')));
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
        'reports', count(*), 'location_days', count(distinct (r.location_id, r.report_date)),
        'expected', cardinality(v_locs) * v_days,
        'workers', coalesce(sum(case when v_trade is null then r.workers else (select rl.workers from public.report_labour rl where rl.report_id = r.id and rl.trade_id = v_trade) end), 0),
        'manhours', coalesce(sum(r.workers * (r.normal_hours + r.ot_hours)), 0),
        'idle', coalesce(sum(r.idle_workers), 0),
        'eff', (select case when sum(spent) > 0 then round(sum(earned) / sum(spent), 4) end from _wl),
        'pending_lines', (select count(*) from _wl where rate is null),
        'days', v_days, 'weekly', v_weekly)
      from public.reports r where r.id = any (v_reports)),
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
        left join (select r.location_id, sum(r.workers) workers, sum(r.workers * (r.normal_hours + r.ot_hours)) mh, count(*) n
                   from public.reports r where r.id = any (v_reports) group by 1) x on x.location_id = l.id
        left join (select r.location_id, case when sum(w.spent) > 0 then round(sum(w.earned) / sum(w.spent), 4) end eff
                   from _wl w join public.reports r on r.id = w.report_id group by 1) y on y.location_id = l.id
        where l.id = any (v_locs)),
    'by_trade', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'key', t.key, 'label', private.label(t.labels, t.key, v_lang), 'workers', s) order by s desc), '[]')
        from (select rl.trade_id, sum(rl.workers) s from public.report_labour rl where rl.report_id = any (v_reports)
              and (v_trade is null or rl.trade_id = v_trade) group by 1) z join public.trades t on t.id = z.trade_id),
    'by_activity', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'key', a.key, 'label', private.label(a.labels, a.key, v_lang), 'unit', a.unit,
          'quantity', q, 'target', round(tg, 2), 'workers', wk, 'eff', case when tg > 0 then round(eff, 4) end, 'norm_pending', tg is null)
          order by (tg is null), eff nulls last), '[]')
        from (select w.activity_id, sum(w.quantity) q, sum(w.target) tg, sum(w.workers) wk,
                     case when sum(w.spent) > 0 then sum(w.earned) / sum(w.spent) end eff
              from _wl w group by 1) z join public.activities a on a.id = z.activity_id),
    'idle', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'label', coalesce(private.label(i.labels, i.key, v_lang), '—'), 'workers', s) order by s desc), '[]')
        from (select r.idle_reason_id, sum(r.idle_workers) s from public.reports r where r.id = any (v_reports) and r.idle_workers > 0 group by 1) z
        left join public.idle_reasons i on i.id = z.idle_reason_id),
    'by_agency', (select coalesce(jsonb_agg(jsonb_build_object('name', coalesce(g.name, '—'), 'workers', z.workers, 'eff', y.eff) order by y.eff desc nulls last), '[]')
        from (select r.agency_id, sum(r.workers) workers from public.reports r where r.id = any (v_reports) group by 1) z
        left join (select r.agency_id, case when sum(w.spent) > 0 then round(sum(w.earned) / sum(w.spent), 4) end eff
                   from _wl w join public.reports r on r.id = w.report_id group by 1) y on y.agency_id is not distinct from z.agency_id
        left join public.agencies g on g.id = z.agency_id),
    'missing_day', v_missing_day,
    'missing', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name) order by l.sort_order, l.code), '[]')
        from public.locations l where l.id = any (v_locs) and v_missing_day >= v_from
          and not exists (select 1 from public.reports r where r.location_id = l.id and r.report_date = v_missing_day)),
    'first_report', (select min(report_date) from public.reports where site_id = p_site)
  ) into out;
  return out;
end $$;

-- Flat rows for Excel and CSV, same scope rules as the dashboard (needs the export tick).
create or replace function public.export_data(p_site uuid, p_mode text, f jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[]; v_lang text;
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
        'Agency', g.name, 'Written by', r.author_name, 'Workers', r.workers, 'Normal hours', r.normal_hours, 'OT hours', r.ot_hours,
        'Man-hours', r.workers * (r.normal_hours + r.ot_hours), 'Idle workers', r.idle_workers,
        'Idle reason', concat_ws(': ', private.label(i.labels, i.key, v_lang), nullif(r.idle_other, '')), 'Efficiency %', round(100 * e.eff, 1), 'Status', r.status,
        'Sent late', case when r.late then 'yes' else '' end, 'Remarks', r.remarks,
        'Report ID', r.id) order by r.report_date, l.sort_order), '[]')
      from public.reports r join public.locations l on l.id = r.location_id left join public.agencies g on g.id = r.agency_id
      left join public.idle_reasons i on i.id = r.idle_reason_id
      left join (select report_id, case when sum(spent) > 0 then sum(earned) / sum(spent) end eff from private.work_lines(v_ids) group by 1) e on e.report_id = r.id
      where r.id = any (v_ids)),
    'work', (select coalesce(jsonb_agg(jsonb_build_object('Report no.', r.report_code, 'Date', r.report_date, 'Shift', r.shift, 'Location', l.name, 'Floor / zone', r.floor,
        'Activity', private.label(a.labels, a.key, v_lang), 'Unit', a.unit, 'Quantity', w.quantity, 'Workers', w.workers, 'Hours', w.hours,
        'Norm per man-hour', w.rate, 'Target', round(w.target, 2), 'Efficiency %', case when w.target > 0 then round(100 * w.quantity / w.target, 1) end,
        'Status', r.status, 'Report ID', r.id) order by r.report_date, l.sort_order), '[]')
      from private.work_lines(v_ids) w join public.reports r on r.id = w.report_id join public.locations l on l.id = r.location_id
      join public.activities a on a.id = w.activity_id),
    'labour', (select coalesce(jsonb_agg(jsonb_build_object('Report no.', r.report_code, 'Date', r.report_date, 'Shift', r.shift, 'Location', l.name, 'Floor / zone', r.floor,
        'Trade', private.label(t.labels, t.key, v_lang), 'Workers', rl.workers, 'Report ID', r.id) order by r.report_date, l.sort_order), '[]')
      from public.report_labour rl join public.reports r on r.id = rl.report_id join public.locations l on l.id = r.location_id
      join public.trades t on t.id = rl.trade_id where rl.report_id = any (v_ids)));
end $$;

-- ------------------------------------------------------------------ norms
create or replace function public.set_norm(p_site uuid, p_activity uuid, p_rate numeric, p_from date, p_note text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles;
begin
  if not private.can(p_site, 'set_norms') then raise exception 'NOT_ALLOWED_NORMS'; end if;
  if p_rate is null or p_rate <= 0 then raise exception 'BAD_RATE'; end if;
  if p_from is null then raise exception 'BAD_DATE'; end if;
  if not exists (select 1 from public.activities where id = p_activity and (site_id is null or site_id = p_site)) then raise exception 'NOT_FOUND'; end if;
  select * into v_me from public.profiles where id = (select auth.uid());
  insert into public.activity_norms (site_id, activity_id, rate, effective_from, note, set_by, set_by_name)
  values (p_site, p_activity, p_rate, p_from, left(coalesce(p_note, ''), 300), v_me.id, v_me.full_name)
  on conflict (site_id, activity_id, effective_from) do update
    set rate = excluded.rate, note = excluded.note, set_by = excluded.set_by, set_by_name = excluded.set_by_name, set_at = now();
end $$;

-- What crews actually achieved over the last p_days days: the middle (median)
-- output per man-hour per activity, to help management set a norm.
create or replace function public.suggested_norms(p_site uuid, p_days integer default 28)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when not private.can(p_site, 'set_norms') then '[]'::jsonb else coalesce(jsonb_agg(jsonb_build_object(
      'activity_id', activity_id, 'median', round(med::numeric, 3), 'lines', n, 'reports', nr)), '[]') end
  from (select w.activity_id,
               percentile_cont(0.5) within group (order by w.quantity / (w.workers * (r.normal_hours + r.ot_hours))) med,
               count(*) n, count(distinct r.id) nr
        from public.report_work w join public.reports r on r.id = w.report_id
        where r.site_id = p_site and r.report_date >= (now() at time zone 'Asia/Dubai')::date - p_days
          and r.normal_hours + r.ot_hours > 0 and r.status <> 'returned'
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
        'locations', (select coalesce(jsonb_agg(ul.location_id), '[]') from public.user_locations ul join public.locations l on l.id = ul.location_id
                      where ul.user_id = p.id and l.site_id = p_site),
        'overrides', (select coalesce(jsonb_object_agg(up.perm, up.allowed), '{}') from public.user_permissions up where up.user_id = p.id and up.site_id = p_site)
      ) order by p.full_name), '[]')
      from public.site_members m join public.profiles p on p.id = m.user_id where m.site_id = p_site),
    'role_permissions', (select coalesce(jsonb_object_agg(role || ':' || perm, allowed), '{}') from public.role_permissions where site_id = p_site),
    'permission_keys', (select jsonb_agg(jsonb_build_object('key', key, 'label', label) order by sort_order) from public.permission_keys),
    'locations', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'sort_order', sort_order, 'active', active) order by sort_order, code), '[]')
                  from public.locations where site_id = p_site),
    'agencies', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'active', active) order by name), '[]') from public.agencies where site_id = p_site),
    'trades', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'key', key, 'labels', labels, 'active', active, 'shared', site_id is null) order by sort_order, key), '[]')
               from public.trades where site_id is null or site_id = p_site),
    'idle_reasons', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'key', key, 'labels', labels, 'active', active, 'shared', site_id is null) order by sort_order, key), '[]')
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
  if p_kind not in ('trades', 'activities', 'idle_reasons') then raise exception 'BAD_KIND'; end if;
  v_key := coalesce(nullif(p ->> 'key', ''), regexp_replace(lower(trim(p -> 'labels' ->> 'en')), '[^a-z0-9]+', '_', 'g'));
  if v_id is not null then
    execute format('select site_id is null from public.%I where id = $1 and (site_id is null or site_id = $2)', p_kind) into v_shared using v_id, p_site;
    if v_shared is null then raise exception 'NOT_FOUND'; end if;
    if v_shared and not private.is_main_admin() then raise exception 'MAIN_ADMIN_ONLY'; end if;
    execute format('update public.%I set labels = coalesce($2, labels), active = coalesce($3, active), sort_order = coalesce($4, sort_order) where id = $1', p_kind)
      using v_id, p -> 'labels', (p ->> 'active')::boolean, (p ->> 'sort_order')::integer;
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
    end if;
  end if;
  return v_id;
end $$;

-- Main admin only: a new site, with the starting ticks.
create or replace function public.admin_create_site(p_code text, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not private.is_main_admin() then raise exception 'MAIN_ADMIN_ONLY'; end if;
  insert into public.sites (code, name) values (upper(trim(p_code)), trim(p_name)) returning id into v_id;
  perform private.seed_site_permissions(v_id);
  insert into public.site_members (site_id, user_id, is_admin) values (v_id, (select auth.uid()), true) on conflict do nothing;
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

create or replace function public.add_attachment(p_report uuid, p_path text, p_name text default '', p_mime text default '', p_size integer default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_r public.reports;
begin
  select * into v_r from public.reports where id = p_report;
  if v_r.id is null or v_r.author_id <> (select auth.uid()) or v_r.status not in ('submitted', 'returned') then raise exception 'NOT_ALLOWED_PHOTO'; end if;
  if p_path !~ ('^' || v_r.site_id || '/' || v_r.id || '/[0-9a-f-]{36}\.[a-z]{3,4}$') or not private.attachment_ext_ok(p_path) then raise exception 'BAD_PATH'; end if;
  if (select count(*) from public.report_photos where report_id = p_report) >= 10 then raise exception 'TOO_MANY_PHOTOS'; end if;
  if p_size is not null and p_size > 15 * 1024 * 1024 then raise exception 'FILE_TOO_BIG'; end if;
  insert into public.report_photos (report_id, storage_path, added_by, file_name, mime, size_bytes)
  values (p_report, p_path, (select auth.uid()), left(coalesce(nullif(trim(p_name), ''), 'photo.jpg'), 120),
          left(coalesce(nullif(p_mime, ''), 'image/jpeg'), 100), p_size)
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
  if p_role not in ('chargehand', 'super_foreman', 'engineer', 'manager', 'executive') then raise exception 'BAD_ROLE'; end if;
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

create or replace function public.my_notifications(p_limit integer default 30)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'unread', (select count(*) from public.notifications where user_id = (select auth.uid()) and read_at is null),
    'items', (select coalesce(jsonb_agg(to_jsonb(n) - 'user_id' order by n.created_at desc), '[]') from (
        select n.*, s.name site_name from public.notifications n join public.sites s on s.id = n.site_id
        where n.user_id = (select auth.uid()) order by n.created_at desc limit least(greatest(p_limit, 1), 100)) n))
$$;

-- Mark some (or, with null, all) of my notifications read.
create or replace function public.read_notifications(p_ids uuid[] default null)
returns void language sql security definer set search_path = '' as $$
  update public.notifications set read_at = now()
  where user_id = (select auth.uid()) and read_at is null and (p_ids is null or id = any (p_ids))
$$;

-- ---------------------------------------------------- build 2: settings
create or replace function private.site_settings(s public.sites)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('code', s.code, 'name', s.name, 'logo', s.logo, 'project_name', s.project_name, 'project_code', s.project_code,
    'client', s.client, 'main_contractor', s.main_contractor, 'consultant', s.consultant,
    'report_prefix', coalesce(nullif(s.report_prefix, ''), s.code), 'default_language', s.default_language,
    'default_hours', s.default_hours, 'cutoff_time', to_char(s.cutoff_time, 'HH24:MI'), 'photos_required', s.photos_required,
    'idle_remark_pct', s.idle_remark_pct, 'updated_at', s.settings_updated_at, 'updated_by', s.settings_updated_by)
$$;

-- Company name and logo, for the sign-in screen (works before sign-in).
create or replace function public.public_branding()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', company_name, 'logo', logo, 'updated_at', updated_at) from public.app_settings where id = 1
$$;

create or replace function private.clean_logo(p text)
returns text language plpgsql immutable set search_path = '' as $$
begin
  if p is null or p = '' then return null; end if;
  if p !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$' then raise exception 'BAD_LOGO'; end if;
  if length(p) > 400000 then raise exception 'LOGO_TOO_BIG'; end if;
  return p;
end $$;

-- Main admin: company name and logo. p: {name, logo (data URL, or "" to go back to the standard logo)}
create or replace function public.admin_save_company(p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_main_admin() then raise exception 'MAIN_ADMIN_ONLY'; end if;
  if length(trim(coalesce(p ->> 'name', ''))) < 2 then raise exception 'NAME_NEEDED'; end if;
  update public.app_settings set company_name = left(trim(p ->> 'name'), 80),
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
    settings_updated_at = now(), settings_updated_by = (select full_name from public.profiles where id = (select auth.uid()))
  where id = p_site;
  return (select private.site_settings(s) from public.sites s where s.id = p_site);
exception when check_violation or invalid_text_representation or numeric_value_out_of_range then
  raise exception 'BAD_SETTING' using hint = 'One of the values is not allowed. Check hours (1 to 16) and the idle % (1 to 100).';
end $$;

-- Locations (mine, or all with the executive tick) with no report on a day.
create or replace function public.missing_reports(p_site uuid, p_date date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'code', l.code) order by l.sort_order, l.code), '[]')
  from public.locations l
  where l.site_id = p_site and l.active and private.is_member(p_site)
    and (l.id in (select private.my_locations(p_site)) or private.can(p_site, 'exec_dashboard'))
    and not exists (select 1 from public.reports r where r.location_id = l.id and r.report_date = p_date)
$$;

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
  where r.site_id = p_site and r.report_date = p_date and r.location_id = any (v_locs) and private.can_see_report(r.id);
  create temporary table if not exists _ds (report_id uuid, earned numeric, spent numeric, pending integer) on commit drop;
  truncate _ds;
  insert into _ds select report_id, sum(earned), sum(spent), count(*) filter (where rate is null)::integer from private.work_lines(v_ids) group by 1;
  return jsonb_build_object(
    'date', p_date, 'scope', case when v_all then 'site' else 'mine' end,
    'totals', (select jsonb_build_object('reports', count(*), 'workers', coalesce(sum(r.workers), 0),
        'manhours', coalesce(sum(r.workers * (r.normal_hours + r.ot_hours)), 0), 'idle', coalesce(sum(r.idle_workers), 0),
        'eff', (select case when sum(spent) > 0 then round(sum(earned) / sum(spent), 4) end from _ds),
        'approved', count(*) filter (where r.status = 'approved'), 'late', count(*) filter (where r.late))
      from public.reports r where r.id = any (v_ids)),
    'by_location', (select coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'reports', coalesce(x.n, 0), 'workers', coalesce(x.w, 0),
          'manhours', coalesce(x.mh, 0), 'idle', coalesce(x.idle, 0), 'eff', x.eff) order by l.sort_order, l.code), '[]')
        from public.locations l left join (
          select r.location_id, count(*) n, sum(r.workers) w, sum(r.workers * (r.normal_hours + r.ot_hours)) mh, sum(r.idle_workers) idle,
                 case when sum(d.spent) > 0 then round(sum(d.earned) / sum(d.spent), 4) end eff
          from public.reports r left join _ds d on d.report_id = r.id where r.id = any (v_ids) group by 1) x on x.location_id = l.id
        where l.id = any (v_locs)),
    'by_trade', (select coalesce(jsonb_agg(jsonb_build_object('label', private.label(t.labels, t.key, v_lang), 'workers', z.s) order by z.s desc), '[]')
        from (select trade_id, sum(workers) s from public.report_labour where report_id = any (v_ids) group by 1) z join public.trades t on t.id = z.trade_id),
    'reports', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'code', r.report_code, 'location', l.name, 'floor', r.floor, 'shift', r.shift,
          'author', r.author_name, 'workers', r.workers, 'manhours', r.workers * (r.normal_hours + r.ot_hours), 'idle', r.idle_workers,
          'eff', case when d.spent > 0 then round(d.earned / d.spent, 4) end, 'status', r.status, 'late', r.late,
          'idle_reason', concat_ws(': ', private.label(i.labels, i.key, v_lang), nullif(r.idle_other, '')), 'remarks', r.remarks)
          order by l.sort_order, r.shift, r.floor), '[]')
        from public.reports r join public.locations l on l.id = r.location_id left join _ds d on d.report_id = r.id
        left join public.idle_reasons i on i.id = r.idle_reason_id where r.id = any (v_ids)),
    'missing', (select coalesce(jsonb_agg(l.name order by l.sort_order, l.code), '[]') from public.locations l
        where l.id = any (v_locs) and not exists (select 1 from public.reports r where r.location_id = l.id and r.report_date = p_date)));
end $$;

-- Grants: the app calls only these functions.
revoke execute on all functions in schema public from public, anon;
do $$ declare f text; begin
  foreach f in array array['app_bootstrap()','site_data(uuid)','set_my_language(text)','save_report(jsonb)',
    'same_place_reports(uuid,date,text,text,uuid)','review_report(uuid,text,text,text)','list_reports(uuid,jsonb,integer,integer)',
    'get_report(uuid)','my_last_report(uuid,uuid)','dashboard(uuid,text,jsonb)','export_data(uuid,text,jsonb)',
    'set_norm(uuid,uuid,numeric,date,text)','suggested_norms(uuid,integer)','admin_site(uuid)','admin_update_member(uuid,uuid,jsonb)',
    'admin_add_existing(uuid,text)','admin_remove_member(uuid,uuid)','admin_set_role_perm(uuid,text,text,boolean)',
    'admin_set_user_perm(uuid,uuid,text,boolean)','admin_save_location(uuid,jsonb)','admin_save_agency(uuid,jsonb)',
    'admin_save_list_item(uuid,text,jsonb)','admin_create_site(text,text)','admin_rename_site(uuid,text,boolean)',
    'can_manage_user(uuid)','add_photo(uuid,text)','admin_create_person(uuid,text,text,text,text,boolean,uuid[])',
    'admin_reset_password(uuid,text)','admin_set_active(uuid,boolean)','add_attachment(uuid,text,text,text,integer)',
    'admin_save_site_settings(uuid,jsonb)','admin_save_company(jsonb)','missing_reports(uuid,date)','daily_summary(uuid,date)',
    'my_notifications(integer)','read_notifications(uuid[])'] loop
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
grant execute on function public.public_branding() to anon, authenticated;   -- the sign-in screen logo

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
    select 1 from public.reports r where r.id = private.report_from_path(name) and r.author_id = (select auth.uid())
      and r.status in ('submitted', 'returned') and split_part(name, '/', 1) = r.site_id::text));

-- ------------------------------------------------- first admin (SQL editor only)
-- Run once, after this file, with your own details (the password is your first password, 8+ characters):
--   select public.setup_main_admin('you@example.com', 'Your Name', 'manager', 'YourPassword1');
-- Roles: chargehand, super_foreman, engineer, manager, executive.
drop function if exists public.setup_main_admin(text, text, text);
create or replace function public.setup_main_admin(p_email text, p_full_name text, p_role text default 'manager', p_password text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_email text := lower(trim(p_email));
begin
  if p_role not in ('chargehand', 'super_foreman', 'engineer', 'manager', 'executive') then
    raise exception 'The role must be one of: chargehand, super_foreman, engineer, manager, executive'; end if;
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

-- ------------------------------------------------------------------ checks
select check_name, case when ok then 'ok' else 'MISSING' end as result from (values
  ('tables', (select count(*) from pg_tables where schemaname = 'public' and tablename in ('sites','profiles','site_members','locations',
     'user_locations','permission_keys','role_permissions','user_permissions','trades','idle_reasons','activities','agencies',
     'activity_norms','reports','report_labour','report_work','report_photos','report_events')) = 18),
  ('row-level security on every table', not exists (select 1 from pg_tables where schemaname = 'public' and not rowsecurity
     and tablename in ('sites','profiles','reports','report_events','role_permissions','user_permissions','app_settings'))),
  ('no direct writes for the app', not exists (select 1 from information_schema.role_table_grants where grantee in ('authenticated','anon')
     and table_schema = 'public' and privilege_type in ('INSERT','UPDATE','DELETE'))),
  ('ticks for every site', (select count(*) from public.role_permissions) = (select count(*) from public.sites) * 5 * (select count(*) from public.permission_keys)),
  ('Al Hamra Waterfront locations', (select count(*) from public.locations l join public.sites s on s.id = l.site_id where s.code = 'WF') >= 6),
  ('trades, activities, idle reasons', (select count(*) from public.trades) >= 12 and (select count(*) from public.activities) >= 13 and (select count(*) from public.idle_reasons) >= 8),
  ('photo bucket is private', exists (select 1 from storage.buckets where id = 'report-photos' and not public)),
  ('photo rules', (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'wf_photos_%') = 2)
) c(check_name, ok);
