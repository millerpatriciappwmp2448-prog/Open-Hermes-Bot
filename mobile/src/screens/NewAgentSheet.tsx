import { t, useTranslation } from "../i18n";
import { useEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import {
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Sheet } from '../components/Sheet';
import { Bloub } from '../components/Bloub';
import { BackIcon, ChevronIcon, CloseIcon } from '../components/Icons';
import { ModelList } from '../components/ModelList';
import { ServerModelPicker } from '../components/ServerModelPicker';
import type { ModelRef } from '../modelSelection';
import { COLORS, DEFAULT_MODEL, SHAPES } from '../data';
import type { BloubShape } from '../bloubFrames';
import { useStore } from '../store';
import { useAppNavigation } from '../nav';
import { themedStyles } from '../theme';
import { nativeQuotaLabel, persistNativeBinding, readNativePickerAgents, type NativeBinding } from '../nativeAgents';

/**
 * The create sheet. A bot keeps its own memory, its own session, and the
 * face picked here; a group brings a few of them into one conversation,
 * each with its session untouched.
 */
export function NewAgentSheet({
  visible,
  onClose,
  onCreated,
  onReopen,
}: {
  visible: boolean;
  onClose: () => void;
  onCreated?: (threadId: string) => void;
  onReopen?: () => void;
}) {
  const { styles, INK, scheme } = useStyles();
  useTranslation();
  const navigation = useAppNavigation();
  const screenFocused = useIsFocused();
  const { bots, prefs, connection, modelOptions, modelPicks, addBot, addGroup } = useStore();
  const online = connection.status === 'connected';
  const window = useWindowDimensions();
  const [tab, setTab] = useState<'bot' | 'group' | 'native'>('bot');
  const [name, setName] = useState('Atlas');
  const [shape, setShape] = useState<BloubShape>('capsule');
  const [color, setColor] = useState(COLORS[0]);
  const [section, setSection] = useState('');
  const [model, setModel] = useState(prefs.defaultModel);
  const [selectedModel, setSelectedModel] = useState<ModelRef | null>(null);
  const [pickingModel, setPickingModel] = useState(false);
  const [members, setMembers] = useState<string[]>([]);
  const [nativeAgents, setNativeAgents] = useState<NativeBinding[]>([]);
  const [nativeBinding, setNativeBinding] = useState<NativeBinding | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const creating = useRef(false);
  const pendingNativeLogin = useRef<'cue' | 'muse' | null>(null);
  const waitingForNativeLoginReturn = useRef(false);
  const nativeLoginScreenBlurred = useRef(false);
  const memberSource = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => {
    if (!visible) { memberSource.current = null; return; }
    const source = connection.url || '';
    if (memberSource.current !== source && bots.length) {
      memberSource.current = source;
      setMembers(bots.filter(bot => !bot.nativeBinding).slice(0, 20).map(bot => bot.id));
    } else {
      setMembers(current => current.filter(id => bots.some(bot => bot.id === id && !bot.nativeBinding) || nativeAgents.some(agent => agent.id === id)));
    }
  }, [visible, bots, nativeAgents, connection.url]);
  useEffect(() => {
    if (!visible || !screenFocused) return;
    void readNativePickerAgents().then(setNativeAgents).catch(() => setNativeAgents([]));
  }, [visible, screenFocused]);

  useEffect(() => {
    if (!waitingForNativeLoginReturn.current) return;
    if (!screenFocused) {
      nativeLoginScreenBlurred.current = true;
      return;
    }
    if (!nativeLoginScreenBlurred.current) return;
    waitingForNativeLoginReturn.current = false;
    nativeLoginScreenBlurred.current = false;
    onReopen?.();
  }, [screenFocused, onReopen]);

  function openNativeLogin(provider: 'cue' | 'muse') {
    pendingNativeLogin.current = provider;
    waitingForNativeLoginReturn.current = true;
    setNativeBinding(null);
    onClose();
  }

  useEffect(() => {
    if (!visible) {
      setSelectedModel(null);
      setModel(prefs.defaultModel);
      setError('');
    }
  }, [visible, prefs.defaultModel]);

  const selectedGroupMembers = members.filter(id => nativeAgents.some(agent => agent.id === id && agent.sessionId) || bots.some(bot => bot.id === id && !bot.nativeBinding));
  const sectionSuggestions = Array.from(new Set([
    ...bots.map(bot => bot.section?.trim()),
    ...nativeAgents.map(agent => agent.section?.trim()),
  ].filter((value): value is string => Boolean(value)))).sort((left, right) => left.localeCompare(right));
  const ready = name.trim().length > 0 && (tab === 'native' ? !!nativeBinding?.sessionId : tab !== 'group' || selectedGroupMembers.length > 1);

  async function create() {
    if (!ready || creating.current) return;
    creating.current = true; setBusy(true); setError('');
    try {
      const binding = tab === 'native' && nativeBinding ? {
        ...nativeBinding,
        name: name.trim() || nativeBinding.name,
        section: section.trim() || nativeBinding.section,
        avatarColor: color,
        avatarShape: shape,
      } : undefined;
      if (binding) await persistNativeBinding(binding);
      const id = tab === 'group'
        ? await addGroup({
            name,
            members: members.filter(id => !nativeAgents.some(agent => agent.id === id) && !bots.some(bot => bot.id === id && bot.nativeBinding)),
            nativeMembers: nativeAgents.filter(agent => agent.sessionId && members.includes(agent.id)),
            model,
          })
        : addBot({ name, shape, color, model, section: section.trim(), selectedModel, nativeBinding: binding });
      if (!mounted.current) return;
      onClose(); onCreated?.(id); setTab('bot');
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : t('操作失败，请重试。'));
    } finally {
      creating.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <Sheet
      visible={visible}
      onClose={() => { if (!creating.current) onClose(); }}
      onDismiss={() => {
        const provider = pendingNativeLogin.current;
        if (!provider) return;
        pendingNativeLogin.current = null;
        navigation.navigate(provider === 'cue' ? 'CueAgents' : 'MuseAgents');
      }}
    >
      <View style={styles.head}>
        <View style={styles.headCopy}>
          <Text style={styles.title}>{pickingModel ? t("模型") : t("新建智能体")}</Text>
          <Text style={styles.sub}>
            {pickingModel
              ? t("仅用于当前会话，智能体的记忆保持不变。")
              : tab === 'group'
                ? t("让多个智能体加入同一会话。")
              : tab === 'native' ? t("把真实 Cue / Muse 账号绑定为一个 Bot。") : t("创建智能体，或将多个智能体组成群组。")}
          </Text>
        </View>
        <Pressable
          style={styles.close}
          disabled={busy}
          onPress={() => (pickingModel ? setPickingModel(false) : onClose())}
          accessibilityLabel={pickingModel ? t("返回") : t("关闭")}
        >
          {pickingModel ? <BackIcon size={15} color={INK.quiet} /> : <CloseIcon />}
        </Pressable>
      </View>

      {pickingModel ? (
        <View style={[styles.picker, { height: Math.round(window.height * 0.45) }]}>
          {online ? (
            <ServerModelPicker
              botId={bots.find((bot) => bot.primary)?.id || 'default'}
              draftPick={selectedModel}
              onDraftPick={setSelectedModel}
              onPicked={() => setPickingModel(false)}
            />
          ) : (
            <ModelList
              selected={model}
              onPick={(picked) => {
                setModel(picked);
                setPickingModel(false);
              }}
            />
          )}
        </View>
      ) : (
        <>
          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} keyboardShouldPersistTaps="handled">
            <View style={styles.segmented}>
              {(['bot', 'native', 'group'] as const).map((entry) => (
                <Pressable
                  key={entry}
                  disabled={busy}
                  style={[styles.segment, tab === entry && styles.segmentActive]}
                  onPress={() => setTab(entry)}
                >
                  <Text style={[styles.segmentText, tab === entry && styles.segmentTextActive]}>
                    {entry === 'bot' ? t("智能体") : entry === 'native' ? t("原生账号") : t("群组")}
                  </Text>
                </Pressable>
              ))}
            </View>

            {tab === 'native' ? <View style={styles.section}>
              <Text style={styles.label}>{t('选择已登录的真实账号')}</Text>
              <View style={styles.card}>
                <Pressable disabled={busy} style={styles.row} onPress={() => openNativeLogin('cue')}>
                  <View style={styles.rowCopy}><Text style={styles.rowName}>{t('登录 Cue 账号')}</Text><Text style={styles.rowMeta}>{t('在手机内授权，回来后选择账号')}</Text></View>
                  <ChevronIcon />
                </Pressable>
                <Pressable disabled={busy} style={[styles.row, styles.rowLine]} onPress={() => openNativeLogin('muse')}>
                  <View style={styles.rowCopy}><Text style={styles.rowName}>{t('登录 Muse 账号')}</Text><Text style={styles.rowMeta}>{t('在手机内授权，回来后选择会话')}</Text></View>
                  <ChevronIcon />
                </Pressable>
              </View>
              <View style={styles.card}>
                {nativeAgents.length === 0 ? <Text style={styles.hint}>{t('登录并同步账号后，可在此选择账号和会话。')}</Text> : nativeAgents.map((agent, index) => <Pressable key={agent.id} disabled={!agent.sessionId || busy} accessibilityState={{ disabled: !agent.sessionId || busy }} style={[styles.row, index > 0 && styles.rowLine, !agent.sessionId && styles.rowUnavailable]} onPress={() => { setNativeBinding(agent); setName(agent.name); setSection(agent.section || ''); setColor(agent.avatarColor || COLORS[0]); setShape(agent.avatarShape || 'cercle'); }}>
                  <Bloub shape={agent.avatarShape || 'cercle'} color={agent.avatarColor || '#8b5cf6'} size={28} />
                  <View style={styles.rowCopy}><Text style={styles.rowName}>{agent.name}</Text><Text style={styles.rowMeta}>{agent.provider === 'cue' ? 'Cue' : 'Muse'} · {agent.accountName || agent.accountId}{nativeQuotaLabel(agent.quota) ? ` · ${nativeQuotaLabel(agent.quota)}` : ''}{!agent.sessionId ? ` · ${t('尚无原生会话，暂不可绑定')}` : ''}</Text></View>
                  <View style={[styles.check, nativeBinding?.id === agent.id && styles.checkOn]}>{nativeBinding?.id === agent.id ? <Text style={styles.checkMark}>✓</Text> : null}</View>
                </Pressable>)}
              </View>
            </View> : null}
            <View style={styles.preview}>
              <Bloub shape={shape} color={color} size={56} />
              <View style={styles.nameField}>
                <Text style={styles.fieldLabel}>{tab === 'group' ? t("群组名称") : t("智能体名称")}</Text>
                <TextInput keyboardAppearance={scheme}
                  value={name}
                  editable={!busy}
                  onChangeText={setName}
                  style={styles.fieldValue}
                  placeholder={t("名称")}
                  placeholderTextColor={INK.quiet}
                  autoCorrect={false}
                  returnKeyType="done"
                />
              </View>
            </View>

            {tab !== 'group' ? <View style={styles.section}>
              <Text style={styles.label}>{t('部门 / 分组')}</Text>
              <TextInput keyboardAppearance={scheme}
                value={section}
                editable={!busy}
                onChangeText={setSection}
                style={styles.fieldValue}
                placeholder={t('输入新部门，或填写已有部门名称')}
                placeholderTextColor={INK.quiet}
                autoCorrect={false}
                returnKeyType="done"
              />
              {sectionSuggestions
                .map(value => <Pressable key={value} disabled={busy} style={styles.sectionSuggestion} onPress={() => setSection(value)}>
                  <Text style={styles.sectionSuggestionText}>{value}</Text>
                </Pressable>)}
            </View> : null}
            <Text style={styles.hint}>
              {tab === 'bot'
                ? online ? t("将在 {0} 上创建“{1}”的 Hermes 配置。", {"0": prefs.host, "1": name.trim() || t("智能体")}) : t('当前未连接服务器，仅创建演示智能体。')
                : tab === 'native' ? t('直接使用已登录的真实 Cue / Muse 账号，不经过 Hermes。')
                : t("每个成员独立回复，也可通过 @ 提及其他成员并交接任务。")}
            </Text>

            {tab === 'bot' || tab === 'native' ? (
              <>
                <View style={styles.section}>
                  <Text style={styles.label}>{t("形状")}</Text>
                  <View style={styles.shapeGrid}>
                    {SHAPES.map((option) => (
                      <Pressable
                        key={option.id}
                        style={[styles.shapeOption, shape === option.id && styles.shapeActive]}
                        onPress={() => setShape(option.id)}
                        accessibilityLabel={t(option.label)}
                      >
                        <Bloub shape={option.id} color="#9a9aa2" size={22} />
                      </Pressable>
                    ))}
                  </View>
                </View>

                <View style={styles.section}>
                  <Text style={styles.label}>{t("颜色")}</Text>
                  <View style={styles.colorGrid}>
                    {COLORS.map((dot) => (
                      <Pressable
                        key={dot}
                        onPress={() => setColor(dot)}
                        style={[
                          styles.dot,
                          { backgroundColor: dot },
                          color === dot && styles.dotActive,
                        ]}
                        accessibilityLabel={t("颜色 {0}", {"0": dot})}
                      />
                    ))}
                  </View>
                </View>
              </>
            ) : (
              <View style={styles.section}>
                <Text style={styles.label}>{t("成员")}</Text>
                <View style={styles.card}>
                  {[...bots.filter(bot => !bot.nativeBinding).map(bot => ({ kind: 'hermes' as const, bot })), ...nativeAgents.filter(agent => agent.sessionId).map(agent => ({ kind: 'native' as const, agent }))].map((entry, index) => {
                    const bot = entry.kind === 'hermes' ? entry.bot : undefined;
                    const agent = entry.kind === 'native' ? entry.agent : undefined;
                    const id = bot?.id || agent?.id || '';
                    const on = members.includes(id);
                    return (
                      <Pressable
                        key={id}
                        disabled={busy || (!on && members.length >= 20)}
                        style={[styles.row, index > 0 && styles.rowLine]}
                        onPress={() =>
                          setMembers((current) =>
                            current.includes(id)
                              ? current.filter((memberId) => memberId !== id)
                              : [...current, id],
                          )
                        }
                      >
                        <Bloub shape={bot?.shape || agent?.avatarShape || 'cercle'} color={bot?.color || agent?.avatarColor || '#8b5cf6'} size={26} />
                        <View style={styles.rowCopy}>
                          <Text style={styles.rowName}>{bot?.name || agent?.name}</Text>
                          <Text style={styles.rowMeta} numberOfLines={1}>{agent ? `${agent.provider === 'cue' ? 'Cue' : 'Muse'} · ${agent.accountName || agent.accountId}${nativeQuotaLabel(agent.quota) ? ` · ${nativeQuotaLabel(agent.quota)}` : ''}` : modelPicks?.[id]?.model || modelOptions[id]?.current || t('跟随服务器')}</Text>
                        </View>
                        <View style={[styles.check, on && styles.checkOn]}>
                          {on ? <Text style={styles.checkMark}>✓</Text> : null}
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            {tab === 'bot' ? <View style={styles.section}>
              <Text style={styles.label}>{t("模型")}</Text>
              <View style={styles.card}>
                <Pressable style={styles.row} onPress={() => setPickingModel(true)}>
                  <View style={styles.rowCopy}>
                    <Text style={styles.rowName}>
                      {online
                        ? selectedModel?.model || modelOptions[bots.find((bot) => bot.primary)?.id || 'default']?.current || t('跟随服务器')
                        : model || DEFAULT_MODEL}
                    </Text>
                    <Text style={styles.rowMeta}>{online ? t('从服务器可用模型中选择') : t('演示模型')}</Text>
                  </View>
                  <ChevronIcon />
                </Pressable>
              </View>
            </View> : null}

            <Text style={styles.hint}>
              {t("每个智能体都有独立的记忆、会话和你选择的外观。")}
            </Text>
          </ScrollView>

          <View style={styles.foot}>
            {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
            <Pressable
              style={[styles.primary, (!ready || busy) && styles.primaryOff]}
              onPress={() => void create()}
              disabled={!ready || busy}
            >
              <Text style={styles.primaryText}>{busy ? t('正在处理…') : tab === 'group' ? t("创建群组") : t("创建智能体")}</Text>
            </Pressable>
          </View>
        </>
      )}
    </Sheet>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  head: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, paddingTop: 12, paddingHorizontal: 16 },
  headCopy: { flex: 1 },
  title: { color: C.text, fontSize: 17, fontWeight: '600', letterSpacing: -0.3 },
  sub: { marginTop: 3, color: INK.quiet, fontSize: 11, lineHeight: 15 },
  close: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: 13, backgroundColor: C.field2 },

  body: { flexShrink: 1 },
  picker: { flexShrink: 1 },
  bodyContent: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 8 },

  segmented: { flexDirection: 'row', gap: 2, padding: 2, borderRadius: 9, backgroundColor: C.field },
  segment: { flex: 1, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 7 },
  segmentActive: { backgroundColor: C.field2 },
  segmentText: { color: INK.quiet, fontSize: 12, fontWeight: '500' },
  segmentTextActive: { color: C.text },

  preview: { flexDirection: 'row', alignItems: 'center', gap: 13, marginTop: 14 },
  nameField: { flex: 1 },
  fieldLabel: { color: INK.quiet, fontSize: 9, fontWeight: '500' },
  fieldValue: {
    height: 34,
    marginTop: 3,
    paddingHorizontal: 10,
    paddingVertical: 0,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 9,
    backgroundColor: C.card,
    color: C.text,
    fontSize: 14,
    fontWeight: '500',
  },
  hint: { marginTop: 7, color: INK.quiet, fontSize: 10, lineHeight: 14 },

  section: { marginTop: 14 },
  sectionSuggestion: { alignSelf: 'flex-start', marginTop: 6, paddingVertical: 5, paddingHorizontal: 10, borderRadius: 10, backgroundColor: C.field },
  sectionSuggestionText: { color: INK.quiet, fontSize: 11 },
  rowUnavailable: { opacity: 0.55 },
  label: { marginBottom: 7, color: INK.quiet, fontSize: 9, fontWeight: '600', letterSpacing: 0.9, textTransform: 'uppercase' },
  shapeGrid: { flexDirection: 'row', gap: 4 },
  shapeOption: { flex: 1, aspectRatio: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: C.card },
  shapeActive: { backgroundColor: C.field2, borderWidth: 1, borderColor: C.strongBorder },
  colorGrid: { flexDirection: 'row', gap: 8 },
  dot: { width: 22, height: 22, borderRadius: 11, borderWidth: 1, borderColor: C.border },
  dotActive: { borderWidth: 2, borderColor: C.paper },

  card: { overflow: 'hidden', borderRadius: 11, backgroundColor: C.card },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 7, paddingHorizontal: 10 },
  rowLine: { borderTopWidth: 1, borderTopColor: C.hairline },
  rowCopy: { flex: 1 },
  rowName: { color: C.text, fontSize: 12, fontWeight: '500' },
  rowMeta: { color: INK.quiet, fontSize: 9 },
  check: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: C.strongBorder },
  checkOn: { backgroundColor: C.paper, borderColor: C.paper },
  checkMark: { color: INK.onPaper, fontSize: 11, fontWeight: '700' },

  foot: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 10 },
  error: { color: C.red, fontSize: 11, lineHeight: 16, marginBottom: 8 },
  primary: { height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: C.paper },
  primaryOff: { opacity: 0.4 },
  primaryText: { color: INK.onPaper, fontSize: 14, fontWeight: '600' },
}));
