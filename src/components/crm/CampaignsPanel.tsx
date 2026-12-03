import React, { useCallback, useMemo, useState } from 'react';
import { Archive, Filter, Megaphone, Pencil, Plus, Send } from 'lucide-react';
import {
  CONSENT_LABEL, EMPTY_FILTER, PARTY_KINDS, PARTY_LABEL, applySerial, composeMessage, filterContacts, hasPlaceholders, makeSerial, manilaIso, normalizeTags, planRecipients,
  type Campaign, type ConsentStatus, type PartyKind, type Segment, type SegmentFilter,
} from '../../utils/crmCore';
import { archiveRecord, createLogsBatch, createRecord, updateRecord, type LogDraft } from '../../utils/crmStore';
import { mergeFor, projectLabel, renderRich, useEmailImages, type CrmCtx } from './crmData';
import { EmailPreview } from './EmailPreview';
import { Badge, Empty, Errors, Field, Modal, Notice, PromptModal, btnCls, cardCls, inputCls } from './crmUi';

export const CampaignsPanel: React.FC<{ ctx: CrmCtx }> = ({ ctx }) => {
  const { data, tenantId, actor } = ctx;
  const [seg, setSeg] = useState<Segment | 'new' | null>(null);
  const [camp, setCamp] = useState<Campaign | 'new' | null>(null);
  const [prep, setPrep] = useState<Campaign | null>(null);
  const [arch, setArch] = useState<{ kind: 'seg' | 'camp'; id: string; name: string } | null>(null);
  const segs = data.segs.filter((s) => !s.archived);
  const camps = data.camps.filter((c) => !c.archived);
  const countFor = (s: Segment) => planRecipients(data.contacts, s.filter, ctx.suppressed, 'MARKETING');

  return (
    <div className="space-y-6">
      <section className="space-y-3" aria-label="Segments">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-sm font-black text-white flex items-center gap-2"><Filter className="w-4 h-4 text-cyan-400" /> Segments <span className="text-[11px] font-normal text-slate-500">saved filters: who a campaign goes to</span></h3>
          <button className={btnCls.primary} onClick={() => setSeg('new')}><Plus className="w-4 h-4" /> New segment</button>
        </div>
        {segs.length === 0 ? <Empty icon={<Filter className="w-6 h-6" />} title="No segments yet" hint="Group contacts by type, tags, organization or consent. Only people with recorded consent and not on the do-not-email list can receive a campaign." /> : (
          <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {segs.map((s) => { const p = countFor(s); return (
              <li key={s.id} className={`${cardCls} p-3 space-y-1.5 min-w-0`}>
                <p className="text-sm font-bold text-white truncate">{s.name}</p>
                <p className="text-xs text-slate-300">{filterContacts(data.contacts, s.filter).length} match · <b className="text-emerald-300">{p.eligible.length} can be emailed</b> · {p.excluded.length} left out</p>
                <div className="flex gap-1.5"><button className={btnCls.icon} aria-label={`Edit ${s.name}`} onClick={() => setSeg(s)}><Pencil className="w-4 h-4" /></button><button className={btnCls.icon} aria-label={`Archive ${s.name}`} onClick={() => setArch({ kind: 'seg', id: s.id, name: s.name })}><Archive className="w-4 h-4" /></button></div>
              </li>); })}
          </ul>
        )}
      </section>

      <section className="space-y-3" aria-label="Campaigns">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-sm font-black text-white flex items-center gap-2"><Megaphone className="w-4 h-4 text-cyan-400" /> Campaigns <span className="text-[11px] font-normal text-slate-500">template + segment</span></h3>
          <button className={btnCls.primary} onClick={() => setCamp('new')} disabled={!data.tpls.some((t) => !t.archived) || !segs.length} title={!segs.length ? 'Create a template and a segment first' : undefined}><Plus className="w-4 h-4" /> New campaign</button>
        </div>
        {camps.length === 0 ? <Empty icon={<Megaphone className="w-6 h-6" />} title="No campaigns yet" hint="Create at least one template and one segment, then a campaign. Preparing a campaign queues one personalised email per eligible person in the Send log; you then send them from your own mail app." /> : (
          <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {camps.map((c) => {
              const logs = data.logs.filter((l) => l.campaignId === c.id);
              const sent = logs.filter((l) => l.status === 'SENT_MANUALLY').length;
              return (
                <li key={c.id} className={`${cardCls} p-3 space-y-1.5 min-w-0`}>
                  <div className="flex items-start justify-between gap-2"><p className="text-sm font-bold text-white truncate">{c.name}</p><Badge tone={c.status === 'PREPARED' ? 'green' : 'slate'}>{c.status === 'PREPARED' ? 'Prepared' : 'Draft'}</Badge></div>
                  <p className="text-[11px] text-slate-400 truncate">Template: {data.tpls.find((t) => t.id === c.templateId)?.name ?? '—'} · Segment: {data.segs.find((s) => s.id === c.segmentId)?.name ?? '—'}</p>
                  {logs.length > 0 && <p className="text-xs text-slate-300">{logs.length} queued · {sent} sent manually</p>}
                  <div className="flex gap-1.5 flex-wrap">
                    <button className={btnCls.primary} onClick={() => setPrep(c)}><Send className="w-4 h-4" /> Prepare emails</button>
                    <button className={btnCls.icon} aria-label={`Edit ${c.name}`} onClick={() => setCamp(c)}><Pencil className="w-4 h-4" /></button>
                    <button className={btnCls.icon} aria-label={`Archive ${c.name}`} onClick={() => setArch({ kind: 'camp', id: c.id, name: c.name })}><Archive className="w-4 h-4" /></button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {seg && <SegmentForm ctx={ctx} seg={seg === 'new' ? undefined : seg} onClose={() => setSeg(null)} />}
      {camp && <CampaignForm ctx={ctx} camp={camp === 'new' ? undefined : camp} onClose={() => setCamp(null)} />}
      {prep && <PrepareModal ctx={ctx} camp={prep} onClose={() => setPrep(null)} />}
      {arch && <PromptModal title={`Archive "${arch.name}"`} label="Reason" confirmText="Archive" onSubmit={(v) => { const r = archiveRecord(tenantId, arch.kind, arch.id, v, actor); return r.ok ? null : r.errors; }} onClose={() => setArch(null)} />}
    </div>
  );
};

const toggle = <T,>(arr: T[], v: T): T[] => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

const SegmentForm: React.FC<{ ctx: CrmCtx; seg?: Segment; onClose: () => void }> = ({ ctx, seg, onClose }) => {
  const { data } = ctx;
  const [name, setName] = useState(seg?.name ?? '');
  const [flt, setFlt] = useState<SegmentFilter>(seg?.filter ?? EMPTY_FILTER);
  const [all, setAll] = useState((seg?.filter.tagsAll ?? []).join(', '));
  const [any, setAny] = useState((seg?.filter.tagsAny ?? []).join(', '));
  const [errors, setErrors] = useState<string[]>([]);
  const full = useMemo<SegmentFilter>(() => ({ ...flt, tagsAll: normalizeTags(all), tagsAny: normalizeTags(any) }), [flt, all, any]);
  const plan = useMemo(() => planRecipients(data.contacts, full, ctx.suppressed, 'MARKETING'), [data.contacts, full, ctx.suppressed]);
  const matches = useMemo(() => filterContacts(data.contacts, full).length, [data.contacts, full]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const r = seg ? updateRecord(ctx.tenantId, 'seg', seg.id, { name, filter: full }, ctx.actor, seg.revision) : createRecord(ctx.tenantId, 'seg', { name, filter: full }, ctx.actor);
    if (r.ok) onClose(); else setErrors(r.errors);
  };
  return (
    <Modal title={seg ? 'Edit segment' : 'New segment'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Segment name *"><input autoFocus className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Region 7 LGUs with consent" /></Field>
        <fieldset><legend className="text-xs font-semibold text-slate-300 mb-1">Contact type (none ticked = all)</legend>
          <div className="flex flex-wrap gap-3">{PARTY_KINDS.map((k) => <label key={k} className="flex items-center gap-1.5 text-xs text-slate-200"><input type="checkbox" checked={flt.kinds.includes(k)} onChange={() => setFlt({ ...flt, kinds: toggle<PartyKind>(flt.kinds, k) })} />{PARTY_LABEL[k]}</label>)}</div></fieldset>
        <fieldset><legend className="text-xs font-semibold text-slate-300 mb-1">Consent status (campaigns only ever send to "Consent given")</legend>
          <div className="flex flex-wrap gap-3">{(Object.keys(CONSENT_LABEL) as ConsentStatus[]).map((k) => <label key={k} className="flex items-center gap-1.5 text-xs text-slate-200"><input type="checkbox" checked={flt.consent.includes(k)} onChange={() => setFlt({ ...flt, consent: toggle<ConsentStatus>(flt.consent, k) })} />{CONSENT_LABEL[k]}</label>)}</div></fieldset>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Must have ALL these tags" hint="Comma separated"><input className={inputCls} value={all} onChange={(e) => setAll(e.target.value)} /></Field>
          <Field label="Must have ANY of these tags" hint="Comma separated"><input className={inputCls} value={any} onChange={(e) => setAny(e.target.value)} /></Field>
          <Field label="Organizations (hold Ctrl / Cmd for several)"><select multiple size={4} className={inputCls} value={flt.orgIds} onChange={(e) => setFlt({ ...flt, orgIds: [...e.target.selectedOptions].map((o) => o.value) })}>{data.orgs.filter((o) => !o.archived).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
          <Field label="Text contains"><input className={inputCls} value={flt.text} onChange={(e) => setFlt({ ...flt, text: e.target.value })} /></Field>
        </div>
        <Notice><b>{matches}</b> contacts match · <b>{plan.eligible.length}</b> can receive a campaign{plan.excluded.length > 0 && <> · {plan.excluded.length} left out: {summarize(plan.excluded.map((x) => x.reason))}</>}</Notice>
        <Errors errors={errors} />
        <div className="flex justify-end gap-2"><button type="button" className={btnCls.ghost} onClick={onClose}>Cancel</button><button type="submit" className={btnCls.primary}>Save segment</button></div>
      </form>
    </Modal>
  );
};

const summarize = (reasons: string[]): string => {
  const m = new Map<string, number>();
  reasons.forEach((r) => m.set(r, (m.get(r) || 0) + 1));
  return [...m].map(([r, n]) => `${n} ${r.charAt(0).toLowerCase()}${r.slice(1)}`).join(', ');
};

const CampaignForm: React.FC<{ ctx: CrmCtx; camp?: Campaign; onClose: () => void }> = ({ ctx, camp, onClose }) => {
  const { data } = ctx;
  const [f, setF] = useState({ name: camp?.name ?? '', templateId: camp?.templateId ?? '', segmentId: camp?.segmentId ?? '', projectId: camp?.projectId ?? '' });
  const [errors, setErrors] = useState<string[]>([]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const d = { name: f.name, templateId: f.templateId, segmentId: f.segmentId, projectId: f.projectId || undefined, status: camp?.status ?? ('DRAFT' as const) };
    const r = camp ? updateRecord(ctx.tenantId, 'camp', camp.id, d, ctx.actor, camp.revision) : createRecord(ctx.tenantId, 'camp', d, ctx.actor);
    if (r.ok) onClose(); else setErrors(r.errors);
  };
  return (
    <Modal title={camp ? 'Edit campaign' : 'New campaign'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Campaign name *"><input autoFocus className={inputCls} value={f.name} onChange={set('name')} /></Field>
        <Field label="Email template *"><select className={inputCls} value={f.templateId} onChange={set('templateId')}><option value="">Choose...</option>{data.tpls.filter((t) => !t.archived).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <Field label="Segment (who receives it) *"><select className={inputCls} value={f.segmentId} onChange={set('segmentId')}><option value="">Choose...</option>{data.segs.filter((s) => !s.archived).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="Project for {{project.*}} fields (optional)"><select className={inputCls} value={f.projectId} onChange={set('projectId')}><option value="">None</option>{data.projects.map((p) => <option key={p.id} value={p.id}>{projectLabel(p)}</option>)}</select></Field>
        <Errors errors={errors} />
        <div className="flex justify-end gap-2"><button type="button" className={btnCls.ghost} onClick={onClose}>Cancel</button><button type="submit" className={btnCls.primary}>Save campaign</button></div>
      </form>
    </Modal>
  );
};

const PrepareModal: React.FC<{ ctx: CrmCtx; camp: Campaign; onClose: () => void }> = ({ ctx, camp, onClose }) => {
  const { data, tenantId, actor } = ctx;
  const tpl = data.tpls.find((t) => t.id === camp.templateId);
  const segment = data.segs.find((s) => s.id === camp.segmentId);
  const [done, setDone] = useState<number | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const rich = !!tpl?.blocks?.length;
  const images = useEmailImages(rich ? tpl?.blocks : undefined);
  const built = useMemo(() => {
    if (!tpl || !segment) return null;
    const plan = planRecipients(data.contacts, segment.filter, ctx.suppressed, 'MARKETING');
    const already = new Set(data.logs.filter((l) => l.campaignId === camp.id).map((l) => l.contactId));
    const drafts: LogDraft[] = [];
    const skipped = [...plan.excluded.map((x) => x.reason)];
    for (const c of plan.eligible) {
      if (already.has(c.id)) { skipped.push('Already queued for this campaign'); continue; }
      const serial = data.settings.serialMode !== 'OFF' ? makeSerial() : undefined;
      if (tpl.blocks?.length) {
        const subj = serial ? applySerial(tpl.subject, serial, data.settings.serialMode) : tpl.subject;
        const r = renderRich(ctx, tpl, { contact: c, projectId: camp.projectId, subject: subj, purpose: 'MARKETING', images, mode: 'data' });
        const err = r.issues.find((i) => i.level === 'error');
        if (err) { skipped.push(r.missing.length ? `Missing field ${r.missing[0]}` : err.message.slice(0, 70)); continue; }
        drafts.push({ campaignId: camp.id, contactId: c.id, toEmail: c.email, subject: r.subject, body: r.text, purpose: 'MARKETING', status: 'QUEUED', channel: 'NONE', serial, design: { templateId: tpl.id, revision: tpl.revision, ...(camp.projectId ? { projectId: camp.projectId } : {}) } });
        continue;
      }
      const m = composeMessage(tpl, mergeFor(ctx, { contact: c, projectId: camp.projectId }), 'MARKETING', data.settings, ctx.companyName, serial);
      if (m.missing.length || m.unknown.length || hasPlaceholders(m.subject)) { skipped.push(`Missing field ${[...m.missing, ...m.unknown][0] ?? ''}`.trim()); continue; }
      drafts.push({ campaignId: camp.id, contactId: c.id, toEmail: c.email, subject: m.subject, body: m.body, purpose: 'MARKETING', status: 'QUEUED', channel: 'NONE', serial });
    }
    return { drafts, skipped };
  }, [tpl, segment, data, ctx, camp, images]);
  const firstContact = built?.drafts[0] ? data.contacts.find((c) => c.id === built.drafts[0].contactId) : undefined;
  const buildFirst = useCallback(
    (o: { dark: boolean; highlight: boolean }) => renderRich(ctx, tpl!, { contact: firstContact, projectId: camp.projectId, subject: built?.drafts[0]?.subject, purpose: 'MARKETING', images, mode: 'data', dark: o.dark, highlight: o.highlight }),
    [ctx, tpl, firstContact, camp.projectId, built, images],
  );

  const blockers: string[] = [];
  if (!tpl) blockers.push('The template of this campaign is missing.');
  if (!segment) blockers.push('The segment of this campaign is missing.');
  if (!data.settings.mailingAddress.trim()) blockers.push('Set your company mailing address on the Setup tab: every promotional email must show it.');
  if (!data.settings.senderEmail.trim() && !data.settings.replyTo.trim()) blockers.push('Set a sender or reply-to email on the Setup tab: it is the address people write to in order to opt out.');

  const confirm = () => {
    if (!built) return;
    const r = createLogsBatch(tenantId, built.drafts, actor, `Campaign "${camp.name}"`);
    if (r.errors.length) { setErrors(r.errors); return; }
    updateRecord(tenantId, 'camp', camp.id, { status: 'PREPARED', preparedAt: manilaIso() }, actor);
    setDone(r.created.length);
  };

  return (
    <Modal title={`Prepare "${camp.name}"`} onClose={onClose}>
      {done !== null ? (
        <div className="space-y-3"><Notice>{done} emails are queued in the <b>Send log</b>. Open each one in your mail app (or download it as .eml), send it, then mark it as sent.</Notice>
          <div className="flex justify-end gap-2"><button className={btnCls.ghost} onClick={onClose}>Close</button><button className={btnCls.primary} onClick={() => ctx.go('log')}>Open Send log</button></div></div>
      ) : (
        <div className="space-y-3 text-xs">
          {blockers.map((b) => <Notice key={b} tone="warn">{b}</Notice>)}
          {built && (
            <>
              <p className="text-slate-200"><b className="text-emerald-300">{built.drafts.length}</b> personalised emails will be queued. <b>{built.skipped.length}</b> people are left out{built.skipped.length > 0 && <>: {summarize(built.skipped)}</>}.</p>
              {built.drafts[0] && rich && firstContact && <EmailPreview build={buildFirst} senderName={data.settings.senderName || ctx.companyName} header={<p className="text-[10px] uppercase tracking-wider font-bold text-slate-500">First message (to {built.drafts[0].toEmail})</p>} />}
              {built.drafts[0] && !rich && (
                <div className="rounded-xl border border-slate-700 bg-slate-950 p-3 space-y-1">
                  <p className="text-[10px] uppercase tracking-wider font-bold text-slate-500">First message (to {built.drafts[0].toEmail})</p>
                  <p className="font-bold text-white break-words">{built.drafts[0].subject}</p>
                  <p className="text-slate-300 whitespace-pre-wrap break-words max-h-56 overflow-y-auto">{built.drafts[0].body}</p>
                </div>
              )}
              <p className="text-slate-500">The text of each email is frozen when queued: editing the template later does not change it. Nothing is sent by the app.</p>
            </>
          )}
          <Errors errors={errors} />
          <div className="flex justify-end gap-2"><button className={btnCls.ghost} onClick={onClose}>Cancel</button><button className={btnCls.primary} disabled={blockers.length > 0 || !built || built.drafts.length === 0} onClick={confirm}>Queue {built?.drafts.length ?? 0} emails</button></div>
        </div>
      )}
    </Modal>
  );
};
