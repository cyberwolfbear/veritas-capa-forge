export type CapaStage =
  | 'DEVIATION'
  | 'CONTAINMENT'
  | 'ROOT_CAUSE'
  | 'CAPA_PLAN'
  | 'EFFECTIVENESS'
  | 'CLOSED';

export type DeviationSeverity = 'CRITICAL' | 'MAJOR' | 'MINOR';

export type RootCauseMethod = 'FIVE_WHY' | 'FISHBONE' | 'FMEA' | 'FAULT_TREE';

export type EffectivenessOutcome = 'PENDING' | 'EFFECTIVE' | 'INEFFECTIVE';

export interface ElectronicSignature {
  actorId: string;
  actorName: string;
  role: 'QA_LEAD' | 'INDEPENDENT_REVIEWER' | 'PROCESS_OWNER';
  meaning: string;
  signedAt: string;
}

export interface CapaActionItem {
  id: string;
  kind: 'CORRECTIVE' | 'PREVENTIVE';
  description: string;
  ownerId: string;
  ownerName: string;
  dueDate: string;
  completed: boolean;
}

export interface LinkedSopRef {
  id: string;
  title: string;
  version: string;
  spaceKey: string;
  url: string;
}

export interface FmeaRating {
  s: number;
  o: number;
  d: number;
}

export interface CapaFmeaAssessment {
  initial: FmeaRating;
  residual: FmeaRating;
}

export interface CapaRecord {
  id: string;
  issueKey: string;
  title: string;
  stage: CapaStage;
  severity: DeviationSeverity;
  regulatoryStandard: 'ISO_13485' | 'FDA_21_CFR_11' | 'IATF_16949';
  affectedLotOrProcess: string;
  deviationSummary: string;
  createdById: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  linkedSops: LinkedSopRef[];
  containmentAction: string;
  containmentOwnerId: string;
  containmentVerifiedAt: string;
  rootCauseMethod: RootCauseMethod | '';
  rootCauseStatement: string;
  actions: CapaActionItem[];
  effectivenessOutcome: EffectivenessOutcome;
  effectivenessEvidence: string;
  signatures: ElectronicSignature[];
  fmea?: CapaFmeaAssessment;
}

export interface AuditEventPayload {
  capaId: string;
  eventType:
    | 'CAPA_CREATED'
    | 'STAGE_TRANSITION'
    | 'EVIDENCE_UPDATED'
    | 'SIGNATURE_RECORDED'
    | 'DEMO_SEEDED';
  actorId: string;
  actorName: string;
  timestamp: string;
  summary: string;
  fromStage?: CapaStage;
  toStage?: CapaStage;
  metadata?: Record<string, string | number | boolean>;
}

export interface AuditLedgerEntry {
  sequence: number;
  previousHash: string;
  entryHash: string;
  payload: AuditEventPayload;
}

export interface AuditVerificationResult {
  valid: boolean;
  checkedCount: number;
  brokenAtSequence?: number;
  reason?: string;
}

export interface TransitionGuardResult {
  allowed: boolean;
  fromStage: CapaStage;
  toStage: CapaStage;
  missingRequirements: string[];
  violatedClauses: string[];
}

export interface RegulatoryCheckItem {
  clause: string;
  label: string;
  satisfied: boolean;
  detail: string;
}

export interface RegulatoryReadinessReport {
  score: number;
  readyForAuditClosure: boolean;
  checks: RegulatoryCheckItem[];
}
