import type {
  CapaActionItem,
  CapaRecord,
  CapaStage,
  ElectronicSignature,
  RegulatoryCheckItem,
  RegulatoryReadinessReport,
  RootCauseMethod,
  TransitionGuardResult
} from './types';

export const CAPA_STAGE_ORDER: readonly CapaStage[] = [
  'DEVIATION',
  'CONTAINMENT',
  'ROOT_CAUSE',
  'CAPA_PLAN',
  'EFFECTIVENESS',
  'CLOSED'
];

const ALLOWED_TRANSITIONS: Record<CapaStage, readonly CapaStage[]> = {
  DEVIATION: ['CONTAINMENT'],
  CONTAINMENT: ['ROOT_CAUSE'],
  ROOT_CAUSE: ['CAPA_PLAN'],
  CAPA_PLAN: ['EFFECTIVENESS'],
  EFFECTIVENESS: ['CLOSED', 'CAPA_PLAN'],
  CLOSED: []
};

const VALID_ROOT_CAUSE_METHODS: ReadonlySet<string> = new Set<RootCauseMethod>([
  'FIVE_WHY',
  'FISHBONE',
  'FMEA',
  'FAULT_TREE'
]);

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/;

function hasText(value: string, minLen = 1): boolean {
  return value.trim().length >= minLen;
}

function normalizeActorId(actorId: string): string {
  return actorId.trim().toLowerCase();
}

export function isValidIsoDate(value: string): boolean {
  const trimmed = value.trim();
  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function isValidIsoTimestamp(value: string): boolean {
  const trimmed = value.trim();
  const match = ISO_TIMESTAMP_RE.exec(trimmed);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return false;
  }
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarDate.getUTCFullYear() !== year ||
    calendarDate.getUTCMonth() !== month - 1 ||
    calendarDate.getUTCDate() !== day
  ) {
    return false;
  }
  return Number.isFinite(Date.parse(trimmed));
}

function isValidSignature(sig: ElectronicSignature): boolean {
  return (
    hasText(sig.actorId, 1) &&
    hasText(sig.actorName, 2) &&
    hasText(sig.meaning, 5) &&
    isValidIsoTimestamp(sig.signedAt)
  );
}

function hasValidQaAndIndependentSignatures(record: CapaRecord): {
  hasQaLead: boolean;
  hasIndependentReviewer: boolean;
} {
  const creatorKey = normalizeActorId(record.createdById);
  const validQaLeads = record.signatures.filter(
    (s) => s.role === 'QA_LEAD' && isValidSignature(s)
  );
  const validReviewers = record.signatures.filter(
    (s) =>
      s.role === 'INDEPENDENT_REVIEWER' &&
      isValidSignature(s) &&
      normalizeActorId(s.actorId) !== creatorKey
  );

  const hasQaLead = validQaLeads.length > 0;
  let hasIndependentReviewer = false;

  if (hasQaLead) {
    hasIndependentReviewer = validQaLeads.some((qa) => {
      const qaKey = normalizeActorId(qa.actorId);
      return validReviewers.some((rev) => normalizeActorId(rev.actorId) !== qaKey);
    });
  } else {
    hasIndependentReviewer = validReviewers.length > 0;
  }

  return { hasQaLead, hasIndependentReviewer };
}

function isActionComplete(action: CapaActionItem): boolean {
  return (
    hasText(action.description, 10) &&
    hasText(action.ownerId, 2) &&
    hasText(action.ownerName, 2) &&
    isValidIsoDate(action.dueDate) &&
    action.completed
  );
}

function isDeviationValid(record: CapaRecord): boolean {
  return hasText(record.deviationSummary, 15) && hasText(record.affectedLotOrProcess, 3);
}

function isContainmentValid(record: CapaRecord): boolean {
  return (
    hasText(record.containmentAction, 10) &&
    hasText(record.containmentOwnerId, 2) &&
    isValidIsoTimestamp(record.containmentVerifiedAt)
  );
}

function isRootCauseValid(record: CapaRecord): boolean {
  return (
    VALID_ROOT_CAUSE_METHODS.has(record.rootCauseMethod) &&
    hasText(record.rootCauseStatement, 20)
  );
}

function isCapaPlanComplete(record: CapaRecord): boolean {
  const hasCorrective = record.actions.some((a) => a.kind === 'CORRECTIVE');
  const hasPreventive = record.actions.some((a) => a.kind === 'PREVENTIVE');
  return (
    hasCorrective &&
    hasPreventive &&
    record.actions.length > 0 &&
    record.actions.every((a) => isActionComplete(a))
  );
}

function isEffectivenessValid(record: CapaRecord): boolean {
  return (
    record.effectivenessOutcome === 'EFFECTIVE' &&
    hasText(record.effectivenessEvidence, 15)
  );
}

export function getAllowedNextStages(stage: CapaStage): readonly CapaStage[] {
  return ALLOWED_TRANSITIONS[stage];
}

export function evaluateTransition(
  record: CapaRecord,
  targetStage: CapaStage
): TransitionGuardResult {
  const allowedTargets = ALLOWED_TRANSITIONS[record.stage];
  if (!allowedTargets.includes(targetStage)) {
    return {
      allowed: false,
      fromStage: record.stage,
      toStage: targetStage,
      missingRequirements: [
        `Transition ${record.stage} -> ${targetStage} is not permitted by the CAPA state machine.`
      ],
      violatedClauses: ['ISO 13485:8.5.2']
    };
  }

  const missingRequirements: string[] = [];
  const violatedClauses: string[] = [];

  if (record.stage === 'DEVIATION' && targetStage === 'CONTAINMENT') {
    if (!hasText(record.deviationSummary, 15)) {
      missingRequirements.push('Deviation summary must be at least 15 characters.');
      violatedClauses.push('ISO 13485:8.3');
    }
    if (!hasText(record.affectedLotOrProcess, 3)) {
      missingRequirements.push('Affected lot, batch, or process identifier is required.');
      violatedClauses.push('ISO 13485:7.5.9');
    }
    if (record.linkedSops.length === 0) {
      missingRequirements.push('At least one controlled Confluence SOP must be linked.');
      violatedClauses.push('ISO 13485:4.2.4');
    }
  }

  if (record.stage === 'CONTAINMENT' && targetStage === 'ROOT_CAUSE') {
    if (!hasText(record.containmentAction, 10)) {
      missingRequirements.push('Immediate containment action description (>=10 chars) is required.');
      violatedClauses.push('ISO 13485:8.3.1');
    }
    if (!hasText(record.containmentOwnerId, 2)) {
      missingRequirements.push('Containment owner must be assigned.');
      violatedClauses.push('ISO 13485:5.5.1');
    }
    if (!isValidIsoTimestamp(record.containmentVerifiedAt)) {
      missingRequirements.push('Valid ISO-8601 containment verification timestamp is required.');
      violatedClauses.push('21 CFR 11.10(e)');
    }
  }

  if (record.stage === 'ROOT_CAUSE' && targetStage === 'CAPA_PLAN') {
    if (!VALID_ROOT_CAUSE_METHODS.has(record.rootCauseMethod)) {
      missingRequirements.push(
        'Root cause methodology must be one of FIVE_WHY, FISHBONE, FMEA, or FAULT_TREE.'
      );
      violatedClauses.push('ISO 13485:8.5.2(b)');
    }
    if (!hasText(record.rootCauseStatement, 20)) {
      missingRequirements.push('Documented root cause statement (>=20 chars) is required.');
      violatedClauses.push('ISO 13485:8.5.2(b)');
    }
  }

  if (record.stage === 'CAPA_PLAN' && targetStage === 'EFFECTIVENESS') {
    const corrective = record.actions.filter((a) => a.kind === 'CORRECTIVE');
    const preventive = record.actions.filter((a) => a.kind === 'PREVENTIVE');
    if (corrective.length === 0) {
      missingRequirements.push('At least one Corrective Action is required.');
      violatedClauses.push('ISO 13485:8.5.2(c)');
    }
    if (preventive.length === 0) {
      missingRequirements.push('At least one Preventive Action is required.');
      violatedClauses.push('ISO 13485:8.5.3');
    }
    const incomplete = record.actions.filter((a) => !isActionComplete(a));
    if (incomplete.length > 0) {
      missingRequirements.push(
        `All CAPA actions must have description (>=10 chars), owner, valid ISO due date, and completed status (${incomplete.length} remaining).`
      );
      violatedClauses.push('ISO 13485:8.5.2(d)');
    }
  }

  if (record.stage === 'EFFECTIVENESS' && targetStage === 'CAPA_PLAN') {
    if (record.effectivenessOutcome !== 'INEFFECTIVE') {
      missingRequirements.push(
        'Reopening CAPA_PLAN from EFFECTIVENESS requires outcome to be marked INEFFECTIVE.'
      );
      violatedClauses.push('ISO 13485:8.5.2(f)');
    }
  }

  if (record.stage === 'EFFECTIVENESS' && targetStage === 'CLOSED') {
    const readiness = evaluateRegulatoryReadiness(record);
    for (const check of readiness.checks) {
      if (!check.satisfied) {
        missingRequirements.push(`${check.label}: ${check.detail}`);
        violatedClauses.push(check.clause);
      }
    }
  }

  return {
    allowed: missingRequirements.length === 0,
    fromStage: record.stage,
    toStage: targetStage,
    missingRequirements,
    violatedClauses: [...new Set(violatedClauses)]
  };
}

export function transitionCapaStage(
  record: CapaRecord,
  targetStage: CapaStage,
  updatedAt: string
): { ok: true; record: CapaRecord } | { ok: false; guard: TransitionGuardResult } {
  if (!isValidIsoTimestamp(updatedAt)) {
    return {
      ok: false,
      guard: {
        allowed: false,
        fromStage: record.stage,
        toStage: targetStage,
        missingRequirements: ['Transition timestamp must be a valid ISO-8601 timestamp.'],
        violatedClauses: ['21 CFR 11.10(e)']
      }
    };
  }
  const guard = evaluateTransition(record, targetStage);
  if (!guard.allowed) {
    return { ok: false, guard };
  }
  return {
    ok: true,
    record: {
      ...record,
      stage: targetStage,
      updatedAt
    }
  };
}

export function evaluateRegulatoryReadiness(record: CapaRecord): RegulatoryReadinessReport {
  const sigs = hasValidQaAndIndependentSignatures(record);

  const checks: RegulatoryCheckItem[] = [
    {
      clause: 'ISO 13485:8.3',
      label: 'Deviation & Lot Traceability',
      satisfied: isDeviationValid(record),
      detail: 'Deviation description (>=15 chars) and affected lot/process recorded.'
    },
    {
      clause: 'ISO 13485:4.2.4',
      label: 'Controlled SOP Linkage',
      satisfied: record.linkedSops.length > 0,
      detail: 'At least one controlled Confluence SOP linked for blast-radius control.'
    },
    {
      clause: 'ISO 13485:8.3.1',
      label: 'Verified Containment',
      satisfied: isContainmentValid(record),
      detail: 'Containment action (>=10 chars), owner, and valid ISO verification timestamp logged.'
    },
    {
      clause: 'ISO 13485:8.5.2(b)',
      label: 'Root Cause Determination',
      satisfied: isRootCauseValid(record),
      detail: 'Valid methodology and root cause statement (>=20 chars) completed.'
    },
    {
      clause: 'ISO 13485:8.5.2/8.5.3',
      label: 'Corrective & Preventive Actions Complete',
      satisfied: isCapaPlanComplete(record),
      detail: 'Both corrective and preventive actions defined with descriptions, owners, valid ISO due dates, and completed.'
    },
    {
      clause: 'ISO 13485:8.5.2(f)',
      label: 'Effectiveness Verification',
      satisfied: isEffectivenessValid(record),
      detail: 'Objective evidence (>=15 chars) confirms CAPA outcome is EFFECTIVE.'
    },
    {
      clause: '21 CFR 11.50(a)',
      label: 'QA Lead Electronic Signature',
      satisfied: sigs.hasQaLead,
      detail: 'QA Lead signature with identity, valid ISO timestamp, and attestation meaning recorded.'
    },
    {
      clause: '21 CFR 11.10(g)',
      label: 'Independent Separation-of-Duties Review',
      satisfied: sigs.hasIndependentReviewer,
      detail: 'Independent reviewer with distinct normalized actor ID from creator and QA Lead signed off.'
    }
  ];

  const satisfiedCount = checks.filter((c) => c.satisfied).length;
  const score = Math.round((satisfiedCount / checks.length) * 100);

  return {
    score,
    readyForAuditClosure: satisfiedCount === checks.length,
    checks
  };
}
