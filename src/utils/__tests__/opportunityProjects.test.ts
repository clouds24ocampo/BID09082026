import { describe, it, expect, beforeEach } from 'vitest';
import {
  getOpportunityProjects,
  parseOpportunityList,
  computeProjectBidDocsProgress,
} from '../opportunityProjects';

// Simple in-memory localStorage mock for Node test environment
const mockStorage: Record<string, string> = {};
const localStorageMock = {
  getItem: (key: string) => mockStorage[key] || null,
  setItem: (key: string, value: string) => { mockStorage[key] = value; },
  removeItem: (key: string) => { delete mockStorage[key]; },
  clear: () => { Object.keys(mockStorage).forEach(k => delete mockStorage[k]); },
  key: (i: number) => Object.keys(mockStorage)[i] || null,
  get length() { return Object.keys(mockStorage).length; }
};

if (typeof globalThis.localStorage === 'undefined') {
  Object.defineProperty(globalThis, 'localStorage', {
    value: localStorageMock,
    writable: true
  });
}

describe('opportunityProjects - Strict Tenant Data Isolation', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('never falls back to a legacy global list or another tenant', () => {
    const opp = [{ id: 'opp-9', projectReferenceNumber: 'PRJ-LEAK', title: 'Leak', procuringEntity: 'X' }];
    localStorage.setItem('bidocs_opportunities', JSON.stringify(opp));
    localStorage.setItem('bidocs_opportunities_tenantA', JSON.stringify(opp));

    expect(getOpportunityProjects('tenantB')).toHaveLength(0);
    expect(getOpportunityProjects(undefined)).toHaveLength(0);
  });

  it('should retrieve opportunities strictly scoped to tenantA', () => {
    const oppTenantA = [
      { id: 'opp-1', projectReferenceNumber: 'PRJ-2026-A1', title: 'Project A1', procuringEntity: 'Agency A' }
    ];
    const oppTenantB = [
      { id: 'opp-2', projectReferenceNumber: 'PRJ-2026-B1', title: 'Project B1', procuringEntity: 'Agency B' }
    ];

    localStorage.setItem('bidocs_opportunities_tenantA', JSON.stringify(oppTenantA));
    localStorage.setItem('bidocs_opportunities_tenantB', JSON.stringify(oppTenantB));

    const resultA = getOpportunityProjects('tenantA');
    expect(resultA).toHaveLength(1);
    expect(resultA[0].refNo).toBe('PRJ-2026-A1');
    expect(resultA[0].title).toBe('Project A1');

    const resultB = getOpportunityProjects('tenantB');
    expect(resultB).toHaveLength(1);
    expect(resultB[0].refNo).toBe('PRJ-2026-B1');
  });

  it('should prevent cross-tenant data leakage', () => {
    const oppTenantB = [
      { id: 'opp-secret', projectReferenceNumber: 'PRJ-SECRET', title: 'Secret B Project', procuringEntity: 'Agency B' }
    ];

    localStorage.setItem('bidocs_opportunities_tenantB', JSON.stringify(oppTenantB));

    const resultA = getOpportunityProjects('tenantA');
    expect(resultA).toHaveLength(0);
  });

  it('should prefer PhilGEPS reference number when both refs exist', () => {
    const oppTenantA = [
      {
        id: 'opp-1',
        projectReferenceNumber: 'PRJ-2026-A1',
        philgepsRefNo: 'PHILGEPS-2026-0001',
        title: 'Project A1',
        procuringEntity: 'Agency A'
      }
    ];

    localStorage.setItem('bidocs_opportunities_tenantA', JSON.stringify(oppTenantA));

    const resultA = getOpportunityProjects('tenantA');
    expect(resultA).toHaveLength(1);
    expect(resultA[0].refNo).toBe('PHILGEPS-2026-0001');
  });
});

describe('parseOpportunityList', () => {
  it('returns [] for null, empty, bad JSON and non-arrays', () => {
    expect(parseOpportunityList(null)).toEqual([]);
    expect(parseOpportunityList('')).toEqual([]);
    expect(parseOpportunityList('{bad')).toEqual([]);
    expect(parseOpportunityList('{"a":1}')).toEqual([]);
  });

  it('drops null and primitive entries but keeps objects', () => {
    expect(parseOpportunityList(JSON.stringify([null, 5, 'x', { id: 'a' }]))).toEqual([{ id: 'a' }]);
  });
});

describe('computeProjectBidDocsProgress', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('returns 0% progress and Not Started when no documents exist', () => {
    const proj = {
      id: 'opp-101',
      refNo: 'PRJ-101',
      title: 'Bidding Hospital Equipment',
      category: 'Goods',
    };
    const progress = computeProjectBidDocsProgress('tenantA', proj);
    expect(progress.percentage).toBe(0);
    expect(progress.createdCount).toBe(0);
    expect(progress.isComplete).toBe(false);
    expect(progress.hasMergedPackage).toBe(false);
    expect(progress.statusLabel).toContain('0%');
  });

  it('computes partial progress when legal forms or POW are created', () => {
    const proj = {
      id: 'opp-102',
      philgepsRefNo: 'PHILGEPS-102',
      title: 'School Building Construction',
      category: 'Infrastructure',
    };

    localStorage.setItem('bidocs_oss_tenantA_PHILGEPS-102', JSON.stringify({ filled: true }));
    localStorage.setItem('bidocs_boq_tenantA_PHILGEPS-102', JSON.stringify({ filled: true }));
    localStorage.setItem('bidocs_pow_tenantA_PHILGEPS-102', JSON.stringify({ pow: true }));

    const progress = computeProjectBidDocsProgress('tenantA', proj);
    expect(progress.createdCount).toBe(3);
    expect(progress.percentage).toBeGreaterThan(0);
    expect(progress.hasPow).toBe(true);
    expect(progress.completedDocNames).toContain('Omnibus Sworn Statement');
    expect(progress.completedDocNames).toContain('Bill of Quantities (BOQ)');
    expect(progress.completedDocNames).toContain('Program of Works (POW)');
  });

  it('reports 100% and Merged status when package is completed', () => {
    const proj = {
      id: 'opp-103',
      refNo: 'PRJ-103',
      title: 'Road Concreting Project',
      category: 'Infrastructure',
    };

    localStorage.setItem('bidocs_merged_done_tenantA_PRJ-103', 'true');

    const progress = computeProjectBidDocsProgress('tenantA', proj);
    expect(progress.percentage).toBe(100);
    expect(progress.isComplete).toBe(true);
    expect(progress.hasMergedPackage).toBe(true);
    expect(progress.statusLabel).toContain('100%');
  });
});
