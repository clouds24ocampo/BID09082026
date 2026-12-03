import { describe, it, expect } from 'vitest';
import { savedTemplateHasContent, scopedKeyVariants } from '../vaultDocMatch';
import { sortMergedPackages, folderCopyLabel, type MergedBidPackageRecord } from '../mergedBidPackages';

describe('Add-documents readiness for Org Chart / Key Personnel / Major Equipment', () => {
  it('finds the key templates save under (sanitized ref, raw ref, or opportunity id)', () => {
    const v = scopedKeyVariants('bidocs_org_chart_t1_PH-2024/001', 'PH-2024/001', 'opp-9');
    expect(v).toContain('bidocs_org_chart_t1_PH-2024/001');
    expect(v).toContain('bidocs_org_chart_t1_PH_2024_001');
    expect(v).toContain('bidocs_org_chart_t1_opp-9');
    expect(scopedKeyVariants('bidocs_x', '')).toEqual(['bidocs_x']);
  });

  it('Org Chart: template saves a bare array of nodes', () => {
    expect(savedTemplateHasContent('ORGANIZATIONAL_CHART', [{ id: 'n1', name: 'Juan', position: 'PM' }])).toBe(true);
    expect(savedTemplateHasContent('ORGANIZATIONAL_CHART', [])).toBe(false);
  });

  it('Key Personnel: template saves pages of cols', () => {
    expect(savedTemplateHasContent('KEY_PERSONNEL', [{ id: 'page-1', cols: [{ id: 'c', name: 'Vin Ocampo', position: 'PM' }] }])).toBe(true);
    expect(savedTemplateHasContent('KEY_PERSONNEL', [{ id: 'page-1', cols: [{ id: 'c', name: '', prcLicenseNo: '' }] }])).toBe(false);
  });

  it('Major Equipment: template saves a bare array of rows', () => {
    expect(savedTemplateHasContent('MAJOR_EQUIPMENT', [{ id: 'e', description: 'Backhoe', modelCapacity: '' }])).toBe(true);
    expect(savedTemplateHasContent('MAJOR_EQUIPMENT', [{ id: 'e', description: ' ' }])).toBe(false);
  });
});

describe('Merged packages order: ORIGINAL, COPY 1, COPY 2', () => {
  const rec = (folderCopy: MergedBidPackageRecord['folderCopy'], envelope: MergedBidPackageRecord['envelope'], mergedAt: string) =>
    ({ id: `${folderCopy}${envelope}`, folderCopy, envelope, mergedAt } as MergedBidPackageRecord);
  it('sorts by copy, then envelope', () => {
    const sorted = sortMergedPackages([
      rec('COPY_2', 'ENVELOPE_1', '2026-01-03'), rec('ORIGINAL', 'ENVELOPE_2', '2026-01-01'),
      rec('COPY_1', 'ENVELOPE_1', '2026-01-02'), rec('ORIGINAL', 'ENVELOPE_1', '2026-01-01'),
    ]);
    expect(sorted.map(p => `${p.folderCopy}/${p.envelope}`)).toEqual([
      'ORIGINAL/ENVELOPE_1', 'ORIGINAL/ENVELOPE_2', 'COPY_1/ENVELOPE_1', 'COPY_2/ENVELOPE_1',
    ]);
    expect(folderCopyLabel('COPY_1')).toBe('COPY 1');
  });
});
