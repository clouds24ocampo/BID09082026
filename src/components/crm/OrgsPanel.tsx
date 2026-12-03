import React, { useState } from 'react';
import { Archive, Building2, Pencil, Plus, RotateCcw } from 'lucide-react';
import { PARTY_KINDS, PARTY_LABEL, formatDateLong, normalizeTags, type Org, type PartyKind } from '../../utils/crmCore';
import { archiveRecord, createRecord, restoreRecord, updateRecord } from '../../utils/crmStore';
import { formatPesos } from '../../utils/ledgerMoney';
import { pipelineTotals } from '../../utils/crmCore';
import type { CrmCtx } from './crmData';
import { Badge, Empty, Errors, Field, Modal, PromptModal, btnCls, cardCls, inputCls } from './crmUi';

export const OrgsPanel: React.FC<{ ctx: CrmCtx }> = ({ ctx }) => {
  const { data, tenantId, actor } = ctx;
  const [editing, setEditing] = useState<Org | 'new' | null>(null);
  const [archiving, setArchiving] = useState<Org | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const list = data.orgs.filter((o) => !!o.archived === showArchived);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center">
        <button className={btnCls.primary} onClick={() => setEditing('new')}><Plus className="w-4 h-4" /> New organization</button>
        <label className="ml-auto flex items-center gap-2 text-xs text-slate-300 cursor-pointer"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived only</label>
      </div>
      {list.length === 0 ? (
        <Empty icon={<Building2 className="w-6 h-6" />} title="No organizations yet" hint="Organizations (procuring entities, clients, suppliers) are also created automatically when you type a new organization name on a contact." />
      ) : (
        <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {list.map((o) => {
            const people = data.contacts.filter((c) => c.orgId === o.id && !c.archived).length;
            const t = pipelineTotals(data.deals.filter((d) => d.orgId === o.id));
            return (
              <li key={o.id} className={`${cardCls} p-3 space-y-2 min-w-0`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><p className="text-sm font-bold text-white truncate">{o.name}</p><p className="text-[11px] text-slate-400 truncate">{o.address || 'No address'}</p></div>
                  <Badge tone="cyan">{PARTY_LABEL[o.kind]}</Badge>
                </div>
                <p className="text-xs text-slate-300">{people} contact{people === 1 ? '' : 's'} · {t.openCount} open deal{t.openCount === 1 ? '' : 's'} ({formatPesos(t.openCents)}) · won {formatPesos(t.wonCents)}</p>
                <div className="flex flex-wrap gap-1">{o.tags.map((x) => <Badge key={x}>{x}</Badge>)}</div>
                <p className="text-[10px] text-slate-500">Added {formatDateLong(o.createdAt)}{o.archived ? ` · archived: ${o.archived.reason}` : ''}</p>
                <div className="flex gap-1.5">
                  {o.archived ? <button className={btnCls.icon} aria-label={`Restore ${o.name}`} onClick={() => restoreRecord(tenantId, 'org', o.id, actor)}><RotateCcw className="w-4 h-4" /></button> : (
                    <><button className={btnCls.icon} aria-label={`Edit ${o.name}`} onClick={() => setEditing(o)}><Pencil className="w-4 h-4" /></button>
                      <button className={btnCls.icon} aria-label={`Archive ${o.name}`} onClick={() => setArchiving(o)}><Archive className="w-4 h-4" /></button></>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editing && <OrgForm ctx={ctx} org={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {archiving && <PromptModal title={`Archive ${archiving.name}`} label="Reason" confirmText="Archive" onSubmit={(v) => { const r = archiveRecord(tenantId, 'org', archiving.id, v, actor); return r.ok ? null : r.errors; }} onClose={() => setArchiving(null)} />}
    </div>
  );
};

const OrgForm: React.FC<{ ctx: CrmCtx; org?: Org; onClose: () => void }> = ({ ctx, org, onClose }) => {
  const [f, setF] = useState({ name: org?.name ?? '', kind: (org?.kind ?? 'PROCURING_ENTITY') as PartyKind, address: org?.address ?? '', website: org?.website ?? '', tags: (org?.tags ?? []).join(', '), notes: org?.notes ?? '' });
  const [errors, setErrors] = useState<string[]>([]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const d = { ...f, tags: normalizeTags(f.tags), website: f.website || undefined, notes: f.notes || undefined };
    const r = org ? updateRecord(ctx.tenantId, 'org', org.id, d, ctx.actor, org.revision) : createRecord(ctx.tenantId, 'org', d, ctx.actor);
    if (r.ok) onClose(); else setErrors(r.errors);
  };
  return (
    <Modal title={org ? 'Edit organization' : 'New organization'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Name *"><input autoFocus className={inputCls} value={f.name} onChange={set('name')} /></Field>
          <Field label="Type"><select className={inputCls} value={f.kind} onChange={set('kind')}>{PARTY_KINDS.map((k) => <option key={k} value={k}>{PARTY_LABEL[k]}</option>)}</select></Field>
          <Field label="Address" className="sm:col-span-2"><input className={inputCls} value={f.address} onChange={set('address')} /></Field>
          <Field label="Website"><input className={inputCls} value={f.website} onChange={set('website')} /></Field>
          <Field label="Tags" hint="Comma separated"><input className={inputCls} value={f.tags} onChange={set('tags')} /></Field>
        </div>
        <Field label="Notes"><textarea className={inputCls} rows={2} value={f.notes} onChange={set('notes')} /></Field>
        <Errors errors={errors} />
        <div className="flex justify-end gap-2"><button type="button" className={btnCls.ghost} onClick={onClose}>Cancel</button><button type="submit" className={btnCls.primary}>Save</button></div>
      </form>
    </Modal>
  );
};
