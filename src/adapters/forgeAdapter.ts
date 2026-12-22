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

function sanitizeErrorReason(raw: string): string {
  return raw.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160) || 'Unavailable';
}

const CURATED_USER_CONTENT_QUERY = `
  query veritasCapaUserContent($userId: ID!, $first: Int!, $after: String) {
    atlassianUserContent(userId: $userId, since: "P90D", first: $first, after: $after) {
      edges {
        node {
          __typename
          ... on JiraWorkItem {
            id
            key
            summary
            assignee {
              id
              name
            }
            reporter {
              id
              name
            }
          }
          ... on ConfluencePage {
            id
            title
            owner {
              id
              name
            }
            author {
              id
              name
            }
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

const CURATED_USER_WORK_ITEMS_QUERY = `
  query veritasCapaUserWorkItems($userId: ID!, $first: Int!) {
    atlassianUserWorkItems(userId: $userId, since: "P90D", first: $first) {
      edges {
        node {
          __typename
          ... on JiraWorkItem {
            id
            key
            summary
            assignee {
              id
              name
            }
            reporter {
              id
              name
            }
          }
        }
      }
    }
  }
`;

const CURATED_USER_TEAMS_QUERY = `
  query veritasCapaUserTeams($userId: ID!, $first: Int!) {
    atlassianUserInTeams(userId: $userId, first: $first) {
      edges {
        node {
          __typename
          ... on AtlassianTeam {
            id
            displayName
          }
        }
      }
    }
  }
`;

const CURATED_LINKED_PAGES_QUERY = `
  query veritasCapaLinkedPages($id: ID!, $first: Int!) {
    confluencePageLinkedConfluencePages(id: $id, first: $first) {
      edges {
        node {
          __typename
          ... on ConfluencePage {
            id
            title
            owner {
              id
              name
            }
            author {
              id
              name
            }
          }
        }
      }
    }
  }
`;

interface TwgUserRef {
  id?: string;
  name?: string;
}

interface TwgEdgeNode {
  __typename?: string;
  id?: string;
  key?: string;
  summary?: string;
  title?: string;
  displayName?: string;
  assignee?: TwgUserRef | null;
  reporter?: TwgUserRef | null;
  owner?: TwgUserRef | null;
  author?: TwgUserRef | null;
}

interface TwgConnection {
  edges?: Array<{ node?: TwgEdgeNode }>;
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
}

type TwgFieldKey =
  | 'atlassianUserContent'
  | 'atlassianUserWorkItems'
  | 'atlassianUserInTeams'
  | 'confluencePageLinkedConfluencePages';

interface TwgGraphResponse {
  data?: Partial<Record<TwgFieldKey, TwgConnection | null>>;
  errors?: Array<{ message?: string }>;
}

interface JiraMyselfResponse {
  accountId?: string;
  displayName?: string;
}

interface WorkspaceMeta {
  simulated: boolean;
  initialized?: boolean;
  lastUpdatedAt: string;
}

interface GraphAccumulator {
  nodes: GraphNode[];
  edges: GraphEdge[];
  seenNodes: Set<string>;
  seenEdges: Set<string>;
  pageAris: string[];
}

function addNodeOnce(acc: GraphAccumulator, node: GraphNode): void {
  if (acc.seenNodes.has(node.id)) {
    return;
  }
  acc.seenNodes.add(node.id);
  acc.nodes.push(node);
}

function addEdgeOnce(acc: GraphAccumulator, edge: GraphEdge): void {
  const key = `${edge.from}|${edge.relation}|${edge.to}`;
  if (acc.seenEdges.has(key) || edge.from === edge.to) {
    return;
  }
  acc.seenEdges.add(key);
  acc.edges.push(edge);
}

function pickUserRef(
  primary: TwgUserRef | null | undefined,
  fallback: TwgUserRef | null | undefined
): TwgUserRef | undefined {
  if (primary?.id) {
    return primary;
  }
  if (fallback?.id) {
    return fallback;
  }
  return undefined;
}

function linkArtifactOwner(
  acc: GraphAccumulator,
  artifactId: string,
  ownerRef: TwgUserRef | undefined
): { ownerId?: string; ownerName?: string } {
  if (!ownerRef?.id) {
    return {};
  }
  const ownerId = ownerRef.id;
  const ownerName = ownerRef.name?.trim() || 'Atlassian Owner';
  addNodeOnce(acc, {
    id: ownerId,
    ari: ownerId,
    kind: 'USER',
    label: ownerName,
    criticality: 'LOW'
  });
  addEdgeOnce(acc, { from: artifactId, to: ownerId, relation: 'OWNED_BY' });
  return { ownerId, ownerName };
}

function ingestEdgeNode(
  acc: GraphAccumulator,
  parentId: string,
  node: TwgEdgeNode | undefined
): void {
  if (!node?.id) {
    return;
  }
  if (node.__typename === 'ConfluencePage') {
    const owner = linkArtifactOwner(acc, node.id, pickUserRef(node.owner, node.author));
    addNodeOnce(acc, {
      id: node.id,
      ari: node.id,
      kind: 'CONFLUENCE_SOP',
      label: node.title?.trim() || 'Controlled Confluence SOP',
      criticality: 'HIGH',
      ...owner
    });
    addEdgeOnce(acc, { from: parentId, to: node.id, relation: 'GOVERNS_SOP' });
    if (!acc.pageAris.includes(node.id)) {
      acc.pageAris.push(node.id);
    }
  } else if (node.__typename === 'JiraWorkItem') {
    const owner = linkArtifactOwner(acc, node.id, pickUserRef(node.assignee, node.reporter));
    const label = node.key
      ? `${node.key}${node.summary ? `: ${node.summary}` : ''}`
      : node.summary?.trim() || 'Linked Jira Deviation';
    addNodeOnce(acc, {
      id: node.id,
      ari: node.id,
      kind: 'JIRA_ISSUE',
      label: label.slice(0, 120),
      criticality: 'MEDIUM',
      ...owner
    });
    addEdgeOnce(acc, { from: parentId, to: node.id, relation: 'LINKS_TO' });
  } else if (node.__typename === 'AtlassianTeam') {
    addNodeOnce(acc, {
      id: node.id,
      ari: node.id,
      kind: 'TEAM',
      label: node.displayName?.trim() || 'Atlassian Quality Team',
      criticality: 'MEDIUM'
    });
    addEdgeOnce(acc, { from: parentId, to: node.id, relation: 'MEMBER_OF' });
  }
}

async function executeTwgField(
  query: string,
  variables: Record<string, unknown>,
  fieldName: TwgFieldKey
): Promise<TwgConnection> {
  const response = await api.asUser().requestTeamworkGraph(query, variables);
  if (!response.ok) {
    throw new Error(`Teamwork Graph HTTP ${response.status}`);
  }
  const body = (await response.json()) as TwgGraphResponse;
  const conn = body.data?.[fieldName];
  if (!conn) {
    if (body.errors && body.errors.length > 0) {
      const msg = body.errors.map((e) => e.message ?? 'GraphQL error').join('; ');
      throw new Error(msg);
    }
    throw new Error(`Teamwork Graph field ${fieldName} returned empty data.`);
  }
  return conn;
}

async function fetchUserContentPages(
  userAri: string,
  maxPages = 2
): Promise<TwgEdgeNode[]> {
  const collected: TwgEdgeNode[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    let conn: TwgConnection;
    try {
      conn = await executeTwgField(
        CURATED_USER_CONTENT_QUERY,
        { userId: userAri, first: 25, after: cursor },
        'atlassianUserContent'
      );
    } catch (err) {
      if (page === 0) {
        throw err;
      }
      break;
    }
    for (const edge of conn.edges ?? []) {
      if (edge.node) {
        collected.push(edge.node);
      }
    }
    if (!conn.pageInfo?.hasNextPage || !conn.pageInfo.endCursor) {
      break;
    }
    cursor = conn.pageInfo.endCursor;
  }
  return collected;
}

async function runCuratedUserGraph(
  userAri: string,
  maxPages = 2
): Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }> {
  const acc: GraphAccumulator = {
    nodes: [],
    edges: [],
    seenNodes: new Set<string>(),
    seenEdges: new Set<string>(),
    pageAris: []
  };
  addNodeOnce(acc, {
    id: userAri,
    ari: userAri,
    kind: 'USER',
    label: 'Current QA Reviewer',
    criticality: 'MEDIUM'
  });

  const [contentRes, workItemsRes, teamsRes] = await Promise.allSettled([
    fetchUserContentPages(userAri, maxPages),
    executeTwgField(
      CURATED_USER_WORK_ITEMS_QUERY,
      { userId: userAri, first: 20 },
      'atlassianUserWorkItems'
    ),
    executeTwgField(
      CURATED_USER_TEAMS_QUERY,
      { userId: userAri, first: 10 },
      'atlassianUserInTeams'
    )
  ]);

  let anySucceeded = false;
  let firstError: unknown = null;

  if (contentRes.status === 'fulfilled') {
    anySucceeded = true;
    for (const node of contentRes.value) {
      ingestEdgeNode(acc, userAri, node);
    }
  } else {
    firstError = firstError ?? contentRes.reason;
  }

  if (workItemsRes.status === 'fulfilled') {
    anySucceeded = true;
    for (const edge of workItemsRes.value.edges ?? []) {
      ingestEdgeNode(acc, userAri, edge.node);
    }
  } else {
    firstError = firstError ?? workItemsRes.reason;
  }

  if (teamsRes.status === 'fulfilled') {
    anySucceeded = true;
    for (const edge of teamsRes.value.edges ?? []) {
      ingestEdgeNode(acc, userAri, edge.node);
    }
  } else {
    firstError = firstError ?? teamsRes.reason;
  }

  if (!anySucceeded) {
    throw firstError instanceof Error ? firstError : new Error('Teamwork Graph query failed');
  }

  const hopTargets = acc.pageAris.slice(0, 3);
  if (hopTargets.length > 0) {
    const hopResults = await Promise.allSettled(
      hopTargets.map(async (pageAri) => ({
        pageAri,
        conn: await executeTwgField(
          CURATED_LINKED_PAGES_QUERY,
          { id: pageAri, first: 8 },
          'confluencePageLinkedConfluencePages'
        )
      }))
    );
    for (const hop of hopResults) {
      if (hop.status === 'fulfilled') {
        for (const edge of hop.value.conn.edges ?? []) {
          ingestEdgeNode(acc, hop.value.pageAri, edge.node);
        }
      }
    }
  }

  return { nodes: acc.nodes, edges: acc.edges };
}

function attachFocusNode(
  focusNodeId: string,
  nodes: GraphNode[],
  edges: GraphEdge[]
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const upperFocus = focusNodeId.toUpperCase();
  const matched = nodes.find(
    (n) =>
      n.id === focusNodeId ||
      (n.kind === 'JIRA_ISSUE' &&
        (n.label.toUpperCase() === upperFocus || n.label.toUpperCase().startsWith(`${upperFocus}:`)))
  );

  let remappedNodes: GraphNode[];
  let remappedEdges: GraphEdge[];
  if (matched && matched.id !== focusNodeId) {
    const oldId = matched.id;
    remappedNodes = nodes.map((n) =>
      n.id === oldId ? { ...n, id: focusNodeId, criticality: 'HIGH' } : n
    );
    remappedEdges = edges.map((e) => ({
      ...e,
      from: e.from === oldId ? focusNodeId : e.from,
      to: e.to === oldId ? focusNodeId : e.to
    }));
  } else if (matched) {
    remappedNodes = nodes;
    remappedEdges = edges;
  } else {
    const focusNode: GraphNode = {
      id: focusNodeId,
      ari: `ari:cloud:jira::issue/${focusNodeId}`,
      kind: 'JIRA_ISSUE',
      label: `${focusNodeId} Active Deviation`,
      criticality: 'HIGH'
    };
    remappedNodes = [focusNode, ...nodes];
    remappedEdges = [...edges];
  }

  const seenEdgeKeys = new Set(remappedEdges.map((e) => `${e.from}|${e.relation}|${e.to}`));
  const linkedEdges: GraphEdge[] = [];
  for (const n of remappedNodes) {
    if (n.id === focusNodeId) {
      continue;
    }
    if (n.kind !== 'CONFLUENCE_SOP' && n.kind !== 'JIRA_ISSUE') {
      continue;
    }
    const relation: GraphEdge['relation'] =
      n.kind === 'CONFLUENCE_SOP' ? 'GOVERNS_SOP' : 'LINKS_TO';
    const key = `${focusNodeId}|${relation}|${n.id}`;
    if (!seenEdgeKeys.has(key)) {
      seenEdgeKeys.add(key);
      linkedEdges.push({ from: focusNodeId, to: n.id, relation });
    }
  }

  return {
    nodes: remappedNodes,
    edges: [...linkedEdges, ...remappedEdges]
  };
}

export function createForgeAdapter(): CapaPlatformAdapter {
  const adapter: CapaPlatformAdapter = {
    mode: 'FORGE_LIVE',

    async loadState(): Promise<WorkspaceState> {
      const [records, auditChain, meta] = await Promise.all([
        kvs.get<CapaRecord[]>(RECORDS_KEY),
        kvs.get<AuditLedgerEntry[]>(AUDIT_KEY),
        kvs.get<WorkspaceMeta>(META_KEY)
      ]);
      const safeRecords = Array.isArray(records) ? records : [];
      const safeAudit = Array.isArray(auditChain) ? auditChain : [];
      return {
        records: safeRecords,
        auditChain: safeAudit,
        simulated: meta?.simulated ?? false,
        initialized: meta?.initialized ?? (safeRecords.length > 0 || safeAudit.length > 0),
        lastUpdatedAt: meta?.lastUpdatedAt ?? new Date().toISOString()
      };
    },

    async saveState(state: WorkspaceState): Promise<void> {
      const meta: WorkspaceMeta = {
        simulated: state.simulated,
        initialized: true,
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

    async seedInitialState(state: WorkspaceState): Promise<WorkspaceState> {
      const meta: WorkspaceMeta = {
        simulated: state.simulated,
        initialized: true,
        lastUpdatedAt: state.lastUpdatedAt
      };
      assertWithinKvsLimit(RECORDS_KEY, state.records);
      assertWithinKvsLimit(AUDIT_KEY, state.auditChain);
      assertWithinKvsLimit(META_KEY, meta);
      try {
        await Promise.all([
          kvs.set(RECORDS_KEY, state.records, { keyPolicy: 'FAIL_IF_EXISTS' }),
          kvs.set(AUDIT_KEY, state.auditChain, { keyPolicy: 'FAIL_IF_EXISTS' })
        ]);
      } catch {
        return adapter.loadState();
      }
      await kvs.set(META_KEY, meta, { keyPolicy: 'FAIL_IF_EXISTS' }).catch(() => undefined);
      return adapter.loadState();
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
        const result = await runCuratedUserGraph(userAri);
        const focusNodeId = focusIssueKey?.trim() ?? '';
        if (focusNodeId) {
          const attached = attachFocusNode(focusNodeId, result.nodes, result.edges);
          return {
            available: true,
            simulated: false,
            source: 'TEAMWORK_GRAPH_API',
            nodes: attached.nodes,
            edges: attached.edges,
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
        const rawReason = err instanceof Error ? err.message : 'Teamwork Graph unavailable';
        const reason = sanitizeErrorReason(rawReason);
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
  return adapter;
}
