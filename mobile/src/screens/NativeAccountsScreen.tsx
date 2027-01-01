import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Page } from '../components/Page';
import { Card, Hint, PrimaryButton, SectionLabel } from '../components/UI';
import { Bloub } from '../components/Bloub';
import { BotAvatar, type BotAvatarStyle } from '../components/BotAvatar';
import { ImeTextInput } from '../components/ImeTextInput';
import { MuseLiveAvatar } from '../components/MuseLiveAvatar';
import { BrandGlyph, PlatformIconTile, PlatformTagPill, type BrandKind } from '../components/PlatformIcons';
import { PhoneIcon, PhoneOffIcon } from '../components/Icons';
import type { BloubShape } from '../bloubFrames';
import { diagnoseCueAccount, diagnoseMuseAccount, type AccountHealthReport } from '../accountDiagnostics';
import { cueNative } from '../cueNative';
import {
  getMuseApprovalPolicy,
  hydrateMuseApprovalPolicies,
  setMuseApprovalPolicy,
  subscribeMuseApprovalPolicies,
  type MuseApprovalPolicy,
} from '../museApprovalPolicy';
import { fetchMuseInvite, type MuseInviteInfo } from '../museInvite';
import { isMuseLazySessionId, MUSE_LAZY_SESSION_ID, museNative } from '../museNative';
import { formatCookiesForExport, type CookieExportFormat } from '../nativeCredentials';
import { nativeAccountHeadingInfo } from '../nativeAccountIdentity';
import { useStore } from '../store';
import { t, useTranslation } from '../i18n';
import {
  backfillMuseAccountEmail,
  canonicalNativeBindingId,
  deleteNativeAccountDirectoryItem,
  ensureNativeBindingsForAccount,
  hasNativeSession,
  isNativeAccountConnected,
  nativeAccountTargets,
  nativeQuotaLabel,
  nativeQuotaRemainingPercent,
  persistNativeBinding,
  readNativeAccountDirectory,
  readNativeBindings,
  refreshMuseAccountVoiceCapability,
  refreshNativeAccountQuota,
  signOutNativeAccountDirectoryItem,
  syncNativeAccountDirectoryItem,
  updateNativeAccountNote,
  updateNativeBotPresentation,
  type NativeBinding,
  type NativeProvider,
} from '../nativeAgents';
import {
  DEFAULT_NATIVE_PROXY_CONFIG,
  formatNativeProxyAddress,
  parseNativeProxyInput,
  readNativeProxyConfig,
  saveNativeProxyConfig,
  type NativeProxyConfig,
  type NativeProxyScheme,
} from '../nativeProxy';
import { SHAPES } from '../data';
import type { RootStackParamList } from '../nav';
import { useAppNavigation } from '../nav';
import { useTheme } from '../theme';
import { mergeCodexSidebar, orderCodexSidebar } from '../codexSupervisor';
import type { CodexSidebar, CodexSupervisorStatus } from '../codexSupervisor';
import { departmentAccent, readDepartments, sameDepartmentName } from '../departments';

type AccountRow = Awaited<ReturnType<typeof readNativeAccountDirectory>>[number];
type AccountFilter = 'all' | 'cue' | 'muse' | 'codex';
type BotDraft = {
  provider: NativeProvider;
  accountId: string;
  agentId?: string;
  binding: NativeBinding;
  name: string;
  section: string;
  shape: BloubShape;
  color: string;
  avatarStyle: BotAvatarStyle;
  note?: string;
};

const ACCOUNT_QUOTA_AUTO_REFRESH_AT = new Map<string, number>();
const ACCOUNT_VOICE_CAP_AUTO_REFRESH_AT = new Map<string, number>();
const ACCOUNT_QUOTA_AUTO_REFRESH_TTL_MS = 10 * 60_000;
const ACCOUNT_VOICE_CAP_AUTO_REFRESH_TTL_MS = 30 * 60_000;

const PROXY_PRESETS: Array<{ label: string; scheme: NativeProxyScheme; value: string }> = [
  { label: 'Shadowrocket (1082)', scheme: 'http', value: 'http://127.0.0.1:1082' },
  { label: 'Clash / Stash (7890)', scheme: 'http', value: 'http://127.0.0.1:7890' },
  { label: 'Surge (6152)', scheme: 'http', value: 'http://127.0.0.1:6152' },
  { label: 'SOCKS5 (1080)', scheme: 'socks5', value: 'socks5://127.0.0.1:1080' },
];

export function NativeAccountsScreen({ route }: NativeStackScreenProps<RootStackParamList, 'NativeAccounts'>) {
  useTranslation();
  const navigation = useAppNavigation();
  const { C, scheme } = useTheme();
  const isDark = scheme === 'dark';
  const { bots, addBot, updateBot, removeBot, reloadNativeBindings, connection, loadCodexStatus, loadCodexChats } = useStore();
  const focused = useIsFocused();
  const [filter, setFilter] = useState<AccountFilter>('all');
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [creatingAccountId, setCreatingAccountId] = useState<string | null>(null);
  const [creatingHint, setCreatingHint] = useState('');
  const [syncingAccountKey, setSyncingAccountKey] = useState<string | null>(null);
  const [confirmSignOutKey, setConfirmSignOutKey] = useState<string | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [accountStatusMessage, setAccountStatusMessage] = useState('');
  const [editingNoteKey, setEditingNoteKey] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [draft, setDraft] = useState<BotDraft | null>(null);
  const [departmentOptions, setDepartmentOptions] = useState<string[]>([]);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [draftErrorAccountKey, setDraftErrorAccountKey] = useState('');
  const [proxyExpanded, setProxyExpanded] = useState(false);
  const [proxyConfig, setProxyConfig] = useState<NativeProxyConfig>(DEFAULT_NATIVE_PROXY_CONFIG);
  const [proxyScheme, setProxyScheme] = useState<NativeProxyScheme>('http');
  const [proxyInput, setProxyInput] = useState('');
  const [proxySaving, setProxySaving] = useState(false);
  const [proxyFeedback, setProxyFeedback] = useState('');
  const [proxyError, setProxyError] = useState('');
  const [diagnosticsByKey, setDiagnosticsByKey] = useState<Record<string, AccountHealthReport>>({});
  const [diagnosingKey, setDiagnosingKey] = useState<string | null>(null);
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [exportBusyKey, setExportBusyKey] = useState<string | null>(null);
  const [exportFeedbackByKey, setExportFeedbackByKey] = useState<Record<string, string>>({});
  const [warmPoolLimit, setWarmPoolLimit] = useState<number>(2);
  const [voicePreferTcp, setVoicePreferTcp] = useState<boolean>(false);
  const [policyFeedback, setPolicyFeedback] = useState<string>('');
  const [inviteOpenKey, setInviteOpenKey] = useState<string | null>(null);
  const [inviteLoadingKey, setInviteLoadingKey] = useState<string | null>(null);
  const [inviteByKey, setInviteByKey] = useState<Record<string, MuseInviteInfo>>({});
  const [inviteErrorByKey, setInviteErrorByKey] = useState<Record<string, string>>({});
  const [inviteFeedbackByKey, setInviteFeedbackByKey] = useState<Record<string, string>>({});
  const [, setPolicyTick] = useState(0);
  const [codexSidebar, setCodexSidebar] = useState<CodexSidebar | null>(null);
  const [codexStatus, setCodexStatus] = useState<CodexSupervisorStatus | null>(null);
  const [codexLoading, setCodexLoading] = useState(false);
  const [codexError, setCodexError] = useState('');
  const [codexStatusError, setCodexStatusError] = useState('');
  const [openCodexProjects, setOpenCodexProjects] = useState<Record<string, boolean>>({});
  const codexScope = useMemo(() => ({ url: connection.url, active: focused && connection.status === 'connected' }), [connection.status, connection.url, focused]);
  const liveCodexScope = useRef<typeof codexScope | null>(null);
  const codexChatsPending = useRef<symbol | null>(null);
  const codexStatusPending = useRef<symbol | null>(null);
  const museEmailBackfillAttemptedRef = useRef<Set<string>>(new Set());
  const hasLoadedOnceRef = useRef(false);

  const surface = C.cardRaised;
  const activePillBg = isDark ? '#f3f4f6' : '#111315';
  const activePillInk = isDark ? '#111315' : '#ffffff';
  const subtlePillBg = isDark ? 'rgba(255,255,255,0.06)' : '#f4f6fa';
  const bluePillBg = isDark ? 'rgba(59,130,246,0.18)' : '#e8f1ff';
  const bluePillInk = isDark ? '#7db4ff' : '#2563eb';
  const emeraldBg = isDark ? 'rgba(16,185,129,0.18)' : '#e6f9f0';
  const emeraldInk = isDark ? '#34d399' : '#059669';
  const redSoftBg = isDark ? 'rgba(239,68,68,0.16)' : '#fef2f2';
  const cardShadow = isDark
    ? {}
    : { shadowColor: '#0f172a', shadowOpacity: 0.045, shadowRadius: 10, shadowOffset: { width: 0, height: 2 } };
  const pillShadow = isDark
    ? {}
    : { shadowColor: '#0f172a', shadowOpacity: 0.035, shadowRadius: 6, shadowOffset: { width: 0, height: 1 } };

  const refresh = useCallback(async () => {
    if (!hasLoadedOnceRef.current) setLoading(true);
    try {
      const [directory, savedProxy, poolStatus, preferTcp] = await Promise.all([
        readNativeAccountDirectory(),
        readNativeProxyConfig().catch(() => DEFAULT_NATIVE_PROXY_CONFIG),
        museNative.getWarmPoolStatus?.().catch(() => ({ limit: 2, warmAccountIds: [], warmCount: 0 })) ?? Promise.resolve({ limit: 2, warmAccountIds: [], warmCount: 0 }),
        museNative.getOfficialVoicePreferTcp?.().catch(() => false) ?? Promise.resolve(false),
      ]);
      setAccounts(directory);
      setProxyConfig(savedProxy);
      setProxyScheme(savedProxy.scheme);
      setProxyInput(savedProxy.host ? formatNativeProxyAddress(savedProxy) : '');
      if (typeof poolStatus?.limit === 'number' && poolStatus.limit >= 1) {
        setWarmPoolLimit(poolStatus.limit);
      }
      setVoicePreferTcp(Boolean(preferTcp));
      hasLoadedOnceRef.current = true;
    } finally {
      setLoading(false);
    }
  }, []);

  const runAccountDiagnostics = useCallback(async (provider: NativeProvider, account: AccountRow) => {
    const rowKey = `${provider}:${account.accountId}`;
    if (diagnosingKey === rowKey) return;
    setDiagnosingKey(rowKey);
    try {
      const report = provider === 'muse'
        ? await diagnoseMuseAccount(account.accountId)
        : await diagnoseCueAccount(account.accountId);
      setDiagnosticsByKey(current => ({ ...current, [rowKey]: report }));
    } finally {
      setDiagnosingKey(current => (current === rowKey ? null : current));
    }
  }, [diagnosingKey]);

  const copyExportedCookies = useCallback(async (provider: NativeProvider, account: AccountRow, format: CookieExportFormat) => {
    const rowKey = `${provider}:${account.accountId}`;
    if (exportBusyKey === rowKey) return;
    setExportBusyKey(rowKey);
    setExportFeedbackByKey(current => ({ ...current, [rowKey]: '' }));
    try {
      const cookies = provider === 'muse'
        ? await (museNative.exportSessionCookies?.(account.accountId) ?? Promise.resolve([]))
        : await (cueNative.exportSessionCookies?.(account.accountId) ?? Promise.resolve([]));
      if (!cookies || !cookies.length) {
        setExportFeedbackByKey(current => ({ ...current, [rowKey]: t('当前账号暂无可导出的会话 Cookie，请先完成登录。') }));
        return;
      }
      const normalized = cookies.map(c => ({
        name: c.name,
        value: c.value,
        domain: c.domain || (provider === 'muse' ? '.muse.ai' : '.cue.im'),
        path: c.path || '/',
        ...(typeof c.expires === 'number' ? { expires: c.expires } : {}),
        ...(typeof c.secure === 'boolean' ? { secure: c.secure } : {}),
        ...(typeof c.httpOnly === 'boolean' ? { httpOnly: c.httpOnly } : {}),
      }));
      const formatted = formatCookiesForExport(normalized, format);
      await Clipboard.setStringAsync(formatted);
      const label = format === 'json' ? 'JSON' : format === 'header' ? t('Cookie 请求头') : 'Netscape';
      setExportFeedbackByKey(current => ({
        ...current,
        [rowKey]: t('已复制 {0} 格式 Cookie（{1} 项）', { '0': label, '1': String(normalized.length) }),
      }));
    } catch (error) {
      setExportFeedbackByKey(current => ({
        ...current,
        [rowKey]: error instanceof Error ? error.message : t('导出 Cookie 失败，请重试。'),
      }));
    } finally {
      setExportBusyKey(current => (current === rowKey ? null : current));
    }
  }, [exportBusyKey]);

  const updateWarmPoolLimit = useCallback(async (limit: number) => {
    setWarmPoolLimit(limit);
    try {
      const next = await museNative.setWarmPoolLimit?.(limit);
      if (next && typeof next.limit === 'number') setWarmPoolLimit(next.limit);
      setPolicyFeedback(t('已将 Muse 同 IP 并发保活上限设为 {0} 个账号。', { '0': String(limit) }));
    } catch {}
  }, []);

  const toggleVoicePreferTcp = useCallback(async () => {
    const target = !voicePreferTcp;
    setVoicePreferTcp(target);
    try {
      const confirmed = await museNative.setOfficialVoicePreferTcp?.(target);
      if (typeof confirmed === 'boolean') setVoicePreferTcp(confirmed);
      setPolicyFeedback(target ? t('已开启 Muse 语音通话优先 ICE-TCP 穿透。') : t('已恢复 Muse 语音通话自动传输策略（UDP 优先，受阻自动切 TCP）。'));
    } catch {}
  }, [voicePreferTcp]);

  const loadAccountInvite = useCallback(async (accountId: string, generate = false) => {
    const rowKey = `muse:${accountId}`;
    if (inviteLoadingKey === rowKey) return;
    setInviteLoadingKey(rowKey);
    setInviteErrorByKey(curr => ({ ...curr, [rowKey]: '' }));
    if (generate) setInviteFeedbackByKey(curr => ({ ...curr, [rowKey]: '' }));
    try {
      const info = await fetchMuseInvite(accountId, generate);
      setInviteByKey(curr => ({ ...curr, [rowKey]: info }));
      if (generate && info.code) {
        setInviteFeedbackByKey(curr => ({ ...curr, [rowKey]: t('已生成新邀请码：{0}', { '0': info.code! }) }));
      }
    } catch (error) {
      setInviteErrorByKey(curr => ({
        ...curr,
        [rowKey]: error instanceof Error ? error.message : t('读取邀请码失败，请重试。'),
      }));
    } finally {
      setInviteLoadingKey(curr => (curr === rowKey ? null : curr));
    }
  }, [inviteLoadingKey]);

  const copyInviteField = useCallback(async (accountId: string, text: string, label: string) => {
    const rowKey = `muse:${accountId}`;
    if (!text) return;
    await Clipboard.setStringAsync(text);
    setInviteFeedbackByKey(curr => ({ ...curr, [rowKey]: t('已复制{0}', { '0': label }) }));
  }, []);

  useEffect(() => {
    void hydrateMuseApprovalPolicies();
    return subscribeMuseApprovalPolicies(() => setPolicyTick(v => v + 1));
  }, []);

  useEffect(() => {
    if (focused) void refresh();
  }, [focused, refresh]);

  const accountsRef = useRef<AccountRow[]>(accounts);
  accountsRef.current = accounts;
  const connectedAccountsSignature = useMemo(
    () => accounts
      .filter(isNativeAccountConnected)
      .map(row => `${row.provider}:${row.accountId}`)
      .sort()
      .join('|'),
    [accounts],
  );

  useEffect(() => {
    if (!focused || Platform.OS !== 'ios' || !connectedAccountsSignature) return;
    let active = true;
    const sleep = (ms: number) => new Promise<void>(resolve => {
      const timer = setTimeout(resolve, ms);
      pendingTimers.push(timer);
    });
    const pendingTimers: Array<ReturnType<typeof setTimeout>> = [];

    void (async () => {
      // Wait briefly for navigation & screen settle before starting background refreshes.
      await sleep(400);
      if (!active) return;

      const snapshot = accountsRef.current;
      let quotaChanged = false;
      let directoryChanged = false;

      // 1) Sequential quota refresh (concurrency = 1) with 10-min per-account cooldown.
      if (typeof refreshNativeAccountQuota === 'function') {
        for (const row of snapshot) {
          if (!active) return;
          if (!isNativeAccountConnected(row)) continue;
          const key = `${row.provider}:${row.accountId}`;
          const lastAt = ACCOUNT_QUOTA_AUTO_REFRESH_AT.get(key) || 0;
          if (Date.now() - lastAt < ACCOUNT_QUOTA_AUTO_REFRESH_TTL_MS) continue;
          ACCOUNT_QUOTA_AUTO_REFRESH_AT.set(key, Date.now());
          const changed = await refreshNativeAccountQuota(row.provider, row.accountId).catch(() => false);
          if (changed) {
            quotaChanged = true;
            directoryChanged = true;
          }
          if (!active) return;
          await sleep(700);
        }
      }

      // 2) Voice capability refresh ONLY for Muse accounts lacking a cached boolean capability.
      if (typeof refreshMuseAccountVoiceCapability === 'function') {
        for (const row of snapshot) {
          if (!active) return;
          if (row.provider !== 'muse' || !isNativeAccountConnected(row)) continue;
          if (typeof row.voiceCallEnabled === 'boolean') continue;
          const lastAt = ACCOUNT_VOICE_CAP_AUTO_REFRESH_AT.get(row.accountId) || 0;
          if (Date.now() - lastAt < ACCOUNT_VOICE_CAP_AUTO_REFRESH_TTL_MS) continue;
          ACCOUNT_VOICE_CAP_AUTO_REFRESH_AT.set(row.accountId, Date.now());
          const changed = await refreshMuseAccountVoiceCapability(row.accountId).catch(() => false);
          if (changed) directoryChanged = true;
          if (!active) return;
          await sleep(700);
        }
      }

      // 3) Email backfill for at most 2 Muse accounts per visit, sequentially.
      let backfilled = 0;
      for (const row of snapshot) {
        if (!active || backfilled >= 2) break;
        if (row.provider !== 'muse' || !isNativeAccountConnected(row)) continue;
        if (row.email || row.linkedBots?.some(b => b.accountEmail)) continue;
        if (museEmailBackfillAttemptedRef.current.has(row.accountId)) continue;
        museEmailBackfillAttemptedRef.current.add(row.accountId);
        backfilled += 1;
        const result = await backfillMuseAccountEmail(row.accountId).catch(() => undefined);
        if (result) directoryChanged = true;
        if (!active) return;
        await sleep(700);
      }

      if (!active) return;
      if (directoryChanged) {
        const next = await readNativeAccountDirectory().catch(() => null);
        if (active && next) setAccounts(next);
      }
      if (active && quotaChanged) {
        void reloadNativeBindings().catch(() => undefined);
      }
    })();

    return () => {
      active = false;
      pendingTimers.forEach(timer => clearTimeout(timer));
    };
  }, [connectedAccountsSignature, focused, reloadNativeBindings]);

  const refreshCodexChats = useCallback(async (cursor?: string) => {
    if (!codexScope.active || liveCodexScope.current !== codexScope || codexChatsPending.current || typeof loadCodexChats !== 'function') return;
    const request = Symbol();
    codexChatsPending.current = request;
    const current = () => liveCodexScope.current === codexScope && codexChatsPending.current === request;
    setCodexLoading(true); setCodexError('');
    try {
      const page = await loadCodexChats(cursor);
      if (!current()) return;
      const sidebar: CodexSidebar = Array.isArray(page) ? { threads: page, sections: [], projects: [] } : page;
      setCodexSidebar(existing => cursor ? mergeCodexSidebar(existing, sidebar, true) : sidebar);
      if (sidebar.historyUnavailable) setCodexError(t('部分 Codex 历史会话暂不可用。'));
    } catch (error) {
      if (current()) setCodexError(error instanceof Error ? error.message : t('无法读取 Codex 项目和会话。'));
    } finally {
      if (current()) { codexChatsPending.current = null; setCodexLoading(false); }
    }
  }, [codexScope, loadCodexChats]);

  const refreshCodexStatus = useCallback(async () => {
    if (!codexScope.active || liveCodexScope.current !== codexScope || codexStatusPending.current || typeof loadCodexStatus !== 'function') return;
    const request = Symbol();
    codexStatusPending.current = request;
    const current = () => liveCodexScope.current === codexScope && codexStatusPending.current === request;
    setCodexStatusError('');
    try {
      const status = await loadCodexStatus();
      if (current()) setCodexStatus(status);
    } catch (error) {
      if (current()) setCodexStatusError(error instanceof Error ? error.message : t('无法读取监督状态。'));
    } finally {
      if (current()) codexStatusPending.current = null;
    }
  }, [codexScope, loadCodexStatus]);

  useLayoutEffect(() => {
    setCodexSidebar(null);
    setCodexStatus(null);
    setCodexError('');
    setCodexStatusError('');
    setOpenCodexProjects({});
  }, [connection.url]);

  useLayoutEffect(() => {
    liveCodexScope.current = codexScope;
    setCodexLoading(false);
    if (!codexScope.active) {
      setCodexSidebar(null);
      setCodexStatus(null);
      setCodexError('');
      setCodexStatusError('');
      setOpenCodexProjects({});
    }
    return () => {
      liveCodexScope.current = null;
      codexChatsPending.current = null;
      codexStatusPending.current = null;
    };
  }, [codexScope]);

  useEffect(() => {
    if (!draft) return;
    let active = true;
    void readDepartments(bots)
      .then(list => { if (active) setDepartmentOptions(list); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [bots, draft?.provider, draft?.accountId, draft?.agentId]);

  useEffect(() => {
    void refreshCodexChats();
    void refreshCodexStatus();
  }, [refreshCodexChats, refreshCodexStatus]);

  const openProvider = (
    provider: NativeProvider,
    accountId?: string,
    storeId?: string,
    addAccount = false,
    loginMethod?: 'web' | 'safari' | 'import',
  ) => {
    if (provider === 'cue') {
      navigation.navigate('CueAgents', { accountId, storeId, addAccount, loginMethod });
    } else {
      navigation.navigate('MuseAgents', {
        accountId,
        storeId,
        addAccount,
        loginMethod: loginMethod === 'import' ? 'import' : 'web',
      });
    }
  };

  const saveAccountNote = useCallback((provider: NativeProvider, accountId: string) => {
    if (savingNote) return;
    setSavingNote(true);
    void updateNativeAccountNote(provider, accountId, noteDraft)
      .then(async () => {
        await reloadNativeBindings();
        setAccounts(await readNativeAccountDirectory());
        setEditingNoteKey(null);
        setNoteDraft('');
      })
      .finally(() => setSavingNote(false));
  }, [noteDraft, reloadNativeBindings, savingNote]);

  const findExistingBotForDraft = useCallback((candidate: Pick<BotDraft, 'provider' | 'accountId' | 'binding'>) => {
    return bots.find(row =>
      row.id === candidate.binding.id ||
      (row.nativeBinding?.provider === candidate.provider &&
        row.nativeBinding.accountId === candidate.accountId &&
        (candidate.provider !== 'cue' || !candidate.binding.agentId || row.nativeBinding.agentId === candidate.binding.agentId)),
    );
  }, [bots]);

  const openBot = useCallback(async (provider: NativeProvider, account: AccountRow, targetAgentId?: string) => {
    const accountKey = `${provider}:${account.accountId}`;
    if (creatingAccountId || savingDraft) return;
    if (
      draft?.accountId === account.accountId &&
      draft.provider === provider &&
      (!targetAgentId || draft.agentId === targetAgentId || draft.binding.agentId === targetAgentId)
    ) {
      setDraft(null);
      setDraftError('');
      setDraftErrorAccountKey('');
      return;
    }
    setCreatingAccountId(accountKey);
    setCreatingHint(provider === 'muse' ? t('正在连接 Muse 云端环境并准备会话，可能需要几秒…') : '');
    setDraftError('');
    setDraftErrorAccountKey('');
    try {
      const bindings = await readNativeBindings();
      const targets = nativeAccountTargets(provider, account);
      const existing = provider === 'cue'
        ? (targetAgentId
          ? bindings.find(row => row.provider === 'cue' && row.accountId === account.accountId && row.agentId === targetAgentId)
          : bindings.find(row => row.id === account.botBinding?.id) || bindings.find(row => row.provider === 'cue' && row.accountId === account.accountId))
        : (bindings.find(row => row.id === account.botBinding?.id) || bindings.find(row => row.provider === 'muse' && row.accountId === account.accountId));
      const current = bots.find(row =>
        (existing && row.id === existing.id) ||
        (row.nativeBinding?.provider === provider &&
          row.nativeBinding.accountId === account.accountId &&
          (provider !== 'cue' || !targetAgentId || row.nativeBinding.agentId === targetAgentId)),
      );
      let target = targetAgentId
        ? targets.find(row => row.id === targetAgentId)
        : (targets.find(row => row.id === existing?.agentId && row.sessionId === existing?.sessionId) ||
          targets.find(row => !account.linkedBots.some(bound => bound.agentId === row.id)) ||
          targets[0]);
      if (!target && provider === 'cue') {
        throw new Error(t('Cue 账号尚无可用 Agent 会话，请先在账号管理中同步并确认 Agent。'));
      }
      let draftNote = '';
      if (!target && provider === 'muse') {
        if (!isNativeAccountConnected(account)) {
          throw new Error(t('Muse 账号尚无已验证的登录会话，请先重新授权。'));
        }
        const { createMuseAccountSession, listMuseAccountSessions, museNative } = await import('../museNative');
        let sessions: Array<{ id: string; title: string; preview?: string }> = [];
        let listError = '';
        try {
          sessions = (await listMuseAccountSessions(account.accountId)).filter(session => session.id && session.id !== account.accountId);
        } catch (err) {
          listError = err instanceof Error ? err.message : String(err);
        }
        let sessionId = sessions[0]?.id;
        let createError = '';
        if (!sessionId) {
          try {
            sessionId = await createMuseAccountSession(account.accountId, museNative.gatewayRequest);
          } catch (createErr) {
            createError = createErr instanceof Error ? createErr.message : String(createErr);
          }
        }
        if (sessionId && sessionId !== account.accountId) {
          const matchedSession = sessions.find(session => session.id === sessionId) || { id: sessionId, title: 'Muse session' };
          target = { id: sessionId, name: matchedSession.title || 'Muse session', sessionId };
          const { cacheMuseAccountSession } = await import('../nativeAgents');
          await cacheMuseAccountSession(account.accountId, matchedSession);
          const refreshedAccounts = await readNativeAccountDirectory();
          setAccounts(refreshedAccounts);
          account = refreshedAccounts.find(row => row.provider === provider && row.accountId === account.accountId) || account;
        } else {
          target = { id: MUSE_LAZY_SESSION_ID, name: account.displayName || 'Meta Muse', sessionId: MUSE_LAZY_SESSION_ID };
          const combined = `${createError} ${listError}`;
          draftNote = /cvm|412|verify/i.test(combined)
            ? t('Muse 云端环境可能需要先在网页版完成安全确认，仍可先创建 Bot，发首条消息时会自动重试连接。')
            : t('暂未读取到历史会话，Bot 创建后将在发送第一条消息时自动初始化会话。');
        }
      }
      const bindingId = existing?.id || canonicalNativeBindingId(provider, account.accountId, provider === 'cue' ? target?.id : undefined);
      const defaultName = provider === 'cue'
        ? (target?.name && target.name !== 'Cue Agent' ? target.name : (account.displayName || 'Cue'))
        : (account.displayName || 'Muse');
      const rawAvatarStyle = current?.avatarStyle || existing?.avatarStyle || target?.avatarStyle;
      const resolvedAvatarStyle: BotAvatarStyle = provider === 'muse'
        ? (rawAvatarStyle === 'bloub' ? 'bloub' : 'muse-live')
        : (rawAvatarStyle || 'bloub');
      const binding: NativeBinding = existing ? {
        ...existing,
        ...(target ? { agentId: target.id, sessionId: target.sessionId } : {}),
        ...(target?.isPrimary !== undefined ? { isPrimary: target.isPrimary } : {}),
        ...(target?.description ? { description: target.description } : {}),
        ...(account.email ? { accountEmail: account.email } : {}),
        avatarStyle: resolvedAvatarStyle,
      } : {
        id: bindingId,
        provider,
        accountId: account.accountId,
        agentId: target?.id || '',
        sessionId: target?.sessionId,
        name: defaultName,
        ...(target?.isPrimary !== undefined ? { isPrimary: target.isPrimary } : {}),
        ...(target?.description ? { description: target.description } : {}),
        avatarStyle: resolvedAvatarStyle,
        accountName: account.displayName,
        accountEmail: account.email,
        quota: account.quota as NativeBinding['quota'],
        crossSpace: true,
      };
      setDraft({
        provider,
        accountId: account.accountId,
        agentId: target?.id || binding.agentId,
        binding,
        name: current?.name || binding.name || defaultName,
        section: current?.section || binding.section || '',
        shape: current?.shape || binding.avatarShape || target?.avatarShape || 'cercle',
        color: current?.color || binding.avatarColor || target?.avatarColor || '#2563eb',
        avatarStyle: resolvedAvatarStyle,
        note: draftNote || undefined,
      });
    } catch (error) {
      setDraftErrorAccountKey(accountKey);
      setDraftError(error instanceof Error ? error.message : t('无法绑定 Bot。'));
    } finally {
      setCreatingAccountId(null);
      setCreatingHint('');
    }
  }, [bots, creatingAccountId, draft, savingDraft]);

  useEffect(() => {
    if (!focused || !route?.params?.provider || !route?.params?.accountId) return;
    const provider = route.params.provider;
    const accountId = route.params.accountId;
    const account = accounts.find(row => row.provider === provider && row.accountId === accountId);
    if (!account) return;
    void openBot(provider, account);
    navigation.setParams({ provider: undefined, accountId: undefined });
  }, [focused, accounts, navigation, openBot, route?.params?.provider, route?.params?.accountId]);

  const saveBot = useCallback(async () => {
    if (!draft || savingDraft || !draft.name.trim() || !hasNativeSession(draft.binding)) return;
    setSavingDraft(true);
    setDraftError('');
    setDraftErrorAccountKey(`${draft.provider}:${draft.accountId}`);
    try {
      const presentation = {
        name: draft.name.trim(),
        section: draft.section.trim() || undefined,
        avatarShape: draft.shape,
        avatarColor: draft.color,
        avatarStyle: draft.avatarStyle,
      };
      const existingBot = findExistingBotForDraft(draft);
      if (existingBot) {
        const savedBinding = await persistNativeBinding({ ...draft.binding, ...presentation });
        if (!savedBinding.sessionId) throw new Error(t('该账号尚无可用的原生会话。'));
        await updateBot(existingBot.id, { name: presentation.name, section: presentation.section || '', shape: draft.shape, color: draft.color, avatarStyle: draft.avatarStyle });
      } else {
        let binding = await persistNativeBinding({ ...draft.binding, ...presentation });
        if (!binding.sessionId) throw new Error(t('该账号尚无可用的原生会话。'));
        binding = await updateNativeBotPresentation(binding.id, presentation) || binding;
        const created = await addBot({
          name: binding.name,
          shape: binding.avatarShape || draft.shape,
          color: binding.avatarColor || draft.color,
          model: '',
          section: binding.section,
          nativeBinding: binding,
        });
        if (typeof created !== 'string') throw new Error(t('Bot 创建未完成，请重试。'));
        navigation.navigate('Chat', { threadId: created });
      }
      await reloadNativeBindings();
      const refreshed = await readNativeAccountDirectory();
      setAccounts(refreshed);
      setDraft(null);
      setDraftErrorAccountKey('');
    } catch (error) {
      setDraftErrorAccountKey(`${draft.provider}:${draft.accountId}`);
      setDraftError(error instanceof Error ? error.message : t('Bot 创建未完成，请重试。'));
    } finally {
      setSavingDraft(false);
    }
  }, [addBot, draft, findExistingBotForDraft, navigation, reloadNativeBindings, savingDraft, updateBot]);

  const bindAllCueAgents = useCallback(async (account: AccountRow) => {
    const key = `cue:${account.accountId}`;
    if (syncingAccountKey || creatingAccountId) return;
    setSyncingAccountKey(key);
    setAccountStatusMessage('');
    try {
      const created = await ensureNativeBindingsForAccount('cue', account, { force: true });
      await reloadNativeBindings();
      setAccounts(await readNativeAccountDirectory());
      if (created.length > 0) {
        setAccountStatusMessage(t('已为 {0} 同步全部 {1} 个 Cue Bot。', { '0': account.displayName || 'Cue', '1': String(created.length) }));
      }
    } catch (error) {
      setAccountStatusMessage(error instanceof Error ? error.message : t('无法绑定 Bot。'));
    } finally {
      setSyncingAccountKey(null);
    }
  }, [creatingAccountId, reloadNativeBindings, syncingAccountKey]);

  const syncOneAccount = useCallback(async (provider: NativeProvider, account: AccountRow) => {
    const key = `${provider}:${account.accountId}`;
    if (syncingAccountKey) return;
    setSyncingAccountKey(key);
    setConfirmSignOutKey(null);
    setConfirmDeleteKey(null);
    setAccountStatusMessage('');
    setDraftError('');
    setDraftErrorAccountKey('');
    try {
      const result = await syncNativeAccountDirectoryItem(provider, account.accountId);
      await reloadNativeBindings();
      setAccounts(await readNativeAccountDirectory());
      if (result.authExpired) {
        setAccountStatusMessage(t('{0} 登录已过期，请点击「重新登录」。', { '0': account.displayName || (provider === 'cue' ? 'Cue' : 'Muse') }));
      } else if (result.blocked) {
        setAccountStatusMessage(result.warning ? t(result.warning) : t('代理节点或网络被拦截（HTTP 403），已保留当前登录会话，请切换节点后重试。'));
      } else if (!result.ok) {
        setAccountStatusMessage(t('暂时无法同步 {0}，请稍后重试。', { '0': account.displayName || (provider === 'cue' ? 'Cue' : 'Muse') }));
      } else if (result.warning) {
        setAccountStatusMessage(t('{0} 已连接，会话同步提示：{1}', { '0': account.displayName || (provider === 'cue' ? 'Cue' : 'Muse'), '1': result.warning }));
      }
    } catch (error) {
      setAccountStatusMessage(error instanceof Error ? error.message : t('账号同步失败，请稍后重试。'));
    } finally {
      setSyncingAccountKey(null);
    }
  }, [reloadNativeBindings, syncingAccountKey]);

  const signOutOneAccount = useCallback(async (provider: NativeProvider, account: AccountRow) => {
    const key = `${provider}:${account.accountId}`;
    if (confirmSignOutKey !== key) {
      setConfirmDeleteKey(null);
      setConfirmSignOutKey(key);
      return;
    }
    setConfirmSignOutKey(null);
    setConfirmDeleteKey(null);
    setSyncingAccountKey(key);
    setAccountStatusMessage('');
    try {
      await signOutNativeAccountDirectoryItem(provider, account.accountId, account.sessionStoreId);
      setAccounts(await readNativeAccountDirectory());
    } catch (error) {
      setAccountStatusMessage(error instanceof Error ? error.message : t('退出授权失败，请重试。'));
    } finally {
      setSyncingAccountKey(null);
    }
  }, [confirmSignOutKey]);

  const deleteOneAccount = useCallback(async (provider: NativeProvider, account: AccountRow) => {
    const key = `${provider}:${account.accountId}`;
    if (confirmDeleteKey !== key) {
      setConfirmSignOutKey(null);
      setConfirmDeleteKey(key);
      return;
    }
    setConfirmDeleteKey(null);
    setConfirmSignOutKey(null);
    setSyncingAccountKey(key);
    setAccountStatusMessage('');
    if (draft && `${draft.provider}:${draft.accountId}` === key) {
      setDraft(null);
      setDraftError('');
      setDraftErrorAccountKey('');
    }
    if (editingNoteKey === key) {
      setEditingNoteKey(null);
      setNoteDraft('');
    }
    try {
      const botIdsToRemove = new Set<string>();
      for (const bot of bots) {
        if (bot.nativeBinding?.provider === provider && bot.nativeBinding.accountId === account.accountId) {
          botIdsToRemove.add(bot.id);
        }
      }
      for (const linked of account.linkedBots || []) {
        if (linked?.id) botIdsToRemove.add(linked.id);
      }
      if (account.botId) botIdsToRemove.add(account.botId);

      const { removedBindingIds } = typeof deleteNativeAccountDirectoryItem === 'function'
        ? await deleteNativeAccountDirectoryItem(provider, account.accountId, account.sessionStoreId)
        : { removedBindingIds: [] };
      for (const id of removedBindingIds) {
        if (id) botIdsToRemove.add(id);
      }
      if (typeof removeBot === 'function') {
        for (const id of botIdsToRemove) {
          await removeBot(id).catch(() => undefined);
        }
      }
      await reloadNativeBindings();
      setAccounts(await readNativeAccountDirectory());
      setAccountStatusMessage(t('已删除 {0} 账号。', { '0': account.displayName || (provider === 'cue' ? 'Cue' : 'Muse') }));
    } catch (error) {
      setAccountStatusMessage(error instanceof Error ? error.message : t('删除账号失败，请重试。'));
    } finally {
      setSyncingAccountKey(null);
    }
  }, [bots, confirmDeleteKey, draft, editingNoteKey, reloadNativeBindings, removeBot]);

  const saveProxy = useCallback(async (rawOverride?: string, schemeOverride?: NativeProxyScheme) => {
    if (proxySaving) return;
    setProxySaving(true);
    setProxyError('');
    setProxyFeedback('');
    try {
      const raw = (rawOverride ?? proxyInput).trim();
      if (!raw) {
        const disabled = await saveNativeProxyConfig({ ...DEFAULT_NATIVE_PROXY_CONFIG, enabled: false });
        setProxyConfig(disabled);
        setProxyInput('');
        setProxyFeedback(t('已关闭应用独立代理，恢复系统网络 / 规则分流。'));
        return;
      }
      const parsed = parseNativeProxyInput(raw, schemeOverride ?? proxyScheme);
      if (!parsed) {
        setProxyError(t('代理地址格式无效，请输入如 127.0.0.1:7890 或 socks5://127.0.0.1:1080'));
        return;
      }
      const saved = await saveNativeProxyConfig(parsed);
      setProxyConfig(saved);
      setProxyScheme(saved.scheme);
      setProxyInput(formatNativeProxyAddress(saved));
      setProxyFeedback(t('已启用应用独立代理（仅用于 Cue / Muse）：{0}', { '0': formatNativeProxyAddress(saved) }));
    } catch (error) {
      setProxyError(error instanceof Error ? error.message : t('保存代理配置失败。'));
    } finally {
      setProxySaving(false);
    }
  }, [proxyInput, proxySaving, proxyScheme]);

  const grouped = (provider: NativeProvider) => accounts.filter(account => account.provider === provider);
  const cueRows = grouped('cue');
  const museRows = grouped('muse');
  const connectedAccountCount = accounts.filter(isNativeAccountConnected).length;
  const boundNativeCount = useMemo(() => {
    const ids = new Set<string>();
    for (const account of accounts) {
      for (const linked of account.linkedBots || []) {
        if (hasNativeSession(linked)) ids.add(linked.id);
      }
      if (account.botBinding && hasNativeSession(account.botBinding)) ids.add(account.botBinding.id);
    }
    for (const bot of bots) {
      if (bot.nativeBinding && hasNativeSession(bot.nativeBinding)) ids.add(bot.id);
    }
    return ids.size;
  }, [accounts, bots]);
  const relayReadyCount = bots.filter(bot => bot.nativeBinding && hasNativeSession(bot.nativeBinding) && bot.nativeBinding.crossSpace !== false).length;
  const codexBot = bots.find(bot => bot.capabilities?.includes('codex-supervisor'));
  const codexProjects = codexSidebar ? orderCodexSidebar(codexSidebar) : [];
  const codexState = codexStatus?.enabled ? t('正在监督') : codexStatus?.state === 'paused' ? t('已暂停') : codexStatus ? t('尚未开始') : codexStatusError ? t('暂无数据') : t('读取中');
  const filterTabs: Array<{ id: AccountFilter; label: string; count: number; icon?: BrandKind }> = [
    { id: 'all', label: t('全部'), count: accounts.length + (codexBot ? 1 : 0) },
    { id: 'muse', label: 'Muse', count: museRows.length, icon: 'muse' },
    { id: 'cue', label: 'Cue', count: cueRows.length, icon: 'cue' },
    { id: 'codex', label: 'Codex', count: codexProjects.length, icon: 'codex' },
  ];

  const renderDraftEditor = (currentDraft: BotDraft) => {
    const editingExisting = Boolean(findExistingBotForDraft(currentDraft));
    return (
      <View
        testID="native-bot-draft-card"
        style={{
          marginTop: 4,
          padding: 13,
          borderRadius: 16,
          backgroundColor: subtlePillBg,
          borderWidth: 1,
          borderColor: `${bluePillInk}33`,
          gap: 11,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: C.text, fontSize: 14.5, fontWeight: '700' }}>
            {editingExisting ? t('编辑 Bot') : t('创建 Bot')}
          </Text>
          <PlatformTagPill kind={currentDraft.provider} label={currentDraft.provider === 'cue' ? 'Cue' : 'Muse'} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
          <BotAvatar
            shape={currentDraft.shape}
            color={currentDraft.color}
            provider={currentDraft.provider}
            accountId={currentDraft.accountId}
            avatarStyle={currentDraft.avatarStyle}
            size={42}
            animated={currentDraft.provider === 'muse' && currentDraft.avatarStyle === 'muse-live'}
            ringColor={subtlePillBg}
          />
          <ImeTextInput
            key={`bot-name-${currentDraft.provider}-${currentDraft.accountId}-${currentDraft.agentId}`}
            accessibilityLabel={t('Bot 名称')}
            value={currentDraft.name}
            onChangeText={name => setDraft(current => current ? { ...current, name } : current)}
            editable={!savingDraft}
            placeholder={t('Bot 名称')}
            placeholderTextColor={C.text2}
            style={{
              flex: 1,
              color: C.text,
              backgroundColor: surface,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: C.line,
              paddingHorizontal: 11,
              paddingVertical: 8,
              fontSize: 14,
            }}
          />
        </View>
        <ImeTextInput
          key={`bot-section-${currentDraft.provider}-${currentDraft.accountId}-${currentDraft.agentId}`}
          accessibilityLabel={t('部门 / 分组')}
          value={currentDraft.section}
          onChangeText={section => setDraft(current => current ? { ...current, section } : current)}
          editable={!savingDraft}
          placeholder={t('部门 / 分组')}
          placeholderTextColor={C.text2}
          style={{
            color: C.text,
            backgroundColor: surface,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: C.line,
            paddingHorizontal: 11,
            paddingVertical: 8,
            fontSize: 13.5,
          }}
        />
        {departmentOptions.length > 0 ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {currentDraft.section.trim() ? (
              <Pressable
                disabled={savingDraft}
                accessibilityRole="button"
                accessibilityLabel={t('未分配部门')}
                onPress={() => setDraft(current => current ? { ...current, section: '' } : current)}
                style={{ paddingHorizontal: 9, paddingVertical: 5, borderRadius: 99, backgroundColor: subtlePillBg, borderWidth: 1, borderColor: C.line }}
              >
                <Text style={{ color: C.text2, fontSize: 11.5, fontWeight: '500' }}>{t('未分配部门')}</Text>
              </Pressable>
            ) : null}
            {departmentOptions.map(dept => {
              const active = sameDepartmentName(currentDraft.section, dept);
              const accent = departmentAccent(dept);
              return (
                <Pressable
                  key={dept}
                  disabled={savingDraft}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setDraft(current => current ? { ...current, section: active ? '' : dept } : current)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    paddingHorizontal: 9,
                    paddingVertical: 5,
                    borderRadius: 99,
                    backgroundColor: active ? `${accent}20` : subtlePillBg,
                    borderWidth: 1,
                    borderColor: active ? accent : C.line,
                  }}
                >
                  <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: accent }} />
                  <Text style={{ color: active ? accent : C.text2, fontSize: 11.5, fontWeight: active ? '700' : '500' }}>{dept}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {currentDraft.provider === 'muse' ? (
            <Pressable
              testID="bot-avatar-style-muse-live"
              accessibilityRole="button"
              accessibilityLabel={t('Muse 形象')}
              accessibilityState={{ selected: currentDraft.avatarStyle === 'muse-live' }}
              disabled={savingDraft}
              onPress={() => setDraft(current => current ? { ...current, avatarStyle: 'muse-live' } : current)}
              style={{
                flexGrow: 1,
                minWidth: '45%',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                paddingVertical: 8,
                paddingHorizontal: 10,
                borderRadius: 11,
                backgroundColor: currentDraft.avatarStyle === 'muse-live' ? bluePillBg : surface,
                borderWidth: 1,
                borderColor: currentDraft.avatarStyle === 'muse-live' ? bluePillInk : C.line,
              }}
            >
              <MuseLiveAvatar accountId={currentDraft.accountId} size={20} animated={false} ringColor={surface} />
              <Text style={{ color: currentDraft.avatarStyle === 'muse-live' ? bluePillInk : C.text2, fontSize: 12, fontWeight: currentDraft.avatarStyle === 'muse-live' ? '700' : '500' }}>
                {t('Muse 形象')}
              </Text>
            </Pressable>
          ) : (
            <Pressable
              testID="bot-avatar-style-brand"
              accessibilityRole="button"
              accessibilityLabel={t('使用平台默认头像')}
              accessibilityState={{ selected: currentDraft.avatarStyle === 'brand' }}
              disabled={savingDraft}
              onPress={() => setDraft(current => current ? { ...current, avatarStyle: 'brand' } : current)}
              style={{
                flexGrow: 1,
                minWidth: '45%',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                paddingVertical: 8,
                paddingHorizontal: 10,
                borderRadius: 11,
                backgroundColor: currentDraft.avatarStyle === 'brand' ? bluePillBg : surface,
                borderWidth: 1,
                borderColor: currentDraft.avatarStyle === 'brand' ? bluePillInk : C.line,
              }}
            >
              <PlatformIconTile kind={currentDraft.provider} size={20} ringColor={surface} />
              <Text style={{ color: currentDraft.avatarStyle === 'brand' ? bluePillInk : C.text2, fontSize: 12, fontWeight: currentDraft.avatarStyle === 'brand' ? '700' : '500' }}>
                {t('Cue 默认头像')}
              </Text>
            </Pressable>
          )}
          <Pressable
            testID="bot-avatar-style-bloub"
            accessibilityRole="button"
            accessibilityLabel={t('自定义 Bloub 头像')}
            accessibilityState={{ selected: currentDraft.avatarStyle === 'bloub' }}
            disabled={savingDraft}
            onPress={() => setDraft(current => current ? { ...current, avatarStyle: 'bloub' } : current)}
            style={{
              flexGrow: 1,
              minWidth: '30%',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              paddingVertical: 8,
              paddingHorizontal: 10,
              borderRadius: 11,
              backgroundColor: currentDraft.avatarStyle === 'bloub' ? bluePillBg : surface,
              borderWidth: 1,
              borderColor: currentDraft.avatarStyle === 'bloub' ? bluePillInk : C.line,
            }}
          >
            <Bloub shape={currentDraft.shape} color={currentDraft.color} size={20} />
            <Text style={{ color: currentDraft.avatarStyle === 'bloub' ? bluePillInk : C.text2, fontSize: 12, fontWeight: currentDraft.avatarStyle === 'bloub' ? '700' : '500' }}>
              {t('自定义 Bloub')}
            </Text>
          </Pressable>
        </View>
        {currentDraft.avatarStyle === 'bloub' ? (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9 }}>
              {['#2563eb', '#8b5cf6', '#10b981', '#ef4444', '#f97316', '#ec4899'].map(color => (
                <Pressable
                  key={color}
                  accessibilityRole="button"
                  accessibilityLabel={color}
                  onPress={() => setDraft(current => current ? { ...current, color } : current)}
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 14,
                    backgroundColor: color,
                    borderWidth: currentDraft.color === color ? 3 : 0,
                    borderColor: C.text,
                  }}
                />
              ))}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {SHAPES.map(option => (
                <Pressable
                  key={option.id}
                  accessibilityRole="button"
                  accessibilityLabel={option.id}
                  onPress={() => setDraft(current => current ? { ...current, shape: option.id } : current)}
                  style={{
                    padding: 5,
                    borderWidth: currentDraft.shape === option.id ? 1.5 : 1,
                    borderColor: currentDraft.shape === option.id ? bluePillInk : 'transparent',
                    backgroundColor: currentDraft.shape === option.id ? surface : 'transparent',
                    borderRadius: 10,
                  }}
                >
                  <Bloub shape={option.id} color={currentDraft.color} size={26} />
                </Pressable>
              ))}
            </View>
          </>
        ) : null}
        {currentDraft.note ? (
          <View style={{ paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, backgroundColor: '#f59e0b18', borderWidth: 1, borderColor: '#f59e0b3a' }}>
            <Text style={{ color: '#d97706', fontSize: 11.5, lineHeight: 16 }}>{currentDraft.note}</Text>
          </View>
        ) : null}
        {draftError ? <Text accessibilityRole="alert" style={{ color: C.red, fontSize: 12 }}>{draftError}</Text> : null}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <PrimaryButton
              label={t('取消')}
              tone="quiet"
              disabled={savingDraft}
              onPress={() => { setDraft(null); setDraftError(''); setDraftErrorAccountKey(''); }}
            />
          </View>
          <View style={{ flex: 1 }}>
            <PrimaryButton
              label={savingDraft ? t('正在处理…') : editingExisting ? t('保存更改') : t('创建 Bot')}
              disabled={savingDraft || !currentDraft.name.trim()}
              onPress={() => void saveBot()}
            />
          </View>
        </View>
      </View>
    );
  };

  const renderProvider = (provider: NativeProvider, label: string, domain: string) => {
    const rows = grouped(provider);
    const barColor = provider === 'cue' ? '#2563eb' : '#1d4ed8';
    return (
      <View key={provider} style={{ gap: 8 }}>
        <View style={{ gap: 7, paddingHorizontal: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <BrandGlyph kind={provider} size={18} />
              <Text style={{ color: C.text, fontSize: 15, fontWeight: '700', letterSpacing: -0.2 }}>
                {provider === 'cue' ? 'Cue (Manus)' : 'Meta Muse'}
              </Text>
              <View style={{ paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, backgroundColor: bluePillBg }}>
                <Text style={{ color: bluePillInk, fontSize: 12, fontWeight: '700' }}>
                  {t('{0} 个账号', { '0': String(rows.length) })}
                </Text>
              </View>
            </View>
            {!(provider === 'cue' && rows.length >= 1) ? (
            <Pressable
              testID={`add-account-${provider}`}
              accessibilityRole="button"
              accessibilityLabel={t(rows.length ? '添加 {0} 账号' : '登录 {0} 账号', { '0': label })}
              onPress={() => openProvider(provider, undefined, undefined, true, 'web')}
              style={({ pressed }) => ({ paddingHorizontal: 11, paddingVertical: 5.5, borderRadius: 999, backgroundColor: activePillBg, opacity: pressed ? 0.72 : 1 })}
            >
              <Text style={{ color: activePillInk, fontSize: 11.5, fontWeight: '600' }}>
                {provider === 'cue' ? t('登录账号') : `+ ${t('添加账号')}`}
              </Text>
            </Pressable>
            ) : null}
          </View>
          {!(provider === 'cue' && rows.length >= 1) ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            {provider === 'cue' ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('Safari 系统登录')}
                onPress={() => openProvider('cue', undefined, undefined, true, 'safari')}
                style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: bluePillBg, opacity: pressed ? 0.72 : 1 })}
              >
                <Text style={{ color: bluePillInk, fontSize: 11.5, fontWeight: '600' }}>{t('Safari 登录')}</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('导入会话凭据')}
              onPress={() => openProvider(provider, undefined, undefined, true, 'import')}
              style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: surface, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}
            >
              <Text style={{ color: C.text2, fontSize: 11.5, fontWeight: '500' }}>{t(provider === 'cue' ? '导入凭据' : '导入 Cookie')}</Text>
            </Pressable>
          </View>
          ) : null}
        </View>

        {rows.length ? (
          <View style={{ gap: 12 }}>
            {rows.map((account, index) => {
            const rowKey = `${provider}:${account.accountId}`;
            const connected = isNativeAccountConnected(account);
            const count = provider === 'cue' ? account.agents?.length || 0 : account.sessions?.length || 0;
            const quota = nativeQuotaLabel(account.quota as any);
            const quotaPercent = nativeQuotaRemainingPercent(account.quota as any);
            const rawQuota = (account.quota || {}) as Record<string, any>;
            const quotaDetail = String(rawQuota.detail || rawQuota.statusSubtitle || '').trim();
            const quotaTier = String(rawQuota.label || rawQuota.usageRowLabel || rawQuota.tier?.name || '').trim();
            const quotaSummary = [quotaTier && !quota?.includes(quotaTier) ? quotaTier : '', quota].filter(Boolean).join(' · ');
            const linkedBindings = (account.linkedBots && account.linkedBots.length > 0)
              ? account.linkedBots
              : (account.botBinding ? [account.botBinding] : []);
            const primaryBinding = linkedBindings.find(hasNativeSession) || linkedBindings[0];
            const primaryBot = primaryBinding
              ? (bots.find(row => row.id === primaryBinding.id) || bots.find(row => row.nativeBinding?.provider === provider && row.nativeBinding.accountId === account.accountId))
              : ((account.botId ? bots.find(row => row.id === account.botId) : undefined)
                || bots.find(row => row.nativeBinding?.provider === provider && row.nativeBinding.accountId === account.accountId));
            const binding = primaryBot?.nativeBinding || primaryBinding;
            const bindingId = primaryBot?.id || binding?.id;
            const canOpenBot = Boolean(binding && bindingId && hasNativeSession(binding));
            const targets = nativeAccountTargets(provider, account);
            const canCreateBot = targets.length > 0 || (provider === 'muse' && connected);
            const busyRow = creatingAccountId === rowKey || syncingAccountKey === rowKey;
            const confirmingSignOut = confirmSignOutKey === rowKey;
            const confirmingDelete = confirmDeleteKey === rowKey;
            const accountEmail = account.email || primaryBot?.nativeBinding?.accountEmail || linkedBindings.find(row => row.accountEmail)?.accountEmail || '';
            const genericName = !account.displayName || account.displayName === 'Cue' || account.displayName === 'Muse' || (accountEmail && account.displayName === accountEmail);
            const baseTitle = !genericName
              ? account.displayName
              : (provider === 'cue' ? 'Cue (Manus)' : 'Meta Muse');
            const rowDraft = draft && draft.provider === provider && draft.accountId === account.accountId ? draft : null;
            const rowError = !rowDraft && draftError && draftErrorAccountKey === rowKey ? draftError : '';
            const cueAgentRows = provider === 'cue' ? (() => {
              const items: Array<{ id: string; name: string; isPrimary: boolean; description?: string; binding?: NativeBinding; bot?: typeof bots[number]; color: string; shape: BloubShape; avatarStyle: BotAvatarStyle }> = [];
              const seenAgentIds = new Set<string>();
              for (const target of targets) {
                seenAgentIds.add(target.id);
                const matchedBinding = linkedBindings.find(row => row.agentId === target.id)
                  || (targets.length === 1 && linkedBindings.length === 1 && !linkedBindings[0].agentId ? linkedBindings[0] : undefined);
                const matchedBot = matchedBinding
                  ? bots.find(row => row.id === matchedBinding.id)
                  : bots.find(row => row.nativeBinding?.provider === 'cue' && row.nativeBinding.accountId === account.accountId && row.nativeBinding.agentId === target.id);
                items.push({
                  id: target.id,
                  name: matchedBot?.name || matchedBinding?.name || target.name,
                  isPrimary: Boolean(target.isPrimary ?? matchedBinding?.isPrimary),
                  description: target.description || matchedBinding?.description,
                  binding: matchedBot?.nativeBinding || matchedBinding,
                  bot: matchedBot,
                  color: matchedBot?.color || matchedBinding?.avatarColor || target.avatarColor || '#2563eb',
                  shape: matchedBot?.shape || matchedBinding?.avatarShape || target.avatarShape || 'cercle',
                  avatarStyle: matchedBot?.avatarStyle || matchedBinding?.avatarStyle || target.avatarStyle || 'bloub',
                });
              }
              for (const linked of linkedBindings) {
                if (linked.agentId && seenAgentIds.has(linked.agentId)) continue;
                const matchedBot = bots.find(row => row.id === linked.id);
                items.push({
                  id: linked.agentId || linked.id,
                  name: matchedBot?.name || linked.name,
                  isPrimary: Boolean(linked.isPrimary),
                  description: linked.description,
                  binding: matchedBot?.nativeBinding || linked,
                  bot: matchedBot,
                  color: matchedBot?.color || linked.avatarColor || '#2563eb',
                  shape: matchedBot?.shape || linked.avatarShape || 'cercle',
                  avatarStyle: matchedBot?.avatarStyle || linked.avatarStyle || 'bloub',
                });
              }
              if (items.length > 0 && items.every(item => !item.isPrimary)) {
                items[0].isPrimary = true;
              }
              return [
                ...items.filter(item => item.isPrimary),
                ...items.filter(item => !item.isPrimary),
              ];
            })() : [];
            const boundCueCount = cueAgentRows.filter(item => item.binding && hasNativeSession(item.binding)).length;
            const unboundCueCount = cueAgentRows.filter(item => !item.binding || !hasNativeSession(item.binding)).length;
            const museBotShape = primaryBot?.shape || binding?.avatarShape || 'cercle';
            const museBotColor = primaryBot?.color || binding?.avatarColor || '#1d4ed8';
            const museBotAvatarStyle: BotAvatarStyle = (primaryBot?.avatarStyle || binding?.avatarStyle) === 'bloub' ? 'bloub' : 'muse-live';
            const hasBotRow = (provider === 'cue' && cueAgentRows.length > 0) || (provider === 'muse' && Boolean(binding && bindingId));
            const headingInfo = nativeAccountHeadingInfo({
              provider,
              email: accountEmail,
              note: account.note,
              displayName: account.displayName,
              accountName: binding?.accountName,
              botName: primaryBot?.name || binding?.name,
              domain,
            });
            const accountHeading = headingInfo.heading;
            const approvalPolicy: MuseApprovalPolicy = provider === 'muse' ? getMuseApprovalPolicy(account.accountId) : 'manual';
            const yoloEnabled = provider === 'muse' && approvalPolicy === 'yolo';
            const inviteInfo = inviteByKey[rowKey];
            const inviteErr = inviteErrorByKey[rowKey] || '';
            const inviteFb = inviteFeedbackByKey[rowKey] || '';

            return (
              <View
                key={rowKey}
                testID={`native-account-card-${provider}-${account.accountId}`}
                style={{
                  borderRadius: 20,
                  backgroundColor: surface,
                  borderWidth: 1,
                  borderColor: connected ? C.line : '#f59e0b44',
                  padding: 15,
                  gap: 12,
                  ...cardShadow,
                }}
              >
                  <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                    <Pressable
                      testID={`native-account-${provider}-${account.accountId}`}
                      accessibilityRole="button"
                      accessibilityLabel={account.displayName || accountEmail || label}
                      disabled={busyRow}
                      onPress={() => openProvider(provider, account.accountId, account.sessionStoreId)}
                      style={({ pressed }) => ({ flex: 1, gap: 5, opacity: busyRow ? 0.55 : pressed ? 0.72 : 1, minWidth: 0 })}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, minWidth: 0 }}>
                        <View
                          testID={`native-account-index-${provider}-${account.accountId}`}
                          style={{
                            paddingHorizontal: 7.5,
                            paddingVertical: 2.5,
                            borderRadius: 8,
                            backgroundColor: bluePillBg,
                          }}
                        >
                          <Text style={{ color: bluePillInk, fontSize: 11, fontWeight: '700' }}>
                            #{index + 1}
                          </Text>
                        </View>
                        <View
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: 4,
                            backgroundColor: connected ? emeraldInk : '#d97706',
                          }}
                        />
                        <Text
                          testID={`native-account-heading-${provider}-${account.accountId}`}
                          numberOfLines={1}
                          ellipsizeMode="middle"
                          style={{ color: C.text, fontWeight: '700', fontSize: 15.5, letterSpacing: -0.2, flex: 1, minWidth: 0 }}
                        >
                          {accountHeading}
                        </Text>
                        {provider === 'muse' && connected && typeof account.voiceCallEnabled === 'boolean' ? (
                          account.voiceCallEnabled ? (
                            <View
                              testID={`muse-voice-badge-on-${account.accountId}`}
                              accessibilityLabel={t('支持语音通话')}
                              style={{
                                width: 22,
                                height: 22,
                                borderRadius: 11,
                                alignItems: 'center',
                                justifyContent: 'center',
                                backgroundColor: emeraldBg,
                                borderWidth: 1,
                                borderColor: `${emeraldInk}44`,
                              }}
                            >
                              <PhoneIcon size={11.5} color={emeraldInk} />
                            </View>
                          ) : (
                            <View
                              testID={`muse-voice-badge-off-${account.accountId}`}
                              accessibilityLabel={t('暂不支持语音通话')}
                              style={{
                                width: 22,
                                height: 22,
                                borderRadius: 11,
                                alignItems: 'center',
                                justifyContent: 'center',
                                backgroundColor: subtlePillBg,
                                borderWidth: 1,
                                borderColor: C.line,
                                opacity: 0.72,
                              }}
                            >
                              <PhoneOffIcon size={11.5} color={C.text2} />
                            </View>
                          )
                        ) : null}
                        {yoloEnabled ? (
                          <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, backgroundColor: '#f59e0b22' }}>
                            <Text style={{ color: '#d97706', fontSize: 10.5, fontWeight: '700' }}>YOLO</Text>
                          </View>
                        ) : null}
                        {quotaPercent != null ? (
                          <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: quotaPercent < 15 ? redSoftBg : subtlePillBg }}>
                            <Text style={{ color: quotaPercent < 15 ? C.red : C.text2, fontSize: 11, fontWeight: '700' }}>
                              {quotaPercent}%
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <Text numberOfLines={1} style={{ color: C.text2, fontSize: 12, lineHeight: 16 }}>
                        <Text style={{ color: connected ? emeraldInk : '#d97706', fontWeight: '600' }}>
                          {connected ? t('已连接') : t('需重新授权')}
                        </Text>
                        {headingInfo.subtitleEmail ? ` · ${headingInfo.subtitleEmail}` : ''}
                        {provider === 'cue'
                          ? ` · ${count} ${t('个 Cue Agent')}`
                          : count > 0
                            ? ` · ${count} ${t('个原生会话')}`
                            : binding && isMuseLazySessionId(binding.sessionId)
                              ? ` · ${t('首条消息自动建会话')}`
                              : ` · 0 ${t('个原生会话')}`}
                        {!binding ? ` · ${t('尚未创建 Bot')}` : ''}
                      </Text>
                    </Pressable>
                    {busyRow ? (
                      <ActivityIndicator size="small" color={bluePillInk} style={{ marginTop: 4 }} />
                    ) : canOpenBot && !hasBotRow ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('打开 Bot')}
                        onPress={() => navigation.navigate('Chat', { threadId: `bot:${bindingId}` })}
                        style={({ pressed }) => ({ paddingHorizontal: 11, paddingVertical: 6.5, borderRadius: 999, backgroundColor: bluePillBg, opacity: pressed ? 0.72 : 1 })}
                      >
                        <Text style={{ color: bluePillInk, fontSize: 11.5, fontWeight: '600' }}>{t('打开 Bot')}</Text>
                      </Pressable>
                    ) : !canOpenBot && canCreateBot ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('为 {0} 创建 Bot', { '0': account.displayName || label })}
                        onPress={() => void openBot(provider, account)}
                        style={({ pressed }) => ({ paddingHorizontal: 11, paddingVertical: 6.5, borderRadius: 999, backgroundColor: activePillBg, opacity: pressed ? 0.72 : 1 })}
                      >
                        <Text style={{ color: activePillInk, fontSize: 11.5, fontWeight: '600' }}>{t('为 {0} 创建 Bot', { '0': account.displayName || label })}</Text>
                      </Pressable>
                    ) : null}
                  </View>

                  {quotaSummary || quotaPercent != null || quotaDetail ? (
                    <View
                      style={{
                        borderRadius: 12,
                        backgroundColor: subtlePillBg,
                        paddingHorizontal: 11,
                        paddingVertical: 8.5,
                        gap: 5,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <Text
                          testID={`native-quota-label-${provider}-${account.accountId}`}
                          numberOfLines={1}
                          style={{ flex: 1, color: C.text2, fontSize: 11.5, fontWeight: '500' }}
                        >
                          {quotaSummary || t('账户额度')}
                        </Text>
                        {quotaDetail && quotaDetail !== quota ? (
                          <Text numberOfLines={1} style={{ color: C.text2, fontSize: 10.5, opacity: 0.82 }}>
                            {quotaDetail}
                          </Text>
                        ) : null}
                      </View>
                      {quotaPercent != null ? (
                        <View testID={`native-quota-bar-${provider}-${account.accountId}`} style={{ height: 5, borderRadius: 3, backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)', overflow: 'hidden' }}>
                          <View style={{ height: 5, width: `${Math.max(4, quotaPercent)}%`, borderRadius: 3, backgroundColor: quotaPercent < 15 ? C.red : barColor }} />
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  {editingNoteKey === rowKey ? (
                    <View
                      testID={`native-account-note-editor-${provider}-${account.accountId}`}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8, borderRadius: 12, backgroundColor: subtlePillBg }}
                    >
                      <ImeTextInput
                        testID={`native-account-note-input-${provider}-${account.accountId}`}
                        value={noteDraft}
                        onChangeText={setNoteDraft}
                        placeholder={t('输入邮箱或备注（如 moon）')}
                        placeholderTextColor={C.text2}
                        autoCapitalize="none"
                        autoCorrect={false}
                        editable={!savingNote}
                        returnKeyType="done"
                        onSubmitEditing={() => saveAccountNote(provider, account.accountId)}
                        style={{
                          flex: 1,
                          minHeight: 32,
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 9,
                          backgroundColor: surface,
                          borderWidth: 1,
                          borderColor: C.line,
                          color: C.text,
                          fontSize: 12,
                        }}
                      />
                      <Pressable
                        testID={`native-account-note-save-${provider}-${account.accountId}`}
                        accessibilityRole="button"
                        disabled={savingNote}
                        onPress={() => saveAccountNote(provider, account.accountId)}
                        style={({ pressed }) => ({
                          paddingHorizontal: 10,
                          paddingVertical: 6.5,
                          borderRadius: 9,
                          backgroundColor: bluePillBg,
                          opacity: savingNote ? 0.55 : pressed ? 0.72 : 1,
                        })}
                      >
                        <Text style={{ color: bluePillInk, fontSize: 11.5, fontWeight: '600' }}>{t('保存')}</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        disabled={savingNote}
                        onPress={() => { setEditingNoteKey(null); setNoteDraft(''); }}
                        style={({ pressed }) => ({
                          paddingHorizontal: 8,
                          paddingVertical: 6.5,
                          borderRadius: 9,
                          backgroundColor: surface,
                          borderWidth: 1,
                          borderColor: C.line,
                          opacity: pressed ? 0.72 : 1,
                        })}
                      >
                        <Text style={{ color: C.text2, fontSize: 11.5, fontWeight: '500' }}>{t('取消')}</Text>
                      </Pressable>
                    </View>
                  ) : null}

                  {creatingAccountId === rowKey && creatingHint ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 11, paddingVertical: 8, borderRadius: 12, backgroundColor: bluePillBg }}>
                      <ActivityIndicator size="small" color={bluePillInk} />
                      <Text style={{ color: bluePillInk, fontSize: 12, flex: 1 }}>{creatingHint}</Text>
                    </View>
                  ) : null}

                  {provider === 'cue' && cueAgentRows.length > 0 ? (
                    <View
                      testID={`cue-account-bots-${account.accountId}`}
                      style={{
                        borderRadius: 14,
                        backgroundColor: subtlePillBg,
                        borderWidth: 1,
                        borderColor: C.line,
                        overflow: 'hidden',
                      }}
                    >
                      {cueAgentRows.length > 1 || unboundCueCount > 0 ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 11, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line }}>
                          <Text style={{ color: C.text2, fontSize: 11, fontWeight: '600' }}>
                            {t('账号下 Bot（{0}/{1}）', { '0': String(boundCueCount), '1': String(cueAgentRows.length) })}
                          </Text>
                          {unboundCueCount > 0 ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={t('一键添加全部 Cue Bot')}
                              disabled={busyRow}
                              onPress={() => void bindAllCueAgents(account)}
                              style={({ pressed }) => ({ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: bluePillBg, opacity: pressed ? 0.72 : 1 })}
                            >
                              <Text style={{ color: bluePillInk, fontSize: 10.5, fontWeight: '600' }}>{t('添加全部 Bot')}</Text>
                            </Pressable>
                          ) : null}
                        </View>
                      ) : null}
                      {cueAgentRows.map((item, agentIndex) => {
                        const itemId = item.bot?.id || item.binding?.id;
                        const itemBound = Boolean(item.binding && itemId && hasNativeSession(item.binding));
                        return (
                          <View key={item.id}>
                            {agentIndex > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 52 }} /> : null}
                            <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 11, paddingVertical: 9, gap: 10 }}>
                              <BotAvatar
                                shape={item.shape}
                                color={item.color}
                                provider="cue"
                                avatarStyle={item.avatarStyle}
                                size={32}
                                ringColor={subtlePillBg}
                              />
                              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                                  <Text numberOfLines={1} style={{ color: C.text, fontSize: 13.5, fontWeight: '600', flexShrink: 1 }}>
                                    {item.name}
                                  </Text>
                                  {item.isPrimary ? (
                                    <View testID={`cue-primary-badge-${item.id}`} style={{ paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 999, backgroundColor: bluePillBg }}>
                                      <Text style={{ color: bluePillInk, fontSize: 10, fontWeight: '700' }}>{t('主 Bot')}</Text>
                                    </View>
                                  ) : cueAgentRows.length > 1 ? (
                                    <View style={{ paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 999, backgroundColor: surface, borderWidth: 1, borderColor: C.line }}>
                                      <Text style={{ color: C.text2, fontSize: 10, fontWeight: '500' }}>{t('副 Bot')}</Text>
                                    </View>
                                  ) : null}
                                </View>
                                <Text numberOfLines={1} style={{ color: C.text2, fontSize: 11.5 }}>
                                  {itemBound
                                    ? (item.binding?.section || t('已添加到对话列表'))
                                    : t('未添加到对话')}
                                  {item.description ? ` · ${item.description}` : ''}
                                </Text>
                              </View>
                              {itemBound && itemId ? (
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                  <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={t('编辑 {0}', { '0': item.name })}
                                    disabled={savingDraft}
                                    onPress={() => void openBot('cue', account, item.id)}
                                    style={({ pressed }) => ({ paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999, backgroundColor: surface, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}
                                  >
                                    <Text style={{ color: C.text2, fontSize: 11.5, fontWeight: '500' }}>{t('编辑')}</Text>
                                  </Pressable>
                                  <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={agentIndex === 0 ? t('打开 Bot') : t('打开 {0}', { '0': item.name })}
                                    onPress={() => navigation.navigate('Chat', { threadId: `bot:${itemId}` })}
                                    style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: bluePillBg, opacity: pressed ? 0.72 : 1 })}
                                  >
                                    <Text style={{ color: bluePillInk, fontSize: 11.5, fontWeight: '600' }}>{t('对话')}</Text>
                                  </Pressable>
                                </View>
                              ) : (
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={t('添加 {0} 到对话', { '0': item.name })}
                                  disabled={busyRow || savingDraft}
                                  onPress={() => void openBot('cue', account, item.id)}
                                  style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: activePillBg, opacity: pressed ? 0.72 : 1 })}
                                >
                                  <Text style={{ color: activePillInk, fontSize: 11.5, fontWeight: '600' }}>{t('绑定 Bot')}</Text>
                                </Pressable>
                              )}
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  ) : null}

                  {provider === 'muse' && binding && bindingId ? (
                    <View
                      testID={`muse-account-bot-${account.accountId}`}
                      style={{
                        borderRadius: 13,
                        backgroundColor: subtlePillBg,
                        borderWidth: 1,
                        borderColor: C.line,
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingHorizontal: 11,
                        paddingVertical: 8.5,
                        gap: 10,
                      }}
                    >
                      <BotAvatar
                        shape={museBotShape}
                        color={museBotColor}
                        provider="muse"
                        accountId={account.accountId}
                        avatarStyle={museBotAvatarStyle}
                        size={34}
                        animated={museBotAvatarStyle === 'muse-live'}
                        deferCloudResolve
                        ringColor={subtlePillBg}
                      />
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text numberOfLines={1} style={{ color: C.text, fontSize: 14, fontWeight: '600' }}>
                          {primaryBot?.name || binding.name}
                        </Text>
                        <Text numberOfLines={1} style={{ color: C.text2, fontSize: 11.5 }}>
                          {isMuseLazySessionId(binding.sessionId)
                            ? t('首条消息自动建会话')
                            : (binding.section || t('已添加到对话列表'))}
                        </Text>
                      </View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t(canOpenBot ? '编辑 Bot 名称与头像' : '重新绑定 Bot 会话')}
                          disabled={savingDraft || (!canCreateBot && canOpenBot)}
                          onPress={() => void openBot(provider, account)}
                          style={({ pressed }) => ({ paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999, backgroundColor: surface, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}
                        >
                          <Text style={{ color: C.text2, fontSize: 11.5, fontWeight: '500' }}>{t('编辑 Bot')}</Text>
                        </Pressable>
                        {canOpenBot ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('打开 Bot')}
                            onPress={() => navigation.navigate('Chat', { threadId: `bot:${bindingId}` })}
                            style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: bluePillBg, opacity: pressed ? 0.72 : 1 })}
                          >
                            <Text style={{ color: bluePillInk, fontSize: 11.5, fontWeight: '600' }}>{t('对话')}</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  ) : null}

                  <View style={{ gap: 8, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line }}>
                    {connected ? (
                      <>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('同步 {0}', { '0': account.displayName || label })}
                            disabled={busyRow}
                            onPress={() => void syncOneAccount(provider, account)}
                            style={({ pressed }) => ({ flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 11, backgroundColor: subtlePillBg, opacity: pressed ? 0.72 : 1 })}
                          >
                            <Text numberOfLines={1} style={{ color: C.text, fontSize: 12, fontWeight: '600' }}>
                              {syncingAccountKey === rowKey ? t('正在同步…') : t('立即同步')}
                            </Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('授权 / 管理账号')}
                            onPress={() => openProvider(provider, account.accountId, account.sessionStoreId)}
                            style={({ pressed }) => ({ flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 11, backgroundColor: subtlePillBg, opacity: pressed ? 0.72 : 1 })}
                          >
                            <Text numberOfLines={1} style={{ color: C.text, fontSize: 12, fontWeight: '600' }}>{t('授权 / 管理账号')}</Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={confirmingSignOut ? t('确认退出授权') : t('退出授权')}
                            disabled={busyRow}
                            onPress={() => void signOutOneAccount(provider, account)}
                            style={({ pressed }) => ({ paddingHorizontal: 11, alignItems: 'center', paddingVertical: 7, borderRadius: 11, backgroundColor: confirmingSignOut ? `${C.red}1f` : subtlePillBg, opacity: pressed ? 0.72 : 1 })}
                          >
                            <Text numberOfLines={1} style={{ color: confirmingSignOut ? C.red : C.text2, fontSize: 12, fontWeight: confirmingSignOut ? '600' : '500' }}>
                              {confirmingSignOut ? t('再次点击确认退出') : t('退出授权')}
                            </Text>
                          </Pressable>
                        </View>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                          <Pressable
                            testID={`native-account-diagnose-${provider}-${account.accountId}`}
                            accessibilityRole="button"
                            accessibilityLabel={t('健康诊断')}
                            disabled={diagnosingKey === rowKey}
                            onPress={() => void runAccountDiagnostics(provider, account)}
                            style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: diagnosticsByKey[rowKey] ? bluePillBg : surface, borderWidth: 1, borderColor: diagnosticsByKey[rowKey] ? `${bluePillInk}44` : C.line, opacity: pressed ? 0.72 : 1 })}
                          >
                            <Text numberOfLines={1} style={{ color: diagnosticsByKey[rowKey] ? bluePillInk : C.text2, fontSize: 11, fontWeight: '600' }}>
                              {diagnosingKey === rowKey ? t('诊断中…') : t('健康诊断')}
                            </Text>
                          </Pressable>
                          <Pressable
                            testID={`native-account-export-${provider}-${account.accountId}`}
                            accessibilityRole="button"
                            accessibilityLabel={t('导出 Cookie')}
                            onPress={() => setExportingKey(current => (current === rowKey ? null : rowKey))}
                            style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: exportingKey === rowKey ? bluePillBg : surface, borderWidth: 1, borderColor: exportingKey === rowKey ? `${bluePillInk}44` : C.line, opacity: pressed ? 0.72 : 1 })}
                          >
                            <Text numberOfLines={1} style={{ color: exportingKey === rowKey ? bluePillInk : C.text2, fontSize: 11, fontWeight: '600' }}>
                              {t('导出 Cookie')}
                            </Text>
                          </Pressable>
                          {provider === 'muse' ? (
                            <>
                              <Pressable
                                testID={`native-account-invite-muse-${account.accountId}`}
                                accessibilityRole="button"
                                accessibilityLabel={t('邀请码')}
                                onPress={() => {
                                  if (inviteOpenKey === rowKey) {
                                    setInviteOpenKey(null);
                                  } else {
                                    setInviteOpenKey(rowKey);
                                    if (!inviteByKey[rowKey]) void loadAccountInvite(account.accountId, false);
                                  }
                                }}
                                style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: inviteOpenKey === rowKey ? bluePillBg : surface, borderWidth: 1, borderColor: inviteOpenKey === rowKey ? `${bluePillInk}44` : C.line, opacity: pressed ? 0.72 : 1 })}
                              >
                                <Text numberOfLines={1} style={{ color: inviteOpenKey === rowKey ? bluePillInk : C.text2, fontSize: 11, fontWeight: '600' }}>
                                  {t('邀请码')}
                                </Text>
                              </Pressable>
                              <Pressable
                                testID={`native-account-yolo-muse-${account.accountId}`}
                                accessibilityRole="button"
                                accessibilityLabel={t('自动放行开关')}
                                onPress={() => {
                                  const next: MuseApprovalPolicy = yoloEnabled ? 'manual' : 'yolo';
                                  void setMuseApprovalPolicy(account.accountId, next);
                                }}
                                style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: yoloEnabled ? '#f59e0b1f' : surface, borderWidth: 1, borderColor: yoloEnabled ? '#f59e0b55' : C.line, opacity: pressed ? 0.72 : 1 })}
                              >
                                <Text numberOfLines={1} style={{ color: yoloEnabled ? '#d97706' : C.text2, fontSize: 11, fontWeight: '600' }}>
                                  {yoloEnabled ? t('自动放行: 开') : t('自动放行: 关')}
                                </Text>
                              </Pressable>
                            </>
                          ) : null}
                          {!busyRow ? (
                            <Pressable
                              testID={`native-account-note-btn-${provider}-${account.accountId}`}
                              accessibilityRole="button"
                              accessibilityLabel={t('备注')}
                              onPress={() => {
                                if (editingNoteKey === rowKey) {
                                  setEditingNoteKey(null);
                                  setNoteDraft('');
                                } else {
                                  setEditingNoteKey(rowKey);
                                  setNoteDraft(account.note || accountEmail || '');
                                }
                              }}
                              style={({ pressed }) => ({
                                paddingHorizontal: 10,
                                paddingVertical: 5,
                                borderRadius: 999,
                                backgroundColor: editingNoteKey === rowKey ? bluePillBg : surface,
                                borderWidth: 1,
                                borderColor: editingNoteKey === rowKey ? `${bluePillInk}44` : C.line,
                                opacity: pressed ? 0.72 : 1,
                              })}
                            >
                              <Text style={{ color: editingNoteKey === rowKey ? bluePillInk : C.text2, fontSize: 11, fontWeight: '600' }}>
                                {t('备注')}
                              </Text>
                            </Pressable>
                          ) : null}
                          {!busyRow ? (
                            <Pressable
                              testID={`native-account-delete-${provider}-${account.accountId}`}
                              accessibilityRole="button"
                              accessibilityLabel={confirmingDelete ? t('确认删除账号') : t('删除账号')}
                              onPress={() => void deleteOneAccount(provider, account)}
                              style={({ pressed }) => ({
                                paddingHorizontal: 10,
                                paddingVertical: 5,
                                borderRadius: 999,
                                backgroundColor: confirmingDelete ? `${C.red}1f` : surface,
                                borderWidth: 1,
                                borderColor: confirmingDelete ? `${C.red}55` : C.line,
                                opacity: pressed ? 0.72 : 1,
                              })}
                            >
                              <Text style={{ color: confirmingDelete ? C.red : C.text2, fontSize: 11, fontWeight: confirmingDelete ? '600' : '500' }}>
                                {confirmingDelete ? t('确认删除') : t('删除')}
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                      </>
                    ) : (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t('重新登录')}
                          onPress={() => openProvider(provider, account.accountId, undefined, false, 'web')}
                          style={({ pressed }) => ({ flex: 1, alignItems: 'center', paddingVertical: 7.5, borderRadius: 11, backgroundColor: '#f59e0b22', opacity: pressed ? 0.72 : 1 })}
                        >
                          <Text style={{ color: '#d97706', fontSize: 12, fontWeight: '600' }}>{t('重新登录')}</Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t('导入凭据重新授权')}
                          onPress={() => openProvider(provider, account.accountId, undefined, false, 'import')}
                          style={({ pressed }) => ({ flex: 1, alignItems: 'center', paddingVertical: 7.5, borderRadius: 11, backgroundColor: subtlePillBg, opacity: pressed ? 0.72 : 1 })}
                        >
                          <Text style={{ color: C.text2, fontSize: 12, fontWeight: '500' }}>{t(provider === 'cue' ? '导入凭据' : '导入 Cookie')}</Text>
                        </Pressable>
                        <Pressable
                          testID={`native-account-delete-${provider}-${account.accountId}`}
                          accessibilityRole="button"
                          accessibilityLabel={confirmingDelete ? t('确认删除账号') : t('删除账号')}
                          disabled={busyRow}
                          onPress={() => void deleteOneAccount(provider, account)}
                          style={({ pressed }) => ({ paddingHorizontal: 11, alignItems: 'center', paddingVertical: 7.5, borderRadius: 11, backgroundColor: confirmingDelete ? `${C.red}1f` : redSoftBg, opacity: pressed ? 0.72 : 1 })}
                        >
                          <Text numberOfLines={1} style={{ color: C.red, fontSize: 12, fontWeight: confirmingDelete ? '600' : '500' }}>
                            {confirmingDelete ? t('再次点击确认删除') : t('删除账号')}
                          </Text>
                        </Pressable>
                      </View>
                    )}
                  </View>

                  {provider === 'muse' && inviteOpenKey === rowKey ? (
                    <View
                      testID={`native-account-invite-panel-muse-${account.accountId}`}
                      style={{ paddingHorizontal: 12, paddingVertical: 10, borderRadius: 13, backgroundColor: subtlePillBg, borderWidth: 1, borderColor: C.line, gap: 7 }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <Text style={{ color: C.text, fontSize: 12.5, fontWeight: '700' }}>{t('Muse 官方邀请码')}</Text>
                        <Pressable
                          disabled={inviteLoadingKey === rowKey}
                          onPress={() => void loadAccountInvite(account.accountId, false)}
                          style={({ pressed }) => ({ paddingHorizontal: 8, paddingVertical: 3.5, borderRadius: 999, backgroundColor: surface, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}
                        >
                          <Text style={{ color: C.text2, fontSize: 11, fontWeight: '600' }}>
                            {inviteLoadingKey === rowKey ? t('读取中…') : t('刷新')}
                          </Text>
                        </Pressable>
                      </View>
                      {inviteErr ? (
                        <Text style={{ color: C.red, fontSize: 11.5 }}>{inviteErr}</Text>
                      ) : inviteInfo?.code ? (
                        <>
                          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                            <Text selectable style={{ color: bluePillInk, fontSize: 15, fontWeight: '700', letterSpacing: 0.6 }}>
                              {inviteInfo.code}
                            </Text>
                            {inviteInfo.usesRemaining !== undefined && inviteInfo.maxUses !== undefined ? (
                              <Text style={{ color: C.text2, fontSize: 11.5 }}>
                                {t('剩余 {0} / {1} 次', { '0': String(inviteInfo.usesRemaining), '1': String(inviteInfo.maxUses) })}
                              </Text>
                            ) : null}
                          </View>
                          {inviteInfo.reward?.title || inviteInfo.reward?.body ? (
                            <Text style={{ color: C.text2, fontSize: 11.5, lineHeight: 16 }}>
                              {[inviteInfo.reward?.title, inviteInfo.reward?.body].filter(Boolean).join(' · ')}
                            </Text>
                          ) : null}
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                            <Pressable
                              onPress={() => void copyInviteField(account.accountId, inviteInfo.code || '', t('邀请码'))}
                              style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 9, backgroundColor: surface, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}
                            >
                              <Text style={{ color: C.text, fontSize: 11.5, fontWeight: '600' }}>{t('复制邀请码')}</Text>
                            </Pressable>
                            {inviteInfo.inviteLink ? (
                              <Pressable
                                onPress={() => void copyInviteField(account.accountId, inviteInfo.inviteLink || '', t('邀请链接'))}
                                style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 9, backgroundColor: surface, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}
                              >
                                <Text style={{ color: C.text, fontSize: 11.5, fontWeight: '600' }}>{t('复制链接')}</Text>
                              </Pressable>
                            ) : null}
                            {inviteInfo.shareText ? (
                              <Pressable
                                onPress={() => void copyInviteField(account.accountId, inviteInfo.shareText || '', t('分享文案'))}
                                style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 9, backgroundColor: surface, borderWidth: 1, borderColor: C.line, opacity: pressed ? 0.72 : 1 })}
                              >
                                <Text style={{ color: C.text, fontSize: 11.5, fontWeight: '600' }}>{t('复制文案')}</Text>
                              </Pressable>
                            ) : null}
                          </View>
                        </>
                      ) : inviteLoadingKey === rowKey ? (
                        <ActivityIndicator size="small" color={bluePillInk} />
                      ) : (
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <Text style={{ color: C.text2, fontSize: 11.5, flex: 1 }}>
                            {inviteInfo?.subtitle || t('当前账号尚未生成可用邀请码')}
                          </Text>
                          <Pressable
                            onPress={() => void loadAccountInvite(account.accountId, true)}
                            style={({ pressed }) => ({ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 9, backgroundColor: bluePillBg, opacity: pressed ? 0.72 : 1 })}
                          >
                            <Text style={{ color: bluePillInk, fontSize: 11.5, fontWeight: '600' }}>{t('生成邀请码')}</Text>
                          </Pressable>
                        </View>
                      )}
                      {inviteFb ? <Text style={{ color: emeraldInk, fontSize: 11.5, fontWeight: '500' }}>{inviteFb}</Text> : null}
                    </View>
                  ) : null}

                  {diagnosticsByKey[rowKey] ? (() => {
                    const report = diagnosticsByKey[rowKey];
                    const badgeColor = report.status === 'healthy' ? '#16a34a' : (report.status === 'vm_sleeping' || report.status === 'degraded') ? '#d97706' : C.red;
                    const badgeBg = report.status === 'healthy' ? emeraldBg : (report.status === 'vm_sleeping' || report.status === 'degraded') ? '#f59e0b16' : redSoftBg;
                    return (
                      <View
                        testID={`native-account-health-${provider}-${account.accountId}`}
                        style={{ paddingHorizontal: 11, paddingVertical: 9, borderRadius: 12, backgroundColor: badgeBg, borderWidth: 1, borderColor: `${badgeColor}33`, gap: 3 }}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: badgeColor }} />
                          <Text style={{ flex: 1, color: badgeColor, fontSize: 12, fontWeight: '600' }}>{report.summary}</Text>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('关闭诊断结果')}
                            hitSlop={6}
                            onPress={() => setDiagnosticsByKey(current => { const next = { ...current }; delete next[rowKey]; return next; })}
                          >
                            <Text style={{ color: badgeColor, fontSize: 13.5, fontWeight: '700' }}>×</Text>
                          </Pressable>
                        </View>
                        {report.advice ? <Text style={{ color: C.text2, fontSize: 11.5, lineHeight: 16 }}>{report.advice}</Text> : null}
                        {report.detail ? <Text numberOfLines={2} style={{ color: C.text2, fontSize: 11, opacity: 0.85 }}>{report.detail}</Text> : null}
                      </View>
                    );
                  })() : null}

                  {exportingKey === rowKey ? (
                    <View
                      testID={`native-account-export-panel-${provider}-${account.accountId}`}
                      style={{ paddingHorizontal: 11, paddingVertical: 9, borderRadius: 12, backgroundColor: subtlePillBg, borderWidth: 1, borderColor: C.line, gap: 7 }}
                    >
                      <Text style={{ color: '#d97706', fontSize: 11, lineHeight: 15 }}>
                        {t('Cookie 包含账号登录凭据，请妥善保管，切勿发送给他人。')}
                      </Text>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        {([
                          { id: 'json' as const, label: 'JSON' },
                          { id: 'header' as const, label: t('Cookie 头') },
                          { id: 'netscape' as const, label: 'Netscape' },
                        ]).map(fmt => (
                          <Pressable
                            key={fmt.id}
                            testID={`native-account-export-copy-${fmt.id}-${provider}-${account.accountId}`}
                            accessibilityRole="button"
                            disabled={exportBusyKey === rowKey}
                            onPress={() => void copyExportedCookies(provider, account, fmt.id)}
                            style={({ pressed }) => ({
                              flex: 1,
                              alignItems: 'center',
                              paddingVertical: 6,
                              borderRadius: 9,
                              backgroundColor: surface,
                              borderWidth: 1,
                              borderColor: C.line,
                              opacity: exportBusyKey === rowKey ? 0.5 : pressed ? 0.72 : 1,
                            })}
                          >
                            <Text style={{ color: C.text, fontSize: 11.5, fontWeight: '600' }}>{fmt.label}</Text>
                          </Pressable>
                        ))}
                      </View>
                      {exportFeedbackByKey[rowKey] ? (
                        <Text style={{ color: emeraldInk, fontSize: 11.5, fontWeight: '500' }}>{exportFeedbackByKey[rowKey]}</Text>
                      ) : null}
                    </View>
                  ) : null}

                  {rowError ? (
                    <View style={{ paddingHorizontal: 11, paddingVertical: 9, borderRadius: 12, backgroundColor: redSoftBg, borderWidth: 1, borderColor: `${C.red}33` }}>
                      <Text accessibilityRole="alert" style={{ color: C.red, fontSize: 12, lineHeight: 17 }}>{rowError}</Text>
                    </View>
                  ) : null}

                  {rowDraft ? renderDraftEditor(rowDraft) : null}
              </View>
            );
          })}
          {provider !== 'cue' ? (
          <Pressable
            testID={`add-account-row-${provider}`}
            accessibilityRole="button"
            accessibilityLabel={t('添加 {0} 账号', { '0': label })}
            onPress={() => openProvider(provider, undefined, undefined, true, 'web')}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 14,
              paddingVertical: 12,
              borderRadius: 16,
              backgroundColor: surface,
              borderWidth: 1,
              borderColor: C.line,
              opacity: pressed ? 0.72 : 1,
              ...cardShadow,
            })}
          >
            <Text style={{ color: bluePillInk, fontSize: 13.5, fontWeight: '600' }}>
              + {t('添加 {0} 账号', { '0': label })}
            </Text>
            <Text style={{ color: bluePillInk, fontSize: 16 }}>›</Text>
          </Pressable>
          ) : null}
          </View>
        ) : (
          <View
            style={{
              borderRadius: 20,
              backgroundColor: surface,
              borderWidth: 1,
              borderColor: C.line,
              overflow: 'hidden',
              ...cardShadow,
            }}
          >
            <Pressable
              accessibilityRole="button"
              onPress={() => openProvider(provider, undefined, undefined, true, 'web')}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 14, opacity: pressed ? 0.72 : 1 })}
            >
              <PlatformIconTile kind={provider} size={46} ringColor={surface} />
              <View style={{ flex: 1, gap: 3 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                  <Text style={{ color: C.text, fontSize: 15, fontWeight: '600' }}>{t('尚未绑定账号')}</Text>
                  <PlatformTagPill kind={provider} label={label} />
                </View>
                <Text style={{ color: C.text2, fontSize: 12, lineHeight: 17 }}>
                  {provider === 'cue'
                    ? t('支持内置隔离浏览器登录、系统 Safari 登录，或粘贴会话 Cookie / Token 导入。')
                    : t('支持内置隔离浏览器登录，或粘贴含 hatch_sess 的会话 Cookie 导入。')}
                </Text>
              </View>
              <Text style={{ color: C.text2, fontSize: 18 }}>›</Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  };

  const draftVisibleInProvider = Boolean(
    draft &&
      ((draft.provider === 'cue' && (filter === 'all' || filter === 'cue')) ||
        (draft.provider === 'muse' && (filter === 'all' || filter === 'muse'))) &&
      accounts.some(row => row.provider === draft.provider && row.accountId === draft.accountId),
  );

  return (
    <Page title={t('账号管理')}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 2 }}>
          {filterTabs.map(tab => {
            const active = filter === tab.id;
            return (
              <Pressable
                key={tab.id}
                testID={`account-filter-${tab.id}`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setFilter(tab.id)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: 999,
                  backgroundColor: active ? activePillBg : surface,
                  borderWidth: 1,
                  borderColor: active ? activePillBg : C.line,
                  opacity: pressed ? 0.75 : 1,
                  ...(active ? {} : pillShadow),
                })}
              >
                {tab.icon ? <BrandGlyph kind={tab.icon} size={16} /> : null}
                <Text style={{ color: active ? activePillInk : C.text, fontSize: 13, fontWeight: active ? '700' : '500' }}>{tab.label}</Text>
                <Text style={{ color: active ? activePillInk : C.text2, fontSize: 12, opacity: active ? 0.8 : 0.7 }}>{tab.count}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View
          testID="botark-account-summary"
          style={{
            paddingHorizontal: 14,
            paddingVertical: 12,
            borderRadius: 18,
            backgroundColor: surface,
            borderWidth: 1,
            borderColor: C.line,
            gap: 10,
            ...cardShadow,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1, minWidth: 0 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: connectedAccountCount > 0 ? '#10b981' : C.text2 }} />
              <Text numberOfLines={1} style={{ color: C.text, fontSize: 13, fontWeight: '700' }}>
                {`${connectedAccountCount} ${t('已连接账号')} · ${boundNativeCount} ${t('原生 Bot')}`}
              </Text>
            </View>
            {connection.status === 'connected' && relayReadyCount > 0 ? (
              <View testID="native-relay-ready-pill" style={{ paddingHorizontal: 8.5, paddingVertical: 3, borderRadius: 999, backgroundColor: emeraldBg }}>
                <Text style={{ color: emeraldInk, fontSize: 11, fontWeight: '600' }}>
                  {t('跨空间就绪')} · {relayReadyCount}
                </Text>
              </View>
            ) : codexProjects.length > 0 ? (
              <View style={{ paddingHorizontal: 8.5, paddingVertical: 3, borderRadius: 999, backgroundColor: subtlePillBg }}>
                <Text style={{ color: C.text2, fontSize: 11, fontWeight: '500' }}>
                  {t('{0} 个项目组', { '0': String(codexProjects.length) })}
                </Text>
              </View>
            ) : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingTop: 9, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line }}>
            <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
              <Text style={{ color: C.text, fontSize: 15, fontWeight: '700' }}>{museRows.length}</Text>
              <Text style={{ color: C.text2, fontSize: 10.5 }}>{t('Muse 账号')}</Text>
            </View>
            <View style={{ width: StyleSheet.hairlineWidth, height: 22, backgroundColor: C.line }} />
            <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
              <Text style={{ color: C.text, fontSize: 15, fontWeight: '700' }}>{cueRows.length}</Text>
              <Text style={{ color: C.text2, fontSize: 10.5 }}>{t('Cue 账号')}</Text>
            </View>
            <View style={{ width: StyleSheet.hairlineWidth, height: 22, backgroundColor: C.line }} />
            <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
              <Text style={{ color: bluePillInk, fontSize: 15, fontWeight: '700' }}>
                {museRows.filter(row => getMuseApprovalPolicy(row.accountId) === 'yolo').length}
              </Text>
              <Text style={{ color: C.text2, fontSize: 10.5 }}>{t('自动放行')}</Text>
            </View>
          </View>
        </View>

        {accountStatusMessage ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, backgroundColor: '#f59e0b16', borderWidth: 1, borderColor: '#f59e0b38' }}>
            <Text accessibilityRole="alert" style={{ flex: 1, color: '#d97706', fontSize: 12, lineHeight: 17 }}>{accountStatusMessage}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('关闭提示')}
              hitSlop={8}
              onPress={() => setAccountStatusMessage('')}
              style={({ pressed }) => ({ paddingHorizontal: 5, paddingVertical: 2, opacity: pressed ? 0.6 : 1 })}
            >
              <Text style={{ color: '#d97706', fontSize: 14, fontWeight: '600' }}>×</Text>
            </Pressable>
          </View>
        ) : null}

        {loading && accounts.length === 0 ? (
          <View style={{ alignItems: 'center', padding: 16 }}>
            <ActivityIndicator color={bluePillInk} />
            <Text style={{ color: C.text2, marginTop: 8 }}>{t('正在读取已绑定账号…')}</Text>
          </View>
        ) : null}

        <Text style={{ color: C.text2, fontSize: 12.5, fontWeight: '600', paddingHorizontal: 4, marginBottom: -6 }}>
          {t('个人智能体')}
        </Text>

        {filter === 'all' || filter === 'cue' ? renderProvider('cue', 'Cue', 'cue.im') : null}
        {filter === 'all' || filter === 'muse' ? renderProvider('muse', 'Muse', 'muse.ai') : null}

        {filter === 'all' || filter === 'codex' ? (
          <View style={{ gap: 8 }}>
            <SectionLabel>{t('Codex 工作区 · Magpie')}</SectionLabel>
            <View style={{ borderRadius: 20, backgroundColor: surface, borderWidth: 1, borderColor: C.line, overflow: 'hidden', ...cardShadow }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 }}>
                <PlatformIconTile kind="codex" size={46} status={connection.status === 'connected' ? 'online' : 'offline'} ringColor={surface} />
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                    <Text style={{ color: C.text, fontWeight: '700', fontSize: 15.5 }}>{codexBot?.name || t('Codex 监督员')}</Text>
                    <PlatformTagPill kind="codex" label="Codex" />
                  </View>
                  <Text style={{ color: C.text2, fontSize: 12.5 }}>
                    {`${connection.status === 'connected' ? codexState : t('未连接 Hermes')} · ${t('{0} 个项目组', { '0': String(codexProjects.length) })}`}
                  </Text>
                </View>
                {codexBot ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('打开 Codex Bot')}
                    onPress={() => {
                      if (liveCodexScope.current === codexScope && codexScope.active) navigation.navigate('Chat', { threadId: `bot:${codexBot.id}` });
                    }}
                    style={{ paddingHorizontal: 11, paddingVertical: 6.5, borderRadius: 999, backgroundColor: emeraldBg }}
                  >
                    <Text style={{ color: emeraldInk, fontSize: 12, fontWeight: '600' }}>{t('打开 Bot')}</Text>
                  </Pressable>
                ) : null}
              </View>
              {codexStatusError ? <Text accessibilityRole="alert" style={{ color: C.text2, fontSize: 12, paddingHorizontal: 14, paddingBottom: 8 }}>{codexStatusError}</Text> : null}
              {codexError ? <Text accessibilityRole="alert" style={{ color: C.text2, fontSize: 12, paddingHorizontal: 14, paddingBottom: 8 }}>{codexError}</Text> : null}
              {codexProjects.map(project => {
                const expanded = openCodexProjects[project.id] ?? false;
                return (
                  <View key={project.id} style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingHorizontal: 14, paddingVertical: 10, gap: 6 }}>
                    <Pressable
                      testID={`codex-account-project:${project.id}`}
                      accessibilityRole="button"
                      accessibilityState={{ expanded }}
                      onPress={() => setOpenCodexProjects(current => ({ ...current, [project.id]: !expanded }))}
                      style={{ minHeight: 36, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
                    >
                      <Text style={{ color: C.text, fontSize: 13, fontWeight: '600' }}>{`${project.kind === 'project' ? project.name : t(project.name)} · ${project.chats.length}`}</Text>
                      <Text style={{ color: C.text2, fontSize: 13 }}>{expanded ? '⌄' : '›'}</Text>
                    </Pressable>
                    {expanded ? project.chats.map(chat => (
                      <Pressable
                        key={chat.id}
                        accessibilityRole="button"
                        accessibilityLabel={t('打开 Codex 会话：{0}', { '0': chat.title || chat.id })}
                        onPress={() => {
                          if (liveCodexScope.current === codexScope && codexScope.active) navigation.navigate('CodexSupervisor', { threadId: chat.id, connectionUrl: codexScope.url });
                        }}
                        style={{ paddingVertical: 7, paddingHorizontal: 10, borderRadius: 10, backgroundColor: subtlePillBg }}
                      >
                        <Text numberOfLines={1} style={{ color: C.text, fontSize: 12.5 }}>{chat.title || chat.id}</Text>
                        <Text numberOfLines={1} style={{ color: C.text2, fontSize: 10.5 }}>{chat.status?.type === 'active' ? t('正在运行') : t('已有会话')}{chat.summary ? ` · ${chat.summary}` : ''}</Text>
                      </Pressable>
                    )) : null}
                  </View>
                );
              })}
              {codexLoading && !codexSidebar ? <View style={{ alignItems: 'center', padding: 12 }}><ActivityIndicator color={emeraldInk} /><Text style={{ color: C.text2, marginTop: 6 }}>{t('正在读取 Codex 项目和会话…')}</Text></View> : null}
              {!codexLoading && !codexError && codexSidebar && codexSidebar.threads.length === 0 ? <Text style={{ color: C.text2, fontSize: 12, paddingHorizontal: 14, paddingBottom: 12 }}>{t('电脑上暂无可用的 Codex 会话。')}</Text> : null}
              {codexSidebar?.nextCursor ? <PrimaryButton label={t(codexLoading ? '读取中' : '加载更多 Codex 会话')} tone="quiet" disabled={codexLoading || !codexScope.active} onPress={() => void refreshCodexChats(codexSidebar.nextCursor || undefined)} /> : null}
              <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingBottom: 12, paddingTop: 2 }}>
                <Pressable
                  accessibilityRole="button"
                  disabled={codexLoading || !codexScope.active}
                  onPress={() => { void refreshCodexChats(); void refreshCodexStatus(); }}
                  style={{ paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, backgroundColor: subtlePillBg, opacity: codexLoading || !codexScope.active ? 0.5 : 1 }}
                >
                  <Text style={{ color: C.text2, fontSize: 12, fontWeight: '500' }}>{t(codexLoading ? '读取中' : '刷新 Codex 项目与会话')}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => navigation.navigate('CodexSupervisor')}
                  style={{ paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, backgroundColor: subtlePillBg }}
                >
                  <Text style={{ color: C.text2, fontSize: 12, fontWeight: '500' }}>{t('打开 Codex 工作区')}</Text>
                </Pressable>
              </View>
            </View>
          </View>
        ) : null}

        <View
          testID="muse-connection-policy-card"
          style={{
            borderRadius: 18,
            backgroundColor: surface,
            borderWidth: 1,
            borderColor: C.line,
            padding: 14,
            gap: 11,
            ...cardShadow,
          }}
        >
          <View style={{ gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <Text style={{ color: C.text, fontSize: 13.5, fontWeight: '600' }}>
                {t('Muse 同 IP 并发保活上限')}
              </Text>
              <View style={{ flexDirection: 'row', gap: 5 }}>
                {[1, 2, 3, 4].map(limitOption => {
                  const selected = warmPoolLimit === limitOption;
                  return (
                    <Pressable
                      key={limitOption}
                      testID={`muse-warm-limit-${limitOption}`}
                      accessibilityRole="button"
                      onPress={() => void updateWarmPoolLimit(limitOption)}
                      style={{
                        paddingHorizontal: 9,
                        paddingVertical: 4.5,
                        borderRadius: 999,
                        backgroundColor: selected ? activePillBg : subtlePillBg,
                      }}
                    >
                      <Text style={{ color: selected ? activePillInk : C.text2, fontSize: 11.5, fontWeight: '600' }}>
                        {limitOption === 2 ? `${limitOption} (${t('推荐')})` : String(limitOption)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <Text style={{ color: C.text2, fontSize: 11.5, lineHeight: 16 }}>
              {t('限制同一代理节点下同时保活的 Muse 账号数，超出自动休眠并在打开对话时自动唤醒，降低风控与断连。')}
            </Text>
          </View>

          <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, paddingTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: C.text, fontSize: 13.5, fontWeight: '600' }}>
                {t('Muse 语音通话优先 ICE-TCP')}
              </Text>
              <Text style={{ color: C.text2, fontSize: 11.5, lineHeight: 16 }}>
                {t('代理不支持 UDP 或语音易断连时开启；未开启时若 UDP 受阻也会自动切换为 TCP。')}
              </Text>
            </View>
            <Pressable
              testID="muse-voice-prefer-tcp-toggle"
              accessibilityRole="button"
              onPress={() => void toggleVoicePreferTcp()}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 6.5,
                borderRadius: 999,
                backgroundColor: voicePreferTcp ? bluePillBg : subtlePillBg,
              }}
            >
              <Text style={{ color: voicePreferTcp ? bluePillInk : C.text2, fontSize: 11.5, fontWeight: '600' }}>
                {voicePreferTcp ? t('已开启') : t('自动')}
              </Text>
            </Pressable>
          </View>

          {policyFeedback ? <Text style={{ color: emeraldInk, fontSize: 12, fontWeight: '500' }}>{policyFeedback}</Text> : null}
        </View>

        <View
          testID="native-proxy-card"
          style={{
            borderRadius: 18,
            backgroundColor: surface,
            borderWidth: 1,
            borderColor: proxyConfig.enabled ? `${bluePillInk}44` : C.line,
            overflow: 'hidden',
            ...cardShadow,
          }}
        >
          <Pressable
            testID="native-proxy-toggle"
            accessibilityRole="button"
            accessibilityState={{ expanded: proxyExpanded }}
            onPress={() => setProxyExpanded(value => !value)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              paddingHorizontal: 14,
              paddingVertical: 11,
              opacity: pressed ? 0.78 : 1,
            })}
          >
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: proxyConfig.enabled ? '#2563eb' : '#10b981' }} />
            <View style={{ flex: 1, gap: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: C.text, fontSize: 13.5, fontWeight: '600' }}>
                {t('独立网络代理')}
              </Text>
              <Text numberOfLines={1} style={{ color: C.text2, fontSize: 11.5 }}>
                {proxyConfig.enabled
                  ? t('仅本应用代理已启用 · {0}', { '0': formatNativeProxyAddress(proxyConfig) })
                  : t('仅作用于 Cue 与 Muse，可选填写本地代理端口')}
              </Text>
            </View>
            <View style={{ paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, backgroundColor: proxyConfig.enabled ? bluePillBg : subtlePillBg }}>
              <Text style={{ color: proxyConfig.enabled ? bluePillInk : C.text2, fontSize: 11.5, fontWeight: '600' }}>
                {proxyExpanded ? t('收起') : t('配置')}
              </Text>
            </View>
          </Pressable>

          {proxyExpanded ? (
            <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line, padding: 13, gap: 10 }}>
              <Text style={{ color: C.text2, fontSize: 12, lineHeight: 17 }}>
                {t('填写本机代理端口后，仅让 Cue 与 Muse 走独立代理通道，不影响系统其他应用。')}
              </Text>

              <View style={{ gap: 8 }}>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {(['http', 'socks5'] as const).map(item => {
                    const selected = proxyScheme === item;
                    return (
                      <Pressable
                        key={item}
                        accessibilityRole="button"
                        onPress={() => setProxyScheme(item)}
                        style={{
                          paddingHorizontal: 11,
                          paddingVertical: 5,
                          borderRadius: 999,
                          backgroundColor: selected ? activePillBg : subtlePillBg,
                        }}
                      >
                        <Text style={{ color: selected ? activePillInk : C.text2, fontSize: 11.5, fontWeight: '600' }}>
                          {item.toUpperCase()}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <TextInput
                  testID="native-proxy-input"
                  accessibilityLabel={t('独立代理地址')}
                  value={proxyInput}
                  onChangeText={setProxyInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder={t('例如 127.0.0.1:7890 或 socks5://127.0.0.1:1080')}
                  placeholderTextColor={C.text2}
                  style={{
                    color: C.text,
                    backgroundColor: subtlePillBg,
                    borderRadius: 11,
                    borderWidth: 1,
                    borderColor: C.line,
                    paddingHorizontal: 11,
                    paddingVertical: 9,
                    fontSize: 13,
                  }}
                />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {PROXY_PRESETS.map(preset => (
                    <Pressable
                      key={preset.label}
                      accessibilityRole="button"
                      onPress={() => {
                        setProxyScheme(preset.scheme);
                        setProxyInput(preset.value);
                      }}
                      style={({ pressed }) => ({
                        paddingHorizontal: 9,
                        paddingVertical: 4.5,
                        borderRadius: 999,
                        backgroundColor: subtlePillBg,
                        borderWidth: 1,
                        borderColor: C.line,
                        opacity: pressed ? 0.72 : 1,
                      })}
                    >
                      <Text style={{ color: C.text2, fontSize: 11 }}>{preset.label}</Text>
                    </Pressable>
                  ))}
                </View>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {proxyConfig.enabled ? (
                    <View style={{ flex: 1 }}>
                      <PrimaryButton
                        label={t('关闭代理')}
                        tone="quiet"
                        disabled={proxySaving}
                        onPress={() => void saveProxy('')}
                      />
                    </View>
                  ) : null}
                  <View style={{ flex: 1 }}>
                    <PrimaryButton
                      label={proxySaving ? t('正在应用…') : t('保存并生效')}
                      disabled={proxySaving || (!proxyInput.trim() && !proxyConfig.enabled)}
                      onPress={() => void saveProxy()}
                    />
                  </View>
                </View>
              </View>

              {proxyFeedback ? <Text style={{ color: emeraldInk, fontSize: 12, fontWeight: '500' }}>{proxyFeedback}</Text> : null}
              {proxyError ? <Text accessibilityRole="alert" style={{ color: C.red, fontSize: 12 }}>{proxyError}</Text> : null}
            </View>
          ) : null}
        </View>

        {draft && !draftVisibleInProvider ? <Card><View style={{ padding: 10 }}>{renderDraftEditor(draft)}</View></Card> : null}
        {draftError && !draft && !draftErrorAccountKey ? <Hint>{draftError}</Hint> : null}
        <PrimaryButton label={t('刷新账号列表')} tone="quiet" onPress={() => void refresh()} />
        {accounts.length > 0 ? <Hint>{t('账号登录状态由手机本机保存；账号不可用时可进入对应平台重新授权。')}</Hint> : null}
      </ScrollView>
    </Page>
  );
}
