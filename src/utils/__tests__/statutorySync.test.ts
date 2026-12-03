import { describe, it, expect, beforeEach } from 'vitest';
import {
  PROJECT_DOCS_EVENT, loadAllProjectDocMetas, loadProjectDocBlob, projectDocBlobKey, projectDocMetaKey, projectDocScope, saveProjectDoc, deleteProjectDoc,
} from '../projectDocStore';
import { PAYMENT_DOC_ROWS } from '../paymentDocsCatalog';
import { createDirectProject, directToOption } from '../opportunityProjects';
import { directToUnified } from '../projectStatus';
import { FINAL_PAYMENT_DOC_SLOTS, STATUTORY_DOCUMENT_SLOTS, WIN_DOC_SLOTS } from '../../components/projects/ProjectProfileView';
import { StatutoryModalHost } from '../../components/vault/templates/StatutoryModalHost';

const mem: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in mem ? mem[k] : null),
  setItem: (k: string, v: string) => { mem[k] = String(v); },
  removeItem: (k: string) => { delete mem[k]; },
  key: (i: number) => Object.keys(mem)[i] ?? null,
  get length() { return Object.keys(mem).length; },
  clear: () => { for (const k of Object.keys(mem)) delete mem[k]; },
};
const events: any[] = [];
(globalThis as any).window = (globalThis as any).window ?? globalThis;
(globalThis as any).CustomEvent = (globalThis as any).CustomEvent ?? class { type: string; detail: any; constructor(t: string, i?: any) { this.type = t; this.detail = i?.detail; } };
const listeners: Record<string, ((e: any) => void)[]> = {};
(globalThis as any).addEventListener = (t: string, f: any) => { (listeners[t] ||= []).push(f); };
(globalThis as any).dispatchEvent = (e: any) => { events.push(e); (listeners[e.type] || []).forEach((f) => f(e)); return true; };

const T = 'ten-1';
const file = (label: string) => ({ dataUrl: `data:application/pdf;base64,${btoa(label)}`, fileName: `${label}.pdf`, sizeBytes: label.length });
beforeEach(() => { localStorage.clear(); events.length = 0; });

describe('Project Status and Payment Documents share one slot catalogue', () => {
  it('every payment checklist row points at a slot Project Status shows, with the same key', () => {
    const statutory = new Set(STATUTORY_DOCUMENT_SLOTS.map((s) => s.key));
    const win = new Set(WIN_DOC_SLOTS.map((s) => s.key));
    const fin = new Set(FINAL_PAYMENT_DOC_SLOTS.map((s) => s.key));
    for (const r of PAYMENT_DOC_ROWS) {
      if (r.source.kind === 'template') expect(statutory.has(r.source.type.toLowerCase()), `${r.key} -> statutory ${r.source.type}`).toBe(true);
      else expect((r.source.category === 'WIN_DOCS' ? win : fin).has(r.source.slot), `${r.key} -> ${r.source.category}/${r.source.slot}`).toBe(true);
    }
  });

  it('every statutory template Project Status can open is one the shared modal host can open (same key = type lowercased)', () => {
    for (const s of STATUTORY_DOCUMENT_SLOTS) expect(s.key).toBe(s.templateType.toLowerCase());
    expect(typeof StatutoryModalHost).toBe('function');
  });

  it('has no duplicate or colliding slot keys inside a category', () => {
    for (const list of [STATUTORY_DOCUMENT_SLOTS, WIN_DOC_SLOTS, FINAL_PAYMENT_DOC_SLOTS]) {
      const keys = list.map((s) => s.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

describe('a document saved in one place shows in the other', () => {
  it('uses the same scope, keys and metadata for a bid project and a direct project', async () => {
    seedDirect();
    const bid = { projectReferenceNumber: 'PH-77', philgepsRefNo: 'PH-77' };
    expect(projectDocScope(bid)).toBe('PH-77');
    const d = (createDirectProject(T, { title: 'T', client: 'C', refNo: 'my ref' }) as any).value;
    expect(projectDocScope(directToUnified(d))).toBe('my-ref');
    expect(projectDocScope({ projectReferenceNumber: '', philgepsRefNo: 'X' })).toBe('X');

    for (const scope of ['PH-77', 'my-ref']) {
      // "Payment Documents" saves the final-payment letter template (STATUTORY/fpl) and a tax upload (FINAL_PAYMENT/bir_tax_clearance)
      await saveProjectDoc('STATUTORY', T, scope, 'fpl', STATUTORY_DOCUMENT_SLOTS.find((s) => s.key === 'fpl')!.name, file('fpl'));
      await saveProjectDoc('FINAL_PAYMENT', T, scope, 'bir_tax_clearance', 'Tax Clearance from BIR', file('tax'));
      // "Project Status" reads through the same loader
      const m = loadAllProjectDocMetas(T, scope);
      expect(m.STATUTORY.fpl).toMatchObject({ slotKey: 'fpl', category: 'STATUTORY', fileName: 'fpl.pdf' });
      expect(m.FINAL_PAYMENT.bir_tax_clearance.fileName).toBe('tax.pdf');
      expect(await loadProjectDocBlob('STATUTORY', T, scope, 'fpl')).toBe(file('fpl').dataUrl);
      expect(localStorage.getItem(projectDocMetaKey('STATUTORY', T, scope))).not.toContain('base64');
      expect(projectDocBlobKey('STATUTORY', T, scope, 'fpl')).toBe(`proj_statutory_${T}_${scope}_fpl`);
    }
    // the two projects never share files
    await deleteProjectDoc('STATUTORY', T, 'PH-77', 'fpl');
    expect(loadAllProjectDocMetas(T, 'PH-77').STATUTORY.fpl).toBeUndefined();
    expect(loadAllProjectDocMetas(T, 'my-ref').STATUTORY.fpl).toBeDefined();
  });

  it('announces every save and delete so an open screen refreshes without a reload', async () => {
    await saveProjectDoc('WIN_DOCS', T, 'PH-1', 'noa', 'NOA', file('noa'));
    await deleteProjectDoc('WIN_DOCS', T, 'PH-1', 'noa');
    expect(events.filter((e) => e.type === PROJECT_DOCS_EVENT).map((e) => e.detail)).toEqual([
      { cat: 'WIN_DOCS', tenantId: T, scope: 'PH-1' },
      { cat: 'WIN_DOCS', tenantId: T, scope: 'PH-1' },
    ]);
  });

  it('a direct project option is selectable by the payment documents screen (ref doubles as scope)', () => {
    const d = (createDirectProject(T, { title: 'T', client: 'C' }) as any).value;
    const opt = directToOption(d);
    expect(opt).toMatchObject({ source: 'DIRECT', refNo: d.refNo });
    expect(projectDocScope({ projectReferenceNumber: opt.refNo })).toBe(d.refNo);
  });
});

function seedDirect() { /* storage is clean per test; direct projects are created inside the test */ }
