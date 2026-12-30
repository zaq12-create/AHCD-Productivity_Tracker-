/* AHCD Productivity Tracker, build 5.6: norms by crew and day.
   A norm is a crew and what it should finish in a day: 1 mason + 2 helpers, 10 hours, 20 blocks. The database turns it
   into quantity per man-hour (activity_norms.rate), the one figure that efficiency, plans and alerts are worked out from.
   A norm from before build 5.6 has only that figure: it is shown as one worker for one normal day, with the same value.
   Loaded before app.js; uses its helpers. */
'use strict';

const NC_OWN = '__own';
const nc = { open: null, d: null, seq: 0, find: '' };
// build 3.9: the norms screen is for whoever proposes or approves norms
function canNorms(){ return !!site() && (can('set_norms') || can('approve_norms') || isAdmin()); }
// build 4.6: units come from the site's list (Admin > Site settings > Units)
const DEFAULT_UNITS = ['m²', 'm³', 'm', 'kg', 't', 'no', 'set', 'bag'];
function siteUnits(){ const u = siteSettings().units; return Array.isArray(u) && u.length ? u : DEFAULT_UNITS; }
function unitOptions(cur, own){ const list = siteUnits().slice(); if(cur && !list.includes(cur)) list.push(cur);
  return (cur ? '' : '<option value="">' + esc(t('choose')) + '</option>') + list.map((u) => '<option' + (u === cur ? ' selected' : '') + '>' + esc(u) + '</option>').join('') +
    (own ? '<option value="' + NC_OWN + '">' + esc(t('nc_own')) + '</option>' : ''); }

const ncHours = () => +siteSettings().default_hours || 8;
const ncNum = (x) => num(x, x < 0.1 ? 4 : 2);
const ncHeads = (crew) => (crew || []).reduce((a, y) => a + (+y.workers || 0), 0);
// "1 mason + 2 helpers" in English; the other languages keep the trade's name as it is
function ncCrew(crew){
  return crew.filter((y) => +y.workers > 0).map((y) => { const n = L(y.labels, y.key); return num(y.workers) + ' ' + (lang === 'en' && /^[A-Za-z ]+$/.test(n) ? n.toLowerCase() + (+y.workers === 1 || /s$/.test(n) ? '' : 's') : n); }).join(' + ');
}
const ncWords = (crew, h, q, u) => t('nc_words', { c: ncCrew(crew), q: num(q, 2), u, h: num(h, 2) });
// English: 1.5 man-hours per block, per box (the company's own unit may be a plural word)
const ncOne = (u) => lang !== 'en' || !/^[a-z]{4,}$/i.test(u) ? u : /(ch|sh|x|ss)es$/i.test(u) ? u.slice(0, -2) : /[^s]s$/i.test(u) ? u.slice(0, -1) : u;
const ncPer = (mhPerUnit, u) => t(ncNum(mhPerUnit) === '1' ? 'nc_per1' : 'nc_per', { n: ncNum(mhPerUnit), u: ncOne(u) });
const ncTrades = () => { const on = !!siteSettings().plant_team; return state.data.trades.filter((x) => !(on && x.plant)); };
// what a norm (or a proposal) says; one set as a rate only is one worker of the main trade for a normal day
function ncOf(a, n){
  if((n.crew || []).length) return { crew: n.crew, h: +n.hours, q: +n.quantity };
  const tr = state.data.trades.find((x) => x.key === a.main_trade_key);
  return { crew: [tr ? { trade_id: tr.id, key: tr.key, labels: tr.labels, workers: 1 } : { key: '', labels: { en: t('nc_worker') }, workers: 1 }], h: ncHours(), q: +n.rate * ncHours(), old: true };
}
function ncDraft(a, n){
  const d = { name: a ? L(a.labels, a.key) : '', unit: a ? a.unit : '', from: todayStr(), note: '' };
  const c = (tr, w) => ({ trade_id: tr ? tr.id : '', workers: w });
  if(n){ const x = ncOf(a, n); return Object.assign(d, { crew: x.crew.map((y) => ({ trade_id: y.trade_id || '', workers: +y.workers, key: y.key, labels: y.labels })), h: String(x.h), q: String(+x.q.toFixed(4)), old: !!x.old }); }
  const main = a && state.data.trades.find((x) => x.key === a.main_trade_key), help = state.data.trades.find((x) => x.key === 'helper');
  return Object.assign(d, { crew: main && help && main.id !== help.id ? [c(main, 1), c(help, 1)] : [c(main, 1)], h: String(ncHours()), q: '' });
}
const ncNamed = (d) => d.crew.map((y) => { if(y.own) return { workers: y.workers, labels: { en: (y.name || '').trim() } };
  const tr = state.data.trades.find((x) => x.id === y.trade_id); return { workers: y.workers, key: tr ? tr.key : y.key, labels: tr ? tr.labels : y.labels }; });
const ncCrewOk = (d) => d.crew.length > 0 && d.crew.every((y) => y.workers > 0 && (y.own ? (y.name || '').trim().length > 1 : y.trade_id));
const ncOk = (d) => ncCrewOk(d) && +d.h > 0 && +d.h <= 24 && +d.q > 0 && !!(d.unit || '').trim();
// what the database reads
function ncSend(d){
  return { hours: +d.h, quantity: +d.q, crew: d.crew.map((y) => y.own ? { workers: y.workers, labels: Object.assign({ en: y.name.trim() }, glossFill(y.name) || {}) } : { workers: y.workers, trade_id: y.trade_id }) };
}

/* The crew, the hours, the quantity and the unit, drawn in box and kept in d.
   o: {own: may type a new trade, unit: may choose the unit, unitId, sugg: what crews really did per man-hour, change()} */
function ncEditor(box, d, o){
  const draw = () => {
    const trades = ncTrades();
    box.innerHTML = '<h3>' + esc(t('nc_crew')) + '</h3>' + d.crew.map((y, i) => '<div class="nc-line" data-i="' + i + '"><div class="nc-st"><button type="button" data-n="less" aria-label="' + esc(t('nc_less')) + '">−</button><b class="num">' + num(y.workers) + '</b><button type="button" data-n="more" aria-label="' + esc(t('nc_more')) + '">+</button></div>' +
        (y.own ? '<input data-n="name" maxlength="40" aria-label="' + esc(t('trade')) + '" placeholder="' + esc(t('nc_type_trade')) + '" value="' + esc(y.name || '') + '">'
          : '<select data-n="trade" aria-label="' + esc(t('trade')) + '">' + (y.trade_id ? '' : '<option value="">' + esc(t('choose')) + '</option>') + (y.trade_id && !trades.some((x) => x.id === y.trade_id) ? '<option value="' + esc(y.trade_id) + '" selected>' + esc(L(y.labels, y.key)) + '</option>' : '') +
            trades.map((x) => '<option value="' + x.id + '"' + (x.id === y.trade_id ? ' selected' : '') + '>' + esc(L(x.labels, x.key)) + '</option>').join('') + (o.own ? '<option value="' + NC_OWN + '">' + esc(t('nc_own')) + '</option>' : '') + '</select>') +
        '<button type="button" class="nc-x" data-n="del" aria-label="' + esc(t('nc_del')) + '">×</button></div>').join('') +
      '<button type="button" class="btn s" data-n="add">+ ' + esc(t('nc_add_trade')) + '</button>' +
      '<div class="nc-day"><div><label class="f">' + esc(t('nc_hours')) + '</label><input type="number" inputmode="decimal" min="0.5" max="24" step="0.5" data-n="h" aria-label="' + esc(t('nc_hours')) + '" value="' + esc(d.h) + '"></div>' +
        '<div><label class="f">' + esc(t('nc_finish')) + '</label><input type="number" inputmode="decimal" min="0" step="any" data-n="q" aria-label="' + esc(t('nc_finish')) + '" value="' + esc(d.q) + '"></div>' +
        '<div><label class="f">' + esc(t('unit')) + '</label>' + (!o.unit ? '<input class="ro" readonly aria-label="' + esc(t('unit')) + '" value="' + esc(d.unit) + '">'
          : d.unitOwn ? '<input data-n="unit" maxlength="12" aria-label="' + esc(t('unit')) + '" placeholder="' + esc(t('nc_type_unit')) + '" value="' + esc(d.unit) + '">'
          : '<select data-n="unit"' + (o.unitId ? ' id="' + o.unitId + '"' : '') + ' aria-label="' + esc(t('unit')) + '">' + unitOptions(d.unit, true) + '</select>') + '</div></div>';
  };
  const set = (e) => {
    const k = e.target.dataset.n, line = e.target.closest('[data-i]'), y = line && d.crew[+line.dataset.i], v = e.target.value; if(!k) return;
    if(k === 'h' || k === 'q') d[k] = v;
    else if(k === 'name') y.name = v;
    else if(k === 'trade'){ if(v === NC_OWN){ Object.assign(y, { own: true, name: '', trade_id: '' }); draw(); $('[data-i="' + line.dataset.i + '"] input', box).focus(); } else y.trade_id = v; }
    else if(k === 'unit'){ if(v === NC_OWN && e.target.tagName === 'SELECT'){ d.unit = ''; d.unitOwn = true; draw(); $('[data-n=unit]', box).focus(); } else d.unit = v; }
    o.change();
  };
  box.addEventListener('input', set);
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-n]'); if(!b) return;
    const k = b.dataset.n, line = b.closest('[data-i]'), i = line ? +line.dataset.i : -1;
    if(k === 'less') d.crew[i].workers = Math.max(1, d.crew[i].workers - 1);
    if(k === 'more') d.crew[i].workers = Math.min(500, d.crew[i].workers + 1);
    if(k === 'del') d.crew.splice(i, 1);
    if(k === 'add'){ const help = ncTrades().find((x) => x.key === 'helper'); d.crew.push({ workers: 1, trade_id: help && !d.crew.some((y) => y.trade_id === help.id) ? help.id : '' }); }
    draw(); o.change();
    const f = $(k === 'add' ? '[data-i="' + (d.crew.length - 1) + '"] select' : k === 'del' ? '[data-n=add]' : '[data-i="' + i + '"] [data-n=' + k + ']', box); if(f) f.focus();
  });
  draw();
}
// the answer in plain words
function ncResult(d, sugg){
  if(!ncOk(d)) return '<p class="mute">' + esc(t('nc_fill')) + '</p>';
  const mh = ncHeads(d.crew) * +d.h;
  return '<p>' + esc(ncWords(ncNamed(d), +d.h, +d.q, d.unit)) + '</p><p class="big num">' + esc(ncPer(mh / +d.q, d.unit)) + '</p>' +
    '<p class="mute">' + esc(t('nc_sum', { w: num(ncHeads(d.crew)), h: num(+d.h, 2), m: num(mh, 2) })) + '</p>' +
    (sugg ? '<p class="hint">' + esc(t('nc_actual', { q: num(+sugg.median * mh, 1), u: d.unit, n: sugg.lines })) + '</p>' : '');
}

/* ================================================================ the screen */
async function renderNorms(){
  const my = ++nc.seq;
  if(!canNorms()){ go('more'); return; }
  $('#view').innerHTML = '<button class="btn s noprint" id="nBack" style="margin-bottom:10px">← ' + esc(t('back')) + '</button>' +
    '<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:10px"><div><h1 style="font-size:20px">' + esc(t('norms')) + helpBtn('h_norms') + '</h1><p class="mute" style="margin:2px 0 0">' + esc(t('nc_intro')) + '</p></div><button class="btn p" id="nAdd">+ ' + esc(t('nc_add_activity')) + '</button></div>' +
    '<div id="nBody"><p class="empty">' + esc(t('loading')) + '</p></div>';
  $('#nBack').addEventListener('click', () => { nc.open = null; nc.find = ''; go('more'); });
  $('#nAdd').addEventListener('click', () => addActivityForm());
  let sugg = [], np = { items: [], approver: false };
  try{ await loadSite(); [sugg, np] = await Promise.all([rpc('suggested_norms', { p_site: state.siteId, p_days: 28 }), rpc('norm_proposals', { p_site: state.siteId })]); }catch(e){ toast(errText(e)); }
  if(state.view !== 'norms' || my !== nc.seq) return;
  const sMap = Object.fromEntries((sugg || []).map((s) => [s.activity_id, s]));
  const open = Object.fromEntries((np.items || []).filter((x) => x.status === 'open').map((x) => [x.activity_id, x]));
  const appr = !!np.approver, all = state.data.activities, off = appr ? np.off || [] : [], used = new Set(np.unit_used || []);
  const inForce = (a) => (a.norms || []).find((n) => n.from <= todayStr());   // newest first
  // under review first, then waiting for a norm, then the rest
  const rank = (a) => open[a.id] ? 0 : a.rate ? 2 : 1;
  const acts = all.slice().sort((x, y) => rank(x) - rank(y)), done = all.filter((a) => a.rate).length, wait = Object.keys(open).length;
  const head = (a) => { const n = inForce(a), x = n && ncOf(a, n), o = open[a.id];
    return '<button type="button" class="nc-h" aria-expanded="false"><b class="nm">' + picSpan('activity', a.key) + esc(L(a.labels, a.key)) + '</b><span class="c1">' + (x ? esc(ncWords(x.crew, x.h, x.q, a.unit)) : '<span class="mute">' + esc(t('no_norm_set')) + '</span>') + '</span>' +
      '<span class="c2">' + (o ? '<span class="badge b-warn">' + esc(t(o.kind === 'new' ? 'norm_proposed' : 'norm_under_review')) + '</span>' : x ? '<b class="num">' + esc(ncPer(1 / +n.rate, a.unit)) + '</b>' : '<span class="badge b-none">' + esc(t('nc_needs')) + '</span>') + '</span><span class="ar" aria-hidden="true">▾</span></button>'; };
  $('#nBody').innerHTML = '<div class="card nc-top"><div class="row" style="justify-content:space-between;align-items:center"><b>' + esc(t('nc_ready', { n: done, m: all.length })) + '</b>' + (appr && wait ? '<span class="badge b-warn">' + esc(t('norms_waiting_you', { n: wait })) + '</span>' : '') + '</div>' +
      '<span class="nc-trk"><i style="width:' + (all.length ? 100 * done / all.length : 0) + '%"></i></span></div>' +
    '<input type="search" id="nFind" aria-label="' + esc(t('find_activity')) + '" placeholder="' + esc(t('find_activity')) + '" value="' + esc(nc.find) + '" style="margin-bottom:10px">' +
    '<div class="nc-list">' + acts.map((a) => '<section class="card nc" data-a="' + a.id + '" data-name="' + esc(L(a.labels, a.key).toLowerCase()) + '"' + (open[a.id] ? ' data-p="' + open[a.id].id + '"' : '') + '>' + head(a) + '</section>').join('') + '</div>' +
    (off.length ? '<details class="sg" style="margin-top:12px"><summary><span class="sg-title">' + esc(t('nc_off_h', { n: off.length })) + '</span></summary><div class="card">' +
      off.map((a) => '<div class="row" style="justify-content:space-between;align-items:center;padding:4px 0"><span>' + esc(L(a.labels, a.key)) + '</span><button type="button" class="btn s" data-back="' + a.id + '">' + esc(t('nc_back_on')) + '</button></div>').join('') + '</div></details>' : '');
  const find = () => { nc.find = $('#nFind').value; const q = nc.find.trim().toLowerCase(); $$('#nBody [data-a]').forEach((c) => { c.hidden = !!q && !c.dataset.name.includes(q); }); };
  $('#nFind').addEventListener('input', find); find();

  const shut = () => { const c = $('#nBody .nc.on'); if(c){ c.classList.remove('on'); $('.nc-h', c).setAttribute('aria-expanded', 'false'); $('.nc-b', c).remove(); } nc.open = null; };
  const show = (id) => {
    shut(); const card = $('#nBody [data-a="' + id + '"]'), a = all.find((x) => x.id === id); if(!card || !a) return;
    const o = open[id], cur = inForce(a), d = ncDraft(a, o || cur), mayUnit = appr && !used.has(id); nc.open = id;
    card.classList.add('on'); $('.nc-h', card).setAttribute('aria-expanded', 'true');
    const who = (x) => '<b>' + esc(x.by) + '</b>' + (x.role ? ' <span class="mute">(' + esc(roleName(x.role)) + ')</span>' : '');
    const says = (x) => { if(x.rate == null) return ''; const y = ncOf(a, x); return esc(ncWords(y.crew, y.h, y.q, a.unit)); };
    const first = o && (o.thread || []).length ? null : o;   // the opening figure is only known while nobody has answered
    const b = document.createElement('div'); b.className = 'nc-b';
    b.innerHTML = (o ? '<div class="nc-talk"><p>' + who(o) + ': ' + (first ? says(first) + '. ' : '') + esc(o.reason) + ' <span class="mute num">' + esc(fmtTime(o.at)) + '</span></p>' +
        (o.thread || []).map((x) => '<p>' + who(x) + ': ' + says(x) + (x.note ? '. ' + esc(x.note) : '') + ' <span class="mute num">' + esc(fmtTime(x.at)) + '</span></p>').join('') + (cur ? '<p class="mute">' + esc(t('norm_old_stays')) + '</p>' : '') + '</div>' : '') +
      '<div>' + (appr ? '<div style="margin-bottom:12px"><label class="f">' + esc(t('activity')) + '</label><input data-k="name" maxlength="60" aria-label="' + esc(t('activity')) + '" value="' + esc(d.name) + '"></div>' : '') + '<div data-ed></div></div>' +
      '<div><div class="nc-res" aria-live="polite"></div>' + (d.old ? '<p class="hint">' + esc(t('nc_old')) + '</p>' : '') + (appr && used.has(id) ? '<p class="hint">' + esc(t('nc_unit_fixed')) + '</p>' : '') +
        (appr ? '<div style="margin-top:12px"><label class="f">' + esc(t('applies_from')) + '</label><input type="date" data-k="from" value="' + todayStr() + '"></div>' : '') +
        (o || !appr ? '<div style="margin-top:12px"><label class="f">' + esc(t('reason')) + '</label><input data-k="note" maxlength="300" placeholder="' + esc(t('norm_reason_eg')) + '"></div>' : '') +
        '<div class="nc-act">' + (o ? (appr ? '<button type="button" class="btn p" data-act="approve">✓ ' + esc(t('norm_approve')) + '</button>' : '') + '<button type="button" class="btn' + (appr ? '' : ' p') + '" data-act="counter">' + esc(t('norm_counter')) + '</button>' + (appr || o.by_id === np.me ? '<button type="button" class="btn" data-act="withdraw">' + esc(t('norm_withdraw')) + '</button>' : '')
          : '<button type="button" class="btn p" data-act="propose">' + esc(t(appr ? 'nc_save' : a.rate ? 'norm_send_review' : 'norm_send_proposal')) + '</button>') +
          (appr && !o ? '<button type="button" class="btn" data-act="off">' + esc(t('nc_off')) + '</button>' : '') + '</div></div>' +
      ((a.norms || []).length ? '<details class="more"><summary>' + esc(t('history')) + ' (' + a.norms.length + ')</summary><div class="scroll"><table><tbody>' +
        a.norms.map((n) => { const y = ncOf(a, n); return '<tr><td class="num">' + esc(fmtDate(n.from)) + '</td><td>' + esc(ncWords(y.crew, y.h, y.q, a.unit)) + '</td><td>' + esc(n.by || '') + '</td><td>' + esc(n.note || '') + '</td></tr>'; }).join('') + '</tbody></table></div></details>' : '');
    card.appendChild(b);
    const change = () => { $('.nc-res', b).innerHTML = ncResult(d, sMap[id]); $$('[data-act=propose],[data-act=approve],[data-act=counter]', b).forEach((x) => { x.disabled = !ncOk(d); }); };
    ncEditor($('[data-ed]', b), d, { own: appr, unit: mayUnit, change }); change();
    b.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-act]'); if(!btn) return;
      const act = btn.dataset.act, val = (k) => { const i = $('[data-k=' + k + ']', b); return i ? i.value.trim() : ''; };
      if(act === 'off' && !(await confirmBox(t('nc_off_q', { a: d.name }), t('nc_off')))) return;
      btn.disabled = true;
      try{
        if(act === 'off') await rpc('save_norm_activity', { p_site: state.siteId, p_activity: id, p: { active: false } });
        else if(act === 'withdraw') await rpc('respond_norm', { p_id: o.id, p: { action: act, note: val('note') } });
        else{
          const name = val('name'), p = Object.assign(ncSend(d), { from: val('from') || null }, mayUnit ? { unit: d.unit.trim() } : {});
          if(appr && act !== 'counter' && !name) throw new Error('NAME_NEEDED');
          if(act === 'propose') await rpc('propose_norm', { p_site: state.siteId, p: Object.assign(p, { activity_id: id, reason: val('note') }) });
          else await rpc('respond_norm', { p_id: o.id, p: Object.assign(p, { action: act, note: val('note') }) });
          if(appr && act !== 'counter' && name !== L(a.labels, a.key))   // the new name in this language; an English name also fills the others it knows
            await rpc('save_norm_activity', { p_site: state.siteId, p_activity: id, p: { labels: lang === 'en' ? Object.assign({ en: name }, glossFill(name) || {}) : Object.assign({}, a.labels, { [lang]: name }) } });
        }
        nc.open = null; toast(t('saved')); renderNorms();
      }catch(x){ toast(errText(x)); btn.disabled = false; }
    });
  };
  $('#nBody').addEventListener('click', async (e) => {
    const h = e.target.closest('.nc-h'), back = e.target.closest('[data-back]');
    if(h){ const c = h.closest('[data-a]'); if(c.classList.contains('on')) shut(); else show(c.dataset.a); }
    if(back){ back.disabled = true; try{ await rpc('save_norm_activity', { p_site: state.siteId, p_activity: back.dataset.back, p: { active: true } }); renderNorms(); }catch(x){ toast(errText(x)); back.disabled = false; } }
  });
}

/* In a report: the norm's crew beside the crew that did the work, when the mix is not the same. A crew that is only bigger or
   smaller is not a different mix. Every worker's hour counts the same, so the efficiency is not corrected. */
function normMixRow(w, labour){
  if(!seesNorms() || !(w.norm_crew || []).length) return '';
  let did = w.trades || [];
  if(!did.length){ if((labour || []).length !== 1) return ''; did = [Object.assign({}, labour[0], { workers: w.workers })]; }   // a crew of one trade is not split
  const a = ncHeads(w.norm_crew), b = ncHeads(did), of = (c, id) => +(c.find((x) => x.trade_id === id) || { workers: 0 }).workers;
  if(!a || !b || [...w.norm_crew, ...did].every((x) => of(w.norm_crew, x.trade_id) * b === of(did, x.trade_id) * a)) return '';
  return '<details class="nc-mix"><summary>' + esc(t('nc_mix_h', { a: L(w.labels, w.key) })) + '</summary><p>' + esc(t('nc_mix_norm')) + ': <b>' + esc(ncCrew(w.norm_crew)) + '</b></p><p>' + esc(t('nc_mix_did')) + ': <b>' + esc(ncCrew(did)) + '</b></p><p class="mute">' + esc(t('nc_mix_note')) + '</p></details>';
}

// A new activity for this site, with its first norm, in one step (engineers and managers, not only admins).
// build 5.0: from the planning screen (done = what to do with the new activity) the norm is left for later.
function addActivityForm(done){
  const d = ncDraft(null, null), appr = can('approve_norms') || isAdmin();
  openModal('<div class="mhead"><h2>+ ' + esc(t(done ? 'plan_add_activity' : 'nc_add_activity')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    '<label class="f" for="aaEn">' + esc(t('activity_name')) + ' (English) *</label><input id="aaEn" maxlength="60" placeholder="' + esc(t('activity_name_eg')) + '">' +
    '<details class="more" style="margin-top:6px"><summary>' + esc(t('nc_other_langs')) + '</summary>' +
    LANGS.filter(([k]) => k !== 'en').map(([k, n]) => '<label class="f" for="aa_' + k + '" style="margin-top:6px">' + esc(n) + '</label><input id="aa_' + k + '" dir="' + (k === 'hi' ? 'ltr' : 'rtl') + '">').join('') + '</details>' +
    (done ? '<div class="row" style="margin-top:8px"><div class="grow"><label class="f" for="aaUnit">' + esc(t('unit')) + ' *' + helpBtn('h_units') + '</label><select id="aaUnit">' + unitOptions('') + '</select></div>' +
      '<div class="grow"><label class="f" for="aaTrade">' + esc(t('main_trade')) + '</label><select id="aaTrade"><option value="">–</option>' + state.data.trades.map((tr) => '<option value="' + esc(tr.key) + '">' + pic('trade', tr.key) + ' ' + esc(L(tr.labels, tr.key)) + '</option>').join('') + '</select></div></div>' +
      '<p class="hint">' + esc(t('plan_add_help')) + '</p>'
    : '<div class="nc-b"><div data-ed></div><div><div class="nc-res" aria-live="polite"></div>' + (appr ? '<label class="f" for="aaFrom" style="margin-top:12px">' + esc(t('applies_from')) + '</label><input id="aaFrom" type="date" value="' + todayStr() + '">' : '') +
      '<p class="hint">' + esc(t(appr ? 'nc_add_later' : 'nc_add_waits')) + '</p></div></div>') +
    '<p class="err" id="aaErr" role="alert"></p><button class="btn p block" id="aaSave">' + esc(t('save')) + '</button>',
    (box, close) => {
      glossBind($('#aaEn', box), { hi: $('#aa_hi', box), ur: $('#aa_ur', box), ar: $('#aa_ar', box) });
      if(!done){ const change = () => { $('.nc-res', box).innerHTML = ncResult(d); }; ncEditor($('[data-ed]', box), d, { own: appr, unit: true, unitId: 'aaUnit', change }); change(); }
      $('#aaSave', box).addEventListener('click', async () => {
        const unit = done ? $('#aaUnit', box).value : d.unit.trim(), err = (k) => { $('#aaErr', box).textContent = t(k); };
        if(!unit) return err('pick_unit');
        if(!done && d.q !== '' && !ncOk(d)) return err('nc_fill');
        const labels = { en: $('#aaEn', box).value.trim() }; LANGS.forEach(([k]) => { const i = $('#aa_' + k, box); if(i && i.value.trim()) labels[k] = i.value.trim(); });
        const main = done ? $('#aaTrade', box).value : ((state.data.trades.find((x) => d.crew[0] && x.id === d.crew[0].trade_id) || {}).key || '');
        try{
          if(labels.en.length < 2) throw new Error('NAME_NEEDED');
          const id = await rpc('add_activity', { p_site: state.siteId, p: Object.assign({ labels, unit, main_trade_key: main }, !done && ncOk(d) ? Object.assign(ncSend(d), { from: appr ? $('#aaFrom', box).value : '' }) : {}) });
          close(); toast(t('saved')); if(done) done(id); else renderNorms();
        }catch(x){ $('#aaErr', box).textContent = errText(x); }
      });
    });
}
