import React, { useEffect, useState } from "react";
import { Bot, X, Send, Sparkles, ShieldCheck, ArrowRight, Lock } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import {
  fetchServerAiCapabilities,
  runBiDocsAiCommand,
  type AiResponse,
} from "../../utils/bidocsAiEngine";
import { queueOpenPowTarget } from "../../utils/bidocsAiDocuments";
import { queueOpenCrmTab } from "../../utils/bidocsAiCrm";
import { CreatedPowCard, GeneratedEmailCard } from "./AiResultCards";

interface CopilotProps {
  open: boolean;
  onClose: () => void;
  onNavigateTab: (tab: string) => void;
}

interface Entry {
  id: string;
  role: "user" | "assistant";
  text: string;
  response?: AiResponse;
}

export const BiDocsAiCopilot: React.FC<CopilotProps> = ({ open, onClose, onNavigateTab }) => {
  const { currentTenant, currentUser, users } = useAuth();
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [caps, setCaps] = useState({ aiEnabled: false, emailEnabled: false });
  const [entries, setEntries] = useState<Entry[]>([
    {
      id: "init",
      role: "assistant",
      text: "BiDOCS AI Copilot ready (Zero-Leak Local Engine). Ask me to create a POW / Quotation / Invoice / DR, draft a customer lead-gen or alignment email, or check system & security status.",
    },
  ]);

  useEffect(() => {
    if (!open) return;
    void fetchServerAiCapabilities().then((c) =>
      setCaps({ aiEnabled: c.aiEnabled, emailEnabled: c.emailEnabled }),
    );
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !currentTenant || !currentUser) return null;

  const submit = async (override?: string) => {
    const text = (override ?? input).trim();
    if (!text || busy) return;
    setInput("");
    setEntries((prev) => [...prev, { id: `u-${Date.now()}`, role: "user", text }]);
    setBusy(true);
    try {
      const res = await runBiDocsAiCommand(text, {
        tenant: currentTenant,
        user: currentUser,
        tenantUsers: users,
        allowServerLlm: caps.aiEnabled,
      });
      setEntries((prev) => [...prev, { id: res.id, role: "assistant", text: res.text, response: res }]);
    } finally {
      setBusy(false);
    }
  };

  const navigateAndClose = (tab: string) => {
    onNavigateTab(tab);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-xs">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-label="BiDOCS AI Copilot"
        className="relative z-10 w-full max-w-lg h-full bg-slate-950 border-l border-cyan-500/35 shadow-2xl flex flex-col"
      >
        <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-2 bg-linear-to-r from-slate-900 to-cyan-950/50">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
              <Bot className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-black text-white flex items-center gap-1.5">
                <span>BiDOCS AI Copilot</span>
                <Lock className="w-3 h-3 text-emerald-400" />
              </h2>
              <p className="text-[10px] text-slate-400">
                Create POWs, Email Customers &amp; Monitor Security
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => navigateAndClose("ai-commander")}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 cursor-pointer"
            >
              Full Command Center
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close BiDOCS AI Copilot"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-4 py-2.5 border-b border-slate-800/80 flex flex-wrap gap-1.5 bg-slate-900/40">
          {[
            { label: "Verify Security", cmd: "Check security and verify audit chain" },
            { label: "System Status", cmd: "Show full system status" },
            {
              label: "Lead-Gen Email",
              cmd: "Draft lead generation email to Procurement Officer about Upcoming Projects",
            },
          ].map((q) => (
            <button
              key={q.label}
              type="button"
              onClick={() => void submit(q.cmd)}
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-900 hover:bg-slate-800 text-cyan-200 border border-slate-700 cursor-pointer"
            >
              <Sparkles className="w-3 h-3 inline mr-1 text-cyan-400" />
              {q.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {entries.map((e) => (
            <div key={e.id} className={`flex ${e.role === "user" ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[94%] rounded-2xl p-3 text-xs leading-relaxed ${
                  e.role === "user"
                    ? "bg-cyan-600/25 border border-cyan-500/40 text-white"
                    : "bg-slate-900 border border-slate-800 text-slate-200"
                }`}
              >
                <div className="whitespace-pre-wrap">{e.text}</div>

                {e.response?.createdDocument && (
                  <CreatedPowCard
                    doc={e.response.createdDocument}
                    onNavigateTab={navigateAndClose}
                  />
                )}

                {e.response?.generatedEmail && (
                  <GeneratedEmailCard
                    email={e.response.generatedEmail}
                    tenant={currentTenant}
                    user={currentUser}
                    serverEmailEnabled={caps.emailEnabled}
                    onNavigateTab={navigateAndClose}
                  />
                )}

                {e.response?.actions && e.response.actions.length > 0 && !e.response.createdDocument && !e.response.generatedEmail && (
                  <div className="flex flex-wrap gap-1.5 mt-2.5">
                    {e.response.actions.map((a, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          if (a.powScope) queueOpenPowTarget(a.powScope.scope, a.powScope.mode);
                          if (a.crmSection) queueOpenCrmTab(a.crmSection);
                          navigateAndClose(a.targetTab);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 cursor-pointer"
                      >
                        <span>{a.label}</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className="p-3 border-t border-slate-800 bg-slate-900/70 flex gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Command BiDOCS AI..."
            className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-950 bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{busy ? "..." : "Run"}</span>
          </button>
        </form>

        <div className="px-4 py-1.5 border-t border-slate-900 bg-slate-950 text-[10px] text-slate-500 flex items-center justify-between">
          <span className="inline-flex items-center gap-1">
            <ShieldCheck className="w-3 h-3 text-emerald-400" /> RBAC &amp; Audit Trail enforced
          </span>
          <span>Esc to close</span>
        </div>
      </aside>
    </div>
  );
};
