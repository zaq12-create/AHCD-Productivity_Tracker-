// Browser checks: the real app in Chromium (phone size) against a real Postgres with the
// real database functions and rules. Run: bash tests/run_ui_tests.sh
const path = require('path'), fs = require('fs'), { execSync } = require('child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { makeBridge } = require('./bridge');
const ROOT = path.join(__dirname, '..'), DB = process.env.TEST_DB || 'wf_ui';
const shots = process.env.SHOTS || '';
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if(cond){ pass++; console.log('ok   ' + name); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } };

const psql = (args) => execSync('psql -X -q -v ON_ERROR_STOP=1 ' + args, { env: Object.assign({}, process.env, { PGHOST: '127.0.0.1', PGUSER: 'tester', PGPASSWORD: 'tester' }), stdio: ['ignore', 'pipe', 'pipe'] }).toString();
psql('-d postgres -c "drop database if exists ' + DB + '" -c "create database ' + DB + '"');
psql('-d ' + DB + ' -f ' + path.join(__dirname, 'supabase_shim.sql'));
psql('-d ' + DB + ' -f ' + path.join(ROOT, 'sql/001_setup.sql'));

const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json', '.png': 'image/png', '.css': 'text/css' };
(async () => {
  const bridge = makeBridge(DB);
  const A = bridge.asAdmin;
  const user = async (email, name, role, pw = 'password1') => (await A("insert into auth.users (email, encrypted_password) values ($1, extensions.crypt($2, extensions.gen_salt('bf'))) returning id", [email, pw]))[0].id;
  await user('abdul@example.com', 'Abdul', 'executive');
  await A("select public.setup_main_admin('abdul@example.com', 'Abdul Razak', 'manager')");
  const site = (await A("select id from public.sites where code = 'WF'"))[0].id;
  const loc = Object.fromEntries((await A('select code, id from public.locations where site_id = $1', [site])).map((r) => [r.code, r.id]));
  const add = async (login, name, role, locs) => {
    const id = await user(login.includes('@') ? login : login + '@wf.local', name, role);
    await A('insert into public.profiles (id, full_name, login_id, role) values ($1, $2, $3, $4)', [id, name, login, role]);
    await A('insert into public.site_members (site_id, user_id) values ($1, $2)', [site, id]);
    for(const l of locs) await A('insert into public.user_locations values ($1, $2)', [id, loc[l]]);
    return id;
  };
  await add('e200', 'Eng Ali', 'engineer', ['TA', 'TB']);
  await add('m300', 'Mgr Sara', 'manager', ['TA', 'TB', 'TC', 'TD', 'TE', 'POD']);
  await add('x400', 'Exec Omar', 'executive', []);
  await add('f500', 'Foreman Tower B', 'super_foreman', ['TB']);
  await add('q600', 'QS Huda', 'quantity_surveyor', []);
  await add('p900', 'PM Faisal', 'project_manager', []);
  const k700 = await add('k700', 'Plant Mgr Karim', 'plant_manager', []);
  const s800 = await add('s800', 'Plant Sup Sami', 'plant_supervisor', []);
  await A('update public.site_members set reports_to = $1 where user_id = $2', [k700, s800]);

  const browser = await chromium.launch();
  const errors = [];
  const state_is_reg = (v) => v === 'reg';
async function newPage(keepFolds){
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, baseURL: 'http://app.test/' });
    await ctx.route('**/*', async (route) => {
      const u = new URL(route.request().url());
      if(u.hostname === 'api.open-meteo.com') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ current: { temperature_2m: 41, relative_humidity_2m: 45, apparent_temperature: 46, wind_speed_10m: 12, weather_code: 0, precipitation: 0, time: '2026-07-01T13:00' }, daily: { temperature_2m_max: [44] } }) });
      if(u.hostname !== 'app.test') return route.abort();
      if(u.pathname === '/__db') return route.fulfill({ contentType: 'application/json', body: JSON.stringify(await bridge.handle(JSON.parse(route.request().postData()))) });
      let p = u.pathname === '/' ? '/index.html' : u.pathname;
      if(p === '/supabase.js') return route.fulfill({ contentType: MIME['.js'], body: fs.readFileSync(path.join(__dirname, 'fake_supabase.js')) });
      const f = path.join(ROOT, p);
      if(!f.startsWith(ROOT) || !fs.existsSync(f)) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) });
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if(m.type() === 'error') errors.push(m.text()); });
    // build 5.5: parts start folded. The other checks look inside them, so they are opened here; the folding has its own checks.
    if(!keepFolds) await page.addInitScript(() => setInterval(() => document.querySelectorAll('[data-fold].shut').forEach((c) => foldSet(c, true)), 30));
    page.on('dialog', (d) => d.accept());
    await page.goto('/');
    return { page, ctx };
  }
  const shot = async (page, name) => { if(shots) await page.screenshot({ path: path.join(shots, name + '.png'), fullPage: true }); };
  async function signIn(page, login, pw = 'password1'){
    await page.waitForSelector('#authLogin');
    await page.fill('#authLogin', login); await page.fill('#authPw', pw); await page.click('#authBtn');
    await page.waitForSelector('#app:not([hidden])', { timeout: 8000 });
  }
  async function signOutUI(page){ await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(80); await page.click('nav:visible [data-v=more]'); await page.click('#mOut'); await page.waitForSelector('#authLogin'); }
  async function sign(page, sel = '#sPad'){
    const pad = await page.$(sel); if(!pad) return;   // build 3.3: verify and return need no signature
    await pad.scrollIntoViewIfNeeded(); const b = await pad.boundingBox();
    const my = b.y + b.height / 2, amp = Math.min(30, b.height / 3);
    await page.mouse.move(b.x + 20, my); await page.mouse.down();
    for(let i = 1; i <= 12; i++) await page.mouse.move(b.x + 20 + i * 18, my + (i % 2 ? -amp : amp));
    await page.mouse.up();
  }
  const text = (page, sel) => page.$eval(sel, (e) => e.textContent);

  // Every screen must fit a small phone: nothing wider than the screen, so no text is cut off.
  const fits = async (page, name) => {
    const r = await page.evaluate(() => {
      const W = document.documentElement.clientWidth, bad = [];
      document.querySelectorAll('#view *, header.top *, nav.tabs-phone *, .modal .box *').forEach((el) => {
        if(el.closest('.scroll,.sheet:not(.cards),.tabs,.chips,.seg,.calc-tabs,svg,.qr')) return;
        const b = el.getBoundingClientRect();
        if(b.width && (b.right > W + 1 || b.left < -1) && getComputedStyle(el).visibility !== 'hidden') bad.push((el.id || el.className || el.tagName) + ':' + Math.round(b.right));
      });
      return { page: document.documentElement.scrollWidth <= W + 1, bad: bad.slice(0, 4) };
    });
    ok('fits a 360 px phone: ' + name, r.page && !r.bad.length, JSON.stringify(r.bad));
  };
  // Send the report form, answering the "man-hours not on anything" and "already reported" questions.
  async function submitEntry(page, expectRegister = true){
    await sign(page, '#ePad');   // build 3.3: the sender signs every report
    await page.click('#eSubmit');
    for(let i = 0; i < 3; i++){
      const hit = await Promise.race([page.waitForSelector('#cOk', { timeout: 2500 }).then(() => 'ok').catch(() => null),
        expectRegister ? page.waitForSelector('#rBody', { timeout: 2500 }).then(() => 'reg').catch(() => null) : new Promise((r) => setTimeout(() => r(null), 2500))]);
      if(hit === 'ok'){ await page.click('#cOk'); await page.waitForTimeout(250); continue; }
      break;
    }
  }
  // build 3.6: the report lists only the trades picked with "+ Add trade"; this shows the n-th trade and returns its stepper
  async function trade(page, n){
    const id = await page.evaluate((i) => state.data.trades[i].id, n);
    if(!(await page.$('#eTrades [data-trade="' + id + '"]'))) await page.selectOption('#eAddTrade', id);
    return page.$('#eTrades [data-trade="' + id + '"]');
  }
  const closeModal = async (page) => { await page.click('.modal:last-child .mhead [data-close]'); await page.waitForFunction(() => !document.querySelector('#modals .modal')); };
  const id = async (sql, args) => (await A(sql, args))[0].id;

  try{
    // ---------------------------------------------------------------- admin
    let { page, ctx } = await newPage();
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, 'abdul@example.com');
    await page.waitForSelector('.home-hello');
    ok('4.6: a manager opens on Home without a New report button (crew reports come from foremen and engineers)', !(await page.isVisible('#hNew')));
    ok('5.5: with no uploaded logo the top bar shows the company name, never a drawn logo', !(await page.isVisible('header .brand b')) && !(await page.isVisible('#hLogo')) && (await text(page, '#hLogo + .logo-t')).includes('Al Hamra'));
    const navLabels = await page.$$eval('nav:visible button > span.lbl', (els) => els.map((e) => e.textContent));
    ok('4.6: manager nav: Home first, Reports, Dashboard and More, no New report', navLabels[0] === 'Home' && !navLabels.includes('New report') && ['Reports', 'Dashboard', 'More'].every((x) => navLabels.includes(x)), navLabels.join('|'));
    await page.waitForSelector('#hTiles .htile');
    await shot(page, '01-home-admin'); await fits(page, 'home');
    await page.click('nav:visible [data-v=more]'); await page.click('[data-go=admin]');
    await page.waitForSelector('#ssSave');
    await page.fill('#ssProj', 'Al Hamra Waterfront Towers'); await page.fill('#ssCode', '18039'); await page.fill('#ssClient', 'Al Hamra Real Estate');
    await page.click('#ssSave');
    await page.waitForFunction(() => document.querySelector('#toast').textContent === 'Saved');
    ok('site settings are saved', (await A("select project_code from public.sites where code = 'WF'"))[0].project_code === '18039');
    await page.waitForSelector('#ssDaysOff [data-off="5"]', { state: 'attached' });
    ok('days off default to Friday', await page.$eval('#ssDaysOff [data-off="5"]', (b) => b.getAttribute('aria-pressed') === 'true'));
    const sx = (await A("select days_off, ot_factor from public.sites where code = 'WF'"))[0];
    ok('saving keeps Friday off and overtime at 1.25', JSON.stringify(sx.days_off) === '[5]' && +sx.ot_factor === 1.25, JSON.stringify(sx));
    // build 3.5: stopped days
    await page.click('nav:visible [data-v=more]'); await page.click('[data-go=stops]'); await page.waitForSelector('#spAdd');
    await page.click('#spAdd'); await page.waitForSelector('#spLocs');
    await page.click('#spOk');
    ok('a stop needs a place', (await text(page, '#spErr')).length > 0);
    await page.click('#spLocs [data-loc]'); await page.click('[data-why=weather]'); await page.fill('#spNote', 'Heavy rain');
    await page.click('#spOk'); await page.waitForSelector('#spBody .stopcard');
    ok('the stop is listed with its reason and note', /Weather/.test(await text(page, '#spBody')) && /Heavy rain/.test(await text(page, '#spBody')));
    ok('the stop is saved for one tower today', (await A("select count(*)::int n from public.site_stops where location_ids is not null and from_date = (now() at time zone 'Asia/Dubai')::date"))[0].n === 1);
    await shot(page, '02b-stopped-days'); await fits(page, 'stopped days');
    await page.click('#brandHome'); await page.waitForSelector('#hStops .stopban');
    ok('Home tells everyone the tower is stopped today', /stopped today/.test(await text(page, '#hStops')));
    await page.click('nav:visible [data-v=more]'); await page.click('[data-go=stops]'); await page.waitForSelector('[data-del]');
    await page.click('[data-del]'); await page.click('#cOk');
    await page.waitForFunction(() => !document.querySelector('[data-del]'));
    ok('the stop can be removed', (await A("select count(*)::int n from public.site_stops"))[0].n === 0);
    await page.waitForFunction(() => document.querySelector('#siteBtn').textContent.trim() === '18039');
    ok('only the project code shows under the app name', true);
    await page.click('#brandHome'); await page.waitForSelector('.home-hello');
    ok('tapping the logo goes Home', true);
    await page.click('#bellBtn'); await page.waitForSelector('.modal.pop .box');
    const pop = await page.evaluate(() => { const b = document.querySelector('#bellBtn').getBoundingClientRect(), x = document.querySelector('.modal.pop .box').getBoundingClientRect(); return { below: x.top >= b.bottom && x.top - b.bottom < 20, near: Math.abs(x.right - b.right) < 30 || x.right >= document.documentElement.clientWidth - 10 }; });
    ok('the bell opens just under its icon', pop.below && pop.near, JSON.stringify(pop));
    await closeModal(page);
    await page.click('#langBtn'); await page.waitForSelector('.modal.pop [data-l]');
    ok('the language list opens just under its icon', await page.evaluate(() => document.querySelector('.modal.pop .box').getBoundingClientRect().top >= document.querySelector('#langBtn').getBoundingClientRect().bottom));
    await closeModal(page);
    // an announcement with a photo
    await page.waitForSelector('#annAdd'); await page.click('#annAdd'); await page.waitForSelector('#anTitle');
    await page.selectOption('#anKind', 'milestone'); await page.fill('#anTitle', 'Tower A slab L20 poured'); await page.fill('#anBody', 'Well done to the Tower A team.');
    await page.setInputFiles('#anPhIn', { name: 'slab.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(ROOT, 'icon-192.png')) });
    await page.waitForSelector('#anPh img'); await page.click('#anPin'); await page.click('#anSave');
    await page.waitForSelector('#hAnn .ann'); await page.waitForFunction(() => { const i = document.querySelector('#hAnn .ann-img'); return i && i.naturalWidth > 0; });
    ok('admin posts an announcement with a photo on Home', (await text(page, '#hAnn')).includes('Tower A slab L20 poured'));
    await shot(page, '01b-home-announcement'); await fits(page, 'home with announcement');
    await page.click('nav:visible [data-v=more]'); await page.click('[data-go=admin]'); await page.waitForSelector('#aTabs');
    await shot(page, '02-admin-settings'); await fits(page, 'admin settings');
    // people: a foreman with a password, a charge hand with a QR code
    await page.click('#aTabs [data-tab=people]'); await page.waitForSelector('#pAdd');
    await page.click('#pAdd');
    await page.fill('#pfLogin', 'F100'); await page.fill('#pfPw', 'password1'); await page.fill('#pfName', 'Foreman Anil');
    await page.selectOption('#pfRole', 'super_foreman'); await page.click('#pfLocs [data-l="' + loc.TA + '"]'); await page.click('#pfSave');
    await page.waitForFunction(() => [...document.querySelectorAll('#aBody tbody td')].some((td) => td.textContent.includes('Foreman Anil')));
    ok('admin adds a foreman with an employee ID and Tower A', true);
    await page.click('#pAdd');
    await page.fill('#pfLogin', 'C101'); await page.fill('#pfName', 'Charge Hand Raju');
    await page.selectOption('#pfRole', 'chargehand'); await page.click('#pfLocs [data-l="' + loc.TA + '"]'); await page.click('#pfSave');
    await page.waitForSelector('#qrMake');
    ok('adding a person with no password opens the QR code', true);
    await page.click('#qrMake'); await page.waitForSelector('#qrOut .qr svg');
    ok('the QR code is drawn with the person\'s name', (await text(page, '#qrOut')).includes('Charge Hand Raju'));
    await shot(page, '03-qr-code'); await fits(page, 'QR code');
    const firstHref = await page.$eval('#qrOut a[href*="wa.me"]', (a) => a.href);
    await page.click('#qrMake'); await page.waitForFunction((h) => { const a = document.querySelector('#qrOut a[href*="wa.me"]'); return a && a.href !== h; }, firstHref);
    const qrLink = await page.$eval('#qrOut a[href*="wa.me"]', (a) => decodeURIComponent(a.href).split('\n').pop());
    ok('the WhatsApp link carries the sign-in link', /#qr=[A-Za-z0-9_-]{20,}/.test(qrLink), qrLink);
    ok('making a new code cancels the old one', (await A("select count(*)::int n from public.login_codes where revoked_at is null and used_at is null"))[0].n === 1);
    await closeModal(page);
    ok('the × closes the QR window', true);
    await page.waitForFunction(() => document.querySelector('#aBody').textContent.includes('QR open'));
    ok('the people list shows the open QR code', true);
    await shot(page, '04-people'); await fits(page, 'people');
    await page.click('#aTabs [data-tab=ticks]'); await page.waitForSelector('.perm-grid');
    const nperm = (await A('select count(*)::int n from public.permission_keys'))[0].n;
    ok('4.7: the ticks grid shows every permission for 9 roles, without the 3 QS ticks while that screen is off', (await page.$$('.perm-grid input[type=checkbox]')).length === (nperm - 3) * 9);
    ok('foremen and charge hands have no dashboard by default', (await A("select count(*)::int n from public.role_permissions rp join public.sites s on s.id = rp.site_id where s.code = 'WF' and rp.perm = 'loc_dashboard' and rp.role in ('chargehand','super_foreman') and rp.allowed"))[0].n === 0);
    await page.click('#aTabs [data-tab=lists]'); await page.waitForSelector('[data-fold=list-agencies]');
    ok('4.0: admin lists start folded', !(await page.$eval('[data-fold=list-agencies]', (d) => d.open)));
    await page.click('[data-fold=list-agencies] > summary'); await page.waitForSelector('[data-kind=agencies]');
    await page.click('[data-kind=agencies] [data-new]'); await page.fill('#liName', 'Al Noor Contracting'); await page.click('#liSave');
    await page.waitForFunction(() => (document.querySelector('[data-kind=agencies]') || { textContent: '' }).textContent.includes('Al Noor'));
    ok('admin adds an agency', true);
    ok('the lists include cranes and machines', !!(await page.$('[data-kind=equipment_types]')));
    for(let i = 0; i < 3; i++){ await page.click('nav:visible [data-v=home]'); await page.click('nav:visible [data-v=more]'); }
    await page.click('[data-go=admin]'); await page.waitForSelector('[data-kind=agencies] [data-new]');   // admin reopens on the Lists tab
    await page.click('[data-kind=agencies] [data-new]'); await page.waitForSelector('#liSave');
    ok('after opening More several times, a form opens once (not stacked)', (await page.$$('#modals .modal')).length === 1, String((await page.$$('#modals .modal')).length));
    await closeModal(page);
    ok('the × closes a list form that was opened by mistake', true);
    await shot(page, '05-lists'); await fits(page, 'lists');
    await page.click('#aTabs [data-tab=locations]'); await page.waitForSelector('[data-floors]');
    await page.click('[data-floors]'); await page.waitForSelector('#flMake');
    await page.fill('#flFrom', 'L1'); await page.fill('#flTo', 'L20'); await page.click('#flMake'); await page.click('#flSave');
    await page.waitForFunction(() => !document.querySelector('#modals .modal'));
    ok('admin adds floors L1 to L20 in one go', (await A("select count(*)::int n from public.location_floors f join public.locations l on l.id = f.location_id where l.code = 'TA' and l.site_id = $1", [site]))[0].n >= 20);
    await fits(page, 'locations');
    // norms: add an activity, cancel one with the ×
    await page.click('#aBack'); await page.click('[data-go=norms]'); await page.waitForSelector('#nAdd');
    await page.click('#nAdd'); await page.waitForSelector('#aaEn'); await page.fill('#aaEn', 'Something by mistake');
    await closeModal(page);
    ok('the × closes Add new activity (the reported bug)', !(await A("select 1 from public.activities where labels->>'en' = 'Something by mistake'")).length);
    await page.click('#nAdd'); await page.waitForSelector('#aaEn');
    await page.fill('#aaEn', 'Kerb stones'); await page.selectOption('#aaUnit', 'm'); 
    if((await page.$$('.modal .nc-line')).length > 1) await page.click('.modal .nc-line:last-of-type [data-n=del]');
    await page.selectOption('.modal [data-n=trade]', { index: 1 }); await page.fill('.modal [data-n=h]', '10'); await page.fill('.modal [data-n=q]', '35'); await page.click('#aaSave');
    await page.waitForFunction(() => document.querySelector('#nBody').textContent.includes('Kerb stones'));
    ok('admin adds a new activity with its norm (an executive\'s norm is in force at once)', (await A("select count(*)::int n from public.activity_norms n join public.activities a on a.id = n.activity_id where a.key = 'kerb_stones' and n.rate = 3.5"))[0].n === 1);
    await page.fill('#nFind', 'kerb'); await page.waitForTimeout(200);
    ok('the norms search finds it', (await page.$$('#nBody [data-a]:visible')).length === 1);
    await shot(page, '06-norms'); await fits(page, 'norms');
    // a second site copied from WF, then deleted and put back
    await page.click('nav:visible [data-v=more]'); await page.click('[data-go=admin]'); await page.waitForSelector('#aTabs [data-tab=sites]');
    await page.click('#aTabs [data-tab=sites]'); await page.click('[data-fold=addsite] > summary'); await page.waitForSelector('#nsAdd');
    await page.fill('#nsCode', 'WF2'); await page.fill('#nsName', 'Waterfront Phase 2'); await page.selectOption('#nsFrom', site);
    await page.click('#nsAdd');
    await page.waitForFunction(() => document.querySelector('#siteBtn').title.includes('Waterfront Phase 2') && document.querySelector('#siteBtn').textContent.includes('WF2'));
    ok('after adding a site the app switches to it, on its Locations tab', !!(await page.waitForSelector('[data-floors]').catch(() => null)));
    const wf2 = (await A("select id from public.sites where code = 'WF2'"))[0].id;
    ok('a new site copies the locations, norms and people, and no reports', (await A('select count(*)::int n from public.locations where site_id = $1', [wf2]))[0].n === Object.keys(loc).length
      && (await A("select count(*)::int n from public.activities where site_id = $1 and key = 'kerb_stones'", [wf2]))[0].n === 1
      && (await A("select count(*)::int n from public.site_members m join public.profiles p on p.id = m.user_id where m.site_id = $1 and p.login_id = 'f100'", [wf2]))[0].n === 1);
    await page.click('#aTabs [data-tab=sites]'); await page.waitForSelector('[data-delsite="' + wf2 + '"]');
    await shot(page, '07-sites'); await fits(page, 'sites');
    await page.click('[data-delsite="' + wf2 + '"]'); await page.waitForSelector('#pbPw');
    await page.fill('#pbPw', 'wrongpass'); await page.click('#pbOk');
    await page.waitForFunction(() => /password is not right/.test(document.querySelector('#toast').textContent));
    ok('deleting a site with the wrong password is refused', (await A('select deleted_at from public.sites where id = $1', [wf2]))[0].deleted_at === null);
    await page.click('[data-delsite="' + wf2 + '"]'); await page.waitForSelector('#pbPw');
    await page.fill('#pbPw', 'password1'); await page.click('#pbOk');
    await page.waitForFunction(() => !document.querySelector('#siteBtn').title.includes('Phase 2'));
    ok('with the admin\'s password the site is deleted', (await A('select deleted_at from public.sites where id = $1', [wf2]))[0].deleted_at !== null);
    await page.click('#aTabs [data-tab=bin]'); await page.waitForSelector('[data-rs]');
    ok('the deleted site sits in Recently deleted, with the log', (await text(page, '#aBody')).includes('Waterfront Phase 2') && (await text(page, '#aBody')).includes('Deleted site'));
    await shot(page, '08-bin'); await fits(page, 'bin');
    await page.click('[data-rs="' + wf2 + '"]'); await page.waitForTimeout(600);
    ok('a deleted site can be put back', (await A('select deleted_at from public.sites where id = $1', [wf2]))[0].deleted_at === null);
    await A('update public.sites set deleted_at = now() where id = $1', [wf2]);   // keep the rest of the run on one site
    await page.reload(); await page.waitForSelector('nav:visible button');
    await signOutUI(page);

    // --------------------------------------------------------- foreman report
    await signIn(page, 'F100');
    await page.waitForSelector('#hNew');
    const fnav = await page.$$eval('nav:visible button > span.lbl', (els) => els.map((e) => e.textContent));
    ok('foreman nav: Home, New report, Reports, More, and no Dashboard', fnav.join('|') === 'Home|New report|Reports|More', fnav.join('|'));
    ok('the foreman\'s Home has no dashboard buttons', !(await page.$('#view [data-go=dash]')));
    await page.waitForSelector('#hAnn .ann');
    ok('the foreman sees the announcement, and cannot add one', !(await page.$('#annAdd')));
    await page.click('#hAnn .ann'); await page.waitForFunction(() => { const i = document.querySelector('#annBig'); return i && i.naturalWidth > 0; });
    ok('tapping it shows the full photo and message', (await text(page, '.modal')).includes('Well done') && !(await page.$('#annEdit')));
    await closeModal(page);
    ok('the weather shows under the greeting', (await text(page, '#hWx')).includes('41'));
    await page.click('#hNew'); await page.waitForSelector('#eTrades');
    ok('a foreman with one location has it chosen already', await page.$eval('#eLoc', (b) => b.value !== ''));
    ok('the floor is picked from the admin\'s list', (await page.$$('#eFloorSel option')).length >= 22);
    await page.selectOption('#eFloorSel', 'L14');
    await page.selectOption('#eAg', { label: 'Al Noor Contracting' });
    ok('a new report lists no trades until you add them', (await page.$$('#eTrades [data-trade]')).length === 0 && (await page.$$('#eAddTrade option')).length > 5);
    const st0 = await trade(page, 0);
    await (await st0.$('input')).fill('20');
    const st3 = await trade(page, 3);
    for(let i = 0; i < 3; i++) await (await st3.$('button[data-d="1"]')).click();
    ok('"+ Add trade" lists just the trades added', (await page.$$('#eTrades [data-trade]')).length === 2);
    await shot(page, '36-add-trade');
    await page.click('#eAddWork');
    const shut = await id("select id from public.activities where key = 'shuttering'");
    await page.selectOption('#eWork select', shut);
    await page.click('#eWork [data-calc]'); await page.waitForSelector('#cf_l');
    await page.fill('#cf_l', '12.5'); await page.fill('#cf_h', '3'); await page.fill('#cf_n', '4'); await page.fill('#cf_o', '6+4');
    ok('the calculator works out wall area minus openings', (await text(page, '#cOut')).includes('140'), await text(page, '#cOut'));
    await shot(page, '09-calculator'); await fits(page, 'calculator');
    await page.click('#cUse');
    ok('the calculator puts the answer in the quantity box', await page.$eval('#eWork [data-k=quantity]', (i) => i.value) === '140');
    // 4.4: with two trades in the crew the line asks how many of each did it; its workers are their sum
    const wt0 = await page.evaluate(() => state.data.trades[0].id), wt3 = await page.evaluate(() => state.data.trades[3].id);
    ok('4.4: a two-trade crew\'s work line asks how many of each trade did it, and works out the workers', (await page.$$('#eWork [data-wt]')).length === 2 && await page.$eval('#eWork [data-k=workers]', (i) => i.readOnly));
    // 4.6: the line fills in by itself from the crew, and follows the crew when it changes
    ok('4.6: the work line takes the whole crew by itself (20 + 3)', await page.$eval('#eWork [data-wt="' + wt0 + '"]', (i) => i.value) === '20' && await page.$eval('#eWork [data-wt="' + wt3 + '"]', (i) => i.value) === '3' && await page.$eval('#eWork [data-k=workers]', (i) => i.value) === '23');
    await (await st3.$('button[data-d="1"]')).click();
    ok('4.6: adding a worker to the crew updates the work line at once', await page.$eval('#eWork [data-wt="' + wt3 + '"]', (i) => i.value) === '4' && await page.$eval('#eWork [data-k=workers]', (i) => i.value) === '24');
    await (await st3.$('button[data-d="-1"]')).click();
    ok('4.6: taking one off updates it too', await page.$eval('#eWork [data-wt="' + wt3 + '"]', (i) => i.value) === '3');
    ok('4.6: the line\'s hours are worked out (8)', await page.$eval('#eWork [data-k=hours]', (i) => i.value) === '8');
    await page.fill('#eWork [data-wt="' + wt0 + '"]', '19');
    ok('4.4: the line\'s workers are the sum of the trades (19 + 3 = 22)', await page.$eval('#eWork [data-k=workers]', (i) => i.value) === '22');
    await page.fill('#eWork [data-wt="' + wt0 + '"]', '20');
    await shot(page, '57-work-line-trades');
    ok('the bar adds up workers', (await text(page, '#eSum')).includes('23'), await text(page, '#eSum'));
    ok('a foreman sees no norm figures on the form', !(await text(page, '#eWork')).includes('No norm set'));
    // idle time with picture tiles
    const other = await id("select id from public.idle_reasons where key = 'other'");
    await page.click('#eAddIdle'); await page.waitForSelector('.tiles .tile');
    ok('idle causes are big picture tiles', (await page.$$('.tiles .tile')).length >= 5);
    await shot(page, '10-idle-tiles'); await fits(page, 'idle tiles');
    await page.click('.tile[data-id="' + other + '"]');
    await page.fill('.idle-line [data-k=hours]', '2');
    // 4.6: whose time was lost: the crew's trades are ticks; nothing is ticked while the crew has two trades
    ok('4.6: the idle line lists the crew\'s two trades as ticks', (await page.$$('.idle-line [data-itick]')).length === 2 && !(await page.$('.idle-line [data-itick]:checked')));
    ok('4.8: an idle line with no trade is listed for the engineer, not stopped', /still send/.test(await text(page, '#eGaps')) && /Idle time: trade/.test(await text(page, '#eGaps')), await text(page, '#eGaps'));
    await page.check('.idle-line [data-itick="' + wt0 + '"]');
    ok('4.6: a ticked trade counts all its workers', await page.$eval('.idle-line [data-it="' + wt0 + '"]', (i) => i.value) === '20');
    await page.check('.idle-line [data-itick="' + wt3 + '"]');
    ok('4.6: one idle line can cover two trades (20 + 3 = 23 workers x 2 h = 46)', (await text(page, '.idle-line')).includes('46'), await text(page, '.idle-line'));
    await page.uncheck('.idle-line [data-itick="' + wt3 + '"]');
    await page.fill('.idle-line [data-it="' + wt0 + '"]', '4');
    ok('the idle line shows the lost man-hours', (await text(page, '.idle-line')).includes('8'));
    ok('4.6: the work line\'s hours drop by the idle time at once (8 - 8/23 = 7.65)', await page.$eval('#eWork [data-k=hours]', (i) => i.value) === '7.65', await page.$eval('#eWork [data-k=hours]', (i) => i.value));
    ok('4.8: Other with nothing typed is listed too', /reason for the "Other"/.test(await text(page, '#eGaps')), await text(page, '#eGaps'));
    await page.fill('.idle-line [data-k=note]', 'Waiting for the hoist');
    ok('4.8: the note goes away once everything is filled in', (await text(page, '#eGaps')) === '', await text(page, '#eGaps'));
    // a tower crane
    const crane = await id("select id from public.equipment_types where key = 'tower_crane'");
    await page.click('#eAddEquip'); await page.waitForSelector('.tile[data-id="' + crane + '"]'); await page.click('.tile[data-id="' + crane + '"]');
    await page.fill('.eq-line [data-k=hours_used]', '8'); await page.fill('.eq-line [data-k=hours_idle]', '1.5');
    ok('the crew check shows man-hours not accounted for', (await text(page, '#eCrew')).length > 10);
    await page.waitForSelector('#eWx .wx');
    ok('the report shows today\'s weather and a heat warning', (await text(page, '#eWx')).includes('41') && /heat/i.test(await text(page, '#view')));
    await page.fill('#eRem', 'Hoist down 2 hours');
    await page.setInputFiles('#eFileIn', { name: 'delivery note.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test file') });
    await page.waitForSelector('#eFiles .file');
    await shot(page, '11-new-report'); await fits(page, 'new report');
    await submitEntry(page);
    await page.waitForSelector('#rBody tr[data-id]');
    ok('the report is sent and shows in the register', (await page.$$('#rBody tr[data-id]')).length === 1);
    ok('its status shows with a big icon', !!(await page.$('#rBody .badge.big .sti')) && (await text(page, '#rBody')).includes('Submitted'));
    ok('it has a report number', (await text(page, '#rBody')).includes('WF-TA-0001'));
    const r1 = (await A("select id from public.reports where report_code = 'WF-TA-0001'"))[0].id;
    ok('idle line, crane hours, line hours and the PDF are saved',
      (await A('select count(*)::int n from public.report_idle where report_id = $1 and note = $2', [r1, 'Waiting for the hoist']))[0].n === 1
      && (await A('select hours_used::float h from public.report_equipment where report_id = $1', [r1]))[0].h === 8
      && Math.abs((await A('select hours::float h from public.report_work where report_id = $1', [r1]))[0].h - (8 - 8 / 23)) < 0.001
      && (await A("select count(*)::int n from public.report_photos where mime = 'application/pdf'"))[0].n === 1);
    await shot(page, '12-register-phone'); await fits(page, 'register');
    // a submitted report cannot be changed by the foreman
    await page.click('#rBody tr[data-id]'); await page.waitForSelector('.modal .signoffs, .modal [data-close]');
    ok('the foreman cannot edit a report that was not returned', !(await page.$('[data-act=edit]')));
    await shot(page, '13-report-detail'); await fits(page, 'report detail');
    await closeModal(page);
    // second report: Copy yesterday, and a duplicate warning
    await page.click('nav:visible [data-v=new]'); await page.waitForSelector('#eCopy');
    await page.click('#eCopy'); await page.waitForFunction(() => document.querySelector('#eFloorSel').value === 'L14');
    ok('Copy yesterday fills floor, labour, crane, and leaves quantities empty', await page.$eval('#eWork [data-k=quantity]', (i) => i.value) === '' && (await text(page, '#eSum')).includes('23') && !!(await page.$('.eq-line')));
    await page.fill('#eWork [data-k=quantity]', '150'); await page.fill('#eWork [data-wt="' + wt0 + '"]', '20'); await page.fill('#eWork [data-wt="' + wt3 + '"]', '3');   // 4.0: all 184 man-hours on the work
    await sign(page, '#ePad'); await page.click('#eSubmit');
    await page.waitForFunction(() => document.querySelector('.modal') && document.querySelector('.modal').textContent.length > 10);
    let sawDup = false;
    for(let i = 0; i < 3 && await page.$('#cOk'); i++){ if(/already reported/i.test(await text(page, '.modal'))) sawDup = true; await page.click('#cOk'); await page.waitForTimeout(300); }
    ok('a second report for the same place and day gives a warning', sawDup);
    await page.waitForFunction(() => document.querySelectorAll('#rBody tr[data-id]').length === 2);
    // no signal: saved on the phone, sent later
    await ctx.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.click('nav:visible [data-v=new]'); await page.waitForSelector('#eCopy');
    await page.selectOption('#eFloorSel', 'L15');
    ok('the trades used last time come back on their own', (await page.$$('#eTrades [data-trade]')).length >= 1);
    await (await (await trade(page, 0)).$('input')).fill('5');
    // 4.0: every paid hour is booked, so the 5 carpenters' day goes on a work line
    await page.click('#eAddWork'); await page.selectOption('#eWork select', await id("select id from public.activities where key = 'shuttering'"));
    await page.fill('#eWork [data-k=quantity]', '40'); await page.fill('#eWork [data-k=workers]', '5');
    await sign(page, '#ePad'); await page.click('#eSubmit');
    for(let i = 0; i < 3; i++){ const c = await page.waitForSelector('#cOk', { timeout: 1500 }).catch(() => null); if(!c) break; await page.click('#cOk'); }
    await page.waitForSelector('#queued');
    ok('with no signal the report waits on the phone', (await text(page, '#syncPill')).includes('1'));
    await ctx.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForFunction(() => document.querySelector('#syncPill').hidden, null, { timeout: 8000 });
    ok('when signal returns it sends by itself', (await A('select count(*)::int n from public.reports'))[0].n === 3);
    // Home after reporting: my week
    await page.click('nav:visible [data-v=home]'); await page.waitForSelector('#hWeek .week');
    ok('Home shows my week (reports, days, workers)', (await text(page, '#hWeek')).includes('Reports: 3'));
    await shot(page, '14-home-foreman'); await fits(page, 'foreman home');
    // my reminder
    await page.click('nav:visible [data-v=more]'); await page.waitForSelector('#mRemT');
    await page.fill('#mRemT', '07:30'); await page.click('#mRemSave');
    await page.waitForSelector('#mRemIcs');
    ok('the foreman sets their own reminder time', (await A("select to_char(remind_at, 'HH24:MI') t from public.profiles where login_id = 'f100'"))[0].t === '07:30');
    const [ics] = await Promise.all([page.waitForEvent('download'), page.click('#mRemIcs')]);
    const icsText = fs.readFileSync(await ics.path(), 'utf8');
    ok('the calendar file repeats on the chosen days at 07:30 UAE (03:30 UTC)', /RRULE:FREQ=WEEKLY;BYDAY=/.test(icsText) && /DTSTART:\d{8}T033000Z/.test(icsText) && icsText.includes('BEGIN:VALARM'), icsText.slice(0, 300));
    ok('there is a Google Calendar link too', (await page.$eval('#mRemG', (a) => a.href)).includes('calendar.google.com'));
    await shot(page, '15-more-reminder'); await fits(page, 'more and reminder');
    await signOutUI(page);

    // ------------------------------------------------- another tower sees nothing
    await signIn(page, 'f500');
    await page.click('nav:visible [data-v=reg]'); await page.waitForSelector('#rBody td');
    ok('a foreman on Tower B sees none of the Tower A reports', (await page.$$('#rBody tr[data-id]')).length === 0);
    await signOutUI(page);

    // ----------------------------------------------- engineer verifies, signed
    await signIn(page, 'e200');
    await page.waitForSelector('#hTiles .htile');
    ok('the engineer\'s Home shows reports waiting on them', (await text(page, '#hTiles')).includes('3'));
    await page.waitForFunction(() => !document.querySelector('#bellDot').hidden);
    await page.click('#bellBtn'); await page.waitForSelector('.notes');
    ok('the notification says who sent which report', (await text(page, '.notes')).includes('Foreman Anil sent report WF-TA-'));
    ok('the bell has a "waiting on you" alert', !!(await page.$('.alert-card')));
    await shot(page, '16-notifications'); await fits(page, 'notifications');
    await closeModal(page);
    ok('Home has no Dashboard, Daily summary or Register shortcut buttons', !(await page.$('#view .home [data-go=dash]')) && !(await page.$('#hDaily')));
    await page.click('nav:visible [data-v=reg]'); await page.click('#rDaily'); await page.click('#sumTabs [data-st=full]');
    await page.waitForSelector('.sumtbl, #dsBody .err');
    ok('the daily summary opens', !(await page.$('#dsBody .err')), await text(page, '#dsBody'));
    ok('the daily summary lists the day\'s reports', (await text(page, '#dsBody')).includes('WF-TA-0001'));
    ok('4.5: the daily summary report table has a Contractor column', (await page.$$eval('#dsBody th', (a) => a.map((x) => x.textContent))).some((x) => x.startsWith('Contractor')));
    await shot(page, '17-daily-summary'); await fits(page, 'daily summary');
    await page.evaluate(() => document.body.classList.add('printing-modal')); await page.emulateMedia({ media: 'print' });
    const printed = await page.pdf({ format: 'A4', preferCSSPageSize: true });
    await page.emulateMedia({ media: 'screen' }); await page.evaluate(() => document.body.classList.remove('printing-modal'));
    const pages = (printed.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    ok('the printed daily summary is one A4 page', pages === 1, pages + ' pages');
    require('fs').writeFileSync(path.join(shots || '/tmp', '17b-daily-summary-print.pdf'), printed);
    await page.click('#dsDl'); await page.waitForSelector('.dl-list [data-k=pdf]');
    ok('the download menu offers Excel, PDF and CSV', (await page.$$('.dl-list [data-k]')).length === 3);
    const [dsPdf] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('.dl-list [data-k=pdf]')]);
    ok('the daily summary downloads as a PDF', /\.pdf$/.test(dsPdf.suggestedFilename()), dsPdf.suggestedFilename());
    const pdfHead = require('fs').readFileSync(await dsPdf.path()).slice(0, 5).toString();
    ok('the PDF file is a real PDF', pdfHead === '%PDF-', pdfHead);
    await closeModal(page);
    await page.click('nav:visible [data-v=reg]'); await page.selectOption('#rRange', 'week'); await page.selectOption('#rQuick', 'todo');
    await page.waitForFunction(() => document.querySelectorAll('#rBody tr[data-id]').length === 3);
    ok('the engineer sees three reports waiting', true);
    await page.click('#rBody tr[data-id]'); await page.waitForSelector('[data-act=verify]');
    ok('4.5: the engineer gets one-tap Verify and approve, and Verify only', !!(await page.$('[data-act=verify_approve]')) && (await text(page, '[data-act=verify]')).includes('Verify only'));
    await page.click('[data-act=verify_approve]'); await page.waitForSelector('#sPad');
    ok('4.5: Verify and approve asks for one signature', (await text(page, '.modal:last-child h2')).includes('Verify and approve'));
    await page.click('.modal:last-child .mhead [data-close]'); await page.waitForFunction(() => !document.querySelector('#sPad'));
    await page.click('[data-act=verify]'); await page.waitForSelector('#sOk');
    ok('verifying needs no signature (build 3.3)', !(await page.$('#sPad')) && !(await page.$eval('#sOk', (b) => b.disabled)));
    await page.fill('#sCom', 'Checked on site');
    await page.click('#sOk');
    await page.waitForFunction(() => document.querySelector('.modal .signoffs') && document.querySelector('.modal .signoffs').textContent.includes('Checked on site'));
    ok('the sign-off shows the sender\'s signature, name, time and comment', !!(await page.$('.modal .signoffs img')));
    await closeModal(page);
    await page.click('#rBody tr[data-id]:nth-child(2)'); await page.waitForSelector('[data-act=return]');
    await page.click('[data-act=return]'); await sign(page);
    ok('returning needs a comment', await page.$eval('#sOk', (b) => b.disabled));
    await page.fill('#sCom', 'Quantity looks high'); await page.click('#sOk');
    await page.waitForFunction(() => document.querySelector('.modal') && document.querySelector('.modal').textContent.includes('Quantity looks high'));
    await closeModal(page);
    // build 3.9: the engineer proposes the shuttering norm; an executive approves it
    const N = (sel) => '#nBody [data-a="' + shut + '"] ' + sel;
    await page.click('nav:visible [data-v=more]'); await page.click('[data-go=norms]'); await page.waitForSelector(N('.nc-h'));
    ok('5.6: every activity is one closed line', !(await page.$('.nc-b')) && (await page.$$('#nBody .nc-h')).length > 5);
    await page.click(N('.nc-h')); await page.waitForSelector(N('[data-act=propose]'));
    ok('the engineer cannot set a norm himself, only propose', !(await page.$(N('[data-k=from]'))) && (await text(page, N('.nc-b'))).includes('Send for approval'));
    ok('5.6: the engineer cannot rename it or type a new trade', !(await page.$(N('[data-k=name]'))) && !(await page.$(N('option[value=__own]'))));
    // 1 carpenter + 1 helper, 8 hours, 20 m² = 1.25 a man-hour
    await page.fill(N('[data-n=h]'), '8'); await page.fill(N('[data-n=q]'), '20'); await page.fill(N('[data-k=note]'), 'Measured on Tower A for a week');
    ok('5.6: the answer is there while typing', /\+ 1 helper should finish 20 m² in 8 hours/.test(await text(page, N('.nc-res'))) && (await text(page, N('.nc-res'))).includes('0.8 man-hours per m²'), await text(page, N('.nc-res')));
    await shot(page, '46-norm-open-engineer'); await fits(page, 'an open norm (engineer)');
    await page.click(N('[data-act=propose]'));
    await page.waitForFunction((id) => (document.querySelector('[data-a="' + id + '"]') || { textContent: '' }).textContent.includes('waiting for approval'), shut);
    ok('the engineer proposes the shuttering norm; it waits for approval', (await A("select count(*)::int n from public.norm_proposals where status = 'open' and rate = 1.25 and jsonb_array_length(crew) = 2"))[0].n === 1);
    await signOutUI(page);
    await signIn(page, 'abdul@example.com');
    await page.click('nav:visible [data-v=more]'); await page.click('[data-go=norms]'); await page.waitForSelector(N('.nc-h'));
    ok('the executive sees the norm waiting for him', (await text(page, '#nBody')).includes('waiting for your decision'));
    ok('5.6: what waits for a decision comes first', await page.$eval('#nBody [data-a]', (c) => c.dataset.a) === shut);
    await page.click(N('.nc-h')); await page.waitForSelector(N('[data-act=approve]')); await shot(page, '46-norm-approve'); await fits(page, 'an open norm (approver)');
    await page.fill(N('[data-k=from]'), '2026-01-01'); await page.click(N('[data-act=approve]'));
    await page.waitForFunction((id) => { const c = document.querySelector('[data-a="' + id + '"]'); return c && !c.querySelector('.nc-b') && c.textContent.includes('0.8 man-hours per m²'); }, shut);
    ok('the executive approves it; it becomes the shuttering norm', (await A("select count(*)::int n from public.norm_proposals where status = 'agreed' and rate = 1.25"))[0].n === 1);
    await signOutUI(page);
    await signIn(page, 'e200');
    await page.click('nav:visible [data-v=dash]'); await page.waitForSelector('.kpi.hero b');
    ok('the dashboard shows efficiency', /\d+%/.test(await text(page, '.kpi.hero b')), await text(page, '.kpi.hero b'));
    ok('the dashboard shows lost man-hours and machine hours', (await text(page, '#view')).includes('Lost man-hours') && (await text(page, '#view')).includes('Machine hours'));
    await page.waitForTimeout(400);
    await shot(page, '18-dashboard-phone'); await fits(page, 'dashboard');
    await signOutUI(page);

    // ----------------------------------------------- foreman fixes returned report
    await signIn(page, 'F100');
    await page.waitForSelector('#hTiles .htile');
    ok('Home shows one report sent back', (await text(page, '#hTiles')).includes('Sent back to me'));
    await page.click('nav:visible [data-v=reg]'); await page.selectOption('#rQuick', 'returned');
    await page.waitForSelector('#rBody tr[data-id]');
    ok('4.3: the register row shows why it was sent back', (await text(page, '#rBody')).includes('Quantity looks high'));
    await page.click('#rBody tr[data-id]');
    await page.waitForSelector('#sentBack');
    ok('4.3: the returned report says who sent it back and why, at the top', (await text(page, '#sentBack')).includes('Quantity looks high'));
    ok('4.3: the reason also sits where the checker signs', (await text(page, '.modal .signoffs')).includes('Quantity looks high'));
    await page.click('[data-act=edit]'); await page.waitForSelector('#eSubmit');
    ok('a returned report can be fixed, with the engineer\'s comment', (await text(page, '#view')).includes('Quantity looks high'));
    await page.fill('#eWork [data-k=quantity]', '120');
    await submitEntry(page);
    await page.waitForTimeout(700);
    ok('after fixing it is Submitted again', (await A("select count(*)::int n from public.reports where status = 'returned'"))[0].n === 0);
    await signOutUI(page);

    // ------------------------------------------------------- manager approves
    await signIn(page, 'm300');
    await page.click('nav:visible [data-v=inbox]'); await page.waitForSelector('#ibList table, #ibList .empty');
    ok('construction manager: the Reports tab opens on the reports that come up to them', !!(await page.$('[data-help="inbox_sub_cm"]')) && await page.evaluate(() => helpText('inbox_sub_cm').includes("each engineer's area report")) && !(await page.$('#ibList .tag-crew')), await text(page, '#ibList'));
    await shot(page, '17a-cm-reports');
    await page.click('#view [data-go=reg]'); await page.selectOption('#rStat', 'verified');
    await page.waitForFunction(() => document.querySelectorAll('#rBody tr[data-id]').length === 1);
    await page.click('#rBody tr[data-id]'); await page.waitForSelector('[data-act=approve]');
    await page.click('[data-act=approve]'); await sign(page); await page.click('#sOk');
    await page.waitForFunction(() => document.querySelector('.modal') && document.querySelector('.modal').textContent.includes('Approved'));
    ok('the manager approves with a signature', (await A("select count(*)::int n from public.reports where status = 'approved'"))[0].n === 1);
    await closeModal(page);
    ok('4.6: the construction manager has no New report by default', !(await page.$('nav:visible [data-v=new]')));
    // build 3.6: where the admin ticks it, the manager's own crew report counts as approved when sent and goes into his own daily report
    await A("update public.role_permissions set allowed = true where role = 'manager' and perm = 'submit'");
    await signOutUI(page); await signIn(page, 'm300'); await page.waitForSelector('nav:visible [data-v=new]');
    await page.click('nav:visible [data-v=new]'); await page.waitForSelector('#eTrades');
    if(await page.$('#eLoc')){ const lv = await page.$eval('#eLoc', (s) => [...s.options].map((o) => o.value).filter(Boolean)[0]); await page.selectOption('#eLoc', lv); }
    if(await page.$('#eFloorSel')) await page.selectOption('#eFloorSel', { index: 1 });
    await (await (await trade(page, 1)).$('input')).fill('6');
    await page.click('#eAddWork'); await page.selectOption('#eWork select', await id("select id from public.activities where key = 'shuttering'"));
    await page.fill('#eWork [data-k=quantity]', '30'); await page.fill('#eWork [data-k=workers]', await page.$eval('#eSum b', (b) => b.textContent.trim()));   // 4.0: the whole crew on the work
    await submitEntry(page);
    await page.waitForTimeout(700);
    ok('the manager\'s own crew report is approved when sent', (await A("select count(*)::int n from public.reports r join public.profiles p on p.id = r.author_id where p.role = 'manager' and r.status = 'approved' and r.self_approved"))[0].n === 1);
    await page.click('nav:visible [data-v=more]'); await page.click('[data-go=rollups]'); await page.waitForSelector('#ruCover');
    ok('the menu says Daily reports', (await text(page, '#view')).includes('Daily reports'));
    ok('4.9: a construction manager has no second report to build', !/New manager/.test(await text(page, '#view')) && !(await page.$('#ruNewM')));
    await page.click('#ruCover'); await page.waitForSelector('#ruDays'); await page.click('#ruDays'); await page.waitForSelector('#cuList table');
    ok('4.6: catch up missed days lists the last 7 days, one daily report per day', (await page.$$('#cuList tbody tr')).length === 7 && (await page.$eval('#cuSend', (b) => b.disabled)));
    await shot(page, '37c-catch-up');
    await closeModal(page);
    await page.click('#ruCover'); await page.waitForSelector('#ruPick input[data-own]');
    ok('4.6: his own crew report sits with reports no engineer sent up, filed under the engineer, ticked', (await page.$eval('#ruPick input[data-own]', (i) => i.checked)) && (await text(page, '#ruPick')).includes('Not sent up yet') && (await text(page, '#ruPick')).includes('Filed under engineer'));
    await shot(page, '37-manager-own-reports');
    await sign(page, '#ruPad'); await page.click('#ruSend'); await page.waitForSelector('.modal .signoffs');
    ok('4.5: the manager report shows activities with a Contractor column, and the contractor table', !!(await page.$('.modal .acttbl')) && (await page.$$eval('.modal .acttbl th', (a) => a.map((x) => x.textContent))).some((x) => x.startsWith('Contractor')) && (await text(page, '.modal')).includes('Contractors'));
    await page.$eval('.modal .acttbl th .help', (b) => b.scrollIntoView({ block: 'center' })); await page.waitForTimeout(200);   // scrolling closes a tip, so scroll first
    await page.click('.modal .acttbl th .help'); await page.waitForSelector('.ftip');
    ok('4.5: tapping ? on a number column explains it', (await text(page, '.ftip')).length > 30, await text(page, '.ftip'));
    await shot(page, '37b-manager-report-tip');
    await page.click('.modal h2'); await page.waitForFunction(() => !document.querySelector('.ftip'));
    ok('the manager sends it with his own report in it', (await A("select count(*)::int n from public.rollups where level = 'area' and cover and status = 'approved' and cardinality(report_ids) >= 1"))[0].n === 1);
    ok('4.9: the report says the construction manager sent it, and is approved', /Sent (in the place of|by the construction manager)/.test(await text(page, '.modal')) && (await text(page, '.modal')).includes('Approved'));
    await page.evaluate(() => document.querySelectorAll('#modals .modal').forEach((m) => m.remove()));
    // build 4.9: two engineers' reports waiting, approved with one signature, then with the project manager
    await A(`insert into public.rollups (site_id, level, report_date, title, report_ids, location_ids, author_id, author_name, author_role, code)
      select r.site_id, 'area', r.report_date, 'Tower ' || n, array[r.id], array[r.location_id], p.id, p.full_name, 'engineer', 'WF-AR-90' || n
      from public.reports r, generate_series(1, 2) n, public.profiles p where p.login_id = 'e200' and r.id = (select id from public.reports where status = 'approved' and not self_approved limit 1)`);
    await A("insert into public.rollup_events (rollup_id, action, actor_id, actor_name, actor_role) select id, 'send', author_id, author_name, author_role from public.rollups where code like 'WF-AR-90%'");
    await A("update public.site_members set reports_to = (select id from public.profiles where login_id = 'm300') where user_id = (select id from public.profiles where login_id = 'e200')");
    await page.click('nav:visible [data-v=inbox]'); await page.waitForSelector('#ibMany:not([hidden])');
    ok('4.9: Approve several says how many wait', (await text(page, '#ibMany')).includes('(2)'));
    await shot(page, '49-cm-reports'); await fits(page, 'construction manager reports');
    await page.click('#ibMany'); await page.waitForSelector('#amList input');
    ok('4.9: nothing is approved without a signature', await page.$eval('#amOk', (b) => b.disabled));
    await sign(page, '#amPad'); await shot(page, '49-approve-several'); await page.click('#amOk');
    await page.waitForFunction(() => !document.querySelector('#amOk'));
    ok('4.9: one signature approves both, each on its own', (await A("select count(*)::int n from public.rollups x join public.rollup_events e on e.rollup_id = x.id and e.action = 'verify_approve' and e.signature is not null where x.code like 'WF-AR-90%' and x.status = 'approved'"))[0].n === 2);
    // rates with a start date, on their own screen
    await page.click('nav:visible [data-v=more]'); await page.waitForSelector('#view [data-go]');
    ok('4.0: a construction manager does not set rates by default (the QS does)', !(await page.$('[data-go=rates]')));
    // this site's admin ticks rates for the construction manager, so the rest of the test runs as before
    await A("update public.role_permissions set allowed = true where role = 'manager' and perm in ('see_costs', 'set_rates')");
    await page.reload(); await page.waitForSelector('nav:visible [data-v=more]');
    await page.click('nav:visible [data-v=more]'); await page.waitForSelector('[data-go=rates]');
    await page.click('[data-go=rates]'); await page.click('#rates [data-fold=rates-contractors]>summary'); await page.waitForSelector('#rates [data-rag]');
    ok('Labour rates opens with the general rates first', !!(await page.$('#rates [data-fold=rates-general] [data-rt]')) && (await text(page, '#rates')).includes('General rates'));
    await shot(page, '38-rates-screen');
    const agv = (await A("select id from public.agencies where kind <> 'sub' and active order by name limit 1"))[0]?.id;
    await page.click('[data-rag="' + agv + '"]'); await page.waitForSelector('#crBody [data-rt]');
    await page.fill('#crBody [data-rt]', '13.5'); await page.click('#crSave'); await page.waitForTimeout(700);
    ok('a construction manager taps a contractor and sets its own rate', (await A("select count(*)::int n from public.labour_rates where agency_id is not null and rate = 13.5"))[0].n === 1);
    await page.waitForSelector('#rates [data-rag]');
    ok('the contractor now says it has its own rate', (await text(page, '#rates')).includes('1 own rate'));
    // build 3.8: a subcontractor gets a price per unit of work for each activity, not hourly rates
    const subv = (await A("select id from public.agencies where name = 'Al Noor Contracting' and kind = 'sub'"))[0]?.id;
    await page.click('[data-rag="' + subv + '"]'); await page.waitForSelector('#crBody [data-sr]');
    ok('a subcontractor shows unit rates per activity, not hourly rates', !(await page.$('#crBody [data-rt]')) && (await text(page, '.modal')).includes('paid for the work done'));
    await page.fill('#crBody [data-sr]', '25'); await shot(page, '44-sub-unit-rates'); await page.click('#crSave'); await page.waitForTimeout(700);
    ok('the construction manager sets a subcontractor unit rate', (await A('select count(*)::int n from public.sub_rates where agency_id = $1 and rate = 25', [subv]))[0].n === 1);
    await fits(page, 'rates screen');
    // the dashboard filter freezes at the very top of a phone and shrinks when scrolled
    await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(150);
    await page.click('nav:visible [data-v=dash]'); await page.waitForSelector('#dFilters');
    await page.waitForFunction(() => !document.querySelector('#dashBody .skel'));
    await page.evaluate(() => { document.querySelector('#dashBody').style.minHeight = '3000px'; window.scrollTo(0, 900); });
    await page.waitForTimeout(400);
    const fb = await page.$eval('#dFilters', (f) => ({ top: f.getBoundingClientRect().top, slim: f.classList.contains('slim'), bg: getComputedStyle(f).backgroundColor, h: f.getBoundingClientRect().height }));
    ok('on a phone the filter sits at the very top on a solid band', Math.abs(fb.top) < 2 && fb.bg !== 'rgba(0, 0, 0, 0)', JSON.stringify(fb));
    ok('scrolled, it shrinks to one slim line', fb.slim && fb.h < 60 && (await text(page, '#fSlim')).includes('Today'), JSON.stringify(fb));
    await shot(page, '39-dashboard-slim-filter');
    await page.click('#fSlim'); await page.waitForTimeout(150);
    ok('tapping the slim line opens the full filter', !(await page.$eval('#dFilters', (f) => f.classList.contains('slim'))) && await page.isVisible('#fRange'));
    await page.evaluate(() => window.scrollTo(0, 0));
    await signOutUI(page);

    // ------------------------------------------------------------- executive
    await signIn(page, 'x400'); await page.waitForSelector('nav:visible [data-v=more]');
    const xnav = await page.$$eval('nav:visible button > span.lbl', (els) => els.map((e) => e.textContent));
    ok('4.7: executive nav: Home, Reports, Dashboard, More (no QS)', xnav.join('|') === 'Home|Reports|Dashboard|More', xnav.join('|'));
    await page.click('nav:visible [data-v=dash]'); await page.waitForSelector('#bdRange');
    ok('5.2: the dashboard opens on yesterday', (await page.getAttribute('#bdR_yesterday', 'aria-pressed')) === 'true');
    await page.click('#bdR_today'); await page.waitForFunction(() => document.querySelector('#bdPlaces') && document.querySelector('#bdPlaces').textContent.includes('Tower B'));
    await shot(page, '19-executive-phone'); await fits(page, 'executive dashboard');
    await page.evaluate(() => { window.__toasts = []; new MutationObserver(() => { const t = document.querySelector('.toast'); if(t) window.__toasts.push(t.textContent); }).observe(document.body, { subtree: true, childList: true, characterData: true }); });
    await page.click('#dDl'); await page.waitForSelector('.dl-list [data-k=csv]');
    const dCsv = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('.dl-list [data-k=csv]')]).then((x) => x[0]).catch(async () => { console.log('DEBUG toast: ' + JSON.stringify(await page.evaluate(() => window.__toasts))); return null; });
    ok('the dashboard downloads as CSV', dCsv && /\.csv$/.test(dCsv.suggestedFilename()), dCsv && dCsv.suggestedFilename());
    await page.click('nav:visible [data-v=inbox]'); await page.waitForSelector('#ibList table, #ibList .empty');
    ok('executive: the Reports tab shows the manager, plant and QS reports with a whose-report filter', !!(await page.$('#ibWho')) && !(await page.$('#ibList .tag-crew')));
    await shot(page, '19a-exec-reports');
    await page.click('#view [data-go=reg]'); await page.click('#rXlsx'); await page.waitForSelector('.dl-list [data-k=pdf]');
    const [rPdf] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('.dl-list [data-k=pdf]')]);
    ok('the report register downloads as a PDF', /\.pdf$/.test(rPdf.suggestedFilename()), rPdf.suggestedFilename());
    await page.click('nav:visible [data-v=more]'); await page.selectOption('#mLang', 'ur');
    await page.waitForFunction(() => document.documentElement.dir === 'rtl');
    ok('Urdu turns the page right to left', (await text(page, 'nav.tabs-phone')).includes('رپورٹس'));
    await page.click('nav:visible [data-v=home]'); await page.waitForTimeout(500);
    await shot(page, '20-urdu-home'); await fits(page, 'Urdu home');
    await page.click('nav:visible [data-v=more]'); await page.selectOption('#mLang', 'en');
    await signOutUI(page);
    await ctx.close();

    // ------------------------------------------------------- quantity surveyor
    ({ page, ctx } = await newPage());
    await page.setViewportSize({ width: 360, height: 740 });
    // build 4.7: the QS screen is off by default, everywhere
    await signIn(page, 'q600'); await page.waitForSelector('nav:visible [data-v=more]'); await page.waitForTimeout(700);
    ok('4.7: with the QS screen off, the QS has no QS button', !(await page.$('nav [data-v=qs]')));
    await page.click('nav:visible [data-v=more]'); await page.waitForSelector('[data-go=help]');
    ok('4.7: More has Labour rates but no QS screen', !(await page.$('#view [data-go=qs]')) && !!(await page.$('#view [data-go=rates]')));
    await page.click('[data-go=rates]'); await page.waitForSelector('#rates .card'); await shot(page, '47-rates');
    ok('4.7: the labour rates open and do not mention the QS', !/QS/.test(await text(page, '#view')), (await text(page, '#view')).match(/.{30}QS.{30}/)?.[0]);
    await page.click('nav:visible [data-v=more]'); await page.click('[data-go=help]'); await page.waitForSelector('#hpRole');
    ok('4.7: the QS help page leaves the hidden screen out', /Labour rates/.test(await text(page, '.help-cols')) && !/QS ›|Sign statement|BOQ/.test(await text(page, '#view')));
    await shot(page, '47-qs-help');
    await page.evaluate(() => go('qs')); await page.waitForTimeout(500);
    ok('4.7: the hidden screen cannot be opened another way', !(await page.$('#qsTabs')));
    await signOutUI(page); await ctx.close();
    ({ page, ctx } = await newPage());
    await page.setViewportSize({ width: 1280, height: 860 });
    await signIn(page, 'p900'); await page.waitForSelector('#hTiles .htile'); await page.waitForTimeout(700);
    ok('4.7: the PM has no QS button or QS tile', !(await page.$('nav [data-v=qs]')) && !(await text(page, '#view')).includes('QS'));
    await page.click('nav:visible [data-v=inbox]'); await page.waitForSelector('#ibWho');
    ok('4.7: the PM\'s Reports tab has no QS statements', !(await text(page, '#view')).includes('QS'), await text(page, '#view')); await shot(page, '47-pm-reports');
    await page.waitForSelector('#ibList table');
    ok('4.9: the PM sees the approved engineers\' reports and whose engineer it is', (await text(page, '#ibList')).includes('WF-AR-901') && (await text(page, '#ibList')).includes('Mgr Sara') && !(await page.$('#ibWho option[value=manager]')), await text(page, '#ibList'));
    await page.selectOption('#ibCm', 'Mgr Sara'); await page.waitForFunction(() => document.querySelectorAll('#ibCm option').length > 1 && document.querySelector('#ibList table'));
    ok('4.9: the PM filters by construction manager', (await page.$eval('#ibCm', (x) => x.value)) === 'Mgr Sara' && (await text(page, '#ibList')).includes('WF-AR-902'));
    await shot(page, '49-pm-reports'); await fits(page, 'PM reports');
    await page.click('#ibList tr.tap:has-text("WF-AR-901")'); await page.waitForSelector('.modal [data-act=send_back]');
    ok('4.9: the PM can send it back, with nothing to approve', !(await page.$('.modal [data-act=verify_approve]')) && !(await page.$('.modal [data-act=accept]')));
    await shot(page, '49-pm-report'); await page.click('.modal [data-act=send_back]'); await page.fill('#rvCom', 'Please check the workers'); await page.click('#rvOk');
    await page.waitForFunction(() => !document.querySelector('#rvOk') && document.querySelector('.modal') && document.querySelector('.modal').textContent.includes('Please check the workers'));
    ok('4.9: sending back returns it to the engineer', (await A("select status from public.rollups where code = 'WF-AR-901'"))[0].status === 'returned');
    await page.evaluate(() => document.querySelectorAll('#modals .modal').forEach((m) => m.remove()));
    await signOutUI(page);
    await signIn(page, 'abdul@example.com'); await page.waitForSelector('nav:visible [data-v=more]'); await page.click('nav:visible [data-v=more]'); await page.click('[data-go=admin]');
    await page.waitForSelector('#ssSave'); await page.evaluate(() => { document.querySelector('#ssQs').closest('details').open = true; });
    ok('4.7: the setting starts unticked', !(await page.$eval('#ssQs', (c) => c.checked)));
    await page.$eval('#ssQs', (c) => c.scrollIntoView({ block: 'center' })); await page.waitForTimeout(200); if(shots) await page.screenshot({ path: path.join(shots, '47-setting.png') });
    await page.check('#ssQs'); await page.click('#ssSave');
    await page.waitForFunction(() => document.querySelector('#toast').textContent === 'Saved');
    ok('4.7: an admin turns the QS screen on', (await A("select qs_screen from public.sites where code = 'WF'"))[0].qs_screen === true);
    await ctx.close();
    ({ page, ctx } = await newPage());
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, 'q600'); await page.waitForSelector('nav:visible [data-v=qs]');
    const qnav = await page.$$eval('nav:visible button > span.lbl', (els) => els.map((e) => e.textContent));
    ok('QS nav: no New report, a QS button', qnav.join('|') === 'Home|Reports|Dashboard|QS|More', qnav.join('|'));
    await page.click('nav:visible [data-v=qs]'); await page.waitForSelector('[data-qt=boq]');
    await page.click('[data-qt=boq]'); await page.waitForSelector('[data-boq="' + shut + '"] [data-f=code]');
    await page.fill('[data-boq="' + shut + '"] [data-f=code]', '03.110'); await page.fill('[data-boq="' + shut + '"] [data-f=description]', 'Formwork to slabs');
    await page.click('#bqSave'); await page.waitForTimeout(600);
    ok('the QS gives an activity its BOQ code', (await A("select code from public.activity_boq"))[0]?.code === '03.110');
    await shot(page, '19b-qs-boq'); await fits(page, 'QS BOQ codes');
    await page.click('[data-qt=qty]'); await page.waitForSelector('#qsSheet');
    ok('the monthly quantities sheet lists the shuttering under its BOQ code', (await text(page, '#qsSheet')).includes('03.110') && (await text(page, '#qsSheet')).includes('Shuttering'));
    await shot(page, '19c-qs-quantities'); await fits(page, 'QS quantities');
    await page.click('[data-qt=mh]'); await page.waitForSelector('#qsSheet');
    ok('the man-hours statement shows contractors with normal and overtime hours', (await text(page, '#qsSheet')).includes('Al Noor Contracting') && (await text(page, '#qsSheet')).includes('Overtime'));
    await page.click('#qsSign'); await page.waitForSelector('#qsPad');
    ok('signing is off until the QS signs', await page.$eval('#qsOk', (b) => b.disabled));
    await sign(page, '#qsPad'); await page.click('#qsOk');
    await page.waitForFunction(() => document.querySelector('#qsSheet .signoffs img'));
    ok('the signed statement shows the QS signature and name', (await text(page, '#qsSheet .signoffs')).includes('QS Huda'));
    await shot(page, '19d-qs-manhours'); await fits(page, 'QS man-hours');
    await page.click('#qsDl'); await page.waitForSelector('.dl-list [data-k=pdf]');
    const [qx] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('.dl-list [data-k=pdf]')]);
    ok('the man-hours statement downloads as a PDF', /\.pdf$/.test(qx.suggestedFilename()), qx.suggestedFilename());
    await page.click('[data-qt=delays]'); await page.waitForSelector('#qsSheet');
    ok('the QS delay record opens with lost time by cause and contractor, or says there is none', /By cause|No lost time/.test(await text(page, '#qsSheet')));
    await shot(page, '19e-qs-delays'); await fits(page, 'QS delays');
    await signOutUI(page);
    await ctx.close();

    // ------------------------------------------------------- build 3.7: the plant team
    ({ page, ctx } = await newPage());
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, 'k700'); await page.waitForSelector('nav:visible [data-v=plant]');
    ok('the plant manager has a Plant button', true);
    await page.click('nav:visible [data-v=plant]'); await page.waitForSelector('#plTabs [data-t=machines]');
    await page.click('#plTabs [data-t=machines]'); await page.waitForSelector('#mcNew');
    await page.click('#mcNew'); await page.waitForSelector('#mcCode');
    await page.selectOption('#mcType', { index: 0 }); await page.fill('#mcCode', 'tc-01'); await page.click('#mcSave');
    await page.waitForSelector('[data-mc]');
    ok('the plant manager adds a machine', (await A("select code from public.machines"))[0]?.code === 'TC-01');
    ok('4.0: the plant manager does not set machine rates by default (the QS does)', !(await page.$('#plTabs [data-t=rates]')));
    await A("update public.role_permissions set allowed = true where role = 'plant_manager' and perm in ('see_costs', 'set_rates')");   // ticked by the admin
    await page.reload(); await page.waitForSelector('nav:visible [data-v=plant]');
    await page.click('nav:visible [data-v=plant]'); await page.waitForSelector('#plTabs [data-t=rates]');
    await page.click('#plTabs [data-t=rates]'); await page.waitForSelector('[data-pw]');
    await page.fill('[data-pw]', '200'); await page.fill('[data-pi]', '150'); await page.fill('[data-po]', '300'); await page.click('#prSave'); await page.waitForTimeout(700);
    ok('he sets a machine rate per working, standing and overtime hour', (await A('select rate::float r, idle_rate::float i, ot_rate::float o from public.plant_rates'))[0]?.o === 300);
    await shot(page, '40-plant-rates');
    await page.click('#plTabs [data-t=today]'); await page.waitForSelector('[data-log]');
    ok('a machine with no log is flagged', /no log/i.test(await text(page, '#plBody')));
    await signOutUI(page);
    await signIn(page, 's800'); await page.waitForSelector('nav:visible [data-v=plant]');
    await page.waitForSelector('#hPlantGo'); ok('Home shows the plant card', (await text(page, '#hPlantGo')).includes('0 / 1'));
    await page.click('#hPlantGo'); await page.waitForSelector('[data-log]');
    await page.click('[data-log]'); await page.waitForSelector('#plPlace');
    ok('the plant log has no location to pick, only a note of where it worked', !(await page.$('#plLoc')));
    await page.fill('#plPlace', 'Tower A north side');
    ok('4.0: a machine log asks for its hours only, not the activities it served', !(await page.$('#plWork')) && !!(await page.$('#plW')));
    await page.fill('#plW', '6');
    await page.fill('#plI', '2'); await page.selectOption('#plWhy', { index: 1 });
    await page.selectOption('#plAddCrew', { index: 1 });
    ok('crew are picked from the plant trades only', (await page.$$eval('#plAddCrew option', (o) => o.map((x) => x.textContent))).every((x) => !/Carpenter|Mason/.test(x)));
    await shot(page, '41-plant-log');
    await page.click('#plSave'); await page.waitForSelector('.plcard .hrow');
    ok('the plant supervisor logs the machine; it waits for a check', (await A("select status from public.plant_logs"))[0]?.status === 'sent');
    ok('the log keeps the place and the working hours', (await A("select l.place, l.hours_working::float w from public.plant_logs l"))
      .every((r) => r.place === 'Tower A north side' && r.w === 6));
    ok('today shows where it worked', (await text(page, '#plBody')).includes('Tower A north side'));
    await shot(page, '42-plant-today');
    await signOutUI(page);
    await signIn(page, 'k700'); await page.click('nav:visible [data-v=plant]'); await page.waitForSelector('#plTabs [data-t=check]');
    await page.click('#plTabs [data-t=check]'); await page.waitForSelector('[data-ok]');
    await page.click('[data-ok]'); await page.waitForTimeout(700);
    ok('the plant manager checks the log', (await A("select status from public.plant_logs"))[0]?.status === 'approved');
    await page.click('#plTabs [data-t=reports]'); await page.waitForSelector('#plNewRep');
    await page.click('#plNewRep'); await page.waitForSelector('#prPad');
    await sign(page, '#prPad'); await page.click('#prSend'); await page.waitForSelector('[data-pr]');
    ok('he sends the plant manager\'s daily report', (await A("select count(*)::int n from public.plant_reports"))[0].n === 1);
    await page.click('[data-pr]'); await page.waitForSelector('.modal .kpis');
    ok('the plant report shows hours and plant cost (6 × 200 + 2 × 150 = 1,500)', (await text(page, '.modal')).includes('1,500'));
    ok('the plant report shows where it worked', (await text(page, '.modal')).includes('Tower A north side'));
    await shot(page, '43-plant-report');
    await closeModal(page);
    // build 3.9: the plant manager's summary over any dates
    await page.click('#plTabs [data-t=summary]'); await page.waitForFunction(() => { const v = document.querySelector('#view').textContent; return v.includes('By machine') && v.includes('1,500'); }, null, { timeout: 8000 }).catch(() => {});
    ok('the plant summary shows machine hours and plant cost', (await text(page, '#view')).includes('TC-01') && (await text(page, '#view')).includes('1,500'));
    await shot(page, '47-plant-summary');
    // build 3.8: a hired machine that comes with its own operator
    await page.click('#plTabs [data-t=machines]'); await page.waitForSelector('[data-mc]');
    await page.click('[data-mc]'); await page.waitForSelector('#mcAg');
    ok('our own machine has no operator tick', await page.$eval('#mcOpWrap', (e) => e.hidden));
    await page.selectOption('#mcAg', { index: 1 }); await page.waitForSelector('#mcOp', { state: 'visible' });
    await page.check('#mcOp'); await shot(page, '45-machine-with-operator'); await page.click('#mcSave'); await page.waitForTimeout(700);
    ok('a hired machine is marked as coming with its own operator', (await A('select with_operator from public.machines'))[0]?.with_operator === true);
    await page.click('#plTabs [data-t=machines]'); await page.waitForSelector('[data-mc]');
    ok('the machine list says the operator is included', (await text(page, '#plBody')).includes('Operator included'));
    await signOutUI(page);
    await ctx.close();

    // ---------------------------------------------- charge hand signs in by QR
    ({ page, ctx } = await newPage());
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(qrLink.replace(/^https?:\/\/[^/]+\//, '/'));
    await page.waitForSelector('#app:not([hidden])', { timeout: 8000 });
    await page.waitForSelector('#hNew');
    ok('scanning the QR code signs the charge hand in', (await text(page, '.home-hello')).includes('Charge'));
    ok('the code works only once', (await A("select count(*)::int n from public.login_codes where used_at is not null"))[0].n === 1);
    ok('the charge hand has no dashboard', !(await page.$('nav:visible [data-v=dash]')));
    await page.click('nav:visible [data-v=more]'); await page.waitForSelector('#mRemT');
    await page.fill('#mRemT', '00:01');
    ok('the reminder days are a dropdown', !(await page.isVisible('#mRemD')));
    await page.click('#mRemSum'); await page.waitForSelector('#mRemD', { state: 'visible' });
    for(const c of await page.$$('#mRemD input:not(:checked)')) await c.check();
    ok('ticking every day shows "Every day"', (await text(page, '#mRemSum')).includes('Every day'));
    await shot(page, '15b-reminder-days');
    await page.click('#mRemT');
    ok('the day list closes when tapping elsewhere', !(await page.isVisible('#mRemD')));
    await page.click('#mRemSave'); await page.waitForSelector('#mRemOff');
    await page.click('#bellBtn'); await page.waitForSelector('.alert-card');
    ok('after the reminder time, the bell reminds them to send a report', (await text(page, '.alerts')).includes('not sent a report today'));
    await closeModal(page);
    await ctx.close();
    const used = await (async () => { const n = await newPage(); await n.page.goto(qrLink.replace(/^https?:\/\/[^/]+\//, '/')); await n.page.waitForFunction(() => document.querySelector('#authErr') && document.querySelector('#authErr').textContent.length > 0, null, { timeout: 8000 }).catch(() => {}); const m = await n.page.$eval('#authErr', (e) => e.textContent).catch(() => ''); await n.ctx.close(); return m; })();
    ok('a used QR link is refused with a clear message', used.includes('already used'), used);
    await A("update public.role_permissions set allowed = false where role = 'chargehand' and perm = 'submit'");
    ({ page, ctx } = await newPage());
    await A("update auth.users set encrypted_password = extensions.crypt('password1', extensions.gen_salt('bf')) where email = 'c101@wf.local'");
    await signIn(page, 'C101');
    ok('with the tick off, the charge hand has no New report button', !(await page.$('nav:visible [data-v=new]')) && !(await page.$('#hNew')));
    await signOutUI(page);
    await ctx.close();

    // ----------------------------------------------------- computer screen: admin tidy-up
    ({ page, ctx } = await newPage());
    await page.setViewportSize({ width: 1366, height: 860 });
    await signIn(page, 'abdul@example.com');
    await page.waitForSelector('#hAnn .ann'); await page.waitForSelector('#hRecent .hrow'); await page.waitForTimeout(400); await shot(page, '20b-home-desktop');
    const hero = await page.evaluate(() => { const a = document.querySelector('.home-hello').getBoundingClientRect(), b = document.querySelector('#hNew').getBoundingClientRect(); return { side: b.left > a.right, top: Math.abs(a.top - b.top) < 2 }; });
    ok('computer Home: the greeting and the New report button sit side by side', hero.side && hero.top, JSON.stringify(hero));
    ok('computer Home: the latest reports fill the left column', (await page.$$('#hRecent .hrow')).length >= 3);
    await page.click('nav:visible [data-v=inbox]'); await page.waitForSelector('#ibList table, #ibList .empty');
    await page.click('#view [data-go=reg]'); await page.selectOption('#rRange', 'week');
    await page.waitForFunction(() => document.querySelectorAll('#rBody tr[data-id]').length === 4);
    ok('on a computer the register shows every column', await page.isVisible('th.wide'));
    await shot(page, '21-register-desktop');
    await page.waitForTimeout(500);
    await page.locator('#rBody .sel input').nth(0).check(); await page.locator('#rBody .sel input').nth(1).check();
    ok('ticking two rows shows the delete bar', (await text(page, '#rBulk')).includes('2 selected'));
    await page.click('#rDel'); await page.waitForSelector('#pbPw');
    await page.fill('#pbWhy', 'test entries'); await page.fill('#pbPw', 'password1'); await page.click('#pbOk');
    await page.waitForFunction(() => document.querySelectorAll('#rBody tr[data-id]').length === 2);
    ok('admin deletes two reports with their password', (await A('select count(*)::int n from public.deleted_reports'))[0].n === 2);
    await page.click('nav:visible [data-v=more]'); await page.click('[data-go=admin]'); await page.click('#aTabs [data-tab=bin]'); await page.waitForSelector('[data-rr]');
    await page.click('[data-rr]'); await page.waitForTimeout(600);
    ok('a deleted report is put back from Recently deleted', (await A('select count(*)::int n from public.reports'))[0].n === 3);
    await shot(page, '22-bin-desktop');
    await page.click('nav:visible [data-v=dash]'); await page.waitForSelector('#bdEff, .kpi.hero b'); await page.waitForTimeout(500);
    await shot(page, '23-dashboard-desktop');
    await page.click('nav:visible [data-v=new]'); await page.waitForSelector('#eTrades'); await shot(page, '24-new-report-desktop');
    await signOutUI(page);
    await ctx.close();

    // ---------------------------------------------------------- sunlight mode, Netlify badge room
    ({ page, ctx } = await newPage());
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, 'F100');
    await page.click('nav:visible [data-v=more]'); await page.check('#mSun');
    ok('sunlight mode switches on', await page.evaluate(() => document.documentElement.classList.contains('sun')));
    await page.click('nav:visible [data-v=new]'); await shot(page, '25-sunlight-new');
    const t0 = Date.now(); await page.reload(); await page.waitForSelector('nav:visible button');
    ok('reopening the app opens straight from the copy on the phone', Date.now() - t0 < 3000 && !(await page.isVisible('#auth')), (Date.now() - t0) + ' ms');
    const lift = await page.evaluate(() => { document.documentElement.classList.add('lift'); return parseFloat(getComputedStyle(document.querySelector('#app')).paddingBottom); });
    const navBox = await page.evaluate(() => { const r = document.querySelector('nav.tabs-phone').getBoundingClientRect(); return { h: r.height, gap: innerHeight - r.bottom }; });
    ok('on a phone the menu is a slim bar at the bottom, above the Netlify badge', navBox.h <= 48 && navBox.gap >= 56 && lift >= 100, JSON.stringify(navBox) + ' ' + lift);
    await page.click('nav:visible [data-v=new]'); await page.waitForTimeout(300);
    await page.evaluate(() => scrollTo(0, 200)); await page.waitForTimeout(150);
    await page.evaluate(() => scrollTo(0, 600)); await page.waitForTimeout(400);
    ok('on a phone the top bar scrolls away', await page.evaluate(() => document.querySelector('header.top').getBoundingClientRect().bottom <= 0));
    ok('on a phone the bottom menu slides away while scrolling down', await page.evaluate(() => { const n = document.querySelector('nav.tabs-phone'); return n.classList.contains('hid') && n.getBoundingClientRect().top >= innerHeight; }));
    await page.evaluate(() => scrollTo(0, 400)); await page.waitForTimeout(400);
    ok('and slides back when scrolling up', await page.evaluate(() => { const n = document.querySelector('nav.tabs-phone'); return !n.classList.contains('hid') && n.getBoundingClientRect().bottom <= innerHeight; }));
    await shot(page, '26-phone-menu-back');
    await page.waitForTimeout(600);
    await ctx.close();
    // ------------------------------------------- build 4.1: reports in progress through the day, kept through sign-out
    ({ page, ctx } = await newPage());
    await signIn(page, 'F100'); await page.waitForSelector('#hNew');
    ok('4.1: no reports in progress to start with', !(await page.$('#drafts')));
    await page.click('#hNew'); await page.waitForSelector('#eTrades');
    await page.selectOption('#eAg', { label: 'Al Noor Contracting' });
    await (await (await trade(page, 0)).$('input')).fill('6');
    await page.click('#eAddWork'); await page.waitForTimeout(200);
    await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(500); await page.click('nav:visible [data-v=home]'); await page.waitForSelector('#drafts');
    ok('4.1: Home lists the report in progress, with its contractor and work lines', (await text(page, '#drafts')).includes('Al Noor') && (await text(page, '#drafts')).includes('work lines: 1'));
    await page.click('#hNew'); await page.waitForSelector('#eTrades');
    ok('4.1: New report starts a fresh one and shows the other in progress on top', (await page.$$eval('#eTrades input', (is) => is.every((i) => !i.value))) && (await page.$$('#eWork [data-i]')).length === 0 && (await page.$$('#drafts [data-dopen]')).length === 1);
    await (await (await trade(page, 1)).$('input')).fill('3'); await page.waitForTimeout(200);
    await page.reload(); await page.waitForSelector('#hNew'); await page.waitForSelector('#drafts');
    ok('4.1: both reports are still there after closing the app', (await page.$$('#drafts [data-dopen]')).length === 2);
    await shot(page, '54-reports-in-progress'); await fits(page, 'reports in progress');
    await signOutUI(page); await signIn(page, 'F100'); await page.waitForSelector('#drafts');
    ok('4.1: and after signing out and in again', (await page.$$('#drafts [data-dopen]')).length === 2);
    const alNoor = await page.$$eval('#drafts [data-dopen]', (bs) => bs.map((b) => b.parentElement.parentElement.textContent.includes('Al Noor')));
    await (await page.$$('#drafts [data-dopen]'))[alNoor.indexOf(true)].click(); await page.waitForSelector('#eTrades');
    ok('4.1: Continue opens it where it was left', (await page.$eval('#eAg', (x) => x.options[x.selectedIndex].text)).includes('Al Noor') && (await page.$$('#eWork [data-i]')).length === 1);
    await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(500); await page.click('nav:visible [data-v=home]'); await page.waitForSelector('#drafts');
    await (await page.$$('#drafts [data-ddel]'))[0].click(); await page.click('#cOk'); await page.waitForTimeout(300);
    ok('4.1: a report in progress can be thrown away', (await page.$$('#drafts [data-dopen]')).length === 1);
    await (await page.$$('#drafts [data-ddel]'))[0].click(); await page.click('#cOk'); await page.waitForTimeout(300);
    ok('4.1: and then none are left', !(await page.$('#drafts')));
    await ctx.close();
    // ------------------------------------------- build 4.2: worked longer, one line per trade
    ({ page, ctx } = await newPage());
    await signIn(page, 'F100'); await page.waitForSelector('#hNew');
    await page.click('#hNew'); await page.waitForSelector('#eTrades');
    await page.click('#eLateBox > summary');
    ok('4.2: with no crew yet the trade list says to add the crew first', (await text(page, '#eLate select')).includes('Add the crew above first'));
    await (await (await trade(page, 0)).$('input')).fill('3');
    await (await (await trade(page, 3)).$('input')).fill('2');
    await page.waitForTimeout(200);
    const lateOpts = await page.$$eval('#eLate select option', (os) => os.filter((o) => o.value).length);
    ok('4.2: the trade list under "worked longer" lists the crew\'s trades', lateOpts === 2, String(lateOpts));
    const lt0 = await page.evaluate(() => state.data.trades[0].id), lt3 = await page.evaluate(() => state.data.trades[3].id);
    await page.selectOption('#eLate .late-line:nth-child(1) select', lt0);
    await page.fill('#eLate .late-line:nth-child(1) [data-k=workers]', '1'); await page.fill('#eLate .late-line:nth-child(1) [data-k=hours]', '3');
    await page.click('#eLateAdd');
    await page.selectOption('#eLate .late-line:nth-child(2) select', lt3);
    await page.fill('#eLate .late-line:nth-child(2) [data-k=workers]', '1'); await page.fill('#eLate .late-line:nth-child(2) [data-k=hours]', '2');
    await page.waitForTimeout(200);
    ok('4.2: two lines add up as extra man-hours, each by its own trade (+5)', (await text(page, '#eLateSum')).includes('+5'), await text(page, '#eLateSum'));
    ok('4.2: the report adds them to the crew\'s man-hours (crew x day + 5), and the day itself is not longer', await page.evaluate(() => { const c = calcEntry(entry); return c.mh === c.workers * c.hrs + 5 && c.maxH === c.hrs + 3; }));
    await shot(page, '55-late-per-trade'); await fits(page, 'worked longer per trade');
    await page.reload(); await page.waitForSelector('#drafts'); await page.click('#drafts [data-dopen]'); await page.waitForSelector('#eLate .late-line');
    ok('4.2: the lines are kept in the report in progress', (await page.$$('#eLate .late-line')).length === 2);
    await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(500); await page.click('nav:visible [data-v=home]'); await page.waitForSelector('#drafts');
    await page.click('#drafts [data-ddel]'); await page.click('#cOk'); await page.waitForTimeout(300);
    await ctx.close();
    // ------------------------------------------- build 4.3: one form for several contractors, one signature, one Send
    ({ page, ctx } = await newPage());
    await signIn(page, 'F100'); await page.waitForSelector('#hNew');
    await page.click('#hNew'); await page.waitForSelector('#eTrades');
    const g0 = (await A("select count(*)::int n from public.reports"))[0].n;
    const gShut = await id("select id from public.activities where key = 'shuttering'");
    if(await page.$('#eLoc')){ const lv = await page.$eval('#eLoc', (s) => [...s.options].map((o) => o.value).filter(Boolean)[0]); await page.selectOption('#eLoc', lv); }
    await page.selectOption('#eAg', { label: 'Al Noor Contracting' });
    ok('4.3: a single contractor shows no contractor tabs, only the button to add one', !(await page.$('#eGroup')) && !!(await page.$('#eGroupAdd')));
    await (await (await trade(page, 0)).$('input')).fill('4');
    await page.click('#eAddWork'); await page.selectOption('#eWork select', gShut);
    await page.fill('#eWork [data-k=quantity]', '20'); await page.fill('#eWork [data-k=workers]', '4');
    const gLoc = await page.evaluate(() => entry.location_id);
    await page.click('#eGroupAdd'); await page.waitForSelector('#eGroup');
    ok('4.3: the second contractor opens on the same form: same place, its own empty crew and work', await page.evaluate((l) => entry.location_id === l && !Object.values(entry.labour).some((v) => +v > 0) && !entry.work.length && !entry.agency_id, gLoc));
    const gOther = await page.$eval('#eAg', (s) => [...s.options].find((o) => o.value && !o.text.includes('Al Noor')).value);
    await page.selectOption('#eAg', gOther);
    await (await (await trade(page, 1)).$('input')).fill('2');
    await page.click('#eAddWork'); await page.selectOption('#eWork select', gShut);
    await page.fill('#eWork [data-k=quantity]', '8'); await page.fill('#eWork [data-k=workers]', '2');
    await page.waitForTimeout(200);
    const gt = await text(page, '#eGroup');
    ok('4.3: the tabs show both contractors with their crews', gt.includes('Al Noor') && gt.includes('(4)') && gt.includes('(2)'), gt);
    await shot(page, '56-one-form-two-contractors'); await fits(page, 'one form, two contractors');
    await page.click('#eGroup [data-gk]:nth-child(1)'); await page.waitForSelector('#eGroup');
    ok('4.3: tapping a contractor shows its own crew and work', (await page.$eval('#eAg', (x) => x.options[x.selectedIndex].text)).includes('Al Noor') && await page.evaluate(() => menOf(entry) === 4 && entry.work.length === 1));
    await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(400); await page.click('nav:visible [data-v=home]'); await page.waitForSelector('#drafts');
    ok('4.3: Home lists the form once, with both contractors', (await page.$$('#drafts [data-dopen]')).length === 1 && (await text(page, '#drafts')).includes('Al Noor') && (await text(page, '#drafts')).includes(' + '));
    await page.click('#drafts [data-dopen]'); await page.waitForSelector('#eGroup');
    await submitEntry(page);
    await page.waitForTimeout(800);
    const g1 = await A("select count(*)::int n, count(distinct agency_id)::int a, count(distinct location_id)::int l from public.reports where created_at > now() - interval '2 minutes' and author_id = (select id from public.profiles where login_id = 'f100')");
    ok('4.3: one signature and one Send made one report per contractor, at the same place', (await A("select count(*)::int n from public.reports"))[0].n === g0 + 2 && g1[0].a === 2 && g1[0].l === 1, JSON.stringify(g1));
    ok('4.3: nothing is left in progress after sending', await page.evaluate(() => !draftList().length));
    await ctx.close();
    // ------------------------------------------- build 4.8: sending with gaps, completing, the company report
    await A("update public.sites set photos_required = true where code = 'WF'");
    ({ page, ctx } = await newPage());
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, 'f100'); await page.waitForSelector('#hNew');
    ok('4.8: a foreman has no company report button', !(await page.$('#hReport')));
    await page.click('#hNew'); await page.waitForSelector('#eAg');
    await page.selectOption('#eAg', { label: 'Direct labour' });
    ok('4.8: nothing is listed on an empty form', (await text(page, '#eGaps')) === '');
    await (await (await trade(page, 0)).$('input')).fill('6');
    await page.click('#eAddWork'); await page.selectOption('#eWork select', gShut);
    const gapsNow = await text(page, '#eGaps');
    ok('4.8: the note says it can still be sent, and what the engineer will complete', /still send/.test(gapsNow) && /Quantity of/.test(gapsNow) && /photo of the work/.test(gapsNow), gapsNow);
    ok('4.8: no misleading efficiency while the quantity is open', /once the report is complete/.test(await text(page, '#eSum')) || !/%/.test(await text(page, '#eSum')), await text(page, '#eSum'));
    await shot(page, '60-form-with-gaps'); await fits(page, 'form with gaps');
    await page.click('#eSubmit');
    ok('4.8: it still has to be signed', /sign/i.test(await text(page, '#eErr')), await text(page, '#eErr'));
    await submitEntry(page); await page.waitForSelector('#rBody tr[data-id]');
    ok('4.8: the foreman is told the engineer completes the rest', /engineer will complete/.test(await text(page, '#toast')), await text(page, '#toast'));
    const gr = (await A("select id, report_code, incomplete, gaps from public.reports order by created_at desc limit 1"))[0];
    ok('4.8: sent with two gaps, the same two the form listed', gr.incomplete && gr.gaps.map((g) => g.code).sort().join() === 'photo,quantity', JSON.stringify(gr.gaps));
    ok('4.8: the register marks it incomplete', !!(await page.$('#rBody tr[data-id="' + gr.id + '"] [data-gaps]')));
    await page.click('#rBody tr[data-id="' + gr.id + '"]'); await page.waitForSelector('#dGaps');
    ok('4.8: the foreman sees what is left, without a Complete button', /For the engineer/.test(await text(page, '#dGaps')) && !(await page.$('[data-act=complete]')));
    await shot(page, '61-sent-with-gaps'); await fits(page, 'report with gaps'); await ctx.close();
    // wrong in every way the form allows: still goes out, and matches the database's own list
    ({ page, ctx } = await newPage()); await signIn(page, 'f100'); await page.click('#hNew'); await page.waitForSelector('#eAg');
    await page.selectOption('#eAg', { label: 'Direct labour' });
    await (await (await trade(page, 0)).$('input')).fill('3');
    await page.click('#eAddWork'); await page.selectOption('#eWork select', gShut);
    await page.fill('#eWork [data-k=quantity]', '12'); await page.fill('#eWork [data-k=hours]', '30');
    await page.click('#eAddIdle'); await page.click('.tiles .tile'); await page.fill('.idle-line [data-k=hours]', '20');
    await page.click('#eLateBox > summary'); await page.fill('#eLate [data-k=workers]', '50');
    const formCodes = await page.evaluate(() => entryGaps(entry).map((g) => g.code).sort().join());
    await submitEntry(page); await page.waitForSelector('#rBody tr[data-id]');
    const gw = (await A("select id, gaps, author_id from public.reports order by created_at desc limit 1"))[0];
    ok('4.8: a report wrong in many places still goes through; form and database list the same', gw.gaps.map((g) => g.code).sort().join() === formCodes && /late/.test(formCodes) && /idle/.test(formCodes), formCodes + ' / ' + JSON.stringify(gw.gaps));
    // a line without an activity cannot be sent
    await page.click('nav:visible [data-v=new]'); await page.waitForSelector('#eAg'); await (await (await trade(page, 0)).$('input')).fill('2'); await page.click('#eAddWork'); await sign(page, '#ePad'); await page.click('#eSubmit');
    ok('4.8: a work line needs its activity', /Choose the activity/.test(await text(page, '#eErr')), await text(page, '#eErr'));
    await ctx.close();

    // the engineer completes the first one
    ({ page, ctx } = await newPage()); await signIn(page, 'e200'); await page.waitForSelector('#hReport');
    await page.click('nav:visible [data-v=reg]'); await page.waitForSelector('#rQuick'); await page.selectOption('#rQuick', 'gaps');
    await page.waitForFunction(() => document.querySelectorAll('#rBody tr[data-id]').length === 2);
    ok('4.8: the engineer can list the incomplete reports', true);
    await page.click('#rBody tr[data-id="' + gw.id + '"]'); await page.waitForSelector('[data-act=complete]'); await page.click('[data-act=complete]'); await page.waitForSelector('#eComplete');
    ok('4.8: the wrong lines come back as the foreman typed them', await page.$eval('#eWork [data-k=hours]', (i) => i.value) === '30' && await page.$eval('#eLate [data-k=workers]', (i) => i.value) === '50' && await page.$eval('.idle-line [data-k=hours]', (i) => i.value) === '20');
    await page.click('#eCancel'); await page.waitForSelector('#rBody tr[data-id="' + gr.id + '"]');
    await page.click('#rBody tr[data-id="' + gr.id + '"]'); await page.waitForSelector('[data-act=complete]');
    ok('4.8: no approving until it is complete, but it can be returned', !(await page.$('[data-act=verify]')) && !(await page.$('[data-act=verify_approve]')) && !!(await page.$('[data-act=return]')));
    await shot(page, '62-engineer-gaps'); await fits(page, 'engineer, report with gaps');
    await page.click('[data-act=complete]'); await page.waitForSelector('#eComplete');
    ok('4.8: completing opens the foreman\'s form under the foreman\'s name, with no signature box', /Foreman Anil/.test(await text(page, '#eComplete')) && !(await page.$('.c-sign')) && await page.$eval('#eWork [data-k=workers]', (i) => i.value) === '6');
    await page.click('#eSubmit');
    ok('4.8: the engineer has to fill in all of it', /quantity/i.test(await text(page, '#eErr')), await text(page, '#eErr'));
    await page.fill('#eWork [data-k=quantity]', '48');
    await page.setInputFiles('#ePhotoIn', { name: 'wall.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(ROOT, 'icon-192.png')) }); await page.waitForSelector('#ePhotos img');
    await shot(page, '63-engineer-completes'); await fits(page, 'engineer completes');
    await page.click('#eSubmit');
    for(let i = 0; i < 2; i++){ const c = await page.waitForSelector('#cOk', { timeout: 2000 }).catch(() => null); if(!c) break; await page.click('#cOk'); await page.waitForTimeout(250); }
    await page.waitForSelector('.modal [data-act=verify_approve]');
    const gd = (await A('select r.gaps, r.incomplete, p.login_id, r.status, (select count(*)::int from public.report_photos ph where ph.report_id = r.id) ph from public.reports r join public.profiles p on p.id = r.author_id where r.id = $1', [gr.id]))[0];
    ok('4.8: completed: back on the report, ready to approve, photo added, still the foreman\'s', !gd.gaps.length && !gd.incomplete && gd.login_id === 'f100' && gd.status === 'submitted' && gd.ph === 1 && /Completed/.test(await text(page, '.modal .signoffs')), JSON.stringify(gd));
    await closeModal(page);
    // the company report
    await page.click('#brandHome'); await page.click('#hReport'); await page.waitForSelector('#lrBody .kpis');
    const lr1 = await text(page, '#lrBody');
    ok('4.8: Home opens the company report on direct labour', /Direct labour/.test(lr1) && /efficiency/i.test(lr1) && /To follow up/.test(lr1) && /Incomplete:/.test(lr1), lr1.slice(0, 500));
    ok('4.8: there is nothing to choose while subcontractors are off', !(await page.isVisible('#lrWho')));
    await page.waitForTimeout(3500); await shot(page, '64-company-report-phone'); await fits(page, 'company report');
    await page.click('#sumSeg [data-k=week]'); await page.waitForFunction(() => /Workers a day/.test(document.querySelector('#lrBody').textContent));
    await page.click('#sumSeg [data-k=month]'); await page.waitForTimeout(500); ok('4.8: week and month work too', !(await page.$('#lrBody .err')));
    await page.click('#sumTabs [data-st=full]'); await page.waitForSelector('#psBody .kpis'); ok('4.8: the full summary is one tap away, on the same period', await page.$eval('#sumSeg [data-k=month]', (b) => b.getAttribute('aria-pressed') === 'true'));
    await ctx.close();
    // subcontractors, once an admin switches them on
    ({ page, ctx } = await newPage()); await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page, 'abdul@example.com'); await page.evaluate(() => go('admin')); await page.waitForSelector('#ssAllLab', { state: 'attached' });
    ok('4.8: subcontractors in the company report start off', !(await page.$eval('#ssAllLab', (c) => c.checked)));
    await page.evaluate(() => { document.querySelector('#ssAllLab').checked = true; document.querySelector('#ssSave').click(); });
    await page.waitForFunction(() => document.querySelector('#toast').textContent === 'Saved');
    ok('4.8: an admin switches them on', (await A("select report_all_labour from public.sites where code = 'WF'"))[0].report_all_labour === true);
    await page.click('#brandHome'); await page.click('#hReport'); await page.waitForSelector('#lrWho option', { state: 'attached' });
    await page.selectOption('#lrWho', 'all'); await page.waitForSelector('#lrBody [data-who]');
    ok('4.8: everyone: every company side by side', /Al Noor/.test(await text(page, '#lrBody')) && /Direct labour/.test(await text(page, '#lrBody')));
    await shot(page, '65-company-report-all');
    await page.click('#lrBody [data-who]:has-text("Al Noor")'); await page.waitForFunction(() => /^Al Noor Contracting/.test(document.querySelector('#lrBody h2').textContent));
    ok('4.8: tapping a company shows it alone', !(await page.$('#lrBody [data-who]')) && await page.$eval('#lrWho', (x) => /Al Noor/.test(x.selectedOptions[0].text)));
    await shot(page, '66-company-report-one');
    await page.click('#lrDl'); const [lrX] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('.dl-list [data-k=pdf]')]);
    ok('4.8: one company\'s report downloads under its own name', /Al Noor/.test(lrX.suggestedFilename()), lrX.suggestedFilename());
    await page.selectOption('#lrWho', 'all'); await page.waitForSelector('#lrBody [data-who]');
    await page.evaluate(() => document.body.classList.add('printing-modal')); await page.emulateMedia({ media: 'print' });
    const lrPdf = await page.pdf({ format: 'A4', preferCSSPageSize: true }); fs.writeFileSync(path.join(shots || '/tmp', '67-company-report-print.pdf'), lrPdf);
    ok('4.8: the company report prints on one A4 page', (lrPdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length === 1);
    await page.emulateMedia({ media: 'screen' }); await ctx.close();
    await A("update public.sites set photos_required = false where code = 'WF'");

    // ------------------------------------------- build 4.0: screen audit, the PM and executive at three widths
    for(const [w, h, tag] of [[1366, 860, 'desktop'], [820, 1100, 'tablet'], [390, 844, 'phone']]){
      ({ page, ctx } = await newPage());
      await page.setViewportSize({ width: w, height: h });
      await signIn(page, 'p900'); await page.waitForSelector('nav:visible [data-v=home]'); await page.waitForTimeout(900);
      await shot(page, '50-pm-home-' + tag); if(tag === 'phone') await fits(page, 'PM home');
      ok('4.0: PM home (' + tag + ') uses the whole width', await page.evaluate(() => { const v = document.querySelector('#view').getBoundingClientRect(), cs = [...document.querySelectorAll('#view > *')].filter((e) => e.offsetHeight > 0);
        const right = Math.max(...cs.map((e) => e.getBoundingClientRect().right)); return v.right - right < 40; }));
      await page.click('nav:visible [data-v=dash]'); await page.waitForSelector('#bdRange');
      await page.click('#bdR_ptd'); await page.waitForSelector('#bdEff'); await page.waitForTimeout(700);
      await shot(page, '51-pm-dashboard-' + tag); await fits(page, 'PM dashboard ' + tag);
      if(await page.$('#bdOther')){ await page.click('#bdOther'); await page.waitForSelector('.kpi.hero b'); await page.waitForTimeout(700); await shot(page, '52-pm-locations-' + tag); }
      if(await page.$('nav:visible [data-v=qs]')){ await page.click('nav:visible [data-v=qs]'); await page.waitForSelector('#qsTabs'); await page.waitForTimeout(900); await shot(page, '53-pm-qs-' + tag);
        if(tag === 'desktop') ok('4.0: the PM reads the QS screen without a sign button', !(await page.$('#qsSign')) && (await text(page, '#view')).includes('approve or return')); }
      await ctx.close();
    }
    // ------------------------------------------- build 5.0: planned quantities
    ({ page, ctx } = await newPage());
    await signIn(page, 'p900'); await page.waitForSelector('nav:visible [data-v=more]'); await page.click('nav:visible [data-v=more]');
    await page.click('#mPlan'); await page.waitForSelector('#planRows .plan-row');
    await A('delete from public.activity_plans'); await page.evaluate(() => renderPlan()); await page.waitForSelector('#planRows .plan-row');
    const nActs = await page.evaluate(() => state.data.activities.length);
    ok('5.0: the PM sees every activity with a box, whole site first', (await page.$$('#planRows .plan-row')).length === nActs && (await text(page, '#planLocs [aria-pressed=true]')) === 'Whole site');
    await fits(page, 'planned quantities');
    await page.evaluate(() => { const d = new DataTransfer(); d.setData('text', '20,000\r\n1500\n900\n'); document.querySelector('#planRows [data-k=q]').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); });
    ok('5.0: a column from Excel fills the boxes downwards', (await page.$$eval('#planRows [data-k=q]', (x) => x.slice(0, 4).map((i) => i.value))).join('|') === '20,000|1500|900|');
    await page.fill('#planRows .plan-row:nth-child(1) [data-k=f]', await page.evaluate(() => addDays(todayStr(), 60)));
    await page.click('#planSave'); await page.waitForFunction(() => !Object.keys(planState.draft).length && planState.board.plans.length === 3);
    ok('5.0: 20,000 is saved as twenty thousand', +(await A('select max(planned_qty) q from public.activity_plans'))[0].q === 20000);
    const ta = await page.evaluate(() => state.data.locations.find((l) => l.code === 'TA').id);
    await page.click('#planLocs [data-l="' + ta + '"]');
    await page.fill('#planRows .plan-row:nth-child(1) [data-k=q]', '21000');
    await page.click('#planLocs [data-l=""]'); await shot(page, '60-plan-over');
    ok('5.0: towers over the site total are flagged, with a one-tap fix', (await text(page, '#planRows .plan-row:nth-child(1)')).includes('1,000 m² more than the site total'));
    await page.click('#planRows [data-fix]');
    ok('5.0: the fix raises the site total', (await page.inputValue('#planRows .plan-row:nth-child(1) [data-k=q]')) === '21000');
    await page.fill('#planRows .plan-row:nth-child(1) [data-k=q]', '25000');
    ok('5.0: what is not shared to towers yet is shown while typing', (await text(page, '#planRows .plan-row:nth-child(1) [data-note]')).includes('4,000 m² not shared'));
    await page.fill('#planRows .plan-row:nth-child(4) [data-k=q]', 'abc'); await page.click('#planSave');
    ok('5.0: a box that is not a number is refused, with its name', (await text(page, '#planErr')).includes('above zero')); await page.fill('#planRows .plan-row:nth-child(4) [data-k=q]', '');
    await page.click('#planSave'); await page.waitForFunction(() => !Object.keys(planState.draft).length); await page.waitForTimeout(400);
    await page.click('#plNew'); await page.waitForSelector('#aaEn'); await page.fill('#aaEn', 'Curtain wall'); await page.selectOption('#aaUnit', 'm²');
    ok('5.0: adding an activity here does not ask for a norm', !(await page.$('.modal [data-n=q]')));
    await page.click('#aaSave'); await page.waitForFunction(() => (document.activeElement.getAttribute('aria-label') || '').startsWith('Curtain wall'));
    ok('5.0: the new activity is in the list with its box ready', true);
    await page.keyboard.type('800'); await page.click('#planSave'); await page.waitForFunction(() => !Object.keys(planState.draft).length); await page.waitForTimeout(200);
    await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(3000); await shot(page, '61-plan-set-phone');
    await page.click('#planTabs [data-t=see]'); await page.waitForSelector('[data-place=site] .plan');
    ok('5.0: progress shows the site and the tower apart', (await page.$$('[data-place=site] .plan')).length === 4 && (await page.$$('[data-place="' + ta + '"] .plan')).length === 1);
    await fits(page, 'plan progress'); await shot(page, '62-plan-progress-phone');
    await page.setViewportSize({ width: 1366, height: 860 }); await shot(page, '63-plan-progress-desktop'); await page.click('#planTabs [data-t=set]'); await shot(page, '64-plan-set-desktop');
    await page.evaluate(() => setLang('ur')); await page.waitForTimeout(500); await page.setViewportSize({ width: 390, height: 844 }); if(await page.$('#planRows')) await fits(page, 'planned quantities in Urdu'); await shot(page, '65-plan-urdu');
    await page.evaluate(() => setLang('en')); await page.waitForTimeout(300);
    await ctx.close();
    ({ page, ctx } = await newPage());
    await signIn(page, 'm300'); await page.click('nav:visible [data-v=more]'); await page.click('#mPlan'); await page.waitForSelector('[data-place]');
    ok('5.0: the construction manager reads the plan and cannot type in it', !(await page.$('#planTabs')) && !(await page.$('#planSave')) && !(await page.$('#plNew')) && !!(await page.$('[data-place="' + ta + '"] .plan')) && !(await page.$('[data-place=site]')));
    ok('5.0: he is told what is planned for the site only', (await text(page, '[data-place="' + ta + '"]')).includes('not yet shared to this place'));
    await fits(page, 'the construction manager plan'); await shot(page, '66-plan-cm');
    await ctx.close();
    ({ page, ctx } = await newPage());
    await signIn(page, 'e200'); await page.click('nav:visible [data-v=more]'); await page.waitForSelector('#mTargets');
    ok('5.0: an engineer has targets but no plan button until switched on', !(await page.$('#mPlan')));
    await page.click('#mTargets'); await page.waitForSelector('#tgAct'); ok('5.0: the targets screen still opens', !(await page.$('#ptTabs')));
    await ctx.close();
    // ---------------------------------------------------- build 5.1: rework, marked by the engineer
    const rwSend = (q, day, men) => page.evaluate(async ([q, day, men, l]) => {
      const tr = state.data.trades.find((x) => x.key === 'carpenter').id, ac = state.data.activities[state.data.activities.length - 1];
      const r = await rpc('save_report', { p: { client_id: '10000000-1000-4000-8000-100000000000'.replace(/[01]/g, () => Math.floor(Math.random() * 10)), report_date: addDays(todayStr(), day), shift: 'day', location_id: l, floor: 'RW3', signature: 'data:image/png;base64,' + 'iVBORw0KGgo'.repeat(40), normal_hours: 8, ot_hours: 0,
        labour: [{ trade_id: tr, workers: men }], work: [{ activity_id: ac.id, quantity: q, workers: men, hours: 8, trades: [{ trade_id: tr, workers: men }] }], idle: [], attachments: 1, remarks: 'Rework test' } });
      return { id: r.id, act: ac.id }; }, [q, day, men, loc.TB]);
    ({ page, ctx } = await newPage());
    await signIn(page, 'f500'); await page.waitForFunction(() => state.data && state.data.activities);
    const rw1 = await rwSend(20, -2, 3), rw2 = await rwSend(10, -1, 2);
    await page.evaluate(() => go('new')); await page.click('#eAddIdle'); await page.waitForSelector('.tiles');
    ok('5.1: rework is not in the foreman\'s idle causes', !(await text(page, '.tiles')).includes('Rework') && (await text(page, '.tiles')).includes('Material shortage'));
    await page.click('.modal [data-close]');
    await page.evaluate((id) => openReport(id), rw2.id); await page.waitForSelector('.signoffs');
    ok('5.1: the foreman sees nothing about rework', !(await page.$('[data-rework]')) && !(await page.$('.rwbox')));
    await ctx.close();
    await A('insert into public.activity_plans (site_id, activity_id, location_id, planned_qty) values ($1, $2, $3, 20)', [site, rw1.act, loc.TB]);
    await A("update public.reports set status = 'approved' where id = $1", [rw1.id]);
    ({ page, ctx } = await newPage());
    await signIn(page, 'e200'); await page.waitForFunction(() => state.data && state.data.activities);
    await page.evaluate((id) => openReport(id), rw2.id); await page.waitForSelector('[data-rework]');
    ok('5.1: the engineer gets a hint and a button', (await text(page, '.rwhint')).includes('already finished')); await shot(page, '70-rework-check');
    await page.click('[data-rework]'); await page.waitForSelector('.rwpick'); await shot(page, '71-rework-pick');
    ok('5.1: he picks from the earlier work of that place', (await page.$$('.rwpick')).length === 1 && (await text(page, '.rwpick')).includes('20'));
    await page.click('.rwpick'); await page.waitForSelector('#rwQty');
    ok('5.1: the whole line is filled in to start with', (await page.inputValue('#rwQty')) === '10' && (await text(page, '#rwNote')).includes('16 of the 16'));
    await page.fill('#rwQty', '11'); ok('5.1: more than the line has cannot be saved', await page.$eval('#rwSave', (b) => b.disabled));
    await page.fill('#rwQty', '4'); ok('5.1: part of a line: the hours and the new work are shown', (await text(page, '#rwNote')).includes('6.4 of the 16') && (await text(page, '#rwNote')).includes('other 6'));
    await page.fill('#rwQty', '10'); await page.click('[data-why=poor]'); await fits(page, 'the rework form'); await shot(page, '72-rework-form');
    await page.click('#rwSave'); await page.waitForFunction(() => !document.querySelector('#rwQty') && document.querySelector('.modal .rwbox'));
    ok('5.1: the report shows the rework and what it is linked to', /Rework: 10 .* of 10/.test(await text(page, '.rwbox')) && (await text(page, '.rwbox')).includes('Poor work') && (await text(page, '.rwbox')).includes('First done') && (await page.$$('.modal')).length === 1);
    await fits(page, 'a report with rework'); await shot(page, '73-rework-marked');
    await page.click('[data-rework]'); await page.waitForSelector('#rwClear'); await page.click('#rwClear'); await page.waitForFunction(() => !document.querySelector('.modal .rwbox') && document.querySelector('.modal [data-rework]'));
    ok('5.1: it can be undone', (await A('select rework_qty q from public.report_work where report_id = $1', [rw2.id]))[0].q === null);
    await page.click('[data-rework]'); await page.waitForSelector('.rwpick'); await page.click('.rwlist [data-of=""]'); await page.waitForSelector('#rwQty'); await page.click('#rwSave'); await page.waitForFunction(() => !document.querySelector('#rwQty') && document.querySelector('.modal .rwbox'));
    ok('5.1: work from before the app can be redone too', (await text(page, '.rwbox')).includes('Older work'));
    await page.click('.modal [data-close]'); await page.evaluate(() => setLang('ur')); await page.waitForTimeout(300); await page.evaluate((id) => openReport(id), rw2.id); await page.waitForSelector('.modal .rwbox'); await fits(page, 'a report with rework in Urdu'); await shot(page, '74-rework-urdu');
    await page.evaluate(() => setLang('en')); await page.waitForTimeout(300);
    await ctx.close();

    // ---------------------------------------------------- build 5.2: the dashboard, the split of man-hours, the warning
    const sh = (await A("select id from public.activities where key = 'shuttering' and site_id is null"))[0].id;
    await A('delete from public.activity_plans where site_id = $1 and activity_id = $2', [site, sh]);
    await A('insert into public.activity_plans (site_id, activity_id, planned_qty) values ($1, $2, 100000)', [site, sh]);
    await A('select private.check_over_plan($1, array[$2]::uuid[])', [site, sh]);
    const near = (await A('select * from private.split_plan($1, array(select id from public.locations where site_id = $1), $2, null, false) where location_id is null', [site, sh]))[0];
    await A('update public.activity_plans set planned_qty = $3 where site_id = $1 and activity_id = $2', [site, sh, Math.ceil(+near.good * 1.5)]);
    await A('select private.check_over_plan($1, array[$2]::uuid[])', [site, sh]);
    ({ page, ctx } = await newPage()); await page.setViewportSize({ width: 1366, height: 860 });
    await signIn(page, 'p900'); await page.waitForSelector('nav:visible [data-v=dash]'); await page.click('nav:visible [data-v=dash]');
    await page.waitForSelector('#bdProg'); const card = '#bdProg [data-act="' + sh + '"]';
    ok('5.2: the PM is warned that an activity is heading over its planned hours', (await text(page, card + ' .bd-warn')).includes('man-hours'), await text(page, card));
    ok('5.2: the extra hours are split into rework, waiting and slower or faster', /rework/i.test(await text(page, card + ' .bd-dl')) && /waiting/i.test(await text(page, card + ' .bd-dl')) && /(slower|faster)/i.test(await text(page, card + ' .bd-dl')));
    await page.click('#bdR_month'); await page.waitForSelector('#bdReps .bd-rep'); await page.waitForTimeout(500); await shot(page, '80-board-month');
    await page.evaluate(() => { window.scrollTo(0, 900); document.querySelector('#bdTitle').dataset.same = '1'; });
    const y0 = await page.evaluate(() => scrollY); await page.evaluate(() => renderBoard(true)); await page.waitForTimeout(300);
    ok('5.2: new figures come in without moving the page', (await page.evaluate(() => scrollY)) === y0 && (await page.getAttribute('#bdTitle', 'data-same')) === '1' && !!(await page.$('#bdReps .bd-rep')));
    await page.evaluate(() => scrollTo(0, 0)); await page.click('#bellBtn'); await page.waitForSelector('.notes [data-k=over_plan]');
    ok('5.2: the alert is in the bell, in hours', /⚠️.*man-hours/.test(await text(page, '.notes [data-k=over_plan]')) && !/AED/.test(await text(page, '.notes [data-k=over_plan]'))); await shot(page, '81-board-alert');
    await page.click('.notes [data-k=over_plan]'); await page.waitForSelector('#bdProg');
    await page.selectOption('#fAg', { index: 1 }); await page.waitForFunction(() => document.querySelector('#bdClear') && !document.querySelector('#dashBody .skel'));
    ok('5.2: picking a contractor keeps a clear button', await page.isVisible('#bdClear')); await page.click('#bdClear'); await page.waitForFunction(() => !document.querySelector('#dashBody .skel'));
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(200); await fits(page, 'the dashboard with a warning'); await shot(page, '82-board-phone');
    for(const l of ['ur', 'hi', 'ar']){ await page.evaluate((x) => setLang(x), l); await page.waitForSelector('#bdProg'); await page.waitForTimeout(400); await fits(page, 'the dashboard in ' + l); await shot(page, '83-board-' + l); }
    await page.evaluate(() => setLang('en')); await ctx.close();
    await A("delete from public.activity_plans where site_id = $1 and activity_id in (select id from public.activities where key ilike '%kerb%' or labels->>'en' = 'Kerb stones')", [site]);
    // build 5.5: folded parts, figures that lead somewhere, the plan window, the company's own limits, the uploaded logo
    ({ page, ctx } = await newPage(true)); await page.setViewportSize({ width: 1366, height: 860 });
    await signIn(page, 'p900'); await page.waitForSelector('nav:visible [data-v=dash]'); await page.click('nav:visible [data-v=dash]'); await page.click('#bdR_ptd');
    await page.waitForSelector('#bdReps .bd-rep', { state: 'attached' }); await page.waitForTimeout(400);
    const folded = () => page.$$eval('#dashBody > .card[data-fold], #dashBody > .bd-two > .card', (a) => a.filter((c) => !c.classList.contains('shut')).map((c) => c.id));
    ok('5.5: only the main figures and what needs attention are open', JSON.stringify(await folded()) === '["bdAtt"]' && await page.isVisible('#bdEff'), JSON.stringify(await folded())); await shot(page, '90-board-folded');
    ok('5.5: every folded title says what is inside', await page.$$eval('#dashBody .card[data-fold]>h2', (a) => a.filter((h) => h.id !== 'x' && !h.querySelector('small')).map((h) => h.textContent)).then((a) => a.length <= 1));
    await page.click('.bd-figs .kpi:nth-child(2)'); ok('5.5: pressing Workers opens the workers by trade', await page.isVisible('#bdTrades .bd-bar'));
    await page.click('#bdPlacesBox > h2'); await page.reload(); await page.waitForSelector('nav:visible [data-v=dash]'); await page.click('nav:visible [data-v=dash]'); await page.waitForSelector('#bdProg');
    await page.click('#bdR_ptd'); await page.waitForSelector('#bdPlaces', { state: 'attached' }); await page.waitForTimeout(400);
    ok('5.5: what a person opened stays open the next time', await page.isVisible('#bdPlaces') && !(await page.isVisible('#dActs .bd-t')));
    await page.emulateMedia({ media: 'print' }); ok('5.5: a print has the folded parts too', await page.isVisible('#dActs .bd-t') && await page.isVisible('#dIdle') && await page.isVisible('#bdReps .bd-rep')); await shot(page, '91-board-print'); await page.emulateMedia({ media: 'screen' });
    await page.click('[data-foldall]'); ok('5.5: one button opens everything', await page.isVisible('#dActs .bd-t') && await page.isVisible('#bdReps .bd-rep')); await page.waitForTimeout(200); await shot(page, '92-board-open');
    ok('5.5: planned works come first, the others wait under "Not planned yet"', (await text(page, '#bdProg > h2')).includes('Planned works') && !!(await page.$('#bdProg > .bd-acts [data-act="' + sh + '"]')) && (await text(page, '#bdProg .bd-none-box')).includes('Not planned yet'));
    ok('5.5: who may not set the plan is not offered the button', !(await page.$('#bdProg [data-setplan="' + sh + '"]')) || await page.evaluate(() => canSetPlans()));
    if(await page.evaluate(() => canSetPlans())){
      const other = await page.$eval('#bdProg .bd-none-box [data-act]', (e) => e.dataset.act);
      if(await page.$('#bdProg .bd-none-box.shut')) await page.click('#bdProg .bd-none-box > .fh');
      await page.click('#bdProg [data-setplan="' + other + '"]'); await page.waitForSelector('#pfQty'); await page.fill('#pfQty', '12*100'); await shot(page, '93-plan-window'); await page.click('#pfSave');
      await page.waitForSelector('#bdProg > .bd-acts [data-act="' + other + '"]', { state: 'attached' });
      const saved = (await A('select planned_qty::float q from public.activity_plans where site_id = $1 and activity_id = $2 and location_id is null', [site, other]))[0];
      ok('5.5: a plan typed from the dashboard is saved and the activity moves up', saved && saved.q === 1200, JSON.stringify(saved));
      await A('delete from public.activity_plans where site_id = $1 and activity_id = $2', [site, other]);
    }
    ok('5.5: only the main admin can change the limits', !(await page.$('[data-limits]')));
    await page.setViewportSize({ width: 390, height: 844 }); await page.click('[data-foldall]'); await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(200); await shot(page, '94-board-folded-phone'); await fits(page, 'the folded dashboard'); await ctx.close();
    ({ page, ctx } = await newPage(true)); await page.setViewportSize({ width: 1366, height: 860 }); await signIn(page, 'abdul@example.com'); await page.waitForSelector('nav:visible [data-v=dash]'); await page.click('nav:visible [data-v=dash]');
    await page.waitForSelector('[data-limits]'); await page.click('[data-limits]'); await page.fill('#lim1', '95'); await page.click('#limSave');
    ok('5.5: limits in the wrong order are refused', (await text(page, '#limErr')).length > 10); await shot(page, '95-limits');
    await page.fill('#lim0', '100'); await page.fill('#lim1', '98'); await page.fill('#lim2', '97'); await page.click('#limSave'); await page.waitForFunction(() => /100%\+/.test((document.querySelector('.ekey') || {}).textContent || ''));
    ok('5.5: the company\'s own limits change the colours and the key', await page.evaluate(() => effClass(0.99) === 'b-good' && effClass(0.96) === 'b-bad' && effClass(1) === 'b-great') && /98–99%/.test(await text(page, '.ekey')));
    await page.evaluate(() => go('reg')); await page.waitForSelector('#rBody tr[data-id]', { state: 'attached' }); ok('5.5: the reports list shows the same key', /98–99%/.test(await text(page, '.ekey'))); await shot(page, '96-reports');
    await A("update public.app_settings set eff_limits = '{90,80,70}'");
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
    await A('update public.app_settings set logo = $1', [png]); await page.reload(); await page.waitForSelector('#hLogo:visible');
    ok('5.5: the uploaded logo is the one on the screen and on the printed page', (await page.getAttribute('#hLogo', 'src')) === png && !(await page.isVisible('#hLogo + .logo-t')) && (await page.evaluate(() => printHead('x'))).includes(png)); await A('update public.app_settings set logo = null'); await ctx.close();
    await A("update public.role_permissions set allowed = false where site_id = $1 and role = 'project_manager' and perm = 'see_split'", [site]);
    ({ page, ctx } = await newPage()); await signIn(page, 'p900'); await page.waitForSelector('nav:visible [data-v=dash]'); await page.click('nav:visible [data-v=dash]'); await page.waitForSelector('#bdProg');
    ok('5.2: with the tick off the split and the warning are gone, the progress stays', !(await page.$('#bdProg .bd-dl')) && !(await page.$('.bd-warn')) && !!(await page.$(card))); await ctx.close();
    await A("update public.role_permissions set allowed = true where site_id = $1 and role = 'project_manager' and perm = 'see_split'", [site]);
    ({ page, ctx } = await newPage()); await signIn(page, 'm300'); await page.waitForSelector('nav:visible [data-v=dash]'); await page.click('nav:visible [data-v=dash]'); await page.waitForSelector('#dGoing .bd-dl');
    ok('5.2: the construction manager sees the split for his towers, no cost of the extra hours', !/AED/.test(await text(page, '#dGoing'))); await fits(page, 'the location dashboard with the split'); await shot(page, '84-board-cm'); await ctx.close();
    ({ page, ctx } = await newPage()); await signIn(page, 'abdul@example.com'); await page.waitForSelector('nav:visible [data-v=more]'); await page.click('nav:visible [data-v=more]'); await page.click('[data-go=admin]');
    await page.click('#aTabs [data-tab=settings]'); await page.waitForSelector('#ssOver', { state: 'attached' }); await page.evaluate(() => { for(let d = document.querySelector('#ssOver').closest('details'); d; d = d.parentElement.closest('details')) d.open = true; });
    ok('5.2: the admin sets the percentage', (await page.inputValue('#ssOver')) === '10'); await fits(page, 'site settings'); await shot(page, '85-board-setting');
    // ---------------------------------------------------- build 5.3: figures and open screens keep themselves up to date
    ({ page, ctx } = await newPage());
    await signIn(page, 'f500'); await page.waitForFunction(() => state.data && state.data.activities); await page.click('nav:visible [data-v=new]'); await page.waitForSelector('#eAddTrade');
    {
      const tid = await page.evaluate(() => ['mason', 'carpenter'].map((k) => state.data.trades.find((x) => x.key === k).id)), [m, c] = tid;
      const crew = async (id, n) => { if(!(await page.$('#eTrades [data-trade="' + id + '"]'))) await page.selectOption('#eAddTrade', id); await page.fill('#eTrades [data-trade="' + id + '"] input', String(n)); };
      const fig = () => page.evaluate(() => { const x = calcEntry(entry); return [x.bookMh, Math.round(x.workMh * 10) / 10, x.idleMh, x.gap].join(' '); });
      const val = (s) => page.$eval(s, (i) => i.value), crewText = () => text(page, '#eCrew');
      await page.evaluate(() => { entry.labour = {}; entry.work = []; entry.idle = []; entry.late = []; store.del('wf-trades:' + state.me.id + ':' + state.siteId); renderEntry(); });
      await page.fill('#eNh', '10'); await page.fill('#eOt', '0'); await crew(m, 10); await page.click('#eAddWork');
      await page.click('#eAddIdle'); await page.waitForSelector('.tiles .tile'); await page.click('.tiles .tile'); await page.fill('.idle-line [data-k=hours]', '10');
      await page.fill('#eWork [data-k=workers]', '8'); await page.fill('.idle-line [data-it]', '2');
      ok('5.3: 8 working and 2 idle all day is everyone accounted for', await fig() === '100 80 20 0' && (await page.$('.crew-good')) !== null, await fig() + ' ' + await crewText());
      const sent = await page.evaluate(async (l) => { const p = Object.assign(entryPayload(entry), { location_id: l, floor: 'AU1', signature: 'data:image/png;base64,' + 'iVBORw0KGgo'.repeat(40), attachments: 1, remarks: 'Auto figures' });
        p.work[0].activity_id = state.data.activities[0].id; p.work[0].quantity = 5; p.client_id = '10000000-1000-4000-8000-100000000000'.replace(/[01]/g, () => Math.floor(Math.random() * 10));
        const r = await rpc('save_report', { p }).catch((x) => { throw new Error(x.message); }), d = await rpc('get_report', { p_report: r.id }); return JSON.stringify({ gaps: r.gaps, h: +d.work[0].hours, w: d.work[0].workers }); }, loc.TB).catch((x) => x.message);
      ok('5.3: the database agrees: nothing missing, 8 workers at 10 hours', /"gaps":(\[\]|null)/.test(sent) && /"h":10,"w":8/.test(sent), sent);
      await crew(m, 12);
      ok('5.3: a bigger crew shows the extra people at once', await fig() === '120 80 20 20' && (await crewText()).includes('20 man-hours are not'), await fig());
      await crew(m, 10);
      ok('5.3: and back again', await fig() === '100 80 20 0', await fig());
      await page.fill('#eTrades [data-trade="' + m + '"] input', ''); await page.keyboard.type('10');
      ok('5.3: clearing the crew box to type a new number keeps what was typed below', await fig() === '100 80 20 0' && await val('#eWork [data-k=workers]') === '8' && await val('.idle-line [data-it]') === '2', await fig());
      await page.fill('#eWork [data-k=workers]', '15'); await page.click('#eRem'); await page.waitForTimeout(50);
      ok('5.3: more than the crew is corrected in the box when you leave it', await val('#eWork [data-k=workers]') === '10', await val('#eWork [data-k=workers]'));
      await page.fill('#eWork [data-k=workers]', '10'); await crew(m, 12);
      ok('5.3: a line that has the whole crew keeps following it', await val('#eWork [data-k=workers]') === '12', await val('#eWork [data-k=workers]'));
      await crew(m, 10); await page.fill('#eNh', '8');
      ok('5.3: changing the day\'s hours updates the check at once', (await fig()).startsWith('80 ') && (await crewText()).includes('80'), await fig());
      await page.fill('#eNh', '10'); await crew(c, 4); await page.click('#eRem');
      await page.check('.idle-line [data-itick="' + c + '"]'); await page.fill('.idle-line [data-it="' + c + '"]', '1');
      const two = await fig(); await page.fill('#eTrades [data-trade="' + c + '"] input', ''); await page.keyboard.type('4'); await page.click('#eRem');
      ok('5.3: with two trades the idle ticks and numbers survive retyping the crew', await fig() === two && await page.isChecked('.idle-line [data-itick="' + c + '"]') && await val('.idle-line [data-it="' + c + '"]') === '1', two + ' / ' + await fig());
      await page.fill('.idle-line [data-k=hours]', '5'); const h5 = await fig(); await page.fill('.idle-line [data-k=hours]', '2');
      ok('5.3: changing the idle hours updates the check at once', h5 !== await fig() && (await fig()).endsWith(' 0'), h5 + ' / ' + await fig());
      await page.click('#eLateBox summary'); await page.selectOption('#eLate select', c); await page.fill('#eLate [data-k=workers]', '2'); await page.fill('#eLate [data-k=hours]', '2');
      ok('5.3: people who stayed longer are added to the check', await fig() === '144 138 6 0', await fig());
      await page.click('[data-rmtrade="' + c + '"]');
      ok('5.3: taking a trade off takes its idle and extra time off too', (await fig()).startsWith('100 ') && (await fig()).endsWith(' 0') && !(await page.evaluate((x) => JSON.stringify([entry.late, entry.idle, entry.work]).includes(x), c)), await fig());
      // a report opened again follows its crew
      const back = await page.evaluate((x) => { const e = { labour: { [x]: 5 }, normal_hours: 10, ot_hours: 0, v46: true, checkAutoHours: true, late: [], idle: [], equipment: [], work: [{ activity_id: 'a', hours: 10, workers: 5, trades: { [x]: 5 }, mt: { [x]: true }, mH: true }] };
        autoFill(e); e.labour[x] = 7; const g = calcEntry((autoFill(e), e)); return [e.work[0].workers, g.gap].join(' '); }, m);
      ok('5.3: correcting the crew of a sent report updates its work line', back === '7 0', back);
      // today's targets follow the place
      const act = await page.evaluate(() => state.data.activities[0].id);
      await A("insert into public.user_locations select id, $1 from public.profiles where login_id = 'f500' on conflict do nothing", [loc.TA]);
      await A("delete from public.targets where site_id = $1", [site]);
      await A("insert into public.targets (site_id, activity_id, location_id, period, quantity, days, start_date) values ($1, $2, $3, 'day', 77, '{1,2,3,4,5,6,7}', current_date - 1)", [site, act, loc.TA]);
      await page.evaluate(async () => { await loadSite(); renderEntry(); });
      await page.selectOption('#eLoc', loc.TB); await page.waitForTimeout(300); const tb = await text(page, '#eTargets');
      await page.selectOption('#eLoc', loc.TA); await page.waitForFunction(() => document.querySelector('#eTargets').textContent.includes('77'), null, { timeout: 4000 }).catch(() => {});
      ok('5.3: today\'s targets follow the place chosen on the form', !tb.includes('77') && (await text(page, '#eTargets')).includes('77'), tb + ' / ' + await text(page, '#eTargets'));
      await page.evaluate(() => { dropDraft(entry); entry = null; });
    }
    {
      // someone else sends a report while a screen is open
      const boss = await newPage(), b = boss.page, soon = () => b.evaluate(() => { live.last = 0; });
      await signIn(b, 'm300'); await b.waitForFunction(() => state.data && state.data.activities);
      await b.evaluate(() => go('dash')); await b.waitForSelector('#dashBody .kpis'); await b.waitForTimeout(600);
      const kpi = () => b.$eval('#dashBody .kpi:nth-child(2) b', (x) => +x.textContent.replace(/,/g, ''));
      const before = await kpi(); await b.evaluate(() => { scrollTo(0, 500); new MutationObserver((l) => l.forEach((x) => { if(x.addedNodes.length && document.querySelector('#view')) window.__draws = (window.__draws || 0) + 1; })).observe(document.querySelector('#view'), { childList: true }); });
      await b.waitForTimeout(400); await b.evaluate(() => { window.__y = scrollY; });
      await soon(); await b.waitForTimeout(4500);
      ok('5.3: nothing new, nothing is redrawn', !(await b.evaluate(() => window.__draws)));
      await b.evaluate(() => { window.__grey = 0; const f = () => { if(document.querySelector('#view .skel')) window.__grey++; requestAnimationFrame(f); }; f(); });
      await rwSend(5, 0, 6); await soon();
      await b.waitForFunction((n) => +document.querySelector('#dashBody .kpi:nth-child(2) b').textContent.replace(/,/g, '') === n, before + 6, { timeout: 9000 }).catch(() => {});
      ok('5.3: the open dashboard takes in a new report by itself', await kpi() === before + 6, before + ' > ' + await kpi());
      ok('5.3: without a flash of the grey loading boxes', !(await b.evaluate(() => window.__grey)), String(await b.evaluate(() => window.__grey)));
      ok('5.3: and stays where it was scrolled to', await b.evaluate(() => Math.abs(scrollY - window.__y) < 3), await b.evaluate(() => scrollY + ' ' + window.__y));
      await b.evaluate(() => { scrollTo(0, 0); go('reg'); }); await b.waitForSelector('#rBody tr[data-id]'); const rows = await text(b, '#rCount');
      await b.focus('#rSearch'); await rwSend(5, 0, 3); await soon(); await b.waitForTimeout(4500);
      ok('5.3: a screen waits while someone is typing on it', await text(b, '#rCount') === rows);
      await b.evaluate(() => document.activeElement.blur()); await b.waitForFunction((x) => document.querySelector('#rCount').textContent !== x, rows, { timeout: 9000 }).catch(() => {});
      ok('5.3: the register takes in the new report once they are done', await text(b, '#rCount') !== rows, rows);
      await b.evaluate(() => go('home')); await b.waitForSelector('#hTiles .htile'); await b.waitForTimeout(500); const tiles = await text(b, '#hTiles');
      await rwSend(5, 0, 2); await soon(); await b.waitForFunction((x) => document.querySelector('#hTiles .htile') && document.querySelector('#hTiles').textContent !== x, tiles, { timeout: 9000 }).catch(() => {});
      ok('5.3: the counts on Home update by themselves', await text(b, '#hTiles') !== tiles, tiles);
      const pm = await newPage(), q = pm.page; await signIn(q, 'p900'); await q.waitForFunction(() => state.data && state.data.activities);
      await q.evaluate(() => go('exec')); await q.waitForSelector('#bdR_today'); await q.click('#bdR_today'); await q.waitForFunction(() => document.querySelector('#bdPlaces') && !document.querySelector('#dashBody .skel')); await q.waitForTimeout(400);
      const board = await text(q, '#dashBody'); await rwSend(5, 0, 4); await q.evaluate(() => { live.last = 0; });
      await q.waitForFunction((x) => document.querySelector('#dashBody').textContent !== x, board, { timeout: 9000 }).catch(() => {});
      ok('5.3: the project manager\'s dashboard takes in a new report by itself', await text(q, '#dashBody') !== board);
      await q.evaluate(() => { window.__draws = 0; new MutationObserver(() => window.__draws++).observe(document.querySelector('#dashBody'), { childList: true }); live.last = 0; }); await q.waitForTimeout(4500);
      ok('5.3: and is then left alone', !(await q.evaluate(() => window.__draws))); await pm.ctx.close();
      // a new norm reaches a form that is already open
      await A("update public.sites set name = name || ' X' where id = $1", [site]).catch(() => {});
      await page.evaluate(() => go('new')); await page.waitForSelector('#eLoc'); await page.selectOption('#eLoc', loc.TB);
      await A("update public.locations set name = 'Tower B renamed' where id = $1", [loc.TB]); await page.evaluate(() => { document.activeElement.blur(); live.siteLast = 0; });
      await page.waitForFunction(() => /renamed/.test(document.querySelector('#eLoc').textContent), null, { timeout: 9000 }).catch(() => {});
      ok('5.3: lists changed by an admin reach a form that is open, with its answers kept', (await text(page, '#eLoc')).includes('Tower B renamed') && await page.$eval('#eLoc', (x) => x.value) === loc.TB);
      await boss.ctx.close();
    }
    await ctx.close();
    // the plant crew's hours follow the machine's
    ({ page, ctx } = await newPage());
    await signIn(page, 's800'); await page.waitForFunction(() => state.data); await page.evaluate(() => { plantState.tab = 'today'; go('plant'); });
    await page.waitForSelector('[data-log]'); await page.click('[data-log]'); await page.fill('#plW', '8');
    await page.selectOption('#plAddCrew', { index: 1 }); await page.fill('#plW', '6'); await page.fill('#plI', '3');
    ok('5.3: the plant crew\'s hours follow the machine\'s hours', await page.$eval('#plCrew [data-k=hours]', (i) => i.value) === '9');
    await page.fill('#plCrew [data-k=hours]', '7'); await page.fill('#plI', '4');
    ok('5.3: until they are typed', await page.$eval('#plCrew [data-k=hours]', (i) => i.value) === '7');
    await ctx.close();

    // ---------------------------------------------------- build 5.6: norms by crew and day
    ({ page, ctx } = await newPage());
    await signIn(page, 'abdul@example.com'); await page.waitForFunction(() => state.data && state.data.activities);
    await page.evaluate(() => go('norms')); await page.waitForSelector('#nAdd'); await page.waitForSelector('.nc-h');
    await page.click('#nAdd'); await page.waitForSelector('#aaEn'); await page.fill('#aaEn', 'Wall blocks'); await page.selectOption('#aaUnit', '__own');
    await page.fill('.modal [data-n=unit]', 'blocks'); await page.selectOption('.modal .nc-line:nth-of-type(1) [data-n=trade]', { label: 'Mason' });
    if((await page.$$('.modal .nc-line')).length < 2) await page.click('.modal [data-n=add]');
    await page.click('.modal .nc-line:nth-of-type(2) [data-n=more]'); await page.fill('.modal [data-n=h]', '10'); await page.fill('.modal [data-n=q]', '20');
    ok('5.6: 1 mason + 2 helpers, 10 hours, 20 blocks', (await text(page, '.modal .nc-res')).includes('1 mason + 2 helpers should finish 20 blocks in 10 hours') && (await text(page, '.modal .nc-res')).includes('1.5 man-hours per block'), await text(page, '.modal .nc-res'));
    await shot(page, '80-norm-add'); await fits(page, 'add an activity with its crew');
    await page.click('#aaSave'); await page.waitForFunction(() => document.querySelector('#nBody').textContent.includes('Wall blocks'));
    const wb = (await A("select a.id, a.unit, round(n.rate, 4) rate, n.quantity, jsonb_array_length(n.crew) c from public.activities a join public.activity_norms n on n.activity_id = a.id where a.labels->>'en' = 'Wall blocks'"))[0];
    ok('5.6: the crew, the quantity and the company\'s own unit are saved', wb && wb.unit === 'blocks' && +wb.rate === 0.6667 && +wb.quantity === 20 && wb.c === 2, JSON.stringify(wb));
    const W = (sel) => '#nBody [data-a="' + wb.id + '"] ' + sel;
    await shot(page, '81-norms-phone'); await fits(page, 'norms, all closed');
    await page.click(W('.nc-h')); await page.waitForSelector(W('.nc-b'));
    ok('5.6: a saved norm opens as it was entered', (await page.inputValue(W('[data-n=q]'))) === '20' && (await page.$$(W('.nc-line'))).length === 2);
    await page.click(W('[data-n=add]')); await page.selectOption(W('.nc-line:nth-of-type(3) [data-n=trade]'), '__own'); await page.fill(W('.nc-line:nth-of-type(3) [data-n=name]'), 'Block carrier');
    await page.fill(W('[data-n=q]'), '');
    ok('5.6: a norm that is not complete cannot be saved', await page.$eval(W('[data-act=propose]'), (x) => x.disabled));
    await page.fill(W('[data-n=q]'), '30'); await page.fill(W('[data-k=name]'), 'Block walls'); await shot(page, '82-norm-open-phone'); await fits(page, 'an open norm with a new trade');
    await page.click(W('[data-act=propose]')); await page.waitForFunction(() => document.querySelector('#nBody').textContent.includes('Block walls') && !document.querySelector('.nc-b'));
    ok('5.6: a new trade and a new name are saved with it', (await A("select count(*)::int n from public.trades where labels->>'en' = 'Block carrier'"))[0].n === 1);
    await page.click('#nBody .nc:nth-child(2) .nc-h'); await page.click('#nBody .nc:nth-child(3) .nc-h');
    ok('5.6: only one activity is open at a time', (await page.$$('.nc-b')).length === 1);
    await page.click('#nBody .nc:nth-child(3) .nc-h'); ok('5.6: a second tap folds it away', !(await page.$('.nc-b')));
    await page.click(W('.nc-h')); await page.click(W('[data-act=off]')); await page.click('#cOk'); await page.waitForSelector('[data-back="' + wb.id + '"]', { state: 'attached' });
    ok('5.6: an activity can be taken off the lists', !(await page.$(W('.nc-h'))));
    await page.click('#nBody details.sg > summary'); await page.click('[data-back="' + wb.id + '"]'); await page.waitForSelector(W('.nc-h')); ok('5.6: and brought back', true);
    // the norm of a carpenter's work: 1 carpenter + 2 helpers; the report had carpenters only
    const mix = await page.evaluate(async (l) => { const T = (k) => state.data.trades.find((x) => x.key === k).id, a = state.data.activities.find((x) => x.key === 'shuttering');
      await rpc('propose_norm', { p_site: state.siteId, p: { activity_id: a.id, crew: [{ trade_id: T('carpenter'), workers: 1 }, { trade_id: T('helper'), workers: 2 }], hours: 10, quantity: 30, from: addDays(todayStr(), -20) } });
      const send = async (n, floor) => (await rpc('save_report', { p: { client_id: '10000000-1000-4000-8000-100000000000'.replace(/[01]/g, () => Math.floor(Math.random() * 10)), report_date: addDays(todayStr(), -1), shift: 'day', location_id: l, floor, signature: 'data:image/png;base64,' + 'iVBORw0KGgo'.repeat(40), normal_hours: 8, ot_hours: 0,
        labour: n.map(([k, w]) => ({ trade_id: T(k), workers: w })), work: [{ activity_id: a.id, quantity: 20, workers: n.reduce((x, y) => x + y[1], 0), hours: 8, trades: n.map(([k, w]) => ({ trade_id: T(k), workers: w })) }], idle: [], attachments: 1, remarks: 'Mix test' } })).id;
      return { other: await send([['carpenter', 2], ['helper', 2]], 'MX1'), same: await send([['carpenter', 2], ['helper', 4]], 'MX2') }; }, loc.TB);
    await page.evaluate((id) => openReport(id), mix.other); await page.waitForSelector('.nc-mix');
    ok('5.6: a different mix is folded under the work', !(await page.$('.nc-mix[open]'))); await page.click('.nc-mix > summary');
    ok('5.6: both crews stand side by side', /1 \S+ \+ 2 helpers/.test(await text(page, '.nc-mix')) && /2 \S+ \+ 2 helpers/.test(await text(page, '.nc-mix')), await text(page, '.nc-mix')); await shot(page, '83-report-mix'); await fits(page, 'report with two crews');
    await page.click('.modal [data-close]'); await page.evaluate((id) => openReport(id), mix.same); await page.waitForSelector('.signoffs');
    ok('5.6: a bigger crew of the same mix says nothing', !(await page.$('.nc-mix')));
    await page.click('.modal [data-close]');
    for(const l of ['ur', 'hi', 'ar']){ await page.evaluate((x) => { setLang(x); go('norms'); }, l).catch(() => {}); await page.waitForSelector('.nc-h'); await page.click('#nBody .nc:nth-child(2) .nc-h'); await page.waitForSelector('.nc-b'); await shot(page, '84-norms-' + l); await fits(page, 'norms in ' + l); }
    await page.evaluate(() => setLang('en')).catch(() => {});
    await page.setViewportSize({ width: 1280, height: 900 }); await page.evaluate(() => go('norms')); await page.waitForSelector('.nc-h'); await shot(page, '85-norms-computer');
    await page.click(W('.nc-h')); await page.waitForSelector(W('.nc-b')); await shot(page, '86-norm-open-computer');
    await ctx.close();
    ({ page, ctx } = await newPage()); await signIn(page, 'f500'); await page.waitForFunction(() => state.data && state.data.activities);
    await page.evaluate((id) => openReport(id), mix.other); await page.waitForSelector('.signoffs');
    ok('5.6: a foreman sees no norm in the report', !(await page.$('.nc-mix'))); await ctx.close();

    // build 5.4: the main admin cleans the site; it empties the site, so it stays last
    ({ page, ctx } = await newPage());
    const wf = (await A("select id from public.sites where code = 'WF'"))[0].id, setupNow = async () => JSON.stringify((await A('select (select count(*)::int from public.locations) l, (select count(*)::int from public.profiles) p, (select count(*)::int from public.activity_norms) n, (select count(*)::int from public.activity_plans) q, (select count(*)::int from public.machines) m'))[0]);
    const setupWas = await setupNow(), someone = (await A('select id from public.reports where site_id = $1 limit 1', [wf]))[0].id;
    await A("insert into storage.objects (bucket_id, name) values ('report-photos', $1)", [wf + '/' + someone + '/' + someone + '.jpg']);
    await signIn(page, 'abdul@example.com'); await page.evaluate((id) => { state.siteId = id; adminTab = 'bin'; }, wf);
    await page.click('nav:visible [data-v=more]'); await page.click('[data-go=admin]'); await page.click('#aTabs [data-tab=bin]'); await page.waitForSelector('#cuCheck');
    await page.click('#cuMode [data-m=all]'); await page.click('#cuCheck'); await page.waitForSelector('#cuGo');
    ok('5.4: the count names plant, QS and files, and says what stays', /plant reports/.test(await text(page, '#cuCount')) && /photo and document files/.test(await text(page, '#cuCount')) && /These stay: people, locations/.test(await text(page, '#cuCount')));
    await page.check('#cuPlant'); ok('5.4: changing a tick asks for a new count', !(await page.$('#cuGo')));
    await page.click('#cuCheck'); await page.waitForSelector('#cuGo'); await fits(page, 'the clean-up card'); await page.locator('#cu').scrollIntoViewIfNeeded(); await shot(page, '70-cleanup-phone');
    await page.click('#cuGo'); await page.fill('#cpPw', 'password1'); await page.click('#cpOk');
    await page.waitForFunction(() => !document.querySelector('#cuGo') && document.querySelector('#cuCheck') && !document.querySelector('#cpPw')); await page.waitForTimeout(500);
    const leftNow = (await A("select (select count(*)::int from public.reports where site_id = $1) r, (select count(*)::int from public.plant_logs where site_id = $1) l, (select count(*)::int from storage.objects where name like $1::text || '/%') f", [wf]))[0];
    ok('5.4: reports, machine logs and photo files are gone', !leftNow.r && !leftNow.l && !leftNow.f, JSON.stringify(leftNow));
    ok('5.4: people, locations, norms, plans and machines are as before', (await setupNow()) === setupWas);
    await page.evaluate(() => go('home')); await page.waitForTimeout(600); await shot(page, '71-home-after-cleanup');
    await ctx.close();
  }catch(e){ fail++; console.log('FAIL the run stopped: ' + e.message.split('\n').slice(0, 3).join(' ')); try{ const ps = browser.contexts().flatMap((c) => c.pages()); if(ps.length && shots) await ps[ps.length - 1].screenshot({ path: path.join(shots, 'zz-failed.png'), fullPage: true }); }catch(x){} }
  ok('no script errors in the browser', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close(); await bridge.pool.end();
  console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();
