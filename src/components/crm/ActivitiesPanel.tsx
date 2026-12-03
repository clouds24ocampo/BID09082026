import React, { useState } from 'react';
import { Ban, CheckCircle2, ClipboardList, Circle, Plus } from 'lucide-react';
import { ACTIVITY_KINDS, ACTIVITY_LABEL, formatDateLong, isOverdue, manilaDate, manilaIso, type Activity, type ActivityKind } from '../../utils/crmCore';
import { archiveRecord, createRecord, updateRecord } from '../../utils/crmStore';
import type { CrmCtx } from './crmData';
import { Badge, Empty, Errors, Field, PromptModal, btnCls, cardCls, fmtWhen, inputCls } from './crmUi';

type Filter = 'OPEN' | 'OVERDUE' | 'DONE' | 'ALL';

export const ActivitiesPanel: React.FC<{ ctx: CrmCtx }> = ({ ctx }) => {
  const { data, tenantId, actor } = ctx;
  const today = manilaDate();
  const [filter, setFilter] = useState<Filter>('OPEN');
  const [voiding, setVoiding] = useState<Activity | null>(null);
  const [f, setF] = useState({ kind: 'TASK' as ActivityKind, subject: '', body: '', contactId: '', dealId: '', dueDate: '' });
  const [errors, setErrors] = useState<string[]>([]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const r = createRecord(tenantId, 'act', { kind: f.kind, subject: f.subject, body: f.body || undefined, contactId: f.contactId || undefined, dealId: f.dealId || undefined, dueDate: f.kind === 'TASK' ? f.dueDate || undefined : undefined, done: f.kind === 'TASK' ? false : undefined }, actor);
    if (r.ok) { setF({ ...f, subject: '', body: '', dueDate: '' }); setErrors([]); } else setErrors(r.errors);
  };

  const live = data.acts.filter((a) => !a.archived);
  const shown = live.filter((a) => (filter === 'ALL' ? true : filter === 'OPEN' ? a.kind === 'TASK' && !a.done : filter === 'OVERDUE' ? isOverdue(a, today) : a.kind === 'TASK' && a.done))
    .sort((a, b) => (a.dueDate || a.createdAt).localeCompare(b.dueDate || b.createdAt) * (filter === 'ALL' ? -1 : 1));
  const name = (id?: string) => data.contacts.find((c) => c.id === id)?.name;
  const dealName = (id?: string) => data.deals.find((d) => d.id === id)?.title;

  return (
    <div className="space-y-4">
      <form onSubmit={submit} className={`${cardCls} p-3 space-y-3`} aria-label="Add activity">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Type"><select className={inputCls} value={f.kind} onChange={set('kind')}>{ACTIVITY_KINDS.map((k) => <option key={k} value={k}>{ACTIVITY_LABEL[k]}</option>)}</select></Field>
          <Field label="Subject *" className="lg:col-span-2"><input className={inputCls} value={f.subject} onChange={set('subject')} placeholder="e.g. Follow up on quotation" /></Field>
          {f.kind === 'TASK' && <Field label="Due date *"><input type="date" className={inputCls} value={f.dueDate} onChange={set('dueDate')} /></Field>}
          <Field label="Contact"><select className={inputCls} value={f.contactId} onChange={set('contactId')}><option value="">None</option>{data.contacts.filter((c) => !c.archived).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Deal"><select className={inputCls} value={f.dealId} onChange={set('dealId')}><option value="">None</option>{data.deals.filter((d) => !d.archived).map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</select></Field>
          <Field label="Details" className="sm:col-span-2"><input className={inputCls} value={f.body} onChange={set('body')} /></Field>
        </div>
        <Errors errors={errors} />
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <p className="text-[11px] text-slate-500">Notes, calls and meetings are permanent records: your name and the time (Asia/Manila) are stamped automatically and they cannot be edited. Wrong entry? Void it with a reason.</p>
          <button type="submit" className={btnCls.primary}><Plus className="w-4 h-4" /> Add</button>
        </div>
      </form>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter activities">
        {([['OPEN', 'Open tasks'], ['OVERDUE', 'Overdue'], ['DONE', 'Done'], ['ALL', 'Everything']] as [Filter, string][]).map(([k, l]) => (
          <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)} className={`${btnCls.ghost} ${filter === k ? '!bg-cyan-600/30 !border-cyan-500' : ''}`}>{l}{k === 'OVERDUE' ? ` (${live.filter((a) => isOverdue(a, today)).length})` : ''}</button>
        ))}
      </div>

      {shown.length === 0 ? (
        <Empty icon={<ClipboardList className="w-6 h-6" />} title={live.length ? 'Nothing here' : 'No activities yet'} hint="Log a call, a meeting or a note, or schedule a follow-up task with a due date." />
      ) : (
        <ul className="space-y-2">
          {shown.map((a) => (
            <li key={a.id} className={`${cardCls} p-3 flex gap-3 items-start`}>
              {a.kind === 'TASK' ? (
                <button className={btnCls.icon} aria-label={a.done ? `Reopen task ${a.subject}` : `Complete task ${a.subject}`} onClick={() => updateRecord(tenantId, 'act', a.id, { done: !a.done, doneAt: a.done ? undefined : manilaIso() }, actor)}>
                  {a.done ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Circle className="w-4 h-4" />}
                </button>
              ) : <span className="w-9" />}
              <div className="min-w-0 flex-1">
                <p className={`text-sm font-bold break-words ${a.done ? 'text-slate-500 line-through' : 'text-white'}`}>{a.subject}</p>
                {a.body && <p className="text-xs text-slate-300 break-words whitespace-pre-wrap">{a.body}</p>}
                <div className="flex flex-wrap gap-1 mt-1">
                  <Badge tone="cyan">{ACTIVITY_LABEL[a.kind]}</Badge>
                  {a.dueDate && <Badge tone={isOverdue(a, today) ? 'red' : 'slate'}>Due {formatDateLong(a.dueDate)}</Badge>}
                  {name(a.contactId) && <Badge>{name(a.contactId)}</Badge>}
                  {dealName(a.dealId) && <Badge tone="violet">{dealName(a.dealId)}</Badge>}
                </div>
                <p className="text-[10px] text-slate-500 mt-1">{a.createdBy} · {fmtWhen(a.createdAt)} (Manila){a.doneAt ? ` · done ${fmtWhen(a.doneAt)}` : ''}</p>
              </div>
              <button className={btnCls.icon} aria-label={`Void ${a.subject}`} title="Void (keeps the record, hides it)" onClick={() => setVoiding(a)}><Ban className="w-4 h-4" /></button>
            </li>
          ))}
        </ul>
      )}
      {voiding && <PromptModal title="Void this entry" label="Reason" confirmText="Void" onSubmit={(v) => { const r = archiveRecord(tenantId, 'act', voiding.id, v, actor); return r.ok ? null : r.errors; }} onClose={() => setVoiding(null)} />}
    </div>
  );
};
