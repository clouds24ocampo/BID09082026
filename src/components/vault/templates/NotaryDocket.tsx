import React from 'react';

/** Notarial register notations. Doc / Page / Book start BLANK: they print as a blank line the notary fills in by pen. */
export interface NotaryDocket { docNo: string; pageNo: string; bookNo: string; series: string }
export const blankDocket = (): NotaryDocket => ({ docNo: '', pageNo: '', bookNo: '', series: String(new Date().getFullYear()) });

const BLANK = '_________';
const inputCls = 'w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-white font-mono';

/** Editor inputs (screen only). Leave a field empty to keep the blank line on the printed paper. */
export const NotaryDocketInputs: React.FC<{ value: NotaryDocket; onChange(v: NotaryDocket): void }> = ({ value, onChange }) => (
  <div className="space-y-1">
    <p className="text-slate-400 font-mono">Notarial register (optional, leave blank to fill in by pen)</p>
    <div className="grid grid-cols-4 gap-2">
      {([['docNo', 'Doc. No.'], ['pageNo', 'Page No.'], ['bookNo', 'Book No.'], ['series', 'Series of']] as const).map(([k, l]) => (
        <label key={k} className="text-[10px] font-semibold text-slate-400 uppercase">{l}
          <input type="text" value={value[k]} onChange={(e) => onChange({ ...value, [k]: e.target.value })} placeholder="blank" className={`${inputCls} mt-1 normal-case`} />
        </label>
      ))}
    </div>
  </div>
);

const v = (s: string) => (s.trim() ? <u>{s.trim()}</u> : BLANK);

/** The four printed lines. */
export const NotaryDocketLines: React.FC<{ value: NotaryDocket }> = ({ value }) => (
  <>
    <p>Doc. No. {v(value.docNo)};</p>
    <p>Page No. {v(value.pageNo)};</p>
    <p>Book No. {v(value.bookNo)};</p>
    <p>Series of {v(value.series)}.</p>
  </>
);
