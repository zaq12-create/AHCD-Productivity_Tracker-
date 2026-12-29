/* AHCD Productivity Tracker, build 5.3: screens keep themselves up to date.
   While a screen is open, the figures it asked for are asked for again every minute (and at once after something is
   saved, when the app comes back to the front and when the signal returns). Only when an answer has changed is the
   screen drawn again, in one step: no grey loading boxes, and the page stays where it was. It waits while a window is
   open over the screen, while someone is typing or choosing, and while a plan or a selection is not saved yet.
   A new screen joins in by adding its view to LIVE_VIEWS and its read functions to LIVE_READS.
   Loaded before app.js; app.js calls liveRead() for every request and liveStart() after sign-in. */
'use strict';

const LIVE_VIEWS = new Set(['home', 'dash', 'exec', 'reg', 'inbox', 'rollups', 'stops', 'plant', 'plan', 'qs', 'team']);
const LIVE_READS = new Set(['dashboard', 'cost_summary', 'target_progress', 'missing_reports', 'list_reports', 'list_rollups', 'my_approvals', 'my_week', 'my_team',
  'site_board', 'hours_split', 'rework_summary', 'announcements', 'stops', 'plan_board', 'plant_board', 'plant_to_check', 'plant_summary', 'list_plant_reports', 'qs_quantities', 'qs_manhours', 'qs_delays', 'qs_statement_list']);
const LIVE_QUIET = new Set(['my_notifications', 'read_notifications', 'site_data', 'app_bootstrap', 'public_branding', 'set_my_language', 'announcement_photo', 'same_place_reports', 'my_last_report', 'norm_proposals', 'suggested_norms', 'targets', 'rework_choices', 'rollup_candidates',
  'daily_summary', 'period_summary', 'labour_report', 'portfolio', 'export_data', 'labour_rates', 'sub_rates', 'plant_rates', 'report_comments']);   // these change nothing on a screen
const LIVE_EVERY = 60000, LIVE_SITE_EVERY = 300000;
const live = { root: null, reads: new Map(), ready: null, last: Date.now(), siteLast: Date.now(), due: false, siteDue: false, busy: false, touched: 0, day: '', timer: null };
const liveKey = (fn, args) => fn + JSON.stringify(args || {});

// every request goes through here: a screen's reads are remembered, and answered from the copy just fetched while it is drawn again
async function liveRead(fn, args, ask){
  if(!LIVE_READS.has(fn)){
    const r = await ask();
    if(!LIVE_QUIET.has(fn) && !/^get_/.test(fn)){ live.ready = null; live.due = true; }   // something was saved
    return r;
  }
  const root = $('#view').firstElementChild, key = liveKey(fn, args);
  if(root !== live.root){ live.root = root; live.reads = new Map(); live.day = todayStr(); }
  const reads = live.reads, rec = { fn, args, was: null }; reads.set(key, rec);
  let data;
  if(live.ready && live.ready.has(key)) data = live.ready.get(key); else data = await ask();
  rec.was = JSON.stringify(data);
  return data;
}

function liveBlocked(){
  if(!state.me || !state.data || !state.online || document.visibilityState !== 'visible' || $('#modals').children.length) return true;
  const a = document.activeElement, idle = Date.now() - live.touched, inView = a && $('#view').contains(a);
  if(idle < 1500 || (inView && a.tagName === 'SELECT' && idle < 10000)) return true;
  if(inView && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !/^(checkbox|radio|button)$/.test(a.type)))) return true;
  const sel = window.getSelection && getSelection(); if(sel && !sel.isCollapsed) return true;
  if(document.querySelector('#view .tip, .ftip, #rBody .sel input:checked')) return true;
  return state.view === 'plan' && Object.keys(planState.draft).length > 0;
}

async function liveCheck(){
  if(live.busy) return;
  const now = Date.now(), wantSite = live.siteDue || now - live.siteLast >= LIVE_SITE_EVERY, want = live.due || now - live.last >= LIVE_EVERY;
  if(!(wantSite || want) || liveBlocked()) return;
  live.busy = true; live.due = false; live.last = now;
  const view = state.view, siteId = state.siteId, reads = live.reads;
  try{
    let changed = false;
    if(wantSite){   // lists, norms, places and settings someone else changed
      live.siteDue = false; live.siteLast = now;
      const before = JSON.stringify(state.data), fresh = await rpc('site_data', { p_site: siteId });
      if(state.siteId !== siteId) return;
      if(fresh && JSON.stringify(fresh) !== before){
        if(liveBlocked() || state.view !== view){ live.siteDue = true; return; }   // someone started typing: next time
        state.data = fresh; const c = store.get(CKEY, {}); c.site = c.site || {}; c.site[siteId] = fresh; store.set(CKEY, c);
        renderNav(); applyBranding(); changed = true;
      }
    }
    if(view === 'new'){ if(changed) liveDraw(() => renderEntry()); return; }
    if(!LIVE_VIEWS.has(view)) return;
    if($('#view').firstElementChild === live.root && live.day && live.day !== todayStr()){ liveDraw(render); return; }   // a new day
    const ready = new Map(); let differs = false;
    await Promise.all([...reads].map(async ([key, x]) => {
      if(x.was == null) return;
      const { data, error } = await sb.rpc(x.fn, x.args || {}); if(error) throw error;
      ready.set(key, data); if(JSON.stringify(data) !== x.was) differs = true;
    }));
    if(!differs && !changed) return;
    if(live.reads !== reads || state.view !== view || state.siteId !== siteId) return;   // the screen was changed meanwhile and is fresh
    if(liveBlocked()){ live.due = true; return; }
    ready.forEach((data, key) => { reads.get(key).was = JSON.stringify(data); });   // seen now, also what the new drawing does not ask for again
    live.ready = ready;
    liveDraw(liveRedraw);
  }catch(e){ /* no signal: the screen stays as it is and the next minute tries again */ }
  finally{ live.busy = false; }
}
async function liveRedraw(){
  if(state.view === 'exec' && typeof renderBoard === 'function') return renderBoard(true);
  if(state.view !== 'reg') return render();
  const f = regFilters(), upTo = f.offset;   // the pages opened with "Load more" stay open
  await renderRegister();
  while(f.offset < upTo && state.view === 'reg'){ f.offset += 50; await renderRegister(true); }
}
// draw again in place: same scroll, same open sections, same focus
function liveDraw(draw){
  const v = $('#view'), y = window.scrollY, a = document.activeElement, focus = a && v.contains(a) && a.id, slim = $('#dFilters.slim');
  const open = $$('details', v).map((d) => d.open), side = $$('.scroll,.sheet', v).map((d) => d.scrollLeft);
  v.style.minHeight = v.offsetHeight + 'px';
  draw();
  setTimeout(() => {   // everything answered from the copy is drawn by now, before the screen is painted
    const ds = $$('details', v); if(ds.length === open.length) ds.forEach((d, i) => { d.open = open[i]; });
    const ss = $$('.scroll,.sheet', v); if(ss.length === side.length) ss.forEach((d, i) => { d.scrollLeft = side[i]; });
    if(slim && $('#dFilters')) $('#dFilters').classList.add('slim');
    v.style.minHeight = ''; window.scrollTo(0, y);
    const f = focus && document.getElementById(focus); if(f) f.focus({ preventScroll: true });
    setTimeout(() => { live.ready = null; }, 200);
  }, 0);
}

function liveStart(){
  live.last = live.siteLast = Date.now();
  clearInterval(live.timer); live.timer = setInterval(liveCheck, 2000);
}
['pointerdown', 'keydown', 'wheel', 'touchmove'].forEach((k) => document.addEventListener(k, () => { live.touched = Date.now(); }, { passive: true, capture: true }));
document.addEventListener('visibilitychange', () => { if(document.visibilityState !== 'visible') return; live.due = true; if(Date.now() - live.siteLast > LIVE_EVERY) live.siteDue = true; });
window.addEventListener('online', () => { live.due = live.siteDue = true; });
