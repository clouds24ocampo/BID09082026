import { describe, it, expect, beforeEach } from 'vitest';
import {
  projectDocBlobKey, projectDocMetaKey, saveProjectDoc, loadProjectDocBlob, loadProjectDocMeta, deleteProjectDoc, ProjectDocCategory,
} from '../projectDocStore';
import { isProjectScopedKey, purgeProjectData, collectUntenantedBlobKeys, saveVaultItems, loadVaultItems, loadPdfData, savePdfData } from '../vaultIndexedDB';
import { PAYMENT_DOC_ROWS } from '../paymentDocsCatalog';
import { STATUTORY_DOCUMENT_SLOTS, FINAL_PAYMENT_DOC_SLOTS } from '../../components/projects/ProjectProfileView';

const store: Record<string, string> = {};
beforeEach(() => {
  Object.keys(store).forEach((k) => delete store[k]);
  (globalThis as any).localStorage = {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = String(v); },
    removeItem: (k: string) => { delete store[k]; },
    key: (i: number) => Object.keys(store)[i] ?? null,
    get length() { return Object.keys(store).length; },
  };
});

const file = (label: string) => ({ dataUrl: `data:application/pdf;base64,${btoa(label)}`, fileName: `${label}.pdf`, sizeBytes: label.length });
const CATS: ProjectDocCategory[] = ['WIN_DOCS', 'FINAL_PAYMENT', 'STATUTORY'];

describe('project document slots: tenant + project + category scoped', () => {
  it('blob and meta keys embed category, tenant, project and slot', () => {
    expect(projectDocBlobKey('WIN_DOCS', 'ten-1', 'PH-1', 'noa')).toBe('proj_win_docs_ten-1_PH-1_noa');
    expect(projectDocMetaKey('FINAL_PAYMENT', 'ten-1', 'PH-1')).toBe('bidocs_final_payment_docs_ten-1_PH-1');
    const keys = new Set<string>();
    for (const c of CATS) for (const t of ['ten-1', 'ten-2']) for (const p of ['PH-1', 'PH-2']) for (const s of ['a', 'b']) keys.add(projectDocBlobKey(c, t, p, s));
    expect(keys.size).toBe(3 * 2 * 2 * 2);
  });

  it('each project / tenant / category keeps its own file in the same slot', async () => {
    const combos: [ProjectDocCategory, string, string][] = [
      ['STATUTORY', 'ten-1', 'PH-1'], ['STATUTORY', 'ten-1', 'PH-2'], ['STATUTORY', 'ten-2', 'PH-1'], ['FINAL_PAYMENT', 'ten-1', 'PH-1'], ['WIN_DOCS', 'ten-1', 'PH-1'],
    ];
    for (const [c, t, p] of combos) await saveProjectDoc(c, t, p, 'swa', 'Slot', file(`${c}-${t}-${p}`));
    for (const [c, t, p] of combos) {
      expect(await loadProjectDocBlob(c, t, p, 'swa'), `${c}-${t}-${p}`).toBe(file(`${c}-${t}-${p}`).dataUrl);
      expect(loadProjectDocMeta(c, t, p).swa.fileName).toBe(`${c}-${t}-${p}.pdf`);
    }
    expect(Object.keys(loadProjectDocMeta('STATUTORY', 'ten-1', 'PH-3'))).toEqual([]);
  });

  it('re-saving (upload or regenerate) replaces the slot; delete clears only that slot; meta never holds the file', async () => {
    await saveProjectDoc('STATUTORY', 'ten-1', 'PH-1', 'fpl', 'Final Payment Letter', file('generated-v1'));
    await saveProjectDoc('STATUTORY', 'ten-1', 'PH-1', 'fpl', 'Final Payment Letter', file('uploaded-v2'));
    await saveProjectDoc('STATUTORY', 'ten-1', 'PH-1', 'swa', 'SWA', file('swa'));
    expect(await loadProjectDocBlob('STATUTORY', 'ten-1', 'PH-1', 'fpl')).toBe(file('uploaded-v2').dataUrl);
    expect(loadProjectDocMeta('STATUTORY', 'ten-1', 'PH-1').fpl.fileName).toBe('uploaded-v2.pdf');
    expect(store[projectDocMetaKey('STATUTORY', 'ten-1', 'PH-1')]).not.toContain('base64');
    const meta = await deleteProjectDoc('STATUTORY', 'ten-1', 'PH-1', 'fpl');
    expect(Object.keys(meta)).toEqual(['swa']);
    expect(await loadProjectDocBlob('STATUTORY', 'ten-1', 'PH-1', 'fpl')).toBeUndefined();
    expect(await loadProjectDocBlob('STATUTORY', 'ten-1', 'PH-1', 'swa')).toBe(file('swa').dataUrl);
  });

  it('the same slot name in different categories never collides (WIN_DOCS vs FINAL_PAYMENT vs STATUTORY)', async () => {
    for (const c of CATS) await saveProjectDoc(c, 'ten-1', 'PH-1', 'shared_slot', 'x', file(c));
    for (const c of CATS) expect(await loadProjectDocBlob(c, 'ten-1', 'PH-1', 'shared_slot')).toBe(file(c).dataUrl);
  });
});

describe('payment checklist rows map to the right slot', () => {
  it('upload rows point at their own category: win-doc slots never in FINAL_PAYMENT and vice versa', () => {
    const win = PAYMENT_DOC_ROWS.filter((r) => r.source.kind === 'upload' && r.source.category === 'WIN_DOCS').map((r) => (r.source as any).slot);
    expect(win.sort()).toEqual(['dole_cert', 'performance_bond']);
    for (const r of PAYMENT_DOC_ROWS) {
      if (r.source.kind === 'upload' && r.source.category === 'FINAL_PAYMENT') expect(FINAL_PAYMENT_DOC_SLOTS.some((s) => s.key === (r.source as any).slot)).toBe(true);
    }
  });

  it('labels line up with the slot they use', () => {
    const slotOf = (key: string) => (PAYMENT_DOC_ROWS.find((r) => r.key === key)!.source as any);
    const name = (type: string) => STATUTORY_DOCUMENT_SLOTS.find((s) => s.templateType === type)!.name.toLowerCase();
    expect(name(slotOf('a_letter').type)).toContain('final payment letter');
    expect(name(slotOf('a_swa').type)).toContain('work accomplished');
    expect(name(slotOf('a_sote').type)).toContain('time elapsed');
    expect(name(slotOf('a_affidavit').type)).toContain('affidavit');
    expect(name(slotOf('a_lmec').type)).toContain('labor, materials');
    expect(name(slotOf('b_asbuilt').type)).toContain('as-built');
    expect(name(slotOf('b_tests').type)).toContain('materials testing');
    expect(name(slotOf('b_photos').type)).toContain('photo');
    expect(name(slotOf('c_pert').type)).toContain('pert');
    expect(name(slotOf('d_manpower').type)).toContain('manpower');
    expect(name(slotOf('d_equipment').type)).toContain('equipment');
    expect(name(slotOf('d_method').type)).toContain('method');
    expect(name(slotOf('e_warranty').type)).toContain('warranty');
    expect(name(slotOf('f_turnover').type)).toContain('turn-over');
    expect(slotOf('a_tax').slot).toBe('bir_tax_clearance');
    expect(slotOf('e_perf').slot).toBe('performance_bond');
    expect(slotOf('d_cshp').slot).toBe('dole_cert');
  });

  it('only the two reconciliation rows share a slot (back-up computations and retention computation both use FRS)', () => {
    const byslot: Record<string, string[]> = {};
    for (const r of PAYMENT_DOC_ROWS) {
      const k = r.source.kind === 'template' ? `STATUTORY:${r.source.type.toLowerCase()}` : `${r.source.category}:${r.source.slot}`;
      (byslot[k] ||= []).push(r.key);
    }
    const shared = Object.entries(byslot).filter(([, v]) => v.length > 1);
    expect(shared).toEqual([['STATUTORY:frs', ['a_backup', 'e_retention']]]);
  });
});

describe('deleting a project removes its files and nothing else', () => {
  const T = 'ten-1';
  it('key matcher respects tenant, project boundaries (PH-1 vs PH-10) and opportunity attachments', () => {
    const p = { id: 'opp-1', refs: ['PH-1'] };
    for (const k of [
      'bidocs_win_docs_ten-1_PH-1', 'proj_statutory_ten-1_PH-1_swa', 'boq_ten-1_PH-1', 'boq_ten-1_opp-1', 'tech_specs_brochure_ten-1_PH-1',
      'merged_ten-1_PH-1_ORIGINAL_TECHNICAL_LEGAL', 'op_pdf_opp-1', 'op_att_opp-1_bidBulletin', 'bidocs_package_items_ten-1_PH-1',
    ]) expect(isProjectScopedKey(k, T, p), k).toBe(true);
    for (const k of [
      'bidocs_win_docs_ten-1_PH-10', 'proj_statutory_ten-1_PH-10_swa', 'boq_ten-2_PH-1', 'proj_statutory_ten-1_PH-2_swa', 'op_pdf_opp-10', 'doc-doc-3-1700000000000',
      'bidocs_vault_items_ten-1', 'bidocs_opportunities_ten-1',
    ]) expect(isProjectScopedKey(k, T, p), k).toBe(false);
  });

  it('purgeProjectData clears this project\'s records and tagged vault forms, keeps other projects, tenants and corporate documents', async () => {
    const mine = { id: 'opp-1', refs: ['PH-1'] };
    Object.assign(store, {
      'bidocs_win_docs_ten-1_PH-1': '{}', 'bidocs_statutory_docs_ten-1_PH-1': '{}', 'bidocs_package_items_ten-1_PH-1': '[]', 'bidocs_merged_packages_ten-1_PH-1': '[]',
      'bidocs_win_docs_ten-1_PH-2': '{}', 'bidocs_win_docs_ten-1_PH-10': '{}', 'bidocs_win_docs_ten-2_PH-1': '{}', 'bidocs_opportunities_ten-1': '[]', 'other_ten-1_PH-1': 'x',
    });
    const mk = (id: string, code: string, ref?: string) => ({ id, tenantId: T, documentCode: code, documentName: id, philgepsRefNo: ref, category: 'TECHNICAL' });
    await saveVaultItems([mk('form-mine', 'SEC-VI', 'PH-1'), mk('form-other', 'SEC-VI', 'PH-2'), mk('doc-doc-3-1', 'DOC-3', 'PH-1'), mk('doc-doc-1-1', 'DOC-1')], T);
    await purgeProjectData(T, mine);
    expect(Object.keys(store).sort()).toEqual(['bidocs_opportunities_ten-1', 'bidocs_vault_items_ten-1', 'bidocs_win_docs_ten-1_PH-10', 'bidocs_win_docs_ten-1_PH-2', 'bidocs_win_docs_ten-2_PH-1', 'other_ten-1_PH-1']);
    expect((await loadVaultItems(T)).map((i) => i.id).sort()).toEqual(['doc-doc-1-1', 'doc-doc-3-1', 'form-other']);
  });

  it('company delete also reaches blobs that carry no tenant id in their key', async () => {
    store['bidocs_completed_notarized_ten-1'] = JSON.stringify([{ id: 'completed-secvi-111' }, { id: 'notarized-oss-222' }]);
    store['bidocs_package_items_ten-1_PH-1'] = JSON.stringify([{ id: 'pkg-c1-pkg-333-ab', code: 'X' }, { id: 'pkg-444-cd' }]);
    store['bidocs_key_personnel_ten-1_PH-1'] = JSON.stringify({ labors: [{ resume: 'resume_col1_555' }] });
    store['bidocs_package_items_ten-2_PH-9'] = JSON.stringify([{ id: 'pkg-999-zz' }]);
    const keys = collectUntenantedBlobKeys('ten-1');
    for (const k of ['completed-secvi-111', 'notarized-oss-222', 'pkg-c1-pkg-333-ab', 'pkg-333-ab', 'pkg-444-cd', 'resume_col1_555']) expect(keys, k).toContain(k);
    expect(keys).not.toContain('pkg-999-zz');
    await savePdfData('x', 'y'); // storage layer still usable
    expect(await loadPdfData('x')).toBe('y');
  });
});
