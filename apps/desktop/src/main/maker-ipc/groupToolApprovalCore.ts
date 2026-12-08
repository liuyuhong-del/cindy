import path from 'node:path';
import { reviewAction, type InteractionDecision, type InteractionRequest } from '@cindy/maker-core';
import {
  buildBotGroupCapabilityNotice,
  buildBotGroupToolApprovalCard,
  readBotGroupToolApprovalDecision,
  type BotGroupToolApprovalDecider,
  type BotGroupToolApprovalStatus,
} from '@cindy/maker-shared/botGroupChat';


type PermissionRequest = Extract<InteractionRequest, { kind: 'permission' }>;
type ReviewableAction = Parameters<typeof reviewAction>[0];

export type GroupToolApprovalRoute =
  | { route: 'requester'; title: string; preview: string }
  | { route: 'owner'; reason: GroupToolApprovalOwnerReason };

export type GroupToolApprovalOwnerReason =
  | 'unclassified-tool'
  | 'high-impact'
  | 'outside-workspace'
  | 'deletes-or-sends'
  | 'changes-access';

const CLAUDE_READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead']);
const CLAUDE_WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const CLAUDE_EXEC_TOOLS = new Set(['Bash', 'PowerShell']);
const CLAUDE_NETWORK_TOOLS = new Set(['WebFetch', 'WebSearch']);

const DELETES_OR_SENDS = [
  /(^|[\s;&|(`$])(rm|rmdir|del|erase|rd|unlink|shred|truncate)(\s|$)/i,
  /\b(Remove-Item|Clear-Content|Clear-RecycleBin|Format-Volume)\b/i,
  /\bgit\s+(push|clean|reset\s+--hard|checkout\s+--|restore|branch\s+-[dD]|tag\s+-d|filter-branch|filter-repo|gc\s+--prune)/i,
  /\b(gh|glab)\s+(pr|issue|release|repo|api|gist|secret|workflow|run)\b/i,
  /\b(npm|pnpm|yarn|bun|cargo|gem|twine|poetry|dotnet\s+nuget)\s+(publish|push|upload|yank|unpublish|owner)\b/i,
  /\b(docker|podman)\s+(push|login|rm|rmi|system\s+prune|volume\s+rm)\b/i,
  /\b(scp|sftp|ftp|rsync|ssh|telnet|nc|ncat|sendmail|mailx?|mutt)\b/i,
  /\bcurl\b[^|;&]*(\s-X\s*(POST|PUT|PATCH|DELETE)|\s--request\s+(POST|PUT|PATCH|DELETE)|\s(-d|--data[\w-]*|-F|--form|-T|--upload-file)\b)/i,
  /\b(wget)\b[^|;&]*\s--(post|method|body)/i,
  /\b(Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b[^|;&]*-Method\s+(Post|Put|Patch|Delete)/i,
  /\b(kubectl|helm|terraform|pulumi|aws|gcloud|az|vercel|netlify|fly|heroku|wrangler)\b/i,
  /\b(drop|delete|truncate)\s+(table|database|from|schema)\b/i,
];
const CHANGES_ACCESS = [
  /(^|[\s;&|(`$])(chmod|chown|chgrp|chattr|setfacl|icacls|cacls|takeown|attrib|sudo|su|doas|runas|passwd|useradd|usermod|net\s+user|net\s+localgroup)(\s|$)/i,
  /\b(Set-Acl|Set-ExecutionPolicy|Add-LocalGroupMember|New-LocalUser|Set-LocalUser|Grant-SmbShareAccess)\b/i,
  /\bStart-Process\b[^|;&]*-Verb\s+RunAs/i,
  /\b(reg|regedit)\s+(add|delete|import)\b/i,
  /\b(security|keychain|cmdkey|secret-tool|git\s+credential|gh\s+auth|npm\s+(login|adduser|token))\b/i,
  /\b(crontab|schtasks|launchctl|systemctl|sc\s+(create|config|delete)|New-Service)\b/i,
];

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function inside(root: string, target: string): boolean {
  if (!root || !target) return false;
  const base = path.resolve(root);
  const resolved = path.resolve(base, target);
  const relative = path.relative(base, resolved);
  if (!relative) return true;
  if (process.platform === 'win32' && path.parse(base).root.toLowerCase() !== path.parse(resolved).root.toLowerCase()) return false;
  return !relative.startsWith('..') && !path.isAbsolute(relative);
}

function commandRoute(command: string, workDir: string): GroupToolApprovalRoute {
  if (!command.trim()) return { route: 'owner', reason: 'unclassified-tool' };
  if (CHANGES_ACCESS.some(pattern => pattern.test(command))) return { route: 'owner', reason: 'changes-access' };
  if (DELETES_OR_SENDS.some(pattern => pattern.test(command))) return { route: 'owner', reason: 'deletes-or-sends' };
  if (reviewAction({ kind: 'exec', command, cwd: workDir }, [workDir]) === 'prompt-each-time') {
    return { route: 'owner', reason: 'high-impact' };
  }
  return { route: 'requester', title: 'command', preview: command };
}

export function routeGroupToolApproval(request: PermissionRequest, workDir: string | undefined): GroupToolApprovalRoute {
  if (!workDir) return { route: 'owner', reason: 'unclassified-tool' };
  const input = request.input ?? {};
  const toolName = request.toolName;
  let action: ReviewableAction | null = null;
  let title = '';
  let preview = '';
  if (CLAUDE_READ_TOOLS.has(toolName)) {
    const target = text(input.file_path) || text(input.notebook_path) || text(input.path) || workDir;
    if (!inside(workDir, target)) return { route: 'owner', reason: 'outside-workspace' };
    action = { kind: 'read', path: target, scope: toolName === 'Read' || toolName === 'NotebookRead' ? 'file' : 'tree', requireWorkspaceBoundary: true };
    title = 'read';
    preview = target;
  } else if (CLAUDE_WRITE_TOOLS.has(toolName)) {
    const target = text(input.file_path) || text(input.notebook_path);
    if (!target || !inside(workDir, target)) return { route: 'owner', reason: 'outside-workspace' };
    action = { kind: 'file-write', path: target };
    title = 'edit';
    preview = target;
  } else if (CLAUDE_EXEC_TOOLS.has(toolName) || toolName === 'exec') {
    const cwd = text(input.cwd) || workDir;
    if (!inside(workDir, cwd)) return { route: 'owner', reason: 'outside-workspace' };
    return commandRoute(text(input.command), cwd);
  } else if (CLAUDE_NETWORK_TOOLS.has(toolName)) {
    const target = text(input.url) || text(input.query);
    if (!target) return { route: 'owner', reason: 'unclassified-tool' };
    action = { kind: 'network', operation: toolName, target };
    title = 'web';
    preview = target;
  } else if (toolName === 'file_change') {
    if (input.grantRoot) return { route: 'owner', reason: 'outside-workspace' };
    const changes = Array.isArray(input.changes) ? input.changes as Array<Record<string, unknown>> : [];
    if (!changes.length) return { route: 'owner', reason: 'unclassified-tool' };
    const paths: string[] = [];
    for (const change of changes) {
      const target = text(change?.path);
      const kind = change?.kind && typeof change.kind === 'object' ? change.kind as Record<string, unknown> : {};
      if (kind.type === 'delete' || typeof kind.move_path === 'string') return { route: 'owner', reason: 'deletes-or-sends' };
      if (!target || !inside(workDir, target)) return { route: 'owner', reason: 'outside-workspace' };
      if (reviewAction({ kind: 'file-write', path: target }, [workDir]) === 'prompt-each-time') return { route: 'owner', reason: 'high-impact' };
      paths.push(target);
    }
    return { route: 'requester', title: 'edit', preview: paths.join('\n') };
  } else {
    return { route: 'owner', reason: 'unclassified-tool' };
  }
  if (reviewAction(action, [workDir]) === 'prompt-each-time') return { route: 'owner', reason: 'high-impact' };
  return { route: 'requester', title, preview };
}

export interface GroupToolApprovalContext {
  groupId: string;
  botId: string;
  actorId: string;
  executionId: string;
  epoch: number;
  requesterId: string;
  threadRootId?: string;
  workDir?: string;
  botName?: string;
}

export interface GroupToolApprovalAuditEntry {
  at: number;
  groupId: string;
  botId: string;
  executionId: string;
  requesterId: string;
  requestId: string;
  approvalId: string;
  toolName: string;
  preview: string;
  decision: 'allow' | 'deny';
  decisionMessageId: string;
}

export interface GroupToolApprovalMessage {
  id: string;
  authorId: string;
  author: { kind: string };
  origin?: string;
  deleted?: boolean;
  maskAttribution?: unknown;
  threadRootId?: string | null;
  content: ReadonlyArray<{ type?: unknown; namespace?: unknown; schemaRevision?: unknown; data?: unknown }>;
}

export interface GroupToolApprovalRelayPorts {
  enabled(): boolean;
  context(sessionId: string): GroupToolApprovalContext | undefined;
  mayApprove(groupId: string, botId: string, requesterId: string): boolean;
  post(groupId: string, actorId: string, body: Record<string, unknown>): Promise<{ id?: string; revision?: number }>;
  edit(groupId: string, messageId: string, actorId: string, body: Record<string, unknown>): Promise<{ revision?: number }>;
  decide(sessionId: string, requestId: string, decision: InteractionDecision): boolean;
  audit(entry: GroupToolApprovalAuditEntry): void;
  timeoutMs: number;
  now(): number;
  randomId(): string;
  text: {
    title(kind: string, toolName: string): string;
    requestFallback(title: string, preview: string): string;
    ownerTimeoutFallback(botName: string): string;
  };
  log?: { info?(message: string, meta?: Record<string, unknown>): void; warn?(message: string, meta?: Record<string, unknown>): void };
}

interface PendingApproval {
  sessionId: string;
  requestId: string;
  context: GroupToolApprovalContext;
  toolName: string;
  route: 'requester' | 'owner';
  approvalId?: string;
  title?: string;
  preview?: string;
  expiresAt?: number;
  card?: Promise<{ id: string; revision: number } | null>;
  answeredBy?: { messageId: string; decision: 'allow' | 'deny' };
}

export function createGroupToolApprovalRelay(ports: GroupToolApprovalRelayPorts) {
  const pending = new Map<string, PendingApproval>();
  const byApproval = new Map<string, PendingApproval>();
  const key = (sessionId: string, requestId: string) => `${sessionId}\u0000${requestId}`;

  function cardBody(entry: PendingApproval, status: BotGroupToolApprovalStatus, decidedBy?: BotGroupToolApprovalDecider) {
    return buildBotGroupToolApprovalCard({
      approvalId: entry.approvalId!, requesterId: entry.context.requesterId, title: entry.title ?? '', preview: entry.preview ?? '',
      expiresAt: entry.expiresAt ?? 0, status, ...(decidedBy ? { decidedBy } : {}),
    }, ports.text.requestFallback(entry.title ?? '', entry.preview ?? ''));
  }

  function requested(sessionId: string, request: InteractionRequest): void {
    try {
      if (request.kind !== 'permission' || !ports.enabled()) return;
      const context = ports.context(sessionId);
      if (!context || !ports.mayApprove(context.groupId, context.botId, context.requesterId)) return;
      const route = routeGroupToolApproval(request, context.workDir);
      const entry: PendingApproval = { sessionId, requestId: request.requestId, context, toolName: request.toolName, route: route.route };
      pending.set(key(sessionId, request.requestId), entry);
      if (route.route === 'owner') {
        ports.log?.info?.('Group tool approval kept for the person who set the buddy up', {
          groupId: context.groupId, botId: context.botId, executionId: context.executionId, toolName: request.toolName, reason: route.reason });
        return;
      }
      entry.approvalId = ports.randomId();
      entry.title = ports.text.title(route.title, request.toolName);
      entry.preview = route.preview;
      entry.expiresAt = ports.now() + ports.timeoutMs;
      byApproval.set(entry.approvalId, entry);
      entry.card = ports.post(context.groupId, context.actorId, {
        operationId: `tool-approval:${context.executionId}:${context.epoch}:${entry.approvalId}`,
        content: [cardBody(entry, 'pending')],
        mentions: [context.requesterId],
        ...(context.threadRootId ? { threadRootId: context.threadRootId } : {}),
      }).then(posted => posted.id ? { id: posted.id, revision: posted.revision ?? 1 } : null, error => {
        byApproval.delete(entry.approvalId!);
        ports.log?.warn?.('Group tool approval card could not be posted', {
          groupId: context.groupId, executionId: context.executionId, error: error instanceof Error ? error.message : String(error) });
        return null;
      });
    } catch (error) {
      ports.log?.warn?.('Group tool approval relay failed', { error: error instanceof Error ? error.message : String(error) });
    }
  }

  async function settled(sessionId: string, requestId: string, decision: InteractionDecision): Promise<void> {
    const entry = pending.get(key(sessionId, requestId));
    if (!entry) return;
    pending.delete(key(sessionId, requestId));
    if (entry.approvalId) byApproval.delete(entry.approvalId);
    const allowed = decision.kind === 'permission' && decision.behavior === 'allow';
    const reason = decision.kind === 'permission' ? decision.reason : undefined;
    const timedOut = !allowed && (reason === 'timeout' || reason === 'interaction_timeout');
    if (entry.route === 'owner') {
      if (!timedOut) return;
      await ports.post(entry.context.groupId, entry.context.actorId, {
        operationId: `tool-approval-timeout:${entry.context.executionId}:${entry.context.epoch}:${requestId}`,
        content: [buildBotGroupCapabilityNotice('TOOL_APPROVAL_OWNER_TIMEOUT', ports.text.ownerTimeoutFallback(entry.context.botName ?? ''))],
        mentions: [entry.context.requesterId],
        ...(entry.context.threadRootId ? { threadRootId: entry.context.threadRootId } : {}),
      }).catch(error => ports.log?.warn?.('Group tool approval timeout notice could not be posted', {
        groupId: entry.context.groupId, executionId: entry.context.executionId, error: error instanceof Error ? error.message : String(error) }));
      return;
    }
    const card = await entry.card;
    if (!card) return;
    const decidedBy: BotGroupToolApprovalDecider = entry.answeredBy ? 'requester' : timedOut ? 'timeout' : 'owner';
    const status: BotGroupToolApprovalStatus = allowed ? 'allowed' : timedOut ? 'expired'
      : reason === 'session_aborted' || reason === 'interaction_route_released' ? 'cancelled' : 'denied';
    await ports.edit(entry.context.groupId, card.id, entry.context.actorId, {
      operationId: `tool-approval-outcome:${entry.approvalId}`, expectedRevision: card.revision, content: [cardBody(entry, status, decidedBy)],
    }).catch(error => ports.log?.warn?.('Group tool approval card could not be updated', {
      groupId: entry.context.groupId, executionId: entry.context.executionId, error: error instanceof Error ? error.message : String(error) }));
  }

  function receive(groupId: string, message: GroupToolApprovalMessage): boolean {
    const answer = readBotGroupToolApprovalDecision(message);
    if (!answer) return false;
    const entry = byApproval.get(answer.approvalId);
    if (!entry || entry.context.groupId !== groupId || entry.answeredBy) return false;
    const meta = { groupId, botId: entry.context.botId, executionId: entry.context.executionId, approvalId: answer.approvalId };
    if (message.authorId !== entry.context.requesterId) {
      ports.log?.warn?.('Ignored a tool approval answer from someone other than the member who asked', meta);
      return false;
    }
    if ((entry.context.threadRootId ?? null) !== (message.threadRootId ?? null)) {
      ports.log?.warn?.('Ignored a tool approval answer posted outside the request thread', meta);
      return false;
    }
    if (!ports.enabled() || ports.now() >= (entry.expiresAt ?? 0)
      || !ports.mayApprove(entry.context.groupId, entry.context.botId, entry.context.requesterId)) {
      ports.log?.warn?.('Ignored a tool approval answer that is no longer allowed', meta);
      return false;
    }
    const live = ports.context(entry.sessionId);
    if (!live || live.executionId !== entry.context.executionId || live.epoch !== entry.context.epoch) {
      ports.log?.warn?.('Ignored a tool approval answer for a turn that has ended', meta);
      return false;
    }
    entry.answeredBy = { messageId: message.id, decision: answer.decision };
    const decision: InteractionDecision = answer.decision === 'allow'
      ? { kind: 'permission', behavior: 'allow' }
      : { kind: 'permission', behavior: 'deny', reason: 'group_requester_denied' };
    if (!ports.decide(entry.sessionId, entry.requestId, decision)) {
      entry.answeredBy = undefined;
      return false;
    }
    const at = ports.now();
    ports.audit({
      at, groupId, botId: entry.context.botId, executionId: entry.context.executionId, requesterId: entry.context.requesterId,
      requestId: entry.requestId, approvalId: answer.approvalId, toolName: entry.toolName, preview: entry.preview ?? '',
      decision: answer.decision, decisionMessageId: message.id,
    });
    ports.log?.info?.('Group tool approval answered by the member who asked', { ...meta, requesterId: entry.context.requesterId,
      toolName: entry.toolName, decision: answer.decision, at });
    return true;
  }

  return {
    requested,
    settled,
    receive,
    hasOpenCards(groupId: string) {
      for (const entry of byApproval.values()) if (entry.context.groupId === groupId) return true;
      return false;
    },
    dispose() {
      pending.clear();
      byApproval.clear();
    },
  };
}

export type GroupToolApprovalRelay = ReturnType<typeof createGroupToolApprovalRelay>;
