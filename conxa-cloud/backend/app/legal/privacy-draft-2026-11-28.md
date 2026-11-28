# Privacy Policy

DRAFT. Not in force and not shown to anyone yet. Review it, then publish it as described at the end.

Version: privacy-draft-2026-11-28
Last updated: November 28, 2026

How CONXA collects, uses, stores, shares, and protects information across the website, dashboard, Build Studio, cloud services, and runtime telemetry.

## Summary

- CONXA collects account, workspace, billing, product usage, package, support, and telemetry information needed to provide the service.
- Build Studio is a desktop app. Screen video, screenshots and saved sign-ins stay on your machine. When your company has workspace sync switched on, your workflows, their recorded steps and your chats are copied to storage so that other authorized people in your company can continue the work.
- Target-site browser session files are local-only runtime or Build Studio state and are not intended to be uploaded in skill packages.
- CONXA does not sell personal information or use advertising cookies by default.

## Scope of this policy

This Privacy Policy explains how CONXA handles information when you visit the website, sign in to the cloud dashboard, use the Build Studio, publish packages, install the runtime, contact support, or use billing features.

If your organization signs a separate agreement, data processing addendum, order form, or enterprise security document with CONXA, that written agreement controls where it conflicts with this public policy.

## Information we collect

| Category | Examples | Purpose |
| --- | --- | --- |
| Account and identity information | Name, email, organization, sign-in identifiers, workspace role, and authentication metadata from Clerk or similar providers. | Create accounts, secure dashboard access, manage workspaces, and support account recovery. |
| Workspace and skill package information | Company names, slugs, workflow names, package versions, installer metadata, usage meters, and publish status. | Host packages, show dashboard state, enforce plan limits, and deliver updates. |
| Build and compile information | Recorded workflow metadata, step descriptions, selected screenshots, DOM-derived signals, validation settings, and compile logs where submitted for compile-time assistance. | Generate and improve skill packages, troubleshoot build failures, and meter compile usage. |
| Billing information | Plan tier, subscription status, payment provider identifiers, billing period, checkout events, and invoice-related metadata. | Operate subscriptions, process payments, prevent fraud, and maintain tax or accounting records. |
| Telemetry information | Skill identifiers, run status, timestamps, recovery counts, duration, compact errors, runtime version, and package version. | Provide observability, diagnose failures, improve reliability, and measure product health. |
| Legal acceptance records | Your user ID, email, name, workspace, and role; the version and content hashes of the Terms and Privacy Policy you accepted; the server timestamp; your IP address at that moment; the Build Studio version; and the machine identifier described above. | Record and evidence your agreement to the CONXA terms, and establish which version of each document you accepted. Retained for as long as needed to evidence the agreement. |
| Support information | Messages, screenshots, logs, attachments, contact details, and diagnostic context that you choose to send. | Respond to support requests and investigate incidents. |

## Local-only browser session data

Target-application browser sessions can contain cookies, local storage, and authentication state. CONXA treats this as sensitive local state. It is used by the Build Studio or runtime on the local machine and is not intended to be included in published skill packages.

The runtime stores browser sessions locally and encrypts them at rest where supported. You should not upload auth files, browser profiles, passwords, or raw customer credentials to CONXA support unless a secure support process is agreed first.

## What Build Studio keeps on your machine

Build Studio is a desktop application. Workflow recordings, page snapshots, screenshots, compiled skill packages, and built installers are written to your own machine. Video and screenshots stay there. Other parts of your work leave it when you publish, upload or send them, or through workspace sync as described below.

Your Build Studio sign-in tokens are stored in the operating system credential store, not in ordinary files. Your acceptance of the Terms and this policy is recorded on CONXA servers against your signed-in account, so the app does not ask again and so CONXA holds a record of the agreement — see the legal acceptance records row above.

Content leaves your machine only for actions you take: signing in, compile-time assistance that calls a model provider through CONXA, publishing a skill package, uploading an installer, sending support material, and the product and telemetry events described above.

## Workspace sync

Your company's admin can switch on workspace sync. While it is on, Build Studio copies the following so another person your admin has authorized for the same group can continue your work:

- workflows and compiled skills;
- recorded steps and page details captured while recording (what you clicked and typed into pages, with passwords left out), and the model's description of the recording;
- the questions asked about a workflow, your answers and your chat history;
- group settings, without any saved sign-in.

Never copied: screen video, screenshots, downloaded files, saved sign-ins and cookies, and the values you typed into a test.

Your general chats and remembered answers are copied too, visible only to you.

Where it is stored depends on your plan. On Trial, Team and Business it is stored on CONXA's cloud. On Enterprise it stays on your computers unless your admin connects your company's own storage, in which case file contents go to that storage and CONXA keeps only the list of files, who changed them and who may see them.

People who can see it: those your admin gives permission to the group, and your admin. Deleting a workflow in Build Studio removes it from sync. Ask your admin, or contact us, to have stored copies erased.

## Who used what

To enforce limits your admin sets, CONXA records AI token use by person, workflow, group and app. Your admin can see these totals.

## Signing in on a computer that runs workflows

Your company may require you to sign in once on a computer before your workflows are downloaded to it. CONXA then stores your email, the computer's name and an installation identifier, and your admin can see and remove that computer.

## How we use information

- Provide, secure, and operate the website, dashboard, Build Studio, cloud APIs, and runtime update services.
- Authenticate users, manage workspace membership, and enforce plan entitlements.
- Compile and repair workflows when you request compile-time AI assistance.
- Host skill packages and installers and deliver updates to installed runtimes.
- Process payments and maintain subscription records.
- Send service messages, security notices, support responses, and operational updates.
- Detect abuse, investigate failures, maintain logs, and improve product reliability.
- Comply with applicable law, accounting duties, dispute resolution, and legal process.

## Compile-time LLM processing

CONXA may route compile-time prompts to third-party LLM providers or model infrastructure when you request compilation, semantic repair, selector repair, visual anchor generation, or related Human Edit assistance.

The information sent to an LLM provider depends on the feature. It may include workflow descriptions, selected DOM context, element metadata, validation goals, or selected screenshots. It should not include target-site browser session files or passwords.

Runtime execution of an already compiled skill is separate from compile-time LLM assistance. The cloud does not execute your target workflow merely because a build-time model was used to create the skill package.

## How information is shared

CONXA shares information with service providers that help deliver the product. These may include identity providers, hosting providers, payment processors, LLM providers, email/support tools, analytics or logging tools, and security infrastructure.

CONXA may disclose information when required by law, to protect users or the service, to investigate abuse, in connection with a business transaction, or with your direction or consent.

> **No sale of personal information**
>
> CONXA does not sell personal information and does not use advertising cookies by default. If advertising or cross-context behavioral tracking is added later, this policy and cookie disclosures should be updated before use.

## Retention

CONXA keeps information for as long as needed to provide the service, maintain business records, comply with legal obligations, resolve disputes, enforce agreements, and protect the service.

Retention may vary by plan and data type. Telemetry is not retained on the free trial tier, is kept 90 days on Starter and 1 year on Pro, and follows contract terms on Enterprise. Support records and billing records may be kept longer when needed for accounting, tax, fraud prevention, or legal reasons.

## Your privacy rights

Depending on where you live, you may have rights to access, correct, delete, restrict, object to, export, or receive information about personal data processing. You may also have rights related to consent withdrawal, grievance redressal, nomination, or non-discrimination.

To make a request, contact founder@conxa.in. We may need to verify your identity and workspace authority before acting on a request. If your employer or customer organization controls the workspace, CONXA may direct your request to that organization where appropriate.

## Children

CONXA is a business software platform. It is not directed to children, and users should not create accounts or submit personal information if they are not legally permitted to use business software services in their jurisdiction.

## International transfers

CONXA may process information in countries other than your own through hosting, identity, support, payment, and LLM service providers. Where required, transfer safeguards should be addressed through customer agreements, subprocessors, or applicable statutory mechanisms.

## Contact

For privacy questions, data requests, or complaints, contact founder@conxa.in. Enterprise customers should also use any support channel or contract contact specified in their order form.

---

Publishing this draft (not part of the policy): copy it to `privacy-<date>.md`, render the matching terms file, update the text in `conxa-cloud/frontend/src/content/publicDocs.ts`, bump `CURRENT_LEGAL_VERSION` in `app/legal/__init__.py` (this asks every user to accept again), move the database off the free plan, and only then set `SKILL_STUDIO_SYNC_ENABLED=true`.
