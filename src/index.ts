import Resolver from '@forge/resolver';
import { createForgeAdapter } from './adapters/forgeAdapter';
import {
  CapaService,
  type CreateCapaInput,
  type RecordSignatureInput,
  type UpdateEvidenceInput
} from './service/capaService';
import type { CapaStage } from './domain/types';

function asPayloadObject(payload: unknown): Record<string, unknown> {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    return payload as Record<string, unknown>;
  }
  return {};
}

const resolver = new Resolver();
const service = new CapaService(createForgeAdapter());

resolver.define('getDashboard', async ({ payload }) => {
  const data = asPayloadObject(payload);
  const focusIssueKey =
    typeof data.focusIssueKey === 'string' ? data.focusIssueKey : undefined;
  return service.getDashboard(focusIssueKey);
});

resolver.define('getIssueContext', async ({ payload, context }) => {
  const data = asPayloadObject(payload);
  const fromPayload = typeof data.issueKey === 'string' ? data.issueKey : undefined;
  const ext = context?.extension as { issue?: { key?: string } } | undefined;
  const issueKey = fromPayload ?? ext?.issue?.key ?? 'QA-101';
  return service.getIssueContext(issueKey);
});

resolver.define('loadDemoData', async () => service.loadDemoData());

resolver.define('resetData', async () => service.resetData());

resolver.define('createCapa', async ({ payload }) => {
  const data = asPayloadObject(payload);
  return service.createCapa(data as unknown as CreateCapaInput);
});

resolver.define('updateCapaEvidence', async ({ payload }) => {
  const data = asPayloadObject(payload);
  return service.updateCapaEvidence(data as unknown as UpdateEvidenceInput);
});

resolver.define('recordSignature', async ({ payload }) => {
  const data = asPayloadObject(payload);
  return service.recordSignature(data as unknown as RecordSignatureInput);
});

resolver.define('advanceStage', async ({ payload }) => {
  const data = asPayloadObject(payload);
  const capaId = typeof data.capaId === 'string' ? data.capaId : '';
  const targetStage = data.targetStage as CapaStage;
  return service.advanceStage(capaId, targetStage);
});

resolver.define('verifyAudit', async () => service.verifyAudit());

resolver.define('runBlastRadius', async ({ payload }) => {
  const data = asPayloadObject(payload);
  const focusIssueKey =
    typeof data.focusIssueKey === 'string' ? data.focusIssueKey : 'QA-101';
  return service.runBlastRadius(focusIssueKey);
});

export const handler = resolver.getDefinitions();
