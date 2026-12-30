-- Database rule checks. Run with tests/run_db_tests.sh on a throwaway Postgres.
set client_min_messages = notice;
create schema if not exists t;
create or replace function t.login(p_uid uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, false); execute 'set role authenticated'; end $$;
create or replace function t.logout() returns void language plpgsql as $$ begin execute 'reset role'; perform set_config('request.jwt.claims', '', false); end $$;
create or replace function t.ok(p_name text, p_ok boolean) returns void language plpgsql as $$
begin raise notice 'RESULT|%|%', case when p_ok then 'ok' else 'FAIL' end, p_name; end $$;
-- expect an error containing p_code
create or replace function t.fails(p_name text, p_sql text, p_code text) returns void language plpgsql as $$
begin
  begin execute p_sql; perform t.ok(p_name || ' (it was allowed)', false); return;
  exception when others then
    if sqlerrm ilike '%' || p_code || '%' then perform t.ok(p_name, true);
    else perform t.ok(p_name || ' (got: ' || sqlerrm || ')', false); end if;
  end;
end $$;
-- build 4.8: the report is accepted with exactly this gap listed (then undone, so the counts below stay as they were)
create or replace function t.gap(p_name text, p_sql text, p_code text) returns void language plpgsql as $$
declare v jsonb; begin
  begin execute p_sql into v; raise exception 'UNDO'; exception when others then
    if sqlerrm <> 'UNDO' then perform t.ok(p_name || ' (got: ' || sqlerrm || ')', false); return; end if; end;
  perform t.ok(p_name || case when coalesce(v -> 'gaps', '[]') @> jsonb_build_array(jsonb_build_object('code', p_code)) then '' else ' (gaps: ' || coalesce(v ->> 'gaps', 'none') || ')' end,
               coalesce(v -> 'gaps', '[]') @> jsonb_build_array(jsonb_build_object('code', p_code)));
end $$;
grant usage on schema t to authenticated, anon; grant execute on all functions in schema t to authenticated, anon;

create table t.ids (name text primary key, id uuid);
grant select, insert on t.ids to authenticated;
create or replace function t.id(p text) returns uuid language sql stable as $$ select id from t.ids where name = p $$;
create or replace function t.sig() returns text language sql immutable as $$ select 'data:image/png;base64,' || repeat('iVBORw0KGgo', 40) $$;
grant execute on all functions in schema t to authenticated, anon;

-- people
do $$ declare r record; v uuid; begin
  for r in select * from (values
    ('admin','admin@wf.local','Abdul Admin','executive',true),
    ('f1','f1@wf.local','Foreman One','super_foreman',false),
    ('f2','f2@wf.local','Foreman Two','super_foreman',false),
    ('f3','f3@wf.local','Foreman Three','super_foreman',false),
    ('ch','ch@wf.local','Charge Hand','chargehand',false),
    ('eng','eng@wf.local','Engineer E','engineer',false),
    ('mgr','mgr@wf.local','Manager M','manager',false),
    ('exe','exe@wf.local','Exec X','executive',false),
    ('z','z@wf.local','Other Site Z','super_foreman',false)) x(n, email, fname, role, main) loop
    insert into auth.users (email) values (r.email) returning id into v;
    insert into t.ids values (r.n, v);
    insert into public.profiles (id, full_name, login_id, role, is_main_admin) values (v, r.fname, r.email, r.role, r.main);
  end loop;
end $$;
insert into public.sites (code, name) values ('S2', 'Second Site');
select private.seed_site_permissions(id) from public.sites where code = 'S2';
insert into public.locations (site_id, code, name) select id, 'X1', 'Block X1' from public.sites where code = 'S2';
insert into t.ids select 'wf', id from public.sites where code = 'WF';
insert into t.ids select 's2', id from public.sites where code = 'S2';
insert into t.ids select 'loc_' || lower(code), id from public.locations where site_id = t.id('wf');
insert into t.ids select 'loc_x1', id from public.locations where site_id = t.id('s2');
insert into public.site_members (site_id, user_id, is_admin) select t.id('wf'), t.id(n), n = 'admin' from unnest(array['admin','f1','f2','f3','ch','eng','mgr','exe']) n;
insert into public.site_members (site_id, user_id) values (t.id('s2'), t.id('z'));
insert into public.user_locations values (t.id('f1'), t.id('loc_ta')), (t.id('f2'), t.id('loc_ta')), (t.id('f3'), t.id('loc_tb')),
  (t.id('ch'), t.id('loc_ta')), (t.id('eng'), t.id('loc_ta')), (t.id('eng'), t.id('loc_tb')), (t.id('z'), t.id('loc_x1'));
insert into public.user_locations select t.id('mgr'), id from public.locations where site_id = t.id('wf');
insert into t.ids select 'trade_carp', id from public.trades where key = 'carpenter';
insert into t.ids select 'trade_help', id from public.trades where key = 'helper';
insert into t.ids select 'act_shut', id from public.activities where key = 'shuttering';

create or replace function t.report(p_client uuid, p_loc uuid, p_carp int default 10, p_work int default 8) returns jsonb language sql as $$
  select jsonb_build_object('client_id', p_client, 'report_date', (now() at time zone 'Asia/Dubai')::date, 'shift', 'day', 'location_id', p_loc,
    'floor', 'L12', 'signature', t.sig(), 'normal_hours', 8, 'ot_hours', 2, 'idle_workers', 1,
    'labour', jsonb_build_array(jsonb_build_object('trade_id', t.id('trade_carp'), 'workers', p_carp), jsonb_build_object('trade_id', t.id('trade_help'), 'workers', 4)),
    'work', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 100, 'workers', p_work)))
$$;
grant execute on all functions in schema t to authenticated, anon;
insert into t.ids values ('c1', gen_random_uuid()), ('c2', gen_random_uuid()), ('c3', gen_random_uuid()), ('c4', gen_random_uuid());

-- ---- reporting and who sees what
select t.login(t.id('f1'));
select t.fails('sending a report without the sender''s signature is refused', $q$ select public.save_report(t.report(t.id('c1'), t.id('loc_ta')) - 'signature') $q$, 'SIGNATURE_NEEDED');
do $$ begin perform public.save_report(t.report(t.id('c1'), t.id('loc_ta'))); perform t.ok('foreman submits a signed report for his location', true); end $$;
select t.fails('a foreman cannot change his report before it is checked (default)', $q$ select public.save_report(t.report(t.id('c1'), t.id('loc_ta'), 12)) $q$, 'NOT_ALLOWED_EDIT');
select t.logout();
update public.role_permissions set allowed = true where perm = 'edit_own' and role = 'super_foreman' and site_id = t.id('wf');   -- as an admin would tick it
-- build 4.0: by default only the QS, PM and executives see cost and only the QS sets rates; these tests tick both for the
-- construction manager, as an admin can, so the older cost checks still run as him
update public.role_permissions set allowed = true where perm in ('see_costs', 'set_rates') and role = 'manager' and site_id = t.id('wf');
select t.login(t.id('f1'));
do $$ begin perform public.save_report(t.report(t.id('c1'), t.id('loc_ta'), 12)); perform t.ok('sending the same report again changes it, not a second copy', (select count(*) from public.reports where client_id = t.id('c1')) = 1 and (select workers from public.reports where client_id = t.id('c1')) = 16); end $$;
select t.fails('foreman cannot report for a location he is not on', $q$ select public.save_report(t.report(t.id('c2'), t.id('loc_tb'))) $q$, 'LOCATION_NOT_YOURS');
select t.gap('more workers on activities than engaged: sent, and listed for the engineer', $q$ select public.save_report(t.report(t.id('c2'), t.id('loc_ta'), 2, 20)) $q$, 'hours_over');
select t.fails('the app cannot write to a table directly', $q$ insert into public.reports (client_id) values (gen_random_uuid()) $q$, 'permission denied');
select t.fails('the app cannot change a report directly', $q$ update public.reports set status = 'approved' $q$, 'permission denied');
select t.logout();
insert into t.ids select 'r1', id from public.reports where client_id = t.id('c1');

select t.login(t.id('f2'));
select t.ok('second foreman on the same tower sees the report', (select count(*) from public.reports) = 1);
select t.logout();
select t.login(t.id('f3'));
select t.ok('foreman on another tower sees nothing', (select count(*) from public.reports) = 0 and (select count(*) from public.report_work) = 0);
select t.fails('foreman on another tower cannot open it by id', $q$ select public.get_report(t.id('r1')) $q$, 'NOT_FOUND');
select t.logout();
select t.login(t.id('z'));
select t.ok('person on another site sees no reports, sites or locations of this site', (select count(*) from public.reports) = 0 and (select count(*) from public.sites) = 1 and (select count(*) from public.locations) = 1);
select t.fails('person on another site cannot load this site', $q$ select public.site_data(t.id('wf')) $q$, 'NOT_ON_SITE');
select t.logout();
select t.login(t.id('exe'));
select t.ok('executive sees every location of the site', (select count(*) from public.reports) = 1 and jsonb_array_length(public.site_data(t.id('wf')) -> 'locations') = 6);
select t.fails('executive cannot submit a report by default', $q$ select public.save_report(t.report(t.id('c4'), t.id('loc_ta'))) $q$, 'NOT_ALLOWED_SUBMIT');
select t.fails('executive who is not admin cannot change locations', $q$ select public.admin_save_location(t.id('wf'), '{"code":"TF","name":"Tower F"}') $q$, 'ADMINS_ONLY');
select t.fails('executive who is not admin cannot change ticks', $q$ select public.admin_set_role_perm(t.id('wf'), 'chargehand', 'approve', true) $q$, 'ADMINS_ONLY');
select t.ok('executive dashboard works for the executive', (public.dashboard(t.id('wf'), 'exec', jsonb_build_object('from', current_date - 7, 'to', current_date + 1)) -> 'kpi' ->> 'reports')::int = 1);
select t.logout();
select t.login(t.id('f1'));
select t.fails('foreman cannot open the executive dashboard', $q$ select public.dashboard(t.id('wf'), 'exec', jsonb_build_object('from', current_date, 'to', current_date)) $q$, 'NOT_ALLOWED_EXEC');
select t.fails('foreman starts without the dashboard (Home screen instead)', $q$ select public.dashboard(t.id('wf'), 'loc', jsonb_build_object('from', current_date, 'to', current_date)) $q$, 'NOT_ALLOWED_DASHBOARD');
select t.logout(); select t.login(t.id('eng'));
select t.ok('engineer location dashboard counts the tower', (public.dashboard(t.id('wf'), 'loc', jsonb_build_object('from', current_date - 1, 'to', current_date + 1)) -> 'kpi' ->> 'workers')::int = 16);
select t.logout(); select t.login(t.id('f1'));
select t.logout();

-- ---- charge hand
select t.login(t.id('ch'));
do $$ begin perform public.save_report(t.report(t.id('c3'), t.id('loc_ta'))); perform t.ok('charge hand submits a report', true); end $$;
select t.logout();

-- ---- signed approvals
select t.login(t.id('eng'));
select t.fails('approving without a signature is refused', $q$ select public.review_report(t.id('r1'), 'approve', '', '') $q$, 'SIGNATURE_NEEDED');
select t.ok('engineer can approve crew reports by default', (select allowed from public.role_permissions where site_id = t.id('wf') and role = 'engineer' and perm = 'approve'));
select t.fails('returning needs a comment', $q$ select public.review_report(t.id('r1'), 'return', t.sig(), '') $q$, 'COMMENT_NEEDED');
do $$ begin perform public.review_report(t.id('r1'), 'verify', '', 'Checked on site'); perform t.ok('engineer verifies without a signature', (select status from public.reports where id = t.id('r1')) = 'verified'); end $$;
select t.logout();
select t.login(t.id('f1'));
select t.ok('a verified report sent again from the phone is left unchanged', (public.save_report(t.report(t.id('c1'), t.id('loc_ta'), 30)) ->> 'unchanged')::boolean);
select t.ok('verified report stayed as it was', (select workers from public.reports where id = t.id('r1')) = 16);
select t.logout();
select t.login(t.id('mgr'));
do $$ begin perform public.review_report(t.id('r1'), 'approve', t.sig(), 'OK'); perform t.ok('manager approves with a signature', (select status from public.reports where id = t.id('r1')) = 'approved'); end $$;
select t.fails('manager cannot reopen (admins only)', $q$ select public.review_report(t.id('r1'), 'reopen', t.sig(), 'wrong qty') $q$, 'ADMINS_ONLY');
select t.ok('sign-off table has name, signature and time', (select count(*) from public.report_events where report_id = t.id('r1') and action in ('verify','approve') and signature is not null and actor_name <> '') = 1
  and exists (select 1 from public.report_events where report_id = t.id('r1') and action = 'verify' and signature is null));
select t.logout();
select t.login(t.id('admin'));
do $$ begin perform public.review_report(t.id('r1'), 'reopen', t.sig(), 'Quantity wrong'); perform t.ok('admin reopens with a reason and signature', (select status from public.reports where id = t.id('r1')) = 'returned'); end $$;
select t.logout();
select t.login(t.id('f1'));
do $$ begin perform public.save_report(t.report(t.id('c1'), t.id('loc_ta'), 11)); perform t.ok('writer fixes and sends it again', (select status from public.reports where id = t.id('r1')) = 'submitted'
  and exists (select 1 from public.report_events where report_id = t.id('r1') and action = 'resubmit')); end $$;
select t.fails('writer cannot verify his own report', $q$ select public.review_report(t.id('r1'), 'verify', t.sig(), '') $q$, 'NOT_ALLOWED_VERIFY');
select t.logout();

-- ---- ticks
select t.login(t.id('admin'));
do $$ begin perform public.admin_set_role_perm(t.id('wf'), 'chargehand', 'submit', false); perform t.ok('admin changes a role tick', true); end $$;
select t.logout();
select t.login(t.id('ch'));
select t.fails('charge hand cannot submit once the tick is off', $q$ select public.save_report(t.report(gen_random_uuid(), t.id('loc_ta'))) $q$, 'NOT_ALLOWED_SUBMIT');
select t.logout();
select t.login(t.id('admin'));
do $$ begin perform public.admin_set_user_perm(t.id('wf'), t.id('mgr'), 'exec_dashboard', true); perform t.ok('admin gives one manager the executive dashboard', true); end $$;
select t.logout();
select t.login(t.id('mgr'));
select t.ok('that manager now opens the executive dashboard', public.dashboard(t.id('wf'), 'exec', jsonb_build_object('from', current_date - 1, 'to', current_date + 1)) ? 'kpi');
select t.logout();
select t.login(t.id('eng'));
select t.fails('another manager tick was not given to the engineer', $q$ select public.dashboard(t.id('wf'), 'exec', jsonb_build_object('from', current_date, 'to', current_date)) $q$, 'NOT_ALLOWED_EXEC');
-- ---- norms
select t.ok('before a norm is set, efficiency is blank', public.get_report(t.id('r1')) -> 'eff' = 'null'::jsonb);
-- build 3.9: an engineer proposes; only the project manager or an executive approves
do $$ begin
  insert into t.ids values ('np1', public.propose_norm(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'rate', 1.25, 'reason', 'Tower A trial week')));
  perform t.ok('an engineer proposes a norm; it is not in force until approved', public.get_report(t.id('r1')) -> 'eff' = 'null'::jsonb
    and (select status from public.norm_proposals where id = t.id('np1')) = 'open');
end $$;
select t.fails('an engineer cannot put a norm in force', $q$ select public.set_norm(t.id('wf'), t.id('act_shut'), 2, current_date, '') $q$, 'NOT_ALLOWED_NORMS');
select t.fails('an engineer cannot approve a norm', $q$ select public.respond_norm(t.id('np1'), '{"action":"approve"}') $q$, 'NOT_ALLOWED_NORMS');
select t.fails('a second proposal for the same activity waits for the first', $q$ select public.propose_norm(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'rate', 2, 'reason', 'again')) $q$, 'NORM_OPEN');
select t.logout();
select t.login(t.id('mgr'));
do $$ begin perform public.respond_norm(t.id('np1'), '{"action":"counter","rate":1.2,"note":"Shuttering at height is slower"}');
  perform t.ok('the construction manager answers with his own figure and reason', (select rate from public.norm_proposals where id = t.id('np1')) = 1.2
    and jsonb_array_length((select thread from public.norm_proposals where id = t.id('np1'))) = 1); end $$;
select t.fails('a counter needs a reason', $q$ select public.respond_norm(t.id('np1'), '{"action":"counter","rate":1.3}') $q$, 'REASON_NEEDED');
select t.logout();
select t.login(t.id('admin'));
do $$ begin perform public.respond_norm(t.id('np1'), jsonb_build_object('action', 'approve', 'rate', 1.25, 'from', current_date - 30, 'note', 'Agreed with the CM'));
  perform t.ok('the executive approves the agreed figure', (select status from public.norm_proposals where id = t.id('np1')) = 'agreed'); end $$;
-- 100 m2 / 1.25 = 80 earned hours; 8 workers x 10 h = 80 spent hours -> 100 %
select t.ok('efficiency uses earned / spent hours', (public.get_report(t.id('r1')) ->> 'eff')::numeric = 1);
select t.logout();
select t.login(t.id('f1'));
select t.fails('foreman cannot set norms', $q$ select public.set_norm(t.id('wf'), t.id('act_shut'), 2, current_date, '') $q$, 'NOT_ALLOWED_NORMS');
select t.logout();

-- ---- photos
select t.login(t.id('f1'));
do $$ begin insert into storage.objects (bucket_id, name) values ('report-photos', t.id('wf') || '/' || t.id('r1') || '/' || gen_random_uuid() || '.jpg');
  perform t.ok('writer can add a photo to his report', true); end $$;
select t.logout();
select t.login(t.id('f3'));
select t.fails('someone else cannot add a photo to it', $q$ insert into storage.objects (bucket_id, name) values ('report-photos', t.id('wf') || '/' || t.id('r1') || '/' || gen_random_uuid() || '.jpg') $q$, 'row-level security');
select t.ok('foreman on another tower cannot see its photos', (select count(*) from storage.objects where bucket_id = 'report-photos') = 0);
select t.logout();
select t.login(t.id('f2'));
select t.ok('foreman on the same tower can see its photos', (select count(*) from storage.objects where bucket_id = 'report-photos') = 1);
select t.logout();

-- ---- lists for the screens
select t.login(t.id('eng'));
select t.ok('register lists reports with totals', (public.list_reports(t.id('wf'), '{}'::jsonb) ->> 'total')::int = 2);
select t.ok('export works for the engineer', jsonb_array_length(public.export_data(t.id('wf'), 'loc', jsonb_build_object('from', current_date - 1, 'to', current_date + 1)) -> 'reports') = 2);
select t.logout();
select t.login(t.id('ch'));
select t.fails('charge hand cannot export by default', $q$ select public.export_data(t.id('wf'), 'loc', jsonb_build_object('from', current_date, 'to', current_date)) $q$, 'NOT_ALLOWED_EXPORT');
select t.logout();

-- ---- people accounts made inside the database (no Edge Function)
select t.login(t.id('admin'));
do $$ declare r jsonb; begin
  r := public.admin_create_person(t.id('wf'), ' WF1234 ', 'firstpass1', 'New Foreman', 'super_foreman', false, array[t.id('loc_ta')]);
  insert into t.ids values ('new', (r ->> 'id')::uuid);
  perform t.ok('admin adds a person by employee ID', r ->> 'login' = 'wf1234');
end $$;
select t.fails('the same ID cannot be added twice', $q$ select public.admin_create_person(t.id('wf'), 'wf1234', 'firstpass1', 'Copy', 'engineer') $q$, 'LOGIN_TAKEN');
select t.fails('short passwords are refused', $q$ select public.admin_create_person(t.id('wf'), 'wf9999', 'short', 'Some One', 'engineer') $q$, 'PASSWORD_8_CHARACTERS');
select t.fails('odd IDs are refused', $q$ select public.admin_create_person(t.id('wf'), 'wf 99/9', 'firstpass1', 'Some One', 'engineer') $q$, 'BAD_LOGIN_ID');
select t.fails('admins cannot reach the sign-in tables directly', $q$ select count(*) from auth.users $q$, 'permission denied');
select t.fails('admins cannot call the inner account maker', $q$ select private.make_login('x@y.com', 'firstpass1', 'X') $q$, 'permission denied');
select t.logout();
select t.ok('the new sign-in is confirmed, with its email identity', exists (select 1 from auth.users u join auth.identities i on i.user_id = u.id
  where u.id = t.id('new') and u.email = 'wf1234@wf.local' and u.email_confirmed_at is not null and u.aud = 'authenticated'
  and u.confirmation_token = '' and i.provider = 'email' and i.provider_id = u.id::text));
select t.ok('the password works', exists (select 1 from auth.users where id = t.id('new') and encrypted_password = extensions.crypt('firstpass1', encrypted_password)));
select t.ok('the new person is on the site and tower', exists (select 1 from public.user_locations where user_id = t.id('new') and location_id = t.id('loc_ta'))
  and exists (select 1 from public.profiles where id = t.id('new') and role = 'super_foreman' and login_id = 'wf1234'));
select t.login(t.id('f1'));
select t.fails('a foreman cannot add people', $q$ select public.admin_create_person(t.id('wf'), 'wf5555', 'firstpass1', 'Some One', 'engineer') $q$, 'ADMINS_ONLY');
select t.fails('a foreman cannot reset passwords', $q$ select public.admin_reset_password(t.id('new'), 'hacked1234') $q$, 'ADMINS_ONLY');
select t.logout();
select t.login(t.id('z'));
select t.fails('someone on another site cannot switch them off', $q$ select public.admin_set_active(t.id('new'), false) $q$, 'ADMINS_ONLY');
select t.logout();
select t.login(t.id('admin'));
do $$ begin perform public.admin_reset_password(t.id('new'), 'secondpass2'); perform public.admin_set_active(t.id('new'), false); end $$;
select t.fails('admin cannot switch himself off', $q$ select public.admin_set_active(t.id('admin'), false) $q$, 'CANNOT_SWITCH_OFF_SELF');
select t.logout();
select t.ok('reset password works', exists (select 1 from auth.users where id = t.id('new') and encrypted_password = extensions.crypt('secondpass2', encrypted_password)));
select t.ok('switched off: banned from signing in', (select banned_until > now() + interval '10 years' from auth.users where id = t.id('new'))
  and not (select active from public.profiles where id = t.id('new')));
select t.login(t.id('admin'));
do $$ begin perform public.admin_set_active(t.id('new'), true); end $$;
select t.logout();
select t.ok('switched back on', (select banned_until is null from auth.users where id = t.id('new')) and (select active from public.profiles where id = t.id('new')));
-- first admin made straight from the SQL editor
do $$ begin perform public.setup_main_admin('Boss@Example.com', 'Big Boss', 'manager', 'bosspass99');
  perform t.ok('setup_main_admin makes the sign-in and the main admin in one line', exists (select 1 from public.profiles p join auth.users u on u.id = p.id
    where u.email = 'boss@example.com' and p.is_main_admin and u.encrypted_password = extensions.crypt('bosspass99', u.encrypted_password))); end $$;
select t.fails('setup_main_admin without a password for a new email explains what to add', $q$ select public.setup_main_admin('nobody@example.com', 'No Body', 'manager') $q$, '4th value');

-- ================================================================ build 2
select t.ok('report numbers: first report on Tower A is WF-TA-0001', (select report_code from public.reports where id = t.id('r1')) = 'WF-TA-0001');
select t.ok('numbers run per location', (select report_code from public.reports where client_id = t.id('c3')) = 'WF-TA-0002');
-- notifications from the reports above
select t.login(t.id('eng'));
select t.ok('engineer on the tower was told about the new reports', (public.my_notifications() -> 'items') @> '[{"kind":"submitted"}]');
do $$ begin perform public.read_notifications(null); end $$;
select t.ok('mark all read', (public.my_notifications() ->> 'unread')::int = 0);
select t.logout();
select t.login(t.id('mgr'));
select t.ok('manager was told when a report was verified', (public.my_notifications() -> 'items') @> '[{"kind":"verified"}]');
select t.logout();
select t.login(t.id('f3'));
select t.ok('foreman on another tower got nothing about Tower A', (public.my_notifications() ->> 'unread')::int = 0);
select t.fails('nobody can write notifications directly', $q$ insert into public.notifications (user_id, site_id, kind) values (t.id('f3'), t.id('wf'), 'approved') $q$, 'permission denied');
select t.logout();
select t.login(t.id('f1'));
select t.ok('the writer was told when the report was approved', (public.my_notifications() -> 'items') @> '[{"kind":"approved","report_code":"WF-TA-0001"}]');
select t.ok('people only see their own notifications', (select count(*) from public.notifications where user_id <> t.id('f1')) = 0);
select t.logout();

-- site settings
select t.login(t.id('f1'));
select t.fails('a foreman cannot change site settings', $q$ select public.admin_save_site_settings(t.id('wf'), '{"project_name":"X"}') $q$, 'ADMINS_ONLY');
select t.fails('5.5: a foreman cannot change the efficiency limits', $q$ select public.admin_save_company('{"eff_limits":[99,80,70]}') $q$, 'MAIN_ADMIN_ONLY');
select t.fails('a foreman cannot change the company logo', $q$ select public.admin_save_company('{"name":"X Co"}') $q$, 'MAIN_ADMIN_ONLY');
select t.logout();
select t.login(t.id('admin'));
do $$ declare r jsonb; begin
  r := public.admin_save_site_settings(t.id('wf'), jsonb_build_object('project_name', 'Waterfront Towers', 'project_code', '18039', 'client', 'Al Hamra',
    'report_prefix', 'awf', 'default_language', 'hi', 'default_hours', 10, 'cutoff_time', '00:01', 'photos_required', true, 'idle_remark_pct', 20,
    'logo', 'data:image/png;base64,' || repeat('iVBORw0KGgo', 30)));
  perform t.ok('admin saves the site settings', r ->> 'project_code' = '18039' and r ->> 'report_prefix' = 'AWF' and r ->> 'cutoff_time' = '00:01');
end $$;
select t.fails('a logo that is not an image is refused', $q$ select public.admin_save_site_settings(t.id('wf'), '{"logo":"javascript:alert(1)"}') $q$, 'BAD_LOGO');
select t.fails('silly hours are refused', $q$ select public.admin_save_site_settings(t.id('wf'), '{"default_hours":40}') $q$, 'BAD_SETTING');
do $$ begin perform public.admin_save_company('{"name":"Al Hamra Construction & Development","logo":""}'); perform t.ok('main admin saves the company name', true); end $$;
-- build 5.5: the company sets its own efficiency limits
select t.ok('5.5: a company starts with 90, 80 and 70', public.site_data(t.id('wf')) -> 'settings' -> 'eff_limits' = '[90,80,70]' and public.public_branding() -> 'eff_limits' = '[90,80,70]');
select t.fails('5.5: limits in the wrong order are refused', $q$ select public.admin_save_company('{"eff_limits":[80,90,70]}') $q$, 'BAD_LIMITS');
select t.fails('5.5: two equal limits are refused', $q$ select public.admin_save_company('{"eff_limits":[90,90,70]}') $q$, 'BAD_LIMITS');
select t.fails('5.5: two numbers are not enough', $q$ select public.admin_save_company('{"eff_limits":[90,80]}') $q$, 'BAD_LIMITS');
select t.fails('5.5: words are refused', $q$ select public.admin_save_company('{"eff_limits":["a",80,70]}') $q$, 'BAD_LIMITS');
select t.fails('5.5: a limit left empty is refused', $q$ select public.admin_save_company('{"eff_limits":[null,80,70]}') $q$, 'BAD_LIMITS');
select t.fails('5.5: over 200 is refused', $q$ select public.admin_save_company('{"eff_limits":[201,80,70]}') $q$, 'BAD_LIMITS');
do $$ begin perform public.admin_save_company('{"eff_limits":[100,95,90]}');
  perform t.ok('5.5: saving the limits keeps the name, and everyone gets them', public.public_branding() ->> 'name' = 'Al Hamra Construction & Development' and public.site_data(t.id('wf')) -> 'settings' -> 'eff_limits' = '[100,95,90]');
  perform t.ok('5.5: low means under the company''s own "good", on the whole % people see', private.eff_is_low(0.94) and not private.eff_is_low(0.9451) and not private.eff_is_low(null) is true);
  perform public.admin_save_company('{"name":"Al Hamra Construction & Development"}');
  perform t.ok('5.5: saving the name keeps the limits', public.public_branding() -> 'eff_limits' = '[100,95,90]');
  perform public.admin_save_company('{"eff_limits":[90,80,70]}'); end $$;
select t.ok('site settings reach everyone on the site', public.site_data(t.id('wf')) -> 'settings' ->> 'project_name' = 'Waterfront Towers');
do $$ declare r jsonb; begin
  r := public.admin_create_person(t.id('wf'), 'wf7777', 'firstpass1', 'Hindi Speaker', 'chargehand', false, array[t.id('loc_ta')]);
  perform t.ok('new people start in the site language', (select language from public.profiles where id = (r ->> 'id')::uuid) = 'hi');
end $$;
select t.logout();
set role anon;
select t.ok('the sign-in screen can read the company name before sign-in', public.public_branding() ->> 'name' = 'Al Hamra Construction & Development');
select t.fails('but not the site settings', $q$ select count(*) from public.sites $q$, 'permission denied');
reset role;

-- rules, late, "Other" reason
insert into t.ids values ('c5', gen_random_uuid()), ('c6', gen_random_uuid());
insert into t.ids select 'idle_other', id from public.idle_reasons where key = 'other';
select t.login(t.id('f1'));
select t.gap('photo needed when the site asks for one: sent, and listed for the engineer', $q$ select public.save_report(t.report(t.id('c5'), t.id('loc_ta'))) $q$, 'photo');
select t.gap('many idle workers need a remark: sent, and listed for the engineer', $q$ select public.save_report(t.report(t.id('c5'), t.id('loc_ta')) || '{"attachments":1,"idle_workers":5}') $q$, 'remark');
select t.gap('"Other" idle reason needs the reason typed: sent, and listed for the engineer', $q$ select public.save_report(t.report(t.id('c5'), t.id('loc_ta')) || jsonb_build_object('attachments', 1, 'idle_reason_id', t.id('idle_other'))) $q$, 'idle_other');
do $$ declare r jsonb; begin
  r := public.save_report(t.report(t.id('c5'), t.id('loc_ta')) || jsonb_build_object('attachments', 1, 'idle_reason_id', t.id('idle_other'), 'idle_other', 'Waiting for the hoist'));
  perform t.ok('report with the new prefix and typed reason', r ->> 'report_code' = 'AWF-TA-0003'
    and (select idle_other from public.reports where client_id = t.id('c5')) = 'Waiting for the hoist');
  perform t.ok('sent after the cut-off time is marked late', (select late from public.reports where client_id = t.id('c5')));
end $$;
insert into t.ids select 'r5', id from public.reports where client_id = t.id('c5');
-- attachments
do $$ begin
  perform public.add_attachment(t.id('r5'), t.id('wf') || '/' || t.id('r5') || '/' || gen_random_uuid() || '.pdf', 'delivery note.pdf', 'application/pdf', 120000);
  perform t.ok('a PDF can be attached', (select mime from public.report_photos where report_id = t.id('r5')) = 'application/pdf');
end $$;
select t.fails('program files cannot be attached', $q$ select public.add_attachment(t.id('r5'), t.id('wf') || '/' || t.id('r5') || '/' || gen_random_uuid() || '.exe', 'x.exe', '', 10) $q$, 'BAD_PATH');
select t.fails('files over 15 MB are refused', $q$ select public.add_attachment(t.id('r5'), t.id('wf') || '/' || t.id('r5') || '/' || gen_random_uuid() || '.pdf', 'big.pdf', 'application/pdf', 20000000) $q$, 'FILE_TOO_BIG');
do $$ begin insert into storage.objects (bucket_id, name) values ('report-photos', t.id('wf') || '/' || t.id('r5') || '/' || gen_random_uuid() || '.xlsx');
  perform t.ok('storage takes an Excel file for his report', true); end $$;
select t.ok('register shows the report number and file count', (public.list_reports(t.id('wf'), '{"q":"AWF-TA-0003"}') -> 'rows' -> 0 ->> 'files')::int = 1);
select t.logout();
select t.login(t.id('eng'));
select t.ok('daily summary adds up the day', (public.daily_summary(t.id('wf'), (now() at time zone 'Asia/Dubai')::date) -> 'totals' ->> 'reports')::int >= 2
  and (public.daily_summary(t.id('wf'), (now() at time zone 'Asia/Dubai')::date) -> 'missing' ? 'Tower B' or extract(isodow from (now() at time zone 'Asia/Dubai')::date) = 5));   -- on the Friday day off nothing is missing
select t.ok('missing reports lists towers with nothing today (none on the Friday day off)', public.missing_reports(t.id('wf'), (now() at time zone 'Asia/Dubai')::date) @> '[{"code":"TB"}]'
  or (extract(isodow from (now() at time zone 'Asia/Dubai')::date) = 5 and public.missing_reports(t.id('wf'), (now() at time zone 'Asia/Dubai')::date) = '[]'::jsonb));
select t.logout();
select t.login(t.id('ch'));
select t.ok('the charge hand only sees his own towers in the missing list', not (public.missing_reports(t.id('wf'), (now() at time zone 'Asia/Dubai')::date) @> '[{"code":"TB"}]'));
select t.logout();

-- ---- build 3: idle lines, hours per line, equipment, floors, weather, plans, alerts
insert into t.ids values ('c7', gen_random_uuid()), ('c8', gen_random_uuid()), ('c9', gen_random_uuid());
insert into t.ids select 'idle_mat', id from public.idle_reasons where key = 'material';
insert into t.ids select 'eq_crane', id from public.equipment_types where key = 'tower_crane';
create or replace function t.report3(p_client uuid, p_extra jsonb default '{}') returns jsonb language sql as $$
  select (t.report(p_client, t.id('loc_ta')) - 'idle_workers') || jsonb_build_object('attachments', 1, 'remarks', 'Build 3 test', 'floor', 'Roof deck',
    'work', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 100, 'workers', 8, 'hours', 5),
                              jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 170, 'workers', 12, 'hours', 7)),
    'idle', jsonb_build_array(jsonb_build_object('reason_id', t.id('idle_mat'), 'workers', 4, 'hours', 3),
                              jsonb_build_object('reason_id', t.id('idle_other'), 'workers', 2, 'hours', 2, 'note', 'Crane broke down')),
    'equipment', jsonb_build_array(jsonb_build_object('equipment_id', t.id('eq_crane'), 'units', 1, 'hours_used', 6, 'hours_idle', 2)),
    'weather', jsonb_build_object('temp_max', 41.23, 'humidity', 60, 'junk', 'x')) || p_extra
$$;
grant execute on all functions in schema t to authenticated, anon;
select t.login(t.id('f1'));
do $$ declare r jsonb; v uuid; begin
  r := public.save_report(t.report3(t.id('c7')));
  v := (r ->> 'id')::uuid; insert into t.ids values ('r7', v);
  perform t.ok('report with two idle causes, own hours on a line and a crane', (select count(*) from public.report_idle where report_id = v) = 2
    and (select count(*) from public.report_equipment where report_id = v) = 1);
  perform t.ok('lost man-hours are workers x hours per cause', (select sum(workers * hours) from public.report_idle where report_id = v) = 16);
  perform t.ok('first cause and total idle are kept for older screens', (select idle_workers from public.reports where id = v) = 6
    and (select idle_reason_id from public.reports where id = v) = t.id('idle_mat'));
  perform t.ok('efficiency uses the hours on the line', (public.get_report(v) -> 'work' -> 0 ->> 'hours')::numeric = 5 and (public.get_report(v) -> 'work' -> 0 ->> 'target')::numeric = 50);
  perform t.ok('weather is kept, rounded, without unknown keys', (select weather from public.reports where id = v) = '{"temp_max":41.2,"humidity":60}'::jsonb);
  perform t.ok('a new floor joins the tower''s list', public.site_data(t.id('wf')) -> 'locations' @> jsonb_build_array(jsonb_build_object('code', 'TA', 'floors', jsonb_build_array('Roof deck'))));
  perform t.ok('the report shows idle lines, machines and line hours', jsonb_array_length(public.get_report(v) -> 'idle') = 2
    and public.get_report(v) -> 'equipment' -> 0 ->> 'key' = 'tower_crane' and (public.get_report(v) -> 'work' -> 0 ->> 'own_hours')::numeric = 5);
end $$;
select t.gap('build 4.0: paid hours left on no work line and no idle line: sent, and listed for the engineer', $q$ select public.save_report(t.report3(t.id('c8'),
  jsonb_build_object('work', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 10, 'workers', 8, 'hours', 5))))) $q$, 'hours_short');
select t.gap('more man-hours on work and idle than worked: sent, and listed for the engineer', $q$ select public.save_report(t.report3(t.id('c8'),
  jsonb_build_object('work', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 10, 'workers', 14))))) $q$, 'hours_over');
select t.gap('hours on a line cannot be more than the day: sent, and listed for the engineer', $q$ select public.save_report(t.report3(t.id('c8'),
  jsonb_build_object('work', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 10, 'workers', 2, 'hours', 11))))) $q$, 'hours');
select t.gap('"Other" on an idle line needs the reason typed: sent, and listed for the engineer', $q$ select public.save_report(t.report3(t.id('c8'),
  jsonb_build_object('idle', jsonb_build_array(jsonb_build_object('reason_id', t.id('idle_other'), 'workers', 2, 'hours', 2))))) $q$, 'idle_other');
select t.gap('a machine cannot run more than 24 hours: sent, and listed for the engineer', $q$ select public.save_report(t.report3(t.id('c8'),
  jsonb_build_object('equipment', jsonb_build_array(jsonb_build_object('equipment_id', t.id('eq_crane'), 'hours_used', 20, 'hours_idle', 10))))) $q$, 'equip');
do $$ begin
  perform public.save_report(t.report3(t.id('c8'), jsonb_build_object('idle', '[]'::jsonb, 'equipment', '[]'::jsonb,
    'work', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 10, 'workers', 14)))));
  perform t.ok('a slow report is saved', true);
end $$;
select t.ok('an older phone''s single idle reason becomes an idle line', (select note from public.report_idle where report_id = t.id('r5')) = 'Waiting for the hoist');
do $$ begin
  perform public.add_attachment(t.id('r7'), t.id('wf') || '/' || t.id('r7') || '/' || gen_random_uuid() || '.jpg', 'shutter.jpg', 'image/jpeg', 1000, 'w:' || t.id('act_shut'));
  perform public.add_attachment(t.id('r7'), t.id('wf') || '/' || t.id('r7') || '/' || gen_random_uuid() || '.jpg', 'x.jpg', 'image/jpeg', 1000, 'drop table');
  perform t.ok('a photo can belong to a work line, odd tags are dropped', (select array_agg(tag order by tag) from public.report_photos where report_id = t.id('r7')) = array['', 'w:' || t.id('act_shut')]);
end $$;
select t.fails('a foreman cannot set planned quantities', $q$ select public.admin_save_plan(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'planned_qty', 1000)) $q$, 'NOT_ALLOWED_PLANS');
select t.logout();
update public.role_permissions set allowed = true where site_id = t.id('wf') and role = 'engineer' and perm = 'set_plans';

select t.login(t.id('eng'));
do $$ declare p jsonb; begin
  perform public.admin_save_plan(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'location_id', t.id('loc_ta'), 'planned_qty', 1000,
    'finish_date', (now() at time zone 'Asia/Dubai')::date + 30));
  p := public.plans(t.id('wf')) -> 0;
  perform t.ok('engineer sets a planned quantity; % complete counts approved work, the rest shows as pending', (p ->> 'done')::numeric + (p ->> 'pending')::numeric >= 110
    and (p ->> 'pending')::numeric > 0);
  perform public.admin_save_plan(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'location_id', t.id('loc_ta'), 'planned_qty', 2000));
  perform t.ok('saving the same plan again changes it', (select count(*) from public.activity_plans) = 1 and (select planned_qty from public.activity_plans) = 2000);
end $$;
do $$ declare d jsonb; begin
  d := public.dashboard(t.id('wf'), 'loc', jsonb_build_object('from', (now() at time zone 'Asia/Dubai')::date - 1, 'to', (now() at time zone 'Asia/Dubai')::date));
  perform t.ok('dashboard: lost hours by cause', (d -> 'kpi' ->> 'lost_hours')::numeric >= 16 and d -> 'idle' @> '[{"key":"material","hours":12}]');
  perform t.ok('dashboard: crane hours', d -> 'equipment' @> '[{"key":"tower_crane","used":6,"idle":2}]' and (d -> 'kpi' ->> 'equip_used')::numeric = 6);
  perform t.ok('dashboard: plan progress', jsonb_array_length(d -> 'plans') = 1);
end $$;
select t.ok('register filters by idle cause and low efficiency', (public.list_reports(t.id('wf'), jsonb_build_object('idle_reason_id', t.id('idle_mat'))) ->> 'total')::int = 1
  and (public.list_reports(t.id('wf'), '{"low_eff":true}') ->> 'total')::int >= 1
  and not (public.list_reports(t.id('wf'), '{"low_eff":true}') -> 'rows' @> jsonb_build_array(jsonb_build_object('id', t.id('r7')))));
do $$ declare n jsonb; begin
  n := public.my_notifications(10) -> 'alerts';
  perform t.ok('bell alert: reports waiting for the engineer', n @> '[{"kind":"waiting"}]');
  perform t.ok('bell alert: a tower with no report after the cut-off (none on the Friday day off)', n @> '[{"kind":"missing","names":["Tower B"]}]'
    or (extract(isodow from (now() at time zone 'Asia/Dubai')::date) = 5 and not n @> '[{"kind":"missing"}]'));
  perform t.ok('bell alert: a report under 80%', n @> '[{"kind":"low_eff"}]');
end $$;
select t.ok('export has idle and equipment sheets', jsonb_array_length(public.export_data(t.id('wf'), 'loc', jsonb_build_object('from', (now() at time zone 'Asia/Dubai')::date - 1, 'to', (now() at time zone 'Asia/Dubai')::date)) -> 'equipment') = 1);
select t.logout();
select t.login(t.id('f1'));
select t.ok('a foreman gets no checker alerts', not (public.my_notifications(10) -> 'alerts' @> '[{"kind":"waiting"}]'));
select t.logout();

select t.login(t.id('admin'));
do $$ begin
  perform public.admin_save_location(t.id('wf'), jsonb_build_object('id', t.id('loc_ta'), 'code', 'TA', 'name', 'Tower A', 'floors', jsonb_build_array('B1', 'G', 'L1', 'L2', 'L10')));
  perform t.ok('admin sets the floor list in order', public.site_data(t.id('wf')) -> 'locations' @> '[{"code":"TA","floors":["B1","G","L1","L2","L10"]}]' and (select jsonb_path_query_first(public.admin_site(t.id('wf')), '$.locations[*] ? (@.code == "TA").floors')) = '["B1","G","L1","L2","L10"]'::jsonb);
  perform public.admin_save_list_item(t.id('wf'), 'equipment_types', '{"labels":{"en":"Pile rig"}}');
  perform t.ok('admin adds a machine to the list', exists (select 1 from public.equipment_types where key = 'pile_rig' and site_id = t.id('wf')));
  perform public.admin_save_site_settings(t.id('wf'), '{"latitude":"25.7","longitude":"55.8","midday_break":false}');
  perform t.ok('admin sets the site position for the weather', (public.site_data(t.id('wf')) -> 'settings' ->> 'latitude')::numeric = 25.7);
end $$;
select t.fails('a position off the map is refused', $q$ select public.admin_save_site_settings(t.id('wf'), '{"latitude":"125"}') $q$, 'BAD_PLACE');
select t.logout();

-- ---- build 3: QR sign-in, adding an activity with its norm, copying and deleting sites, the bin
create table t.qrc (code text); grant select, insert on t.qrc to anon, authenticated;
update auth.users set encrypted_password = extensions.crypt('adminpass1', extensions.gen_salt('bf', 4)) where id = t.id('admin');
select t.login(t.id('admin'));
do $$ declare r jsonb; begin
  r := public.admin_make_login_code(t.id('ch'), 24);
  insert into t.qrc values (r ->> 'code');
  perform t.ok('admin makes a sign-in code; only its hash is kept', length(r ->> 'code') >= 30
    and not exists (select 1 from public.login_codes where code_hash = r ->> 'code'));
  perform t.ok('the People list shows the open code', public.admin_login_codes(t.id('wf')) ? t.id('ch')::text);
end $$;
select t.logout();
select t.login(t.id('f1'));
select t.fails('a foreman cannot make sign-in codes', $q$ select public.admin_make_login_code(t.id('ch'), 24) $q$, 'ADMINS_ONLY');
select t.logout();
set role anon;
do $$ declare r jsonb; begin
  r := public.qr_sign_in((select code from t.qrc));
  perform t.ok('scanning the code gives a one-time sign-in', r ->> 'email' = 'ch@wf.local' and length(r ->> 'password') >= 30);
end $$;
select t.fails('the same code cannot be used twice', $q$ select public.qr_sign_in((select code from t.qrc)) $q$, 'QR_USED');
select t.fails('a made-up code is refused', $q$ select public.qr_sign_in('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') $q$, 'QR_BAD');
reset role;
select t.login(t.id('admin'));
do $$ begin perform public.admin_make_login_code(t.id('ch'), 24); perform public.admin_cancel_login_codes(t.id('ch'));
  perform t.ok('admin cancels a code', not (public.admin_login_codes(t.id('wf')) ? t.id('ch')::text)); end $$;
select t.logout();
update public.login_codes set code_hash = 'x', used_at = null, revoked_at = null, expires_at = now() - interval '1 hour' where id = (select id from public.login_codes order by created_at limit 1);
update public.login_codes set code_hash = encode(extensions.digest('expiredcodeexpiredcode1', 'sha256'), 'hex') where code_hash = 'x';
set role anon;
select t.fails('an expired code is refused', $q$ select public.qr_sign_in('expiredcodeexpiredcode1') $q$, 'QR_EXPIRED');
reset role;

select t.login(t.id('eng'));
do $$ declare v uuid; begin
  v := public.add_activity(t.id('wf'), '{"labels":{"en":"Kerb stones"},"unit":"m","rate":3.5}');
  perform t.ok('engineer adds an activity; his norm goes for approval', not exists (select 1 from public.activity_norms where activity_id = v)
    and (select rate from public.norm_proposals where activity_id = v and status = 'open') = 3.5
    and public.site_data(t.id('wf')) -> 'activities' @> '[{"key":"kerb_stones"}]');
end $$;
select t.fails('the same activity twice is refused', $q$ select public.add_activity(t.id('wf'), '{"labels":{"en":"Kerb Stones"},"unit":"m"}') $q$, 'ACTIVITY_EXISTS');
select t.logout();
select t.login(t.id('ch'));
select t.fails('a charge hand cannot add activities', $q$ select public.add_activity(t.id('wf'), '{"labels":{"en":"Paving"},"unit":"m²"}') $q$, 'NOT_ALLOWED_NORMS');
select t.logout();

select t.login(t.id('admin'));
do $$ declare v uuid; begin
  v := public.admin_create_site('wf2', 'Waterfront Phase 2', t.id('wf'), '{"settings":true,"locations":true,"lists":true,"norms":true,"ticks":true,"people":true}');
  insert into t.ids values ('wf2', v);
  perform t.ok('new site copies locations and floors', (select count(*) from public.locations where site_id = v) = (select count(*) from public.locations where site_id = t.id('wf'))
    and exists (select 1 from public.location_floors f join public.locations l on l.id = f.location_id where l.site_id = v and l.code = 'TA' and f.name = 'L10'));
  perform t.ok('new site copies the site''s own activities and all norms', exists (select 1 from public.activities where site_id = v and key = 'kerb_stones')
    and (select count(*) from public.activity_norms where site_id = v) = (select count(*) from public.activity_norms where site_id = t.id('wf')));
  perform t.ok('new site copies people and their towers, not reports', exists (select 1 from public.site_members where site_id = v and user_id = t.id('f1'))
    and exists (select 1 from public.user_locations ul join public.locations l on l.id = ul.location_id where l.site_id = v and ul.user_id = t.id('f1') and l.code = 'TA')
    and not exists (select 1 from public.reports where site_id = v));
  perform t.ok('new site copies settings', (select project_name from public.sites where id = v) = '' and (select default_hours from public.sites where id = v) = 10);
end $$;
select t.fails('deleting needs the admin''s password', $q$ select public.admin_delete_reports(t.id('wf'), array[t.id('r7')], 'wrong') $q$, 'WRONG_PASSWORD');
do $$ declare n int; begin
  n := public.admin_delete_reports(t.id('wf'), array[t.id('r7'), t.id('r5')], 'adminpass1', 'test entries');
  perform t.ok('admin deletes two reports from the register', n = 2 and not exists (select 1 from public.reports where id in (t.id('r7'), t.id('r5'))));
  perform t.ok('they are in the bin and the log', jsonb_array_length(public.admin_bin(t.id('wf')) -> 'reports') = 2
    and public.admin_bin(t.id('wf')) -> 'log' -> 0 ->> 'action' = 'delete_reports');
  perform public.admin_restore_report(t.id('r7'));
  perform t.ok('a deleted report comes back with its lines and photos', (select count(*) from public.report_idle where report_id = t.id('r7')) = 2
    and (select count(*) from public.report_photos where report_id = t.id('r7')) = 2 and (select count(*) from public.report_events where report_id = t.id('r7')) >= 1);
end $$;
do $$ begin
  perform public.admin_delete_site(t.id('wf2'), 'adminpass1');
  perform t.ok('a deleted site disappears from the app', not (public.app_bootstrap() -> 'sites' @> jsonb_build_array(jsonb_build_object('code', 'WF2'))));
  perform t.ok('and sits in the bin for 30 days', public.admin_bin(t.id('wf')) -> 'sites' @> jsonb_build_array(jsonb_build_object('code', 'WF2')));
  perform public.admin_restore_site(t.id('wf2'));
  perform t.ok('a deleted site can be put back', public.app_bootstrap() -> 'sites' @> jsonb_build_array(jsonb_build_object('code', 'WF2')));
end $$;
select t.logout();
select t.login(t.id('eng'));
select t.fails('only admins delete reports', $q$ select public.admin_delete_reports(t.id('wf'), array[t.id('r7')], 'x') $q$, 'ADMINS_ONLY');
select t.logout();

-- build 3: my reminder and my week
select t.login(t.id('f1'));
do $$ declare j jsonb; begin
  j := public.set_my_reminder('00:01', '{1,2,3,4,5,6,7}');
  perform t.ok('a foreman sets their own reminder', j ->> 'remind_at' = '00:01' and public.app_bootstrap() -> 'me' ->> 'remind_at' = '00:01');
  perform t.ok('the bell reminds them when no report is sent today',
    (public.my_notifications() -> 'alerts') @> '[{"kind":"reminder"}]'
    or exists (select 1 from public.reports where author_id = t.id('f1') and report_date = (now() at time zone 'Asia/Dubai')::date));
  j := public.set_my_reminder('', null);
  perform t.ok('the reminder can be switched off', public.app_bootstrap() -> 'me' ->> 'remind_at' is null
    and not ((public.my_notifications() -> 'alerts') @> '[{"kind":"reminder"}]'));
  j := public.my_week(t.id('wf'));
  perform t.ok('my week counts only my own reports', (j ->> 'reports')::int = (select count(*) from public.reports where author_id = t.id('f1')
    and site_id = t.id('wf') and report_date > (now() at time zone 'Asia/Dubai')::date - 7));
end $$;
select t.fails('a reminder needs at least one day', $q$ select public.set_my_reminder('07:00', '{}') $q$, 'PICK_DAYS');
select t.fails('my week only on my own sites', $q$ select public.my_week(t.id('s2')) $q$, 'NOT_ON_SITE');
select t.logout();

-- build 3.1: announcements
select t.login(t.id('admin'));
do $$ declare v uuid; begin
  v := public.admin_save_announcement(t.id('wf'), '{"kind":"milestone","title":"Tower A topped out","body":"Well done all","photo":"data:image/jpeg;base64,AAAA","pinned":true}');
  insert into t.ids values ('ann1', v);
  perform t.ok('admin posts an announcement with a photo', (public.announcements(t.id('wf')) -> 0 ->> 'title') = 'Tower A topped out'
    and (public.announcements(t.id('wf')) -> 0 ->> 'has_photo')::boolean and public.announcement_photo(v) like 'data:image/jpeg%');
  perform public.admin_save_announcement(t.id('wf'), jsonb_build_object('id', v, 'title', 'Tower A topped out!', 'photo', 'keep', 'kind', 'celebration'));
  perform t.ok('editing keeps the photo', public.announcement_photo(v) like 'data:image/jpeg%' and (select kind from public.announcements where id = v) = 'celebration');
  perform public.admin_save_announcement(t.id('wf'), jsonb_build_object('id', v, 'title', 'Tower A topped out!', 'photo', ''));
  perform t.ok('the photo can be removed', public.announcement_photo(v) is null);
end $$;
select t.fails('a headline is needed', $q$ select public.admin_save_announcement(t.id('wf'), '{"title":" "}') $q$, 'TITLE_NEEDED');
select t.fails('only pictures are taken as photos', $q$ select public.admin_save_announcement(t.id('wf'), '{"title":"Hello","photo":"javascript:alert(1)"}') $q$, 'BAD_PHOTO');
select t.logout();
select t.login(t.id('f1'));
select t.ok('everyone on the site sees announcements', jsonb_array_length(public.announcements(t.id('wf'))) >= 1);
select t.fails('a foreman cannot post one', $q$ select public.admin_save_announcement(t.id('wf'), '{"title":"Hello"}') $q$, 'ADMINS_ONLY');
select t.fails('a foreman cannot delete one', $q$ select public.admin_delete_announcement(t.id('ann1')) $q$, 'ADMINS_ONLY');
select t.fails('people on another site cannot read them', $q$ select public.announcements(t.id('s2')) $q$, 'NOT_ON_SITE');
select t.logout();
select t.login(t.id('admin'));
do $$ begin perform public.admin_delete_announcement(t.id('ann1'));
  perform t.ok('admin deletes it, and it is logged', not exists (select 1 from public.announcements where id = t.id('ann1'))
    and public.admin_bin(t.id('wf')) -> 'log' -> 0 ->> 'action' = 'delete_announcement'); end $$;
select t.logout();

-- build 4.9: nobody builds a manager report any more; this puts in one from before, as it sits in a live database
create or replace function t.old_manager_report(p_ids uuid[], p_kids uuid[]) returns uuid language plpgsql security definer as $f$
declare v uuid; begin
  insert into public.rollups (site_id, level, report_date, title, report_ids, child_ids, location_ids, author_id, author_name, author_role, code)
  values (t.id('wf'), 'manager', (now() at time zone 'Asia/Dubai')::date, 'Tower A', p_ids, p_kids, array[t.id('loc_ta')], t.id('mgr'), 'Manager M', 'manager',
    'WF-MR-' || lpad(((select count(*) from public.rollups where level = 'manager') + 1)::text, 4, '0')) returning id into v;
  insert into public.rollup_events (rollup_id, action, actor_id, actor_name, actor_role, signature) values (v, 'send', t.id('mgr'), 'Manager M', 'manager', t.sig());
  return v; end $f$;
-- ---- build 3.3: reports to, area and manager reports, project manager, comments, my people
insert into t.ids values ('c20', gen_random_uuid()), ('c21', gen_random_uuid()), ('c22', gen_random_uuid());
select t.login(t.id('admin'));
do $$ declare r jsonb; begin
  r := public.admin_create_person(t.id('wf'), 'pm1', 'pmpass123', 'Project Manager P', 'project_manager', false, '{}');
  insert into t.ids values ('pm', (r ->> 'id')::uuid);
  perform public.team_update(t.id('wf'), t.id('f1'), jsonb_build_object('reports_to', t.id('eng')));
  perform public.team_update(t.id('wf'), t.id('eng'), jsonb_build_object('reports_to', t.id('mgr')));
  perform public.team_update(t.id('wf'), t.id('mgr'), jsonb_build_object('reports_to', t.id('pm')));
  perform t.ok('admin sets who reports to whom', (select reports_to from public.site_members where site_id = t.id('wf') and user_id = t.id('f1')) = t.id('eng'));
end $$;
select t.fails('a reporting loop is refused', $q$ select public.team_update(t.id('wf'), t.id('mgr'), jsonb_build_object('reports_to', t.id('f1'))) $q$, 'BAD_REPORTS_TO');
select t.ok('the project manager role has the site dashboard and send back by default',
  (select bool_and(allowed) from public.role_permissions where site_id = t.id('wf') and role = 'project_manager' and perm in ('exec_dashboard', 'send_back', 'see_costs')));
select t.logout();

select t.login(t.id('f1'));
do $$ begin perform public.save_report(t.report(t.id('c20'), t.id('loc_ta')) || '{"attachments":1}'); end $$;
select t.logout();
insert into t.ids select 'r20', id from public.reports where client_id = t.id('c20');
select t.ok('a crew report goes to the sender''s engineer only', exists (select 1 from public.notifications where report_id = t.id('r20') and user_id = t.id('eng'))
  and not exists (select 1 from public.notifications where report_id = t.id('r20') and user_id = t.id('mgr')));
select t.login(t.id('eng'));
do $$ begin
  perform t.ok('it is on the engineer''s to-do list', exists (select 1 from jsonb_array_elements(public.list_reports(t.id('wf'), '{"todo":true}') -> 'rows') x where x ->> 'id' = t.id('r20')::text));
  perform public.review_report(t.id('r20'), 'verify', '', '');
  perform public.review_report(t.id('r20'), 'approve', t.sig(), '');
  perform t.ok('engineer verifies then approves (signed)', (select status from public.reports where id = t.id('r20')) = 'approved');
  perform t.ok('area report choices list the tower and its approved report',
    exists (select 1 from jsonb_array_elements(public.rollup_candidates(t.id('wf'), 'area', current_date) -> 'locations') l, jsonb_array_elements(l -> 'reports') r
            where r ->> 'id' = t.id('r20')::text and r ->> 'status' = 'approved'));
end $$;
select t.fails('an area report must be signed', $q$ select public.send_rollup(t.id('wf'), jsonb_build_object('level', 'area', 'report_date', current_date, 'report_ids', jsonb_build_array(t.id('r20')))) $q$, 'SIGNATURE_NEEDED');
select t.fails('an area report takes approved crew reports only', $q$ select public.send_rollup(t.id('wf'), jsonb_build_object('level', 'area', 'report_date', current_date, 'signature', t.sig(),
  'report_ids', jsonb_build_array(t.id('r20'), t.id('r1')))) $q$, 'NOT_ALL_APPROVED');
do $$ declare r jsonb; begin
  r := public.send_rollup(t.id('wf'), jsonb_build_object('level', 'area', 'report_date', current_date, 'signature', t.sig(), 'report_ids', jsonb_build_array(t.id('r20'))));
  insert into t.ids values ('ar1', (r ->> 'id')::uuid);
  perform t.ok('engineer sends a signed area report with its own number', r ->> 'code' like '%-AR-0001' and (select title from public.rollups where id = t.id('ar1')) = 'Tower A');
  perform t.ok('the area report has one section per foreman', jsonb_array_length(public.get_rollup(t.id('ar1')) -> 'figures' -> 'by_author') = 1);
end $$;
select t.logout();
select t.ok('the area report goes to the engineer''s manager', exists (select 1 from public.notifications where rollup_id = t.id('ar1') and user_id = t.id('mgr') and kind = 'rollup_sent'));
select t.login(t.id('f1'));
select t.fails('a foreman cannot check an area report', $q$ select public.review_rollup(t.id('ar1'), 'verify', '', '') $q$, 'NOT_ALLOWED');
select t.logout();
select t.login(t.id('mgr'));
do $$ begin
  perform t.ok('the manager sees it waiting', exists (select 1 from jsonb_array_elements(public.list_rollups(t.id('wf'), '{}')) x where x ->> 'id' = t.id('ar1')::text and (x ->> 'waiting_on_me')::boolean));
  perform public.review_rollup(t.id('ar1'), 'verify', '', '');
  perform t.ok('manager verifies without a signature', (select status from public.rollups where id = t.id('ar1')) = 'verified');
end $$;
select t.fails('approving an area report needs a signature', $q$ select public.review_rollup(t.id('ar1'), 'approve', '', '') $q$, 'SIGNATURE_NEEDED');
do $$ declare r jsonb; begin
  perform public.review_rollup(t.id('ar1'), 'approve', t.sig(), 'Good');
  perform t.ok('manager approves it, signed', (select status from public.rollups where id = t.id('ar1')) = 'approved'
    and exists (select 1 from public.rollup_events where rollup_id = t.id('ar1') and action = 'approve' and signature is not null));
  insert into t.ids values ('mr1', t.old_manager_report(array[t.id('r20')], array[t.id('ar1')]));
  perform t.ok('4.9: an older manager report still opens with its area reports', (select code from public.rollups where id = t.id('mr1')) like '%-MR-0001'
    and (public.get_rollup(t.id('mr1')) -> 'children' -> 0 ->> 'id') = t.id('ar1')::text);
end $$;
select t.logout();
select t.ok('4.9: the approved area report reaches the project manager straight away', exists (select 1 from public.notifications where rollup_id = t.id('ar1') and user_id = t.id('pm') and kind = 'rollup_ready'));
select t.login(t.id('pm'));
select t.fails('sending back needs a comment', $q$ select public.review_rollup(t.id('mr1'), 'send_back', '', '') $q$, 'COMMENT_NEEDED');
do $$ begin
  perform public.review_rollup(t.id('mr1'), 'send_back', '', 'Tower A numbers look low');
  perform t.ok('project manager sends it back with a comment', (select status from public.rollups where id = t.id('mr1')) = 'returned'
    and exists (select 1 from public.comments where rollup_id = t.id('mr1') and kind = 'send_back' and resolved_at is null));
  perform t.ok('project manager sees the site portfolio', jsonb_array_length(public.portfolio(jsonb_build_object('from', current_date - 7, 'to', current_date))) = 1);
end $$;
select t.logout();
select t.login(t.id('exe'));
do $$ begin perform public.add_comment(jsonb_build_object('rollup_id', t.id('ar1'), 'kind', 'flag', 'body', 'Why so few workers?'));
  perform t.ok('executive flags an area report with a question', exists (select 1 from public.comments where rollup_id = t.id('ar1') and kind = 'flag')); end $$;
select t.logout();
select t.ok('the flag reaches the project manager', exists (select 1 from public.notifications where rollup_id = t.id('ar1') and user_id = t.id('pm') and kind = 'flag'));
select t.login(t.id('f1'));
select t.fails('a foreman cannot flag', $q$ select public.add_comment(jsonb_build_object('report_id', t.id('r20'), 'kind', 'flag', 'body', 'x')) $q$, 'NOT_ALLOWED');
do $$ begin perform public.add_comment(jsonb_build_object('report_id', t.id('r20'), 'kind', 'comment', 'body', 'Crane was down at 10'));
  perform t.ok('a comment stays with the crew report', public.report_comments(t.id('r20')) -> 0 ->> 'body' = 'Crane was down at 10'); end $$;
select t.logout();
select t.login(t.id('mgr'));
do $$ begin perform public.add_comment(jsonb_build_object('rollup_id', t.id('mr1'), 'kind', 'answer', 'body', 'Two gangs moved to Tower B'));
  perform t.ok('an answer closes the open question', not exists (select 1 from public.comments where rollup_id = t.id('mr1') and kind = 'send_back' and resolved_at is null));
  perform public.send_rollup(t.id('wf'), jsonb_build_object('id', t.id('mr1'), 'level', 'manager', 'report_date', current_date, 'signature', t.sig(), 'child_ids', jsonb_build_array(t.id('ar1'))));
  perform t.ok('the manager sends it again', (select status from public.rollups where id = t.id('mr1')) = 'sent');
  perform t.ok('my people lists everyone under the manager', jsonb_array_length(public.my_team(t.id('wf')) -> 'people') = 2);
  perform public.team_update(t.id('wf'), t.id('f1'), '{"perms":{"approve":true},"due_time":"17:30"}');
  perform t.ok('manager lets a foreman approve and sets his deadline', (select (x -> 'overrides' ->> 'approve')::boolean and x ->> 'due_time' = '17:30'
    from jsonb_array_elements(public.my_team(t.id('wf')) -> 'people') x where x ->> 'id' = t.id('f1')::text));
  perform public.team_update(t.id('wf'), t.id('f1'), '{"perms":{"approve":null}}');
  perform public.team_update(t.id('wf'), t.id('eng'), '{"away":true}');
  perform t.ok('manager marks the engineer away', (select away from public.site_members where site_id = t.id('wf') and user_id = t.id('eng')));
end $$;
select t.fails('a manager cannot give big ticks', $q$ select public.team_update(t.id('wf'), t.id('f1'), '{"perms":{"all_sites":true}}') $q$, 'NOT_ALLOWED');
select t.fails('a manager cannot change people outside his team', $q$ select public.team_update(t.id('wf'), t.id('f3'), '{"away":true}') $q$, 'NOT_ALLOWED');
select t.logout();
select t.login(t.id('f1'));
do $$ begin perform public.save_report(t.report(t.id('c21'), t.id('loc_ta')) || '{"attachments":1}'); end $$;
select t.logout();
select t.ok('with the engineer away, the crew report goes to the manager', exists (select 1 from public.notifications n join public.reports r on r.id = n.report_id
  where r.client_id = t.id('c21') and n.user_id = t.id('mgr')));
update public.site_members set away = false where user_id = t.id('eng');
select t.login(t.id('admin'));
do $$ begin perform public.review_report(t.id('r20'), 'reopen', t.sig(), 'Recount');
  perform t.ok('when a crew report changes, the area report shows it', (public.get_rollup(t.id('ar1')) ->> 'changed')::boolean); end $$;
select t.logout();

-- ---- build 3.3: targets, costs, summaries
select t.login(t.id('mgr'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; v uuid; p jsonb; begin
  v := public.save_target(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'location_id', t.id('loc_tb'), 'period', 'day', 'quantity', 50, 'days', '[1,2,3,4,5,6,7]'::jsonb, 'start_date', d));
  p := public.target_progress(t.id('wf'), d, d, t.id('loc_tb'));
  perform t.ok('a daily target shows on the day', (select (x ->> 'target')::numeric from jsonb_array_elements(p) x where x ->> 'id' = v::text) = 50);
  v := public.save_target(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'location_id', t.id('loc_tb'), 'period', 'week', 'quantity', 70, 'days', '[1,2,3,4,5,6,7]'::jsonb, 'start_date', d));
  p := public.target_progress(t.id('wf'), d, d, t.id('loc_tb'));
  perform t.ok('a weekly target is split over the days left', (select (x ->> 'target')::numeric from jsonb_array_elements(p) x where x ->> 'id' = v::text)
    = round(70.0 / (8 - extract(isodow from d)::integer), 2));
  perform public.delete_target(t.id('wf'), v);
  perform t.ok('a target can be deleted', jsonb_array_length(public.targets(t.id('wf'))) = 1);
end $$;
select t.logout();
select t.login(t.id('f1'));
select t.fails('a foreman cannot set targets', $q$ select public.save_target(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 5)) $q$, 'NOT_ALLOWED');
select t.ok('a foreman sees targets for his tower', jsonb_typeof(public.target_progress(t.id('wf'), current_date, current_date, t.id('loc_ta'))) = 'array');
select t.fails('a foreman cannot see labour rates', $q$ select public.labour_rates(t.id('wf')) $q$, 'NOT_ALLOWED');
select t.fails('a foreman cannot see costs', $q$ select public.cost_summary(t.id('wf'), jsonb_build_object('from', current_date - 7, 'to', current_date + 1)) $q$, 'NOT_ALLOWED');
select t.fails('a foreman cannot open the weekly summary', $q$ select public.period_summary(t.id('wf'), current_date - 6, current_date) $q$, 'NOT_ALLOWED_DASHBOARD');
select t.logout();
select t.login(t.id('admin'));
do $$ begin perform public.admin_save_rate(t.id('wf'), jsonb_build_object('trade_id', t.id('trade_carp'), 'rate', 12.5));
  perform public.admin_save_rate(t.id('wf'), jsonb_build_object('trade_id', t.id('trade_help'), 'rate', 8));
  perform t.ok('admin sets labour rates per trade', jsonb_array_length(public.labour_rates(t.id('wf'))) = 2); end $$;
select t.fails('rates must be sensible', $q$ select public.admin_save_rate(t.id('wf'), jsonb_build_object('trade_id', t.id('trade_carp'), 'rate', -1)) $q$, 'BAD_RATE');
select t.logout();
select t.login(t.id('mgr'));
do $$ declare c jsonb; s jsonb; begin
  c := public.cost_summary(t.id('wf'), jsonb_build_object('from', current_date - 7, 'to', current_date + 1));
  perform t.ok('manager sees labour cost and cost per unit', (c ->> 'total')::numeric > 0 and (c -> 'by_activity' -> 0 ->> 'per_unit')::numeric > 0);
  s := public.period_summary(t.id('wf'), current_date - 6, current_date);
  perform t.ok('weekly summary has totals, the week before, towers and days', (s -> 'now' -> 'totals' ->> 'reports')::integer >= 1
    and s -> 'before' ? 'workers' and jsonb_array_length(s -> 'days') = 7 and jsonb_array_length(s -> 'by_location') >= 1);
end $$;
select t.logout();

-- ---- build 3.3: contractors, locations, people again, bin and clean-up
select t.login(t.id('admin'));
do $$ declare a uuid; b uuid; l uuid; r jsonb; begin
  a := public.admin_save_agency(t.id('wf'), '{"name":"Star Scaffolding","kind":"sub"}');
  perform public.admin_save_agency(t.id('wf'), jsonb_build_object('id', a, 'name', 'Star Scaffolding', 'active', false));
  b := public.admin_save_agency(t.id('wf'), '{"name":"star scaffolding","kind":"direct"}');
  perform t.ok('adding a switched-off contractor again brings it back', a = b and (select active and kind = 'direct' from public.agencies where id = a));
  l := public.admin_save_location(t.id('wf'), '{"code":"TZ","name":"Tower Z","floors":["L1","Podium"]}');
  perform t.ok('a location gets floors and areas', (select count(*) from public.location_floors where location_id = l) = 2);
  perform t.ok('a location with no reports is deleted', public.admin_remove_location(t.id('wf'), l) = 'deleted');
  perform t.ok('and it is gone', not exists (select 1 from public.locations where id = l));
  l := public.admin_save_location(t.id('wf'), '{"code":"TZ","name":"Tower Z"}');
  perform t.ok('its code can be used again', l is not null);
  perform public.admin_set_active(t.id('new'), false);
  r := public.admin_create_person(t.id('wf'), 'wf1234', '', 'New Foreman', 'super_foreman', false, array[t.id('loc_ta')]);
  perform t.ok('a switched-off ID can be added again (same person back)', (r ->> 'reinstated')::boolean and (r ->> 'id')::uuid = t.id('new')
    and (select active from public.profiles where id = t.id('new')));
  l := public.admin_create_site('TMP', 'Temp site');
  perform public.admin_delete_site(l, 'adminpass1');
  l := public.admin_create_site('TMP', 'Temp site again');
  perform t.ok('a deleted site''s code can be used again', l is not null);
end $$;
select t.fails('emptying the bin needs the password', $q$ select public.admin_empty_bin(t.id('wf'), 'wrong') $q$, 'WRONG_PASSWORD');
do $$ declare r jsonb; begin r := public.admin_empty_bin(t.id('wf'), 'adminpass1');
  perform t.ok('empty bin removes deleted reports for good', not exists (select 1 from public.deleted_reports where site_id = t.id('wf')) and (r ->> 'sites')::integer >= 1);
  r := public.admin_cleanup(t.id('wf'), '{"mode":"all","dry_run":true}', null);
  perform t.ok('clean-up shows counts first and deletes nothing', (r ->> 'reports')::integer = (select count(*) from public.reports where site_id = t.id('wf')) and (r ->> 'reports')::integer > 0);
  r := public.admin_cleanup(t.id('wf'), '{"mode":"range","from":"2000-01-01","to":"2000-01-31"}', 'adminpass1');
  perform t.ok('clean-up of a date range removes only those days', (r ->> 'reports')::integer = 0 and exists (select 1 from public.reports where site_id = t.id('wf')));
end $$;
select t.fails('clean-up needs the password', $q$ select public.admin_cleanup(t.id('wf'), '{"mode":"all"}', 'wrong') $q$, 'WRONG_PASSWORD');
select t.logout();
select t.login(t.id('exe'));
select t.fails('only the main admin can clean up', $q$ select public.admin_cleanup(t.id('wf'), '{"mode":"all","dry_run":true}', null) $q$, 'MAIN_ADMIN_ONLY');
select t.logout();
select t.login(t.id('mgr'));
do $$ declare d date := date '2026-03-02'; v uuid; p jsonb; begin   -- a Monday
  v := public.save_target(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'location_id', t.id('loc_tb'), 'period', 'week', 'quantity', 60, 'days', '[1,2,3,4,6,7]'::jsonb, 'start_date', d, 'end_date', d + 30));
  p := public.target_progress(t.id('wf'), d, d + 6, t.id('loc_tb'));
  perform t.ok('over a whole week a weekly target adds up to the week''s quantity', (select (x ->> 'target')::numeric from jsonb_array_elements(p) x where x ->> 'id' = v::text) = 60);
  perform public.delete_target(t.id('wf'), v);
end $$;
select t.logout();
-- ---- planned quantities and targets stay inside one's own locations
select t.login(t.id('eng'));
select t.fails('an engineer cannot set a target for a tower he is not on', $q$ select public.save_target(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'location_id', t.id('loc_tc'), 'quantity', 5)) $q$, 'LOCATION_NOT_YOURS');
select t.fails('only admins set whole-site targets', $q$ select public.save_target(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 5)) $q$, 'LOCATION_NEEDED');
do $$ begin perform public.save_target(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'location_id', t.id('loc_ta'), 'quantity', 5));
  perform t.ok('an engineer sets a target for his own tower', true); end $$;
select t.logout();
update public.role_permissions set allowed = true where site_id = t.id('wf') and role = 'engineer' and perm = 'set_plans';
select t.login(t.id('eng'));
select t.fails('planned quantities only for one''s own towers', $q$ select public.admin_save_plan(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'location_id', t.id('loc_tc'), 'planned_qty', 50)) $q$, 'LOCATION_NOT_YOURS');
select t.fails('whole-site planned quantities are for admins', $q$ select public.admin_save_plan(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'planned_qty', 50)) $q$, 'LOCATION_NEEDED');
select t.logout();
update public.role_permissions set allowed = false where site_id = t.id('wf') and role = 'engineer' and perm = 'set_plans';
-- ---- the bell keeps only the newest 5
do $$ begin insert into public.notifications (user_id, site_id, kind, report_code, location, actor_name)
  select t.id('f2'), t.id('wf'), 'returned', 'X' || g, 'Tower A', 'Test' from generate_series(1, 8) g; end $$;
select t.login(t.id('f2'));
do $$ begin perform public.read_notifications(null);
  perform t.ok('opening the bell clears the number and keeps the newest 5', (public.my_notifications(40) ->> 'unread')::int = 0 and jsonb_array_length(public.my_notifications(40) -> 'items') = 5); end $$;
select t.logout();
-- ================================================================ quantity surveyor
do $$ declare v uuid; begin
  insert into auth.users (email) values ('qs@wf.local') returning id into v;
  insert into t.ids values ('qs', v);
  insert into public.profiles (id, full_name, login_id, role) values (v, 'Quantity Q', 'qs@wf.local', 'quantity_surveyor');
  insert into public.site_members (site_id, user_id) values (t.id('wf'), v);
end $$;
select t.ok('the QS role has a row for every tick on every site',
  (select count(*) from public.role_permissions where role = 'quantity_surveyor') = (select count(*) from public.sites) * (select count(*) from public.permission_keys));
select t.ok('QS screen is on for QS, project manager and executive only', (select array_agg(role order by role) from public.role_permissions
  where site_id = t.id('wf') and perm = 'qs_view' and allowed) = array['executive','project_manager','quantity_surveyor']);
insert into t.ids values ('c_qs', gen_random_uuid());
-- build 4.7: the QS screen is off until an admin turns it on
select t.ok('4.7: the QS screen is off by default', not exists (select 1 from public.sites where qs_screen));
select t.login(t.id('qs'));
select t.fails('4.7: while it is off, the QS cannot open it', $q$ select public.qs_boq(t.id('wf')) $q$, 'NOT_ALLOWED');
select t.logout();
select t.login(t.id('admin'));
select t.fails('4.7: nor can an admin', $q$ select public.qs_quantities(t.id('wf'), current_date - 3, current_date) $q$, 'NOT_ALLOWED');
select t.ok('4.7: an admin turns it on in Site settings', (public.admin_save_site_settings(t.id('wf'), '{"qs_screen":true}') ->> 'qs_screen')::boolean);
select t.logout();
select t.login(t.id('qs'));
select t.fails('a QS does not send crew reports', $q$ select public.save_report(t.report(t.id('c_qs'), t.id('loc_ta')) || '{"attachments":1}') $q$, 'NOT_ALLOWED_SUBMIT');
do $$ declare b jsonb; q jsonb; m jsonb; d date := (now() at time zone 'Asia/Dubai')::date; begin
  perform t.ok('a QS sees every location', (select count(*) from private.my_locations(t.id('wf'))) = (select count(*) from public.locations where site_id = t.id('wf')));
  perform public.qs_save_boq(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'code', ' 03.110 ', 'description', 'Formwork to slabs'));
  b := public.qs_boq(t.id('wf'));
  perform t.ok('BOQ code saved against the activity', (select x ->> 'code' from jsonb_array_elements(b) x where x ->> 'activity_id' = t.id('act_shut')::text) = '03.110');
  q := public.qs_quantities(t.id('wf'), d - 31, d);
  perform t.ok('monthly quantities carry the BOQ code, location and contractor', jsonb_array_length(q -> 'rows') > 0
    and (q -> 'rows' -> 0 ->> 'boq') = '03.110' and (q -> 'rows' -> 0) ? 'location' and (q -> 'rows' -> 0) ? 'contractor'
    and (q -> 'totals' -> 0 ->> 'quantity')::numeric = (select sum(w.quantity) from public.report_work w join public.reports r on r.id = w.report_id
        where r.site_id = t.id('wf') and w.activity_id = t.id('act_shut') and r.report_date between d - 31 and d and r.status <> 'returned'));
  m := public.qs_manhours(t.id('wf'), d - 31, d);
  perform t.ok('man-hours statement splits normal and overtime by trade', jsonb_array_length(m -> 'contractors') > 0
    and (select sum((c ->> 'total')::numeric) from jsonb_array_elements(m -> 'contractors') c)
      = (select sum(rl.workers * (r.normal_hours + r.ot_hours)) from public.reports r join public.report_labour rl on rl.report_id = r.id
         where r.site_id = t.id('wf') and r.report_date between d - 31 and d and r.status <> 'returned')
    and jsonb_array_length(m -> 'contractors' -> 0 -> 'trades') > 0 and (m ->> 'costs')::boolean);
  perform public.admin_save_rate(t.id('wf'), jsonb_build_object('trade_id', t.id('trade_carp'), 'rate', 12.5));
  perform t.ok('a QS sets labour rates', exists (select 1 from public.labour_rates where site_id = t.id('wf') and trade_id = t.id('trade_carp') and rate = 12.5));
  perform public.qs_sign(t.id('wf'), jsonb_build_object('kind', 'manhours', 'from', d - 31, 'to', d, 'signature', t.sig(), 'note', 'Checked'));
  m := public.qs_manhours(t.id('wf'), d - 31, d);
  perform t.ok('the signed statement shows who signed', (m -> 'signoffs' -> 0 ->> 'name') = 'Quantity Q' and (m -> 'signoffs' -> 0 ->> 'role') = 'quantity_surveyor');
  perform public.qs_save_boq(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'code', ''));
  perform t.ok('an empty BOQ code removes it', not exists (select 1 from public.activity_boq where site_id = t.id('wf')));
  perform public.qs_save_boq(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'code', '03.110'));
end $$;
select t.fails('a statement must be signed', $q$ select public.qs_sign(t.id('wf'), jsonb_build_object('kind', 'quantities', 'from', '2026-01-01', 'to', '2026-01-31')) $q$, 'SIGNATURE_NEEDED');
select t.fails('the QS cannot reach another site', $q$ select public.qs_boq(t.id('s2')) $q$, 'NOT_ALLOWED');
select t.logout();
select t.login(t.id('mgr'));
select t.fails('a manager has no QS screen by default', $q$ select public.qs_quantities(t.id('wf'), '2026-01-01', '2026-01-31') $q$, 'NOT_ALLOWED');
select t.fails('a manager may set rates, but never inside a month the QS signed', $q$ select public.admin_save_rate(t.id('wf'), jsonb_build_object('trade_id', t.id('trade_carp'), 'rate', 9, 'from', (now() at time zone 'Asia/Dubai')::date)) $q$, 'RATE_SIGNED');
select t.logout();
select t.login(t.id('exe'));
do $$ begin perform t.ok('an executive sees the QS sheets', jsonb_array_length(public.qs_boq(t.id('wf'))) > 0
  and (public.qs_boq(t.id('wf')) -> 0) ? 'code'); end $$;
select t.logout();
select t.login(t.id('eng'));
select t.ok('an engineer cannot read QS sign-offs', not exists (select 1 from public.qs_signoffs));
select t.logout();
-- ================================================================ build 3.4
-- reports are expected only from places with a crew lead, on working days
insert into public.locations (site_id, code, name) values (t.id('wf'), 'NZ9', 'No crew yet');
select t.login(t.id('mgr'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; fri date; begin
  fri := d + ((5 - extract(isodow from d)::integer + 7) % 7);
  perform t.ok('a place with no crew lead is not counted as a missing report', not exists (select 1 from jsonb_array_elements(public.missing_reports(t.id('wf'), d)) x where x ->> 'code' = 'NZ9'));
  perform t.ok('nothing is missing on the site''s day off (Friday)', jsonb_array_length(public.missing_reports(t.id('wf'), fri)) = 0);
  perform t.ok('the reports tile expects only crew places on working days',
    coalesce((public.dashboard(t.id('wf'), 'loc', jsonb_build_object('from', d, 'to', d)) -> 'kpi' ->> 'expected')::int, 0)
      = (select count(*) from private.my_locations(t.id('wf')) x where private.report_expected(x, d)
           or exists (select 1 from public.reports r2 where r2.location_id = x and r2.report_date = d)));   -- a place that reported on a day off counts on both sides
end $$;
select t.logout();
-- labour cost adds up and overtime is paid at the site's factor
select t.login(t.id('exe'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; c jsonb; m numeric; dsh jsonb; begin
  c := public.cost_summary(t.id('wf'), jsonb_build_object('from', d - 60, 'to', d));
  perform t.ok('labour cost by activity plus time not on any activity adds up to the total',
    abs((c ->> 'total')::numeric - (select coalesce(sum((x ->> 'cost')::numeric), 0) from jsonb_array_elements(c -> 'by_activity') x) - (c ->> 'unbooked')::numeric) < 0.05);
  select sum(rl.workers * (case when extract(isodow from r.report_date) = 5 then (r.normal_hours + r.ot_hours) * 1.5 else r.normal_hours + r.ot_hours * 1.25 end) * coalesce(ra.rate, rt.rate)) into m   -- 4.1: Friday (the day off) all at 1.5
  from public.reports r join public.report_labour rl on rl.report_id = r.id
  left join lateral (select rate from public.labour_rates x where x.site_id = r.site_id and x.trade_id = rl.trade_id and x.agency_id = r.agency_id
                      and x.valid_from <= r.report_date order by x.valid_from desc limit 1) ra on true
  left join lateral (select rate from public.labour_rates x where x.site_id = r.site_id and x.trade_id = rl.trade_id and x.agency_id is null
                      and x.valid_from <= r.report_date order by x.valid_from desc limit 1) rt on true
  where r.site_id = t.id('wf') and r.report_date between d - 60 and d and r.status <> 'returned';
  perform t.ok('overtime hours are costed at 1.25 times', (c ->> 'ot_factor')::numeric = 1.25 and abs((c ->> 'total')::numeric - round(coalesce(m, 0), 2)) < 0.05);
  dsh := public.dashboard(t.id('wf'), 'exec', jsonb_build_object('from', d - 60, 'to', d));
  perform t.ok('the dashboard shows man-hours booked to nothing',
    (dsh -> 'unaccounted' ->> 'manhours')::numeric = (select coalesce(sum(greatest((x ->> 'unaccounted')::numeric, 0)), 0) from jsonb_array_elements(dsh -> 'unaccounted' -> 'by_author') x)
    and (dsh -> 'unaccounted') ? 'by_author');
  perform t.ok('a filtered dashboard does not claim unaccounted hours',
    public.dashboard(t.id('wf'), 'exec', jsonb_build_object('from', d - 60, 'to', d, 'activity_id', t.id('act_shut'))) -> 'unaccounted' = 'null'::jsonb);
end $$;
select t.logout();
update public.sites set ot_factor = 1 where id = t.id('wf');
select t.login(t.id('exe'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; begin
  perform t.ok('an overtime factor of 1 costs overtime like normal hours', (public.cost_summary(t.id('wf'), jsonb_build_object('from', d - 60, 'to', d)) ->> 'ot_factor')::numeric = 1); end $$;
select t.logout();
update public.sites set ot_factor = 1.25 where id = t.id('wf');
-- exports: Contractor, Expected (norm) only for people who see norms, and the set targets
select t.login(t.id('f1'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; e jsonb; begin
  e := public.export_data(t.id('wf'), 'loc', jsonb_build_object('from', d - 60, 'to', d));
  perform t.ok('a foreman''s export has no norm columns', not exists (select 1 from jsonb_array_elements(e -> 'work') x where x ? 'Norm per man-hour' or x ? 'Expected (norm)'));
  perform t.ok('exports say Contractor, not Agency', not exists (select 1 from jsonb_array_elements(e -> 'reports') x where x ? 'Agency') and e ? 'targets');
end $$;
select t.logout();
select t.login(t.id('eng'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; e jsonb; begin
  e := public.export_data(t.id('wf'), 'loc', jsonb_build_object('from', d - 60, 'to', d));
  perform t.ok('an engineer''s export calls the norm quantity "Expected (norm)"', jsonb_array_length(e -> 'work') > 0
    and (e -> 'work' -> 0) ? 'Expected (norm)' and not ((e -> 'work' -> 0) ? 'Target') and (e -> 'reports' -> 0) ? 'Contractor');
end $$;
select t.logout();
-- the project manager accepts the manager report; it is not sent to the QS
select t.ok('the QS is not alerted about manager reports', not exists (select 1 from public.notifications where rollup_id = t.id('mr1') and user_id = t.id('qs')));
select t.login(t.id('exe'));
select t.ok('an executive cannot accept a manager report sent to the project manager', not (public.get_rollup(t.id('mr1')) -> 'can' ->> 'accept')::boolean);
select t.fails('an executive accepting is refused', $q$ select public.review_rollup(t.id('mr1'), 'accept', null, '') $q$, 'NOT_ALLOWED');
select t.logout();
select t.login(t.id('pm'));
do $$ begin
  perform t.ok('the project manager can accept a sent manager report', (public.get_rollup(t.id('mr1')) -> 'can' ->> 'accept')::boolean);
  perform public.review_rollup(t.id('mr1'), 'accept', null, '');
  perform t.ok('an accepted manager report is finished', (select status from public.rollups where id = t.id('mr1')) = 'approved'
    and exists (select 1 from public.rollup_events where rollup_id = t.id('mr1') and action = 'accept'));
end $$;
select t.fails('an accepted report cannot be accepted twice', $q$ select public.review_rollup(t.id('mr1'), 'accept', null, '') $q$, 'NOT_ALLOWED');
select t.logout();
-- my week runs Monday to Sunday
select t.login(t.id('f1'));
select t.ok('"My crew this week" starts on Monday', extract(isodow from (public.my_week(t.id('wf')) ->> 'from')::date) = 1);
select t.logout();
-- the QS delay record
select t.login(t.id('qs'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; x jsonb; begin
  x := public.qs_delays(t.id('wf'), d - 60, d);
  perform t.ok('the delay record totals the idle lines', (x ->> 'total_mh')::numeric = (select coalesce(sum(i.workers * i.hours), 0) from public.report_idle i join public.reports r on r.id = i.report_id
      where r.site_id = t.id('wf') and r.report_date between d - 60 and d and r.status <> 'returned')
    and (x ->> 'total_mh')::numeric = (select coalesce(sum((z ->> 'manhours')::numeric), 0) from jsonb_array_elements(x -> 'by_cause') z));
  perform public.qs_sign(t.id('wf'), jsonb_build_object('kind', 'delays', 'from', d - 60, 'to', d, 'signature', t.sig()));
  perform t.ok('the QS signs the delay record', jsonb_array_length(public.qs_delays(t.id('wf'), d - 60, d) -> 'signoffs') = 1);
end $$;
select t.logout();

-- ================================================================ build 3.5: stopped days
-- On a stopped day nothing counts against anyone: no missing report, no reminder, no target, no late flag.
select t.login(t.id('eng'));
select t.fails('an engineer cannot mark stopped days', $q$ select public.save_stop(t.id('wf'), jsonb_build_object('from', current_date, 'reason', 'weather')) $q$, 'NOT_ALLOWED');
select t.logout();
select t.login(t.id('mgr'));
select t.fails('a manager cannot stop the whole site', $q$ select public.save_stop(t.id('wf'), jsonb_build_object('from', current_date, 'reason', 'weather')) $q$, 'LOCATION_NEEDED');
select t.fails('"other" needs a note', $q$ select public.save_stop(t.id('wf'), jsonb_build_object('from', current_date, 'reason', 'other', 'location_ids', jsonb_build_array(t.id('loc_tb')))) $q$, 'NOTE_NEEDED');
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; dm date; tg uuid; wk0 numeric; wk1 numeric; e0 int; e1 int; v uuid; lst jsonb; begin
  dm := d - (extract(isodow from d)::integer - 1);           -- this week's Monday (a working day)
  -- a weekly target on Tower B, every day of the week
  tg := public.save_target(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'location_id', t.id('loc_tb'), 'period', 'week', 'quantity', 70,
          'days', '[1,2,3,4,5,6,7]'::jsonb, 'start_date', dm - 7));
  select (x ->> 'target')::numeric into wk0 from jsonb_array_elements(public.target_progress(t.id('wf'), dm, dm + 6, t.id('loc_tb'))) x where (x ->> 'id')::uuid = tg;
  e0 := (public.dashboard(t.id('wf'), 'loc', jsonb_build_object('from', dm, 'to', dm)) -> 'kpi' ->> 'expected')::int;
  perform t.ok('before the stop, Tower B is expected to report on Monday', private.report_expected(t.id('loc_tb'), dm) or exists (select 1 from public.reports where location_id = t.id('loc_tb') and report_date = dm));
  v := public.save_stop(t.id('wf'), jsonb_build_object('from', dm, 'to', d, 'reason', 'weather', 'note', 'Heavy rain', 'location_ids', jsonb_build_array(t.id('loc_tb'))));
  insert into t.ids values ('stop1', v);
  perform t.ok('a manager stops one of their towers', exists (select 1 from public.site_stops where id = v and location_ids = array[t.id('loc_tb')]));
  perform t.ok('a stopped tower is not expected to report', not private.report_expected(t.id('loc_tb'), dm) and not private.report_expected(t.id('loc_tb'), d));
  perform t.ok('a stopped tower is not a missing report', not exists (select 1 from jsonb_array_elements(public.missing_reports(t.id('wf'), dm)) x where (x ->> 'id')::uuid = t.id('loc_tb')));
  perform t.ok('the other towers still count', private.report_expected(t.id('loc_ta'), dm) = (extract(isodow from dm) <> 5));
  e1 := (public.dashboard(t.id('wf'), 'loc', jsonb_build_object('from', dm, 'to', dm)) -> 'kpi' ->> 'expected')::int;
  perform t.ok('the reports tile expects one place fewer (unless it reported anyway)', e1 = e0 - 1 or exists (select 1 from public.reports where location_id = t.id('loc_tb') and report_date = dm));
  perform t.ok('no target is due on a stopped day', not exists (select 1 from jsonb_array_elements(public.target_progress(t.id('wf'), dm, dm, t.id('loc_tb'))) x
      where (x ->> 'location_id')::uuid = t.id('loc_tb') and (x ->> 'target')::numeric > 0));
  select (x ->> 'target')::numeric into wk1 from jsonb_array_elements(public.target_progress(t.id('wf'), dm, dm + 6, t.id('loc_tb'))) x where (x ->> 'id')::uuid = tg;
  perform t.ok('a weekly target shrinks by its stopped days (none left on a Sunday)', wk0 = 70 and abs(coalesce(wk1, 0) - 70.0 * (7 - (d - dm + 1)) / 7) < 0.05);
  perform t.ok('the daily share after the stop is the rest of the shrunk week spread over the days left', d - dm >= 6 or abs(coalesce((select (x ->> 'target')::numeric
      from jsonb_array_elements(public.target_progress(t.id('wf'), d + 1, d + 1, t.id('loc_tb'))) x where (x ->> 'id')::uuid = tg), 0)
      - greatest(0, round((70.0 * (7 - (d - dm + 1)) / 7 - coalesce((select sum(w.quantity) from public.report_work w join public.reports r on r.id = w.report_id
          where r.location_id = t.id('loc_tb') and w.activity_id = t.id('act_shut') and r.report_date between dm and d and r.status <> 'returned'), 0)) / (6 - (d - dm)), 2))) < 0.05);
  lst := public.stops(t.id('wf'), dm, d);
  perform t.ok('the manager sees the stop and may remove it', (lst ->> 'can_add')::boolean and exists (select 1 from jsonb_array_elements(lst -> 'list') x where (x ->> 'id')::uuid = v and (x ->> 'can_delete')::boolean));
  perform t.ok('the dashboard lists the stop', exists (select 1 from jsonb_array_elements(public.dashboard(t.id('wf'), 'loc', jsonb_build_object('from', dm, 'to', d)) -> 'stops') x where (x ->> 'id')::uuid = v));
  perform t.ok('the daily summary lists the stop', jsonb_array_length(public.daily_summary(t.id('wf'), d) -> 'stops') >= 1);
  perform t.ok('the finish forecast skips a stopped day', private.work_day_after(t.id('wf'), t.id('loc_tb'), dm - 1, 1) > dm);
  perform t.ok('the reports tile never shows more reported than expected', not exists (select 1 from (select public.dashboard(t.id('wf'), 'loc', jsonb_build_object('from', d - 60, 'to', d)) -> 'kpi' k) z
      where (k ->> 'location_days')::int > (k ->> 'expected')::int));
end $$;
select t.logout();
-- the crew of the stopped tower: no reminder, no late flag, and they cannot remove the stop
select t.login(t.id('f3'));
do $$ declare a jsonb; r jsonb; begin
  perform public.set_my_reminder('00:01', '{1,2,3,4,5,6,7}');
  a := public.my_notifications(20) -> 'alerts';
  perform t.ok('no "send your report" reminder on a stopped day', not exists (select 1 from jsonb_array_elements(a) x where x ->> 'kind' = 'reminder' and (x ->> 'site_id')::uuid = t.id('wf')));
  perform t.ok('the crew sees the stop on Home', jsonb_array_length(public.stops(t.id('wf'), (now() at time zone 'Asia/Dubai')::date, (now() at time zone 'Asia/Dubai')::date) -> 'list') >= 1
    and not (public.stops(t.id('wf'), current_date, current_date) ->> 'can_add')::boolean);
  r := public.save_report(t.report3(gen_random_uuid()) || jsonb_build_object('location_id', t.id('loc_tb')));
  perform t.ok('a report sent on a stopped day is never late', not (select late from public.reports where id = (r ->> 'id')::uuid));
end $$;
select t.fails('the crew cannot remove a stop', $q$ select public.delete_stop(t.id('wf'), t.id('stop1')) $q$, 'NOT_ALLOWED');
select t.logout();
-- the project manager stops the whole site for a holiday
select t.login(t.id('pm'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; h date; v uuid; begin
  h := d + 7 + ((3 - extract(isodow from d)::integer + 7) % 7);   -- a Wednesday ahead
  v := public.save_stop(t.id('wf'), jsonb_build_object('from', h, 'reason', 'holiday', 'note', 'National Day'));
  perform t.ok('the project manager stops the whole site ahead of time', (select location_ids is null from public.site_stops where id = v));
  perform t.ok('nobody is expected on a site holiday', jsonb_array_length(public.missing_reports(t.id('wf'), h)) = 0
    and not exists (select 1 from public.locations l where l.site_id = t.id('wf') and private.report_expected(l.id, h)));
  perform t.ok('no target is due anywhere on a site holiday', not exists (select 1 from jsonb_array_elements(public.target_progress(t.id('wf'), h, h, null)) x where (x ->> 'target')::numeric > 0)
    and exists (select 1 from public.targets where site_id = t.id('wf')));
end $$;
select t.logout();
select t.login(t.id('qs'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; x jsonb; begin
  x := public.qs_delays(t.id('wf'), d - 30, d + 60);
  perform t.ok('the QS delay record lists weather stops, not holidays', exists (select 1 from jsonb_array_elements(x -> 'stops') z where z ->> 'reason' = 'weather')
    and not exists (select 1 from jsonb_array_elements(x -> 'stops') z where z ->> 'reason' = 'holiday'));
end $$;
select t.logout();
select t.login(t.id('mgr'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; begin
  perform public.delete_stop(t.id('wf'), t.id('stop1'));
  perform t.ok('removing a stop brings the tower back', not exists (select 1 from public.site_stops where id = t.id('stop1')) and not private.stopped(t.id('wf'), t.id('loc_tb'), d)
  );
end $$;
select t.logout();
select t.ok('adding and removing stops is kept in the log', exists (select 1 from public.admin_log where action = 'stop_add') and exists (select 1 from public.admin_log where action = 'stop_remove'));
-- ================================================================ build 3.6
-- a crew report from someone who sends the manager's daily report counts as approved when sent,
-- goes up only in his own manager's daily report, and only once
-- build 4.6: a construction manager sends no crew reports unless admin ticks it for him
select t.login(t.id('mgr'));
select t.fails('4.6: a construction manager cannot send a crew report by default', $q$ select public.save_report(t.report(gen_random_uuid(), t.id('loc_tb'), 6, 5) || '{"attachments":1}') $q$, 'NOT_ALLOWED_SUBMIT');
select t.logout();
update public.role_permissions set allowed = true where role = 'manager' and perm = 'submit' and site_id = t.id('wf');
select t.login(t.id('mgr'));
do $$ declare r jsonb; c jsonb; d date := (now() at time zone 'Asia/Dubai')::date; begin
  r := public.save_report(t.report(gen_random_uuid(), t.id('loc_tb'), 6, 5) || '{"attachments":1}');
  insert into t.ids values ('own1', (r ->> 'id')::uuid);
  perform t.ok('the manager''s own crew report counts as approved when sent', r ->> 'status' = 'approved'
    and (select status = 'approved' and self_approved from public.reports where id = t.id('own1')));
  perform t.ok('it is signed off as his own report in the history', exists (select 1 from public.report_events where report_id = t.id('own1') and action = 'approve' and actor_id = t.id('mgr')));
  c := public.rollup_candidates(t.id('wf'), 'cover', d);
  perform t.ok('it shows in what he can send up', exists (select 1 from jsonb_array_elements(c -> 'own') x where (x ->> 'id')::uuid = t.id('own1') and x -> 'used_in' = 'null'::jsonb));
  perform t.ok('the dashboard counts self-approved reports', (public.dashboard(t.id('wf'), 'loc', jsonb_build_object('from', d, 'to', d)) -> 'kpi' ->> 'self_approved')::int >= 1);
end $$;
select t.logout();
select t.login(t.id('eng'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; begin
  perform t.ok('the engineer does not get the manager''s own report to pass up', not exists (select 1 from jsonb_array_elements(public.rollup_candidates(t.id('wf'), 'area', d) -> 'locations') l,
    jsonb_array_elements(l -> 'reports') x where (x ->> 'id')::uuid = t.id('own1')));
  perform t.ok('nor on his to-do list', not exists (select 1 from jsonb_array_elements(public.list_reports(t.id('wf'), '{"todo":true}') -> 'rows') x where (x ->> 'id')::uuid = t.id('own1')));
end $$;
select t.fails('an engineer cannot put the manager''s own report in his daily report', $q$ select public.send_rollup(t.id('wf'), jsonb_build_object('level', 'area',
  'report_date', (now() at time zone 'Asia/Dubai')::date, 'signature', t.sig(), 'report_ids', jsonb_build_array(t.id('own1')))) $q$, 'NOT_ALLOWED');
select t.fails('a crew report already in one engineer''s daily report cannot go in a second', $q$ select public.send_rollup(t.id('wf'), jsonb_build_object('level', 'area',
  'report_date', (select report_date from public.reports where id = t.id('r20')), 'signature', t.sig(), 'report_ids', jsonb_build_array(t.id('r20')))) $q$, 'ALREADY_SENT');
select t.logout();
select t.login(t.id('mgr'));
do $$ declare r jsonb; g jsonb; d date := (now() at time zone 'Asia/Dubai')::date; begin
  r := public.send_rollup(t.id('wf'), jsonb_build_object('level', 'area', 'cover', true, 'report_date', d, 'signature', t.sig(), 'report_ids', jsonb_build_array(t.id('own1'))));
  insert into t.ids values ('mr_own', (r ->> 'id')::uuid);
  perform t.ok('4.9: the manager sends his own crew report up with one signature, and it counts as approved', (select t.id('own1') = any (report_ids) and status = 'approved' and cover from public.rollups where id = t.id('mr_own'))
    and exists (select 1 from public.rollup_events where rollup_id = t.id('mr_own') and action = 'approve' and signature is not null));
  g := public.get_rollup(t.id('mr_own'));
  perform t.ok('its figures include the own report''s workers', (g -> 'figures' -> 'totals' ->> 'workers')::int >= 6);
  perform t.ok('the choices now show where the report went', (select x -> 'used_in' <> 'null'::jsonb from jsonb_array_elements(public.rollup_candidates(t.id('wf'), 'cover', d) -> 'own') x where (x ->> 'id')::uuid = t.id('own1')));
end $$;
select t.fails('an own crew report goes up only once', $q$ select public.send_rollup(t.id('wf'), jsonb_build_object('level', 'area', 'cover', true,
  'report_date', (now() at time zone 'Asia/Dubai')::date, 'signature', t.sig(), 'report_ids', jsonb_build_array(t.id('own1')))) $q$, 'ALREADY_SENT');
select t.fails('4.9: a new manager''s report cannot be built', $q$ select public.send_rollup(t.id('wf'), jsonb_build_object('level', 'manager',
  'report_date', (now() at time zone 'Asia/Dubai')::date, 'signature', t.sig())) $q$, 'MANAGER_REPORT_OFF');
select t.logout();
select t.login(t.id('f1'));
do $$ declare r jsonb; begin
  r := public.save_report(t.report(gen_random_uuid(), t.id('loc_ta')) || '{"attachments":1}');
  perform t.ok('a foreman''s report still waits for checking', r ->> 'status' <> 'approved' and not (select self_approved from public.reports where id = (r ->> 'id')::uuid));
end $$;
select t.logout();

-- contractor types: direct labour, subcontractor, manpower supply, plant hire
select t.login(t.id('admin'));
do $$ declare a uuid; b uuid; begin
  a := public.admin_save_agency(t.id('wf'), '{"name":"Gulf Manpower","kind":"supply"}');
  b := public.admin_save_agency(t.id('wf'), '{"name":"Crane Hire Co","kind":"plant"}');
  insert into t.ids values ('ag_sup', a), ('ag_plant', b);
  perform t.ok('manpower supply and plant hire are contractor types', (select kind from public.agencies where id = a) = 'supply' and (select kind from public.agencies where id = b) = 'plant');
end $$;
select t.logout();
select t.fails('an unknown contractor type is refused by the table', $q$ insert into public.agencies (site_id, name, kind) values (t.id('wf'), 'Odd', 'other') $q$, 'agencies_kind_ok');

-- rates with a start date: a new rate never changes the days before it
select t.login(t.id('mgr'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; begin
  perform public.admin_save_rate(t.id('wf'), jsonb_build_object('trade_id', t.id('trade_carp'), 'agency_id', t.id('ag_sup'), 'rate', 11));
  perform t.ok('the first rate for a contractor''s trade starts the day after the last signed month', (select valid_from from public.labour_rates where agency_id = t.id('ag_sup') and trade_id = t.id('trade_carp'))
    = d + 1);
  perform public.admin_save_rate(t.id('wf'), jsonb_build_object('trade_id', t.id('trade_carp'), 'agency_id', t.id('ag_sup'), 'rate', 14, 'from', d + 10));
  perform t.ok('a later rate is kept beside the old one', (select count(*) from public.labour_rates where agency_id = t.id('ag_sup') and trade_id = t.id('trade_carp')) = 2);
  perform t.ok('a manager with Set labour rates sees the rates list with start dates', exists (select 1 from jsonb_array_elements(public.labour_rates(t.id('wf'))) x where x ? 'from'));
end $$;
select t.fails('a rate needs a sensible amount', $q$ select public.admin_save_rate(t.id('wf'), jsonb_build_object('trade_id', t.id('trade_carp'), 'agency_id', t.id('ag_sup'), 'rate', 0, 'from', (now() at time zone 'Asia/Dubai')::date + 20)) $q$, 'BAD_RATE');
select t.logout();
select t.ok('the old rate applies before the start date, the new one from it',
  private.rate_on(t.id('wf'), t.id('trade_carp'), t.id('ag_sup'), (now() at time zone 'Asia/Dubai')::date + 9) = 11
  and private.rate_on(t.id('wf'), t.id('trade_carp'), t.id('ag_sup'), (now() at time zone 'Asia/Dubai')::date + 10) = 14);
select t.ok('a contractor with no own rate uses the general rate', private.rate_on(t.id('wf'), t.id('trade_carp'), t.id('ag_plant'), (now() at time zone 'Asia/Dubai')::date)
  = private.rate_on(t.id('wf'), t.id('trade_carp'), null, (now() at time zone 'Asia/Dubai')::date));
select t.ok('setting a rate is kept in the log', exists (select 1 from public.admin_log where action = 'rate_set'));
select t.ok('build 4.0: Set labour rates is on for the QS only by default',
  (select bool_and(allowed) from public.role_permissions where site_id = t.id('wf') and perm = 'set_rates' and role = 'quantity_surveyor')
  and not exists (select 1 from public.role_permissions where site_id = t.id('wf') and perm = 'set_rates' and role in ('project_manager', 'executive', 'plant_manager', 'engineer') and allowed)
  and not exists (select 1 from public.role_permissions where site_id = t.id('wf') and perm = 'set_rates' and role in ('foreman', 'super_foreman', 'charge_hand') and allowed));
-- Set labour rates brings See costs with it
update public.role_permissions set allowed = false where site_id = t.id('wf') and role = 'engineer' and perm in ('see_costs', 'set_rates');
select t.login(t.id('eng'));
select t.fails('without the tick an engineer cannot set rates', $q$ select public.admin_save_rate(t.id('wf'), jsonb_build_object('trade_id', t.id('trade_help'), 'rate', 9, 'from', (now() at time zone 'Asia/Dubai')::date + 30)) $q$, 'NOT_ALLOWED');
select t.logout();
update public.role_permissions set allowed = true where site_id = t.id('wf') and role = 'engineer' and perm = 'set_rates';
select t.login(t.id('eng'));
do $$ begin perform t.ok('Set labour rates also lets him see costs', public.cost_summary(t.id('wf'), jsonb_build_object('from', current_date - 7, 'to', current_date)) ? 'total'); end $$;
select t.logout();
update public.role_permissions set allowed = false where site_id = t.id('wf') and role = 'engineer' and perm = 'set_rates';

-- a signed statement warns when today's figures for the same period differ from what was signed
select t.login(t.id('qs'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; begin
  perform public.qs_sign(t.id('wf'), jsonb_build_object('kind', 'quantities', 'from', d - 3, 'to', d, 'signature', t.sig(), 'note', ''));
  perform t.ok('a fresh signature is not marked changed', not exists (select 1 from jsonb_array_elements(public.qs_quantities(t.id('wf'), d - 3, d) -> 'signoffs') s where (s ->> 'changed')::boolean));
end $$;
select t.logout();
update public.report_work set quantity = quantity + 5 where report_id = t.id('own1');
select t.login(t.id('qs'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; begin
  perform t.ok('after a report changes, the signature is marked changed', exists (select 1 from jsonb_array_elements(public.qs_quantities(t.id('wf'), d - 3, d) -> 'signoffs') s where (s ->> 'changed')::boolean));
end $$;
select t.logout();
update public.report_work set quantity = quantity - 5 where report_id = t.id('own1');
-- ================================================================ build 3.7: the plant team
do $$ declare v uuid; w uuid; begin
  insert into auth.users (email) values ('plm@wf.local') returning id into v;
  insert into auth.users (email) values ('pls@wf.local') returning id into w;
  insert into t.ids values ('plm', v), ('pls', w);
  insert into public.profiles (id, full_name, login_id, role) values (v, 'Plant Manager K', 'plm@wf.local', 'plant_manager'), (w, 'Plant Supervisor S', 'pls@wf.local', 'plant_supervisor');
  insert into public.site_members (site_id, user_id, reports_to) values (t.id('wf'), v, t.id('pm')), (t.id('wf'), w, v);
end $$;
insert into t.ids select 'trade_op', id from public.trades where key = 'operator' and site_id is null;
insert into t.ids select 'trade_rig', id from public.trades where key = 'rigger' and site_id is null;
insert into t.ids select 'eq_tc', id from public.equipment_types where key = 'tower_crane' and site_id is null;
insert into t.ids select 'eq_mc', id from public.equipment_types where key = 'mobile_crane' and site_id is null;
select t.ok('plant trades: operator, rigger, flagman, signalman', (select count(*) from public.trades where plant and site_id is null) = 4);
select t.ok('the two plant roles get their ticks', (select bool_and(allowed) from public.role_permissions where site_id = t.id('wf')
  and ((role = 'plant_supervisor' and perm = 'plant_log') or (role = 'plant_manager' and perm in ('plant_check', 'plant_report', 'all_locations')))));
-- build 4.0: the plant manager does not see cost by default; this test ticks it, as an admin can, to check the plant cost figures
update public.role_permissions set allowed = true where site_id = t.id('wf') and role = 'plant_manager' and perm in ('see_costs', 'set_rates');
select t.ok('a foreman has no plant ticks', not exists (select 1 from public.role_permissions where site_id = t.id('wf') and role = 'super_foreman' and perm like 'plant%' and allowed));

-- the admin turns the plant team on: foremen stop counting plant trades and machines
select t.login(t.id('admin'));
do $$ begin perform public.admin_save_site_settings(t.id('wf'), '{"plant_team":true,"plant_due_time":"18:00"}');
  perform t.ok('the site setting turns the plant team on', (select plant_team from public.sites where id = t.id('wf'))); end $$;
select t.logout();
select t.login(t.id('f1'));
select t.fails('with the plant team on, a crew report cannot count operators', $q$ select public.save_report(t.report(gen_random_uuid(), t.id('loc_ta')) || '{"attachments":1}'
  || jsonb_build_object('labour', jsonb_build_array(jsonb_build_object('trade_id', t.id('trade_carp'), 'workers', 10), jsonb_build_object('trade_id', t.id('trade_op'), 'workers', 1)))) $q$, 'PLANT_TEAM_LOGS');
select t.fails('nor machine lines', $q$ select public.save_report(t.report(gen_random_uuid(), t.id('loc_ta')) || '{"attachments":1}'
  || jsonb_build_object('equipment', jsonb_build_array(jsonb_build_object('equipment_id', t.id('eq_tc'), 'units', 1, 'hours_used', 8, 'hours_idle', 0)))) $q$, 'PLANT_TEAM_LOGS');
select t.logout();

-- crew rates (months the QS signed are locked, so set straight in the table for the test)
insert into public.labour_rates (site_id, trade_id, rate, valid_from) values (t.id('wf'), t.id('trade_op'), 20, '2000-01-01'), (t.id('wf'), t.id('trade_rig'), 15, '2000-01-01');
-- the plant manager adds machines and machine rates
select t.login(t.id('plm'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; begin
  insert into t.ids values ('m_tc', public.save_machine(t.id('wf'), jsonb_build_object('equipment_id', t.id('eq_tc'), 'code', 'tc-01', 'agency_id', t.id('ag_plant'),
    'location_id', t.id('loc_ta'), 'on_hire', d - 10)));
  insert into t.ids values ('m_mc', public.save_machine(t.id('wf'), jsonb_build_object('equipment_id', t.id('eq_mc'), 'code', 'MC-02', 'location_id', t.id('loc_tb'), 'on_hire', d - 10)));
  perform t.ok('the plant manager adds machines (numbers in capitals)', (select code from public.machines where id = t.id('m_tc')) = 'TC-01');
  perform public.save_plant_rate(t.id('wf'), jsonb_build_object('equipment_id', t.id('eq_tc'), 'agency_id', t.id('ag_plant'), 'rate', 200, 'idle_rate', 150));
  perform public.save_plant_rate(t.id('wf'), jsonb_build_object('equipment_id', t.id('eq_mc'), 'rate', 120));
  perform t.ok('machine rates by type and supplier, from a date', jsonb_array_length(public.plant_rates(t.id('wf'))) = 2);
end $$;
select t.fails('a machine number is used once on a site', $q$ select public.save_machine(t.id('wf'), jsonb_build_object('equipment_id', t.id('eq_mc'), 'code', 'TC-01')) $q$, 'NAME_TAKEN');
select t.logout();
select t.login(t.id('pls'));
select t.fails('a plant supervisor cannot add machines', $q$ select public.save_machine(t.id('wf'), jsonb_build_object('equipment_id', t.id('eq_mc'), 'code', 'X-9')) $q$, 'NOT_ALLOWED');
select t.fails('a machine log takes plant trades only', $q$ select public.save_plant_log(t.id('wf'), jsonb_build_object('machine_id', t.id('m_tc'), 'log_date', (now() at time zone 'Asia/Dubai')::date,
  'hours_working', 8, 'activity_id', t.id('act_shut'), 'crew', jsonb_build_array(jsonb_build_object('trade_id', t.id('trade_carp'), 'workers', 1, 'hours', 8)))) $q$, 'PLANT_TRADE_ONLY');
select t.fails('standing hours need a reason', $q$ select public.save_plant_log(t.id('wf'), jsonb_build_object('machine_id', t.id('m_tc'), 'log_date', (now() at time zone 'Asia/Dubai')::date,
  'hours_working', 6, 'activity_id', t.id('act_shut'), 'hours_idle', 2)) $q$, 'IDLE_REASON_NEEDED');
select t.fails('a machine off hire cannot be logged', $q$ select public.save_plant_log(t.id('wf'), jsonb_build_object('machine_id', t.id('m_tc'), 'log_date', (now() at time zone 'Asia/Dubai')::date - 20,
  'hours_working', 6, 'activity_id', t.id('act_shut'))) $q$, 'NOT_ON_HIRE');
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; r jsonb; b jsonb; begin
  r := public.save_plant_log(t.id('wf'), jsonb_build_object('machine_id', t.id('m_tc'), 'log_date', d, 'hours_working', 6, 'activity_id', t.id('act_shut'),
    'hours_idle', 2, 'idle_reason_id', t.id('idle_mat'), 'crew', jsonb_build_array(jsonb_build_object('trade_id', t.id('trade_op'), 'workers', 1, 'hours', 8),
                                                                               jsonb_build_object('trade_id', t.id('trade_rig'), 'workers', 2, 'hours', 8))));
  insert into t.ids values ('log1', (r ->> 'id')::uuid);
  perform t.ok('the plant supervisor logs a machine; it waits for the plant manager', r ->> 'status' = 'sent');
  b := public.plant_board(t.id('wf'), d);
  perform t.ok('the plant screen lists each machine on hire with its log', jsonb_array_length(b -> 'machines') = 2
    and exists (select 1 from jsonb_array_elements(b -> 'machines') m where m ->> 'code' = 'TC-01' and jsonb_array_length(m -> 'logs') = 1));
  perform t.ok('a machine with no log today is flagged', (b -> 'missing') @> jsonb_build_array(jsonb_build_object('code', 'MC-02'))
    or extract(isodow from d) = 5);
  perform t.ok('the supervisor sees no costs', not (b -> 'can' ->> 'costs')::boolean and not (b -> 'can' ->> 'check')::boolean);
end $$;
select t.fails('the supervisor cannot check his own log', $q$ select public.check_plant_log(t.id('log1'), 'approve', '') $q$, 'NOT_ALLOWED');
select t.logout();
select t.login(t.id('mgr'));
select t.fails('a construction manager does not check plant logs while the plant manager is on site', $q$ select public.check_plant_log(t.id('log1'), 'approve', '') $q$, 'NOT_ALLOWED');
select t.logout();
-- efficiency stays the same whatever the plant team logs
select t.login(t.id('plm'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; s jsonb; begin
  perform public.check_plant_log(t.id('log1'), 'approve', '');
  perform t.ok('the plant manager checks the log', (select status from public.plant_logs where id = t.id('log1')) = 'approved' and (select checked_name from public.plant_logs where id = t.id('log1')) = 'Plant Manager K');
  s := public.plant_summary(t.id('wf'), jsonb_build_object('from', d, 'to', d));
  perform t.ok('plant figures: 6 hours working, 2 standing, a crew of 3', (s -> 'totals' ->> 'work_h')::numeric = 6 and (s -> 'totals' ->> 'idle_h')::numeric = 2
    and (s -> 'totals' ->> 'crew_workers')::int = 3 and (s -> 'totals' ->> 'crew_mh')::numeric = 24);
  perform t.ok('plant cost: machine 6 × 200 + standing 2 × 150 + crew 400 = 1,900 AED', (s -> 'totals' ->> 'cost')::numeric = 1900);
  perform t.ok('idle loss: standing machine 300 + the crew''s standing share 100 = 400 AED', (s -> 'totals' ->> 'idle_loss')::numeric = 400);
  perform t.ok('standing time is listed by cause', exists (select 1 from jsonb_array_elements(s -> 'by_cause') x where x ->> 'cause' = 'material' and (x ->> 'idle_h')::numeric = 2));
  perform t.ok('the site total adds construction and plant workers', (s -> 'site_total' ->> 'workers')::numeric = (s -> 'site_total' ->> 'construction_workers')::numeric + 3);
  perform t.ok('the site total cost is labour plus plant', (s -> 'site_total' ->> 'total_cost')::numeric = (s -> 'site_total' ->> 'labour_cost')::numeric + 1900);
end $$;
select t.fails('the plant manager''s daily report must be signed', $q$ select public.send_plant_report(t.id('wf'), jsonb_build_object('report_date', (now() at time zone 'Asia/Dubai')::date, 'log_ids', jsonb_build_array(t.id('log1')))) $q$, 'SIGNATURE_NEEDED');
do $$ declare r jsonb; begin
  r := public.send_plant_report(t.id('wf'), jsonb_build_object('report_date', (now() at time zone 'Asia/Dubai')::date, 'signature', t.sig(), 'log_ids', jsonb_build_array(t.id('log1'))));
  insert into t.ids values ('pr1', (r ->> 'id')::uuid);
  perform t.ok('the plant manager sends his daily report with its own number', r ->> 'code' like '%-PR-0001');
end $$;
select t.fails('a log goes up in one plant report only', $q$ select public.send_plant_report(t.id('wf'), jsonb_build_object('report_date', (now() at time zone 'Asia/Dubai')::date, 'signature', t.sig(), 'log_ids', jsonb_build_array(t.id('log1')))) $q$, 'ALREADY_SENT');
select t.fails('a log in a sent report cannot be changed', $q$ select public.save_plant_log(t.id('wf'), jsonb_build_object('id', t.id('log1'), 'machine_id', t.id('m_tc'), 'log_date', (now() at time zone 'Asia/Dubai')::date,
  'hours_working', 8, 'activity_id', t.id('act_shut'))) $q$, 'ALREADY_SENT');
select t.logout();
-- the plant manager's daily report goes straight to the project manager
select t.login(t.id('pm'));
do $$ declare g jsonb; d date := (now() at time zone 'Asia/Dubai')::date; begin
  perform t.ok('it is waiting on the project manager', exists (select 1 from jsonb_array_elements(public.list_plant_reports(t.id('wf'), d, d)) x where (x ->> 'id')::uuid = t.id('pr1') and (x ->> 'waiting_on_me')::boolean));
  g := public.get_plant_report(t.id('pr1'));
  perform t.ok('the project manager sees the same plant figures as the plant manager', (g -> 'figures' -> 'totals' ->> 'cost')::numeric = 1900
    and (g -> 'figures' -> 'totals' ->> 'work_h')::numeric = 6 and jsonb_array_length(g -> 'logs') = 1);
  perform public.review_plant_report(t.id('pr1'), 'accept', '');
  perform t.ok('the project manager accepts it', (select status from public.plant_reports where id = t.id('pr1')) = 'accepted');
end $$;
select t.logout();
select t.login(t.id('mgr'));
select t.fails('a construction manager cannot accept a plant report sent to the project manager', $q$ select public.review_plant_report(t.id('pr1'), 'accept', '') $q$, 'NOT_ALLOWED');
select t.logout();

-- 4.0: cost per unit is labour only; plant is a site total of machine hours x rate
select t.login(t.id('exe'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; c jsonb; a jsonb; begin
  c := public.cost_summary(t.id('wf'), jsonb_build_object('from', d, 'to', d));
  select x into a from jsonb_array_elements(c -> 'by_activity') x where x ->> 'label' = (select labels ->> 'en' from public.activities where id = t.id('act_shut'));
  perform t.ok('4.0: an activity carries labour cost only, no plant share', not (a ? 'plant_cost') and (a ->> 'per_unit')::numeric = round((a ->> 'cost')::numeric / (a ->> 'quantity')::numeric, 2));
  perform t.ok('the plant idle loss is shown apart', (c -> 'plant' ->> 'idle_loss')::numeric = 400 and (c -> 'plant' ->> 'cost')::numeric = 1900);
  perform t.ok('site total = labour + plant', (c ->> 'site_total')::numeric = (c ->> 'total')::numeric + 1900);
end $$;
select t.logout();
-- the same totals for every role that can see them (cross-role check)
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; v numeric; ok boolean := true; who text; begin
  foreach who in array array['plm', 'pm', 'exe', 'qs', 'mgr'] loop
    perform t.login(t.id(who));
    v := (public.plant_summary(t.id('wf'), jsonb_build_object('from', d, 'to', d)) -> 'totals' ->> 'cost')::numeric;
    if v is distinct from 1900 then ok := false; raise notice 'plant cost for %: %', who, v; end if;
    perform t.logout();
  end loop;
  perform t.ok('plant cost is the same for the plant manager, PM, executive, QS and construction manager', ok);
end $$;
select t.login(t.id('eng'));
do $$ declare s jsonb; d date := (now() at time zone 'Asia/Dubai')::date; begin
  s := public.plant_summary(t.id('wf'), jsonb_build_object('from', d, 'to', d));
  perform t.ok('an engineer sees plant hours for his towers but no costs', (s -> 'totals' ->> 'work_h')::numeric = 6 and s -> 'totals' -> 'cost' = 'null'::jsonb);
end $$;
select t.logout();

-- a construction manager covers when the plant manager is away; a stopped day counts machines as standing
update public.site_members set away = true where site_id = t.id('wf') and user_id = t.id('plm');
select t.login(t.id('pls'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; r jsonb; begin
  r := public.save_plant_log(t.id('wf'), jsonb_build_object('machine_id', t.id('m_tc'), 'log_date', d, 'shift', 'night', 'hours_working', 4, 'activity_id', t.id('act_shut')));
  insert into t.ids values ('log2', (r ->> 'id')::uuid);
end $$;
select t.logout();
select t.login(t.id('mgr'));
do $$ begin perform public.check_plant_log(t.id('log2'), 'return', 'Night shift was cancelled');
  perform t.ok('with the plant manager away, the construction manager checks plant logs', (select status from public.plant_logs where id = t.id('log2')) = 'returned'); end $$;
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; s jsonb; begin
  perform public.save_stop(t.id('wf'), jsonb_build_object('from', d, 'reason', 'weather', 'location_ids', jsonb_build_array(t.id('loc_tb'))));
  s := public.plant_summary(t.id('wf'), jsonb_build_object('from', d, 'to', d));
  perform t.ok('a stop for one tower does not stop the plant (machines are counted for the whole site)',
    not exists (select 1 from jsonb_array_elements(s -> 'by_cause') x where x ->> 'cause' like 'stop:%'));
  perform t.ok('a returned log is not counted', (s -> 'totals' ->> 'work_h')::numeric = 6);
end $$;
select t.logout();
insert into public.site_stops (site_id, from_date, to_date, reason) values (t.id('wf'), (now() at time zone 'Asia/Dubai')::date, (now() at time zone 'Asia/Dubai')::date, 'weather');
select t.login(t.id('plm'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; s jsonb; begin
  s := public.plant_summary(t.id('wf'), jsonb_build_object('from', d, 'to', d));
  perform t.ok('on a whole-site stopped day a machine on hire counts as standing, with the stop as the cause',
    exists (select 1 from jsonb_array_elements(s -> 'by_cause') x where x ->> 'cause' = 'stop:weather' and (x ->> 'idle_h')::numeric > 0));
  perform t.ok('and is not flagged as a missing log', not (s -> 'missing') @> jsonb_build_array(jsonb_build_object('code', 'MC-02')));
end $$;
select t.logout();
update public.site_members set away = false where site_id = t.id('wf') and user_id = t.id('plm');

-- ---------------------------------------------------------------- build 3.8: cost by how each group is paid
-- a subcontractor is costed by quantity x unit rate, never by the hour; its hours still count
insert into public.agencies (site_id, name, kind) values (t.id('wf'), 'Tile Sub LLC', 'sub');
insert into t.ids select 'ag_sub', id from public.agencies where name = 'Tile Sub LLC';
insert into t.ids select 'sub_r', r.id from public.reports r where r.site_id = t.id('wf') and r.status <> 'returned'
  and exists (select 1 from public.report_work w where w.report_id = r.id) order by r.report_date desc, r.created_at desc limit 1;
create temp table b38 as select (select cost from private.report_costs(array[t.id('sub_r')])) hourly, (select report_date from public.reports where id = t.id('sub_r')) d;
grant select on b38 to authenticated;
-- an hourly rate set for the subcontractor's trades must be ignored
insert into public.labour_rates (site_id, trade_id, agency_id, rate, valid_from) select t.id('wf'), id, t.id('ag_sub'), 99, '2000-01-01' from public.trades where id = t.id('trade_carp');
update public.reports set agency_id = t.id('ag_sub') where id = t.id('sub_r');
insert into public.report_idle (report_id, reason_id, workers, hours, note) values (t.id('sub_r'), t.id('idle_mat'), 2, 2, 'no tiles');
do $$ declare c record; begin
  select * into c from private.report_costs(array[t.id('sub_r')]);
  perform t.ok('a subcontractor with no unit rate has no hourly cost, and its work lines are flagged', c.cost is null and c.missing > 0 and c.manhours > 0);
end $$;
insert into public.sub_rates (site_id, agency_id, activity_id, rate)
  select distinct t.id('wf'), t.id('ag_sub'), w.activity_id, 12.5 from public.report_work w where w.report_id = t.id('sub_r');
do $$ declare c record; q numeric; begin
  select * into c from private.report_costs(array[t.id('sub_r')]);
  select sum(quantity) into q from public.report_work where report_id = t.id('sub_r');
  perform t.ok('a subcontractor costs quantity × unit rate (12.50 a unit)', c.cost = round(q * 12.5, 2) and c.missing = 0);
end $$;
select t.login(t.id('mgr'));
do $$ declare d date := (select d from b38); c jsonb; k jsonb; q numeric; begin
  select sum(quantity) into q from public.report_work where report_id = t.id('sub_r');
  c := public.cost_summary(t.id('wf'), jsonb_build_object('from', d, 'to', d));
  select x into k from jsonb_array_elements(c -> 'by_contractor') x where x ->> 'name' = 'Tile Sub LLC';
  perform t.ok('the dashboard shows the subcontractor at quantity × unit rate', (k ->> 'cost')::numeric = round(q * 12.5, 2) and (k ->> 'manhours')::numeric > 0);
  perform t.ok('the subcontractor cost is shown apart and kept out of the cost per man-hour', (c ->> 'sub_cost')::numeric = round(q * 12.5, 2));
  perform t.ok('activities carry the subcontractor cost, so the table still adds up', abs((c ->> 'total')::numeric - (c ->> 'unbooked')::numeric
    - (select sum((x ->> 'cost')::numeric) from jsonb_array_elements(c -> 'by_activity') x)) < 0.05);
end $$;
select t.logout();
select t.login(t.id('qs'));
do $$ declare d date := (select d from b38); m jsonb; k jsonb; l jsonb; begin
  m := public.qs_manhours(t.id('wf'), d, d);
  select x into k from jsonb_array_elements(m -> 'contractors') x where x ->> 'contractor' = 'Tile Sub LLC';
  perform t.ok('QS man-hours: the subcontractor''s hours count, its cost is by unit rates',
    (k ->> 'total')::numeric > 0 and (k ->> 'unit_rates')::boolean and (k ->> 'cost')::numeric > 0 and not (k ->> 'missing_rates')::boolean
    and not exists (select 1 from jsonb_array_elements(k -> 'trades') tr where tr ->> 'cost' is not null));
  m := public.qs_delays(t.id('wf'), d, d);
  select x into l from jsonb_array_elements(m -> 'lines') x where x ->> 'contractor' = 'Tile Sub LLC' and x ->> 'note' = 'no tiles';
  perform t.ok('subcontractor delays show hours lost and no AED', (l ->> 'manhours')::numeric = 4 and l -> 'cost' = 'null'::jsonb);
  perform t.ok('and the work those hours should have produced', (l ->> 'lost')::numeric > 0 and l ->> 'lost_unit' is not null
    and jsonb_array_length(m -> 'lost_by_activity') > 0);
end $$;
select t.fails('a unit rate is only for a subcontractor', $q$ select public.save_sub_rate(t.id('wf'), jsonb_build_object('agency_id', t.id('ag_sup'), 'activity_id', t.id('act_shut'), 'rate', 10)) $q$, 'NOT_FOUND');
do $$ begin
  perform public.save_sub_rate(t.id('wf'), jsonb_build_object('agency_id', t.id('ag_sub'), 'activity_id', t.id('act_shut'), 'rate', 14, 'from', (now() at time zone 'Asia/Dubai')::date + 30));
  perform t.ok('unit rates are set with a start date and listed', exists (select 1 from jsonb_array_elements(public.sub_rates(t.id('wf'))) x where (x ->> 'rate')::numeric = 14));
end $$;
select t.logout();
select t.login(t.id('f1'));
select t.fails('a foreman cannot see unit rates', $q$ select public.sub_rates(t.id('wf')) $q$, 'NOT_ALLOWED');
select t.fails('nobody writes unit rates directly', $q$ insert into public.sub_rates (site_id, agency_id, activity_id, rate) values (t.id('wf'), t.id('ag_sub'), t.id('act_shut'), 1) $q$, 'permission denied');
select t.logout();

-- plant: overtime rate past the site's normal hours; a hired machine with its own operator
select t.login(t.id('plm'));
do $$ begin
  perform public.save_plant_rate(t.id('wf'), jsonb_build_object('equipment_id', t.id('eq_mc'), 'rate', 120, 'ot_rate', 180, 'from', '2000-01-01'));
  perform t.ok('a machine rate can have an overtime rate', exists (select 1 from jsonb_array_elements(public.plant_rates(t.id('wf'))) x where (x ->> 'ot_rate')::numeric = 180));
end $$;
select t.logout();
select t.login(t.id('pls'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date - 2; r jsonb; begin
  r := public.save_plant_log(t.id('wf'), jsonb_build_object('machine_id', t.id('m_mc'), 'log_date', d, 'hours_working', 12, 'activity_id', t.id('act_shut')));
  insert into t.ids values ('log_ot', (r ->> 'id')::uuid);
end $$;
select t.logout();
select t.login(t.id('plm'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date; s jsonb; v numeric; begin
  s := public.plant_summary(t.id('wf'), jsonb_build_object('from', d - 2, 'to', d - 2));
  perform t.ok('plant overtime: 10 normal hours × 120 + 2 overtime hours × 180 = 1,560', (s -> 'totals' ->> 'cost')::numeric = 1560);
  v := (public.plant_summary(t.id('wf'), jsonb_build_object('from', d, 'to', d)) -> 'totals' ->> 'cost')::numeric;
  perform public.save_machine(t.id('wf'), jsonb_build_object('id', t.id('m_tc'), 'equipment_id', t.id('eq_tc'), 'code', 'TC-01', 'agency_id', t.id('ag_plant'),
    'location_id', t.id('loc_ta'), 'with_operator', true));
  s := public.plant_summary(t.id('wf'), jsonb_build_object('from', d, 'to', d));
  perform t.ok('a hired machine with its own operator: crew hours still logged, its crew''s 400 AED drops off',
    (s -> 'totals' ->> 'crew_mh')::numeric = 24 and (s -> 'totals' ->> 'cost')::numeric = v - 400);
  perform t.ok('the plant screen shows the machine comes with its operator',
    exists (select 1 from jsonb_array_elements(public.plant_board(t.id('wf'), d) -> 'all_machines') m where m ->> 'code' = 'TC-01' and (m ->> 'with_operator')::boolean));
end $$;
do $$ begin
  perform public.save_machine(t.id('wf'), jsonb_build_object('id', t.id('m_mc'), 'equipment_id', t.id('eq_mc'), 'code', 'MC-02', 'location_id', t.id('loc_tb'), 'with_operator', true));
  perform t.ok('our own machine never counts as coming with a supplier''s operator', not (select with_operator from public.machines where id = t.id('m_mc')));
end $$;
select t.logout();
-- the same subcontractor and site totals for every role that sees costs (cross-role check)
do $$ declare d date := (select d from b38); c jsonb; ref jsonb; ok boolean := true; who text; begin
  foreach who in array array['mgr', 'pm', 'exe', 'qs'] loop
    perform t.login(t.id(who));
    c := public.cost_summary(t.id('wf'), jsonb_build_object('from', d, 'to', d));
    c := jsonb_build_object('sub', c -> 'sub_cost', 'total', c -> 'total', 'site', c -> 'site_total');
    if ref is null then ref := c; elsif c is distinct from ref then ok := false; raise notice '% sees %, not %', who, c, ref; end if;
    perform t.logout();
  end loop;
  perform t.ok('subcontractor cost, labour cost and site total match for the construction manager, PM, executive and QS', ok and (ref ->> 'sub')::numeric > 0);
end $$;

-- ---------------------------------------------------------------- build 3.9: one agreed norm per activity
select t.login(t.id('admin'));
do $$ declare old numeric; begin
  perform public.propose_norm(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'rate', 1.4, 'reason', 'PM review', 'from', current_date - 1));
  perform t.ok('an executive sets a norm straight away', (public.site_data(t.id('wf')) -> 'activities' -> 0) is not null
    and exists (select 1 from jsonb_array_elements(public.site_data(t.id('wf')) -> 'activities') a where (a ->> 'id')::uuid = t.id('act_shut') and (a ->> 'rate')::numeric = 1.4));
  perform t.ok('and every site uses it', exists (select 1 from jsonb_array_elements(public.site_data(t.id('wf2')) -> 'activities') a where (a ->> 'id')::uuid = t.id('act_shut') and (a ->> 'rate')::numeric = 1.4));
end $$;
select t.logout();
select t.login(t.id('mgr'));
do $$ declare p uuid; begin
  p := public.propose_norm(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'rate', 1.1, 'reason', 'Crews cannot reach 1.4 on the podium'));
  insert into t.ids values ('np2', p);
  perform t.ok('the construction manager questions it; it goes for review', (select kind from public.norm_proposals where id = p) = 'review');
  perform t.ok('the old norm stays in force while it is reviewed', exists (select 1 from jsonb_array_elements(public.site_data(t.id('wf')) -> 'activities') a where (a ->> 'id')::uuid = t.id('act_shut') and (a ->> 'rate')::numeric = 1.4));
  perform t.ok('the norms screen lists it for the construction manager', exists (select 1 from jsonb_array_elements(public.norm_proposals(t.id('wf')) -> 'items') x where (x ->> 'id')::uuid = p and x ->> 'status' = 'open'));
end $$;
select t.fails('while a review is open, a new proposal waits', $q$ select public.propose_norm(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'rate', 1.1, 'reason', 'again')) $q$, 'NORM_OPEN');
select t.logout();
select t.login(t.id('f1'));
select t.fails('a foreman cannot propose norms', $q$ select public.propose_norm(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'rate', 1, 'reason', 'xxx')) $q$, 'NOT_ALLOWED_NORMS');
select t.fails('nobody writes proposals directly', $q$ insert into public.norm_proposals (site_id, activity_id, kind, rate, by_name) values (t.id('wf'), t.id('act_shut'), 'new', 1, 'x') $q$, 'permission denied');
select t.logout();
select t.login(t.id('mgr'));
do $$ begin perform public.respond_norm(t.id('np2'), '{"action":"withdraw","note":"Checked again, 1.4 is fine"}');
  perform t.ok('the one who raised it can withdraw it', (select status from public.norm_proposals where id = t.id('np2')) = 'withdrawn'); end $$;
select t.fails('a proposal needs a reason', $q$ select public.propose_norm(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'rate', 1.1)) $q$, 'REASON_NEEDED');
select t.logout();

-- ---------------------------------------------------------------- build 3.9: plant without locations, hours split by activity
insert into t.ids select 'act2', id from public.activities where site_id is null and id <> t.id('act_shut') order by sort_order limit 1;
select t.login(t.id('pls'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date - 3; r jsonb; b jsonb; m jsonb; begin
  r := public.save_plant_log(t.id('wf'), jsonb_build_object('machine_id', t.id('m_mc'), 'log_date', d, 'place', 'Tower B east side, then podium',
    'work', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_shut'), 'hours', 3), jsonb_build_object('activity_id', t.id('act2'), 'hours', 2))));
  insert into t.ids values ('log_split', (r ->> 'id')::uuid);
  perform t.ok('a log needs no location; where it worked is a note', (select location_id is null and place like 'Tower B%' from public.plant_logs where id = t.id('log_split')));
  perform t.ok('working hours split over two activities add up', (select hours_working from public.plant_logs where id = t.id('log_split')) = 5);
  b := public.plant_board(t.id('wf'), d);
  select x into m from jsonb_array_elements(b -> 'machines') x where x ->> 'code' = 'MC-02';
  perform t.ok('the plant screen shows the place note and both activity lines', jsonb_array_length(m -> 'logs' -> 0 -> 'work') = 2 and m -> 'logs' -> 0 ->> 'place' like 'Tower B%');
end $$;
select t.fails('each activity line needs hours', $q$ select public.save_plant_log(t.id('wf'), jsonb_build_object('machine_id', t.id('m_mc'), 'log_date', (now() at time zone 'Asia/Dubai')::date - 4,
  'work', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_shut'), 'hours', 0)))) $q$, 'BAD_HOURS');
select t.logout();
select t.login(t.id('exe'));
do $$ declare d date := (now() at time zone 'Asia/Dubai')::date - 3; c jsonb; a1 numeric; a2 numeric; begin
  c := public.cost_summary(t.id('wf'), jsonb_build_object('from', d, 'to', d));
  select (x ->> 'plant_cost')::numeric into a1 from jsonb_array_elements(c -> 'by_activity') x where x ->> 'label' = (select labels ->> 'en' from public.activities where id = t.id('act_shut'));
  select (x ->> 'plant_cost')::numeric into a2 from jsonb_array_elements(c -> 'by_activity') x where x ->> 'label' = (select labels ->> 'en' from public.activities where id = t.id('act2'));
  perform t.ok('4.0: a 3.9 log split over two activities still totals its 5 h x 120 in plant cost, none of it on activities', a1 is null and a2 is null);
  perform t.ok('plant cost stays out of the crews'' labour cost', (c -> 'plant' ->> 'cost')::numeric = 600 and (c ->> 'site_total')::numeric = (c ->> 'total')::numeric + 600);
  c := public.cost_summary(t.id('wf'), jsonb_build_object('from', d, 'to', d, 'locations', jsonb_build_array(t.id('loc_ta'))));
  perform t.ok('filtered by a tower, plant (counted for the whole site) is left out and the screen says so', (c -> 'plant' ->> 'cost')::numeric = 0 and (c ->> 'plant_site_only')::boolean);
end $$;
select t.logout();
select t.login(t.id('admin'));
do $$ declare v uuid; begin
  v := public.admin_create_site('wf3', 'Plant Start Test', null, '{}');
  perform t.ok('a new site starts with the plant team logging machines', (select plant_team from public.sites where id = v));
end $$;
select t.logout();
-- operators and riggers a foreman lists on his crew report are plant cost, not the crew's labour cost
insert into t.ids select 'fp_r', r.id from public.reports r left join public.agencies g on g.id = r.agency_id
  where r.site_id = t.id('wf') and r.status <> 'returned' and g.kind is distinct from 'sub' and exists (select 1 from public.report_work w where w.report_id = r.id)
  order by r.report_date desc limit 1;
create temp table b39 as select (select cost from private.report_costs(array[t.id('fp_r')])) before_cost, (select report_date from public.reports where id = t.id('fp_r')) d;
grant select on b39 to authenticated;
insert into public.labour_rates (site_id, trade_id, agency_id, rate, valid_from) values (t.id('wf'), t.id('trade_rig'), null, 20, '2000-01-01') on conflict do nothing;
insert into public.report_labour (report_id, trade_id, workers) values (t.id('fp_r'), t.id('trade_rig'), 2);
do $$ begin
  perform t.ok('a rigger on a crew report does not change the crew''s labour cost', (select cost from private.report_costs(array[t.id('fp_r')])) is not distinct from (select before_cost from b39));
  perform t.ok('his cost is counted as plant crew on reports', (select cost from private.report_plant_crew(array[t.id('fp_r')])) > 0);
end $$;
select t.login(t.id('exe'));
do $$ declare d date := (select d from b39); c jsonb; begin
  c := public.cost_summary(t.id('wf'), jsonb_build_object('from', d, 'to', d));
  perform t.ok('the dashboard shows it as plant cost and in the site total', (c -> 'plant' ->> 'crew_on_reports')::numeric > 0
    and abs((c ->> 'site_total')::numeric - (c ->> 'total')::numeric - (c -> 'plant' ->> 'cost')::numeric) < 0.05);
end $$;
select t.logout();

-- ================================================================ build 4.0: correct and clear figures
select t.ok('4.0: a new site: only the QS sets rates and edits the QS screen; QS, PM and executives see cost',
  (select bool_and(private.default_allowed(r, 'see_costs') = (r in ('project_manager', 'executive', 'quantity_surveyor')))
     from unnest(array['chargehand','super_foreman','engineer','manager','project_manager','executive','quantity_surveyor','plant_manager','plant_supervisor']) r)
  and private.default_allowed('quantity_surveyor', 'set_rates') and not private.default_allowed('project_manager', 'set_rates')
  and private.default_allowed('quantity_surveyor', 'qs_edit') and not private.default_allowed('project_manager', 'qs_edit')
  and private.default_allowed('project_manager', 'qs_approve') and private.default_allowed('quantity_surveyor', 'set_norms')
  and not private.default_allowed('project_manager', 'set_norms') and private.default_allowed('project_manager', 'approve_norms'));
-- a returned report counts nowhere, and is listed apart
select t.login(t.id('f1'));
do $$ declare r jsonb; begin
  r := public.save_report(t.report3(gen_random_uuid(), jsonb_build_object('equipment', '[]'::jsonb, 'floor', 'L40')));
  insert into t.ids values ('r40', (r ->> 'id')::uuid);
  r := public.save_report(t.report3(gen_random_uuid(), jsonb_build_object('equipment', '[]'::jsonb, 'floor', 'L40')));
  insert into t.ids values ('r41', (r ->> 'id')::uuid);
end $$;
select t.logout();
select t.login(t.id('eng'));
do $$ declare d jsonb; n1 int; n2 int; begin
  perform t.ok('4.0: the checker sees the same work claimed twice (same place, day, floor and activity)',
    jsonb_array_length(public.get_report(t.id('r40')) -> 'same_work') = 1 and public.get_report(t.id('r40')) -> 'same_work' -> 0 ->> 'id' = t.id('r41')::text);
  n1 := (public.dashboard(t.id('wf'), 'loc', jsonb_build_object('from', current_date, 'to', current_date)) -> 'kpi' ->> 'reports')::int;
  perform public.review_report(t.id('r41'), 'return', '', 'Same shuttering as WF-TA report r40: whose is it?');
  d := public.dashboard(t.id('wf'), 'loc', jsonb_build_object('from', current_date, 'to', current_date));
  n2 := (d -> 'kpi' ->> 'reports')::int;
  perform t.ok('4.0: a returned report leaves the dashboard totals and is listed apart', n2 = n1 - 1
    and exists (select 1 from jsonb_array_elements(d -> 'returned') x where x ->> 'id' = t.id('r41')::text));
  perform t.ok('4.0: once returned, the other report no longer shows a double claim', jsonb_array_length(public.get_report(t.id('r40')) -> 'same_work') = 0);
end $$;
select t.logout();
select t.login(t.id('mgr'));
do $$ declare s jsonb; begin
  s := public.daily_summary(t.id('wf'), current_date);
  perform t.ok('4.0: the daily summary leaves returned reports out and lists them apart',
    not exists (select 1 from jsonb_array_elements(s -> 'reports') x where x ->> 'id' = t.id('r41')::text)
    and exists (select 1 from jsonb_array_elements(s -> 'returned') x where x ->> 'id' = t.id('r41')::text));
  perform t.ok('4.0: the summary has a table per contractor with trades, man-hours and work', jsonb_array_length(s -> 'by_contractor') >= 1
    and (s -> 'by_contractor' -> 0 ->> 'manhours')::numeric > 0 and jsonb_array_length(s -> 'by_contractor' -> 0 -> 'trades') >= 1
    and (select sum((x ->> 'workers')::numeric) from jsonb_array_elements(s -> 'by_contractor') x) = (s -> 'totals' ->> 'workers')::numeric);
  perform t.ok('4.0: the summary says who made it and from how many reports', s -> 'made' ->> 'by' is not null and (s -> 'made' ->> 'reports')::int = (s -> 'totals' ->> 'reports')::int);
  perform t.ok('4.0: missing people is a list', jsonb_typeof(s -> 'missing_people') = 'array');
end $$;
select t.logout();
-- with a trade filter, man-hours follow the trade
select t.login(t.id('mgr'));
do $$ declare d jsonb; begin
  d := public.dashboard(t.id('wf'), 'loc', jsonb_build_object('from', current_date, 'to', current_date, 'trade_id', t.id('trade_help')));
  perform t.ok('4.0: with a trade filter, man-hours are that trade''s', (d -> 'kpi' ->> 'manhours')::numeric < (public.dashboard(t.id('wf'), 'loc',
    jsonb_build_object('from', current_date, 'to', current_date)) -> 'kpi' ->> 'manhours')::numeric);
end $$;
select t.logout();
-- QS statements: the QS signs, the PM approves; the PM cannot sign, the QS cannot approve
update public.role_permissions set allowed = private.default_allowed(role, perm) where site_id = t.id('wf') and perm in ('qs_edit', 'qs_approve');
select t.login(t.id('pm'));
select t.fails('4.0: the PM cannot sign a QS statement', $q$ select public.qs_sign(t.id('wf'), jsonb_build_object('kind', 'manhours', 'from', current_date - 3, 'to', current_date, 'signature', t.sig())) $q$, 'NOT_ALLOWED');
select t.fails('4.0: nor edit BOQ codes', $q$ select public.qs_save_boq(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'code', 'X1')) $q$, 'NOT_ALLOWED');
select t.logout();
select t.login(t.id('qs'));
do $$ begin insert into t.ids values ('qs40', (public.qs_sign(t.id('wf'), jsonb_build_object('kind', 'manhours', 'from', current_date - 3, 'to', current_date, 'signature', t.sig())) ->> 'id')::uuid); end $$;
select t.fails('4.0: the QS cannot approve a statement', $q$ select public.qs_review(t.id('qs40'), 'approve', t.sig(), '') $q$, 'NOT_ALLOWED');
select t.logout();
select t.login(t.id('pm'));
select t.fails('4.0: returning a statement needs a comment', $q$ select public.qs_review(t.id('qs40'), 'return', t.sig(), '') $q$, 'COMMENT_NEEDED');
do $$ begin perform public.qs_review(t.id('qs40'), 'approve', t.sig(), 'Checked');
  perform t.ok('4.0: the PM approves the QS statement (signed)', (select status from public.qs_signoffs where id = t.id('qs40')) = 'approved'
    and (select review_name from public.qs_signoffs where id = t.id('qs40')) = 'Project Manager P'); end $$;
select t.logout();
-- a signed combined report keeps the totals it was signed with
select t.ok('4.0: a signed area report keeps its totals', (select count(*) from public.rollups where signed_totals is null) = 0 or not exists (select 1 from public.rollups));
-- whose risk a delay was
select t.login(t.id('qs'));
do $$ declare q jsonb; begin
  q := public.qs_delays(t.id('wf'), current_date - 30, current_date);
  perform t.ok('4.0: delays are totalled by who carries them', jsonb_array_length(q -> 'by_party') >= 1
    and exists (select 1 from jsonb_array_elements(q -> 'by_party') x where x ->> 'party' = 'us'));
end $$;
select t.logout();
-- a machine's day and night logs come to 24 hours at most
select t.login(t.id('pls'));
select t.fails('4.0: day and night logs of one machine cannot pass 24 hours', $q$ select public.save_plant_log(t.id('wf'), jsonb_build_object('machine_id', t.id('m_mc'),
  'log_date', (now() at time zone 'Asia/Dubai')::date - 3, 'shift', 'night', 'work', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_shut'), 'hours', 20)))) $q$, 'DAY_OVER_24');
select t.logout();
-- 4.0: part of the crew stayed longer (10 carpenters 8 + 2 h, 4 of them stayed 4 more hours: 6 x 10 + 4 x 14 = 116 paid man-hours)
create or replace function t.late(p_client uuid, p_extra jsonb default '{}') returns jsonb language sql as $$
  select t.report3(p_client, jsonb_build_object('idle', '[]'::jsonb, 'equipment', '[]'::jsonb, 'late_workers', 4, 'late_hours', 4,
    'labour', jsonb_build_array(jsonb_build_object('trade_id', t.id('trade_carp'), 'workers', 10)),
    'work', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 40, 'workers', 10, 'hours', 9),
                              jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 2, 'workers', 10, 'hours', 1),
                              jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 8, 'workers', 4, 'hours', 4))) || p_extra)
$$;
grant execute on all functions in schema t to authenticated, anon;
insert into t.ids values ('c_late', gen_random_uuid());
select t.login(t.id('f1'));
select t.gap('4.0: the evening hours of those who stayed must be booked too: sent, and listed for the engineer', $q$ select public.save_report(t.late(gen_random_uuid(),
  jsonb_build_object('work', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 40, 'workers', 10))))) $q$, 'hours_short');
select t.gap('4.0: more stayed longer than were in the crew: sent, and listed for the engineer', $q$ select public.save_report(t.late(gen_random_uuid(), jsonb_build_object('late_workers', 11))) $q$, 'late');
select t.gap('4.0: a line cannot pass the longest day (10 + 4 h): sent, and listed for the engineer', $q$ select public.save_report(t.late(gen_random_uuid(),
  jsonb_build_object('work', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 40, 'workers', 4, 'hours', 15))))) $q$, 'hours');
do $$ declare v uuid; begin
  v := (public.save_report(t.late(t.id('c_late'))) ->> 'id')::uuid; insert into t.ids values ('r_late', v);
  perform t.ok('4.0: paid man-hours are 6 x 10 + 4 x 14 = 116, not 10 x 14', (select paid_mh from public.reports where id = v) = 116);
  perform t.ok('4.0: the report keeps who stayed longer (a 4.1 phone''s one line becomes a 4.2 line)', (select count(*) from public.report_late where report_id = v) = 1 and (select workers from public.report_late where report_id = v) = 4 and (select hours from public.report_late where report_id = v) = 4);
end $$;
select t.logout();
-- 4.0: a machine log needs only its hours (no activity)
select t.login(t.id('pls'));
do $$ declare r jsonb; begin
  r := public.save_plant_log(t.id('wf'), jsonb_build_object('machine_id', t.id('m_mc'), 'log_date', (now() at time zone 'Asia/Dubai')::date - 5, 'hours_working', 16, 'place', 'Served 7 crews'));
  perform t.ok('4.0: a machine log of 16 working hours saves without an activity', (select hours_working from public.plant_logs where id = (r ->> 'id')::uuid) = 16);
end $$;
select t.logout();
-- 4.0: backup for analysts
select t.login(t.id('admin'));
do $$ declare b jsonb; begin
  b := public.admin_backup(t.id('wf'));
  perform t.ok('4.0: the backup has every table of the site', jsonb_array_length(b -> 'tables' -> 'reports') > 0 and b -> 'tables' ? 'plant_logs' and b -> 'tables' ? 'report_work'
    and jsonb_array_length(b -> 'tables' -> 'sites') = 1);
  perform t.ok('4.0: the backup leaves signatures and logos out', not (b -> 'tables' -> 'report_events' -> 0 ? 'signature') and not (b -> 'tables' -> 'sites' -> 0 ? 'logo'));
end $$;
select t.logout();
select t.login(t.id('f1'));
select t.fails('4.0: only a site admin can take a backup', $q$ select public.admin_backup(t.id('wf')) $q$, 'ADMINS_ONLY');
select t.logout();

-- ================================================================ build 4.6
select t.login(t.id('eng'));
do $$ declare r jsonb; c jsonb; d date := (now() at time zone 'Asia/Dubai')::date; begin
  r := public.save_report((t.report(gen_random_uuid(), t.id('loc_ta'), 10, 14) - 'idle_workers') || jsonb_build_object('floor', 'L46', 'attachments', 1,
    'work', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 100, 'workers', 14, 'hours', 9.67)),
    'idle', jsonb_build_array(jsonb_build_object('reason_id', t.id('idle_mat'), 'trade_id', t.id('trade_carp'), 'workers', 10, 'hours', 0.33),
                              jsonb_build_object('reason_id', t.id('idle_mat'), 'trade_id', t.id('trade_help'), 'workers', 4, 'hours', 0.33))));
  insert into t.ids values ('eown', (r ->> 'id')::uuid);
  perform t.ok('4.6: an engineer''s own crew report is sent and approved by him', r ->> 'status' = 'approved'
    and exists (select 1 from public.report_events where report_id = t.id('eown') and action = 'approve' and actor_id = t.id('eng')));
  perform t.ok('4.6: work hours keep their decimals (9.67, worked out on the phone)', (select hours from public.report_work where report_id = t.id('eown')) = 9.67);
  perform t.ok('4.6: idle time can be 20 minutes (0.33 h), one line per trade', (select count(*) from public.report_idle where report_id = t.id('eown') and hours = 0.33) = 2);
  c := public.rollup_candidates(t.id('wf'), 'area', d);
  perform t.ok('4.6: it is offered for his own area report', exists (select 1 from jsonb_array_elements(c -> 'locations') l, jsonb_array_elements(l -> 'reports') x
    where (x ->> 'id')::uuid = t.id('eown') and (x ->> 'own')::boolean));
  perform t.ok('4.6: an engineer''s list of reports up the line has no manager''s reports',
    not exists (select 1 from jsonb_array_elements(public.list_rollups(t.id('wf'), '{}')) x where x ->> 'level' = 'manager'));
end $$;
select t.logout();
select t.login(t.id('mgr'));
do $$ declare c jsonb; d date := (now() at time zone 'Asia/Dubai')::date; begin
  c := public.rollup_candidates(t.id('wf'), 'cover', d);
  perform t.ok('4.6: a crew report no engineer has sent up is offered to the manager, filed under the engineer',
    exists (select 1 from jsonb_array_elements(c -> 'own') x where (x ->> 'id')::uuid = t.id('eown') and not (x ->> 'mine')::boolean and x ? 'engineer'));
end $$;
select t.logout();

-- ================================================================ build 4.7: turning the QS screen off again
select t.login(t.id('admin'));
select t.ok('4.7: saving other settings leaves the QS screen as it was', (public.admin_save_site_settings(t.id('wf'), '{"client":"Al Hamra"}') ->> 'qs_screen')::boolean);
select t.fails('4.7: with the screen on, signed man-hours lock the rates', $q$ select public.admin_save_rate(t.id('wf'), jsonb_build_object('trade_id', t.id('trade_carp'), 'rate', 9, 'from', current_date)) $q$, 'RATE_SIGNED');
select t.logout();
create table t.qs_before as select (select count(*) from public.qs_signoffs) s, (select count(*) from public.activity_boq) b;
insert into public.qs_signoffs (site_id, kind, from_date, to_date, signature, user_id, name) values (t.id('wf'), 'quantities', current_date - 90, current_date - 80, t.sig(), t.id('qs'), 'Quantity Q');
insert into t.ids select 'qs47', id from public.qs_signoffs where from_date = current_date - 90;
select t.login(t.id('pm'));
select t.ok('4.7: with the screen on, the PM sees a statement waiting', (public.my_approvals(t.id('wf')) ->> 'qs')::int >= 1);
select t.logout();
select t.login(t.id('admin'));
do $$ begin perform public.admin_save_site_settings(t.id('wf'), '{"qs_screen":false}'); end $$;
do $$ begin perform public.admin_save_rate(t.id('wf'), jsonb_build_object('trade_id', t.id('trade_carp'), 'rate', 9, 'from', current_date));
  perform t.ok('4.7: with the screen off, signed statements do not lock the rates', exists (select 1 from public.labour_rates where site_id = t.id('wf') and trade_id = t.id('trade_carp') and rate = 9)); end $$;
select t.logout();
select t.login(t.id('pm'));
select t.ok('4.7: with the screen off, no statement waits for the PM', (public.my_approvals(t.id('wf')) ->> 'qs')::int = 0);
select t.fails('4.7: nor can one be approved', $q$ select public.qs_review(t.id('qs47'), 'approve', t.sig(), '') $q$, 'NOT_ALLOWED');
select t.logout();
select t.login(t.id('qs'));
select t.fails('4.7: with the screen off, nothing can be signed', $q$ select public.qs_sign(t.id('wf'), jsonb_build_object('kind', 'delays', 'from', current_date - 3, 'to', current_date, 'signature', t.sig())) $q$, 'NOT_ALLOWED');
select t.logout();
select t.ok('4.7: nothing was deleted', (select count(*) from public.qs_signoffs) = (select s + 1 from t.qs_before) and (select count(*) from public.activity_boq) = (select b from t.qs_before));

-- ================================================================ build 4.9: approved engineers' reports go straight to the project manager
-- a second construction manager with his own engineer and foreman, on the same towers
select t.login(t.id('admin'));
do $$ declare r jsonb; begin
  r := public.admin_create_person(t.id('wf'), 'cm2', 'cm2pass12', 'Manager Two', 'manager', false, array[t.id('loc_ta'), t.id('loc_tb')]); insert into t.ids values ('mgr2', (r ->> 'id')::uuid);
  r := public.admin_create_person(t.id('wf'), 'eng2', 'eng2pass1', 'Engineer Two', 'engineer', false, array[t.id('loc_ta')]); insert into t.ids values ('eng2', (r ->> 'id')::uuid);
  r := public.admin_create_person(t.id('wf'), 'fm2', 'fm2pass12', 'Foreman Two', 'super_foreman', false, array[t.id('loc_ta')]); insert into t.ids values ('fm2', (r ->> 'id')::uuid);
  perform public.team_update(t.id('wf'), t.id('fm2'), jsonb_build_object('reports_to', t.id('eng2')));
  perform public.team_update(t.id('wf'), t.id('eng2'), jsonb_build_object('reports_to', t.id('mgr2')));
  perform public.team_update(t.id('wf'), t.id('mgr2'), jsonb_build_object('reports_to', t.id('pm')));
end $$;
select t.logout();
-- fixed people: everyone present, nobody's own ticks
update public.site_members set away = false where site_id = t.id('wf');
create or replace function t.crew49(p_key text, p_who text, p_floor text, p_day integer) returns void language plpgsql as $f$ declare r jsonb; begin
  perform t.login(t.id(p_who));
  r := public.save_report(t.report(gen_random_uuid(), t.id('loc_ta')) || jsonb_build_object('attachments', 1, 'floor', p_floor, 'report_date', (now() at time zone 'Asia/Dubai')::date - p_day));
  insert into t.ids values (p_key, (r ->> 'id')::uuid); perform t.logout(); end $f$;
create or replace function t.approve49(p_key text, p_who text) returns void language plpgsql as $f$ begin
  perform t.login(t.id(p_who)); perform public.review_report(t.id(p_key), 'verify', '', ''); perform public.review_report(t.id(p_key), 'approve', t.sig(), ''); perform t.logout(); end $f$;
create or replace function t.area49(p_key text, p_who text, p_crew text, p_day integer, p_cover boolean default false) returns void language plpgsql as $f$ declare r jsonb; begin
  perform t.login(t.id(p_who));
  r := public.send_rollup(t.id('wf'), jsonb_build_object('level', 'area', 'cover', p_cover, 'report_date', (now() at time zone 'Asia/Dubai')::date - p_day, 'signature', t.sig(), 'report_ids', jsonb_build_array(t.id(p_crew))));
  insert into t.ids values (p_key, (r ->> 'id')::uuid); perform t.logout(); end $f$;
select t.crew49('c49a', 'fm2', 'P49', 2); select t.approve49('c49a', 'eng2'); select t.area49('a49a', 'eng2', 'c49a', 2);
select t.ok('4.9: an engineer''s report alerts only that engineer''s construction manager', (select array_agg(user_id) from public.notifications where rollup_id = t.id('a49a')) = array[t.id('mgr2')]);
select t.login(t.id('mgr'));
select t.ok('4.9: another construction manager does not have it waiting', not exists (select 1 from jsonb_array_elements(public.list_rollups(t.id('wf'), '{}')) x where (x ->> 'id')::uuid = t.id('a49a') and (x ->> 'waiting_on_me')::boolean));
select t.fails('4.9: nor can he approve it', $q$ select public.review_rollup(t.id('a49a'), 'verify_approve', t.sig(), '') $q$, 'NOT_ALLOWED');
select t.logout();
select t.login(t.id('pm'));
select t.fails('4.9: the project manager cannot approve while the construction manager is here', $q$ select public.review_rollup(t.id('a49a'), 'verify_approve', t.sig(), '') $q$, 'NOT_ALLOWED');
select t.fails('4.9: nor send back a report not yet approved', $q$ select public.review_rollup(t.id('a49a'), 'send_back', '', 'x') $q$, 'NOT_ALLOWED');
select t.logout();
select t.login(t.id('mgr2'));
select t.fails('4.9: approval still needs a signature', $q$ select public.review_rollup(t.id('a49a'), 'verify_approve', '', '') $q$, 'SIGNATURE_NEEDED');
do $$ begin perform public.review_rollup(t.id('a49a'), 'verify_approve', t.sig(), ''); end $$;
select t.logout();
select t.ok('4.9: once approved, the project manager is alerted', exists (select 1 from public.notifications where rollup_id = t.id('a49a') and user_id = t.id('pm') and kind = 'rollup_ready'));
select t.login(t.id('pm'));
do $$ declare x jsonb; begin
  select y into x from jsonb_array_elements(public.list_rollups(t.id('wf'), '{}')) y where (y ->> 'id')::uuid = t.id('a49a');
  perform t.ok('4.9: the list says whose engineer it is and who approved it', x ->> 'manager' = 'Manager Two' and x ->> 'approved_by' = 'Manager Two' and not (x ->> 'waiting_on_me')::boolean);
  perform t.ok('4.9: Home counts the reports approved today', (public.my_approvals(t.id('wf')) ->> 'ready')::int >= 1);
  perform public.review_rollup(t.id('a49a'), 'send_back', '', 'Workers look low');
end $$;
select t.logout();
select t.ok('4.9: a send-back goes to the engineer, and the construction manager is told', (select count(distinct user_id) from public.notifications where rollup_id = t.id('a49a') and kind = 'sent_back' and user_id in (t.id('eng2'), t.id('mgr2'))) = 2);
select t.login(t.id('eng2'));
do $$ begin
  perform public.send_rollup(t.id('wf'), jsonb_build_object('id', t.id('a49a'), 'level', 'area', 'cover', true, 'report_date', (now() at time zone 'Asia/Dubai')::date - 2, 'signature', t.sig(), 'report_ids', jsonb_build_array(t.id('c49a'))));
  perform t.ok('4.9: the corrected report goes through the construction manager again', (select status = 'sent' and not cover from public.rollups where id = t.id('a49a')));
end $$;
select t.fails('4.9: an engineer cannot send a report that approves itself', $q$ select public.send_rollup(t.id('wf'), jsonb_build_object('level', 'area', 'cover', true, 'report_date', (now() at time zone 'Asia/Dubai')::date - 2,
  'signature', t.sig(), 'report_ids', jsonb_build_array(t.id('c49a')))) $q$, 'NOT_ALLOWED');
select t.logout();
-- the construction manager is away: the project manager stands in, the other construction manager does not
update public.site_members set away = true where site_id = t.id('wf') and user_id = t.id('mgr2');
select t.login(t.id('mgr'));
select t.fails('4.9: another construction manager does not stand in', $q$ select public.review_rollup(t.id('a49a'), 'verify_approve', t.sig(), '') $q$, 'NOT_ALLOWED');
select t.logout();
select t.login(t.id('exe'));
select t.fails('4.9: nor does an executive', $q$ select public.review_rollup(t.id('a49a'), 'verify_approve', t.sig(), '') $q$, 'NOT_ALLOWED');
select t.logout();
select t.login(t.id('pm'));
do $$ begin
  perform t.ok('4.9: while the construction manager is away it waits for the project manager', exists (select 1 from jsonb_array_elements(public.list_rollups(t.id('wf'), '{}')) x where (x ->> 'id')::uuid = t.id('a49a') and (x ->> 'waiting_on_me')::boolean));
  perform public.review_rollup(t.id('a49a'), 'verify_approve', t.sig(), '');
  perform t.ok('4.9: and the project manager approves it, signed', (select status from public.rollups where id = t.id('a49a')) = 'approved'
    and (select x ->> 'manager' = 'Manager Two' and x ->> 'approved_by' = (select full_name from public.profiles where id = t.id('pm')) from jsonb_array_elements(public.list_rollups(t.id('wf'), '{}')) x where (x ->> 'id')::uuid = t.id('a49a')));
end $$;
select t.logout();
select t.crew49('c49b', 'fm2', 'P49', 3); select t.approve49('c49b', 'eng2'); select t.area49('a49b', 'eng2', 'c49b', 3);
select t.ok('4.9: a new report alerts the project manager while the construction manager is away', (select array_agg(user_id) from public.notifications where rollup_id = t.id('a49b') and kind = 'rollup_sent') = array[t.id('pm')]);
update public.site_members set reports_to = null where site_id = t.id('wf') and user_id = t.id('mgr2');
select t.ok('4.9: also when nobody is set above the construction manager who is away', private.reviews_rollup(t.id('a49b'), t.id('pm')) and not private.reviews_rollup(t.id('a49b'), t.id('mgr')) and not private.reviews_rollup(t.id('a49b'), t.id('exe')));
update public.site_members set away = false, reports_to = t.id('pm') where site_id = t.id('wf') and user_id = t.id('mgr2');
update public.site_members set reports_to = null where site_id = t.id('wf') and user_id = t.id('eng2');
select t.ok('4.9: with no construction manager set for the engineer, any of them can approve', private.reviews_rollup(t.id('a49b'), t.id('mgr')) and private.reviews_rollup(t.id('a49b'), t.id('mgr2')) and not private.reviews_rollup(t.id('a49b'), t.id('eng')));
update public.site_members set reports_to = t.id('pm') where site_id = t.id('wf') and user_id = t.id('eng2');
select t.ok('4.9: an engineer who reports straight to the project manager is approved there', private.reviews_rollup(t.id('a49b'), t.id('pm')) and not private.reviews_rollup(t.id('a49b'), t.id('mgr')));
update public.site_members set reports_to = t.id('mgr2') where site_id = t.id('wf') and user_id = t.id('eng2');
-- the approve-by time
update public.sites set manager_due_time = '09:00' where id = t.id('wf');
update public.rollups set sent_at = (report_date + time '18:00') at time zone 'Asia/Dubai' where id = t.id('a49b');
select t.login(t.id('mgr2'));
do $$ begin perform public.review_rollup(t.id('a49b'), 'verify_approve', t.sig(), '');
  perform t.ok('4.9: sent in time and approved after the approve-by time: approved late', (select approved_late from public.rollups where id = t.id('a49b'))); end $$;
select t.logout();
select t.crew49('c49c', 'fm2', 'P49', 4); select t.approve49('c49c', 'eng2'); select t.area49('a49c', 'eng2', 'c49c', 4);
select t.login(t.id('mgr2'));
do $$ begin perform public.review_rollup(t.id('a49c'), 'verify_approve', t.sig(), '');
  perform t.ok('4.9: sent late by the engineer: the approval is not marked late', (select not approved_late from public.rollups where id = t.id('a49c'))); end $$;
select t.logout();
update public.sites set manager_due_time = null where id = t.id('wf');
-- the engineer is away: the construction manager approves the crew report and sends it up
select t.crew49('c49d', 'fm2', 'P49', 5);
update public.site_members set away = true where site_id = t.id('wf') and user_id = t.id('eng2');
select t.approve49('c49d', 'mgr2');
select t.login(t.id('mgr2'));
select t.ok('4.9: he is offered the crew report of his engineer who is away', exists (select 1 from jsonb_array_elements(public.rollup_candidates(t.id('wf'), 'cover', (now() at time zone 'Asia/Dubai')::date - 5) -> 'own') x where (x ->> 'id')::uuid = t.id('c49d') and not (x ->> 'engineer_here')::boolean));
select t.logout();
select t.login(t.id('mgr'));
select t.ok('4.9: another construction manager is not', not exists (select 1 from jsonb_array_elements(public.rollup_candidates(t.id('wf'), 'cover', (now() at time zone 'Asia/Dubai')::date - 5) -> 'own') x where (x ->> 'id')::uuid = t.id('c49d')));
select t.fails('4.9: and cannot send it', $q$ select public.send_rollup(t.id('wf'), jsonb_build_object('level', 'area', 'cover', true, 'report_date', (now() at time zone 'Asia/Dubai')::date - 5, 'signature', t.sig(), 'report_ids', jsonb_build_array(t.id('c49d')))) $q$, 'NOTHING_TO_SEND');
select t.logout();
select t.area49('a49d', 'mgr2', 'c49d', 5, true);
select t.ok('4.9: sent for the engineer, it is approved and with the project manager', (select status = 'approved' and cover from public.rollups where id = t.id('a49d'))
  and exists (select 1 from public.notifications where rollup_id = t.id('a49d') and user_id = t.id('pm') and kind = 'rollup_ready'));
select t.login(t.id('pm'));
do $$ begin
  perform t.ok('4.9: it says whose place it was sent in', public.get_rollup(t.id('a49d')) ->> 'engineers' like '%Engineer Two%');
  perform public.review_rollup(t.id('a49d'), 'send_back', '', 'Check the floor'); end $$;
select t.logout();
select t.login(t.id('mgr2'));
do $$ begin
  perform t.ok('4.9: sent back, it waits for the construction manager who sent it', exists (select 1 from jsonb_array_elements(public.list_rollups(t.id('wf'), '{}')) x where (x ->> 'id')::uuid = t.id('a49d') and (x ->> 'waiting_on_me')::boolean));
  perform public.send_rollup(t.id('wf'), jsonb_build_object('id', t.id('a49d'), 'level', 'area', 'report_date', (now() at time zone 'Asia/Dubai')::date - 5, 'signature', t.sig(), 'report_ids', jsonb_build_array(t.id('c49d'))));
  perform t.ok('4.9: and is approved again when he sends it again', (select status = 'approved' and cover from public.rollups where id = t.id('a49d')));
end $$;
select t.logout();
update public.site_members set away = false where site_id = t.id('wf');
-- ================================================================ planned quantities by the project manager
select t.logout();
insert into auth.users (email) values ('pmplan@wf.local'), ('cmplan@wf.local');
insert into t.ids select 'pmp', id from auth.users where email = 'pmplan@wf.local';
insert into t.ids select 'cmp', id from auth.users where email = 'cmplan@wf.local';
insert into public.profiles (id, full_name, login_id, role) values (t.id('pmp'), 'PM Plan', 'pmplan@wf.local', 'project_manager'), (t.id('cmp'), 'CM Plan', 'cmplan@wf.local', 'manager');
insert into public.site_members (site_id, user_id) values (t.id('wf'), t.id('pmp')), (t.id('wf'), t.id('cmp'));
insert into public.user_locations values (t.id('cmp'), t.id('loc_ta'));
delete from public.activity_plans where site_id = t.id('wf');
select t.ok('plans: starting ticks', (select array_agg(role || ':' || perm order by role, perm) from public.role_permissions where site_id = t.id('s2') and perm in ('see_plans', 'set_plans') and allowed)
  = array['executive:see_plans', 'manager:see_plans', 'project_manager:see_plans', 'project_manager:set_plans']);
select t.login(t.id('pmp'));
do $$ declare v uuid; b jsonb; begin
  v := public.add_activity(t.id('wf'), '{"labels":{"en":"Facade glazing"},"unit":"m²"}');
  insert into t.ids values ('act_new', v);
  perform t.ok('plans: the PM adds a new activity', v is not null);
  perform t.ok('plans: several boxes saved in one go', public.save_plans(t.id('wf'), jsonb_build_object('rows', jsonb_build_array(
    jsonb_build_object('activity_id', v, 'location_id', null, 'planned_qty', 1000, 'finish_date', (now() at time zone 'Asia/Dubai')::date + 40),
    jsonb_build_object('activity_id', v, 'location_id', t.id('loc_ta'), 'planned_qty', 300),
    jsonb_build_object('activity_id', t.id('act_shut'), 'location_id', null, 'planned_qty', 5000)))) = 3);
  b := public.plan_board(t.id('wf'));
  perform t.ok('plans: the PM sees the site total and the tower share', jsonb_array_length(b -> 'plans') = 3 and (b ->> 'can_set')::boolean and (b ->> 'whole_site')::boolean);
  perform t.ok('plans: a tower with no finish date uses the site''s', (select (x ->> 'finish_date')::date from jsonb_array_elements(b -> 'plans') x where x ->> 'location_id' = t.id('loc_ta')::text) = (now() at time zone 'Asia/Dubai')::date + 40);
end $$;
select t.fails('plans: one bad row saves nothing', $q$ select public.save_plans(t.id('wf'), jsonb_build_object('rows', jsonb_build_array(
    jsonb_build_object('activity_id', t.id('act_new'), 'location_id', t.id('loc_tb'), 'planned_qty', 50), jsonb_build_object('activity_id', t.id('act_new'), 'location_id', t.id('loc_tc'), 'planned_qty', -5)))) $q$, 'BAD_QTY');
select t.ok('plans: nothing from the refused save is left', jsonb_array_length(public.plans(t.id('wf'))) = 3);
select t.logout();
-- work on the new activity: 20 a day approved in Tower A on the last 3 days, 100 approved in Tower B, 7 waiting
do $$ declare v_day date := (now() at time zone 'Asia/Dubai')::date; r uuid; i integer; src public.reports; begin
  update public.sites set days_off = '{}' where id = t.id('wf');
  delete from public.site_stops where site_id = t.id('wf');
  select * into src from public.reports where site_id = t.id('wf') limit 1;
  for i in 1..5 loop
    r := gen_random_uuid(); src.id := r; src.client_id := gen_random_uuid(); src.report_code := 'PLN-' || i; src.report_no := 9000 + i; src.status := case when i = 5 then 'submitted' else 'approved' end;
    src.report_date := v_day - least(i, 3); src.location_id := case when i = 4 then t.id('loc_tb') else t.id('loc_ta') end; src.floor := 'PLN' || i;
    insert into public.reports select src.*;
    insert into public.report_work (report_id, activity_id, quantity, workers, line_no) values (r, t.id('act_new'), case i when 4 then 100 when 5 then 7 else 20 end, 2, 1);
  end loop;
end $$;
select t.login(t.id('pmp'));
do $$ declare p jsonb; begin
  select x into p from jsonb_array_elements(public.plans(t.id('wf'))) x where x ->> 'activity_id' = t.id('act_new')::text and x ->> 'location_id' = t.id('loc_ta')::text;
  perform t.ok('plans: approved work counts, waiting work is apart', (p ->> 'done')::numeric = 60 and (p ->> 'pending')::numeric = 7 and (p ->> 'pct')::numeric = 0.2);
  perform t.ok('plans: pace is per working day since the work started (20 a day, not 60 over 13 days)', (p ->> 'per_day')::numeric = 20);
  perform t.ok('plans: 240 left at 20 a day is 12 working days, so on track', (p ->> 'forecast')::date = (now() at time zone 'Asia/Dubai')::date + 11 and p ->> 'status' = 'on_track');
  perform t.ok('plans: needed per working day (240 left over 41 days)', (p ->> 'need_per_day')::numeric = 5.85);
  select x into p from jsonb_array_elements(public.plans(t.id('wf'))) x where x ->> 'activity_id' = t.id('act_new')::text and x ->> 'location_id' is null;
  perform t.ok('plans: the site total counts every tower once', (p ->> 'done')::numeric = 160 and (p ->> 'planned')::numeric = 1000);
  perform public.save_plans(t.id('wf'), jsonb_build_object('rows', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_new'), 'location_id', t.id('loc_ta'), 'planned_qty', 300, 'finish_date', (now() at time zone 'Asia/Dubai')::date + 5))));
  select x into p from jsonb_array_elements(public.plans(t.id('wf'))) x where x ->> 'location_id' = t.id('loc_ta')::text;
  perform t.ok('plans: a finish date the pace cannot reach shows as behind', p ->> 'status' = 'behind');
end $$;
select t.logout();
select t.login(t.id('cmp'));
do $$ declare b jsonb := public.plan_board(t.id('wf')); begin
  perform t.ok('plans: a construction manager sees only his own tower, read-only', jsonb_array_length(b -> 'plans') = 1 and b -> 'plans' -> 0 ->> 'location_id' = t.id('loc_ta')::text and not (b ->> 'can_set')::boolean);
  perform t.ok('plans: work of other towers stays hidden from him', not exists (select 1 from jsonb_array_elements(b -> 'done') x where x ->> 'location_id' <> t.id('loc_ta')::text));
  perform t.ok('plans: he is told what is planned for the site but not shared to his tower', b -> 'unshared' @> jsonb_build_array(jsonb_build_object('activity_id', t.id('act_shut'))));
  perform t.ok('plans: his dashboard has no misleading whole-site row', not exists (select 1 from jsonb_array_elements(public.dashboard(t.id('wf'), 'loc', jsonb_build_object('from', current_date - 1, 'to', current_date)) -> 'plans') x where x ->> 'location_id' is null));
  perform t.ok('plans: reading the table directly gives the same limit', (select count(*) from public.activity_plans) = 1);
end $$;
select t.fails('plans: a construction manager cannot change the plan', $q$ select public.save_plans(t.id('wf'), jsonb_build_object('rows', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_new'), 'location_id', t.id('loc_ta'), 'planned_qty', 1)))) $q$, 'NOT_ALLOWED_PLANS');
select t.logout();
select t.login(t.id('eng'));
select t.fails('plans: an engineer cannot open the plan until switched on', $q$ select public.plan_board(t.id('wf')) $q$, 'NOT_ALLOWED_PLANS');
select t.ok('plans: and gets nothing from the table or the dashboard', (select count(*) from public.activity_plans) = 0 and jsonb_array_length(public.dashboard(t.id('wf'), 'loc', jsonb_build_object('from', current_date - 1, 'to', current_date)) -> 'plans') = 0);
select t.logout();
insert into public.user_permissions (site_id, user_id, perm, allowed) values (t.id('wf'), t.id('eng'), 'see_plans', true);
select t.login(t.id('eng'));
select t.ok('plans: one person can be switched on', jsonb_array_length(public.plan_board(t.id('wf')) -> 'plans') = 1);
select t.logout();
select t.login(t.id('pmp'));
do $$ begin
  perform public.save_plans(t.id('wf'), jsonb_build_object('rows', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_new'), 'location_id', t.id('loc_ta'), 'planned_qty', null))));
  perform t.ok('plans: an emptied box removes that plan', jsonb_array_length(public.plans(t.id('wf'))) = 2);
end $$;
select t.logout();
