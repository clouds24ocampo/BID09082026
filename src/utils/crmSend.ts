/**
 * Sending hand-off for the CRM.
 *
 * BiDOCS has no mail server. A browser cannot speak SMTP and must never hold SMTP passwords or provider API keys, so
 * the only honest sending options today are hand-offs the USER completes in their own mail app:
 *   - `mailto:` link (opens the default mail app with the message filled in),
 *   - copy to clipboard,
 *   - an `.eml` file (opens as an unsent draft in Outlook / Thunderbird / Apple Mail).
 * Real delivery needs a server-side provider; it plugs in through `EmailProvider` below and is NOT connected.
 */
import { oneLine } from './crmCore';

export interface OutgoingMessage {
  fromName?: string;
  fromEmail?: string;
  to: string;
  subject: string;
  /** Plain text (always present; it is the text/plain alternative when html is set). */
  body: string;
  /** Designed email. Makes the .eml multipart/alternative with an HTML part. */
  html?: string;
  /** Images referenced as cid:<cid> in the html, attached inline (multipart/related). */
  images?: { cid: string; mime: string; base64: string; filename: string }[];
}

const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n');

/** Most mail apps and browsers cut a mailto link near 2,000 characters. */
export const MAILTO_SAFE_LENGTH = 1900;

export function buildMailto(m: OutgoingMessage): { url: string; tooLong: boolean } {
  const url = `mailto:${encodeURIComponent(oneLine(m.to)).replace(/%40/g, '@')}?subject=${encodeURIComponent(oneLine(m.subject))}&body=${encodeURIComponent(crlf(m.body))}`;
  return { url, tooLong: url.length > MAILTO_SAFE_LENGTH };
}

const b64 = (s: string): string => {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};
const wrap76 = (s: string) => s.replace(/(.{76})/g, '$1\r\n');
/** RFC 2047 encoded-word, only when the text is not plain ASCII. */
const encodeHeader = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

/** A complete RFC 5322 message. `X-Unsent: 1` makes Outlook open it as an editable draft instead of a received mail. */
export function buildEml(m: OutgoingMessage, now: Date = new Date(), boundarySeed: string = `${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 10)}`): string {
  const from = m.fromEmail ? `${m.fromName ? `${encodeHeader(oneLine(m.fromName).replace(/["\\]/g, ''))} ` : ''}<${oneLine(m.fromEmail)}>` : '';
  const alt = `=_bidocs_alt_${boundarySeed}`;
  const rel = `=_bidocs_rel_${boundarySeed}`;
  const rich = !!m.html;
  const head = [
    from && `From: ${from}`,
    `To: <${oneLine(m.to)}>`,
    `Subject: ${encodeHeader(oneLine(m.subject))}`,
    `Date: ${now.toUTCString().replace('GMT', '+0000')}`,
    'MIME-Version: 1.0',
    ...(rich ? [`Content-Type: multipart/alternative; boundary="${alt}"`] : ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64']),
    'X-Unsent: 1',
  ].filter(Boolean);
  if (!rich) return `${head.join('\r\n')}\r\n\r\n${wrap76(b64(crlf(m.body)))}\r\n`;
  const part = (type: string, content: string) => `Content-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap76(b64(crlf(content)))}\r\n`;
  const imgs = (m.images ?? [])
    .map((i) => `--${rel}\r\nContent-Type: ${i.mime}; name="${i.filename}"\r\nContent-Transfer-Encoding: base64\r\nContent-ID: <${i.cid}>\r\nContent-Disposition: inline; filename="${i.filename}"\r\n\r\n${wrap76(i.base64)}\r\n`)
    .join('');
  // text/plain first, then the richest part last (RFC 2046): HTML, with its inline images in a multipart/related wrapper
  const htmlPart = imgs
    ? `Content-Type: multipart/related; boundary="${rel}"\r\n\r\n--${rel}\r\n${part('text/html', m.html!)}${imgs}--${rel}--\r\n`
    : part('text/html', m.html!);
  return `${head.join('\r\n')}\r\n\r\n--${alt}\r\n${part('text/plain', m.body)}--${alt}\r\n${htmlPart}--${alt}--\r\n`;
}

export const emlFileName = (subject: string): string =>
  `${oneLine(subject).replace(/[^\w\- ]+/g, '').trim().slice(0, 60).replace(/\s+/g, '-') || 'message'}.eml`;

// ───────────────────────────── provider adapter (not connected) ─────────────────────────────

export type ProviderResult = { ok: true; providerMessageId?: string } | { ok: false; error: string };

/**
 * What a real sender must implement. Nothing implements it yet. A provider has to run SERVER-SIDE
 * (a Supabase Edge Function, a small Node service, Resend / SES / Brevo / SMTP behind an API) so secrets never reach the browser.
 */
export interface EmailProvider {
  id: string;
  label: string;
  isConfigured(): boolean;
  send(message: OutgoingMessage): Promise<ProviderResult>;
}

export const NOT_CONNECTED_MESSAGE = 'Not connected: no email provider is configured for this company.';

/** The default. It never pretends to send. */
export const notConnectedProvider: EmailProvider = {
  id: 'none',
  label: 'Not connected',
  isConfigured: () => false,
  send: async () => ({ ok: false, error: NOT_CONNECTED_MESSAGE }),
};

let activeProvider: EmailProvider = notConnectedProvider;
/** Future wiring point: register a provider that talks to a real backend. */
export const registerEmailProvider = (p: EmailProvider): void => { activeProvider = p; };
export const getEmailProvider = (): EmailProvider => activeProvider;

/** Provider options that fit the app's architecture, shown on the Setup tab. None is connected. */
export const PROVIDER_OPTIONS: { name: string; needs: string }[] = [
  { name: 'Supabase Edge Function + Resend / SES / Brevo', needs: 'A Supabase project (the app already has optional sync), a deployed function holding the API key as a secret, and a verified sending domain.' },
  { name: 'SMTP relay behind your own small API', needs: 'A server that holds the SMTP login and exposes a send endpoint the app can call with the user session.' },
  { name: 'Connected mailbox (Gmail / Microsoft 365)', needs: 'An OAuth app registration and a backend to keep refresh tokens; also needed to receive replies in a unified inbox.' },
];
