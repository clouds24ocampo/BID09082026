// Real-browser check of the bid-package merge flow: stamp colour picked BEFORE merging, ORIGINAL + COPY 1 + COPY 2 merged in one
// run, the merged package rendered page by page in-app (not a blank frame), Key Personnel / Equipment / Org Chart content in it.
// Usage: npx vite --port 5306 --strictPort  (then)  node scripts/e2e-merge.mjs   (OUT_DIR=... keeps screenshots)
import { chromium } from 'playwright-core';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import fs from 'fs';
import os from 'os';
import path from 'path';

const BASE = process.env.BASE_URL || 'http://localhost:5306';
const OUT = process.env.OUT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'bidocs-merge-'));
fs.mkdirSync(OUT, { recursive: true });
const PAGES = Number(process.env.UPLOAD_PAGES || 36); // > 30 pages in one uploaded PDF so the package is well past 30 pages
const REF = 'PH-2026-0001';
const results = [];
const check = (name, ok, extra = '') => { results.push([ok ? 'PASS' : 'FAIL', name, extra].join(' | ')); console.log(results.at(-1)); };

async function makePdf(label, pages) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = d.addPage([612, 936]);
    p.drawText(`${label} - page ${i + 1} of ${pages}`, { x: 60, y: 860, size: 22, font: f });
    for (let y = 800; y > 100; y -= 24) p.drawText(`Sample line ${y} for ${label} to give the page real ink`, { x: 60, y, size: 11, font: f });
  }
  return `data:application/pdf;base64,${await d.saveAsBase64()}`;
}

const browser = await chromium.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true, args: ['--no-sandbox', '--disable-gpu'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()); });
page.setDefaultTimeout(45000);
// other editors change files while this runs: cut the Vite HMR socket so the dev server cannot reload the page mid-test
await page.routeWebSocket(/.*/, () => {});
page.on('framenavigated', (f) => { if (f === page.mainFrame()) console.log('NAV', f.url()); });
page.on('crash', () => console.log('PAGE CRASHED'));
page.on('console', (m) => { if (/reload|optimi|worker|pdf/i.test(m.text())) console.log('LOG', m.type(), m.text().slice(0, 200)); });
process.on('exit', () => console.log('ERRORS SO FAR', errors.slice(0, 6).join(' || ')));
process.on('unhandledRejection', async (e) => { console.log('FAILED', String(e.message).split(String.fromCharCode(10))[0]); console.log(errors.slice(0, 8).join(String.fromCharCode(10))); await page.screenshot({ path: path.join(OUT, 'failure.png') }).catch(() => {}); await browser.close(); process.exit(1); });
const shot = (n) => page.screenshot({ path: path.join(OUT, n + '.png') });

// 1. register a company
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); indexedDB.deleteDatabase('BiDOCS_VaultDB'); sessionStorage.setItem('bidocs_auth_mode', 'register'); });
await page.reload({ waitUntil: 'networkidle' });
await page.fill('input[placeholder="Engr. Juan Dela Cruz"]', 'Merge Owner');
await page.fill('input[placeholder="juan@company.ph"]', 'merge@test.ph');
await page.fill('input[type="password"]', 'Strong1234');
await page.click('button:has-text("Continue to Step 2")');
await page.fill('input[placeholder^="e.g. Apex"]', 'Merge Builders Corp');
await page.fill('input[placeholder="008-991-234-000"]', '111-222-333-000');
await page.fill('input[placeholder="SEC-CS2019-94120"]', 'SEC-123');
await page.click('button:has-text("Continue to Step 3")');
await page.fill('input[placeholder="Engr. Ferdinand R. Valenzuela"]', 'Merge Owner');
await page.click('button:has-text("Continue to Step 4")');
await page.click('button:has-text("Complete Onboarding")');
await page.waitForTimeout(1500);

// 2. seed an opportunity (a different one comes first), saved Key Personnel / Equipment / Org Chart data and package items
const tenantId = await page.evaluate(() => JSON.parse(localStorage.getItem('bidocs_tenants'))[0].id);
const bigUpload = await makePdf('UPLOADED PHILGEPS CERTIFICATE', PAGES);
const secUpload = await makePdf('UPLOADED SEC REGISTRATION', 12);
const resume = await makePdf('RESUME OF VIN OCAMPO', 2);
const col = (id, name, extra = {}) => ({ id, position: 'PROJECT MANAGER', name, address: 'Pasay City', dob: '02/24/87', citizenship: 'Filipino', civilStatus: 'Single', yearsExperience: '10', education: { elementarySchool: 'Juan Sumulong ES', elementaryYear: '1999', highSchool: 'Arellano HS', highSchoolYear: '2004', collegeSchool: 'Mapua Manila', collegeYear: '2008', postGradSchool: '', postGradYear: '', seminars: 'OSH 40hrs' }, prcLicenseNo: 'PRC-77123', ...extra });
await page.evaluate(async ({ tenantId, REF, bigUpload, secUpload, resume, kpCols }) => {
  const opps = [
    { id: 'opp-first', philgepsRefNo: 'PH-2026-9999', title: 'Some Other Project First In List', procuringEntity: 'DepEd', category: 'Goods', submissionDeadlineDatetime: '2026-12-01T14:00' },
    { id: 'opp-mine', philgepsRefNo: REF, title: 'Construction of Test Road', procuringEntity: 'DPWH Region IV', category: 'Infrastructure', submissionDeadlineDatetime: '2026-12-05T14:00', approvedBudgetForContract: 5000000 },
  ];
  localStorage.setItem('bidocs_opportunities_' + tenantId, JSON.stringify(opps));
  const mk = (id, name, code, category, extra = {}) => ({ id, documentName: name, code, category, envelope: 'ENVELOPE_1', folderCopy: 'ORIGINAL', dateAdded: new Date().toISOString(), ...extra });
  const items = [
    mk('PHILGEPS_PLATINUM', 'PhilGEPS / mGEPS Platinum Certificate of Registration (Annex A)', 'PHILGEPS_PLATINUM', 'LEGAL', { fileDataUrl: bigUpload, fileName: 'philgeps.pdf' }),
    mk('SEC_DTI_REG', 'SEC / DTI Certificate of Business Registration', 'SEC_DTI_REG', 'LEGAL', { fileDataUrl: secUpload, fileName: 'sec.pdf' }),
    mk('ORGANIZATIONAL_CHART', 'Organizational Chart for the Contract to be Bid', 'ORGANIZATIONAL_CHART', 'TECHNICAL'),
    mk('KEY_PERSONNEL', 'Key Personnel Matrix, Bio-Data & PRC Certifications (Manpower Requirements)', 'KEY_PERSONNEL', 'TECHNICAL'),
    mk('MAJOR_EQUIPMENT', "Contractor's Major Equipment Utilization Matrix", 'MAJOR_EQUIPMENT', 'TECHNICAL'),
  ];
  localStorage.setItem('bidocs_package_items_' + tenantId + '_' + REF, JSON.stringify(items));
  // saved under the OPPORTUNITY id (what the Key Personnel template uses), not the reference number
  const { savePdfData } = await import('/src/utils/vaultIndexedDB.ts');
  await savePdfData('resume_c1', resume);
  localStorage.setItem('bidocs_key_personnel_' + tenantId + '_opp-mine', JSON.stringify([{ id: 'page-1', cols: kpCols.map((c, i) => i === 0 ? { ...c, resumePdfId: 'resume_c1', resumeFileName: 'resume.pdf' } : c) }]));
  localStorage.setItem('bidocs_equipment_' + tenantId + '_' + REF.replace(/[^a-zA-Z0-9]/g, '_'), JSON.stringify([{ id: 'e1', description: 'Backhoe Loader Unit', modelCapacity: '', model: 'CAT 420F', capacity: '1.0 cu.m', serialNo: 'ABC-123', status: 'Owned', location: 'Quezon', condition: 'Good', proofRef: 'OR 7788' }]));
  localStorage.setItem('bidocs_org_chart_' + tenantId + '_' + REF.replace(/[^a-zA-Z0-9]/g, '_'), JSON.stringify([
    { id: 'n1', name: 'MERGE OWNER', position: 'President and AMO', level: 1 },
    { id: 'n2', name: 'MARIA SANTOS', position: 'Project Manager', level: 2, parentId: 'n1', prcLicense: 'PRC 55', contact: '0917' },
    { id: 'n3', name: 'PEDRO REYES', position: 'Safety Officer', level: 3, parentId: 'n2' },
  ]));
}, { tenantId, REF, bigUpload, secUpload, resume, kpCols: [col('c1', 'Vin Ocampo Key Person'), col('c2', 'Second Key Person'), col('c3', 'Third Key Person')] });
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1200);

async function goTab(label) {
  const menu = page.locator('button[aria-label="Open navigation menu"]');
  if (await menu.isVisible().catch(() => false)) { await menu.click(); await page.waitForTimeout(250); }
  await page.getByText(label, { exact: true }).locator('visible=true').first().click({ timeout: 5000 });
  await page.waitForTimeout(900);
}
await goTab('Bid Packages');
await shot('02-bid-packages');
console.log((await page.innerText('body')).replace(/\s+/g, ' ').slice(0, 1200));
const selects = await page.locator('select').evaluateAll((els) => els.map((e) => [e.id, e.name, [...e.options].map((o) => o.text).join(' | ')]));
console.log('selects', JSON.stringify(selects));
for (let attempt = 0; attempt < 3; attempt++) {
  await page.locator('select').first().selectOption({ label: 'PH-2026-0001 — Construction of Test Road' }).catch(() => {});
  await page.waitForTimeout(2500);
  if ((await page.locator('button:has-text("Merge 3 Copies")').count()) > 0) break;
  console.log('page reset after selecting the project (dev-server reload), retry', attempt + 1);
  await goTab('Bid Packages');
}
await shot('03-project-selected');
const overflow = async (label) => {
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, mw: Math.max(0, ...[...document.querySelectorAll('.fixed.inset-0 *')].filter((e) => !e.closest('[data-testid="pdf-scroller"], [aria-hidden="true"]')).map((e) => e.getBoundingClientRect().right)) }));
  check('no horizontal scroll ' + label, m.sw <= m.cw + 2 && m.mw <= m.cw + 2, JSON.stringify(m));
};
// 1. open the merge flow: nothing merges by itself, the picker is there BEFORE merging
await page.locator('button:has-text("Merge 3 Copies")').first().click();
await page.waitForSelector('text=Merged Bid Packages Folder');
await page.waitForTimeout(800);
await shot('04-merge-setup');
check('no auto-merge on open (setup shows Ready to merge)', (await page.locator('text=Ready to merge 3 copies').count()) > 0);
check('stamp colour picker visible before merge (5 colours)', (await page.locator('button[aria-pressed]').count()) === 5);
await overflow('setup 1440');
await page.locator('button[aria-pressed]:has-text("Red")').click();
check('red picked', (await page.locator('button[aria-pressed="true"]').innerText()).includes('Red'));
// one action merges all 3
const t0 = Date.now();
await page.locator('button:has-text("Merge All 3 Copies")').first().click();
await page.waitForSelector('[role="progressbar"]');
const pcts = new Set();
for (let i = 0; i < 1200; i++) {
  const v = await page.locator('[role="progressbar"]').first().getAttribute('aria-valuenow', { timeout: 1500 }).catch(() => null);
  if (v === null) break;
  pcts.add(Number(v));
  if (i === 8) await shot('05-merging');
  await page.waitForTimeout(250);
}
console.log('merge seconds', ((Date.now() - t0) / 1000).toFixed(1), 'progress values', [...pcts].join(','));
check('one progress bar moved gradually', pcts.size > 3);
await page.waitForSelector('[data-testid="pdf-pages-viewer"]', { timeout: 60000 });
await page.waitForTimeout(2500);
await shot('06-viewer-original');
check('all 3 copies reported merged', (await page.locator('text=All 3 copies').count()) > 0 || (await page.locator('text=ORIGINAL BID FILE').count()) > 0);
const pageInd = await page.locator('[data-testid="pdf-page-indicator"]').innerText();
const total = Number((/of (\d+)/.exec(pageInd) || [])[1] || 0);
check('viewer shows page count > 30', total > 30, pageInd);
const inked = await page.evaluate(() => {
  const cvs = [...document.querySelectorAll('[data-testid="pdf-scroller"] canvas')].filter((c) => c.width > 0);
  return cvs.map((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let ink = 0; for (let i = 0; i < d.length; i += 160) if (d[i] < 200 || d[i + 1] < 200) ink++; return ink; });
});
check('rendered canvases are not blank white', inked.length > 0 && inked.every((n) => n > 20), 'canvases ' + inked.length + ' ink ' + inked.slice(0, 4).join(','));
// scroll deep, zoom, switch copy
await page.locator('[data-testid="pdf-scroller"]').evaluate((el) => { el.scrollTop = el.scrollHeight * 0.6; });
await page.waitForTimeout(1500);
const ind2 = await page.locator('[data-testid="pdf-page-indicator"]').innerText();
check('scrolling changes the current page', ind2 !== pageInd, ind2);
const z0 = await page.locator('button[aria-label="Fit to width"]').innerText();
await page.locator('button[aria-label="Zoom in"]').click();
await page.waitForTimeout(800);
const z1 = await page.locator('button[aria-label="Fit to width"]').innerText();
check('zoom changes', z0 !== z1, z0 + ' -> ' + z1);
await shot('07-viewer-scrolled-zoomed');
await page.locator('button:has-text("COPY 1 BID FILE")').click();
await page.waitForTimeout(2000);
check('COPY 1 tab renders its own PDF', (await page.locator('[data-testid="pdf-page-indicator"]').innerText()).includes('of'));
await shot('08-viewer-copy1');
await page.locator('button:has-text("COPY 2 BID FILE")').click();
await page.waitForTimeout(1500);
const recs = await page.evaluate(() => {
  const keys = Object.keys(localStorage).filter((k) => k.startsWith('bidocs_merged_packages_'));
  return JSON.parse(localStorage.getItem(keys[0]) || '[]').map((r) => r.folderCopy + ':' + r.stampColor + ':' + r.pageCount).sort();
});
check('3 saved records, each with the chosen colour', recs.length === 3 && recs.every((r) => r.includes(':red:')), recs.join(' '));
// download only on click
let downloads = 0;
page.on('download', () => { downloads++; });
await page.waitForTimeout(500);
check('no download before clicking', downloads === 0);
await page.locator('button[aria-label="Download PDF"]').scrollIntoViewIfNeeded();
const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.locator('button[aria-label="Download PDF"]').click()]);
const dlPath = path.join(OUT, 'downloaded.pdf');
await dl.saveAs(dlPath);
check('Download button gives a PDF', fs.statSync(dlPath).size > 10000 && fs.readFileSync(dlPath).subarray(0, 5).toString() === '%PDF-', dl.suggestedFilename() + ' ' + fs.statSync(dlPath).size);
// the saved Key Personnel / Equipment / Org Chart content (and the resume) is inside the downloaded package
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(dlPath)), useSystemFonts: true }).promise;
let all = '';
for (let n = 1; n <= doc.numPages; n++) all += ' ' + (await (await doc.getPage(n)).getTextContent()).items.map((x) => x.str).join(' ');
for (const needle of ['Vin Ocampo Key Person', 'Mapua Manila', 'RESUME OF VIN OCAMPO', 'Backhoe Loader Unit', 'MARIA SANTOS']) check('merged package contains "' + needle + '"', all.includes(needle));
// mobile
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(1200);
await shot('09-mobile-viewer');
await overflow('viewer 390');
check('mobile viewer download button visible', await page.locator('button[aria-label="Download PDF"]').isVisible());
console.log('ERRORS', errors.length, errors.slice(0, 6).join(' || '));
fs.writeFileSync(path.join(OUT, 'results.txt'), results.join('\n'));
await browser.close();
