/* AHCD Productivity Tracker, build 3.
   One page, no framework, no build step (like the Site Observation Tracker).
   Every read and write goes through a database function (see sql/001_setup.sql),
   so the rules live in one place and each screen needs one request. */
'use strict';
const APP_BUILD = '5.5';
const CFG = window.WF_CONFIG || {};
const sb = window.supabase.createClient(CFG.url, CFG.anonKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'wf-auth' }
});

/* ------------------------------------------------------------------ helpers */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16); }));
const num = (n, d = 0) => (n == null || isNaN(n)) ? '–' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 });
const pctN = (e) => Math.round(+(e * 100).toFixed(4));   // the same rounding as the database
const pct = (e) => (e == null) ? '–' : pctN(e) + '%';
// Today in the site's time zone, as YYYY-MM-DD.
function todayStr(offsetDays = 0){
  const d = new Date(Date.now() + offsetDays * 864e5);
  try{
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: CFG.timeZone || 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    if(/^\d{4}-\d{2}-\d{2}$/.test(p)) return p;
  }catch(e){}
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dayDiff = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 864e5);
function fmtDate(s){ if(!s) return ''; const d = new Date(String(s).slice(0, 10) + 'T12:00:00Z');
  return pad(d.getUTCDate()) + ' ' + ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()] + ' ' + d.getUTCFullYear(); }
function fmtTime(s){ if(!s) return ''; const d = new Date(s);
  try{ return new Intl.DateTimeFormat('en-GB', { timeZone: CFG.timeZone || 'Asia/Dubai', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d); }catch(e){ return d.toLocaleString(); } }
// build 4.5: an activity with no agreed norm says so, instead of a dash
const noNormHtml = () => '<span class="mute nonorm">' + esc(t('no_norm_set')) + '</span>';
// build 4.8: no efficiency because reports are still incomplete is not the same as no norm
const effNote = (e, has, inc) => e == null && has ? '<small>' + esc(t(inc ? 'eff_waits' : 'no_norm_set')) + '</small>' : '';
const noNorm = (a) => a.target == null && a.no_norm !== false;
const openQty = (a) => +a.open_qty > 0 ? '<br><small class="mute">' + esc(t('open_qty', { n: num(a.open_qty, 1) })) + '</small>' : '';
const expCell = (a) => a.target == null ? (noNorm(a) ? noNormHtml() : '–') : num(a.target, 1);
// build 5.5: each company sets its own limits for very good, good and low (%); nothing else in the app holds an efficiency limit
const EFF_START = [90, 80, 70];
function effLimits(){ const l = siteSettings().eff_limits || store.get(BKEY, {}).eff_limits; return Array.isArray(l) && l.length === 3 ? l.map(Number) : EFF_START; }
function effClass(e){ if(e == null) return 'b-none'; const p = pctN(e), l = effLimits(); return p >= l[0] ? 'b-great' : p >= l[1] ? 'b-good' : p >= l[2] ? 'b-warn' : 'b-bad'; }
const effLow = (e) => e != null && pctN(e) < effLimits()[1];   // under "good": needs attention
const EFF_WORD = { 'b-great': 'eff_great', 'b-good': 'eff_good', 'b-warn': 'eff_low', 'b-bad': 'eff_vlow', 'b-none': 'no_norm_set' };
const effWord = (e) => t(EFF_WORD[effClass(e)]);
// the main figure: the percent and, beside the colour, its word
const effBig = (e, id) => '<b class="num"' + (id ? ' id="' + id + '"' : '') + '>' + pct(e) + '</b>' + (e == null ? '' : '<i class="ew badge ' + effClass(e) + '">' + esc(effWord(e)) + '</i>');
function effKeyParts(){ const l = effLimits(), to = (a, b) => a === b ? a + '%' : a + '–' + b + '%';
  return [['b-great', l[0] + '%+', 'eff_great'], ['b-good', to(l[1], l[0] - 1), 'eff_good'], ['b-warn', to(l[2], l[1] - 1), 'eff_low'], ['b-bad', '0–' + (l[2] - 1) + '%', 'eff_vlow']]; }
const effKeyText = () => effKeyParts().map((x) => x[1] + ' ' + t(x[2])).join(', ');
// the small line that says what the colours mean
const effKey = (more) => '<p class="ekey"><span class="ekeys">' + effKeyParts().map((x) => '<span><i class="c-' + x[0] + '"></i><span class="num">' + x[1] + '</span> ' + esc(t(x[2])) + '</span>').join('') + '<span><i class="c-b-none"></i>' + esc(t('eff_nonorm')) + '</span>' + (more || '') + '</span>' +
  (state.me && state.me.is_main_admin ? '<button type="button" class="lk noprint" data-limits>' + esc(t('eff_change')) + '</button>' : '') + '</p>';
function effBadge(e, pending, nonorm){
  if(e == null) return '<span class="badge b-none' + (nonorm ? ' nonorm' : '') + '">' + esc(nonorm ? t('no_norm_set') : pending ? t('norm_pending') : '–') + '</span>';
  const word = effWord(e);
  return '<span class="badge ' + effClass(e) + '" title="' + esc(word) + '"><span class="num">' + pct(e) + '</span> · ' + esc(word) + '</span>';
}
let toastTimer;
function toast(msg, ms = 2600){ const el = $('#toast'); el.textContent = msg; el.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), ms); }
const store = {
  get(k, d = null){ try{ const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); }catch(e){ return d; } },
  set(k, v){ try{ localStorage.setItem(k, JSON.stringify(v)); return true; }catch(e){ return false; } },
  del(k){ try{ localStorage.removeItem(k); }catch(e){} }
};

/* -------------------------------------------------------------- languages */
const LANGS = [['en', 'English'], ['hi', 'हिन्दी'], ['ur', 'اردو'], ['ar', 'العربية']];
let lang = store.get('wf-lang', 'en');
// build 4.7: the QS screen is a site setting, off unless an admin turns it on
const qsOn = () => !!(state.data && state.data.settings && state.data.settings.qs_screen);
const QS_PERMS = ['qs_view', 'qs_edit', 'qs_approve'];
const shownPerms = (list) => (list || []).filter((k) => qsOn() || !QS_PERMS.includes(k.key));
function t(key, vars){
  if(window.WF_LANG.en[key + '_noqs'] && !qsOn()) key += '_noqs';   // wording that leaves the QS screen out
  let s = (window.WF_LANG[lang] && window.WF_LANG[lang][key]) || window.WF_LANG.en[key] || key;
  if(vars) for(const k in vars) s = s.split('{' + k + '}').join(vars[k]);
  return s;
}
// A label from the database: {"en":..,"hi":..}
const L = (labels, key) => (labels && (labels[lang] || labels.en)) || key || '';
function applyLang(){
  document.documentElement.lang = lang;
  document.documentElement.dir = (lang === 'ur' || lang === 'ar') ? 'rtl' : 'ltr';
  $$('[data-t]').forEach((el) => { el.textContent = t(el.dataset.t); });
}
async function setLang(l, save = true){
  lang = l; store.set('wf-lang', l); applyLang();
  if(save && state.me) sb.rpc('set_my_language', { p_lang: l }).then(() => {}, () => {});
  if(state.me) render();
}

/* ------------------------------------------------------------------ state */
const state = {
  me: null, sites: [], siteId: store.get('wf-site'), data: null, view: 'dash',
  online: navigator.onLine, serverDate: null
};
const site = () => state.sites.find((s) => s.id === state.siteId) || null;
const can = (perm) => !!(site() && site().perms && site().perms[perm]);
const isAdmin = () => !!(site() && site().is_admin);
const roleName = (r) => t('role_' + r);

// Turn database error codes into plain words.
function errText(e){
  const m = (e && (e.message || e.error_description || e.error)) || String(e || '');
  const code = (m.match(/[A-Z][A-Z_]{3,}/) || [])[0];
  if(code && window.WF_LANG.en['e_' + code]) return t('e_' + code);
  if(/fetch|network|Failed to fetch|timeout/i.test(m)) return t('e_OFFLINE');
  if(/Invalid login/i.test(m)) return t('e_BAD_LOGIN');
  return (e && e.hint) || m;
}
async function rpc(fn, args){
  return liveRead(fn, args, async () => {   // build 5.3: open screens keep themselves up to date (live.js)
    const { data, error } = await sb.rpc(fn, args || {});
    if(error) throw error;
    return data;
  });
}

/* ------------------------------------------------------- offline queue */
const QKEY = 'wf-queue-v1';
const queue = () => store.get(QKEY, []);
function setQueue(q){ if(!store.set(QKEY, q)) toast(t('storage_full')); updateSync(); }
function updateSync(){
  const pill = $('#syncPill'); const n = queue().length;
  if(!state.online){ pill.hidden = false; pill.className = 'sync off'; pill.textContent = t('offline') + (n ? ' · ' + n + ' ' + t('waiting') : ''); }
  else if(n){ pill.hidden = false; pill.className = 'sync'; pill.textContent = n + ' ' + t('waiting'); }
  else pill.hidden = true;
}
let flushing = false;
async function flushQueue(){
  if(flushing || !state.online || !state.me) return;
  const q = queue(); if(!q.length) return;
  flushing = true;
  try{
    for(const item of q){
      try{
        const res = await rpc('save_report', { p: item.payload });
        await uploadPhotos(res.id, item.payload.site_id, item.photos || []);
        setQueue(queue().filter((x) => x.payload.client_id !== item.payload.client_id));
        toast(t('sent_now'));
      }catch(e){
        if(/OFFLINE|fetch|network/i.test(errText(e) + (e.message || ''))) break;
        // the database refused it: keep it, mark the reason, so the person can fix it
        const all = queue(); const it = all.find((x) => x.payload.client_id === item.payload.client_id);
        if(it){ it.error = errText(e); setQueue(all); }
      }
    }
  }finally{ flushing = false; updateSync(); }
}
window.addEventListener('hashchange', () => { if(/[#&]qr=/.test(location.hash)) qrSignInFromLink(); });
window.addEventListener('online', () => { state.online = true; updateSync(); flushQueue(); });
window.addEventListener('offline', () => { state.online = false; updateSync(); });

// Photos (data URL strings) and files ({name, type, size, data}) go to storage, then onto the report.
async function uploadPhotos(reportId, siteId, photos){
  for(const p of photos){
    const isFile = typeof p !== 'string' && !p.photo;
    const dataUrl = typeof p === 'string' ? p : p.data;
    const blob = await (await fetch(dataUrl)).blob();
    const ext = isFile ? fileExt(p.name, p.type) : 'jpg';
    const mime = isFile ? (p.type || blob.type || 'application/octet-stream') : 'image/jpeg';
    const path = siteId + '/' + reportId + '/' + uuid() + '.' + ext;
    const { error } = await sb.storage.from('report-photos').upload(path, blob, { contentType: mime, upsert: false });
    if(error) throw error;
    await rpc('add_attachment', { p_report: reportId, p_path: path, p_name: isFile ? p.name : 'photo.jpg', p_mime: mime, p_size: blob.size, p_tag: (typeof p === 'object' && p.tag) || '' });
  }
}
// Shrink a camera photo to at most 1280 px and JPEG, so it uploads on a weak signal.
function shrinkPhoto(file){
  return new Promise((res, rej) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('photo')); };
    img.src = url;
  });
}

/* -------------------------------------------------------------- sign in */
function loginToEmail(v){
  v = v.trim().toLowerCase();
  return v.includes('@') ? v : v + '@' + (CFG.idDomain || 'wf.local');
}
function showAuth(){
  $('#boot').hidden = true; $('#app').hidden = true; $('#nav').hidden = true; $('#auth').hidden = false;
  applyBranding(); refreshBranding();
  $('#authLang').innerHTML = LANGS.map(([k, n]) => '<button type="button" class="chip" data-l="' + k + '" aria-pressed="' + (k === lang) + '">' + n + '</button>').join('');
  applyLang();
}
$('#authLang').addEventListener('click', (e) => { const b = e.target.closest('[data-l]'); if(!b) return; setLang(b.dataset.l, false); showAuth(); });
$('#authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#authErr'); err.textContent = '';
  const login = $('#authLogin').value, pw = $('#authPw').value;
  if(!login.trim() || !pw){ err.textContent = t('e_FILL_LOGIN'); return; }
  const btn = $('#authBtn'); btn.disabled = true; btn.textContent = t('please_wait');
  try{
    const { error } = await sb.auth.signInWithPassword({ email: loginToEmail(login), password: pw });
    if(error) throw error;
    $('#authPw').value = '';
    await start(true);
  }catch(ex){ err.textContent = errText(ex); }
  btn.disabled = false; btn.textContent = t('sign_in');
});

async function signOut(){
  const n = queue().length;
  if(n && !confirm(t('signout_waiting', { n }))) return;
  try{ await sb.auth.signOut(); }catch(e){}
  ['wf-cache-v1', 'wf-site'].forEach(store.del);
  // build 4.1: reports in progress are kept per person and stay through sign-out; only old drafts kept per site go
  Object.keys(localStorage).filter((k) => k.startsWith('wf-draft-v1')).forEach(store.del);
  location.reload();
}

/* ------------------------------------------------------------- start-up */
const CKEY = 'wf-cache-v1';
async function start(fresh){
  let boot = null;
  // Open at once from the copy saved on this phone, then refresh in the background.
  const cached = store.get(CKEY, {});
  if(!fresh && cached.boot && cached.site && cached.site[cached.boot.sites[0] ? (store.get('wf-site') || cached.boot.sites[0].id) : ''] && !startedFromCache){
    startedFromCache = true;
    showApp(cached.boot);
    state.data = cached.site[state.siteId] || null;
    state.view = 'home';
    render(); updateSync();
    try{
      const b = await rpc('app_bootstrap'); const c = store.get(CKEY, {}); c.boot = b; c.uid = b.me.id; store.set(CKEY, c);
      showApp(b); if(b.company) refreshBranding(b.company);
      const before = JSON.stringify(state.data);
      await loadSite().catch(() => {});
      if(JSON.stringify(state.data) !== before && ['home', 'dash', 'exec', 'reg', 'more'].includes(state.view) && !$('#modals').children.length) render();
      else { renderNav(); applyBranding(); }
      flushQueue(); startBell();
    }catch(e){
      if(/NO_PROFILE|INACTIVE|JWT|not signed/i.test(e.message || '')){ await sb.auth.signOut().catch(() => {}); showAuth(); $('#authErr').textContent = errText(e); }
    }
    return;
  }
  try{
    boot = await rpc('app_bootstrap');
    const c = store.get(CKEY, {}); c.boot = boot; c.uid = boot.me.id; store.set(CKEY, c);
  }catch(e){
    const c = store.get(CKEY, {});
    const offline = !navigator.onLine || errText(e) === t('e_OFFLINE');
    if(offline && c.boot && !fresh) boot = c.boot;   // no signal: open from the copy saved on this phone
    else{
      if(/NO_PROFILE|INACTIVE/.test(e.message || '')) await sb.auth.signOut().catch(() => {});
      showAuth(); $('#authErr').textContent = errText(e); return;
    }
  }
  showApp(boot, fresh);
  if(boot.company) refreshBranding(boot.company);
  await loadSite();
  state.view = 'home';
  render(); updateSync(); flushQueue(); startBell();
}
let startedFromCache = false;
function showApp(boot, fresh){
  state.me = boot.me; state.sites = boot.sites || []; state.serverDate = boot.server_date;
  if(boot.me.language && boot.me.language !== lang && fresh){ lang = boot.me.language; store.set('wf-lang', lang); }
  if(!state.sites.find((s) => s.id === state.siteId)) state.siteId = state.sites[0] ? state.sites[0].id : null;
  store.set('wf-site', state.siteId);
  $('#boot').hidden = true; $('#auth').hidden = true; $('#app').hidden = false; $('#nav').hidden = false;
  applyLang();
  if(store.get('wf-sun')) document.documentElement.classList.add('sun');
  $('#sunBtn').setAttribute('aria-pressed', document.documentElement.classList.contains('sun'));
}
async function loadSite(){
  if(!state.siteId){ state.data = null; return; }
  const c = store.get(CKEY, {}); c.site = c.site || {};
  try{ state.data = await rpc('site_data', { p_site: state.siteId }); c.site[state.siteId] = state.data; store.set(CKEY, c); }
  catch(e){ state.data = c.site[state.siteId] || null; if(!state.data) throw e; }
}
$('#siteBtn').addEventListener('click', (ev) => {
  ev.stopPropagation();
  if(state.sites.length < 2){ if(state.me) go('home'); return; }
  openModal('<div class="mhead"><h2>' + esc(t('choose_site')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    state.sites.map((s) => '<button class="btn block" style="margin-bottom:8px" data-site="' + s.id + '">' + esc(s.name) + (s.id === state.siteId ? ' ✓' : '') + '</button>').join(''),
    (box, close) => box.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-site]'); if(!b) return;
      state.siteId = b.dataset.site; store.set('wf-site', state.siteId); close();
      await loadSite().catch((x) => toast(errText(x))); render();
    }), { anchor: $('#siteBtn') });
});
$('#sunBtn').addEventListener('click', () => {
  const on = document.documentElement.classList.toggle('sun'); store.set('wf-sun', on); $('#sunBtn').setAttribute('aria-pressed', on);
});
$('#langBtn').addEventListener('click', () => {
  openModal('<div class="mhead"><h2>' + esc(t('language')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    LANGS.map(([k, n]) => '<button class="btn block" style="margin-bottom:8px" data-l="' + k + '">' + n + (k === lang ? ' ✓' : '') + '</button>').join('') +
    '<p class="hint">' + esc(t('machine_translated')) + '</p>',
    (box, close) => box.addEventListener('click', (e) => { const b = e.target.closest('[data-l]'); if(!b) return; close(); setLang(b.dataset.l); }), { anchor: $('#langBtn') });
});

/* ------------------------------------------------- branding (build 2) */
// Company logo for the sign-in screen (readable before sign-in), site logo after.
const BKEY = 'wf-brand';
// build 5.5: only the logo uploaded in Admin is ever shown; until there is one, the company's name in plain text
function companyLogo(){ return store.get(BKEY, {}).logo || ''; }
const companyName = () => store.get(BKEY, {}).name || t('app_short');
function paintLogo(img, src, name){ if(!img) return; let tx = img.nextElementSibling;
  if(!tx || !tx.classList.contains('logo-t')){ tx = document.createElement('span'); tx.className = 'logo-t'; img.after(tx); }
  img.hidden = !src; if(src && img.getAttribute('src') !== src) img.src = src; tx.hidden = !!src; tx.textContent = name; }
const logoHtml = (src) => src ? '<img src="' + esc(src) + '" alt="">' : '<b class="logo-t">' + esc(companyName()) + '</b>';
function siteSettings(){ return (state.data && state.data.settings) || {}; }
function applyBranding(){
  const b = store.get(BKEY, {});
  paintLogo($('#authLogo'), companyLogo(), companyName());
  $('#authCompany').textContent = companyLogo() ? b.name || '' : '';
  paintLogo($('#hLogo'), siteSettings().logo || companyLogo(), companyName());
}
if($('#bootLogo') && companyLogo()){ $('#bootLogo').src = companyLogo(); $('#bootLogo').hidden = false; }
async function refreshBranding(fromBoot){
  try{
    const b = fromBoot || await rpc('public_branding');
    if(b){ store.set(BKEY, { name: b.name, logo: b.logo || '', eff_limits: b.eff_limits }); applyBranding(); }
  }catch(e){ /* keep the copy on this phone */ }
}
// Header for printouts: logo, company and project details.
// The same heading on every print and download: project, client, main contractor and consultant,
// each on its own line. (Build 3.2: one line each, project name only; the code stays in file names.)
function headLines(){
  const st = siteSettings();
  return [[t('project'), st.project_name || (site() && site().name) || ''], [t('client'), st.client], [t('main_contractor'), st.main_contractor], [t('consultant'), st.consultant]]
    .filter((l) => l[1]);
}
function printHead(title, extra, label){
  const st = siteSettings(), b = store.get(BKEY, {});
  return '<div class="printhead"><table><tr><td class="ph-logo">' + logoHtml(st.logo || companyLogo()) + '</td>' +
    '<td><div class="pt">' + esc(title) + '</div>' + headLines().map((l) => '<div class="pl"><b>' + esc(l[0]) + '</b>' + esc(l[1]) + '</div>').join('') +
    (extra ? '<div class="pl"><b>' + esc(label || t('covers')) + '</b>' + extra + '</div>' : '') + '</td>' +
    (st.logo && b.logo && b.logo !== st.logo ? '<td style="width:150px;text-align:end"><img src="' + esc(companyLogo()) + '" alt="" style="max-height:40px"></td>' : '') +
    '</tr></table></div>';
}
// Shrink an uploaded logo so it stays light (max 600 x 200, PNG keeps a clear background).
function shrinkLogo(file){
  return new Promise((res, rej) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 600 / img.width, 200 / img.height);
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      let d = c.toDataURL('image/png');
      if(d.length > 380000){ const c2 = document.createElement('canvas'); c2.width = c.width; c2.height = c.height; const x = c2.getContext('2d');
        x.fillStyle = '#fff'; x.fillRect(0, 0, c2.width, c2.height); x.drawImage(c, 0, 0); d = c2.toDataURL('image/jpeg', 0.85); }
      res(d);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('BAD_LOGO')); };
    img.src = url;
  });
}

/* ---------------------------------------------- notifications (build 2) */
let bellTimer = null, bellData = { unread: 0, items: [] };
async function refreshBell(){
  if(!state.me || !state.online) return;
  try{ bellData = await rpc('my_notifications', { p_limit: 5 }); }catch(e){ return; }
  // The number shows only what is new since the bell was last opened (alerts the person has already seen do not count again).
  const seen = store.get('wf-alerts-seen', []), newAlerts = (bellData.alerts || []).filter((a) => !seen.includes(alertKey(a)));
  const n = (bellData.unread || 0) + newAlerts.length;
  const dot = $('#bellDot'); dot.hidden = !n; dot.textContent = n > 99 ? '99+' : n;
  dot.classList.toggle('alert', newAlerts.length > 0);
  $('#bellBtn').setAttribute('aria-label', t('notifications') + (n ? ' (' + n + ')' : ''));
  if((bellData.alerts || []).some((a) => a.kind === 'reminder')) showReminderNote();
}
const alertKey = (a) => a.kind + ':' + a.site_id + ':' + a.n + ':' + todayStr();
function clearBell(){
  store.set('wf-alerts-seen', (bellData.alerts || []).map(alertKey));
  const dot = $('#bellDot'); dot.hidden = true; dot.textContent = '';
  $('#bellBtn').setAttribute('aria-label', t('notifications'));
  if(bellData.unread) rpc('read_notifications', { p_ids: null }).then(() => { bellData.unread = 0; }, () => {});
}
function startBell(){
  liveStart();
  refreshBell();
  clearInterval(bellTimer); bellTimer = setInterval(() => { if(document.visibilityState === 'visible' || reminderDue()) refreshBell(); }, 60000);
}
document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible') refreshBell(); });
function noteText(n){
  if(n.kind === 'over_plan') return '⚠️ ' + t('al_over_plan', { a: n.data.activity + (n.location ? ', ' + n.location : ''), n: num(n.data.hours), m: num(n.data.planned) });
  const who = n.actor_name || '', code = n.report_code || '', loc = n.location || '';
  return t('n_' + n.kind, { who, code, loc });
}
$('#bellBtn').addEventListener('click', async () => {
  await refreshBell();
  const items = (bellData.items || []).slice(0, 5), alerts = bellData.alerts || [];
  clearBell();
  const AL = { waiting: ['⏳', 'b-warn'], missing: ['📋', 'b-bad'], low_eff: ['📉', 'b-bad'], reminder: ['⏰', 'b-warn'] };
  openModal('<div class="mhead"><h2>' + esc(t('notifications')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    (alerts.length ? '<div class="alerts">' + alerts.map((a, i) => '<button type="button" class="alert-card ' + AL[a.kind][1] + '" data-al="' + i + '"><span class="pic" aria-hidden="true">' + AL[a.kind][0] + '</span><span>' +
        esc(t('al_' + a.kind, { n: a.n, g: effLimits()[1], names: (a.names || []).slice(0, 4).join(', ') + ((a.names || []).length > 4 ? '…' : '') })) +
        (state.sites.length > 1 ? '<small>' + esc(a.site_name) + '</small>' : '') + '</span></button>').join('') + '</div>' : '') +
    (items.length ? '<ul class="notes">' + items.map((n) => '<li><button type="button" data-n="' + n.id + '" data-r="' + (n.report_id || '') + '" data-ru="' + (n.rollup_id || '') + '" data-k="' + esc(n.kind) + '" data-s="' + n.site_id + '"' + (n.read_at ? '' : ' class="unread"') + '>' +
        esc(noteText(n)) + (n.comment ? ': “' + esc(n.comment) + '”' : '') + '<small>' + esc(fmtTime(n.created_at)) + (state.sites.length > 1 ? ' · ' + esc(n.site_name) : '') + '</small></button></li>').join('') + '</ul><p class="hint">' + esc(t('bell_latest5')) + '</p>'
      : (alerts.length ? '' : '<p class="empty">' + esc(t('no_notifications')) + '</p>')),
    (box, close) => {
      box.addEventListener('click', async (e) => {
        if(e.target.closest('#nAll')){ await rpc('read_notifications', { p_ids: null }).catch(() => {}); close(); refreshBell(); return; }
        const ab = e.target.closest('[data-al]');
        if(ab){
          const a = alerts[+ab.dataset.al]; close();
          if(a.site_id !== state.siteId && state.sites.find((x) => x.id === a.site_id)){ state.siteId = a.site_id; store.set('wf-site', state.siteId); await loadSite().catch(() => {}); }
          const today = todayStr();
          if(a.kind === 'waiting') goRegister({ from: addDays(today, -60), to: today, quick: 'todo' });
          else if(a.kind === 'low_eff') goRegister({ from: a.from, to: a.to, extra: { low_eff: true }, extraLabel: t('low_eff_reports', { g: effLimits()[1] }) });
          else if(a.kind === 'reminder') go(can('submit') ? 'new' : 'home');
          else if(can('loc_dashboard') || can('exec_dashboard')) openSummary('day', today); else go('new');
          return;
        }
        const b = e.target.closest('[data-n]'); if(!b) return;
        rpc('read_notifications', { p_ids: [b.dataset.n] }).then(refreshBell, () => {});
        close();
        if(b.dataset.s !== state.siteId && state.sites.find((x) => x.id === b.dataset.s)){
          state.siteId = b.dataset.s; store.set('wf-site', state.siteId); await loadSite().catch(() => {}); state.view = 'reg'; render();
        }
        if(b.dataset.ru) openRollup(b.dataset.ru); else if(b.dataset.r) openReport(b.dataset.r);
        else if(b.dataset.k === 'over_plan' && (can('exec_dashboard') || can('loc_dashboard'))) go(can('exec_dashboard') ? 'exec' : 'dash');
      });
    }, { anchor: $('#bellBtn') });
});

/* ------------------------------------------------ attachments (build 2) */
const FILE_TYPES = '.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.ppt,.pptx,application/pdf,image/*';
const MAX_FILES = 10, MAX_FILE_MB = 15;
function fileExt(name, mime){
  const m = /\.([a-z0-9]{2,4})$/i.exec(name || ''); let x = m ? m[1].toLowerCase() : '';
  if(!x && mime === 'application/pdf') x = 'pdf';
  if(x === 'jpeg') x = 'jpg';
  return /^(jpg|png|webp|heic|pdf|doc|docx|xls|xlsx|csv|txt|ppt|pptx)$/.test(x) ? x : '';
}
function fileIcon(mime, name){
  if(/^image\//.test(mime || '')) return '🖼';
  if(/pdf/.test(mime || '') || /\.pdf$/i.test(name || '')) return '📄';
  if(/sheet|excel|csv/.test(mime || '') || /\.(xlsx?|csv)$/i.test(name || '')) return '📊';
  return '📎';
}
function fileSize(b){ if(!b) return ''; return b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }
function readAsDataUrl(file){
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('file')); r.readAsDataURL(file); });
}

/* --------------------------------------------------------------- modals */
function openModal(html, onOpen, opts = {}){
  const wrap = document.createElement('div'); wrap.className = 'modal'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true');
  wrap.innerHTML = '<div class="box">' + html + '</div>';
  $('#modals').appendChild(wrap);
  const prev = document.activeElement;
  const close = () => { wrap.remove(); document.body.classList.remove('printing-modal'); if(prev && prev.focus) prev.focus(); if(opts.onClose) opts.onClose(); };
  wrap.addEventListener('click', (e) => { if(e.target === wrap && !opts.sticky) close(); if(e.target.closest('[data-close]')) close(); });
  wrap.addEventListener('keydown', (e) => { if(e.key === 'Escape' && !opts.sticky) close(); });
  const box = wrap.firstChild;
  if(opts.anchor){   // a small pop-over just under the button that opened it
    wrap.classList.add('pop');
    const place = () => { const r = opts.anchor.getBoundingClientRect(), w = Math.min(380, innerWidth - 16);
      box.style.width = w + 'px';
      // Under the button; above it when there is no room below (a Download button at the end of a page).
      const h = box.offsetHeight, below = innerHeight - r.bottom - 8;
      box.style.top = Math.round(h > below && r.top > below ? Math.max(8, r.top - h - 8) : r.bottom + 8) + 'px';
      box.style.left = Math.round(Math.max(8, Math.min(innerWidth - w - 8, (document.documentElement.dir === 'rtl' ? r.left : r.right - w)))) + 'px'; };
    place(); addEventListener('resize', place); const oc = opts.onClose; opts.onClose = () => { removeEventListener('resize', place); if(oc) oc(); };
  }
  if(onOpen) onOpen(box, close);
  const f = box.querySelector('input,select,textarea,button:not([data-close])'); if(f && !opts.noFocus) f.focus();
  return { box, close };
}
function confirmBox(text, okLabel){
  return new Promise((res) => {
    openModal('<p style="font-size:17px;margin:4px 0 16px">' + esc(text) + '</p><div class="row"><button class="btn grow" data-close>' + esc(t('cancel')) + '</button><button class="btn p grow" id="cOk">' + esc(okLabel || t('ok')) + '</button></div>',
      (box, close) => { $('#cOk', box).addEventListener('click', () => { res(true); close(); }); }, { onClose: () => res(false) });
  });
}

/* ------------------------------------------------------------ navigation */
const ICONS = {
  home: '<svg viewBox="0 0 24 24"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h5v-6h4v6h5V10"/></svg>',
  dash: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  exec: '<svg viewBox="0 0 24 24"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></svg>',
  plant: '<svg viewBox="0 0 24 24"><path d="M4 21V5h3v16M4 5l12-2v4M7 9h12M17 9v5"/><path d="M15 14h4v3h-4zM2 21h10"/></svg>',
  new: '<span class="plus"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></span>',
  reg: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 9h18M3 14h18M9 4v16"/></svg>',
  inbox: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 9h18M3 14h18M9 4v16"/></svg>',
  qs: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M8 7h8M8 11h2M12 11h2M16 11h0M8 15h2M12 15h2M8 18h8"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>'
};
function navItems(){
  const items = [['home', t('nav_home')]];
  if(can('submit')) items.push(['new', t('nav_new')]);
  items.push([inboxMode() ? 'inbox' : 'reg', t('nav_register')]);
  if(can('loc_dashboard') || can('exec_dashboard')) items.push(['dash', t('nav_dashboard')]);
  if(canQs() && !can('submit')) items.push(['qs', t('nav_qs')]);
  if(plantNav()) items.push(['plant', t('nav_plant')]);
  items.push(['more', t('nav_more')]);
  return items;
}
function renderNav(){
  const items = navItems();
  const cur = (k) => state.view === k || (k === 'more' && ['norms', 'admin', 'more', 'team', 'help', 'stops', 'rates'].includes(state.view)) || (k === 'reg' && state.view === 'rollups') || (k === 'inbox' && ['inbox', 'reg', 'rollups'].includes(state.view)) || (k === 'dash' && state.view === 'exec');
  const html = items.map(([k, label]) => '<button type="button" data-v="' + k + '" title="' + esc(label) + '"' + (cur(k) ? ' aria-current="page"' : '') + '>' + ICONS[k] + '<span class="lbl">' + esc(label) + '</span></button>').join('');
  $('#navInner').innerHTML = html; $('#navTop').innerHTML = html;
}
['#navInner', '#navTop'].forEach((id) => $(id).addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if(!b) return; go(b.dataset.v === 'dash' && can('exec_dashboard') ? 'exec' : b.dataset.v); }));
// The logo and the app name take you Home.
$('#brandHome').addEventListener('click', (e) => { if(e.target.closest('#siteBtn') || !state.me) return; go('home'); });
$('#brandHome').addEventListener('keydown', (e) => { if((e.key === 'Enter' || e.key === ' ') && !e.target.closest('#siteBtn') && state.me){ e.preventDefault(); go('home'); } });
function go(v){ state.view = v; render(); window.scrollTo(0, 0); $('#nav').classList.remove('hid'); }
// Phone: the bottom menu slides away while you scroll down and comes back when you scroll up.
(function(){
  let lastY = window.scrollY, ticking = false;
  const nav = document.getElementById('nav');
  function upd(){
    ticking = false;
    const y = window.scrollY, dy = y - lastY;
    if(Math.abs(dy) < 6) return;
    nav.classList.toggle('hid', dy > 0 && y > 30 && !document.querySelector('.modal'));
    lastY = y;
  }
  window.addEventListener('scroll', () => { if(!ticking){ ticking = true; requestAnimationFrame(upd); } }, { passive: true });
  document.addEventListener('focusin', (e) => { if(e.target.closest && e.target.closest('#nav')) nav.classList.remove('hid'); });
})();
// build 3.6: on a phone the dashboard filter stays frozen at the very top on a solid band, and once you
// scroll it shrinks to one slim line ("Today · All locations ▾"); tap it to open the full filter again.
let slimScroll = null;
function slimFilters(f, locs){
  const box = $('#dFilters'), btn = $('#fSlim'); if(!box || !btn) return;
  const range = { today: t('today'), yesterday: t('yesterday'), week: t('this_week'), month: t('this_month'), ptd: t('ptd') }[f.range] || (f.from && f.to ? fmtDate(f.from) + ' – ' + fmtDate(f.to) : t('custom'));
  const loc = f.locations.length ? ((locs.find((l) => l.id === f.locations[0]) || {}).name || '') : t('all_locations');
  const more = [f.trade_id, f.activity_id, f.agency_id, f.shift, f.approved_only].filter(Boolean).length;
  btn.innerHTML = '<span>⚙️ ' + esc(range) + ' · ' + esc(loc) + (more ? ' · +' + more : '') + '</span><b aria-hidden="true">▾</b>';
  let open = false, openAt = 0;
  btn.addEventListener('click', () => { open = true; openAt = Date.now(); box.classList.remove('slim'); });
  if(slimScroll) window.removeEventListener('scroll', slimScroll);
  let lastY = window.scrollY;
  slimScroll = () => {
    if(!document.body.contains(box)){ window.removeEventListener('scroll', slimScroll); slimScroll = null; return; }
    const y = window.scrollY, phone = window.matchMedia('(max-width:760px)').matches;
    if(!phone || y < 40){ box.classList.remove('slim'); open = false; lastY = y; return; }
    if(open && Date.now() - openAt < 600){ lastY = y; return; }   // the filter growing moves the page a little
    if(open && Math.abs(y - lastY) < 60) return;
    open = false; lastY = y;
    if(!box.contains(document.activeElement) || document.activeElement === btn) box.classList.add('slim');
  };
  window.addEventListener('scroll', slimScroll, { passive: true });
}
// One listener for every [data-go] button in the page. (Build 2 added a new listener each time
// More was opened, so one tap could open a screen, or a form, two or three times over; closing
// the top copy with × then left the others showing.)
document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('#view [data-go]'); if(b) go(b.dataset.go); });

function render(){
  if(!state.me) return;
  const s = site();
  const pc = s && state.data && state.data.settings && state.data.settings.project_code;
  $('#siteBtn').textContent = s ? (pc || s.code) + (state.sites.length > 1 ? ' ▾' : '') : t('no_site');
  $('#siteBtn').title = s ? s.name : '';
  applyBranding();
  renderNav(); updateSync();
  const view = $('#view');
  if(!s || !state.data){ view.innerHTML = '<div class="card empty">' + esc(t('no_site_long')) + '</div>' + moreHtml(); bindMore(view); return; }
  if(state.view === 'dash' && !can('loc_dashboard') && can('exec_dashboard')) state.view = 'exec';
  ({ home: renderHome, dash: () => renderDashboard(), exec: () => renderBoard(), new: () => renderEntry(), reg: renderRegister, inbox: renderInbox,
     more: renderMore, norms: renderNorms, admin: renderAdmin, rollups: renderRollups, team: renderTeam, help: renderHelp, qs: renderQs, stops: renderStops, rates: renderRates, plant: renderPlant, plan: renderPlan }[state.view] || renderHome)();
}

// Excel library, loaded only when someone exports (keeps the first screen fast).
let xlsxPromise = null;
function loadXlsx(){
  if(window.XLSX) return Promise.resolve(window.XLSX);
  if(!xlsxPromise) xlsxPromise = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
    s.onload = () => res(window.XLSX); s.onerror = () => { xlsxPromise = null; rej(new Error('OFFLINE')); }; document.head.appendChild(s);
  });
  return xlsxPromise;
}
function downloadBlob(blob, name){
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
// PDF tool (jsPDF), kept in the app and loaded only when someone downloads a PDF.
let pdfPromise = null;
function loadPdf(){
  const add = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('OFFLINE')); document.head.appendChild(s); });
  if(!pdfPromise) pdfPromise = add('vendor/jspdf.umd.min.js').then(() => add('vendor/jspdf.plugin.autotable.min.js')).then(() => window.jspdf).catch((e) => { pdfPromise = null; throw e; });
  return pdfPromise;
}
// One Download button everywhere: Excel, PDF or CSV.
// Share (build 3.3): one menu for Excel, PDF, CSV and, where offered, WhatsApp text and printing.
function downloadMenu(anchor, pick, extra){
  extra = extra || {};
  openModal('<div class="mhead"><h2>📤 ' + esc(t('share')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    '<div class="dl-list">' + (extra.noFiles ? '' : '<button class="btn block" data-k="xlsx">📊 ' + esc(t('dl_excel')) + '</button><button class="btn block" data-k="pdf">📄 ' + esc(t('dl_pdf')) + '</button><button class="btn block" data-k="csv">🧾 ' + esc(t('dl_csv')) + '</button>') +
      (extra.whatsapp ? '<button class="btn block" data-k="wa">💬 ' + esc(t('copy_whatsapp')) + '</button>' : '') +
      (extra.print ? '<button class="btn block" data-k="print">🖨 ' + esc(t('print_pdf')) + '</button>' : '') + '</div>',
    (box, close) => box.addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if(!b) return; close();
      if(b.dataset.k === 'wa') return extra.whatsapp(); if(b.dataset.k === 'print') return extra.print(); pick(b.dataset.k); }), { anchor });
}
const isEffCol = (c) => [t('k_eff'), t('eff_short')].includes(c) || /^efficiency/i.test(c);
const PDF_BAND = { 'b-great': [[47, 107, 64], 255], 'b-good': [[220, 239, 224], [36, 87, 58]], 'b-warn': [[248, 230, 200], [116, 74, 13]], 'b-bad': [[248, 222, 222], [143, 47, 47]] };
// Save a set of tables as Excel (one sheet each), CSV (the first table) or PDF (all tables).
async function saveTables(name, title, sections, kind){
  sections = sections.filter((x) => x.rows && x.rows.length);
  const st = siteSettings(), b = store.get(BKEY, {}), lines = headLines();
  if(kind === 'csv') return downloadBlob(new Blob([toCsv(sections.length ? sections[0].rows : [])], { type: 'text/csv' }), name + '.csv');
  if(kind === 'pdf'){
    const J = await loadPdf();
    const doc = new J.jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    let y = 36; const W = doc.internal.pageSize.getWidth();
    try{ if(!(st.logo || companyLogo())) throw 0; const img = await loadImg(st.logo || companyLogo()); const h = 40, w = Math.min(170, img.width * h / img.height); doc.addImage(img, 'PNG', 40, y, w, h); }catch(e){ doc.setFontSize(12); doc.setFont(undefined, 'bold'); doc.text(doc.splitTextToSize(companyName(), 175), 40, y + 12); }
    doc.setFontSize(15); doc.setFont(undefined, 'bold'); doc.text(title, 230, y + 12);
    doc.setFontSize(9.5); let ly = y + 28;
    lines.forEach((l) => { doc.setFont(undefined, 'bold'); doc.text(l[0], 230, ly); doc.setFont(undefined, 'normal'); doc.text(String(l[1]), 330, ly); ly += 13; });
    y = Math.max(y + 46, ly) + 2; doc.setDrawColor(155, 35, 53); doc.setLineWidth(2); doc.line(40, y, W - 40, y); y += 10;
    if(!sections.length){ doc.text(t('no_data'), 40, y + 10); }
    sections.forEach((sec) => {
      const cols = Object.keys(sec.rows[0]);
      if(y > 520){ doc.addPage(); y = 40; }
      doc.setFontSize(12); doc.text(sec.title, 40, y + 14);
      window.autoTable(doc, { startY: y + 22, head: [cols], body: sec.rows.map((r) => cols.map((c) => r[c] == null ? '' : String(r[c]))),
        styles: { fontSize: 7, cellPadding: 3, lineWidth: 0.4, lineColor: [217, 209, 201] }, headStyles: { fillColor: [155, 35, 53] },
        didParseCell: (c) => { if(c.section !== 'body' || !isEffCol(cols[c.column.index])) return; const m = /^(\d+)%$/.exec(String(c.cell.raw)), k = m && PDF_BAND[effClass(m[1] / 100)]; if(k){ c.cell.styles.fillColor = k[0]; c.cell.styles.textColor = k[1]; c.cell.styles.fontStyle = 'bold'; } }, margin: { left: 40, right: 40 } });
      y = doc.lastAutoTable.finalY + 16;
    });
    if(sections.some((x) => Object.keys(x.rows[0]).some(isEffCol))){ if(y > 545){ doc.addPage(); y = 40; } doc.setFontSize(8); doc.setFont(undefined, 'normal'); doc.text(t('k_eff') + ': ' + effKeyText(), 40, y + 4); }
    const n = doc.getNumberOfPages();
    for(let i = 1; i <= n; i++){ doc.setPage(i); doc.setFontSize(8); doc.text(name + ' · ' + i + ' / ' + n, 40, doc.internal.pageSize.getHeight() - 20); }
    return doc.save(name + '.pdf');
  }
  const X = await loadXlsx();
  const wb = X.utils.book_new();
  (sections.length ? sections : [{ title: 'Sheet', rows: [] }]).forEach((sec) => {
    const top = [[b.name || ''], [title]].concat(lines.map((l) => [l[0], l[1]])).concat(sec.rows.length && Object.keys(sec.rows[0]).some(isEffCol) ? [[t('k_eff'), effKeyText()]] : []).concat([[]]);
    const ws = X.utils.aoa_to_sheet(top); X.utils.sheet_add_json(ws, sec.rows, { origin: 'A' + (top.length + 1) });
    X.utils.book_append_sheet(wb, ws, sec.title.slice(0, 31));
  });
  X.writeFile(wb, name + '.xlsx');
}
function loadImg(src){ return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }
function toCsv(rows){
  if(!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const cell = (v) => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  return '﻿' + [cols.map(cell).join(',')].concat(rows.map((r) => cols.map((c) => cell(r[c])).join(','))).join('\r\n');
}

/* ============================================================ DASHBOARD */
const dashState = { loc: null, exec: null };
function rangeDates(f){
  const today = todayStr();
  switch(f.range){
    case 'today': return [today, today];
    case 'yesterday': return [addDays(today, -1), addDays(today, -1)];
    case 'week': { const d = new Date(today + 'T12:00:00Z'); const back = (d.getUTCDay() + 6) % 7; return [addDays(today, -back), today]; }
    case 'month': return [today.slice(0, 8) + '01', today];
    case 'ptd': return [f.firstReport || addDays(today, -1095), today];
    default: return [f.from || today, f.to || today];
  }
}
function scopeLocations(mode){
  const locs = state.data.locations || [];
  return mode === 'exec' ? locs : locs.filter((l) => l.mine);
}
// My own locations. The whole site is renderBoard() in board.js (build 5.2).
async function renderDashboard(){
  const mode = 'loc';
  if(!can('loc_dashboard')){ go('reg'); return; }
  const key = state.siteId + ':' + mode;
  if(!dashState[mode] || dashState[mode].key !== key) dashState[mode] = { key, range: 'today', locations: [], approved_only: false };
  const f = dashState[mode];
  const locs = scopeLocations(mode);
  const d = state.data;
  const opt = (arr, sel, lab) => '<option value="">' + esc(t('all')) + '</option>' + arr.map((x) => '<option value="' + x.id + '"' + (x.id === sel ? ' selected' : '') + '>' + esc(lab(x)) + '</option>').join('');
  $('#view').innerHTML =
    '<div class="row" style="justify-content:space-between;align-items:center;margin:2px 0 10px"><h1 style="font-size:20px">' + esc(t('loc_dashboard')) + '</h1>' +
      (can('loc_dashboard') && can('exec_dashboard') ? '<div class="seg" id="fMode" role="group" style="min-width:240px"><button type="button" data-m="dash" aria-pressed="true">' + esc(t('my_locations')) + '</button><button type="button" data-m="exec" aria-pressed="false">' + esc(t('whole_site')) + '</button></div>' : '') + '</div>' +
    '<div class="filters" id="dFilters">' +
      '<button type="button" class="fslim" id="fSlim" aria-label="' + esc(t('show_filters')) + '"></button>' +
      '<div class="row">' +
        '<div class="grow"><label class="f" for="fRange">' + esc(t('period')) + '</label><select id="fRange">' + [['today', t('today')], ['yesterday', t('yesterday')], ['week', t('this_week')], ['month', t('this_month')], ['ptd', t('ptd')], ['custom', t('custom')]]
          .map(([k, n]) => '<option value="' + k + '"' + (f.range === k ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></div>' +
        (locs.length > 1 ? '<div class="grow"><label class="f" for="fLocs">' + esc(t('location')) + '</label><select id="fLocs"><option value="">' + esc(t('all_locations')) + '</option>' +
          locs.map((l) => '<option value="' + l.id + '"' + (f.locations[0] === l.id ? ' selected' : '') + '>' + esc(l.name) + '</option>').join('') + '</select></div>' : '') +
      '</div>' +
      '<div class="row" id="fCustom" style="margin-top:8px"' + (f.range === 'custom' ? '' : ' hidden') + '>' +
        '<div class="grow"><label class="f" for="fFrom">' + esc(t('from')) + '</label><input type="date" id="fFrom" value="' + esc(f.from || todayStr()) + '"></div>' +
        '<div class="grow"><label class="f" for="fTo">' + esc(t('to')) + '</label><input type="date" id="fTo" value="' + esc(f.to || todayStr()) + '"></div></div>' +
      '<details class="more"' + (f.trade_id || f.activity_id || f.agency_id || f.shift || f.approved_only ? ' open' : '') + '><summary>' + esc(t('more_filters')) + '</summary><div class="row" style="margin:4px 0 6px">' +
        '<div class="grow"><label class="f" for="fTrade">' + esc(t('trade')) + '</label><select id="fTrade">' + opt(d.trades, f.trade_id, (x) => L(x.labels, x.key)) + '</select></div>' +
        '<div class="grow"><label class="f" for="fAct">' + esc(t('activity')) + '</label><select id="fAct">' + opt(d.activities, f.activity_id, (x) => L(x.labels, x.key)) + '</select></div>' +
        '<div class="grow"><label class="f" for="fAg">' + esc(t('agency')) + '</label><select id="fAg">' + opt(d.agencies, f.agency_id, (x) => x.name) + '</select></div>' +
        '<div class="grow"><label class="f" for="fShift">' + esc(t('shift')) + '</label><select id="fShift"><option value="">' + esc(t('all')) + '</option><option value="day"' + (f.shift === 'day' ? ' selected' : '') + '>' + esc(t('day')) + '</option><option value="night"' + (f.shift === 'night' ? ' selected' : '') + '>' + esc(t('night')) + '</option></select></div>' +
        '<label class="row" style="align-items:center;gap:8px;min-height:44px"><input type="checkbox" id="fAppr"' + (f.approved_only ? ' checked' : '') + '> ' + esc(t('approved_only')) + '</label>' +
      '</div></details>' +
    '</div><div id="dashBody">' + skeleton() + '</div>';

  const reload = () => renderDashboard();
  slimFilters(f, locs);
  const fm = $('#fMode'); if(fm) fm.addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if(b && b.dataset.m !== 'dash') go(b.dataset.m); });
  $('#fRange').addEventListener('change', (e) => { f.range = e.target.value; if(f.range === 'custom' && !f.from){ f.from = addDays(todayStr(), -6); f.to = todayStr(); } reload(); });
  const fc = $('#fCustom');
  fc.addEventListener('change', () => { f.from = $('#fFrom').value; f.to = $('#fTo').value; if(f.from && f.to && f.from <= f.to) reload(); });
  const fl = $('#fLocs');
  if(fl) fl.addEventListener('change', (e) => { f.locations = e.target.value ? [e.target.value] : []; reload(); });
  [['fTrade', 'trade_id'], ['fAct', 'activity_id'], ['fAg', 'agency_id'], ['fShift', 'shift']].forEach(([id, k]) => $('#' + id).addEventListener('change', (e) => { f[k] = e.target.value || null; reload(); }));
  $('#fAppr').addEventListener('change', (e) => { f.approved_only = e.target.checked; reload(); });

  const [from, to] = rangeDates(f);
  const filt = { from, to, locations: f.locations, trade_id: f.trade_id, activity_id: f.activity_id, agency_id: f.agency_id, shift: f.shift, approved_only: f.approved_only };
  let r;
  try{ r = await rpc('dashboard', { p_site: state.siteId, p_mode: mode, f: filt }); }
  catch(e){ if(state.view === 'dash') $('#dashBody').innerHTML = '<div class="card empty">' + esc(errText(e)) + '</div>'; return; }
  if(state.view !== 'dash') return;
  if(r.first_report && f.firstReport !== r.first_report){ f.firstReport = r.first_report; if(f.range === 'ptd'){ reload(); return; } }
  dashState[mode].last = { r, filt };
  $('#dashBody').innerHTML = dashboardHtml(r, filt, mode);
  bindDashActions(r, filt, mode);
}

function barsHtml(rows, valKey, labelKey, alt, right, tap){
  const max = Math.max(1, ...rows.map((x) => +x[valKey] || 0));
  if(!rows.length) return '<p class="mute">' + esc(t('no_data')) + '</p>';
  return '<div class="bars">' + rows.map((x) => '<div class="bar' + (alt ? ' alt' : '') + (tap && tap(x) ? ' tap' : '') + '"' + (tap && tap(x) ? tapAttr(tap(x), x[labelKey]) : '') + '><span>' + esc(x[labelKey]) + '</span><div class="trk"><i class="' + (x.eff !== undefined ? 'c-' + effClass(x.eff) : '') + '" style="width:' + (100 * (+x[valKey] || 0) / max).toFixed(1) + '%"></i></div><em class="num">' + (right ? right(x) : num(x[valKey])) + '</em></div>').join('') + '</div>';
}
function trendSvg(points){
  const pts = points.filter((p) => p.eff != null);
  if(pts.length < 2) return '<p class="mute">' + esc(t('trend_needs_more')) + '</p>';
  const W = 600, H = 170, P = 28, ys = pts.map((p) => p.eff * 100), ymax = Math.max(120, ...ys), ymin = Math.min(60, good - 10, ...ys);
  const x = (i) => P + (W - 2 * P) * i / (pts.length - 1), y = (v) => H - P - (H - 2 * P) * (v - ymin) / (ymax - ymin);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.eff * 100).toFixed(1)).join(' ');
  const good = effLimits()[1];
  return '<svg class="trend" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(t('eff_trend')) + '">' +
    '<line x1="' + P + '" x2="' + (W - P) + '" y1="' + y(100) + '" y2="' + y(100) + '" stroke="#6b645d" stroke-dasharray="4 4"/>' +
    '<text x="' + (W - P) + '" y="' + (y(100) - 4) + '" font-size="12" text-anchor="end" fill="#6b645d">100%</text>' +
    '<line x1="' + P + '" x2="' + (W - P) + '" y1="' + y(good) + '" y2="' + y(good) + '" stroke="#8cc79a"/>' +
    '<text x="' + (W - P) + '" y="' + (y(good) + (good > 88 ? 14 : -4)) + '" font-size="12" text-anchor="end" fill="#24573a">' + good + '% ' + esc(t('eff_good')) + '</text>' +
    '<path d="' + line + '" fill="none" stroke="#1c1b1a" stroke-width="2.5"/>' +
    pts.map((p, i) => '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(p.eff * 100).toFixed(1) + '" r="5" class="f-' + effClass(p.eff) + '"><title>' + fmtDate(p.d) + ': ' + pct(p.eff) + '</title></circle>').join('') +
    '<text x="' + P + '" y="' + (H - 6) + '" font-size="12" fill="#6b645d">' + fmtDate(pts[0].d) + '</text>' +
    '<text x="' + (W - P) + '" y="' + (H - 6) + '" font-size="12" text-anchor="end" fill="#6b645d">' + fmtDate(pts[pts.length - 1].d) + '</text></svg>';
}
// a short result beside a folded title: how many activities, and how many are under "good"
function actsShort(a){ const n = a.filter((x) => effLow(x.eff)).length; return esc(t('n_acts', { n: num(a.length) }) + (n ? ', ' + t('n_under', { n: num(n), g: effLimits()[1] }) : '')); }
const goTo = (k) => '<em class="go noprint">' + esc(t(k)) + ' ›</em>';
const keyLine = () => '<div class="keyline">' + effKey() + '<button type="button" class="lk noprint" data-foldall></button></div>';
// the plan is one clear button; who may not set it can still open it
const planBtn = (id) => canSetPlans() ? '<button type="button" class="btn p s fold-act noprint" data-setplan=""' + (id ? ' id="' + id + '"' : '') + '>📐 ' + esc(t('plan_set')) + '</button>'
  : canSeePlans() ? '<button type="button" class="btn s fold-act noprint" data-setplan=""' + (id ? ' id="' + id + '"' : '') + '>📐 ' + esc(t('plan_open')) + '</button>' : '';
function dashboardHtml(r, filt, mode){
  const k = r.kpi || {};
  const oneDay = filt.from === filt.to;
  const lostPct = k.manhours ? (+k.lost_hours || 0) / k.manhours : null;
  const rangeTxt = oneDay ? fmtDate(filt.from) : fmtDate(filt.from) + ' – ' + fmtDate(filt.to);
  let h = printHead(t('loc_dashboard'), esc(rangeTxt)) +
    '<div id="dMissing"></div><p class="mute" style="margin:0 0 8px">' + esc(rangeTxt) + (filt.approved_only ? ' · ' + esc(t('approved_only')) : '') + '</p>';
  const loc1 = (filt.locations || [])[0] || '';
  const reg = (extra) => ({ reg: Object.assign({ from: filt.from, to: filt.to, location: loc1 }, extra || {}) });
  h += '<div class="kpis">' +
    '<div class="kpi hero tap lv-' + effClass(k.eff) + '"' + tapAttr({ scroll: 'dActs' }, t('k_eff')) + '><span>' + esc(t('k_eff')) + '</span>' + effBig(k.eff) + '<small>' + (k.pending_lines ? esc(t('lines_norm_pending', { n: k.pending_lines })) : esc(t('of_expected'))) + '</small>' + goTo('go_work') + '</div>' +
    '<div class="kpi tap"' + tapAttr(reg(), t('k_labour')) + '><span>' + esc(oneDay ? t('k_labour') : t('k_labour_days')) + '</span><b class="num">' + num(k.workers) + '</b>' + goTo('go_reports') + '</div>' +
    '<div class="kpi tap"' + tapAttr(reg(), t('k_manhours')) + '><span>' + esc(t('k_manhours')) + '</span><b class="num">' + num(k.manhours) + '</b>' + goTo('go_reports') + '</div>' +
    '<div class="kpi tap"' + tapAttr(reg(), t('k_reports')) + '><span>' + esc(t('k_reports')) + '</span><b>' + esc(t('n_of_m', { n: num(k.location_days), m: num(k.expected) })) + '</b><small>' + esc(t('reports_count', { n: num(k.reports) })) + (+k.self_approved ? ' · ' + esc(t('self_approved_n', { n: num(k.self_approved) })) : '') + '</small>' + goTo('go_reports') + '</div>' +
    '<div class="kpi tap"' + tapAttr({ scroll: 'dIdle' }, t('k_lost')) + '><span>⏸️ ' + esc(t('k_lost')) + '</span><b class="num">' + num(k.lost_hours, 1) + '</b><small>' + esc(t('lost_pct', { n: lostPct == null ? '–' : Math.round(lostPct * 100) + '%' })) + '</small>' + goTo('go_why') + '</div>' +
    ((+k.equip_used || +k.equip_idle) ? '<div class="kpi tap"' + tapAttr({ scroll: 'dEquip' }, t('k_machine')) + '><span>🏗️ ' + esc(t('k_machine')) + '</span><b class="num">' + num(k.equip_used, 1) + '</b><small>' + esc(t('standing_h', { n: num(k.equip_idle, 1) })) + '</small>' + goTo('go_machines') + '</div>' : '') +
  '</div>';
  h += keyLine();
  if(!oneDay) h += '<div class="card" data-fold="dTrend"><h2>' + esc(t('eff_trend')) + ' <small>' + esc(k.weekly ? t('by_week') : t('by_day')) + '</small></h2>' + trendSvg(r.trend || []) + '</div>';
  if(r.missing && r.missing.length) h += '<div class="card" style="border-color:var(--amber)"><h2>' + esc(t('missing_reports')) + ' <small>' + esc(fmtDate(r.missing_day)) + '</small></h2><div class="chips">' + r.missing.map((m) => '<span class="badge b-warn" style="font-size:14px">' + esc(m.name) + '</span>').join('') + '</div></div>';
  h += stopsCardHtml(r.stops);
  h += missingPeopleHtml(r.missing_people) + returnedHtml(r.returned);
  h += unaccountedHtml(r.unaccounted, k.manhours);
  h += '<div id="dGoing"></div>';   // build 5.2: the man-hours and the warning, for whoever is ticked for it
  h += '<div class="grid2">' +
    '<div class="card" data-fold="dLocs"><h2>' + esc(t('labour_by_location')) + ' <small>' + esc(t('n_locations', { n: (r.by_location || []).length })) + '</small></h2>' + barsHtml((r.by_location || []), 'workers', 'name', false, (x) => num(x.workers), (x) => reg({ location: x.id })) + '</div>' +
    '<div class="card" data-fold="dTrades"><h2>' + esc(t('labour_by_trade')) + ' <small>' + esc(t('n_trades', { n: (r.by_trade || []).length })) + '</small></h2>' + barsHtml(r.by_trade || [], 'workers', 'label', true, null, (x) => x.id ? reg({ extra: { trade_id: x.id }, extraLabel: x.label }) : null) + '</div></div>';
  h += '<div class="card" id="dActs" data-fold="dActs"><h2>' + esc(t('prod_by_activity')) + ' <small>' + actsShort(r.by_activity || []) + '</small></h2>' + ((r.by_activity || []).length ?
    '<div class="scroll"><table><thead><tr><th>' + esc(t('activity')) + '</th><th class="n">' + esc(t('target')) + '</th><th class="n">' + esc(t('actual')) + '</th><th class="n">' + esc(t('eff_short')) + '</th></tr></thead><tbody>' +
    r.by_activity.map((a) => '<tr class="tap"' + tapAttr(reg({ extra: { activity_id: a.id }, extraLabel: a.label }), a.label) + '><td>' + esc(a.label) + ' <span class="mute">(' + esc(a.unit) + ')</span></td><td class="n num">' + expCell(a) + '</td><td class="n num">' + num(a.quantity, 1) + '</td><td class="n">' + effBadge(a.eff, false, a.target == null) + '</td></tr>' +
      ((a.contractors || []).length ? '<tr class="subrow"><td colspan="4">👷 ' + a.contractors.map((c) => '<b>' + esc(c.name) + '</b> <span class="num">' + num(c.quantity, 1) + '</span> ' + esc(a.unit) + (c.eff != null ? ' · ' + pct(c.eff) : '')).join(' · ') + '</td></tr>' : '')).join('') +
    '</tbody></table></div><p class="hint">' + esc(t('target_explain')) + '</p>' : '<p class="mute">' + esc(t('no_data')) + '</p>') + '</div>';
  h += '<div class="card" id="dTargets" data-fold="dTargets"></div><div class="card" id="dPlant" data-fold="dPlant" hidden></div><div class="card" id="dSplit" data-fold="dSplit"></div><div class="card" id="dCost" data-fold="dCost" hidden></div>';   // build 4.0: full width, so a short card never sits beside a tall one
  if(canSeePlans()) h += '<div class="card" id="dPlans" data-fold="dPlans"><h2>🎯 ' + esc(t('plan_progress')) + helpBtn('h_plans') + ' <small>' + esc(t('n_acts', { n: (r.plans || []).length })) + '</small>' + planBtn('dPlanEdit') + '</h2>' + plansHtml(r.plans || [], filt) + '</div>';
  h += '<div class="grid2"><div class="card" id="dIdle" data-fold="dIdle"><h2>⏸️ ' + esc(t('lost_by_cause')) + helpBtn('h_lost') + ' <small>' + num(k.lost_hours, 1) + ' ' + esc(t('manhrs')) + '</small></h2>' +
      barsHtml((r.idle || []).map((x) => Object.assign({}, x, { label: pic('idle', x.key) + ' ' + x.label })), 'hours', 'label', true, (x) => num(x.hours, 1) + ' ' + t('h_short') + ' · ' + num(x.workers),
        (x) => reg({ extra: { idle: true, idle_reason_id: x.id || null }, extraLabel: x.label })) +
      // build 4.5: which trade of which contractor stood idle, for each cause
      ((r.idle || []).some((x) => (x.who || []).length) ? '<div class="idlewho">' + r.idle.map((x) => '<p><b>' + esc(x.label) + ':</b> ' + (x.who || []).map((y) => esc(y.contractor) + (y.trade ? ' · ' + esc(y.trade) : '') + ' <span class="num">' + num(y.hours, 1) + '</span> ' + esc(t('manhrs'))).join('; ') + '</p>').join('') + '</div>' : '') + '</div>' +
    '<div class="card" id="dEquip" data-fold="dEquip"><h2>🏗️ ' + esc(t('machine_hours')) + ' <small>' + num(k.equip_used, 1) + ' ' + esc(t('h_short')) + '</small></h2><p class="hint" style="margin-top:-4px">' + esc(t('machine_hours_note')) + '</p>' +
      ((r.equipment || []).length ? '<div class="scroll"><table><thead><tr><th>' + esc(t('equipment')) + '</th><th class="n">' + esc(t('hours_working')) + '</th><th class="n">' + esc(t('hours_standing')) + '</th><th>' + esc(t('use_pct')) + '</th></tr></thead><tbody>' +
        r.equipment.map((q) => { const u = (+q.used + +q.idle) ? q.used / (+q.used + +q.idle) : null;
          return '<tr class="tap"' + tapAttr(reg({ extra: { equipment_id: q.id }, extraLabel: q.label }), q.label) + '><td>' + picSpan('equipment', q.key) + esc(q.label) + '</td><td class="n num">' + num(q.used, 1) + '</td><td class="n num">' + num(q.idle, 1) + '</td><td>' +
            (u == null ? '–' : '<b class="num">' + pct(u) + '</b>') + '</td></tr>'; }).join('') + '</tbody></table></div>'
        : '<p class="mute">' + esc(t('no_machines')) + '</p>') + '</div></div>';
  h += '<div class="row noprint" style="margin-bottom:20px">' +
    '<button class="btn grow" id="dDl">📤 ' + esc(t('share')) + '</button><button class="btn grow" id="dDaily">📋 ' + esc(t('summary')) + '</button>' +
    (state.sites.length > 1 && (can('all_sites') || can('exec_dashboard')) ? '<button class="btn grow" id="dAll">🌐 ' + esc(t('all_sites')) + '</button>' : '') + '</div>';
  return h;
}
// Man-hours that are neither booked to an activity nor recorded as idle, by foreman.
function unaccountedHtml(u, total){
  if(!u || !(+u.manhours > 0.05)) return '';
  const p = total ? Math.round(100 * u.manhours / total) + '%' : '–';
  return '<div class="card" id="dUnacc" data-fold="dUnacc" style="border-color:var(--amber)"><h2>❓ ' + esc(t('unacc_title')) + helpBtn('h_unacc') + ' <small>' + num(u.manhours, 1) + ' ' + esc(t('manhrs')) + ' (' + p + ')</small></h2>' +
    '<p style="margin:0 0 8px">' + esc(t('unacc_line', { n: num(u.manhours, 1), p })) + '</p>' +
    '<div class="scroll"><table><thead><tr><th>' + esc(t('foreman_col')) + '</th><th class="n">' + esc(t('k_manhours')) + '</th><th class="n">' + esc(t('unacc_booked')) + '</th><th class="n">' + esc(t('unacc_idle')) + '</th><th class="n">' + esc(t('unacc_col')) + '</th></tr></thead><tbody>' +
    (u.by_author || []).map((a) => '<tr><td>' + esc(a.name) + ' <span class="mute">(' + esc(t('reports_count', { n: num(a.reports) })) + ')</span></td><td class="n num">' + num(a.manhours, 1) + '</td><td class="n num">' + num(a.booked, 1) + '</td><td class="n num">' + num(a.idle, 1) + '</td><td class="n num"><b>' + num(a.unaccounted, 1) + '</b></td></tr>').join('') +
    '</tbody></table></div><p class="hint">' + esc(t('unacc_hint')) + '</p></div>';
}
function whatsappText(r, filt){
  const k = r.kpi || {}, s = site();
  const lines = ['*' + t('app_name') + ' – ' + s.name + '*',
    (filt.from === filt.to ? fmtDate(filt.from) : fmtDate(filt.from) + ' – ' + fmtDate(filt.to)),
    t('k_eff') + ': ' + pct(k.eff),
    t('k_labour') + ': ' + num(k.workers) + ' · ' + t('k_manhours') + ': ' + num(k.manhours),
    t('k_reports') + ': ' + t('n_of_m', { n: num(k.location_days), m: num(k.expected) }) + ' (' + t('reports_count', { n: num(k.reports) }) + ')', ''];
  (r.by_location || []).filter((l) => l.workers > 0).forEach((l) => lines.push('• ' + l.name + ': ' + num(l.workers) + ' (' + pct(l.eff) + ')'));
  if(+k.lost_hours) lines.push('', t('k_lost') + ': ' + num(k.lost_hours, 1) + (r.idle && r.idle[0] ? ' – ' + r.idle[0].label : ''));
  (r.plans || []).slice(0, 5).forEach((p) => lines.push('🎯 ' + p.activity + (p.location ? ' (' + p.location + ')' : '') + ': ' + pct(p.pct) + (p.forecast ? ' · ' + t('forecast') + ' ' + fmtDate(p.forecast) : '')));
  if(r.missing && r.missing.length) lines.push(t('missing_reports') + ': ' + r.missing.map((m) => m.name).join(', '));
  (r.stops || []).forEach((x) => lines.push('⛔ ' + stopLine(x)));
  if(r.unaccounted && +r.unaccounted.manhours > 0.05) lines.push(t('unacc_title') + ': ' + num(r.unaccounted.manhours, 1));
  const low = (r.by_activity || []).filter((a) => effLow(a.eff)).slice(0, 3);
  if(low.length) lines.push(t('eff_under', { n: effLimits()[1] }) + ': ' + low.map((a) => a.label + ' ' + pct(a.eff)).join(', '));
  return lines.join('\n');
}
async function copyText(txt){
  try{ await navigator.clipboard.writeText(txt); toast(t('copied')); }
  catch(e){ openModal('<div class="mhead"><h2>' + esc(t('copy_whatsapp')) + '</h2><button class="close" data-close>×</button></div><textarea style="min-height:260px">' + esc(txt) + '</textarea>'); }
}
async function exportData(mode, filt, kind){
  try{
    toast(t('preparing'));
    const d = await rpc('export_data', { p_site: state.siteId, p_mode: mode, f: filt });
    const name = 'AHCD productivity ' + site().code + ' ' + filt.from + (filt.to !== filt.from ? ' to ' + filt.to : '');
    const title = (mode === 'exec' ? t('exec_dashboard') : t('loc_dashboard')) + ' · ' + filt.from + (filt.to !== filt.from ? ' – ' + filt.to : '');
    await saveTables(name, title, [{ title: 'Reports', rows: d.reports }, { title: 'Work done', rows: d.work }, { title: 'Workers by trade', rows: d.labour },
      { title: 'Idle time', rows: d.idle || [] }, { title: 'Equipment', rows: d.equipment || [] }].concat(d.targets && d.targets.length ? [{ title: 'Targets', rows: d.targets }] : []), kind);
  }catch(e){ toast(errText(e)); }
}
function bindDashActions(r, filt, mode){
  const on = (id, fn) => { const b = $('#' + id); if(b) b.addEventListener('click', fn); };
  on('dDl', (e) => downloadMenu(e.currentTarget, (k) => exportData(mode, filt, k), can('export') ? { whatsapp: () => copyText(whatsappText(r, filt)), print: () => window.print() } : { noFiles: true, print: () => window.print() }));
  on('dDaily', () => openSummary('day', filt.to === filt.from ? filt.from : addDays(todayStr(), -1)));
  
  on('dAll', () => openPortfolio());
  showMissingBanner(r); loadDashExtras(r, filt, mode);
}

// Checkers see, each morning, which of their locations sent nothing yesterday.
// build 3.5: only when the dashboard does not already list missing places, so there is one list on the screen.
async function showMissingBanner(r){
  const el = $('#dMissing'); if(!el || !(can('verify') || can('approve') || isAdmin())) return;
  if(r && r.missing && r.missing.length) return;
  const day = addDays(todayStr(), -1);
  let m; try{ m = await rpc('missing_reports', { p_site: state.siteId, p_date: day }); }catch(e){ return; }
  if(!m || !m.length || !$('#dMissing')) return;
  $('#dMissing').innerHTML = '<div class="banner noprint tap"' + tapAttr({ dash: { range: 'yesterday' } }, t('missing_yesterday', { n: m.length })) + '><b>' + esc(t('missing_yesterday', { n: m.length })) + '</b> ' + esc(m.map((x) => x.name).join(', ')) + '</div>';
}

/* ----------------------------------------- build 4.0: parts every summary shares */
// One row per contractor: workers and man-hours by trade, and the work it did.
function contractorTableHtml(list, period){
  if(!(list || []).length) return '';
  const tw = list.reduce((a, x) => a + (+x.workers || 0), 0), tm = list.reduce((a, x) => a + (+x.manhours || 0), 0);
  return '<h3 data-f="contractors">' + esc(t('agencies')) + helpBtn('h_contractor_table') + cnt(list.length) + '</h3><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('agency')) + '</th><th>' + esc(t('by_trade_short')) + '</th><th class="n">' + esc(t(period ? 'worker_days' : 'workers')) + '</th><th class="n">' + esc(t('k_manhours')) + '</th><th>' + esc(t('work_done_short')) + '</th></tr></thead><tbody>' +
    list.map((x) => '<tr><td><b>' + esc(x.name) + '</b>' + (x.kind ? '<br><span class="mute">' + esc(t('kind_' + x.kind)) + '</span>' : '') + '<br><span class="mute">' + esc(t('reports_count', { n: num(x.reports) })) + '</span></td>' +
      '<td>' + (x.trades || []).map((y) => esc(y.label) + ' <b class="num">' + num(y.workers) + '</b>').join('<br>') + '</td>' +
      '<td class="n num"><b>' + num(x.workers) + '</b></td><td class="n num">' + num(x.manhours, 1) + '</td>' +
      '<td>' + ((x.work || []).length ? x.work.map((y) => esc(y.label) + ' <b class="num">' + num(y.quantity, 1) + '</b> ' + esc(y.unit)).join('<br>') : '<span class="mute">–</span>') + '</td></tr>').join('') +
    '<tr><td><b>' + esc(t('total')) + '</b></td><td></td><td class="n num"><b>' + num(tw) + '</b></td><td class="n num"><b>' + num(tm, 1) + '</b></td><td></td></tr></tbody></table></div>';
}
// A summary is worked out from the reports, not signed: say who made it, when, and from how many reports.
function madeLineHtml(m){
  if(!m) return '';
  return '<p class="madeline">' + esc(t('made_line', { by: m.by || '', at: fmtTime(m.at), n: num(m.reports), a: num(m.approved) })) + '<br><span class="mute">' + esc(t('made_note')) + '</span></p>';
}
function returnedHtml(list){
  return (list || []).length ? '<div class="banner">↩️ <b>' + esc(t('returned_apart', { n: list.length })) + '</b> ' + list.map((x) => esc((x.code || '') + ' · ' + x.author)).join(', ') + '</div>' : '';
}
function missingPeopleHtml(list){
  return (list || []).length ? '<div class="banner">👤 <b>' + esc(t('missing_people', { n: list.length })) + '</b> ' + list.map((x) => esc(x.name + ' (' + x.location + ')')).join(', ') + '</div>' : '';
}

/* ------------------------------------------------ daily summary (build 2) */
async function openDailySummary(day){
  const { box, close: dsClose } = openModal('<div class="mhead noprint"><h2>' + esc(t('summary')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    summaryTabs('full') + '<div class="row noprint" style="margin-bottom:10px;align-items:flex-end">' + summarySeg('day') + '<div class="grow"><label class="f" for="dsDate">' + esc(t('date')) + '</label><input type="date" id="dsDate" value="' + esc(day) + '" max="' + todayStr() + '"></div>' +
    '<button class="btn" id="dsDl">📤 ' + esc(t('share')) + '</button><button class="btn p" id="dsPrint">🖨 ' + esc(t('print_pdf')) + '</button></div><div id="dsBody"><p class="empty">' + esc(t('loading')) + '</p></div>', null, { noFocus: true });
  box.parentNode.classList.add('wide');
  let last = null;
  const draw = async () => {
    const d = $('#dsDate', box).value; if(!d) return;
    let r; try{ r = await rpc('daily_summary', { p_site: state.siteId, p_date: d }); }catch(e){ $('#dsBody', box).innerHTML = '<p class="err">' + esc(errText(e)) + '</p>'; return; }
    last = r;
    const k = r.totals || {};
    $('#dsBody', box).classList.add('onepage');
    $('#dsBody', box).innerHTML = printHead(t('daily_summary') + ' · ' + fmtDate(d), esc(t(r.scope === 'site' ? 'all_locations' : 'my_locations'))) +
      '<h2 class="noprint" style="font-size:17px;margin:0 0 8px">' + esc(fmtDate(d)) + '</h2>' +
      '<div class="kpis"><div class="kpi hero lv-' + effClass(k.eff) + '"><span>' + esc(t('k_eff')) + '</span>' + effBig(k.eff) + effNote(k.eff, +k.reports, +k.incomplete) + '</div>' +
      '<div class="kpi"><span>' + esc(t('k_labour')) + '</span><b class="num">' + num(k.workers) + '</b></div>' +
      '<div class="kpi"><span>' + esc(t('k_manhours')) + '</span><b class="num">' + num(k.manhours, 1) + '</b></div>' +
      '<div class="kpi"><span>' + esc(t('reports')) + '</span><b class="num">' + num(k.reports) + '</b><small>' + esc(t('approved_n', { n: num(k.approved) })) + (k.late ? ' · ' + esc(t('late_n', { n: num(k.late) })) : '') + '</small></div>' +
      '<div class="kpi"><span>' + esc(t('k_lost')) + '</span><b class="num">' + num(k.lost_hours, 1) + '</b></div></div>' +
      (r.missing && r.missing.length ? '<div class="banner"><b>' + esc(t('missing_reports')) + ':</b> ' + esc(r.missing.join(', ')) + '</div>' : '') +
      missingPeopleHtml(r.missing_people) + returnedHtml(r.returned) +
      (r.stops || []).map((x) => '<div class="banner stopban">⛔ ' + esc(stopLine(x)) + '</div>').join('') +
      effKey() + '<h3 data-f="places">' + esc(t('by_location')) + cnt(r.by_location.length) + '</h3><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('location')) + '</th><th class="wide">' + esc(t('reports')) + '</th><th>' + esc(t('workers')) + '</th><th class="wide">' + esc(t('k_manhours')) + '</th><th class="wide">' + esc(t('k_idle')) + '</th><th>' + esc(t('k_eff')) + '</th></tr></thead><tbody>' +
        r.by_location.map((l) => '<tr><td>' + esc(l.name) + '</td><td class="num wide">' + num(l.reports) + '</td><td class="num">' + num(l.workers) + '</td><td class="num wide">' + num(l.manhours, 1) + '</td><td class="num wide">' + num(l.idle) + '</td><td>' + (l.eff == null && +l.reports && !+l.incomplete ? noNormHtml() : effCell(l.eff) || '–') + '</td></tr>').join('') + '</tbody></table></div>' +
      (r.by_trade.length ? '<h3 data-f="trades">' + esc(t('labour_by_trade')) + cnt(r.by_trade.length) + '</h3><p>' + r.by_trade.map((x) => esc(x.label) + ' <b class="num">' + num(x.workers) + '</b>').join(' · ') + ' · ' + esc(t('total')) + ' <b class="num">' + num(k.workers) + '</b> ' + esc(t('workers').toLowerCase()) + '</p>' : '') +
      contractorTableHtml(r.by_contractor) +
      '<h3 data-f="reports">' + esc(t('reports')) + cnt(r.reports.length) + '</h3>' + (r.reports.length ? '<div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('report_no')) + '</th><th>' + esc(t('location')) + '</th><th class="wide">' + esc(t('floor_zone')) + '</th><th class="wide">' + esc(t('shift')) + '</th><th class="wide">' + esc(t('by')) + '</th><th>' + esc(t('agency')) + '</th><th>' + esc(t('workers')) + '</th><th>' + esc(t('k_eff')) + '</th><th class="wide">' + esc(t('k_idle')) + '</th><th>' + esc(t('status')) + '</th></tr></thead><tbody>' +
        r.reports.map((x) => '<tr class="tap"' + tapAttr({ report: x.id }, x.code) + '><td class="num">' + esc(x.code || '') + '</td><td>' + esc(x.location) + '</td><td class="wide">' + esc(x.floor) + '</td><td class="wide">' + esc(t(x.shift)) + '</td><td class="wide">' + esc(x.author) + '</td><td>' + esc(x.contractor || '—') + '</td><td class="num">' + num(x.workers) + '</td><td>' + effCell(x.eff, x.pending) + '</td><td class="wide">' + (x.idle ? num(x.idle) + (x.idle_reason ? ' – ' + esc(x.idle_reason) : '') : '') + '</td><td>' + (ST_ICON[x.status] || '') + ' ' + esc(t('st_' + x.status)) + gapBadge(x.gaps) + (x.late ? ' · ' + esc(t('late')) : '') + '</td></tr>').join('') + '</tbody></table></div>'
        : '<p class="mute">' + esc(t('no_data')) + '</p>') +
      madeLineHtml(r.made);
    boxUp($('#dsBody', box), 'ds');
  };
  $('#dsDate', box).addEventListener('change', draw);
  bindSummaryTabs(box, () => { const d = $('#dsDate', box).value || todayStr(); dsClose(); openLabourReport('day', d); });
  $('#sumSeg', box).addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if(!b || b.dataset.k === 'day') return; const d = $('#dsDate', box).value || todayStr(); dsClose(); openPeriodSummary(b.dataset.k, d); });
  $('#dsDl', box).addEventListener('click', (e) => downloadMenu(e.currentTarget, async (k) => {
    if(!last) return; const d = $('#dsDate', box).value, k0 = last.totals || {};
    try{
      await saveTables('AHCD daily summary ' + site().code + ' ' + d, t('daily_summary') + ' · ' + fmtDate(d), [
        { title: t('reports'), rows: last.reports.map((x) => ({ [t('report_no')]: x.code || '', [t('location')]: x.location, [t('floor_zone')]: x.floor || '', [t('shift')]: t(x.shift), [t('by')]: x.author || '',
          [t('workers')]: x.workers, [t('k_eff')]: x.eff == null ? '' : Math.round(x.eff * 100) + '%', [t('k_idle')]: x.idle || '', [t('status')]: t('st_' + x.status) + (x.late ? ' · ' + t('late') : '') })) },
        { title: t('by_location'), rows: last.by_location.map((l) => ({ [t('location')]: l.name, [t('reports')]: l.reports, [t('workers')]: l.workers, [t('k_manhours')]: l.manhours, [t('k_idle')]: l.idle, [t('k_eff')]: l.eff == null ? '' : Math.round(l.eff * 100) + '%' })) },
        { title: t('labour_by_trade'), rows: (last.by_trade || []).map((x) => ({ [t('trade')]: x.label, [t('workers')]: x.workers })) },
        { title: 'Totals', rows: [{ [t('k_eff')]: k0.eff == null ? '' : Math.round(k0.eff * 100) + '%', [t('k_labour')]: k0.workers, [t('k_manhours')]: k0.manhours, [t('reports')]: k0.reports, [t('k_lost')]: k0.lost_hours }] }], k);
    }catch(x){ toast(errText(x)); }
  }));
  $('#dsPrint', box).addEventListener('click', () => { document.body.classList.add('printing-modal'); window.print(); setTimeout(() => document.body.classList.remove('printing-modal'), 500); });
  draw();
}

// Grey placeholder tiles while a screen loads (feels quicker than a blank page).
const skeleton = () => '<div class="kpis" aria-busy="true" aria-label="' + esc(t('loading')) + '">' + '<div class="kpi skel"></div>'.repeat(5) + '</div><div class="card skel" style="height:160px"></div><div class="card skel" style="height:120px"></div>';

/* ---------------------------------------------- tap to open (build 2) */
// Any tile, bar or row with data-tap opens what it stands for: the register with
// the same filters, a report, or a dashboard filter.
const tapAttr = (o, label) => ' data-tap="' + esc(JSON.stringify(o)) + '" role="button" tabindex="0"' + (label ? ' aria-label="' + esc(label) + '"' : '');
function goRegister(o){
  const f = regFilters();
  Object.assign(f, { range: 'custom', from: o.from, to: o.to, location: o.location || '', status: o.status || '', quick: o.quick || '', q: '',
    extra: o.extra || null, extraLabel: o.extraLabel || '' });
  go('reg');
}
function handleTap(el){
  let o; try{ o = JSON.parse(el.dataset.tap); }catch(e){ return; }
  if(o.report) return openReport(o.report);
  if(o.rollup) return openRollup(o.rollup);
  if(o.plant) return openPlantReport(o.plant);
  if(o.qs){ qsState.tab = { quantities: 'qty', manhours: 'mh', delays: 'delays' }[o.qs] || 'qty'; if(o.month) qsState.month = o.month; return go('qs'); }
  if(o.reg) return goRegister(o.reg);
  if(o.dash){ const f = dashState.loc; if(f){ Object.assign(f, o.dash); renderDashboard(); window.scrollTo(0, 0); } return; }
  if(o.go) return go(o.go);
  if(o.scroll){ const t2 = document.getElementById(o.scroll); unfold(t2); if(t2) t2.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
}
document.addEventListener('click', (e) => { const el = e.target.closest('[data-tap]'); if(el && !e.target.closest('a,input,select,textarea,button')) handleTap(el); });
document.addEventListener('keydown', (e) => { if(e.key !== 'Enter' && e.key !== ' ') return; const el = e.target.closest && e.target.closest('[data-tap]'); if(el && !e.target.closest('button')){ e.preventDefault(); handleTap(el); } });

/* ------------------------------------- parts that fold away (build 5.5)
   Any box with data-fold="its name" gets an arrow in its title and starts folded (data-unfolded: starts open). What a person
   opens or closes is remembered on this phone. Folding is for the screen only: a print always has everything. */
const foldStore = () => 'wf-folds:' + (state.me ? state.me.id : '');
const cnt = (n) => ' <small class="num">(' + num(n) + ')</small>';
const FOLD_H = ':scope>h2,:scope>.fh';
function foldSet(c, open, keep){
  c.classList.toggle('shut', !open);
  const b = c.querySelector(':scope>h2>.fold-b,:scope>.fh>.fold-b'); if(b) b.setAttribute('aria-expanded', open);
  if(keep) store.set(foldStore(), Object.assign(store.get(foldStore(), {}), { [c.dataset.fold]: open }));
}
function foldFix(){
  let seen;
  $$('[data-fold]').forEach((c) => {
    const h = c.querySelector(FOLD_H); if(!h || h.querySelector(':scope>.fold-b')) return;
    seen = seen || store.get(foldStore(), {});
    const b = document.createElement('button'); b.type = 'button'; b.className = 'fold-b noprint'; b.setAttribute('aria-label', (h.dataset.name || h.textContent).replace(/\?/g, ' ').trim());
    const was = c.dataset.fold in seen ? seen[c.dataset.fold] : 'unfolded' in c.dataset;
    h.prepend(b); foldSet(c, was);
  });
  $$('[data-foldall]').forEach(foldAllText);
}
function unfold(el){ for(let c = el && el.closest('[data-fold]'); c; c = c.parentElement && c.parentElement.closest('[data-fold]')) if(c.classList.contains('shut')) foldSet(c, true, true); }
const foldParts = (b) => $$('[data-fold]', b.closest('#dashBody,.box') || document).filter((c) => !c.matches('.fbox') && !c.parentElement.closest('[data-fold]') && c.querySelector(FOLD_H));
function foldAllText(b){ const s = t(foldParts(b).some((c) => c.classList.contains('shut')) ? 'open_all' : 'close_all'); if(b.textContent !== s) b.textContent = s; }
document.addEventListener('click', (e) => {
  const all = e.target.closest('[data-foldall]');
  if(all){ const p = foldParts(all), open = p.some((c) => c.classList.contains('shut')); p.forEach((c) => foldSet(c, open, true)); foldAllText(all); return; }
  const h = e.target.closest('[data-fold]>h2,[data-fold]>.fh'); if(!h) return;
  if(e.target.closest('a,input,select,label,button:not(.fold-b)')) return;
  const c = h.parentElement; foldSet(c, c.classList.contains('shut'), true); $$('[data-foldall]').forEach(foldAllText);
});
new MutationObserver(foldFix).observe(document.body, { childList: true, subtree: true });
// A report page: every <h3 data-f="name"> and what follows it becomes one bordered box that folds.
function boxUp(root, id){
  $$(':scope>h3[data-f]', root).forEach((h) => {
    const box = document.createElement('section'), h2 = document.createElement('h2'); box.className = 'card rsec'; box.dataset.fold = id + ':' + h.dataset.f; if('unfolded' in h.dataset) box.dataset.unfolded = '';
    h.before(box); while(h.firstChild) h2.appendChild(h.firstChild); box.appendChild(h2);
    let n = h.nextSibling; h.remove();
    while(n && !(n.nodeType === 1 && n.matches('h3[data-f],.madeline,.ru-sec,.card,.kpis,.row,.ekey'))){ const nx = n.nextSibling; box.appendChild(n); n = nx; }
  });
}

/* --------------------------- the company's own efficiency limits (build 5.5) */
function limitsForm(){
  const l = effLimits(), row = (i, c, k) => '<div class="lim"><i class="c-' + c + '"></i><label for="lim' + i + '">' + esc(t('eff_from', { w: t(k) })) + '</label><input id="lim' + i + '" type="number" inputmode="numeric" min="1" max="200" step="1" value="' + l[i] + '"><span>%</span></div>';
  openModal(modalHead(esc(t('eff_limits'))) + '<p class="mute" style="margin:0 0 8px">' + esc(t('eff_limits_help')) + '</p>' + row(0, 'b-great', 'eff_great') + row(1, 'b-good', 'eff_good') + row(2, 'b-warn', 'eff_low') +
    '<div class="lim"><i class="c-b-bad"></i><b>' + esc(t('eff_rest')) + '</b></div><p class="err" id="limErr" role="alert"></p><button class="btn p block" id="limSave">' + esc(t('save')) + '</button>', (box, close) => {
    $('#limSave', box).addEventListener('click', async (e) => {
      const v = [0, 1, 2].map((i) => +$('#lim' + i, box).value), er = $('#limErr', box), btn = e.currentTarget; er.textContent = '';
      if(!(v.every((x) => Number.isInteger(x)) && v[0] <= 200 && v[0] > v[1] && v[1] > v[2] && v[2] >= 1)){ er.textContent = t('e_BAD_LIMITS'); return; }
      btn.disabled = true;
      try{
        await rpc('admin_save_company', { p: { eff_limits: v } });
        store.set(BKEY, Object.assign(store.get(BKEY, {}), { eff_limits: v }));
        if(state.data && state.data.settings){ state.data.settings.eff_limits = v; const c = store.get(CKEY, {}); if(c.site){ c.site[state.siteId] = state.data; store.set(CKEY, c); } }
        close(); toast(t('saved')); render();
      }catch(x){ er.textContent = errText(x); btn.disabled = false; }
    });
  });
}
document.addEventListener('click', (e) => { if(e.target.closest('[data-limits]')) limitsForm();
  const p = e.target.closest('[data-setplan]'); if(!p) return;
  if(p.dataset.setplan) planForm(p.dataset.setplan, () => { if(state.view === 'exec') renderBoard(true); else render(); }); else { planState.tab = canSetPlans() ? 'set' : 'see'; go('plan'); } });

/* ================================================================ HOME */
async function renderHome(){
  const st = siteSettings(), today = todayStr(), checker = can('verify') || can('approve');
  const hour = +new Intl.DateTimeFormat('en-GB', { timeZone: CFG.timeZone || 'Asia/Dubai', hour: 'numeric', hourCycle: 'h23' }).format(new Date());
  const hello = t(hour < 12 ? 'good_morning' : hour < 17 ? 'good_afternoon' : 'good_evening', { n: (state.me.full_name || '').split(' ')[0] });
  $('#view').innerHTML = '<div class="home">' +
    '<section class="home-hero"><div class="home-hello"><h1>' + esc(hello) + '</h1><p class="mute"><bdi>' + esc(fmtDate(today)) + '</bdi> · <bdi>' + esc(site().name) + '</bdi>' + (st.project_code ? ' · <bdi>' + esc(st.project_code) + '</bdi>' : '') + '</p><div id="hWx"></div>' +
      // build 4.8: the one page a manager or engineer opens every day
      (can('loc_dashboard') || can('exec_dashboard') ? '<button class="btn p" id="hReport" style="margin-top:10px">📋 ' + esc(t('company_report')) + '</button>' : '') + '</div>' +
    (can('submit') ? '<button class="bigbtn" id="hNew"><span class="pic" aria-hidden="true">📝</span><span><b>' + esc(t('new_report')) + '</b><small>' + esc(t('new_report_sub')) + '</small></span></button>'
      // build 4.0: whoever does not write reports gets today's site figures beside the greeting, so the top row is not half empty
      : (can('loc_dashboard') || can('exec_dashboard') ? '<div class="card site-today tap" id="hSite"' + tapAttr({ go: 'dash' }, t('today_on_site')) + '><h2>📊 ' + esc(t('today_on_site')) + '</h2><div class="kpis" id="hSiteK">' + skeleton() + '</div></div>' : '')) + '</section>' +
    (can('submit') ? draftsHtml(null) : '') + queuedHtml() +
    '<div class="home-tiles" id="hTiles">' + skeleton() + '</div>' +
    '<div id="hStops"></div><div id="hPlant"></div><div class="home-cols"><div class="home-main"><div id="hTargets"></div><div id="hToday"></div><div id="hRecent" class="desk-only"></div></div>' +
    '<div class="home-side"><div id="hAnn"></div>' + (can('submit') ? '<div id="hWeek"></div>' : '') + '<div id="hTip"></div></div></div></div>';
  homeWeather(st); homeAnn(); homeStops(); homePlant(); homeSite();
  const hr = $('#hReport'); if(hr) hr.addEventListener('click', () => openSummary());
  const nb = $('#hNew'); if(nb) nb.addEventListener('click', () => { saveDraftIfUsed(); entry = null; go('new'); });
  bindDrafts();
  const qb = $('#queued'); if(qb) qb.addEventListener('click', (e) => { const b = e.target.closest('[data-qedit]'); if(b) editQueued(b.dataset.qedit); });
  const lr = (f) => rpc('list_reports', { p_site: state.siteId, f, p_offset: 0, p_limit: 20 }).catch(() => null);
  const writer = can('submit');
  const [todo, ret, mineToday, missing, recent, appr, siteToday] = await Promise.all([
    checker ? lr({ todo: true }) : null, writer ? lr({ mine: true, status: 'returned' }) : null, writer ? lr({ mine: true, from: today, to: today }) : null,
    rpc('missing_reports', { p_site: state.siteId, p_date: today }).catch(() => null),
    matchMedia('(min-width:761px)').matches ? rpc('list_reports', { p_site: state.siteId, f: { from: addDays(today, -30), to: today }, p_offset: 0, p_limit: 6 }).catch(() => null) : null,
    writer ? null : rpc('my_approvals', { p_site: state.siteId }).catch(() => null), writer ? null : lr({ from: today, to: today })]);
  if(state.view !== 'home' || !$('#hTiles')) return;
  // Computer only: the latest reports on this site, so the wide screen has something useful beside the tiles.
  if(recent && $('#hRecent')) $('#hRecent').innerHTML = '<div class="card" data-fold="hRecent"><h2>🕘 ' + esc(t('latest_reports')) + cnt(recent.rows.length) + '<button class="btn s fold-act" data-go="reg">' + esc(t('see_all')) + '</button></h2>' +
    (recent.rows.length ? recent.rows.map((r) => '<div class="hrow tap"' + tapAttr({ report: r.id }, r.report_code) + '><b class="num">' + esc(r.report_code || '') + '</b> <span class="mute num">' + esc(fmtDate(r.report_date)) + '</span> · ' + esc(r.location) + (r.floor ? ' · ' + esc(r.floor) : '') + ' · <span class="num">' + num(r.workers) + '</span> ' + esc(t('workers')) + ' ' + effBadge(r.eff, r.norm_pending) + ' ' + statusBadge(r.status) + '</div>').join('')
      : '<p class="mute" style="margin:0">' + esc(t('no_data')) + '</p>') + '</div>';
  if(can('submit')) homeWeek();
  const tile = (icon, n, label, cls, tap) => '<div class="htile tap ' + cls + '"' + tapAttr(tap, label) + '><span class="pic" aria-hidden="true">' + icon + '</span><b class="num">' + (n == null ? '–' : num(n)) + '</b><span>' + esc(label) + '</span></div>';
  const from60 = addDays(today, -60);
  $('#hTiles').innerHTML =
    (checker ? tile('⏳', todo && todo.total, t('waiting_on_me'), todo && todo.total ? 'b-warn' : 'b-good', { reg: { from: from60, to: today, quick: 'todo' } }) : '') +
    (writer ? tile('↩️', ret && ret.total, t('returned_to_me'), ret && ret.total ? 'b-bad' : 'b-good', { reg: { from: from60, to: today, quick: 'returned' } }) +
      tile('✅', mineToday && mineToday.total, t('my_reports_today'), mineToday && mineToday.total ? 'b-good' : 'b-none', { reg: { from: today, to: today, quick: 'mine' } })
    // build 4.0: a PM or executive sees what waits for their approval and the site's reports today, not "my reports"
    : apprTiles(appr) + tile('📨', siteToday && siteToday.total, t('reports_today_site'), siteToday && siteToday.total ? 'b-good' : 'b-none', { reg: { from: today, to: today } })) +
    (missing ? tile('📋', missing.length, t('no_report_yet'), missing.length ? (hour >= 15 ? 'b-bad' : 'b-warn') : 'b-good', { scroll: 'hToday' }) : '');
  $('#hToday').innerHTML = missing && missing.length ? '<div class="card"><h2>📋 ' + esc(t('no_report_today')) + '</h2><div class="chips">' + missing.map((m) => '<span class="badge b-warn" style="font-size:14px">' + esc(m.name) + '</span>').join('') + '</div></div>' :
    (mineToday && mineToday.rows.length ? '<div class="card"><h2>✅ ' + esc(t('my_reports_today')) + '</h2>' + mineToday.rows.map((r) => '<div class="hrow tap"' + tapAttr({ report: r.id }, r.report_code) + '><b class="num">' + esc(r.report_code || '') + '</b> ' + esc(r.location) + (r.floor ? ' · ' + esc(r.floor) : '') + ' · <span class="num">' + num(r.workers) + '</span> ' + esc(t('workers')) + ' ' + statusBadge(r.status) + '</div>').join('') + '</div>' : '');
  homeExtras();
}

// build 4.0: approvals waiting beyond crew reports: norms, QS statements, managers' daily reports
function apprTiles(a){
  if(!a) return '';
  const out = [];
  // build 4.9: engineers' reports approved today; manager reports to accept only while older ones wait
  if(can('send_back')) out.push('<div class="htile tap ' + (+a.ready ? 'b-good' : 'b-none') + '"' + tapAttr({ go: inboxMode() ? 'inbox' : 'rollups' }, t('area_ok_today')) + '><span class="pic" aria-hidden="true">🧩</span><b class="num">' + num(+a.ready || 0) + '</b><span>' + esc(t('area_ok_today')) + '</span></div>');
  if(+a.rollups) out.push('<div class="htile tap ' + (+a.rollups ? 'b-warn' : 'b-good') + '"' + tapAttr({ go: 'rollups' }, t('appr_rollups')) + '><span class="pic" aria-hidden="true">🗂</span><b class="num">' + num(+a.rollups || 0) + '</b><span>' + esc(t('appr_rollups')) + '</span></div>');
  if(qsOn() && (+a.qs || can('qs_approve'))) out.push('<div class="htile tap ' + (+a.qs ? 'b-warn' : 'b-good') + '"' + tapAttr({ go: 'qs' }, t('appr_qs')) + '><span class="pic" aria-hidden="true">📐</span><b class="num">' + num(+a.qs || 0) + '</b><span>' + esc(t('appr_qs')) + '</span></div>');
  if(+a.norms) out.push('<div class="htile tap b-warn"' + tapAttr({ go: 'norms' }, t('appr_norms')) + '><span class="pic" aria-hidden="true">📏</span><b class="num">' + num(+a.norms) + '</b><span>' + esc(t('appr_norms')) + '</span></div>');
  return out.slice(0, 3).join('');
}
// build 4.0: today's site figures on Home for people who do not write reports
async function homeSite(){
  if(!$('#hSiteK')) return;
  const mode = can('exec_dashboard') ? 'exec' : 'loc', d = todayStr();
  const r = await rpc('dashboard', { p_site: state.siteId, p_mode: mode, f: { from: d, to: d } }).catch(() => null);
  const el = $('#hSiteK'); if(!el || state.view !== 'home') return;
  if(!r){ el.innerHTML = '<p class="mute">' + esc(t('no_data')) + '</p>'; return; }
  const k = r.kpi || {};
  el.innerHTML = '<div class="kpi"><span>' + esc(t('workers')) + '</span><b class="num">' + num(k.workers) + '</b></div>' +
    '<div class="kpi"><span>' + esc(t('k_manhours')) + '</span><b class="num">' + num(k.manhours, 0) + '</b></div>' +
    '<div class="kpi hero lv-' + effClass(k.eff) + '"><span>' + esc(t('k_eff')) + '</span>' + effBig(k.eff) + '</div>' +
    '<div class="kpi"><span>' + esc(t('places_reported')) + '</span><b class="num">' + num(k.location_days) + (k.expected ? ' / ' + num(k.expected) : '') + '</b><small>' + esc(t('n_reports', { n: num(k.reports) })) + '</small></div>';
  const card = $('#hSite'); if(card) card.dataset.tap = JSON.stringify({ go: mode === 'exec' ? 'exec' : 'dash' });
}
// Home for whoever writes reports: how my own week is going.
async function homeWeek(){
  const wk = await rpc('my_week', { p_site: state.siteId }).catch(() => null);
  if(state.view !== 'home' || !$('#hWeek')) return;
  if(wk && (wk.reports || wk.prev_eff != null)){
    const up = wk.eff != null && wk.prev_eff != null ? (wk.eff - wk.prev_eff) : null;
    const trend = up == null ? '' : Math.abs(up) < 0.01 ? '➡️ ' + t('same_as_last_week') : (up > 0 ? '⬆️ ' : '⬇️ ') + t('vs_last_week', { n: (up > 0 ? '+' : '') + Math.round(up * 100) + '%' });
    const star = wk.eff == null ? '⏳' : { 'b-great': '⭐', 'b-good': '👍' }[effClass(wk.eff)] || '⚠️';
    $('#hWeek').innerHTML = '<div class="card week ' + effClass(wk.eff) + '"><div class="week-big"><span class="pic" aria-hidden="true">' + star + '</span>' +
      '<div><small>' + esc(t('my_week')) + (wk.from ? ' · ' + esc(fmtDate(wk.from)) + ' – ' + esc(fmtDate(wk.to)) : '') + '</small><b class="num">' + pct(wk.eff) + '</b>' + (trend ? '<span>' + esc(trend) + '</span>' : '') + '</div></div>' +
      '<p style="margin:8px 0 0">' + esc(t('my_week_line', { r: wk.reports, d: wk.days, w: wk.workers })) +
        (wk.lost ? ' · ⏸️ ' + esc(t('lost_mh_short')) + ' <b class="num">' + num(wk.lost) + '</b>' : '') +
        (wk.returned ? ' · ↩️ <b class="num">' + wk.returned + '</b>' : '') + (wk.approved ? ' · ✅ <b class="num">' + wk.approved + '</b>' : '') + '</p>' +
      (wk.eff == null && wk.reports ? '<p class="hint">' + esc(t('my_week_pending')) + '</p>' : '') + '</div>';
  }
}

// Today's weather under the greeting.
async function homeWeather(st){
  const w = await fetchWeather(st);
  const el = $('#hWx'); if(!el || !w || state.view !== 'home') return;
  const lv = heatLevel(w);
  el.innerHTML = wxHtml(w, true) + (['high', 'extreme'].includes(lv) ? '<div class="banner heat" style="margin:6px 0 0">🥵 ' + esc(t('heat_advice_' + lv)) + '</div>' : '');
}

/* ------------------------------------------------ announcements (build 3.1) */
const ANN_KINDS = { news: '📢', milestone: '🎯', achievement: '🏆', celebration: '🎉', safety: '⚠️' };
const annPhotos = new Map();   // photos are big: fetched one by one, kept while the app is open
async function annPhoto(a){
  const k = a.id + ':' + a.v; if(annPhotos.has(k)) return annPhotos.get(k);
  const p = rpc('announcement_photo', { p_id: a.id }).catch(() => null); annPhotos.set(k, p); return p;
}
let annList = [];
async function homeAnn(){
  let list;
  try{ list = await rpc('announcements', { p_site: state.siteId }); store.set('wf-ann:' + state.siteId, list); }
  catch(e){ list = store.get('wf-ann:' + state.siteId, []); }
  const el = $('#hAnn'); if(!el || state.view !== 'home') return;
  annList = list || []; const admin = isAdmin();
  if(!annList.length && !admin){ el.innerHTML = ''; return; }
  el.innerHTML = '<div class="card"><div class="row" style="justify-content:space-between;align-items:center;margin-bottom:10px"><h2 style="margin:0">📢 ' + esc(t('announcements')) + '</h2>' +
      (admin ? '<button class="btn s" id="annAdd">+ ' + esc(t('add_announcement')) + '</button>' : '') + '</div>' +
    (annList.length ? '<div class="ann-list">' + annList.map((a, i) => '<button type="button" class="ann k-' + esc(a.kind) + (a.pinned ? ' pinned' : '') + (a.expired ? ' expired' : '') + '" data-ann="' + i + '">' +
        '<span class="pic" aria-hidden="true">' + (ANN_KINDS[a.kind] || '📢') + '</span><span style="min-width:0;flex:1"><b>' + (a.pinned ? '📌 ' : '') + esc(a.title) + '</b>' +
        (a.body ? '<p>' + esc(a.body) + '</p>' : '') + '<small class="mute">' + esc(t('ann_' + a.kind)) + ' · ' + esc(fmtDate(a.at)) + (a.expired ? ' · ' + esc(t('ann_expired')) : '') + '</small></span>' +
        (a.has_photo ? '<img class="ann-img" data-ph="' + i + '" alt="">' : '') + '</button>').join('') + '</div>'
      : '<p class="mute" style="margin:0">' + esc(t('no_announcements')) + '</p>') + '</div>';
  annList.forEach((a, i) => { if(a.has_photo) annPhoto(a).then((src) => { const im = $('#hAnn [data-ph="' + i + '"]'); if(im && src) im.src = src; }); });
  el.querySelector('.card').addEventListener('click', (e) => {
    if(e.target.closest('#annAdd')){ annForm(null); return; }
    const b = e.target.closest('[data-ann]'); if(b) openAnn(annList[+b.dataset.ann]);
  });
}
function openAnn(a){
  const admin = isAdmin();
  const { box } = openModal('<div class="mhead"><h2>' + (ANN_KINDS[a.kind] || '📢') + ' ' + esc(a.title) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    '<div class="ann-full">' + (a.has_photo ? '<img id="annBig" alt="">' : '') + (a.body ? '<p style="white-space:pre-wrap;margin:0 0 8px">' + esc(a.body) + '</p>' : '') +
    '<p class="mute" style="margin:0">' + esc(t('ann_' + a.kind)) + ' · ' + esc(a.by || '') + ' · ' + esc(fmtDate(a.at)) + (a.show_until ? ' · ' + esc(t('ann_until', { d: fmtDate(a.show_until) })) : '') + '</p></div>' +
    (admin ? '<div class="row" style="margin-top:12px"><button class="btn grow" id="annEdit">✎ ' + esc(t('edit')) + '</button><button class="btn d grow" id="annDel">🗑 ' + esc(t('delete')) + '</button></div>' : ''),
    (bx, close) => {
      if(a.has_photo) annPhoto(a).then((src) => { const im = $('#annBig', bx); if(im && src) im.src = src; });
      if(!admin) return;
      $('#annEdit', bx).addEventListener('click', () => { close(); annForm(a); });
      $('#annDel', bx).addEventListener('click', async () => {
        if(!await confirmBox(t('delete_ann_q', { n: a.title }), t('delete'))) return;
        try{ await rpc('admin_delete_announcement', { p_id: a.id }); close(); toast(t('deleted')); homeAnn(); }catch(x){ toast(errText(x)); }
      });
    });
  box.parentNode.classList.add('wide');
}
function annForm(a){
  let photo = 'keep', hadPhoto = !!(a && a.has_photo);
  openModal('<div class="mhead"><h2>📢 ' + esc(a ? t('edit') : t('add_announcement')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    '<label class="f" for="anKind">' + esc(t('ann_kind')) + '</label><select id="anKind">' + Object.keys(ANN_KINDS).map((k) => '<option value="' + k + '"' + ((a ? a.kind : 'news') === k ? ' selected' : '') + '>' + ANN_KINDS[k] + ' ' + esc(t('ann_' + k)) + '</option>').join('') + '</select>' +
    '<label class="f" for="anTitle" style="margin-top:10px">' + esc(t('ann_title')) + ' *</label><input id="anTitle" maxlength="80" value="' + esc(a ? a.title : '') + '" placeholder="' + esc(t('ann_title_eg')) + '">' +
    '<label class="f" for="anBody" style="margin-top:10px">' + esc(t('ann_body')) + '</label><textarea id="anBody" maxlength="600">' + esc(a ? a.body : '') + '</textarea>' + micHtml('anBody') +
    '<label class="f" style="margin-top:10px">' + esc(t('photo')) + ' <span class="mute">(' + esc(t('optional')) + ')</span></label><div id="anPh"></div>' +
    '<div class="row"><label class="btn s">📷 ' + esc(hadPhoto ? t('change_photo') : t('add_photo')) + '<input type="file" accept="image/*" id="anPhIn" hidden></label>' +
      '<button type="button" class="btn s" id="anPhDel"' + (hadPhoto ? '' : ' hidden') + '>' + esc(t('remove_photo')) + '</button></div>' +
    '<div class="row" style="margin-top:10px;align-items:flex-end"><div class="grow"><label class="f" for="anUntil">' + esc(t('ann_show_until')) + '</label><input type="date" id="anUntil" value="' + esc(a && a.show_until ? a.show_until : '') + '" min="' + todayStr() + '"></div>' +
      '<label class="row" style="align-items:center;gap:8px;min-height:44px"><input type="checkbox" id="anPin"' + (a && a.pinned ? ' checked' : '') + '> 📌 ' + esc(t('ann_pinned')) + '</label></div>' +
    '<p class="hint">' + esc(t('ann_help')) + '</p><p class="err" id="anErr" role="alert"></p><button class="btn p block" id="anSave">' + esc(t('save')) + '</button>',
    (box, close) => {
      const prev = (src) => { $('#anPh', box).innerHTML = src ? '<img class="ann-photo-prev" src="' + src + '" alt="">' : ''; };
      if(hadPhoto) annPhoto(a).then((src) => { if(photo === 'keep') prev(src); });
      $('#anPhIn', box).addEventListener('change', async (e) => {
        const f = e.target.files[0]; if(!f) return;
        try{ let d = await shrinkPhoto(f); if(d.length > 880000) throw new Error('BAD_PHOTO'); photo = d; prev(d); $('#anPhDel', box).hidden = false; }
        catch(x){ toast(t('e_BAD_PHOTO')); } e.target.value = '';
      });
      $('#anPhDel', box).addEventListener('click', () => { photo = ''; prev(''); $('#anPhDel', box).hidden = true; });
      $('#anSave', box).addEventListener('click', async () => {
        const kind = $('#anKind', box).value;
        try{
          await rpc('admin_save_announcement', { p_site: state.siteId, p: { id: a ? a.id : '', kind: kind || 'news', title: $('#anTitle', box).value, body: $('#anBody', box).value,
            show_until: $('#anUntil', box).value, pinned: $('#anPin', box).checked, photo: a ? photo : (photo === 'keep' ? '' : photo) } });
          close(); toast(t('saved')); homeAnn();
        }catch(x){ $('#anErr', box).textContent = errText(x); }
      });
    });
}

/* build 4.3: anything sent back says why, where it is seen first: a red box at the top, and in place of the
   checker's signature in the sign-offs (crew reports, combined reports, plant reports, QS statements). */
const SENT_BACK = new Set(['return', 'reopen', 'send_back']);
function sentBackBanner(events, status){
  if(status !== 'returned') return '';
  const ev = [...(events || [])].reverse().find((x) => SENT_BACK.has(x.action)); if(!ev) return '';
  return '<div class="card sent-back" id="sentBack"><b>↩️ ' + esc(t('sent_back_by', { n: ev.name, d: fmtTime(ev.at) })) + '</b><p>' + esc(ev.comment || '') + '</p></div>';
}
function sigCell(ev){
  if(ev.signature && /^data:image\/png;base64,/.test(ev.signature)) return '<img src="' + ev.signature + '" alt="' + esc(t('signature_of', { n: ev.name })) + '">';
  if(SENT_BACK.has(ev.action) && ev.comment) return '<span class="sent-back-sig">↩️ ' + esc(t('sent_back_sig', { n: ev.name, d: fmtTime(ev.at) })) + ': ' + esc(ev.comment) + '</span>';
  return '<span class="mute">–</span>';
}
/* ========================================================= REPORT ENTRY */
/* build 4.1: reports in progress. A foreman can keep several reports open through the day (one per place or contractor),
   adding work as it is done; each is saved on the phone with every change, per person and site, through sign-out,
   closing the app and no signal, until it is sent or thrown away. */
const draftsKey = () => 'wf-drafts-v2:' + ((state.me && state.me.id) || '') + ':' + state.siteId;
const dKey = (e) => e.client_id || e.id;
function drafts(){
  const m = store.get(draftsKey(), null);
  if(m) return m;
  const old = store.get('wf-draft-v1:' + state.siteId), out = {};
  if(old && dKey(old)){ old.saved_at = old.saved_at || Date.now(); out[dKey(old)] = old; store.set(draftsKey(), out); }
  store.del('wf-draft-v1:' + state.siteId);
  return out;
}
function dropDraft(e){ if(!e || !dKey(e)) return; const m = drafts(); delete m[dKey(e)]; store.set(draftsKey(), m); }
function draftList(){ return Object.values(drafts()).filter((x) => x && x.site_id === state.siteId).sort((a, b) => (b.saved_at || 0) - (a.saved_at || 0)); }
function draftsHtml(skipId){
  const cur = skipId ? (entry && dKey(entry) === skipId ? entry : drafts()[skipId]) : null, seen = new Set();
  const list = draftList().filter((x) => {
    if(dKey(x) === skipId) return false;
    if(!x.group) return true;
    if((cur && cur.group === x.group) || seen.has(x.group)) return false;
    seen.add(x.group); return true;
  });
  if(!list.length) return '';
  return '<div class="card" id="drafts" style="border-color:var(--brand)"><h2>📝 ' + esc(t('in_progress')) + '</h2>' + list.map((x) => {
    const loc = (state.data.locations || []).find((l) => l.id === x.location_id), grp = groupMembers(x);
    const ag = grp.length > 1 ? { name: grp.map(agName).join(' + ') } : (state.data.agencies || []).find((a) => a.id === x.agency_id);
    const old = x.report_date && x.report_date < todayStr();
    return '<div class="row" style="justify-content:space-between;align-items:center;border-bottom:1px solid var(--line);padding:6px 0"><span>' +
      (x.mode === 'edit' ? '<span class="badge">' + esc(t('edit_report')) + '</span> ' : '') +
      '<b>' + esc(loc ? loc.name : t('no_place_yet')) + '</b>' + (x.floor ? ' ' + esc(x.floor) : '') + (ag ? ' · ' + esc(ag.name) : '') +
      '<br><small class="mute"><span' + (old ? ' class="badge b-warn"' : '') + '>' + esc(fmtDate(x.report_date)) + '</span> · ' +
      esc(t('n_work_lines', { n: grp.reduce((a, y) => a + (y.work || []).length, 0) })) + (x.saved_at ? ' · ' + esc(t('saved_at', { t: new Intl.DateTimeFormat('en-GB', { timeZone: CFG.timeZone || 'Asia/Dubai', hour: '2-digit', minute: '2-digit' }).format(new Date(x.saved_at)) })) : '') + '</small></span>' +
      '<span class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn s" data-dopen="' + esc(dKey(x)) + '">' + esc(t('continue')) + '</button>' +
      '<button class="btn s" data-ddel="' + esc(dKey(x)) + '" aria-label="' + esc(t('throw_away')) + '">🗑</button></span></div>';
  }).join('') + '<p class="hint">' + esc(t('in_progress_help')) + '</p></div>';
}
function bindDrafts(){
  const box = $('#drafts'); if(!box) return;
  box.addEventListener('click', async (ev) => {
    const o = ev.target.closest('[data-dopen]');
    if(o){ const d = drafts()[o.dataset.dopen]; if(d){ if(entry && state.view === 'new') saveDraftIfUsed(); entry = d; if(state.view === 'new') renderEntry(); else go('new'); } return; }
    const x = ev.target.closest('[data-ddel]');
    if(x && await confirmBox(t('throw_away_q'), t('throw_away'))){ const d = drafts()[x.dataset.ddel]; const all = d ? groupMembers(d) : [];
      all.forEach(dropDraft); if(entry && all.some((y) => dKey(y) === dKey(entry))) entry = null; render(); }
  });
}
// a blank report nobody has typed into is not kept as in progress
function saveDraftIfUsed(){ if(entry && (entry.saved_at || Object.keys(entry.labour || {}).length || (entry.work || []).length)) saveDraft(); }
let entry = null;
function blankEntry(){
  const mine = (state.data.locations || []).filter((l) => l.mine);
  const last = store.get('wf-last-entry:' + state.siteId, {});
  return { client_id: uuid(), report_date: todayStr(), shift: 'day', location_id: mine.length === 1 ? mine[0].id : (last.location_id || ''),
    floor: '', agency_id: last.agency_id || '', normal_hours: siteSettings().default_hours || 8, ot_hours: 0, labour: {}, work: [],
    idle: [], equipment: [], remarks: '', photos: [], mode: 'new' };
}
// Drafts and queued reports saved by build 2 had one idle reason: make it an idle line.
function normEntry(e){
  if(!Array.isArray(e.idle)){
    const hrs = (+e.normal_hours || 0) + (+e.ot_hours || 0);
    e.idle = (+e.idle_workers || 0) > 0 ? [{ reason_id: e.idle_reason_id || '', workers: +e.idle_workers, hours: hrs || '', note: e.idle_other || '' }] : [];
  }
  if(!Array.isArray(e.equipment)) e.equipment = [];
  if(!Array.isArray(e.late)){
    e.late = +e.late_workers > 0 && +e.late_hours > 0 ? [{ trade_id: e.late_trade_id || (crewTradeList(e).sort((a, b) => +b[1] - +a[1])[0] || [''])[0], dir: e.late_dir === 'less' ? 'less' : 'more', workers: +e.late_workers, hours: +e.late_hours }] : [];
  }
  delete e.late_workers; delete e.late_hours; delete e.late_dir; delete e.late_trade_id;
  delete e.idle_workers; delete e.idle_reason_id; delete e.idle_other;
  // build 4.6: idle lines carry their trades; typed counts and hours are kept as typed
  e.idle.forEach((x) => { if(!x.trades){ x.trades = x.trade_id ? { [x.trade_id]: +x.workers || 0 } : {}; x.mt = x.trade_id && +x.workers ? { [x.trade_id]: true } : {}; } delete x.trade_id; if(!x.mt) x.mt = {}; });
  if(!e.v46){
    const ids = crewTradeList(e).map((x) => x[0]);
    e.work.forEach((w) => {
      if(!w.trades || typeof w.trades !== 'object') w.trades = {};
      if(!Object.keys(w.trades).length && +w.workers > 0 && ids.length === 1) w.trades = { [ids[0]]: +w.workers };
      w.mt = Object.fromEntries(Object.keys(w.trades).filter((id) => +w.trades[id] > 0).map((id) => [id, true]));
      w.mH = w.hours !== '' && w.hours != null;
    });
    e.v46 = true;
  }
  return e;
}
function saveDraft(){
  if(!entry || !dKey(entry)) return;
  entry.saved_at = Date.now();
  const m = drafts(); m[dKey(entry)] = entry;
  if(entry.group) Object.values(m).forEach((x) => { if(x && x !== entry && x.group === entry.group && dKey(x) !== dKey(entry)){ GROUP_SHARED.forEach((k) => { x[k] = entry[k]; }); x.saved_at = entry.saved_at; } });
  if(!store.set(draftsKey(), m)){ entry.photos = []; m[dKey(entry)] = entry; store.set(draftsKey(), m); toast(t('storage_full')); }
}
/* build 4.3: one form for several contractors (direct, manpower supply, subcontract). Each contractor is a section of
   its own (crew, hours, work, lost time, machines, notes) and is saved as its own report, but the day, shift, place
   and the sender's signature are shared, and one Send sends them all. A section is a draft with the same e.group. */
const GROUP_SHARED = ['site_id', 'report_date', 'shift', 'location_id', 'floor', 'floorNew', 'signature', 'weather'];
function groupMembers(e){
  if(!e) return [];
  if(!e.group) return [e];
  const others = Object.values(drafts()).filter((x) => x && x.group === e.group && dKey(x) !== dKey(e));
  return [e, ...others].sort((a, b) => (a.gpos || 0) - (b.gpos || 0));
}
const agName = (x) => { const a = ((state.data && state.data.agencies) || []).find((y) => y.id === x.agency_id); return a ? a.name : t('no_contractor_yet'); };
const menOf = (x) => Object.values(x.labour || {}).reduce((a, b) => a + (+b || 0), 0);
function drawGroupStrip(){
  const box = $('#eGroupBox'); if(!box || !entry) return;
  const e = entry, list = e.mode === 'new' ? groupMembers(e) : [e];
  if(list.length < 2){ box.innerHTML = ''; return; }
  box.innerHTML = '<div class="card" id="eGroup" style="border-color:var(--brand)"><h2 class="lhead">👷 ' + esc(t('group_title', { n: list.length })) + '</h2>' +
    '<div class="chips" role="tablist">' + list.map((x, i) => '<button type="button" class="chip" role="tab" aria-pressed="' + (x === e) + '" aria-selected="' + (x === e) + '" data-gk="' + esc(dKey(x)) + '">' +
      (i + 1) + '. ' + esc(agName(x)) + ' <span class="num">(' + menOf(x) + ')</span></button>').join('') + '</div>' +
    '<p class="hint" style="margin:6px 0 4px">' + esc(t('group_help', { n: list.length })) + '</p>' +
    '<button type="button" class="btn s" id="eGroupDel">🗑 ' + esc(t('group_remove', { n: agName(e) })) + '</button></div>';
}
function addGroupMember(){
  const e = entry;
  if(!e.group){ e.group = uuid(); e.gpos = 1; }
  const n = Math.max(...groupMembers(e).map((x) => x.gpos || 1)) + 1;
  saveDraft();
  const x = Object.assign(blankEntry(), { group: e.group, gpos: n, agency_id: '', normal_hours: e.normal_hours, ot_hours: e.ot_hours });
  GROUP_SHARED.forEach((k) => { if(e[k] !== undefined) x[k] = e[k]; });
  entry = x; saveDraft(); renderEntry(); scrollTo(0, 0); toast(t('group_added'), 3500);
  const ag = $('#eAg'); if(ag) ag.focus();
}
function bindGroup(){
  const ga = $('#eGroupAdd'); if(ga) ga.addEventListener('click', addGroupMember);
  const box = $('#eGroupBox'); if(!box) return;
  box.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-gk]');
    if(b){ if(b.dataset.gk === dKey(entry)) return; saveDraft(); const d = drafts()[b.dataset.gk]; if(d){ entry = d; renderEntry(); scrollTo(0, 0); } return; }
    if(ev.target.closest('#eGroupDel')){
      const e = entry;
      if(!await confirmBox(t('group_remove_q', { n: agName(e) }), t('remove'))) return;
      const rest = groupMembers(e).filter((x) => x !== e);
      dropDraft(e);
      entry = rest[0];
      if(rest.length === 1){ delete entry.group; delete entry.gpos; }
      saveDraft(); renderEntry(); scrollTo(0, 0);
    }
  });
}
function actById(id){ return (state.data.activities || []).find((a) => a.id === id); }
/* build 4.2: worked longer or shorter, one line per trade: e.late = [{ trade_id, dir: 'more'|'less', workers, hours }].
   Each line's people are paid their own hours at their own trade's rate; the lines are added as extra man-hours,
   never as a longer crew day. Only the longest stay limits how long a work line may be. */
function crewTradeList(e){
  const plant = new Set((state.data.trades || []).filter((x) => x.plant).map((x) => x.id));
  return Object.entries(e.labour || {}).filter(([id, v]) => +v > 0 && !plant.has(id));
}
const lateUsed = (x) => x && (+x.workers > 0 || +x.hours > 0 || x.trade_id);
function lateLines(e){ const l = e.labour || {}; return (e.late || []).filter((x) => +x.workers > 0 && +x.hours > 0 && x.trade_id && +l[x.trade_id] > 0); }
function lateOptions(e, x){
  const tr = (id) => (state.data.trades || []).find((y) => y.id === id) || {};
  const list = crewTradeList(e);
  if(x.trade_id && !list.some(([id]) => id === x.trade_id)) list.push([x.trade_id, 0]);
  return '<option value="">' + esc(list.length ? t('late_pick_trade') : t('late_add_crew_first')) + '</option>' +
    list.map(([id, v]) => '<option value="' + id + '"' + (id === x.trade_id ? ' selected' : '') + '>' + esc(L(tr(id).labels, tr(id).key) + ' (' + v + ')') + '</option>').join('');
}
function drawLate(){
  const box = $('#eLate'); if(!box || !entry) return;
  const e = entry; if(!Array.isArray(e.late)) e.late = [];
  if(!e.late.length) e.late.push({ trade_id: '', dir: 'more', workers: '', hours: '' });
  box.innerHTML = e.late.map((x, i) => '<div class="late-line" data-i="' + i + '">' +
    '<div class="row" style="align-items:flex-end">' +
      '<div class="grow" style="min-width:150px"><label class="f">' + esc(t('late_trade')) + '</label><select data-k="trade_id">' + lateOptions(e, x) + '</select></div>' +
      (e.late.length > 1 ? '<button type="button" class="btn s" data-del aria-label="' + esc(t('remove')) + '">×</button>' : '') + '</div>' +
    '<div class="seg" role="group" style="margin:6px 0">' + [['more', t('late_more')], ['less', t('late_less')]].map(([k, n]) => '<button type="button" data-dir="' + k + '" aria-pressed="' + ((x.dir || 'more') === k) + '">' + esc(n) + '</button>').join('') + '</div>' +
    '<div class="row"><div class="grow"><label class="f">' + esc(t('late_workers')) + '</label><input type="number" inputmode="numeric" min="0" step="1" data-k="workers" value="' + esc(x.workers || '') + '" placeholder="0"></div>' +
      '<div class="grow"><label class="f">' + esc(t('late_hours_each')) + '</label><input type="number" inputmode="decimal" min="0" max="12" step="0.5" data-k="hours" value="' + esc(x.hours || '') + '" placeholder="0"></div></div></div>').join('');
  drawLateSum();
}
// the trade lists follow the crew, without redrawing a list that is open
function refreshLateTrades(){
  const e = entry; if(!e) return;
  $$('#eLate .late-line').forEach((el) => { const sel = $('select', el), x = (e.late || [])[+el.dataset.i]; if(!sel || !x || document.activeElement === sel) return;
    const html = lateOptions(e, x); if(sel.dataset.sig !== html){ sel.innerHTML = html; sel.dataset.sig = html; } });
  drawLateSum();
}
function drawLateSum(){
  const el = $('#eLateSum'); if(!el || !entry) return;
  const tr = (id) => (state.data.trades || []).find((y) => y.id === id) || {};
  const ls = lateLines(entry);
  if(!ls.length){ el.innerHTML = ''; return; }
  const mh = ls.reduce((a, x) => a + (x.dir === 'less' ? -1 : 1) * x.workers * x.hours, 0);
  el.innerHTML = '<b>' + esc(t('late_extra_mh')) + ' <span class="num">' + (mh >= 0 ? '+' : '−') + num(Math.abs(mh), 1) + '</span></b><br><small class="mute">' +
    ls.map((x) => esc(num(+x.workers) + ' ' + L(tr(x.trade_id).labels, tr(x.trade_id).key) + ' ' + (x.dir === 'less' ? '−' : '+') + num(+x.hours, 1) + ' h')).join(' · ') + '</small>';
}
function calcEntry(e){
  const workers = Object.values(e.labour).reduce((a, b) => a + (+b || 0), 0);
  const hrs = (+e.normal_hours || 0) + (+e.ot_hours || 0);
  let earned = 0, spent = 0, onWork = 0, pending = 0, workMh = 0;
  const lines = e.work.map((w) => {
    const a = actById(w.activity_id), rate = a && a.rate ? +a.rate : null, men = +w.workers || 0, q = +w.quantity || 0;
    const h = +w.hours > 0 ? +w.hours : hrs;
    onWork += men; workMh += men * h;
    const target = rate ? men * h * rate : null;
    if(rate && target){ earned += q / rate; spent += men * h; } else if(a) pending++;
    return { a, target, eff: target && q ? q / target : null, h };
  });
  const idleMh = (e.idle || []).reduce((s, x) => s + (+x.workers || 0) * (+x.hours || 0), 0);
  // build 4.0: part of the crew stayed longer; their extra hours are overtime
  // build 4.0: or shorter (joined late, left early): late_dir 'less' makes the hours negative
  const ls = lateLines(e), lateMh = ls.reduce((a, x) => a + (x.dir === 'less' ? -1 : 1) * x.workers * x.hours, 0);
  const lateMax = ls.reduce((a, x) => x.dir === 'less' ? a : Math.max(a, +x.hours), 0);
  const mh = workers * hrs + lateMh;
  // build 4.0: operators, riggers, flagmen and signalmen are plant cost and are not booked on work lines
  const plantIds = new Set((state.data.trades || []).filter((x) => x.plant).map((x) => x.id));
  const plantW = Object.entries(e.labour).reduce((a, [id, v]) => a + (plantIds.has(id) ? (+v || 0) : 0), 0);
  const bookMh = mh - plantW * hrs;
  return { workers, hrs, maxH: hrs + lateMax, lateMh, mh, bookMh, plantW, eff: spent ? earned / spent : null, lines, onWork, pending, workMh, idleMh, gap: Math.round((bookMh - workMh - idleMh) * 10) / 10 };
}
function renderEntry(){
  if(!can('submit') && !(entry && entry.mode === 'edit')){ go('reg'); return; }
  if(!entry || entry.site_id !== state.siteId){ entry = blankEntry(); entry.site_id = state.siteId; }
  normEntry(entry);
  const d = state.data, e = entry, st = siteSettings();
  const mine = d.locations.filter((l) => l.mine || l.id === e.location_id);
  const step = (n, icon, title, help) => '<h2 class="lhead"><span class="stepno">' + n + '</span><span class="pic" aria-hidden="true">' + icon + '</span> ' + esc(title) + helpBtn(help) + '</h2>';
  $('#view').innerHTML =
    '<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:10px">' +
      '<h1 style="font-size:20px">' + esc(e.complete ? t('complete_report') : e.mode === 'edit' ? t('edit_report') : t('new_report')) + '</h1>' +
      (e.mode === 'new' ? '<div class="row"><button class="btn s" id="eCopy">⎘ ' + esc(t('copy_yesterday')) + '</button><button class="btn s" id="eClear">' + esc(t('start_over')) + '</button></div>'
                        : '<button class="btn s" id="eCancel">' + esc(t('cancel_edit')) + '</button>') + '</div>' +
    draftsHtml(dKey(e)) +
    (e.mode === 'new' && e.report_date && e.report_date < todayStr() ? '<div class="card" id="eOldDate" style="border-color:var(--amber)">📅 ' + esc(t('draft_old_date', { d: fmtDate(e.report_date) })) + '</div>' : '') +
    '<div id="eGroupBox"></div>' +
    (e.complete ? '<div class="banner" id="eComplete">✏️ ' + esc(t('completing', { n: e.author_name || '' })) + '</div>' : '') +
    (e.return_comment ? '<div class="card" style="border-color:var(--rose)"><b>' + esc(t('returned_because')) + '</b><p style="margin:4px 0 0">' + esc(e.return_comment) + '</p></div>' : '') +
    '<div class="entry-cols">' +
    '<div class="card c-where">' + step(1, '📍', t('step_where'), 'h_where') +
      '<div class="row" style="margin-bottom:10px">' +
        '<div class="grow"><label class="f" for="eDate">' + esc(t('date')) + '</label><input type="date" id="eDate" value="' + esc(e.report_date) + '" max="' + addDays(todayStr(), 1) + '"></div>' +
        '<div class="grow"><label class="f">' + esc(t('shift')) + '</label><div class="seg" id="eShift" role="group" aria-label="' + esc(t('shift')) + '">' +
          ['day', 'night'].map((s) => '<button type="button" data-v="' + s + '" aria-pressed="' + (e.shift === s) + '">' + (s === 'day' ? '☀️ ' : '🌙 ') + esc(t(s)) + '</button>').join('') + '</div></div></div>' +
      '<div style="margin-bottom:10px"><label class="f">' + esc(t('location')) + '</label>' +
        (mine.length ? '<select id="eLoc" aria-label="' + esc(t('location')) + '"><option value="">' + esc(t('choose_location')) + '</option>' + mine.map((l) => '<option value="' + l.id + '"' + (e.location_id === l.id ? ' selected' : '') + '>' + esc(l.name) + '</option>').join('') + '</select>'
                     : '<p class="err">' + esc(t('no_locations_assigned')) + '</p>') + '</div>' +
      '<div class="row">' +
        '<div class="grow" id="eFloorBox"></div>' +
        '<div class="grow"><label class="f" for="eAg">' + esc(t('agency')) + '</label><select id="eAg"><option value="">' + esc(t('choose')) + '</option>' +
          d.agencies.map((a) => '<option value="' + a.id + '"' + (a.id === e.agency_id ? ' selected' : '') + '>' + esc(a.name) + '</option>').join('') + '</select></div></div>' +
      (e.mode === 'new' ? '<button type="button" class="btn s" id="eGroupAdd" style="margin:2px 0 8px">➕ ' + esc(t('group_add')) + '</button>' : '') +
      '<div id="eWx"></div><div id="eTargets"></div>' +
      '<p class="hint">' + esc(t('reported_by')) + ': <b>' + esc(e.complete ? e.author_name : state.me.full_name) + '</b>' + (e.complete ? '' : ' (' + esc(roleName(state.me.role)) + ')') + '</p></div>' +

    '<div class="card c-labour">' + step(2, '👷', t('step_labour'), 'h_labour') +
      '<div class="row" style="margin-bottom:8px">' +
        '<div class="grow"><label class="f" for="eNh">' + esc(t('normal_hours')) + '</label><input type="number" inputmode="decimal" min="0" max="16" step="0.5" id="eNh" value="' + esc(e.normal_hours) + '"></div>' +
        '<div class="grow"><label class="f" for="eOt">' + esc(t('ot_hours')) + '</label><input type="number" inputmode="decimal" min="0" max="12" step="0.5" id="eOt" value="' + esc(e.ot_hours) + '"></div></div>' +
      '<div id="eBreak"></div>' +
      '<p class="mute" style="margin:0 0 4px">' + esc(t('add_trade_help')) + '</p>' +
      '<div id="eTrades"></div><div class="addtrade"><select id="eAddTrade" aria-label="' + esc(t('add_trade')) + '"></select></div>' +
      // build 4.0: some of the crew worked longer or shorter than the rest. build 4.2: one line per trade, below the crew
      '<details class="late-box" id="eLateBox"' + (lateLines(e).length ? ' open' : '') + '><summary>' + esc(t('late_q')) + '</summary>' +
        '<p class="mute" style="margin:4px 0 6px;font-size:13px">' + esc(t('late_help_42')) + '</p>' +
        '<div id="eLate"></div><button type="button" class="btn s" id="eLateAdd" style="margin:6px 0">+ ' + esc(t('late_add_line')) + '</button><p id="eLateSum" style="margin:4px 0 6px"></p></details></div>' +

    '<div class="card c-work">' + step(3, '🛠️', t('step_work'), 'h_work') + '<p class="mute" style="margin:-4px 0 10px">' + esc(t('work_help')) + '</p>' +
      (siteSettings().plant_team ? '' : '<p class="hint" id="ePlantHint" style="margin-top:-6px">🏗️ ' + esc(t('plant_crew_hint')) + '</p>') +
      '<div id="eWork"></div><button type="button" class="btn ghost" id="eAddWork">+ ' + esc(t('add_activity')) + '</button></div>' +

    '<div class="card c-idle">' + step(4, '⏸️', t('step_idle_b3'), 'h_idle') + '<p class="mute" style="margin:-4px 0 10px">' + esc(t('idle_help')) + '</p>' +
      '<div id="eIdleLines"></div><button type="button" class="btn ghost" id="eAddIdle">+ ' + esc(t('add_idle')) + '</button>' +
      '<div class="crew" id="eCrew" aria-live="polite"></div></div>' +

    '<div class="card c-equip">' + step(5, '🏗️', t('step_equipment'), 'h_equipment') + (siteSettings().plant_team ? '<p class="mute" style="margin:-4px 0 0">' + esc(t('plant_team_logs')) + '</p><div id="eEquip" hidden></div><button type="button" id="eAddEquip" hidden></button></div>' :
      '<p class="mute" style="margin:-4px 0 10px">' + esc(t('equipment_help')) + '</p>' +
      '<div id="eEquip"></div><button type="button" class="btn ghost" id="eAddEquip">+ ' + esc(t('add_equipment')) + '</button></div>') +

    '<div class="card c-notes">' + step(6, '📝', t('step_notes'), 'h_photos') +
      '<label class="f" for="eRem">' + esc(t('remarks')) + (st.idle_remark_pct ? ' <span class="mute">(' + esc(t('remarks_rule', { n: st.idle_remark_pct })) + ')</span>' : '') + '</label><textarea id="eRem" maxlength="1000" placeholder="' + esc(t('remarks_eg')) + '">' + esc(e.remarks) + '</textarea>' + micHtml('eRem') +
      '<label class="f" style="margin-top:10px">' + esc(t('photos_files')) + ' <span class="mute">(' + esc(st.photos_required ? t('required') : t('optional')) + ')</span></label>' +
      '<p class="mute" style="margin:0 0 6px;font-size:13px">' + esc(t('photos_eg')) + '</p>' +
      '<div class="photos" id="ePhotos"></div><div class="files" id="eFiles"></div>' +
      '<div class="row" style="margin-top:8px"><label class="btn s">📷 ' + esc(t('add_photo')) + '<input type="file" accept="image/*" capture="environment" id="ePhotoIn" hidden multiple></label>' +
      '<label class="btn s">📎 ' + esc(t('add_file')) + '<input type="file" accept="' + FILE_TYPES + '" id="eFileIn" hidden multiple></label></div>' +
      '<p class="hint">' + esc(t('files_help', { n: MAX_FILES, mb: MAX_FILE_MB })) + '</p></div>' +
    (e.complete ? '' : entrySignHtml()) +
    '</div>' +
    '<div id="eGaps" aria-live="polite"></div>' +
    '<p class="err" id="eErr" role="alert"></p>' +
    '<div class="sumbar"><div><div class="st" id="eSum"></div><button class="btn p" id="eSubmit">' + esc(e.complete ? t('complete_save') : e.mode === 'edit' ? t('send_changes') : groupMembers(e).length > 1 ? t('group_send', { n: groupMembers(e).length }) : t('submit')) + '</button></div></div>';
  drawGroupStrip(); bindEntry(); drawFloor(); drawWork(); drawIdle(); drawEquip(); drawPhotos(); drawBreak(); updateSum(); drawWeather(); drawEntrySign(); loadEntryTargets();
}
// The floor list of the chosen location, plus "New floor / zone".
function drawFloor(){
  const e = entry, loc = (state.data.locations || []).find((l) => l.id === e.location_id), floors = (loc && loc.floors) || [];
  const isNew = !!e.floor && !floors.some((f) => f.toLowerCase() === e.floor.toLowerCase()) || e.floorNew;
  $('#eFloorBox').innerHTML = '<label class="f" for="eFloorSel">' + esc(t('floor_zone')) + '</label>' +
    '<select id="eFloorSel"><option value="">' + esc(floors.length ? t('choose') : t('no_floors_yet')) + '</option>' +
      floors.map((f) => '<option' + (!isNew && f.toLowerCase() === (e.floor || '').toLowerCase() ? ' selected' : '') + '>' + esc(f) + '</option>').join('') +
      '<option value="__new"' + (isNew ? ' selected' : '') + '>➕ ' + esc(t('new_floor')) + '</option></select>' +
    '<input id="eFloor" maxlength="40" style="margin-top:6px" placeholder="' + esc(t('floor_eg')) + '" value="' + esc(isNew ? e.floor : '') + '"' + (isNew ? '' : ' hidden') + ' aria-label="' + esc(t('new_floor')) + '">';
  $('#eFloorSel').addEventListener('change', (ev) => {
    const v = ev.target.value, inp = $('#eFloor');
    if(v === '__new'){ e.floorNew = true; e.floor = ''; inp.value = ''; inp.hidden = false; inp.focus(); }
    else { e.floorNew = false; e.floor = v; inp.hidden = true; }
    saveDraft();
  });
  $('#eFloor').addEventListener('input', (ev) => { e.floor = ev.target.value; saveDraft(); });
}
function drawBreak(){
  const el = $('#eBreak'); if(!el) return;
  el.innerHTML = middayBreakOn(entry.report_date, siteSettings()) && entry.shift === 'day'
    ? '<div class="banner heat">☀️ <b>' + esc(t('midday_break')) + '</b> ' + esc(t('midday_break_help')) + '</div>' : '';
}
async function drawWeather(){
  const el = $('#eWx'); if(!el) return;
  const e = entry;
  if(e.report_date !== todayStr()){ el.innerHTML = e.weather ? wxHtml(e.weather) : ''; return; }
  const w = await fetchWeather(siteSettings());
  if(!$('#eWx') || entry !== e) return;
  if(w){ e.weather = w; saveDraft(); }
  $('#eWx').innerHTML = e.weather ? wxHtml(e.weather) +
    (['high', 'extreme'].includes(heatLevel(e.weather)) ? '<div class="banner heat">🥵 ' + esc(t('heat_advice_' + heatLevel(e.weather))) + '</div>' : '') : '';
}
/* build 4.6: the form keeps itself in step. Whatever is changed (the crew, a work line, idle time, who stayed
   longer, the hours) every figure that depends on it is worked out again at once:
   - a work line's count of each trade is either typed (w.mt[trade] = true) or automatic: the workers of that trade
     who are on no other line go on the first automatic line;
   - a work line's hours are automatic unless typed (w.mH): the report's hours, less the idle time and plus the extra
     time of the trades on it, shared over their workers, so every paid man-hour is booked exactly once;
   - an idle line covers one or more trades (x.trades = { trade: workers }); a ticked trade is the whole trade unless
     the number is typed (x.mt[trade]). Counts are kept within the crew.
   build 5.3: a typed number is kept as typed (w.tt, x.tt) and a tick as ticked (x.pick), apart from the figure used, so
   clearing a crew box to type a new number, or lowering it for a moment, no longer loses them. People on no work line
   take the idle time first (10 in the crew, 8 working, 2 idle all day = nobody missing). */
function crewMap(e){ return Object.fromEntries(crewTradeList(e).map(([id, v]) => [id, +v || 0])); }
const sumVals = (o) => Object.values(o || {}).reduce((a, b) => a + (+b || 0), 0);
function keepTyped(x){ if(!x.tt) x.tt = {}; Object.keys(x.mt).forEach((id) => { if(x.mt[id] && x.tt[id] == null) x.tt[id] = Math.max(0, parseInt(x.trades[id], 10) || 0); }); }
// a report opened again to be corrected: a number that is just what the form would fill in itself follows the crew again
function followCrew(e, crew){
  Object.keys(crew).forEach((id) => {
    (e.idle || []).forEach((x) => { if(x.mt[id] && x.tt[id] === crew[id]){ delete x.mt[id]; delete x.tt[id]; } });
    const at = e.work.findIndex((w) => w.mt[id] && w.tt[id] > 0);
    if(at < 0 || e.work.reduce((a, w) => a + (w.mt[id] ? w.tt[id] : 0), 0) !== crew[id]) return;
    e.work.forEach((w, i) => { if(i === at){ delete w.mt[id]; delete w.tt[id]; } else if(i < at){ w.mt[id] = true; w.tt[id] = 0; } });
  });
}
// a number typed for one trade on a work line; the number the form would have filled in anyway stays automatic
function typeCount(e, w, id, v){
  delete w.mt[id]; delete w.tt[id]; autoFill(e);
  if((+w.trades[id] || 0) !== v){ w.mt[id] = true; w.tt[id] = v; }
}
function forgetTrade(e, id){
  [...e.work, ...e.idle].forEach((x) => { ['mt', 'tt', 'pick', 'trades'].forEach((k) => { if(x[k]) delete x[k][id]; }); });
  e.late = (e.late || []).filter((x) => x.trade_id !== id);
}
function autoFill(e){
  if(!e || !state.data) return;
  const crew = crewMap(e), ids = Object.keys(crew), hrs = (+e.normal_hours || 0) + (+e.ot_hours || 0);
  (e.idle || []).forEach((x) => {
    if(!x.trades || typeof x.trades !== 'object') x.trades = {};
    if(!x.mt) x.mt = {};
    if(!x.pick) x.pick = Object.fromEntries(Object.keys(x.trades).map((id) => [id, true]));
    keepTyped(x);
    if(ids.length === 1 && !Object.keys(x.pick).length && !x.untick) x.pick[ids[0]] = true;
    x.trades = {};
    ids.forEach((id) => { if(x.pick[id]) x.trades[id] = x.mt[id] ? Math.min(x.tt[id], crew[id]) : crew[id]; });
    x.workers = sumVals(x.trades) || '';
  });
  (e.work || []).forEach((w) => { if(!w.trades || typeof w.trades !== 'object') w.trades = {}; if(!w.mt) w.mt = {}; keepTyped(w); });
  if(e.checkAutoHours) followCrew(e, crew);
  e.work.forEach((w) => { w.trades = {}; });
  ids.forEach((id) => {
    let left = crew[id];
    e.work.forEach((w) => { if(w.mt[id]){ const v = Math.min(w.tt[id], Math.max(0, left)); w.trades[id] = v; left -= v; } });
    let given = false;
    e.work.forEach((w) => { if(!w.mt[id]){ w.trades[id] = given ? 0 : Math.max(0, left); given = true; } });
  });
  e.work.forEach((w) => { Object.keys(w.trades).forEach((id) => { if(!(+w.trades[id] > 0) && !w.mt[id]) delete w.trades[id]; }); w.workers = sumVals(w.trades) || ''; });
  // what the idle, longer and shorter time leaves for the people on the work lines, per trade
  const off = {};
  ids.forEach((id) => {
    const on = e.work.reduce((a, w) => a + (+w.trades[id] || 0), 0), free = Math.max(0, crew[id] - on);
    let more = 0, extra = 0, less = 0, cap = free * hrs;
    const ls = lateLines(e).filter((x) => x.trade_id === id);
    ls.forEach((x) => { if(x.dir !== 'less'){ const k = Math.min(+x.workers, on); more += k * x.hours; extra += (x.workers - k) * x.hours; } });
    cap += free ? extra : 0; if(!free) more += extra;
    const take = (n, h) => { const k = Math.min(Math.min(n, free) * h, cap); cap -= k; less += n * h - k; };
    (e.idle || []).forEach((x) => take(+x.trades[id] || 0, +x.hours || 0));
    ls.forEach((x) => { if(x.dir === 'less') take(+x.workers, +x.hours); });
    off[id] = on ? (more - less) / on : 0;
  });
  e.work.forEach((w) => {
    const n = +w.workers || 0;
    // build 4.6: each trade on the line keeps its own hours (its idle and longer or shorter time spread over that trade only)
    const th = {}; ids.forEach((id) => { if(+w.trades[id] > 0) th[id] = Math.max(0, hrs + off[id]); });
    const auto = n ? Object.entries(th).reduce((a, [id, h]) => a + (+w.trades[id] || 0) * h, 0) / n : hrs;
    w.autoH = Math.round(auto * 10000) / 10000;
    if(e.checkAutoHours && w.mH && Math.abs(+w.hours - w.autoH) < 0.06) w.mH = false;
    if(!w.mH) w.hours = hrs ? w.autoH : '';
    w.th = {}; Object.keys(th).forEach((id) => { w.th[id] = w.mH ? +w.hours || 0 : Math.round(th[id] * 10000) / 10000; });
  });
  delete e.checkAutoHours;
}
const hShow = (h) => h === '' || h == null ? '' : String(Math.round(+h * 100) / 100);
/* build 4.4: with two or more trades in the crew, each work line says how many of each trade worked on it
   (w.trades = { trade_id: workers }); the line's workers are their sum, and each is costed at its own trade's rate. */
const multiTrade = (e) => crewTradeList(e).length > 1;
function lineTradesSum(w){ return Object.values(w.trades || {}).reduce((a, b) => a + (+b || 0), 0); }
function lineTradesHtml(e, w){
  const tr = (id) => (state.data.trades || []).find((y) => y.id === id) || {};
  return '<div class="wtrades"><label class="f">' + esc(t('work_who')) + ' *' + helpBtn('h_auto_split') + '</label><div class="row" style="gap:6px">' +
    crewTradeList(e).map(([id, n]) => '<label class="wt' + ((w.mt || {})[id] ? '' : ' auto') + '" data-wtl="' + id + '"><span>' + esc(L(tr(id).labels, tr(id).key)) + ' <small class="mute" data-of>/' + n + '</small></span>' +
      '<input type="number" inputmode="numeric" min="0" max="' + n + '" data-wt="' + id + '" value="' + esc((w.trades || {})[id] || '') + '" placeholder="0"></label>').join('') + '</div></div>';
}
// build 4.6: put the worked-out figures into the boxes that are on screen, without redrawing (so typing is never lost)
function refreshEntryValues(){
  const e = entry; if(!e) return;
  $$('#eWork .work').forEach((el) => { const w = e.work[+el.dataset.i]; if(!w) return;
    $$('[data-wt]', el).forEach((inp) => { const id = inp.dataset.wt, n = crewMap(e)[id] || 0;
      inp.max = n; const of = inp.closest('.wt') && $('[data-of]', inp.closest('.wt')); if(of) of.textContent = '/' + n;
      inp.closest('.wt').classList.toggle('auto', !(w.mt || {})[id]);
      if(inp !== document.activeElement) inp.value = (w.trades || {})[id] || ''; });
    const wi = $('[data-k=workers]', el); if(wi && wi !== document.activeElement) wi.value = w.workers ?? '';
    const hi = $('[data-k=hours]', el); if(hi && hi !== document.activeElement){ hi.value = hShow(w.hours); hi.classList.toggle('autov', !w.mH); }
    const rs = $('[data-hreset]', el); if(rs) rs.hidden = !w.mH; });
  $$('#eIdleLines .idle-line').forEach((el) => { const x = e.idle[+el.dataset.i]; if(!x) return;
    $$('[data-it]', el).forEach((inp) => { const id = inp.dataset.it; if(inp !== document.activeElement) inp.value = (x.trades || {})[id] ?? '';
      inp.disabled = !(id in (x.trades || {})); inp.max = crewMap(e)[id] || 0; }); });
}
function drawWork(){
  autoFill(entry);
  const e = entry, c = calcEntry(e), multi = multiTrade(e);
  $('#eWork').dataset.sig = crewTradeList(e).map((x) => x[0]).join(',');
  $('#eWork').innerHTML = e.work.map((w, i) => {
    const a = actById(w.activity_id), ln = c.lines[i];
    return '<div class="work" data-i="' + i + '"><div class="row">' +
      '<div style="flex:2 1 190px"><label class="f">' + (a ? picSpan('activity', a.key) : '') + esc(t('activity')) + '</label><select data-k="activity_id"><option value="">' + esc(t('choose')) + '</option>' +
        state.data.activities.map((x) => '<option value="' + x.id + '"' + (x.id === w.activity_id ? ' selected' : '') + '>' + pic('activity', x.key) + ' ' + esc(L(x.labels, x.key)) + ' (' + esc(x.unit) + ')</option>').join('') + '</select></div>' +
      '<div style="flex:1 1 120px"><label class="f">' + esc(t('quantity')) + (a ? ' (' + esc(a.unit) + ')' : '') + '</label><div class="qty"><input type="number" inputmode="decimal" min="0" step="any" data-k="quantity" value="' + esc(w.quantity ?? '') + '">' +
        '<button type="button" class="btn s calc" data-calc aria-label="' + esc(t('calculator')) + '" title="' + esc(t('calculator')) + '">🧮</button></div></div>' +
      '<div style="flex:1 1 80px"><label class="f">' + esc(t('workers_on_it')) + '</label><input type="number" inputmode="numeric" min="0" data-k="workers" value="' + esc(w.workers ?? '') + '"' + (multi ? ' readonly tabindex="-1" class="ro"' : '') + '></div>' +
      '<div style="flex:1 1 96px"><label class="f">' + esc(t('hours_on_it')) + helpBtn('h_auto_hours') + '</label><div class="qty"><input type="number" inputmode="decimal" min="0" step="any" data-k="hours" class="' + (w.mH ? '' : 'autov') + '" value="' + esc(hShow(w.hours)) + '">' +
        '<button type="button" class="btn s" data-hreset title="' + esc(t('hours_auto_again')) + '" aria-label="' + esc(t('hours_auto_again')) + '"' + (w.mH ? '' : ' hidden') + '>↺</button></div></div></div>' +
      (multi ? lineTradesHtml(e, w) : '') +
      '<div class="tgt-line" data-tgt="' + esc(w.activity_id || '') + '"></div>' +
      '<div class="wfoot"><span class="mute" data-live>' + workLine(ln) + '</span>' + linePhotoBtn(a ? 'w:' + a.id : '') + '<button type="button" class="x" data-del>' + esc(t('remove')) + '</button></div></div>';
  }).join('');
  paintEntryTargets();
}
// A camera button on a line: the photo is kept with that activity, idle cause or machine.
function linePhotoBtn(tag){
  if(!tag) return '';
  const n = (entry.photos || []).filter((p) => p && p.tag === tag).length;
  return '<label class="btn s lphoto" title="' + esc(t('line_photo')) + '">📷' + (n ? ' <b class="num">' + n + '</b>' : '') + '<input type="file" accept="image/*" capture="environment" data-tag="' + esc(tag) + '" hidden></label>';
}
async function addLinePhoto(input){
  const f = input.files && input.files[0]; if(!f) return;
  if((entry.photos || []).length >= MAX_FILES){ toast(t('max_photos', { n: MAX_FILES })); input.value = ''; return; }
  try{ const data = await shrinkPhoto(f); entry.photos.push({ photo: true, name: 'photo.jpg', type: 'image/jpeg', size: Math.round(data.length * 0.75), data, tag: input.dataset.tag }); }
  catch(x){ toast(t('photo_failed')); }
  input.value = ''; saveDraft(); drawPhotos(); drawWork(); drawIdle(); drawEquip(); updateSum();
}
document.addEventListener('change', (ev) => { if(state.view === 'new' && ev.target.matches && ev.target.matches('input[type=file][data-tag]')) addLinePhoto(ev.target); });
function tagLabel(tag){
  const [k, id] = String(tag || '').split(':'), d = state.data || {};
  const it = k === 'w' ? (d.activities || []).find((x) => x.id === id) : k === 'i' ? (d.idle_reasons || []).find((x) => x.id === id) : k === 'e' ? (d.equipment || []).find((x) => x.id === id) : null;
  return it ? pic(k === 'w' ? 'activity' : k === 'i' ? 'idle' : 'equipment', it.key) + ' ' + L(it.labels, it.key) : '';
}
function reasonById(id){ return ((state.data && state.data.idle_reasons) || []).find((x) => x.id === id); }
function equipById(id){ return ((state.data && state.data.equipment) || []).find((x) => x.id === id); }
function drawIdle(){
  autoFill(entry);
  const e = entry;
  $('#eIdleLines').dataset.sig = crewTradeList(e).map((x) => x.join(':')).join(',');
  $('#eIdleLines').innerHTML = e.idle.map((x, i) => {
    const r = reasonById(x.reason_id), other = r && r.key === 'other';
    return '<div class="work idle-line" data-i="' + i + '"><div class="lhead">' + picSpan('idle', r && r.key) + '<b>' + esc(r ? L(r.labels, r.key) : t('idle_no_reason')) + '</b></div><div class="row">' +
      // build 4.6: whose time was lost: tick one or more trades; each is the whole trade unless you change the number
      '<div style="flex:1 1 100%"><label class="f">' + esc(t('idle_trades')) + ' *' + helpBtn('h_idle_trades') + '</label>' + idleTradesHtml(e, x) + '</div>' +
      '<div style="flex:1 1 110px"><label class="f">' + esc(t('idle_hours')) + '</label><input type="number" inputmode="decimal" min="0" step="any" data-k="hours" placeholder="' + esc(t('idle_hours_eg')) + '" value="' + esc(x.hours ?? '') + '"></div>' +
      '<div style="flex:2 1 180px"><label class="f">' + esc(other ? t('other_reason') + ' *' : t('idle_note')) + '</label><input maxlength="200" data-k="note" placeholder="' + esc(other ? t('other_reason_eg') : t('idle_note_eg')) + '" value="' + esc(x.note || '') + '"></div></div>' +
      '<div class="wfoot"><span class="mute" data-live>' + idleLine(x) + '</span>' + linePhotoBtn(r ? 'i:' + r.id : '') + '<button type="button" class="x" data-del>' + esc(t('remove')) + '</button></div></div>';
  }).join('');
}
const idleLine = (x) => (+x.workers > 0 && +x.hours > 0) ? esc(t('lost_mh', { n: num(x.workers * x.hours, 1) })) : '';
// build 4.6: the crew's trades for an idle line, as ticks; a ticked trade has its own workers box
function idleTradesHtml(e, x){
  const tr = (id) => (state.data.trades || []).find((y) => y.id === id) || {}, list = crewTradeList(e);
  if(!list.length) return '<p class="mute" style="margin:4px 0">' + esc(t('late_add_crew_first')) + '</p>';
  return '<div class="itrades">' + list.map(([id, v]) => { const on = id in (x.trades || {});
    return '<div class="it' + (on ? ' on' : '') + '"><label class="chk"><input type="checkbox" data-itick="' + id + '"' + (on ? ' checked' : '') + '> ' + esc(L(tr(id).labels, tr(id).key)) + ' <small class="mute">/' + v + '</small></label>' +
      '<input type="number" inputmode="numeric" min="0" max="' + v + '" data-it="' + id + '" aria-label="' + esc(t('idle_workers') + ' · ' + L(tr(id).labels, tr(id).key)) + '" value="' + esc(on ? x.trades[id] : '') + '"' + (on ? '' : ' disabled') + '></div>'; }).join('') + '</div>';
}
function refreshIdleTrades(){
  const e = entry; if(!e) return;
  const sig = crewTradeList(e).map((x) => x.join(':')).join(',');
  const box = $('#eIdleLines'); if(!box) return;
  if(box.dataset.sig !== sig && !box.contains(document.activeElement)){ box.dataset.sig = sig; drawIdle(); }
}
function drawEquip(){
  const e = entry;
  $('#eEquip').innerHTML = e.equipment.map((x, i) => {
    const q = equipById(x.equipment_id);
    return '<div class="work eq-line" data-i="' + i + '"><div class="lhead">' + picSpan('equipment', q && q.key) + '<b>' + esc(q ? L(q.labels, q.key) : '') + '</b></div><div class="row">' +
      '<div style="flex:1 1 70px"><label class="f">' + esc(t('units')) + '</label><input type="number" inputmode="numeric" min="1" max="50" data-k="units" value="' + esc(x.units ?? 1) + '"></div>' +
      '<div style="flex:1 1 90px"><label class="f">' + esc(t('hours_working')) + '</label><input type="number" inputmode="decimal" min="0" max="24" step="0.5" data-k="hours_used" value="' + esc(x.hours_used ?? '') + '"></div>' +
      '<div style="flex:1 1 90px"><label class="f">' + esc(t('hours_standing')) + '</label><input type="number" inputmode="decimal" min="0" max="24" step="0.5" data-k="hours_idle" placeholder="0" value="' + esc(x.hours_idle ?? '') + '"></div></div>' +
      '<div class="wfoot"><span class="mute"></span>' + linePhotoBtn(q ? 'e:' + q.id : '') + '<button type="button" class="x" data-del>' + esc(t('remove')) + '</button></div></div>';
  }).join('');
}
// Big picture tiles to pick an idle cause or a machine (like the permit types).
function pickTiles(title, items, kind, done){
  openModal('<div class="mhead"><h2>' + esc(title) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    '<div class="tiles">' + items.map((x) => '<button type="button" class="tile" data-id="' + x.id + '"><span class="pic" aria-hidden="true">' + pic(kind, x.key) + '</span><span>' + esc(L(x.labels, x.key)) + '</span></button>').join('') + '</div>',
    (box, close) => box.addEventListener('click', (ev) => { const b = ev.target.closest('.tile'); if(!b) return; close(); done(b.dataset.id); }));
}
function crewHtml(c){
  if(!c.workers || !c.hrs || !c.bookMh) return '';
  const w = Math.min(100, 100 * c.workMh / c.bookMh), i = Math.min(100 - w, 100 * c.idleMh / c.bookMh);
  const cls = c.gap < -0.05 ? 'bad' : c.gap > 0.05 ? 'warn' : 'good';
  return '<div class="lhead"><b>' + esc(t('crew_check')) + '</b>' + helpBtn('h_check') + '</div>' +
    '<div class="crewbar" aria-hidden="true"><i class="cw" style="width:' + w.toFixed(1) + '%"></i><i class="ci" style="width:' + i.toFixed(1) + '%"></i></div>' +
    '<p class="crew-' + cls + '">' + (cls === 'good' ? '✓ ' + esc(t('crew_ok')) : cls === 'warn' ? '⚠ ' + esc(t('crew_gap', { n: num(c.gap, 1) })) : '⛔ ' + esc(t('crew_over', { n: num(-c.gap, 1) }))) + '</p>' +
    '<p class="legend"><span class="sw cw"></span>' + esc(t('on_work_mh', { n: num(c.workMh, 1) })) + ' <span class="sw ci"></span>' + esc(t('idle_mh', { n: num(c.idleMh, 1) })) + ' <span class="sw"></span>' + esc(t('total_mh', { n: num(c.bookMh, 1) })) + '</p>' +
    (c.plantW ? '<p class="hint" style="margin:2px 0 0">🏗️ ' + esc(t('crew_plant_out', { n: num(c.plantW) })) + '</p>' : '');
}
const seesNorms = () => can('verify') || can('approve') || can('loc_dashboard') || can('exec_dashboard') || can('set_norms') || isAdmin();
function workLine(ln){
  if(!ln || !ln.a) return '';
  if(!seesNorms()) return ln.target == null ? '' : effBadge(ln.eff);
  if(ln.target == null) return '<span class="badge b-none">' + esc(t('norm_pending')) + '</span>';
  return esc(t('target')) + ' <b class="num">' + num(ln.target, 1) + '</b> ' + esc(ln.a.unit) + ' · ' + effBadge(ln.eff);
}
// entry.photos holds shrunk camera photos (data URL strings) and files ({name, type, size, data}).
function drawPhotos(){
  const all = entry.photos || [], isPh = (p) => typeof p === 'string' || (p && p.photo);
  $('#ePhotos').innerHTML = all.map((p, i) => isPh(p) ? '<div class="ph"><img src="' + (typeof p === 'string' ? p : p.data) + '" alt="' + esc(t('photo')) + ' ' + (i + 1) + '">' + (p.tag ? '<small>' + esc(tagLabel(p.tag)) + '</small>' : '') + '<button type="button" data-i="' + i + '" aria-label="' + esc(t('remove')) + '">×</button></div>' : '').join('');
  $('#eFiles').innerHTML = all.map((p, i) => isPh(p) ? '' : '<div class="file"><span class="fi" aria-hidden="true">' + fileIcon(p.type, p.name) + '</span><span class="fn">' + esc(p.name) + '</span><span class="mute">' + esc(fileSize(p.size)) + '</span><button type="button" class="x" data-i="' + i + '" aria-label="' + esc(t('remove')) + ' ' + esc(p.name) + '">×</button></div>').join('');
}
function updateSum(){
  autoFill(entry);
  refreshLateTrades(); refreshIdleTrades();
  { const ew = $('#eWork'); if(ew && entry && ew.dataset.sig !== crewTradeList(entry).map((x) => x[0]).join(',') && !ew.contains(document.activeElement)) drawWork(); }
  refreshEntryValues();
  { const tab = entry && $('#eGroup [data-gk="' + dKey(entry) + '"] .num'); if(tab) tab.textContent = '(' + menOf(entry) + ')'; }
  const c = calcEntry(entry), gaps = entryGaps(entry), waits = gaps.some((g) => !SOFT_GAPS.has(g.code));
  drawGaps();
  $('#eSum').innerHTML = '<b class="num">' + num(c.workers) + '</b> ' + esc(t('workers')) + ' · <b class="num">' + num(c.mh, 1) + '</b> ' + esc(t('manhrs')) + '<br>' +
    (c.eff != null && !waits ? effBadge(c.eff) : c.eff != null ? '<span class="mute">' + esc(t('eff_waits')) + '</span>' : '<span class="mute">' + esc(entry.work.length ? (c.pending ? t('norm_pending') : t('enter_quantities')) : t('no_work_yet')) + '</span>');
  $$('#eWork .work').forEach((el, i) => { const live = $('[data-live]', el); if(live) live.innerHTML = workLine(c.lines[i]); });
  $$('#eIdleLines .work').forEach((el, i) => { const live = $('[data-live]', el); if(live && entry.idle[i]) live.innerHTML = idleLine(entry.idle[i]); });
  const cr = $('#eCrew'); if(cr) cr.innerHTML = crewHtml(c);
}
function bindEntry(){
  const e = entry, d = state.data;
  const changed = () => { saveDraft(); updateSum(); };
  $('#eDate').addEventListener('change', (ev) => { e.report_date = ev.target.value; if(e.report_date !== todayStr()) e.weather = null; drawBreak(); drawWeather(); changed(); loadEntryTargets(); });
  $('#eShift').addEventListener('click', (ev) => { const b = ev.target.closest('[data-v]'); if(!b) return; e.shift = b.dataset.v; $$('#eShift button').forEach((x) => x.setAttribute('aria-pressed', x === b)); drawBreak(); changed(); });
  const loc = $('#eLoc'); if(loc) loc.addEventListener('change', (ev) => { e.location_id = ev.target.value; e.floor = ''; e.floorNew = false; drawFloor(); changed(); loadEntryTargets(); });
  $('#eAg').addEventListener('change', (ev) => { e.agency_id = ev.target.value; saveDraft(); drawGroupStrip(); });
  $('#eNh').addEventListener('input', (ev) => { e.normal_hours = ev.target.value; changed(); });
  $('#eOt').addEventListener('input', (ev) => { e.ot_hours = ev.target.value; changed(); });
  $('#eNh').addEventListener('change', () => { drawWork(); drawIdle(); updateSum(); });
  $('#eOt').addEventListener('change', () => { drawWork(); drawIdle(); updateSum(); });
  const lineAt = (ev) => { const el = ev.target.closest('.late-line'); return el ? e.late[+el.dataset.i] : null; };
  $('#eLate').addEventListener('change', (ev) => { const x = lineAt(ev); if(x && ev.target.dataset.k === 'trade_id'){ x.trade_id = ev.target.value; changed(); } });
  $('#eLate').addEventListener('input', (ev) => { const x = lineAt(ev), k = ev.target.dataset.k; if(x && (k === 'workers' || k === 'hours')){ x[k] = ev.target.value; changed(); } });
  $('#eLate').addEventListener('click', (ev) => {
    const d = ev.target.closest('[data-dir]'), x = lineAt(ev);
    if(d && x){ x.dir = d.dataset.dir; $$('[data-dir]', d.parentNode).forEach((y) => y.setAttribute('aria-pressed', y === d)); changed(); drawWork(); drawIdle(); return; }
    if(ev.target.closest('[data-del]') && x){ e.late.splice(e.late.indexOf(x), 1); drawLate(); changed(); drawWork(); drawIdle(); }
  });
  $('#eLateAdd').addEventListener('click', () => { e.late.push({ trade_id: '', dir: 'more', workers: '', hours: '' }); drawLate(); saveDraft(); const ss = $$('#eLate select'); if(ss.length) ss[ss.length - 1].focus(); });
  drawLate();
  // build 3.6: only the trades on site today are listed; "+ Add trade" adds the next one. The trades used
  // last time come back on their own, empty, so a foreman's usual crew is one tap each.
  const tkey = 'wf-trades:' + state.me.id + ':' + state.siteId;
  const plantOn = !!siteSettings().plant_team, crewTrades = d.trades.filter((x) => !(plantOn && x.plant));
  const shown = new Set([...store.get(tkey, []), ...Object.keys(e.labour).filter((k) => +e.labour[k] > 0)].filter((id) => crewTrades.some((x) => x.id === id)));
  const drawTrades = () => {
    const list = crewTrades.filter((tr) => shown.has(tr.id));
    $('#eTrades').innerHTML = list.map((tr) => { const v = +e.labour[tr.id] || 0, nm = L(tr.labels, tr.key);
      return '<div class="tr' + (v ? ' on' : '') + '"><span class="tn">' + picSpan('trade', tr.key) + esc(nm) + '</span><div class="step" data-trade="' + tr.id + '">' +
        '<button type="button" data-d="-1" aria-label="' + esc(t('less')) + ' ' + esc(nm) + '">−</button>' +
        '<input inputmode="numeric" pattern="[0-9]*" aria-label="' + esc(nm) + '" value="' + (v || '') + '" placeholder="0">' +
        '<button type="button" data-d="1" aria-label="' + esc(t('more')) + ' ' + esc(nm) + '">+</button></div>' +
        '<button type="button" class="trx" data-rmtrade="' + tr.id + '" aria-label="' + esc(t('remove')) + ' ' + esc(nm) + '">×</button></div>'; }).join('') ||
      '<p class="mute" style="margin:4px 0">' + esc(t('no_trades_yet')) + '</p>';
    const rest = crewTrades.filter((tr) => !shown.has(tr.id));
    $('#eAddTrade').innerHTML = '<option value="">+ ' + esc(t('add_trade')) + '</option>' + rest.map((tr) => '<option value="' + tr.id + '">' + esc(L(tr.labels, tr.key)) + '</option>').join('');
    $('#eAddTrade').parentNode.hidden = !rest.length;
  };
  const rememberTrades = () => { const used = Object.keys(e.labour).filter((k) => +e.labour[k] > 0); if(used.length) store.set(tkey, used); };
  drawTrades();
  $('#eAddTrade').addEventListener('change', (ev) => {
    const id = ev.target.value; if(!id) return;
    shown.add(id); drawTrades();
    const inp = $('#eTrades [data-trade="' + id + '"] input'); if(inp) inp.focus();
  });
  $('#eTrades').addEventListener('click', (ev) => {
    const x = ev.target.closest('[data-rmtrade]');
    if(x){ const id = x.dataset.rmtrade; shown.delete(id); delete e.labour[id]; forgetTrade(e, id); drawTrades(); rememberTrades(); changed(); drawLate(); return; }
    const b = ev.target.closest('button[data-d]'); if(!b) return;
    const st = b.closest('[data-trade]'), inp = $('input', st), v = Math.max(0, (+inp.value || 0) + (+b.dataset.d));
    inp.value = v || ''; e.labour[st.dataset.trade] = v; st.closest('.tr').classList.toggle('on', v > 0); rememberTrades(); changed();
  });
  $('#eTrades').addEventListener('input', (ev) => {
    const st = ev.target.closest('[data-trade]'); if(!st) return;
    const v = Math.max(0, parseInt(ev.target.value, 10) || 0); e.labour[st.dataset.trade] = v; st.closest('.tr').classList.toggle('on', v > 0); rememberTrades(); changed();
  });
  $('#eAddWork').addEventListener('click', () => { e.work.push({ activity_id: '', quantity: '', workers: '', hours: '', trades: {}, mt: {} }); saveDraft(); drawWork(); updateSum(); const sel = $$('#eWork select'); if(sel.length) sel[sel.length - 1].focus(); });
  $('#eWork').addEventListener('input', (ev) => {
    if(ev.target.matches('input[type=file]')) return;
    const box = ev.target.closest('[data-i]'); if(!box) return;
    const w = e.work[+box.dataset.i];
    if(ev.target.dataset.wt){ const id = ev.target.dataset.wt;
      typeCount(e, w, id, Math.max(0, parseInt(ev.target.value, 10) || 0)); changed(); return; }
    const k = ev.target.dataset.k; if(!k) return;
    if(k === 'workers'){ const ids = Object.keys(crewMap(e)); if(ids.length === 1) typeCount(e, w, ids[0], Math.max(0, parseInt(ev.target.value, 10) || 0)); else w.workers = ev.target.value; changed(); return; }
    if(k === 'hours'){ w.hours = ev.target.value; w.mH = ev.target.value !== ''; const rs = $('[data-hreset]', box); if(rs) rs.hidden = !w.mH; ev.target.classList.toggle('autov', !w.mH); changed(); return; }
    w[k] = ev.target.value;
    if(k === 'activity_id') drawWork();
    changed();
  });
  $('#eWork').addEventListener('click', (ev) => {
    const hr = ev.target.closest('[data-hreset]');
    if(hr){ const w = e.work[+hr.closest('[data-i]').dataset.i]; w.mH = false; changed(); return; }
    const cb = ev.target.closest('[data-calc]');
    if(cb){ const i = +cb.closest('[data-i]').dataset.i, w = e.work[i], a = actById(w.activity_id);
      openCalc(a && a.unit, w.quantity, (v) => { w.quantity = v; saveDraft(); drawWork(); updateSum(); }); return; }
    const b = ev.target.closest('[data-del]'); if(!b) return; e.work.splice(+b.closest('[data-i]').dataset.i, 1); saveDraft(); drawWork(); updateSum(); });
  // build 5.3: once a box is left it shows the number the report uses (12 typed for a crew of 10 becomes 10)
  ['#eWork', '#eIdleLines'].forEach((k) => $(k).addEventListener('focusout', () => setTimeout(() => { if(entry === e && $('#eWork')) refreshEntryValues(); }, 0)));
  // idle lines and machines. build 5.1: rework is not idle time: the engineer marks it when he checks the report
  $('#eAddIdle').addEventListener('click', () => pickTiles(t('pick_idle'), state.data.idle_reasons.filter((x) => x.key !== 'rework'), 'idle', (id) => {
    e.idle.push({ reason_id: id, workers: '', hours: '', note: '', trades: {}, mt: {} }); saveDraft(); drawIdle(); updateSum();
    const ins = $$('#eIdleLines [data-k=hours]'); if(ins.length) ins[ins.length - 1].focus(); }));
  $('#eAddEquip').addEventListener('click', () => pickTiles(t('pick_equipment'), state.data.equipment || [], 'equipment', (id) => {
    e.equipment.push({ equipment_id: id, units: 1, hours_used: '', hours_idle: '' }); saveDraft(); drawEquip();
    const ins = $$('#eEquip [data-k=hours_used]'); if(ins.length) ins[ins.length - 1].focus(); }));
  const lineInput = (list, redraw) => (ev) => {
    if(ev.target.matches('input[type=file][data-tag]')) return;
    const box = ev.target.closest('[data-i]'), k = ev.target.dataset.k; if(!box || !k) return;
    list()[+box.dataset.i][k] = ev.target.value; saveDraft(); updateSum();
  };
  const lineDel = (list, redraw) => (ev) => { const b = ev.target.closest('[data-del]'); if(!b) return; list().splice(+b.closest('[data-i]').dataset.i, 1); saveDraft(); redraw(); updateSum(); };
  $('#eIdleLines').addEventListener('input', (ev) => {
    const box = ev.target.closest('[data-i]'); if(!box) return; const x = e.idle[+box.dataset.i]; if(!x) return;
    if(ev.target.dataset.itick){ const id = ev.target.dataset.itick;
      if(ev.target.checked){ x.pick[id] = true; delete x.mt[id]; delete x.tt[id]; delete x.untick; }
      else { delete x.pick[id]; delete x.mt[id]; delete x.tt[id]; if(!Object.keys(x.pick).length) x.untick = true; }
      ev.target.closest('.it').classList.toggle('on', ev.target.checked); saveDraft(); updateSum(); return; }
    if(ev.target.dataset.it){ const id = ev.target.dataset.it;
      const v = Math.max(0, parseInt(ev.target.value, 10) || 0); if(v === crewMap(e)[id]){ delete x.mt[id]; delete x.tt[id]; } else { x.mt[id] = true; x.tt[id] = v; } saveDraft(); updateSum(); return; }
    lineInput(() => e.idle)(ev);
  });
  $('#eIdleLines').addEventListener('click', lineDel(() => e.idle, drawIdle));
  $('#eEquip').addEventListener('input', lineInput(() => e.equipment));
  $('#eEquip').addEventListener('click', lineDel(() => e.equipment, drawEquip));

  $('#eRem').addEventListener('input', (ev) => { e.remarks = ev.target.value; saveDraft(); drawGaps(); });
  $('#ePhotoIn').addEventListener('change', async (ev) => {
    for(const f of ev.target.files){ if((e.photos || []).length >= MAX_FILES){ toast(t('max_photos', { n: MAX_FILES })); break; } try{ e.photos.push(await shrinkPhoto(f)); }catch(x){ toast(t('photo_failed')); } }
    ev.target.value = ''; saveDraft(); drawPhotos();
  });
  $('#eFileIn').addEventListener('change', async (ev) => {
    for(const f of ev.target.files){
      if((e.photos || []).length >= MAX_FILES){ toast(t('max_photos', { n: MAX_FILES })); break; }
      if(f.size > MAX_FILE_MB * 1048576){ toast(t('e_FILE_TOO_BIG')); continue; }
      if(/^image\//.test(f.type) && !/heic/i.test(f.type)){ try{ e.photos.push(await shrinkPhoto(f)); }catch(x){ toast(t('photo_failed')); } continue; }
      if(!fileExt(f.name, f.type)){ toast(t('e_BAD_PATH')); continue; }
      try{ e.photos.push({ name: f.name.slice(0, 120), type: f.type || '', size: f.size, data: await readAsDataUrl(f) }); }catch(x){ toast(t('photo_failed')); }
    }
    ev.target.value = ''; saveDraft(); drawPhotos();
  });
  const delFile = (ev) => { const b = ev.target.closest('[data-i]'); if(!b) return; e.photos.splice(+b.dataset.i, 1); saveDraft(); drawPhotos(); };
  $('#ePhotos').addEventListener('click', delFile); $('#eFiles').addEventListener('click', delFile);
  const copy = $('#eCopy'); if(copy) copy.addEventListener('click', copyYesterday);
  const clr = $('#eClear'); if(clr) clr.addEventListener('click', async () => { if(await confirmBox(t('start_over_q'), t('start_over'))){ groupMembers(entry).forEach(dropDraft); entry = blankEntry(); entry.site_id = state.siteId; renderEntry(); } });
  const cancel = $('#eCancel'); if(cancel) cancel.addEventListener('click', () => { dropDraft(entry); entry = null; go('reg'); });
  bindDrafts(); bindGroup();
  $('#eSubmit').addEventListener('click', submitEntry);
}
async function copyYesterday(){
  try{
    const r = await rpc('my_last_report', { p_site: state.siteId, p_location: entry.location_id || null });
    if(!r){ toast(t('nothing_to_copy')); return; }
    const p = r.report, keep = entry.group ? { client_id: entry.client_id, group: entry.group, gpos: entry.gpos } : {};
    entry = Object.assign(blankEntry(), keep, { location_id: p.location_id, floor: p.floor, agency_id: p.agency_id || '', shift: p.shift,
      normal_hours: p.normal_hours, ot_hours: p.ot_hours, site_id: state.siteId,
      labour: Object.fromEntries(r.labour.map((l) => [l.trade_id, l.workers])),
      work: r.work.map((w) => ({ activity_id: w.activity_id, quantity: '', workers: '', hours: '', trades: {}, mt: {} })), v46: true,
      equipment: (r.equipment || []).map((q) => ({ equipment_id: q.equipment_id, units: q.units, hours_used: q.hours_used, hours_idle: '' })) });
    if(keep.group) entry.agency_id = p.agency_id && !groupMembers(entry).some((x) => x !== entry && x.agency_id === p.agency_id) ? p.agency_id : '';
    saveDraft(); renderEntry(); toast(t('copied_from', { d: fmtDate(p.report_date) }));
  }catch(e){ toast(errText(e)); }
}
/* build 4.8: a foreman can always send. entryGaps lists what is missing or does not add up (the database works out the
   same list); it is shown above Send, and the engineer completes it before he approves. The full checks still stop a
   report nobody else would complete: the engineer's or manager's own, and one an engineer is completing. */
const SOFT_GAPS = new Set(['photo', 'remark', 'idle_other']);   // these do not touch the figures
const strictEntry = (e) => !!e.complete || can('manager_report') || can('area_report');
function entryGaps(e){
  autoFill(e);
  const c = calcEntry(e), out = [], crew = Object.fromEntries(crewTradeList(e)), ls = lateLines(e);
  const add = (code, err, x) => out.push(Object.assign({ code, err }, x));
  // who worked longer or shorter
  const per = {}, late = (e.late || []).filter(lateUsed);
  late.forEach((x) => { per[x.trade_id] = (per[x.trade_id] || 0) + (+x.workers || 0); });
  const badLate = late.some((x) => { const h = (x.dir === 'less' ? -1 : 1) * +x.hours;
    return !x.trade_id || !(+crew[x.trade_id] > 0) || !(+x.workers >= 1) || !(+x.hours >= 0.5) || +x.hours > 12 || c.hrs + h > 24 || c.hrs + h < 0.5; }) || Object.entries(per).some(([id, n]) => n > +crew[id]);
  const dayMax = badLate ? c.hrs : c.maxH;   // a wrong longer line is not counted
  e.work.forEach((w, i) => {
    if(!w.activity_id) return;
    const x = { activity_id: w.activity_id, line: i + 1 };
    if(!(+w.quantity > 0)) add('quantity', t('e_WORK_LINE_INCOMPLETE'), x);
    if(!(+w.workers > 0)) add('workers', t('e_WORK_LINE_INCOMPLETE'), x);
    else if(w.hours !== '' && w.hours != null && (+w.hours < 0.5 || +w.hours > dayMax)) add('hours', t('e_WORK_HOURS'), x);
    if(+w.workers > 0 && multiTrade(e) && (lineTradesSum(w) !== +w.workers || Object.entries(w.trades || {}).some(([id, n]) => +n > 0 && !(+n <= +crew[id])))) add('trades', t('e_WORK_TRADES'), x);
  });
  if(badLate) add('late', t('e_BAD_LATE'));
  e.idle.forEach((x, i) => {
    if(!Object.values(x.trades || {}).some((n) => +n > 0)) add('idle', t('e_IDLE_TRADE'), { line: i + 1, reason_id: x.reason_id });
    else if(!(+x.hours >= 0.25) || +x.hours > dayMax) add('idle', t('e_IDLE_LINE_INCOMPLETE'), { line: i + 1, reason_id: x.reason_id });
  });
  // the sums, once every line is right by itself
  if(!out.some((g) => g.code !== 'quantity')){
    const over = multiTrade(e) && Object.keys(crew).some((id) => {
      const mh = e.work.reduce((a, w) => a + (+(w.trades || {})[id] || 0) * ((w.th || {})[id] != null ? +w.th[id] : +w.hours > 0 ? +w.hours : c.hrs), 0)
        + e.idle.reduce((a, x) => a + (+(x.trades || {})[id] || 0) * (+x.hours || 0), 0);
      return mh > +crew[id] * c.hrs + ls.filter((x) => x.trade_id === id).reduce((a, x) => a + (x.dir === 'less' ? -1 : 1) * x.workers * x.hours, 0) + 0.01;
    });
    if(c.workMh + c.idleMh > c.mh + 0.01) add('hours_over', t(c.workMh > c.mh + 0.01 ? 'e_TOO_MANY_ON_WORK' : 'e_TOO_MANY_HOURS'), { n: num(c.workMh + c.idleMh - c.mh, 1) });
    else if(over) add('trade_hours', t('e_WORK_TRADES_HOURS'));
    else if(c.gap > 0.05) add('hours_short', t('e_UNBOOKED_HOURS_N', { n: num(c.gap, 1) }), { n: num(c.gap, 1) });
  }
  if(e.idle.some((x) => { const r = reasonById(x.reason_id); return r && r.key === 'other' && (x.note || '').trim().length < 3; })) add('idle_other', t('e_IDLE_OTHER_NEEDED'));
  if(e.equipment.some((x) => (+x.hours_used || 0) + (+x.hours_idle || 0) > 24 || !(+x.units >= 1) || +x.units > 50)) add('equip', t('e_EQUIP_HOURS'));
  const st = siteSettings();
  if(st.idle_remark_pct && c.mh && c.idleMh * 100 / c.mh > st.idle_remark_pct && (e.remarks || '').trim().length < 3) add('remark', t('e_REMARKS_NEEDED_IDLE'));
  if(st.photos_required && !(e.photos || []).length && !e.has_files) add('photo', t('e_PHOTO_NEEDED'));
  return out;
}
// One gap in words, for the form, the report and the follow-up list.
function gapText(g){
  const a = g.activity_id && actById(g.activity_id), r = g.reason_id && reasonById(g.reason_id);
  return t('gap_' + g.code, { a: a ? L(a.labels, a.key) : t('activity'), n: g.n == null ? '' : num(g.n, 1) }) + (g.code === 'idle' && r ? ' (' + L(r.labels, r.key) + ')' : '');
}
const gapList = (gaps) => '<ul class="gaps">' + [...new Set(gaps.map(gapText))].map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>';
function drawGaps(){
  const el = $('#eGaps'); if(!el || !entry) return;
  const e = entry, group = e.mode === 'new' ? groupMembers(e) : [e];
  const list = group.filter((x) => menOf(x) > 0).map((x) => [x, entryGaps(x)]).filter(([, g]) => g.length);
  if(!list.length){ el.innerHTML = ''; return; }
  const strict = strictEntry(e);
  el.innerHTML = '<div class="banner" id="eGapBox"><b>' + (strict ? '✏️ ' + esc(t('gaps_strict')) : '✓ ' + esc(t('gaps_can_send'))) + '</b>' + (strict ? '' : '<br>' + esc(t('gaps_engineer'))) +
    list.map(([x, g]) => (group.length > 1 ? '<p style="margin:6px 0 0"><b>' + esc(agName(x)) + '</b></p>' : '') + gapList(g)).join('') + '</div>';
}
// What stops a report from being sent at all.
function entryProblems(e){
  autoFill(e);
  const c = calcEntry(e);
  if(!e.location_id) return t('v_location');
  if(!e.report_date) return t('v_date');
  if(c.hrs <= 0) return t('v_hours');
  if(c.workers < 1) return t('e_NO_WORKERS');
  if(e.work.some((w) => !w.activity_id)) return t('v_activity');
  if(strictEntry(e)){ const g = entryGaps(e)[0]; if(g) return g.err; }
  if(!e.complete && !e.signature) return t('v_sign');
  return '';
}
function entryPayload(e){
  autoFill(e);
  const p = { client_id: e.client_id, id: e.id, site_id: state.siteId, report_date: e.report_date, shift: e.shift, location_id: e.location_id,
    floor: (e.floor || '').trim(), agency_id: e.agency_id || null, normal_hours: +e.normal_hours || 0, ot_hours: +e.ot_hours || 0,
    complete: e.complete ? true : undefined,
    late: (e.late || []).filter(lateUsed).map((x) => ({ trade_id: x.trade_id || null, workers: Math.trunc(+x.workers) || 0, hours: (x.dir === 'less' ? -1 : 1) * (+x.hours || 0) })),
    remarks: e.remarks || '', attachments: (e.photos || []).length, signature: e.signature || '',
    labour: Object.entries(e.labour).filter(([, v]) => +v > 0).map(([trade_id, workers]) => ({ trade_id, workers: +workers })),
    work: e.work.map((w) => { const crew = Object.fromEntries(crewTradeList(e)), multi = Object.keys(crew).length > 1;
      return { activity_id: w.activity_id, quantity: +w.quantity > 0 ? +w.quantity : null, workers: Math.trunc(+w.workers) || 0, hours: +w.hours > 0 ? Math.round(+w.hours * 10000) / 10000 : null,
        trades: multi ? Object.entries(w.trades || {}).filter(([id, n]) => +n > 0 && crew[id]).map(([trade_id, n]) => ({ trade_id, workers: +n, hours: (w.th || {})[trade_id] != null ? w.th[trade_id] : undefined })) : [] }; }),
    // build 4.6: one idle line for several trades goes as one line per trade (same cause, hours and note)
    idle: e.idle.flatMap((x) => { const l = Object.entries(x.trades || {}).filter(([, n]) => +n > 0), base = { reason_id: x.reason_id || null, hours: Math.round((+x.hours || 0) * 100) / 100, note: (x.note || '').trim() };
      return l.length ? l.map(([trade_id, n]) => Object.assign({ trade_id, workers: +n }, base)) : [Object.assign({ trade_id: null, workers: 0 }, base)]; }),   // build 4.8: no trade picked yet: still sent
    equipment: e.equipment.map((x) => ({ equipment_id: x.equipment_id, units: Math.trunc(+x.units) || 1, hours_used: +x.hours_used || 0, hours_idle: +x.hours_idle || 0 })) };
  // build 3.7: the plant team counts plant trades and machines on this site
  if(siteSettings().plant_team){ const pt = new Set((state.data.trades || []).filter((x) => x.plant).map((x) => x.id)); p.labour = p.labour.filter((l) => !pt.has(l.trade_id)); p.equipment = []; }
  if(e.weather) p.weather = e.weather;
  return p;
}
function showEntryProblem(e, problem, prefix){
  const err = $('#eErr'); err.textContent = (prefix ? prefix + ' ' : '') + problem;
  (problem === t('v_sign') && $('.c-sign') ? $('.c-sign') : strictEntry(e) && calcEntry(e).gap > 0.05 && $('#eCrew') ? $('#eCrew') : err).scrollIntoView({ block: 'center' });
}
async function submitEntry(){
  const e = entry, err = $('#eErr'); err.textContent = '';
  // build 4.3: every contractor on the form is checked first; nothing is sent until all are right
  const group = e.mode === 'new' ? groupMembers(e) : [e];
  if(group.length > 1){
    group.forEach((x) => { x.signature = e.signature; });
    const ags = group.map((x) => x.agency_id || '');
    if(ags.some((a) => !a) || new Set(ags).size !== ags.length){
      const bad = group.find((x, i) => !x.agency_id || ags.indexOf(x.agency_id) !== i);
      if(bad !== e){ saveDraft(); entry = bad; renderEntry(); }
      showEntryProblem(entry, t('e_GROUP_AGENCY')); const ag = $('#eAg'); if(ag) ag.scrollIntoView({ block: 'center' }); return;
    }
    for(const x of group){
      const pr = entryProblems(x);
      if(pr){ if(x !== e){ saveDraft(); entry = x; renderEntry(); } showEntryProblem(x, pr, t('group_problem', { n: agName(x) })); return; }
    }
  } else {
    const problem = entryProblems(e);
    if(problem){ showEntryProblem(e, problem); return; }
  }
  const btn = $('#eSubmit'); btn.disabled = true;
  const payload = entryPayload(e);
  try{
    if(state.online){
      try{
        const others = await rpc('same_place_reports', { p_location: e.location_id, p_date: e.report_date, p_shift: e.shift, p_floor: payload.floor, p_exclude: e.client_id });
        if(others && others.length){
          const mineActs = new Set(group.flatMap((x) => x.work.map((w) => w.activity_id)));
          const same = others.filter((o) => (o.activity_ids || []).some((a) => mineActs.has(a)));
          const actNames = [...new Set(same.flatMap((o) => o.activity_ids.filter((a) => mineActs.has(a))))].map((a) => { const x = actById(a); return x ? L(x.labels, x.key) : ''; }).filter(Boolean).join(', ');
          const names = (same.length ? same : others).map((o) => o.author_name + (o.agency ? ' · ' + o.agency : '') + ' (' + o.workers + ')').join(', ');
          if(!await confirmBox(same.length ? t('dup_work_warning', { names, acts: actNames }) : t('dup_warning', { names }), t('send_anyway'))){ btn.disabled = false; return; }
        }
      }catch(x){ /* the warning is a help only */ }
    }
    // one report per contractor, sent one after the other; a section is taken off the form once it is sent
    const codes = []; let allSent = true, cur = null, left = 0, doneId = null;
    for(const x of group){
      cur = x;
      const pl = x === e ? payload : entryPayload(x);
      let sent = false;
      if(state.online){
        try{
          const res = await rpc('save_report', { p: pl }); if(res.report_code) codes.push(res.report_code); left += (res.gaps || []).length; if(x.complete) doneId = res.id;
          try{ await uploadPhotos(res.id, state.siteId, x.photos || []); }catch(y){ toast(t('photos_later')); }
          sent = true;
        }catch(y){
          if(errText(y) !== t('e_OFFLINE')) throw y;
        }
      }
      if(!sent){ allSent = false; setQueue(queue().filter((q) => q.payload.client_id !== pl.client_id).concat({ payload: pl, photos: x.photos || [], at: Date.now() })); }
      dropDraft(x);
    }
    const loc = (state.data.locations || []).find((l) => l.id === payload.location_id);
    if(loc && payload.floor && !(loc.floors || []).some((f) => f.toLowerCase() === payload.floor.toLowerCase())) loc.floors = (loc.floors || []).concat(payload.floor);
    store.set('wf-last-entry:' + state.siteId, { location_id: e.location_id, agency_id: e.agency_id, normal_hours: e.normal_hours, ot_hours: e.ot_hours });
    entry = null;
    toast(!allSent ? t('saved_offline') : doneId ? t('completed_ok') : (group.length > 1 ? t('group_sent', { n: group.length, codes: codes.join(', ') }) : codes.length ? t('sent_code', { code: codes[0] }) : t('sent')) + (left ? '. ' + t('sent_gaps', { n: left }) : ''), left ? 6000 : 4000);
    go('reg'); if(doneId) openReport(doneId);   // build 4.8: back to the report, now ready to check off
  }catch(x){
    // the sections already sent are off the form; the one that failed is shown with the reason
    const left = group.filter((y) => drafts()[dKey(y)]);
    if(cur && left.includes(cur) && cur !== entry){ entry = cur; renderEntry(); }
    const er = $('#eErr'); if(er) er.textContent = (group.length > 1 && cur ? t('group_problem', { n: agName(cur) }) + ' ' : '') + errText(x);
    const b2 = $('#eSubmit'); if(b2) b2.disabled = false;
  }
}

/* ============================================================= REGISTER */
const regState = {};
function regFilters(){
  const k = state.siteId;
  if(!regState[k]) regState[k] = { range: 'week', quick: '', location: '', status: '', q: '', offset: 0 };
  return regState[k];
}
const ST_ICON = { submitted: '📨', verified: '☑️', approved: '✅', returned: '↩️' };
// build 4.6: in tables, status is one icon and efficiency one coloured figure; the legend under the table says what they mean
const statusIcon = (s) => '<span class="st-ic" title="' + esc(t('st_' + s)) + '" aria-label="' + esc(t('st_' + s)) + '">' + (ST_ICON[s] || '') + '</span>';
const effCell = (e, pending) => e == null ? (pending ? '<span class="badge b-none" title="' + esc(t('no_norm_set')) + '">–</span>' : '') : '<span class="eff-c ' + effClass(e) + '" title="' + esc(effWord(e)) + '">' + pct(e) + '</span>';
function tableLegend(withStatus){
  if(withStatus === 'st') return '<p class="ekey"><span class="ekeys">' + Object.keys(ST_ICON).map((k) => '<span>' + ST_ICON[k] + ' ' + esc(t('st_' + k)) + '</span>').join('') + '</span></p>';   // the colours are already on the page
  return effKey(withStatus ? Object.keys(ST_ICON).map((k) => '<span>' + ST_ICON[k] + ' ' + esc(t('st_' + k)) + '</span>').join('') : '');
}
// build 4.8: a report sent with something missing
const gapBadge = (n) => +n > 0 ? ' <span class="badge b-warn" data-gaps title="' + esc(t('gaps_n', { n })) + '">✏️ ' + num(n) + '</span>' : '';
const statusBadge = (s, big) => '<span class="badge st-' + esc(s) + (big ? ' big' : '') + '"><span class="sti" aria-hidden="true">' + (ST_ICON[s] || '') + '</span> ' + esc(t('st_' + s)) + '</span>';
function flowBar(s){
  const steps = ['submitted', 'verified', 'approved'], i = steps.indexOf(s);
  return '<div class="flow" aria-hidden="true">' + steps.map((x, j) => '<span class="' + (s === 'returned' ? (j === 0 ? 'ret' : '') : (j <= i ? 'on' : '')) + '"></span>').join('') + '</div>';
}
async function renderRegister(append){
  const f = regFilters(), d = state.data;
  const visible = d.locations.filter((l) => l.mine || can('all_locations') || isAdmin());
  if(!append){
    f.offset = 0;
    $('#view').innerHTML =
      '<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px"><h1 style="font-size:20px">' + esc(inboxMode() ? t('crew_reports') : t('register')) + '</h1>' +
        '<div class="row" style="gap:8px">' + (inboxMode() ? '<button class="btn s" data-go="inbox">← ' + esc(t('reports_for_me')) + '</button>' : '') + (canRollups() && !inboxMode() ? '<button class="btn s" data-go="rollups">🧩 ' + esc(t('combined_reports')) + '</button>' : '') +
        (can('loc_dashboard') || can('exec_dashboard') ? '<button class="btn s" id="rDaily">📋 ' + esc(t('summary')) + '</button>' : '') +
        (can('export') ? '<button class="btn s" id="rXlsx">⬇ ' + esc(t('download')) + '</button>' : '') + '</div></div>' +
      '<div class="filters fbox" data-fold="regFilters"><h2>' + esc(t('filters')) + ' <small>' + esc([t({ today: 'today', yesterday: 'yesterday', week: 'this_week', month: 'this_month', last30: 'last_30', ptd: 'ptd', custom: 'custom' }[f.range]), (visible.find((l) => l.id === f.location) || {}).name, f.status && t('st_' + f.status), f.who && roleName(f.who), f.q].filter(Boolean).join(', ')) + '</small></h2>' +
        '<div class="row">' +
          '<div class="grow"><label class="f" for="rQuick">' + esc(t('show')) + '</label><select id="rQuick">' + [['', t('all_reports')], ['todo', t('waiting_on_me')], ['mine', t('mine')], ['returned', t('st_returned')]].concat(can('verify') || can('approve') ? [['gaps', t('to_complete')]] : [])
            .map(([k, n]) => '<option value="' + k + '"' + (f.quick === k ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></div>' +
          '<div class="grow"><label class="f" for="rRange">' + esc(t('dates')) + '</label><select id="rRange">' + [['today', t('today')], ['yesterday', t('yesterday')], ['week', t('this_week')], ['month', t('this_month')], ['last30', t('last_30')], ['ptd', t('ptd')]]
            .concat(f.range === 'custom' ? [['custom', fmtDate(f.from) + (f.to && f.to !== f.from ? ' – ' + fmtDate(f.to) : '')]] : [])
            .map(([k, n]) => '<option value="' + k + '"' + (f.range === k ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></div>' +
          '<div class="grow"><label class="f" for="rLoc">' + esc(t('location')) + '</label><select id="rLoc"><option value="">' + esc(t('all')) + '</option>' +
            visible.map((l) => '<option value="' + l.id + '"' + (f.location === l.id ? ' selected' : '') + '>' + esc(l.name) + '</option>').join('') + '</select></div>' +
          '<div class="grow"><label class="f" for="rStat">' + esc(t('status')) + '</label><select id="rStat"><option value="">' + esc(t('all')) + '</option>' +
            ['submitted', 'verified', 'approved', 'returned'].map((s) => '<option value="' + s + '"' + (f.status === s ? ' selected' : '') + '>' + esc(t('st_' + s)) + '</option>').join('') + '</select></div>' +
          // build 4.5: whose report: foreman, charge hand, engineer or construction manager
          '<div class="grow"><label class="f" for="rWho">' + esc(t('whose_report')) + '</label><select id="rWho"><option value="">' + esc(t('all')) + '</option>' +
            ['chargehand', 'super_foreman', 'engineer', 'manager'].map((k) => '<option value="' + k + '"' + (f.who === k ? ' selected' : '') + '>' + esc(roleName(k)) + '</option>').join('') + '</select></div>' +
          '<div class="grow"><label class="f" for="rSearch">' + esc(t('search')) + '</label><input id="rSearch" type="search" value="' + esc(f.q) + '" placeholder="' + esc(t('search_eg')) + '"></div>' +
        '</div></div>' +
      (f.extra ? '<div class="banner" style="margin-top:8px">' + esc(t('filtered_by')) + ': <b>' + esc(f.extraLabel || '') + '</b> <button class="btn s" id="rClearX">✕ ' + esc(t('clear')) + '</button></div>' : '') +
      queuedHtml() +
      '<p class="mute" id="rCount" style="margin:6px 0"></p>' +
      (isAdmin() ? '<div class="banner bulk desk-only" id="rBulk" hidden><b id="rSelN"></b> <button class="btn s d" id="rDel">🗑 ' + esc(t('delete_selected')) + '</button> <button class="btn s" id="rSelNone">' + esc(t('clear')) + '</button></div>' : '') +
      '<div class="sheet cards"><table class="reg"><thead><tr>' + (isAdmin() ? '<th class="sel desk-only"><input type="checkbox" id="rSelAll" aria-label="' + esc(t('select_all')) + '"></th>' : '') + '<th>' + esc(t('report_no')) + '</th><th>' + esc(t('date')) + '</th><th>' + esc(t('location')) + '</th><th>' + esc(t('floor_zone')) + '</th><th class="n">' + esc(t('workers')) + '</th><th>' + esc(t('eff_short')) + '</th><th>' + esc(t('status')) + '</th><th class="wide">' + esc(t('shift')) + '</th><th class="n wide">' + esc(t('manhrs')) + '</th><th class="n wide">' + esc(t('lost_mh_short')) + '</th><th class="wide">' + esc(t('agency')) + '</th><th class="wide">' + esc(t('reported_by')) + '</th></tr></thead><tbody id="rBody"><tr><td colspan="13" class="empty">' + esc(t('loading')) + '</td></tr></tbody></table></div><div class="desk-only">' + tableLegend(true) + '</div>' +
      '<button class="btn block" id="rMore" style="margin-top:10px" hidden>' + esc(t('load_more')) + '</button>';
    $('#rQuick').addEventListener('change', (e) => { f.quick = e.target.value; renderRegister(); });
    $('#rRange').addEventListener('change', (e) => { f.range = e.target.value; renderRegister(); });
    const cx = $('#rClearX'); if(cx) cx.addEventListener('click', () => { f.extra = null; f.extraLabel = ''; renderRegister(); });
    $('#rLoc').addEventListener('change', (e) => { f.location = e.target.value; renderRegister(); });
    $('#rStat').addEventListener('change', (e) => { f.status = e.target.value; renderRegister(); });
    $('#rWho').addEventListener('change', (e) => { f.who = e.target.value; renderRegister(); });
    let tm; $('#rSearch').addEventListener('input', (e) => { clearTimeout(tm); tm = setTimeout(() => { f.q = e.target.value.trim(); renderRegister(); }, 400); });
    $('#rMore').addEventListener('click', () => { f.offset += 50; renderRegister(true); });
    $('#rBody').addEventListener('click', (e) => { if(e.target.closest('.sel')) return; const tr = e.target.closest('tr[data-id]'); if(tr) openReport(tr.dataset.id); });
    if(isAdmin()){
      const sync = () => { const n = $$('#rBody .sel input:checked').length; $('#rBulk').hidden = !n; $('#rSelN').textContent = t('n_selected', { n }); };
      $('#rBody').addEventListener('change', (e) => { if(e.target.closest('.sel')) sync(); });
      $('#rSelAll').addEventListener('change', (e) => { $$('#rBody .sel input').forEach((c) => { c.checked = e.target.checked; }); sync(); });
      $('#rSelNone').addEventListener('click', () => { $$('#rBody .sel input, #rSelAll').forEach((c) => { c.checked = false; }); sync(); });
      $('#rDel').addEventListener('click', async () => {
        const ids = $$('#rBody .sel input:checked').map((c) => c.closest('tr').dataset.id);
        const ok = await passwordBox(t('delete_n_reports', { n: ids.length }), t('delete_reports_help'), true); if(!ok) return;
        try{ const n = await rpc('admin_delete_reports', { p_site: state.siteId, p_ids: ids, p_password: ok.password, p_reason: ok.reason }); toast(t('deleted_n', { n })); renderRegister(); }
        catch(x){ toast(errText(x)); }
      });
    }
    $('#rBody').addEventListener('keydown', (e) => { if(e.key === 'Enter'){ const tr = e.target.closest('tr[data-id]'); if(tr) openReport(tr.dataset.id); } });
    const qb = $('#queued'); if(qb) qb.addEventListener('click', (e) => { const b = e.target.closest('[data-qedit]'); if(!b) return; editQueued(b.dataset.qedit); });
    const x = $('#rXlsx'); if(x) x.addEventListener('click', () => downloadMenu(x, (k) => { const fl = regQuery(f); exportData('loc', { from: fl.from, to: fl.to, locations: fl.locations }, k); }));
    const rd = $('#rDaily'); if(rd) rd.addEventListener('click', () => openSummary());
  }
  const fl = regQuery(f);
  let res;
  try{ res = await rpc('list_reports', { p_site: state.siteId, f: fl, p_offset: f.offset, p_limit: 50 }); }
  catch(e){ $('#rBody').innerHTML = '<tr><td colspan="13" class="empty">' + esc(errText(e)) + '</td></tr>'; return; }
  if(state.view !== 'reg') return;
  const rows = res.rows.map((r) => '<tr tabindex="0" data-id="' + r.id + '">' + (isAdmin() ? '<td class="sel desk-only"><input type="checkbox" aria-label="' + esc(t('select')) + ' ' + esc(r.report_code || '') + '"></td>' : '') + '<td class="num"><b>' + esc(r.report_code || '–') + '</b></td><td class="num">' + esc(fmtDate(r.report_date)) + '</td><td>' + esc(r.location) + '<span class="phone-only" style="font-size:12px">' + (r.agency ? '👷 ' + esc(r.agency) + '<br>' : '') + whoTag('crew', r.author_role) + '</span></td><td>' + esc(r.floor) + (r.files ? ' <span class="mute" title="' + esc(t('photos_files')) + '">📎' + r.files + '</span>' : '') + '</td><td class="n num">' + num(r.workers) + '</td><td><span class="desk-only">' + effCell(r.eff, r.norm_pending) + '</span><span class="phone-only">' + effBadge(r.eff, r.norm_pending) + '</span></td><td><span class="desk-only">' + statusIcon(r.status) + '</span><span class="phone-only">' + statusBadge(r.status, true) + '</span>' + gapBadge(r.gaps) + (r.late ? ' <span class="badge b-warn">' + esc(t('late')) + '</span>' : '') + (r.return_note ? '<br><small class="sent-back-sig">↩️ ' + esc(r.return_note) + '</small>' : '') + '</td>' +
    '<td class="wide">' + esc(t(r.shift)) + '</td><td class="n num wide">' + num(r.manhours, 1) + '</td><td class="n num wide">' + (r.lost ? num(r.lost, 1) : '') + '</td><td class="wide">' + esc(r.agency || '') + '</td><td class="wide">' + esc(r.author_name) + '<br>' + whoTag('crew', r.author_role) + '</td></tr>').join('');
  if(append) $('#rBody').insertAdjacentHTML('beforeend', rows);
  else $('#rBody').innerHTML = rows || '<tr><td colspan="13" class="empty">' + esc(t('no_reports')) + '</td></tr>';
  $('#rCount').textContent = t('showing_n_of', { n: Math.min(f.offset + 50, res.total), total: res.total });
  $('#rMore').hidden = f.offset + 50 >= res.total;
}
function regQuery(f){
  const today = todayStr();
  let from = { today, yesterday: addDays(today, -1), week: rangeDates({ range: 'week' })[0], month: today.slice(0, 8) + '01', last30: addDays(today, -29), ptd: null }[f.range];
  let to = f.range === 'yesterday' ? addDays(today, -1) : null;
  if(f.range === 'custom'){ from = f.from || null; to = f.to || null; }
  const q = Object.assign({ from, to, locations: f.location ? [f.location] : [], status: f.status, q: f.q, author_role: f.who || '' }, f.extra || {});
  if(f.quick === 'mine') q.mine = true;
  if(f.quick === 'returned') q.status = 'returned';
  if(f.quick === 'todo') q.todo = true;
  if(f.quick === 'gaps') q.gaps = true;
  return q;
}
function queuedHtml(){
  const q = queue().filter((x) => x.payload.site_id === state.siteId);
  if(!q.length) return '';
  return '<div class="card" id="queued" style="border-color:var(--amber)"><h2>' + esc(t('waiting_to_send')) + '</h2>' + q.map((x) => {
    const loc = state.data.locations.find((l) => l.id === x.payload.location_id);
    return '<div class="row" style="justify-content:space-between;align-items:center;border-bottom:1px solid var(--line);padding:6px 0"><span>' + esc(fmtDate(x.payload.report_date)) + ' · ' + esc(loc ? loc.name : '') + ' ' + esc(x.payload.floor) + ' · <span class="num">' +
      x.payload.labour.reduce((a, b) => a + b.workers, 0) + '</span> ' + esc(t('workers')) + (x.error ? '<br><span class="err">' + esc(x.error) + '</span>' : '') + '</span>' +
      '<button class="btn s" data-qedit="' + x.payload.client_id + '">' + esc(t('edit')) + '</button></div>';
  }).join('') + '<p class="hint">' + esc(t('queue_help')) + '</p></div>';
}
function editQueued(clientId){
  const item = queue().find((x) => x.payload.client_id === clientId); if(!item) return;
  const p = item.payload;
  entry = normEntry({ client_id: p.client_id, id: p.id, site_id: state.siteId, report_date: p.report_date, shift: p.shift, location_id: p.location_id, floor: p.floor,
    agency_id: p.agency_id || '', normal_hours: p.normal_hours, ot_hours: p.ot_hours, late: Array.isArray(p.late) ? p.late.map((x) => ({ trade_id: x.trade_id, dir: +x.hours < 0 ? 'less' : 'more', workers: x.workers, hours: Math.abs(x.hours) })) : undefined,
    late_workers: p.late_workers || '', late_hours: p.late_hours ? Math.abs(p.late_hours) : '', late_dir: +p.late_hours < 0 ? 'less' : 'more', late_trade_id: p.late_trade_id || '', remarks: p.remarks, weather: p.weather || null,
    idle: p.idle ? p.idle.map((x) => Object.assign({}, x, { reason_id: x.reason_id || '', hours: x.hours || '' })) : undefined,
    idle_workers: p.idle_workers, idle_reason_id: p.idle_reason_id || '', idle_other: p.idle_other || '',
    equipment: (p.equipment || []).map((x) => Object.assign({}, x)),
    labour: Object.fromEntries(p.labour.map((l) => [l.trade_id, l.workers])), work: p.work.map((w) => Object.assign({}, w, { hours: w.hours ?? '' })),
    checkAutoHours: true, photos: item.photos || [], signature: p.signature || '', complete: p.complete || undefined, mode: p.id ? 'edit' : 'new' });
  setQueue(queue().filter((x) => x.payload.client_id !== clientId));
  saveDraft(); go('new');
}
/* --------------------------------------------------------- report detail */
async function openReport(id, toWork){
  let d;
  const m = openModal('<p class="empty">' + esc(t('loading')) + '</p>', null, { noFocus: true });
  try{ d = await rpc('get_report', { p_report: id }); }catch(e){ m.box.innerHTML = '<div class="mhead"><h2></h2><button class="close" data-close>×</button></div><p class="err">' + esc(errText(e)) + '</p>'; return; }
  const r = d.report, can_ = d.can || {};
  const hrs = (+r.normal_hours) + (+r.ot_hours);
  const STEP = { submit: t('ev_submit'), edit: t('ev_edit'), resubmit: t('ev_resubmit'), verify: t('ev_verify'), approve: t('ev_approve'), verify_approve: t('ev_verify_approve'), return: t('ev_return'), reopen: t('ev_reopen'), complete: t('ev_complete') };
  const gaps = r.gaps || [];
  m.box.innerHTML =
    printHead(t('daily_report') + (r.report_code ? ' ' + r.report_code : ''), esc(r.location + (r.floor ? ' · ' + r.floor : '') + ' · ' + fmtDate(r.report_date) + ' · ' + t(r.shift)), t('location')) +
    '<div class="mhead"><h2>' + (r.report_code ? '<span class="num" style="color:var(--red)">' + esc(r.report_code) + '</span> ' : '') + esc(r.location) + (r.floor ? ' · ' + esc(r.floor) : '') + '</h2><button class="close noprint" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    '<p style="margin:-4px 0 6px">' + esc(fmtDate(r.report_date)) + ' · ' + esc(t(r.shift)) + ' · ' + statusBadge(r.status) + (r.self_approved ? ' <span class="badge b-good" title="' + esc(t('h_self_approved')) + '">' + esc(t('self_approved')) + '</span>' : '') + (r.late ? ' <span class="badge b-warn">' + esc(t('late')) + '</span>' : '') + '</p>' + flowBar(r.status) +
    '<p class="contractor-line">👷 ' + esc(t('agency')) + ': <b>' + esc(r.agency || t('no_contractor')) + '</b></p>' +
    '<p class="mute">' + esc(t('reported_by')) + ': <b>' + esc(r.author_name) + '</b></p>' +
    // build 4.8: what the foreman could not give, and one button to complete it
    (gaps.length ? '<div class="banner" id="dGaps"><b>✏️ ' + esc(t(can_.complete ? 'gaps_for_you' : 'gaps_for_engineer')) + '</b>' + gapList(gaps) + (r.incomplete ? '<small class="mute">' + esc(t('gaps_eff_note')) + '</small>' : '') +
      (can_.complete ? '<div class="noprint" style="margin-top:8px"><button class="btn p" data-act="complete">✏️ ' + esc(t('complete_report')) + '</button></div>' : '') + '</div>' : '') +
    // build 4.0: another report for the same place, day and floor claims the same activity
    sentBackBanner(d.events, r.status) +
    ((d.same_work || []).length ? '<div class="banner" style="border-color:var(--rose)">⚠️ <b>' + esc(t('same_work_h')) + '</b> ' +
      d.same_work.map((o) => esc((o.code || '') + ' · ' + o.author + (o.agency ? ' · ' + o.agency : '') + ': ' + o.activity + ' ' + num(o.quantity, 1) + ' ' + (o.unit || ''))).join('; ') +
      '<br><span class="mute">' + esc(t('same_work_help')) + '</span></div>' : '') +
    (r.weather ? wxHtml(r.weather, true) : '') +
    '<div class="kpis">' +
      '<div class="kpi hero lv-' + effClass(d.eff) + '"><span>' + esc(t('k_eff')) + '</span>' + effBig(d.eff) + effNote(d.eff, (d.work || []).length, r.incomplete) + '</div>' +
      '<div class="kpi"><span>' + esc(t('workers')) + '</span><b class="num">' + num(r.workers) + '</b></div>' +
      '<div class="kpi"><span>' + esc(t('hours')) + '</span><b class="num">' + num(r.normal_hours, 1) + (+r.ot_hours ? ' + ' + num(r.ot_hours, 1) : '') + '</b><small>' + esc(t('normal_plus_ot')) + '</small>' +
        (d.late || []).map((x) => '<small>' + esc(num(x.workers) + ' ' + L(x.labels, x.key) + ' ' + (+x.hours < 0 ? '−' : '+') + num(Math.abs(x.hours), 1) + ' h') + '</small>').join('') + '</div>' +
      '<div class="kpi"><span>' + esc(t('k_manhours')) + '</span><b class="num">' + num(r.paid_mh != null ? +r.paid_mh : r.workers * hrs, 1) + '</b>' +
        ((d.late || []).length ? '<small>' + esc(num(r.workers) + ' × ' + num(hrs, 1) + ' ' + t('late_plus_extra', { n: (() => { const m = d.late.reduce((a, x) => a + x.workers * x.hours, 0); return (m < 0 ? '−' : '+') + num(Math.abs(m), 1); })() })) + '</small>' : '') + '</div></div>' + effKey() +
    '<div class="card" data-fold="rLab"><h2>' + esc(t('step_labour')) + ' <small>' + num(r.workers) + ' ' + esc(t('workers')) + '</small></h2><table><tbody>' + d.labour.map((l) => '<tr><td>' + picSpan('trade', l.key) + esc(L(l.labels, l.key)) + '</td><td class="n num">' + num(l.workers) + '</td></tr>').join('') + '</tbody></table></div>' +
    '<div class="card" id="dWork" data-fold="rWork" data-unfolded><h2>' + esc(t('step_work')) + ' <small>' + actsShort(d.work) + '</small></h2>' + (d.work.length ? '<div class="scroll"><table><thead><tr><th>' + esc(t('activity')) + '</th><th class="n">' + esc(t('quantity')) + '</th><th class="n">' + esc(t('workers')) + '</th><th class="n">' + esc(t('hours')) + '</th>' + (seesNorms() ? '<th class="n">' + esc(t('target')) + '</th>' : '') + '<th>' + esc(t('eff_short')) + '</th></tr></thead><tbody>' +
      d.work.map((w) => '<tr><td>' + picSpan('activity', w.key) + esc(L(w.labels, w.key)) + ((w.trades || []).length ? '<br><small class="mute">' + w.trades.map((y) => esc(num(y.workers) + ' ' + L(y.labels, y.key))).join(' · ') + '</small>' : '') + '</td><td class="n num">' + (w.quantity == null ? '<span class="badge b-warn">?</span>' : num(w.quantity, 2)) + ' ' + esc(w.unit) + '</td><td class="n num">' + num(w.workers) + '</td><td class="n num">' + num(w.hours, 1) + '</td>' + (seesNorms() ? '<td class="n num">' + (w.target == null ? '–' : num(w.target, 1)) + '</td>' : '') + '<td>' + effBadge(w.eff, w.rate == null) + '</td></tr>').join('') +
      '</tbody></table></div>' + d.work.map((w) => reworkRow(w, can_.rework)).join('') : '<p class="mute">' + esc(t('no_work_yet')) + '</p>') + '</div>' +
    '<div class="card" data-fold="rIdle"><h2>⏸️ ' + esc(t('step_idle_b3')) + ' <small>' + num((d.idle || []).reduce((n, x) => n + +x.lost, 0), 1) + ' ' + esc(t('manhrs')) + '</small></h2>' + ((d.idle || []).length ? '<div class="scroll"><table><thead><tr><th>' + esc(t('idle_cause')) + '</th><th class="n">' + esc(t('workers')) + '</th><th class="n">' + esc(t('hours')) + '</th><th class="n">' + esc(t('lost_mh_short')) + '</th></tr></thead><tbody>' +
        d.idle.map((x) => '<tr><td>' + picSpan('idle', x.key) + esc(x.key ? L(x.labels, x.key) : t('idle_no_reason')) + (x.trade_key ? '<br><b>' + esc(L(x.trade_labels, x.trade_key)) + '</b>' : '') + (x.note ? '<br><span class="mute">' + esc(x.note) + '</span>' : '') + '</td><td class="n num">' + num(x.workers) + '</td><td class="n num">' + num(x.hours, 1) + '</td><td class="n num"><b>' + num(x.lost, 1) + '</b></td></tr>').join('') +
        '</tbody></table></div>' : '<p class="mute" style="margin:0">' + esc(t('no_idle')) + '</p>') + '</div>' +
    ((d.equipment || []).length ? '<div class="card" data-fold="rEquip"><h2>🏗️ ' + esc(t('step_equipment')) + cnt(d.equipment.length) + '</h2><div class="scroll"><table><thead><tr><th>' + esc(t('equipment')) + '</th><th class="n">' + esc(t('units')) + '</th><th class="n">' + esc(t('hours_working')) + '</th><th class="n">' + esc(t('hours_standing')) + '</th></tr></thead><tbody>' +
        d.equipment.map((x) => '<tr><td>' + picSpan('equipment', x.key) + esc(L(x.labels, x.key)) + '</td><td class="n num">' + num(x.units) + '</td><td class="n num">' + num(x.hours_used, 1) + '</td><td class="n num">' + num(x.hours_idle, 1) + '</td></tr>').join('') + '</tbody></table></div></div>' : '') +
    '<div class="card" data-fold="rNotes"><h2>📝 ' + esc(t('step_notes')) + ((d.photos || []).length ? ' <small>📎 ' + num(d.photos.length) + '</small>' : '') + '</h2>' + (r.remarks ? '<p style="white-space:pre-wrap;margin:0">' + esc(r.remarks) + '</p>' : '<p class="mute" style="margin:0">' + esc(t('no_remarks')) + '</p>') +
      '<div class="photos" id="dPhotos" style="margin-top:8px"></div><div class="files" id="dFiles"></div></div>' +
    '<div class="card signoffs" data-fold="rSign"><h2>' + esc(t('signoffs')) + cnt(d.events.length) + '</h2><div class="scroll"><table><thead><tr><th>' + esc(t('step')) + '</th><th>' + esc(t('name')) + '</th><th>' + esc(t('signature')) + '</th><th>' + esc(t('date_time')) + '</th><th>' + esc(t('comment')) + '</th></tr></thead><tbody>' +
      d.events.map((ev) => '<tr><td><b>' + esc(STEP[ev.action] || ev.action) + '</b></td><td>' + esc(ev.name) + '<br><span class="mute">' + esc(roleName(ev.role)) + '</span></td><td>' + sigCell(ev) + '</td><td class="num">' + esc(fmtTime(ev.at)) + '</td><td>' + esc(ev.comment) + '</td></tr>').join('') +
      '</tbody></table></div></div>' +
    '<div class="card" id="dCom"></div>' +
    '<div class="row noprint" style="margin-bottom:8px">' +
      // build 4.5: someone who may verify and approve does both in one signed step; "Verify only" passes it up
      (can_.verify_approve ? '<button class="btn p grow" data-act="verify_approve">✓ ' + esc(t('verify_approve')) + '</button>' : '') +
      (can_.verify ? '<button class="btn ' + (can_.verify_approve ? '' : 'p ') + 'grow" data-act="verify">' + (can_.verify_approve ? '' : '✓ ') + esc(t(can_.verify_approve ? 'verify_only' : 'verify')) + '</button>' : '') +
      (can_.approve ? '<button class="btn p grow" data-act="approve">✓ ' + esc(t('approve')) + '</button>' : '') +
      (can_.return ? '<button class="btn d grow" data-act="return">↩ ' + esc(t('return')) + '</button>' : '') +
      (can_.reopen ? '<button class="btn d grow" data-act="reopen">' + esc(t('reopen')) + '</button>' : '') +
      (can_.edit ? '<button class="btn grow" data-act="edit">✎ ' + esc(t('edit')) + '</button>' : '') +
      (r.author_id === state.me.id && can('submit') && r.report_date >= addDays(todayStr(), -1) ? '<button class="btn grow" data-act="another">➕ ' + esc(t('another_contractor')) + '</button>' : '') +
      '<button class="btn grow" data-act="print">🖨 ' + esc(t('print_pdf')) + '</button>' +
      (isAdmin() ? '<button class="btn d grow" data-act="delete">🗑 ' + esc(t('delete')) + '</button>' : '') + '</div>';
  drawComments($('#dCom', m.box), { report_id: r.id });
  if(toWork) $('#dWork', m.box).scrollIntoView({ block: 'center' });   // build 5.1: back where the rework was marked
  // photos: private, so each gets a short-lived link
  // files: listed straight away, each opens through its own short-lived link
  const files = d.photos.filter((p) => !/^image\//.test(p.mime || 'image/jpeg'));
  $('#dFiles', m.box).innerHTML = files.map((p) => '<div class="file"><span class="fi" aria-hidden="true">' + fileIcon(p.mime, p.name) + '</span><span class="fn">' + esc(p.name || p.path.split('/').pop()) + '</span><span class="mute">' + esc(fileSize(p.size)) + '</span><button type="button" class="btn s" data-open="' + esc(p.path) + '">' + esc(t('open')) + '</button></div>').join('');
  d.photos.filter((p) => /^image\//.test(p.mime || 'image/jpeg')).forEach(async (p) => {
    const { data } = await sb.storage.from('report-photos').createSignedUrl(p.path, 3600).catch(() => ({}));
    if(data && data.signedUrl){ const el = $('#dPhotos', m.box); if(el) el.insertAdjacentHTML('beforeend', '<a class="ph" href="' + esc(data.signedUrl) + '" target="_blank" rel="noopener"><img src="' + esc(data.signedUrl) + '" alt="' + esc(t('photo')) + '">' + (p.tag ? '<small>' + esc(tagLabel(p.tag)) + '</small>' : '') + '</a>'); }
  });
  m.box.addEventListener('click', async (e) => {
    const fb = e.target.closest('[data-open]');
    if(fb){ const w = window.open('', '_blank'); const { data } = await sb.storage.from('report-photos').createSignedUrl(fb.dataset.open, 600).catch(() => ({}));
      if(data && data.signedUrl){ if(w) w.location = data.signedUrl; else location.href = data.signedUrl; } else { if(w) w.close(); toast(t('e_OFFLINE')); } return; }
    const rw = e.target.closest('[data-rework]');
    if(rw){ reworkForm(r, d.work.find((w) => w.work_id === rw.dataset.rework), () => { m.close(); openReport(r.id, true); }); return; }
    const b = e.target.closest('[data-act]'); if(!b) return;
    const a = b.dataset.act;
    if(a === 'print'){ document.body.classList.add('printing-modal'); window.print(); setTimeout(() => document.body.classList.remove('printing-modal'), 500); return; }
    if(a === 'delete'){
      const ok = await passwordBox(t('delete_report_q', { n: r.report_code || '' }), t('delete_reports_help'), true); if(!ok) return;
      try{ await rpc('admin_delete_reports', { p_site: r.site_id, p_ids: [r.id], p_password: ok.password, p_reason: ok.reason }); m.close(); toast(t('deleted')); if(state.view === 'reg') renderRegister(); else render(); }
      catch(x){ toast(errText(x)); }
      return;
    }
    // build 4.0: one report per contractor; the next contractor's report starts at the same place, day, shift and hours
    if(a === 'another'){
      entry = Object.assign(blankEntry(), { report_date: r.report_date, shift: r.shift, location_id: r.location_id, floor: r.floor || '',
        normal_hours: r.normal_hours, ot_hours: r.ot_hours, weather: r.weather || null, agency_id: '' });
      entry.site_id = state.siteId; saveDraft(); m.close(); go('new'); toast(t('another_contractor_toast')); return;
    }
    if(a === 'edit' || a === 'complete'){
      // build 4.8: with gaps, the lines come back just as they were sent, right or wrong
      const raw = gaps.length && r.sent_as ? r.sent_as : null, dl = raw ? raw.late || [] : d.late || [], di = raw ? raw.idle || [] : d.idle || [], de = raw ? raw.equipment || [] : d.equipment || [];
      const dw = raw ? (raw.work || []).map((w) => Object.assign({}, w, { own_hours: w.hours })) : d.work;
      const ret = [...d.events].reverse().find((ev) => ev.action === 'return' || ev.action === 'reopen');
      entry = { client_id: r.client_id, id: r.id, site_id: state.siteId, report_date: r.report_date, shift: r.shift, location_id: r.location_id, floor: r.floor,
        agency_id: r.agency_id || '', normal_hours: r.normal_hours, ot_hours: r.ot_hours, weather: r.weather || null,
        late: dl.map((x) => ({ trade_id: x.trade_id || '', dir: +x.hours < 0 ? 'less' : 'more', workers: x.workers, hours: Math.abs(x.hours) })),
        complete: a === 'complete' || undefined, author_name: r.author_name,
        // build 4.6: lines with the same cause, hours and note come back as one line with their trades
        idle: di.reduce((a, x) => { const k = (x.reason_id || '') + '|' + x.hours + '|' + (x.note || ''), f = a.find((y) => y.k === k);
          if(f && x.trade_id && !(x.trade_id in f.trades)){ f.trades[x.trade_id] = x.workers; f.mt[x.trade_id] = true; }
          else a.push({ k, reason_id: x.reason_id || '', hours: x.hours || '', note: x.note || '', trades: x.trade_id ? { [x.trade_id]: x.workers } : {}, mt: x.trade_id ? { [x.trade_id]: true } : {}, workers: x.workers });
          return a; }, []).map((x) => { delete x.k; return x; }),
        checkAutoHours: true,
        equipment: de.map((x) => ({ equipment_id: x.equipment_id, units: x.units, hours_used: x.hours_used, hours_idle: x.hours_idle })),
        has_files: d.photos.length > 0, remarks: r.remarks, labour: Object.fromEntries(d.labour.map((l) => [l.trade_id, l.workers])),
        work: dw.map((w) => ({ activity_id: w.activity_id, quantity: w.quantity ?? '', workers: w.workers || '', hours: w.own_hours ?? '', trades: Object.fromEntries((w.trades || []).map((y) => [y.trade_id, y.workers])) })), photos: [], mode: 'edit',
        return_comment: r.status === 'returned' && ret ? ret.name + ': ' + ret.comment : '' };
      saveDraft(); m.close(); go('new'); return;
    }
    signOff(r, a, () => { m.close(); openReport(r.id); if(state.view === 'reg') renderRegister(); });
  });
}

/* ------------------------------------------------------ build 5.1: rework */
// The foreman only logs the work. Whoever checks the report says how much of a line was rework, and of which earlier work.
const RW_REASONS = ['poor', 'damaged', 'drawing', 'other'];
const rwFirst = (f) => [fmtDate(f.date), f.floor, f.author].filter(Boolean).join(' · ');
function reworkRow(w, mayMark){
  const k = w.rework, u = ' ' + w.unit, name = picSpan('activity', w.key) + esc(L(w.labels, w.key));
  if(k && seesNorms()) return '<div class="rwbox"><b>' + name + '<br>🔁 ' + esc(t('rw_line', { n: num(k.qty, 2) + u, m: num(w.quantity, 2) + u })) + '</b>' + (k.reason ? ' · ' + esc(t('rw_r_' + k.reason)) : '') +
    '<p>' + esc(!k.of ? t('rw_old') : k.first ? t('rw_first', { x: rwFirst(k.first) }) : t('rw_first_gone')) + ' <span class="mute">· ' + esc(t('rw_by', { n: k.by || '' })) + '</span></p>' +
    (mayMark ? '<button type="button" class="btn s noprint" data-rework="' + w.work_id + '">✎ ' + esc(t('rw_change')) + '</button>' : '') + '</div>';
  if(k || !mayMark || !(+w.quantity > 0)) return '';
  return '<div class="rwask noprint' + (w.rework_hint ? ' rwhint' : '') + '"><span>' + name + ' · ' + esc(num(w.quantity, 2) + u) + (w.rework_hint ? '<br><b>' + esc(t('rw_hint')) + '</b>' : '') + '</span>' +
    '<button type="button" class="btn s" data-rework="' + w.work_id + '">🔁 ' + esc(t('rw_mark')) + '</button></div>';
}
async function reworkForm(r, w, done){
  if(!w) return;
  const k = w.rework, v = { qty: String(k ? +k.qty : +w.quantity), of: k ? k.of : undefined, first: k ? k.first : null, reason: k ? k.reason : null };
  let list = null, step = k ? 'form' : 'pick', busy = false;
  const m = openModal('', null, { noFocus: true });
  const head = (s) => '<div class="mhead"><h2>' + esc(s) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    '<p class="mute" style="margin:-4px 0 10px">' + picSpan('activity', w.key) + esc(L(w.labels, w.key)) + ' · ' + esc(num(w.quantity, 2) + ' ' + w.unit) + '</p>';
  function pick(){
    step = 'pick';
    m.box.innerHTML = head(t('rw_which')) + (list ? '<div class="rwlist">' + list.map((x) => '<button type="button" class="rwpick" data-of="' + x.id + '"><span><b>' + esc(fmtDate(x.date)) + (x.floor ? ' · ' + esc(x.floor) : '') + '</b><b class="num">' + num(x.quantity, 2) + ' ' + esc(w.unit) + '</b></span>' +
        '<small>' + esc(x.author) + (+x.redone ? ' · ' + esc(t('rw_already', { n: num(x.redone, 2) + ' ' + w.unit })) : '') + '</small></button>').join('') +
        (list.length ? '' : '<p class="mute">' + esc(t('rw_none')) + '</p>') + '<button type="button" class="btn ghost" data-of="">' + esc(t('rw_old')) + '</button></div>' : '<p class="empty">' + esc(t('loading')) + '</p>');
  }
  function note(){
    const q = parseFloat(v.qty), el = $('#rwNote', m.box), mh = w.workers * w.hours, u = ' ' + w.unit;
    const bad = !(q > 0) || q > +w.quantity, over = !bad && v.first && q > +v.first.quantity;
    el.className = bad || over ? 'err' : 'hint';
    el.textContent = !(q > 0) ? t('rw_need_qty') : bad ? t('rw_too_much', { n: num(w.quantity, 2) + u }) : over ? t('rw_over_first', { n: num(v.first.quantity, 2) + u }) :
      t('rw_hours', { n: num(mh * q / w.quantity, 1), m: num(mh, 1) }) + (q < +w.quantity ? ' ' + t('rw_rest', { n: num(w.quantity - q, 2) + u }) : '');
    $('#rwSave', m.box).disabled = bad || busy;
  }
  function form(){
    step = 'form';
    m.box.innerHTML = head(t('rw_title')) +
      '<div class="rwbox"><b>' + esc(v.of ? v.first ? t('rw_first', { x: rwFirst(v.first) }) : t('rw_first_gone') : t('rw_old')) + '</b><br><button type="button" class="btn s" id="rwBack">' + esc(t('rw_other')) + '</button></div>' +
      '<label class="f" for="rwQty" style="margin-top:12px">' + esc(t('rw_how_much', { n: num(w.quantity, 2) + ' ' + w.unit })) + '</label><input type="number" inputmode="decimal" min="0" step="any" id="rwQty" value="' + esc(v.qty) + '"><p id="rwNote" role="status"></p>' +
      '<label class="f" style="margin-top:12px">' + esc(t('rw_why')) + ' <span class="mute">(' + esc(t('optional')) + ')</span></label><div class="rwwhy">' +
        RW_REASONS.map((x) => '<button type="button" class="chip" data-why="' + x + '" aria-pressed="' + (v.reason === x) + '">' + esc(t('rw_r_' + x)) + '</button>').join('') + '</div>' +
      '<p class="err" id="rwErr" role="alert"></p><div class="row"><button type="button" class="btn p grow" id="rwSave">' + esc(t('save')) + '</button>' + (k ? '<button type="button" class="btn d grow" id="rwClear">' + esc(t('rw_not')) + '</button>' : '') + '</div>';
    $('#rwQty', m.box).addEventListener('input', (e) => { v.qty = e.target.value; note(); });
    note();
  }
  async function save(qty){
    if(busy) return; busy = true;
    try{ await rpc('mark_rework', { p_work: w.work_id, p: { qty, of: v.of || null, reason: v.reason || null } }); m.close(); toast(t('saved')); done(); }
    catch(e){ busy = false; const el = $('#rwErr', m.box); if(el) el.textContent = errText(e); note(); }
  }
  m.box.addEventListener('click', (e) => {
    const o = e.target.closest('[data-of]'), y = e.target.closest('[data-why]');
    if(o){ v.of = o.dataset.of || null; v.first = list && list.find((x) => x.id === v.of) || null; form(); return; }
    if(y){ v.reason = v.reason === y.dataset.why ? null : y.dataset.why; $$('[data-why]', m.box).forEach((x) => x.setAttribute('aria-pressed', x.dataset.why === v.reason)); return; }
    if(e.target.closest('#rwBack')) pick();
    else if(e.target.closest('#rwSave')) save(parseFloat(v.qty));
    else if(e.target.closest('#rwClear')) save(0);
  });
  if(step === 'form') form(); else pick();
  try{ list = await rpc('rework_choices', { p_work: w.work_id }); if(step === 'pick') pick(); }
  catch(e){ m.box.innerHTML = head(t('rw_which')) + '<p class="err">' + esc(errText(e)) + '</p>'; }
}

/* ------------------------------------------------------ signed sign-off */
function signOff(r, action, done){
  const needsComment = action === 'return' || action === 'reopen', needsSig = action === 'approve' || action === 'reopen' || action === 'verify_approve';
  const title = { verify: t('verify'), approve: t('approve'), verify_approve: t('verify_approve'), return: t('return'), reopen: t('reopen') }[action];
  openModal('<div class="mhead"><h2>' + esc(title) + ': ' + esc(r.location) + ' ' + esc(r.floor) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    '<div class="stamp">' + esc(state.me.full_name) + '<small>' + esc(roleName(state.me.role)) + ' · ' + esc(site().name) + '</small><small class="num" id="sNow"></small></div>' +
    '<p class="hint">' + esc(t('time_stamped')) + '</p>' +
    '<label class="f" for="sCom" style="margin-top:12px">' + esc(t('comment')) + (needsComment ? ' *' : ' (' + t('optional') + ')') + '</label><textarea id="sCom" maxlength="1000" placeholder="' + esc(needsComment ? t('say_what_to_fix') : '') + '"></textarea>' +
    (needsSig ? '<label class="f" style="margin-top:12px">' + esc(t('sign_here')) + ' *</label><canvas class="sigpad" id="sPad" aria-label="' + esc(t('sign_here')) + '"></canvas>' +
    '<div class="row" style="margin-top:6px"><button class="btn s" id="sClear" type="button">' + esc(t('clear')) + '</button><span class="mute grow">' + esc(t('sign_help')) + '</span></div>'
      : '<p class="hint">' + esc(t(action === 'verify' ? 'verify_no_sign' : 'goes_back_down')) + '</p>') +
    '<p class="err" id="sErr" role="alert"></p>' +
    '<button class="btn ' + (needsComment ? 'd' : 'p') + ' block" id="sOk" disabled>' + esc(needsSig ? t('sign_and', { a: title }) : title) + '</button>',
    (box, close) => {
      $('#sNow', box).textContent = fmtTime(new Date().toISOString());
      const pad = needsSig ? sigPad($('#sPad', box), () => update()) : null;
      const com = $('#sCom', box), ok = $('#sOk', box);
      function update(){ ok.disabled = (pad && !pad.drawn()) || (needsComment && !com.value.trim()); }
      com.addEventListener('input', update); update();
      if(pad) $('#sClear', box).addEventListener('click', () => { pad.clear(); update(); });
      ok.addEventListener('click', async () => {
        ok.disabled = true; $('#sErr', box).textContent = '';
        try{ await rpc('review_report', { p_report: r.id, p_action: action, p_signature: pad ? pad.data() : '', p_comment: com.value.trim() }); close(); toast(t('done_' + action)); done(); }
        catch(e){ $('#sErr', box).textContent = errText(e); update(); }
      });
    }, { sticky: true });
}
function sigPad(canvas, onChange){
  const ratio = Math.max(1, window.devicePixelRatio || 1);
  const size = () => { const w = canvas.clientWidth || 300, h = canvas.clientHeight || 170; canvas.width = w * ratio; canvas.height = h * ratio; ctx.scale(ratio, ratio); ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111'; };
  const ctx = canvas.getContext('2d'); size();
  let drawing = false, drawn = false, last = null, length = 0;
  const pos = (e) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  canvas.addEventListener('pointerdown', (e) => { drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); e.preventDefault(); });
  canvas.addEventListener('pointermove', (e) => {
    if(!drawing) return; const p = pos(e); ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke();
    length += Math.hypot(p[0] - last[0], p[1] - last[1]); last = p; if(length > 40 && !drawn){ drawn = true; onChange(); }
  });
  const end = () => { drawing = false; };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  return {
    drawn: () => drawn,
    clear(){ ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.restore(); drawn = false; length = 0; },
    // a white background so the signature prints on any paper
    data(){ const c = document.createElement('canvas'); c.width = canvas.width / ratio; c.height = canvas.height / ratio; const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(canvas, 0, 0, c.width, c.height); return c.toDataURL('image/png'); }
  };
}

/* ================================================================ NORMS */
let normsSeq = 0;
async function renderNorms(){
  const my = ++normsSeq;
  if(!canNorms()){ go('more'); return; }
  $('#view').innerHTML = '<button class="btn s noprint" id="nBack" style="margin-bottom:10px">← ' + esc(t('back')) + '</button>' +
    '<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px"><h1 style="font-size:20px">' + esc(t('norms')) + helpBtn('h_norms') + '</h1><button class="btn p" id="nAdd">+ ' + esc(t('add_activity_norm')) + '</button></div>' +
    '<p class="mute" style="margin-top:0">' + esc(t('norms_help39')) + '</p>' +
    '<input type="search" id="nFind" placeholder="' + esc(t('find_activity')) + '" style="margin-bottom:10px"><div id="nBody"><p class="empty">' + esc(t('loading')) + '</p></div>';
  $('#nBack').addEventListener('click', () => go('more'));
  $('#nAdd').addEventListener('click', () => addActivityForm());
  $('#nFind').addEventListener('input', (e) => { const q = e.target.value.trim().toLowerCase(); $$('#nBody [data-a]').forEach((c) => { c.hidden = q && !c.dataset.name.includes(q); }); });
  let sugg = [], np = { items: [], approver: false };
  try{ await loadSite(); [sugg, np] = await Promise.all([rpc('suggested_norms', { p_site: state.siteId, p_days: 28 }), rpc('norm_proposals', { p_site: state.siteId })]); }catch(e){ toast(errText(e)); }
  if(state.view !== 'norms' || my !== normsSeq) return;
  const sMap = Object.fromEntries((sugg || []).map((s) => [s.activity_id, s]));
  const open = Object.fromEntries((np.items || []).filter((x) => x.status === 'open').map((x) => [x.activity_id, x]));
  const appr = !!np.approver;
  // under review first, then waiting for a norm, then the rest
  const rank = (a) => open[a.id] ? 0 : a.rate ? 2 : 1;
  const acts = state.data.activities.slice().sort((x, y) => rank(x) - rank(y));
  const who = (x) => esc(x.by) + (x.role ? ' <span class="mute">(' + esc(roleName(x.role)) + ')</span>' : '');
  $('#nBody').innerHTML = (appr && Object.keys(open).length ? '<div class="banner warn">⏳ ' + esc(t('norms_waiting_you', { n: Object.keys(open).length })) + '</div>' : '') + acts.map((a) => {
    const cur = (a.norms || [])[0], s = sMap[a.id], o = open[a.id];
    return '<div class="card" data-a="' + a.id + '" data-name="' + esc(L(a.labels, a.key).toLowerCase()) + '"' + (o ? ' data-p="' + o.id + '"' : '') + '><h2>' + picSpan('activity', a.key) + esc(L(a.labels, a.key)) + ' <small>' + esc(t('per_manhour', { u: a.unit })) + '</small></h2>' +
      '<p class="hint" style="margin:0 0 6px">' + esc(t('norm_what', { u: a.unit })) + (a.rate ? ' ' + esc(normExample(+a.rate, a.unit)) : '') + '</p>' +
      '<p style="margin:0 0 6px">' + (a.rate ? esc(t('approved_norm')) + ': <b class="num">' + num(a.rate, 3) + '</b>' + (cur ? ' <span class="mute">' + esc(t('from')) + ' ' + esc(fmtDate(cur.from)) + ' · ' + esc(cur.by || '') + '</span>' : '')
                                         : '<span class="badge b-warn">' + esc(t('norm_pending')) + '</span> <span class="mute">' + esc(t('norm_pending_eff')) + '</span>') + '</p>' +
      '<p class="mute" style="margin:0 0 8px">' + (a.reference_rate ? esc(t('reference_figure')) + ': <span class="num">' + num(a.reference_rate, 3) + '</span>' : '') +
        (s ? ' · ' + esc(t('norm_actual_28')) + ': <b class="num">' + num(s.median, 3) + '</b> ' + esc(t('from_n_lines', { n: s.lines })) : '') + '</p>' +
      (o ? '<div class="nrev"><p style="margin:0 0 4px"><span class="badge b-warn">⏳ ' + esc(t(o.kind === 'new' ? 'norm_proposed' : 'norm_under_review')) + '</span> <b class="num">' + num(o.rate, 3) + '</b></p>' +
          '<p style="margin:0 0 4px">' + who(o) + ': ' + esc(o.reason) + ' <span class="mute num">' + esc(fmtTime(o.at)) + '</span></p>' +
          (o.thread || []).map((x) => '<p style="margin:0 0 4px">' + who(x) + ': <b class="num">' + (x.rate != null ? num(x.rate, 3) : '') + '</b> ' + esc(x.note || '') + ' <span class="mute num">' + esc(fmtTime(x.at)) + '</span></p>').join('') +
          '<p class="hint">' + esc(t('norm_old_stays')) + '</p>' +
          '<div class="row"><div class="grow"><label class="f">' + esc(t('your_figure')) + '</label><input type="number" inputmode="decimal" min="0" step="any" data-k="rate" value="' + esc(o.rate) + '"></div>' +
            (appr ? '<div class="grow"><label class="f">' + esc(t('applies_from')) + '</label><input type="date" data-k="from" value="' + todayStr() + '"></div>' : '') +
            '<div class="grow" style="flex-basis:220px"><label class="f">' + esc(t('reason')) + '</label><input data-k="note" maxlength="300" placeholder="' + esc(t('norm_reason_eg')) + '"></div></div>' +
          '<div class="row" style="margin-top:8px">' + (appr ? '<button class="btn p" data-act="approve">✓ ' + esc(t('norm_approve')) + '</button>' : '') +
            '<button class="btn" data-act="counter">↔ ' + esc(t('norm_counter')) + '</button>' +
            (appr || o.by_id === np.me ? '<button class="btn s" data-act="withdraw">' + esc(t('norm_withdraw')) + '</button>' : '') + '</div></div>'
        : '<div class="row"><div class="grow"><label class="f">' + esc(t(appr ? 'new_norm' : a.rate ? 'norm_ask_review' : 'norm_propose')) + ': ' + esc(t('norm_input', { u: a.unit })) + '</label><input type="number" inputmode="decimal" min="0" step="any" data-k="rate" data-u="' + esc(a.unit) + '" value="" placeholder="' + esc(a.rate || a.reference_rate || '') + '"><p class="hint" data-ex style="margin:4px 0 0"></p></div>' +
            (appr ? '<div class="grow"><label class="f">' + esc(t('applies_from')) + '</label><input type="date" data-k="from" value="' + todayStr() + '"></div>' : '') +
            '<div class="grow" style="flex-basis:220px"><label class="f">' + esc(t('reason')) + '</label><input data-k="note" maxlength="300" placeholder="' + esc(t('norm_reason_eg')) + '"></div>' +
            '<button class="btn p" data-act="propose">' + esc(t(appr ? 'norm_set' : a.rate ? 'norm_send_review' : 'norm_send_proposal')) + '</button></div>') +
      ((a.norms || []).length ? '<details class="more"><summary>' + esc(t('history')) + ' (' + a.norms.length + ')</summary><table><tbody>' +
        a.norms.map((n) => '<tr><td class="num">' + esc(fmtDate(n.from)) + '</td><td class="n num">' + num(n.rate, 3) + '</td><td>' + esc(n.by || '') + '</td><td>' + esc(n.note || '') + '</td></tr>').join('') + '</tbody></table></details>' : '') +
      '</div>';
  }).join('');
  $('#nBody').addEventListener('input', (e) => { const i = e.target.closest('input[data-k=rate][data-u]'); if(!i) return;
    const ex = i.parentNode.querySelector('[data-ex]'); if(ex) ex.textContent = normExample(+i.value, i.dataset.u); });
  $('#nBody').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if(!b) return;
    const box = b.closest('[data-a]'), val = (k) => { const i = $('[data-k=' + k + ']', box); return i ? i.value.trim() : ''; }, act = b.dataset.act;
    if(act !== 'withdraw' && !(+val('rate') > 0)){ toast(t('e_BAD_RATE')); return; }
    b.disabled = true;
    try{
      if(act === 'propose') await rpc('propose_norm', { p_site: state.siteId, p: { activity_id: box.dataset.a, rate: +val('rate'), reason: val('note'), from: val('from') || null } });
      else await rpc('respond_norm', { p_id: box.dataset.p, p: { action: act, rate: act === 'withdraw' ? null : +val('rate'), note: val('note'), from: val('from') || null } });
      toast(t('saved')); renderNorms();
    }catch(x){ toast(errText(x)); b.disabled = false; }
  });
}
// build 4.6: what a norm means, in numbers anyone can check
function normExample(rate, u){
  if(!(rate > 0)) return '';
  return t('norm_example', { q: num(5 * 10 * rate, 1), u, mh: num(1 / rate, 2) });
}
// build 3.9: the norms screen is for whoever proposes or approves norms
function canNorms(){ return !!site() && (can('set_norms') || can('approve_norms') || isAdmin()); }

// build 4.6: units come from the site's list (Admin > Site settings > Units)
const DEFAULT_UNITS = ['m²', 'm³', 'm', 'kg', 't', 'no', 'set', 'bag'];
function siteUnits(){ const u = siteSettings().units; return Array.isArray(u) && u.length ? u : DEFAULT_UNITS; }
function unitOptions(cur){ const list = siteUnits().slice(); if(cur && !list.includes(cur)) list.push(cur);
  return (cur ? '' : '<option value="">' + esc(t('choose')) + '</option>') + list.map((u) => '<option' + (u === cur ? ' selected' : '') + '>' + esc(u) + '</option>').join(''); }
// A new activity for this site, with its first norm, in one step (engineers and managers, not only admins).
// build 5.0: from the planning screen (done = what to do with the new activity) the norm is left for later.
function addActivityForm(done){
  openModal('<div class="mhead"><h2>+ ' + esc(t(done ? 'plan_add_activity' : 'add_activity_norm')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    '<label class="f" for="aaEn">' + esc(t('activity_name')) + ' (English) *</label><input id="aaEn" maxlength="60" placeholder="' + esc(t('activity_name_eg')) + '">' +
    '<p class="hint" style="margin:4px 0 0">' + esc(t('auto_translate_hint')) + '</p>' +
    LANGS.filter(([k]) => k !== 'en').map(([k, n]) => '<label class="f" for="aa_' + k + '" style="margin-top:6px">' + esc(n) + '</label><input id="aa_' + k + '" dir="' + (k === 'hi' ? 'ltr' : 'rtl') + '">').join('') +
    '<div class="row" style="margin-top:8px"><div class="grow"><label class="f" for="aaUnit">' + esc(t('unit')) + ' *' + helpBtn('h_units') + '</label><select id="aaUnit">' + unitOptions('') + '</select></div>' +
      '<div class="grow"><label class="f" for="aaTrade">' + esc(t('main_trade')) + '</label><select id="aaTrade"><option value="">–</option>' + state.data.trades.map((tr) => '<option value="' + esc(tr.key) + '">' + pic('trade', tr.key) + ' ' + esc(L(tr.labels, tr.key)) + '</option>').join('') + '</select></div></div>' +
    '<div class="row" style="margin-top:8px"' + (done ? ' hidden' : '') + '><div class="grow"><label class="f" for="aaRate">' + esc(t('norm_input', { u: t('unit').toLowerCase() })) + '</label><input id="aaRate" type="number" inputmode="decimal" min="0" step="any" placeholder="' + esc(t('can_add_later')) + '"><p class="hint" id="aaEx" style="margin:4px 0 0"></p></div>' +
      '<div class="grow"><label class="f" for="aaFrom">' + esc(t('applies_from')) + '</label><input id="aaFrom" type="date" value="' + todayStr() + '"></div></div>' +
    '<p class="hint">' + esc(t(done ? 'plan_add_help' : 'add_activity_help')) + '</p><p class="err" id="aaErr" role="alert"></p><button class="btn p block" id="aaSave">' + esc(t('save')) + '</button>',
    (box, close) => {
      glossBind($('#aaEn', box), { hi: $('#aa_hi', box), ur: $('#aa_ur', box), ar: $('#aa_ar', box) });
      const ex = () => { $('#aaEx', box).textContent = normExample(+$('#aaRate', box).value, $('#aaUnit', box).value || t('unit').toLowerCase()); };
      $('#aaRate', box).addEventListener('input', ex); $('#aaUnit', box).addEventListener('change', ex);
      $('#aaSave', box).addEventListener('click', async () => {
        const unit = $('#aaUnit', box).value;
        if(!unit){ $('#aaErr', box).textContent = t('pick_unit'); return; }
        const labels = { en: $('#aaEn', box).value.trim() }; LANGS.forEach(([k]) => { const i = $('#aa_' + k, box); if(i && i.value.trim()) labels[k] = i.value.trim(); });
        try{
          if(labels.en.length < 2) throw new Error('NAME_NEEDED');
          const id = await rpc('add_activity', { p_site: state.siteId, p: { labels, unit, main_trade_key: $('#aaTrade', box).value, rate: $('#aaRate', box).value, from: $('#aaFrom', box).value } });
          close(); toast(t('saved')); if(done) done(id); else renderNorms();
        }catch(x){ $('#aaErr', box).textContent = errText(x); }
      });
    });
}

/* ------------------------------------------------- password before deleting */
function passwordBox(title, text, withReason){
  return new Promise((res) => {
    let done = false;
    openModal('<div class="mhead"><h2>🗑 ' + esc(title) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
      '<p>' + esc(text) + '</p>' + (withReason ? '<label class="f" for="pbWhy">' + esc(t('delete_reason')) + '</label><input id="pbWhy" maxlength="300" placeholder="' + esc(t('delete_reason_eg')) + '" style="margin-bottom:10px">' : '') +
      '<label class="f" for="pbPw">' + esc(t('your_password')) + '</label><input id="pbPw" type="password" autocomplete="current-password">' +
      '<p class="hint">' + esc(t('bin_note')) + '</p><div class="row"><button class="btn grow" data-close>' + esc(t('cancel')) + '</button><button class="btn d grow" id="pbOk">' + esc(t('delete')) + '</button></div>',
      (box, close) => {
        const ok = () => { const pw = $('#pbPw', box).value; if(!pw){ $('#pbPw', box).focus(); return; } done = true; res({ password: pw, reason: withReason ? $('#pbWhy', box).value.trim() : '' }); close(); };
        $('#pbOk', box).addEventListener('click', ok);
        $('#pbPw', box).addEventListener('keydown', (e) => { if(e.key === 'Enter') ok(); });
      }, { onClose: () => { if(!done) res(null); } });
  });
}

/* ------------------------------------------------------- QR sign-in codes */
let qrLib = null;
function loadQr(){
  if(window.qrcode) return Promise.resolve(window.qrcode);
  if(!qrLib) qrLib = new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = 'vendor/qrcode.js'; sc.onload = () => ok(window.qrcode); sc.onerror = () => { qrLib = null; no(new Error('OFFLINE')); }; document.head.appendChild(sc); });
  return qrLib;
}
const qrLink = (code) => location.origin + location.pathname.replace(/index\.html$/, '') + '#qr=' + encodeURIComponent(code);
async function qrForm(person, after){
  openModal('<div class="mhead"><h2>📱 ' + esc(t('qr_title', { n: person.full_name })) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    '<p class="hint" style="margin-top:0">' + esc(t('qr_help')) + '</p>' +
    '<div class="row"><div class="grow"><label class="f" for="qrHours">' + esc(t('qr_valid')) + '</label><select id="qrHours"><option value="24">' + esc(t('qr_1day')) + '</option><option value="72" selected>' + esc(t('qr_3days')) + '</option><option value="168">' + esc(t('qr_7days')) + '</option></select></div>' +
      '<button class="btn p" id="qrMake" style="align-self:flex-end">' + esc(t('qr_make')) + '</button></div>' +
    '<div id="qrOut"></div><p class="err" id="qrErr" role="alert"></p>' +
    '<button class="btn d block" id="qrCancel" style="margin-top:10px">' + esc(t('qr_cancel')) + '</button><p class="hint">' + esc(t('qr_cancel_help')) + '</p>',
    (box) => {
      $('#qrMake', box).addEventListener('click', async () => {
        $('#qrErr', box).textContent = '';
        try{
          const [r, Q] = await Promise.all([rpc('admin_make_login_code', { p_user: person.id, p_hours: +$('#qrHours', box).value }), loadQr()]);
          const link = qrLink(r.code), q = Q(0, 'M'); q.addData(link); q.make();
          $('#qrOut', box).innerHTML = '<div class="qrbox printable"><div class="qr">' + q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }) + '</div>' +
            '<p><b>' + esc(person.full_name) + '</b><br>' + esc(site().name) + '<br><span class="mute">' + esc(t('qr_until', { d: fmtTime(r.expires_at) })) + '</span></p></div>' +
            '<div class="row noprint">' + (navigator.share ? '<button class="btn grow" id="qrShare">📤 ' + esc(t('share')) + '</button>' : '') +
              '<a class="btn grow" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(t('qr_msg', { n: person.full_name }) + '\n' + link) + '">WhatsApp</a>' +
              '<button class="btn grow" id="qrCopy">⎘ ' + esc(t('copy_link')) + '</button><button class="btn grow" id="qrPrint">🖨 ' + esc(t('print_pdf')) + '</button></div>';
          const sh = $('#qrShare', box); if(sh) sh.addEventListener('click', () => navigator.share({ title: t('app_name'), text: t('qr_msg', { n: person.full_name }), url: link }).catch(() => {}));
          $('#qrCopy', box).addEventListener('click', () => copyText(link));
          $('#qrPrint', box).addEventListener('click', () => { document.body.classList.add('printing-modal'); window.print(); setTimeout(() => document.body.classList.remove('printing-modal'), 500); });
          if(after) after();
        }catch(x){ $('#qrErr', box).textContent = errText(x); }
      });
      $('#qrCancel', box).addEventListener('click', async () => {
        try{ await rpc('admin_cancel_login_codes', { p_user: person.id }); $('#qrOut', box).innerHTML = ''; toast(t('qr_cancelled')); if(after) after(); }
        catch(x){ $('#qrErr', box).textContent = errText(x); }
      });
    });
}
// A phone that opened a sign-in link (#qr=...) signs in with it once.
async function qrSignInFromLink(){
  const m = /[#&]qr=([A-Za-z0-9_-]{20,64})/.exec(location.hash || '');
  if(!m) return false;
  history.replaceState(null, '', location.pathname + location.search);
  $('#boot').hidden = false;
  try{
    await sb.auth.signOut().catch(() => {});
    ['wf-cache-v1', 'wf-site'].forEach(store.del);
    const r = await rpc('qr_sign_in', { p_code: m[1] });
    const { error } = await sb.auth.signInWithPassword({ email: r.email, password: r.password });
    if(error) throw error;
    await start(true); toast(t('qr_welcome'), 3500);
  }catch(e){ showAuth(); $('#authErr').textContent = errText(e); }
  return true;
}

/* ================================================================= MORE */
function moreHtml(){
  const me = state.me, s = site();
  return '<div class="card"><h2>' + esc(me.full_name) + '</h2><p class="mute" style="margin:0">' + esc(roleName(me.role)) + (s && s.is_admin ? ' · ' + esc(t('site_admin')) : '') + (me.is_main_admin ? ' · ' + esc(t('main_admin')) : '') + '<br>' + esc(t('login_label')) + ': <span class="num">' + esc(me.login_id) + '</span></p></div>' +
    ((s && canNorms()) || (s && isAdmin()) || state.sites.length > 1 ? '<div class="card"><div class="row">' : '<div hidden><div>') +
      (s && canNorms() ? '<button class="btn grow" data-go="norms">' + esc(t('norms')) + '</button>' : '') +
      (s && isAdmin() ? '<button class="btn grow" data-go="admin">' + esc(t('admin')) + '</button>' : '') +
      (state.sites.length > 1 ? '<button class="btn grow" id="mSite">' + esc(t('choose_site')) + '</button>' : '') + '</div></div>' +
    '<div class="card"><div class="row">' + '<button class="btn grow" data-go="help">❔ ' + esc(t('help_page')) + '</button>' +
      (s && (can('manage_team') || isAdmin()) ? '<button class="btn grow" data-go="team">👥 ' + esc(t('my_people')) + '</button>' : '') +
      (s && canSeePlans() ? '<button class="btn grow" id="mPlan">📐 ' + esc(t('planned_quantities')) + '</button>' : '') +
      (s && (can('set_targets') || isAdmin()) ? '<button class="btn grow" id="mTargets">🎯 ' + esc(t('plan_targets')) + '</button>' : '') +
      (s && (can('loc_dashboard') || can('exec_dashboard')) ? '<button class="btn grow" id="mPeriod">📋 ' + esc(t('summary')) + '</button>' : '') +
      (s && canQs() ? '<button class="btn grow" data-go="qs">📐 ' + esc(t('qs_screen')) + '</button>' : '') +
      (s ? '<button class="btn grow" data-go="stops">⛔ ' + esc(t('stopped_days')) + '</button>' : '') +
      (s && canSetRates() ? '<button class="btn grow" data-go="rates">💰 ' + esc(t('labour_rates')) + '</button>' : '') +
      (s && !plantNav() && canPlant() ? '<button class="btn grow" data-go="plant">🏗️ ' + esc(t('plant_screen')) + '</button>' : '') +
      (s && canRollups() ? '<button class="btn grow" data-go="rollups">🧩 ' + esc(t('combined_reports')) + '</button>' : '') +
      (s && state.sites.length > 1 && (can('all_sites') || can('exec_dashboard')) ? '<button class="btn grow" id="mAll">🌐 ' + esc(t('all_sites')) + '</button>' : '') + '</div></div>' +
    '<div class="card"><h2><label for="mLang">' + esc(t('language')) + '</label></h2><select id="mLang">' + LANGS.map(([k, n]) => '<option value="' + k + '"' + (k === lang ? ' selected' : '') + '>' + n + '</option>').join('') + '</select><p class="hint">' + esc(t('machine_translated')) + '</p>' +
      '<label class="row" style="align-items:center;gap:8px;margin-top:10px;min-height:44px"><input type="checkbox" id="mSun"' + (document.documentElement.classList.contains('sun') ? ' checked' : '') + '> ' + esc(t('sunlight_mode')) + '</label></div>' +
    reminderCardHtml() +
    '<div class="card"><h2>' + esc(t('change_password')) + '</h2><div class="row"><div class="grow"><label class="f" for="mPw">' + esc(t('new_password')) + '</label><input id="mPw" type="password" autocomplete="new-password" minlength="8"></div><button class="btn" id="mPwBtn">' + esc(t('save')) + '</button></div></div>' +
    '<div class="card"><p class="mute" style="margin:0 0 10px">' + esc(t('waiting_n', { n: queue().length })) + ' · ' + esc(t('build')) + ' ' + APP_BUILD + '</p><button class="btn d block" id="mOut">' + esc(t('sign_out')) + '</button></div>';
}
function bindMore(root){
  const ms = $('#mSite', root); if(ms) ms.addEventListener('click', () => $('#siteBtn').click());
  const mt = $('#mTargets', root); if(mt) mt.addEventListener('click', () => openTargets());
  const mq = $('#mPlan', root); if(mq) mq.addEventListener('click', () => { planState.tab = 'set'; go('plan'); });
  const mp = $('#mPeriod', root); if(mp) mp.addEventListener('click', () => openSummary());
  const ma = $('#mAll', root); if(ma) ma.addEventListener('click', () => openPortfolio());
  $('#mLang', root).addEventListener('change', (e) => setLang(e.target.value));
  $('#mSun', root).addEventListener('change', (e) => { document.documentElement.classList.toggle('sun', e.target.checked); store.set('wf-sun', e.target.checked); $('#sunBtn').setAttribute('aria-pressed', e.target.checked); });
  $('#mPwBtn', root).addEventListener('click', async () => {
    const v = $('#mPw', root).value; if(v.length < 8){ toast(t('e_PASSWORD_8_CHARACTERS')); return; }
    const { error } = await sb.auth.updateUser({ password: v }); if(error) toast(errText(error)); else { $('#mPw', root).value = ''; toast(t('saved')); }
  });
  $('#mOut', root).addEventListener('click', signOut);
  bindReminder(root);
}
function daysLabel(days){
  if(days.length === 7) return t('every_day');
  if(!days.length) return t('pick_days');
  return [1, 2, 3, 4, 5, 6, 7].filter((d) => days.includes(d)).map(dayName).join(', ');
}
function reminderCardHtml(){
  const me = state.me; if(!me) return '';
  const days = me.remind_days && me.remind_days.length ? me.remind_days : [1, 2, 3, 4, 6, 7];
  const on = !!me.remind_at;
  const notes = 'Notification' in window;
  return '<div class="card" id="mRem"><h2>⏰ ' + esc(t('my_reminder')) + helpBtn('h_reminder') + '</h2>' +
    '<p class="mute" style="margin:-4px 0 10px">' + esc(t('my_reminder_sub')) + '</p>' +
    '<div class="row" style="align-items:flex-end"><div><label class="f" for="mRemT">' + esc(t('remind_time')) + '</label><input type="time" id="mRemT" value="' + esc(me.remind_at || '17:00') + '" style="min-width:130px"></div></div>' +
    '<label class="f" style="margin-top:10px">' + esc(t('remind_days')) + '</label><details class="dd" id="mRemDD"><summary id="mRemSum">' + esc(daysLabel(days)) + '</summary><div class="dd-menu" id="mRemD">' +
      [1, 2, 3, 4, 5, 6, 7].map((d) => '<label class="dd-opt"><input type="checkbox" data-d="' + d + '"' + (days.includes(d) ? ' checked' : '') + '> ' + esc(dayName(d)) + '</label>').join('') + '</div></details>' +
    '<div class="row" style="margin-top:12px"><button class="btn p grow" id="mRemSave">' + esc(on ? t('save') : t('remind_on')) + '</button>' +
      (on ? '<button class="btn grow" id="mRemOff">' + esc(t('remind_off')) + '</button>' : '') + '</div>' +
    (on ? '<p class="hint">' + esc(t('remind_set', { time: me.remind_at, days: days.map(dayName).join(', ') })) + '</p>' +
      '<h3 style="margin:14px 0 6px;font-size:15px">' + esc(t('remind_phone')) + '</h3><p class="mute" style="margin:0 0 8px">' + esc(t('remind_phone_sub')) + '</p>' +
      '<div class="row"><button class="btn grow" id="mRemIcs">📅 ' + esc(t('remind_ics')) + '</button>' +
      '<a class="btn grow" id="mRemG" target="_blank" rel="noopener" href="' + esc(reminderGoogleUrl(me.remind_at, days, location.origin + location.pathname)) + '">📆 Google Calendar</a></div>' +
      (notes && Notification.permission === 'default' ? '<button class="btn block" id="mRemN" style="margin-top:8px">🔔 ' + esc(t('remind_allow')) + '</button>' : '') +
      (notes && Notification.permission === 'denied' ? '<p class="hint">' + esc(t('remind_denied')) + '</p>' : '') : '') +
    '</div>';
}
function bindReminder(root){
  const box = $('#mRem', root); if(!box) return;
  const picked = () => $$('#mRemD [data-d]', box).filter((b) => b.checked).map((b) => +b.dataset.d);
  $('#mRemD', box).addEventListener('change', () => { $('#mRemSum', box).textContent = daysLabel(picked()); });
  // Close the day list when tapping anywhere else.
  document.addEventListener('click', function shut(e){ const dd = $('#mRemDD'); if(!dd){ document.removeEventListener('click', shut); return; } if(dd.open && !dd.contains(e.target)) dd.open = false; });
  const save = async (time) => {
    const days = picked();
    try{
      const r = await rpc('set_my_reminder', { p_time: time, p_days: days });
      state.me.remind_at = r.remind_at; if(r.remind_days && r.remind_days.length) state.me.remind_days = r.remind_days;
      store.set('wf-reminded:' + todayStr(), false);
      toast(time ? t('remind_saved', { time: r.remind_at }) : t('remind_stopped'));
      if(time && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {}).then(() => renderMore());
      else renderMore();
    }catch(e){ toast(errText(e)); }
  };
  $('#mRemSave', box).addEventListener('click', () => { const v = $('#mRemT', box).value; if(!v){ toast(t('remind_time')); return; } save(v); });
  const off = $('#mRemOff', box); if(off) off.addEventListener('click', () => save(''));
  const ics = $('#mRemIcs', box); if(ics) ics.addEventListener('click', () => {
    downloadText('AHCD-report-reminder.ics', reminderIcs(state.me.remind_at, state.me.remind_days, location.origin + location.pathname), 'text/calendar');
    toast(t('remind_ics_done'), 5000);
  });
  const nb = $('#mRemN', box); if(nb) nb.addEventListener('click', async () => { try{ await Notification.requestPermission(); }catch(e){} renderMore(); });
}
function renderMore(){ $('#view').innerHTML = moreHtml(); bindMore($('#view')); }

/* ================================================================ ADMIN */
const ROLES = ['chargehand', 'super_foreman', 'engineer', 'manager', 'project_manager', 'executive', 'quantity_surveyor', 'plant_manager', 'plant_supervisor'];
let adminTab = 'settings', adminData = null, adminSeq = 0;
// build 4.0: a folding section; the ones a person opened stay open when the page draws again
const foldOpen = new Set();
function foldSec(key, title, sub, inner, open){
  return '<details class="sg" data-fold="' + esc(key) + '"' + (foldOpen.has(key) || (open && !foldOpen.has('-' + key)) ? ' open' : '') + '><summary><span class="sg-title">' + esc(title) + '</span>' + (sub ? '<span class="sg-sub">' + esc(sub) + '</span>' : '') + '</summary>' + inner + '</details>';
}
document.addEventListener('toggle', (e) => { const d = e.target; if(!d || !d.dataset || !d.dataset.fold) return; const k = d.dataset.fold;
  if(d.open){ foldOpen.add(k); foldOpen.delete('-' + k); } else { foldOpen.delete(k); foldOpen.add('-' + k); } }, true);
async function renderAdmin(){
  const my = ++adminSeq;
  if(!isAdmin()){ go('more'); return; }
  $('#view').innerHTML = '<div class="admin-head"><div class="row" style="align-items:center;gap:10px;margin-bottom:6px"><button class="btn s" id="aBack">← ' + esc(t('back')) + '</button>' +
    '<h1 style="font-size:20px;margin:0">' + esc(t('admin')) + ': ' + esc(site().name) + '</h1></div>' +
    '<div class="tabs" id="aTabs">' + [['settings', t('site_settings')], ['people', t('people')], ['ticks', t('permissions')], ['locations', t('locations')], ['lists', t('lists')]].concat(state.me.is_main_admin ? [['sites', t('sites')]] : []).concat([['backup', '💾 ' + t('backup')], ['bin', '🗑 ' + t('recently_deleted')]])
      .map(([k, n]) => '<button class="chip" data-tab="' + k + '" aria-pressed="' + (adminTab === k) + '">' + esc(n) + '</button>').join('') + '</div></div><div id="aBody"><p class="empty">' + esc(t('loading')) + '</p></div>';
  $('#aBack').addEventListener('click', () => go('more'));
  $('#aTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if(!b) return; adminTab = b.dataset.tab; renderAdmin(); });
  try{ adminData = await rpc('admin_site', { p_site: state.siteId }); }catch(e){ $('#aBody').innerHTML = '<p class="err">' + esc(errText(e)) + '</p>'; return; }
  if(state.view !== 'admin' || my !== adminSeq) return;   // a newer render has started: let it finish alone
  ({ settings: adminSettings, people: adminPeople, ticks: adminTicks, locations: adminLocations, lists: adminLists, sites: adminSites, backup: adminBackup, bin: adminBin }[adminTab] || adminSettings)($('#aBody'));
}
const reloadAdmin = async () => { await loadSite().catch(() => {}); render(); };   // render() also updates the site name in the header
// Adding people, passwords and switching off all run as database functions: no Edge Function to set up.
async function callUsersFn(body){
  if(body.action === 'create') return rpc('admin_create_person', { p_site: body.site_id, p_login: body.login, p_password: body.password,
    p_full_name: body.full_name, p_role: body.role, p_is_admin: !!body.is_admin, p_locations: body.locations || [] });
  if(body.action === 'reset_password') return rpc('admin_reset_password', { p_user: body.user_id, p_password: body.password });
  if(body.action === 'set_active') return rpc('admin_set_active', { p_user: body.user_id, p_active: !!body.active });
  throw new Error('BAD_ACTION');
}
// Site settings: the configuration page (branding, project details, report numbers, working day, rules, language).
function adminSettings(el){
  const S = Object.assign({}, adminData.settings || {});
  let logo = S.logo || '';
  const inp = (id, key, label, ph, max, help) => '<div class="grow" style="min-width:200px"><label class="f" for="' + id + '">' + esc(label) + (help ? helpBtn(help) : '') + '</label><input id="' + id + '" data-s="' + key + '" maxlength="' + (max || 120) + '" value="' + esc(S[key] ?? '') + '" placeholder="' + esc(ph || '') + '"></div>';
  const group = (title, sub, body, open) => '<details class="sg"' + (open ? ' open' : '') + '><summary><span class="sg-title">' + esc(title) + '</span><span class="sg-sub">' + esc(sub) + '</span></summary><div class="card">' + body + '</div></details>';
  el.innerHTML =
    group(t('sg_brand'), t('sg_brand_sub'),
      '<label class="f">' + esc(t('site_logo')) + '</label><div class="logo-preview"><img id="ssLogo" alt=""></div>' +
      '<div class="row"><label class="btn s">⬆ ' + esc(t('upload_logo')) + '<input type="file" accept="image/png,image/jpeg,image/webp" id="ssLogoIn" hidden></label><button type="button" class="btn s" id="ssLogoDel">' + esc(t('use_company_logo')) + '</button></div>' +
      '<p class="hint">' + esc(t('logo_help')) + '</p>' +
      '<div class="row">' + inp('ssName', 'name', t('site_name'), '', 80, 'h_s_name') + inp('ssProj', 'project_name', t('project_name'), 'Al Hamra Waterfront', 120, 'h_s_project') + '</div>' +
      '<div class="row">' + inp('ssCode', 'project_code', t('project_code'), '18039', 30, 'h_s_code') + inp('ssClient', 'client', t('client'), '', 120, 'h_s_heading') + '</div>' +
      '<div class="row">' + inp('ssMc', 'main_contractor', t('main_contractor'), '', 120, 'h_s_heading') + inp('ssCons', 'consultant', t('consultant'), '', 120, 'h_s_heading') + '</div>', true) +
    group(t('sg_reports'), t('sg_reports_sub'),
      '<div class="row">' + inp('ssPrefix', 'report_prefix', t('report_prefix'), S.code, 12, 'h_s_prefix') +
        '<div class="grow" style="min-width:200px"><label class="f" for="ssHours">' + esc(t('default_hours')) + helpBtn('h_s_hours') + '</label><input id="ssHours" data-s="default_hours" type="number" inputmode="decimal" min="1" max="16" step="0.5" value="' + esc(S.default_hours ?? 8) + '"></div>' +
        '<div class="grow" style="min-width:200px"><label class="f" for="ssCut">' + esc(t('cutoff_time')) + helpBtn('h_s_cutoff') + '</label><input id="ssCut" data-s="cutoff_time" type="time" value="' + esc(S.cutoff_time || '') + '"></div></div>' +
      '<p class="hint" id="ssPrefixEg"></p><p class="hint">' + esc(t('cutoff_help')) + '</p>' +
      '<label class="f">' + esc(t('days_off')) + helpBtn('h_s_days_off') + '</label><div class="chips" id="ssDaysOff">' + [1, 2, 3, 4, 5, 6, 7].map((k) => '<button type="button" class="chip" data-off="' + k + '" aria-pressed="' + (S.days_off || [5]).includes(k) + '">' + esc(dayName(k)) + '</button>').join('') + '</div>' +
      '<div style="max-width:320px;margin-top:8px"><label class="f" for="ssOt">' + esc(t('ot_factor')) + helpBtn('h_s_ot_factor') + '</label><input id="ssOt" type="number" inputmode="decimal" min="1" max="3" step="0.05" value="' + esc(S.ot_factor ?? 1.25) + '"></div>' +
      '<div style="max-width:320px;margin-top:8px"><label class="f" for="ssOff">' + esc(t('offday_factor')) + helpBtn('h_s_offday_factor') + '</label><input id="ssOff" type="number" inputmode="decimal" min="1" max="3" step="0.05" value="' + esc(S.offday_factor ?? 1.5) + '"></div>') +
    group('⏱ ' + t('sg_deadlines'), t('sg_deadlines_sub'),
      '<div class="row"><div class="grow" style="min-width:200px"><label class="f" for="ssAreaDue">' + esc(t('area_due')) + helpBtn('h_s_area_due') + '</label><input id="ssAreaDue" data-s="area_due_time" type="time" value="' + esc(S.area_due_time || '') + '"></div>' +
      '<div class="grow" style="min-width:200px"><label class="f" for="ssMgrDue">' + esc(t('manager_due')) + helpBtn('h_s_manager_due') + '</label><input id="ssMgrDue" data-s="manager_due_time" type="time" value="' + esc(S.manager_due_time || '') + '"></div></div>' +
      '<p class="hint">' + esc(t('deadlines_help')) + '</p>') +
    group('🏗️ ' + t('sg_plant'), t('sg_plant_sub'),
      '<label class="chk"><input type="checkbox" id="ssPlant"' + (S.plant_team ? ' checked' : '') + '> ' + esc(t('rule_plant_team')) + helpBtn('h_s_plant_team') + '</label>' +
      '<label class="chk"><input type="checkbox" id="ssLevel"' + (S.reports_by_level !== false ? ' checked' : '') + '> ' + esc(t('rule_reports_by_level')) + '</label><p class="hint" style="margin:0 0 6px">' + esc(t('rule_reports_by_level_help')) + '</p>' +
      '<div style="max-width:320px;margin-top:8px"><label class="f" for="ssPlantDue">' + esc(t('plant_due')) + helpBtn('h_s_plant_due') + '</label><input id="ssPlantDue" data-s="plant_due_time" type="time" value="' + esc(S.plant_due_time || '') + '"></div>') +
    group('📏 ' + t('sg_units'), t('sg_units_sub'),
      '<label class="f" for="ssUnits">' + esc(t('units_list')) + helpBtn('h_units') + '</label><input id="ssUnits" maxlength="300" value="' + esc(siteUnits().join(', ')) + '">' +
      '<p class="hint">' + esc(t('units_list_help')) + '</p>') +
    group(t('sg_rules'), t('sg_rules_sub'),
      '<label class="chk"><input type="checkbox" id="ssPhotos"' + (S.photos_required ? ' checked' : '') + '> ' + esc(t('rule_photos')) + helpBtn('h_s_photos') + '</label>' +
      '<div style="max-width:320px"><label class="f" for="ssIdle">' + esc(t('rule_idle')) + helpBtn('h_s_idle') + '</label><input id="ssIdle" type="number" inputmode="numeric" min="1" max="100" placeholder="' + esc(t('off')) + '" value="' + esc(S.idle_remark_pct ?? '') + '"></div>' +
      '<div style="max-width:320px"><label class="f" for="ssOver">' + esc(t('rule_over')) + '</label><input id="ssOver" type="number" inputmode="numeric" min="1" max="100" placeholder="' + esc(t('off')) + '" value="' + esc(S.over_plan_pct ?? '') + '"></div>' +
      '<p class="hint">' + esc(t('rules_help')) + '</p>' +
      '<label class="chk"><input type="checkbox" id="ssQs"' + (S.qs_screen ? ' checked' : '') + '> ' + esc(t('rule_qs_screen')) + '</label><p class="hint" style="margin:0">' + esc(t('rule_qs_screen_help')) + '</p>' +
        '<label class="chk"><input type="checkbox" id="ssAllLab"' + (S.report_all_labour ? ' checked' : '') + '> ' + esc(t('rule_all_labour')) + '</label><p class="hint" style="margin:0">' + esc(t('rule_all_labour_help')) + '</p>') +
    group('🌡️ ' + t('sg_weather'), t('sg_weather_sub'),
      '<div class="row">' + inp('ssLat', 'latitude', t('latitude'), '25.69', 12, 'h_s_position') + inp('ssLon', 'longitude', t('longitude'), '55.78', 12, 'h_s_position') + '</div>' +
      '<p class="hint">' + esc(t('position_help')) + '</p>' +
      '<label class="chk"><input type="checkbox" id="ssBreak"' + (S.midday_break !== false ? ' checked' : '') + '> ' + esc(t('rule_midday')) + '</label>') +
    group(t('sg_language'), t('sg_language_sub'),
      '<label class="f" for="ssLang">' + esc(t('default_language')) + helpBtn('h_s_language') + '</label><select id="ssLang">' + LANGS.map(([k, n]) => '<option value="' + k + '"' + (S.default_language === k ? ' selected' : '') + '>' + n + '</option>').join('') + '</select>' +
      '<p class="hint">' + esc(t('default_language_help')) + '</p>') +
    '<p class="err" id="ssErr" role="alert"></p><button class="btn p block" id="ssSave">' + esc(t('save_settings')) + '</button>' +
    (S.updated_at ? '<p class="hint">' + esc(t('last_changed', { n: S.updated_by || '', d: fmtDate(S.updated_at) + ' ' + fmtTime(S.updated_at) })) + '</p>' : '');
  const showLogo = () => { paintLogo($('#ssLogo', el), logo || companyLogo(), companyName()); $('#ssLogoDel', el).hidden = !logo; };
  const showPrefix = () => { const p = ($('#ssPrefix', el).value.trim() || S.code || '').toUpperCase(), l = (adminData.locations[0] || {}).code || 'TA';
    $('#ssPrefixEg', el).textContent = t('prefix_example', { code: p + '-' + l + '-0001' }); };
  showLogo(); showPrefix();
  $('#ssPrefix', el).addEventListener('input', showPrefix);
  $('#ssDaysOff', el).addEventListener('click', (e) => { const b = e.target.closest('[data-off]'); if(b) b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true'); });
  $('#ssLogoIn', el).addEventListener('change', async (e) => { const f = e.target.files[0]; if(!f) return; try{ logo = await shrinkLogo(f); showLogo(); }catch(x){ toast(t('e_BAD_LOGO')); } e.target.value = ''; });
  $('#ssLogoDel', el).addEventListener('click', () => { logo = ''; showLogo(); });
  $('#ssSave', el).addEventListener('click', async () => {
    const err = $('#ssErr', el); err.textContent = '';
    const p = { logo, photos_required: $('#ssPhotos', el).checked, idle_remark_pct: $('#ssIdle', el).value.trim(), default_language: $('#ssLang', el).value, midday_break: $('#ssBreak', el).checked, plant_team: $('#ssPlant', el).checked };
    p.over_plan_pct = $('#ssOver', el).value.trim();
    p.qs_screen = $('#ssQs', el).checked; p.report_all_labour = $('#ssAllLab', el).checked;
    if($('#ssLevel', el)) p.reports_by_level = $('#ssLevel', el).checked;
    if($('#ssUnits', el)){ const u = [...new Set($('#ssUnits', el).value.split(',').map((x) => x.trim()).filter(Boolean))];
      if(!u.length || u.length > 40 || u.some((x) => x.length > 12)){ err.textContent = t('units_bad'); return; } p.units = u; }
    $$('[data-s]', el).forEach((i) => { p[i.dataset.s] = i.value.trim(); });
    p.days_off = $$('#ssDaysOff [aria-pressed="true"]', el).map((b) => +b.dataset.off);
    const ot = parseFloat($('#ssOt', el).value);
    if(!(ot >= 1 && ot <= 3)){ err.textContent = t('ot_factor_bad'); return; }
    p.ot_factor = ot;
    const off = parseFloat($('#ssOff', el).value);
    if(!(off >= 1 && off <= 3)){ err.textContent = t('offday_factor_bad'); return; }
    p.offday_factor = off;
    p.report_prefix = (p.report_prefix || '').toUpperCase();
    if(p.report_prefix === (S.code || '')) p.report_prefix = '';
    const b = $('#ssSave', el); b.disabled = true;
    try{ adminData.settings = await rpc('admin_save_site_settings', { p_site: state.siteId, p });
      const boot = await rpc('app_bootstrap'); state.sites = boot.sites; await loadSite().catch(() => {}); render(); toast(t('saved')); }
    catch(x){ err.textContent = errText(x); b.disabled = false; }
  });
}
// After a QR code is made or cancelled, the people list shows it at once.
const refreshPeople = () => { if(state.view === 'admin' && adminTab === 'people') renderAdmin(); };
function adminPeople(el){
  const A = adminData, locName = (id) => (A.locations.find((l) => l.id === id) || {}).name || '';
  el.innerHTML = '<div class="row" style="margin-bottom:10px"><button class="btn p" id="pAdd">+ ' + esc(t('add_person')) + '</button></div>' +
    '<div class="sheet cards" style="max-height:none"><table class="people"><thead><tr><th>' + esc(t('name')) + '</th><th class="wide">' + esc(t('login_label')) + '</th><th>' + esc(t('role')) + '</th><th class="wide">' + esc(t('locations')) + '</th><th class="wide">' + esc(t('reports_to')) + '</th><th class="wide">' + esc(t('admin')) + '</th><th>' + esc(t('status')) + '</th></tr></thead><tbody>' +
    A.people.map((p) => '<tr tabindex="0" data-p="' + p.id + '"><td><b>' + esc(p.full_name) + '</b>' + (Object.keys(p.overrides).length ? ' <span class="badge b-warn">' + esc(t('own_ticks')) + '</span>' : '') + '</td><td class="num wide">' + esc(p.login_id) + '</td><td>' + esc(roleName(p.role)) + '</td>' +
      '<td class="wrap wide">' + esc(p.locations.map(locName).join(', ') || (['executive', 'project_manager', 'quantity_surveyor', 'plant_manager', 'plant_supervisor'].includes(p.role) ? t('all_locations') : '–')) + '</td><td class="wide">' + esc((A.people.find((x) => x.id === p.reports_to) || {}).full_name || '–') + '</td><td class="wide">' + (p.is_admin || p.is_main_admin ? '✓' : '') + '</td><td>' + (!p.active ? '<span class="badge b-bad">' + esc(t('switched_off')) + '</span>' : p.away ? '<span class="badge b-warn">🏖 ' + esc(t('away')) + '</span>' : p.active ? esc(t('active')) : '<span class="badge b-bad">' + esc(t('switched_off')) + '</span>') + '</td></tr>').join('') +
    '</tbody></table></div><p class="hint">' + esc(t('people_help')) + '</p><p class="hint">' + esc(t('readd_help')) + '</p>';
  $('#pAdd', el).addEventListener('click', () => personForm(null));
  rpc('admin_login_codes', { p_site: state.siteId }).then((codes) => { Object.entries(codes || {}).forEach(([id, c]) => { const td = $('tr[data-p="' + id + '"] td', el); if(td) td.insertAdjacentHTML('beforeend', ' <span class="badge b-warn" title="' + esc(t('qr_until', { d: fmtTime(c.expires_at) })) + '">📱 ' + esc(t('qr_open')) + '</span>'); }); }, () => {});
  el.querySelector('tbody').addEventListener('click', (e) => { const tr = e.target.closest('[data-p]'); if(tr) personForm(A.people.find((p) => p.id === tr.dataset.p)); });
  el.querySelector('tbody').addEventListener('keydown', (e) => { if(e.key === 'Enter'){ const tr = e.target.closest('[data-p]'); if(tr) personForm(A.people.find((p) => p.id === tr.dataset.p)); } });
}
function personForm(p){
  const A = adminData, isNew = !p;
  const locs = A.locations.filter((l) => l.active);
  const sel = new Set(p ? p.locations : []);
  const roleOpts = ROLES.map((r) => '<option value="' + r + '"' + (p && p.role === r ? ' selected' : '') + '>' + esc(roleName(r)) + '</option>').join('');
  openModal('<div class="mhead"><h2>' + esc(isNew ? t('add_person') : p.full_name) + '</h2><button class="close" data-close>×</button></div>' +
    (isNew ? '<div class="row"><div class="grow"><label class="f" for="pfLogin">' + esc(t('login_label')) + '</label><input id="pfLogin" autocapitalize="none" placeholder="WF1234"></div>' +
             '<div class="grow"><label class="f" for="pfPw">' + esc(t('first_password')) + '</label><input id="pfPw" minlength="8" placeholder="' + esc(t('pw_or_qr')) + '"></div></div>' : '') +
    '<div class="row" style="margin-top:8px"><div class="grow"><label class="f" for="pfName">' + esc(t('full_name')) + '</label><input id="pfName" value="' + esc(p ? p.full_name : '') + '"></div>' +
      '<div class="grow"><label class="f" for="pfRole">' + esc(t('role')) + '</label><select id="pfRole">' + roleOpts + '</select></div></div>' +
    '<div class="row" style="margin-top:8px"><div class="grow"><label class="f" for="pfTo">' + esc(t('reports_to')) + helpBtn('h_reports_to') + '</label><select id="pfTo"><option value="">–</option>' +
      A.people.filter((x) => x.active && (!p || x.id !== p.id) && x.role !== 'chargehand').map((x) => '<option value="' + x.id + '"' + (p && p.reports_to === x.id ? ' selected' : '') + '>' + esc(x.full_name + ' · ' + roleName(x.role)) + '</option>').join('') + '</select></div>' +
      '<div style="flex:0 1 150px"><label class="f" for="pfDue">' + esc(t('deadline')) + helpBtn('h_deadline') + '</label><input type="time" id="pfDue" value="' + esc(p && p.due_time || '') + '"></div></div>' +
    (isNew ? '' : '<label class="chk" style="margin-top:8px"><input type="checkbox" id="pfAway"' + (p.away ? ' checked' : '') + '> 🏖 ' + esc(t('away_tick')) + helpBtn('h_away') + '</label>') +
    '<label class="f" style="margin-top:10px">' + esc(t('locations')) + '</label><div class="chips" id="pfLocs">' + locs.map((l) => '<button type="button" class="chip" data-l="' + l.id + '" aria-pressed="' + sel.has(l.id) + '">' + esc(l.name) + '</button>').join('') + '</div>' +
    '<label class="row" style="align-items:center;gap:8px;margin-top:10px;min-height:44px"><input type="checkbox" id="pfAdmin"' + (p && p.is_admin ? ' checked' : '') + '> ' + esc(t('site_admin_tick')) + '</label>' +
    (isNew ? '' :
      '<details class="more"><summary>' + esc(t('own_ticks')) + '</summary><p class="hint">' + esc(t('own_ticks_help')) + '</p><table><tbody>' +
        shownPerms(A.permission_keys).map((k) => { const o = p.overrides[k.key]; const roleVal = A.role_permissions[p.role + ':' + k.key];
          return '<tr><td>' + esc(t('perm_' + k.key)) + '</td><td><select data-perm="' + k.key + '" style="min-width:150px"><option value=""' + (o === undefined ? ' selected' : '') + '>' + esc(t('as_role', { v: roleVal ? t('yes') : t('no') })) + '</option><option value="1"' + (o === true ? ' selected' : '') + '>' + esc(t('yes')) + '</option><option value="0"' + (o === false ? ' selected' : '') + '>' + esc(t('no')) + '</option></select></td></tr>'; }).join('') +
        '</tbody></table></details>' +
      '<button class="btn block" id="pfQr" style="margin-top:10px">📱 ' + esc(t('qr_button')) + '</button>' +
      '<details class="more"><summary>' + esc(t('password_and_access')) + '</summary><div class="row"><div class="grow"><label class="f" for="pfNewPw">' + esc(t('new_password')) + '</label><input id="pfNewPw" minlength="8"></div><button class="btn" id="pfReset">' + esc(t('reset_password')) + '</button></div>' +
        '<div class="row" style="margin-top:10px"><button class="btn ' + (p.active ? 'd' : '') + '" id="pfActive">' + esc(p.active ? t('switch_off') : t('switch_on')) + '</button><button class="btn d" id="pfRemove">' + esc(t('remove_from_site')) + '</button></div></details>') +
    '<p class="err" id="pfErr" role="alert"></p><button class="btn p block" id="pfSave">' + esc(t('save')) + '</button>',
    (box, close) => {
      const err = $('#pfErr', box);
      $('#pfLocs', box).addEventListener('click', (e) => { const b = e.target.closest('[data-l]'); if(!b) return; const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', on); on ? sel.add(b.dataset.l) : sel.delete(b.dataset.l); });
      const busy = async (fn) => { err.textContent = ''; try{ await fn(); }catch(e){ err.textContent = errText(e); } };
      $('#pfSave', box).addEventListener('click', () => busy(async () => {
        const name = $('#pfName', box).value.trim(), role = $('#pfRole', box).value, adm = $('#pfAdmin', box).checked;
        if(name.length < 2) throw new Error('NAME_NEEDED');
        if(isNew){
          const login = $('#pfLogin', box).value.trim(); let pw = $('#pfPw', box).value; const byQr = !pw;
          if(!login) throw new Error('BAD_LOGIN'); if(pw && pw.length < 8) throw new Error('PASSWORD_8_CHARACTERS');
          if(byQr) pw = uuid().replace(/-/g, '') + 'Q9';   // nobody knows it: the person signs in with the QR code
          const res = await callUsersFn({ action: 'create', site_id: state.siteId, login, full_name: name, role, password: pw, is_admin: adm, locations: [...sel] });
          const to = $('#pfTo', box).value, due = $('#pfDue', box).value;
          if(to || due) await rpc('admin_update_member', { p_site: state.siteId, p_user: res.id, p: { full_name: name, role, is_admin: adm, locations: [...sel], reports_to: to, due_time: due } }).catch(() => {});
          close(); toast(t(res.reinstated ? 'person_back' : 'person_added', { login: res.login })); reloadAdmin();
          if(byQr) qrForm({ id: res.id, full_name: name }, refreshPeople);
          return;
        }
        await rpc('admin_update_member', { p_site: state.siteId, p_user: p.id, p: { full_name: name, role, is_admin: adm, locations: [...sel], reports_to: $('#pfTo', box).value, due_time: $('#pfDue', box).value, away: $('#pfAway', box).checked } });
        for(const s of $$('[data-perm]', box)){
          const v = s.value === '' ? null : s.value === '1', old = p.overrides[s.dataset.perm];
          if((old === undefined ? null : old) !== v) await rpc('admin_set_user_perm', { p_site: state.siteId, p_user: p.id, p_perm: s.dataset.perm, p_allowed: v });
        }
        close(); toast(t('saved')); reloadAdmin();
      }));
      if(!isNew){
        $('#pfQr', box).addEventListener('click', () => { close(); qrForm(p, refreshPeople); });
        $('#pfReset', box).addEventListener('click', () => busy(async () => { const pw = $('#pfNewPw', box).value; if(pw.length < 8) throw new Error('PASSWORD_8_CHARACTERS');
          await callUsersFn({ action: 'reset_password', user_id: p.id, password: pw }); $('#pfNewPw', box).value = ''; toast(t('password_reset_done')); }));
        $('#pfActive', box).addEventListener('click', () => busy(async () => { await callUsersFn({ action: 'set_active', user_id: p.id, active: !p.active }); close(); toast(t('saved')); reloadAdmin(); }));
        $('#pfRemove', box).addEventListener('click', () => busy(async () => { if(!await confirmBox(t('remove_q', { n: p.full_name }), t('remove_from_site'))) return;
          await rpc('admin_remove_member', { p_site: state.siteId, p_user: p.id }); close(); toast(t('saved')); reloadAdmin(); }));
      }
    });
}
function adminTicks(el){
  const A = adminData;
  el.innerHTML = '<p class="mute" style="margin-top:0">' + esc(t('ticks_help')) + '</p><p class="phone-only hint">💻 ' + esc(t('ticks_on_computer')) + '</p><div class="sheet"><table class="perm-grid" style="min-width:860px"><thead><tr><th>' + esc(t('permission')) + '</th>' + ROLES.map((r) => '<th>' + esc(roleName(r)) + '</th>').join('') + '</tr></thead><tbody>' +
    shownPerms(A.permission_keys).map((k) => '<tr><td>' + esc(t('perm_' + k.key)) + '</td>' + ROLES.map((r) => '<td><input type="checkbox" aria-label="' + esc(roleName(r) + ': ' + t('perm_' + k.key)) + '" data-role="' + r + '" data-perm="' + k.key + '"' + (A.role_permissions[r + ':' + k.key] ? ' checked' : '') + '></td>').join('') + '</tr>').join('') +
    '</tbody></table></div>';
  el.addEventListener('change', async (e) => {
    const c = e.target.closest('input[data-role]'); if(!c) return;
    try{ await rpc('admin_set_role_perm', { p_site: state.siteId, p_role: c.dataset.role, p_perm: c.dataset.perm, p_allowed: c.checked }); A.role_permissions[c.dataset.role + ':' + c.dataset.perm] = c.checked; toast(t('saved'), 1200);
      const boot = await rpc('app_bootstrap'); state.sites = boot.sites; renderNav(); }
    catch(x){ c.checked = !c.checked; toast(errText(x)); }
  });
}
function adminLocations(el){
  const A = adminData;
  const rowH = (l) => '<tr data-id="' + (l.id || '') + '"><td><input data-k="code" value="' + esc(l.code || '') + '" maxlength="12" style="width:90px" aria-label="' + esc(t('code')) + '"></td><td><input data-k="name" value="' + esc(l.name || '') + '" maxlength="60" aria-label="' + esc(t('name')) + '"></td>' +
    '<td><input data-k="sort_order" type="number" value="' + esc(l.sort_order ?? 0) + '" style="width:80px" aria-label="' + esc(t('order')) + '"></td><td><input type="checkbox" data-k="active"' + (l.active !== false ? ' checked' : '') + ' aria-label="' + esc(t('active')) + '"></td><td><button class="btn s" data-save>' + esc(t('save')) + '</button>' +
    (l.id ? ' <button class="btn s" data-floors>🏢 ' + esc(t('floors_n', { n: (l.floors || []).length })) + '</button> <button class="btn s d" data-rmloc aria-label="' + esc(t('remove')) + ' ' + esc(l.name) + '">🗑</button>' : '') + '</td></tr>';
  el.innerHTML = '<p class="mute" style="margin-top:0">' + esc(t('locations_help')) + '</p>' + foldSec('locs', t('locations'), t('n_items', { n: A.locations.length }), '<div class="card"><div class="scroll"><table><thead><tr><th>' + esc(t('code')) + '</th><th>' + esc(t('name')) + '</th><th>' + esc(t('order')) + '</th><th>' + esc(t('active')) + '</th><th></th></tr></thead><tbody>' +
    A.locations.map(rowH).join('') + rowH({ sort_order: A.locations.length + 1 }) + '</tbody></table></div></div>', true);
  el.addEventListener('click', async (e) => {
    const fb = e.target.closest('[data-floors]');
    if(fb){ const l = A.locations.find((x) => x.id === fb.closest('tr').dataset.id); if(l) floorsForm(l); return; }
    const rm = e.target.closest('[data-rmloc]');
    if(rm){ const l = A.locations.find((x) => x.id === rm.closest('tr').dataset.id); if(!l || !await confirmBox(t('remove_loc_q', { n: l.name }), t('remove'))) return;
      try{ const res = await rpc('admin_remove_location', { p_site: state.siteId, p_loc: l.id }); toast(t('loc_' + res)); reloadAdmin(); }catch(x){ toast(errText(x)); } return; }
    const b = e.target.closest('[data-save]'); if(!b) return; const tr = b.closest('tr'), v = (k) => $('[data-k=' + k + ']', tr);
    try{ await rpc('admin_save_location', { p_site: state.siteId, p: { id: tr.dataset.id || null, code: v('code').value, name: v('name').value, sort_order: +v('sort_order').value || 0, active: v('active').checked } }); toast(t('saved')); reloadAdmin(); }
    catch(x){ toast(errText(x)); }
  });
}
// Floors / zones of one location, one per line, in the order they show on the report.
const PICK_KIND = { trades: 'trade', activities: 'activity', idle_reasons: 'idle', equipment_types: 'equipment' };
function floorsForm(l){
  openModal('<div class="mhead"><h2>🏢 ' + esc(l.name) + ': ' + esc(t('floors')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    '<p class="hint">' + esc(t('floors_help')) + '</p><textarea id="flList" rows="10" style="min-height:220px">' + esc((l.floors || []).join('\n')) + '</textarea>' +
    '<div class="row" style="margin:8px 0"><input id="flFrom" placeholder="L1" style="width:90px" aria-label="' + esc(t('floors_from')) + '"><span>→</span><input id="flTo" placeholder="L20" style="width:90px" aria-label="' + esc(t('floors_to')) + '"><button class="btn s" id="flMake" type="button">' + esc(t('floors_make')) + '</button></div>' +
    '<p class="err" id="flErr"></p><button class="btn p block" id="flSave">' + esc(t('save')) + '</button>',
    (box, close) => {
      $('#flMake', box).addEventListener('click', () => {
        const a = /^(\D*)(\d+)$/.exec($('#flFrom', box).value.trim()), b = /^(\D*)(\d+)$/.exec($('#flTo', box).value.trim());
        if(!a || !b || a[1] !== b[1] || +b[2] < +a[2] || +b[2] - +a[2] > 200){ $('#flErr', box).textContent = t('floors_range_bad'); return; }
        const out = []; for(let i = +a[2]; i <= +b[2]; i++) out.push(a[1] + i);
        const ta = $('#flList', box); ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + out.join('\n');
      });
      $('#flSave', box).addEventListener('click', async () => {
        const floors = [...new Set($('#flList', box).value.split('\n').map((x) => x.trim().slice(0, 40)).filter(Boolean))];
        try{ await rpc('admin_save_location', { p_site: state.siteId, p: { id: l.id, code: l.code, name: l.name, floors } }); close(); toast(t('saved')); reloadAdmin(); loadSite().catch(() => {}); }
        catch(x){ $('#flErr', box).textContent = errText(x); }
      });
    });
}
function adminLists(el){
  const A = adminData;
  const listBlock = (kind, title, items, extra) => foldSec('list-' + kind, title, t('n_items', { n: items.length }), '<div class="card" data-kind="' + kind + '"><div class="scroll"><table><tbody>' +
    items.map((x) => '<tr data-id="' + x.id + '"><td>' + (PICK_KIND[kind] ? picSpan(PICK_KIND[kind], x.key) : '') + esc(kind === 'agencies' ? x.name : L(x.labels, x.key)) + (kind === 'agencies' && x.kind ? ' <span class="badge b-none">' + esc(t('kind_' + x.kind)) + '</span>' : '') + (x.unit ? ' <span class="mute">(' + esc(x.unit) + ')</span>' : '') + (x.shared ? ' <span class="badge b-none">' + esc(t('shared')) + '</span>' : '') + (kind === 'idle_reasons' && x.party ? ' <span class="badge">' + esc(t('party_' + x.party)) + '</span>' : '') + '</td>' +
      '<td style="width:1%"><button class="btn s" data-edit>' + esc(t('edit')) + '</button></td></tr>').join('') +
    '</tbody></table></div><button class="btn ghost" data-new style="margin-top:8px">+ ' + esc(t('add')) + '</button>' + (extra || '') + '</div>');
  el.innerHTML = listBlock('agencies', t('agencies'), A.agencies) + listBlock('trades', t('trades'), A.trades) + listBlock('activities', t('activities'), A.activities) + listBlock('idle_reasons', t('idle_reasons'), A.idle_reasons) + listBlock('equipment_types', t('equipment_list'), A.equipment_types || []) +
    '<p class="hint">' + esc(t('lists_help')) + '</p>';
  ratesCard(el);
  el.addEventListener('click', (e) => {
    const card = e.target.closest('[data-kind]'); if(!card) return; const kind = card.dataset.kind;
    const tr = e.target.closest('tr[data-id]');
    if(e.target.closest('[data-edit]') && tr) listItemForm(kind, (kind === 'agencies' ? A.agencies : A[kind]).find((x) => x.id === tr.dataset.id));
    if(e.target.closest('[data-new]')) listItemForm(kind, null);
  });
}
function listItemForm(kind, item){
  const isAg = kind === 'agencies', isAct = kind === 'activities', isIdle = kind === 'idle_reasons';
  const lab = (item && item.labels) || {};
  openModal('<div class="mhead"><h2>' + esc(item ? t('edit') : t('add')) + '</h2><button class="close" data-close>×</button></div>' +
    (isAg ? '<label class="f" for="liName">' + esc(t('name')) + '</label><input id="liName" value="' + esc(item ? item.name : '') + '">' +
      '<label class="f" for="liKind" style="margin-top:8px">' + esc(t('contractor_kind')) + helpBtn('h_contractor_kind') + '</label><select id="liKind">' + KINDS.map((k) => '<option value="' + k + '"' + ((item ? item.kind || 'sub' : 'sub') === k ? ' selected' : '') + '>' + KIND_IC[k] + ' ' + esc(t('kind_' + k)) + '</option>').join('') + '</select>' +
      (canSetRates() ? '<h3 style="margin:14px 0 4px;font-size:15px">💰 ' + esc(t('contractor_rates_h')) + helpBtn('h_contractor_rates') + '</h3><p class="hint" style="margin:0 0 4px">' + esc(t('rate_own_hint')) + '</p><div id="liRates"><p class="mute">' + esc(t('loading')) + '</p></div>' + rateFromHtml('liFrom') +
        // build 4.3: a manpower supply firm may bill overtime or a day off at its plain rate
        '<div class="row" style="margin-top:10px"><div class="grow"><label class="f" for="liOt">' + esc(t('ag_ot_factor')) + '</label><input id="liOt" type="number" inputmode="decimal" min="1" max="3" step="0.05" placeholder="' + esc(num(siteSettings().ot_factor ?? 1.25, 2)) + '" value="' + esc(item && item.ot_factor != null ? item.ot_factor : '') + '"></div>' +
        '<div class="grow"><label class="f" for="liOff">' + esc(t('ag_offday_factor')) + '</label><input id="liOff" type="number" inputmode="decimal" min="1" max="3" step="0.05" placeholder="' + esc(num(siteSettings().offday_factor ?? 1.5, 2)) + '" value="' + esc(item && item.offday_factor != null ? item.offday_factor : '') + '"></div></div>' +
        '<p class="hint" style="margin:2px 0 0">' + esc(t('ag_factor_hint')) + '</p>' : '')
          : '<p class="hint" style="margin:0">' + esc(t('auto_translate_hint')) + '</p>' + LANGS.map(([k, n]) => '<label class="f" for="li_' + k + '" style="margin-top:6px">' + esc(n) + '</label><input id="li_' + k + '" dir="' + (k === 'ur' || k === 'ar' ? 'rtl' : 'ltr') + '" value="' + esc(lab[k] || '') + '">').join('')) +
    (isAct ? '<div class="row" style="margin-top:8px"><div class="grow"><label class="f" for="liUnit">' + esc(t('unit')) + helpBtn('h_units') + '</label><select id="liUnit">' + unitOptions(item ? item.unit : '') + '</select></div>' +
      '<div class="grow"><label class="f" for="liTrade">' + esc(t('main_trade')) + '</label><select id="liTrade"><option value="">–</option>' + adminData.trades.map((tr) => '<option value="' + esc(tr.key) + '"' + (item && item.main_trade_key === tr.key ? ' selected' : '') + '>' + esc(L(tr.labels, tr.key)) + '</option>').join('') + '</select></div></div>' : '') +
    (isIdle ? '<label class="f" for="liParty" style="margin-top:8px">' + esc(t('party_h')) + '</label><select id="liParty">' + ['client', 'us', 'sub', 'neutral'].map((k) => '<option value="' + k + '"' + (((item && item.party) || 'us') === k ? ' selected' : '') + '>' + esc(t('party_' + k)) + '</option>').join('') + '</select>' : '') +
    (item ? '<label class="row" style="align-items:center;gap:8px;margin-top:10px;min-height:44px"><input type="checkbox" id="liActive"' + (item.active !== false ? ' checked' : '') + '> ' + esc(t('active')) + '</label>' : '') +
    (item && item.shared && !state.me.is_main_admin ? '<p class="hint">' + esc(t('shared_main_admin_only')) + '</p>' : '') +
    '<p class="err" id="liErr"></p><button class="btn p block" id="liSave">' + esc(t('save')) + '</button>',
    (box, close) => { if(isAg) fillAgRates(box, item);
      if(!isAg) glossBind($('#li_en', box), { hi: $('#li_hi', box), ur: $('#li_ur', box), ar: $('#li_ar', box) });
      $('#liSave', box).addEventListener('click', async () => {
      try{
        const act = $('#liActive', box) ? $('#liActive', box).checked : true;
        if(isAg){
          const ap = { id: item ? item.id : null, name: $('#liName', box).value, kind: $('#liKind', box).value, active: act };
          if($('#liOt', box)){ ap.ot_factor = $('#liOt', box).value.trim(); ap.offday_factor = $('#liOff', box).value.trim();
            if([ap.ot_factor, ap.offday_factor].some((v) => v !== '' && !(+v >= 1 && +v <= 3))) throw new Error('BAD_FACTOR'); }
          const agId = await rpc('admin_save_agency', { p_site: state.siteId, p: ap });
          if($('#liRates [data-rt], #liRates [data-sr]', box)) await saveRateRows($('#liRates', box), agId, $('#liFrom', box).value);
        }
        else{
          const labels = Object.fromEntries(LANGS.map(([k]) => [k, $('#li_' + k, box).value.trim()]).filter(([, v]) => v));
          if(!labels.en) throw new Error('NAME_NEEDED');
          await rpc('admin_save_list_item', { p_site: state.siteId, p_kind: kind, p: { id: item ? item.id : null, labels, active: act,
            unit: isAct ? $('#liUnit', box).value : null, main_trade_key: isAct ? $('#liTrade', box).value || null : null, party: isIdle ? $('#liParty', box).value : null } });
        }
        close(); toast(t('saved')); reloadAdmin();
      }catch(e){ $('#liErr', box).textContent = errText(e); }
    }); });
}
// build 3.6: the contractor's own rate per trade, right on its form
async function fillAgRates(box, item){
  const el = $('#liRates', box); if(!el) return;
  let rates = []; try{ rates = await rpc('labour_rates', { p_site: state.siteId }); }catch(e){ el.innerHTML = '<p class="err">' + esc(errText(e)) + '</p>'; return; }
  const subRates = await loadSubRates(), id = item ? item.id : '__new__';
  // build 3.8: a subcontractor gets unit rates per activity, everyone else hourly rates per trade
  const draw = () => {
    const kind = $('#liKind', box).value;
    const A = Object.assign({}, adminData, { agencies: (adminData.agencies || []).filter((a) => a.id !== id).concat([{ id, kind, name: '' }]) });
    el.innerHTML = kind === 'sub' && !item ? '<p class="hint">' + esc(t('sub_rates_after_save')) + '</p>' : rateRowsHtml(A, rates, id, subRates);
  };
  draw();
  $('#liKind', box).addEventListener('change', draw);
}
function adminSites(el){
  const C = adminData.company || {};
  let clogo = C.logo || '';
  el.innerHTML = foldSec('company', t('company'), C.name || '', '<div class="card"><p class="hint" style="margin-top:0">' + esc(t('company_help')) + '</p>' +
    '<div class="logo-preview"><img id="coLogo" alt=""></div><div class="row"><label class="btn s">⬆ ' + esc(t('upload_logo')) + '<input type="file" accept="image/png,image/jpeg,image/webp" id="coLogoIn" hidden></label><button type="button" class="btn s" id="coLogoDel">' + esc(t('standard_logo')) + '</button></div>' +
    '<div class="row" style="margin-top:8px"><div class="grow"><label class="f" for="coName">' + esc(t('company_name')) + '</label><input id="coName" maxlength="80" value="' + esc(C.name || '') + '"></div><button class="btn p" id="coSave">' + esc(t('save')) + '</button></div><p class="err" id="coErr"></p></div>') +
    foldSec('efflimits', t('eff_limits'), effKeyText(), '<div class="card"><p class="hint" style="margin-top:0">' + esc(t('eff_limits_help')) + '</p>' + effKey() + '</div>') +
    foldSec('sites', t('sites'), t('n_items', { n: state.sites.length }), '<div class="card"><table><tbody>' + state.sites.map((s) => '<tr><td><b>' + esc(s.code) + '</b></td><td>' + esc(s.name) + '</td><td style="width:1%">' +
      (state.sites.length > 1 ? '<button class="btn s d" data-delsite="' + s.id + '">🗑 ' + esc(t('delete')) + '</button>' : '') + '</td></tr>').join('') + '</tbody></table></div>', true) +
    foldSec('addsite', t('add_site'), '', '<div class="card"><div class="row"><div style="flex:0 1 120px"><label class="f" for="nsCode">' + esc(t('code')) + '</label><input id="nsCode" maxlength="12" placeholder="WF2"></div>' +
    '<div class="grow"><label class="f" for="nsName">' + esc(t('name')) + '</label><input id="nsName" maxlength="80"></div></div>' +
    '<label class="f" for="nsFrom" style="margin-top:8px">' + esc(t('copy_from')) + '</label><select id="nsFrom"><option value="">' + esc(t('start_empty')) + '</option>' + state.sites.map((s) => '<option value="' + s.id + '"' + (s.id === state.siteId ? ' selected' : '') + '>' + esc(s.code + ' · ' + s.name) + '</option>').join('') + '</select>' +
    '<div id="nsWhat" class="chk-grid">' + [['settings', t('copy_settings')], ['locations', t('copy_locations')], ['lists', t('copy_lists')], ['norms', t('copy_norms')], ['ticks', t('copy_ticks')], ['people', t('copy_people')]]
      .map(([k, n]) => '<label class="chk"><input type="checkbox" data-c="' + k + '" checked> ' + esc(n) + '</label>').join('') + '</div>' +
    '<p class="hint">' + esc(t('copy_help')) + '</p><button class="btn p block" id="nsAdd">' + esc(t('add_site')) + '</button><p class="err" id="nsErr"></p></div>');
  const showC = () => { paintLogo($('#coLogo', el), clogo, $('#coName', el).value || companyName()); $('#coLogoDel', el).hidden = !clogo; };
  showC();
  $('#coLogoIn', el).addEventListener('change', async (e) => { const f = e.target.files[0]; if(!f) return; try{ clogo = await shrinkLogo(f); showC(); }catch(x){ toast(t('e_BAD_LOGO')); } e.target.value = ''; });
  $('#coLogoDel', el).addEventListener('click', () => { clogo = ''; showC(); });
  $('#nsFrom', el).addEventListener('change', (e) => { $('#nsWhat', el).hidden = !e.target.value; });
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-delsite]'); if(!b) return;
    const s = state.sites.find((x) => x.id === b.dataset.delsite);
    const ok = await passwordBox(t('delete_site_q', { n: s.code + ' · ' + s.name }), t('delete_site_help'));
    if(!ok) return;
    try{ await rpc('admin_delete_site', { p_site: s.id, p_password: ok.password });
      const boot = await rpc('app_bootstrap'); state.sites = boot.sites; if(state.siteId === s.id){ state.siteId = state.sites[0].id; store.set('wf-site', state.siteId); }
      toast(t('deleted')); await reloadAdmin(); }
    catch(x){ toast(errText(x)); }
  });
  $('#coSave', el).addEventListener('click', async () => {
    try{ await rpc('admin_save_company', { p: { name: $('#coName', el).value, logo: clogo } }); await refreshBranding(); adminData.company = Object.assign({}, C, { name: $('#coName', el).value, logo: clogo }); toast(t('saved')); }
    catch(e){ $('#coErr', el).textContent = errText(e); }
  });
  $('#nsAdd', el).addEventListener('click', async () => {
    const from = $('#nsFrom', el).value || null, what = {}; $$('[data-c]', el).forEach((c) => { what[c.dataset.c] = c.checked; });
    try{ const id = await rpc('admin_create_site', { p_code: $('#nsCode', el).value, p_name: $('#nsName', el).value, p_copy_from: from, p_copy: what });
      const boot = await rpc('app_bootstrap'); state.sites = boot.sites; state.siteId = id; store.set('wf-site', id); adminTab = 'locations'; await reloadAdmin(); toast(t('saved')); }
    catch(e){ $('#nsErr', el).textContent = errText(e); }
  });
}

// Recently deleted: reports (and, for the main admin, sites) kept 30 days, and the log of deletes.
// build 4.0: Backup. All of this site's data, one sheet (or CSV file) per table, for analysts. Nothing is restored from it.
function adminBackup(el){
  el.innerHTML = '<div class="card"><h2>💾 ' + esc(t('backup')) + '</h2><p class="hint" style="margin-top:0">' + esc(t('backup_help')) + '</p>' +
    '<div class="row" style="gap:8px"><button class="btn p" id="bkX">📊 ' + esc(t('backup_excel')) + '</button><button class="btn" id="bkC">🗂 ' + esc(t('backup_csv')) + '</button></div>' +
    '<p class="mute" id="bkMsg" style="margin-bottom:0"></p></div>';
  const btns = () => [$('#bkX', el), $('#bkC', el)];
  const run = async (kind) => {
    const msg = $('#bkMsg', el); btns().forEach((b) => { b.disabled = true; }); msg.textContent = t('loading');
    try{
      const b = await rpc('admin_backup', { p_site: state.siteId });
      const flat = (v) => v == null ? '' : typeof v === 'object' ? JSON.stringify(v).slice(0, 32000) : v;
      const tables = Object.entries(b.tables || {}).map(([name, rows]) => [name, (rows || []).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, flat(v)])))]);
      const name = 'AHCD backup ' + site().code + ' ' + todayStr();
      if(kind === 'xlsx'){
        const X = await loadXlsx(), wb = X.utils.book_new();
        X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([['Site', site().name], ['Made', fmtTime(b.made_at)], ['By', b.made_by || ''], [], ['Table', 'Rows']].concat(tables.map(([n, r]) => [n, r.length]))), 'about');
        tables.forEach(([n, rows]) => X.utils.book_append_sheet(wb, rows.length ? X.utils.json_to_sheet(rows) : X.utils.aoa_to_sheet([['(empty)']]), n.slice(0, 31)));
        X.writeFile(wb, name + '.xlsx');
      } else {
        downloadBlob(zipFiles(tables.map(([n, rows]) => [n + '.csv', '\ufeff' + toCsv(rows)])), name + '.zip');
      }
      msg.textContent = t('backup_done', { n: tables.length });
    }catch(x){ msg.textContent = errText(x); }
    btns().forEach((b) => { b.disabled = false; });
  };
  $('#bkX', el).addEventListener('click', () => run('xlsx'));
  $('#bkC', el).addEventListener('click', () => run('csv'));
}
// A plain .zip (stored, not compressed) of text files, so the CSV backup needs no extra library.
function zipFiles(files){
  const enc = new TextEncoder();
  if(!zipFiles.t) zipFiles.t = Array.from({ length: 256 }, (_, n) => { let c = n; for(let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const T = zipFiles.t, crc = (b) => { let c = 0xFFFFFFFF; for(let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const le = (n, len) => { const a = new Uint8Array(len); for(let i = 0; i < len; i++) a[i] = (n >>> (8 * i)) & 255; return a; };
  const parts = [], central = []; let off = 0;
  files.forEach(([name, text]) => {
    const nb = enc.encode(name), data = enc.encode(text), c = crc(data);
    const head = [le(0x04034b50, 4), le(20, 2), le(0x0800, 2), le(0, 2), le(0, 2), le(0x21, 2), le(c, 4), le(data.length, 4), le(data.length, 4), le(nb.length, 2), le(0, 2), nb];
    central.push(le(0x02014b50, 4), le(20, 2), le(20, 2), le(0x0800, 2), le(0, 2), le(0, 2), le(0x21, 2), le(c, 4), le(data.length, 4), le(data.length, 4), le(nb.length, 2), le(0, 2), le(0, 2), le(0, 2), le(0, 2), le(0, 4), le(off, 4), nb);
    head.forEach((x) => parts.push(x)); parts.push(data);
    off += head.reduce((n, x) => n + x.length, 0) + data.length;
  });
  const cdLen = central.reduce((n, x) => n + x.length, 0);
  return new Blob(parts.concat(central, [le(0x06054b50, 4), le(0, 2), le(0, 2), le(files.length, 2), le(files.length, 2), le(cdLen, 4), le(off, 4), le(0, 2)]), { type: 'application/zip' });
}
async function adminBin(el){
  el.innerHTML = skeleton();
  let b; try{ b = await rpc('admin_bin', { p_site: state.siteId }); }catch(e){ el.innerHTML = '<p class="err">' + esc(errText(e)) + '</p>'; return; }
  el.innerHTML = '<p class="mute" style="margin-top:0">' + esc(t('bin_help')) + '</p>' +
    foldSec('bin-reports', t('deleted_reports'), t('n_items', { n: b.reports.length }), '<div class="card">' + (b.reports.length ? '<div class="scroll"><table class="cards-sm"><thead><tr><th>' + esc(t('report_no')) + '</th><th>' + esc(t('date')) + '</th><th>' + esc(t('location')) + '</th><th>' + esc(t('deleted_by')) + '</th><th>' + esc(t('kept_until')) + '</th><th></th></tr></thead><tbody>' +
      b.reports.map((r) => '<tr><td class="num"><b>' + esc(r.code || '') + '</b></td><td class="num">' + esc(fmtDate(r.date)) + '</td><td>' + esc(r.location || '') + '</td><td>' + esc(r.by || '') + (r.reason ? '<br><span class="mute">' + esc(r.reason) + '</span>' : '') + '</td><td class="num">' + esc(fmtDate(r.until)) + '</td><td><button class="btn s" data-rr="' + r.id + '">↩ ' + esc(t('restore')) + '</button></td></tr>').join('') +
      '</tbody></table></div>' : '<p class="mute">' + esc(t('bin_empty')) + '</p>') + '</div>', true) +
    (b.sites.length ? foldSec('bin-sites', t('deleted_sites'), t('n_items', { n: b.sites.length }), '<div class="card"><table><tbody>' + b.sites.map((s) => '<tr><td><b>' + esc(s.code) + '</b> ' + esc(s.name) + '<br><span class="mute">' + esc(s.by || '') + ' · ' + esc(t('kept_until')) + ' ' + esc(fmtDate(s.until)) + '</span></td><td style="width:1%"><button class="btn s" data-rs="' + s.id + '">↩ ' + esc(t('restore')) + '</button></td></tr>').join('') + '</tbody></table></div>', true) : '') +
    '<details class="more"><summary>📜 ' + esc(t('delete_log')) + ' (' + b.log.length + ')</summary><div class="scroll"><table><tbody>' +
      b.log.map((l) => '<tr><td class="num">' + esc(fmtTime(l.at)) + '</td><td>' + esc(l.by || '') + '</td><td><b>' + esc(t('log_' + l.action)) + '</b> ' + esc(l.detail) + '</td></tr>').join('') + '</tbody></table></div></details>';
  binExtras(el, b);
  el.onclick = async (e) => {
    const rr = e.target.closest('[data-rr]'), rs = e.target.closest('[data-rs]'); if(!rr && !rs) return;
    try{
      if(rr) await rpc('admin_restore_report', { p_id: rr.dataset.rr });
      else { await rpc('admin_restore_site', { p_site: rs.dataset.rs }); const boot = await rpc('app_bootstrap'); state.sites = boot.sites; }
      toast(t('restored')); adminBin(el);
    }catch(x){ toast(errText(x)); }
  };
}

/* ================================================================= start */
/* Updates (build 3.2): every installed copy picks up a new deploy by itself.
   The app asks for a new version when it opens, when it is brought back to the screen and every 30 minutes.
   When one arrives it reloads at once, unless someone is typing a report or has a window open:
   then a bar offers "Update now" (the report draft is kept either way). */
if('serviceWorker' in navigator && location.protocol === 'https:'){
  const hadController = !!navigator.serviceWorker.controller; let reloading = false;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    const check = () => reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible') check(); });
    setInterval(check, 30 * 60 * 1000);
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if(!hadController || reloading) return;
    const busy = state.view === 'new' || Object.keys(planState.draft).length || document.querySelector('#modals .modal');
    if(!busy){ reloading = true; location.reload(); return; }
    if($('#updBar')) return;
    const bar = document.createElement('div'); bar.id = 'updBar'; bar.className = 'updbar';
    bar.innerHTML = '<span>✨ ' + esc(t('update_ready')) + '</span><button class="btn s p" type="button">' + esc(t('update_now')) + '</button>';
    bar.querySelector('button').addEventListener('click', () => { reloading = true; location.reload(); });
    document.body.appendChild(bar);
  });
}
// A Netlify address with a long code in front (abc123…--name.netlify.app) is one fixed deploy that never changes.
(function(){
  const m = /^[0-9a-f]{24}--(.+\.netlify\.app)$/.exec(location.hostname); if(!m) return;
  const url = 'https://' + m[1] + '/';
  const bar = document.createElement('div'); bar.className = 'frozenbar'; bar.setAttribute('role', 'alert');
  bar.innerHTML = '⚠️ ' + esc(t('frozen_copy')) + ' <a href="' + esc(url) + '">' + esc(m[1]) + '</a>';
  document.body.insertBefore(bar, document.body.firstChild);
})();
(async () => {
  applyLang();
  if(await qrSignInFromLink()) return;
  const { data } = await sb.auth.getSession();
  if(data && data.session) await start(false); else showAuth();
  sb.auth.onAuthStateChange((ev) => { if(ev === 'SIGNED_OUT' && state.me){ state.me = null; showAuth(); } });
})();
