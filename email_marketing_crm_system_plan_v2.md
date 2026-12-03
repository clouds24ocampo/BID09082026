# All-in-One Email Marketing System
## Development Plan • Architecture • Security • Email Infrastructure • CRM • Easy Email Setup
**Version 2.1 — 2026-11-19** (v1.0 + CRM, customer-service notes, easy email setup, reports, processes, responsive design, Template Studio)

---

## 1. Executive Summary

This document describes the complete system design for an all-in-one email marketing
platform capable of:

- Sending **thousands of emails with one click** using a single template
- Automatically prefixing every subject line with a **random alphanumeric serial**
  (e.g. `X7K2-9PQ4: Your Special Offer`)
- Maintaining **maximum possible inbox placement** through strict deliverability
  engineering (authentication, IP/domain reputation, warmup, throttling)
- Operating a **unified inbox** where all campaign replies and direct client
  emails land in one place
- Managing full **client/CRM data** (profiles, contacts, transactions, files) with a unified customer timeline (§15)
- **Easy email setup**: connect, verify, and send/receive in minutes through a guided wizard (§14)
- **Customer-service notes and cases** where every entry automatically records *who* entered it and the *date and time* (§16)
- **Complete reports, dashboards, and standard business processes** (§17–18)
- A **responsive, mobile-first** interface for phone, tablet, and desktop (§19)
- A **Template Studio**: create, edit, duplicate, and delete email templates with a drag-and-drop editor, pictures, and videos, with automatic checks so every email looks professional and neat (§21)
- Running **auto-reply automation** (welcome, acknowledgment, follow-up sequences)

> **Honest deliverability statement:** No sender can *guarantee* 100% inbox
> placement — the final decision belongs to the receiving provider (Gmail,
> Outlook, Yahoo). What this system does is implement every industry best
> practice so that inbox placement is consistently maximized and spam-folder
> placement is minimized to an operational anomaly.

---

## 2. System Goals & Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| R1 | One-click bulk send to 1,000–50,000 contacts using one template | Must |
| R2 | Random alphanumeric serial auto-prefixed to every subject line | Must |
| R3 | Maximum inbox placement (SPF, DKIM, DMARC, warmed IPs, throttling) | Must |
| R4 | Unified inbox for campaign replies + direct client email | Must |
| R5 | Template library with personalization (`{{name}}`, `{{company}}`) | Must |
| R6 | Automation rules (welcome, follow-up, abandoned inquiry) | Must |
| R7 | CRM with tags, segments, engagement history | Must |
| R8 | Analytics (sent/opened/clicked/replied/bounced/unsubscribed) | Must |
| R9 | Bounce, complaint, and unsubscribe handling (auto-suppression) | Must |
| R10 | Role-based access, encryption, audit logs | Must |
| R11 | Easy email setup wizard (connect, verify domain, test send/receive) | Must |
| R12 | Comprehensive customer/client records (contacts, addresses, custom fields, files) | Must |
| R13 | Customer-service notes with automatic author, date, and time; append-only | Must |
| R14 | Cases/tickets with status, priority, SLA, and full event history | Must |
| R15 | Transaction and progress tracking per customer | Must |
| R16 | Unified customer timeline (emails, notes, cases, campaigns, transactions) | Must |
| R17 | Full report catalogue, dashboards, export, scheduled delivery | Must |
| R18 | Standard business processes and workflow automation | Should |
| R19 | Responsive, mobile-first UI (PWA, accessible) | Must |
| R20 | Data privacy compliance (Philippine Data Privacy Act) and consent records | Must |
| R21 | Template Studio: create/modify/duplicate/delete templates with version history and Trash | Must |
| R22 | Pictures and videos in templates (upload or link) with automatic optimization and hosted video pages | Must |
| R23 | Automatic Email Health Score and responsive, client-tested rendering so sent emails look professional | Must |

---

## 3. System Architecture

```mermaid
flowchart LR
    subgraph U["Users"]
        ADMIN[Admin]
        AGENT[Sales / Support Agent]
    end

    subgraph APP["Application Layer (Docker containers)"]
        WEB[Web Dashboard<br/>React + Next.js]
        API[API Gateway<br/>Node.js / NestJS]
        AUTH[Auth Service<br/>JWT + RBAC]
        CAM[Campaign Service]
        TPL[Template Service]
        CRM[CRM / Contact Service]
        AUT[Automation Engine]
        SER[Serial Generator Service]
        SET[Email Setup Wizard Service]
        CASE[Cases & Notes Service]
        REP[Reports Service]
    end

    subgraph QUEUE["Message Queue"]
        MQ[(Redis / RabbitMQ<br/>campaign send queues)]
    end

    subgraph WORKER["Worker Layer (autoscaled)"]
        SND[Send Workers<br/>throttled dispatch]
        INB[Inbox Sync Worker<br/>IMAP/API polling]
        AUTO[Auto-Reply Worker]
        ANA[Analytics Worker]
    end

    subgraph DATA["Data Layer"]
        PG[(PostgreSQL<br/>contacts, campaigns)]
        CH[(ClickHouse / analytics)]
        S3[(S3 / MinIO<br/>templates, assets)]
        RD[(Redis<br/>cache, rate limits)]
    end

    subgraph EMAIL["Email Infrastructure"]
        MTA[MTA Pool<br/>dedicated IPs]
        ESP[Fallback ESP<br/>AWS SES / SendGrid]
        MON[Deliverability Monitor]
    end

    subgraph EXT["External"]
        RCPT[Recipient MX<br/>Gmail / Outlook / Yahoo]
    end

    ADMIN --> WEB --> API
    AGENT --> WEB
    API --> AUTH & CAM & TPL & CRM & AUT & SER & SET & CASE & REP
    CAM --> MQ --> SND --> MTA --> RCPT
    SND -.fallback.-> ESP
    MTA --> MON
    INB --> API
    AUTO --> MQ
    CRM & CAM --> PG
    ANA --> CH
    TPL --> S3
    API --> RD
```

### 3.1 Component Responsibilities

| Component | Responsibility |
|-----------|----------------|
| Web Dashboard | Campaign creation, contact management, unified inbox UI, analytics |
| API Gateway | REST/GraphQL, authentication, rate limiting, request validation |
| Campaign Service | Builds send batches: template + segment + serial prefix + schedule |
| Template Service | Template Studio (§21): drag-and-drop editor, CRUD with Trash and versions, media library, variable merging, Email Health Score, spam-score linting |
| Serial Generator | Cryptographically random alphanumeric subject prefix (see §7) |
| Automation Engine | Trigger/condition/action rules (drip sequences, auto-replies) |
| Send Workers | Pull batches from queue, throttle per domain/IP, dispatch via MTA |
| Inbox Sync Worker | Polls unified mailbox (IMAP/microsoft Graph/Gmail API), threads replies to contacts |
| Auto-Reply Worker | Matches rules, sends instant responses, escalates to human |
| Deliverability Monitor | Tracks bounce %, spam complaints, blocklist status, reputation scores |
| Email Setup Wizard Service | Guided mailbox/domain connection, DNS generation and checks, test send/receive, health status (§14) |
| Cases & Notes Service | Customer notes (append-only), cases, SLA timers, audit events (§16) |
| Reports Service | Report definitions, dashboards, exports, scheduled delivery (§17) |

---

## 4. Development Plan

### Phase 0 — Foundation (Week 1–2)
- [ ] Cloud account + VPC setup (AWS / DigitalOcean / Hetzner)
- [ ] Domain strategy registered (see §6.1)
- [ ] CI/CD pipeline (GitHub Actions → Docker images → registry)
- [ ] Base repo: monorepo (web / api / workers), linting, tests

### Phase 1 — Core Platform (Week 3–6)
- [ ] Auth service (email+password, TOTP 2FA, RBAC roles: admin, agent, viewer)
- [ ] CRM: contacts, custom fields, tags, CSV import/export, deduplication
- [ ] Segmentation engine (tag filters, behavior filters)
- [ ] Template library (HTML editor + variables + preview + spam-lint)
- [ ] **Template Studio**: block editor, starter gallery, brand kit, media library (images/video), versions, Trash, Email Health Score (§21)
- [ ] **Customer 360 page**: profile, multiple emails/phones/addresses, custom fields, files, quick-add, merge duplicates (§15)
- [ ] **Notes service**: append-only notes with automatic author + server timestamp, addenda, retraction with reason (§16.2)
- [ ] **Responsive shell**: mobile-first layout, design system, PWA basics (§19)

### Phase 2 — Bulk Sending Engine (Week 7–9)
- [ ] Campaign builder: select template + segment → one-click send
- [ ] Message queue + autoscaled send workers
- [ ] **Serial generator service** integrated into subject line assembly
- [ ] Throttling: per-domain rate limits, per-IP concurrency, backoff
- [ ] Bounce/complaint webhook ingestion → auto-suppression lists

### Phase 3 — Email Infrastructure (Week 8–10, parallel)
- [ ] MTA deployment (Postfix / Haraka / PowerMTA) on dedicated IPs
- [ ] DNS records: SPF, DKIM, DMARC (p=quarantine → p=reject), PTR, MTA-STS, TLS-RPT
- [ ] **IP warm-up schedule** (see §6.4)
- [ ] Deliverability monitoring dashboard
- [ ] **Easy Email Setup wizard**: OAuth connect, DNS helper/auto-connect, test send/receive, health lights (§14)

### Phase 4 — Unified Inbox + Auto-Reply (Week 11–13)
- [ ] Central mailbox(es) ingestion (all campaign replies + direct email)
- [ ] Threading: match replies to contacts & campaigns (serial prefix lookup + In-Reply-To)
- [ ] Auto-reply engine (instant acknowledgment, business hours, FAQ matching)
- [ ] Human routing/assignment UI
- [ ] **Cases/tickets**: lifecycle, SLA timers, auto-create from inbound email, escalation (§16.3)
- [ ] **Transactions + unified timeline** (§15.3–15.4)

### Phase 5 — Reports, Analytics & Hardening (Week 14–18)
- [ ] Open/click tracking (privacy-safe), conversion events
- [ ] Dashboards: per-campaign and per-domain deliverability
- [ ] **Report catalogue, dashboards, scheduled exports** (§17)
- [ ] Data privacy features: consent records, privacy request queue (§9.4, §18 P9)
- [ ] Responsive/accessibility testing on real devices (§19)
- [ ] Security audit, penetration test, backup/DR drills
- [ ] Load test: 50k sends in one click

---

## 5. System Infrastructure

### 5.1 Cloud Topology (reference: AWS)

```
Region (e.g. ap-southeast-1)
├── VPC 10.0.0.0/16
│   ├── Public subnet  → ALB (Application Load Balancer), NAT Gateway
│   ├── Private subnet A → Web (ECS/Fargate) ×2, API ×2
│   ├── Private subnet B → Workers (autoscaling 2–20), Queue (Amazon MQ / ElastiCache)
│   ├── Private subnet C → PostgreSQL (RDS Multi-AZ), ClickHouse
│   └── Storage: S3 buckets (templates, attachments, exports)
├── WAF (Web Application Firewall) in front of ALB
├── CloudWatch + Grafana → metrics, alerts
└── Terraform-managed IaC for everything
```

### 5.2 Sizing (start → scale)

| Resource | Start | Scale target (50k sends) |
|----------|-------|--------------------------|
| API/web containers | 2 × 1 vCPU / 1 GB | 4 × 2 vCPU / 4 GB |
| Send workers | 2 × 1 vCPU / 512 MB | 20 × 1 vCPU (autoscaled on queue depth) |
| PostgreSQL | db.t3.medium + Multi-AZ | db.r6g.large |
| Queue | Redis cache.t3.micro | Amazon MQ / Redis cluster mode |
| MTA | 1 dedicated IP | 4+ dedicated IPs (rotation) |

### 5.3 Data Model (key tables)

```sql
contacts (id, email, first_name, last_name, company, phone, tags[],
          status: active|bounced|unsubscribed|complained, created_at)
segments (id, name, filter_json)
templates (id, name, subject_tpl, html_body, text_body, spam_score, created_by)
campaigns (id, name, template_id, segment_id, serial_prefix_scheme,
           status: draft|queued|sending|done, stats_json, sent_at)
campaign_recipients (campaign_id, contact_id, serial_code, status,
                     sent_at, opened_at, clicked_at, replied_at)
messages (id, direction: in|out, contact_id, campaign_id, subject,
          serial_code, body_text, thread_id, assigned_to, created_at)
automation_rules (id, trigger, conditions_json, actions_json, active)
suppression_list (email, reason, source, created_at)
send_throttle (domain, max_per_hour, current_count, updated_at)  -- in Redis
```

> The expanded template, version, snapshot, and media tables are in §21.6. The CRM, notes, cases, setup, and timeline tables are defined in §14.5, §15.5, and §16.2–16.3. The original `contacts` table is superseded by `customers` + `customer_emails/phones/addresses` (a campaign recipient is a customer with a marketing-consent flag).

---

## 6. Email Infrastructure

### 6.1 Domain Strategy (critical)

| Domain | Use | Why |
|--------|-----|-----|
| `yourbrand.com` | Corporate / transactional / human replies | Main reputation asset |
| `mail-yourbrand.com` | Marketing campaigns | Protects main domain if marketing reputation dips |
| `sn-yourbrand.com` (optional 2nd) | High-volume blasts | Isolation & IP rotation |

- Use **separate subdomains/IPs per mail stream** (marketing vs. transactional).
- Never mix cold outreach with warm client mail on the same IP.

### 6.2 Authentication Records (mandatory)

```
# SPF — authorize sending sources
yourbrand.com      TXT  "v=spf1 include:_spf.yourbrand.com -all"
mail-yourbrand.com TXT  "v=spf1 ip4:203.0.113.10 ip4:203.0.113.11 -all"

# DKIM — 2048-bit key, sign every message
s1._domainkey.mail-yourbrand.com  TXT  "v=DKIM1; k=rsa; p=MIIBIjANBg..."

# DMARC — start p=none, monitor 2 weeks, then p=quarantine, finally p=reject
_dmarc.mail-yourbrand.com  TXT  "v=DMARC1; p=quarantine; rua=mailto:dmarc@yourbrand.com; fo=1"

# PTR (reverse DNS) — IP must resolve to the sending hostname
203.0.113.10 → mta1.mail-yourbrand.com

# Extras: MTA-STS, TLS-RPT, BIMI (once reputation established)
```

### 6.3 Dedicated IPs & Pools

- Minimum **1 dedicated IPv4 per ~100k emails/month**; more IPs = better throttling headroom.
- Keep IP pool per subdomain; rotate evenly (round-robin with sticky warmup ratios).
- Monitor on: Google Postmaster Tools, Microsoft SNDS, Talos, Barracuda, MXToolbox.

### 6.4 IP Warm-Up Schedule (non-negotiable)

Sending thousands of emails on a **cold IP on day one = instant spam folder or block**.
Warm up over 4–6 weeks:

| Day | Volume per IP | Action |
|-----|---------------|--------|
| 1–3 | 50–100/day | Engaged contacts only (openers/clickers) |
| 4–7 | 200–500/day | Watch bounce <2%, complaints <0.1% |
| Week 2 | double daily (500→2k) | Maintain engagement, prune non-openers |
| Week 3–4 | 2k→10k/day | Introduce colder segments gradually |
| Week 5–6 | 10k→full volume | Only if complaint rate stays <0.1%, bounce <2% |

### 6.5 One-Click Bulk Send — Batch Engine Design

```
User clicks "Send Campaign"
   │
   ▼
Campaign Service
   ├─ 1. Render template → HTML + text per recipient (merge {{name}}…)
   ├─ 2. Generate serial per recipient (§7)
   ├─ 3. Assemble final subject: [SERIAL] + real subject
   ├─ 4. Write campaign_recipients rows (status = queued)
   └─ 5. Push batch jobs → Queue (chunks of 500)
        │
        ▼
   Send Workers (autoscaled)
   ├─ 6. Pull chunk → group by recipient domain (gmail.com, outlook.com…)
   ├─ 7. Apply per-domain throttle (e.g. gmail.com: 20/min/IP initial)
   ├─ 8. Dispatch via MTA with DKIM signing
   └─ 9. Update statuses; retry transient failures (4xx) with backoff ×3
        │
        ▼
   Webhooks/events
   ├─ bounce → suppression_list + stop sending to domain if hard-bounce spike
   ├─ complaint → immediate suppression + alert
   ├─ unsubscribe → suppression + preference page
   └─ open/click → analytics + CRM timeline
```

**Capacity math:** 20 workers × 500 emails / 2 min ≈ **5,000 emails/5 min** sustained = ~60k/hour ceiling, comfortably covering "thousands in one click."

### 6.6 Content & Compliance Rules

- Every email includes: working **unsubscribe link** (one click, no login) + physical mailing address (CAN-SPAM / GDPR / CASL requirement).
- Subject serial prefix format is configurable (§7) but defaults to a readable code.
- Pre-send **spam-lint** on template (SpamAssassin score < 3.0): image/text balance, no URL shorteners, no spam trigger words, proper MIME structure (multipart/alternative).
- Plain-text mirror for every HTML email.
- Template creation, media handling, and the automatic professional-quality checks are specified in §21.

---

## 7. Subject Serial Generator (spec)

### 7.1 Requirement
Every outgoing campaign email gets a **random alphanumeric serial** prepended to
the real subject:

```
Rendered subject:  [X7K2-9PQ4] Your Special Offer Inside
```

> **Caution:** a random code at the *start* of every subject can hurt deliverability and hides the real subject in previews. Treat the prefix as configurable per campaign and A/B test it against a suffix or footer/header placement. See §20.2.

### 7.2 Design

```json
{
  "serial_scheme": {
    "format": "{{GROUP1}}-{{GROUP2}}",
    "group1": {"length": 4, "alphabet": "ABCDEFGHJKMNPQRSTUVWXYZ23456789"},
    "group2": {"length": 4, "alphabet": "ABCDEFGHJKMNPQRSTUVWXYZ23456789"},
    "ambiguous_chars_removed": ["I", "O", "0", "1", "L"],
    "random_source": "crypto.randomBytes (CSPRNG)",
    "uniqueness_scope": "per campaign",
    "store": "campaign_recipients.serial_code"
  }
}
```

### 7.3 Properties

- **Uniqueness:** guaranteed per campaign via DB unique index on `(campaign_id, serial_code)`; on collision, regenerate (probability negligible with a 31-character alphabet: 31⁸ ≈ 850 billion combos).
- **Lookup capability:** when a customer replies, the inbox worker parses the
  subject prefix regex `^\[([A-Z2-9]{4}-[A-Z2-9]{4})\]` to instantly match the
  reply to the exact campaign & recipient — even if headers are stripped.
- **Optional salt:** add a per-day salt for extra unpredictability.
- **Format variants (configurable per campaign):** `X7K2-9PQ4`, `X7K29PQ4` (no dash),
  `ID:X7K2-9PQ4`. Keep it under ~12 chars so the real subject remains visible on mobile.

### 7.4 Reference implementation (pseudocode)

```python
import secrets

ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"   # no I, O, 0, 1, L

def gen_serial() -> str:
    g1 = "".join(secrets.choice(ALPHABET) for _ in range(4))
    g2 = "".join(secrets.choice(ALPHABET) for _ in range(4))
    return f"{g1}-{g2}"

def build_subject(real_subject: str, campaign_id: str) -> str:
    serial = gen_serial()
    # retry on unique-index collision
    while db.exists(campaign_id, serial):
        serial = gen_serial()
    db.save(campaign_id, serial)
    return f"[{serial}] {real_subject}"

SUBJECT_RE = re.compile(r"^\[([A-Z2-9]{4}-[A-Z2-9]{4})\]")
def parse_serial(reply_subject: str) -> str | None:
    m = SUBJECT_RE.match(reply_subject.strip())
    return m.group(1) if m else None
```

---

## 8. Deliverability Engineering ("Never Spam" Program)

> Goal: make inbox placement the steady state, and make spam placement a
> detectable, correctable anomaly. There is no legitimate technical way to
> *force* inbox placement — anyone claiming otherwise is describing spoofing
> or abuse. This program is the legitimate maximum.

### 8.1 The 8 Pillars

| # | Pillar | Controls |
|---|--------|----------|
| 1 | **Identity** | SPF, DKIM-2048, DMARC (p=reject), aligned From domain, valid PTR |
| 2 | **Reputation** | Dedicated IPs, 4–6 week warm-up, Google Postmaster + SNDS monitoring |
| 3 | **List hygiene** | Double opt-in for signups, suppression lists (bounce/complaint/unsub), sunset policy (remove 90-day non-openers from marketing) |
| 4 | **Volume discipline** | Per-IP and per-domain throttles, no burst spikes, linear ramp on volume increases |
| 5 | **Engagement** | Send to people who expect mail; seed-list testing (Gmx/Outlook/Gmail seeds) before every blast |
| 6 | **Content hygiene** | Spam-lint < 3.0, balanced image/text, no link shorteners, working unsubscribe, text mirror |
| 7 | **Infrastructure health** | TLS 1.2+, MTA-STS, no open relay, queue back-pressure, blocklist checks (hourly) |
| 8 | **Feedback loops** | Gmail/Outlook/Yahoo complaint loops → auto-suppress within minutes |

### 8.2 Golden Thresholds (auto-alerts if breached)

| Metric | Green | Alert |
|--------|-------|-------|
| Hard bounce rate | < 2% | > 3% → halt campaign, clean list |
| Spam complaint rate | < 0.1% | > 0.2% → halt + investigation |
| Soft bounce rate | < 5% | > 8% → throttle domain |
| Unsubscribe rate | < 0.5% | > 1% → review targeting/content |
| Open rate (post-MPP) | trend-based | sudden drop >30% vs. 30-day avg → check placement |

### 8.3 Pre-Flight Checklist (automatic, blocks send if failing)

- [ ] SPF/DKIM/DMARC pass on seed test
- [ ] Serial prefix renders correctly on mobile preview (iPhone, Gmail app, Outlook)
- [ ] SpamAssassin < 3.0
- [ ] Unsubscribe link reachable (HEAD request 200)
- [ ] Sending IP not on any blocklist (checked ≤1h old)
- [ ] Daily volume within warm-up budget
- [ ] Suppression list synced

### 8.4 Escalation Playbook (when placement degrades)

1. **Pause** affected campaign + IP automatically.
2. **Diagnose**: Postmaster (Google) → reputation graph; SNDS (Microsoft) → IP status; seed test → where do we land?
3. **Remediate**: shift volume to healthy IPs; re-verify list segment; tighten throttles; re-lint content.
4. **Recover**: continue at reduced volume on degraded IP until reputation recovers (days–weeks).

---

## 9. Security Infrastructure

### 9.1 Application Security

- **AuthN**: email + password (Argon2id hashing), mandatory TOTP 2FA for admins, optional WebAuthn/passkeys
- **AuthZ**: RBAC roles — `admin`, `campaign_manager`, `agent`, `viewer`; per-resource ACLs; principle of least privilege
- **Sessions**: short-lived JWT access tokens (15 min) + refresh rotation; revocation list in Redis
- **Input**: parameterized queries only (ORM), Zod/class-validator on all inputs, HTML sanitization (DOMPurify) on template editor output
- **Transport**: TLS 1.2+ everywhere (ALB → services → DB), HSTS, mTLS optional for worker↔queue
- **Rate limiting**: per-IP and per-user on login and API; WAF rules (OWASP core set) on ALB
- **Secrets**: AWS Secrets Manager / Vault — no secrets in code or env files in repo
- **Audit log**: immutable log of every login, send, export, template change, suppression change (append-only table + S3 archive)

### 9.2 Data Security

| Layer | Control |
|-------|---------|
| At rest | RDS encryption (KMS), S3 SSE-S3/KMS, EBS encrypted volumes |
| In transit | TLS 1.2+; internal service mesh encryption optional |
| Field-level | AES-256-GCM for sensitive contact fields (phone, notes) with per-tenant keys |
| Backups | Daily automated backups, PITR (point-in-time recovery), quarterly restore drill; backups encrypted + access-logged |
| Retention | Configurable contact-data retention policy; GDPR erasure endpoint (right to be forgotten) that scrubs PII and logs the erasure event |

### 9.3 Email-Specific Security

- **DMARC enforcement** (p=reject) blocks domain spoofing of your brand.
- **Sending only from authenticated MTAs** — SMTP AUTH + IP allow-listing; no open relay (verified by quarterly port scan).
- **Attachment policy**: strip executables; scan with ClamAV; serve large files as expiring S3 links instead of attachments.
- **Reply-path protection**: VERP-style bounce addresses (`bounces+{campaign_id}@{domain}`) to detect forged bounces.
- **Phishing resistance**: brand indicators (BIMI with VMC once eligible), consistent From names, serial codes let customers verify authenticity.

### 9.4 Compliance

- **CAN-SPAM**: unsubscribe honored ≤10 days (target: instant), physical address present, no deceptive subjects (serial prefix is a reference code, not deceptive — always pair with a real, accurate subject).
- **GDPR**: lawful basis tracking per contact, consent records, DPO contact, data-processing agreements with ESPs, breach notification runbook (72h).
- **Philippines Data Privacy Act of 2012 (RA 10173)**: consent records, privacy notice, data-subject requests (access, correction, erasure), DPO, security measures, breach notification to the National Privacy Commission. Confirm requirements with counsel.
- **CASL** (if Canada): express-consent flag on contacts; proof-of-consent storage.

### 9.5 Network Security

```
Internet → AWS WAF → ALB (TLS termination) → containers (private subnets only)
              ↓
         Shield / rate rules → block countries/VPNs as policy requires
SSH/DB: no public ingress — access via SSM Session Manager / bastion + MFA
VPC flow logs + GuardDuty (or Falco on k8s) for anomaly detection
```

---

## 10. Monitoring, Alerting & Observability

| Signal | Tool | Alert trigger |
|--------|------|---------------|
| Queue depth / worker lag | Prometheus + Grafana | lag > 10 min |
| Bounce / complaint rate | Real-time event pipeline | §8.2 thresholds |
| IP reputation | Google Postmaster API, SNDS scraping | any reputation drop |
| Blocklists | MXToolbox/CleanTalk API hourly | listing = page on-call |
| MTA logs | rsyslog → Loki/ELK | 5xx spike, auth failures |
| App errors | Sentry | new error types |
| DB/infra | CloudWatch + pg_stat | CPU > 70%, disk > 75%, replica lag |
| Security | GuardDuty + audit-log anomaly rules | impossible travel, mass export |

**Dashboards (Grafana):**
1. Campaign overview — sends/hour, delivery %, opens, clicks, replies
2. Deliverability per domain — placement seed-test results, reputation graphs
3. Infrastructure — workers, queue, DB, MTA health
4. Security — auth events, audit anomalies

---

## 11. Cost Estimate (monthly, USD — start → 50k/mo scale)

| Item | Start | Scale |
|------|-------|-------|
| Compute (ECS/VMs) | $60 | $250 |
| RDS PostgreSQL | $55 | $210 |
| Redis / queue | $15 | $90 |
| S3 + CDN | $10 | $40 |
| Dedicated IPs (lease/buy) | $20/IP | $80 (4 IPs) |
| Monitoring/logging | $0–30 | $80 |
| Email (self-send) | ~$0 + bandwidth | ~$50 bandwidth |
| **Total** | **≈ $200–250** | **≈ $800–900** |

*(Self-hosting MTA is far cheaper per thousand than ESP at scale, but consider
a hybrid: keep transactional mail on SES ~$0.10/1k for reliability.)*

---

## 12. Build vs. Buy Recommendation

| Path | Tools | When to choose |
|------|-------|----------------|
| **Custom build (this doc)** | NestJS + PostgreSQL + RabbitMQ + Haraka/Postfix | Full control, serial-prefix feature, unified inbox, IP ownership |
| **Accelerated custom** | Mautic (self-hosted) + custom serial plugin | 80% standard features fast, build only the serial + inbox pieces |
| **Managed hybrid** | Brevo/MailerLite for marketing + HelpScout/Freescout for unified inbox + small custom serial service | Lowest ops burden, fastest launch, less control over deliverability infra |

**Note (v2.0):** Mautic covers campaigns and automation but not customer-service cases and an audited notes trail (§16). See §20.2 item 3 before committing.

**Recommended approach (v1.0):** hybrid-Mautic — launch in ~4 weeks with Mautic handling
CRM, campaigns, templates, and automation; build the **Serial Generator micro-service**
and a **Unified Inbox gateway** on top. Migrate to fully custom later only if needed.

---

## 13. Definition of Done (v2.0)

- [ ] Send 10,000 personalized emails with one click, serial-prefixed subjects
- [ ] Seed tests: inbox placement ≥ 95% on Gmail/Outlook/Yahoo during warm-up period
- [ ] All replies (campaign + direct) appear in unified inbox within 60 s
- [ ] Auto-replies fire within 10 s of inbound message
- [ ] Bounce/complaint auto-suppression works end-to-end
- [ ] Security audit passed; audit log covers all sensitive actions
- [ ] Load test: 50k-send campaign completes < 2 hours with zero errors
- [ ] A non-technical user builds and sends a test email from a starter template in under 10 minutes (§21.8)
- [ ] A non-technical user completes email setup (connect, verify, test send, test receive) in under 10 minutes
- [ ] Every note and case event shows author, date, and time, set by the server; notes cannot be silently edited or deleted
- [ ] Customer 360 page shows a complete timeline (emails, notes, cases, campaigns, transactions)
- [ ] All reports in §17 available with export and scheduled delivery
- [ ] All screens usable at 360 px width; WCAG 2.2 AA checks pass
- [ ] Privacy requests (access/correction/erasure) tracked and completed within policy deadlines

---

## 14. Easy Email Setup (Send & Receive in Minutes)

**Goal:** a non-technical staff member connects email and sends the first
test message in **under 10 minutes, with zero DNS or server knowledge**.
All the hard parts in §6 (SPF/DKIM/DMARC, warm-up, throttling) are still
done, but the system does them *for* the user.

### 14.1 Two Streams, One Screen

| Stream | Used for | How it connects |
|--------|----------|-----------------|
| **Conversations** (1-to-1 mail with clients, replies) | Day-to-day client email, unified inbox | Connect an existing mailbox (Gmail / Microsoft 365 / any IMAP) |
| **Campaigns** (bulk sending) | Newsletters, promos, announcements | Sending service (AWS SES / SendGrid / Brevo) or own MTA, on a separate subdomain |

> Why two streams: Google and Microsoft cap and monitor bulk sending from
> normal mailboxes (limits are roughly a few hundred to ~2,000 messages/day
> depending on the plan — verify current limits). Bulk mail from a personal
> mailbox risks suspending the account used for real client conversations.

### 14.2 Setup Wizard (5 Steps)

```mermaid
flowchart LR
    A[1. Choose<br/>your email] --> B[2. Sign in /<br/>paste key]
    B --> C[3. Verify domain<br/>auto DNS check]
    C --> D[4. Send + receive<br/>test]
    D --> E[5. Go live<br/>warm-up autopilot]
```

| Step | What the user does | What the system does automatically |
|------|--------------------|------------------------------------|
| 1. Choose | Picks "Gmail / Google Workspace", "Microsoft 365", "Other email (IMAP/SMTP)", or "Bulk sending service" | Shows only the fields needed for that choice |
| 2. Connect | Clicks **Sign in with Google/Microsoft** (OAuth, no password stored) — or pastes an API key / SMTP login | Detects server settings from the email domain (autodiscover / known provider table), tests the login |
| 3. Verify domain | Clicks **Copy** on each DNS record, or **Connect DNS** (Cloudflare / GoDaddy / Namecheap API) to add them in one click | Generates SPF, DKIM, DMARC (starts at `p=none`), tracking and return-path records; re-checks every minute and shows green/red per record with a plain-language fix |
| 4. Test | Clicks **Send test to myself** and **Send me a test reply** | Sends a test, confirms delivery and DKIM/SPF pass, confirms the reply lands in the unified inbox and links to the right contact |
| 5. Go live | Clicks **Finish** | Applies the warm-up schedule (§6.4) automatically, sets safe daily limits, turns on bounce/complaint suppression |

### 14.3 Setup Rules (keep it easy and safe)

- **Simple Mode by default**: sensible defaults; an *Advanced* toggle reveals
  ports, IP pools, throttles, custom headers.
- **No passwords stored** for Google/Microsoft — OAuth tokens only, encrypted
  (§9.2); tokens refreshed automatically, with a "Reconnect" banner if revoked.
- **Health light** on every connected mailbox: 🟢 sending + receiving,
  🟡 warning (e.g. DMARC not yet enforced), 🔴 broken (with one-click *Fix it*
  guide). Alerts go to the admin by in-app notification and email.
- **Blocked until verified**: bulk campaigns cannot be sent until the domain
  passes SPF + DKIM and a test send succeeds (supports §8.3 pre-flight).
- **Multiple mailboxes**: e.g. `support@`, `sales@`, `info@` each connectable;
  each can be assigned to a team and shown as a folder in the unified inbox.
- **Signature + From name** configured once per mailbox, with per-user
  signatures.
- **Import wizard** pulls the last 30–90 days of mail (optional) so existing
  client conversations appear on the customer timeline from day one.

### 14.4 Receiving Email (Unified Inbox)

- Real-time sync: IMAP IDLE / Gmail push / Microsoft Graph webhooks, with
  polling fallback (target: appears in ≤ 60 s).
- Each incoming message is matched to a customer by sender address, `In-Reply-To`
  / `References` headers, and the subject serial code (§7); unknown senders are
  offered **Create customer** in one click.
- Every message (in and out) is written to the customer's timeline (§15.4).
- Assign, tag, snooze, mark done; **Convert to case** (§16) in one click.

### 14.5 Setup Data Model

```sql
mailboxes (id, label, address, provider: google|microsoft|imap|ses|smtp,
           auth_type: oauth|apikey|password, secret_ref,   -- secret in vault, never in DB
           purpose: conversations|campaigns|both, team_id,
           health: green|yellow|red, last_sync_at, created_by, created_at)
sending_domains (id, domain, spf_ok, dkim_ok, dmarc_stage: none|quarantine|reject,
                 last_checked_at, verified_at)
dns_records (id, domain_id, type, host, value, status: pending|ok|failed, last_checked_at)
setup_runs (id, mailbox_id, step, status, error_hint, created_by, created_at)
```

---

## 15. CRM — Client & Customer Records

### 15.1 What a Customer Record Contains

| Section | Fields |
|---------|--------|
| **Identity** | Customer type (individual / business), display name, first/last name, company/organization, position, customer code (auto, e.g. `CUS-000123`) |
| **Contact info** | Multiple emails (primary flagged), phones (mobile/landline/viber/WhatsApp), preferred contact method + best time, social links |
| **Addresses** | Billing, delivery, office — multiple; barangay / city-municipality / province / ZIP / country |
| **Relationship** | Owner (account manager), team, lifecycle stage (Lead → Prospect → Customer → Repeat → Inactive/Lost), source (website, referral, event, campaign), tags, segments, rating/priority |
| **Linked people** | For businesses: multiple contact persons with roles (decision maker, billing, technical) |
| **Consent & compliance** | Marketing consent (yes/no, date, how obtained), unsubscribe status, data-privacy consent record |
| **Custom fields** | Admin-defined (text, number, date, dropdown, checkbox, file) per customer type |
| **Attachments** | Contracts, IDs/documents, quotes, invoices, photos (virus-scanned, access-controlled) |
| **Summary panel** | Total transactions, outstanding balance, open cases, last contact date, last campaign engaged, next scheduled follow-up |

### 15.2 Core Screens

1. **Customer list** — search (name/email/phone/code), filters, saved views, bulk actions (tag, assign, export, add to campaign), duplicate warnings.
2. **Customer 360 page** — header (name, stage, owner, quick actions: *Email / Call / Add note / New case / New task*), summary panel, and tabs:
   **Timeline • Notes • Cases • Transactions • Emails • Tasks • Files • Details**.
3. **Quick add** — 3 fields (name, email/phone, source) to create a customer in seconds; more detail can be added later.
4. **Import / export** — CSV/XLSX import with column mapping, preview, duplicate detection (email, phone, normalized name), error report; export respects permissions and is audit-logged.
5. **Merge duplicates** — side-by-side merge; history of both records preserved on the survivor.

### 15.3 Transactions & Progress Tracking

Each customer can have **transactions** (quotes, orders, invoices, payments,
projects/deals, renewals), each with a status and amount, so progress of the
client is visible end-to-end:

```
Lead → Quote sent → Negotiation → Won → In progress → Delivered → Paid → Follow-up
```

- Stage changes are logged automatically with *who*, *when*, and *from → to*.
- Linked notes, emails, files, and cases appear under the transaction.
- Optional pipeline board (Kanban) view for sales.

### 15.4 Unified Timeline (the "story" of the customer)

One chronological feed per customer combining **everything**: notes, emails
sent/received, campaign sends/opens/clicks, calls, meetings, tasks, case events,
transaction stages, file uploads, field changes. Each entry shows **actor,
date, time**, and links to the source. Filter by type, user, date range.

### 15.5 CRM Data Model (extends §5.3)

```sql
customers (id, customer_code, type: individual|business, display_name,
           first_name, last_name, company, position,
           lifecycle_stage, source, owner_id, team_id, rating,
           marketing_consent, consent_at, consent_source,
           status: active|inactive|archived, custom_fields jsonb,
           created_by, created_at, updated_by, updated_at)
customer_emails  (id, customer_id, email, is_primary, status)
customer_phones  (id, customer_id, number, kind, is_primary)
customer_addresses (id, customer_id, kind, line1, barangay, city, province, zip, country)
customer_people  (id, customer_id, name, role, email, phone)      -- contacts inside a business
transactions (id, customer_id, type: quote|order|invoice|payment|project|renewal,
              reference_no, amount, currency, stage, status,
              owner_id, opened_at, closed_at, created_by, created_at)
transaction_events (id, transaction_id, from_stage, to_stage, actor_id, created_at)
tasks (id, customer_id, case_id, transaction_id, title, due_at, assignee_id,
       status, created_by, created_at, completed_at)
attachments (id, customer_id, case_id, note_id, filename, storage_key,
             scan_status, uploaded_by, uploaded_at)
timeline_events (id, customer_id, event_type, ref_table, ref_id,
                 actor_id, actor_name_snapshot, occurred_at)       -- feeds §15.4
```

---

## 16. Customer Service Notes & Case Tracking (Full Audit Trail)

### 16.1 Requirement

Staff must be able to record **customer-service issues and customer stories**
against any customer, and every entry must permanently show **who entered it,
the date, and the time**, so every transaction and the progress of each client
can be traced.

### 16.2 Notes

| Rule | Detail |
|------|--------|
| **Author is automatic** | `author_id` is taken from the logged-in user's session — it cannot be typed or changed by the user |
| **Timestamp is automatic** | `created_at` is set by the **server clock** (stored in UTC, displayed in the user's timezone, default Asia/Manila) — never by the browser |
| **Display format** | `Maria Santos • 19 Nov 2026, 2:45 PM • Customer Service Issue` |
| **Note types** | Customer service issue • Customer story / feedback • Call log • Meeting log • Transaction note • Follow-up • Internal (staff-only) |
| **Links** | Optional link to a case, transaction, or email |
| **Visibility** | *Team* (default) or *Private to roles* (e.g. managers only) |
| **Attachments** | Photos, screenshots, documents on any note |
| **Mentions** | `@name` notifies a colleague and creates a task if desired |
| **Pinned notes** | Important notes pinned to the top of the customer page |
| **Not editable after saving** | Notes are append-only. To correct a note, the author adds an **addendum** or an **edit** that preserves the original text; both versions remain visible with *who/when* for each |
| **No hard delete** | A note can be *retracted* (hidden by default) by an author or manager with a required reason; the original stays in the audit log. Only an admin GDPR/Data-Privacy erasure process removes content, and that act is itself logged |
| **Draft autosave** | Drafts saved locally and on the server so nothing is lost on a mobile connection drop |

```sql
customer_notes (id, customer_id, case_id, transaction_id, email_message_id,
                note_type, body, visibility: team|restricted|internal,
                is_pinned,
                author_id NOT NULL, author_name_snapshot,   -- name as at time of entry
                created_at timestamptz NOT NULL DEFAULT now(),
                retracted_at, retracted_by, retract_reason)
note_revisions (id, note_id, kind: addendum|edit, body,
                author_id NOT NULL, created_at timestamptz DEFAULT now())
-- DB grants: application role has INSERT + SELECT only on both tables
-- (no UPDATE/DELETE on customer_notes.body); retraction columns written via a controlled function.
```

### 16.3 Cases (Customer Service Tickets)

A note records *what was said*; a **case** tracks an *issue until it is solved*.

| Field | Detail |
|-------|--------|
| Case no. | Auto: `CASE-2026-000045` |
| Customer / contact | Linked customer, the contact person involved |
| Category | Billing, delivery, product/service quality, technical, complaint, request, other (admin-editable) |
| Priority | Low / Normal / High / Urgent — with SLA targets (first response, resolution) |
| Status | **New → Open → In progress → Waiting on customer → Resolved → Closed** (+ Reopened) |
| Assignee / team | Auto-assign rules (round-robin, by category) or manual |
| Channel | Email, phone, walk-in, social, web form |
| Resolution | Summary + root cause + customer satisfaction (optional 1–5 rating link) |
| Related | Notes, emails, tasks, transaction, files |

```mermaid
stateDiagram-v2
    [*] --> New
    New --> Open: assigned
    Open --> InProgress: work started
    InProgress --> WaitingCustomer: reply needed
    WaitingCustomer --> InProgress: customer replied
    InProgress --> Resolved: fix confirmed
    Resolved --> Closed: no reply 3 days / customer confirms
    Resolved --> Reopened: customer says not fixed
    Reopened --> InProgress
    Closed --> [*]
```

```sql
cases (id, case_no, customer_id, contact_id, category, priority, status, channel,
       subject, description, assignee_id, team_id,
       first_response_due_at, resolution_due_at, first_responded_at, resolved_at, closed_at,
       resolution_summary, root_cause, csat_score,
       created_by NOT NULL, created_at timestamptz NOT NULL DEFAULT now())
case_events (id, case_id, event_type: created|assigned|status_change|priority_change|
             note_added|email_in|email_out|reopened|escalated,
             from_value, to_value, actor_id NOT NULL, created_at timestamptz DEFAULT now())
```

Every status/priority/assignee change writes a `case_events` row (who, when,
from → to). **Inbound email can auto-create or update a case** (reply matched
by serial code / thread).

### 16.4 Audit & Accountability

- **Immutable audit log** (extends §9.1) records: note created/addended/retracted, case changes, customer field changes (old → new value), exports, record views of sensitive customers, logins, permission changes.
- **"Who changed what"** view on every customer, case, and transaction.
- Managers can run an **Activity by user** report (§17) to see notes/cases handled per agent per day.
- Time source is server-side NTP-synced; clocks on user devices are never trusted.

### 16.5 Roles & Permissions

| Capability | Admin | Manager | Agent | Viewer |
|-----------|:----:|:-------:|:-----:|:------:|
| View customers | ✔ | ✔ | ✔ (own team) | ✔ (limited) |
| Create / edit customers | ✔ | ✔ | ✔ | ✘ |
| Add notes / cases | ✔ | ✔ | ✔ | ✘ |
| View restricted notes | ✔ | ✔ | ✘ | ✘ |
| Retract note / reopen case | ✔ | ✔ | own notes only | ✘ |
| Merge / delete (archive) customers | ✔ | ✔ | ✘ | ✘ |
| Export data | ✔ | ✔ (scoped) | ✘ | ✘ |
| Reports | ✔ all | ✔ team | own stats | ✘ |
| Email setup & domains | ✔ | ✘ | ✘ | ✘ |
| Audit log | ✔ | read team | ✘ | ✘ |

---

## 17. Reports

All reports support: date range, filters (team, user, source, segment, tag),
**drill-down to records**, saved views, **export (CSV / XLSX / PDF)**, and
**scheduled email delivery** (daily / weekly / monthly). Export access is
role-limited and audit-logged.

| Group | Reports |
|-------|---------|
| **Customer** | New customers over time • By source / lifecycle stage / segment / owner • Customer funnel conversion (Lead → Customer) • Top customers by value • Inactive / at-risk customers (no contact in X days) • Birthdays / renewal dates |
| **Customer service** | Open cases by status / priority / age • SLA compliance (first response, resolution) • Average first-response and resolution time • Cases by category & channel • Reopen rate • Satisfaction (CSAT) • Backlog trend • Escalations |
| **Notes & activity** | Notes per customer / per user / per day • Activity by user (calls, emails, notes, cases handled) • Customers with no activity in X days • Follow-ups overdue |
| **Transactions** | Pipeline by stage • Won/lost with reasons • Revenue by customer / period / owner • Outstanding balances / aging • Renewals due |
| **Email marketing** | Campaign summary (sent / delivered / opened / clicked / replied / bounced / unsubscribed) • Compare campaigns • Deliverability by recipient domain • Serial-code lookup • Best send times • List growth & churn |
| **Inbox** | Response time per mailbox • Unassigned/unanswered emails • Volume by hour/day |
| **Data quality** | Possible duplicates • Missing email/phone • Bounced / invalid addresses • Records without owner • Consent missing |
| **Audit & security** | Logins & failed logins • Exports • Record edits by user • Permission changes • Retracted notes |

**Dashboards (role-based home pages):**
- *Agent*: my open cases, my tasks today, unread inbox, customers to follow up.
- *Manager*: team workload, SLA risk, overdue items, case aging, activity by agent.
- *Executive/Admin*: customer growth, revenue/pipeline, campaign performance, deliverability health, setup/mailbox health.

**Reporting architecture:** operational reports query PostgreSQL read replica;
heavy analytics (campaign events, timelines at scale) use ClickHouse (§3);
report definitions are stored (`report_definitions`, `saved_reports`) so
managers can create and share their own without developer help.

---

## 18. Business Processes (Standard Workflows)

| # | Process | Steps (summary) | System support |
|---|---------|-----------------|----------------|
| P1 | **Lead capture → customer** | Web form / email / import / manual → dedupe check → assign owner → welcome auto-reply → task "first contact in 24h" → stage update | Forms, auto-assign rules, automation engine |
| P2 | **New customer onboarding** | Verify details & consent → collect documents → create first transaction → send welcome sequence → schedule check-in | Checklist templates per customer type |
| P3 | **Campaign send** | Pick template + segment → preview (incl. serial subject) → pre-flight checks (§8.3) → schedule/send → monitor → follow-up segment (openers/non-openers) → report | One-click send with safety gates |
| P4 | **Inbound email handling** | Email arrives → match customer → auto-acknowledge → assign → reply or convert to case → log on timeline | Unified inbox (§14.4) |
| P5 | **Customer service case** | Log case → classify & prioritize → assign → work with notes → update customer → resolve → confirm → close → CSAT | Case lifecycle (§16.3), SLA timers, escalation |
| P6 | **Escalation** | SLA at risk or breached, or *Urgent* priority → notify manager → reassign → record reason → review in weekly report | Automatic alerts |
| P7 | **Transaction tracking** | Quote → follow-ups → won → delivery/service → invoice/payment → after-sales follow-up → renewal reminder | Stage history + tasks |
| P8 | **Data import & cleanup** | Upload → map columns → dedupe/merge → validate emails → consent check → import with log | Import wizard, merge tool |
| P9 | **Unsubscribe, consent, privacy requests** | One-click unsubscribe → instant suppression → record → handle access/correction/erasure requests with a tracked deadline | Privacy request queue (§9.4) |
| P10 | **Weekly/monthly review** | Managers review reports (SLA, backlog, at-risk customers, deliverability) → assign actions | Scheduled report emails |
| P11 | **Staff offboarding / reassignment** | Disable user → bulk-reassign customers, cases, tasks → keep authorship history | Bulk reassignment; names preserved on old notes |

**Automation examples (via Automation Engine):** new lead → welcome email +
task; no reply in 3 days → reminder to owner; case *Waiting on customer* 5
days → polite nudge, then auto-close; high-value customer complaint → notify
manager; customer inactive 90 days → "at-risk" tag + re-engagement campaign.

---

## 19. Responsive Design (Phone • Tablet • Desktop)

The system is **mobile-first** and used in the field as comfortably as at a desk.

| Area | Standard |
|------|----------|
| **Breakpoints** | 360 px (phone) • 768 px (tablet) • 1024 px (laptop) • 1440 px (wide desktop) |
| **Layout** | Fluid grid; sidebar collapses to bottom tab bar on phone; tables become stacked cards; filters in a slide-up sheet |
| **Customer 360 on phone** | Sticky header with **Call / Email / Add note** buttons; tabs scroll horizontally; timeline is single-column |
| **Add note anywhere** | Floating **+ Note** button; voice dictation supported by the device keyboard; autosave drafts |
| **Touch** | Targets ≥ 44 px; swipe actions on inbox (assign / snooze / done) |
| **PWA** | Installable to home screen; push notifications for assigned cases and replies; offline view of recently opened customers and offline draft notes that sync when connection returns |
| **Performance** | Target: pages interactive < 3 s on a mid-range phone on 4G; lazy-loaded tabs; paginated lists; image compression; code-splitting (Next.js) |
| **Accessibility** | WCAG 2.2 AA: contrast, keyboard navigation, screen-reader labels, focus states |
| **Look & feel** | Light/dark mode; consistent design system (component library) shared across all screens |
| **Email templates** | Responsive HTML (single column, ≤ 600 px, tested in Gmail/Outlook/Apple Mail) — see §6.6 |
| **Testing** | Real-device checks on Android/iOS; Playwright viewport tests in CI at all four breakpoints |

---

## 20. What Changed in v2.0 & Open Decisions

### 20.1 Added in this version

- §14 Easy Email Setup wizard, health lights, two-stream design (conversations vs. campaigns)
- §15 Full CRM: customer record, 360 page, transactions, unified timeline
- §16 Customer-service notes with automatic author + date + time, append-only audit trail, cases/SLA
- §17 Complete report catalogue and role dashboards
- §18 Eleven standard business processes
- §19 Responsive / mobile-first / PWA standards
- New requirements R11–R20, updated phases, updated Definition of Done
- §21 Template Studio (added in v2.1): create/modify/delete templates, pictures and videos, automatic quality checks
- Fixes: serial alphabet now truly excludes `L` (see §7.2); stray text in §5.1 diagram removed; Definition of Done boxes reset to unchecked (they were pre-ticked before anything was built)

### 20.2 Recommendations & honest cautions

1. **Serial prefix in the subject line is a deliverability risk.** A random code
   at the start of every subject looks like tracking or spam to some filters and
   to some readers, and it replaces the most valuable words in the preview.
   Keep the feature (the reply-matching idea is good), but make it **configurable
   per campaign** and **A/B test it** against a version that puts the code at
   the *end* of the subject or only in the footer + a custom header
   (`X-Campaign-Serial`). Reply matching already works through `In-Reply-To` /
   `References` headers and VERP return addresses, so the subject code is a
   backup, not the only way.
2. **Inbox placement can't be guaranteed** (§1). The "≥ 95% seed inbox rate" in
   the Definition of Done is a *target to measure*, not a promise.
3. **Mautic alone is not a CRM with service cases.** For §15–16 consider
   (a) a custom build for the CRM/cases/notes layer, or (b) an open-source CRM
   with built-in cases and email (evaluate EspoCRM or SuiteCRM) connected to
   Mautic or the sending engine. Decide after a 1-week proof-of-concept against
   the note/audit requirements in §16.2.
4. **Self-hosting an MTA has real operational cost** (IP reputation, warm-up,
   blocklists). If the team is small, start with **AWS SES / Brevo for
   campaigns** and the connected mailbox for conversations (§14.1), and move to
   your own MTA only when volume justifies it.
5. **Privacy law (Philippines):** personal data handling falls under the
   **Data Privacy Act of 2012 (RA 10173)**. Plan for consent records, privacy
   notice, data-subject requests, a Data Protection Officer, security measures,
   and breach notification procedures to the National Privacy Commission.
   Have counsel confirm requirements before launch. (CAN-SPAM/GDPR/CASL in §9.4
   apply only if you email people in those regions.)

### 20.3 Decisions needed from the owner

| # | Question | Why it matters |
|---|----------|----------------|
| D1 | Which email do you use today (Gmail/Workspace, Microsoft 365, cPanel/other)? | Picks the default setup wizard path |
| D2 | Do you already own a domain, and who manages its DNS? | Enables one-click DNS connect |
| D3 | How many clients today, and expected emails per month? | Sizing, warm-up plan, cost |
| D4 | How many staff will use it, and what roles? | Permission matrix (§16.5) |
| D5 | Types of customers (individuals, businesses, government offices)? | Custom fields and templates |
| D6 | Existing data to migrate (Excel, other CRM, email history)? | Import wizard scope |
| D7 | Is billing/invoicing handled here or in another system? | Transactions depth (§15.3) |

---

## 21. Template Studio (Create, Edit, Delete — Easy and Professional)

**Goal:** anyone on the team can build a good-looking email in minutes without
knowing HTML, and every email that reaches a customer looks clean and
professional on phone, tablet, desktop, and in Gmail, Outlook, and Apple Mail.

### 21.1 Create, Modify, Delete — Full Control

| Action | How it works |
|--------|--------------|
| **Create** | Start from a ready-made design (gallery), a copy of an existing template, or a blank canvas |
| **Modify** | Edit any time in the drag-and-drop editor; autosave; **version history** with one-click restore |
| **Duplicate** | One click, then change what you need (fastest way to make a new campaign email) |
| **Delete** | Goes to **Trash** and can be restored for 30 days; permanent deletion afterwards or on request by an admin |
| **Organize** | Folders, tags, favorites, search by name |
| **Share** | Private (only me), team, or company-wide; roles from §16.5 decide who can edit or delete |
| **Safe for history** | When a campaign is sent, the exact email is **frozen as a snapshot**. Editing or deleting the template later never changes what past campaigns looked like or breaks sent-email reports |
| **Tracked** | Who created, edited, or deleted a template, and when, is recorded in the audit log |

> A template used by a campaign that is *scheduled but not yet sent* shows a
> warning before it is edited or deleted, so a scheduled email is never changed by accident.

### 21.2 The Editor (No Code Needed)

- **Drag-and-drop blocks:** logo/header, heading, text, image, button, divider, spacer, 1–3 columns, image + text, video, gallery, social icons, quote/testimonial, footer.
- **Click-to-edit** text with simple formatting (bold, italic, color, links, lists).
- **Live preview** with a Desktop / Phone / Dark-mode toggle, always visible.
- **Brand kit** set once (logo, colors, fonts, button style, default footer) and applied automatically to every new template, so emails stay consistent.
- **Personalization menu:** click to insert `{{first_name}}`, `{{company}}`, etc., with a fallback value (e.g. "Hello there" if the name is blank) so no email ever shows an empty or broken field.
- **Undo/redo**, copy/paste blocks, reorder by drag.
- **Advanced mode (optional):** an HTML/code view for technical users. Code is sanitized and checked by the same rules (§21.5).
- **Starter gallery:** Welcome • Newsletter • Promotion/Offer • Announcement • Event invitation • Follow-up • Thank you • Service update • Greetings (holiday/birthday) • Feedback request.

### 21.3 Pictures

- **Upload** by drag-and-drop or **paste an image link** (the system fetches a copy so the email doesn't break if the original site goes down).
- Stored in a **Media Library** (search, folders, reuse across templates).
- **Automatic optimization:** resized for a 600 px email (with a 2× version for sharp phone screens), compressed to a small file size, converted to a safe format (JPEG/PNG/GIF).
- Images are **hosted links** on your own domain/CDN, never attached and never embedded in the message body, which keeps the email light and avoids spam filters.
- **Alt text prompt** on every image (accessibility, and what shows when a client blocks images).
- Click-through link per image, and a clear warning if the email is mostly one big image (spam-prone).

### 21.4 Videos

Be aware of how email actually works: **Gmail and Outlook do not play video
inside an email**, and large attachments hurt delivery. So the system does the
professional standard approach for you:

| You do | The system does |
|--------|-----------------|
| **Paste a video link** (YouTube, Vimeo, Facebook, or any URL) | Pulls a thumbnail, adds a **play-button overlay**, and links to the video; clicks are tracked |
| **Upload a video file** (MP4/MOV, up to the configured size limit) | Stores and converts it, hosts it on your CDN, generates a poster image with a play button, and creates a clean **hosted video page** (your branding, mobile-friendly) that the thumbnail links to |
| **Add an animated preview** (optional) | Creates a short, light GIF preview (kept under ~1 MB) for the thumbnail |

Result: the customer sees a neat picture with a play button in the email, taps it, and
the video plays on a proper page. Videos are never attached to the email.

### 21.5 "Looks Professional" Guarantees (Automatic)

Every template is checked automatically before it can be sent. The **Email
Health Score** blocks sending when there is a real problem and gives a
plain-language fix:

| Check | Rule |
|-------|------|
| Layout | Single-column on phones, max width 600 px, consistent spacing, aligned text and images |
| Compatibility | Email-safe HTML (tables + inline CSS), tested rendering for Gmail, Outlook (including desktop), Apple Mail, and Android/iOS |
| Buttons | "Bulletproof" buttons that look right in Outlook too |
| Fonts | Brand font with safe fallback fonts, readable size (≥ 14 px body) |
| Images | Alt text present, file sizes within limits, no broken links |
| Size | HTML under ~100 KB so Gmail doesn't clip the message |
| Dark mode | Logo and text stay readable on dark backgrounds |
| Content | Spell-check, no empty personalization fields, no ALL-CAPS/excessive punctuation warnings, balanced text-to-image ratio |
| Links | Every link tested (HEAD request); no URL shorteners |
| Required footer | Unsubscribe link and business address are **locked blocks** that cannot be deleted |
| Preheader | Preview text field with a prompt if left empty |
| Plain-text version | Generated automatically (improves deliverability) |
| Security | Scripts, forms, and embedded active content are stripped (§9.1) |

**Before sending:** *Send test to myself*, preview as a real customer
(using their data), and see the final subject line including the serial code (§7).

### 21.6 Data Model (extends §5.3)

```sql
templates (id, name, folder_id, tags[], visibility: private|team|company,
           subject_tpl, preheader, design_json, html_body, text_body,
           health_score, status: draft|ready|archived, current_version,
           created_by, created_at, updated_by, updated_at,
           deleted_at, deleted_by)                       -- soft delete (Trash, 30 days)
template_versions (id, template_id, version_no, design_json, html_body,
                   saved_by, saved_at)
template_snapshots (id, campaign_id, html_rendered, text_rendered,
                    subject_rendered, created_at)        -- frozen copy at send time
media_assets (id, kind: image|video|poster|gif, original_url, storage_key,
              cdn_url, width, height, bytes, alt_text, duration_sec,
              source: upload|link, uploaded_by, uploaded_at, deleted_at)
brand_kits (id, logo_asset_id, colors_json, fonts_json, button_style_json, footer_html)
```

### 21.7 Build Approach

- Render with a proven email framework (evaluate **MJML** for compiling responsive, client-tested HTML) and an embeddable open-source drag-and-drop editor (evaluate **GrapesJS** or similar) rather than building an editor from scratch.
- Image/video processing in a background worker (sharp for images, FFmpeg for video) so uploads feel instant.
- Run automated rendering screenshots in CI on a few real-client profiles so template changes can't silently break the layout.

### 21.8 Acceptance Criteria

- [ ] A new user builds and sends a test email from a starter design in under 10 minutes without writing code
- [ ] Create, edit, duplicate, delete (with Trash restore), and version restore all work
- [ ] Images upload or link, auto-optimize, and display correctly in Gmail, Outlook, Apple Mail, and on phones
- [ ] A pasted video link and an uploaded video both produce a thumbnail with play button that opens a working video page
- [ ] Email Health Score blocks sending on missing unsubscribe, broken links, missing alt text, or oversize HTML
- [ ] Editing or deleting a template never alters a previously sent or archived campaign

---

*Document owner: System Architect • Review cycle: quarterly or after any deliverability incident*
