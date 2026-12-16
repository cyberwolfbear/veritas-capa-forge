import type { BlastRadiusReport } from './blastRadius';
import { evaluateFmea } from './systemicRisk';
import type {
  AuditLedgerEntry,
  AuditVerificationResult,
  CapaRecord,
  RegulatoryReadinessReport
} from './types';

export interface DossierBundleInput {
  record: CapaRecord;
  readiness: RegulatoryReadinessReport;
  blastRadius: BlastRadiusReport;
  auditChain: readonly AuditLedgerEntry[];
  auditVerification: AuditVerificationResult;
  generatedAt: string;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function pureSha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15] ?? 0;
      const w2 = w[i - 2] ?? 0;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

export function computeAuditMerkleRoot(hashes: readonly string[]): string {
  if (hashes.length === 0) {
    return '0'.repeat(64);
  }
  let level = hashes.map((h) => h.trim().toLowerCase());
  while (level.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i] ?? '';
      const right = level[i + 1] ?? left;
      next.push(pureSha256Hex(`${left}:${right}`));
    }
    level = next;
  }
  return level[0] ?? '0'.repeat(64);
}

export function formatMerkleRoot(hashes: readonly string[]): string {
  const root = computeAuditMerkleRoot(hashes);
  return `${root.slice(0, 12)}…${root.slice(-8)}`;
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildInspectionDossierHtml(input: DossierBundleInput): string {
  const { record, readiness, blastRadius, auditChain, auditVerification, generatedAt } = input;
  const merkleRoot = computeAuditMerkleRoot(auditChain.map((e) => e.entryHash));
  const fmeaEval = record.fmea ? evaluateFmea(record.fmea) : null;

  const sopRows = record.linkedSops
    .map(
      (sop) =>
        `<tr><td><code>${escapeHtml(sop.id)}</code></td><td>${escapeHtml(sop.title)}</td><td>v${escapeHtml(sop.version)}</td><td>${escapeHtml(sop.spaceKey)}</td></tr>`
    )
    .join('');

  const actionRows =
    record.actions.length > 0
      ? record.actions
          .map(
            (a) =>
              `<tr><td><code>${escapeHtml(a.kind)}</code></td><td>${escapeHtml(a.description)}</td><td>${escapeHtml(a.ownerName)}</td><td><code>${escapeHtml(a.dueDate)}</code></td><td>${a.completed ? 'COMPLETE' : 'OPEN'}</td></tr>`
          )
          .join('')
      : '<tr><td colspan="5">No corrective or preventive actions logged.</td></tr>';

  const checkRows = readiness.checks
    .map(
      (c) =>
        `<tr><td><code>${escapeHtml(c.clause)}</code></td><td>${escapeHtml(c.label)}</td><td><strong>${c.satisfied ? 'PASS' : 'PENDING'}</strong></td><td>${escapeHtml(c.detail)}</td></tr>`
    )
    .join('');

  const sigRows =
    record.signatures.length > 0
      ? record.signatures
          .map(
            (s) =>
              `<tr><td>${escapeHtml(s.actorName)} (<code>${escapeHtml(s.actorId)}</code>)</td><td><code>${escapeHtml(s.role)}</code></td><td>${escapeHtml(s.meaning)}</td><td><code>${escapeHtml(s.signedAt)}</code></td></tr>`
          )
          .join('')
      : '<tr><td colspan="4">No electronic signatures recorded.</td></tr>';

  const auditRows = auditChain
    .map(
      (e) =>
        `<tr><td><code>#${e.sequence}</code></td><td><code>${escapeHtml(e.payload.timestamp)}</code></td><td><code>${escapeHtml(e.payload.eventType)}</code></td><td>${escapeHtml(e.payload.actorName)}</td><td>${escapeHtml(e.payload.summary)}</td><td><code>${escapeHtml(e.entryHash.slice(0, 16))}…</code></td></tr>`
    )
    .join('');

  const fmeaSection =
    record.fmea && fmeaEval
      ? `<section><h2>3. FMEA Quantitative Risk Assessment</h2>
<table><thead><tr><th>Stage</th><th>Severity (S)</th><th>Occurrence (O)</th><th>Detection (D)</th><th>RPN</th><th>Band</th></tr></thead>
<tbody>
<tr><td>Initial</td><td>${record.fmea.initial.s}</td><td>${record.fmea.initial.o}</td><td>${record.fmea.initial.d}</td><td><strong>${fmeaEval.initialRpn}</strong></td><td>${escapeHtml(fmeaEval.initialBand)}</td></tr>
<tr><td>Residual</td><td>${record.fmea.residual.s}</td><td>${record.fmea.residual.o}</td><td>${record.fmea.residual.d}</td><td><strong>${fmeaEval.residualRpn}</strong></td><td>${escapeHtml(fmeaEval.residualBand)}</td></tr>
</tbody></table>
<p>Net RPN Reduction: <strong>${fmeaEval.reductionPercent}%</strong></p></section>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>21 CFR Part 11 Inspection Dossier — ${escapeHtml(record.id)}</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;margin:28px;line-height:1.45;font-size:13px}
header{border-bottom:2px solid #0e7490;padding-bottom:12px;margin-bottom:18px;display:flex;justify-content:space-between;align-items:flex-start;gap:16px}
h1{margin:0 0 4px;font-size:20px}
h2{margin:20px 0 8px;font-size:14px;text-transform:uppercase;letter-spacing:.05em;color:#0e7490;border-bottom:1px solid #cbd5e1;padding-bottom:4px}
table{width:100%;border-collapse:collapse;margin:8px 0 12px;font-size:12px}
th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;vertical-align:top}
th{background:#f1f5f9;font-weight:700}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;background:#f8fafc;padding:1px 4px;border-radius:3px}
.meta{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;background:#f8fafc;border:1px solid #cbd5e1;padding:10px;border-radius:6px}
.badge{display:inline-block;padding:3px 8px;border-radius:99px;background:#e0f2fe;color:#0e7490;font-weight:700;font-size:11px}
@media print{body{margin:12mm}section{page-break-inside:avoid}}
</style>
</head>
<body>
<header>
<div>
<span class="badge">FDA 21 CFR PART 11 · ISO 13485 INSPECTION DOSSIER</span>
<h1>${escapeHtml(record.id)} — ${escapeHtml(record.title)}</h1>
<div>Jira Issue: <code>${escapeHtml(record.issueKey)}</code> · Stage: <strong>${escapeHtml(record.stage)}</strong> · Severity: <strong>${escapeHtml(record.severity)}</strong></div>
</div>
<div style="text-align:right">
<div>Generated: <code>${escapeHtml(generatedAt)}</code></div>
<div>Readiness Score: <strong>${readiness.score}%</strong></div>
<div>Audit Ledger: <strong>${auditVerification.valid ? 'INTACT' : 'BROKEN'}</strong></div>
<div>Merkle Root: <code>${escapeHtml(merkleRoot.slice(0, 20))}…</code></div>
</div>
</header>
<div class="meta">
<div><strong>Standard:</strong> ${escapeHtml(record.regulatoryStandard.replace(/_/g, ' '))}</div>
<div><strong>Affected Lot / Process:</strong> ${escapeHtml(record.affectedLotOrProcess)}</div>
<div><strong>Created By:</strong> ${escapeHtml(record.createdByName)}</div>
<div><strong>Blast Radius Score:</strong> ${blastRadius.baselineScore}/100 (${escapeHtml(blastRadius.riskTier)})</div>
<div><strong>Owner HHI:</strong> ${blastRadius.ownerHhi}</div>
<div><strong>Reachable Artifacts:</strong> ${blastRadius.totalReachable}</div>
</div>
<section>
<h2>1. Deviation &amp; Controlled SOP Traceability</h2>
<p>${escapeHtml(record.deviationSummary)}</p>
<table><thead><tr><th>SOP ID</th><th>Title</th><th>Version</th><th>Space</th></tr></thead><tbody>${sopRows}</tbody></table>
</section>
<section>
<h2>2. Containment, Root Cause &amp; Effectiveness Evidence</h2>
<p><strong>Containment Action:</strong> ${escapeHtml(record.containmentAction || 'Pending')} (Owner: <code>${escapeHtml(record.containmentOwnerId || 'Unassigned')}</code>, Verified: <code>${escapeHtml(record.containmentVerifiedAt || 'Pending')}</code>)</p>
<p><strong>Root Cause (${escapeHtml(record.rootCauseMethod || 'UNASSIGNED')}):</strong> ${escapeHtml(record.rootCauseStatement || 'Pending')}</p>
<p><strong>Effectiveness (${escapeHtml(record.effectivenessOutcome)}):</strong> ${escapeHtml(record.effectivenessEvidence || 'Pending')}</p>
<table><thead><tr><th>Kind</th><th>Action Description</th><th>Owner</th><th>Due Date</th><th>Status</th></tr></thead><tbody>${actionRows}</tbody></table>
</section>
${fmeaSection}
<section>
<h2>4. Regulatory Readiness Checklist</h2>
<table><thead><tr><th>Clause</th><th>Control</th><th>Status</th><th>Detail</th></tr></thead><tbody>${checkRows}</tbody></table>
</section>
<section>
<h2>5. Electronic Signatures (21 CFR 11.50 / 11.10g)</h2>
<table><thead><tr><th>Signer</th><th>Role</th><th>Attestation Meaning</th><th>Timestamp</th></tr></thead><tbody>${sigRows}</tbody></table>
</section>
<section>
<h2>6. Tamper-Evident SHA-256 Audit Ledger</h2>
<p>Full Merkle Root: <code>${escapeHtml(merkleRoot)}</code></p>
<table><thead><tr><th>Seq</th><th>Timestamp</th><th>Event</th><th>Actor</th><th>Summary</th><th>SHA-256 Digest</th></tr></thead><tbody>${auditRows}</tbody></table>
</section>
</body>
</html>`;
}

export function buildAuditBundleJson(input: DossierBundleInput): string {
  const { record, readiness, blastRadius, auditChain, auditVerification, generatedAt } = input;
  const merkleRoot = computeAuditMerkleRoot(auditChain.map((e) => e.entryHash));
  const fmeaEvaluation = record.fmea ? evaluateFmea(record.fmea) : null;

  return JSON.stringify(
    {
      schemaVersion: 'veritas-capa-21cfr11-v1',
      generatedAt,
      merkleRoot,
      auditVerification,
      capaRecord: record,
      readiness,
      fmeaEvaluation,
      blastRadiusSummary: {
        rootId: blastRadius.rootId,
        baselineScore: blastRadius.baselineScore,
        residualScore: blastRadius.residualScore,
        riskTier: blastRadius.riskTier,
        ownerHhi: blastRadius.ownerHhi,
        totalReachable: blastRadius.totalReachable,
        containmentRecommendations: blastRadius.containmentRecommendations
      },
      auditChain
    },
    null,
    2
  );
}
