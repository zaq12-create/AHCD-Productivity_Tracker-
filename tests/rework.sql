-- build 5.1: rework, marked by the engineer. 20 m² planned; 20 done, 10 of them redone: 30 m² of work, 20 of 20 done. Runs after gaps.sql.
insert into public.locations (site_id, code, name, sort_order) values (t.id('td'), 'RW', 'Tower R', 10);
insert into t.ids select 'rw_loc', id from public.locations where site_id = t.id('td') and code = 'RW';
insert into public.user_locations values (t.id('g_f'), t.id('rw_loc')), (t.id('g_eng'), t.id('rw_loc'));
do $$ declare r record; v uuid; begin
  for r in select * from (values ('rw_pm', 'PM Rework', 'project_manager'), ('rw_ex', 'Exec Rework', 'executive'), ('rw_cm', 'CM Rework', 'manager')) x(n, fname, role) loop
    insert into auth.users (email) values (r.n || '@td.local') returning id into v;
    insert into t.ids values (r.n, v);
    insert into public.profiles (id, full_name, login_id, role) values (v, r.fname, r.n, r.role);
    insert into public.site_members (site_id, user_id) values (t.id('td'), v);
  end loop;
  insert into public.user_locations values (t.id('rw_cm'), t.id('rw_loc'));
end $$;
-- a new activity whose norm is 1 m² per man-hour
insert into public.activities (key, labels, unit, main_trade_key) values ('rw_block', '{"en":"Rework block"}', 'm²', 'carpenter');
insert into t.ids select 'rw_act', id from public.activities where key = 'rw_block';
insert into public.activity_norms (site_id, activity_id, rate, effective_from) values (t.id('td'), t.id('rw_act'), 1, t.d() - 30);
insert into public.activity_plans (site_id, activity_id, location_id, planned_qty) values (t.id('td'), t.id('rw_act'), t.id('rw_loc'), 20);
-- n men x 8 hours, all on one line
create or replace function t.r(p_n int, p_q numeric, p_day int, p_x jsonb default '{}') returns jsonb language sql as $$
  select t.rep(gen_random_uuid(), t.id('rw_loc'), 'L3', t.id('ag_asloob'), 8, 0, jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', p_n)),
    jsonb_build_array(t.w('rw_act', p_q, p_n)), '[]', jsonb_build_object('report_date', t.d() - 10 + p_day) || p_x) $$;
create or replace function t.line(p text) returns uuid language sql security definer as $$ select id from public.report_work where report_id = t.id(p) and activity_id = t.id('rw_act') $$;
create or replace function t.rs(p jsonb default '{}') returns jsonb language sql as $$
  select x from jsonb_array_elements(public.rework_summary(t.id('td'), jsonb_build_object('locations', jsonb_build_array(t.id('rw_loc'))) || p) -> 'to_date') x where x ->> 'key' = 'rw_block' $$;
grant execute on all functions in schema t to authenticated, anon;

select t.login(t.id('g_f'));
do $$ begin
  insert into t.ids values ('rw1', (public.save_report(t.r(3, 20, 0)) ->> 'id')::uuid);
  insert into t.ids values ('rw2', (public.save_report(t.r(2, 10, 1)) ->> 'id')::uuid);
end $$;
select t.fails('5.1: a foreman cannot mark rework', $q$ select public.mark_rework(t.line('rw2'), '{"qty":10}') $q$, 'NOT_ALLOWED');
select t.fails('5.1: nor list the earlier work', $q$ select public.rework_choices(t.line('rw2')) $q$, 'NOT_ALLOWED');
select t.fails('5.1: nor see the rework figures', $q$ select public.rework_summary(t.id('td')) $q$, 'NOT_ALLOWED_DASHBOARD');
select t.logout(); select t.login(t.id('g_eng'));
do $$ begin perform public.review_report(t.id('rw1'), 'verify_approve', t.sig(), ''); end $$;
select t.fails('5.1: an approved report cannot be marked any more', $q$ select public.mark_rework(t.line('rw1'), '{"qty":5}') $q$, 'NOT_ALLOWED');
select t.ok('5.1: the engineer gets a hint once the planned quantity was already done', (public.get_report(t.id('rw2')) -> 'work' -> 0 ->> 'rework_hint')::boolean and (public.get_report(t.id('rw2')) -> 'can' ->> 'rework')::boolean);
select t.ok('5.1: the earlier work is offered, not the report itself', (select jsonb_array_length(c) = 1 and c -> 0 ->> 'id' = t.id('rw1')::text and (c -> 0 ->> 'quantity')::numeric = 20 from public.rework_choices(t.line('rw2')) c));
select t.fails('5.1: more rework than the line has is refused', $q$ select public.mark_rework(t.line('rw2'), '{"qty":10.5}') $q$, 'REWORK_QTY');
select t.fails('5.1: a report that is not earlier work here cannot be linked', $q$ select public.mark_rework(t.line('rw2'), jsonb_build_object('qty', 10, 'of', t.id('ga_id'))) $q$, 'NOT_FOUND');
do $$ begin perform public.mark_rework(t.line('rw2'), jsonb_build_object('qty', 10, 'of', t.id('rw1'), 'reason', 'poor')); end $$;
select t.ok('5.1: the line shows what it redoes and who said so', public.get_report(t.id('rw2')) -> 'work' -> 0 -> 'rework' @> jsonb_build_object('qty', 10, 'reason', 'poor', 'by', 'Engineer Gap', 'first', jsonb_build_object('quantity', 20, 'floor', 'L3')));
do $$ begin perform public.mark_rework(t.line('rw2'), '{"qty":""}'); end $$;
select t.ok('5.1: and can be undone', public.get_report(t.id('rw2')) -> 'work' -> 0 -> 'rework' = 'null');
do $$ begin perform public.mark_rework(t.line('rw2'), jsonb_build_object('qty', 10, 'of', t.id('rw1'), 'reason', 'poor'));
  perform public.review_report(t.id('rw2'), 'return', '', 'Fix the remarks'); end $$;
select t.logout(); select t.login(t.id('g_f'));
do $$ begin perform public.save_report(t.r(2, 10, 1) || jsonb_build_object('client_id', (select client_id from public.reports where id = t.id('rw2')), 'remarks', 'Fixed')); end $$;
select t.logout(); select t.login(t.id('g_eng'));
select t.ok('5.1: the mark is kept when the foreman sends the report again', (public.get_report(t.id('rw2')) -> 'work' -> 0 -> 'rework' ->> 'of') = t.id('rw1')::text);
do $$ begin perform public.review_report(t.id('rw2'), 'verify_approve', t.sig(), ''); end $$;
select t.ok('5.1: efficiency counts all 30 m² (10 m² in 16 hours = 62.5%)', (public.get_report(t.id('rw2')) ->> 'eff')::numeric = 0.625);
select t.ok('5.1: an engineer sees the hours, not the cost', t.rs() ? 'rework_mh' and not t.rs() ? 'rework_cost' and not t.rs() ? 'spent_cost' and not t.rs() ? 'no_rate_mh' and public.rework_summary(t.id('td'))::text not like '%cost"%');
select t.logout(); select t.login(t.id('rw_cm'));
select t.ok('5.1: nor does a construction manager', not t.rs() ? 'rework_cost');
select t.logout();
select t.ok('5.1: progress stays at 20 of 20', (select (x ->> 'done')::numeric = 20 and x ->> 'status' = 'done' from jsonb_array_elements(private.plan_progress(t.id('td'), array[t.id('rw_loc')], 'en')) x where x ->> 'activity_id' = t.id('rw_act')::text));

select t.login(t.id('rw_pm'));
-- 24 + 16 = 40 hours spent; 20 good m² at 1 per hour = 20; 20 over: 16 rework, 4 slower than the norm
select t.ok('5.1: should have taken, spent, over, and the rework inside it', t.rs() @> '{"planned":20,"plan_mh":20,"all_qty":30,"good_qty":20,"rework_qty":10,"should_mh":20,"spent_mh":40,"over_mh":20,"rework_mh":16,"other_mh":4}');
select t.ok('5.1: the same per location and per contractor', t.rs() -> 'locations' -> 0 @> '{"name":"Tower R","rework_mh":16,"over_mh":20,"planned":20}' and t.rs() -> 'contractors' -> 0 @> '{"name":"Asloob","rework_mh":16,"spent_mh":40}');
select t.ok('5.1: the rework cost is 16 hours at the carpenter''s own rate', (t.rs() ->> 'rework_cost')::numeric > 0 and (t.rs() ->> 'no_rate_mh')::numeric = 0
  and (t.rs() ->> 'rework_cost')::numeric = (select (x ->> 'cost')::numeric from jsonb_array_elements(public.cost_summary(t.id('td'), jsonb_build_object('from', t.d() - 9, 'to', t.d() - 9, 'locations', jsonb_build_array(t.id('rw_loc')))) -> 'by_activity') x where x ->> 'label' = 'Rework block'));
select t.ok('5.1: and the cost of all the hours spent is there too', (t.rs() ->> 'spent_cost')::numeric > (t.rs() ->> 'rework_cost')::numeric
  and (t.rs() ->> 'spent_cost')::numeric = (select (x ->> 'cost')::numeric from jsonb_array_elements(public.cost_summary(t.id('td'), jsonb_build_object('from', t.d() - 10, 'to', t.d() - 9, 'locations', jsonb_build_array(t.id('rw_loc')))) -> 'by_activity') x where x ->> 'label' = 'Rework block') and (t.rs() ->> 'spent_no_rate_mh')::numeric = 0);
select t.ok('5.1: the chosen dates list only their rework', (select x -> 'period' -> 0 @> '{"rework_mh":16,"spent_mh":16,"share":1,"reason":"poor"}' and jsonb_array_length(x -> 'items') = 1
    from public.rework_summary(t.id('td'), jsonb_build_object('from', t.d() - 9, 'to', t.d() - 9, 'locations', jsonb_build_array(t.id('rw_loc')))) x)
  and public.rework_summary(t.id('td'), jsonb_build_object('from', t.d() - 10, 'to', t.d() - 10, 'locations', jsonb_build_array(t.id('rw_loc')))) -> 'period' = '[]');
select t.ok('5.1: another contractor has none of it; one contractor has no plan', t.rs(jsonb_build_object('agency_id', t.id('ag_fastbuild'))) is null and not t.rs(jsonb_build_object('agency_id', t.id('ag_asloob'))) ? 'planned');
select t.ok('5.1: the shift and trade filters work on the chosen dates', public.rework_summary(t.id('td'), '{"shift":"night"}') -> 'period' = '[]'
  and jsonb_array_length(public.rework_summary(t.id('td'), jsonb_build_object('trade_id', t.id('tr_carpenter'))) -> 'period') = 1 and public.rework_summary(t.id('td'), jsonb_build_object('trade_id', t.id('tr_helper'))) -> 'period' = '[]');
select t.logout(); select t.login(t.id('rw_ex'));
select t.ok('5.1: an executive sees the same figures with the cost', t.rs() @> '{"spent_mh":40,"rework_mh":16}' and (t.rs() ->> 'rework_cost')::numeric > 0);
select t.logout();

-- part of a line, older work, a contractor without a unit rate, a missing norm
select t.login(t.id('g_f'));
do $$ begin insert into t.ids values ('rw3', (public.save_report(t.r(4, 16, 2, jsonb_build_object('agency_id', t.id('ag_fastbuild')))) ->> 'id')::uuid); end $$;
select t.logout(); select t.login(t.id('g_eng'));
do $$ begin perform public.mark_rework(t.line('rw3'), '{"qty":4}'); perform public.review_report(t.id('rw3'), 'verify_approve', t.sig(), ''); end $$;
select t.ok('5.1: part of a line: 4 of 16 m² is 8 of 32 hours, and the first work can be from before the app', t.rs() @> '{"rework_qty":14,"good_qty":32,"rework_mh":24,"spent_mh":72}' and public.get_report(t.id('rw3')) -> 'work' -> 0 -> 'rework' -> 'of' = 'null');
select t.logout(); select t.login(t.id('rw_pm'));
select t.ok('5.1: a subcontractor''s hours show without a unit rate, and the cost says how many hours it lacks', (t.rs() ->> 'no_rate_mh')::numeric = 8 and (t.rs() ->> 'spent_no_rate_mh')::numeric = 32
  and (select x @> '{"rework_mh":8,"no_rate_mh":8,"rework_cost":0,"kind":"sub"}' from jsonb_array_elements(t.rs() -> 'contractors') x where x ->> 'name' = 'Fast Build'));
select t.logout();
delete from public.activity_norms where activity_id = t.id('rw_act');
select t.login(t.id('rw_pm'));
select t.ok('5.1: with no norm only spent and rework show', t.rs() ? 'spent_mh' and t.rs() ? 'rework_mh' and t.rs() ? 'planned' and not t.rs() ? 'should_mh' and not t.rs() ? 'plan_mh' and not t.rs() ? 'over_mh');
select t.logout();
-- his own crew report counts as approved when sent; he can mark it until it is in a daily report
select t.login(t.id('g_eng'));
do $$ begin insert into t.ids values ('rw4', (public.save_report(t.r(2, 6, 3)) ->> 'id')::uuid);
  perform public.mark_rework(t.line('rw4'), jsonb_build_object('qty', 6, 'of', t.id('rw1'))); perform t.ok('5.1: an engineer marks rework on his own crew report', true); end $$;
select t.logout();
-- a trade without a labour rate, and a plan that counts from a later day
insert into public.trades (key, labels) values ('rw_trade', '{"en":"Rework trade"}');
insert into t.ids select 'rw_trade', id from public.trades where key = 'rw_trade';
select t.login(t.id('g_eng'));
do $$ begin insert into t.ids values ('rw5', (public.save_report(t.r(1, 5, 4, jsonb_build_object('labour', jsonb_build_array(jsonb_build_object('trade_id', t.id('rw_trade'), 'workers', 1))))) ->> 'id')::uuid);
  perform public.mark_rework(t.line('rw5'), jsonb_build_object('qty', 5, 'of', t.id('rw1'))); end $$;
select t.logout();
update public.activity_plans set start_date = t.d() - 6 where activity_id = t.id('rw_act');
select t.login(t.id('rw_pm'));
select t.ok('5.1: work before the plan''s "count from" date is left out, and hours without a labour rate are named, not costed',
  t.rs() @> '{"all_qty":5,"good_qty":0,"spent_mh":8,"rework_mh":8,"rework_cost":0,"no_rate_mh":8}');
select t.logout();
