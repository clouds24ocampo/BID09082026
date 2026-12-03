import { describe, it, expect, beforeEach } from "vitest";
import type { Tenant, User } from "../../types";
import {
  parsePowCommand,
  createDocumentFromAiSpec,
  parseLineItemSegment,
} from "../bidocsAiDocuments";
import {
  draftAndSaveCustomerEmail,
  addLeadFromCommand,
  addDealFromCommand,
} from "../bidocsAiCrm";
import {
  runBiDocsAiCommand,
  redactSecretsBeforeServerCall,
} from "../bidocsAiEngine";
import { collectSystemMonitorReport } from "../bidocsSystemMonitor";
import { listSavedPows } from "../powRegistry";
import { getAuditLogs } from "../auditStore";
import { listRecords as listCrmRecords, suppressEmail } from "../crmStore";

// Minimal in-memory Storage polyfill for Node/Vitest environment
function installMemoryStorage() {
  const map = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    key(i: number) {
      return Array.from(map.keys())[i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
  };
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
  Object.defineProperty(globalThis, "sessionStorage", { value: storage, configurable: true, writable: true });
  return storage;
}

const TENANT: Tenant = {
  id: "tenant-ai-test",
  companyName: "Quantum Builders Corp.",
  brandCode: "QBC",
  brandColor: "#0284c7",
  tin: "123-456-789-000",
  secDtiRegNo: "SEC-2024-00112",
  pcabLicenseNo: "PCAB-AAA-99881",
  pcabCategory: "AAA - General Building",
  philgepsPlatinumNo: "PLATINUM-2026-554433",
  address: "Makati City, Metro Manila",
  authorizedSignatory: {
    name: "Engr. Maria Clara",
    title: "President & AMO",
    tin: "987-654-321",
  },
  preferredRegime: "RA_12009_NGPA",
  primaryProcurementType: "INFRASTRUCTURE",
  createdAt: "2026-01-01T00:00:00Z",
};

const OWNER: User = {
  id: "user-owner",
  tenantId: TENANT.id,
  email: "owner@qbc.ph",
  fullName: "Engr. Maria Clara",
  role: "COMPANY_OWNER",
};

const VIEWER: User = {
  id: "user-viewer",
  tenantId: TENANT.id,
  email: "viewer@qbc.ph",
  fullName: "Read Only Auditor",
  role: "VIEWER",
};

beforeEach(() => {
  installMemoryStorage();
});

describe("BiDOCS AI — On-Command POW, Quotation, Invoice & DR Creation", () => {
  it("parses individual line item segments accurately", () => {
    expect(parseLineItemSegment("500 bags Portland Cement @ 280")).toEqual({
      description: "Portland Cement",
      quantity: 500,
      unit: "bags",
      unitPrice: 280,
    });
    expect(parseLineItemSegment("20 units Dell Latitude (i7 16GB) at ₱45,000")).toEqual({
      description: "Dell Latitude",
      brandModel: "i7 16GB",
      quantity: 20,
      unit: "units",
      unitPrice: 45000,
    });
  });

  it("creates an Infra POW with items, labor, manual ABC, auto Ref No., and Audit Trail log", () => {
    const cmd =
      "Create a POW for DPWH Region III - Road Rehabilitation, ABC 2,500,000, 60 days, Infra: 500 bags Portland Cement @ 280, 120 cu.m Washed Sand @ 1200, labor 35%";
    const spec = parsePowCommand(cmd);
    expect(spec.mode).toBe("POW");
    expect(spec.category).toBe("INFRA");
    expect(spec.abcMode).toBe("manual");
    expect(spec.manualAbc).toBe(2500000);
    expect(spec.items).toHaveLength(2);
    expect(spec.labor?.enabled).toBe(true);
    expect(spec.labor?.percentage).toBe(35);

    const res = createDocumentFromAiSpec(TENANT, OWNER, spec);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.refNo).toMatch(/^DPW-\d{8}-\d{4}$/);
    expect(res.itemCount).toBe(2);
    expect(res.grandTotal).toBeGreaterThan(284000);
    expect(res.abcAmount).toBe(2500000);

    const saved = listSavedPows(TENANT.id);
    expect(saved.some((s) => s.scope === res.scope && s.refNo === res.refNo)).toBe(true);

    const logs = getAuditLogs(TENANT.id);
    expect(logs.some((l) => l.action === "POW_CREATE" && l.entityId === res.refNo)).toBe(true);
  });

  it("creates a NON-VAT discounted Quotation and converts it to a Delivery Receipt with sudden discount", () => {
    const quotRes = createDocumentFromAiSpec(
      TENANT,
      OWNER,
      parsePowCommand(
        "Create a Quotation for DepEd Cavite - IT Supply: 10 units Laptop @ 40000, 5% discount, remove VAT",
      ),
    );
    expect(quotRes.ok).toBe(true);
    if (!quotRes.ok) return;
    expect(quotRes.vatable).toBe(false);
    expect(quotRes.discountAmount).toBeGreaterThan(0);

    const drRes = createDocumentFromAiSpec(
      TENANT,
      OWNER,
      parsePowCommand(`Create a Delivery Receipt from quotation ${quotRes.refNo} with 10% discount`),
    );
    expect(drRes.ok).toBe(true);
    if (!drRes.ok) return;
    expect(drRes.mode).toBe("DELIVERY_RECEIPT");
    expect(drRes.itemCount).toBe(1);
    expect(drRes.discountAmount).toBeGreaterThan(0);
    expect(drRes.grandTotal).toBeLessThan(quotRes.grandTotal);
  });

  it("blocks unauthorized VIEWER accounts from creating POW documents", () => {
    const res = createDocumentFromAiSpec(
      TENANT,
      VIEWER,
      parsePowCommand("Create a POW for DPWH - Test: 10 bags Cement @ 250"),
    );
    expect(res.ok).toBe(false);
  });
});

describe("BiDOCS AI — Customer Email Lead Generation, Alignment & CRM", () => {
  it("drafts lead-generation email with company credentials, adds contact, template, and send log", () => {
    const email = draftAndSaveCustomerEmail(TENANT, OWNER, {
      goal: "lead_generation",
      recipientName: "Engr. Mario Santos",
      recipientEmail: "mario@dpwh.gov.ph",
      organizationName: "DPWH Region IV-A",
      projectOrTopic: "Road & Drainage Infrastructure",
      saveAsTemplate: true,
      queueInSendLog: true,
      addContactIfMissing: true,
    });
    expect(email.ok).toBe(true);
    if (!email.ok) return;
    expect(email.body).toContain("Quantum Builders Corp.");
    expect(email.body).toContain("PLATINUM-2026-554433");
    expect(email.body).toContain("PCAB-AAA-99881");
    expect(email.templateId).toBeTruthy();
    expect(email.sendLogId).toBeTruthy();
    expect(email.contactId).toBeTruthy();
    expect(email.mailtoUrl).toContain("mailto:mario@dpwh.gov.ph");
    expect(email.emlContent).toContain("X-Unsent: 1");

    expect(listCrmRecords(TENANT.id, "contact")).toHaveLength(1);
    expect(listCrmRecords(TENANT.id, "tpl")).toHaveLength(1);
    expect(listCrmRecords(TENANT.id, "log")).toHaveLength(1);
  });

  it("respects RA 10173 suppression list and refuses to queue opted-out customer emails", () => {
    suppressEmail(TENANT.id, "optout@client.ph", "UNSUBSCRIBED", "Email reply", {
      id: OWNER.id,
      name: OWNER.fullName,
    });
    const email = draftAndSaveCustomerEmail(TENANT, OWNER, {
      goal: "follow_up",
      recipientName: "Opted Out Client",
      recipientEmail: "optout@client.ph",
      queueInSendLog: true,
    });
    expect(email.ok).toBe(true);
    if (!email.ok) return;
    expect(email.suppressedWarning).toMatch(/Suppression/i);
    expect(email.sendLogId).toBeUndefined();
    expect(listCrmRecords(TENANT.id, "log")).toHaveLength(0);
  });

  it("adds CRM leads and pipeline deals from natural-language commands", () => {
    const lead = addLeadFromCommand(
      TENANT,
      OWNER,
      "Add lead Engr. Jose Rizal, jose@lgu.gov.ph, Municipality of Calamba",
    );
    expect(lead.ok).toBe(true);
    expect(listCrmRecords(TENANT.id, "contact")).toHaveLength(1);
    expect(listCrmRecords(TENANT.id, "org")).toHaveLength(1);

    const deal = addDealFromCommand(
      TENANT,
      OWNER,
      "Create deal Calamba Solar Streetlights worth 1,800,000",
    );
    expect(deal.ok).toBe(true);
    const deals = listCrmRecords(TENANT.id, "deal");
    expect(deals).toHaveLength(1);
    expect(deals[0].valueCents).toBe(180_000_000);
  });
});

describe("BiDOCS AI — Unified Engine, Security Monitoring & Secret Redaction", () => {
  it("verifies audit chain, runs security monitor, and executes end-to-end AI commands", async () => {
    const powResp = await runBiDocsAiCommand(
      "Create a POW for DOH Central - Medical Equipment: 5 units Patient Monitor @ 65000",
      { tenant: TENANT, user: OWNER, tenantUsers: [OWNER, VIEWER] },
    );
    expect(powResp.createdDocument?.ok).toBe(true);
    expect(powResp.source).toBe("builtin-zero-leak");

    const emailResp = await runBiDocsAiCommand(
      `Email customer buyer@doh.gov.ph to align on POW ${powResp.createdDocument!.refNo}`,
      { tenant: TENANT, user: OWNER, tenantUsers: [OWNER, VIEWER] },
    );
    expect(emailResp.generatedEmail?.ok).toBe(true);
    expect(emailResp.generatedEmail?.linkedPowRef).toBe(powResp.createdDocument!.refNo);

    const secResp = await runBiDocsAiCommand("Check security and verify audit chain", {
      tenant: TENANT,
      user: OWNER,
      tenantUsers: [OWNER, VIEWER],
    });
    expect(secResp.monitorReport?.security.auditChainValid).toBe(true);
    expect(secResp.text).toContain("BiDOCS Security & Integrity Report");

    const monitor = await collectSystemMonitorReport(TENANT, OWNER, [OWNER, VIEWER]);
    expect(monitor.modules.pow.total).toBe(1);
    expect(monitor.modules.crm.contacts).toBe(1);
    expect(monitor.security.auditChainValid).toBe(true);
  });

  it("redacts API keys, JWTs, and passwords before any optional server LLM call", () => {
    const cleaned = redactSecretsBeforeServerCall(
      "Help with key sk-proj-1234567890abcdefghij and sb_secret_abc12345 and password=SuperSecret99",
    );
    expect(cleaned).not.toContain("sk-proj-1234567890abcdefghij");
    expect(cleaned).not.toContain("sb_secret_abc12345");
    expect(cleaned).not.toContain("SuperSecret99");
    expect(cleaned).toContain("[REDACTED_TOKEN]");
    expect(cleaned).toContain("password=[REDACTED]");
  });
});
