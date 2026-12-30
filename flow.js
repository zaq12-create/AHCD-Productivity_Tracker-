/* Build 3.3: area and manager reports, comments, my people, targets, labour cost,
   weekly and monthly summaries, the sender's signature, help pages and tips.
   Loaded before app.js: everything here runs only when called, so it can use app.js freely. */

/* --------------------------------------------------------- small helpers */
/* build 4.5: reports by level. The Reports tab shows what comes up to you: an engineer the crew reports, a construction
   manager the engineers' area reports, the PM and executives the approved engineers' reports (build 4.9: straight from the
   construction manager's approval, no second report), plant reports and QS statements.
   The crew reports stay one tap away ("Crew reports") for whoever has that tick. Admin can turn it off (Site settings). */
const INBOX_ROLES = ['manager', 'project_manager', 'executive'];
function inboxMode(){ return !!state.me && siteSettings().reports_by_level !== false && INBOX_ROLES.includes(state.me.role); }
const WHO = { crew: 'tag-crew', area: 'tag-area', manager: 'tag-mgr', plant: 'tag-plant', qs: 'tag-qs' };
function whoTag(kind, role, extra){
  const label = kind === 'crew' ? roleName(role || 'chargehand') : kind === 'area' ? roleName('engineer') : kind === 'manager' ? roleName('manager') : kind === 'plant' ? roleName('plant_manager') : roleName('quantity_surveyor');
  return '<span class="who-tag ' + (kind === 'crew' && role === 'engineer' ? 'tag-area' : kind === 'crew' && role === 'manager' ? 'tag-mgr' : WHO[kind]) + '">' + esc(label + (extra ? ' · ' + extra : '')) + '</span>';
}
const inboxState = { range: 'week', who: '', cm: '' };
async function renderInbox(){
  if(!inboxMode()){ go('reg'); return; }
  const f = inboxState, role = state.me.role, top = role !== 'manager';
  const kinds = top ? [['area', t('who_engineer')], ['plant', t('who_plant')]].concat(qsOn() ? [['qs', t('who_qs')]] : []) : [['area', t('who_engineer')]];
  if(top) kinds.push(['manager', t('who_manager_old')]);   // from before build 4.9; the choice goes away when there are none
  if(f.who && !kinds.some(([k]) => k === f.who)) f.who = '';
  $('#view').innerHTML =
    '<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:4px"><h1 style="font-size:20px">' + esc(t('reports_for_me')) + helpBtn(top ? 'inbox_sub_top' : 'inbox_sub_cm') + '</h1>' +
      '<div class="row" style="gap:8px">' + (can('crew_reports') || isAdmin() ? '<button class="btn s" data-go="reg">👷 ' + esc(t('crew_reports')) + '</button>' : '') +
      (can('area_report') ? '<button class="btn s p" id="ibNewA">+ ' + esc(t('new_area_report')) + '</button>' : '') +
      (can('review_area') ? '<button class="btn s p" id="ibMany" hidden>✍️ ' + esc(t('approve_many')) + '</button><button class="btn s" id="ibCover">' + esc(t('new_cover')) + '</button>' : '') +
      (can('area_report') ? '<button class="btn s" id="ibCatch">📅 ' + esc(t('catch_up')) + '</button>' : '') + '</div></div>' +
    '<div class="filters"><div class="row">' +
      '<div class="grow"><label class="f" for="ibWho">' + esc(t('whose_report')) + '</label><select id="ibWho"><option value="">' + esc(t('all')) + '</option>' +
        kinds.map(([k, n]) => '<option value="' + k + '"' + (f.who === k ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></div>' +
      (top ? '<div class="grow"><label class="f" for="ibCm">' + esc(roleName('manager')) + '</label><select id="ibCm"><option value="">' + esc(t('all')) + '</option></select></div>' : '') +
      '<div class="grow"><label class="f" for="ibRange">' + esc(t('dates')) + '</label><select id="ibRange">' + [['today', t('today')], ['yesterday', t('yesterday')], ['week', t('this_week')], ['month', t('this_month')], ['last30', t('last_30')]]
        .map(([k, n]) => '<option value="' + k + '"' + (f.range === k ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></div></div></div>' +
    '<div id="ibList" style="margin-top:10px">' + skeleton() + '</div>';
  $('#ibWho').addEventListener('change', (e) => { f.who = e.target.value; renderInbox(); });
  $('#ibRange').addEventListener('change', (e) => { f.range = e.target.value; renderInbox(); });
  const na = $('#ibNewA'); if(na) na.addEventListener('click', () => newRollup('area'));
  const cm = $('#ibCm'); if(cm) cm.addEventListener('change', (e) => { f.cm = e.target.value; renderInbox(); });
  const nc = $('#ibCover'); if(nc) nc.addEventListener('click', () => newRollup('cover'));
  const am = $('#ibMany'); if(am){ am.addEventListener('click', approveMany); showMany(am); }
  const ic = $('#ibCatch'); if(ic) ic.addEventListener('click', () => catchUpRollups('area'));
  const today = todayStr();
  const [from, to] = f.range === 'last30' ? [addDays(today, -29), today] : rangeDates({ range: f.range });
  const want = (k) => kinds.some(([x]) => x === k) && (!f.who || f.who === k);
  const rows = [];
  try{
    if(want('area') || want('manager')){
      const list = await rpc('list_rollups', { p_site: state.siteId, f: { from, to } });
      if(state.view !== 'inbox') return;
      if(top){
        const names = [...new Set(list.map((x) => x.manager).filter(Boolean))].sort();
        if(f.cm && !names.includes(f.cm)) names.push(f.cm);
        $('#ibCm').insertAdjacentHTML('beforeend', names.map((n) => '<option' + (n === f.cm ? ' selected' : '') + '>' + esc(n) + '</option>').join(''));
        if(f.who !== 'manager' && !list.some((x) => x.level === 'manager')) $('#ibWho option[value=manager]').remove();
      }
      // the PM and executives get an engineer's report once it is approved (or when it waits for them), and not again when it already came inside an older manager report
      const mine = (x) => !top || x.level !== 'area' || x.waiting_on_me || (x.status === 'approved' && !x.in_manager);
      list.filter((x) => (want(x.level) && mine(x) && (!f.cm || x.manager === f.cm)) || (x.level === 'manager' && !top && x.author === state.me.full_name && !f.who)).forEach((x) => rows.push({ manager: x.manager, by: x.approved_by, late: x.approved_late, kind: x.level, date: x.date, code: x.code, title: x.title, author: x.author, status: ruBadge(x.status),
        waiting: x.waiting_on_me, workers: x.totals && x.totals.workers, tap: { rollup: x.id }, extra: x.level === 'area' ? x.title : '' }));
    }
    if(want('plant') && !f.cm){
      const list = await rpc('list_plant_reports', { p_site: state.siteId, p_from: from, p_to: to }).catch(() => []);
      list.forEach((x) => rows.push({ kind: 'plant', date: x.date, code: x.code, title: t('plant_report_n', { n: num(x.machines) }), author: x.author, status: '<span class="badge">' + esc(t('pr_st_' + x.status)) + '</span>',
        waiting: x.waiting_on_me, tap: { plant: x.id } }));
    }
    if(want('qs') && !f.cm){
      const list = await rpc('qs_statement_list', { p_site: state.siteId, p_from: from, p_to: to }).catch(() => []);
      list.forEach((x) => rows.push({ kind: 'qs', date: x.to, code: '', title: t('qs_kind_' + x.kind) + (x.contractor ? ' · ' + x.contractor : '') + ' · ' + fmtDate(x.from) + ' – ' + fmtDate(x.to), author: x.name,
        status: '<span class="badge">' + esc(t('qs_st_' + x.status)) + '</span>', waiting: x.waiting_on_me, tap: { qs: x.kind, month: x.from.slice(0, 7) } }));
    }
  }catch(e){ $('#ibList').innerHTML = '<div class="card empty">' + esc(errText(e)) + '</div>'; return; }
  if(state.view !== 'inbox') return;
  rows.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.waiting ? 1 : 0) - (a.waiting ? 1 : 0));
  $('#ibList').innerHTML = rows.length ? '<div class="sheet cards"><table class="reg"><thead><tr><th>' + esc(t('whose_report')) + '</th><th>' + esc(t('report_no')) + '</th><th>' + esc(t('date')) + '</th><th>' + esc(t('ru_title')) + '</th><th>' + esc(t('status')) + '</th><th>' + esc(t('by')) + '</th>' + (top ? '<th>' + esc(roleName('manager')) + '</th>' : '') + '</tr></thead><tbody>' +
    rows.map((x) => '<tr tabindex="0" class="tap"' + tapAttr(x.tap, x.code || x.title) + '><td>' + whoTag(x.kind, null, x.extra) + '</td><td class="num"><b>' + esc(x.code || '') + '</b></td><td class="num">' + esc(fmtDate(x.date)) + '</td><td>' + esc(x.title) + '</td>' +
      '<td>' + x.status + (x.waiting ? ' <span class="badge b-bad">⏳ ' + esc(t('waiting_on_me')) + '</span>' : '') + '</td><td>' + esc(x.author || '') + '</td>' + (top ? '<td>' + esc(x.manager || '') + apprLine(x) + '</td>' : '') + '</tr>').join('') + '</tbody></table></div>'
    : '<div class="card empty">' + esc(t('inbox_empty')) + '</div>';
}
// build 4.9: who approved it, when that is not the engineer's own manager, and whether it was approved late
const apprLine = (x) => (x.by && x.by !== x.manager ? '<br><span class="mute">' + esc(t('approved_by_n', { n: x.by })) + '</span>' : '') + (x.late ? ' <span class="badge b-warn">' + esc(t('approved_late')) + '</span>' : '');
// build 4.9: several engineers' reports approved with one signature. Each is approved on its own, and goes to the project manager on its own.
const waitingRollups = async () => (await rpc('list_rollups', { p_site: state.siteId, f: { from: addDays(todayStr(), -60), to: todayStr(), level: 'area', limit: 300 } })).filter((x) => x.waiting_on_me && (x.status === 'sent' || x.status === 'verified'));
async function showMany(btn){ const l = await waitingRollups().catch(() => []); if(l.length > 1 && btn.isConnected){ btn.hidden = false; btn.textContent = '✍️ ' + t('approve_many') + ' (' + num(l.length) + ')'; } }
async function approveMany(){
  let list; try{ list = await waitingRollups(); }catch(e){ toast(errText(e)); return; }
  const { box, close } = openModal(modalHead('✍️ ' + esc(t('approve_many'))) + '<p class="hint" style="margin-top:0">' + esc(t('approve_many_help')) + '</p>' +
    '<div id="amList">' + (list.length ? list.map((x) => '<div class="row" style="align-items:center;gap:8px"><label class="chk ru-pick grow"><input type="checkbox" data-id="' + x.id + '" checked> <span><b class="num">' + esc(x.code || '') + '</b> ' + esc(fmtDate(x.date)) + ' · ' + esc(x.title) + ' · ' + esc(x.author) + ' · <span class="num">' + num(x.totals && x.totals.workers) + '</span> ' + esc(t('workers')) + '</span></label><button type="button" class="btn s" data-open="' + x.id + '">' + esc(t('open')) + '</button></div>').join('') : '<p class="empty">' + esc(t('inbox_empty')) + '</p>') + '</div>' +
    '<label class="f" style="margin-top:12px">' + esc(t('sign_here')) + ' *</label><canvas class="sigpad" id="amPad" aria-label="' + esc(t('sign_here')) + '"></canvas>' +
    '<div class="row" style="margin-top:6px"><button class="btn s" id="amClear" type="button">' + esc(t('clear')) + '</button><span class="mute grow">' + esc(t('sign_help')) + '</span></div>' +
    '<p class="err" id="amErr" role="alert"></p><button class="btn p block" id="amOk" disabled>✓ ' + esc(t('approve_many_ok')) + '</button>', null, { sticky: true, noFocus: true });
  box.parentNode.classList.add('wide');
  const picked = () => $$('#amList input:checked', box).map((i) => i.dataset.id);
  const pad = sigPad($('#amPad', box), () => upd());
  const upd = () => { $('#amOk', box).disabled = !pad.drawn() || !picked().length; };
  $('#amClear', box).addEventListener('click', () => { pad.clear(); upd(); });
  $('#amList', box).addEventListener('change', upd);
  $('#amList', box).addEventListener('click', (e) => { const b = e.target.closest('[data-open]'); if(b) openRollup(b.dataset.open); });
  $('#amOk', box).addEventListener('click', async () => {
    $('#amOk', box).disabled = true; $('#amErr', box).textContent = '';
    const failed = []; let n = 0;
    for(const id of picked()){
      const x = list.find((y) => y.id === id);
      try{ await rpc('review_rollup', { p_id: id, p_action: x.status === 'verified' ? 'approve' : 'verify_approve', p_signature: pad.data(), p_comment: '' }); n++; const i = $('#amList input[data-id="' + id + '"]', box); i.checked = false; i.disabled = true; }
      catch(e){ failed.push((x.code || '') + ': ' + errText(e)); }
    }
    if(failed.length) $('#amErr', box).textContent = failed.join(' · '); else close();
    toast(t('approve_many_done', { n }));
    if(state.view === 'rollups') renderRollups(); else if(state.view === 'inbox') renderInbox();
  });
}
function canRollups(){ return ['area_report', 'review_area', 'manager_report', 'send_back', 'flag', 'exec_dashboard'].some((k) => can(k)) || isAdmin(); }
const RU_ICON = { sent: '📨', verified: '☑️', approved: '✅', returned: '↩️' };
const ruBadge = (s) => '<span class="badge st-' + esc(s === 'sent' ? 'submitted' : s) + ' big"><span class="sti" aria-hidden="true">' + (RU_ICON[s] || '') + '</span> ' + esc(t('ru_' + s)) + '</span>';
const CM_ICON = { comment: '💬', question: '❓', answer: '✅', flag: '🚩', send_back: '↩️' };
const deltaHtml = (now, before) => {
  if(now == null || before == null || !+before) return '';
  const d = (now - before) / before, up = d >= 0;
  return ' <small class="delta ' + (up ? 'up' : 'down') + '">' + (up ? '▲' : '▼') + ' ' + Math.abs(Math.round(d * 100)) + '%</small>';
};
const modalHead = (title) => '<div class="mhead"><h2>' + title + '</h2><button class="close noprint" data-close aria-label="' + esc(t('close')) + '">×</button></div>';
const printModal = () => { document.body.classList.add('printing-modal'); window.print(); setTimeout(() => document.body.classList.remove('printing-modal'), 500); };
// A password box for steps that cannot be undone (empty the bin, clean up).
function confirmPassword(title, text, okLabel){
  return new Promise((res) => {
    let done = false;
    openModal(modalHead('⚠️ ' + esc(title)) + '<p>' + esc(text) + '</p><label class="f" for="cpPw">' + esc(t('your_password')) + '</label><input id="cpPw" type="password" autocomplete="current-password">' +
      '<div class="row" style="margin-top:12px"><button class="btn grow" data-close>' + esc(t('cancel')) + '</button><button class="btn d grow" id="cpOk">' + esc(okLabel) + '</button></div>',
      (box, close) => {
        const ok = () => { const pw = $('#cpPw', box).value; if(!pw){ $('#cpPw', box).focus(); return; } done = true; res(pw); close(); };
        $('#cpOk', box).addEventListener('click', ok);
        $('#cpPw', box).addEventListener('keydown', (e) => { if(e.key === 'Enter') ok(); });
      }, { onClose: () => { if(!done) res(null); } });
  });
}

// One Summary screen: Day / Week / Month.
const summarySeg = (cur) => '<div style="flex:1 1 220px"><div class="seg" id="sumSeg" role="group" aria-label="' + esc(t('summary')) + '">' +
  [['day', t('daily')], ['week', t('weekly')], ['month', t('monthly')]].map(([k, n]) => '<button type="button" data-k="' + k + '" aria-pressed="' + (cur === k) + '">' + esc(n) + '</button>').join('') + '</div></div>';
// build 4.8: Summary opens on the company report (one page); everything it showed before is one tap away.
const summaryTabs = (cur) => '<div class="tabs noprint" id="sumTabs" style="margin-bottom:8px">' + [['company', '📋 ' + t('company_report')], ['full', '📑 ' + t('full_summary')]].map(([k, n]) =>
  '<button type="button" class="chip" data-st="' + k + '" aria-pressed="' + (cur === k) + '">' + esc(n) + '</button>').join('') + '</div>';
function bindSummaryTabs(box, other){ $('#sumTabs', box).addEventListener('click', (e) => { const b = e.target.closest('[data-st]'); if(b && b.getAttribute('aria-pressed') !== 'true') other(); }); }
const openSummary = (kind, day) => openLabourReport(kind || 'day', day || todayStr());

/* ------------------------------------------------- the sender's signature */
// Box 7 of the report form: the sender signs before sending. The signature is kept with the draft
// (and with a report waiting to send without signal), so it goes with the report.
function entrySignHtml(){
  const e = entry;
  return '<div class="card c-sign"><h2 class="lhead"><span class="stepno">7</span><span class="pic" aria-hidden="true">✍️</span> ' + esc(t('step_sign')) + helpBtn('h_sign') + '</h2>' +
    '<div class="stamp">' + esc(state.me.full_name) + '<small>' + esc(roleName(state.me.role)) + ' · ' + esc(site().name) + '</small></div>' +
    '<div id="eSignBox"></div></div>';
}
function drawEntrySign(){
  const box = $('#eSignBox'); if(!box) return;
  if(entry.signature){
    box.innerHTML = '<div class="signed"><img src="' + esc(entry.signature) + '" alt="' + esc(t('signature')) + '"><span class="badge b-good">✓ ' + esc(t('signed')) + '</span></div>' +
      '<button type="button" class="btn s" id="eSignAgain">' + esc(t('sign_again')) + '</button>';
    $('#eSignAgain').addEventListener('click', () => { entry.signature = ''; saveDraft(); drawEntrySign(); });
    return;
  }
  box.innerHTML = '<label class="f">' + esc(t('sign_here')) + ' *</label><canvas class="sigpad" id="ePad" aria-label="' + esc(t('sign_here')) + '"></canvas>' +
    '<div class="row" style="margin-top:6px"><button class="btn s" id="ePadClear" type="button">' + esc(t('clear')) + '</button><span class="mute grow">' + esc(t('sign_help_send')) + '</span></div>';
  const cv = $('#ePad'), pad = sigPad(cv, () => {});
  const keep = () => { if(pad.drawn()){ entry.signature = pad.data(); saveDraft(); } };
  cv.addEventListener('pointerup', keep); cv.addEventListener('pointerleave', keep);
  $('#ePadClear').addEventListener('click', () => { pad.clear(); entry.signature = ''; saveDraft(); });
}

/* ------------------------------------------------------------ comments */
// Comments, questions and answers stay with a crew report or a combined report.
async function drawComments(el, ref, list){
  if(!el) return;
  if(!list){
    try{ list = ref.report_id ? await rpc('report_comments', { p_report: ref.report_id }) : (await rpc('get_rollup', { p_id: ref.rollup_id })).comments; }
    catch(e){ el.innerHTML = '<p class="err">' + esc(errText(e)) + '</p>'; return; }
  }
  const kinds = ['comment', 'question', 'answer'].concat(can('flag') ? ['flag'] : []);
  el.innerHTML = '<h2>💬 ' + esc(t('comments')) + helpBtn('h_comments') + cnt(list.length) + '</h2>' +
    (list.length ? '<ul class="cmts">' + list.map((c) => '<li class="cm-' + esc(c.kind) + (c.resolved ? ' done' : '') + '"><span class="pic" aria-hidden="true">' + (CM_ICON[c.kind] || '💬') + '</span><div><b>' + esc(c.by) + '</b> <span class="mute">' + esc(roleName(c.role)) + ' · ' + esc(fmtTime(c.at)) + '</span>' +
        (c.kind !== 'comment' ? ' <span class="badge ' + (c.resolved || c.kind === 'answer' ? 'b-good' : 'b-warn') + '">' + esc(t('cm_' + c.kind)) + (c.resolved ? ' · ' + esc(t('answered')) : '') + '</span>' : '') +
        '<p>' + esc(c.body) + '</p></div></li>').join('') + '</ul>' : '<p class="mute">' + esc(t('no_comments')) + '</p>') +
    '<div class="noprint cm-form"><div class="row"><div style="flex:0 1 170px"><label class="f" for="cmKind">' + esc(t('cm_type')) + '</label><select id="cmKind">' + kinds.map((k) => '<option value="' + k + '">' + (CM_ICON[k] || '') + ' ' + esc(t('cm_' + k)) + '</option>').join('') + '</select></div>' +
      '<div class="grow"><label class="f" for="cmBody">' + esc(t('cm_text')) + '</label><textarea id="cmBody" maxlength="1000" rows="2" placeholder="' + esc(t('cm_eg')) + '"></textarea></div></div>' +
      '<p class="err" id="cmErr" role="alert"></p><button class="btn s p" id="cmAdd" type="button">' + esc(t('cm_add')) + '</button></div>';
  $('#cmAdd', el).addEventListener('click', async () => {
    const body = $('#cmBody', el).value.trim(); if(!body){ $('#cmBody', el).focus(); return; }
    try{ await rpc('add_comment', { p: Object.assign({ kind: $('#cmKind', el).value, body }, ref) }); toast(t('saved')); drawComments(el, ref); }
    catch(e){ $('#cmErr', el).textContent = errText(e); }
  });
}

/* ------------------------------------------------ area and manager reports */
const rollState = { level: '', range: 'week' };
async function renderRollups(){
  if(!canRollups()){ go('reg'); return; }
  const f = rollState;
  $('#view').innerHTML =
    '<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px"><h1 style="font-size:20px">🧩 ' + esc(t('combined_reports')) + helpBtn('combined_sub h_combined') + '</h1>' +
      '<div class="row" style="gap:8px"><button class="btn s" data-go="reg">← ' + esc(t('crew_reports')) + '</button>' +
      (can('area_report') ? '<button class="btn s p" id="ruNewA">+ ' + esc(t('new_area_report')) + '</button>' : '') +
      (can('review_area') ? '<button class="btn s p" id="ruMany" hidden>✍️ ' + esc(t('approve_many')) + '</button><button class="btn s" id="ruCover">' + esc(t('new_cover')) + '</button>' : '') +
      (can('area_report') ? '<button class="btn s" id="ruCatch">📅 ' + esc(t('catch_up')) + '</button>' : '') + '</div></div>' +
    '<div class="filters"><div class="row">' +
      '<div class="grow"><label class="f" for="ruLevel">' + esc(t('show')) + '</label><select id="ruLevel">' + [['', t('all')], ['area', t('area_reports')], ['manager', t('who_manager_old')]]
        .map(([k, n]) => '<option value="' + k + '"' + (f.level === k ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></div>' +
      '<div class="grow"><label class="f" for="ruRange">' + esc(t('dates')) + '</label><select id="ruRange">' + [['today', t('today')], ['yesterday', t('yesterday')], ['week', t('this_week')], ['month', t('this_month')], ['last30', t('last_30')]]
        .map(([k, n]) => '<option value="' + k + '"' + (f.range === k ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></div></div></div>' +
    '<div id="ruList" style="margin-top:10px">' + skeleton() + '</div>';
  $('#ruLevel').addEventListener('change', (e) => { f.level = e.target.value; renderRollups(); });
  $('#ruRange').addEventListener('change', (e) => { f.range = e.target.value; renderRollups(); });
  const a = $('#ruNewA'); if(a) a.addEventListener('click', () => newRollup('area'));
  const cv = $('#ruCover'); if(cv) cv.addEventListener('click', () => newRollup('cover'));
  const am = $('#ruMany'); if(am){ am.addEventListener('click', approveMany); showMany(am); }
  const cu = $('#ruCatch'); if(cu) cu.addEventListener('click', () => catchUpRollups('area'));
  const today = todayStr();
  const [from, to] = f.range === 'last30' ? [addDays(today, -29), today] : rangeDates({ range: f.range });
  let list;
  try{ list = await rpc('list_rollups', { p_site: state.siteId, f: { from, to, level: f.level } }); }
  catch(e){ $('#ruList').innerHTML = '<div class="card empty">' + esc(errText(e)) + '</div>'; return; }
  if(state.view !== 'rollups') return;
  $('#ruList').innerHTML = list.length ? '<div class="sheet cards"><table class="reg"><thead><tr><th>' + esc(t('report_no')) + '</th><th>' + esc(t('date')) + '</th><th>' + esc(t('ru_title')) + '</th><th class="n">' + esc(t('workers')) + '</th><th>' + esc(t('eff_short')) + '</th><th>' + esc(t('status')) + '</th><th>' + esc(t('by')) + '</th></tr></thead><tbody>' +
    list.map((x) => '<tr tabindex="0" class="tap"' + tapAttr({ rollup: x.id }, x.code) + '><td class="num"><b>' + esc(x.code || '') + '</b><br><span class="mute">' + esc(t(x.level === 'area' ? 'area_report' : 'manager_report')) + '</span></td><td class="num">' + esc(fmtDate(x.date)) + '</td><td>' + esc(x.title) + '</td>' +
      '<td class="n num">' + num(x.totals && x.totals.workers) + '</td><td>' + effCell(x.totals && x.totals.eff, true) + '</td><td>' + ruBadge(x.status) + (x.late ? ' <span class="badge b-warn">' + esc(t('late')) + '</span>' : '') +
      (x.waiting_on_me ? ' <span class="badge b-bad">⏳ ' + esc(t('waiting_on_me')) + '</span>' : '') + (+x.open_questions ? ' <span class="badge b-warn">❓ ' + num(x.open_questions) + '</span>' : '') + '</td><td>' + esc(x.author) + (x.approved_by && x.approved_by !== x.author ? '<br><span class="mute">' + esc(t('approved_by_n', { n: x.approved_by })) + '</span>' : '') + (x.approved_late ? ' <span class="badge b-warn">' + esc(t('approved_late')) + '</span>' : '') + '</td></tr>').join('') + '</tbody></table></div>'
    : '<div class="card empty">' + esc(t('no_combined')) + '</div>';
}

/* build 4.6: catch up missed days. Pick the dates; each day gets its own daily report holding only that day's
   approved reports (nothing is mixed across days). One signature sends them all. */
async function catchUpRollups(level){
  const today = todayStr();
  const { box, close } = openModal(modalHead('📅 ' + esc(t('catch_up'))) +
    '<p class="hint" style="margin-top:0">' + esc(t(level === 'cover' ? 'catch_up_cover_help' : 'catch_up_help')) + '</p>' +
    '<div class="row"><div class="grow"><label class="f" for="cuFrom">' + esc(t('from')) + '</label><input type="date" id="cuFrom" value="' + addDays(today, -6) + '" max="' + today + '"></div>' +
      '<div class="grow"><label class="f" for="cuTo">' + esc(t('to')) + '</label><input type="date" id="cuTo" value="' + today + '" max="' + today + '"></div></div>' +
    '<div id="cuList" style="margin-top:10px"></div>' +
    '<label class="f" style="margin-top:12px">' + esc(t('sign_here')) + ' *</label><canvas class="sigpad" id="cuPad" aria-label="' + esc(t('sign_here')) + '"></canvas>' +
    '<div class="row" style="margin-top:6px"><button class="btn s" id="cuClear" type="button">' + esc(t('clear')) + '</button><span class="mute grow">' + esc(t('sign_help')) + '</span></div>' +
    '<p class="err" id="cuErr" role="alert"></p><button class="btn p block" id="cuSend" disabled>✍️ ' + esc(t('catch_up_send')) + '</button>', null, { sticky: true, noFocus: true });
  box.parentNode.classList.add('wide');
  let days = [];
  const pad = sigPad($('#cuPad', box), () => upd());
  const upd = () => { $('#cuSend', box).disabled = !pad.drawn() || !days.some((d) => d.ids.length + d.own.length); };
  $('#cuClear', box).addEventListener('click', () => { pad.clear(); upd(); });
  const free = (x) => !x.used_in;
  const load = async () => {
    const from = $('#cuFrom', box).value, to = $('#cuTo', box).value;
    if(!from || !to || to < from || dayDiff(from, to) > 31){ $('#cuList', box).innerHTML = '<p class="err">' + esc(t('catch_up_range')) + '</p>'; days = []; upd(); return; }
    $('#cuList', box).innerHTML = '<p class="empty">' + esc(t('loading')) + '</p>';
    days = [];
    for(let d = from; d <= to; d = addDays(d, 1)){
      let c; try{ c = await rpc('rollup_candidates', { p_site: state.siteId, p_level: level, p_date: d }); }catch(e){ continue; }
      let ids = [], own = [], waiting = 0, done = (c.mine || []).filter((x) => x.status !== 'returned').map((x) => x.code);
      if(level === 'area') (c.locations || []).forEach((l) => l.reports.forEach((r) => { if(r.status === 'approved' && free(r)) ids.push(r.id); else if(r.status !== 'approved') waiting++; }));
      else { (c.areas || []).forEach((x) => { if(x.status === 'approved' && free(x)) ids.push(x.id); else if(x.status !== 'approved') waiting++; }); (c.own || []).forEach((r) => { if(free(r) && !r.engineer_here) own.push(r.id); }); }
      days.push({ d, ids, own, waiting, done });
    }
    $('#cuList', box).innerHTML = '<div class="scroll"><table><thead><tr><th>' + esc(t('date')) + '</th><th class="n">' + esc(t('catch_up_ready')) + '</th><th class="n">' + esc(t('catch_up_waiting')) + '</th><th>' + esc(t('catch_up_sent')) + '</th></tr></thead><tbody>' +
      days.map((x) => '<tr><td class="num">' + esc(fmtDate(x.d)) + '</td><td class="n num"><b>' + num(x.ids.length + x.own.length) + '</b></td><td class="n num">' + (x.waiting ? '⏳ ' + num(x.waiting) : '') + '</td><td>' + esc(x.done.join(', ')) + '</td></tr>').join('') + '</tbody></table></div>' +
      '<p class="hint">' + esc(t('catch_up_will', { n: days.filter((x) => x.ids.length + x.own.length).length })) + '</p>';
    upd();
  };
  $('#cuFrom', box).addEventListener('change', load); $('#cuTo', box).addEventListener('change', load);
  load();
  $('#cuSend', box).addEventListener('click', async () => {
    $('#cuSend', box).disabled = true; $('#cuErr', box).textContent = '';
    const sent = [], failed = [];
    for(const x of days.filter((y) => y.ids.length + y.own.length)){
      const p = { level: 'area', cover: level === 'cover', report_date: x.d, title: '', notes: '', signature: pad.data() };
      p.report_ids = level === 'area' ? x.ids : x.own;
      try{ const r = await rpc('send_rollup', { p_site: state.siteId, p }); sent.push(r.code); }catch(e){ failed.push(fmtDate(x.d) + ': ' + errText(e)); }
    }
    if(failed.length){ $('#cuErr', box).textContent = failed.join(' · '); }
    else close();
    toast(t('catch_up_done', { n: sent.length }));
    if(state.view === 'rollups') renderRollups(); else if(state.view === 'inbox') renderInbox();
  });
}
// Make an area report (engineer: approved crew reports of a day), or send one in an engineer's place (level 'cover', the
// construction manager). Level 'manager' is only for fixing a manager report from before build 4.9.
async function newRollup(level, prev){
  const { box, close } = openModal(modalHead('🧩 ' + esc(t(level === 'area' ? 'new_area_report' : level === 'cover' ? 'new_cover' : 'manager_report'))) +
    '<p class="hint" style="margin-top:0">' + esc(t(level === 'area' ? 'h_area_new' : level === 'cover' ? 'h_cover_new' : 'h_manager_new')) + '</p>' +
    (level === 'cover' && !prev ? '<button type="button" class="btn s" id="ruDays" style="margin-bottom:8px">📅 ' + esc(t('catch_up')) + '</button>' : '') +
    '<div class="row"><div style="flex:0 1 180px"><label class="f" for="ruDate">' + esc(t('date')) + '</label><input type="date" id="ruDate" value="' + esc(prev ? prev.report_date : todayStr()) + '" max="' + todayStr() + '"></div>' +
      '<div class="grow"><label class="f" for="ruTitle">' + esc(t('ru_title')) + helpBtn('h_ru_title') + '</label><input id="ruTitle" maxlength="120" value="' + esc(prev ? prev.title : '') + '" placeholder="' + esc(t('ru_title_eg')) + '"></div></div>' +
    '<div id="ruPick" style="margin-top:10px"><p class="empty">' + esc(t('loading')) + '</p></div>' +
    '<label class="f" for="ruNotes" style="margin-top:10px">' + esc(t('ru_notes')) + ' (' + esc(t('optional')) + ')</label><textarea id="ruNotes" maxlength="2000" placeholder="' + esc(t('ru_notes_eg')) + '">' + esc(prev ? prev.notes : '') + '</textarea>' +
    '<label class="f" style="margin-top:12px">' + esc(t('sign_here')) + ' *</label><canvas class="sigpad" id="ruPad" aria-label="' + esc(t('sign_here')) + '"></canvas>' +
    '<div class="row" style="margin-top:6px"><button class="btn s" id="ruClear" type="button">' + esc(t('clear')) + '</button><span class="mute grow">' + esc(t('sign_help')) + '</span></div>' +
    '<p class="err" id="ruErr" role="alert"></p><button class="btn p block" id="ruSend" disabled>✍️ ' + esc(t('sign_and_send')) + '</button>', null, { sticky: true, noFocus: true });
  box.parentNode.classList.add('wide');
  const rd = $('#ruDays', box); if(rd) rd.addEventListener('click', () => { close(); catchUpRollups('cover'); });
  const pad = sigPad($('#ruPad', box), () => upd());
  const upd = () => { $('#ruSend', box).disabled = !pad.drawn() || !$$('#ruPick input[data-id]:checked', box).length; };
  $('#ruClear', box).addEventListener('click', () => { pad.clear(); upd(); });
  const keepIds = new Set(prev ? (level !== 'manager' ? prev.report_ids : [...(prev.child_ids || []), ...(prev.report_ids || [])]) : []);
  // build 3.6: a report already in another daily report is greyed out, with where it went
  const free = (x) => !x.used_in || (prev && x.used_in === prev.code);
  const usedTag = (x) => free(x) ? '' : ' <span class="badge b-none">' + esc(t('ru_used_in', { code: x.used_in })) + '</span>';
  const load = async () => {
    const d = $('#ruDate', box).value; if(!d) return;
    let c; try{ c = await rpc('rollup_candidates', { p_site: state.siteId, p_level: level, p_date: d }); }
    catch(e){ $('#ruPick', box).innerHTML = '<p class="err">' + esc(errText(e)) + '</p>'; return; }
    const pick = (id, ok, label, extra, own, skip) => '<label class="chk ru-pick' + (ok ? '' : ' off') + '"><input type="checkbox" data-id="' + id + '"' + (own ? ' data-own="1"' : '') + (ok && (prev && keepIds.size ? keepIds.has(id) : !skip) ? ' checked' : '') + (ok ? '' : ' disabled') + '> <span>' + label + '</span>' + (extra || '') + '</label>';
    let h = '';
    if(level === 'area'){
      const locs = (c.locations || []).filter((l) => l.reports.length);
      const waiting = locs.reduce((n, l) => n + l.reports.filter((r) => r.status !== 'approved').length, 0);
      h = locs.length ? locs.map((l) => '<div class="ru-loc"><h3>' + esc(l.name) + '</h3>' + l.reports.map((r) => pick(r.id, r.status === 'approved' && free(r),
          '<b class="num">' + esc(r.code || '') + '</b> ' + esc(r.author) + (r.floor ? ' · ' + esc(r.floor) : '') + ' · <span class="num">' + num(r.workers) + '</span> ' + esc(t('workers')), ' ' + statusBadge(r.status) + usedTag(r))).join('') + '</div>').join('')
        : '<p class="mute">' + esc(t('no_crew_reports_day')) + '</p>';
      if(waiting) h = '<div class="banner">⏳ ' + esc(t('ru_waiting_n', { n: waiting })) + '</div>' + h;
    } else {
      const areas = c.areas || [], own = c.own || [];
      h = level === 'cover' ? (own.length ? '' : '<p class="mute">' + esc(t('cover_none')) + '</p>') : '<h3 class="ru-h">🧩 ' + esc(t('area_reports')) + '</h3>' + (areas.length ? areas.map((x) => pick(x.id, x.status === 'approved' && free(x), '<b class="num">' + esc(x.code || '') + '</b> ' + esc(x.title) + ' · ' + esc(x.author) + ' · <span class="num">' + num(x.totals && x.totals.workers) + '</span> ' + esc(t('workers')), ' ' + ruBadge(x.status) + usedTag(x))).join('')
        : '<p class="mute">' + esc(t('no_area_reports_day')) + '</p>');
      // build 4.6: crew reports no engineer has sent up yet (the engineer was away); filed under that place's engineer
      if(own.length) h += '<h3 class="ru-h">👷 ' + esc(t('ru_loose')) + helpBtn('h_ru_loose') + '</h3>' + own.map((r) => pick(r.id, free(r), '<b class="num">' + esc(r.code || '') + '</b> ' + esc(r.location) + (r.floor ? ' · ' + esc(r.floor) : '') + ' · ' + esc(r.author || '') + ' · <span class="num">' + num(r.workers) + '</span> ' + esc(t('workers')) +
          (r.engineer ? '<br><small class="mute">' + esc(t('ru_filed_under', { n: r.engineer })) + '</small>' : '') + (r.engineer_here && free(r) ? '<br><small class="mute">ℹ️ ' + esc(t('cover_engineer_here')) + '</small>' : ''),
          ' ' + statusBadge(r.status) + usedTag(r), true, r.engineer_here)).join('');
    }
    if((c.mine || []).length && !prev) h += '<p class="hint">' + esc(t('ru_already', { n: c.mine.map((x) => x.code).join(', ') })) + '</p>';
    $('#ruPick', box).innerHTML = h; upd();
  };
  $('#ruPick', box).addEventListener('change', upd);
  $('#ruDate', box).addEventListener('change', load);
  load();
  $('#ruSend', box).addEventListener('click', async () => {
    const ch = $$('#ruPick input[data-id]:checked', box);
    const ids = ch.filter((i) => !i.dataset.own).map((i) => i.dataset.id), ownIds = ch.filter((i) => i.dataset.own).map((i) => i.dataset.id);
    const p = { id: prev ? prev.id : null, level, report_date: $('#ruDate', box).value, title: $('#ruTitle', box).value.trim(), notes: $('#ruNotes', box).value.trim(), signature: pad.data() };
    if(level === 'cover'){ p.level = 'area'; p.cover = true; p.report_ids = ownIds; }
    else if(level === 'area') p.report_ids = ids; else { p.child_ids = ids; p.report_ids = ownIds; }
    $('#ruSend', box).disabled = true; $('#ruErr', box).textContent = '';
    try{ const r = await rpc('send_rollup', { p_site: state.siteId, p }); close(); toast(t('sent_code', { code: r.code })); if(state.view === 'rollups') renderRollups(); else if(state.view === 'inbox') renderInbox(); openRollup(r.id); }
    catch(e){ $('#ruErr', box).textContent = errText(e); upd(); }
  });
}

// build 4.5: productivity by activity, one row per contractor, so the reader sees who did what.
function actTableHtml(list, period){
  if(!(list || []).length) return '';
  return '<h3 data-f="acts">' + esc(t('prod_by_activity')) + ' <small>' + actsShort(list) + '</small></h3><div class="scroll"><table class="sumtbl acttbl"><thead><tr><th>' + esc(t('activity')) + '</th><th>' + esc(t('agency')) + '</th><th class="n">' + esc(t(period ? 'worker_days' : 'workers')) + '</th><th class="n">' + esc(t('actual')) + '</th><th class="n">' + esc(t('target')) + '</th><th>' + esc(t('k_eff')) + '</th></tr></thead><tbody>' +
    list.map((a, i) => { const first = !i || list[i - 1].label !== a.label;
      return '<tr' + (first && i ? ' class="grp"' : '') + '><td>' + (first ? '<b>' + esc(a.label) + '</b> <span class="mute">(' + esc(a.unit) + ')</span>' : '<span class="mute">〃</span>') + '</td><td>' + esc(a.contractor || '—') + (a.kind ? ' <span class="mute">(' + esc(t('kind_' + a.kind)) + ')</span>' : '') + '</td>' +
        '<td class="n num">' + num(a.workers) + '</td><td class="n num">' + num(a.quantity, 1) + openQty(a) + '</td><td class="n num">' + expCell(a) + '</td><td>' + effBadge(a.eff, false, noNorm(a)) + '</td></tr>'; }).join('') + '</tbody></table></div>';
}
function figuresHtml(f, withAuthors, noKpis){
  const k = f.totals || {};
  let h = noKpis ? '' : '<div class="kpis">' +
    '<div class="kpi hero lv-' + effClass(k.eff) + '"><span>' + esc(t('k_eff')) + '</span>' + effBig(k.eff) + effNote(k.eff, +k.reports, +k.incomplete) + '</div>' +
    '<div class="kpi"><span>' + esc(t('k_labour')) + '</span><b class="num">' + num(k.workers) + '</b></div>' +
    '<div class="kpi"><span>' + esc(t('k_manhours')) + '</span><b class="num">' + num(k.manhours, 1) + '</b></div>' +
    '<div class="kpi"><span>' + esc(t('reports')) + '</span><b class="num">' + num(k.reports) + '</b><small>' + esc(t('approved_n', { n: num(k.approved) })) + '</small></div>' +
    '<div class="kpi"><span>' + esc(t('k_lost')) + '</span><b class="num">' + num(k.lost, 1) + '</b></div></div>' + effKey();
  if(withAuthors) h += (f.by_author || []).map((a) => '<div class="card ru-sec" data-fold="ruBy"><h2>👷 ' + esc(a.author_name) + ' <small class="mute"><span class="num">' + num(a.workers) + '</span> ' + esc(t('workers')) + ' · <span class="num">' + num(a.manhours, 1) + '</span> ' + esc(t('manhrs')) + '</small> ' + effCell(a.eff) + '</h2>' +
    '<div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('report_no')) + '</th><th>' + esc(t('agency')) + '</th><th>' + esc(t('location')) + '</th><th>' + esc(t('floor_zone')) + '</th><th class="n">' + esc(t('workers')) + '</th><th class="n">' + esc(t('k_manhours')) + '</th><th>' + esc(t('k_eff')) + '</th><th>' + esc(t('status')) + '</th></tr></thead><tbody>' +
    a.reports.map((r) => '<tr class="tap"' + tapAttr({ report: r.id }, r.code) + '><td class="num">' + esc(r.code || '') + '</td><td><b>' + esc(r.contractor || '—') + '</b>' + (r.kind ? '<br><span class="mute">' + esc(t('kind_' + r.kind)) + '</span>' : '') + '</td><td>' + esc(r.location) + '</td><td>' + esc(r.floor || '') + '</td><td class="n num">' + num(r.workers) + '</td><td class="n num">' + num(r.manhours, 1) + '</td><td>' + effCell(r.eff, true) + '</td><td>' + statusIcon(r.status) + '</td></tr>').join('') + '</tbody></table></div></div>').join('') + ((f.by_author || []).length ? tableLegend('st') : '');
  h += actTableHtml(f.by_activity) + contractorTableHtml(f.by_contractor);
  return h;
}

async function openRollup(id){
  const m = openModal('<p class="empty">' + esc(t('loading')) + '</p>', null, { noFocus: true });
  m.box.parentNode.classList.add('wide');
  let d; try{ d = await rpc('get_rollup', { p_id: id }); }catch(e){ m.box.innerHTML = modalHead('') + '<p class="err">' + esc(errText(e)) + '</p>'; return; }
  const x = d.rollup, c = d.can || {}, isArea = x.level === 'area';
  const STEP = { send: t('ev_send'), resend: t('ev_resend'), verify: t('ev_verify'), approve: t('ev_approve'), verify_approve: t('ev_verify_approve'), accept: t('ev_accept'), return: t('ev_return'), send_back: t('ev_send_back') };
  const kind = t(isArea ? 'area_report' : 'manager_report');
  m.box.innerHTML = printHead(kind + ' ' + (x.code || ''), esc(x.title + ' · ' + fmtDate(x.report_date)), t('ru_title')) +
    modalHead('<span class="num" style="color:var(--red)">' + esc(x.code || '') + '</span> ' + esc(x.title)) +
    '<p style="margin:-4px 0 6px">' + esc(kind) + ' · ' + esc(fmtDate(x.report_date)) + ' · ' + ruBadge(x.status) + (x.late ? ' <span class="badge b-warn">' + esc(t('late')) + '</span>' : '') + (x.approved_late ? ' <span class="badge b-warn">' + esc(t('approved_late')) + '</span>' : '') + '</p>' +
    '<p class="mute">' + esc(t('prepared_by')) + ': <b>' + esc(x.author_name) + '</b> (' + esc(roleName(x.author_role)) + ')' + (x.cover ? ' · ' + esc(d.engineers ? t('cover_for', { n: d.engineers }) : t('cover_own')) : '') + '</p>' +
    sentBackBanner(d.events, x.status) +
    (d.changed ? '<div class="banner" style="border-color:var(--rose)">⚠️ ' + esc(t('ru_changed')) +
      // build 4.0: what it said when it was signed, next to what it says now
      (x.signed_totals ? '<br>' + esc(t('ru_signed_vs_now', { w: num(x.signed_totals.workers), m: num(x.signed_totals.manhours, 1),
        w2: num((d.figures.totals || {}).workers), m2: num((d.figures.totals || {}).manhours, 1) })) : '') + '</div>' : '') +
    figuresHtml(d.figures, isArea) +
    (!isArea ? (d.children || []).map((ch) => '<div class="card ru-sec" data-fold="ruArea"><h2>🧩 <span class="num">' + esc(ch.code || '') + '</span> ' + esc(ch.title) + ' <small class="mute">' + esc(ch.author) + ' · ' + esc(t('ru_' + ch.status)) + '</small></h2>' +
        '<div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('foreman_col')) + '</th><th class="n">' + esc(t('workers')) + '</th><th class="n">' + esc(t('manhrs')) + '</th><th>' + esc(t('k_eff')) + '</th></tr></thead><tbody>' +
        (ch.figures.by_author || []).map((a) => '<tr><td>' + esc(a.author_name) + '<br><span class="mute">👷 ' + esc([...new Set((a.reports || []).map((r) => r.contractor || '—'))].join(', ')) + '</span></td><td class="n num">' + num(a.workers) + '</td><td class="n num">' + num(a.manhours, 1) + '</td><td>' + (effCell(a.eff) || '–') + '</td></tr>').join('') +
        '<tr><td><b>' + esc(t('total')) + '</b></td><td class="n num"><b>' + num(ch.figures.totals.workers) + '</b></td><td class="n num"><b>' + num(ch.figures.totals.manhours, 1) + '</b></td><td><b>' + pct(ch.figures.totals.eff) + '</b></td></tr></tbody></table></div>' +
        actTableHtml(ch.figures.by_activity) + contractorTableHtml(ch.figures.by_contractor) +
        '<button class="btn s noprint" data-ru="' + ch.id + '">' + esc(t('open')) + '</button></div>').join('') : '') +
    (!isArea ? (d.loose || []).map((g) => '<div class="card ru-sec" data-fold="ruLoose"><h2>👷 ' + esc(g.location) + ' <small class="mute">' + esc(g.engineer ? t('ru_filed_under', { n: g.engineer }) : t('ru_no_area_report')) + '</small></h2>' +
        '<p class="hint" style="margin:0 0 6px">' + esc(t('ru_loose_note')) + '</p>' + figuresHtml(g.figures, true, true) + '</div>').join('') : '') +
    (x.notes ? '<div class="card"><h2>📝 ' + esc(t('ru_notes')) + '</h2><p style="white-space:pre-wrap;margin:0">' + esc(x.notes) + '</p></div>' : '') +
    '<div class="card signoffs" data-fold="rSign"><h2>' + esc(t('signoffs')) + cnt(d.events.length) + '</h2><div class="scroll"><table><thead><tr><th>' + esc(t('step')) + '</th><th>' + esc(t('name')) + '</th><th>' + esc(t('signature')) + '</th><th>' + esc(t('date_time')) + '</th><th>' + esc(t('comment')) + '</th></tr></thead><tbody>' +
      d.events.map((ev) => '<tr><td><b>' + esc(STEP[ev.action] || ev.action) + '</b></td><td>' + esc(ev.name) + '<br><span class="mute">' + esc(roleName(ev.role)) + '</span></td><td>' + sigCell(ev) + '</td><td class="num">' + esc(fmtTime(ev.at)) + '</td><td>' + esc(ev.comment || '') + '</td></tr>').join('') +
    '</tbody></table></div></div>' +
    '<div class="card" id="ruCom"></div>' +
    '<div class="row noprint" style="margin-bottom:8px">' +
      (c.verify_approve ? '<button class="btn p grow" data-act="verify_approve">✓ ' + esc(t('verify_approve')) + '</button>' : '') +
      (c.verify ? '<button class="btn ' + (c.verify_approve ? '' : 'p ') + 'grow" data-act="verify">' + (c.verify_approve ? '' : '✓ ') + esc(t(c.verify_approve ? 'verify_only' : 'verify')) + '</button>' : '') +
      (c.approve ? '<button class="btn p grow" data-act="approve">✓ ' + esc(t('approve')) + '</button>' : '') +
      (c.accept ? '<button class="btn p grow" data-act="accept">✓ ' + esc(t('accept')) + '</button>' : '') +
      (c.return ? '<button class="btn d grow" data-act="return">↩ ' + esc(t('return')) + '</button>' : '') +
      (c.send_back ? '<button class="btn d grow" data-act="send_back">↩ ' + esc(t('send_back')) + '</button>' : '') +
      (c.resend ? '<button class="btn grow" data-act="resend">✎ ' + esc(t('send_again')) + '</button>' : '') +
      '<button class="btn grow" data-act="dl">📤 ' + esc(t('share')) + '</button><button class="btn grow" data-act="print">🖨 ' + esc(t('print_pdf')) + '</button></div>';
  boxUp(m.box, 'ru'); $$('.ru-sec', m.box).forEach((s) => boxUp(s, 'ru2'));
  drawComments($('#ruCom', m.box), { rollup_id: x.id }, d.comments);
  const again = () => { m.close(); openRollup(x.id); if(state.view === 'rollups') renderRollups(); else if(state.view === 'inbox') renderInbox(); };
  m.box.addEventListener('click', (e) => {
    const ru = e.target.closest('[data-ru]'); if(ru){ openRollup(ru.dataset.ru); return; }
    const b = e.target.closest('[data-act]'); if(!b) return;
    const a = b.dataset.act;
    if(a === 'print') return printModal();
    if(a === 'resend'){ m.close(); return newRollup(x.cover ? 'cover' : x.level, x); }
    if(a === 'dl') return downloadMenu(b, (k) => saveTables('AHCD ' + (x.code || 'report') + ' ' + x.report_date, kind + ' ' + (x.code || '') + ' · ' + x.title + ' · ' + fmtDate(x.report_date), [
      { title: t('foreman_col'), rows: (d.figures.by_author || []).map((r) => ({ [t('foreman_col')]: r.author_name, [t('workers')]: r.workers, [t('k_manhours')]: r.manhours, [t('k_eff')]: r.eff == null ? '' : Math.round(r.eff * 100) + '%' })) },
      { title: t('reports'), rows: (d.figures.by_author || []).flatMap((a) => (a.reports || []).map((r) => ({ [t('report_no')]: r.code || '', [t('foreman_col')]: a.author_name, [t('agency')]: r.contractor || '', [t('location')]: r.location, [t('floor_zone')]: r.floor || '', [t('workers')]: r.workers, [t('k_manhours')]: r.manhours, [t('k_eff')]: r.eff == null ? '' : Math.round(r.eff * 100) + '%' }))) },
      { title: t('prod_by_activity'), rows: (d.figures.by_activity || []).map((r) => ({ [t('activity')]: r.label, [t('agency')]: r.contractor || '', [t('unit')]: r.unit, [t('workers')]: r.workers, [t('actual')]: r.quantity, [t('target')]: r.target ?? t('no_norm_set'), [t('k_eff')]: r.eff == null ? '' : Math.round(r.eff * 100) + '%' })) },
      { title: t('agencies'), rows: (d.figures.by_contractor || []).map((r) => ({ [t('agency')]: r.name, [t('by_trade_short')]: (r.trades || []).map((y) => y.label + ' ' + y.workers).join(', '), [t('workers')]: r.workers, [t('k_manhours')]: r.manhours, [t('work_done_short')]: (r.work || []).map((y) => y.label + ' ' + y.quantity + ' ' + y.unit).join(', ') })) },
      { title: t('labour_by_trade'), rows: (d.figures.by_trade || []).map((r) => ({ [t('trade')]: r.label, [t('workers')]: r.workers })) },
      { title: t('signoffs'), rows: d.events.map((ev) => ({ [t('step')]: STEP[ev.action] || ev.action, [t('name')]: ev.name, [t('date_time')]: fmtTime(ev.at), [t('comment')]: ev.comment || '' })) }], k));
    reviewRollup(x, a, again);
  });
}
function reviewRollup(x, action, done){
  const needsSig = action === 'approve' || action === 'verify_approve', needsComment = action === 'return' || action === 'send_back';
  const title = t(action === 'send_back' ? 'send_back' : action);
  openModal(modalHead(esc(title) + ': ' + esc(x.code || '') + ' ' + esc(x.title)) +
    '<div class="stamp">' + esc(state.me.full_name) + '<small>' + esc(roleName(state.me.role)) + ' · ' + esc(site().name) + '</small></div>' +
    '<label class="f" for="rvCom" style="margin-top:12px">' + esc(t('comment')) + (needsComment ? ' *' : ' (' + t('optional') + ')') + '</label><textarea id="rvCom" maxlength="1000" placeholder="' + esc(needsComment ? t('say_what_to_fix') : '') + '"></textarea>' +
    (needsSig ? '<label class="f" style="margin-top:12px">' + esc(t('sign_here')) + ' *</label><canvas class="sigpad" id="rvPad" aria-label="' + esc(t('sign_here')) + '"></canvas>' +
      '<div class="row" style="margin-top:6px"><button class="btn s" id="rvClear" type="button">' + esc(t('clear')) + '</button><span class="mute grow">' + esc(t('sign_help')) + '</span></div>' : '<p class="hint">' + esc(t(needsComment ? 'goes_back_down' : action === 'accept' ? 'accept_no_sign' : 'verify_no_sign')) + '</p>') +
    '<p class="err" id="rvErr" role="alert"></p><button class="btn ' + (needsComment ? 'd' : 'p') + ' block" id="rvOk">' + esc(needsSig ? t('sign_and', { a: title }) : title) + '</button>',
    (box, close) => {
      const pad = needsSig ? sigPad($('#rvPad', box), () => upd()) : null, com = $('#rvCom', box), ok = $('#rvOk', box);
      const upd = () => { ok.disabled = (pad && !pad.drawn()) || (needsComment && !com.value.trim()); };
      com.addEventListener('input', upd); if(pad) $('#rvClear', box).addEventListener('click', () => { pad.clear(); upd(); }); upd();
      ok.addEventListener('click', async () => {
        ok.disabled = true; $('#rvErr', box).textContent = '';
        try{ await rpc('review_rollup', { p_id: x.id, p_action: action, p_signature: pad ? pad.data() : '', p_comment: com.value.trim() }); close(); toast(t('done_' + action)); done(); }
        catch(e){ $('#rvErr', box).textContent = errText(e); upd(); }
      });
    }, { sticky: true });
}

/* ------------------------------------------------------------ my people */
async function renderTeam(){
  if(!(can('manage_team') || isAdmin())){ go('more'); return; }
  $('#view').innerHTML = '<button class="btn s" data-go="more" style="margin-bottom:10px">← ' + esc(t('back')) + '</button>' +
    '<h1 style="font-size:20px;margin-bottom:10px">👥 ' + esc(t('my_people')) + helpBtn('my_people_sub h_my_people') + '</h1><div id="tmBody">' + skeleton() + '</div>';
  let d; try{ d = await rpc('my_team', { p_site: state.siteId }); }catch(e){ $('#tmBody').innerHTML = '<div class="card empty">' + esc(errText(e)) + '</div>'; return; }
  if(state.view !== 'team') return;
  $('#tmBody').innerHTML = d.people.length ? '<div class="sheet cards" style="max-height:none"><table class="people"><thead><tr><th>' + esc(t('name')) + '</th><th>' + esc(t('role')) + '</th><th>' + esc(t('reports_to')) + '</th><th>' + esc(t('deadline')) + '</th><th>' + esc(t('status')) + '</th></tr></thead><tbody>' +
    d.people.map((p) => '<tr tabindex="0" data-p="' + p.id + '"><td><b>' + esc(p.full_name) + '</b>' + (Object.keys(p.overrides || {}).length ? ' <span class="badge b-warn">' + esc(t('own_ticks')) + '</span>' : '') + '</td><td>' + esc(roleName(p.role)) + '</td><td>' + esc(p.reports_to_name || '–') + '</td><td class="num">' + esc(p.due_time || '–') + '</td><td>' +
      (!p.active ? '<span class="badge b-bad">' + esc(t('switched_off')) + '</span>' : p.away ? '<span class="badge b-warn">🏖 ' + esc(t('away')) + '</span>' : esc(t('active'))) + '</td></tr>').join('') + '</tbody></table></div>'
    : '<div class="card empty">' + esc(t('no_people_under')) + '</div>';
  const open = (id) => teamForm(d.people.find((p) => p.id === id), d);
  const tb = $('#tmBody tbody'); if(tb){ tb.addEventListener('click', (e) => { const tr = e.target.closest('[data-p]'); if(tr) open(tr.dataset.p); }); tb.addEventListener('keydown', (e) => { if(e.key === 'Enter'){ const tr = e.target.closest('[data-p]'); if(tr) open(tr.dataset.p); } }); }
}
function teamForm(p, d){
  openModal(modalHead('👤 ' + esc(p.full_name)) + '<p class="mute" style="margin-top:-6px">' + esc(roleName(p.role)) + '</p>' +
    '<div class="row"><div class="grow"><label class="f" for="tmTo">' + esc(t('reports_to')) + helpBtn('h_reports_to') + '</label><select id="tmTo"><option value="">–</option>' +
      d.can_assign.filter((x) => x.id !== p.id).map((x) => '<option value="' + x.id + '"' + (x.id === p.reports_to ? ' selected' : '') + '>' + esc(x.full_name + ' · ' + roleName(x.role)) + '</option>').join('') + '</select></div>' +
      '<div style="flex:0 1 150px"><label class="f" for="tmDue">' + esc(t('deadline')) + helpBtn('h_deadline') + '</label><input type="time" id="tmDue" value="' + esc(p.due_time || '') + '"></div></div>' +
    '<label class="chk" style="margin-top:10px"><input type="checkbox" id="tmAway"' + (p.away ? ' checked' : '') + '> 🏖 ' + esc(t('away_tick')) + '</label><p class="hint">' + esc(t('h_away')) + '</p>' +
    '<h3 style="margin:12px 0 6px;font-size:15px">' + esc(t('own_ticks')) + '</h3><table><tbody>' +
      d.perm_keys.map((k) => { const o = (p.overrides || {})[k.key];
        return '<tr><td>' + esc(t('perm_' + k.key)) + '</td><td><select data-perm="' + k.key + '" style="min-width:150px"><option value=""' + (o === undefined ? ' selected' : '') + '>' + esc(t('as_role', { v: p.perms[k.key] && o === undefined ? t('yes') : o === undefined ? t('no') : '…' })) + '</option><option value="1"' + (o === true ? ' selected' : '') + '>' + esc(t('yes')) + '</option><option value="0"' + (o === false ? ' selected' : '') + '>' + esc(t('no')) + '</option></select></td></tr>'; }).join('') +
    '</tbody></table><p class="err" id="tmErr" role="alert"></p><button class="btn p block" id="tmSave">' + esc(t('save')) + '</button>',
    (box, close) => $('#tmSave', box).addEventListener('click', async () => {
      const perms = {}; $$('[data-perm]', box).forEach((s) => { const v = s.value === '' ? null : s.value === '1', old = (p.overrides || {})[s.dataset.perm]; if((old === undefined ? null : old) !== v) perms[s.dataset.perm] = v; });
      try{ await rpc('team_update', { p_site: state.siteId, p_user: p.id, p: { reports_to: $('#tmTo', box).value, due_time: $('#tmDue', box).value, away: $('#tmAway', box).checked, perms } }); close(); toast(t('saved')); renderTeam(); }
      catch(e){ $('#tmErr', box).textContent = errText(e); }
    }));
}

/* --------------------------------------------------------------- targets */
const WEEK_DAYS = [1, 2, 3, 4, 5, 6, 7];
function targetRowsHtml(rows, compact){
  if(!rows.length) return '<p class="mute" style="margin:0">' + esc(t('no_targets')) + '</p>';
  return '<div class="tgts">' + rows.map((r) => {
    const p = +r.target > 0 ? (+r.actual || 0) / +r.target : null, cls = effClass(p);
    const act = (state.data.activities || []).find((a) => a.id === r.activity_id);
    return '<div class="tgt"><div class="tgt-h">' + picSpan('activity', act && act.key) + '<b>' + esc(r.activity) + '</b>' + (r.location ? '<span class="mute">' + esc(r.location) + '</span>' : '<span class="mute">' + esc(t('whole_site')) + '</span>') +
      (compact ? '' : '<span class="mute">' + esc(t(r.period === 'week' ? 'weekly' : 'daily')) + '</span>') + '<span class="badge ' + cls + '"><span class="num">' + (p == null ? '–' : Math.round(p * 100) + '%') + '</span></span></div>' +
      '<div class="trk big"><i class="c-' + cls + '" style="width:' + Math.min(100, 100 * (p || 0)).toFixed(1) + '%"></i></div>' +
      '<div class="tgt-f mute"><span>' + esc(t('target_set')) + ' <b class="num">' + num(r.target, 1) + '</b> ' + esc(r.unit) + '</span><span>' + esc(t('actual')) + ' <b class="num">' + num(r.actual, 1) + '</b> ' + esc(r.unit) + '</span></div></div>';
  }).join('') + '</div>';
}
async function openTargets(after){
  if(!(can('set_targets') || isAdmin())) return;
  let list = [];
  try{ list = await rpc('targets', { p_site: state.siteId }); }catch(e){ toast(errText(e)); return; }
  const d = state.data;
  const form = (x) => { const days = x ? x.days : [1, 2, 3, 4, 6, 7], per = x ? x.period : 'day';
    return '<div class="card" style="margin:0 0 10px"><div class="row">' +
      '<div style="flex:2 1 200px"><label class="f" for="tgAct">' + esc(t('activity')) + '</label><select id="tgAct">' + d.activities.map((a) => '<option value="' + a.id + '"' + (x && x.activity_id === a.id ? ' selected' : '') + '>' + pic('activity', a.key) + ' ' + esc(L(a.labels, a.key)) + ' (' + esc(a.unit) + ')</option>').join('') + '</select></div>' +
      '<div style="flex:1 1 150px"><label class="f" for="tgLoc">' + esc(t('location')) + '</label><select id="tgLoc">' + (isAdmin() || can('all_locations') ? '<option value="">' + esc(t('whole_site')) + '</option>' : '') + d.locations.filter((l) => l.mine).map((l) => '<option value="' + l.id + '"' + (x && x.location_id === l.id ? ' selected' : '') + '>' + esc(l.name) + '</option>').join('') + '</select></div></div>' +
      '<div class="row" style="margin-top:8px"><div style="flex:1 1 180px"><label class="f">' + esc(t('target_period')) + helpBtn('h_target_period') + '</label><div class="seg" id="tgPer" role="group">' +
        ['day', 'week'].map((k) => '<button type="button" data-v="' + k + '" aria-pressed="' + (per === k) + '">' + esc(t(k === 'day' ? 'daily' : 'weekly')) + '</button>').join('') + '</div></div>' +
      '<div style="flex:1 1 140px"><label class="f" for="tgQty">' + esc(t('target_qty')) + '</label><div class="qty"><input id="tgQty" inputmode="decimal" value="' + esc(x ? x.quantity : '') + '"><button type="button" class="btn s calc" id="tgCalc" aria-label="' + esc(t('calculator')) + '">🧮</button></div></div></div>' +
      '<label class="f" style="margin-top:8px">' + esc(t('working_days')) + helpBtn('h_working_days') + '</label><div class="chips" id="tgDays">' + WEEK_DAYS.map((k) => '<button type="button" class="chip" data-d="' + k + '" aria-pressed="' + days.includes(k) + '">' + esc(dayName(k)) + '</button>').join('') + '</div>' +
      '<div class="row" style="margin-top:8px"><div class="grow"><label class="f" for="tgStart">' + esc(t('from')) + '</label><input type="date" id="tgStart" value="' + esc(x ? x.start_date : todayStr()) + '"></div>' +
        '<div class="grow"><label class="f" for="tgEnd">' + esc(t('to')) + ' (' + esc(t('optional')) + ')</label><input type="date" id="tgEnd" value="' + esc(x && x.end_date || '') + '"></div></div>' +
      '<label class="f" for="tgNote" style="margin-top:8px">' + esc(t('note')) + ' (' + esc(t('optional')) + ')</label><input id="tgNote" maxlength="300" value="' + esc(x ? x.note : '') + '">' +
      '<p class="hint" id="tgEg"></p><p class="err" id="tgErr" role="alert"></p><div class="row"><button class="btn p grow" id="tgSave" data-id="' + (x ? x.id : '') + '">' + esc(t('save')) + '</button>' +
      (x ? '<button class="btn d" id="tgDel" data-id="' + x.id + '">' + esc(t('remove')) + '</button>' : '') + '</div></div>'; };
  const body = () => '<div id="tgForm">' + form(null) + '</div>' + (list.length ? '<div class="scroll"><table><thead><tr><th>' + esc(t('activity')) + '</th><th>' + esc(t('location')) + '</th><th class="n">' + esc(t('target_qty')) + '</th><th>' + esc(t('target_period')) + '</th><th>' + esc(t('from')) + '</th><th></th></tr></thead><tbody>' +
    list.map((x) => '<tr><td>' + esc(x.activity) + '</td><td>' + esc(x.location || t('whole_site')) + '</td><td class="n num">' + num(x.quantity, 1) + ' ' + esc(x.unit) + '</td><td>' + esc(t(x.period === 'week' ? 'weekly' : 'daily')) + '</td><td class="num">' + esc(fmtDate(x.start_date)) + (x.end_date ? ' – ' + esc(fmtDate(x.end_date)) : '') + '</td><td><button class="btn s" data-edit="' + x.id + '">' + esc(t('edit')) + '</button></td></tr>').join('') + '</tbody></table></div>' : '');
  openModal(modalHead('🎯 ' + esc(t('plan_targets')) + helpBtn('h_targets')) + '<div id="tgBody">' + body() + '</div>', (box) => {
    const example = () => { const eg = $('#tgEg', box); if(!eg) return; const per = ($('#tgPer [aria-pressed=true]', box) || {}).dataset; const n = $$('#tgDays [aria-pressed=true]', box).length, q = evalSum($('#tgQty', box).value);
      eg.textContent = per && per.v === 'week' && n && q > 0 ? t('target_split_eg', { n: num(q / n, 1), d: n }) : ''; };
    box.addEventListener('input', example);
    box.addEventListener('click', async (e) => {
      const seg = e.target.closest('#tgPer [data-v]'); if(seg){ $$('#tgPer [data-v]', box).forEach((b) => b.setAttribute('aria-pressed', b === seg)); example(); return; }
      const dy = e.target.closest('#tgDays [data-d]'); if(dy){ dy.setAttribute('aria-pressed', dy.getAttribute('aria-pressed') !== 'true'); example(); return; }
      if(e.target.closest('#tgCalc')){ const a = d.activities.find((x) => x.id === $('#tgAct', box).value); openCalc(a && a.unit, $('#tgQty', box).value, (v) => { $('#tgQty', box).value = v; example(); }); return; }
      const ed = e.target.closest('[data-edit]'); if(ed){ $('#tgForm', box).innerHTML = form(list.find((x) => x.id === ed.dataset.edit)); example(); $('#tgForm', box).scrollIntoView({ block: 'start' }); return; }
      const sv = e.target.closest('#tgSave'), dl = e.target.closest('#tgDel'); if(!sv && !dl) return;
      try{
        if(dl){ if(!await confirmBox(t('remove_target_q'), t('remove'))) return; await rpc('delete_target', { p_site: state.siteId, p_id: dl.dataset.id }); }
        else await rpc('save_target', { p_site: state.siteId, p: { id: sv.dataset.id || null, activity_id: $('#tgAct', box).value, location_id: $('#tgLoc', box).value || null,
          period: ($('#tgPer [aria-pressed=true]', box) || { dataset: { v: 'day' } }).dataset.v, quantity: evalSum($('#tgQty', box).value),
          days: $$('#tgDays [aria-pressed=true]', box).map((b) => +b.dataset.d), start_date: $('#tgStart', box).value || null, end_date: $('#tgEnd', box).value || null, note: $('#tgNote', box).value.trim() } });
        toast(t('saved')); list = await rpc('targets', { p_site: state.siteId }); $('#tgBody', box).innerHTML = body(); if(after) after();
      }catch(x){ const er = $('#tgErr', box); if(er) er.textContent = errText(x); }
    });
  });
}
// The report form: today's target beside each activity line.
let entryTargets = { key: '', rows: [] };
async function loadEntryTargets(){
  if(!entry || !entry.location_id || !entry.report_date) { entryTargets = { key: '', rows: [] }; paintEntryTargets(); return; }
  const key = entry.location_id + ':' + entry.report_date;
  // build 5.3: asked again every time the form opens or its place or date changes; the last answer shows meanwhile
  if(entryTargets.key !== key) entryTargets = { key, rows: [] };
  paintEntryTargets();
  let rows; try{ rows = await rpc('target_progress', { p_site: state.siteId, p_from: entry.report_date, p_to: entry.report_date, p_location: entry.location_id }); }catch(e){ return; }
  if(entryTargets.key === key){ entryTargets.rows = rows; paintEntryTargets(); }
}
function paintEntryTargets(){
  $$('#eWork [data-tgt]').forEach((el) => {
    const r = (entryTargets.rows || []).find((x) => x.activity_id === el.dataset.tgt && +x.target > 0);
    el.innerHTML = r ? '🎯 ' + esc(t('todays_target')) + ' <b class="num">' + num(r.target, 1) + '</b> ' + esc(r.unit) + (+r.actual ? ' · ' + esc(t('done_so_far', { n: num(r.actual, 1) })) : '') : '';
  });
  const box = $('#eTargets'); if(!box) return;
  const rows = (entryTargets.rows || []).filter((x) => +x.target > 0);
  box.innerHTML = rows.length ? '<div class="banner tgt-banner">🎯 <b>' + esc(t('todays_targets')) + ':</b> ' + rows.map((r) => esc(r.activity) + ' <b class="num">' + num(r.target, 1) + '</b> ' + esc(r.unit)).join(' · ') + '</div>' : '';
}

/* ------------------------------------------------------ dashboard extras */
async function loadDashExtras(r, filt, mode){
  dashPlant(filt);
  if($('#dGoing') && can('see_split')) boardHours(filt, mode).then((h) => { const g = $('#dGoing'); if(!g || !h || !h.split || !h.activities.length) return;
    g.innerHTML = progressHtml(r.plans || [], h, null, { loc: (filt.locations || [])[0], act: filt.activity_id, trade: filt.trade_id, agency: filt.agency_id }); if($('#dPlans')) $('#dPlans').remove(); });
  const tg = $('#dTargets');
  if(tg){
    let rows = [];
    try{ rows = await rpc('target_progress', { p_site: state.siteId, p_from: filt.from, p_to: filt.to, p_location: (filt.locations || [])[0] || null }); }catch(e){ rows = []; }
    if(!$('#dTargets')) return;
    const setter = can('set_targets') || isAdmin();
    if(rows.length || setter) tg.innerHTML = '<h2>🎯 ' + esc(t('target_vs_actual')) + helpBtn('h_target_vs_actual') + cnt(rows.length) + (setter ? '<button class="btn s fold-act noprint" id="dTgEdit">✎ ' + esc(t('set_targets')) + '</button>' : '') + '</h2>' + targetRowsHtml(rows);
    else tg.hidden = true;
    const b = $('#dTgEdit'); if(b) b.addEventListener('click', () => openTargets(() => renderDashboard()));
  }
  const sp = $('#dSplit'), ag = r.by_agency || [];
  if(sp){
    const sum = (k, f) => ag.filter((a) => (a.kind || 'none') === k).reduce((n, a) => n + (+a[f] || 0), 0);
    const parts = [['direct', '🏠'], ['sub', '🤝'], ['supply', '👥'], ['plant', '🏗️'], ['none', '❔']].map(([k, ic]) => ({ k, ic, w: sum(k, 'workers'), mh: sum(k, 'manhours') })).filter((x) => x.w > 0);
    const tot = parts.reduce((n, x) => n + x.w, 0);
    if(tot) sp.innerHTML = '<h2>' + esc(t('direct_vs_sub')) + helpBtn('h_direct_sub') + ' <small>' + num(tot) + ' ' + esc(t('workers')) + '</small></h2><div class="split">' + parts.map((x) => '<i class="sp-' + x.k + '" style="width:' + (100 * x.w / tot).toFixed(1) + '%"></i>').join('') + '</div>' +
      '<div class="split-l">' + parts.map((x) => '<span><span class="sw sp-' + x.k + '"></span>' + x.ic + ' ' + esc(t('kind_' + x.k)) + ': <b class="num">' + num(x.w) + '</b> (' + Math.round(100 * x.w / tot) + '%) · <span class="num">' + num(x.mh, 1) + '</span> ' + esc(t('manhrs')) + '</span>').join('') + '</div>';
    else sp.hidden = true;
  }
  const cs = $('#dCost');
  if(cs && can('see_costs')){
    let c; try{ c = await rpc('cost_summary', { p_site: state.siteId, f: filt }); }catch(e){ cs.hidden = true; return; }
    if(!$('#dCost')) return;
    cs.hidden = false;
    // build 4.0: one cost card: labour + plant = site cost, each on its own line
    const plc = c.plant || {}, withPlant = +plc.cost > 0 || c.plant_site_only;
    cs.innerHTML = '<h2>💰 ' + esc(withPlant ? t('cost_h') : t('labour_cost')) + helpBtn('h_cost') + ' <small>' + num(withPlant ? c.site_total : c.total) + ' ' + esc(t('currency')) + '</small></h2>' +
      '<div class="kpis">' + (withPlant ? '<div class="kpi hero"><span>' + esc(t('site_total')) + '</span><b class="num">' + num(c.site_total) + '</b><small>' + esc(t('currency')) + ' · ' + esc(t('labour_plus_plant')) + '</small></div>' : '') +
      '<div class="kpi"><span>' + esc(t('labour_cost')) + '</span><b class="num">' + num(c.total) + '</b><small>' + esc(t('currency')) + '</small></div>' +
      (withPlant ? '<div class="kpi"><span>' + esc(t('plant_cost')) + '</span><b class="num">' + num(plc.cost) + '</b><small>' + esc(t('currency')) + '</small></div>' : '') +
      '<div class="kpi"><span>' + esc(t('cost_per_mh')) + '</span><b class="num">' + num(c.per_mh, 2) + '</b><small>' + esc(t('currency')) + ' · ' + esc(t('labour_only')) + '</small></div></div>' +
      (+c.missing_rates ? '<p class="hint">⚠️ ' + esc(t('missing_rates', { n: c.missing_rates })) + '</p>' : '') +
      // build 4.0: cost per unit is labour only; plant is a site total (machine hours x rate), not split over activities
      ((c.by_activity || []).length ? '<div class="scroll"><table><thead><tr><th>' + esc(t('activity')) + '</th><th>' + esc(t('agency')) + '</th><th class="n">' + esc(t('actual')) + '</th><th class="n">' + esc(t('labour_cost')) + '</th><th class="n">' + esc(t('cost_per_unit')) + '<br><small class="mute">' + esc(t('labour_only')) + '</small></th></tr></thead><tbody>' +
        c.by_activity.map((a) => '<tr><td>' + esc(a.label) + '</td><td>' + esc(a.contractor || '—') + (a.kind ? ' <span class="mute">(' + esc(t('kind_' + a.kind)) + ')</span>' : '') + '</td><td class="n num">' + num(a.quantity, 1) + ' ' + esc(a.unit) + '</td><td class="n num">' + num(a.cost) + '</td>' +
          '<td class="n num"><b>' + (a.per_unit == null ? '–' : num(a.per_unit, 2)) + '</b> / ' + esc(a.unit) + '</td></tr>').join('') +
        (+c.unbooked > 0.5 ? '<tr id="dUnbooked"><td><i>' + esc(t('cost_unbooked')) + '</i></td><td></td><td class="n num">' + num(c.unbooked_mh, 1) + ' ' + esc(t('manhrs')) + '</td><td class="n num">' + num(c.unbooked) + '</td><td></td></tr>' : '') +
        '<tr><td><b>' + esc(t('total')) + '</b></td><td></td><td></td><td class="n num"><b>' + num(c.total) + '</b></td><td></td></tr>' +
        '</tbody></table></div>' + (withPlant ? '<p class="hint">🏗️ ' + esc(t('plant_not_split', { n: num((c.plant || {}).cost), i: num((c.plant || {}).idle_loss) })) + '</p>' : '') : '') +
      (c.plant && +c.plant.crew_on_reports > 0 ? '<p class="hint">👷 ' + esc(t('pl_crew_on_reports', { n: num(c.plant.crew_on_reports) })) + '</p>' : '') +
      (c.plant_site_only ? '<p class="hint">ℹ️ ' + esc(t('pl_site_only')) + '</p>' : '') +
      (+c.sub_cost > 0 ? '<p class="hint">🤝 ' + esc(t('cost_sub_note', { n: num(c.sub_cost) })) + '</p>' : '') +
      (c.ot_factor != null ? '<p class="hint">' + esc(t('cost_ot_note', { n: num(c.ot_factor, 2) })) + (c.offday_factor != null ? ' ' + esc(t('cost_offday_note', { n: num(c.offday_factor, 2) })) : '') + '</p>' : '') +
      ((c.by_contractor || []).length ? '<h3 style="margin:10px 0 6px;font-size:15px">' + esc(t('agencies')) + '</h3><p>' + c.by_contractor.map((x) => esc(x.name) + (x.kind ? ' <span class="mute">(' + esc(t('kind_' + x.kind)) + ')</span>' : '') + ' <b class="num">' + num(x.cost) + '</b>').join(' · ') + '</p>' + kindTotalsHtml(c.by_contractor, 'cost', 0) : '');
  }
}

/* ------------------------------------------------- all my sites (executive) */
async function openPortfolio(){
  const st = { range: 'week' };
  const { box } = openModal(modalHead('🌐 ' + esc(t('all_sites'))) + '<div class="row noprint"><div class="grow"><label class="f" for="pfRange">' + esc(t('period')) + '</label><select id="pfRange">' +
    [['today', t('today')], ['week', t('this_week')], ['month', t('this_month')]].map(([k, n]) => '<option value="' + k + '"' + (k === st.range ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></div></div><div id="pfBody">' + skeleton() + '</div>', null, { noFocus: true });
  box.parentNode.classList.add('wide');
  const draw = async () => {
    const [from, to] = rangeDates({ range: st.range });
    let rows; try{ rows = await rpc('portfolio', { f: { from, to } }); }catch(e){ $('#pfBody', box).innerHTML = '<p class="err">' + esc(errText(e)) + '</p>'; return; }
    $('#pfBody', box).innerHTML = '<div class="card" style="margin-top:10px"><div class="scroll"><table><thead><tr><th>' + esc(t('site')) + '</th><th class="n">' + esc(t('reports')) + '</th><th class="n">' + esc(t('workers')) + '</th><th class="n">' + esc(t('k_manhours')) + '</th><th>' + esc(t('k_eff')) + '</th><th class="n">' + esc(t('no_report_yet')) + '</th><th class="n">' + esc(t('area_ok_n')) + '</th><th class="n">🚩</th></tr></thead><tbody>' +
      rows.map((s) => '<tr class="tap" data-site="' + s.id + '"><td><b>' + esc(s.code) + '</b> ' + esc(s.name) + '</td><td class="n num">' + num(s.totals.reports) + '</td><td class="n num">' + num(s.totals.workers) + '</td><td class="n num">' + num(s.totals.manhours) + '</td><td>' + effBadge(s.totals.eff) + '</td><td class="n num">' + num(s.missing_today) + ' / ' + num(s.locations) + '</td><td class="n num">' + num(s.area_reports) + '</td><td class="n num">' + num(s.open_flags) + '</td></tr>').join('') +
      '</tbody></table></div></div>' + effKey() + '<p class="hint">' + esc(t('h_portfolio')) + '</p>';
  };
  $('#pfRange', box).addEventListener('change', (e) => { st.range = e.target.value; draw(); });
  box.addEventListener('click', async (e) => {
    const tr = e.target.closest('[data-site]'); if(!tr) return;
    $$('#modals .modal').forEach((x) => x.remove());
    state.siteId = tr.dataset.site; store.set('wf-site', state.siteId); await loadSite().catch(() => {}); go('exec');
  });
  draw();
}

/* ---------------------------------------------- weekly and monthly summary */
function periodRange(kind, anchor){
  if(kind === 'month'){ const from = anchor.slice(0, 8) + '01'; const d = new Date(from + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return [from, d.toISOString().slice(0, 10)]; }
  const d = new Date(anchor + 'T12:00:00Z'), back = (d.getUTCDay() + 6) % 7, from = addDays(anchor, -back);
  return [from, addDays(from, 6)];
}
async function openPeriodSummary(kind, anchor){
  const st = { kind: kind || 'week', anchor: anchor || todayStr() };
  const { box, close: psClose } = openModal('<div class="mhead noprint"><h2>' + esc(t('summary')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    summaryTabs('full') + '<div class="row noprint" style="margin-bottom:10px;align-items:flex-end">' + summarySeg(st.kind) +
      '<div class="grow"><label class="f" for="psDate">' + esc(t('date')) + '</label><input type="date" id="psDate" value="' + esc(st.anchor) + '" max="' + todayStr() + '"></div>' +
      '<button class="btn" id="psDl">📤 ' + esc(t('share')) + '</button><button class="btn p" id="psPrint">🖨 ' + esc(t('print_pdf')) + '</button></div><div id="psBody"><p class="empty">' + esc(t('loading')) + '</p></div>', null, { noFocus: true });
  box.parentNode.classList.add('wide');
  let last = null;
  const draw = async () => {
    const [from, to] = periodRange(st.kind, st.anchor);
    let r; try{ r = await rpc('period_summary', { p_site: state.siteId, p_from: from, p_to: to }); }catch(e){ $('#psBody', box).innerHTML = '<p class="err">' + esc(errText(e)) + '</p>'; return; }
    last = r;
    const k = r.now.totals || {}, b = r.before || {}, title = t(st.kind === 'week' ? 'weekly_summary' : 'monthly_summary') + ' · ' + fmtDate(from) + ' – ' + fmtDate(to);
    const maxW = Math.max(1, ...r.days.map((x) => +x.workers || 0));
    $('#psBody', box).classList.add('onepage');
    $('#psBody', box).innerHTML = printHead(title, esc(t(r.scope === 'site' ? 'all_locations' : 'my_locations'))) +
      '<h2 class="noprint" style="font-size:17px;margin:0 0 8px">' + esc(title) + '</h2>' +
      '<div class="kpis"><div class="kpi hero lv-' + effClass(k.eff) + '"><span>' + esc(t('k_eff')) + '</span>' + effBig(k.eff) + deltaHtml(k.eff, b.eff) + effNote(k.eff, +k.reports, +k.incomplete) + '</div>' +
      '<div class="kpi"><span>' + esc(t('k_labour_days')) + '</span><b class="num">' + num(k.workers) + '</b>' + deltaHtml(k.workers, b.workers) + '</div>' +
      '<div class="kpi"><span>' + esc(t('k_manhours')) + '</span><b class="num">' + num(k.manhours) + '</b>' + deltaHtml(k.manhours, b.manhours) + '</div>' +
      '<div class="kpi"><span>' + esc(t('reports')) + '</span><b class="num">' + num(k.reports) + '</b><small>' + esc(t('approved_n', { n: num(k.approved) })) + (+r.missing_days ? ' · ' + esc(t('missing_days_n', { n: r.missing_days })) : '') + '</small></div>' +
      '<div class="kpi"><span>' + esc(t('k_lost')) + '</span><b class="num">' + num(k.lost, 1) + '</b>' + deltaHtml(k.lost, b.lost) + '</div></div>' +
      effKey() + '<p class="hint" style="margin:0 0 6px">' + esc(t('vs_before')) + '</p>' +
      (r.stops || []).map((x) => '<div class="banner stopban">⛔ ' + esc(stopLine(x)) + '</div>').join('') +
      '<div class="grid2"><div class="card" data-fold="psTrend"><h2>' + esc(t('eff_trend')) + '</h2>' + trendSvg(r.days.map((x) => ({ d: x.date, eff: x.eff }))) + '</div>' +
      '<div class="card" data-fold="psDays"><h2>' + esc(t('workers_per_day')) + '</h2><div class="daybars">' + r.days.map((x) => '<span title="' + esc(fmtDate(x.date)) + ': ' + num(x.workers) + '"><i style="height:' + (100 * (+x.workers || 0) / maxW).toFixed(1) + '%"></i><small>' + esc(st.kind === 'week' ? dayName(((new Date(x.date + 'T12:00:00Z').getUTCDay() + 6) % 7) + 1).slice(0, 3) : x.date.slice(8)) + '</small></span>').join('') + '</div></div></div>' +
      '<h3 data-f="places">' + esc(t('by_location')) + cnt(r.by_location.length) + '</h3><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('location')) + '</th><th class="n">' + esc(t('reports')) + '</th><th class="n">' + esc(t('workers')) + '</th><th class="n">' + esc(t('k_manhours')) + '</th><th class="n">' + esc(t('k_lost')) + '</th><th>' + esc(t('k_eff')) + '</th></tr></thead><tbody>' +
        r.by_location.map((l) => '<tr><td>' + esc(l.name) + '</td><td class="n num">' + num(l.reports) + '</td><td class="n num">' + num(l.workers) + '</td><td class="n num">' + num(l.manhours, 1) + '</td><td class="n num">' + num(l.lost, 1) + '</td><td>' + (l.eff == null && +l.reports && !+l.incomplete ? noNormHtml() : effCell(l.eff) || '–') + '</td></tr>').join('') + '</tbody></table></div>' +
      ((r.targets || []).length ? '<h3 data-f="targets">🎯 ' + esc(t('target_vs_actual')) + cnt(r.targets.length) + '</h3><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('activity')) + '</th><th>' + esc(t('location')) + '</th><th class="n">' + esc(t('target_set')) + '</th><th class="n">' + esc(t('actual')) + '</th><th class="n">%</th></tr></thead><tbody>' +
        r.targets.map((x) => '<tr><td>' + esc(x.activity) + '</td><td>' + esc(x.location || t('whole_site')) + '</td><td class="n num">' + num(x.target, 1) + ' ' + esc(x.unit) + '</td><td class="n num">' + num(x.actual, 1) + '</td><td class="n num">' + (+x.target ? Math.round(100 * x.actual / x.target) + '%' : '–') + '</td></tr>').join('') + '</tbody></table></div>' : '') +
      actTableHtml(r.now.by_activity, true) +
      ((r.now.by_trade || []).length ? '<h3 data-f="trades">' + esc(t('labour_by_trade')) + cnt(r.now.by_trade.length) + '</h3><p>' + r.now.by_trade.map((x) => esc(x.label) + ' <b class="num">' + num(x.workers) + '</b>').join(' · ') + '</p>' : '') +
      contractorTableHtml(r.contractors, true) + madeLineHtml(r.made);
    boxUp($('#psBody', box), 'ps');
  };
  $('#sumSeg', box).addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if(!b) return;
    if(b.dataset.k === 'day'){ psClose(); openDailySummary(st.anchor > todayStr() ? todayStr() : st.anchor); return; }
    st.kind = b.dataset.k; $$('#sumSeg [data-k]', box).forEach((x) => x.setAttribute('aria-pressed', x === b)); draw(); });
  bindSummaryTabs(box, () => { psClose(); openLabourReport(st.kind, st.anchor); });
  $('#psDate', box).addEventListener('change', (e) => { if(e.target.value){ st.anchor = e.target.value; draw(); } });
  $('#psPrint', box).addEventListener('click', printModal);
  $('#psDl', box).addEventListener('click', (e) => downloadMenu(e.currentTarget, (kk) => {
    if(!last) return; const [from, to] = periodRange(st.kind, st.anchor);
    return saveTables('AHCD ' + st.kind + 'ly summary ' + site().code + ' ' + from, t(st.kind === 'week' ? 'weekly_summary' : 'monthly_summary') + ' · ' + fmtDate(from) + ' – ' + fmtDate(to), [
      { title: t('by_location'), rows: last.by_location.map((l) => ({ [t('location')]: l.name, [t('reports')]: l.reports, [t('workers')]: l.workers, [t('k_manhours')]: l.manhours, [t('k_lost')]: l.lost, [t('k_eff')]: l.eff == null ? '' : Math.round(l.eff * 100) + '%' })) },
      { title: t('workers_per_day'), rows: last.days.map((x) => ({ [t('date')]: x.date, [t('workers')]: x.workers, [t('k_eff')]: x.eff == null ? '' : Math.round(x.eff * 100) + '%' })) },
      { title: t('target_vs_actual'), rows: (last.targets || []).map((x) => ({ [t('activity')]: x.activity, [t('location')]: x.location || t('whole_site'), [t('target_set')]: x.target, [t('actual')]: x.actual, [t('unit')]: x.unit })) },
      { title: t('prod_by_activity'), rows: (last.now.by_activity || []).map((a) => ({ [t('activity')]: a.label, [t('agency')]: a.contractor || '', [t('unit')]: a.unit, [t('worker_days')]: a.workers, [t('actual')]: a.quantity, [t('target')]: a.target ?? t('no_norm_set'), [t('k_eff')]: a.eff == null ? '' : Math.round(a.eff * 100) + '%' })) }], kk).catch((x) => toast(errText(x)));
  }));
  draw();
}

/* ------------------------------------------------ company report (build 4.8)
   One page for the office: how much of the expected work our workers did, activity by activity, the hours lost and why,
   and the reports to follow up. Direct labour to start with; when the site setting is on, a list picks all
   subcontractors, everyone, or one company, and that choice is what prints and downloads. */
let labourWho = 'direct';
async function openLabourReport(kind, anchor){
  const st = { kind: kind || 'day', anchor: anchor || todayStr() };
  const { box, close } = openModal('<div class="mhead noprint"><h2>' + esc(t('summary')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' + summaryTabs('company') +
    '<div class="row noprint" style="margin-bottom:10px;align-items:flex-end">' + summarySeg(st.kind) +
      '<div class="grow"><label class="f" for="lrDate">' + esc(t('date')) + '</label><input type="date" id="lrDate" value="' + esc(st.anchor) + '" max="' + todayStr() + '"></div>' +
      '<div class="grow" id="lrWhoBox" hidden><label class="f" for="lrWho">' + esc(t('whose_labour')) + '</label><select id="lrWho"></select></div>' +
      '<button class="btn" id="lrDl">📤 ' + esc(t('share')) + '</button><button class="btn p" id="lrPrint">🖨 ' + esc(t('print_pdf')) + '</button></div><div id="lrBody"><p class="empty">' + esc(t('loading')) + '</p></div>', null, { noFocus: true });
  box.parentNode.classList.add('wide');
  let last = null, run = 0;
  const range = () => st.kind === 'day' ? [st.anchor, st.anchor] : periodRange(st.kind, st.anchor);
  const isAgency = () => !['direct', 'sub', 'all'].includes(labourWho);
  const whoName = (r) => r.agency || t({ direct: 'kind_direct', sub: 'all_subs', all: 'everyone_on_site' }[r.kind]);
  const title = (r) => t('company_report') + ' · ' + whoName(r);
  const when = (r) => r.from === r.to ? fmtDate(r.from) : fmtDate(r.from) + ' – ' + fmtDate(r.to);
  const place = (x) => x.location + (x.floor ? ' ' + x.floor : '');
  const draw = async () => {
    const [from, to] = range(), me = ++run, one = st.kind === 'day', el = $('#lrBody', box);
    let r;
    try{ r = await rpc('labour_report', { p_site: state.siteId, p_from: from, p_to: to, p_kind: isAgency() ? 'all' : labourWho, p_agency: isAgency() ? labourWho : null }); }
    catch(e){
      // the setting was switched off, or another site was opened: back to direct labour
      if(labourWho !== 'direct' && /NOT_ALLOWED\b/.test(e.message || '')){ labourWho = 'direct'; return draw(); }
      if(me === run) el.innerHTML = '<p class="err">' + esc(errText(e)) + '</p>'; return;
    }
    if(me !== run) return;
    if(isAgency() && !r.agency){ labourWho = 'direct'; return draw(); }
    last = r;
    const opt = (v, n) => '<option value="' + esc(v) + '"' + (v === labourWho ? ' selected' : '') + '>' + esc(n) + '</option>';
    $('#lrWhoBox', box).hidden = !r.choose;
    if(r.choose) $('#lrWho', box).innerHTML = opt('direct', t('kind_direct')) + opt('sub', t('all_subs')) + opt('all', t('everyone_on_site')) +
      '<optgroup label="' + esc(t('one_company')) + '">' + (r.contractors || []).map((c) => opt(c.id, c.name + ' (' + t('kind_' + c.kind) + ')')).join('') + '</optgroup>';
    const k = r.totals, acts = r.activities || [], b = r.before || {}, maxH = Math.max(1, ...r.lost_by.map((x) => +x.hours));
    const behind = acts.filter((a) => effLow(a.eff)).sort((x, y) => x.eff - y.eff)[0], anyNoNorm = acts.filter((a) => a.no_norm);
    const table = (head, rows) => '<div class="scroll"><table class="sumtbl"><thead><tr>' + head.map((h) => '<th class="' + h[1] + '">' + esc(h[0]) + '</th>').join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
    const dates = (ds) => ds.length > 4 ? t('n_days_missing', { n: ds.length }) : ds.map(fmtDate).join(', ');
    const follow = r.missing.length + r.incomplete.length + r.returned.length;
    el.classList.add('onepage');
    el.innerHTML = printHead(title(r) + ' · ' + when(r), esc(t(r.scope === 'site' ? 'all_locations' : 'my_locations'))) +
      '<h2 class="noprint" style="font-size:17px;margin:0 0 8px">' + esc(whoName(r) + ' · ' + when(r)) + '</h2>' +
      (!+k.reports ? '<p class="empty">' + esc(t('no_data')) + '</p>' :
      '<div class="kpis lr">' +
        '<div class="kpi hero lv-' + effClass(k.eff) + '"><span>' + esc(t('k_eff')) + '</span>' + effBig(k.eff) + '<small>' + (k.eff == null ? esc(t(acts.some((a) => !a.no_norm) ? 'eff_waits' : 'no_norm_set')) : esc(t('of_expected'))) + (b.eff != null ? '<br>' + esc(t('before_' + st.kind, { n: pct(b.eff) })) : '') + '</small></div>' +
        '<div class="kpi"><span>' + esc(t(one ? 'workers' : 'workers_a_day')) + '</span><b class="num">' + num(one ? k.workers : k.workers / Math.max(1, k.days)) + '</b><small>' + esc(one ? t('reports_count', { n: num(k.reports) }) : t('over_days', { n: num(k.days) })) + '</small></div>' +
        '<div class="kpi"><span>' + esc(t('k_manhours')) + '</span><b class="num">' + num(k.manhours) + '</b><small>' + esc(t('on_work_n', { n: num(k.work_mh) })) + '</small></div>' +
        '<div class="kpi"><span>' + esc(t('hours_lost')) + '</span><b class="num">' + num(k.lost) + '</b><small>' + esc(t('lost_of_all', { n: +k.manhours ? pct(k.lost / k.manhours) : '–' })) + '</small></div></div>' + effKey() +
      ((r.by_contractor || []).length ? '<h3 data-f="company">' + esc(t('by_company')) + cnt(r.by_contractor.length) + '</h3>' + table([[t('agency'), ''], [t(one ? 'workers' : 'worker_days'), 'n'], [t('k_manhours'), 'n wide'], [t('hours_lost'), 'n wide'], [t('eff_short'), '']],
        r.by_contractor.map((c) => '<tr' + (c.id ? ' class="tap" data-who="' + esc(c.id) + '" role="button" tabindex="0"' : '') + '><td><b>' + esc(c.name) + '</b>' + (c.kind ? ' <span class="mute">(' + esc(t('kind_' + c.kind)) + ')</span>' : '') + '</td><td class="n num">' + num(c.workers) + '</td><td class="n num wide">' + num(c.manhours) + '</td><td class="n num wide">' + num(c.lost, 1) + '</td><td>' + (c.eff == null && !+c.incomplete ? noNormHtml() : effCell(c.eff) || '–') + '</td></tr>')) : '') +
      (acts.length ? '<h3 data-f="acts">' + esc(t('work_done_short')) + ' <small>' + esc(behind ? t('furthest_behind', { a: behind.label, n: pct(behind.eff) }) : t('n_acts', { n: num(acts.length) })) + '</small></h3>' +
        table([[t('activity'), ''], [t(one ? 'workers' : 'worker_days'), 'n'], [t('done_qty'), 'n'], [t('target'), 'n wide'], [t('each_worker_day'), 'n wide'], [t('eff_short'), '']],
          acts.map((a) => '<tr><td>' + picSpan('activity', a.key) + '<b>' + esc(a.label) + '</b></td><td class="n num">' + num(a.workers) + '</td><td class="n num">' + (a.quantity == null ? '–' : num(a.quantity, 1)) + ' ' + esc(a.unit) + openQty(a) + '</td><td class="n num wide">' + (a.target == null ? '–' : num(a.target, 1) + ' ' + esc(a.unit)) + '</td><td class="n num wide">' + (a.per_worker == null ? '–' : num(a.per_worker, 1) + ' ' + esc(a.unit)) + '</td><td>' + (a.no_norm ? noNormHtml() : effCell(a.eff) || '–') + '</td></tr>')) : '') +
      (anyNoNorm.length ? '<p class="hint">' + esc(t('no_norm_note', { a: anyNoNorm.map((a) => a.label).join(', ') })) + '</p>' : '') +
      (r.lost_by.length ? '<h3 data-f="lost">' + esc(t('why_lost')) + ' <small>' + num(k.lost, 1) + ' ' + esc(t('manhrs')) + '</small></h3><div class="bars">' + r.lost_by.map((x) => '<div class="bar"><span>' + picSpan('idle', x.key) + esc(x.label) + '</span><div class="trk"><i style="width:' + (100 * x.hours / maxH).toFixed(1) + '%"></i></div><em class="num">' + num(x.hours, 1) + ' h</em></div>').join('') + '</div>' : '')) +
      '<h3 data-f="follow"' + (follow ? ' data-unfolded' : '') + '>' + esc(t('follow_up')) + cnt(follow) + '</h3>' + (!follow ? '<p class="mute">✓ ' + esc(t('follow_none')) + '</p>' : '<ul class="follow">' +
        r.missing.map((x) => '<li><b>' + esc(x.location) + '</b> ' + esc(t('fu_missing')) + (one ? '' : ' <span class="mute">' + esc(dates(x.dates)) + '</span>') + '</li>').join('') +
        r.returned.map((x) => '<li class="tap"' + tapAttr({ report: x.id }, x.code) + '><b>' + esc(place(x)) + '</b> ' + esc(t('fu_returned')) + ' <span class="mute">' + esc((x.code || '') + ' · ' + x.author + (one ? '' : ' · ' + fmtDate(x.date))) + '</span></li>').join('') +
        r.incomplete.map((x) => '<li class="tap"' + tapAttr({ report: x.id }, x.code) + '><b>' + esc(place(x)) + '</b> ' + esc(t('fu_incomplete')) + ' ' + esc([...new Set(x.gaps.map(gapText))].join('; ')) + ' <span class="mute">' + esc((x.code || '') + ' · ' + x.author + (one ? '' : ' · ' + fmtDate(x.date))) + '</span></li>').join('') + '</ul>' +
        '<p class="hint">' + esc(t('follow_note')) + '</p>') + madeLineHtml(r.made);
    boxUp(el, 'lr');
  };
  $('#sumSeg', box).addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if(!b) return; st.kind = b.dataset.k; $$('#sumSeg [data-k]', box).forEach((x) => x.setAttribute('aria-pressed', x === b)); draw(); });
  $('#lrDate', box).addEventListener('change', (e) => { if(e.target.value){ st.anchor = e.target.value; draw(); } });
  $('#lrWho', box).addEventListener('change', (e) => { labourWho = e.target.value; draw(); });
  const pickWho = (e) => { const x = e.target.closest('[data-who]'); if(x && (e.type === 'click' || e.key === 'Enter')){ labourWho = x.dataset.who; draw(); } };
  $('#lrBody', box).addEventListener('click', pickWho); $('#lrBody', box).addEventListener('keydown', pickWho);
  bindSummaryTabs(box, () => { close(); if(st.kind === 'day') openDailySummary(st.anchor); else openPeriodSummary(st.kind, st.anchor); });
  $('#lrPrint', box).addEventListener('click', printModal);
  $('#lrDl', box).addEventListener('click', (e) => downloadMenu(e.currentTarget, (kk) => {
    if(!last) return; const r = last, k = r.totals, p = (x) => x == null ? '' : Math.round(x * 100) + '%', wd = t(r.from === r.to ? 'workers' : 'worker_days');
    return saveTables('AHCD ' + whoName(r).replace(/[^\p{L}\p{N} _-]+/gu, ' ').trim() + ' ' + site().code + ' ' + r.from + (r.to !== r.from ? ' to ' + r.to : ''), title(r) + ' · ' + when(r), [
      { title: t('work_done_short'), rows: r.activities.map((a) => ({ [t('activity')]: a.label, [t('unit')]: a.unit, [wd]: a.workers, [t('done_qty')]: a.quantity ?? '', [t('target')]: a.target ?? (a.no_norm ? t('no_norm_set') : ''), [t('each_worker_day')]: a.per_worker ?? '', [t('k_eff')]: p(a.eff) })) },
      { title: t('total'), rows: [{ [t('k_eff')]: p(k.eff), [wd]: k.workers, [t('k_manhours')]: k.manhours, [t('on_work')]: k.work_mh, [t('hours_lost')]: k.lost, [t('reports')]: k.reports }] },
      { title: t('by_company'), rows: (r.by_contractor || []).map((c) => ({ [t('agency')]: c.name, [wd]: c.workers, [t('k_manhours')]: c.manhours, [t('hours_lost')]: c.lost, [t('k_eff')]: p(c.eff) })) },
      { title: t('why_lost'), rows: r.lost_by.map((x) => ({ [t('idle_cause')]: x.label, [t('hours_lost')]: x.hours })) },
      { title: t('follow_up'), rows: r.missing.map((x) => ({ [t('location')]: x.location, [t('report_no')]: '', [t('date')]: x.dates.join(', '), [t('status')]: t('fu_missing') }))
        .concat(r.returned.map((x) => ({ [t('location')]: place(x), [t('report_no')]: x.code || '', [t('date')]: x.date, [t('status')]: t('fu_returned') })))
        .concat(r.incomplete.map((x) => ({ [t('location')]: place(x), [t('report_no')]: x.code || '', [t('date')]: x.date, [t('status')]: t('fu_incomplete') + ' ' + [...new Set(x.gaps.map(gapText))].join('; ') }))) }], kk).catch((x) => toast(errText(x)));
  }));
  draw();
}

/* ------------------------------------------------------------ home extras */
const TIP_COUNT = 12;
async function homeExtras(){
  const tip = $('#hTip');
  if(tip && store.get('wf-tip-hidden', '') !== todayStr()){
    let i = (Math.floor(Date.now() / 864e5) + (state.me.full_name || '').length) % TIP_COUNT;
    const show = () => { tip.innerHTML = '<div class="card tipcard"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">💡 ' + esc(t('tip_title')) + '</h2><span class="row" style="gap:6px"><button class="btn s" id="hTipNext" type="button">' + esc(t('next_tip')) + ' →</button><button class="btn s" id="hTipX" type="button" aria-label="' + esc(t('hide_tip')) + '" title="' + esc(t('hide_tip')) + '">×</button></span></div><p style="margin:8px 0 0">' + esc(t('tip_' + (i + 1))) + '</p>' +
      '<button class="btn s ghost" data-go="help" style="margin-top:8px">❔ ' + esc(t('help_page')) + '</button></div>'; $('#hTipNext').addEventListener('click', () => { i = (i + 1) % TIP_COUNT; show(); });
      $('#hTipX').addEventListener('click', () => { store.set('wf-tip-hidden', todayStr()); tip.innerHTML = ''; }); };
    show();
  }
  const tg = $('#hTargets');
  if(tg){
    let rows = []; try{ rows = await rpc('target_progress', { p_site: state.siteId, p_from: todayStr(), p_to: todayStr(), p_location: null }); }catch(e){ rows = []; }
    rows = rows.filter((x) => +x.target > 0);
    if(rows.length && $('#hTargets')) tg.innerHTML = '<div class="card"><h2>🎯 ' + esc(t('todays_targets')) + helpBtn('h_target_vs_actual') + '</h2>' + targetRowsHtml(rows, true) + '</div>';
  }
  if(canRollups() && $('#hTiles')){
    let list = []; try{ list = await rpc('list_rollups', { p_site: state.siteId, f: { from: addDays(todayStr(), -14), to: todayStr() } }); }catch(e){ list = []; }
    const n = list.filter((x) => x.waiting_on_me).length;
    if(n && $('#hTiles') && !$('#hRuTile')) $('#hTiles').insertAdjacentHTML('afterbegin', '<div class="htile tap b-warn" id="hRuTile" data-go="rollups" role="button" tabindex="0"><span class="pic" aria-hidden="true">🧩</span><b class="num">' + num(n) + '</b><span>' + esc(t('combined_waiting')) + '</span></div>');
  }
}

/* ------------------------------------------------------------- help page */
const HELP_ROLES = ['chargehand', 'super_foreman', 'engineer', 'manager', 'project_manager', 'executive', 'quantity_surveyor', 'plant_manager', 'plant_supervisor'];
const HELP_STEPS = { chargehand: 5, super_foreman: 6, engineer: 6, manager: 6, project_manager: 6, executive: 5, quantity_surveyor: 5, plant_manager: 6, plant_supervisor: 5 };
let helpRole = null;
function renderHelp(){
  const r = helpRole || (HELP_ROLES.includes(state.me.role) ? state.me.role : 'super_foreman');
  const steps = (role) => '<ol class="help-steps">' + Array.from({ length: HELP_STEPS[role] }, (_, i) => '<li>' + esc(t('hr_' + role + '_' + (i + 1))) + '</li>').join('') + '</ol>';
  $('#view').innerHTML = '<button class="btn s" data-go="more" style="margin-bottom:10px">← ' + esc(t('back')) + '</button>' +
    '<h1 style="font-size:20px;margin-bottom:4px">❔ ' + esc(t('help_page')) + '</h1><p class="mute" style="margin:0 0 10px">' + esc(t('help_page_sub')) + '</p>' +
    '<label class="f" for="hpRole">' + esc(t('help_for_role')) + '</label><select id="hpRole" style="max-width:320px;margin-bottom:12px">' + HELP_ROLES.map((x) => '<option value="' + x + '"' + (x === r ? ' selected' : '') + '>' + esc(roleName(x)) + (x === state.me.role ? ' (' + esc(t('you')) + ')' : '') + '</option>').join('') + '</select>' +
    '<div class="help-cols"><div class="card"><h2>' + esc(t('help_your_job', { r: roleName(r) })) + '</h2><p class="mute">' + esc(t('hr_' + r + '_intro')) + '</p>' + steps(r) + '</div>' +
    '<div class="card" data-fold="hpFlow"><h2>🔁 ' + esc(t('help_flow_title')) + '</h2><ol class="help-steps">' + [1, 2, 3, 4, 5].map((i) => '<li>' + esc(t('help_flow_' + i)) + '</li>').join('') + '</ol></div></div>' +
    '<div class="card" data-fold="hpTips"><h2>💡 ' + esc(t('help_tips')) + '</h2><ul class="help-steps">' + Array.from({ length: TIP_COUNT }, (_, i) => '<li>' + esc(t('tip_' + (i + 1))) + '</li>').join('') + '</ul></div>' +
    '<div class="card" data-fold="hpFaq"><h2>❓ ' + esc(t('help_faq')) + '</h2>' + [1, 2, 3, 4, 5, 6, 7].map((i) => '<details class="more"><summary>' + esc(t('faq_q' + i)) + '</summary><p>' + esc(t('faq_a' + i)) + '</p></details>').join('') + '</div>' +
    (isAdmin() ? '<div class="card" data-fold="hpAdmin"><h2>🛠 ' + esc(t('help_admin')) + '</h2><ol class="help-steps">' + [1, 2, 3, 4, 5, 6].map((i) => '<li>' + esc(t('help_admin_' + i)) + '</li>').join('') + '</ol></div>' : '');
  $('#hpRole').addEventListener('change', (e) => { helpRole = e.target.value; renderHelp(); });
}

/* ------------------------------------------------------------ admin extras */
// Labour rates per trade (and a contractor's own rate), for the cost per unit of work.
/* build 3.6: labour rates with a start date. One easy screen for admins, managers, the PM and the QS:
   general rates for every contractor, then one contractor at a time with its own rate per trade.
   A new rate starts on a date; days before it, and months the QS signed, never change. */
const KIND_IC = { direct: '🏠', sub: '🤝', supply: '👥', plant: '🏗️', none: '❔' };
const KINDS = ['direct', 'sub', 'supply', 'plant'];
// the rate in force on a day for exactly this contractor (or the general rate when ag is null)
function rateOn(rates, tr, ag, day){
  let best = null;
  for(const r of rates) if(r.trade_id === tr && (r.agency_id || null) === (ag || null) && r.from <= day && (!best || r.from > best.from)) best = r;
  return best;
}
// rows of trades with a rate box each; for a contractor, the general rate shows as the hint
function rateRowsHtml(A, rates, ag, subRates){
  const today = todayStr();
  const agency = ag && (A.agencies || []).find((x) => x.id === ag);
  if(agency && (agency.kind || 'sub') === 'sub') return subRateRowsHtml(A, subRates || [], ag, rates);
  return '<div class="scroll"><table class="rates"><thead><tr><th>' + esc(t('trade')) + '</th><th>' + esc(t('rate_per_mh')) + '</th><th class="mute">' + esc(t('rate_next')) + '</th></tr></thead><tbody>' +
    A.trades.filter((x) => x.active !== false).map((tr) => {
      const cur = rateOn(rates, tr.id, ag, today), gen = ag ? rateOn(rates, tr.id, null, today) : null;
      const next = rates.filter((r) => r.trade_id === tr.id && (r.agency_id || null) === (ag || null) && r.from > today).sort((a, b) => a.from < b.from ? -1 : 1)[0];
      return '<tr><td>' + picSpan('trade', tr.key) + esc(L(tr.labels, tr.key)) + '</td><td><input data-rt="' + tr.id + '" data-was="' + esc(cur ? cur.rate : '') + '" inputmode="decimal" style="width:110px" value="' + esc(cur ? cur.rate : '') + '"' +
        (gen ? ' placeholder="' + esc(t('rate_general_ph', { n: num(gen.rate, 2) })) + '"' : ' placeholder="0.00"') + ' aria-label="' + esc(L(tr.labels, tr.key)) + '"></td>' +
        '<td class="mute num">' + (next ? esc(num(next.rate, 2) + ' ' + t('rate_from_d', { d: fmtDate(next.from) })) : '') + '</td></tr>';
    }).join('') + '</tbody></table></div>';
}
// save every changed box; no date lets the server choose (first rate: all unsigned days; a change: today)
async function saveRateRows(root, ag, from){
  let n = 0;
  for(const i of $$('[data-sr]', root)){
    const v = i.value.trim(); if(v === String(i.dataset.was)) continue;
    await rpc('save_sub_rate', { p_site: state.siteId, p: { agency_id: ag, activity_id: i.dataset.sr, rate: v, from: from || null } }); n++;
  }
  for(const i of $$('[data-rt]', root)){
    const v = i.value.trim(); if(v === String(i.dataset.was)) continue;
    await rpc('admin_save_rate', { p_site: state.siteId, p: { trade_id: i.dataset.rt, agency_id: ag || null, rate: v, from: from || null } }); n++;
  }
  return n;
}
// build 3.8: a subcontractor is paid for the work done: one unit rate per activity (per m², kg ...), from a date
function subRateOn(subRates, act, ag, day){
  let best = null;
  for(const r of subRates) if(r.activity_id === act && r.agency_id === ag && r.from <= day && (!best || r.from > best.from)) best = r;
  return best;
}
function subRateRowsHtml(A, subRates, ag, rates){
  const today = todayStr(), acts = (A.activities || state.data.activities || []).filter((x) => x.active !== false);
  const oldHourly = (rates || []).some((r) => r.agency_id === ag);
  return '<div class="banner">🤝 ' + esc(t('sub_rates_help')) + '</div>' + (oldHourly ? '<div class="banner warn">⚠️ ' + esc(t('sub_hourly_ignored')) + '</div>' : '') +
    '<div class="scroll"><table class="rates"><thead><tr><th>' + esc(t('activity')) + '</th><th>' + esc(t('sub_rate_per_unit')) + '</th><th class="mute">' + esc(t('rate_next')) + '</th></tr></thead><tbody>' +
    acts.map((a) => {
      const cur = subRateOn(subRates, a.id, ag, today);
      const next = subRates.filter((r) => r.activity_id === a.id && r.agency_id === ag && r.from > today).sort((x, y) => x.from < y.from ? -1 : 1)[0];
      return '<tr><td>' + esc(L(a.labels, a.key)) + ' <span class="mute">/ ' + esc(a.unit || '') + '</span></td><td><input data-sr="' + a.id + '" data-was="' + esc(cur ? cur.rate : '') + '" inputmode="decimal" style="width:110px" value="' + esc(cur ? cur.rate : '') + '" placeholder="0.00" aria-label="' + esc(L(a.labels, a.key)) + '"></td>' +
        '<td class="mute num">' + (next ? esc(num(next.rate, 2) + ' ' + t('rate_from_d', { d: fmtDate(next.from) })) : '') + '</td></tr>';
    }).join('') + '</tbody></table></div>';
}
async function loadSubRates(){ try{ return await rpc('sub_rates', { p_site: state.siteId }); }catch(e){ return []; } }
function rateFromHtml(id){
  return '<label class="f" for="' + id + '" style="margin-top:8px">' + esc(t('rate_starts')) + helpBtn('h_rate_starts') + '</label><input type="date" id="' + id + '" style="max-width:200px"><p class="hint" style="margin:2px 0 0">' + esc(t('rate_starts_hint')) + '</p>';
}
// build 3.9: each rate in one clear place. First the general rate per trade (for anyone paid by the hour with no
// own rate), then the contractors: tap one to set its own hourly rates, or a subcontractor's unit rates.
function ratesCard(el, data){
  const A = data || adminData, card = document.createElement('div'); card.id = 'rates';
  el.appendChild(card);
  const draw = async () => {
    let rates = []; try{ rates = await rpc('labour_rates', { p_site: state.siteId }); }catch(e){ card.innerHTML = '<div class="card"><p class="err">' + esc(errText(e)) + '</p></div>'; return; }
    const subRates = await loadSubRates();
    const ags = (A.agencies || []).filter((a) => a.active !== false);
    const hist = rates.slice().sort((a, b) => a.from < b.from ? 1 : -1);
    const trName = (id) => { const tr = A.trades.find((x) => x.id === id); return tr ? L(tr.labels, tr.key) : ''; };
    const agName = (id) => { const a = (A.agencies || []).find((x) => x.id === id); return a ? a.name : t('rate_general'); };
    const today = todayStr();
    const summary = (a) => {
      if((a.kind || 'sub') === 'sub'){ const n = new Set(subRates.filter((r) => r.agency_id === a.id && r.from <= today).map((r) => r.activity_id)).size;
        return n ? t('rates_units_n', { n }) : t('rates_units_none'); }
      const n = new Set(rates.filter((r) => r.agency_id === a.id && r.from <= today).map((r) => r.trade_id)).size;
      return n ? t('rates_own_n', { n }) : t('rates_uses_general');
    };
    // build 4.0: each block folds, like Site settings
    card.innerHTML = foldSec('rates-general', '💰 ' + t('rate_general_h'), '', '<div class="card"><label class="f">' + esc(t('rate_per_mh')) + helpBtn('rate_general_help39 h_rates') + '</label>' +
        rateRowsHtml(A, rates, null) + rateFromHtml('rtFrom') +
        '<p class="err" id="rtErr" role="alert"></p><button class="btn p" id="rtSave">' + esc(t('save_rates')) + '</button></div>', true) +
      foldSec('rates-contractors', '👷 ' + t('rate_contractors_h'), t('n_items', { n: ags.length }), '<div class="card"><label class="f">' + esc(t('agency')) + helpBtn('rate_contractors_help h_rate_for') + '</label>' +
        (ags.length ? KINDS.map((k) => { const g = ags.filter((a) => (a.kind || 'sub') === k); return g.length ? '<h3 class="rk">' + KIND_IC[k] + ' ' + esc(t('kind_' + k)) + '</h3>' +
            g.map((a) => '<button type="button" class="rrow" data-rag="' + a.id + '"><span><b>' + esc(a.name) + '</b><br><small class="mute">' + esc(summary(a)) + '</small></span><span aria-hidden="true">›</span></button>').join('') : ''; }).join('')
          : '<p class="mute">' + esc(t('rate_no_contractors')) + '</p>') + '</div>') +
      '<details class="more card"><summary>' + esc(t('rate_history')) + ' (' + hist.length + ')</summary>' + (hist.length ? '<div class="scroll"><table><thead><tr><th>' + esc(t('agency')) + '</th><th>' + esc(t('trade')) + '</th><th class="n">' + esc(t('rate_per_mh')) + '</th><th>' + esc(t('rate_from')) + '</th><th></th></tr></thead><tbody>' +
        hist.map((r) => '<tr><td>' + esc(agName(r.agency_id)) + '</td><td>' + esc(trName(r.trade_id)) + '</td><td class="n num">' + num(r.rate, 2) + '</td><td class="num">' + esc(r.from <= '2000-01-01' ? t('rate_from_start') : fmtDate(r.from)) + '</td>' +
          '<td><button class="btn s" data-rmrate="' + r.trade_id + '|' + (r.agency_id || '') + '|' + r.from + '">' + esc(t('remove')) + '</button></td></tr>').join('') + '</tbody></table></div>' : '<p class="mute">' + esc(t('rate_none_yet')) + '</p>') + '</details>';
    $('#rtSave', card).addEventListener('click', async () => {
      $('#rtErr', card).textContent = '';
      try{ const n = await saveRateRows($('#rates .card'), null, $('#rtFrom', card).value); toast(n ? t('saved') : t('nothing_changed')); draw(); }
      catch(e){ $('#rtErr', card).textContent = errText(e); }
    });
    card.onclick = async (e) => {
      const ra = e.target.closest('[data-rag]');
      if(ra){ const a = ags.find((x) => x.id === ra.dataset.rag); if(a) contractorRatesForm(A, a, rates, subRates, draw); return; }
      const b = e.target.closest('[data-rmrate]'); if(!b) return; const [tr, ag, from] = b.dataset.rmrate.split('|');
      if(!await confirmBox(t('rate_remove_q', { r: trName(tr), a: agName(ag || null), d: from <= '2000-01-01' ? t('rate_from_start') : fmtDate(from) }), t('remove'))) return;
      try{ await rpc('admin_save_rate', { p_site: state.siteId, p: { trade_id: tr, agency_id: ag || null, rate: '', from } }); toast(t('saved')); draw(); }catch(x){ toast(errText(x)); }
    };
  };
  draw();
}
// one contractor's own rates: hourly per trade (general rate shown as the hint), or a subcontractor's unit rates
function contractorRatesForm(A, a, rates, subRates, done){
  openModal(modalHead(KIND_IC[a.kind || 'sub'] + ' ' + esc(a.name)) +
    '<p class="mute" style="margin-top:0">' + esc(t('kind_' + (a.kind || 'sub'))) + ((a.kind || 'sub') === 'sub' ? '' : ' · ' + esc(t('rate_own_hint'))) + '</p>' +
    (a.kind === 'plant' ? '<p class="hint">' + esc(t('rate_plant_note')) + '</p>' : '') +
    '<div id="crBody">' + rateRowsHtml(A, rates, a.id, subRates) + '</div>' + rateFromHtml('crFrom') +
    '<p class="err" id="crErr" role="alert"></p><button class="btn p block" id="crSave">' + esc(t('save_rates')) + '</button>',
    (box, close) => $('#crSave', box).addEventListener('click', async () => {
      $('#crErr', box).textContent = '';
      try{ const n = await saveRateRows($('#crBody', box), a.id, $('#crFrom', box).value); close(); toast(n ? t('saved') : t('nothing_changed')); done(); }
      catch(e){ $('#crErr', box).textContent = errText(e); }
    }));
}
// the rates screen in More, for anyone with Set labour rates
// build 4.0: the QS alone sets rates (and site admins)
function canSetRates(){ return !!site() && (isAdmin() || can('set_rates')); }
async function renderRates(){
  if(!canSetRates()){ go('more'); return; }
  $('#view').innerHTML = '<button class="btn s" data-go="more" style="margin-bottom:10px">← ' + esc(t('back')) + '</button><div id="rsBody"></div>';
  ratesCard($('#rsBody'), { trades: state.data.trades || [], agencies: state.data.agencies || [], activities: state.data.activities || [] });
}
// Recently deleted: empty the bin now, and (main admin) clean test data off the site.
// build 5.4: photo files of reports that are gone for good. The database names them, storage removes them.
// Returns how many could not be removed; the next clean-up counts and takes those again.
async function removeLeftFiles(){
  for(;;){
    const names = await rpc('admin_left_files', { p_site: state.siteId }); if(!names.length) return 0;
    let done = 0;
    try{ const { data, error } = await sb.storage.from('report-photos').remove(names); if(!error) done = (data || []).length; }catch(e){}
    if(done < names.length) return names.length - done;
  }
}
const leftFilesNote = async () => { const n = await removeLeftFiles().catch(() => -1); return n ? ' ' + t('files_left') : ''; };
function binExtras(el, b){
  const box = document.createElement('div'); el.appendChild(box);
  box.innerHTML = '<div class="card"><h2>🧹 ' + esc(t('empty_bin')) + '</h2><p class="mute" style="margin-top:0">' + esc(t('empty_bin_help')) + '</p><button class="btn d" id="ebGo"' + (b.reports.length || b.sites.length ? '' : ' disabled') + '>🗑 ' + esc(t('empty_bin_now')) + '</button></div>' +
    (state.me.is_main_admin ? '<div class="card" id="cu"><h2>🧽 ' + esc(t('cleanup')) + helpBtn('h_cleanup') + '</h2><p class="mute" style="margin-top:0">' + esc(t('cleanup_help')) + '</p>' +
      '<div class="seg" id="cuMode" role="group" style="max-width:420px"><button type="button" data-m="range" aria-pressed="true">' + esc(t('cleanup_range')) + '</button><button type="button" data-m="all" aria-pressed="false">' + esc(t('cleanup_all')) + '</button></div>' +
      '<div class="row" id="cuDates" style="margin-top:8px"><div class="grow"><label class="f" for="cuFrom">' + esc(t('from')) + '</label><input type="date" id="cuFrom"></div><div class="grow"><label class="f" for="cuTo">' + esc(t('to')) + '</label><input type="date" id="cuTo"></div></div>' +
      '<label class="chk" style="margin-top:8px"><input type="checkbox" id="cuPlant"> ' + esc(t('cleanup_plant')) + '</label>' +
      '<label class="chk" style="margin-top:8px"><input type="checkbox" id="cuLog"> ' + esc(t('cleanup_log')) + '</label>' +
      '<p class="err" id="cuErr" role="alert"></p><div id="cuCount"></div><button class="btn" id="cuCheck">🔍 ' + esc(t('cleanup_check')) + '</button></div>' : '');
  $('#ebGo', box).addEventListener('click', async () => {
    const pw = await confirmPassword(t('empty_bin'), t('empty_bin_q'), t('empty_bin_now')); if(!pw) return;
    try{ const r = await rpc('admin_empty_bin', { p_site: state.siteId, p_password: pw }); toast(t('emptied', { n: r.reports, s: r.sites }) + (state.me.is_main_admin ? await leftFilesNote() : '')); adminBin(el); }catch(e){ toast(errText(e)); }
  });
  const cu = $('#cu', box); if(!cu) return;
  let mode = 'range';
  const p = () => ({ mode, from: $('#cuFrom', cu).value || null, to: $('#cuTo', cu).value || null, plant: $('#cuPlant', cu).checked, log: $('#cuLog', cu).checked });
  // what is removed is always what was counted: any change asks for a new count
  cu.addEventListener('change', () => { $('#cuCount', cu).innerHTML = ''; });
  $('#cuMode', cu).addEventListener('click', (e) => { const b2 = e.target.closest('[data-m]'); if(!b2) return; mode = b2.dataset.m; $$('#cuMode [data-m]', cu).forEach((x) => x.setAttribute('aria-pressed', x === b2)); $('#cuDates', cu).hidden = mode === 'all'; $('#cuCount', cu).innerHTML = ''; });
  $('#cuCheck', cu).addEventListener('click', async () => {
    $('#cuErr', cu).textContent = '';
    const what = p(); $('#cuCount', cu).innerHTML = '';
    let n; try{ n = await rpc('admin_cleanup', { p_site: state.siteId, p: Object.assign({}, what, { dry_run: true }), p_password: null }); }catch(e){ $('#cuErr', cu).textContent = errText(e); return; }
    $('#cuCount', cu).innerHTML = '<div class="banner"><b>' + esc(t('cleanup_will')) + '</b> ' + esc(t('cleanup_counts', { r: n.reports, u: n.rollups, c: n.comments, b: n.bin, a: n.announcements, l: n.log })) + ' ' + esc(t('cleanup_counts2', { q: n.qs, p: n.plant_reports, m: n.plant_logs, f: n.files })) +
      '<p class="mute" style="margin:6px 0 0">' + esc(t('cleanup_keeps')) + '</p></div>' +
      '<button class="btn d" id="cuGo" style="margin:8px 0">🧽 ' + esc(t('cleanup_go')) + '</button>';
    $('#cuGo', cu).addEventListener('click', async () => {
      const pw = await confirmPassword(t('cleanup'), t('cleanup_q'), t('cleanup_go')); if(!pw) return;
      try{ const r = await rpc('admin_cleanup', { p_site: state.siteId, p: what, p_password: pw }); toast(t('cleaned', { n: r.reports }) + await leftFilesNote()); adminBin(el); }catch(e){ $('#cuErr', cu).textContent = errText(e); }
    });
  });
}

/* ------------------------------------------------------- quantity surveyor */
// The QS screen: BOQ codes per activity, the monthly quantities sheet and the contractor man-hours
// statement, each signed by the QS. Behind the "QS screen" tick (QS, project manager, executive by default).
// build 4.7: only while the site has the QS screen on (Admin > Site settings)
function canQs(){ return qsOn() && (can('qs_view') || isAdmin()); }
// build 4.0: the QS signs statements and edits BOQ codes; the PM and executives read and approve
function canQsEdit(){ return qsOn() && (can('qs_edit') || isAdmin()); }
const qsState = { tab: 'qty', month: '' };
const qsPct = (a, b) => +b ? Math.round(100 * a / b) + '%' : '–';
function qsMonthRange(m){ const from = m + '-01', d = new Date(from + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0);
  const end = d.toISOString().slice(0, 10), today = todayStr(); return [from, end > today ? today : end]; }
async function renderQs(){
  if(!canQs()){ go('home'); return; }
  const st = qsState; if(!st.month) st.month = todayStr().slice(0, 7);
  const tabs = [['qty', '📦 ' + t('qs_quantities')], ['mh', '👷 ' + t('qs_manhours')], ['delays', '⏸️ ' + t('qs_delays')], ['boq', '🏷 ' + t('qs_boq')]];
  if(canSetRates()) tabs.push(['rates', '💰 ' + t('labour_rates')]);
  $('#view').innerHTML =
    '<h1 style="font-size:20px;margin-bottom:10px">📐 ' + esc(t('qs_screen')) + helpBtn('h_qs') + '</h1>' +
    (canQsEdit() ? '' : '<p class="hint" style="margin:-4px 0 10px">👁 ' + esc(t(can('qs_approve') ? 'qs_read_approve' : 'qs_read_only')) + '</p>') +
    '<div class="tabs" id="qsTabs">' + tabs.map(([k, n]) => '<button class="chip" data-qt="' + k + '" aria-pressed="' + (st.tab === k) + '">' + esc(n) + '</button>').join('') + '</div>' +
    (st.tab === 'qty' || st.tab === 'mh' || st.tab === 'delays' ? '<div class="row noprint" style="align-items:flex-end;margin-bottom:10px"><div><label class="f" for="qsMonth">' + esc(t('month')) + '</label><input type="month" id="qsMonth" value="' + esc(st.month) + '" max="' + todayStr().slice(0, 7) + '"></div>' +
      '<div class="row grow" style="justify-content:flex-end;gap:8px"><button class="btn" id="qsDl">📤 ' + esc(t('share')) + '</button><button class="btn" id="qsPrint">🖨 ' + esc(t('print_pdf')) + '</button>' + (canQsEdit() ? '<button class="btn p" id="qsSign">✍️ ' + esc(t('qs_sign')) + '</button>' : '') + '</div></div>' : '') +
    '<div id="qsBody">' + skeleton() + '</div>';
  $('#qsTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-qt]'); if(!b) return; st.tab = b.dataset.qt; renderQs(); });
  const mi = $('#qsMonth'); if(mi) mi.addEventListener('change', (e) => { if(e.target.value){ st.month = e.target.value; renderQs(); } });
  const body = $('#qsBody');
  if(st.tab === 'boq') return qsBoq(body);
  if(st.tab === 'rates'){ body.innerHTML = ''; return ratesCard(body, { trades: state.data.trades || [], agencies: state.data.agencies || [] }); }
  const [from, to] = qsMonthRange(st.month);
  const QS = { qty: ['qs_quantities', 'quantities', 'quantities', qsQtyHtml], mh: ['qs_manhours', 'manhours', 'man-hours', qsMhHtml], delays: ['qs_delays', 'delays', 'delays', qsDelaysHtml] }[st.tab];
  let d; try{ d = await rpc(QS[0], { p_site: state.siteId, p_from: from, p_to: to }); }
  catch(e){ body.innerHTML = '<div class="card empty">' + esc(errText(e)) + '</div>'; return; }
  if(state.view !== 'qs') return;
  const title = t(QS[0]) + ' · ' + fmtDate(from) + ' – ' + fmtDate(to);
  body.innerHTML = '<div class="onepage" id="qsSheet">' + printHead(title, esc(site().name)) + QS[3](d) + qsSignoffsHtml(d.signoffs) + '</div>';
  $('#qsPrint').addEventListener('click', () => window.print());
  $('#qsDl').addEventListener('click', (e) => downloadMenu(e.currentTarget, (k) => saveTables('AHCD ' + QS[2] + ' ' + site().code + ' ' + st.month, title, qsSections(st.tab, d), k).catch((x) => toast(errText(x)))));
  const sb = $('#qsSign'); if(sb) sb.addEventListener('click', () => qsSignForm(QS[1], from, to, d, renderQs));
  body.addEventListener('click', (e) => { const b = e.target.closest('[data-qsr]'); if(b) qsReviewForm(b.dataset.id, b.dataset.qsr, renderQs); });
}
// build 4.0: the PM (or an executive) approves or returns a statement the QS signed, with their own signature
function qsReviewForm(id, action, done){
  openModal(modalHead((action === 'approve' ? '✅ ' : '↩️ ') + esc(t(action === 'approve' ? 'qs_approve_h' : 'qs_return_h'))) +
    '<div class="stamp">' + esc(state.me.full_name) + '<small>' + esc(roleName(state.me.role)) + ' · ' + esc(site().name) + '</small></div>' +
    '<label class="f" for="qrNote" style="margin-top:12px">' + esc(t('comment')) + (action === 'return' ? ' *' : ' (' + esc(t('optional')) + ')') + '</label><textarea id="qrNote" maxlength="300"></textarea>' +
    '<label class="f" style="margin-top:12px">' + esc(t('sign_here')) + ' *</label><canvas class="sigpad" id="qrPad" aria-label="' + esc(t('sign_here')) + '"></canvas>' +
    '<div class="row" style="margin-top:6px"><button class="btn s" id="qrClear" type="button">' + esc(t('clear')) + '</button></div>' +
    '<p class="err" id="qrErr" role="alert"></p><button class="btn p block" id="qrOk" disabled>' + esc(t(action === 'approve' ? 'approve' : 'return')) + '</button>',
    (box, close) => {
      const ok = $('#qrOk', box), pad = sigPad($('#qrPad', box), () => { ok.disabled = !pad.drawn(); });
      $('#qrClear', box).addEventListener('click', () => { pad.clear(); ok.disabled = true; });
      ok.addEventListener('click', async () => {
        ok.disabled = true; $('#qrErr', box).textContent = '';
        try{ await rpc('qs_review', { p_id: id, p_action: action, p_signature: pad.data(), p_note: $('#qrNote', box).value.trim() });
          close(); toast(t(action === 'approve' ? 'qs_approved_ok' : 'qs_returned_ok')); done(); }
        catch(e){ $('#qrErr', box).textContent = errText(e); ok.disabled = !pad.drawn(); }
      });
    }, { sticky: true });
}
function qsQtyHtml(d){
  if(!d.rows.length) return '<div class="card empty">' + esc(t('no_data')) + '</div>';
  return '<div class="card" data-fold="qsBoq" data-unfolded><h2>' + esc(t('qs_by_boq')) + cnt(d.totals.length) + '</h2><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('boq_code')) + '</th><th>' + esc(t('activity')) + '</th><th class="n">' + esc(t('qs_qty_all')) + '</th><th class="n">' + esc(t('qs_qty_ok')) + '</th><th class="n">%</th></tr></thead><tbody>' +
      d.totals.map((x) => '<tr><td class="num">' + (x.boq ? '<b>' + esc(x.boq) + '</b>' : '<span class="badge b-warn">' + esc(t('boq_none')) + '</span>') + '</td><td>' + esc(x.activity) + ' <span class="mute">(' + esc(x.unit) + ')</span></td><td class="n num">' + num(x.quantity, 2) + '</td><td class="n num">' + num(x.approved, 2) + '</td><td class="n num">' + qsPct(x.approved, x.quantity) + '</td></tr>').join('') + '</tbody></table></div></div>' +
    '<div class="card" data-fold="qsPlace"><h2>' + esc(t('qs_by_place')) + cnt(d.rows.length) + '</h2><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('boq_code')) + '</th><th>' + esc(t('activity')) + '</th><th>' + esc(t('location')) + '</th><th>' + esc(t('agency')) + '</th><th class="n">' + esc(t('qs_qty_all')) + '</th><th class="n">' + esc(t('qs_qty_ok')) + '</th></tr></thead><tbody>' +
      d.rows.map((x) => '<tr><td class="num">' + esc(x.boq || '–') + '</td><td>' + esc(x.activity) + ' <span class="mute">(' + esc(x.unit) + ')</span></td><td>' + esc(x.location) + '</td><td>' + esc(x.contractor) + (x.kind ? ' <span class="mute">(' + esc(t('kind_' + x.kind)) + ')</span>' : '') + '</td><td class="n num">' + num(x.quantity, 2) + '</td><td class="n num">' + num(x.approved, 2) + '</td></tr>').join('') + '</tbody></table></div>' +
    '<p class="hint">' + esc(t('qs_qty_hint')) + '</p></div>';
}
function qsMhHtml(d){
  if(!d.contractors.length) return '<div class="card empty">' + esc(t('no_data')) + '</div>';
  const cost = d.costs, head = '<th class="n">' + esc(t('worker_days')) + '</th><th class="n">' + esc(t('normal_mh')) + '</th><th class="n">' + esc(t('ot_mh')) + '</th><th class="n">' + esc(t('k_manhours')) + '</th><th class="n">' + esc(t('qs_qty_ok')) + '</th>' + (cost ? '<th class="n">' + esc(t('cost_aed')) + '</th>' : '');
  const cells = (x) => '<td class="n num">' + num(x.worker_days) + '</td><td class="n num">' + num(x.normal, 1) + '</td><td class="n num">' + num(x.ot, 1) + '</td><td class="n num"><b>' + num(x.total, 1) + '</b></td><td class="n num">' + num(x.approved, 1) + '</td>' + (cost ? '<td class="n num">' + (x.cost == null ? '–' : num(x.cost, 2)) + '</td>' : '');
  const sum = (k) => d.contractors.reduce((a, c) => a + (+c[k] || 0), 0);
  return '<div class="card" data-fold="qsMh" data-unfolded><h2>' + esc(t('qs_mh_summary')) + cnt(d.contractors.length) + '</h2><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('agency')) + '</th>' + head + '</tr></thead><tbody>' +
      d.contractors.map((c) => '<tr><td>' + esc(c.contractor) + (c.kind ? ' <span class="mute">(' + esc(t('kind_' + c.kind)) + ')</span>' : '') + (c.unit_rates && cost ? ' <span class="badge">' + esc(t('by_unit_rates')) + '</span>' : '') + (c.missing_rates ? ' <span class="badge b-warn">' + esc(t('rate_missing')) + '</span>' : '') + '</td>' + cells(c) + '</tr>').join('') +
      KINDS.filter((k) => d.contractors.some((c) => c.kind === k) && d.contractors.some((c) => c.kind !== k)).map((k) => { const g = d.contractors.filter((c) => c.kind === k), gs = (f) => g.reduce((a, c) => a + (+c[f] || 0), 0);
        return '<tr class="sub"><td><i>' + KIND_IC[k] + ' ' + esc(t('kind_' + k)) + '</i></td>' + cells({ worker_days: gs('worker_days'), normal: gs('normal'), ot: gs('ot'), total: gs('total'), approved: gs('approved'), cost: cost ? gs('cost') : null }) + '</tr>'; }).join('') +
      '<tr><td><b>' + esc(t('total')) + '</b></td>' + cells({ worker_days: sum('worker_days'), normal: sum('normal'), ot: sum('ot'), total: sum('total'), approved: sum('approved'), cost: cost ? sum('cost') : null }) + '</tr></tbody></table></div></div>' +
    d.contractors.map((c, i) => '<div class="card" data-fold="qsC' + i + '"><h2>👷 ' + esc(c.contractor) + ' <small class="num">(' + num(c.total, 1) + ' ' + esc(t('manhrs')) + ')</small>' + '</h2><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('trade')) + '</th>' + head + '</tr></thead><tbody>' +
      (c.trades || []).map((x) => '<tr><td>' + esc(x.trade) + '</td>' + cells(x) + '</tr>').join('') + '</tbody></table></div></div>').join('') +
    (sum('offday') > 0 ? '<p class="hint" id="qsOffday">📅 ' + esc(t('qs_offday_note', { n: num(sum('offday'), 1), f: num(d.offday_factor ?? 1.5, 2) })) + '</p>' : '') +
    '<p class="hint">' + esc(t('qs_mh_hint')) + '</p>';
}
// Delay record: lost time from the reports, by cause and contractor, with machines standing.
function qsDelaysHtml(d){
  if(!d.lines.length && !d.machines.length && !(d.stops || []).length) return '<div class="card empty">' + esc(t('qs_no_delays')) + '</div>';
  const cost = d.costs, cc = (x) => cost ? '<td class="n num">' + (x.cost == null ? '–' : num(x.cost, 2)) + '</td>' : '', ch = cost ? '<th class="n">' + esc(t('cost_aed')) + '</th>' : '';
  return '<div class="kpis"><div class="kpi"><span>⏸️ ' + esc(t('k_lost')) + '</span><b class="num">' + num(d.total_mh, 1) + '</b><small>' + esc(t('manhrs')) + '</small></div>' +
      (cost ? '<div class="kpi"><span>' + esc(t('cost_aed')) + '</span><b class="num">' + num(d.total_cost, 2) + '</b></div>' : '') + '</div>' +
    ((d.lost_by_activity || []).length ? '<div class="card" data-fold="qsLost"><h2>📉 ' + esc(t('work_lost')) + helpBtn('h_work_lost') + cnt(d.lost_by_activity.length) + '</h2><p>' + d.lost_by_activity.map((x) => esc(x.activity) + ' <b class="num">' + num(x.lost, 1) + ' ' + esc(x.unit || '') + '</b>').join(' · ') + '</p></div>' : '') +
    ((d.by_party || []).length ? '<div class="card" data-fold="qsParty"><h2>⚖️ ' + esc(t('by_party_h')) + cnt(d.by_party.length) + '</h2><p>' + d.by_party.map((x) => esc(t('party_' + (x.party || 'neutral'))) + ' <b class="num">' + num(x.manhours, 1) + '</b>' + (cost && x.cost != null ? ' <span class="mute">(' + num(x.cost, 2) + ' AED)</span>' : '')).join(' · ') + '</p></div>' : '') +
    '<div class="grid2"><div class="card" data-fold="qsCause" data-unfolded><h2>' + esc(t('qs_by_cause')) + cnt(d.by_cause.length) + '</h2><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('main_reason')) + '</th><th class="n">' + esc(t('k_manhours')) + '</th>' + ch + '</tr></thead><tbody>' +
      d.by_cause.map((x) => '<tr><td>' + esc(x.cause) + '</td><td class="n num">' + num(x.manhours, 1) + '</td>' + cc(x) + '</tr>').join('') + '</tbody></table></div></div>' +
    '<div class="card" data-fold="qsCon" data-unfolded><h2>' + esc(t('qs_by_contractor')) + cnt(d.by_contractor.length) + '</h2><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('agency')) + '</th><th class="n">' + esc(t('k_manhours')) + '</th>' + ch + '</tr></thead><tbody>' +
      d.by_contractor.map((x) => '<tr><td>' + esc(x.contractor) + (x.kind ? ' <span class="mute">(' + esc(t('kind_' + x.kind)) + ')</span>' : '') + '</td><td class="n num">' + num(x.manhours, 1) + '</td>' + cc(x) + '</tr>').join('') + '</tbody></table></div></div></div>' +
    ((d.by_trade || []).length ? '<div class="card" id="qsByTrade" data-fold="qsTrade"><h2>' + esc(t('qs_by_trade')) + cnt(d.by_trade.length) + '</h2><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('trade')) + '</th><th class="n">' + esc(t('k_manhours')) + '</th>' + ch + '</tr></thead><tbody>' +
      d.by_trade.map((x) => '<tr><td>' + esc(x.trade || t('whole_crew_old')) + '</td><td class="n num">' + num(x.manhours, 1) + '</td>' + cc(x) + '</tr>').join('') + '</tbody></table></div></div>' : '') +
    (d.lines.length ? '<div class="card" data-fold="qsLines"><h2>' + esc(t('qs_delay_lines')) + cnt(d.lines.length) + '</h2><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('date')) + '</th><th>' + esc(t('report_no')) + '</th><th>' + esc(t('location')) + '</th><th>' + esc(t('agency')) + '</th><th>' + esc(t('main_reason')) + '</th><th class="n">' + esc(t('workers')) + '</th><th class="n">' + esc(t('hours')) + '</th><th class="n">' + esc(t('k_manhours')) + '</th><th class="n">' + esc(t('work_lost')) + helpBtn('h_work_lost') + '</th>' + ch + '</tr></thead><tbody>' +
      d.lines.map((x) => '<tr><td class="num">' + esc(fmtDate(x.date)) + '</td><td class="num">' + esc(x.code || '') + '</td><td>' + esc(x.location) + '</td><td>' + esc(x.contractor) + '</td><td>' + esc(x.cause) + (x.trade ? '<br><b>' + esc(x.trade) + '</b>' : '') + (x.note ? '<br><span class="mute">' + esc(x.note) + '</span>' : '') + '</td><td class="n num">' + num(x.workers) + '</td><td class="n num">' + num(x.hours, 1) + '</td><td class="n num">' + num(x.manhours, 1) + '</td><td class="n num">' + lostTxt(x) + '</td>' + cc(x) + '</tr>').join('') + '</tbody></table></div></div>' : '') +
    (d.machines.length ? '<div class="card" data-fold="qsMach"><h2>🏗️ ' + esc(t('qs_machines_standing')) + cnt(d.machines.length) + '</h2><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('date')) + '</th><th>' + esc(t('report_no')) + '</th><th>' + esc(t('location')) + '</th><th>' + esc(t('equipment')) + '</th><th class="n">' + esc(t('hours')) + '</th><th>' + esc(t('note')) + '</th></tr></thead><tbody>' +
      d.machines.map((x) => '<tr><td class="num">' + esc(fmtDate(x.date)) + '</td><td class="num">' + esc(x.code || '') + '</td><td>' + esc(x.location) + '</td><td>' + esc(x.equipment) + (+x.units > 1 ? ' ×' + num(x.units) : '') + '</td><td class="n num">' + num(x.hours_standing, 1) + '</td><td>' + esc(x.note || '') + '</td></tr>').join('') + '</tbody></table></div></div>' : '') +
    ((d.stops || []).length ? '<div class="card" data-fold="qsStops"><h2>⛔ ' + esc(t('stopped_days')) + cnt(d.stops.length) + '</h2><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('dates')) + '</th><th>' + esc(t('stop_where')) + '</th><th>' + esc(t('main_reason')) + '</th><th>' + esc(t('note')) + '</th><th>' + esc(t('stop_by')) + '</th></tr></thead><tbody>' +
      d.stops.map((x) => '<tr><td class="num">' + esc(stopDates(x)) + '</td><td>' + esc(stopWhere(x)) + '</td><td>' + esc(stopIcon(x.reason) + ' ' + t('stop_' + x.reason)) + '</td><td>' + esc(x.note || '') + '</td><td>' + esc(x.by || '') + '</td></tr>').join('') + '</tbody></table></div></div>' : '') +
    '<p class="hint">' + esc(t('qs_delays_hint')) + (cost && d.lines.some((x) => x.kind === 'sub') ? ' ' + esc(t('qs_sub_delay_note')) : '') + '</p>';
}
// build 3.8: the work idle hours should have produced (on the crew's main activity that day)
function lostTxt(x){ return +x.lost > 0 ? num(x.lost, 1) + ' ' + esc(x.lost_unit || '') + (x.lost_activity ? '<br><span class="mute">' + esc(x.lost_activity) + '</span>' : '') : '–'; }
// build 3.6: one line with the total of each contractor type (direct, sub, supply, plant)
function kindTotalsHtml(list, field, dp){
  const ks = KINDS.filter((k) => (list || []).some((x) => x.kind === k));
  if(ks.length < 2) return '';
  return '<p class="mute" style="margin-top:-4px">' + ks.map((k) => KIND_IC[k] + ' ' + esc(t('kind_' + k)) + ' <b class="num">' + num(list.filter((x) => x.kind === k).reduce((a, x) => a + (+x[field] || 0), 0), dp) + '</b>').join(' · ') + '</p>';
}
function qsSignoffsHtml(list){
  const changed = (list || []).some((x) => x.changed);
  return '<div class="card signoffs"><h2>✍️ ' + esc(t('qs_signed')) + '</h2>' + (changed ? '<div class="banner" style="border-color:var(--rose)">⚠️ <b>' + esc(t('qs_changed')) + '</b>. ' + esc(t('h_qs_changed')) + '</div>' : '') + (list && list.length ? '<div class="scroll"><table><thead><tr><th>' + esc(t('name')) + '</th><th>' + esc(t('dates')) + '</th><th>' + esc(t('signature')) + '</th><th>' + esc(t('date_time')) + '</th><th>' + esc(t('comment')) + '</th><th>' + esc(t('status')) + '</th></tr></thead><tbody>' +
    list.map((x) => '<tr><td>' + esc(x.name) + '<br><span class="mute">' + esc(roleName(x.role)) + '</span>' + (x.contractor ? '<br><span class="badge">' + esc(x.contractor) + '</span>' : '') + '</td><td class="num">' + esc(fmtDate(x.from)) + ' – ' + esc(fmtDate(x.to)) + (x.changed ? '<br><span class="badge b-bad">⚠️ ' + esc(t('qs_changed')) + '</span>' : '') + '</td><td>' + (/^data:image\/png;base64,/.test(x.signature || '') ? '<img src="' + x.signature + '" alt="' + esc(t('signature_of', { n: x.name })) + '">' : '–') + '</td><td class="num">' + esc(fmtTime(x.at)) + '</td><td>' + esc(x.note || '') + '</td><td>' + qsReviewCell(x) + '</td></tr>').join('') + '</tbody></table></div>'
    : '<p class="mute" style="margin:0">' + esc(t('qs_not_signed')) + '</p>') + '</div>';
}
function qsReviewCell(x){
  const st = x.status || 'signed';
  let h = '<span class="badge ' + (st === 'approved' ? 'b-good' : st === 'returned' ? 'b-bad' : 'b-warn') + '">' + esc(t('qs_st_' + st)) + '</span>';
  if(x.review_name) h += '<br><span class="mute">' + esc(x.review_name + ' (' + roleName(x.review_role) + ') · ' + fmtTime(x.review_at)) + '</span>' +
    (/^data:image\/png;base64,/.test(x.review_signature || '') ? '<br><img src="' + x.review_signature + '" alt="' + esc(t('signature_of', { n: x.review_name })) + '">' : '') +
    (x.review_note ? '<br>' + (st === 'returned' ? '<span class="sent-back-sig">↩️ ' + esc(t('sent_back_sig', { n: x.review_name, d: fmtTime(x.review_at) })) + ': ' + esc(x.review_note) + '</span>' : esc(x.review_note)) : '');
  if(st === 'signed' && can('qs_approve') && x.name !== state.me.full_name)
    h += '<div class="row noprint" style="margin-top:6px;gap:6px"><button class="btn s p" data-qsr="approve" data-id="' + esc(x.id) + '">✅ ' + esc(t('approve')) + '</button><button class="btn s" data-qsr="return" data-id="' + esc(x.id) + '">↩️ ' + esc(t('return')) + '</button></div>';
  return h;
}
function qsSections(tab, d){
  const sig = { title: t('qs_signed'), rows: (d.signoffs || []).map((x) => ({ [t('name')]: x.name, [t('role')]: roleName(x.role), [t('agency')]: x.contractor || t('all'), [t('from')]: x.from, [t('to')]: x.to, [t('date_time')]: fmtTime(x.at), [t('comment')]: x.note || '', [t('status')]: t('qs_st_' + (x.status || 'signed')), [t('qs_reviewed_by')]: x.review_name || '', [t('qs_review_note')]: x.review_note || '' })) };
  if(tab === 'delays') return [
    { title: t('qs_delay_lines'), rows: d.lines.map((x) => Object.assign({ [t('date')]: x.date, [t('report_no')]: x.code || '', [t('location')]: x.location, [t('agency')]: x.contractor, [t('main_reason')]: x.cause, [t('trade')]: x.trade || '', [t('note')]: x.note || '', [t('workers')]: x.workers, [t('hours')]: x.hours, [t('k_manhours')]: x.manhours, [t('work_lost')]: +x.lost > 0 ? x.lost : '', [t('unit')]: +x.lost > 0 ? x.lost_unit || '' : '' }, d.costs ? { [t('cost_aed')]: x.cost ?? '' } : {})) },
    { title: t('qs_by_cause'), rows: d.by_cause.map((x) => Object.assign({ [t('main_reason')]: x.cause, [t('k_manhours')]: x.manhours }, d.costs ? { [t('cost_aed')]: x.cost ?? '' } : {})) },
    { title: t('qs_by_contractor'), rows: d.by_contractor.map((x) => Object.assign({ [t('agency')]: x.contractor, [t('k_manhours')]: x.manhours }, d.costs ? { [t('cost_aed')]: x.cost ?? '' } : {})) },
    { title: t('stopped_days'), rows: (d.stops || []).map((x) => ({ [t('from')]: x.from, [t('to')]: x.to, [t('stop_where')]: stopWhere(x), [t('main_reason')]: t('stop_' + x.reason), [t('note')]: x.note || '', [t('stop_by')]: x.by || '' })) },
    { title: t('qs_machines_standing'), rows: d.machines.map((x) => ({ [t('date')]: x.date, [t('report_no')]: x.code || '', [t('location')]: x.location, [t('equipment')]: x.equipment, [t('hours')]: x.hours_standing, [t('note')]: x.note || '' })) }, sig];
  if(tab === 'qty') return [
    { title: t('qs_by_boq'), rows: d.totals.map((x) => ({ [t('boq_code')]: x.boq || '', [t('activity')]: x.activity, [t('unit')]: x.unit, [t('qs_qty_all')]: x.quantity, [t('qs_qty_ok')]: x.approved })) },
    { title: t('qs_by_place'), rows: d.rows.map((x) => ({ [t('boq_code')]: x.boq || '', [t('boq_desc')]: x.boq_text || '', [t('activity')]: x.activity, [t('unit')]: x.unit, [t('location')]: x.location, [t('agency')]: x.contractor, [t('qs_qty_all')]: x.quantity, [t('qs_qty_ok')]: x.approved })) }, sig];
  const rows = [];
  d.contractors.forEach((c) => (c.trades || []).forEach((x) => rows.push(Object.assign({ [t('agency')]: c.contractor, [t('trade')]: x.trade, [t('worker_days')]: x.worker_days, [t('normal_mh')]: x.normal, [t('ot_mh')]: x.ot, [t('offday_mh')]: x.offday || 0, [t('k_manhours')]: x.total, [t('qs_qty_ok')]: x.approved }, d.costs ? { [t('cost_aed')]: x.cost ?? '' } : {}))));
  return [{ title: t('qs_manhours'), rows }, sig];
}
function qsSignForm(kind, from, to, d, done){
  const ags = kind === 'manhours' ? (d.contractors || []).filter((c) => c.agency_id) : [];
  openModal(modalHead('✍️ ' + esc(t('qs_sign')) + ': ' + esc(t({ quantities: 'qs_quantities', manhours: 'qs_manhours', delays: 'qs_delays' }[kind]))) +
    '<p class="mute" style="margin-top:0">' + esc(fmtDate(from)) + ' – ' + esc(fmtDate(to)) + '</p>' +
    '<div class="stamp">' + esc(state.me.full_name) + '<small>' + esc(roleName(state.me.role)) + ' · ' + esc(site().name) + '</small></div>' +
    (ags.length ? '<label class="f" for="qsAg" style="margin-top:12px">' + esc(t('agency')) + '</label><select id="qsAg"><option value="">' + esc(t('qs_all_contractors')) + '</option>' + ags.map((c) => '<option value="' + c.agency_id + '">' + esc(c.contractor) + '</option>').join('') + '</select>' : '') +
    '<label class="f" for="qsNote" style="margin-top:12px">' + esc(t('comment')) + ' (' + esc(t('optional')) + ')</label><textarea id="qsNote" maxlength="300"></textarea>' +
    '<label class="f" style="margin-top:12px">' + esc(t('sign_here')) + ' *</label><canvas class="sigpad" id="qsPad" aria-label="' + esc(t('sign_here')) + '"></canvas>' +
    '<div class="row" style="margin-top:6px"><button class="btn s" id="qsClear" type="button">' + esc(t('clear')) + '</button><span class="mute grow">' + esc(t('qs_sign_help')) + '</span></div>' +
    '<p class="err" id="qsErr" role="alert"></p><button class="btn p block" id="qsOk" disabled>' + esc(t('qs_sign')) + '</button>',
    (box, close) => {
      const ok = $('#qsOk', box), pad = sigPad($('#qsPad', box), () => { ok.disabled = !pad.drawn(); });
      $('#qsClear', box).addEventListener('click', () => { pad.clear(); ok.disabled = true; });
      ok.addEventListener('click', async () => {
        ok.disabled = true; $('#qsErr', box).textContent = '';
        try{ await rpc('qs_sign', { p_site: state.siteId, p: { kind, from, to, agency_id: ($('#qsAg', box) || {}).value || null, note: $('#qsNote', box).value.trim(), signature: pad.data() } });
          close(); toast(t('qs_signed_ok')); done(); }
        catch(e){ $('#qsErr', box).textContent = errText(e); ok.disabled = !pad.drawn(); }
      });
    }, { sticky: true });
}
// BOQ code and description per activity (one save for every change).
async function qsBoq(body){
  let list; try{ list = await rpc('qs_boq', { p_site: state.siteId }); }catch(e){ body.innerHTML = '<div class="card empty">' + esc(errText(e)) + '</div>'; return; }
  if(state.view !== 'qs') return;
  body.innerHTML = '<div class="card"><h2>🏷 ' + esc(t('qs_boq')) + helpBtn('qs_boq_help h_boq') + '</h2>' +
    '<div class="scroll"><table><thead><tr><th>' + esc(t('activity')) + '</th><th>' + esc(t('boq_code')) + '</th><th>' + esc(t('boq_desc')) + '</th></tr></thead><tbody>' +
    list.map((a) => '<tr data-boq="' + a.activity_id + '"><td>' + esc(a.activity) + ' <span class="mute">(' + esc(a.unit) + ')</span></td>' +
      '<td><input data-f="code"' + (canQsEdit() ? '' : ' readonly') + ' maxlength="40" style="width:120px" value="' + esc(a.code || '') + '" aria-label="' + esc(t('boq_code') + ' ' + a.activity) + '"></td>' +
      '<td><input data-f="description"' + (canQsEdit() ? '' : ' readonly') + ' maxlength="300" style="min-width:220px" value="' + esc(a.description || '') + '" aria-label="' + esc(t('boq_desc') + ' ' + a.activity) + '"></td></tr>').join('') + '</tbody></table></div>' +
    (canQsEdit() ? '<p class="err" id="bqErr" role="alert"></p><button class="btn p" id="bqSave">' + esc(t('save')) + '</button>' : '') + '</div>';
  if(!canQsEdit()) return;
  $('#bqSave', body).addEventListener('click', async () => {
    const b = $('#bqSave', body); b.disabled = true; $('#bqErr', body).textContent = '';
    try{
      for(const tr of $$('[data-boq]', body)){
        const a = list.find((x) => x.activity_id === tr.dataset.boq), code = $('[data-f="code"]', tr).value.trim(), desc = $('[data-f="description"]', tr).value.trim();
        if(code !== (a.code || '') || desc !== (a.description || '')) await rpc('qs_save_boq', { p_site: state.siteId, p: { activity_id: a.activity_id, code, description: desc } });
      }
      toast(t('saved')); qsBoq(body);
    }catch(e){ $('#bqErr', body).textContent = errText(e); b.disabled = false; }
  });
}

/* ------------------------------------------------- stopped days (build 3.5) */
const STOP_REASONS = ['holiday', 'weather', 'incident', 'authority', 'other'];
function stopIcon(k){ return { holiday: '🎉', weather: '🌧️', incident: '⚠️', authority: '🏛️', other: '✋' }[k] || '⛔'; }
function stopDates(x){ return x.from === x.to ? fmtDate(x.from) : fmtDate(x.from) + ' – ' + fmtDate(x.to); }
function stopWhere(x){ return x.whole_site ? t('whole_site') : (x.locations || []).join(', '); }
function stopLine(x){ return t('stop_line', { where: stopWhere(x), dates: stopDates(x), why: t('stop_' + x.reason) + (x.note ? ' – ' + x.note : '') }); }
function stopsCardHtml(list){
  if(!list || !list.length) return '';
  return '<div class="card stopcard" id="dStops"><h2>⛔ ' + esc(t('stopped_days')) + helpBtn('h_stops') + '</h2>' +
    list.map((x) => '<p style="margin:4px 0">' + esc(stopIcon(x.reason)) + ' ' + esc(stopLine(x)) + '</p>').join('') + '<p class="hint">' + esc(t('stops_not_counted')) + '</p></div>';
}
// Home: today's and tomorrow's stops for my places.
async function homeStops(){
  const today = todayStr();
  const d = await rpc('stops', { p_site: state.siteId, p_from: today, p_to: addDays(today, 1) }).catch(() => null);
  const el = $('#hStops'); if(!el || state.view !== 'home' || !d || !d.list.length) return;
  el.innerHTML = d.list.map((x) => '<div class="banner stopban tap" data-go="stops">' + esc(stopIcon(x.reason)) + ' <b>' + esc(t(x.from <= today ? 'stopped_today' : 'stopped_tomorrow', { where: stopWhere(x) })) + '</b> ' +
    esc(t('stop_' + x.reason) + (x.note ? ' – ' + x.note : '')) + (x.to > today ? ' <span class="mute">(' + esc(stopDates(x)) + ')</span>' : '') +
    '<br><small>' + esc(t('stop_no_report')) + '</small></div>').join('');
}
async function renderStops(){
  const today = todayStr();
  $('#view').innerHTML = '<button class="btn s" data-go="more" style="margin-bottom:10px">← ' + esc(t('back')) + '</button>' +
    '<h1 style="font-size:20px;margin-bottom:10px">⛔ ' + esc(t('stopped_days')) + helpBtn('stops_sub h_stops') + '</h1><div id="spBody">' + skeleton() + '</div>';
  let d; try{ d = await rpc('stops', { p_site: state.siteId, p_from: addDays(today, -60), p_to: addDays(today, 340) }); }
  catch(e){ $('#spBody').innerHTML = '<div class="card empty">' + esc(errText(e)) + '</div>'; return; }
  if(state.view !== 'stops') return;
  const ahead = d.list.filter((x) => x.to >= today), past = d.list.filter((x) => x.to < today).reverse();
  const card = (x) => '<div class="card stopcard"><div class="row" style="justify-content:space-between;align-items:flex-start"><div><h2 style="margin:0 0 4px">' + esc(stopIcon(x.reason)) + ' ' + esc(t('stop_' + x.reason)) + ' <small class="num">' + esc(stopDates(x)) + '</small></h2>' +
    '<p style="margin:0"><b>' + esc(stopWhere(x)) + '</b>' + (x.note ? ' · ' + esc(x.note) : '') + '</p><p class="mute" style="margin:4px 0 0">' + esc(t('stop_added_by', { n: x.by || '', d: fmtDate(x.at) })) + '</p></div>' +
    (x.can_delete ? '<button class="btn s d" data-del="' + x.id + '">' + esc(t('remove')) + '</button>' : '') + '</div></div>';
  $('#spBody').innerHTML = (d.can_add ? '<button class="btn p block" id="spAdd" style="margin-bottom:12px">+ ' + esc(t('stop_add')) + '</button>' : '') +
    '<h2 style="font-size:17px;margin:6px 0">' + esc(t('stops_ahead')) + '</h2>' + (ahead.length ? ahead.map(card).join('') : '<div class="card empty">' + esc(t('stops_none')) + '</div>') +
    (past.length ? '<h2 style="font-size:17px;margin:14px 0 6px">' + esc(t('stops_past')) + '</h2>' + past.map(card).join('') : '');
  const add = $('#spAdd'); if(add) add.addEventListener('click', () => stopForm(d));
  $('#spBody').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del]'); if(!b) return;
    if(!(await confirmBox(t('stop_remove_q'), t('remove')))) return;
    try{ await rpc('delete_stop', { p_site: state.siteId, p_id: b.dataset.del }); toast(t('stop_removed')); renderStops(); }catch(x){ toast(errText(x)); }
  });
}
function stopForm(d){
  const today = todayStr(), mine = (state.data.locations || []).filter((l) => l.mine || d.whole_site);
  openModal(modalHead('⛔ ' + esc(t('stop_add'))) +
    '<div class="row"><div class="grow"><label class="f" for="spFrom">' + esc(t('from')) + '</label><input type="date" id="spFrom" value="' + today + '" min="' + addDays(today, -60) + '"></div>' +
    '<div class="grow"><label class="f" for="spTo">' + esc(t('to')) + '</label><input type="date" id="spTo" value="' + today + '" min="' + addDays(today, -60) + '"></div></div>' +
    '<label class="f" style="margin-top:10px">' + esc(t('stop_where')) + '</label><div class="chips" id="spLocs">' +
      (d.whole_site ? '<button type="button" class="chip" data-all="1" aria-pressed="false">🏗️ ' + esc(t('whole_site')) + '</button>' : '') +
      mine.map((l) => '<button type="button" class="chip" data-loc="' + l.id + '" aria-pressed="false">' + esc(l.name) + '</button>').join('') + '</div>' +
    '<label class="f" style="margin-top:10px">' + esc(t('main_reason')) + '</label><div class="chips" id="spWhy">' +
      STOP_REASONS.map((k) => '<button type="button" class="chip" data-why="' + k + '" aria-pressed="' + (k === 'weather') + '">' + stopIcon(k) + ' ' + esc(t('stop_' + k)) + '</button>').join('') + '</div>' +
    '<label class="f" for="spNote" style="margin-top:10px">' + esc(t('note')) + '</label><input id="spNote" maxlength="300" placeholder="' + esc(t('stop_note_eg')) + '">' +
    '<p class="hint">' + esc(t('stops_not_counted')) + '</p><p class="err" id="spErr" role="alert"></p><button class="btn p block" id="spOk">' + esc(t('save')) + '</button>',
    (box, close) => {
      $('#spLocs', box).addEventListener('click', (e) => {
        const b = e.target.closest('.chip'); if(!b) return;
        const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', on);
        if(b.dataset.all && on) $$('[data-loc]', box).forEach((x) => x.setAttribute('aria-pressed', 'false'));
        if(b.dataset.loc && on){ const a = $('[data-all]', box); if(a) a.setAttribute('aria-pressed', 'false'); }
      });
      $('#spWhy', box).addEventListener('click', (e) => { const b = e.target.closest('[data-why]'); if(!b) return; $$('[data-why]', box).forEach((x) => x.setAttribute('aria-pressed', x === b)); });
      $('#spFrom', box).addEventListener('change', (e) => { const to = $('#spTo', box); if(!to.value || to.value < e.target.value) to.value = e.target.value; });
      $('#spOk', box).addEventListener('click', async () => {
        const err = $('#spErr', box); err.textContent = '';
        const all = $('[data-all][aria-pressed="true"]', box), locs = $$('[data-loc][aria-pressed="true"]', box).map((b) => b.dataset.loc);
        if(!all && !locs.length){ err.textContent = t('stop_pick_place'); return; }
        const ok = $('#spOk', box); ok.disabled = true;
        try{
          await rpc('save_stop', { p_site: state.siteId, p: { from: $('#spFrom', box).value, to: $('#spTo', box).value, location_ids: all ? [] : locs,
            reason: ($('[data-why][aria-pressed="true"]', box) || {}).dataset.why, note: $('#spNote', box).value.trim() } });
          close(); toast(t('saved')); renderStops();
        }catch(x){ err.textContent = errText(x); ok.disabled = false; }
      });
    }, { sticky: true });
}

/* ------------------------------------------------ build 3.7: the plant team
   The plant supervisor logs every machine each day (hours working and the activity served, hours standing and
   why, and its crew). The plant manager checks the logs and sends the plant manager's daily report to the project
   manager. A construction manager covers when no plant manager is on site. */
function plantNav(){ return !!site() && (can('plant_log') || state.me.role === 'plant_manager'); }
function canPlant(){ return !!site() && (plantNav() || can('plant_view') || can('plant_check') || can('plant_report') || isAdmin()); }
const plantState = { tab: 'today', date: '', from: '', to: '' };
const PLANT_ST = { sent: '⏳', approved: '✅', returned: '↩️' };
const plantStatus = (s) => '<span class="badge ' + (s === 'approved' ? 'b-good' : s === 'returned' ? 'b-bad' : 'b-warn') + '">' + (PLANT_ST[s] || '') + ' ' + esc(t('pl_st_' + s)) + '</span>';
const eqName = (labels, key) => L(labels, key);
async function renderPlant(){
  if(!canPlant()){ go('home'); return; }
  const st = plantState; if(!st.date) st.date = todayStr();
  $('#view').innerHTML = '<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px"><h1 style="font-size:20px">🏗️ ' + esc(t('plant_screen')) + helpBtn('h_plant') + '</h1>' +
      '<input type="date" id="plDate" value="' + esc(st.date) + '" max="' + todayStr() + '" style="max-width:180px" aria-label="' + esc(t('date')) + '"></div>' +
    '<div class="seg" id="plTabs" role="group" style="margin-bottom:10px"></div><div id="plBody">' + skeleton() + '</div>';
  $('#plDate').addEventListener('change', (e) => { st.date = e.target.value || todayStr(); renderPlant(); });
  let b; try{ b = await rpc('plant_board', { p_site: state.siteId, p_date: st.date }); }
  catch(e){ $('#plBody').innerHTML = '<div class="card empty">' + esc(errText(e)) + '</div>'; return; }
  if(state.view !== 'plant') return;
  const c = b.can || {};
  const tabs = [['today', '🏗️ ' + t('pl_tab_today')]];
  if(c.check) tabs.push(['check', '✓ ' + t('pl_tab_check') + (+b.pending ? ' (' + b.pending + ')' : '')]);
  tabs.push(['reports', '📄 ' + t('pl_tab_reports')]);
  if(c.check || c.report || can('plant_view') || isAdmin()) tabs.push(['summary', '📊 ' + t('pl_tab_summary')]);
  if(c.machines) tabs.push(['machines', '🚜 ' + t('pl_tab_machines')]);
  if(c.rates) tabs.push(['rates', '💰 ' + t('pl_tab_rates')]);
  if(!tabs.some(([k]) => k === st.tab)) st.tab = 'today';
  $('#plTabs').innerHTML = tabs.map(([k, n]) => '<button type="button" data-t="' + k + '" aria-pressed="' + (st.tab === k) + '">' + esc(n) + '</button>').join('');
  $('#plTabs').addEventListener('click', (e) => { const x = e.target.closest('[data-t]'); if(!x) return; st.tab = x.dataset.t; renderPlant(); });
  const body = $('#plBody');
  if(st.tab === 'today') return plantToday(body, b);
  if(st.tab === 'check') return plantCheck(body, b);
  if(st.tab === 'reports') return plantReports(body, b);
  if(st.tab === 'summary') return plantSummary(body);
  if(st.tab === 'machines') return plantMachines(body, b);
  if(st.tab === 'rates') return plantRatesCard(body);
}
function plantToday(body, b){
  const c = b.can || {};
  const actName = (id) => { const a = (state.data.activities || []).find((x) => x.id === id); return a ? L(a.labels, a.key) : ''; };
  body.innerHTML = (b.plant_team ? '' : '<div class="banner">ℹ️ ' + esc(t('pl_team_off')) + '</div>') +
    ((b.missing || []).length ? '<div class="banner" style="border-color:var(--rose)">⚠️ <b>' + esc(t('pl_missing_n', { n: b.missing.length })) + '</b> ' + b.missing.map((m) => esc(m.code)).join(', ') + '</div>' : '') +
    (b.machines.length ? b.machines.map((m) => '<div class="card plcard"><div class="row" style="justify-content:space-between;align-items:flex-start">' +
        '<div><h2 style="margin:0">' + picSpan('equipment', m.type_key) + ' <span class="num">' + esc(m.code) + '</span> <small class="mute">' + esc(eqName(m.type_labels, m.type_key)) + '</small></h2>' +
        '<p class="mute" style="margin:2px 0 0">' + esc(m.supplier || t('pl_own_plant')) + (m.stopped ? ' · <span class="badge b-none">⛔ ' + esc(t('stopped_days')) + '</span>' : '') + '</p></div>' +
        (c.log || c.check ? '<button class="btn s p" data-log="' + m.id + '">' + esc(m.logs.length ? t('pl_add_shift') : t('pl_log')) + '</button>' : '') + '</div>' +
        (m.logs.length ? m.logs.map((l) => '<div class="hrow tap" data-edit="' + m.id + '|' + l.id + '"><span>' + (l.shift === 'night' ? '🌙' : '☀️') + ' <b class="num">' + num(l.hours_working, 1) + '</b> ' + esc(t('pl_h_working')) +
            ((l.work || []).length ? ' (' + l.work.map((w) => esc(actName(w.activity_id)) + ((l.work.length > 1) ? ' <span class="num">' + num(w.hours, 1) + '</span>' : '')).join(', ') + ')' : (l.activity_id ? ' (' + esc(actName(l.activity_id)) + ')' : '')) +
            (l.place ? ' · 📍 ' + esc(l.place) : '') + ' · <b class="num">' + num(l.hours_idle, 1) + '</b> ' + esc(t('pl_h_idle')) + ' · 👷 <span class="num">' + num(l.crew.reduce((n, x) => n + x.workers, 0)) + '</span></span> ' +
            plantStatus(l.status) + (l.used_in ? ' <span class="badge b-none">' + esc(l.used_in) + '</span>' : '') + (l.return_note ? '<br><span class="err">↩️ ' + esc(l.return_note) + '</span>' : '') + '</div>').join('')
          : '<p class="mute" style="margin:6px 0 0">' + esc(m.stopped ? t('pl_stopped_note') : t('pl_no_log')) + '</p>') + '</div>').join('')
      : '<div class="card empty">' + esc(t('pl_no_machines')) + '</div>');
  body.onclick = (e) => {
    const lg = e.target.closest('[data-log]'); if(lg) return plantLogForm(b, b.machines.find((m) => m.id === lg.dataset.log), null);
    const ed = e.target.closest('[data-edit]'); if(ed){ const [mid, lid] = ed.dataset.edit.split('|'); const m = b.machines.find((x) => x.id === mid); return plantLogForm(b, m, m.logs.find((x) => x.id === lid)); }
  };
}
// One machine's log: shift, where it worked (a note), working hours split over the activities served,
// hours standing and why, and the crew. Build 3.9: plant is for the whole site, so no location to pick.
function plantLogForm(b, m, log){
  const d = state.data, crew = log ? log.crew.map((x) => Object.assign({ auto: +x.hours === (+log.hours_working || 0) + (+log.hours_idle || 0) }, x)) : [];
  const shift = log ? log.shift : (m.logs.some((l) => l.shift === 'day') ? 'night' : 'day');
  const opt = (arr, sel, lab, none) => (none ? '<option value="">' + esc(none) + '</option>' : '') + arr.map((x) => '<option value="' + x.id + '"' + (x.id === sel ? ' selected' : '') + '>' + esc(lab(x)) + '</option>').join('');
  const { box, close } = openModal(modalHead(picSpan('equipment', m.type_key) + ' <span class="num">' + esc(m.code) + '</span> · ' + esc(fmtDate(b.date))) +
    (m.stopped ? '<div class="banner">⛔ ' + esc(t('pl_stopped_note')) + '</div>' : '') +
    (log && log.return_note ? '<div class="banner" style="border-color:var(--rose)">↩️ ' + esc(log.return_note) + '</div>' : '') +
    '<div class="row"><div class="grow"><label class="f">' + esc(t('shift')) + '</label><div class="seg" id="plShift" role="group"><button type="button" data-v="day" aria-pressed="' + (shift === 'day') + '">☀️ ' + esc(t('day')) + '</button><button type="button" data-v="night" aria-pressed="' + (shift === 'night') + '">🌙 ' + esc(t('night')) + '</button></div></div>' +
      '<div class="grow"><label class="f" for="plPlace">' + esc(t('pl_place')) + helpBtn('h_pl_place') + '</label><input id="plPlace" maxlength="120" value="' + esc(log && log.place || '') + '" placeholder="' + esc(t('pl_place_eg')) + '"></div></div>' +
    // build 4.0: a machine is costed on its own hours for the whole site, so its hours are all we ask (not the activities it served)
    '<div class="row" style="margin-top:8px"><div class="grow"><label class="f" for="plW">' + esc(t('pl_hours_working')) + helpBtn('h_pl_working') + '</label><input id="plW" type="number" inputmode="decimal" min="0" max="24" step="0.5" value="' + esc(log ? log.hours_working : '') + '"></div>' +
      '<div class="grow"><label class="f" for="plI">' + esc(t('pl_hours_idle')) + helpBtn('h_pl_idle') + '</label><input id="plI" type="number" inputmode="decimal" min="0" max="24" step="0.5" value="' + esc(log ? log.hours_idle : '') + '"></div>' +
      '<div class="grow"><label class="f" for="plWhy">' + esc(t('idle_cause')) + '</label><select id="plWhy">' + opt(d.idle_reasons || [], log && log.idle_reason_id, (x) => L(x.labels, x.key), t('choose')) + '</select></div></div>' +
    '<h3 style="margin:14px 0 4px;font-size:15px">👷 ' + esc(t('pl_crew')) + helpBtn('h_pl_crew') + '</h3><div id="plCrew"></div>' +
    '<div class="addtrade"><select id="plAddCrew" aria-label="' + esc(t('add_trade')) + '"></select></div>' +
    '<label class="f" for="plNote" style="margin-top:10px">' + esc(t('ru_notes')) + ' (' + esc(t('optional')) + ')</label><textarea id="plNote" maxlength="500">' + esc(log ? log.note : '') + '</textarea>' +
    '<p class="err" id="plErr" role="alert"></p><button class="btn p block" id="plSave">' + esc(t('save')) + '</button>', null, { sticky: true, noFocus: true });
  const pts = b.plant_trades || [];
  const drawCrew = () => {
    $('#plCrew', box).innerHTML = crew.length ? crew.map((x, i) => { const tr = pts.find((p) => p.id === x.trade_id) || {};
      return '<div class="tr on"><span class="tn">' + picSpan('trade', tr.key) + esc(L(tr.labels, tr.key)) + '</span><span class="row" style="gap:6px;flex-wrap:nowrap">' +
        '<input data-ci="' + i + '" data-k="workers" inputmode="numeric" style="width:64px" value="' + esc(x.workers) + '" aria-label="' + esc(t('workers')) + '" placeholder="' + esc(t('workers')) + '">' +
        '<input data-ci="' + i + '" data-k="hours" inputmode="decimal" style="width:64px" value="' + esc(x.hours) + '" aria-label="' + esc(t('hours')) + '" placeholder="' + esc(t('hours')) + '"></span>' +
        '<button type="button" class="trx" data-rc="' + i + '" aria-label="' + esc(t('remove')) + '">×</button></div>'; }).join('') : '<p class="mute" style="margin:4px 0">' + esc(t('pl_no_crew')) + '</p>';
    const rest = pts.filter((p) => !crew.some((x) => x.trade_id === p.id));
    $('#plAddCrew', box).innerHTML = '<option value="">+ ' + esc(t('pl_add_crew')) + '</option>' + rest.map((p) => '<option value="' + p.id + '">' + esc(L(p.labels, p.key)) + '</option>').join('');
    $('#plAddCrew', box).parentNode.hidden = !rest.length;
  };
  drawCrew();
  const wTot = () => +$('#plW', box).value || 0;
  // build 5.3: the crew's hours follow the machine's (working + standing) until someone types them
  const crewH = () => (wTot() + (+$('#plI', box).value || 0)) || siteSettings().default_hours || 8;
  ['#plW', '#plI'].forEach((k) => $(k, box).addEventListener('input', () => crew.forEach((x, i) => { if(!x.auto) return; x.hours = crewH(); const el = $('#plCrew [data-ci="' + i + '"][data-k=hours]', box); if(el) el.value = x.hours; })));
  let sh = shift;
  $('#plShift', box).addEventListener('click', (e) => { const x = e.target.closest('[data-v]'); if(!x) return; sh = x.dataset.v; $$('#plShift button', box).forEach((y) => y.setAttribute('aria-pressed', y === x)); });
  $('#plAddCrew', box).addEventListener('change', (e) => { if(!e.target.value) return;
    crew.push({ trade_id: e.target.value, workers: 1, hours: crewH(), auto: true }); drawCrew(); });
  $('#plCrew', box).addEventListener('input', (e) => { const x = e.target.closest('[data-ci]'); if(!x) return; const c = crew[+x.dataset.ci]; c[x.dataset.k] = x.value; if(x.dataset.k === 'hours') c.auto = false; });
  $('#plCrew', box).addEventListener('click', (e) => { const x = e.target.closest('[data-rc]'); if(x){ crew.splice(+x.dataset.rc, 1); drawCrew(); } });
  $('#plSave', box).addEventListener('click', async () => {
    const p = { id: log ? log.id : null, machine_id: m.id, log_date: b.date, shift: sh, place: $('#plPlace', box).value.trim(),
      hours_working: wTot(), hours_idle: $('#plI', box).value, idle_reason_id: $('#plWhy', box).value || null,
      note: $('#plNote', box).value.trim(), crew: crew.map((x) => ({ trade_id: x.trade_id, workers: +x.workers, hours: +x.hours })) };
    $('#plSave', box).disabled = true; $('#plErr', box).textContent = '';
    try{ const r = await rpc('save_plant_log', { p_site: state.siteId, p }); close(); toast(r.status === 'approved' ? t('pl_saved_checked') : t('pl_saved')); renderPlant(); }
    catch(e){ $('#plErr', box).textContent = errText(e); $('#plSave', box).disabled = false; }
  });
}
async function plantCheck(body){
  let list; try{ list = await rpc('plant_to_check', { p_site: state.siteId }); }catch(e){ body.innerHTML = '<div class="card empty">' + esc(errText(e)) + '</div>'; return; }
  body.innerHTML = '<p class="hint" style="margin-top:0">' + esc(t('h_pl_check')) + '</p>' + (list.length ? list.map((x) => '<div class="card plcard"><div class="row" style="justify-content:space-between;align-items:center">' +
      '<div><b class="num">' + esc(x.machine) + '</b> ' + esc(eqName(x.type_labels, x.type_key)) + ' <span class="mute num">' + esc(fmtDate(x.date)) + ' ' + (x.shift === 'night' ? '🌙' : '☀️') + '</span><br>' +
      '<span class="num">' + num(x.hours_working, 1) + '</span> ' + esc(t('pl_h_working')) + ' · <span class="num">' + num(x.hours_idle, 1) + '</span> ' + esc(t('pl_h_idle')) + ' · 👷 ' + num(x.crew) + ' · ' + esc(x.author) + (x.late ? ' <span class="badge b-warn">' + esc(t('late')) + '</span>' : '') + '</div>' +
      '<div class="row" style="gap:6px"><button class="btn s p" data-ok="' + x.id + '">✓ ' + esc(t('approve')) + '</button><button class="btn s d" data-ret="' + x.id + '">↩ ' + esc(t('return')) + '</button></div></div></div>').join('')
    : '<div class="card empty">' + esc(t('pl_nothing_to_check')) + '</div>');
  body.onclick = async (e) => {
    const ok = e.target.closest('[data-ok]'), rt = e.target.closest('[data-ret]');
    if(ok){ try{ await rpc('check_plant_log', { p_id: ok.dataset.ok, p_action: 'approve', p_note: '' }); toast(t('pl_checked')); renderPlant(); }catch(x){ toast(errText(x)); } }
    if(rt) askNote(t('return'), t('pl_return_why'), async (note) => { await rpc('check_plant_log', { p_id: rt.dataset.ret, p_action: 'return', p_note: note }); toast(t('pl_returned')); renderPlant(); });
  };
}
function askNote(title, label, onOk){
  openModal(modalHead(esc(title)) + '<label class="f" for="anText">' + esc(label) + '</label><textarea id="anText" maxlength="500"></textarea><p class="err" id="anErr" role="alert"></p><button class="btn p block" id="anOk">' + esc(title) + '</button>',
    (box, close) => $('#anOk', box).addEventListener('click', async () => { try{ await onOk($('#anText', box).value.trim()); close(); }catch(e){ $('#anErr', box).textContent = errText(e); } }));
}
async function plantReports(body, b){
  const c = b.can || {}, today = todayStr();
  let list; try{ list = await rpc('list_plant_reports', { p_site: state.siteId, p_from: addDays(today, -30), p_to: today }); }catch(e){ list = []; }
  body.innerHTML = (c.report ? '<button class="btn p block" id="plNewRep" style="margin-bottom:10px">+ ' + esc(t('pl_new_report')) + '</button>' : '') +
    '<p class="hint" style="margin-top:0">' + esc(t('h_pl_report')) + '</p>' +
    (list.length ? '<div class="sheet cards"><table class="reg"><thead><tr><th>' + esc(t('report_no')) + '</th><th>' + esc(t('date')) + '</th><th class="n">' + esc(t('pl_machines')) + '</th><th>' + esc(t('status')) + '</th><th>' + esc(t('by')) + '</th></tr></thead><tbody>' +
      list.map((x) => '<tr class="tap" data-pr="' + x.id + '" tabindex="0"><td class="num"><b>' + esc(x.code || '') + '</b></td><td class="num">' + esc(fmtDate(x.date)) + '</td><td class="n num">' + num(x.machines) + '</td><td>' + esc(t('pr_st_' + x.status)) +
        (x.late ? ' <span class="badge b-warn">' + esc(t('late')) + '</span>' : '') + (x.waiting_on_me ? ' <span class="badge b-bad">⏳ ' + esc(t('waiting_on_me')) + '</span>' : '') + '</td><td>' + esc(x.author) + '</td></tr>').join('') + '</tbody></table></div>'
      : '<div class="card empty">' + esc(t('pl_no_reports')) + '</div>');
  const nb = $('#plNewRep'); if(nb) nb.addEventListener('click', () => newPlantReport(b, null));
  body.onclick = (e) => { const r = e.target.closest('[data-pr]'); if(r) openPlantReport(r.dataset.pr); };
}
function newPlantReport(b, prev){
  const logs = []; b.machines.forEach((m) => m.logs.forEach((l) => logs.push(Object.assign({ code: m.code, type_key: m.type_key, type_labels: m.type_labels }, l))));
  const free = (l) => l.status === 'approved' && (!l.used_in || (prev && l.used_in === prev.code));
  const { box, close } = openModal(modalHead('📄 ' + esc(t('pl_new_report')) + ' · ' + esc(fmtDate(b.date))) + '<p class="hint" style="margin-top:0">' + esc(t('h_pl_new_report')) + '</p>' +
    (logs.length ? logs.map((l) => '<label class="chk ru-pick' + (free(l) ? '' : ' off') + '"><input type="checkbox" data-id="' + l.id + '"' + (free(l) ? ' checked' : ' disabled') + '> <span><b class="num">' + esc(l.code) + '</b> ' + esc(eqName(l.type_labels, l.type_key)) +
        ' · <span class="num">' + num(l.hours_working, 1) + '</span> / <span class="num">' + num(l.hours_idle, 1) + '</span> h</span> ' + plantStatus(l.status) + (l.used_in && !free(l) ? ' <span class="badge b-none">' + esc(t('ru_used_in', { code: l.used_in })) + '</span>' : '') + '</label>').join('')
      : '<p class="mute">' + esc(t('pl_no_logs_day')) + '</p>') +
    '<label class="f" for="prNotes" style="margin-top:10px">' + esc(t('ru_notes')) + ' (' + esc(t('optional')) + ')</label><textarea id="prNotes" maxlength="2000"></textarea>' +
    '<label class="f" style="margin-top:12px">' + esc(t('sign_here')) + ' *</label><canvas class="sigpad" id="prPad"></canvas><button class="btn s" id="prClear" type="button" style="margin-top:6px">' + esc(t('clear')) + '</button>' +
    '<p class="err" id="prErr" role="alert"></p><button class="btn p block" id="prSend" disabled>✍️ ' + esc(t('sign_and_send')) + '</button>', null, { sticky: true, noFocus: true });
  const pad = sigPad($('#prPad', box), () => upd());
  const upd = () => { $('#prSend', box).disabled = !pad.drawn() || !$$('input[data-id]:checked', box).length; };
  box.addEventListener('change', upd); $('#prClear', box).addEventListener('click', () => { pad.clear(); upd(); });
  $('#prSend', box).addEventListener('click', async () => {
    $('#prSend', box).disabled = true; $('#prErr', box).textContent = '';
    try{ const r = await rpc('send_plant_report', { p_site: state.siteId, p: { id: prev ? prev.id : null, report_date: b.date, notes: $('#prNotes', box).value.trim(), signature: pad.data(),
        log_ids: $$('input[data-id]:checked', box).map((i) => i.dataset.id) } });
      close(); toast(t('sent_code', { code: r.code })); renderPlant(); }
    catch(e){ $('#prErr', box).textContent = errText(e); upd(); }
  });
}
async function openPlantReport(id){
  const m = openModal('<p class="empty">' + esc(t('loading')) + '</p>', null, { noFocus: true });
  m.box.parentNode.classList.add('wide');
  let d; try{ d = await rpc('get_plant_report', { p_id: id }); }catch(e){ m.box.innerHTML = modalHead('') + '<p class="err">' + esc(errText(e)) + '</p>'; return; }
  const r = d.report, f = d.figures || {}, k = f.totals || {}, c = d.can || {};
  m.box.innerHTML = printHead(t('pl_report') + ' ' + (r.code || ''), esc(fmtDate(r.report_date)), t('date')) +
    modalHead('<span class="num" style="color:var(--red)">' + esc(r.code || '') + '</span> ' + esc(t('pl_report'))) +
    '<p style="margin:-4px 0 6px">' + esc(fmtDate(r.report_date)) + ' · ' + esc(t('pr_st_' + r.status)) + (r.late ? ' <span class="badge b-warn">' + esc(t('late')) + '</span>' : '') + '</p>' +
    '<p class="mute">' + esc(t('prepared_by')) + ': <b>' + esc(r.author_name) + '</b> (' + esc(roleName(r.author_role)) + ')</p>' +
    (r.review_note ? (r.status === 'returned' ? '<div class="card sent-back" id="sentBack"><b>↩️ ' + esc(t('sent_back_by', { n: r.reviewed_name || '', d: fmtTime(r.reviewed_at) })) + '</b><p>' + esc(r.review_note) + '</p></div>'
                                              : '<div class="banner">💬 ' + esc(r.reviewed_name || '') + ': ' + esc(r.review_note) + '</div>') : '') +
    plantKpis(k) +
    '<div class="card" data-fold="prLogs" data-unfolded><h2>🚜 ' + esc(t('pl_by_machine')) + cnt(d.logs.length) + '</h2><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('pl_machine')) + '</th><th>' + esc(t('pl_place')) + '</th><th>' + esc(t('activity')) + '</th><th class="n">' + esc(t('pl_h_working')) + '</th><th class="n">' + esc(t('pl_h_idle')) + '</th><th>' + esc(t('idle_cause')) + '</th><th class="n">👷</th></tr></thead><tbody>' +
      d.logs.map((l) => '<tr><td><b class="num">' + esc(l.machine) + '</b> <span class="mute">' + esc(eqName(l.type_labels, l.type_key)) + '</span></td><td>' + esc(l.location) + '</td><td>' + esc(l.activity || '–') + '</td><td class="n num">' + num(l.hours_working, 1) + '</td><td class="n num">' + num(l.hours_idle, 1) + '</td><td>' + esc(l.idle_reason || '') + '</td><td class="n num">' + num(l.crew) + '</td></tr>').join('') + '</tbody></table></div></div>' +
    (r.notes ? '<div class="card"><h2>📝 ' + esc(t('ru_notes')) + '</h2><p style="white-space:pre-wrap;margin:0">' + esc(r.notes) + '</p></div>' : '') +
    '<div class="card signoffs" data-fold="rSign"><h2>' + esc(t('signoffs')) + '</h2><p>' + esc(r.author_name) + '</p>' + (/^data:image\/png;base64,/.test(r.signature || '') ? '<img src="' + r.signature + '" alt="' + esc(t('signature_of', { n: r.author_name })) + '">' : '') + '</div>' +
    '<div class="row noprint" style="margin-bottom:8px">' + (c.accept ? '<button class="btn p grow" data-act="accept">✓ ' + esc(t('accept')) + '</button>' : '') +
      (c.return ? '<button class="btn d grow" data-act="return">↩ ' + esc(t('return')) + '</button>' : '') + '<button class="btn grow" data-act="print">🖨 ' + esc(t('print_pdf')) + '</button></div>';
  m.box.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if(!b) return;
    if(b.dataset.act === 'print') return printModal();
    if(b.dataset.act === 'accept'){ try{ await rpc('review_plant_report', { p_id: id, p_action: 'accept', p_note: '' }); m.close(); toast(t('pl_accepted')); if(state.view === 'plant') renderPlant(); }catch(x){ toast(errText(x)); } }
    if(b.dataset.act === 'return') askNote(t('return'), t('pl_return_why'), async (note) => { await rpc('review_plant_report', { p_id: id, p_action: 'return', p_note: note }); m.close(); toast(t('pl_returned')); if(state.view === 'plant') renderPlant(); });
  });
}
// Build 3.9: the plant manager's summary over any dates: machine and crew hours, standing and why, cost.
async function plantSummary(body){
  const st = plantState, today = todayStr();
  if(!st.to) st.to = today; if(!st.from) st.from = today.slice(0, 8) + '01';
  body.innerHTML = '<div class="card"><div class="row"><div class="grow"><label class="f" for="psFrom">' + esc(t('from')) + '</label><input type="date" id="psFrom" value="' + esc(st.from) + '" max="' + today + '"></div>' +
    '<div class="grow"><label class="f" for="psTo">' + esc(t('to')) + '</label><input type="date" id="psTo" value="' + esc(st.to) + '" max="' + today + '"></div></div>' +
    '<p class="hint" style="margin-bottom:0">' + esc(t('h_pl_summary')) + '</p></div><div id="psBody">' + skeleton() + '</div>';
  const redo = () => { st.from = $('#psFrom').value || st.from; st.to = $('#psTo').value || st.to; plantSummary(body); };
  $('#psFrom').addEventListener('change', redo); $('#psTo').addEventListener('change', redo);
  let s; try{ s = await rpc('plant_summary', { p_site: state.siteId, f: { from: st.from, to: st.to } }); }
  catch(e){ $('#psBody').innerHTML = '<div class="card empty">' + esc(errText(e)) + '</div>'; return; }
  if(state.view !== 'plant' || st.tab !== 'summary' || !$('#psBody')) return;
  const k = s.totals || {}, costs = k.cost != null;
  const tbl = (head, rows) => '<div class="scroll"><table class="sumtbl"><thead><tr>' + head.map((h, i) => '<th' + (i ? ' class="n"' : '') + '>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
  $('#psBody').innerHTML = '<div class="card">' + plantKpis(k) +
      (+s.crew_on_reports ? '<p class="hint">👷 ' + esc(t('pl_crew_on_reports', { n: num(s.crew_on_reports) })) + '</p>' : '') + '</div>' +
    ((s.by_machine || []).length ? '<div class="card" data-fold="psMach" data-unfolded><h2>🚜 ' + esc(t('pl_by_machine')) + cnt(s.by_machine.length) + '</h2>' + tbl([t('pl_machine'), t('pl_h_working'), t('pl_h_idle'), '👷'].concat(costs ? [t('plant_cost'), t('plant_idle_loss')] : []),
        s.by_machine.map((m) => '<tr><td><b class="num">' + esc(m.code) + '</b> <span class="mute">' + esc(m.type) + (m.supplier ? ' · ' + esc(m.supplier) : '') + '</span></td><td class="n num">' + num(m.work_h, 1) + '</td><td class="n num">' + num(m.idle_h, 1) + '</td><td class="n num">' + num(m.crew) + '</td>' +
          (costs ? '<td class="n num">' + num(m.cost) + '</td><td class="n num">' + num(m.idle_loss) + '</td>' : '') + '</tr>')) + '</div>' : '<div class="card empty">' + esc(t('pl_no_logs_range')) + '</div>') +
    ((s.by_cause || []).length ? '<div class="card" data-fold="psCause"><h2>⏸️ ' + esc(t('pl_idle_by_cause')) + cnt(s.by_cause.length) + '</h2>' + tbl([t('idle_cause'), t('pl_h_idle')].concat(costs ? [t('plant_idle_loss')] : []),
        s.by_cause.map((x) => '<tr><td>' + esc(x.cause.startsWith('stop:') ? '⛔ ' + t('stop_' + x.cause.slice(5)) : (x.label || t('idle_no_reason'))) + '</td><td class="n num">' + num(x.idle_h, 1) + '</td>' + (costs ? '<td class="n num">' + num(x.idle_loss) + '</td>' : '') + '</tr>')) + '</div>' : '');
}
function plantKpis(k){
  return '<div class="kpis"><div class="kpi"><span>' + esc(t('pl_h_working')) + '</span><b class="num">' + num(k.work_h, 1) + '</b><small>' + esc(t('pl_machines_n', { n: num(k.machines) })) + '</small></div>' +
    '<div class="kpi"><span>' + esc(t('pl_h_idle')) + '</span><b class="num">' + num(k.idle_h, 1) + '</b></div>' +
    '<div class="kpi"><span>' + esc(t('pl_crew')) + '</span><b class="num">' + num(k.crew_workers) + '</b><small><span class="num">' + num(k.crew_mh, 1) + '</span> ' + esc(t('manhrs')) + '</small></div>' +
    (k.cost != null ? '<div class="kpi"><span>' + esc(t('plant_cost')) + '</span><b class="num">' + num(k.cost) + '</b><small>' + esc(t('currency')) + '</small></div>' +
      '<div class="kpi"><span>' + esc(t('plant_idle_loss')) + '</span><b class="num">' + num(k.idle_loss) + '</b><small>' + esc(t('currency')) + '</small></div>' : '') + '</div>' +
    (+k.missing_rates ? '<p class="hint">⚠️ ' + esc(t('pl_missing_rates', { n: k.missing_rates })) + '</p>' : '');
}
function plantMachines(body, b){
  const d = state.data, eq = d.equipment || [], ags = d.agencies || [];
  const nm = (arr, id, f) => { const x = arr.find((y) => y.id === id); return x ? f(x) : ''; };
  body.innerHTML = '<button class="btn p block" id="mcNew" style="margin-bottom:10px">+ ' + esc(t('pl_add_machine')) + '</button><p class="hint" style="margin-top:0">' + esc(t('h_pl_machines')) + '</p>' +
    (b.all_machines.length ? '<div class="sheet cards"><table class="reg"><thead><tr><th>' + esc(t('pl_machine')) + '</th><th>' + esc(t('pl_type')) + '</th><th>' + esc(t('pl_supplier')) + '</th><th>' + esc(t('pl_on_hire')) + '</th></tr></thead><tbody>' +
      b.all_machines.map((m) => '<tr class="tap" data-mc="' + m.id + '" tabindex="0"' + (m.active ? '' : ' style="opacity:.55"') + '><td class="num"><b>' + esc(m.code) + '</b></td><td>' + esc(nm(eq, m.equipment_id, (x) => L(x.labels, x.key))) + '</td><td>' + esc(nm(ags, m.agency_id, (x) => x.name) || t('pl_own_plant')) + (m.with_operator ? '<br><span class="badge">👷 ' + esc(t('pl_op_included')) + '</span>' : '') + '</td>' +
        '<td class="num">' + esc(fmtDate(m.on_hire)) + (m.off_hire ? ' – ' + esc(fmtDate(m.off_hire)) : '') + '</td></tr>').join('') + '</tbody></table></div>' : '<div class="card empty">' + esc(t('pl_no_machines')) + '</div>');
  $('#mcNew').addEventListener('click', () => machineForm(null));
  body.onclick = (e) => { const r = e.target.closest('[data-mc]'); if(r) machineForm(b.all_machines.find((m) => m.id === r.dataset.mc)); };
}
function machineForm(m){
  const d = state.data, opt = (arr, sel, lab, none) => (none != null ? '<option value="">' + esc(none) + '</option>' : '') + arr.map((x) => '<option value="' + x.id + '"' + (x.id === sel ? ' selected' : '') + '>' + esc(lab(x)) + '</option>').join('');
  const ags = (d.agencies || []).slice().sort((a, b) => (a.kind === 'plant' ? 0 : 1) - (b.kind === 'plant' ? 0 : 1));
  openModal(modalHead(esc(m ? t('edit') : t('pl_add_machine'))) +
    '<div class="row"><div class="grow"><label class="f" for="mcType">' + esc(t('pl_type')) + '</label><select id="mcType">' + opt(d.equipment || [], m && m.equipment_id, (x) => L(x.labels, x.key)) + '</select></div>' +
      '<div class="grow"><label class="f" for="mcCode">' + esc(t('pl_code')) + helpBtn('h_pl_code') + '</label><input id="mcCode" maxlength="30" value="' + esc(m ? m.code : '') + '" placeholder="TC-01"></div></div>' +
    '<div class="row" style="margin-top:8px"><div class="grow"><label class="f" for="mcAg">' + esc(t('pl_supplier')) + helpBtn('h_pl_supplier') + '</label><select id="mcAg">' + opt(ags, m && m.agency_id, (x) => (KIND_IC[x.kind] || '') + ' ' + x.name, t('pl_own_plant')) + '</select></div>' +
      '</div>' +
    '<label class="chk" id="mcOpWrap" style="margin-top:8px"' + (m && m.agency_id ? '' : ' hidden') + '><input type="checkbox" id="mcOp"' + (m && m.with_operator ? ' checked' : '') + '> ' + esc(t('pl_with_operator')) + helpBtn('h_pl_with_operator') + '</label>' +
    '<div class="row" style="margin-top:8px"><div class="grow"><label class="f" for="mcOn">' + esc(t('pl_on_hire')) + '</label><input type="date" id="mcOn" value="' + esc(m ? m.on_hire : todayStr()) + '"></div>' +
      '<div class="grow"><label class="f" for="mcOff">' + esc(t('pl_off_hire')) + ' (' + esc(t('optional')) + ')</label><input type="date" id="mcOff" value="' + esc(m && m.off_hire || '') + '"></div></div>' +
    (m ? '<label class="row" style="align-items:center;gap:8px;margin-top:10px;min-height:44px"><input type="checkbox" id="mcActive"' + (m.active ? ' checked' : '') + '> ' + esc(t('active')) + '</label>' : '') +
    '<p class="err" id="mcErr" role="alert"></p><button class="btn p block" id="mcSave">' + esc(t('save')) + '</button>',
    (box, close) => {
      $('#mcAg', box).addEventListener('change', (e) => { $('#mcOpWrap', box).hidden = !e.target.value; });
      $('#mcSave', box).addEventListener('click', async () => {
      try{ await rpc('save_machine', { p_site: state.siteId, p: { id: m ? m.id : null, equipment_id: $('#mcType', box).value, code: $('#mcCode', box).value, agency_id: $('#mcAg', box).value || null,
          location_id: null, on_hire: $('#mcOn', box).value, off_hire: $('#mcOff', box).value || null, active: $('#mcActive', box) ? $('#mcActive', box).checked : true,
          with_operator: !!$('#mcAg', box).value && $('#mcOp', box).checked } });
        close(); toast(t('saved')); renderPlant(); }
      catch(e){ $('#mcErr', box).textContent = errText(e); }
    }); });
}
// Machine rates: per working hour and per standing hour, for every supplier or one, each from a date.
function plantRatesCard(el){
  const d = state.data, card = document.createElement('div'); card.className = 'card'; el.innerHTML = ''; el.appendChild(card);
  let ag = '';
  const draw = async () => {
    let rates = []; try{ rates = await rpc('plant_rates', { p_site: state.siteId }); }catch(e){ card.innerHTML = '<p class="err">' + esc(errText(e)) + '</p>'; return; }
    const today = todayStr(), cur = (eq) => { let best = null; for(const r of rates) if(r.equipment_id === eq && (r.agency_id || '') === ag && r.from <= today && (!best || r.from > best.from)) best = r; return best; };
    const gen = (eq) => { let best = null; for(const r of rates) if(r.equipment_id === eq && !r.agency_id && r.from <= today && (!best || r.from > best.from)) best = r; return best; };
    const ags = (d.agencies || []).filter((a) => a.kind === 'plant').concat((d.agencies || []).filter((a) => a.kind !== 'plant'));
    card.innerHTML = '<h2>💰 ' + esc(t('pl_rates')) + helpBtn('pl_rates_help h_pl_rates') + '</h2>' +
      '<label class="f" for="prAg">' + esc(t('pl_supplier')) + '</label><select id="prAg"><option value="">' + esc(t('pl_all_suppliers')) + '</option>' + ags.map((a) => '<option value="' + a.id + '"' + (a.id === ag ? ' selected' : '') + '>' + esc((KIND_IC[a.kind] || '') + ' ' + a.name) + '</option>').join('') + '</select>' +
      '<div class="scroll" style="margin-top:8px"><table class="rates"><thead><tr><th>' + esc(t('pl_type')) + '</th><th>' + esc(t('pl_rate_work')) + '</th><th>' + esc(t('pl_rate_idle')) + '</th><th>' + esc(t('pl_rate_ot')) + helpBtn('h_pl_rate_ot') + '</th></tr></thead><tbody>' +
      (d.equipment || []).map((e) => { const c = cur(e.id), g = ag ? gen(e.id) : null;
        return '<tr><td>' + picSpan('equipment', e.key) + esc(L(e.labels, e.key)) + '</td><td><input data-pw="' + e.id + '" data-was="' + esc(c ? c.rate : '') + '" inputmode="decimal" style="width:100px" value="' + esc(c ? c.rate : '') + '" placeholder="' + esc(g ? t('rate_general_ph', { n: num(g.rate, 2) }) : '0.00') + '"></td>' +
          '<td><input data-pi="' + e.id + '" data-was="' + esc(c && c.idle_rate != null ? c.idle_rate : '') + '" inputmode="decimal" style="width:100px" value="' + esc(c && c.idle_rate != null ? c.idle_rate : '') + '" placeholder="' + esc(t('pl_same_rate')) + '"></td>' +
          '<td><input data-po="' + e.id + '" data-was="' + esc(c && c.ot_rate != null ? c.ot_rate : '') + '" inputmode="decimal" style="width:100px" value="' + esc(c && c.ot_rate != null ? c.ot_rate : '') + '" placeholder="' + esc(t('pl_same_rate')) + '"></td></tr>'; }).join('') + '</tbody></table></div>' +
      rateFromHtml('prFrom') + '<p class="hint">' + esc(t('pl_crew_rates_note')) + '</p><p class="err" id="prErr" role="alert"></p><button class="btn p" id="prSave">' + esc(t('save_rates')) + '</button>';
    $('#prAg', card).addEventListener('change', (e) => { ag = e.target.value; draw(); });
    $('#prSave', card).addEventListener('click', async () => {
      $('#prErr', card).textContent = ''; let n = 0;
      try{ for(const i of $$('[data-pw]', card)){ const idle = $('[data-pi="' + i.dataset.pw + '"]', card), ot = $('[data-po="' + i.dataset.pw + '"]', card);
          if(i.value.trim() === String(i.dataset.was) && idle.value.trim() === String(idle.dataset.was) && ot.value.trim() === String(ot.dataset.was)) continue;
          await rpc('save_plant_rate', { p_site: state.siteId, p: { equipment_id: i.dataset.pw, agency_id: ag || null, rate: i.value.trim(), idle_rate: idle.value.trim(), ot_rate: ot.value.trim(), from: $('#prFrom', card).value || null } }); n++; }
        toast(n ? t('saved') : t('nothing_changed')); draw(); }
      catch(e){ $('#prErr', card).textContent = errText(e); }
    });
  };
  draw();
}
// Home: what the plant team has to do today.
async function homePlant(){
  const el = $('#hPlant'); if(!el || !(plantNav() || (can('plant_check') && state.me.role !== 'manager'))) return;
  let b; try{ b = await rpc('plant_board', { p_site: state.siteId, p_date: todayStr() }); }catch(e){ return; }
  if(state.view !== 'home' || !$('#hPlant')) return;
  const logged = b.machines.filter((m) => m.logs.length).length;
  el.innerHTML = '<div class="card tap" id="hPlantGo"><h2>🏗️ ' + esc(t('plant_screen')) + '</h2><p style="margin:0"><b class="num">' + num(logged) + ' / ' + num(b.machines.length) + '</b> ' + esc(t('pl_logged_today')) +
    ((b.missing || []).length ? ' · <span class="badge b-bad">⚠️ ' + esc(t('pl_missing_n', { n: b.missing.length })) + '</span>' : '') +
    (b.can.check && +b.pending ? ' · <span class="badge b-warn">⏳ ' + esc(t('pl_to_check_n', { n: b.pending })) + '</span>' : '') + '</p></div>';
  $('#hPlantGo').addEventListener('click', () => go('plant'));
}
// Dashboard: the plant card, and the site total (construction + plant).
async function dashPlant(filt){
  const el = $('#dPlant'); if(!el) return;
  let s; try{ s = await rpc('plant_summary', { p_site: state.siteId, f: filt }); }catch(e){ return; }
  if(!$('#dPlant') || !s.has_machines) return;
  const k = s.totals || {}, st = s.site_total || {};
  el.hidden = false;
  el.innerHTML = '<h2>🏗️ ' + esc(t('plant_screen')) + helpBtn('h_pl_dash') + ' <small>' + num(k.work_h, 1) + ' ' + esc(t('h_short')) + '</small></h2>' + (s.plant_site_only ? '<p class="hint" style="margin-top:0">ℹ️ ' + esc(t('pl_site_only')) + '</p>' : '') + plantKpis(k) +
    ((s.missing || []).length ? '<p class="err" style="margin:4px 0">⚠️ ' + esc(t('pl_missing_n', { n: s.missing.length })) + ': ' + s.missing.map((m) => esc(m.code)).join(', ') + '</p>' : '') +
    ((s.by_cause || []).length ? '<h3 style="margin:10px 0 6px;font-size:15px">' + esc(t('pl_idle_by_cause')) + '</h3><p>' + s.by_cause.map((x) => esc(x.cause.startsWith('stop:') ? '⛔ ' + t('stop_' + x.cause.slice(5)) : (x.label || t('idle_no_reason'))) + ' <b class="num">' + num(x.idle_h, 1) + ' h</b>' + (x.idle_loss != null ? ' <span class="mute num">(' + num(x.idle_loss) + ' ' + esc(t('currency')) + ')</span>' : '')).join(' · ') + '</p>' : '') +
    '<h3 style="margin:10px 0 6px;font-size:15px">' + esc(t('site_total')) + helpBtn('h_site_total') + '</h3><div class="scroll"><table class="sumtbl"><tbody>' +
      '<tr><td>' + esc(t('workers')) + '</td><td class="n num">' + num(st.construction_workers) + ' <span class="mute">' + esc(t('pl_construction')) + '</span> + ' + num(st.plant_workers) + ' <span class="mute">' + esc(t('pl_plant')) + '</span> = <b>' + num(st.workers) + '</b></td></tr>' +
      (st.total_cost != null ? '<tr><td>' + esc(t('cost_total')) + '</td><td class="n num">' + num(st.labour_cost) + ' <span class="mute">' + esc(t('labour_cost')) + '</span> + ' + num(st.plant_cost) + ' <span class="mute">' + esc(t('plant_cost')) + '</span> = <b>' + num(st.total_cost) + '</b> ' + esc(t('currency')) + '</td></tr>' : '') +
    '</tbody></table></div><p class="hint">' + esc(t('pl_eff_note')) + '</p>';
}
