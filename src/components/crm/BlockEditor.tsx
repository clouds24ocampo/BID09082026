import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, Upload } from 'lucide-react';
import {
  BLOCK_LABEL, FONTS, HEX_RE, PALETTE, isLinkInputOk, moveBlock, newBlock, removeBlock, safeImageUrl,
  type Align, type BlockType, type ColumnData, type EmailBlock, type EmailTheme, type FontKey, type ImageRef,
} from '../../utils/crmEmail';
import { loadEmailImages, saveEmailImage } from '../../utils/crmImages';
import type { CrmCtx } from './crmData';
import { Field, Notice, btnCls, inputCls } from './crmUi';

const ADDABLE: BlockType[] = ['hero', 'heading', 'text', 'button', 'image', 'columns', 'summary', 'quote', 'divider', 'spacer', 'header'];

const Thumb: React.FC<{ value: ImageRef; logo?: string }> = ({ value, logo }) => {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let live = true;
    if (value.kind === 'upload') loadEmailImages([value.key]).then((r) => live && setSrc(r[value.key]?.dataUrl ?? ''));
    else if (value.kind === 'url') setSrc(safeImageUrl(value.url) ?? '');
    else if (value.kind === 'logo') setSrc(logo ?? '');
    else setSrc('');
    return () => { live = false; };
  }, [value, logo]);
  if (!src) return <div className="w-16 h-12 rounded border border-dashed border-slate-700 text-[10px] text-slate-500 flex items-center justify-center text-center">No image</div>;
  return <img src={src} alt="" referrerPolicy="no-referrer" className="w-16 h-12 object-cover rounded border border-slate-700 bg-white" />;
};

const ImageField: React.FC<{ ctx: CrmCtx; tplId: string; label: string; value: ImageRef; onChange: (v: ImageRef) => void; onUploaded: (key: string) => void }> = ({ ctx, tplId, label, value, onChange, onUploaded }) => {
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const [pick, setPick] = useState<ImageRef['kind']>(value.kind);
  useEffect(() => { if (value.kind !== 'none') setPick(value.kind); }, [value.kind]);
  const kind = pick;
  const upload = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setMsg('');
    const r = await saveEmailImage(ctx.tenantId, tplId, f);
    setBusy(false);
    if (!r.ok) { setMsg(r.error); return; }
    onUploaded(r.ref.key);
    onChange(r.ref);
    if (file.current) file.current.value = '';
  };
  return (
    <fieldset className="rounded-lg border border-slate-800 p-2 space-y-2 min-w-0">
      <legend className="px-1 text-[11px] font-semibold text-slate-300">{label}</legend>
      <div className="flex gap-3 items-start min-w-0">
        <Thumb value={value} logo={ctx.companyLogo} />
        <div className="flex-1 space-y-2 min-w-0">
          <select aria-label={`${label} source`} className={inputCls} value={kind} onChange={(e) => { const v = e.target.value as ImageRef['kind']; setPick(v); if (v === 'url') onChange({ kind: 'url', url: '' }); else if (v === 'logo') onChange({ kind: 'logo' }); else if (v === 'none') onChange({ kind: 'none' }); }}>
            <option value="none">No image</option>
            <option value="upload">Upload a file</option>
            <option value="url">Link to an image (https)</option>
            <option value="logo">My company logo</option>
          </select>
          {kind === 'upload' && (
            <div className="space-y-1">
              <input ref={file} type="file" accept="image/png,image/jpeg,image/gif,image/webp" aria-label={`${label} file`} onChange={(e) => upload(e.target.files?.[0])} className="text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-800 file:px-3 file:py-2 file:text-xs file:font-bold file:text-slate-200 max-w-full" />
              {busy && <p role="status" className="text-[11px] text-cyan-300">Compressing and saving...</p>}
              {value.kind === 'upload' && <p className="text-[11px] text-slate-400 break-all"><Upload className="inline w-3 h-3 mr-1" />{value.name}</p>}
            </div>
          )}
          {kind === 'url' && (
            <>
              <input aria-label={`${label} link`} className={inputCls} placeholder="https://example.com/photo.jpg" value={value.kind === 'url' ? value.url : ''} onChange={(e) => onChange({ kind: 'url', url: e.target.value })} />
              {value.kind === 'url' && value.url && !safeImageUrl(value.url) && <p role="alert" className="text-[11px] text-red-300">The image link must start with https://</p>}
            </>
          )}
          {msg && <p role="alert" className="text-[11px] text-red-300">{msg}</p>}
        </div>
      </div>
    </fieldset>
  );
};

const LinkField: React.FC<{ label: string; value: string; onChange: (v: string) => void; placeholder?: string }> = ({ label, value, onChange, placeholder }) => (
  <Field label={label}>
    <input className={inputCls} value={value} placeholder={placeholder ?? 'https://...  or  mailto:name@example.ph'} onChange={(e) => onChange(e.target.value)} />
    {!isLinkInputOk(value) && <span role="alert" className="block text-[11px] text-red-300 mt-1">Only https://, http://, mailto: and tel: links are allowed.</span>}
  </Field>
);

const AlignSelect: React.FC<{ value: Align; onChange: (v: Align) => void }> = ({ value, onChange }) => (
  <Field label="Alignment"><select className={inputCls} value={value} onChange={(e) => onChange(e.target.value as Align)}><option value="left">Left</option><option value="center">Centered</option></select></Field>
);

export const BlockEditor: React.FC<{
  ctx: CrmCtx; tplId: string; blocks: EmailBlock[]; theme: EmailTheme;
  onBlocks: (b: EmailBlock[]) => void; onTheme: (t: EmailTheme) => void; onUploaded: (key: string) => void;
}> = ({ ctx, tplId, blocks, theme, onBlocks, onTheme, onUploaded }) => {
  const set = (i: number, patch: Partial<EmailBlock>) => onBlocks(blocks.map((b, k) => (k === i ? ({ ...b, ...patch } as EmailBlock) : b)));
  const img = (label: string, value: ImageRef, onChange: (v: ImageRef) => void) => <ImageField ctx={ctx} tplId={tplId} label={label} value={value} onChange={onChange} onUploaded={onUploaded} />;
  const brand = ctx.brandColor && HEX_RE.test(ctx.brandColor) ? ctx.brandColor.toLowerCase() : '';
  const swatches = [...(brand && !PALETTE.some((p) => p.hex === brand) ? [{ hex: brand, label: 'Your brand colour' }] : []), ...PALETTE];

  const column = (c: ColumnData, side: 'left' | 'right', i: number, b: Extract<EmailBlock, { type: 'columns' }>) => {
    const up = (p: Partial<ColumnData>) => set(i, { [side]: { ...c, ...p } } as Partial<EmailBlock>);
    return (
      <div key={side} className="space-y-2 rounded-lg border border-slate-800 p-2 min-w-0">
        <p className="text-[11px] font-bold text-slate-400 uppercase">{side} column</p>
        <Field label="Heading"><input className={inputCls} value={c.heading} onChange={(e) => up({ heading: e.target.value })} /></Field>
        <Field label="Text"><textarea rows={3} className={inputCls} value={c.text} onChange={(e) => up({ text: e.target.value })} /></Field>
        {img('Image', c.image, (v) => up({ image: v }))}
        {c.image.kind !== 'none' && <Field label="Alt text (describes the image)"><input className={inputCls} value={c.alt} onChange={(e) => up({ alt: e.target.value })} /></Field>}
      </div>
    );
  };

  const fields = (b: EmailBlock, i: number): React.ReactNode => {
    switch (b.type) {
      case 'header': return <div className="space-y-2"><Notice>Shows your company logo (Company Profile) and name on your brand colour.</Notice><Field label="Tagline (optional)"><input className={inputCls} value={b.tagline} onChange={(e) => set(i, { tagline: e.target.value })} /></Field></div>;
      case 'hero': return <div className="space-y-2">{img('Hero image (full width)', b.image, (v) => set(i, { image: v }))}<Field label="Alt text *" hint="Describe the picture: shown when images are blocked and read by screen readers."><input className={inputCls} value={b.alt} onChange={(e) => set(i, { alt: e.target.value })} /></Field><LinkField label="Link when clicked (optional)" value={b.link} onChange={(v) => set(i, { link: v })} /></div>;
      case 'image': return <div className="space-y-2">{img('Image', b.image, (v) => set(i, { image: v }))}<Field label="Alt text *"><input className={inputCls} value={b.alt} onChange={(e) => set(i, { alt: e.target.value })} /></Field><Field label="Caption (optional)"><input className={inputCls} value={b.caption} onChange={(e) => set(i, { caption: e.target.value })} /></Field><LinkField label="Link when clicked (optional)" value={b.link} onChange={(v) => set(i, { link: v })} /></div>;
      case 'heading': return <div className="grid sm:grid-cols-[1fr_9rem] gap-2"><Field label="Heading"><input className={inputCls} value={b.text} onChange={(e) => set(i, { text: e.target.value })} /></Field><AlignSelect value={b.align} onChange={(v) => set(i, { align: v })} /></div>;
      case 'text': return <div className="grid sm:grid-cols-[1fr_9rem] gap-2"><Field label="Text" hint="A blank line starts a new paragraph."><textarea rows={5} className={inputCls} value={b.text} onChange={(e) => set(i, { text: e.target.value })} /></Field><AlignSelect value={b.align} onChange={(v) => set(i, { align: v })} /></div>;
      case 'button': return <div className="grid sm:grid-cols-2 gap-2"><Field label="Button label"><input className={inputCls} value={b.label} onChange={(e) => set(i, { label: e.target.value })} /></Field><LinkField label="Link" value={b.url} onChange={(v) => set(i, { url: v })} /></div>;
      case 'columns': return <div className="grid md:grid-cols-2 gap-2">{column(b.left, 'left', i, b)}{column(b.right, 'right', i, b)}</div>;
      case 'quote': return <div className="grid sm:grid-cols-2 gap-2"><Field label="Quote"><textarea rows={3} className={inputCls} value={b.text} onChange={(e) => set(i, { text: e.target.value })} /></Field><Field label="Who said it"><input className={inputCls} value={b.author} onChange={(e) => set(i, { author: e.target.value })} /></Field></div>;
      case 'spacer': return <Field label={`Height: ${b.height}px`}><input type="range" min={8} max={64} step={4} value={b.height} onChange={(e) => set(i, { height: Number(e.target.value) })} className="w-full" /></Field>;
      case 'divider': return <p className="text-xs text-slate-500">A thin line between sections.</p>;
      case 'summary': return (
        <div className="space-y-2">
          <Field label="Card title"><input className={inputCls} value={b.title} onChange={(e) => set(i, { title: e.target.value })} /></Field>
          {b.rows.map((r, k) => (
            <div key={k} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-end">
              <Field label={`Label ${k + 1}`}><input className={inputCls} value={r.label} onChange={(e) => set(i, { rows: b.rows.map((x, j) => (j === k ? { ...x, label: e.target.value } : x)) })} /></Field>
              <Field label={`Value ${k + 1}`}><input className={inputCls} value={r.value} placeholder="{{project.title}}" onChange={(e) => set(i, { rows: b.rows.map((x, j) => (j === k ? { ...x, value: e.target.value } : x)) })} /></Field>
              <button type="button" className={btnCls.icon} aria-label={`Remove row ${k + 1}`} onClick={() => set(i, { rows: b.rows.filter((_, j) => j !== k) })}><Trash2 className="w-4 h-4" /></button>
            </div>
          ))}
          <button type="button" className={btnCls.ghost} onClick={() => set(i, { rows: [...b.rows, { label: '', value: '' }] })}><Plus className="w-4 h-4" /> Add row</button>
        </div>
      );
    }
  };

  return (
    <div className="space-y-3 min-w-0">
      <div className="rounded-xl border border-slate-700 p-3 space-y-2">
        <p className="text-xs font-bold text-slate-300">Look</p>
        <div className="flex flex-wrap gap-2 items-center" role="group" aria-label="Accent colour">
          {swatches.map((s) => (
            <button key={s.hex} type="button" title={s.label} aria-label={s.label} aria-pressed={theme.accent === s.hex} onClick={() => onTheme({ ...theme, accent: s.hex })}
              className={`w-8 h-8 rounded-full border-2 cursor-pointer ${theme.accent === s.hex ? 'border-white' : 'border-slate-700'}`} style={{ background: s.hex }} />
          ))}
        </div>
        <Field label="Font"><select className={inputCls} value={theme.font} onChange={(e) => onTheme({ ...theme, font: e.target.value as FontKey })}>{(Object.keys(FONTS) as FontKey[]).map((k) => <option key={k} value={k}>{FONTS[k].label}</option>)}</select></Field>
        <p className="text-[11px] text-slate-500">Only mail-safe fonts and tested colours are offered, so the email looks the same in Gmail, Outlook and Apple Mail.</p>
      </div>

      <ol className="space-y-2" aria-label="Email blocks">
        {blocks.map((b, i) => (
          <li key={b.id} className="rounded-xl border border-slate-700 bg-slate-900/60 p-3 space-y-2 min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-black text-cyan-300 flex-1 truncate">{i + 1}. {BLOCK_LABEL[b.type]}</span>
              <button type="button" className={btnCls.icon} aria-label={`Move block ${i + 1} up`} disabled={i === 0} onClick={() => onBlocks(moveBlock(blocks, i, -1))}><ArrowUp className="w-4 h-4" /></button>
              <button type="button" className={btnCls.icon} aria-label={`Move block ${i + 1} down`} disabled={i === blocks.length - 1} onClick={() => onBlocks(moveBlock(blocks, i, 1))}><ArrowDown className="w-4 h-4" /></button>
              <button type="button" className={btnCls.icon} aria-label={`Remove block ${i + 1}`} onClick={() => onBlocks(removeBlock(blocks, i))}><Trash2 className="w-4 h-4" /></button>
            </div>
            {fields(b, i)}
          </li>
        ))}
        <li className="rounded-xl border border-dashed border-slate-700 p-3 space-y-2">
          <p className="text-xs font-semibold text-slate-300">Add a block</p>
          <div className="flex flex-wrap gap-1.5">{ADDABLE.map((t) => <button key={t} type="button" className={btnCls.ghost} onClick={() => onBlocks([...blocks, newBlock(t)])}><Plus className="w-3.5 h-3.5" /> {BLOCK_LABEL[t]}</button>)}</div>
          <p className="text-[11px] text-slate-500">The footer (company name, address, opt-out and privacy lines) is always added at the end and cannot be removed.</p>
        </li>
      </ol>
    </div>
  );
};
