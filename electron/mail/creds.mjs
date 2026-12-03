/**
 * Mailbox credentials at rest. Never localStorage, never plain text.
 *  - Desktop app: Electron safeStorage (Windows DPAPI, macOS Keychain, Linux libsecret) encrypts the whole blob.
 *  - Web / dev bridge: AES-256-GCM. The key is a random 32-byte file (`mail.key`) kept next to the data, created on first use.
 *    That protects against a copied data file, not against someone who can read the whole user folder: stated in the docs.
 * One encrypted file holds every company's account (keyed by tenant id) so a company can be removed on its own.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const AAD = Buffer.from('bidocs-mail-v1');

export function encryptJson(obj, key) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(AAD);
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return { v: 1, alg: 'aes-256-gcm', iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}

export function decryptJson(box, key) {
  if (!box || box.v !== 1 || box.alg !== 'aes-256-gcm') throw new Error('Unsupported credential file format.');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
  d.setAAD(AAD);
  d.setAuthTag(Buffer.from(box.tag, 'base64'));
  const plain = Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]);
  return JSON.parse(plain.toString('utf8'));
}

function writeAtomic(file, content) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/**
 * @param {{ dir: string, safeStorage?: { isEncryptionAvailable(): boolean, encryptString(s: string): Buffer, decryptString(b: Buffer): string } | null }} opts
 */
export function createCredentialStore({ dir, safeStorage = null }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const useSafe = !!safeStorage && safeStorage.isEncryptionAvailable();
  const file = path.join(dir, useSafe ? 'mail-credentials.safe' : 'mail-credentials.enc');
  const keyFile = path.join(dir, 'mail.key');

  const getKey = () => {
    if (fs.existsSync(keyFile)) {
      const k = fs.readFileSync(keyFile);
      if (k.length === 32) return k;
      throw new Error('The mail key file is damaged.');
    }
    const k = randomBytes(32);
    writeAtomic(keyFile, k);
    return k;
  };

  const readAll = () => {
    if (!fs.existsSync(file)) return {};
    const raw = fs.readFileSync(file, 'utf8');
    if (useSafe) return JSON.parse(safeStorage.decryptString(Buffer.from(raw, 'base64')));
    return decryptJson(JSON.parse(raw), getKey());
  };
  const writeAll = (all) => {
    if (useSafe) writeAtomic(file, safeStorage.encryptString(JSON.stringify(all)).toString('base64'));
    else writeAtomic(file, JSON.stringify(encryptJson(all, getKey())));
  };

  return {
    method: useSafe ? 'safeStorage' : 'aes-256-gcm',
    file,
    has: (tenantId) => !!readAll()[tenantId],
    get: (tenantId) => readAll()[tenantId] ?? null,
    save(tenantId, account) {
      const all = readAll();
      all[tenantId] = account;
      writeAll(all);
    },
    remove(tenantId) {
      const all = readAll();
      if (!(tenantId in all)) return false;
      delete all[tenantId];
      writeAll(all);
      return true;
    },
  };
}
