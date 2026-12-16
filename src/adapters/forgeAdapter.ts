import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import type { AuditLedgerEntry, CapaRecord } from '../domain/types';
import type { GraphEdge, GraphNode } from '../domain/blastRadius';
import type {
  ActorIdentity,
  CapaPlatformAdapter,
  TeamworkGraphSnapshot,
  WorkspaceState
} from './contracts';

const RECORDS_KEY = 'veritas-capa:v1:records';
const AUDIT_KEY = 'veritas-capa:v1:audit';
const META_KEY = 'veritas-capa:v1:meta';
const MAX_KVS_VALUE_BYTES = 240_000;

function assertWithinKvsLimit(key: string, value: unknown): void {
  const bytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
  if (bytes > MAX_KVS_VALUE_BYTES) {
    throw new Error(
      `Storage payload for ${key} (${bytes} bytes) exceeds Forge KVS 240 KiB per-key limit.`
    );
  }
}

const CURATED_USER_CONTENT_QUERY = `
  query veritasCapaUserContent($userId: ID!, $first: Int!, $after: String) {
    atlassianUserContent(userId: $userId, since: "P90D", first: $first, after: $after) {
      edges {
        node {
          __typename
          ... on JiraWorkItem {
            id
            title
          }
          ... on ConfluencePage {
            id
            title
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

interface TwgEdgeNode {
  __typename?: string;
  id?: string;
  title?: string;
}

interface TwgUserContentResponse {
  data?: {
    atlassianUserContent?: {
      edges?: Array<{ node?: TwgEdgeNode }>;
      pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
    };
  };
  errors?: Array<{ message?: string }>;
}

interface JiraMyselfResponse {
  accountId?: string;
  displayName?: string;
}

interface WorkspaceMeta {
  simulated: boolean;
  lastUpdatedAt: string;
}

async function runCuratedUserContentQuery(
  userAri: string,
  maxPages = 2
): Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }> {
  const nodes: GraphNode[] = [
    {
      id: userAri,
      ari: userAri,
      kind: 'USER',
      label: 'Current QA Reviewer',
      criticality: 'MEDIUM'
    }
  ];
  const edges: GraphEdge[] = [];
  const seen = new Set<string>([userAri]);
  let cursor: string | null = null;

  for (let page = 0; page < maxPages; page += 1) {
    const response = await api.asUser().requestTeamworkGraph(CURATED_USER_CONTENT_QUERY, {
      userId: userAri,
      first: 25,
      after: cursor
    });
    if (!response.ok) {
      throw new Error(`Teamwork Graph HTTP ${response.status}`);
    }
    const body = (await response.json()) as TwgUserContentResponse;
    if (body.errors && body.errors.length > 0) {
      const msg = body.errors.map((e) => e.message ?? 'GraphQL error').join('; ');
      throw new Error(msg);
    }
    const connection = body.data?.atlassianUserContent;
    const rawEdges = connection?.edges ?? [];
    for (const edge of rawEdges) {
      const node = edge.node;
      if (!node?.id || seen.has(node.id)) {
        continue;
      }
      seen.add(node.id);
      if (node.__typename === 'ConfluencePage') {
        nodes.push({
          id: node.id,
          ari: node.id,
          kind: 'CONFLUENCE_SOP',
          label: node.title ?? 'Controlled Confluence SOP',
          criticality: 'HIGH'
        });
        edges.push({ from: userAri, to: node.id, relation: 'GOVERNS_SOP' });
      } else if (node.__typename === 'JiraWorkItem') {
        nodes.push({
          id: node.id,
          ari: node.id,
          kind: 'JIRA_ISSUE',
          label: node.title ?? 'Linked Jira Deviation',
          criticality: 'MEDIUM'
        });
        edges.push({ from: userAri, to: node.id, relation: 'LINKS_TO' });
      }
    }
    if (!connection?.pageInfo?.hasNextPage || !connection.pageInfo.endCursor) {
      break;
    }
    cursor = connection.pageInfo.endCursor;
  }

  return { nodes, edges };
}

export function createForgeAdapter(): CapaPlatformAdapter {
  return {
    mode: 'FORGE_LIVE',

    async loadState(): Promise<WorkspaceState> {
      const [records, auditChain, meta] = await Promise.all([
        kvs.get<CapaRecord[]>(RECORDS_KEY),
        kvs.get<AuditLedgerEntry[]>(AUDIT_KEY),
        kvs.get<WorkspaceMeta>(META_KEY)
      ]);
      return {
        records: Array.isArray(records) ? records : [],
        auditChain: Array.isArray(auditChain) ? auditChain : [],
        simulated: meta?.simulated ?? false,
        lastUpdatedAt: meta?.lastUpdatedAt ?? new Date().toISOString()
      };
    },

    async saveState(state: WorkspaceState): Promise<void> {
      const meta: WorkspaceMeta = {
        simulated: state.simulated,
        lastUpdatedAt: state.lastUpdatedAt
      };
      assertWithinKvsLimit(RECORDS_KEY, state.records);
      assertWithinKvsLimit(AUDIT_KEY, state.auditChain);
      assertWithinKvsLimit(META_KEY, meta);
      await Promise.all([
        kvs.set(RECORDS_KEY, state.records),
        kvs.set(AUDIT_KEY, state.auditChain),
        kvs.set(META_KEY, meta)
      ]);
    },

    async getCurrentActor(): Promise<ActorIdentity> {
      try {
        const res = await api.asUser().requestJira(route`/rest/api/3/myself`);
        if (res.ok) {
          const data = (await res.json()) as JiraMyselfResponse;
          const accountId = data.accountId ?? 'forge-user';
          return {
            actorId: accountId,
            actorName: data.displayName ?? 'Atlassian QA User',
            userAri: `ari:cloud:identity::user/${accountId}`
          };
        }
      } catch {
        return {
          actorId: 'forge-user',
          actorName: 'Atlassian QA User',
          userAri: 'ari:cloud:identity::user/forge-user'
        };
      }
      return {
        actorId: 'forge-user',
        actorName: 'Atlassian QA User',
        userAri: 'ari:cloud:identity::user/forge-user'
      };
    },

    async queryTeamworkGraph(
      userAri: string,
      focusIssueKey?: string
    ): Promise<TeamworkGraphSnapshot> {
      const queriedAt = new Date().toISOString();
      try {
        const result = await runCuratedUserContentQuery(userAri);
        if (focusIssueKey) {
          const focusNodeId = focusIssueKey.trim();
          const alreadyPresent = result.nodes.some((n) => n.id === focusNodeId);
          const focusNode: GraphNode = {
            id: focusNodeId,
            ari: `ari:cloud:jira::issue/${focusNodeId}`,
            kind: 'JIRA_ISSUE',
            label: `${focusNodeId} Active Deviation`,
            criticality: 'HIGH'
          };
          const linkedEdges: GraphEdge[] = result.nodes
            .filter(
              (n) =>
                n.id !== focusNodeId &&
                (n.kind === 'CONFLUENCE_SOP' || n.kind === 'JIRA_ISSUE')
            )
            .map((n) => ({
              from: focusNodeId,
              to: n.id,
              relation: n.kind === 'CONFLUENCE_SOP' ? 'GOVERNS_SOP' : 'LINKS_TO'
            }));
          return {
            available: true,
            simulated: false,
            source: 'TEAMWORK_GRAPH_API',
            nodes: alreadyPresent ? result.nodes : [focusNode, ...result.nodes],
            edges: [...linkedEdges, ...result.edges],
            queriedAt
          };
        }
        return {
          available: true,
          simulated: false,
          source: 'TEAMWORK_GRAPH_API',
          nodes: result.nodes,
          edges: result.edges,
          queriedAt
        };
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Teamwork Graph unavailable';
        return {
          available: false,
          simulated: false,
          source: 'DEGRADED_FALLBACK',
          degradedReason: `Teamwork Graph scopes require Organization Admin approval (${reason}). Running in graceful degraded mode.`,
          nodes: [],
          edges: [],
          queriedAt
        };
      }
    }
  };
}
