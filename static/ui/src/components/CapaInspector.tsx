import { useState } from 'react';
import { CAPA_STAGE_ORDER } from '../../../../src/domain/capaFsm';
import { AuditTamperPanel } from './AuditTamperPanel';
import { EvidenceWorkbench } from './EvidenceWorkbench';
import type {
  AuditLedgerEntry,
  AuditVerificationResult,
  BlastRadiusReport,
  CapaActionItem,
  CapaStage,
  ElectronicSignature,
  EnrichedCapaRecord,
  EvidenceUpdatePayload,
  TransitionGuardResult
} from '../types';

interface CapaInspectorProps {
  item: EnrichedCapaRecord;
  blastRadius: BlastRadiusReport;
  auditChain: AuditLedgerEntry[];
  auditVerification: AuditVerificationResult;
  busy: boolean;
  onAdvanceStage: (capaId: string, target: CapaStage) => Promise<void>;
  onRecordSignature: (
    capaId: string,
    role: ElectronicSignature['role'],
    meaning: string
  ) => Promise<void>;
  onToggleAction: (capaId: string, actions: CapaActionItem[]) => Promise<void>;
  onUpdateEvidence: (capaId: string, updates: EvidenceUpdatePayload) => Promise<void>;
  onVerifyAudit: () => Promise<void>;
  onNotify?: (msg: string) => void;
  lastGuardFailure: TransitionGuardResult | null;
}

const STAGE_LABELS: Record<CapaStage, string> = {
  DEVIATION: '1. Deviation',
  CONTAINMENT: '2. Containment',
  ROOT_CAUSE: '3. Root Cause',
  CAPA_PLAN: '4. CAPA Plan',
  EFFECTIVENESS: '5. Effectiveness',
  CLOSED: '6. Audit Closed'
};

export function CapaInspector({
  item,
  blastRadius,
  auditChain,
  auditVerification,
  busy,
  onAdvanceStage,
  onRecordSignature,
  onToggleAction,
  onUpdateEvidence,
  onVerifyAudit,
  onNotify,
  lastGuardFailure
}: CapaInspectorProps) {
  const [sigRole, setSigRole] = useState<ElectronicSignature['role']>('INDEPENDENT_REVIEWER');
  const [sigMeaning, setSigMeaning] = useState(
    'Independent QA Auditor verified 21 CFR Part 11 evidence and closure readiness'
  );

  const { record, readiness, allowedNextStages, nextStageGuards } = item;
  const currentIndex = CAPA_STAGE_ORDER.indexOf(record.stage);
  const primaryNext = allowedNextStages[0];
  const primaryGuard = primaryNext ? nextStageGuards[primaryNext] : undefined;

  async function handleSign(e: React.FormEvent) {
    e.preventDefault();
    if (!sigMeaning.trim()) {
      return;
    }
    await onRecordSignature(record.id, sigRole, sigMeaning.trim());
  }

  async function handleActionCheckbox(actionId: string) {
    const nextActions = record.actions.map((a) =>
      a.id === actionId ? { ...a, completed: !a.completed } : a
    );
    await onToggleAction(record.id, nextActions);
  }

  return (
    <div className="inspector-stack">
      <section className="card">
        <div className="card-header">
          <div>
            <div className="meta-row">
              <span className="mono id-tag">{record.id}</span>
              <span className="mono issue-tag">{record.issueKey}</span>
              <span className={`pill sev-${record.severity.toLowerCase()}`}>{record.severity}</span>
              <span className="pill subtle-pill">{record.regulatoryStandard.replace(/_/g, ' ')}</span>
            </div>
            <h2 className="inspector-title">{record.title}</h2>
            <p className="inspector-sub">
              Lot / Process: <strong className="mono">{record.affectedLotOrProcess}</strong> · Creator:{' '}
              {record.createdByName}
            </p>
          </div>
          <div className="readiness-ring">
            <span className="readiness-num mono">{readiness.score}%</span>
            <span className="readiness-cap">Audit Ready</span>
          </div>
        </div>

        <p className="summary-copy">{record.deviationSummary}</p>

        <div className="fsm-rail" role="list" aria-label="CAPA finite state machine stages">
          {CAPA_STAGE_ORDER.map((stage, idx) => {
            const stateClass =
              idx < currentIndex ? 'done' : idx === currentIndex ? 'active' : 'upcoming';
            return (
              <div key={stage} className={`fsm-step ${stateClass}`} role="listitem">
                <span className="fsm-dot" />
                <span className="fsm-label">{STAGE_LABELS[stage]}</span>
              </div>
            );
          })}
        </div>

        <div className="transition-bar">
          {primaryNext ? (
            <>
              <button
                type="button"
                className={`btn ${primaryGuard?.allowed ? 'btn-primary' : 'btn-outline'}`}
                disabled={busy}
                onClick={() => onAdvanceStage(record.id, primaryNext)}
              >
                Advance to {primaryNext.replace('_', ' ')}
              </button>
              {primaryGuard && !primaryGuard.allowed ? (
                <span className="guard-hint">
                  Blocked by {primaryGuard.missingRequirements.length} regulatory guard(s)
                </span>
              ) : (
                <span className="guard-ok">All deterministic transition guards satisfied</span>
              )}
            </>
          ) : (
            <span className="guard-ok">
              Record is hermetically CLOSED and locked under 21 CFR Part 11.
            </span>
          )}
        </div>

        {lastGuardFailure && !lastGuardFailure.allowed ? (
          <div className="banner banner-critical">
            <strong>Transition Blocked ({lastGuardFailure.fromStage} -&gt; {lastGuardFailure.toStage}):</strong>
            <ul className="guard-list">
              {lastGuardFailure.missingRequirements.map((req) => (
                <li key={req}>{req}</li>
              ))}
            </ul>
            <div className="clause-row">
              {lastGuardFailure.violatedClauses.map((clause) => (
                <span key={clause} className="mono clause-badge">
                  {clause}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      <div className="two-col-grid">
        <section className="card">
          <div className="card-header">
            <div>
              <p className="eyebrow">21 CFR PART 11 · ISO 13485</p>
              <h3 className="card-title">Regulatory Readiness Checklist</h3>
            </div>
            <span className={`pill ${readiness.readyForAuditClosure ? 'risk-low' : 'risk-moderate'}`}>
              {readiness.checks.filter((c) => c.satisfied).length}/{readiness.checks.length} Passed
            </span>
          </div>
          <ul className="check-list">
            {readiness.checks.map((check) => (
              <li key={check.clause} className={`check-item ${check.satisfied ? 'pass' : 'fail'}`}>
                <span className="check-icon">{check.satisfied ? '✓' : '!'}</span>
                <div>
                  <div className="check-top">
                    <strong>{check.label}</strong>
                    <span className="mono clause-mini">{check.clause}</span>
                  </div>
                  <p className="check-detail">{check.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <p className="eyebrow">ACTIONS &amp; ELECTRONIC SIGN-OFF</p>
              <h3 className="card-title">CAPA Execution &amp; Attestation</h3>
            </div>
          </div>

          <div className="sub-section">
            <h4 className="sub-heading">Linked Controlled SOPs</h4>
            <div className="sop-chips">
              {record.linkedSops.map((sop) => (
                <span key={sop.id} className="sop-chip">
                  <strong className="mono">{sop.id}</strong> · {sop.title} (v{sop.version})
                </span>
              ))}
            </div>
          </div>

          {record.actions.length > 0 ? (
            <div className="sub-section">
              <h4 className="sub-heading">Corrective &amp; Preventive Actions</h4>
              <div className="action-list">
                {record.actions.map((action) => (
                  <label key={action.id} className="action-row">
                    <input
                      type="checkbox"
                      checked={action.completed}
                      disabled={busy || record.stage === 'CLOSED'}
                      onChange={() => handleActionCheckbox(action.id)}
                    />
                    <div>
                      <div className="action-meta">
                        <span className="mono kind-chip">{action.kind}</span>
                        <span>{action.ownerName}</span>
                        <span className="mono">Due {action.dueDate}</span>
                      </div>
                      <p className="action-desc">{action.description}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          <div className="sub-section">
            <h4 className="sub-heading">
              Electronic Signatures ({record.signatures.length})
            </h4>
            {record.signatures.length > 0 ? (
              <ul className="sig-list">
                {record.signatures.map((sig, i) => (
                  <li key={`${sig.actorId}-${i}`} className="sig-row">
                    <div>
                      <strong>{sig.actorName}</strong>{' '}
                      <span className="mono kind-chip">{sig.role}</span>
                      <p className="sig-meaning">{sig.meaning}</p>
                    </div>
                    <span className="mono sig-time">{sig.signedAt.slice(0, 19).replace('T', ' ')}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty-inline">No electronic signatures recorded yet.</p>
            )}

            {record.stage !== 'CLOSED' ? (
              <form className="sig-form" onSubmit={handleSign}>
                <select
                  value={sigRole}
                  onChange={(e) => setSigRole(e.target.value as ElectronicSignature['role'])}
                  aria-label="Signature role"
                >
                  <option value="INDEPENDENT_REVIEWER">Independent Reviewer (21 CFR 11.10g)</option>
                  <option value="QA_LEAD">QA Lead (21 CFR 11.50a)</option>
                  <option value="PROCESS_OWNER">Process Owner</option>
                </select>
                <input
                  type="text"
                  value={sigMeaning}
                  onChange={(e) => setSigMeaning(e.target.value)}
                  placeholder="Electronic attestation meaning..."
                  aria-label="Signature attestation meaning"
                />
                <button type="submit" className="btn btn-secondary" disabled={busy}>
                  Record E-Signature
                </button>
              </form>
            ) : null}
          </div>
        </section>
      </div>

      <EvidenceWorkbench
        record={record}
        busy={busy}
        onUpdateEvidence={onUpdateEvidence}
      />

      <AuditTamperPanel
        record={record}
        readiness={readiness}
        blastRadius={blastRadius}
        auditChain={auditChain}
        auditVerification={auditVerification}
        busy={busy}
        onVerifyAudit={onVerifyAudit}
        onNotify={onNotify}
      />
    </div>
  );
}
