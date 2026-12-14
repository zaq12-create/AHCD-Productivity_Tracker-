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
    'floor', 'L12', 'normal_hours', 8, 'ot_hours', 2, 'idle_workers', 1,
    'labour', jsonb_build_array(jsonb_build_object('trade_id', t.id('trade_carp'), 'workers', p_carp), jsonb_build_object('trade_id', t.id('trade_help'), 'workers', 4)),
    'work', jsonb_build_array(jsonb_build_object('activity_id', t.id('act_shut'), 'quantity', 100, 'workers', p_work)))
$$;
grant execute on all functions in schema t to authenticated, anon;
insert into t.ids values ('c1', gen_random_uuid()), ('c2', gen_random_uuid()), ('c3', gen_random_uuid()), ('c4', gen_random_uuid());

-- ---- reporting and who sees what
select t.login(t.id('f1'));
do $$ begin perform public.save_report(t.report(t.id('c1'), t.id('loc_ta'))); perform t.ok('foreman submits a report for his location', true); end $$;
do $$ begin perform public.save_report(t.report(t.id('c1'), t.id('loc_ta'), 12)); perform t.ok('sending the same report again changes it, not a second copy', (select count(*) from public.reports where client_id = t.id('c1')) = 1 and (select workers from public.reports where client_id = t.id('c1')) = 16); end $$;
select t.fails('foreman cannot report for a location he is not on', $q$ select public.save_report(t.report(t.id('c2'), t.id('loc_tb'))) $q$, 'LOCATION_NOT_YOURS');
select t.fails('more workers on activities than engaged is refused', $q$ select public.save_report(t.report(t.id('c2'), t.id('loc_ta'), 2, 20)) $q$, 'TOO_MANY_ON_WORK');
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
select t.ok('foreman location dashboard counts his tower', (public.dashboard(t.id('wf'), 'loc', jsonb_build_object('from', current_date - 1, 'to', current_date + 1)) -> 'kpi' ->> 'workers')::int = 16);
select t.logout();

-- ---- charge hand
select t.login(t.id('ch'));
do $$ begin perform public.save_report(t.report(t.id('c3'), t.id('loc_ta'))); perform t.ok('charge hand submits a report', true); end $$;
select t.logout();

-- ---- signed approvals
select t.login(t.id('eng'));
select t.fails('verifying without a signature is refused', $q$ select public.review_report(t.id('r1'), 'verify', '', '') $q$, 'SIGNATURE_NEEDED');
select t.fails('engineer cannot approve', $q$ select public.review_report(t.id('r1'), 'approve', t.sig(), '') $q$, 'NOT_ALLOWED_APPROVE');
select t.fails('returning needs a comment', $q$ select public.review_report(t.id('r1'), 'return', t.sig(), '') $q$, 'COMMENT_NEEDED');
do $$ begin perform public.review_report(t.id('r1'), 'verify', t.sig(), 'Checked on site'); perform t.ok('engineer verifies with a signature', (select status from public.reports where id = t.id('r1')) = 'verified'); end $$;
select t.logout();
select t.login(t.id('f1'));
select t.ok('a verified report sent again from the phone is left unchanged', (public.save_report(t.report(t.id('c1'), t.id('loc_ta'), 30)) ->> 'unchanged')::boolean);
select t.ok('verified report stayed as it was', (select workers from public.reports where id = t.id('r1')) = 16);
select t.logout();
select t.login(t.id('mgr'));
do $$ begin perform public.review_report(t.id('r1'), 'approve', t.sig(), 'OK'); perform t.ok('manager approves with a signature', (select status from public.reports where id = t.id('r1')) = 'approved'); end $$;
select t.fails('manager cannot reopen (admins only)', $q$ select public.review_report(t.id('r1'), 'reopen', t.sig(), 'wrong qty') $q$, 'ADMINS_ONLY');
select t.ok('sign-off table has name, signature and time', (select count(*) from public.report_events where report_id = t.id('r1') and action in ('verify','approve') and signature is not null and actor_name <> '') = 2);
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
do $$ begin perform public.set_norm(t.id('wf'), t.id('act_shut'), 1.25, current_date - 30, 'Approved by PM'); perform t.ok('engineer sets a norm', true); end $$;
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
select t.fails('photo needed when the site asks for one', $q$ select public.save_report(t.report(t.id('c5'), t.id('loc_ta'))) $q$, 'PHOTO_NEEDED');
select t.fails('many idle workers need a remark', $q$ select public.save_report(t.report(t.id('c5'), t.id('loc_ta')) || '{"attachments":1,"idle_workers":5}') $q$, 'REMARKS_NEEDED_IDLE');
select t.fails('"Other" idle reason needs the reason typed', $q$ select public.save_report(t.report(t.id('c5'), t.id('loc_ta')) || jsonb_build_object('attachments', 1, 'idle_reason_id', t.id('idle_other'))) $q$, 'IDLE_OTHER_NEEDED');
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
  and public.daily_summary(t.id('wf'), (now() at time zone 'Asia/Dubai')::date) -> 'missing' ? 'Tower B');
select t.ok('missing reports lists towers with nothing today', public.missing_reports(t.id('wf'), (now() at time zone 'Asia/Dubai')::date) @> '[{"code":"TB"}]');
select t.logout();
select t.login(t.id('ch'));
select t.ok('the charge hand only sees his own towers in the missing list', not (public.missing_reports(t.id('wf'), (now() at time zone 'Asia/Dubai')::date) @> '[{"code":"TB"}]'));
select t.logout();
