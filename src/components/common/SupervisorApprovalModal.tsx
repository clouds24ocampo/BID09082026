import React, { useState } from "react";
import {
  ShieldAlert,
  Lock,
  X,
  CheckCircle2,
  AlertTriangle,
  UserCheck,
  KeyRound,
  FileText,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { isSuperAdminRole, isApproverRole, type User, type UserRole } from "../../types";
import { verifyPassword } from "../../utils/passwordSecurity";
import { safeGetJson } from "../../utils/safeStorage";

export interface SupervisorIdentity {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

interface SupervisorApprovalModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  itemDescription: string;
  actionType?: "VOID" | "DELETE";
  onApproved: (supervisor: SupervisorIdentity, reason: string) => Promise<void> | void;
}

export const SupervisorApprovalModal: React.FC<SupervisorApprovalModalProps> = ({
  isOpen,
  onClose,
  title,
  itemDescription,
  actionType = "VOID",
  onApproved,
}) => {
  const { currentUser } = useAuth();
  const [supervisorEmail, setSupervisorEmail] = useState("");
  const [supervisorPassword, setSupervisorPassword] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const emailTrimmed = supervisorEmail.trim().toLowerCase();
    const pwTrimmed = supervisorPassword;
    const reasonTrimmed = reason.trim();

    if (!emailTrimmed) {
      setError("Please provide the supervisor email address.");
      return;
    }
    if (!pwTrimmed) {
      setError("Please enter the supervisor password.");
      return;
    }
    if (reasonTrimmed.length < 5) {
      setError("Please provide a valid deletion reason (at least 5 characters).");
      return;
    }

    setIsVerifying(true);

    try {
      // 1. Locate the supervisor user account
      const storedUsers = safeGetJson<
        Array<User & { passwordHash?: string; passwordSalt?: string; password?: string }>
      >("bidocs_users", []);
      const supervisor = storedUsers.find(
        (u) => u.email.trim().toLowerCase() === emailTrimmed
      );

      if (!supervisor) {
        setError("Supervisor account not found with this email.");
        setIsVerifying(false);
        return;
      }

      // 2. Verify role permissions: must be an approver / supervisor role
      const hasSupervisorPrivileges =
        isSuperAdminRole(supervisor.role) || isApproverRole(supervisor.role);

      if (!hasSupervisorPrivileges) {
        setError(
          `User "${supervisor.fullName}" (${supervisor.role}) does not have supervisor approval privileges. Only Company Owners, System Admins, or Higher Managers can authorize deletions.`
        );
        setIsVerifying(false);
        return;
      }

      // 3. Verify password
      let isValidPassword = false;
      if (supervisor.passwordHash && supervisor.passwordSalt) {
        isValidPassword = await verifyPassword(
          pwTrimmed,
          supervisor.passwordHash,
          supervisor.passwordSalt
        );
      } else {
        // Legacy fallback
        const legacyKey = `bidocs_user_password_${emailTrimmed}`;
        const storedPw =
          typeof window !== "undefined"
            ? window.localStorage.getItem(legacyKey) || (supervisor as any).password
            : (supervisor as any).password;
        isValidPassword = storedPw === pwTrimmed;
      }

      if (!isValidPassword) {
        setError("Invalid supervisor password. Authorization rejected.");
        setIsVerifying(false);
        return;
      }

      // 4. Verification successful: invoke approval callback
      const supervisorInfo: SupervisorIdentity = {
        id: supervisor.id,
        name: supervisor.fullName,
        email: supervisor.email,
        role: supervisor.role,
      };

      await onApproved(supervisorInfo, reasonTrimmed);
      setIsVerifying(false);
      onClose();
    } catch (err: any) {
      setIsVerifying(false);
      setError(err?.message || "Failed to process supervisor approval.");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-fadeIn">
      <div className="bg-slate-900 border border-rose-800/80 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl flex flex-col text-slate-200 animate-scaleIn">
        {/* Header */}
        <div className="px-6 py-4 bg-linear-to-r from-rose-950/80 via-slate-900 to-slate-950 border-b border-rose-800/50 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-400 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <span>Supervisor Authorization Gate</span>
              </h3>
              <p className="text-xs text-rose-300">
                {actionType === "DELETE" ? "Permanent Deletion Protocol" : "Transaction Void Protocol"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Target Description Warning Card */}
          <div className="rounded-xl border border-rose-900/60 bg-rose-950/30 p-3.5 space-y-1.5">
            <div className="flex items-center gap-2 text-rose-300 text-xs font-bold uppercase tracking-wider">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Target for {actionType === "DELETE" ? "Permanent Removal" : "Voiding"}</span>
            </div>
            <p className="text-xs text-slate-200 font-semibold">{title}</p>
            <p className="text-xs text-slate-400 leading-snug">{itemDescription}</p>
            <p className="text-[11px] text-amber-300/90 pt-1 border-t border-rose-900/40">
              Security notice: This event will be logged immutably into the digital footprint with the supervisor's certified credentials and cryptographic SHA-256 seal.
            </p>
          </div>

          {error && (
            <div role="alert" className="p-3 rounded-xl bg-rose-950/80 border border-rose-700 text-xs text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Reason Input */}
          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-slate-400" />
              <span>Mandatory Deletion / Void Reason</span>
              <span className="text-rose-400">*</span>
            </label>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              required
              placeholder="e.g. Duplicate cheque entry; erroneous accounting slip; supplier issued revised billing..."
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-slate-100 placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          {/* Supervisor Email */}
          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1 flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5 text-slate-400" />
              <span>Supervisor Email or Username</span>
              <span className="text-rose-400">*</span>
            </label>
            <input
              type="text"
              value={supervisorEmail}
              onChange={(e) => setSupervisorEmail(e.target.value)}
              required
              placeholder="supervisor@company.ph"
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
            <p className="text-[10px] text-slate-500 mt-1">
              Must belong to an authorized Super Admin (Owner / System Admin) or Higher Manager.
            </p>
          </div>

          {/* Supervisor Password */}
          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-slate-400" />
              <span>Supervisor Password</span>
              <span className="text-rose-400">*</span>
            </label>
            <input
              type="password"
              value={supervisorPassword}
              onChange={(e) => setSupervisorPassword(e.target.value)}
              required
              placeholder="••••••••••••"
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          {/* Modal Actions */}
          <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isVerifying}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-semibold border border-slate-700 transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isVerifying}
              className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-2 cursor-pointer shadow-lg shadow-rose-950/40 transition disabled:opacity-50"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>
                {isVerifying
                  ? "Authenticating..."
                  : actionType === "DELETE"
                  ? "Authorize Permanent Deletion"
                  : "Authorize Void"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default SupervisorApprovalModal;
