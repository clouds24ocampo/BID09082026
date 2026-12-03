/**
 * HTML email engine (pure, no storage, no React).
 *
 * A designed email is an ordered list of BLOCKS. `renderEmail` turns it into:
 *   - responsive, table-based, inline-CSS HTML (600px, dark-mode aware, hidden preheader),
 *   - a plain-text alternative built from the same blocks,
 *   - a list of embedded images (for CID attachments) and a pre-send checklist.
 *
 * Safety rules (tested): HTML is only ever built from escaped text and whitelisted attributes, so a template or a contact
 * field can never inject a <script>, an on* handler or a javascript: URL. Link URLs must be http(s), mailto or tel; image
 * URLs must be https. Colours come from a hex whitelist and fonts from a fixed list.
 */
import { complianceFooter, oneLine, renderTemplate, type CrmSettings, type SendPurpose } from './crmCore';

// ───────────────────────────── types ─────────────────────────────

export type Align = 'left' | 'center';
export type ImageRef =
  | { kind: 'none' }
  | { kind: 'url'; url: string }
  | { kind: 'upload'; key: string; mime: string; name: string }
  | { kind: 'logo' };
export interface ColumnData { heading: string; text: string; image: ImageRef; alt: string }
export interface SummaryRow { label: string; value: string }

export type BlockBody =
  | { type: 'header'; tagline: string }
  | { type: 'hero'; image: ImageRef; alt: string; link: string }
  | { type: 'heading'; text: string; align: Align }
  | { type: 'text'; text: string; align: Align }
  | { type: 'button'; label: string; url: string }
  | { type: 'image'; image: ImageRef; alt: string; link: string; caption: string }
  | { type: 'columns'; left: ColumnData; right: ColumnData }
  | { type: 'divider' }
  | { type: 'spacer'; height: number }
  | { type: 'quote'; text: string; author: string }
  | { type: 'summary'; title: string; rows: SummaryRow[] };
export type EmailBlock = { id: string } & BlockBody;
export type BlockType = BlockBody['type'];

export const BLOCK_LABEL: Record<BlockType, string> = {
  header: 'Header with logo', hero: 'Hero image', heading: 'Heading', text: 'Text', button: 'Button', image: 'Image', columns: 'Two columns',
  divider: 'Divider', spacer: 'Spacer', quote: 'Quote / testimonial', summary: 'Project / quotation card',
};

export type FontKey = 'sans' | 'serif' | 'verdana';
export const FONTS: Record<FontKey, { label: string; stack: string }> = {
  sans: { label: 'Arial / Helvetica (clean)', stack: "Arial, Helvetica, sans-serif" },
  serif: { label: 'Georgia (classic)', stack: "Georgia, 'Times New Roman', serif" },
  verdana: { label: 'Verdana / Tahoma (wide, readable)', stack: "Verdana, Tahoma, sans-serif" },
};
/** Small safe palette: every colour has enough contrast for white button text. */
export const PALETTE: { hex: string; label: string }[] = [
  { hex: '#1e40af', label: 'Royal blue' }, { hex: '#0f766e', label: 'Teal' }, { hex: '#047857', label: 'Green' }, { hex: '#b45309', label: 'Amber' },
  { hex: '#b91c1c', label: 'Red' }, { hex: '#6d28d9', label: 'Violet' }, { hex: '#be185d', label: 'Rose' }, { hex: '#1f2937', label: 'Charcoal' },
];
export interface EmailTheme { accent: string; font: FontKey }
export const DEFAULT_ACCENT = '#1e40af';
export const HEX_RE = /^#[0-9a-f]{6}$/i;
export const normalizeTheme = (t: Partial<EmailTheme> | undefined, fallbackAccent = DEFAULT_ACCENT): EmailTheme => ({
  accent: t?.accent && HEX_RE.test(t.accent) ? t.accent.toLowerCase() : HEX_RE.test(fallbackAccent) ? fallbackAccent.toLowerCase() : DEFAULT_ACCENT,
  font: t?.font && t.font in FONTS ? t.font : 'sans',
});

let seq = 0;
export const newBlockId = (): string => `b${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const none: ImageRef = { kind: 'none' };
const col = (): ColumnData => ({ heading: '', text: '', image: none, alt: '' });

export function newBlock(type: BlockType): EmailBlock {
  const id = newBlockId();
  switch (type) {
    case 'header': return { id, type, tagline: '' };
    case 'hero': return { id, type, image: none, alt: '', link: '' };
    case 'heading': return { id, type, text: '', align: 'left' };
    case 'text': return { id, type, text: '', align: 'left' };
    case 'button': return { id, type, label: 'Reply to this email', url: 'mailto:{{sender.email}}' };
    case 'image': return { id, type, image: none, alt: '', link: '', caption: '' };
    case 'columns': return { id, type, left: col(), right: col() };
    case 'divider': return { id, type };
    case 'spacer': return { id, type, height: 24 };
    case 'quote': return { id, type, text: '', author: '' };
    case 'summary': return { id, type, title: '', rows: [{ label: '', value: '' }] };
  }
}

/** Moves a block one step up (-1) or down (+1). Out-of-range moves return the list unchanged. */
export function moveBlock<T>(list: T[], index: number, dir: -1 | 1): T[] {
  const to = index + dir;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}
export const removeBlock = <T,>(list: T[], index: number): T[] => list.filter((_, i) => i !== index);

/** Every uploaded-image key a design refers to. */
export function imageKeysOf(blocks: EmailBlock[]): string[] {
  const keys = new Set<string>();
  const add = (r: ImageRef) => { if (r.kind === 'upload') keys.add(r.key); };
  for (const b of blocks) {
    if (b.type === 'hero' || b.type === 'image') add(b.image);
    if (b.type === 'columns') { add(b.left.image); add(b.right.image); }
  }
  return [...keys];
}

// ───────────────────────────── escaping and URL rules ─────────────────────────────

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** http(s), mailto or tel only. Anything else (javascript:, data:, vbscript:, file: ...) is rejected. */
export function safeLink(raw: string): string | null {
  const u = raw.trim();
  if (!u || u.length > 2000) return null;
  return /^(https?:\/\/[^\s<>"'`]+|mailto:[^\s<>"'`]+|tel:\+?[\d\s().-]+)$/i.test(u) ? u : null;
}
/** Images that are linked (not embedded) must be https. */
export function safeImageUrl(raw: string): string | null {
  const u = raw.trim();
  return /^https:\/\/[^\s<>"'`]+$/i.test(u) && u.length <= 2000 ? u : null;
}
/** For forms: true when the text is empty, a merge field, or a safe link. */
export const isLinkInputOk = (raw: string): boolean => raw.trim() === '' || raw.includes('{{') || safeLink(raw) !== null;

const EMBEDDABLE = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/;

// ───────────────────────────── colour helpers ─────────────────────────────

const lum = (hex: string): number => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
/** WCAG contrast ratio between two #rrggbb colours. */
export const contrast = (a: string, b: string): number => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
export const readableOn = (bg: string): string => (contrast(bg, '#ffffff') >= contrast(bg, '#111827') ? '#ffffff' : '#111827');

// ───────────────────────────── render ─────────────────────────────

export interface EmailSpec { subject: string; preheader: string; blocks: EmailBlock[]; theme: EmailTheme }
export interface RenderCtx {
  values: Record<string, string | undefined>;
  settings: CrmSettings;
  company: { name: string; address: string; logoDataUrl?: string };
  purpose: SendPurpose;
  /** Uploaded images by key (data URLs read from IndexedDB). */
  images: Record<string, { dataUrl: string; mime: string }>;
  /** preview/data: uploads become data: URIs. cid: uploads become cid: references and are listed in `images`. */
  mode: 'data' | 'cid';
  /** Force the dark colour rules (the preview toggle). Real clients use prefers-color-scheme. */
  dark?: boolean;
  /** Wrap unresolved {{fields}} in a yellow mark (preview only). */
  highlight?: boolean;
  /** Leave out the compliance footer (used to build the stored plain-text body of a template). */
  noFooter?: boolean;
}
export interface EmbeddedImage { cid: string; mime: string; base64: string; filename: string }
export interface Issue { level: 'error' | 'warn'; code: string; message: string }
export interface Rendered {
  html: string; text: string; subject: string; preheader: string;
  missing: string[]; unknown: string[]; images: EmbeddedImage[]; issues: Issue[];
  stats: { textChars: number; images: number; htmlBytes: number };
}

const CARD = '#ffffff';
const PAGE = '#f1f5f9';
const INK = '#1f2937';
const MUTED = '#6b7280';
const LINE = '#e5e7eb';
const MARK = 'background:#fde68a;color:#111827;padding:0 2px;border-radius:2px';
const EXT = (m: string) => (m === 'image/jpeg' ? 'jpg' : m.split('/')[1] || 'img');

export function renderEmail(spec: EmailSpec, ctx: RenderCtx): Rendered {
  const theme = normalizeTheme(spec.theme);
  const font = FONTS[theme.font].stack;
  const missing = new Set<string>();
  const unknown = new Set<string>();
  const issues: Issue[] = [];
  const issue = (level: Issue['level'], code: string, message: string) => { if (!issues.some((i) => i.code === code && i.message === message)) issues.push({ level, code, message }); };
  const embedded: EmbeddedImage[] = [];
  let textChars = 0;
  let imageCount = 0;

  /** Resolved merge text (raw) and its safe HTML form. */
  const f = (s: string) => {
    const r = renderTemplate(s, ctx.values);
    r.missing.forEach((m) => missing.add(m));
    r.unknown.forEach((m) => unknown.add(m));
    return r.text;
  };
  const esc = (raw: string) => {
    const e = escapeHtml(raw);
    return ctx.highlight ? e.replace(/\{\{[^{}]*\}\}/g, (m) => `<mark style="${MARK}">${m}</mark>`) : e;
  };
  const paras = (raw: string, style: string): string =>
    raw.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p) => `<p style="margin:0 0 14px;${style}">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  const link = (raw: string, where: string): string | null => {
    if (!raw.trim()) return null;
    const url = f(raw);
    const ok = safeLink(url);
    if (!ok && !/\{\{/.test(url)) issue('error', 'bad-link', `${where}: the link "${url.slice(0, 60)}" is not allowed. Use https://, http://, mailto: or tel: only.`);
    return ok;
  };

  /** Returns the value for an <img src>, or null when the image cannot be shown. */
  const imgSrc = (ref: ImageRef, where: string): string | null => {
    if (ref.kind === 'none') return null;
    if (ref.kind === 'url') {
      const u = safeImageUrl(ref.url);
      if (!u) { issue('error', 'bad-image-url', `${where}: the image link must start with https://.`); return null; }
      return u;
    }
    let dataUrl: string | undefined;
    let key = 'logo';
    let name = 'logo';
    if (ref.kind === 'logo') {
      dataUrl = ctx.company.logoDataUrl;
      if (dataUrl && /^https:\/\//i.test(dataUrl)) return dataUrl;
      if (!dataUrl) { issue('warn', 'no-logo', `${where}: your company has no logo yet (Company Profile). The company name is shown instead.`); return null; }
    } else {
      key = ref.key;
      name = ref.name;
      dataUrl = ctx.images[ref.key]?.dataUrl;
      if (!dataUrl) { issue('error', 'missing-image', `${where}: the uploaded image "${ref.name}" is not available on this device. Upload it again.`); return null; }
    }
    const m = EMBEDDABLE.exec(dataUrl);
    if (!m) { issue('error', 'bad-image-type', `${where}: only PNG, JPEG, GIF or WebP images can be used.`); return null; }
    if (ctx.mode === 'data') return dataUrl;
    const cid = `${key.replace(/[^A-Za-z0-9_-]/g, '_')}@bidocs`;
    let e = embedded.find((x) => x.cid === cid);
    if (!e) {
      e = { cid, mime: m[1], base64: m[2], filename: `${name.replace(/[^\w.-]+/g, '_').replace(/\.[^.]*$/, '')}.${EXT(m[1])}` };
      embedded.push(e);
    }
    return `cid:${e.cid}`;
  };

  const imgTag = (src: string, alt: string, extra = '') =>
    `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" width="100%" style="display:block;width:100%;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;${extra}">`;
  const altCheck = (alt: string, where: string) => { if (!alt.trim()) issue('warn', 'alt-missing', `${where}: add alt text (shown when images are blocked, and read by screen readers).`); };
  const td = (inner: string, pad = '0 32px') => `<tr><td class="em-pad" style="padding:${pad};">${inner}</td></tr>`;

  let n = 0;
  const rows: { html: string; text: string }[] = [];
  for (const b of spec.blocks) {
    n++;
    const where = `Block ${n} (${BLOCK_LABEL[b.type]})`;
    const text = (s: string) => { textChars += s.length; return s; };
    switch (b.type) {
      case 'header': {
        const src = imgSrc({ kind: 'logo' }, where);
        const bg = theme.accent;
        const fg = readableOn(bg);
        imageCount += src ? 1 : 0;
        const name = f(ctx.company.name);
        const inner = (src ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(name)}" height="40" style="display:block;height:40px;width:auto;max-width:200px;border:0;margin:0 0 6px">` : '')
          + `<div style="font:bold 18px/1.3 ${font};color:${fg}">${esc(name)}</div>`
          + (b.tagline.trim() ? `<div style="font:13px/1.4 ${font};color:${fg};opacity:.9">${esc(f(b.tagline))}</div>` : '');
        rows.push({ html: `<tr><td class="em-pad em-accent" bgcolor="${bg}" style="background:${bg};padding:20px 32px;border-radius:8px 8px 0 0">${inner}</td></tr>`, text: `${name}${b.tagline.trim() ? ` - ${f(b.tagline)}` : ''}\n` });
        text(name);
        break;
      }
      case 'hero':
      case 'image': {
        const src = imgSrc(b.image, where);
        if (!src) break;
        imageCount++;
        const alt = f(b.alt);
        altCheck(alt, where);
        const href = link(b.link, where);
        const img = imgTag(src, alt);
        const cap = b.type === 'image' && b.caption.trim() ? `<div style="font:12px/1.4 ${font};color:${MUTED};padding-top:6px" class="em-muted">${esc(f(b.caption))}</div>` : '';
        const pad = b.type === 'hero' ? '0' : '8px 32px';
        rows.push({ html: td(`${href ? `<a href="${escapeHtml(href)}" style="text-decoration:none">${img}</a>` : img}${cap}`, pad), text: `[Image${alt ? `: ${alt}` : ''}]\n${b.type === 'image' && b.caption.trim() ? `${f(b.caption)}\n` : ''}` });
        break;
      }
      case 'heading': {
        const raw = f(b.text);
        if (!raw.trim()) break;
        text(raw);
        rows.push({ html: td(`<h1 class="em-ink" style="margin:0;padding:24px 0 8px;font:bold 24px/1.3 ${font};color:${INK};text-align:${b.align}">${esc(raw)}</h1>`), text: `${raw.toUpperCase()}\n\n` });
        break;
      }
      case 'text': {
        const raw = f(b.text);
        if (!raw.trim()) break;
        text(raw);
        rows.push({ html: td(`<div class="em-ink" style="padding:8px 0 0;font:16px/1.6 ${font};color:${INK};text-align:${b.align}">${paras(raw, '')}</div>`), text: `${raw.trim()}\n\n` });
        break;
      }
      case 'button': {
        const label = f(b.label).trim();
        const href = link(b.url, where);
        if (!label) break;
        text(label);
        const bg = theme.accent;
        const fg = readableOn(bg);
        if (contrast(bg, fg) < 4.5) issue('warn', 'button-contrast', `${where}: the button text has low contrast on its colour.`);
        const inner = href
          ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0"><tr><td bgcolor="${bg}" style="background:${bg};border-radius:6px;mso-padding-alt:14px 28px"><a href="${escapeHtml(href)}" style="display:inline-block;padding:14px 28px;border:1px solid ${bg};border-radius:6px;font:bold 16px/1.2 ${font};color:${fg};text-decoration:none">${esc(label)}</a></td></tr></table>`
          : `<span style="font:bold 16px ${font};color:${INK}">${esc(label)}</span>`;
        rows.push({ html: td(`<div style="padding:12px 0 8px">${inner}</div>`), text: `${label}${href ? `: ${href}` : ''}\n\n` });
        break;
      }
      case 'columns': {
        const cell = (c: ColumnData, side: string) => {
          const src = imgSrc(c.image, `${where} (${side})`);
          if (src) { imageCount++; altCheck(c.alt, `${where} (${side})`); }
          const h = f(c.heading);
          const t = f(c.text);
          text(h + t);
          return {
            html: `${src ? imgTag(src, f(c.alt), 'margin-bottom:10px') : ''}${h.trim() ? `<div class="em-ink" style="font:bold 17px/1.3 ${font};color:${INK};padding-bottom:6px">${esc(h)}</div>` : ''}<div class="em-ink" style="font:15px/1.55 ${font};color:${INK}">${paras(t, '')}</div>`,
            text: `${h.trim() ? `${h}\n` : ''}${t.trim()}`,
          };
        };
        const L = cell(b.left, 'left');
        const R = cell(b.right, 'right');
        if (!L.text.trim() && !R.text.trim() && !L.html && !R.html) break;
        rows.push({
          html: td(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="em-col" width="50%" valign="top" style="width:50%;padding:12px 8px 0 0">${L.html}</td><td class="em-col" width="50%" valign="top" style="width:50%;padding:12px 0 0 8px">${R.html}</td></tr></table>`),
          text: `${[L.text, R.text].filter((x) => x.trim()).join('\n\n')}\n\n`,
        });
        break;
      }
      case 'divider':
        rows.push({ html: td(`<div class="em-line" style="border-top:1px solid ${LINE};margin:16px 0;font-size:0;line-height:0">&nbsp;</div>`), text: '----------------------------------------\n\n' });
        break;
      case 'spacer': {
        const h = Math.min(64, Math.max(8, Math.round(b.height) || 24));
        rows.push({ html: `<tr><td height="${h}" style="height:${h}px;font-size:0;line-height:0">&nbsp;</td></tr>`, text: '' });
        break;
      }
      case 'quote': {
        const raw = f(b.text);
        if (!raw.trim()) break;
        text(raw);
        const who = f(b.author);
        rows.push({
          html: td(`<div class="em-quote" style="margin:12px 0;padding:12px 16px;border-left:4px solid ${theme.accent};background:#f8fafc;font:italic 17px/1.55 ${font};color:${INK}">${esc(raw)}${who.trim() ? `<div style="font:bold 13px ${font};font-style:normal;color:${MUTED};padding-top:8px">${esc(who)}</div>` : ''}</div>`),
          text: `"${raw.trim()}"${who.trim() ? ` - ${who}` : ''}\n\n`,
        });
        break;
      }
      case 'summary': {
        const title = f(b.title);
        const items = b.rows.map((r) => ({ label: f(r.label), value: f(r.value) })).filter((r) => r.label.trim() || r.value.trim());
        if (!title.trim() && items.length === 0) break;
        text(title + items.map((r) => r.label + r.value).join(''));
        const body = items.map((r) => `<tr><td class="em-muted" valign="top" style="padding:6px 12px 6px 0;font:13px/1.4 ${font};color:${MUTED};width:38%">${esc(r.label)}</td><td class="em-ink" valign="top" style="padding:6px 0;font:bold 15px/1.4 ${font};color:${INK}">${esc(r.value)}</td></tr>`).join('');
        rows.push({
          html: td(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-quote" style="margin:12px 0;background:#f8fafc;border:1px solid ${LINE};border-top:3px solid ${theme.accent};border-radius:6px"><tr><td style="padding:14px 16px">${title.trim() ? `<div class="em-ink" style="font:bold 16px/1.3 ${font};color:${INK};padding-bottom:6px">${esc(title)}</div>` : ''}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${body}</table></td></tr></table>`),
          text: `${title.trim() ? `${title}\n` : ''}${items.map((r) => `${r.label}: ${r.value}`).join('\n')}\n\n`,
        });
        break;
      }
    }
  }

  // locked footer: company, address and, for promotional mail, the opt-out and privacy lines
  const footerLines = complianceFooter(ctx.settings, ctx.company.name, ctx.purpose).split('\n').filter((l) => l.trim() && l.trim() !== '--');
  if (ctx.purpose === 'MARKETING') {
    if (!ctx.settings.mailingAddress.trim()) issue('error', 'footer-address', 'Promotional email must show your mailing address. Set it on the Setup tab.');
    if (!ctx.settings.senderEmail.trim() && !ctx.settings.replyTo.trim()) issue('error', 'footer-optout', 'Promotional email needs an opt-out address. Set a sender or reply-to email on the Setup tab.');
  }
  const footerHtml = footerLines.map((l, i) => `<p class="em-muted" style="margin:0 0 8px;font:${i === 0 ? 'bold ' : ''}12px/1.5 ${font};color:${MUTED}">${esc(l)}</p>`).join('');

  const subject = oneLine(f(spec.subject));
  const preheader = oneLine(f(spec.preheader));
  const base = rows.map((r) => r.html).join('');
  const dark = `.em-bg{background:#0b1220 !important}.em-card{background:#111c33 !important}.em-ink{color:#e5e7eb !important}.em-muted{color:#9ca3af !important}.em-quote{background:#16233f !important;border-color:#2b3a5c !important}.em-line{border-color:#2b3a5c !important}`;
  const css = `body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}table{border-collapse:collapse}img{-ms-interpolation-mode:bicubic}@media only screen and (max-width:620px){.em-wrap{width:100% !important}.em-pad{padding-left:20px !important;padding-right:20px !important}.em-col{display:block !important;width:100% !important;padding:12px 0 0 0 !important}}${ctx.dark ? dark : `@media (prefers-color-scheme:dark){${dark}}`}`;
  const filler = '&#8199;&#847; '.repeat(40);
  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(subject)}</title>
<style>${css}</style>
</head>
<body class="em-bg" style="margin:0;padding:0;background:${PAGE};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${PAGE}">${escapeHtml(preheader)}${preheader ? filler : ''}</div>
<table role="presentation" class="em-bg" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${PAGE}"><tr><td align="center" style="padding:24px 12px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="em-wrap em-card" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:${CARD};border-radius:8px">
${base}${ctx.noFooter ? '' : `<tr><td class="em-pad" style="padding:24px 32px 28px"><div class="em-line" style="border-top:1px solid ${LINE};padding-top:16px">${footerHtml}</div></td></tr>`}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>`;

  const text = `${rows.map((r) => r.text).join('').trimEnd()}${ctx.noFooter ? '' : `\n\n--\n${footerLines.join('\n')}`}\n`;

  // ── checklist ──
  const sizeHtml = html.replace(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g, 'cid:x');
  const htmlBytes = new TextEncoder().encode(sizeHtml).length;
  if (missing.size) issue('error', 'unresolved', `Fields without a value: ${[...missing].map((m) => `{{${m}}}`).join(', ')}. Pick the project / quotation / deal they come from, or add a fallback such as {{${[...missing][0]}|text}}.`);
  if (unknown.size) issue('error', 'unknown-field', `Unknown fields (typo?): ${[...unknown].map((m) => `{{${m}}}`).join(', ')}.`);
  if (!subject.trim()) issue('error', 'subject-empty', 'The subject is empty.');
  else {
    if (subject.length > 60) issue('warn', 'subject-long', `The subject is ${subject.length} characters. Many sources suggest about 50 or fewer so it is not cut off on phones.`);
    const letters = subject.replace(/[^A-Za-z]/g, '');
    if (letters.length >= 6 && letters === letters.toUpperCase()) issue('warn', 'subject-caps', 'The subject is all capitals, which reads like spam.');
    if ((subject.match(/!/g) || []).length > 1) issue('warn', 'subject-bang', 'The subject has several exclamation marks.');
  }
  if (!preheader.trim()) issue('warn', 'preheader-empty', 'No preview text. Without it the inbox shows the first words of the email instead.');
  else if (preheader.length > 110) issue('warn', 'preheader-long', 'The preview text is long; inboxes show only the first 40 to 110 characters.');
  if (imageCount > 0 && textChars < 150) issue('warn', 'image-heavy', 'The email is mostly images. Put the key message in real text so it still reads when images are blocked.');
  if (htmlBytes > 100 * 1024) issue('warn', 'size', `The HTML is ${(htmlBytes / 1024).toFixed(0)} KB. Gmail cuts messages near 102 KB.`);
  const placeholder = /\[(edit|add|insert)[^\]]*\]/i;
  if (placeholder.test(text)) issue('warn', 'placeholder-text', 'Some text still has a "[Edit: ...]" reminder. Replace it before sending.');
  if (spec.blocks.length === 0) issue('error', 'empty', 'The email has no content blocks.');

  return { html, text, subject, preheader, missing: [...missing], unknown: [...unknown], images: embedded, issues, stats: { textChars, images: imageCount, htmlBytes } };
}

/** Plain-text body stored with a designed template, so older code paths that only know "body" keep working. Merge fields stay unresolved. */
export function blocksToPlainBody(blocks: EmailBlock[]): string {
  const r = renderEmail(
    { subject: 's', preheader: '', blocks, theme: normalizeTheme(undefined) },
    { values: {}, settings: { senderName: '', senderEmail: '', replyTo: '', mailingAddress: '', privacyContactName: '', privacyContactEmail: '', serialMode: 'OFF' }, company: { name: '', address: '' }, purpose: 'DIRECT', images: {}, mode: 'data', noFooter: true },
  );
  return r.text.trim();
}

/** Made-up values for previewing a template with no contact chosen. Labelled "sample" in the UI; never stored or sent. */
export const SAMPLE_VALUES: Record<string, string> = {
  'contact.name': 'Juan Dela Cruz', 'contact.firstName': 'Juan', 'contact.email': 'juan@example.ph', 'contact.position': 'BAC Secretariat Head',
  'org.name': 'Sample City Government', 'org.address': 'City Hall, Sample City',
  'project.title': 'Sample project title', 'project.refNo': 'REF-0001', 'project.abc': '₱1,000,000.00', 'project.deadline': '1 Dec 2026',
  'quotation.refNo': 'Q-0001', 'quotation.title': 'Sample quotation', 'quotation.total': '₱987,654.32',
  'deal.title': 'Sample deal', 'deal.value': '₱987,654.32', 'deal.expectedClose': '15 Dec 2026',
  'sender.name': 'Your name', 'sender.email': 'you@example.ph', 'today': '20 Nov 2026',
};
