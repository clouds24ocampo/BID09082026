import { describe, it, expect, beforeEach } from 'vitest';
import {
  renderEmail, safeLink, safeImageUrl, moveBlock, removeBlock, newBlock, blocksToPlainBody, imageKeysOf, contrast, readableOn, normalizeTheme, PALETTE, SAMPLE_VALUES,
  type EmailBlock, type RenderCtx, type EmailSpec,
} from '../crmEmail';
import { PRESETS, instantiate } from '../crmPresets';
import { buildEml } from '../crmSend';
import { DEFAULT_SETTINGS, MERGE_FIELDS, type CrmSettings } from '../crmCore';
import { createRecord, listRecords, updateRecord } from '../crmStore';

const mem: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in mem ? mem[k] : null), setItem: (k: string, v: string) => { mem[k] = String(v); }, removeItem: (k: string) => { delete mem[k]; },
  key: (i: number) => Object.keys(mem)[i] ?? null, get length() { return Object.keys(mem).length; }, clear: () => { for (const k of Object.keys(mem)) delete mem[k]; },
};

const settings: CrmSettings = { ...DEFAULT_SETTINGS, senderName: 'Ana', senderEmail: 'ana@acme.ph', replyTo: 'ana@acme.ph', mailingAddress: '1 Rizal St, Cebu', privacyContactEmail: 'dpo@acme.ph' };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const ctx = (o: Partial<RenderCtx> = {}): RenderCtx => ({
  values: { ...SAMPLE_VALUES }, settings, company: { name: 'ACME Builders', address: '1 Rizal St' }, purpose: 'DIRECT', images: {}, mode: 'data', ...o,
});
const spec = (blocks: EmailBlock[], o: Partial<EmailSpec> = {}): EmailSpec => ({ subject: 'Hello {{contact.firstName}}', preheader: 'Short preview text for the inbox row', blocks, theme: normalizeTheme(undefined), ...o });
const b = (type: Parameters<typeof newBlock>[0], patch: Record<string, unknown> = {}) => ({ ...newBlock(type), ...patch }) as EmailBlock;

describe('renderer safety', () => {
  const EVIL = '<script>alert(1)</script><img src=x onerror=alert(1)> "quoted" \'single\'';

  it('never emits script, on* handlers or raw HTML from block text, alt text or merge values', () => {
    const blocks = [
      b('heading', { text: EVIL }), b('text', { text: `${EVIL}\n\n{{contact.name}}` }), b('button', { label: EVIL, url: "https://ok.example/path?a=1&b=2" }),
      b('image', { image: { kind: 'url', url: 'https://img.example/a.png' }, alt: EVIL, caption: EVIL }),
      b('quote', { text: EVIL, author: EVIL }), b('summary', { title: EVIL, rows: [{ label: EVIL, value: '{{contact.name}}' }] }),
    ];
    const r = renderEmail(spec(blocks, { subject: EVIL, preheader: EVIL }), ctx({ values: { ...SAMPLE_VALUES, 'contact.name': '<img src=x onerror=alert(2)>' } }));
    expect(r.html).not.toMatch(/<script/i);
    // attribute NAMES only: blank out quoted values first (escaped text may legitimately contain the word onerror=)
    expect(r.html.replace(/"[^"]*"/g, '""')).not.toMatch(/<[^>]*\son\w+\s*=/i);
    expect(r.html).not.toContain('<img src=x');
    expect(r.html).toContain('&lt;script&gt;');
    expect(r.html).toContain('&lt;img src=x onerror=alert(2)&gt;');
    expect(r.html).toContain("href=\"https://ok.example/path?a=1&amp;b=2\"");
  });

  it('accepts only http(s), mailto and tel links', () => {
    for (const u of ['https://a.example/x', 'http://a.example', 'mailto:a@b.ph', 'tel:+639171234567']) expect(safeLink(u)).toBe(u);
    for (const u of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>x</b>', 'vbscript:x', 'file:///c:/x', '//evil.example', 'https://a b', 'https://x"onmouseover="y', '', ' ']) expect(safeLink(u)).toBeNull();
  });

  it('accepts only https image links', () => {
    expect(safeImageUrl('https://a.example/p.jpg')).toBe('https://a.example/p.jpg');
    for (const u of ['http://a.example/p.jpg', 'data:image/png;base64,AAAA', 'javascript:x', 'https://a b/p.jpg']) expect(safeImageUrl(u)).toBeNull();
  });

  it('refuses to render an unsafe button link and reports it as an error', () => {
    const r = renderEmail(spec([b('button', { label: 'Click', url: 'javascript:alert(1)' })]), ctx());
    expect(r.html).not.toMatch(/javascript:/i);
    expect(r.issues.some((i) => i.code === 'bad-link' && i.level === 'error')).toBe(true);
  });

  it('refuses an http or non-image-url picture', () => {
    const r = renderEmail(spec([b('hero', { image: { kind: 'url', url: 'http://insecure.example/p.png' }, alt: 'x' })]), ctx());
    expect(r.html).not.toContain('insecure.example');
    expect(r.issues.some((i) => i.code === 'bad-image-url')).toBe(true);
  });
});

describe('merge fields in designed emails', () => {
  it('resolves fields and fallbacks; an empty field is reported, stays visible and blocks via an error', () => {
    const r = renderEmail(spec([b('text', { text: 'Hi {{contact.firstName}} {{org.address}} {{quotation.refNo|n/a}}' })], { subject: 'S' }), ctx({ values: { 'contact.firstName': 'Maria' } }));
    expect(r.text).toContain('Hi Maria {{org.address}} n/a');
    expect(r.missing).toEqual(['org.address']);
    expect(r.issues.some((i) => i.code === 'unresolved' && i.level === 'error')).toBe(true);
  });
  it('flags unknown fields, and highlights unresolved ones only in preview mode', () => {
    const s = spec([b('text', { text: '{{nope.field}} {{org.name}}' })], { subject: 'S' });
    const plain = renderEmail(s, ctx({ values: {} }));
    expect(plain.unknown).toEqual(['nope.field']);
    expect(plain.html).not.toContain('<mark');
    expect(renderEmail(s, ctx({ values: {}, highlight: true })).html).toContain('<mark');
  });
});

describe('structure and plain text', () => {
  const blocks = [b('header'), b('heading', { text: 'Big news' }), b('text', { text: 'First paragraph.\n\nSecond one.' }), b('button', { label: 'Open it', url: 'https://x.example' }), b('divider'), b('quote', { text: 'Great', author: 'Ann' }),
    b('summary', { title: 'Card', rows: [{ label: 'Total', value: '{{quotation.total}}' }] }), b('columns', { left: { heading: 'L', text: 'left text', image: { kind: 'none' }, alt: '' }, right: { heading: 'R', text: 'right text', image: { kind: 'none' }, alt: '' } })];
  const r = renderEmail(spec(blocks), ctx());

  it('is table based, 600px, inline styled, with preheader, dark-mode meta and responsive rules', () => {
    expect(r.html).toContain('<table role="presentation"');
    expect(r.html).toContain('width="600"');
    expect(r.html).toContain('max-width:600px');
    expect(r.html).toContain('name="color-scheme" content="light dark"');
    expect(r.html).toContain('@media (prefers-color-scheme:dark)');
    expect(r.html).toContain('@media only screen and (max-width:620px)');
    expect(r.html).toMatch(/display:none;max-height:0;overflow:hidden[^>]*>Short preview text/);
    expect(r.html).toContain('<h1 class="em-ink" style=');
    expect(r.html).not.toMatch(/display:\s*(flex|grid)/);
  });
  it('forces the dark rules without a media query for the dark preview', () => {
    const d = renderEmail(spec(blocks), ctx({ dark: true }));
    expect(d.html).not.toContain('@media (prefers-color-scheme:dark)');
    expect(d.html).toContain('.em-bg{background:#0b1220 !important}');
  });
  it('builds a bulletproof button: cell background + padded bordered link', () => {
    expect(r.html).toMatch(/<td bgcolor="#1e40af" style="background:#1e40af;border-radius:6px;mso-padding-alt:14px 28px"><a href="https:\/\/x\.example" style="display:inline-block;padding:14px 28px;border:1px solid #1e40af/);
  });
  it('creates a real plain-text alternative: no tags, buttons with their link, footer included', () => {
    expect(r.text).not.toMatch(/<[a-z/][^>]*>/i);
    expect(r.text).toContain('BIG NEWS');
    expect(r.text).toContain('First paragraph.\n\nSecond one.');
    expect(r.text).toContain('Open it: https://x.example');
    expect(r.text).toContain('Total: ₱987,654.32');
    expect(r.text).toContain('"Great" - Ann');
    expect(r.text).toContain('ACME Builders');
    expect(r.text).toContain('1 Rizal St, Cebu');
  });
  it('promotional footer carries opt-out and privacy lines; direct does not', () => {
    const m = renderEmail(spec(blocks), ctx({ purpose: 'MARKETING' }));
    expect(m.html).toContain('UNSUBSCRIBE');
    expect(m.text).toContain('RA 10173');
    expect(r.text).not.toContain('UNSUBSCRIBE');
  });
  it('stores a plain body without footer so older plain-text code paths keep working', () => {
    const body = blocksToPlainBody([b('heading', { text: 'Hello {{contact.name}}' }), b('text', { text: 'Body' })]);
    expect(body).toBe('HELLO {{CONTACT.NAME}}\n\nBody'.replace('{{CONTACT.NAME}}', '{{contact.name}}'.toUpperCase()));
    expect(body).not.toContain('--');
  });
});

describe('images', () => {
  const up = b('hero', { image: { kind: 'upload', key: 'crm_img_t_x_1', mime: 'image/png', name: 'My Photo.png' }, alt: 'Site photo' });
  const images = { crm_img_t_x_1: { dataUrl: PNG, mime: 'image/png' } };

  it('embeds uploads as data URIs for preview / rich copy', () => {
    const r = renderEmail(spec([up]), ctx({ images }));
    expect(r.html).toContain(`src="${PNG}"`);
    expect(r.images).toEqual([]);
  });
  it('turns uploads into cid references plus an attachment list for the .eml', () => {
    const r = renderEmail(spec([up, up]), ctx({ images, mode: 'cid' }));
    expect(r.html).toContain('src="cid:crm_img_t_x_1@bidocs"');
    expect(r.html).not.toContain('data:image');
    expect(r.images).toHaveLength(1);
    expect(r.images[0]).toMatchObject({ cid: 'crm_img_t_x_1@bidocs', mime: 'image/png', filename: 'My_Photo.png' });
    expect(imageKeysOf([up])).toEqual(['crm_img_t_x_1']);
  });
  it('reports an upload that is missing on this device and a header without a logo', () => {
    const r = renderEmail(spec([b('header'), up]), ctx());
    expect(r.issues.map((i) => i.code)).toEqual(expect.arrayContaining(['missing-image', 'no-logo']));
  });
  it('uses the company logo in the header and rejects non-image data', () => {
    expect(renderEmail(spec([b('header')]), ctx({ company: { name: 'A', address: '', logoDataUrl: PNG } })).html).toContain(`src="${PNG}"`);
    const bad = renderEmail(spec([b('header')]), ctx({ company: { name: 'A', address: '', logoDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' } }));
    expect(bad.issues.some((i) => i.code === 'bad-image-type')).toBe(true);
    expect(bad.html).not.toContain('svg');
  });
});

describe('pre-send checklist', () => {
  const codes = (blocks: EmailBlock[], o: Partial<EmailSpec> = {}, c: Partial<RenderCtx> = {}) => renderEmail(spec(blocks, o), ctx(c)).issues.map((i) => i.code);

  it('warns about missing alt text, an empty preheader, a long or shouting subject, image-heavy mail and leftover [Edit] text', () => {
    const img = b('image', { image: { kind: 'url', url: 'https://i.example/a.png' }, alt: '' });
    expect(codes([img])).toEqual(expect.arrayContaining(['alt-missing', 'image-heavy']));
    expect(codes([b('text', { text: 'x' })], { preheader: '' })).toContain('preheader-empty');
    expect(codes([b('text', { text: 'x' })], { subject: 'a'.repeat(70) })).toContain('subject-long');
    expect(codes([b('text', { text: 'x' })], { subject: 'BUY NOW AND SAVE BIG' })).toContain('subject-caps');
    expect(codes([b('text', { text: 'x' })], { subject: 'Wow!! Great!!' })).toContain('subject-bang');
    expect(codes([b('text', { text: 'See [Edit: date] here' })])).toContain('placeholder-text');
  });
  it('errors on an empty subject, an empty design and promotional mail without address or opt-out contact', () => {
    expect(codes([b('text', { text: 'x' })], { subject: '' })).toContain('subject-empty');
    expect(codes([])).toContain('empty');
    expect(codes([b('text', { text: 'x' })], {}, { purpose: 'MARKETING', settings: DEFAULT_SETTINGS })).toEqual(expect.arrayContaining(['footer-address', 'footer-optout']));
    expect(codes([b('text', { text: 'x' })], {}, { purpose: 'MARKETING' })).not.toContain('footer-address');
  });
  it('warns when the HTML approaches the Gmail clipping size', () => {
    expect(codes([b('text', { text: 'word '.repeat(30000) })])).toContain('size');
  });
  it('a clean email has no errors', () => {
    const r = renderEmail(spec([b('heading', { text: 'Hello' }), b('text', { text: 'A real message with enough words to read well on any device. '.repeat(4) }), b('button', { label: 'Reply', url: 'mailto:{{sender.email}}' })]), ctx({ purpose: 'MARKETING' }));
    expect(r.issues.filter((i) => i.level === 'error')).toEqual([]);
  });
  it('palette colours keep white button text readable (WCAG AA)', () => {
    for (const p of PALETTE) expect(contrast(p.hex, readableOn(p.hex))).toBeGreaterThanOrEqual(4.5);
    expect(normalizeTheme({ accent: 'red; background:url(x)' as string }).accent).toBe('#1e40af');
  });
});

describe('block list operations', () => {
  const l = ['a', 'b', 'c'];
  it('moves blocks up and down and ignores moves past the ends', () => {
    expect(moveBlock(l, 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveBlock(l, 1, 1)).toEqual(['a', 'c', 'b']);
    expect(moveBlock(l, 0, -1)).toBe(l);
    expect(moveBlock(l, 2, 1)).toBe(l);
    expect(removeBlock(l, 1)).toEqual(['a', 'c']);
  });
});

describe('ready-made presets', () => {
  it('ships the seven requested presets, each renders cleanly with sample values and only known merge fields', () => {
    expect(PRESETS.map((p) => p.id)).toEqual(['bid-invitation', 'quotation-followup', 'project-update', 'thank-you-award', 'payment-reminder', 'newsletter', 'site-visit']);
    const known = new Set(MERGE_FIELDS.map((m) => m.key));
    for (const p of PRESETS) {
      const blocks = instantiate(p);
      expect(new Set(blocks.map((x) => x.id)).size).toBe(blocks.length);
      const r = renderEmail(spec(blocks, { subject: p.subject, preheader: p.preheader }), ctx({ values: { ...SAMPLE_VALUES, 'company.name': 'ACME', 'company.address': 'x' } }));
      expect(r.unknown, p.id).toEqual([]);
      expect(r.missing, p.id).toEqual([]);
      expect(r.issues.filter((i) => i.level === 'error'), p.id).toEqual([]);
      expect(JSON.stringify(p)).toMatch(/\{\{/);
      for (const m of JSON.stringify(p).matchAll(/\{\{\s*([\w.]+)/g)) expect(known.has(m[1]), `${p.id}: ${m[1]}`).toBe(true);
    }
  });
});

describe('.eml with HTML and inline images', () => {
  it('is multipart/alternative with text first, then multipart/related holding the HTML and the CID image', () => {
    const r = renderEmail(spec([b('hero', { image: { kind: 'upload', key: 'k1', mime: 'image/png', name: 'p.png' }, alt: 'x' }), b('text', { text: 'Hello' })]), ctx({ images: { k1: { dataUrl: PNG, mime: 'image/png' } }, mode: 'cid' }));
    const eml = buildEml({ fromEmail: 'a@b.ph', to: 'c@d.ph', subject: 'Hi ₱', body: r.text, html: r.html, images: r.images }, new Date('2026-11-20T00:00:00Z'), 'SEED');
    expect(eml).toContain('Content-Type: multipart/alternative; boundary="=_bidocs_alt_SEED"');
    expect(eml).toContain('Content-Type: multipart/related; boundary="=_bidocs_rel_SEED"');
    expect(eml.indexOf('text/plain')).toBeLessThan(eml.indexOf('text/html'));
    expect(eml).toContain('Content-ID: <k1@bidocs>');
    expect(eml).toContain('Content-Type: image/png; name="p.png"');
    expect(eml).toContain('Content-Disposition: inline; filename="p.png"');
    expect(eml.trimEnd().endsWith('--=_bidocs_alt_SEED--')).toBe(true);
    const htmlB64 = /Content-Type: text\/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)--=_bidocs_rel_SEED/.exec(eml)![1].replace(/\s/g, '');
    const html = Buffer.from(htmlB64, 'base64').toString('utf8');
    expect(html).toContain('src="cid:k1@bidocs"');
    expect(html).toContain('<!DOCTYPE html>');
    const imgB64 = /Content-Disposition: inline; filename="p.png"\r\n\r\n([\s\S]*?)--=_bidocs_rel_SEED--/.exec(eml)![1].replace(/\s/g, '');
    expect(`data:image/png;base64,${imgB64}`).toBe(PNG);
  });
  it('without html the message is the same simple text/plain as before', () => {
    const eml = buildEml({ to: 'c@d.ph', subject: 's', body: 'b' });
    expect(eml).toContain('Content-Type: text/plain; charset=UTF-8');
    expect(eml).not.toContain('multipart');
  });
});

describe('designed templates in the store', () => {
  const T = 'tenant-email-1';
  const actor = { id: 'u', name: 'Ana' };
  beforeEach(() => { localStorage.clear(); });

  it('saves a designed template with its generated plain body, keeps classic ones working, and rejects unsafe links', () => {
    const designed = createRecord(T, 'tpl', { name: 'D', subject: 'S', blocks: [b('text', { text: 'Hi {{contact.name}}' })], theme: normalizeTheme(undefined), body: blocksToPlainBody([b('text', { text: 'Hi {{contact.name}}' })]) }, actor);
    expect(designed.ok && designed.value.body).toBe('Hi {{contact.name}}');
    expect(createRecord(T, 'tpl', { name: 'Classic', subject: 'S', body: 'Plain {{contact.name}}' }, actor).ok).toBe(true);
    expect(createRecord(T, 'tpl', { name: 'Empty', subject: 'S', body: '' }, actor).ok).toBe(false);
    const evil = createRecord(T, 'tpl', { name: 'E', subject: 'S', body: 'x', blocks: [b('button', { url: 'javascript:alert(1)' })] }, actor);
    expect(evil.ok).toBe(false);
    const evilImg = createRecord(T, 'tpl', { name: 'E2', subject: 'S', body: 'x', blocks: [b('hero', { image: { kind: 'url', url: 'http://x.example/a.png' } })] }, actor);
    expect(evilImg.ok).toBe(false);
    expect(createRecord(T, 'tpl', { name: 'OK', subject: 'S', body: 'x', blocks: [b('button', { url: 'mailto:{{sender.email}}' })] }, actor).ok).toBe(true);
    expect(listRecords(T, 'tpl').map((t) => t.name)).toEqual(['D', 'Classic', 'OK']);
  });
  it('a designed template can be edited and a design-only template (no text body) is allowed', () => {
    const r = createRecord(T, 'tpl', { name: 'D', subject: 'S', body: '', blocks: [b('hero', { image: { kind: 'url', url: 'https://x.example/a.png' }, alt: 'a' })] }, actor);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(listRecords(T, 'tpl')).toHaveLength(1);
    expect(updateRecord(T, 'tpl', r.value.id, { subject: 'New' }, actor, 1).ok).toBe(true);
  });
});
