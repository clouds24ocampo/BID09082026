import React, { useEffect, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import {
  User,
  UserRole,
  UserPermissions,
  UserTabPermissions,
  UserActionPermissions,
  isApproverRole,
  getRoleDisplayName,
  getUserPermissions,
  getDefaultPermissionsForRole,
  isSuperAdminRole,
} from "../../types";
import {
  Building2,
  Palette,
  Award,
  Save,
  CheckCircle2,
  Users,
  UserPlus,
  Trash2,
  KeyRound,
  AlertCircle,
  Sliders,
  ShieldCheck,
  Eye,
  Truck,
  ChevronDown,
  ChevronUp,
  CheckSquare,
  Square,
  Sparkles,
} from "lucide-react";

import { SyncPanel } from '../sync/SyncPanel';
import { getCompressionLevel, setCompressionLevel, type CompressionLevel } from '../../utils/fileCompression';
import { UserPermissionsModal } from './UserPermissionsModal';

const COMPRESSION_CHOICES: { value: CompressionLevel; label: string; hint: string }[] = [
  { value: 'maximum', label: 'Maximum (Default - High Density & Clean Quality)', hint: 'Optimizes images (1600 px long edge) and scanned PDFs (150 DPI) to achieve maximum storage savings without degrading visual clarity, signatures, or legal readability.' },
  { value: 'standard', label: 'Standard', hint: 'Photos up to 2000 px at high quality; scanned PDFs at 150 DPI.' },
  { value: 'off', label: 'Off', hint: 'Store every file exactly as uploaded without compression.' },
];
const PRESET_COLORS = [
  { name: "Navy Blue", hex: "#1e40af" },
  { name: "Emerald Green", hex: "#059669" },
  { name: "Royal Purple", hex: "#7c3aed" },
  { name: "Crimson Red", hex: "#dc2626" },
  { name: "Slate Teal", hex: "#0d9488" },
  { name: "Deep Amber", hex: "#d97706" },
];

export const TenantSettingsView: React.FC = () => {
  const {
    currentTenant,
    currentUser,
    users,
    createTeamUser,
    deleteTeamUser,
    updateUserPermissions,
    updateUserRoleAndPermissions,
    resetUserPassword,
    updateTenantSettings,
    deleteCompany,
  } = useAuth();

  // Team Accounts & User Management States
  const [showAddUserModal, setShowAddUserModal] = useState(false);

  useEffect(() => {
    if (!showAddUserModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowAddUserModal(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showAddUserModal]);
  const [newUserName, setNewUserName] = useState("");
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserRole, setNewUserRole] = useState<UserRole>("ESTIMATOR");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserTabs, setNewUserTabs] = useState<UserTabPermissions>(() => getDefaultPermissionsForRole("ESTIMATOR").tabs);
  const [newUserActions, setNewUserActions] = useState<UserActionPermissions>(() => getDefaultPermissionsForRole("ESTIMATOR").actions);
  const [showCustomPerms, setShowCustomPerms] = useState(false);
  const [editingPermissionsUser, setEditingPermissionsUser] = useState<User | null>(null);
  const [userMsg, setUserMsg] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const tenantUsers = users;

  const [companyName, setCompanyName] = useState(
    currentTenant?.companyName || "",
  );
  const [brandCode, setBrandCode] = useState(currentTenant?.brandCode || "");
  const [brandColor, setBrandColor] = useState(
    currentTenant?.brandColor || "#1e40af",
  );
  const [tin, setTin] = useState(currentTenant?.tin || "");
  const [secDtiRegNo, setSecDtiRegNo] = useState(
    currentTenant?.secDtiRegNo || "",
  );
  const [pcabLicenseNo, setPcabLicenseNo] = useState(
    currentTenant?.pcabLicenseNo || "",
  );
  const [pcabCategory, setPcabCategory] = useState(
    currentTenant?.pcabCategory || "",
  );
  const [philgepsPlatinumNo, setPhilgepsPlatinumNo] = useState(
    currentTenant?.philgepsPlatinumNo || "",
  );
  const [address, setAddress] = useState(currentTenant?.address || "");

  const [signatoryName, setSignatoryName] = useState(
    currentTenant?.authorizedSignatory?.name || "",
  );
  const [signatoryTitle, setSignatoryTitle] = useState(
    currentTenant?.authorizedSignatory?.title || "",
  );

  const [isSaved, setIsSaved] = useState(false);
  const [compression, setCompression] = useState<CompressionLevel>(() => getCompressionLevel(currentTenant?.id));

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    updateTenantSettings({
      companyName,
      brandCode: brandCode.toUpperCase(),
      brandColor,
      tin,
      secDtiRegNo,
      pcabLicenseNo,
      pcabCategory,
      philgepsPlatinumNo,
      address,
      authorizedSignatory: {
        name: signatoryName,
        title: signatoryTitle,
        tin: tin,
      },
    });

    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 2500);
  };

  return (
    <div className="space-y-6 animate-fadeIn max-w-4xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span
              className="w-3 h-3 shrink-0 rounded-full"
              style={{ backgroundColor: brandColor }}
            />
            <h1 className="text-2xl font-bold text-white">
              White-Label Tenant Engine Settings
            </h1>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Zero-hardcoding configuration file (`tenant.config.json`
            equivalent). Updating values re-skins the entire BIDOCS platform
            instantly.
          </p>
        </div>

        {isSaved && (
          <div className="px-3 py-1.5 rounded-lg bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 text-xs font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            <span>Tenant Settings Saved & Re-skinned!</span>
          </div>
        )}
      </div>

      <SyncPanel />

      <div className="glass-panel p-6 rounded-2xl border border-slate-800 space-y-3" data-testid="compression-settings">
        <div>
          <h3 className="text-xs font-bold text-slate-200 uppercase tracking-wider">Compress uploaded files</h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Photos and scanned PDFs are shrunk when uploaded to save storage. PDFs with real text, signed or encrypted PDFs are never re-rendered. Applies to new uploads only.
          </p>
        </div>
        <select
          aria-label="Compress uploaded files"
          value={compression}
          onChange={(e) => {
            const v = e.target.value as CompressionLevel;
            setCompression(v);
            if (currentTenant?.id) setCompressionLevel(currentTenant.id, v);
          }}
          className="w-full sm:w-72 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none cursor-pointer"
        >
          {COMPRESSION_CHOICES.map((c) => (
            <option key={c.value} value={c.value}>{c.label}</option>
          ))}
        </select>
        <p className="text-[11px] text-slate-500">{COMPRESSION_CHOICES.find((c) => c.value === compression)?.hint}</p>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Brand Identity & Palette */}
        <div className="glass-panel p-6 rounded-2xl border border-slate-800 space-y-4">
          <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <Palette className="w-4 h-4 text-purple-400" />
            White-Label Brand Identity & Theme Color
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Legal Company Business Name
              </label>
              <input
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                required
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Brand Code
              </label>
              <input
                type="text"
                value={brandCode}
                onChange={(e) => setBrandCode(e.target.value)}
                required
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-2">
              Primary Brand Theme Color
            </label>
            <div className="flex flex-wrap items-center gap-3">
              {PRESET_COLORS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  onClick={() => setBrandColor(c.hex)}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                    brandColor === c.hex
                      ? "border-white bg-slate-800 text-white shadow"
                      : "border-slate-800 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <span
                    className="w-3.5 h-3.5 shrink-0 rounded-full"
                    style={{ backgroundColor: c.hex }}
                  />
                  <span>{c.name}</span>
                </button>
              ))}

              <div className="flex items-center gap-2 ml-auto">
                <span className="text-xs text-slate-400 font-mono">
                  {brandColor}
                </span>
                <input
                  type="color"
                  value={brandColor}
                  onChange={(e) => setBrandColor(e.target.value)}
                  className="w-8 h-8 rounded border-0 bg-transparent cursor-pointer"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Corporate Legal & Registration Identifiers */}
        <div className="glass-panel p-6 rounded-2xl border border-slate-800 space-y-4">
          <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <Building2 className="w-4 h-4 text-emerald-400" />
            Corporate Legal & Registration Credentials
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Tax Identification No. (TIN)
              </label>
              <input
                type="text"
                value={tin}
                onChange={(e) => setTin(e.target.value)}
                required
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                SEC / DTI Registration No.
              </label>
              <input
                type="text"
                value={secDtiRegNo}
                onChange={(e) => setSecDtiRegNo(e.target.value)}
                required
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                PCAB License No.
              </label>
              <input
                type="text"
                value={pcabLicenseNo}
                onChange={(e) => setPcabLicenseNo(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                PCAB Category
              </label>
              <input
                type="text"
                value={pcabCategory}
                onChange={(e) => setPcabCategory(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                PhilGEPS / mGEPS Platinum No.
              </label>
              <input
                type="text"
                value={philgepsPlatinumNo}
                onChange={(e) => setPhilgepsPlatinumNo(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Official Business Address
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            />
          </div>
        </div>

        {/* Authorized Signatory Details */}
        <div className="glass-panel p-6 rounded-2xl border border-slate-800 space-y-4">
          <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <Award className="w-4 h-4 text-amber-400" />
            Authorized Managing Officer (AMO) for GPPB Forms
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Signatory Full Name
              </label>
              <input
                type="text"
                value={signatoryName}
                onChange={(e) => setSignatoryName(e.target.value)}
                required
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Official Title
              </label>
              <input
                type="text"
                value={signatoryTitle}
                onChange={(e) => setSignatoryTitle(e.target.value)}
                required
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
              />
            </div>
          </div>
        </div>

        {/* Save Button */}
        <div className="flex items-center justify-end">
          <button
            type="submit"
            className="px-6 py-2.5 rounded-xl text-xs font-bold text-white shadow-xl transition flex items-center gap-2"
            style={{ backgroundColor: brandColor }}
          >
            <Save className="w-4 h-4" />
            <span>Save & Update Tenant Configuration</span>
          </button>
        </div>
      </form>

      {/* TEAM ACCOUNTS & ROLE-BASED APPROVAL CONTROLS */}
      <div className="glass-panel p-6 rounded-2xl border border-slate-800 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-500/20 text-blue-400 flex items-center justify-center font-bold border border-blue-500/30">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
                <span>Team Accounts &amp; Role-Based Approval Controls</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30 font-semibold">
                  Dual-Approval Active
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Estimator &amp; Staff accounts can prepare POW, Quotation, and
                Bidding Documents. Company Owner or Higher Manager approval is
                mandatory before official printing.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              if (!isApproverRole(currentUser?.role)) {
                setUserMsg({
                  type: "error",
                  text: "Only an approver can create team accounts.",
                });
                return;
              }
              setShowAddUserModal(true);
              setUserMsg(null);
            }}
            disabled={!isApproverRole(currentUser?.role)}
            className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 transition shadow-lg shadow-blue-500/20 flex items-center gap-2 cursor-pointer shrink-0"
          >
            <UserPlus className="w-4 h-4" />
            <span>+ Create Team Member Account</span>
          </button>
        </div>

        {userMsg && (
          <div
            className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
              userMsg.type === "success"
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : "bg-red-500/10 border-red-500/30 text-red-300"
            }`}
          >
            {userMsg.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{userMsg.text}</span>
          </div>
        )}

        {/* Existing Accounts Table */}
        <div className="space-y-3">
          <div className="text-xs font-semibold text-slate-400 uppercase font-mono">
            Registered Accounts for {currentTenant?.companyName} (
            {tenantUsers.length})
          </div>

          <div className="grid grid-cols-1 gap-3">
            {tenantUsers.map((u) => {
              const isCurrent = currentUser?.id === u.id;
              const isApprover = isApproverRole(u.role);

              return (
                <div
                  key={u.id}
                  className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition ${
                    isCurrent
                      ? "bg-blue-950/30 border-blue-500/50 shadow-md shadow-blue-950/50"
                      : "bg-slate-900/60 border-slate-800 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center font-black text-white text-sm shadow-md shrink-0"
                      style={{ backgroundColor: brandColor }}
                    >
                      {u.fullName.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-white text-sm">
                          {u.fullName}
                        </span>
                        {isCurrent && (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/40 font-bold">
                            Active Session (You)
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold border ${
                            isApprover
                              ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                              : "bg-amber-500/20 text-amber-300 border-amber-500/30"
                          }`}
                        >
                          {getRoleDisplayName(u.role)}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-slate-400 font-mono mt-0.5">
                        <span>{u.email}</span>
                        <span>•</span>
                        <span>
                          {isApprover
                            ? "Authority: Review, Approve & Authorize Print"
                            : "Authority: Create & Draft (Needs Approval)"}
                        </span>
                      </div>

                      {/* Granular Permission Badges */}
                      {(() => {
                        const p = getUserPermissions(u);
                        const visibleTabs = Object.values(p.tabs).filter(Boolean).length;
                        return (
                          <div className="flex items-center gap-1.5 flex-wrap mt-2">
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                              👁️ {visibleTabs}/16 Modules
                            </span>
                            {p.actions.canCreateDocuments ? (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/30">
                                Docs: Create
                              </span>
                            ) : (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">
                                Docs: View Only
                              </span>
                            )}
                            {p.actions.canInputIncome ? (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">
                                Income: Allowed
                              </span>
                            ) : (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 font-bold">
                                Income: Blocked
                              </span>
                            )}
                            {p.actions.canInputExpenses ? (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/30">
                                Expenses: Allowed
                              </span>
                            ) : (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">
                                Expenses: Blocked
                              </span>
                            )}
                            {p.actions.canDispatchVehicles ? (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-semibold">
                                Fleet: Dispatch &amp; PMS
                              </span>
                            ) : p.tabs.transport ? (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                                Fleet: View
                              </span>
                            ) : (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 text-slate-500 border border-slate-800">
                                Fleet: Blocked
                              </span>
                            )}
                            {p.actions.canInputInventory ? (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-300 border border-indigo-500/30">
                                Inventory: Full
                              </span>
                            ) : (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">
                                Inventory: View
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
                    {!isCurrent && isApproverRole(currentUser?.role) && (
                      <button
                        type="button"
                        onClick={() => setEditingPermissionsUser(u)}
                        className="px-3 py-1.5 rounded-lg bg-indigo-950/80 hover:bg-indigo-900 text-indigo-300 text-xs font-semibold flex items-center gap-1.5 border border-indigo-700/60 transition cursor-pointer"
                        title={`Customize access control & module permissions for ${u.fullName}`}
                      >
                        <Sliders className="w-3.5 h-3.5 text-indigo-400" />
                        <span>Access &amp; Permissions</span>
                      </button>
                    )}
                    {!isCurrent && isApproverRole(currentUser?.role) && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (!window.confirm(`Issue a new temporary password for "${u.fullName}"? Their current password stops working.`)) return;
                          const res = await resetUserPassword(u.id);
                          if (res.success) {
                            window.prompt(
                              `Temporary password for ${u.email} (shown once - copy it now and share it securely). They must change it at next login:`,
                              res.tempPassword,
                            );
                            setUserMsg({ type: "success", text: `Temporary password issued for ${u.fullName}.` });
                          } else {
                            setUserMsg({ type: "error", text: res.error || "Could not reset password." });
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 border border-slate-700 transition cursor-pointer"
                        title={`Issue a temporary password for ${u.fullName}`}
                      >
                        <KeyRound className="w-3.5 h-3.5 text-blue-400" />
                        <span>Reset Password</span>
                      </button>
                    )}

                    {!isCurrent && (
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            window.confirm(
                              `Delete user account "${u.fullName}" (${u.email})?`,
                            )
                          ) {
                            const removed = deleteTeamUser(u.id);
                            setUserMsg(
                              removed
                                ? { type: "success", text: `Account "${u.fullName}" removed successfully.` }
                                : { type: "error", text: "You are not permitted to remove that account." },
                            );
                          }
                        }}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-red-600/30 text-slate-400 hover:text-red-300 border border-slate-700 transition cursor-pointer"
                        title="Delete User Account"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* CUSTOMIZE USER PERMISSIONS MODAL */}
      {editingPermissionsUser && (
        <UserPermissionsModal
          user={editingPermissionsUser}
          brandColor={brandColor}
          onClose={() => setEditingPermissionsUser(null)}
          onSave={(newPermissions, newRole) => {
            let ok = false;
            if (newRole && newRole !== editingPermissionsUser.role) {
              ok = updateUserRoleAndPermissions(editingPermissionsUser.id, newRole, newPermissions);
            } else {
              ok = updateUserPermissions(editingPermissionsUser.id, newPermissions);
            }
            if (ok) {
              setUserMsg({
                type: "success",
                text: `Permissions updated successfully for "${editingPermissionsUser.fullName}"!`,
              });
            } else {
              setUserMsg({
                type: "error",
                text: `Failed to update permissions for "${editingPermissionsUser.fullName}".`,
              });
            }
            setEditingPermissionsUser(null);
          }}
        />
      )}
      {showAddUserModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl p-6 space-y-5 my-auto max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-blue-500/20 text-blue-400 border border-blue-500/30">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">
                    Create New Team Account &amp; Access Controls
                  </h3>
                  <p className="text-xs text-slate-400">
                    For {currentTenant?.companyName} • Configure exactly what this user can see and do
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAddUserModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer transition"
              >
                ✕
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const res = await createTeamUser({
                  fullName: newUserName,
                  email: newUserEmail,
                  role: newUserRole,
                  password: newUserPassword,
                  permissions: {
                    tabs: newUserTabs,
                    actions: newUserActions,
                  },
                });
                if (res.success) {
                  setUserMsg({
                    type: "success",
                    text: `Account created for "${newUserName}" as ${getRoleDisplayName(newUserRole)} with custom access! They must change initial password at first login.`,
                  });
                  setShowAddUserModal(false);
                  setNewUserName("");
                  setNewUserEmail("");
                  setNewUserPassword("");
                  setShowCustomPerms(false);
                } else {
                  alert(res.error || "Failed to create user account.");
                }
              }}
              className="space-y-4 text-xs overflow-y-auto pr-1 flex-1"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Full Name (Engineer / Officer / Staff) *
                  </label>
                  <input
                    type="text"
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    placeholder="e.g. Engr. Dexter S. Tan"
                    required
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">
                    Work Email Address *
                  </label>
                  <input
                    type="email"
                    value={newUserEmail}
                    onChange={(e) => setNewUserEmail(e.target.value)}
                    placeholder="e.g. engineer@company.ph"
                    required
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Assigned Operational Role &amp; Permission Scope *
                </label>
                <select
                  value={newUserRole}
                  onChange={(e) => {
                    const r = e.target.value as UserRole;
                    setNewUserRole(r);
                    const def = getDefaultPermissionsForRole(r);
                    setNewUserTabs(def.tabs);
                    setNewUserActions(def.actions);
                  }}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white focus:border-blue-500 focus:outline-none cursor-pointer"
                >
                  <option value="DOCUMENT_PREPARER">
                    📝 Document Preparer (Drafts POW / Quotations / Bid Docs)
                  </option>
                  <option value="ESTIMATOR">
                    🛠️ Technical Estimator (POW, Pricing Spreadsheets &amp; Bids)
                  </option>
                  <option value="BID_MANAGER">
                    📋 Bid Manager (Bidding Dossiers &amp; Legal Vault)
                  </option>
                  <option value="PROJECT_ENGINEER">
                    🏗️ Project Engineer (Project Sites, Fleet &amp; Inventory; Site Expenses)
                  </option>
                  <option value="FLEET_OFFICER">
                    🚚 Fleet &amp; Logistics Officer (Vehicles, Fuel, PMS Repairs &amp; Warehouse)
                  </option>
                  <option value="ACCOUNTANT">
                    📒 Accountant / Finance (Full Income &amp; Expenses, Cheques &amp; Payments)
                  </option>
                  <option value="VIEWER">
                    👁️ Viewer (Read-Only Auditor Across Selected Modules)
                  </option>
                  {currentUser?.role !== "HIGHER_MANAGER" && (
                    <>
                      <option value="HIGHER_MANAGER">
                        💼 Higher Manager (Approver: Authorizes Official Printing)
                      </option>
                      <option value="COMPANY_OWNER">
                        👑 Company Owner (Executive Approver &amp; Signing Authority)
                      </option>
                    </>
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Initial Password
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  value={newUserPassword}
                  onChange={(e) => setNewUserPassword(e.target.value)}
                  placeholder="Min 8 characters, letters and numbers"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono focus:border-blue-500 focus:outline-none"
                />
                <span className="text-[10px] text-slate-500 mt-0.5 block">
                  Temporary: the user must change it at first login.
                </span>
              </div>

              {/* Quick Preset Buttons */}
              <div className="pt-2">
                <div className="text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5 mb-2">
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  <span>Role Access Presets (Click to Auto-Configure Permissions):</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setNewUserRole("PROJECT_ENGINEER");
                      const p = getDefaultPermissionsForRole("PROJECT_ENGINEER");
                      setNewUserTabs(p.tabs);
                      setNewUserActions(p.actions);
                    }}
                    className="p-2 text-left rounded-lg border border-blue-500/40 bg-blue-950/20 hover:bg-blue-950/50 text-[11px] font-semibold text-blue-300 cursor-pointer"
                  >
                    🏗️ Project Engineer
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewUserRole("FLEET_OFFICER");
                      const p = getDefaultPermissionsForRole("FLEET_OFFICER");
                      setNewUserTabs(p.tabs);
                      setNewUserActions(p.actions);
                    }}
                    className="p-2 text-left rounded-lg border border-cyan-500/40 bg-cyan-950/20 hover:bg-cyan-950/50 text-[11px] font-semibold text-cyan-300 cursor-pointer"
                  >
                    🚚 Fleet Officer
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewUserRole("ACCOUNTANT");
                      const p = getDefaultPermissionsForRole("ACCOUNTANT");
                      setNewUserTabs(p.tabs);
                      setNewUserActions(p.actions);
                    }}
                    className="p-2 text-left rounded-lg border border-emerald-500/40 bg-emerald-950/20 hover:bg-emerald-950/50 text-[11px] font-semibold text-emerald-300 cursor-pointer"
                  >
                    📒 Accountant / Finance
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewUserRole("ESTIMATOR");
                      const p = getDefaultPermissionsForRole("ESTIMATOR");
                      setNewUserTabs(p.tabs);
                      setNewUserActions(p.actions);
                    }}
                    className="p-2 text-left rounded-lg border border-purple-500/40 bg-purple-950/20 hover:bg-purple-950/50 text-[11px] font-semibold text-purple-300 cursor-pointer"
                  >
                    🛠️ Estimator &amp; Bids
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewUserRole("VIEWER");
                      const p = getDefaultPermissionsForRole("VIEWER");
                      setNewUserTabs(p.tabs);
                      setNewUserActions(p.actions);
                    }}
                    className="p-2 text-left rounded-lg border border-slate-700 bg-slate-800/40 hover:bg-slate-800 text-[11px] font-semibold text-slate-300 cursor-pointer"
                  >
                    👁️ Read-Only Viewer
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewUserRole("COMPANY_OWNER");
                      const p = getDefaultPermissionsForRole("COMPANY_OWNER");
                      setNewUserTabs(p.tabs);
                      setNewUserActions(p.actions);
                    }}
                    className="p-2 text-left rounded-lg border border-amber-500/40 bg-amber-950/20 hover:bg-amber-950/50 text-[11px] font-semibold text-amber-300 cursor-pointer"
                  >
                    👑 Full Admin
                  </button>
                </div>
              </div>

              {/* Granular Module Access & Permissions Checklist */}
              <div className="pt-3 border-t border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setShowCustomPerms(!showCustomPerms)}
                    className="text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer hover:text-blue-400 transition"
                  >
                    <Sliders className="w-3.5 h-3.5 text-blue-400" />
                    <span>Customize Specific Module &amp; Action Access</span>
                    {showCustomPerms ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>

                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                      {Object.values(newUserTabs).filter(Boolean).length}/16 Modules Visible
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const allOn: UserTabPermissions = {
                          dashboard: true, pow: true, opportunities: true, "project-profile": true,
                          vault: true, bids: true, payments: true, ledger: true, inventory: true,
                          transport: true, crm: true, "audit-trail": true, covers: true, forms: true,
                          profile: true, settings: true,
                        };
                        setNewUserTabs(allOn);
                      }}
                      className="text-[10px] text-blue-400 hover:underline cursor-pointer"
                    >
                      Select All
                    </button>
                    <span className="text-slate-600">•</span>
                    <button
                      type="button"
                      onClick={() => {
                        const allOff: UserTabPermissions = {
                          dashboard: false, pow: false, opportunities: false, "project-profile": false,
                          vault: false, bids: false, payments: false, ledger: false, inventory: false,
                          transport: false, crm: false, "audit-trail": false, covers: false, forms: false,
                          profile: false, settings: false,
                        };
                        setNewUserTabs(allOff);
                      }}
                      className="text-[10px] text-slate-400 hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                {showCustomPerms && (
                  <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-4">
                    {/* Navigation Tabs Checkboxes */}
                    <div>
                      <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">
                        Sidebar Navigation Modules:
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {[
                          { id: "dashboard", label: "Dashboard" },
                          { id: "pow", label: "POW / Estimates" },
                          { id: "opportunities", label: "Opp Finder" },
                          { id: "project-profile", label: "Project Status" },
                          { id: "vault", label: "Doc Vault" },
                          { id: "bids", label: "Bid Packages" },
                          { id: "payments", label: "Payments" },
                          { id: "ledger", label: "Income & Expenses" },
                          { id: "inventory", label: "Inventory Stock" },
                          { id: "transport", label: "Transportation & Fleet" },
                          { id: "crm", label: "CRM & Leads" },
                          { id: "audit-trail", label: "Audit Trail" },
                          { id: "covers", label: "Covers & Labels" },
                          { id: "forms", label: "Notarized Forms" },
                          { id: "profile", label: "Company Profile" },
                          { id: "settings", label: "Tenant Settings" },
                        ].map((m) => {
                          const isChecked = !!newUserTabs[m.id as keyof UserTabPermissions];
                          return (
                            <label
                              key={m.id}
                              onClick={() =>
                                setNewUserTabs((prev) => ({
                                  ...prev,
                                  [m.id]: !prev[m.id as keyof UserTabPermissions],
                                }))
                              }
                              className={`p-2 rounded-lg border flex items-center gap-2 cursor-pointer transition select-none text-[11px] ${
                                isChecked
                                  ? "bg-blue-950/30 border-blue-500/50 text-white"
                                  : "bg-slate-900 border-slate-800 text-slate-500 opacity-60"
                              }`}
                            >
                              {isChecked ? (
                                <CheckSquare className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                              ) : (
                                <Square className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                              )}
                              <span className="truncate">{m.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    {/* Operational Action Permissions */}
                    <div className="pt-3 border-t border-slate-800">
                      <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">
                        Specific Action Permissions:
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label
                          onClick={() =>
                            setNewUserActions((prev) => ({
                              ...prev,
                              canCreateDocuments: !prev.canCreateDocuments,
                            }))
                          }
                          className={`p-2 rounded-lg border flex items-center gap-2 cursor-pointer transition select-none text-[11px] ${
                            newUserActions.canCreateDocuments
                              ? "bg-blue-950/30 border-blue-500/50 text-white"
                              : "bg-slate-900 border-slate-800 text-slate-500"
                          }`}
                        >
                          {newUserActions.canCreateDocuments ? (
                            <CheckSquare className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                          )}
                          <span>Create Documents &amp; POW</span>
                        </label>

                        <label
                          onClick={() =>
                            setNewUserActions((prev) => ({
                              ...prev,
                              canInputIncome: !prev.canInputIncome,
                            }))
                          }
                          className={`p-2 rounded-lg border flex items-center gap-2 cursor-pointer transition select-none text-[11px] ${
                            newUserActions.canInputIncome
                              ? "bg-emerald-950/30 border-emerald-500/50 text-white"
                              : "bg-rose-950/20 border-rose-900/40 text-rose-300"
                          }`}
                        >
                          {newUserActions.canInputIncome ? (
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                          )}
                          <span>Input Income &amp; Cheques ({newUserActions.canInputIncome ? "Allowed" : "Blocked"})</span>
                        </label>

                        <label
                          onClick={() =>
                            setNewUserActions((prev) => ({
                              ...prev,
                              canInputExpenses: !prev.canInputExpenses,
                            }))
                          }
                          className={`p-2 rounded-lg border flex items-center gap-2 cursor-pointer transition select-none text-[11px] ${
                            newUserActions.canInputExpenses
                              ? "bg-amber-950/30 border-amber-500/50 text-white"
                              : "bg-slate-900 border-slate-800 text-slate-500"
                          }`}
                        >
                          {newUserActions.canInputExpenses ? (
                            <CheckSquare className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                          )}
                          <span>Input Expenses &amp; Receipts ({newUserActions.canInputExpenses ? "Allowed" : "Blocked"})</span>
                        </label>

                        <label
                          onClick={() =>
                            setNewUserActions((prev) => ({
                              ...prev,
                              canDispatchVehicles: !prev.canDispatchVehicles,
                            }))
                          }
                          className={`p-2 rounded-lg border flex items-center gap-2 cursor-pointer transition select-none text-[11px] ${
                            newUserActions.canDispatchVehicles
                              ? "bg-cyan-950/30 border-cyan-500/50 text-white"
                              : "bg-slate-900 border-slate-800 text-slate-500"
                          }`}
                        >
                          {newUserActions.canDispatchVehicles ? (
                            <CheckSquare className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                          )}
                          <span>Dispatch Vehicles &amp; Trips</span>
                        </label>

                        <label
                          onClick={() =>
                            setNewUserActions((prev) => ({
                              ...prev,
                              canRecordMaintenance: !prev.canRecordMaintenance,
                            }))
                          }
                          className={`p-2 rounded-lg border flex items-center gap-2 cursor-pointer transition select-none text-[11px] ${
                            newUserActions.canRecordMaintenance
                              ? "bg-cyan-950/30 border-cyan-500/50 text-white"
                              : "bg-slate-900 border-slate-800 text-slate-500"
                          }`}
                        >
                          {newUserActions.canRecordMaintenance ? (
                            <CheckSquare className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                          )}
                          <span>Record Vehicle PMS &amp; Repairs</span>
                        </label>

                        <label
                          onClick={() =>
                            setNewUserActions((prev) => ({
                              ...prev,
                              canInputInventory: !prev.canInputInventory,
                            }))
                          }
                          className={`p-2 rounded-lg border flex items-center gap-2 cursor-pointer transition select-none text-[11px] ${
                            newUserActions.canInputInventory
                              ? "bg-indigo-950/30 border-indigo-500/50 text-white"
                              : "bg-slate-900 border-slate-800 text-slate-500"
                          }`}
                        >
                          {newUserActions.canInputInventory ? (
                            <CheckSquare className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                          )}
                          <span>Input &amp; Edit Inventory Stock</span>
                        </label>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-3 shrink-0">
                <div className="text-[11px] text-slate-400 font-mono">
                  Income:{" "}
                  <span className={newUserActions.canInputIncome ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
                    {newUserActions.canInputIncome ? "Allowed" : "Blocked"}
                  </span>{" "}
                  • Expenses:{" "}
                  <span className={newUserActions.canInputExpenses ? "text-amber-400 font-bold" : "text-slate-400 font-bold"}>
                    {newUserActions.canInputExpenses ? "Allowed" : "Blocked"}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddUserModal(false)}
                    className="px-4 py-2 rounded-xl text-slate-400 hover:text-white transition cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 transition shadow-lg shadow-blue-500/25 cursor-pointer"
                  >
                    Create Account &amp; Grant Access
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete company (approvers only; affects this company, never other companies) */}
      {isApproverRole(currentUser?.role) && (
        <div className="glass-panel p-6 rounded-2xl border border-red-500/20 bg-red-500/5 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-xs font-bold text-red-400 uppercase tracking-wider">
                Delete Company
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Permanently deletes this company, its accounts, projects and uploaded documents. Other companies are not affected.
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                const typed = window.prompt(
                  `Type the company name "${currentTenant?.companyName}" to permanently delete everything:`,
                );
                if (typed !== null && typed.trim() === currentTenant?.companyName) {
                  await deleteCompany();
                  window.location.reload();
                }
              }}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-red-600/80 hover:bg-red-600 text-white shadow transition shrink-0"
            >
              Delete Company &amp; All Data
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
