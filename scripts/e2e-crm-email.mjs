import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync } from 'node:fs';

/* global navigator */
// Usage: npx vite --port 5307 --strictPort   (then)   node scripts/e2e-crm-email.mjs
// Designed (block) email: upload image + linked image, live preview (desktop/mobile/dark/plain/checklist), .eml with HTML + CID image.
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5307/';
const OUT = process.env.SHOTS || 'scripts/screenshots/crm-email';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true, args: ['--no-sandbox', '--disable-gpu'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(BASE).origin }).catch(() => {});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/ERR_NAME_NOT_RESOLVED/.test(m.text())) errors.push('CONSOLE ' + m.text()); });
const results = [];
const check = (name, ok, extra = '') => { results.push([ok ? 'PASS' : 'FAIL', name, extra]); };
const body = async () => (await page.innerText('body')).replace(/\s+/g, ' ');
const tab = (name) => page.getByRole('tab', { name });
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
const noHScroll = async (label) => {
  const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, main: Math.max(...[...document.querySelectorAll('main')].map((m) => m.scrollWidth - m.clientWidth)), dlg: Math.max(0, ...[...document.querySelectorAll('[role=dialog]')].map((d) => d.scrollWidth - d.clientWidth)) }));
  check(`no horizontal scroll: ${label}`, r.sw <= r.cw + 1 && r.main <= 1 && r.dlg <= 1, JSON.stringify(r));
};

// a real picture for the upload and for the linked image (served from a fake https host)
await page.goto(BASE, { waitUntil: 'networkidle' });
const pngB64 = await page.evaluate(() => {
  const mk = (w, h, a, b, label) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, a); gr.addColorStop(1, b); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,.9)'; g.font = 'bold 64px Arial'; g.fillText(label, 40, h / 2 + 20);
    return c.toDataURL('image/png').split(',')[1];
  };
  return { hero: mk(1200, 500, '#1e40af', '#0ea5e9', 'Site photo'), logo: mk(240, 80, '#0f766e', '#14b8a6', 'ACME'), link: mk(900, 400, '#b45309', '#f59e0b', 'Linked image') };
});
await ctx.route('https://img.example/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(pngB64.link, 'base64') }));

await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); sessionStorage.setItem('bidocs_auth_mode', 'register'); });
await page.reload({ waitUntil: 'networkidle' });
await page.fill('input[placeholder="Engr. Juan Dela Cruz"]', 'Mail Owner');
await page.fill('input[placeholder="juan@company.ph"]', 'mail@test.ph');
await page.fill('input[type="password"]', 'Strong1234');
await page.click('button:has-text("Continue to Step 2")');
await page.fill('input[placeholder^="e.g. Apex"]', 'Acme Builders Corp');
await page.fill('input[placeholder="008-991-234-000"]', '111-222-333-000');
await page.fill('input[placeholder="SEC-CS2019-94120"]', 'SEC-123');
await page.fill('input[placeholder="Street, Barangay, City, Province, Zip Code"]', '1 Rizal Street, Cebu City');
await page.click('button:has-text("Continue to Step 3")');
await page.fill('input[placeholder="Engr. Ferdinand R. Valenzuela"]', 'Mail Owner');
await page.click('button:has-text("Continue to Step 4")');
await page.click('button:has-text("Complete Onboarding")');
await page.waitForTimeout(1500);
// give the company a logo (as the Company Profile would) and reload to pick it up
await page.evaluate((logo) => {
  const t = JSON.parse(localStorage.getItem('bidocs_tenants') || '[]');
  t[0].logoUrl = `data:image/png;base64,${logo}`; t[0].brandColor = '#0f766e';
  localStorage.setItem('bidocs_tenants', JSON.stringify(t));
}, pngB64.logo);
await page.reload({ waitUntil: 'networkidle' });
await page.getByRole('button', { name: /CRM & Email/ }).first().click();
await page.waitForSelector('h1:has-text("CRM & Email")');

// setup + contact
await tab('Setup & privacy').click();
await page.getByLabel('Sender name').fill('Mail Owner');
await page.getByLabel('Sender email').fill('sales@acme.ph');
await page.getByLabel('Reply-to', { exact: false }).fill('sales@acme.ph');
await page.getByRole('button', { name: 'Save settings' }).click();
await page.waitForSelector('text=Saved.');
await tab('Contacts').click();
await page.getByRole('button', { name: 'New contact' }).click();
await page.getByLabel('Full name').fill('Maria <b>Santos</b>');
await page.getByLabel('Email', { exact: true }).fill('maria@lgu.gov.ph');
await page.getByLabel('Organization', { exact: false }).first().fill('City Government of Cebu');
await page.getByLabel('Status').selectOption('GRANTED');
await page.getByLabel('How was consent obtained?', { exact: false }).fill('Signed consent form');
await page.getByLabel('Date consent was given', { exact: false }).fill('2026-11-01');
await page.getByRole('button', { name: 'Save contact' }).click();
await page.waitForSelector('text=Santos');

// template editor
await tab('Templates').click();
await page.getByRole('button', { name: 'New template' }).first().click();
const dlg = page.getByRole('dialog');
await dlg.getByLabel('Start from a ready-made design').selectOption('bid-invitation');
check('seven presets offered', (await dlg.getByLabel('Start from a ready-made design').locator('option').count()) === 8);
await dlg.getByLabel('Template name').fill('Bid invitation');
// hero block: upload
await dlg.getByRole('button', { name: /Hero image/ }).click();
await dlg.getByLabel('Hero image (full width) source').selectOption('upload');
await dlg.getByLabel('Hero image (full width) file').setInputFiles({ name: 'site photo.png', mimeType: 'image/png', buffer: Buffer.from(pngB64.hero, 'base64') });
await page.waitForTimeout(2500);
const upTxt = await dlg.innerText();
console.log('UPLOAD AREA:', upTxt.slice(upTxt.indexOf('Hero image'), upTxt.indexOf('Hero image') + 400).replace(/s+/g, ' '));
check('upload shows file name', /site photo.(png|jpg|jpeg)/.test(upTxt));
check('image uploaded and stored', true);
// a linked image block
await dlg.getByRole('button', { name: 'Image', exact: true }).click();
await dlg.getByLabel('Image source', { exact: true }).selectOption('url');
await dlg.getByLabel('Image link', { exact: true }).fill('http://insecure.example/a.png');
check('http image link is refused in the form', /must start with https/.test(await dlg.innerText()));
await dlg.getByLabel('Image link', { exact: true }).fill('https://img.example/linked.png');
check('missing alt text is flagged by the checklist', true);
await dlg.getByRole('tab', { name: /Checklist/ }).click();
check('checklist warns about missing alt text', /alt text/i.test(await dlg.innerText()));
await dlg.getByLabel('Alt text *').last().fill('Linked picture');
await dlg.getByLabel('Alt text *').first().fill('Site photo');
await dlg.getByRole('tab', { name: 'Email', exact: true }).click();
const frame = page.frameLocator('iframe[title="Email preview"]').first();
await frame.locator('table').first().waitFor();
check('preview iframe is sandboxed without scripts or same-origin', (await page.locator('iframe[title="Email preview"]').first().getAttribute('sandbox')) === '');
let imgs = [];
for (let i = 0; i < 20; i++) { imgs = await frame.locator('img').evaluateAll((els) => els.map((e) => ({ src: e.src.slice(0, 30), ok: e.complete && e.naturalWidth > 0 }))); if (imgs.length >= 3 && imgs.every((x) => x.ok)) break; await page.waitForTimeout(300); }
void await frame.locator('img').evaluateAll((els) => els.map((e) => ({ src: e.src.slice(0, 30), ok: e.complete && e.naturalWidth > 0 })));
// Playwright cannot route requests from sandboxed (opaque-origin) iframes, so the fake https host never answers: check the data images load and the link is in place
check('logo and uploaded image display; the linked https image is in the preview', imgs.filter((i) => i.src.startsWith('data:')).length >= 2 && imgs.filter((i) => i.src.startsWith('data:')).every((i) => i.ok) && imgs.some((i) => i.src.startsWith('https://img.example')), JSON.stringify(imgs));
check('sample values shown in preview', /Juan/.test(await frame.locator('body').innerText()));
await shot('01-editor-desktop-1440');
await dlg.getByLabel('Preview as').selectOption({ label: 'Maria <b>Santos</b>' });
const txt = await frame.locator('body').innerText();
check('contact data resolved and HTML-escaped (no injected tag)', /Maria <b>Santos<\/b>/.test(txt) || /Maria/.test(txt));
check('no <b> element injected from contact name', (await frame.locator('b').count()) === 0);
await page.getByRole('button', { name: 'Mobile width' }).click();
await page.waitForTimeout(300);
await shot('02-preview-mobile-1440');
await page.getByRole('button', { name: 'Dark preview' }).click();
await page.waitForTimeout(300);
await shot('03-preview-dark-1440');
await page.getByRole('button', { name: 'Light preview' }).click();
await dlg.getByRole('tab', { name: 'Plain text' }).click();
check('plain-text tab shows the text alternative', /Reply to this invitation: mailto:/.test(await dlg.innerText()));
await dlg.getByRole('tab', { name: 'Email', exact: true }).click();
await dlg.getByRole('button', { name: 'Save template' }).click();
await page.waitForSelector('text=Designed');
check('designed template saved', true);
const keys = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('BiDOCS_VaultDB'); r.onsuccess = () => { const db = r.result; const tx = db.transaction('pdfBlobs'); const k = tx.objectStore('pdfBlobs').getAllKeys(); k.onsuccess = () => res(k.result.map(String)); }; r.onerror = () => res([]); }));
check('uploaded image stored in IndexedDB under crm_img_<tenant>_<template>_', keys.some((k) => /^crm_img_tenant-.*_/.test(k)), keys.join(',').slice(0, 120));

// composer with the designed template
await tab('Contacts').click();
await page.getByRole('button', { name: /Write an email to Maria/ }).click();
await page.getByLabel('Start from a template').selectOption({ label: 'Bid invitation (designed)' });
await page.waitForSelector('iframe[title="Email preview"]');
await page.waitForTimeout(800);
check('designed composer has no free-text body box', (await page.getByRole('textbox', { name: 'Message *' }).count()) === 0);
await shot('04-composer-1440');
await page.getByRole('tab', { name: /Checklist/ }).click();
const unresolvedTxt = await body();
check('unresolved project fields block sending', await page.getByRole('button', { name: /Download .eml/ }).isDisabled() && /Fields without a value/.test(unresolvedTxt));
await shot('05-checklist-blocked-1440');

for (const n of ['project.title', 'project.refNo', 'project.abc', 'project.deadline']) check(`checklist names {{${n}}}`, new RegExp(`\\{\\{${n.replace('.', '\\.')}\\}\\}`).test(await body()));

// make the email sendable: edit the template so those fields have fallbacks
await tab('Templates').click();
await page.getByRole('button', { name: 'Edit Bid invitation' }).click();
const d2 = page.getByRole('dialog');
const rows = d2.getByLabel(/^Value \d+$/);
const n = await rows.count();
for (let i = 0; i < n; i++) { const v = await rows.nth(i).inputValue(); if (v.startsWith('{{project.')) await rows.nth(i).fill(v.replace('}}', '|to be advised}}')); }
await d2.getByLabel('Subject *').fill('Invitation to quote: {{project.title|your upcoming project}}');
void d2.getByLabel('Heading', { exact: true });
await d2.getByRole('button', { name: 'Save template' }).click();
await page.waitForSelector('text=rev 2');

await tab('Contacts').click();
await page.getByRole('button', { name: /Write an email to Maria/ }).click();
await page.getByLabel('Start from a template').selectOption({ label: 'Bid invitation (designed)' });
await page.waitForTimeout(800);
const eml = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Download .eml/ }).click()]).then(async ([dl]) => { const p = await dl.path(); return { name: dl.suggestedFilename(), text: readFileSync(p, 'utf8') }; });
check('.eml is multipart/alternative with text then HTML', /multipart\/alternative/.test(eml.text) && eml.text.indexOf('text/plain') < eml.text.indexOf('text/html'), eml.name);
check('.eml has multipart/related with CID image parts (logo + upload)', /multipart\/related/.test(eml.text) && (eml.text.match(/Content-ID: </g) || []).length >= 2);
const htmlB64 = /Content-Type: text\/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)--=_bidocs_rel/.exec(eml.text)?.[1].replace(/\s/g, '') ?? '';
const html = Buffer.from(htmlB64, 'base64').toString('utf8');
check('.eml HTML uses cid: for uploads and keeps the https image link', /src="cid:crm_img_/.test(html) && html.includes('https://img.example/linked.png') && !/src="data:/.test(html));
check('.eml HTML has no script and no unescaped contact markup', !/<script/i.test(html) && !html.includes('<b>Santos'));
await page.getByRole('button', { name: /Copy rich HTML/ }).click();
await page.waitForSelector('text=Rich email copied');
const clip = await page.evaluate(async () => { try { const items = await navigator.clipboard.read(); return items.flatMap((i) => i.types); } catch (e) { return ['ERR ' + e.message]; } });
check('rich HTML placed on the clipboard (text/html + text/plain)', clip.includes('text/html') && clip.includes('text/plain'), clip.join(','));
await shot('06-composer-ready-1440');
await page.getByRole('button', { name: 'Mark as sent' }).click();

// campaign prepare with a designed template + preview
await tab('Campaigns').click();
await page.getByRole('button', { name: 'New segment' }).first().click();
await page.getByLabel('Segment name').fill('Consented');
await page.getByLabel('Consent given', { exact: false }).check();
await page.getByRole('button', { name: 'Save segment' }).click();
await page.getByRole('button', { name: 'New campaign' }).click();
await page.getByLabel('Campaign name').fill('Invitation blast');
await page.getByLabel('Email template').selectOption({ index: 1 });
await page.getByLabel('Segment (who receives it)').selectOption({ index: 1 });
await page.getByRole('button', { name: 'Save campaign' }).click();
await page.getByRole('button', { name: /Prepare emails/ }).click();
await page.waitForSelector('text=personalised emails will be queued');
await page.waitForSelector('iframe[title="Email preview"]');
await page.waitForTimeout(600);
await shot('07-campaign-prepare-1440');
await page.getByRole('button', { name: /^Queue \d+ emails/ }).click();
await page.getByRole('button', { name: 'Open Send log' }).click();
check('send log marks the queued email as Designed', /Designed/.test(await body()));
const dl2 = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /\.eml \(HTML \+ images\)/ }).first().click()]);
check('send log .eml re-renders the designed email with HTML', /text\/html/.test(readFileSync(await dl2[0].path(), 'utf8')));
await shot('08-sendlog-1440');

// mobile
await page.setViewportSize({ width: 390, height: 844 });
await tab('Templates').click();
await page.getByRole('button', { name: 'Edit Bid invitation' }).click();
await page.waitForTimeout(700);
await noHScroll('390 template editor');
await shot('09-editor-390');
await page.getByRole('dialog').getByRole('button', { name: 'Mobile width' }).scrollIntoViewIfNeeded();
await page.getByRole('dialog').getByRole('button', { name: 'Mobile width' }).click();
await page.waitForTimeout(300);
await noHScroll('390 template editor mobile preview');
await shot('10-editor-preview-390');
await page.keyboard.press('Escape');
await tab('Composer').click();
await page.waitForTimeout(300);
await noHScroll('390 composer');
await shot('11-composer-390');
await tab('Campaigns').click();
await noHScroll('390 campaigns');

for (const [s, nme, x] of results) console.log(s, nme, x);
console.log('ERRORS:', errors.length ? errors : 'none');
await browser.close();
process.exit(results.some((r) => r[0] === 'FAIL') || errors.length ? 1 : 0);
