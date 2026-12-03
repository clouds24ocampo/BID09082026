/**
 * Allow-list HTML sanitiser for INBOUND email. Anything not on the list is dropped, text is re-escaped, remote images are
 * blocked (tracking pixels), and only http(s)/mailto/tel links survive. The UI additionally shows the result in a sandboxed
 * iframe with a no-network CSP, so this is defence in depth, not the only barrier.
 */

const VOID = new Set(['br', 'hr', 'img']);
const TAGS = new Set(['a', 'b', 'strong', 'i', 'em', 'u', 's', 'p', 'br', 'hr', 'div', 'span', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'img', 'small', 'sub', 'sup', 'center', 'font']);
/** Elements whose whole content is removed, not just the tag. */
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template', 'noscript', 'head', 'title', 'textarea', 'select', 'option', 'form', 'button', 'applet', 'frameset', 'noframes', 'xmp', 'plaintext']);
const ATTRS = {
  a: ['href', 'title'], img: ['src', 'alt', 'width', 'height', 'title'], td: ['colspan', 'rowspan', 'align', 'valign', 'width', 'height'],
  th: ['colspan', 'rowspan', 'align', 'valign', 'width', 'height'], table: ['width', 'border', 'cellpadding', 'cellspacing', 'align'], font: ['color', 'size'],
  div: ['align'], p: ['align'], span: [], blockquote: [],
};
const NUM = /^\d{1,4}%?$/;
const escText = (s) => s.replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => s.replace(/&(?!#?\w+;)/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const decode = (s) => s.replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16) || 32)).replace(/&#(\d+);?/g, (_, n) => String.fromCodePoint(Number(n) || 32)).replace(/&colon;/gi, ':').replace(/&tab;|&newline;/gi, '');
// eslint-disable-next-line no-control-regex
const cleanUrl = (v) => decode(v).replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]+/g, '');

const TAG_RE = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

/** @returns {{ html: string, blockedImages: number, truncated: boolean }} */
export function sanitizeHtml(input, { maxLength = 200_000 } = {}) {
  let src = String(input ?? '');
  let truncated = false;
  if (src.length > maxLength * 2) { src = src.slice(0, maxLength * 2); truncated = true; }
  let out = '';
  let last = 0;
  let blocked = 0;
  let skip = null; // name of the dropped element we are inside
  let m;
  TAG_RE.lastIndex = 0;
  const text = (s) => { if (!skip) out += escText(s); };
  while ((m = TAG_RE.exec(src))) {
    text(src.slice(last, m.index));
    last = TAG_RE.lastIndex;
    if (m[0].startsWith('<!--')) continue;
    const closing = m[1] === '/';
    const name = m[2].toLowerCase();
    if (skip) {
      if (closing && name === skip) skip = null;
      continue;
    }
    if (DROP.has(name)) {
      if (!closing && !/\/\s*$/.test(m[3])) skip = name;
      continue;
    }
    if (!TAGS.has(name)) continue; // unknown tag: drop the tag, keep its text
    if (closing) { if (!VOID.has(name)) out += `</${name}>`; continue; }
    const allowed = ATTRS[name] || [];
    let attrs = '';
    let a;
    ATTR_RE.lastIndex = 0;
    while ((a = ATTR_RE.exec(m[3]))) {
      const an = a[1].toLowerCase();
      const raw = a[2] ?? a[3] ?? a[4] ?? '';
      if (an.startsWith('on') || !allowed.includes(an)) continue;
      if (an === 'href') {
        const u = cleanUrl(raw);
        if (/^(https?:|mailto:|tel:)/i.test(u)) attrs += ` href="${escAttr(u)}" rel="noopener noreferrer"`;
      } else if (an === 'src') {
        const u = cleanUrl(raw);
        if (/^cid:/i.test(u) || /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(u)) attrs += ` src="${escAttr(u)}"`;
        else if (/^https?:/i.test(u)) blocked++;
      } else if (['width', 'height', 'colspan', 'rowspan', 'border', 'cellpadding', 'cellspacing', 'size'].includes(an)) {
        if (NUM.test(raw.trim())) attrs += ` ${an}="${raw.trim()}"`;
      } else if (an === 'align' || an === 'valign') {
        if (/^(left|right|center|top|middle|bottom)$/i.test(raw.trim())) attrs += ` ${an}="${raw.trim().toLowerCase()}"`;
      } else if (an === 'color') {
        if (/^#[0-9a-f]{3,6}$/i.test(raw.trim())) attrs += ` color="${raw.trim()}"`;
      } else attrs += ` ${an}="${escAttr(decode(raw))}"`;
    }
    out += VOID.has(name) ? `<${name}${attrs}>` : `<${name}${attrs}>`;
    if (out.length > maxLength) { truncated = true; break; }
  }
  if (!skip && !truncated) text(src.slice(last));
  if (out.length > maxLength) { out = out.slice(0, maxLength); truncated = true; }
  return { html: out, blockedImages: blocked, truncated };
}
