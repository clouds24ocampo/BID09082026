import React, { useState } from "react";
import {
  FileSpreadsheet,
  ExternalLink,
  Mail,
  Download,
  Copy,
  Check,
  Send,
  AlertTriangle,
  ArrowRight,
  Sparkles,
} from "lucide-react";
import type { CreatedDocumentResult } from "../../utils/bidocsAiDocuments";
import { queueOpenPowTarget } from "../../utils/bidocsAiDocuments";
import type { GeneratedCustomerEmail } from "../../utils/bidocsAiCrm";
import { queueOpenCrmTab, sendEmailViaServerRelay } from "../../utils/bidocsAiCrm";
import type { Tenant, User } from "../../types";

export const CreatedPowCard: React.FC<{
  doc: CreatedDocumentResult;
  onNavigateTab: (tab: string) => void;
}> = ({ doc, onNavigateTab }) => {
  const handleOpen = () => {
    queueOpenPowTarget(doc.scope, doc.mode);
    onNavigateTab("pow");
  };

  return (
    <div className="mt-3 rounded-2xl border border-emerald-500/35 bg-emerald-950/25 p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
            <FileSpreadsheet className="w-4 h-4" />
          </div>
          <div>
            <p className="text-xs font-extrabold text-white">{doc.modeLabel} Saved as Draft</p>
            <p className="text-[11px] font-mono text-emerald-300">
              Ref: {doc.refNo} · Tracking: {doc.trackingNumber}
            </p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-[10px] uppercase tracking-wider text-slate-400">Grand Total</p>
          <p className="text-sm font-black font-mono text-emerald-300">
            ₱{doc.grandTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}
          </p>
        </div>
      </div>

      <div className="text-xs text-slate-300 space-y-0.5">
        <p className="font-semibold text-white">{doc.title}</p>
        {doc.customer && <p className="text-slate-400">Client / Procuring Entity: {doc.customer}</p>}
        {doc.summaryLines.map((line, i) => (
          <p key={i} className="text-[11px] text-slate-300">• {line}</p>
        ))}
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        <button
          type="button"
          onClick={handleOpen}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 transition cursor-pointer"
        >
          <span>Open in POW Editor</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

export const GeneratedEmailCard: React.FC<{
  email: GeneratedCustomerEmail;
  tenant: Tenant;
  user: User;
  serverEmailEnabled: boolean;
  onNavigateTab: (tab: string) => void;
}> = ({ email, tenant, user, serverEmailEnabled, onNavigateTab }) => {
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendStatus, setSendStatus] = useState<{ ok: boolean; msg: string } | null>(null);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(`Subject: ${email.subject}\n\n${email.body}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked */
    }
  };

  const handleDownloadEml = () => {
    const blob = new Blob([email.emlContent], { type: "message/rfc822;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = email.emlFilename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleServerSend = async () => {
    setSending(true);
    setSendStatus(null);
    const res = await sendEmailViaServerRelay(tenant, user, email);
    setSending(false);
    setSendStatus({ ok: res.ok, msg: res.message });
  };

  return (
    <div className="mt-3 rounded-2xl border border-cyan-500/35 bg-cyan-950/20 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
            <Mail className="w-4 h-4" />
          </div>
          <div>
            <p className="text-xs font-extrabold text-white">{email.goalLabel}</p>
            <p className="text-[11px] text-cyan-300">
              To: {email.toName} {email.toEmail ? `<${email.toEmail}>` : "(specify email in mail app)"}
            </p>
          </div>
        </div>
        {email.linkedPowRef && (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-slate-900 border border-cyan-500/40 text-cyan-200">
            Aligned: {email.linkedPowRef}
          </span>
        )}
      </div>

      {email.suppressedWarning && (
        <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{email.suppressedWarning}</span>
        </div>
      )}

      <div className="rounded-xl bg-slate-950/85 border border-slate-800 p-3 space-y-2 text-xs">
        <p className="font-bold text-slate-100">Subject: {email.subject}</p>
        <pre className="whitespace-pre-wrap font-sans text-slate-300 leading-relaxed max-h-56 overflow-y-auto">
          {email.body}
        </pre>
      </div>

      {sendStatus && (
        <p
          role="status"
          className={`text-xs px-3 py-2 rounded-xl border ${
            sendStatus.ok
              ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-200"
              : "bg-amber-500/15 border-amber-500/40 text-amber-200"
          }`}
        >
          {sendStatus.msg}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {!email.suppressedWarning && !email.mailtoTooLong && (
          <a
            href={email.mailtoUrl}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-slate-950 bg-cyan-400 hover:bg-cyan-300 transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Open in Mail App</span>
          </a>
        )}
        <button
          type="button"
          onClick={handleDownloadEml}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-700 transition cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Download .eml Draft</span>
        </button>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-700 transition cursor-pointer"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? "Copied" : "Copy Email"}</span>
        </button>
        {serverEmailEnabled && email.toEmail && !email.suppressedWarning && (
          <button
            type="button"
            disabled={sending}
            onClick={handleServerSend}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 transition cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{sending ? "Sending..." : "Send Directly (Server)"}</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            queueOpenCrmTab(email.sendLogId ? "log" : "templates");
            onNavigateTab("crm");
          }}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-cyan-300 bg-slate-900 hover:bg-slate-800 border border-cyan-500/30 transition cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Open in CRM</span>
        </button>
      </div>
    </div>
  );
};
