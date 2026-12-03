import { describe, it, expect } from 'vitest';
import {
  User,
  UserPermissions,
  getDefaultPermissionsForRole,
  getUserPermissions,
  hasTabAccess,
  isSuperAdminRole,
  canUserCreateDocs,
  canUserEditDocs,
  canUserDeleteDocs,
  canUserViewTransactions,
  canUserInputIncome,
  canUserInputExpenses,
  canUserEditTransactions,
  canUserDeleteTransactions,
  canUserViewInventory,
  canUserInputInventory,
  canUserManageWarehouses,
} from '../../types';

describe('User Access Control & Granular Permissions', () => {
  const superAdminUser: User = {
    id: 'user-owner',
    tenantId: 'tenant-1',
    email: 'owner@company.ph',
    fullName: 'Company Owner',
    role: 'COMPANY_OWNER',
  };

  const sysAdminUser: User = {
    id: 'user-admin',
    tenantId: 'tenant-1',
    email: 'admin@company.ph',
    fullName: 'System Admin',
    role: 'SYSTEM_ADMIN',
  };

  it('identifies Super Admin roles correctly and gives them complete unrestricted access', () => {
    expect(isSuperAdminRole('COMPANY_OWNER')).toBe(true);
    expect(isSuperAdminRole('SYSTEM_ADMIN')).toBe(true);
    expect(isSuperAdminRole('HIGHER_MANAGER')).toBe(false);
    expect(isSuperAdminRole('ESTIMATOR')).toBe(false);
    expect(isSuperAdminRole('BID_MANAGER')).toBe(false);
    expect(isSuperAdminRole('DOCUMENT_PREPARER')).toBe(false);

    expect(hasTabAccess(superAdminUser, 'dashboard')).toBe(true);
    expect(hasTabAccess(superAdminUser, 'settings')).toBe(true);
    expect(hasTabAccess(superAdminUser, 'ledger')).toBe(true);
    expect(hasTabAccess(superAdminUser, 'inventory')).toBe(true);
    expect(hasTabAccess(superAdminUser, 'audit-trail')).toBe(true);
    expect(canUserCreateDocs(superAdminUser)).toBe(true);
    expect(canUserInputIncome(superAdminUser)).toBe(true);
    expect(canUserInputExpenses(superAdminUser)).toBe(true);
    expect(canUserManageWarehouses(superAdminUser)).toBe(true);

    expect(hasTabAccess(sysAdminUser, 'settings')).toBe(true);
    expect(canUserInputIncome(sysAdminUser)).toBe(true);
  });

  it('satisfies User 1 scenario: can create documents and create transactions', () => {
    const user1: User = {
      id: 'user-1',
      tenantId: 'tenant-1',
      email: 'user1@company.ph',
      fullName: 'User One (Doc & Tx Creator)',
      role: 'DOCUMENT_PREPARER',
      permissions: {
        tabs: {
          dashboard: true,
          pow: true,
          opportunities: true,
          'project-profile': true,
          vault: true,
          bids: true,
          payments: true,
          ledger: true,
          inventory: true,
          'audit-trail': true,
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
          canManageWarehouses: false,
        },
      },
    };

    expect(canUserCreateDocs(user1)).toBe(true);
    expect(canUserInputIncome(user1)).toBe(true);
    expect(canUserInputExpenses(user1)).toBe(true);
    expect(canUserEditTransactions(user1)).toBe(true);
    expect(canUserDeleteTransactions(user1)).toBe(false);
    expect(hasTabAccess(user1, 'vault')).toBe(true);
    expect(hasTabAccess(user1, 'ledger')).toBe(true);
    expect(hasTabAccess(user1, 'settings')).toBe(false);
  });

  it('satisfies User 2 scenario: viewing only, can edit or see transactions, cannot input income or create docs', () => {
    const user2: User = {
      id: 'user-2',
      tenantId: 'tenant-1',
      email: 'user2@company.ph',
      fullName: 'User Two (Auditor / Reviewer)',
      role: 'ESTIMATOR',
      permissions: {
        tabs: {
          dashboard: true,
          pow: true,
          opportunities: true,
          'project-profile': true,
          vault: true,
          bids: true,
          payments: true,
          ledger: true,
          inventory: true,
          'audit-trail': true,
          covers: true,
          forms: true,
          profile: true,
          settings: false,
        },
        actions: {
          canCreateDocuments: false, // Cannot create docs
          canEditDocuments: false,
          canDeleteDocuments: false,
          canViewTransactions: true, // Can see transactions
          canInputIncome: false,      // Cannot input income
          canInputExpenses: false,    // Cannot input expenses
          canEditTransactions: true,  // Can edit transactions
          canDeleteTransactions: false,
          canViewInventory: true,
          canInputInventory: false,
          canManageWarehouses: false,
        },
      },
    };

    expect(canUserCreateDocs(user2)).toBe(false);
    expect(canUserInputIncome(user2)).toBe(false);
    expect(canUserInputExpenses(user2)).toBe(false);
    expect(canUserViewTransactions(user2)).toBe(true);
    expect(canUserEditTransactions(user2)).toBe(true);
  });

  it('satisfies User 3 scenario: restrict which icon they can see and access', () => {
    const user3: User = {
      id: 'user-3',
      tenantId: 'tenant-1',
      email: 'user3@company.ph',
      fullName: 'User Three (Restricted Navigation)',
      role: 'DOCUMENT_PREPARER',
      permissions: {
        tabs: {
          dashboard: false,
          pow: true,
          opportunities: false,
          'project-profile': true,
          vault: false,
          bids: false,
          payments: false,
          ledger: false,
          inventory: true,
          'audit-trail': false,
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
          canInputExpenses: false,
          canEditTransactions: false,
          canDeleteTransactions: false,
          canViewInventory: true,
          canInputInventory: false,
          canManageWarehouses: false,
        },
      },
    };

    // Permitted modules
    expect(hasTabAccess(user3, 'pow')).toBe(true);
    expect(hasTabAccess(user3, 'project-profile')).toBe(true);
    expect(hasTabAccess(user3, 'inventory')).toBe(true);

    // Restricted modules are completely blocked
    expect(hasTabAccess(user3, 'dashboard')).toBe(false);
    expect(hasTabAccess(user3, 'opportunities')).toBe(false);
    expect(hasTabAccess(user3, 'vault')).toBe(false);
    expect(hasTabAccess(user3, 'bids')).toBe(false);
    expect(hasTabAccess(user3, 'payments')).toBe(false);
    expect(hasTabAccess(user3, 'ledger')).toBe(false);
    expect(hasTabAccess(user3, 'covers')).toBe(false);
    expect(hasTabAccess(user3, 'forms')).toBe(false);
    expect(hasTabAccess(user3, 'profile')).toBe(false);
    expect(hasTabAccess(user3, 'settings')).toBe(false);
  });

  it('satisfies User 4 scenario: can input expenses / inventory but CANNOT input income', () => {
    const user4: User = {
      id: 'user-4',
      tenantId: 'tenant-1',
      email: 'user4@company.ph',
      fullName: 'User Four (Expenses & Inventory Specialist)',
      role: 'ESTIMATOR',
      permissions: {
        tabs: {
          dashboard: true,
          pow: true,
          opportunities: true,
          'project-profile': true,
          vault: true,
          bids: false,
          payments: false,
          ledger: true,
          inventory: true,
          'audit-trail': false,
          covers: false,
          forms: false,
          profile: true,
          settings: false,
        },
        actions: {
          canCreateDocuments: true,
          canEditDocuments: true,
          canDeleteDocuments: false,
          canViewTransactions: true,
          canInputIncome: false,     // STRICTLY CANNOT INPUT INCOME
          canInputExpenses: true,    // CAN INPUT EXPENSES
          canEditTransactions: true,
          canDeleteTransactions: false,
          canViewInventory: true,
          canInputInventory: true,   // CAN INPUT INVENTORY
          canManageWarehouses: true, // CAN MANAGE WAREHOUSES
        },
      },
    };

    expect(canUserInputIncome(user4)).toBe(false);
    expect(canUserInputExpenses(user4)).toBe(true);
    expect(canUserInputInventory(user4)).toBe(true);
    expect(canUserManageWarehouses(user4)).toBe(true);
    expect(canUserViewTransactions(user4)).toBe(true);
    expect(hasTabAccess(user4, 'ledger')).toBe(true);
    expect(hasTabAccess(user4, 'inventory')).toBe(true);
  });

  it('falls back seamlessly to role defaults when user permissions are omitted (backward compatible)', () => {
    const legacyUser: User = {
      id: 'legacy-prep',
      tenantId: 'tenant-1',
      email: 'legacy@company.ph',
      fullName: 'Legacy Preparer',
      role: 'DOCUMENT_PREPARER',
    };

    const perms = getUserPermissions(legacyUser);
    expect(perms.actions.canCreateDocuments).toBe(true);
    expect(perms.actions.canInputIncome).toBe(false);
    expect(perms.actions.canInputExpenses).toBe(false);
    expect(perms.tabs.vault).toBe(true);
    expect(perms.tabs.ledger).toBe(false);
    expect(perms.tabs.settings).toBe(false);
  });

  it('correctly configures and enforces PROJECT_ENGINEER permissions', () => {
    const peUser: User = {
      id: 'pe-1',
      tenantId: 'tenant-1',
      email: 'engineer@company.ph',
      fullName: 'Engr. Dexter S. Tan',
      role: 'PROJECT_ENGINEER',
    };

    const perms = getUserPermissions(peUser);
    expect(perms.tabs.pow).toBe(true);
    expect(perms.tabs['project-profile']).toBe(true);
    expect(perms.tabs.transport).toBe(true);
    expect(perms.tabs.inventory).toBe(true);
    expect(perms.tabs.ledger).toBe(false); // General ledger hidden
    expect(perms.tabs.settings).toBe(false);

    expect(perms.actions.canInputIncome).toBe(false); // Income blocked
    expect(perms.actions.canInputExpenses).toBe(true); // Site & fuel/PMS expenses permitted
    expect(perms.actions.canDispatchVehicles).toBe(true);
    expect(perms.actions.canRecordMaintenance).toBe(true);
    expect(hasTabAccess(peUser, 'transport')).toBe(true);
    expect(hasTabAccess(peUser, 'ledger')).toBe(false);
  });

  it('correctly configures and enforces FLEET_OFFICER permissions', () => {
    const fleetUser: User = {
      id: 'fleet-1',
      tenantId: 'tenant-1',
      email: 'logistics@company.ph',
      fullName: 'Fleet Officer Cruz',
      role: 'FLEET_OFFICER',
    };

    const perms = getUserPermissions(fleetUser);
    expect(perms.tabs.transport).toBe(true);
    expect(perms.tabs.inventory).toBe(true);
    expect(perms.tabs.ledger).toBe(false);
    expect(perms.tabs.pow).toBe(false);

    expect(perms.actions.canInputIncome).toBe(false);
    expect(perms.actions.canInputExpenses).toBe(true);
    expect(perms.actions.canDispatchVehicles).toBe(true);
    expect(perms.actions.canRecordMaintenance).toBe(true);
    expect(perms.actions.canCreateDocuments).toBe(false);
  });

  it('correctly configures and enforces ACCOUNTANT permissions', () => {
    const accUser: User = {
      id: 'acc-1',
      tenantId: 'tenant-1',
      email: 'finance@company.ph',
      fullName: 'CPA Maria Santos',
      role: 'ACCOUNTANT',
    };

    const perms = getUserPermissions(accUser);
    expect(perms.tabs.ledger).toBe(true);
    expect(perms.tabs.payments).toBe(true);
    expect(perms.tabs['audit-trail']).toBe(false);
    expect(perms.tabs.settings).toBe(false);

    expect(perms.actions.canInputIncome).toBe(true);
    expect(perms.actions.canInputExpenses).toBe(true);
    expect(perms.actions.canEditTransactions).toBe(true);
    expect(perms.actions.canDispatchVehicles).toBe(false);
  });

  it('correctly configures and enforces VIEWER (read-only) permissions', () => {
    const viewerUser: User = {
      id: 'viewer-1',
      tenantId: 'tenant-1',
      email: 'auditor@company.ph',
      fullName: 'Internal Auditor Reyes',
      role: 'VIEWER',
    };

    const perms = getUserPermissions(viewerUser);
    expect(perms.tabs.dashboard).toBe(true);
    expect(perms.tabs.transport).toBe(true);
    expect(perms.tabs.ledger).toBe(false);
    expect(perms.tabs.settings).toBe(false);

    expect(perms.actions.canCreateDocuments).toBe(false);
    expect(perms.actions.canInputIncome).toBe(false);
    expect(perms.actions.canInputExpenses).toBe(false);
    expect(perms.actions.canDispatchVehicles).toBe(false);
    expect(perms.actions.canRecordMaintenance).toBe(false);
  });
});
