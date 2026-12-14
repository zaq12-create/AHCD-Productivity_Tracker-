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

  const browser = await chromium.launch();
  const errors = [];
  const state_is_reg = (v) => v === 'reg';
async function newPage(){
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, baseURL: 'http://app.test/' });
    await ctx.route('**/*', async (route) => {
      const u = new URL(route.request().url());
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
  async function signOutUI(page){ await page.click('nav [data-v=more]'); await page.click('#mOut'); await page.waitForSelector('#authLogin'); }
  async function sign(page){
    const pad = await page.$('#sPad'); const b = await pad.boundingBox();
    await page.mouse.move(b.x + 20, b.y + 100); await page.mouse.down();
    for(let i = 1; i <= 12; i++) await page.mouse.move(b.x + 20 + i * 18, b.y + 100 + (i % 2 ? -30 : 30));
    await page.mouse.up();
  }
  const text = (page, sel) => page.$eval(sel, (e) => e.textContent);

  try{
    // ---------------------------------------------------------------- admin
    let { page, ctx } = await newPage();
    await signIn(page, 'abdul@example.com');
    await page.waitForSelector('.kpis');
    ok('main admin signs in with email and sees the dashboard', await page.isVisible('.kpi.hero'));
    const navLabels = await page.$$eval('nav button > span:last-child', (els) => els.map((e) => e.textContent));
    ok('manager sees Dashboard, New report, Reports, More (no Executive by default)', navLabels.join('|') === 'Dashboard|New report|Reports|More', navLabels.join('|'));
    await shot(page, '01-dashboard-empty');
    ok('the company logo shows in the header', (await page.$eval('#hLogo', (i) => i.getAttribute('src'))) === 'logo.png');
    await page.click('nav [data-v=more]'); await page.click('[data-go=admin]');
    await page.waitForSelector('#ssSave');
    ok('admin opens on Site settings', (await text(page, '#aBody')).includes('Logo and project details'));
    await page.fill('#ssProj', 'Al Hamra Waterfront Towers'); await page.fill('#ssCode', '18039'); await page.fill('#ssClient', 'Al Hamra Real Estate');
    await page.click('#aBody details.sg:nth-of-type(2) summary'); await page.fill('#ssPrefix', 'AWF');
    ok('the report number example follows the prefix', (await text(page, '#ssPrefixEg')).includes('AWF-TA-0001'));
    await page.fill('#ssPrefix', '');
    await page.click('#aBody details.sg:nth-of-type(3) summary'); await page.check('#ssPhotos'); await page.uncheck('#ssPhotos');
    await shot(page, '02a-site-settings');
    await page.click('#ssSave');
    await page.waitForFunction(() => document.querySelector('#toast').textContent === 'Saved');
    ok('site settings are saved', (await A("select project_code from public.sites where code = 'WF'"))[0].project_code === '18039');
    await page.click('#aTabs [data-tab=people]');
    await page.waitForSelector('#pAdd');
    ok('admin sees the people list', (await page.$$('#aBody tbody tr')).length === 5);
    await page.click('#pAdd');
    await page.fill('#pfLogin', 'F100'); await page.fill('#pfPw', 'password1'); await page.fill('#pfName', 'Foreman Anil');
    await page.selectOption('#pfRole', 'super_foreman');
    await page.click('#pfLocs [data-l="' + loc.TA + '"]');
    await page.click('#pfSave');
    await page.waitForFunction(() => [...document.querySelectorAll('#aBody tbody td')].some((td) => td.textContent === 'f100'));
    ok('admin adds a foreman with an employee ID and Tower A', true);
    await page.click('#pAdd');
    await page.fill('#pfLogin', 'C101'); await page.fill('#pfPw', 'password1'); await page.fill('#pfName', 'Charge Hand Raju');
    await page.selectOption('#pfRole', 'chargehand'); await page.click('#pfLocs [data-l="' + loc.TA + '"]'); await page.click('#pfSave');
    await page.waitForFunction(() => [...document.querySelectorAll('#aBody tbody td')].some((td) => td.textContent === 'c101'));
    await page.click('#aTabs [data-tab=ticks]'); await page.waitForSelector('.perm-grid');
    ok('the ticks grid shows 10 permissions x 5 roles', (await page.$$('.perm-grid input[type=checkbox]')).length === 50);
    await shot(page, '02-admin-ticks');
    await page.click('#aTabs [data-tab=lists]'); await page.waitForSelector('[data-kind=agencies]');
    await page.click('[data-kind=agencies] [data-new]'); await page.fill('#liName', 'Al Noor Contracting'); await page.click('#liSave');
    await page.waitForFunction(() => (document.querySelector('[data-kind=agencies]') || { textContent: '' }).textContent.includes('Al Noor'));
    ok('admin adds an agency', true);
    await signOutUI(page);

    // --------------------------------------------------------- foreman report
    await signIn(page, 'F100');
    await page.waitForSelector('nav');
    await page.click('nav [data-v=new]'); await page.waitForSelector('#eTrades');
    ok('a foreman with one location has it chosen already, in a dropdown', await page.$eval('#eLoc', (b) => b.tagName === 'SELECT' && b.value !== ''));
    await page.fill('#eFloor', 'L14');
    await page.selectOption('#eAg', { label: 'Al Noor Contracting' });
    const steps = await page.$$('#eTrades [data-trade]');
    await (await steps[0].$('input')).fill('20');                    // carpenters
    for(let i = 0; i < 3; i++) await (await steps[3].$('button[data-d="1"]')).click();   // 3 helpers via +
    await page.click('#eAddWork');
    const shut = (await A("select id from public.activities where key = 'shuttering'"))[0].id;
    await page.selectOption('#eWork select', shut);
    await page.fill('#eWork [data-k=quantity]', '200'); await page.fill('#eWork [data-k=workers]', '16');
    ok('the bar adds up workers and man-hours', (await text(page, '#eSum')).includes('23') && (await text(page, '#eSum')).includes('184'), await text(page, '#eSum'));
    ok('an activity with no norm says Norm pending', (await text(page, '#eWork')).includes('Norm pending'));
    // idle with "Other": a box to type the reason
    await page.click('#eIdle button[data-d="1"]');
    const other = (await A("select id from public.idle_reasons where key = 'other'"))[0].id;
    ok('the reason box is hidden until Other is picked', await page.$eval('#eOtherWrap', (d) => d.hidden));
    await page.selectOption('#eReason', other);
    ok('picking Other opens a box to type the reason', !(await page.$eval('#eOtherWrap', (d) => d.hidden)));
    await page.click('#eSubmit');
    ok('Other with nothing typed is stopped', (await text(page, '#eErr')).includes('type the reason'));
    await page.fill('#eOther', 'Waiting for the hoist');
    // a PDF (a photographed or scanned paper report)
    await page.setInputFiles('#eFileIn', { name: 'delivery note.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test file') });
    await page.waitForSelector('#eFiles .file');
    ok('a PDF can be added to the report', (await text(page, '#eFiles')).includes('delivery note.pdf'));
    await shot(page, '03-new-report');
    await page.click('#eSubmit');
    await page.waitForSelector('#rBody tr[data-id]');
    ok('the report is sent and shows in the register', (await page.$$('#rBody tr[data-id]')).length === 1);
    ok('its status is Submitted', (await text(page, '#rBody')).includes('Submitted'));
    ok('it has a report number', (await text(page, '#rBody')).includes('WF-TA-0001'));
    ok('the PDF and the typed reason are saved', (await A("select count(*)::int n from public.report_photos where mime = 'application/pdf'"))[0].n === 1
      && (await A("select idle_other from public.reports"))[0].idle_other === 'Waiting for the hoist');
    await shot(page, '04-register');
    // second report: Copy yesterday, and a duplicate warning
    await page.click('nav [data-v=new]'); await page.waitForSelector('#eCopy');
    await page.click('#eCopy'); await page.waitForFunction(() => document.querySelector('#eFloor').value === 'L14');
    await page.selectOption('#eReason', '');
    ok('Copy yesterday fills location, floor and labour, and leaves quantities empty', await page.$eval('#eWork [data-k=quantity]', (i) => i.value) === '' && (await text(page, '#eSum')).includes('23'));
    await page.fill('#eWork [data-k=quantity]', '150');
    await page.click('#eSubmit');
    await page.waitForSelector('#cOk');
    ok('a second report for the same place, shift and day gives a warning', (await text(page, '.modal')).includes('Already reported'));
    await page.click('#cOk');
    await page.waitForFunction(() => document.querySelectorAll('#rBody tr[data-id]').length === 2);
    ok('after the warning it is sent', true);
    // no signal: saved on the phone, sent later
    await ctx.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.click('nav [data-v=new]'); await page.waitForSelector('#eCopy');
    await page.$eval('#eFloor', (i) => { i.value = 'L15'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await (await (await page.$$('#eTrades [data-trade]'))[0].$('input')).fill('5');
    await page.click('#eSubmit');
    await page.waitForSelector('#queued');
    ok('with no signal the report waits on the phone', (await text(page, '#syncPill')).includes('1'));
    await ctx.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForFunction(() => document.querySelector('#syncPill').hidden, null, { timeout: 8000 });
    ok('when signal returns it sends by itself', (await A('select count(*)::int n from public.reports'))[0].n === 3);
    await signOutUI(page);

    // ------------------------------------------------- another tower sees nothing
    await signIn(page, 'f500');
    await page.click('nav [data-v=reg]'); await page.waitForSelector('#rBody td');
    ok('a foreman on Tower B sees none of the Tower A reports', (await page.$$('#rBody tr[data-id]')).length === 0);
    await signOutUI(page);

    // ----------------------------------------------- engineer verifies, signed
    await signIn(page, 'e200');
    await page.waitForFunction(() => !document.querySelector('#bellDot').hidden);
    ok('the engineer\'s bell shows the new reports', +(await text(page, '#bellDot')) >= 3, await text(page, '#bellDot'));
    await page.click('#bellBtn'); await page.waitForSelector('.notes');
    ok('the notification says who sent which report', (await text(page, '.notes')).includes('Foreman Anil sent report WF-TA-'));
    await shot(page, '04a-notifications');
    await page.click('.modal [data-close]');
    await page.click('#dDaily'); await page.waitForSelector('.sumtbl');
    ok('the daily summary lists the day\'s reports', (await text(page, '#dsBody')).includes('WF-TA-0001'));
    await shot(page, '04b-daily-summary');
    await page.click('.modal [data-close]');
    await page.click('.kpis .kpi:nth-child(4)');
    await page.waitForSelector('#rBody tr[data-id]');
    ok('tapping the Reports tile opens those reports in the register', state_is_reg(await page.evaluate(() => document.querySelector('nav [aria-current=page]').dataset.v)));
    await page.click('nav [data-v=reg]'); await page.selectOption('#rRange', 'week'); await page.selectOption('#rQuick', 'todo');
    await page.waitForFunction(() => document.querySelectorAll('#rBody tr[data-id]').length === 3);
    ok('the engineer sees three reports waiting on him', true);
    await page.click('#rBody tr[data-id]'); await page.waitForSelector('[data-act=verify]');
    await page.click('[data-act=verify]'); await page.waitForSelector('#sPad');
    ok('the sign-off button is off until a signature is drawn', await page.$eval('#sOk', (b) => b.disabled));
    ok('the sign-off sheet stamps the engineer\'s name', (await text(page, '.stamp')).includes('Eng Ali'));
    await page.fill('#sCom', 'Checked on site');
    await sign(page);
    ok('drawing a signature turns the button on', !(await page.$eval('#sOk', (b) => b.disabled)));
    await shot(page, '05-signoff');
    await page.click('#sOk');
    await page.waitForFunction(() => document.querySelector('.modal .signoffs') && document.querySelector('.modal .signoffs').textContent.includes('Checked on site'));
    ok('the sign-off table shows the signature, name, time and comment', !!(await page.$('.modal .signoffs img')));
    await shot(page, '06-report-detail');
    await page.click('.modal [data-close]');
    // return one with a comment
    await page.click('#rBody tr[data-id]:nth-child(2)'); await page.waitForSelector('[data-act=return]');
    await page.click('[data-act=return]'); await sign(page);
    ok('returning needs a comment as well as a signature', await page.$eval('#sOk', (b) => b.disabled));
    await page.fill('#sCom', 'Quantity looks high'); await page.click('#sOk');
    await page.waitForFunction(() => document.querySelector('.modal') && document.querySelector('.modal').textContent.includes('Quantity looks high'));
    await page.click('.modal [data-close]');
    // set a norm
    await page.click('nav [data-v=more]'); await page.click('[data-go=norms]'); await page.waitForSelector('[data-a] [data-save]');
    const nb = await page.$('[data-a="' + shut + '"]');
    await (await nb.$('[data-k=rate]')).fill('1.25'); await (await nb.$('[data-k=from]')).fill('2026-01-01'); await (await nb.$('[data-save]')).click();
    await page.waitForFunction(() => document.body.textContent.includes('Approved norm'));
    ok('the engineer sets the shuttering norm', true);
    await page.click('nav [data-v=dash]'); await page.waitForSelector('.kpi.hero b');
    const eff = await text(page, '.kpi.hero b');
    ok('the dashboard now shows efficiency', /\d+%/.test(eff), eff);
    await shot(page, '07-dashboard');
    await signOutUI(page);

    // ----------------------------------------------- foreman fixes returned report
    await signIn(page, 'F100');
    ok('the foreman is told his report was returned', (await A("select count(*)::int n from public.notifications n join public.profiles p on p.id = n.user_id where p.login_id = 'f100' and n.kind = 'returned'"))[0].n === 1);
    await page.click('nav [data-v=reg]'); await page.selectOption('#rQuick', 'returned');
    await page.waitForSelector('#rBody tr[data-id]'); await page.click('#rBody tr[data-id]');
    await page.click('[data-act=edit]'); await page.waitForSelector('#eSubmit');
    ok('the returned report opens with the engineer\'s comment', (await text(page, '#view')).includes('Quantity looks high'));
    await page.fill('#eWork [data-k=quantity]', '120'); await page.click('#eSubmit');
    await page.waitForSelector('#cOk', { timeout: 4000 }).then(() => page.click('#cOk')).catch(() => {});
    await page.waitForSelector('#rCount');
    await page.waitForTimeout(500);
    ok('after fixing it is Submitted again', (await A("select count(*)::int n from public.reports where status = 'returned'"))[0].n === 0);
    await signOutUI(page);

    // ------------------------------------------------------- manager approves
    await signIn(page, 'm300');
    await page.click('nav [data-v=reg]'); await page.selectOption('#rQuick', 'todo');
    await page.waitForFunction(() => document.querySelectorAll('#rBody tr[data-id]').length === 3);
    ok('the manager (who may verify and approve) sees all three waiting', true);
    await page.selectOption('#rStat', 'verified');
    await page.waitForFunction(() => document.querySelectorAll('#rBody tr[data-id]').length === 1);
    await page.click('#rBody tr[data-id]'); await page.waitForSelector('[data-act=approve]');
    await page.click('[data-act=approve]'); await sign(page); await page.click('#sOk');
    await page.waitForFunction(() => document.querySelector('.modal') && document.querySelector('.modal').textContent.includes('Approved'));
    ok('the manager approves with a signature', (await A("select count(*)::int n from public.reports where status = 'approved'"))[0].n === 1);
    await page.click('.modal [data-close]');
    await signOutUI(page);

    // ------------------------------------------------------------- executive
    await signIn(page, 'x400');
    const xnav = await page.$$eval('nav button > span:last-child', (els) => els.map((e) => e.textContent));
    ok('the executive sees Dashboard, Executive, Reports, More and no New report', xnav.join('|') === 'Dashboard|Executive|Reports|More', xnav.join('|'));
    await page.click('nav [data-v=exec]'); await page.waitForSelector('#dashBody .kpis');
    ok('the executive dashboard shows the location comparison and agency table', (await text(page, '#dashBody')).includes('Locations compared') && (await text(page, '#dashBody')).includes('Al Noor'));
    await shot(page, '08-executive');
    await page.click('nav [data-v=more]');
    ok('the executive has no Admin button (not an admin)', !(await page.$('[data-go=admin]')));
    // CSV export
    await page.click('nav [data-v=exec]'); await page.waitForSelector('#dCsv');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dCsv')]);
    ok('CSV export downloads', /\.csv$/.test(dl.suggestedFilename()));
    // Urdu, right to left
    await page.click('nav [data-v=more]'); await page.click('#mLang [data-l=ur]');
    await page.waitForFunction(() => document.documentElement.dir === 'rtl');
    ok('Urdu turns the page right to left', (await text(page, 'nav')).includes('رپورٹس'));
    await shot(page, '09-urdu');
    await page.click('#mLang [data-l=en]');
    await signOutUI(page);

    // ---------------------------------------------------- charge hand, then tick off
    await signIn(page, 'C101');
    ok('the charge hand can make a report', !!(await page.$('nav [data-v=new]')));
    await signOutUI(page);
    await A("update public.role_permissions set allowed = false where role = 'chargehand' and perm = 'submit'");
    await signIn(page, 'C101');
    ok('with the tick off, the charge hand has no New report button', !(await page.$('nav [data-v=new]')));
    await signOutUI(page);

    // ---------------------------------------------------------- sunlight mode
    await signIn(page, 'F100');
    await page.click('#sunBtn');
    ok('sunlight mode switches on', await page.evaluate(() => document.documentElement.classList.contains('sun')));
    await page.click('nav [data-v=new]'); await shot(page, '10-sunlight-new');
    const t0 = Date.now(); await page.reload(); await page.waitForSelector('nav button');
    ok('reopening the app opens straight from the copy on the phone', Date.now() - t0 < 3000 && !(await page.isVisible('#auth')), (Date.now() - t0) + ' ms');
    await page.waitForTimeout(600);
    await ctx.close();
  }catch(e){ fail++; console.log('FAIL the run stopped: ' + e.message.split('\n').slice(0, 3).join(' ')); }
  ok('no script errors in the browser', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close(); await bridge.pool.end();
  console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();
