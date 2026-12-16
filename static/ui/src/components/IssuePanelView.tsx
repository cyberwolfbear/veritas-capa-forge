import type { CapaStage, IssueContextPayload, TransitionGuardResult } from '../types';
import { BlastRadiusGraph } from './BlastRadiusGraph';

interface IssuePanelViewProps {
  context: IssueContextPayload;
  busy: boolean;
  toast: string;
  onDismissToast: () => void;
  onAdvanceStage: (capaId: string, target: CapaStage) => Promise<void>;
  onLoadDemo: () => Promise<void>;
  lastGuardFailure: TransitionGuardResult | null;
}

export function IssuePanelView({
  context,
  busy,
  toast,
  onDismissToast,
  onAdvanceStage,
  onLoadDemo,
  lastGuardFailure
}: IssuePanelViewProps) {
  const { capa, blastRadius, graphSnapshot, auditVerification, issueKey } = context;

  return (
    <div className="panel-shell">
      <header className="panel-header">
        <div>
          <p className="eyebrow">VERITAS CAPA · ISSUE PANEL</p>
          <h2 className="panel-title">
            <span className="mono">{issueKey}</span> Compliance Context
          </h2>
        </div>
        <span className={`pill ${auditVerification.valid ? 'risk-low' : 'risk-critical'}`}>
          SHA-256 {auditVerification.valid ? 'OK' : 'BROKEN'}
        </span>
      </header>

      {toast ? (
        <div className="toast-bar" role="status">
          <span>{toast}</span>
          <button
            type="button"
            className="toast-close"
            aria-label="Close notification"
            onClick={onDismissToast}
          >
            ×
          </button>
        </div>
      ) : null}

      {capa ? (
        <section className="card">
          <div className="meta-row">
            <span className="mono id-tag">{capa.record.id}</span>
            <span className={`pill sev-${capa.record.severity.toLowerCase()}`}>
              {capa.record.severity}
            </span>
            <span className="pill subtle-pill">{capa.record.stage}</span>
          </div>
          <h3 className="panel-capa-title">{capa.record.title}</h3>
          <div className="panel-progress-row">
            <span>21 CFR Part 11 / ISO 13485 Readiness</span>
            <strong className="mono">{capa.readiness.score}%</strong>
          </div>
          <div className="meter-track">
            <div className="meter-fill" style={{ width: `${capa.readiness.score}%` }} />
          </div>
          {capa.allowedNextStages[0] ? (
            <button
              type="button"
              className="btn btn-primary full-width"
              disabled={busy}
              onClick={() => {
                const nextStage = capa.allowedNextStages[0];
                if (nextStage) {
                  void onAdvanceStage(capa.record.id, nextStage);
                }
              }}
            >
              Advance to {capa.allowedNextStages[0].replace('_', ' ')}
            </button>
          ) : (
            <p className="guard-ok">Closed &amp; audit-locked.</p>
          )}
          {lastGuardFailure && !lastGuardFailure.allowed ? (
            <div className="banner banner-critical">
              <strong>Transition Blocked:</strong>
              <ul className="guard-list">
                {lastGuardFailure.missingRequirements.map((req) => (
                  <li key={req}>{req}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : (
        <section className="card empty-card">
          <p>No CAPA record linked to {issueKey} yet.</p>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={onLoadDemo}>
            Load Demo Data
          </button>
        </section>
      )}

      <BlastRadiusGraph report={blastRadius} snapshot={graphSnapshot} compact />
    </div>
  );
}
