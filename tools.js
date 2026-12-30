/* AHCD Productivity Tracker, build 3: small tools the report and dashboard use.
   Pictograms, the quantity calculator, "?" help tips and the weather. Loaded before app.js;
   it uses t(), esc(), openModal() and store from app.js only when something is tapped. */
'use strict';

// On a *.netlify.app address Netlify can show its own badge at the bottom of the screen:
// leave a gap under the bottom menu and the send bar so the badge never covers a button.
if(/\.netlify\.app$/i.test(location.hostname)) document.documentElement.classList.add('lift');

/* ---------------------------------------------------------------- pictograms
   One picture per trade, activity, idle cause and machine (by its key in Admin > Lists).
   A new item with no picture here gets the default of its kind. */
const PICTO = {
  trade: { carpenter: '🪚', steel_fixer: '🔩', mason: '🧱', helper: '👷', plasterer: '🪣', tiler: '🔲', painter: '🖌️', electrician: '⚡',
    plumber: '🚰', duct_hvac: '🌀', scaffolder: '🪜', operator: '🏗️', _: '👷' },
  activity: { shuttering: '🪵', rebar: '🔩', concrete: '🚛', easy_panel: '🧩', blockwork: '🧱', plastering: '🪣', screed: '📏', tiling: '🔲',
    painting: '🖌️', waterproof: '💧', conduit: '⚡', pipe: '🚰', duct: '🌀', _: '🛠️' },
  idle: { material: '📦', drawings: '📐', equipment: '🏗️', access: '🚧', weather: '🌡️', rework: '🔁', previous: '⏳', other: '✏️', _: '⏸️' },
  equipment: { tower_crane: '🏗️', mobile_crane: '🚚', concrete_pump: '🚛', hoist: '🛗', telehandler: '🚜', manlift: '🪜', excavator: '🚜',
    generator: '🔌', _: '⚙️' }
};
const pic = (kind, key) => (PICTO[kind] && (PICTO[kind][key] || PICTO[kind]._)) || '';
const picSpan = (kind, key) => '<span class="pic" aria-hidden="true">' + pic(kind, key) + '</span>';

/* ------------------------------------------------------------- calculator
   Every box takes a number or a sum such as 12*3.5+8 (x and × also mean times).
   To add a calculation, add one entry to CALCS: its boxes and the sum they make. */
function evalSum(src){
  const s = String(src ?? '').replace(/[x×X]/g, '*').replace(/÷/g, '/').replace(/,/g, '.').replace(/\s+/g, '');
  if(!s) return NaN;
  let i = 0;
  const peek = () => s[i];
  function number(){
    const m = /^\d*\.?\d+(?:e[+-]?\d+)?/i.exec(s.slice(i)) || /^\d+\.?/.exec(s.slice(i));
    if(!m) throw 0; i += m[0].length; return parseFloat(m[0]);
  }
  function factor(){
    if(peek() === '-'){ i++; return -factor(); }
    if(peek() === '+'){ i++; return factor(); }
    if(peek() === '('){ i++; const v = expr(); if(peek() !== ')') throw 0; i++; return v; }
    return number();
  }
  function term(){ let v = factor(); while(peek() === '*' || peek() === '/'){ const o = s[i++]; const r = factor(); v = o === '*' ? v * r : v / r; } return v; }
  function expr(){ let v = term(); while(peek() === '+' || peek() === '-'){ const o = s[i++]; const r = term(); v = o === '+' ? v + r : v - r; } return v; }
  try{ const v = expr(); return i === s.length && isFinite(v) ? v : NaN; }catch(e){ return NaN; }
}
const CALCS = [
  { key: 'sum', icon: '🧮', unit: '', fields: [{ k: 'expr', label: 'calc_expr', ph: '12*3.5+8', help: 'calc_help_sum' }],
    calc: (v) => v.expr, show: (v, raw) => raw.expr },
  { key: 'area', icon: '📐', unit: 'm²', fields: [{ k: 'l', label: 'calc_length', u: 'm', help: 'calc_h_len' }, { k: 'h', label: 'calc_height_w', u: 'm', help: 'calc_h_height' },
      { k: 'n', label: 'calc_times_area', def: '1', help: 'calc_h_times_area' }, { k: 'o', label: 'calc_openings', u: 'm²', def: '0', help: 'calc_h_open' }],
    calc: (v) => v.l * v.h * v.n - v.o, show: (v) => v.l + ' × ' + v.h + (v.n !== 1 ? ' × ' + v.n : '') + (v.o ? ' − ' + v.o : '') },
  { key: 'volume', icon: '🧊', unit: 'm³', fields: [{ k: 'l', label: 'calc_length', u: 'm', help: 'calc_h_len' }, { k: 'w', label: 'calc_width', u: 'm', help: 'calc_h_width' },
      { k: 'd', label: 'calc_depth', u: 'm', help: 'calc_h_depth' }, { k: 'n', label: 'calc_times_vol', def: '1', help: 'calc_h_times_vol' }],
    calc: (v) => v.l * v.w * v.d * v.n, show: (v) => v.l + ' × ' + v.w + ' × ' + v.d + (v.n !== 1 ? ' × ' + v.n : '') },
  { key: 'rebar', icon: '🔩', unit: 'kg', fields: [{ k: 'dia', label: 'calc_dia', u: 'mm', options: [8, 10, 12, 16, 20, 25, 32], def: '12', help: 'calc_h_dia' },
      { k: 'len', label: 'calc_bar_len', u: 'm', help: 'calc_h_barlen' }, { k: 'n', label: 'calc_bars', def: '1', help: 'calc_h_bars' }],
    // steel weight per metre = diameter² / 162 (kg/m, diameter in mm)
    calc: (v) => v.dia * v.dia / 162 * v.len * v.n, show: (v) => v.dia + '² ÷ 162 × ' + v.len + ' × ' + v.n }
];
function calcForUnit(unit){ return ({ 'm²': 'area', 'm2': 'area', 'm³': 'volume', 'm3': 'volume', 'kg': 'rebar' })[String(unit || '').trim()] || 'sum'; }
function openCalc(unit, current, use){
  let kind = calcForUnit(unit); const raw = {};
  const draw = (box) => {
    const c = CALCS.find((x) => x.key === kind);
    $('#cTabs', box).innerHTML = CALCS.map((x) => '<button type="button" data-k="' + x.key + '" aria-pressed="' + (x.key === kind) + '">' + x.icon + ' ' + esc(t('calc_' + x.key)) + '</button>').join('');
    $('#cBody', box).innerHTML = c.fields.map((f) => '<div class="grow"><label class="f" for="cf_' + f.k + '">' + esc(t(f.label)) + (f.u ? ' (' + esc(f.u) + ')' : '') + (f.help ? helpBtn(f.help) : '') + '</label>' +
      (f.options ? '<select id="cf_' + f.k + '" data-k="' + f.k + '">' + f.options.map((o) => '<option' + (String(raw[f.k] ?? f.def) === String(o) ? ' selected' : '') + '>' + o + '</option>').join('') + '</select>'
                 : '<input id="cf_' + f.k + '" data-k="' + f.k + '" inputmode="text" autocomplete="off" placeholder="' + esc(f.ph || f.def || '') + '" value="' + esc(raw[f.k] ?? (kind === 'sum' && current ? current : f.def ?? '')) + '">') + '</div>').join('') +
      '<p class="hint" style="flex-basis:100%">' + esc(t('calc_help_' + kind)) + '</p>';
    result(box);
  };
  const result = (box) => {
    const c = CALCS.find((x) => x.key === kind), v = {};
    let ok = true;
    c.fields.forEach((f) => { const el = $('#cf_' + f.k, box); raw[f.k] = el ? el.value : ''; const n = evalSum(raw[f.k] === '' ? (f.def ?? '') : raw[f.k]); if(isNaN(n)) ok = false; v[f.k] = n; });
    const ans = ok ? Math.round(c.calc(v) * 100) / 100 : NaN;
    $('#cOut', box).innerHTML = ok && isFinite(ans) && ans > 0
      ? '<span class="mute">' + esc(c.show(v, raw)) + ' =</span> <b class="num">' + num(ans, 2) + '</b> ' + esc(c.unit || unit || '')
      : '<span class="mute">' + esc(t('calc_fill')) + '</span>';
    $('#cUse', box).disabled = !(ok && ans > 0);
    $('#cUse', box).dataset.v = ans;
  };
  openModal('<div class="mhead"><h2>🧮 ' + esc(t('calculator')) + '</h2><button class="close" data-close aria-label="' + esc(t('close')) + '">×</button></div>' +
    '<div class="seg calc-tabs" id="cTabs" role="group" aria-label="' + esc(t('calculator')) + '"></div><div class="row" id="cBody" style="margin:10px 0"></div>' +
    '<div class="calc-out" id="cOut" aria-live="polite"></div><button class="btn p block" id="cUse" disabled>' + esc(t('calc_use')) + '</button>',
    (box, close) => {
      draw(box);
      $('#cTabs', box).addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if(!b) return; kind = b.dataset.k; Object.keys(raw).forEach((k) => delete raw[k]); draw(box); });
      $('#cBody', box).addEventListener('input', () => result(box));
      $('#cBody', box).addEventListener('change', () => result(box));
      $('#cUse', box).addEventListener('click', () => { use(+$('#cUse', box).dataset.v); close(); });
      const first = $('#cBody input, #cBody select', box); if(first) first.focus();
    });
}

/* -------------------------------------------------------------- "?" help tips */
const helpBtn = (key) => ' <button type="button" class="help" data-help="' + key + '" aria-label="' + esc(t('help')) + '" aria-expanded="false">?</button>';
// build 5.5: one "?" may hold two texts ("a b"), so a page needs no long line under its title
const helpText = (keys) => keys.split(' ').map((k) => t(k)).join(' ');
// build 4.5: a "?" in a table header or on a number card opens a small floating tip (it would squash the column otherwise).
let floatTip = null;
function closeFloatTip(){ if(!floatTip) return; floatTip.btn.setAttribute('aria-expanded', 'false'); floatTip.el.remove(); floatTip = null; }
function openFloatTip(b, key){
  const el = document.createElement('div'); el.className = 'tip ftip'; el.setAttribute('role', 'note');
  el.innerHTML = '<span aria-hidden="true">💡</span><span>' + esc(helpText(key)) + '</span>';
  document.body.appendChild(el);
  const r = b.getBoundingClientRect(), w = Math.min(320, innerWidth - 16);
  el.style.width = w + 'px';
  el.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  let top = r.bottom + 6; if(top + el.offsetHeight > innerHeight - 8) top = Math.max(8, r.top - el.offsetHeight - 6);
  el.style.top = top + 'px';
  floatTip = { el, btn: b }; b.setAttribute('aria-expanded', 'true');
}
addEventListener('scroll', closeFloatTip, true);
addEventListener('resize', closeFloatTip);
document.addEventListener('keydown', (e) => { if(e.key === 'Escape') closeFloatTip(); });
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-help]');
  if(!b){ if(floatTip && !e.target.closest('.ftip')) closeFloatTip(); return; }
  e.preventDefault(); e.stopPropagation();
  if(b.closest('th,.kpi,td,.bar')){ const same = floatTip && floatTip.btn === b; closeFloatTip(); if(!same) openFloatTip(b, b.dataset.help); return; }
  closeFloatTip();
  const key = b.dataset.help, host = b.closest('h1,h2,h3,label,.lhead') || b;
  const next = host.nextElementSibling;
  if(next && next.classList.contains('tip') && next.dataset.for === key){ next.remove(); b.setAttribute('aria-expanded', 'false'); return; }
  const tip = document.createElement('div'); tip.className = 'tip'; tip.dataset.for = key; tip.setAttribute('role', 'note');
  tip.innerHTML = '<span aria-hidden="true">💡</span><span>' + esc(helpText(key)) + '</span>';
  host.after(tip); b.setAttribute('aria-expanded', 'true');
}, true);

/* build 4.5: a tappable "?" on every number. Each number card and table column whose title is one of these
   gets a tip that says what the number is and how it is worked out. Runs after every screen change. */
const NUM_TIPS = {
  k_eff: 'h_n_eff', eff_short: 'h_n_eff', workers: 'h_n_workers', k_labour: 'h_n_workers', k_labour_days: 'h_n_worker_days', worker_days: 'h_n_worker_days',
  k_manhours: 'h_n_manhours', reports: 'h_n_reports', k_reports: 'h_n_reports_in', places_reported: 'h_n_reports_in',
  k_lost: 'h_n_lost', lost_mh_short: 'h_n_lost', k_idle: 'h_n_idle', actual: 'h_n_actual', work_done_short: 'h_n_actual',
  target: 'h_n_expected', target_set: 'h_n_target', target_qty: 'h_n_target', planned_qty: 'h_n_planned', hours: 'h_n_hours',
  k_machine: 'h_n_machine', hours_working: 'h_n_machine', hours_standing: 'h_n_standing', use_pct: 'h_n_use',
  labour_cost: 'h_n_cost', cost_aed: 'h_n_cost', cost_per_unit: 'h_n_cost_unit', cost_per_mh: 'h_n_cost_mh',
  unacc_col: 'h_n_unacc', unacc_booked: 'h_n_booked', unacc_idle: 'h_n_idle', normal_mh: 'h_n_normal', ot_mh: 'h_n_ot',
  plant_cost: 'h_n_plant_cost', plant_idle_loss: 'h_n_plant_idle', site_total: 'h_n_site_total', work_lost: 'h_n_work_lost'
};
function ownText(el){ return [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').replace(/[^\p{L}\p{N}()%.\- ]/gu, '').trim().toLowerCase(); }
function addNumberTips(root){
  const map = new Map();
  Object.entries(NUM_TIPS).forEach(([k, h]) => { const x = String(t(k)).replace(/[^\p{L}\p{N}()%.\- ]/gu, '').trim().toLowerCase(); if(x && !map.has(x)) map.set(x, h); });
  root.querySelectorAll('.kpi > span:first-child, th').forEach((el) => {
    if(el.querySelector('.help') || el.closest('.no-tips')) return;
    const h = map.get(ownText(el)); if(!h) return;
    el.insertAdjacentHTML('beforeend', helpBtn(h).replace('class="help"', 'class="help sm"'));
  });
}
let tipsQueued = false;
new MutationObserver(() => {
  if(tipsQueued) return; tipsQueued = true;
  requestAnimationFrame(() => { tipsQueued = false; try{ addNumberTips(document.body); }catch(e){} });
}).observe(document.documentElement, { childList: true, subtree: true });

/* ----------------------------------------------------------------- weather
   From the free Open-Meteo service (no key), using the site's position from Admin > Settings.
   Kept for 30 minutes on the phone. The report saves what it showed. */
async function fetchWeather(st){
  if(!st || st.latitude == null || st.longitude == null || !navigator.onLine) return null;
  const key = 'wf-weather:' + st.latitude + ',' + st.longitude, hit = store.get(key);
  if(hit && Date.now() - hit.t < 30 * 60e3) return hit.w;
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 6000);
  try{
    const u = 'https://api.open-meteo.com/v1/forecast?latitude=' + encodeURIComponent(st.latitude) + '&longitude=' + encodeURIComponent(st.longitude) +
      '&current=temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,weather_code,precipitation&daily=temperature_2m_max&timezone=Asia%2FDubai&forecast_days=1';
    const j = await (await fetch(u, { signal: ctl.signal })).json();
    const c = j.current || {};
    const w = { temp: c.temperature_2m, feels: c.apparent_temperature, humidity: c.relative_humidity_2m, wind: c.wind_speed_10m,
      code: c.weather_code, rain: c.precipitation, temp_max: j.daily && j.daily.temperature_2m_max ? j.daily.temperature_2m_max[0] : null, at: c.time };
    if(w.temp == null) return null;
    store.set(key, { t: Date.now(), w }); return w;
  }catch(e){ return null; }finally{ clearTimeout(tm); }
}
function wxIcon(code){ code = +code;
  return code === 0 ? '☀️' : code <= 3 ? '⛅' : code <= 48 ? '🌫️' : code <= 67 ? '🌧️' : code <= 77 ? '🌨️' : code <= 82 ? '🌦️' : code >= 95 ? '⛈️' : '🌤️'; }
// Heat stress from the "feels like" temperature.
function heatLevel(w){
  const f = w ? (w.feels ?? w.temp_max ?? w.temp) : null;
  if(f == null) return null;
  return f >= 50 ? 'extreme' : f >= 41 ? 'high' : f >= 32 ? 'caution' : 'ok';
}
const HEAT_CLASS = { ok: 'b-good', caution: 'b-warn', high: 'b-bad', extreme: 'b-bad' };
function wxHtml(w, small){
  if(!w) return '';
  const lv = heatLevel(w);
  return '<div class="wx' + (small ? ' s' : '') + '"><span class="wx-i" aria-hidden="true">' + wxIcon(w.code) + '</span>' +
    (w.temp != null ? '<b class="num">' + Math.round(w.temp) + '°C</b>' : '') +
    (w.temp_max != null ? '<span>' + esc(t('wx_max')) + ' <b class="num">' + Math.round(w.temp_max) + '°</b></span>' : '') +
    (w.feels != null ? '<span>' + esc(t('wx_feels')) + ' <b class="num">' + Math.round(w.feels) + '°</b></span>' : '') +
    (w.humidity != null ? '<span>💧 <b class="num">' + Math.round(w.humidity) + '%</b></span>' : '') +
    (w.wind != null ? '<span>💨 <b class="num">' + Math.round(w.wind) + '</b> km/h</span>' : '') +
    (lv ? '<span class="badge ' + HEAT_CLASS[lv] + '">' + esc(t('heat_' + lv)) + '</span>' : '') + '</div>';
}
// UAE summer midday break: 15 June to 15 September, 12:30 to 15:00, no work in the open sun.
function middayBreakOn(dateStr, st){
  if(st && st.midday_break === false) return false;
  const md = String(dateStr || '').slice(5, 10);
  return md >= '06-15' && md <= '09-15';
}

/* ------------------------------------------------ voice to text (build 3)
   Uses the phone browser's own speech input where it has one (Chrome on Android,
   Safari on iPhone in most cases). Where it has none, the button is not shown and the
   microphone key on the phone keyboard does the same job. */
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
const VOICE_LANGS = [['en', 'EN', 'en-US'], ['hi', 'हि', 'hi-IN'], ['ur', 'اردو', 'ur-PK'], ['ar', 'ع', 'ar-AE']];
function micHtml(target){
  if(!SpeechRec) return '';
  const vl = store.get('wf-voice-lang', null) || lang;
  return '<div class="mic-row"><button type="button" class="btn s mic" data-mic="' + esc(target) + '" aria-label="' + esc(t('speak')) + '">🎤 ' + esc(t('speak')) + '</button>' +
    '<select class="mic-lang" data-mic-lang aria-label="' + esc(t('speak_lang')) + '">' + VOICE_LANGS.map(([k, n]) => '<option value="' + k + '"' + (k === vl ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></div>';
}
let micNow = null;
document.addEventListener('change', (e) => { if(e.target.matches && e.target.matches('[data-mic-lang]')) store.set('wf-voice-lang', e.target.value); });
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-mic]'); if(!b) return;
  if(micNow){ micNow.stop(); return; }
  const ta = document.getElementById(b.dataset.mic); if(!ta) return;
  const sel = b.parentNode.querySelector('[data-mic-lang]');
  const code = (VOICE_LANGS.find((v) => v[0] === (sel ? sel.value : lang)) || VOICE_LANGS[0])[2];
  const r = new SpeechRec(); r.lang = code; r.interimResults = false; r.continuous = false; r.maxAlternatives = 1;
  const label = b.innerHTML;
  r.onresult = (ev) => {
    const said = Array.from(ev.results).map((x) => x[0].transcript).join(' ').trim(); if(!said) return;
    const room = (+ta.getAttribute('maxlength') || 1000) - ta.value.length;
    ta.value = (ta.value ? ta.value.replace(/\s*$/, ' ') : '') + said.slice(0, Math.max(0, room - 1));
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  };
  r.onerror = (ev) => { toast(ev.error === 'not-allowed' || ev.error === 'service-not-allowed' ? t('mic_blocked') : t('mic_failed')); };
  r.onend = () => { micNow = null; b.classList.remove('on'); b.innerHTML = label; };
  try{ r.start(); micNow = r; b.classList.add('on'); b.innerHTML = '⏺ ' + esc(t('listening')); }catch(err){ micNow = null; toast(t('mic_failed')); }
});

/* ---------------------------------------------- my daily reminder (build 3)
   Three layers, so it works on every phone:
   1. the bell in the app shows "send your report" after the chosen time;
   2. while the app is open (or in the background on a computer or Android) a phone notification;
   3. a repeating alarm in the phone's own calendar, which works even with the app closed. */
const DAY_KEYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];   // 1 = Monday .. 7 = Sunday
function dayName(d){   // d: 1..7
  const base = new Date(Date.UTC(2024, 0, 1 + (d - 1)));   // 1 Jan 2024 was a Monday
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-AE' : lang === 'hi' ? 'hi-IN' : lang === 'ur' ? 'ur-PK' : 'en-GB', { weekday: 'short', timeZone: 'UTC' }).format(base);
}
// UAE time has no summer time: always UTC+4.
function reminderUtc(hhmm, days){
  const [h, m] = hhmm.split(':').map(Number);
  let uh = h - 4, shift = 0; if(uh < 0){ uh += 24; shift = -1; }
  const ud = days.map((d) => ((d - 1 + shift + 7) % 7) + 1);
  return { h: uh, m, days: ud };
}
function reminderStart(hhmm, days){
  const u = reminderUtc(hhmm, days), now = new Date();
  for(let i = 0; i < 8; i++){
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + i, u.h, u.m));
    const iso = ((d.getUTCDay() + 6) % 7) + 1;
    if(d > now && u.days.includes(iso)) return { d, u };
  }
  return { d: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, u.h, u.m)), u };
}
const icsStamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
function reminderIcs(hhmm, days, appUrl){
  const { d, u } = reminderStart(hhmm, days), end = new Date(d.getTime() + 15 * 60000);
  const text = t('remind_title'), desc = t('remind_body') + ' ' + appUrl;
  const fold = (s) => s.replace(/[\;,]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//AHCD//Productivity Tracker//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    'UID:ahcd-daily-report-' + (state.me ? state.me.id : 'me') + '@ahcd-productivity', 'DTSTAMP:' + icsStamp(new Date()),
    'DTSTART:' + icsStamp(d), 'DTEND:' + icsStamp(end), 'RRULE:FREQ=WEEKLY;BYDAY=' + u.days.map((x) => DAY_KEYS[x - 1]).join(','),
    'SUMMARY:' + fold(text), 'DESCRIPTION:' + fold(desc), 'URL:' + appUrl,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + fold(text), 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}
function reminderGoogleUrl(hhmm, days, appUrl){
  const { d, u } = reminderStart(hhmm, days), end = new Date(d.getTime() + 15 * 60000);
  return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(t('remind_title')) +
    '&dates=' + icsStamp(d) + '/' + icsStamp(end) + '&details=' + encodeURIComponent(t('remind_body') + ' ' + appUrl) +
    '&recur=' + encodeURIComponent('RRULE:FREQ=WEEKLY;BYDAY=' + u.days.map((x) => DAY_KEYS[x - 1]).join(','));
}
function downloadText(name, text, type){
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
// A phone notification (only once a day), through the service worker so it also shows when the app is in the background.
async function showReminderNote(){
  const key = 'wf-reminded:' + todayStr();
  if(store.get(key)) return; store.set(key, true);
  const title = t('remind_title'), body = t('remind_body');
  if('Notification' in window && Notification.permission === 'granted'){
    try{ const reg = await navigator.serviceWorker.ready; await reg.showNotification(title, { body, icon: 'icon-192.png', badge: 'icon-192.png', tag: 'ahcd-daily', data: { url: location.pathname } }); return; }
    catch(e){ try{ new Notification(title, { body, icon: 'icon-192.png' }); return; }catch(e2){} }
  }
  toast('⏰ ' + title, 6000);
}
function reminderDue(){
  const me = state.me; if(!me || !me.remind_at) return false;
  const now = new Date(Date.now() + 4 * 3600000);   // UAE time
  const iso = ((now.getUTCDay() + 6) % 7) + 1, hm = String(now.getUTCHours()).padStart(2, '0') + ':' + String(now.getUTCMinutes()).padStart(2, '0');
  return (me.remind_days || []).includes(iso) && hm >= me.remind_at && !store.get('wf-reminded:' + todayStr());
}
