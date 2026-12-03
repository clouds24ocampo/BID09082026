import { describe, it, expect } from 'vitest';
import {
  renderTemplate, buildMergeValues, matchesSegment, planRecipients, checkEligibility, activeSuppressions, parseCsv, toCsv,
  contactsToCsv, planContactImport, pipelineTotals, makeSerial, applySerial, SERIAL_ALPHABET, complianceFooter, manilaIso, manilaDate,
  normalizeTags, isValidEmail, pesosNumberToCentavos, formatDateLong, isOverdue, EMPTY_FILTER, DEFAULT_SETTINGS,
  type Contact, type Suppression,
} from '../crmCore';
import { parsePesos } from '../ledgerMoney';

const base = { tenantId: 't', createdAt: '', createdBy: '', updatedAt: '', updatedBy: '', revision: 1, history: [] };
const mk = (o: Partial<Contact> & { id: string; email: string }): Contact => ({
  ...base, name: o.id, phone: '', position: '', kind: 'CLIENT', tags: [], source: '',
  consent: { status: 'GRANTED', source: 'form', at: '2026-01-01' }, ...o,
});

describe('merge fields', () => {
  const values = buildMergeValues({
    contact: { name: 'Maria Santos', email: 'm@x.ph', position: 'BAC Chair' },
    org: { name: 'LGU Bayan' },
    project: { title: 'Road Opening', refNo: 'PH-1', abc: '₱1,000.00', dateTimeSubmitted: '2026-12-01T14:00' },
    quotation: { refNo: 'Q-9', title: 'Supply', totalCents: 123456 },
    deal: { title: 'Road deal', valueCents: 50000000 },
    company: { name: 'ACME Builders' },
    sender: { name: 'Juan' },
    now: new Date('2026-11-20T01:00:00Z'),
  });

  it('fills known fields, first name, money in pesos and Manila dates', () => {
    const r = renderTemplate('Hi {{contact.firstName}} of {{org.name}}, {{project.title}} due {{project.deadline}}: {{quotation.total}} / {{deal.value}}. {{today}}', values);
    expect(r.text).toBe('Hi Maria of LGU Bayan, Road Opening due 1 Dec 2026: ₱1,234.56 / ₱500,000.00. 20 Nov 2026');
    expect(r.missing).toEqual([]);
    expect(r.unknown).toEqual([]);
  });

  it('tolerates spaces inside braces', () => {
    expect(renderTemplate('{{ contact.name }}', values).text).toBe('Maria Santos');
  });

  it('uses a fallback, otherwise reports the field as missing and leaves the placeholder visible', () => {
    const r = renderTemplate('Hello {{contact.firstName|there}}, {{org.address}} {{quotation.refNo}}', { 'quotation.refNo': 'Q1' });
    expect(r.text).toBe('Hello there, {{org.address}} Q1');
    expect(r.missing).toEqual(['org.address']);
  });

  it('flags a typo as unknown and never expands a value that itself contains braces', () => {
    const r = renderTemplate('{{contact.nmae}} {{contact.name}}', { 'contact.name': '{{org.name}}', 'org.name': 'SHOULD NOT APPEAR' });
    expect(r.unknown).toEqual(['contact.nmae']);
    expect(r.text).toBe('{{contact.nmae}} {{org.name}}');
  });

  it('omits fields that have no real value', () => {
    const v = buildMergeValues({ company: { name: 'A' }, sender: { name: 'B' }, quotation: { refNo: 'Q', title: 'T', totalCents: 0 } });
    expect(v['quotation.total']).toBeUndefined();
    expect(v['contact.name']).toBeUndefined();
  });
});

describe('Asia/Manila time', () => {
  it('is UTC+8 across the date line', () => {
    expect(manilaIso(new Date('2026-11-20T17:30:00Z'))).toBe('2026-11-21T01:30:00+08:00');
    expect(manilaDate(new Date('2026-11-20T15:59:59Z'))).toBe('2026-11-20');
    expect(manilaDate(new Date('2026-11-20T16:00:00Z'))).toBe('2026-11-21');
  });
  it('formats dates and finds overdue tasks', () => {
    expect(formatDateLong('2026-02-03')).toBe('3 Feb 2026');
    expect(isOverdue({ kind: 'TASK', done: false, dueDate: '2026-11-19' }, '2026-11-20')).toBe(true);
    expect(isOverdue({ kind: 'TASK', done: true, dueDate: '2026-11-19' }, '2026-11-20')).toBe(false);
    expect(isOverdue({ kind: 'NOTE', dueDate: '2026-11-19' }, '2026-11-20')).toBe(false);
  });
});

describe('segments', () => {
  const a = mk({ id: 'a', email: 'a@x.ph', kind: 'PROCURING_ENTITY', tags: ['lgu', 'region-7'], orgId: 'o1', orgName: 'City Hall' });
  const b = mk({ id: 'b', email: 'b@x.ph', kind: 'SUPPLIER', tags: ['lgu'], consent: { status: 'NOT_GIVEN', source: '', at: '' } });
  const c = mk({ id: 'c', email: 'c@x.ph', kind: 'CLIENT', tags: [], archived: { at: '', by: '', reason: 'x' } });

  it('filters by kind, tags (all / any), consent, organization and text', () => {
    expect(matchesSegment(a, { ...EMPTY_FILTER, kinds: ['PROCURING_ENTITY'] })).toBe(true);
    expect(matchesSegment(b, { ...EMPTY_FILTER, kinds: ['PROCURING_ENTITY'] })).toBe(false);
    expect(matchesSegment(a, { ...EMPTY_FILTER, tagsAll: ['lgu', 'region-7'] })).toBe(true);
    expect(matchesSegment(b, { ...EMPTY_FILTER, tagsAll: ['lgu', 'region-7'] })).toBe(false);
    expect(matchesSegment(b, { ...EMPTY_FILTER, tagsAny: ['region-7', 'lgu'] })).toBe(true);
    expect(matchesSegment(b, { ...EMPTY_FILTER, consent: ['GRANTED'] })).toBe(false);
    expect(matchesSegment(a, { ...EMPTY_FILTER, orgIds: ['o1'] })).toBe(true);
    expect(matchesSegment(b, { ...EMPTY_FILTER, orgIds: ['o1'] })).toBe(false);
    expect(matchesSegment(a, { ...EMPTY_FILTER, text: 'city hall' })).toBe(true);
    expect(matchesSegment(a, { ...EMPTY_FILTER, text: 'nobody' })).toBe(false);
  });

  it('never matches archived contacts', () => {
    expect(matchesSegment(c, EMPTY_FILTER)).toBe(false);
  });
});

describe('consent and suppression rules', () => {
  const supp = (email: string, lifted = false): Suppression => ({
    email, tenantId: 't', reason: 'UNSUBSCRIBED', source: 's', at: '', by: '', ...(lifted ? { lifted: { at: '', by: '', note: 'new consent' } } : {}),
  });
  const granted = mk({ id: 'g', email: 'G@X.ph' });

  it('marketing needs consent and no opt-out; the suppression list wins over a stored consent', () => {
    expect(checkEligibility(granted, new Set(), 'MARKETING').ok).toBe(true);
    expect(checkEligibility(granted, activeSuppressions([supp('g@x.ph')]), 'MARKETING')).toMatchObject({ ok: false, reason: expect.stringContaining('Opted out') });
    expect(checkEligibility(mk({ id: 'n', email: 'n@x.ph', consent: { status: 'NOT_GIVEN', source: '', at: '' } }), new Set(), 'MARKETING').ok).toBe(false);
    expect(checkEligibility(mk({ id: 'w', email: 'w@x.ph', consent: { status: 'WITHDRAWN', source: '', at: '' } }), new Set(), 'MARKETING').ok).toBe(false);
  });

  it('a lifted suppression no longer blocks', () => {
    expect(activeSuppressions([supp('g@x.ph', true)]).size).toBe(0);
  });

  it('direct 1:1 mail is allowed with a warning when there is no consent or an opt-out, but not without a valid email', () => {
    const noConsent = mk({ id: 'n', email: 'n@x.ph', consent: { status: 'NOT_GIVEN', source: '', at: '' } });
    expect(checkEligibility(noConsent, new Set(), 'DIRECT')).toMatchObject({ ok: true, warning: expect.any(String) });
    expect(checkEligibility(granted, new Set(['g@x.ph']), 'DIRECT')).toMatchObject({ ok: true, warning: expect.any(String) });
    expect(checkEligibility(mk({ id: 'b', email: 'not-an-email' }), new Set(), 'DIRECT').ok).toBe(false);
    expect(checkEligibility(mk({ id: 'z', email: 'z@x.ph', archived: { at: '', by: '', reason: 'r' } }), new Set(), 'DIRECT').ok).toBe(false);
  });

  it('plans recipients: excludes opted-out, no-consent and duplicate emails, and says why', () => {
    const list = [
      mk({ id: '1', email: 'one@x.ph' }),
      mk({ id: '2', email: 'ONE@x.ph' }),
      mk({ id: '3', email: 'three@x.ph' }),
      mk({ id: '4', email: 'four@x.ph', consent: { status: 'NOT_GIVEN', source: '', at: '' } }),
    ];
    const plan = planRecipients(list, EMPTY_FILTER, activeSuppressions([supp('three@x.ph')]), 'MARKETING');
    expect(plan.eligible.map((c) => c.id)).toEqual(['1']);
    expect(plan.excluded.map((e) => [e.contact.id, e.reason])).toEqual([
      ['2', 'Duplicate email in this segment'],
      ['3', 'Opted out / on suppression list'],
      ['4', 'No consent recorded'],
    ]);
  });

  it('marketing footer always carries opt-out and RA 10173 lines; a direct message does not', () => {
    const s = { ...DEFAULT_SETTINGS, senderEmail: 'sales@acme.ph', mailingAddress: '1 Rizal St,\nCebu', privacyContactEmail: 'dpo@acme.ph', privacyContactName: 'Ana' };
    const m = complianceFooter(s, 'ACME', 'MARKETING');
    expect(m).toContain('UNSUBSCRIBE');
    expect(m).toContain('sales@acme.ph');
    expect(m).toContain('RA 10173');
    expect(m).toContain('Ana at dpo@acme.ph');
    expect(m).toContain('1 Rizal St, Cebu');
    expect(complianceFooter(s, 'ACME', 'DIRECT')).not.toContain('UNSUBSCRIBE');
  });
});

describe('CSV', () => {
  it('parses quotes, commas, escaped quotes, embedded newlines, CRLF and a BOM', () => {
    const csv = '﻿name,notes\r\n"Doe, John","He said ""hi""\nsecond line"\r\nPlain,\r\n\r\n';
    expect(parseCsv(csv)).toEqual([['name', 'notes'], ['Doe, John', 'He said "hi"\nsecond line'], ['Plain', '']]);
  });

  it('writes and re-reads awkward values without loss', () => {
    const rows = [['a', 'b'], ['x,y', 'q"r'], ['line\nbreak', '']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it('neutralises spreadsheet formulas but keeps phone numbers intact', () => {
    const out = toCsv([['=HYPERLINK("x")', '+639171234567', '-5', '@cmd']]);
    expect(out).toContain("'=HYPERLINK");
    expect(out).toContain(',+639171234567,');
    expect(out).toContain(',-5,');
    expect(out).toContain("'@cmd");
  });

  it('exports contacts with a header row and round-trips through import', () => {
    const c = mk({ id: 'a', email: 'a@x.ph', name: 'Doe, John "JD"', orgName: 'City, Hall', tags: ['gov', 'lgu'], notes: 'n1\nn2', phone: '+639171234567' });
    const plan = planContactImport(contactsToCsv([c]), new Set(), new Set());
    expect(plan.skipped).toEqual([]);
    expect(plan.drafts[0]).toMatchObject({ name: 'Doe, John "JD"', email: 'a@x.ph', orgName: 'City, Hall', tags: ['gov', 'lgu'], notes: 'n1\nn2', phone: '+639171234567' });
    expect(plan.drafts[0].consent).toMatchObject({ status: 'GRANTED', source: 'form', at: '2026-01-01' });
  });
});

describe('contact import rules', () => {
  const run = (csv: string, existing: string[] = [], supp: string[] = []) => planContactImport(csv, new Set(existing), new Set(supp));

  it('requires an email column and reports an empty file', () => {
    expect(run('name,phone\nA,1').warnings[0]).toMatch(/email/);
    expect(run('').warnings[0]).toMatch(/empty/);
  });

  it('accepts common header aliases and infers the contact type', () => {
    const p = run('Full Name,E-mail,Company,Designation\nAna,ANA@Agency.GOV.ph,DPWH Region 7,BAC Secretariat');
    expect(p.drafts[0]).toMatchObject({ name: 'Ana', email: 'ana@agency.gov.ph', orgName: 'DPWH Region 7', position: 'BAC Secretariat', kind: 'PROCURING_ENTITY' });
  });

  it('skips invalid and duplicate emails (in the file and already stored) with the line number', () => {
    const p = run('name,email\nA,a@x.ph\nB,not-an-email\nC,A@x.ph\nD,d@x.ph', ['d@x.ph']);
    expect(p.drafts.map((d) => d.email)).toEqual(['a@x.ph']);
    expect(p.skipped.map((s) => [s.line, s.reason])).toEqual([[3, 'Missing or invalid email'], [4, 'Duplicate email'], [5, 'Duplicate email']]);
  });

  it('never imports consent without a source and a valid date, and never as granted for a suppressed address', () => {
    const p = run('name,email,consent_status,consent_source,consent_date\nA,a@x.ph,yes,,\nB,b@x.ph,yes,web form,2026-02-30\nC,c@x.ph,yes,web form,2026-02-10\nD,d@x.ph,granted,form,2026-01-05\nE,e@x.ph,unsubscribed,,', [], ['d@x.ph']);
    const by = Object.fromEntries(p.drafts.map((d) => [d.email, d.consent.status]));
    expect(by).toEqual({ 'a@x.ph': 'NOT_GIVEN', 'b@x.ph': 'NOT_GIVEN', 'c@x.ph': 'GRANTED', 'd@x.ph': 'WITHDRAWN', 'e@x.ph': 'WITHDRAWN' });
    expect(p.warnings.length).toBe(2);
  });

  it('strips the apostrophe that export adds in front of formula-looking text', () => {
    expect(run("name,email,notes\nA,a@x.ph,'=1+1").drafts[0].notes).toBe('=1+1');
  });
});

describe('pipeline totals (integer centavos)', () => {
  const d = (stage: any, valueCents: number, archived = false) => ({ stage, valueCents, ...(archived ? { archived: { at: '', by: '', reason: 'x' } } : {}) });

  it('sums per stage exactly, excludes archived, and weights open deals once per deal', () => {
    const t = pipelineTotals([
      d('LEAD', 10), d('LEAD', 15), d('PROPOSAL', 333), d('NEGOTIATION', 101),
      d('WON', 99999999), d('LOST', 500), d('LEAD', 1_000_000, true),
    ]);
    expect(t.byStage.LEAD).toEqual({ count: 2, cents: 25 });
    expect(t.openCount).toBe(4);
    expect(t.openCents).toBe(10 + 15 + 333 + 101);
    // 10% of 10 = 1, 10% of 15 = 1.5 -> 2 (half up), 50% of 333 = 166.5 -> 167, 75% of 101 = 75.75 -> 76
    expect(t.weightedCents).toBe(1 + 2 + 167 + 76);
    expect(t.wonCents).toBe(99999999);
    expect(t.lostCents).toBe(500);
  });

  it('is exact for peso amounts that floating point cannot hold', () => {
    const cents = parsePesos('0.10')!;
    const t = pipelineTotals(Array.from({ length: 3 }, () => d('LEAD', cents)));
    expect(t.openCents).toBe(30);
    expect(pesosNumberToCentavos(1234.56)).toBe(123456);
    expect(pesosNumberToCentavos(0.1 + 0.2)).toBe(30);
    expect(pesosNumberToCentavos(-1)).toBeNull();
    expect(pesosNumberToCentavos(NaN)).toBeNull();
  });
});

describe('subject serial', () => {
  it('uses the readable alphabet and the XXXX-XXXX shape', () => {
    expect(SERIAL_ALPHABET).not.toMatch(/[IOL01]/);
    for (let i = 0; i < 200; i++) expect(makeSerial()).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    expect(makeSerial(() => 0)).toBe('AAAA-AAAA');
  });
  it('places the serial as prefix, suffix or not at all', () => {
    expect(applySerial('Offer', 'AB2C-D3EF', 'PREFIX')).toBe('[AB2C-D3EF] Offer');
    expect(applySerial('Offer', 'AB2C-D3EF', 'SUFFIX')).toBe('Offer [AB2C-D3EF]');
    expect(applySerial('Offer', 'AB2C-D3EF', 'OFF')).toBe('Offer');
  });
});

describe('small helpers', () => {
  it('normalizes tags and validates emails', () => {
    expect(normalizeTags(' Gov, LGU ;gov,, ')).toEqual(['gov', 'lgu']);
    expect(isValidEmail('a@b.ph')).toBe(true);
    expect(isValidEmail('a@b')).toBe(false);
    expect(isValidEmail('a b@c.ph')).toBe(false);
    expect(isValidEmail('a@b.ph\r\nBcc: x@y.ph')).toBe(false);
  });
});
