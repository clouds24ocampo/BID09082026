/**
 * BiDOCS AI Customer Outreach, Lead Generation & Customer Alignment Engine.
 * Integrates natively with BiDOCS's existing RA 10173-compliant CRM (`crmStore`, `crmCore`, `crmSend`)
 * and saved POW/Quotation records (`powRegistry`) — zero duplicate storage, zero personal data in audit trails.
 */
import type { Tenant, User } from "../types";
import { hasTabAccess } from "../types";
import {
  createRecord,
  listRecords,
  listSuppressions,
  updateRecord,
  type Actor,
} from "./crmStore";

const isEmailSuppressed = (tenantId: string, email: string): boolean => {
  const target = normEmail(email);
  if (!target) return false;
  return listSuppressions(tenantId).some((s) => !s.lifted && normEmail(s.email) === target);
};
import {
  isValidEmail,
  manilaDate,
  normEmail,
  type Contact,
  type PartyKind,
} from "./crmCore";
import {
  buildEml,
  buildMailto,
  emlFileName,
  type OutgoingMessage,
} from "./crmSend";
import { findPowByTrackingId, listSavedPows } from "./powRegistry";
import { MODE_LABEL } from "./powDocs";
import { parsePesos } from "./ledgerMoney";

export type CustomerEmailGoal =
  | "lead_generation"
  | "proposal_alignment"
  | "follow_up"
  | "delivery_billing";

export const EMAIL_GOAL_LABEL: Record<CustomerEmailGoal, string> = {
  lead_generation: "Lead Generation & Introduction",
  proposal_alignment: "Quotation / POW Proposal Alignment",
  follow_up: "Customer Follow-Up & Scope Alignment",
  delivery_billing: "Delivery & Invoice Alignment",
};

export interface DraftCustomerEmailInput {
  goal: CustomerEmailGoal;
  recipientName?: string;
  recipientEmail?: string;
  organizationName?: string;
  projectOrTopic?: string;
  /** Optional POW / Quotation refNo or trackingNumber to pull real totals & scope into the email. */
  powRefOrTracking?: string;
  customNote?: string;
  /** Save as reusable CRM Template and/or log as queued CRM Send Log entry. */
  saveAsTemplate?: boolean;
  queueInSendLog?: boolean;
  addContactIfMissing?: boolean;
}

export interface GeneratedCustomerEmail {
  ok: true;
  goal: CustomerEmailGoal;
  goalLabel: string;
  toEmail: string;
  toName: string;
  organizationName: string;
  subject: string;
  body: string;
  mailtoUrl: string;
  mailtoTooLong: boolean;
  emlContent: string;
  emlFilename: string;
  templateId?: string;
  sendLogId?: string;
  contactId?: string;
  linkedPowRef?: string;
  suppressedWarning?: string;
}

export interface CrmAiActionResult {
  ok: boolean;
  summary: string;
  error?: string;
  recordId?: string;
  targetTab?: string;
  crmSection?: string;
}

const actorOf = (u: User): Actor => ({
  id: u.id,
  name: u.fullName || u.email || "Authorized User",
});

/**
 * Generates a persuasive, professional Philippine B2B / Government Procurement customer email
 * grounded strictly in real company credentials (`tenant`) and real saved POW/Quotation records.
 */
export function draftAndSaveCustomerEmail(
  tenant: Tenant,
  user: User,
  input: DraftCustomerEmailInput,
): GeneratedCustomerEmail | { ok: false; error: string } {
  if (!hasTabAccess(user, "crm")) {
    return { ok: false, error: "Permission denied: your role does not have access to CRM & Email." };
  }

  const tenantId = tenant.id;
  const actor = actorOf(user);
  const cleanEmail = (input.recipientEmail || "").trim().toLowerCase();

  // Resolve existing CRM contact if email or name matches
  const contacts = listRecords(tenantId, "contact").filter((c) => !c.archived);
  let matchedContact: Contact | undefined = cleanEmail
    ? contacts.find((c) => normEmail(c.email) === cleanEmail)
    : input.recipientName
      ? contacts.find((c) => c.name.toLowerCase().includes(input.recipientName!.trim().toLowerCase()))
      : undefined;

  const toEmail = cleanEmail || matchedContact?.email || "";
  const toName = (input.recipientName || matchedContact?.name || "Valued Client").trim();
  const orgName = (input.organizationName || matchedContact?.orgName || "").trim();

  // RA 10173 Suppression Check — NEVER queue or send to an opted-out email!
  let suppressedWarning: string | undefined;
  if (toEmail && isEmailSuppressed(tenantId, toEmail)) {
    suppressedWarning = `${toEmail} is on your RA 10173 Suppression / Opt-Out list. This draft was NOT queued to send.`;
  }

  // Pull real POW / Quotation data if referenced
  const linkedPow = input.powRefOrTracking
    ? findPowByTrackingId(tenantId, input.powRefOrTracking)
    : null;
  const powSummary = linkedPow
    ? listSavedPows(tenantId).find((p) => p.scope === linkedPow.scope)
    : undefined;

  const companyName = tenant.companyName || "Our Company";
  const signatoryName = tenant.authorizedSignatory?.name || user.fullName || "Authorized Representative";
  const signatoryTitle = tenant.authorizedSignatory?.title || "Authorized Managing Officer";
  const credentialsLine = [
    tenant.philgepsPlatinumNo ? `PhilGEPS Platinum: ${tenant.philgepsPlatinumNo}` : "",
    tenant.pcabLicenseNo ? `PCAB License: ${tenant.pcabLicenseNo}${tenant.pcabCategory ? ` (${tenant.pcabCategory})` : ""}` : "",
    tenant.tin ? `TIN: ${tenant.tin}` : "",
  ]
    .filter(Boolean)
    .join(" | ");

  const topic =
    input.projectOrTopic?.trim() ||
    linkedPow?.title ||
    (orgName ? `Upcoming Projects & Procurement Requirements for ${orgName}` : "Upcoming Procurement & Supply Requirements");

  const amountStr = linkedPow?.grandTotal
    ? `₱${linkedPow.grandTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}`
    : "";

  let subject = "";
  let body = "";

  const salutation = `Dear ${toName},`;
  const signoff = [
    "Best regards,",
    "",
    signatoryName,
    signatoryTitle,
    companyName,
    tenant.address || "",
    credentialsLine,
  ]
    .filter((l, idx) => l !== "" || idx === 1)
    .join("\n");

  const extraNote = input.customNote?.trim() ? `\n${input.customNote.trim()}\n` : "";

  switch (input.goal) {
    case "lead_generation": {
      subject = `Company Introduction & Accreditation — ${companyName}${orgName ? ` for ${orgName}` : ""}`;
      body = [
        salutation,
        "",
        `Warm greetings from ${companyName}!`,
        "",
        `We are reaching out to introduce our firm${orgName ? ` to ${orgName}` : ""} as a reliable, compliant partner for ${topic}.`,
        "",
        `Why organizations work with ${companyName}:`,
        `- Full statutory compliance under Philippine procurement standards (${tenant.preferredRegime === "RA_9184" ? "RA 9184" : "RA 12009 NGPA & RA 9184"})`,
        `- Transparent, itemized Programs of Work (POW) and competitive Quotations with flexible commercial alignment`,
        `- Timely mobilization, verified quality assurance, and complete documentation support`,
        ...(credentialsLine ? [`- Verified Credentials: ${credentialsLine}`] : []),
        extraNote,
        `We would appreciate a brief 15-minute alignment call or the opportunity to be included in your accredited vendor / RFQ list. Simply reply to this email with your upcoming requirements or preferred schedule, and we will promptly prepare a tailored quotation.`,
        "",
        signoff,
      ].join("\n");
      break;
    }

    case "proposal_alignment": {
      const docLabel = linkedPow ? MODE_LABEL[linkedPow.docMode] : "Quotation / Program of Work";
      subject = `${docLabel}${linkedPow?.refNo ? ` (${linkedPow.refNo})` : ""} — ${topic}`;
      body = [
        salutation,
        "",
        `Thank you for the opportunity to submit our ${docLabel} for ${topic}${orgName ? ` (${orgName})` : ""}.`,
        "",
        "Summary of Our Proposal:",
        ...(linkedPow
          ? [
              `- Reference No.: ${linkedPow.refNo}${linkedPow.trackingNumber ? ` (Tracking ID: ${linkedPow.trackingNumber})` : ""}`,
              `- Scope / Line Items: ${linkedPow.itemCount} itemized deliverable${linkedPow.itemCount === 1 ? "" : "s"}`,
              ...(amountStr ? [`- Total Contract / Quoted Amount: ${amountStr}`] : []),
              `- Delivery / Completion Period: ${linkedPow.deliveryPeriod || "Per agreed schedule"}`,
            ]
          : [
              `- Project / Requirement: ${topic}`,
              `- Prepared by: ${companyName}`,
            ]),
        extraNote,
        `To ensure full alignment with your budget, technical specifications, and delivery timeline, please let us know if you need any technical clarifications, value-engineering adjustments, or commercial refinements prior to award / PO issuance.`,
        "",
        `We look forward to your feedback and to working closely with your team.`,
        "",
        signoff,
      ].join("\n");
      break;
    }

    case "follow_up": {
      subject = `Following Up & Aligning on ${topic}${linkedPow?.refNo ? ` (${linkedPow.refNo})` : ""}`;
      body = [
        salutation,
        "",
        `I hope this message finds you well. I am following up regarding ${topic}${linkedPow?.refNo ? ` (Ref: ${linkedPow.refNo})` : ""} to check if your team has any questions or needs updated terms from our side.`,
        ...(amountStr ? ["", `For quick reference, our latest submission reflects ${linkedPow?.itemCount ?? 0} line item(s) totaling ${amountStr}.`] : []),
        extraNote,
        `We are committed to aligning smoothly with your timeline, specifications, and commercial budget. Let us know a convenient time for a quick call or reply directly with any adjustments you would like us to prepare.`,
        "",
        signoff,
      ].join("\n");
      break;
    }

    case "delivery_billing": {
      subject = `Delivery & Billing Alignment — ${topic}${linkedPow?.refNo ? ` (${linkedPow.refNo})` : ""}`;
      body = [
        salutation,
        "",
        `We are writing to align on the delivery and billing schedule for ${topic}${orgName ? ` (${orgName})` : ""}.`,
        ...(linkedPow
          ? [
              "",
              `- Reference No.: ${linkedPow.refNo}`,
              ...(amountStr ? [`- Agreed Amount: ${amountStr}`] : []),
              ...(powSummary?.deliveryPeriod ? [`- Target Schedule: ${powSummary.deliveryPeriod}`] : []),
            ]
          : []),
        extraNote,
        `Please confirm your receiving contact person, delivery site instructions, and any final commercial adjustments so we can finalize the Delivery Receipt and Sales/Service Invoice accurately prior to dispatch.`,
        "",
        signoff,
      ].join("\n");
      break;
    }
  }

  // Optionally create CRM Contact if user supplied a new valid email
  let contactId = matchedContact?.id;
  if (input.addContactIfMissing && toEmail && isValidEmail(toEmail) && !matchedContact) {
    const created = createRecord(
      tenantId,
      "contact",
      {
        name: toName,
        email: toEmail,
        phone: "",
        position: "",
        orgName: orgName || undefined,
        kind: /dpwh|deped|doh|lgu|municipality|city of|province|barangay|gov\.ph/i.test(`${orgName} ${toEmail}`)
          ? "PROCURING_ENTITY"
          : "CLIENT",
        tags: ["ai-prospect", input.goal],
        source: "BiDOCS AI Outreach",
        consent: { status: "NOT_GIVEN", source: "", at: "" },
      },
      actor,
    );
    if (created.ok) {
      contactId = created.value.id;
      matchedContact = created.value;
    }
  }

  // Optionally save reusable CRM Template
  let templateId: string | undefined;
  if (input.saveAsTemplate) {
    const tplRes = createRecord(
      tenantId,
      "tpl",
      {
        name: `AI ${EMAIL_GOAL_LABEL[input.goal]} — ${topic.slice(0, 42)}`,
        subject,
        body,
      },
      actor,
    );
    if (tplRes.ok) templateId = tplRes.value.id;
  }

  // Optionally log in CRM Send Log (only when valid email & NOT suppressed)
  let sendLogId: string | undefined;
  if (input.queueInSendLog && toEmail && isValidEmail(toEmail) && !suppressedWarning) {
    const logRes = createRecord(
      tenantId,
      "log",
      {
        toEmail,
        contactId: contactId || "ai-direct",
        subject,
        body,
        purpose: input.goal === "lead_generation" ? "MARKETING" : "DIRECT",
        status: "QUEUED",
        channel: "MAILTO",
      },
      actor,
    );
    if (logRes.ok) sendLogId = logRes.value.id;
  }

  const msg: OutgoingMessage = {
    fromName: companyName,
    to: toEmail || "client@example.com",
    subject,
    body,
  };
  const mailto = buildMailto(msg);
  const emlContent = buildEml(msg);

  return {
    ok: true,
    goal: input.goal,
    goalLabel: EMAIL_GOAL_LABEL[input.goal],
    toEmail,
    toName,
    organizationName: orgName,
    subject,
    body,
    mailtoUrl: mailto.url,
    mailtoTooLong: mailto.tooLong,
    emlContent,
    emlFilename: emlFileName(subject),
    templateId,
    sendLogId,
    contactId,
    linkedPowRef: linkedPow?.refNo,
    suppressedWarning,
  };
}

/**
 * Adds a new lead/contact (and optional organization) directly into BiDOCS CRM from a command.
 */
export function addLeadFromCommand(
  tenant: Tenant,
  user: User,
  command: string,
): CrmAiActionResult {
  if (!hasTabAccess(user, "crm")) {
    return { ok: false, summary: "", error: "Permission denied: your role does not have access to CRM." };
  }

  const emailMatch = command.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  const email = emailMatch ? emailMatch[0].toLowerCase() : "";
  const phoneMatch = command.match(/(?:\+63|09)\d[\d\s-]{7,12}/);
  const phone = phoneMatch ? phoneMatch[0].trim() : "";

  if (!email && !phone) {
    return {
      ok: false,
      summary: "",
      error: 'Please include an email address or phone number. Example: "Add lead Engr. Mario Santos, mario@dpwh.gov.ph, DPWH Region IV-A"',
    };
  }

  // Strip command prefix and email/phone to extract name & org
  const cleaned = command
    .replace(/^(?:add|create|new|save)\s+(?:a\s+)?(?:lead|contact|prospect|customer|client)\s*[:,-]?\s*/i, "")
    .replace(emailMatch ? emailMatch[0] : "", "")
    .replace(phoneMatch ? phoneMatch[0] : "", "")
    .trim();

  const parts = cleaned
    .split(/[,;|\n]+|\s+at\s+|\s+from\s+/i)
    .map((p) => p.trim())
    .filter((p) => p.length > 1);

  const name = parts[0] || (email ? email.split("@")[0].replace(/[._-]+/g, " ") : "New Prospect");
  const orgName = parts[1] || "";
  const kind: PartyKind = /dpwh|deped|doh|lgu|municipality|city|province|gov\.ph|procuring/i.test(command)
    ? "PROCURING_ENTITY"
    : /supplier|vendor/i.test(command)
      ? "SUPPLIER"
      : "CLIENT";

  const actor = actorOf(user);
  let orgId: string | undefined;
  if (orgName) {
    const existingOrg = listRecords(tenant.id, "org").find(
      (o) => !o.archived && o.name.toLowerCase() === orgName.toLowerCase(),
    );
    if (existingOrg) {
      orgId = existingOrg.id;
    } else {
      const orgRes = createRecord(
        tenant.id,
        "org",
        { name: orgName, kind, address: "", tags: ["ai-added"] },
        actor,
      );
      if (orgRes.ok) orgId = orgRes.value.id;
    }
  }

  const res = createRecord(
    tenant.id,
    "contact",
    {
      name,
      email,
      phone,
      position: "",
      orgId,
      orgName: orgName || undefined,
      kind,
      tags: ["ai-lead"],
      source: "BiDOCS AI",
      consent: { status: "NOT_GIVEN", source: "", at: "" },
    },
    actor,
  );

  if (!res.ok) {
    return { ok: false, summary: "", error: res.errors.join(" ") };
  }

  return {
    ok: true,
    recordId: res.value.id,
    targetTab: "crm",
    crmSection: "contacts",
    summary: `Added lead **${res.value.name}**${email ? ` (${email})` : ""}${orgName ? ` at **${orgName}**` : ""} to CRM Contacts. You can now draft a lead-generation or proposal-alignment email for them.`,
  };
}

/**
 * Creates a sales pipeline deal in BiDOCS CRM from a natural-language command.
 */
export function addDealFromCommand(
  tenant: Tenant,
  user: User,
  command: string,
): CrmAiActionResult {
  if (!hasTabAccess(user, "crm")) {
    return { ok: false, summary: "", error: "Permission denied: your role does not have access to CRM." };
  }

  const valMatch = command.match(/(?:worth|value|amount|for|php|₱)\s*₱?\s*([\d,]+(?:\.\d+)?)\s*(k|m)?/i);
  let pesos = 0;
  if (valMatch) {
    pesos = parseFloat(valMatch[1].replace(/,/g, "")) || 0;
    if (valMatch[2]?.toLowerCase() === "k") pesos *= 1_000;
    if (valMatch[2]?.toLowerCase() === "m") pesos *= 1_000_000;
  }

  const title = command
    .replace(/^(?:add|create|new)\s+(?:a\s+)?(?:crm\s+)?deal\s*(?:for)?\s*[:,-]?\s*/i, "")
    .replace(/(?:worth|value|amount)\s*(?:php|₱)?\s*[\d,]+(?:\.\d+)?\s*[km]?/i, "")
    .trim();

  if (!title) {
    return {
      ok: false,
      summary: "",
      error: 'Please provide a deal title. Example: "Create deal DepEd Cavite IT Supply worth 1,800,000"',
    };
  }

  const res = createRecord(
    tenant.id,
    "deal",
    {
      title,
      stage: "LEAD",
      valueCents: parsePesos(pesos) ?? 0,
      expectedClose: manilaDate(new Date(Date.now() + 30 * 86400 * 1000)),
    },
    actorOf(user),
  );

  if (!res.ok) return { ok: false, summary: "", error: res.errors.join(" ") };

  return {
    ok: true,
    recordId: res.value.id,
    targetTab: "crm",
    crmSection: "pipeline",
    summary: `Created CRM pipeline deal **${res.value.title}** (Stage: Lead, Value: ₱${pesos.toLocaleString("en-US", { minimumFractionDigits: 2 })}).`,
  };
}

/**
 * Attempts to send a customer email through the optional server-side email relay (`POST /api/crm/send`).
 * Marks the CRM Send Log as SENT_BY_PROVIDER on success, or returns a clear message if no server relay is configured.
 */
export async function sendEmailViaServerRelay(
  tenant: Tenant,
  user: User,
  email: Pick<GeneratedCustomerEmail, "toEmail" | "subject" | "body" | "sendLogId">,
): Promise<{ ok: boolean; message: string }> {
  if (!email.toEmail || !isValidEmail(email.toEmail)) {
    return { ok: false, message: "Enter a valid recipient email address before sending." };
  }
  if (isEmailSuppressed(tenant.id, email.toEmail)) {
    return { ok: false, message: `${email.toEmail} is on your RA 10173 Suppression list and cannot be emailed.` };
  }

  try {
    const res = await fetch("/api/crm/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: email.toEmail,
        subject: email.subject,
        body: email.body,
        fromName: tenant.companyName || "BiDOCS",
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        message:
          data?.error ||
          "Direct server email sending is not configured yet. Use 'Open Mail App' or 'Download .eml' right now, or set BIDOCS_EMAIL_PROVIDER + BIDOCS_EMAIL_API_KEY on the server.",
      };
    }
    if (email.sendLogId) {
      const existing = listRecords(tenant.id, "log").find((l) => l.id === email.sendLogId);
      if (existing) {
        updateRecord(
          tenant.id,
          "log",
          existing.id,
          { status: "SENT_MANUALLY", channel: "PROVIDER", sentAt: new Date().toISOString() },
          actorOf(user),
          existing.revision,
        );
      }
    }
    return { ok: true, message: `Email sent successfully to ${email.toEmail} via server relay.` };
  } catch {
    return {
      ok: false,
      message: "Could not reach /api/crm/send. Use 'Open Mail App' or 'Download .eml' to send immediately.",
    };
  }
}

export const OPEN_CRM_TAB_KEY = "bidocs_open_crm_tab";

export function queueOpenCrmTab(section: string): void {
  try {
    sessionStorage.setItem(OPEN_CRM_TAB_KEY, section);
  } catch {
    /* ignore */
  }
}

export function consumeOpenCrmTab(): string | null {
  try {
    const val = sessionStorage.getItem(OPEN_CRM_TAB_KEY);
    if (val) sessionStorage.removeItem(OPEN_CRM_TAB_KEY);
    return val;
  } catch {
    return null;
  }
}
