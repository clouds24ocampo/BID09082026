import React, { useEffect, useMemo, useState } from 'react';
import {
  X, Plus, Pencil, Trash2, RotateCcw, Check, Search, Tag, AlertCircle, Eye, EyeOff, Layers, FolderTree
} from 'lucide-react';
import {
  CATEGORY_LABEL,
  getCustomCategories,
  saveCustomCategory,
  updateCustomCategory,
  deleteCustomCategory,
  getCategoryOverrides,
  saveCategoryOverride,
  resetCategoryOverride,
  getHiddenCategories,
  setCategoryHidden,
  type CustomCategory,
  type LedgerEntry,
} from '../../utils/ledgerStore';
import { useAuth } from '../../context/AuthContext';

export interface ManageCategoriesModalProps {
  isOpen: boolean;
  onClose: () => void;
  tenantId?: string;
  entries?: LedgerEntry[];
  onSelectCategory?: (categoryKey: string) => void;
}

export const ManageCategoriesModal: React.FC<ManageCategoriesModalProps> = ({
  isOpen,
  onClose,
  tenantId = 'default',
  entries = [],
  onSelectCategory,
}) => {
  const { currentUser } = useAuth();
  const actorName = currentUser?.fullName || currentUser?.email || 'Authorized User';

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  // Local state for categories
  const [customCategories, setCustomCategories] = useState<CustomCategory[]>(() => getCustomCategories(tenantId));
  const [overrides, setOverrides] = useState<Record<string, string>>(() => getCategoryOverrides(tenantId));
  const [hiddenKeys, setHiddenKeys] = useState<string[]>(() => getHiddenCategories(tenantId));

  // Search & filter
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<'ALL' | 'CUSTOM' | 'STANDARD'>('ALL');

  // Add category state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [addError, setAddError] = useState('');

  // Editing state
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [editError, setEditError] = useState('');

  // Deleting / confirmation state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const refreshState = () => {
    setCustomCategories(getCustomCategories(tenantId));
    setOverrides(getCategoryOverrides(tenantId));
    setHiddenKeys(getHiddenCategories(tenantId));
  };

  // Count active entries per category
  const entryCountMap = useMemo(() => {
    const counts = new Map<string, number>();
    entries.forEach((e) => {
      if (e.kind === 'EXPENSE' && (e as any).category) {
        const cat = (e as any).category;
        counts.set(cat, (counts.get(cat) || 0) + 1);
      }
    });
    return counts;
  }, [entries]);

  // Combined category list items
  const allCategories = useMemo(() => {
    const items: Array<{
      key: string;
      label: string;
      defaultLabel: string;
      isCustom: boolean;
      isOverridden: boolean;
      isHidden: boolean;
      entryCount: number;
    }> = [];

    // Standard categories
    Object.entries(CATEGORY_LABEL).forEach(([key, defaultLbl]) => {
      const isOverridden = Boolean(overrides[key] && overrides[key] !== defaultLbl);
      const label = overrides[key] || defaultLbl;
      const isHidden = hiddenKeys.includes(key);
      items.push({
        key,
        label,
        defaultLabel: defaultLbl,
        isCustom: false,
        isOverridden,
        isHidden,
        entryCount: entryCountMap.get(key) || 0,
      });
    });

    // Custom categories
    customCategories.forEach((c) => {
      const isHidden = hiddenKeys.includes(c.id);
      items.push({
        key: c.id,
        label: c.label,
        defaultLabel: c.label,
        isCustom: true,
        isOverridden: false,
        isHidden,
        entryCount: entryCountMap.get(c.id) || 0,
      });
    });

    return items;
  }, [customCategories, overrides, hiddenKeys, entryCountMap]);

  // Filtered categories
  const filteredCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allCategories.filter((cat) => {
      if (filterType === 'CUSTOM' && !cat.isCustom) return false;
      if (filterType === 'STANDARD' && cat.isCustom) return false;
      if (q) {
        const matchLabel = cat.label.toLowerCase().includes(q);
        const matchKey = cat.key.toLowerCase().includes(q);
        const matchDefault = cat.defaultLabel.toLowerCase().includes(q);
        if (!matchLabel && !matchKey && !matchDefault) return false;
      }
      return true;
    });
  }, [allCategories, search, filterType]);

  // Handler: Add category
  const handleAddCategory = () => {
    const trimmed = newCategoryName.trim();
    if (!trimmed) {
      setAddError('Category name cannot be blank.');
      return;
    }
    const exists = allCategories.some(
      (c) => c.label.toLowerCase() === trimmed.toLowerCase() || c.key.toLowerCase() === trimmed.toUpperCase().replace(/[^A-Z0-9_]/g, '_').toLowerCase()
    );
    if (exists) {
      setAddError('A category with this name already exists.');
      return;
    }

    const created = saveCustomCategory(tenantId, trimmed, actorName);
    if (created) {
      refreshState();
      setNewCategoryName('');
      setAddError('');
      setShowAddForm(false);
      if (onSelectCategory) {
        onSelectCategory(created.id);
      }
    }
  };

  // Handler: Start Edit
  const handleStartEdit = (key: string, currentLabel: string) => {
    setEditingKey(key);
    setEditingName(currentLabel);
    setEditError('');
    setConfirmDeleteId(null);
  };

  // Handler: Save Edit
  const handleSaveEdit = (cat: typeof allCategories[0]) => {
    const trimmed = editingName.trim();
    if (!trimmed) {
      setEditError('Category label cannot be empty.');
      return;
    }

    if (cat.isCustom) {
      updateCustomCategory(tenantId, cat.key, trimmed, actorName);
    } else {
      saveCategoryOverride(tenantId, cat.key, trimmed, actorName);
    }

    refreshState();
    setEditingKey(null);
    setEditingName('');
    setEditError('');
    if (onSelectCategory) {
      onSelectCategory(cat.key);
    }
  };

  // Handler: Reset Standard Override
  const handleResetOverride = (catKey: string) => {
    resetCategoryOverride(tenantId, catKey, actorName);
    refreshState();
    setEditingKey(null);
  };

  // Handler: Delete Custom Category
  const handleDeleteCustom = (catId: string) => {
    deleteCustomCategory(tenantId, catId, actorName);
    refreshState();
    setConfirmDeleteId(null);
    if (editingKey === catId) {
      setEditingKey(null);
    }
  };

  // Handler: Toggle Standard Category Visibility
  const handleToggleHide = (catKey: string, currentHidden: boolean) => {
    setCategoryHidden(tenantId, catKey, !currentHidden, actorName);
    refreshState();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/80 backdrop-blur-sm animate-fadeIn">
      <div className="relative w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden text-slate-200">
        
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-slate-900/90 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400">
              <FolderTree className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                Manage Expense Categories
                <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-slate-800 text-slate-300 border border-slate-700">
                  {allCategories.length} total
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Add new categories, edit or rename category labels, and delete unused categories.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
            title="Close dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Toolbar: Add button, Search, Filter Tabs */}
        <div className="p-4 border-b border-slate-800/80 bg-slate-950/40 space-y-3 shrink-0">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            {/* Search Input */}
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search categories by name or code..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-9 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Filter Tabs & Add Button */}
            <div className="flex items-center gap-2">
              <div className="flex rounded-lg bg-slate-900 p-0.5 border border-slate-700 text-xs">
                <button
                  type="button"
                  onClick={() => setFilterType('ALL')}
                  className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${filterType === 'ALL' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}
                >
                  All ({allCategories.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterType('CUSTOM')}
                  className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${filterType === 'CUSTOM' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}
                >
                  Custom ({customCategories.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterType('STANDARD')}
                  className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${filterType === 'STANDARD' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}
                >
                  Standard ({Object.keys(CATEGORY_LABEL).length})
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowAddForm((v) => !v);
                  setAddError('');
                  setEditingKey(null);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer shadow flex items-center gap-1.5 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Category</span>
              </button>
            </div>
          </div>

          {/* Inline Add Category Form */}
          {showAddForm && (
            <div className="p-3.5 rounded-xl bg-slate-900 border border-emerald-500/50 space-y-2.5 animate-fadeIn shadow-lg">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-emerald-400" />
                  Create New Expense Category
                </span>
                <button
                  type="button"
                  onClick={() => { setShowAddForm(false); setAddError(''); }}
                  className="text-slate-400 hover:text-white text-xs cursor-pointer p-0.5"
                >
                  ✕
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                Specify a descriptive title (e.g. "Site Safety &amp; PPE", "Equipment Rental", "Office Consumables").
              </p>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  type="text"
                  placeholder="e.g. Site Safety &amp; PPE"
                  value={newCategoryName}
                  onChange={(e) => { setNewCategoryName(e.target.value); setAddError(''); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddCategory(); } }}
                  className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 font-medium"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={handleAddCategory}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer shadow flex items-center justify-center gap-1.5 shrink-0"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Save Category</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setShowAddForm(false); setAddError(''); }}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition cursor-pointer shrink-0"
                >
                  Cancel
                </button>
              </div>
              {addError && <p className="text-[11px] text-rose-400 font-medium">{addError}</p>}
            </div>
          )}
        </div>

        {/* Categories List (Scrollable) */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2 divide-y divide-slate-800/60">
          {filteredCategories.length === 0 ? (
            <div className="text-center py-12 text-slate-500 text-xs">
              No categories match your search. Click <span className="text-emerald-400 font-semibold">"Add Category"</span> above to create one.
            </div>
          ) : (
            filteredCategories.map((cat) => {
              const isEditing = editingKey === cat.key;
              const isConfirmingDelete = confirmDeleteId === cat.key;

              return (
                <div key={cat.key} className="pt-2.5 first:pt-0">
                  {isEditing ? (
                    /* Inline Editing Mode */
                    <div className="p-3 rounded-xl bg-slate-950/80 border border-cyan-500/60 space-y-2 animate-fadeIn">
                      <div className="flex items-center justify-between text-xs font-bold text-white">
                        <span className="flex items-center gap-1.5">
                          <Pencil className="w-3.5 h-3.5 text-cyan-400" />
                          Edit Category: {cat.key}
                        </span>
                        {cat.isOverridden && (
                          <button
                            type="button"
                            onClick={() => handleResetOverride(cat.key)}
                            className="text-[10px] text-slate-400 hover:text-cyan-300 flex items-center gap-1 cursor-pointer font-normal"
                            title="Reset label back to original system default"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reset to Default ({cat.defaultLabel})</span>
                          </button>
                        )}
                      </div>
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <input
                          type="text"
                          value={editingName}
                          onChange={(e) => { setEditingName(e.target.value); setEditError(''); }}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleSaveEdit(cat); } }}
                          className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500 font-medium"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(cat)}
                          className="px-3.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold transition cursor-pointer shadow flex items-center justify-center gap-1.5 shrink-0"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Save Changes</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => { setEditingKey(null); setEditError(''); }}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition cursor-pointer shrink-0"
                        >
                          Cancel
                        </button>
                      </div>
                      {editError && <p className="text-[11px] text-rose-400 font-medium">{editError}</p>}
                    </div>
                  ) : (
                    /* Display Mode */
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 p-2.5 rounded-xl hover:bg-slate-800/40 transition group">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${cat.isCustom ? 'bg-purple-950/80 text-purple-400 border border-purple-800/60' : 'bg-slate-800 text-slate-400 border border-slate-700'}`}>
                          <Tag className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`text-xs font-bold ${cat.isHidden ? 'text-slate-500 line-through' : 'text-slate-100'}`}>
                              {cat.label}
                            </span>
                            {cat.isCustom ? (
                              <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-purple-900/60 text-purple-300 border border-purple-700/60">
                                Custom
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-slate-800 text-slate-400 border border-slate-700">
                                Standard
                              </span>
                            )}
                            {cat.isOverridden && (
                              <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-cyan-900/60 text-cyan-300 border border-cyan-700/60" title={`Original default: ${cat.defaultLabel}`}>
                                Renamed
                              </span>
                            )}
                            {cat.isHidden && (
                              <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-rose-950/80 text-rose-400 border border-rose-800/60">
                                Hidden
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono mt-0.5">
                            <span>Code: {cat.key}</span>
                            <span>•</span>
                            <span className={cat.entryCount > 0 ? 'text-emerald-400 font-semibold' : 'text-slate-500'}>
                              {cat.entryCount} {cat.entryCount === 1 ? 'entry' : 'entries'} in ledger
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Action Buttons: Add / Edit / Delete */}
                      <div className="flex items-center gap-1.5 ml-auto sm:ml-0 shrink-0">
                        {/* Edit Button */}
                        <button
                          type="button"
                          onClick={() => handleStartEdit(cat.key, cat.label)}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-cyan-300 border border-slate-700 text-xs font-semibold flex items-center gap-1 cursor-pointer transition"
                          title={`Edit label for ${cat.label}`}
                        >
                          <Pencil className="w-3 h-3 text-cyan-400" />
                          <span>Edit</span>
                        </button>

                        {/* Delete or Hide Button */}
                        {cat.isCustom ? (
                          isConfirmingDelete ? (
                            <div className="flex items-center gap-1 bg-rose-950/80 border border-rose-700 p-1 rounded-lg animate-fadeIn">
                              <span className="text-[10px] text-rose-300 font-semibold px-1">Confirm delete?</span>
                              <button
                                type="button"
                                onClick={() => handleDeleteCustom(cat.key)}
                                className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-bold cursor-pointer transition"
                              >
                                Yes, Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(cat.key);
                                setEditingKey(null);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-rose-900/40 text-slate-300 hover:text-rose-400 border border-slate-700 hover:border-rose-700/60 text-xs font-semibold flex items-center gap-1 cursor-pointer transition"
                              title={`Delete category: ${cat.label}`}
                            >
                              <Trash2 className="w-3 h-3 text-rose-400" />
                              <span>Delete</span>
                            </button>
                          )
                        ) : (
                          /* Standard category hide / unhide toggle */
                          <button
                            type="button"
                            onClick={() => handleToggleHide(cat.key, cat.isHidden)}
                            className={`px-2.5 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1 cursor-pointer transition ${cat.isHidden ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300 hover:bg-emerald-900/60' : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200 hover:bg-slate-700'}`}
                            title={cat.isHidden ? 'Restore category to dropdown selector' : 'Hide category from dropdown selector'}
                          >
                            {cat.isHidden ? (
                              <>
                                <Eye className="w-3 h-3 text-emerald-400" />
                                <span>Unhide</span>
                              </>
                            ) : (
                              <>
                                <EyeOff className="w-3 h-3 text-slate-400" />
                                <span>Hide</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-5 py-3 border-t border-slate-800 bg-slate-900/90 text-xs text-slate-400 shrink-0">
          <div className="flex items-center gap-1.5">
            <AlertCircle className="w-4 h-4 text-slate-500" />
            <span>Categories automatically sync with all project ledger records and BIR VAT reports.</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold cursor-pointer border border-slate-700 transition"
          >
            Done
          </button>
        </div>

      </div>
    </div>
  );
};
