import { chromium } from 'playwright-core';
import { PDFDocument } from 'pdf-lib';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3987';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pow-'));

// A valid PDF padded to ~28 MB (trailing bytes after %%EOF are ignored by readers)
const doc = await PDFDocument.create(); doc.addPage([300, 300]);
const base = Buffer.from(await doc.save());
const big = Buffer.concat([base, Buffer.from('\n%' + 'x'.repeat(28 * 1024 * 1024) + '\n')]);
const bigPath = path.join(tmp, 'big-attachment-28mb.pdf'); fs.writeFileSync(bigPath, big);

const browser = await chromium.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true, args: ['--no-sandbox', '--disable-gpu'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()); });
page.on('dialog', (d) => { errors.push('DIALOG ' + d.message()); d.accept(); });
const text = async () => (await page.innerText('body')).replace(/\s+/g, ' ');
const R = [];
const check = (n, ok, x = '') => { R.push(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`); console.log(R[R.length - 1]); };

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.evaluate(() => sessionStorage.setItem('bidocs_auth_mode', 'register'));
await page.reload({ waitUntil: 'networkidle' });
await page.fill('input[placeholder="Engr. Juan Dela Cruz"]', 'QA Owner');
await page.fill('input[placeholder="juan@company.ph"]', 'qa3@test.ph');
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

const vis = (t) => page.getByText(t, { exact: true }).locator('visible=true').first();
await vis('Program of Work (POW)').click(); await page.waitForTimeout(700);
await vis('New POW').click(); await page.waitForTimeout(1200);
await page.locator('button:has-text("civil works, roads")').first().click();
await page.waitForTimeout(1200);
await page.locator('[data-testid="pow-watermark"]').waitFor({ timeout: 15000 }).catch(() => {});
let t = await text();
if (!/watermark/i.test(t)) console.log('TEXT>>', t.slice(t.indexOf('Editing'), t.indexOf('Editing') + 700));
check('watermark panel visible', /watermark/i.test(t) && /upper left/i.test(t) && /lower center/i.test(t));
check('attachments panel visible', /attached pdf files/i.test(t));

// pick upper-right watermark
await page.locator('button[title="Upper right"]').click();

// upload 28 MB pdf
await page.setInputFiles('[data-testid="pow-attachments"] input[type=file]', bigPath);
await page.waitForFunction(() => /big-attachment-28mb\.pdf/.test(document.body.innerText), null, { timeout: 60000 }).catch(() => {});
t = await text();
check('28 MB attachment listed', /big-attachment-28mb\.pdf/.test(t) && /2[78]\.\d\d MB/.test(t), (t.match(/2[78]\.\d\d MB/) || [''])[0]);

// fill title so output has content, then download PDF
const dl = page.waitForEvent('download', { timeout: 90000 }).catch(() => null);
await page.getByRole('button', { name: /^Download/ }).first().click();
await page.waitForTimeout(500);
const menuPdf = page.locator('button:visible', { hasText: /^PDF$|Download PDF|PDF only/i }).first();
if (await menuPdf.count()) await menuPdf.click().catch(() => {});
const d = await dl;
if (!d) { check('PDF download started', false, 'no download event; body: ' + (await text()).slice(-300)); }
else {
  const file = path.join(tmp, d.suggestedFilename()); await d.saveAs(file);
  const size = fs.statSync(file).size;
  const out = await PDFDocument.load(fs.readFileSync(file));
  check('PDF export includes sheet + attachment', out.getPageCount() >= 2, `${d.suggestedFilename()} ${(size / 1048576).toFixed(1)}MB pages=${out.getPageCount()}`);
  fs.writeFileSync(path.join(tmp, '_pages.txt'), String(out.getPageCount()));
}

// persistence: back to dashboard, reopen, attachment + watermark kept
await page.getByText('Dashboard', { exact: true }).locator('visible=true').last().click().catch(() => {});
await page.waitForTimeout(800);
await page.locator('button[title="Edit"]').first().click(); await page.waitForTimeout(1500);
t = await text();
check('attachment persisted after reopen', /big-attachment-28mb\.pdf/.test(t));
const pressed = await page.locator('button[title="Upper right"]').getAttribute('aria-checked');
check('watermark position persisted', pressed === 'true', 'aria-checked=' + pressed);

check('no console/page errors', errors.length === 0, errors.slice(0, 5).join(' | ').slice(0, 400));
await browser.close();
console.log('tmp', tmp);
