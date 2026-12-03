import React, { useEffect, useMemo, useState } from 'react';
import { consumeOpenCrmTab } from '../../utils/bidocsAiCrm';
import { AtSign, Building2, ClipboardList, FileText, Inbox, Mail, Megaphone, PenSquare, Settings2, Target, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { isApproverRole } from '../../types';
import { formatPesos } from '../../utils/ledgerMoney';
import { isOverdue, manilaDate, pipelineTotals } from '../../utils/crmCore';
import { useCrmData, useSuppressed, type CrmCtx } from './crmData';
import { ContactsPanel } from './ContactsPanel';
import { OrgsPanel } from './OrgsPanel';
import { PipelinePanel } from './PipelinePanel';
import { ActivitiesPanel } from './ActivitiesPanel';
import { TemplatesPanel } from './TemplatesPanel';
import { CampaignsPanel } from './CampaignsPanel';
import { ComposerPanel } from './ComposerPanel';
import { SendLogPanel } from './SendLogPanel';
import { SetupPanel } from './SetupPanel';
import { MailPanel } from './MailPanel';
import { cardCls } from './crmUi';

const TABS = [
  { id: 'contacts', label: 'Contacts', icon: Users },
  { id: 'mail', label: 'Mail', icon: AtSign },
  { id: 'orgs', label: 'Organizations', icon: Building2 },
  { id: 'pipeline', label: 'Pipeline', icon: Target },
  { id: 'activities', label: 'Activities', icon: ClipboardList },
  { id: 'templates', label: 'Templates', icon: FileText },
  { id: 'campaigns', label: 'Campaigns', icon: Megaphone },
  { id: 'composer', label: 'Composer', icon: PenSquare },
  { id: 'log', label: 'Send log', icon: Inbox },
  { id: 'setup', label: 'Setup & privacy', icon: Settings2 },
] as const;

export const CrmView: React.FC = () => {
  const { currentTenant, currentUser } = useAuth();
  const tenantId = currentTenant?.id || '';
  const { data, reload } = useCrmData(tenantId);
  const suppressed = useSuppressed(data.supps);
  const [tab, setTab] = useState<string>(() => {
    const requested = consumeOpenCrmTab();
    return requested && TABS.some((t) => t.id === requested) ? requested : 'contacts';
  });
  const [composeFor, setComposeFor] = useState<string | undefined>();

  useEffect(() => {
    const requested = consumeOpenCrmTab();
    if (requested && TABS.some((t) => t.id === requested)) setTab(requested);
  }, []);

  const ctx: CrmCtx = useMemo(() => ({
    tenantId,
    actor: { id: currentUser?.id, name: currentUser?.fullName || currentUser?.email || 'Authorized User' },
    companyName: currentTenant?.companyName || '',
    companyAddress: currentTenant?.address || '',
    companyLogo: currentTenant?.logoUrl,
    brandColor: currentTenant?.brandColor,
    isApprover: isApproverRole(currentUser?.role),
    data, suppressed, reload,
    go: (t, contactId) => { setTab(t); setComposeFor(contactId); },
  }), [tenantId, currentUser, currentTenant, data, suppressed, reload]);

  const today = manilaDate();
  const live = data.contacts.filter((c) => !c.archived);
  const totals = pipelineTotals(data.deals);
  const stats = [
    ['Contacts', String(live.length), `${live.filter((c) => c.consent.status === 'GRANTED').length} with consent`],
    ['Open pipeline', formatPesos(totals.openCents), `${totals.openCount} deals`],
    ['Tasks due', String(data.acts.filter((a) => isOverdue(a, today) || (a.kind === 'TASK' && !a.done && !a.archived && a.dueDate === today)).length), `${data.acts.filter((a) => isOverdue(a, today)).length} overdue`],
    ['Emails to send', String(data.logs.filter((l) => !l.archived && l.status === 'QUEUED').length), `${data.logs.filter((l) => !l.archived && l.status === 'SENT_MANUALLY').length} sent manually`],
  ];

  if (!tenantId) return null;

  return (
    <div className="space-y-4 animate-fadeIn max-w-7xl mx-auto w-full min-w-0">
      <div className="rounded-2xl border border-cyan-800/50 bg-linear-to-r from-cyan-950/70 via-slate-900/90 to-blue-950/70 p-4 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-cyan-600/25 text-cyan-300 border border-cyan-500/40"><Mail className="w-6 h-6" /></div>
          <div className="min-w-0">
            <h1 className="text-xl font-black text-white">CRM &amp; Email</h1>
            <p className="text-xs text-slate-300">Contacts, deals and email for your bids. Local-first: mail goes through your own mailbox (Mail tab) or is handed to your mail app, and nothing is sent until you press Send.</p>
          </div>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mt-4">
          {stats.map(([a, b, c]) => <div key={a} className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5 min-w-0"><p className="text-[10px] uppercase tracking-wider font-bold text-slate-400">{a}</p><p className="text-lg font-black font-mono text-white truncate">{b}</p><p className="text-[11px] text-slate-500 truncate">{c}</p></div>)}
        </div>
      </div>

      <div role="tablist" aria-label="CRM sections" className="flex flex-wrap gap-1.5">
        {TABS.map((t) => {
          const Icon = t.icon;
          const on = tab === t.id;
          return (
            <button key={t.id} role="tab" id={`crm-tab-${t.id}`} aria-selected={on} aria-controls="crm-panel" onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border cursor-pointer transition min-h-10 ${on ? 'bg-cyan-600/25 border-cyan-500 text-white' : 'bg-slate-900/80 border-slate-800 text-slate-300 hover:text-white hover:border-slate-600'}`}>
              <Icon className="w-4 h-4" /> {t.label}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id="crm-panel" aria-labelledby={`crm-tab-${tab}`} className={`${cardCls} p-3 sm:p-4 min-w-0`}>
        {tab === 'contacts' && <ContactsPanel ctx={ctx} />}
        {tab === 'mail' && <MailPanel ctx={ctx} />}
        {tab === 'orgs' && <OrgsPanel ctx={ctx} />}
        {tab === 'pipeline' && <PipelinePanel ctx={ctx} />}
        {tab === 'activities' && <ActivitiesPanel ctx={ctx} />}
        {tab === 'templates' && <TemplatesPanel ctx={ctx} />}
        {tab === 'campaigns' && <CampaignsPanel ctx={ctx} />}
        {tab === 'composer' && <ComposerPanel ctx={ctx} contactId={composeFor} />}
        {tab === 'log' && <SendLogPanel ctx={ctx} />}
        {tab === 'setup' && <SetupPanel ctx={ctx} />}
      </div>
    </div>
  );
};

export default CrmView;
