import type { AuditLedgerEntry, CapaRecord } from '../domain/types';
import type { GraphEdge, GraphNode } from '../domain/blastRadius';

export interface WorkspaceState {
  records: CapaRecord[];
  auditChain: AuditLedgerEntry[];
  simulated: boolean;
  initialized?: boolean;
  lastUpdatedAt: string;
}

export interface TeamworkGraphSnapshot {
  available: boolean;
  simulated: boolean;
  source: 'TEAMWORK_GRAPH_API' | 'SIMULATOR' | 'DEGRADED_FALLBACK';
  degradedReason?: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  queriedAt: string;
}

export interface ActorIdentity {
  actorId: string;
  actorName: string;
  userAri: string;
}

export interface CapaPlatformAdapter {
  readonly mode: 'FORGE_LIVE' | 'SIMULATOR';
  loadState(): Promise<WorkspaceState>;
  saveState(state: WorkspaceState): Promise<void>;
  seedInitialState?(state: WorkspaceState): Promise<WorkspaceState>;
  getCurrentActor(): Promise<ActorIdentity>;
  queryTeamworkGraph(userAri: string, focusIssueKey?: string): Promise<TeamworkGraphSnapshot>;
}
