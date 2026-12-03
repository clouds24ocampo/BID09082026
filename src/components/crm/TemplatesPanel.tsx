import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Archive, Eye, FileText, Pencil, Plus } from 'lucide-react';
import { MERGE_FIELDS, renderTemplate, buildMergeValues, type Contact, type SendPurpose, type Template } from '../../utils/crmCore';
import { blocksToPlainBody, imageKeysOf, normalizeTheme, type EmailBlock, type EmailTheme } from '../../utils/crmEmail';
import { deleteEmailImages } from '../../utils/crmImages';
import { PRESETS, blankDesign, instantiate } from '../../utils/crmPresets';
import { archiveRecord, createRecord, newId, updateRecord } from '../../utils/crmStore';
import { renderRich, useEmailImages, type CrmCtx } from './crmData';
import { BlockEditor } from './BlockEditor';
import { EmailPreview } from './EmailPreview';
import { Badge, Empty, Errors, Field, Modal, Notice, PromptModal, btnCls, cardCls, inputCls } from './crmUi';

/** Starting points for classic plain-text templates, copied into the editor. NOT stored until the user saves. */
const PLAIN_PRESETS: { label: string; subject: string; body: string }[] = [
  { label: 'Quotation follow-up', subject: 'Quotation {{quotation.refNo}} for {{project.title|your requirement}}',
    body: 'Good day {{contact.firstName|Sir/Madam}},\n\nThank you for the opportunity. Attached is our quotation {{quotation.refNo}} for {{project.title|your requirement}} in the amount of {{quotation.total}}.\n\nPlease let us know if you need clarifications or a revised offer.\n\nRespectfully,\n{{sender.name}}\n{{company.name}}' },
  { label: 'Introduction to a procuring entity', subject: 'Introduction from {{company.name}}',
    body: 'Good day {{contact.firstName|Sir/Madam}},\n\nI am {{sender.name}} of {{company.name}}. We would like to introduce our company to {{org.name|your office}} for future procurement activities.\n\nMay we send our company profile?\n\nRespectfully,\n{{sender.name}}' },
];

const PLAIN_SAMPLE = buildMergeValues({
  contact: { name: 'Juan Dela Cruz', email: 'juan@example.ph', position: 'BAC Secretariat' }, org: { name: 'Sample City Government', address: 'City Hall' },
  project: { title: 'Sample project title', refNo: 'REF-0001', abc: '₱1,000,000.00', dateTimeSubmitted: '2026-12-01T14:00' },
  quotation: { refNo: 'Q-0001', title: 'Sample quotation', totalCents: 98765432 }, deal: { title: 'Sample deal', valueCents: 98765432 },
  company: { name: 'Your company', address: 'Your address' }, sender: { name: 'Your name', email: 'you@example.ph' },
});

export const TemplatesPanel: React.FC<{ ctx: CrmCtx }> = ({ ctx }) => {
  const { data, tenantId, actor } = ctx;
  const [editing, setEditing] = useState<Template | 'new' | null>(null);
  const [previewing, setPreviewing] = useState<Template | null>(null);
  const [archiving, setArchiving] = useState<Template | null>(null);
  const list = data.tpls.filter((t) => !t.archived);
  return (
    <div className="space-y-4">
      <button className={btnCls.primary} onClick={() => setEditing('new')}><Plus className="w-4 h-4" /> New template</button>
      {list.length === 0 ? (
        <Empty icon={<FileText className="w-6 h-6" />} title="No email templates yet" hint="Build a designed email from blocks (header with your logo, images, buttons, project card) or write plain text. Merge fields such as {{contact.name}} and {{quotation.total}} are filled in per recipient."><button className={btnCls.primary} onClick={() => setEditing('new')}><Plus className="w-4 h-4" /> Create a template</button></Empty>
      ) : (
        <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {list.map((t) => (
            <li key={t.id} className={`${cardCls} p-3 space-y-1.5 min-w-0`}>
              <div className="flex items-start justify-between gap-2"><p className="text-sm font-bold text-white truncate">{t.name}</p><Badge tone={t.blocks?.length ? 'violet' : 'slate'}>{t.blocks?.length ? 'Designed' : 'Plain text'}</Badge></div>
              <p className="text-xs text-slate-300 truncate">Subject: {t.subject}</p>
              <p className="text-[11px] text-slate-500 line-clamp-3 whitespace-pre-wrap break-words">{t.body}</p>
              <div className="flex gap-1.5 pt-1 items-center">
                {t.blocks?.length ? <button className={btnCls.icon} aria-label={`Preview ${t.name}`} title="Preview" onClick={() => setPreviewing(t)}><Eye className="w-4 h-4" /></button> : null}
                <button className={btnCls.icon} aria-label={`Edit ${t.name}`} onClick={() => setEditing(t)}><Pencil className="w-4 h-4" /></button>
                <button className={btnCls.icon} aria-label={`Archive ${t.name}`} onClick={() => setArchiving(t)}><Archive className="w-4 h-4" /></button>
                <Badge>rev {t.revision}</Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && <TemplateForm ctx={ctx} tpl={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {previewing && (
        <Modal title={`Preview: ${previewing.name}`} onClose={() => setPreviewing(null)} wide>
          <PreviewOnly ctx={ctx} tpl={previewing} />
        </Modal>
      )}
      {archiving && <PromptModal title={`Archive "${archiving.name}"`} label="Reason" confirmText="Archive" message="Messages already queued keep their frozen text." onSubmit={(v) => { const r = archiveRecord(tenantId, 'tpl', archiving.id, v, actor); return r.ok ? null : r.errors; }} onClose={() => setArchiving(null)} />}
    </div>
  );
};

/** Preview chooser shared by the editor and the card preview: made-up sample values, or any real contact. */
const PreviewAs: React.FC<{ ctx: CrmCtx; contactId: string; onContact: (id: string) => void; purpose: SendPurpose; onPurpose: (p: SendPurpose) => void }> = ({ ctx, contactId, onContact, purpose, onPurpose }) => (
  <div className="grid grid-cols-2 gap-2">
    <Field label="Preview as">
      <select className={inputCls} value={contactId} onChange={(e) => onContact(e.target.value)}>
        <option value="">Made-up sample values</option>
        {ctx.data.contacts.filter((c) => !c.archived).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    </Field>
    <Field label="Footer for">
      <select className={inputCls} value={purpose} onChange={(e) => onPurpose(e.target.value as SendPurpose)}><option value="MARKETING">Promotional email</option><option value="DIRECT">One-to-one email</option></select>
    </Field>
  </div>
);

const useDesignPreview = (ctx: CrmCtx, spec: { subject: string; preheader: string; blocks: EmailBlock[]; theme: EmailTheme }) => {
  const [contactId, setContactId] = useState('');
  const [purpose, setPurpose] = useState<SendPurpose>('MARKETING');
  const images = useEmailImages(spec.blocks);
  const contact: Contact | undefined = ctx.data.contacts.find((c) => c.id === contactId);
  const build = useCallback(
    (o: { dark: boolean; highlight: boolean }) => renderRich(ctx, spec, { contact, sample: !contact, purpose, images, mode: 'data', dark: o.dark, highlight: o.highlight }),
    [ctx, spec, contact, purpose, images],
  );
  return { build, header: <PreviewAs ctx={ctx} contactId={contactId} onContact={setContactId} purpose={purpose} onPurpose={setPurpose} /> };
};

const PreviewOnly: React.FC<{ ctx: CrmCtx; tpl: Template }> = ({ ctx, tpl }) => {
  const spec = useMemo(() => ({ subject: tpl.subject, preheader: tpl.preheader ?? '', blocks: tpl.blocks ?? [], theme: normalizeTheme(tpl.theme, ctx.brandColor) }), [tpl, ctx.brandColor]);
  const { build, header } = useDesignPreview(ctx, spec);
  return <EmailPreview build={build} senderName={ctx.data.settings.senderName || ctx.companyName} header={header} />;
};

const TemplateForm: React.FC<{ ctx: CrmCtx; tpl?: Template; onClose: () => void }> = ({ ctx, tpl, onClose }) => {
  const [id] = useState(() => tpl?.id ?? newId());
  const [designed, setDesigned] = useState(tpl ? !!tpl.blocks?.length : true);
  const [name, setName] = useState(tpl?.name ?? '');
  const [subject, setSubject] = useState(tpl?.subject ?? '');
  const [preheader, setPreheader] = useState(tpl?.preheader ?? '');
  const [body, setBody] = useState(tpl?.body ?? '');
  const [blocks, setBlocks] = useState<EmailBlock[]>(tpl?.blocks?.length ? tpl.blocks : []);
  const [theme, setTheme] = useState<EmailTheme>(() => normalizeTheme(tpl?.theme, ctx.brandColor));
  const [errors, setErrors] = useState<string[]>([]);
  const uploaded = useRef<Set<string>>(new Set());
  const original = useRef<string[]>(imageKeysOf(tpl?.blocks ?? []));
  const subjRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const last = useRef<'subject' | 'body'>(tpl && !tpl.blocks?.length ? 'body' : 'subject');

  const spec = useMemo(() => ({ subject, preheader, blocks, theme }), [subject, preheader, blocks, theme]);
  const { build, header } = useDesignPreview(ctx, spec);

  const insert = (key: string) => {
    const tag = `{{${key}}}`;
    const field = last.current;
    const el = field === 'subject' ? subjRef.current : bodyRef.current;
    const cur = field === 'subject' ? subject : body;
    const s = el?.selectionStart ?? cur.length;
    const e = el?.selectionEnd ?? s;
    const next = cur.slice(0, s) + tag + cur.slice(e);
    if (field === 'subject') setSubject(next); else setBody(next);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(s + tag.length, s + tag.length); });
  };

  const cleanup = (keep: string[]) => deleteEmailImages([...new Set([...uploaded.current, ...original.current])].filter((k) => !keep.includes(k)));
  const close = () => { void cleanup(original.current); onClose(); };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const d = designed
      ? { name, subject, preheader: preheader || undefined, blocks, theme, body: blocksToPlainBody(blocks) }
      : { name, subject, body, preheader: undefined, blocks: undefined, theme: undefined };
    const r = tpl ? updateRecord(ctx.tenantId, 'tpl', tpl.id, d, ctx.actor, tpl.revision) : createRecord(ctx.tenantId, 'tpl', d, ctx.actor, { id });
    if (!r.ok) { setErrors(r.errors); return; }
    void cleanup(designed ? imageKeysOf(blocks) : []);
    onClose();
  };

  const sub = renderTemplate(subject, PLAIN_SAMPLE);
  const bod = renderTemplate(body, PLAIN_SAMPLE);
  const unknown = [...new Set([...sub.unknown, ...bod.unknown])];
  const fieldChips = (
    <div>
      <p className="text-xs font-semibold text-slate-300 mb-1">Insert a merge field (goes where your cursor was)</p>
      <div className="flex flex-wrap gap-1.5">{MERGE_FIELDS.map((m) => <button type="button" key={m.key} title={m.label} onClick={() => insert(m.key)} className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-mono text-cyan-200 cursor-pointer">{`{{${m.key}}}`}</button>)}</div>
      <p className="text-[11px] text-slate-500 mt-1">Add a fallback with a bar, e.g. <code>{'{{contact.firstName|Sir/Madam}}'}</code>. A field with no value and no fallback blocks that email until fixed.</p>
    </div>
  );

  return (
    <Modal title={tpl ? 'Edit template' : 'New template'} onClose={close} xl>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Template name *"><input autoFocus className={inputCls} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Kind of template">
            <select className={inputCls} value={designed ? 'design' : 'plain'} onChange={(e) => {
              const d = e.target.value === 'design';
              setDesigned(d);
              if (d && blocks.length === 0) setBlocks(body.trim() ? [...blankDesign().slice(0, 1), { ...blankDesign()[2], text: body } as EmailBlock] : blankDesign());
            }}>
              <option value="design">Designed email (blocks, images, buttons)</option>
              <option value="plain">Plain text</option>
            </select>
          </Field>
        </div>

        {designed ? (
          <div className="grid gap-4 lg:grid-cols-2 items-start">
            <div className="space-y-3 min-w-0">
              <Field label="Start from a ready-made design" hint={blocks.length ? 'Replaces the blocks below.' : undefined}>
                <select className={inputCls} value="" onChange={(e) => {
                  const p = PRESETS.find((x) => x.id === e.target.value);
                  if (!p) return;
                  setBlocks(instantiate(p));
                  if (!subject.trim()) setSubject(p.subject);
                  if (!preheader.trim()) setPreheader(p.preheader);
                  if (!name.trim()) setName(p.label);
                }}>
                  <option value="">Choose...</option>{PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label} - {p.description}</option>)}
                </select>
              </Field>
              <Field label="Subject *"><input ref={subjRef} className={inputCls} value={subject} onFocus={() => (last.current = 'subject')} onChange={(e) => setSubject(e.target.value)} /></Field>
              <Field label="Preview text" hint="Shown after the subject in the inbox. Aim for 40 to 90 characters."><input className={inputCls} value={preheader} onChange={(e) => setPreheader(e.target.value)} /></Field>
              <details className="rounded-lg border border-slate-800 p-2"><summary className="text-xs font-semibold text-cyan-300 cursor-pointer">Merge fields you can type in any text or link</summary><div className="pt-2">{fieldChips}<p className="text-[11px] text-slate-500 mt-1">Clicking a field inserts it into the subject; in block text just type it, e.g. {'{{contact.name}}'}.</p></div></details>
              <BlockEditor ctx={ctx} tplId={id} blocks={blocks} theme={theme} onBlocks={setBlocks} onTheme={setTheme} onUploaded={(k) => uploaded.current.add(k)} />
              <Notice>Uploaded images are attached inside the .eml file. Mail apps that paste rich HTML may block embedded images, so for mass mailing an https image link works in every mail app. A mailto: link can only carry plain text.</Notice>
            </div>
            <div className="min-w-0 lg:sticky lg:top-14">
              <EmailPreview build={build} senderName={ctx.data.settings.senderName || ctx.companyName} header={header} />
            </div>
          </div>
        ) : (
          <>
            {!tpl && (
              <Field label="Start from a ready-made text">
                <select className={inputCls} value="" onChange={(e) => { const p = PLAIN_PRESETS[Number(e.target.value)]; if (p) { setSubject(p.subject); setBody(p.body); if (!name.trim()) setName(p.label); } }}>
                  <option value="">Blank</option>{PLAIN_PRESETS.map((p, i) => <option key={p.label} value={i}>{p.label}</option>)}
                </select>
              </Field>
            )}
            <Field label="Subject *"><input ref={subjRef} className={inputCls} value={subject} onFocus={() => (last.current = 'subject')} onChange={(e) => setSubject(e.target.value)} /></Field>
            <Field label="Message *" hint="Plain text. The opt-out and company footer are added automatically when sending.">
              <textarea ref={bodyRef} rows={9} className={`${inputCls} font-mono`} value={body} onFocus={() => (last.current = 'body')} onChange={(e) => setBody(e.target.value)} />
            </Field>
            {fieldChips}
            {unknown.length > 0 && <Notice tone="warn">Unknown field{unknown.length > 1 ? 's' : ''}: {unknown.map((u) => `{{${u}}}`).join(', ')}. Check the spelling.</Notice>}
            <div className="rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs space-y-1">
              <p className="text-[10px] uppercase tracking-wider font-bold text-slate-500">Preview with made-up sample values (not real data)</p>
              <p className="text-white font-bold break-words">{sub.text || '—'}</p>
              <p className="text-slate-300 whitespace-pre-wrap break-words">{bod.text || '—'}</p>
            </div>
          </>
        )}
        <Errors errors={errors} />
        <div className="flex justify-end gap-2"><button type="button" className={btnCls.ghost} onClick={close}>Cancel</button><button type="submit" className={btnCls.primary}>Save template</button></div>
      </form>
    </Modal>
  );
};
