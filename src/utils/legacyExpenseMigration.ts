/**
 * One-time move of the old Project Status expense lists (bidocs_project_expenses_<tenant>_<ref>) into the ledger,
 * so Project Status and Income & Expenses show one set of expenses.
 *
 *  - Idempotent: every legacy item gets a fixed ledger id (legacyexp_<ref>_<id>). An item that is already in the ledger
 *    is never created twice, so running this again, on another device or after a crash cannot double count.
 *  - Nothing is deleted: the old list is copied verbatim to a backup key first, and only then is the old key removed
 *    (so the old screen's data can never be counted a second time). Receipts stay where they are; the ledger entry
 *    points at the same IndexedDB file.
 *  - A marker key keeps a summary of what was moved so the user can be told once.
 */
import { createEntry, getEntry, type EntryInput, type ReceiptRef, type ExpenseCategory } from './ledgerStore';
import { listUnifiedProjects } from './projectStatus';
import { loadPdfData } from './vaultIndexedDB';

export const legacyExpensesPrefix = (tenantId: string) => `bidocs_project_expenses_${tenantId}_`;
export const legacyExpensesBackupKey = (tenantId: string, scope: string) => `bidocs_legacyexp_backup_${tenantId}_${scope}`;
export const legacyMigrationMarkerKey = (tenantId: string) => `bidocs_legacyexp_migration_${tenantId}`;
const legacyReceiptKey = (tenantId: string, scope: string, id: string) => `proj_exp_rcpt_${tenantId}_${scope}_${id}`;

export interface LegacyExpenseItem {
  id: string;
  date: string;
  category: string;
  description: string;
  amount: number;
  orNumber?: string;
  paidBy?: string;
  receiptFileName?: string;
  receiptFileType?: string;
  receiptFileSizeBytes?: number;
  receiptUploadedAt?: string;
}

export interface MigrationSkip { scope: string; id: string; description: string; amount: number; reason: string }
export interface MigrationProject { scope: string; projectId: string; title: string; count: number; cents: number }
export interface MigrationSummary {
  version: 1;
  updatedAt: string;
  migrated: number;
  alreadyInLedger: number;
  totalCents: number;
  projects: MigrationProject[];
  skipped: MigrationSkip[];
  /** The user has seen the one-time summary. */
  acknowledged: boolean;
}

const LEGACY_CATEGORY: Record<string, ExpenseCategory> = {
  'Bidding Documents (ITB) Fee': 'PERMITS_FEES',
  'Bid Security / Surety Bond Premium': 'PERMITS_FEES',
  'Notarial & Legal Fees': 'PERMITS_FEES',
  'Site Inspection & Travel': 'TRANSPORTATION_FARE',
  'Laboratory Testing & Sample Preparation': 'OTHER',
  'Post-Qualification Expenses': 'OTHER',
  'Performance Bond Premium': 'PERMITS_FEES',
  'Contract Signing & Documentary Stamps': 'TAXES',
  'Project Mobilization & Deliveries': 'LOGISTICS',
  'Miscellaneous & Office Supplies': 'OVERHEAD',
};

const safe = (s: string) => String(s).replace(/[^A-Za-z0-9]+/g, '_');
export const legacyEntryId = (scope: string, itemId: string) => `legacyexp_${safe(scope)}_${safe(itemId)}`;

const ymdOk = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export const readMigrationSummary = (tenantId: string): MigrationSummary | null => {
  try {
    const raw = localStorage.getItem(legacyMigrationMarkerKey(tenantId));
    const v = raw ? JSON.parse(raw) : null;
    return v && v.version === 1 ? (v as MigrationSummary) : null;
  } catch {
    return null;
  }
};

/** The summary to show the user, once: something was moved and they have not dismissed it yet. */
export const pendingMigrationSummary = (tenantId: string): MigrationSummary | null => {
  const s = readMigrationSummary(tenantId);
  return s && (s.migrated > 0 || s.skipped.length > 0) && !s.acknowledged ? s : null;
};

export const acknowledgeMigrationSummary = (tenantId: string): void => {
  const s = readMigrationSummary(tenantId);
  if (!s) return;
  try {
    localStorage.setItem(legacyMigrationMarkerKey(tenantId), JSON.stringify({ ...s, acknowledged: true }));
  } catch {}
};

const toInput = (
  tenantId: string,
  scope: string,
  item: LegacyExpenseItem,
  project: { id: string; ref: string; title: string },
  receipts: ReceiptRef[],
): EntryInput => ({
  id: legacyEntryId(scope, item.id),
  kind: 'EXPENSE',
  projectId: project.id,
  projectRef: project.ref,
  projectTitle: project.title,
  date: item.date,
  supplier: 'Not recorded (moved from old Project Status expenses)',
  receiptNo: item.orNumber && item.orNumber !== 'N/A' ? item.orNumber : undefined,
  category: LEGACY_CATEGORY[item.category] ?? 'OTHER',
  description: item.description,
  lines: [],
  deliveryCents: 0,
  vatCents: 0,
  vatIncluded: true,
  discountCents: 0,
  amountCents: Math.round(item.amount * 100),
  paymentMethod: 'OTHER',
  fundingSource: 'OTHER',
  fundingDetail: (item.paidBy || '').trim() || 'Finance / Project Custodian (old record)',
  notes: `Moved from the old Project Status expenses list. Old category: ${item.category || 'none'}.`,
  receipts,
});

export async function migrateLegacyProjectExpenses(
  tenantId: string,
  actor: { id: string; name: string } = { id: 'system', name: 'Authorized User' },
  now: Date = new Date(),
): Promise<MigrationSummary | null> {
  if (!tenantId || typeof localStorage === 'undefined') return readMigrationSummary(tenantId);
  const prefix = legacyExpensesPrefix(tenantId);
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(prefix)) keys.push(k);
  }
  if (keys.length === 0) return readMigrationSummary(tenantId);

  const projects = listUnifiedProjects(tenantId);
  const prev = readMigrationSummary(tenantId);
  const summary: MigrationSummary = prev ?? { version: 1, updatedAt: '', migrated: 0, alreadyInLedger: 0, totalCents: 0, projects: [], skipped: [], acknowledged: false };
  let touched = false;

  for (const key of keys) {
    const scope = key.slice(prefix.length);
    const raw = localStorage.getItem(key);
    let items: LegacyExpenseItem[];
    try {
      const parsed = JSON.parse(raw || '[]');
      if (!Array.isArray(parsed)) throw new Error('not a list');
      items = parsed.filter((x) => x && typeof x === 'object');
    } catch {
      summary.skipped.push({ scope, id: '-', description: 'Unreadable expense list (kept as it is)', amount: 0, reason: 'The saved list could not be read.' });
      touched = true;
      continue; // leave the key alone
    }

    // 1. back up the old list verbatim (never overwritten once it exists)
    const backupKey = legacyExpensesBackupKey(tenantId, scope);
    try {
      if (localStorage.getItem(backupKey) === null) {
        localStorage.setItem(backupKey, JSON.stringify({ backedUpAt: now.toISOString(), scope, source: key, items: raw }));
      }
    } catch {
      summary.skipped.push({ scope, id: '-', description: 'Old expense list', amount: 0, reason: 'Browser storage is full; could not back up, so nothing was moved.' });
      touched = true;
      continue;
    }

    // 2. one ledger entry per item, with a fixed id
    const hit = projects.find((p) => p.refNo === scope);
    const project = hit
      ? { id: hit.id, ref: hit.refNo, title: hit.title }
      : { id: `legacy-${safe(scope)}`, ref: scope, title: `${scope} (project no longer listed)` };
    const row: MigrationProject = { scope, projectId: project.id, title: project.title, count: 0, cents: 0 };

    for (const item of items) {
      const id = legacyEntryId(scope, String(item.id));
      if (getEntry(tenantId, id)) { summary.alreadyInLedger++; continue; }
      const amountCents = Math.round(Number(item.amount) * 100);
      const skip = (reason: string) => {
        summary.skipped.push({ scope, id: String(item.id), description: String(item.description || ''), amount: Number(item.amount) || 0, reason });
      };
      if (!Number.isFinite(amountCents) || amountCents <= 0) { skip('The amount is not a valid positive amount.'); continue; }
      if (!ymdOk(item.date)) { skip('The date is not valid.'); continue; }
      if (!String(item.description || '').trim()) { skip('There is no description.'); continue; }

      const receipts: ReceiptRef[] = [];
      if (item.receiptFileName) {
        const rid = legacyReceiptKey(tenantId, scope, String(item.id));
        let found = false;
        try { found = !!(await loadPdfData(rid)); } catch {}
        if (found) {
          receipts.push({
            id: rid,
            name: item.receiptFileName,
            mime: item.receiptFileType || 'application/pdf',
            size: item.receiptFileSizeBytes || 0,
            addedAt: item.receiptUploadedAt || now.toISOString(),
            docType: 'OTHER',
          });
        }
      }
      const res = createEntry(toInput(tenantId, scope, { ...item, amount: amountCents / 100 }, project, receipts), tenantId, actor, now);
      if (!res.ok) { skip(res.errors.join(' ')); continue; }
      row.count++;
      row.cents += amountCents;
    }

    // 3. only now is the old key retired (the backup holds every item, including any that were skipped)
    try { localStorage.removeItem(key); } catch {}
    if (row.count > 0) {
      summary.projects.push(row);
      summary.migrated += row.count;
      summary.totalCents += row.cents;
    }
    touched = true;
  }

  if (touched) {
    summary.updatedAt = now.toISOString();
    summary.acknowledged = false;
    try { localStorage.setItem(legacyMigrationMarkerKey(tenantId), JSON.stringify(summary)); } catch {}
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('bidocs:ledger-updated', { detail: { tenantId } }));
  }
  return summary;
}
