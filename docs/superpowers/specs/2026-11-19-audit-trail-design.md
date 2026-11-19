# Audit Trail End-to-End Design

## Status

Approved for specification review. Implementation is not started.

## Goal

Create a complete, real-time, auditable footprint of user and system activity across the BiDOCS application. The Dashboard and Audit Trail tab must show the current day immediately, retain historical records without end-of-day deletion, preserve a cryptographic chain, and allow a user to open the linked transaction or record.

## Scope

The first implementation phase includes:

- Successful and failed login attempts.
- Logout, session expiry, idle timeout, and account/session invalidation.
- Create, update, void, restore, print, preview, download, import, merge, approve, and reject actions.
- Ledger, inventory, vault, project, payment, POW, quotation, bid package, and settings actions.
- Live Dashboard audit activity.
- Automatic daily Dashboard and Audit Trail refresh.
- An explicit `Today` preset that filters to the local Philippine calendar day.
- Click-through from an audit row to the source transaction or a record snapshot.
- Cryptographic integrity verification.
- IndexedDB persistence with migration from existing localStorage audit records.

Opportunity Finder behavior is out of scope and must remain unchanged.

## Storage Decision

Use IndexedDB as the primary append-only audit store.

Reasons:

- Avoid localStorage quota limits as the audit trail grows.
- Support complete historical footprints without in-memory-only loading.
- Keep audit records outside the normal application-data payload.
- Preserve the existing hash-chain concept while removing browser storage pressure.

IndexedDB may keep an append-only object store of audit blocks and a separate migration marker. Existing `bidocs:audit-*` localStorage records are copied once into IndexedDB and then left as compatibility data. No audit row has a delete or edit API.

Optional Supabase synchronization is a later phase. The initial implementation remains local-first and tenant-scoped.

## Record Model

Each audit block contains:

- Immutable record ID and sequence number.
- ISO timestamp and tenant-local date/time fields.
- Tenant ID and optional project/reference ID.
- Actor ID and display name.
- Action: create, update, void, restore, login, logout, session, download, print, preview, merge, approve, reject, import, or export.
- Entity type and entity ID.
- Entity name and human-readable summary.
- A summary link or record reference for click-through.
- Previous hash and SHA-256 current hash.
- Optional non-sensitive details needed to explain the activity.

Passwords, password hashes, full session secrets, and raw PDF/base64 payloads must never be stored in audit details.

The selected snapshot strategy is summary plus source-record link. When a source record no longer exists, the audit row remains available and shows its stored summary and entity reference.

## Chain Integrity

Keep a genesis previous hash and chain each sequence to the prior hash. Hash input remains deterministic and excludes mutable UI state.

Integrity verification must report:

- Valid or invalid chain.
- Sequence gap or duplicate detection.
- First broken record.
- Verified record count.
- Existing vs. stored head hash.

The existing verification algorithm is retained conceptually and moved to the IndexedDB-backed store.

## UI Behavior

### Audit Trail Tab

- Today is the default preset after sign-in.
- `Today` sets the date range to the Philippine local calendar date and executes immediately.
- Search and filters remain available.
- Whole-trail loading is still paginated, not an unconditional large render.
- Every matching row shows timestamp, actor, action, module/entity, summary, checksum, and a proof action.
- Clicking the entity or `Check Tx` opens a detail view for financial records or a generic entity-detail view for non-financial records.
- If no source record exists, the generic view explains that the record was deleted or archived and still shows the immutable audit summary.

### Dashboard

- The dashboard and Audit Trail tab subscribe to `bidocs:audit_updated`, storage/sync events, and window focus.
- The dashboard displays the latest live activity and today's counts.
- No timer clears records at end of day.
- A day boundary trigger reloads the current and newly-selected day only.
- Exported Dashboard audit data uses the same filtered audit source.

## Login and Session Footprint

Authentication records are written only after the relevant outcome is known:

- Failed login: tenant may be unknown, so record against a safe tenant-independent actor or no-tenant security event. Never record the password.
- Successful login: tenant, user ID, name, role, and session start.
- Logout: tenant, user ID, session end reason.
- Idle timeout and absolute session expiry: tenant, user ID, session end reason.
- Invalidated session: tenant, user ID, invalidation reason.

## Data Integration

Create one shared `auditStore` API for all modules:

- `recordAuditEvent`
- `getAuditEvents`
- `getAuditEventsByDateRange`
- `getAuditEventCount`
- `verifyAuditIntegrity`
- `searchAuditEvents`
- `migrateLocalStorageAudit`

Callers must provide stable entity IDs and project/reference IDs where applicable. Callbacks and UI components must not write raw audit objects directly.

## Error Handling

- Failed IndexedDB writes are surfaced explicitly and must not be silently represented as successful operations.
- Failed writes must create a visible storage warning and retry on the next event.
- Existing localStorage data is never destructively removed during migration.
- Malformed records are excluded from normal results and counted in integrity verification.

## PDF and Export

Audit Trail PDF and CSV exports include only the active filtered records and show:

- Date/time range.
- Tenant/company.
- Actor.
- Entity/reference.
- Summary.
- Sequence and checksum.
- Export timestamp.

No export may remove or alter source audit records.

## Testing

Minimum coverage:

- Login success, failed login, logout, idle timeout, and absolute timeout produce records.
- Today filter includes only current Philippine local-date records.
- The dashboard and Audit Trail tab update immediately after an audit event.
- Click-through resolves ledger and non-ledger entities.
- Missing source records display a recoverable audit-only detail view.
- Hash chain remains valid after migration.
- Tampering is detected.
- Pagination prevents large unbounded renders.
- LocalStorage migration is one-time and does not duplicate records.
- Raw passwords and PDF/base64 payloads are absent from audit details.
- Existing non-audit module behavior and Opportunity Finder remain unchanged.
