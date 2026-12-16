import { appendAuditEvent } from '../domain/auditChain';
import type { AuditLedgerEntry, CapaRecord } from '../domain/types';
import type { GraphEdge, GraphNode } from '../domain/blastRadius';
import type {
  ActorIdentity,
  CapaPlatformAdapter,
  TeamworkGraphSnapshot,
  WorkspaceState
} from './contracts';

export function createDemoRecords(): CapaRecord[] {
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

export function createDemoAuditChain(records: readonly CapaRecord[]): AuditLedgerEntry[] {
  let chain: AuditLedgerEntry[] = [];
  chain = appendAuditEvent(chain, {
    capaId: 'WORKSPACE',
    eventType: 'DEMO_SEEDED',
    actorId: 'u-system',
    actorName: 'Veritas CAPA Demo Seeder',
    timestamp: '2026-12-06T17:00:00Z',
    summary: `Initialized ${records.length} simulated regulated CAPA records for judge verification.`
  });
  chain = appendAuditEvent(chain, {
    capaId: 'CAPA-2026-104',
    eventType: 'STAGE_TRANSITION',
    actorId: 'u-elena',
    actorName: 'Dr. Elena Park',
    timestamp: '2026-12-06T17:10:00Z',
    summary: 'Closed CAPA-2026-104 with verified dual electronic signatures.',
    fromStage: 'EFFECTIVENESS',
    toStage: 'CLOSED'
  });
  chain = appendAuditEvent(chain, {
    capaId: 'CAPA-2026-101',
    eventType: 'SIGNATURE_RECORDED',
    actorId: 'u-priya',
    actorName: 'Priya Nair',
    timestamp: '2026-12-12T16:30:00Z',
    summary: 'Recorded QA_LEAD electronic signature for CAPA-2026-101.'
  });
  return chain;
}

export function createSimulatedTeamworkGraph(focusIssueKey = 'QA-101'): TeamworkGraphSnapshot {
  const nodes: GraphNode[] = [
    {
      id: 'QA-101',
      ari: 'ari:cloud:jira::issue/QA-101',
      kind: 'JIRA_ISSUE',
      label: 'QA-101 Sterile Fill-Line Excursion',
      ownerId: 'u-priya',
      ownerName: 'Priya Nair',
      status: 'EFFECTIVENESS',
      criticality: 'HIGH'
    },
    {
      id: 'QA-102',
      ari: 'ari:cloud:jira::issue/QA-102',
      kind: 'JIRA_ISSUE',
      label: 'QA-102 Plasma Coating Variance',
      ownerId: 'u-marcus',
      ownerName: 'Marcus Tan',
      status: 'CAPA_PLAN',
      criticality: 'MEDIUM'
    },
    {
      id: 'QA-103',
      ari: 'ari:cloud:jira::issue/QA-103',
      kind: 'JIRA_ISSUE',
      label: 'QA-103 ISO-7 Cleanroom Pressure Drop',
      ownerId: 'u-priya',
      ownerName: 'Priya Nair',
      status: 'DEVIATION',
      criticality: 'HIGH'
    },
    {
      id: 'SOP-014',
      ari: 'ari:cloud:confluence::page/14001',
      kind: 'CONFLUENCE_SOP',
      label: 'SOP-014 Sterile Thermal Cycle Monitoring (v4.2)',
      ownerId: 'u-priya',
      ownerName: 'Priya Nair',
      status: 'APPROVED',
      criticality: 'HIGH'
    },
    {
      id: 'SOP-029',
      ari: 'ari:cloud:confluence::page/29004',
      kind: 'CONFLUENCE_SOP',
      label: 'SOP-029 Thermocouple Calibration Control (v2.8)',
      ownerId: 'u-priya',
      ownerName: 'Priya Nair',
      status: 'REVIEW_DUE',
      criticality: 'HIGH'
    },
    {
      id: 'SOP-041',
      ari: 'ari:cloud:confluence::page/41002',
      kind: 'CONFLUENCE_SOP',
      label: 'SOP-041 Plasma Spray Surface Prep (v3.1)',
      ownerId: 'u-marcus',
      ownerName: 'Marcus Tan',
      status: 'APPROVED',
      criticality: 'MEDIUM'
    },
    {
      id: 'LOT-44B',
      ari: 'ari:cloud:veritas::lot/LOT-44B',
      kind: 'LOT_BATCH',
      label: 'LOT-44B Sterile Vial Batch (1,840 units)',
      status: 'QUARANTINED',
      criticality: 'HIGH'
    },
    {
      id: 'LOT-88C',
      ari: 'ari:cloud:veritas::lot/LOT-88C',
      kind: 'LOT_BATCH',
      label: 'LOT-88C Orthopedic Stem Batch (240 units)',
      status: 'HOLD',
      criticality: 'HIGH'
    },
    {
      id: 'TEAM-STERILE-QA',
      ari: 'ari:cloud:identity::team/sterile-qa',
      kind: 'TEAM',
      label: 'Sterile Manufacturing QA Team',
      criticality: 'HIGH'
    },
    {
      id: 'u-priya',
      ari: 'ari:cloud:identity::user/u-priya',
      kind: 'USER',
      label: 'Priya Nair (QA Lead)',
      criticality: 'HIGH'
    }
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

  const hasFocus = nodes.some((n) => n.id === focusIssueKey);
  if (!hasFocus && focusIssueKey.trim().length > 0) {
    nodes.unshift({
      id: focusIssueKey,
      ari: `ari:cloud:jira::issue/${focusIssueKey}`,
      kind: 'JIRA_ISSUE',
      label: `${focusIssueKey} Simulated Deviation`,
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

export function createSimulatorAdapter(options?: {
  simulateDegradedGraph?: boolean;
  actor?: ActorIdentity;
}): CapaPlatformAdapter {
  let state: WorkspaceState = {
    records: [],
    auditChain: [],
    simulated: true,
    lastUpdatedAt: new Date().toISOString()
  };

  const actor: ActorIdentity = options?.actor ?? {
    actorId: 'u-reviewer',
    actorName: 'Dr. Amir Rahman (Independent QA)',
    userAri: 'ari:cloud:identity::user/u-reviewer'
  };

  return {
    mode: 'SIMULATOR',

    async loadState(): Promise<WorkspaceState> {
      return structuredClone(state);
    },

    async saveState(next: WorkspaceState): Promise<void> {
      state = structuredClone(next);
    },

    async getCurrentActor(): Promise<ActorIdentity> {
      return { ...actor };
    },

    async queryTeamworkGraph(
      _userAri: string,
      focusIssueKey?: string
    ): Promise<TeamworkGraphSnapshot> {
      if (options?.simulateDegradedGraph) {
        return {
          available: false,
          simulated: true,
          source: 'DEGRADED_FALLBACK',
          degradedReason:
            'Simulated missing Organization Admin Teamwork Graph scopes. CAPA FSM and audit ledger remain operational.',
          nodes: [],
          edges: [],
          queriedAt: new Date().toISOString()
        };
      }
      return createSimulatedTeamworkGraph(focusIssueKey ?? 'QA-101');
    }
  };
}
