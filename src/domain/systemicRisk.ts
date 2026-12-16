import type { CapaFmeaAssessment, CapaRecord, FmeaRating } from './types';

export type FmeaRiskBand = 'UNACCEPTABLE' | 'ALARP' | 'ACCEPTABLE';

export interface FmeaEvaluation {
  initialRpn: number;
  initialBand: FmeaRiskBand;
  residualRpn: number;
  residualBand: FmeaRiskBand;
  reductionPercent: number;
}

export interface SystemicCluster {
  artifactKey: string;
  artifactKind: 'SOP' | 'LOT' | 'OWNER';
  artifactLabel: string;
  capaIds: string[];
  issueKeys: string[];
  openHighSeverityCount: number;
  totalCount: number;
  maxJaccardPercent: number;
  riskLevel: 'CRITICAL' | 'HIGH' | 'ELEVATED';
}

export interface PairwiseCapaOverlap {
  capaA: string;
  capaB: string;
  sharedArtifacts: string[];
  jaccardPercent: number;
}

export interface SystemicRiskReport {
  clusters: SystemicCluster[];
  overlaps: PairwiseCapaOverlap[];
}

export function clampFmeaFactor(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  return Math.max(1, Math.min(10, Math.round(value)));
}

export function classifyRpnBand(rpn: number): FmeaRiskBand {
  if (rpn >= 200) {
    return 'UNACCEPTABLE';
  }
  if (rpn >= 80) {
    return 'ALARP';
  }
  return 'ACCEPTABLE';
}

export function computeRpn(rating: FmeaRating): { rpn: number; band: FmeaRiskBand } {
  const s = clampFmeaFactor(rating.s);
  const o = clampFmeaFactor(rating.o);
  const d = clampFmeaFactor(rating.d);
  const rpn = s * o * d;
  return { rpn, band: classifyRpnBand(rpn) };
}

export function evaluateFmea(fmea: CapaFmeaAssessment): FmeaEvaluation {
  const initial = computeRpn(fmea.initial);
  const residual = computeRpn(fmea.residual);
  const reductionPercent =
    initial.rpn > 0 ? Math.round(((initial.rpn - residual.rpn) / initial.rpn) * 100) : 0;
  return {
    initialRpn: initial.rpn,
    initialBand: initial.band,
    residualRpn: residual.rpn,
    residualBand: residual.band,
    reductionPercent
  };
}

interface ArtifactEntry {
  key: string;
  kind: 'SOP' | 'LOT' | 'OWNER';
  label: string;
}

function extractArtifacts(record: CapaRecord): ArtifactEntry[] {
  const seen = new Map<string, ArtifactEntry>();

  for (const sop of record.linkedSops) {
    const id = sop.id.trim().toUpperCase();
    if (!id) {
      continue;
    }
    const key = `SOP:${id}`;
    if (!seen.has(key)) {
      seen.set(key, {
        key,
        kind: 'SOP',
        label: sop.title.trim() ? `${id} · ${sop.title.trim()}` : id
      });
    }
  }

  const lotRaw = record.affectedLotOrProcess.split('/')[0]?.trim() ?? '';
  if (lotRaw.length >= 2) {
    const key = `LOT:${lotRaw.toUpperCase()}`;
    if (!seen.has(key)) {
      seen.set(key, {
        key,
        kind: 'LOT',
        label: lotRaw
      });
    }
  }

  const creatorId = record.createdById.trim().toLowerCase();
  if (creatorId.length >= 2) {
    const key = `OWNER:${creatorId}`;
    if (!seen.has(key)) {
      seen.set(key, {
        key,
        kind: 'OWNER',
        label: record.createdByName.trim() || creatorId
      });
    }
  }

  const containmentOwner = record.containmentOwnerId.trim().toLowerCase();
  if (containmentOwner.length >= 2) {
    const key = `OWNER:${containmentOwner}`;
    if (!seen.has(key)) {
      seen.set(key, {
        key,
        kind: 'OWNER',
        label: containmentOwner
      });
    }
  }

  return Array.from(seen.values());
}

function computeJaccardPercent(setA: ReadonlySet<string>, setB: ReadonlySet<string>): number {
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) {
      intersection += 1;
    }
  }
  const union = setA.size + setB.size - intersection;
  if (union === 0) {
    return 0;
  }
  return Math.round((intersection / union) * 100);
}

export function analyzeSystemicRecurrence(records: readonly CapaRecord[]): SystemicRiskReport {
  const capaArtifacts = new Map<string, Set<string>>();
  const incidence = new Map<
    string,
    { entry: ArtifactEntry; records: CapaRecord[] }
  >();

  for (const record of records) {
    const artifacts = extractArtifacts(record);
    const keySet = new Set<string>();
    for (const artifact of artifacts) {
      keySet.add(artifact.key);
      const bucket = incidence.get(artifact.key);
      if (bucket) {
        bucket.records.push(record);
      } else {
        incidence.set(artifact.key, { entry: artifact, records: [record] });
      }
    }
    capaArtifacts.set(record.id, keySet);
  }

  const overlaps: PairwiseCapaOverlap[] = [];
  for (let i = 0; i < records.length; i += 1) {
    const recA = records[i];
    if (!recA) {
      continue;
    }
    const setA = capaArtifacts.get(recA.id);
    if (!setA) {
      continue;
    }
    for (let j = i + 1; j < records.length; j += 1) {
      const recB = records[j];
      if (!recB) {
        continue;
      }
      const setB = capaArtifacts.get(recB.id);
      if (!setB) {
        continue;
      }
      const shared: string[] = [];
      for (const k of setA) {
        if (setB.has(k)) {
          shared.push(k);
        }
      }
      if (shared.length > 0) {
        shared.sort();
        overlaps.push({
          capaA: recA.id,
          capaB: recB.id,
          sharedArtifacts: shared,
          jaccardPercent: computeJaccardPercent(setA, setB)
        });
      }
    }
  }

  overlaps.sort(
    (a, b) =>
      b.jaccardPercent - a.jaccardPercent ||
      a.capaA.localeCompare(b.capaA) ||
      a.capaB.localeCompare(b.capaB)
  );

  const clusters: SystemicCluster[] = [];
  for (const { entry, records: linked } of incidence.values()) {
    if (linked.length < 2) {
      continue;
    }
    const openHighSeverity = linked.filter(
      (r) => r.stage !== 'CLOSED' && (r.severity === 'CRITICAL' || r.severity === 'MAJOR')
    );
    if (openHighSeverity.length === 0) {
      continue;
    }

    let maxJaccardPercent = 0;
    for (let i = 0; i < linked.length; i += 1) {
      const recA = linked[i];
      if (!recA) {
        continue;
      }
      const setA = capaArtifacts.get(recA.id);
      if (!setA) {
        continue;
      }
      for (let j = i + 1; j < linked.length; j += 1) {
        const recB = linked[j];
        if (!recB) {
          continue;
        }
        const setB = capaArtifacts.get(recB.id);
        if (!setB) {
          continue;
        }
        const jaccard = computeJaccardPercent(setA, setB);
        if (jaccard > maxJaccardPercent) {
          maxJaccardPercent = jaccard;
        }
      }
    }

    const hasCriticalOpen = openHighSeverity.some((r) => r.severity === 'CRITICAL');
    const riskLevel: SystemicCluster['riskLevel'] =
      hasCriticalOpen && openHighSeverity.length >= 2
        ? 'CRITICAL'
        : hasCriticalOpen
          ? 'HIGH'
          : 'ELEVATED';

    clusters.push({
      artifactKey: entry.key,
      artifactKind: entry.kind,
      artifactLabel: entry.label,
      capaIds: linked.map((r) => r.id),
      issueKeys: linked.map((r) => r.issueKey),
      openHighSeverityCount: openHighSeverity.length,
      totalCount: linked.length,
      maxJaccardPercent,
      riskLevel
    });
  }

  clusters.sort(
    (a, b) =>
      b.openHighSeverityCount - a.openHighSeverityCount ||
      b.totalCount - a.totalCount ||
      b.maxJaccardPercent - a.maxJaccardPercent ||
      a.artifactKey.localeCompare(b.artifactKey)
  );

  return { clusters, overlaps };
}
