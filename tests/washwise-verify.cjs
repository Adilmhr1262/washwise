// Round-1 review verification for WashWise (Playwright, headless Firefox).
// A: browser restart persistence (persistent profile, full browser close + relaunch).
// B: keyboard-only navigation, form, dialog focus containment, Escape, focus return,
//    system theme following the OS preference.
// C: complete offline flow after the service worker controls the page.
// Run: NODE_PATH=<test-tools node_modules> node tests/washwise-verify.cjs
const { firefox } = require('playwright-core');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MIME = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};

let passed = 0;
let failed = 0;
const failures = [];
function check(name, ok, extra) {
  if (ok) { passed++; console.log('  PASS ' + name); }
  else { failed++; failures.push(name); console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent(req.url.split('?')[0]);
      let file = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
      if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function todayStr() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

async function tabUntil(page, idOrNav, label, maxTabs = 60) {
  for (let i = 0; i < maxTabs; i++) {
    const ok = await page.evaluate((target) => {
      const a = document.activeElement;
      if (!a) return false;
      return a.id === target || (a.dataset && a.dataset.nav === target) || (a.hasAttribute && a.hasAttribute(target));
    }, idOrNav);
    if (ok) return true;
    await page.keyboard.press('Tab');
  }
  console.log('  INFO tabUntil failed for: ' + label);
  return false;
}

(async () => {
  const { server, port } = await serve();
  const base = 'http://127.0.0.1:' + port + '/';
  const browser = await firefox.launch({ headless: true });

  // ============ A. Browser restart persistence ============
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'washwise-profile-'));
  // Use a persistent context for part A so the profile survives a full close.
  let ctxA = await firefox.launchPersistentContext(profileDir, { headless: true, viewport: { width: 1280, height: 900 } });
  let pageA = await ctxA.newPage();
  const errorsA = [];
  pageA.on('pageerror', (e) => errorsA.push(String(e)));
  await pageA.goto(base, { waitUntil: 'load' });
  await pageA.click('#dashboard-empty button[data-add-clothing]');
  await pageA.fill('#f-name', 'Restart Tee');
  await pageA.selectOption('#f-category', 'T-shirts');
  await pageA.fill('#f-threshold', '2');
  await pageA.fill('#f-wearcount', '2');
  await pageA.click('#item-save');
  await pageA.waitForFunction(() => !document.querySelector('#item-dialog').open);
  await pageA.goto(base + '#laundry');
  await pageA.locator('#laundry-list article.card', { hasText: 'Restart Tee' }).getByRole('button', { name: 'Mark as Washed' }).click();
  await sleep(150);
  await pageA.goto(base + '#settings');
  await pageA.check('input[name="theme"][value="dark"]');
  const beforeRestart = await pageA.evaluate(() => ({
    stored: localStorage.getItem('washwise-v1'),
    total: document.querySelector('#stat-total') ? document.querySelector('#stat-total').textContent : null,
    theme: document.documentElement.dataset.theme,
    history: JSON.parse(localStorage.getItem('washwise-v1')).history.length,
  }));
  check('A setup: 1 item, 1 history entry, dark theme', beforeRestart.history === 1 && beforeRestart.theme === 'dark');
  await ctxA.close(); // full browser close of this profile

  ctxA = await firefox.launchPersistentContext(profileDir, { headless: true, viewport: { width: 1280, height: 900 } });
  pageA = await ctxA.newPage();
  pageA.on('pageerror', (e) => errorsA.push(String(e)));
  await pageA.goto(base, { waitUntil: 'load' });
  const afterRestart = await pageA.evaluate(() => ({
    stored: localStorage.getItem('washwise-v1'),
    total: document.querySelector('#stat-total').textContent,
    theme: document.documentElement.dataset.theme,
    history: JSON.parse(localStorage.getItem('washwise-v1')).history.length,
    name: JSON.parse(localStorage.getItem('washwise-v1')).items[0].name,
    wear: JSON.parse(localStorage.getItem('washwise-v1')).items[0].wearCount,
  }));
  check('A: stored data identical after browser restart', afterRestart.stored === beforeRestart.stored);
  check('A: item name kept (Restart Tee)', afterRestart.name === 'Restart Tee');
  check('A: wear count kept (0 after wash)', afterRestart.wear === 0);
  check('A: history kept (1 entry)', afterRestart.history === 1);
  check('A: dark theme kept', afterRestart.theme === 'dark');
  check('A: stats kept (total 1)', afterRestart.total === '1');
  check('A: zero page errors', errorsA.length === 0, errorsA.join(' | '));
  await ctxA.close();
  fs.rmSync(profileDir, { recursive: true, force: true });

  // ============ B. Keyboard accessibility ============
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pageB = await ctxB.newPage();
  const errorsB = [];
  const consoleB = [];
  pageB.on('pageerror', (e) => errorsB.push(String(e)));
  pageB.on('console', (m) => { if (m.type() === 'error') consoleB.push(m.text()); });
  await pageB.goto(base, { waitUntil: 'load' });
  await pageB.evaluate(() => document.body.focus());

  // Navigate all four sections using only Tab + Enter.
  const sections = ['dashboard', 'clothes', 'laundry', 'settings'];
  let navOk = true;
  for (const section of sections) {
    const found = await tabUntil(pageB, section, 'nav ' + section);
    if (!found) { navOk = false; break; }
    await pageB.keyboard.press('Enter');
    await sleep(100);
    const visible = await pageB.evaluate((s) => !document.querySelector('#page-' + s).hidden, section);
    if (!visible) navOk = false;
  }
  check('B: all four sections reachable by keyboard only', navOk);

  // Open the form by keyboard, complete and submit it by keyboard.
  await pageB.goto(base + '#dashboard', { waitUntil: 'load' });
  await pageB.evaluate(() => document.body.focus());
  const addFound = await tabUntil(pageB, 'data-add-clothing', 'Add Clothing button');
  check('B: Add Clothing reachable by Tab', addFound);
  await pageB.keyboard.press('Enter');
  await sleep(150);
  check('B: dialog opens from keyboard', await pageB.evaluate(() => document.querySelector('#item-dialog').open));

  // Focus containment: Tab many times, focus must stay inside the dialog.
  let contained = true;
  for (let i = 0; i < 25; i++) {
    await pageB.keyboard.press('Tab');
    const inside = await pageB.evaluate(() => {
      const d = document.querySelector('#item-dialog');
      return d.contains(document.activeElement);
    });
    if (!inside) { contained = false; break; }
  }
  check('B: focus stays inside the dialog over 25 Tabs', contained);

  // Fill the form by keyboard only.
  await pageB.evaluate(() => document.querySelector('#f-name').focus());
  await pageB.keyboard.type('Keyboard Tee');
  await pageB.keyboard.press('Tab'); // category select
  await pageB.keyboard.press('t'); // jump to T-shirts
  const catVal = await pageB.evaluate(() => document.querySelector('#f-category').value);
  check('B: keyboard selects T-shirts in category dropdown', catVal === 'T-shirts');
  await pageB.keyboard.press('Tab'); // colour
  await pageB.keyboard.type('Blue');
  await pageB.keyboard.press('Tab'); // threshold
  await pageB.keyboard.press('Control+a');
  await pageB.keyboard.type('2');
  await pageB.keyboard.press('Tab'); // wear count (leave at 0)
  // The date input has internal day/month/year segments; Tab through them
  // until focus reaches the notes field.
  const notesFound = await tabUntil(pageB, 'f-notes', 'notes field', 10);
  check('B: keyboard reaches notes field past the date input', notesFound);
  await pageB.keyboard.type('keyboard test');
  const saveFound = await tabUntil(pageB, 'item-save', 'Save button', 10);
  check('B: keyboard reaches Save button', saveFound);
  await pageB.keyboard.press('Enter');
  await sleep(200);
  check('B: keyboard submit closes dialog', await pageB.evaluate(() => !document.querySelector('#item-dialog').open));
  const saved = await pageB.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('washwise-v1'));
    return d.items.find((i) => i.name === 'Keyboard Tee');
  });
  check('B: keyboard-submitted item saved (Keyboard Tee, T-shirts, threshold 2)', !!saved && saved.category === 'T-shirts' && saved.threshold === 2 && saved.colour === 'Blue');
  const focusReturned = await pageB.evaluate(() => {
    const a = document.activeElement;
    return a && a.hasAttribute && a.hasAttribute('data-add-clothing');
  });
  check('B: focus returns to Add Clothing after dialog closes', focusReturned);

  // Escape closes the dialog and returns focus; confirm dialog Escape too.
  // Tab to the visible Add button (the empty-state one is hidden now that an
  // item exists, and focusing a hidden button is a no-op).
  await pageB.evaluate(() => document.body.focus());
  const addFound2 = await tabUntil(pageB, 'data-add-clothing', 'Add Clothing button again');
  check('B: Add Clothing reachable by Tab after item added', addFound2);
  await pageB.keyboard.press('Enter');
  await sleep(150);
  await pageB.keyboard.press('Escape');
  await sleep(100);
  check('B: Escape closes item dialog', await pageB.evaluate(() => !document.querySelector('#item-dialog').open));
  check('B: focus returns after Escape close', await pageB.evaluate(() => { const a = document.activeElement; return a && a.hasAttribute && a.hasAttribute('data-add-clothing'); }));
  await pageB.goto(base + '#clothes', { waitUntil: 'load' });
  await pageB.locator('#clothes-list article.card', { hasText: 'Keyboard Tee' }).getByRole('button', { name: 'Delete' }).click();
  await sleep(100);
  check('B: delete confirm dialog opens', await pageB.evaluate(() => document.querySelector('#confirm-dialog').open));
  await pageB.keyboard.press('Escape');
  await sleep(100);
  check('B: Escape closes confirm dialog without deleting', await pageB.evaluate(() => !document.querySelector('#confirm-dialog').open));
  check('B: item still there after Escape cancel', (await pageB.locator('#clothes-list article.card').count()) === 1);
  // Real delete: the Delete button is gone after the card is removed, so
  // focus must land on a visible control instead of <body>.
  await pageB.locator('#clothes-list article.card', { hasText: 'Keyboard Tee' }).getByRole('button', { name: 'Delete' }).click();
  await sleep(100);
  await pageB.click('#confirm-ok');
  await sleep(300);
  check('B: focus lands on a visible control after delete', await pageB.evaluate(() => {
    const a = document.activeElement;
    return !!a && a.hasAttribute && a.hasAttribute('data-add-clothing') && a.offsetParent !== null;
  }));
  check('B: item deleted', (await pageB.locator('#clothes-list article.card').count()) === 0);

  // System theme follows the OS preference.
  await pageB.goto(base + '#settings', { waitUntil: 'load' });
  await pageB.check('input[name="theme"][value="system"]');
  await pageB.emulateMedia({ colorScheme: 'dark' });
  await sleep(150);
  check('B: system theme follows OS dark', await pageB.evaluate(() => document.documentElement.dataset.theme) === 'dark');
  await pageB.emulateMedia({ colorScheme: 'light' });
  await sleep(150);
  check('B: system theme follows OS light', await pageB.evaluate(() => document.documentElement.dataset.theme) === 'light');
  check('B: zero page errors (' + errorsB.length + ')', errorsB.length === 0, errorsB.join(' | '));
  check('B: zero console errors (' + consoleB.length + ')', consoleB.length === 0, consoleB.join(' | '));
  await ctxB.close();

  // ============ C. Complete offline functionality ============
  const ctxC = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pageC = await ctxC.newPage();
  const errorsC = [];
  const consoleC = [];
  const externalC = [];
  pageC.on('pageerror', (e) => errorsC.push(String(e)));
  pageC.on('console', (m) => { if (m.type() === 'error') consoleC.push(m.text()); });
  pageC.on('request', (r) => { if (!r.url().startsWith(base)) externalC.push(r.url()); });
  await pageC.goto(base, { waitUntil: 'load' });
  // Wait until the service worker controls the page (reload if needed).
  let controlled = await pageC.evaluate(() => !!navigator.serviceWorker.controller);
  if (!controlled) {
    await pageC.reload({ waitUntil: 'load' });
    await pageC.waitForFunction(() => !!navigator.serviceWorker.controller, { timeout: 15000 }).catch(() => {});
    controlled = await pageC.evaluate(() => !!navigator.serviceWorker.controller);
  }
  check('C: service worker controls the page before going offline', controlled);
  await ctxC.setOffline(true);
  await pageC.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await sleep(500);
  check('C: offline reload shows the app', (await pageC.locator('#dashboard-empty').isVisible().catch(() => false)) || (await pageC.textContent('h1').catch(() => '')) === 'Dashboard');
  // Create an item offline.
  await pageC.click('#dashboard-empty button[data-add-clothing]');
  await pageC.fill('#f-name', 'Offline Tee');
  await pageC.selectOption('#f-category', 'T-shirts');
  await pageC.fill('#f-threshold', '2');
  await pageC.fill('#f-wearcount', '0');
  await pageC.click('#item-save');
  await pageC.waitForFunction(() => !document.querySelector('#item-dialog').open);
  check('C: item created while offline', (await pageC.textContent('#stat-total')) === '1');
  // Record enough wears to reach the threshold.
  await pageC.goto(base + '#clothes', { waitUntil: 'load' });
  const offCard = pageC.locator('#clothes-list article.card', { hasText: 'Offline Tee' });
  await offCard.getByRole('button', { name: 'Record Wear' }).click();
  await offCard.getByRole('button', { name: 'Record Wear' }).click();
  await sleep(150);
  check('C: offline wears reach threshold (needs 1)', (await pageC.textContent('#stat-needs')) === '1');
  // Mark as washed offline.
  await pageC.goto(base + '#laundry', { waitUntil: 'load' });
  await pageC.locator('#laundry-list article.card', { hasText: 'Offline Tee' }).getByRole('button', { name: 'Mark as Washed' }).click();
  await sleep(150);
  check('C: offline wash resets stats (clean 1, needs 0)', (await pageC.textContent('#stat-clean')) === '1' && (await pageC.textContent('#stat-needs')) === '0');
  const histC = await pageC.textContent('#history-list');
  check('C: offline history entry recorded', histC.includes('Offline Tee') && histC.includes('Worn 2 times before washing'));
  // Export a JSON backup offline.
  const dlPromise = pageC.waitForEvent('download');
  await pageC.goto(base + '#settings', { waitUntil: 'load' });
  await pageC.click('#export-json');
  const dl = await dlPromise;
  const dlText = fs.readFileSync(await dl.path(), 'utf8');
  const dlJson = JSON.parse(dlText);
  check('C: offline JSON backup exports 1 item + 1 history entry', dlJson.items.length === 1 && dlJson.history.length === 1 && dlJson.items[0].name === 'Offline Tee');
  // Reload again while offline and verify persistence.
  await pageC.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await sleep(500);
  const persisted = await pageC.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('washwise-v1'));
    return d ? { items: d.items.length, history: d.history.length, name: d.items[0] && d.items[0].name, wear: d.items[0] && d.items[0].wearCount } : null;
  });
  check('C: offline reload keeps item + history', !!persisted && persisted.items === 1 && persisted.history === 1 && persisted.name === 'Offline Tee' && persisted.wear === 0);
  check('C: zero page errors (' + errorsC.length + ')', errorsC.length === 0, errorsC.join(' | '));
  check('C: zero console errors (' + consoleC.length + ')', consoleC.length === 0, consoleC.join(' | '));
  check('C: zero external requests (' + externalC.length + ')', externalC.length === 0, externalC.join(' | '));
  await ctxC.setOffline(false);
  await ctxC.close();

  await browser.close();
  server.close();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('Failures: ' + failures.join(', ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
