import React, { useEffect, useState } from "react";
import {
  User,
  UserRole,
  UserPermissions,
  UserTabPermissions,
  UserActionPermissions,
  getUserPermissions,
  getRoleDisplayName,
  isSuperAdminRole,
} from "../../types";
import {
  ShieldCheck,
  CheckCircle2,
  X,
  LayoutDashboard,
  Search,
  FileCheck,
  FolderKanban,
  Wallet,
  BookOpenCheck,
  Boxes,
  Fingerprint,
  Box,
  Building2,
  Settings,
  Briefcase,
  FileSpreadsheet,
  Sliders,
  CheckSquare,
  Square,
  Sparkles,
  Info,
  Truck,
  Mail,
} from "lucide-react";

interface UserPermissionsModalProps {
  user: User;
  onClose: () => void;
  onSave: (permissions: UserPermissions, newRole?: UserRole) => void;
  brandColor?: string;
}

interface TabDef {
  id: keyof UserTabPermissions;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  description: string;
}

const MODULE_TABS: TabDef[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, description: "Overview, summary KPIs, and analytics" },
  { id: "pow", label: "Program of Work (POW)", icon: FileSpreadsheet, description: "Scope, labor estimates, and pricing spreadsheets" },
  { id: "opportunities", label: "Opportunity Finder", icon: Search, description: "PhilGEPS scraper and bidding leads" },
  { id: "project-profile", label: "Project Status", icon: Briefcase, description: "Project dossier, contract tracking, and milestones" },
  { id: "vault", label: "Document Vault", icon: FileCheck, description: "Legal eligibility Class A & B permits and compliance" },
  { id: "bids", label: "Bid Packages", icon: FolderKanban, description: "Envelope assembly, pagination, and multi-copy stamps" },
  { id: "payments", label: "Payment Documents", icon: Wallet, description: "Billing, progress disbursements, and vouchers" },
  { id: "ledger", label: "Income & Expenses", icon: BookOpenCheck, description: "Cheques received, starting balances, project expenses, and BIR VAT" },
  { id: "inventory", label: "Inventory & Assets", icon: Boxes, description: "Storage warehouses, equipment serials, and COGS" },
  { id: "transport", label: "Transportation & Fleet", icon: Truck, description: "Vehicles, trip dispatch, fuel logs, and PMS repair expenses" },
  { id: "crm", label: "CRM & Outreach", icon: Mail, description: "Client outreach, email campaigns, contact directories, and lead CRM" },
  { id: "audit-trail", label: "Audit Trail", icon: Fingerprint, description: "Cryptographic SHA-256 digital footprint and activity history across all modules" },
  { id: "covers", label: "Labels & Covers", icon: Box, description: "Folder envelopes, packaging covers, and dividers" },
  { id: "forms", label: "Notarized Documents", icon: ShieldCheck, description: "Omnibus sworn statements, BSD, SLCC, and legal affidavits" },
  { id: "profile", label: "Company Profile", icon: Building2, description: "Organization details, PCAB license, and signatories" },
  { id: "settings", label: "Tenant Settings", icon: Settings, description: "Branding, team accounts, and role permissions" },
];

export const UserPermissionsModal: React.FC<UserPermissionsModalProps> = ({
  user,
  onClose,
  onSave,
  brandColor = "#1e40af",
}) => {
  const initialPerms = getUserPermissions(user);
  const [tabs, setTabs] = useState<UserTabPermissions>({ ...initialPerms.tabs });
  const [actions, setActions] = useState<UserActionPermissions>({ ...initialPerms.actions });
  const [selectedRole, setSelectedRole] = useState<UserRole>(user.role);
  const isSuper = isSuperAdminRole(user.role);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const toggleTab = (id: keyof UserTabPermissions) => {
    setTabs((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const selectAllTabs = () => {
    setTabs({
      dashboard: true,
      pow: true,
      opportunities: true,
      "project-profile": true,
      vault: true,
      bids: true,
      payments: true,
      ledger: true,
      inventory: true,
      transport: true,
      crm: true,
      "audit-trail": true,
      covers: true,
      forms: true,
      profile: true,
      settings: true,
    });
  };

  const clearAllTabs = () => {
    setTabs({
      dashboard: false,
      pow: false,
      opportunities: false,
      "project-profile": false,
      vault: false,
      bids: false,
      payments: false,
      ledger: false,
      inventory: false,
      transport: false,
      crm: false,
      "audit-trail": false,
      covers: false,
      forms: false,
      profile: false,
      settings: false,
    });
  };

  const toggleAction = (key: keyof UserActionPermissions) => {
    setActions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const applyPreset = (presetKey: "super" | "project_engineer" | "fleet_officer" | "accountant" | "estimator" | "viewer" | "user1" | "user2" | "user3" | "user4") => {
    if (presetKey === "super") {
      selectAllTabs();
      setActions({
        canCreateDocuments: true,
        canEditDocuments: true,
        canDeleteDocuments: true,
        canViewTransactions: true,
        canInputIncome: true,
        canInputExpenses: true,
        canEditTransactions: true,
        canDeleteTransactions: true,
        canViewInventory: true,
        canInputInventory: true,
        canManageWarehouses: true,
        canViewFleet: true,
        canDispatchVehicles: true,
        canRecordMaintenance: true,
      });
    } else if (presetKey === "project_engineer") {
      // Project Engineer: Focused on project sites, transport, inventory, POW
      setTabs({
        dashboard: true,
        pow: true,
        opportunities: false,
        "project-profile": true,
        vault: true,
        bids: false,
        payments: false,
        ledger: false, // General ledger hidden
        inventory: true,
        transport: true,
        crm: false,
        "audit-trail": false,
        covers: false,
        forms: false,
        profile: false,
        settings: false,
      });
      setActions({
        canCreateDocuments: true,
        canEditDocuments: true,
        canDeleteDocuments: false,
        canViewTransactions: false,
        canInputIncome: false,
        canInputExpenses: true, // Site & maintenance expenses permitted
        canEditTransactions: false,
        canDeleteTransactions: false,
        canViewInventory: true,
        canInputInventory: true,
        canManageWarehouses: true,
        canViewFleet: true,
        canDispatchVehicles: true,
        canRecordMaintenance: true,
      });
    } else if (presetKey === "fleet_officer") {
      // Fleet & Logistics: Vehicle dispatches, PMS, fuel logs, warehouse dispatch
      setTabs({
        dashboard: true,
        pow: false,
        opportunities: false,
        "project-profile": true,
        vault: false,
        bids: false,
        payments: false,
        ledger: false,
        inventory: true,
        transport: true,
        crm: false,
        "audit-trail": false,
        covers: false,
        forms: false,
        profile: false,
        settings: false,
      });
      setActions({
        canCreateDocuments: false,
        canEditDocuments: false,
        canDeleteDocuments: false,
        canViewTransactions: false,
        canInputIncome: false,
        canInputExpenses: true, // Fuel & maintenance expenses allowed
        canEditTransactions: false,
        canDeleteTransactions: false,
        canViewInventory: true,
        canInputInventory: true,
        canManageWarehouses: true,
        canViewFleet: true,
        canDispatchVehicles: true,
        canRecordMaintenance: true,
      });
    } else if (presetKey === "accountant") {
      // Accountant: General ledger, cheques, expenses, payments, audit trail
      setTabs({
        dashboard: true,
        pow: true,
        opportunities: false,
        "project-profile": true,
        vault: true,
        bids: false,
        payments: true,
        ledger: true,
        inventory: true,
        transport: true,
        crm: false,
        "audit-trail": true,
        covers: false,
        forms: true,
        profile: true,
        settings: false,
      });
      setActions({
        canCreateDocuments: true,
        canEditDocuments: true,
        canDeleteDocuments: false,
        canViewTransactions: true,
        canInputIncome: true,
        canInputExpenses: true,
        canEditTransactions: true,
        canDeleteTransactions: false,
        canViewInventory: true,
        canInputInventory: false,
        canManageWarehouses: false,
        canViewFleet: true,
        canDispatchVehicles: false,
        canRecordMaintenance: false,
      });
    } else if (presetKey === "estimator" || presetKey === "user1") {
      // Estimator & Bidding: POW, Bids, Vault, Project Profile, Opportunities
      setTabs({
        dashboard: true,
        pow: true,
        opportunities: true,
        "project-profile": true,
        vault: true,
        bids: true,
        payments: false,
        ledger: false,
        inventory: true,
        transport: false,
        crm: false,
        "audit-trail": false,
        covers: true,
        forms: true,
        profile: true,
        settings: false,
      });
      setActions({
        canCreateDocuments: true,
        canEditDocuments: true,
        canDeleteDocuments: false,
        canViewTransactions: false,
        canInputIncome: false,
        canInputExpenses: false,
        canEditTransactions: false,
        canDeleteTransactions: false,
        canViewInventory: true,
        canInputInventory: false,
        canManageWarehouses: false,
        canViewFleet: false,
        canDispatchVehicles: false,
        canRecordMaintenance: false,
      });
    } else if (presetKey === "viewer" || presetKey === "user2") {
      // Viewer / Auditor: Read-only access to selected modules
      setTabs({
        dashboard: true,
        pow: true,
        opportunities: true,
        "project-profile": true,
        vault: true,
        bids: true,
        payments: true,
        ledger: false,
        inventory: true,
        transport: true,
        crm: false,
        "audit-trail": true,
        covers: false,
        forms: false,
        profile: true,
        settings: false,
      });
      setActions({
        canCreateDocuments: false,
        canEditDocuments: false,
        canDeleteDocuments: false,
        canViewTransactions: true,
        canInputIncome: false,
        canInputExpenses: false,
        canEditTransactions: false,
        canDeleteTransactions: false,
        canViewInventory: true,
        canInputInventory: false,
        canManageWarehouses: false,
        canViewFleet: true,
        canDispatchVehicles: false,
        canRecordMaintenance: false,
      });
    } else if (presetKey === "user3") {
      // User 3: Restrict which icons they can see and access
      setTabs({
        dashboard: false,
        pow: true,
        opportunities: false,
        "project-profile": true,
        vault: false,
        bids: false,
        payments: false,
        ledger: false,
        inventory: true,
        transport: false,
        crm: false,
        "audit-trail": false,
        covers: false,
        forms: false,
        profile: false,
        settings: false,
      });
      setActions({
        canCreateDocuments: false,
        canEditDocuments: false,
        canDeleteDocuments: false,
        canViewTransactions: false,
        canInputIncome: false,
        canInputExpenses: false,
        canEditTransactions: false,
        canDeleteTransactions: false,
        canViewInventory: true,
        canInputInventory: false,
        canManageWarehouses: false,
        canViewFleet: false,
        canDispatchVehicles: false,
        canRecordMaintenance: false,
      });
    } else if (presetKey === "user4") {
      // User 4: Can input expenses / inventory but CANNOT input income
      setTabs({
        dashboard: true,
        pow: true,
        opportunities: true,
        "project-profile": true,
        vault: true,
        bids: false,
        payments: false,
        ledger: true,
        inventory: true,
        transport: true,
        crm: false,
        "audit-trail": false,
        covers: false,
        forms: false,
        profile: true,
        settings: false,
      });
      setActions({
        canCreateDocuments: true,
        canEditDocuments: true,
        canDeleteDocuments: false,
        canViewTransactions: true,
        canInputIncome: false, // NO INCOME
        canInputExpenses: true, // EXPENSES ALLOWED
        canEditTransactions: true,
        canDeleteTransactions: false,
        canViewInventory: true,
        canInputInventory: true,
        canManageWarehouses: true,
        canViewFleet: true,
        canDispatchVehicles: true,
        canRecordMaintenance: true,
      });
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({ tabs, actions }, selectedRole);
  };

  const visibleTabsCount = Object.values(tabs).filter(Boolean).length;

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-fadeIn">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl p-6 space-y-6 my-auto max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-800 pb-4 shrink-0">
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center font-bold text-white shadow-lg shrink-0"
              style={{ backgroundColor: brandColor }}
            >
              <Sliders className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base font-bold text-white">
                  User Access Control &amp; Granular Permissions
                </h3>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/40 font-bold">
                  {user.fullName}
                </span>
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-400 mt-1 flex-wrap">
                <span>{user.email}</span>
                <span>•</span>
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-300 font-medium">Assigned Role:</span>
                  <select
                    value={selectedRole}
                    onChange={(e) => setSelectedRole(e.target.value as UserRole)}
                    className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-0.5 text-xs text-white font-medium focus:border-blue-500 focus:outline-none cursor-pointer"
                  >
                    <option value="DOCUMENT_PREPARER">Document Preparer</option>
                    <option value="ESTIMATOR">Technical Estimator</option>
                    <option value="BID_MANAGER">Bid Manager</option>
                    <option value="PROJECT_ENGINEER">Project Engineer</option>
                    <option value="FLEET_OFFICER">Fleet &amp; Logistics Officer</option>
                    <option value="ACCOUNTANT">Accountant / Finance</option>
                    <option value="VIEWER">Viewer (Read-Only)</option>
                    <option value="HIGHER_MANAGER">Higher Manager (Approver)</option>
                    <option value="COMPANY_OWNER">Company Owner</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close permissions modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {isSuper && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-center gap-2.5 shrink-0">
            <Info className="w-4 h-4 shrink-0" />
            <span>
              <strong>Super Admin Notice:</strong> This user holds an Executive / Owner role ({getRoleDisplayName(user.role)}) which grants full unrestricted system access.
            </span>
          </div>
        )}

        {/* Scrollable Content Body */}
        <div className="overflow-y-auto pr-1 space-y-6 text-xs flex-1">
          {/* Quick Preset Buttons */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                Quick Preset Templates (1-Click Setup)
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => applyPreset("project_engineer")}
                className="p-2.5 text-left rounded-xl border border-blue-500/40 bg-blue-950/20 hover:bg-blue-950/50 hover:border-blue-500 transition cursor-pointer"
              >
                <div className="font-bold text-blue-300 text-xs">Project Engineer</div>
                <div className="text-[10px] text-slate-400 mt-0.5">POW, Status, Fleet, Inventory &amp; Site Expenses</div>
              </button>
              <button
                type="button"
                onClick={() => applyPreset("fleet_officer")}
                className="p-2.5 text-left rounded-xl border border-cyan-500/40 bg-cyan-950/20 hover:bg-cyan-950/50 hover:border-cyan-500 transition cursor-pointer"
              >
                <div className="font-bold text-cyan-300 text-xs">Fleet &amp; Logistics Officer</div>
                <div className="text-[10px] text-slate-400 mt-0.5">Dispatches, Fuel logs, PMS &amp; Warehouse stock</div>
              </button>
              <button
                type="button"
                onClick={() => applyPreset("accountant")}
                className="p-2.5 text-left rounded-xl border border-emerald-500/40 bg-emerald-950/20 hover:bg-emerald-950/50 hover:border-emerald-500 transition cursor-pointer"
              >
                <div className="font-bold text-emerald-300 text-xs">Accountant / Finance</div>
                <div className="text-[10px] text-slate-400 mt-0.5">Full Ledger, Cheques, Invoices &amp; Payments</div>
              </button>
              <button
                type="button"
                onClick={() => applyPreset("estimator")}
                className="p-2.5 text-left rounded-xl border border-purple-500/40 bg-purple-950/20 hover:bg-purple-950/50 hover:border-purple-500 transition cursor-pointer"
              >
                <div className="font-bold text-purple-300 text-xs">Technical Estimator &amp; Bids</div>
                <div className="text-[10px] text-slate-400 mt-0.5">POW, Bidding Dossiers, Vault &amp; SLCC</div>
              </button>
              <button
                type="button"
                onClick={() => applyPreset("viewer")}
                className="p-2.5 text-left rounded-xl border border-slate-700 bg-slate-900/60 hover:bg-slate-850 hover:border-slate-500 transition cursor-pointer"
              >
                <div className="font-bold text-slate-300 text-xs">Read-Only Viewer</div>
                <div className="text-[10px] text-slate-400 mt-0.5">Inspect allowed modules without write access</div>
              </button>
              <button
                type="button"
                onClick={() => applyPreset("super")}
                className="p-2.5 text-left rounded-xl border border-amber-500/40 bg-amber-950/20 hover:bg-amber-950/50 hover:border-amber-500 transition cursor-pointer"
              >
                <div className="font-bold text-amber-300 text-xs">Full Super Admin</div>
                <div className="text-[10px] text-slate-400 mt-0.5">All {MODULE_TABS.length} modules + all actions unlocked</div>
              </button>
            </div>
          </div>

          {/* Section 1: Navigation Icons & Modules Visibility */}
          <div className="space-y-3 pt-3 border-t border-slate-800">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                  <LayoutDashboard className="w-4 h-4 text-blue-400" />
                  Navigation Icons &amp; Modules Visibility ({visibleTabsCount}/{MODULE_TABS.length} Active)
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Unchecking an icon completely hides it from the sidebar navigation and mobile menu for this user.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={selectAllTabs}
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-semibold text-slate-200 cursor-pointer transition"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={clearAllTabs}
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-semibold text-slate-200 cursor-pointer transition"
                >
                  Clear All
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {MODULE_TABS.map((tabDef) => {
                const Icon = tabDef.icon;
                const isChecked = !!tabs[tabDef.id];
                return (
                  <label
                    key={tabDef.id}
                    onClick={() => toggleTab(tabDef.id)}
                    className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition select-none ${
                      isChecked
                        ? "bg-slate-800/80 border-blue-500/60 shadow-xs"
                        : "bg-slate-950/40 border-slate-800 hover:border-slate-700 opacity-60"
                    }`}
                  >
                    <div className="mt-0.5">
                      {isChecked ? (
                        <CheckSquare className="w-4 h-4 text-blue-400" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-600" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-bold text-white text-xs">
                        <Icon className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                        <span className="truncate">{tabDef.label}</span>
                      </div>
                      <p className="text-[10px] text-slate-400 mt-0.5 leading-snug">
                        {tabDef.description}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Section 2: Document Vault Capabilities */}
          <div className="space-y-3 pt-3 border-t border-slate-800">
            <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
              <FileCheck className="w-4 h-4 text-emerald-400" />
              Document Vault &amp; Legal Forms Capabilities
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <label
                onClick={() => toggleAction("canCreateDocuments")}
                className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition select-none ${
                  actions.canCreateDocuments
                    ? "bg-emerald-950/30 border-emerald-500/50"
                    : "bg-slate-950/40 border-slate-800 opacity-60"
                }`}
              >
                <div className="mt-0.5">
                  {actions.canCreateDocuments ? (
                    <CheckSquare className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-600" />
                  )}
                </div>
                <div>
                  <div className="font-bold text-white text-xs">Create &amp; Upload Documents</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">Upload Class A permits and generate statutory forms</div>
                </div>
              </label>

              <label
                onClick={() => toggleAction("canEditDocuments")}
                className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition select-none ${
                  actions.canEditDocuments
                    ? "bg-emerald-950/30 border-emerald-500/50"
                    : "bg-slate-950/40 border-slate-800 opacity-60"
                }`}
              >
                <div className="mt-0.5">
                  {actions.canEditDocuments ? (
                    <CheckSquare className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-600" />
                  )}
                </div>
                <div>
                  <div className="font-bold text-white text-xs">Edit Document Metadata</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">Modify dates, document numbers, and categories</div>
                </div>
              </label>

              <label
                onClick={() => toggleAction("canDeleteDocuments")}
                className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition select-none ${
                  actions.canDeleteDocuments
                    ? "bg-emerald-950/30 border-emerald-500/50"
                    : "bg-slate-950/40 border-slate-800 opacity-60"
                }`}
              >
                <div className="mt-0.5">
                  {actions.canDeleteDocuments ? (
                    <CheckSquare className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-600" />
                  )}
                </div>
                <div>
                  <div className="font-bold text-white text-xs">Delete Documents</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">Remove files or purge Class A document uploads</div>
                </div>
              </label>
            </div>
          </div>

          {/* Section 3: Financial Ledger & Transaction Controls */}
          <div className="space-y-3 pt-3 border-t border-slate-800">
            <div>
              <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                <BookOpenCheck className="w-4 h-4 text-amber-400" />
                Financial Ledger &amp; Transaction Restrictions
              </h4>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Fine-tune whether user can input income, input expenses, or edit transactions.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {/* Can Input Income */}
              <label
                onClick={() => toggleAction("canInputIncome")}
                className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition select-none ${
                  actions.canInputIncome
                    ? "bg-emerald-950/30 border-emerald-500/60"
                    : "bg-rose-950/20 border-rose-800/40"
                }`}
              >
                <div className="mt-0.5">
                  {actions.canInputIncome ? (
                    <CheckSquare className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Square className="w-4 h-4 text-rose-400" />
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-1.5 font-bold text-white text-xs">
                    <span>Input Income / Cheques</span>
                    {actions.canInputIncome ? (
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 font-mono">ALLOWED</span>
                    ) : (
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-300 font-mono">BLOCKED</span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    Record Cheques Received, Starting Bank Balance, Cash Deposits &amp; Transfers
                  </div>
                </div>
              </label>

              {/* Can Input Expenses */}
              <label
                onClick={() => toggleAction("canInputExpenses")}
                className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition select-none ${
                  actions.canInputExpenses
                    ? "bg-amber-950/30 border-amber-500/60"
                    : "bg-slate-950/40 border-slate-800 opacity-60"
                }`}
              >
                <div className="mt-0.5">
                  {actions.canInputExpenses ? (
                    <CheckSquare className="w-4 h-4 text-amber-400" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-600" />
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-1.5 font-bold text-white text-xs">
                    <span>Input Expenses</span>
                    {actions.canInputExpenses ? (
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 font-mono">ALLOWED</span>
                    ) : (
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-400 font-mono">BLOCKED</span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    Record Project Expenses, Operational Costs, and attach invoices / receipts
                  </div>
                </div>
              </label>

              {/* Can View Transactions */}
              <label
                onClick={() => toggleAction("canViewTransactions")}
                className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition select-none ${
                  actions.canViewTransactions
                    ? "bg-blue-950/30 border-blue-500/50"
                    : "bg-slate-950/40 border-slate-800 opacity-60"
                }`}
              >
                <div className="mt-0.5">
                  {actions.canViewTransactions ? (
                    <CheckSquare className="w-4 h-4 text-blue-400" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-600" />
                  )}
                </div>
                <div>
                  <div className="font-bold text-white text-xs">View Transactions &amp; Reports</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">Access general ledger register and BIR 2550Q summary</div>
                </div>
              </label>

              {/* Can Edit Transactions */}
              <label
                onClick={() => toggleAction("canEditTransactions")}
                className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition select-none ${
                  actions.canEditTransactions
                    ? "bg-blue-950/30 border-blue-500/50"
                    : "bg-slate-950/40 border-slate-800 opacity-60"
                }`}
              >
                <div className="mt-0.5">
                  {actions.canEditTransactions ? (
                    <CheckSquare className="w-4 h-4 text-blue-400" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-600" />
                  )}
                </div>
                <div>
                  <div className="font-bold text-white text-xs">Edit Transactions</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">Correct vouchers, amounts, line items, and cheque clearing</div>
                </div>
              </label>

              {/* Can Delete / Void Transactions */}
              <label
                onClick={() => toggleAction("canDeleteTransactions")}
                className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition select-none ${
                  actions.canDeleteTransactions
                    ? "bg-rose-950/30 border-rose-500/50"
                    : "bg-slate-950/40 border-slate-800 opacity-60"
                }`}
              >
                <div className="mt-0.5">
                  {actions.canDeleteTransactions ? (
                    <CheckSquare className="w-4 h-4 text-rose-400" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-600" />
                  )}
                </div>
                <div>
                  <div className="font-bold text-white text-xs">Void Transactions</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">Void cheques or expenses with audit trail explanation</div>
                </div>
              </label>
            </div>
          </div>

          {/* Section 4: Inventory & Warehouse Assets */}
          <div className="space-y-3 pt-3 border-t border-slate-800">
            <div>
              <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                <Boxes className="w-4 h-4 text-indigo-400" />
                Inventory &amp; Warehouse Asset Permissions
              </h4>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Control adding equipment, tagging expenses to inventory, and warehouse site transfers.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <label
                onClick={() => toggleAction("canViewInventory")}
                className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition select-none ${
                  actions.canViewInventory
                    ? "bg-indigo-950/30 border-indigo-500/50"
                    : "bg-slate-950/40 border-slate-800 opacity-60"
                }`}
              >
                <div className="mt-0.5">
                  {actions.canViewInventory ? (
                    <CheckSquare className="w-4 h-4 text-indigo-400" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-600" />
                  )}
                </div>
                <div>
                  <div className="font-bold text-white text-xs">View Inventory Stock</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">Inspect equipment serials, warehouse counts, and COGS</div>
                </div>
              </label>

              <label
                onClick={() => toggleAction("canInputInventory")}
                className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition select-none ${
                  actions.canInputInventory
                    ? "bg-indigo-950/30 border-indigo-500/50"
                    : "bg-slate-950/40 border-slate-800 opacity-60"
                }`}
              >
                <div className="mt-0.5">
                  {actions.canInputInventory ? (
                    <CheckSquare className="w-4 h-4 text-indigo-400" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-600" />
                  )}
                </div>
                <div>
                  <div className="font-bold text-white text-xs">Add &amp; Edit Inventory Items</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">Create stock items, edit MAC/serial numbers, upload photos</div>
                </div>
              </label>

              <label
                onClick={() => toggleAction("canManageWarehouses")}
                className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition select-none ${
                  actions.canManageWarehouses
                    ? "bg-indigo-950/30 border-indigo-500/50"
                    : "bg-slate-950/40 border-slate-800 opacity-60"
                }`}
              >
                <div className="mt-0.5">
                  {actions.canManageWarehouses ? (
                    <CheckSquare className="w-4 h-4 text-indigo-400" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-600" />
                  )}
                </div>
                <div>
                  <div className="font-bold text-white text-xs">Manage Warehouses &amp; Dispatch</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">Add warehouses, dispatch items to projects, return surplus</div>
                </div>
              </label>
            </div>
          </div>

          {/* Section 5: Fleet & Transportation Operations */}
          <div className="space-y-3 pt-3 border-t border-slate-800">
            <div>
              <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                <Truck className="w-4 h-4 text-cyan-400" />
                Fleet &amp; Transportation Operations
              </h4>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Vehicle roster, driver dispatch, odometer log verification, fuel entries, and PMS repair tagging to projects.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <label
                onClick={() => toggleAction("canViewFleet")}
                className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition select-none ${
                  actions.canViewFleet
                    ? "bg-cyan-950/30 border-cyan-500/50"
                    : "bg-slate-950/40 border-slate-800 opacity-60"
                }`}
              >
                <div className="mt-0.5">
                  {actions.canViewFleet ? (
                    <CheckSquare className="w-4 h-4 text-cyan-400" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-600" />
                  )}
                </div>
                <div>
                  <div className="font-bold text-white text-xs">View Fleet &amp; Vehicles</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">Access vehicle specs, driver logs, fuel consumption, and PMS records</div>
                </div>
              </label>

              <label
                onClick={() => toggleAction("canDispatchVehicles")}
                className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition select-none ${
                  actions.canDispatchVehicles
                    ? "bg-cyan-950/30 border-cyan-500/50"
                    : "bg-slate-950/40 border-slate-800 opacity-60"
                }`}
              >
                <div className="mt-0.5">
                  {actions.canDispatchVehicles ? (
                    <CheckSquare className="w-4 h-4 text-cyan-400" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-600" />
                  )}
                </div>
                <div>
                  <div className="font-bold text-white text-xs">Dispatch &amp; Trip Logs</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">Check out vehicles, assign drivers, record start/end odometer, purpose &amp; routes</div>
                </div>
              </label>

              <label
                onClick={() => toggleAction("canRecordMaintenance")}
                className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition select-none ${
                  actions.canRecordMaintenance
                    ? "bg-cyan-950/30 border-cyan-500/50"
                    : "bg-slate-950/40 border-slate-800 opacity-60"
                }`}
              >
                <div className="mt-0.5">
                  {actions.canRecordMaintenance ? (
                    <CheckSquare className="w-4 h-4 text-cyan-400" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-600" />
                  )}
                </div>
                <div>
                  <div className="font-bold text-white text-xs">Record PMS &amp; Repairs</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">Log replaced parts, current odometer, upload receipts &amp; charge directly to project</div>
                </div>
              </label>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="pt-4 border-t border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="text-[11px] text-slate-400 font-mono">
            {visibleTabsCount} / {MODULE_TABS.length} Modules • Income:{" "}
            <span className={actions.canInputIncome ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
              {actions.canInputIncome ? "Permitted" : "Blocked"}
            </span>{" "}
            • Expenses:{" "}
            <span className={actions.canInputExpenses ? "text-amber-400 font-bold" : "text-slate-400"}>
              {actions.canInputExpenses ? "Permitted" : "Blocked"}
            </span>{" "}
            • Fleet:{" "}
            <span className={actions.canDispatchVehicles ? "text-cyan-400 font-bold" : "text-slate-400"}>
              {actions.canDispatchVehicles ? "Dispatch" : "View"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-slate-400 hover:text-white transition cursor-pointer text-xs"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 transition shadow-lg shadow-blue-500/25 cursor-pointer flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Apply &amp; Save Permissions</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
