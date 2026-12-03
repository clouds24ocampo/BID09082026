/**
 * Removes any leftover DEMO company (test data) from this device.
 *
 * The demo loader no longer exists. This stays so a demo company created earlier is removed automatically the next
 * time the app opens, before any screen reads storage. Only companies whose id starts with the reserved
 * `demo-tenant-` prefix are touched; real companies are never affected. Nothing is queued for online sync.
 */
import { purgeTenantData } from './vaultIndexedDB';
import { rawStorage, runUntracked } from '../sync/hooks';

const DEMO_TENANT_PREFIX = 'demo-tenant-';
const isDemoTenantId = (id: unknown): id is string => typeof id === 'string' && id.startsWith(DEMO_TENANT_PREFIX);

const readList = (key: string): any[] => {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/** Fast synchronous check, so a normal start-up costs nothing. */
export function hasDemoData(): boolean {
  try {
    if (readList('bidocs_tenants').some((t) => isDemoTenantId(t?.id))) return true;
    if (readList('bidocs_users').some((u) => isDemoTenantId(u?.tenantId))) return true;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('bidocs_') && k.includes(DEMO_TENANT_PREFIX)) return true;
    }
  } catch {
    /* storage unavailable: nothing to purge */
  }
  return false;
}

/** Removes the demo company, its login, projects, ledger, documents, receipts and session. Returns keys removed. */
export async function purgeDemoDataIfPresent(): Promise<number> {
  if (!hasDemoData()) return 0;
  const tenants = readList('bidocs_tenants');
  const demoIds = [...new Set(tenants.map((t) => t?.id).filter(isDemoTenantId))] as string[];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    const m = k && k.startsWith('bidocs_') ? /demo-tenant-[A-Za-z0-9]+/.exec(k) : null;
    if (m && !demoIds.includes(m[0])) demoIds.push(m[0]);
  }
  let removed = 0;

  await runUntracked(async () => {
    for (const tenantId of demoIds) {
      const oppIds = readList(`bidocs_opportunities_${tenantId}`).map((o) => o?.id).filter(Boolean) as string[];
      await purgeTenantData(tenantId, oppIds).catch((e) => console.error('[demo] purge failed:', e));
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && key.startsWith('bidocs_') && key.includes(tenantId)) {
          rawStorage.remove(key);
          removed++;
        }
      }
    }
    const users = readList('bidocs_users');
    const keptUsers = users.filter((u) => !isDemoTenantId(u?.tenantId));
    if (keptUsers.length !== users.length) rawStorage.set('bidocs_users', JSON.stringify(keptUsers));
    const keptTenants = tenants.filter((t) => !isDemoTenantId(t?.id));
    if (keptTenants.length !== tenants.length) rawStorage.set('bidocs_tenants', JSON.stringify(keptTenants));
    try {
      const s = JSON.parse(sessionStorage.getItem('bidocs_session') || 'null');
      if (s && typeof s.userId === 'string' && s.userId.startsWith('demo-user-')) {
        sessionStorage.removeItem('bidocs_session');
        sessionStorage.removeItem('bidocs_auth_mode');
      }
    } catch {
      /* ignore */
    }
  });
  return removed;
}
