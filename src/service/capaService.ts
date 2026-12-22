import { appendAuditEvent, verifyAuditChain } from '../domain/auditChain';
import { analyzeBlastRadius, type BlastRadiusReport } from '../domain/blastRadius';
import {
  CAPA_STAGE_ORDER,
  evaluateRegulatoryReadiness,
  evaluateTransition,
  getAllowedNextStages,
  transitionCapaStage
} from '../domain/capaFsm';
import {
  analyzeSystemicRecurrence,
  type SystemicCluster
} from '../domain/systemicRisk';
import type {
  AuditLedgerEntry,
  AuditVerificationResult,
  CapaActionItem,
  CapaFmeaAssessment,
  CapaRecord,
  CapaStage,
  DeviationSeverity,
  EffectivenessOutcome,
  ElectronicSignature,
  FmeaRating,
  RegulatoryReadinessReport,
  RootCauseMethod,
  TransitionGuardResult
} from '../domain/types';
import type {
  ActorIdentity,
  CapaPlatformAdapter,
  TeamworkGraphSnapshot,
  WorkspaceState
} from '../adapters/contracts';
import {
  createDemoAuditChain,
  createDemoRecords,
  createSimulatedTeamworkGraph
} from '../adapters/simulatorAdapter';

export interface EnrichedCapaRecord {
  record: CapaRecord;
  readiness: RegulatoryReadinessReport;
  allowedNextStages: readonly CapaStage[];
  nextStageGuards: Record<string, TransitionGuardResult>;
}

export interface DashboardPayload {
  mode: 'FORGE_LIVE' | 'SIMULATOR';
  simulated: boolean;
  actor: { actorId: string; actorName: string };
  records: EnrichedCapaRecord[];
  auditVerification: AuditVerificationResult;
  auditChain: AuditLedgerEntry[];
  graphSnapshot: TeamworkGraphSnapshot;
  blastRadius: BlastRadiusReport;
  systemicClusters: SystemicCluster[];
  metrics: {
    totalCapas: number;
    criticalOpen: number;
    closedCount: number;
    avgReadiness: number;
  };
}

export interface CreateCapaInput {
  issueKey: string;
  title: string;
  severity: DeviationSeverity;
  regulatoryStandard: CapaRecord['regulatoryStandard'];
  affectedLotOrProcess: string;
  deviationSummary: string;
  sopId: string;
  sopTitle: string;
}

export interface UpdateEvidenceInput {
  capaId: string;
  containmentAction?: string;
  containmentOwnerId?: string;
  containmentVerifiedAt?: string;
  rootCauseMethod?: RootCauseMethod | '';
  rootCauseStatement?: string;
  actions?: CapaActionItem[];
  effectivenessOutcome?: EffectivenessOutcome;
  effectivenessEvidence?: string;
  fmea?: CapaFmeaAssessment;
}

export interface RecordSignatureInput {
  capaId: string;
  role: ElectronicSignature['role'];
  meaning: string;
  actorId?: string;
  actorName?: string;
}

const MAX_CAPA_RECORDS = 100;
const MAX_ACTIONS_PER_CAPA = 50;
const MAX_SIGNATURES_PER_CAPA = 20;

const VALID_SEVERITIES: ReadonlySet<string> = new Set<DeviationSeverity>([
  'CRITICAL',
  'MAJOR',
  'MINOR'
]);
const VALID_STANDARDS: ReadonlySet<string> = new Set<CapaRecord['regulatoryStandard']>([
  'ISO_13485',
  'FDA_21_CFR_11',
  'IATF_16949'
]);
const VALID_ROOT_CAUSE_METHODS: ReadonlySet<string> = new Set<RootCauseMethod | ''>([
  '',
  'FIVE_WHY',
  'FISHBONE',
  'FMEA',
  'FAULT_TREE'
]);
const VALID_OUTCOMES: ReadonlySet<string> = new Set<EffectivenessOutcome>([
  'PENDING',
  'EFFECTIVE',
  'INEFFECTIVE'
]);
const VALID_ROLES: ReadonlySet<string> = new Set<ElectronicSignature['role']>([
  'QA_LEAD',
  'INDEPENDENT_REVIEWER',
  'PROCESS_OWNER'
]);
const VALID_ACTION_KINDS: ReadonlySet<string> = new Set<CapaActionItem['kind']>([
  'CORRECTIVE',
  'PREVENTIVE'
]);
const VALID_STAGES: ReadonlySet<string> = new Set<CapaStage>(CAPA_STAGE_ORDER);

function sanitizeText(input: unknown, maxLen = 500): string {
  if (typeof input !== 'string') {
    return '';
  }
  return input.replace(/[<>]/g, '').trim().slice(0, maxLen);
}

function assertEnum<T extends string>(
  value: unknown,
  allowed: ReadonlySet<string>,
  fieldName: string
): T {
  if (typeof value !== 'string' || !allowed.has(value)) {
    throw new Error(`Invalid ${fieldName}.`);
  }
  return value as T;
}

function assertFmeaRating(value: unknown, label: string): FmeaRating {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Invalid FMEA ${label} rating.`);
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.s !== 'number' || typeof obj.o !== 'number' || typeof obj.d !== 'number') {
    throw new Error(`FMEA ${label} factors (s, o, d) must be integers between 1 and 10.`);
  }
  const { s, o, d } = obj;
  if (
    !Number.isInteger(s) ||
    !Number.isInteger(o) ||
    !Number.isInteger(d) ||
    s < 1 ||
    s > 10 ||
    o < 1 ||
    o > 10 ||
    d < 1 ||
    d > 10
  ) {
    throw new Error(`FMEA ${label} factors (s, o, d) must be integers between 1 and 10.`);
  }
  return { s, o, d };
}

function assertFmeaAssessment(value: unknown): CapaFmeaAssessment {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid FMEA assessment payload.');
  }
  const obj = value as Record<string, unknown>;
  return {
    initial: assertFmeaRating(obj.initial, 'initial'),
    residual: assertFmeaRating(obj.residual, 'residual')
  };
}

function nextUniqueSuffix(
  existingValues: readonly string[],
  prefix: string,
  minStart = 101
): number {
  let maxNum = minStart - 1;
  const re = new RegExp(`^${prefix}(\\d+)$`);
  for (const val of existingValues) {
    const match = re.exec(val);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  return maxNum + 1;
}

function enrichRecord(record: CapaRecord): EnrichedCapaRecord {
  const allowedNextStages = getAllowedNextStages(record.stage);
  const nextStageGuards: Record<string, TransitionGuardResult> = {};
  for (const target of allowedNextStages) {
    nextStageGuards[target] = evaluateTransition(record, target);
  }
  return {
    record,
    readiness: evaluateRegulatoryReadiness(record),
    allowedNextStages,
    nextStageGuards
  };
}

function getSafeAuditTimestamp(chain: readonly AuditLedgerEntry[]): string {
  const nowMs = Date.now();
  const last = chain.length > 0 ? chain[chain.length - 1] : undefined;
  if (!last) {
    return new Date(nowMs).toISOString();
  }
  const lastMs = Date.parse(last.payload.timestamp);
  const nextMs = Number.isFinite(lastMs) ? Math.max(nowMs, lastMs + 1) : nowMs;
  return new Date(nextMs).toISOString();
}

export class CapaService {
  private readonly adapter: CapaPlatformAdapter;

  constructor(adapter: CapaPlatformAdapter) {
    this.adapter = adapter;
  }

  private async ensureInitializedState(): Promise<WorkspaceState> {
    const state = await this.adapter.loadState();
    if (
      this.adapter.mode === 'FORGE_LIVE' &&
      !state.initialized &&
      state.records.length === 0
    ) {
      const records = createDemoRecords();
      const auditChain = createDemoAuditChain(records);
      const seeded: WorkspaceState = {
        records,
        auditChain,
        simulated: true,
        initialized: true,
        lastUpdatedAt: new Date().toISOString()
      };
      if (this.adapter.seedInitialState) {
        return this.adapter.seedInitialState(seeded);
      }
      await this.adapter.saveState(seeded);
      return seeded;
    }
    return state;
  }

  private async resolveGraphSnapshot(
    state: WorkspaceState,
    actor: ActorIdentity,
    focusIssueKey: string
  ): Promise<TeamworkGraphSnapshot> {
    const liveSnapshot = await this.adapter.queryTeamworkGraph(actor.userAri, focusIssueKey);
    if (
      this.adapter.mode === 'FORGE_LIVE' &&
      state.simulated &&
      state.records.length > 0
    ) {
      if (!liveSnapshot.available || liveSnapshot.edges.length === 0) {
        return createSimulatedTeamworkGraph(focusIssueKey);
      }
      if (liveSnapshot.nodes.length < 4) {
        const demo = createSimulatedTeamworkGraph(focusIssueKey);
        const connectedIds = new Set<string>();
        for (const edge of liveSnapshot.edges) {
          connectedIds.add(edge.from);
          connectedIds.add(edge.to);
        }
        const mergedNodes = [...demo.nodes];
        const seenIds = new Set(demo.nodes.map((n) => n.id));
        const mergedEdges = [...demo.edges];
        const seenEdges = new Set(demo.edges.map((e) => `${e.from}|${e.relation}|${e.to}`));
        for (const node of liveSnapshot.nodes) {
          if (connectedIds.has(node.id) && !seenIds.has(node.id)) {
            seenIds.add(node.id);
            mergedNodes.push(node);
          }
        }
        for (const edge of liveSnapshot.edges) {
          const key = `${edge.from}|${edge.relation}|${edge.to}`;
          if (!seenEdges.has(key) && seenIds.has(edge.from) && seenIds.has(edge.to)) {
            seenEdges.add(key);
            mergedEdges.push(edge);
          }
        }
        return {
          available: true,
          simulated: true,
          source: 'SIMULATOR',
          nodes: mergedNodes,
          edges: mergedEdges,
          queriedAt: liveSnapshot.queriedAt
        };
      }
    }
    return liveSnapshot;
  }

  async getDashboard(focusIssueKey?: string): Promise<DashboardPayload> {
    const [state, actor] = await Promise.all([
      this.ensureInitializedState(),
      this.adapter.getCurrentActor()
    ]);

    const cleanedFocus = sanitizeText(focusIssueKey, 40);
    const effectiveFocus = cleanedFocus || state.records[0]?.issueKey || 'QA-101';
    const graphSnapshot = await this.resolveGraphSnapshot(state, actor, effectiveFocus);

    const blastRadius = analyzeBlastRadius(
      effectiveFocus,
      graphSnapshot.nodes,
      graphSnapshot.edges
    );

    const enriched = state.records.map((r) => enrichRecord(r));
    const totalCapas = enriched.length;
    const criticalOpen = enriched.filter(
      (e) => e.record.severity === 'CRITICAL' && e.record.stage !== 'CLOSED'
    ).length;
    const closedCount = enriched.filter((e) => e.record.stage === 'CLOSED').length;
    const avgReadiness =
      totalCapas > 0
        ? Math.round(enriched.reduce((acc, e) => acc + e.readiness.score, 0) / totalCapas)
        : 0;

    const systemicClusters = analyzeSystemicRecurrence(state.records).clusters;

    return {
      mode: this.adapter.mode,
      simulated: state.simulated || graphSnapshot.simulated,
      actor: { actorId: actor.actorId, actorName: actor.actorName },
      records: enriched,
      auditVerification: verifyAuditChain(state.auditChain),
      auditChain: state.auditChain,
      graphSnapshot,
      blastRadius,
      systemicClusters,
      metrics: {
        totalCapas,
        criticalOpen,
        closedCount,
        avgReadiness
      }
    };
  }

  async getIssueContext(issueKey: string): Promise<{
    issueKey: string;
    capa: EnrichedCapaRecord | null;
    blastRadius: BlastRadiusReport;
    graphSnapshot: TeamworkGraphSnapshot;
    auditVerification: AuditVerificationResult;
  }> {
    const safeKey = sanitizeText(issueKey, 40) || 'QA-101';
    const [state, actor] = await Promise.all([
      this.ensureInitializedState(),
      this.adapter.getCurrentActor()
    ]);
    const matched =
      state.records.find((r) => r.issueKey === safeKey) ??
      (state.simulated ? (state.records[0] ?? null) : null);
    const focusKey = matched ? matched.issueKey : safeKey;
    const graphSnapshot = await this.resolveGraphSnapshot(state, actor, focusKey);
    const blastRadius = analyzeBlastRadius(focusKey, graphSnapshot.nodes, graphSnapshot.edges);
    return {
      issueKey: safeKey,
      capa: matched ? enrichRecord(matched) : null,
      blastRadius,
      graphSnapshot,
      auditVerification: verifyAuditChain(state.auditChain)
    };
  }

  async loadDemoData(): Promise<DashboardPayload> {
    const records = createDemoRecords();
    const auditChain = createDemoAuditChain(records);
    await this.adapter.saveState({
      records,
      auditChain,
      simulated: true,
      initialized: true,
      lastUpdatedAt: new Date().toISOString()
    });
    return this.getDashboard('QA-101');
  }

  async resetData(): Promise<DashboardPayload> {
    await this.adapter.saveState({
      records: [],
      auditChain: [],
      simulated: this.adapter.mode === 'SIMULATOR',
      initialized: true,
      lastUpdatedAt: new Date().toISOString()
    });
    return this.getDashboard();
  }

  async createCapa(input: CreateCapaInput): Promise<EnrichedCapaRecord> {
    const [state, actor] = await Promise.all([
      this.adapter.loadState(),
      this.adapter.getCurrentActor()
    ]);
    if (state.records.length >= MAX_CAPA_RECORDS) {
      throw new Error(`Maximum workspace capacity (${MAX_CAPA_RECORDS} CAPA records) reached.`);
    }

    const title = sanitizeText(input.title, 160);
    if (title.length < 3) {
      throw new Error('CAPA title must be at least 3 characters.');
    }
    const severity = assertEnum<DeviationSeverity>(
      input.severity,
      VALID_SEVERITIES,
      'severity'
    );
    const regulatoryStandard = assertEnum<CapaRecord['regulatoryStandard']>(
      input.regulatoryStandard,
      VALID_STANDARDS,
      'regulatoryStandard'
    );

    const existingIds = new Set(state.records.map((r) => r.id));
    const existingKeys = new Set(state.records.map((r) => r.issueKey));

    let nextIdNum = nextUniqueSuffix(
      state.records.map((r) => r.id),
      'CAPA-2026-',
      101
    );
    let id = `CAPA-2026-${nextIdNum}`;
    while (existingIds.has(id)) {
      nextIdNum += 1;
      id = `CAPA-2026-${nextIdNum}`;
    }

    const requestedKey = sanitizeText(input.issueKey, 32);
    let issueKey = requestedKey;
    if (requestedKey) {
      if (existingKeys.has(requestedKey)) {
        throw new Error(`A CAPA record for Jira issue ${requestedKey} already exists.`);
      }
    } else {
      let nextKeyNum = nextUniqueSuffix(
        state.records.map((r) => r.issueKey),
        'QA-',
        101
      );
      issueKey = `QA-${nextKeyNum}`;
      while (existingKeys.has(issueKey)) {
        nextKeyNum += 1;
        issueKey = `QA-${nextKeyNum}`;
      }
    }

    const timestamp = getSafeAuditTimestamp(state.auditChain);
    const sopId = sanitizeText(input.sopId, 32) || 'SOP-014';
    const sopTitle = sanitizeText(input.sopTitle, 140) || 'Controlled Quality SOP';

    const record: CapaRecord = {
      id,
      issueKey,
      title,
      stage: 'DEVIATION',
      severity,
      regulatoryStandard,
      affectedLotOrProcess: sanitizeText(input.affectedLotOrProcess, 120),
      deviationSummary: sanitizeText(input.deviationSummary, 800),
      createdById: actor.actorId,
      createdByName: actor.actorName,
      createdAt: timestamp,
      updatedAt: timestamp,
      linkedSops: [
        {
          id: sopId,
          title: sopTitle,
          version: '1.0',
          spaceKey: 'QMS',
          url: `https://demo.atlassian.net/wiki/spaces/QMS/pages/${encodeURIComponent(sopId)}`
        }
      ],
      containmentAction: '',
      containmentOwnerId: '',
      containmentVerifiedAt: '',
      rootCauseMethod: '',
      rootCauseStatement: '',
      actions: [],
      effectivenessOutcome: 'PENDING',
      effectivenessEvidence: '',
      signatures: []
    };

    const nextChain = appendAuditEvent(state.auditChain, {
      capaId: id,
      eventType: 'CAPA_CREATED',
      actorId: actor.actorId,
      actorName: actor.actorName,
      timestamp,
      summary: `Created CAPA ${id} (${issueKey}) in DEVIATION stage.`
    });

    await this.adapter.saveState({
      ...state,
      records: [record, ...state.records],
      auditChain: nextChain,
      initialized: true,
      lastUpdatedAt: timestamp
    });

    return enrichRecord(record);
  }

  async updateCapaEvidence(input: UpdateEvidenceInput): Promise<EnrichedCapaRecord> {
    const capaId = sanitizeText(input.capaId, 40);
    const [state, actor] = await Promise.all([
      this.ensureInitializedState(),
      this.adapter.getCurrentActor()
    ]);
    const idx = state.records.findIndex((r) => r.id === capaId);
    const existing = idx >= 0 ? state.records[idx] : undefined;
    if (!existing) {
      throw new Error(`CAPA record ${capaId} not found.`);
    }
    if (existing.stage === 'CLOSED') {
      throw new Error('Closed CAPA records are immutable under 21 CFR Part 11.');
    }

    const rootCauseMethod =
      input.rootCauseMethod !== undefined
        ? assertEnum<RootCauseMethod | ''>(
            input.rootCauseMethod,
            VALID_ROOT_CAUSE_METHODS,
            'rootCauseMethod'
          )
        : existing.rootCauseMethod;

    const effectivenessOutcome =
      input.effectivenessOutcome !== undefined
        ? assertEnum<EffectivenessOutcome>(
            input.effectivenessOutcome,
            VALID_OUTCOMES,
            'effectivenessOutcome'
          )
        : existing.effectivenessOutcome;

    let sanitizedActions = existing.actions;
    if (input.actions !== undefined) {
      if (!Array.isArray(input.actions)) {
        throw new Error('Actions must be an array.');
      }
      if (input.actions.length > MAX_ACTIONS_PER_CAPA) {
        throw new Error(`Maximum ${MAX_ACTIONS_PER_CAPA} actions allowed per CAPA.`);
      }
      sanitizedActions = input.actions.map((a, index) => ({
        id: sanitizeText(a?.id, 40) || `ACT-${index + 1}`,
        kind: assertEnum<CapaActionItem['kind']>(a?.kind, VALID_ACTION_KINDS, 'action.kind'),
        description: sanitizeText(a?.description, 400),
        ownerId: sanitizeText(a?.ownerId, 80),
        ownerName: sanitizeText(a?.ownerName, 120),
        dueDate: sanitizeText(a?.dueDate, 20),
        completed: Boolean(a?.completed)
      }));
    }

    const sanitizedFmea =
      input.fmea !== undefined ? assertFmeaAssessment(input.fmea) : existing.fmea;

    const timestamp = getSafeAuditTimestamp(state.auditChain);
    const updated: CapaRecord = {
      ...existing,
      containmentAction:
        input.containmentAction !== undefined
          ? sanitizeText(input.containmentAction, 800)
          : existing.containmentAction,
      containmentOwnerId:
        input.containmentOwnerId !== undefined
          ? sanitizeText(input.containmentOwnerId, 80)
          : existing.containmentOwnerId,
      containmentVerifiedAt:
        input.containmentVerifiedAt !== undefined
          ? sanitizeText(input.containmentVerifiedAt, 40)
          : existing.containmentVerifiedAt,
      rootCauseMethod,
      rootCauseStatement:
        input.rootCauseStatement !== undefined
          ? sanitizeText(input.rootCauseStatement, 1000)
          : existing.rootCauseStatement,
      actions: sanitizedActions,
      effectivenessOutcome,
      effectivenessEvidence:
        input.effectivenessEvidence !== undefined
          ? sanitizeText(input.effectivenessEvidence, 1000)
          : existing.effectivenessEvidence,
      updatedAt: timestamp
    };
    if (sanitizedFmea !== undefined) {
      updated.fmea = sanitizedFmea;
    }

    const nextRecords = [...state.records];
    nextRecords[idx] = updated;

    const nextChain = appendAuditEvent(state.auditChain, {
      capaId: updated.id,
      eventType: 'EVIDENCE_UPDATED',
      actorId: actor.actorId,
      actorName: actor.actorName,
      timestamp,
      summary: `Updated compliance evidence on ${updated.id} (${updated.stage}).`
    });

    await this.adapter.saveState({
      ...state,
      records: nextRecords,
      auditChain: nextChain,
      lastUpdatedAt: timestamp
    });

    return enrichRecord(updated);
  }

  async recordSignature(input: RecordSignatureInput): Promise<EnrichedCapaRecord> {
    const capaId = sanitizeText(input.capaId, 40);
    const role = assertEnum<ElectronicSignature['role']>(input.role, VALID_ROLES, 'role');
    const [state, actor] = await Promise.all([
      this.ensureInitializedState(),
      this.adapter.getCurrentActor()
    ]);
    const idx = state.records.findIndex((r) => r.id === capaId);
    const existing = idx >= 0 ? state.records[idx] : undefined;
    if (!existing) {
      throw new Error(`CAPA record ${capaId} not found.`);
    }
    if (existing.stage === 'CLOSED') {
      throw new Error('Cannot append signatures to a closed CAPA record.');
    }
    if (existing.signatures.length >= MAX_SIGNATURES_PER_CAPA) {
      throw new Error(`Maximum ${MAX_SIGNATURES_PER_CAPA} signatures allowed per CAPA.`);
    }

    const meaning = sanitizeText(input.meaning, 240);
    if (meaning.length < 5) {
      throw new Error('Electronic signature attestation meaning must be at least 5 characters.');
    }

    const timestamp = getSafeAuditTimestamp(state.auditChain);
    const overrideId = sanitizeText(input.actorId, 80);
    const overrideName = sanitizeText(input.actorName, 120);
    const signerId =
      this.adapter.mode === 'SIMULATOR' && overrideId.length > 0 ? overrideId : actor.actorId;
    const signerName =
      this.adapter.mode === 'SIMULATOR' && overrideName.length >= 2
        ? overrideName
        : actor.actorName;

    const signature: ElectronicSignature = {
      actorId: signerId,
      actorName: signerName,
      role,
      meaning,
      signedAt: timestamp
    };

    const updated: CapaRecord = {
      ...existing,
      signatures: [...existing.signatures, signature],
      updatedAt: timestamp
    };

    const nextRecords = [...state.records];
    nextRecords[idx] = updated;

    const nextChain = appendAuditEvent(state.auditChain, {
      capaId: updated.id,
      eventType: 'SIGNATURE_RECORDED',
      actorId: signerId,
      actorName: signerName,
      timestamp,
      summary: `Recorded ${role} electronic signature on ${updated.id}.`
    });

    await this.adapter.saveState({
      ...state,
      records: nextRecords,
      auditChain: nextChain,
      lastUpdatedAt: timestamp
    });

    return enrichRecord(updated);
  }

  async advanceStage(
    capaId: string,
    targetStage: CapaStage
  ): Promise<
    | { ok: true; capa: EnrichedCapaRecord; auditVerification: AuditVerificationResult }
    | { ok: false; guard: TransitionGuardResult }
  > {
    const safeCapaId = sanitizeText(capaId, 40);
    const validStage = assertEnum<CapaStage>(targetStage, VALID_STAGES, 'targetStage');
    const [state, actor] = await Promise.all([
      this.ensureInitializedState(),
      this.adapter.getCurrentActor()
    ]);
    const idx = state.records.findIndex((r) => r.id === safeCapaId);
    const existing = idx >= 0 ? state.records[idx] : undefined;
    if (!existing) {
      throw new Error(`CAPA record ${safeCapaId} not found.`);
    }

    const timestamp = getSafeAuditTimestamp(state.auditChain);
    const result = transitionCapaStage(existing, validStage, timestamp);
    if (!result.ok) {
      return result;
    }

    const nextRecords = [...state.records];
    nextRecords[idx] = result.record;

    const nextChain = appendAuditEvent(state.auditChain, {
      capaId: result.record.id,
      eventType: 'STAGE_TRANSITION',
      actorId: actor.actorId,
      actorName: actor.actorName,
      timestamp,
      summary: `Advanced ${result.record.id} from ${existing.stage} to ${validStage}.`,
      fromStage: existing.stage,
      toStage: validStage
    });

    await this.adapter.saveState({
      ...state,
      records: nextRecords,
      auditChain: nextChain,
      lastUpdatedAt: timestamp
    });

    return {
      ok: true,
      capa: enrichRecord(result.record),
      auditVerification: verifyAuditChain(nextChain)
    };
  }

  async verifyAudit(): Promise<AuditVerificationResult> {
    const state = await this.ensureInitializedState();
    return verifyAuditChain(state.auditChain);
  }

  async runBlastRadius(focusIssueKey: string): Promise<{
    graphSnapshot: TeamworkGraphSnapshot;
    blastRadius: BlastRadiusReport;
  }> {
    const safeKey = sanitizeText(focusIssueKey, 40) || 'QA-101';
    const [state, actor] = await Promise.all([
      this.ensureInitializedState(),
      this.adapter.getCurrentActor()
    ]);
    const graphSnapshot = await this.resolveGraphSnapshot(state, actor, safeKey);
    const blastRadius = analyzeBlastRadius(safeKey, graphSnapshot.nodes, graphSnapshot.edges);
    return { graphSnapshot, blastRadius };
  }
}
