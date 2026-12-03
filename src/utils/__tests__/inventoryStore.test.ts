import { describe, it, expect, beforeEach } from 'vitest';
import {
  listInventoryItems,
  saveInventoryItem,
  allocateItemToProject,
  markItemDeliveredToProject,
  returnItemToWarehouse,
  computeCogsByProject,
  deleteInventoryItem,
  listWarehouses,
  saveWarehouse,
  deleteWarehouse,
  isIctItem,
  isValidMac,
  normalizeMac,
  matchesInventoryQuery,
  inventoryPhotoKey,
  saveItemPhoto,
  loadItemPhoto,
  buildInventoryCsv,
  csvCell,
  type InventoryItemInput,
} from '../inventoryStore';
import { getAuditLogs, verifyAuditIntegrity } from '../auditStore';

const mem: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in mem ? mem[k] : null),
  setItem: (k: string, v: string) => { mem[k] = String(v); },
  removeItem: (k: string) => { delete mem[k]; },
  key: (i: number) => Object.keys(mem)[i] ?? null,
  get length() { return Object.keys(mem).length; },
  clear: () => { for (const k of Object.keys(mem)) delete mem[k]; },
};

const TENANT = 'test-tenant';

describe('inventoryStore', () => {
  beforeEach(() => {
    (globalThis as any).localStorage.clear();
  });

  it('saves items across different warehouses and lists them correctly', () => {
    const item1: InventoryItemInput = {
      name: 'Cat6 UTP Cable Roll 305m',
      category: 'CONSTRUCTION_MATERIALS',
      brand: 'Schneider',
      model: 'Digilink Cat6',
      qty: 5,
      unitCostCents: 450000, // ₱4,500.00
      warehouse: 'WAREHOUSE_1',
      supplier: 'Schneider Electric Phils',
    };

    const item2: InventoryItemInput = {
      name: 'Hikvision 4MP IP Dome Camera',
      category: 'IT_EQUIPMENT',
      brand: 'Hikvision',
      model: 'DS-2CD2143G2-I',
      serialNo: 'HK-9948271',
      macAddress: '00:1A:2B:3C:4D:5E',
      qty: 10,
      unitCostCents: 320000, // ₱3,200.00
      warehouse: 'WAREHOUSE_2',
      supplier: 'Security Master Depot',
    };

    const res1 = saveInventoryItem(TENANT, item1);
    const res2 = saveInventoryItem(TENANT, item2);

    expect(res1.ok).toBe(true);
    expect(res2.ok).toBe(true);
    expect(res1.item?.totalCostCents).toBe(2250000); // 5 * 4,500.00 = 22,500.00
    expect(res2.item?.totalCostCents).toBe(3200000); // 10 * 3,200.00 = 32,000.00

    const all = listInventoryItems(TENANT);
    expect(all).toHaveLength(2);
    expect(all.some(i => i.warehouse === 'WAREHOUSE_1')).toBe(true);
    expect(all.some(i => i.warehouse === 'WAREHOUSE_2')).toBe(true);
  });

  it('allocates item from warehouse to a project and aggregates project COGS', () => {
    const res = saveInventoryItem(TENANT, {
      name: 'Solar Inverter 5kW',
      category: 'TOOLS_EQUIPMENT',
      brand: 'Growatt',
      model: 'MIN 5000TL-X',
      serialNo: 'GW-5000-8819',
      qty: 1,
      unitCostCents: 4800000, // ₱48,000.00
      warehouse: 'WAREHOUSE_3',
    });

    expect(res.ok).toBe(true);
    const itemId = res.item!.id;

    const projectId = 'PHILGEPS-13207707';
    const projectTitle = 'PROCUREMENT OF SOLAR STREETLIGHTS FOR PUROK 1-4';

    const allocRes = allocateItemToProject(TENANT, itemId, projectId, projectTitle, 'Ref-001', 'Engr. Santos');
    expect(allocRes.ok).toBe(true);
    expect(allocRes.item?.status).toBe('ALLOCATED_TO_PROJECT');
    expect(allocRes.item?.projectId).toBe(projectId);

    // Verify COGS is recorded for this project
    const cogs = computeCogsByProject(TENANT);
    expect(cogs[projectId]).toBeDefined();
    expect(cogs[projectId].totalCogsCents).toBe(4800000);
    expect(cogs[projectId].itemsCount).toBe(1);
  });

  it('records proof-of-delivery photo and marks item delivered on site', () => {
    const res = saveInventoryItem(TENANT, {
      name: 'Industrial Solar Panel 450W',
      category: 'CONSTRUCTION_MATERIALS',
      qty: 20,
      unitCostCents: 850000, // ₱8,500.00
      warehouse: 'WAREHOUSE_1',
    });

    const itemId = res.item!.id;
    allocateItemToProject(TENANT, itemId, 'PROJ-01', 'Solar Installation');

    const deliverRes = markItemDeliveredToProject(
      TENANT,
      itemId,
      'data:image/jpeg;base64,mockphoto...',
      'DR-2026-9921',
      'Authorized User',
      'Received by Kagawad Cruz'
    );

    expect(deliverRes.ok).toBe(true);
    expect(deliverRes.item?.status).toBe('DELIVERED_TO_PROJECT');
    expect(deliverRes.item?.deliveryPhoto).toBe('data:image/jpeg;base64,mockphoto...');
    expect(deliverRes.item?.deliveryReceiptNo).toBe('DR-2026-9921');

    // COGS still counts delivered items
    const cogs = computeCogsByProject(TENANT);
    expect(cogs['PROJ-01'].totalCogsCents).toBe(20 * 850000);
  });

  it('allows returning an allocated item back to warehouse stock and removes it from project COGS', () => {
    const res = saveInventoryItem(TENANT, {
      name: 'Surplus Cable Reel',
      category: 'CONSTRUCTION_MATERIALS',
      qty: 2,
      unitCostCents: 500000,
      warehouse: 'WAREHOUSE_1',
    });

    const itemId = res.item!.id;
    allocateItemToProject(TENANT, itemId, 'PROJ-SURPLUS', 'Surplus Test Project');

    expect(computeCogsByProject(TENANT)['PROJ-SURPLUS'].totalCogsCents).toBe(1000000);

    const returnRes = returnItemToWarehouse(TENANT, itemId, 'WAREHOUSE_2', 'Authorized User', 'Returned unused');
    expect(returnRes.ok).toBe(true);
    expect(returnRes.item?.status).toBe('IN_STOCK');
    expect(returnRes.item?.warehouse).toBe('WAREHOUSE_2');
    expect(returnRes.item?.projectId).toBeUndefined();

    // Now project COGS should no longer include this returned item
    const updatedCogs = computeCogsByProject(TENANT);
    expect(updatedCogs['PROJ-SURPLUS']).toBeUndefined();
  });

  it('deletes an item cleanly', () => {
    const res = saveInventoryItem(TENANT, {
      name: 'Obsolete Switch',
      category: 'IT_EQUIPMENT',
      qty: 1,
      unitCostCents: 100000,
      warehouse: 'WAREHOUSE_1',
    });

    const itemId = res.item!.id;
    deleteInventoryItem(TENANT, itemId);

    const remaining = listInventoryItems(TENANT);
    expect(remaining.find(i => i.id === itemId)).toBeUndefined();
  });

  it('manages custom warehouses dynamically and auto-registers warehouses on item creation', () => {
    const wh1 = saveWarehouse(TENANT, 'Main Yard', 'Km 54 National Highway');
    const wh2 = saveWarehouse(TENANT, 'Calamba Depot');

    expect(wh1.name).toBe('Main Yard');
    expect(wh2.name).toBe('Calamba Depot');

    const warehouses = listWarehouses(TENANT);
    expect(warehouses).toHaveLength(2);

    // Saving an item with a brand new warehouse auto-registers it
    saveInventoryItem(TENANT, {
      name: 'Generator 10kVA',
      category: 'TOOLS_EQUIPMENT',
      qty: 1,
      unitCostCents: 12000000,
      warehouse: 'Batangas Sub-Office',
    });

    const updatedWarehouses = listWarehouses(TENANT);
    expect(updatedWarehouses).toHaveLength(3);
    expect(updatedWarehouses.some(w => w.name === 'Batangas Sub-Office')).toBe(true);

    // Delete a warehouse
    deleteWarehouse(TENANT, wh2.id);
    expect(listWarehouses(TENANT)).toHaveLength(2);
  });

  describe('IT / ICT items', () => {
    const ict = (over: Partial<InventoryItemInput> = {}): InventoryItemInput => ({
      name: 'Hikvision 4MP Dome Camera', category: 'IT_EQUIPMENT', isIct: true, brand: 'Hikvision', model: 'DS-2CD2143G2-I',
      serialNo: 'HK-9948271', macAddress: '00:1a:2b:3c:4d:5e', firmwareVersion: 'V5.7.15', qty: 1, unitCostCents: 320000, ...over,
    });

    it('validates and normalises MAC addresses', () => {
      expect(normalizeMac('00:1a:2b:3c:4d:5e')).toBe('00:1A:2B:3C:4D:5E');
      expect(normalizeMac(' 00-1a-2b-3c-4d-5e ')).toBe('00:1A:2B:3C:4D:5E');
      for (const bad of ['001A2B3C4D5E', '00:1A:2B:3C:4D', '00:1A:2B:3C:4D:5G', '00:1A-2B:3C-4D:5E', '', 'hello']) {
        expect(isValidMac(bad)).toBe(false);
        expect(normalizeMac(bad)).toBeNull();
      }
    });

    it('stores brand, model, serial, normalised MAC and firmware', () => {
      const r = saveInventoryItem(TENANT, ict({ macAddress: '00-1a-2b-3c-4d-5e' }));
      expect(r.ok).toBe(true);
      expect(r.item).toMatchObject({ isIct: true, brand: 'Hikvision', model: 'DS-2CD2143G2-I', serialNo: 'HK-9948271', macAddress: '00:1A:2B:3C:4D:5E', firmwareVersion: 'V5.7.15' });
      expect(listInventoryItems(TENANT)[0].firmwareVersion).toBe('V5.7.15');
    });

    it('rejects an invalid MAC but keeps an unchanged legacy value editable', () => {
      expect(saveInventoryItem(TENANT, ict({ macAddress: 'not-a-mac' })).ok).toBe(false);
      const legacyKey = `bidocs_inventory_${TENANT}_legacy-1`;
      localStorage.setItem(legacyKey, JSON.stringify({ id: 'legacy-1', tenantId: TENANT, name: 'Old switch', category: 'IT_EQUIPMENT', macAddress: 'AABBCC', qty: 1, unitCostCents: 100, totalCostCents: 100, warehouse: 'W', status: 'IN_STOCK', acquiredDate: '2025-01-01', createdAt: '2025-01-01T00:00:00Z', createdBy: 'x', updatedAt: '2025-01-01T00:00:00Z', updatedBy: 'x', history: [] }));
      const r = saveInventoryItem(TENANT, { id: 'legacy-1', name: 'Old switch (renamed)', category: 'IT_EQUIPMENT', macAddress: 'AABBCC', unitCostCents: 100 });
      expect(r.ok).toBe(true);
      expect(r.item?.macAddress).toBe('AABBCC');
    });

    it('treats records without the flag as ICT only when filed under IT Equipment', () => {
      expect(isIctItem({ category: 'IT_EQUIPMENT' })).toBe(true);
      expect(isIctItem({ category: 'CONSTRUCTION_MATERIALS' })).toBe(false);
      expect(isIctItem({ category: 'CONSTRUCTION_MATERIALS', isIct: true })).toBe(true);
    });

    it('finds items by serial number or MAC with or without separators, and by firmware', () => {
      const item = saveInventoryItem(TENANT, ict()).item!;
      for (const q of ['hk-9948271', '9948271', '00:1A:2B', '001a2b3c', '4d:5e', 'v5.7.15']) {
        expect(matchesInventoryQuery(item, q)).toBe(true);
      }
      expect(matchesInventoryQuery(item, 'zz-unknown')).toBe(false);
      expect(matchesInventoryQuery(item, '')).toBe(true);
    });

    it('keeps the picture in a company-scoped blob and removes it with the item', async () => {
      const id = 'pic-1';
      const key = inventoryPhotoKey(TENANT, id);
      expect(key).toContain(TENANT);
      await saveItemPhoto(TENANT, id, 'data:image/jpeg;base64,/9j/AAAA');
      const saved = saveInventoryItem(TENANT, ict({ id, photoKey: key })).item!;
      expect(saved.itemPhoto).toBeUndefined();
      expect(JSON.stringify(localStorage.getItem(`bidocs_inventory_${TENANT}_${id}`))).not.toContain('base64');
      expect(await loadItemPhoto(saved)).toBe('data:image/jpeg;base64,/9j/AAAA');

      // untouched photo fields survive an unrelated edit
      expect(saveInventoryItem(TENANT, { id, name: 'Renamed', category: 'IT_EQUIPMENT', unitCostCents: 1 }).item?.photoKey).toBe(key);

      deleteInventoryItem(TENANT, id);
      expect(await loadItemPhoto(saved)).toBeUndefined();
    });

    it('can remove the picture explicitly', () => {
      const id = 'pic-2';
      saveInventoryItem(TENANT, ict({ id, photoKey: inventoryPhotoKey(TENANT, id) }));
      const r = saveInventoryItem(TENANT, { id, name: 'Camera', category: 'IT_EQUIPMENT', unitCostCents: 1, photoKey: undefined, itemPhoto: undefined });
      expect(r.item?.photoKey).toBeUndefined();
    });

    it('audits creation, field changes (before/after) and deletion without picture data', () => {
      const created = saveInventoryItem(TENANT, ict()).item!;
      saveInventoryItem(TENANT, { ...ict(), id: created.id, firmwareVersion: 'V5.8.0' });
      deleteInventoryItem(TENANT, created.id);
      const logs = getAuditLogs(TENANT).filter((l) => l.entityId === created.id);
      expect(logs.map((l) => l.action)).toEqual(['CREATE', 'UPDATE', 'DELETE']);
      expect((logs[1].details as any).changes.firmwareVersion).toEqual({ from: 'V5.7.15', to: 'V5.8.0' });
      expect((logs[2].details as any).before.serialNo).toBe('HK-9948271');
      expect(JSON.stringify(logs)).not.toContain('base64');
      expect(verifyAuditIntegrity(TENANT).valid).toBe(true);
    });
  });

  describe('CSV export', () => {
    it('neutralises spreadsheet formulas in every text cell', () => {
      expect(csvCell('=HYPERLINK("http://evil")')).toBe(`"'=HYPERLINK(""http://evil"")"`);
      for (const bad of ['+1', '-1', '@SUM(A1)', '\tx', '\rx']) expect(csvCell(bad)).toBe(`"'${bad}"`);
      expect(csvCell('Cat6 cable')).toBe('"Cat6 cable"');
      expect(csvCell(undefined)).toBe('""');
    });

    it('exports every field of an ICT item and quotes hostile names', () => {
      const item = saveInventoryItem(TENANT, {
        name: '=HYPERLINK("http://evil")', category: 'IT_EQUIPMENT', isIct: true, brand: '+cmd', model: 'DS-1', serialNo: '@A1',
        macAddress: '00:1A:2B:3C:4D:5E', firmwareVersion: 'V5.7', supplier: '-supplier', qty: 2, unitCostCents: 150000, warehouse: '=Yard',
      }).item!;
      const csv = buildInventoryCsv([item], () => '=Yard');
      const [header, row] = csv.replace('﻿', '').split('\r\n');
      expect(header).toContain('"Firmware Version"');
      expect(row).toContain(`"'=HYPERLINK(""http://evil"")"`);
      expect(row).toContain(`"'+cmd"`);
      expect(row).toContain(`"'@A1"`);
      expect(row).toContain('"00:1A:2B:3C:4D:5E"');
      expect(row).toContain('"V5.7"');
      expect(row).toContain(`"'=Yard"`);
      expect(row).toContain(`"'-supplier"`);
      expect(row.split(',').filter((c) => /^"[=+\-@]/.test(c))).toEqual([]);
    });
  });
});
