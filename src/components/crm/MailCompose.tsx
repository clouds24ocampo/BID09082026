import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, CalendarPlus, Paperclip, Save, Send, Trash2 } from 'lucide-react';
import { checkEligibility, hasPlaceholders, isValidEmail, manilaDate, type Addr, type Contact, type Mail, type MailAiInfo } from '../../utils/crmCore';
import { replySubject, stripQuoted } from '../../utils/crmMail';
import { DEFAULT_AI, buildDraftMessages, detectInjection, guardDraft, needsOwner, streamDraft, AiError, type ThreadTurn } from '../../utils/crmAi';
import { suggestSlots, fromManila, slotLabel, type Slot } from '../../utils/crmMeet';
import { approveAndSend, deleteDraft, getDevice, getPlaybook, loadMailBody, planMeeting, saveMailDraft, type MeetingPlan } from '../../utils/crmMailStore';
import type { PublicAccount } from '../../utils/crmMailClient';
import { mergeFor, renderRich, useEmailImages, type CrmCtx } from './crmData';
import { EmailPreview } from './EmailPreview';
import { Badge, Errors, Field, Modal, Notice, btnCls, inputCls } from './crmUi';

const MAX_ATTACH = 5 * 1024 * 1024;
const readB64 = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(f); });
type Att = { name: string; type: string; base64: string; size: number };

export interface ComposeProps {
  ctx: CrmCtx;
  account: PublicAccount;
  /** Reply to this message. */
  replyTo?: Mail;
  /** Existing draft being edited. */
  draft?: Mail;
  contact?: Contact;
  /** Start by asking the AI for a draft. */
  startWithAi?: boolean;
  onClose: () => void;
  onDone: () => void;
}

export const MailCompose: React.FC<ComposeProps> = ({ ctx, account, replyTo, draft, contact: contactProp, startWithAi, onClose, onDone }) => {
  const { tenantId, actor, data } = ctx;
  const playbook = useMemo(() => getPlaybook(tenantId), [tenantId]);
  const device = useMemo(() => getDevice(tenantId), [tenantId]);
  const initialTo: Addr = draft?.to[0] ?? (replyTo ? (replyTo.direction === 'IN' ? replyTo.from : replyTo.to[0]) : contactProp ? { name: contactProp.name, email: contactProp.email } : { name: '', email: '' });
  const [to, setTo] = useState(initialTo.email);
  const [toName, setToName] = useState(initialTo.name);
  const [subject, setSubject] = useState(draft?.subject ?? (replyTo ? replySubject(replyTo.subject) : ''));
  const [text, setText] = useState('');
  const [aiText, setAiText] = useState<string | undefined>();
  const [ai, setAi] = useState<MailAiInfo | undefined>(draft?.ai);
  const [templateId, setTemplateId] = useState(draft?.designed?.templateId ?? '');
  const [atts, setAtts] = useState<Att[]>([]);
  const [meeting, setMeeting] = useState<MeetingPlan | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [custom, setCustom] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'' | 'ai' | 'send' | 'save'>('');
  const [offerTimes, setOfferTimes] = useState(!!startWithAi);
  const [progress, setProgress] = useState('');
  const [draftRec, setDraftRec] = useState<Mail | undefined>(draft);
  const abort = useRef<AbortController | null>(null);
  const started = useRef(false);

  const contact = useMemo(() => contactProp ?? data.contacts.find((c) => !c.archived && c.email.toLowerCase() === to.trim().toLowerCase()), [contactProp, data.contacts, to]);
  const tpl = data.tpls.find((t) => t.id === templateId);
  const rich = !!tpl?.blocks?.length;
  const images = useEmailImages(rich ? tpl?.blocks : undefined);

  // initial body: an existing draft, or signature (+ quoted original for a reply)
  useEffect(() => {
    let live = true;
    (async () => {
      if (draft) {
        const b = await loadMailBody(tenantId, draft.id);
        if (live) { setText(b.text); setAiText(b.aiText); }
        return;
      }
      const quoted = replyTo ? await loadMailBody(tenantId, replyTo.id) : null;
      const q = quoted ? `\n\nOn ${replyTo!.date.slice(0, 10)}, ${replyTo!.from.name || replyTo!.from.email} wrote:\n${stripQuoted(quoted.text).split('\n').slice(0, 15).map((l) => `> ${l}`).join('\n')}` : '';
      if (live) setText(`${playbook.signature ? `\n\n${playbook.signature}` : ''}${q}`);
    })();
    return () => { live = false; };
  }, [draft, replyTo, tenantId, playbook.signature]);

  useEffect(() => () => abort.current?.abort(), []);

  const build = useCallback(
    (o: { dark?: boolean; highlight?: boolean; mode?: 'data' | 'cid' }) => renderRich(ctx, tpl!, { contact, subject, purpose: 'DIRECT', images, mode: o.mode ?? 'data', dark: o.dark, highlight: o.highlight }),
    [ctx, tpl, contact, subject, images],
  );
  const checks = useMemo(() => (rich && contact ? build({}) : null), [rich, contact, build]);

  const inbound = replyTo && replyTo.direction === 'IN' ? replyTo : undefined;
  const [inboundText, setInboundText] = useState('');
  useEffect(() => { if (inbound) void loadMailBody(tenantId, inbound.id).then((b) => setInboundText(b.text)); }, [inbound, tenantId]);
  const injection = useMemo(() => detectInjection(inboundText), [inboundText]);

  const finalText = rich ? checks?.text ?? '' : text;
  const elig = contact ? checkEligibility(contact, ctx.suppressed, 'DIRECT') : null;
  const warnings = [...guardDraft(text), ...(rich ? [] : hasPlaceholders(text) ? ['The text still contains {{fields}}.'] : [])];
  const owner = needsOwner(text);
  const blockers: string[] = [];
  if (!isValidEmail(to.trim())) blockers.push('Enter a valid recipient address.');
  if (!subject.trim()) blockers.push('Enter a subject.');
  if (!finalText.trim()) blockers.push('The message is empty.');
  if (owner !== null) blockers.push('The AI marked this draft [NEEDS OWNER]. Write the real answer and delete that line first.');
  if (rich && checks?.issues.some((i) => i.level === 'error')) blockers.push(...checks.issues.filter((i) => i.level === 'error').map((i) => i.message));
  if (rich && !contact) blockers.push('Choose a contact so the designed email can be filled in.');

  const pickTimes = () => {
    const s = suggestSlots({ now: Date.now(), rules: playbook.meeting, busy: playbook.busy, count: 3 });
    setSlots(s);
    return s;
  };

  const generate = async () => {
    setErrors([]); setNote(''); setBusy('ai'); setProgress('Asking J.A.M.A.I... a big model on a CPU can take a few minutes.');
    abort.current = new AbortController();
    const started = Date.now();
    try {
      const thread: ThreadTurn[] = [];
      if (replyTo) {
        const siblings = listThread(ctx, replyTo.threadId);
        for (const m of siblings.slice(-5)) {
          const b = await loadMailBody(tenantId, m.id);
          thread.push({ direction: m.direction, name: m.from.name, email: m.from.email, date: m.date, text: stripQuoted(b.text), });
        }
      }
      const times = offerTimes ? pickTimes().map((s) => s.label) : [];
      const msgs = buildDraftMessages({ playbook, companyName: ctx.companyName, contactName: contact?.name || toName || to, thread, slots: times, today: manilaDate(), senderName: account.displayName || ctx.actor.name });
      const r = await streamDraft(device.ai ?? DEFAULT_AI, msgs, (v) => { setText(v); setProgress(`Writing... ${Math.round((Date.now() - started) / 1000)} s`); }, { signal: abort.current.signal });
      const full = `${r.text}${playbook.signature ? `\n\n${playbook.signature}` : ''}`;
      setText(full); setAiText(full);
      const info: MailAiInfo = { drafted: true, model: r.model, provider: r.provider, edited: false, injectionSuspected: injection.suspected, at: new Date().toISOString() };
      setAi(info);
      setProgress(`Done in ${Math.round((Date.now() - started) / 1000)} s.`);
      // the draft goes to "Needs approval"; nothing is sent
      const saved = await saveMailDraft(tenantId, actor, account, { to: { name: toName, email: to.trim() }, subject, text: full, replyTo, contactId: contact?.id, ai: info, aiText: full, state: 'NEEDS_APPROVAL' }, draftRec);
      if (saved.ok) { setDraftRec(saved.mail); onDone(); setNote('The AI draft is saved in "Needs approval". Read it, change what you want, then press Approve and send.'); }
    } catch (e) {
      setProgress('');
      setErrors([e instanceof AiError ? e.message : `The AI could not write a draft: ${(e as Error).message}`]);
    }
    setBusy('');
  };

  useEffect(() => {
    if (startWithAi && !started.current && replyTo) { started.current = true; void generate(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addFiles = async (files: FileList | null) => {
    if (!files) return;
    const next = [...atts];
    for (const f of Array.from(files)) {
      if (f.size > MAX_ATTACH) { setErrors([`"${f.name}" is larger than 5 MB.`]); continue; }
      if (next.reduce((n, a) => n + a.size, 0) + f.size > 10 * 1024 * 1024) { setErrors(['Attachments together are limited to 10 MB.']); break; }
      next.push({ name: f.name, type: f.type || 'application/octet-stream', base64: await readB64(f), size: f.size });
    }
    setAtts(next);
  };

  const chooseSlot = (s: Slot) => {
    const link = playbook.meeting.link.trim();
    setMeeting(planMeeting({ startMs: s.startMs, endMs: s.endMs, link, summary: `Meeting with ${contact?.name || toName || to}`, description: `Meeting between ${ctx.companyName} and ${contact?.name || to}.${link ? ` Join: ${link}` : ''}`, organizer: { name: account.displayName || ctx.actor.name, email: account.address }, attendee: { name: contact?.name || toName, email: to.trim() } }));
    setNote(`Invite added: ${s.label}. It is attached to the email as a calendar file when you send.`);
  };
  const chooseCustom = () => {
    if (!custom) return;
    const [d, t] = custom.split('T');
    const [y, m, day] = d.split('-').map(Number);
    const [h, mi] = t.split(':').map(Number);
    const s = fromManila(y, m, day, h, mi);
    chooseSlot({ startMs: s, endMs: s + playbook.meeting.durationMin * 60_000, label: slotLabel(s, s + playbook.meeting.durationMin * 60_000) });
  };

  const persist = async (state: 'DRAFT' | 'NEEDS_APPROVAL') => {
    const saved = await saveMailDraft(tenantId, actor, account, {
      to: { name: toName, email: to.trim() }, subject, text: finalText, replyTo, contactId: contact?.id, ai, aiText, attachments: atts,
      ...(rich && tpl ? { designed: { templateId: tpl.id, revision: tpl.revision } } : {}), state: ai ? 'NEEDS_APPROVAL' : state,
    }, draftRec);
    return saved;
  };

  const saveDraft = async () => {
    setBusy('save'); setErrors([]);
    const r = await persist('DRAFT');
    setBusy('');
    if (r.ok) { setDraftRec(r.mail); setNote('Draft saved.'); onDone(); } else setErrors(r.errors);
  };

  const send = async () => {
    if (blockers.length) { setErrors(blockers); return; }
    setBusy('send'); setErrors([]);
    const saved = await persist('DRAFT');
    if (!saved.ok) { setBusy(''); setErrors(saved.errors); return; }
    let html: string | undefined;
    let imgs;
    if (rich) { const r = build({ mode: 'cid' }); html = r.html; imgs = r.images; }
    const res = await approveAndSend(tenantId, actor, saved.mail.id, { html, images: imgs, ics: meeting?.ics, meetingPlan: meeting ?? undefined });
    setBusy('');
    if (res.ok) { onDone(); onClose(); } else { setErrors([res.error]); setDraftRec(saved.mail); onDone(); }
  };

  const discard = async () => {
    if (draftRec) await deleteDraft(tenantId, actor, draftRec.id);
    onDone(); onClose();
  };

  return (
    <Modal title={replyTo ? 'Reply' : draft ? 'Edit draft' : 'New email'} onClose={onClose} xl>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <div className="space-y-3 min-w-0">
          {ai && <Notice tone="warn"><b>AI draft - review before sending.</b> Written by {ai.model} ({ai.provider === 'jamai' ? 'J.A.M.A.I, local' : 'Ollama, local'}). It may be wrong or incomplete. You are responsible for what you send.</Notice>}
          {injection.suspected && <Notice tone="warn"><b>Warning:</b> the email you are answering contains text that tries to give instructions to an AI ({injection.matches.join(', ')}). The AI was told to ignore it, but read the draft carefully.</Notice>}
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="To *"><input type="email" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} list="mail-contacts" /></Field>
            <Field label="Recipient name"><input className={inputCls} value={toName || contact?.name || ''} onChange={(e) => setToName(e.target.value)} /></Field>
            <datalist id="mail-contacts">{data.contacts.filter((c) => !c.archived && c.email).map((c) => <option key={c.id} value={c.email}>{c.name}</option>)}</datalist>
          </div>
          {elig?.warning && <Notice tone="warn">{replyTo ? 'This is an answer to their own message, which is allowed. ' : ''}{elig.warning}</Notice>}
          <Field label="Subject *"><input className={inputCls} value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
          <Field label="Use a template (optional)">
            <select className={inputCls} value={templateId} onChange={(e) => {
              const t = data.tpls.find((x) => x.id === e.target.value);
              setTemplateId(e.target.value);
              if (t) { const v = mergeFor(ctx, { contact }); setSubject((s) => s.trim() ? s : t.subject.replace(/\{\{\s*([\w.]+)\s*(?:\|([^}]*))?\}\}/g, (_w, k: string, fb?: string) => v[k] ?? fb ?? '')); if (!t.blocks?.length) setText(t.body.replace(/\{\{\s*([\w.]+)\s*(?:\|([^}]*))?\}\}/g, (w, k: string, fb?: string) => v[k] ?? fb ?? w)); }
            }}>
              <option value="">No template</option>{data.tpls.filter((t) => !t.archived).map((t) => <option key={t.id} value={t.id}>{t.name}{t.blocks?.length ? ' (designed)' : ''}</option>)}
            </select>
          </Field>
          {rich ? <Notice>Designed email "{tpl?.name}": the layout comes from the template; see the preview. Write the subject above.</Notice> : (
            <Field label="Message *"><textarea rows={12} className={`${inputCls} font-mono`} value={text} onChange={(e) => setText(e.target.value)} /></Field>
          )}
          {warnings.map((w) => <Notice key={w} tone="warn">{w}</Notice>)}

          <div className="rounded-xl border border-slate-700 p-3 space-y-2">
            <p className="text-xs font-bold text-slate-300 flex items-center gap-2"><Bot className="w-4 h-4 text-cyan-400" /> AI draft (J.A.M.A.I, local)</p>
            <label className="flex items-center gap-2 text-xs text-slate-200"><input type="checkbox" checked={offerTimes} onChange={(e) => setOfferTimes(e.target.checked)} /> Let the AI offer up to 3 meeting times from my playbook</label>
            <div className="flex flex-wrap gap-2 items-center">
              <button className={btnCls.ghost} disabled={busy !== ''} onClick={generate}><Bot className="w-4 h-4" /> {busy === 'ai' ? 'Writing...' : 'Draft with AI'}</button>
              {busy === 'ai' && <button className={btnCls.danger} onClick={() => abort.current?.abort()}>Stop</button>}
              {progress && <span role="status" className="text-xs text-cyan-200">{progress}</span>}
            </div>
            <p className="text-[11px] text-slate-500">The AI writes text only. It cannot send or change anything. It uses {device.ai.model}.</p>
          </div>

          <div className="rounded-xl border border-slate-700 p-3 space-y-2">
            <p className="text-xs font-bold text-slate-300 flex items-center gap-2"><CalendarPlus className="w-4 h-4 text-cyan-400" /> Meeting invite (optional)</p>
            <div className="flex flex-wrap gap-2">
              <button className={btnCls.ghost} onClick={pickTimes}>Suggest times</button>
              {slots.map((s) => <button key={s.startMs} className={`${btnCls.ghost} ${meeting && meeting.startMs === s.startMs ? '!border-cyan-500' : ''}`} onClick={() => chooseSlot(s)}>{s.label}</button>)}
            </div>
            <div className="flex flex-wrap gap-2 items-end">
              <Field label="Or pick a time (Manila)"><input type="datetime-local" className={inputCls} value={custom} onChange={(e) => setCustom(e.target.value)} /></Field>
              <button className={btnCls.ghost} onClick={chooseCustom} disabled={!custom}>Add invite</button>
              {meeting && <button className={btnCls.ghost} onClick={() => setMeeting(null)}>Remove invite</button>}
            </div>
            {meeting && <p className="text-xs text-emerald-300">Invite: {slotLabel(meeting.startMs, meeting.endMs)}. Sending adds a Meeting activity and moves the lead to "Meeting set".</p>}
          </div>

          <div className="space-y-2">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300"><Paperclip className="w-4 h-4" /> Attach files (5 MB each, 10 MB total)
              <input type="file" multiple aria-label="Attach files" onChange={(e) => addFiles(e.target.files)} className="text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-slate-800 file:px-3 file:py-2 file:text-xs file:font-bold file:text-slate-200 max-w-full" /></label>
            {atts.map((a, i) => <p key={i} className="flex items-center gap-2 text-xs text-slate-300"><span className="break-all flex-1">{a.name} ({Math.round(a.size / 1024)} KB)</span><button className={btnCls.icon} aria-label={`Remove ${a.name}`} onClick={() => setAtts(atts.filter((_, k) => k !== i))}><Trash2 className="w-4 h-4" /></button></p>)}
            {draftRec?.attachments.length ? <p className="text-[11px] text-slate-500">Already attached to the draft: {draftRec.attachments.map((a) => a.name).join(', ')}</p> : null}
          </div>
        </div>

        <div className="space-y-3 min-w-0">
          {rich && contact ? <EmailPreview build={(o) => build({ dark: o.dark, highlight: o.highlight })} senderName={account.displayName || ctx.companyName} />
            : (
              <div className="rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs space-y-1 min-w-0">
                <p className="text-[10px] uppercase tracking-wider font-bold text-slate-500">Preview (plain text)</p>
                <p className="text-slate-400">From: {account.displayName ? `${account.displayName} ` : ''}&lt;{account.address}&gt;</p>
                <p className="text-slate-400">To: {to || '—'}</p>
                <p className="font-bold text-white break-words">{subject || '(no subject)'}</p>
                <p className="text-slate-300 whitespace-pre-wrap break-words max-h-80 overflow-y-auto">{finalText}</p>
              </div>
            )}
          <Errors errors={errors} />
          {blockers.length > 0 && errors.length === 0 && <ul className="text-[11px] text-amber-200 list-disc list-inside">{blockers.slice(0, 4).map((b) => <li key={b}>{b}</li>)}</ul>}
          {note && <Notice>{note}</Notice>}
          <div className="flex flex-wrap gap-2">
            <button className={btnCls.primary} disabled={busy !== '' || blockers.length > 0} onClick={send}><Send className="w-4 h-4" /> {busy === 'send' ? 'Sending...' : ai ? 'Approve and send' : 'Send'}</button>
            <button className={btnCls.ghost} disabled={busy !== ''} onClick={saveDraft}><Save className="w-4 h-4" /> Save draft</button>
            <button className={btnCls.ghost} onClick={discard}>{draftRec ? 'Delete draft' : 'Cancel'}</button>
            {ai && <Badge tone="violet">AI-drafted</Badge>}
          </div>
          <p className="text-[11px] text-slate-500">Nothing leaves BiDOCS until you press {ai ? '"Approve and send"' : '"Send"'}. Sending uses your mailbox ({account.address}).</p>
        </div>
      </div>
    </Modal>
  );
};

function listThread(ctx: CrmCtx, threadId: string): Mail[] {
  return ctx.data.mails.filter((m) => m.threadId === threadId && m.state !== 'DRAFT' && m.state !== 'NEEDS_APPROVAL').sort((a, b) => a.date.localeCompare(b.date));
}
