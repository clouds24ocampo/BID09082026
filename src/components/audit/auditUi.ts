import type { AuditAction } from '../../utils/auditStore';

/** Badge colours for an action. Colour is never the only signal: the action label is always printed next to it. */
export function actionTone(action: AuditAction): string {
  if (/DELETE$|^VOID$|^REJECT$|FAILED|INVALIDATED/.test(action)) return 'bg-rose-950 text-rose-300 border-rose-800/60';
  if (/CREATE$|^UPLOAD$|UPLOAD$|^LOGIN$|^IMPORT$|^POW_IMPORT$/.test(action)) return 'bg-emerald-950 text-emerald-300 border-emerald-800/60';
  if (/UPDATE$|CHANGE$|^PASSWORD|^TRANSFER$/.test(action)) return 'bg-blue-950 text-blue-300 border-blue-800/60';
  if (/APPROVE|APPROVAL/.test(action)) return 'bg-teal-950 text-teal-300 border-teal-800/60';
  if (/^(RESTORE|EXPORT|PRINT|PREVIEW|MERGE)$|DOWNLOAD$/.test(action)) return 'bg-amber-950 text-amber-300 border-amber-800/60';
  return 'bg-slate-800 text-slate-300 border-slate-700';
}
