import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { botGroupToolApprovalAnswerable, type BotGroupToolApprovalView } from '@cindy/maker-shared/botGroupChat';
import { Text } from '@/components/AppText';
import { useThemedStyles, type ThemeColors } from '@/theme';
import { monoFont } from '@/theme/monoFont';
import { fontWeight, lineHeight, radius, spacing, typeScale } from '@/theme/tokens';

type Decision = 'allow' | 'deny';

function errorKey(error: unknown) {
  const code = error instanceof Error ? error.message : '';
  if (code === 'ROLE_REQUIRED') return 'groupChat.errors.permissionDenied';
  if (code === 'OPERATION_CONFLICT') return 'groupChat.toolApproval.status.expired';
  return 'groupChat.errors.serviceError';
}

export function BotGroupToolApprovalCard({ approval, requesterName, onAnswer }: {
  approval: BotGroupToolApprovalView;
  requesterName: string;
  onAnswer?: (decision: Decision) => Promise<void>;
}) {
  const { t } = useTranslation();
  const styles = useThemedStyles(makeStyles);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<Decision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const expiresAt = approval.phase === 'request' ? approval.expiresAt : 0;
  useEffect(() => {
    if (!expiresAt) return;
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) { setNow(Date.now()); return; }
    const timer = setTimeout(() => setNow(Date.now()), Math.min(remaining + 50, 2_147_000_000));
    return () => clearTimeout(timer);
  }, [expiresAt]);
  if (approval.phase !== 'request') return null;
  const name = requesterName;
  const answerable = !!onAnswer && botGroupToolApprovalAnswerable(approval, now);
  const expired = approval.status === 'expired' || (approval.status === 'pending' && now >= approval.expiresAt);
  const status = approval.status === 'allowed' || approval.status === 'denied'
    ? t(`groupChat.toolApproval.status.${approval.status}.${approval.decidedBy === 'requester' ? 'requester' : 'owner'}`, { name })
    : expired ? t('groupChat.toolApproval.status.expired')
      : approval.status === 'cancelled' ? t('groupChat.toolApproval.status.cancelled')
        : approval.mine ? t('groupChat.toolApproval.expiresHint') : t('groupChat.toolApproval.status.waiting', { name });
  const answer = (decision: Decision) => {
    if (!onAnswer || busy) return;
    setBusy(decision);
    setError(null);
    onAnswer(decision).catch(cause => setError(errorKey(cause))).finally(() => setBusy(null));
  };
  return <View style={styles.card} testID="botGroup.toolApproval" accessibilityLabel={`${approval.title} · ${status}`}>
    <Text style={styles.title}>{approval.mine
      ? t('groupChat.toolApproval.askMine', { title: approval.title })
      : t('groupChat.toolApproval.askOther', { title: approval.title, name })}</Text>
    {approval.preview ? <Text numberOfLines={8} style={styles.preview}>{approval.preview}</Text> : null}
    <Text style={styles.status} testID="botGroup.toolApproval.status">{status}</Text>
    {answerable && !expired ? <View style={styles.actions}>
      <Pressable accessibilityRole="button" testID="botGroup.toolApproval.deny" disabled={!!busy} onPress={() => answer('deny')}
        style={({ pressed }) => [styles.button, pressed && styles.pressed, !!busy && styles.disabled]}>
        <Text style={styles.buttonText}>{t('groupChat.toolApproval.deny')}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" testID="botGroup.toolApproval.allow" disabled={!!busy} onPress={() => answer('allow')}
        style={({ pressed }) => [styles.button, styles.primary, pressed && styles.pressed, !!busy && styles.disabled]}>
        <Text style={[styles.buttonText, styles.primaryText]}>{t('groupChat.toolApproval.allow')}</Text>
      </Pressable>
    </View> : null}
    {error ? <Text style={styles.error} testID="botGroup.toolApproval.error">{t(error)}</Text> : null}
  </View>;
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  card: { alignSelf: 'stretch', gap: spacing.xs, backgroundColor: colors.surfaceElevated, borderColor: colors.border,
    borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.container, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  title: { color: colors.textPrimary, fontSize: typeScale.body, lineHeight: lineHeight.body, fontWeight: fontWeight.medium },
  preview: { color: colors.textSecondary, fontSize: typeScale.footnote, lineHeight: lineHeight.caption, fontFamily: monoFont },
  status: { color: colors.textTertiary, fontSize: typeScale.caption, lineHeight: lineHeight.caption },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm, marginTop: spacing.xs },
  button: { minHeight: 36, paddingHorizontal: spacing.md, justifyContent: 'center', borderRadius: radius.container,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.borderStrong },
  primary: { backgroundColor: colors.cta, borderColor: colors.cta },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.5 },
  buttonText: { color: colors.textPrimary, fontSize: typeScale.footnote, fontWeight: fontWeight.medium },
  primaryText: { color: colors.ctaText },
  error: { color: colors.errorText, fontSize: typeScale.caption, lineHeight: lineHeight.caption },
});
