import type {
  AuditEventPayload,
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
} from '../../../src/domain/types';
import type {
  BlastRadiusReport,
  ContainmentRecommendation,
  GraphEdge,
  GraphNode
} from '../../../src/domain/blastRadius';
import type { SystemicCluster } from '../../../src/domain/systemicRisk';

export type {
  AuditEventPayload,
  AuditLedgerEntry,
  AuditVerificationResult,
  BlastRadiusReport,
  CapaActionItem,
  CapaFmeaAssessment,
  CapaRecord,
  CapaStage,
  ContainmentRecommendation,
  DeviationSeverity,
  EffectivenessOutcome,
  ElectronicSignature,
  FmeaRating,
  GraphEdge,
  GraphNode,
  RegulatoryReadinessReport,
  RootCauseMethod,
  SystemicCluster,
  TransitionGuardResult
};

export interface TeamworkGraphSnapshot {
  available: boolean;
  simulated: boolean;
  source: 'TEAMWORK_GRAPH_API' | 'SIMULATOR' | 'DEGRADED_FALLBACK';
  degradedReason?: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  queriedAt: string;
}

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

export interface EvidenceUpdatePayload {
  actions?: CapaActionItem[];
  containmentAction?: string;
  containmentOwnerId?: string;
  containmentVerifiedAt?: string;
  rootCauseMethod?: RootCauseMethod | '';
  rootCauseStatement?: string;
  effectivenessOutcome?: EffectivenessOutcome;
  effectivenessEvidence?: string;
  fmea?: CapaFmeaAssessment;
}

export interface IssueContextPayload {
  issueKey: string;
  capa: EnrichedCapaRecord | null;
  blastRadius: BlastRadiusReport;
  graphSnapshot: TeamworkGraphSnapshot;
  auditVerification: AuditVerificationResult;
}

export interface CreateCapaPayload {
  issueKey: string;
  title: string;
  severity: DeviationSeverity;
  regulatoryStandard: CapaRecord['regulatoryStandard'];
  affectedLotOrProcess: string;
  deviationSummary: string;
  sopId: string;
  sopTitle: string;
}

export interface HostViewContext {
  isPanel: boolean;
  issueKey?: string;
  colorMode: 'light' | 'dark';
}
