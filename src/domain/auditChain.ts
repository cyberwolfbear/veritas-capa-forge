import { createHash } from 'node:crypto';
import { isValidIsoTimestamp } from './capaFsm';
import type {
  AuditEventPayload,
  AuditLedgerEntry,
  AuditVerificationResult
} from './types';

export const GENESIS_HASH = '0'.repeat(64);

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
    const serialized = entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`);
    return `{${serialized.join(',')}}`;
  }
  return 'null';
}

function clonePayload(payload: AuditEventPayload): AuditEventPayload {
  const cloned: AuditEventPayload = {
    capaId: payload.capaId,
    eventType: payload.eventType,
    actorId: payload.actorId,
    actorName: payload.actorName,
    timestamp: payload.timestamp,
    summary: payload.summary
  };
  if (payload.fromStage !== undefined) {
    cloned.fromStage = payload.fromStage;
  }
  if (payload.toStage !== undefined) {
    cloned.toStage = payload.toStage;
  }
  if (payload.metadata !== undefined) {
    cloned.metadata = { ...payload.metadata };
  }
  return cloned;
}

export function computeEntryHash(
  sequence: number,
  previousHash: string,
  payload: AuditEventPayload
): string {
  const material = `${sequence}|${previousHash}|${canonicalize(payload)}`;
  return createHash('sha256').update(material, 'utf8').digest('hex');
}

export function appendAuditEvent(
  chain: readonly AuditLedgerEntry[],
  payload: AuditEventPayload
): AuditLedgerEntry[] {
  if (!isValidIsoTimestamp(payload.timestamp)) {
    throw new Error('Audit event timestamp must be a valid ISO-8601 timestamp.');
  }
  const last = chain.length > 0 ? chain[chain.length - 1] : undefined;
  if (last && Date.parse(payload.timestamp) < Date.parse(last.payload.timestamp)) {
    throw new Error('Audit event timestamp must be monotonically non-decreasing.');
  }
  const clonedPayload = clonePayload(payload);
  const sequence = last ? last.sequence + 1 : 1;
  const previousHash = last ? last.entryHash : GENESIS_HASH;
  const entryHash = computeEntryHash(sequence, previousHash, clonedPayload);
  return [
    ...chain,
    {
      sequence,
      previousHash,
      entryHash,
      payload: clonedPayload
    }
  ];
}

export function verifyAuditChain(chain: readonly AuditLedgerEntry[]): AuditVerificationResult {
  let expectedPrev = GENESIS_HASH;
  let lastTimestampMs: number | undefined;

  for (let i = 0; i < chain.length; i += 1) {
    const entry = chain[i];
    if (!entry) {
      return {
        valid: false,
        checkedCount: i,
        brokenAtSequence: i + 1,
        reason: 'Missing entry in audit ledger.'
      };
    }
    const expectedSequence = i + 1;
    if (entry.sequence !== expectedSequence) {
      return {
        valid: false,
        checkedCount: i,
        brokenAtSequence: entry.sequence,
        reason: `Expected sequence ${expectedSequence} but found ${entry.sequence}.`
      };
    }
    if (!isValidIsoTimestamp(entry.payload.timestamp)) {
      return {
        valid: false,
        checkedCount: i,
        brokenAtSequence: entry.sequence,
        reason: `Invalid ISO-8601 timestamp at sequence ${entry.sequence}.`
      };
    }
    const currentTimestampMs = Date.parse(entry.payload.timestamp);
    if (lastTimestampMs !== undefined && currentTimestampMs < lastTimestampMs) {
      return {
        valid: false,
        checkedCount: i,
        brokenAtSequence: entry.sequence,
        reason: `Backdated timestamp detected at sequence ${entry.sequence}.`
      };
    }
    if (entry.previousHash !== expectedPrev) {
      return {
        valid: false,
        checkedCount: i,
        brokenAtSequence: entry.sequence,
        reason: `Previous hash mismatch at sequence ${entry.sequence}.`
      };
    }
    const expectedHash = computeEntryHash(entry.sequence, entry.previousHash, entry.payload);
    if (entry.entryHash !== expectedHash) {
      return {
        valid: false,
        checkedCount: i,
        brokenAtSequence: entry.sequence,
        reason: `SHA-256 integrity hash mismatch at sequence ${entry.sequence} (tampering detected).`
      };
    }
    expectedPrev = entry.entryHash;
    lastTimestampMs = currentTimestampMs;
  }

  return {
    valid: true,
    checkedCount: chain.length
  };
}
