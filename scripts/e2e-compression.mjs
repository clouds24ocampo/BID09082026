// Real-browser check of upload compression: scanned PDF through the Document Vault, big PNG through the company logo,
// then the Tenant Settings choice. Usage: npx vite --port 5302 --strictPort  (then)  node scripts/e2e-compression.mjs
import { chromium } from 'playwright-core';
import { createRequire } from 'module';
import { PDFDocument } from 'pdf-lib';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const { createCanvas } = require('@napi-rs/canvas');
const BASE = process.env.BASE_URL || 'http://localhost:5302';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bidocs-compress-'));

// assets: a 3-page 300 DPI Legal "scan" (no text layer) and a 4000x3000 PNG photo
function paper(w, h, seed) {
  const c = createCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = '#f4f1ea';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#222';
  g.font = '48px sans-serif';
  for (let y = 200; y < h - 200; y += 90) g.fillText(`Scanned line ${seed}-${y} Republic of the Philippines certificate text`, 220, y);
  const img = g.getImageData(0, 0, w, h);
  let s = seed;
  for (let i = 0; i < img.data.length; i += 4) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const n = ((s >>> 24) % 40) - 20;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  return c;
}
const scan = await PDFDocument.create();
for (let i = 1; i <= 3; i++) {
  const jpg = await scan.embedJpg(await paper(2550, 4200, i).encode('jpeg', 90));
  scan.addPage([612, 936]).drawImage(jpg, { x: 0, y: 0, width: 612, height: 936 });
}
const scanPath = path.join(dir, 'scanned-certificate.pdf');
fs.writeFileSync(scanPath, await scan.save());
const pngPath = path.join(dir, 'site-photo.png');
fs.writeFileSync(pngPath, await paper(1500, 1000, 9).encode('png'));
const bigPngPath = path.join(dir, 'phone-photo.png');
const bigPhoto = paper(4000, 3000, 9);
fs.writeFileSync(bigPngPath, await bigPhoto.encode('png'));
const bigJpgPath = path.join(dir, 'phone-photo.jpg');
fs.writeFileSync(bigJpgPath, await bigPhoto.encode('jpeg', 95));
const mb = (n) => (n / 1048576).toFixed(2) + ' MB';
console.log('assets: scan', mb(fs.statSync(scanPath).size), 'png', mb(fs.statSync(pngPath).size));

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
  args: ['--no-sandbox', '--disable-gpu'],
});
const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('CONSOLE ' + m.text());
});
const results = [];
const check = (name, ok, extra = '') => results.push([ok ? 'PASS' : 'FAIL', name, extra].join(' | '));
const text = async () => (await page.innerText('body')).replace(/\s+/g, ' ');
const savedRe = /Saved [0-9.]+ [KMG]?B -> [0-9.]+ [KMG]?B \(\d+% smaller\)/;

// register a company
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.evaluate(() => {
  localStorage.clear();
  sessionStorage.clear();
  indexedDB.deleteDatabase('BiDOCS_VaultDB');
  sessionStorage.setItem('bidocs_auth_mode', 'register');
});
await page.reload({ waitUntil: 'networkidle' });
await page.fill('input[placeholder="Engr. Juan Dela Cruz"]', 'Zed Owner');
await page.fill('input[placeholder="juan@company.ph"]', 'zed@test.ph');
await page.fill('input[type="password"]', 'Strong1234');
await page.click('button:has-text("Continue to Step 2")');
await page.fill('input[placeholder^="e.g. Apex"]', 'Zed Builders Corp');
await page.fill('input[placeholder="008-991-234-000"]', '111-222-333-000');
await page.fill('input[placeholder="SEC-CS2019-94120"]', 'SEC-123');
await page.click('button:has-text("Continue to Step 3")');
await page.fill('input[placeholder="Engr. Ferdinand R. Valenzuela"]', 'Zed Owner');
await page.click('button:has-text("Continue to Step 4")');
await page.click('button:has-text("Complete Onboarding")');
await page.waitForTimeout(1500);

// stored blob sizes (reads IndexedDB directly)
const blobSizes = () =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const open = indexedDB.open('BiDOCS_VaultDB');
        open.onsuccess = () => {
          const out = {};
          const r = open.result.transaction('pdfBlobs').objectStore('pdfBlobs').openCursor();
          r.onsuccess = () => {
            const c = r.result;
            if (c) {
              out[c.key] = typeof c.value === 'string' ? Math.floor(((c.value.length - c.value.indexOf(',') - 1) * 3) / 4) : c.value.size;
              c.continue();
            } else resolve(out);
          };
        };
      }),
  );

// 1. Document Vault: upload the scanned PDF
await page.click('button:has-text("Document Vault")');
await page.waitForTimeout(800);
if (process.env.EXPLORE) await page.screenshot({ path: path.join(dir, 'vault.png') });
await page.locator('tr:has-text("Business Plate") button:has-text("Upload Document")').click();
await page.waitForTimeout(500);
if (process.env.EXPLORE) await page.screenshot({ path: path.join(dir, 'afterclick.png') });
await page.locator('form input[type="file"]').first().setInputFiles(scanPath, { timeout: 8000 }).catch((e) => { console.log('DIR', dir); throw e; });
const toast = page.locator('[data-testid="upload-compression-toast"]');
await toast.waitFor({ timeout: 5000 }).catch(() => {});
check('toast appears while compressing', (await toast.count()) > 0, (await toast.allInnerTexts()).join(' / '));
await page.waitForFunction((src) => new RegExp(src).test(document.body.innerText), savedRe.source, { timeout: 120000 }).catch(() => {});
const msg = ((await text()).match(savedRe) || [''])[0];
check('Saved message shown for the PDF', !!msg, msg);
for (const inp of await page.locator('form input[type="text"]:visible').all()) {
  if (!(await inp.inputValue())) await inp.fill('E2E-0001').catch(() => {});
}
for (const inp of await page.locator('form input[type="date"]:visible').all()) {
  if (!(await inp.inputValue())) await inp.fill('2030-01-01').catch(() => {});
}
await page.click('button:has-text("Upload & Save Document")');
await page.waitForTimeout(1500);
const vaultSizes = await blobSizes();
const biggest = Object.entries(vaultSizes).sort((a, b) => b[1] - a[1])[0];
console.log('vault blobs:', JSON.stringify(vaultSizes));
const origSize = fs.statSync(scanPath).size;
check('vault stored PDF is smaller than the 300 DPI original', !!biggest && biggest[1] < origSize * 0.85, biggest ? `${mb(origSize)} -> ${mb(biggest[1])}` : 'none stored');
const b64 =
  biggest &&
  (await page.evaluate(async (key) => {
    const db = await new Promise((r) => {
      const o = indexedDB.open('BiDOCS_VaultDB');
      o.onsuccess = () => r(o.result);
    });
    const v = await new Promise((r) => {
      const q = db.transaction('pdfBlobs').objectStore('pdfBlobs').get(key);
      q.onsuccess = () => r(q.result);
    });
    return v.slice(v.indexOf(',') + 1);
  }, biggest[0]));
const stored = b64 && (await PDFDocument.load(Buffer.from(b64, 'base64')));
const dims = stored ? stored.getPages().map((p) => [p.getWidth(), p.getHeight()]) : [];
console.log('stored pdf pages:', JSON.stringify(dims));
check('stored file opens as a 3-page Legal PDF (612x936)', dims.length === 3 && dims.every(([w, h]) => w === 612 && h === 936), JSON.stringify(dims));
await page.waitForSelector('[data-testid="upload-compression-toast"]', { state: 'detached', timeout: 15000 }).catch(() => {});

// 2. Company Profile: upload a large PNG logo
await page.click('button:has-text("Company Profile")');
await page.waitForTimeout(800);
await page.locator('input[type="file"][accept="image/*"]').setInputFiles(pngPath);
await page.waitForFunction((src) => new RegExp(src).test(document.body.innerText), savedRe.source, { timeout: 60000 }).catch(() => {});
const logoMsg = ((await text()).match(savedRe) || [''])[0];
check("logo PNG compression message", /^Saved [0-9]+.[0-9] MB/.test(logoMsg), logoMsg);
await page.screenshot({ path: path.join(dir, 'profile.png') });

// 2b. Large phone-size photos straight through the util in the real browser (4000x3000 PNG and JPEG)
for (const [file, type] of [[bigPngPath, 'image/png'], [bigJpgPath, 'image/jpeg']]) {
  const r = await page.evaluate(
    async ({ b64, type }) => {
      const { compressUpload } = await import('/src/utils/fileCompression.ts');
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const out = await compressUpload(new File([bytes], 'photo', { type }), { level: 'standard' });
      const bmp = await createImageBitmap(out.blob);
      return { method: out.method, mime: out.mime, from: out.originalBytes, to: out.compressedBytes, w: bmp.width, h: bmp.height };
    },
    { b64: fs.readFileSync(file).toString('base64'), type },
  );
  console.log('photo', type, JSON.stringify(r));
  check('browser compresses ' + type + ' 4000x3000 to 2000x1500 JPEG', r.method === 'image' && r.mime === 'image/jpeg' && r.w === 2000 && r.h === 1500 && r.to < r.from * 0.9, mb(r.from) + ' -> ' + mb(r.to));
}

// 3. Tenant Settings: choice is stored per company
await page.click('button:has-text("Tenant Settings")');
await page.waitForTimeout(500);
const sel = page.locator('select[aria-label="Compress uploaded files"]');
check('settings default is Standard', (await sel.inputValue()) === 'standard');
await sel.selectOption('off');
const key = await page.evaluate(() => Object.keys(localStorage).find((k) => k.startsWith('bidocs_upload_compression_')));
check('setting stored under a tenant-scoped bidocs_ key', !!key && (await page.evaluate((k) => localStorage.getItem(k), key)) === 'off', key);
await page.screenshot({ path: path.join(dir, 'settings.png') });

console.log(results.join('\n'));
console.log('ERRORS:', errors.filter((e) => !/favicon|fonts\.g/.test(e)).slice(0, 8));
console.log('artifacts:', dir);
await browser.close();
if (results.some((r) => r.startsWith('FAIL'))) process.exit(1);
