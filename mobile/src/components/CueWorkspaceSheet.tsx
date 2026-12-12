import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  Share,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import type { Bot, Thread } from '../data';
import { t, useTranslation } from '../i18n';
import {
  createCueKnowledge,
  createCueRemoteMcpConnector,
  deleteCueConnector,
  deleteCueKnowledge,
  deleteCueSchedule,
  deleteCueSessionFile,
  deleteCueTrigger,
  enableCueConnector,
  fetchCueCredits,
  getCueDownloadUrl,
  getCueSandboxStatus,
  hardRestartCueSandbox,
  listCueAgentVoices,
  listCueConnectors,
  listCueKnowledge,
  listCueSchedules,
  listCueSessionFiles,
  listCueSkills,
  listCueTriggers,
  startCueSandbox,
  toggleCueKnowledge,
  toggleCueSchedule,
  toggleCueSkill,
  toggleCueTrigger,
  updateCueAgentVoice,
  type CueConnectorItem,
  type CueCreditsInfo,
  type CueKnowledgeItem,
  type CueSandboxStatus,
  type CueSessionFile,
  type CueSkillItem,
  type CueTriggerItem,
  type CueVoiceOption,
} from '../cueNative';
import { nativeQuotaLabel, nativeQuotaRemainingPercent } from '../nativeAgents';
import type { Schedule } from '../schedules';
import { ACCENTS, themedStyles } from '../theme';
import { BotAvatar } from './BotAvatar';
import {
  CheckIcon,
  ExportIcon,
  FileIcon,
  GridIcon,
  MonitorIcon,
  PhoneIcon,
  PhotoIcon,
  SparklesIcon,
  VolumeIcon,
} from './Icons';
import {
  WorkspaceActionPill,
  WorkspaceEmptyState,
  WorkspaceErrorBanner,
  WorkspaceLoadingRow,
  WorkspaceSectionHeader,
  WorkspaceSheetShell,
  WorkspaceStatusBadge,
  WorkspaceTabStrip,
} from './workspace';

export type CueWorkspaceTab = 'files' | 'tasks' | 'memory' | 'skills' | 'connectors' | 'more';

const TAB_ACCENTS: Record<CueWorkspaceTab, string> = {
  files: ACCENTS.blue,
  tasks: ACCENTS.orange,
  memory: ACCENTS.pink,
  skills: ACCENTS.violet,
  connectors: ACCENTS.teal,
  more: ACCENTS.indigo,
};

function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function CueWorkspaceSheet({
  visible,
  onClose,
  bot,
  thread,
  initialTab = 'files',
  onPreviewImage,
  onStartCall,
  onOpenComputer,
  onOpenAutomations,
}: {
  visible: boolean;
  onClose: () => void;
  bot?: Bot;
  thread?: Thread;
  initialTab?: CueWorkspaceTab;
  onPreviewImage: (url: string, title: string) => void;
  onStartCall: () => void;
  onOpenComputer?: () => void;
  onOpenAutomations?: () => void;
}) {
  useTranslation();
  const { styles, C, INK } = useStyles();

  const nativeBinding = bot?.nativeBinding;
  const accountId = nativeBinding?.provider === 'cue' ? nativeBinding.accountId : '';
  const sessionId = thread?.sessionId || nativeBinding?.sessionId || '';
  const agentId = nativeBinding?.agentId || '';

  const [tab, setTab] = useState<CueWorkspaceTab>(initialTab);
  const [files, setFiles] = useState<CueSessionFile[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState('');
  const [fileBusyId, setFileBusyId] = useState('');

  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [triggers, setTriggers] = useState<CueTriggerItem[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [tasksError, setTasksError] = useState('');
  const [taskBusyId, setTaskBusyId] = useState('');
  const [triggerBusyUid, setTriggerBusyUid] = useState('');

  const [knowledge, setKnowledge] = useState<CueKnowledgeItem[]>([]);
  const [knowledgeLoading, setKnowledgeLoading] = useState(false);
  const [knowledgeError, setKnowledgeError] = useState('');
  const [knowledgeBusyUid, setKnowledgeBusyUid] = useState('');
  const [knowledgeFormOpen, setKnowledgeFormOpen] = useState(false);
  const [knowledgeNameDraft, setKnowledgeNameDraft] = useState('');
  const [knowledgeTriggerDraft, setKnowledgeTriggerDraft] = useState('');
  const [knowledgeContentDraft, setKnowledgeContentDraft] = useState('');
  const [savingKnowledge, setSavingKnowledge] = useState(false);

  const [skills, setSkills] = useState<CueSkillItem[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsError, setSkillsError] = useState('');
  const [skillBusyId, setSkillBusyId] = useState('');

  const [connectors, setConnectors] = useState<CueConnectorItem[]>([]);
  const [connectorsLoading, setConnectorsLoading] = useState(false);
  const [connectorsError, setConnectorsError] = useState('');
  const [connectorBusyUid, setConnectorBusyUid] = useState('');
  const [mcpFormOpen, setMcpFormOpen] = useState(false);
  const [mcpNameDraft, setMcpNameDraft] = useState('');
  const [mcpUrlDraft, setMcpUrlDraft] = useState('');
  const [mcpTransport, setMcpTransport] = useState<'http' | 'sse'>('http');
  const [mcpClientIdDraft, setMcpClientIdDraft] = useState('');
  const [mcpClientSecretDraft, setMcpClientSecretDraft] = useState('');
  const [savingMcp, setSavingMcp] = useState(false);

  const [voices, setVoices] = useState<CueVoiceOption[]>([]);
  const [activeVoiceId, setActiveVoiceId] = useState('');
  const [voicesLoading, setVoicesLoading] = useState(false);
  const [voiceBusyId, setVoiceBusyId] = useState('');
  const [voicesError, setVoicesError] = useState('');
  const [credits, setCredits] = useState<CueCreditsInfo | null>(null);
  const [sandboxStatus, setSandboxStatus] = useState<CueSandboxStatus | null>(null);
  const [wakingSandbox, setWakingSandbox] = useState(false);
  const [restartingSandbox, setRestartingSandbox] = useState(false);
  const [sandboxNotice, setSandboxNotice] = useState('');

  useEffect(() => {
    if (visible) {
      setTab(initialTab);
      setSandboxNotice('');
      setKnowledgeFormOpen(false);
      setMcpFormOpen(false);
    }
  }, [initialTab, visible]);

  const loadAccountOverview = useCallback(async () => {
    if (!accountId) return;
    const [creditRes, sandboxRes] = await Promise.all([
      fetchCueCredits(accountId).catch(() => null),
      sessionId ? getCueSandboxStatus(accountId, sessionId).catch(() => null) : Promise.resolve(null),
    ]);
    setCredits(creditRes);
    if (sandboxRes) setSandboxStatus(sandboxRes);
  }, [accountId, sessionId]);

  useEffect(() => {
    if (visible && accountId) {
      void loadAccountOverview();
    }
  }, [loadAccountOverview, visible, accountId]);

  const loadFiles = useCallback(async () => {
    if (!accountId || !sessionId) return;
    setFilesLoading(true);
    setFilesError('');
    try {
      setFiles(await listCueSessionFiles(accountId, sessionId));
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : t('读取 Cue 会话文件失败。'));
    } finally {
      setFilesLoading(false);
    }
  }, [accountId, sessionId]);

  const loadSchedules = useCallback(async () => {
    if (!accountId) return;
    setTasksLoading(true);
    setTasksError('');
    try {
      const [scheds, trigs] = await Promise.all([
        listCueSchedules(accountId),
        listCueTriggers(accountId).catch(() => []),
      ]);
      setSchedules(scheds);
      setTriggers(trigs);
    } catch (err) {
      setTasksError(err instanceof Error ? err.message : t('读取 Cue 定时任务失败。'));
    } finally {
      setTasksLoading(false);
    }
  }, [accountId]);

  const loadKnowledge = useCallback(async () => {
    if (!accountId) return;
    setKnowledgeLoading(true);
    setKnowledgeError('');
    try {
      setKnowledge(await listCueKnowledge(accountId, sessionId || undefined));
    } catch (err) {
      setKnowledgeError(err instanceof Error ? err.message : t('读取 Cue 知识库失败。'));
    } finally {
      setKnowledgeLoading(false);
    }
  }, [accountId, sessionId]);

  const loadSkills = useCallback(async () => {
    if (!accountId) return;
    setSkillsLoading(true);
    setSkillsError('');
    try {
      setSkills(await listCueSkills(accountId));
    } catch (err) {
      setSkillsError(err instanceof Error ? err.message : t('读取 Cue 技能列表失败。'));
    } finally {
      setSkillsLoading(false);
    }
  }, [accountId]);

  const loadConnectors = useCallback(async () => {
    if (!accountId) return;
    setConnectorsLoading(true);
    setConnectorsError('');
    try {
      setConnectors(await listCueConnectors(accountId));
    } catch (err) {
      setConnectorsError(err instanceof Error ? err.message : t('读取 Cue 连接器列表失败。'));
    } finally {
      setConnectorsLoading(false);
    }
  }, [accountId]);

  const loadVoices = useCallback(async () => {
    if (!accountId) return;
    setVoicesLoading(true);
    setVoicesError('');
    try {
      const result = await listCueAgentVoices(accountId, agentId);
      setVoices(result.voices);
      setActiveVoiceId(result.activeVoiceId);
    } catch (err) {
      setVoicesError(err instanceof Error ? err.message : t('读取 Cue 语音音色失败。'));
    } finally {
      setVoicesLoading(false);
    }
  }, [accountId, agentId]);

  const refreshActiveTab = useCallback(() => {
    if (!visible || !accountId) return;
    void loadAccountOverview();
    if (tab === 'files') void loadFiles();
    else if (tab === 'tasks') void loadSchedules();
    else if (tab === 'memory') void loadKnowledge();
    else if (tab === 'skills') void loadSkills();
    else if (tab === 'connectors') void loadConnectors();
    else if (tab === 'more') void loadVoices();
  }, [accountId, loadAccountOverview, loadConnectors, loadFiles, loadKnowledge, loadSchedules, loadSkills, loadVoices, tab, visible]);

  useEffect(() => {
    refreshActiveTab();
  }, [refreshActiveTab]);

  async function handleOpenFile(file: CueSessionFile) {
    if (!accountId || fileBusyId) return;
    setFileBusyId(file.id);
    try {
      const targetUrl = file.url ? await getCueDownloadUrl(accountId, file.url).catch(() => file.url) : (file.signedUrl || '');
      if (!targetUrl) {
        Alert.alert(t('暂无可用文件链接'));
        return;
      }
      if (file.isImage) {
        onPreviewImage(targetUrl, file.filename);
      } else {
        await Share.share({ title: file.filename, url: targetUrl, message: `${file.filename}\n${targetUrl}` });
      }
    } catch (err) {
      Alert.alert(err instanceof Error ? err.message : t('无法打开 Cue 文件。'));
    } finally {
      setFileBusyId('');
    }
  }

  function handleDeleteFile(file: CueSessionFile) {
    if (!accountId || !sessionId || fileBusyId) return;
    Alert.alert(
      t('删除文件'),
      t('确定要从 Cue 会话中删除「{0}」吗？', { '0': file.filename }),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('删除'),
          style: 'destructive',
          onPress: () => {
            setFileBusyId(file.id);
            void deleteCueSessionFile(accountId, sessionId, file.id)
              .then(() => {
                setFiles(current => current.filter(row => row.id !== file.id));
              })
              .catch(err => setFilesError(err instanceof Error ? err.message : t('删除 Cue 文件失败。')))
              .finally(() => setFileBusyId(''));
          },
        },
      ],
    );
  }

  async function handleToggleTask(job: Schedule) {
    if (!accountId || taskBusyId) return;
    const enable = job.state === 'paused';
    setTaskBusyId(job.id);
    setTasksError('');
    try {
      await toggleCueSchedule(accountId, job.id, enable);
      setSchedules(current => current.map(row => row.id === job.id ? { ...row, state: enable ? 'scheduled' : 'paused' } : row));
    } catch (err) {
      setTasksError(err instanceof Error ? err.message : t('更新 Cue 定时任务失败。'));
    } finally {
      setTaskBusyId('');
    }
  }

  async function handleDeleteTask(job: Schedule) {
    if (!accountId || taskBusyId) return;
    setTaskBusyId(job.id);
    setTasksError('');
    try {
      await deleteCueSchedule(accountId, job.id);
      setSchedules(current => current.filter(row => row.id !== job.id));
    } catch (err) {
      setTasksError(err instanceof Error ? err.message : t('删除 Cue 定时任务失败。'));
    } finally {
      setTaskBusyId('');
    }
  }

  async function handleToggleSkill(skill: CueSkillItem) {
    if (!accountId || skillBusyId) return;
    const next = !skill.enabled;
    setSkillBusyId(skill.id);
    setSkillsError('');
    try {
      await toggleCueSkill(accountId, skill.id, next);
      setSkills(current => current.map(row => row.id === skill.id ? { ...row, enabled: next } : row));
    } catch (err) {
      setSkillsError(err instanceof Error ? err.message : t('切换 Cue 技能失败。'));
    } finally {
      setSkillBusyId('');
    }
  }

  async function handleToggleConnector(connector: CueConnectorItem) {
    if (!accountId || connectorBusyUid) return;
    const next = !connector.enabled;
    setConnectorBusyUid(connector.uid);
    setConnectorsError('');
    try {
      await enableCueConnector(accountId, connector.uid, next);
      setConnectors(current => current.map(row => row.uid === connector.uid ? { ...row, enabled: next } : row));
    } catch (err) {
      setConnectorsError(err instanceof Error ? err.message : t('切换 Cue 连接器失败。'));
    } finally {
      setConnectorBusyUid('');
    }
  }

  async function handleSelectVoice(voice: CueVoiceOption) {
    if (!accountId || voiceBusyId) return;
    void Haptics.selectionAsync?.().catch(() => undefined);
    setVoiceBusyId(voice.id);
    setVoicesError('');
    try {
      await updateCueAgentVoice(accountId, agentId, voice.id);
      setActiveVoiceId(voice.id);
    } catch (err) {
      setVoicesError(err instanceof Error ? err.message : t('保存 Cue 语音音色失败。'));
    } finally {
      setVoiceBusyId('');
    }
  }

  async function handleWakeSandbox() {
    if (!accountId || wakingSandbox || restartingSandbox) return;
    void Haptics.selectionAsync?.().catch(() => undefined);
    setWakingSandbox(true);
    setSandboxNotice('');
    try {
      await startCueSandbox(accountId, sessionId);
      setSandboxNotice(t('已向 Cue 云端沙箱发送唤醒指令。'));
      if (sessionId) {
        const nextStatus = await getCueSandboxStatus(accountId, sessionId).catch(() => null);
        if (nextStatus) setSandboxStatus(nextStatus);
      }
    } catch (err) {
      setSandboxNotice(err instanceof Error ? err.message : t('唤醒 Cue 云端沙箱失败。'));
    } finally {
      setWakingSandbox(false);
    }
  }

  function handleHardRestartSandbox() {
    if (!accountId || restartingSandbox || wakingSandbox) return;
    Alert.alert(
      t('重启云端沙箱'),
      t('将强行重启当前 Cue 云端沙箱环境，正在运行的临时进程会中断。确认继续吗？'),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('重启'),
          style: 'destructive',
          onPress: () => {
            setRestartingSandbox(true);
            setSandboxNotice('');
            void hardRestartCueSandbox(accountId, sandboxStatus?.sandboxId)
              .then(async () => {
                setSandboxNotice(t('已提交 Cue 云端沙箱强制重启。'));
                if (sessionId) {
                  const nextStatus = await getCueSandboxStatus(accountId, sessionId).catch(() => null);
                  if (nextStatus) setSandboxStatus(nextStatus);
                }
              })
              .catch(err => setSandboxNotice(err instanceof Error ? err.message : t('重启 Cue 云端沙箱失败。')))
              .finally(() => setRestartingSandbox(false));
          },
        },
      ],
    );
  }

  async function handleToggleTrigger(trigger: CueTriggerItem, enabled: boolean) {
    if (!accountId || triggerBusyUid) return;
    setTriggerBusyUid(trigger.uid);
    setTasksError('');
    try {
      await toggleCueTrigger(accountId, trigger.uid, trigger.revision, enabled);
      setTriggers(current => current.map(row => row.uid === trigger.uid ? { ...row, enabled, revision: row.revision + 1 } : row));
    } catch (err) {
      setTasksError(err instanceof Error ? err.message : t('切换 Cue 触发器状态失败。'));
    } finally {
      setTriggerBusyUid('');
    }
  }

  function handleDeleteTrigger(trigger: CueTriggerItem) {
    if (!accountId || triggerBusyUid) return;
    Alert.alert(
      t('删除触发器'),
      t('确定要删除自动触发器「{0}」吗？', { '0': trigger.title }),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('删除'),
          style: 'destructive',
          onPress: () => {
            setTriggerBusyUid(trigger.uid);
            setTasksError('');
            void deleteCueTrigger(accountId, trigger.uid, trigger.revision)
              .then(() => setTriggers(current => current.filter(row => row.uid !== trigger.uid)))
              .catch(err => setTasksError(err instanceof Error ? err.message : t('删除 Cue 触发器失败。')))
              .finally(() => setTriggerBusyUid(''));
          },
        },
      ],
    );
  }

  async function handleCreateKnowledge() {
    if (!accountId || savingKnowledge) return;
    setSavingKnowledge(true);
    setKnowledgeError('');
    try {
      await createCueKnowledge(accountId, {
        name: knowledgeNameDraft,
        content: knowledgeContentDraft,
        trigger: knowledgeTriggerDraft,
      });
      setKnowledgeNameDraft('');
      setKnowledgeTriggerDraft('');
      setKnowledgeContentDraft('');
      setKnowledgeFormOpen(false);
      await loadKnowledge();
    } catch (err) {
      setKnowledgeError(err instanceof Error ? err.message : t('创建 Cue 知识失败。'));
    } finally {
      setSavingKnowledge(false);
    }
  }

  async function handleToggleKnowledge(item: CueKnowledgeItem, enabled: boolean) {
    if (!accountId || knowledgeBusyUid) return;
    setKnowledgeBusyUid(item.uid);
    setKnowledgeError('');
    try {
      await toggleCueKnowledge(accountId, item.uid, enabled);
      setKnowledge(current => current.map(row => row.uid === item.uid ? { ...row, enabled } : row));
    } catch (err) {
      setKnowledgeError(err instanceof Error ? err.message : t('切换 Cue 知识状态失败。'));
    } finally {
      setKnowledgeBusyUid('');
    }
  }

  function handleDeleteKnowledge(item: CueKnowledgeItem) {
    if (!accountId || knowledgeBusyUid) return;
    Alert.alert(
      t('删除知识'),
      t('确定要删除 Cue 知识「{0}」吗？', { '0': item.name }),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('删除'),
          style: 'destructive',
          onPress: () => {
            setKnowledgeBusyUid(item.uid);
            setKnowledgeError('');
            void deleteCueKnowledge(accountId, item.uid)
              .then(() => setKnowledge(current => current.filter(row => row.uid !== item.uid)))
              .catch(err => setKnowledgeError(err instanceof Error ? err.message : t('删除 Cue 知识失败。')))
              .finally(() => setKnowledgeBusyUid(''));
          },
        },
      ],
    );
  }

  async function handleCreateRemoteMcp() {
    if (!accountId || savingMcp) return;
    setSavingMcp(true);
    setConnectorsError('');
    try {
      await createCueRemoteMcpConnector(accountId, {
        name: mcpNameDraft,
        serverUrl: mcpUrlDraft,
        transport: mcpTransport,
        clientId: mcpClientIdDraft,
        clientSecret: mcpClientSecretDraft,
      });
      setMcpNameDraft('');
      setMcpUrlDraft('');
      setMcpClientIdDraft('');
      setMcpClientSecretDraft('');
      setMcpFormOpen(false);
      await loadConnectors();
    } catch (err) {
      setConnectorsError(err instanceof Error ? err.message : t('添加 Cue 远程 MCP 连接器失败。'));
    } finally {
      setSavingMcp(false);
    }
  }

  function handleRemoveConnector(connector: CueConnectorItem) {
    if (!accountId || connectorBusyUid) return;
    Alert.alert(
      t('移除连接器'),
      t('确定要移除「{0}」吗？', { '0': connector.name }),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('移除'),
          style: 'destructive',
          onPress: () => {
            setConnectorBusyUid(connector.uid);
            setConnectorsError('');
            void deleteCueConnector(accountId, connector.uid, Boolean(connector.isBuiltIn))
              .then(() => setConnectors(current => current.filter(row => row.uid !== connector.uid)))
              .catch(err => setConnectorsError(err instanceof Error ? err.message : t('移除 Cue 连接器失败。')))
              .finally(() => setConnectorBusyUid(''));
          },
        },
      ],
    );
  }

  const quotaPct = nativeQuotaRemainingPercent(nativeBinding?.quota as any);
  const quotaText = nativeQuotaLabel(nativeBinding?.quota);
  const renderErrorBanner = (message: string, onRetry?: () => void) => (
    <WorkspaceErrorBanner message={message} onRetry={onRetry} />
  );

  const tabs: Array<{ id: CueWorkspaceTab; label: string; count?: number; accent: string }> = [
    { id: 'files', label: t('文件'), count: files.length || undefined, accent: TAB_ACCENTS.files },
    { id: 'tasks', label: t('定时与触发'), count: (schedules.length + triggers.length) || undefined, accent: TAB_ACCENTS.tasks },
    { id: 'memory', label: t('知识库'), count: knowledge.length || undefined, accent: TAB_ACCENTS.memory },
    { id: 'skills', label: t('技能'), count: skills.length || undefined, accent: TAB_ACCENTS.skills },
    { id: 'connectors', label: t('连接器'), count: connectors.length || undefined, accent: TAB_ACCENTS.connectors },
    { id: 'more', label: t('音色与主机'), accent: TAB_ACCENTS.more },
  ];

  const creditsLabel = credits
    ? t('剩余 {0} 积分', { '0': Math.round(credits.remainingCredits) })
    : quotaText;
  const effectiveQuotaPct = credits && credits.limitCredits > 0
    ? Math.max(0, Math.min(100, Math.round((credits.remainingCredits / credits.limitCredits) * 100)))
    : quotaPct;

  const subtitle = [
    nativeBinding?.accountEmail || 'cue.im',
    creditsLabel || '',
    sandboxStatus ? (sandboxStatus.running ? t('沙箱运行中') : t('沙箱待机')) : '',
  ].filter(Boolean).join(' · ');

  return (
    <WorkspaceSheetShell
      visible={visible}
      onClose={onClose}
      height="88%"
      testID="cue-workspace-sheet"
      containerStyle={styles.container}
      hero={{
        avatar: (
          <BotAvatar
            shape={bot?.shape || 'cercle'}
            color={bot?.color || ACCENTS.blue}
            provider="cue"
            accountId={accountId}
            avatarStyle={bot?.avatarStyle || nativeBinding?.avatarStyle || 'brand'}
            size={46}
            animated={false}
            ringColor={C.cardRaised}
          />
        ),
        title: bot?.name || thread?.name || 'Cue',
        badge: <WorkspaceStatusBadge label="Cue" accentColor={ACCENTS.violet} />,
        subtitle,
        quotaPercent: effectiveQuotaPct,
        quotaTintColor: ACCENTS.blue,
        onRefresh: refreshActiveTab,
        onClose,
        footer: (
          <>
            <View style={styles.quickActionRow}>
              <WorkspaceActionPill
                testID="cue-ws-call-btn"
                primary
                label={t('实时通话')}
                icon={<PhoneIcon size={14} color={INK.onPaper} />}
                onPress={onStartCall}
              />
              {onOpenComputer ? (
                <WorkspaceActionPill
                  testID="cue-ws-computer-btn"
                  label={t('云端电脑')}
                  icon={<MonitorIcon size={14} color={C.text} />}
                  onPress={() => {
                    onClose();
                    setTimeout(() => onOpenComputer(), 120);
                  }}
                />
              ) : null}
              <WorkspaceActionPill
                testID="cue-ws-sandbox-btn"
                disabled={wakingSandbox}
                label={wakingSandbox ? t('唤醒中…') : t('唤醒沙箱')}
                icon={<SparklesIcon size={14} color={C.text} />}
                onPress={() => void handleWakeSandbox()}
              />
            </View>
            {sandboxNotice ? <Text style={styles.noticeLine}>{sandboxNotice}</Text> : null}
          </>
        ),
      }}
      navigation={
        <WorkspaceTabStrip
          tabs={tabs}
          activeTab={tab}
          onSelect={setTab}
          testIDPrefix="cue-ws-tab"
        />
      }
    >
      <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
          {tab === 'files' ? (
            <>
              {filesError ? renderErrorBanner(filesError, () => void loadFiles()) : null}
              {filesLoading ? (
                <WorkspaceLoadingRow label={t('正在同步 Cue 会话文件…')} />
              ) : files.length === 0 ? (
                <WorkspaceEmptyState
                  compact
                  message={t('当前 Cue 会话暂无云端文件或产物，可通过输入框左下角加号上传图片与文档。')}
                />
              ) : (
                files.map(file => (
                  <View key={file.id} style={styles.itemCard}>
                    <Pressable
                      disabled={Boolean(fileBusyId)}
                      onPress={() => void handleOpenFile(file)}
                      style={({ pressed }) => [styles.itemMain, pressed && styles.pressed]}
                    >
                      <View style={styles.itemIconBox}>
                        {file.isImage ? <PhotoIcon size={16} color={C.blue} /> : <FileIcon size={16} color={C.text} />}
                      </View>
                      <View style={styles.itemCopy}>
                        <Text numberOfLines={1} style={styles.itemTitle}>{file.filename}</Text>
                        <Text numberOfLines={1} style={styles.itemSub}>
                          {[file.isImage ? t('图片') : t('文件'), formatFileSize(file.sizeBytes)].filter(Boolean).join(' · ') || file.contentType || 'Cue'}
                        </Text>
                      </View>
                      <ExportIcon size={14} color={INK.quiet} />
                    </Pressable>
                    <Pressable
                      disabled={Boolean(fileBusyId)}
                      accessibilityRole="button"
                      accessibilityLabel={t('删除文件')}
                      onPress={() => handleDeleteFile(file)}
                      style={({ pressed }) => [styles.tinyDeleteBtn, pressed && styles.pressed]}
                    >
                      <Text style={[styles.tinyBtnText, { color: C.red }]}>{t('删除')}</Text>
                    </Pressable>
                  </View>
                ))
              )}
            </>
          ) : null}

          {tab === 'tasks' ? (
            <>
              {tasksError ? renderErrorBanner(tasksError, () => void loadSchedules()) : null}
              {tasksLoading ? (
                <WorkspaceLoadingRow label={t('正在读取 Cue 定时任务…')} />
              ) : schedules.length === 0 ? (
                <WorkspaceEmptyState
                  compact
                  message={t('当前 Cue 账号暂无定时任务。')}
                  action={onOpenAutomations ? (
                    <Pressable onPress={() => { onClose(); setTimeout(() => onOpenAutomations(), 120); }} style={styles.smallPillBtn}>
                      <Text style={styles.smallPillBtnText}>{t('打开自动化总览')}</Text>
                    </Pressable>
                  ) : null}
                />
              ) : (
                schedules.map(job => {
                  const paused = job.state === 'paused';
                  return (
                    <View key={job.id} style={styles.itemCard}>
                      <View style={styles.itemCopy}>
                        <Text numberOfLines={1} style={styles.itemTitle}>{job.name}</Text>
                        <Text numberOfLines={1} style={styles.itemSub}>
                          {job.when || job.expression} · {paused ? t('已暂停') : t('运行中')}
                        </Text>
                      </View>
                      <Pressable
                        disabled={Boolean(taskBusyId)}
                        onPress={() => void handleToggleTask(job)}
                        style={({ pressed }) => [styles.tinyBtn, !paused && styles.tinyBtnOn, pressed && styles.pressed]}
                      >
                        <Text style={styles.tinyBtnText}>{paused ? t('恢复') : t('暂停')}</Text>
                      </Pressable>
                      <Pressable
                        disabled={Boolean(taskBusyId)}
                        onPress={() => void handleDeleteTask(job)}
                        style={({ pressed }) => [styles.tinyDeleteBtn, pressed && styles.pressed]}
                      >
                        <Text style={[styles.tinyBtnText, { color: C.red }]}>{t('删除')}</Text>
                      </Pressable>
                    </View>
                  );
                })
              )}

              <View testID="cue-triggers-section" style={styles.sectionHeaderRow}>
                <Text style={styles.sectionHeaderTitle}>{t('自动触发器')}</Text>
                <Text style={styles.sectionHeaderCount}>{triggers.length}</Text>
              </View>
              {triggers.length === 0 ? (
                <WorkspaceEmptyState compact message={t('当前 Cue 账号暂无事件或 Webhook 自动触发器。')} />
              ) : (
                triggers.map(trig => (
                  <View key={trig.uid} style={styles.itemCard}>
                    <View style={styles.itemCopy}>
                      <Text numberOfLines={1} style={styles.itemTitle}>{trig.title}</Text>
                      <Text numberOfLines={1} style={styles.itemSub}>
                        {[trig.mode, trig.description, trig.enabled ? t('已启用') : t('已停用')].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    <Switch
                      value={trig.enabled}
                      disabled={Boolean(triggerBusyUid)}
                      onValueChange={val => void handleToggleTrigger(trig, val)}
                    />
                    <Pressable
                      disabled={Boolean(triggerBusyUid)}
                      onPress={() => handleDeleteTrigger(trig)}
                      style={({ pressed }) => [styles.tinyDeleteBtn, pressed && styles.pressed]}
                    >
                      <Text style={[styles.tinyBtnText, { color: C.red }]}>{t('删除')}</Text>
                    </Pressable>
                  </View>
                ))
              )}
            </>
          ) : null}

          {tab === 'memory' ? (
            <>
              {knowledgeError ? renderErrorBanner(knowledgeError, () => void loadKnowledge()) : null}
              <WorkspaceSectionHeader
                title={t('永久知识库')}
                right={(
                  <Pressable
                    testID="cue-knowledge-add-toggle"
                    onPress={() => setKnowledgeFormOpen(open => !open)}
                    style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.smallPillBtnText}>{knowledgeFormOpen ? t('取消新增') : t('+ 新增知识')}</Text>
                  </Pressable>
                )}
              />

              {knowledgeFormOpen ? (
                <View testID="cue-knowledge-form" style={styles.sectionCard}>
                  <TextInput
                    value={knowledgeNameDraft}
                    onChangeText={setKnowledgeNameDraft}
                    placeholder={t('知识标题（必填，如 代码规范）')}
                    placeholderTextColor={INK.quiet}
                    style={styles.formInput}
                  />
                  <TextInput
                    value={knowledgeTriggerDraft}
                    onChangeText={setKnowledgeTriggerDraft}
                    placeholder={t('触发场景或关键词（可选）')}
                    placeholderTextColor={INK.quiet}
                    style={styles.formInput}
                  />
                  <TextInput
                    value={knowledgeContentDraft}
                    onChangeText={setKnowledgeContentDraft}
                    placeholder={t('知识具体内容与偏好要求（必填）')}
                    placeholderTextColor={INK.quiet}
                    multiline
                    style={[styles.formInput, { minHeight: 72, textAlignVertical: 'top' }]}
                  />
                  <View style={styles.formActionRow}>
                    <Pressable
                      disabled={savingKnowledge}
                      onPress={() => void handleCreateKnowledge()}
                      style={({ pressed }) => [styles.quickPill, styles.quickPillPrimary, pressed && styles.pressed]}
                    >
                      <Text style={styles.quickPillPrimaryText}>{savingKnowledge ? t('保存中…') : t('保存知识')}</Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}

              {knowledgeLoading ? (
                <WorkspaceLoadingRow label={t('正在读取 Cue 知识库…')} />
              ) : knowledge.length === 0 ? (
                <WorkspaceEmptyState
                  compact
                  message={t('当前 Cue 账号暂无持久化知识条目，可点击右上角「+ 新增知识」让智能体长期记住你的偏好。')}
                />
              ) : (
                knowledge.map(item => (
                  <View key={item.uid} style={styles.itemCard}>
                    <View style={styles.itemCopy}>
                      <Text numberOfLines={1} style={styles.itemTitle}>{item.name}</Text>
                      <Text numberOfLines={2} style={styles.itemSub}>
                        {[item.trigger ? `${t('触发')}: ${item.trigger}` : '', item.content].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    <Switch
                      value={item.enabled}
                      disabled={Boolean(knowledgeBusyUid)}
                      onValueChange={val => void handleToggleKnowledge(item, val)}
                    />
                    <Pressable
                      disabled={Boolean(knowledgeBusyUid)}
                      onPress={() => handleDeleteKnowledge(item)}
                      style={({ pressed }) => [styles.tinyDeleteBtn, pressed && styles.pressed]}
                    >
                      <Text style={[styles.tinyBtnText, { color: C.red }]}>{t('删除')}</Text>
                    </Pressable>
                  </View>
                ))
              )}
            </>
          ) : null}

          {tab === 'skills' ? (
            <>
              {skillsError ? renderErrorBanner(skillsError, () => void loadSkills()) : null}
              {skillsLoading ? (
                <WorkspaceLoadingRow label={t('正在读取 Cue 技能…')} />
              ) : skills.length === 0 ? (
                <WorkspaceEmptyState compact message={t('当前 Cue 账号暂无已配置技能。')} />
              ) : (
                skills.map(skill => (
                  <View key={skill.id} style={styles.itemCard}>
                    <View style={styles.itemCopy}>
                      <Text numberOfLines={1} style={styles.itemTitle}>{skill.name}</Text>
                      {skill.description ? <Text numberOfLines={2} style={styles.itemSub}>{skill.description}</Text> : null}
                    </View>
                    <Pressable
                      disabled={Boolean(skillBusyId)}
                      onPress={() => void handleToggleSkill(skill)}
                      style={({ pressed }) => [styles.tinyBtn, skill.enabled && styles.tinyBtnOn, pressed && styles.pressed]}
                    >
                      <Text style={[styles.tinyBtnText, skill.enabled && { color: C.green }]}>
                        {skill.enabled ? t('已启用') : t('已停用')}
                      </Text>
                    </Pressable>
                  </View>
                ))
              )}
            </>
          ) : null}

          {tab === 'connectors' ? (
            <>
              {connectorsError ? renderErrorBanner(connectorsError, () => void loadConnectors()) : null}
              <WorkspaceSectionHeader
                title={t('已配置连接器')}
                right={(
                  <Pressable
                    testID="cue-mcp-add-toggle"
                    onPress={() => setMcpFormOpen(open => !open)}
                    style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
                  >
                    <Text style={styles.smallPillBtnText}>{mcpFormOpen ? t('取消添加') : t('+ 添加远程 MCP')}</Text>
                  </Pressable>
                )}
              />

              {mcpFormOpen ? (
                <View testID="cue-mcp-form" style={styles.sectionCard}>
                  <TextInput
                    value={mcpNameDraft}
                    onChangeText={setMcpNameDraft}
                    placeholder={t('连接器名称（必填，如 GitHub MCP）')}
                    placeholderTextColor={INK.quiet}
                    style={styles.formInput}
                  />
                  <TextInput
                    value={mcpUrlDraft}
                    onChangeText={setMcpUrlDraft}
                    placeholder={t('远程服务地址（必填，https://...）')}
                    placeholderTextColor={INK.quiet}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.formInput}
                  />
                  <View style={styles.transportRow}>
                    <Pressable
                      onPress={() => setMcpTransport('http')}
                      style={[styles.tinyBtn, mcpTransport === 'http' && styles.tinyBtnOn]}
                    >
                      <Text style={[styles.tinyBtnText, mcpTransport === 'http' && { color: C.green }]}>HTTP</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setMcpTransport('sse')}
                      style={[styles.tinyBtn, mcpTransport === 'sse' && styles.tinyBtnOn]}
                    >
                      <Text style={[styles.tinyBtnText, mcpTransport === 'sse' && { color: C.green }]}>SSE</Text>
                    </Pressable>
                  </View>
                  <TextInput
                    value={mcpClientIdDraft}
                    onChangeText={setMcpClientIdDraft}
                    placeholder={t('OAuth Client ID（可选）')}
                    placeholderTextColor={INK.quiet}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.formInput}
                  />
                  <TextInput
                    value={mcpClientSecretDraft}
                    onChangeText={setMcpClientSecretDraft}
                    placeholder={t('OAuth Client Secret（可选）')}
                    placeholderTextColor={INK.quiet}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.formInput}
                  />
                  <View style={styles.formActionRow}>
                    <Pressable
                      disabled={savingMcp}
                      onPress={() => void handleCreateRemoteMcp()}
                      style={({ pressed }) => [styles.quickPill, styles.quickPillPrimary, pressed && styles.pressed]}
                    >
                      <Text style={styles.quickPillPrimaryText}>{savingMcp ? t('创建中…') : t('创建连接器')}</Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}

              {connectorsLoading ? (
                <WorkspaceLoadingRow label={t('正在读取 Cue 连接器…')} />
              ) : connectors.length === 0 ? (
                <WorkspaceEmptyState
                  compact
                  message={t('当前 Cue 账号暂无外部连接器，可通过右上角「+ 添加远程 MCP」接入。')}
                />
              ) : (
                connectors.map(conn => (
                  <View key={conn.uid} style={styles.itemCard}>
                    <View style={styles.itemCopy}>
                      <Text numberOfLines={1} style={styles.itemTitle}>{conn.name}</Text>
                      {conn.description ? <Text numberOfLines={2} style={styles.itemSub}>{conn.description}</Text> : null}
                    </View>
                    <Pressable
                      disabled={Boolean(connectorBusyUid)}
                      onPress={() => void handleToggleConnector(conn)}
                      style={({ pressed }) => [styles.tinyBtn, conn.enabled && styles.tinyBtnOn, pressed && styles.pressed]}
                    >
                      <Text style={[styles.tinyBtnText, conn.enabled && { color: C.green }]}>
                        {conn.enabled ? t('已开启') : t('未开启')}
                      </Text>
                    </Pressable>
                    <Pressable
                      disabled={Boolean(connectorBusyUid)}
                      onPress={() => handleRemoveConnector(conn)}
                      style={({ pressed }) => [styles.tinyDeleteBtn, pressed && styles.pressed]}
                    >
                      <Text style={[styles.tinyBtnText, { color: C.red }]}>{t('移除')}</Text>
                    </Pressable>
                  </View>
                ))
              )}
            </>
          ) : null}

          {tab === 'more' ? (
            <>
              {voicesError ? renderErrorBanner(voicesError, () => void loadVoices()) : null}
              <View style={styles.sectionCard}>
                <View style={styles.sectionCardHead}>
                  <VolumeIcon size={16} color={C.blue} />
                  <Text style={styles.sectionCardTitle}>{t('Cue 通话音色')}</Text>
                </View>
                {voicesLoading ? (
                  <WorkspaceLoadingRow label={t('正在读取官方语音音色…')} />
                ) : voices.length === 0 ? (
                  <Text style={styles.emptyText}>{t('已接入 Cue 官方 LiveKit 语音通道，当前账号使用默认官方音色。')}</Text>
                ) : (
                  <View style={styles.chipWrap}>
                    {voices.map(voice => {
                      const active = activeVoiceId === voice.id;
                      return (
                        <Pressable
                          key={voice.id}
                          testID={`cue-voice-chip-${voice.id}`}
                          disabled={Boolean(voiceBusyId)}
                          onPress={() => void handleSelectVoice(voice)}
                          style={[styles.voiceChip, active && styles.voiceChipOn]}
                        >
                          <Text numberOfLines={1} style={[styles.voiceChipText, active && styles.voiceChipTextOn]}>
                            {voice.name}
                          </Text>
                          {active ? <CheckIcon size={12} color={C.blue} /> : null}
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </View>

              <View style={styles.sectionCard}>
                <View style={styles.sectionCardHead}>
                  <GridIcon size={15} color={C.text} />
                  <Text style={styles.sectionCardTitle}>{t('快捷控制')}</Text>
                </View>
                <View style={styles.quickActionRow}>
                  <Pressable
                    testID="cue-ws-restart-sandbox-btn"
                    disabled={restartingSandbox || wakingSandbox}
                    onPress={handleHardRestartSandbox}
                    style={({ pressed }) => [styles.quickPill, pressed && styles.pressed]}
                  >
                    <Text style={[styles.quickPillText, { color: C.red }]}>
                      {restartingSandbox ? t('重启中…') : t('重启沙箱')}
                    </Text>
                  </Pressable>
                  {onOpenAutomations ? (
                    <Pressable
                      onPress={() => {
                        onClose();
                        setTimeout(() => onOpenAutomations(), 120);
                      }}
                      style={({ pressed }) => [styles.quickPill, pressed && styles.pressed]}
                    >
                      <Text style={styles.quickPillText}>{t('定时任务总览')}</Text>
                    </Pressable>
                  ) : null}
                  {onOpenComputer ? (
                    <Pressable
                      onPress={() => {
                        onClose();
                        setTimeout(() => onOpenComputer(), 120);
                      }}
                      style={({ pressed }) => [styles.quickPill, pressed && styles.pressed]}
                    >
                      <Text style={styles.quickPillText}>{t('查看沙箱电脑')}</Text>
                    </Pressable>
                  ) : null}
                </View>
                {credits ? (
                  <Text style={styles.itemSub}>
                    {t('积分额度：剩余 {0} / 总额度 {1}（已用 {2}）', {
                      '0': Math.round(credits.remainingCredits),
                      '1': Math.round(credits.limitCredits),
                      '2': Math.round(credits.usedCredits),
                    })}
                  </Text>
                ) : null}
                {sandboxStatus ? (
                  <Text style={styles.itemSub}>
                    {t('沙箱状态：{0}', { '0': sandboxStatus.status })}
                    {sandboxStatus.sandboxId ? ` (${sandboxStatus.sandboxId})` : ''}
                  </Text>
                ) : null}
              </View>
            </>
          ) : null}
        </ScrollView>
    </WorkspaceSheetShell>
  );
}

const useStyles = themedStyles(({ C, INK, T }) => ({
  container: { gap: T.space.lg, paddingBottom: T.space.lg, maxHeight: '100%' },
  quickActionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: T.space.md },
  quickPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: T.radius.pill,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  quickPillPrimary: { backgroundColor: C.paper, borderColor: C.paper },
  quickPillText: { color: C.text, fontSize: T.type.bodySm, fontWeight: '600' },
  quickPillPrimaryText: { color: INK.onPaper, fontSize: T.type.bodySm, fontWeight: '600' },
  noticeLine: { color: C.blue, fontSize: T.type.caption },
  body: { maxHeight: 420 },
  bodyContent: { gap: T.space.md, paddingBottom: 14 },
  emptyText: { color: INK.quiet, fontSize: T.type.bodySm, lineHeight: 17 },
  smallPillBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: T.space.lg,
    paddingVertical: 5,
    borderRadius: T.radius.pill,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  smallPillBtnText: { color: C.text, fontSize: T.type.caption, fontWeight: '600' },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: T.space.md,
    padding: T.space.lg,
    borderRadius: 13,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  itemMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 9 },
  itemIconBox: {
    width: 32,
    height: 32,
    borderRadius: T.radius.md,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemCopy: { flex: 1, minWidth: 0, gap: T.space.xxs },
  itemTitle: { color: C.text, fontSize: T.type.body, fontWeight: '600' },
  itemSub: { color: INK.quiet, fontSize: T.type.caption },
  tinyBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: T.radius.pill,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  tinyBtnOn: { borderColor: `${T.accent.emerald}66`, backgroundColor: `${T.accent.emerald}14` },
  tinyDeleteBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: T.radius.pill,
    backgroundColor: `${C.red}12`,
    borderWidth: 1,
    borderColor: `${C.red}30`,
  },
  tinyBtnText: { color: INK.quiet, fontSize: 11, fontWeight: '600' },
  sectionCard: {
    padding: T.space.xl,
    borderRadius: T.radius.card,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: 9,
  },
  sectionCardHead: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  sectionCardTitle: { color: C.text, fontSize: T.type.body, fontWeight: '700' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  voiceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: T.space.xs,
    paddingHorizontal: T.space.lg,
    paddingVertical: T.space.sm,
    borderRadius: T.radius.pill,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    maxWidth: '48%',
  },
  voiceChipOn: { backgroundColor: `${T.accent.blue}16`, borderColor: T.accent.blue },
  voiceChipText: { color: C.text, fontSize: T.type.caption, fontWeight: '500', flexShrink: 1 },
  voiceChipTextOn: { color: T.accent.blue, fontWeight: '700' },
  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: T.space.xs },
  sectionHeaderTitle: { color: INK.quiet, fontSize: T.type.bodySm, fontWeight: '700' },
  sectionHeaderCount: { color: INK.quiet, fontSize: 11, fontWeight: '600' },
  formInput: {
    borderRadius: T.radius.md,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    paddingHorizontal: T.space.lg,
    paddingVertical: T.space.md,
    color: C.text,
    fontSize: 12.5,
  },
  formActionRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: T.space.md },
  transportRow: { flexDirection: 'row', alignItems: 'center', gap: T.space.md },
  pressed: { opacity: T.motion.pressOpacity },
}));
