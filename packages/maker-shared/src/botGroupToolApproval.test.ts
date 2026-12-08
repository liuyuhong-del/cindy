import { describe, expect, it } from 'vitest';
import {
  botGroupToolApprovalAnswerable,
  botGroupToolApprovalView,
  buildBotGroupToolApprovalCard,
  buildBotGroupToolApprovalDecision,
  readBotGroupToolApprovalDecision,
  readBotGroupToolApprovalRequest,
} from './botGroupChat';

const data = { approvalId: 'approval-0001', requesterId: 'member-1', title: 'Run a command', preview: 'npm test',
  expiresAt: 2_000, status: 'pending' as const };
const botCard = (patch: Record<string, unknown> = {}) => ({ author: { kind: 'bot' }, origin: 'bot',
  content: [buildBotGroupToolApprovalCard({ ...data, ...patch } as typeof data, 'fallback')] });
const answer = (patch: Record<string, unknown> = {}) => ({ author: { kind: 'human' }, origin: 'user',
  content: [buildBotGroupToolApprovalDecision('approval-0001', 'allow', 'Approve')], ...patch });

describe('group tool approval cards', () => {
  it('reads a request a buddy posted and the answer a person posted', () => {
    expect(readBotGroupToolApprovalRequest(botCard())).toMatchObject(data);
    expect(readBotGroupToolApprovalDecision(answer())).toEqual({ approvalId: 'approval-0001', decision: 'allow' });
  });

  it('ignores a request a person posted, or one with a malformed id or status', () => {
    expect(readBotGroupToolApprovalRequest({ ...botCard(), author: { kind: 'human' }, origin: 'user' })).toBeNull();
    expect(readBotGroupToolApprovalRequest({ ...botCard(), origin: 'system' })).toBeNull();
    expect(readBotGroupToolApprovalRequest(botCard({ approvalId: 'short' }))).toBeNull();
    expect(readBotGroupToolApprovalRequest(botCard({ approvalId: 'has spaces in it' }))).toBeNull();
    expect(readBotGroupToolApprovalRequest(botCard({ status: 'maybe' }))).toBeNull();
    expect(readBotGroupToolApprovalRequest(botCard({ expiresAt: 'soon' }))).toBeNull();
  });

  it('ignores answers from buddies, AI replies sent on someone\'s behalf, and system messages', () => {
    expect(readBotGroupToolApprovalDecision(answer({ author: { kind: 'bot' }, origin: 'bot' }))).toBeNull();
    expect(readBotGroupToolApprovalDecision(answer({ maskAttribution: { ownerName: 'Ann' } }))).toBeNull();
    expect(readBotGroupToolApprovalDecision(answer({ origin: 'system' }))).toBeNull();
  });

  it('clips long text so a card stays readable', () => {
    const read = readBotGroupToolApprovalRequest(botCard({ title: 't'.repeat(500), preview: 'p'.repeat(5_000) }))!;
    expect(read.title.length).toBeLessThanOrEqual(120);
    expect(read.preview.length).toBeLessThanOrEqual(600);
  });

  it('is answerable only by the member it is addressed to, while pending and before expiry', () => {
    const mine = botGroupToolApprovalView(botCard(), 'member-1');
    expect(botGroupToolApprovalAnswerable(mine, 1_000)).toBe(true);
    expect(botGroupToolApprovalAnswerable(mine, 2_000)).toBe(false);
    expect(botGroupToolApprovalAnswerable(botGroupToolApprovalView(botCard(), 'member-2'), 1_000)).toBe(false);
    expect(botGroupToolApprovalAnswerable(botGroupToolApprovalView(botCard({ status: 'allowed' }), 'member-1'), 1_000)).toBe(false);
    expect(botGroupToolApprovalView(answer(), 'member-1')).toEqual({ phase: 'decision', approvalId: 'approval-0001', decision: 'allow' });
  });
});
