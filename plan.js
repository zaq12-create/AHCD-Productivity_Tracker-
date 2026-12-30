/* AHCD Productivity Tracker, build 5.0: planned quantities (build 5.5: one activity's plan can be typed straight from a dashboard).
   The project manager (or anyone ticked "Set planned quantities") types the plan per activity: for the whole site,
   for a tower, or both. Tower quantities are shares of the site total and are never added on top of it. Foremen
   type only the quantity done; the database works out the % and whether each activity is on track.
   Loaded before app.js; it uses t(), esc(), rpc(), state ... from app.js only when a screen is opened. */
'use strict';

const canSeePlans = () => !!site() && (can('see_plans') || can('set_plans') || isAdmin());
const canSetPlans = () => !!site() && (can('set_plans') || isAdmin());
const planState = { site: null, tab: 'set', loc: null, find: '', empty: false, draft: {}, open: {}, board: null };
const planKey = (act, loc) => act + '|' + (loc || '');
// "20,000" copied from Excel is twenty thousand; sums such as 12*350 work too.
function planNumber(v){
  const s = String(v == null ? '' : v).trim();
  if(!s) return null;
  return evalSum(/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? s.replace(/,/g, '') : s);
}
const PLAN_CLS = { done: 'b-good', on_track: 'b-good', behind: 'b-bad', late: 'b-bad', stopped: 'b-warn', not_started: 'b-warn', no_date: 'b-none', sum: 'b-none' };
function planStatus(p){
  if(p.status === 'behind') return p.forecast ? t('plan_behind_n', { n: dayDiff(p.finish_date, p.forecast) }) : t('plan_behind');
  return t('plan_st_' + p.status);
}

/* ------------------------------------------------- progress: one block per activity */
function plansHtml(plans, filt, hideLoc){
  if(!plans.length) return '<p class="mute">' + esc(t('no_plans')) + '</p>';
  const today = todayStr();
  return '<div class="plans">' + plans.map((p) => {
    const cls = PLAN_CLS[p.status] || 'b-none', act = (state.data.activities || []).find((a) => a.id === p.activity_id);
    return '<div class="plan tap"' + tapAttr({ reg: { from: addDays(today, -60), to: today, location: p.location_id || '', extra: { activity_id: p.activity_id }, extraLabel: p.activity } }, p.activity) + '>' +
      '<div class="plan-h">' + picSpan('activity', act && act.key) + '<b>' + esc(p.activity) + '</b><span class="mute">' + (hideLoc ? '' : esc(p.location || t('whole_site'))) + '</span>' +
        (p.status === 'sum' ? '' : '<span class="badge ' + cls + '">' + esc(planStatus(p)) + '</span>') + '<b class="num">' + pct(p.pct) + '</b></div>' +
      '<div class="trk big"><i class="c-' + (cls === 'b-none' ? 'b-good' : cls) + '" style="width:' + Math.min(100, 100 * (+p.pct || 0)).toFixed(1) + '%"></i></div>' +
      '<div class="plan-f mute"><span><b class="num">' + num(p.done, 1) + '</b> / <span class="num">' + num(p.planned, 1) + '</span> ' + esc(p.unit) + ' ' + esc(t('checked_word')) + '</span>' +
        (+p.pending ? '<span>' + esc(t('pending_check', { n: num(p.pending, 1) })) + '</span>' : '') +
        (p.status === 'sum' ? '<span>' + esc(t('plan_sum')) + '</span>' : '') +
        (+p.per_day && !p.complete ? '<span>' + esc(t('plan_pace', { n: num(p.per_day, 1), u: p.unit })) + '</span>' : '') +
        (p.need_per_day != null ? '<span><b>' + esc(t('plan_need', { n: num(p.need_per_day, 1), u: p.unit })) + '</b></span>' : '') +
        (p.finish_date ? '<span>' + esc(t('planned_finish')) + ' <span class="num">' + esc(fmtDate(p.finish_date)) + '</span></span>' : '') +
        (p.forecast ? '<span>' + esc(t('forecast')) + ' <b class="num">' + esc(fmtDate(p.forecast)) + '</b></span>' : '') + '</div></div>';
  }).join('') + '</div>';
}

/* ------------------------------------------------- the screen */
async function renderPlan(){
  if(!canSeePlans()){ go('more'); return; }
  const st = planState;
  if(st.site !== state.siteId) Object.assign(st, { site: state.siteId, tab: 'set', loc: null, find: '', empty: false, draft: {}, open: {}, board: null });
  $('#view').innerHTML = '<button class="btn s noprint" data-go="more" style="margin-bottom:10px">← ' + esc(t('back')) + '</button>' +
    '<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px"><h1 style="font-size:20px">📐 ' + esc(t('planned_quantities')) + helpBtn('plan_how h_plans') + '</h1>' +
    (canSetPlans() ? '<button class="btn" id="plNew">+ ' + esc(t('plan_add_activity')) + '</button>' : '') + '</div><div id="planBody">' + skeleton() + '</div>';
  if($('#plNew')) $('#plNew').addEventListener('click', () => addActivityForm(planAdded));
  try{ st.board = await rpc('plan_board', { p_site: state.siteId }); }
  catch(e){ if($('#planBody')) $('#planBody').innerHTML = '<div class="card empty">' + esc(errText(e)) + '</div>'; return; }
  if(state.view === 'plan') planDraw();
}
// A new activity joins the list at once and its box is ready to type in.
async function planAdded(id){
  try{ await loadSite(); }catch(e){}
  Object.assign(planState, { tab: 'set', find: '', empty: false });
  if(state.view !== 'plan') return;
  planDraw();
  const box = $('#planBody [data-a="' + id + '"] [data-k=q]'); if(box){ box.scrollIntoView({ block: 'center' }); box.focus(); }
}
function planDraw(){
  const st = planState, setter = st.board.can_set, el = $('#planBody'); if(!el) return;
  el.innerHTML = (setter ? '<div class="seg" id="planTabs" role="group" style="margin-bottom:12px">' + [['set', 'plan_tab_set'], ['see', 'plan_tab_progress']].map(([k, l]) =>
    '<button type="button" data-t="' + k + '" aria-pressed="' + (st.tab === k) + '">' + esc(t(l)) + '</button>').join('') + '</div>' : '') + '<div id="planMain"></div>';
  if(setter) $('#planTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if(b){ st.tab = b.dataset.t; planDraw(); } });
  if(setter && st.tab === 'set') planSet(); else planSee();
}

/* ---------------- progress, place by place */
function planSee(){
  const b = planState.board, plans = b.plans, mine = state.data.locations.filter((l) => l.mine), acts = state.data.activities;
  const nm = (id) => { const a = acts.find((x) => x.id === id); return a ? L(a.labels, a.key) : ''; };
  let h = b.can_set ? '' : '<p class="mute" style="margin-top:0">' + esc(t('plan_read_only')) + '</p>';
  if(b.whole_site){
    const rows = plans.filter((p) => !p.location_id), has = new Set(rows.map((p) => p.activity_id)), sums = {};
    plans.filter((p) => p.location_id && !has.has(p.activity_id)).forEach((p) => {   // no site total typed: the planned towers added up
      const s = sums[p.activity_id] = sums[p.activity_id] || { activity_id: p.activity_id, activity: p.activity, unit: p.unit, planned: 0, done: 0, pending: 0, status: 'sum' };
      s.planned += +p.planned; s.done += +p.done; s.pending += +p.pending; s.pct = s.done / s.planned; s.complete = s.done >= s.planned; });
    const all = rows.concat(Object.values(sums));
    if(all.length) h += '<div class="card" data-place="site"><h2>' + esc(t('whole_site')) + '</h2>' + plansHtml(all, null, true) + '</div>';
  }
  mine.forEach((l) => {
    const rows = plans.filter((p) => p.location_id === l.id), un = b.unshared.filter((x) => x.location_id === l.id).map((x) => nm(x.activity_id)).filter(Boolean);
    if(!rows.length && (!un.length || b.whole_site)) return;
    h += '<div class="card" data-place="' + l.id + '"><h2>' + esc(l.name) + '</h2>' + (rows.length ? plansHtml(rows, null, true) : '') +
      (un.length ? '<p class="hint">' + esc(t('plan_unshared', { a: un.join(', ') })) + '</p>' : '') + '</div>';
  });
  $('#planMain').innerHTML = h.includes('data-place') ? h : h + '<div class="card empty">' + esc(t('no_plans')) + '</div>';
}

/* ---------------- typing the plan */
const planSaved = (act, loc) => planState.board.plans.find((p) => p.activity_id === act && (p.location_id || '') === (loc || ''));
function planCell(act, loc){
  const d = planState.draft[planKey(act, loc)], p = planSaved(act, loc);
  return d || { q: p ? String(+p.planned) : '', f: p && p.own_finish || '', s: p && p.start_date || '' };
}
const planQty = (act, loc) => { const n = planNumber(planCell(act, loc).q); return n > 0 ? n : 0; };
function planPut(act, loc, k, v){
  const key = planKey(act, loc), p = planSaved(act, loc), c = Object.assign({}, planCell(act, loc), { [k]: v });
  const same = p ? planNumber(c.q) === +p.planned && c.f === (p.own_finish || '') && c.s === (p.start_date || '') : !c.q.trim() && !c.f && !c.s;
  if(same) delete planState.draft[key]; else planState.draft[key] = c;
}
function planActs(){
  const acts = state.data.activities.map((a) => ({ id: a.id, key: a.key, name: L(a.labels, a.key), unit: a.unit }));
  planState.board.plans.forEach((p) => { if(!acts.some((a) => a.id === p.activity_id)) acts.push({ id: p.activity_id, key: '', name: p.activity, unit: p.unit }); });   // switched off, but still planned
  return acts;
}
function planPlaces(){
  const w = planState.board.whole_site;
  return (w ? [{ id: '', name: t('whole_site') }] : []).concat(state.data.locations.filter((l) => l.mine));
}
function planFacts(a){
  const st = planState, loc = st.loc, locs = state.data.locations;
  const total = st.board.whole_site ? planQty(a.id, '') : 0, shared = locs.reduce((n, l) => n + planQty(a.id, l.id), 0);
  const doneIn = (id) => (st.board.done.find((x) => x.activity_id === a.id && x.location_id === id) || { done: 0 }).done;
  const here = planQty(a.id, loc), sumOnly = !loc && !total && shared > 0;
  const saved = planSaved(a.id, loc);
  const done = saved && !loc ? +saved.done : loc ? +(saved ? saved.done : doneIn(loc)) : locs.reduce((n, l) => n + (!sumOnly || planQty(a.id, l.id) ? +doneIn(l.id) : 0), 0);
  const over = total > 0 && Math.round((shared - total) * 100) > 0;
  return { total, shared, here, sumOnly, done, over, planned: here > 0 || sumOnly };
}
function planNote(a){
  const x = planFacts(a), u = a.unit, n = (v) => num(v, 1), out = [];
  if(!planState.loc){
    if(x.total && x.shared) out.push(x.over ? '' : x.total - x.shared < 0.01 ? t('plan_all_shared') : t('plan_left', { n: n(x.total - x.shared), u }));
    else if(x.total) out.push(t('plan_none_shared')); else if(x.shared) out.push(t('plan_sum'));
  }else if(x.total && !x.over) out.push(t('plan_site_left', { t: n(x.total), n: n(x.total - x.shared), u }));
  if(+x.done) out.push(x.planned ? t('plan_done_pct', { n: n(x.done), u, p: pct(x.done / (x.here || x.shared)) }) : t('plan_done_noplan', { n: n(x.done), u }));
  else if(!x.planned) out.push(t('plan_not_yet'));
  return (!x.planned && +x.done ? '<span class="badge b-warn">' + esc(out.filter(Boolean).join(' · ')) + '</span>' : esc(out.filter(Boolean).join(' · '))) +
    (x.over ? '<div class="plan-over"><b class="err-t">' + esc(t('plan_over', { n: n(x.shared - x.total), u })) + '</b> <button type="button" class="btn s" data-fix="' + x.shared + '">' + esc(t('plan_raise', { n: n(x.shared) })) + '</button></div>' : '');
}
function planSet(){
  const st = planState, places = planPlaces();
  if(!places.length){ $('#planMain').innerHTML = '<div class="card empty">' + esc(t('no_plans')) + '</div>'; return; }
  if(st.loc == null || !places.some((p) => p.id === st.loc)) st.loc = places[0].id;
  $('#planMain').innerHTML = 
    '<div class="chips" id="planLocs" role="group" aria-label="' + esc(t('location')) + '" style="margin-bottom:10px">' + places.map((p) => '<button type="button" class="chip" data-l="' + p.id + '" aria-pressed="' + (p.id === st.loc) + '">' + esc(p.name) + '</button>').join('') + '</div>' +
    '<div class="row" style="margin-bottom:10px"><input type="search" id="planFind" class="grow" aria-label="' + esc(t('find_activity')) + '" placeholder="' + esc(t('find_activity')) + '" value="' + esc(st.find) + '"><button type="button" class="chip" id="planEmpty" aria-pressed="' + st.empty + '"></button></div>' +
    '<div class="card plan-list" id="planRows"></div><p class="err" id="planErr" role="alert"></p><div class="plan-save"><button class="btn p" id="planSave">' + esc(t('plan_save')) + '</button><button class="btn" id="planUndo">' + esc(t('plan_undo')) + '</button><span class="mute" id="planStat" role="status"></span></div>';
  const shown = () => { const q = st.find.trim().toLowerCase(); return planActs().filter((a) => (!q || a.name.toLowerCase().includes(q)) && (!st.empty || !planFacts(a).planned)); };
  const count = () => {
    $('#planEmpty').textContent = t('plan_empty_n', { n: planActs().filter((a) => !planFacts(a).planned).length });
    const n = Object.keys(st.draft).length; $('#planStat').textContent = n ? t('plan_unsaved', { n }) : ''; $('#planSave').disabled = !n; $('#planUndo').hidden = !n;
  };
  const rowHtml = (a) => { const c = planCell(a.id, st.loc), x = planFacts(a), id = 'pl' + a.id, off = c.q.trim() ? '' : ' disabled', where = places.find((p) => p.id === st.loc).name;
    return '<div class="plan-row" data-a="' + a.id + '"><div class="plan-n"><b>' + picSpan('activity', a.key) + esc(a.name) + '</b><div class="mute" data-note>' + planNote(a) + '</div></div>' +
      '<div class="plan-q"><label class="f" for="' + id + 'q">' + esc(t('quantity')) + ' (' + esc(a.unit) + ')</label><input id="' + id + 'q" data-k="q" inputmode="decimal" autocomplete="off" aria-label="' + esc(a.name + ', ' + where + ', ' + a.unit) + '" value="' + esc(c.q) + '" placeholder="' + (x.sumOnly ? num(x.shared, 1) : '') + '"></div>' +
      '<div class="plan-d"><label class="f" for="' + id + 'f">' + esc(t('planned_finish')) + '</label><input id="' + id + 'f" data-k="f" type="date" value="' + esc(c.f) + '"' + off + '></div>' +
      (c.s || st.open[a.id] ? '<div class="plan-d"><label class="f" for="' + id + 's">' + esc(t('count_from')) + helpBtn('h_count_from') + '</label><input id="' + id + 's" data-k="s" type="date" value="' + esc(c.s) + '"' + off + '></div>'
        : '<button type="button" class="btn s plan-more" data-more aria-label="' + esc(a.name + ': ' + t('count_from')) + '">⋯</button>') + '</div>'; };
  const rows = () => { const list = shown(); $('#planRows').innerHTML = list.length ? list.map(rowHtml).join('') : '<p class="mute">' + esc(t('plan_no_match')) + '</p>'; count(); };
  const refresh = (row) => { const a = planActs().find((x) => x.id === row.dataset.a), c = planCell(a.id, st.loc);
    $('[data-note]', row).innerHTML = planNote(a); $$('input[type=date]', row).forEach((i) => { i.disabled = !c.q.trim(); }); count(); };
  rows();
  $('#planLocs').addEventListener('click', (e) => { const b = e.target.closest('[data-l]'); if(!b) return; st.loc = b.dataset.l; $$('#planLocs [data-l]').forEach((x) => x.setAttribute('aria-pressed', x === b)); rows(); });
  $('#planFind').addEventListener('input', (e) => { st.find = e.target.value; rows(); });
  $('#planEmpty').addEventListener('click', (e) => { st.empty = !st.empty; e.currentTarget.setAttribute('aria-pressed', st.empty); rows(); });
  const R = $('#planRows');
  R.addEventListener('input', (e) => { const i = e.target.closest('[data-k]'); if(!i) return; const row = i.closest('[data-a]'); planPut(row.dataset.a, st.loc, i.dataset.k, i.value); refresh(row); });
  R.addEventListener('click', (e) => { const row = e.target.closest('[data-a]'); if(!row) return;
    const fx = e.target.closest('[data-fix]'); if(fx){ planPut(row.dataset.a, '', 'q', fx.dataset.fix); rows(); return; }
    if(e.target.closest('[data-more]')){ st.open[row.dataset.a] = true; rows(); const i = $('[data-a="' + row.dataset.a + '"] [data-k=s]', R); if(i) i.focus(); } });
  // A column copied from Excel fills the boxes downwards, in the order on the screen.
  R.addEventListener('paste', (e) => { const i = e.target.closest('[data-k=q]'); if(!i) return;
    const v = e.clipboardData.getData('text').replace(/(\r?\n)+$/, '').split(/\r?\n/); if(v.length < 2) return;
    e.preventDefault(); const ids = $$('[data-a]', R).map((r) => r.dataset.a), at = ids.indexOf(i.closest('[data-a]').dataset.a), fit = v.slice(0, ids.length - at);
    fit.forEach((x, k) => planPut(ids[at + k], st.loc, 'q', x.split('\t')[0].trim())); st.empty = false; $('#planEmpty').setAttribute('aria-pressed', false); rows();
    toast(t('plan_pasted', { n: fit.length }) + (v.length > fit.length ? ' ' + t('plan_paste_left', { n: v.length - fit.length }) : ''), 4000); });
  $('#planUndo').addEventListener('click', async () => { if(await confirmBox(t('plan_undo_q'), t('plan_undo'))){ st.draft = {}; rows(); } });
  $('#planSave').addEventListener('click', async () => {
    const er = $('#planErr'), btn = $('#planSave'), acts = planActs(), out = []; er.textContent = '';
    for(const [key, c] of Object.entries(st.draft)){
      const [act, loc] = key.split('|'), q = planNumber(c.q), a = acts.find((x) => x.id === act), l = state.data.locations.find((x) => x.id === loc);
      const bad = q != null && !(q > 0) ? 'plan_bad_qty' : q != null && c.f && c.s && c.f < c.s ? 'e_BAD_RANGE' : '';
      if(bad){ er.textContent = (a ? a.name : '') + ', ' + (l ? l.name : t('whole_site')) + ': ' + t(bad); return; }
      out.push({ activity_id: act, location_id: loc || null, planned_qty: q, finish_date: q == null ? null : c.f || null, start_date: q == null ? null : c.s || null });
    }
    if(!out.length) return;
    const gone = out.filter((x) => x.planned_qty == null).length;
    if(gone && !await confirmBox(t('plan_remove_q', { n: gone }), t('plan_save'))) return;
    btn.disabled = true;
    try{ await rpc('save_plans', { p_site: state.siteId, p: { rows: out } }); st.draft = {}; toast(t('plan_saved')); st.board = await rpc('plan_board', { p_site: state.siteId }); if(state.view === 'plan') planDraw(); }
    catch(x){ er.textContent = errText(x); btn.disabled = false; }
  });
}

/* ---------------- build 5.5: the plan of one activity, in a small window over the dashboard */
async function planForm(act, after){
  if(!canSetPlans()) return;
  let b; try{ b = await rpc('plan_board', { p_site: state.siteId }); }catch(e){ toast(errText(e)); return; }
  const a = state.data.activities.find((x) => x.id === act), old = b.plans.find((p) => p.activity_id === act), name = a ? L(a.labels, a.key) : old ? old.activity : '', unit = a ? a.unit : old ? old.unit : '';
  const places = (b.whole_site ? [{ id: '', name: t('whole_site') }] : []).concat(state.data.locations.filter((l) => l.mine));
  if(!places.length) return;
  const saved = (loc) => b.plans.find((p) => p.activity_id === act && (p.location_id || '') === loc);
  openModal(modalHead('📐 ' + esc(name)) + '<label class="f" for="pfLoc">' + esc(t('location')) + '</label><select id="pfLoc">' + places.map((p) => '<option value="' + p.id + '">' + esc(p.name) + '</option>').join('') + '</select>' +
    '<label class="f" for="pfQty" style="margin-top:12px">' + esc(t('planned_qty')) + ' (' + esc(unit) + ')</label><input id="pfQty" inputmode="decimal" autocomplete="off">' +
    '<label class="f" for="pfEnd" style="margin-top:12px">' + esc(t('planned_finish')) + ' (' + esc(t('optional')) + ')</label><input id="pfEnd" type="date">' +
    '<p class="hint" id="pfNote"></p><p class="err" id="pfErr" role="alert"></p><div class="row"><button type="button" class="btn p grow" id="pfSave">' + esc(t('save')) + '</button><button type="button" class="btn grow" id="pfAll">' + esc(t('plan_all')) + '</button></div>', (box, close) => {
    const loc = $('#pfLoc', box), q = $('#pfQty', box), end = $('#pfEnd', box);
    const fill = () => { const p = saved(loc.value), done = p ? +p.done : loc.value ? +((b.done.find((x) => x.activity_id === act && x.location_id === loc.value) || {}).done || 0) : b.done.filter((x) => x.activity_id === act).reduce((n, x) => n + +x.done, 0);
      q.value = p ? String(+p.planned) : ''; end.value = p && p.own_finish || ''; $('#pfNote', box).textContent = done ? t('pf_done', { n: num(done, 1), u: unit }) : ''; };
    loc.addEventListener('change', fill); fill(); q.focus();
    $('#pfAll', box).addEventListener('click', () => { close(); planState.tab = 'set'; go('plan'); });
    $('#pfSave', box).addEventListener('click', async (e) => {
      const n = planNumber(q.value), p = saved(loc.value), er = $('#pfErr', box), btn = e.currentTarget; er.textContent = '';
      if(!(n > 0)){ er.textContent = t('plan_bad_qty'); q.focus(); return; }
      if(end.value && p && p.start_date && end.value < p.start_date){ er.textContent = t('e_BAD_RANGE'); return; }
      btn.disabled = true;
      try{ await rpc('save_plans', { p_site: state.siteId, p: { rows: [{ activity_id: act, location_id: loc.value || null, planned_qty: n, finish_date: end.value || null, start_date: p && p.start_date || null }] } }); close(); toast(t('plan_saved')); if(after) after(); }
      catch(x){ er.textContent = errText(x); btn.disabled = false; }
    });
  });
}
