import React, { useState } from 'react';
import { Archive, Link2, Pencil, Plus, Target } from 'lucide-react';
import { DEAL_STAGES, STAGE_LABEL, STAGE_PROBABILITY, formatDateLong, pipelineTotals, type Deal, type DealStage } from '../../utils/crmCore';
import { archiveRecord, createRecord, updateRecord } from '../../utils/crmStore';
import { applyLifecycle } from '../../utils/crmMailStore';
import { centavosToInput, formatPesos, parsePesos } from '../../utils/ledgerMoney';
import { projectLabel, projectValueCents, quoteLabel, quoteValueCents, type CrmCtx } from './crmData';
import { Badge, Empty, Errors, Field, Modal, Notice, PromptModal, btnCls, cardCls, inputCls } from './crmUi';

/** Deal stage -> lead stage: quotation sent = Quoted, won = Customer, lost = Lost (automatic changes only move forward). */
const syncLead = (tenantId: string, d: { contactId?: string; stage: DealStage }, actor: { id?: string; name: string }) => {
  if (d.stage === 'PROPOSAL' || d.stage === 'NEGOTIATION') applyLifecycle(tenantId, d.contactId, 'QUOTED', actor);
  else if (d.stage === 'WON') applyLifecycle(tenantId, d.contactId, 'WON', actor);
  else if (d.stage === 'LOST') applyLifecycle(tenantId, d.contactId, 'LOST', actor);
};

const stageTone = (s: DealStage) => (s === 'WON' ? 'green' : s === 'LOST' ? 'red' : 'cyan');

export const PipelinePanel: React.FC<{ ctx: CrmCtx }> = ({ ctx }) => {
  const { data, tenantId, actor } = ctx;
  const [editing, setEditing] = useState<Deal | 'new' | null>(null);
  const [lost, setLost] = useState<Deal | null>(null);
  const [archiving, setArchiving] = useState<Deal | null>(null);
  const [err, setErr] = useState<string[]>([]);
  const t = pipelineTotals(data.deals);
  const live = data.deals.filter((d) => !d.archived);

  const move = (d: Deal, stage: DealStage) => {
    if (stage === d.stage) return;
    if (stage === 'LOST') { setLost(d); return; }
    const r = updateRecord(tenantId, 'deal', d.id, { stage, lostReason: undefined }, actor, d.revision);
    setErr(r.ok ? [] : r.errors);
    if (r.ok) syncLead(tenantId, r.value, actor);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[['Open pipeline', formatPesos(t.openCents), `${t.openCount} open deals`], ['Weighted forecast', formatPesos(t.weightedCents), 'open × stage probability'], ['Won', formatPesos(t.wonCents), `${t.byStage.WON.count} deals`], ['Lost', formatPesos(t.lostCents), `${t.byStage.LOST.count} deals`]].map(([a, b, c]) => (
          <div key={a} className={`${cardCls} p-3 min-w-0`}><p className="text-[10px] uppercase tracking-wider font-bold text-slate-400">{a}</p><p className="text-lg font-black font-mono text-white truncate">{b}</p><p className="text-[11px] text-slate-500">{c}</p></div>
        ))}
      </div>
      <button className={btnCls.primary} onClick={() => setEditing('new')}><Plus className="w-4 h-4" /> New deal</button>
      <Errors errors={err} />

      {live.length === 0 ? (
        <Empty icon={<Target className="w-6 h-6" />} title="No deals yet" hint="A deal tracks one opportunity for a client or procuring entity. Link it to a bid or direct project and to a saved quotation; the value is kept in exact centavos.">
          <button className={btnCls.primary} onClick={() => setEditing('new')}><Plus className="w-4 h-4" /> Add the first deal</button>
        </Empty>
      ) : (
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6 items-start">
          {DEAL_STAGES.map((s) => (
            <section key={s} aria-label={STAGE_LABEL[s]} className="rounded-2xl border border-slate-800 bg-slate-950/50 p-2 space-y-2 min-w-0">
              <header className="px-1 flex items-center justify-between gap-1">
                <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-300">{STAGE_LABEL[s]}</h3>
                <span className="text-[10px] font-mono text-slate-500">{t.byStage[s].count} · {STAGE_PROBABILITY[s]}%</span>
              </header>
              <p className="px-1 text-xs font-mono font-bold text-white truncate">{formatPesos(t.byStage[s].cents)}</p>
              {live.filter((d) => d.stage === s).map((d) => (
                <article key={d.id} className="rounded-xl border border-slate-700 bg-slate-900 p-2.5 space-y-1.5 min-w-0">
                  <p className="text-xs font-bold text-white break-words">{d.title}</p>
                  <p className="text-[11px] text-slate-400 truncate">{d.orgName || 'No organization'}</p>
                  <p className="text-sm font-mono font-black text-cyan-300">{formatPesos(d.valueCents)}</p>
                  {d.expectedClose && <p className="text-[10px] text-slate-500">Close by {formatDateLong(d.expectedClose)}</p>}
                  {(d.opportunityTitle || d.quotationTitle) && (
                    <div className="flex flex-wrap gap-1">
                      {d.opportunityTitle && <Badge tone="violet"><Link2 className="inline w-3 h-3 mr-0.5" />{d.opportunityTitle.slice(0, 28)}</Badge>}
                      {d.quotationTitle && <Badge tone="amber">Quotation: {d.quotationTitle.slice(0, 24)}</Badge>}
                    </div>
                  )}
                  {d.lostReason && <p className="text-[10px] text-red-300">Lost: {d.lostReason}</p>}
                  <div className="flex items-center gap-1.5">
                    <select aria-label={`Move ${d.title} to another stage`} className={`${inputCls} py-1 text-xs`} value={d.stage} onChange={(e) => move(d, e.target.value as DealStage)}>
                      {DEAL_STAGES.map((x) => <option key={x} value={x}>{STAGE_LABEL[x]}</option>)}
                    </select>
                    <button className={btnCls.icon} aria-label={`Edit ${d.title}`} onClick={() => setEditing(d)}><Pencil className="w-4 h-4" /></button>
                    <button className={btnCls.icon} aria-label={`Archive ${d.title}`} onClick={() => setArchiving(d)}><Archive className="w-4 h-4" /></button>
                  </div>
                </article>
              ))}
            </section>
          ))}
        </div>
      )}

      {editing && <DealForm ctx={ctx} deal={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {lost && <PromptModal title={`Mark "${lost.title}" as lost`} label="Why was it lost? (price, disqualified, cancelled...)" confirmText="Mark lost" onSubmit={(v) => { const r = updateRecord(tenantId, 'deal', lost.id, { stage: 'LOST', lostReason: v }, actor, lost.revision); if (r.ok) syncLead(tenantId, r.value, actor); return r.ok ? null : r.errors; }} onClose={() => setLost(null)} />}
      {archiving && <PromptModal title={`Archive "${archiving.title}"`} label="Reason" confirmText="Archive" onSubmit={(v) => { const r = archiveRecord(tenantId, 'deal', archiving.id, v, actor); return r.ok ? null : r.errors; }} onClose={() => setArchiving(null)} />}
    </div>
  );
};

const DealForm: React.FC<{ ctx: CrmCtx; deal?: Deal; onClose: () => void }> = ({ ctx, deal, onClose }) => {
  const { data, tenantId, actor } = ctx;
  const [f, setF] = useState({
    title: deal?.title ?? '', stage: (deal?.stage ?? 'LEAD') as DealStage, value: deal ? centavosToInput(deal.valueCents) : '',
    expectedClose: deal?.expectedClose ?? '', orgId: deal?.orgId ?? '', contactId: deal?.contactId ?? '',
    projectId: deal?.opportunityId ?? '', quoteScope: deal?.quotationScope ?? '', lostReason: deal?.lostReason ?? '', notes: deal?.notes ?? '',
  });
  const [errors, setErrors] = useState<string[]>([]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const orgs = data.orgs.filter((o) => !o.archived);
  const contacts = data.contacts.filter((c) => !c.archived && (!f.orgId || c.orgId === f.orgId));

  const pickProject = (id: string) => {
    const p = data.projects.find((x) => x.id === id);
    if (!p) { setF({ ...f, projectId: '' }); return; }
    const cents = projectValueCents(p);
    const org = orgs.find((o) => o.name.toLowerCase() === (p.procuringEntity || '').toLowerCase());
    setF({ ...f, projectId: id, title: f.title || p.title, orgId: f.orgId || org?.id || '', value: f.value || (cents ? centavosToInput(cents) : '') });
  };
  const pickQuote = (scope: string) => {
    const q = data.quotes.find((x) => x.scope === scope);
    const cents = q ? quoteValueCents(q) : null;
    setF({ ...f, quoteScope: scope, title: f.title || q?.title || '', value: cents ? centavosToInput(cents) : f.value });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const cents = f.value.trim() === '' ? 0 : parsePesos(f.value);
    if (cents === null) { setErrors(['Value must be a peso amount with at most 2 decimals, e.g. 1,250,000.50.']); return; }
    const org = orgs.find((o) => o.id === f.orgId);
    const proj = data.projects.find((p) => p.id === f.projectId);
    const quote = data.quotes.find((q) => q.scope === f.quoteScope);
    const d = {
      title: f.title, stage: f.stage, valueCents: cents, expectedClose: f.expectedClose || undefined,
      orgId: org?.id, orgName: org?.name, contactId: f.contactId || undefined,
      opportunityId: proj?.id, opportunityTitle: proj ? `${proj.refNo} ${proj.title}` : undefined,
      quotationScope: quote?.scope, quotationTitle: quote ? `${quote.refNo || quote.scope} ${quote.title}` : undefined,
      lostReason: f.stage === 'LOST' ? f.lostReason : undefined, notes: f.notes || undefined,
    };
    const r = deal ? updateRecord(tenantId, 'deal', deal.id, d, actor, deal.revision) : createRecord(tenantId, 'deal', d, actor);
    if (r.ok) { syncLead(tenantId, r.value, actor); onClose(); } else setErrors(r.errors);
  };

  return (
    <Modal title={deal ? 'Edit deal' : 'New deal'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Notice>Projects and quotations are read from the other modules and are never changed here. Picking one fills in an empty title, organization and value.</Notice>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Link to a project (bid or direct)" className="sm:col-span-2">
            <select className={inputCls} value={f.projectId} onChange={(e) => pickProject(e.target.value)}>
              <option value="">Not linked</option>{data.projects.map((p) => <option key={p.id} value={p.id}>{projectLabel(p)}</option>)}
            </select>
          </Field>
          <Field label="Link to a saved quotation / POW" className="sm:col-span-2">
            <select className={inputCls} value={f.quoteScope} onChange={(e) => pickQuote(e.target.value)}>
              <option value="">Not linked</option>{data.quotes.map((q) => <option key={q.scope} value={q.scope}>{quoteLabel(q)}</option>)}
            </select>
          </Field>
          <Field label="Deal title *" className="sm:col-span-2"><input className={inputCls} value={f.title} onChange={set('title')} autoFocus /></Field>
          <Field label="Stage"><select className={inputCls} value={f.stage} onChange={set('stage')}>{DEAL_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select></Field>
          <Field label="Value (₱)" hint="Exact to the centavo."><input inputMode="decimal" className={`${inputCls} font-mono`} value={f.value} onChange={set('value')} placeholder="0.00" /></Field>
          <Field label="Organization"><select className={inputCls} value={f.orgId} onChange={(e) => setF({ ...f, orgId: e.target.value, contactId: '' })}><option value="">None</option>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
          <Field label="Contact person"><select className={inputCls} value={f.contactId} onChange={set('contactId')}><option value="">None</option>{contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Expected close date"><input type="date" className={inputCls} value={f.expectedClose} onChange={set('expectedClose')} /></Field>
          {f.stage === 'LOST' && <Field label="Why was it lost? *"><input className={inputCls} value={f.lostReason} onChange={set('lostReason')} /></Field>}
        </div>
        <Field label="Notes"><textarea className={inputCls} rows={2} value={f.notes} onChange={set('notes')} /></Field>
        <Errors errors={errors} />
        <div className="flex justify-end gap-2"><button type="button" className={btnCls.ghost} onClick={onClose}>Cancel</button><button type="submit" className={btnCls.primary}>Save deal</button></div>
      </form>
    </Modal>
  );
};
