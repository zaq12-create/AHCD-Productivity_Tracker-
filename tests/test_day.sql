-- Build 4.0: one realistic site day on a clean site, with every figure worked out by hand first.
-- Each check below spells out the hand working of the figure it expects (the same workings are in the 4.0 rules sheet).
-- Runs after db_tests.sql (it reuses the t.* helpers) from tests/run_db_tests.sh.
set client_min_messages = notice;

-- ------------------------------------------------------------------ the site
insert into public.sites (code, name, default_hours, ot_factor, plant_team, qs_screen) values ('TD', 'Test Day Site', 8, 1.25, true, true);
insert into t.ids select 'td', id from public.sites where code = 'TD';
select private.seed_site_permissions(t.id('td'));
insert into public.locations (site_id, code, name, sort_order) values
  (t.id('td'), 'TA', 'Tower A', 1), (t.id('td'), 'TB', 'Tower B', 2), (t.id('td'), 'TC', 'Tower C', 3), (t.id('td'), 'POD', 'Podium', 4);
insert into t.ids select 'td_' || lower(code), id from public.locations where site_id = t.id('td');

do $$ declare r record; v uuid; begin
  for r in select * from (values
    ('td_fa', 'Foreman Aziz', 'super_foreman'), ('td_fb', 'Foreman Bilal', 'super_foreman'), ('td_fc', 'Foreman Chandra', 'super_foreman'),
    ('td_eng', 'Engineer Huda', 'engineer'), ('td_pm', 'PM Faisal', 'project_manager'), ('td_pls', 'Plant Sup Sami', 'plant_supervisor'),
    ('td_qs', 'QS Rania', 'quantity_surveyor')) x(n, fname, role) loop
    insert into auth.users (email) values (r.n || '@td.local') returning id into v;
    insert into t.ids values (r.n, v);
    insert into public.profiles (id, full_name, login_id, role) values (v, r.fname, r.n, r.role);
    insert into public.site_members (site_id, user_id) values (t.id('td'), v);
  end loop;
end $$;
insert into public.user_locations values (t.id('td_fa'), t.id('td_ta')), (t.id('td_fb'), t.id('td_tb')), (t.id('td_fc'), t.id('td_tc')),
  (t.id('td_eng'), t.id('td_ta')), (t.id('td_eng'), t.id('td_tb')), (t.id('td_eng'), t.id('td_tc')), (t.id('td_eng'), t.id('td_pod'));

-- contractors, rates, norms, the crane
insert into public.agencies (site_id, name, kind) values (t.id('td'), 'Asloob', 'direct'), (t.id('td'), 'Fast Build', 'sub'), (t.id('td'), 'ManPower Co', 'supply');
insert into t.ids select 'ag_' || lower(replace(name, ' ', '')), id from public.agencies where site_id = t.id('td');
insert into t.ids select 'tr_' || key, id from public.trades where site_id is null;
insert into t.ids select 'ac_' || key, id from public.activities where site_id is null;
insert into t.ids select 'ir_' || key, id from public.idle_reasons where site_id is null;
insert into public.labour_rates (site_id, trade_id, agency_id, rate) values
  (t.id('td'), t.id('tr_carpenter'), null, 12), (t.id('td'), t.id('tr_helper'), null, 8), (t.id('td'), t.id('tr_steel_fixer'), null, 11),
  (t.id('td'), t.id('tr_operator'), null, 15), (t.id('td'), t.id('tr_carpenter'), t.id('ag_manpowerco'), 14);
insert into public.sub_rates (site_id, agency_id, activity_id, rate) values (t.id('td'), t.id('ag_fastbuild'), t.id('ac_rebar'), 1.5);
insert into public.machines (site_id, equipment_id, code, on_hire) select t.id('td'), id, 'TC-1', current_date - 40 from public.equipment_types where key = 'tower_crane' and site_id is null;
insert into t.ids select 'td_tc1', id from public.machines where site_id = t.id('td') and code = 'TC-1';
insert into public.plant_rates (site_id, equipment_id, rate, idle_rate, ot_rate) select t.id('td'), equipment_id, 150, 75, 200 from public.machines where id = t.id('td_tc1');

-- the day: 9 days ago (never a Friday, the day off)
create or replace function t.d() returns date language sql stable as $$
  select case when extract(isodow from current_date - 9) = 5 then current_date - 10 else current_date - 9 end $$;
grant execute on function t.d() to authenticated, anon;
-- one norm per activity for every site, from that day: shuttering 0.5 m²/man-hour, rebar 25 kg/man-hour
insert into public.activity_norms (site_id, activity_id, rate, effective_from, set_by_name) values
  (t.id('td'), t.id('ac_shuttering'), 0.5, t.d(), 'test day'), (t.id('td'), t.id('ac_rebar'), 25, t.d(), 'test day');
-- the Podium is stopped for rain that day
insert into public.site_stops (site_id, from_date, to_date, location_ids, reason, note) values (t.id('td'), t.d(), t.d(), array[t.id('td_pod')], 'weather', 'Rain');

create or replace function t.rep(p_client uuid, p_loc uuid, p_floor text, p_agency uuid, p_nh numeric, p_ot numeric, p_labour jsonb, p_work jsonb,
                                 p_idle jsonb default '[]', p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('client_id', p_client, 'report_date', t.d(), 'shift', 'day', 'location_id', p_loc, 'floor', p_floor, 'agency_id', p_agency,
    'normal_hours', p_nh, 'ot_hours', p_ot, 'signature', t.sig(), 'labour', p_labour, 'work', p_work, 'idle', p_idle, 'equipment', '[]'::jsonb) || p_extra
$$;
grant execute on all functions in schema t to authenticated, anon;

-- Foreman Chandra reported Tower C the day before (so he is someone who usually reports)
select t.login(t.id('td_fc'));
do $$ begin perform public.save_report(t.rep(gen_random_uuid(), t.id('td_tc'), 'L2', t.id('ag_asloob'), 8, 0,
  jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 4)),
  jsonb_build_array(jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 16, 'workers', 4))) || jsonb_build_object('report_date', t.d() - 1)); end $$;
select t.logout();

-- R1 Tower A L5, Asloob: 10 carpenters + 2 helpers, 8 + 2 h; 4 carpenters stayed 4 h more
-- R2 Tower A L6, ManPower Co ("another contractor, same place"): 6 carpenters, 8 h
select t.login(t.id('td_fa'));
do $$ begin
  insert into t.ids values ('d_r1', (public.save_report(t.rep(gen_random_uuid(), t.id('td_ta'), 'L5', t.id('ag_asloob'), 8, 2,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 10), jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 2)),
    jsonb_build_array(jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 45, 'workers', 10),
                      jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 8, 'workers', 4, 'hours', 4)),
    jsonb_build_array(jsonb_build_object('reason_id', t.id('ir_material'), 'workers', 2, 'hours', 10)),
    jsonb_build_object('late_workers', 4, 'late_hours', 4))) ->> 'id')::uuid);
  insert into t.ids values ('d_r2', (public.save_report(t.rep(gen_random_uuid(), t.id('td_ta'), 'L6', t.id('ag_manpowerco'), 8, 0,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 6)),
    jsonb_build_array(jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 30, 'workers', 6)))) ->> 'id')::uuid);
end $$;
select t.logout();
-- R3 Tower B L3, Fast Build (subcontractor): 8 steel fixers, 8 + 1 h, 1,500 kg rebar
-- R4 Tower B L4, Asloob: 5 helpers, 8 h (wrong count: the engineer returns it)
select t.login(t.id('td_fb'));
do $$ begin
  insert into t.ids values ('d_r3', (public.save_report(t.rep(gen_random_uuid(), t.id('td_tb'), 'L3', t.id('ag_fastbuild'), 8, 1,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_steel_fixer'), 'workers', 8)),
    jsonb_build_array(jsonb_build_object('activity_id', t.id('ac_rebar'), 'quantity', 1500, 'workers', 8)))) ->> 'id')::uuid);
  insert into t.ids values ('d_r4', (public.save_report(t.rep(gen_random_uuid(), t.id('td_tb'), 'L4', t.id('ag_asloob'), 8, 0,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 5)),
    jsonb_build_array(jsonb_build_object('activity_id', t.id('ac_rebar'), 'quantity', 200, 'workers', 5)))) ->> 'id')::uuid);
end $$;
select t.logout();
-- the engineer approves R1 to R3 and returns R4
select t.login(t.id('td_eng'));
do $$ begin
  perform public.review_report(t.id(x), 'verify', t.sig()) from unnest(array['d_r1', 'd_r2', 'd_r3']) x;
  perform public.review_report(t.id(x), 'approve', t.sig()) from unnest(array['d_r1', 'd_r2', 'd_r3']) x; perform public.review_report(t.id('d_r4'), 'return', t.sig(), 'Helper count is wrong');
end $$;
select t.logout();
-- the crane: 12 h working, 2 h standing for material, 1 operator for 14 h
select t.login(t.id('td_pls'));
do $$ begin perform public.save_plant_log(t.id('td'), jsonb_build_object('machine_id', t.id('td_tc1'), 'log_date', t.d(), 'hours_working', 12, 'hours_idle', 2,
  'idle_reason_id', t.id('ir_material'), 'place', 'Tower A and Tower B', 'crew', jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_operator'), 'workers', 1, 'hours', 14)))); end $$;
select t.logout();

-- ---------------------------------------------------------- the checks
select t.login(t.id('td_pm'));
do $$ declare s jsonb; c jsonb; q jsonb; k jsonb; a jsonb; x jsonb; begin
  -- each report on its own
  perform t.ok('day: R1 paid man-hours 12 x 10 + 4 x 4 = 136', (select paid_mh from public.reports where id = t.id('d_r1')) = 136);
  perform t.ok('day: R1 the 4 who stayed are carpenters (the biggest trade)', (select trade_id from public.report_late where report_id = t.id('d_r1')) = t.id('tr_carpenter'));
  perform t.ok('day: R1 efficiency (45 + 8) / 0.5 = 106 earned over 116 spent = 91.4%', (public.get_report(t.id('d_r1')) ->> 'eff')::numeric = 0.9138);
  perform t.ok('day: R2 efficiency 30 / 0.5 = 60 over 48 = 125%', (public.get_report(t.id('d_r2')) ->> 'eff')::numeric = 1.25);
  perform t.ok('day: R3 efficiency 1,500 / 25 = 60 over 72 = 83.3%', (public.get_report(t.id('d_r3')) ->> 'eff')::numeric = 0.8333);

  -- the daily summary (whole site, the PM)
  s := public.daily_summary(t.id('td'), t.d());
  perform t.ok('day: summary counts 3 reports (R4 returned is apart)', (s -> 'totals' ->> 'reports')::int = 3 and jsonb_array_length(s -> 'returned') = 1);
  perform t.ok('day: summary workers 12 + 6 + 8 = 26', (s -> 'totals' ->> 'workers')::int = 26);
  perform t.ok('day: summary man-hours 136 + 48 + 72 = 256', (s -> 'totals' ->> 'manhours')::numeric = 256);
  perform t.ok('day: summary lost man-hours 2 x 10 = 20', (s -> 'totals' ->> 'lost_hours')::numeric = 20);
  perform t.ok('day: summary efficiency 226 / 236 = 95.8%', (s -> 'totals' ->> 'eff')::numeric = 0.9576);
  perform t.ok('day: Tower C is missing, the Podium is stopped (not missing)', s -> 'missing' = '["Tower C"]'::jsonb and jsonb_array_length(s -> 'stops') = 1);
  perform t.ok('day: Foreman Chandra is the person who sent nothing', (s -> 'missing_people' -> 0 ->> 'name') = 'Foreman Chandra' and jsonb_array_length(s -> 'missing_people') = 1);
  select x2 into a from jsonb_array_elements(s -> 'by_contractor') x2 where x2 ->> 'name' = 'Asloob';
  perform t.ok('day: contractor table Asloob 1 report, 12 workers, 136 man-hours', (a ->> 'reports')::int = 1 and (a ->> 'workers')::int = 12 and (a ->> 'manhours')::numeric = 136);
  perform t.ok('day: contractor table adds up to the day: 26 workers, 256 man-hours',
    (select sum((y ->> 'workers')::int) from jsonb_array_elements(s -> 'by_contractor') y) = 26
    and (select sum((y ->> 'manhours')::numeric) from jsonb_array_elements(s -> 'by_contractor') y) = 256);
  perform t.ok('day: the summary says who made it, from 3 reports, 3 approved', (s -> 'made' ->> 'reports')::int = 3 and (s -> 'made' ->> 'approved')::int = 3);

  -- the dashboard agrees with the summary
  k := public.dashboard(t.id('td'), 'exec', jsonb_build_object('from', t.d(), 'to', t.d())) -> 'kpi';
  perform t.ok('day: dashboard = summary (26 workers, 256 man-hours, 95.8%)', (k ->> 'workers')::int = 26 and (k ->> 'manhours')::numeric = 256 and (k ->> 'eff')::numeric = 0.9576);
  perform t.ok('day: dashboard places reported 2 of 3 (Podium stopped)', (k ->> 'location_days')::int = 2 and (k ->> 'expected')::int = 3);
  perform t.ok('day: dashboard lost man-hours 20', (k ->> 'lost_hours')::numeric = 20);

  -- cost (the PM sees cost)
  c := public.cost_summary(t.id('td'), jsonb_build_object('from', t.d(), 'to', t.d()));
  perform t.ok('day: labour cost R1 1,668 + R2 672 + R3 2,250 = 4,590', (c ->> 'total')::numeric = 4590);
  perform t.ok('day: subcontractor cost 1,500 kg x 1.5 = 2,250', (c ->> 'sub_cost')::numeric = 2250);
  perform t.ok('day: cost per man-hour (own and supplied labour) 2,340 / 184 = 12.72', (c ->> 'per_mh')::numeric = 12.72);
  perform t.ok('day: plant cost 8 x 150 + 4 x 200 + 2 x 75 + 14 x 15 = 2,360', (c -> 'plant' ->> 'cost')::numeric = 2360);
  perform t.ok('day: plant standing loss 2 x 75 + 2 of 14 h of the operator (30) = 180', (c -> 'plant' ->> 'idle_loss')::numeric = 180);
  perform t.ok('day: site total 4,590 + 2,360 = 6,950', (c ->> 'site_total')::numeric = 6950);
  select y into a from jsonb_array_elements(c -> 'by_activity') y where y ->> 'unit' = 'kg';
  perform t.ok('day: rebar costs 1.50 a kg (labour only)', (a ->> 'per_unit')::numeric = 1.5 and (a ->> 'quantity')::numeric = 1500);
  -- build 4.5: one row per contractor, so add the shuttering rows up
  perform t.ok('4.5: every QS cost line names its contractor', not exists (select 1 from jsonb_array_elements(c -> 'by_activity') y where not y ? 'contractor'));
  select jsonb_build_object('quantity', sum((y ->> 'quantity')::numeric), 'cost', sum((y ->> 'cost')::numeric), 'per_unit', round(sum((y ->> 'cost')::numeric) / sum((y ->> 'quantity')::numeric), 2))
    into a from jsonb_array_elements(c -> 'by_activity') y where y ->> 'unit' = 'm²';
  perform t.ok('day: shuttering 83 m² for 2,094.71 = 25.24 a m²', (a ->> 'quantity')::numeric = 83 and (a ->> 'cost')::numeric = 2094.71 and (a ->> 'per_unit')::numeric = 25.24);
  perform t.ok('day: R1''s idle 20 man-hours cost 245.29, shown as not on any activity', (c ->> 'unbooked')::numeric = 245.29 and (c ->> 'unbooked_mh')::numeric = 20);

  -- the QS man-hours statement
  q := public.qs_manhours(t.id('td'), t.d(), t.d());
  select y into a from jsonb_array_elements(q -> 'contractors') y where y ->> 'contractor' = 'Asloob';
  perform t.ok('day: QS Asloob normal 12 x 8 = 96, overtime 12 x 2 + 16 = 40, total 136', (a ->> 'normal')::numeric = 96 and (a ->> 'ot')::numeric = 40 and (a ->> 'total')::numeric = 136);
  perform t.ok('day: QS man-hours add up to the day (256)', (select sum((y ->> 'total')::numeric) from jsonb_array_elements(q -> 'contractors') y) = 256);
end $$;
select t.logout();
do $$ begin
  perform t.ok('day: R1 carpenters 10 x (8 + (2 + 1.6) x 1.25) x 12 = 1,500; helpers 2 x 10.5 x 8 = 168',
    (select cost from private.report_costs(array[t.id('d_r1')])) = 1668);
end $$;
-- 4.0: shorter days: 2 of R5's 6 helpers joined at 10:00 (2 h less: off their overtime first) on a crew day of 8 + 1
select t.login(t.id('td_fa'));
do $$ declare v uuid; begin
  v := (public.save_report(t.rep(gen_random_uuid(), t.id('td_ta'), 'L7', t.id('ag_asloob'), 8, 1,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 6)),
    jsonb_build_array(jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 20, 'workers', 4),
                      jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 7, 'workers', 2, 'hours', 7)),
    '[]', jsonb_build_object('late_workers', 2, 'late_hours', -2))) ->> 'id')::uuid;
  insert into t.ids values ('d_r5', v);
  perform t.ok('day: shorter: paid man-hours 6 x 9 - 2 x 2 = 50', (select paid_mh from public.reports where id = v) = 50);
end $$;
select t.gap('day: shorter cannot take off more than the crew''s day: sent, and listed for the engineer', $q$ select public.save_report(t.rep(gen_random_uuid(), t.id('td_ta'), 'L8', t.id('ag_asloob'), 8, 0,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 2)), '[]'::jsonb, '[]', jsonb_build_object('late_workers', 1, 'late_hours', -9))) $q$, 'late');
select t.logout();
do $$ begin
  -- helpers 8 AED: 4 x (8 + 1 x 1.25) + 2 x (7 + 0) = 4 x 9.25 + 2 x 7 = 51 paid-hours: 408 AED (the 2 lost their 1 h overtime, then 1 h normal)
  perform t.ok('day: shorter: cost 4 x 9.25 x 8 + 2 x 7 x 8 = 408', (select round(cost, 2) from private.report_costs(array[t.id('d_r5')])) = 408);
end $$;

-- 4.1: off days and public holidays: every hour at the off-day factor (1.5), no overtime factor on top
do $$ declare v_dow smallint := extract(isodow from (select report_date from public.reports where id = t.id('d_r5')))::smallint; a jsonb; begin
  perform t.ok('day: off-day: R5 on a working day is not an off day', not private.offday(t.id('d_r5')));
  update public.sites set days_off = array[v_dow] where id = t.id('td');
  perform t.ok('day: off-day: R5 on the site day off: 50 man-hours x 1.5 x 8 = 600', (select round(cost, 2) from private.report_costs(array[t.id('d_r5')])) = 600);
  update public.sites set days_off = '{}' where id = t.id('td');
  insert into public.site_stops (site_id, from_date, to_date, location_ids, reason) values
    (t.id('td'), (select report_date from public.reports where id = t.id('d_r5')), (select report_date from public.reports where id = t.id('d_r5')), array[t.id('td_ta')], 'holiday');
  perform t.ok('day: off-day: R5 on a public holiday for Tower A: 600', (select round(cost, 2) from private.report_costs(array[t.id('d_r5')])) = 600);
  update public.sites set offday_factor = 2 where id = t.id('td');
  perform t.ok('day: off-day: the site''s own factor (2): 50 x 2 x 8 = 800', (select round(cost, 2) from private.report_costs(array[t.id('d_r5')])) = 800);
  update public.sites set offday_factor = 1.5 where id = t.id('td');
  delete from public.site_stops where site_id = t.id('td') and reason = 'holiday';
  update public.sites set days_off = '{5}' where id = t.id('td');
  perform t.ok('day: off-day: back on a working day: 408 again', (select round(cost, 2) from private.report_costs(array[t.id('d_r5')])) = 408);
end $$;
select t.fails('day: off-day factor must be 1 to 3', $q$ update public.sites set offday_factor = 4 where id = t.id('td') $q$, 'sites_b41_ok');

-- 4.2: worked longer, one line per trade. A crew of 3 carpenters, 2 steel fixers and 2 helpers on 8 + 2 h;
-- 1 carpenter stayed 3 h more, 1 steel fixer 2 h, 1 helper 4 h. Each is paid his own hours at his own trade's rate.
select t.login(t.id('td_fa'));
do $$ declare v uuid; begin
  v := (public.save_report(t.rep(gen_random_uuid(), t.id('td_ta'), 'L9', t.id('ag_asloob'), 8, 2,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 3), jsonb_build_object('trade_id', t.id('tr_steel_fixer'), 'workers', 2),
                      jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 2)),
    jsonb_build_array(jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 20, 'workers', 7),
                      jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 4, 'workers', 1, 'hours', 3),
                      jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 2, 'workers', 1, 'hours', 2),
                      jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 4, 'workers', 1, 'hours', 4)),
    '[]', jsonb_build_object('late', jsonb_build_array(
      jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 1, 'hours', 3),
      jsonb_build_object('trade_id', t.id('tr_steel_fixer'), 'workers', 1, 'hours', 2),
      jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 1, 'hours', 4))))) ->> 'id')::uuid;
  insert into t.ids values ('d_r6', v);
  perform t.ok('day: per trade: paid man-hours 7 x 10 + 3 + 2 + 4 = 79', (select paid_mh from public.reports where id = v) = 79);
  perform t.ok('day: per trade: three lines kept', (select count(*) from public.report_late where report_id = v) = 3);
  perform t.ok('day: per trade: the report shows each line', jsonb_array_length(public.get_report(v) -> 'late') = 3);
end $$;
select t.gap('day: per trade: no work line longer than the longest stay (10 + 3 h = 13): sent, and listed for the engineer', $q$ select public.save_report(t.rep(gen_random_uuid(), t.id('td_ta'), 'L10', t.id('ag_asloob'), 8, 2,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 3), jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 2)),
    jsonb_build_array(jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 20, 'workers', 5),
                      jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 4, 'workers', 1, 'hours', 14)),
    '[]', jsonb_build_object('late', jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 1, 'hours', 3),
      jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 1, 'hours', 2))))) $q$, 'hours');
select t.gap('day: per trade: no more people on a trade''s lines than the trade has: sent, and listed for the engineer', $q$ select public.save_report(t.rep(gen_random_uuid(), t.id('td_ta'), 'L10', t.id('ag_asloob'), 8, 2,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 3)), '[]'::jsonb,
    '[]', jsonb_build_object('late', jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 2, 'hours', 3),
      jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 2, 'hours', -2))))) $q$, 'late');
select t.gap('day: per trade: a line must be a trade of the crew: sent, and listed for the engineer', $q$ select public.save_report(t.rep(gen_random_uuid(), t.id('td_ta'), 'L10', t.id('ag_asloob'), 8, 2,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 3)), '[]'::jsonb,
    '[]', jsonb_build_object('late', jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 1, 'hours', 3))))) $q$, 'late');
select t.logout();
do $$ declare q jsonb; a jsonb; begin
  -- carpenters 3 x (8 + 2 x 1.25) x 12 = 378, + 1 x 3 x 1.25 x 12 = 45; steel fixers 2 x 10.5 x 11 = 231, + 1 x 2 x 1.25 x 11 = 27.5;
  -- helpers 2 x 10.5 x 8 = 168, + 1 x 4 x 1.25 x 8 = 40: 889.50 (not 9 h at one mixed rate)
  perform t.ok('day: per trade: cost 378 + 45 + 231 + 27.5 + 168 + 40 = 889.50', (select round(cost, 2) from private.report_costs(array[t.id('d_r6')])) = 889.5);
  perform t.ok('day: per trade: extra overtime per head, carpenters 3 / 3 = 1, helpers 4 / 2 = 2', private.late_ot(t.id('d_r6'), t.id('tr_carpenter')) = 1 and private.late_ot(t.id('d_r6'), t.id('tr_helper')) = 2);
end $$;

-- 4.3: idle time per trade. 3 carpenters and 2 steel fixers on 8 + 2 h; the 2 steel fixers waited 3 h for rebar.
-- Carpenters 3 x 10.5 x 12 = 378, steel fixers 2 x 10.5 x 11 = 231: 609. A steel fixer's man-hour costs 11 x 10.5 / 10 = 11.55,
-- so the idle time costs 2 x 3 x 11.55 = 69.30 (not the crew average), and the work carries the other 539.70.
select t.login(t.id('td_fa'));
do $$ declare v uuid; begin
  v := (public.save_report(t.rep(gen_random_uuid(), t.id('td_ta'), 'L11', t.id('ag_asloob'), 8, 2,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 3), jsonb_build_object('trade_id', t.id('tr_steel_fixer'), 'workers', 2)),
    jsonb_build_array(jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 15, 'workers', 3),
                      jsonb_build_object('activity_id', t.id('ac_rebar'), 'quantity', 300, 'workers', 2, 'hours', 7)),
    jsonb_build_array(jsonb_build_object('reason_id', t.id('ir_material'), 'trade_id', t.id('tr_steel_fixer'), 'workers', 2, 'hours', 3)))) ->> 'id')::uuid;
  insert into t.ids values ('d_r7', v);
  perform t.ok('day: idle per trade: the line keeps its trade', (select trade_id from public.report_idle where report_id = v) = t.id('tr_steel_fixer'));
  perform t.ok('day: idle per trade: the report shows it', (public.get_report(v) -> 'idle' -> 0 ->> 'trade_id')::uuid = t.id('tr_steel_fixer'));
end $$;
select t.gap('day: idle per trade: the trade must be in the crew: sent, and listed for the engineer', $q$ select public.save_report(t.rep(gen_random_uuid(), t.id('td_ta'), 'L12', t.id('ag_asloob'), 8, 2,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 3)),
    jsonb_build_array(jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 15, 'workers', 3, 'hours', 7)),
    jsonb_build_array(jsonb_build_object('reason_id', t.id('ir_material'), 'trade_id', t.id('tr_helper'), 'workers', 3, 'hours', 3)))) $q$, 'idle');
select t.gap('day: idle per trade: no more idle people than the trade has: sent, and listed for the engineer', $q$ select public.save_report(t.rep(gen_random_uuid(), t.id('td_ta'), 'L12', t.id('ag_asloob'), 8, 2,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 3), jsonb_build_object('trade_id', t.id('tr_steel_fixer'), 'workers', 2)),
    jsonb_build_array(jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 15, 'workers', 2)),
    jsonb_build_array(jsonb_build_object('reason_id', t.id('ir_material'), 'trade_id', t.id('tr_steel_fixer'), 'workers', 3, 'hours', 10)))) $q$, 'idle');
select t.logout();
do $$ begin
  perform t.ok('day: idle per trade: a steel fixer''s man-hour costs 11 x 10.5 / 10 = 11.55', round(private.trade_mh_cost(t.id('d_r7'), t.id('tr_steel_fixer')), 2) = 11.55);
  perform t.ok('day: idle per trade: idle cost 2 x 3 x 11.55 = 69.30', (select round(cost, 2) from private.idle_costs(array[t.id('d_r7')])) = 69.3);
end $$;
select t.login(t.id('td_qs'));
do $$ declare q jsonb; a jsonb; begin
  q := public.qs_delays(t.id('td'), t.d(), t.d());
  select x into a from jsonb_array_elements(q -> 'lines') x where x ->> 'code' = (select report_code from public.reports where id = t.id('d_r7'));
  perform t.ok('day: idle per trade: the delay record shows steel fixers, 6 man-hours, 69.30', a ->> 'trade' ilike '%steel%' and (a ->> 'manhours')::numeric = 6 and (a ->> 'cost')::numeric = 69.3);
  perform t.ok('day: idle per trade: lost time by trade is listed', jsonb_array_length(q -> 'by_trade') >= 2);
end $$;
select t.logout();

-- 4.3 sweep: the dashboard filtered to carpenters shows only the carpenters' lost time, not the steel fixers' 6 man-hours
select t.login(t.id('td_pm'));
do $$ declare a numeric; c numeric; begin
  a := (public.dashboard(t.id('td'), 'exec', jsonb_build_object('from', t.d(), 'to', t.d())) -> 'kpi' ->> 'lost_hours')::numeric;
  c := (public.dashboard(t.id('td'), 'exec', jsonb_build_object('from', t.d(), 'to', t.d(), 'trade_id', t.id('tr_carpenter'))) -> 'kpi' ->> 'lost_hours')::numeric;
  perform t.ok('day: sweep: a trade filter leaves out the other trades'' lost time', a - c >= 6);
end $$;
select t.logout();
-- 4.3 sweep: a contractor that bills overtime and days off at its plain rate (factors 1): 8 + 2 h is paid as 10 h
update public.agencies set ot_factor = 1, offday_factor = 1 where id = t.id('ag_asloob');
select t.ok('day: sweep: the contractor''s own factor 1 pays 8 + 2 h as 10 h', private.pay_h(t.id('d_r7'), t.id('tr_carpenter')) = 10);
update public.agencies set ot_factor = null, offday_factor = null where id = t.id('ag_asloob');
select t.ok('day: sweep: without its own factor the site''s applies again', private.pay_h(t.id('d_r7'), t.id('tr_carpenter')) in (10.5, 15));

-- 4.4: which trades did each work line. 3 carpenters and 2 helpers, 8 h. Shuttering: 3 carpenters + 1 helper;
-- rebar: 1 helper. Each line is costed at its own trades' rates, not the crew average.
select t.login(t.id('td_fa'));
do $$ declare v uuid; begin
  v := (public.save_report(t.rep(gen_random_uuid(), t.id('td_ta'), 'L13', t.id('ag_asloob'), 8, 0,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 3), jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 2)),
    jsonb_build_array(jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 20, 'workers', 4,
                        'trades', jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 3), jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 1))),
                      jsonb_build_object('activity_id', t.id('ac_rebar'), 'quantity', 100, 'workers', 1,
                        'trades', jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 1)))),
    '[]'::jsonb)) ->> 'id')::uuid;
  insert into t.ids values ('d_r8', v);
  perform t.ok('day: work trades: the line keeps who did it', (select jsonb_array_length(trades) from public.report_work where report_id = v and activity_id = t.id('ac_shuttering')) = 2);
  perform t.ok('day: work trades: the report shows it', jsonb_array_length(public.get_report(v) -> 'work' -> 0 -> 'trades') = 2);
end $$;
select t.gap('day: work trades: the trades must add up to the line''s workers: sent, and listed for the engineer', $q$ select public.save_report(t.rep(gen_random_uuid(), t.id('td_ta'), 'L14', t.id('ag_asloob'), 8, 0,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 3), jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 2)),
    jsonb_build_array(jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 20, 'workers', 5,
                        'trades', jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 3), jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 1)))),
    '[]'::jsonb)) $q$, 'trades');
select t.gap('day: work trades: a trade cannot be on activities for more man-hours than it worked: sent, and listed for the engineer', $q$ select public.save_report(t.rep(gen_random_uuid(), t.id('td_ta'), 'L14', t.id('ag_asloob'), 8, 0,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 3), jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 2)),
    jsonb_build_array(jsonb_build_object('activity_id', t.id('ac_shuttering'), 'quantity', 20, 'workers', 2,
                        'trades', jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 2))),
                      jsonb_build_object('activity_id', t.id('ac_rebar'), 'quantity', 100, 'workers', 1, 'hours', 4,
                        'trades', jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 1)))),
    '[]'::jsonb)) $q$, 'trade_hours');
select t.logout();
do $$ declare cm numeric; hm numeric; s numeric; b numeric; tot numeric; begin
  cm := private.trade_mh_cost(t.id('d_r8'), t.id('tr_carpenter')); hm := private.trade_mh_cost(t.id('d_r8'), t.id('tr_helper'));
  select wc.cost into s from private.work_costs(array[t.id('d_r8')]) wc join public.report_work w on w.id = wc.work_id where w.activity_id = t.id('ac_shuttering');
  select wc.cost into b from private.work_costs(array[t.id('d_r8')]) wc join public.report_work w on w.id = wc.work_id where w.activity_id = t.id('ac_rebar');
  select cost into tot from private.report_costs(array[t.id('d_r8')]);
  perform t.ok('day: work trades: rebar by 1 helper costs 8 h at the helper''s rate (64 on a normal day), not the crew average', round(b, 2) = round(8 * hm, 2) and hm < cm);
  perform t.ok('day: work trades: shuttering costs 3 carpenters + 1 helper at their own rates', round(s, 2) = round(8 * (3 * cm + hm), 2));
  perform t.ok('day: work trades: the two lines add up to the report''s cost', round(s + b, 2) = round(tot, 2));
end $$;

-- 4.5: verify and approve in one signed step, one sign-off line
select t.login(t.id('td_eng'));
do $$ begin
  perform t.ok('day: one step: the engineer is offered verify and approve together', (public.get_report(t.id('d_r8')) -> 'can' ->> 'verify_approve')::boolean);
  perform public.review_report(t.id('d_r8'), 'verify_approve', t.sig(), 'All checked');
  perform t.ok('day: one step: approved, with one signed "verified and approved" line and no separate verify or approve line',
    (select status from public.reports where id = t.id('d_r8')) = 'approved'
    and (select count(*) from public.report_events where report_id = t.id('d_r8') and action = 'verify_approve' and signature is not null and comment = 'All checked') = 1
    and (select count(*) from public.report_events where report_id = t.id('d_r8') and action in ('verify', 'approve')) = 0);
end $$;
select t.fails('day: one step: it needs a signature', $q$ select public.review_report(t.id('d_r7'), 'verify_approve', '', '') $q$, 'SIGNATURE');
select t.logout();

-- build 4.5: who did what, on every report and summary
do $$ declare f jsonb; ids uuid[]; begin
  select array_agg(id) into ids from public.reports where site_id = t.id('td');
  f := private.crew_figures(ids, 'en');
  perform t.ok('4.5: every report row in an area report names its contractor',
    not exists (select 1 from jsonb_array_elements(f -> 'by_author') a, jsonb_array_elements(a -> 'reports') r where not r ? 'contractor'));
  perform t.ok('4.5: productivity by activity has one row per activity and contractor',
    jsonb_array_length(f -> 'by_activity') = (select count(distinct (w.activity_id, r.agency_id)) from public.report_work w join public.reports r on r.id = w.report_id where r.id = any (ids)));
  perform t.ok('4.5: an activity with no norm says so', not exists (select 1 from jsonb_array_elements(f -> 'by_activity') x where (x ->> 'no_norm')::boolean is distinct from (x -> 'target' = 'null'::jsonb)));
  perform t.ok('4.5: the contractor table in an area report has trades, man-hours and work',
    (f -> 'by_contractor' -> 0) ? 'trades' and (f -> 'by_contractor' -> 0) ? 'manhours' and (f -> 'by_contractor' -> 0) ? 'work');
end $$;
select t.login(t.id('td_pm'));
do $$ declare d jsonb; begin
  d := public.dashboard(t.id('td'), 'exec', jsonb_build_object('from', t.d(), 'to', t.d()));
  perform t.ok('4.5: dashboard activities say which contractors did them',
    not exists (select 1 from jsonb_array_elements(d -> 'by_activity') x where jsonb_array_length(x -> 'contractors') = 0));
  perform t.ok('4.5: dashboard lost time says which contractor and trade stood idle',
    jsonb_array_length(d -> 'idle') > 0 and not exists (select 1 from jsonb_array_elements(d -> 'idle') x where jsonb_array_length(x -> 'who') = 0));
end $$;
select t.logout();
