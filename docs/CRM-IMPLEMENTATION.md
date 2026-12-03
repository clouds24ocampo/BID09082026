# CRM & Email: implementation notes

Source plan: `email_marketing_crm_system_plan_v2.md` (v2.1). This document says what the plan asks, how it maps onto BiDOCS, what phase 1 delivers and what is deferred.

## 1. What the plan asks

An all-in-one email marketing platform: one-click bulk sending (1,000 to 50,000 emails) with a random subject serial, maximum inbox placement (own MTA, SPF/DKIM/DMARC, IP warm-up, throttling), a unified inbox with auto-replies, a full CRM (customer 360, transactions, timeline), append-only service notes and cases with SLAs, reports, an easy email-setup wizard, a drag-and-drop Template Studio, and Data Privacy Act compliance. It assumes a server stack: Next.js, NestJS, PostgreSQL, Redis/RabbitMQ workers, ClickHouse, S3, Postfix/Haraka MTAs on dedicated IPs.

## 2. Mapping onto BiDOCS

BiDOCS is a local-first single page app: each company's data lives in this browser (localStorage + IndexedDB), works offline, and syncs only if the owner enabled the optional online sync. There is no mandatory backend, so the plan's server parts cannot run inside it. The plan's data and process ideas do map.

| Plan area | In BiDOCS |
|---|---|
| Customer records, contacts, tags, segments (R7, R12, §15) | Contacts and Organizations (procuring entities, clients, suppliers), tags, saved Segments |
| Transactions and pipeline (§15.3) | Pipeline of deals in six stages, linked read-only to bid and direct projects and to saved quotations / POW; value in integer centavos |
| Notes, tasks, follow-ups (§16.2) | Activities: notes/calls/meetings are permanent records stamped with author and Asia/Manila time (client-side clock, see limits); tasks have due dates; "void with a reason" instead of delete |
| Templates with merge fields (R5, §21) | Classic plain-text templates, and designed HTML emails built from blocks (section 8) with `{{contact.name}}`, `{{project.title}}`, `{{quotation.total}}` ... and `{{field\|fallback}}`; a field with no value blocks that email |
| Campaigns (R1, §6.5) | Campaign = template + segment. "Prepare" renders one personalised, frozen email per eligible person into the Send log |
| Consent, unsubscribe, privacy (R9, R20, §9.4) | Consent status, source and date per contact; promotional mail only to consented people; do-not-email list that is never deleted; opt-out footer and privacy contact in every promotional email; per-contact data download (JSON) and permanent erasure |
| Audit log (R10, §16.4) | Every create/update/archive/send-status/import/export/erase goes to the existing tamper-evident audit trail (entity type CRM). Audit entries contain no names or emails, because the chain is immutable |
| Roles (§16.5) | Tab is open to owner, system admin and higher manager (and to anyone granted it explicitly); erasure is limited to approver roles |
| Sending (R1, R3, R11) | Hand-off only: `mailto:`, copy, `.eml` (opens as an unsent draft). Statuses Draft / Queued / Sent manually / Failed are set by the user. A provider adapter exists and says **Not connected** |
| Subject serial (R2, §7) | Optional, **off by default** (the plan itself warns it can hurt deliverability); prefix or suffix; readable alphabet without I, O, 0, 1, L |
| Responsive, accessible UI (R19) | Dark theme like the rest of the app, no horizontal scroll at 390 and 1440 px, labelled controls, empty states, keyboard-closable dialogs |
| CSV import / export (§15.2) | Contacts import with preview, duplicate and invalid-email report, consent rules; export; send-log export |

## 3. Storage and tenancy

- One localStorage key per record: `bidocs_crm_<tenantId>_<kind>_<id>`. The key starts with `bidocs_` and contains the tenant id, so the sync engine picks it up (last-write-wins per key, so two devices only clash on the same record) and "Delete company" removes it (`AuthContext.deleteCompany` removes every `bidocs_*` key containing the tenant id). No registration was needed.
- Records carry a `revision`; a stale edit from another tab/device is refused. Dates are Asia/Manila ISO (`+08:00`). Money uses `ledgerMoney.ts` (integer centavos).
- Nothing is deleted except a contact erased on request (RA 10173). The do-not-email entry is kept on erasure; lifting an opt-out only marks it and requires the evidence of new consent.

## 4. Built in phase 1

`src/utils/crmCore.ts` (pure logic), `crmStore.ts` (storage, audit), `crmSend.ts` (mailto / .eml / provider adapter), `src/components/crm/*` (tab UI), tests in `src/utils/__tests__/crmCore.test.ts` and `crmStore.test.ts`, browser check `scripts/e2e-crm.mjs`. The tab is registered in `App.tsx` and `AppShell.tsx` ("CRM & Email").

## 5. Deferred, and why

| Deferred | Why it cannot be done in the browser alone |
|---|---|
| Real sending, one-click bulk send, queues, throttling, retries, warm-up | A browser cannot speak SMTP and must never hold SMTP passwords or API keys. Needs a server-side sender (Supabase Edge Function + Resend/SES/Brevo, or an SMTP relay API). Plug in through `registerEmailProvider()` in `crmSend.ts` |
| Deliverability engineering (SPF/DKIM/DMARC, dedicated IPs, PTR, MTA-STS, seed tests, blocklist checks) | DNS and mail infrastructure. Inbox placement can never be guaranteed (the plan says so too) |
| Unified inbox, reply threading, auto-replies, serial-based reply matching | Needs IMAP/Gmail/Graph access with OAuth tokens kept server-side, and a worker that stays running |
| Open/click tracking, bounce and complaint webhooks, analytics and reports | Needs a tracking endpoint and a webhook receiver. Bounces are recorded by hand in the Send log |
| Scheduled and automated sends (drips, reminders) while the app is closed | A closed browser runs nothing; needs a cloud scheduler |
| One-click unsubscribe link and hosted preference page | Needs a public URL. Today opt-out is "reply UNSUBSCRIBE", recorded by staff |
| Template Studio extras: drag-and-drop (blocks are reordered with up/down buttons), hosted media library and CDN, video blocks, automatic client-rendering tests, version history, spam-score linting | Needs an editor library, media hosting and rendering services. Phase 1b delivers the block editor, images, preview and checklist (see section 8) |
| Easy email setup wizard (OAuth, DNS auto-connect, test send/receive) | Needs a backend and provider APIs. The Setup tab lists the realistic options |
| Cases/tickets with SLA timers and escalation, customer 360 timeline, merge duplicates, custom fields, files, scheduled report emails | Not in phase 1 scope. Activities cover notes and follow-ups; the data model leaves room for cases |
| Server-set timestamps and DB-enforced append-only notes | There is no server: timestamps use the device clock and append-only is enforced by the app and the audit chain, not by database grants |
| Role-level CRM permissions | `types/index.ts` has no `crm` tab flag; the shell gates the tab by approver role until one is added |

## 6. Honest limits

BiDOCS cannot know whether a message was delivered, opened or bounced. "Sent manually" means the user said so. Consent records are only as good as the staff who enter them; have counsel confirm obligations under RA 10173 and the NPC rules before bulk marketing to individuals.

## 7. How to try it (plain text and campaigns)

1. Log in as owner or higher manager, open **CRM & Email** in the sidebar.
2. **Setup & privacy**: enter sender email and company mailing address, Save.
3. **Contacts**: New contact (give consent with source and date) or Import CSV.
4. **Templates**: New template, start from a ready-made text, Save.
5. **Campaigns**: New segment (tick "Consent given"), New campaign, Prepare emails, Queue.
6. **Send log**: Open in mail app / Copy / .eml, send it in your mail app, then Mark sent.
7. **Composer**: write one-to-one mail to a contact with merge fields from a deal, project or quotation.
8. **Pipeline**: New deal, link a project or quotation, move it between stages.
9. Record an opt-out on a contact and check the segment count drops. Download a contact's data, or erase it, from the contact row.

## 8. Designed emails (phase 1b)

Templates can now be **designed emails**: an ordered list of blocks (header with company logo, hero image, heading, text, bulletproof button, image, two columns, divider, spacer, quote, project/quotation card) with a small safe palette (brand colour from the Company Profile) and three mail-safe fonts. Seven original presets are included. The renderer outputs 600 px table-based inline-CSS HTML with a hidden preheader, dark-mode rules and a plain-text alternative. Images are uploaded (compressed, stored in IndexedDB under `crm_img_<tenantId>_<templateId>_...`, so company deletion removes them) or linked by https URL. A live sandboxed preview (desktop/mobile, light/dark, preview as a contact, plain text, pre-send checklist) is in the template editor, the Composer and the campaign Prepare step. Hand-offs: `.eml` with HTML and CID images, copy rich HTML, or plain-text `mailto:`. Classic plain-text templates keep working unchanged; a designed template also stores a generated plain body.

Sources, the enforced checklist and the limits of each hand-off are in `docs/EMAIL-BEST-PRACTICES.md`.

To try it: Templates, New template, pick a ready-made design, add a Hero image block and upload a picture (or paste an https link), watch the preview, Save; then Composer, pick the template and a contact, fix any checklist errors (for example choose the project the fields come from), Download .eml and open it in your mail app.

## 9. CRM Mail: send and receive from your own mailbox (phase 2)

The earlier sections say a browser cannot send mail. That is still true: phase 2 adds a **local mail bridge** that runs on the same computer as BiDOCS (inside the desktop app, or in `server.js` for web/dev) and talks to a mailbox you already have (Zoho Mail first; Google Workspace, Microsoft 365, Fastmail, Namecheap, Hostinger and generic IMAP/SMTP as presets). Setup steps, Zoho facts with source URLs, and what the app cannot do for you are in **`docs/CRM-MAIL-SETUP.md`**.

| Plan item | Now |
|---|---|
| Real sending (R1, R11) | One-to-one mail through your mailbox's SMTP server, HTML + plain text + inline images + `.ics` invite, with Message-ID, In-Reply-To and References. Bulk campaigns still use the hand-off tools; mailbox providers limit and may forbid bulk sending (Zoho: 50 to 500 external emails per hour) |
| Unified inbox (R4, §14.4) | CRM > Mail: Inbox, Sent, Drafts, Needs approval, threads, search, unread, auto-poll every 90 s while the app is open. IMAP incremental sync by UID (INBOX and Sent). Only while BiDOCS is open: there is no background worker |
| Every email recorded, lead capture (§15.4, P1, P4) | One record per message; matched to a contact by address; an unknown sender becomes a Lead (consent not given, not eligible for campaigns). Contact timeline joins emails, notes, meetings, deals and campaign emails |
| Lead to customer (§15.3) | Lifecycle Lead, Contacted, Replied, Meeting set, Quoted, Customer, Lost: automatic from mail, meeting and deal events (forward only), editable by hand; funnel counts on the Contacts tab |
| Auto-reply automation (R6) | **Not automatic by decision.** AI drafts only (J.A.M.A.I, local); every email waits for a person to press Approve and send |
| Meetings (P1) | Suggested slots from the playbook hours and a busy list (or an imported `.ics`), standards-compliant `.ics` invite (Asia/Manila TZID, ORGANIZER, ATTENDEE, URL), Meeting activity, in-app reminders, done / no-show |
| Easy email setup wizard (R11, §14.2) | Provider preset, Zoho data-centre selector, test connection with plain errors, DNS checklist (MX, SPF, DKIM hint, DMARC) with the exact records to add, saved encrypted |
| Unsubscribe handling (R9, P9) | Inbound "unsubscribe / stop / remove me" shows a suggestion to add the sender to the do-not-contact list (never automatic). Replies to people who wrote to you are allowed; promotional sends still need recorded consent and the footer |

Still not possible without a server or provider: one-click unsubscribe endpoint, open/click tracking, bounce webhooks, delivery guarantees, scheduled sends while the app is closed, a shared multi-user inbox, and verifying inbox placement. The mailbox password never enters browser storage; audit entries hold ids and counts only.
