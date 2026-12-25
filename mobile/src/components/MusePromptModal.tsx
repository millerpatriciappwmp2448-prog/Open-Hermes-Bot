import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { t, useTranslation } from '../i18n';
import {
  decideMuseApproval,
  notifyMuseCredentialCaptureCompleted,
  setMuseWidgetState,
  submitMuseApiKeyAuth,
  submitMuseCredentialCapture,
  type MuseInteractivePrompt,
} from '../museNative';
import { themedStyles } from '../theme';
import { ChevronIcon, CloseIcon, ShieldIcon } from './Icons';

function decisionLabel(decision: string): string {
  switch (decision) {
    case 'allow_once':
      return t('允许一次');
    case 'allow_session':
      return t('本次会话允许');
    case 'allow_always':
      return t('始终允许');
    case 'auto_allow':
      return t('自动允许');
    case 'deny_always':
      return t('始终拒绝');
    case 'deny':
      return t('拒绝');
    default:
      return decision;
  }
}

export function MusePromptModal({
  visible,
  prompt,
  senderName,
  contextText,
  onOpenBotChat,
  onClose,
  onCompleted,
  onSendPrompt,
  gatewayRequest,
}: {
  visible: boolean;
  prompt: MuseInteractivePrompt | null;
  senderName?: string;
  contextText?: string;
  onOpenBotChat?: () => void;
  onClose: () => void;
  onCompleted: (promptId: string) => void;
  onSendPrompt?: (text: string) => void;
  gatewayRequest?: (accountId: string, path: string, method: string, body?: string | null) => Promise<{ status: number; body: string }>;
}) {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const winHeight = typeof useWindowDimensions === 'function' ? useWindowDimensions().height : 844;
  const insets = typeof useSafeAreaInsets === 'function' ? useSafeAreaInsets() : { top: 0, right: 0, bottom: 0, left: 0 };
  const sheetMaxHeight = Math.max(360, Math.round(winHeight * 0.88));
  const bodyMaxHeight = Math.max(240, Math.round(winHeight * 0.68));

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [customOption, setCustomOption] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [selectedCredentialId, setSelectedCredentialId] = useState('');
  const [inlineNewCred, setInlineNewCred] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setUsername('');
    setPassword('');
    setOtpCode('');
    setApiKey('');
    setCustomOption('');
    setShowSecret(false);
    setInlineNewCred(false);
    setBusy(false);
    setError('');
    if (prompt && (prompt.kind === 'credentials' || prompt.kind === 'approval')) {
      setSelectedCredentialId(prompt.candidates?.[0]?.credentialId || '');
    } else {
      setSelectedCredentialId('');
    }
  }, [prompt?.id, visible]);

  if (!visible || !prompt) return null;

  const submitCredentials = async () => {
    if (prompt.kind !== 'credentials' || busy) return;
    setBusy(true);
    setError('');
    try {
      let credentialId = selectedCredentialId || prompt.credentialId || '';
      if (!selectedCredentialId || inlineNewCred || !prompt.candidates?.length) {
        const res = await submitMuseCredentialCapture(prompt.accountId, {
          pageUrl: prompt.pageUrl,
          capture: prompt.capture,
          authMethod: prompt.authMethod,
          username,
          password,
          verificationCode: otpCode,
          credentialId: prompt.credentialId,
          sessionId: prompt.sessionId,
          captureAuthorization: prompt.captureAuthorization,
        }, gatewayRequest);
        credentialId = res.credentialId;
      }
      if (credentialId) {
        await notifyMuseCredentialCaptureCompleted(prompt.accountId, {
          approvalId: prompt.approvalId,
          credentialId,
        }, gatewayRequest).catch(() => undefined);
      }
      if (prompt.approvalId) {
        await decideMuseApproval(prompt.accountId, prompt.approvalId, 'allow_once', {
          ...(credentialId ? { credentialId } : {}),
        }, gatewayRequest);
      }
      if (prompt.widgetId) {
        await setMuseWidgetState(
          prompt.accountId,
          prompt.widgetId,
          { version: 1, data: { credential_capture_completed: true, completed: true } },
          0,
          gatewayRequest,
        ).catch(() => undefined);
      }
      if (typeof Haptics.notificationAsync === 'function' && Haptics.NotificationFeedbackType?.Success) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      } else {
        void Haptics.selectionAsync?.().catch(() => undefined);
      }
      onCompleted(prompt.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('提交 Muse 安全凭证失败。'));
    } finally {
      setBusy(false);
    }
  };

  const submitApproval = async (decision: string) => {
    if (prompt.kind !== 'approval' || busy) return;
    const isDeny = decision === 'deny' || decision === 'deny_always';
    setBusy(true);
    setError('');
    try {
      let credentialId = selectedCredentialId || undefined;
      if (!isDeny && inlineNewCred && (username.trim() || password)) {
        const captured = await submitMuseCredentialCapture(prompt.accountId, {
          pageUrl: prompt.origin || (prompt.host ? `https://${prompt.host}` : ''),
          capture: 'sign_in',
          authMethod: 'login',
          username,
          password,
        }, gatewayRequest);
        credentialId = captured.credentialId || credentialId;
        if (captured.credentialId) {
          await notifyMuseCredentialCaptureCompleted(prompt.accountId, {
            approvalId: prompt.approvalId,
            credentialId: captured.credentialId,
          }, gatewayRequest).catch(() => undefined);
        }
      }
      await decideMuseApproval(prompt.accountId, prompt.approvalId, decision, {
        ...(credentialId && !isDeny ? { credentialId } : {}),
        ...(prompt.alwaysScope ? { alwaysScope: prompt.alwaysScope } : {}),
        ...(typeof prompt.messageRevision === 'number' ? { expectedMessageRevision: prompt.messageRevision } : {}),
      }, gatewayRequest);
      if (typeof Haptics.notificationAsync === 'function' && Haptics.NotificationFeedbackType?.Success) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      } else {
        void Haptics.selectionAsync?.().catch(() => undefined);
      }
      onCompleted(prompt.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('处理审批失败。'));
    } finally {
      setBusy(false);
    }
  };

  const submitApiKey = async () => {
    if (prompt.kind !== 'api_key' || busy) return;
    setBusy(true);
    setError('');
    try {
      await submitMuseApiKeyAuth(prompt.accountId, {
        provider: prompt.provider,
        key: apiKey,
        sessionId: prompt.sessionId,
        url: prompt.url,
        connectorSpec: prompt.connectorSpec,
        dynamicCredentialSpec: prompt.dynamicCredentialSpec,
      }, gatewayRequest);
      if (prompt.widgetId) {
        await setMuseWidgetState(
          prompt.accountId,
          prompt.widgetId,
          { version: 1, data: { completed: true } },
          0,
          gatewayRequest,
        ).catch(() => undefined);
      }
      if (typeof Haptics.notificationAsync === 'function' && Haptics.NotificationFeedbackType?.Success) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      } else {
        void Haptics.selectionAsync?.().catch(() => undefined);
      }
      onCompleted(prompt.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('提交 API Key 失败。'));
    } finally {
      setBusy(false);
    }
  };

  const submitOptionChoice = (choice: string) => {
    const clean = choice.trim();
    if (!clean || busy) return;
    void Haptics.selectionAsync?.().catch(() => undefined);
    onCompleted(prompt.id);
    onSendPrompt?.(clean);
  };

  const allowDecisions = prompt.kind === 'approval'
    ? prompt.decisionOptions.filter(d => !d.startsWith('deny'))
    : [];
  const denyDecisions = prompt.kind === 'approval'
    ? prompt.decisionOptions.filter(d => d.startsWith('deny'))
    : [];

  const cleanSender = String(senderName || '').trim();
  const rawContext = String(contextText || prompt.contextText || '').trim();
  const promptSubtitle = prompt.kind === 'approval' ? (prompt.reason || prompt.summary || '') : (prompt.subtitle || '');
  const normCmp = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  const normCtx = normCmp(rawContext);
  const showContextBox = Boolean(
    normCtx
    && normCtx !== normCmp(prompt.title || '')
    && normCtx !== normCmp(promptSubtitle),
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View testID="muse-prompt-modal" style={styles.backdrop}>
        <Pressable style={styles.scrimTap} onPress={onClose} accessibilityLabel={t('关闭')} />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.kbWrap}>
          <View style={[styles.sheet, { maxHeight: sheetMaxHeight, paddingBottom: Math.max(insets.bottom, 16) }]}>
            <View style={styles.handle} />
            <View style={styles.header}>
              <View style={styles.headerLeft}>
                <View style={styles.shieldPill}>
                  <ShieldIcon size={16} color={C.blue} />
                </View>
                <View style={styles.headerTitles}>
                  {cleanSender ? (
                    <Text testID="muse-prompt-sender" style={styles.senderTag} numberOfLines={1}>
                      {t('来自 {0}', { '0': cleanSender })}
                    </Text>
                  ) : null}
                  <Text style={styles.title} numberOfLines={4}>
                    {prompt.kind === 'options' ? (prompt.title || t('请选择操作选项')) : prompt.title}
                  </Text>
                  {prompt.kind === 'credentials' && prompt.pageUrl ? (
                    <Text style={styles.subtitle} numberOfLines={1}>{prompt.pageUrl}</Text>
                  ) : null}
                  {prompt.kind === 'approval' && (prompt.host || prompt.origin) ? (
                    <Text style={styles.subtitle} numberOfLines={1}>{prompt.host || prompt.origin}</Text>
                  ) : null}
                  {prompt.kind === 'api_key' ? (
                    <Text style={styles.subtitle} numberOfLines={1}>{prompt.subtitle || prompt.provider}</Text>
                  ) : null}
                </View>
              </View>
              <Pressable onPress={onClose} accessibilityLabel={t('关闭')} style={styles.closeBtn}>
                <CloseIcon size={14} />
              </Pressable>
            </View>

            <ScrollView
              style={[styles.bodyScroll, { maxHeight: bodyMaxHeight }]}
              contentContainerStyle={styles.bodyContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator
            >
              {showContextBox ? (
                <View testID="muse-prompt-context-box" style={styles.contextBox}>
                  <View style={styles.contextHeaderRow}>
                    <Text style={styles.contextLabel}>{t('关联上下文')}</Text>
                    {onOpenBotChat && cleanSender ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => {
                          onClose();
                          onOpenBotChat();
                        }}
                        hitSlop={6}
                      >
                        <Text style={styles.linkText}>{t('前往 {0} 对话查看', { '0': cleanSender })}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <Text selectable style={styles.contextBody} numberOfLines={6}>{rawContext}</Text>
                </View>
              ) : onOpenBotChat && cleanSender ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    onClose();
                    onOpenBotChat();
                  }}
                  style={styles.contextJumpBtn}
                >
                  <Text style={styles.linkText}>{t('前往 {0} 对话查看', { '0': cleanSender })}</Text>
                </Pressable>
              ) : null}
              {(prompt.kind === 'credentials' || prompt.kind === 'api_key') ? (
                <View style={styles.privacyBanner}>
                  <Text style={styles.privacyText}>
                    {t('通过 Muse 端到端加密通道提交，不会写入聊天记录或本地存储。')}
                  </Text>
                </View>
              ) : null}

              {prompt.kind === 'credentials' ? (
                <View style={styles.section}>
                  {prompt.subtitle ? <Text style={styles.summaryText}>{prompt.subtitle}</Text> : null}

                  {prompt.candidates?.length ? (
                    <View style={styles.candidatesWrap}>
                      <Text style={styles.fieldLabel}>{t('选择已保存凭证或输入新凭证')}</Text>
                      <View style={styles.chipRow}>
                        {prompt.candidates.map(cand => {
                          const active = selectedCredentialId === cand.credentialId && !inlineNewCred;
                          return (
                            <Pressable
                              key={cand.credentialId}
                              onPress={() => {
                                setInlineNewCred(false);
                                setSelectedCredentialId(cand.credentialId);
                              }}
                              style={[styles.chip, active && styles.chipActive]}
                            >
                              <Text style={[styles.chipText, active && styles.chipTextActive]}>{cand.label}</Text>
                            </Pressable>
                          );
                        })}
                        <Pressable
                          onPress={() => {
                            setInlineNewCred(true);
                            setSelectedCredentialId('');
                          }}
                          style={[styles.chip, (inlineNewCred || !selectedCredentialId) && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, (inlineNewCred || !selectedCredentialId) && styles.chipTextActive]}>
                            {t('输入新账号密码')}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}

                  {(!prompt.candidates?.length || inlineNewCred || !selectedCredentialId) ? (
                    prompt.capture === 'verification_code' ? (
                      <View style={styles.inputGroup}>
                        <Text style={styles.fieldLabel}>{prompt.verificationCodeLabel || t('验证码')}</Text>
                        <TextInput
                          testID="muse-prompt-otp-input"
                          value={otpCode}
                          onChangeText={setOtpCode}
                          placeholder={t('输入一次性验证码…')}
                          placeholderTextColor={C.text2}
                          textContentType="oneTimeCode"
                          autoCapitalize="none"
                          autoCorrect={false}
                          style={styles.input}
                        />
                      </View>
                    ) : (
                      <>
                        <View style={styles.inputGroup}>
                          <Text style={styles.fieldLabel}>{prompt.usernameLabel || t('账号 / 邮箱')}</Text>
                          <TextInput
                            testID="muse-prompt-username-input"
                            value={username}
                            onChangeText={setUsername}
                            placeholder={t('输入用户名或邮箱…')}
                            placeholderTextColor={C.text2}
                            textContentType="username"
                            autoCapitalize="none"
                            autoCorrect={false}
                            style={styles.input}
                          />
                        </View>
                        {prompt.authMethod === 'login' ? (
                          <View style={styles.inputGroup}>
                            <View style={styles.labelRow}>
                              <Text style={styles.fieldLabel}>{prompt.passwordLabel || t('密码')}</Text>
                              <Pressable testID="muse-prompt-toggle-password" onPress={() => setShowSecret(v => !v)}>
                                <Text style={styles.linkText}>{showSecret ? t('隐藏密码') : t('显示密码')}</Text>
                              </Pressable>
                            </View>
                            <TextInput
                              testID="muse-prompt-password-input"
                              value={password}
                              onChangeText={setPassword}
                              placeholder={t('输入密码…')}
                              placeholderTextColor={C.text2}
                              secureTextEntry={!showSecret}
                              textContentType="password"
                              autoCapitalize="none"
                              autoCorrect={false}
                              style={styles.input}
                            />
                          </View>
                        ) : null}
                      </>
                    )
                  ) : null}
                </View>
              ) : null}

              {prompt.kind === 'approval' ? (
                <View style={styles.section}>
                  {prompt.permissionCaption ? (
                    <Text style={styles.subtitle}>{prompt.permissionCaption}</Text>
                  ) : null}
                  {(prompt.reason || prompt.summary) ? (
                    <Text style={styles.summaryText}>{prompt.reason || prompt.summary}</Text>
                  ) : null}
                  {prompt.detailRows?.length ? (
                    <View style={styles.previewBox}>
                      {prompt.detailRows.map((row, idx) => (
                        <View key={`${row.label}:${idx}`} style={{ gap: 2 }}>
                          <Text style={styles.fieldLabel}>{row.label}</Text>
                          <Text style={styles.previewBody}>{row.value}</Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  {prompt.editableMessage ? (
                    <View style={styles.previewBox}>
                      {prompt.editableMessage.subject ? (
                        <Text style={styles.previewTitle}>{prompt.editableMessage.subject}</Text>
                      ) : null}
                      {prompt.editableMessage.body ? (
                        <Text style={styles.previewBody}>{prompt.editableMessage.body}</Text>
                      ) : null}
                    </View>
                  ) : null}
                  {(prompt.candidates?.length || prompt.credentialSelectionRequired) ? (
                    <View style={styles.candidatesWrap}>
                      <Text style={styles.fieldLabel}>{t('关联登录凭证')}</Text>
                      <View style={styles.chipRow}>
                        {(prompt.candidates || []).map(cand => {
                          const active = selectedCredentialId === cand.credentialId && !inlineNewCred;
                          return (
                            <Pressable
                              key={cand.credentialId}
                              onPress={() => {
                                setInlineNewCred(false);
                                setSelectedCredentialId(cand.credentialId);
                              }}
                              style={[styles.chip, active && styles.chipActive]}
                            >
                              <Text style={[styles.chipText, active && styles.chipTextActive]}>{cand.label}</Text>
                            </Pressable>
                          );
                        })}
                        <Pressable
                          onPress={() => {
                            setInlineNewCred(v => !v);
                            if (!inlineNewCred) setSelectedCredentialId('');
                          }}
                          style={[styles.chip, inlineNewCred && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, inlineNewCred && styles.chipTextActive]}>
                            {t('输入新账号密码')}
                          </Text>
                        </Pressable>
                      </View>
                      {inlineNewCred ? (
                        <View style={styles.inlineCredBox}>
                          <TextInput
                            testID="muse-prompt-username-input"
                            value={username}
                            onChangeText={setUsername}
                            placeholder={t('输入用户名或邮箱…')}
                            placeholderTextColor={C.text2}
                            autoCapitalize="none"
                            autoCorrect={false}
                            style={styles.input}
                          />
                          <TextInput
                            testID="muse-prompt-password-input"
                            value={password}
                            onChangeText={setPassword}
                            placeholder={t('输入密码…')}
                            placeholderTextColor={C.text2}
                            secureTextEntry={!showSecret}
                            autoCapitalize="none"
                            autoCorrect={false}
                            style={styles.input}
                          />
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ) : null}

              {prompt.kind === 'api_key' ? (
                <View style={styles.section}>
                  {Array.isArray(prompt.connectorSpec?.hosts) && prompt.connectorSpec.hosts.length > 0 ? (
                    <Text style={styles.summaryText}>
                      {t('目标域名：{0}', { '0': prompt.connectorSpec.hosts.map((h: unknown) => String(h)).join(', ') })}
                    </Text>
                  ) : null}
                  <View style={styles.labelRow}>
                    <Text style={styles.fieldLabel}>{t('API Key')}</Text>
                    <Pressable testID="muse-prompt-toggle-password" onPress={() => setShowSecret(v => !v)}>
                      <Text style={styles.linkText}>{showSecret ? t('隐藏密码') : t('显示密码')}</Text>
                    </Pressable>
                  </View>
                  <TextInput
                    testID="muse-prompt-apikey-input"
                    value={apiKey}
                    onChangeText={setApiKey}
                    placeholder={t('输入 API Key…')}
                    placeholderTextColor={C.text2}
                    secureTextEntry={!showSecret}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.input}
                  />
                </View>
              ) : null}

              {prompt.kind === 'options' ? (
                <View style={styles.section}>
                  {prompt.subtitle ? <Text style={styles.summaryText}>{prompt.subtitle}</Text> : null}
                  <View style={styles.optionList}>
                    {prompt.options.map((opt, idx) => (
                      <Pressable
                        key={`${opt.value}:${idx}`}
                        testID={`muse-prompt-option-${idx}`}
                        onPress={() => submitOptionChoice(opt.value)}
                        style={({ pressed }) => [styles.optionRow, pressed && styles.optionRowPressed]}
                      >
                        <View style={styles.optionIndexBadge}>
                          <Text style={styles.optionIndexText}>{idx + 1}</Text>
                        </View>
                        <View style={styles.optionCopy}>
                          <Text style={styles.optionText}>{opt.label}</Text>
                          {opt.description ? (
                            <Text style={styles.optionDesc}>{opt.description}</Text>
                          ) : null}
                        </View>
                        <ChevronIcon size={14} color={INK.meta} />
                      </Pressable>
                    ))}
                  </View>
                  {prompt.customInputPlaceholder ? (
                    <View style={styles.customOptRow}>
                      <TextInput
                        value={customOption}
                        onChangeText={setCustomOption}
                        placeholder={prompt.customInputPlaceholder}
                        placeholderTextColor={C.text2}
                        style={[styles.input, { flex: 1 }]}
                      />
                      <Pressable onPress={() => submitOptionChoice(customOption)} style={styles.sendSmallBtn}>
                        <Text style={styles.sendSmallText}>{t('确认')}</Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              ) : null}

              {error ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}
            </ScrollView>

            {prompt.kind !== 'options' ? (
            <View style={styles.footer}>
              {prompt.kind === 'credentials' ? (
                <>
                  <Pressable onPress={onClose} disabled={busy} style={styles.secondaryBtn}>
                    <Text style={styles.secondaryText}>{t('取消')}</Text>
                  </Pressable>
                  <Pressable testID="muse-prompt-submit" onPress={() => void submitCredentials()} disabled={busy} style={styles.primaryBtn}>
                    {busy ? <ActivityIndicator size="small" color={C.paper === '#0d0e10' ? '#ffffff' : '#111111'} /> : <Text style={styles.primaryText}>{t('安全提交')}</Text>}
                  </Pressable>
                </>
              ) : null}

              {prompt.kind === 'api_key' ? (
                <>
                  <Pressable onPress={onClose} disabled={busy} style={styles.secondaryBtn}>
                    <Text style={styles.secondaryText}>{t('取消')}</Text>
                  </Pressable>
                  <Pressable testID="muse-prompt-submit" onPress={() => void submitApiKey()} disabled={busy} style={styles.primaryBtn}>
                    {busy ? <ActivityIndicator size="small" color={C.paper === '#0d0e10' ? '#ffffff' : '#111111'} /> : <Text style={styles.primaryText}>{t('安全提交')}</Text>}
                  </Pressable>
                </>
              ) : null}

              {prompt.kind === 'approval' ? (
                <>
                  {(denyDecisions.length ? denyDecisions : ['deny']).slice(0, 1).map(dec => (
                    <Pressable
                      key={dec}
                      testID="muse-prompt-deny"
                      onPress={() => void submitApproval(dec)}
                      disabled={busy}
                      style={styles.denyBtn}
                    >
                      <Text style={styles.denyText}>{decisionLabel(dec)}</Text>
                    </Pressable>
                  ))}
                  {(allowDecisions.length ? allowDecisions : ['allow_once']).slice(0, 2).map((dec, idx) => (
                    <Pressable
                      key={dec}
                      testID={idx === 0 ? 'muse-prompt-approve' : `muse-prompt-approve-${dec}`}
                      onPress={() => void submitApproval(dec)}
                      disabled={busy}
                      style={idx === 0 ? styles.primaryBtn : styles.secondaryBtn}
                    >
                      {busy && idx === 0 ? (
                        <ActivityIndicator size="small" color={C.paper === '#0d0e10' ? '#ffffff' : '#111111'} />
                      ) : (
                        <Text style={idx === 0 ? styles.primaryText : styles.secondaryText}>{decisionLabel(dec)}</Text>
                      )}
                    </Pressable>
                  ))}
                </>
              ) : null}
            </View>
            ) : null}
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const useStyles = themedStyles(({ C, INK }) => ({
  backdrop: {
    flex: 1,
    backgroundColor: C.scrim,
    justifyContent: 'flex-end',
  },
  scrimTap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  kbWrap: {
    width: '100%',
  },
  sheet: {
    backgroundColor: C.sheet,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 18,
    paddingTop: 10,
  },
  handle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.handle,
    marginBottom: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 12,
    gap: 10,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  shieldPill: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(36, 150, 232, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitles: {
    flex: 1,
  },
  senderTag: {
    fontSize: 12,
    fontWeight: '600',
    color: C.blue,
    marginBottom: 2,
  },
  title: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: INK.title,
  },
  subtitle: {
    fontSize: 12,
    color: INK.quiet,
    marginTop: 2,
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bodyScroll: {
    flexGrow: 0,
  },
  bodyContent: {
    paddingBottom: 8,
  },
  contextBox: {
    backgroundColor: C.field,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
    gap: 5,
  },
  contextHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  contextLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: INK.quiet,
  },
  contextBody: {
    fontSize: 13.5,
    lineHeight: 19,
    color: INK.body,
  },
  contextJumpBtn: {
    alignSelf: 'flex-start',
    marginBottom: 10,
    paddingVertical: 2,
  },
  privacyBanner: {
    backgroundColor: 'rgba(36, 150, 232, 0.1)',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 12,
  },
  privacyText: {
    fontSize: 12,
    lineHeight: 17,
    color: C.blue,
  },
  section: {
    gap: 12,
  },
  summaryText: {
    fontSize: 14,
    lineHeight: 20,
    color: INK.body,
  },
  candidatesWrap: {
    gap: 8,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
  },
  chipActive: {
    backgroundColor: 'rgba(36, 150, 232, 0.16)',
    borderColor: C.blue,
  },
  chipText: {
    fontSize: 13,
    color: INK.body,
    fontWeight: '500',
  },
  chipTextActive: {
    color: C.blue,
    fontWeight: '600',
  },
  inputGroup: {
    gap: 6,
  },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: INK.quiet,
  },
  linkText: {
    fontSize: 12,
    fontWeight: '600',
    color: C.blue,
  },
  input: {
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    color: C.text,
  },
  inlineCredBox: {
    gap: 8,
    marginTop: 4,
  },
  previewBox: {
    backgroundColor: C.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    padding: 12,
    gap: 6,
  },
  previewTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: INK.title,
  },
  previewBody: {
    fontSize: 13,
    lineHeight: 18,
    color: INK.body,
  },
  optionList: {
    gap: 8,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 13,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  optionRowPressed: {
    opacity: 0.72,
  },
  optionIndexBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(36, 150, 232, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  optionIndexText: {
    fontSize: 12,
    fontWeight: '700',
    color: C.blue,
  },
  optionCopy: {
    flex: 1,
    gap: 2,
  },
  optionText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: INK.title,
    flexShrink: 1,
  },
  optionDesc: {
    fontSize: 12,
    lineHeight: 17,
    color: INK.quiet,
    flexShrink: 1,
  },
  customOptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sendSmallBtn: {
    backgroundColor: C.paper,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  sendSmallText: {
    color: INK.onPaper,
    fontWeight: '600',
    fontSize: 14,
  },
  errorBox: {
    marginTop: 10,
    backgroundColor: 'rgba(255, 95, 87, 0.14)',
    borderRadius: 10,
    padding: 10,
  },
  errorText: {
    color: C.red,
    fontSize: 13,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 16,
  },
  primaryBtn: {
    flex: 1,
    backgroundColor: C.paper,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: {
    color: INK.onPaper,
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryBtn: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: {
    color: INK.body,
    fontSize: 14,
    fontWeight: '600',
  },
  denyBtn: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 95, 87, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  denyText: {
    color: C.red,
    fontSize: 14,
    fontWeight: '600',
  },
}));
