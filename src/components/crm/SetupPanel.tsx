import React, { useState } from 'react';
import { ServerOff, ShieldCheck } from 'lucide-react';
import { DEFAULT_SETTINGS, SERIAL_RE, formatDateLong, type CrmSettings, type SerialMode } from '../../utils/crmCore';
import { listDamaged, liftSuppression, saveSettings, suppressEmail } from '../../utils/crmStore';
import { PROVIDER_OPTIONS, getEmailProvider, NOT_CONNECTED_MESSAGE } from '../../utils/crmSend';
import type { CrmCtx } from './crmData';
import { Badge, Errors, Field, Notice, PromptModal, btnCls, cardCls, inputCls } from './crmUi';

export const SetupPanel: React.FC<{ ctx: CrmCtx }> = ({ ctx }) => {
  const { data, tenantId, actor } = ctx;
  const [s, setS] = useState<CrmSettings>({ ...DEFAULT_SETTINGS, ...data.settings, mailingAddress: data.settings.mailingAddress || ctx.companyAddress });
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [lifting, setLifting] = useState<string | null>(null);
  const [addEmail, setAddEmail] = useState('');
  const [addErr, setAddErr] = useState<string[]>([]);
  const set = (k: keyof CrmSettings) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => { setS({ ...s, [k]: e.target.value } as CrmSettings); setSaved(false); };
  const provider = getEmailProvider();
  const damaged = listDamaged(tenantId);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const r = saveSettings(tenantId, s, actor);
    if (r.ok) { setErrors([]); setSaved(true); } else setErrors(r.errors);
  };
  const addSupp = (e: React.FormEvent) => {
    e.preventDefault();
    const r = suppressEmail(tenantId, addEmail, 'MANUAL', 'Added by staff', actor);
    if (r.ok) { setAddEmail(''); setAddErr([]); } else setAddErr(r.errors);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2 items-start">
      <form onSubmit={submit} className={`${cardCls} p-3 space-y-3`}>
        <h3 className="text-sm font-black text-white">Sender and privacy details</h3>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Sender name"><input className={inputCls} value={s.senderName} onChange={set('senderName')} /></Field>
          <Field label="Sender email"><input type="email" className={inputCls} value={s.senderEmail} onChange={set('senderEmail')} /></Field>
          <Field label="Reply-to / opt-out email" hint="Where people write to unsubscribe."><input type="email" className={inputCls} value={s.replyTo} onChange={set('replyTo')} /></Field>
          <Field label="Privacy contact name (DPO)"><input className={inputCls} value={s.privacyContactName} onChange={set('privacyContactName')} /></Field>
          <Field label="Privacy contact email"><input type="email" className={inputCls} value={s.privacyContactEmail} onChange={set('privacyContactEmail')} /></Field>
          <Field label="Reference code in subject" hint="Optional code like AB2C-D3EF so replies can be matched by hand. Off by default: a code at the start of every subject can look like spam.">
            <select className={inputCls} value={s.serialMode} onChange={set('serialMode')}>{(['OFF', 'SUFFIX', 'PREFIX'] as SerialMode[]).map((m) => <option key={m} value={m}>{m === 'OFF' ? 'Off' : m === 'SUFFIX' ? 'At the end of the subject' : 'At the start of the subject'}</option>)}</select>
          </Field>
        </div>
        <Field label="Company mailing address (shown in every email footer)"><textarea rows={2} className={inputCls} value={s.mailingAddress} onChange={set('mailingAddress')} /></Field>
        <Errors errors={errors} />
        <div className="flex items-center gap-3"><button type="submit" className={btnCls.primary}>Save settings</button>{saved && <span role="status" className="text-xs text-emerald-300">Saved.</span>}</div>
        <p className="text-[11px] text-slate-500">Reply matching pattern for codes: <code>{String(SERIAL_RE)}</code></p>
      </form>

      <div className="space-y-4 min-w-0">
        <section className={`${cardCls} p-3 space-y-2`} aria-label="Email provider">
          <h3 className="text-sm font-black text-white flex items-center gap-2"><ServerOff className="w-4 h-4 text-amber-400" /> Email provider <Badge tone="amber">{provider.label}</Badge></h3>
          <Notice tone="warn">{NOT_CONNECTED_MESSAGE} BiDOCS is a local-first app with no mail server. A browser cannot send email by itself and must never hold SMTP passwords or API keys, so messages are handed to your own mail app (mailto, copy, .eml). Automatic delivery, open/click tracking, bounce handling, scheduled sends and a shared inbox all need a server-side provider that is not built yet. Options that fit this app:</Notice>
          <ul className="text-xs text-slate-300 space-y-1.5 list-disc list-inside">{PROVIDER_OPTIONS.map((p) => <li key={p.name}><b>{p.name}</b>: {p.needs}</li>)}</ul>
        </section>

        <section className={`${cardCls} p-3 space-y-3`} aria-label="Do-not-email list">
          <h3 className="text-sm font-black text-white flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-emerald-400" /> Do-not-email list ({data.supps.filter((x) => !x.lifted).length})</h3>
          <p className="text-[11px] text-slate-400">Anyone on this list is excluded from every campaign. Entries are never deleted; lifting one needs the evidence of new consent and is logged.</p>
          <form onSubmit={addSupp} className="flex gap-2 items-end flex-wrap"><label className="flex-1 min-w-[10rem] text-xs"><span className="block font-semibold text-slate-300 mb-1">Add an address</span><input type="email" className={inputCls} value={addEmail} onChange={(e) => setAddEmail(e.target.value)} /></label><button className={btnCls.ghost} type="submit" disabled={!addEmail.trim()}>Add</button></form>
          <Errors errors={addErr} />
          {data.supps.length === 0 ? <p className="text-xs text-slate-500">No one has opted out yet.</p> : (
            <ul className="space-y-1.5">{data.supps.map((x) => (
              <li key={x.email} className="flex items-center justify-between gap-2 text-xs rounded-lg bg-slate-950 border border-slate-800 p-2">
                <div className="min-w-0"><p className="text-slate-200 break-all">{x.email}</p><p className="text-[10px] text-slate-500">{x.reason} · {x.source} · {formatDateLong(x.at)}{x.lifted ? ` · lifted: ${x.lifted.note}` : ''}</p></div>
                {x.lifted ? <Badge>Lifted</Badge> : <button className={btnCls.ghost} onClick={() => setLifting(x.email)}>Lift</button>}
              </li>))}</ul>
          )}
        </section>

        <section className={`${cardCls} p-3 space-y-1.5 text-xs text-slate-300`} aria-label="Privacy notes">
          <h3 className="text-sm font-black text-white">How this follows the Data Privacy Act (RA 10173)</h3>
          <ul className="list-disc list-inside space-y-1">
            <li>Consent source and date are recorded; promotional mail needs consent and is blocked otherwise.</li>
            <li>Every promotional email carries your address, an opt-out line and the privacy contact.</li>
            <li>Each contact can be downloaded as JSON (access) and permanently erased (erasure); the opt-out stays.</li>
            <li>The audit trail records what was done, but never contact names or emails.</li>
            <li>Data stays on this device (and your own online sync if you enabled it). Have counsel confirm your obligations.</li>
          </ul>
          {damaged.length > 0 && <Notice tone="warn">{damaged.length} stored CRM record{damaged.length > 1 ? 's' : ''} could not be read and are not shown.</Notice>}
        </section>
      </div>
      {lifting && <PromptModal title={`Lift opt-out for ${lifting}`} label="Evidence of new consent (what, when, how)" minLength={5} confirmText="Lift" onSubmit={(v) => { const r = liftSuppression(tenantId, lifting, v, actor); return r.ok ? null : r.errors; }} onClose={() => setLifting(null)} />}
    </div>
  );
};
