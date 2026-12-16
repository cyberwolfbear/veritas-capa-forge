export type GraphNodeKind =
  | 'JIRA_ISSUE'
  | 'CONFLUENCE_SOP'
  | 'USER'
  | 'TEAM'
  | 'LOT_BATCH';

export type GraphCriticality = 'HIGH' | 'MEDIUM' | 'LOW';

export type GraphRelation =
  | 'GOVERNS_SOP'
  | 'AFFECTS_LOT'
  | 'OWNED_BY'
  | 'MEMBER_OF'
  | 'BLOCKS_RELEASE'
  | 'LINKS_TO';

export interface GraphNode {
  id: string;
  ari: string;
  kind: GraphNodeKind;
  label: string;
  ownerId?: string;
  ownerName?: string;
  status?: string;
  criticality: GraphCriticality;
  url?: string;
}

export interface GraphEdge {
  from: string;
  to: string;
  relation: GraphRelation;
}

export interface ImpactedNode {
  node: GraphNode;
  depth: number;
  path: string[];
  contribution: number;
}

export interface OwnerConcentration {
  ownerId: string;
  ownerName: string;
  ownedCount: number;
  sharePercent: number;
  isSinglePointOfFailure: boolean;
}

export interface ContainmentRecommendation {
  nodeId: string;
  nodeLabel: string;
  nodeKind: GraphNodeKind;
  baselineScore: number;
  residualScore: number;
  deltaScore: number;
  severedCount: number;
}

export interface BlastRadiusReport {
  rootId: string;
  rootLabel: string;
  score: number;
  baselineScore: number;
  residualScore: number;
  isolatedNodeIds: string[];
  ownerHhi: number;
  containmentRecommendations: ContainmentRecommendation[];
  riskTier: 'CRITICAL' | 'HIGH' | 'MODERATE' | 'LOW';
  totalReachable: number;
  impactedSops: number;
  impactedIssues: number;
  impactedLots: number;
  impactedNodes: ImpactedNode[];
  ownerConcentrations: OwnerConcentration[];
  nodes: GraphNode[];
  edges: GraphEdge[];
}

const KIND_WEIGHT: Record<GraphNodeKind, number> = {
  LOT_BATCH: 20,
  CONFLUENCE_SOP: 18,
  JIRA_ISSUE: 12,
  TEAM: 10,
  USER: 6
};

const CRITICALITY_MULTIPLIER: Record<GraphCriticality, number> = {
  HIGH: 1.4,
  MEDIUM: 1.0,
  LOW: 0.6
};

const DEPTH_DECAY = 0.72;

interface TraversalOutcome {
  impactedNodes: ImpactedNode[];
  score: number;
  riskTier: BlastRadiusReport['riskTier'];
  ownerConcentrations: OwnerConcentration[];
  ownerHhi: number;
}

function runTraversal(
  rootId: string,
  nodeMap: ReadonlyMap<string, GraphNode>,
  adjacency: ReadonlyMap<string, readonly string[]>,
  maxDepth: number,
  excludedIds: ReadonlySet<string>
): TraversalOutcome {
  const visited = new Set<string>([rootId]);
  const queue: Array<{ id: string; depth: number; path: string[] }> = [
    { id: rootId, depth: 0, path: [rootId] }
  ];
  const impactedNodes: ImpactedNode[] = [];
  let rawScore = 0;

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || current.depth >= maxDepth) {
      continue;
    }
    const neighbors = adjacency.get(current.id) ?? [];
    for (const nextId of neighbors) {
      if (visited.has(nextId) || excludedIds.has(nextId)) {
        continue;
      }
      visited.add(nextId);
      const nextNode = nodeMap.get(nextId);
      if (!nextNode) {
        continue;
      }
      const nextDepth = current.depth + 1;
      const nextPath = [...current.path, nextId];
      const contribution = Number(
        (
          KIND_WEIGHT[nextNode.kind] *
          CRITICALITY_MULTIPLIER[nextNode.criticality] *
          Math.pow(DEPTH_DECAY, nextDepth - 1)
        ).toFixed(2)
      );
      rawScore += contribution;
      impactedNodes.push({
        node: nextNode,
        depth: nextDepth,
        path: nextPath,
        contribution
      });
      queue.push({ id: nextId, depth: nextDepth, path: nextPath });
    }
  }

  impactedNodes.sort(
    (a, b) =>
      b.contribution - a.contribution ||
      a.depth - b.depth ||
      a.node.id.localeCompare(b.node.id)
  );

  const ownerCounts = new Map<string, { name: string; count: number }>();
  let ownedArtifactsTotal = 0;
  for (const item of impactedNodes) {
    if (
      (item.node.kind === 'CONFLUENCE_SOP' || item.node.kind === 'JIRA_ISSUE') &&
      item.node.ownerId
    ) {
      ownedArtifactsTotal += 1;
      const existing = ownerCounts.get(item.node.ownerId);
      if (existing) {
        existing.count += 1;
      } else {
        ownerCounts.set(item.node.ownerId, {
          name: item.node.ownerName ?? item.node.ownerId,
          count: 1
        });
      }
    }
  }

  const ownerConcentrations: OwnerConcentration[] = [];
  let hhiAccumulator = 0;
  for (const [ownerId, info] of ownerCounts.entries()) {
    const exactShare = ownedArtifactsTotal > 0 ? (info.count / ownedArtifactsTotal) * 100 : 0;
    hhiAccumulator += exactShare * exactShare;
    const sharePercent = Math.round(exactShare);
    ownerConcentrations.push({
      ownerId,
      ownerName: info.name,
      ownedCount: info.count,
      sharePercent,
      isSinglePointOfFailure: ownedArtifactsTotal >= 2 && sharePercent >= 50
    });
  }
  ownerConcentrations.sort(
    (a, b) =>
      b.sharePercent - a.sharePercent ||
      b.ownedCount - a.ownedCount ||
      a.ownerId.localeCompare(b.ownerId)
  );

  const ownerHhi = Math.min(10000, Math.round(hhiAccumulator));
  const score = Math.min(100, Math.round(rawScore));
  const riskTier: BlastRadiusReport['riskTier'] =
    score >= 75 ? 'CRITICAL' : score >= 50 ? 'HIGH' : score >= 25 ? 'MODERATE' : 'LOW';

  return {
    impactedNodes,
    score,
    riskTier,
    ownerConcentrations,
    ownerHhi
  };
}

export function analyzeBlastRadius(
  rootId: string,
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  maxDepth = 4,
  isolatedNodeIds?: readonly string[]
): BlastRadiusReport {
  const nodeMap = new Map<string, GraphNode>();
  for (const n of nodes) {
    nodeMap.set(n.id, n);
  }

  const root = nodeMap.get(rootId);
  if (!root) {
    return {
      rootId,
      rootLabel: rootId,
      score: 0,
      baselineScore: 0,
      residualScore: 0,
      isolatedNodeIds: [],
      ownerHhi: 0,
      containmentRecommendations: [],
      riskTier: 'LOW',
      totalReachable: 0,
      impactedSops: 0,
      impactedIssues: 0,
      impactedLots: 0,
      impactedNodes: [],
      ownerConcentrations: [],
      nodes: [...nodes],
      edges: [...edges]
    };
  }

  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    if (!nodeMap.has(edge.from) || !nodeMap.has(edge.to)) {
      continue;
    }
    const list = adjacency.get(edge.from);
    if (list) {
      list.push(edge.to);
    } else {
      adjacency.set(edge.from, [edge.to]);
    }
  }

  const emptyExcluded = new Set<string>();
  const baseline = runTraversal(rootId, nodeMap, adjacency, maxDepth, emptyExcluded);

  const isolatedSet = new Set<string>();
  if (isolatedNodeIds) {
    for (const id of isolatedNodeIds) {
      if (id !== rootId && nodeMap.has(id)) {
        isolatedSet.add(id);
      }
    }
  }

  const current =
    isolatedSet.size === 0
      ? baseline
      : runTraversal(rootId, nodeMap, adjacency, maxDepth, isolatedSet);

  const recommendations: ContainmentRecommendation[] = [];
  for (const candidate of baseline.impactedNodes) {
    const withoutNode = runTraversal(
      rootId,
      nodeMap,
      adjacency,
      maxDepth,
      new Set<string>([candidate.node.id])
    );
    const deltaScore = baseline.score - withoutNode.score;
    const severedCount = baseline.impactedNodes.length - withoutNode.impactedNodes.length;
    if (deltaScore > 0 || severedCount > 0) {
      recommendations.push({
        nodeId: candidate.node.id,
        nodeLabel: candidate.node.label,
        nodeKind: candidate.node.kind,
        baselineScore: baseline.score,
        residualScore: withoutNode.score,
        deltaScore,
        severedCount
      });
    }
  }

  recommendations.sort(
    (a, b) =>
      b.deltaScore - a.deltaScore ||
      b.severedCount - a.severedCount ||
      a.nodeId.localeCompare(b.nodeId)
  );

  const impactedSops = current.impactedNodes.filter((i) => i.node.kind === 'CONFLUENCE_SOP').length;
  const impactedIssues = current.impactedNodes.filter((i) => i.node.kind === 'JIRA_ISSUE').length;
  const impactedLots = current.impactedNodes.filter((i) => i.node.kind === 'LOT_BATCH').length;

  return {
    rootId,
    rootLabel: root.label,
    score: current.score,
    baselineScore: baseline.score,
    residualScore: current.score,
    isolatedNodeIds: Array.from(isolatedSet).sort(),
    ownerHhi: current.ownerHhi,
    containmentRecommendations: recommendations.slice(0, 3),
    riskTier: current.riskTier,
    totalReachable: current.impactedNodes.length,
    impactedSops,
    impactedIssues,
    impactedLots,
    impactedNodes: current.impactedNodes,
    ownerConcentrations: current.ownerConcentrations,
    nodes: [...nodes],
    edges: [...edges]
  };
}
