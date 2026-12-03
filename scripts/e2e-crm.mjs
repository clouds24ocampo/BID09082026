import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

// Usage: npx vite --port 5307 --strictPort   (then)   node scripts/e2e-crm.mjs
// Registers a throw-away company, exercises the CRM tab end to end, screenshots 1440 and 390 widths.
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5307/';
const OUT = process.env.SHOTS || 'scripts/screenshots/crm';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true, args: ['--no-sandbox', '--disable-gpu'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(BASE).origin }).catch(() => {});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()); });
const results = [];
const check = (name, ok, extra = '') => { results.push([ok ? 'PASS' : 'FAIL', name, extra]); };
const body = async () => (await page.innerText('body')).replace(/\s+/g, ' ');
const noHScroll = async (label) => {
  const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, main: Math.max(...[...document.querySelectorAll('main')].map((m) => m.scrollWidth - m.clientWidth)) }));
  check(`no horizontal scroll: ${label}`, r.sw <= r.cw + 1 && r.main <= 1, JSON.stringify(r));
};
const shot = async (name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
const tab = (name) => page.getByRole('tab', { name });

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); sessionStorage.setItem('bidocs_auth_mode', 'register'); });
await page.reload({ waitUntil: 'networkidle' });
await page.fill('input[placeholder="Engr. Juan Dela Cruz"]', 'Crm Owner');
await page.fill('input[placeholder="juan@company.ph"]', 'crm@test.ph');
await page.fill('input[type="password"]', 'Strong1234');
await page.click('button:has-text("Continue to Step 2")');
await page.fill('input[placeholder^="e.g. Apex"]', 'Crm Builders Corp');
await page.fill('input[placeholder="008-991-234-000"]', '111-222-333-000');
await page.fill('input[placeholder="SEC-CS2019-94120"]', 'SEC-123');
await page.fill('input[placeholder="Street, Barangay, City, Province, Zip Code"]', '1 Rizal Street, Cebu City');
await page.click('button:has-text("Continue to Step 3")');
await page.fill('input[placeholder="Engr. Ferdinand R. Valenzuela"]', 'Crm Owner');
await page.click('button:has-text("Continue to Step 4")');
await page.click('button:has-text("Complete Onboarding")');
await page.waitForTimeout(1500);

// open the CRM tab
await page.getByRole('button', { name: /CRM & Email/ }).first().click();
await page.waitForSelector('h1:has-text("CRM & Email")');
check('CRM tab opens', true);
check('empty state, no sample data', /No contacts yet/.test(await body()));
await noHScroll('1440 empty');
await shot('01-contacts-empty-1440');

// contact with consent
await page.getByRole('button', { name: 'New contact' }).click();
await page.getByLabel('Full name').fill('Maria Santos');
await page.getByLabel('Email', { exact: true }).fill('maria@lgu.gov.ph');
await page.getByLabel('Position').fill('BAC Secretariat Head');
await page.getByLabel('Organization', { exact: false }).first().fill('City Government of Cebu');
await page.getByRole('dialog').getByLabel('Tags', { exact: false }).fill('lgu, region-7');
await page.getByLabel('Status').selectOption('GRANTED');
await page.getByLabel('How was consent obtained?', { exact: false }).fill('Signed consent form');
await page.getByLabel('Date consent was given', { exact: false }).fill('2026-11-01');
await page.getByRole('button', { name: 'Save contact' }).click();
await page.waitForSelector('text=Maria Santos');
check('contact created with consent badge', /Consent given/.test(await body()));

// contact without consent
await page.getByRole('button', { name: 'New contact' }).click();
await page.getByLabel('Full name').fill('Pedro Reyes');
await page.getByLabel('Email', { exact: true }).fill('pedro@supplier.ph');
await page.getByRole('button', { name: 'Save contact' }).click();
await page.waitForSelector('text=Pedro Reyes');
check('2 contacts listed', (await page.locator('li:has-text("@")').count()) >= 2);

// duplicate email refused
await page.getByRole('button', { name: 'New contact' }).click();
await page.getByLabel('Full name').fill('Dup');
await page.getByLabel('Email', { exact: true }).fill('MARIA@lgu.gov.ph');
await page.getByRole('button', { name: 'Save contact' }).click();
check('duplicate email refused', /already exists/.test(await body()));
await page.keyboard.press('Escape');

// CSV import
const csv = 'name,email,consent_status,consent_source,consent_date\r\n"Doe, John",john@x.ph,yes,web form,2026-10-10\r\nBad,not-an-email,,,\r\n';
await page.getByRole('button', { name: 'Import CSV' }).click();
await page.getByLabel('CSV file').setInputFiles({ name: 'c.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
await page.waitForSelector('text=ready to import');
check('csv preview shows skipped row', /1 ready to import, 1 skipped/.test(await body()));
await page.getByRole('button', { name: /Import 1 contacts/ }).click();
await page.waitForSelector('text=Doe, John');
// CSV export
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).first().click()]);
check('csv export downloads', /crm-contacts-.*\.csv/.test(dl.suggestedFilename()));
await shot('02-contacts-1440');

// setup: sender details
await tab('Setup & privacy').click();
await page.getByLabel('Sender name').fill('Crm Owner');
await page.getByLabel('Sender email').fill('sales@crm.ph');
await page.getByLabel('Reply-to', { exact: false }).fill('sales@crm.ph');
await page.getByRole('button', { name: 'Save settings' }).click();
await page.waitForSelector('text=Saved.');
check('provider shows Not connected', /Not connected/.test(await body()));
await shot('03-setup-1440');

// template
await tab('Templates').click();
await page.getByRole('button', { name: 'New template' }).first().click();
await page.getByLabel('Kind of template').selectOption('plain');
await page.getByLabel('Start from a ready-made text').selectOption({ index: 2 });
await page.getByRole('button', { name: 'Save template' }).click();
await page.waitForSelector('text=Introduction to a procuring entity');
check('template saved', true);

// segment + campaign
await tab('Campaigns').click();
await page.getByRole('button', { name: 'New segment' }).first().click();
await page.getByLabel('Segment name').fill('Consented LGUs');
await page.getByLabel('Consent given', { exact: false }).check();
check('segment live count shows eligible', /can receive a campaign/.test(await body()));
await page.getByRole('button', { name: 'Save segment' }).click();
await page.getByRole('button', { name: 'New campaign' }).click();
await page.getByLabel('Campaign name').fill('Intro blast');
await page.getByLabel('Email template').selectOption({ index: 1 });
await page.getByLabel('Segment (who receives it)').selectOption({ index: 1 });
await page.getByRole('button', { name: 'Save campaign' }).click();
await page.getByRole('button', { name: /Prepare emails/ }).click();
await page.waitForSelector('text=personalised emails will be queued');
await shot('04-campaign-prepare-1440');
const prepText = await body();
console.log('PREP:', await page.getByRole('dialog').innerText());
check('campaign leaves out the contact without consent', /left out/.test(prepText));
await page.getByRole('button', { name: /^Queue \d+ emails/ }).click();
await page.waitForSelector('text=are queued in the');
await page.getByRole('button', { name: 'Open Send log' }).click();
check('send log lists queued marketing email with footer', /Queued/.test(await body()));
await page.locator('summary:has-text("View message")').first().click();
const logText = await body();
check('footer has unsubscribe + RA 10173', /UNSUBSCRIBE/.test(logText) && /RA 10173/.test(logText));
await page.getByRole('button', { name: 'Mark sent' }).first().click();
await page.waitForSelector('text=Sent manually');
check('mark sent works', true);
await shot('05-sendlog-1440');

// composer: eml + audit
await tab('Contacts').click();
await page.getByRole('button', { name: /Write an email to Maria Santos/ }).click();
await page.waitForSelector('text=Final message');
await page.getByRole('textbox', { name: 'Subject *' }).fill('Quotation for road project');
await page.getByRole('textbox', { name: 'Message *' }).fill('Good day {{contact.firstName}}, total {{quotation.total}}');
check('unresolved field blocks sending', await page.getByRole('button', { name: 'Download .eml' }).isDisabled());
await page.getByRole('textbox', { name: 'Message *' }).fill('Good day Maria,\nPlease see our offer.');
const [eml] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download .eml' }).click()]);
check('.eml downloaded', eml.suggestedFilename().endsWith('.eml'));
check('provider button disabled (Not connected)', await page.getByRole('button', { name: /Send through provider/ }).isDisabled());
await page.getByRole('button', { name: 'Mark as sent' }).click();
await shot('06-composer-1440');

// pipeline + opt-out
await tab('Pipeline').click();
await page.getByRole('button', { name: 'New deal' }).first().click();
await page.getByLabel('Deal title').fill('Road widening supply');
await page.getByLabel('Value').fill('1,250,000.50');
await page.getByRole('button', { name: 'Save deal' }).click();
await page.waitForSelector('text=Road widening supply');
check('deal total exact in centavos', /₱1,250,000\.50/.test(await body()));
await shot('07-pipeline-1440');

await tab('Contacts').click();
await page.getByRole('button', { name: /Record opt-out for Maria Santos/ }).click();
await page.getByLabel('How did they ask to stop?', { exact: false }).fill('Replied UNSUBSCRIBE');
await page.getByRole('button', { name: 'Record opt-out', exact: true }).click();
await page.waitForSelector('text=Do-not-email list');
check('opt-out puts contact on do-not-email list', true);

// storage + audit
const keys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('bidocs_crm_')));
const tenantKeyOk = await page.evaluate(() => { const t = JSON.parse(localStorage.getItem('bidocs_tenants') || '[]')[0]?.id; return Object.keys(localStorage).filter((k) => k.startsWith('bidocs_crm_')).every((k) => k.includes(t)); });
check('one key per record under bidocs_crm_<tenant>_', keys.length > 10 && tenantKeyOk, `${keys.length} keys`);
const audit = await page.evaluate(() => { const t = JSON.parse(localStorage.getItem('bidocs_tenants') || '[]')[0]?.id; const a = JSON.parse(localStorage.getItem('bidocs:audit_trail:' + t) || '[]'); return { crm: a.filter((x) => x.entityType === 'CRM').length, pii: JSON.stringify(a).includes('maria@lgu.gov.ph') }; });
check('audit entries written, no personal data in them', audit.crm >= 8 && !audit.pii, JSON.stringify(audit));

// mobile
await page.setViewportSize({ width: 390, height: 844 });
for (const [id, name] of [['Contacts', '08-contacts-390'], ['Pipeline', '09-pipeline-390'], ['Composer', '10-composer-390'], ['Campaigns', '11-campaigns-390'], ['Send log', '12-log-390'], ['Setup & privacy', '13-setup-390']]) {
  await tab(id).click();
  await page.waitForTimeout(250);
  await noHScroll(`390 ${id}`);
  await shot(name);
}
await tab('Contacts').click();
await page.getByRole('button', { name: 'New contact' }).click();
await page.waitForTimeout(250);
await noHScroll('390 contact form');
await shot('14-contact-form-390');
await page.keyboard.press('Escape');
await page.setViewportSize({ width: 1440, height: 900 });
await tab('Templates').click();
await page.getByRole('button', { name: 'New template' }).first().click();
await page.waitForTimeout(250);
await shot('15-template-editor-1440');

for (const [s, n, x] of results) console.log(s, n, x);
console.log('ERRORS:', errors.length ? errors : 'none');
await browser.close();
process.exit(results.some((r) => r[0] === 'FAIL') || errors.length ? 1 : 0);
