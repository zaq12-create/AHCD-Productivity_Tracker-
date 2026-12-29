-- build 5.2: the dashboard for project managers and executives, why extra man-hours were spent, and the alert before an
-- activity goes over its planned man-hours. Every figure is worked out by hand in the comments. Runs after rework.sql.
insert into public.locations (site_id, code, name, sort_order) values (t.id('td'), 'B1', 'Block 1', 11), (t.id('td'), 'B2', 'Block 2', 12);
insert into t.ids select 'bd_1', id from public.locations where site_id = t.id('td') and code = 'B1';
insert into t.ids select 'bd_2', id from public.locations where site_id = t.id('td') and code = 'B2';
insert into public.user_locations select t.id(u), t.id(l) from unnest(array['g_f', 'g_eng', 'rw_cm']) u, unnest(array['bd_1', 'bd_2']) l;
insert into public.activities (key, labels, unit, main_trade_key) values ('bd_slab', '{"en":"Board slab"}', 'm²', 'carpenter'), ('bd_steel', '{"en":"Board steel"}', 'kg', 'steel_fixer');
insert into t.ids select 'bd_slab', id from public.activities where key = 'bd_slab';
insert into t.ids select 'bd_steel', id from public.activities where key = 'bd_steel';
insert into public.activity_norms (site_id, activity_id, rate, effective_from) values (t.id('td'), t.id('bd_slab'), 1, t.d() - 30), (t.id('td'), t.id('bd_steel'), 10, t.d() - 30);
insert into public.activity_plans (site_id, activity_id, location_id, planned_qty) values (t.id('td'), t.id('bd_slab'), t.id('bd_1'), 100);
-- p_n carpenters work 8 hours, p_idle more wait 8 hours for material
create or replace function t.bd(p_key text, p_n int, p_idle int, p_q numeric, p_day int, p_x jsonb default '{}') returns void language plpgsql as $$ begin
  insert into t.ids values (p_key, (public.save_report(t.rep(gen_random_uuid(), t.id('bd_1'), 'L1', t.id('ag_asloob'), 8, 0,
    jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', p_n + p_idle)), jsonb_build_array(t.w('bd_slab', p_q, p_n)),
    case when p_idle > 0 then jsonb_build_array(jsonb_build_object('reason_id', t.id('ir_material'), 'trade_id', t.id('tr_carpenter'), 'workers', p_idle, 'hours', 8)) else '[]' end,
    jsonb_build_object('report_date', t.d() - 10 + p_day, 'remarks', 'Waiting for material') || p_x)) ->> 'id')::uuid); end $$;
create or replace function t.hs(p_act text, p_mode text default 'exec', f jsonb default '{}') returns jsonb language sql as $$
  select x from jsonb_array_elements(public.hours_split(t.id('td'), p_mode, f) -> 'activities') x where x ->> 'activity_id' = t.id(p_act)::text $$;
create or replace function t.alerts(p_who text) returns bigint language sql security definer as $$ select count(*) from public.notifications where user_id = t.id(p_who) and kind = 'over_plan' and data ->> 'activity' = 'Board slab' $$;
-- a carpenter's hour that day: 12, or 18 on a Friday
create or replace function t.carp(p_day int) returns numeric language sql as $$ select case when extract(isodow from t.d() - 10 + p_day) = 5 then 18 else 12 end $$;
grant execute on all functions in schema t to authenticated, anon;

-- who may see it, before anything else
select t.ok('5.2: starting ticks: the split for the CM, PM and executive; the alert for the CM and PM', (select array_agg(role || ':' || perm order by role, perm) from public.role_permissions
  where site_id = t.id('td') and allowed and perm in ('see_split', 'alert_over')) = array['executive:see_split', 'manager:alert_over', 'manager:see_split', 'project_manager:alert_over', 'project_manager:see_split']);
select t.login(t.id('g_eng'));
select t.fails('5.2: an engineer cannot open the split', $q$ select public.hours_split(t.id('td'), 'loc') $q$, 'NOT_ALLOWED_DASHBOARD');
select t.fails('5.2: nor the site dashboard', $q$ select public.site_board(t.id('td'), '{}') $q$, 'NOT_ALLOWED_EXEC');
select t.logout(); select t.login(t.id('rw_cm'));
select t.fails('5.2: a construction manager cannot ask for the whole site', $q$ select public.hours_split(t.id('td'), 'exec') $q$, 'NOT_ALLOWED_DASHBOARD');
select t.logout();

-- report 1: 5 men x 8 = 40 hours for 40 m² (as the norm), 1 man waits 8 hours. 60 m² left.
select t.login(t.id('g_f')); do $$ begin perform t.bd('b1', 5, 1, 40, 0); end $$; select t.logout();
select t.login(t.id('rw_pm'));
select t.ok('5.2: a report counts in the split only once approved', t.hs('bd_slab') is null);
select t.logout(); select t.login(t.id('g_eng'));
do $$ begin perform public.review_report(t.id('b1'), 'verify_approve', t.sig(), ''); end $$;
select t.logout(); select t.login(t.id('rw_pm'));
-- forecast: 48 spent + 60 left x 48 / 40 = 120, which is 20% over the 100 planned
select t.ok('5.2: should 40, worked 40, waiting 8, spent 48, heading for 120 of 100', t.hs('bd_slab') @> '{"done":40,"planned_h":100,"should":40,"worked":40,"rework":0,"waiting":8,"waiting_shared":0,"slower":0,"spent":48,"forecast_h":120,"over":true}');
select t.ok('5.2: the extra cost is 20 hours at the carpenter''s cost per hour', (t.hs('bd_slab') ->> 'extra_cost')::numeric = 20 * t.carp(0));
select t.ok('5.2: the same under its location', t.hs('bd_slab') -> 'locations' -> 0 @> '{"name":"Block 1","spent":48,"forecast_h":120,"over":true}');
select t.ok('5.2: the PM gets one alert, for the whole site', t.alerts('rw_pm') = 1 and (select count(*) = 1 from public.my_notifications() n, jsonb_array_elements(n -> 'items') i
  where i -> 'data' @> '{"activity":"Board slab","hours":120,"planned":100}' and i ->> 'location' is null));
select t.logout(); select t.login(t.id('rw_cm'));
select t.ok('5.2: the construction manager sees his own towers without cost', t.hs('bd_slab', 'loc') @> '{"spent":48,"over":true}' and public.hours_split(t.id('td'), 'loc')::text not like '%cost%');
select t.ok('5.2: and gets one alert for his tower, in hours only', t.alerts('rw_cm') = 1 and (select i ->> 'location' = 'Block 1' and not (i -> 'data')::text like '%cost%' from public.my_notifications() n, jsonb_array_elements(n -> 'items') i where i -> 'data' ->> 'activity' = 'Board slab'));
select t.logout();
select t.ok('5.2: nobody else gets it', t.alerts('rw_ex') = 0 and t.alerts('g_eng') = 0 and t.alerts('g_f') = 0);
select t.login(t.id('rw_pm'));
select t.ok('5.2: with one contractor picked there is no plan, so no warning', not t.hs('bd_slab', 'exec', jsonb_build_object('agency_id', t.id('ag_asloob'))) ? 'planned_h' and not (t.hs('bd_slab', 'exec', jsonb_build_object('agency_id', t.id('ag_asloob'))) ->> 'over')::boolean);
select t.ok('5.2: another location has none of it', t.hs('bd_slab', 'exec', jsonb_build_object('locations', jsonb_build_array(t.id('bd_2')))) is null);
select t.logout();

-- report 2: 16 hours for 10 m², all of it rework. Worked 56, good 40: still over, so no second alert
select t.login(t.id('g_f')); do $$ begin perform t.bd('b2', 2, 0, 10, 1); end $$; select t.logout();
select t.login(t.id('g_eng'));
do $$ begin perform public.mark_rework((select w.id from public.report_work w where w.report_id = t.id('b2')), '{"qty":10,"reason":"poor"}'); perform public.review_report(t.id('b2'), 'verify_approve', t.sig(), ''); end $$;
select t.logout(); select t.login(t.id('rw_ex'));
-- spent 40 + 16 + 8 = 64; forecast 64 + 60 x 64 / 40 = 160
select t.ok('5.2: rework is its own part: 40 should + 16 rework + 8 waiting + 0 slower = 64', t.hs('bd_slab') @> '{"done":40,"should":40,"worked":56,"rework":16,"waiting":8,"slower":0,"spent":64,"forecast_h":160}' and (t.hs('bd_slab') ->> 'rework_cost')::numeric = 16 * t.carp(1));
select t.logout();
select t.ok('5.2: the alert is not sent again while it stays over', t.alerts('rw_pm') = 1 and t.alerts('rw_cm') = 1);

-- report 3: 40 hours for 60 m²: faster than the norm. Done 100 in 104: under 5% over, so the alert is cleared
select t.login(t.id('g_f')); do $$ begin perform t.bd('b3', 5, 0, 60, 2); end $$; select t.logout();
select t.login(t.id('g_eng')); do $$ begin perform public.review_report(t.id('b3'), 'verify_approve', t.sig(), ''); end $$; select t.logout();
select t.login(t.id('rw_pm'));
select t.ok('5.2: faster than expected shows as less than nothing, and the warning goes', t.hs('bd_slab') @> '{"done":100,"should":100,"worked":96,"rework":16,"waiting":8,"slower":-20,"spent":104,"forecast_h":104,"over":false,"complete":true}');
select t.logout();
select t.ok('5.2: and what was over is forgotten', not exists (select 1 from public.over_plan_alerts where activity_id = t.id('bd_slab')));
-- the site's own percentage: at 3% the same 104 of 100 is over again; empty switches it off
update public.sites set over_plan_pct = 3 where id = t.id('td');
select private.check_over_plan(t.id('td'), array[t.id('bd_slab')]);
select t.ok('5.2: the percentage is a site setting', t.alerts('rw_pm') = 2 and t.alerts('rw_cm') = 2);
select t.login(t.id('rw_pm')); select t.ok('5.2: the dashboard uses it too', (t.hs('bd_slab') ->> 'over')::boolean); select t.logout();
update public.sites set over_plan_pct = null where id = t.id('td');
select t.login(t.id('rw_pm')); select t.ok('5.2: empty means no warning', not (t.hs('bd_slab') ->> 'over')::boolean); select t.logout();
update public.sites set over_plan_pct = 10 where id = t.id('td');

-- two activities in one report, and two men waiting: a steel fixer 8 hours (only the steel is his trade's work), a helper 8 hours (nobody's: shared 16 to 16)
select t.login(t.id('g_f'));
do $$ begin insert into t.ids values ('b4', (public.save_report(t.rep(gen_random_uuid(), t.id('bd_2'), 'L1', t.id('ag_asloob'), 8, 0,
  jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 2), jsonb_build_object('trade_id', t.id('tr_steel_fixer'), 'workers', 3), jsonb_build_object('trade_id', t.id('tr_helper'), 'workers', 1)),
  jsonb_build_array(t.w('bd_slab', 16, 2), t.w('bd_steel', 160, 2)),
  jsonb_build_array(jsonb_build_object('reason_id', t.id('ir_material'), 'trade_id', t.id('tr_steel_fixer'), 'workers', 1, 'hours', 8), jsonb_build_object('reason_id', t.id('ir_material'), 'trade_id', t.id('tr_helper'), 'workers', 1, 'hours', 8)),
  jsonb_build_object('report_date', t.d() - 7, 'remarks', 'Bars came late'))) ->> 'id')::uuid); end $$;
select t.logout(); select t.login(t.id('g_eng')); do $$ begin perform public.review_report(t.id('b4'), 'verify_approve', t.sig(), ''); end $$; select t.logout();
select t.login(t.id('rw_pm'));
select t.ok('5.2: idle hours go to the activity of that trade; hours that fit none are shared and say so',
  t.hs('bd_steel') @> '{"should":16,"worked":16,"waiting":12,"waiting_shared":4}' and t.hs('bd_slab', 'exec', jsonb_build_object('locations', jsonb_build_array(t.id('bd_2')))) @> '{"should":16,"waiting":4,"waiting_shared":4}');
select t.ok('5.2: with no plan the split still shows', not (t.hs('bd_steel') ->> 'over')::boolean and (t.hs('bd_steel') ->> 'spent')::numeric = 28);
select t.ok('5.2: every idle hour is in the split once', (select sum((x ->> 'waiting')::numeric) from jsonb_array_elements(public.hours_split(t.id('td'), 'exec', jsonb_build_object('locations', jsonb_build_array(t.id('bd_1'), t.id('bd_2')))) -> 'activities') x) = 24);

-- the day itself: Block 1 on the first day
select t.ok('5.2: one day at one place: the report, its foreman''s words, and the hours lost by whom', (select b @> '{"total":1,"reports":[{"location":"Block 1","remarks":"Waiting for material","workers":6,"lost":8}]}'
    and b -> 'lost' -> 0 @> '{"hours":8,"who":[{"location":"Block 1","hours":8}]}'
  from public.site_board(t.id('td'), jsonb_build_object('from', t.d() - 10, 'to', t.d() - 10, 'locations', jsonb_build_array(t.id('bd_1')))) b));
select t.ok('5.2: the contractor filter works on the reports', (public.site_board(t.id('td'), jsonb_build_object('from', t.d() - 10, 'to', t.d() - 10, 'locations', jsonb_build_array(t.id('bd_1')), 'agency_id', t.id('ag_fastbuild'))) ->> 'total')::int = 0);
select t.logout();

-- the ticks: switched off, it is gone
update public.role_permissions set allowed = false where site_id = t.id('td') and role = 'project_manager' and perm = 'see_split';
select t.login(t.id('rw_pm'));
select t.fails('5.2: without the tick the project manager does not get the split', $q$ select public.hours_split(t.id('td'), 'exec') $q$, 'NOT_ALLOWED_DASHBOARD');
select t.ok('5.2: the rest of the dashboard still opens', public.site_board(t.id('td'), jsonb_build_object('from', t.d(), 'to', t.d())) ? 'reports');
select t.fails('5.2: the list behind the alerts cannot be read', $q$ select * from public.over_plan_alerts $q$, 'permission denied');
select t.logout();
update public.role_permissions set allowed = true where site_id = t.id('td') and role = 'project_manager' and perm = 'see_split';
