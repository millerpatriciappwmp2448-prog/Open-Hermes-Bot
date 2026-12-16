import { t, useTranslation } from "../i18n";
import { useEffect, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Sheet } from '../components/Sheet';
import { Bloub } from '../components/Bloub';
import { BotAvatar, type BotAvatarStyle } from '../components/BotAvatar';
import { MuseLiveAvatar, refreshMuseLiveAvatarAsset, selectMuseLiveAvatarStem, useMuseLiveAvatarAsset } from '../components/MuseLiveAvatar';
import { listMuseAccountAvatars, type MuseAccountAvatarOption } from '../museNative';
import { PlatformIconTile, PlatformTagPill } from '../components/PlatformIcons';
import { ConfirmBlock, PrimaryButton, Field, SectionLabel, SheetHeader } from '../components/UI';
import { COLORS, SHAPES } from '../data';
import type { BloubShape } from '../bloubFrames';
import { useStore } from '../store';
import { useAppNavigation } from '../nav';
import { themedStyles } from '../theme';
import { nativeQuotaLabel, nativeQuotaRemainingPercent } from '../nativeAgents';
import { departmentAccent, readDepartments, sameDepartmentName } from '../departments';

/**
 * One bot, as the host keeps it: a name, a shape, a colour — and the two
 * things a hand can do with it here: open its conversation, or let it go.
 */
export function BotSheet({
  visible,
  onClose,
  botId,
  onOpen,
  onDeleted,
}: {
  visible: boolean;
  onClose: () => void;
  botId: string | null;
  onOpen: (threadId: string) => void;
  onDeleted: () => void;
}) {
  const { styles, C } = useStyles();
  useTranslation();
  const navigation = useAppNavigation();
  const { bots, botById, threads, updateBot, removeBot, setNativeBotTarget, createNativeBotSession, deleteNativeBotSession, refreshNativeBotTargets, listNativeBotTargets } = useStore();
  const bot = botId ? botById(botId) : undefined;
  const [name, setName] = useState(bot?.name ?? '');
  const [tag, setTag] = useState(bot?.tag ?? '');
  const [section, setSection] = useState(bot?.section ?? '');
  const [shape, setShape] = useState<BloubShape>(bot?.shape ?? 'cercle');
  const [color, setColor] = useState(bot?.color ?? COLORS[0]);
  const resolveInitialAvatarStyle = (targetBot?: typeof bot): BotAvatarStyle => {
    const raw = targetBot?.avatarStyle ?? targetBot?.nativeBinding?.avatarStyle;
    if (targetBot?.nativeBinding?.provider === 'muse') {
      return raw === 'bloub' ? 'bloub' : 'muse-live';
    }
    return raw ?? 'bloub';
  };
  const [avatarStyle, setAvatarStyle] = useState<BotAvatarStyle>(() => resolveInitialAvatarStyle(bot));
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [museAvatarSyncing, setMuseAvatarSyncing] = useState(false);
  const [museAvatarNote, setMuseAvatarNote] = useState('');
  const [museAvatarGallery, setMuseAvatarGallery] = useState<MuseAccountAvatarOption[]>([]);
  const [museAvatarSelecting, setMuseAvatarSelecting] = useState<string | null>(null);
  const museLiveAsset = useMuseLiveAvatarAsset(bot?.nativeBinding?.provider === 'muse' ? bot.nativeBinding.accountId : undefined);
  const [targets, setTargets] = useState<Array<{ id: string; name: string; sessionId: string; isPrimary?: boolean; description?: string }>>([]);
  const [targetBusy, setTargetBusy] = useState(false);
  const [previewReaction, setPreviewReaction] = useState(0);
  const [departmentOptions, setDepartmentOptions] = useState<string[]>([]);
  const busy = saving || deleting;

  // A different bot is a different face: the sheet is reused, the fields are not.
  useEffect(() => {
    if (!bot || !visible) return;
    setName(bot.name);
    setTag(bot.tag ?? '');
    setSection(bot.section ?? '');
    setShape(bot.shape);
    setColor(bot.color);
    setAvatarStyle(resolveInitialAvatarStyle(bot));
    // A question asked about another bot is not asked about this one.
    setConfirming(false);
    setDeleteError('');
    setSaveError('');
    setMuseAvatarSyncing(false);
    setMuseAvatarNote('');
    setMuseAvatarGallery([]);
    setMuseAvatarSelecting(null);
  }, [bot?.id, visible]);

  useEffect(() => {
    const accId = bot?.nativeBinding?.provider === 'muse' ? bot.nativeBinding.accountId : '';
    if (!visible || !accId) {
      setMuseAvatarGallery([]);
      return;
    }
    let active = true;
    void listMuseAccountAvatars(accId)
      .then(gallery => { if (active) setMuseAvatarGallery(gallery.items || []); })
      .catch(() => { if (active) setMuseAvatarGallery([]); });
    return () => { active = false; };
  }, [bot?.nativeBinding?.accountId, bot?.nativeBinding?.provider, visible]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    void readDepartments(bots)
      .then(list => { if (active) setDepartmentOptions(list); })
      .catch(() => { if (active) setDepartmentOptions([]); });
    return () => { active = false; };
  }, [bots, visible]);

  useEffect(() => {
    if (!bot?.nativeBinding || !visible) { setTargets([]); return; }
    void listNativeBotTargets(bot.id).then(setTargets).catch(() => setTargets([]));
  }, [bot?.id, bot?.nativeBinding?.sessionId, listNativeBotTargets, visible]);

  if (!bot) return null;

  const thread = threads.find((entry) => entry.kind === 'bot' && entry.botId === bot.id);
  const nativeBinding = bot.nativeBinding;
  const orderedTargets = [
    ...targets.filter(item => item.isPrimary),
    ...targets.filter(item => !item.isPrimary),
  ];

  async function refreshTargets() {
    if (!nativeBinding || targetBusy) return;
    setTargetBusy(true); setSaveError('');
    try {
      await refreshNativeBotTargets(bot!.id);
      setTargets(await listNativeBotTargets(bot!.id));
    } catch (error) { setSaveError(error instanceof Error ? error.message : t('无法刷新账号会话。')); }
    finally { setTargetBusy(false); }
  }

  async function selectTarget(targetId: string) {
    if (!nativeBinding || targetBusy || targetId === nativeBinding.agentId) return;
    setTargetBusy(true); setSaveError('');
    try { await setNativeBotTarget(bot!.id, targetId); }
    catch (error) { setSaveError(error instanceof Error ? error.message : t('无法切换账号会话。')); }
    finally { setTargetBusy(false); }
  }

  function confirmDeleteTarget(target: { id: string; name: string }) {
    if (!nativeBinding || nativeBinding.provider !== 'muse' || targetBusy || typeof deleteNativeBotSession !== 'function') return;
    Alert.alert(
      t('删除 Muse 分会话'),
      t('确定删除分会话「{0}」吗？该分会话在 Muse 云端的聊天记录也会被移除。', { '0': target.name }),
      [
        { text: t('取消'), style: 'cancel' },
        {
          text: t('删除'),
          style: 'destructive',
          onPress: () => {
            setTargetBusy(true); setSaveError('');
            void deleteNativeBotSession(bot!.id, target.id)
              .then(() => listNativeBotTargets(bot!.id).then(setTargets))
              .catch(error => setSaveError(error instanceof Error ? error.message : t('无法删除 Muse 分会话。')))
              .finally(() => setTargetBusy(false));
          },
        },
      ],
    );
  }

  async function save() {
    if (busy) return;
    setSaving(true); setSaveError('');
    try {
      await updateBot(bot!.id, {
        name: name.trim() || bot!.name,
        tag: tag.trim(),
        section: section.trim(),
        shape,
        color,
        ...(nativeBinding ? { avatarStyle } : {}),
      });
      onClose();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : t('无法保存智能体。'));
    } finally { setSaving(false); }
  }

  return (
    <Sheet visible={visible} onClose={() => { if (!busy) onClose(); }} avoidKeyboard>
      <SheetHeader
        title={bot.name}
        sub={t("{0} · 会话 {1}", {"0": bot.role, "1": bot.session})}
        onClose={() => { if (!busy) onClose(); }}
      />

      {confirming ? (
        <ConfirmBlock
          title={t("删除 {0}？", {"0": bot.name})}
          message={t("该智能体的会话也将移除，其他智能体及其会话不受影响。")}
          confirmLabel={t("删除此智能体")}
          onCancel={() => setConfirming(false)}
          busy={deleting} error={deleteError}
          onConfirm={() => {
            if (deleting) return;
            setDeleting(true); setDeleteError('');
            void removeBot(bot.id).then(() => { onClose(); onDeleted(); })
              .catch(error => setDeleteError(error instanceof Error ? error.message : t('无法删除智能体。')))
              .finally(() => setDeleting(false));
          }}
        />
      ) : (
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <View style={styles.face}>
          <Pressable
            onPress={() => setPreviewReaction((n) => n + 1)}
            accessibilityRole="button"
            accessibilityLabel={name.trim() || bot.name}
            hitSlop={8}
            style={({ pressed }) => [styles.facePedestal, pressed && styles.facePedestalPressed]}
          >
            <BotAvatar
              shape={shape}
              color={color}
              provider={nativeBinding?.provider}
              accountId={nativeBinding?.accountId}
              avatarStyle={nativeBinding ? avatarStyle : 'bloub'}
              size={72}
              animated
              reactionKey={previewReaction}
              ringColor={C.cardRaised}
            />
          </Pressable>
        </View>

        <Field label={t("名称")} value={name} onChange={setName} placeholder={t("智能体名称")} editable={!busy} />
        <Field label={t("角色标签")} value={tag} onChange={setTag} placeholder={t("例如：研究助理")} editable={!busy} />
        <Field label={t("部门 / 分组")} value={section} onChange={setSection} placeholder={t("留空表示最近")} editable={!busy} />
        {departmentOptions.length > 0 ? (
          <View style={styles.departmentChips}>
            {section.trim() ? (
              <Pressable
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={t('未分配部门')}
                onPress={() => setSection('')}
                style={({ pressed }) => [styles.departmentChip, pressed && { opacity: 0.72 }]}
              >
                <Text style={styles.departmentChipText}>{t('未分配部门')}</Text>
              </Pressable>
            ) : null}
            {departmentOptions.map(dept => {
              const active = sameDepartmentName(section, dept);
              const accent = departmentAccent(dept);
              return (
                <Pressable
                  key={dept}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={dept}
                  onPress={() => setSection(active ? '' : dept)}
                  style={({ pressed }) => [
                    styles.departmentChip,
                    active && { backgroundColor: `${accent}20`, borderColor: accent },
                    pressed && { opacity: 0.72 },
                  ]}
                >
                  <View style={[styles.departmentChipDot, { backgroundColor: accent }]} />
                  <Text style={[styles.departmentChipText, active && { color: accent, fontWeight: '700' }]}>
                    {dept}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        {nativeBinding ? <View style={styles.nativeCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {nativeBinding.provider === 'muse' && avatarStyle === 'muse-live' ? (
              <BotAvatar
                shape={shape}
                color={color}
                provider="muse"
                accountId={nativeBinding.accountId}
                avatarStyle="muse-live"
                size={42}
                animated
                ringColor={C.cardRaised}
              />
            ) : (
              <PlatformIconTile kind={nativeBinding.provider} size={42} status="online" ringColor={C.cardRaised} />
            )}
            <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text numberOfLines={1} style={[styles.nativeTitle, { flexShrink: 1 }]}>
                  {nativeBinding.accountName && nativeBinding.accountName !== 'Cue' && nativeBinding.accountName !== 'Muse'
                    ? nativeBinding.accountName
                    : (nativeBinding.provider === 'cue' ? 'Cue (Manus)' : 'Meta Muse')}
                </Text>
                <PlatformTagPill kind={nativeBinding.provider} label={nativeBinding.provider === 'cue' ? 'Cue' : 'Muse'} />
              </View>
              <Text numberOfLines={1} style={styles.nativeMeta}>
                {nativeBinding.accountEmail || (nativeBinding.provider === 'cue' ? 'cue.im' : 'muse.ai')}
                {nativeQuotaLabel(nativeBinding.quota) ? ` · ${nativeQuotaLabel(nativeBinding.quota)}` : ` · ${t('额度暂未同步')}`}
              </Text>
            </View>
          </View>
          {(() => {
            const pct = nativeQuotaRemainingPercent(nativeBinding.quota);
            if (pct == null) return null;
            return <View style={{ height: 4, borderRadius: 2, backgroundColor: C.line, overflow: 'hidden', marginTop: 10 }}>
              <View style={{ height: 4, width: `${Math.max(4, pct)}%`, borderRadius: 2, backgroundColor: pct < 15 ? C.red : nativeBinding.provider === 'cue' ? '#2563eb' : '#1d4ed8' }} />
            </View>;
          })()}
          {nativeBinding.quota?.detail ? <Text style={[styles.nativeMeta, { marginTop: 6 }]}>{nativeBinding.quota.detail}</Text> : null}
          <SectionLabel>{t('账号会话')}</SectionLabel>
          {orderedTargets.map(target => {
            const activeTarget = target.id === nativeBinding.agentId;
            return (
              <View key={target.id} testID={`botsheet-target-${target.id}`} style={styles.nativeTargetWrap}>
                <Pressable
                  disabled={targetBusy}
                  onPress={() => void selectTarget(target.id)}
                  style={({ pressed }) => [styles.nativeTarget, activeTarget && styles.nativeTargetActive, pressed && { opacity: 0.72 }]}
                >
                  <View style={[styles.nativeTargetDot, activeTarget && styles.nativeTargetDotActive]} />
                  <Text numberOfLines={1} style={[styles.nativeTargetText, activeTarget && styles.nativeTargetTextActive]}>
                    {target.name}
                  </Text>
                  {target.isPrimary ? (
                    <View
                      testID={nativeBinding.provider === 'muse' ? `botsheet-muse-primary-${target.id}` : undefined}
                      style={styles.primaryBadge}
                    >
                      <Text style={styles.primaryBadgeText}>
                        {nativeBinding.provider === 'cue' ? t('主 Bot') : t('主')}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>
                {nativeBinding.provider === 'muse' && !target.isPrimary && targets.length > 1 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('删除分会话')}
                    disabled={targetBusy}
                    onPress={() => confirmDeleteTarget(target)}
                    style={({ pressed }) => [styles.nativeTargetDeleteBtn, pressed && { opacity: 0.72 }]}
                  >
                    <Text style={styles.nativeTargetDeleteText}>×</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
          {nativeBinding.provider === 'muse' ? <View style={{ marginTop: 8 }}><PrimaryButton tone="quiet" label={t('新建 Muse 分会话')} disabled={busy || targetBusy} onPress={() => {
            setTargetBusy(true); setSaveError('');
            void createNativeBotSession(bot!.id).then(() => listNativeBotTargets(bot!.id).then(setTargets))
              .catch(error => setSaveError(error instanceof Error ? error.message : t('无法创建 Muse 分会话。')))
              .finally(() => setTargetBusy(false));
          }} /></View> : null}
          <View style={{ marginTop: 6 }}><PrimaryButton tone="quiet" label={targetBusy ? t('正在同步…') : t('刷新会话与额度')} disabled={busy || targetBusy} onPress={() => void refreshTargets()} /></View>
          <View style={{ marginTop: 6 }}><PrimaryButton tone="quiet" label={t('管理关联账号 / 重新授权')} disabled={busy} onPress={() => {
            onClose();
            if (nativeBinding.provider === 'cue') {
              navigation.navigate('CueAgents', { accountId: nativeBinding.accountId });
            } else {
              navigation.navigate('MuseAgents', { accountId: nativeBinding.accountId });
            }
          }} /></View>
        </View> : null}

        {nativeBinding ? (
          <>
            <SectionLabel>{t('头像风格')}</SectionLabel>
            <View style={styles.avatarStyleRow}>
              {nativeBinding.provider === 'muse' ? (
                <Pressable
                  testID="botsheet-avatar-muse-live"
                  accessibilityRole="button"
                  accessibilityState={{ selected: avatarStyle === 'muse-live' }}
                  disabled={busy}
                  onPress={() => setAvatarStyle('muse-live')}
                  style={[styles.avatarStyleOption, avatarStyle === 'muse-live' && styles.avatarStyleOn]}
                >
                  <MuseLiveAvatar accountId={nativeBinding.accountId} size={22} animated={false} ringColor={C.card} />
                  <Text style={[styles.avatarStyleText, avatarStyle === 'muse-live' && styles.avatarStyleTextOn]} numberOfLines={1}>
                    {t('Muse 形象')}
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  testID="botsheet-avatar-brand"
                  accessibilityRole="button"
                  accessibilityState={{ selected: avatarStyle === 'brand' }}
                  disabled={busy}
                  onPress={() => setAvatarStyle('brand')}
                  style={[styles.avatarStyleOption, avatarStyle === 'brand' && styles.avatarStyleOn]}
                >
                  <PlatformIconTile kind={nativeBinding.provider} size={22} ringColor={C.card} />
                  <Text style={[styles.avatarStyleText, avatarStyle === 'brand' && styles.avatarStyleTextOn]} numberOfLines={1}>
                    {t('Cue 默认头像')}
                  </Text>
                </Pressable>
              )}
              <Pressable
                testID="botsheet-avatar-bloub"
                accessibilityRole="button"
                accessibilityState={{ selected: avatarStyle === 'bloub' }}
                disabled={busy}
                onPress={() => setAvatarStyle('bloub')}
                style={[styles.avatarStyleOption, avatarStyle === 'bloub' && styles.avatarStyleOn]}
              >
                <Bloub shape={shape} color={color} size={22} />
                <Text style={[styles.avatarStyleText, avatarStyle === 'bloub' && styles.avatarStyleTextOn]} numberOfLines={1}>
                  {t('自定义 Bloub')}
                </Text>
              </Pressable>
            </View>
            {nativeBinding.provider === 'muse' ? (
              <View style={{ marginTop: 8, gap: 6 }}>
                {(museLiveAsset.switchingTo || (museLiveAsset.waitingFor && museLiveAsset.waitingFor.length > 0)) ? (
                  <Text testID="botsheet-muse-avatar-generating" style={styles.nativeMeta}>
                    {t('动态形象生成中，完成后将自动同步…')}
                  </Text>
                ) : null}
                {(museAvatarGallery.length > 0 || Boolean(museLiveAsset.selectedAvatarStem)) ? (
                  <View testID="botsheet-muse-avatar-gallery" style={{ gap: 4 }}>
                    <Text style={styles.nativeMeta}>{t('账号头像库')}</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.museGalleryRow}>
                      <Pressable
                        testID="botsheet-muse-avatar-default"
                        disabled={busy || museAvatarSelecting !== null}
                        onPress={() => {
                          if (museAvatarSelecting !== null) return;
                          setMuseAvatarSelecting('');
                          setMuseAvatarNote('');
                          void selectMuseLiveAvatarStem(nativeBinding.accountId, '')
                            .then(() => {
                              setAvatarStyle('muse-live');
                              return listMuseAccountAvatars(nativeBinding.accountId).catch(() => null);
                            })
                            .then(gallery => {
                              if (gallery) setMuseAvatarGallery(gallery.items || []);
                              setMuseAvatarNote(t('已恢复默认 Muse 形象'));
                            })
                            .catch(() => setMuseAvatarNote(t('切换失败，请稍后重试')))
                            .finally(() => setMuseAvatarSelecting(null));
                        }}
                        style={[styles.museGalleryChip, !museLiveAsset.selectedAvatarStem && styles.museGalleryChipOn]}
                      >
                        <Text style={[styles.museGalleryLabel, !museLiveAsset.selectedAvatarStem && styles.museGalleryLabelOn]} numberOfLines={1}>
                          {t('Muse 形象')}
                        </Text>
                      </Pressable>
                      {museAvatarGallery.map(item => {
                        const selected = museLiveAsset.selectedAvatarStem
                          ? museLiveAsset.selectedAvatarStem === item.stem
                          : Boolean(item.isSelected || item.isActive);
                        return (
                          <Pressable
                            key={item.stem}
                            testID={`botsheet-muse-avatar-${item.stem}`}
                            disabled={busy || museAvatarSelecting !== null}
                            onPress={() => {
                              if (museAvatarSelecting !== null) return;
                              setMuseAvatarSelecting(item.stem);
                              setMuseAvatarNote('');
                              void selectMuseLiveAvatarStem(nativeBinding.accountId, item.stem)
                                .then(() => {
                                  setAvatarStyle('muse-live');
                                  return listMuseAccountAvatars(nativeBinding.accountId).catch(() => null);
                                })
                                .then(gallery => {
                                  if (gallery) setMuseAvatarGallery(gallery.items || []);
                                  setMuseAvatarNote(t('已切换为所选 Muse 形象'));
                                })
                                .catch(() => setMuseAvatarNote(t('切换失败，请稍后重试')))
                                .finally(() => setMuseAvatarSelecting(null));
                            }}
                            style={[styles.museGalleryChip, selected && styles.museGalleryChipOn]}
                          >
                            {item.imageUri ? (
                              <Image source={{ uri: item.imageUri }} style={styles.museGalleryThumb} />
                            ) : null}
                            <Text style={[styles.museGalleryLabel, selected && styles.museGalleryLabelOn]} numberOfLines={1}>
                              {item.label}
                            </Text>
                            {item.hasVideo ? (
                              <View style={styles.museVideoBadge}>
                                <Text style={styles.museVideoBadgeText}>{t('动态视频')}</Text>
                              </View>
                            ) : null}
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  </View>
                ) : null}
                <PrimaryButton
                  tone="quiet"
                  label={museAvatarSyncing ? t('正在同步…') : t('同步最新形象')}
                  disabled={busy || museAvatarSyncing}
                  onPress={() => {
                    setMuseAvatarSyncing(true);
                    setMuseAvatarNote('');
                    void Promise.all([
                      refreshMuseLiveAvatarAsset(nativeBinding.accountId),
                      listMuseAccountAvatars(nativeBinding.accountId).catch(() => null),
                    ])
                      .then(([asset, gallery]) => {
                        if (gallery) setMuseAvatarGallery(gallery.items || []);
                        setAvatarStyle('muse-live');
                        const generating = Boolean(asset.switchingTo || (asset.waitingFor && asset.waitingFor.length > 0));
                        setMuseAvatarNote(
                          generating
                            ? t('动态形象生成中，完成后将自动同步…')
                            : (asset.hasCustomAvatar ? t('已同步最新 Muse 形象') : t('已刷新官方 Muse 形象')),
                        );
                      })
                      .catch(() => setMuseAvatarNote(t('同步失败，请稍后重试')))
                      .finally(() => setMuseAvatarSyncing(false));
                  }}
                />
                {museAvatarNote ? (
                  <Text testID="botsheet-sync-muse-avatar-note" style={styles.nativeMeta}>
                    {museAvatarNote}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </>
        ) : null}

        {(!nativeBinding || avatarStyle === 'bloub') ? (
          <>
            <SectionLabel>{t("形状")}</SectionLabel>
            <View style={styles.shapeGrid}>
              {SHAPES.map((option) => (
                <Pressable
                  key={option.id}
                  disabled={busy}
                  style={[styles.shapeOption, shape === option.id && styles.shapeOn]}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setShape(option.id);
                  }}
                  accessibilityLabel={t(option.label)}
                >
                  <Bloub shape={option.id} color={color} size={26} animated={false} />
                </Pressable>
              ))}
            </View>

            <SectionLabel>{t("颜色")}</SectionLabel>
            <View style={styles.colorGrid}>
              {COLORS.map((dot) => (
                <Pressable
                  key={dot}
                  disabled={busy}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setColor(dot);
                  }}
                  style={[styles.dot, { backgroundColor: dot, borderColor: dot === '#111315' ? C.strongBorder : C.border }, color === dot && styles.dotOn]}
                  accessibilityLabel={t("颜色 {0}", {"0": dot})}
                />
              ))}
            </View>
          </>
        ) : null}

        <View style={styles.buttons}>
          {saveError ? <Text accessibilityRole="alert" style={styles.error}>{saveError}</Text> : null}
          <PrimaryButton label={saving ? t('正在保存…') : t("保存更改")} disabled={busy} onPress={() => void save()} />
          <View style={styles.gap} />
          <PrimaryButton
            label={t("打开会话")}
            tone="quiet"
            disabled={busy}
            onPress={() => {
              onClose();
              if (thread) onOpen(thread.id);
            }}
          />
          <View style={styles.gap} />
          <PrimaryButton label={bot.primary ? t("主智能体不能删除。") : t("删除此智能体")} disabled={busy || Boolean(bot.primary)} tone="danger" onPress={() => setConfirming(true)} />
        </View>
        <Text style={styles.note}>
          {t("记忆保存在服务器上，此处仅修改智能体的名称和外观。")}
        </Text>
      </ScrollView>
      )}
    </Sheet>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  scroll: { flexShrink: 1 },
  body: { paddingTop: 6, paddingHorizontal: 12, paddingBottom: 18 },
  face: { alignItems: 'center', paddingVertical: 10 },
  facePedestal: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.line,
    shadowColor: '#0f172a',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  facePedestalPressed: { transform: [{ scale: 0.94 }], opacity: 0.88 },
  shapeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  shapeOption: {
    width: '23%',
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 11,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  shapeOn: {
    backgroundColor: C.field2,
    borderColor: C.strongBorder,
    shadowColor: '#0f172a',
    shadowOpacity: 0.05,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  colorGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 2, paddingVertical: 2 },
  dot: { width: 25, height: 25, borderRadius: 12.5, borderWidth: 1, borderColor: C.border },
  dotOn: { borderWidth: 2.5, borderColor: C.paper, transform: [{ scale: 1.14 }] },
  buttons: { marginTop: 16 },
  error: { color: C.red, fontSize: 11, lineHeight: 16, marginBottom: 8 },
  gap: { height: 8 },
  note: { marginTop: 12, color: INK.quiet, fontSize: 10, lineHeight: 14 },
  nativeCard: { marginTop: 10, padding: 12, borderRadius: 14, backgroundColor: C.cardRaised, borderWidth: 1, borderColor: C.line },
  nativeTitle: { color: C.text, fontSize: 12.5, fontWeight: '700' },
  nativeMeta: { marginTop: 2, color: INK.quiet, fontSize: 10.5 },
  nativeTargetWrap: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 5 },
  nativeTarget: { flex: 1, minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, borderRadius: 10, backgroundColor: C.field, borderWidth: 1, borderColor: 'transparent' },
  nativeTargetDeleteBtn: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: C.field },
  nativeTargetDeleteText: { color: INK.quiet, fontSize: 15, fontWeight: '600', lineHeight: 18 },
  nativeTargetActive: { borderColor: '#2563eb44', backgroundColor: '#2563eb12' },
  nativeTargetDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: INK.label, opacity: 0.4 },
  nativeTargetDotActive: { backgroundColor: '#10b981', opacity: 1 },
  nativeTargetText: { flex: 1, color: INK.quiet, fontSize: 11, fontWeight: '500' },
  nativeTargetTextActive: { color: C.text, fontWeight: '600' },
  primaryBadge: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 999, backgroundColor: '#2563eb1e' },
  primaryBadgeText: { color: '#2563eb', fontSize: 10, fontWeight: '700' },
  avatarStyleRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  avatarStyleOption: { flexGrow: 1, minWidth: '30%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 9, paddingHorizontal: 8, borderRadius: 11, backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  avatarStyleOn: { backgroundColor: '#2563eb14', borderColor: '#2563eb' },
  avatarStyleText: { color: INK.quiet, fontSize: 12, fontWeight: '500' },
  avatarStyleTextOn: { color: '#2563eb', fontWeight: '700' },
  departmentChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  departmentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.line,
  },
  departmentChipDot: { width: 6, height: 6, borderRadius: 3 },
  departmentChipText: { color: C.text2, fontSize: 11.5, fontWeight: '500' },
  museGalleryRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingBottom: 2 },
  museGalleryChip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 5, paddingHorizontal: 8, borderRadius: 999, backgroundColor: C.card, borderWidth: 1, borderColor: C.line, maxWidth: 165 },
  museGalleryChipOn: { backgroundColor: '#2563eb14', borderColor: '#2563eb' },
  museGalleryThumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: C.field },
  museGalleryLabel: { color: INK.quiet, fontSize: 11.5, fontWeight: '500', flexShrink: 1 },
  museGalleryLabelOn: { color: '#2563eb', fontWeight: '700' },
  museVideoBadge: { paddingHorizontal: 4, paddingVertical: 1, borderRadius: 999, backgroundColor: '#2563eb1e' },
  museVideoBadgeText: { color: '#2563eb', fontSize: 9.5, fontWeight: '700' },
}));
