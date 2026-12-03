import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ClipboardCopy, FileCode2, FileDown, Mail, PenSquare, Save, ServerOff } from 'lucide-react';
import { checkEligibility, complianceFooter, hasPlaceholders, makeSerial, applySerial, renderTemplate, type SendChannel, type SendPurpose } from '../../utils/crmCore';
import { createRecord, setLogStatus, updateRecord } from '../../utils/crmStore';
import { NOT_CONNECTED_MESSAGE, buildEml, buildMailto, emlFileName, getEmailProvider } from '../../utils/crmSend';
import { mergeFor, projectLabel, quoteLabel, renderRich, useEmailImages, type CrmCtx } from './crmData';
import { EmailPreview } from './EmailPreview';
import { Badge, Empty, Errors, Field, Notice, btnCls, cardCls, copyRichHtml, copyText, downloadText, inputCls } from './crmUi';

export const ComposerPanel: React.FC<{ ctx: CrmCtx; contactId?: string }> = ({ ctx, contactId: initial }) => {
  const { data, tenantId, actor } = ctx;
  const contacts = data.contacts.filter((c) => !c.archived && c.email);
  const [contactId, setContactId] = useState(initial ?? '');
  const [purpose, setPurpose] = useState<SendPurpose>('DIRECT');
  const [templateId, setTemplateId] = useState('');
  const [dealId, setDealId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [quoteScope, setQuoteScope] = useState('');
  const [subject, setSubject] = useState('');
  const [preheader, setPreheader] = useState('');
  const [body, setBody] = useState('');
  const [serial] = useState(() => makeSerial());
  const [logId, setLogId] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  useEffect(() => { if (initial) setContactId(initial); }, [initial]);

  const contact = contacts.find((c) => c.id === contactId);
  const elig = contact ? checkEligibility(contact, ctx.suppressed, purpose) : null;
  const deals = data.deals.filter((d) => !d.archived && (!contact || !d.contactId || d.contactId === contact.id));
  const values = useMemo(() => mergeFor(ctx, { contact, dealId, projectId, quoteScope }), [ctx, contact, dealId, projectId, quoteScope]);
  const tpl = data.tpls.find((x) => x.id === templateId);
  const rich = !!tpl?.blocks?.length;
  const images = useEmailImages(rich ? tpl?.blocks : undefined);

  const fill = (tid = templateId) => {
    const t = data.tpls.find((x) => x.id === tid);
    if (!t) return;
    setSubject(renderTemplate(t.subject, values).text);
    setPreheader(renderTemplate(t.preheader ?? '', values).text);
    setBody(t.blocks?.length ? '' : renderTemplate(t.body, values).text);
    setLogId(null);
  };

  const s = data.settings;
  const finalSubject = s.serialMode !== 'OFF' ? applySerial(subject.trim(), serial, s.serialMode) : subject.trim();

  // designed email: rendered from the template blocks for this contact and context
  const build = useCallback(
    (o: { dark?: boolean; highlight?: boolean; mode?: 'data' | 'cid' }) =>
      renderRich(ctx, tpl!, { contact, dealId, projectId, quoteScope, subject: finalSubject, preheader, purpose, images, mode: o.mode ?? 'data', dark: o.dark, highlight: o.highlight }),
    [ctx, tpl, contact, dealId, projectId, quoteScope, finalSubject, preheader, purpose, images],
  );
  const checks = useMemo(() => (rich && contact ? build({}) : null), [rich, contact, build]);
  const richErrors = checks?.issues.filter((i) => i.level === 'error') ?? [];

  const plainBody = `${body.trimEnd()}\n${complianceFooter(s, ctx.companyName, purpose)}`;
  const finalBody = rich ? checks?.text ?? '' : plainBody;
  const unresolved = rich ? false : hasPlaceholders(subject) || hasPlaceholders(body);
  const missingSetup = purpose === 'MARKETING' && (!s.mailingAddress.trim() || !(s.senderEmail.trim() || s.replyTo.trim()));
  const blocked = !contact || !elig?.ok || !subject.trim() || (rich ? richErrors.length > 0 : !body.trim() || unresolved || missingSetup);
  const msg = { fromName: s.senderName || ctx.actor.name, fromEmail: s.senderEmail || undefined, to: contact?.email ?? '', subject: finalSubject, body: finalBody };

  /** One log record per composition; later actions move the same record. */
  const record = (st: 'DRAFT' | 'QUEUED', channel: SendChannel): boolean => {
    if (!contact) return false;
    const design = rich && tpl ? { templateId: tpl.id, revision: tpl.revision, ...(dealId ? { dealId } : {}), ...(projectId ? { projectId } : {}), ...(quoteScope ? { quoteScope } : {}) } : undefined;
    const r = logId
      ? updateRecord(tenantId, 'log', logId, { subject: finalSubject, body: finalBody, status: st, channel, design }, actor)
      : createRecord(tenantId, 'log', { contactId: contact.id, toEmail: contact.email, subject: finalSubject, body: finalBody, purpose, status: st, channel, serial: s.serialMode !== 'OFF' ? serial : undefined, design }, actor);
    if (!r.ok) { setErrors(r.errors); return false; }
    setErrors([]);
    setLogId(r.value.id);
    return true;
  };

  const saveDraft = () => { if (record('DRAFT', 'NONE')) setStatus('Saved as a draft in the Send log.'); };
  const openMail = () => {
    const { url, tooLong } = buildMailto(msg);
    if (!record('QUEUED', 'MAILTO')) return;
    setStatus(`Opened your mail app with the PLAIN-TEXT version${tooLong ? ' (the message is long: if the body is cut off, use Copy or .eml instead)' : ''}. A mailto: link cannot carry the design or images. After you send it, press "Mark as sent".`);
    window.location.href = url;
  };
  const copy = async () => {
    if (!record('QUEUED', 'CLIPBOARD')) return;
    const ok = await copyText(`To: ${msg.to}\nSubject: ${msg.subject}\n\n${msg.body}`);
    setStatus(ok ? 'Plain text copied. Paste it into your mail app, send it, then press "Mark as sent".' : 'Could not copy automatically: select the text in the preview and copy it.');
  };
  const eml = () => {
    if (!record('QUEUED', 'EML')) return;
    if (rich) {
      const r = build({ mode: 'cid' });
      downloadText(emlFileName(msg.subject), buildEml({ ...msg, body: r.text, html: r.html, images: r.images }), 'message/rfc822');
      setStatus(`.eml downloaded with the designed HTML${r.images.length ? ` and ${r.images.length} embedded image(s)` : ''} and a plain-text part. Double-click it to open an unsent draft in Outlook, Thunderbird or Apple Mail, then press "Mark as sent" once you send it.`);
    } else {
      downloadText(emlFileName(msg.subject), buildEml(msg), 'message/rfc822');
      setStatus('.eml file downloaded: double-click it to open an unsent draft in Outlook, Thunderbird or Apple Mail. Then press "Mark as sent" once you send it.');
    }
  };
  const copyHtml = async () => {
    if (!record('QUEUED', 'CLIPBOARD')) return;
    const r = build({ mode: 'data' });
    const ok = await copyRichHtml(r.html, r.text);
    const hasUpload = r.stats.images > 0 && /src="data:/.test(r.html);
    setStatus(ok
      ? `Rich email copied. Paste it into the body of a new Gmail or Outlook message.${hasUpload ? ' Uploaded images travel as embedded data, which some mail apps drop: if an image is missing after pasting, use .eml or an https image link.' : ''} Then press "Mark as sent" once you send it.`
      : 'This browser did not allow copying rich HTML. Use Download .eml instead.');
  };
  const markSent = () => {
    if (!logId) return;
    const r = setLogStatus(tenantId, logId, 'SENT_MANUALLY', actor);
    setStatus(r.ok ? 'Marked as sent manually.' : r.errors.join(' '));
  };

  if (contacts.length === 0) return <Empty icon={<PenSquare className="w-6 h-6" />} title="No one to write to yet" hint="Add a contact with an email address first." />;

  return (
    <div className="grid gap-4 lg:grid-cols-2 items-start">
      <div className={`${cardCls} p-3 space-y-3`}>
        <Field label="To *"><select className={inputCls} value={contactId} onChange={(e) => { setContactId(e.target.value); setLogId(null); setDealId(''); }}>
          <option value="">Choose a contact...</option>{contacts.map((c) => <option key={c.id} value={c.id}>{c.name} &lt;{c.email}&gt;</option>)}</select></Field>
        <Field label="Kind of message" hint={purpose === 'MARKETING' ? 'Promotional: needs recorded consent and an opt-out line (added automatically).' : 'One-to-one business message (e.g. sending a quotation).'}>
          <select className={inputCls} value={purpose} onChange={(e) => { setPurpose(e.target.value as SendPurpose); setLogId(null); }}><option value="DIRECT">One-to-one business message</option><option value="MARKETING">Promotional message</option></select></Field>
        {elig && !elig.ok && <Notice tone="warn">Cannot send: {elig.reason}.</Notice>}
        {elig?.warning && <Notice tone="warn">{elig.warning}</Notice>}
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Deal (for {{deal.*}})"><select className={inputCls} value={dealId} onChange={(e) => setDealId(e.target.value)}><option value="">None</option>{deals.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</select></Field>
          <Field label="Project (for {{project.*}})"><select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}><option value="">From deal / none</option>{data.projects.map((p) => <option key={p.id} value={p.id}>{projectLabel(p)}</option>)}</select></Field>
          <Field label="Quotation (for {{quotation.*}})" className="sm:col-span-2"><select className={inputCls} value={quoteScope} onChange={(e) => setQuoteScope(e.target.value)}><option value="">From deal / none</option>{data.quotes.map((q) => <option key={q.scope} value={q.scope}>{quoteLabel(q)}</option>)}</select></Field>
        </div>
        <Field label="Start from a template"><select className={inputCls} value={templateId} onChange={(e) => { setTemplateId(e.target.value); fill(e.target.value); }}><option value="">Write from scratch</option>{data.tpls.filter((t) => !t.archived).map((t) => <option key={t.id} value={t.id}>{t.name}{t.blocks?.length ? ' (designed)' : ''}</option>)}</select></Field>
        {templateId && <button type="button" className={btnCls.ghost} onClick={() => fill()}>Re-fill from template with the current context</button>}
        <Field label="Subject *"><input className={inputCls} value={subject} onChange={(e) => { setSubject(e.target.value); setLogId(null); }} /></Field>
        {rich ? (
          <>
            <Field label="Preview text" hint="Shown after the subject in the inbox."><input className={inputCls} value={preheader} onChange={(e) => { setPreheader(e.target.value); setLogId(null); }} /></Field>
            <Notice>This is a designed email. Its layout, images and text come from the template "{tpl?.name}"; edit it on the Templates tab.</Notice>
          </>
        ) : (
          <Field label="Message *"><textarea rows={10} className={`${inputCls} font-mono`} value={body} onChange={(e) => { setBody(e.target.value); setLogId(null); }} /></Field>
        )}
        {unresolved && <Notice tone="warn">Some {'{{fields}}'} are still empty. Pick the deal / project / quotation they come from, or replace them by hand.</Notice>}
        {!rich && missingSetup && <Notice tone="warn">Set your mailing address and a sender or reply-to email on the Setup tab before sending promotional mail.</Notice>}
      </div>

      <div className={`${cardCls} p-3 space-y-3 min-w-0`}>
        <h3 className="text-xs font-black uppercase tracking-wider text-slate-400">Final message</h3>
        {rich ? (
          contact ? <EmailPreview build={(o) => build({ dark: o.dark, highlight: o.highlight })} senderName={s.senderName || ctx.companyName} />
            : <Notice>Choose a contact to preview the designed email with their details.</Notice>
        ) : (
          <div className="rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs space-y-1 min-w-0">
            <p className="text-slate-400">To: <span className="text-slate-200">{contact?.email || '—'}</span></p>
            <p className="font-bold text-white break-words">{finalSubject || '(no subject)'}</p>
            <p className="text-slate-300 whitespace-pre-wrap break-words max-h-72 overflow-y-auto">{plainBody}</p>
          </div>
        )}
        {s.serialMode !== 'OFF' && <p className="text-[11px] text-slate-500">Reference code <Badge tone="violet">{serial}</Badge> is added to the subject (Setup tab).</p>}
        <Errors errors={errors} />
        <div className="grid grid-cols-2 gap-2">
          <button className={btnCls.primary} disabled={blocked} onClick={eml}><FileDown className="w-4 h-4" /> Download .eml{rich ? ' (HTML + images)' : ''}</button>
          {rich && <button className={btnCls.ghost} disabled={blocked} onClick={copyHtml}><FileCode2 className="w-4 h-4" /> Copy rich HTML</button>}
          <button className={btnCls.ghost} disabled={blocked} onClick={openMail}><Mail className="w-4 h-4" /> Open mail app{rich ? ' (plain text)' : ''}</button>
          <button className={btnCls.ghost} disabled={blocked} onClick={copy}><ClipboardCopy className="w-4 h-4" /> Copy plain text</button>
          <button className={btnCls.ghost} disabled={!contact || !subject.trim() || (rich ? false : !body.trim())} onClick={saveDraft}><Save className="w-4 h-4" /> Save draft</button>
        </div>
        <button className={`${btnCls.ghost} w-full`} disabled title={NOT_CONNECTED_MESSAGE}><ServerOff className="w-4 h-4" /> Send through provider: {getEmailProvider().label}</button>
        <p className="text-[11px] text-slate-500">BiDOCS has no mail server, so it cannot deliver mail itself. These buttons hand the message to your own mail app; you press Send there. Delivery, bounces and replies are not tracked by BiDOCS.</p>
        {status && <Notice>{status}</Notice>}
        {logId && <button className={btnCls.primary} onClick={markSent}><CheckCircle2 className="w-4 h-4" /> Mark as sent</button>}
      </div>
    </div>
  );
};
