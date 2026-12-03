/**
 * Domain DNS checker (MX, SPF, DKIM, DMARC) with the exact records to add. Uses node:dns (or an injected resolver in tests).
 * The expectations come from the chosen provider preset, so "My domain is hosted at Zoho" expects Zoho's records.
 */
import dnsPromises from 'node:dns/promises';

export const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
export const DEFAULT_DKIM_SELECTORS = ['zoho', 'zmail', 'google', 'selector1', 'selector2', 'default', 's1', 's2', 'k1', 'mail', 'fm1', 'fm2', 'fm3', 'dkim'];

const rank = { ok: 0, warn: 1, fail: 2 };
const worst = (items) => items.reduce((w, i) => (rank[i.status] > rank[w] ? i.status : w), 'ok');

const empty = (e) => ['ENOTFOUND', 'ENODATA', 'ENOTIMP', 'NXDOMAIN', 'NOTFOUND'].includes(e?.code);

async function txt(resolver, name) {
  try {
    return (await resolver.resolveTxt(name)).map((chunks) => chunks.join(''));
  } catch (e) {
    if (empty(e)) return [];
    throw e;
  }
}
async function mx(resolver, name) {
  try {
    return (await resolver.resolveMx(name)).sort((a, b) => a.priority - b.priority);
  } catch (e) {
    if (empty(e)) return [];
    throw e;
  }
}

/** All "v=spf1" records, their includes and the final qualifier. More than one SPF record is itself an error (RFC 7208). */
export function parseSpf(txts) {
  const records = txts.filter((t) => /^v=spf1(\s|$)/i.test(t.trim()));
  const first = records[0] ?? '';
  const parts = first.trim().split(/\s+/).slice(1);
  const includes = parts.filter((p) => /^include:/i.test(p)).map((p) => p.slice(8).toLowerCase());
  const all = parts.find((p) => /^[+\-~?]?all$/i.test(p));
  const qualifier = all ? (/^[+\-~?]/.test(all) ? all[0] : '+') : null;
  return { found: records.length > 0, multiple: records.length > 1, record: first, includes, qualifier };
}

export function parseDmarc(txts) {
  const rec = txts.find((t) => /^v=DMARC1\s*;/i.test(t.trim()));
  if (!rec) return { found: false };
  const tags = Object.fromEntries(rec.split(';').map((p) => p.trim()).filter(Boolean).map((p) => { const i = p.indexOf('='); return [p.slice(0, i).trim().toLowerCase(), p.slice(i + 1).trim()]; }));
  return { found: true, record: rec, policy: (tags.p || '').toLowerCase(), pct: tags.pct ? Number(tags.pct) : 100, rua: tags.rua || '' };
}

export const parseDkim = (txts) => {
  const rec = txts.find((t) => /v=DKIM1/i.test(t) || /(^|;)\s*p=/i.test(t));
  return { found: !!rec && /p=[A-Za-z0-9+/=]{20,}/.test(rec), record: rec ?? '' };
};

/**
 * @param {string} domain
 * @param {{ resolver?: { resolveMx: Function, resolveTxt: Function }, expect?: { mxSuffixes?: string[], mxRecords?: {host:string,priority:number}[], spfIncludes?: string[], spfRecommended?: string, dkimSelectors?: string[], providerName?: string, dkimHelp?: string }, address?: string }} [opts]
 */
export async function checkDomain(domain, { resolver = dnsPromises, expect = {}, address = '' } = {}) {
  const d = String(domain || '').trim().toLowerCase();
  if (!DOMAIN_RE.test(d)) return { domain: d, overall: 'fail', items: [], error: 'That does not look like a domain name (example: mycompany.ph).' };
  const provider = expect.providerName || 'your mail host';
  const items = [];

  // MX
  try {
    const found = await mx(resolver, d);
    const want = expect.mxSuffixes ?? [];
    const hosts = found.map((m) => `${m.exchange.toLowerCase().replace(/\.$/, '')} (priority ${m.priority})`);
    const matches = want.length === 0 || found.some((m) => want.some((s) => m.exchange.toLowerCase().replace(/\.$/, '').endsWith(s)));
    const record = (expect.mxRecords ?? []).map((r) => `MX  @  priority ${r.priority}  ${r.host}`).join('\n');
    items.push(
      found.length === 0
        ? { id: 'mx', label: 'Incoming mail (MX)', status: 'fail', found: 'No MX record', advice: `Nobody can send email to ${d} yet. Add these MX records at the place where you manage the domain's DNS.`, add: record }
        : matches
          ? { id: 'mx', label: 'Incoming mail (MX)', status: 'ok', found: hosts.join(', '), advice: `Mail for ${d} is routed to ${provider}.`, add: '' }
          : { id: 'mx', label: 'Incoming mail (MX)', status: 'fail', found: hosts.join(', '), advice: `The MX records point somewhere other than ${provider}, so mail will not arrive there. Replace them with:`, add: record },
    );
  } catch (e) {
    items.push({ id: 'mx', label: 'Incoming mail (MX)', status: 'warn', found: 'Could not look up', advice: `DNS lookup failed (${e.code || e.message}). Check your internet connection and try again.`, add: '' });
  }

  // SPF
  try {
    const spf = parseSpf(await txt(resolver, d));
    const want = (expect.spfIncludes ?? []).map((x) => x.toLowerCase());
    const hasInclude = want.length === 0 || spf.includes.some((i) => want.includes(i));
    const recommended = expect.spfRecommended || `v=spf1 include:${want[0] || 'your-provider.example'} -all`;
    const add = `TXT  @  "${recommended}"`;
    let item;
    if (!spf.found) item = { status: 'fail', found: 'No SPF record', advice: 'Without SPF, receivers cannot tell your mail is genuine and may put it in spam. Add:', add };
    else if (spf.multiple) item = { status: 'fail', found: 'More than one SPF record', advice: 'A domain must have exactly one SPF record. Merge them into one:', add };
    else if (!hasInclude) item = { status: 'fail', found: spf.record, advice: `The SPF record does not authorise ${provider}. Add its include to the existing record:`, add };
    else if (spf.qualifier === '+' || spf.qualifier === '?') item = { status: 'fail', found: spf.record, advice: 'The SPF record ends with +all or ?all, which lets anyone send as you. End it with -all (or ~all).', add };
    else if (!spf.qualifier) item = { status: 'warn', found: spf.record, advice: 'The SPF record has no "all" at the end. End it with -all (or ~all while testing).', add };
    else item = { status: 'ok', found: spf.record, advice: 'SPF is in place.', add: '' };
    items.push({ id: 'spf', label: 'Sender check (SPF)', ...item });
  } catch (e) {
    items.push({ id: 'spf', label: 'Sender check (SPF)', status: 'warn', found: 'Could not look up', advice: `DNS lookup failed (${e.code || e.message}).`, add: '' });
  }

  // DKIM: the selector is chosen in the provider's console, so we try the usual ones
  try {
    const selectors = [...new Set([...(expect.dkimSelectors ?? []), ...DEFAULT_DKIM_SELECTORS])];
    let hit = null;
    for (const s of selectors) {
      const r = parseDkim(await txt(resolver, `${s}._domainkey.${d}`));
      if (r.found) { hit = { selector: s, ...r }; break; }
    }
    items.push(
      hit
        ? { id: 'dkim', label: 'Message signature (DKIM)', status: 'ok', found: `selector "${hit.selector}"`, advice: 'A DKIM key is published. Make sure signing is enabled in your provider console.', add: '' }
        : { id: 'dkim', label: 'Message signature (DKIM)', status: 'warn', found: `None found (tried ${selectors.slice(0, 5).join(', ')} and others)`, advice: expect.dkimHelp || `DKIM proves a message was not changed. Generate the key in ${provider}'s admin console, then add it as a TXT record named <selector>._domainkey. This checker only knows common selector names, so a custom one may show here as missing.`, add: '' },
    );
  } catch (e) {
    items.push({ id: 'dkim', label: 'Message signature (DKIM)', status: 'warn', found: 'Could not look up', advice: `DNS lookup failed (${e.code || e.message}).`, add: '' });
  }

  // DMARC
  try {
    const dm = parseDmarc(await txt(resolver, `_dmarc.${d}`));
    const rua = address && /@/.test(address) ? `; rua=mailto:${address}` : '';
    const add = `TXT  _dmarc  "v=DMARC1; p=none${rua}"`;
    let item;
    if (!dm.found) item = { status: 'fail', found: 'No DMARC record', advice: 'Gmail and Yahoo expect a DMARC record from bulk senders, and it protects your name from spoofing. Start with monitoring:', add };
    else if (dm.policy === 'none') item = { status: 'warn', found: dm.record, advice: 'DMARC is in monitoring mode (p=none). That is a fine start; after a few weeks of clean reports change to p=quarantine.', add: '' };
    else if (dm.policy === 'quarantine' || dm.policy === 'reject') item = { status: 'ok', found: dm.record, advice: `DMARC policy is ${dm.policy}.`, add: '' };
    else item = { status: 'warn', found: dm.record, advice: 'The DMARC record has no valid policy (p=none, quarantine or reject).', add };
    items.push({ id: 'dmarc', label: 'Spoofing protection (DMARC)', ...item });
  } catch (e) {
    items.push({ id: 'dmarc', label: 'Spoofing protection (DMARC)', status: 'warn', found: 'Could not look up', advice: `DNS lookup failed (${e.code || e.message}).`, add: '' });
  }

  return { domain: d, overall: worst(items), items };
}
