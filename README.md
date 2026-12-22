# Veritas CAPA — Quality & Teamwork Graph Compliance Ledger

> **Codegeist 2026** (Apps for Specialized Industries · Best Apps with Teamwork Graph Integration) — [Live Demo Video (2:02)](https://youtu.be/035KOikoYW0) · [Devpost Submission](https://devpost.com/software/veritas-capa)

**Veritas CAPA** is an Atlassian Forge app built for regulated pharmaceutical, medical device, and manufacturing quality teams (ISO 13485, FDA 21 CFR Part 11, IATF 16949). It runs 100% on Atlassian infrastructure (`nodejs24.x`, Forge KVS, zero external egress, $0 LLM cost) and fuses Jira deviations, Confluence SOPs, and the **Atlassian Teamwork Graph API** into a tamper-evident CAPA workspace.

## Key Capabilities

- **Teamwork Graph Blast-Radius, Vertex Cut-Set & HHI Concentration**: Executes four live curated Teamwork Graph GraphQL queries (`atlassianUserContent` with Relay cursor pagination, `atlassianUserWorkItems`, `atlassianUserInTeams`, and concurrent 2-hop `confluencePageLinkedConfluencePages` SOP cascade traversal) under granular `read:graph:<object>:<product>` scopes to map impacted Confluence SOPs, quarantined lots, linked Jira deviations, teams, **vertex cut-set containment leverage** (which single node halts the largest downstream cascade), and **Herfindahl-Hirschman Index (HHI)** Single-Point-of-Failure (SPOF) owner bottlenecks.
- **Formal 6-Stage CAPA State Machine**: Enforces deterministic transition guards across `DEVIATION -> CONTAINMENT -> ROOT_CAUSE -> CAPA_PLAN -> EFFECTIVENESS -> CLOSED` with live ISO 13485 / 21 CFR Part 11 clause citations.
- **21 CFR Part 11 Electronic Signatures & Separation of Duties**: Validates normalized actor identities, ISO-8601 timestamps, attestation meanings, and independent reviewer separation from both the creator and QA Lead.
- **Tamper-Evident SHA-256 Audit Ledger, Live Tamper Sandbox & Inspection Dossier Export**: Append-only hash-chained ledger with canonical JSON serialization, monotonic timestamp checks, a **non-destructive WebCrypto SHA-256 tamper simulation sandbox** (backdating / altering e-signatures), and one-click **21 CFR Part 11 Inspection Dossier (HTML)** and **JSON Audit Bundle with SHA-256 Merkle Root** export.
- **Systemic Recurrence Radar & FMEA RPN Workbench**: Bipartite CAPA-artifact **Jaccard overlap** clustering detects recurring systemic hubs across deviations, paired with an interactive **FMEA Risk Priority Number (Severity × Occurrence × Detection)** risk-reduction workbench.
- **Zero-Friction Evaluation**: Automatically seeds 4 regulated pharma/medtech CAPA records, a verified SHA-256 audit ledger, and blast-radius context on first load (with atomic Forge KVS initialization respecting explicit **Reset** and one-click **Load Demo Data**), auto-binds the primary demo CAPA on blank Jira issues, and gracefully merges or degrades if a test site has sparse data or pending Organization Admin Teamwork Graph scopes.

## Quick Start

```bash
npm install
npm --prefix static/ui install
npm run typecheck
npm run lint
npm run build
```

## Deploy to Atlassian Forge

```bash
forge login
forge register
forge deploy -e production
forge install -e production
```
