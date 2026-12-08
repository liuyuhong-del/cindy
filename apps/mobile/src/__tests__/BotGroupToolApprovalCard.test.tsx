// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BotGroupToolApprovalView } from '@cindy/maker-shared/botGroupChat';
import { BotGroupToolApprovalCard } from '@/session/BotGroupToolApprovalCard';

vi.mock('react-native', () => {
  const View = ({ children, testID }: { children?: ReactNode; testID?: string }) => <div data-testid={testID}>{children}</div>;
  const Pressable = ({ children, testID, onPress, disabled }: { children?: ReactNode; testID?: string; onPress?: () => void; disabled?: boolean }) =>
    <button data-testid={testID} disabled={disabled} onClick={onPress}>{children}</button>;
  return { View, Pressable, Platform: { OS: 'ios', select: (value: Record<string, unknown>) => value.ios }, StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 } };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, string>) => values ? `${key} ${JSON.stringify(values)}` : key }) }));
vi.mock('@/theme', () => ({ useThemedStyles: () => ({}) }));
vi.mock('@/theme/monoFont', () => ({ monoFont: 'monospace' }));
vi.mock('@/components/AppText', () => ({
  Text: ({ children, testID }: { children: ReactNode; testID?: string }) => <span data-testid={testID}>{children}</span>,
}));

const request = (patch: Partial<Extract<BotGroupToolApprovalView, { phase: 'request' }>> = {}): BotGroupToolApprovalView => ({
  phase: 'request', mine: true, approvalId: 'approval-0001', requesterId: 'member-1', title: 'Run a command', preview: 'npm test',
  expiresAt: Date.now() + 60_000, status: 'pending', ...patch,
});

afterEach(cleanup);

it('lets the member the card is addressed to approve it', async () => {
  const onAnswer = vi.fn().mockResolvedValue(undefined);
  render(<BotGroupToolApprovalCard approval={request()} requesterName="Ann" onAnswer={onAnswer} />);
  fireEvent.click(screen.getByTestId('botGroup.toolApproval.allow'));
  await waitFor(() => expect(onAnswer).toHaveBeenCalledWith('allow'));
  expect(screen.getByText('npm test')).toBeTruthy();
});

it('shows no buttons to anyone else, and says who it is waiting for', () => {
  render(<BotGroupToolApprovalCard approval={request({ mine: false })} requesterName="Ann" onAnswer={vi.fn()} />);
  expect(screen.queryByTestId('botGroup.toolApproval.allow')).toBeNull();
  expect(screen.getByTestId('botGroup.toolApproval.status').textContent).toContain('status.waiting');
  expect(screen.getByTestId('botGroup.toolApproval.status').textContent).toContain('Ann');
});

it('shows no buttons once the card expired or was answered', () => {
  const { rerender } = render(<BotGroupToolApprovalCard approval={request({ expiresAt: Date.now() - 1 })} requesterName="Ann" onAnswer={vi.fn()} />);
  expect(screen.queryByTestId('botGroup.toolApproval.allow')).toBeNull();
  expect(screen.getByTestId('botGroup.toolApproval.status').textContent).toBe('groupChat.toolApproval.status.expired');
  rerender(<BotGroupToolApprovalCard approval={request({ status: 'allowed', decidedBy: 'owner' })} requesterName="Ann" onAnswer={vi.fn()} />);
  expect(screen.queryByTestId('botGroup.toolApproval.deny')).toBeNull();
  expect(screen.getByTestId('botGroup.toolApproval.status').textContent).toContain('status.allowed.owner');
});

it('shows no buttons when the server does not offer approvals', () => {
  render(<BotGroupToolApprovalCard approval={request()} requesterName="Ann" />);
  expect(screen.queryByTestId('botGroup.toolApproval.allow')).toBeNull();
});

it('explains a refused answer', async () => {
  const onAnswer = vi.fn().mockRejectedValue(new Error('ROLE_REQUIRED'));
  render(<BotGroupToolApprovalCard approval={request()} requesterName="Ann" onAnswer={onAnswer} />);
  fireEvent.click(screen.getByTestId('botGroup.toolApproval.deny'));
  expect((await screen.findByTestId('botGroup.toolApproval.error')).textContent).toBe('groupChat.errors.permissionDenied');
});
