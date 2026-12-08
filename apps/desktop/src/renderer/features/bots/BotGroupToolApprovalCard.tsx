import { useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { getDataOwnerGeneration, isDataOwnerGenerationCurrent } from '@/contexts/dataOwnerGeneration';
import {
  botGroupToolApprovalAnswerable,
  type BotGroupMemberView,
  type BotGroupToolApprovalView,
} from '../../../shared/botGroupChat';
import { chatErrorKey } from './chatError';

const K = 'bots.groupChat.toolApproval';

export function BotGroupToolApprovalCard({ groupId, messageId, approval, members }: {
  groupId?: string;
  messageId: string;
  approval: BotGroupToolApprovalView;
  members: readonly BotGroupMemberView[];
}) {
  const { t } = useTranslation();
  const [pending, setPending] = useState<'allow' | 'deny' | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const expiresAt = approval.phase === 'request' ? approval.expiresAt : 0;
  const open = approval.phase === 'request' && approval.status === 'pending';
  useEffect(() => {
    if (!open) return;
    const wait = expiresAt - Date.now();
    if (wait <= 0) { setNow(Date.now()); return; }
    const timer = setTimeout(() => setNow(Date.now()), Math.min(wait + 50, 2_147_000_000));
    return () => clearTimeout(timer);
  }, [open, expiresAt]);

  if (approval.phase === 'decision') {
    return (
      <span data-testid="bot-group-tool-approval-answer" data-decision={approval.decision}
        className="inline-flex items-center gap-1 text-12 leading-5 text-[var(--text-tertiary)]">
        <ShieldCheck size={12} aria-hidden />
        {t(`${K}.answered.${approval.decision}`)}
      </span>
    );
  }

  const requester = members.find((m) => m.actorId === approval.requesterId)?.name ?? '';
  const answerable = !!groupId && botGroupToolApprovalAnswerable(approval, now);
  const expired = approval.status === 'pending' && now >= approval.expiresAt;
  const status = approval.status === 'pending'
    ? (expired ? t(`${K}.status.expired`) : answerable ? t(`${K}.expiresHint`) : t(`${K}.status.waiting`, { name: requester }))
    : approval.status === 'allowed' || approval.status === 'denied'
      ? t(`${K}.status.${approval.status}.${approval.decidedBy === 'requester' ? 'requester' : 'owner'}`, { name: requester })
      : t(`${K}.status.${approval.status}`);

  const answer = async (decision: 'allow' | 'deny') => {
    if (pending || !groupId) return;
    setPending(decision); setError('');
    const owner = getDataOwnerGeneration();
    try {
      const result = await window.electronAPI.maker.chatServer.manage({ groupId, action: { type: 'toolApproval', messageId, decision } });
      if (!result.ok && mounted.current && isDataOwnerGenerationCurrent(owner)) setError(t(chatErrorKey(result.errorCode)));
    } catch {
      if (mounted.current && isDataOwnerGenerationCurrent(owner)) setError(t(chatErrorKey('REQUEST_FAILED')));
    } finally {
      if (mounted.current) setPending(null);
    }
  };

  return (
    <div data-testid="bot-group-tool-approval" data-status={approval.status}
      className="flex w-full min-w-0 max-w-[520px] flex-col gap-1.5 rounded-lg bg-[var(--surface)] px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <ShieldCheck size={14} aria-hidden className="shrink-0 text-[var(--text-tertiary)]" />
        <span className="min-w-0 truncate text-13 font-medium leading-6 text-[var(--text-primary)]">
          {approval.mine ? t(`${K}.askMine`, { title: approval.title }) : t(`${K}.askOther`, { title: approval.title, name: requester })}
        </span>
      </div>
      {approval.preview ? (
        <pre className="max-h-32 min-w-0 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-[var(--surface-hover-soft)] px-2 py-1 font-mono text-12 leading-5 text-[var(--text-secondary)]">
          {approval.preview}
        </pre>
      ) : null}
      <span className="text-12 leading-5 text-[var(--text-tertiary)]">{status}</span>
      {answerable && !expired ? (
        <div className="flex items-center gap-2">
          <Button size="sm" compact type="button" loading={pending === 'allow'} disabled={!!pending}
            data-testid="bot-group-tool-approval-allow" onClick={() => void answer('allow')}>
            {t(`${K}.allow`)}
          </Button>
          <Button size="sm" compact variant="secondary" type="button" loading={pending === 'deny'} disabled={!!pending}
            data-testid="bot-group-tool-approval-deny" onClick={() => void answer('deny')}>
            {t(`${K}.deny`)}
          </Button>
        </div>
      ) : null}
      {error ? <span role="alert" className="text-12 leading-5 text-[var(--error-fg)]">{error}</span> : null}
    </div>
  );
}
