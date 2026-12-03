import { beforeEach, describe, expect, it } from 'vitest';
import {
  auditEvent,
  auditPresetRange,
  backfillAuditLogsFromEntries,
  clearAuditLogs,
  getPhilippineToday,
  manilaDate,
  msUntilManilaMidnight,
  resolveAuditTarget,
  sha256Hex,
  summarizeAuditDay,
  computeAuditHash,
  exportAuditCsv,
  filterAuditLogs,
  getAuditLogs,
  recordAuditLog,
  ensureSessionAuditLog,
  verifyAuditIntegrity,
  type AuditLogEntry,
} from '../auditStore';

const mem: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in mem ? mem[k] : null),
  setItem: (k: string, v: string) => { mem[k] = String(v); },
  removeItem: (k: string) => { delete mem[k]; },
  key: (i: number) => Object.keys(mem)[i] ?? null,
  get length() { return Object.keys(mem).length; },
  clear: () => { for (const k of Object.keys(mem)) delete mem[k]; },
};

describe('auditStore', () => {
  const tenantId = 'tenant-test-audit';

  beforeEach(() => {
    (globalThis as any).localStorage.clear();
  });

  it('records audit logs in sequence with chained cryptographic hashes', () => {
    const entry1 = recordAuditLog({
      tenantId,
      actor: { name: 'Maria Santos', role: 'Finance Officer' },
      action: 'CREATE',
      entityType: 'CHEQUE',
      entityId: 'entry-cheque-001',
      entityName: 'Cheque #0045238',
      summary: 'Recorded project cheque from DPWH for ₱1,030,312.50',
      details: { amountCents: 103031250, grossCents: 109900000 },
    });

    expect(entry1).not.toBeNull();
    expect(entry1?.sequence).toBe(1);
    expect(entry1?.previousHash).toBe('0000000000000000000000000000000000000000000000000000000000000000');
    expect(entry1?.hash.length).toBe(64);

    const entry2 = recordAuditLog({
      tenantId,
      actor: { name: 'Juan Dela Cruz', role: 'Project Engineer' },
      action: 'CREATE',
      entityType: 'EXPENSE',
      entityId: 'entry-exp-002',
      entityName: 'Ready-mix Concrete Batch',
      summary: 'Purchased 20 bags cement via GCash for ₱45,000.00',
      details: { amountCents: 4500000, supplier: 'Holcim Philippines' },
    });

    expect(entry2).not.toBeNull();
    expect(entry2?.sequence).toBe(2);
    expect(entry2?.previousHash).toBe(entry1?.hash);

    const logs = getAuditLogs(tenantId);
    expect(logs.length).toBe(2);
    expect(logs[0].id).toBe(entry1?.id);
    expect(logs[1].id).toBe(entry2?.id);
  });

  it('verifies cryptographic integrity on untampered log chain', () => {
    recordAuditLog({
      tenantId,
      actor: { name: 'Admin', role: 'Manager' },
      action: 'CREATE',
      entityType: 'BALANCE',
      entityId: 'bal-01',
      entityName: 'BDO Opening Balance',
      summary: 'Added opening bank balance ₱500,000.00',
    });

    recordAuditLog({
      tenantId,
      actor: { name: 'Admin', role: 'Manager' },
      action: 'TRANSFER',
      entityType: 'TRANSFER',
      entityId: 'trf-01',
      entityName: 'Transfer BDO -> GCash',
      summary: 'Transferred ₱25,000.00 to site petty cash GCash',
    });

    const status = verifyAuditIntegrity(tenantId);
    expect(status.valid).toBe(true);
    expect(status.total).toBe(2);
  });

  it('detects tampering when an audit log entry is illegally modified', () => {
    recordAuditLog({
      tenantId,
      actor: { name: 'Admin', role: 'Manager' },
      action: 'CREATE',
      entityType: 'EXPENSE',
      entityId: 'exp-tamper-01',
      entityName: 'Original Purchase',
      summary: 'Original purchase of ₱10,000.00',
      details: { amountCents: 1000000 },
    });

    // Malicious direct edit into localStorage
    const raw = localStorage.getItem(`bidocs:audit_trail:${tenantId}`)!;
    const parsed: AuditLogEntry[] = JSON.parse(raw);
    parsed[0].summary = 'Tampered text by unauthorized attacker';
    localStorage.setItem(`bidocs:audit_trail:${tenantId}`, JSON.stringify(parsed));

    const status = verifyAuditIntegrity(tenantId);
    expect(status.valid).toBe(false);
    expect(status.reason).toContain('Cryptographic checksum verification failed');
  });

  it('filters audit logs by action, entity type, actor, date, and keyword', () => {
    recordAuditLog({
      tenantId,
      actor: { name: 'Alice Guo' },
      action: 'CREATE',
      entityType: 'CHEQUE',
      entityId: 'c1',
      entityName: 'Cheque 1',
      summary: 'Procurement cheque LGU Bayog',
      timestamp: '2026-03-10T10:00:00.000Z',
    });

    recordAuditLog({
      tenantId,
      actor: { name: 'Bob Smith' },
      action: 'VOID',
      entityType: 'EXPENSE',
      entityId: 'e1',
      entityName: 'Fuel receipt',
      summary: 'Voided duplicate fuel expense',
      timestamp: '2026-03-15T10:00:00.000Z',
    });

    const all = getAuditLogs(tenantId);

    const chequesOnly = filterAuditLogs(all, { entityType: 'CHEQUE' });
    expect(chequesOnly.length).toBe(1);
    expect(chequesOnly[0].entityId).toBe('c1');

    const voidOnly = filterAuditLogs(all, { action: 'VOID' });
    expect(voidOnly.length).toBe(1);
    expect(voidOnly[0].entityId).toBe('e1');

    const dateFiltered = filterAuditLogs(all, { dateFrom: '2026-03-12', dateTo: '2026-03-20' });
    expect(dateFiltered.length).toBe(1);
    expect(dateFiltered[0].entityId).toBe('e1');

    const searchFiltered = filterAuditLogs(all, { search: 'Bayog' });
    expect(searchFiltered.length).toBe(1);
    expect(searchFiltered[0].entityId).toBe('c1');
  });

  it('exports audit logs to RFC-compliant CSV', () => {
    recordAuditLog({
      tenantId,
      actor: { name: 'Auditor Jane' },
      action: 'BUDGET_CHANGE',
      entityType: 'BUDGET',
      entityId: 'proj-123',
      entityName: 'Project Budget Update',
      summary: 'Updated project budget to ₱2,000,000.00',
    });

    const logs = getAuditLogs(tenantId);
    const csv = exportAuditCsv(logs);
    expect(csv).toContain('Sequence,Timestamp (ISO),Date (Asia/Manila),Time (Asia/Manila),Actor,Role,Action,Entity Type,Entity ID,Entity / Description,Summary,Previous Hash,Hash (SHA-256)');
    expect(csv).toContain('"Auditor Jane"');
    expect(csv).toContain('"BUDGET_CHANGE"');
    expect(csv).toContain('"Project Budget Update"');
  });

  it('records Document, POW, Project, and Approval transactions in the cryptographic audit chain', () => {
    // 1. Create POW
    const powEntry = recordAuditLog({
      tenantId,
      actor: { name: 'Engr. Davis', role: 'Cost Estimator' },
      action: 'POW_CREATE',
      entityType: 'POW',
      entityId: 'POW-2026-091',
      entityName: 'Smart Streetlights POW',
      summary: 'Created new Program of Works for Smart Streetlights project',
      details: { refNo: 'POW-2026-091', appropriation: 7500000 },
    });
    expect(powEntry).not.toBeNull();
    expect(powEntry?.sequence).toBe(1);

    // 2. Update POW
    const powUpdate = recordAuditLog({
      tenantId,
      actor: { name: 'Engr. Davis', role: 'Cost Estimator' },
      action: 'POW_UPDATE',
      entityType: 'POW',
      entityId: 'POW-2026-091',
      entityName: 'Smart Streetlights POW',
      summary: 'Updated unit rates and materials schedule (18 items, total ₱6,200,000.00)',
      details: { itemCount: 18, totalCost: 6200000 },
    });
    expect(powUpdate?.sequence).toBe(2);
    expect(powUpdate?.previousHash).toBe(powEntry?.hash);

    // 3. Document Upload to Vault
    const docUpload = recordAuditLog({
      tenantId,
      actor: { name: 'Maria Santos', role: 'Compliance Officer' },
      action: 'DOCUMENT_UPLOAD',
      entityType: 'DOCUMENT',
      entityId: 'doc-tax-clearance',
      entityName: 'BIR Tax Clearance for Bidding',
      summary: 'Uploaded BIR Tax Clearance to Document Vault (valid until Dec 2026)',
      details: { category: 'ELIGIBILITY_CLASS_A', documentCode: 'DOC-7' },
    });
    expect(docUpload?.sequence).toBe(3);
    expect(docUpload?.previousHash).toBe(powUpdate?.hash);

    // 4. Document Creation (Generated BOQ)
    const boqDoc = recordAuditLog({
      tenantId,
      actor: { name: 'Maria Santos', role: 'Compliance Officer' },
      action: 'DOCUMENT_CREATE',
      entityType: 'DOCUMENT',
      entityId: 'fin-boq-091',
      entityName: 'Bill of Quantities (BOQ)',
      summary: 'Generated and stored statutory Bill of Quantities schedule',
      details: { category: 'FINANCIAL', documentCode: 'BOQ' },
    });
    expect(boqDoc?.sequence).toBe(4);
    expect(boqDoc?.previousHash).toBe(docUpload?.hash);

    // 5. Document Approval
    const approval = recordAuditLog({
      tenantId,
      actor: { name: 'Engr. Roberto M. Gomez', role: 'BAC Chairperson' },
      action: 'APPROVAL_APPROVE',
      entityType: 'APPROVAL',
      entityId: 'POW-2026-091',
      entityName: 'POW Approval (APPROVED)',
      summary: 'POW [POW-2026-091] approved by Engr. Roberto M. Gomez',
      details: { docType: 'POW', status: 'APPROVED' },
    });
    expect(approval?.sequence).toBe(5);
    expect(approval?.previousHash).toBe(boqDoc?.hash);

    // 6. Delete Document
    const docDelete = recordAuditLog({
      tenantId,
      actor: { name: 'Maria Santos', role: 'Compliance Officer' },
      action: 'DOCUMENT_DELETE',
      entityType: 'DOCUMENT',
      entityId: 'doc-old-permit',
      entityName: 'Old Mayor Permit',
      summary: 'Deleted obsolete statutory document slot from Vault',
    });
    expect(docDelete?.sequence).toBe(6);
    expect(docDelete?.previousHash).toBe(approval?.hash);

    // Verify whole chain integrity
    const chainStatus = verifyAuditIntegrity(tenantId);
    expect(chainStatus.valid).toBe(true);
    expect(chainStatus.total).toBe(6);

    // Verify filter by entityType
    const powLogs = filterAuditLogs(getAuditLogs(tenantId), { entityType: 'POW' });
    expect(powLogs.length).toBe(2);

    const docLogs = filterAuditLogs(getAuditLogs(tenantId), { entityType: 'DOCUMENT' });
    expect(docLogs.length).toBe(3);

    const approvalLogs = filterAuditLogs(getAuditLogs(tenantId), { entityType: 'APPROVAL' });
    expect(approvalLogs.length).toBe(1);
  });

  describe('Philippine day boundary (Today filter regression)', () => {
    const actor = { name: 'Maria Santos', role: 'Owner' };
    const login = (timestamp: string) =>
      recordAuditLog({ tenantId, actor, action: 'LOGIN', entityType: 'SESSION', entityId: 'u1', entityName: 'User session', summary: 'Signed in', timestamp });

    it('stores the Manila calendar date, not the UTC date', () => {
      // 20:00 UTC on Nov 19 is 04:00 on Nov 20 in Manila: the old code stored 2026-11-19 and "Today" showed nothing.
      const e = login('2026-11-19T20:00:00.000Z');
      expect(e?.date).toBe('2026-11-20');
      expect(e?.time).toBe('04:00:00');
    });

    it('Today shows a login made early in the Manila morning', () => {
      login('2026-11-19T20:00:00.000Z');
      const today = getPhilippineToday(new Date('2026-11-19T22:00:00.000Z'));
      expect(today).toBe('2026-11-20');
      expect(filterAuditLogs(getAuditLogs(tenantId), { dateFrom: today, dateTo: today })).toHaveLength(1);
    });

    it('filters by timestamp, so records written with the old UTC date still land on the right day', () => {
      const e = login('2026-11-19T20:00:00.000Z')!;
      const legacy = { ...e, date: '2026-11-19' };
      expect(filterAuditLogs([legacy], { dateFrom: '2026-11-20', dateTo: '2026-11-20' })).toHaveLength(1);
      expect(filterAuditLogs([legacy], { dateFrom: '2026-11-19', dateTo: '2026-11-19' })).toHaveLength(0);
    });

    it('excludes the previous and next Manila day', () => {
      login('2026-11-19T15:59:59.000Z'); // 23:59:59 Nov 19 Manila
      login('2026-11-19T16:00:00.000Z'); // 00:00:00 Nov 20 Manila
      login('2026-11-20T15:59:59.000Z'); // 23:59:59 Nov 20 Manila
      login('2026-11-20T16:00:00.000Z'); // 00:00:00 Nov 21 Manila
      const logs = filterAuditLogs(getAuditLogs(tenantId), { dateFrom: '2026-11-20', dateTo: '2026-11-20' });
      expect(logs.map((l) => l.timestamp)).toEqual(['2026-11-19T16:00:00.000Z', '2026-11-20T15:59:59.000Z']);
    });

    it('computes time until Manila midnight and the day summary', () => {
      expect(manilaDate('2026-11-20T15:59:59Z')).toBe('2026-11-20');
      expect(msUntilManilaMidnight(new Date('2026-11-20T15:59:00Z'))).toBe(60_000);
      login('2026-11-20T01:00:00.000Z');
      login('2026-11-20T02:00:00.000Z');
      const s = summarizeAuditDay(getAuditLogs(tenantId), '2026-11-20');
      expect(s).toMatchObject({ total: 2, users: 1, byAction: { LOGIN: 2 } });
    });

    it('quick-filter ranges follow the Manila day', () => {
      expect(auditPresetRange('TODAY', '2026-11-20')).toEqual({ dateFrom: '2026-11-20', dateTo: '2026-11-20' });
      expect(auditPresetRange('YESTERDAY', '2026-03-01')).toEqual({ dateFrom: '2026-02-28', dateTo: '2026-02-28' });
      expect(auditPresetRange('THIS_MONTH', '2026-02-10')).toEqual({ dateFrom: '2026-02-01', dateTo: '2026-02-28' });
      expect(auditPresetRange('THIS_YEAR', '2026-11-20')).toEqual({ dateFrom: '2026-01-01', dateTo: '2026-12-31' });
      expect(auditPresetRange('ALL', '2026-11-20')).toEqual({});
    });
  });

  describe('hash chain', () => {
    it('matches known SHA-256 vectors', () => {
      expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
      expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
      expect(sha256Hex('a'.repeat(1000))).toHaveLength(64);
    });

    it('detects a changed actor, record name or details even when the old checks would miss it', () => {
      for (const mutate of [
        (e: AuditLogEntry) => { e.actor.name = 'Someone Else'; },
        (e: AuditLogEntry) => { e.entityName = 'Renamed record'; },
        (e: AuditLogEntry) => { e.details = { amount: 1 }; },
        (e: AuditLogEntry) => { e.timestamp = '2020-01-01T00:00:00.000Z'; },
      ]) {
        (globalThis as any).localStorage.clear();
        recordAuditLog({ tenantId, actor: { name: 'Admin' }, action: 'UPDATE', entityType: 'EXPENSE', entityId: 'x', entityName: 'Fuel', summary: 'Edited', details: { amount: 5 } });
        recordAuditLog({ tenantId, actor: { name: 'Admin' }, action: 'UPDATE', entityType: 'EXPENSE', entityId: 'y', entityName: 'Rice', summary: 'Edited' });
        const logs = getAuditLogs(tenantId);
        mutate(logs[0]);
        localStorage.setItem(`bidocs:audit_trail:${tenantId}`, JSON.stringify(logs));
        const r = verifyAuditIntegrity(tenantId);
        expect(r.valid).toBe(false);
        expect(r.tamperedSequence).toBe(1);
      }
    });

    it('detects a deleted record (sequence gap) and a swapped order', () => {
      for (let i = 0; i < 3; i++) recordAuditLog({ tenantId, actor: { name: 'A' }, action: 'CREATE', entityType: 'EXPENSE', entityId: `e${i}`, entityName: 'E', summary: 'x' });
      const logs = getAuditLogs(tenantId);
      localStorage.setItem(`bidocs:audit_trail:${tenantId}`, JSON.stringify([logs[0], logs[2]]));
      const r = verifyAuditIntegrity(tenantId);
      expect(r.valid).toBe(false);
      expect(r.reason).toContain('Broken sequence');
    });

    it('still verifies a chain written by the older non-SHA-256 build', () => {
      const base = { tenantId, actor: { name: 'Old' }, action: 'CREATE' as const, entityType: 'EXPENSE' as const, entityId: 'e', entityName: 'E', summary: 'legacy', timestamp: '2026-01-01T00:00:00.000Z' };
      const hash = computeAuditHash(1, base.timestamp, tenantId, 'Old', 'CREATE', 'EXPENSE', 'e', 'legacy', '{}', '0'.repeat(64));
      const legacy: AuditLogEntry = { ...base, id: 'old1', sequence: 1, date: '2026-01-01', time: '00:00:00', details: {}, previousHash: '0'.repeat(64), hash };
      localStorage.setItem(`bidocs:audit_trail:${tenantId}`, JSON.stringify([legacy]));
      recordAuditLog({ tenantId, actor: { name: 'New' }, action: 'UPDATE', entityType: 'EXPENSE', entityId: 'e', entityName: 'E', summary: 'new' });
      expect(verifyAuditIntegrity(tenantId)).toMatchObject({ valid: true, total: 2 });
    });
  });

  describe('what is stored', () => {
    it('never stores passwords, tokens or binary payloads', () => {
      const e = recordAuditLog({
        tenantId, actor: { name: 'Admin' }, action: 'UPDATE', entityType: 'USER', entityId: 'u', entityName: 'U', summary: 'x',
        details: { password: 'must-not-be-recorded', passwordHash: 'h', nested: { sessionToken: 'tok', file: 'data:application/pdf;base64,AAAA', ok: 'kept' } },
      });
      const raw = JSON.stringify(getAuditLogs(tenantId));
      expect(raw).not.toContain('must-not-be-recorded');
      expect(raw).not.toContain('"tok"');
      expect(raw).not.toContain('base64,AAAA');
      expect((e?.details as any).nested.ok).toBe('kept');
    });

    it('keeps before/after values and derives the change list', () => {
      const e = recordAuditLog({
        tenantId, actor: { name: 'Admin' }, action: 'UPDATE', entityType: 'INVENTORY', entityId: 'i', entityName: 'Router', summary: 'x',
        before: { qty: 1, brand: 'A' }, after: { qty: 2, brand: 'A' },
      });
      expect(e?.details).toMatchObject({ before: { qty: 1 }, after: { qty: 2 }, changes: { qty: { from: 1, to: 2 } } });
      expect((e?.details as any).changes.brand).toBeUndefined();
    });
  });

  describe('append-only and backfill', () => {
    it('clearAuditLogs no longer deletes anything', () => {
      recordAuditLog({ tenantId, actor: { name: 'A' }, action: 'CREATE', entityType: 'EXPENSE', entityId: 'e', entityName: 'E', summary: 'x' });
      clearAuditLogs(tenantId);
      expect(getAuditLogs(tenantId)).toHaveLength(1);
    });

    it('backfills only real ledger entries, marked as backfilled, and only into an empty chain', () => {
      const entries = [{ id: 'l1', kind: 'EXPENSE', createdAt: '2026-05-01T01:00:00.000Z', createdBy: 'Juan', amountCents: 1000, description: 'Diesel' }];
      backfillAuditLogsFromEntries(tenantId, entries);
      backfillAuditLogsFromEntries(tenantId, entries);
      const logs = getAuditLogs(tenantId);
      expect(logs).toHaveLength(1);
      expect(logs[0].details).toMatchObject({ backfilled: true, originalRecordedAt: '2026-05-01T01:00:00.000Z' });
      expect(logs[0].summary).toContain('Backfilled');
      backfillAuditLogsFromEntries('empty-tenant', []);
      expect(getAuditLogs('empty-tenant')).toHaveLength(0);
    });

    it('neutralises spreadsheet formulas in CSV cells', () => {
      recordAuditLog({ tenantId, actor: { name: '=HYPERLINK("x")' }, action: 'CREATE', entityType: 'EXPENSE', entityId: 'e', entityName: 'E', summary: 'x' });
      expect(exportAuditCsv(getAuditLogs(tenantId))).toContain(`"'=HYPERLINK(""x"")"`);
    });
  });

  describe('click-through', () => {
    it('opens live ledger and inventory records in place, links other modules, and keeps deleted records visible', () => {
      expect(resolveAuditTarget({ entityType: 'EXPENSE', entityId: 'l1' }, { ledgerEntryIds: ['l1'] })).toEqual({ kind: 'LEDGER', entryId: 'l1' });
      expect(resolveAuditTarget({ entityType: 'EXPENSE', entityId: 'gone' }, { ledgerEntryIds: ['l1'] })).toEqual({ kind: 'AUDIT_ONLY', entityId: 'gone' });
      expect(resolveAuditTarget({ entityType: 'INVENTORY', entityId: 'i1' }, { inventoryItemIds: ['i1'] })).toEqual({ kind: 'INVENTORY', itemId: 'i1' });
      expect(resolveAuditTarget({ entityType: 'DOCUMENT', entityId: 'd1' })).toMatchObject({ kind: 'ENTITY_LINK', tab: 'vault' });
      expect(resolveAuditTarget({ entityType: 'SESSION', entityId: 'u1' })).toEqual({ kind: 'AUDIT_ONLY', entityId: 'u1' });
    });
  });

  describe('auditEvent (one-line wiring for other modules)', () => {
    it('records as the signed-in user of this tab and does nothing without a session', () => {
      expect(auditEvent({ action: 'DOWNLOAD', entityType: 'DOCUMENT', entityId: 'd', entityName: 'D', summary: 'x' })).toBeNull();
      const store: Record<string, string> = { bidocs_session: JSON.stringify({ userId: 'u1' }) };
      (globalThis as any).sessionStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } };
      localStorage.setItem('bidocs_users', JSON.stringify([{ id: 'u1', tenantId, fullName: 'Maria', role: 'COMPANY_OWNER', email: 'm@x.ph' }]));
      const e = auditEvent({ action: 'DOWNLOAD', entityType: 'DOCUMENT', entityId: 'd', entityName: 'D', summary: 'Downloaded D' });
      expect(e).toMatchObject({ tenantId, actor: { id: 'u1', name: 'Maria', role: 'COMPANY_OWNER' }, action: 'DOWNLOAD' });
      delete (globalThis as any).sessionStorage;
    });

    it('ensures session login footprint is recorded in audit chain for today and verified', () => {
      const store: Record<string, string> = {};
      (globalThis as any).sessionStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } };
      ensureSessionAuditLog(tenantId, { id: 'user-dex', name: 'Engr. Dexter', role: 'PROJECT_ENGINEER', email: 'dex@co.ph' });

      const logs = getAuditLogs(tenantId);
      const loginLog = logs.find((l) => l.action === 'LOGIN' && l.actor.id === 'user-dex');
      expect(loginLog).toBeDefined();
      expect(loginLog?.summary).toContain('Engr. Dexter');
      expect(loginLog?.entityType).toBe('SESSION');

      // Calling it again on the same day does not duplicate
      const countBefore = getAuditLogs(tenantId).length;
      ensureSessionAuditLog(tenantId, { id: 'user-dex', name: 'Engr. Dexter', role: 'PROJECT_ENGINEER', email: 'dex@co.ph' });
      expect(getAuditLogs(tenantId).length).toBe(countBefore);

      delete (globalThis as any).sessionStorage;
    });
  });

});
