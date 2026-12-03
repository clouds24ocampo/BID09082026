import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  Boxes,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  Filter,
  FolderKanban,
  Info,
  Layers,
  MapPin,
  Maximize2,
  Package,
  PackageCheck,
  PackagePlus,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Tag,
  Trash2,
  Truck,
  UploadCloud,
  Warehouse,
  X,
  XCircle,
  Coins,
  ShieldCheck,
  ArrowRight,
  FileDown,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { canUserInputInventory, canUserManageWarehouses } from '../../types';
import { formatPesos, parsePesos, type Centavos } from '../../utils/ledgerMoney';
import {
  listInventoryItems,
  getInventoryItem,
  saveInventoryItem,
  deleteInventoryItem,
  allocateItemToProject,
  markItemDeliveredToProject,
  returnItemToWarehouse,
  computeCogsByProject,
  listWarehouses,
  saveWarehouse,
  deleteWarehouse,
  getWarehouseName,
  buildInventoryCsv,
  isIctItem,
  isValidMac,
  matchesInventoryQuery,
  loadItemPhoto,
  saveItemPhoto,
  deleteItemPhoto,
  inventoryPhotoKey,
  newInventoryId,
  normalizeMac,
  INVENTORY_CATEGORY_LABELS,
  INVENTORY_STATUS_LABELS,
  type InventoryItem,
  type WarehouseInfo,
  type InventoryCategory,
  type InventoryStatus,
} from '../../utils/inventoryStore';
import { prepareUpload } from '../../utils/fileCompression';
import { auditEvent, takeOpenRecord } from '../../utils/auditStore';
import { getAllProjectOptions, type OpportunityProjectOption } from '../../utils/opportunityProjects';
import { exportInventoryReportPdf } from '../../utils/reportPdfGenerators';
import { SupervisorApprovalModal, type SupervisorIdentity } from '../common/SupervisorApprovalModal';

/** Escape closes the open dialog. */
function useEscapeClose(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
}

/** Item picture: the IndexedDB blob (or the legacy inline copy), loaded on demand. */
function useItemPhoto(item: InventoryItem | null): string | undefined {
  const [src, setSrc] = useState<string | undefined>(item?.itemPhoto);
  useEffect(() => {
    let live = true;
    setSrc(item?.itemPhoto);
    if (item) void loadItemPhoto(item).then((url) => { if (live) setSrc(url); });
    return () => { live = false; };
  }, [item?.id, item?.photoKey, item?.itemPhoto, item?.tenantId]);
  return src;
}

const ItemThumb: React.FC<{ item: InventoryItem; onOpen: (photo: { src: string; title: string }) => void }> = ({ item, onOpen }) => {
  const src = useItemPhoto(item);
  const title = `${item.name} (${item.brand || ''} ${item.model || ''})`;
  return src ? (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onOpen({ src, title }); }}
      aria-label={`View picture of ${item.name}`}
      className="w-12 h-12 rounded-lg bg-slate-950 border border-slate-700 overflow-hidden cursor-pointer hover:border-indigo-400 transition relative group/img"
    >
      <img src={src} alt={item.name} className="w-full h-full object-cover" />
      <span className="absolute inset-0 bg-black/40 opacity-0 group-hover/img:opacity-100 flex items-center justify-center transition">
        <Maximize2 className="w-3.5 h-3.5 text-white" aria-hidden />
      </span>
    </button>
  ) : (
    <div className="w-12 h-12 rounded-lg bg-slate-950 border border-dashed border-slate-800 flex flex-col items-center justify-center text-slate-600">
      <Camera className="w-4 h-4 opacity-40" aria-hidden />
      <span className="text-[9px] mt-0.5">No photo</span>
    </div>
  );
};

export const InventoryView: React.FC = () => {
  const { currentTenant, currentUser } = useAuth();
  const tenantId = currentTenant?.id || '';
  const actorName = currentUser?.fullName || 'Authorized User';

  const allowInventory = canUserInputInventory(currentUser);
  const allowWarehouses = canUserManageWarehouses(currentUser);

  const [items, setItems] = useState<InventoryItem[]>(() => listInventoryItems(tenantId));
  const [warehouses, setWarehouses] = useState<WarehouseInfo[]>(() => listWarehouses(tenantId));
  const [opportunities, setOpportunities] = useState<OpportunityProjectOption[]>(() => getAllProjectOptions(tenantId));

  // Sync listener
  useEffect(() => {
    if (!tenantId) return;
    setItems(listInventoryItems(tenantId));
    setWarehouses(listWarehouses(tenantId));
    setOpportunities(getAllProjectOptions(tenantId));

    const handler = () => {
      setItems(listInventoryItems(tenantId));
      setWarehouses(listWarehouses(tenantId));
      setOpportunities(getAllProjectOptions(tenantId));
    };
    window.addEventListener('bidocs:inventory_updated', handler);
    window.addEventListener('bidocs:tenants-updated', handler);
    return () => {
      window.removeEventListener('bidocs:inventory_updated', handler);
      window.removeEventListener('bidocs:tenants-updated', handler);
    };
  }, [tenantId]);

  // Audit Trail / dashboard asked to open a specific item.
  useEffect(() => {
    const openRequested = () => {
      const req = takeOpenRecord((r) => r.entityType === 'INVENTORY' && !!r.entityId);
      const found = req?.entityId ? getInventoryItem(tenantId, req.entityId) : null;
      if (found) setViewingItem(found);
    };
    openRequested();
    window.addEventListener('bidocs:open_record', openRequested);
    return () => window.removeEventListener('bidocs:open_record', openRequested);
  }, [tenantId]);

  // Filters
  const [search, setSearch] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [projectFilter, setProjectFilter] = useState<string>('ALL');

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [showAddWarehouseModal, setShowAddWarehouseModal] = useState(false);
  const [viewingItem, setViewingItem] = useState<InventoryItem | null>(null);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [allocatingItem, setAllocatingItem] = useState<InventoryItem | null>(null);
  const [deliveringItem, setDeliveringItem] = useState<InventoryItem | null>(null);
  const [returningItem, setReturningItem] = useState<InventoryItem | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; title: string } | null>(null);

  // Active Filtered Items
  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (warehouseFilter !== 'ALL') {
        const itemWhName = getWarehouseName(tenantId, it.warehouse).toLowerCase();
        const filterTarget = warehouseFilter.toLowerCase();
        if (it.warehouse !== warehouseFilter && itemWhName !== filterTarget) return false;
      }
      if (statusFilter !== 'ALL' && it.status !== statusFilter) return false;
      if (categoryFilter !== 'ALL' && it.category !== categoryFilter) return false;
      if (projectFilter !== 'ALL' && it.projectId !== projectFilter) return false;

      if (!q) return true;
      return matchesInventoryQuery(it, q, getWarehouseName(tenantId, it.warehouse));
    });
  }, [items, search, warehouseFilter, statusFilter, categoryFilter, projectFilter, tenantId]);

  // Warehouse breakdown stats
  const stats = useMemo(() => {
    const warehouseStats: Record<string, { count: number; cents: number; name: string; id: string; location?: string }> = {};
    for (const wh of warehouses) {
      warehouseStats[wh.id] = { count: 0, cents: 0, name: wh.name, id: wh.id, location: wh.location };
    }

    let totalStockCount = 0;
    let totalStockCents = 0;
    let allocatedCount = 0;
    let allocatedCents = 0;
    let deliveredCount = 0;
    let deliveredCents = 0;

    items.forEach((it) => {
      if (it.status === 'IN_STOCK') {
        const matchingWh = warehouses.find((w) => w.id === it.warehouse || w.name.toLowerCase() === it.warehouse.toLowerCase());
        const key = matchingWh ? matchingWh.id : it.warehouse;
        if (!warehouseStats[key]) {
          warehouseStats[key] = { count: 0, cents: 0, name: getWarehouseName(tenantId, it.warehouse), id: key };
        }
        warehouseStats[key].count += it.qty;
        warehouseStats[key].cents += it.totalCostCents;
        totalStockCount += it.qty;
        totalStockCents += it.totalCostCents;
      } else if (it.status === 'ALLOCATED_TO_PROJECT') {
        allocatedCount += it.qty;
        allocatedCents += it.totalCostCents;
      } else if (it.status === 'DELIVERED_TO_PROJECT' || it.status === 'CONSUMED') {
        deliveredCount += it.qty;
        deliveredCents += it.totalCostCents;
      }
    });

    const totalCogsCents = allocatedCents + deliveredCents;
    const totalValuation = totalStockCents + totalCogsCents;

    return {
      warehouseStats,
      totalStockCount,
      totalStockCents,
      allocatedCount,
      allocatedCents,
      deliveredCount,
      deliveredCents,
      totalCogsCents,
      totalValuation,
    };
  }, [items, warehouses, tenantId]);

  // Cost of Goods Sold by Project
  const cogsByProject = useMemo(() => computeCogsByProject(tenantId), [tenantId, items]);

  // Export CSV
  const handleExportCsv = () => {
    const csvContent = buildInventoryCsv(filteredItems, (it) => getWarehouseName(tenantId, it.warehouse));
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `inventory_report_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    auditEvent({
      action: 'EXPORT', entityType: 'REPORT', entityId: 'inventory-csv', entityName: 'Inventory CSV',
      summary: `Exported ${filteredItems.length} inventory items to CSV`, details: { format: 'CSV', records: filteredItems.length },
    });
  };

  const [supervisorDeleteTarget, setSupervisorDeleteTarget] = useState<{
    type: 'ITEM' | 'WAREHOUSE';
    id: string;
    description: string;
  } | null>(null);

  const handleExportPdf = () => {
    exportInventoryReportPdf({
      tenantName: currentTenant?.companyName || 'BiDOCS Enterprise',
      items: filteredItems,
      warehouses,
    });
    auditEvent({
      action: 'EXPORT', entityType: 'REPORT', entityId: 'inventory-pdf', entityName: 'Inventory PDF',
      summary: `Exported ${filteredItems.length} inventory items to PDF`, details: { format: 'PDF', records: filteredItems.length },
    });
  };

  const handleSupervisorApprovedDelete = async (supervisor: SupervisorIdentity, reason: string) => {
    if (!supervisorDeleteTarget) return;
    const { type, id } = supervisorDeleteTarget;
    if (type === 'ITEM') {
      deleteInventoryItem(tenantId, id, `${actorName} (Auth: ${supervisor.name} [${supervisor.role}], Reason: ${reason})`);
      setItems(listInventoryItems(tenantId));
    } else if (type === 'WAREHOUSE') {
      deleteWarehouse(tenantId, id, `${actorName} (Auth: ${supervisor.name} [${supervisor.role}], Reason: ${reason})`);
      setWarehouses(listWarehouses(tenantId));
    }
    setSupervisorDeleteTarget(null);
  };

  return (
    <div className="space-y-5 animate-fadeIn p-2 sm:p-4 max-w-7xl mx-auto">
      {/* ─────────────────────────────────────────────────────────────
          HEADER & INVENTORY SUMMARY BANNER
          ───────────────────────────────────────────────────────────── */}
      <div className="rounded-2xl border border-indigo-700/60 bg-gradient-to-r from-indigo-950/80 via-slate-900/90 to-blue-950/80 p-5 shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-indigo-600/30 text-indigo-400 border border-indigo-500/40">
                <Boxes className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-xl font-black text-white flex items-center gap-2">
                  Inventory &amp; Asset Management System
                </h1>
                <p className="text-xs text-slate-300 mt-0.5 max-w-2xl">
                  Add storage warehouses as you please. Track equipment costs, serial numbers, and locations.
                  Allocated items deduct from warehouse stock and count as project Cost of Goods Sold (COGS).
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {allowWarehouses && (
              <button
                type="button"
                onClick={() => setShowAddWarehouseModal(true)}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-indigo-700/60 text-indigo-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow transition"
              >
                <Warehouse className="w-4 h-4 text-indigo-400" />
                <span>+ Add Warehouse</span>
              </button>
            )}
            {allowInventory && (
              <button
                type="button"
                onClick={() => { setEditingItem(null); setShowAddModal(true); }}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs flex items-center gap-2 cursor-pointer shadow transition"
              >
                <PackagePlus className="w-4 h-4" />
                <span>Add Item to Inventory</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-xs flex items-center gap-1.5 cursor-pointer transition shadow"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer transition shadow"
              title="Download official Multi-Warehouse Inventory & Asset Valuation Report (PDF)"
            >
              <FileDown className="w-4 h-4 text-indigo-200" />
              <span>Export PDF</span>
            </button>
          </div>
        </div>

        {/* High-Level Inventory Summary Metrics */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-5">
          <div className="p-3.5 rounded-xl border border-indigo-800/60 bg-indigo-950/60 shadow-xs">
            <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-300">Total Asset Valuation</div>
            <div className="text-xl font-black font-mono text-white mt-1">{formatPesos(stats.totalValuation)}</div>
            <div className="text-[11px] text-slate-400 mt-1 flex justify-between">
              <span>All assets &amp; equipment</span>
              <span className="font-bold text-indigo-300">{items.length} items</span>
            </div>
          </div>

          <div
            onClick={() => setStatusFilter(statusFilter === 'IN_STOCK' ? 'ALL' : 'IN_STOCK')}
            className={`p-3.5 rounded-xl border cursor-pointer transition ${
              statusFilter === 'IN_STOCK'
                ? 'bg-sky-950/80 border-sky-500 ring-2 ring-sky-500/30'
                : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
            }`}
          >
            <div className="text-[10px] font-bold uppercase tracking-wider text-sky-300">Available Warehouse Stock</div>
            <div className="text-xl font-black font-mono text-white mt-1">{formatPesos(stats.totalStockCents)}</div>
            <div className="text-[11px] text-slate-400 mt-1 flex justify-between">
              <span>In active storage</span>
              <span className="font-bold text-sky-300">{stats.totalStockCount} units</span>
            </div>
          </div>

          <div
            onClick={() => setStatusFilter(statusFilter === 'ALLOCATED_TO_PROJECT' ? 'ALL' : 'ALLOCATED_TO_PROJECT')}
            className={`p-3.5 rounded-xl border cursor-pointer transition ${
              statusFilter === 'ALLOCATED_TO_PROJECT'
                ? 'bg-emerald-950/80 border-emerald-500 ring-2 ring-emerald-500/30'
                : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
            }`}
          >
            <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">Project COGS / Dispatched</div>
            <div className="text-xl font-black font-mono text-emerald-300 mt-1">{formatPesos(stats.totalCogsCents)}</div>
            <div className="text-[11px] text-slate-400 mt-1 flex justify-between">
              <span>Used on bid contracts</span>
              <span className="font-bold text-emerald-400">{stats.allocatedCount + stats.deliveredCount} units</span>
            </div>
          </div>

          <div
            onClick={allowWarehouses ? () => setShowAddWarehouseModal(true) : undefined}
            className={`p-3.5 rounded-xl border border-dashed border-indigo-700/70 bg-indigo-950/30 ${allowWarehouses ? 'hover:bg-indigo-900/40 hover:border-indigo-500 cursor-pointer' : ''} transition flex flex-col justify-between`}
          >
            <div className="flex items-center justify-between text-xs font-bold text-indigo-300">
              <span className="flex items-center gap-1.5"><Warehouse className="w-3.5 h-3.5" /> Storage Locations</span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-indigo-900/80 text-indigo-200 border border-indigo-700/60 font-bold">
                {warehouses.length} {warehouses.length === 1 ? 'Warehouse' : 'Warehouses'}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-xs text-slate-300 font-semibold">{allowWarehouses ? '+ Add Warehouse' : 'Active Locations'}</span>
              {allowWarehouses && <div className="p-1 rounded-lg bg-indigo-600 text-white"><Plus className="w-4 h-4" /></div>}
            </div>
          </div>
        </div>

        {/* Dynamic User-Created Warehouses Grid */}
        <div className="mt-4 pt-4 border-t border-indigo-900/40">
          <div className="flex items-center justify-between mb-2.5">
            <div className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-2">
              <Warehouse className="w-3.5 h-3.5 text-indigo-400" />
              <span>Your Storage Warehouses (Click card to filter):</span>
            </div>
            {warehouseFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setWarehouseFilter('ALL')}
                className="text-[11px] text-indigo-400 hover:text-indigo-300 font-semibold cursor-pointer underline"
              >
                Clear warehouse filter
              </button>
            )}
          </div>

          {warehouses.length === 0 ? (
            <div
              onClick={allowWarehouses ? () => setShowAddWarehouseModal(true) : undefined}
              className={`p-4 rounded-xl border border-dashed border-slate-700 bg-slate-950/50 text-center ${allowWarehouses ? 'cursor-pointer hover:border-indigo-500 hover:bg-indigo-950/20' : ''} transition`}
            >
              <Warehouse className="w-6 h-6 mx-auto text-indigo-400 mb-1 opacity-70" />
              <p className="text-xs font-bold text-slate-300">No storage warehouses created yet.</p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {allowWarehouses
                  ? 'Click here to add your first warehouse (e.g. "Main Yard", "Calamba Depot", "Office Storage").'
                  : 'Contact your Super Admin to add warehouse locations.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5">
              {warehouses.map((wh) => {
                const whStat = stats.warehouseStats[wh.id] || { count: 0, cents: 0 };
                const isSelected = warehouseFilter === wh.id || warehouseFilter === wh.name;
                return (
                  <div
                    key={wh.id}
                    onClick={() => setWarehouseFilter(isSelected ? 'ALL' : wh.name)}
                    className={`p-3 rounded-xl border cursor-pointer transition relative group ${
                      isSelected
                        ? 'bg-indigo-950/90 border-indigo-500 ring-2 ring-indigo-500/40'
                        : 'bg-slate-950/70 border-slate-800 hover:border-slate-700 hover:bg-slate-900/60'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs text-white truncate max-w-36">{wh.name}</span>
                      <span className="text-[10px] font-mono font-bold bg-slate-900 px-1.5 py-0.5 rounded text-indigo-300 border border-slate-700">
                        {whStat.count} items
                      </span>
                    </div>
                    {wh.location ? (
                      <p className="text-[10px] text-slate-400 truncate mt-0.5 flex items-center gap-1">
                        <MapPin className="w-2.5 h-2.5 shrink-0 text-slate-500" />
                        <span className="truncate">{wh.location}</span>
                      </p>
                    ) : (
                      <p className="text-[10px] text-slate-500 mt-0.5">Storage Location</p>
                    )}
                    <div className="mt-1.5 flex items-baseline justify-between">
                      <span className="text-sm font-black font-mono text-indigo-200">
                        {formatPesos(whStat.cents)}
                      </span>
                      <button
                        type="button"
                        title="Delete this warehouse (Requires Supervisor Approval)"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSupervisorDeleteTarget({
                            type: 'WAREHOUSE',
                            id: wh.id,
                            description: `Warehouse location "${wh.name}" (${wh.location || 'Storage Facility'})`,
                          });
                        }}
                        className="opacity-0 group-hover:opacity-100 p-1 text-slate-500 hover:text-rose-400 transition cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────
          SEARCH & FILTER CONTROLS
          ───────────────────────────────────────────────────────────── */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4 space-y-3 shadow">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search items by name, model, brand, serial number, MAC address, warehouse or project..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono"
            />
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Warehouse Filter */}
            <select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">All Warehouses</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.name}>{w.name}</option>
              ))}
            </select>

            {/* Status Filter */}
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">All Statuses</option>
              <option value="IN_STOCK">In Stock (Warehouse)</option>
              <option value="ALLOCATED_TO_PROJECT">Allocated to Project (COGS)</option>
              <option value="DELIVERED_TO_PROJECT">Delivered to Site</option>
              <option value="CONSUMED">Installed / Consumed</option>
            </select>

            {/* Category Filter */}
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">All Categories</option>
              {Object.entries(INVENTORY_CATEGORY_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>

            {(search || warehouseFilter !== 'ALL' || statusFilter !== 'ALL' || categoryFilter !== 'ALL' || projectFilter !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setWarehouseFilter('ALL');
                  setStatusFilter('ALL');
                  setCategoryFilter('ALL');
                  setProjectFilter('ALL');
                }}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-rose-300 font-semibold text-xs cursor-pointer flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5" /> Reset
              </button>
            )}
          </div>
        </div>

        <div className="text-[11px] text-slate-400 flex items-center justify-between pt-1 border-t border-slate-800/80">
          <span>Showing <strong className="text-white">{filteredItems.length}</strong> of {items.length} items</span>
          <span className="text-slate-500">💡 Click any item row to view its exact warehouse location, cost, and serial number.</span>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────
          ITEMS INVENTORY TABLE (All items clickable)
          ───────────────────────────────────────────────────────────── */}
      <div className="rounded-2xl border border-slate-700/70 bg-slate-900/80 overflow-hidden shadow">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-950 text-slate-400 uppercase tracking-wider text-[10px] font-bold border-b border-slate-800">
                <th className="px-3.5 py-3 whitespace-nowrap">Photo</th>
                <th className="px-3.5 py-3">Item Details &amp; Model</th>
                <th className="px-3.5 py-3 whitespace-nowrap">Serial &amp; MAC</th>
                <th className="px-3.5 py-3 whitespace-nowrap">Storage Warehouse</th>
                <th className="px-3.5 py-3 text-right whitespace-nowrap">Unit Cost &amp; Qty</th>
                <th className="px-3.5 py-3 text-right whitespace-nowrap">Total Asset Value</th>
                <th className="px-3.5 py-3 text-center whitespace-nowrap">Status</th>
                <th className="px-3.5 py-3 text-center whitespace-nowrap min-w-[320px]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800 text-slate-200">
              {filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-slate-500">
                    <Boxes className="w-10 h-10 mx-auto text-slate-600 mb-2 opacity-50" />
                    <p className="text-sm font-semibold text-slate-400">No inventory items match your current filters.</p>
                    <p className="text-xs text-slate-500 mt-1">Record a purchase expense and check "Tag to Inventory" or click "Add Item to Inventory" above.</p>
                  </td>
                </tr>
              ) : (
                filteredItems.map((it) => {
                  const isInStock = it.status === 'IN_STOCK';
                  const isAllocated = it.status === 'ALLOCATED_TO_PROJECT';
                  const isDelivered = it.status === 'DELIVERED_TO_PROJECT' || it.status === 'CONSUMED';

                  return (
                    <tr
                      key={it.id}
                      onClick={() => setViewingItem(it)}
                      className="hover:bg-slate-800/60 transition group cursor-pointer"
                      title="Click to view full details and exact warehouse location"
                    >
                      {/* Photo Thumbnail */}
                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                        <ItemThumb item={it} onOpen={setLightboxImage} />
                      </td>

                      {/* Details */}
                      <td className="px-3.5 py-2.5 max-w-56">
                        <div className="font-bold text-white text-xs truncate" title={it.name}>{it.name}</div>
                        <div className="text-[11px] text-slate-400 flex items-center gap-1.5 flex-wrap mt-0.5">
                          {it.brand && <span className="font-semibold text-indigo-300">{it.brand}</span>}
                          {it.model && <span className="font-mono text-slate-300">Model: {it.model}</span>}
                        </div>
                        <span className="inline-block mt-1 px-1.5 py-0.2 rounded text-[10px] font-semibold bg-slate-800 text-slate-300 border border-slate-700">
                          {INVENTORY_CATEGORY_LABELS[it.category] || it.category}
                        </span>
                        {isIctItem(it) && (
                          <span className="inline-block mt-1 ml-1 px-1.5 py-0.2 rounded text-[10px] font-bold bg-cyan-950 text-cyan-300 border border-cyan-800">IT / ICT</span>
                        )}
                      </td>

                      {/* Serial & MAC */}
                      <td className="px-3.5 py-2.5 whitespace-nowrap font-mono text-[11px]">
                        {it.serialNo ? (
                          <div className="flex items-center gap-1 text-slate-200">
                            <span className="text-slate-500 font-sans text-[10px]">SN:</span>
                            <span className="font-bold">{it.serialNo}</span>
                          </div>
                        ) : (
                          <div className="text-slate-500 text-[10px]">No Serial #</div>
                        )}
                        {it.macAddress ? (
                          <div className="flex items-center gap-1 text-indigo-300 mt-0.5">
                            <span className="text-slate-500 font-sans text-[10px]">MAC:</span>
                            <span>{it.macAddress}</span>
                          </div>
                        ) : null}
                        {it.firmwareVersion && (
                          <div className="flex items-center gap-1 text-emerald-300 mt-0.5">
                            <span className="text-slate-500 font-sans text-[10px]">FW:</span>
                            <span>{it.firmwareVersion}</span>
                          </div>
                        )}
                      </td>

                      {/* Warehouse & Location */}
                      <td className="px-3.5 py-2.5 whitespace-nowrap text-xs">
                        <div className="flex items-center gap-1.5 font-medium text-slate-200">
                          <Warehouse className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                          <span className="font-semibold text-white">{getWarehouseName(tenantId, it.warehouse)}</span>
                        </div>
                        {it.warehouseBin && (
                          <div className="text-[10px] text-slate-400 ml-5 font-mono">Bin/Rack: {it.warehouseBin}</div>
                        )}
                        {it.projectTitle && (
                          <div className="mt-1 flex items-center gap-1 text-[11px] text-emerald-300 font-medium truncate max-w-44" title={it.projectTitle}>
                            <FolderKanban className="w-3 h-3 shrink-0" />
                            <span className="truncate">{it.projectTitle}</span>
                          </div>
                        )}
                      </td>

                      {/* Qty & Unit Cost */}
                      <td className="px-3.5 py-2.5 text-right font-mono whitespace-nowrap">
                        <div className="text-slate-200 font-bold">{it.qty} {it.qty === 1 ? 'unit' : 'units'}</div>
                        <div className="text-[10px] text-slate-400">@ {formatPesos(it.unitCostCents)}</div>
                      </td>

                      {/* Total Asset Value */}
                      <td className="px-3.5 py-2.5 text-right font-mono font-bold text-indigo-300 whitespace-nowrap text-xs">
                        {formatPesos(it.totalCostCents)}
                      </td>

                      {/* Status */}
                      <td className="px-3.5 py-2.5 text-center whitespace-nowrap">
                        {isInStock && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-950 text-sky-300 border border-sky-800">
                            <span className="w-1.5 h-1.5 rounded-full bg-sky-400" />
                            In Stock
                          </span>
                        )}
                        {isAllocated && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-950 text-amber-300 border border-amber-800">
                            <Truck className="w-3 h-3" />
                            Allocated (COGS)
                          </span>
                        )}
                        {isDelivered && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-950 text-emerald-300 border border-emerald-800">
                            <CheckCircle2 className="w-3 h-3" />
                            Delivered to Site
                          </span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="px-3.5 py-2.5 text-center whitespace-nowrap min-w-[320px]" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1.5 flex-nowrap min-w-max">
                          <button
                            type="button"
                            title="View full item details and warehouse location"
                            onClick={() => setViewingItem(it)}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 hover:text-white border border-slate-600 inline-flex items-center gap-1.5 text-xs font-semibold transition cursor-pointer shadow-xs whitespace-nowrap shrink-0"
                          >
                            <Eye className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                            <span>View</span>
                          </button>

                          {allowInventory && (
                            <button
                              type="button"
                              title="Edit Item Details"
                              onClick={() => setEditingItem(it)}
                              className="px-2.5 py-1 rounded-lg bg-blue-950/90 hover:bg-blue-900 text-blue-200 hover:text-white border border-blue-600/80 inline-flex items-center gap-1.5 text-xs font-semibold transition cursor-pointer shadow-xs whitespace-nowrap shrink-0"
                            >
                              <Pencil className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                              <span>Edit</span>
                            </button>
                          )}

                          {allowWarehouses && isInStock && (
                            <button
                              type="button"
                              title="Allocate to Bid Project (Cost of Goods Sold)"
                              onClick={() => setAllocatingItem(it)}
                              className="px-2.5 py-1 rounded-lg bg-violet-950/90 hover:bg-violet-900 border border-violet-600/80 text-violet-200 hover:text-white inline-flex items-center gap-1.5 text-xs font-semibold transition cursor-pointer shadow-xs whitespace-nowrap shrink-0"
                            >
                              <Truck className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                              <span>Allocate</span>
                            </button>
                          )}

                          {allowWarehouses && isAllocated && (
                            <button
                              type="button"
                              title="Upload Proof of Site Delivery"
                              onClick={() => setDeliveringItem(it)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-950/90 hover:bg-emerald-900 border border-emerald-600/80 text-emerald-200 hover:text-white inline-flex items-center gap-1.5 text-xs font-semibold transition cursor-pointer shadow-xs whitespace-nowrap shrink-0"
                            >
                              <Camera className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                              <span>Deliver</span>
                            </button>
                          )}

                          {allowWarehouses && (isAllocated || isDelivered) && (
                            <button
                              type="button"
                              title="Return surplus back to warehouse stock"
                              onClick={() => setReturningItem(it)}
                              className="px-2.5 py-1 rounded-lg bg-amber-950/90 hover:bg-amber-900 border border-amber-600/80 text-amber-200 hover:text-white inline-flex items-center gap-1.5 text-xs font-semibold transition cursor-pointer shadow-xs whitespace-nowrap shrink-0"
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                              <span>Return</span>
                            </button>
                          )}

                          {allowInventory && (
                            <button
                              type="button"
                              title="Delete Item (Requires Supervisor Approval)"
                              onClick={() => {
                                setSupervisorDeleteTarget({
                                  type: 'ITEM',
                                  id: it.id,
                                  description: `Inventory Item "${it.name}" (Serial: ${it.serialNo || 'N/A'}, Valuation: ${formatPesos(it.totalCostCents)})`,
                                });
                              }}
                              className="px-2.5 py-1 rounded-lg bg-rose-950/90 hover:bg-rose-900 border border-rose-600/80 text-rose-200 hover:text-white inline-flex items-center gap-1.5 text-xs font-semibold transition cursor-pointer shadow-xs whitespace-nowrap shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-rose-300 shrink-0" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────
          PROJECT ALLOCATIONS & COGS BREAKDOWN
          ───────────────────────────────────────────────────────────── */}
      {Object.keys(cogsByProject).length > 0 && (
        <div className="rounded-2xl border border-slate-700/70 bg-slate-900/80 p-5 shadow space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FolderKanban className="w-5 h-5 text-indigo-400" />
              <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                Cost of Goods Sold (COGS) by Bid Project
              </h2>
            </div>
            <span className="text-xs text-slate-400">Total Charged: <strong className="text-emerald-300 font-mono">{formatPesos(stats.totalCogsCents)}</strong></span>
          </div>
          <p className="text-xs text-slate-400">
            Equipment, devices, and materials dispatched or delivered on-site. These are deducted from warehouse inventory and recorded as project cost.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
            {Object.entries(cogsByProject).map(([pid, pData]) => (
              <div key={pid} className="p-3.5 rounded-xl border border-slate-800 bg-slate-950/70 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-white">
                  <span className="truncate max-w-44 text-indigo-300" title={pData.projectTitle}>{pData.projectTitle}</span>
                  <span className="font-mono text-emerald-300">{formatPesos(pData.totalCogsCents)}</span>
                </div>
                <div className="text-[11px] text-slate-400 flex items-center justify-between">
                  <span>Items Dispatched:</span>
                  <span className="font-mono font-semibold text-slate-200">{pData.itemsCount} units</span>
                </div>
                <ul className="text-[10px] text-slate-400 space-y-1 border-t border-slate-800/80 pt-1.5 max-h-24 overflow-y-auto">
                  {pData.items.map((it) => (
                    <li key={it.id} className="flex justify-between items-center">
                      <span className="truncate max-w-36">{it.name} {it.serialNo ? `(${it.serialNo})` : ''}</span>
                      <span className="font-mono text-slate-300">{formatPesos(it.totalCostCents)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          MODAL: ADD WAREHOUSE LOCATION
          ───────────────────────────────────────────────────────────── */}
      {showAddWarehouseModal && (
        <AddWarehouseModal
          tenantId={tenantId}
          actorName={actorName}
          onClose={() => setShowAddWarehouseModal(false)}
          onSaved={(wh) => {
            setWarehouses(listWarehouses(tenantId));
            setShowAddWarehouseModal(false);
          }}
        />
      )}

      {/* ─────────────────────────────────────────────────────────────
          MODAL: VIEW FULL ITEM DETAILS & WAREHOUSE LOCATION
          ───────────────────────────────────────────────────────────── */}
      {viewingItem && (
        <InventoryItemDetailModal
          item={viewingItem}
          tenantId={tenantId}
          actorName={actorName}
          onClose={() => setViewingItem(null)}
          onEdit={allowInventory ? () => {
            const it = viewingItem;
            setViewingItem(null);
            setEditingItem(it);
          } : undefined}
          onAllocate={allowWarehouses ? () => {
            const it = viewingItem;
            setViewingItem(null);
            setAllocatingItem(it);
          } : undefined}
          onDeliver={allowWarehouses ? () => {
            const it = viewingItem;
            setViewingItem(null);
            setDeliveringItem(it);
          } : undefined}
          onReturn={allowWarehouses ? () => {
            const it = viewingItem;
            setViewingItem(null);
            setReturningItem(it);
          } : undefined}
          onDelete={allowInventory ? () => {
            const it = viewingItem;
            setViewingItem(null);
            setSupervisorDeleteTarget({
              type: 'ITEM',
              id: it.id,
              description: `Inventory Item "${it.name}" (Serial: ${it.serialNo || 'N/A'}, Valuation: ${formatPesos(it.totalCostCents)})`,
            });
          } : undefined}
          onViewPhoto={(photo) => setLightboxImage(photo)}
        />
      )}

      {/* ─────────────────────────────────────────────────────────────
          MODAL: ADD / EDIT INVENTORY ITEM
          ───────────────────────────────────────────────────────────── */}
      {(showAddModal || editingItem) && (
        <InventoryItemModal
          tenantId={tenantId}
          actorName={actorName}
          existing={editingItem}
          warehouses={warehouses}
          opportunities={opportunities}
          onClose={() => {
            setShowAddModal(false);
            setEditingItem(null);
          }}
          onSaved={() => {
            setItems(listInventoryItems(tenantId));
            setWarehouses(listWarehouses(tenantId));
            setShowAddModal(false);
            setEditingItem(null);
          }}
        />
      )}

      {/* ─────────────────────────────────────────────────────────────
          MODAL: ALLOCATE TO PROJECT (COGS)
          ───────────────────────────────────────────────────────────── */}
      {allocatingItem && (
        <AllocateProjectModal
          tenantId={tenantId}
          actorName={actorName}
          item={allocatingItem}
          opportunities={opportunities}
          onClose={() => setAllocatingItem(null)}
          onAllocated={() => {
            setItems(listInventoryItems(tenantId));
            setAllocatingItem(null);
          }}
        />
      )}

      {/* ─────────────────────────────────────────────────────────────
          MODAL: UPLOAD DELIVERY PHOTO
          ───────────────────────────────────────────────────────────── */}
      {deliveringItem && (
        <DeliveryPhotoModal
          tenantId={tenantId}
          actorName={actorName}
          item={deliveringItem}
          onClose={() => setDeliveringItem(null)}
          onDelivered={() => {
            setItems(listInventoryItems(tenantId));
            setDeliveringItem(null);
          }}
        />
      )}

      {/* ─────────────────────────────────────────────────────────────
          MODAL: RETURN TO WAREHOUSE
          ───────────────────────────────────────────────────────────── */}
      {returningItem && (
        <ReturnWarehouseModal
          tenantId={tenantId}
          actorName={actorName}
          item={returningItem}
          warehouses={warehouses}
          onClose={() => setReturningItem(null)}
          onReturned={() => {
            setItems(listInventoryItems(tenantId));
            setReturningItem(null);
          }}
        />
      )}

      {/* ─────────────────────────────────────────────────────────────
          LIGHTBOX IMAGE VIEWER
          ───────────────────────────────────────────────────────────── */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90 backdrop-blur-xs animate-fadeIn cursor-pointer"
        >
          <div className="relative max-w-3xl max-h-[90vh] flex flex-col items-center" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="absolute -top-10 right-0 p-2 text-white hover:text-slate-300 font-bold text-sm flex items-center gap-1 cursor-pointer"
            >
              <X className="w-5 h-5" /> Close
            </button>
            <img src={lightboxImage.src} alt={lightboxImage.title} className="max-w-full max-h-[80vh] rounded-xl object-contain shadow-2xl border border-slate-700" />
            <p className="mt-3 text-xs font-semibold text-slate-300 text-center">{lightboxImage.title}</p>
          </div>
        </div>
      )}
      {supervisorDeleteTarget && (
        <SupervisorApprovalModal
          isOpen={!!supervisorDeleteTarget}
          onClose={() => setSupervisorDeleteTarget(null)}
          title={`Supervisor Approval Required — Delete ${supervisorDeleteTarget.type === 'ITEM' ? 'Inventory Item' : 'Warehouse'}`}
          itemDescription={supervisorDeleteTarget.description}
          actionType="DELETE"
          onApproved={handleSupervisorApprovedDelete}
        />
      )}
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// MODAL: ADD WAREHOUSE
// ─────────────────────────────────────────────────────────────
interface AddWarehouseModalProps {
  tenantId: string;
  actorName: string;
  onClose: () => void;
  onSaved: (saved: WarehouseInfo) => void;
}

const AddWarehouseModal: React.FC<AddWarehouseModalProps> = ({
  tenantId,
  actorName,
  onClose,
  onSaved,
}) => {
  useEscapeClose(onClose);
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');

  const handleSave = () => {
    if (!name.trim()) {
      setError('Please provide a warehouse name.');
      return;
    }
    const saved = saveWarehouse(tenantId, name, location, actorName, description);
    onSaved(saved);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-fadeIn">
      <div className="relative w-full max-w-md rounded-2xl border border-indigo-700/60 bg-slate-900 p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Warehouse className="w-5 h-5 text-indigo-400" />
            Add Storage Warehouse
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer"><X className="w-5 h-5" /></button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-950/80 border border-rose-700/60 text-rose-200 text-xs font-semibold">
            {error}
          </div>
        )}

        <div className="space-y-3 text-xs">
          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">Warehouse Name *</label>
            <input
              type="text"
              placeholder="e.g. Main Yard, Calamba Depot, Storage Room A"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-semibold"
              autoFocus
              spellCheck={false}
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">Location / Address (optional)</label>
            <input
              type="text"
              placeholder="e.g. Km 54 National Highway, Calamba City, Laguna"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
              spellCheck={false}
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">Notes / Description (optional)</label>
            <textarea
              placeholder="e.g. For CCTV cameras, fiber optic cable reels, and network equipment"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
              spellCheck={false}
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs cursor-pointer">Cancel</button>
          <button type="button" onClick={handleSave} className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs cursor-pointer shadow transition flex items-center gap-1.5">
            <Plus className="w-4 h-4" /> Save Warehouse
          </button>
        </div>
      </div>
    </div>
  );
};

const CopyField: React.FC<{ label: string; value?: string; tone: string }> = ({ label, value, tone }) => (
  <div className="p-3 rounded-xl border border-slate-800 bg-slate-950/60 space-y-1 min-w-0">
    <span className="text-[10px] font-bold text-slate-400 uppercase block">{label}</span>
    <div className={`flex items-center justify-between gap-2 font-mono font-bold ${tone}`}>
      <span className="break-all">{value || 'None specified'}</span>
      {value && (
        <button
          type="button"
          aria-label={`Copy ${label}`}
          onClick={() => void navigator.clipboard?.writeText(value)}
          className="p-1 text-slate-400 hover:text-white cursor-pointer shrink-0"
        >
          <Copy className="w-3.5 h-3.5" aria-hidden />
        </button>
      )}
    </div>
  </div>
);

const ItemPictures: React.FC<{ item: InventoryItem; onViewPhoto: (photo: { src: string; title: string }) => void }> = ({ item, onViewPhoto }) => {
  const src = useItemPhoto(item);
  if (!src && !item.deliveryPhoto) return null;
  const tile = (img: string, label: string, title: string, hover: string) => (
    <div className="p-2.5 rounded-xl border border-slate-800 bg-slate-950/60">
      <span className="text-[10px] font-bold text-slate-400 uppercase block mb-1.5">{label}</span>
      <button
        type="button"
        onClick={() => onViewPhoto({ src: img, title })}
        aria-label={`View ${label.toLowerCase()} full size`}
        className={`block w-full h-28 rounded-lg overflow-hidden bg-slate-900 border border-slate-700 cursor-pointer relative group/p ${hover} transition`}
      >
        <img src={img} alt={label} className="w-full h-full object-cover" />
        <span className="absolute inset-0 bg-black/40 opacity-0 group-hover/p:opacity-100 flex items-center justify-center transition">
          <Maximize2 className="w-5 h-5 text-white" aria-hidden />
        </span>
      </button>
    </div>
  );
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
      {src && tile(src, 'Actual Picture', `${item.name} (${item.brand || ''} ${item.model || ''})`, 'hover:border-indigo-400')}
      {item.deliveryPhoto && tile(item.deliveryPhoto, 'Site Delivery Proof', `Site Delivery Proof - ${item.name}`, 'hover:border-emerald-400')}
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// MODAL: VIEW ITEM DETAILS & WAREHOUSE LOCATION
// ─────────────────────────────────────────────────────────────
interface InventoryItemDetailModalProps {
  item: InventoryItem;
  tenantId: string;
  actorName: string;
  onClose: () => void;
  onEdit?: () => void;
  onAllocate?: () => void;
  onDeliver?: () => void;
  onReturn?: () => void;
  onDelete?: () => void;
  onViewPhoto: (photo: { src: string; title: string }) => void;
}

const InventoryItemDetailModal: React.FC<InventoryItemDetailModalProps> = ({
  item,
  tenantId,
  onClose,
  onEdit,
  onAllocate,
  onDeliver,
  onReturn,
  onDelete,
  onViewPhoto,
}) => {
  useEscapeClose(onClose);
  const isInStock = item.status === 'IN_STOCK';
  const isAllocated = item.status === 'ALLOCATED_TO_PROJECT';
  const isDelivered = item.status === 'DELIVERED_TO_PROJECT' || item.status === 'CONSUMED';
  const warehouseName = getWarehouseName(tenantId, item.warehouse);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-xs animate-fadeIn overflow-y-auto">
      <div className="relative w-full max-w-2xl rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl space-y-4 my-8">
        {/* Header */}
        <div className="flex items-start justify-between pb-3 border-b border-slate-800 gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-950 text-indigo-300 border border-indigo-800">
                {INVENTORY_CATEGORY_LABELS[item.category] || item.category}
              </span>
              {isInStock && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-950 text-sky-300 border border-sky-800">
                  In Stock (Warehouse)
                </span>
              )}
              {isAllocated && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-950 text-amber-300 border border-amber-800">
                  Allocated to Project (COGS)
                </span>
              )}
              {isDelivered && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-950 text-emerald-300 border border-emerald-800">
                  Delivered on Site
                </span>
              )}
            </div>
            <h2 className="text-lg font-black text-white mt-1.5">{item.name}</h2>
            {(item.brand || item.model) && (
              <p className="text-xs text-slate-400 font-mono">
                {item.brand && <span className="text-indigo-300 font-semibold mr-2">{item.brand}</span>}
                {item.model && <span>Model: {item.model}</span>}
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:text-white cursor-pointer"><X className="w-5 h-5" /></button>
        </div>

        {/* 🏢 EXACT WAREHOUSE LOCATION (Highlighted Card) */}
        <div className="p-4 rounded-xl border border-indigo-700/60 bg-gradient-to-r from-indigo-950/70 to-slate-950/80 space-y-2">
          <div className="flex items-center justify-between text-xs font-bold text-indigo-300 uppercase tracking-wider">
            <span className="flex items-center gap-1.5">
              <Warehouse className="w-4 h-4 text-indigo-400" />
              Where This Item Is Located
            </span>
            <span className="font-mono text-[11px] text-slate-400">Location Record</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-800">
              <span className="text-[10px] font-semibold text-slate-400 uppercase">Storage Warehouse</span>
              <p className="text-sm font-black text-white mt-0.5">{warehouseName}</p>
              {item.warehouseBin && (
                <p className="text-[11px] text-indigo-300 font-mono mt-0.5">Bin / Shelf: {item.warehouseBin}</p>
              )}
            </div>

            <div className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-800">
              <span className="text-[10px] font-semibold text-slate-400 uppercase">Project Assignment</span>
              {item.projectTitle ? (
                <div>
                  <p className="text-xs font-bold text-emerald-300 mt-0.5 truncate" title={item.projectTitle}>
                    {item.projectTitle}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {item.deliveredDate ? `Delivered: ${item.deliveredDate}` : `Allocated: ${item.allocatedDate || 'Pending delivery'}`}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-slate-400 mt-0.5">Stored in warehouse (available to dispatch to projects)</p>
              )}
            </div>
          </div>
        </div>

        {/* 💵 FINANCIAL COST & VALUATION */}
        <div className="p-3.5 rounded-xl border border-slate-800 bg-slate-950/70 space-y-2">
          <div className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
            <Coins className="w-4 h-4 text-amber-400" />
            <span>Cost &amp; Asset Valuation</span>
          </div>
          <div className="grid grid-cols-3 gap-2 pt-1 text-center font-mono">
            <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
              <span className="text-[10px] font-sans text-slate-400 block">Unit Cost</span>
              <span className="text-sm font-bold text-white">{formatPesos(item.unitCostCents)}</span>
            </div>
            <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
              <span className="text-[10px] font-sans text-slate-400 block">Quantity</span>
              <span className="text-sm font-bold text-indigo-300">{item.qty} units</span>
            </div>
            <div className="p-2 rounded-lg bg-slate-900 border border-slate-800">
              <span className="text-[10px] font-sans text-slate-400 block">Total Asset Value</span>
              <span className="text-sm font-black text-emerald-400">{formatPesos(item.totalCostCents)}</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-400 pt-1">
            <div>Supplier: <strong className="text-slate-200">{item.supplier || 'N/A'}</strong></div>
            <div>Date Acquired: <strong className="text-slate-200">{item.acquiredDate}</strong></div>
          </div>
        </div>

        {/* Serial number, and for IT / ICT items the MAC address and firmware */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          {isIctItem(item) && (
            <div className="sm:col-span-2 flex items-center gap-2 text-[11px] font-bold text-cyan-300">
              <span className="px-2 py-0.5 rounded bg-cyan-950 border border-cyan-700/60 uppercase tracking-wider">IT / ICT item</span>
              <span className="text-slate-400 font-normal">{[item.brand, item.model].filter(Boolean).join(' ') || 'Brand and model not recorded'}</span>
            </div>
          )}
          <CopyField label="Serial Number (SN)" value={item.serialNo} tone="text-white" />
          {isIctItem(item) && <CopyField label="MAC Address" value={item.macAddress} tone="text-indigo-300" />}
          {isIctItem(item) && <CopyField label="Firmware Version" value={item.firmwareVersion} tone="text-emerald-300" />}
        </div>

        {/* Specifications & Notes */}
        {(item.specifications || item.notes) && (
          <div className="p-3 rounded-xl border border-slate-800 bg-slate-950/60 text-xs space-y-1 text-slate-300">
            {item.specifications && (
              <p><strong className="text-slate-400">Specifications:</strong> {item.specifications}</p>
            )}
            {item.notes && (
              <p><strong className="text-slate-400">Notes:</strong> {item.notes}</p>
            )}
          </div>
        )}

        {/* Pictures: actual equipment picture and site delivery proof */}
        <ItemPictures item={item} onViewPhoto={onViewPhoto} />

        {/* Actions Bar */}
        <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-800 flex-wrap">
          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-rose-950/80 border border-slate-700 text-rose-300 font-semibold text-xs cursor-pointer flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete
            </button>
          )}

          <div className="flex items-center gap-2 flex-wrap ml-auto">
            {isInStock && onAllocate && (
              <button
                type="button"
                onClick={onAllocate}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs cursor-pointer shadow flex items-center gap-1.5"
              >
                <Truck className="w-3.5 h-3.5" /> Allocate to Project
              </button>
            )}

            {isAllocated && onDeliver && (
              <button
                type="button"
                onClick={onDeliver}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer shadow flex items-center gap-1.5"
              >
                <Camera className="w-3.5 h-3.5" /> Site Delivery Proof
              </button>
            )}

            {(isAllocated || isDelivered) && onReturn && (
              <button
                type="button"
                onClick={onReturn}
                className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 font-black text-xs cursor-pointer shadow flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Return to Stock
              </button>
            )}

            {onEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-xs cursor-pointer flex items-center gap-1.5"
              >
                <Pencil className="w-3.5 h-3.5" /> Edit
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// MODAL: ADD / EDIT INVENTORY ITEM
// ─────────────────────────────────────────────────────────────
interface InventoryItemModalProps {
  tenantId: string;
  actorName: string;
  existing?: InventoryItem | null;
  warehouses: WarehouseInfo[];
  opportunities: OpportunityProjectOption[];
  onClose: () => void;
  onSaved: () => void;
}

const InventoryItemModal: React.FC<InventoryItemModalProps> = ({
  tenantId,
  actorName,
  existing,
  warehouses,
  opportunities,
  onClose,
  onSaved,
}) => {
  useEscapeClose(onClose);
  const [name, setName] = useState(existing?.name ?? '');
  const [category, setCategory] = useState<InventoryCategory>(existing?.category ?? 'IT_EQUIPMENT');
  const [brand, setBrand] = useState(existing?.brand ?? '');
  const [model, setModel] = useState(existing?.model ?? '');
  const [serialNo, setSerialNo] = useState(existing?.serialNo ?? '');
  const [macAddress, setMacAddress] = useState(existing?.macAddress ?? '');
  const [specifications, setSpecifications] = useState(existing?.specifications ?? '');
  const [qty, setQty] = useState(String(existing?.qty ?? '1'));
  const [unitCost, setUnitCost] = useState(existing ? (existing.unitCostCents / 100).toFixed(2) : '');
  const [warehouse, setWarehouse] = useState<string>(existing?.warehouse || (warehouses[0]?.name ?? 'Warehouse 1'));
  const [isTypingNewWh, setIsTypingNewWh] = useState(false);
  const [warehouseBin, setWarehouseBin] = useState(existing?.warehouseBin ?? '');
  const [supplier, setSupplier] = useState(existing?.supplier ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [isIct, setIsIct] = useState(existing ? isIctItem(existing) : true);
  const [firmwareVersion, setFirmwareVersion] = useState(existing?.firmwareVersion ?? '');
  // Data URL of the picture shown in the form: the stored blob (loaded below), the legacy inline copy, or a new upload.
  const [itemPhoto, setItemPhoto] = useState(existing?.itemPhoto ?? '');
  const [photoChanged, setPhotoChanged] = useState(false);
  const [compressingPhoto, setCompressingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!existing?.photoKey) return;
    let live = true;
    void loadItemPhoto(existing).then((url) => { if (live && url) setItemPhoto((cur) => cur || url); });
    return () => { live = false; };
  }, [existing]);

  const parsedQty = parseInt(qty, 10) || 1;
  const parsedUnitCostCents = parsePesos(unitCost) ?? 0;
  const calculatedTotalCents = parsedQty * parsedUnitCostCents;

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('The actual picture must be an image file (JPG, PNG or WebP).');
      return;
    }
    setCompressingPhoto(true);
    setError('');
    try {
      const prepared = await prepareUpload(file, { tenantId });
      setItemPhoto(prepared.dataUrl);
      setPhotoChanged(true);
    } catch {
      setError('That picture could not be processed. Try another image.');
    } finally {
      setCompressingPhoto(false);
    }
  };

  const handleSave = async () => {
    if (!name.trim()) {
      setError('Please provide an item name.');
      return;
    }
    if (parsedUnitCostCents < 0) {
      setError('Unit cost cannot be negative.');
      return;
    }
    const mac = macAddress.trim();
    if (isIct && mac && !isValidMac(mac)) {
      setError('MAC address must look like 00:1A:2B:3C:4D:5E or 00-1A-2B-3C-4D-5E.');
      return;
    }

    setSaving(true);
    setError('');
    const id = existing?.id ?? newInventoryId();
    // The picture lives in an IndexedDB blob keyed by company + item (so sync and company deletion cover it).
    // Touch it only when the user changed it, or to move a legacy inline picture into the blob.
    const migrateLegacy = !!existing?.itemPhoto && !!itemPhoto && !existing.photoKey;
    const writePhoto = photoChanged || migrateLegacy;
    try {
      if (writePhoto) {
        if (itemPhoto) await saveItemPhoto(tenantId, id, itemPhoto);
        else await deleteItemPhoto(tenantId, id);
      }
    } catch {
      setSaving(false);
      setError('The picture could not be stored (browser storage is full or blocked). Free up space and try again.');
      return;
    }

    const res = saveInventoryItem(
      tenantId,
      {
        id,
        name: name.trim(),
        category,
        isIct,
        brand: brand.trim() || undefined,
        model: model.trim() || undefined,
        serialNo: serialNo.trim() || undefined,
        macAddress: isIct ? mac || undefined : undefined,
        firmwareVersion: isIct ? firmwareVersion.trim() || undefined : undefined,
        specifications: specifications.trim() || undefined,
        qty: parsedQty,
        unitCostCents: parsedUnitCostCents,
        warehouse: warehouse.trim() || (warehouses[0]?.name ?? 'Warehouse 1'),
        warehouseBin: warehouseBin.trim() || undefined,
        supplier: supplier.trim() || undefined,
        notes: notes.trim() || undefined,
        ...(writePhoto ? { photoKey: itemPhoto ? inventoryPhotoKey(tenantId, id) : undefined, itemPhoto: undefined } : {}),
      },
      actorName
    );
    setSaving(false);

    if (!res.ok) {
      if (!existing && writePhoto && itemPhoto) void deleteItemPhoto(tenantId, id).catch(() => undefined);
      setError(res.error || 'Failed to save inventory item.');
      return;
    }

    onSaved();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-xs animate-fadeIn overflow-y-auto">
      <div className="relative w-full max-w-xl rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl space-y-4 my-8">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Package className="w-5 h-5 text-indigo-400" />
            {existing ? 'Edit Inventory Item' : 'Add Item to Warehouse Inventory'}
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer"><X className="w-5 h-5" /></button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-950/80 border border-rose-700/60 text-rose-200 text-xs font-semibold">
            {error}
          </div>
        )}

        <div className="space-y-3 text-xs">
          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">Item Name *</label>
            <input
              type="text"
              placeholder="e.g. Cat6 UTP Cable Roll, Hikvision 4MP IP Dome Camera"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-semibold"
              autoFocus
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1">Category *</label>
              <select
                value={category}
                onChange={(e) => {
                  const next = e.target.value as InventoryCategory;
                  setCategory(next);
                  if (next === 'IT_EQUIPMENT') setIsIct(true);
                }}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
              >
                {Object.entries(INVENTORY_CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1">Storage Warehouse *</label>
              {!isTypingNewWh ? (
                <div className="space-y-1">
                  <select
                    value={warehouse}
                    onChange={(e) => {
                      if (e.target.value === '__NEW__') {
                        setIsTypingNewWh(true);
                        setWarehouse('');
                      } else {
                        setWarehouse(e.target.value);
                      }
                    }}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
                  >
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.name}>{w.name}{w.location ? ` (${w.location})` : ''}</option>
                    ))}
                    <option value="Direct Site Delivery">Direct Site Delivery (Project)</option>
                    <option value="__NEW__">+ Add / Type New Warehouse...</option>
                  </select>
                </div>
              ) : (
                <div className="space-y-1">
                  <input
                    type="text"
                    placeholder="Type warehouse name (e.g. Central Depot)"
                    value={warehouse}
                    onChange={(e) => setWarehouse(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-semibold"
                    spellCheck={false}
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={() => setIsTypingNewWh(false)}
                    className="text-[10px] text-indigo-400 hover:text-indigo-300 font-semibold cursor-pointer underline"
                  >
                    ← Pick from existing warehouses
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1">Brand / Manufacturer</label>
              <input
                type="text"
                placeholder="e.g. Cisco, Hikvision, Neltex"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                spellCheck={false}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1">Model / Part Number</label>
              <input
                type="text"
                placeholder="e.g. DS-2CD2143G2-I"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                spellCheck={false}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
              />
            </div>
          </div>

          <div>
            <label htmlFor="inv-serial" className="block text-[11px] font-bold text-slate-400 mb-1">Serial Number (SN)</label>
            <input
              id="inv-serial"
              type="text"
              placeholder="e.g. SN-2026-88912"
              value={serialNo}
              onChange={(e) => setSerialNo(e.target.value)}
              spellCheck={false}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
            />
          </div>

          <div className="rounded-xl border border-cyan-800/50 bg-cyan-950/20 p-3 space-y-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={isIct}
                onChange={(e) => setIsIct(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-cyan-500"
              />
              <span>
                <span className="block text-[11px] font-bold text-cyan-200">IT / ICT item</span>
                <span className="block text-[10px] text-slate-400">Computers, network gear, cameras and other devices: record the MAC address and firmware, with the brand, model, serial number and an actual picture.</span>
              </span>
            </label>
            {isIct && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="inv-mac" className="block text-[11px] font-bold text-slate-400 mb-1">MAC Address</label>
                  <input
                    id="inv-mac"
                    type="text"
                    placeholder="00:1A:2B:3C:4D:5E"
                    value={macAddress}
                    onChange={(e) => setMacAddress(e.target.value)}
                    onBlur={() => setMacAddress((v) => normalizeMac(v) ?? v)}
                    aria-invalid={!!macAddress.trim() && !isValidMac(macAddress)}
                    aria-describedby="inv-mac-hint"
                    spellCheck={false}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono uppercase"
                  />
                  <p id="inv-mac-hint" className={`mt-1 text-[10px] ${macAddress.trim() && !isValidMac(macAddress) ? 'text-rose-300' : 'text-slate-500'}`}>
                    {macAddress.trim() && !isValidMac(macAddress) ? 'Use xx:xx:xx:xx:xx:xx or xx-xx-xx-xx-xx-xx' : 'Saved in capitals, e.g. 00:1A:2B:3C:4D:5E'}
                  </p>
                </div>
                <div>
                  <label htmlFor="inv-fw" className="block text-[11px] font-bold text-slate-400 mb-1">Firmware Version</label>
                  <input
                    id="inv-fw"
                    type="text"
                    placeholder="e.g. V5.7.15 build 230410"
                    value={firmwareVersion}
                    onChange={(e) => setFirmwareVersion(e.target.value)}
                    spellCheck={false}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1">Quantity</label>
              <input
                type="number"
                min="1"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1">Unit Cost (₱) *</label>
              <input
                type="text"
                placeholder="0.00"
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1">Total Valuation</label>
              <div className="py-2 font-mono font-bold text-indigo-300 text-xs">
                {formatPesos(calculatedTotalCents)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1">Shelf / Bin Location (optional)</label>
              <input
                type="text"
                placeholder="e.g. Rack A-3, Shelf 2"
                value={warehouseBin}
                onChange={(e) => setWarehouseBin(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
                spellCheck={false}
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1">Supplier / Vendor</label>
              <input
                type="text"
                placeholder="e.g. Cisco Systems Phils, Neltex Depot"
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
                spellCheck={false}
              />
            </div>
          </div>

          <div>
            <span className="block text-[11px] font-bold text-slate-400 mb-1">Actual Picture (auto-compressed)</span>
            <div className="flex items-center gap-3">
              <label className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold cursor-pointer flex items-center gap-1.5 transition">
                <Camera className="w-3.5 h-3.5 text-indigo-400" aria-hidden />
                <span>{compressingPhoto ? 'Compressing...' : itemPhoto ? 'Replace Picture' : 'Upload Actual Picture'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={handlePhotoUpload}
                  disabled={compressingPhoto}
                />
              </label>
              {itemPhoto && (
                <div className="flex items-center gap-2">
                  <img src={itemPhoto} alt="Preview of the uploaded picture" className="w-12 h-12 rounded object-cover border border-indigo-500/50" />
                  <button type="button" onClick={() => { setItemPhoto(''); setPhotoChanged(true); }} className="text-rose-400 text-[11px] hover:underline cursor-pointer">Remove</button>
                </div>
              )}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">Notes / Technical Specs (optional)</label>
            <textarea
              placeholder="e.g. Includes mounting brackets and 12V 2A power adapter"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
              spellCheck={false}
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs cursor-pointer">Cancel</button>
          <button type="button" onClick={() => void handleSave()} disabled={saving || compressingPhoto} className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-bold text-xs cursor-pointer shadow transition flex items-center gap-1.5">
            <PackageCheck className="w-4 h-4" /> {saving ? 'Saving...' : 'Save Item'}
          </button>
        </div>
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// MODAL: ALLOCATE TO BID PROJECT (COGS)
// ─────────────────────────────────────────────────────────────
interface AllocateProjectModalProps {
  tenantId: string;
  actorName: string;
  item: InventoryItem;
  opportunities: OpportunityProjectOption[];
  onClose: () => void;
  onAllocated: () => void;
}

const AllocateProjectModal: React.FC<AllocateProjectModalProps> = ({
  tenantId,
  actorName,
  item,
  opportunities,
  onClose,
  onAllocated,
}) => {
  useEscapeClose(onClose);
  const [projectId, setProjectId] = useState(opportunities[0]?.id ?? '');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  const selectedProj = opportunities.find((o) => o.id === projectId);

  const handleAllocate = () => {
    if (!projectId) {
      setError('Please select a project.');
      return;
    }
    const projectTitle = selectedProj?.title || selectedProj?.solicitationNo || projectId;
    const projectRef = selectedProj?.solicitationNo || selectedProj?.refNo;

    const res = allocateItemToProject(
      tenantId,
      item.id,
      projectId,
      projectTitle,
      projectRef,
      actorName,
      notes.trim() || undefined
    );

    if (!res.ok) {
      setError(res.error || 'Failed to allocate item.');
      return;
    }

    onAllocated();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-fadeIn">
      <div className="relative w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Truck className="w-5 h-5 text-indigo-400" />
            Dispatch &amp; Allocate to Project
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 text-xs space-y-1">
          <p className="font-bold text-white">{item.name}</p>
          <div className="flex items-center justify-between text-slate-400">
            <span>Quantity: <strong className="text-white">{item.qty} units</strong></span>
            <span>Cost of Goods Sold: <strong className="text-emerald-300 font-mono">{formatPesos(item.totalCostCents)}</strong></span>
          </div>
          <p className="text-[10px] text-amber-300 mt-1">⚠️ This item will be deducted from warehouse stock and recorded as Cost of Goods Sold for the selected bid project.</p>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-950/80 border border-rose-700/60 text-rose-200 text-xs font-semibold">
            {error}
          </div>
        )}

        <div className="space-y-3 text-xs">
          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">Target Bid Project *</label>
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
            >
              {opportunities.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.solicitationNo ? `${o.solicitationNo} · ${o.title}` : o.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">Dispatch / Delivery Notes</label>
            <textarea
              placeholder="e.g. Dispatched for installation in Purok 1. Received by Engr. Santos."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
              spellCheck={false}
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs cursor-pointer">Cancel</button>
          <button type="button" onClick={handleAllocate} className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs cursor-pointer shadow transition flex items-center gap-1.5">
            <Truck className="w-4 h-4" /> Confirm Dispatch (COGS)
          </button>
        </div>
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// MODAL: UPLOAD PROOF OF DELIVERY
// ─────────────────────────────────────────────────────────────
interface DeliveryPhotoModalProps {
  tenantId: string;
  actorName: string;
  item: InventoryItem;
  onClose: () => void;
  onDelivered: () => void;
}

const DeliveryPhotoModal: React.FC<DeliveryPhotoModalProps> = ({
  tenantId,
  actorName,
  item,
  onClose,
  onDelivered,
}) => {
  useEscapeClose(onClose);
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [drNo, setDrNo] = useState('');
  const [notes, setNotes] = useState('');
  const [compressing, setCompressing] = useState(false);
  const [error, setError] = useState('');

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCompressing(true);
    try {
      const prepared = await prepareUpload(file, { tenantId });
      setPhotoDataUrl(prepared.dataUrl);
    } catch {
      setError('That picture could not be processed. Try another image.');
    } finally {
      setCompressing(false);
    }
  };

  const handleConfirm = () => {
    const res = markItemDeliveredToProject(
      tenantId,
      item.id,
      photoDataUrl || undefined,
      drNo.trim() || undefined,
      actorName,
      notes.trim() || undefined
    );

    if (!res.ok) {
      setError(res.error || 'Failed to record site delivery.');
      return;
    }

    onDelivered();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-fadeIn">
      <div className="relative w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Camera className="w-5 h-5 text-emerald-400" />
            Upload Proof of Site Delivery
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 text-xs space-y-1">
          <p className="font-bold text-white">{item.name}</p>
          <p className="text-slate-400">Allocated Project: <span className="text-emerald-300 font-semibold">{item.projectTitle}</span></p>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-950/80 border border-rose-700/60 text-rose-200 text-xs font-semibold">
            {error}
          </div>
        )}

        <div className="space-y-3 text-xs">
          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">Delivery Receipt (DR) / Sales Invoice #</label>
            <input
              type="text"
              placeholder="e.g. DR-2026-9921 / SI-4019"
              value={drNo}
              onChange={(e) => setDrNo(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
              spellCheck={false}
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">On-Site Delivery Picture (Auto-Compressed)</label>
            <div className="flex items-center gap-3">
              <label className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold cursor-pointer flex items-center gap-2 transition">
                <Camera className="w-4 h-4 text-emerald-400" />
                <span>{compressing ? 'Compressing photo...' : photoDataUrl ? 'Replace Photo' : 'Upload Delivery Photo'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={handlePhotoUpload}
                  disabled={compressing}
                />
              </label>
              {photoDataUrl && (
                <img src={photoDataUrl} alt="Delivery preview" className="w-12 h-12 rounded object-cover border border-emerald-500" />
              )}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">On-Site Acceptance Notes</label>
            <textarea
              placeholder="e.g. Received at Barangay Bayog site office by Kagawad Cruz in good working condition."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
              spellCheck={false}
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs cursor-pointer">Cancel</button>
          <button type="button" onClick={handleConfirm} className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer shadow transition flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" /> Confirm Site Delivery
          </button>
        </div>
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// MODAL: RETURN TO WAREHOUSE
// ─────────────────────────────────────────────────────────────
interface ReturnWarehouseModalProps {
  tenantId: string;
  actorName: string;
  item: InventoryItem;
  warehouses: WarehouseInfo[];
  onClose: () => void;
  onReturned: () => void;
}

const ReturnWarehouseModal: React.FC<ReturnWarehouseModalProps> = ({
  tenantId,
  actorName,
  item,
  warehouses,
  onClose,
  onReturned,
}) => {
  useEscapeClose(onClose);
  const [warehouse, setWarehouse] = useState<string>(warehouses[0]?.name ?? 'Warehouse 1');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const handleReturn = () => {
    const res = returnItemToWarehouse(tenantId, item.id, warehouse, actorName, reason.trim() || undefined);
    if (!res.ok) {
      setError(res.error || 'Failed to return item.');
      return;
    }
    onReturned();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-fadeIn">
      <div className="relative w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <RotateCcw className="w-5 h-5 text-amber-400" />
            Return Item Back to Warehouse Stock
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 text-xs space-y-1">
          <p className="font-bold text-white">{item.name}</p>
          <p className="text-slate-400">Currently allocated to: <span className="text-emerald-300 font-semibold">{item.projectTitle}</span></p>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-950/80 border border-rose-700/60 text-rose-200 text-xs font-semibold">
            {error}
          </div>
        )}

        <div className="space-y-3 text-xs">
          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">Return to Which Warehouse?</label>
            <select
              value={warehouse}
              onChange={(e) => setWarehouse(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.name}>{w.name}{w.location ? ` (${w.location})` : ''}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">Reason for Return</label>
            <input
              type="text"
              placeholder="e.g. Surplus units from completed project"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
              spellCheck={false}
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs cursor-pointer">Cancel</button>
          <button type="button" onClick={handleReturn} className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 font-black text-xs cursor-pointer shadow transition flex items-center gap-1.5">
            <RotateCcw className="w-4 h-4" /> Return to Stock
          </button>
        </div>
      </div>
    </div>
  );
};
