# Audit Trail End-to-End Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Dashboard and Audit Trail tab show live, tenant-scoped, cryptographically verifiable daily activity and open the linked transaction or record.

**Architecture:** Keep the existing `auditStore` public API compatible while adding an IndexedDB append-only mirror. Authentication and application mutations call one shared event recorder, Today filtering runs in the Philippine local day, and the UI subscribes to `bidocs:audit_updated` for real-time refresh. LocalStorage remains a backward-compatible migration source and offline mirror until IndexedDB migration completes.

**Tech Stack:** React 19, TypeScript, IndexedDB, Vitest, existing SHA-256-chain-compatible audit utilities, Vite.

**Spec:** `docs/superpowers/specs/2026-11-19-audit-trail-design.md`

## Global Constraints

- Preserve all existing BiDOCS PDF rules; no `URL.createObjectURL` in `buildMergedThreeLayerPdfDataUrl`.
- Preserve Legal Portrait [612, 936] and Legal Landscape [936, 612] behavior.
- Preserve project isolation and never expose another tenant's audit records.
- No Opportunity Finder behavior changes.
- No audit delete or edit API.
- Audit records must not contain passwords, password hashes, session secrets, or raw PDF/base64 payloads.
- End-of-day is a view boundary only; never delete or archive audit records.
- Run `npx tsc --noEmit` and `npm run validate` before completion.

---

### Task 1: Add IndexedDB Audit Storage

**Files:**
- Create: `src/utils/auditDb.ts`
- Modify: `src/utils/auditStore.ts`
- Test: `src/utils/__tests__/auditStore.test.ts`
- Test: `src/utils/__tests__/auditDb.test.ts`

**Interfaces:**
- Consumes: `AuditLogEntry` from `auditStore`.
- Produces:
  - `openAuditDb(): Promise<IDBDatabase>`
  - `getIndexedAuditLogs(tenantId: string): Promise<AuditLogEntry[]>`
  - `appendIndexedAuditLog(entry: AuditLogEntry): Promise<void>`
  - `migrateLocalAuditLogs(tenantId: string): Promise<{ migrated: number; duplicates: number }>`

- [ ] **Step 1: Write failing IndexedDB migration tests**

```typescript
import { describe, expect, it } from 'vitest';
import { migrateLocalAuditLogs, getIndexedAuditLogs } from '../auditDb';

describe('auditDb', () => {
  it('imports existing tenant audit records once', async () => {
    const result = await migrateLocalAuditLogs('tenant-test');
    expect(result.migrated).toBeGreaterThanOrEqual(0);
    expect(result.duplicates).toBeGreaterThanOrEqual(0);
  });

  it('never merges audit records across tenants', async () => {
    const logsA = await getIndexedAuditLogs('tenant-a');
    const logsB = await getIndexedAuditLogs('tenant-b');
    expect(logsA.every((entry) => entry.tenantId === 'tenant-a')).toBe(true);
    expect(logsB.every((entry) => entry.tenantId === 'tenant-b')).toBe(true);
  });
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `npm test -- src/utils/__tests__/auditDb.test.ts`

Expected: fail because `auditDb.ts` and its exports do not exist.

- [ ] **Step 3: Implement the append-only database**

Create `src/utils/auditDb.ts` with database `BiDOCS_AuditDB`, version `1`, object stores:

```typescript
const STORE_AUDIT_LOGS = 'auditLogs';
const STORE_MIGRATION = 'migration';
```

`auditLogs` is keyed by `id`; indexes are `by_tenant` on `tenantId`, `by_tenant_sequence` on `[tenantId, sequence]`, and `by_tenant_timestamp` on `[tenantId, timestamp]`.

`appendIndexedAuditLog` must reject writes when `tenantId` or `id` is empty, and must not delete or update an existing key. If `put` returns, verify the existing ID would not be overwritten:

```typescript
const existing = await store.get(entry.id);
if (existing) {
  throw new Error(`Immutable audit record already exists: ${entry.id}`);
}
store.add(entry);
```

`migrateLocalAuditLogs` reads `bidocs:audit_trail:${tenantId}` once, calls `add` only for missing IDs, and writes a migration record containing `{ tenantId, migratedAt, sourceCount }`.

- [ ] **Step 4: Run the database test**

Run: `npm test -- src/utils/__tests__/auditDb.test.ts src/utils/__tests__/auditStore.test.ts`

Expected: both test files pass.

- [ ] **Step 5: Commit**

```bash
git add src/utils/auditDb.ts src/utils/auditStore.ts src/utils/__tests__/auditDb.test.ts src/utils/__tests__/auditStore.test.ts
git commit -m "feat: add IndexedDB audit storage"
```

### Task 2: Make `auditStore` Mirror and Migrate Safely

**Files:**
- Modify: `src/utils/auditStore.ts`
- Modify: `src/utils/__tests__/auditStore.test.ts`

**Interfaces:**
- Produces:
  - `getAuditLogsAsync(tenantId: string): Promise<AuditLogEntry[]>`
  - `getAuditLogsCountAsync(tenantId: string): Promise<number>`
  - `recordAuditLog(...)` dispatches `bidocs:audit_updated` after localStorage and IndexedDB operations complete or fail.

- [ ] **Step 1: Add failing tests for async reads and migration**

```typescript
it('returns IndexedDB-backed records for a tenant', async () => {
  recordAuditLog({
    tenantId,
    actor: { id: 'user-1', name: 'Maria Santos' },
    action: 'CREATE',
    entityType: 'DOCUMENT',
    entityId: 'doc-1',
    entityName: 'Tax Clearance',
    summary: 'Uploaded Tax Clearance',
  });

  const logs = await getAuditLogsAsync(tenantId);
  expect(logs.some((entry) => entry.entityId === 'doc-1')).toBe(true);
});

it('does not include raw secrets in audit details', () => {
  recordAuditLog({
    tenantId,
    actor: { name: 'Admin' },
    action: 'UPDATE',
    entityType: 'PROJECT',
    entityId: 'project-1',
    entityName: 'Project',
    summary: 'Updated project',
    details: { password: 'must-not-be-recorded' },
  });

  const raw = JSON.stringify(getAuditLogs(tenantId));
  expect(raw).not.toContain('must-not-be-recorded');
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `npm test -- src/utils/__tests__/auditStore.test.ts`

Expected: `getAuditLogsAsync` is missing and secret-detail test fails until the implementation sanitizes details.

- [ ] **Step 3: Implement sanitization and async bridge**

Sanitize details before hash and persistence:

```typescript
const BLOCKED_DETAIL_KEYS = new Set(['password', 'passwordHash', 'passwordSalt', 'session', 'sessionToken', 'fileDataUrl']);

function sanitizeAuditDetails(details: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(details).filter(([key]) => !BLOCKED_DETAIL_KEYS.has(key)),
  );
}
```

Keep `recordAuditLog` synchronous for existing callers. After localStorage persistence succeeds, start:

```typescript
void appendIndexedAuditLog(newEntry)
  .catch((error) => window.dispatchEvent(new CustomEvent('bidocs:audit_storage_error', {
    detail: { tenantId, entryId: newEntry.id, error: String(error) },
  })));
```

Always dispatch `bidocs:audit_updated` after local and IndexedDB work settles. `getAuditLogsAsync` migrates once, then returns indexed records sorted by sequence.

- [ ] **Step 4: Run tests**

Run: `npm test -- src/utils/__tests__/auditStore.test.ts src/utils/__tests__/auditDb.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/utils/auditStore.ts src/utils/__tests__/auditStore.test.ts
git commit -m "feat: bridge audit chain to IndexedDB"
```

### Task 3: Record Authentication and Session Activity

**Files:**
- Modify: `src/context/AuthContext.tsx`
- Test: `src/utils/__tests__/auditStore.test.ts`
- Test: `src/utils/__tests__/appMount.test.ts`

- [ ] **Step 1: Write failing authentication audit tests**

Add tests that cover successful login, failed login, logout, idle timeout, absolute timeout, and invalidated sessions.

```typescript
it('accepts login and session actions in the audit type union', () => {
  const actions: AuditAction[] = ['LOGIN', 'LOGIN_FAILED', 'LOGOUT', 'SESSION_END', 'SESSION_INVALIDATED'];
  expect(actions).toHaveLength(5);
});
```

Expected tests fail if `LOGIN` and `LOGIN_FAILED` and `SESSION_END` actions are absent.

- [ ] **Step 2: Extend audit action types**

Add `LOGIN`, `LOGIN_FAILED`, `LOGOUT`, `SESSION_END`, `SESSION_INVALIDATED`, `DOWNLOAD`, `PRINT`, `PREVIEW`, and `EXPORT` to `AuditAction`.

Add `SESSION`, `TENANT`, `AUTH` to `AuditEntityType` only if needed by a specific transaction.

- [ ] **Step 3: Instrument authentication**

In `login`, record failed login without tenant or password data. On successful verification, record:

```typescript
recordAuditLog({
  tenantId: found.tenantId,
  actor: { id: found.id, name: found.fullName, role: found.role, email: found.email },
  action: 'LOGIN',
  entityType: 'SESSION',
  entityId: updated.id,
  entityName: 'User session',
  summary: 'Signed in successfully',
  details: { sessionStart: new Date().toISOString() },
});
```

In `logout`, `endSession`, idle timeout, absolute timeout, and invalid-session cleanup record `LOGOUT` or `SESSION_END` with a reason and no secret values.

- [ ] **Step 4: Run authentication and audit tests**

Run: `npm test -- src/utils/__tests__/auditStore.test.ts src/utils/__tests__/appMount.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/context/AuthContext.tsx src/utils/auditStore.ts src/utils/__tests__/auditStore.test.ts src/utils/__tests__/appMount.test.ts
git commit -m "feat: record authentication audit activity"
```

### Task 4: Make Today and Live Refresh the Default Audit View

**Files:**
- Modify: `src/components/audit/AuditTrailView.tsx`
- Modify: `src/components/dashboard/DashboardView.tsx`
- Test: `src/utils/__tests__/auditStore.test.ts`

- [ ] **Step 1: Write failing Today-filter tests**

```typescript
it('filters records only to the Philippine calendar date', () => {
  const baseEntry: AuditLogEntry = {
    id: 'aud-day-test',
    sequence: 1,
    timestamp: '2026-11-19T01:00:00.000Z',
    date: '2026-11-19',
    time: '09:00:00',
    tenantId: 'tenant-test',
    actor: { name: 'Test User' },
    action: 'LOGIN',
    entityType: 'SESSION',
    entityId: 'session-1',
    entityName: 'User session',
    summary: 'Signed in successfully',
    previousHash: '0'.repeat(64),
    hash: '1'.repeat(64),
  };
  const logs: AuditLogEntry[] = [
    baseEntry,
    { ...baseEntry, id: 'aud-day-test-2', date: '2026-11-18' },
  ];

  expect(filterAuditLogs(logs, { dateFrom: '2026-11-19', dateTo: '2026-11-19' }))
    .toHaveLength(1);
});
```

- [ ] **Step 2: Update initial state and refresh listeners**

Initialize `dateFrom` and `dateTo` with `getPhilippineToday()` and call `executeQuery` once after the tenant is resolved.

Add these listeners:

```typescript
window.addEventListener('bidocs:audit_updated', refreshAudit);
window.addEventListener('bidocs:audit_storage_error', refreshAuditError);
window.addEventListener('storage', refreshAudit);
window.addEventListener('focus', refreshAudit);
```

Remove the "Audit Trail is Empty (Zero-Memory Mode)" presentation. It must show records loaded by the selected Today preset and explain no records only when the filtered result is truly empty.

- [ ] **Step 3: Run view and store tests**

Run: `npm test -- src/utils/__tests__/auditStore.test.ts src/utils/__tests__/dashboardAnalytics.test.ts`

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/components/audit/AuditTrailView.tsx src/components/dashboard/DashboardView.tsx src/utils/__tests__/auditStore.test.ts
git commit -m "feat: add live daily audit views"
```

### Task 5: Add Click-Through Transaction and Record Details

**Files:**
- Modify: `src/components/audit/AuditTrailView.tsx`
- Modify: `src/components/ledger/EntryDetailModal.tsx`
- Test: `src/utils/__tests__/auditStore.test.ts`

- [ ] **Step 1: Write failing entity-resolution test**

```typescript
it('keeps an audit row visible after its source entity is missing', () => {
  const row = {
    entityType: 'DOCUMENT',
    entityId: 'missing-doc',
    entityName: 'Deleted Tax Clearance',
    summary: 'Archived document',
  };
  expect(resolveAuditTarget(row, [])).toEqual({
    kind: 'AUDIT_ONLY',
    entityId: 'missing-doc',
  });
});
```

- [ ] **Step 2: Implement target resolution**

Add a small resolver:

```typescript
export type AuditTarget =
  | { kind: 'LEDGER'; entry: LedgerEntry }
  | { kind: 'AUDIT_ONLY'; log: AuditLogEntry }
  | { kind: 'ENTITY_LINK'; type: AuditEntityType; id: string };

export function resolveAuditTarget(
  log: AuditLogEntry,
  ledgerEntries: LedgerEntry[],
): AuditTarget
```

Rows with `entityType` of `CHEQUE`, `EXPENSE`, `BALANCE`, or `TRANSFER` open `EntryDetailModal`. All other resolved source records open a generic audit detail panel containing:

- Actor.
- Timestamp.
- Action.
- Entity name and ID.
- Stored summary.
- Project/reference if present.
- Previous hash and current hash.
- Verification status.
- "Source record missing or archived" when no live entity is linked.

- [ ] **Step 3: Run tests**

Run: `npm test -- src/utils/__tests__/auditStore.test.ts src/utils/__tests__/ledgerStore.test.ts`

Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/components/audit/AuditTrailView.tsx src/components/ledger/EntryDetailModal.tsx src/utils/__tests__/auditStore.test.ts
git commit -m "feat: link audit rows to transaction details"
```

### Task 6: Final Validation and Coverage

**Files:**
- Modify: `src/utils/__tests__/auditStore.test.ts`
- Modify: `src/utils/__tests__/auditDb.test.ts`

- [ ] **Step 1: Run targeted tests**

Run: `npm test -- src/utils/__tests__/auditStore.test.ts src/utils/__tests__/auditDb.test.ts src/utils/__tests__/dashboardAnalytics.test.ts src/utils/__tests__/appMount.test.ts`

Expected: all targeted tests pass.

- [ ] **Step 2: Run typecheck**

Run: `npx tsc --noEmit`

Expected: no TypeScript errors.

- [ ] **Step 3: Run repository validation**

Run: `npm run validate`

Expected: typecheck and PDF guard pass.

- [ ] **Step 4: Run full tests**

Run: `npm test`

Expected: existing suite plus audit tests pass. Stop and report failures with the exact file and test name rather than committing a partial fix.

- [ ] **Step 5: Commit validation fixture updates**

```bash
git add src/utils/__tests__/auditStore.test.ts src/utils/__tests__/auditDb.test.ts
git commit -m "test: complete audit trail coverage"
```
