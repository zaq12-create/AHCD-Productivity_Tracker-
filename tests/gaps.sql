-- build 4.8: a foreman can always send; the gaps are listed, his quantities count, the report stays out of efficiency
-- until the engineer completes it, and only then can it be approved. And the company report. Runs after test_day.sql.
insert into public.locations (site_id, code, name, sort_order) values (t.id('td'), 'GP', 'Tower G', 9);
insert into t.ids select 'td_gp', id from public.locations where site_id = t.id('td') and code = 'GP';
do $$ declare r record; v uuid; begin
  for r in select * from (values ('g_f', 'Foreman Gap', 'super_foreman'), ('g_f2', 'Foreman Other', 'super_foreman'), ('g_eng', 'Engineer Gap', 'engineer')) x(n, fname, role) loop
    insert into auth.users (email) values (r.n || '@td.local') returning id into v;
    insert into t.ids values (r.n, v);
    insert into public.profiles (id, full_name, login_id, role) values (v, r.fname, r.n, r.role);
    insert into public.site_members (site_id, user_id) values (t.id('td'), v);
    insert into public.user_locations values (v, t.id('td_gp'));
  end loop;
end $$;
create or replace function t.g(p_client uuid, p_work jsonb, p_extra jsonb default '{}') returns jsonb language sql as $$
  select t.rep(p_client, t.id('td_gp'), 'L1', t.id('ag_asloob'), 8, 0, jsonb_build_array(jsonb_build_object('trade_id', t.id('tr_carpenter'), 'workers', 10)), p_work, '[]',
               jsonb_build_object('report_date', t.d() + 1) || p_extra) $$;
create or replace function t.w(p_act text, p_q numeric, p_w integer, p_h numeric default 8) returns jsonb language sql as $$
  select jsonb_build_object('activity_id', t.id(p_act), 'quantity', p_q, 'workers', p_w, 'hours', p_h) $$;
create or replace function t.eff() returns numeric language sql as $$
  select (public.labour_report(t.id('td'), t.d() + 1, t.d() + 1) -> 'totals' ->> 'eff')::numeric $$;
create or replace function t.act(p text) returns jsonb language sql as $$
  select x from jsonb_array_elements(public.labour_report(t.id('td'), t.d() + 1, t.d() + 1) -> 'activities') x where x ->> 'key' = p $$;
grant execute on all functions in schema t to authenticated, anon;
insert into t.ids values ('ga', gen_random_uuid()), ('gb', gen_random_uuid());

select t.login(t.id('g_f'));
do $$ declare a jsonb; b jsonb; begin
  a := public.save_report(t.g(t.id('ga'), jsonb_build_array(t.w('ac_shuttering', 36, 10))));
  perform t.ok('4.8: a full report has no gaps', a -> 'gaps' = '[]');
  b := public.save_report(t.g(t.id('gb'), jsonb_build_array(t.w('ac_shuttering', null, 4), t.w('ac_rebar', 600, 6)), '{"floor":"L2"}'));
  perform t.ok('4.8: a foreman sends without knowing one quantity', b ->> 'status' = 'submitted' and jsonb_array_length(b -> 'gaps') = 1
    and b -> 'gaps' -> 0 @> jsonb_build_object('code', 'quantity', 'line', 1, 'activity_id', t.id('ac_shuttering')));
  insert into t.ids values ('gb_id', (b ->> 'id')::uuid), ('ga_id', (a ->> 'id')::uuid);
end $$;
select t.fails('4.8: still refused: no workers', $q$ select public.save_report(t.g(gen_random_uuid(), '[]', '{"labour":[]}')) $q$, 'NO_WORKERS');
select t.fails('4.8: still refused: not signed', $q$ select public.save_report(t.g(gen_random_uuid(), '[]') - 'signature') $q$, 'SIGNATURE_NEEDED');
select t.fails('4.8: still refused: a location not his', $q$ select public.save_report(t.g(gen_random_uuid(), '[]', jsonb_build_object('location_id', t.id('td_ta')))) $q$, 'LOCATION_NOT_YOURS');
select t.gap('4.8: no work line at all: sent, the hours are listed', $q$ select public.save_report(t.g(gen_random_uuid(), '[]')) $q$, 'hours_short');
select t.gap('4.8: no workers on a line: sent', $q$ select public.save_report(t.g(gen_random_uuid(), jsonb_build_array(t.w('ac_shuttering', 5, null)))) $q$, 'workers');
select t.gap('4.8: an idle line with nothing filled in: sent', $q$ select public.save_report(t.g(gen_random_uuid(), jsonb_build_array(t.w('ac_shuttering', 5, 10)),
  jsonb_build_object('idle', jsonb_build_array(jsonb_build_object('reason_id', t.id('ir_material'), 'trade_id', null, 'workers', 0, 'hours', null))))) $q$, 'idle');
do $$ declare v jsonb; r public.reports; begin
  begin
    v := public.save_report(t.g(gen_random_uuid(), jsonb_build_array(t.w('ac_shuttering', null, null, 99) || '{"trades":[{"trade_id":null,"workers":3}]}'),
      jsonb_build_object('late', jsonb_build_array(jsonb_build_object('trade_id', null, 'workers', 50, 'hours', 40)),
        'idle', jsonb_build_array(jsonb_build_object('reason_id', null, 'trade_id', t.id('tr_helper'), 'workers', 4000, 'hours', 90)))));
    select * into r from public.reports where id = (v ->> 'id')::uuid;
    perform t.ok('4.8: a report wrong in every part still goes through, kept as sent, lost time never above what the crew worked',
      r.incomplete and r.sent_as -> 'idle' -> 0 ->> 'workers' = '4000' and r.sent_as -> 'late' -> 0 ->> 'hours' = '40' and r.paid_mh = 80
      and (select sum(workers * hours) from public.report_idle where report_id = r.id) <= 280 and (select quantity is null and workers = 0 from public.report_work where report_id = r.id));
    raise exception 'UNDO';
  exception when others then if sqlerrm <> 'UNDO' then perform t.ok('4.8: a report wrong in every part still goes through (got: ' || sqlerrm || ')', false); end if; end;
end $$;
select t.ok('4.8: the foreman sees what is open and cannot complete it as a checker', (public.get_report(t.id('gb_id')) -> 'can' ->> 'complete') = 'false' and jsonb_array_length(public.get_report(t.id('gb_id')) -> 'report' -> 'gaps') = 1);
select t.fails('4.8: a foreman cannot open the company report', $q$ select public.labour_report(t.id('td'), t.d(), t.d()) $q$, 'NOT_ALLOWED_DASHBOARD');
select t.logout(); select t.login(t.id('g_f2'));
select t.fails('4.8: another foreman cannot complete it', $q$ select public.save_report(t.g(t.id('gb'), jsonb_build_array(t.w('ac_shuttering', 16, 4), t.w('ac_rebar', 600, 6)))) $q$, 'NOT_YOUR_REPORT');
select t.logout();

select t.login(t.id('g_eng'));
select t.ok('4.8: the incomplete report is out of efficiency (36 of 40 m² = 90%)', t.eff() = 0.9);
select t.ok('4.8: but its quantity and its people count', (t.act('rebar') ->> 'quantity')::numeric = 600 and (t.act('rebar') ->> 'open_qty')::numeric = 600 and not (t.act('rebar') ->> 'no_norm')::boolean
  and (public.labour_report(t.id('td'), t.d() + 1, t.d() + 1) -> 'totals' ->> 'workers')::int = 20);
select t.ok('4.8: the same in the summary: 90%, and the activity is not shown as having no norm',
  (public.period_summary(t.id('td'), t.d() + 1, t.d() + 1) -> 'now' -> 'totals' ->> 'eff')::numeric = 0.9
  and not exists (select 1 from jsonb_array_elements(public.period_summary(t.id('td'), t.d() + 1, t.d() + 1) -> 'now' -> 'by_activity') x where (x ->> 'no_norm')::boolean));
select t.ok('4.8: it is listed to follow up', public.labour_report(t.id('td'), t.d() + 1, t.d() + 1) -> 'incomplete' -> 0 ->> 'id' = t.id('gb_id')::text);
select t.ok('4.8: the register counts the gaps and can filter on them', (public.list_reports(t.id('td'), '{"gaps":true}') ->> 'total')::int = 1 and (public.list_reports(t.id('td'), '{"gaps":true}') -> 'rows' -> 0 ->> 'gaps')::int = 1);
select t.ok('4.8: the engineer may complete it, not approve it yet', (public.get_report(t.id('gb_id')) -> 'can') @> '{"complete":true,"verify":false,"approve":false,"verify_approve":false,"return":true}');
select t.fails('4.8: approving with gaps is refused', $q$ select public.review_report(t.id('gb_id'), 'verify_approve', t.sig(), '') $q$, 'REPORT_INCOMPLETE');
select t.fails('4.8: verifying with gaps is refused', $q$ select public.review_report(t.id('gb_id'), 'verify', '', '') $q$, 'REPORT_INCOMPLETE');
select t.fails('4.8: the engineer must complete all of it', $q$ select public.save_report(t.g(t.id('gb'), jsonb_build_array(t.w('ac_shuttering', null, 4), t.w('ac_rebar', 600, 6)))) $q$, 'WORK_LINE_INCOMPLETE');
select t.fails('4.8: a full report is not the engineer''s to change', $q$ select public.save_report(t.g(t.id('ga'), jsonb_build_array(t.w('ac_shuttering', 99, 10)))) $q$, 'NOT_YOUR_REPORT');
select t.fails('4.8: no photo on it before he completes it', $q$ select public.add_attachment(t.id('gb_id'), t.id('td') || '/' || t.id('gb_id') || '/' || gen_random_uuid() || '.jpg') $q$, 'NOT_ALLOWED_PHOTO');
select t.fails('4.8: an engineer''s own report keeps the full checks (nobody else would complete it)', $q$ select public.save_report(t.g(gen_random_uuid(), jsonb_build_array(t.w('ac_shuttering', null, 10)))) $q$, 'WORK_LINE_INCOMPLETE');
do $$ declare v jsonb; begin
  v := public.save_report(t.g(t.id('gb'), jsonb_build_array(t.w('ac_shuttering', 16, 4), t.w('ac_rebar', 600, 6)), '{"floor":"L2","complete":true}') - 'signature');
  perform t.ok('4.8: the engineer completes it: still the foreman''s report, still to be approved, on the record',
    v ->> 'status' = 'submitted' and v ->> 'action' = 'complete' and (select r.author_id = t.id('g_f') and r.gaps = '[]' and not r.incomplete and r.sent_as is not null from public.reports r where r.id = t.id('gb_id'))
    and exists (select 1 from public.report_events where report_id = t.id('gb_id') and action = 'complete' and actor_id = t.id('g_eng')));
end $$;
select t.fails('4.8: completing it twice is refused', $q$ select public.save_report(t.g(t.id('gb'), jsonb_build_array(t.w('ac_shuttering', 17, 4), t.w('ac_rebar', 600, 6)), '{"complete":true}')) $q$, 'WRONG_STATUS');
do $$ begin perform public.add_attachment(t.id('gb_id'), t.id('td') || '/' || t.id('gb_id') || '/' || gen_random_uuid() || '.jpg'); perform t.ok('4.8: whoever completed it can add the photo', true); end $$;
select t.ok('4.8: now it is in the efficiency: (72 + 32 + 24) of 160 hours = 80%', t.eff() = 0.8 and t.act('rebar') -> 'open_qty' = 'null');
select t.ok('4.8: each worker per day is quantity by people (52 m² by 14)', (t.act('shuttering') ->> 'per_worker')::numeric = 3.71);
do $$ begin perform public.review_report(t.id('gb_id'), 'verify_approve', t.sig(), ''); perform t.ok('4.8: and it can be approved', (select status from public.reports where id = t.id('gb_id')) = 'approved'); end $$;
select t.logout();
-- a subcontractor's report is not direct labour
select t.login(t.id('g_f'));
do $$ begin perform public.save_report(t.g(gen_random_uuid(), jsonb_build_array(t.w('ac_shuttering', 10, 10)), jsonb_build_object('agency_id', t.id('ag_fastbuild'), 'floor', 'L3'))); end $$;
select t.logout(); select t.login(t.id('g_eng'));
select t.ok('4.8: subcontractors are left out of the company report', (public.labour_report(t.id('td'), t.d() + 1, t.d() + 1) -> 'totals' ->> 'reports')::int = 2);
select t.fails('4.8: only direct labour until the site setting is on', $q$ select public.labour_report(t.id('td'), t.d() + 1, t.d() + 1, 'sub') $q$, 'NOT_ALLOWED');
select t.logout();
update public.sites set report_all_labour = true where id = t.id('td');
select t.login(t.id('g_eng'));
select t.ok('4.8: with the setting on: subcontractors alone, or everyone', (public.labour_report(t.id('td'), t.d() + 1, t.d() + 1, 'sub') -> 'totals' ->> 'reports')::int = 1
  and (public.labour_report(t.id('td'), t.d() + 1, t.d() + 1, 'all') -> 'totals' ->> 'reports')::int = 3);
select t.ok('4.8: one subcontractor alone, and every company side by side',
  (public.labour_report(t.id('td'), t.d() + 1, t.d() + 1, 'direct', t.id('ag_fastbuild'))) @> '{"agency":"Fast Build","totals":{"reports":1,"workers":10}}'
  and (select count(*) = 2 and bool_or(x ->> 'name' = 'Asloob' and x ->> 'eff' = '0.8000') from jsonb_array_elements(public.labour_report(t.id('td'), t.d() + 1, t.d() + 1, 'all') -> 'by_contractor') x)
  and jsonb_array_length(public.labour_report(t.id('td'), t.d() + 1, t.d() + 1) -> 'contractors') = 3);
select t.ok('4.8: a whole month is compared with the month before', public.labour_report(t.id('td'), '2026-03-01', '2026-03-31') -> 'before' ->> 'from' = '2026-02-01');
select t.logout();
-- the cost and summary figures with an incomplete report among them
select t.login(t.id('g_f'));
do $$ declare v jsonb; begin v := public.save_report(t.g(gen_random_uuid(), jsonb_build_array(t.w('ac_shuttering', null, 10)), '{"floor":"L4"}')); insert into t.ids values ('gc_id', (v ->> 'id')::uuid); end $$;
select t.logout();
do $$ begin
  perform t.ok('4.8: figures and costs still open with an incomplete report',
    (select count(*) from private.work_costs(array[t.id('gc_id')])) = 0 and (select count(*) from private.report_costs(array[t.id('gc_id')])) = 1 and private.crew_figures(array[t.id('gc_id')], 'en') is not null);
end $$;
