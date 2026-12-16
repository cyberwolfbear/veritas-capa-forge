import { useEffect, useState } from 'react';
import { clampFmeaFactor, evaluateFmea } from '../../../../src/domain/systemicRisk';
import type {
  CapaFmeaAssessment,
  CapaRecord,
  EffectivenessOutcome,
  EvidenceUpdatePayload,
  RootCauseMethod
} from '../types';

interface EvidenceWorkbenchProps {
  record: CapaRecord;
  busy: boolean;
  onUpdateEvidence: (capaId: string, updates: EvidenceUpdatePayload) => Promise<void>;
}

type EvidenceTab = 'CONTAINMENT' | 'ROOT_CAUSE' | 'EFFECTIVENESS';

function defaultTabForStage(stage: CapaRecord['stage']): EvidenceTab {
  if (stage === 'DEVIATION' || stage === 'CONTAINMENT') {
    return 'CONTAINMENT';
  }
  if (stage === 'ROOT_CAUSE' || stage === 'CAPA_PLAN') {
    return 'ROOT_CAUSE';
  }
  return 'EFFECTIVENESS';
}

const DEFAULT_FMEA: CapaFmeaAssessment = {
  initial: { s: 8, o: 5, d: 6 },
  residual: { s: 8, o: 3, d: 3 }
};

export function EvidenceWorkbench({ record, busy, onUpdateEvidence }: EvidenceWorkbenchProps) {
  const [activeTab, setActiveTab] = useState<EvidenceTab>(defaultTabForStage(record.stage));
  const [containmentAction, setContainmentAction] = useState(record.containmentAction);
  const [containmentOwnerId, setContainmentOwnerId] = useState(record.containmentOwnerId);
  const [containmentVerifiedAt, setContainmentVerifiedAt] = useState(record.containmentVerifiedAt);
  const [rootCauseMethod, setRootCauseMethod] = useState<RootCauseMethod | ''>(
    record.rootCauseMethod
  );
  const [rootCauseStatement, setRootCauseStatement] = useState(record.rootCauseStatement);
  const [effectivenessOutcome, setEffectivenessOutcome] = useState<EffectivenessOutcome>(
    record.effectivenessOutcome
  );
  const [effectivenessEvidence, setEffectivenessEvidence] = useState(record.effectivenessEvidence);
  const [fmea, setFmea] = useState<CapaFmeaAssessment>(record.fmea ?? DEFAULT_FMEA);

  useEffect(() => {
    setActiveTab(defaultTabForStage(record.stage));
    setContainmentAction(record.containmentAction);
    setContainmentOwnerId(record.containmentOwnerId);
    setContainmentVerifiedAt(record.containmentVerifiedAt);
    setRootCauseMethod(record.rootCauseMethod);
    setRootCauseStatement(record.rootCauseStatement);
    setEffectivenessOutcome(record.effectivenessOutcome);
    setEffectivenessEvidence(record.effectivenessEvidence);
    setFmea(record.fmea ?? DEFAULT_FMEA);
  }, [record]);

  const isClosed = record.stage === 'CLOSED';
  const fmeaEval = evaluateFmea(fmea);
  const initialPct = Math.min(100, Math.round((fmeaEval.initialRpn / 1000) * 100));
  const residualPct = Math.min(100, Math.round((fmeaEval.residualRpn / 1000) * 100));

  function updateFmeaField(
    phase: 'initial' | 'residual',
    factor: 's' | 'o' | 'd',
    rawValue: string
  ) {
    const parsed = clampFmeaFactor(Number(rawValue));
    setFmea((prev) => ({
      ...prev,
      [phase]: {
        ...prev[phase],
        [factor]: parsed
      }
    }));
  }

  async function handleSaveEvidence(e: React.FormEvent) {
    e.preventDefault();
    if (isClosed) {
      return;
    }
    if (activeTab === 'CONTAINMENT') {
      await onUpdateEvidence(record.id, {
        containmentAction,
        containmentOwnerId,
        containmentVerifiedAt
      });
    } else if (activeTab === 'ROOT_CAUSE') {
      await onUpdateEvidence(record.id, {
        rootCauseMethod,
        rootCauseStatement
      });
    } else {
      await onUpdateEvidence(record.id, {
        effectivenessOutcome,
        effectivenessEvidence
      });
    }
  }

  async function handleSaveFmea() {
    if (isClosed) {
      return;
    }
    await onUpdateEvidence(record.id, { fmea });
  }

  return (
    <section className="card workbench-card">
      <div className="card-header">
        <div>
          <p className="eyebrow">STAGE-CONTEXTUAL EVIDENCE &amp; ISO 14971 FMEA WORKBENCH</p>
          <h3 className="card-title">Evidence Editor &amp; Quantitative RPN Risk Gauge</h3>
        </div>
        <div className="workbench-tabs" role="tablist" aria-label="Evidence stage tabs">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'CONTAINMENT'}
            className={`tab-pill ${activeTab === 'CONTAINMENT' ? 'active' : ''}`}
            onClick={() => setActiveTab('CONTAINMENT')}
          >
            Containment
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ROOT_CAUSE'}
            className={`tab-pill ${activeTab === 'ROOT_CAUSE' ? 'active' : ''}`}
            onClick={() => setActiveTab('ROOT_CAUSE')}
          >
            Root Cause
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'EFFECTIVENESS'}
            className={`tab-pill ${activeTab === 'EFFECTIVENESS' ? 'active' : ''}`}
            onClick={() => setActiveTab('EFFECTIVENESS')}
          >
            Effectiveness
          </button>
        </div>
      </div>

      <div className="workbench-grid">
        <form className="evidence-form" onSubmit={handleSaveEvidence}>
          {activeTab === 'CONTAINMENT' ? (
            <>
              <label className="field-label">
                Immediate Containment Action (&gt;=10 chars)
                <textarea
                  rows={3}
                  disabled={busy || isClosed}
                  value={containmentAction}
                  onChange={(e) => setContainmentAction(e.target.value)}
                  placeholder="Quarantine affected lots and lock equipment pending verification..."
                />
              </label>
              <div className="inline-two">
                <label className="field-label">
                  Containment Owner ID
                  <input
                    type="text"
                    disabled={busy || isClosed}
                    value={containmentOwnerId}
                    onChange={(e) => setContainmentOwnerId(e.target.value)}
                    placeholder="u-marcus"
                  />
                </label>
                <label className="field-label">
                  Verified Timestamp (ISO-8601)
                  <div className="stamp-row">
                    <input
                      type="text"
                      disabled={busy || isClosed}
                      value={containmentVerifiedAt}
                      onChange={(e) => setContainmentVerifiedAt(e.target.value)}
                      placeholder="2026-12-14T09:00:00Z"
                    />
                    <button
                      type="button"
                      className="btn btn-outline btn-xs"
                      disabled={busy || isClosed}
                      onClick={() => setContainmentVerifiedAt(new Date().toISOString())}
                    >
                      Stamp Now
                    </button>
                  </div>
                </label>
              </div>
            </>
          ) : null}

          {activeTab === 'ROOT_CAUSE' ? (
            <>
              <label className="field-label">
                Root Cause Methodology
                <select
                  disabled={busy || isClosed}
                  value={rootCauseMethod}
                  onChange={(e) => setRootCauseMethod(e.target.value as RootCauseMethod | '')}
                >
                  <option value="">Select methodology…</option>
                  <option value="FIVE_WHY">5-Why Analysis</option>
                  <option value="FISHBONE">Ishikawa Fishbone</option>
                  <option value="FMEA">FMEA Failure Mode</option>
                  <option value="FAULT_TREE">Fault Tree Analysis</option>
                </select>
              </label>
              <label className="field-label">
                Documented Root Cause Statement (&gt;=20 chars)
                <textarea
                  rows={3}
                  disabled={busy || isClosed}
                  value={rootCauseStatement}
                  onChange={(e) => setRootCauseStatement(e.target.value)}
                  placeholder="Document verified physical/systemic root cause mechanism..."
                />
              </label>
            </>
          ) : null}

          {activeTab === 'EFFECTIVENESS' ? (
            <>
              <label className="field-label">
                Effectiveness Verification Outcome
                <select
                  disabled={busy || isClosed}
                  value={effectivenessOutcome}
                  onChange={(e) =>
                    setEffectivenessOutcome(e.target.value as EffectivenessOutcome)
                  }
                >
                  <option value="PENDING">PENDING</option>
                  <option value="EFFECTIVE">EFFECTIVE</option>
                  <option value="INEFFECTIVE">INEFFECTIVE</option>
                </select>
              </label>
              <label className="field-label">
                Objective Verification Evidence (&gt;=15 chars)
                <textarea
                  rows={3}
                  disabled={busy || isClosed}
                  value={effectivenessEvidence}
                  onChange={(e) => setEffectivenessEvidence(e.target.value)}
                  placeholder="Cite PQ runs, audit samples, or statistical process control results..."
                />
              </label>
            </>
          ) : null}

          <div className="workbench-actions">
            <button type="submit" className="btn btn-primary btn-xs" disabled={busy || isClosed}>
              {isClosed ? 'Record Locked (Closed)' : `Save ${activeTab.replace('_', ' ')} Evidence`}
            </button>
          </div>
        </form>

        <div className="fmea-panel">
          <div className="fmea-head">
            <div>
              <strong className="fmea-title">FMEA RPN Risk Reduction</strong>
              <span className="fmea-formula mono">RPN = S × O × D</span>
            </div>
            <span
              className={`pill mono ${
                fmeaEval.reductionPercent >= 50
                  ? 'risk-low'
                  : fmeaEval.reductionPercent > 0
                    ? 'risk-moderate'
                    : 'risk-critical'
              }`}
            >
              {fmeaEval.reductionPercent >= 0 ? `-${fmeaEval.reductionPercent}%` : `+${Math.abs(fmeaEval.reductionPercent)}%`} RPN
            </span>
          </div>

          <div className="fmea-gauge-stack">
            <div className="fmea-gauge-row">
              <div className="fmea-gauge-meta">
                <span>Initial Risk</span>
                <span className="mono">
                  <strong>{fmeaEval.initialRpn}</strong> · {fmeaEval.initialBand}
                </span>
              </div>
              <div className="rpn-track">
                <div
                  className={`rpn-fill band-${fmeaEval.initialBand.toLowerCase()}`}
                  style={{ width: `${Math.max(4, initialPct)}%` }}
                />
                <span className="rpn-tick tick-alarp" title="ALARP threshold (80)" />
                <span className="rpn-tick tick-unacc" title="Unacceptable threshold (200)" />
              </div>
            </div>

            <div className="fmea-gauge-row">
              <div className="fmea-gauge-meta">
                <span>Residual Risk</span>
                <span className="mono">
                  <strong>{fmeaEval.residualRpn}</strong> · {fmeaEval.residualBand}
                </span>
              </div>
              <div className="rpn-track">
                <div
                  className={`rpn-fill band-${fmeaEval.residualBand.toLowerCase()}`}
                  style={{ width: `${Math.max(4, residualPct)}%` }}
                />
                <span className="rpn-tick tick-alarp" title="ALARP threshold (80)" />
                <span className="rpn-tick tick-unacc" title="Unacceptable threshold (200)" />
              </div>
            </div>
          </div>

          <div className="fmea-inputs-grid">
            <div className="fmea-group">
              <span className="fmea-group-label">Initial (S / O / D)</span>
              <div className="sod-row">
                <input
                  type="number"
                  min={1}
                  max={10}
                  aria-label="Initial Severity"
                  disabled={busy || isClosed}
                  value={fmea.initial.s}
                  onChange={(e) => updateFmeaField('initial', 's', e.target.value)}
                />
                <input
                  type="number"
                  min={1}
                  max={10}
                  aria-label="Initial Occurrence"
                  disabled={busy || isClosed}
                  value={fmea.initial.o}
                  onChange={(e) => updateFmeaField('initial', 'o', e.target.value)}
                />
                <input
                  type="number"
                  min={1}
                  max={10}
                  aria-label="Initial Detection"
                  disabled={busy || isClosed}
                  value={fmea.initial.d}
                  onChange={(e) => updateFmeaField('initial', 'd', e.target.value)}
                />
              </div>
            </div>

            <div className="fmea-group">
              <span className="fmea-group-label">Residual (S / O / D)</span>
              <div className="sod-row">
                <input
                  type="number"
                  min={1}
                  max={10}
                  aria-label="Residual Severity"
                  disabled={busy || isClosed}
                  value={fmea.residual.s}
                  onChange={(e) => updateFmeaField('residual', 's', e.target.value)}
                />
                <input
                  type="number"
                  min={1}
                  max={10}
                  aria-label="Residual Occurrence"
                  disabled={busy || isClosed}
                  value={fmea.residual.o}
                  onChange={(e) => updateFmeaField('residual', 'o', e.target.value)}
                />
                <input
                  type="number"
                  min={1}
                  max={10}
                  aria-label="Residual Detection"
                  disabled={busy || isClosed}
                  value={fmea.residual.d}
                  onChange={(e) => updateFmeaField('residual', 'd', e.target.value)}
                />
              </div>
            </div>
          </div>

          <div className="workbench-actions">
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={busy || isClosed}
              onClick={() => void handleSaveFmea()}
            >
              Save FMEA Assessment
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
