import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { Tenant, User, UserRole, UserPermissions, isApproverRole, getDefaultPermissionsForRole } from "../types";
import { purgeTenantData } from "../utils/vaultIndexedDB";
import { runUntracked } from "../sync/hooks";
import { safeGetItem, safeGetJson, safeSetJson, safeRemoveItem } from "../utils/safeStorage";
import {
  hashPassword,
  verifyPassword,
  verifyDummyPassword,
  validatePassword,
  generateTempPassword,
  constantTimeEqual,
  isLegacyDefaultPassword,
} from "../utils/passwordSecurity";
import {
  ensureSessionAuditLog,
  markSessionAudited,
  recordAuditLog,
  diffForAudit,
  sha256Hex,
  type AuditAction,
  type AuditActor,
  type AuditEntityType,
} from "../utils/auditStore";

const SESSION_KEY = "bidocs_session";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_BASE_MS = 60 * 1000;
const LOCKOUT_MAX_MS = 15 * 60 * 1000;
const GLOBAL_MAX_FAILED_ATTEMPTS = 20;
const GLOBAL_WINDOW_MS = 15 * 60 * 1000;
const GLOBAL_ATTEMPT_KEY = "__global__";

type Result = { success: boolean; error?: string };

/** User record as stored (carries the password hash). Never exposed through the context. */
type StoredUser = User & { password?: string };

const readList = <T,>(key: string): T[] => {
  const parsed = safeGetJson<unknown>(key, []);
  return Array.isArray(parsed) ? (parsed as T[]) : [];
};

const publicUser = (u: StoredUser): User => {
  const { passwordHash: _h, passwordSalt: _s, password: _p, ...rest } = u;
  return rest;
};

const uid = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;

/** Owners/admins manage anyone; higher managers manage only non-approver roles. */
const canManageRole = (caller: UserRole | undefined, target: UserRole): boolean => {
  if (caller === "COMPANY_OWNER" || caller === "SYSTEM_ADMIN") return true;
  if (caller === "HIGHER_MANAGER") return !isApproverRole(target);
  return false;
};

const actorOf = (u: Pick<User, "id" | "fullName" | "role" | "email">): AuditActor => ({
  id: u.id,
  name: u.fullName,
  role: u.role,
  email: u.email,
});

/** Chain for sign-in attempts that cannot be tied to a company (unknown email). Never shown in a company's own trail. */
const SECURITY_CHAIN = "__security__";

type SessionEndReason = "logout" | "idle" | "expired" | "invalid";
const SESSION_END_TEXT: Record<SessionEndReason, string> = {
  logout: "Signed out",
  idle: "Session ended after 30 minutes of inactivity",
  expired: "Session expired (12 hour limit)",
  invalid: "Session invalidated: account or company no longer exists",
};

interface StoredSession {
  userId: string;
  tenantId: string;
  expiresAt: number;
  lastActivityAt: number;
  sig: string;
}

/**
 * Cryptographic session binding digest tied to the user's current passwordSalt.
 * Any forged sessionStorage entry OR any password change/reset immediately invalidates the session.
 */
const signSession = (userId: string, tenantId: string, passwordSalt: string | undefined, expiresAt: number): string =>
  sha256Hex(`bidocs-session-v2:${userId}:${tenantId}:${passwordSalt || "legacy"}:${expiresAt}`);

const readSession = (): StoredSession | null => {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    const now = Date.now();
    if (
      s &&
      typeof s.userId === "string" &&
      typeof s.tenantId === "string" &&
      typeof s.expiresAt === "number" &&
      typeof s.sig === "string" &&
      s.expiresAt > now &&
      s.expiresAt <= now + SESSION_TTL_MS + 60_000 &&
      (typeof s.lastActivityAt !== "number" ||
        (s.lastActivityAt <= now + 60_000 && now - s.lastActivityAt <= IDLE_TIMEOUT_MS))
    ) {
      return {
        userId: s.userId,
        tenantId: s.tenantId,
        expiresAt: s.expiresAt,
        lastActivityAt: typeof s.lastActivityAt === "number" ? s.lastActivityAt : now,
        sig: s.sig,
      };
    }
  } catch {
    /* ignore */
  }
  return null;
};

const writeSession = (user: StoredUser | null, existingExpiresAt?: number) => {
  try {
    if (user) {
      const now = Date.now();
      const expiresAt = existingExpiresAt && existingExpiresAt > now ? existingExpiresAt : now + SESSION_TTL_MS;
      const sig = signSession(user.id, user.tenantId, user.passwordSalt, expiresAt);
      const payload: StoredSession = {
        userId: user.id,
        tenantId: user.tenantId,
        expiresAt,
        lastActivityAt: now,
        sig,
      };
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    } else {
      sessionStorage.removeItem(SESSION_KEY);
    }
  } catch {
    /* ignore */
  }
};

const touchStoredSessionActivity = () => {
  try {
    const cur = readSession();
    if (!cur) return;
    cur.lastActivityAt = Date.now();
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(cur));
  } catch {
    /* ignore */
  }
};

// Brute-force throttle (per hashed email + global window). Keys are SHA-256 digests so no emails leak into localStorage.
type Attempts = Record<string, { count: number; lockedUntil: number; windowStart?: number }>;
const attemptKeyFor = (email: string) => sha256Hex(`attempt:${email.trim().toLowerCase()}`).slice(0, 24);
const readAttempts = (): Attempts => safeGetJson<Attempts>("bidocs_login_attempts", {});
const recordFailure = (email: string) => {
  const now = Date.now();
  const all = readAttempts();
  const key = attemptKeyFor(email);
  const count = (all[key]?.count || 0) + 1;
  const lockedUntil =
    count >= MAX_FAILED_ATTEMPTS
      ? now + Math.min(LOCKOUT_BASE_MS * 2 ** (count - MAX_FAILED_ATTEMPTS), LOCKOUT_MAX_MS)
      : 0;
  all[key] = { count, lockedUntil };

  // Global rolling-window credential-stuffing throttle across all emails
  const prevGlobal = all[GLOBAL_ATTEMPT_KEY];
  const withinWindow = prevGlobal?.windowStart && now - prevGlobal.windowStart < GLOBAL_WINDOW_MS;
  const gCount = (withinWindow ? prevGlobal.count : 0) + 1;
  const gWindowStart = withinWindow ? prevGlobal.windowStart! : now;
  const gLockedUntil = gCount >= GLOBAL_MAX_FAILED_ATTEMPTS ? now + LOCKOUT_MAX_MS : 0;
  all[GLOBAL_ATTEMPT_KEY] = { count: gCount, lockedUntil: gLockedUntil, windowStart: gWindowStart };

  safeSetJson("bidocs_login_attempts", all);
};
const clearFailures = (email: string) => {
  const all = readAttempts();
  const key = attemptKeyFor(email);
  if (all[key]) {
    delete all[key];
    safeSetJson("bidocs_login_attempts", all);
  }
};

const isValidEmail = (email: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;

/** Legacy builds kept plaintext passwords, plaintext email lockout keys, and cross-company data. Scrubbed on startup. */
const scrubLegacySecrets = () => {
  for (const key of ["bidocs_current_user", "bidocs_opportunities", "bidocs_active_project", "bidocs_active_vault_project"]) {
    safeRemoveItem(key);
  }
  // Scrub any legacy plaintext email keys from bidocs_login_attempts
  try {
    const attempts = readAttempts();
    let dirty = false;
    for (const k of Object.keys(attempts)) {
      if (k.includes("@")) {
        delete attempts[k];
        dirty = true;
      }
    }
    if (dirty) safeSetJson("bidocs_login_attempts", attempts);
  } catch {
    /* ignore */
  }
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && key.startsWith("bidocs_system_")) localStorage.removeItem(key);
    }
  } catch {
    /* ignore */
  }
};

interface AuthContextType {
  currentUser: User | null;
  currentTenant: Tenant | null;
  /** True when at least one company account exists on this device. */
  hasAccounts: boolean;
  /** Users of the signed-in company only. */
  users: User[];
  login: (email: string, password: string) => Promise<Result>;
  logout: () => void;
  registerTenantAndUser: (
    tenantData: Omit<Tenant, "id" | "createdAt">,
    userData: { email: string; fullName: string; password: string },
  ) => Promise<Result>;
  createTeamUser: (userData: {
    fullName: string;
    email: string;
    role: UserRole;
    password: string;
    permissions?: UserPermissions;
  }) => Promise<Result>;
  deleteTeamUser: (userId: string) => boolean;
  updateUserPermissions: (userId: string, permissions: UserPermissions) => boolean;
  updateUserRoleAndPermissions: (
    userId: string,
    role: UserRole,
    permissions?: UserPermissions,
  ) => boolean;
  updateTenantSettings: (updatedTenant: Partial<Tenant>) => void;
  /** Approver sets a one-time temporary password; the user must change it at next login. */
  resetUserPassword: (userId: string) => Promise<Result & { tempPassword?: string }>;
  updateUserPassword: (userId: string, newPassword: string) => Promise<Result>;
  /** Permanently deletes the signed-in company, its accounts and all of its data on this device. */
  deleteCompany: () => Promise<void>;
  /** True when this company id or login email already exists on this device (restore must not touch it). */
  companyExistsOnDevice: (tenantId: string, email: string) => boolean;
  /** Creates a company restored from the online account, with a new local owner login, and signs in. */
  importCloudCompany: (
    tenant: Tenant,
    userData: { email: string; fullName: string; password: string },
  ) => Promise<Result>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [allTenants, setAllTenants] = useState<Tenant[]>(() => {
    scrubLegacySecrets();
    return readList<Tenant>("bidocs_tenants").filter((t) => t && t.id && t.companyName);
  });
  const [allUsers, setAllUsers] = useState<StoredUser[]>(() =>
    readList<StoredUser>("bidocs_users").filter((u) => u && u.id && u.email),
  );
  const [sessionState, setSessionState] = useState<StoredSession | null>(() => readSession());
  const sessionUserId = sessionState?.userId ?? null;

  const rawSessionUser = allUsers.find((u) => u.id === sessionUserId) || null;
  // Cryptographically verify session signature against the user's current passwordSalt and tenantId.
  const sessionSignatureValid = Boolean(
    sessionState &&
      rawSessionUser &&
      rawSessionUser.tenantId === sessionState.tenantId &&
      constantTimeEqual(
        sessionState.sig,
        signSession(rawSessionUser.id, rawSessionUser.tenantId, rawSessionUser.passwordSalt, sessionState.expiresAt),
      ),
  );
  const sessionUser = sessionSignatureValid ? rawSessionUser : null;
  const currentTenant = (sessionUser && allTenants.find((t) => t.id === sessionUser.tenantId)) || null;
  // A session is only valid when the signature, account, and company all verify.
  const currentUser = sessionUser && currentTenant ? publicUser(sessionUser) : null;
  const users = currentTenant
    ? allUsers.filter((u) => u.tenantId === currentTenant.id).map(publicUser)
    : [];

  // The signed-in identity, readable from callbacks that must not re-create on every render (timers, endSession).
  const identity = useRef<{ tenantId: string; user: User } | null>(null);
  identity.current = currentUser && currentTenant ? { tenantId: currentTenant.id, user: currentUser } : null;

  /** Audit an administrative action as the signed-in user. */
  const auditAdmin = (
    action: AuditAction,
    entityType: AuditEntityType,
    entityId: string,
    entityName: string,
    summary: string,
    extra?: { before?: Record<string, unknown>; after?: Record<string, unknown>; details?: Record<string, unknown> },
  ) => {
    if (!currentUser || !currentTenant) return;
    recordAuditLog({
      tenantId: currentTenant.id,
      actor: actorOf(currentUser),
      action,
      entityType,
      entityId,
      entityName,
      summary,
      ...extra,
    });
  };

  useEffect(() => {
    if (currentUser && currentTenant) {
      ensureSessionAuditLog(currentTenant.id, {
        id: currentUser.id,
        name: currentUser.fullName,
        role: currentUser.role,
        email: currentUser.email,
      });
    }
  }, [currentUser?.id, currentTenant?.id]);

  useEffect(() => {
    document.documentElement.style.setProperty("--brand-primary", currentTenant?.brandColor || "#1e40af");
    document.documentElement.style.setProperty(
      "--brand-primary-hover",
      currentTenant?.brandColor ? adjustColorHex(currentTenant.brandColor, -20) : "#1d4ed8",
    );
  }, [currentTenant?.brandColor]);

  useEffect(() => {
    safeSetJson("bidocs_tenants", allTenants);
  }, [allTenants]);
  useEffect(() => {
    safeSetJson("bidocs_users", allUsers);
  }, [allUsers]);

  // Keep tabs consistent: another tab changed accounts (e.g. password change or deletion).
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.newValue) return;
      try {
        if (e.key === "bidocs_users") setAllUsers(JSON.parse(e.newValue));
        else if (e.key === "bidocs_tenants") setAllTenants(JSON.parse(e.newValue));
      } catch {
        /* ignore malformed value */
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Sync applied a newer company profile to storage: pick it up without a reload.
  useEffect(() => {
    const onTenants = () => setAllTenants(readList<Tenant>("bidocs_tenants").filter((t) => t && t.id && t.companyName));
    window.addEventListener("bidocs:tenants-updated", onTenants);
    return () => window.removeEventListener("bidocs:tenants-updated", onTenants);
  }, []);

  const endSession = useCallback((reason?: SessionEndReason) => {
    const who = identity.current;
    if (who && reason) {
      recordAuditLog({
        tenantId: who.tenantId,
        actor: actorOf(who.user),
        action: reason === "logout" ? "LOGOUT" : reason === "invalid" ? "SESSION_INVALIDATED" : "SESSION_END",
        entityType: "SESSION",
        entityId: who.user.id,
        entityName: "User session",
        summary: `${SESSION_END_TEXT[reason]}: ${who.user.fullName}`,
        details: { reason },
      });
    }
    writeSession(null);
    setSessionState(null);
  }, []);

  // Drop a session whose account/company no longer exists (e.g. deleted in another tab).
  useEffect(() => {
    if (sessionUserId && !currentUser) {
      if (sessionUser) {
        recordAuditLog({
          tenantId: sessionUser.tenantId,
          actor: actorOf(sessionUser),
          action: "SESSION_INVALIDATED",
          entityType: "SESSION",
          entityId: sessionUser.id,
          entityName: "User session",
          summary: `${SESSION_END_TEXT.invalid}: ${sessionUser.fullName}`,
          details: { reason: "invalid" },
        });
      }
      endSession();
    }
  }, [sessionUserId, currentUser, endSession]);

  // Idle + absolute session timeout.
  const lastActivity = useRef(Date.now());
  useEffect(() => {
    if (!currentUser) return;
    lastActivity.current = Date.now();
    const touch = () => {
      const now = Date.now();
      if (now - lastActivity.current > 15_000) {
        touchStoredSessionActivity();
      }
      lastActivity.current = now;
    };
    const events = ["mousedown", "keydown", "touchstart", "scroll"] as const;
    events.forEach((ev) => window.addEventListener(ev, touch, { passive: true }));
    const timer = window.setInterval(() => {
      if (Date.now() - lastActivity.current > IDLE_TIMEOUT_MS) endSession("idle");
      else if (!readSession()) endSession("expired");
    }, 30_000);
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, touch));
      window.clearInterval(timer);
    };
  }, [currentUser?.id, endSession]);

  /** LOGIN footprint for a session that is about to start; marks the tab so the resume hook does not log it twice. */
  const recordSignIn = (user: StoredUser, how: string) => {
    recordAuditLog({
      tenantId: user.tenantId,
      actor: actorOf(user),
      action: "LOGIN",
      entityType: "SESSION",
      entityId: user.id,
      entityName: "User session",
      summary: `${how}: ${user.fullName} (${user.role})`,
      details: { sessionStart: new Date().toISOString(), mustChangePassword: !!user.mustChangePassword },
    });
    markSessionAudited(user.tenantId, user.id);
  };

  const startSession = (user: StoredUser, existingExpiresAt?: number) => {
    writeSession(user, existingExpiresAt);
    setSessionState(readSession());
  };

  const login = async (email: string, password: string): Promise<Result> => {
    const normalizedEmail = email.trim().toLowerCase();
    const generic: Result = { success: false, error: "Invalid email or password." };
    if (!crypto?.subtle) {
      return { success: false, error: "A secure (HTTPS) connection is required to sign in." };
    }

    const allAttempts = readAttempts();
    const globalAttempt = allAttempts[GLOBAL_ATTEMPT_KEY];
    if (globalAttempt && globalAttempt.lockedUntil > Date.now()) {
      const secs = Math.ceil((globalAttempt.lockedUntil - Date.now()) / 1000);
      return { success: false, error: `Too many failed attempts. Try again in ${secs}s.` };
    }
    const attempt = allAttempts[attemptKeyFor(normalizedEmail)];
    if (attempt && attempt.lockedUntil > Date.now()) {
      const secs = Math.ceil((attempt.lockedUntil - Date.now()) / 1000);
      return { success: false, error: `Too many failed attempts. Try again in ${secs}s.` };
    }

    const found = allUsers.find((u) => u.email.toLowerCase() === normalizedEmail);
    // Failed attempts are audited without the password. An unknown email goes to the security chain, identified
    // only by a short fingerprint (people sometimes type a password into the email box).
    const auditFailure = (reason: string) => {
      const known = found && allTenants.some((t) => t.id === found.tenantId);
      recordAuditLog({
        tenantId: known ? found.tenantId : SECURITY_CHAIN,
        actor: known ? actorOf(found) : { name: "Unknown account" },
        action: "LOGIN_FAILED",
        entityType: "AUTH",
        entityId: known ? found.id : sha256Hex(normalizedEmail).slice(0, 12),
        entityName: known ? found.email : "Unknown account",
        summary: known ? `Failed sign-in for ${found.fullName}: ${reason}` : `Failed sign-in: ${reason}`,
        details: { reason },
      });
    };
    if (!found || !allTenants.some((t) => t.id === found.tenantId)) {
      // Equalize PBKDF2 timing so attackers cannot enumerate whether an email exists.
      await verifyDummyPassword(password);
      recordFailure(normalizedEmail);
      auditFailure("no matching account");
      return generic;
    }

    let updated: StoredUser = found;
    if (found.passwordHash && found.passwordSalt) {
      if (!(await verifyPassword(password, found.passwordHash, found.passwordSalt))) {
        recordFailure(normalizedEmail);
        auditFailure("wrong password");
        return generic;
      }
    } else {
      // Legacy plaintext account: verify in constant time once, then upgrade to a salted hash and delete the plaintext.
      const legacyKey = `bidocs_user_password_${normalizedEmail}`;
      const legacyPw = safeGetItem(legacyKey) || found.password;
      if (!legacyPw || !constantTimeEqual(legacyPw, password)) {
        await verifyDummyPassword(password);
        recordFailure(normalizedEmail);
        auditFailure("wrong password");
        return generic;
      }
      const { password: _drop, ...rest } = found;
      updated = {
        ...rest,
        ...(await hashPassword(password)),
        mustChangePassword: found.mustChangePassword || isLegacyDefaultPassword(password),
      };
      safeRemoveItem(legacyKey);
      safeRemoveItem(`bidocs_must_change_password_${normalizedEmail}`);
    }

    clearFailures(normalizedEmail);
    updated = { ...updated, lastLoginAt: new Date().toISOString() };
    setAllUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
    recordSignIn(updated, "Signed in");
    startSession(updated);
    return { success: true };
  };

  const logout = () => endSession("logout");

  const registerTenantAndUser: AuthContextType["registerTenantAndUser"] = async (tenantData, userData) => {
    const email = userData.email.trim().toLowerCase();
    if (!isValidEmail(email) || !userData.fullName.trim()) {
      return { success: false, error: "Full name and a valid email address are required." };
    }
    const pwError = validatePassword(userData.password);
    if (pwError) return { success: false, error: pwError };
    if (allUsers.some((u) => u.email.toLowerCase() === email)) {
      return { success: false, error: "An account with this email already exists." };
    }

    const tenant: Tenant = { ...tenantData, id: uid("tenant"), createdAt: new Date().toISOString() };
    const user: StoredUser = {
      id: uid("user"),
      tenantId: tenant.id,
      email,
      fullName: userData.fullName.trim(),
      role: "COMPANY_OWNER",
      ...(await hashPassword(userData.password)),
      mustChangePassword: false,
      lastLoginAt: new Date().toISOString(),
    };
    setAllTenants((prev) => [...prev, tenant]);
    setAllUsers((prev) => [...prev, user]);
    recordAuditLog({
      tenantId: tenant.id,
      actor: actorOf(user),
      action: "USER_CREATE",
      entityType: "USER",
      entityId: user.id,
      entityName: user.fullName,
      summary: `Company "${tenant.companyName}" registered with owner account ${user.fullName}`,
      details: { role: user.role, email: user.email },
    });
    recordSignIn(user, "Signed in after registration");
    startSession(user);
    return { success: true };
  };

  const createTeamUser: AuthContextType["createTeamUser"] = async (userData) => {
    if (!currentTenant || !currentUser) return { success: false, error: "Not signed in." };
    if (!canManageRole(currentUser.role, userData.role)) {
      return { success: false, error: "You are not permitted to create an account with that role." };
    }
    const email = userData.email.trim().toLowerCase();
    if (!isValidEmail(email) || !userData.fullName.trim()) {
      return { success: false, error: "Full name and valid email are required." };
    }
    if (allUsers.some((u) => u.email.toLowerCase() === email)) {
      return { success: false, error: "An account with this email address already exists." };
    }
    const pwError = validatePassword(userData.password);
    if (pwError) return { success: false, error: pwError };

    const user: StoredUser = {
      id: uid("user"),
      tenantId: currentTenant.id,
      email,
      fullName: userData.fullName.trim(),
      role: userData.role,
      permissions: userData.permissions || getDefaultPermissionsForRole(userData.role),
      ...(await hashPassword(userData.password)),
      mustChangePassword: true,
    };
    setAllUsers((prev) => [...prev, user]);
    auditAdmin("USER_CREATE", "USER", user.id, user.fullName, `Created ${user.role} account for ${user.fullName}`, {
      details: { email: user.email, role: user.role, mustChangePassword: true },
    });
    return { success: true };
  };

  const updateUserPermissions: AuthContextType["updateUserPermissions"] = (userId, permissions) => {
    if (!currentUser || !isApproverRole(currentUser.role)) return false;
    const target = allUsers.find((u) => u.id === userId);
    if (!target || target.tenantId !== currentUser.tenantId) return false;
    if (!canManageRole(currentUser.role, target.role)) return false;

    setAllUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, permissions } : u)),
    );
    auditAdmin("PERMISSION_CHANGE", "USER", target.id, target.fullName, `Changed permissions of ${target.fullName}`, {
      before: { permissions: target.permissions ?? null },
      after: { permissions },
    });
    return true;
  };

  const updateUserRoleAndPermissions: AuthContextType["updateUserRoleAndPermissions"] = (
    userId,
    role,
    permissions,
  ) => {
    if (!currentUser || !isApproverRole(currentUser.role)) return false;
    const target = allUsers.find((u) => u.id === userId);
    if (!target || target.tenantId !== currentUser.tenantId) return false;
    if (!canManageRole(currentUser.role, target.role) || !canManageRole(currentUser.role, role)) {
      return false;
    }

    setAllUsers((prev) =>
      prev.map((u) => {
        if (u.id !== userId) return u;
        return {
          ...u,
          role,
          permissions: permissions || getDefaultPermissionsForRole(role),
        };
      }),
    );
    auditAdmin("PERMISSION_CHANGE", "USER", target.id, target.fullName, `Changed role/permissions of ${target.fullName}: ${target.role} to ${role}`, {
      before: { role: target.role, permissions: target.permissions ?? null },
      after: { role, permissions: permissions || getDefaultPermissionsForRole(role) },
    });
    return true;
  };

  const deleteTeamUser = (userId: string): boolean => {
    const target = allUsers.find((u) => u.id === userId);
    if (!currentUser || !target || target.tenantId !== currentUser.tenantId || target.id === currentUser.id) {
      return false;
    }
    if (!canManageRole(currentUser.role, target.role)) return false;
    setAllUsers((prev) => prev.filter((u) => u.id !== userId));
    auditAdmin("USER_DELETE", "USER", target.id, target.fullName, `Deleted ${target.role} account of ${target.fullName}`, {
      before: { email: target.email, role: target.role },
    });
    return true;
  };

  const updateTenantSettings = (updatedFields: Partial<Tenant>) => {
    if (!currentTenant || !isApproverRole(currentUser?.role)) return;
    const { id: _id, createdAt: _createdAt, ...rawFields } = updatedFields as Record<string, unknown>;
    const fields: Partial<Tenant> = {};
    for (const [k, v] of Object.entries(rawFields)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      (fields as Record<string, unknown>)[k] = v;
    }
    const changes = diffForAudit(currentTenant as unknown as Record<string, unknown>, { ...currentTenant, ...fields } as unknown as Record<string, unknown>);
    setAllTenants((prev) => prev.map((t) => (t.id === currentTenant.id ? { ...t, ...fields } : t)));
    const changed = Object.keys(changes);
    if (changed.length > 0) {
      auditAdmin("SETTINGS_CHANGE", "SETTINGS", currentTenant.id, currentTenant.companyName, `Updated company settings: ${changed.join(", ")}`, {
        before: Object.fromEntries(changed.map((k) => [k, changes[k].from])),
        after: Object.fromEntries(changed.map((k) => [k, changes[k].to])),
      });
    }
  };

  const setPassword = async (target: StoredUser, newPassword: string, mustChange: boolean): Promise<StoredUser> => {
    const hashed = await hashPassword(newPassword);
    const updatedUser: StoredUser = { ...target, ...hashed, password: undefined, mustChangePassword: mustChange };
    setAllUsers((prev) =>
      prev.map((u) => (u.id === target.id ? updatedUser : u)),
    );
    clearFailures(target.email.toLowerCase());
    return updatedUser;
  };

  const resetUserPassword: AuthContextType["resetUserPassword"] = async (userId) => {
    const target = allUsers.find((u) => u.id === userId);
    if (!currentUser || !target || target.tenantId !== currentUser.tenantId) {
      return { success: false, error: "Account not found." };
    }
    if (target.id === currentUser.id || !canManageRole(currentUser.role, target.role)) {
      return { success: false, error: "You are not permitted to reset this account." };
    }
    const tempPassword = generateTempPassword();
    await setPassword(target, tempPassword, true);
    auditAdmin("PASSWORD_RESET", "USER", target.id, target.fullName, `Reset password of ${target.fullName} (must change at next sign-in)`, {
      details: { mustChangePassword: true },
    });
    return { success: true, tempPassword };
  };

  const updateUserPassword: AuthContextType["updateUserPassword"] = async (userId, newPassword) => {
    const target = allUsers.find((u) => u.id === userId);
    // Passwords are changed only for your own account; approvers use resetUserPassword for others.
    if (!currentUser || !target || target.id !== currentUser.id) {
      return { success: false, error: "You can only change your own password." };
    }
    const pwError = validatePassword(newPassword);
    if (pwError) return { success: false, error: pwError };
    const updatedTarget = await setPassword(target, newPassword, false);
    // Re-sign the active user's own session with the new passwordSalt so other older sessions stay invalidated.
    startSession(updatedTarget, sessionState?.expiresAt);
    auditAdmin("PASSWORD_CHANGE", "USER", target.id, target.fullName, `${target.fullName} changed their own password`);
    return { success: true };
  };

  const companyExistsOnDevice = (tenantId: string, email: string) =>
    allTenants.some((t) => t.id === tenantId) || allUsers.some((u) => u.email.toLowerCase() === email.trim().toLowerCase());

  const importCloudCompany: AuthContextType["importCloudCompany"] = async (tenant, userData) => {
    const email = userData.email.trim().toLowerCase();
    if (!tenant || typeof tenant.id !== "string" || !tenant.id.startsWith("tenant-") || !tenant.companyName) {
      return { success: false, error: "The online company data is not valid." };
    }
    const pwError = validatePassword(userData.password);
    if (pwError) return { success: false, error: pwError };
    // Restore only creates a company this device does not have. A company or login that already exists here
    // must be opened with its local password: an online sign-in never replaces local credentials.
    if (allTenants.some((t) => t.id === tenant.id) || allUsers.some((u) => u.email.toLowerCase() === email)) {
      return {
        success: false,
        error: "This company or email already exists on this device. Use Log in with your local password.",
      };
    }
    const user: StoredUser = {
      id: uid("user"),
      tenantId: tenant.id,
      email,
      fullName: userData.fullName.trim() || email,
      role: "COMPANY_OWNER",
      ...(await hashPassword(userData.password)),
      mustChangePassword: false,
      lastLoginAt: new Date().toISOString(),
    };
    setAllTenants((prev) => [...prev, tenant]);
    setAllUsers((prev) => [...prev, user]);
    recordAuditLog({
      tenantId: tenant.id,
      actor: actorOf(user),
      action: "IMPORT",
      entityType: "USER",
      entityId: user.id,
      entityName: user.fullName,
      summary: `Company "${tenant.companyName}" restored from the online account`,
      details: { role: user.role, email: user.email },
    });
    recordSignIn(user, "Signed in after restore");
    startSession(user);
    return { success: true };
  };

  const deleteCompany = async () => {
    if (!currentTenant || !isApproverRole(currentUser?.role)) return;
    const tenantId = currentTenant.id;
    auditAdmin("DELETE", "SETTINGS", tenantId, currentTenant.companyName, `Company "${currentTenant.companyName}" deleted from this device`);
    let opportunityIds: string[] = [];
    try {
      const opps = JSON.parse(localStorage.getItem(`bidocs_opportunities_${tenantId}`) || "[]");
      if (Array.isArray(opps)) opportunityIds = opps.map((o: { id?: string }) => o?.id).filter(Boolean) as string[];
    } catch {
      /* ignore */
    }
    // Deleting a company here removes it from this device only. The online copy is kept
    // (and can be restored) until the owner deletes it explicitly from Settings > Online sync.
    await runUntracked(async () => {
      await purgeTenantData(tenantId, opportunityIds).catch((e) =>
        console.error("[AuthContext] Failed to purge company data:", e),
      );
      try {
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const key = localStorage.key(i);
          if (key && key.startsWith("bidocs_") && key.includes(tenantId)) localStorage.removeItem(key);
        }
      } catch {
        /* ignore */
      }
    });
    endSession();
    setAllUsers((prev) => prev.filter((u) => u.tenantId !== tenantId));
    setAllTenants((prev) => prev.filter((t) => t.id !== tenantId));
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        currentTenant,
        hasAccounts: allTenants.length > 0,
        users,
        login,
        logout,
        registerTenantAndUser,
        createTeamUser,
        deleteTeamUser,
        updateUserPermissions,
        updateUserRoleAndPermissions,
        updateTenantSettings,
        resetUserPassword,
        updateUserPassword,
        deleteCompany,
        importCloudCompany,
        companyExistsOnDevice,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};

// Color utility helper
function adjustColorHex(hex: string, amount: number): string {
  let color = hex.replace("#", "");
  if (color.length === 3)
    color = color
      .split("")
      .map((c) => c + c)
      .join("");
  const num = parseInt(color, 16);
  if (Number.isNaN(num)) return hex;
  let r = (num >> 16) + amount;
  let g = ((num >> 8) & 0x00ff) + amount;
  let b = (num & 0x0000ff) + amount;
  r = Math.min(255, Math.max(0, r));
  g = Math.min(255, Math.max(0, g));
  b = Math.min(255, Math.max(0, b));
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}
