import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { InteractionDecision, InteractionRequest } from '@cindy/maker-core';
import {
  buildBotGroupToolApprovalDecision,
  readBotGroupCapabilityNotice,
  readBotGroupToolApprovalRequest,
} from '@cindy/maker-shared/botGroupChat';
import {
  createGroupToolApprovalRelay,
  routeGroupToolApproval,
  type GroupToolApprovalContext,
  type GroupToolApprovalMessage,
  type GroupToolApprovalRelayPorts,
} from '../groupToolApprovalCore.js';

const workDir = path.resolve('/work/project');
const GROUP = '11111111-1111-4111-8111-111111111111';
const ROOT = '22222222-2222-4222-8222-222222222222';
const MEMBER = 'actor-member';
const OTHER = 'actor-other';

function permission(toolName: string, input: Record<string, unknown>, requestId = 'req-1'): Extract<InteractionRequest, { kind: 'permission' }> {
  return { kind: 'permission', requestId, toolName, input } as Extract<InteractionRequest, { kind: 'permission' }>;
}

describe('routeGroupToolApproval', () => {
  it.each([
    ['an in-workspace edit', permission('Edit', { file_path: path.join(workDir, 'src/a.ts') })],
    ['a test command', permission('Bash', { command: 'pnpm test' })],
    ['a web read', permission('WebFetch', { url: 'https://example.com/docs' })],
    ['a Codex in-workspace change', permission('file_change', { changes: [{ path: path.join(workDir, 'a.ts'), kind: { type: 'update' } }] })],
  ])('lets the member answer %s', (_label, request) => {
    expect(routeGroupToolApproval(request, workDir).route).toBe('requester');
  });

  it.each([
    ['deleting files', permission('Bash', { command: 'rm -rf build' }), 'deletes-or-sends'],
    ['pushing to a remote', permission('Bash', { command: 'git push origin main' }), 'deletes-or-sends'],
    ['posting data out', permission('Bash', { command: 'curl -X POST https://example.com -d @notes.txt' }), 'deletes-or-sends'],
    ['changing access', permission('Bash', { command: 'chmod 777 run.sh' }), 'changes-access'],
    ['elevating', permission('PowerShell', { command: 'Start-Process pwsh -Verb RunAs' }), 'changes-access'],
    ['writing outside the workspace', permission('Write', { file_path: path.resolve('/etc/hosts') }), 'outside-workspace'],
    ['a Codex delete', permission('file_change', { changes: [{ path: path.join(workDir, 'a.ts'), kind: { type: 'delete' } }] }), 'deletes-or-sends'],
    ['an MCP or settings tool', permission('mcp__cindy_helper__call_tool', { name: 'configure' }), 'unclassified-tool'],
    ['a Codex permission grant', permission('permissions', { scope: 'network' }), 'unclassified-tool'],
  ])('keeps %s with the person who set the buddy up', (_label, request, reason) => {
    expect(routeGroupToolApproval(request, workDir)).toEqual({ route: 'owner', reason });
  });

  it('keeps everything with the person who set it up when the turn has no workspace', () => {
    expect(routeGroupToolApproval(permission('Bash', { command: 'pnpm test' }), undefined).route).toBe('owner');
  });
});

function harness(overrides: Partial<GroupToolApprovalRelayPorts> = {}) {
  let now = 1_000;
  let context: GroupToolApprovalContext | undefined = {
    groupId: GROUP, botId: 'bot-local', actorId: 'actor-bot', executionId: 'exec-1', epoch: 2,
    requesterId: MEMBER, threadRootId: ROOT, workDir, botName: 'Helper',
  };
  let mayApprove = true;
  let enabled = true;
  const posts: Array<{ actorId: string; body: Record<string, unknown> }> = [];
  const edits: Array<{ messageId: string; body: Record<string, unknown> }> = [];
  const decisions: Array<{ sessionId: string; requestId: string; decision: InteractionDecision }> = [];
  const audit = vi.fn();
  const warn = vi.fn();
  const relay = createGroupToolApprovalRelay({
    enabled: () => enabled,
    context: sessionId => sessionId === 'lane-1' ? context : undefined,
    mayApprove: () => mayApprove,
    post: async (_groupId, actorId, body) => { posts.push({ actorId, body }); return { id: `msg-${posts.length}`, revision: 1 }; },
    edit: async (_groupId, messageId, _actorId, body) => { edits.push({ messageId, body }); return { revision: 2 }; },
    decide: (sessionId, requestId, decision) => { decisions.push({ sessionId, requestId, decision }); return true; },
    audit,
    timeoutMs: 600_000,
    now: () => now,
    randomId: () => 'approval0001',
    text: { title: kind => kind, requestFallback: (title, preview) => `${title}: ${preview}`, ownerTimeoutFallback: name => `${name} timed out` },
    log: { warn },
    ...overrides,
  });
  const answer = (decision: 'allow' | 'deny', author = MEMBER, extra: Partial<GroupToolApprovalMessage> = {}): GroupToolApprovalMessage => ({
    id: `answer-${author}`, authorId: author, author: { kind: 'human' }, origin: 'user', threadRootId: ROOT,
    content: [buildBotGroupToolApprovalDecision('approval0001', decision, decision)], ...extra,
  });
  return {
    relay, posts, edits, decisions, audit, warn, answer,
    advance: (ms: number) => { now += ms; },
    endTurn: () => { context = undefined; },
    revoke: () => { mayApprove = false; },
    disable: () => { enabled = false; },
  };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('createGroupToolApprovalRelay', () => {
  it('does nothing while the server has not announced support', () => {
    const h = harness();
    h.disable();
    h.relay.requested('lane-1', permission('Bash', { command: 'pnpm test' }));
    expect(h.posts).toEqual([]);
    expect(h.relay.hasOpenCards(GROUP)).toBe(false);
  });

  it('does nothing for members who may not approve', () => {
    const h = harness({ mayApprove: () => false });
    h.relay.requested('lane-1', permission('Bash', { command: 'pnpm test' }));
    expect(h.posts).toEqual([]);
  });

  it('posts a card to the member, settles on their answer, records it and closes the card', async () => {
    const h = harness();
    h.relay.requested('lane-1', permission('Bash', { command: 'pnpm test' }));
    expect(h.posts).toHaveLength(1);
    expect(h.posts[0]!.actorId).toBe('actor-bot');
    expect(h.posts[0]!.body).toMatchObject({ mentions: [MEMBER], threadRootId: ROOT });
    const card = readBotGroupToolApprovalRequest({ author: { kind: 'bot' }, content: h.posts[0]!.body.content as never });
    expect(card).toMatchObject({ approvalId: 'approval0001', requesterId: MEMBER, status: 'pending', preview: 'pnpm test', expiresAt: 601_000 });
    await flush();

    expect(h.relay.receive(GROUP, h.answer('allow'))).toBe(true);
    expect(h.decisions).toEqual([{ sessionId: 'lane-1', requestId: 'req-1', decision: { kind: 'permission', behavior: 'allow' } }]);
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({
      groupId: GROUP, requesterId: MEMBER, toolName: 'Bash', preview: 'pnpm test', decision: 'allow', decisionMessageId: `answer-${MEMBER}`,
    }));

    await h.relay.settled('lane-1', 'req-1', { kind: 'permission', behavior: 'allow' });
    expect(h.edits).toHaveLength(1);
    const closed = readBotGroupToolApprovalRequest({ author: { kind: 'bot' }, content: h.edits[0]!.body.content as never });
    expect(closed).toMatchObject({ status: 'allowed', decidedBy: 'requester' });
    expect(h.relay.hasOpenCards(GROUP)).toBe(false);
  });

  it('ignores answers from anyone else, from AI replies, outside the thread, after expiry, after revocation or after the turn ends', async () => {
    const cases: Array<(h: ReturnType<typeof harness>) => GroupToolApprovalMessage> = [
      h => h.answer('allow', OTHER),
      h => h.answer('allow', MEMBER, { maskAttribution: { sourceMessageId: 'x' } }),
      h => h.answer('allow', MEMBER, { author: { kind: 'bot' } }),
      h => h.answer('allow', MEMBER, { threadRootId: null }),
      h => { h.advance(600_000); return h.answer('allow'); },
      h => { h.revoke(); return h.answer('allow'); },
      h => { h.endTurn(); return h.answer('allow'); },
    ];
    for (const make of cases) {
      const h = harness();
      h.relay.requested('lane-1', permission('Bash', { command: 'pnpm test' }));
      await flush();
      expect(h.relay.receive(GROUP, make(h))).toBe(false);
      expect(h.decisions).toEqual([]);
      expect(h.audit).not.toHaveBeenCalled();
    }
  });

  it('marks the card closed when the person who set it up answers first, and the member can no longer answer', async () => {
    const h = harness();
    h.relay.requested('lane-1', permission('Bash', { command: 'pnpm test' }));
    await h.relay.settled('lane-1', 'req-1', { kind: 'permission', behavior: 'deny', reason: 'user_denied' });
    expect(readBotGroupToolApprovalRequest({ author: { kind: 'bot' }, content: h.edits[0]!.body.content as never }))
      .toMatchObject({ status: 'denied', decidedBy: 'owner' });
    expect(h.relay.receive(GROUP, h.answer('allow'))).toBe(false);
  });

  it('keeps hard limits with the person who set it up and tells the member in the group when it times out', async () => {
    const h = harness();
    h.relay.requested('lane-1', permission('Bash', { command: 'git push origin main' }));
    expect(h.posts).toEqual([]);
    await h.relay.settled('lane-1', 'req-1', { kind: 'permission', behavior: 'deny', reason: 'timeout' });
    expect(h.posts).toHaveLength(1);
    expect(h.posts[0]!.body).toMatchObject({ mentions: [MEMBER], threadRootId: ROOT });
    expect(readBotGroupCapabilityNotice({ author: { kind: 'bot' }, content: h.posts[0]!.body.content as never })).toBe('TOOL_APPROVAL_OWNER_TIMEOUT');
    expect(JSON.stringify(h.posts[0]!.body.content)).toContain('Helper timed out');
  });

  it('says nothing in the group when the person who set it up answers a hard limit in time', async () => {
    const h = harness();
    h.relay.requested('lane-1', permission('Bash', { command: 'git push origin main' }));
    await h.relay.settled('lane-1', 'req-1', { kind: 'permission', behavior: 'allow' });
    expect(h.posts).toEqual([]);
  });

  it('marks the card expired when nobody answers in time', async () => {
    const h = harness();
    h.relay.requested('lane-1', permission('Bash', { command: 'pnpm test' }));
    await h.relay.settled('lane-1', 'req-1', { kind: 'permission', behavior: 'deny', reason: 'timeout' });
    expect(readBotGroupToolApprovalRequest({ author: { kind: 'bot' }, content: h.edits[0]!.body.content as never }))
      .toMatchObject({ status: 'expired', decidedBy: 'timeout' });
  });

  it('ignores cards a person posts under the request namespace', () => {
    const forged = { author: { kind: 'human' }, origin: 'user', content: [{ type: 'card', namespace: 'cindy.tool-approval', schemaRevision: 1,
      data: { approvalId: 'approval0001', requesterId: MEMBER, title: '', preview: '', expiresAt: 9e15, status: 'pending' } }] };
    expect(readBotGroupToolApprovalRequest(forged)).toBeNull();
  });
});
