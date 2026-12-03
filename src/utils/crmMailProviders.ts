/**
 * Mailbox provider presets for the setup wizard. They fill host / port / encryption and tell the DNS checker which records to expect.
 * Zoho is the first preset: its facts were read from Zoho's own help pages (see docs/CRM-MAIL-SETUP.md for the URLs).
 * Entries marked `verified: false` come from general knowledge, not from a page read while building this, so the wizard says
 * "check your provider's help page" next to them and every host stays editable.
 */
export type Tls = 'ssl' | 'starttls';
export interface Endpoint { host: string; port: number; tls: Tls }

export interface ZohoRegion { id: string; label: string; tld: string; verified: boolean }
/** `tld` is what follows "zoho." in mx.zoho.<tld> / imappro.zoho.<tld>. Only the US data centre is documented in the pages we could read. */
export const ZOHO_REGIONS: ZohoRegion[] = [
  { id: 'com', label: 'United States / global (zoho.com)', tld: 'zoho.com', verified: true },
  { id: 'eu', label: 'Europe (zoho.eu)', tld: 'zoho.eu', verified: false },
  { id: 'in', label: 'India (zoho.in)', tld: 'zoho.in', verified: false },
  { id: 'au', label: 'Australia (zoho.com.au)', tld: 'zoho.com.au', verified: false },
  { id: 'jp', label: 'Japan (zoho.jp)', tld: 'zoho.jp', verified: false },
  { id: 'sa', label: 'Saudi Arabia (zoho.sa)', tld: 'zoho.sa', verified: false },
  { id: 'ca', label: 'Canada (zohocloud.ca)', tld: 'zohocloud.ca', verified: false },
];

export interface DnsExpect {
  providerName: string;
  mxSuffixes: string[];
  mxRecords: { host: string; priority: number }[];
  spfIncludes: string[];
  spfRecommended: string;
  dkimSelectors: string[];
  dkimHelp?: string;
}

export interface Preset {
  id: string;
  label: string;
  verified: boolean;
  /** Shown above the form, plainly. */
  planNote: string;
  appPasswordNote: string;
  imap: Endpoint;
  smtp: Endpoint;
  dns: DnsExpect;
  regions?: ZohoRegion[];
}

const ZOHO_SPF_INCLUDES = ['zohomail.com', 'zoho.com', 'zoho.eu', 'zoho.in', 'zoho.com.au', 'zoho.jp', 'zohomail.sa', 'zohocloud.ca', 'one.zoho.com', 'zohomail.eu', 'zohomail.in', 'zohomail.com.au', 'zohomail.jp'];
const ZOHO_ANY_MX = ['.zoho.com', '.zoho.eu', '.zoho.in', '.zoho.com.au', '.zoho.jp', '.zoho.sa', '.zohocloud.ca'];

/** Zoho hosts for a region. Paid organisation mailboxes (a custom-domain address) use the "pro" hosts; free / personal ones use imap / smtp. */
export function zohoPreset(regionId = 'com', paid = true): Preset {
  const r = ZOHO_REGIONS.find((x) => x.id === regionId) ?? ZOHO_REGIONS[0];
  const pfx = paid ? 'pro' : '';
  return {
    id: 'zoho', label: 'Zoho Mail', verified: r.verified, regions: ZOHO_REGIONS,
    planNote: 'IMAP and SMTP are NOT available on the Zoho Mail Free plan (new free accounts do not get IMAP access; the Free plan page says "IMAP/POP/Active Sync not included"). You need a paid plan such as Mail Lite or Premium. Zoho also limits sending to roughly 50 to 500 external emails per hour and does not allow bulk mail through mailboxes.',
    appPasswordNote: 'If two-factor authentication is on, create an app password: Zoho Accounts > Security > App passwords > Generate New Password, then paste it here without spaces. Also switch IMAP access on: Zoho Mail > Settings > Mail Accounts > your address > IMAP > tick "IMAP Access" > Save.',
    imap: { host: `imap${pfx}.${r.tld}`, port: 993, tls: 'ssl' },
    smtp: { host: `smtp${pfx}.${r.tld}`, port: 465, tls: 'ssl' },
    dns: {
      providerName: 'Zoho Mail',
      mxSuffixes: ZOHO_ANY_MX,
      mxRecords: [{ host: `mx.${r.tld}`, priority: 10 }, { host: `mx2.${r.tld}`, priority: 20 }, { host: `mx3.${r.tld}`, priority: 50 }],
      spfIncludes: ZOHO_SPF_INCLUDES,
      spfRecommended: regionId === 'com' ? 'v=spf1 include:zohomail.com -all' : `v=spf1 include:${r.tld} -all`,
      dkimSelectors: ['zoho', 'zmail', 'zohomail'],
      dkimHelp: 'DKIM is created by Zoho for you: Zoho Mail Admin Console > Domains > your domain > Email Configuration > DKIM > Add. Choose a selector name (for example "zoho") and a key length, then copy the TXT value Zoho shows and publish it as a TXT record named <selector>._domainkey at your DNS host. Return to Zoho, click Verify, then enable it.',
    },
  };
}

export const PRESETS: Preset[] = [
  zohoPreset('com', true),
  {
    id: 'google', label: 'Google Workspace (Gmail)', verified: false,
    planNote: 'Needs a Google Workspace mailbox (or Gmail) with an app password. Google may require 2-step verification before app passwords exist. Check Google\'s help for current rules.',
    appPasswordNote: 'Google Account > Security > 2-Step Verification > App passwords. Paste the 16-character password without spaces. IMAP must be allowed for the account.',
    imap: { host: 'imap.gmail.com', port: 993, tls: 'ssl' }, smtp: { host: 'smtp.gmail.com', port: 465, tls: 'ssl' },
    dns: { providerName: 'Google Workspace', mxSuffixes: ['.google.com', '.googlemail.com'], mxRecords: [{ host: 'smtp.google.com', priority: 1 }], spfIncludes: ['_spf.google.com'], spfRecommended: 'v=spf1 include:_spf.google.com ~all', dkimSelectors: ['google'], dkimHelp: 'Google Admin Console > Apps > Google Workspace > Gmail > Authenticate email > Generate new record (selector "google" by default), publish the TXT record, then Start authentication.' },
  },
  {
    id: 'm365', label: 'Microsoft 365', verified: false,
    planNote: 'Microsoft 365 may have SMTP AUTH and basic password sign-in switched off by your administrator, in which case this connection cannot work. Check with your admin.',
    appPasswordNote: 'Use the mailbox password, or an app password if your tenant allows them.',
    imap: { host: 'outlook.office365.com', port: 993, tls: 'ssl' }, smtp: { host: 'smtp.office365.com', port: 587, tls: 'starttls' },
    dns: { providerName: 'Microsoft 365', mxSuffixes: ['.mail.protection.outlook.com'], mxRecords: [{ host: '<your-domain>.mail.protection.outlook.com', priority: 0 }], spfIncludes: ['spf.protection.outlook.com'], spfRecommended: 'v=spf1 include:spf.protection.outlook.com -all', dkimSelectors: ['selector1', 'selector2'], dkimHelp: 'Microsoft 365 Defender > Email & collaboration > Policies > DKIM: enable for your domain; it shows two CNAME records (selector1 and selector2) to publish.' },
  },
  {
    id: 'fastmail', label: 'Fastmail', verified: false,
    planNote: 'Create an app password in Fastmail Settings > Privacy & Security > Integrations with IMAP and SMTP access.',
    appPasswordNote: 'Fastmail requires an app password for IMAP/SMTP.',
    imap: { host: 'imap.fastmail.com', port: 993, tls: 'ssl' }, smtp: { host: 'smtp.fastmail.com', port: 465, tls: 'ssl' },
    dns: { providerName: 'Fastmail', mxSuffixes: ['.messagingengine.com'], mxRecords: [{ host: 'in1-smtp.messagingengine.com', priority: 10 }, { host: 'in2-smtp.messagingengine.com', priority: 20 }], spfIncludes: ['spf.messagingengine.com'], spfRecommended: 'v=spf1 include:spf.messagingengine.com ?all', dkimSelectors: ['fm1', 'fm2', 'fm3'], dkimHelp: 'Fastmail shows three CNAME records (fm1, fm2, fm3) under Settings > Domains.' },
  },
  {
    id: 'namecheap', label: 'Namecheap Private Email', verified: false,
    planNote: 'Namecheap Private Email uses your mailbox password.',
    appPasswordNote: 'Use the mailbox password.',
    imap: { host: 'mail.privateemail.com', port: 993, tls: 'ssl' }, smtp: { host: 'mail.privateemail.com', port: 465, tls: 'ssl' },
    dns: { providerName: 'Namecheap Private Email', mxSuffixes: ['.privateemail.com'], mxRecords: [{ host: 'mx1.privateemail.com', priority: 10 }, { host: 'mx2.privateemail.com', priority: 10 }], spfIncludes: ['spf.privateemail.com'], spfRecommended: 'v=spf1 include:spf.privateemail.com ~all', dkimSelectors: ['default'] },
  },
  {
    id: 'hostinger', label: 'Hostinger Email', verified: false,
    planNote: 'Hostinger email uses your mailbox password.',
    appPasswordNote: 'Use the mailbox password.',
    imap: { host: 'imap.hostinger.com', port: 993, tls: 'ssl' }, smtp: { host: 'smtp.hostinger.com', port: 465, tls: 'ssl' },
    dns: { providerName: 'Hostinger Email', mxSuffixes: ['.mail.hostinger.com'], mxRecords: [{ host: 'mx1.hostinger.com', priority: 5 }, { host: 'mx2.hostinger.com', priority: 10 }], spfIncludes: ['_spf.mail.hostinger.com'], spfRecommended: 'v=spf1 include:_spf.mail.hostinger.com ~all', dkimSelectors: ['hostingermail1', 'hostingermail2'] },
  },
  {
    id: 'generic', label: 'Other (generic IMAP/SMTP)', verified: false,
    planNote: 'Enter the IMAP and SMTP details from your mail host.',
    appPasswordNote: 'Use the mailbox password, or an app password if your host offers them.',
    imap: { host: '', port: 993, tls: 'ssl' }, smtp: { host: '', port: 465, tls: 'ssl' },
    dns: { providerName: 'your mail host', mxSuffixes: [], mxRecords: [], spfIncludes: [], spfRecommended: 'v=spf1 include:<your-host-spf> -all', dkimSelectors: [] },
  },
];

export const presetById = (id: string, regionId?: string, paid = true): Preset => (id === 'zoho' ? zohoPreset(regionId, paid) : PRESETS.find((p) => p.id === id) ?? PRESETS[PRESETS.length - 1]);
