import React, { useMemo } from 'react';
import { ACTIVITY_LABEL, DEAL_STAGES, LIFECYCLE_LABEL, STAGE_LABEL, MAIL_STATE_LABEL, SEND_STATUS_LABEL, type Contact } from '../../utils/crmCore';
import { formatPesos } from '../../utils/ledgerMoney';
import type { CrmCtx } from './crmData';
import { Badge, Empty, Modal, fmtWhen } from './crmUi';

interface Item { at: string; kind: string; title: string; detail: string; tone: 'slate' | 'cyan' | 'green' | 'violet' | 'amber' }

/** Everything about one person in time order: emails (both directions), notes, calls, meetings, tasks, deals and campaign emails. */
export const ContactTimeline: React.FC<{ ctx: CrmCtx; contact: Contact; onClose: () => void }> = ({ ctx, contact, onClose }) => {
  const { data } = ctx;
  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    for (const m of data.mails.filter((x) => x.contactId === contact.id)) {
      out.push({ at: m.date, kind: m.direction === 'IN' ? 'Email received' : 'Email', title: m.subject, detail: `${MAIL_STATE_LABEL[m.state]}${m.ai ? ' · AI draft' : ''}${m.optOutSuggested ? ' · asked to stop' : ''} · ${m.snippet.slice(0, 120)}`, tone: m.direction === 'IN' ? 'cyan' : 'green' });
    }
    for (const a of data.acts.filter((x) => x.contactId === contact.id && !x.archived)) {
      out.push({ at: a.meeting?.start ?? a.createdAt, kind: ACTIVITY_LABEL[a.kind], title: a.subject, detail: a.meeting ? `Meeting ${a.meeting.status.toLowerCase().replace('_', '-')}` : a.body ?? '', tone: a.kind === 'MEETING' ? 'violet' : 'slate' });
    }
    for (const d of data.deals.filter((x) => x.contactId === contact.id && !x.archived)) {
      out.push({ at: d.createdAt, kind: 'Deal', title: d.title, detail: `${STAGE_LABEL[DEAL_STAGES.includes(d.stage) ? d.stage : 'LEAD']} · ${formatPesos(d.valueCents)}`, tone: 'amber' });
    }
    for (const l of data.logs.filter((x) => x.contactId === contact.id)) {
      out.push({ at: l.sentAt ?? l.createdAt, kind: 'Campaign / hand-off email', title: l.subject, detail: SEND_STATUS_LABEL[l.status], tone: 'slate' });
    }
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }, [data, contact.id]);

  return (
    <Modal title={`Timeline: ${contact.name}`} onClose={onClose}>
      <p className="text-xs text-slate-300">{contact.email} · Stage <b>{LIFECYCLE_LABEL[contact.lifecycle ?? 'LEAD']}</b> · {contact.source || 'no source'}</p>
      {items.length === 0 ? <Empty icon={<span aria-hidden>·</span>} title="Nothing recorded yet" hint="Emails, notes, meetings and deals for this person will appear here." /> : (
        <ol className="space-y-2">
          {items.map((i, k) => (
            <li key={k} className="rounded-lg border border-slate-800 bg-slate-950 p-2.5 space-y-0.5 min-w-0">
              <div className="flex items-center gap-2"><Badge tone={i.tone}>{i.kind}</Badge><span className="text-[11px] text-slate-500">{fmtWhen(i.at)}</span></div>
              <p className="text-xs font-bold text-white break-words">{i.title}</p>
              {i.detail && <p className="text-[11px] text-slate-400 break-words">{i.detail}</p>}
            </li>
          ))}
        </ol>
      )}
    </Modal>
  );
};
