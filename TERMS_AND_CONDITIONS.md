# BiDOCS Terms and Conditions

**Draft / Operational Policy**

**Effective date:** [INSERT EFFECTIVE DATE]  
**Service:** BiDOCS, a Philippine public bidding, procurement, project, payment, inventory, and financial document management system  
**Operating entity:** [INSERT LEGAL ENTITY NAME], a company organized under the laws of the Philippines ("BiDOCS," "we," "us," or "our")  
**Contact:** [INSERT LEGAL/PRIVACY EMAIL], [INSERT POSTAL ADDRESS], [INSERT PHONE NUMBER]

> This is a product-operational terms draft prepared from the BiDOCS system design and source code. It is not legal advice. The Operating Entity should have Philippine counsel review and finalize it before publication.

## 1. Acceptance of These Terms

By creating an account, registering a company, accessing, downloading, installing, or using BiDOCS, you agree to these Terms and Conditions ("Terms"). If you use BiDOCS for or on behalf of a company or other organization, you confirm that you have authority to bind that organization. If you do not agree, do not use the Service.

These Terms apply to the web/PWA, desktop, and mobile distributions of BiDOCS. Supplemental rules displayed inside the Service or in a signed customer agreement may apply. If there is a conflict between these Terms and a signed agreement, the signed agreement controls for that customer.

## 2. Description of the Service

BiDOCS helps authorized users prepare and manage information related to Philippine procurement and project work, including:

- Opportunity and project tracking;
- Bid, quotation, and Program of Works records;
- Statutory, eligibility, technical, financial, cover, and payment documents;
- Detailed estimates, Bills of Quantities, bid forms, schedules, and procurement exhibits;
- Document Vault storage and bid-package assembly;
- Project Status and payment-document checklists;
- Inventory, warehouse, allocation, and project asset records;
- Income, expense, balance, transfer, cheque, and project-financial records;
- Cryptographic audit trails and PDF/CSV exports;
- Optional online synchronization through a user-configured Supabase project;
- Web/PWA, Electron desktop, and Android or mobile use.

BiDOCS generates templates and supports document workflows. It does not replace a licensed professional adviser, bidder's authorized representative, BAC/HOPE/authorized procuring entity decision-maker, accountant, lawyer, engineer, tax adviser, or government agency.

## 3. Eligibility and Account Registration

You must provide accurate registration and company information and keep it current. Registration may require:

- Full name and email address;
- Password;
- Company name, address, brand information, TIN, SEC/DTI registration number, PCAB details where applicable, and PhilGEPS information;
- Authorized managing officer or signatory information;
- Preferred procurement regime and primary procurement type.

The system creates a company owner account for the registrant. Company owners or authorized administrators may create and manage team accounts subject to role and permission settings.

You are responsible for safeguarding passwords and temporary passwords, approving user access, and immediately reporting suspected unauthorized use. Do not share one account among users who require separate accountability.

## 4. Roles and Permissions

BiDOCS supports company-owner, higher-manager, bid-manager, estimator, document-preparer, and system-administrator roles, together with configurable tab and action permissions. Permissions may control document creation, editing and deletion, financial entry and review, inventory, warehouses, payments, and audit access.

Role controls are workflow controls, not a substitute for legal or financial authorization. Company administrators must review and limit access according to actual responsibility.

## 5. Acceptable Use

You may use the Service only for lawful procurement, project, accounting, inventory, document, and business purposes. You must not:

- Submit false, fabricated, altered, misleading, or unauthorized bidding or statutory documents;
- Use another person's credentials or impersonate an authorized representative;
- Circumvent role controls or data isolation;
- Upload malware, prohibited content, or files you are not authorized to use;
- Reverse engineer, interfere with, disrupt, scrape, overload, or misuse the Service;
- Attempt to access another tenant's company, project, document, vault, payment, inventory, or audit data;
- Remove notices, signatures, QR verification information, copyright, or security indicators except where an authorized document workflow permits editing;
- Use generated documents for a purpose that requires a licensed or government-approved submission when your document has not been reviewed and completed as required;
- Use BiDOCS to evade tax, procurement, labor, licensing, anti-corruption, record-retention, or reporting obligations.

We may suspend or terminate access for security, misuse, legal, or operational reasons.

## 6. Procurement and Regulatory Information

BiDOCS supports processes under Republic Act No. 9184 and its implementing rules and regulations, and Republic Act No. 12009 / the New Government Procurement Act where applicable. Government and agency requirements can change.

You are responsible for confirming that each procurement, document, schedule, amount, tax, reference number, timeline, signature, seal, certification, and submission meets:

- The applicable law and implementing rules;
- The bidding documents;
- Procuring entity instructions;
- Agency and BAC requirements;
- Applicable contract terms;
- Then-current forms and official formats.

The Service's output is not a government approval, agency endorsement, PhilGEPS/mGEPS registration confirmation, tax clearance, legal opinion, engineering certification, or assurance that a bid is responsive or eligible.

## 7. Financial and Project Records

You are responsible for the accuracy, authorization, supporting documents, retention, and reconciliation of:

- Income and expense entries;
- Cheques and payment methods;
- Transfers and balances;
- Budgets and project costs;
- Inventory valuation and project allocation;
- ABC and contract amounts;
- Detailed estimates, labor, logistics, equipment, taxes, discounts, and final totals.

BiDOCS can calculate totals and preserve audit information, but it does not audit or verify the completeness or legality of financial or project transactions. Cross-project synchronization is important; you must still review totals and source documents before submission or payment.

## 8. User Content and Business Data

"User Data" means company, account, project, procurement, financial, inventory, vault, PDF, image, signature, audit, and other information entered or uploaded by or for you.

You retain ownership of User Data, subject to applicable law and your obligations to other parties. You grant the Operating Entity a limited right to host, process, display, export, backup, synchronize, and secure User Data only as needed to operate, maintain, support, secure, and provide the Service.

You are responsible for having rights to upload, process, and share all data and files, including employee, supplier, customer, signatory, government, and third-party information. Do not upload data you are prohibited from using or sharing.

## 9. Signatures, Logos, and Uploaded Content

Where the Service permits signatures, logos, scanned documents, resumes, certificates, payment records, or other uploads:

- You must ensure that the signatory authorized the use;
- You must verify that a signature or stamp is accurately represented;
- You must not upload counterfeit, forged, altered, or unauthorized seals or signatures;
- You remain responsible for notarization, witnesses, agency submission, and original-document requirements;
- A visual signature in a PDF does not itself establish legal validity where a separate notarization or digital-signature process is required.

## 10. Local-First Storage

BiDOCS is designed to operate locally in a browser or installed application. The Service may store metadata and business records in browser `localStorage`, session storage, and IndexedDB. Heavy PDFs and binary uploads may be stored in IndexedDB and cleared or constrained by browser, device, or storage settings.

Local storage is specific to the browser/device profile and may be lost if you clear browser data, uninstall the application, lose or replace the device, or exceed storage limits. You are responsible for exports and backups required by your organization.

The default Express service stores no business records in the Express server process and serves the application and health endpoint.

## 11. Optional Online Synchronization

Online synchronization is optional and requires configuration. If enabled, records and supported binary files may be transmitted to the Supabase project selected by the company, subject to the synchronization settings and applicable authentication and row-level controls.

You are responsible for:

- Selecting an authorized Supabase project;
- Restricting credentials and access;
- Confirming that the selected service is appropriate for the data;
- Reviewing merged changes across devices;
- Disconnecting or deleting cloud data when required.

The system uses local pending queues and conflict/cursor logic for offline synchronization. Synchronization failure or offline status does not guarantee that a transaction is recorded remotely. You must confirm the sync status and maintain backups.

## 12. Document Generation and PDF Outputs

BiDOCS may generate documents from HTML, PDF templates, uploaded vector PDFs, rasterized forms, covers, stamps, signatures, QR codes, and merged bid packages. Outputs can be downloaded or previewed as Legal-size documents where configured.

You must inspect every generated PDF before submission or delivery. A generated file may contain an accidental omission or require document-specific review. The presence of a QR code or hash seal does not make an underlying uploaded or typed record accurate or complete.

We do not guarantee that every device, browser, printer, PDF reader, or agency system will render, paginate, or accept a generated file. You are responsible for print and submission testing.

## 13. Audit Trail

The Service includes a system-wide audit trail for supported create, update, void, restore, document, project, inventory, financial, approval, session, and security events. Audit entries may include user identity, timestamp, action, entity, summary, project/reference, and cryptographic checksum or chain information.

Audit information is intended to support accountability and review. It does not constitute legal evidence by itself and may not record every external event or system failure. Tampering checks rely on the implementation of the current chain and may not detect deletion or compromise outside the application.

## 14. Backups and Data Loss

The Service may provide manual export, JSON backup, cloud synchronization, or downloadable PDFs, but no backup feature creates an independent legal record unless separately confirmed.

To the extent permitted by law, we are not responsible for loss or corruption caused by:

- Clearing browser or device storage;
- Device failure or theft;
- Browser, operating system, or application updates;
- Offline or failed synchronization;
- Browser quota limits;
- Account deletion or company deletion;
- Incorrect project selection or record editing;
- Failure to export or retain required source documents.

## 15. Availability, Security, and Updates

We may update, suspend, add, or remove features to maintain security or functionality. We use reasonable technical measures described by the Privacy Policy, but no system can guarantee absolute security or uninterrupted availability.

The Express server includes security headers and static hosting protections. The web application is served with an SPA fallback and is not a server-side business database.

## 16. Fees

If paid plans are offered, the applicable order form, subscription screen, or signed agreement sets the fees, term, invoicing, taxes, trial period, renewal, and refund terms. Unless otherwise agreed, fees are exclusive of taxes and are non-refundable except to the extent required by law.

## 17. Third-Party Services

The Service may integrate or permit links to Supabase, Google Fonts, Google Drive, browser systems, app stores, agency websites, or other third parties. Third-party terms and privacy practices apply to those services. We do not control or guarantee third-party availability or security.

## 18. Intellectual Property

The Service, software, interface, branding, templates, code, documentation, and systems are owned or licensed by the Operating Entity and are protected by applicable intellectual property laws. No government form or statutory format is claimed as a proprietary substitute for official agency requirements.

You receive a limited, revocable, non-exclusive, non-transferable right to use the Service for your internal authorized business purposes while your account remains active, subject to these Terms.

## 19. Your Duties to Review

Before relying on or submitting a generated output, you must:

- Review source data and project scope;
- Confirm total, unit, tax, discount, labor, logistics, and equipment amounts;
- Confirm names, TIN, address, registration, PhilGEPS/mGEPS reference, NTP, contract, delivery, and signatory details;
- Review the PDF for missing, duplicated, clipped, unreadable, or blank content;
- Confirm that the correct copy or package is downloaded;
- Retain the approved source record and supporting evidence;
- Obtain required legal, technical, tax, and accounting approvals.

## 20. Disclaimer of Warranties

TO THE MAXIMUM EXTENT PERMITTED BY LAW, THE SERVICE AND ALL OUTPUTS ARE PROVIDED "AS IS" AND "AS AVAILABLE," WITHOUT WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, NON-INFRINGEMENT, ACCURACY, COMPLETENESS, LEGAL SUFFICIENCY, OR UNINTERRUPTED AVAILABILITY.

## 21. Limitation of Liability

TO THE MAXIMUM EXTENT PERMITTED BY LAW, THE OPERATING ENTITY AND ITS OFFICERS, EMPLOYEES, CONTRACTORS, AND SERVICE PROVIDERS WILL NOT BE LIABLE FOR INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY, LOST-PROFIT, LOST-SAVINGS, LOST-BID, PROCUREMENT-LOSS, DATA-LOSS, REPUTATION, OR BUSINESS-INTERRUPTION DAMAGES ARISING FROM USE OF THE SERVICE.

WHERE LIABILITY CANNOT BE EXCLUDED, THE OPERATING ENTITY'S AGGREGATE LIABILITY WILL BE LIMITED TO THE FEES PAID BY YOU FOR THE SERVICE DURING THE THREE MONTHS BEFORE THE EVENT GIVING RISE TO LIABILITY, OR ONE THOUSAND PHILIPPINE PESOS (PHP 1,000), WHICHTER IS GREATER.

Some mandatory Philippine laws may not allow all exclusions or limitations.

## 22. Indemnity

To the extent permitted by law, you will defend, indemnify, and hold harmless the Operating Entity and its personnel from claims, penalties, liabilities, damages, costs, and reasonable legal fees arising from:

- Your User Data or unlawful use;
- False or unauthorized procurement documents;
- Infringement of third-party rights;
- Breach of these Terms;
- Use outside authorization;
- Failure to maintain required backups or review outputs.

## 23. Suspension and Termination

You may stop using the Service and delete the company or account where the interface permits. An authorized owner or administrator may delete company data locally and, where enabled, request deletion of a synced cloud copy. Deletion can affect all team users and cannot be reversed.

We may suspend or terminate access for security, misuse, non-payment, legal requirement, or termination of a contract. Sections intended to survive termination continue to apply, including data handling, audit, ownership, disclaimers, liability, and governing law.

## 24. Governing Law and Dispute Resolution

These Terms are governed by the laws of the Republic of the Philippines, without limiting mandatory consumer protections. The parties will first attempt to resolve disputes through good-faith written notice and negotiation.

[INSERT VENUE AND DISPUTE RESOLUTION MECHANISM, FOR EXAMPLE MEDIATION/ARBITRATION/PHILIPPINE COURTS HAVING JURISDICTION.]  
Before publication, counsel should confirm enforceable venue and arbitration provisions.

## 25. Changes to These Terms

We may revise these Terms and will indicate the effective date at the top. Material changes may be communicated through the application or another reasonable method. Continued use after an effective revision means acceptance to the extent permitted by law.

## 26. Contact

For questions or notices:

- **Service entity:** [INSERT LEGAL ENTITY NAME]
- **Email:** [INSERT EMAIL]
- **Address:** [INSERT ADDRESS]
- **Support:** [INSERT SUPPORT CHANNEL]

