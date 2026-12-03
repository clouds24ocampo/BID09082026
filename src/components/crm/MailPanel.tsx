import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bot, CalendarClock, Download, Inbox, Mail as MailIcon, MailPlus, Paperclip, RefreshCw, Reply, Search, ShieldOff, TriangleAlert } from 'lucide-react';
import { LIFECYCLES, LIFECYCLE_LABEL, MAIL_STATE_LABEL, type Activity, type Contact, type Lifecycle, type Mail } from '../../utils/crmCore';
import { probeBridge, type Availability } from '../../utils/crmMailClient';
import { detectInjection } from '../../utils/crmAi';
import { getDevice, loadMailAttachment, loadMailBody, markSeen, syncMail, type MailBody } from '../../utils/crmMailStore';
import { optOutContact, suppressEmail, updateRecord } from '../../utils/crmStore';
import { parseIso } from '../../utils/crmMeet';
import type { CrmCtx } from './crmData';
import { MailCompose } from './MailCompose';
import { MailSetupWizard } from './MailSetupWizard';
import { PlaybookPanel } from './PlaybookPanel';
import { Badge, Empty, Notice, btnCls, cardCls, fmtWhen, inputCls } from './crmUi';

type Tab = 'inbox' | 'sent' | 'drafts' | 'approval' | 'meetings' | 'playbook' | 'account';
const POLL_MS = 90_000;

const person = (a: { name: string; email: string }) => a.name || a.email;

interface Row { threadId: string; last: Mail; unread: number; count: number }
function rowsFor(mails: Mail[], tab: Tab, q: string): Row[] {
  const pick = (m: Mail) => {
    if (tab === 'inbox') return m.direction === 'IN';
    if (tab === 'sent') return m.direction === 'OUT' && (m.state === 'SENT' || m.state === 'FAILED');
    if (tab === 'drafts') return m.direction === 'OUT' && m.state === 'DRAFT';
    return m.direction === 'OUT' && m.state === 'NEEDS_APPROVAL';
  };
  const needle = q.trim().toLowerCase();
  const by = new Map<string, Mail[]>();
  for (const m of mails.filter(pick)) {
    if (needle && !`${m.subject} ${m.snippet} ${m.from.name} ${m.from.email} ${m.to.map((a) => a.email).join(' ')}`.toLowerCase().includes(needle)) continue;
    (by.get(m.threadId) ?? by.set(m.threadId, []).get(m.threadId)!).push(m);
  }
  return [...by.entries()].map(([threadId, ms]) => {
    const sorted = ms.sort((a, b) => a.date.localeCompare(b.date));
    return { threadId, last: sorted[sorted.length - 1], unread: sorted.filter((m) => m.direction === 'IN' && !m.seen).length, count: mails.filter((m) => m.threadId === threadId && m.state !== 'DRAFT' && m.state !== 'NEEDS_APPROVAL').length };
  }).sort((a, b) => b.last.date.localeCompare(a.last.date));
}

export const MailPanel: React.FC<{ ctx: CrmCtx }> = ({ ctx }) => {
  const { tenantId, actor, data } = ctx;
  const [avail, setAvail] = useState<Availability | null>(null);
  const [rev, setRev] = useState(0);
  const device = useMemo(() => getDevice(tenantId), [tenantId, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  const account = device.account;
  const [tab, setTab] = useState<Tab>('inbox');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [compose, setCompose] = useState<{ replyTo?: Mail; draft?: Mail; contact?: Contact; ai?: boolean } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState('');
  const busy = useRef(false);

  useEffect(() => { void probeBridge().then(setAvail); }, []);
  const connected = !!account && avail?.available === true;

  const doSync = useCallback(async (quiet = false) => {
    if (busy.current) return;
    busy.current = true; setSyncing(true);
    try {
      const r = await syncMail(tenantId, actor);
      setRev((x) => x + 1);
      if (!quiet || r.added) setMsg(r.added ? `${r.added} new email${r.added > 1 ? 's' : ''}${r.leads ? `, ${r.leads} new lead${r.leads > 1 ? 's' : ''}` : ''}${r.optOuts ? `, ${r.optOuts} look like an unsubscribe request` : ''}.` : 'No new email.');
    } catch (e) { setMsg((e as Error).message); }
    busy.current = false; setSyncing(false);
  }, [tenantId, actor]);

  // first sync when the tab opens, then poll while the app is open and visible
  useEffect(() => {
    if (!connected) return;
    const last = device.lastSyncAt ? Date.parse(device.lastSyncAt) : 0;
    if (!device.lastSyncAt || Date.now() - last > 60_000) void doSync(true);
    if (!device.autoPoll) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') void doSync(true); }, POLL_MS);
    return () => clearInterval(t);
  }, [connected, device.autoPoll]); // eslint-disable-line react-hooks/exhaustive-deps

  const counts = useMemo(() => ({
    inbox: data.mails.filter((m) => m.direction === 'IN' && !m.seen).length,
    drafts: data.mails.filter((m) => m.direction === 'OUT' && m.state === 'DRAFT').length,
    approval: data.mails.filter((m) => m.direction === 'OUT' && m.state === 'NEEDS_APPROVAL').length,
    meetings: data.acts.filter((a) => a.meeting?.status === 'SCHEDULED' && parseIso(a.meeting.end) > Date.now()).length,
  }), [data.mails, data.acts]);
  const rows = useMemo(() => (tab === 'inbox' || tab === 'sent' || tab === 'drafts' || tab === 'approval' ? rowsFor(data.mails, tab, q) : []), [data.mails, tab, q]);

  const TABS: { id: Tab; label: string; n?: number }[] = [
    { id: 'inbox', label: 'Inbox', n: counts.inbox }, { id: 'sent', label: 'Sent' }, { id: 'drafts', label: 'Drafts', n: counts.drafts },
    { id: 'approval', label: 'Needs approval', n: counts.approval }, { id: 'meetings', label: 'Meetings', n: counts.meetings }, { id: 'playbook', label: 'Reply playbook' }, { id: 'account', label: 'Mailbox setup' },
  ];

  const openRow = (r: Row) => {
    if (tab === 'drafts' || tab === 'approval') { setCompose({ draft: r.last, replyTo: r.last.inReplyTo ? data.mails.find((m) => m.messageId === r.last.inReplyTo) : undefined, contact: data.contacts.find((c) => c.id === r.last.contactId) }); return; }
    setOpen(r.threadId);
  };

  if (avail && !avail.available && tab !== 'account' && tab !== 'playbook' && !data.mails.length) {
    return (
      <div className="space-y-3">
        <Empty icon={<MailIcon className="w-6 h-6" />} title="Not connected" hint={avail.reason}>
          <button className={btnCls.ghost} onClick={() => setTab('playbook')}>Edit the reply playbook</button>
        </Empty>
      </div>
    );
  }

  return (
    <div className="space-y-3 min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        {account ? <Badge tone={connected ? 'green' : 'amber'}>{connected ? `Connected: ${account.address}` : 'Mailbox saved, bridge offline'}</Badge> : <Badge tone="amber">Not connected</Badge>}
        {avail?.available && avail.mock && <Badge tone="violet">Test mode</Badge>}
        <button className={btnCls.primary} disabled={!connected} onClick={() => setCompose({})}><MailPlus className="w-4 h-4" /> New email</button>
        <button className={btnCls.ghost} disabled={!connected || syncing} onClick={() => doSync(false)}><RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} /> {syncing ? 'Checking...' : 'Check mail'}</button>
        {device.lastSyncAt && <span className="text-[11px] text-slate-500">Last checked {fmtWhen(device.lastSyncAt)}</span>}
      </div>
      {msg && <Notice>{msg}</Notice>}

      <div role="tablist" aria-label="Mail sections" className="flex flex-wrap gap-1.5">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => { setTab(t.id); setOpen(null); }} className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border cursor-pointer min-h-10 ${tab === t.id ? 'bg-cyan-600/25 border-cyan-500 text-white' : 'bg-slate-900/80 border-slate-800 text-slate-300 hover:text-white'}`}>
            {t.label}{t.n ? <span className="px-1.5 rounded-full bg-cyan-600 text-white text-[10px]">{t.n}</span> : null}
          </button>
        ))}
      </div>

      {tab === 'account' && (avail?.available ? <MailSetupWizard ctx={ctx} mock={avail.mock} onChanged={() => { setRev((x) => x + 1); ctx.reload(); }} /> : <Notice tone="warn">{avail ? avail.reason : 'Checking the mail bridge...'}</Notice>)}
      {tab === 'playbook' && <PlaybookPanel ctx={ctx} />}
      {tab === 'meetings' && <Meetings ctx={ctx} />}

      {(tab === 'inbox' || tab === 'sent' || tab === 'drafts' || tab === 'approval') && (
        !account ? (
          <Empty icon={<Inbox className="w-6 h-6" />} title="Not connected" hint="Connect your company mailbox to send and receive email here. Every email is recorded against a contact, and new senders become leads.">
            <button className={btnCls.primary} onClick={() => setTab('account')}>Set up my mailbox</button>
          </Empty>
        ) : (
          <div className="grid md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] gap-3 items-start">
            <div className={`${open ? 'hidden md:block' : ''} space-y-2 min-w-0`}>
              <label className="relative block"><span className="sr-only">Search mail</span><Search className="w-4 h-4 text-slate-500 absolute left-3 top-3" /><input className={`${inputCls} pl-9`} placeholder="Search mail" value={q} onChange={(e) => setQ(e.target.value)} /></label>
              {rows.length === 0 ? <Empty icon={<Inbox className="w-6 h-6" />} title={tab === 'approval' ? 'Nothing waiting for approval' : tab === 'drafts' ? 'No drafts' : tab === 'sent' ? 'Nothing sent yet' : q ? 'No mail matches' : 'Inbox is empty'} hint={tab === 'approval' ? 'AI drafts appear here. They are never sent until you approve them.' : 'Press "Check mail" to fetch new messages.'} /> : (
                <ul className="space-y-1.5" aria-label={`${tab} messages`}>
                  {rows.map((r) => (
                    <li key={r.threadId}>
                      <button onClick={() => openRow(r)} className={`w-full text-left rounded-xl border p-2.5 cursor-pointer min-w-0 ${open === r.threadId ? 'border-cyan-500 bg-cyan-950/30' : 'border-slate-800 bg-slate-900/70 hover:border-slate-600'}`}>
                        <div className="flex items-center gap-2 min-w-0"><span className={`text-xs truncate flex-1 ${r.unread ? 'font-black text-white' : 'font-semibold text-slate-200'}`}>{r.last.direction === 'IN' ? person(r.last.from) : `To ${person(r.last.to[0] ?? { name: '', email: '' })}`}</span><span className="text-[10px] text-slate-500 shrink-0">{r.last.date.slice(5, 10)}</span></div>
                        <p className={`text-xs truncate ${r.unread ? 'font-bold text-white' : 'text-slate-300'}`}>{r.last.subject}</p>
                        <p className="text-[11px] text-slate-500 truncate">{r.last.snippet}</p>
                        <div className="flex gap-1 mt-1 flex-wrap">{r.unread > 0 && <Badge tone="cyan">{r.unread} new</Badge>}{r.count > 1 && <Badge>{r.count} messages</Badge>}{r.last.ai && <Badge tone="violet">AI draft</Badge>}{r.last.state === 'FAILED' && <Badge tone="red">Failed</Badge>}{r.last.optOutSuggested && <Badge tone="amber">Unsubscribe?</Badge>}</div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className={`${open ? '' : 'hidden md:block'} min-w-0`}>
              {open ? <Thread ctx={ctx} threadId={open} onBack={() => setOpen(null)} onCompose={setCompose} onChanged={() => setRev((x) => x + 1)} /> : <div className="hidden md:flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-2xl h-48">Select a conversation</div>}
            </div>
          </div>
        )
      )}

      {compose && account && <MailCompose ctx={ctx} account={account} replyTo={compose.replyTo} draft={compose.draft} contact={compose.contact} startWithAi={compose.ai} onClose={() => setCompose(null)} onDone={() => { ctx.reload(); setRev((x) => x + 1); }} />}
    </div>
  );
};

// ───────────────────────────── thread ─────────────────────────────

const CSP = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\"><base target=\"_blank\"><style>body{font:14px/1.5 Arial,sans-serif;color:#111;margin:8px;word-wrap:break-word}img{max-width:100%;height:auto}table{max-width:100%}</style>";

const Thread: React.FC<{ ctx: CrmCtx; threadId: string; onBack: () => void; onCompose: (c: { replyTo?: Mail; contact?: Contact; ai?: boolean }) => void; onChanged: () => void }> = ({ ctx, threadId, onBack, onCompose, onChanged }) => {
  const { tenantId, actor, data } = ctx;
  const msgs = useMemo(() => data.mails.filter((m) => m.threadId === threadId && m.state !== 'DRAFT' && m.state !== 'NEEDS_APPROVAL').sort((a, b) => a.date.localeCompare(b.date)), [data.mails, threadId]);
  const [bodies, setBodies] = useState<Record<string, MailBody>>({});
  const [formatted, setFormatted] = useState<Record<string, boolean>>({});
  const [done, setDone] = useState<Record<string, boolean>>({});
  const contact = data.contacts.find((c) => c.id === msgs.find((m) => m.contactId)?.contactId);
  const lastIn = [...msgs].reverse().find((m) => m.direction === 'IN');

  useEffect(() => {
    let live = true;
    (async () => {
      const next: Record<string, MailBody> = {};
      for (const m of msgs) next[m.id] = await loadMailBody(tenantId, m.id);
      if (live) setBodies(next);
    })();
    for (const m of msgs) if (m.direction === 'IN' && !m.seen) markSeen(tenantId, m.id);
    return () => { live = false; };
  }, [msgs, tenantId]);

  const download = async (key: string, name: string) => {
    const a = await loadMailAttachment(key);
    if (!a) return;
    const link = document.createElement('a');
    link.href = a.dataUrl; link.download = name; document.body.appendChild(link); link.click(); link.remove();
  };
  const stopContacting = (m: Mail) => {
    const c = data.contacts.find((x) => x.id === m.contactId);
    const r = c ? optOutContact(tenantId, c.id, 'UNSUBSCRIBED', 'Inbound email asked to stop', actor) : suppressEmail(tenantId, m.from.email, 'UNSUBSCRIBED', 'Inbound email asked to stop', actor);
    if (r.ok) { setDone({ ...done, [m.id]: true }); onChanged(); }
  };

  if (!msgs.length) return <Notice>This conversation is empty.</Notice>;
  return (
    <div className="space-y-3 min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <button className={`${btnCls.ghost} md:hidden`} onClick={onBack}><ArrowLeft className="w-4 h-4" /> Back</button>
        <h3 className="text-sm font-black text-white break-words flex-1 min-w-0">{msgs[0].subject}</h3>
        {lastIn && <button className={btnCls.primary} onClick={() => onCompose({ replyTo: lastIn, contact })}><Reply className="w-4 h-4" /> Reply</button>}
        {lastIn && <button className={btnCls.ghost} onClick={() => onCompose({ replyTo: lastIn, contact, ai: true })}><Bot className="w-4 h-4" /> Draft reply with AI</button>}
      </div>
      {contact ? (
        <div className={`${cardCls} p-2.5 flex flex-wrap items-center gap-2 text-xs`}>
          <b className="text-white">{contact.name}</b><span className="text-slate-400 break-all">{contact.email}</span>
          <label className="flex items-center gap-1.5 ml-auto"><span className="text-slate-400">Stage</span>
            <select aria-label="Lifecycle stage" className={`${inputCls} !py-1 !w-auto`} value={contact.lifecycle ?? 'LEAD'} onChange={(e) => { updateRecord(tenantId, 'contact', contact.id, { lifecycle: e.target.value as Lifecycle }, actor); onChanged(); }}>
              {LIFECYCLES.map((l) => <option key={l} value={l}>{LIFECYCLE_LABEL[l]}</option>)}
            </select></label>
          {contact.consent.status !== 'GRANTED' && <Badge>No marketing consent: replies only</Badge>}
        </div>
      ) : <Notice>This sender is not in your contacts (automatic or bulk mail is stored without creating a lead).</Notice>}

      <ul className="space-y-2">
        {msgs.map((m) => {
          const b = bodies[m.id];
          const inj = m.direction === 'IN' && b ? detectInjection(b.text) : null;
          return (
            <li key={m.id} className={`${cardCls} p-3 space-y-2 min-w-0 ${m.direction === 'OUT' ? 'border-l-4 !border-l-cyan-600' : ''}`}>
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1"><p className="text-xs font-bold text-white break-all">{person(m.from)} <span className="font-normal text-slate-500">&lt;{m.from.email}&gt;</span></p><p className="text-[11px] text-slate-500 break-all">To {m.to.map((a) => a.email).join(', ')} · {fmtWhen(m.date)} (Manila)</p></div>
                <Badge tone={m.state === 'FAILED' ? 'red' : m.direction === 'IN' ? 'slate' : 'green'}>{MAIL_STATE_LABEL[m.state]}</Badge>
                {m.ai && <Badge tone="violet">{m.ai.edited ? 'AI draft, edited' : 'AI draft'}</Badge>}
              </div>
              {m.error && <p className="text-xs text-red-300 break-words">{m.error}</p>}
              {inj?.suspected && <div className="flex gap-2 text-xs rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-100 p-2"><TriangleAlert className="w-4 h-4 shrink-0" /><span>This email contains text that tries to instruct an AI ({inj.matches.join(', ')}). It is treated as plain data.</span></div>}
              {m.optOutSuggested && !done[m.id] && (
                <div className="flex flex-wrap items-center gap-2 text-xs rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-100 p-2"><ShieldOff className="w-4 h-4 shrink-0" /><span className="flex-1">This looks like a request to stop contacting them.</span><button className={btnCls.danger} onClick={() => stopContacting(m)}>Add to do-not-contact list</button></div>
              )}
              {done[m.id] && <p className="text-xs text-emerald-300">Added to the do-not-contact list.</p>}
              {b ? (
                formatted[m.id] && b.html ? <iframe title={`Formatted email from ${person(m.from)}`} sandbox="" referrerPolicy="no-referrer" srcDoc={`${CSP}${b.html}`} className="w-full bg-white rounded" style={{ height: 420, border: 0 }} />
                  : <pre className="text-xs text-slate-200 whitespace-pre-wrap break-words font-sans max-h-96 overflow-y-auto">{b.text || '(no text)'}</pre>
              ) : <p className="text-xs text-slate-500">Loading...</p>}
              {b?.html && <button className={btnCls.ghost} onClick={() => setFormatted({ ...formatted, [m.id]: !formatted[m.id] })}>{formatted[m.id] ? 'Show plain text' : 'Show formatted (images blocked)'}</button>}
              {m.attachments.filter((a) => !a.inline || a.size > 0).length > 0 && (
                <ul className="flex flex-wrap gap-1.5">{m.attachments.map((a, i) => (
                  <li key={i}>{a.key ? <button className={btnCls.ghost} onClick={() => download(a.key, a.name)}><Paperclip className="w-3.5 h-3.5" /> {a.name} ({Math.max(1, Math.round(a.size / 1024))} KB) <Download className="w-3.5 h-3.5" /></button> : <Badge tone="amber">{a.name}: too large to keep ({Math.round(a.size / 1024)} KB)</Badge>}</li>
                ))}</ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
};

// ───────────────────────────── meetings ─────────────────────────────

const Meetings: React.FC<{ ctx: CrmCtx }> = ({ ctx }) => {
  const { tenantId, actor, data } = ctx;
  const list = data.acts.filter((a): a is Activity & { meeting: NonNullable<Activity['meeting']> } => !!a.meeting && !a.archived).sort((a, b) => a.meeting.start.localeCompare(b.meeting.start));
  const soon = Date.now() + 48 * 3_600_000;
  const set = (a: Activity, status: 'DONE' | 'NO_SHOW' | 'CANCELLED') => { updateRecord(tenantId, 'act', a.id, { meeting: { ...a.meeting!, status } }, actor); };
  if (!list.length) return <Empty icon={<CalendarClock className="w-6 h-6" />} title="No meetings yet" hint="Open a conversation, press Reply, and add a meeting invite. Sending it records the meeting here and moves the lead to Meeting set." />;
  return (
    <ul className="space-y-2" aria-label="Meetings">
      {list.map((a) => {
        const st = parseIso(a.meeting.start);
        const reminder = a.meeting.status === 'SCHEDULED' && st > Date.now() && st < soon;
        return (
          <li key={a.id} className={`${cardCls} p-3 flex flex-wrap items-center gap-2 ${reminder ? '!border-amber-500/60' : ''}`}>
            <div className="min-w-0 flex-1"><p className="text-sm font-bold text-white break-words">{a.subject}</p><p className="text-[11px] text-slate-400">{a.meeting.start.replace('T', ' ').slice(0, 16)} to {a.meeting.end.slice(11, 16)} (Manila) · {a.meeting.attendeeEmail}{a.meeting.link ? ` · ${a.meeting.link}` : ''}</p></div>
            {reminder && <Badge tone="amber">Reminder: within 48 hours</Badge>}
            <Badge tone={a.meeting.status === 'DONE' ? 'green' : a.meeting.status === 'SCHEDULED' ? 'cyan' : 'red'}>{a.meeting.status === 'NO_SHOW' ? 'No-show' : a.meeting.status.charAt(0) + a.meeting.status.slice(1).toLowerCase()}</Badge>
            {a.meeting.status === 'SCHEDULED' && <><button className={btnCls.ghost} onClick={() => set(a, 'DONE')}>Done</button><button className={btnCls.ghost} onClick={() => set(a, 'NO_SHOW')}>No-show</button><button className={btnCls.ghost} onClick={() => set(a, 'CANCELLED')}>Cancel</button></>}
          </li>
        );
      })}
    </ul>
  );
};
