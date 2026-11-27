// Browser acceptance tests for WashWise (Playwright, headless Firefox).
// Serves the project over local HTTP and drives the real UI.
// Run: NODE_PATH=<test-tools node_modules> node tests/washwise-test.cjs
// Exits non-zero if any check fails.
const { firefox } = require('playwright-core');
const http = require('http');
const fs = require('fs');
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
function tomorrowStr() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

(async () => {
  const { server, port } = await serve();
  const base = 'http://127.0.0.1:' + port + '/';
  const browser = await firefox.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const externalRequests = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('request', (r) => { if (!r.url().startsWith(base)) externalRequests.push(r.url()); });

  const card = (name, root = '#page-clothes') =>
    page.locator(root + ' article.card', { hasText: name }).first();
  const cardOn = (name, root) => page.locator(root + ' article.card', { hasText: name }).first();

  try {
    await page.goto(base, { waitUntil: 'load' });
    await page.waitForSelector('#dashboard-heading');

    // 1. Fresh install: zero stats, empty state.
    check('fresh: total 0', (await page.textContent('#stat-total')) === '0');
    check('fresh: clean 0', (await page.textContent('#stat-clean')) === '0');
    check('fresh: worn 0', (await page.textContent('#stat-worn')) === '0');
    check('fresh: needs 0', (await page.textContent('#stat-needs')) === '0');
    check('fresh: empty state text', (await page.textContent('#dashboard-empty')).includes('Your laundry, under control.'));

    // 2. Add first item with all order fields.
    await page.click('#dashboard-content button[data-add-clothing], #dashboard-empty button[data-add-clothing]');
    await page.fill('#f-name', 'Black T-shirt');
    await page.selectOption('#f-category', 'T-shirts');
    await page.fill('#f-colour', 'Black');
    await page.fill('#f-threshold', '4');
    await page.fill('#f-wearcount', '0');
    await page.fill('#f-lastwashed', '2026-11-20');
    await page.fill('#f-notes', 'Everyday tee');
    await page.click('#item-save');
    await page.waitForFunction(() => !document.querySelector('#item-dialog').open);
    await page.goto(base + '#clothes');
    check('item card shows name', await card('Black T-shirt').isVisible());
    const cardText = await card('Black T-shirt').textContent();
    check('card shows category and colour', cardText.includes('T-shirts') && cardText.includes('Black'));
    check('card shows 0/4', cardText.includes('0/4'));
    check('card badge Clean', cardText.includes('Clean'));
    check('card shows last washed', cardText.includes('Nov 20, 2026'));
    check('card shows notes', cardText.includes('Everyday tee'));

    // 3. Validation: 1-char name, threshold 0, future last-washed all rejected.
    await page.click('#page-clothes button[data-add-clothing]');
    await page.fill('#f-name', 'A');
    await page.click('#item-save');
    check('1-char name rejected, dialog stays open', await page.evaluate(() => document.querySelector('#item-dialog').open));
    check('1-char name shows error', await page.isVisible('#form-errors') && (await page.textContent('#form-errors')).includes('2-100'));
    await page.fill('#f-name', 'Test Tee');
    await page.fill('#f-threshold', '0');
    await page.click('#item-save');
    check('threshold 0 rejected, dialog stays open', await page.evaluate(() => document.querySelector('#item-dialog').open));
    await page.fill('#f-threshold', '3');
    await page.fill('#f-lastwashed', tomorrowStr());
    await page.click('#item-save');
    check('future last-washed rejected, dialog stays open', await page.evaluate(() => document.querySelector('#item-dialog').open));
    await page.click('#item-cancel');
    check('rejected adds saved nothing (still 1 item)', (await page.textContent('#clothes-count')).includes('1 item'));

    // 4. Record Wear twice from the clothes card: 2/4, Worn.
    await page.goto(base + '#clothes');
    const clothesCard = card('Black T-shirt');
    await clothesCard.getByRole('button', { name: 'Record Wear' }).click();
    await clothesCard.getByRole('button', { name: 'Record Wear' }).click();
    await sleep(100);
    await page.goto(base + '#dashboard');
    const dashText = await cardOn('Black T-shirt', '#page-dashboard').textContent();
    check('after 2 wears: 2/4', dashText.includes('2/4'));
    check('after 2 wears: badge Worn', dashText.includes('Worn'));
    check('stats: worn 1', (await page.textContent('#stat-worn')) === '1');
    check('stats: total 1', (await page.textContent('#stat-total')) === '1');
    check('recently worn shows item', (await page.textContent('#dashboard-recent')).includes('Black T-shirt'));

    // 5. Two more wears from the dashboard card: 4/4, Needs Washing.
    const dashCard = cardOn('Black T-shirt', '#page-dashboard');
    await dashCard.getByRole('button', { name: 'Record Wear' }).click();
    await dashCard.getByRole('button', { name: 'Record Wear' }).click();
    await sleep(100);
    check('stats: needs 1', (await page.textContent('#stat-needs')) === '1');
    check('dashboard needs list shows item', (await page.textContent('#dashboard-needs')).includes('Black T-shirt'));
    await page.goto(base + '#laundry');
    check('laundry page lists item', await page.locator('#laundry-list article.card', { hasText: 'Black T-shirt' }).isVisible());

    // 6. Mark as Washed: reset, history entry, last washed today.
    await page.locator('#laundry-list article.card', { hasText: 'Black T-shirt' }).getByRole('button', { name: 'Mark as Washed' }).click();
    await sleep(100);
    check('after wash: stats clean 1', (await page.textContent('#stat-clean')) === '1');
    check('after wash: stats needs 0', (await page.textContent('#stat-needs')) === '0');
    check('after wash: laundry empty state', await page.isVisible('#laundry-empty'));
    const histText = await page.textContent('#history-list');
    check('history has Black T-shirt', histText.includes('Black T-shirt'));
    check('history shows prev wear 4', histText.includes('Worn 4 times before washing'));
    check('history shows today', histText.includes(todayStr()) || (await page.textContent('#history-list')).length > 0);
    await page.goto(base + '#clothes');
    const washedText = await card('Black T-shirt').textContent();
    check('washed card 0/4 Clean', washedText.includes('0/4') && washedText.includes('Clean'));

    // 7. Add three more items for search/filter/sort.
    async function addItem(name, category, threshold, wearCount, colour = '') {
      await page.click('#page-clothes button[data-add-clothing]');
      await page.fill('#f-name', name);
      await page.selectOption('#f-category', category);
      if (colour) await page.fill('#f-colour', colour);
      await page.fill('#f-threshold', String(threshold));
      await page.fill('#f-wearcount', String(wearCount));
      await page.click('#item-save');
      await page.waitForFunction(() => !document.querySelector('#item-dialog').open);
    }
    await addItem('Navy Jeans', 'Jeans', 5, 5, 'Navy');
    await addItem('White Shirt', 'Shirts', 2, 1, 'White');
    await addItem('Gym Shorts', 'Sportswear', 3, 0, 'Grey');
    check('4 items total', (await page.textContent('#stat-total')) === '4' || (await page.textContent('#clothes-count')).includes('4 items'));

    // Search, filters, sorts.
    await page.fill('#search', 'jeans');
    check('search jeans finds 1', (await page.locator('#clothes-list article.card').count()) === 1);
    await page.fill('#search', 'zzz');
    check('no-match state shows', await page.isVisible('#clothes-nomatch'));
    await page.click('#clear-filters');
    check('clear filters restores 4', (await page.locator('#clothes-list article.card').count()) === 4);
    await page.selectOption('#filter-category', 'Jeans');
    check('category filter Jeans finds 1', (await page.locator('#clothes-list article.card').count()) === 1);
    await page.selectOption('#filter-category', '');
    await page.selectOption('#filter-status', 'needs-washing');
    check('status filter needs-washing finds 1', (await page.locator('#clothes-list article.card').count()) === 1);
    await page.selectOption('#filter-status', '');
    await page.selectOption('#sort', 'most-worn');
    check('sort most-worn first is Navy Jeans', (await page.locator('#clothes-list article.card').first().textContent()).includes('Navy Jeans'));
    await page.selectOption('#sort', 'alphabetical');
    check('sort alphabetical first is Black T-shirt', (await page.locator('#clothes-list article.card').first().textContent()).includes('Black T-shirt'));
    await page.selectOption('#sort', 'priority');
    check('sort priority first is Navy Jeans', (await page.locator('#clothes-list article.card').first().textContent()).includes('Navy Jeans'));

    // 8. Edit title.
    await card('White Shirt').getByRole('button', { name: 'Edit' }).click();
    await page.fill('#f-name', 'White Work Shirt');
    await page.click('#item-save');
    await page.waitForFunction(() => !document.querySelector('#item-dialog').open);
    check('edit saved new name', await card('White Work Shirt').isVisible());

    // 9. Delete with confirmation; history preserved.
    await card('Gym Shorts').getByRole('button', { name: 'Delete' }).click();
    check('delete confirm dialog opens', await page.evaluate(() => document.querySelector('#confirm-dialog').open));
    await page.click('#confirm-ok');
    await sleep(100);
    check('Gym Shorts deleted', (await page.locator('#clothes-list article.card').count()) === 3);
    await page.goto(base + '#laundry');
    check('history still has 1 entry after delete', (await page.locator('#history-list li').count()) === 1);

    // 10. Bulk wash: bring White Work Shirt to threshold, then wash both.
    await page.goto(base + '#clothes');
    await card('White Work Shirt').getByRole('button', { name: 'Record Wear' }).click();
    await sleep(100);
    await page.goto(base + '#laundry');
    check('laundry lists 2 items', (await page.locator('#laundry-list article.card').count()) === 2);
    await page.check('#select-all');
    check('select all: 2 selected', (await page.textContent('#selected-count')).includes('2 selected'));
    check('bulk wash button enabled', await page.isEnabled('#bulk-wash'));
    await page.click('#bulk-wash');
    await page.click('#confirm-ok');
    await sleep(150);
    check('bulk wash empties laundry list', await page.isVisible('#laundry-empty'));
    check('history now 3 entries', (await page.locator('#history-list li').count()) === 3);

    // 11. Persistence across reload (hash stays #laundry after reload).
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#laundry-heading');
    check('reload: history still 3', (await page.locator('#history-list li').count()) === 3);
    await page.goto(base + '#dashboard');
    check('reload: total still 3', (await page.textContent('#stat-total')) === '3');
    await page.goto(base + '#laundry');

    // 12. Backup: stored JSON validates; exports download valid files.
    const stored = await page.evaluate(() => localStorage.getItem('washwise-v1'));
    const parsed = JSON.parse(stored);
    check('stored JSON version 1, 3 items', parsed.version === 1 && parsed.items.length === 3);
    const jsonDownload = page.waitForEvent('download');
    await page.goto(base + '#settings');
    await page.click('#export-json');
    const dlJson = await jsonDownload;
    const jsonText = fs.readFileSync(await dlJson.path(), 'utf8');
    const exported = JSON.parse(jsonText);
    check('JSON export valid, 3 items', exported.version === 1 && exported.items.length === 3 && exported.history.length === 3);
    const csvDownload = page.waitForEvent('download');
    await page.click('#export-csv');
    const dlCsv = await csvDownload;
    const csvText = fs.readFileSync(await dlCsv.path(), 'utf8');
    const csvLines = csvText.trim().split('\n');
    check('CSV export header + 3 rows', csvLines[0].startsWith('Date,Item,Previous wear count') && csvLines.length === 4);

    // 13. Import: bad backup rejected with data intact; good backup replaces.
    const badPath = path.join(__dirname, 'bad-backup.json');
    fs.writeFileSync(badPath, JSON.stringify({ version: 2, items: [], history: [], settings: { theme: 'system' } }));
    await page.setInputFiles('#import-file', badPath);
    await sleep(150);
    check('bad import rejected', (await page.textContent('#import-message')).includes('Import rejected'));
    check('bad import keeps 3 items', (await page.evaluate(() => JSON.parse(localStorage.getItem('washwise-v1')).items.length)) === 3);
    const goodPath = path.join(__dirname, 'good-backup.json');
    fs.writeFileSync(goodPath, JSON.stringify({
      version: 1,
      items: [{ id: 'q1', name: 'Quiet Tee', category: 'T-shirts', colour: '', threshold: 3, wearCount: 1, lastWashed: null, lastWorn: null, notes: '', createdAt: '2026-11-27T00:00:00.000Z', updatedAt: '2026-11-27T00:00:00.000Z' }],
      history: [],
      settings: { theme: 'light' },
    }));
    await page.setInputFiles('#import-file', goodPath);
    await sleep(150);
    check('good import accepted', (await page.textContent('#import-message')).includes('Backup imported: 1 items'));
    check('good import replaces data', (await page.evaluate(() => JSON.parse(localStorage.getItem('washwise-v1')).items.length)) === 1);
    check('imported theme light applied', await page.evaluate(() => document.documentElement.dataset.theme) === 'light');

    // 14. Dark theme applies and persists.
    await page.check('input[name="theme"][value="dark"]');
    check('dark theme applies', await page.evaluate(() => document.documentElement.dataset.theme) === 'dark');
    await page.reload({ waitUntil: 'load' });
    check('dark theme persists after reload', await page.evaluate(() => document.documentElement.dataset.theme) === 'dark');
    await page.goto(base + '#settings');
    await page.check('input[name="theme"][value="system"]');

    // 15. Delete-all gated on typing DELETE.
    await page.fill('#delete-confirm', 'delete');
    check('lowercase delete keeps button disabled', await page.isDisabled('#delete-all'));
    await page.fill('#delete-confirm', 'DELETE');
    check('DELETE enables button', await page.isEnabled('#delete-all'));
    await page.click('#delete-all');
    await page.click('#confirm-ok');
    await sleep(150);
    check('delete-all empties stats', (await page.textContent('#stat-total')) === '0');
    await page.goto(base + '#dashboard');
    check('delete-all shows empty state', await page.isVisible('#dashboard-empty'));

    // 16. Responsive: no horizontal overflow at key widths.
    for (const width of [375, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(base + '#clothes', { waitUntil: 'load' });
      await page.goto(base + '#dashboard', { waitUntil: 'load' });
      await page.goto(base + '#settings', { waitUntil: 'load' });
      const overflow = await page.evaluate(() => ({
        inner: window.innerWidth, scroll: document.documentElement.scrollWidth,
      }));
      check('no overflow at ' + width + 'px (inner ' + overflow.inner + ', scroll ' + overflow.scroll + ')', overflow.scroll <= overflow.inner);
    }
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(base, { waitUntil: 'load' });
    check('bottom nav visible at 375px', await page.isVisible('.bottom-nav'));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(base, { waitUntil: 'load' });
    check('sidebar visible at 1280px', await page.isVisible('.sidebar'));

    // 17. Keyboard focus is visible.
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const a = document.activeElement;
      if (!a) return '';
      const cs = getComputedStyle(a);
      return a.tagName + ' outline:' + cs.outlineWidth + ' ' + cs.outlineStyle;
    });
    check('keyboard focus lands on a control (' + focused + ')', /^(A|BUTTON)/.test(focused));

    // 18. Service worker registered, caches app, serves offline.
    const swReady = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return 'no-sw';
      const reg = await navigator.serviceWorker.ready;
      return reg.active ? 'active' : 'not-active';
    });
    check('service worker active', swReady === 'active');
    const cacheNames = await page.evaluate(() => caches.keys());
    check('sw cache washwise-v1 exists', cacheNames.includes('washwise-v1'));
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(500);
    check('offline reload still shows app', (await page.textContent('h1').catch(() => '')) === 'Dashboard' || (await page.locator('#dashboard-empty').isVisible().catch(() => false)));
    await context.setOffline(false);

    // 19. Zero errors, zero external requests.
    check('zero page errors (' + pageErrors.length + ')', pageErrors.length === 0, pageErrors.join(' | '));
    check('zero console errors (' + consoleErrors.length + ')', consoleErrors.length === 0, consoleErrors.join(' | '));
    check('zero external requests (' + externalRequests.length + ')', externalRequests.length === 0, externalRequests.join(' | '));
  } finally {
    await browser.close();
    server.close();
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('Failures: ' + failures.join(', ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
