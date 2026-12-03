export type UserRole =
  | "COMPANY_OWNER"
  | "HIGHER_MANAGER"
  | "BID_MANAGER"
  | "ESTIMATOR"
  | "DOCUMENT_PREPARER"
  | "PROJECT_ENGINEER"
  | "FLEET_OFFICER"
  | "ACCOUNTANT"
  | "VIEWER"
  | "SYSTEM_ADMIN";

export const isApproverRole = (role?: UserRole): boolean => {
  return (
    role === "COMPANY_OWNER" ||
    role === "HIGHER_MANAGER" ||
    role === "SYSTEM_ADMIN"
  );
};

export const isAmoOrPresidentRole = (role?: UserRole): boolean => {
  return (
    role === "COMPANY_OWNER" ||
    role === "SYSTEM_ADMIN" ||
    role === "HIGHER_MANAGER" ||
    role === undefined ||
    !role
  );
};

export const isPreparerRole = (role?: UserRole): boolean => {
  return (
    role === "BID_MANAGER" ||
    role === "ESTIMATOR" ||
    role === "DOCUMENT_PREPARER" ||
    role === "PROJECT_ENGINEER"
  );
};

export const getRoleDisplayName = (role?: UserRole): string => {
  switch (role) {
    case "COMPANY_OWNER":
      return "AMO / President / Company Owner (Highest Approver)";
    case "HIGHER_MANAGER":
      return "Higher Manager (Approver)";
    case "PROJECT_ENGINEER":
      return "Project Engineer (Site Operations & Materials)";
    case "FLEET_OFFICER":
      return "Fleet & Logistics Officer (Transportation & Equipment)";
    case "ACCOUNTANT":
      return "Finance & Accounting Officer (Ledger & Payments)";
    case "ESTIMATOR":
      return "Technical Estimator (Preparer)";
    case "BID_MANAGER":
      return "Bid Manager (Preparer)";
    case "DOCUMENT_PREPARER":
      return "Document Preparer (POW / Quotation / Bid Docs)";
    case "VIEWER":
      return "Viewer / Auditor (Read-Only Access)";
    case "SYSTEM_ADMIN":
      return "System Administrator (AMO / Super Admin)";
    default:
      return "Authorized User";
  }
};

export type ProcurementType =
  | "GOODS"
  | "INFRASTRUCTURE"
  | "CONSULTING_SERVICES"
  | "Goods & Supply"
  | "Goods & Supply with Installation"
  | "Infrastructure"
  | "Consulting";

export type SectorType = "Government" | "Private";

export type LegalRegime = "RA_9184" | "RA_12009_NGPA";

export type DocCategory =
  | "ELIGIBILITY_CLASS_A"
  | "ELIGIBILITY_CLASS_B"
  | "TECHNICAL"
  | "FINANCIAL"
  | "CORPORATE_LEGAL";

export type DocStatus =
  | "ACTIVE"
  | "EXPIRING_SOON"
  | "EXPIRED"
  | "ARCHIVED"
  | "NOT_UPLOADED";

export type BidLifecycleStatus =
  | "INTENT_TO_BID"
  | "PACKAGE_ASSEMBLING"
  | "DOCUMENTS_REVIEWED"
  | "SUBMITTED"
  | "OPENED"
  | "POST_QUALIFICATION"
  | "AWARDED"
  | "LOST"
  | "DISQUALIFIED";

export interface Signatory {
  name: string;
  title: string;
  tin: string;
}

export interface Tenant {
  id: string;
  companyName: string;
  brandCode: string;
  logoUrl?: string;
  brandColor: string;
  tin: string;
  secDtiRegNo: string;
  pcabLicenseNo?: string;
  pcabCategory?: string;
  philgepsPlatinumNo: string;
  address: string;
  authorizedSignatory: Signatory;
  preferredRegime: LegalRegime;
  primaryProcurementType: ProcurementType;
  createdAt: string;
}

export interface UserTabPermissions {
  dashboard: boolean;
  pow: boolean;
  opportunities: boolean;
  "project-profile": boolean;
  vault: boolean;
  bids: boolean;
  payments: boolean;
  ledger: boolean;
  inventory: boolean;
  transport?: boolean;
  crm?: boolean;
  "audit-trail": boolean;
  covers: boolean;
  forms: boolean;
  profile: boolean;
  settings: boolean;
}

export interface UserActionPermissions {
  // Document Vault & Form Generation
  canCreateDocuments: boolean;
  canEditDocuments: boolean;
  canDeleteDocuments: boolean;

  // Financial Ledger & Transactions
  canViewTransactions: boolean;
  canInputIncome: boolean;       // Cheques received, starting bank balance, bank transfers
  canInputExpenses: boolean;     // Project expenses & operational expenses
  canEditTransactions: boolean;  // Edit existing records
  canDeleteTransactions: boolean;// Void / cancel records

  // Inventory & Warehouse Assets
  canViewInventory: boolean;
  canInputInventory: boolean;    // Add / edit inventory items, tag from expenses
  canManageWarehouses: boolean;  // Add warehouses, issue to projects, return to warehouse

  // Transportation & Fleet
  canViewFleet?: boolean;
  canDispatchVehicles?: boolean;
  canRecordMaintenance?: boolean;

  // Team & User Management
  canManageUsers?: boolean;
}

export interface UserPermissions {
  tabs: UserTabPermissions;
  actions: UserActionPermissions;
}

export const isSuperAdminRole = (role?: UserRole): boolean => {
  return role === "COMPANY_OWNER" || role === "SYSTEM_ADMIN";
};

export const getDefaultPermissionsForRole = (role: UserRole): UserPermissions => {
  const isSuper = isSuperAdminRole(role);
  const isManager = role === "HIGHER_MANAGER";

  switch (role) {
    case "COMPANY_OWNER":
    case "SYSTEM_ADMIN":
      return {
        tabs: {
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
        },
        actions: {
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
          canManageUsers: true,
        },
      };

    case "HIGHER_MANAGER":
      return {
        tabs: {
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
          settings: false,
        },
        actions: {
          canCreateDocuments: true,
          canEditDocuments: true,
          canDeleteDocuments: false,
          canViewTransactions: true,
          canInputIncome: true,
          canInputExpenses: true,
          canEditTransactions: true,
          canDeleteTransactions: false,
          canViewInventory: true,
          canInputInventory: true,
          canManageWarehouses: true,
          canViewFleet: true,
          canDispatchVehicles: true,
          canRecordMaintenance: true,
          canManageUsers: false,
        },
      };

    case "PROJECT_ENGINEER":
      return {
        tabs: {
          dashboard: true,
          pow: true,
          opportunities: false,
          "project-profile": true,
          vault: true,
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
        },
        actions: {
          canCreateDocuments: false,
          canEditDocuments: false,
          canDeleteDocuments: false,
          canViewTransactions: false,
          canInputIncome: false,
          canInputExpenses: true,
          canEditTransactions: false,
          canDeleteTransactions: false,
          canViewInventory: true,
          canInputInventory: true,
          canManageWarehouses: false,
          canViewFleet: true,
          canDispatchVehicles: true,
          canRecordMaintenance: true,
          canManageUsers: false,
        },
      };

    case "FLEET_OFFICER":
      return {
        tabs: {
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
        },
        actions: {
          canCreateDocuments: false,
          canEditDocuments: false,
          canDeleteDocuments: false,
          canViewTransactions: false,
          canInputIncome: false,
          canInputExpenses: true,
          canEditTransactions: false,
          canDeleteTransactions: false,
          canViewInventory: true,
          canInputInventory: false,
          canManageWarehouses: false,
          canViewFleet: true,
          canDispatchVehicles: true,
          canRecordMaintenance: true,
          canManageUsers: false,
        },
      };

    case "ACCOUNTANT":
      return {
        tabs: {
          dashboard: true,
          pow: true,
          opportunities: false,
          "project-profile": true,
          vault: false,
          bids: false,
          payments: true,
          ledger: true,
          inventory: true,
          transport: false,
          crm: false,
          "audit-trail": false,
          covers: false,
          forms: false,
          profile: false,
          settings: false,
        },
        actions: {
          canCreateDocuments: false,
          canEditDocuments: false,
          canDeleteDocuments: false,
          canViewTransactions: true,
          canInputIncome: true,
          canInputExpenses: true,
          canEditTransactions: true,
          canDeleteTransactions: false,
          canViewInventory: true,
          canInputInventory: false,
          canManageWarehouses: false,
          canViewFleet: false,
          canDispatchVehicles: false,
          canRecordMaintenance: false,
          canManageUsers: false,
        },
      };

    case "VIEWER":
      return {
        tabs: {
          dashboard: true,
          pow: true,
          opportunities: true,
          "project-profile": true,
          vault: true,
          bids: true,
          payments: false,
          ledger: false,
          inventory: true,
          transport: true,
          crm: false,
          "audit-trail": false,
          covers: true,
          forms: true,
          profile: true,
          settings: false,
        },
        actions: {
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
          canViewFleet: true,
          canDispatchVehicles: false,
          canRecordMaintenance: false,
          canManageUsers: false,
        },
      };

    case "ESTIMATOR":
    case "BID_MANAGER":
    case "DOCUMENT_PREPARER":
    default:
      return {
        tabs: {
          dashboard: true,
          pow: true,
          opportunities: true,
          "project-profile": true,
          vault: true,
          bids: true,
          payments: isSuper || isManager,
          ledger: isSuper || isManager,
          inventory: true,
          transport: false,
          crm: false,
          "audit-trail": isSuper || isManager,
          covers: true,
          forms: true,
          profile: true,
          settings: isSuper,
        },
        actions: {
          canCreateDocuments: true,
          canEditDocuments: isSuper || isManager,
          canDeleteDocuments: isSuper,
          canViewTransactions: isSuper || isManager,
          canInputIncome: isSuper || isManager,
          canInputExpenses: isSuper || isManager,
          canEditTransactions: isSuper || isManager,
          canDeleteTransactions: isSuper,
          canViewInventory: true,
          canInputInventory: true,
          canManageWarehouses: isSuper || isManager,
          canViewFleet: false,
          canDispatchVehicles: false,
          canRecordMaintenance: false,
          canManageUsers: false,
        },
      };
  }
};

export const getUserPermissions = (user?: User | null): UserPermissions => {
  if (!user) {
    return getDefaultPermissionsForRole("DOCUMENT_PREPARER");
  }
  // Super admin (Owner or System Admin) always has full privileges
  if (isSuperAdminRole(user.role)) {
    return {
      tabs: {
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
      },
      actions: {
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
        canManageUsers: true,
      },
    };
  }

  const defaults = getDefaultPermissionsForRole(user.role);
  if (!user.permissions) return defaults;

  return {
    tabs: {
      ...defaults.tabs,
      ...(user.permissions.tabs || {}),
    },
    actions: {
      ...defaults.actions,
      ...(user.permissions.actions || {}),
    },
  };
};

export const hasTabAccess = (user: User | null | undefined, tabId: string): boolean => {
  if (!user) return false;
  if (tabId === "ai-commander") return true;
  if (isSuperAdminRole(user.role)) return true;
  const perms = getUserPermissions(user);
  if (tabId === "transport") {
    return perms.tabs.transport !== undefined ? !!perms.tabs.transport : false;
  }
  if (tabId === "crm") {
    return perms.tabs.crm !== undefined ? !!perms.tabs.crm : false;
  }
  return !!perms.tabs[tabId as keyof UserTabPermissions];
};

export const hasActionPermission = (
  user: User | null | undefined,
  action: keyof UserActionPermissions,
): boolean => {
  if (!user) return false;
  if (isSuperAdminRole(user.role)) return true;
  return !!getUserPermissions(user).actions[action];
};

export const canUserCreateDocs = (user: User | null | undefined): boolean => {
  if (!user) return false;
  if (isSuperAdminRole(user.role)) return true;
  return getUserPermissions(user).actions.canCreateDocuments;
};

export const canUserEditDocs = (user: User | null | undefined): boolean => {
  if (!user) return false;
  if (isSuperAdminRole(user.role)) return true;
  return getUserPermissions(user).actions.canEditDocuments;
};

export const canUserDeleteDocs = (user: User | null | undefined): boolean => {
  if (!user) return false;
  if (isSuperAdminRole(user.role)) return true;
  return getUserPermissions(user).actions.canDeleteDocuments;
};

export const canUserViewTransactions = (user: User | null | undefined): boolean => {
  if (!user) return false;
  if (isSuperAdminRole(user.role)) return true;
  return getUserPermissions(user).actions.canViewTransactions;
};

export const canUserInputIncome = (user: User | null | undefined): boolean => {
  if (!user) return false;
  if (isSuperAdminRole(user.role)) return true;
  return getUserPermissions(user).actions.canInputIncome;
};

export const canUserInputExpenses = (user: User | null | undefined): boolean => {
  if (!user) return false;
  if (isSuperAdminRole(user.role)) return true;
  return getUserPermissions(user).actions.canInputExpenses;
};

export const canUserEditTransactions = (user: User | null | undefined): boolean => {
  if (!user) return false;
  if (isSuperAdminRole(user.role)) return true;
  return getUserPermissions(user).actions.canEditTransactions;
};

export const canUserDeleteTransactions = (user: User | null | undefined): boolean => {
  if (!user) return false;
  if (isSuperAdminRole(user.role)) return true;
  return getUserPermissions(user).actions.canDeleteTransactions;
};

export const canUserViewInventory = (user: User | null | undefined): boolean => {
  if (!user) return false;
  if (isSuperAdminRole(user.role)) return true;
  return getUserPermissions(user).actions.canViewInventory;
};

export const canUserInputInventory = (user: User | null | undefined): boolean => {
  if (!user) return false;
  if (isSuperAdminRole(user.role)) return true;
  return getUserPermissions(user).actions.canInputInventory;
};

export const canUserManageWarehouses = (user: User | null | undefined): boolean => {
  if (!user) return false;
  if (isSuperAdminRole(user.role)) return true;
  return getUserPermissions(user).actions.canManageWarehouses;
};

export interface User {
  id: string;
  tenantId: string;
  email: string;
  fullName: string;
  role: UserRole;
  /** Custom granular navigation tab visibility and action permissions */
  permissions?: UserPermissions;
  /** PBKDF2 hash + salt (base64). Plaintext passwords are never stored. */
  passwordHash?: string;
  passwordSalt?: string;
  mustChangePassword?: boolean;
  avatarUrl?: string;
  lastLoginAt?: string;
}

export interface DocumentVersion {
  versionNumber: number;
  documentNumber?: string;
  fileHash: string;
  uploadedAt: string;
  uploadedByName: string;
  fileName: string;
  fileSizeBytes: number;
  fileDataUrl?: string;
}

export interface DocumentVaultItem {
  id: string;
  tenantId: string;
  documentCode?: string; // Fixed Code 1..13 for Class A
  documentName: string;
  documentNumber?: string;
  category: DocCategory;
  procurementApplicability: ProcurementType[];
  legalBasisReference: string;
  versionNumber: number;
  fileHash: string;
  fileSizeBytes: number;
  fileName?: string;
  fileDataUrl?: string;
  issuedDate?: string;
  expiryDate?: string;
  status: DocStatus;
  uploadedByName: string;
  isOptional: boolean;
  requiresIssueDate: boolean;
  requiresExpiryDate: boolean;
  conditionalRuleNote?: string;
  // Project Identification Link
  projectId?: string;
  projectTitle?: string;
  philgepsRefNo?: string;
  // Revision History
  previousVersions?: DocumentVersion[];
}

export interface OpportunityPdfAttachment {
  fileName: string;
  fileSizeBytes: number;
  uploadedAt: string;
  fileDataUrl?: string;
}

export interface PhilGEPSOpportunity {
  id: string;
  philgepsRefNo: string;
  projectReferenceNumber: string;
  solicitationNumber: string;
  areaOfDelivery?: string;
  sector?: SectorType;
  title: string;
  procuringEntity: string;
  procuringEntityContactNumber?: string;
  procuringEntityAddress?: string;
  procuringEntityEmail?: string;
  procuringEntityPosition?: string;
  procuringEntityContactPerson?: string;
  headOfProcuringEntity?: string;
  headOfProcuringEntityPosition?: string;
  procurementType: ProcurementType;
  legalRegime: LegalRegime;
  approvedBudget: number;
  dateCreated?: string;
  datePublished?: string;
  preBidConferenceDatetime?: string;
  submissionDeadlineDatetime?: string;
  submissionDeadline: string;
  bidOpeningDate: string;
  pdfFileName?: string;
  pdfFileSize?: number;
  pdfFileDataUrl?: string;
  status: "OPEN" | "CLOSED" | "AWARDED" | "AWARDED_TO_OTHERS" | "CANCELLED";
  location: string;
  description: string;
  pdfAttachments?: {
    bidBulletin?: OpportunityPdfAttachment;
    supplementalDocs?: OpportunityPdfAttachment;
    procuringEntityDocs?: OpportunityPdfAttachment;
    receiptOfBidDocs?: OpportunityPdfAttachment;
    /** Terms of Reference PDF supplied by the procuring entity (reference only, never merged into bid envelopes). */
    termsOfReference?: OpportunityPdfAttachment;
  };
}

export interface ChecklistRequirement {
  id: string;
  requirementCode: string;
  requirementName: string;
  envelope: "ENVELOPE_1_ELIGIBILITY_TECHNICAL" | "ENVELOPE_2_FINANCIAL";
  isMandatory: boolean;
  legalRegime: LegalRegime;
  status:
    | "MISSING"
    | "ATTACHED"
    | "VERIFIED_VALID"
    | "EXPIRED"
    | "NOT_APPLICABLE";
  linkedDocId?: string;
}

export interface BidPackage {
  id: string;
  tenantId: string;
  opportunityId: string;
  opportunityTitle: string;
  philgepsRefNo: string;
  procuringEntity: string;
  procurementType: ProcurementType;
  approvedBudget: number;
  bidPriceOffered?: number;
  assignedManagerName: string;
  status: BidLifecycleStatus;
  checklists: ChecklistRequirement[];
  updatedAt: string;
}
