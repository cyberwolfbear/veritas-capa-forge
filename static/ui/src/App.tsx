import { useCallback, useEffect, useRef, useState } from 'react';
import {
  detectHostContext,
  fetchDashboard,
  fetchIssueContext,
  submitEvidenceUpdate,
  submitNewCapa,
  submitSignature,
  submitStageAdvance,
  triggerLoadDemoData,
  triggerResetData,
  triggerVerifyAudit
} from './bridge';
import { BlastRadiusGraph } from './components/BlastRadiusGraph';
import { CapaInspector } from './components/CapaInspector';
import { IssuePanelView } from './components/IssuePanelView';
import type {
  CapaActionItem,
  CapaRecord,
  CapaStage,
  DashboardPayload,
  DeviationSeverity,
  ElectronicSignature,
  EvidenceUpdatePayload,
  HostViewContext,
  IssueContextPayload,
  TransitionGuardResult
} from './types';

export function App() {
  const [host, setHost] = useState<HostViewContext>({ isPanel: false, colorMode: 'light' });
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [issueContext, setIssueContext] = useState<IssueContextPayload | null>(null);
  const [initError, setInitError] = useState<string>('');
  const [selectedCapaId, setSelectedCapaId] = useState<string>('');
  const [stageFilter, setStageFilter] = useState<string>('ALL');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string>('');
  const [lastGuardFailure, setLastGuardFailure] = useState<TransitionGuardResult | null>(null);
  const [showNewModal, setShowNewModal] = useState(false);

  const [newIssueKey, setNewIssueKey] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newSeverity, setNewSeverity] = useState<DeviationSeverity>('MAJOR');
  const [newStandard, setNewStandard] = useState<CapaRecord['regulatoryStandard']>('ISO_13485');
  const [newLot, setNewLot] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [newSopId, setNewSopId] = useState('SOP-014');

  const requestSeqRef = useRef(0);

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  const refreshDashboard = useCallback(async (focusIssueKey?: string) => {
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    const data = await fetchDashboard(focusIssueKey);
    if (seq !== requestSeqRef.current) {
      return;
    }
    setDashboard(data);
    setSelectedCapaId((prev) => {
      if (prev && data.records.some((r) => r.record.id === prev)) {
        return prev;
      }
      return data.records[0]?.record.id ?? '';
    });
  }, []);

  const bootstrap = useCallback(async () => {
    setInitError('');
    try {
      const ctx = await detectHostContext();
      setHost(ctx);
      setTheme(ctx.colorMode);
      if (ctx.isPanel) {
        const panelData = await fetchIssueContext(ctx.issueKey ?? 'QA-101');
        setIssueContext(panelData);
      } else {
        const data = await fetchDashboard(ctx.issueKey);
        if (data.records.length === 0 && data.mode === 'SIMULATOR') {
          const seeded = await triggerLoadDemoData();
          setDashboard(seeded);
          setSelectedCapaId(seeded.records[0]?.record.id ?? '');
        } else {
          setDashboard(data);
          setSelectedCapaId(data.records[0]?.record.id ?? '');
        }
      }
    } catch (err) {
      setInitError(err instanceof Error ? err.message : 'Failed to initialize Veritas CAPA.');
    }
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    if (!showNewModal) {
      return;
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setShowNewModal(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showNewModal]);

  async function handleSelectCapa(capaId: string, issueKey: string) {
    setSelectedCapaId(capaId);
    setLastGuardFailure(null);
    try {
      await refreshDashboard(issueKey);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load CAPA blast radius.');
    }
  }

  async function handleLoadDemo() {
    setBusy(true);
    setLastGuardFailure(null);
    try {
      if (host.isPanel) {
        await triggerLoadDemoData();
        setIssueContext(await fetchIssueContext(host.issueKey ?? 'QA-101'));
      } else {
        const seeded = await triggerLoadDemoData();
        requestSeqRef.current += 1;
        setDashboard(seeded);
        setSelectedCapaId(seeded.records[0]?.record.id ?? '');
      }
      notify('Loaded 4 simulated regulated CAPA records & Teamwork Graph context.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load demo data.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReset() {
    setBusy(true);
    setLastGuardFailure(null);
    try {
      const empty = await triggerResetData();
      requestSeqRef.current += 1;
      setDashboard(empty);
      setSelectedCapaId('');
      notify('Workspace cleared to blank state.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to reset workspace.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAdvanceStage(capaId: string, target: CapaStage) {
    setBusy(true);
    try {
      const res = await submitStageAdvance(capaId, target);
      if (!res.ok) {
        setLastGuardFailure(res.guard);
        notify(`Transition to ${target} blocked by regulatory guard.`);
      } else {
        setLastGuardFailure(null);
        notify(`Advanced ${capaId} to ${target}. SHA-256 ledger updated.`);
        if (host.isPanel) {
          setIssueContext(await fetchIssueContext(host.issueKey ?? 'QA-101'));
        } else {
          await refreshDashboard(res.capa.record.issueKey);
        }
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Transition error');
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordSignature(
    capaId: string,
    role: ElectronicSignature['role'],
    meaning: string
  ) {
    setBusy(true);
    try {
      const updated = await submitSignature(capaId, role, meaning);
      setLastGuardFailure(null);
      await refreshDashboard(updated.record.issueKey);
      notify(`Recorded ${role} electronic signature on ${capaId}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Signature error');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleAction(capaId: string, actions: CapaActionItem[]) {
    setBusy(true);
    try {
      const updated = await submitEvidenceUpdate(capaId, { actions });
      setLastGuardFailure(null);
      await refreshDashboard(updated.record.issueKey);
      notify(`Updated CAPA action completion on ${capaId}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Action update failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateEvidence(capaId: string, updates: EvidenceUpdatePayload) {
    setBusy(true);
    try {
      const updated = await submitEvidenceUpdate(capaId, updates);
      setLastGuardFailure(null);
      await refreshDashboard(updated.record.issueKey);
      notify(`Saved compliance evidence & FMEA updates on ${capaId}. SHA-256 ledger updated.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Evidence update failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyAudit() {
    setBusy(true);
    try {
      const verification = await triggerVerifyAudit();
      notify(
        verification.valid
          ? `SHA-256 hash chain verified intact across ${verification.checkedCount} entries.`
          : `Integrity failure at sequence #${verification.brokenAtSequence}: ${verification.reason}`
      );
      if (dashboard) {
        await refreshDashboard(dashboard.blastRadius.rootId);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Audit verification failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateCapa(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim() || !newLot.trim() || !newSummary.trim()) {
      notify('Please fill title, affected lot/process, and deviation summary.');
      return;
    }
    setBusy(true);
    try {
      const created = await submitNewCapa({
        issueKey: newIssueKey,
        title: newTitle,
        severity: newSeverity,
        regulatoryStandard: newStandard,
        affectedLotOrProcess: newLot,
        deviationSummary: newSummary,
        sopId: newSopId,
        sopTitle: `${newSopId} Controlled SOP`
      });
      setShowNewModal(false);
      setNewIssueKey('');
      setNewTitle('');
      setNewLot('');
      setNewSummary('');
      setSelectedCapaId(created.record.id);
      await refreshDashboard(created.record.issueKey);
      notify(`Created ${created.record.id} (${created.record.issueKey}).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create CAPA');
    } finally {
      setBusy(false);
    }
  }

  if (initError) {
    return (
      <div className="loading-shell">
        <p>{initError}</p>
        <button type="button" className="btn btn-primary" onClick={() => void bootstrap()}>
          Retry Initialization
        </button>
      </div>
    );
  }

  if (host.isPanel) {
    if (!issueContext) {
      return <div className="loading-shell">Loading Veritas CAPA context…</div>;
    }
    return (
      <IssuePanelView
        context={issueContext}
        busy={busy}
        toast={toast}
        onDismissToast={() => setToast('')}
        onAdvanceStage={handleAdvanceStage}
        onLoadDemo={handleLoadDemo}
        lastGuardFailure={lastGuardFailure}
      />
    );
  }

  if (!dashboard) {
    return <div className="loading-shell">Initializing Veritas CAPA Ledger…</div>;
  }

  const filteredRecords =
    stageFilter === 'ALL'
      ? dashboard.records
      : dashboard.records.filter((r) => r.record.stage === stageFilter);

  const selectedItem =
    dashboard.records.find((r) => r.record.id === selectedCapaId) ?? dashboard.records[0] ?? null;

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand-block">
          <img src="./icon.svg" alt="Veritas CAPA" className="brand-icon" />
          <div>
            <div className="brand-title-row">
              <h1 className="brand-title">Veritas CAPA</h1>
              <span className="pill subtle-pill">
                {dashboard.simulated ? 'SIMULATED WORKSPACE' : 'FORGE LIVE'}
              </span>
            </div>
            <p className="brand-sub">
              Quality &amp; CAPA Compliance Ledger · Atlassian Teamwork Graph Blast Radius
            </p>
          </div>
        </div>

        <div className="header-controls">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => setShowNewModal(true)}
          >
            + New CAPA
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={handleLoadDemo}
          >
            Load Demo Data
          </button>
          <button type="button" className="btn btn-outline" disabled={busy} onClick={handleReset}>
            Reset
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
          >
            {theme === 'light' ? 'Dark Mode' : 'Light Mode'}
          </button>
        </div>
      </header>

      {toast ? (
        <div className="toast-bar" role="status">
          <span>{toast}</span>
          <button
            type="button"
            className="toast-close"
            aria-label="Close notification"
            onClick={() => setToast('')}
          >
            ×
          </button>
        </div>
      ) : null}

      <section className="kpi-grid" aria-label="Workspace compliance metrics">
        <article className="kpi-card">
          <span className="kpi-label">Controlled CAPA Records</span>
          <strong className="kpi-value mono">{dashboard.metrics.totalCapas}</strong>
          <span className="kpi-foot">Active actor: {dashboard.actor.actorName}</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Critical Open Deviations</span>
          <strong className="kpi-value mono kpi-critical">{dashboard.metrics.criticalOpen}</strong>
          <span className="kpi-foot">{dashboard.metrics.closedCount} audit-closed records</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">Avg Regulatory Readiness</span>
          <strong className="kpi-value mono">{dashboard.metrics.avgReadiness}%</strong>
          <span className="kpi-foot">ISO 13485 &amp; 21 CFR Part 11</span>
        </article>
        <article className="kpi-card">
          <span className="kpi-label">SHA-256 Audit Ledger</span>
          <strong
            className={`kpi-value mono ${dashboard.auditVerification.valid ? 'kpi-ok' : 'kpi-critical'}`}
          >
            {dashboard.auditVerification.valid ? 'INTACT' : 'BROKEN'}
          </strong>
          <span className="kpi-foot">
            {dashboard.auditVerification.checkedCount} hash-chained events
          </span>
        </article>
      </section>

      {dashboard.records.length === 0 ? (
        <section className="card empty-hero">
          <h2>Ready for Zero-Friction Judge Evaluation</h2>
          <p>
            Click <strong>Load Demo Data</strong> to seed 4 regulated pharma/medtech CAPA records,
            a verified SHA-256 audit ledger, and a multi-hop Teamwork Graph SOP blast-radius map.
          </p>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={handleLoadDemo}>
            Load Demo Data
          </button>
        </section>
      ) : (
        <>
          {dashboard.systemicClusters.length > 0 ? (
            <section className="radar-strip" aria-label="Systemic recurrence radar">
              <div className="radar-header">
                <div>
                  <p className="eyebrow">BIPARTITE INCIDENCE MATRIX · SYSTEMIC RECURRENCE RADAR</p>
                  <h2 className="radar-title">
                    Shared Quality Artifact Hubs ({dashboard.systemicClusters.length} Active)
                  </h2>
                </div>
                <span className="pill subtle-pill mono">SOPs ∪ LOTS ∪ OWNERS</span>
              </div>
              <div className="radar-grid">
                {dashboard.systemicClusters.map((cluster) => {
                  const primaryCapaId = cluster.capaIds[0] ?? '';
                  const primaryIssueKey = cluster.issueKeys[0] ?? 'QA-101';
                  const isClusterSelected = cluster.capaIds.includes(selectedItem?.record.id ?? '');
                  return (
                    <button
                      key={cluster.artifactKey}
                      type="button"
                      className={`radar-card ${isClusterSelected ? 'selected' : ''}`}
                      onClick={() => void handleSelectCapa(primaryCapaId, primaryIssueKey)}
                    >
                      <div className="radar-card-top">
                        <span className="mono kind-chip">{cluster.artifactKind}</span>
                        <span
                          className={`pill ${
                            cluster.riskLevel === 'CRITICAL'
                              ? 'risk-critical'
                              : cluster.riskLevel === 'HIGH'
                                ? 'risk-high'
                                : 'risk-moderate'
                          }`}
                        >
                          {cluster.riskLevel} · {cluster.totalCount} CAPAs
                        </span>
                      </div>
                      <strong className="radar-artifact">{cluster.artifactLabel}</strong>
                      <div className="radar-card-foot">
                        <span className="mono radar-keys">{cluster.issueKeys.join(' · ')}</span>
                        <span className="mono radar-jaccard">
                          Jaccard {cluster.maxJaccardPercent}%
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          <main className="split-layout">
          <aside className="ledger-column">
            <div className="ledger-toolbar">
              <h2 className="section-heading">CAPA Ledger</h2>
              <select
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value)}
                aria-label="Filter CAPA records by stage"
              >
                <option value="ALL">All Stages ({dashboard.records.length})</option>
                <option value="DEVIATION">Deviation</option>
                <option value="CONTAINMENT">Containment</option>
                <option value="ROOT_CAUSE">Root Cause</option>
                <option value="CAPA_PLAN">CAPA Plan</option>
                <option value="EFFECTIVENESS">Effectiveness</option>
                <option value="CLOSED">Closed</option>
              </select>
            </div>

            <div className="ledger-list">
              {filteredRecords.length === 0 ? (
                <p className="empty-inline">
                  No CAPA records currently in {stageFilter.replace('_', ' ')} stage.
                </p>
              ) : (
                filteredRecords.map((item) => {
                  const isSelected = selectedItem?.record.id === item.record.id;
                  return (
                    <button
                      key={item.record.id}
                      type="button"
                      className={`ledger-item ${isSelected ? 'selected' : ''}`}
                      onClick={() => handleSelectCapa(item.record.id, item.record.issueKey)}
                    >
                      <div className="ledger-item-top">
                        <span className="mono id-tag">{item.record.id}</span>
                        <span className={`pill sev-${item.record.severity.toLowerCase()}`}>
                          {item.record.severity}
                        </span>
                      </div>
                      <strong className="ledger-item-title">{item.record.title}</strong>
                      <div className="ledger-item-meta">
                        <span className="mono">{item.record.issueKey}</span>
                        <span>{item.record.stage.replace('_', ' ')}</span>
                        <span className="mono">{item.readiness.score}%</span>
                      </div>
                      <div className="meter-track">
                        <div className="meter-fill" style={{ width: `${item.readiness.score}%` }} />
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          <section className="detail-column">
            <BlastRadiusGraph
              report={dashboard.blastRadius}
              snapshot={dashboard.graphSnapshot}
            />
            {selectedItem ? (
              <CapaInspector
                item={selectedItem}
                blastRadius={dashboard.blastRadius}
                auditChain={dashboard.auditChain}
                auditVerification={dashboard.auditVerification}
                busy={busy}
                onAdvanceStage={handleAdvanceStage}
                onRecordSignature={handleRecordSignature}
                onToggleAction={handleToggleAction}
                onUpdateEvidence={handleUpdateEvidence}
                onVerifyAudit={handleVerifyAudit}
                onNotify={notify}
                lastGuardFailure={lastGuardFailure}
              />
            ) : null}
          </section>
        </main>
        </>
      )}

      {showNewModal ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Create new CAPA"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowNewModal(false);
            }
          }}
        >
          <form className="modal-card" onSubmit={handleCreateCapa}>
            <div className="card-header">
              <h2 className="card-title">Log Regulated Deviation / CAPA</h2>
              <button
                type="button"
                className="toast-close"
                aria-label="Close modal"
                onClick={() => setShowNewModal(false)}
              >
                ×
              </button>
            </div>
            <div className="form-grid">
              <label>
                Jira Issue Key (optional)
                <input
                  type="text"
                  value={newIssueKey}
                  onChange={(e) => setNewIssueKey(e.target.value)}
                  placeholder="QA-105"
                />
              </label>
              <label>
                Linked SOP ID
                <input
                  type="text"
                  value={newSopId}
                  onChange={(e) => setNewSopId(e.target.value)}
                  placeholder="SOP-014"
                />
              </label>
              <label className="span-2">
                Deviation Title
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Autoclave Chamber C pressure sensor deviation"
                />
              </label>
              <label>
                Severity
                <select
                  value={newSeverity}
                  onChange={(e) => setNewSeverity(e.target.value as DeviationSeverity)}
                >
                  <option value="CRITICAL">CRITICAL</option>
                  <option value="MAJOR">MAJOR</option>
                  <option value="MINOR">MINOR</option>
                </select>
              </label>
              <label>
                Regulatory Standard
                <select
                  value={newStandard}
                  onChange={(e) =>
                    setNewStandard(e.target.value as CapaRecord['regulatoryStandard'])
                  }
                >
                  <option value="ISO_13485">ISO 13485</option>
                  <option value="FDA_21_CFR_11">FDA 21 CFR Part 11</option>
                  <option value="IATF_16949">IATF 16949</option>
                </select>
              </label>
              <label className="span-2">
                Affected Lot / Process
                <input
                  type="text"
                  required
                  value={newLot}
                  onChange={(e) => setNewLot(e.target.value)}
                  placeholder="LOT-92D / Sterile Packaging Line 1"
                />
              </label>
              <label className="span-2">
                Deviation Summary (min 15 chars for containment transition)
                <textarea
                  rows={3}
                  required
                  value={newSummary}
                  onChange={(e) => setNewSummary(e.target.value)}
                  placeholder="Describe objective deviation observations and affected batch scope..."
                />
              </label>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setShowNewModal(false)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Create CAPA Record
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
