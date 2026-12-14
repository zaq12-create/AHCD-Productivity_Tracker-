/* WF Labour & Productivity Tracker, build 2.
   One page, no framework, no build step (like the Site Observation Tracker).
   Every read and write goes through a database function (see sql/001_setup.sql),
   so the rules live in one place and each screen needs one request. */
'use strict';
const APP_BUILD = 2;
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
const pct = (e) => (e == null) ? '–' : Math.round(e * 100) + '%';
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
function effClass(e){ if(e == null) return 'b-none'; return e >= 0.95 ? 'b-good' : e >= 0.8 ? 'b-warn' : 'b-bad'; }
function effBadge(e, pending){
  if(e == null) return '<span class="badge b-none">' + esc(pending ? t('norm_pending') : '–') + '</span>';
  const word = e >= 0.95 ? t('on_target') : e >= 0.8 ? t('slightly_low') : t('low');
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
function t(key, vars){
  let s = (window.WF_LANG[lang] && window.WF_LANG[lang][key]) || window.WF_LANG.en[key] || key;
  if(vars) for(const k in vars) s = s.replace('{' + k + '}', vars[k]);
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
  const { data, error } = await sb.rpc(fn, args || {});
  if(error) throw error;
  return data;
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
window.addEventListener('online', () => { state.online = true; updateSync(); flushQueue(); });
window.addEventListener('offline', () => { state.online = false; updateSync(); });

// Photos (data URL strings) and files ({name, type, size, data}) go to storage, then onto the report.
async function uploadPhotos(reportId, siteId, photos){
  for(const p of photos){
    const isFile = typeof p !== 'string';
    const dataUrl = isFile ? p.data : p;
    const blob = await (await fetch(dataUrl)).blob();
    const ext = isFile ? fileExt(p.name, p.type) : 'jpg';
    const mime = isFile ? (p.type || blob.type || 'application/octet-stream') : 'image/jpeg';
    const path = siteId + '/' + reportId + '/' + uuid() + '.' + ext;
    const { error } = await sb.storage.from('report-photos').upload(path, blob, { contentType: mime, upsert: false });
    if(error) throw error;
    await rpc('add_attachment', { p_report: reportId, p_path: path, p_name: isFile ? p.name : 'photo.jpg', p_mime: mime, p_size: blob.size });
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
  Object.keys(localStorage).filter((k) => k.startsWith('wf-draft')).forEach(store.del);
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
    state.view = (can('submit') && !can('loc_dashboard')) ? 'new' : 'dash';
    render(); updateSync();
    try{
      const b = await rpc('app_bootstrap'); const c = store.get(CKEY, {}); c.boot = b; c.uid = b.me.id; store.set(CKEY, c);
      showApp(b); if(b.company) refreshBranding(b.company);
      const before = JSON.stringify(state.data);
      await loadSite().catch(() => {});
      if(JSON.stringify(state.data) !== before && ['dash', 'exec', 'reg', 'more'].includes(state.view) && !$('#modals').children.length) render();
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
  state.view = (can('submit') && !can('loc_dashboard')) ? 'new' : 'dash';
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
$('#siteBtn').addEventListener('click', () => {
  if(state.sites.length < 2) return;
  openModal('<div class="mhead"><h2>' + esc(t('choose_site')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    state.sites.map((s) => '<button class="btn block" style="margin-bottom:8px" data-site="' + s.id + '">' + esc(s.name) + (s.id === state.siteId ? ' ✓' : '') + '</button>').join(''),
    (box, close) => box.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-site]'); if(!b) return;
      state.siteId = b.dataset.site; store.set('wf-site', state.siteId); close();
      await loadSite().catch((x) => toast(errText(x))); render();
    }));
});
$('#sunBtn').addEventListener('click', () => {
  const on = document.documentElement.classList.toggle('sun'); store.set('wf-sun', on); $('#sunBtn').setAttribute('aria-pressed', on);
});
$('#langBtn').addEventListener('click', () => {
  openModal('<div class="mhead"><h2>' + esc(t('language')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    LANGS.map(([k, n]) => '<button class="btn block" style="margin-bottom:8px" data-l="' + k + '">' + n + (k === lang ? ' ✓' : '') + '</button>').join('') +
    '<p class="hint">' + esc(t('machine_translated')) + '</p>',
    (box, close) => box.addEventListener('click', (e) => { const b = e.target.closest('[data-l]'); if(!b) return; close(); setLang(b.dataset.l); }));
});

/* ------------------------------------------------- branding (build 2) */
// Company logo for the sign-in screen (readable before sign-in), site logo after.
const BKEY = 'wf-brand';
function companyLogo(){ const b = store.get(BKEY, {}); return b.logo || 'logo.png'; }
function siteSettings(){ return (state.data && state.data.settings) || {}; }
function applyBranding(){
  const b = store.get(BKEY, {});
  $('#authLogo').src = companyLogo();
  $('#authCompany').textContent = b.name || '';
  const logo = siteSettings().logo || companyLogo();
  if($('#hLogo').getAttribute('src') !== logo) $('#hLogo').src = logo;
}
async function refreshBranding(fromBoot){
  try{
    const b = fromBoot || await rpc('public_branding');
    if(b){ store.set(BKEY, { name: b.name, logo: b.logo || '' }); applyBranding(); }
  }catch(e){ /* keep the copy on this phone */ }
}
// Header for printouts: logo, company and project details.
function printHead(title, extra){
  const st = siteSettings(), b = store.get(BKEY, {});
  const lines = [st.project_name || (site() && site().name), st.project_code ? t('project_code') + ': ' + st.project_code : '',
    st.client ? t('client') + ': ' + st.client : '', st.main_contractor ? t('main_contractor') + ': ' + st.main_contractor : '',
    st.consultant ? t('consultant') + ': ' + st.consultant : ''].filter(Boolean);
  return '<div class="printhead"><table><tr><td style="width:210px"><img src="' + esc(st.logo || companyLogo()) + '" alt=""></td>' +
    '<td><div class="pt">' + esc(title) + '</div><div class="pd">' + lines.map(esc).join(' · ') + '</div>' + (extra ? '<div class="pd">' + extra + '</div>' : '') + '</td>' +
    (st.logo && b.logo !== st.logo ? '<td style="width:150px;text-align:end"><img src="' + esc(companyLogo()) + '" alt="" style="max-height:40px"></td>' : '') +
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
  try{ bellData = await rpc('my_notifications', { p_limit: 40 }); }catch(e){ return; }
  const dot = $('#bellDot'); dot.hidden = !bellData.unread; dot.textContent = bellData.unread > 99 ? '99+' : bellData.unread;
  $('#bellBtn').setAttribute('aria-label', t('notifications') + (bellData.unread ? ' (' + bellData.unread + ')' : ''));
}
function startBell(){
  refreshBell();
  clearInterval(bellTimer); bellTimer = setInterval(() => { if(document.visibilityState === 'visible') refreshBell(); }, 60000);
}
document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible') refreshBell(); });
function noteText(n){
  const who = n.actor_name || '', code = n.report_code || '', loc = n.location || '';
  return t('n_' + n.kind, { who, code, loc });
}
$('#bellBtn').addEventListener('click', async () => {
  await refreshBell();
  const items = bellData.items || [];
  openModal('<div class="mhead"><h2>' + esc(t('notifications')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    (items.length ? '<ul class="notes">' + items.map((n) => '<li><button type="button" data-n="' + n.id + '" data-r="' + (n.report_id || '') + '" data-s="' + n.site_id + '"' + (n.read_at ? '' : ' class="unread"') + '>' +
        esc(noteText(n)) + (n.comment ? ': “' + esc(n.comment) + '”' : '') + '<small>' + esc(fmtDate(n.created_at)) + ' ' + esc(fmtTime(n.created_at)) + (state.sites.length > 1 ? ' · ' + esc(n.site_name) : '') + '</small></button></li>').join('') + '</ul>' +
        (bellData.unread ? '<button class="btn block" id="nAll" style="margin-top:12px">' + esc(t('mark_all_read')) + '</button>' : '')
      : '<p class="empty">' + esc(t('no_notifications')) + '</p>'),
    (box, close) => {
      box.addEventListener('click', async (e) => {
        if(e.target.closest('#nAll')){ await rpc('read_notifications', { p_ids: null }).catch(() => {}); close(); refreshBell(); return; }
        const b = e.target.closest('[data-n]'); if(!b) return;
        rpc('read_notifications', { p_ids: [b.dataset.n] }).then(refreshBell, () => {});
        close();
        if(b.dataset.s !== state.siteId && state.sites.find((x) => x.id === b.dataset.s)){
          state.siteId = b.dataset.s; store.set('wf-site', state.siteId); await loadSite().catch(() => {}); state.view = 'reg'; render();
        }
        if(b.dataset.r) openReport(b.dataset.r);
      });
    });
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
  dash: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  exec: '<svg viewBox="0 0 24 24"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></svg>',
  new: '<span class="plus"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></span>',
  reg: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 9h18M3 14h18M9 4v16"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>'
};
function navItems(){
  const items = [];
  if(can('loc_dashboard')) items.push(['dash', t('nav_dashboard')]);
  if(can('exec_dashboard')) items.push(['exec', t('nav_exec')]);
  if(can('submit')) items.push(['new', t('nav_new')]);
  items.push(['reg', t('nav_register')]);
  items.push(['more', t('nav_more')]);
  return items;
}
function renderNav(){
  const items = navItems();
  $('#navInner').innerHTML = items.map(([k, label]) => '<button type="button" data-v="' + k + '"' + (state.view === k || (k === 'more' && ['norms', 'admin', 'more'].includes(state.view)) ? ' aria-current="page"' : '') + '>' + ICONS[k] + '<span>' + esc(label) + '</span></button>').join('');
}
$('#navInner').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if(!b) return; go(b.dataset.v); });
function go(v){ state.view = v; render(); window.scrollTo(0, 0); }

function render(){
  if(!state.me) return;
  const s = site();
  $('#siteBtn').textContent = s ? s.name + (state.sites.length > 1 ? ' ▾' : '') : t('no_site');
  applyBranding();
  renderNav(); updateSync();
  const view = $('#view');
  if(!s || !state.data){ view.innerHTML = '<div class="card empty">' + esc(t('no_site_long')) + '</div>' + moreHtml(); bindMore(view); return; }
  ({ dash: () => renderDashboard('loc'), exec: () => renderDashboard('exec'), new: () => renderEntry(), reg: renderRegister,
     more: renderMore, norms: renderNorms, admin: renderAdmin }[state.view] || renderRegister)();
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
async function renderDashboard(mode){
  if(!can(mode === 'exec' ? 'exec_dashboard' : 'loc_dashboard')){ go('reg'); return; }
  const key = state.siteId + ':' + mode;
  if(!dashState[mode] || dashState[mode].key !== key) dashState[mode] = { key, range: 'today', locations: [], approved_only: false };
  const f = dashState[mode];
  const locs = scopeLocations(mode);
  const d = state.data;
  const opt = (arr, sel, lab) => '<option value="">' + esc(t('all')) + '</option>' + arr.map((x) => '<option value="' + x.id + '"' + (x.id === sel ? ' selected' : '') + '>' + esc(lab(x)) + '</option>').join('');
  $('#view').innerHTML =
    '<h1 style="font-size:20px;margin:2px 0 10px">' + esc(mode === 'exec' ? t('exec_dashboard') : t('loc_dashboard')) + '</h1>' +
    '<div class="filters">' +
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

  const reload = () => renderDashboard(mode);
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
  catch(e){ if(state.view === (mode === 'exec' ? 'exec' : 'dash')) $('#dashBody').innerHTML = '<div class="card empty">' + esc(errText(e)) + '</div>'; return; }
  if(state.view !== (mode === 'exec' ? 'exec' : 'dash')) return;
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
  const W = 600, H = 170, P = 28, ys = pts.map((p) => p.eff * 100), ymax = Math.max(120, ...ys), ymin = Math.min(60, ...ys);
  const x = (i) => P + (W - 2 * P) * i / (pts.length - 1), y = (v) => H - P - (H - 2 * P) * (v - ymin) / (ymax - ymin);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.eff * 100).toFixed(1)).join(' ');
  const col = (e) => e >= 0.95 ? '#3f7d53' : e >= 0.8 ? '#b8792b' : '#a23b3b';
  return '<svg class="trend" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(t('eff_trend')) + '">' +
    '<line x1="' + P + '" x2="' + (W - P) + '" y1="' + y(100) + '" y2="' + y(100) + '" stroke="#6b645d" stroke-dasharray="4 4"/>' +
    '<text x="' + (W - P) + '" y="' + (y(100) - 4) + '" font-size="12" text-anchor="end" fill="#6b645d">100%</text>' +
    '<line x1="' + P + '" x2="' + (W - P) + '" y1="' + y(80) + '" y2="' + y(80) + '" stroke="#e7e1db"/>' +
    '<text x="' + (W - P) + '" y="' + (y(80) - 4) + '" font-size="12" text-anchor="end" fill="#6b645d">80%</text>' +
    '<path d="' + line + '" fill="none" stroke="#1c1b1a" stroke-width="2.5"/>' +
    pts.map((p, i) => '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(p.eff * 100).toFixed(1) + '" r="4.5" fill="' + col(p.eff) + '"><title>' + fmtDate(p.d) + ': ' + pct(p.eff) + '</title></circle>').join('') +
    '<text x="' + P + '" y="' + (H - 6) + '" font-size="12" fill="#6b645d">' + fmtDate(pts[0].d) + '</text>' +
    '<text x="' + (W - P) + '" y="' + (H - 6) + '" font-size="12" text-anchor="end" fill="#6b645d">' + fmtDate(pts[pts.length - 1].d) + '</text></svg>';
}
function dashboardHtml(r, filt, mode){
  const k = r.kpi || {};
  const oneDay = filt.from === filt.to;
  const idlePct = k.workers ? k.idle / k.workers : null;
  const rangeTxt = oneDay ? fmtDate(filt.from) : fmtDate(filt.from) + ' – ' + fmtDate(filt.to);
  let h = printHead(mode === 'exec' ? t('exec_dashboard') : t('loc_dashboard'), esc(rangeTxt)) +
    '<div id="dMissing"></div><p class="mute" style="margin:0 0 8px">' + esc(rangeTxt) + (filt.approved_only ? ' · ' + esc(t('approved_only')) : '') + '</p>';
  const loc1 = (filt.locations || [])[0] || '';
  const reg = (extra) => ({ reg: Object.assign({ from: filt.from, to: filt.to, location: loc1 }, extra || {}) });
  h += '<div class="kpis">' +
    '<div class="kpi hero tap lv-' + effClass(k.eff) + '"' + tapAttr({ scroll: 'dActs' }, t('k_eff')) + '><span>' + esc(t('k_eff')) + '</span><b class="num">' + pct(k.eff) + '</b><small>' + (k.pending_lines ? esc(t('lines_norm_pending', { n: k.pending_lines })) : esc(t('earned_over_spent'))) + '</small></div>' +
    '<div class="kpi tap"' + tapAttr(reg(), t('k_labour')) + '><span>' + esc(oneDay ? t('k_labour') : t('k_labour_days')) + '</span><b class="num">' + num(k.workers) + '</b></div>' +
    '<div class="kpi tap"' + tapAttr(reg(), t('k_manhours')) + '><span>' + esc(t('k_manhours')) + '</span><b class="num">' + num(k.manhours) + '</b></div>' +
    '<div class="kpi tap"' + tapAttr(reg(), t('k_reports')) + '><span>' + esc(t('k_reports')) + '</span><b class="num">' + num(k.location_days) + ' / ' + num(k.expected) + '</b><small>' + esc(t('reports_count', { n: num(k.reports) })) + '</small></div>' +
    '<div class="kpi tap"' + tapAttr(reg({ extra: { idle: true }, extraLabel: t('with_idle') }), t('k_idle')) + '><span>' + esc(t('k_idle')) + '</span><b class="num">' + (idlePct == null ? '–' : Math.round(idlePct * 100) + '%') + '</b><small>' + esc(t('idle_workers_n', { n: num(k.idle) })) + '</small></div>' +
  '</div>';
  h += '<p class="legend"><span class="sw c-b-good"></span>' + esc(t('lg_good')) + ' <span class="sw c-b-warn"></span>' + esc(t('lg_warn')) + ' <span class="sw c-b-bad"></span>' + esc(t('lg_bad')) + ' <span class="sw c-b-none"></span>' + esc(t('norm_pending')) + '</p>';
  if(!oneDay) h += '<div class="card"><h2>' + esc(t('eff_trend')) + ' <small>' + esc(k.weekly ? t('by_week') : t('by_day')) + '</small></h2>' + trendSvg(r.trend || []) + '</div>';
  if(r.missing && r.missing.length) h += '<div class="card" style="border-color:var(--amber)"><h2>' + esc(t('missing_reports')) + ' <small>' + esc(fmtDate(r.missing_day)) + '</small></h2><div class="chips">' + r.missing.map((m) => '<span class="badge b-warn" style="font-size:14px">' + esc(m.name) + '</span>').join('') + '</div></div>';
  if(mode === 'exec'){
    h += '<div class="card"><h2>' + esc(t('location_comparison')) + '</h2><div class="scroll"><table><thead><tr><th>' + esc(t('location')) + '</th><th class="n">' + esc(t('workers')) + '</th><th class="n">' + esc(t('k_manhours')) + '</th><th class="n">' + esc(t('reports')) + '</th><th class="n">' + esc(t('k_eff')) + '</th></tr></thead><tbody>' +
      (r.by_location || []).map((l) => '<tr class="tap"' + tapAttr(reg({ location: l.id }), l.name) + '><td>' + esc(l.name) + '</td><td class="n num">' + num(l.workers) + '</td><td class="n num">' + num(l.manhours) + '</td><td class="n num">' + num(l.reports) + '</td><td class="n">' + effBadge(l.eff) + '</td></tr>').join('') + '</tbody></table></div></div>';
    h += '<div class="card"><h2>' + esc(t('agency_league')) + '</h2>' + ((r.by_agency || []).length ? '<div class="scroll"><table><thead><tr><th>#</th><th>' + esc(t('agency')) + '</th><th class="n">' + esc(t('workers')) + '</th><th class="n">' + esc(t('k_eff')) + '</th></tr></thead><tbody>' +
      r.by_agency.map((a, i) => '<tr><td class="num">' + (i + 1) + '</td><td>' + esc(a.name) + '</td><td class="n num">' + num(a.workers) + '</td><td class="n">' + effBadge(a.eff) + '</td></tr>').join('') + '</tbody></table></div>' : '<p class="mute">' + esc(t('no_data')) + '</p>') + '</div>';
  }
  h += '<div class="grid2">' +
    '<div class="card"><h2>' + esc(t('labour_by_location')) + '</h2>' + barsHtml((r.by_location || []).filter((x) => x.workers > 0 || mode !== 'exec'), 'workers', 'name', false, (x) => num(x.workers), (x) => reg({ location: x.id })) + '</div>' +
    '<div class="card"><h2>' + esc(t('labour_by_trade')) + '</h2>' + barsHtml(r.by_trade || [], 'workers', 'label', true, null, (x) => x.id ? reg({ extra: { trade_id: x.id }, extraLabel: x.label }) : null) + '</div></div>';
  h += '<div class="card" id="dActs"><h2>' + esc(t('prod_by_activity')) + ' <small>' + esc(t('worst_first')) + '</small></h2>' + ((r.by_activity || []).length ?
    '<div class="scroll"><table><thead><tr><th>' + esc(t('activity')) + '</th><th class="n">' + esc(t('target')) + '</th><th class="n">' + esc(t('actual')) + '</th><th class="n">' + esc(t('eff_short')) + '</th></tr></thead><tbody>' +
    r.by_activity.map((a) => '<tr class="tap"' + tapAttr(reg({ extra: { activity_id: a.id }, extraLabel: a.label }), a.label) + '><td>' + esc(a.label) + ' <span class="mute">(' + esc(a.unit) + ')</span></td><td class="n num">' + (a.target == null ? '–' : num(a.target, 1)) + '</td><td class="n num">' + num(a.quantity, 1) + '</td><td class="n">' + effBadge(a.eff, a.norm_pending) + '</td></tr>').join('') +
    '</tbody></table></div><p class="hint">' + esc(t('target_explain')) + '</p>' : '<p class="mute">' + esc(t('no_data')) + '</p>') + '</div>';
  h += '<div class="card"><h2>' + esc(t('idle_causes')) + '</h2>' + barsHtml(r.idle || [], 'workers', 'label', true, null, (x) => reg({ extra: { idle: true, idle_reason_id: x.id || null }, extraLabel: x.label })) + '</div>';
  h += '<div class="row noprint" style="margin-bottom:20px">' +
    (can('export') ? '<button class="btn grow" id="dXlsx">⬇ ' + esc(t('excel')) + '</button><button class="btn grow" id="dCsv">⬇ CSV</button><button class="btn grow" id="dWa">' + esc(t('copy_whatsapp')) + '</button>' : '') +
    '<button class="btn grow" id="dPrint">🖨 ' + esc(t('print_pdf')) + '</button><button class="btn grow" id="dDaily">📋 ' + esc(t('daily_summary')) + '</button></div>';
  return h;
}
function whatsappText(r, filt){
  const k = r.kpi || {}, s = site();
  const lines = ['*' + t('app_name') + ' – ' + s.name + '*',
    (filt.from === filt.to ? fmtDate(filt.from) : fmtDate(filt.from) + ' – ' + fmtDate(filt.to)),
    t('k_eff') + ': ' + pct(k.eff),
    t('k_labour') + ': ' + num(k.workers) + ' · ' + t('k_manhours') + ': ' + num(k.manhours),
    t('k_reports') + ': ' + num(k.location_days) + ' / ' + num(k.expected), ''];
  (r.by_location || []).filter((l) => l.workers > 0).forEach((l) => lines.push('• ' + l.name + ': ' + num(l.workers) + ' (' + pct(l.eff) + ')'));
  if(k.idle) lines.push('', t('k_idle') + ': ' + num(k.idle) + (r.idle && r.idle[0] ? ' – ' + r.idle[0].label : ''));
  if(r.missing && r.missing.length) lines.push(t('missing_reports') + ': ' + r.missing.map((m) => m.name).join(', '));
  const low = (r.by_activity || []).filter((a) => a.eff != null && a.eff < 0.8).slice(0, 3);
  if(low.length) lines.push(t('low') + ': ' + low.map((a) => a.label + ' ' + pct(a.eff)).join(', '));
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
    const name = 'WF labour ' + site().code + ' ' + filt.from + (filt.to !== filt.from ? ' to ' + filt.to : '');
    if(kind === 'csv') return downloadBlob(new Blob([toCsv(d.reports)], { type: 'text/csv' }), name + '.csv');
    const X = await loadXlsx();
    const wb = X.utils.book_new(), st = siteSettings(), b = store.get(BKEY, {});
    // Each sheet starts with the company and project lines, then the table.
    const head = [[b.name || ''], [[st.project_name || site().name, st.project_code ? t('project_code') + ' ' + st.project_code : '', st.client ? t('client') + ': ' + st.client : ''].filter(Boolean).join(' · ')],
      [(mode === 'exec' ? t('exec_dashboard') : t('loc_dashboard')) + ' · ' + filt.from + (filt.to !== filt.from ? ' – ' + filt.to : '')]];
    const sheet = (rows) => { const ws = X.utils.aoa_to_sheet(head); X.utils.sheet_add_json(ws, rows, { origin: 'A5' }); return ws; };
    X.utils.book_append_sheet(wb, sheet(d.reports), 'Reports');
    X.utils.book_append_sheet(wb, sheet(d.work), 'Work done');
    X.utils.book_append_sheet(wb, sheet(d.labour), 'Labour by trade');
    X.writeFile(wb, name + '.xlsx');
  }catch(e){ toast(errText(e)); }
}
function bindDashActions(r, filt, mode){
  const on = (id, fn) => { const b = $('#' + id); if(b) b.addEventListener('click', fn); };
  on('dXlsx', () => exportData(mode, filt, 'xlsx'));
  on('dCsv', () => exportData(mode, filt, 'csv'));
  on('dWa', () => copyText(whatsappText(r, filt)));
  on('dPrint', () => window.print());
  on('dDaily', () => openDailySummary(filt.to === filt.from ? filt.from : addDays(todayStr(), -1)));
  showMissingBanner();
}
// Checkers see, each morning, which of their locations sent nothing yesterday.
async function showMissingBanner(){
  const el = $('#dMissing'); if(!el || !(can('verify') || can('approve') || isAdmin())) return;
  const day = addDays(todayStr(), -1);
  let m; try{ m = await rpc('missing_reports', { p_site: state.siteId, p_date: day }); }catch(e){ return; }
  if(!m || !m.length || !$('#dMissing')) return;
  $('#dMissing').innerHTML = '<div class="banner noprint tap"' + tapAttr({ dash: { range: 'yesterday' } }, t('missing_yesterday', { n: m.length })) + '><b>' + esc(t('missing_yesterday', { n: m.length })) + '</b> ' + esc(m.map((x) => x.name).join(', ')) + '</div>';
}

/* ------------------------------------------------ daily summary (build 2) */
async function openDailySummary(day){
  const { box } = openModal('<div class="mhead noprint"><h2>' + esc(t('daily_summary')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    '<div class="row noprint" style="margin-bottom:10px;align-items:flex-end"><div class="grow"><label class="f" for="dsDate">' + esc(t('date')) + '</label><input type="date" id="dsDate" value="' + esc(day) + '" max="' + todayStr() + '"></div>' +
    '<button class="btn p" id="dsPrint">🖨 ' + esc(t('print_pdf')) + '</button></div><div id="dsBody"><p class="empty">' + esc(t('loading')) + '</p></div>', null, { noFocus: true });
  box.parentNode.classList.add('wide');
  const draw = async () => {
    const d = $('#dsDate', box).value; if(!d) return;
    let r; try{ r = await rpc('daily_summary', { p_site: state.siteId, p_date: d }); }catch(e){ $('#dsBody', box).innerHTML = '<p class="err">' + esc(errText(e)) + '</p>'; return; }
    const k = r.totals || {};
    $('#dsBody', box).innerHTML = printHead(t('daily_summary') + ' · ' + fmtDate(d), esc(t(r.scope === 'site' ? 'all_locations' : 'my_locations'))) +
      '<h2 class="noprint" style="font-size:17px;margin:0 0 8px">' + esc(fmtDate(d)) + '</h2>' +
      '<div class="kpis"><div class="kpi hero"><span>' + esc(t('k_eff')) + '</span><b class="num">' + pct(k.eff) + '</b></div>' +
      '<div class="kpi"><span>' + esc(t('k_labour')) + '</span><b class="num">' + num(k.workers) + '</b></div>' +
      '<div class="kpi"><span>' + esc(t('k_manhours')) + '</span><b class="num">' + num(k.manhours, 1) + '</b></div>' +
      '<div class="kpi"><span>' + esc(t('reports')) + '</span><b class="num">' + num(k.reports) + '</b><small>' + esc(t('approved_n', { n: num(k.approved) })) + (k.late ? ' · ' + esc(t('late_n', { n: num(k.late) })) : '') + '</small></div>' +
      '<div class="kpi"><span>' + esc(t('k_idle')) + '</span><b class="num">' + num(k.idle) + '</b></div></div>' +
      (r.missing && r.missing.length ? '<div class="banner"><b>' + esc(t('missing_reports')) + ':</b> ' + esc(r.missing.join(', ')) + '</div>' : '') +
      '<h3 style="margin:12px 0 6px">' + esc(t('by_location')) + '</h3><div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('location')) + '</th><th>' + esc(t('reports')) + '</th><th>' + esc(t('workers')) + '</th><th>' + esc(t('k_manhours')) + '</th><th>' + esc(t('k_idle')) + '</th><th>' + esc(t('k_eff')) + '</th></tr></thead><tbody>' +
        r.by_location.map((l) => '<tr><td>' + esc(l.name) + '</td><td class="num">' + num(l.reports) + '</td><td class="num">' + num(l.workers) + '</td><td class="num">' + num(l.manhours, 1) + '</td><td class="num">' + num(l.idle) + '</td><td>' + pct(l.eff) + '</td></tr>').join('') + '</tbody></table></div>' +
      (r.by_trade.length ? '<h3 style="margin:12px 0 6px">' + esc(t('labour_by_trade')) + '</h3><p>' + r.by_trade.map((x) => esc(x.label) + ' <b class="num">' + num(x.workers) + '</b>').join(' · ') + '</p>' : '') +
      '<h3 style="margin:12px 0 6px">' + esc(t('reports')) + '</h3>' + (r.reports.length ? '<div class="scroll"><table class="sumtbl"><thead><tr><th>' + esc(t('report_no')) + '</th><th>' + esc(t('location')) + '</th><th>' + esc(t('floor_zone')) + '</th><th>' + esc(t('shift')) + '</th><th>' + esc(t('by')) + '</th><th>' + esc(t('workers')) + '</th><th>' + esc(t('k_eff')) + '</th><th>' + esc(t('k_idle')) + '</th><th>' + esc(t('status')) + '</th></tr></thead><tbody>' +
        r.reports.map((x) => '<tr class="tap"' + tapAttr({ report: x.id }, x.code) + '><td class="num">' + esc(x.code || '') + '</td><td>' + esc(x.location) + '</td><td>' + esc(x.floor) + '</td><td>' + esc(t(x.shift)) + '</td><td>' + esc(x.author) + '</td><td class="num">' + num(x.workers) + '</td><td>' + pct(x.eff) + '</td><td>' + (x.idle ? num(x.idle) + (x.idle_reason ? ' – ' + esc(x.idle_reason) : '') : '') + '</td><td>' + esc(t('st_' + x.status)) + (x.late ? ' · ' + esc(t('late')) : '') + '</td></tr>').join('') + '</tbody></table></div>'
        : '<p class="mute">' + esc(t('no_data')) + '</p>') +
      '<div class="signrow"><div>' + esc(t('prepared_by')) + '</div><div>' + esc(t('checked_by')) + '</div><div>' + esc(t('approved_by')) + '</div></div>';
  };
  $('#dsDate', box).addEventListener('change', draw);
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
  if(o.reg) return goRegister(o.reg);
  if(o.dash){ const m = state.view === 'exec' ? 'exec' : 'dash'; const f = dashState[m === 'exec' ? 'exec' : 'loc']; if(f){ Object.assign(f, o.dash); renderDashboard(m === 'exec' ? 'exec' : 'loc'); window.scrollTo(0, 0); } return; }
  if(o.scroll){ const t2 = document.getElementById(o.scroll); if(t2) t2.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
}
document.addEventListener('click', (e) => { const el = e.target.closest('[data-tap]'); if(el && !e.target.closest('a,input,select,textarea')) handleTap(el); });
document.addEventListener('keydown', (e) => { if(e.key !== 'Enter' && e.key !== ' ') return; const el = e.target.closest && e.target.closest('[data-tap]'); if(el){ e.preventDefault(); handleTap(el); } });

/* ========================================================= REPORT ENTRY */
const draftKey = () => 'wf-draft-v1:' + state.siteId;
let entry = null;
function blankEntry(){
  const mine = (state.data.locations || []).filter((l) => l.mine);
  const last = store.get('wf-last-entry:' + state.siteId, {});
  return { client_id: uuid(), report_date: todayStr(), shift: 'day', location_id: mine.length === 1 ? mine[0].id : (last.location_id || ''),
    floor: '', agency_id: last.agency_id || '', normal_hours: last.normal_hours ?? (siteSettings().default_hours || 8), ot_hours: last.ot_hours ?? 0, labour: {}, work: [],
    idle_workers: 0, idle_reason_id: '', idle_other: '', remarks: '', photos: [], mode: 'new' };
}
function saveDraft(){ if(entry && !store.set(draftKey(), entry)){ entry.photos = []; store.set(draftKey(), entry); toast(t('storage_full')); } }
function actById(id){ return (state.data.activities || []).find((a) => a.id === id); }
function calcEntry(e){
  const workers = Object.values(e.labour).reduce((a, b) => a + (+b || 0), 0);
  const hrs = (+e.normal_hours || 0) + (+e.ot_hours || 0);
  let earned = 0, spent = 0, onWork = 0, pending = 0;
  const lines = e.work.map((w) => {
    const a = actById(w.activity_id), rate = a && a.rate ? +a.rate : null, men = +w.workers || 0, q = +w.quantity || 0;
    onWork += men;
    const target = rate ? men * hrs * rate : null;
    if(rate && target){ earned += q / rate; spent += men * hrs; } else if(a) pending++;
    return { a, target, eff: target ? q / target : null };
  });
  return { workers, hrs, mh: workers * hrs, eff: spent ? earned / spent : null, lines, onWork, pending };
}
function renderEntry(){
  if(!can('submit') && !(entry && entry.mode === 'edit')){ go('reg'); return; }
  if(!entry || entry.site_id !== state.siteId){ entry = store.get(draftKey()) || blankEntry(); entry.site_id = state.siteId; }
  const d = state.data, e = entry, st = siteSettings();
  const mine = d.locations.filter((l) => l.mine || l.id === e.location_id);
  const floors = store.get('wf-floors:' + state.siteId, []);
  $('#view').innerHTML =
    '<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:10px">' +
      '<h1 style="font-size:20px">' + esc(e.mode === 'edit' ? t('edit_report') : t('new_report')) + '</h1>' +
      (e.mode === 'new' ? '<div class="row"><button class="btn s" id="eCopy">⎘ ' + esc(t('copy_yesterday')) + '</button><button class="btn s" id="eClear">' + esc(t('start_over')) + '</button></div>'
                        : '<button class="btn s" id="eCancel">' + esc(t('cancel_edit')) + '</button>') + '</div>' +
    (e.return_comment ? '<div class="card" style="border-color:var(--rose)"><b>' + esc(t('returned_because')) + '</b><p style="margin:4px 0 0">' + esc(e.return_comment) + '</p></div>' : '') +
    '<div class="card"><h2>1. ' + esc(t('step_where')) + '</h2>' +
      '<div class="row" style="margin-bottom:10px">' +
        '<div class="grow"><label class="f" for="eDate">' + esc(t('date')) + '</label><input type="date" id="eDate" value="' + esc(e.report_date) + '" max="' + addDays(todayStr(), 1) + '"></div>' +
        '<div class="grow"><label class="f">' + esc(t('shift')) + '</label><div class="seg" id="eShift" role="group" aria-label="' + esc(t('shift')) + '">' +
          ['day', 'night'].map((s) => '<button type="button" data-v="' + s + '" aria-pressed="' + (e.shift === s) + '">' + esc(t(s)) + '</button>').join('') + '</div></div></div>' +
      '<div style="margin-bottom:10px"><label class="f">' + esc(t('location')) + '</label>' +
        (mine.length ? '<select id="eLoc" aria-label="' + esc(t('location')) + '"><option value="">' + esc(t('choose_location')) + '</option>' + mine.map((l) => '<option value="' + l.id + '"' + (e.location_id === l.id ? ' selected' : '') + '>' + esc(l.name) + '</option>').join('') + '</select>'
                     : '<p class="err">' + esc(t('no_locations_assigned')) + '</p>') + '</div>' +
      '<div class="row">' +
        '<div class="grow"><label class="f" for="eFloor">' + esc(t('floor_zone')) + '</label><input id="eFloor" maxlength="40" list="floorList" placeholder="' + esc(t('floor_eg')) + '" value="' + esc(e.floor) + '"></div>' +
        '<div class="grow"><label class="f" for="eAg">' + esc(t('agency')) + '</label><select id="eAg"><option value="">' + esc(t('choose')) + '</option>' +
          d.agencies.map((a) => '<option value="' + a.id + '"' + (a.id === e.agency_id ? ' selected' : '') + '>' + esc(a.name) + '</option>').join('') + '</select></div></div>' +
      '<datalist id="floorList">' + floors.map((f) => '<option value="' + esc(f) + '">').join('') + '</datalist>' +
      '<p class="hint">' + esc(t('reported_by')) + ': <b>' + esc(state.me.full_name) + '</b> (' + esc(roleName(state.me.role)) + ')</p></div>' +

    '<div class="card"><h2>2. ' + esc(t('step_labour')) + '</h2>' +
      '<div class="row" style="margin-bottom:8px">' +
        '<div class="grow"><label class="f" for="eNh">' + esc(t('normal_hours')) + '</label><input type="number" inputmode="decimal" min="0" max="16" step="0.5" id="eNh" value="' + esc(e.normal_hours) + '"></div>' +
        '<div class="grow"><label class="f" for="eOt">' + esc(t('ot_hours')) + '</label><input type="number" inputmode="decimal" min="0" max="12" step="0.5" id="eOt" value="' + esc(e.ot_hours) + '"></div></div>' +
      '<p class="mute" style="margin:0 0 4px">' + esc(t('tap_plus')) + '</p>' +
      '<div id="eTrades">' + d.trades.map((tr) => { const v = +e.labour[tr.id] || 0;
        return '<div class="tr' + (v ? ' on' : '') + '"><span class="tn">' + esc(L(tr.labels, tr.key)) + '</span><div class="step" data-trade="' + tr.id + '">' +
          '<button type="button" data-d="-1" aria-label="' + esc(t('less')) + ' ' + esc(L(tr.labels, tr.key)) + '">−</button>' +
          '<input inputmode="numeric" pattern="[0-9]*" aria-label="' + esc(L(tr.labels, tr.key)) + '" value="' + (v || '') + '" placeholder="0">' +
          '<button type="button" data-d="1" aria-label="' + esc(t('more')) + ' ' + esc(L(tr.labels, tr.key)) + '">+</button></div></div>'; }).join('') + '</div></div>' +

    '<div class="card"><h2>3. ' + esc(t('step_work')) + '</h2><p class="mute" style="margin:-4px 0 10px">' + esc(t('work_help')) + '</p>' +
      '<div id="eWork"></div><button type="button" class="btn ghost" id="eAddWork">+ ' + esc(t('add_activity')) + '</button></div>' +

    '<div class="card"><h2>4. ' + esc(t('step_idle')) + '</h2>' +
      '<div class="row" style="margin-bottom:10px">' +
        '<div><label class="f">' + esc(t('idle_workers')) + '</label><div class="step" id="eIdle"><button type="button" data-d="-1" aria-label="' + esc(t('less')) + '">−</button><input inputmode="numeric" aria-label="' + esc(t('idle_workers')) + '" value="' + (e.idle_workers || '') + '" placeholder="0"><button type="button" data-d="1" aria-label="' + esc(t('more')) + '">+</button></div></div>' +
        '<div class="grow"><label class="f" for="eReason">' + esc(t('main_reason')) + '</label><select id="eReason"><option value="">' + esc(t('none')) + '</option>' +
          d.idle_reasons.map((r) => '<option value="' + r.id + '" data-key="' + esc(r.key) + '"' + (r.id === e.idle_reason_id ? ' selected' : '') + '>' + esc(L(r.labels, r.key)) + '</option>').join('') + '</select></div></div>' +
      '<div id="eOtherWrap" style="margin-bottom:10px"' + (isOtherReason(e.idle_reason_id) ? '' : ' hidden') + '><label class="f" for="eOther">' + esc(t('other_reason')) + '</label><input id="eOther" maxlength="200" placeholder="' + esc(t('other_reason_eg')) + '" value="' + esc(e.idle_other || '') + '"></div>' +
      '<label class="f" for="eRem">' + esc(t('remarks')) + (st.idle_remark_pct ? ' <span class="mute">(' + esc(t('remarks_rule', { n: st.idle_remark_pct })) + ')</span>' : '') + '</label><textarea id="eRem" maxlength="1000" placeholder="' + esc(t('remarks_eg')) + '">' + esc(e.remarks) + '</textarea>' +
      '<label class="f" style="margin-top:10px">' + esc(t('photos_files')) + ' <span class="mute">(' + esc(st.photos_required ? t('required') : t('optional')) + ')</span></label>' +
      '<div class="photos" id="ePhotos"></div><div class="files" id="eFiles"></div>' +
      '<div class="row" style="margin-top:8px"><label class="btn s">📷 ' + esc(t('add_photo')) + '<input type="file" accept="image/*" capture="environment" id="ePhotoIn" hidden multiple></label>' +
      '<label class="btn s">📎 ' + esc(t('add_file')) + '<input type="file" accept="' + FILE_TYPES + '" id="eFileIn" hidden multiple></label></div>' +
      '<p class="hint">' + esc(t('files_help', { n: MAX_FILES, mb: MAX_FILE_MB })) + '</p></div>' +
    '<p class="err" id="eErr" role="alert"></p><div style="height:90px"></div>' +
    '<div class="sumbar"><div><div class="st" id="eSum"></div><button class="btn p" id="eSubmit">' + esc(e.mode === 'edit' ? t('send_changes') : t('submit')) + '</button></div></div>';
  bindEntry(); drawWork(); drawPhotos(); updateSum();
}
function drawWork(){
  const e = entry, c = calcEntry(e);
  $('#eWork').innerHTML = e.work.map((w, i) => {
    const a = actById(w.activity_id), ln = c.lines[i];
    return '<div class="work" data-i="' + i + '"><div class="row">' +
      '<div style="flex:2 1 190px"><label class="f">' + esc(t('activity')) + '</label><select data-k="activity_id"><option value="">' + esc(t('choose')) + '</option>' +
        state.data.activities.map((x) => '<option value="' + x.id + '"' + (x.id === w.activity_id ? ' selected' : '') + '>' + esc(L(x.labels, x.key)) + ' (' + esc(x.unit) + ')</option>').join('') + '</select></div>' +
      '<div style="flex:1 1 90px"><label class="f">' + esc(t('quantity')) + (a ? ' (' + esc(a.unit) + ')' : '') + '</label><input type="number" inputmode="decimal" min="0" step="any" data-k="quantity" value="' + esc(w.quantity ?? '') + '"></div>' +
      '<div style="flex:1 1 90px"><label class="f">' + esc(t('workers_on_it')) + '</label><input type="number" inputmode="numeric" min="0" data-k="workers" value="' + esc(w.workers ?? '') + '"></div></div>' +
      '<div class="wfoot"><span class="mute" data-live>' + workLine(ln) + '</span><button type="button" class="x" data-del>' + esc(t('remove')) + '</button></div></div>';
  }).join('');
}
function workLine(ln){
  if(!ln || !ln.a) return '';
  if(ln.target == null) return '<span class="badge b-none">' + esc(t('norm_pending')) + '</span>';
  return esc(t('target')) + ' <b class="num">' + num(ln.target, 1) + '</b> ' + esc(ln.a.unit) + ' · ' + effBadge(ln.eff);
}
// entry.photos holds shrunk camera photos (data URL strings) and files ({name, type, size, data}).
function drawPhotos(){
  const all = entry.photos || [];
  $('#ePhotos').innerHTML = all.map((p, i) => typeof p === 'string' ? '<div class="ph"><img src="' + p + '" alt="' + esc(t('photo')) + ' ' + (i + 1) + '"><button type="button" data-i="' + i + '" aria-label="' + esc(t('remove')) + '">×</button></div>' : '').join('');
  $('#eFiles').innerHTML = all.map((p, i) => typeof p === 'string' ? '' : '<div class="file"><span class="fi" aria-hidden="true">' + fileIcon(p.type, p.name) + '</span><span class="fn">' + esc(p.name) + '</span><span class="mute">' + esc(fileSize(p.size)) + '</span><button type="button" class="x" data-i="' + i + '" aria-label="' + esc(t('remove')) + ' ' + esc(p.name) + '">×</button></div>').join('');
}
function isOtherReason(id){ const r = ((state.data && state.data.idle_reasons) || []).find((x) => x.id === id); return !!(r && r.key === 'other'); }
function updateSum(){
  const c = calcEntry(entry);
  $('#eSum').innerHTML = '<b class="num">' + num(c.workers) + '</b> ' + esc(t('workers')) + ' · <b class="num">' + num(c.mh, 1) + '</b> ' + esc(t('manhrs')) + '<br>' +
    (c.eff != null ? effBadge(c.eff) : '<span class="mute">' + esc(entry.work.length ? (c.pending ? t('norm_pending') : t('enter_quantities')) : t('no_work_yet')) + '</span>');
  $$('#eWork .work').forEach((el, i) => { const live = $('[data-live]', el); if(live) live.innerHTML = workLine(c.lines[i]); });
}
function bindEntry(){
  const e = entry;
  const changed = () => { saveDraft(); updateSum(); };
  $('#eDate').addEventListener('change', (ev) => { e.report_date = ev.target.value; changed(); });
  $('#eShift').addEventListener('click', (ev) => { const b = ev.target.closest('[data-v]'); if(!b) return; e.shift = b.dataset.v; $$('#eShift button').forEach((x) => x.setAttribute('aria-pressed', x === b)); changed(); });
  const loc = $('#eLoc'); if(loc) loc.addEventListener('change', (ev) => { e.location_id = ev.target.value; changed(); });
  $('#eFloor').addEventListener('input', (ev) => { e.floor = ev.target.value; saveDraft(); });
  $('#eAg').addEventListener('change', (ev) => { e.agency_id = ev.target.value; saveDraft(); });
  $('#eNh').addEventListener('input', (ev) => { e.normal_hours = ev.target.value; changed(); });
  $('#eOt').addEventListener('input', (ev) => { e.ot_hours = ev.target.value; changed(); });
  $('#eTrades').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-d]'); if(!b) return;
    const st = b.closest('[data-trade]'), inp = $('input', st), v = Math.max(0, (+inp.value || 0) + (+b.dataset.d));
    inp.value = v || ''; e.labour[st.dataset.trade] = v; st.closest('.tr').classList.toggle('on', v > 0); changed();
  });
  $('#eTrades').addEventListener('input', (ev) => {
    const st = ev.target.closest('[data-trade]'); if(!st) return;
    const v = Math.max(0, parseInt(ev.target.value, 10) || 0); e.labour[st.dataset.trade] = v; st.closest('.tr').classList.toggle('on', v > 0); changed();
  });
  $('#eAddWork').addEventListener('click', () => { e.work.push({ activity_id: '', quantity: '', workers: '' }); saveDraft(); drawWork(); updateSum(); const sel = $$('#eWork select'); if(sel.length) sel[sel.length - 1].focus(); });
  $('#eWork').addEventListener('input', (ev) => {
    const box = ev.target.closest('[data-i]'), k = ev.target.dataset.k; if(!box || !k) return;
    e.work[+box.dataset.i][k] = ev.target.value;
    if(k === 'activity_id') drawWork();
    changed();
  });
  $('#eWork').addEventListener('click', (ev) => { const b = ev.target.closest('[data-del]'); if(!b) return; e.work.splice(+b.closest('[data-i]').dataset.i, 1); saveDraft(); drawWork(); updateSum(); });
  $('#eIdle').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-d]'); if(!b) return; const inp = $('#eIdle input'); const v = Math.max(0, (+inp.value || 0) + (+b.dataset.d)); inp.value = v || ''; e.idle_workers = v; saveDraft(); });
  $('#eIdle input').addEventListener('input', (ev) => { e.idle_workers = Math.max(0, parseInt(ev.target.value, 10) || 0); saveDraft(); });
  $('#eReason').addEventListener('change', (ev) => { e.idle_reason_id = ev.target.value; $('#eOtherWrap').hidden = !isOtherReason(e.idle_reason_id); if(!$('#eOtherWrap').hidden) $('#eOther').focus(); saveDraft(); });
  $('#eOther').addEventListener('input', (ev) => { e.idle_other = ev.target.value; saveDraft(); });
  $('#eRem').addEventListener('input', (ev) => { e.remarks = ev.target.value; saveDraft(); });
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
  const clr = $('#eClear'); if(clr) clr.addEventListener('click', async () => { if(await confirmBox(t('start_over_q'), t('start_over'))){ entry = blankEntry(); entry.site_id = state.siteId; store.del(draftKey()); renderEntry(); } });
  const cancel = $('#eCancel'); if(cancel) cancel.addEventListener('click', () => { entry = null; store.del(draftKey()); go('reg'); });
  $('#eSubmit').addEventListener('click', submitEntry);
}
async function copyYesterday(){
  try{
    const r = await rpc('my_last_report', { p_site: state.siteId, p_location: entry.location_id || null });
    if(!r){ toast(t('nothing_to_copy')); return; }
    const p = r.report;
    entry = Object.assign(blankEntry(), { location_id: p.location_id, floor: p.floor, agency_id: p.agency_id || '', shift: p.shift,
      normal_hours: p.normal_hours, ot_hours: p.ot_hours, idle_reason_id: '', site_id: state.siteId,
      labour: Object.fromEntries(r.labour.map((l) => [l.trade_id, l.workers])),
      work: r.work.map((w) => ({ activity_id: w.activity_id, quantity: '', workers: w.workers })) });
    saveDraft(); renderEntry(); toast(t('copied_from', { d: fmtDate(p.report_date) }));
  }catch(e){ toast(errText(e)); }
}
function entryProblems(e){
  const c = calcEntry(e);
  if(!e.location_id) return t('v_location');
  if(!e.report_date) return t('v_date');
  if(c.hrs <= 0) return t('v_hours');
  if(c.workers < 1) return t('e_NO_WORKERS');
  if(e.work.some((w) => !w.activity_id || !(+w.quantity > 0) || !(+w.workers > 0))) return t('e_WORK_LINE_INCOMPLETE');
  if(c.onWork > c.workers) return t('e_TOO_MANY_ON_WORK');
  if((+e.idle_workers || 0) > c.workers) return t('e_TOO_MANY_IDLE');
  const st = siteSettings();
  if((+e.idle_workers || 0) > 0 && isOtherReason(e.idle_reason_id) && (e.idle_other || '').trim().length < 3) return t('e_IDLE_OTHER_NEEDED');
  if(st.idle_remark_pct && (+e.idle_workers || 0) * 100 / c.workers > st.idle_remark_pct && (e.remarks || '').trim().length < 3) return t('e_REMARKS_NEEDED_IDLE');
  if(st.photos_required && !(e.photos || []).length && !e.has_files) return t('e_PHOTO_NEEDED');
  return '';
}
function entryPayload(e){
  return { client_id: e.client_id, id: e.id, site_id: state.siteId, report_date: e.report_date, shift: e.shift, location_id: e.location_id,
    floor: (e.floor || '').trim(), agency_id: e.agency_id || null, normal_hours: +e.normal_hours || 0, ot_hours: +e.ot_hours || 0,
    idle_workers: +e.idle_workers || 0, idle_reason_id: e.idle_reason_id || null, remarks: e.remarks || '',
    idle_other: isOtherReason(e.idle_reason_id) ? (e.idle_other || '').trim() : '', attachments: (e.photos || []).length,
    labour: Object.entries(e.labour).filter(([, v]) => +v > 0).map(([trade_id, workers]) => ({ trade_id, workers: +workers })),
    work: e.work.map((w) => ({ activity_id: w.activity_id, quantity: +w.quantity, workers: +w.workers })) };
}
async function submitEntry(){
  const e = entry, err = $('#eErr'); err.textContent = '';
  const problem = entryProblems(e);
  if(problem){ err.textContent = problem; err.scrollIntoView({ block: 'center' }); return; }
  const btn = $('#eSubmit'); btn.disabled = true;
  const payload = entryPayload(e);
  try{
    if(state.online){
      try{
        const others = await rpc('same_place_reports', { p_location: e.location_id, p_date: e.report_date, p_shift: e.shift, p_floor: payload.floor, p_exclude: e.client_id });
        if(others && others.length){
          const names = others.map((o) => o.author_name + ' (' + o.workers + ')').join(', ');
          if(!await confirmBox(t('dup_warning', { names }), t('send_anyway'))){ btn.disabled = false; return; }
        }
      }catch(x){ /* the warning is a help only */ }
    }
    let sent = false, sentCode = '';
    if(state.online){
      try{
        const res = await rpc('save_report', { p: payload }); sentCode = res.report_code || '';
        try{ await uploadPhotos(res.id, state.siteId, e.photos || []); }catch(x){ toast(t('photos_later')); }
        sent = true;
      }catch(x){
        if(errText(x) !== t('e_OFFLINE')) throw x;
      }
    }
    if(!sent){ setQueue(queue().filter((q) => q.payload.client_id !== payload.client_id).concat({ payload, photos: e.photos || [], at: Date.now() })); }
    const floors = store.get('wf-floors:' + state.siteId, []);
    if(payload.floor) store.set('wf-floors:' + state.siteId, [payload.floor].concat(floors.filter((f) => f.toLowerCase() !== payload.floor.toLowerCase())).slice(0, 30));
    store.set('wf-last-entry:' + state.siteId, { location_id: e.location_id, agency_id: e.agency_id, normal_hours: e.normal_hours, ot_hours: e.ot_hours });
    store.del(draftKey()); entry = null;
    toast(sent ? (sentCode ? t('sent_code', { code: sentCode }) : t('sent')) : t('saved_offline'), 3500);
    go('reg');
  }catch(x){ err.textContent = errText(x); btn.disabled = false; }
}

/* ============================================================= REGISTER */
const regState = {};
function regFilters(){
  const k = state.siteId;
  if(!regState[k]) regState[k] = { range: 'week', quick: '', location: '', status: '', q: '', offset: 0 };
  return regState[k];
}
const statusBadge = (s) => '<span class="badge st-' + esc(s) + '">' + esc(t('st_' + s)) + '</span>';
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
      '<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px"><h1 style="font-size:20px">' + esc(t('register')) + '</h1>' +
        (can('export') ? '<button class="btn s" id="rXlsx">⬇ ' + esc(t('excel')) + '</button>' : '') + '</div>' +
      '<div class="filters">' +
        '<div class="row">' +
          '<div class="grow"><label class="f" for="rQuick">' + esc(t('show')) + '</label><select id="rQuick">' + [['', t('all_reports')], ['todo', t('waiting_on_me')], ['mine', t('mine')], ['returned', t('st_returned')]]
            .map(([k, n]) => '<option value="' + k + '"' + (f.quick === k ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></div>' +
          '<div class="grow"><label class="f" for="rRange">' + esc(t('dates')) + '</label><select id="rRange">' + [['today', t('today')], ['yesterday', t('yesterday')], ['week', t('this_week')], ['month', t('this_month')], ['last30', t('last_30')], ['ptd', t('ptd')]]
            .concat(f.range === 'custom' ? [['custom', fmtDate(f.from) + (f.to && f.to !== f.from ? ' – ' + fmtDate(f.to) : '')]] : [])
            .map(([k, n]) => '<option value="' + k + '"' + (f.range === k ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></div>' +
          '<div class="grow"><label class="f" for="rLoc">' + esc(t('location')) + '</label><select id="rLoc"><option value="">' + esc(t('all')) + '</option>' +
            visible.map((l) => '<option value="' + l.id + '"' + (f.location === l.id ? ' selected' : '') + '>' + esc(l.name) + '</option>').join('') + '</select></div>' +
          '<div class="grow"><label class="f" for="rStat">' + esc(t('status')) + '</label><select id="rStat"><option value="">' + esc(t('all')) + '</option>' +
            ['submitted', 'verified', 'approved', 'returned'].map((s) => '<option value="' + s + '"' + (f.status === s ? ' selected' : '') + '>' + esc(t('st_' + s)) + '</option>').join('') + '</select></div>' +
          '<div class="grow"><label class="f" for="rSearch">' + esc(t('search')) + '</label><input id="rSearch" type="search" value="' + esc(f.q) + '" placeholder="' + esc(t('search_eg')) + '"></div>' +
        '</div></div>' +
      (f.extra ? '<div class="banner" style="margin-top:8px">' + esc(t('filtered_by')) + ': <b>' + esc(f.extraLabel || '') + '</b> <button class="btn s" id="rClearX">✕ ' + esc(t('clear')) + '</button></div>' : '') +
      queuedHtml() +
      '<p class="mute" id="rCount" style="margin:6px 0"></p>' +
      '<div class="sheet"><table><thead><tr><th>' + esc(t('report_no')) + '</th><th>' + esc(t('date')) + '</th><th>' + esc(t('location')) + '</th><th>' + esc(t('floor_zone')) + '</th><th class="n">' + esc(t('workers')) + '</th><th>' + esc(t('eff_short')) + '</th><th>' + esc(t('status')) + '</th><th>' + esc(t('shift')) + '</th><th class="n">' + esc(t('manhrs')) + '</th><th class="n">' + esc(t('idle_short')) + '</th><th>' + esc(t('agency')) + '</th><th>' + esc(t('reported_by')) + '</th></tr></thead><tbody id="rBody"><tr><td colspan="12" class="empty">' + esc(t('loading')) + '</td></tr></tbody></table></div>' +
      '<button class="btn block" id="rMore" style="margin-top:10px" hidden>' + esc(t('load_more')) + '</button>';
    $('#rQuick').addEventListener('change', (e) => { f.quick = e.target.value; renderRegister(); });
    $('#rRange').addEventListener('change', (e) => { f.range = e.target.value; renderRegister(); });
    const cx = $('#rClearX'); if(cx) cx.addEventListener('click', () => { f.extra = null; f.extraLabel = ''; renderRegister(); });
    $('#rLoc').addEventListener('change', (e) => { f.location = e.target.value; renderRegister(); });
    $('#rStat').addEventListener('change', (e) => { f.status = e.target.value; renderRegister(); });
    let tm; $('#rSearch').addEventListener('input', (e) => { clearTimeout(tm); tm = setTimeout(() => { f.q = e.target.value.trim(); renderRegister(); }, 400); });
    $('#rMore').addEventListener('click', () => { f.offset += 50; renderRegister(true); });
    $('#rBody').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if(tr) openReport(tr.dataset.id); });
    $('#rBody').addEventListener('keydown', (e) => { if(e.key === 'Enter'){ const tr = e.target.closest('tr[data-id]'); if(tr) openReport(tr.dataset.id); } });
    const qb = $('#queued'); if(qb) qb.addEventListener('click', (e) => { const b = e.target.closest('[data-qedit]'); if(!b) return; editQueued(b.dataset.qedit); });
    const x = $('#rXlsx'); if(x) x.addEventListener('click', () => { const fl = regQuery(f); exportData('loc', { from: fl.from, to: fl.to, locations: fl.locations }, 'xlsx'); });
  }
  const fl = regQuery(f);
  let res;
  try{ res = await rpc('list_reports', { p_site: state.siteId, f: fl, p_offset: f.offset, p_limit: 50 }); }
  catch(e){ $('#rBody').innerHTML = '<tr><td colspan="12" class="empty">' + esc(errText(e)) + '</td></tr>'; return; }
  if(state.view !== 'reg') return;
  const rows = res.rows.map((r) => '<tr tabindex="0" data-id="' + r.id + '"><td class="num"><b>' + esc(r.report_code || '–') + '</b></td><td class="num">' + esc(fmtDate(r.report_date)) + '</td><td>' + esc(r.location) + '</td><td>' + esc(r.floor) + (r.files ? ' <span class="mute" title="' + esc(t('photos_files')) + '">📎' + r.files + '</span>' : '') + '</td><td class="n num">' + num(r.workers) + '</td><td>' + effBadge(r.eff, r.norm_pending) + '</td><td>' + statusBadge(r.status) + (r.late ? ' <span class="badge b-warn">' + esc(t('late')) + '</span>' : '') + '</td>' +
    '<td>' + esc(t(r.shift)) + '</td><td class="n num">' + num(r.manhours, 1) + '</td><td class="n num">' + num(r.idle) + '</td><td>' + esc(r.agency || '') + '</td><td>' + esc(r.author_name) + '</td></tr>').join('');
  if(append) $('#rBody').insertAdjacentHTML('beforeend', rows);
  else $('#rBody').innerHTML = rows || '<tr><td colspan="12" class="empty">' + esc(t('no_reports')) + '</td></tr>';
  $('#rCount').textContent = t('showing_n_of', { n: Math.min(f.offset + 50, res.total), total: res.total });
  $('#rMore').hidden = f.offset + 50 >= res.total;
}
function regQuery(f){
  const today = todayStr();
  let from = { today, yesterday: addDays(today, -1), week: rangeDates({ range: 'week' })[0], month: today.slice(0, 8) + '01', last30: addDays(today, -29), ptd: null }[f.range];
  let to = f.range === 'yesterday' ? addDays(today, -1) : null;
  if(f.range === 'custom'){ from = f.from || null; to = f.to || null; }
  const q = Object.assign({ from, to, locations: f.location ? [f.location] : [], status: f.status, q: f.q }, f.extra || {});
  if(f.quick === 'mine') q.mine = true;
  if(f.quick === 'returned') q.status = 'returned';
  if(f.quick === 'todo') q.todo = true;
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
  entry = { client_id: p.client_id, id: p.id, site_id: state.siteId, report_date: p.report_date, shift: p.shift, location_id: p.location_id, floor: p.floor,
    agency_id: p.agency_id || '', normal_hours: p.normal_hours, ot_hours: p.ot_hours, idle_workers: p.idle_workers, idle_reason_id: p.idle_reason_id || '',
    idle_other: p.idle_other || '', remarks: p.remarks, labour: Object.fromEntries(p.labour.map((l) => [l.trade_id, l.workers])), work: p.work.map((w) => Object.assign({}, w)),
    photos: item.photos || [], mode: p.id ? 'edit' : 'new' };
  setQueue(queue().filter((x) => x.payload.client_id !== clientId));
  saveDraft(); go('new');
}

/* --------------------------------------------------------- report detail */
async function openReport(id){
  let d;
  const m = openModal('<p class="empty">' + esc(t('loading')) + '</p>', null, { noFocus: true });
  try{ d = await rpc('get_report', { p_report: id }); }catch(e){ m.box.innerHTML = '<div class="mhead"><h2></h2><button class="close" data-close>×</button></div><p class="err">' + esc(errText(e)) + '</p>'; return; }
  const r = d.report, can_ = d.can || {};
  const hrs = (+r.normal_hours) + (+r.ot_hours);
  const STEP = { submit: t('ev_submit'), edit: t('ev_edit'), resubmit: t('ev_resubmit'), verify: t('ev_verify'), approve: t('ev_approve'), return: t('ev_return'), reopen: t('ev_reopen') };
  m.box.innerHTML =
    printHead(t('daily_report') + (r.report_code ? ' ' + r.report_code : ''), esc(r.location + (r.floor ? ' · ' + r.floor : '') + ' · ' + fmtDate(r.report_date) + ' · ' + t(r.shift))) +
    '<div class="mhead"><h2>' + (r.report_code ? '<span class="num" style="color:var(--red)">' + esc(r.report_code) + '</span> ' : '') + esc(r.location) + (r.floor ? ' · ' + esc(r.floor) : '') + '</h2><button class="close noprint" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    '<p style="margin:-4px 0 6px">' + esc(fmtDate(r.report_date)) + ' · ' + esc(t(r.shift)) + ' · ' + statusBadge(r.status) + (r.late ? ' <span class="badge b-warn">' + esc(t('late')) + '</span>' : '') + '</p>' + flowBar(r.status) +
    '<p class="mute">' + esc(t('reported_by')) + ': <b>' + esc(r.author_name) + '</b>' + (r.agency ? ' · ' + esc(t('agency')) + ': ' + esc(r.agency) : '') + '</p>' +
    '<div class="kpis">' +
      '<div class="kpi hero"><span>' + esc(t('k_eff')) + '</span><b class="num">' + pct(d.eff) + '</b></div>' +
      '<div class="kpi"><span>' + esc(t('workers')) + '</span><b class="num">' + num(r.workers) + '</b></div>' +
      '<div class="kpi"><span>' + esc(t('hours')) + '</span><b class="num">' + num(r.normal_hours, 1) + (+r.ot_hours ? ' + ' + num(r.ot_hours, 1) : '') + '</b><small>' + esc(t('normal_plus_ot')) + '</small></div>' +
      '<div class="kpi"><span>' + esc(t('k_manhours')) + '</span><b class="num">' + num(r.workers * hrs, 1) + '</b></div></div>' +
    '<div class="card"><h2>' + esc(t('step_labour')) + '</h2><table><tbody>' + d.labour.map((l) => '<tr><td>' + esc(L(l.labels, l.key)) + '</td><td class="n num">' + num(l.workers) + '</td></tr>').join('') + '</tbody></table></div>' +
    '<div class="card"><h2>' + esc(t('step_work')) + '</h2>' + (d.work.length ? '<div class="scroll"><table><thead><tr><th>' + esc(t('activity')) + '</th><th class="n">' + esc(t('quantity')) + '</th><th class="n">' + esc(t('workers')) + '</th><th class="n">' + esc(t('target')) + '</th><th>' + esc(t('eff_short')) + '</th></tr></thead><tbody>' +
      d.work.map((w) => '<tr><td>' + esc(L(w.labels, w.key)) + '</td><td class="n num">' + num(w.quantity, 2) + ' ' + esc(w.unit) + '</td><td class="n num">' + num(w.workers) + '</td><td class="n num">' + (w.target == null ? '–' : num(w.target, 1)) + '</td><td>' + effBadge(w.eff, w.rate == null) + '</td></tr>').join('') +
      '</tbody></table></div>' : '<p class="mute">' + esc(t('no_work_yet')) + '</p>') + '</div>' +
    '<div class="card"><h2>' + esc(t('step_idle')) + '</h2><p style="margin:0">' + esc(t('idle_workers')) + ': <b class="num">' + num(r.idle_workers) + '</b>' + (r.idle_reason ? ' · ' + esc(L(r.idle_reason.labels, r.idle_reason.key)) : '') + (r.idle_other ? ': ' + esc(r.idle_other) : '') + '</p>' +
      (r.remarks ? '<p style="white-space:pre-wrap;margin:8px 0 0">' + esc(r.remarks) + '</p>' : '') + '<div class="photos" id="dPhotos" style="margin-top:8px"></div><div class="files" id="dFiles"></div></div>' +
    '<div class="card signoffs"><h2>' + esc(t('signoffs')) + '</h2><div class="scroll"><table><thead><tr><th>' + esc(t('step')) + '</th><th>' + esc(t('name')) + '</th><th>' + esc(t('signature')) + '</th><th>' + esc(t('date_time')) + '</th><th>' + esc(t('comment')) + '</th></tr></thead><tbody>' +
      d.events.map((ev) => '<tr><td><b>' + esc(STEP[ev.action] || ev.action) + '</b></td><td>' + esc(ev.name) + '<br><span class="mute">' + esc(roleName(ev.role)) + '</span></td><td>' + (ev.signature && /^data:image\/png;base64,/.test(ev.signature) ? '<img src="' + ev.signature + '" alt="' + esc(t('signature_of', { n: ev.name })) + '">' : '<span class="mute">–</span>') + '</td><td class="num">' + esc(fmtTime(ev.at)) + '</td><td>' + esc(ev.comment) + '</td></tr>').join('') +
      '</tbody></table></div></div>' +
    '<div class="row noprint" style="margin-bottom:8px">' +
      (can_.verify ? '<button class="btn p grow" data-act="verify">✓ ' + esc(t('verify')) + '</button>' : '') +
      (can_.approve ? '<button class="btn p grow" data-act="approve">✓ ' + esc(t('approve')) + '</button>' : '') +
      (can_.return ? '<button class="btn d grow" data-act="return">↩ ' + esc(t('return')) + '</button>' : '') +
      (can_.reopen ? '<button class="btn d grow" data-act="reopen">' + esc(t('reopen')) + '</button>' : '') +
      (can_.edit ? '<button class="btn grow" data-act="edit">✎ ' + esc(t('edit')) + '</button>' : '') +
      '<button class="btn grow" data-act="print">🖨 ' + esc(t('print_pdf')) + '</button></div>';
  // photos: private, so each gets a short-lived link
  // files: listed straight away, each opens through its own short-lived link
  const files = d.photos.filter((p) => !/^image\//.test(p.mime || 'image/jpeg'));
  $('#dFiles', m.box).innerHTML = files.map((p) => '<div class="file"><span class="fi" aria-hidden="true">' + fileIcon(p.mime, p.name) + '</span><span class="fn">' + esc(p.name || p.path.split('/').pop()) + '</span><span class="mute">' + esc(fileSize(p.size)) + '</span><button type="button" class="btn s" data-open="' + esc(p.path) + '">' + esc(t('open')) + '</button></div>').join('');
  d.photos.filter((p) => /^image\//.test(p.mime || 'image/jpeg')).forEach(async (p) => {
    const { data } = await sb.storage.from('report-photos').createSignedUrl(p.path, 3600).catch(() => ({}));
    if(data && data.signedUrl){ const el = $('#dPhotos', m.box); if(el) el.insertAdjacentHTML('beforeend', '<a href="' + esc(data.signedUrl) + '" target="_blank" rel="noopener"><img src="' + esc(data.signedUrl) + '" alt="' + esc(t('photo')) + '"></a>'); }
  });
  m.box.addEventListener('click', async (e) => {
    const fb = e.target.closest('[data-open]');
    if(fb){ const w = window.open('', '_blank'); const { data } = await sb.storage.from('report-photos').createSignedUrl(fb.dataset.open, 600).catch(() => ({}));
      if(data && data.signedUrl){ if(w) w.location = data.signedUrl; else location.href = data.signedUrl; } else { if(w) w.close(); toast(t('e_OFFLINE')); } return; }
    const b = e.target.closest('[data-act]'); if(!b) return;
    const a = b.dataset.act;
    if(a === 'print'){ document.body.classList.add('printing-modal'); window.print(); setTimeout(() => document.body.classList.remove('printing-modal'), 500); return; }
    if(a === 'edit'){
      const ret = [...d.events].reverse().find((ev) => ev.action === 'return' || ev.action === 'reopen');
      entry = { client_id: r.client_id, id: r.id, site_id: state.siteId, report_date: r.report_date, shift: r.shift, location_id: r.location_id, floor: r.floor,
        agency_id: r.agency_id || '', normal_hours: r.normal_hours, ot_hours: r.ot_hours, idle_workers: r.idle_workers, idle_reason_id: r.idle_reason_id || '',
        idle_other: r.idle_other || '', has_files: d.photos.length > 0, remarks: r.remarks, labour: Object.fromEntries(d.labour.map((l) => [l.trade_id, l.workers])),
        work: d.work.map((w) => ({ activity_id: w.activity_id, quantity: w.quantity, workers: w.workers })), photos: [], mode: 'edit',
        return_comment: r.status === 'returned' && ret ? ret.name + ': ' + ret.comment : '' };
      saveDraft(); m.close(); go('new'); return;
    }
    signOff(r, a, () => { m.close(); openReport(r.id); if(state.view === 'reg') renderRegister(); });
  });
}

/* ------------------------------------------------------ signed sign-off */
function signOff(r, action, done){
  const needsComment = action === 'return' || action === 'reopen';
  const title = { verify: t('verify'), approve: t('approve'), return: t('return'), reopen: t('reopen') }[action];
  openModal('<div class="mhead"><h2>' + esc(title) + ': ' + esc(r.location) + ' ' + esc(r.floor) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    '<div class="stamp">' + esc(state.me.full_name) + '<small>' + esc(roleName(state.me.role)) + ' · ' + esc(site().name) + '</small><small class="num" id="sNow"></small></div>' +
    '<p class="hint">' + esc(t('time_stamped')) + '</p>' +
    '<label class="f" for="sCom" style="margin-top:12px">' + esc(t('comment')) + (needsComment ? ' *' : ' (' + t('optional') + ')') + '</label><textarea id="sCom" maxlength="1000" placeholder="' + esc(needsComment ? t('say_what_to_fix') : '') + '"></textarea>' +
    '<label class="f" style="margin-top:12px">' + esc(t('sign_here')) + ' *</label><canvas class="sigpad" id="sPad" aria-label="' + esc(t('sign_here')) + '"></canvas>' +
    '<div class="row" style="margin-top:6px"><button class="btn s" id="sClear" type="button">' + esc(t('clear')) + '</button><span class="mute grow">' + esc(t('sign_help')) + '</span></div>' +
    '<p class="err" id="sErr" role="alert"></p>' +
    '<button class="btn ' + (needsComment ? 'd' : 'p') + ' block" id="sOk" disabled>' + esc(t('sign_and', { a: title })) + '</button>',
    (box, close) => {
      $('#sNow', box).textContent = fmtTime(new Date().toISOString());
      const pad = sigPad($('#sPad', box), () => update());
      const com = $('#sCom', box), ok = $('#sOk', box);
      function update(){ ok.disabled = !pad.drawn() || (needsComment && !com.value.trim()); }
      com.addEventListener('input', update);
      $('#sClear', box).addEventListener('click', () => { pad.clear(); update(); });
      ok.addEventListener('click', async () => {
        ok.disabled = true; $('#sErr', box).textContent = '';
        try{ await rpc('review_report', { p_report: r.id, p_action: action, p_signature: pad.data(), p_comment: com.value.trim() }); close(); toast(t('done_' + action)); done(); }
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
async function renderNorms(){
  if(!can('set_norms')){ go('more'); return; }
  $('#view').innerHTML = '<button class="btn s noprint" id="nBack" style="margin-bottom:10px">← ' + esc(t('back')) + '</button><h1 style="font-size:20px;margin-bottom:6px">' + esc(t('norms')) + '</h1>' +
    '<p class="mute" style="margin-top:0">' + esc(t('norms_help')) + '</p><div id="nBody"><p class="empty">' + esc(t('loading')) + '</p></div>';
  $('#nBack').addEventListener('click', () => go('more'));
  let sugg = [];
  try{ await loadSite(); sugg = await rpc('suggested_norms', { p_site: state.siteId, p_days: 28 }); }catch(e){ toast(errText(e)); }
  if(state.view !== 'norms') return;
  const sMap = Object.fromEntries((sugg || []).map((s) => [s.activity_id, s]));
  $('#nBody').innerHTML = state.data.activities.map((a) => {
    const cur = (a.norms || [])[0], s = sMap[a.id];
    return '<div class="card" data-a="' + a.id + '"><h2>' + esc(L(a.labels, a.key)) + ' <small>' + esc(t('per_manhour', { u: a.unit })) + '</small></h2>' +
      '<p style="margin:0 0 6px">' + (a.rate ? esc(t('approved_norm')) + ': <b class="num">' + num(a.rate, 3) + '</b>' + (cur ? ' <span class="mute">' + esc(t('from')) + ' ' + esc(fmtDate(cur.from)) + ' · ' + esc(cur.by || '') + '</span>' : '')
                                         : '<span class="badge b-warn">' + esc(t('norm_pending')) + '</span>') + '</p>' +
      '<p class="mute" style="margin:0 0 8px">' + (a.reference_rate ? esc(t('reference_figure')) + ': <span class="num">' + num(a.reference_rate, 3) + '</span>' : '') +
        (s ? ' · ' + esc(t('suggested')) + ': <b class="num">' + num(s.median, 3) + '</b> ' + esc(t('from_n_lines', { n: s.lines })) : '') + '</p>' +
      '<div class="row"><div class="grow"><label class="f">' + esc(t('new_norm')) + '</label><input type="number" inputmode="decimal" min="0" step="any" data-k="rate" value="' + (s ? esc(s.median) : '') + '" placeholder="' + esc(a.rate || a.reference_rate || '') + '"></div>' +
        '<div class="grow"><label class="f">' + esc(t('applies_from')) + '</label><input type="date" data-k="from" value="' + todayStr() + '"></div>' +
        '<div class="grow" style="flex-basis:220px"><label class="f">' + esc(t('note')) + '</label><input data-k="note" maxlength="300" placeholder="' + esc(t('norm_note_eg')) + '"></div>' +
        '<button class="btn p" data-save>' + esc(t('save')) + '</button></div>' +
      ((a.norms || []).length ? '<details class="more"><summary>' + esc(t('history')) + ' (' + a.norms.length + ')</summary><table><tbody>' +
        a.norms.map((n) => '<tr><td class="num">' + esc(fmtDate(n.from)) + '</td><td class="n num">' + num(n.rate, 3) + '</td><td>' + esc(n.by || '') + '</td><td>' + esc(n.note || '') + '</td></tr>').join('') + '</tbody></table></details>' : '') +
      '</div>';
  }).join('');
  $('#nBody').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-save]'); if(!b) return;
    const box = b.closest('[data-a]'), val = (k) => $('[data-k=' + k + ']', box).value;
    if(!(+val('rate') > 0)){ toast(t('e_BAD_RATE')); return; }
    b.disabled = true;
    try{ await rpc('set_norm', { p_site: state.siteId, p_activity: box.dataset.a, p_rate: +val('rate'), p_from: val('from'), p_note: val('note') }); toast(t('saved')); renderNorms(); }
    catch(x){ toast(errText(x)); b.disabled = false; }
  });
}

/* ================================================================= MORE */
function moreHtml(){
  const me = state.me, s = site();
  return '<div class="card"><h2>' + esc(me.full_name) + '</h2><p class="mute" style="margin:0">' + esc(roleName(me.role)) + (s && s.is_admin ? ' · ' + esc(t('site_admin')) : '') + (me.is_main_admin ? ' · ' + esc(t('main_admin')) : '') + '<br>' + esc(t('login_label')) + ': <span class="num">' + esc(me.login_id) + '</span></p></div>' +
    '<div class="card"><div class="row">' +
      (s && can('set_norms') ? '<button class="btn grow" data-go="norms">' + esc(t('norms')) + '</button>' : '') +
      (s && isAdmin() ? '<button class="btn grow" data-go="admin">' + esc(t('admin')) + '</button>' : '') +
      (state.sites.length > 1 ? '<button class="btn grow" id="mSite">' + esc(t('choose_site')) + '</button>' : '') + '</div></div>' +
    '<div class="card"><h2>' + esc(t('language')) + '</h2><div class="chips" id="mLang">' + LANGS.map(([k, n]) => '<button type="button" class="chip" data-l="' + k + '" aria-pressed="' + (k === lang) + '">' + n + '</button>').join('') + '</div><p class="hint">' + esc(t('machine_translated')) + '</p>' +
      '<label class="row" style="align-items:center;gap:8px;margin-top:10px;min-height:44px"><input type="checkbox" id="mSun"' + (document.documentElement.classList.contains('sun') ? ' checked' : '') + '> ' + esc(t('sunlight_mode')) + '</label></div>' +
    '<div class="card"><h2>' + esc(t('change_password')) + '</h2><div class="row"><div class="grow"><label class="f" for="mPw">' + esc(t('new_password')) + '</label><input id="mPw" type="password" autocomplete="new-password" minlength="8"></div><button class="btn" id="mPwBtn">' + esc(t('save')) + '</button></div></div>' +
    '<div class="card"><p class="mute" style="margin:0 0 10px">' + esc(t('waiting_n', { n: queue().length })) + ' · ' + esc(t('build')) + ' ' + APP_BUILD + '</p><button class="btn d block" id="mOut">' + esc(t('sign_out')) + '</button></div>';
}
function bindMore(root){
  root.addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if(b) go(b.dataset.go); });
  const ms = $('#mSite', root); if(ms) ms.addEventListener('click', () => $('#siteBtn').click());
  $('#mLang', root).addEventListener('click', (e) => { const b = e.target.closest('[data-l]'); if(b) setLang(b.dataset.l); });
  $('#mSun', root).addEventListener('change', (e) => { document.documentElement.classList.toggle('sun', e.target.checked); store.set('wf-sun', e.target.checked); $('#sunBtn').setAttribute('aria-pressed', e.target.checked); });
  $('#mPwBtn', root).addEventListener('click', async () => {
    const v = $('#mPw', root).value; if(v.length < 8){ toast(t('e_PASSWORD_8_CHARACTERS')); return; }
    const { error } = await sb.auth.updateUser({ password: v }); if(error) toast(errText(error)); else { $('#mPw', root).value = ''; toast(t('saved')); }
  });
  $('#mOut', root).addEventListener('click', signOut);
}
function renderMore(){ $('#view').innerHTML = moreHtml(); bindMore($('#view')); }

/* ================================================================ ADMIN */
const ROLES = ['chargehand', 'super_foreman', 'engineer', 'manager', 'executive'];
let adminTab = 'settings', adminData = null;
async function renderAdmin(){
  if(!isAdmin()){ go('more'); return; }
  $('#view').innerHTML = '<button class="btn s" id="aBack" style="margin-bottom:10px">← ' + esc(t('back')) + '</button>' +
    '<h1 style="font-size:20px;margin-bottom:8px">' + esc(t('admin')) + ': ' + esc(site().name) + '</h1>' +
    '<div class="tabs" id="aTabs">' + [['settings', t('site_settings')], ['people', t('people')], ['ticks', t('permissions')], ['locations', t('locations')], ['lists', t('lists')]].concat(state.me.is_main_admin ? [['sites', t('sites')]] : [])
      .map(([k, n]) => '<button class="chip" data-tab="' + k + '" aria-pressed="' + (adminTab === k) + '">' + esc(n) + '</button>').join('') + '</div><div id="aBody"><p class="empty">' + esc(t('loading')) + '</p></div>';
  $('#aBack').addEventListener('click', () => go('more'));
  $('#aTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if(!b) return; adminTab = b.dataset.tab; renderAdmin(); });
  try{ adminData = await rpc('admin_site', { p_site: state.siteId }); }catch(e){ $('#aBody').innerHTML = '<p class="err">' + esc(errText(e)) + '</p>'; return; }
  if(state.view !== 'admin') return;
  ({ settings: adminSettings, people: adminPeople, ticks: adminTicks, locations: adminLocations, lists: adminLists, sites: adminSites }[adminTab])($('#aBody'));
}
const reloadAdmin = async () => { await loadSite().catch(() => {}); renderAdmin(); };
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
  const inp = (id, key, label, ph, max) => '<div class="grow" style="min-width:200px"><label class="f" for="' + id + '">' + esc(label) + '</label><input id="' + id + '" data-s="' + key + '" maxlength="' + (max || 120) + '" value="' + esc(S[key] ?? '') + '" placeholder="' + esc(ph || '') + '"></div>';
  const group = (title, sub, body, open) => '<details class="sg"' + (open ? ' open' : '') + '><summary><span class="sg-title">' + esc(title) + '</span><span class="sg-sub">' + esc(sub) + '</span></summary><div class="card">' + body + '</div></details>';
  el.innerHTML =
    group(t('sg_brand'), t('sg_brand_sub'),
      '<label class="f">' + esc(t('site_logo')) + '</label><div class="logo-preview"><img id="ssLogo" alt=""></div>' +
      '<div class="row"><label class="btn s">⬆ ' + esc(t('upload_logo')) + '<input type="file" accept="image/png,image/jpeg,image/webp" id="ssLogoIn" hidden></label><button type="button" class="btn s" id="ssLogoDel">' + esc(t('use_company_logo')) + '</button></div>' +
      '<p class="hint">' + esc(t('logo_help')) + '</p>' +
      '<div class="row">' + inp('ssName', 'name', t('site_name'), '', 80) + inp('ssProj', 'project_name', t('project_name'), 'Al Hamra Waterfront') + '</div>' +
      '<div class="row">' + inp('ssCode', 'project_code', t('project_code'), '18039', 30) + inp('ssClient', 'client', t('client')) + '</div>' +
      '<div class="row">' + inp('ssMc', 'main_contractor', t('main_contractor')) + inp('ssCons', 'consultant', t('consultant')) + '</div>', true) +
    group(t('sg_reports'), t('sg_reports_sub'),
      '<div class="row">' + inp('ssPrefix', 'report_prefix', t('report_prefix'), S.code, 12) +
        '<div class="grow" style="min-width:200px"><label class="f" for="ssHours">' + esc(t('default_hours')) + '</label><input id="ssHours" data-s="default_hours" type="number" inputmode="decimal" min="1" max="16" step="0.5" value="' + esc(S.default_hours ?? 8) + '"></div>' +
        '<div class="grow" style="min-width:200px"><label class="f" for="ssCut">' + esc(t('cutoff_time')) + '</label><input id="ssCut" data-s="cutoff_time" type="time" value="' + esc(S.cutoff_time || '') + '"></div></div>' +
      '<p class="hint" id="ssPrefixEg"></p><p class="hint">' + esc(t('cutoff_help')) + '</p>') +
    group(t('sg_rules'), t('sg_rules_sub'),
      '<label class="chk"><input type="checkbox" id="ssPhotos"' + (S.photos_required ? ' checked' : '') + '> ' + esc(t('rule_photos')) + '</label>' +
      '<div style="max-width:320px"><label class="f" for="ssIdle">' + esc(t('rule_idle')) + '</label><input id="ssIdle" type="number" inputmode="numeric" min="1" max="100" placeholder="' + esc(t('off')) + '" value="' + esc(S.idle_remark_pct ?? '') + '"></div>' +
      '<p class="hint">' + esc(t('rules_help')) + '</p>') +
    group(t('sg_language'), t('sg_language_sub'),
      '<label class="f" for="ssLang">' + esc(t('default_language')) + '</label><select id="ssLang">' + LANGS.map(([k, n]) => '<option value="' + k + '"' + (S.default_language === k ? ' selected' : '') + '>' + n + '</option>').join('') + '</select>' +
      '<p class="hint">' + esc(t('default_language_help')) + '</p>') +
    '<p class="err" id="ssErr" role="alert"></p><button class="btn p block" id="ssSave">' + esc(t('save_settings')) + '</button>' +
    (S.updated_at ? '<p class="hint">' + esc(t('last_changed', { n: S.updated_by || '', d: fmtDate(S.updated_at) + ' ' + fmtTime(S.updated_at) })) + '</p>' : '');
  const showLogo = () => { $('#ssLogo', el).src = logo || companyLogo(); $('#ssLogoDel', el).hidden = !logo; };
  const showPrefix = () => { const p = ($('#ssPrefix', el).value.trim() || S.code || '').toUpperCase(), l = (adminData.locations[0] || {}).code || 'TA';
    $('#ssPrefixEg', el).textContent = t('prefix_example', { code: p + '-' + l + '-0001' }); };
  showLogo(); showPrefix();
  $('#ssPrefix', el).addEventListener('input', showPrefix);
  $('#ssLogoIn', el).addEventListener('change', async (e) => { const f = e.target.files[0]; if(!f) return; try{ logo = await shrinkLogo(f); showLogo(); }catch(x){ toast(t('e_BAD_LOGO')); } e.target.value = ''; });
  $('#ssLogoDel', el).addEventListener('click', () => { logo = ''; showLogo(); });
  $('#ssSave', el).addEventListener('click', async () => {
    const err = $('#ssErr', el); err.textContent = '';
    const p = { logo, photos_required: $('#ssPhotos', el).checked, idle_remark_pct: $('#ssIdle', el).value.trim(), default_language: $('#ssLang', el).value };
    $$('[data-s]', el).forEach((i) => { p[i.dataset.s] = i.value.trim(); });
    p.report_prefix = (p.report_prefix || '').toUpperCase();
    if(p.report_prefix === (S.code || '')) p.report_prefix = '';
    const b = $('#ssSave', el); b.disabled = true;
    try{ adminData.settings = await rpc('admin_save_site_settings', { p_site: state.siteId, p });
      const boot = await rpc('app_bootstrap'); state.sites = boot.sites; await loadSite().catch(() => {}); render(); toast(t('saved')); }
    catch(x){ err.textContent = errText(x); b.disabled = false; }
  });
}
function adminPeople(el){
  const A = adminData, locName = (id) => (A.locations.find((l) => l.id === id) || {}).name || '';
  el.innerHTML = '<div class="row" style="margin-bottom:10px"><button class="btn p" id="pAdd">+ ' + esc(t('add_person')) + '</button><button class="btn" id="pExisting">' + esc(t('add_existing')) + '</button></div>' +
    '<div class="sheet" style="max-height:none"><table style="min-width:720px"><thead><tr><th>' + esc(t('name')) + '</th><th>' + esc(t('login_label')) + '</th><th>' + esc(t('role')) + '</th><th>' + esc(t('locations')) + '</th><th>' + esc(t('admin')) + '</th><th>' + esc(t('status')) + '</th></tr></thead><tbody>' +
    A.people.map((p) => '<tr tabindex="0" data-p="' + p.id + '"><td><b>' + esc(p.full_name) + '</b>' + (Object.keys(p.overrides).length ? ' <span class="badge b-warn">' + esc(t('own_ticks')) + '</span>' : '') + '</td><td class="num">' + esc(p.login_id) + '</td><td>' + esc(roleName(p.role)) + '</td>' +
      '<td class="wrap">' + esc(p.locations.map(locName).join(', ') || (p.role === 'executive' ? t('all_locations') : '–')) + '</td><td>' + (p.is_admin || p.is_main_admin ? '✓' : '') + '</td><td>' + (p.active ? esc(t('active')) : '<span class="badge b-bad">' + esc(t('switched_off')) + '</span>') + '</td></tr>').join('') +
    '</tbody></table></div><p class="hint">' + esc(t('people_help')) + '</p>';
  $('#pAdd', el).addEventListener('click', () => personForm(null));
  $('#pExisting', el).addEventListener('click', () => {
    openModal('<div class="mhead"><h2>' + esc(t('add_existing')) + '</h2><button class="close" data-close>×</button></div><label class="f" for="exLogin">' + esc(t('login_label')) + '</label><input id="exLogin"><p class="err" id="exErr"></p><button class="btn p block" id="exOk">' + esc(t('add')) + '</button>',
      (box, close) => $('#exOk', box).addEventListener('click', async () => {
        try{ await rpc('admin_add_existing', { p_site: state.siteId, p_login: $('#exLogin', box).value.includes('@') ? $('#exLogin', box).value : $('#exLogin', box).value.trim().toLowerCase() }); close(); toast(t('saved')); reloadAdmin(); }
        catch(e){ $('#exErr', box).textContent = errText(e); }
      }));
  });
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
             '<div class="grow"><label class="f" for="pfPw">' + esc(t('first_password')) + '</label><input id="pfPw" minlength="8" placeholder="' + esc(t('min_8')) + '"></div></div>' : '') +
    '<div class="row" style="margin-top:8px"><div class="grow"><label class="f" for="pfName">' + esc(t('full_name')) + '</label><input id="pfName" value="' + esc(p ? p.full_name : '') + '"></div>' +
      '<div class="grow"><label class="f" for="pfRole">' + esc(t('role')) + '</label><select id="pfRole">' + roleOpts + '</select></div></div>' +
    '<label class="f" style="margin-top:10px">' + esc(t('locations')) + '</label><div class="chips" id="pfLocs">' + locs.map((l) => '<button type="button" class="chip" data-l="' + l.id + '" aria-pressed="' + sel.has(l.id) + '">' + esc(l.name) + '</button>').join('') + '</div>' +
    '<label class="row" style="align-items:center;gap:8px;margin-top:10px;min-height:44px"><input type="checkbox" id="pfAdmin"' + (p && p.is_admin ? ' checked' : '') + '> ' + esc(t('site_admin_tick')) + '</label>' +
    (isNew ? '' :
      '<details class="more"><summary>' + esc(t('own_ticks')) + '</summary><p class="hint">' + esc(t('own_ticks_help')) + '</p><table><tbody>' +
        A.permission_keys.map((k) => { const o = p.overrides[k.key]; const roleVal = A.role_permissions[p.role + ':' + k.key];
          return '<tr><td>' + esc(t('perm_' + k.key)) + '</td><td><select data-perm="' + k.key + '" style="min-width:150px"><option value=""' + (o === undefined ? ' selected' : '') + '>' + esc(t('as_role', { v: roleVal ? t('yes') : t('no') })) + '</option><option value="1"' + (o === true ? ' selected' : '') + '>' + esc(t('yes')) + '</option><option value="0"' + (o === false ? ' selected' : '') + '>' + esc(t('no')) + '</option></select></td></tr>'; }).join('') +
        '</tbody></table></details>' +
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
          const login = $('#pfLogin', box).value.trim(), pw = $('#pfPw', box).value;
          if(!login) throw new Error('BAD_LOGIN'); if(pw.length < 8) throw new Error('PASSWORD_8_CHARACTERS');
          const res = await callUsersFn({ action: 'create', site_id: state.siteId, login, full_name: name, role, password: pw, is_admin: adm, locations: [...sel] });
          close(); toast(t('person_added', { login: res.login })); reloadAdmin(); return;
        }
        await rpc('admin_update_member', { p_site: state.siteId, p_user: p.id, p: { full_name: name, role, is_admin: adm, locations: [...sel] } });
        for(const s of $$('[data-perm]', box)){
          const v = s.value === '' ? null : s.value === '1', old = p.overrides[s.dataset.perm];
          if((old === undefined ? null : old) !== v) await rpc('admin_set_user_perm', { p_site: state.siteId, p_user: p.id, p_perm: s.dataset.perm, p_allowed: v });
        }
        close(); toast(t('saved')); reloadAdmin();
      }));
      if(!isNew){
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
  el.innerHTML = '<p class="mute" style="margin-top:0">' + esc(t('ticks_help')) + '</p><div class="sheet" style="max-height:none"><table class="perm-grid" style="min-width:640px"><thead><tr><th>' + esc(t('permission')) + '</th>' + ROLES.map((r) => '<th>' + esc(roleName(r)) + '</th>').join('') + '</tr></thead><tbody>' +
    A.permission_keys.map((k) => '<tr><td>' + esc(t('perm_' + k.key)) + '</td>' + ROLES.map((r) => '<td><input type="checkbox" aria-label="' + esc(roleName(r) + ': ' + t('perm_' + k.key)) + '" data-role="' + r + '" data-perm="' + k.key + '"' + (A.role_permissions[r + ':' + k.key] ? ' checked' : '') + '></td>').join('') + '</tr>').join('') +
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
    '<td><input data-k="sort_order" type="number" value="' + esc(l.sort_order ?? 0) + '" style="width:80px" aria-label="' + esc(t('order')) + '"></td><td><input type="checkbox" data-k="active"' + (l.active !== false ? ' checked' : '') + ' aria-label="' + esc(t('active')) + '"></td><td><button class="btn s" data-save>' + esc(t('save')) + '</button></td></tr>';
  el.innerHTML = '<p class="mute" style="margin-top:0">' + esc(t('locations_help')) + '</p><div class="scroll"><table><thead><tr><th>' + esc(t('code')) + '</th><th>' + esc(t('name')) + '</th><th>' + esc(t('order')) + '</th><th>' + esc(t('active')) + '</th><th></th></tr></thead><tbody>' +
    A.locations.map(rowH).join('') + rowH({ sort_order: A.locations.length + 1 }) + '</tbody></table></div>';
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-save]'); if(!b) return; const tr = b.closest('tr'), v = (k) => $('[data-k=' + k + ']', tr);
    try{ await rpc('admin_save_location', { p_site: state.siteId, p: { id: tr.dataset.id || null, code: v('code').value, name: v('name').value, sort_order: +v('sort_order').value || 0, active: v('active').checked } }); toast(t('saved')); reloadAdmin(); }
    catch(x){ toast(errText(x)); }
  });
}
function adminLists(el){
  const A = adminData;
  const listBlock = (kind, title, items, extra) => '<div class="card" data-kind="' + kind + '"><h2>' + esc(title) + '</h2><div class="scroll"><table><tbody>' +
    items.map((x) => '<tr data-id="' + x.id + '"><td>' + esc(kind === 'agencies' ? x.name : L(x.labels, x.key)) + (x.unit ? ' <span class="mute">(' + esc(x.unit) + ')</span>' : '') + (x.shared ? ' <span class="badge b-none">' + esc(t('shared')) + '</span>' : '') + '</td>' +
      '<td style="width:1%"><button class="btn s" data-edit>' + esc(t('edit')) + '</button></td></tr>').join('') +
    '</tbody></table></div><button class="btn ghost" data-new style="margin-top:8px">+ ' + esc(t('add')) + '</button>' + (extra || '') + '</div>';
  el.innerHTML = listBlock('agencies', t('agencies'), A.agencies) + listBlock('trades', t('trades'), A.trades) + listBlock('activities', t('activities'), A.activities) + listBlock('idle_reasons', t('idle_reasons'), A.idle_reasons) +
    '<p class="hint">' + esc(t('lists_help')) + '</p>';
  el.addEventListener('click', (e) => {
    const card = e.target.closest('[data-kind]'); if(!card) return; const kind = card.dataset.kind;
    const tr = e.target.closest('tr[data-id]');
    if(e.target.closest('[data-edit]') && tr) listItemForm(kind, (kind === 'agencies' ? A.agencies : A[kind]).find((x) => x.id === tr.dataset.id));
    if(e.target.closest('[data-new]')) listItemForm(kind, null);
  });
}
function listItemForm(kind, item){
  const isAg = kind === 'agencies', isAct = kind === 'activities';
  const lab = (item && item.labels) || {};
  openModal('<div class="mhead"><h2>' + esc(item ? t('edit') : t('add')) + '</h2><button class="close" data-close>×</button></div>' +
    (isAg ? '<label class="f" for="liName">' + esc(t('name')) + '</label><input id="liName" value="' + esc(item ? item.name : '') + '">'
          : LANGS.map(([k, n]) => '<label class="f" for="li_' + k + '" style="margin-top:6px">' + esc(n) + '</label><input id="li_' + k + '" dir="' + (k === 'ur' || k === 'ar' ? 'rtl' : 'ltr') + '" value="' + esc(lab[k] || '') + '">').join('')) +
    (isAct ? '<div class="row" style="margin-top:8px"><div class="grow"><label class="f" for="liUnit">' + esc(t('unit')) + '</label><input id="liUnit" maxlength="12" value="' + esc(item ? item.unit : '') + '" placeholder="m², kg, m³"></div>' +
      '<div class="grow"><label class="f" for="liTrade">' + esc(t('main_trade')) + '</label><select id="liTrade"><option value="">–</option>' + adminData.trades.map((tr) => '<option value="' + esc(tr.key) + '"' + (item && item.main_trade_key === tr.key ? ' selected' : '') + '>' + esc(L(tr.labels, tr.key)) + '</option>').join('') + '</select></div></div>' : '') +
    (item ? '<label class="row" style="align-items:center;gap:8px;margin-top:10px;min-height:44px"><input type="checkbox" id="liActive"' + (item.active !== false ? ' checked' : '') + '> ' + esc(t('active')) + '</label>' : '') +
    (item && item.shared && !state.me.is_main_admin ? '<p class="hint">' + esc(t('shared_main_admin_only')) + '</p>' : '') +
    '<p class="err" id="liErr"></p><button class="btn p block" id="liSave">' + esc(t('save')) + '</button>',
    (box, close) => $('#liSave', box).addEventListener('click', async () => {
      try{
        const act = $('#liActive', box) ? $('#liActive', box).checked : true;
        if(isAg) await rpc('admin_save_agency', { p_site: state.siteId, p: { id: item ? item.id : null, name: $('#liName', box).value, active: act } });
        else{
          const labels = Object.fromEntries(LANGS.map(([k]) => [k, $('#li_' + k, box).value.trim()]).filter(([, v]) => v));
          if(!labels.en) throw new Error('NAME_NEEDED');
          await rpc('admin_save_list_item', { p_site: state.siteId, p_kind: kind, p: { id: item ? item.id : null, labels, active: act,
            unit: isAct ? $('#liUnit', box).value.trim() : null, main_trade_key: isAct ? $('#liTrade', box).value || null : null } });
        }
        close(); toast(t('saved')); reloadAdmin();
      }catch(e){ $('#liErr', box).textContent = errText(e); }
    }));
}
function adminSites(el){
  const C = adminData.company || {};
  let clogo = C.logo || '';
  el.innerHTML = '<div class="card"><h2>' + esc(t('company')) + '</h2><p class="hint" style="margin-top:0">' + esc(t('company_help')) + '</p>' +
    '<div class="logo-preview"><img id="coLogo" alt=""></div><div class="row"><label class="btn s">⬆ ' + esc(t('upload_logo')) + '<input type="file" accept="image/png,image/jpeg,image/webp" id="coLogoIn" hidden></label><button type="button" class="btn s" id="coLogoDel">' + esc(t('standard_logo')) + '</button></div>' +
    '<div class="row" style="margin-top:8px"><div class="grow"><label class="f" for="coName">' + esc(t('company_name')) + '</label><input id="coName" maxlength="80" value="' + esc(C.name || '') + '"></div><button class="btn p" id="coSave">' + esc(t('save')) + '</button></div><p class="err" id="coErr"></p></div>' +
    '<div class="card"><h2>' + esc(t('sites')) + '</h2><table><tbody>' + state.sites.map((s) => '<tr><td><b>' + esc(s.code) + '</b></td><td>' + esc(s.name) + '</td></tr>').join('') + '</tbody></table></div>' +
    '<div class="card"><h2>' + esc(t('add_site')) + '</h2><div class="row"><div style="flex:0 1 120px"><label class="f" for="nsCode">' + esc(t('code')) + '</label><input id="nsCode" maxlength="12" placeholder="WF2"></div>' +
    '<div class="grow"><label class="f" for="nsName">' + esc(t('name')) + '</label><input id="nsName" maxlength="80"></div><button class="btn p" id="nsAdd">' + esc(t('add')) + '</button></div><p class="hint">' + esc(t('add_site_help')) + '</p><p class="err" id="nsErr"></p></div>';
  const showC = () => { $('#coLogo', el).src = clogo || 'logo.png'; $('#coLogoDel', el).hidden = !clogo; };
  showC();
  $('#coLogoIn', el).addEventListener('change', async (e) => { const f = e.target.files[0]; if(!f) return; try{ clogo = await shrinkLogo(f); showC(); }catch(x){ toast(t('e_BAD_LOGO')); } e.target.value = ''; });
  $('#coLogoDel', el).addEventListener('click', () => { clogo = ''; showC(); });
  $('#coSave', el).addEventListener('click', async () => {
    try{ await rpc('admin_save_company', { p: { name: $('#coName', el).value, logo: clogo } }); await refreshBranding(); adminData.company = { name: $('#coName', el).value, logo: clogo }; toast(t('saved')); }
    catch(e){ $('#coErr', el).textContent = errText(e); }
  });
  $('#nsAdd', el).addEventListener('click', async () => {
    try{ const id = await rpc('admin_create_site', { p_code: $('#nsCode', el).value, p_name: $('#nsName', el).value });
      const boot = await rpc('app_bootstrap'); state.sites = boot.sites; state.siteId = id; store.set('wf-site', id); adminTab = 'locations'; await reloadAdmin(); toast(t('saved')); }
    catch(e){ $('#nsErr', el).textContent = errText(e); }
  });
}

/* ================================================================= start */
if('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
(async () => {
  applyLang();
  const { data } = await sb.auth.getSession();
  if(data && data.session) await start(false); else showAuth();
  sb.auth.onAuthStateChange((ev) => { if(ev === 'SIGNED_OUT' && state.me){ state.me = null; showAuth(); } });
})();
