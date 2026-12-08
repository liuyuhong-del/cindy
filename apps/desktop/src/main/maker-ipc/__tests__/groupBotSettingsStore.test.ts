import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ ownerRoot: '' }));
vi.mock('../../appSessionState.js', () => ({
  ownerScopedUserDataPath: (...segments: string[]) => path.join(state.ownerRoot, ...segments),
}));
vi.mock('../../mcp-integrations/projectManagementCore.js', () => ({
  validateGroupProjectDir: vi.fn(async (dir: string) => ({ ok: true, dir })),
}));
vi.mock('../botLinkedProjectStoreCore.js', () => ({
  readBotLinkedProjects: vi.fn(async () => []),
}));

import {
  noteGroupBotOwnerActivity,
  readAllGroupBotSettings,
  readGroupBotSettingsEntry,
  recordGroupBotGuestReply,
  resumeGroupBotGuests,
  saveGroupBotSettingsPatch,
} from '../groupBotSettingsStore';
import {
  DEFAULT_GROUP_BOT_SETTINGS,
  GROUP_BOT_IDLE_LIMIT_MAX,
  GROUP_BOT_IDLE_LIMIT_MIN,
  GROUP_BOT_SYSTEM_PROMPT_MAX_CHARS,
  groupBotGuestPolicyCode,
  groupBotGuestToolGrant,
  groupBotNeedsServerToolsGrant,
  groupBotRequesterMayApprove,
  normalizeGroupBotSettings,
  sameGroupBotGuestToolGrant,
} from '../../../shared/groupBotSettings';

const GROUP_ID = '11111111-1111-4111-8111-111111111111';
const BOT_ID = 'bot_test_1';

describe('groupBotSettingsStore', () => {
  beforeEach(() => {
    state.ownerRoot = mkdtempSync(path.join(os.tmpdir(), 'cindy-group-bot-settings-'));
  });

  afterEach(() => {
    if (state.ownerRoot) rmSync(state.ownerRoot, { recursive: true, force: true });
    state.ownerRoot = '';
  });

  it('returns defaults when no settings file exists yet', () => {
    const entry = readGroupBotSettingsEntry(GROUP_ID, BOT_ID);
    expect(entry.settings).toEqual(DEFAULT_GROUP_BOT_SETTINGS);
    expect(entry.runtime).toEqual({
      consecutiveGuestReplies: 0,
      guestPaused: false,
      lastOwnerSeq: null,
    });
  });

  it('persists patches atomically and normalizes bounds', () => {
    const saved = saveGroupBotSettingsPatch(GROUP_ID, BOT_ID, {
      projectMode: 'project',
      projectDir: '/repos/cindy',
      systemPrompt: 'Only answer Cindy questions.\nBe brief.',
      allowGuestMemory: true,
      whoCanAsk: 'trusted',
      trustedMemberIds: ['u1', 'u1', ' u2 ', ''],
      guestPermission: 'read-only-project',
      idleGuestLimitEnabled: true,
      idleGuestLimitMax: 5,
    });
    expect(saved.settings).toMatchObject({
      projectMode: 'project',
      projectDir: '/repos/cindy',
      systemPrompt: 'Only answer Cindy questions.\nBe brief.',
      allowGuestMemory: true,
      whoCanAsk: 'trusted',
      trustedMemberIds: ['u1', 'u2'],
      guestPermission: 'read-only-project',
      idleGuestLimitEnabled: true,
      idleGuestLimitMax: 5,
    });

    const reloaded = readAllGroupBotSettings(GROUP_ID);
    expect(reloaded[BOT_ID]?.settings).toEqual(saved.settings);
  });

  it('tracks consecutive guest replies, pauses at limit, resets on owner speech, and resumes manually', () => {
    saveGroupBotSettingsPatch(GROUP_ID, BOT_ID, {
      idleGuestLimitEnabled: true,
      idleGuestLimitMax: 2,
    });

    const afterFirst = recordGroupBotGuestReply(GROUP_ID, BOT_ID);
    expect(afterFirst.runtime.consecutiveGuestReplies).toBe(1);
    expect(afterFirst.runtime.guestPaused).toBe(false);

    const afterSecond = recordGroupBotGuestReply(GROUP_ID, BOT_ID);
    expect(afterSecond.runtime.consecutiveGuestReplies).toBe(2);
    expect(afterSecond.runtime.guestPaused).toBe(true);

    const afterOwner = noteGroupBotOwnerActivity(GROUP_ID, BOT_ID, '42');
    expect(afterOwner.runtime.consecutiveGuestReplies).toBe(0);
    expect(afterOwner.runtime.guestPaused).toBe(false);
    expect(afterOwner.runtime.lastOwnerSeq).toBe('42');

    recordGroupBotGuestReply(GROUP_ID, BOT_ID);
    const staleOwner = noteGroupBotOwnerActivity(GROUP_ID, BOT_ID, '42');
    expect(staleOwner.runtime.consecutiveGuestReplies).toBe(1);

    recordGroupBotGuestReply(GROUP_ID, BOT_ID);
    expect(readGroupBotSettingsEntry(GROUP_ID, BOT_ID).runtime.guestPaused).toBe(true);
    const resumed = resumeGroupBotGuests(GROUP_ID, BOT_ID);
    expect(resumed.runtime.consecutiveGuestReplies).toBe(0);
    expect(resumed.runtime.guestPaused).toBe(false);
  });

  it('normalizes invalid fields and maps guest permission tiers accurately', () => {
    const normalized = normalizeGroupBotSettings({
      projectMode: 'project',
      projectDir: '   ',
      idleGuestLimitMax: 999,
      systemPrompt: 'x'.repeat(GROUP_BOT_SYSTEM_PROMPT_MAX_CHARS + 50),
    });
    expect(normalized.projectMode).toBe('follow');
    expect(normalized.projectDir).toBeNull();
    expect(normalized.idleGuestLimitMax).toBe(GROUP_BOT_IDLE_LIMIT_MAX);
    expect(normalized.systemPrompt.length).toBe(GROUP_BOT_SYSTEM_PROMPT_MAX_CHARS);

    const lowClamp = normalizeGroupBotSettings({ idleGuestLimitMax: 0 });
    expect(lowClamp.idleGuestLimitMax).toBe(GROUP_BOT_IDLE_LIMIT_MIN);

    expect(groupBotGuestPolicyCode('chat')).toBeUndefined();
    expect(groupBotGuestPolicyCode('read-only-project')).toBe('ro');
    expect(groupBotGuestPolicyCode('auto')).toBe('auto');
    expect(groupBotGuestPolicyCode('same-as-owner')).toBe('full');

    expect(groupBotNeedsServerToolsGrant('chat')).toBe(false);
    expect(groupBotNeedsServerToolsGrant('read-only-project')).toBe(true);
    expect(groupBotNeedsServerToolsGrant('auto')).toBe(true);
    expect(groupBotNeedsServerToolsGrant('same-as-owner')).toBe(true);
  });

  it('keeps tool access for everyone who may ask until the user picks members', () => {
    const legacy = normalizeGroupBotSettings({ guestPermission: 'auto' });
    expect(legacy).toMatchObject({ toolMembers: 'all', toolMemberIds: [] });
    expect(groupBotGuestToolGrant(legacy, 'anyone')).toEqual({ policy: 'auto', delegated: false });
    expect(groupBotGuestToolGrant(normalizeGroupBotSettings({ guestPermission: 'same-as-owner' }), 'anyone'))
      .toEqual({ policy: 'full', delegated: false });
    expect(normalizeGroupBotSettings({ toolMembers: 'everyone' as never, toolMemberIds: ['a', 'a', ' ', 7 as never] }))
      .toMatchObject({ toolMembers: 'all', toolMemberIds: ['a'] });
  });

  it.each([
    { permission: 'chat', requester: 'granted', expected: undefined },
    { permission: 'read-only-project', requester: 'granted', expected: { policy: 'ro', delegated: false } },
    { permission: 'auto', requester: 'granted', expected: { policy: 'auto', delegated: false } },
    { permission: 'same-as-owner', requester: 'granted', expected: { policy: 'full', delegated: true } },
    { permission: 'same-as-owner', requester: 'other', expected: undefined },
    { permission: 'auto', requester: undefined, expected: undefined },
  ] as const)('grants $permission tools to $requester only when picked by the user', ({ permission, requester, expected }) => {
    const settings = normalizeGroupBotSettings({ guestPermission: permission, toolMembers: 'selected', toolMemberIds: ['granted'] });
    expect(groupBotGuestToolGrant(settings, requester)).toEqual(expected);
  });

  it('persists picked tool members and revokes them on uncheck', () => {
    const granted = saveGroupBotSettingsPatch(GROUP_ID, BOT_ID, {
      guestPermission: 'same-as-owner', toolMembers: 'selected', toolMemberIds: ['u1', ' u1 ', 'u2'],
    });
    expect(granted.settings).toMatchObject({ toolMembers: 'selected', toolMemberIds: ['u1', 'u2'] });
    const before = groupBotGuestToolGrant(readGroupBotSettingsEntry(GROUP_ID, BOT_ID).settings, 'u1');
    saveGroupBotSettingsPatch(GROUP_ID, BOT_ID, { toolMemberIds: ['u2'] });
    const after = groupBotGuestToolGrant(readGroupBotSettingsEntry(GROUP_ID, BOT_ID).settings, 'u1');
    expect(before).toEqual({ policy: 'full', delegated: true });
    expect(after).toBeUndefined();
    expect(sameGroupBotGuestToolGrant(before, after)).toBe(false);
    expect(sameGroupBotGuestToolGrant(before, { policy: 'full', delegated: false })).toBe(false);
    expect(sameGroupBotGuestToolGrant(before, { policy: 'full', delegated: true })).toBe(true);
  });

  it('lets only picked tool members approve their own requests, off by default', () => {
    expect(DEFAULT_GROUP_BOT_SETTINGS.toolSelfApproveIds).toEqual([]);
    const settings = normalizeGroupBotSettings({ guestPermission: 'auto', toolMembers: 'selected',
      toolMemberIds: ['u1', 'u2'], toolSelfApproveIds: ['u1', ' u1 ', 'u3', 7 as never] });
    expect(settings.toolSelfApproveIds).toEqual(['u1']);
    expect(groupBotRequesterMayApprove(settings, 'u1')).toBe(true);
    expect(groupBotRequesterMayApprove(settings, 'u2')).toBe(false);
    expect(groupBotRequesterMayApprove(settings, 'u3')).toBe(false);
    expect(groupBotRequesterMayApprove(settings, undefined)).toBe(false);
    expect(normalizeGroupBotSettings({ ...settings, toolMembers: 'all' }).toolSelfApproveIds).toEqual([]);
    expect(groupBotRequesterMayApprove(normalizeGroupBotSettings({ ...settings, guestPermission: 'chat' }), 'u1')).toBe(false);
  });

  it('drops the approval right when the member loses tool access', () => {
    saveGroupBotSettingsPatch(GROUP_ID, BOT_ID, { guestPermission: 'auto', toolMembers: 'selected', toolMemberIds: ['u1'], toolSelfApproveIds: ['u1'] });
    expect(groupBotRequesterMayApprove(readGroupBotSettingsEntry(GROUP_ID, BOT_ID).settings, 'u1')).toBe(true);
    saveGroupBotSettingsPatch(GROUP_ID, BOT_ID, { toolMemberIds: [] });
    const after = readGroupBotSettingsEntry(GROUP_ID, BOT_ID).settings;
    expect(after.toolSelfApproveIds).toEqual([]);
    expect(groupBotRequesterMayApprove(after, 'u1')).toBe(false);
  });
});
