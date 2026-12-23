// Checks a real self-hosted server from a browser, start to finish, with nothing faked:
//   ADDRESS=https://localhost LOGIN=you@example.com PASSWORD=... node tests/server_smoke.js fill|check
// "fill" adds a small test site with a report, a photo and a file. "check" signs in and finds them again
// (run it after a move or a restore). Use it on a test server only: it leaves the test site behind.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { ADDRESS = 'https://localhost', LOGIN, PASSWORD, SHOTS } = process.env;
const mode = process.argv[2] || 'check';
let bad = 0;
const ok = (name, pass, more) => { console.log((pass ? 'ok   ' : 'FAIL ') + name + (pass || !more ? '' : ' :: ' + more)); if(!pass) bad++; };

(async () => {
  const browser = await chromium.launch({ args: ['--ignore-certificate-errors'] });   // a test server signs its own certificate
  const errors = [];
  async function open(login, pw){
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: true, serviceWorkers: 'allow' });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(ADDRESS + '/'); await page.waitForSelector('#authLogin');
    await page.fill('#authLogin', login); await page.fill('#authPw', pw); await page.click('#authBtn');
    await page.waitForFunction(() => { const a = document.querySelector('#app'); return a && !a.hidden && (typeof state !== 'undefined') && !!state.me; }, null, { timeout: 15000 });
    return { ctx, page };
  }
  const call = (page, fn, args) => page.evaluate(async ([f, a]) => { const { data, error } = await sb.rpc(f, a); if(error) throw new Error(f + ': ' + error.message); return data; }, [fn, args || {}]);

  const boss = await open(LOGIN, PASSWORD); ok('the main admin signs in', true);
  if(mode === 'fill'){
    const site = await call(boss.page, 'admin_create_site', { p_code: 'SMOKE', p_name: 'Smoke test site' });
    const loc = await call(boss.page, 'admin_save_location', { p_site: site, p: { code: 'TA', name: 'Tower A' } });
    await call(boss.page, 'admin_create_person', { p_site: site, p_login: 'SM100', p_password: 'password1', p_full_name: 'Foreman Test', p_role: 'super_foreman', p_locations: [loc] });
    ok('a site, a place and a foreman are added', true);
  }
  const man = await open('SM100', 'password1'); ok('the foreman signs in with an employee ID', true);
  await man.page.waitForFunction(() => !!state.data, null, { timeout: 15000 });
  if(mode === 'fill'){
    const res = await man.page.evaluate(async () => {
      const d = state.data, day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' });
      const r = await rpc('save_report', { p: { client_id: crypto.randomUUID(), site_id: state.siteId, location_id: d.locations[0].id, report_date: day, shift: 'day', floor: 'L1', normal_hours: 8, ot_hours: 0,
        labour: [{ trade_id: d.trades[0].id, workers: 8 }], work: [{ activity_id: d.activities[0].id, quantity: 100, workers: 8 }], idle: [], attachments: 2, remarks: 'smoke', signature: 'data:image/png;base64,' + 'iVBORw0KGgo'.padEnd(400, 'A') } });
      const c = document.createElement('canvas'); c.width = 320; c.height = 240; const g = c.getContext('2d'); g.fillStyle = '#9c2a3a'; g.fillRect(0, 0, 320, 240);
      await uploadPhotos(r.id, state.siteId, [c.toDataURL('image/jpeg'), { name: 'permit.pdf', type: 'application/pdf', data: 'data:application/pdf;base64,JVBERi0xLjQK' }]);
      return r;
    });
    ok('the foreman sends a report with a photo and a PDF', !!res.id, JSON.stringify(res));
  }
  const site = await man.page.evaluate(() => state.siteId);
  const list = await call(man.page, 'list_reports', { p_site: site, f: {}, p_offset: 0, p_limit: 20 });
  const rows = list.rows || list.reports || list; ok('the report is in the register', rows.length === 1, JSON.stringify(list).slice(0, 300));
  await man.page.evaluate((id) => openReport(id), rows[0].id);
  await man.page.waitForSelector('#dPhotos img', { timeout: 10000 });
  await man.page.waitForFunction(() => document.querySelector('#dPhotos img').complete);
  ok('the photo shows in the report', await man.page.$eval('#dPhotos img', (i) => i.naturalWidth) === 320);
  if(SHOTS) await man.page.screenshot({ path: SHOTS + '/server-' + mode + '.png' });
  const pdf = await man.page.evaluate(async () => { const p = document.querySelector('#dFiles [data-open]').dataset.open;
    const { data } = await sb.storage.from('report-photos').createSignedUrl(p, 60); const r = await fetch(data.signedUrl); return [r.status, r.headers.get('content-type'), data.signedUrl]; });
  ok('the PDF opens with its right type', pdf[0] === 200 && /application\/pdf/.test(pdf[1]), pdf.join(' '));
  ok('files are not public without a signed link', (await man.page.evaluate(async (u) => (await fetch(u.split('?')[0].replace('/sign/', '/public/'))).status, pdf[2])) >= 400);
  // With no signal the app still opens, once it has been opened with signal. (Phones only allow that over https.)
  if(ADDRESS.startsWith('https:')){
    await man.page.evaluate(() => navigator.serviceWorker.ready.then(() => true)); await man.page.reload(); await man.page.waitForTimeout(800);
    await man.ctx.setOffline(true); await man.page.reload(); await man.page.waitForTimeout(800);
    ok('the app opens with no signal', await man.page.$eval('#app', (a) => !a.hidden)); await man.ctx.setOffline(false);
  }
  ok('no script errors', !errors.length, errors.join(' | '));
  await browser.close(); console.log(bad ? bad + ' FAILED' : 'all good'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + e.message); process.exit(1); });
