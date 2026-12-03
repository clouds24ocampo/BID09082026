# BiDOCS Privacy Policy

**Draft / Operational Policy**

**Effective date:** [INSERT EFFECTIVE DATE]  
**Service:** BiDOCS, a local-first Philippine bidding, procurement, project, payment, inventory, and document management system  
**Data controller / operating entity:** [INSERT LEGAL ENTITY NAME], [INSERT ADDRESS], [INSERT EMAIL]  
**Privacy contact:** [INSERT PRIVACY EMAIL]  
**Data Protection Officer, if applicable:** [INSERT NAME, EMAIL, AND ADDRESS]

> This is a product-operational privacy draft prepared from the BiDOCS repository and system architecture. It is not legal advice. A Philippine counsel or qualified privacy professional should verify Data Privacy Act of 2012 (Republic Act No. 10173) roles, purposes, retention, notices, and security obligations before publication.

## 1. Scope

This Privacy Policy explains how BiDOCS and the Operating Entity handle personal and business data when you use the web/PWA, Electron desktop, Android/mobile, and optional online synchronization features.

"Personal data" means information relating to an identified or identifiable natural person. "User" means a team member or other authorized person using the Service. "Company" means a tenant/organization account that maintains procurement and project records.

This Policy does not control a third-party Supabase project, government platform, agency, cloud provider, app store, browser, or other external service. Their terms and privacy practices apply separately.

## 2. What Data the System Processes

### 2.1 Account and identity data

The system collects or stores:

- Full name;
- Email address;
- Password verification material, including PBKDF2 hash and salt;
- Role and granular permissions;
- Account, tenant, and user identifiers;
- Temporary-password state and last-login time;
- Session and failed-login information;
- Login lockout or idle-session controls.

The application is designed to use hashed password verification material rather than plaintext passwords. Legacy plaintext password migration is removed after upgrade.

### 2.2 Company and signatory data

The company profile can collect:

- Company name and brand code;
- Brand color and uploaded logo;
- TIN;
- SEC/DTI registration number;
- PCAB license and category;
- PhilGEPS/mGEPS registration number;
- Business address;
- Procuring and procurement-regime preferences;
- Authorized signatory name, title, TIN, and visual signature information where used.

### 2.3 Team and operational data

The Service may store:

- Team member names and emails;
- Roles and tab/action permissions;
- Project titles, descriptions, references, award and status information;
- Procuring entity, bidder, supplier, customer, and payee names;
- Addresses, contact details, project locations, and delivery information;
- Personnel names, titles, qualifications, resumes, and key-personnel records;
- Equipment details and utilization records.

### 2.4 Procurement and document data

The Service may collect and generate:

- Opportunity and bid notices;
- Quotations, Programs of Work, terms of reference, and bid packages;
- Eligibility, statutory, technical, financial, and payment-document data;
- Detailed estimates, Bills of Quantities, bid forms, and price schedules;
- Framework agreements and other procurement documents;
- Contract, NTP, award, delivery, test, payment, and completion records;
- Uploaded PDF, image, certificate, resume, logo, signature, receipt, and proof documents.

### 2.5 Financial and inventory data

The Service may store:

- Income, expense, cheque, transfer, balance, and budget entries;
- Amounts, descriptions, categories, dates, payers, suppliers, reference numbers, and receipt metadata;
- Inventory items and quantities;
- Brand, model, serial number, MAC address, specifications, supplier, warranty, and item images;
- Warehouse names and locations;
- Project allocation, delivery, return, consumed, and cost-of-goods information.

### 2.6 Audit and security data

The Service maintains cryptographically chained audit records for supported create, update, void, restore, document, project, inventory, financial, approval, download, upload, and session events.

Audit records may include:

- Timestamp;
- User ID or display name;
- Role/email where available;
- Action and entity type;
- Entity ID and name;
- Summary and limited event details;
- Tenant and project/reference identifiers;
- Previous/current cryptographic hash.

Audit details are not intended to contain passwords, password hashes, session secrets, or raw PDF/base64 payloads.

### 2.7 Device and technical data

The application may process:

- Browser or operating-system storage availability;
- Online/offline state;
- Sync status and last synchronization time;
- App tab navigation state;
- Session storage and idle-session activity;
- Browser and device PDF rendering information;
- Optional Supabase account and session identifiers.

The Express server does not serve business records through the health API. Static assets may generate normal web-server logs managed by the deployment host.

The source code currently has no built-in advertising analytics or tracking pixel integrated in the application. This may change; a change requires this Policy to be updated.

## 3. Where Data Is Stored

### 3.1 Local browser/device storage

By default, the application is local-first. Data may be stored in:

- `localStorage` for metadata, settings, account/configuration data, project lists, financial lists, and application records;
- `sessionStorage` for session mode and active browser-session information;
- IndexedDB for document vault metadata, PDF blobs, project document blobs, and other large binaries;
- Browser memory and bounded in-memory caches for active previews.

The system uses separate tenant-scoped keys and IndexedDB tenant indexes for many company records. You remain responsible for local storage settings and device security.

### 3.2 Optional Supabase synchronization

If configured, the system can synchronize supported local records and binary files to the selected Supabase project. Supabase receives:

- Tenant-specific records;
- Supported localStorage record payloads;
- Vault item metadata;
- PDF, image, and document binary data;
- Sync status and sequence information;
- Supabase-authenticated account identity for authorization.

Credentials and sync-bookkeeping items are deliberately excluded from generic local-storage synchronization. The system also excludes tenant user/password/session data from regular sync records.

The selected Supabase deployment may store data in its configured cloud region. Where applicable, the Privacy Notice must identify the actual Supabase host, data location, retention, processor terms, and deletion process.

### 3.3 Desktop and mobile distribution

The Electron desktop and Capacitor Android distributions use the same application and browser storage behavior as the web app. Uninstalling or clearing application data may remove or restrict local records.

## 4. How the System Uses Personal Data

We process data to:

- Create and administer company, user, and team accounts;
- Authenticate users and enforce role-based permissions;
- Prepare and manage bid opportunities, projects, documents, and procurement packages;
- Store and retrieve statutory, technical, financial, and payment records;
- Generate and export PDF, CSV, QR-linked, or printed outputs;
- Calculate project and financial totals;
- Manage inventory, warehouses, allocation, delivery, and COGS;
- Maintain audit trails and verify cryptographic integrity;
- Synchronize records across authorized devices and tabs;
- Preserve and restore company records;
- Detect quota, sync, storage, and security errors;
- Improve and support the Service;
- Comply with legal, regulatory, accounting, procurement, and security obligations.

## 5. Legal Grounds / Philippine Data Privacy Context

Where applicable under Republic Act No. 10173 and implementing rules, processing may rely on:

- Performance of a contract or service agreement;
- Your consent for optional uploads or synchronization;
- Legitimate interests in securing and operating the Service;
- Compliance with legal, tax, procurement, accounting, labor, or government requirements;
- Protection of rights, safety, security, and fraud prevention;
- Processing necessary for a task in public interest or official function, where applicable.

Sensitive personal information should be minimized, protected, and processed only for a documented purpose. The system may display or store TIN, government registration numbers, signatory information, and procurement records. The Company should review this separately for employee and customer notices.

## 6. Data Sharing and Disclosure

BiDOCS does not normally sell personal data. Personal data may be disclosed only to:

- Authorized users and administrators within the company tenant;
- Supabase or a self-selected infrastructure provider for optional cloud synchronization;
- Hosting, backup, support, security, and PDF/browser infrastructure providers selected by the Operating Entity;
- Accountants, auditors, lawyers, engineers, or advisers authorized by the company;
- Government agencies or procuring entities for submissions or legal requirements;
- Courts, regulators, law enforcement, or authorized parties when legally required;
- A successor entity in connection with a merger, acquisition, reorganization, or lawful transfer.

Any provider receiving data must be bound by appropriate confidentiality, security, or processor terms where required.

## 7. Cross-Border and Third-Country Transfers

Optional cloud synchronization may involve data storage or processing outside the Philippines, depending on the selected Supabase region or hosting environment. Before enabling synchronization, the Operating Entity should confirm:

- Actual server region;
- Cross-border transfer controls;
- Contractual safeguards;
- Row-level security;
- Incident response arrangements;
- Retention and deletion terms.

Third-party web fonts, Google Drive integration, agency links, or external document sources are subject to their own data handling practices.

## 8. Cookies and Similar Technologies

The application may use browser storage and session state rather than cookies. There is no explicit advertisement-cookie system described in the current source.

The deployment host or optional third-party service may set or process cookies or use equivalent technologies. Any such feature must be disclosed in an updated Policy and, where required, be subject to consent controls.

## 9. Retention and Deletion

Data is retained while:

- The company account exists;
- Local browser/device storage remains available;
- Optional synchronization remains enabled;
- A project, vault, financial, inventory, or audit record is required by the company;
- Applicable law or contract requires retention.

Audit records are designed as append-only system records and are not deleted through normal edit or void workflows. Financial and audit retention periods should be defined by company policy and law.

The system may provide:

- Team-user deletion;
- Document-vault item deletion;
- Project-document slot deletion;
- Ledger void/delete controls subject to permissions;
- Company deletion locally;
- Cloud-copy deletion when online synchronization is connected.

Deleting local data or clearing browser storage may remove all data before it is synchronized or backed up. Cloud deletion may require additional confirmation and may not immediately delete third-party backups or provider logs.

## 10. Data Quality and Accuracy

Each company and authorized user is responsible for:

- Accurate account and company information;
- Restricted access to account credentials;
- Lawful upload of documents;
- Accurate project, financial, procurement, and inventory records;
- Reviewing generated PDFs and exports;
- Correcting or deleting records through authorized workflows;
- Maintaining source records and backups.

Data displayed in a generated PDF should be reviewed before submission or reliance.

## 11. Your Rights

Subject to Philippine law and applicable exemptions, a personal data subject may request:

- Information about processing;
- Access to personal data;
- Correction of inaccurate or incomplete data;
- Deletion or cessation of processing where applicable;
- Reconsideration of an automated or discretionary decision;
- Withdrawal of consent for optional processing;
- Information about recipients or third-party transfers;
- A readable copy or export where feasible.

Some records, including lawful audit trails or statutory financial documents, may need to be retained. BiDOCS role controls may require requests to be processed by the company owner or data controller.

To exercise rights, use:

- **Privacy contact:** [INSERT EMAIL]
- **Postal address:** [INSERT ADDRESS]
- **Verification required:** identity and authority to act for the company or data subject.

You may also have the right to complain to the National Privacy Commission.

## 12. Security

The system uses or includes:

- PBKDF2-SHA256 password derivation with per-user salts;
- Minimum-password validation and login lockout controls;
- Secure-session and idle-timeout behavior;
- Tenant-scoped reads and writes;
- Role and action permissions;
- Supabase authenticated sessions and row-level-security dependencies;
- Hash-chained audit records;
- IndexedDB for binary files;
- Safe-storage wrappers for browser quota handling;
- Content-Security-Policy and security headers;
- Camera, microphone, and geolocation permission restrictions;
- HTTPS requirements for protected synchronization configurations.

No local or cloud system is guaranteed to be completely secure. Users must keep devices and browsers updated, avoid shared devices, use strong passwords, restrict account access, and maintain backups.

The Company should consider additional controls for sensitive data, including endpoint encryption, backup encryption, incident procedures, retention schedules, and workforce training.

## 13. Children

BiDOCS is intended for company users, authorized procurement personnel, advisers, and administrators. It is not intended for direct use by children. If an account improperly contains a child's personal data, contact us so we can assess deletion or restriction.

## 14. Data Breach and Incident Handling

Suspected unauthorized access or loss of data should be reported promptly to [INSERT SECURITY EMAIL]. The Operating Entity should maintain incident-response procedures to:

- Preserve evidence;
- Assess affected data and users;
- Rotate credentials;
- Review audit records;
- Notify the National Privacy Commission or affected data subjects where required;
- Report optional Supabase or service-provider incidents.

## 15. Third-Party Links and Features

The Service may include links to:

- Google Fonts;
- Google Drive;
- Government websites;
- PhilGEPS/mGEPS or agency platforms;
- Supabase;
- Downloaded or external PDF sources.

Opening or submitting data to a third party is governed by that provider or agency. The system should not be assumed to control their collection or retention.

## 16. Changes to This Policy

We may update this Policy for legal, operational, security, feature, or provider changes. The effective date will be updated. Material changes may be communicated through the application or a reasonable notice method.

## 17. Contact and Complaints

**Controller / Operating Entity:** [INSERT LEGAL ENTITY NAME]  
**Address:** [INSERT ADDRESS]  
**General email:** [INSERT EMAIL]  
**Privacy email:** [INSERT PRIVACY EMAIL]  
**Support:** [INSERT SUPPORT CHANNEL]

For a complaint about privacy or data protection, contact us first. You may also contact the National Privacy Commission of the Philippines where applicable.
