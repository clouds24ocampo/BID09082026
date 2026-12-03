import React, { useState } from 'react';
import { CheckCircle2, ClipboardCopy, Download, FileCode2, FileDown, Inbox, Mail, RotateCcw, XCircle } from 'lucide-react';
import { SEND_STATUS_LABEL, manilaDate, toCsv, type SendLog, type SendStatus } from '../../utils/crmCore';
import { setLogStatus, suppressEmail } from '../../utils/crmStore';
import { imageKeysOf } from '../../utils/crmEmail';
import { loadEmailImages } from '../../utils/crmImages';
import { renderRich, type CrmCtx } from './crmData';
import { buildEml, buildMailto, emlFileName } from '../../utils/crmSend';
import { auditEvent } from '../../utils/auditStore';
import { Badge, Empty, Notice, PromptModal, btnCls, cardCls, copyRichHtml, copyText, downloadText, fmtWhen, inputCls } from './crmUi';

const tone = (s: SendStatus) => (s === 'SENT_MANUALLY' ? 'green' : s === 'FAILED' ? 'red' : s === 'QUEUED' ? 'amber' : 'slate');

export const SendLogPanel: React.FC<{ ctx: CrmCtx }> = ({ ctx }) => {
  const { data, tenantId, actor } = ctx;
  const [status, setStatus] = useState<SendStatus | ''>('');
  const [camp, setCamp] = useState('');
  const [q, setQ] = useState('');
  const [failing, setFailing] = useState<SendLog | null>(null);
  const [note, setNote] = useState('');
  const s = data.settings;

  const list = data.logs.filter((l) => !l.archived && (!status || l.status === status) && (!camp || l.campaignId === camp) && (!q || `${l.toEmail} ${l.subject}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const counts = (['DRAFT', 'QUEUED', 'SENT_MANUALLY', 'FAILED'] as SendStatus[]).map((k) => [k, data.logs.filter((l) => !l.archived && l.status === k).length] as const);
  const msgOf = (l: SendLog) => ({ fromName: s.senderName || undefined, fromEmail: s.senderEmail || undefined, to: l.toEmail, subject: l.subject, body: l.body });
  /** Re-renders the designed HTML of a queued email from its template and contact (the plain text stays the frozen copy). */
  const designed = async (l: SendLog, mode: 'data' | 'cid') => {
    const tpl = data.tpls.find((t) => t.id === l.design?.templateId);
    if (!l.design || !tpl?.blocks?.length) { setNote('The designed template of this email is no longer available. Use the plain text instead.'); return null; }
    const images = await loadEmailImages(imageKeysOf(tpl.blocks));
    const r = renderRich(ctx, tpl, { contact: data.contacts.find((c) => c.id === l.contactId), dealId: l.design.dealId, projectId: l.design.projectId, quoteScope: l.design.quoteScope, subject: l.subject, purpose: l.purpose, images, mode });
    const err = r.issues.find((i) => i.level === 'error');
    if (err) { setNote(err.message); return null; }
    setNote(tpl.revision !== l.design.revision ? 'The template was edited after this email was queued: the design below uses the current template, the plain text is the version queued.' : '');
    return r;
  };
  const emlOf = async (l: SendLog) => {
    if (l.design) {
      const r = await designed(l, 'cid');
      if (!r) return;
      downloadText(emlFileName(l.subject), buildEml({ ...msgOf(l), body: r.text, html: r.html, images: r.images }), 'message/rfc822');
    } else downloadText(emlFileName(l.subject), buildEml(msgOf(l)), 'message/rfc822');
    mark(l, 'QUEUED', 'EML');
  };
  const richOf = async (l: SendLog) => {
    const r = await designed(l, 'data');
    if (!r) return;
    const ok = await copyRichHtml(r.html, r.text);
    setNote(ok ? 'Rich email copied: paste it into a new Gmail or Outlook message. Uploaded images may be dropped by some mail apps; .eml keeps them.' : 'This browser did not allow copying rich HTML. Use .eml instead.');
    if (ok) mark(l, 'QUEUED', 'CLIPBOARD');
  };
  const mark = (l: SendLog, st: SendStatus, channel?: SendLog['channel']) => { const r = setLogStatus(tenantId, l.id, st, actor, { channel }); if (!r.ok) setNote(r.errors.join(' ')); else setNote(''); };

  const exportCsv = () => {
    downloadText(`crm-send-log-${manilaDate()}.csv`, toCsv([['to', 'subject', 'status', 'channel', 'created', 'sent', 'campaign'], ...list.map((l) => [l.toEmail, l.subject, SEND_STATUS_LABEL[l.status], l.channel, l.createdAt, l.sentAt, data.camps.find((c) => c.id === l.campaignId)?.name])]));
    auditEvent({ action: 'EXPORT', entityType: 'CRM', entityId: 'send-log', entityName: 'CRM send log', summary: `CRM: exported ${list.length} send-log rows`, details: { module: 'CRM', count: list.length } });
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {counts.map(([k, n]) => <button key={k} aria-pressed={status === k} onClick={() => setStatus(status === k ? '' : k)} className={`${cardCls} p-2.5 text-left cursor-pointer ${status === k ? '!border-cyan-500' : ''}`}><p className="text-[10px] uppercase tracking-wider font-bold text-slate-400">{SEND_STATUS_LABEL[k]}</p><p className="text-lg font-black text-white">{n}</p></button>)}
      </div>
      <div className="flex flex-wrap gap-2 items-end">
        <label className="flex-1 min-w-[10rem] text-xs"><span className="block font-semibold text-slate-300 mb-1">Search</span><input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Recipient or subject" /></label>
        <label className="w-full sm:w-56 text-xs"><span className="block font-semibold text-slate-300 mb-1">Campaign</span><select className={inputCls} value={camp} onChange={(e) => setCamp(e.target.value)}><option value="">All</option>{data.camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <button className={btnCls.ghost} onClick={exportCsv} disabled={!list.length}><Download className="w-4 h-4" /> Export CSV</button>
      </div>
      {note && <Notice tone="warn">{note}</Notice>}
      {list.length === 0 ? <Empty icon={<Inbox className="w-6 h-6" />} title="Nothing in the send log" hint="Emails appear here when you save a draft, hand one to your mail app from the Composer, or prepare a campaign. Statuses are set by you: BiDOCS cannot see what happens after the mail app." /> : (
        <ul className="space-y-2">
          {list.map((l) => (
            <li key={l.id} className={`${cardCls} p-3 space-y-2 min-w-0`}>
              <div className="flex flex-wrap items-center gap-2 justify-between">
                <div className="min-w-0"><p className="text-sm font-bold text-white break-words">{l.subject}</p><p className="text-[11px] text-slate-400 break-all">To {l.toEmail} · {fmtWhen(l.createdAt)}{l.sentAt ? ` · sent ${fmtWhen(l.sentAt)}` : ''}{l.campaignId ? ` · ${data.camps.find((c) => c.id === l.campaignId)?.name ?? 'campaign'}` : ''}</p></div>
                <div className="flex gap-1 flex-wrap"><Badge tone={tone(l.status)}>{SEND_STATUS_LABEL[l.status]}</Badge>{l.purpose === 'MARKETING' && <Badge tone="violet">Promotional</Badge>}{l.design && <Badge tone="cyan">Designed</Badge>}{l.channel !== 'NONE' && <Badge>{l.channel}</Badge>}</div>
              </div>
              {l.error && <p className="text-[11px] text-red-300 break-words">{l.error}</p>}
              <details className="text-xs"><summary className="cursor-pointer text-cyan-300">View message</summary><p className="mt-1 whitespace-pre-wrap break-words text-slate-300 max-h-56 overflow-y-auto">{l.body}</p></details>
              <div className="flex flex-wrap gap-1.5">
                {l.status !== 'SENT_MANUALLY' && <>
                  <a className={btnCls.ghost} href={buildMailto(msgOf(l)).url} onClick={() => mark(l, 'QUEUED', 'MAILTO')}><Mail className="w-4 h-4" /> Open in mail app</a>
                  <button className={btnCls.ghost} onClick={async () => { await copyText(`To: ${l.toEmail}\nSubject: ${l.subject}\n\n${l.body}`); mark(l, 'QUEUED', 'CLIPBOARD'); }}><ClipboardCopy className="w-4 h-4" /> Copy</button>
                  <button className={btnCls.ghost} onClick={() => emlOf(l)}><FileDown className="w-4 h-4" /> .eml{l.design ? ' (HTML + images)' : ''}</button>
                  {l.design && <button className={btnCls.ghost} onClick={() => richOf(l)}><FileCode2 className="w-4 h-4" /> Copy rich HTML</button>}
                  <button className={btnCls.primary} onClick={() => mark(l, 'SENT_MANUALLY')}><CheckCircle2 className="w-4 h-4" /> Mark sent</button>
                </>}
                {l.status !== 'FAILED' && l.status !== 'SENT_MANUALLY' && <button className={btnCls.danger} onClick={() => setFailing(l)}><XCircle className="w-4 h-4" /> Mark failed</button>}
                {(l.status === 'FAILED' || l.status === 'SENT_MANUALLY') && <button className={btnCls.ghost} onClick={() => mark(l, 'QUEUED')}><RotateCcw className="w-4 h-4" /> Back to queued</button>}
                {l.status === 'FAILED' && <button className={btnCls.danger} onClick={() => { suppressEmail(tenantId, l.toEmail, 'BOUNCED', 'Send log: bounced', actor); setNote('Address added to the do-not-email list.'); }}>Bounced: stop emailing this address</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {failing && <PromptModal title="Mark as failed" label="What went wrong? (bounced, wrong address, mail app error...)" confirmText="Mark failed" danger onSubmit={(v) => { const r = setLogStatus(tenantId, failing.id, 'FAILED', actor, { error: v }); return r.ok ? null : r.errors; }} onClose={() => setFailing(null)} />}
    </div>
  );
};
