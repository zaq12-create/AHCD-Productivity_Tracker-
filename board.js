/* AHCD Productivity Tracker, build 5.2 (new look 5.5): the dashboard for project managers and executives (the whole site).
   Pick a day or a period and see everything from it: the main figures, what needs attention, each location, the work,
   the hours lost, the rework and what the foremen wrote. "Planned works" always runs up to today.
   build 5.5: the main figures and what needs attention are open; every other part folds (see foldFix in app.js).
   Every company is one choice in the Contractor filter, so a subcontractor added in Admin needs nothing new here.
   Loaded before app.js; it uses t(), esc(), rpc(), state ... from app.js only when the screen is opened. */
'use strict';

const BOARD_PAGE = 8;
let boardRun = 0;
const boardTag = () => (lang === 'en' ? 'en-GB' : lang) + '-u-nu-latn-ca-gregory';
const boardDay = (d, o) => new Date(d + 'T12:00:00Z').toLocaleDateString(boardTag(), Object.assign({ timeZone: 'UTC' }, o));
const boardLong = (d) => boardDay(d, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const boardShort = (d) => boardDay(d, { day: 'numeric', month: 'short' });
const effChip = (e, txt) => '<span class="badge ' + effClass(e) + '"><span class="num">' + esc(e == null ? txt || '–' : pct(e)) + '</span></span>';

function boardState(){
  const key = state.siteId + ':exec';
  if(!dashState.exec || dashState.exec.key !== key) dashState.exec = { key, range: 'yesterday', locations: [], approved_only: false };
  return dashState.exec;
}
function boardTitle(f, from, to){
  if(from === to) return boardLong(from);
  if(f.range === 'month') return t('bd_month_to_date', { m: boardDay(from, { month: 'long', year: 'numeric' }) });
  return boardDay(from, { day: 'numeric', month: 'long' }) + ' – ' + boardDay(to, { day: 'numeric', month: 'long', year: 'numeric' });
}
// The period to compare with: last week, the month before, or as many days before. One day: the database finds the last day with reports.
function boardPrev(f, from, to){
  if(from === to || f.range === 'ptd') return [null, null];
  if(f.range === 'month'){ const end = addDays(from, -1); return [end.slice(0, 8) + '01', end]; }
  if(f.range === 'week') return [addDays(from, -7), addDays(from, -1)];
  return [addDays(from, -(dayDiff(from, to) + 1)), addDays(from, -1)];
}

// quiet: new figures came in while somebody is reading. The page keeps its place, its filters and the reports already opened.
async function renderBoard(quiet){
  if(!can('exec_dashboard')){ go('reg'); return; }
  const f = boardState(), d = state.data, locs = d.locations || [], today = todayStr(), [from, to] = rangeDates(f), one = from === to;
  const shown = $$('#bdReps .bd-rep').length;
  quiet = !!quiet && !!$('#bdTitle') && $('#bdTitle').textContent === boardTitle(f, from, to);
  if(quiet && $('#dashBody .skel')) return;   // it is loading already
  const run = ++boardRun;
  const focus = document.activeElement && document.activeElement.id;
  const opt = (arr, sel, lab, all) => '<option value="">' + esc(all) + '</option>' + arr.map((x) => '<option value="' + x.id + '"' + (x.id === sel ? ' selected' : '') + '>' + esc(lab(x)) + '</option>').join('');
  const sel = (id, label, html) => '<div><label class="f" for="' + id + '">' + esc(label) + '</label><select id="' + id + '">' + html + '</select></div>';
  const companies = (d.agencies || []).filter((a) => a.kind !== 'plant');
  const filtered = !!(f.locations.length || f.trade_id || f.activity_id || f.agency_id || f.shift || f.approved_only);
  if(!quiet) $('#view').innerHTML = '<div class="bd">' +
    '<div class="bd-head"><div><p class="mute">' + esc(t('nav_dashboard')) + ' · <bdi>' + esc(siteSettings().project_name || site().name) + '</bdi></p><h1 id="bdTitle"><bdi>' + esc(boardTitle(f, from, to)) + '</bdi></h1></div>' +
      (one ? '<div class="row noprint"><button class="btn" type="button" id="bdPrev">' + esc(t('bd_day_before')) + '</button><button class="btn" type="button" id="bdNext"' + (from >= today ? ' disabled' : '') + '>' + esc(t('bd_day_after')) + '</button></div>' : '') + '</div>' +
    '<div class="bd-tabs noprint" id="bdRange" role="group" aria-label="' + esc(t('period')) + '">' + [['today', t('today')], ['yesterday', t('yesterday')], ['week', t('this_week')], ['month', t('this_month')], ['ptd', t('bd_whole_project')], ['custom', t('bd_choose_dates')]]
      .map(([k, n]) => '<button type="button" id="bdR_' + k + '" data-r="' + k + '" aria-pressed="' + (f.range === k) + '">' + esc(n) + '</button>').join('') + '</div>' +
    '<div class="card fbox noprint" data-fold="bdFilters"><h2>' + esc(t('filters')) + ' <small>' + esc([(locs.find((x) => x.id === f.locations[0]) || {}).name].concat([[d.trades, f.trade_id], [d.activities, f.activity_id]].map(([l, id]) => { const x = l.find((y) => y.id === id); return x && L(x.labels, x.key); }), (companies.find((x) => x.id === f.agency_id) || {}).name, f.shift && t(f.shift), f.approved_only && t('approved_only')).filter(Boolean).join(', ') || t('all')) + '</small></h2><div class="bd-filters" id="dFilters">' +
      (f.range === 'custom' ? '<div><label class="f" for="fFrom">' + esc(t('from')) + '</label><input type="date" id="fFrom" max="' + today + '" value="' + esc(from) + '"></div><div><label class="f" for="fTo">' + esc(t('to')) + '</label><input type="date" id="fTo" max="' + today + '" value="' + esc(to) + '"></div>' : '') +
      (locs.length > 1 ? sel('fLocs', t('location'), opt(locs, f.locations[0], (x) => x.name, t('all_locations'))) : '') +
      sel('fTrade', t('trade'), opt(d.trades, f.trade_id, (x) => L(x.labels, x.key), t('all'))) +
      sel('fAct', t('activity'), opt(d.activities, f.activity_id, (x) => L(x.labels, x.key), t('all'))) +
      (companies.length > 1 ? sel('fAg', t('agency'), opt(companies, f.agency_id, (x) => x.name + (x.kind ? ' (' + t('kind_' + x.kind) + ')' : ''), t('all'))) : '') +
      sel('fShift', t('shift'), '<option value="">' + esc(t('all')) + '</option>' + ['day', 'night'].map((k) => '<option value="' + k + '"' + (f.shift === k ? ' selected' : '') + '>' + esc(t(k)) + '</option>').join('')) +
      sel('fAppr', t('reports'), '<option value="">' + esc(t('all')) + '</option><option value="1"' + (f.approved_only ? ' selected' : '') + '>' + esc(t('approved_only')) + '</option>') +
      (filtered ? '<button class="btn d" type="button" id="bdClear">' + esc(t('bd_clear')) + '</button>' : '') + '</div></div>' +
    '<div id="dashBody" aria-live="polite">' + skeleton() + '</div></div>';
  if(!quiet && focus && /^(bd|f[A-Z])/.test(focus) && $('#' + focus)) $('#' + focus).focus({ preventScroll: true });

  const set = (o) => { Object.assign(f, o); renderBoard(); };
  const day = (x) => set(x === today ? { range: 'today' } : x === addDays(today, -1) ? { range: 'yesterday' } : { range: 'day', from: x, to: x });
  if(!quiet) boardControls(f, from, to, today, set, day);

  const filt = { from, to, locations: f.locations, trade_id: f.trade_id, activity_id: f.activity_id, agency_id: f.agency_id, shift: f.shift, approved_only: f.approved_only };
  const [pf, pt] = boardPrev(f, from, to), bf = Object.assign({ prev_from: pf, prev_to: pt }, filt);
  let r, b, h;
  try{
    [r, b, h] = await Promise.all([rpc('dashboard', { p_site: state.siteId, p_mode: 'exec', f: filt }),
      rpc('site_board', { p_site: state.siteId, f: bf, p_offset: 0, p_limit: Math.max(BOARD_PAGE, quiet ? shown : 0) }), boardHours(filt, 'exec')]);
  }catch(e){ if(!quiet && run === boardRun && state.view === 'exec') $('#dashBody').innerHTML = '<div class="card empty">' + esc(errText(e)) + '</div>'; return; }
  if(run !== boardRun || state.view !== 'exec') return;
  if(r.first_report && f.firstReport !== r.first_report){ f.firstReport = r.first_report; if(f.range === 'ptd'){ renderBoard(); return; } }
  dashState.exec.last = { r, filt };
  const body = $('#dashBody').cloneNode(false), y = window.scrollY;   // a new element, so a quiet refresh leaves no old listeners behind
  body.innerHTML = boardHtml(r, b, h, filt, f, filtered);
  $('#dashBody').replaceWith(body);
  if(quiet && window.scrollY !== y) window.scrollTo(0, y);
  boardBind(r, b, filt, bf, day, set);
}

function boardControls(f, from, to, today, set, day){
  if($('#bdPrev')) $('#bdPrev').addEventListener('click', () => day(addDays(from, -1)));
  if($('#bdNext')) $('#bdNext').addEventListener('click', () => { if(from < today) day(addDays(from, 1)); });
  $('#bdRange').addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if(!b) return;
    set(b.dataset.r === 'custom' ? { range: 'custom', from, to } : { range: b.dataset.r }); });
  ['fFrom', 'fTo'].forEach((id) => { const el = $('#' + id); if(el) el.addEventListener('change', () => { const a = $('#fFrom').value, b = $('#fTo').value; if(a && b) set(a <= b ? { from: a, to: b } : { from: b, to: a }); }); });
  if($('#fLocs')) $('#fLocs').addEventListener('change', (e) => set({ locations: e.target.value ? [e.target.value] : [] }));
  [['fTrade', 'trade_id'], ['fAct', 'activity_id'], ['fAg', 'agency_id'], ['fShift', 'shift']].forEach(([id, k]) => { const el = $('#' + id); if(el) el.addEventListener('change', (e) => set({ [k]: e.target.value || null })); });
  $('#fAppr').addEventListener('change', (e) => set({ approved_only: !!e.target.value }));
  if($('#bdClear')) $('#bdClear').addEventListener('click', () => set({ locations: [], trade_id: null, activity_id: null, agency_id: null, shift: null, approved_only: false }));
}

/* ------------------------------------------------------------- the page */
function boardHtml(r, b, h, filt, f, filtered){
  const one = filt.from === filt.to, k = r.kpi || {}, some = b.total > 0;
  return printHead(t('exec_dashboard'), esc(boardTitle(f, filt.from, filt.to))) +
    (some ? boardFigures(k, b, one, f) + keyLine() :
      '<p class="bd-none" role="status">' + esc(b.day_off ? t('bd_day_off', { d: boardDay(filt.from, { weekday: 'long' }) }) : filtered ? t('bd_no_match') : t('bd_no_reports')) + '</p>') +
    (some || !b.day_off ? boardAttention(r, b, one, filt, f) : '') + stopsCardHtml(r.stops) + (some && !one ? boardTrend(r, k) : '') +
    progressHtml(r.plans || [], h, b.months, { loc: filt.locations[0], act: filt.activity_id, trade: filt.trade_id, agency: filt.agency_id }) +
    (some ? boardPlaces(r, b, one) + boardWork(r, one) + '<div class="bd-two">' + boardLost(b) + boardTrades(r, one) + '</div>' + boardRework(h) +
      '<section class="card" id="bdReports" data-fold="bdReports"><h2>' + esc(t('bd_foremen')) + ' <small>' + esc(t('reports_count', { n: num(b.total) })) + '</small></h2><div class="bd-reps" id="bdReps">' + b.reports.map((x) => boardReport(x, one)).join('') + '</div>' + boardMore(b.total - b.reports.length) + '</section>' : '') +
    '<div class="row noprint bd-foot"><button class="btn grow" id="dDl">📤 ' + esc(t('share')) + '</button><button class="btn grow" id="dDaily">📋 ' + esc(t('summary')) + '</button>' +
      (can('loc_dashboard') ? '<button class="btn grow" id="bdOther">' + esc(t('bd_other_figures')) + '</button>' : '') +
      (state.sites.length > 1 && (can('all_sites') || can('exec_dashboard')) ? '<button class="btn grow" id="dAll">🌐 ' + esc(t('all_sites')) + '</button>' : '') + '</div>';
}
function boardFigures(k, b, one, f){
  const missing = b.follow.missing.reduce((n, x) => n + +x.n, 0), bef = b.before;
  const before = bef && bef.eff != null ? t('bd_before', { d: one ? boardDay(bef.from, { weekday: 'long', day: 'numeric', month: 'short' }) : f.range === 'month' ? boardDay(bef.from, { month: 'long' }) : f.range === 'week' ? t('bd_last_week') : boardShort(bef.from) + ' – ' + boardShort(bef.to), n: pct(bef.eff) }) : '';
  const fig = (name, v, sub, go, to, help) => '<div class="kpi tap"' + tapAttr(to, name) + '><span>' + esc(name) + (help ? helpBtn(help) : '') + '</span><b class="num">' + v + '</b><small>' + esc(sub) + '</small>' + goTo(go) + '</div>';
  return '<section class="kpis bd-figs" aria-label="' + esc(t('bd_main_figures')) + '"><div class="kpi hero tap lv-' + effClass(k.eff) + '"' + tapAttr({ scroll: 'dActs' }, t('k_eff')) + '><span>' + esc(t('k_eff')) + helpBtn('h_n_eff') + '</span>' + effBig(k.eff, 'bdEff') + '<small>' +
      esc(k.eff == null ? t('bd_no_eff') : t('of_expected') + '. ' + before) + '</small>' + goTo('go_work') + '</div>' +
    fig(t(one ? 'workers' : 'workers_a_day'), num(k.workers / Math.max(1, one ? 1 : b.days)), one ? t('bd_on_site') : t('bd_avg_days', { n: num(b.days) }), 'go_trade', { scroll: 'bdTrades' }) +
    fig(t('k_manhours'), num(k.manhours), t(f.activity_id ? 'bd_reports_with_work' : 'bd_worked_and_idle'), 'go_loc', { scroll: 'bdPlacesBox' }) +
    fig(t('hours_lost'), num(k.lost_hours), f.activity_id ? t('bd_reports_with_work') : t('lost_of_all', { n: +k.manhours ? pct(k.lost_hours / k.manhours) : '–' }), 'go_why', { scroll: 'dIdle' }, 'h_lost') +
    fig(t('reports'), num(b.total), !b.plain ? t('bd_match') : one ? t('bd_places_sent', { n: num(k.location_days), m: num(k.expected) }) : missing ? t('bd_n_missing', { n: num(missing) }) : t('bd_none_missing'), 'go_read', { scroll: 'bdReports' }) + '</section>';
}
function boardTrend(r, k){
  const pts = r.trend || []; if(!pts.length) return '';
  const wk = !!k.weekly;
  return '<section class="card" data-fold="bdTrend"><h2>' + esc(t('eff_trend')) + ' <small>' + esc(t(wk ? 'by_week' : 'by_day')) + '</small></h2><div class="scroll"><div class="bd-trend" style="min-width:' + pts.length * 46 + 'px">' +
    pts.map((p) => '<button type="button" data-day="' + p.d + '"' + (wk ? ' data-week="1"' : '') + ' aria-label="' + esc(boardLong(p.d) + ': ' + pct(p.eff)) + '" title="' + esc(boardLong(p.d)) + '"><b class="num">' + pct(p.eff) + '</b><i class="t-' + effClass(p.eff) + '" style="height:' + Math.max(4, Math.round(Math.min(p.eff || 0, 1.5) * 110)) + 'px"></i><span>' + esc(boardShort(p.d)) + '</span></button>').join('') +
    '</div></div><p class="hint noprint">' + esc(t(wk ? 'bd_press_week' : 'bd_press_day')) + '</p></section>';
}
function boardAttention(r, b, one, filt, f){
  const w = b.follow, rows = [], show = (id, name) => id && !filt.locations.length ? '<button type="button" class="lk noprint" data-loc="' + id + '">' + esc(t('bd_show', { l: name })) + '</button>' : '';
  const open = (id) => id ? '<button type="button" class="lk noprint" data-rep="' + id + '">' + esc(t('bd_open_report')) + '</button>' : '';
  const add = (name, text, btn, cls = 'a-warn') => rows.push('<li class="' + cls + '"><span><b>' + esc(name) + '</b>: ' + text + '</span>' + btn + '</li>');
  w.missing.forEach((x) => { const who = one ? (r.missing_people || []).filter((p) => p.location === x.name).map((p) => p.name).join(', ') : '';
    add(x.name, esc(one ? t(filt.from === todayStr() ? 'bd_no_report_yet' : 'bd_no_report') + (who ? ' (' + who + ')' : '') : t('bd_days_missing', { n: num(x.n) })), show(x.id, x.name), 'a-bad'); });
  w.returned.forEach((x) => add(x.name, esc(t('bd_sent_back', { n: num(x.n) })), open(x.report) || show(x.id, x.name)));
  w.incomplete.forEach((x) => add(x.name, esc(t('bd_incomplete', { n: num(x.n) })), open(x.report) || show(x.id, x.name)));
  w.low.slice(0, 6).forEach((x) => add(x.name, esc(t('bd_low', { a: x.activity, n: pct(x.eff) }) + (x.reason ? ' ' + t('bd_low_why', { r: x.reason, h: num(x.hours, 1) }) : '')), show(x.id, x.name), 'a-' + effClass(x.eff).slice(2)));
  if(+w.waiting) add(t('bd_approval'), esc(t('bd_waiting', { n: num(w.waiting) })), '', 'a-none');
  return '<section class="card" id="bdAtt" data-fold="bdAtt" data-unfolded><h2>' + esc(t('bd_attention')) + (rows.length ? cnt(rows.length) : '') + '</h2>' + (rows.length ? '<ul class="bd-att">' + rows.join('') + '</ul>' : '<p class="bd-ok">✓ ' + esc(t('bd_nothing', { g: effLimits()[1] })) + '</p>') + '</section>';
}
function boardPlaces(r, b, one){
  return '<section class="card" id="bdPlacesBox" data-fold="bdPlaces"><h2>' + esc(t('bd_each_location')) + ' <small>' + esc(t('bd_places_sent', { n: num((r.by_location || []).filter((x) => +x.reports).length), m: num((r.by_location || []).length) })) + '</small></h2><div class="scroll"><table class="bd-t" id="bdPlaces"><thead><tr><th scope="col">' + esc(t('location')) + '</th><th scope="col">' + esc(t('k_eff')) + '</th><th scope="col">' + esc(t(one ? 'workers' : 'worker_days')) + '</th><th scope="col">' + esc(t('k_manhours')) + '</th><th scope="col">' + esc(t('hours_lost')) + '</th><th scope="col">' + esc(t('reports')) + '</th></tr></thead><tbody>' +
    (r.by_location || []).map((x) => '<tr><th scope="row"><button type="button" class="lk" data-loc="' + x.id + '">' + esc(x.name) + '</button></th><td>' + effChip(x.eff, +x.reports ? '–' : t('bd_none')) + '</td><td class="num">' + num(x.workers) + '</td><td class="num">' + num(x.manhours) + '</td><td class="num">' + num((b.lost_by_location || {})[x.id] || 0) + '</td><td class="num">' + num(x.reports) + '</td></tr>').join('') + '</tbody></table></div></section>';
}
function boardWork(r, one){
  const a = r.by_activity || [];
  return '<section class="card" id="dActs" data-fold="dActs"><h2>' + esc(t('work_done_short')) + ' <small>' + actsShort(a) + '</small></h2><div class="scroll"><table class="bd-t"><thead><tr><th scope="col">' + esc(t('activity')) + '</th><th scope="col">' + esc(t('k_eff')) + '</th><th scope="col">' + esc(t(one ? 'workers' : 'worker_days')) + '</th><th scope="col">' + esc(t('done_qty')) + '</th><th scope="col">' + esc(t('target')) + '</th></tr></thead><tbody>' +
    a.map((x) => '<tr><th scope="row"><button type="button" class="lk" data-actv="' + x.id + '">' + esc(x.label) + '</button></th><td>' + effChip(x.eff, t(x.norm_pending ? 'bd_no_norm' : 'bd_to_complete')) + '</td><td class="num">' + num(x.workers) + '</td><td><b class="num">' + num(x.quantity, 1) + '</b> ' + esc(x.unit) + '</td><td>' + (x.target == null ? '–' : '<span class="num">' + num(x.target, 1) + '</span> ' + esc(x.unit)) + '</td></tr>').join('') +
    '</tbody></table></div><p class="hint">' + esc(t('bd_colours')) + '</p></section>';
}
const boardBar = (name, val, w, cls, sub) => '<div class="bd-bar"><div><span>' + esc(name) + '</span><b>' + val + '</b></div><div class="trk"><i class="' + cls + '" style="width:' + w.toFixed(1) + '%"></i></div>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>';
function boardLost(b){
  const max = Math.max(1, ...b.lost.map((x) => +x.hours));
  return '<section class="card" id="dIdle" data-fold="dIdle"><h2>' + esc(t('why_lost')) + ' <small>' + num(b.lost.reduce((n, x) => n + +x.hours, 0), 1) + ' ' + esc(t('manhrs')) + '</small></h2>' + (b.lost.length ? b.lost.map((x) => boardBar(x.label, '<span class="num">' + num(x.hours, 1) + '</span> ' + esc(t('manhrs')), 100 * x.hours / max, 'i-wait',
    x.who.slice(0, 3).map((y) => y.location + (y.trade ? ', ' + y.trade : '') + ' ' + num(y.hours, 1)).join(' · ') + (x.who.length > 3 ? ' · ' + t('bd_and_more', { n: x.who.length - 3 }) : ''))).join('') : '<p>' + esc(t('bd_no_lost')) + '</p>') + '</section>';
}
function boardTrades(r, one){
  const a = r.by_trade || [], max = Math.max(1, ...a.map((x) => +x.workers));
  return '<section class="card" id="bdTrades" data-fold="bdTrades"><h2>' + esc(t(one ? 'labour_by_trade' : 'bd_days_by_trade')) + ' <small>' + num(a.reduce((n, x) => n + +x.workers, 0)) + '</small></h2>' + a.map((x) => boardBar(x.label, '<span class="num">' + num(x.workers) + '</span>', 100 * x.workers / max, 'i-blue')).join('') + '</section>';
}
function boardReport(x, one){
  const st = x.open ? '<span class="badge b-bad">' + esc(t('bd_to_complete')) + '</span>' : statusBadge(x.status);
  return '<article class="bd-rep"><div class="bd-say"><div class="bd-rh"><h3>' + esc(x.location + (x.floor ? ', ' + x.floor : '')) + '</h3>' + st + '</div><p class="mute"><bdi>' + esc(x.author) + '</bdi>' + (x.contractor ? ' · <bdi>' + esc(x.contractor) + '</bdi>' : '') + ' · ' + esc(t(x.shift)) + (one ? '' : ' · ' + esc(boardDay(x.date, { weekday: 'short', day: 'numeric', month: 'short' }))) + '</p>' +
    '<p class="bd-rem" dir="auto">' + (x.remarks ? esc(x.remarks) : '<span class="mute">' + esc(t('bd_no_remark')) + '</span>') + '</p>' + (x.can_open ? '<button type="button" class="lk noprint" data-rep="' + x.id + '">' + esc(t('bd_open_full')) + '</button>' : '') + '</div>' +
    '<div class="bd-side"><div class="bd-nums"><div><span>' + esc(t('workers')) + '</span><b class="num">' + num(x.workers) + '</b></div><div><span>' + esc(t('hours_lost')) + '</span><b class="num">' + num(x.lost, 1) + '</b></div><div><span>' + esc(t('eff_short')) + '</span>' + (effCell(x.eff) || '<b>–</b>') + '</div></div>' +
    (x.photos.length ? '<div class="bd-ph">' + x.photos.map((p) => '<button type="button" data-rep="' + x.id + '" data-ph="' + esc(p) + '" aria-label="' + esc(t('photo') + ', ' + x.location) + '"></button>').join('') + '</div>' : '') + '</div></article>';
}
const boardMore = (n) => n > 0 ? '<button type="button" class="btn block noprint" id="bdMore">' + esc(t('bd_more', { n: num(n) })) + '</button>' : '';
// Photos are private: each one gets a short-lived link once its card is close to the screen.
function boardPhotos(){
  const load = async (el) => { const p = el.dataset.ph; el.removeAttribute('data-ph');
    const { data } = await sb.storage.from('report-photos').createSignedUrl(p, 3600).catch(() => ({}));
    if(!data || !data.signedUrl){ el.remove(); return; }
    const im = document.createElement('img'); im.alt = ''; im.loading = 'lazy'; im.src = data.signedUrl; im.addEventListener('error', () => el.remove()); el.appendChild(im); };
  const els = $$('#bdReps [data-ph]');
  if(!('IntersectionObserver' in window)) return els.forEach(load);
  const io = new IntersectionObserver((es) => es.forEach((e) => { if(e.isIntersecting && e.target.dataset.ph){ io.unobserve(e.target); load(e.target); } }), { rootMargin: '300px' });
  els.forEach((x) => io.observe(x));
}
function boardBind(r, b, filt, bf, day, set){
  const on = (id, fn) => { const el = $('#' + id); if(el) el.addEventListener('click', fn); }, top = () => window.scrollTo(0, 0), run = boardRun;
  on('dDl', (e) => downloadMenu(e.currentTarget, (k) => exportData('exec', filt, k), can('export') ? { whatsapp: () => copyText(whatsappText(r, filt)), print: () => window.print() } : { noFiles: true, print: () => window.print() }));
  on('dDaily', () => openSummary('day', filt.to === filt.from ? filt.from : addDays(todayStr(), -1)));
  on('dAll', () => openPortfolio());
  on('bdOther', () => { dashState.loc = Object.assign({}, dashState.exec, { key: state.siteId + ':loc', last: null }); if(dashState.loc.range === 'day') dashState.loc.range = 'custom'; go('dash'); });
  let shown = b.reports.length;
  $('#dashBody').addEventListener('click', async (e) => {
    const x = e.target.closest('button'); if(!x) return;
    if(x.dataset.loc){ set({ locations: [x.dataset.loc] }); top(); }
    else if(x.dataset.actv){ set({ activity_id: x.dataset.actv }); top(); }
    else if(x.dataset.rep) openReport(x.dataset.rep);
    else if(x.dataset.week){ const e2 = addDays(x.dataset.day, 6); set({ range: 'custom', from: x.dataset.day < filt.from ? filt.from : x.dataset.day, to: e2 > filt.to ? filt.to : e2 }); top(); }
    else if(x.dataset.day){ day(x.dataset.day); top(); }
    else if(x.id === 'bdMore'){
      x.disabled = true;
      try{ const n = await rpc('site_board', { p_site: state.siteId, f: bf, p_offset: shown, p_limit: 20 }); if(run !== boardRun) return;
        shown += n.reports.length; $('#bdReps').insertAdjacentHTML('beforeend', n.reports.map((y) => boardReport(y, filt.from === filt.to)).join('')); x.outerHTML = boardMore(n.reports.length ? n.total - shown : 0); boardPhotos();
      }catch(err){ x.disabled = false; toast(errText(err)); }
    }
  });
  boardPhotos();
}

/* ------------------------------------------------ planned works, always up to today
   Also on the location dashboard, for a construction manager's own towers. The man-hours come from hours_split() and
   only for people ticked for it; without them this shows the planned quantities alone. */
async function boardHours(filt, mode){
  const none = () => null, exec = mode === 'exec';
  const [sp, re] = await Promise.all([can('see_split') ? rpc('hours_split', { p_site: state.siteId, p_mode: mode, f: filt }).catch(none) : null,
    exec ? rpc('rework_summary', { p_site: state.siteId, f: filt }).catch(none) : null]);
  if(!sp && !re) return null;
  return { split: !!sp, rework: re && re.period, unlinked: sp ? +sp.waiting_unlinked : 0,
    activities: sp ? sp.activities : re.to_date.map((x) => ({ activity_id: x.activity_id, label: x.label, unit: x.unit, done: x.good_qty, lite: true, locations: (x.locations || []).map((l) => ({ id: l.id, name: l.name, done: l.good_qty, lite: true })) })) };
}
const costText = (cost, noRate) => cost == null ? '' : t(+noRate > 0 ? 'bd_at_least' : 'bd_cost', { c: t('currency'), n: num(cost) });
function progressHtml(plans, h, months, o){
  const acts = state.data.activities || [], trade = o.trade && (state.data.trades.find((x) => x.id === o.trade) || {}).key, hrs = {}, by = {};
  ((h && h.activities) || []).forEach((x) => { hrs[x.activity_id] = x; });
  if(!o.agency) plans.forEach((p) => (by[p.activity_id] = by[p.activity_id] || []).push(p));   // a plan is for all companies together
  const ids = [...new Set(Object.keys(by).concat(Object.keys(hrs)))].filter((id) => { const a = acts.find((x) => x.id === id); return (!o.act || id === o.act) && (!trade || !a || a.main_trade_key === trade); });
  if(!ids.length && !(months || []).length) return '';
  const place = (id) => acts.findIndex((x) => x.id === id);
  ids.sort((a, b) => ((hrs[b] && hrs[b].over ? 1 : 0) - (hrs[a] && hrs[a].over ? 1 : 0)) || place(a) - place(b));
  const plan = ids.filter((id) => by[id]), none = ids.filter((id) => !by[id]), over = ids.filter((id) => hrs[id] && hrs[id].over && !hrs[id].lite).length;
  const list = (a) => a.map((id) => progressOne(id, by[id] || [], hrs[id], h, o)).join('');
  // the activities with a plan first; the others wait in their own folded box, each with a button to set its plan
  return '<section class="card bd-prog" id="bdProg" data-fold="bdProg"><h2>' + esc(t('bd_going')) + helpBtn('h_bd_going') + ' <small>' + esc(t('n_acts', { n: num(plan.length) })) + '</small>' + (over ? '<span class="badge b-bad">⚠️ ' + esc(t('bd_n_over', { n: num(over) })) + '</span>' : '') + planBtn() + '</h2>' +
    (plan.length ? '<div class="bd-acts">' + list(plan) + '</div>' : '<p class="mute">' + esc(t('no_plans')) + '</p>') +
    (none.length ? '<div class="bd-none-box" data-fold="bdNoPlan"><div class="fh" data-name="' + esc(t('bd_not_planned')) + '"><b>' + esc(t('bd_not_planned')) + '</b>' + cnt(none.length) + '</div><div class="bd-acts">' + list(none) + '</div></div>' : '') +
    (h && h.activities && h.activities.some((x) => +x.waiting_shared > 0) ? '<p class="hint">' + esc(t('bd_wait_note')) + '</p>' : '') +
    (h && h.unlinked > 0.05 ? '<p class="hint">' + esc(t('bd_wait_unlinked', { n: num(h.unlinked, 1) })) + '</p>' : '') +
    ((months || []).length ? '<p class="bd-months"><b>' + esc(t('bd_by_month')) + '</b>' + months.map((m) => '<span>' + esc(boardDay(m.month, { month: 'long' })) + ' ' + (effCell(m.eff) || '–') + '</span>').join('') + '</p>' : '') + '</section>';
}
function progressOne(id, rows, x, h, o){
  const site = rows.find((p) => !p.location_id), towers = rows.filter((p) => p.location_id), a = (state.data.activities || []).find((y) => y.id === id);
  // one row for the whole site; with no site total typed, the towers added up
  const p = site || (towers.length === 1 ? towers[0] : towers.length ? towers.reduce((s, y) => ({ ...s, planned: s.planned + +y.planned, done: s.done + +y.done, pending: s.pending + +y.pending }), { status: 'sum', planned: 0, done: 0, pending: 0, unit: towers[0].unit, activity: towers[0].activity }) : null);
  const name = p ? p.activity : x ? x.label : a ? L(a.labels, a.key) : '', unit = p ? p.unit : x ? x.unit : '', done = p ? +p.done : x ? +x.done : 0;
  const cls = p ? PLAN_CLS[p.status] || 'b-none' : 'b-none', line = (k, v, c, sw) => '<dt>' + (sw ? '<i class="sw ' + sw + '"></i>' : '') + esc(k) + '</dt><dd class="' + (c || '') + '">' + v + '</dd>', n = (v) => '<span class="num">' + num(v) + '</span>';
  // the line people see before opening it: done, man-hours against what they should have been, and the plan button
  const eff = x && !x.lite && x.should != null && +x.spent > 0 ? x.should / x.spent : null, over = x && x.over && !x.lite;
  let out = '<article class="bd-act" data-act="' + id + '" data-fold="act:' + id + '"><div class="fh" data-name="' + esc(name) + '"><b class="bd-an">' + picSpan('activity', a && a.key) + esc(name) + '</b><span class="bd-aq"><b class="num">' + num(done, 1) + '</b>' + (p ? ' / <span class="num">' + num(p.planned, 1) + '</span>' : '') + ' ' + esc(unit) + '</span>' +
    '<span class="bd-ah">' + (x && !x.lite ? esc(t(x.should == null ? 'bd_row_h' : 'bd_row_hs', { n: num(x.spent), m: num(x.should) })) : '') + '</span><span class="bd-ac">' + (over ? '<span class="badge b-bad">⚠️ ' + esc(t('bd_over_word')) + '</span> ' : '') + (eff == null ? '' : '<span title="' + esc(t('bd_row_pct')) + '">' + effChip(eff) + '</span>') + '</span>' +
    (canSetPlans() ? '<button type="button" class="btn s noprint" data-setplan="' + id + '" aria-label="' + esc(t('plan_set_one') + ': ' + name) + '">' + esc(t(p ? 'plan_change_one' : 'plan_set_one')) + '</button>' : '') + '</div>';
  const all = p && x && +x.planned_h ? +x.planned_h : 0, used = all ? +x.spent / all : 0, k = used > 1 ? 1 / used : 1, seg = (v, c) => +v > 0 ? '<i class="' + c + '" style="width:' + (100 * k * v / all).toFixed(1) + '%"></i>' : '';
  if(p) out += '<div class="bd-two-bars"><span>' + esc(t('work_done_short')) + '</span><div class="trk"><i class="i-blue" style="width:' + Math.min(100, 100 * done / p.planned).toFixed(1) + '%"></i></div><b class="num">' + Math.floor(100 * done / p.planned) + '%</b>' +
    (all ? '<span>' + esc(t('bd_hours_used')) + '</span><div class="trk">' + seg(x.worked - x.rework, 'i-grey') + seg(x.rework, 'i-red') + seg(x.waiting, 'i-wait') + '</div><b class="num">' + Math.round(100 * used) + '%</b>' : '') + '</div>';
  if(x && x.lite) x = Object.assign({}, x, { over: false });
  if(x && x.over) out += '<p class="bd-warn">⚠️ ' + esc(t(x.complete ? 'bd_over_done' : 'bd_over', { a: name, n: num(x.forecast_h), m: num(x.warn_h) })) + (x.extra_cost != null ? ' ' + esc(t('bd_over_cost', { c: t('currency'), n: num(x.extra_cost) })) : '') + '</p>';
  if(x && !x.lite) out += '<dl class="bd-dl">' + (all ? line(t('bd_h_planned'), n(all)) : '') + (x.should != null ? line(t('bd_h_should'), n(x.should)) : '') +
    line(t('bd_h_rework'), (+x.rework ? '+' : '') + n(x.rework) + (x.rework_cost != null && +x.rework ? ' <small>(' + esc(costText(x.rework_cost, x.rework_no_rate)) + ')</small>' : ''), +x.rework > 0.5 ? 'r' : '', 'i-red') +
    line(t('bd_h_waiting'), (+x.waiting ? '+' : '') + n(x.waiting), '', 'i-wait') +
    (x.slower != null ? line(t(+x.slower < -0.5 ? 'bd_h_faster' : 'bd_h_slower'), (+x.slower > 0.5 ? '+' : +x.slower < -0.5 ? '−' : '') + n(Math.abs(x.slower)), +x.slower < -0.5 ? 'g' : '') : '') +
    line(t('bd_h_spent'), n(x.spent), 'tot') + '</dl>' + (x.should == null ? '<p class="hint">' + esc(t('bd_need_norm')) + '</p>' : '');
  out += '<p class="bd-state">' + (p ? (p.status === 'sum' ? '<span class="mute">' + esc(t('plan_sum')) + '.</span>' : '<span class="badge ' + cls + '">' + esc(planStatus(p)) + '</span> ' +
      [+p.per_day && !p.complete ? t('plan_pace', { n: num(p.per_day, 1), u: unit }) : '', p.forecast ? t('forecast') + ': ' + boardShort(p.forecast) : '', p.finish_date ? t('planned_finish') + ': ' + boardShort(p.finish_date) : ''].filter(Boolean).map(esc).join('. ')) +
      (+p.pending ? ' ' + esc(t('pending_check', { n: num(p.pending, 1) })) : '') : '<span class="badge b-none">' + esc(t('bd_no_plan')) + '</span>') + '</p>';
  const inside = !o.loc && (((x && x.locations) || []).length > 1 || towers.length > 1 || (site && towers.length));
  if(inside){
    const names = (state.data.locations || []).filter((l) => towers.some((y) => y.location_id === l.id) || ((x && x.locations) || []).some((y) => y.id === l.id));
    const spare = site && towers.length ? +site.planned - towers.reduce((s, y) => s + +y.planned, 0) : 0;
    out += '<div class="bd-pl" data-fold="actPlaces"><div class="fh" data-name="' + esc(t('bd_show_places')) + '"><b>' + esc(t('bd_show_places')) + '</b>' + cnt(names.length) + '</div><ul>' + names.map((l) => { const q = towers.find((y) => y.location_id === l.id), y = ((x && x.locations) || []).find((z) => z.id === l.id), dn = q ? q.done : y ? y.done : 0;
      return '<li><b>' + esc(l.name) + '</b><span><span class="num">' + num(dn, 1) + (q ? ' / ' + num(q.planned, 1) : '') + '</span> ' + esc(unit) + (q ? ' · <span class="num">' + pct(q.pct) + '</span>' : '') + '</span>' +
        (y && !y.lite ? '<small>' + esc(t('bd_place_hours', { n: num(y.spent), m: y.should == null ? '–' : num(y.should), r: num(y.rework), w: num(y.waiting) })) + '</small>' : '') + (y && y.over ? '<small class="r">⚠️ ' + esc(t('bd_over_short', { n: num(y.forecast_h), m: num(y.warn_h) })) + '</small>' : '') + '</li>'; }).join('') +
      (spare > 0 ? '<li><b>' + esc(t('bd_not_shared')) + '</b><span><span class="num">' + num(spare, 1) + '</span> ' + esc(unit) + '</span></li>' : '') + '</ul></div>';
  }
  return out + '</article>';
}
// Rework in the chosen days: the engineer marks it while checking; the cost only reaches people ticked for costs.
function boardRework(h){
  const a = (h && h.rework) || []; if(!h || !h.rework) return '';
  const cost = a.some((x) => x.rework_cost != null), sum = (k) => a.reduce((n, x) => n + (+x[k] || 0), 0);
  return '<section class="card" id="bdRework" data-fold="bdRework"><h2>' + esc(t('bd_rework')) + ' <small>' + num(sum('rework_mh'), 1) + ' ' + esc(t('manhrs')) + '</small></h2>' + (!a.length ? '<p>' + esc(t('bd_no_rework')) + '</p>' :
    '<p><b>' + (cost ? esc(costText(sum('rework_cost'), sum('no_rate_mh'))) + ' · ' : '') + '<span class="num">' + num(sum('rework_mh'), 1) + '</span> ' + esc(t('manhrs')) + '</b></p><div class="scroll"><table class="bd-t"><thead><tr><th scope="col">' + esc(t('activity')) + '</th>' + (cost ? '<th scope="col">' + esc(t('labour_cost')) + '</th>' : '') + '<th scope="col">' + esc(t('k_manhours')) + '</th><th scope="col">' + esc(t('bd_share')) + '</th><th scope="col">' + esc(t('bd_redone')) + '</th><th scope="col">' + esc(t('bd_reason')) + '</th></tr></thead><tbody>' +
    a.map((x) => '<tr><th scope="row">' + esc(x.label) + '</th>' + (cost ? '<td>' + esc(costText(x.rework_cost, x.no_rate_mh)) + '</td>' : '') + '<td class="num">' + num(x.rework_mh, 1) + '</td><td class="num">' + pct(x.share) + '</td><td><span class="num">' + num(x.rework_qty, 1) + '</span> ' + esc(x.unit) + '</td><td>' + esc(x.reason || t('bd_not_given')) + '</td></tr>').join('') +
    '</tbody></table></div><p class="hint">' + esc(t('bd_rework_note')) + '</p>') + '</section>';
}
