import { useEffect, useMemo, useState } from 'react';
import { isValidIsoTimestamp } from '../../../../src/domain/capaFsm';
import {
  buildAuditBundleJson,
  buildInspectionDossierHtml,
  formatMerkleRoot
} from '../../../../src/domain/dossierBuilder';
import type {
  AuditLedgerEntry,
  AuditVerificationResult,
  BlastRadiusReport,
  CapaRecord,
  RegulatoryReadinessReport
} from '../types';

interface AuditTamperPanelProps {
  record: CapaRecord;
  readiness: RegulatoryReadinessReport;
  blastRadius: BlastRadiusReport;
  auditChain: AuditLedgerEntry[];
  auditVerification: AuditVerificationResult;
  busy: boolean;
  onVerifyAudit: () => Promise<void>;
  onNotify?: (msg: string) => void;
}

interface RowDiagnostic {
  status: 'VALID' | 'BROKEN' | 'CASCADE';
  reason?: string;
  storedHash: string;
  recomputedHash: string;
}

const GENESIS_HASH = '0'.repeat(64);

function canonicalizePayload(value: unknown): string {
  if (value === null || value === undefined) {
    return 'null';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  }
  if (typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (value instanceof Date) {
    return JSON.stringify(Number.isFinite(value.getTime()) ? value.toISOString() : null);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizePayload(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalizePayload(v)}`).join(',')}}`;
  }
  return 'null';
}

async function webCryptoSha256(material: string): Promise<string> {
  const bytes = new TextEncoder().encode(material);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function analyzeChainWithWebCrypto(
  chain: readonly AuditLedgerEntry[]
): Promise<{
  verification: AuditVerificationResult;
  diagnostics: Map<number, RowDiagnostic>;
}> {
  const diagnostics = new Map<number, RowDiagnostic>();
  let expectedPrev = GENESIS_HASH;
  let lastTs: number | undefined;
  let firstBrokenSeq: number | undefined;
  let firstReason: string | undefined;

  for (let i = 0; i < chain.length; i += 1) {
    const entry = chain[i];
    if (!entry) {
      continue;
    }
    const recomputedHash = await webCryptoSha256(
      `${entry.sequence}|${entry.previousHash}|${canonicalizePayload(entry.payload)}`
    );

    if (firstBrokenSeq !== undefined) {
      diagnostics.set(entry.sequence, {
        status: 'CASCADE',
        reason: `Downstream trust broken by sequence #${firstBrokenSeq}.`,
        storedHash: entry.entryHash,
        recomputedHash
      });
      expectedPrev = entry.entryHash;
      continue;
    }

    let failureReason: string | undefined;
    if (entry.sequence !== i + 1) {
      failureReason = `Expected sequence #${i + 1}, found #${entry.sequence}.`;
    } else if (!isValidIsoTimestamp(entry.payload.timestamp)) {
      failureReason = 'Invalid ISO-8601 timestamp.';
    } else if (lastTs !== undefined && Date.parse(entry.payload.timestamp) < lastTs) {
      failureReason = 'Backdated timestamp + SHA-256 digest mismatch.';
    } else if (entry.previousHash !== expectedPrev) {
      failureReason = 'Previous block hash linkage mismatch.';
    } else if (entry.entryHash !== recomputedHash) {
      failureReason = 'SHA-256 payload digest mismatch (forged record).';
    }

    if (failureReason) {
      firstBrokenSeq = entry.sequence;
      firstReason = failureReason;
      diagnostics.set(entry.sequence, {
        status: 'BROKEN',
        reason: failureReason,
        storedHash: entry.entryHash,
        recomputedHash
      });
    } else {
      diagnostics.set(entry.sequence, {
        status: 'VALID',
        storedHash: entry.entryHash,
        recomputedHash
      });
    }

    expectedPrev = entry.entryHash;
    lastTs = Date.parse(entry.payload.timestamp);
  }

  const verification: AuditVerificationResult =
    firstBrokenSeq !== undefined
      ? {
          valid: false,
          checkedCount: firstBrokenSeq - 1,
          brokenAtSequence: firstBrokenSeq,
          reason: firstReason ?? 'Tampering detected.'
        }
      : {
          valid: true,
          checkedCount: chain.length
        };

  return { verification, diagnostics };
}

function triggerBlobDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function AuditTamperPanel({
  record,
  readiness,
  blastRadius,
  auditChain,
  auditVerification,
  busy,
  onVerifyAudit,
  onNotify
}: AuditTamperPanelProps) {
  const [tamperMode, setTamperMode] = useState<'NONE' | 'BACKDATE' | 'ALTER_SIG'>('NONE');
  const [sandboxChain, setSandboxChain] = useState<AuditLedgerEntry[] | null>(null);
  const [sandboxVerification, setSandboxVerification] =
    useState<AuditVerificationResult | null>(null);
  const [diagnostics, setDiagnostics] = useState<Map<number, RowDiagnostic>>(new Map());
  const [verifyingSandbox, setVerifyingSandbox] = useState(false);

  const headHash = auditChain[auditChain.length - 1]?.entryHash ?? '';
  useEffect(() => {
    setTamperMode('NONE');
    setSandboxChain(null);
    setSandboxVerification(null);
    setDiagnostics(new Map());
  }, [auditChain.length, headHash]);

  const activeChain = sandboxChain ?? auditChain;
  const activeVerification = sandboxVerification ?? auditVerification;
  const merklePreview = useMemo(
    () => formatMerkleRoot(activeChain.map((e) => e.entryHash)),
    [activeChain]
  );

  const displayedEntries = useMemo(() => {
    if (tamperMode !== 'NONE') {
      return activeChain.slice().reverse();
    }
    return activeChain
      .filter((entry) => entry.payload.capaId === record.id || entry.payload.capaId === 'WORKSPACE')
      .slice()
      .reverse();
  }, [activeChain, record.id, tamperMode]);

  async function runTamperSimulation(mode: 'BACKDATE' | 'ALTER_SIG') {
    if (auditChain.length === 0) {
      return;
    }
    setVerifyingSandbox(true);
    try {
      const cloned = structuredClone(auditChain);
      if (mode === 'BACKDATE') {
        const targetIdx = cloned.length >= 2 ? 1 : 0;
        const target = cloned[targetIdx];
        if (target) {
          target.payload.timestamp = '2020-01-01T00:00:00Z';
          target.payload.summary = `[BACKDATED] ${target.payload.summary}`;
        }
      } else {
        let targetIdx = cloned.length - 1;
        for (let i = cloned.length - 1; i >= 0; i -= 1) {
          if (cloned[i]?.payload.eventType === 'SIGNATURE_RECORDED') {
            targetIdx = i;
            break;
          }
        }
        const target = cloned[targetIdx];
        if (target) {
          target.payload.actorName = 'Unverified Actor (Altered)';
          target.payload.summary = 'FORGED: Bypassed independent QA review attestation.';
        }
      }

      const result = await analyzeChainWithWebCrypto(cloned);
      setTamperMode(mode);
      setSandboxChain(cloned);
      setSandboxVerification(result.verification);
      setDiagnostics(result.diagnostics);
      onNotify?.(
        `Tamper sandbox active: WebCrypto SHA-256 caught integrity break at #${result.verification.brokenAtSequence ?? '?'}.`
      );
    } finally {
      setVerifyingSandbox(false);
    }
  }

  function handleRestoreLedger() {
    setTamperMode('NONE');
    setSandboxChain(null);
    setSandboxVerification(null);
    setDiagnostics(new Map());
    onNotify?.('Restored intact SHA-256 audit ledger (live records were never modified).');
  }

  function handleExportHtml() {
    const html = buildInspectionDossierHtml({
      record,
      readiness,
      blastRadius,
      auditChain,
      auditVerification,
      generatedAt: new Date().toISOString()
    });
    triggerBlobDownload(html, `${record.id}-21cfr11-dossier.html`, 'text/html;charset=utf-8');
    onNotify?.(`Exported 21 CFR Part 11 Inspection Dossier for ${record.id} (HTML).`);
  }

  function handleExportJson() {
    const json = buildAuditBundleJson({
      record,
      readiness,
      blastRadius,
      auditChain,
      auditVerification,
      generatedAt: new Date().toISOString()
    });
    triggerBlobDownload(json, `${record.id}-audit-bundle.json`, 'application/json;charset=utf-8');
    onNotify?.(`Exported verifiable SHA-256 Audit Bundle for ${record.id} (JSON).`);
  }

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <p className="eyebrow">TAMPER-EVIDENT SHA-256 LEDGER · 21 CFR PART 11</p>
          <h3 className="card-title">Immutable Compliance Audit Trail</h3>
        </div>
        <div className="audit-actions">
          <span className="pill subtle-pill mono" title="Deterministic SHA-256 Merkle root">
            MERKLE {merklePreview}
          </span>
          <span className={`pill ${activeVerification.valid ? 'risk-low' : 'risk-critical'}`}>
            {activeVerification.valid
              ? `VERIFIED · ${activeVerification.checkedCount} BLOCKS`
              : `TAMPER ALERT AT #${activeVerification.brokenAtSequence ?? '?'}`}
          </span>
          <button type="button" className="btn btn-outline btn-xs" disabled={busy} onClick={onVerifyAudit}>
            Verify Hash Chain
          </button>
        </div>
      </div>

      <div className="tamper-toolbar">
        <div className="tamper-group">
          <button
            type="button"
            className="btn btn-outline btn-xs"
            disabled={verifyingSandbox || auditChain.length === 0}
            onClick={() => void runTamperSimulation('BACKDATE')}
          >
            Simulate Tamper: Backdate #2
          </button>
          <button
            type="button"
            className="btn btn-outline btn-xs"
            disabled={verifyingSandbox || auditChain.length === 0}
            onClick={() => void runTamperSimulation('ALTER_SIG')}
          >
            Simulate Tamper: Alter E-Signature
          </button>
          {tamperMode !== 'NONE' ? (
            <button type="button" className="btn btn-primary btn-xs" onClick={handleRestoreLedger}>
              Restore Intact Ledger
            </button>
          ) : null}
        </div>
        <div className="tamper-group">
          <button type="button" className="btn btn-secondary btn-xs" onClick={handleExportHtml}>
            Export 21 CFR Part 11 Dossier (HTML)
          </button>
          <button type="button" className="btn btn-outline btn-xs" onClick={handleExportJson}>
            Export Audit Bundle (JSON)
          </button>
        </div>
      </div>

      {tamperMode !== 'NONE' && !activeVerification.valid ? (
        <div className="banner banner-critical tamper-alert">
          <strong>Live WebCrypto SHA-256 Tamper Detection (Non-Destructive Sandbox):</strong>{' '}
          Block <span className="mono">#{activeVerification.brokenAtSequence}</span> failed
          cryptographic verification ({activeVerification.reason}). All downstream blocks are
          invalidated in cascade.
        </div>
      ) : null}

      <div className="table-wrap">
        <table className="audit-table">
          <thead>
            <tr>
              <th>Seq</th>
              <th>Event</th>
              <th>Actor</th>
              <th>Summary &amp; Timestamp</th>
              <th>SHA-256 Digest</th>
            </tr>
          </thead>
          <tbody>
            {displayedEntries.map((entry) => {
              const diag = diagnostics.get(entry.sequence);
              const rowClass =
                diag?.status === 'BROKEN'
                  ? 'audit-row-broken'
                  : diag?.status === 'CASCADE'
                    ? 'audit-row-cascade'
                    : '';
              return (
                <tr key={entry.sequence} className={rowClass}>
                  <td className="mono">#{entry.sequence}</td>
                  <td>
                    <span className="mono event-chip">{entry.payload.eventType}</span>
                    {diag?.status === 'BROKEN' ? (
                      <div className="tamper-tag mono">BROKEN</div>
                    ) : diag?.status === 'CASCADE' ? (
                      <div className="tamper-tag cascade mono">CASCADE</div>
                    ) : null}
                  </td>
                  <td>{entry.payload.actorName}</td>
                  <td>
                    <div>{entry.payload.summary}</div>
                    <div className="mono audit-ts">{entry.payload.timestamp}</div>
                    {diag?.reason ? <div className="tamper-reason">{diag.reason}</div> : null}
                  </td>
                  <td className="mono hash-cell" title={entry.entryHash}>
                    {diag?.status === 'BROKEN' ? (
                      <div className="hash-diff">
                        <span className="hash-stored">
                          Stored: {diag.storedHash.slice(0, 12)}…
                        </span>
                        <span className="hash-recomp">
                          Actual: {diag.recomputedHash.slice(0, 12)}…
                        </span>
                      </div>
                    ) : (
                      `${entry.entryHash.slice(0, 14)}…`
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
