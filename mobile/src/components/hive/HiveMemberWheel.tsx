import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import type { DesktopHiveRoom, HiveRoomMember } from '../../codexSupervisor';
import { t } from '../../i18n';
import { themedStyles } from '../../theme';
import { CloseIcon, HiveIcon } from '../Icons';
import { AgentBrandBadge, hivePermissionBadge, hivePermissionLabel } from './HiveVisuals';

type WheelSlot =
  | { key: '__all__'; kind: 'all'; label: string }
  | { key: string; kind: 'member'; member: HiveRoomMember; label: string };

const AGENT_SHORT: Record<string, string> = {
  codex: 'Codex',
  claude: 'Claude',
  dsh: 'DSH',
  antigravity: 'Antigravity',
};

function polar(cx: number, cy: number, r: number, deg: number) {
  const rad = (deg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const start = polar(cx, cy, r, startDeg);
  const end = polar(cx, cy, r, endDeg);
  const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  const sweep = endDeg > startDeg ? 1 : 0;
  return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 ${largeArc} ${sweep} ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
}

function WheelNode({
  slot,
  x,
  y,
  focused,
  targeted,
  isLeader,
  onPress,
}: {
  slot: WheelSlot;
  x: number;
  y: number;
  focused: boolean;
  targeted: boolean;
  isLeader: boolean;
  onPress: () => void;
}) {
  const { styles, C, INK, scheme } = useStyles();
  const scaleAnim = useRef(new Animated.Value(focused ? 1.15 : 1)).current;

  useEffect(() => {
    Animated.spring(scaleAnim, {
      toValue: focused ? 1.15 : 1,
      useNativeDriver: true,
      speed: 28,
      bounciness: 6,
    }).start();
  }, [focused, scaleAnim]);

  const status = slot.kind === 'member' ? slot.member.status : 'idle';
  const statusColor = status === 'working' ? C.green : status === 'waiting' ? C.warning : '';

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.nodeWrap,
        {
          left: x - 34,
          top: y - 34,
          transform: [{ scale: scaleAnim }],
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: focused }}
        onPress={onPress}
        style={[
          styles.medallion,
          scheme === 'dark' ? styles.medallionDark : styles.medallionLight,
          focused && styles.medallionFocused,
          targeted && !focused && styles.medallionTargeted,
        ]}
      >
        {slot.kind === 'all' ? (
          <View style={[styles.allBadge, focused && { backgroundColor: C.blue }]}>
            <HiveIcon size={20} color={focused ? '#ffffff' : C.blue} />
          </View>
        ) : (
          <AgentBrandBadge agentId={slot.member.agentId} size={30} />
        )}
        {statusColor ? (
          <View style={[styles.nodeStatusDot, { backgroundColor: statusColor }]} />
        ) : null}
        {isLeader ? (
          <View style={styles.leaderDot}>
            <Text style={styles.leaderDotGlyph}>★</Text>
          </View>
        ) : null}
      </Pressable>
      <View
        style={[
          styles.nodeLabelPill,
          scheme === 'dark' ? styles.nodeLabelPillDark : styles.nodeLabelPillLight,
          focused && styles.nodeLabelPillFocused,
        ]}
      >
        <Text
          style={[
            styles.nodeLabelText,
            focused && { color: INK.onPaper, fontWeight: '700' },
          ]}
          numberOfLines={1}
        >
          {slot.label}
        </Text>
      </View>
    </Animated.View>
  );
}

/**
 * v2 Single-Ring Crystal Crescent Member Wheel + Integrated Bottom Horizontal Focus Card.
 * - Light mode uses a bright alabaster crystal haze with zero top-right dark vignette.
 * - All entrance, scrub, and medallion scale animations run on the native compositor layer.
 */
export function HiveMemberWheel({
  visible,
  room,
  targetSeatIds,
  busy,
  onClose,
  onSelectTarget,
  onOpenMemberChat,
  onRenameSeat,
  onOpenDetails,
}: {
  visible: boolean;
  room: DesktopHiveRoom | null;
  targetSeatIds: string[];
  busy: boolean;
  onClose: () => void;
  onSelectTarget: (seatId: string | '__all__') => void;
  onOpenMemberChat: (member: HiveRoomMember) => void;
  onRenameSeat: (seatId: string, label: string) => Promise<void>;
  onOpenDetails: () => void;
}) {
  const { styles, C, INK, scheme } = useStyles();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  const slots = useMemo<WheelSlot[]>(() => {
    if (!room) return [];
    return [
      { key: '__all__', kind: 'all', label: t('大家') },
      ...room.members.map(member => ({
        key: member.seatId,
        kind: 'member' as const,
        member,
        label: member.label,
      })),
    ];
  }, [room]);

  const initialKey = useMemo(() => {
    if (targetSeatIds.length === 1) return targetSeatIds[0];
    return room?.members?.[0]?.seatId || '__all__';
  }, [targetSeatIds, room]);

  const [focusedKey, setFocusedKey] = useState<string>(initialKey);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameError, setRenameError] = useState('');

  const openAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) return;
    setFocusedKey(initialKey);
    setRenaming(false);
    setRenameError('');
    openAnim.setValue(0);
    Animated.spring(openAnim, {
      toValue: 1,
      useNativeDriver: true,
      speed: 24,
      bounciness: 5,
    }).start();
  }, [visible, initialKey, openAnim]);

  // Anchor near top-right corner; single crescent arc sweeps cleanly through bottom-left quadrant.
  const anchorX = width - 18;
  const anchorY = Math.max(insets.top + 48, 72);
  const radius = Math.min(Math.max(width * 0.56, 192), Math.min(248, height * 0.34));
  const startDeg = 104;
  const endDeg = 170;

  const positioned = useMemo(() => {
    const count = slots.length;
    return slots.map((slot, index) => {
      const ratio = count <= 1 ? 0.5 : index / (count - 1);
      const angleDeg = endDeg - ratio * (endDeg - startDeg);
      const pt = polar(anchorX, anchorY, radius, angleDeg);
      return { slot, angleDeg, x: pt.x, y: pt.y };
    });
  }, [slots, anchorX, anchorY, radius]);

  const positionedRef = useRef(positioned);
  positionedRef.current = positioned;
  const focusedKeyRef = useRef(focusedKey);
  focusedKeyRef.current = focusedKey;

  const focusNearestTo = (pageX: number, pageY: number) => {
    const list = positionedRef.current;
    if (!list.length) return;
    let bestKey = '';
    let bestDist = Infinity;
    for (const item of list) {
      const dx = pageX - item.x;
      const dy = pageY - item.y;
      const d = Math.hypot(dx, dy);
      if (d < bestDist) {
        bestDist = d;
        bestKey = item.slot.key;
      }
    }
    if (bestKey && bestDist < 120 && bestKey !== focusedKeyRef.current) {
      setFocusedKey(bestKey);
      setRenaming(false);
      setRenameError('');
      void Haptics.selectionAsync?.().catch(() => undefined);
    }
  };

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, g) => Math.hypot(g.dx, g.dy) > 8,
      onPanResponderGrant: evt => {
        focusNearestTo(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
      },
      onPanResponderMove: evt => {
        focusNearestTo(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
      },
    }),
  ).current;

  if (!visible || !room) return null;

  const focusedSlot = slots.find(s => s.key === focusedKey) || slots[0];
  const focusedMember = focusedSlot?.kind === 'member' ? focusedSlot.member : null;
  const isAllTargeted = targetSeatIds.length === 0;
  const isFocusedTargeted = focusedMember
    ? targetSeatIds.includes(focusedMember.seatId)
    : isAllTargeted;

  async function submitRename() {
    if (!focusedMember) return;
    const clean = renameDraft.trim();
    if (!clean) {
      setRenameError(t('请输入新的成员昵称。'));
      return;
    }
    setRenameError('');
    try {
      await onRenameSeat(focusedMember.seatId, clean);
      setRenaming(false);
      void Haptics.notificationAsync?.(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : t('改名失败，请重试。'));
    }
  }

  const arcTrackPath = describeArc(anchorX, anchorY, radius, startDeg - 4, endDeg + 4);
  const outerRimPath = describeArc(anchorX, anchorY, radius + 31, startDeg - 6, endDeg + 6);
  const innerRimPath = describeArc(anchorX, anchorY, radius - 31, startDeg - 6, endDeg + 6);

  const wheelTranslateX = openAnim.interpolate({ inputRange: [0, 1], outputRange: [26, 0] });
  const wheelTranslateY = openAnim.interpolate({ inputRange: [0, 1], outputRange: [-22, 0] });
  const wheelScale = openAnim.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] });
  const cardTranslateY = openAnim.interpolate({ inputRange: [0, 1], outputRange: [28, 0] });

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Adaptive crystal backdrop — bright alabaster in light mode (NO dark top-right vignette!) */}
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: openAnim,
              backgroundColor: scheme === 'dark'
                ? 'rgba(10, 14, 24, 0.78)'
                : 'rgba(244, 247, 253, 0.86)',
            },
          ]}
        />

        {/* Tap outside to dismiss */}
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityLabel={t('关闭')}
        />

        {/* Single-Ring Crystal Crescent Layer (compositor-isolated) */}
        <Animated.View
          {...panResponder.panHandlers}
          pointerEvents="box-none"
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: openAnim,
              transform: [
                { translateX: wheelTranslateX },
                { translateY: wheelTranslateY },
                { scale: wheelScale },
              ],
            },
          ]}
        >
          <Svg
            width={width}
            height={height}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          >
            <Defs>
              <RadialGradient id="crystalGlow" cx="92%" cy="10%" r="58%">
                <Stop
                  offset="0%"
                  stopColor={scheme === 'dark' ? '#60a5fa' : '#3b82f6'}
                  stopOpacity={scheme === 'dark' ? '0.20' : '0.13'}
                />
                <Stop
                  offset="55%"
                  stopColor={scheme === 'dark' ? '#818cf8' : '#93c5fd'}
                  stopOpacity={scheme === 'dark' ? '0.07' : '0.05'}
                />
                <Stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </RadialGradient>
              <LinearGradient id="crescentRim" x1="0%" y1="0%" x2="100%" y2="100%">
                <Stop
                  offset="0%"
                  stopColor={scheme === 'dark' ? '#93c5fd' : '#ffffff'}
                  stopOpacity={scheme === 'dark' ? '0.45' : '0.95'}
                />
                <Stop
                  offset="50%"
                  stopColor={scheme === 'dark' ? '#60a5fa' : '#3b82f6'}
                  stopOpacity={scheme === 'dark' ? '0.22' : '0.24'}
                />
                <Stop
                  offset="100%"
                  stopColor={scheme === 'dark' ? '#e0f2fe' : '#ffffff'}
                  stopOpacity={scheme === 'dark' ? '0.35' : '0.85'}
                />
              </LinearGradient>
            </Defs>

            {/* Luminous top-right crystal halo (never a dark corner) */}
            <Path d={`M 0 0 H ${width} V ${height} H 0 Z`} fill="url(#crystalGlow)" />

            {/* Single-ring translucent crystal crescent band */}
            <Path
              d={arcTrackPath}
              fill="none"
              stroke={scheme === 'dark' ? 'rgba(30, 41, 59, 0.72)' : 'rgba(255, 255, 255, 0.78)'}
              strokeWidth={62}
              strokeLinecap="round"
            />
            <Path
              d={outerRimPath}
              fill="none"
              stroke="url(#crescentRim)"
              strokeWidth={1.3}
              strokeLinecap="round"
            />
            <Path
              d={innerRimPath}
              fill="none"
              stroke="url(#crescentRim)"
              strokeWidth={1.1}
              strokeLinecap="round"
            />
          </Svg>

          {/* Top-right hub close pill */}
          <Pressable
            testID="hive-wheel-close-btn"
            accessibilityRole="button"
            accessibilityLabel={t('关闭')}
            onPress={onClose}
            style={[
              styles.anchorCloseBtn,
              scheme === 'dark' ? styles.medallionDark : styles.medallionLight,
              { right: 16, top: Math.max(insets.top + 12, 22) },
            ]}
          >
            <CloseIcon size={14} color={C.text} />
          </Pressable>

          {/* Subtle top-left wheel title */}
          <View style={[styles.topHintWrap, { top: Math.max(insets.top + 14, 24) }]} pointerEvents="none">
            <Text style={styles.topHintTitle}>{t('成员轮盘')}</Text>
            <Text style={styles.topHintSub}>{t('滑动或点选切换焦点成员')}</Text>
          </View>

          {/* Single-ring crescent member medallions */}
          {positioned.map(({ slot, x, y }) => {
            const focused = slot.key === focusedSlot?.key;
            const targeted = slot.kind === 'all'
              ? isAllTargeted
              : targetSeatIds.includes(slot.member.seatId);
            const isLeader = slot.kind === 'member' && slot.member.seatId === room.leaderSeatId;
            return (
              <WheelNode
                key={slot.key}
                slot={slot}
                x={x}
                y={y}
                focused={focused}
                targeted={targeted}
                isLeader={isLeader}
                onPress={() => {
                  if (focused) {
                    onSelectTarget(slot.key);
                    onClose();
                    return;
                  }
                  setFocusedKey(slot.key);
                  setRenaming(false);
                  setRenameError('');
                  void Haptics.selectionAsync?.().catch(() => undefined);
                }}
              />
            );
          })}
        </Animated.View>

        {/* Integrated Bottom Horizontal Focus Card (底侧一体化正排焦点名片) */}
        <Animated.View
          style={[
            styles.focusCardWrap,
            {
              bottom: Math.max(insets.bottom + 14, 22),
              opacity: openAnim,
              transform: [{ translateY: cardTranslateY }],
            },
          ]}
        >
          <View
            testID="hive-wheel-focus-card"
            style={[
              styles.focusCard,
              scheme === 'dark' ? styles.focusCardDark : styles.focusCardLight,
            ]}
          >
            {/* Horizontal identity header */}
            <View style={styles.focusRow}>
              <View style={styles.focusAvatarBox}>
                {focusedMember ? (
                  <AgentBrandBadge agentId={focusedMember.agentId} size={38} />
                ) : (
                  <View style={styles.focusAllCircle}>
                    <HiveIcon size={22} color="#ffffff" />
                  </View>
                )}
              </View>

              <View style={styles.focusCopy}>
                <View style={styles.focusNameRow}>
                  <Text style={styles.focusName} numberOfLines={1}>
                    {focusedMember ? focusedMember.label : t('大家 · 全员')}
                  </Text>
                  {focusedMember && focusedMember.seatId === room.leaderSeatId ? (
                    <View style={styles.tagBlue}>
                      <Text style={styles.tagBlueText}>{t('牵头')}</Text>
                    </View>
                  ) : null}
                  {focusedMember ? (
                    <View style={styles.tagMuted}>
                      <Text style={styles.tagMutedText}>
                        {AGENT_SHORT[focusedMember.agentId] || focusedMember.agentId}
                      </Text>
                    </View>
                  ) : null}
                </View>

                <Text style={styles.focusMeta} numberOfLines={1}>
                  {focusedMember
                    ? focusedMember.status === 'working'
                      ? `${t('在忙')} · ${focusedMember.doing || t('执行中')}`
                      : focusedMember.status === 'waiting'
                        ? t('等你决定')
                        : `${hivePermissionBadge(focusedMember.permissionMode)} ${hivePermissionLabel(focusedMember.permissionMode)}${focusedMember.sessionTitle ? ` · ${focusedMember.sessionTitle}` : ''}`
                    : room.mode === 'each'
                      ? t('发给全部成员各自独立作答再合成结论')
                      : t('发给牵头成员拆解任务并自动派发')}
                </Text>
              </View>
            </View>

            {/* Inline Custom Rename Bar (does NOT interrupt active session!) */}
            {renaming && focusedMember ? (
              <View style={styles.renameBox}>
                <TextInput
                  testID="hive-wheel-rename-input"
                  value={renameDraft}
                  onChangeText={setRenameDraft}
                  placeholder={t('输入中文或英文昵称（支持空格）')}
                  placeholderTextColor={C.text3}
                  style={styles.renameInput}
                  maxLength={40}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={() => void submitRename()}
                />
                <Pressable
                  disabled={busy}
                  onPress={() => {
                    setRenaming(false);
                    setRenameError('');
                  }}
                  style={styles.renameCancelBtn}
                >
                  <Text style={styles.renameCancelText}>{t('取消')}</Text>
                </Pressable>
                <Pressable
                  testID="hive-wheel-rename-save"
                  disabled={busy || !renameDraft.trim()}
                  onPress={() => void submitRename()}
                  style={[styles.renameSaveBtn, (!renameDraft.trim() || busy) && styles.disabled]}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color={INK.onPaper} />
                  ) : (
                    <Text style={styles.renameSaveText}>{t('保存')}</Text>
                  )}
                </Pressable>
              </View>
            ) : null}

            {renameError ? <Text style={styles.renameErr}>{renameError}</Text> : null}

            {/* Integrated Action Row */}
            <View style={styles.actionRow}>
              <Pressable
                testID="hive-wheel-target-btn"
                onPress={() => {
                  onSelectTarget(focusedMember ? focusedMember.seatId : '__all__');
                  onClose();
                }}
                style={({ pressed }) => [styles.primaryAction, pressed && styles.pressed]}
              >
                <Text style={styles.primaryActionText} numberOfLines={1}>
                  {focusedMember
                    ? (isFocusedTargeted ? t('已定向 @{0}', { '0': focusedMember.label }) : t('@{0} 发言', { '0': focusedMember.label }))
                    : t('发给全体')}
                </Text>
              </Pressable>

              {focusedMember ? (
                <>
                  <Pressable
                    onPress={() => {
                      onClose();
                      onOpenMemberChat(focusedMember);
                    }}
                    style={({ pressed }) => [styles.secondaryAction, pressed && styles.pressed]}
                  >
                    <Text style={styles.secondaryActionText}>{t('进对话')}</Text>
                  </Pressable>

                  <Pressable
                    testID="hive-wheel-rename-btn"
                    onPress={() => {
                      setRenameDraft(focusedMember.label);
                      setRenameError('');
                      setRenaming(prev => !prev);
                    }}
                    style={({ pressed }) => [styles.secondaryAction, pressed && styles.pressed]}
                  >
                    <Text style={styles.secondaryActionText}>{t('改名')}</Text>
                  </Pressable>
                </>
              ) : null}

              <Pressable
                onPress={() => {
                  onClose();
                  onOpenDetails();
                }}
                style={({ pressed }) => [styles.secondaryAction, pressed && styles.pressed]}
              >
                <Text style={styles.secondaryActionText}>{t('群详情')}</Text>
              </Pressable>
            </View>
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK, T }) => ({
  root: {
    flex: 1,
  },
  topHintWrap: {
    position: 'absolute',
    left: 20,
    gap: 2,
  },
  topHintTitle: {
    color: C.text,
    fontSize: 17,
    fontWeight: '700',
  },
  topHintSub: {
    color: C.text2,
    fontSize: 12,
  },
  anchorCloseBtn: {
    position: 'absolute',
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    ...T.shadow.card,
  },
  nodeWrap: {
    position: 'absolute',
    width: 68,
    alignItems: 'center',
    gap: 4,
  },
  medallion: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    ...T.shadow.card,
  },
  medallionLight: {
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderColor: 'rgba(255, 255, 255, 0.98)',
  },
  medallionDark: {
    backgroundColor: 'rgba(30, 41, 59, 0.92)',
    borderColor: 'rgba(148, 163, 184, 0.32)',
  },
  medallionFocused: {
    borderColor: C.blue,
    borderWidth: 2,
    shadowColor: C.blue,
    shadowOpacity: 0.28,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  medallionTargeted: {
    borderColor: C.green,
  },
  allBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#2563eb18',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nodeStatusDot: {
    position: 'absolute',
    right: 2,
    bottom: 2,
    width: 11,
    height: 11,
    borderRadius: 5.5,
    borderWidth: 2,
    borderColor: '#ffffff',
  },
  leaderDot: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: C.blue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  leaderDotGlyph: {
    color: '#ffffff',
    fontSize: 9,
    fontWeight: '800',
  },
  nodeLabelPill: {
    maxWidth: 82,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 9,
  },
  nodeLabelPillLight: {
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
  },
  nodeLabelPillDark: {
    backgroundColor: 'rgba(15, 23, 42, 0.82)',
  },
  nodeLabelPillFocused: {
    backgroundColor: C.paper,
  },
  nodeLabelText: {
    color: C.text,
    fontSize: 10.5,
    fontWeight: '600',
  },
  focusCardWrap: {
    position: 'absolute',
    left: 14,
    right: 14,
  },
  focusCard: {
    borderRadius: 22,
    padding: 15,
    gap: 12,
    borderWidth: 1,
    ...T.shadow.sheet,
  },
  focusCardLight: {
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderColor: 'rgba(255, 255, 255, 1)',
  },
  focusCardDark: {
    backgroundColor: 'rgba(22, 29, 44, 0.96)',
    borderColor: 'rgba(148, 163, 184, 0.24)',
  },
  focusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  focusAvatarBox: {
    width: 44,
    height: 44,
    borderRadius: 15,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  focusAllCircle: {
    width: 38,
    height: 38,
    borderRadius: 14,
    backgroundColor: C.blue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  focusCopy: {
    flex: 1,
    gap: 3,
  },
  focusNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  focusName: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
    flexShrink: 1,
  },
  tagBlue: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 7,
    backgroundColor: '#2563eb1c',
  },
  tagBlueText: {
    color: C.blue,
    fontSize: 10.5,
    fontWeight: '700',
  },
  tagMuted: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 7,
    backgroundColor: C.field,
  },
  tagMutedText: {
    color: C.text2,
    fontSize: 10.5,
    fontWeight: '600',
  },
  focusMeta: {
    color: C.text2,
    fontSize: 12,
  },
  renameBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  renameInput: {
    flex: 1,
    height: 38,
    borderRadius: 12,
    paddingHorizontal: 11,
    backgroundColor: C.field,
    color: C.text,
    fontSize: 13.5,
  },
  renameCancelBtn: {
    height: 38,
    paddingHorizontal: 11,
    borderRadius: 12,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  renameCancelText: {
    color: C.text2,
    fontSize: 12.5,
    fontWeight: '600',
  },
  renameSaveBtn: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  renameSaveText: {
    color: INK.onPaper,
    fontSize: 12.5,
    fontWeight: '700',
  },
  renameErr: {
    color: C.red,
    fontSize: 12,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  primaryAction: {
    flex: 1,
    height: 40,
    borderRadius: 13,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  primaryActionText: {
    color: INK.onPaper,
    fontSize: 13,
    fontWeight: '700',
  },
  secondaryAction: {
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 13,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryActionText: {
    color: C.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.75,
  },
}));
