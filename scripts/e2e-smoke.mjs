import { chromium } from 'playwright-core';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3987';
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
  args: ['--no-sandbox', '--disable-gpu'],
});
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()); });
const out = [];
const log = (s) => { out.push(s); console.log(s); };
const text = async () => (await page.innerText('body')).replace(/\s+/g, ' ');

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.evaluate(() => sessionStorage.setItem('bidocs_auth_mode', 'register'));
await page.reload({ waitUntil: 'networkidle' });
await page.fill('input[placeholder="Engr. Juan Dela Cruz"]', 'QA Owner');
await page.fill('input[placeholder="juan@company.ph"]', 'qa@test.ph');
await page.fill('input[type="password"]', 'Strong1234');
await page.click('button:has-text("Continue to Step 2")');
await page.fill('input[placeholder^="e.g. Apex"]', 'QA Builders Corp');
await page.fill('input[placeholder="008-991-234-000"]', '111-222-333-000');
await page.fill('input[placeholder="SEC-CS2019-94120"]', 'SEC-123');
await page.click('button:has-text("Continue to Step 3")');
await page.fill('input[placeholder="Engr. Ferdinand R. Valenzuela"]', 'QA Owner');
await page.click('button:has-text("Continue to Step 4")');
await page.click('button:has-text("Complete Onboarding")');
await page.waitForTimeout(1500);
log('registered; body starts: ' + (await text()).slice(0, 120));

const tabs = [
  ['Dashboard', 'Dashboard'], ['POW', 'Program of Work (POW)'], ['Covers', 'Labels & Covers'],
  ['Vault', 'Document Vault'], ['Bids', 'Bid Packages'], ['Ledger', 'Income & Expenses'],
  ['Payments', 'Payment Documents'], ['Forms', 'Notarized Documents'], ['Profile', 'Company Profile'],
  ['Settings', 'Tenant Settings'], ['Opportunities', 'Opportunity Finder'], ['Project', 'Project Status'],
];
const widths = [[390, 844], [768, 1024], [1366, 768]];

async function goTab(label) {
  const menu = page.locator('button[aria-label="Open navigation menu"]');
  if (await menu.isVisible().catch(() => false)) { await menu.click(); await page.waitForTimeout(250); }
  const item = page.getByText(label, { exact: true }).locator('visible=true').first();
  await item.click({ timeout: 5000 });
  await page.waitForTimeout(900);
}

for (const [w, h] of widths) {
  await page.setViewportSize({ width: w, height: h });
  for (const [name, label] of tabs) {
    const before = errors.length;
    try {
      await goTab(label);
      const m = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
        bw: document.body.scrollWidth,
      }));
      const over = Math.max(m.sw, m.bw) - m.cw;
      log(`${w}px ${name}: ${over > 2 ? 'OVERFLOW +' + over + 'px' : 'ok'}${errors.length > before ? ' ERRORS ' + errors.slice(before).join(' | ') : ''}`);
    } catch (e) {
      log(`${w}px ${name}: NAV-FAIL ${String(e.message).split('\n')[0]}`);
    }
  }
}

// POW flow at desktop + phone
for (const [w, h] of [[1366, 768], [390, 844]]) {
  await page.setViewportSize({ width: w, height: h });
  await goTab('Program of Work (POW)');
  const t0 = await text();
  log(`POW@${w} dashboard: ${/POW & Quotation Dashboard/.test(t0) ? 'ok' : 'MISSING'}`);
  await page.getByText('New POW', { exact: true }).locator('visible=true').first().click();
  await page.waitForTimeout(1500);
  const t1 = await text();
  log(`POW@${w} editor: dashboardBtn=${/Dashboard/.test(t1)} watermark=${/Watermark/.test(t1)} attachments=${/Attached PDF files/.test(t1)}`);
  await page.getByText('Dashboard', { exact: true }).locator('visible=true').last().click().catch(() => {});
  await page.waitForTimeout(800);
  const t2 = await text();
  log(`POW@${w} back on dashboard lists doc: ${/Untitled POW/.test(t2)}`);
}
log('TOTAL console/page errors: ' + errors.length);
errors.slice(0, 20).forEach((e) => log('  ' + e.slice(0, 220)));
await browser.close();
