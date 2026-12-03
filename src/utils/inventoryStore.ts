/**
 * inventoryStore.ts - Multi-Warehouse Inventory & Project Asset Management System
 *
 * Tracks equipment, devices, and construction materials across:
 *  - Warehouse 1 (Main Central Warehouse)
 *  - Warehouse 2 (Secondary Warehouse)
 *  - Warehouse 3 (Site Storage / Project Yard)
 *
 * Key Capabilities:
 *  - Categorization: IT Equipment & Devices, Construction Materials, Tools & Equipment.
 *  - Item Specs: Serial Number, MAC Address, Model, Brand, Unit Cost, and Item Picture (compressed).
 *  - Project Allocation / Cost of Goods Sold (COGS): Once an item is allocated to a project,
 *    it is deducted from active warehouse stock and recorded as Cost of Goods Sold (COGS) for that project.
 *  - Project Delivery Verification: Allows uploading proof-of-delivery / on-site installation pictures.
 *  - Audit logging of all additions, allocations, and site deliveries.
 */
import { type Centavos, formatPesos } from './ledgerMoney';
import { recordAuditLog, diffForAudit } from './auditStore';
import { savePdfData, loadPdfData, deletePdfData } from './vaultIndexedDB';

export interface WarehouseInfo {
  id: string;
  name: string;
  location?: string;
  description?: string;
  createdAt: string;
}

export type WarehouseId = string;

export const WAREHOUSE_NAMES: Record<string, string> = {
  WAREHOUSE_1: 'Warehouse 1',
  WAREHOUSE_2: 'Warehouse 2',
  WAREHOUSE_3: 'Warehouse 3',
};

const WAREHOUSE_STORAGE_PREFIX = 'bidocs_warehouses_';
const warehouseStorageKey = (tenantId: string) => `${WAREHOUSE_STORAGE_PREFIX}${tenantId}`;

/** List user-created warehouses for this company */
export function listWarehouses(tenantId: string): WarehouseInfo[] {
  if (!tenantId || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(warehouseStorageKey(tenantId));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // fallback
  }
  return [];
}

/** Create or update a custom warehouse location */
export function saveWarehouse(
  tenantId: string,
  name: string,
  location?: string,
  actorName = 'Authorized User',
  description?: string,
  existingId?: string,
): WarehouseInfo {
  if (!tenantId) throw new Error('Tenant ID required');
  const warehouses = listWarehouses(tenantId);
  const trimmedName = name.trim();
  const id = existingId || `wh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();

  const idx = warehouses.findIndex((w) => w.id === id || w.name.toLowerCase() === trimmedName.toLowerCase());
  let saved: WarehouseInfo;
  if (idx >= 0) {
    saved = {
      ...warehouses[idx],
      name: trimmedName,
      location: location !== undefined ? location.trim() : warehouses[idx].location,
      description: description !== undefined ? description.trim() : warehouses[idx].description,
    };
    warehouses[idx] = saved;
  } else {
    saved = {
      id,
      name: trimmedName,
      location: location?.trim() || undefined,
      description: description?.trim() || undefined,
      createdAt: now,
    };
    warehouses.push(saved);
  }

  try {
    localStorage.setItem(warehouseStorageKey(tenantId), JSON.stringify(warehouses));
    recordAuditLog({
      tenantId,
      actor: { name: actorName },
      action: idx >= 0 ? 'UPDATE' : 'CREATE',
      entityType: 'INVENTORY',
      entityId: saved.id,
      entityName: saved.name,
      summary: `${idx >= 0 ? 'Updated' : 'Added'} warehouse location: "${saved.name}"${saved.location ? ` (${saved.location})` : ''}`,
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bidocs:inventory_updated', { detail: { tenantId, warehouseId: saved.id } }));
    }
  } catch {
    /* storage blocked: nothing was written, so nothing is audited */
  }
  return saved;
}

/** Delete a warehouse location */
export function deleteWarehouse(tenantId: string, warehouseId: string, actorName = 'Authorized User'): void {
  if (!tenantId || !warehouseId || typeof localStorage === 'undefined') return;
  const warehouses = listWarehouses(tenantId);
  const existing = warehouses.find((w) => w.id === warehouseId || w.name === warehouseId);
  const targetId = existing?.id || warehouseId;
  const filtered = warehouses.filter((w) => w.id !== targetId);
  try {
    localStorage.setItem(warehouseStorageKey(tenantId), JSON.stringify(filtered));
    if (existing) {
      recordAuditLog({
        tenantId,
        actor: { name: actorName },
        action: 'DELETE',
        entityType: 'INVENTORY',
        entityId: targetId,
        entityName: existing.name,
        before: { ...existing },
        summary: `Removed warehouse location: "${existing.name}"`,
      });
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bidocs:inventory_updated', { detail: { tenantId } }));
    }
  } catch {
    /* storage blocked: nothing was written, so nothing is audited */
  }
}

/** Resolve display name for a warehouse ID or name */
export function getWarehouseName(tenantId: string, warehouseIdOrName?: string): string {
  if (!warehouseIdOrName) return 'Warehouse Storage';
  const warehouses = listWarehouses(tenantId);
  const found = warehouses.find((w) => w.id === warehouseIdOrName || w.name.toLowerCase() === warehouseIdOrName.toLowerCase());
  if (found) return found.name;
  return WAREHOUSE_NAMES[warehouseIdOrName] || warehouseIdOrName;
}

export type InventoryCategory =
  | 'IT_EQUIPMENT'
  | 'CONSTRUCTION_MATERIALS'
  | 'TOOLS_EQUIPMENT'
  | 'OFFICE_SUPPLIES'
  | 'OTHER';

export const INVENTORY_CATEGORY_LABELS: Record<InventoryCategory, string> = {
  IT_EQUIPMENT: 'IT Equipment & Devices',
  CONSTRUCTION_MATERIALS: 'Construction Materials',
  TOOLS_EQUIPMENT: 'Tools & Heavy Equipment',
  OFFICE_SUPPLIES: 'Office & Operational Supplies',
  OTHER: 'Other Assets & Materials',
};

export type InventoryStatus =
  | 'IN_STOCK' // Available in Warehouse (1, 2, or 3)
  | 'ALLOCATED_TO_PROJECT' // Dispatched / Assigned to Project (Recorded as COGS)
  | 'DELIVERED_TO_PROJECT' // Delivered on site (With delivery / installation photo)
  | 'CONSUMED'; // Consumed / Embedded in Project Infrastructure

export const INVENTORY_STATUS_LABELS: Record<InventoryStatus, string> = {
  IN_STOCK: 'In Stock (Warehouse)',
  ALLOCATED_TO_PROJECT: 'Allocated to Project (COGS)',
  DELIVERED_TO_PROJECT: 'Delivered to Site',
  CONSUMED: 'Installed / Consumed',
};

export interface InventoryHistoryItem {
  at: string;
  by: string;
  action: 'CREATE' | 'ALLOCATE' | 'DELIVER' | 'RETURN' | 'UPDATE' | 'DELETE';
  summary: string;
  details?: Record<string, any>;
}

export interface InventoryItem {
  id: string;
  tenantId: string;
  name: string;
  category: InventoryCategory;
  /** IT / ICT item: shows and stores MAC address and firmware. Items saved before this flag existed count as ICT when their category is IT Equipment. */
  isIct?: boolean;
  brand?: string;
  model?: string;
  serialNo?: string;
  /** Normalised XX:XX:XX:XX:XX:XX. */
  macAddress?: string;
  firmwareVersion?: string;
  specifications?: string;
  qty: number;
  unitCostCents: Centavos;
  totalCostCents: Centavos;
  warehouse: WarehouseId;
  warehouseBin?: string; // Shelf, bin, or rack number
  status: InventoryStatus;
  projectId?: string;
  projectRef?: string;
  projectTitle?: string;
  acquiredDate: string; // YYYY-MM-DD
  allocatedDate?: string;
  deliveredDate?: string;
  /** IndexedDB blob key of the compressed actual picture (see saveItemPhoto). Keeps the localStorage record small. */
  photoKey?: string;
  /** Older records only: the picture inline as a data URL. Migrated to photoKey the next time the item is saved with a picture. */
  itemPhoto?: string;
  deliveryPhoto?: string; // Data URL of compressed site delivery photo
  deliveryReceiptNo?: string;
  expenseId?: string;
  expenseLineId?: string;
  supplier?: string;
  notes?: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  history: InventoryHistoryItem[];
}

const STORAGE_PREFIX = 'bidocs_inventory_';
const inventoryKey = (tenantId: string, id: string) => `${STORAGE_PREFIX}${tenantId}_${id}`;

export const newInventoryId = (): string => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `inv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
};

// ───────────────────────────── IT / ICT fields ─────────────────────────────

const MAC_PATTERN = /^[0-9a-f]{2}([:-])(?:[0-9a-f]{2}\1){4}[0-9a-f]{2}$/i;

/** True for xx:xx:xx:xx:xx:xx or xx-xx-xx-xx-xx-xx (hex, one separator style). */
export const isValidMac = (input: string): boolean => MAC_PATTERN.test(input.trim());

/** Upper-case colon form, or null when the input is not a valid MAC address. */
export const normalizeMac = (input: string): string | null =>
  isValidMac(input) ? input.trim().replace(/-/g, ':').toUpperCase() : null;

/** ICT flag with backwards compatibility: records that pre-date the flag are ICT when filed under IT Equipment. */
export const isIctItem = (item: Pick<InventoryItem, 'isIct' | 'category'>): boolean =>
  item.isIct ?? item.category === 'IT_EQUIPMENT';

const stripSeparators = (v: string) => v.toLowerCase().replace(/[^0-9a-z]/g, '');

/** Search match over the visible fields. Serial and MAC match with or without separators (a1b2c3 finds A1:B2:C3). */
export function matchesInventoryQuery(item: InventoryItem, query: string, warehouseName = ''): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    item.name, item.brand, item.model, item.serialNo, item.macAddress, item.firmwareVersion, item.specifications,
    item.supplier, item.projectTitle, item.projectRef, warehouseName, INVENTORY_CATEGORY_LABELS[item.category] || item.category,
    isIctItem(item) ? 'ict it' : '',
  ].filter(Boolean).join(' ').toLowerCase();
  if (hay.includes(q)) return true;
  const compact = stripSeparators(q);
  return compact.length >= 3 && [item.serialNo, item.macAddress].some((v) => v && stripSeparators(v).includes(compact));
}

// ───────────────────────────── CSV export ─────────────────────────────

/** Quoted CSV text cell. A leading = + - @ (or tab / CR) gets a single quote so a spreadsheet never runs it as a formula. */
export const csvCell = (v: string | number | undefined | null): string => {
  const t = String(v ?? '');
  return `"${(/^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`;
};

/** Inventory report as CSV text (UTF-8 BOM first so Excel reads accents). Every text cell goes through csvCell. */
export function buildInventoryCsv(items: InventoryItem[], warehouseName: (item: InventoryItem) => string): string {
  const headers = [
    'Item Name', 'Category', 'IT / ICT Item', 'Brand', 'Model', 'Serial Number', 'MAC Address', 'Firmware Version',
    'Specifications', 'Storage Warehouse', 'Shelf / Bin', 'Quantity', 'Unit Cost (PHP)', 'Total Valuation (PHP)', 'Status',
    'Allocated Project', 'Supplier', 'Acquired Date', 'Delivery Receipt #',
  ];
  const rows = items.map((it) => [
    csvCell(it.name),
    csvCell(INVENTORY_CATEGORY_LABELS[it.category] || it.category),
    csvCell(isIctItem(it) ? 'Yes' : 'No'),
    csvCell(it.brand),
    csvCell(it.model),
    csvCell(it.serialNo),
    csvCell(it.macAddress),
    csvCell(it.firmwareVersion),
    csvCell(it.specifications),
    csvCell(warehouseName(it)),
    csvCell(it.warehouseBin),
    it.qty,
    (it.unitCostCents / 100).toFixed(2),
    (it.totalCostCents / 100).toFixed(2),
    csvCell(INVENTORY_STATUS_LABELS[it.status] || it.status),
    csvCell(it.projectTitle || it.projectRef),
    csvCell(it.supplier),
    csvCell(it.acquiredDate),
    csvCell(it.deliveryReceiptNo),
  ]);
  return '\uFEFF' + [headers.map(csvCell).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
}

// ───────────────────────────── actual picture (IndexedDB blob) ─────────────────────────────

/** Blob key. Contains the company id so sync carries it with the company and tenant purge removes it. */
export const inventoryPhotoKey = (tenantId: string, itemId: string) => `inv_photo_${tenantId}_${itemId}`;

export const saveItemPhoto = (tenantId: string, itemId: string, dataUrl: string): Promise<void> =>
  savePdfData(inventoryPhotoKey(tenantId, itemId), dataUrl);

export const deleteItemPhoto = (tenantId: string, itemId: string): Promise<void> =>
  deletePdfData(inventoryPhotoKey(tenantId, itemId));

/** The item's picture as a data URL: the blob when present, else the legacy inline copy. */
export async function loadItemPhoto(item: Pick<InventoryItem, 'tenantId' | 'id' | 'photoKey' | 'itemPhoto'>): Promise<string | undefined> {
  if (item.photoKey) {
    try {
      const blob = await loadPdfData(item.photoKey);
      if (blob) return blob;
    } catch {
      /* fall back to the inline copy */
    }
  }
  return item.itemPhoto || undefined;
}

/** What goes into the audit record: everything except the picture data and the change log. */
const auditSnapshot = (item: InventoryItem): Record<string, unknown> => {
  const { itemPhoto: _legacy, deliveryPhoto: _delivery, history: _history, ...rest } = item;
  return { ...rest, hasPicture: !!(item.photoKey || item.itemPhoto) };
};

/** List all inventory items of this company */
export function listInventoryItems(tenantId: string): InventoryItem[] {
  if (!tenantId || typeof localStorage === 'undefined') return [];
  const items: InventoryItem[] = [];
  const prefix = `${STORAGE_PREFIX}${tenantId}_`;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(prefix)) continue;
    try {
      const raw = localStorage.getItem(k);
      if (raw) {
        const item = JSON.parse(raw) as InventoryItem;
        if (item && item.id && item.tenantId === tenantId) {
          items.push(item);
        }
      }
    } catch {
      // skip corrupted entries
    }
  }
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Get single inventory item by ID */
export function getInventoryItem(tenantId: string, id: string): InventoryItem | null {
  if (!tenantId || !id || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(inventoryKey(tenantId, id));
    return raw ? (JSON.parse(raw) as InventoryItem) : null;
  } catch {
    return null;
  }
}

export type InventoryItemInput = Partial<InventoryItem> & { name: string; category: InventoryCategory; unitCostCents: Centavos };

/** Save or update an inventory item */
export function saveInventoryItem(
  tenantId: string,
  input: InventoryItemInput,
  actorName = 'Authorized User',
): { ok: boolean; item?: InventoryItem; error?: string } {
  if (!tenantId) return { ok: false, error: 'Tenant ID is required.' };
  if (!input.name?.trim()) return { ok: false, error: 'Item name is required.' };

  const now = new Date().toISOString();
  const existing = input.id ? getInventoryItem(tenantId, input.id) : null;

  // An unchanged legacy value is not re-validated, so old records stay editable.
  const rawMac = input.macAddress?.trim() || '';
  const macAddress = rawMac ? normalizeMac(rawMac) ?? (rawMac === existing?.macAddress ? rawMac : null) : undefined;
  if (rawMac && !macAddress) {
    return { ok: false, error: 'MAC address must look like 00:1A:2B:3C:4D:5E or 00-1A-2B-3C-4D-5E.' };
  }
  const isNew = !existing;
  const id = input.id || newInventoryId();
  const qty = Number.isFinite(input.qty) && (input.qty ?? 0) > 0 ? (input.qty ?? 1) : 1;
  const unitCostCents = input.unitCostCents ?? 0;
  const totalCostCents = qty * unitCostCents;

  // Auto-register warehouse if user provided a new warehouse name
  let targetWarehouse = input.warehouse?.trim() || existing?.warehouse || '';
  if (!targetWarehouse) {
    const existingList = listWarehouses(tenantId);
    targetWarehouse = existingList.length > 0 ? existingList[0].name : 'Main Storage';
  }
  if (targetWarehouse && targetWarehouse !== 'Direct Site Delivery') {
    const existingList = listWarehouses(tenantId);
    const found = existingList.find((w) => w.id === targetWarehouse || w.name.toLowerCase() === targetWarehouse.toLowerCase());
    if (!found) {
      saveWarehouse(tenantId, targetWarehouse, undefined, actorName);
    }
  }

  const historyItem: InventoryHistoryItem = {
    at: now,
    by: actorName,
    action: isNew ? 'CREATE' : 'UPDATE',
    summary: isNew
      ? `Recorded ${qty}x ${input.name} in ${getWarehouseName(tenantId, targetWarehouse)}`
      : `Updated inventory details for ${input.name}`,
  };

  const item: InventoryItem = {
    id,
    tenantId,
    name: input.name.trim(),
    category: input.category,
    brand: input.brand?.trim() || undefined,
    model: input.model?.trim() || undefined,
    serialNo: input.serialNo?.trim() || undefined,
    isIct: input.isIct ?? existing?.isIct,
    macAddress: macAddress ?? undefined,
    firmwareVersion: input.firmwareVersion?.trim() || undefined,
    specifications: input.specifications?.trim() || undefined,
    qty,
    unitCostCents,
    totalCostCents,
    warehouse: targetWarehouse,
    warehouseBin: input.warehouseBin?.trim() || undefined,
    status: input.status || (input.projectId ? 'ALLOCATED_TO_PROJECT' : 'IN_STOCK'),
    projectId: input.projectId || undefined,
    projectRef: input.projectRef || undefined,
    projectTitle: input.projectTitle || undefined,
    acquiredDate: input.acquiredDate || now.slice(0, 10),
    allocatedDate: input.allocatedDate || (input.projectId ? now.slice(0, 10) : undefined),
    deliveredDate: input.deliveredDate || undefined,
    // Present key = explicit value (undefined clears the picture); absent key = keep what is stored.
    photoKey: 'photoKey' in input ? input.photoKey || undefined : existing?.photoKey,
    itemPhoto: 'itemPhoto' in input ? input.itemPhoto || undefined : existing?.itemPhoto,
    deliveryPhoto: input.deliveryPhoto || existing?.deliveryPhoto || undefined,
    deliveryReceiptNo: input.deliveryReceiptNo?.trim() || undefined,
    expenseId: input.expenseId || existing?.expenseId || undefined,
    expenseLineId: input.expenseLineId || existing?.expenseLineId || undefined,
    supplier: input.supplier?.trim() || undefined,
    notes: input.notes?.trim() || undefined,
    createdAt: existing?.createdAt || now,
    createdBy: existing?.createdBy || actorName,
    updatedAt: now,
    updatedBy: actorName,
    history: existing ? [historyItem, ...(existing.history || [])] : [historyItem],
  };

  try {
    localStorage.setItem(inventoryKey(tenantId, id), JSON.stringify(item));
    recordAuditLog({
      tenantId,
      actor: { name: actorName },
      action: isNew ? 'CREATE' : 'UPDATE',
      entityType: 'INVENTORY',
      entityId: id,
      entityName: `${item.name} (${item.brand || ''} ${item.model || ''})`.trim(),
      summary: `${isNew ? 'Added item to inventory' : 'Updated inventory item'}: ${item.name} · ${formatPesos(item.totalCostCents)}`,
      ...(existing
        ? { before: auditSnapshot(existing), after: auditSnapshot(item), details: { changes: diffForAudit(auditSnapshot(existing), auditSnapshot(item), ['updatedAt', 'updatedBy']) } }
        : { after: auditSnapshot(item) }),
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bidocs:inventory_updated', { detail: { tenantId, itemId: id } }));
    }
    return { ok: true, item };
  } catch (err) {
    return { ok: false, error: 'Storage is full or blocked. Could not save inventory item.' };
  }
}

/**
 * Allocate an item from warehouse stock to a specific project.
 * This marks the item as ALLOCATED_TO_PROJECT (COGS), removing it from active warehouse availability.
 */
export function allocateItemToProject(
  tenantId: string,
  itemId: string,
  projectId: string,
  projectTitle: string,
  projectRef?: string,
  actorName = 'Authorized User',
  notes?: string,
): { ok: boolean; item?: InventoryItem; error?: string } {
  const item = getInventoryItem(tenantId, itemId);
  if (!item) return { ok: false, error: 'Inventory item not found.' };

  const now = new Date().toISOString();
  const dateStr = now.slice(0, 10);
  const fromWh = getWarehouseName(tenantId, item.warehouse);

  const historyItem: InventoryHistoryItem = {
    at: now,
    by: actorName,
    action: 'ALLOCATE',
    summary: `Allocated from ${fromWh} to Project: "${projectTitle}" (Recognized as Cost of Goods Sold: ${formatPesos(item.totalCostCents)})`,
    details: { projectId, projectTitle, previousWarehouse: item.warehouse },
  };

  const updated: InventoryItem = {
    ...item,
    status: 'ALLOCATED_TO_PROJECT',
    projectId,
    projectTitle,
    projectRef: projectRef || item.projectRef,
    allocatedDate: dateStr,
    notes: notes ? (item.notes ? `${item.notes}\n${notes}` : notes) : item.notes,
    updatedAt: now,
    updatedBy: actorName,
    history: [historyItem, ...(item.history || [])],
  };

  try {
    localStorage.setItem(inventoryKey(tenantId, itemId), JSON.stringify(updated));
    recordAuditLog({
      tenantId,
      actor: { name: actorName },
      action: 'UPDATE',
      entityType: 'INVENTORY',
      entityId: itemId,
      entityName: item.name,
      summary: `Dispatched ${item.name} from ${fromWh} to ${projectTitle} · COGS: ${formatPesos(item.totalCostCents)}`,
      before: { status: item.status, warehouse: item.warehouse, projectTitle: item.projectTitle ?? null },
      after: { status: updated.status, warehouse: updated.warehouse, projectTitle: updated.projectTitle ?? null },
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bidocs:inventory_updated', { detail: { tenantId, itemId } }));
    }
    return { ok: true, item: updated };
  } catch (err) {
    return { ok: false, error: 'Failed to update item allocation.' };
  }
}

/**
 * Mark an allocated item as Delivered to Project site with proof-of-delivery picture
 */
export function markItemDeliveredToProject(
  tenantId: string,
  itemId: string,
  deliveryPhotoDataUrl?: string,
  deliveryReceiptNo?: string,
  actorName = 'Authorized User',
  notes?: string,
): { ok: boolean; item?: InventoryItem; error?: string } {
  const item = getInventoryItem(tenantId, itemId);
  if (!item) return { ok: false, error: 'Inventory item not found.' };

  const now = new Date().toISOString();
  const dateStr = now.slice(0, 10);

  const historyItem: InventoryHistoryItem = {
    at: now,
    by: actorName,
    action: 'DELIVER',
    summary: `Confirmed delivered to project site for "${item.projectTitle || 'Project'}"${deliveryReceiptNo ? ` (DR/SI #${deliveryReceiptNo})` : ''}`,
    details: { deliveryReceiptNo, hasPhoto: !!deliveryPhotoDataUrl },
  };

  const updated: InventoryItem = {
    ...item,
    status: 'DELIVERED_TO_PROJECT',
    deliveredDate: dateStr,
    deliveryPhoto: deliveryPhotoDataUrl || item.deliveryPhoto,
    deliveryReceiptNo: deliveryReceiptNo || item.deliveryReceiptNo,
    notes: notes ? (item.notes ? `${item.notes}\n${notes}` : notes) : item.notes,
    updatedAt: now,
    updatedBy: actorName,
    history: [historyItem, ...(item.history || [])],
  };

  try {
    localStorage.setItem(inventoryKey(tenantId, itemId), JSON.stringify(updated));
    recordAuditLog({
      tenantId,
      actor: { name: actorName },
      action: 'UPDATE',
      entityType: 'INVENTORY',
      entityId: itemId,
      entityName: item.name,
      summary: `Delivered ${item.name} to project site "${item.projectTitle || ''}"`,
      before: { status: item.status, deliveredDate: item.deliveredDate ?? null, deliveryReceiptNo: item.deliveryReceiptNo ?? null },
      after: { status: updated.status, deliveredDate: updated.deliveredDate ?? null, deliveryReceiptNo: updated.deliveryReceiptNo ?? null, hasDeliveryPhoto: !!updated.deliveryPhoto },
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bidocs:inventory_updated', { detail: { tenantId, itemId } }));
    }
    return { ok: true, item: updated };
  } catch (err) {
    return { ok: false, error: 'Failed to record site delivery.' };
  }
}

/**
 * Return an item back to warehouse stock (e.g. surplus, project cancelled, or site demobilization)
 */
export function returnItemToWarehouse(
  tenantId: string,
  itemId: string,
  warehouse?: string,
  actorName = 'Authorized User',
  reason?: string,
): { ok: boolean; item?: InventoryItem; error?: string } {
  const item = getInventoryItem(tenantId, itemId);
  if (!item) return { ok: false, error: 'Inventory item not found.' };

  const targetWh = warehouse || item.warehouse || listWarehouses(tenantId)[0]?.name || 'Main Storage';
  const now = new Date().toISOString();
  const whName = getWarehouseName(tenantId, targetWh);

  const historyItem: InventoryHistoryItem = {
    at: now,
    by: actorName,
    action: 'RETURN',
    summary: `Returned item from "${item.projectTitle || 'Project'}" back to ${whName}${reason ? `: ${reason}` : ''}`,
    details: { warehouse: targetWh, reason },
  };

  const updated: InventoryItem = {
    ...item,
    status: 'IN_STOCK',
    warehouse: targetWh,
    projectId: undefined,
    projectTitle: undefined,
    projectRef: undefined,
    allocatedDate: undefined,
    deliveredDate: undefined,
    updatedAt: now,
    updatedBy: actorName,
    history: [historyItem, ...(item.history || [])],
  };

  try {
    localStorage.setItem(inventoryKey(tenantId, itemId), JSON.stringify(updated));
    recordAuditLog({
      tenantId,
      actor: { name: actorName },
      action: 'UPDATE',
      entityType: 'INVENTORY',
      entityId: itemId,
      entityName: item.name,
      summary: `Returned ${item.name} to ${whName} stock`,
      before: { status: item.status, warehouse: item.warehouse, projectTitle: item.projectTitle ?? null },
      after: { status: updated.status, warehouse: updated.warehouse, projectTitle: null },
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bidocs:inventory_updated', { detail: { tenantId, itemId } }));
    }
    return { ok: true, item: updated };
  } catch (err) {
    return { ok: false, error: 'Failed to return item to warehouse.' };
  }
}

/** Delete an inventory item */
export function deleteInventoryItem(tenantId: string, id: string, actorName = 'Authorized User'): void {
  if (!tenantId || !id || typeof localStorage === 'undefined') return;
  const existing = getInventoryItem(tenantId, id);
  try {
    localStorage.removeItem(inventoryKey(tenantId, id));
    if (existing) {
      recordAuditLog({
        tenantId,
        actor: { name: actorName },
        action: 'DELETE',
        entityType: 'INVENTORY',
        entityId: id,
        entityName: existing.name,
        summary: `Deleted inventory item: ${existing.name}`,
        before: auditSnapshot(existing), // the record is gone after this: the audit copy is what remains
      });
      // The picture blob goes with the item so no orphan file stays behind (or syncs).
      if (existing.photoKey) void deletePdfData(existing.photoKey).catch(() => undefined);
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bidocs:inventory_updated', { detail: { tenantId, itemId: id } }));
    }
  } catch {
    /* storage blocked: nothing was written, so nothing is audited */
  }
}

/**
 * Computes Cost of Goods Sold (COGS) aggregated per project from allocated or delivered inventory items.
 */
export function computeCogsByProject(
  tenantId: string,
): Record<string, { projectTitle: string; totalCogsCents: Centavos; itemsCount: number; items: InventoryItem[] }> {
  const items = listInventoryItems(tenantId);
  const out: Record<string, { projectTitle: string; totalCogsCents: Centavos; itemsCount: number; items: InventoryItem[] }> = {};

  for (const it of items) {
    if (it.status === 'ALLOCATED_TO_PROJECT' || it.status === 'DELIVERED_TO_PROJECT' || it.status === 'CONSUMED') {
      const pid = it.projectId || 'UNKNOWN';
      if (!out[pid]) {
        out[pid] = {
          projectTitle: it.projectTitle || it.projectRef || pid,
          totalCogsCents: 0,
          itemsCount: 0,
          items: [],
        };
      }
      out[pid].totalCogsCents += it.totalCostCents;
      out[pid].itemsCount += it.qty;
      out[pid].items.push(it);
    }
  }

  return out;
}
