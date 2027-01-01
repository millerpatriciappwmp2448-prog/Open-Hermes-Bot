import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { HostAgentInfo } from '../../codexSupervisor';
import type { HiveStatus } from '../../hive';
import { t } from '../../i18n';
import { themedStyles } from '../../theme';
import { BackIcon, MonitorIcon } from '../Icons';
import { ThemeBackdrop } from '../ThemeBackdrop';
import { hiveStatusColors } from './HiveVisuals';

export function HiveConnectionModal({
  visible,
  onClose,
  bridgeConnected,
  directStatus,
  hostName,
  agents,
  endpoint,
  onChangeEndpoint,
  token,
  onChangeToken,
  connecting,
  onConnectDirect,
  onDisconnectDirect,
  onRefreshAgents,
  error,
  notice,
}: {
  visible: boolean;
  onClose: () => void;
  bridgeConnected: boolean;
  directStatus: HiveStatus | null;
  hostName: string;
  agents: HostAgentInfo[];
  endpoint: string;
  onChangeEndpoint: (value: string) => void;
  token: string;
  onChangeToken: (value: string) => void;
  connecting: boolean;
  onConnectDirect: () => Promise<void>;
  onDisconnectDirect: () => Promise<void>;
  onRefreshAgents?: () => Promise<void>;
  error: string;
  notice: string;
}) {
  const { styles, C, INK, scheme } = useStyles();
  const insets = useSafeAreaInsets();
  const statusPalette = hiveStatusColors(scheme);
  const [showToken, setShowToken] = useState(false);
  const [refreshingAgents, setRefreshingAgents] = useState(false);

  const directConnected = directStatus?.connected === true;
  const connected = directConnected || bridgeConnected;
  const canSubmit = !connecting && Boolean(endpoint.trim()) && (Boolean(token.trim()) || Boolean(directStatus?.credentialStored));

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, 6) }]}>
        <ThemeBackdrop />
        <View style={styles.header}>
          <Pressable
            testID="hive-connection-back-btn"
            accessibilityRole="button"
            accessibilityLabel={t('返回')}
            onPress={onClose}
            hitSlop={8}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <BackIcon size={17} color={C.text} />
          </Pressable>
          <Text numberOfLines={1} style={styles.headerTitle}>{t('电脑连接设置')}</Text>
          <View style={styles.headerSpacer} />
        </View>

        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            {/* Hero Host Status Card */}
            <View style={styles.heroCard}>
              <View style={styles.heroTop}>
                <View style={styles.hostIconBox}>
                  <MonitorIcon size={20} color={C.text} />
                </View>
                <View style={styles.heroCopy}>
                  <Text style={styles.heroTitle} numberOfLines={1}>
                    {hostName || t('电脑端主机')}
                  </Text>
                  <Text style={styles.heroSub} numberOfLines={1}>
                    {directConnected
                      ? `${t('HTTPS 直连')} · ${directStatus?.endpoint?.replace(/^https?:\/\//i, '') || ''}`
                      : bridgeConnected
                        ? t('已自动复用 Hermes Bridge 通道')
                        : t('尚未连接电脑端 Companion')}
                  </Text>
                </View>
                <View
                  style={[
                    styles.statusBadge,
                    connected ? { backgroundColor: statusPalette.onlineSoft } : styles.statusBadgeOff,
                  ]}
                >
                  <View style={[styles.statusDot, { backgroundColor: connected ? statusPalette.online : C.text3 }]} />
                  <Text style={[styles.statusBadgeText, connected && { color: statusPalette.onlineText }]}>
                    {connected ? t('已连接') : t('未连接')}
                  </Text>
                </View>
              </View>

              {agents.length ? (
                <View style={styles.agentGridWrap}>
                  {connected && onRefreshAgents ? (
                    <View style={styles.agentGridHead}>
                      <Text style={styles.agentGridLabel}>{t('电脑端 Agent')}</Text>
                      <Pressable
                        testID="hive-connection-refresh-agents"
                        accessibilityRole="button"
                        disabled={refreshingAgents}
                        onPress={() => {
                          setRefreshingAgents(true);
                          void Promise.resolve(onRefreshAgents()).finally(() => setRefreshingAgents(false));
                        }}
                        style={({ pressed }) => [styles.refreshAgentsPill, refreshingAgents && { opacity: 0.5 }, pressed && styles.pressed]}
                      >
                        <Text style={styles.refreshAgentsText}>
                          {refreshingAgents ? t('刷新中…') : t('刷新成员')}
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}
                  <View style={styles.agentGrid}>
                    {agents.map(agent => (
                      <View key={agent.agentId} style={styles.agentChip}>
                        <View
                          style={[
                            styles.statusDot,
                            { backgroundColor: agent.online ? statusPalette.online : C.text3 },
                          ]}
                        />
                        <Text style={styles.agentChipName}>{agent.displayName}</Text>
                        <Text style={styles.agentChipMeta}>
                          {!agent.online
                            ? t('离线')
                            : agent.readOnly
                              ? t('只读')
                              : t('可交互')}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}
            </View>

            {/* Clean Apple-Settings-style Direct Connection Form */}
            <Text style={styles.sectionTitle}>{t('Companion 直连配置')}</Text>
            <View style={styles.formCard}>
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>{t('Companion HTTPS 地址')}</Text>
                <TextInput
                  value={endpoint}
                  onChangeText={onChangeEndpoint}
                  placeholder="https://dshgo.oxneu.com"
                  placeholderTextColor={C.text3}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  keyboardAppearance={scheme}
                  editable={!connecting}
                  style={styles.input}
                />
              </View>

              <View style={styles.divider} />

              <View style={styles.fieldGroup}>
                <View style={styles.labelRow}>
                  <Text style={styles.fieldLabel}>{t('Companion token')}</Text>
                  <Pressable onPress={() => setShowToken(prev => !prev)} hitSlop={8}>
                    <Text style={styles.toggleSecretText}>
                      {showToken ? t('隐藏') : t('显示')}
                    </Text>
                  </Pressable>
                </View>
                <TextInput
                  value={token}
                  onChangeText={onChangeToken}
                  placeholder={
                    directStatus?.credentialStored
                      ? t('已安全保存在钥匙串，留空保持不变')
                      : t('粘贴 companion token')
                  }
                  placeholderTextColor={C.text3}
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry={!showToken}
                  keyboardAppearance={scheme}
                  editable={!connecting}
                  style={styles.input}
                />
              </View>
            </View>

            {/* Clean full-width stacked buttons (never squished!) */}
            <View style={styles.buttonStack}>
              <Pressable
                accessibilityRole="button"
                disabled={!canSubmit}
                onPress={() => void onConnectDirect()}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  !canSubmit && styles.btnDisabled,
                  pressed && canSubmit && styles.pressed,
                ]}
              >
                {connecting ? (
                  <ActivityIndicator size="small" color={INK.onPaper} />
                ) : (
                  <Text style={styles.primaryBtnText}>
                    {directConnected ? t('重新验证并保存') : t('连接电脑')}
                  </Text>
                )}
              </Pressable>

              {directStatus?.credentialStored ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={connecting}
                  onPress={() => void onDisconnectDirect()}
                  style={({ pressed }) => [
                    styles.secondaryBtn,
                    connecting && styles.btnDisabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.secondaryBtnText}>{t('断开直连配置')}</Text>
                </Pressable>
              ) : null}
            </View>

            {error ? (
              <View style={styles.feedbackError}>
                <Text accessibilityRole="alert" style={styles.feedbackErrorText}>
                  {error}
                </Text>
              </View>
            ) : null}

            {notice ? (
              <View style={styles.feedbackNotice}>
                <Text accessibilityRole="status" style={styles.feedbackNoticeText}>
                  {notice}
                </Text>
              </View>
            ) : null}

            <View style={styles.noteBox}>
              <Text style={styles.noteText}>
                {t('支持 Cloudflare Tunnel、frp、Nginx 反代或 Tailscale HTTPS。Claude 桌面端本地 Code 会话与 Claude Code 共享本地记录并支持直接交互；Magpie 路由与模型配置不会被修改。')}
              </Text>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK, T, atmosphere }) => ({
  root: {
    flex: 1,
    backgroundColor: C.bg,
  },
  flex: {
    flex: 1,
  },
  header: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.hairline,
    backgroundColor: atmosphere ? 'transparent' : C.bg,
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    color: C.text,
    fontSize: 16.5,
    fontWeight: '700',
    letterSpacing: -0.25,
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerSpacer: {
    width: 38,
  },
  body: {
    padding: 18,
    paddingBottom: 40,
    gap: 14,
  },
  heroCard: {
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.border,
    gap: 14,
    ...T.shadow.card,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  hostIconBox: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroCopy: {
    flex: 1,
    gap: 3,
  },
  heroTitle: {
    color: C.text,
    fontSize: 15,
    fontWeight: '700',
  },
  heroSub: {
    color: C.text2,
    fontSize: 12,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
  },
  statusBadgeOn: {
    backgroundColor: C.selected,
  },
  statusBadgeOff: {
    backgroundColor: C.field,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusBadgeText: {
    color: C.text2,
    fontSize: 11.5,
    fontWeight: '600',
  },
  agentGridWrap: {
    gap: 8,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  agentGridHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  agentGridLabel: {
    color: C.text2,
    fontSize: 11.5,
    fontWeight: '600',
  },
  refreshAgentsPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
  },
  refreshAgentsText: {
    color: C.blue,
    fontSize: 11.5,
    fontWeight: '600',
  },
  agentGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  agentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: C.field,
  },
  agentChipName: {
    color: C.text,
    fontSize: 12,
    fontWeight: '600',
  },
  agentChipMeta: {
    color: C.text2,
    fontSize: 11,
  },
  sectionTitle: {
    color: C.text2,
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 4,
    marginTop: 4,
  },
  formCard: {
    backgroundColor: atmosphere ? atmosphere.glassSurface : C.cardRaised,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: atmosphere ? atmosphere.glassBorder : C.border,
    overflow: 'hidden',
  },
  fieldGroup: {
    padding: 14,
    gap: 8,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  fieldLabel: {
    color: C.text2,
    fontSize: 12,
    fontWeight: '600',
  },
  toggleSecretText: {
    color: C.blue,
    fontSize: 12,
    fontWeight: '500',
  },
  input: {
    height: 46,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: C.field,
    color: C.text,
    fontSize: 14,
  },
  divider: {
    height: 1,
    backgroundColor: C.hairline,
    marginHorizontal: 14,
  },
  buttonStack: {
    gap: 10,
    marginTop: 4,
  },
  primaryBtn: {
    height: 48,
    borderRadius: 24,
    backgroundColor: C.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: INK.onPaper,
    fontSize: 15,
    fontWeight: '600',
  },
  secondaryBtn: {
    height: 44,
    borderRadius: 22,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    color: C.red,
    fontSize: 14,
    fontWeight: '600',
  },
  btnDisabled: {
    opacity: 0.42,
  },
  feedbackError: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: C.recording,
  },
  feedbackErrorText: {
    color: C.red,
    fontSize: 12.5,
    lineHeight: 18,
  },
  feedbackNotice: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: C.selected,
  },
  feedbackNoticeText: {
    color: C.green,
    fontSize: 12.5,
    lineHeight: 18,
  },
  noteBox: {
    paddingHorizontal: 6,
    paddingTop: 4,
  },
  noteText: {
    color: C.text3,
    fontSize: 11.5,
    lineHeight: 17,
  },
  pressed: {
    opacity: 0.72,
  },
}));
