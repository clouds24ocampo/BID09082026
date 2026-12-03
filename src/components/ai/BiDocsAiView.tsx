import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot,
  ShieldCheck,
  FileSpreadsheet,
  Mail,
  Activity,
  Send,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Lock,
  Sparkles,
  Plus,
  Trash2,
  ArrowRight,
  Cpu,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { hasActionPermission, hasTabAccess } from "../../types";
import {
  collectSystemMonitorReport,
  type SystemMonitorReport,
} from "../../utils/bidocsSystemMonitor";
import {
  fetchServerAiCapabilities,
  runBiDocsAiCommand,
  type AiResponse,
} from "../../utils/bidocsAiEngine";
import {
  createDocumentFromAiSpec,
  queueOpenPowTarget,
  type CreatedDocumentResult,
  type ParsedLineItem,
} from "../../utils/bidocsAiDocuments";
import {
  draftAndSaveCustomerEmail,
  EMAIL_GOAL_LABEL,
  queueOpenCrmTab,
  type CustomerEmailGoal,
  type GeneratedCustomerEmail,
} from "../../utils/bidocsAiCrm";
import { listSavedPows, type PowDocumentMode } from "../../utils/powRegistry";
import { listRecords as listCrmRecords } from "../../utils/crmStore";
import { formatPesos } from "../../utils/ledgerMoney";
import type { ExcludableLine, PowCategory } from "../../utils/powPricing";
import { CreatedPowCard, GeneratedEmailCard } from "./AiResultCards";

interface ChatEntry {
  id: string;
  role: "user" | "assistant";
  text: string;
  response?: AiResponse;
}

const QUICK_COMMANDS = [
  {
    label: "Check Security & Audit Chain",
    prompt: "Check security and verify audit chain",
  },
  {
    label: "Whole-System Status Report",
    prompt: "Show full system status and priority alerts",
  },
  {
    label: "Sample Infra POW",
    prompt:
      "Create a POW for DPWH Region III - Road & Drainage Rehab, ABC 1,500,000, 45 days, Infra: 400 bags Portland Cement @ 280, 90 cu.m Washed Sand @ 1200, 180 pcs 12mm Deformed Bar @ 265, labor 35%",
  },
  {
    label: "Sample IT Quotation (5% Discount)",
    prompt:
      "Create a Quotation for DepEd Cavite - Supply of Office IT Equipment: 15 units Business Laptop @ 42000, 4 units Multifunction Printer @ 18500, 5% discount",
  },
  {
    label: "Draft Customer Lead-Gen Email",
    prompt:
      "Draft lead generation email to Procurement Officer at Prospective Client about Upcoming Infrastructure & Supply Projects",
  },
];

export const BiDocsAiView: React.FC<{ onNavigateTab?: (tab: string) => void }> = ({
  onNavigateTab = () => undefined,
}) => {
  const { currentTenant, currentUser, users } = useAuth();
  const [subTab, setSubTab] = useState<"chat" | "pow" | "email" | "monitor">("chat");
  const [report, setReport] = useState<SystemMonitorReport | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [caps, setCaps] = useState<{
    aiEnabled: boolean;
    aiProvider: string | null;
    emailEnabled: boolean;
    emailProvider: string | null;
  }>({ aiEnabled: false, aiProvider: null, emailEnabled: false, emailProvider: null });

  // ── Chat state ──
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<ChatEntry[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "BiDOCS AI is online in Zero-Leak Local Mode. Command me to create a Program of Work / Quotation / Invoice / Delivery Receipt, draft customer lead-generation or alignment emails, or audit the whole system & security posture.",
    },
  ]);

  // ── Guided POW / Document Builder state ──
  const [docMode, setDocMode] = useState<PowDocumentMode>("POW");
  const [sourceScopeRef, setSourceScopeRef] = useState("");
  const [entityName, setEntityName] = useState("");
  const [projectTitle, setProjectTitle] = useState("");
  const [location, setLocation] = useState("");
  const [durationDays, setDurationDays] = useState("30");
  const [category, setCategory] = useState<PowCategory>("GOODS");
  const [abcMode, setAbcMode] = useState<"pow" | "manual">("pow");
  const [manualAbc, setManualAbc] = useState("");
  const [laborEnabled, setLaborEnabled] = useState(false);
  const [laborPct, setLaborPct] = useState("35");
  const [discountType, setDiscountType] = useState<"percent" | "amount">("percent");
  const [discountValue, setDiscountValue] = useState("0");
  const [vatable, setVatable] = useState(true);
  const [mcitOn, setMcitOn] = useState(true);
  const [excludedTaxes, setExcludedTaxes] = useState<ExcludableLine[]>([]);
  const [items, setItems] = useState<ParsedLineItem[]>([
    { description: "", quantity: 1, unit: "unit", unitPrice: 0 },
  ]);
  const [powCreated, setPowCreated] = useState<CreatedDocumentResult | null>(null);
  const [powError, setPowError] = useState<string | null>(null);

  // ── Customer Email & Lead Studio state ──
  const [emailGoal, setEmailGoal] = useState<CustomerEmailGoal>("lead_generation");
  const [recipientName, setRecipientName] = useState("");
  const [recipientEmail, setRecipientEmail] = useState("");
  const [orgName, setOrgName] = useState("");
  const [emailTopic, setEmailTopic] = useState("");
  const [linkedPowRef, setLinkedPowRef] = useState("");
  const [customNote, setCustomNote] = useState("");
  const [saveTemplate, setSaveTemplate] = useState(true);
  const [queueSendLog, setQueueSendLog] = useState(true);
  const [emailResult, setEmailResult] = useState<GeneratedCustomerEmail | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);

  const canCreatePow = Boolean(
    currentUser && hasTabAccess(currentUser, "pow") && hasActionPermission(currentUser, "canCreateDocuments"),
  );
  const canCrm = Boolean(currentUser && hasTabAccess(currentUser, "crm"));

  const savedPows = useMemo(
    () => (currentTenant ? listSavedPows(currentTenant.id).filter((p) => p.mode === "POW" || p.mode === "QUOTATION") : []),
    [currentTenant, powCreated, subTab],
  );
  const crmContacts = useMemo(
    () => (currentTenant && canCrm ? listCrmRecords(currentTenant.id, "contact").filter((c) => !c.archived) : []),
    [currentTenant, canCrm, emailResult, subTab],
  );

  const refreshMonitor = useCallback(async () => {
    if (!currentTenant || !currentUser) return;
    setRefreshing(true);
    try {
      const r = await collectSystemMonitorReport(currentTenant, currentUser, users);
      setReport(r);
    } finally {
      setRefreshing(false);
    }
  }, [currentTenant, currentUser, users]);

  useEffect(() => {
    void refreshMonitor();
    void fetchServerAiCapabilities().then(setCaps);
  }, [refreshMonitor]);

  const handleSendCommand = async (override?: string) => {
    if (!currentTenant || !currentUser || busy) return;
    const text = (override ?? input).trim();
    if (!text) return;
    setInput("");
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: "user", text }]);
    setBusy(true);
    try {
      const res = await runBiDocsAiCommand(text, {
        tenant: currentTenant,
        user: currentUser,
        tenantUsers: users,
        allowServerLlm: caps.aiEnabled,
      });
      setMessages((prev) => [...prev, { id: res.id, role: "assistant", text: res.text, response: res }]);
      if (res.monitorReport) setReport(res.monitorReport);
      else if (res.createdDocument || res.generatedEmail) void refreshMonitor();
    } finally {
      setBusy(false);
    }
  };

  const handleBuildPow = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentTenant || !currentUser) return;
    setPowError(null);
    setPowCreated(null);

    const validItems = items.filter((it) => it.description.trim() && it.unitPrice > 0 && it.quantity > 0);
    const res = createDocumentFromAiSpec(currentTenant, currentUser, {
      mode: docMode,
      sourceRefOrTracking:
        (docMode === "INVOICE" || docMode === "DELIVERY_RECEIPT") && sourceScopeRef ? sourceScopeRef : undefined,
      procuringEntity: entityName.trim(),
      projectTitle: projectTitle.trim(),
      location: location.trim(),
      durationDays: durationDays.trim(),
      category,
      abcMode,
      manualAbc: abcMode === "manual" ? Number(manualAbc) || 0 : undefined,
      refLetters: 3,
      items: validItems,
      labor: laborEnabled ? { enabled: true, percentage: Number(laborPct) || 35 } : undefined,
      discount:
        Number(discountValue) > 0 ? { type: discountType, value: Number(discountValue) || 0 } : undefined,
      vatable,
      mcitOn,
      excludedTaxes,
    });

    if (!res.ok) {
      setPowError(res.error);
      return;
    }
    setPowCreated(res);
    void refreshMonitor();
  };

  const handleGenerateEmail = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentTenant || !currentUser) return;
    setEmailError(null);
    setEmailResult(null);

    const res = draftAndSaveCustomerEmail(currentTenant, currentUser, {
      goal: emailGoal,
      recipientName: recipientName.trim() || undefined,
      recipientEmail: recipientEmail.trim() || undefined,
      organizationName: orgName.trim() || undefined,
      projectOrTopic: emailTopic.trim() || undefined,
      powRefOrTracking: linkedPowRef || undefined,
      customNote: customNote.trim() || undefined,
      saveAsTemplate: saveTemplate,
      queueInSendLog: queueSendLog,
      addContactIfMissing: Boolean(recipientEmail.trim()),
    });

    if (!res.ok) {
      setEmailError(res.error);
      return;
    }
    setEmailResult(res);
    void refreshMonitor();
  };

  const toggleExcludedTax = (t: ExcludableLine) => {
    setExcludedTaxes((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));
  };

  if (!currentTenant || !currentUser) return null;

  const scoreTone =
    (report?.overallScore ?? 100) >= 85
      ? "text-emerald-400 border-emerald-500/40 bg-emerald-500/10"
      : (report?.overallScore ?? 100) >= 65
        ? "text-amber-300 border-amber-500/40 bg-amber-500/10"
        : "text-rose-300 border-rose-500/40 bg-rose-500/10";

  return (
    <div className="space-y-5 animate-fadeIn max-w-7xl mx-auto w-full min-w-0">
      {/* Header Banner */}
      <div className="rounded-2xl border border-cyan-500/35 bg-linear-to-r from-slate-900 via-cyan-950/50 to-indigo-950/60 p-5 shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="p-3 rounded-2xl bg-cyan-500/20 border border-cyan-400/40 text-cyan-300 shadow-lg">
              <Bot className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                  BiDOCS AI Commander
                </h1>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 border border-emerald-500/40 text-emerald-300">
                  <Lock className="w-3 h-3" />
                  {caps.aiEnabled ? `ZERO-LEAK + ${caps.aiProvider?.toUpperCase()} PROXY` : "ZERO-LEAK LOCAL ENGINE"}
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                Creates Programs of Work, Quotations, Invoices &amp; DRs on command, drafts customer lead-generation &amp; alignment emails, and monitors whole-system security live.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {report && (
              <div className={`px-3.5 py-2 rounded-xl border text-center ${scoreTone}`}>
                <p className="text-[10px] uppercase tracking-wider font-mono opacity-80">System &amp; Security</p>
                <p className="text-lg font-black font-mono leading-tight">{report.overallScore}/100</p>
              </div>
            )}
            <button
              type="button"
              onClick={() => void refreshMonitor()}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 cursor-pointer transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${refreshing ? "animate-spin" : ""}`} />
              <span>Scan System</span>
            </button>
          </div>
        </div>

        {/* Sub-navigation */}
        <div className="flex flex-wrap gap-2 mt-4 pt-4 border-t border-slate-800/80" role="tablist" aria-label="BiDOCS AI modes">
          {[
            { id: "chat", label: "Command Console", icon: Cpu },
            { id: "pow", label: "POW & Document Creator", icon: FileSpreadsheet },
            { id: "email", label: "Customer Email & Lead Studio", icon: Mail },
            { id: "monitor", label: `Live System & Security (${report?.alerts.length ?? 0} alerts)`, icon: ShieldCheck },
          ].map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(t.id as typeof subTab)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  active
                    ? "bg-cyan-500/20 border-cyan-400/60 text-white shadow-md"
                    : "bg-slate-950/60 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700"
                }`}
              >
                <Icon className="w-4 h-4 text-cyan-400" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ─────────────────────── TAB 1: AI COMMAND CONSOLE ─────────────────────── */}
      {subTab === "chat" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 flex flex-col rounded-2xl border border-slate-800 bg-slate-950/85 overflow-hidden shadow-xl">
            <div className="p-4 border-b border-slate-800/80 flex flex-wrap gap-1.5">
              {QUICK_COMMANDS.map((q) => (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => void handleSendCommand(q.prompt)}
                  disabled={busy}
                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-900 hover:bg-slate-800 text-cyan-200 border border-slate-700/80 hover:border-cyan-500/50 transition cursor-pointer"
                >
                  <Sparkles className="w-3 h-3 inline mr-1 text-cyan-400" />
                  {q.label}
                </button>
              ))}
            </div>

            <div className="flex-1 p-4 space-y-4 overflow-y-auto max-h-[540px] min-h-[340px]">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[92%] rounded-2xl p-3.5 text-xs leading-relaxed ${
                      m.role === "user"
                        ? "bg-cyan-600/25 border border-cyan-500/40 text-white"
                        : "bg-slate-900/90 border border-slate-800 text-slate-200"
                    }`}
                  >
                    <div className="whitespace-pre-wrap">{m.text}</div>

                    {m.response?.createdDocument && (
                      <CreatedPowCard
                        doc={m.response.createdDocument}
                        onNavigateTab={onNavigateTab}
                      />
                    )}

                    {m.response?.generatedEmail && (
                      <GeneratedEmailCard
                        email={m.response.generatedEmail}
                        tenant={currentTenant}
                        user={currentUser}
                        serverEmailEnabled={caps.emailEnabled}
                        onNavigateTab={onNavigateTab}
                      />
                    )}

                    {m.response?.actions && m.response.actions.length > 0 && !m.response.createdDocument && !m.response.generatedEmail && (
                      <div className="flex flex-wrap gap-2 mt-3">
                        {m.response.actions.map((act, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              if (act.powScope) queueOpenPowTarget(act.powScope.scope, act.powScope.mode);
                              if (act.crmSection) queueOpenCrmTab(act.crmSection);
                              onNavigateTab(act.targetTab);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 cursor-pointer transition"
                          >
                            <span>{act.label}</span>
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
                void handleSendCommand();
              }}
              className="p-3.5 border-t border-slate-800 bg-slate-900/60 flex gap-2"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder='Command BiDOCS AI (e.g. "Create a POW for DPWH - Road Rehab: 500 bags Cement @ 280, labor 35%")'
                className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
              />
              <button
                type="submit"
                disabled={busy || !input.trim()}
                className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-950 bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer transition"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{busy ? "Working..." : "Execute"}</span>
              </button>
            </form>
          </div>

          {/* Side Live Telemetry Card */}
          <div className="lg:col-span-4 space-y-4">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>Security Posture</span>
                </h2>
                <span className="text-xs font-mono font-black text-emerald-400">
                  {report?.security.score ?? 100}/100
                </span>
              </div>
              <div className="space-y-2 text-[11px]">
                {(report?.security.controls || []).map((c, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-start gap-2"
                  >
                    {c.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="font-bold text-slate-200">{c.label}</p>
                      <p className="text-slate-400">{c.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {report && report.alerts.length > 0 && (
              <div className="rounded-2xl border border-amber-500/30 bg-slate-900/80 p-4 space-y-2.5">
                <h2 className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-2">
                  <Activity className="w-4 h-4" />
                  <span>Live Alerts ({report.alerts.length})</span>
                </h2>
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {report.alerts.slice(0, 5).map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => onNavigateTab(a.targetTab)}
                      className="w-full text-left p-2.5 rounded-xl bg-slate-950/75 border border-slate-800 hover:border-cyan-500/40 transition cursor-pointer"
                    >
                      <p className="text-[11px] font-bold text-white">{a.title}</p>
                      <p className="text-[10px] text-slate-400 mt-0.5">{a.detail}</p>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─────────────────────── TAB 2: POW & DOCUMENT CREATOR ─────────────────────── */}
      {subTab === "pow" && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/85 p-5 space-y-5 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-black text-white flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
                <span>AI Program of Work, Quotation, Invoice &amp; Delivery Receipt Creator</span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Generates centavo-exact BiDOCS records with auto Procuring Entity Ref No., Tracking ID, optional discounts &amp; tax removals, and full Audit Trail logging.
              </p>
            </div>
          </div>

          {!canCreatePow ? (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs">
              Your account role does not have permission to create POW / Quotation / Invoice / DR documents.
            </div>
          ) : (
            <form onSubmit={handleBuildPow} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="block text-xs text-slate-300 space-y-1">
                  <span className="font-bold">Document Type</span>
                  <select
                    value={docMode}
                    onChange={(e) => setDocMode(e.target.value as PowDocumentMode)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                  >
                    <option value="POW">Program of Work (POW)</option>
                    <option value="QUOTATION">Project Quotation</option>
                    <option value="INVOICE">Sales / Service Invoice</option>
                    <option value="DELIVERY_RECEIPT">Delivery Receipt (DR)</option>
                  </select>
                </label>

                {(docMode === "INVOICE" || docMode === "DELIVERY_RECEIPT") && savedPows.length > 0 && (
                  <label className="block text-xs text-slate-300 space-y-1">
                    <span className="font-bold">Copy from Existing POW / Quotation (Optional)</span>
                    <select
                      value={sourceScopeRef}
                      onChange={(e) => setSourceScopeRef(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                    >
                      <option value="">-- Create Directly --</option>
                      {savedPows.map((p) => (
                        <option key={p.scope} value={p.refNo || p.trackingNumber || p.scope}>
                          {p.refNo} — {p.title}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="block text-xs text-slate-300 space-y-1">
                  <span className="font-bold">Procuring Entity / Customer Name</span>
                  <input
                    type="text"
                    value={entityName}
                    onChange={(e) => setEntityName(e.target.value)}
                    placeholder="e.g. DPWH Region III / DepEd Cavite"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                  />
                </label>

                <label className="block text-xs text-slate-300 space-y-1">
                  <span className="font-bold">Project Title / Description</span>
                  <input
                    type="text"
                    value={projectTitle}
                    onChange={(e) => setProjectTitle(e.target.value)}
                    placeholder="e.g. Supply & Installation of CCTV System"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                  />
                </label>
              </div>

              {(docMode === "POW" || docMode === "QUOTATION") && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <label className="block text-xs text-slate-300 space-y-1">
                    <span className="font-bold">Category</span>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value as PowCategory)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                    >
                      <option value="GOODS">Goods &amp; Supply (1% EW.Tax)</option>
                      <option value="INFRA">Infrastructure / Civil Works (2% EW.Tax)</option>
                    </select>
                  </label>

                  <label className="block text-xs text-slate-300 space-y-1">
                    <span className="font-bold">ABC Mode</span>
                    <select
                      value={abcMode}
                      onChange={(e) => setAbcMode(e.target.value as "pow" | "manual")}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                    >
                      <option value="pow">Auto (Total of POW)</option>
                      <option value="manual">Manual ABC Input</option>
                    </select>
                  </label>

                  {abcMode === "manual" && (
                    <label className="block text-xs text-slate-300 space-y-1">
                      <span className="font-bold">Manual ABC Amount (PHP)</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={manualAbc}
                        onChange={(e) => setManualAbc(e.target.value)}
                        placeholder="2500000"
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs font-mono"
                      />
                    </label>
                  )}

                  <label className="block text-xs text-slate-300 space-y-1">
                    <span className="font-bold">Location / Delivery Site</span>
                    <input
                      type="text"
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="City / Province"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                    />
                  </label>

                  <label className="block text-xs text-slate-300 space-y-1">
                    <span className="font-bold">Duration (Calendar Days)</span>
                    <input
                      type="number"
                      min="1"
                      value={durationDays}
                      onChange={(e) => setDurationDays(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs font-mono"
                    />
                  </label>
                </div>
              )}

              {/* Discounts, Labor & Optional Tax Removals */}
              <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <div className="flex items-center gap-2">
                    <select
                      value={discountType}
                      onChange={(e) => setDiscountType(e.target.value as "percent" | "amount")}
                      className="px-2.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs"
                    >
                      <option value="percent">Discount (%)</option>
                      <option value="amount">Discount (PHP)</option>
                    </select>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={discountValue}
                      onChange={(e) => setDiscountValue(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs font-mono"
                    />
                  </div>

                  {(docMode === "POW" || docMode === "QUOTATION") && (
                    <div className="flex items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-200 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={laborEnabled}
                          onChange={(e) => setLaborEnabled(e.target.checked)}
                        />
                        <span>Add Labor %</span>
                      </label>
                      {laborEnabled && (
                        <input
                          type="number"
                          min="1"
                          max="100"
                          value={laborPct}
                          onChange={(e) => setLaborPct(e.target.value)}
                          className="w-20 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white text-xs font-mono"
                        />
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-3 text-xs text-slate-300">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={vatable} onChange={(e) => setVatable(e.target.checked)} />
                      <span>12% VAT</span>
                    </label>
                    {(docMode === "POW" || docMode === "QUOTATION") && (
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="checkbox" checked={mcitOn} onChange={(e) => setMcitOn(e.target.checked)} />
                        <span>2% MCIT</span>
                      </label>
                    )}
                  </div>
                </div>

                {(docMode === "POW" || docMode === "QUOTATION") && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80 text-[11px]">
                    <span className="text-slate-400 font-semibold">Click to remove specific taxes / add-ons:</span>
                    {(["ocm", "wTax", "ewTax", "retention", "markup", "warranty", "delivery"] as ExcludableLine[]).map(
                      (t) => {
                        const removed = excludedTaxes.includes(t);
                        return (
                          <button
                            key={t}
                            type="button"
                            onClick={() => toggleExcludedTax(t)}
                            className={`px-2 py-1 rounded-lg border font-mono cursor-pointer transition ${
                              removed
                                ? "bg-rose-500/20 border-rose-500/50 text-rose-200 line-through"
                                : "bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500"
                            }`}
                          >
                            {t}
                          </button>
                        );
                      },
                    )}
                  </div>
                )}
              </div>

              {/* Line Items Table */}
              {!sourceScopeRef && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-200">Deliverables / Materials Line Items</span>
                    <button
                      type="button"
                      onClick={() =>
                        setItems((prev) => [...prev, { description: "", quantity: 1, unit: "unit", unitPrice: 0 }])
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 text-xs font-semibold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Row
                    </button>
                  </div>
                  <div className="space-y-2">
                    {items.map((it, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <input
                          type="text"
                          value={it.description}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, description: e.target.value } : row)),
                            )
                          }
                          placeholder="Item description (e.g. Portland Cement / Business Laptop)"
                          className="col-span-5 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                        />
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          value={it.quantity}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, quantity: Number(e.target.value) || 0 } : row)),
                            )
                          }
                          placeholder="Qty"
                          className="col-span-2 px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white font-mono"
                        />
                        <input
                          type="text"
                          value={it.unit}
                          onChange={(e) =>
                            setItems((prev) => prev.map((row, i) => (i === idx ? { ...row, unit: e.target.value } : row)))
                          }
                          placeholder="Unit"
                          className="col-span-2 px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                        />
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={it.unitPrice || ""}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, unitPrice: Number(e.target.value) || 0 } : row)),
                            )
                          }
                          placeholder="Unit Cost (₱)"
                          className="col-span-2 px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white font-mono"
                        />
                        <button
                          type="button"
                          onClick={() => setItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))}
                          className="col-span-1 p-2 rounded-xl text-rose-400 hover:bg-rose-500/15 flex justify-center cursor-pointer"
                          aria-label="Remove item row"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {powError && (
                <p role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl p-3">
                  {powError}
                </p>
              )}

              <button
                type="submit"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-black text-slate-950 bg-emerald-400 hover:bg-emerald-300 transition cursor-pointer shadow-lg"
              >
                <Sparkles className="w-4 h-4" />
                <span>Generate &amp; Save Document</span>
              </button>

              {powCreated && <CreatedPowCard doc={powCreated} onNavigateTab={onNavigateTab} />}
            </form>
          )}
        </div>
      )}

      {/* ─────────────────────── TAB 3: CUSTOMER EMAIL & LEAD STUDIO ─────────────────────── */}
      {subTab === "email" && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/85 p-5 space-y-5 shadow-xl">
          <div>
            <h2 className="text-base font-black text-white flex items-center gap-2">
              <Mail className="w-5 h-5 text-cyan-400" />
              <span>AI Customer Email, Lead Generation &amp; Proposal Alignment Studio</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Crafts professional B2B &amp; government procurement emails using your real company credentials (PhilGEPS/PCAB/TIN) and saved POWs/Quotations, saves directly to BiDOCS CRM, and enforces RA 10173 suppression rules.
            </p>
          </div>

          {!canCrm ? (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs">
              Your account role does not have access to CRM &amp; Email.
            </div>
          ) : (
            <form onSubmit={handleGenerateEmail} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <label className="block text-xs text-slate-300 space-y-1">
                  <span className="font-bold">Email Strategy / Goal</span>
                  <select
                    value={emailGoal}
                    onChange={(e) => setEmailGoal(e.target.value as CustomerEmailGoal)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                  >
                    {(Object.keys(EMAIL_GOAL_LABEL) as CustomerEmailGoal[]).map((k) => (
                      <option key={k} value={k}>
                        {EMAIL_GOAL_LABEL[k]}
                      </option>
                    ))}
                  </select>
                </label>

                {crmContacts.length > 0 && (
                  <label className="block text-xs text-slate-300 space-y-1">
                    <span className="font-bold">Pick Existing CRM Contact (Optional)</span>
                    <select
                      onChange={(e) => {
                        const c = crmContacts.find((x) => x.id === e.target.value);
                        if (c) {
                          setRecipientName(c.name);
                          setRecipientEmail(c.email);
                          setOrgName(c.orgName || "");
                        }
                      }}
                      defaultValue=""
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                    >
                      <option value="">-- Select Contact --</option>
                      {crmContacts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.email})
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="block text-xs text-slate-300 space-y-1">
                  <span className="font-bold">Align with Saved POW / Quotation (Optional)</span>
                  <select
                    value={linkedPowRef}
                    onChange={(e) => setLinkedPowRef(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                  >
                    <option value="">-- None --</option>
                    {savedPows.map((p) => (
                      <option key={p.scope} value={p.refNo || p.trackingNumber || p.scope}>
                        {p.refNo} — {p.title}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-xs text-slate-300 space-y-1">
                  <span className="font-bold">Customer / Recipient Name</span>
                  <input
                    type="text"
                    value={recipientName}
                    onChange={(e) => setRecipientName(e.target.value)}
                    placeholder="e.g. Engr. Mario Santos / BAC Secretariat"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                  />
                </label>

                <label className="block text-xs text-slate-300 space-y-1">
                  <span className="font-bold">Recipient Email Address</span>
                  <input
                    type="email"
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    placeholder="customer@company.ph"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                  />
                </label>

                <label className="block text-xs text-slate-300 space-y-1">
                  <span className="font-bold">Company / Procuring Agency</span>
                  <input
                    type="text"
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="e.g. DPWH Region IV-A / Acme Corp"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs text-slate-300 space-y-1">
                  <span className="font-bold">Project / Offer Focus</span>
                  <input
                    type="text"
                    value={emailTopic}
                    onChange={(e) => setEmailTopic(e.target.value)}
                    placeholder="e.g. Solar Streetlights & Civil Works Package"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                  />
                </label>
                <label className="block text-xs text-slate-300 space-y-1">
                  <span className="font-bold">Custom Alignment Note / Discount Offer (Optional)</span>
                  <input
                    type="text"
                    value={customNote}
                    onChange={(e) => setCustomNote(e.target.value)}
                    placeholder="e.g. We can offer a 5% early-confirmation discount and 15-day delivery."
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs"
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-4 text-xs text-slate-300">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={saveTemplate} onChange={(e) => setSaveTemplate(e.target.checked)} />
                  <span>Save as Reusable CRM Template</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={queueSendLog} onChange={(e) => setQueueSendLog(e.target.checked)} />
                  <span>Log in CRM Send Queue &amp; Add Prospect to Contacts</span>
                </label>
              </div>

              {emailError && (
                <p role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl p-3">
                  {emailError}
                </p>
              )}

              <button
                type="submit"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-black text-slate-950 bg-cyan-400 hover:bg-cyan-300 transition cursor-pointer shadow-lg"
              >
                <Mail className="w-4 h-4" />
                <span>Draft Customer Email &amp; Save to CRM</span>
              </button>

              {emailResult && (
                <GeneratedEmailCard
                  email={emailResult}
                  tenant={currentTenant}
                  user={currentUser}
                  serverEmailEnabled={caps.emailEnabled}
                  onNavigateTab={onNavigateTab}
                />
              )}
            </form>
          )}
        </div>
      )}

      {/* ─────────────────────── TAB 4: LIVE SYSTEM & SECURITY MONITOR ─────────────────────── */}
      {subTab === "monitor" && report && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
              <p className="text-[10px] font-mono uppercase text-slate-400">Security Score</p>
              <p className="text-2xl font-black font-mono text-emerald-400 mt-1">{report.security.score}/100</p>
              <p className="text-[11px] text-slate-400 mt-1">
                Audit Chain: {report.security.auditChainValid ? "VERIFIED" : "ALERT"} ({report.security.auditTodayEntries} today)
              </p>
            </div>

            {report.modules.vault.allowed && (
              <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
                <p className="text-[10px] font-mono uppercase text-slate-400">Document Vault</p>
                <p className="text-2xl font-black font-mono text-white mt-1">{report.modules.vault.total}</p>
                <p className="text-[11px] text-slate-400 mt-1">
                  {report.modules.vault.expired} expired · {report.modules.vault.expiringSoon} expiring soon
                </p>
              </div>
            )}

            {report.modules.pow.allowed && (
              <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
                <p className="text-[10px] font-mono uppercase text-slate-400">POW / Quotations / Sales</p>
                <p className="text-2xl font-black font-mono text-cyan-300 mt-1">{report.modules.pow.total}</p>
                <p className="text-[11px] text-slate-400 mt-1">
                  {report.modules.pow.unlinked} unlinked · {report.modules.pow.drafts} drafts
                </p>
              </div>
            )}

            {report.modules.crm.allowed && (
              <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
                <p className="text-[10px] font-mono uppercase text-slate-400">CRM Pipeline &amp; Leads</p>
                <p className="text-2xl font-black font-mono text-indigo-300 mt-1">
                  {formatPesos(report.modules.crm.openPipelineCents)}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">
                  {report.modules.crm.contacts} contacts · {report.modules.crm.openDeals} open deals
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/85 p-4 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Verified Security Controls</span>
              </h3>
              {report.security.controls.map((c, idx) => (
                <div key={idx} className="p-3 rounded-xl bg-slate-950/75 border border-slate-800 flex items-start gap-2.5">
                  {c.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div className="text-xs">
                    <p className="font-bold text-slate-100">{c.label}</p>
                    <p className="text-slate-400 mt-0.5">{c.detail}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/85 p-4 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-white flex items-center gap-2">
                <Activity className="w-4 h-4 text-cyan-400" />
                <span>Prioritized System Alerts ({report.alerts.length})</span>
              </h3>
              {report.alerts.length === 0 ? (
                <div className="p-6 text-center rounded-xl bg-emerald-500/5 border border-emerald-500/20 text-xs text-emerald-300">
                  Zero active alerts — all monitored modules and cryptographic chains are clean.
                </div>
              ) : (
                report.alerts.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => onNavigateTab(a.targetTab)}
                    className="w-full text-left p-3 rounded-xl bg-slate-950/75 border border-slate-800 hover:border-cyan-500/40 transition flex items-start justify-between gap-3 cursor-pointer"
                  >
                    <div className="text-xs">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase mr-2 ${
                          a.severity === "critical"
                            ? "bg-rose-500/20 text-rose-300"
                            : a.severity === "warning"
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-cyan-500/20 text-cyan-300"
                        }`}
                      >
                        {a.severity}
                      </span>
                      <span className="font-bold text-white">{a.title}</span>
                      <p className="text-slate-400 mt-1">{a.detail}</p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-slate-500 shrink-0 mt-1" />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default BiDocsAiView;
