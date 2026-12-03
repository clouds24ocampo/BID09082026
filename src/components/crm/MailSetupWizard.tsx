import React, { useState } from 'react';
import { CheckCircle2, Copy, Globe2, KeyRound, Plug, Trash2, TriangleAlert, XCircle } from 'lucide-react';
import { PRESETS, ZOHO_REGIONS, presetById, type Endpoint, type Tls } from '../../utils/crmMailProviders';
import { mailApi, type DnsReport, type TestResult } from '../../utils/crmMailClient';
import { getDevice, saveDevice } from '../../utils/crmMailStore';
import { isValidEmail } from '../../utils/crmCore';
import type { CrmCtx } from './crmData';
import { Badge, Errors, Field, Notice, btnCls, cardCls, copyText, inputCls } from './crmUi';

const tone = { ok: 'green', warn: 'amber', fail: 'red' } as const;
const Icon = { ok: CheckCircle2, warn: TriangleAlert, fail: XCircle };
const stateWord = { ok: 'Good', warn: 'Check', fail: 'Fix' };

export const MailSetupWizard: React.FC<{ ctx: CrmCtx; mock: boolean; onChanged: () => void }> = ({ ctx, mock, onChanged }) => {
  const { tenantId } = ctx;
  const dev = getDevice(tenantId);
  const acct = dev.account;
  const [preset, setPreset] = useState(dev.provider || 'zoho');
  const [region, setRegion] = useState(dev.region || 'com');
  const [paid, setPaid] = useState(dev.paid);
  const [address, setAddress] = useState(acct?.address ?? '');
  const [displayName, setDisplayName] = useState(acct?.displayName ?? ctx.actor.name);
  const [username, setUsername] = useState(acct?.username ?? '');
  const [password, setPassword] = useState('');
  const base = presetById(preset, region, paid);
  const [imap, setImap] = useState<Endpoint>(acct?.imap ?? base.imap);
  const [smtp, setSmtp] = useState<Endpoint>(acct?.smtp ?? base.smtp);
  const [test, setTest] = useState<TestResult | null>(null);
  const [dns, setDns] = useState<DnsReport | null>(null);
  const [busy, setBusy] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState('');
  const domain = address.includes('@') ? address.split('@')[1].toLowerCase() : '';

  const applyPreset = (id: string, r = region, p = paid) => {
    const x = presetById(id, r, p);
    setPreset(id); setImap(x.imap); setSmtp(x.smtp); setTest(null);
  };
  const accountInput = () => ({ address: address.trim(), displayName: displayName.trim(), username: username.trim() || address.trim(), password, imap, smtp });
  const check = (needPassword: boolean): string[] => {
    const e: string[] = [];
    if (!isValidEmail(address.trim())) e.push('Enter the full mailbox address, like sales@yourcompany.ph.');
    if (needPassword && !password && !acct) e.push('Enter the mailbox password or app password.');
    if (!imap.host.trim() || !smtp.host.trim()) e.push('Enter the IMAP and SMTP server names (Advanced).');
    return e;
  };

  const runTest = async () => {
    const e = check(true);
    if (e.length) { setErrors(e); return; }
    setErrors([]); setBusy('test'); setTest(null);
    try { setTest(await mailApi.testConnection(tenantId, accountInput())); } catch (x) { setErrors([(x as Error).message]); }
    setBusy('');
  };
  const runDns = async () => {
    if (!domain) { setErrors(['Enter the mailbox address first: the domain is the part after the @.']); return; }
    setErrors([]); setBusy('dns'); setDns(null);
    try { setDns(await mailApi.dnsCheck(domain, base.dns, address.trim())); } catch (x) { setErrors([(x as Error).message]); }
    setBusy('');
  };
  const save = async () => {
    const e = check(true);
    if (e.length) { setErrors(e); return; }
    setErrors([]); setBusy('save');
    try {
      const st = await mailApi.saveAccount(tenantId, accountInput());
      const d = getDevice(tenantId);
      saveDevice(tenantId, { ...d, account: st.account, provider: preset, region, paid, domain, sync: {} });
      setPassword('');
      setSaved(`Saved. The password is stored encrypted on this computer (${st.encryption === 'safeStorage' ? 'Windows/macOS secure storage' : 'AES-256 encrypted file'}) and is never shown again.`);
      onChanged();
    } catch (x) { setErrors([(x as Error).message]); }
    setBusy('');
  };
  const disconnect = async () => {
    if (!window.confirm('Disconnect this mailbox from BiDOCS? Emails already stored in BiDOCS stay. The saved password is deleted.')) return;
    try {
      await mailApi.removeAccount(tenantId);
      const d = getDevice(tenantId);
      saveDevice(tenantId, { ...d, account: undefined, sync: {} });
      setSaved('Disconnected.'); onChanged();
    } catch (x) { setErrors([(x as Error).message]); }
  };

  return (
    <div className="space-y-4">
      {mock && <Notice tone="warn">Test mode: this bridge uses a pretend mailbox (password <b>mock-ok</b>). Nothing is sent or received over the internet.</Notice>}
      <section className={`${cardCls} p-3 space-y-3`} aria-label="Step 1: provider">
        <h3 className="text-sm font-black text-white">1. Where is your company mailbox?</h3>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Mail provider">
            <select className={inputCls} value={preset} onChange={(e) => applyPreset(e.target.value)}>
              {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </Field>
          {preset === 'zoho' && (
            <Field label="Zoho data centre (region of your Zoho account)" hint={ZOHO_REGIONS.find((r) => r.id === region)?.verified ? undefined : 'Hosts for this region follow Zoho\'s naming but are not confirmed in the pages we could read. Check Zoho Mail > Settings > Mail Accounts > your address > IMAP / SMTP.'}>
              <select className={inputCls} value={region} onChange={(e) => { setRegion(e.target.value); applyPreset('zoho', e.target.value, paid); }}>
                {ZOHO_REGIONS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
            </Field>
          )}
        </div>
        {preset === 'zoho' && (
          <label className="flex items-center gap-2 text-xs text-slate-200"><input type="checkbox" checked={paid} onChange={(e) => { setPaid(e.target.checked); applyPreset('zoho', region, e.target.checked); }} /> Paid organisation mailbox on my own domain (uses the "pro" servers)</label>
        )}
        <Notice tone={preset === 'zoho' ? 'warn' : 'info'}>{base.planNote}</Notice>
        {!base.verified && preset !== 'zoho' && <p className="text-[11px] text-slate-500">These server settings are the provider's usual ones but were not checked against its help pages while building BiDOCS. If the test fails, copy the exact values from your provider.</p>}
      </section>

      <section className={`${cardCls} p-3 space-y-3`} aria-label="Step 2: mailbox">
        <h3 className="text-sm font-black text-white flex items-center gap-2"><KeyRound className="w-4 h-4 text-cyan-400" /> 2. Mailbox and password</h3>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Mailbox address *"><input type="email" className={inputCls} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="sales@yourcompany.ph" autoComplete="off" /></Field>
          <Field label="Name shown to recipients"><input className={inputCls} value={displayName} onChange={(e) => setDisplayName(e.target.value)} /></Field>
          <Field label={acct ? 'Password or app password (leave empty to keep the saved one)' : 'Password or app password *'} hint={base.appPasswordNote}>
            <input type="password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
          </Field>
          <div className="text-[11px] text-slate-400 self-end">The password goes to the mail bridge on this computer once, is stored encrypted, and is never shown or saved in the browser.</div>
        </div>
        <details className="rounded-lg border border-slate-800 p-2">
          <summary className="text-xs font-semibold text-cyan-300 cursor-pointer">Advanced: server names and ports</summary>
          <div className="grid sm:grid-cols-2 gap-3 pt-3">
            {([['IMAP (receive)', imap, setImap, 993, 'ssl'], ['SMTP (send)', smtp, setSmtp, 465, 'ssl']] as const).map(([label, ep, set]) => (
              <fieldset key={label} className="grid grid-cols-[1fr_5rem] gap-2">
                <legend className="text-xs font-bold text-slate-300 mb-1">{label}</legend>
                <Field label="Server"><input className={inputCls} value={ep.host} onChange={(e) => set({ ...ep, host: e.target.value })} /></Field>
                <Field label="Port"><input inputMode="numeric" className={inputCls} value={ep.port} onChange={(e) => set({ ...ep, port: Number(e.target.value) || 0 })} /></Field>
                <Field label="Encryption" className="col-span-2"><select className={inputCls} value={ep.tls} onChange={(e) => set({ ...ep, tls: e.target.value as Tls })}><option value="ssl">SSL/TLS</option><option value="starttls">STARTTLS</option></select></Field>
              </fieldset>
            ))}
            <Field label="Login name (only if different from the address)"><input className={inputCls} value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
          </div>
        </details>
      </section>

      <section className={`${cardCls} p-3 space-y-3`} aria-label="Step 3: test">
        <h3 className="text-sm font-black text-white flex items-center gap-2"><Plug className="w-4 h-4 text-cyan-400" /> 3. Test the connection</h3>
        <button className={btnCls.primary} disabled={!!busy} onClick={runTest}>{busy === 'test' ? 'Testing...' : 'Test connection'}</button>
        {test && (
          <ul className="space-y-1.5" aria-label="Connection test result">
            {([['Receiving (IMAP)', test.imap], ['Sending (SMTP)', test.smtp]] as const).map(([l, r]) => (
              <li key={l} className={`flex gap-2 text-xs rounded-lg border p-2 ${r.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100' : 'border-red-500/40 bg-red-500/10 text-red-200'}`}>
                {r.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <XCircle className="w-4 h-4 shrink-0" />}<span><b>{l}:</b> {r.ok ? 'works' : r.error}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={`${cardCls} p-3 space-y-3`} aria-label="Step 4: DNS">
        <h3 className="text-sm font-black text-white flex items-center gap-2"><Globe2 className="w-4 h-4 text-cyan-400" /> 4. Is your domain ready? (DNS check)</h3>
        <p className="text-xs text-slate-400">Checks the records at your domain {domain ? <b>{domain}</b> : ''} for {base.dns.providerName}. These are changed where you manage the domain (your registrar), not in BiDOCS.</p>
        <button className={btnCls.ghost} disabled={!!busy} onClick={runDns}>{busy === 'dns' ? 'Checking...' : 'Check my domain'}</button>
        {dns?.error && <Notice tone="warn">{dns.error}</Notice>}
        {dns && !dns.error && (
          <ul className="space-y-2" aria-label="DNS checklist">
            {dns.items.map((it) => { const I = Icon[it.status]; return (
              <li key={it.id} className="rounded-lg border border-slate-800 bg-slate-950 p-2.5 space-y-1">
                <div className="flex items-center gap-2 text-xs"><I className={`w-4 h-4 ${it.status === 'ok' ? 'text-emerald-400' : it.status === 'warn' ? 'text-amber-400' : 'text-red-400'}`} /><b className="text-white">{it.label}</b><Badge tone={tone[it.status]}>{stateWord[it.status]}</Badge></div>
                <p className="text-[11px] text-slate-400 break-all">Found: {it.found}</p>
                <p className="text-xs text-slate-200">{it.advice}</p>
                {it.add && (<div className="flex items-start gap-2"><pre className="flex-1 min-w-0 text-[11px] text-cyan-200 bg-slate-900 rounded p-2 whitespace-pre-wrap break-all">{it.add}</pre><button className={btnCls.icon} aria-label={`Copy ${it.label} record`} onClick={() => copyText(it.add)}><Copy className="w-4 h-4" /></button></div>)}
              </li>); })}
          </ul>
        )}
      </section>

      <Errors errors={errors} />
      {saved && <Notice>{saved}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button className={btnCls.primary} disabled={!!busy} onClick={save}>{busy === 'save' ? 'Saving...' : acct ? 'Save changes' : 'Save and connect'}</button>
        {acct && <button className={btnCls.danger} onClick={disconnect}><Trash2 className="w-4 h-4" /> Disconnect mailbox</button>}
      </div>
    </div>
  );
};
