import { useEffect, useMemo, useState } from 'react';
import { analyzeBlastRadius } from '../../../../src/domain/blastRadius';
import type {
  BlastRadiusReport,
  GraphEdge,
  GraphNode,
  TeamworkGraphSnapshot
} from '../types';

interface BlastRadiusGraphProps {
  report: BlastRadiusReport;
  snapshot: TeamworkGraphSnapshot;
  compact?: boolean;
}

interface PositionedNode {
  node: GraphNode;
  x: number;
  y: number;
  depth: number;
}

const KIND_BADGE: Record<GraphNode['kind'], string> = {
  JIRA_ISSUE: 'JIRA',
  CONFLUENCE_SOP: 'SOP',
  LOT_BATCH: 'LOT',
  TEAM: 'TEAM',
  USER: 'OWNER'
};

const RELATION_LABEL: Record<GraphEdge['relation'], string> = {
  GOVERNS_SOP: 'GOVERNS',
  AFFECTS_LOT: 'AFFECTS',
  OWNED_BY: 'OWNED BY',
  MEMBER_OF: 'MEMBER',
  BLOCKS_RELEASE: 'BLOCKS',
  LINKS_TO: 'LINKS'
};

export function BlastRadiusGraph({ report, snapshot, compact = false }: BlastRadiusGraphProps) {
  const [selectedId, setSelectedId] = useState<string>(report.rootId);
  const [isolatedIds, setIsolatedIds] = useState<string[]>([]);

  useEffect(() => {
    setSelectedId(report.rootId);
    setIsolatedIds([]);
  }, [report.rootId]);

  const simulatedReport = useMemo(() => {
    if (isolatedIds.length === 0) {
      return report;
    }
    return analyzeBlastRadius(report.rootId, report.nodes, report.edges, 4, isolatedIds);
  }, [report, isolatedIds]);

  const layout = useMemo(() => {
    const depthMap = new Map<string, number>();
    depthMap.set(report.rootId, 0);
    for (const item of report.impactedNodes) {
      depthMap.set(item.node.id, item.depth);
    }

    const visibleNodes = report.nodes.filter((n) => depthMap.has(n.id));
    const columns = new Map<number, GraphNode[]>();
    for (const n of visibleNodes) {
      const d = depthMap.get(n.id) ?? 0;
      const col = columns.get(d);
      if (col) {
        col.push(n);
      } else {
        columns.set(d, [n]);
      }
    }

    const maxDepth = Math.max(1, ...Array.from(columns.keys()));
    const width = compact ? 460 : 720;
    const height = compact ? 290 : 320;
    const padX = compact ? 64 : 88;
    const padY = compact ? 30 : 38;
    const stepX = (width - padX * 2) / Math.max(1, maxDepth);

    const positioned = new Map<string, PositionedNode>();
    for (const [depth, colNodes] of columns.entries()) {
      const stepY = (height - padY * 2) / Math.max(1, colNodes.length);
      colNodes.forEach((node, idx) => {
        positioned.set(node.id, {
          node,
          x: padX + depth * stepX,
          y: colNodes.length === 1 ? height / 2 : padY + stepY * idx + stepY / 2 - 4,
          depth
        });
      });
    }

    const visibleEdges = report.edges.filter(
      (e) => positioned.has(e.from) && positioned.has(e.to)
    );

    return { width, height, positioned, visibleEdges };
  }, [report, compact]);

  const isolatedSet = useMemo(() => new Set(isolatedIds), [isolatedIds]);

  const reachableIds = useMemo(() => {
    const set = new Set<string>([report.rootId]);
    for (const item of simulatedReport.impactedNodes) {
      set.add(item.node.id);
    }
    return set;
  }, [report.rootId, simulatedReport.impactedNodes]);

  const highlightPath = useMemo(() => {
    const nodeSet = new Set<string>([report.rootId]);
    const edgeSet = new Set<string>();
    const activeImpact =
      simulatedReport.impactedNodes.find((i) => i.node.id === selectedId) ??
      report.impactedNodes.find((i) => i.node.id === selectedId);
    if (activeImpact) {
      for (let i = 0; i < activeImpact.path.length; i += 1) {
        const current = activeImpact.path[i];
        const next = activeImpact.path[i + 1];
        if (current) {
          nodeSet.add(current);
        }
        if (current && next) {
          edgeSet.add(`${current}->${next}`);
        }
      }
    }
    return { nodeSet, edgeSet };
  }, [report.rootId, report.impactedNodes, simulatedReport.impactedNodes, selectedId]);

  const activeNode =
    layout.positioned.get(selectedId)?.node ?? layout.positioned.get(report.rootId)?.node;
  const spofOwners = simulatedReport.ownerConcentrations.filter((o) => o.isSinglePointOfFailure);
  const topRecommendation = report.containmentRecommendations[0];
  const scoreDelta = report.baselineScore - simulatedReport.residualScore;
  const isSimulating = isolatedIds.length > 0;
  const markerPrefix = compact ? 'twg-p' : 'twg-g';

  const hhiTier =
    simulatedReport.ownerHhi >= 2500
      ? 'HIGH'
      : simulatedReport.ownerHhi >= 1500
        ? 'MOD'
        : 'LOW';

  function toggleIsolateNode(nodeId: string) {
    if (nodeId === report.rootId) {
      return;
    }
    setIsolatedIds((prev) =>
      prev.includes(nodeId) ? prev.filter((id) => id !== nodeId) : [...prev, nodeId]
    );
  }

  function handleSimulateTop() {
    if (!topRecommendation) {
      return;
    }
    if (isolatedIds.length === 1 && isolatedIds[0] === topRecommendation.nodeId) {
      setIsolatedIds([]);
    } else {
      setIsolatedIds([topRecommendation.nodeId]);
      setSelectedId(topRecommendation.nodeId);
    }
  }

  return (
    <section className="card graph-card">
      <div className="card-header">
        <div>
          <p className="eyebrow">TEAMWORK GRAPH API · CONTAINMENT CUT-SET SIMULATOR</p>
          <h3 className="card-title">Change &amp; SOP Blast Radius</h3>
        </div>
        <div className="graph-badges">
          <span className={`pill risk-${simulatedReport.riskTier.toLowerCase()}`}>
            {simulatedReport.riskTier} · {simulatedReport.residualScore}/100
          </span>
          <span className="pill subtle-pill">
            {snapshot.simulated ? 'SIMULATED TWG' : snapshot.source}
          </span>
        </div>
      </div>

      {!snapshot.available && snapshot.degradedReason ? (
        <div className="banner banner-warn">
          <strong>Graceful Degraded Mode:</strong> {snapshot.degradedReason}
        </div>
      ) : null}

      <div className="risk-hud" role="status" aria-live="polite">
        <div className="hud-item">
          <span className="hud-label">Blast Risk</span>
          <strong className="mono hud-val">
            {isSimulating ? (
              <>
                {report.baselineScore} -&gt; {simulatedReport.residualScore}{' '}
                <span className="hud-delta">(-{scoreDelta} pts)</span>
              </>
            ) : (
              `${report.baselineScore}/100`
            )}
          </strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Owner HHI</span>
          <strong className="mono hud-val">
            {simulatedReport.ownerHhi.toLocaleString()}{' '}
            <span className="hud-sub">{hhiTier}</span>
          </strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">SPOF Owners</span>
          <strong className={`mono hud-val ${spofOwners.length > 0 ? 'kpi-critical' : 'kpi-ok'}`}>
            {spofOwners.length}
          </strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Reachable</span>
          <strong className="mono hud-val">
            {simulatedReport.totalReachable}/{report.totalReachable}
          </strong>
        </div>
        {isSimulating ? (
          <button
            type="button"
            className="btn btn-outline btn-xs"
            onClick={() => setIsolatedIds([])}
          >
            Reset Simulation
          </button>
        ) : null}
      </div>

      {topRecommendation ? (
        <div className="chokepoint-banner">
          <div className="chokepoint-copy">
            <span className="pill subtle-pill mono">CHOKEPOINT CUT-SET</span>
            <span>
              Isolating <strong className="mono">{topRecommendation.nodeId}</strong> cuts blast
              risk by <strong className="mono">-{topRecommendation.deltaScore} pts</strong> and
              severs <strong className="mono">{topRecommendation.severedCount}</strong> downstream
              node(s).
            </span>
          </div>
          <button
            type="button"
            className={`btn btn-xs ${
              isolatedIds.includes(topRecommendation.nodeId) ? 'btn-outline' : 'btn-primary'
            }`}
            onClick={handleSimulateTop}
          >
            {isolatedIds.includes(topRecommendation.nodeId)
              ? 'Clear Top Isolation'
              : 'Simulate Top Isolation'}
          </button>
        </div>
      ) : null}

      <div className="graph-metrics-row">
        <div className="mini-stat">
          <span className="mini-stat-label">Reachable Nodes</span>
          <strong className="mono">{simulatedReport.totalReachable}</strong>
        </div>
        <div className="mini-stat">
          <span className="mini-stat-label">Controlled SOPs</span>
          <strong className="mono">{simulatedReport.impactedSops}</strong>
        </div>
        <div className="mini-stat">
          <span className="mini-stat-label">Quarantine Lots</span>
          <strong className="mono">{simulatedReport.impactedLots}</strong>
        </div>
        <div className="mini-stat">
          <span className="mini-stat-label">Linked Deviations</span>
          <strong className="mono">{simulatedReport.impactedIssues}</strong>
        </div>
      </div>

      <div className="svg-frame">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="blast-svg"
          role="img"
          aria-label="Teamwork Graph blast radius dependency map"
        >
          <defs>
            <marker
              id={`${markerPrefix}-arrow`}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 9 5 L 0 8.5 z" className="graph-arrow" />
            </marker>
            <marker
              id={`${markerPrefix}-arrow-active`}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6.5"
              markerHeight="6.5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 9 5 L 0 8.5 z" className="graph-arrow-active" />
            </marker>
            <marker
              id={`${markerPrefix}-arrow-dim`}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5.5"
              markerHeight="5.5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 9 5 L 0 8.5 z" className="graph-arrow-dim" />
            </marker>
          </defs>

          {layout.visibleEdges.map((edge, idx) => {
            const fromPos = layout.positioned.get(edge.from);
            const toPos = layout.positioned.get(edge.to);
            if (!fromPos || !toPos) {
              return null;
            }
            const toIsRoot = edge.to === report.rootId;
            const targetRadius = toIsRoot ? (compact ? 19 : 22) : compact ? 15 : 17;
            const dx = toPos.x - fromPos.x;
            const dy = toPos.y - fromPos.y;
            const dist = Math.hypot(dx, dy) || 1;
            const endX = toPos.x - (dx / dist) * (targetRadius + 4);
            const endY = toPos.y - (dy / dist) * (targetRadius + 4);
            const midX = (fromPos.x + endX) / 2;
            const midY = (fromPos.y + endY) / 2;
            const hasReverse = layout.visibleEdges.some(
              (other, otherIdx) =>
                otherIdx !== idx &&
                ((other.from === edge.to && other.to === edge.from) ||
                  (other.from === edge.from && other.to === edge.to))
            );
            const reverseShift = hasReverse ? (edge.from < edge.to ? -12 : 12) : 0;
            const isNearVertical = Math.abs(dx) < 24;
            const pillX = isNearVertical ? midX + 34 : midX;
            const pillY = (isNearVertical ? midY + 8 : midY) + reverseShift;
            const pathD = hasReverse
              ? `M ${fromPos.x} ${fromPos.y} Q ${midX} ${midY + reverseShift * 1.6}, ${endX} ${endY}`
              : `M ${fromPos.x} ${fromPos.y} C ${midX} ${fromPos.y}, ${midX} ${endY}, ${endX} ${endY}`;

            const isEdgeSevered =
              isolatedSet.has(edge.from) ||
              isolatedSet.has(edge.to) ||
              !reachableIds.has(edge.from) ||
              !reachableIds.has(edge.to);
            const isHighlighted =
              !isEdgeSevered && highlightPath.edgeSet.has(`${edge.from}->${edge.to}`);

            const markerEnd = isEdgeSevered
              ? `url(#${markerPrefix}-arrow-dim)`
              : isHighlighted
                ? `url(#${markerPrefix}-arrow-active)`
                : `url(#${markerPrefix}-arrow)`;

            const relText = RELATION_LABEL[edge.relation];
            const showPill = !compact || isHighlighted;

            return (
              <g key={`${edge.from}-${edge.to}-${idx}`}>
                <path
                  d={pathD}
                  markerEnd={markerEnd}
                  className={`graph-edge ${isHighlighted ? 'edge-highlight' : ''} ${isEdgeSevered ? 'edge-severed' : ''}`}
                />
                {showPill ? (
                  <g
                    transform={`translate(${pillX}, ${pillY})`}
                    className={`edge-pill ${isHighlighted ? 'edge-pill-active' : ''} ${isEdgeSevered ? 'edge-pill-dim' : ''}`}
                  >
                    <rect x="-26" y="-8" width="52" height="15" rx="7" className="edge-pill-bg" />
                    <text y="2.5" textAnchor="middle" className="edge-pill-text">
                      {relText}
                    </text>
                  </g>
                ) : null}
              </g>
            );
          })}

          {Array.from(layout.positioned.values()).map((item) => {
            const isSelected = item.node.id === (activeNode?.id ?? report.rootId);
            const isRoot = item.node.id === report.rootId;
            const isIsolated = isolatedSet.has(item.node.id);
            const isSevered = !isIsolated && !reachableIds.has(item.node.id);
            const isOnPath = !isSevered && highlightPath.nodeSet.has(item.node.id);
            const radius = isRoot ? (compact ? 19 : 22) : compact ? 15 : 17;

            return (
              <g
                key={item.node.id}
                transform={`translate(${item.x}, ${item.y})`}
                className={`graph-node kind-${item.node.kind.toLowerCase()} ${isSelected ? 'selected' : ''} ${isOnPath ? 'on-path' : ''} ${isIsolated ? 'isolated' : ''} ${isSevered ? 'severed' : ''}`}
                role="button"
                tabIndex={0}
                aria-label={`${KIND_BADGE[item.node.kind]} ${item.node.label}`}
                onClick={() => setSelectedId(item.node.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedId(item.node.id);
                  }
                }}
              >
                {isIsolated ? (
                  <circle r={radius + 6} className="quarantine-ring" />
                ) : null}
                <circle r={radius} className="graph-node-circle" />
                <text y="3" textAnchor="middle" className="graph-node-kind">
                  {KIND_BADGE[item.node.kind]}
                </text>
                <text
                  y={isRoot ? (compact ? 31 : 35) : compact ? 27 : 31}
                  textAnchor="middle"
                  className="graph-node-label"
                >
                  {item.node.id}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {activeNode ? (
        <div className="node-detail-bar">
          <div className="node-detail-info">
            <span className="mono node-id-chip">{activeNode.id}</span>
            <span className="node-detail-title">{activeNode.label}</span>
            <span className="mono node-ari">{activeNode.ari}</span>
          </div>
          {activeNode.id !== report.rootId ? (
            <button
              type="button"
              className={`btn btn-xs ${isolatedSet.has(activeNode.id) ? 'btn-danger' : 'btn-secondary'}`}
              onClick={() => toggleIsolateNode(activeNode.id)}
            >
              {isolatedSet.has(activeNode.id) ? 'Release Isolation' : 'Simulate Isolation'}
            </button>
          ) : (
            <span className="pill subtle-pill mono">ROOT DEVIATION</span>
          )}
        </div>
      ) : null}

      {spofOwners.length > 0 ? (
        <div className="banner banner-critical">
          <strong>Single-Point-of-Failure Owner Alert:</strong>{' '}
          {spofOwners
            .map((o) => `${o.ownerName} owns ${o.ownedCount} impacted artifacts (${o.sharePercent}% share)`)
            .join('; ')}
          .
        </div>
      ) : null}
    </section>
  );
}
