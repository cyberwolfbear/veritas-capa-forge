import {
  evaluateRegulatoryReadiness,
  evaluateTransition,
  getAllowedNextStages,
  isValidIsoTimestamp,
  transitionCapaStage
} from '../../../src/domain/capaFsm';
import { analyzeBlastRadius } from '../../../src/domain/blastRadius';
import { analyzeSystemicRecurrence, clampFmeaFactor } from '../../../src/domain/systemicRisk';
import type {
  AuditEventPayload,
  AuditLedgerEntry,
  AuditVerificationResult,
  CapaRecord,
  CapaStage,
  CreateCapaPayload,
  DashboardPayload,
  ElectronicSignature,
  EnrichedCapaRecord,
  EvidenceUpdatePayload,
  GraphEdge,
  GraphNode,
  IssueContextPayload,
  TeamworkGraphSnapshot,
  TransitionGuardResult
} from './types';

const GENESIS_HASH = '0'.repeat(64);

const LOCAL_ACTOR = {
  actorId: 'u-reviewer',
  actorName: 'Dr. Amir Rahman (Independent QA)'
};

let localRecords: CapaRecord[] = [];
let localAudit: AuditLedgerEntry[] = [];

function canonicalize(value: unknown): string {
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
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(',')}}`;
  }
  return 'null';
}

async function sha256Hex(material: string): Promise<string> {
  const bytes = new TextEncoder().encode(material);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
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

async function appendBrowserAudit(
  chain: readonly AuditLedgerEntry[],
  payload: AuditEventPayload
): Promise<AuditLedgerEntry[]> {
  if (!isValidIsoTimestamp(payload.timestamp)) {
    throw new Error('Audit event timestamp must be a valid ISO-8601 timestamp.');
  }
  const last = chain.length > 0 ? chain[chain.length - 1] : undefined;
  if (last && Date.parse(payload.timestamp) < Date.parse(last.payload.timestamp)) {
    throw new Error('Audit event timestamp must be monotonically non-decreasing.');
  }
  const sequence = last ? last.sequence + 1 : 1;
  const previousHash = last ? last.entryHash : GENESIS_HASH;
  const cloned = structuredClone(payload);
  const entryHash = await sha256Hex(`${sequence}|${previousHash}|${canonicalize(cloned)}`);
  return [...chain, { sequence, previousHash, entryHash, payload: cloned }];
}

async function verifyBrowserAudit(
  chain: readonly AuditLedgerEntry[]
): Promise<AuditVerificationResult> {
  let prev = GENESIS_HASH;
  let lastTs: number | undefined;
  for (let i = 0; i < chain.length; i += 1) {
    const entry = chain[i];
    if (!entry || entry.sequence !== i + 1) {
      return { valid: false, checkedCount: i, brokenAtSequence: i + 1, reason: 'Chain sequence mismatch.' };
    }
    if (!isValidIsoTimestamp(entry.payload.timestamp)) {
      return { valid: false, checkedCount: i, brokenAtSequence: entry.sequence, reason: 'Invalid ISO-8601 timestamp.' };
    }
    const tsMs = Date.parse(entry.payload.timestamp);
    if (lastTs !== undefined && tsMs < lastTs) {
      return { valid: false, checkedCount: i, brokenAtSequence: entry.sequence, reason: 'Backdated timestamp detected.' };
    }
    if (entry.previousHash !== prev) {
      return { valid: false, checkedCount: i, brokenAtSequence: entry.sequence, reason: 'Previous hash mismatch.' };
    }
    const expected = await sha256Hex(
      `${entry.sequence}|${entry.previousHash}|${canonicalize(entry.payload)}`
    );
    if (entry.entryHash !== expected) {
      return {
        valid: false,
        checkedCount: i,
        brokenAtSequence: entry.sequence,
        reason: 'SHA-256 hash mismatch.'
      };
    }
    prev = entry.entryHash;
    lastTs = tsMs;
  }
  return { valid: true, checkedCount: chain.length };
}

function nextUniqueSuffix(values: readonly string[], prefix: string, minStart = 101): number {
  let maxNum = minStart - 1;
  const re = new RegExp(`^${prefix}(\\d+)$`);
  for (const val of values) {
    const m = re.exec(val);
    if (m) {
      const parsed = Number(m[1]);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  return maxNum + 1;
}

function buildDemoRecords(): CapaRecord[] {
  return [
    {
      id: 'CAPA-2026-101',
      issueKey: 'QA-101',
      title: 'Sterile Fill-Line Autoclave Temperature Excursion',
      stage: 'EFFECTIVENESS',
      severity: 'CRITICAL',
      regulatoryStandard: 'FDA_21_CFR_11',
      affectedLotOrProcess: 'LOT-44B / Sterile Vial Line 2',
      deviationSummary:
        'Autoclave chamber B exceeded 124.0C upper control limit for 14 minutes during sterile media fill batch LOT-44B.',
      createdById: 'u-elena',
      createdByName: 'Dr. Elena Park',
      createdAt: '2026-12-08T08:15:00Z',
      updatedAt: '2026-12-12T16:40:00Z',
      linkedSops: [
        {
          id: 'SOP-014',
          title: 'SOP-014 Sterile Thermal Cycle Monitoring',
          version: '4.2',
          spaceKey: 'QMS',
          url: 'https://demo.atlassian.net/wiki/spaces/QMS/pages/14001'
        },
        {
          id: 'SOP-029',
          title: 'SOP-029 Thermocouple Calibration & Drift Control',
          version: '2.8',
          spaceKey: 'QMS',
          url: 'https://demo.atlassian.net/wiki/spaces/QMS/pages/29004'
        }
      ],
      containmentAction:
        'Quarantined all 1,840 vials from LOT-44B in cold-hold vault B2 and locked Chamber B pending calibration verification.',
      containmentOwnerId: 'u-marcus',
      containmentVerifiedAt: '2026-12-08T09:10:00Z',
      rootCauseMethod: 'FIVE_WHY',
      rootCauseStatement:
        'Primary RTD thermocouple drifted +3.1C due to moisture ingress at junction seal, causing PID loop overshoot without secondary alarm trigger.',
      actions: [
        {
          id: 'ACT-101-1',
          kind: 'CORRECTIVE',
          description: 'Replace Chamber B thermocouple assembly and execute NIST-traceable 3-point recalibration.',
          ownerId: 'u-marcus',
          ownerName: 'Marcus Tan',
          dueDate: '2026-12-10',
          completed: true
        },
        {
          id: 'ACT-101-2',
          kind: 'PREVENTIVE',
          description: 'Update SOP-014 and PLC firmware to enforce automated dual-sensor delta alarm (>0.8C) across all 4 chambers.',
          ownerId: 'u-priya',
          ownerName: 'Priya Nair',
          dueDate: '2026-12-12',
          completed: true
        }
      ],
      effectivenessOutcome: 'EFFECTIVE',
      effectivenessEvidence:
        'Three consecutive PQ validation runs held 121.0C +/- 0.18C with dual-sensor delta <0.15C and zero excursions.',
      signatures: [
        {
          actorId: 'u-priya',
          actorName: 'Priya Nair',
          role: 'QA_LEAD',
          meaning: 'QA Lead verified effectiveness and 21 CFR Part 11 evidence completeness',
          signedAt: '2026-12-12T16:30:00Z'
        }
      ],
      fmea: {
        initial: { s: 9, o: 6, d: 7 },
        residual: { s: 9, o: 2, d: 2 }
      }
    },
    {
      id: 'CAPA-2026-102',
      issueKey: 'QA-102',
      title: 'Titanium Implant Plasma Coating Adhesion Variance',
      stage: 'CAPA_PLAN',
      severity: 'MAJOR',
      regulatoryStandard: 'ISO_13485',
      affectedLotOrProcess: 'LOT-88C / Plasma Spray Cell 3',
      deviationSummary:
        'Shear bond strength coupons on LOT-88C measured 21.4 MPa against 24.0 MPa ISO 13485 acceptance threshold.',
      createdById: 'u-marcus',
      createdByName: 'Marcus Tan',
      createdAt: '2026-12-09T10:00:00Z',
      updatedAt: '2026-12-12T11:20:00Z',
      linkedSops: [
        {
          id: 'SOP-041',
          title: 'SOP-041 Plasma Spray Surface Prep & Grit Blasting',
          version: '3.1',
          spaceKey: 'MFG',
          url: 'https://demo.atlassian.net/wiki/spaces/MFG/pages/41002'
        }
      ],
      containmentAction:
        'Halted shipment of LOT-88C (240 orthopedic stems) and performed 100% destructive coupon re-testing on adjacent lots.',
      containmentOwnerId: 'u-elena',
      containmentVerifiedAt: '2026-12-09T12:30:00Z',
      rootCauseMethod: 'FISHBONE',
      rootCauseStatement:
        'Alumina grit media exceeded 180-cycle reuse limit due to manual log omission, reducing titanium surface roughness Ra below 4.2 um.',
      actions: [
        {
          id: 'ACT-102-1',
          kind: 'CORRECTIVE',
          description: 'Purge blasting hopper, load certified fresh alumina grit, and re-qualify Cell 3 roughness profile.',
          ownerId: 'u-marcus',
          ownerName: 'Marcus Tan',
          dueDate: '2026-12-14',
          completed: true
        },
        {
          id: 'ACT-102-2',
          kind: 'PREVENTIVE',
          description: 'Install PLC cycle counter interlock locking Cell 3 automatically after 150 blast cycles per SOP-041.',
          ownerId: 'u-david',
          ownerName: 'David Chong',
          dueDate: '2026-12-18',
          completed: false
        }
      ],
      effectivenessOutcome: 'PENDING',
      effectivenessEvidence: '',
      signatures: [],
      fmea: {
        initial: { s: 8, o: 5, d: 6 },
        residual: { s: 8, o: 3, d: 3 }
      }
    },
    {
      id: 'CAPA-2026-103',
      issueKey: 'QA-103',
      title: 'ISO-7 Cleanroom HEPA Differential Pressure Drop',
      stage: 'DEVIATION',
      severity: 'CRITICAL',
      regulatoryStandard: 'ISO_13485',
      affectedLotOrProcess: 'Suite 3B / Aseptic Assembly',
      deviationSummary:
        'Positive differential pressure between ISO-7 Suite 3B and corridor dropped from 15 Pa to 6 Pa for 9 minutes during shift handover.',
      createdById: 'u-elena',
      createdByName: 'Dr. Elena Park',
      createdAt: '2026-12-12T14:00:00Z',
      updatedAt: '2026-12-12T14:00:00Z',
      linkedSops: [
        {
          id: 'SOP-014',
          title: 'SOP-014 Sterile Thermal Cycle Monitoring',
          version: '4.2',
          spaceKey: 'QMS',
          url: 'https://demo.atlassian.net/wiki/spaces/QMS/pages/14001'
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
      signatures: [],
      fmea: {
        initial: { s: 9, o: 5, d: 7 },
        residual: { s: 9, o: 5, d: 7 }
      }
    },
    {
      id: 'CAPA-2026-104',
      issueKey: 'QA-104',
      title: 'Surgical Drill Housing Torque Calibration Drift',
      stage: 'CLOSED',
      severity: 'MINOR',
      regulatoryStandard: 'IATF_16949',
      affectedLotOrProcess: 'LOT-19A / Final Torque Station 1',
      deviationSummary:
        'Station 1 digital torque driver registered 4.2% high offset during weekly QA verification audit.',
      createdById: 'u-david',
      createdByName: 'David Chong',
      createdAt: '2026-11-28T07:30:00Z',
      updatedAt: '2026-12-06T17:10:00Z',
      linkedSops: [
        {
          id: 'SOP-029',
          title: 'SOP-029 Thermocouple Calibration & Drift Control',
          version: '2.8',
          spaceKey: 'QMS',
          url: 'https://demo.atlassian.net/wiki/spaces/QMS/pages/29004'
        }
      ],
      containmentAction:
        'Swapped in backup calibrated torque driver TD-09 and re-torqued all 48 units produced since previous check.',
      containmentOwnerId: 'u-marcus',
      containmentVerifiedAt: '2026-11-28T09:00:00Z',
      rootCauseMethod: 'FMEA',
      rootCauseStatement:
        'Battery voltage sag below 11.2V caused strain-gauge ADC reference drift prior to low-battery warning threshold.',
      actions: [
        {
          id: 'ACT-104-1',
          kind: 'CORRECTIVE',
          description: 'Replace degraded battery pack and recalibrate driver TD-04 with external torque transducer.',
          ownerId: 'u-marcus',
          ownerName: 'Marcus Tan',
          dueDate: '2026-12-01',
          completed: true
        },
        {
          id: 'ACT-104-2',
          kind: 'PREVENTIVE',
          description: 'Raise low-battery lockout firmware cutoff from 11.0V to 11.6V across all assembly drivers.',
          ownerId: 'u-elena',
          ownerName: 'Dr. Elena Park',
          dueDate: '2026-12-04',
          completed: true
        }
      ],
      effectivenessOutcome: 'EFFECTIVE',
      effectivenessEvidence:
        'Fourteen consecutive shift torque audits stayed within +/-0.9% tolerance with zero drift alerts.',
      signatures: [
        {
          actorId: 'u-priya',
          actorName: 'Priya Nair',
          role: 'QA_LEAD',
          meaning: 'QA Lead verified corrective and preventive effectiveness for closure',
          signedAt: '2026-12-06T16:45:00Z'
        },
        {
          actorId: 'u-elena',
          actorName: 'Dr. Elena Park',
          role: 'INDEPENDENT_REVIEWER',
          meaning: 'Independent QA Auditor confirmed full ISO/IATF closure compliance',
          signedAt: '2026-12-06T17:05:00Z'
        }
      ],
      fmea: {
        initial: { s: 6, o: 4, d: 5 },
        residual: { s: 6, o: 2, d: 2 }
      }
    }
  ];
}

function buildSimulatedGraph(focusIssueKey: string): TeamworkGraphSnapshot {
  const nodes: GraphNode[] = [
    { id: 'QA-101', ari: 'ari:cloud:jira::issue/QA-101', kind: 'JIRA_ISSUE', label: 'QA-101 Sterile Fill-Line Excursion', ownerId: 'u-priya', ownerName: 'Priya Nair', status: 'EFFECTIVENESS', criticality: 'HIGH' },
    { id: 'QA-102', ari: 'ari:cloud:jira::issue/QA-102', kind: 'JIRA_ISSUE', label: 'QA-102 Plasma Coating Variance', ownerId: 'u-marcus', ownerName: 'Marcus Tan', status: 'CAPA_PLAN', criticality: 'MEDIUM' },
    { id: 'QA-103', ari: 'ari:cloud:jira::issue/QA-103', kind: 'JIRA_ISSUE', label: 'QA-103 ISO-7 Cleanroom Pressure Drop', ownerId: 'u-priya', ownerName: 'Priya Nair', status: 'DEVIATION', criticality: 'HIGH' },
    { id: 'SOP-014', ari: 'ari:cloud:confluence::page/14001', kind: 'CONFLUENCE_SOP', label: 'SOP-014 Sterile Thermal Cycle (v4.2)', ownerId: 'u-priya', ownerName: 'Priya Nair', status: 'APPROVED', criticality: 'HIGH' },
    { id: 'SOP-029', ari: 'ari:cloud:confluence::page/29004', kind: 'CONFLUENCE_SOP', label: 'SOP-029 Thermocouple Calibration (v2.8)', ownerId: 'u-priya', ownerName: 'Priya Nair', status: 'REVIEW_DUE', criticality: 'HIGH' },
    { id: 'SOP-041', ari: 'ari:cloud:confluence::page/41002', kind: 'CONFLUENCE_SOP', label: 'SOP-041 Plasma Spray Prep (v3.1)', ownerId: 'u-marcus', ownerName: 'Marcus Tan', status: 'APPROVED', criticality: 'MEDIUM' },
    { id: 'LOT-44B', ari: 'ari:cloud:veritas::lot/LOT-44B', kind: 'LOT_BATCH', label: 'LOT-44B Sterile Vials (1,840u)', status: 'QUARANTINED', criticality: 'HIGH' },
    { id: 'LOT-88C', ari: 'ari:cloud:veritas::lot/LOT-88C', kind: 'LOT_BATCH', label: 'LOT-88C Orthopedic Stems (240u)', status: 'HOLD', criticality: 'HIGH' },
    { id: 'TEAM-STERILE-QA', ari: 'ari:cloud:identity::team/sterile-qa', kind: 'TEAM', label: 'Sterile Manufacturing QA Team', criticality: 'HIGH' },
    { id: 'u-priya', ari: 'ari:cloud:identity::user/u-priya', kind: 'USER', label: 'Priya Nair (QA Lead)', criticality: 'HIGH' }
  ];
  const edges: GraphEdge[] = [
    { from: 'QA-101', to: 'SOP-014', relation: 'GOVERNS_SOP' },
    { from: 'QA-101', to: 'SOP-029', relation: 'GOVERNS_SOP' },
    { from: 'QA-101', to: 'LOT-44B', relation: 'AFFECTS_LOT' },
    { from: 'SOP-014', to: 'QA-103', relation: 'BLOCKS_RELEASE' },
    { from: 'SOP-014', to: 'TEAM-STERILE-QA', relation: 'OWNED_BY' },
    { from: 'SOP-029', to: 'u-priya', relation: 'OWNED_BY' },
    { from: 'QA-102', to: 'SOP-041', relation: 'GOVERNS_SOP' },
    { from: 'QA-102', to: 'LOT-88C', relation: 'AFFECTS_LOT' },
    { from: 'QA-103', to: 'SOP-014', relation: 'GOVERNS_SOP' },
    { from: 'QA-103', to: 'LOT-44B', relation: 'AFFECTS_LOT' },
    { from: 'TEAM-STERILE-QA', to: 'u-priya', relation: 'MEMBER_OF' }
  ];
  if (!nodes.some((n) => n.id === focusIssueKey) && focusIssueKey) {
    nodes.unshift({
      id: focusIssueKey,
      ari: `ari:cloud:jira::issue/${focusIssueKey}`,
      kind: 'JIRA_ISSUE',
      label: `${focusIssueKey} Deviation`,
      ownerId: 'u-priya',
      ownerName: 'Priya Nair',
      criticality: 'MEDIUM'
    });
    edges.unshift({ from: focusIssueKey, to: 'SOP-014', relation: 'GOVERNS_SOP' });
  }
  return {
    available: true,
    simulated: true,
    source: 'SIMULATOR',
    nodes,
    edges,
    queriedAt: new Date().toISOString()
  };
}

function enrich(record: CapaRecord): EnrichedCapaRecord {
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

export async function simGetDashboard(focusIssueKey?: string): Promise<DashboardPayload> {
  const effectiveFocus = focusIssueKey?.trim() || localRecords[0]?.issueKey || 'QA-101';
  const graphSnapshot = buildSimulatedGraph(effectiveFocus);
  const blastRadius = analyzeBlastRadius(effectiveFocus, graphSnapshot.nodes, graphSnapshot.edges);
  const enriched = localRecords.map((r) => enrich(r));
  const totalCapas = enriched.length;
  const criticalOpen = enriched.filter(
    (e) => e.record.severity === 'CRITICAL' && e.record.stage !== 'CLOSED'
  ).length;
  const closedCount = enriched.filter((e) => e.record.stage === 'CLOSED').length;
  const avgReadiness =
    totalCapas > 0
      ? Math.round(enriched.reduce((acc, e) => acc + e.readiness.score, 0) / totalCapas)
      : 0;
  const systemicClusters = analyzeSystemicRecurrence(localRecords).clusters;
  return {
    mode: 'SIMULATOR',
    simulated: true,
    actor: LOCAL_ACTOR,
    records: enriched,
    auditVerification: await verifyBrowserAudit(localAudit),
    auditChain: [...localAudit],
    graphSnapshot,
    blastRadius,
    systemicClusters,
    metrics: { totalCapas, criticalOpen, closedCount, avgReadiness }
  };
}

export async function simGetIssueContext(issueKey: string): Promise<IssueContextPayload> {
  if (localRecords.length === 0) {
    await simLoadDemoData();
  }
  const safeKey = issueKey.trim() || 'QA-101';
  const matched = localRecords.find((r) => r.issueKey === safeKey) ?? null;
  const graphSnapshot = buildSimulatedGraph(safeKey);
  return {
    issueKey: safeKey,
    capa: matched ? enrich(matched) : null,
    blastRadius: analyzeBlastRadius(safeKey, graphSnapshot.nodes, graphSnapshot.edges),
    graphSnapshot,
    auditVerification: await verifyBrowserAudit(localAudit)
  };
}

export async function simLoadDemoData(): Promise<DashboardPayload> {
  localRecords = buildDemoRecords();
  localAudit = [];
  localAudit = await appendBrowserAudit(localAudit, {
    capaId: 'WORKSPACE',
    eventType: 'DEMO_SEEDED',
    actorId: 'u-system',
    actorName: 'Veritas CAPA Demo Seeder',
    timestamp: '2026-12-06T17:00:00Z',
    summary: `Initialized ${localRecords.length} simulated regulated CAPA records.`
  });
  localAudit = await appendBrowserAudit(localAudit, {
    capaId: 'CAPA-2026-104',
    eventType: 'STAGE_TRANSITION',
    actorId: 'u-elena',
    actorName: 'Dr. Elena Park',
    timestamp: '2026-12-06T17:10:00Z',
    summary: 'Closed CAPA-2026-104 with verified dual electronic signatures.',
    fromStage: 'EFFECTIVENESS',
    toStage: 'CLOSED'
  });
  localAudit = await appendBrowserAudit(localAudit, {
    capaId: 'CAPA-2026-101',
    eventType: 'SIGNATURE_RECORDED',
    actorId: 'u-priya',
    actorName: 'Priya Nair',
    timestamp: '2026-12-12T16:30:00Z',
    summary: 'Recorded QA_LEAD electronic signature for CAPA-2026-101.'
  });
  return simGetDashboard('QA-101');
}

export async function simResetData(): Promise<DashboardPayload> {
  localRecords = [];
  localAudit = [];
  return simGetDashboard();
}

export async function simCreateCapa(payload: CreateCapaPayload): Promise<EnrichedCapaRecord> {
  const title = payload.title.trim();
  if (title.length < 3) {
    throw new Error('CAPA title must be at least 3 characters.');
  }
  const existingIds = new Set(localRecords.map((r) => r.id));
  const existingKeys = new Set(localRecords.map((r) => r.issueKey));

  let idNum = nextUniqueSuffix(
    localRecords.map((r) => r.id),
    'CAPA-2026-',
    101
  );
  let id = `CAPA-2026-${idNum}`;
  while (existingIds.has(id)) {
    idNum += 1;
    id = `CAPA-2026-${idNum}`;
  }

  const requestedKey = payload.issueKey.trim();
  let issueKey = requestedKey;
  if (requestedKey) {
    if (existingKeys.has(requestedKey)) {
      throw new Error(`A CAPA record for Jira issue ${requestedKey} already exists.`);
    }
  } else {
    let keyNum = nextUniqueSuffix(
      localRecords.map((r) => r.issueKey),
      'QA-',
      101
    );
    issueKey = `QA-${keyNum}`;
    while (existingKeys.has(issueKey)) {
      keyNum += 1;
      issueKey = `QA-${keyNum}`;
    }
  }

  const ts = getSafeAuditTimestamp(localAudit);
  const rec: CapaRecord = {
    id,
    issueKey,
    title,
    stage: 'DEVIATION',
    severity: payload.severity,
    regulatoryStandard: payload.regulatoryStandard,
    affectedLotOrProcess: payload.affectedLotOrProcess.trim(),
    deviationSummary: payload.deviationSummary.trim(),
    createdById: LOCAL_ACTOR.actorId,
    createdByName: LOCAL_ACTOR.actorName,
    createdAt: ts,
    updatedAt: ts,
    linkedSops: [
      {
        id: payload.sopId.trim() || 'SOP-014',
        title: payload.sopTitle.trim() || 'SOP-014 Sterile Thermal Cycle Monitoring',
        version: '4.2',
        spaceKey: 'QMS',
        url: 'https://demo.atlassian.net/wiki/spaces/QMS/pages/14001'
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
  localRecords = [rec, ...localRecords];
  localAudit = await appendBrowserAudit(localAudit, {
    capaId: id,
    eventType: 'CAPA_CREATED',
    actorId: LOCAL_ACTOR.actorId,
    actorName: LOCAL_ACTOR.actorName,
    timestamp: ts,
    summary: `Created CAPA ${id} (${issueKey}) in DEVIATION stage.`
  });
  return enrich(rec);
}

export async function simUpdateEvidence(
  capaId: string,
  updates: EvidenceUpdatePayload
): Promise<EnrichedCapaRecord> {
  const idx = localRecords.findIndex((r) => r.id === capaId);
  const existing = idx >= 0 ? localRecords[idx] : undefined;
  if (!existing) {
    throw new Error(`CAPA ${capaId} not found.`);
  }
  if (existing.stage === 'CLOSED') {
    throw new Error('Closed CAPA records are immutable under 21 CFR Part 11.');
  }
  const ts = getSafeAuditTimestamp(localAudit);
  const nextFmea = updates.fmea
    ? {
        initial: {
          s: clampFmeaFactor(updates.fmea.initial.s),
          o: clampFmeaFactor(updates.fmea.initial.o),
          d: clampFmeaFactor(updates.fmea.initial.d)
        },
        residual: {
          s: clampFmeaFactor(updates.fmea.residual.s),
          o: clampFmeaFactor(updates.fmea.residual.o),
          d: clampFmeaFactor(updates.fmea.residual.d)
        }
      }
    : existing.fmea;

  const updated: CapaRecord = {
    ...existing,
    actions: updates.actions ?? existing.actions,
    containmentAction: updates.containmentAction ?? existing.containmentAction,
    containmentOwnerId: updates.containmentOwnerId ?? existing.containmentOwnerId,
    containmentVerifiedAt: updates.containmentVerifiedAt ?? existing.containmentVerifiedAt,
    rootCauseMethod: updates.rootCauseMethod ?? existing.rootCauseMethod,
    rootCauseStatement: updates.rootCauseStatement ?? existing.rootCauseStatement,
    effectivenessOutcome: updates.effectivenessOutcome ?? existing.effectivenessOutcome,
    effectivenessEvidence: updates.effectivenessEvidence ?? existing.effectivenessEvidence,
    fmea: nextFmea,
    updatedAt: ts
  };
  localRecords[idx] = updated;
  localAudit = await appendBrowserAudit(localAudit, {
    capaId,
    eventType: 'EVIDENCE_UPDATED',
    actorId: LOCAL_ACTOR.actorId,
    actorName: LOCAL_ACTOR.actorName,
    timestamp: ts,
    summary: `Updated compliance evidence on ${capaId}.`
  });
  return enrich(updated);
}

export async function simRecordSignature(
  capaId: string,
  role: ElectronicSignature['role'],
  meaning: string
): Promise<EnrichedCapaRecord> {
  const idx = localRecords.findIndex((r) => r.id === capaId);
  const existing = idx >= 0 ? localRecords[idx] : undefined;
  if (!existing) {
    throw new Error(`CAPA ${capaId} not found.`);
  }
  if (existing.stage === 'CLOSED') {
    throw new Error('Cannot append signatures to a closed CAPA record.');
  }
  const cleanMeaning = meaning.trim();
  if (cleanMeaning.length < 5) {
    throw new Error('Electronic signature attestation meaning must be at least 5 characters.');
  }
  const ts = getSafeAuditTimestamp(localAudit);
  const updated: CapaRecord = {
    ...existing,
    signatures: [
      ...existing.signatures,
      {
        actorId: LOCAL_ACTOR.actorId,
        actorName: LOCAL_ACTOR.actorName,
        role,
        meaning: cleanMeaning,
        signedAt: ts
      }
    ],
    updatedAt: ts
  };
  localRecords[idx] = updated;
  localAudit = await appendBrowserAudit(localAudit, {
    capaId,
    eventType: 'SIGNATURE_RECORDED',
    actorId: LOCAL_ACTOR.actorId,
    actorName: LOCAL_ACTOR.actorName,
    timestamp: ts,
    summary: `Recorded ${role} electronic signature on ${capaId}.`
  });
  return enrich(updated);
}

export async function simAdvanceStage(
  capaId: string,
  targetStage: CapaStage
): Promise<
  | { ok: true; capa: EnrichedCapaRecord; auditVerification: AuditVerificationResult }
  | { ok: false; guard: TransitionGuardResult }
> {
  const idx = localRecords.findIndex((r) => r.id === capaId);
  const existing = idx >= 0 ? localRecords[idx] : undefined;
  if (!existing) {
    throw new Error(`CAPA ${capaId} not found.`);
  }
  const ts = getSafeAuditTimestamp(localAudit);
  const res = transitionCapaStage(existing, targetStage, ts);
  if (!res.ok) {
    return res;
  }
  localRecords[idx] = res.record;
  localAudit = await appendBrowserAudit(localAudit, {
    capaId,
    eventType: 'STAGE_TRANSITION',
    actorId: LOCAL_ACTOR.actorId,
    actorName: LOCAL_ACTOR.actorName,
    timestamp: ts,
    summary: `Advanced ${capaId} from ${existing.stage} to ${targetStage}.`,
    fromStage: existing.stage,
    toStage: targetStage
  });
  return {
    ok: true,
    capa: enrich(res.record),
    auditVerification: await verifyBrowserAudit(localAudit)
  };
}

export async function simVerifyAudit(): Promise<AuditVerificationResult> {
  return verifyBrowserAudit(localAudit);
}
