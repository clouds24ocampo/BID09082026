/**
 * How the app talks to the local mail bridge. Two transports, one API:
 *  - desktop app: `window.bidocsMail.invoke` (Electron IPC; the main process holds the credentials in safeStorage);
 *  - web / dev: `/api/mail/*` on the local server, with a per-run token learned from a same-origin handshake.
 * Neither exists on an online deployment: the client then reports "not connected" and nothing is attempted.
 */
import { isLocalLoopbackOrigin } from './safeUrl';
import type { Addr } from './crmCore';
import type { Endpoint } from './crmMailProviders';

export interface PublicAccount { address: string; displayName: string; username: string; imap: Endpoint; smtp: Endpoint }
export interface BridgeStatus { configured: boolean; account?: PublicAccount; mock: boolean; encryption: string; version: number }
export interface AccountInput { address: string; displayName: string; username: string; password: string; imap: Endpoint; smtp: Endpoint }
export interface TestResult { imap: { ok: boolean; error?: string; messages?: number }; smtp: { ok: boolean; error?: string } }
export interface DnsItem { id: string; label: string; status: 'ok' | 'warn' | 'fail'; found: string; advice: string; add: string }
export interface DnsReport { domain: string; overall: 'ok' | 'warn' | 'fail'; items: DnsItem[]; error?: string }

export interface BridgeAttachment { name: string; type: string; size: number; cid: string; inline: boolean; base64: string; tooLarge: boolean }
export interface BridgeMessage {
  folder: 'INBOX' | 'SENT'; uid: number; seen: boolean; messageId: string; inReplyTo: string; references: string[];
  from: Addr; to: Addr[]; cc: Addr[]; subject: string; date: string; text: string; html: string; blockedImages: number;
  attachments: BridgeAttachment[]; auto: boolean; listUnsubscribe: boolean;
}
export interface FolderSync { key: 'INBOX' | 'SENT'; path: string | null; messages: BridgeMessage[]; lastUid: number; uidValidity: number; reset?: boolean; skipped?: string }

export interface OutgoingBridgeMessage {
  to: Addr[]; cc?: Addr[]; subject: string; text: string; html?: string; messageId: string; inReplyTo?: string; references?: string[];
  images?: { cid: string; mime: string; base64: string; filename: string }[];
  attachments?: { name: string; type: string; base64: string }[];
  ics?: string;
}

export type Availability = { available: true; kind: 'desktop' | 'web'; mock: boolean } | { available: false; reason: string };

declare global {
  interface Window { bidocsMail?: { invoke: (method: string, args?: unknown) => Promise<{ ok: boolean; result?: unknown; error?: string }> } }
}

let webToken: { token: string; mock: boolean } | null = null;

async function handshake(): Promise<{ token: string; mock: boolean }> {
  if (webToken) return webToken;
  let res: Response;
  try { res = await fetch('/api/mail/handshake', { cache: 'no-store' }); } catch { throw new Error('The mail bridge is not running. Start BiDOCS with the desktop app, or with "npm run start".'); }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Error(res.status === 404 || !body ? 'The mail bridge is not running (it only runs when BiDOCS is started on this computer).' : String(body.error || 'The mail bridge refused the connection.'));
  webToken = { token: body.result.token, mock: !!body.result.mock };
  return webToken;
}
export const resetBridgeToken = () => { webToken = null; };

export async function callMail<T>(method: string, args: unknown = {}): Promise<T> {
  if (!isLocalLoopbackOrigin()) throw new Error('Mail is only available when BiDOCS runs on this computer.');
  if (typeof window !== 'undefined' && window.bidocsMail) {
    const r = await window.bidocsMail.invoke(method, args);
    if (!r.ok) throw new Error(r.error || 'Mail error.');
    return r.result as T;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const { token } = await handshake();
    const res = await fetch(`/api/mail/${encodeURIComponent(method)}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-bidocs-mail-token': token }, body: JSON.stringify(args) });
    const body = await res.json().catch(() => null);
    if (res.status === 401 && attempt === 0) { resetBridgeToken(); continue; } // the server restarted: fetch a new token
    if (!res.ok || !body?.ok) throw new Error(String(body?.error || `Mail bridge error (${res.status}).`));
    return body.result as T;
  }
  throw new Error('The mail bridge refused the connection.');
}

export async function probeBridge(): Promise<Availability> {
  if (!isLocalLoopbackOrigin()) return { available: false, reason: 'Mail works only when BiDOCS runs on this computer (desktop app or "npm run start"). It is switched off on an online deployment.' };
  if (typeof window !== 'undefined' && window.bidocsMail) return { available: true, kind: 'desktop', mock: false };
  try {
    const h = await handshake();
    return { available: true, kind: 'web', mock: h.mock };
  } catch (e) {
    return { available: false, reason: (e as Error).message };
  }
}

export const mailApi = {
  status: (tenantId: string) => callMail<BridgeStatus>('status', { tenantId }),
  saveAccount: (tenantId: string, account: AccountInput | Omit<AccountInput, 'password'>) => callMail<BridgeStatus>('saveAccount', { tenantId, account }),
  removeAccount: (tenantId: string) => callMail<{ removed: boolean }>('removeAccount', { tenantId }),
  testConnection: (tenantId: string, account?: AccountInput) => callMail<TestResult>('testConnection', { tenantId, account }),
  send: (tenantId: string, message: OutgoingBridgeMessage) => callMail<{ messageId: string; accepted: string[]; rejected: string[]; response: string }>('send', { tenantId, message }),
  sync: (tenantId: string, folders: { key: 'INBOX' | 'SENT'; sinceUid: number; uidValidity: number }[], max = 100) => callMail<FolderSync[]>('sync', { tenantId, folders, max }),
  dnsCheck: (domain: string, expect: unknown, address: string) => callMail<DnsReport>('dnsCheck', { domain, expect, address }),
  mockInject: (raw: string) => callMail<{ uid: number; messageId: string }>('mockInject', { raw }),
  mockOutbox: () => callMail<{ options: Record<string, unknown>; messageId: string; at: string }[]>('mockOutbox', {}),
};
