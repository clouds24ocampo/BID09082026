/**
 * J.A.M.A.I <-> BiDOCS Live Local Loopback Bridge (127.0.0.1:8000)
 * Connects BiDOCS directly to AI #19 Athena — ALL 18 Branches of Philippine Law,
 * Plain-Language Legal Jargon Decoder, Live Outbound PH Law Research & BiDOCS Bid Audit.
 */

import { isLocalLoopbackOrigin } from "./safeUrl";

export const JAMAI_BASE_URL = "http://127.0.0.1:8000";

function assertLocalBridgeAllowed(): void {
  if (!isLocalLoopbackOrigin()) {
    throw new Error("Local J.A.M.A.I bridge is disabled on online deployments.");
  }
}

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
  verbatim_statutes?: Array<{
    statute_id: string;
    title: string;
    branch: string;
    url: string;
    excerpt: string;
  }>;
  critical_deadlines?: Array<{
    branch: string;
    rule: string;
    deadline: string;
    advantage: string;
  }>;
  live_excerpt?: string;
  web_results: Array<{ title: string; url: string; snippet: string }>;
  official_ph_portals: Array<{ title: string; url: string; snippet: string }>;
  disclaimer: string;
}

export interface PhLawCorpusStats {
  total_statutes: number;
  total_chunks: number;
  total_chars: number;
  branches_covered: string[];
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
  if (!isLocalLoopbackOrigin()) return false;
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
  assertLocalBridgeAllowed();
  const res = await fetch(`${JAMAI_BASE_URL}/v1/connectors/upload/legal/domains`);
  if (!res.ok) throw new Error(`J.A.M.A.I domains error (${res.status})`);
  return res.json();
}

export async function fetchPhLawCorpusStats(): Promise<PhLawCorpusStats> {
  assertLocalBridgeAllowed();
  const res = await fetch(`${JAMAI_BASE_URL}/v1/connectors/upload/legal/corpus`);
  if (!res.ok) throw new Error(`J.A.M.A.I corpus stats error (${res.status})`);
  return res.json();
}

export async function learnNewPhLaw(citationOrUrl: string): Promise<{
  learned: boolean;
  citation: string;
  title: string;
  chunks: number;
  chars: number;
  url: string;
}> {
  assertLocalBridgeAllowed();
  const res = await fetch(`${JAMAI_BASE_URL}/v1/connectors/upload/legal/learn`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ citation_or_url: citationOrUrl }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.detail || `Could not learn statute (${res.status})`);
  }
  return res.json();
}

export async function researchPhilippineLaw(
  query: string,
  domain?: string,
): Promise<PhLawSearchResult> {
  assertLocalBridgeAllowed();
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
  assertLocalBridgeAllowed();
  const res = await fetch(`${JAMAI_BASE_URL}/v1/connectors/upload/legal/explain`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new Error(`J.A.M.A.I jargon decode error (${res.status})`);
  return res.json();
}

export interface JamaiAgentSummary {
  id: string;
  display_name: string;
  role_title: string;
  department: string;
}

export async function fetchAllJamaiAgents(): Promise<JamaiAgentSummary[]> {
  const res = await fetch(`${JAMAI_BASE_URL}/v1/connectors/upload/team`);
  if (!res.ok) return [];
  const data = await res.json();
  return data.agents || [];
}

export async function askJamaiFromBidocs(
  prompt: string,
  agentId?: string,
): Promise<{
  agent_id: string;
  display_name: string;
  response: string;
}> {
  const res = await fetch(`${JAMAI_BASE_URL}/v1/connectors/upload/business/ask`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      system_id: "bidocs",
      agent_id: agentId || undefined,
      prompt,
      execute_actions: true,
    }),
  });
  if (!res.ok) throw new Error(`J.A.M.A.I chat error (${res.status})`);
  return res.json();
}

export async function speakAsJamaiAgent(text: string, agentId = "qcc-legal-expert"): Promise<void> {
  const res = await fetch(`${JAMAI_BASE_URL}/v1/connectors/upload/team/speak`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agent_id: agentId, text: text.slice(0, 700) }),
  });
  if (!res.ok) return;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  audio.onended = () => URL.revokeObjectURL(url);
  await audio.play();
}

export async function askAthenaLegal(prompt: string): Promise<{
  agent_id: string;
  display_name: string;
  response: string;
}> {
  assertLocalBridgeAllowed();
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
  assertLocalBridgeAllowed();
  const res = await fetch(`${JAMAI_BASE_URL}/v1/connectors/upload/legal/bid-review`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`BiDOCS legal audit error (${res.status})`);
  return res.json();
}

export async function speakAsAthena(text: string): Promise<void> {
  if (!isLocalLoopbackOrigin()) return;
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
