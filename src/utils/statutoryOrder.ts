/**
 * Statutory checklist order of bid package documents (RA 9184 / RA 12009).
 * Envelope 1: 1 PhilGEPS, 2 Ongoing contracts, 3 SLCC, 4 BSD/Surety, 5 Section VI, 6 Section VII, 7 Delivery schedule / FAL,
 * 8 Org chart / Personnel / Equipment, 9 After-Sales, 10 OSS, 11 NFCC, 12 AFS, 13 Mayor's permit, 14 PCAB, 15 SEC/DTI,
 * 16 BIR registration / Tax clearance, 17 Secretary's certificate / SPA (then JVA).
 * Envelope 2: Bid form, BOQ, Form L, Price schedule, Summary of bid prices, Cash flow.
 * Ranks only compare items of the same envelope (JVA and the bid form both use 21).
 */
export interface RankableDoc {
  id?: string;
  code?: string;
  documentCode?: string;
  documentName?: string;
  name?: string;
  category?: string;
}

const RANK_BY_CODE: Record<string, number> = {
  PHILGEPS_PLATINUM: 1, PHILGEPS_CERTIFICATE: 1, 'DOC-1': 1,
  ONGOING_CONTRACTS: 2, STATEMENT_ONGOING_CONTRACTS: 2,
  SLCC_STATEMENT: 3, STATEMENT_SLCC: 3,
  BID_SECURING_DECLARATION: 4,
  SECTION_VI_REQUIREMENTS: 5, SECTION_VI_SCHEDULE_OF_REQUIREMENTS: 5,
  TECH_SPECS_SECTION_VII: 6, SECTION_VII_TECHNICAL_SPECS: 6,
  FRAMEWORK_AGREEMENT_LIST: 7,
  ORGANIZATIONAL_CHART: 8,
  KEY_PERSONNEL: 9, LIST_KEY_PERSONNEL: 9,
  MAJOR_EQUIPMENT: 10,
  AFTERSALES_WARRANTY: 11,
  OMNIBUS_SWORN_STATEMENT: 12,
  NFCC_COMPUTATION: 13,
  AUDITED_FS: 14, 'DOC-15': 14,
  MAYORS_PERMIT: 15, 'DOC-3': 15,
  PCAB_LICENSE: 16, 'DOC-8': 16,
  SEC_DTI_REG: 17, 'DOC-2': 17,
  BIR_REGISTRATION: 18, 'DOC-6': 18,
  TAX_CLEARANCE: 19, 'DOC-7': 19,
  SECRETARY_CERTIFICATE: 20, 'DOC-13': 20,
  JOINT_VENTURE_AGREEMENT: 21, 'DOC-14': 21,
  FINANCIAL_BID_FORM_GOODS: 21, FINANCIAL_BID_FORM_INFRA: 21, FINANCIAL_BID_FORM_CONSULTING: 21,
  'GPPB-BIDFORM-GOODS': 21, 'GPPB-BIDFORM-INFRASTRUCTURE': 21, 'GPPB-BIDFORM-CONSULTING': 21,
  BILL_OF_QUANTITIES: 22,
  DETAILED_ESTIMATES_FORM_L: 23,
  PRICE_SCHEDULE_GOODS: 24,
  SUMMARY_BID_PRICES: 25,
  CASH_FLOW_BY_QUARTER: 26,
};

export function getChecklistRank(doc: RankableDoc): number {
  const clean = (s?: string) => (s || '').replace(/^pkg-c[12]-/, '').toUpperCase();
  for (const key of [clean(doc.code), clean(doc.documentCode), clean(doc.id)]) {
    if (key && RANK_BY_CODE[key]) return RANK_BY_CODE[key];
  }

  const name = (doc.documentName || doc.name || '').toLowerCase();
  const docCode = clean(doc.documentCode || doc.code);

  // Envelope 2 codes
  if (docCode.includes('BIDFORM') || docCode.includes('FINANCIAL_BID_FORM')) return 21;
  if (docCode.includes('BOQ') || docCode.includes('BILL_OF_QUANTITIES')) return 22;
  if (docCode.includes('DETAILED_ESTIMATES') || docCode.includes('FORM_L')) return 23;
  if (docCode.includes('PRICE_SCHEDULE') || docCode.includes('PRICESCHED')) return 24;
  if (docCode.includes('SUMMARY_BID') || docCode.includes('SUMMARY-BIDPRICE')) return 25;
  if (docCode.includes('CASH_FLOW') || docCode.includes('SF-INFR-56')) return 26;

  if (name.includes('philgeps')) return 1;
  if (name.includes('ongoing')) return 2;
  if (name.includes('slcc') || name.includes('single largest')) return 3;
  if (name.includes('bid secur') || name.includes('bsd') || name.includes('surety bond')) return 4;
  // Section VII before Section VI: "section vii" also contains "section vi"
  if (name.includes('section vii') || name.includes('section 7') || name.includes('technical specification') || name.includes('statement of compliance')) return 6;
  if (name.includes('section vi') || name.includes('section 6') || name.includes('schedule of req')) return 5;
  if (name.includes('delivery schedule') || name.includes('framework agreement') || name.includes('delivery timeline')) return 7;
  if (name.includes('organizational chart') || name.includes('org chart')) return 8;
  if (name.includes('key personnel') || name.includes('manpower') || name.includes('bio-data')) return 9;
  if (name.includes('major equipment') || name.includes('equipment utilization') || name.includes('equipment matrix')) return 10;
  if (name.includes('after-sale') || name.includes('aftersales') || name.includes('warranty')) return 11;
  if (name.includes('omnibus') || name.includes('(oss)')) return 12;
  if (name.includes('nfcc') || name.includes('contracting capacity')) return 13;
  if (name.includes('audited') || name.includes('(afs)') || name.includes('financial statement')) return 14;
  if (name.includes('mayor') || name.includes('business permit') || name.includes('barangay business')) return 15;
  if (name.includes('pcab')) return 16;
  if (name.includes('sec ') || name.includes('dti') || name.includes('securities and exchange') || name.includes('certificate of business registration') || name.includes('sec/dti')) return 17;
  if (name.includes('2303') || name.includes('bir certificate of registration') || name.includes('bir registration')) return 18;
  if (name.includes('tax clearance') || name.includes('bir tax')) return 19;
  if (name.includes('secretary') || name.includes('board resolution') || name.includes('power of attorney')) return 20;
  if (name.includes('joint venture') || name.includes('jva')) return 21;

  if (name.includes('bid form') || name.includes('financial proposal')) return 21;
  if (name.includes('bill of quantities') || name.includes('boq')) return 22;
  if (name.includes('detailed estimate') || name.includes('form l') || name.includes('form (l)')) return 23;
  if (name.includes('price schedule')) return 24;
  if (name.includes('summary of bid') || name.includes('summary bid')) return 25;
  if (name.includes('cash flow') || name.includes('sf-infr-56')) return 26;

  if (doc.category === 'LEGAL') return 16;
  if (doc.category === 'TECHNICAL') return 8;
  if (doc.category === 'FINANCIAL') return 21;
  return 50;
}
