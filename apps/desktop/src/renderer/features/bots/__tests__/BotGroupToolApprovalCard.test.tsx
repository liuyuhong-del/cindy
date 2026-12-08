// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BotGroupMemberView, BotGroupToolApprovalView } from '../../../../shared/botGroupChat';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, values?: Record<string, string>) => values ? `${key} ${JSON.stringify(values)}` : key }),
}));

import { BotGroupToolApprovalCard } from '../BotGroupToolApprovalCard';

const manage = vi.fn();
const members = [
  { actorId: 'member-1', botId: 'member-1', actorKind: 'human', isSelf: false, name: 'Ann', role: 'member', status: 'active', avatar: '', avatarColor: '' },
] as BotGroupMemberView[];
const request = (patch: Partial<Extract<BotGroupToolApprovalView, { phase: 'request' }>> = {}): BotGroupToolApprovalView => ({
  phase: 'request', mine: true, approvalId: 'approval-0001', requesterId: 'member-1', title: 'Run a command', preview: 'npm test',
  expiresAt: Date.now() + 60_000, status: 'pending', ...patch,
});

beforeEach(() => {
  manage.mockReset().mockResolvedValue({ ok: true });
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: { maker: { chatServer: { manage } } } });
});
afterEach(cleanup);

it('sends the answer of the member the card is addressed to', async () => {
  render(<BotGroupToolApprovalCard groupId="group-1" messageId="card-1" approval={request()} members={members} />);
  expect(screen.getByText('npm test')).toBeTruthy();
  fireEvent.click(screen.getByTestId('bot-group-tool-approval-allow'));
  await waitFor(() => expect(manage).toHaveBeenCalledWith({ groupId: 'group-1', action: { type: 'toolApproval', messageId: 'card-1', decision: 'allow' } }));
});

it('shows a refused answer instead of failing silently', async () => {
  manage.mockResolvedValue({ ok: false, errorCode: 'ROLE_REQUIRED' });
  render(<BotGroupToolApprovalCard groupId="group-1" messageId="card-1" approval={request()} members={members} />);
  fireEvent.click(screen.getByTestId('bot-group-tool-approval-deny'));
  expect(await screen.findByRole('alert')).toBeTruthy();
});

it('shows no buttons to other members, after expiry, or once answered', () => {
  const { rerender } = render(<BotGroupToolApprovalCard groupId="group-1" messageId="card-1" approval={request({ mine: false })} members={members} />);
  expect(screen.queryByTestId('bot-group-tool-approval-allow')).toBeNull();
  expect(screen.getByTestId('bot-group-tool-approval').textContent).toContain('status.waiting');
  rerender(<BotGroupToolApprovalCard groupId="group-1" messageId="card-1" approval={request({ expiresAt: Date.now() - 1 })} members={members} />);
  expect(screen.queryByTestId('bot-group-tool-approval-allow')).toBeNull();
  expect(screen.getByTestId('bot-group-tool-approval').textContent).toContain('status.expired');
  rerender(<BotGroupToolApprovalCard groupId="group-1" messageId="card-1" approval={request({ status: 'denied', decidedBy: 'requester' })} members={members} />);
  expect(screen.queryByTestId('bot-group-tool-approval-deny')).toBeNull();
  expect(screen.getByTestId('bot-group-tool-approval').textContent).toContain('status.denied.requester');
  expect(manage).not.toHaveBeenCalled();
});

it('renders an answer as a short note', () => {
  render(<BotGroupToolApprovalCard messageId="answer-1" approval={{ phase: 'decision', approvalId: 'approval-0001', decision: 'deny' }} members={members} />);
  expect(screen.getByTestId('bot-group-tool-approval-answer').textContent).toContain('answered.deny');
});
