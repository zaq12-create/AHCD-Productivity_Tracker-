-- build 5.3: "Clean up test data" takes everything a report left behind and nothing of the setup. Runs last: it empties site WF.
-- Every public table with something in it is either setup (must not change) or must end up empty for the site, so a table
-- added by a later build fails here until admin_cleanup covers it or it is named as setup.
create or replace function t.setup() returns text[] language sql immutable as $$ select array[
  'sites','profiles','site_members','locations','user_locations','location_floors','permission_keys','role_permissions','user_permissions',
  'trades','idle_reasons','activities','agencies','activity_norms','norm_proposals','app_settings','equipment_types','activity_plans','login_codes',
  'targets','labour_rates','sub_rates','plant_rates','activity_boq','site_stops','machines'] $$;
create table t.snap (phase text, tbl text, n bigint, h text);
create or replace function t.snap(p text) returns void language plpgsql security definer as $$ declare r record; begin
  for r in select tablename from pg_tables where schemaname = 'public' loop
    execute format('insert into t.snap select %L, %L, count(*), md5(coalesce(string_agg(x::text, ''|'' order by x::text), '''')) from public.%I x', p, r.tablename, r.tablename);
  end loop; end $$;
create or replace function t.files() returns text[] language sql security definer as $$ select coalesce(array_agg(split_part(name, '/', 3) order by name), '{}') from storage.objects where bucket_id = 'report-photos' $$;
do $$ declare v uuid; begin
  delete from storage.objects;
  select id into v from public.reports where site_id = t.id('wf') limit 1;
  insert into storage.objects (bucket_id, name) values
    ('report-photos', t.id('wf') || '/' || v || '/live.jpg'),
    ('report-photos', t.id('wf') || '/' || gen_random_uuid() || '/old.jpg'),
    ('report-photos', t.id('td') || '/' || gen_random_uuid() || '/othersite.jpg'),
    ('report-photos', gen_random_uuid() || '/' || gen_random_uuid() || '/gonesite.jpg'),
    ('report-photos', t.id('td') || '/' || (select id from public.reports where site_id = t.id('td') limit 1) || '/td.jpg');
  -- one deleted report still in the bin, with a file: it can be put back, so the file stays until the bin goes
  insert into public.deleted_reports (id, site_id, location_id, report_code, report_date, location, author_name, data)
    select 'aaaaaaaa-0000-4000-8000-000000000001', t.id('wf'), location_id, 'BIN-1', '2020-01-15', 'x', 'x', '{}' from public.reports where id = v;
  insert into storage.objects (bucket_id, name) values ('report-photos', t.id('wf') || '/aaaaaaaa-0000-4000-8000-000000000001/bin.jpg');
  insert into public.announcements (site_id, title) values (t.id('wf'), 'Test news');
  insert into public.over_plan_alerts (site_id, activity_id) values (t.id('wf'), t.id('act_shut')) on conflict do nothing;
  insert into public.notifications (user_id, site_id, kind, report_code, location, actor_name) values (t.id('mgr'), t.id('wf'), 'over_plan', '', '', '');
  if not exists (select 1 from public.qs_signoffs where site_id = t.id('wf')) then raise exception 'the test needs a QS statement on WF'; end if;
  if not exists (select 1 from public.plant_logs where site_id = t.id('wf')) or not exists (select 1 from public.plant_reports where site_id = t.id('wf')) then raise exception 'the test needs plant data on WF'; end if;
end $$;
select t.snap('before');
grant execute on all functions in schema t to authenticated, anon; grant select on t.snap to authenticated;
select t.login(t.id('mgr'));
select t.fails('5.3: only the main admin lists left-over files', $q$ select public.admin_left_files(t.id('wf')) $q$, 'MAIN_ADMIN_ONLY');
do $$ declare n integer; begin delete from storage.objects where name like '%/old.jpg'; get diagnostics n = row_count;
  perform t.ok('5.3: nobody else can remove a file', n = 0); end $$;
select t.logout();
select t.login(t.id('admin'));
do $$ declare c jsonb; n integer; begin
  delete from storage.objects where name like '%/live.jpg' or name like '%/bin.jpg'; get diagnostics n = row_count;
  perform t.ok('5.3: not even the main admin can remove the file of a report that exists or is in the bin', n = 0);
  c := public.admin_cleanup(t.id('wf'), '{"mode":"range","from":"2020-01-01","to":"2035-12-31","dry_run":true}', null);
  perform t.ok('5.3: the count names the QS statements and the files', (c ->> 'qs')::integer = (select count(*) from public.qs_signoffs where site_id = t.id('wf'))
    and (c ->> 'files')::integer = 4);
  perform t.ok('5.3: plant is counted only when ticked', c ->> 'plant_reports' = '0' and c ->> 'plant_logs' = '0'
    and (public.admin_cleanup(t.id('wf'), '{"mode":"all","plant":true,"dry_run":true}', null) ->> 'plant_logs')::integer = (select count(*) from public.plant_logs where site_id = t.id('wf')));
  c := public.admin_cleanup(t.id('wf'), '{"mode":"range","from":"2020-01-01","to":"2035-12-31"}', 'adminpass1');
end $$;
select t.logout();
do $$ begin
  perform t.ok('5.3: unticked, the plant reports and machine logs stay', exists (select 1 from public.plant_logs where site_id = t.id('wf')) and exists (select 1 from public.plant_reports where site_id = t.id('wf')));
  perform t.ok('5.3: the over-plan warnings go with the reports', not exists (select 1 from public.over_plan_alerts where site_id = t.id('wf')) and not exists (select 1 from public.notifications where site_id = t.id('wf') and kind = 'over_plan'));
  perform t.ok('5.3: between two dates keeps the announcements', exists (select 1 from public.announcements where site_id = t.id('wf')));
end $$;
select t.login(t.id('admin'));
do $$ declare f jsonb; begin
  f := public.admin_left_files(t.id('wf'));
  perform t.ok('5.3: after the clean-up its files are left over, another site''s are not touched', jsonb_array_length(f) = 4 and f::text not like '%td.jpg%' and f::text not like '%othersite%');
  delete from storage.objects where bucket_id = 'report-photos' and name in (select jsonb_array_elements_text(f));
  perform t.ok('5.3: the main admin can remove them', cardinality(t.files()) = 2);
  perform public.admin_cleanup(t.id('wf'), '{"mode":"all","plant":true}', 'adminpass1');
end $$;
select t.logout();
select t.snap('after');
do $$ declare r record; v_bad text := ''; n bigint; begin
  for r in select b.tbl, b.n, a.h is distinct from b.h changed from t.snap b join t.snap a on a.tbl = b.tbl and a.phase = 'after' where b.phase = 'before' loop
    if r.tbl = any (t.setup()) then if r.changed then v_bad := v_bad || ' changed:' || r.tbl; end if;
    elsif r.tbl <> 'admin_log' then
      if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = r.tbl and column_name = 'site_id') then
        execute format('select count(*) from public.%I where site_id = t.id(''wf'')', r.tbl) into n;
      elsif exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = r.tbl and column_name = 'report_id') then n := 0;   -- goes with its report (cascade)
      elsif r.tbl in ('rollup_events', 'plant_log_crew', 'plant_log_work') then n := 0;                                                                       -- goes with its parent (cascade)
      else n := 1; end if;
      if n > 0 then v_bad := v_bad || ' left:' || r.tbl; end if;
    end if;
  end loop;
  perform t.ok('5.3: start fresh leaves no trace of the reports and changes nothing of the setup', v_bad = '');
  if v_bad <> '' then raise notice 'clean-up:%', v_bad; end if;
  perform t.ok('5.3: another site keeps its reports', exists (select 1 from public.reports where site_id = t.id('td')));
end $$;
