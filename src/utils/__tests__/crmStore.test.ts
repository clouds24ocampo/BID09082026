import { describe, it, expect, beforeEach } from 'vitest';
import {
  createRecord, updateRecord, archiveRecord, restoreRecord, listRecords, saveContact, optOutContact, grantConsent, liftSuppression, listSuppressions,
  importContacts, eraseContact, exportContactData, createLogsBatch, setLogStatus, getSettings, saveSettings, crmKey, listDamaged, suppressEmail, type ContactInput,
} from '../crmStore';
import { getAuditLogs, verifyAuditIntegrity } from '../auditStore';
import { buildMailto, buildEml, notConnectedProvider, getEmailProvider, emlFileName, MAILTO_SAFE_LENGTH } from '../crmSend';
import { EMPTY_FILTER, DEFAULT_SETTINGS } from '../crmCore';

const mem: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in mem ? mem[k] : null),
  setItem: (k: string, v: string) => { mem[k] = String(v); },
  removeItem: (k: string) => { delete mem[k]; },
  key: (i: number) => Object.keys(mem)[i] ?? null,
  get length() { return Object.keys(mem).length; },
  clear: () => { for (const k of Object.keys(mem)) delete mem[k]; },
};

const T = 'tenant-crm-1';
const OTHER = 'tenant-crm-2';
const actor = { id: 'u1', name: 'Ana Reyes' };
const input = (o: Partial<ContactInput> = {}): ContactInput => ({
  name: 'Maria Santos', email: 'maria@lgu.gov.ph', phone: '', position: 'BAC Chair', kind: 'PROCURING_ENTITY', tags: ['lgu'], source: 'Event',
  consent: { status: 'NOT_GIVEN', source: '', at: '' }, ...o,
});

beforeEach(() => { localStorage.clear(); });

describe('CRM store', () => {
  it('stores one key per record under bidocs_crm_<tenant>_ so sync and company deletion pick it up', () => {
    const r = saveContact(T, input(), actor);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const keys = Object.keys(mem).filter((k) => k.startsWith('bidocs_crm_'));
    expect(keys).toContain(crmKey(T, 'contact', r.value.id));
    // AuthContext.deleteCompany removes every `bidocs_` key that contains the tenant id
    for (const k of keys) { expect(k.startsWith('bidocs_')).toBe(true); expect(k.includes(T)).toBe(true); }
  });

  it('keeps tenants apart', () => {
    saveContact(T, input(), actor);
    saveContact(OTHER, input({ email: 'x@y.ph' }), actor);
    expect(listRecords(T, 'contact')).toHaveLength(1);
    expect(listRecords(OTHER, 'contact')).toHaveLength(1);
    expect(listRecords('tenant-none', 'contact')).toHaveLength(0);
  });

  it('validates contacts: name, email, duplicate email, consent evidence', () => {
    expect(saveContact(T, input({ name: '' }), actor)).toMatchObject({ ok: false });
    expect(saveContact(T, input({ email: 'bad' }), actor)).toMatchObject({ ok: false });
    expect(saveContact(T, input({ consent: { status: 'GRANTED', source: '', at: '' } }), actor)).toMatchObject({ ok: false });
    expect(saveContact(T, input(), actor).ok).toBe(true);
    const dup = saveContact(T, input({ name: 'Other', email: 'MARIA@lgu.gov.ph' }), actor);
    expect(dup).toMatchObject({ ok: false, errors: ['A contact with this email already exists.'] });
  });

  it('creates an organization from the typed name once and reuses it', () => {
    const a = saveContact(T, input({ orgName: 'City Hall' }), actor);
    const b = saveContact(T, input({ email: 'b@lgu.gov.ph', orgName: 'city hall' }), actor);
    expect(a.ok && b.ok).toBe(true);
    expect(listRecords(T, 'org')).toHaveLength(1);
    if (a.ok && b.ok) expect(a.value.orgId).toBe(b.value.orgId);
  });

  it('refuses a stale edit (revision check) and records history', () => {
    const r = saveContact(T, input(), actor);
    if (!r.ok) throw new Error('setup');
    const ok = updateRecord(T, 'contact', r.value.id, { phone: '0917' }, actor, 1);
    expect(ok.ok).toBe(true);
    const stale = updateRecord(T, 'contact', r.value.id, { phone: '0918' }, actor, 1);
    expect(stale).toMatchObject({ ok: false, errors: [expect.stringContaining('changed elsewhere')] });
    const cur = listRecords(T, 'contact')[0];
    expect(cur.revision).toBe(2);
    expect(cur.history.map((h) => h.action)).toEqual(['CREATE', 'EDIT']);
  });

  it('archives with a reason instead of deleting, blocks edits, and restores', () => {
    const r = saveContact(T, input(), actor);
    if (!r.ok) throw new Error('setup');
    expect(archiveRecord(T, 'contact', r.value.id, 'x', actor).ok).toBe(false);
    expect(archiveRecord(T, 'contact', r.value.id, 'Left the agency', actor).ok).toBe(true);
    expect(listRecords(T, 'contact')).toHaveLength(1);
    expect(listRecords(T, 'contact')[0].archived?.reason).toBe('Left the agency');
    expect(updateRecord(T, 'contact', r.value.id, { phone: '1' }, actor).ok).toBe(false);
    expect(restoreRecord(T, 'contact', r.value.id, actor).ok).toBe(true);
    expect(listRecords(T, 'contact')[0].archived).toBeUndefined();
  });

  it('writes audit entries without personal data, and the chain stays valid', () => {
    const r = saveContact(T, input({ name: 'Secret Person', email: 'secret@x.ph' }), actor);
    if (!r.ok) throw new Error('setup');
    updateRecord(T, 'contact', r.value.id, { phone: '0917' }, actor);
    archiveRecord(T, 'contact', r.value.id, 'duplicate', actor);
    const logs = getAuditLogs(T);
    expect(logs.length).toBe(3);
    const blob = JSON.stringify(logs);
    expect(blob).not.toContain('Secret Person');
    expect(blob).not.toContain('secret@x.ph');
    expect(logs.every((l) => l.summary.startsWith('CRM:') && l.actor.name === 'Ana Reyes')).toBe(true);
    expect(verifyAuditIntegrity(T).valid).toBe(true);
  });

  it('opt-out suppresses the address, marks consent withdrawn and blocks re-granting until lifted with evidence', () => {
    const r = saveContact(T, input({ consent: { status: 'GRANTED', source: 'form', at: '2026-01-01' } }), actor);
    if (!r.ok) throw new Error('setup');
    const o = optOutContact(T, r.value.id, 'UNSUBSCRIBED', 'Replied UNSUBSCRIBE', actor);
    expect(o.ok && o.value.consent.status).toBe('WITHDRAWN');
    expect(listSuppressions(T).map((s) => [s.email, s.reason])).toEqual([['maria@lgu.gov.ph', 'UNSUBSCRIBED']]);
    expect(grantConsent(T, r.value.id, 'form', '2026-02-01', actor).ok).toBe(false);
    expect(liftSuppression(T, 'maria@lgu.gov.ph', 'x', actor).ok).toBe(false);
    expect(liftSuppression(T, 'maria@lgu.gov.ph', 'Signed new consent form 2026-02-01', actor).ok).toBe(true);
    // the opt-out record stays on file, only marked as lifted
    expect(listSuppressions(T)[0].lifted?.note).toContain('Signed');
    expect(grantConsent(T, r.value.id, 'Signed form', '2026-02-01', actor).ok).toBe(true);
  });

  it('suppression is idempotent per address', () => {
    suppressEmail(T, 'A@x.ph', 'BOUNCED', 'mail app', actor);
    suppressEmail(T, 'a@X.ph', 'MANUAL', 'again', actor);
    expect(listSuppressions(T)).toHaveLength(1);
    expect(listSuppressions(T)[0].reason).toBe('BOUNCED');
  });

  it('imports contacts in bulk with one audit entry, creating organizations and suppressing withdrawn ones', () => {
    const res = importContacts(T, [
      { ...input({ email: 'a@x.ph', orgName: 'Agency A' }), line: 2 },
      { ...input({ email: 'b@x.ph', orgName: 'Agency A' }), line: 3 },
      { ...input({ email: 'c@x.ph', consent: { status: 'WITHDRAWN', source: 'x', at: '' } }), line: 4 },
    ], actor);
    expect(res.created).toBe(3);
    expect(listRecords(T, 'org')).toHaveLength(1);
    expect(listSuppressions(T).map((s) => s.email)).toEqual(['c@x.ph']);
    expect(getAuditLogs(T).filter((l) => l.summary.includes('imported 3 contacts'))).toHaveLength(1);
  });

  it('exports everything about a person and erases it, keeping the opt-out', () => {
    const r = saveContact(T, input({ consent: { status: 'GRANTED', source: 'form', at: '2026-01-01' } }), actor);
    if (!r.ok) throw new Error('setup');
    const id = r.value.id;
    createRecord(T, 'act', { kind: 'NOTE', subject: 'Called', contactId: id }, actor);
    createRecord(T, 'act', { kind: 'NOTE', subject: 'Unrelated' }, actor);
    createRecord(T, 'log', { contactId: id, toEmail: r.value.email, subject: 's', body: 'b', purpose: 'DIRECT', status: 'DRAFT', channel: 'NONE' }, actor);
    createRecord(T, 'deal', { title: 'D', stage: 'LEAD', valueCents: 100, contactId: id }, actor);
    optOutContact(T, id, 'UNSUBSCRIBED', 'reply', actor);

    const dump: any = exportContactData(T, id, actor);
    expect(dump.contact.id).toBe(id);
    expect(dump.activities).toHaveLength(1);
    expect(dump.emailsLog).toHaveLength(1);
    expect(dump.suppression).toHaveLength(1);

    const e = eraseContact(T, id, actor);
    expect(e).toMatchObject({ ok: true, value: { activities: 1, emails: 1 } });
    expect(listRecords(T, 'contact')).toHaveLength(0);
    expect(listRecords(T, 'act').map((a) => a.subject)).toEqual(['Unrelated']);
    expect(listRecords(T, 'log')).toHaveLength(0);
    expect(listRecords(T, 'deal')[0].contactId).toBeUndefined();
    expect(listSuppressions(T)).toHaveLength(1);
    expect(JSON.stringify(getAuditLogs(T))).not.toContain('maria@lgu.gov.ph');
  });

  it('validates deals (integer centavos, lost reason) and logs stage moves', () => {
    expect(createRecord(T, 'deal', { title: 'X', stage: 'LEAD', valueCents: 10.5 }, actor).ok).toBe(false);
    expect(createRecord(T, 'deal', { title: 'X', stage: 'LEAD', valueCents: -1 }, actor).ok).toBe(false);
    const d = createRecord(T, 'deal', { title: 'Road', stage: 'LEAD', valueCents: 12345678 }, actor);
    if (!d.ok) throw new Error('setup');
    expect(updateRecord(T, 'deal', d.value.id, { stage: 'LOST' }, actor).ok).toBe(false);
    const moved = updateRecord(T, 'deal', d.value.id, { stage: 'WON' }, actor);
    expect(moved.ok && moved.value.history[moved.value.history.length - 1]).toMatchObject({ action: 'STAGE', changes: expect.arrayContaining(['stage: LEAD -> WON']) });
  });

  it('validates activities and campaigns (task needs a due date; template and segment must exist)', () => {
    expect(createRecord(T, 'act', { kind: 'TASK', subject: 'Call' }, actor).ok).toBe(false);
    expect(createRecord(T, 'act', { kind: 'TASK', subject: 'Call', dueDate: '2026-13-40' }, actor).ok).toBe(false);
    expect(createRecord(T, 'act', { kind: 'TASK', subject: 'Call', dueDate: '2026-11-25' }, actor).ok).toBe(true);
    expect(createRecord(T, 'camp', { name: 'C', templateId: 'nope', segmentId: 'nope', status: 'DRAFT' }, actor).ok).toBe(false);
    const tpl = createRecord(T, 'tpl', { name: 'T', subject: 'S', body: 'B' }, actor);
    const seg = createRecord(T, 'seg', { name: 'All', filter: EMPTY_FILTER }, actor);
    if (!tpl.ok || !seg.ok) throw new Error('setup');
    expect(createRecord(T, 'camp', { name: 'C', templateId: tpl.value.id, segmentId: seg.value.id, status: 'DRAFT' }, actor).ok).toBe(true);
  });

  it('send log: batch queue writes one audit entry; statuses move queued -> sent manually / failed', () => {
    const base = { contactId: 'c', toEmail: 'a@x.ph', subject: 's', body: 'b', purpose: 'MARKETING' as const, status: 'QUEUED' as const, channel: 'NONE' as const };
    const { created, errors } = createLogsBatch(T, [base, { ...base, toEmail: 'b@x.ph' }, { ...base, toEmail: 'bad' }], actor, 'Campaign X');
    expect(created).toHaveLength(2);
    expect(errors.length).toBe(1);
    expect(getAuditLogs(T)).toHaveLength(1);
    const sent = setLogStatus(T, created[0].id, 'SENT_MANUALLY', actor, { channel: 'MAILTO' });
    expect(sent.ok && sent.value.sentAt).toMatch(/\+08:00$/);
    const failed = setLogStatus(T, created[1].id, 'FAILED', actor, { error: 'Bounced' });
    expect(failed.ok && failed.value.error).toBe('Bounced');
    const back = setLogStatus(T, created[1].id, 'QUEUED', actor);
    expect(back.ok && back.value.error).toBeUndefined();
  });

  it('settings round-trip, reject bad emails, and default to empty', () => {
    expect(getSettings(T)).toEqual(DEFAULT_SETTINGS);
    expect(saveSettings(T, { ...DEFAULT_SETTINGS, senderEmail: 'nope' }, actor).ok).toBe(false);
    expect(saveSettings(T, { ...DEFAULT_SETTINGS, senderEmail: 'a@b.ph', serialMode: 'SUFFIX' }, actor).ok).toBe(true);
    expect(getSettings(T)).toMatchObject({ senderEmail: 'a@b.ph', serialMode: 'SUFFIX' });
  });

  it('reports damaged records instead of hiding them', () => {
    localStorage.setItem(crmKey(T, 'contact', 'broken'), '{not json');
    localStorage.setItem(crmKey(T, 'deal', 'bad'), JSON.stringify({ id: 'bad', tenantId: T, title: 'x', valueCents: 1.5, stage: 'LEAD' }));
    expect(listRecords(T, 'contact')).toHaveLength(0);
    expect(listDamaged(T)).toHaveLength(2);
  });
});

describe('sending hand-off', () => {
  it('builds a mailto link with encoded subject/body and flags links that are too long', () => {
    const { url, tooLong } = buildMailto({ to: 'a+b@x.ph', subject: 'Hi & bye', body: 'Line1\nLine 2 ₱5' });
    expect(url.startsWith('mailto:a%2Bb@x.ph?subject=Hi%20%26%20bye&body=')).toBe(true);
    expect(decodeURIComponent(url.split('body=')[1])).toBe('Line1\r\nLine 2 ₱5');
    expect(tooLong).toBe(false);
    expect(buildMailto({ to: 'a@x.ph', subject: 's', body: 'x'.repeat(MAILTO_SAFE_LENGTH) }).tooLong).toBe(true);
  });

  it('cannot be header-injected through the subject or recipient', () => {
    const { url } = buildMailto({ to: 'a@x.ph\r\nBcc: evil@x.ph', subject: 'S\r\nBcc: evil@x.ph', body: 'b' });
    expect(url.split('&body=')[0]).not.toMatch(/%0[AD]/i);
    const eml = buildEml({ fromEmail: 'me@x.ph', to: 'a@x.ph', subject: 'S\r\nBcc: evil@x.ph', body: 'b' });
    expect(eml.split('\r\n').some((l) => l.startsWith('Bcc:'))).toBe(false);
  });

  it('builds a valid unsent .eml with UTF-8 base64 body and encoded non-ASCII subject', () => {
    const eml = buildEml({ fromName: 'Ana "A" Reyes', fromEmail: 'ana@x.ph', to: 'm@lgu.ph', subject: 'Quotation ₱1,234', body: 'Kumusta\nSalamat' }, new Date('2026-11-20T00:00:00Z'));
    const [head, bodyB64] = eml.split('\r\n\r\n');
    expect(head).toContain('From: Ana A Reyes <ana@x.ph>');
    expect(head).toContain('To: <m@lgu.ph>');
    expect(head).toMatch(/Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=/);
    expect(head).toContain('X-Unsent: 1');
    expect(head).toContain('Date: Fri, 20 Nov 2026 00:00:00 +0000');
    expect(Buffer.from(bodyB64.replace(/\s/g, ''), 'base64').toString('utf8')).toBe('Kumusta\r\nSalamat');
    expect(emlFileName('Re: Q/1 offer!')).toBe('Re-Q1-offer.eml');
  });

  it('the provider adapter is Not connected and never pretends to send', async () => {
    const p = getEmailProvider();
    expect(p).toBe(notConnectedProvider);
    expect(p.isConfigured()).toBe(false);
    expect(await p.send({ to: 'a@x.ph', subject: 's', body: 'b' })).toEqual({ ok: false, error: expect.stringContaining('Not connected') });
  });
});
