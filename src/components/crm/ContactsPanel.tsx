import React, { useMemo, useState } from 'react';
import { Archive, Clock, Download, FileDown, Mail, Pencil, Plus, RotateCcw, ShieldOff, Trash2, Upload, UserRound, Users } from 'lucide-react';
import {
  CONSENT_LABEL, CONTACT_CSV_HEADERS, LIFECYCLES, LIFECYCLE_LABEL, type Lifecycle, EMPTY_FILTER, PARTY_KINDS, PARTY_LABEL, contactsToCsv, manilaDate, matchesSegment, normEmail, normalizeTags, planContactImport, toCsv,
  type Consent, type ConsentStatus, type Contact, type PartyKind,
} from '../../utils/crmCore';
import { archiveRecord, eraseContact, exportContactData, importContacts, optOutContact, restoreRecord, saveContact } from '../../utils/crmStore';
import { auditEvent } from '../../utils/auditStore';
import { funnelCounts } from '../../utils/crmMail';
import { ContactTimeline } from './ContactTimeline';
import type { CrmCtx } from './crmData';
import { Badge, Empty, Errors, Field, Modal, Notice, PromptModal, btnCls, cardCls, downloadText, inputCls } from './crmUi';

const SOURCES = ['Signed consent form', 'Email reply', 'Business card at event', 'Website form', 'Verbal (noted by staff)'];
export const consentTone = (s: ConsentStatus) => (s === 'GRANTED' ? 'green' : s === 'WITHDRAWN' ? 'red' : 'slate');

type Act = { kind: 'archive' | 'optout' | 'erase'; c: Contact };

export const ContactsPanel: React.FC<{ ctx: CrmCtx }> = ({ ctx }) => {
  const { data, tenantId, actor } = ctx;
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<PartyKind | ''>('');
  const [consent, setConsent] = useState<ConsentStatus | ''>('');
  const [tag, setTag] = useState('');
  const [stage, setStage] = useState<Lifecycle | ''>('');
  const [timeline, setTimeline] = useState<Contact | null>(null);
  const funnel = useMemo(() => funnelCounts(data.contacts), [data.contacts]);
  const [archivedView, setArchivedView] = useState(false);
  const [editing, setEditing] = useState<Contact | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const [act, setAct] = useState<Act | null>(null);
  const [msg, setMsg] = useState('');

  const allTags = useMemo(() => [...new Set(data.contacts.flatMap((c) => c.tags))].sort(), [data.contacts]);
  const list = useMemo(
    () => data.contacts.filter((c) => (archivedView ? !!c.archived : !c.archived)).filter((c) => !stage || (c.lifecycle ?? 'LEAD') === stage).filter((c) =>
      matchesSegment({ ...c, archived: undefined }, { ...EMPTY_FILTER, text: q, kinds: kind ? [kind] : [], consent: consent ? [consent] : [], tagsAll: tag ? [tag] : [] })),
    [data.contacts, q, kind, consent, tag, archivedView, stage],
  );

  const exportCsv = () => {
    downloadText(`crm-contacts-${manilaDate()}.csv`, contactsToCsv(list));
    auditEvent({ action: 'EXPORT', entityType: 'CRM', entityId: 'contacts', entityName: 'CRM contacts', summary: `CRM: exported ${list.length} contacts to CSV`, details: { module: 'CRM', count: list.length } });
  };
  const exportOne = (c: Contact) => {
    const dump = exportContactData(tenantId, c.id, actor);
    if (dump) downloadText(`contact-data-${c.id.slice(0, 8)}.json`, JSON.stringify(dump, null, 2), 'application/json');
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5" role="group" aria-label="Lead to customer funnel">
        {LIFECYCLES.map((l) => (
          <button key={l} type="button" aria-pressed={stage === l} onClick={() => setStage(stage === l ? '' : l)} className={`rounded-xl border p-2 text-left cursor-pointer ${stage === l ? 'border-cyan-500 bg-cyan-950/40' : 'border-slate-800 bg-slate-900/70 hover:border-slate-600'}`}>
            <p className="text-[9px] uppercase tracking-wider font-bold text-slate-400 truncate">{LIFECYCLE_LABEL[l]}</p><p className="text-lg font-black text-white">{funnel[l]}</p>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 items-end">
        <Field label="Search" className="flex-1 min-w-[10rem]"><input className={inputCls} placeholder="Name, email, organization, tag..." value={q} onChange={(e) => setQ(e.target.value)} /></Field>
        <Field label="Type" className="w-full sm:w-40">
          <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as PartyKind | '')}>
            <option value="">All types</option>{PARTY_KINDS.map((k) => <option key={k} value={k}>{PARTY_LABEL[k]}</option>)}
          </select>
        </Field>
        <Field label="Consent" className="w-full sm:w-44">
          <select className={inputCls} value={consent} onChange={(e) => setConsent(e.target.value as ConsentStatus | '')}>
            <option value="">Any consent</option>{(Object.keys(CONSENT_LABEL) as ConsentStatus[]).map((k) => <option key={k} value={k}>{CONSENT_LABEL[k]}</option>)}
          </select>
        </Field>
        <Field label="Tag" className="w-full sm:w-36">
          <select className={inputCls} value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">All tags</option>{allTags.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </Field>
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <button className={btnCls.primary} onClick={() => setEditing('new')}><Plus className="w-4 h-4" /> New contact</button>
        <button className={btnCls.ghost} onClick={() => setImporting(true)}><Upload className="w-4 h-4" /> Import CSV</button>
        <button className={btnCls.ghost} onClick={exportCsv} disabled={!list.length}><Download className="w-4 h-4" /> Export CSV</button>
        <label className="ml-auto flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
          <input type="checkbox" checked={archivedView} onChange={(e) => setArchivedView(e.target.checked)} /> Show archived only
        </label>
      </div>
      {msg && <Notice>{msg}</Notice>}

      {list.length === 0 ? (
        data.contacts.length === 0 ? (
          <Empty icon={<Users className="w-6 h-6" />} title="No contacts yet" hint="Add procuring-entity officers, clients and suppliers one by one, or import a CSV. Record how each person's consent was obtained before sending any promotional email.">
            <button className={btnCls.primary} onClick={() => setEditing('new')}><Plus className="w-4 h-4" /> Add the first contact</button>
            <button className={btnCls.ghost} onClick={() => setImporting(true)}><Upload className="w-4 h-4" /> Import CSV</button>
          </Empty>
        ) : <Empty icon={<UserRound className="w-6 h-6" />} title="No contact matches" hint="Change or clear the search and filters." />
      ) : (
        <ul className="space-y-2">
          {list.map((c) => (
            <li key={c.id} className={`${cardCls} p-3 grid gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_auto] md:items-center`}>
              <div className="min-w-0">
                <p className="text-sm font-bold text-white truncate">{c.name}</p>
                <p className="text-[11px] text-slate-400 truncate">{[c.position, c.orgName].filter(Boolean).join(' · ') || '—'}</p>
              </div>
              <div className="min-w-0">
                <p className="text-xs text-slate-200 truncate">{c.email || 'No email'}{c.phone ? ` · ${c.phone}` : ''}</p>
                <div className="flex flex-wrap gap-1 mt-1">
                  <Badge tone="cyan">{PARTY_LABEL[c.kind]}</Badge>
                  <Badge tone={c.lifecycle === 'CUSTOMER' ? 'green' : c.lifecycle === 'LOST' ? 'red' : 'violet'}>{LIFECYCLE_LABEL[c.lifecycle ?? 'LEAD']}</Badge>
                  <Badge tone={consentTone(c.consent.status)}>{CONSENT_LABEL[c.consent.status]}{c.consent.status === 'GRANTED' ? ` · ${c.consent.at}` : ''}</Badge>
                  {ctx.suppressed.has(normEmail(c.email)) && <Badge tone="red">Do-not-email list</Badge>}
                  {c.tags.map((t) => <Badge key={t}>{t}</Badge>)}
                  {c.archived && <Badge tone="amber">Archived: {c.archived.reason}</Badge>}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {c.archived ? (
                  <button className={btnCls.icon} aria-label={`Restore ${c.name}`} title="Restore" onClick={() => { const r = restoreRecord(tenantId, 'contact', c.id, actor); if (!r.ok) setMsg(r.errors.join(' ')); }}><RotateCcw className="w-4 h-4" /></button>
                ) : (
                  <>
                    <button className={btnCls.icon} aria-label={`Timeline of ${c.name}`} title="Timeline: emails, notes, deals" onClick={() => setTimeline(c)}><Clock className="w-4 h-4" /></button>
                    <button className={btnCls.icon} aria-label={`Write an email to ${c.name}`} title="Write email" disabled={!c.email} onClick={() => ctx.go('composer', c.id)}><Mail className="w-4 h-4" /></button>
                    <button className={btnCls.icon} aria-label={`Edit ${c.name}`} title="Edit" onClick={() => setEditing(c)}><Pencil className="w-4 h-4" /></button>
                    <button className={btnCls.icon} aria-label={`Record opt-out for ${c.name}`} title="Record opt-out / unsubscribe" disabled={!c.email || c.consent.status === 'WITHDRAWN'} onClick={() => setAct({ kind: 'optout', c })}><ShieldOff className="w-4 h-4" /></button>
                    <button className={btnCls.icon} aria-label={`Download all data held about ${c.name}`} title="Download this person's data (JSON)" onClick={() => exportOne(c)}><FileDown className="w-4 h-4" /></button>
                    <button className={btnCls.icon} aria-label={`Archive ${c.name}`} title="Archive" onClick={() => setAct({ kind: 'archive', c })}><Archive className="w-4 h-4" /></button>
                  </>
                )}
                {ctx.isApprover && <button className={btnCls.icon} aria-label={`Erase ${c.name} permanently`} title="Erase permanently (data-subject request)" onClick={() => setAct({ kind: 'erase', c })}><Trash2 className="w-4 h-4 text-red-300" /></button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11px] text-slate-500">{list.length} shown of {data.contacts.length} contacts.</p>

      {timeline && <ContactTimeline ctx={ctx} contact={timeline} onClose={() => setTimeline(null)} />}
      {editing && <ContactForm ctx={ctx} contact={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {importing && <ImportModal ctx={ctx} onClose={() => setImporting(false)} onDone={setMsg} />}
      {act?.kind === 'archive' && (
        <PromptModal title={`Archive ${act.c.name}`} label="Reason" message="Archived contacts are hidden and never emailed. Nothing is deleted; you can restore them." confirmText="Archive"
          onSubmit={(v) => { const r = archiveRecord(tenantId, 'contact', act.c.id, v, actor); return r.ok ? null : r.errors; }} onClose={() => setAct(null)} />
      )}
      {act?.kind === 'optout' && (
        <PromptModal title={`Record opt-out for ${act.c.name}`} label="How did they ask to stop? (e.g. replied UNSUBSCRIBE on 21 Nov)" message="The address goes on the do-not-email list and no campaign will include it again."
          confirmText="Record opt-out" danger onSubmit={(v) => { const r = optOutContact(tenantId, act.c.id, 'UNSUBSCRIBED', v, actor); return r.ok ? null : r.errors; }} onClose={() => setAct(null)} />
      )}
      {act?.kind === 'erase' && (
        <PromptModal title={`Erase ${act.c.name} permanently`} label='Type ERASE to confirm' exact="ERASE" danger confirmText="Erase permanently"
          message="Deletes this contact, their notes/tasks and their email log (RA 10173 right to erasure). Their opt-out entry is kept so they are never mailed again. This cannot be undone. Download their data first if they asked for a copy."
          onSubmit={() => { const r = eraseContact(tenantId, act.c.id, actor); if (r.ok) setMsg(`Erased contact with ${r.value.activities} activities and ${r.value.emails} emails.`); return r.ok ? null : r.errors; }} onClose={() => setAct(null)} />
      )}
    </div>
  );
};

const ContactForm: React.FC<{ ctx: CrmCtx; contact?: Contact; onClose: () => void }> = ({ ctx, contact, onClose }) => {
  const { data, tenantId, actor } = ctx;
  const [f, setF] = useState({
    name: contact?.name ?? '', email: contact?.email ?? '', phone: contact?.phone ?? '', position: contact?.position ?? '',
    orgName: contact?.orgName ?? '', kind: (contact?.kind ?? 'PROCURING_ENTITY') as PartyKind, tags: (contact?.tags ?? []).join(', '),
    source: contact?.source ?? '', notes: contact?.notes ?? '', lifecycle: (contact?.lifecycle ?? 'LEAD') as Lifecycle,
  });
  const [cs, setCs] = useState<Consent>(contact?.consent ?? { status: 'NOT_GIVEN', source: '', at: '' });
  const [errors, setErrors] = useState<string[]>([]);
  const withdrawn = contact?.consent.status === 'WITHDRAWN';
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const r = saveContact(tenantId, { ...f, lifecycle: f.lifecycle, tags: normalizeTags(f.tags), notes: f.notes || undefined, consent: cs.status === 'NOT_GIVEN' ? { status: 'NOT_GIVEN', source: '', at: '' } : cs }, actor, contact ? { id: contact.id, revision: contact.revision } : undefined);
    if (r.ok) onClose(); else setErrors(r.errors);
  };

  return (
    <Modal title={contact ? 'Edit contact' : 'New contact'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Full name *"><input autoFocus className={inputCls} value={f.name} onChange={set('name')} /></Field>
          <Field label="Position"><input className={inputCls} value={f.position} onChange={set('position')} placeholder="e.g. BAC Secretariat Head" /></Field>
          <Field label="Email"><input type="email" className={inputCls} value={f.email} onChange={set('email')} /></Field>
          <Field label="Phone / Viber"><input className={inputCls} value={f.phone} onChange={set('phone')} /></Field>
          <Field label="Organization" hint="Type a name; it is created once and reused."><input className={inputCls} list="crm-orgs" value={f.orgName} onChange={set('orgName')} /></Field>
          <datalist id="crm-orgs">{data.orgs.filter((o) => !o.archived).map((o) => <option key={o.id} value={o.name} />)}</datalist>
          <Field label="Type">
            <select className={inputCls} value={f.kind} onChange={set('kind')}>{PARTY_KINDS.map((k) => <option key={k} value={k}>{PARTY_LABEL[k]}</option>)}</select>
          </Field>
          <Field label="Lead stage"><select className={inputCls} value={f.lifecycle} onChange={set('lifecycle')}>{LIFECYCLES.map((l) => <option key={l} value={l}>{LIFECYCLE_LABEL[l]}</option>)}</select></Field>
          <Field label="Tags" hint="Comma separated, e.g. lgu, region-7, roads"><input className={inputCls} value={f.tags} onChange={set('tags')} /></Field>
          <Field label="Where did you meet / get this contact?"><input className={inputCls} value={f.source} onChange={set('source')} placeholder="e.g. PhilGEPS notice, referral" /></Field>
        </div>
        <fieldset className="rounded-xl border border-slate-700 p-3 space-y-3">
          <legend className="px-1 text-xs font-bold text-cyan-300">Consent to receive promotional email (Data Privacy Act)</legend>
          {withdrawn ? (
            <Notice tone="warn">This person opted out. To email them again you need new consent: lift the do-not-email entry on the Setup tab and record the evidence.</Notice>
          ) : (
            <>
              <Field label="Status">
                <select className={inputCls} value={cs.status} onChange={(e) => setCs(e.target.value === 'GRANTED' ? { status: 'GRANTED', source: cs.source, at: cs.at || '' } : { status: 'NOT_GIVEN', source: '', at: '' })}>
                  <option value="NOT_GIVEN">{CONSENT_LABEL.NOT_GIVEN} (one-to-one business mail only)</option>
                  <option value="GRANTED">{CONSENT_LABEL.GRANTED}</option>
                </select>
              </Field>
              {cs.status === 'GRANTED' && (
                <div className="grid sm:grid-cols-2 gap-3">
                  <Field label="How was consent obtained? *"><input className={inputCls} list="crm-consent-src" value={cs.source} onChange={(e) => setCs({ ...cs, source: e.target.value })} /></Field>
                  <datalist id="crm-consent-src">{SOURCES.map((s) => <option key={s} value={s} />)}</datalist>
                  <Field label="Date consent was given *"><input type="date" className={inputCls} value={cs.at} max={manilaDate()} onChange={(e) => setCs({ ...cs, at: e.target.value })} /></Field>
                </div>
              )}
            </>
          )}
        </fieldset>
        <Field label="Notes"><textarea className={inputCls} rows={2} value={f.notes} onChange={set('notes')} /></Field>
        <Errors errors={errors} />
        <div className="flex justify-end gap-2"><button type="button" className={btnCls.ghost} onClick={onClose}>Cancel</button><button type="submit" className={btnCls.primary}>Save contact</button></div>
      </form>
    </Modal>
  );
};

const ImportModal: React.FC<{ ctx: CrmCtx; onClose: () => void; onDone: (m: string) => void }> = ({ ctx, onClose, onDone }) => {
  const [plan, setPlan] = useState<ReturnType<typeof planContactImport> | null>(null);
  const [name, setName] = useState('');
  const read = async (file: File | undefined) => {
    if (!file) return;
    setName(file.name);
    const existing = new Set(ctx.data.contacts.map((c) => normEmail(c.email)));
    setPlan(planContactImport(await file.text(), existing, ctx.suppressed));
  };
  const run = () => {
    if (!plan) return;
    const r = importContacts(ctx.tenantId, plan.drafts, ctx.actor);
    onDone(`Imported ${r.created} contacts${r.failed.length ? `; ${r.failed.length} failed` : ''}.`);
    onClose();
  };
  return (
    <Modal title="Import contacts from CSV" onClose={onClose}>
      <Notice>First row must be headers. Needed: <b>email</b>. Optional: name, phone, position, organization, type, tags, consent_status, consent_source, consent_date (YYYY-MM-DD).
        Consent is imported only when status, source and date are all present; otherwise the contact is imported as "no consent recorded". Opted-out addresses are never imported as consenting.</Notice>
      <div className="flex flex-wrap gap-2 items-center">
        <input type="file" accept=".csv,text/csv" aria-label="CSV file" onChange={(e) => read(e.target.files?.[0])} className="text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-800 file:px-3 file:py-2 file:text-xs file:font-bold file:text-slate-200" />
        <button type="button" className={btnCls.ghost} onClick={() => downloadText('crm-contacts-template.csv', toCsv([CONTACT_CSV_HEADERS]))}><FileDown className="w-4 h-4" /> Blank template</button>
      </div>
      {plan && (
        <div className="space-y-2 text-xs">
          <p className="text-slate-200"><b>{name}</b>: {plan.drafts.length} ready to import, {plan.skipped.length} skipped.</p>
          {plan.warnings.length > 0 && <Notice tone="warn"><ul className="list-disc list-inside">{plan.warnings.slice(0, 8).map((w, i) => <li key={i}>{w}</li>)}{plan.warnings.length > 8 && <li>and {plan.warnings.length - 8} more</li>}</ul></Notice>}
          {plan.skipped.length > 0 && <ul className="text-slate-400 list-disc list-inside max-h-28 overflow-y-auto">{plan.skipped.slice(0, 30).map((s, i) => <li key={i}>Line {s.line}: {s.reason}{s.email ? ` (${s.email})` : ''}</li>)}</ul>}
        </div>
      )}
      <div className="flex justify-end gap-2"><button className={btnCls.ghost} onClick={onClose}>Cancel</button><button className={btnCls.primary} disabled={!plan || plan.drafts.length === 0} onClick={run}>Import {plan?.drafts.length || ''} contacts</button></div>
    </Modal>
  );
};
