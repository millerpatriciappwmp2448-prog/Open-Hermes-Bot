import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { t, useTranslation } from '../i18n';
import { useStore } from '../store';
import { themedStyles } from '../theme';
import {
  acceptMusePeerInvite,
  confirmMusePeerRequest,
  createMusePeerInvite,
  disconnectMusePeer,
  dismissMusePeerActivity,
  fetchMusePeersSnapshot,
  interconnectMuseGroupAccounts,
  pairTwoLocalMuseAccounts,
  readMusePeerSas,
  revokeMusePeerInvite,
  updateMusePeerTrustPreset,
  type MusePeerContact,
  type MusePeerSas,
  type MusePeersSnapshot,
  type MuseTrustPreset,
} from '../museConnections';
import {
  describeMuseAutoInterconnect,
  isMuseAutoInterconnectEnabled,
  markMuseAutoInterconnectKnown,
  readLastMuseAutoInterconnect,
  recordMuseAutoInterconnectAttempts,
  setMuseAutoInterconnectEnabled,
  subscribeMuseAutoInterconnect,
} from '../museAutoInterconnect';
import {
  BotsIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  ExportIcon,
  RefreshIcon,
  ShieldIcon,
  SparklesIcon,
} from './Icons';

function shortMuseId(id?: string): string {
  const clean = String(id || '').trim();
  if (clean.length <= 16) return clean;
  return `${clean.slice(0, 9)}…${clean.slice(-5)}`;
}

function presetLabel(preset: MuseTrustPreset): string {
  if (preset === 'trusted') return t('信任');
  if (preset === 'collaborator') return t('协作');
  return t('受限');
}

function contactStatusLabel(status: string): string {
  switch (status) {
    case 'verified': return t('已互联');
    case 'confirmed_local': return t('等待对方确认');
    case 'awaiting_sas': return t('待确认安全码');
    case 'identity_changed': return t('身份已变更');
    case 'unpaired': return t('已断开');
    default: return t('待确认');
  }
}

export function MuseConnectionsPanel({
  accountId,
  accountName,
  onOpenSpace,
}: {
  accountId: string;
  accountName?: string;
  onOpenSpace?: (spaceName: string, slug: string) => void;
}) {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const store = useStore();
  const bots = store.bots ?? [];

  const [snapshot, setSnapshot] = useState<MusePeersSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [minting, setMinting] = useState(false);
  const [latestInviteUrl, setLatestInviteUrl] = useState('');
  const [joinInput, setJoinInput] = useState('');
  const [joining, setJoining] = useState(false);
  const [pairingAccId, setPairingAccId] = useState('');
  const [sasByGenId, setSasByGenId] = useState<Record<string, MusePeerSas>>({});
  const [busyKey, setBusyKey] = useState('');
  const [autoEnabled, setAutoEnabled] = useState(true);
  const [autoNote, setAutoNote] = useState('');
  const [autoBusy, setAutoBusy] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => () => {
    mountedRef.current = false;
  }, []);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      void Promise.all([isMuseAutoInterconnectEnabled(), readLastMuseAutoInterconnect()])
        .then(([enabled, last]) => {
          if (!alive) return;
          setAutoEnabled(enabled);
          setAutoNote(describeMuseAutoInterconnect(last));
        })
        .catch(() => undefined);
    };
    refresh();
    const unsub = subscribeMuseAutoInterconnect(refresh);
    return () => { alive = false; unsub(); };
  }, []);

  const otherLocalMuseAccounts = useMemo(() => {
    const map = new Map<string, { accountId: string; name: string }>();
    for (const b of bots) {
      const nb = b.nativeBinding;
      if (nb?.provider !== 'muse' || !nb.accountId || nb.accountId === accountId) continue;
      if (!map.has(nb.accountId)) {
        map.set(nb.accountId, {
          accountId: nb.accountId,
          name: b.name || nb.accountName || nb.accountEmail || 'Muse',
        });
      }
    }
    return Array.from(map.values());
  }, [bots, accountId]);

  const loadSnapshot = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    setError('');
    try {
      const next = await fetchMusePeersSnapshot(accountId);
      setSnapshot(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('无法加载 Muse 互联状态。'));
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice(prev => (prev === msg ? '' : prev));
    }, 3600);
  };

  async function handleMintInvite() {
    if (minting) return;
    setMinting(true);
    setError('');
    try {
      const invite = await createMusePeerInvite(accountId, { offeredPreset: 'restricted', shortLink: true });
      const url = invite.url || invite.fragment;
      setLatestInviteUrl(url);
      if (url) {
        await Clipboard.setStringAsync(url).catch(() => undefined);
      }
      void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      showNotice(t('邀请链接已复制，发给好友即可建立 Muse 互联'));
      void loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('生成邀请链接失败。'));
    } finally {
      setMinting(false);
    }
  }

  async function handleJoinInvite() {
    const clean = joinInput.trim();
    if (!clean || joining) return;
    setJoining(true);
    setError('');
    try {
      const res = await acceptMusePeerInvite(accountId, clean);
      setJoinInput('');
      void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      showNotice(
        res.status === 'already_paired'
          ? t('双方已经建立过 Muse 互联')
          : t('已接受互联邀请，请在下方核对并确认安全码'),
      );
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('接受互联邀请失败。'));
    } finally {
      setJoining(false);
    }
  }

  async function handleToggleAuto(next: boolean) {
    if (autoBusy) return;
    setAutoEnabled(next);
    await setMuseAutoInterconnectEnabled(next).catch(() => undefined);
    void Haptics.selectionAsync?.().catch(() => undefined);
    const localIds = [accountId, ...otherLocalMuseAccounts.map(acc => acc.accountId)];
    if (!next || otherLocalMuseAccounts.length === 0) {
      if (next) await markMuseAutoInterconnectKnown(localIds).catch(() => undefined);
      return;
    }
    // 刚打开时顺手把本机现有账号补齐（已互连的会自动跳过）；先等开关动画与冷却记录落盘，再串行逐对建链。
    setAutoBusy(true);
    setError('');
    try {
      await recordMuseAutoInterconnectAttempts(localIds).catch(() => undefined);
      await new Promise(resolve => setTimeout(resolve, 140));
      if (!mountedRef.current) return;
      const res = await interconnectMuseGroupAccounts(
        [{ accountId, name: accountName || 'Muse' }, ...otherLocalMuseAccounts],
        { preset: 'trusted', concurrency: 1 },
      );
      if (!mountedRef.current) return;
      if (res.errors.length === 0) {
        await markMuseAutoInterconnectKnown(localIds).catch(() => undefined);
      }
      const parts: string[] = [];
      if (res.paired) parts.push(t('新配对 {0} 组', { 0: String(res.paired) }));
      if (res.alreadyPaired) parts.push(t('已互连 {0} 组', { 0: String(res.alreadyPaired) }));
      if (res.pending) parts.push(t('待确认 {0} 组', { 0: String(res.pending) }));
      if (res.errors.length) parts.push(t('失败 {0} 组', { 0: String(res.errors.length) }));
      showNotice(parts.join(' · ') || t('已完成检查'));
      if (res.errors.length && !res.paired && !res.alreadyPaired) setError(res.errors[0]);
      await loadSnapshot();
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : t('自动互连失败，请稍后重试。'));
      }
    } finally {
      if (mountedRef.current) setAutoBusy(false);
    }
  }

  async function handlePairLocal(target: { accountId: string; name: string }) {
    if (pairingAccId) return;
    setPairingAccId(target.accountId);
    setError('');
    try {
      const res = await pairTwoLocalMuseAccounts(accountId, target.accountId, {
        labelA: target.name,
        preset: 'trusted',
      });
      void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      if (res.status === 'already_paired') {
        showNotice(t('已与 {0} 完成云端互联', { 0: target.name }));
      } else if (res.status === 'paired') {
        showNotice(
          res.digits
            ? t('已自动与 {0} 完成云端互连（安全码 {1} 已核验）', { 0: target.name, 1: res.digits })
            : t('已自动与 {0} 完成云端互连', { 0: target.name }),
        );
      } else {
        showNotice(res.detail || t('已发起与 {0} 的云端互连，等待安全码同步', { 0: target.name }));
      }
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('自动互连失败，请稍后重试。'));
    } finally {
      setPairingAccId('');
    }
  }

  async function handleReadSas(genId: string) {
    setBusyKey(`sas:${genId}`);
    setError('');
    try {
      const sas = await readMusePeerSas(accountId, genId);
      if (!sas) {
        setError(t('对方尚未打开链接，安全码暂未生成。'));
        return;
      }
      setSasByGenId(prev => ({ ...prev, [genId]: sas }));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('读取安全码失败。'));
    } finally {
      setBusyKey('');
    }
  }

  async function handleConfirmRequest(genId: string) {
    setBusyKey(`confirm:${genId}`);
    setError('');
    try {
      let sas = sasByGenId[genId];
      if (!sas) {
        const fetched = await readMusePeerSas(accountId, genId).catch(() => null);
        if (fetched) sas = fetched;
      }
      await confirmMusePeerRequest(accountId, genId, sas?.ceremonyId);
      void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      showNotice(t('已确认互联配对'));
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('确认配对失败。'));
    } finally {
      setBusyKey('');
    }
  }

  async function handleChangePreset(contact: MusePeerContact, preset: MuseTrustPreset) {
    if (contact.trustPreset === preset) return;
    setBusyKey(`preset:${contact.museId}`);
    setError('');
    try {
      await updateMusePeerTrustPreset(accountId, contact.museId, preset);
      void Haptics.selectionAsync?.().catch(() => undefined);
      showNotice(t('已将 {0} 的权限设为「{1}」', { 0: contact.displayName, 1: presetLabel(preset) }));
      await loadSnapshot();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('更新共享权限失败。'));
    } finally {
      setBusyKey('');
    }
  }

  function handleDisconnect(contact: MusePeerContact) {
    Alert.alert(
      t('断开 Muse 互联？'),
      t('断开后，{0} 将不再与当前 Muse 自动协同或共享计划。', { 0: contact.displayName }),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('断开'),
          style: 'destructive',
          onPress: () => {
            setBusyKey(`disc:${contact.museId}`);
            void disconnectMusePeer(accountId, contact)
              .then(() => {
                showNotice(t('已断开与 {0} 的互联', { 0: contact.displayName }));
                return loadSnapshot();
              })
              .catch(err => setError(err instanceof Error ? err.message : t('断开失败。')))
              .finally(() => setBusyKey(''));
          },
        },
      ],
    );
  }

  const availablePresets: MuseTrustPreset[] = snapshot?.status?.invitePresets?.length
    ? snapshot.status.invitePresets
    : ['restricted', 'trusted'];
  const contacts = snapshot?.contacts || [];
  const requests = snapshot?.requests || [];
  const invites = snapshot?.invites || [];
  const sharedSpaces = snapshot?.sharedSpaces || [];
  const activity = snapshot?.activity || [];

  return (
    <View style={styles.root} testID="muse-connections-panel">
      {/* Hero Banner & Mint Invite CTA */}
      <View style={styles.heroCard}>
        <View style={styles.heroTopRow}>
          <View style={styles.heroIconWrap}>
            <BotsIcon size={18} color={C.blue} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={styles.heroTitle}>{t('Muse 互联功能')}</Text>
            <Text style={styles.heroSub} numberOfLines={1}>
              {snapshot?.status?.museId
                ? `${accountName || 'Muse'} · ${shortMuseId(snapshot.status.museId)}`
                : t('与其他 Muse 建立加密互联，协同计划与共享空间')}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('刷新')}
            onPress={() => void loadSnapshot()}
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          >
            {loading ? <ActivityIndicator size="small" color={C.text} /> : <RefreshIcon size={14} color={C.text} />}
          </Pressable>
        </View>

        <Text style={styles.heroDesc}>
          {t('默认仅协调共享计划，分享私密信息前会先征求你的批准。支持分享链接给好友，或一键互连本机多个 Muse 账号。')}
        </Text>

        <View style={styles.heroActions}>
          <Pressable
            testID="muse-connections-mint-btn"
            disabled={minting}
            onPress={() => void handleMintInvite()}
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
          >
            <SparklesIcon size={13} color={INK.onPaper} />
            <Text style={styles.primaryBtnText}>
              {minting ? t('正在生成链接…') : t('分享链接以建立连接')}
            </Text>
          </Pressable>
          {latestInviteUrl ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void Share.share({ message: latestInviteUrl, url: latestInviteUrl }).catch(() => undefined)}
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
            >
              <ExportIcon size={13} color={C.text} />
              <Text style={styles.secondaryBtnText}>{t('发送')}</Text>
            </Pressable>
          ) : null}
        </View>

        {/* Paste friend's invite link */}
        <View style={styles.joinRow}>
          <TextInput
            testID="muse-connections-join-input"
            value={joinInput}
            onChangeText={setJoinInput}
            placeholder={t('粘贴好友的 Muse 互联链接或邀请码…')}
            placeholderTextColor={INK.meta}
            style={styles.joinInput}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Pressable
            testID="muse-connections-join-btn"
            disabled={joining || !joinInput.trim()}
            onPress={() => void handleJoinInvite()}
            style={({ pressed }) => [
              styles.joinBtn,
              (!joinInput.trim() || joining) && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.joinBtnText}>{joining ? t('连接中…') : t('连接')}</Text>
          </Pressable>
        </View>
      </View>

      {notice ? (
        <View style={styles.noticeBanner}>
          <CheckIcon size={13} color={C.green} />
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {/* Auto interconnect newly added Muse accounts */}
      <View style={styles.rowCard} testID="muse-auto-interconnect-row">
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={styles.rowTitle}>{t('新增 Muse 时自动互连')}</Text>
          <Text style={styles.rowSub} numberOfLines={3}>
            {autoBusy
              ? t('正在云端互连…')
              : autoNote || t('以后添加的新 Muse 账号会自动与本机已有 Muse 完成安全码核验并互连')}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {autoBusy ? <ActivityIndicator size="small" color={C.text} /> : null}
          <Switch
            testID="muse-auto-interconnect-switch"
            value={autoEnabled}
            disabled={autoBusy}
            onValueChange={value => void handleToggleAuto(value)}
          />
        </View>
      </View>

      {/* One-tap local multi-Muse cloud pairing */}
      {otherLocalMuseAccounts.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('本机其他 Muse 账号（一键云端互连）')}</Text>
          {otherLocalMuseAccounts.map(acc => {
            const busy = pairingAccId === acc.accountId;
            return (
              <View key={acc.accountId} style={styles.rowCard}>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={styles.rowTitle} numberOfLines={1}>{acc.name}</Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {t('自动完成生成邀请 → 接受 → 8位安全码核验')}
                  </Text>
                </View>
                <Pressable
                  testID={`muse-local-pair-${acc.accountId}`}
                  disabled={Boolean(pairingAccId)}
                  onPress={() => void handlePairLocal(acc)}
                  style={({ pressed }) => [
                    styles.pillActionPrimary,
                    Boolean(pairingAccId) && !busy && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color={INK.onPaper} />
                  ) : (
                    <Text style={styles.pillActionPrimaryText}>{t('一键互连')}</Text>
                  )}
                </Pressable>
              </View>
            );
          })}
        </View>
      ) : null}

      {/* Pending Requests & SAS Verification */}
      {requests.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('待确认配对请求 ({0})', { 0: String(requests.length) })}</Text>
          {requests.map(req => {
            const sas = sasByGenId[req.relationshipGenerationId];
            const isBusy = busyKey === `sas:${req.relationshipGenerationId}` || busyKey === `confirm:${req.relationshipGenerationId}`;
            return (
              <View key={req.relationshipGenerationId} style={styles.rowCardCol}>
                <View style={styles.rowTop}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.rowTitle} numberOfLines={1}>{req.displayName}</Text>
                    <Text style={styles.rowSub}>
                      {req.direction === 'incoming' ? t('收到互联请求') : t('我发出的互联请求')} · {contactStatusLabel(req.status)}
                    </Text>
                  </View>
                </View>
                {sas ? (
                  <View style={styles.sasBox}>
                    <ShieldIcon size={14} color={C.blue} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.sasDigits}>{sas.digits}</Text>
                      {sas.words.length > 0 ? (
                        <Text style={styles.sasWords}>{sas.words.join(' · ')}</Text>
                      ) : null}
                    </View>
                  </View>
                ) : null}
                <View style={styles.btnRow}>
                  <Pressable
                    disabled={isBusy}
                    onPress={() => void handleReadSas(req.relationshipGenerationId)}
                    style={({ pressed }) => [styles.smallPill, pressed && styles.pressed]}
                  >
                    <Text style={styles.smallPillText}>{t('查看安全码')}</Text>
                  </Pressable>
                  <Pressable
                    disabled={isBusy}
                    onPress={() => void handleConfirmRequest(req.relationshipGenerationId)}
                    style={({ pressed }) => [styles.pillActionPrimary, pressed && styles.pressed]}
                  >
                    <Text style={styles.pillActionPrimaryText}>{t('确认配对')}</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}

      {/* Connected Muse Directory */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{t('已互联的 Muse ({0})', { 0: String(contacts.length) })}</Text>
        {contacts.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>
              {loading ? t('正在加载连接…') : t('还没有已互联的 Muse。点击上方「分享链接以建立连接」或一键互连本机账号。')}
            </Text>
          </View>
        ) : (
          contacts.map(contact => {
            const isBusy = busyKey === `preset:${contact.museId}` || busyKey === `disc:${contact.museId}`;
            return (
              <View key={contact.museId} style={styles.rowCardCol}>
                <View style={styles.rowTop}>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <View style={styles.nameStatusRow}>
                      <Text style={styles.rowTitle} numberOfLines={1}>{contact.displayName}</Text>
                      <View style={[styles.statusBadge, contact.status === 'verified' && styles.statusBadgeOk]}>
                        <Text style={[styles.statusBadgeText, contact.status === 'verified' && styles.statusBadgeTextOk]}>
                          {contactStatusLabel(contact.status)}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.rowSub} numberOfLines={2}>
                      {contact.lastActivitySnippet || shortMuseId(contact.museId)}
                    </Text>
                  </View>
                  <Pressable
                    disabled={isBusy}
                    onPress={() => handleDisconnect(contact)}
                    style={({ pressed }) => [styles.dangerPill, pressed && styles.pressed]}
                  >
                    <Text style={styles.dangerPillText}>{t('断开')}</Text>
                  </Pressable>
                </View>

                <View style={styles.presetRow}>
                  <Text style={styles.presetLabel}>{t('共享权限')}</Text>
                  <View style={styles.presetPills}>
                    {availablePresets.map(p => {
                      const active = contact.trustPreset === p;
                      return (
                        <Pressable
                          key={p}
                          disabled={isBusy}
                          onPress={() => void handleChangePreset(contact, p)}
                          style={[styles.presetChip, active && styles.presetChipActive]}
                        >
                          <Text style={[styles.presetChipText, active && styles.presetChipTextActive]}>
                            {presetLabel(p)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              </View>
            );
          })
        )}
      </View>

      {/* Outgoing Invites */}
      {invites.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('已生成的邀请链接 ({0})', { 0: String(invites.length) })}</Text>
          {invites.slice(0, 6).map(inv => (
            <View key={inv.inviteId} style={styles.rowCard}>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {inv.label || presetLabel(inv.offeredPreset)}
                </Text>
                <Text style={styles.rowSub} numberOfLines={1}>
                  {inv.url || inv.inviteId}
                </Text>
              </View>
              {inv.url ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void Clipboard.setStringAsync(inv.url).catch(() => undefined);
                    showNotice(t('邀请链接已复制'));
                  }}
                  style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                >
                  <CopyIcon size={13} color={C.text} />
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void revokeMusePeerInvite(accountId, inv.inviteId).then(() => loadSnapshot());
                }}
                style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
              >
                <CloseIcon size={11} color={C.red} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}

      {/* Shared Peer Spaces */}
      {sharedSpaces.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('与我共享的空间 ({0})', { 0: String(sharedSpaces.length) })}</Text>
          {sharedSpaces.map(sp => (
            <Pressable
              key={`${sp.hostMuse}:${sp.slug}`}
              onPress={() => onOpenSpace?.(sp.spaceName, sp.slug)}
              style={({ pressed }) => [styles.rowCard, pressed && styles.pressed]}
            >
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={styles.rowTitle} numberOfLines={1}>{sp.spaceName}</Text>
                <Text style={styles.rowSub} numberOfLines={1}>
                  {sp.memberCount ? t('{0} 位协作者', { 0: String(sp.memberCount) }) : shortMuseId(sp.hostMuse)}
                </Text>
              </View>
              <Text style={styles.smallPillText}>{t('查看')} ›</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {/* Peer Activity Feed */}
      {activity.length > 0 ? (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('互联动态')}</Text>
          {activity.slice(0, 10).map(item => (
            <View key={item.id} style={styles.rowCard}>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={styles.rowTitle} numberOfLines={2}>{item.title}</Text>
                {item.subtitle || item.peerName ? (
                  <Text style={styles.rowSub} numberOfLines={2}>
                    {[item.peerName, item.subtitle].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={() => void dismissMusePeerActivity(accountId, item.id, 'dismiss').then(() => loadSnapshot())}
                style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
              >
                <CloseIcon size={11} color={INK.quiet} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles(({ C, INK, atmosphere }) => ({
  root: { gap: 12, paddingBottom: 16 },
  heroCard: {
    borderRadius: 18,
    padding: 14,
    gap: 10,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.line,
  },
  heroTopRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  heroIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: `${C.blue}18`,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: { color: C.text, fontSize: 15, fontWeight: '700' },
  heroSub: { color: INK.quiet, fontSize: 12 },
  heroDesc: { color: C.text2, fontSize: 12.5, lineHeight: 18 },
  heroActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: C.paper,
  },
  primaryBtnText: { color: INK.onPaper, fontSize: 13, fontWeight: '600' },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 10,
    paddingHorizontal: 13,
    borderRadius: 999,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  secondaryBtnText: { color: C.text, fontSize: 12.5, fontWeight: '600' },
  joinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 4,
  },
  joinInput: {
    flex: 1,
    minHeight: 38,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: C.field,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.border,
    color: C.text,
    fontSize: 12.5,
  },
  joinBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: C.blue,
  },
  joinBtnText: { color: '#ffffff', fontSize: 12.5, fontWeight: '600' },
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: `${C.green}16`,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: `${C.green}44`,
  },
  noticeText: { flex: 1, color: C.green, fontSize: 12.5, fontWeight: '600' },
  errorBanner: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: `${C.red}14`,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: `${C.red}38`,
  },
  errorText: { color: C.red, fontSize: 12.5, lineHeight: 18 },
  section: { gap: 8 },
  sectionTitle: {
    color: INK.quiet,
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 2,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
  },
  rowCardCol: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    gap: 10,
  },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  nameStatusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  rowTitle: { color: C.text, fontSize: 13.5, fontWeight: '600', flexShrink: 1 },
  rowSub: { color: INK.quiet, fontSize: 12, lineHeight: 17 },
  statusBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  statusBadgeOk: {
    backgroundColor: '#10b9811c',
  },
  statusBadgeText: { color: INK.quiet, fontSize: 10.5, fontWeight: '700' },
  statusBadgeTextOk: { color: '#10b981' },
  sasBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: C.field,
  },
  sasDigits: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 1.4,
    fontVariant: ['tabular-nums'],
  },
  sasWords: { color: INK.quiet, fontSize: 12, marginTop: 2 },
  btnRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  smallPill: {
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    borderRadius: 999,
    backgroundColor: C.field,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.border,
  },
  smallPillText: { color: C.text, fontSize: 12, fontWeight: '600' },
  pillActionPrimary: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: C.paper,
    minWidth: 74,
    alignItems: 'center',
  },
  pillActionPrimaryText: { color: INK.onPaper, fontSize: 12, fontWeight: '600' },
  dangerPill: {
    paddingHorizontal: 10,
    paddingVertical: 5.5,
    borderRadius: 999,
    backgroundColor: `${C.red}14`,
  },
  dangerPillText: { color: C.red, fontSize: 11.5, fontWeight: '600' },
  presetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.hairline,
  },
  presetLabel: { color: INK.quiet, fontSize: 12 },
  presetPills: { flexDirection: 'row', gap: 5 },
  presetChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.field,
  },
  presetChipActive: { backgroundColor: C.paper },
  presetChipText: { color: C.text2, fontSize: 11.5, fontWeight: '600' },
  presetChipTextActive: { color: INK.onPaper },
  emptyCard: {
    padding: 16,
    borderRadius: 14,
    backgroundColor: C.field,
    alignItems: 'center',
  },
  emptyText: { color: INK.quiet, fontSize: 12.5, textAlign: 'center', lineHeight: 19 },
  iconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.72 },
}));
