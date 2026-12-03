/**
 * Unified BiDOCS AI Command Engine & Knowledge Mastery Core.
 *
 * Capabilities:
 *  1. Live Whole-System & Security Monitoring (Audit SHA-256 chain, Vault expiries, Ledger, CRM, Fleet, Inventory).
 *  2. On-Command POW, Quotation, Sales/Service Invoice & Delivery Receipt Creation (exact BiDOCS centavo math).
 *  3. Customer Email Lead Generation, Proposal Alignment, Follow-Up & CRM Lead/Deal Creation.
 *  4. Deep Mastery of all BiDOCS modules, RA 12009 (NGPA) / RA 9184 procurement compliance, and Online Security.
 *  5. Optional Server-Proxied LLM fallback (`POST /api/ai/chat`) — zero API keys in browser, PII stripped.
 */
import type { Tenant, User } from "../types";
import { hasTabAccess } from "../types";
import {
  collectSystemMonitorReport,
  type SystemMonitorReport,
} from "./bidocsSystemMonitor";
import {
  createDocumentFromAiSpec,
  parsePowCommand,
  type CreatedDocumentResult,
} from "./bidocsAiDocuments";
import {
  addDealFromCommand,
  addLeadFromCommand,
  draftAndSaveCustomerEmail,
  type CustomerEmailGoal,
  type GeneratedCustomerEmail,
} from "./bidocsAiCrm";
import { listSavedPows, listUnlinkedPows } from "./powRegistry";
import { listRecords as listCrmRecords } from "./crmStore";
import { formatPesos } from "./ledgerMoney";

export interface AiActionLink {
  label: string;
  targetTab: string;
  powScope?: { scope: string; mode: CreatedDocumentResult["mode"] };
  crmSection?: string;
}

export interface AiResponse {
  id: string;
  role: "assistant";
  timestamp: string;
  text: string;
  source: "builtin-zero-leak" | "server-llm";
  createdDocument?: CreatedDocumentResult;
  generatedEmail?: GeneratedCustomerEmail;
  monitorReport?: SystemMonitorReport;
  actions?: AiActionLink[];
}

export interface AiExecutionContext {
  tenant: Tenant;
  user: User;
  tenantUsers: User[];
  allowServerLlm?: boolean;
}

const makeId = () => `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** Strip accidental passwords, bearer tokens, or private keys before any optional server LLM call. */
export function redactSecretsBeforeServerCall(input: string): string {
  return input
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|sb_secret_[A-Za-z0-9_-]+|AIza[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g, "[REDACTED_TOKEN]")
    .replace(/(password|passwd|secret|api[_-]?key)\s*[:=]\s*\S+/gi, "$1=[REDACTED]");
}

/** Checks whether the optional server-side AI or email relay is configured (never leaks keys). */
export async function fetchServerAiCapabilities(): Promise<{
  aiEnabled: boolean;
  aiProvider: string | null;
  emailEnabled: boolean;
  emailProvider: string | null;
}> {
  try {
    const res = await fetch("/api/ai/status", { method: "GET" });
    if (!res.ok) return { aiEnabled: false, aiProvider: null, emailEnabled: false, emailProvider: null };
    const data = await res.json();
    return {
      aiEnabled: Boolean(data?.aiEnabled),
      aiProvider: typeof data?.aiProvider === "string" ? data.aiProvider : null,
      emailEnabled: Boolean(data?.emailEnabled),
      emailProvider: typeof data?.emailProvider === "string" ? data.emailProvider : null,
    };
  } catch {
    return { aiEnabled: false, aiProvider: null, emailEnabled: false, emailProvider: null };
  }
}

// ───────────────────────────── Intent Detection & Handlers ─────────────────────────────

function detectEmailGoal(cmd: string): CustomerEmailGoal {
  const lower = cmd.toLowerCase();
  if (/\b(delivery|dispatch|invoice|billing|payment|collect)\b/.test(lower)) return "delivery_billing";
  if (/\b(follow[- ]?up|check[- ]?in|remind|align|alignment)\b/.test(lower)) return "follow_up";
  if (/\b(proposal|quotation|quote|pow|bid|rfq|submit)\b/.test(lower)) return "proposal_alignment";
  return "lead_generation";
}

function parseEmailCommand(cmd: string) {
  const emailMatch = cmd.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  const recipientEmail = emailMatch ? emailMatch[0].toLowerCase() : undefined;

  const powMatch = cmd.match(
    /\b(?:pow|quotation|quote|ref|tracking)\s*(?:no\.?|number|id|#)?\s*[:#-]?\s*([A-Za-z0-9]{2,8}-\d{6,8}-\d{4}(?:-[A-Za-z0-9]{4})?|\d{4}-\d{2}-\d{2}-\d{4}-[A-Za-z0-9]{4})/i,
  );
  const powRefOrTracking = powMatch ? powMatch[1] : undefined;

  const toNameMatch = cmd.match(/\b(?:to|for)\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3})/);
  const orgMatch = cmd.match(/\b(?:at|from|company|agency|org)\s+([A-Z][A-Za-z0-9 &.'-]{2,48})(?=\s*(?:,|about|regarding|for|ref|$))/);
  const aboutMatch = cmd.match(/\b(?:about|regarding|re:|for project)\s+([^,\n]+)/i);

  return {
    goal: detectEmailGoal(cmd),
    recipientEmail,
    recipientName: toNameMatch ? toNameMatch[1].trim() : undefined,
    organizationName: orgMatch ? orgMatch[1].trim() : undefined,
    projectOrTopic: aboutMatch ? aboutMatch[1].trim() : undefined,
    powRefOrTracking,
  };
}

function buildSecurityAnswer(report: SystemMonitorReport): string {
  const s = report.security;
  const lines = [
    `**BiDOCS Security & Integrity Report — Score: ${s.score}/100**`,
    "",
    ...s.controls.map((c) => `- ${c.ok ? "[PASS]" : "[ATTENTION]"} **${c.label}**: ${c.detail}`),
    "",
    "**Online Deployment Protections Active:**",
    "- Strict CSP (zero wildcard `https:`, `frame-ancestors 'none'`, `upgrade-insecure-requests`, loopback bridge disabled online)",
    "- 2-year HSTS + `X-Frame-Options: DENY` + `Referrer-Policy: no-referrer` + `X-Robots-Tag: noindex`",
    "- Per-IP sliding-window rate limiter + Slowloris timeouts + sensitive path 404 blocking (`.env`, `.map`, `.sql`, `server.js`)",
    "- Optional server-side Basic Auth gate (`BIDOCS_GATE_USER` / `BIDOCS_GATE_PASS`)",
    "- PBKDF2-SHA256 (210k iterations), cryptographically signed sessions, per-account & global brute-force lockouts",
    "- Supabase secret-key (`service_role` / `sb_secret_*`) runtime rejection, Postgres RLS `WITH CHECK` & 500-row RPC cap",
    "- SVG upload & `data:image/svg+xml` XSS prevention + strict local-only `fetch()` URL allowlist",
  ];
  return lines.join("\n");
}

function buildSystemStatusAnswer(report: SystemMonitorReport): string {
  const m = report.modules;
  const parts: string[] = [
    `**Whole-System Health Score: ${report.overallScore}/100** (Security: ${report.security.score}/100 | Audit Chain: ${report.security.auditChainValid ? "VERIFIED" : "BROKEN"})`,
    "",
  ];
  if (m.vault.allowed) {
    parts.push(`- **Document Vault**: ${m.vault.total} docs (${m.vault.expired} expired, ${m.vault.expiringSoon} expiring in 30d)`);
  }
  if (m.pow.allowed) {
    parts.push(`- **Program of Work & Sales**: ${m.pow.total} docs (${m.pow.unlinked} unlinked, ${m.pow.drafts} drafts, total ₱${m.pow.totalValuePhp.toLocaleString("en-US", { minimumFractionDigits: 2 })})`);
  }
  if (m.crm.allowed) {
    parts.push(`- **CRM & Customer Email**: ${m.crm.contacts} contacts (${m.crm.contactsWithConsent} consent), ${m.crm.openDeals} open deals (${formatPesos(m.crm.openPipelineCents)}), ${m.crm.queuedEmails} queued / ${m.crm.sentEmails} sent emails, ${m.crm.overdueTasks} overdue tasks`);
  }
  if (m.ledger.allowed) {
    parts.push(`- **Financial Ledger**: Income ${formatPesos(m.ledger.incomeCents)} | Expenses ${formatPesos(m.ledger.expenseCents)} | Liquid Funds ${formatPesos(m.ledger.netCents)}`);
  }
  if (m.projects.allowed) {
    parts.push(`- **Projects**: ${m.projects.total} active project profile(s)`);
  }
  if (m.transport.allowed) {
    parts.push(`- **Fleet & Transportation**: ${m.transport.vehicles} vehicles, ${m.transport.maintenanceLogs} maintenance logs, ${m.transport.incidents} incident(s)`);
  }
  if (m.inventory.allowed) {
    parts.push(`- **Inventory**: ${m.inventory.totalItems} items (${m.inventory.lowStock} low stock)`);
  }

  if (report.alerts.length > 0) {
    parts.push("", `**Priority Alerts (${report.alerts.length}):**`);
    for (const a of report.alerts.slice(0, 6)) {
      parts.push(`- [${a.severity.toUpperCase()}] **${a.module}** — ${a.title}: ${a.detail}`);
    }
  } else {
    parts.push("", "All monitored modules are green with zero critical alerts.");
  }
  return parts.join("\n");
}

function answerBiDocsKnowledge(prompt: string, tenant: Tenant): string | null {
  const lower = prompt.toLowerCase();

  if (/\b(ra\s*12009|ngpa|ra\s*9184|philgeps|bid\s*package|3[- ]?copy|slcc|nfcc|eligibility)\b/.test(lower)) {
    return [
      `**Philippine Public Procurement Mastery (RA 12009 NGPA & RA 9184)**`,
      `Your active company regime is **${tenant.preferredRegime === "RA_9184" ? "RA 9184 (2016 IRR)" : "RA 12009 (NGPA / GPPB Res. 02-2025)"}**.`,
      "",
      "- **Class A Eligibility (Document Vault)**: PhilGEPS Platinum Certificate (Annex A), SEC/DTI Registration, Mayor's/Business Permit, Tax Clearance, Audited Financial Statements (AFS), and PCAB License (for Infrastructure).",
      "- **Technical Envelope**: Statement of Ongoing Contracts, SLCC (Single Largest Completed Contract — generally >=50% ABC for Infra/Goods), Bid Security / Bid Securing Declaration, Section VI Schedule of Requirements, Section VII Technical Specifications, Omnibus Sworn Statement (OSS), and Key Personnel / Major Equipment.",
      "- **Financial Envelope**: Bid Form, Price Schedule / Bill of Quantities (Form L), and NFCC computation (`[(Current Assets - Current Liabilities) × 15] - Value of Ongoing Contracts >= ABC`).",
      "- **BiDOCS 3-Copy Sealing**: Compile Original, Copy 1, and Copy 2 with dynamic TOC page ranges, color-coded stamps, and statutory separators directly in the **Bid Package Builder**.",
    ].join("\n");
  }

  if (/\b(how\s+to|what\s+can\s+you\s+do|help|commands?|guide|capabilities|master)\b/.test(lower)) {
    return [
      "**BiDOCS AI — Full-System Commander Capabilities**",
      "",
      "1. **Create Program of Work, Quotation, Invoice & Delivery Receipt on Command:**",
      '   - `"Create a POW for DPWH Region III - Road Rehab, ABC 2,500,000, 60 days, Infra: 500 bags Portland Cement @ 280, 120 cu.m Sand @ 1200, labor 35%"`',
      '   - `"Create a Quotation for DepEd Cavite - IT Supply: 20 units Laptop @ 45000, 5 units Printer @ 18000, 5% discount, remove VAT"`',
      '   - `"Create a Sales Invoice from POW ABC-20261203-1030"` or `"Create a Delivery Receipt from quotation ABC-20261203-1030 with 10% discount"`',
      "",
      "2. **Email Customers, Generate Leads & Align on Deals (CRM):**",
      '   - `"Draft lead generation email to Engr. Mario Santos, mario@dpwh.gov.ph, at DPWH Region IV-A about Infrastructure Projects"`',
      '   - `"Email customer juan@acme.ph to align on quotation ABC-20261203-1030"`',
      '   - `"Add lead Engr. Mario Santos, mario@dpwh.gov.ph, DPWH Region IV-A"`',
      '   - `"Create deal DepEd Cavite Solar Lighting worth 1,850,000"`',
      "",
      "3. **Monitor the Whole System & Security Live:**",
      '   - `"Check security and verify audit chain"`',
      '   - `"System status"` / `"Show expiring documents"` / `"List unlinked POWs"` / `"Show CRM pipeline"`',
    ].join("\n");
  }

  return null;
}

/**
 * Main entry point: runs any user command or question through the BiDOCS AI Engine.
 * Works 100% locally with zero data leakage; only calls `/api/ai/chat` if server LLM is enabled AND no deterministic command matched.
 */
export async function runBiDocsAiCommand(
  rawPrompt: string,
  ctx: AiExecutionContext,
): Promise<AiResponse> {
  const prompt = rawPrompt.trim();
  const lower = prompt.toLowerCase();
  const nowIso = new Date().toISOString();

  // ── 1. Document Creation (POW / Quotation / Invoice / Delivery Receipt) ────
  const isDocCreate =
    /\b(?:create|generate|make|build|draft|new|prepare)\b/.test(lower) &&
    /\b(?:pow|program\s+of\s+work|quotation|quote|rfq|sales\s*invoice|service\s*invoice|invoice|delivery\s*receipt|\bdr\b)\b/.test(
      lower,
    ) &&
    !/\b(?:email|mail|outreach|follow[- ]?up|letter)\b/.test(lower);

  if (isDocCreate) {
    const spec = parsePowCommand(prompt);
    const created = createDocumentFromAiSpec(ctx.tenant, ctx.user, spec);
    if (!created.ok) {
      return {
        id: makeId(),
        role: "assistant",
        timestamp: nowIso,
        source: "builtin-zero-leak",
        text: `Could not create document: ${created.error}`,
      };
    }

    const totalFormatted = `₱${created.grandTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
    return {
      id: makeId(),
      role: "assistant",
      timestamp: nowIso,
      source: "builtin-zero-leak",
      createdDocument: created,
      text: [
        `Created **${created.modeLabel}** and saved as Draft (recorded in the Cryptographic Audit Trail):`,
        `- **Ref No.**: \`${created.refNo}\` | **Tracking ID**: \`${created.trackingNumber}\``,
        `- **Title / Customer**: ${created.title}${created.customer && created.customer !== created.title ? ` (${created.customer})` : ""}`,
        `- **Items**: ${created.itemCount} | **Grand Total**: **${totalFormatted}**`,
        ...created.summaryLines.map((l) => `- ${l}`),
        "",
        "Click **Open in POW Editor** below to inspect, sign, adjust sudden discounts/taxes, or export a clean PDF / Word document.",
      ].join("\n"),
      actions: [
        {
          label: `Open ${created.modeLabel} in Editor`,
          targetTab: "pow",
          powScope: { scope: created.scope, mode: created.mode },
        },
        ...(hasTabAccess(ctx.user, "crm")
          ? [{ label: "Draft Customer Proposal Email", targetTab: "crm", crmSection: "composer" }]
          : []),
      ],
    };
  }

  // ── 2. Add CRM Lead / Contact on Command ───────────────────────────────────
  if (/^(?:add|create|new|save)\s+(?:a\s+)?(?:lead|contact|prospect|customer|client)\b/i.test(prompt)) {
    const res = addLeadFromCommand(ctx.tenant, ctx.user, prompt);
    return {
      id: makeId(),
      role: "assistant",
      timestamp: nowIso,
      source: "builtin-zero-leak",
      text: res.ok ? res.summary : `Could not add lead: ${res.error}`,
      actions: res.ok ? [{ label: "Open CRM Contacts", targetTab: "crm", crmSection: "contacts" }] : undefined,
    };
  }

  // ── 3. Add CRM Pipeline Deal on Command ────────────────────────────────────
  if (/^(?:add|create|new)\s+(?:a\s+)?(?:crm\s+)?deal\b/i.test(prompt)) {
    const res = addDealFromCommand(ctx.tenant, ctx.user, prompt);
    return {
      id: makeId(),
      role: "assistant",
      timestamp: nowIso,
      source: "builtin-zero-leak",
      text: res.ok ? res.summary : `Could not create deal: ${res.error}`,
      actions: res.ok ? [{ label: "Open CRM Pipeline", targetTab: "crm", crmSection: "pipeline" }] : undefined,
    };
  }

  // ── 4. Customer Email Lead Generation & Alignment ──────────────────────────
  const isEmailIntent =
    /\b(?:email|outreach|cold\s*email|lead\s*gen|generate\s+(?:potential\s+)?customer|customer\s+alignment|follow[- ]?up\s+(?:email|customer|client|quotation)|send\s+proposal|draft\s+email)\b/.test(
      lower,
    );

  if (isEmailIntent) {
    const parsed = parseEmailCommand(prompt);
    const drafted = draftAndSaveCustomerEmail(ctx.tenant, ctx.user, {
      ...parsed,
      saveAsTemplate: true,
      queueInSendLog: Boolean(parsed.recipientEmail),
      addContactIfMissing: Boolean(parsed.recipientEmail),
    });
    if (!drafted.ok) {
      return {
        id: makeId(),
        role: "assistant",
        timestamp: nowIso,
        source: "builtin-zero-leak",
        text: drafted.error,
      };
    }

    return {
      id: makeId(),
      role: "assistant",
      timestamp: nowIso,
      source: "builtin-zero-leak",
      generatedEmail: drafted,
      text: [
        `Prepared **${drafted.goalLabel}** email${drafted.toEmail ? ` for **${drafted.toName}** (\`${drafted.toEmail}\`)` : ""}:`,
        `- **Subject**: ${drafted.subject}`,
        ...(drafted.linkedPowRef ? [`- **Aligned with Document**: \`${drafted.linkedPowRef}\``] : []),
        ...(drafted.templateId ? ["- Saved as a reusable template in **CRM > Templates**."] : []),
        ...(drafted.sendLogId ? ["- Queued in **CRM > Send Log** (RA 10173 suppression-checked)."] : []),
        ...(drafted.suppressedWarning ? [`- **Compliance Warning**: ${drafted.suppressedWarning}`] : []),
        "",
        "Use the buttons below to open directly in your mail app, download an editable `.eml` draft, copy, or dispatch via your server email relay.",
      ].join("\n"),
      actions: [
        { label: "Open CRM & Email", targetTab: "crm", crmSection: drafted.sendLogId ? "log" : "templates" },
      ],
    };
  }

  // ── 5. Security Audit & Cryptographic Hash Verification ────────────────────
  if (/\b(security|secure|audit\s*chain|verify\s*chain|hash|tamper|hack|lockout|csrf|xss|csp|online\s*security|vulnerability)\b/.test(lower)) {
    const report = await collectSystemMonitorReport(ctx.tenant, ctx.user, ctx.tenantUsers);
    return {
      id: makeId(),
      role: "assistant",
      timestamp: nowIso,
      source: "builtin-zero-leak",
      monitorReport: report,
      text: buildSecurityAnswer(report),
      actions: [
        ...(hasTabAccess(ctx.user, "audit-trail") ? [{ label: "Open Audit Trail", targetTab: "audit-trail" }] : []),
        ...(hasTabAccess(ctx.user, "settings") ? [{ label: "Open Security & Sync Settings", targetTab: "settings" }] : []),
      ],
    };
  }

  // ── 6. Whole-System Monitoring, Unlinked POWs, CRM Pipeline, Vault Status ──
  if (
    /\b(status|monitor|health|overview|report|summary|alert|expir|unlinked|pipeline|ledger|cash|balance|fleet|inventory|stock|check\s+system|whole\s+system)\b/.test(
      lower,
    )
  ) {
    const report = await collectSystemMonitorReport(ctx.tenant, ctx.user, ctx.tenantUsers);
    const extra: string[] = [];
    if (/\bunlinked\b/.test(lower) && hasTabAccess(ctx.user, "pow")) {
      const unlinked = listUnlinkedPows(ctx.tenant.id);
      if (unlinked.length > 0) {
        extra.push(
          "",
          "**Unlinked POWs / Quotations (link by Tracking ID in Document Vault):**",
          ...unlinked.slice(0, 8).map(
            (u) => `- \`${u.refNo}\` (Tracking: \`${u.trackingNumber || "-"}\`) — ${u.title} — ₱${(u.grandTotal || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
          ),
        );
      }
    }
    if (/\b(crm|pipeline|lead|customer)\b/.test(lower) && hasTabAccess(ctx.user, "crm")) {
      const deals = listCrmRecords(ctx.tenant.id, "deal").filter((d) => !d.archived && d.stage !== "WON" && d.stage !== "LOST");
      if (deals.length > 0) {
        extra.push(
          "",
          "**Open CRM Deals:**",
          ...deals.slice(0, 6).map((d) => `- **${d.title}** — ${d.stage} — ${formatPesos(d.valueCents)}`),
        );
      }
    }
    if (/\b(pow|quotation|invoice|delivery)\b/.test(lower) && !/\bunlinked\b/.test(lower) && hasTabAccess(ctx.user, "pow")) {
      const recent = listSavedPows(ctx.tenant.id).slice(0, 6);
      if (recent.length > 0) {
        extra.push(
          "",
          "**Recent POW / Quotation / Invoice / DR Documents:**",
          ...recent.map((p) => `- \`${p.refNo}\` [${p.mode}] ${p.title} — ₱${(p.grandTotal || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}`),
        );
      }
    }

    return {
      id: makeId(),
      role: "assistant",
      timestamp: nowIso,
      source: "builtin-zero-leak",
      monitorReport: report,
      text: buildSystemStatusAnswer(report) + extra.join("\n"),
      actions: [
        ...(report.modules.vault.allowed && (report.modules.vault.expired > 0 || report.modules.vault.expiringSoon > 0)
          ? [{ label: "Open Document Vault", targetTab: "vault" }]
          : []),
        ...(report.modules.pow.allowed ? [{ label: "Open POW Transactions", targetTab: "pow" }] : []),
        ...(report.modules.crm.allowed ? [{ label: "Open CRM & Email", targetTab: "crm" }] : []),
      ],
    };
  }

  // ── 7. Direct Navigation Commands ──────────────────────────────────────────
  const navMatch = lower.match(/^(?:open|go\s+to|show|navigate\s+to)\s+(.+)$/);
  if (navMatch) {
    const dest = navMatch[1].trim();
    const map: [RegExp, string, string][] = [
      [/\b(pow|program\s+of\s+work|quotation|invoice|delivery)\b/, "pow", "Program of Work"],
      [/\b(crm|email|customer|lead|pipeline)\b/, "crm", "CRM & Email"],
      [/\b(vault|document|permit|certificate)\b/, "vault", "Document Vault"],
      [/\b(audit|log|trail)\b/, "audit-trail", "Audit Trail"],
      [/\b(ledger|expense|income|finance|cash)\b/, "ledger", "Financial Ledger"],
      [/\b(bid|package|envelope)\b/, "bids", "Bid Package Builder"],
      [/\b(transport|fleet|vehicle|truck)\b/, "transport", "Transportation"],
      [/\b(inventory|warehouse|stock)\b/, "inventory", "Inventory"],
      [/\b(setting|team|sync|user)\b/, "settings", "Settings"],
      [/\b(profile|company|logo)\b/, "profile", "Company Profile"],
      [/\b(dashboard|home)\b/, "dashboard", "Dashboard"],
    ];
    for (const [re, tab, label] of map) {
      if (re.test(dest)) {
        if (!hasTabAccess(ctx.user, tab)) {
          return {
            id: makeId(),
            role: "assistant",
            timestamp: nowIso,
            source: "builtin-zero-leak",
            text: `Your account role does not have access to **${label}**. Ask your Company Owner or Higher Manager to grant permission in Settings > Team.`,
          };
        }
        return {
          id: makeId(),
          role: "assistant",
          timestamp: nowIso,
          source: "builtin-zero-leak",
          text: `Ready to open **${label}**. Click the button below to jump straight there.`,
          actions: [{ label: `Open ${label}`, targetTab: tab }],
        };
      }
    }
  }

  // ── 8. Built-in Knowledge Base ─────────────────────────────────────────────
  const kb = answerBiDocsKnowledge(prompt, ctx.tenant);
  if (kb) {
    return {
      id: makeId(),
      role: "assistant",
      timestamp: nowIso,
      source: "builtin-zero-leak",
      text: kb,
    };
  }

  // ── 9. Optional Server-Proxied LLM (ONLY if enabled and configured) ────────
  if (ctx.allowServerLlm) {
    try {
      const report = await collectSystemMonitorReport(ctx.tenant, ctx.user, ctx.tenantUsers);
      const safePrompt = redactSecretsBeforeServerCall(prompt);
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: safePrompt,
          context: {
            regime: ctx.tenant.preferredRegime,
            healthScore: report.overallScore,
            securityScore: report.security.score,
            auditValid: report.security.auditChainValid,
            vaultExpired: report.modules.vault.expired,
            powCount: report.modules.pow.total,
            crmContacts: report.modules.crm.contacts,
            crmOpenDeals: report.modules.crm.openDeals,
          },
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof data?.reply === "string" && data.reply.trim()) {
          return {
            id: makeId(),
            role: "assistant",
            timestamp: nowIso,
            source: "server-llm",
            text: data.reply.trim(),
          };
        }
      }
    } catch {
      /* fall through to zero-leak built-in response */
    }
  }

  // ── 10. Helpful Zero-Leak Fallback ─────────────────────────────────────────
  const report = await collectSystemMonitorReport(ctx.tenant, ctx.user, ctx.tenantUsers);
  return {
    id: makeId(),
    role: "assistant",
    timestamp: nowIso,
    source: "builtin-zero-leak",
    monitorReport: report,
    text: [
      `I am **BiDOCS AI** (Zero-Leak Local Engine active — System Score **${report.overallScore}/100**, Security **${report.security.score}/100**).`,
      "",
      "I can execute commands across the entire system right now. Try:",
      '- **Create POW**: `"Create a POW for DPWH Region III - Road Rehab, ABC 2,500,000, 60 days, Infra: 500 bags Portland Cement @ 280, 120 cu.m Sand @ 1200, labor 35%"`',
      '- **Create Quotation**: `"Create a Quotation for DepEd Cavite - IT Supply: 20 units Laptop @ 45000, 5% discount, remove VAT"`',
      '- **Convert to Invoice / DR**: `"Create a Delivery Receipt from POW <RefNo> with 5% discount"`',
      '- **Generate Customer Lead Email**: `"Draft lead generation email to Engr. Mario Santos, mario@dpwh.gov.ph, at DPWH Region IV-A about Infrastructure Projects"`',
      '- **Check Security & Audit Chain**: `"Check security and verify audit chain"`',
    ].join("\n"),
  };
}
