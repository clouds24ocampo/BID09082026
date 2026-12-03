/**
 * J.A.M.A.I <-> BiDOCS Live Local Loopback Bridge (127.0.0.1:8000)
 * Connects BiDOCS directly to AI #19 Athena — ALL 18 Branches of Philippine Law,
 * Plain-Language Legal Jargon Decoder, Live Outbound PH Law Research & BiDOCS Bid Audit.
 */

export const JAMAI_BASE_URL = "http://127.0.0.1:8000";

export interface PhLawDomain {
  id: string;
  name: string;
  key_statutes: string[];
  plain_summary: string;
  lawful_advantage: string;
  agency_portal?: { title: string; url: string };
}

export interface GlossaryItem {
  domain?: string;
  term: string;
  plain_meaning: string;
  advantage: string;
}

export interface PhLawSearchResult {
  query: string;
  jurisdiction: string;
  matched_domains?: PhLawDomain[];
  glossary_matches: GlossaryItem[];
  live_excerpt?: string;
  web_results: Array<{ title: string; url: string; snippet: string }>;
  official_ph_portals: Array<{ title: string; url: string; snippet: string }>;
  disclaimer: string;
}

export interface BidCompliancePayload {
  project_title: string;
  procurement_type: "goods" | "infrastructure" | "consulting";
  abc: number;
  bid_amount: number;
  slcc_amount: number;
  current_assets: number;
  current_liabilities: number;
  outstanding_works: number;
  documents: string[];
}

export interface BidComplianceReport {
  project_title: string;
  procurement_type: string;
  law_framework: string;
  overall_status: string;
  calculations: Record<string, number>;
  risks: Array<{ severity: string; rule: string; issue: string; fix: string }>;
  missing_documents: string[];
  strategic_advantages: string[];
  disclaimer: string;
}

export async function checkJamaiLegalOnline(): Promise<boolean> {
  try {
    const res = await fetch(`${JAMAI_BASE_URL}/health`, { method: "GET" });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchAllPhLawDomains(): Promise<{
  total_domains: number;
  total_glossary_terms: number;
  domains: PhLawDomain[];
}> {
  const res = await fetch(`${JAMAI_BASE_URL}/v1/connectors/upload/legal/domains`);
  if (!res.ok) throw new Error(`J.A.M.A.I domains error (${res.status})`);
  return res.json();
}

export async function researchPhilippineLaw(
  query: string,
  domain?: string,
): Promise<PhLawSearchResult> {
  const res = await fetch(`${JAMAI_BASE_URL}/v1/connectors/upload/legal/research`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, max_results: 5, domain: domain || undefined }),
  });
  if (!res.ok) throw new Error(`J.A.M.A.I PH Law research error (${res.status})`);
  return res.json();
}

export async function decodeLegalJargon(
  query: string,
): Promise<{ query: string; count: number; glossary_matches: GlossaryItem[]; matched_domains?: PhLawDomain[]; disclaimer: string }> {
  const res = await fetch(`${JAMAI_BASE_URL}/v1/connectors/upload/legal/explain`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new Error(`J.A.M.A.I jargon decode error (${res.status})`);
  return res.json();
}

export async function askAthenaLegal(prompt: string): Promise<{
  agent_id: string;
  display_name: string;
  response: string;
}> {
  const res = await fetch(`${JAMAI_BASE_URL}/v1/connectors/upload/team/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      agent_id: "qcc-legal-expert",
      prompt,
      execute_actions: true,
    }),
  });
  if (!res.ok) throw new Error(`Athena chat error (${res.status})`);
  return res.json();
}

export async function auditBidocsCompliance(
  payload: BidCompliancePayload,
): Promise<BidComplianceReport> {
  const res = await fetch(`${JAMAI_BASE_URL}/v1/connectors/upload/legal/bid-review`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`BiDOCS legal audit error (${res.status})`);
  return res.json();
}

export async function speakAsAthena(text: string): Promise<void> {
  const res = await fetch(`${JAMAI_BASE_URL}/v1/connectors/upload/team/speak`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agent_id: "qcc-legal-expert", text: text.slice(0, 700) }),
  });
  if (!res.ok) return;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  audio.onended = () => URL.revokeObjectURL(url);
  await audio.play();
}
