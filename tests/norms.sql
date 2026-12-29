-- build 5.6: norms by crew and day. Runs after board.sql, on the worked-out day's site (td).
create or replace function t.crew(variadic p text[]) returns jsonb language sql as $$   -- key, workers, key, workers ...
  select jsonb_agg(jsonb_build_object('trade_id', (select id from public.trades where key = p[i * 2 - 1] order by site_id nulls first limit 1), 'workers', p[i * 2]::int) order by i) from generate_series(1, array_length(p, 1) / 2) i $$;
grant execute on function t.crew(text[]) to public;
select t.logout();
do $$ declare v uuid; begin insert into public.activities (site_id, key, labels, unit) values (t.id('wf'), 'n56', '{"en":"Block laying"}', 'm²') returning id into v; insert into t.ids values ('n56', v); end $$;

select t.login(t.id('admin'));
do $$ declare a jsonb; begin
  perform public.propose_norm(t.id('wf'), jsonb_build_object('activity_id', t.id('n56'), 'crew', t.crew('mason', '1', 'helper', '2'), 'hours', 10, 'quantity', 20, 'unit', 'blocks', 'from', current_date - 20));
  select x into a from jsonb_array_elements(public.site_data(t.id('wf')) -> 'activities') x where (x ->> 'id')::uuid = t.id('n56');
  perform t.ok('5.6: 1 mason + 2 helpers, 10 h, 20 blocks = 1.5 man-hours a block', round(1 / (a ->> 'rate')::numeric, 4) = 1.5 and a ->> 'unit' = 'blocks');
  perform t.ok('5.6: the crew, hours and quantity are kept as they were typed', a -> 'norms' -> 0 -> 'crew' -> 0 ->> 'key' = 'mason' and (a -> 'norms' -> 0 -> 'crew' -> 1 ->> 'workers')::int = 2
    and (a -> 'norms' -> 0 ->> 'hours')::numeric = 10 and (a -> 'norms' -> 0 ->> 'quantity')::numeric = 20);
end $$;
select t.fails('5.6: a norm needs a crew', $q$ select public.propose_norm(t.id('wf'), jsonb_build_object('activity_id', t.id('n56'), 'crew', '[]'::jsonb, 'hours', 10, 'quantity', 20)) $q$, 'CREW_NEEDED');
select t.fails('5.6: hours above 0', $q$ select public.propose_norm(t.id('wf'), jsonb_build_object('activity_id', t.id('n56'), 'crew', t.crew('mason', '1'), 'hours', 0, 'quantity', 20)) $q$, 'NORM_HOURS');
select t.fails('5.6: a quantity above 0', $q$ select public.propose_norm(t.id('wf'), jsonb_build_object('activity_id', t.id('n56'), 'crew', t.crew('mason', '1'), 'hours', 8, 'quantity', '')) $q$, 'NORM_QUANTITY');
do $$ begin
  perform public.propose_norm(t.id('wf'), jsonb_build_object('activity_id', t.id('n56'), 'crew', t.crew('mason', '1', 'mason', '1') || '[{"labels":{"en":"Block cutter"},"workers":1}]'::jsonb, 'hours', 8, 'quantity', 12, 'from', current_date - 2));
  perform t.ok('5.6: a trade typed by name joins the site''s list; the same trade twice is one line', exists (select 1 from public.trades where key = 'block_cutter' and site_id = t.id('wf'))
    and exists (select 1 from public.activity_norms where activity_id = t.id('n56') and jsonb_array_length(crew) = 2 and rate = 0.5));
end $$;

select t.login(t.id('eng'));
do $$ declare v uuid; begin
  v := public.propose_norm(t.id('wf'), jsonb_build_object('activity_id', t.id('n56'), 'crew', t.crew('mason', '1', 'helper', '1'), 'hours', 8, 'quantity', 10, 'unit', 'kg', 'reason', 'Tight area'));
  insert into t.ids values ('n56p', v);
  perform t.ok('5.6: an engineer proposes a crew; the norm and the unit stay until it is approved', (select unit from public.activities where id = t.id('n56')) = 'blocks'
    and (select count(*) from public.activity_norms where activity_id = t.id('n56')) = 2 and (select rate from public.norm_proposals where id = v) = 0.625);
end $$;
select t.fails('5.6: an engineer cannot add a trade this way', $q$ select public.respond_norm(t.id('n56p'), '{"action":"counter","note":"other crew","hours":8,"quantity":9,"crew":[{"labels":{"en":"Brand new trade"},"workers":1}]}') $q$, 'NOT_ALLOWED_NORMS');
select t.fails('5.6: an engineer cannot switch an activity off', $q$ select public.save_norm_activity(t.id('wf'), t.id('n56'), '{"active":false}') $q$, 'NOT_ALLOWED_NORMS');
do $$ begin perform public.respond_norm(t.id('n56p'), jsonb_build_object('action', 'counter', 'note', 'Two helpers', 'crew', t.crew('mason', '1', 'helper', '2'), 'hours', 8, 'quantity', 12)); end $$;

select t.login(t.id('admin'));
do $$ declare i jsonb; begin
  select x into i from jsonb_array_elements(public.norm_proposals(t.id('wf')) -> 'items') x where (x ->> 'id')::uuid = t.id('n56p');
  perform t.ok('5.6: the answer carries its crew', (i ->> 'quantity')::numeric = 12 and i -> 'crew' -> 1 ->> 'key' = 'helper' and i -> 'thread' -> 0 -> 'crew' -> 0 -> 'labels' ->> 'en' = 'Mason');
  perform public.respond_norm(t.id('n56p'), jsonb_build_object('action', 'approve', 'from', current_date));
  perform t.ok('5.6: approving as it stands puts that crew in force', exists (select 1 from public.activity_norms where activity_id = t.id('n56') and effective_from = current_date and rate = 0.5 and hours = 8 and jsonb_array_length(crew) = 2));
  perform public.set_norm(t.id('wf'), t.id('n56'), 0.4, current_date, 'by rate');
  perform t.ok('5.6: a norm set as a rate only has no crew', exists (select 1 from public.activity_norms where activity_id = t.id('n56') and effective_from = current_date and rate = 0.4 and crew is null and hours is null));
  perform public.save_norm_activity(t.id('wf'), t.id('n56'), '{"active":false}');
  perform t.ok('5.6: an activity that is not used leaves the lists and can come back', not exists (select 1 from jsonb_array_elements(public.site_data(t.id('wf')) -> 'activities') x where (x ->> 'id')::uuid = t.id('n56'))
    and exists (select 1 from jsonb_array_elements(public.norm_proposals(t.id('wf')) -> 'off') x where (x ->> 'id')::uuid = t.id('n56')));
  perform public.save_norm_activity(t.id('wf'), t.id('n56'), '{"active":true,"labels":{"en":"Block walls"}}');
  perform t.ok('5.6: and can be renamed', (select active and labels ->> 'en' = 'Block walls' from public.activities where id = t.id('n56')));
end $$;
select t.fails('5.6: the unit is fixed once reports use it', $q$ select public.propose_norm(t.id('wf'), jsonb_build_object('activity_id', t.id('act_shut'), 'crew', t.crew('carpenter', '1'), 'hours', 8, 'quantity', 5, 'unit', 'nos')) $q$, 'UNIT_IN_USE');
do $$ declare v uuid; begin
  v := public.add_activity(t.id('wf'), jsonb_build_object('labels', '{"en":"Lift lining"}'::jsonb, 'unit', 'nos', 'crew', t.crew('carpenter', '1', 'helper', '1'), 'hours', 10, 'quantity', 5));
  perform t.ok('5.6: a new activity with its crew; the first trade is its main trade', (select main_trade_key from public.activities where id = v) = 'carpenter' and (select rate from public.activity_norms where activity_id = v) = 0.25);
end $$;
-- a report shows the norm's crew that was in force on its day
select t.logout();
do $$ declare v uuid; r uuid; s uuid; begin
  select rw.report_id, rw.activity_id, rp.site_id into r, v, s from public.report_work rw join public.reports rp on rp.id = rw.report_id where rp.site_id = t.id('td') limit 1;
  delete from public.activity_norms where activity_id = v;
  insert into public.activity_norms (site_id, activity_id, rate, effective_from, crew, hours, quantity) values (s, v, 0.5, '2000-01-01', t.crew('carpenter', '1', 'helper', '1'), 8, 8), (s, v, 0.5, '2100-01-01', t.crew('mason', '9'), 8, 36);
  insert into t.ids values ('n56r', r), ('n56v', v);
end $$;
select t.login(t.id('admin'));
select t.ok('5.6: a report carries the crew of the norm in force on its day', (select x -> 'norm_crew' -> 0 ->> 'key' = 'carpenter' and jsonb_array_length(x -> 'norm_crew') = 2 from jsonb_array_elements(public.get_report(t.id('n56r')) -> 'work') x where (x ->> 'activity_id')::uuid = t.id('n56v') limit 1));
select t.logout();
select t.login(t.id('f1'));
select t.fails('5.6: a foreman cannot reach the helpers behind it', $q$ select private.norm_basis(t.id('wf'), '{}', true) $q$, 'permission denied');
select t.logout();
