import React, { useRef } from "react";
import { FileUp, Eye, Trash2, Paperclip } from "lucide-react";

export interface PowAttachment {
  id: string;
  name: string;
  size: number;
  uploadedAt: string;
}

export const MAX_ATTACHMENT_BYTES = 500 * 1024 * 1024;

export const formatBytes = (n: number): string =>
  n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(2)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

export function normalizeAttachments(raw: unknown): PowAttachment[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a) => a && typeof a.id === "string" && typeof a.name === "string")
    .map((a) => ({
      id: a.id,
      name: a.name,
      size: Number(a.size) || 0,
      uploadedAt: String(a.uploadedAt || ""),
    }));
}

interface Props {
  attachments: PowAttachment[];
  busy: boolean;
  onAdd: (files: File[]) => void;
  onView: (a: PowAttachment) => void;
  onRemove: (a: PowAttachment) => void;
}

/** Any number of PDF attachments (no small size cap); they are appended to the exported PDF. */
export const PowAttachments: React.FC<Props> = ({ attachments, busy, onAdd, onView, onRemove }) => {
  const input = useRef<HTMLInputElement>(null);
  const total = attachments.reduce((a, x) => a + x.size, 0);
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 space-y-2" data-testid="pow-attachments">
      <div className="flex items-center gap-2">
        <Paperclip className="w-4 h-4 text-slate-400" />
        <span className="text-xs font-bold uppercase tracking-wide text-slate-200">
          Attached PDF files ({attachments.length}
          {attachments.length > 0 ? ` · ${formatBytes(total)}` : ""})
        </span>
        <span className="text-[10px] text-slate-500">Appended to the exported PDF · up to 500 MB each</span>
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          className="ml-auto flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer disabled:opacity-50"
        >
          <FileUp className="w-3.5 h-3.5" /> {busy ? "Uploading…" : "Upload PDF"}
        </button>
        <input
          ref={input}
          type="file"
          multiple
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            e.target.value = "";
            if (files.length) onAdd(files);
          }}
        />
      </div>
      {attachments.length > 0 && (
        <ul className="divide-y divide-slate-800 text-xs">
          {attachments.map((a) => (
            <li key={a.id} className="flex items-center gap-3 py-1.5">
              <span className="flex-1 truncate text-slate-200">{a.name}</span>
              <span className="font-mono text-slate-400">{formatBytes(a.size)}</span>
              <button type="button" title="View" onClick={() => onView(a)} className="p-1.5 rounded-lg text-sky-300 hover:bg-slate-700 cursor-pointer">
                <Eye className="w-3.5 h-3.5" />
              </button>
              <button type="button" title="Remove" onClick={() => onRemove(a)} className="p-1.5 rounded-lg text-red-400 hover:bg-red-950/50 cursor-pointer">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default PowAttachments;
