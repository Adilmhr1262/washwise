// Live check for WashWise on GitHub Pages (Playwright, headless Firefox).
// Run after publish: LIVE_URL=https://adilmhr1262.github.io/washwise/ NODE_PATH=<test-tools node_modules> node tests/washwise-live-check.cjs
// Verifies the live site for a new visitor: empty state, full create/wear/wash
// flow, persistence, offline reload, responsive layout, zero errors/requests.
// Test data lives only in this run's browser profile; the public site still
// starts empty for new visitors.
const { firefox } = require('playwright-core');
const LIVE_URL = process.env.LIVE_URL || 'https://adilmhr1262.github.io/washwise/';
let passed = 0, failed = 0;
const failures = [];
function check(name, ok, extra) {
  if (ok) { passed++; console.log('  PASS ' + name); }
  else { failed++; failures.push(name); console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await firefox.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const externalRequests = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('request', (r) => { if (!r.url().startsWith(LIVE_URL)) externalRequests.push(r.url()); });
  try {
    await page.goto(LIVE_URL, { waitUntil: 'load' });
    await page.waitForSelector('#dashboard-heading');
    check('live title', (await page.title()).includes('WashWise'));
    check('new visitor: total 0', (await page.textContent('#stat-total')) === '0');
    check('new visitor: empty state', (await page.textContent('#dashboard-empty')).includes('Your laundry, under control.'));

    // Create an item live, wear it to threshold, wash it.
    await page.click('#dashboard-empty button[data-add-clothing]');
    await page.fill('#f-name', 'Live Tee');
    await page.selectOption('#f-category', 'T-shirts');
    await page.fill('#f-threshold', '2');
    await page.click('#item-save');
    await page.waitForFunction(() => !document.querySelector('#item-dialog').open);
    check('live: item created', (await page.textContent('#stat-total')) === '1');
    await page.goto(LIVE_URL + '#clothes');
    const card = page.locator('#clothes-list article.card', { hasText: 'Live Tee' });
    await card.getByRole('button', { name: 'Record Wear' }).click();
    await card.getByRole('button', { name: 'Record Wear' }).click();
    await sleep(150);
    check('live: 2/2 needs washing', (await card.textContent()).includes('2/2') && (await card.textContent()).includes('Needs Washing'));
    await page.goto(LIVE_URL + '#laundry');
    await page.locator('#laundry-list article.card', { hasText: 'Live Tee' }).getByRole('button', { name: 'Mark as Washed' }).click();
    await sleep(150);
    check('live: washed, history has entry', (await page.locator('#history-list li').count()) === 1);
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#laundry-heading'); // hash stays #laundry after reload
    check('live: item persists after reload', (await page.textContent('#stat-total')) === '1');

    // Service worker + offline reload on the live site.
    let controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
    if (!controlled) {
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('#laundry-heading');
      await page.waitForFunction(() => !!navigator.serviceWorker.controller, { timeout: 15000 }).catch(() => {});
      controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
    }
    check('live: service worker controls the page', controlled);
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(500);
    check('live: offline reload shows the app', (await page.locator('#dashboard-empty').isVisible().catch(() => false)) || (await page.textContent('h1').catch(() => '')) === 'Dashboard');
    const persistedOffline = await page.evaluate(() => {
      const d = JSON.parse(localStorage.getItem('washwise-v1'));
      return d && d.items.length === 1 && d.history.length === 1;
    });
    check('live: offline reload keeps item + history', persistedOffline === true);
    await context.setOffline(false);

    // Responsive: 375px, no overflow, bottom nav.
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(LIVE_URL, { waitUntil: 'load' });
    const m = await page.evaluate(() => ({ inner: window.innerWidth, scroll: document.documentElement.scrollWidth }));
    check('live: 375px no overflow (inner ' + m.inner + ', scroll ' + m.scroll + ')', m.scroll <= m.inner);
    check('live: bottom nav at 375px', await page.isVisible('.bottom-nav'));

    check('live: zero page errors (' + pageErrors.length + ')', pageErrors.length === 0, pageErrors.join(' | '));
    check('live: zero console errors (' + consoleErrors.length + ')', consoleErrors.length === 0, consoleErrors.join(' | '));
    check('live: zero external requests (' + externalRequests.length + ')', externalRequests.length === 0, externalRequests.join(' | '));
  } finally {
    await browser.close();
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('Failures: ' + failures.join(', ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
