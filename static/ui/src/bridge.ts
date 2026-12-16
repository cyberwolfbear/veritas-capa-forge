import {
  simAdvanceStage,
  simCreateCapa,
  simGetDashboard,
  simGetIssueContext,
  simLoadDemoData,
  simRecordSignature,
  simResetData,
  simUpdateEvidence,
  simVerifyAudit
} from './localSimulator';
import type {
  AuditVerificationResult,
  CapaStage,
  CreateCapaPayload,
  DashboardPayload,
  ElectronicSignature,
  EnrichedCapaRecord,
  EvidenceUpdatePayload,
  HostViewContext,
  IssueContextPayload,
  TransitionGuardResult
} from './types';

interface ForgeBridgeApi {
  invoke: <T>(fnName: string, payload?: Record<string, unknown>) => Promise<T>;
  view: {
    getContext: () => Promise<unknown>;
  };
}

let bridgeModulePromise: Promise<ForgeBridgeApi | null> | null = null;
let bridgeAvailable: boolean | null = null;

function isIframeRuntime(): boolean {
  return typeof window !== 'undefined' && window.parent !== window;
}

async function getForgeBridge(): Promise<ForgeBridgeApi | null> {
  if (bridgeAvailable === false || !isIframeRuntime()) {
    bridgeAvailable = false;
    return null;
  }
  if (!bridgeModulePromise) {
    bridgeModulePromise = import('@forge/bridge')
      .then(async (mod) => {
        const api = mod as unknown as ForgeBridgeApi;
        await api.view.getContext();
        bridgeAvailable = true;
        return api;
      })
      .catch(() => {
        bridgeAvailable = false;
        return null;
      });
  }
  return bridgeModulePromise;
}

export async function detectHostContext(): Promise<HostViewContext> {
  const params = new URLSearchParams(window.location.search);
  const queryTheme = params.get('theme');
  const queryView = params.get('view');
  const queryIssue = params.get('issue') ?? undefined;

  const bridge = await getForgeBridge();
  if (bridge) {
    const ctx = (await bridge.view.getContext()) as {
      extension?: { type?: string; issue?: { key?: string } };
      theme?: { colorMode?: string };
    };
    return {
      isPanel: ctx.extension?.type === 'jira:issuePanel',
      issueKey: ctx.extension?.issue?.key,
      colorMode: ctx.theme?.colorMode === 'dark' ? 'dark' : 'light'
    };
  }

  return {
    isPanel: queryView === 'panel',
    issueKey: queryIssue,
    colorMode: queryTheme === 'dark' ? 'dark' : 'light'
  };
}

export async function fetchDashboard(focusIssueKey?: string): Promise<DashboardPayload> {
  const bridge = await getForgeBridge();
  if (bridge) {
    return (await bridge.invoke<DashboardPayload>(
      'getDashboard',
      focusIssueKey ? { focusIssueKey } : {}
    )) as DashboardPayload;
  }
  return simGetDashboard(focusIssueKey);
}

export async function fetchIssueContext(issueKey: string): Promise<IssueContextPayload> {
  const bridge = await getForgeBridge();
  if (bridge) {
    return (await bridge.invoke<IssueContextPayload>('getIssueContext', {
      issueKey
    })) as IssueContextPayload;
  }
  return simGetIssueContext(issueKey);
}

export async function triggerLoadDemoData(): Promise<DashboardPayload> {
  const bridge = await getForgeBridge();
  if (bridge) {
    return (await bridge.invoke<DashboardPayload>('loadDemoData')) as DashboardPayload;
  }
  return simLoadDemoData();
}

export async function triggerResetData(): Promise<DashboardPayload> {
  const bridge = await getForgeBridge();
  if (bridge) {
    return (await bridge.invoke<DashboardPayload>('resetData')) as DashboardPayload;
  }
  return simResetData();
}

export async function submitNewCapa(payload: CreateCapaPayload): Promise<EnrichedCapaRecord> {
  const bridge = await getForgeBridge();
  if (bridge) {
    return (await bridge.invoke<EnrichedCapaRecord>(
      'createCapa',
      payload as unknown as Record<string, unknown>
    )) as EnrichedCapaRecord;
  }
  return simCreateCapa(payload);
}

export async function submitEvidenceUpdate(
  capaId: string,
  updates: EvidenceUpdatePayload
): Promise<EnrichedCapaRecord> {
  const bridge = await getForgeBridge();
  if (bridge) {
    return (await bridge.invoke<EnrichedCapaRecord>('updateCapaEvidence', {
      capaId,
      ...updates
    })) as EnrichedCapaRecord;
  }
  return simUpdateEvidence(capaId, updates);
}

export async function submitSignature(
  capaId: string,
  role: ElectronicSignature['role'],
  meaning: string
): Promise<EnrichedCapaRecord> {
  const bridge = await getForgeBridge();
  if (bridge) {
    return (await bridge.invoke<EnrichedCapaRecord>('recordSignature', {
      capaId,
      role,
      meaning
    })) as EnrichedCapaRecord;
  }
  return simRecordSignature(capaId, role, meaning);
}

export async function submitStageAdvance(
  capaId: string,
  targetStage: CapaStage
): Promise<
  | { ok: true; capa: EnrichedCapaRecord; auditVerification: AuditVerificationResult }
  | { ok: false; guard: TransitionGuardResult }
> {
  const bridge = await getForgeBridge();
  if (bridge) {
    return (await bridge.invoke<
      | { ok: true; capa: EnrichedCapaRecord; auditVerification: AuditVerificationResult }
      | { ok: false; guard: TransitionGuardResult }
    >('advanceStage', { capaId, targetStage })) as
      | { ok: true; capa: EnrichedCapaRecord; auditVerification: AuditVerificationResult }
      | { ok: false; guard: TransitionGuardResult };
  }
  return simAdvanceStage(capaId, targetStage);
}

export async function triggerVerifyAudit(): Promise<AuditVerificationResult> {
  const bridge = await getForgeBridge();
  if (bridge) {
    return (await bridge.invoke<AuditVerificationResult>('verifyAudit')) as AuditVerificationResult;
  }
  return simVerifyAudit();
}
