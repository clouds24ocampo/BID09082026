import { describe, it, expect } from 'vitest';

// minimal localStorage for the adapter constructor
(globalThis as any).localStorage = {
  getItem: () => null, setItem: () => undefined, removeItem: () => undefined, key: () => null, length: 0,
};

import { BrowserLocal } from '../localAdapter';
import { entryKey } from '../../utils/ledgerStore';

describe('ledger data is picked up by sync', () => {
  const local = new BrowserLocal('ten-1');

  it('each ledger entry and project budget is its own synced key (no cross-device overwrite)', () => {
    expect(local.keysForStorageWrite(entryKey('ten-1', 'abc'))).toEqual([`ls:${entryKey('ten-1', 'abc')}`]);
    expect(local.keysForStorageWrite(entryKey('ten-1', 'xyz'))).toEqual([`ls:${entryKey('ten-1', 'xyz')}`]);
    expect(local.keysForStorageWrite('bidocs_ledgerbudget_ten-1_opp-1')).toEqual(['ls:bidocs_ledgerbudget_ten-1_opp-1']);
  });

  it('another company\'s ledger is never synced from this device', () => {
    expect(local.keysForStorageWrite(entryKey('ten-2', 'abc'))).toEqual([]);
  });

  it('receipt files are synced with the company data', () => {
    const id = 'ledger_rcpt_ten-1_abc_0_k1';
    expect(local.keysForVaultEvent({ type: 'blob-saved', id })).toEqual([`blob:${id}`]);
    expect(local.keysForVaultEvent({ type: 'blob-saved', id: 'ledger_rcpt_ten-2_abc_0_k1' })).toEqual([]);
  });
});
