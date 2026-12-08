import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { GroupBotSelfApprovalRecord } from '../../shared/groupBotSettings.js';
import { ownerScopedUserDataPath } from '../appSessionState.js';
import type { GroupToolApprovalAuditEntry } from './groupToolApprovalCore.js';

const groupIdSchema = z.string().uuid();
const entrySchema = z.object({
  at: z.number(), groupId: z.string(), botId: z.string(), executionId: z.string(), requesterId: z.string(),
  requestId: z.string(), approvalId: z.string(), toolName: z.string(), preview: z.string(),
  decision: z.enum(['allow', 'deny']), decisionMessageId: z.string(),
});
const MAX_READ_BYTES = 512 * 1024;

function auditRoot(ownerRoot?: string): string {
  return ownerRoot ? path.join(ownerRoot, 'group-tool-approvals') : ownerScopedUserDataPath('group-tool-approvals');
}

export function appendGroupToolApprovalAudit(entry: GroupToolApprovalAuditEntry, ownerRoot?: string): void {
  const groupId = groupIdSchema.parse(entry.groupId);
  const root = auditRoot(ownerRoot);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  appendFileSync(path.join(root, `${groupId}.jsonl`), `${JSON.stringify(entrySchema.parse(entry))}\n`, { mode: 0o600 });
}

export function readGroupToolApprovalAudit(groupId: string, botId: string, limit = 20, ownerRoot?: string): GroupBotSelfApprovalRecord[] {
  const parsed = groupIdSchema.safeParse(groupId);
  if (!parsed.success) return [];
  let raw: string;
  try {
    raw = readFileSync(path.join(auditRoot(ownerRoot), `${parsed.data}.jsonl`), 'utf8');
  } catch {
    return [];
  }
  if (raw.length > MAX_READ_BYTES) raw = raw.slice(raw.length - MAX_READ_BYTES);
  const records: GroupBotSelfApprovalRecord[] = [];
  for (const line of raw.split('\n').reverse()) {
    if (records.length >= limit) break;
    if (!line.trim()) continue;
    try {
      const entry = entrySchema.safeParse(JSON.parse(line));
      if (!entry.success || entry.data.botId !== botId) continue;
      records.push({ at: entry.data.at, requesterId: entry.data.requesterId, toolName: entry.data.toolName,
        preview: entry.data.preview, decision: entry.data.decision });
    } catch {
      continue;
    }
  }
  return records;
}
