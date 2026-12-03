# Email design and deliverability: best practices and how BiDOCS applies them

Research date: 20 November 2026. Sources were read on that date; vendor blogs are marked as such. Anything not confirmed by a primary source is marked **(unverified)**. Layouts in the app are original; they follow these practices and are not copied from any product.

## 1. Practices, sources, and what the app does

| # | Practice | Source | In BiDOCS |
|---|---|---|---|
| 1 | Gmail: bulk senders (over 5,000 messages/day to Gmail) need SPF, DKIM and DMARC (policy may be `none`), valid PTR/reverse DNS, TLS, and spam rate below 0.30% (aim for under 0.10%). All senders need SPF or DKIM. DKIM keys of 1024 bits or more (2048 recommended). | Google Workspace Admin Help, "Email sender guidelines" https://support.google.com/a/answer/81126 | Cannot be done in the browser: needs a sending domain and mail server. Listed in section 5 |
| 2 | Gmail: marketing mail must support one-click unsubscribe (`List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`) plus a clearly visible unsubscribe link in the body. | Same Google page; RFC 8058 https://www.rfc-editor.org/rfc/rfc8058 | Body has an opt-out line (reply UNSUBSCRIBE). The headers and the HTTPS endpoint need a server (section 5) |
| 3 | RFC 8058: one HTTPS URI, a POST endpoint that identifies recipient and list with a hard-to-forge token, no redirect, and the two headers covered by a DKIM signature. | RFC 8058 | Not possible without a server |
| 4 | Yahoo: SPF and DKIM, DMARC at least `p=none`, one-click unsubscribe honoured within 2 days, spam complaints below 0.3%, send only to people who asked, avoid purchased lists and pre-ticked boxes, confirmed (double) opt-in recommended. | Yahoo Sender Hub https://senders.yahooinc.com/best-practices/ | Promotional mail is blocked without recorded consent (source and date); opt-outs go on a permanent do-not-email list |
| 5 | Gmail formatting: RFC 5322 headers, one From address, honest subject (no fake `Re:`), do not hide content with CSS, do not use emojis or odd characters to imitate graphics, display name identifies the sender only. | Google page above | `.eml` uses a valid single From, encoded Subject, plain `To`. Subject checklist flags ALL CAPS and repeated `!` |
| 6 | CAN-SPAM (US, applies when emailing people in the US): accurate headers, non-deceptive subject, disclose that it is an ad, valid postal address, a clear opt-out, honour opt-outs within 10 business days, opt-out must work for at least 30 days, penalty up to USD 53,088 per email. | FTC, "CAN-SPAM Act: A Compliance Guide for Business" https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business | Footer always shows company and mailing address and an opt-out line; promotional mail without address or opt-out contact is blocked |
| 7 | Philippines, RA 10173: consent is freely given, specific, informed and evidenced; it can be withdrawn; data subjects have access, correction and erasure rights. NPC Circular 2023-04 (published 7 Nov 2023) sets consent elements, including for direct marketing; deceptive design patterns undermine consent (NPC Advisory 2023-01). Draft guidance allowed direct marketing on legitimate interest in some cases; **(unverified)** whether the final circular kept this. Read the circular and consult counsel. | National Privacy Commission https://privacy.gov.ph (search results: Circular 2023-04 summaries by DataGuidance and Chambers, secondary) | Consent source and date stored per contact; per-contact JSON export (access) and permanent erasure; opt-out kept; no pre-ticked consent; audit entries carry no personal data |
| 8 | Layout: tables for structure, inline CSS (some clients drop `<style>`; Gmail accepts a head `<style>`), nested tables kept shallow, width about 600 px (650 px upper limit per one vendor), widths set on table and cell for Outlook. | Omnisend help (vendor) https://support.omnisend.com/en/articles/1061843-basics-of-email-html ; WooCommerce developer docs https://developer.woocommerce.com/docs/features/email/email-html-best-practices/ ; Courier docs https://www.courier.com/docs/platform/content/email-safe-formatting | Renderer emits table layout, 600 px wrapper, inline styles, small head `<style>` only for responsive and dark rules. No flex or grid |
| 9 | Outlook desktop uses Word's rendering engine (versions affected differ by source); older versions ignore `max-width`; Outlook-only fixes go in `<!--[if mso]>` comments. | Omnisend, Creative Bloq https://www.creativebloq.com/web-design/how-master-responsive-email-81516133 , Courier (above) | A fixed 600 px table inside an `mso` conditional comment wraps the fluid one. **Not tested in real Outlook (unverified)** |
| 10 | Buttons: build them in HTML/CSS, not images (images are blocked or unreadable to screen readers). Options: VML (rounded in Outlook, high maintenance), padding on the cell (square in Outlook, only text clickable), or padding on the link with the background on the cell (good balance). | Litmus, "A guide to bulletproof buttons" https://www.litmus.com/blog/a-guide-to-bulletproof-buttons-in-email-design | Button = coloured cell plus padded, bordered link, plus `mso-padding-alt`. No VML, so Outlook may show square corners (unverified in Outlook) |
| 11 | Dark mode: clients differ (none, partial invert, full invert); declare `color-scheme` / `supported-color-schemes`; use `prefers-color-scheme` (Apple Mail, iOS, Outlook.com); avoid pure white on pure black; aim for WCAG AA contrast; use transparent PNG logos. | Litmus, "Ultimate guide to dark mode for email" https://www.litmus.com/blog/the-ultimate-guide-to-dark-mode-for-email-marketers/ | Both meta tags, a `prefers-color-scheme` block (slate tones, not pure black), palette colours checked for 4.5:1 with white button text. Gmail and Outlook full-invert clients cannot be targeted |
| 12 | Mobile: roughly 63% of opens are on mobile; use one column, stack sections, one clear call to action, match brand fonts and colours; preview on desktop and mobile before sending. | Campaign Monitor guide https://www.campaignmonitor.com/resources/guides/email-design/ (vendor) | Columns stack under 620 px; one primary button per preset; Desktop/Mobile preview toggle; brand colour from Company Profile |
| 13 | Preheader: shown after the subject; ranges quoted 40 to 140 characters; mobile often 30 to 55; front-load the first 40; subject about 50 characters or fewer. Figures differ by vendor. | Mailjet, Twilio, Omnisend, Knak, University of Minnesota (vendor and university pages found by search, not individually fetched) | Hidden preheader div with padding filler; checklist warns on empty preheader (over 110 characters) and subjects over 60 characters |
| 14 | Alt text on every meaningful image; blocked images show only text and alt; real plain-text alternative via `multipart/alternative`. | Twilio, GlockApps, Oracle (vendor blogs, from search) | Alt text field per image, checklist warns when empty; plain-text part built from the same blocks and always included in the `.eml` |
| 15 | Image-to-text ratio: evidence is mixed. A cited Email on Acid test found no effect above 500 characters; the "60% text" rule is a heuristic. Put the key message in live text. Keep HTML modest. | Movable Ink blog, Suped (vendor) **(unverified thresholds)** | Checklist warns when an email has images and under 150 characters of text. The number is the app's own heuristic |
| 16 | Gmail clips HTML around 102 KB (a lower mobile figure of about 75 KB is less settled). Image file size does not count, HTML size does. | Mailjet, Bird, HubSpot, SendPulse (vendor docs from search) | Checklist warns above 100 KB of HTML (embedded images excluded) |
| 17 | Hosted images use `https`; `data:` URIs and large attachments are poorly supported and bloat the message. **(unverified: client-by-client support was not tested)** | General guidance in the vendor sources above | Linked images must be `https`; uploads are compressed (1200 px long edge) and embedded as CID parts in `.eml`; clipboard HTML uses data URIs with a warning |

## 2. Checklist enforced by the app

Errors block the send buttons. Warnings are shown but do not block.

| Check | Level |
|---|---|
| Every `{{field}}` resolved (a field with no value and no `|fallback` stays visible and blocks) | Error |
| No unknown (mistyped) merge fields | Error |
| Subject not empty | Error |
| Links are `https://`, `http://`, `mailto:` or `tel:` only; `javascript:`, `data:` and others rejected | Error |
| Linked images are `https`; uploads are PNG, JPEG, GIF or WebP and present on this device | Error |
| Design has at least one block | Error |
| Promotional mail: mailing address and an opt-out address are set; contact has consent and is not on the do-not-email list | Error |
| Alt text on images | Warning |
| Preview text present and not over 110 characters | Warning |
| Subject over 60 characters, all capitals, or several `!` | Warning |
| Mostly images (under 150 characters of text) | Warning |
| HTML over 100 KB | Warning |
| Leftover `[Edit: ...]` reminder text | Warning |
| Button text contrast below 4.5:1 | Warning |

Safety rules (unit tested): HTML is built only from escaped text and whitelisted attributes, so no `<script>`, `on*` handler or `javascript:` URL can come from a template or from contact data; colours come from a hex whitelist and fonts from a fixed list; the preview runs in an iframe with `sandbox=""` (no scripts, no same-origin) and `referrerpolicy="no-referrer"`.

## 3. Ready-made designs

Bid invitation, quotation follow-up, project update, thank-you after award, payment reminder, newsletter, and event or site-visit invitation. Each has a header with the company logo, one heading, short copy, a summary card that uses merge fields, one primary button, and the locked footer.

## 4. What the hand-offs can and cannot carry

| Hand-off | Carries |
|---|---|
| Download `.eml` | HTML, plain text, and uploaded images as inline CID parts (`multipart/alternative` containing `multipart/related`). Opens as an unsent draft. Linked `https` images load from their host |
| Copy rich HTML | `text/html` and `text/plain` on the clipboard, to paste into a Gmail or Outlook compose window. Uploaded images travel as `data:` URIs, which some mail apps drop. Needs a browser that allows clipboard writes |
| Open mail app (`mailto:`) | Plain text only. A `mailto:` link cannot carry HTML or attachments, and long bodies may be cut near 2,000 characters |

## 5. What cannot be done without a mail server

- Sending itself, bulk sending, queues, throttling, warm-up (a browser cannot speak SMTP or hold provider keys).
- SPF, DKIM, DMARC, PTR, TLS: these belong to the sending domain and server (items 1 to 3).
- One-click unsubscribe headers and endpoint (RFC 8058) and automatic suppression from replies, bounces and complaints.
- Open and click tracking, delivery and bounce status, unified inbox, scheduled sends while the app is closed.
- Real rendering tests in Gmail, Outlook and Apple Mail. The preview is the browser's own rendering, not those clients.

Until a provider is connected through `registerEmailProvider()` in `src/utils/crmSend.ts`, statuses are set by the user.
