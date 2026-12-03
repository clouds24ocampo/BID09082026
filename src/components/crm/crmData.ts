import { useCallback, useEffect, useMemo, useState } from 'react';
import { SAMPLE_VALUES, imageKeysOf, normalizeTheme, renderEmail, type EmailBlock, type EmailTheme, type Rendered } from '../../utils/crmEmail';
import { loadEmailImages } from '../../utils/crmImages';
import {
  activeSuppressions, buildMergeValues, pesosNumberToCentavos,
  type SendPurpose, type Mail, type Activity, type Campaign, type Contact, type CrmSettings, type Deal, type Org, type SendLog, type Segment, type Suppression, type Template,
} from '../../utils/crmCore';
import { getSettings, listRecords, listSuppressions, type Actor } from '../../utils/crmStore';
import { getAllProjectOptions, type OpportunityProjectOption } from '../../utils/opportunityProjects';
import { listSavedPows, type SavedPowSummary } from '../../utils/powRegistry';
import { parsePesos, type Centavos } from '../../utils/ledgerMoney';

export interface CrmData {
  contacts: Contact[]; orgs: Org[]; deals: Deal[]; acts: Activity[]; tpls: Template[]; segs: Segment[]; camps: Campaign[]; logs: SendLog[];
  mails: Mail[];
  supps: Suppression[]; settings: CrmSettings;
  /** Bid AND direct projects (read-only). */
  projects: OpportunityProjectOption[];
  /** Saved quotations and programs of work (read-only). */
  quotes: SavedPowSummary[];
}

export interface CrmCtx {
  tenantId: string;
  actor: Actor;
  companyName: string;
  companyAddress: string;
  /** Company logo (data URL or https URL) and brand colour from the Company Profile. */
  companyLogo?: string;
  brandColor?: string;
  isApprover: boolean;
  data: CrmData;
  suppressed: Set<string>;
  reload: () => void;
  /** Jump to another CRM tab, optionally with a contact to write to. */
  go: (tab: string, contactId?: string) => void;
}

const load = (tenantId: string): CrmData => ({
  contacts: listRecords(tenantId, 'contact'),
  orgs: listRecords(tenantId, 'org'),
  deals: listRecords(tenantId, 'deal'),
  acts: listRecords(tenantId, 'act'),
  tpls: listRecords(tenantId, 'tpl'),
  segs: listRecords(tenantId, 'seg'),
  camps: listRecords(tenantId, 'camp'),
  logs: listRecords(tenantId, 'log'),
  mails: listRecords(tenantId, 'mail'),
  supps: listSuppressions(tenantId),
  settings: getSettings(tenantId),
  projects: getAllProjectOptions(tenantId),
  quotes: listSavedPows(tenantId).filter((q) => q.mode === 'QUOTATION' || q.mode === 'POW'),
});

/** Loads every CRM collection once and reloads after any CRM write, a change from another tab, or when the window regains focus. */
export function useCrmData(tenantId: string): { data: CrmData; reload: () => void } {
  const [data, setData] = useState<CrmData>(() => load(tenantId));
  const reload = useCallback(() => setData(load(tenantId)), [tenantId]);
  useEffect(() => {
    reload();
    const on = () => reload();
    window.addEventListener('bidocs:crm-updated', on);
    window.addEventListener('storage', on);
    window.addEventListener('focus', on);
    return () => {
      window.removeEventListener('bidocs:crm-updated', on);
      window.removeEventListener('storage', on);
      window.removeEventListener('focus', on);
    };
  }, [reload]);
  return { data, reload };
}

export const useSuppressed = (supps: Suppression[]) => useMemo(() => activeSuppressions(supps), [supps]);

/** ABC text ("₱1,234.00") or direct contract amount (pesos) -> centavos. */
export const projectValueCents = (p: OpportunityProjectOption): Centavos | null =>
  p.source === 'DIRECT' ? pesosNumberToCentavos(p.contractAmount) : parsePesos(p.abc);
export const quoteValueCents = (q: SavedPowSummary): Centavos | null => pesosNumberToCentavos(q.grandTotal || q.materialTotal);
export const projectLabel = (p: OpportunityProjectOption) => `${p.source === 'DIRECT' ? 'Direct' : 'Bid'} · ${p.refNo} · ${p.title}`;
export const quoteLabel = (q: SavedPowSummary) => `${q.mode === 'QUOTATION' ? 'Quotation' : 'POW'} · ${q.refNo || q.scope} · ${q.title}`;

/** {{field}} values for one contact and optional deal / project / quotation. */
export function mergeFor(ctx: CrmCtx, o: { contact?: Contact; dealId?: string; projectId?: string; quoteScope?: string }) {
  const { data } = ctx;
  const deal = o.dealId ? data.deals.find((d) => d.id === o.dealId) : undefined;
  const org = o.contact?.orgId ? data.orgs.find((x) => x.id === o.contact!.orgId) : undefined;
  const project = data.projects.find((p) => p.id === (o.projectId || deal?.opportunityId));
  const quote = data.quotes.find((q) => q.scope === (o.quoteScope || deal?.quotationScope));
  const quoteCents = quote ? quoteValueCents(quote) : null;
  return buildMergeValues({
    contact: o.contact ? { name: o.contact.name, email: o.contact.email, position: o.contact.position } : undefined,
    org: org ? { name: org.name, address: org.address } : o.contact?.orgName ? { name: o.contact.orgName } : undefined,
    deal: deal ? { title: deal.title, valueCents: deal.valueCents, expectedClose: deal.expectedClose } : undefined,
    project: project ? { title: project.title, refNo: project.refNo, abc: project.abc, dateTimeSubmitted: project.dateTimeSubmitted } : undefined,
    quotation: quote ? { refNo: quote.refNo || quote.scope, title: quote.title, totalCents: quoteCents ?? 0 } : undefined,
    company: { name: ctx.companyName, address: ctx.companyAddress },
    sender: { name: data.settings.senderName || ctx.actor.name, email: data.settings.senderEmail },
  });
}

/** Uploaded images used by a design, loaded from IndexedDB (re-loaded when the set of keys changes). */
export function useEmailImages(blocks: EmailBlock[] | undefined): Record<string, { dataUrl: string; mime: string }> {
  const keys = useMemo(() => imageKeysOf(blocks ?? []), [blocks]);
  const sig = keys.join('|');
  const [imgs, setImgs] = useState<Record<string, { dataUrl: string; mime: string }>>({});
  useEffect(() => {
    let live = true;
    loadEmailImages(keys).then((r) => { if (live) setImgs(r); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return imgs;
}

export interface RichOpts {
  contact?: Contact; dealId?: string; projectId?: string; quoteScope?: string;
  subject?: string; preheader?: string; purpose: SendPurpose;
  images: Record<string, { dataUrl: string; mime: string }>;
  mode: 'data' | 'cid'; dark?: boolean; highlight?: boolean;
  /** No contact: fill {{fields}} with made-up sample values (preview only). */
  sample?: boolean;
}

/** One designed template + one recipient context -> HTML, plain text, embedded images and checklist. */
export function renderRich(ctx: CrmCtx, tpl: { subject: string; preheader?: string; blocks?: EmailBlock[]; theme?: EmailTheme }, o: RichOpts): Rendered {
  const base = mergeFor(ctx, { contact: o.contact, dealId: o.dealId, projectId: o.projectId, quoteScope: o.quoteScope });
  const values = o.sample ? { ...SAMPLE_VALUES, ...base } : base;
  return renderEmail(
    { subject: o.subject ?? tpl.subject, preheader: o.preheader ?? tpl.preheader ?? '', blocks: tpl.blocks ?? [], theme: normalizeTheme(tpl.theme, ctx.brandColor) },
    { values, settings: ctx.data.settings, company: { name: ctx.companyName, address: ctx.companyAddress, logoDataUrl: ctx.companyLogo }, purpose: o.purpose, images: o.images, mode: o.mode, dark: o.dark, highlight: o.highlight },
  );
}
