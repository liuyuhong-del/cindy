import type { BotModelRoute } from './botModelChain.js';

export type GroupBotProjectMode = 'follow' | 'project' | 'none';
export type GroupBotWhoCanAsk = 'all' | 'trusted';
export type GroupBotToolMembers = 'all' | 'selected';
export type GroupBotGuestPermission = 'chat' | 'read-only-project' | 'auto' | 'same-as-owner';
export type GroupBotModelAgentKind = 'claude-code' | 'codex' | 'pi' | 'acp';

export interface GroupBotModelRouteOverride {
  agentKind: GroupBotModelAgentKind;
  model: string;
  providerId?: string | null;
  effort?: string | null;
  fastMode?: boolean;
  modelGroup?: string | null;
  agentDeviceId?: string | null;
}

export function groupBotModelRoute(override: GroupBotModelRouteOverride): BotModelRoute {
  return {
    harness: override.agentKind === 'claude-code' ? 'claude' : override.agentKind,
    model: override.model,
    providerId: override.providerId ?? null,
    effort: override.effort ?? '',
    fastMode: override.fastMode ?? false,
    ...(override.agentDeviceId ? { agentDeviceId: override.agentDeviceId } : {}),
    ...(override.modelGroup ? { modelGroup: override.modelGroup } : {}),
  };
}

export interface GroupBotSettings {
  projectMode: GroupBotProjectMode;
  projectDir: string | null;
  modelRoute: GroupBotModelRouteOverride | null;
  systemPrompt: string;
  allowGuestMemory: boolean;
  whoCanAsk: GroupBotWhoCanAsk;
  trustedMemberIds: string[];
  guestPermission: GroupBotGuestPermission;
  toolMembers: GroupBotToolMembers;
  toolMemberIds: string[];
  toolSelfApproveIds: string[];
  idleGuestLimitEnabled: boolean;
  idleGuestLimitMax: number;
}

export interface GroupBotRuntimeState {
  consecutiveGuestReplies: number;
  guestPaused: boolean;
  lastOwnerSeq: string | null;
}

export interface GroupBotSettingsEntry {
  settings: GroupBotSettings;
  runtime: GroupBotRuntimeState;
}

export interface GroupBotProjectOption {
  path: string;
  name: string;
}

export interface GroupBotSelfApprovalRecord {
  at: number;
  requesterId: string;
  toolName: string;
  preview: string;
  decision: 'allow' | 'deny';
}

export interface GroupBotSettingsView {
  settings: GroupBotSettings;
  runtime: GroupBotRuntimeState;
  effectiveProjectDir: string | null;
  availableProjects: GroupBotProjectOption[];
  recentSelfApprovals?: GroupBotSelfApprovalRecord[];
}

export type GroupBotSettingsPatch = Partial<GroupBotSettings>;

export const GROUP_BOT_IDLE_LIMIT_DEFAULT = 5;
export const GROUP_BOT_IDLE_LIMIT_MIN = 1;
export const GROUP_BOT_IDLE_LIMIT_MAX = 50;
export const GROUP_BOT_SYSTEM_PROMPT_MAX_CHARS = 8_000;

export const DEFAULT_GROUP_BOT_SETTINGS: Readonly<GroupBotSettings> = Object.freeze({
  projectMode: 'follow',
  projectDir: null,
  modelRoute: null,
  systemPrompt: '',
  allowGuestMemory: false,
  whoCanAsk: 'all',
  trustedMemberIds: [],
  guestPermission: 'chat',
  toolMembers: 'all',
  toolMemberIds: [],
  toolSelfApproveIds: [],
  idleGuestLimitEnabled: false,
  idleGuestLimitMax: GROUP_BOT_IDLE_LIMIT_DEFAULT,
});

export const DEFAULT_GROUP_BOT_RUNTIME_STATE: Readonly<GroupBotRuntimeState> = Object.freeze({
  consecutiveGuestReplies: 0,
  guestPaused: false,
  lastOwnerSeq: null,
});

export function normalizeGroupBotSettings(raw?: Partial<GroupBotSettings> | null): GroupBotSettings {
  const projectMode: GroupBotProjectMode =
    raw?.projectMode === 'project' || raw?.projectMode === 'none' ? raw.projectMode : 'follow';
  const projectDir = projectMode === 'project' && typeof raw?.projectDir === 'string' && raw.projectDir.trim()
    ? raw.projectDir.trim()
    : null;
  const rawRoute = raw?.modelRoute;
  const modelRoute: GroupBotModelRouteOverride | null = rawRoute
    && (rawRoute.agentKind === 'claude-code' || rawRoute.agentKind === 'codex' || rawRoute.agentKind === 'pi' || rawRoute.agentKind === 'acp')
    && typeof rawRoute.model === 'string' && rawRoute.model.trim()
    ? {
        agentKind: rawRoute.agentKind,
        model: rawRoute.model.trim(),
        ...(typeof rawRoute.providerId === 'string' && rawRoute.providerId.trim() ? { providerId: rawRoute.providerId.trim() } : { providerId: null }),
        ...(typeof rawRoute.effort === 'string' && rawRoute.effort.trim() ? { effort: rawRoute.effort.trim() } : { effort: null }),
        ...(typeof rawRoute.agentDeviceId === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(rawRoute.agentDeviceId) ? { agentDeviceId: rawRoute.agentDeviceId } : {}),
        ...(typeof rawRoute.fastMode === 'boolean' ? { fastMode: rawRoute.fastMode } : {}),
        ...(typeof rawRoute.modelGroup === 'string' && rawRoute.modelGroup.trim() ? { modelGroup: rawRoute.modelGroup.trim() } : { modelGroup: null }),
      }
    : null;
  const systemPrompt = typeof raw?.systemPrompt === 'string'
    ? raw.systemPrompt.slice(0, GROUP_BOT_SYSTEM_PROMPT_MAX_CHARS)
    : '';
  const allowGuestMemory = raw?.allowGuestMemory === true;
  const whoCanAsk: GroupBotWhoCanAsk = raw?.whoCanAsk === 'trusted' ? 'trusted' : 'all';
  const trustedMemberIds = memberIdList(raw?.trustedMemberIds);
  const toolMembers: GroupBotToolMembers = raw?.toolMembers === 'selected' ? 'selected' : 'all';
  const toolMemberIds = memberIdList(raw?.toolMemberIds);
  const toolSelfApproveIds = toolMembers === 'selected'
    ? memberIdList(raw?.toolSelfApproveIds).filter(id => toolMemberIds.includes(id))
    : [];
  const guestPermission: GroupBotGuestPermission =
    raw?.guestPermission === 'read-only-project'
      || raw?.guestPermission === 'auto'
      || raw?.guestPermission === 'same-as-owner'
      ? raw.guestPermission
      : 'chat';
  const idleGuestLimitEnabled = raw?.idleGuestLimitEnabled === true;
  const parsedMax = typeof raw?.idleGuestLimitMax === 'number' && Number.isFinite(raw.idleGuestLimitMax)
    ? Math.trunc(raw.idleGuestLimitMax)
    : GROUP_BOT_IDLE_LIMIT_DEFAULT;
  const idleGuestLimitMax = Math.min(GROUP_BOT_IDLE_LIMIT_MAX, Math.max(GROUP_BOT_IDLE_LIMIT_MIN, parsedMax));
  return {
    projectMode: projectMode === 'project' && !projectDir ? 'follow' : projectMode,
    projectDir,
    modelRoute,
    systemPrompt,
    allowGuestMemory,
    whoCanAsk,
    trustedMemberIds,
    guestPermission,
    toolMembers,
    toolMemberIds,
    toolSelfApproveIds,
    idleGuestLimitEnabled,
    idleGuestLimitMax,
  };
}

function memberIdList(raw: unknown): string[] {
  return Array.isArray(raw)
    ? [...new Set(raw.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).map(id => id.trim()))]
    : [];
}

export function normalizeGroupBotRuntimeState(raw?: Partial<GroupBotRuntimeState> | null): GroupBotRuntimeState {
  const replies = typeof raw?.consecutiveGuestReplies === 'number' && Number.isFinite(raw.consecutiveGuestReplies)
    ? Math.max(0, Math.trunc(raw.consecutiveGuestReplies))
    : 0;
  const guestPaused = raw?.guestPaused === true;
  const lastOwnerSeq = typeof raw?.lastOwnerSeq === 'string' && /^\d+$/.test(raw.lastOwnerSeq)
    ? raw.lastOwnerSeq
    : null;
  return { consecutiveGuestReplies: replies, guestPaused, lastOwnerSeq };
}

export function groupBotGuestPolicyCode(permission: GroupBotGuestPermission): 'ro' | 'auto' | 'full' | undefined {
  if (permission === 'read-only-project') return 'ro';
  if (permission === 'auto') return 'auto';
  if (permission === 'same-as-owner') return 'full';
  return undefined;
}

export interface GroupBotGuestToolGrant {
  policy: 'ro' | 'auto' | 'full';
  delegated: boolean;
}

export function groupBotGuestToolGrant(
  settings: Pick<GroupBotSettings, 'guestPermission' | 'toolMembers' | 'toolMemberIds'>,
  requesterId: string | null | undefined,
): GroupBotGuestToolGrant | undefined {
  const policy = groupBotGuestPolicyCode(settings.guestPermission);
  if (!policy) return undefined;
  if (settings.toolMembers === 'all') return { policy, delegated: false };
  if (!requesterId || !settings.toolMemberIds.includes(requesterId)) return undefined;
  return { policy, delegated: policy === 'full' };
}

export function sameGroupBotGuestToolGrant(
  left: GroupBotGuestToolGrant | undefined,
  right: GroupBotGuestToolGrant | undefined,
): boolean {
  return left?.policy === right?.policy && !!left?.delegated === !!right?.delegated;
}

export function groupBotRequesterMayApprove(
  settings: Pick<GroupBotSettings, 'guestPermission' | 'toolMembers' | 'toolMemberIds' | 'toolSelfApproveIds'>,
  requesterId: string | null | undefined,
): boolean {
  if (!requesterId || settings.toolMembers !== 'selected') return false;
  if (!groupBotGuestToolGrant(settings, requesterId)) return false;
  return settings.toolSelfApproveIds.includes(requesterId);
}

export function groupBotNeedsServerToolsGrant(permission: GroupBotGuestPermission): boolean {
  return permission !== 'chat';
}
