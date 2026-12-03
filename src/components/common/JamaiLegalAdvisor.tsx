import React, { useEffect, useState } from "react";
import {
  Scale,
  X,
  Send,
  Search,
  ShieldCheck,
  Volume2,
  Loader2,
  ExternalLink,
  AlertTriangle,
  CheckCircle2,
  BookOpen,
} from "lucide-react";
import {
  askJamaiFromBidocs,
  auditBidocsCompliance,
  checkJamaiLegalOnline,
  decodeLegalJargon,
  fetchAllJamaiAgents,
  fetchAllPhLawDomains,
  fetchPhLawCorpusStats,
  learnNewPhLaw,
  researchPhilippineLaw,
  speakAsJamaiAgent,
  type BidComplianceReport,
  type GlossaryItem,
  type JamaiAgentSummary,
  type PhLawCorpusStats,
  type PhLawDomain,
  type PhLawSearchResult,
} from "../../utils/jamaiLegalBridge";
import { isSafeExternalHttpsUrl } from "../../utils/safeUrl";

export const JamaiLegalAdvisor: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"ask" | "branches" | "jargon" | "audit">("ask");
  const [online, setOnline] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // All 19 J.A.M.A.I Corporate AIs + All 18 PH Law Branches + Local Verbatim Corpus
  const [agents, setAgents] = useState<JamaiAgentSummary[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string>("qcc-legal-expert");
  const [lastResponder, setLastResponder] = useState<{ id: string; name: string }>({
    id: "qcc-legal-expert",
    name: "Athena",
  });
  const [domains, setDomains] = useState<PhLawDomain[]>([]);
  const [corpus, setCorpus] = useState<PhLawCorpusStats | null>(null);
  const [learnInput, setLearnInput] = useState("");
  const [learnMsg, setLearnMsg] = useState<string | null>(null);
  const [selectedDomain, setSelectedDomain] = useState<string>("");

  // Ask Athena state
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [webHits, setWebHits] = useState<PhLawSearchResult | null>(null);

  // Jargon decoder state
  const [jargonInput, setJargonInput] = useState("");
  const [glossary, setGlossary] = useState<GlossaryItem[]>([]);

  // Bid audit state (BiDOCS RA 12009 / RA 9184 module)
  const [projectTitle, setProjectTitle] = useState("Supply & Delivery of IT Equipment");
  const [procType, setProcType] = useState<"goods" | "infrastructure" | "consulting">("goods");
  const [abc, setAbc] = useState("2500000");
  const [bidAmount, setBidAmount] = useState("2380000");
  const [slcc, setSlcc] = useState("1500000");
  const [assets, setAssets] = useState("3000000");
  const [liabilities, setLiabilities] = useState("900000");
  const [outstanding, setOutstanding] = useState("500000");
  const [docsCsv, setDocsCsv] = useState(
    "philgeps, mayor, tax clearance, afs, oss, bid security, technical",
  );
  const [report, setReport] = useState<BidComplianceReport | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    checkJamaiLegalOnline().then((ok) => {
      setOnline(ok);
      if (ok) {
        if (domains.length === 0) {
          fetchAllPhLawDomains()
            .then((d) => setDomains(d.domains || []))
            .catch(() => {});
        }
        if (agents.length === 0) {
          fetchAllJamaiAgents().then(setAgents).catch(() => {});
        }
        fetchPhLawCorpusStats()
          .then(setCorpus)
          .catch(() => {});
      }
    });
  }, [open, domains.length]);

  const handleLearnStatute = async () => {
    const q = learnInput.trim();
    if (!q || busy) return;
    setBusy(true);
    setError(null);
    setLearnMsg(null);
    try {
      const res = await learnNewPhLaw(q);
      setLearnMsg(
        `Mastered ${res.citation}: ${res.chunks} verbatim sections (${res.chars.toLocaleString()} chars) saved permanently!`,
      );
      setLearnInput("");
      fetchPhLawCorpusStats().then(setCorpus).catch(() => {});
    } catch (err: any) {
      setError(err?.message || "Could not fetch statute");
    } finally {
      setBusy(false);
    }
  };

  const handleAsk = async (overrideQ?: string, overrideDomain?: string) => {
    const q = (overrideQ ?? question).trim();
    if (!q || busy) return;
    setBusy(true);
    setError(null);
    try {
      const targetAgent = overrideDomain ? "qcc-legal-expert" : selectedAgentId;
      const [res, web] = await Promise.all([
        askJamaiFromBidocs(q, targetAgent || undefined),
        targetAgent === "qcc-legal-expert" || overrideDomain
          ? researchPhilippineLaw(q, overrideDomain ?? selectedDomain).catch(() => null)
          : Promise.resolve(null),
      ]);
      setAnswer(res.response);
      setLastResponder({ id: res.agent_id, name: res.display_name || "J.A.M.A.I" });
      if (web) setWebHits(web);
    } catch (err: any) {
      setError(
        err?.message ||
          "Could not reach J.A.M.A.I Athena (make sure J.A.M.A.I Desktop is running on 127.0.0.1:8000).",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDecode = async (override?: string) => {
    const q = (override ?? jargonInput).trim();
    if (!q || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await decodeLegalJargon(q);
      setGlossary(res.glossary_matches || []);
      if (!res.glossary_matches?.length) {
        const live = await researchPhilippineLaw(q);
        setWebHits(live);
      }
    } catch (err: any) {
      setError(err?.message || "Decode error");
    } finally {
      setBusy(false);
    }
  };

  const handleAudit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await auditBidocsCompliance({
        project_title: projectTitle.trim() || "BiDOCS Project",
        procurement_type: procType,
        abc: Number(abc) || 0,
        bid_amount: Number(bidAmount) || 0,
        slcc_amount: Number(slcc) || 0,
        current_assets: Number(assets) || 0,
        current_liabilities: Number(liabilities) || 0,
        outstanding_works: Number(outstanding) || 0,
        documents: docsCsv
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setReport(res);
    } catch (err: any) {
      setError(err?.message || "Audit failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-full bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-lg shadow-amber-500/30 transition hover:bg-amber-400"
          title="J.A.M.A.I All 19 Corporate AIs + All 18 Philippine Law Branches & BiDOCS Audit"
        >
          <Scale className="h-4 w-4" />
          <span>J.A.M.A.I · 19 AIs & PH Law</span>
        </button>
      )}

      {open && (
        <div className="fixed bottom-4 right-4 z-50 flex max-h-[86vh] w-[460px] max-w-[95vw] flex-col overflow-hidden rounded-2xl border border-amber-500/40 bg-slate-950 text-slate-100 shadow-2xl">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-500/20 text-amber-400">
                <Scale className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 text-sm font-bold">
                  <span>Athena · All Philippine Laws AI</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      online
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-rose-500/20 text-rose-300"
                    }`}
                  >
                    {online ? "J.A.M.A.I LIVE" : online === false ? "OFFLINE" : "..."}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400">
                  {corpus
                    ? `${corpus.total_statutes} Codes & Acts · ${corpus.total_chunks.toLocaleString()} Verbatim Sections Mastered`
                    : "All 18 PH Law Branches · Verbatim Statute Corpus AI"}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              aria-label="Close Athena Legal Advisor"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Tabs */}
          <div className="grid grid-cols-4 border-b border-slate-800 bg-slate-900/60 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setTab("ask")}
              className={`py-2 ${
                tab === "ask"
                  ? "border-b-2 border-amber-400 text-amber-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Ask Any Law
            </button>
            <button
              type="button"
              onClick={() => setTab("branches")}
              className={`py-2 ${
                tab === "branches"
                  ? "border-b-2 border-amber-400 text-amber-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              All 18 Laws
            </button>
            <button
              type="button"
              onClick={() => setTab("jargon")}
              className={`py-2 ${
                tab === "jargon"
                  ? "border-b-2 border-amber-400 text-amber-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Jargon (52+)
            </button>
            <button
              type="button"
              onClick={() => setTab("audit")}
              className={`py-2 ${
                tab === "audit"
                  ? "border-b-2 border-amber-400 text-amber-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Bid Audit
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-950/40 p-2.5 text-rose-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* TAB 1: ASK ANY PHILIPPINE LAW */}
            {tab === "ask" && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">
                      Corporate AI ({agents.length || 19} Connected)
                    </label>
                    <select
                      value={selectedAgentId}
                      onChange={(e) => setSelectedAgentId(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
                    >
                      <option value="">Auto-Route (Best of 19 AIs)</option>
                      {agents.length > 0 ? (
                        agents.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.display_name} · {a.department}
                          </option>
                        ))
                      ) : (
                        <option value="qcc-legal-expert">Athena · All PH Laws</option>
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">
                      PH Law Branch (Optional)
                    </label>
                    <select
                      value={selectedDomain}
                      onChange={(e) => setSelectedDomain(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
                    >
                      <option value="">All 18 PH Law Branches</option>
                      {domains.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex gap-2">
                  <input
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleAsk()}
                    placeholder="Ask ANY PH law (Civil, Labor, Tax/BIR, Criminal/BP22, Land, Privacy, RA 12009...)"
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleAsk()}
                    disabled={busy}
                    className="flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-2 font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                  >
                    {busy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    Ask
                  </button>
                </div>

                {answer && (
                  <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/80 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-amber-300">
                        {lastResponder.name} · Live J.A.M.A.I Response
                      </span>
                      <button
                        type="button"
                        onClick={() => speakAsJamaiAgent(answer, lastResponder.id)}
                        className="flex items-center gap-1 rounded-md bg-slate-800 px-2 py-1 text-[11px] text-amber-300 hover:bg-slate-700"
                      >
                        <Volume2 className="h-3 w-3" />
                        Speak
                      </button>
                    </div>
                    <div className="whitespace-pre-wrap leading-relaxed text-slate-200">{answer}</div>
                  </div>
                )}

                {webHits && (
                  <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/50 p-3">
                    {webHits.matched_domains && webHits.matched_domains.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-semibold text-amber-300">
                          Matched Philippine Law Branch
                        </div>
                        {webHits.matched_domains.map((md) => (
                          <div key={md.id} className="rounded-lg bg-slate-950/70 p-2">
                            <div className="font-semibold text-slate-100">{md.name}</div>
                            <div className="text-[11px] text-emerald-300">
                              Lawful Advantage: {md.lawful_advantage}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {webHits.verbatim_statutes && webHits.verbatim_statutes.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-semibold text-emerald-300">
                          Verbatim Primary Philippine Statute Text (Local Mastered Corpus)
                        </div>
                        {webHits.verbatim_statutes.slice(0, 2).map((vs, idx) => (
                          <div key={idx} className="rounded-lg border border-emerald-500/20 bg-slate-950/80 p-2">
                            <div className="font-semibold text-amber-300">{vs.title}</div>
                            <div className="mt-1 line-clamp-4 whitespace-pre-wrap text-[11px] text-slate-300">
                              {vs.excerpt}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {webHits.critical_deadlines && webHits.critical_deadlines.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-semibold text-rose-300">
                          Fatal Philippine Statutory Deadlines
                        </div>
                        {webHits.critical_deadlines.slice(0, 2).map((dl, idx) => (
                          <div key={idx} className="rounded-lg bg-rose-950/30 px-2 py-1.5 text-[11px] text-rose-200">
                            <strong>{dl.rule}:</strong> {dl.deadline}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="text-[11px] font-semibold text-sky-300">
                      Official Philippine Law Portals (Live Outbound HTTPS)
                    </div>
                    <div className="space-y-1.5">
                      {webHits.official_ph_portals
                        .filter((p) => isSafeExternalHttpsUrl(p.url))
                        .map((p) => (
                        <a
                          key={p.url}
                          href={p.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between rounded-lg bg-slate-950/70 px-2.5 py-1.5 text-sky-300 hover:bg-slate-800"
                        >
                          <span className="truncate pr-2">{p.title}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: ALL 18 PHILIPPINE LAW BRANCHES + LEARN ANY NEW STATUTE */}
            {tab === "branches" && (
              <div className="space-y-2.5">
                <div className="space-y-1.5 rounded-xl border border-amber-500/30 bg-amber-950/20 p-2.5">
                  <div className="text-[11px] font-bold text-amber-300">
                    Teach Athena ANY Philippine Law (Download & Memorize Verbatim)
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      value={learnInput}
                      onChange={(e) => setLearnInput(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleLearnStatute()}
                      placeholder="e.g. RA 10586, RA 9995, PD 851, or LawPhil URL..."
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleLearnStatute}
                      disabled={busy}
                      className="rounded-lg bg-amber-500 px-2.5 py-1.5 text-[11px] font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                    >
                      Master Law
                    </button>
                  </div>
                  {learnMsg && <div className="text-[11px] text-emerald-300">{learnMsg}</div>}
                </div>

                <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <BookOpen className="h-3.5 w-3.5 text-amber-400" />
                  <span>
                    Athena covers all {domains.length || 18} branches of Philippine law. Click any branch to ask Athena:
                  </span>
                </div>
                {domains.map((d) => (
                  <div
                    key={d.id}
                    className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/70 p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-amber-300">{d.name}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDomain(d.id);
                          const q = `Explain ${d.name} in the Philippines in plain language and how I can use it lawfully to my advantage.`;
                          setQuestion(q);
                          setTab("ask");
                          handleAsk(q, d.id);
                        }}
                        className="rounded-md bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300 hover:bg-amber-500/30"
                      >
                        Ask Athena
                      </button>
                    </div>
                    <div className="text-[11px] text-slate-300">{d.plain_summary}</div>
                    <div className="text-[10px] text-slate-400">
                      Statutes: {d.key_statutes.join(" · ")}
                    </div>
                    <div className="rounded-md bg-emerald-950/40 px-2 py-1 text-[11px] text-emerald-300">
                      Advantage: {d.lawful_advantage}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* TAB 3: DECODE LEGAL JARGON (ALL PH LAWS) */}
            {tab === "jargon" && (
              <div className="space-y-3">
                <div className="flex gap-2">
                  <input
                    value={jargonInput}
                    onChange={(e) => setJargonInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleDecode()}
                    placeholder="Type ANY legal term (Estoppel, BP 22, Maceda, LOA, OPC, Small Claims, MEARB...)"
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleDecode()}
                    disabled={busy}
                    className="flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-2 font-semibold text-slate-950 hover:bg-amber-400"
                  >
                    <Search className="h-3.5 w-3.5" />
                    Decode
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {[
                    "Due Process",
                    "Force Majeure",
                    "Maceda Law",
                    "BP 22",
                    "Small Claims",
                    "Twin-Notice Rule",
                    "OPC",
                    "BIR LOA",
                    "RA 11032",
                    "MEARB",
                    "NFCC",
                  ].map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => {
                        setJargonInput(chip);
                        handleDecode(chip);
                      }}
                      className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:border-amber-400 hover:text-amber-300"
                    >
                      {chip}
                    </button>
                  ))}
                </div>

                {glossary.map((g) => (
                  <div
                    key={g.term}
                    className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/80 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-amber-300">{g.term}</span>
                      {g.domain && (
                        <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                          {g.domain}
                        </span>
                      )}
                    </div>
                    <div className="text-slate-200">
                      <strong className="text-slate-400">Plain Meaning: </strong>
                      {g.plain_meaning}
                    </div>
                    <div className="rounded-lg bg-emerald-950/40 p-2 text-emerald-300">
                      <strong>Lawful Advantage: </strong>
                      {g.advantage}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* TAB 4: BIDOCS RA 12009 / RA 9184 BID AUDIT */}
            {tab === "audit" && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={projectTitle}
                    onChange={(e) => setProjectTitle(e.target.value)}
                    placeholder="Project Title"
                    className="col-span-2 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5"
                  />
                  <select
                    value={procType}
                    onChange={(e) => setProcType(e.target.value as any)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5"
                  >
                    <option value="goods">Goods & Services</option>
                    <option value="infrastructure">Infrastructure (PCAB)</option>
                    <option value="consulting">Consulting</option>
                  </select>
                  <input
                    value={abc}
                    onChange={(e) => setAbc(e.target.value)}
                    placeholder="ABC (PHP)"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5"
                  />
                  <input
                    value={bidAmount}
                    onChange={(e) => setBidAmount(e.target.value)}
                    placeholder="Your Bid (PHP)"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5"
                  />
                  <input
                    value={slcc}
                    onChange={(e) => setSlcc(e.target.value)}
                    placeholder="SLCC (PHP)"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5"
                  />
                  <input
                    value={assets}
                    onChange={(e) => setAssets(e.target.value)}
                    placeholder="Current Assets"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5"
                  />
                  <input
                    value={liabilities}
                    onChange={(e) => setLiabilities(e.target.value)}
                    placeholder="Current Liabilities"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5"
                  />
                  <input
                    value={outstanding}
                    onChange={(e) => setOutstanding(e.target.value)}
                    placeholder="Outstanding Works"
                    className="col-span-2 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5"
                  />
                  <input
                    value={docsCsv}
                    onChange={(e) => setDocsCsv(e.target.value)}
                    placeholder="Submitted Envelope 1 docs (comma-separated)"
                    className="col-span-2 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleAudit}
                  disabled={busy}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 py-2 font-bold text-slate-950 hover:bg-amber-400"
                >
                  <ShieldCheck className="h-4 w-4" />
                  Run RA 12009 / RA 9184 Bid Audit
                </button>

                {report && (
                  <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/80 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-amber-300">{report.overall_status}</span>
                      {report.calculations?.nfcc !== undefined && (
                        <span className="text-[11px] text-emerald-300">
                          NFCC: PHP {Number(report.calculations.nfcc).toLocaleString()}
                        </span>
                      )}
                    </div>
                    {report.risks.length === 0 ? (
                      <div className="flex items-center gap-1.5 text-emerald-300">
                        <CheckCircle2 className="h-4 w-4" />
                        <span>No critical disqualification flags detected.</span>
                      </div>
                    ) : (
                      report.risks.map((r, i) => (
                        <div
                          key={i}
                          className="rounded-lg border border-rose-500/30 bg-rose-950/30 p-2 text-rose-200"
                        >
                          <div className="font-semibold">
                            [{r.severity}] {r.rule}
                          </div>
                          <div>{r.issue}</div>
                          <div className="mt-1 text-emerald-300">Fix: {r.fix}</div>
                        </div>
                      ))
                    )}
                    <div className="space-y-1 pt-1">
                      <div className="font-semibold text-amber-300">Lawful Advantages</div>
                      {report.strategic_advantages.map((adv, idx) => (
                        <div key={idx} className="text-slate-300">
                          • {adv}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
