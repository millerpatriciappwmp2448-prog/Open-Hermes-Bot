import { memo, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import type { MessageArtifact } from '../data';
import { t, useTranslation } from '../i18n';
import type { MuseYoloAuditEntry } from '../museApprovalPolicy';
import { museNative, decideMuseApproval, fetchMuseDocumentPreview, isMuseTextPreviewableFile, type MuseApprovalDecisionOption, type MuseApprovalPrompt } from '../museNative';
import { speakCallReply, stopReplySpeech } from '../speechDevice';
import { fetchMuseDocThumbnail, inferDocumentExtBadge, isVisualOfficeOrPdfDocument } from '../utils/museDocPreview';
import { themedStyles } from '../theme';
import { CheckIcon, ChevronDownIcon, ShieldIcon } from './Icons';

function ActionPlugIcon({ size = 20, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line x1="9" y1="3.5" x2="9" y2="8" stroke={color} strokeWidth="1.9" strokeLinecap="round" />
      <Line x1="15" y1="3.5" x2="15" y2="8" stroke={color} strokeWidth="1.9" strokeLinecap="round" />
      <Path d="M6.5 8H17.5V12C17.5 15.0376 15.0376 17.5 12 17.5C8.96243 17.5 6.5 15.0376 6.5 12V8Z" stroke={color} strokeWidth="1.9" strokeLinejoin="round" />
      <Line x1="12" y1="17.5" x2="12" y2="21" stroke={color} strokeWidth="1.9" strokeLinecap="round" />
    </Svg>
  );
}

function ActionLockIcon({ size = 19, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="5" y="10.5" width="14" height="10" rx="3" stroke={color} strokeWidth="1.9" />
      <Path d="M8.5 10.5V7.5C8.5 5.567 10.067 4 12 4C13.933 4 15.5 5.567 15.5 7.5V10.5" stroke={color} strokeWidth="1.9" strokeLinecap="round" />
      <Circle cx="12" cy="15.5" r="1.4" fill={color} />
    </Svg>
  );
}

function ActionShieldLockIcon({ size = 19, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M12 3.2L19 6V11.8C19 16.2 15.9 19.7 12 21C8.1 19.7 5 16.2 5 11.8V6L12 3.2Z" stroke={color} strokeWidth="1.85" strokeLinejoin="round" />
      <Rect x="9.3" y="11" width="5.4" height="4.4" rx="1.2" stroke={color} strokeWidth="1.6" />
      <Path d="M10.4 11V9.6C10.4 8.7 11.1 8 12 8C12.9 8 13.6 8.7 13.6 9.6V11" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
    </Svg>
  );
}

function ActionMailIcon({ size = 19, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="3.5" y="5.5" width="17" height="13" rx="2.5" stroke={color} strokeWidth="1.9" />
      <Path d="M4.5 7L12 12.6L19.5 7" stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export const MuseActionCard = memo(function MuseActionCard({
  artifact,
  testID,
  onPress,
}: {
  artifact: MessageArtifact;
  accountId?: string;
  testID?: string;
  onPress: () => void;
}) {
  useTranslation();
  const { styles, C } = useStyles();
  const btnLabel = artifact.completed
    ? t('已完成')
    : (artifact.actionLabel || (
      artifact.actionType === 'traveler_profile'
        ? t('添加')
        : artifact.actionType === 'api_key'
          ? t('填写 API Key')
          : artifact.actionType === 'credentials_vault'
            ? t('立即填写')
            : t('连接')
    ));
  const subLabel = artifact.subtitle || (
    artifact.actionType === 'traveler_profile'
      ? t('安全凭证存储')
      : artifact.actionType === 'api_key'
        ? t('连接器')
        : t('安全操作')
  );
  const titleLower = `${artifact.name || ''} ${artifact.actionType || ''}`.toLowerCase();
  const isMail = /mail|email|邮箱|邮件/.test(titleLower);
  const isConnector = artifact.actionType === 'api_key' || artifact.actionType === 'connector';
  const isTraveler = artifact.actionType === 'traveler_profile';

  return (
    <Pressable
      testID={testID || `muse-action-card-${artifact.widgetId || artifact.id}`}
      accessibilityRole="button"
      accessibilityLabel={`${artifact.name} ${btnLabel}`}
      onPress={onPress}
      style={({ pressed }) => [styles.actionCardShell, pressed && styles.pressed]}
    >
      <View style={styles.actionCardHead}>
        <View style={styles.actionCardIconTile}>
          {isMail ? (
            <ActionMailIcon size={19} color={C.text2} />
          ) : isConnector ? (
            <ActionPlugIcon size={20} color={C.text2} />
          ) : isTraveler ? (
            <ActionShieldLockIcon size={19} color={C.text2} />
          ) : (
            <ActionLockIcon size={19} color={C.text2} />
          )}
        </View>
        <View style={styles.actionCardMeta}>
          <Text numberOfLines={1} style={styles.actionCardTitle}>{artifact.name}</Text>
          <Text numberOfLines={1} style={styles.actionCardSub}>{subLabel}</Text>
        </View>
      </View>
      <View style={[styles.actionCardBtn, artifact.completed && styles.actionCardBtnDone]}>
        <Text style={[styles.actionCardBtnText, artifact.completed && styles.actionCardBtnTextDone]}>
          {btnLabel}
        </Text>
      </View>
    </Pressable>
  );
});

function VoicePlayGlyph({ size = 16, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M5.5 4.9C5.5 3.6 6.95 2.8 8.08 3.47L19.45 10.22C20.55 10.87 20.55 12.48 19.45 13.13L8.08 19.88C6.95 20.55 5.5 19.75 5.5 18.45V4.9Z"
        fill={color}
      />
    </Svg>
  );
}

function VoicePauseGlyph({ size = 15, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="6" y="4.5" width="4.2" height="15" rx="1.4" fill={color} />
      <Rect x="13.8" y="4.5" width="4.2" height="15" rx="1.4" fill={color} />
    </Svg>
  );
}

function VoiceBrowseGlyph({ size = 16, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 22 22" fill="none">
      <Path
        d="M6.875 5.5H16.5V15.125M16.5 5.5L5.042 16.958"
        stroke={color}
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function GlobeReviewIcon({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="11" cy="11" r="7.5" stroke={color} strokeWidth="1.7" />
      <Path d="M11 3.5C13.2 5.7 14.3 8.2 14.3 11C14.3 13.8 13.2 16.3 11 18.5C8.8 16.3 7.7 13.8 7.7 11C7.7 8.2 8.8 5.7 11 3.5Z" stroke={color} strokeWidth="1.5" />
      <Path d="M3.8 11H18.2" stroke={color} strokeWidth="1.5" />
      <Circle cx="16.5" cy="16.5" r="3" stroke={color} strokeWidth="1.7" />
      <Path d="M18.8 18.8L21 21" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    </Svg>
  );
}

function decisionText(kind: string, fallbackLabel?: string): string {
  if (fallbackLabel && fallbackLabel.trim()) return fallbackLabel.trim();
  switch (kind) {
    case 'allow_once':
      return t('允许一次');
    case 'allow_always':
      return t('始终允许');
    case 'allow_session':
      return t('本次会话允许');
    case 'auto_allow':
      return t('自动允许');
    case 'deny_always':
      return t('始终拒绝');
    case 'deny':
      return t('拒绝');
    default:
      return kind;
  }
}

export function MuseInlineApprovalCard({
  prompt,
  senderName,
  contextText,
  onResolved,
  onOpenModal,
  gatewayRequest,
}: {
  prompt: MuseApprovalPrompt;
  senderName?: string;
  contextText?: string;
  onResolved: (promptId: string) => void;
  onOpenModal?: (prompt: MuseApprovalPrompt) => void;
  gatewayRequest?: (accountId: string, path: string, method: string, body?: string | null) => Promise<{ status: number; body: string }>;
}) {
  useTranslation();
  const { styles, C, INK } = useStyles();
  const [expanded, setExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const optionItems: MuseApprovalDecisionOption[] = prompt.decisionOptionItems?.length
    ? prompt.decisionOptionItems
    : prompt.decisionOptions.map(kind => ({ kind }));
  const allowItems = optionItems.filter(o => !o.kind.startsWith('deny'));
  const denyItem = optionItems.find(o => o.kind === 'deny') || optionItems.find(o => o.kind.startsWith('deny'));
  const primaryAllow: MuseApprovalDecisionOption = allowItems[0] || { kind: 'allow_once' };
  const secondaryAllows: MuseApprovalDecisionOption[] = allowItems.slice(1);
  if (
    allowItems.length === 1 &&
    primaryAllow.kind === 'allow_once' &&
    prompt.host &&
    !optionItems.some(o => o.kind === 'allow_always')
  ) {
    secondaryAllows.push({ kind: 'allow_always', scope: prompt.alwaysScope || 'destination_domain' });
  }

  const detailPreview = prompt.detailSummary
    || prompt.reason
    || prompt.summary
    || (prompt.detailRows?.length ? prompt.detailRows.map(r => `${r.label}: ${r.value}`).join(' · ') : '');
  const hasDetails = Boolean(detailPreview || (prompt.detailRows && prompt.detailRows.length > 0));

  const submitDecision = async (decision: string, customScope?: string) => {
    if (busy) return;
    if (
      !decision.startsWith('deny') &&
      (prompt.credentialSelectionRequired || prompt.editableMessage) &&
      onOpenModal
    ) {
      onOpenModal(prompt);
      return;
    }
    setMenuOpen(false);
    setBusy(true);
    setError('');
    try {
      const isAlwaysDecision = decision === 'allow_always' || decision === 'deny_always';
      const resolvedScope = isAlwaysDecision
        ? (customScope || (prompt.alwaysScope && prompt.alwaysScope !== 'entity' ? prompt.alwaysScope : '') || (prompt.host ? 'destination_domain' : undefined))
        : undefined;
      await decideMuseApproval(
        prompt.accountId,
        prompt.approvalId,
        decision,
        {
          ...(resolvedScope ? { alwaysScope: resolvedScope } : {}),
          ...(typeof prompt.messageRevision === 'number' && Number.isInteger(prompt.messageRevision) && prompt.messageRevision >= 0
            ? { expectedMessageRevision: prompt.messageRevision }
            : {}),
        },
        gatewayRequest,
      );
      if (typeof Haptics.notificationAsync === 'function' && Haptics.NotificationFeedbackType?.Success) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      } else {
        void Haptics.selectionAsync?.().catch(() => undefined);
      }
      onResolved(prompt.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('处理审批失败。'));
    } finally {
      setBusy(false);
    }
  };

  const cleanSender = String(senderName || '').trim();
  const cleanCtx = String(contextText || prompt.contextText || '').trim();
  const normCmp = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  const showContext = Boolean(
    cleanCtx
    && normCmp(cleanCtx) !== normCmp(prompt.title || '')
    && normCmp(cleanCtx) !== normCmp(detailPreview || ''),
  );

  return (
    <View testID={`muse-inline-approval-${prompt.approvalId}`} style={styles.approvalSection}>
      <View style={styles.sectionHeaderRow}>
        <Text testID="muse-inline-approval-header" style={styles.sectionHeader}>
          {t('需要审核')}
        </Text>
        {cleanSender ? (
          <Text testID="muse-inline-approval-sender" style={styles.sectionSender} numberOfLines={1}>
            {t('来自 {0}', { '0': cleanSender })}
          </Text>
        ) : null}
      </View>
      <View style={styles.approvalCard}>
        <View style={styles.approvalTopRow}>
          <View style={styles.approvalIconWrap}>
            {prompt.host ? (
              <GlobeReviewIcon size={18} color={C.text} />
            ) : (
              <ShieldIcon size={17} color={C.blue} />
            )}
          </View>
          <View style={styles.approvalCopy}>
            <Text style={styles.approvalTitle}>{prompt.title}</Text>
            {prompt.permissionCaption ? (
              <Text style={styles.approvalCaption}>{prompt.permissionCaption}</Text>
            ) : null}
          </View>
        </View>

        {showContext ? (
          <View testID={`muse-approval-context-${prompt.approvalId}`} style={styles.contextQuoteBox}>
            <Text style={styles.contextQuoteText} numberOfLines={expanded ? undefined : 2}>
              {cleanCtx}
            </Text>
          </View>
        ) : null}

        {hasDetails ? (
          <View style={styles.detailBox}>
            <Pressable
              testID={`muse-approval-detail-toggle-${prompt.approvalId}`}
              accessibilityRole="button"
              accessibilityLabel={expanded ? t('收起详情') : t('查看请求详情')}
              onPress={() => setExpanded(v => !v)}
              style={({ pressed }) => [styles.detailToggleRow, pressed && styles.pressed]}
            >
              <Text style={styles.detailPreviewText} numberOfLines={expanded ? undefined : 1}>
                {detailPreview || t('查看请求详情')}
              </Text>
              <View style={[styles.detailChevron, expanded && styles.detailChevronOpen]}>
                <ChevronDownIcon size={14} color={INK.meta} />
              </View>
            </Pressable>
            {expanded && prompt.detailRows?.length ? (
              <View style={styles.detailRowsList}>
                {prompt.detailRows.map((row, idx) => (
                  <View key={`${row.label}:${idx}`} style={styles.detailRowItem}>
                    <Text style={styles.detailRowLabel}>{row.label}</Text>
                    <Text style={styles.detailRowValue}>{row.value}</Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {menuOpen && secondaryAllows.length > 0 ? (
          <View testID={`muse-approval-menu-${prompt.approvalId}`} style={styles.dropdownMenu}>
            {secondaryAllows.map((opt, idx) => (
              <Pressable
                key={`${opt.kind}:${idx}`}
                testID={`muse-approval-option-${opt.kind}-${prompt.approvalId}`}
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void submitDecision(opt.kind, opt.scope)}
                style={({ pressed }) => [
                  styles.dropdownItem,
                  idx > 0 && styles.dropdownItemBorder,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.dropdownItemText}>{decisionText(opt.kind, opt.labelText)}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        <View style={styles.actionsRow}>
          <View style={styles.splitBtn}>
            <Pressable
              testID={`muse-approval-primary-${prompt.approvalId}`}
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void submitDecision(primaryAllow.kind, primaryAllow.scope)}
              style={({ pressed }) => [styles.splitMain, pressed && styles.pressed, busy && styles.disabled]}
            >
              {busy ? (
                <ActivityIndicator size="small" color={C.blue} />
              ) : (
                <Text style={styles.splitMainText}>
                  {decisionText(primaryAllow.kind, primaryAllow.labelText)}
                </Text>
              )}
            </Pressable>
            {secondaryAllows.length > 0 ? (
              <Pressable
                testID={`muse-approval-more-${prompt.approvalId}`}
                accessibilityRole="button"
                accessibilityLabel={t('更多允许方式')}
                disabled={busy}
                onPress={() => setMenuOpen(v => !v)}
                style={({ pressed }) => [styles.splitCaret, pressed && styles.pressed, busy && styles.disabled]}
              >
                <View style={[menuOpen && styles.detailChevronOpen]}>
                  <ChevronDownIcon size={13} color={C.blue} />
                </View>
              </Pressable>
            ) : null}
          </View>

          {denyItem ? (
            <Pressable
              testID={`muse-approval-deny-${prompt.approvalId}`}
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void submitDecision(denyItem.kind, denyItem.scope)}
              style={({ pressed }) => [styles.denyBtn, pressed && styles.pressed, busy && styles.disabled]}
            >
              <Text style={styles.denyBtnText}>{decisionText(denyItem.kind, denyItem.labelText)}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

export const MuseInlineOptionsCard = memo(function MuseInlineOptionsCard({
  artifact,
  accountId,
  containedInBubble = false,
  disabled,
  locallySelectedText,
  onSelectOption,
  onOpenVoiceLibrary,
}: {
  artifact: MessageArtifact;
  accountId?: string;
  containedInBubble?: boolean;
  disabled?: boolean;
  locallySelectedText?: string;
  onSelectOption: (choice: string, artifact: MessageArtifact) => void;
  onOpenVoiceLibrary?: () => void;
}) {
  useTranslation();
  const { styles, C, scheme } = useStyles();
  const docFadeColor = scheme === 'dark' ? '#1c1d21' : '#ffffff';
  const [customDraft, setCustomDraft] = useState('');
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [pickedVoiceIdx, setPickedVoiceIdx] = useState<number | null>(null);
  const [playingVoiceIdx, setPlayingVoiceIdx] = useState<number | null>(null);

  const options = artifact.options || [];
  if (!options.length) return null;

  const chosenText = (locallySelectedText || artifact.selectedText || '').trim();
  const isLocked = Boolean(disabled || artifact.completed || chosenText);
  const isFilledStyle = artifact.buttonStyle === 'center_aligned_filled';
  const isVoiceCircles = artifact.buttonStyle === 'voice_circles';

  useEffect(() => () => {
    if (isVoiceCircles) {
      void stopReplySpeech().catch(() => undefined);
    }
  }, [isVoiceCircles]);

  const submitCustom = () => {
    const clean = customDraft.trim();
    if (!clean || isLocked) return;
    setCustomDraft('');
    setShowCustomInput(false);
    onSelectOption(clean, artifact);
  };

  if (isVoiceCircles) {
    const visibleVoices = options.slice(0, 3);
    const activeVoiceIdx = pickedVoiceIdx !== null
      ? pickedVoiceIdx
      : chosenText
        ? visibleVoices.findIndex(v => v.value === chosenText || v.label === chosenText || v.voiceId === chosenText)
        : -1;
    const selectedOpt = activeVoiceIdx >= 0 ? visibleVoices[activeVoiceIdx] : null;
    const canConfirm = Boolean(selectedOpt) && !isLocked;

    const handleAudition = async (idx: number, opt: NonNullable<MessageArtifact['options']>[number]) => {
      void Haptics.selectionAsync?.().catch(() => undefined);
      setPickedVoiceIdx(idx);
      if (playingVoiceIdx === idx) {
        setPlayingVoiceIdx(null);
        void stopReplySpeech().catch(() => undefined);
        void museNative.stopAudioFile?.(`voice-opt:${artifact.id}:${idx}`).catch(() => undefined);
        return;
      }
      setPlayingVoiceIdx(idx);
      const clipId = `voice-opt:${artifact.id}:${idx}`;
      try {
        if (opt.audioUrl && /^https?:|^file:/i.test(opt.audioUrl) && typeof museNative.togglePlayAudioFile === 'function') {
          await museNative.togglePlayAudioFile(clipId, opt.audioUrl, true);
          return;
        }
        speakCallReply(
          t('你好，这是{0}的声音效果。', { '0': opt.label }),
          {
            onDone: () => setPlayingVoiceIdx(curr => (curr === idx ? null : curr)),
            onStopped: () => setPlayingVoiceIdx(curr => (curr === idx ? null : curr)),
            onError: () => setPlayingVoiceIdx(curr => (curr === idx ? null : curr)),
          },
          {
            loudspeaker: true,
            ...(accountId ? { accountId } : {}),
            ...(opt.voiceId ? { voiceId: opt.voiceId } : {}),
            allowLocalFallback: true,
          },
        );
      } catch {
        setPlayingVoiceIdx(curr => (curr === idx ? null : curr));
      }
    };

    return (
      <View
        testID={`muse-inline-options-${artifact.widgetId || artifact.id}`}
        style={styles.voiceCard}
      >
        <View style={styles.voiceGrid}>
          {visibleVoices.map((opt, idx) => {
            const isSelected = activeVoiceIdx === idx;
            const isPlaying = playingVoiceIdx === idx;
            return (
              <Pressable
                key={`${opt.value}:${idx}`}
                testID={`muse-inline-option-${idx}`}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected }}
                onPress={() => void handleAudition(idx, opt)}
                style={({ pressed }) => [styles.voiceColBtn, pressed && styles.pressed]}
              >
                <View style={[styles.voiceCircle, isSelected && styles.voiceCircleActive]}>
                  {isPlaying ? (
                    <VoicePauseGlyph size={15} color={C.text} />
                  ) : (
                    <VoicePlayGlyph size={16} color={C.text} />
                  )}
                </View>
                <Text numberOfLines={1} style={[styles.voiceLabel, isSelected && styles.voiceLabelActive]}>
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
          <Pressable
            testID="muse-voice-browse-all"
            accessibilityRole="button"
            accessibilityLabel={t('查看全部')}
            onPress={() => {
              void Haptics.selectionAsync?.().catch(() => undefined);
              onOpenVoiceLibrary?.();
            }}
            style={({ pressed }) => [styles.voiceColBtn, pressed && styles.pressed]}
          >
            <View style={[styles.voiceCircle, styles.voiceCircleBrowse]}>
              <VoiceBrowseGlyph size={16} color={C.text} />
            </View>
            <Text numberOfLines={1} style={styles.voiceLabel}>{t('查看全部')}</Text>
          </Pressable>
        </View>
        <Pressable
          testID="muse-voice-confirm-btn"
          accessibilityRole="button"
          disabled={!canConfirm}
          onPress={() => {
            if (!selectedOpt || isLocked) return;
            void Haptics.selectionAsync?.().catch(() => undefined);
            void stopReplySpeech().catch(() => undefined);
            onSelectOption(selectedOpt.value || selectedOpt.label, artifact);
          }}
          style={({ pressed }) => [
            styles.voiceConfirmBtn,
            canConfirm && styles.voiceConfirmBtnReady,
            !canConfirm && styles.voiceConfirmBtnDisabled,
            pressed && canConfirm && styles.pressed,
          ]}
        >
          <Text style={[styles.voiceConfirmText, canConfirm && styles.voiceConfirmTextReady]}>
            {isLocked && selectedOpt ? t('已使用：{0}', { '0': selectedOpt.label }) : t('使用这个语音')}
          </Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View
      testID={`muse-inline-options-${artifact.widgetId || artifact.id}`}
      style={[
        styles.optionsList,
        containedInBubble ? styles.optionsListContained : styles.optionsCardShell,
      ]}
    >
      {options.map((opt, idx) => {
        const isSelected = Boolean(chosenText) && (chosenText === opt.value || chosenText === opt.label);
        const isDimmed = isLocked && Boolean(chosenText) && !isSelected;
        return (
          <Pressable
            key={`${opt.value}:${idx}`}
            testID={`muse-inline-option-${idx}`}
            accessibilityRole="button"
            disabled={isLocked}
            onPress={() => {
              void Haptics.selectionAsync?.().catch(() => undefined);
              onSelectOption(opt.value || opt.label, artifact);
            }}
            style={({ pressed }) => [
              isFilledStyle ? styles.optionItemFilled : styles.optionItemDashed,
              isSelected && styles.optionItemSelected,
              isDimmed && styles.optionItemDimmed,
              pressed && !isLocked && styles.pressed,
            ]}
          >
            <View style={styles.optionTextWrap}>
              <Text style={[styles.optionLabel, isSelected && styles.optionLabelSelected]}>
                {opt.label}
              </Text>
              {opt.description ? (
                <Text style={styles.optionDesc}>{opt.description}</Text>
              ) : null}
            </View>
            {isSelected ? <CheckIcon size={15} color={C.blue} /> : null}
          </Pressable>
        );
      })}

      {artifact.customInputPlaceholder && !isLocked ? (
        showCustomInput ? (
          <View style={styles.customRow}>
            <TextInput
              value={customDraft}
              onChangeText={setCustomDraft}
              placeholder={artifact.customInputPlaceholder}
              placeholderTextColor={C.text2}
              onSubmitEditing={submitCustom}
              returnKeyType="send"
              style={styles.customInput}
            />
            <Pressable
              onPress={submitCustom}
              disabled={!customDraft.trim()}
              style={({ pressed }) => [styles.customSendBtn, pressed && styles.pressed, !customDraft.trim() && styles.disabled]}
            >
              <Text style={styles.customSendText}>{t('发送')}</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable
            onPress={() => setShowCustomInput(true)}
            style={({ pressed }) => [styles.optionItemDashed, pressed && styles.pressed]}
          >
            <Text style={styles.customTriggerText}>{artifact.customInputPlaceholder}</Text>
          </Pressable>
        )
      ) : null}
    </View>
  );
});

type DocPreviewBlock =
  | { kind: 'h1' | 'h2' | 'bullet' | 'body'; text: string }
  | { kind: 'table'; headers: string[]; rows: string[][] };

function cleanLinkSyntax(raw: string): string {
  return raw.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim();
}

function splitPreviewTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map(cell => cleanLinkSyntax(cell).replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').trim());
}

function isPreviewTableSep(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|');
  return cells.length >= 2 && cells.every(c => /^\s*:?-{2,}:?\s*$/.test(c));
}

function parseDocPreviewBlocks(raw: string): DocPreviewBlock[] {
  const blocks: DocPreviewBlock[] = [];
  const rows = raw.slice(0, 1800).split(/\r?\n/);
  let i = 0;
  while (i < rows.length && blocks.length < 10) {
    const line = rows[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed === '---' || trimmed === '***' || /^```/.test(trimmed)) {
      i += 1;
      continue;
    }
    if (line.includes('|') && i + 1 < rows.length && isPreviewTableSep(rows[i + 1])) {
      const headers = splitPreviewTableRow(line);
      const tRows: string[][] = [];
      i += 2;
      while (i < rows.length && rows[i].trim() && rows[i].includes('|') && tRows.length < 4) {
        tRows.push(splitPreviewTableRow(rows[i]));
        i += 1;
      }
      blocks.push({ kind: 'table', headers, rows: tRows });
      continue;
    }
    if (/^#\s+/.test(trimmed)) {
      const text = cleanLinkSyntax(trimmed.replace(/^#\s+/, ''));
      if (text) blocks.push({ kind: 'h1', text });
    } else if (/^#{2,6}\s+/.test(trimmed)) {
      const text = cleanLinkSyntax(trimmed.replace(/^#{2,6}\s+/, ''));
      if (text) blocks.push({ kind: 'h2', text });
    } else if (/^[-*•]\s+\[x\]\s+/i.test(trimmed)) {
      const text = cleanLinkSyntax(trimmed.replace(/^[-*•]\s+\[x\]\s+/i, '☑ '));
      if (text) blocks.push({ kind: 'bullet', text });
    } else if (/^[-*•]\s+\[\s?\]\s+/.test(trimmed)) {
      const text = cleanLinkSyntax(trimmed.replace(/^[-*•]\s+\[\s?\]\s+/, '☐ '));
      if (text) blocks.push({ kind: 'bullet', text });
    } else if (/^[-*•]\s+/.test(trimmed)) {
      const text = cleanLinkSyntax(trimmed.replace(/^[-*•]\s+/, '• '));
      if (text) blocks.push({ kind: 'bullet', text });
    } else {
      const text = cleanLinkSyntax(trimmed.replace(/^>\s?/, ''));
      if (text) blocks.push({ kind: 'body', text });
    }
    i += 1;
  }
  return blocks;
}

function renderFormattedDocText(raw: string, baseStyle: any, boldStyle: any, codeStyle: any) {
  const re = /\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`/g;
  const parts: Array<{ kind: 'text' | 'bold' | 'code'; val: string }> = [];
  let cursor = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    if (m.index > cursor) parts.push({ kind: 'text', val: raw.slice(cursor, m.index) });
    if (m[1] !== undefined) parts.push({ kind: 'bold', val: m[1] });
    else if (m[2] !== undefined) parts.push({ kind: 'bold', val: m[2] });
    else if (m[3] !== undefined) parts.push({ kind: 'code', val: m[3] });
    cursor = re.lastIndex;
  }
  if (cursor < raw.length) parts.push({ kind: 'text', val: raw.slice(cursor) });
  if (!parts.some(p => p.kind !== 'text')) {
    return raw;
  }
  return parts.map((p, idx) =>
    p.kind === 'bold'
      ? <Text key={idx} style={[baseStyle, boldStyle]}>{p.val}</Text>
      : p.kind === 'code'
        ? <Text key={idx} style={[baseStyle, codeStyle]}>{p.val}</Text>
        : <Text key={idx}>{p.val}</Text>,
  );
}

function docExtensionBadge(artifact: MessageArtifact): string {
  const target = (artifact.path || artifact.name || '').split('?')[0].trim();
  const dotIdx = target.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < target.length - 1) {
    const ext = target.slice(dotIdx + 1).toUpperCase();
    if (ext === 'MARKDOWN') return 'MD';
    if (ext.length <= 5) return ext;
  }
  const mime = String(artifact.mimeType || '').toLowerCase();
  if (mime.includes('presentationml')) return 'PPTX';
  if (mime.includes('ms-powerpoint')) return 'PPT';
  if (mime.includes('wordprocessingml')) return 'DOCX';
  if (mime.includes('msword')) return 'DOC';
  if (mime.includes('spreadsheetml')) return 'XLSX';
  if (mime.includes('ms-excel')) return 'XLS';
  if (mime.includes('markdown')) return 'MD';
  if (mime.includes('pdf')) return 'PDF';
  if (mime.includes('html')) return 'HTML';
  if (mime.includes('csv')) return 'CSV';
  if (mime.includes('json')) return 'JSON';
  if (mime.startsWith('text/plain')) return 'TXT';
  return 'FILE';
}

function formatByteSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function DocumentTypeIcon({ ext }: { ext: string }) {
  const badgeColor = ext === 'PDF'
    ? '#dc2626'
    : ext === 'PPT' || ext === 'PPTX'
      ? '#ea580c'
      : ext === 'CSV' || ext === 'XLSX' || ext === 'XLS'
        ? '#059669'
        : ext === 'HTML' || ext === 'JSON' || ext === 'DOC' || ext === 'DOCX'
          ? '#2563eb'
          : ext === 'TXT' || ext === 'MD' || ext === 'LOG'
            ? '#475569'
            : '#374151';
  return (
    <View style={{ width: 34, height: 42, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={34} height={42} viewBox="0 0 34 42" fill="none">
        <Path
          d="M5 2H22L31 11V37C31 39.2091 29.2091 41 27 41H5C2.79086 41 1 39.2091 1 37V6C1 3.79086 2.79086 2 5 2Z"
          fill="#f8fafc"
          stroke="rgba(15,23,42,0.14)"
          strokeWidth="1.2"
        />
        <Path
          d="M22 2V9C22 10.1046 22.8954 11 24 11H31"
          fill="#e2e8f0"
        />
        <Rect x="4.5" y="19" width="25" height="12" rx="3" fill={badgeColor} />
      </Svg>
      <Text
        numberOfLines={1}
        style={{
          position: 'absolute',
          top: 20.5,
          color: '#ffffff',
          fontSize: ext.length >= 4 ? 7 : 8.5,
          fontWeight: '800',
          letterSpacing: 0.3,
        }}
      >
        {ext}
      </Text>
    </View>
  );
}

/**
 * Native rich inline document preview card matching Muse web's `kind: "file"` / `"letter"`
 * card: formatted text/markdown snippet above a white file badge + bold title footer.
 */
function MuseDocThumbnailBanner({
  accountId,
  artifact,
  ext,
}: {
  accountId: string;
  artifact: MessageArtifact;
  ext: string;
}) {
  const { styles } = useStyles();
  const [thumbUri, setThumbUri] = useState<string | null>(() => {
    const poster = String(artifact.posterUrl || '').trim();
    return /^(https?:|file:|data:)/i.test(poster) ? poster : null;
  });

  useEffect(() => {
    const target = artifact.posterUrl || artifact.path || artifact.url;
    if (!accountId || !target) return;
    if (!isVisualOfficeOrPdfDocument({ name: artifact.name, path: artifact.path, url: artifact.url, mimeType: artifact.mimeType })) {
      return;
    }
    let cancelled = false;
    void fetchMuseDocThumbnail(accountId, target).then(uri => {
      if (!cancelled && uri) setThumbUri(uri);
    });
    return () => {
      cancelled = true;
    };
  }, [accountId, artifact.mimeType, artifact.name, artifact.path, artifact.posterUrl, artifact.url]);

  if (!thumbUri) return null;
  const badge = ext && ext !== 'FILE' ? ext : inferDocumentExtBadge(artifact);

  return (
    <View style={styles.docThumbWrap}>
      <Image source={{ uri: thumbUri }} style={styles.docThumbImage} resizeMode="cover" />
      <View style={styles.docThumbBadge}>
        <Text style={styles.docThumbBadgeText}>{badge}</Text>
      </View>
    </View>
  );
}

export const MuseDocumentPreviewCard = memo(function MuseDocumentPreviewCard({
  accountId,
  artifact,
  onOpen,
  fetchPreview = fetchMuseDocumentPreview,
}: {
  accountId: string;
  artifact: MessageArtifact;
  onOpen: (artifact: MessageArtifact) => void;
  fetchPreview?: (accountId: string, filePath: string) => Promise<string | null>;
}) {
  useTranslation();
  const { styles, C, scheme } = useStyles();
  const docFadeColor = scheme === 'dark' ? '#1c1d21' : '#ffffff';
  const inlineText = typeof artifact.subtitle === 'string' && artifact.subtitle.trim() ? artifact.subtitle.trim() : '';
  const canFetchText = !inlineText && Boolean(accountId && artifact.path) && isMuseTextPreviewableFile(artifact.path || artifact.name, artifact.mimeType);
  const [previewText, setPreviewText] = useState<string>(inlineText);
  const [loadingPreview, setLoadingPreview] = useState<boolean>(canFetchText);

  useEffect(() => {
    let active = true;
    if (inlineText) {
      setPreviewText(inlineText);
      setLoadingPreview(false);
      return;
    }
    if (!canFetchText || !artifact.path) {
      setPreviewText('');
      setLoadingPreview(false);
      return;
    }
    setLoadingPreview(true);
    void fetchPreview(accountId, artifact.path)
      .then(text => {
        if (!active) return;
        setPreviewText(text || '');
      })
      .finally(() => {
        if (active) setLoadingPreview(false);
      });
    return () => { active = false; };
  }, [accountId, artifact.path, canFetchText, fetchPreview, inlineText]);

  const ext = docExtensionBadge(artifact);
  const sizeText = formatByteSize(artifact.sizeBytes);
  const subLabel = sizeText ? `${ext} · ${sizeText}` : ext;
  const previewBlocks = previewText ? parseDocPreviewBlocks(previewText) : [];

  return (
    <Pressable
      testID={`muse-doc-card-${artifact.id}`}
      accessibilityRole="button"
      accessibilityLabel={`${artifact.name} ${ext}`}
      onPress={() => onOpen(artifact)}
      style={({ pressed }) => [styles.docCard, pressed && styles.pressed]}
    >
      {(previewBlocks.length > 0 || loadingPreview) ? (
        <View style={styles.docPreviewInset}>
          <View style={styles.docPreviewBox}>
            {loadingPreview && !previewBlocks.length ? (
              <View style={styles.docLoadingRow}>
                <ActivityIndicator size="small" color={C.text2} />
                <Text style={styles.docLoadingText}>{t('正在加载文档预览…')}</Text>
              </View>
            ) : (
              <View style={styles.docLinesWrap}>
                {previewBlocks.map((blk, i) => {
                  if (blk.kind === 'table') {
                    const colCount = Math.min(3, Math.max(1, blk.headers.length));
                    return (
                      <View key={i} style={styles.docMiniTable}>
                        <View style={styles.docMiniTableHead}>
                          {blk.headers.slice(0, colCount).map((h, ci) => (
                            <Text key={ci} numberOfLines={1} style={[styles.docMiniTableHeadCell, ci === 0 && { flex: 1.15 }]}>
                              {h}
                            </Text>
                          ))}
                        </View>
                        {blk.rows.map((r, ri) => (
                          <View key={ri} style={styles.docMiniTableRow}>
                            {blk.headers.slice(0, colCount).map((_, ci) => (
                              <Text key={ci} numberOfLines={1} style={[styles.docMiniTableCell, ci === 0 && { flex: 1.15 }]}>
                                {r[ci] ?? ''}
                              </Text>
                            ))}
                          </View>
                        ))}
                      </View>
                    );
                  }
                  const textStyle = blk.kind === 'h1'
                    ? styles.docLineH1
                    : blk.kind === 'h2'
                      ? styles.docLineH2
                      : blk.kind === 'bullet'
                        ? styles.docLineBullet
                        : styles.docLineBody;
                  return (
                    <Text
                      key={i}
                      numberOfLines={blk.kind === 'body' ? 3 : 2}
                      style={textStyle}
                    >
                      {renderFormattedDocText(blk.text, textStyle, styles.docInlineBold, styles.docInlineCode)}
                    </Text>
                  );
                })}
              </View>
            )}
            <View pointerEvents="none" style={styles.docFadeScrim}>
              <Svg width="100%" height={34} viewBox="0 0 100 34" preserveAspectRatio="none">
                <Defs>
                  <LinearGradient id="docFadeGrad" x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor={docFadeColor} stopOpacity="0" />
                    <Stop offset="1" stopColor={docFadeColor} stopOpacity="1" />
                  </LinearGradient>
                </Defs>
                <Rect x="0" y="0" width="100" height="34" fill="url(#docFadeGrad)" />
              </Svg>
            </View>
          </View>
        </View>
      ) : null}

      <MuseDocThumbnailBanner accountId={accountId} artifact={artifact} ext={ext} />
      <View style={styles.docFooter}>
        <DocumentTypeIcon ext={ext} />
        <View style={styles.docFooterMeta}>
          <Text numberOfLines={1} style={styles.docFooterTitle}>{artifact.name}</Text>
          <Text numberOfLines={1} style={styles.docFooterSub}>{subLabel}</Text>
        </View>
      </View>
    </Pressable>
  );
});

export const MuseYoloAuditCapsule = memo(function MuseYoloAuditCapsule({
  entries,
  onClear,
}: {
  entries: MuseYoloAuditEntry[];
  onClear?: () => void;
}) {
  useTranslation();
  const { styles } = useStyles();
  const [expanded, setExpanded] = useState(false);

  if (!entries.length) return null;

  return (
    <View testID="muse-yolo-audit-capsule" style={styles.yoloWrap}>
      <Pressable
        testID="muse-yolo-audit-toggle"
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => {
          void Haptics.selectionAsync?.().catch(() => undefined);
          setExpanded(v => !v);
        }}
        style={({ pressed }) => [styles.yoloPill, pressed && styles.pressed]}
      >
        <View style={styles.yoloDot} />
        <Text style={styles.yoloPillText} numberOfLines={1}>
          {t('YOLO 自动放行 · 已处理 {0} 项', { '0': String(entries.length) })}
        </Text>
        <Text style={styles.yoloChevron}>{expanded ? '⌄' : '›'}</Text>
      </Pressable>
      {expanded ? (
        <View style={styles.yoloBody}>
          {entries.slice(0, 6).map(entry => (
            <View key={entry.id} style={styles.yoloRow}>
              <Text numberOfLines={1} style={styles.yoloRowTitle}>
                {entry.title}{entry.host ? ` · ${entry.host}` : ''}
              </Text>
              {entry.summary ? (
                <Text numberOfLines={1} style={styles.yoloRowSub}>{entry.summary}</Text>
              ) : null}
            </View>
          ))}
          {onClear ? (
            <Pressable onPress={onClear} style={({ pressed }) => [styles.yoloClearBtn, pressed && styles.pressed]}>
              <Text style={styles.yoloClearText}>{t('清空放行记录')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

const useStyles = themedStyles(({ C, atmosphere }) => {
  const dark = /^#[0-3]/i.test(C.bg);
  const cardBg = atmosphere ? atmosphere.glassSurface : (dark ? '#232428' : '#f4f5f7');
  const cardBorder = atmosphere ? atmosphere.glassBorder : (dark ? 'rgba(255,255,255,0.08)' : C.line);
  const softBtnBg = dark ? 'rgba(255,255,255,0.13)' : 'rgba(15,23,42,0.07)';
  const docPreviewBg = dark ? '#1c1d21' : '#ffffff';
  const approvalBg = cardBg;
  const approvalDetailBg = dark ? (atmosphere ? 'rgba(255,255,255,0.08)' : '#343438') : '#e8eaef';
  const approvalBtnFill = dark ? '#1f3654' : '#e0edff';
  const approvalDenyBg = dark ? (atmosphere ? 'rgba(255,255,255,0.10)' : '#37373b') : '#e5e7ec';
  const dashedBorder = dark ? 'rgba(255,255,255,0.20)' : 'rgba(60,60,67,0.22)';
  return {
    actionCardShell: {
      width: '100%',
      maxWidth: 276,
      borderRadius: 22,
      backgroundColor: cardBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorder,
      padding: 13,
      gap: 12,
      shadowColor: '#0f172a',
      shadowOpacity: atmosphere ? 0.08 : 0.05,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 3 },
    },
    actionCardHead: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 2,
    },
    actionCardIconTile: {
      width: 40,
      height: 40,
      borderRadius: 10,
      backgroundColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.055)',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    actionCardMeta: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    actionCardTitle: {
      color: C.text,
      fontSize: 14.5,
      fontWeight: '700',
      lineHeight: 19,
    },
    actionCardSub: {
      color: C.text2,
      fontSize: 12,
      lineHeight: 16,
    },
    actionCardBtn: {
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: softBtnBg,
    },
    actionCardBtnDone: {
      backgroundColor: '#10b98118',
    },
    actionCardBtnText: {
      color: C.text,
      fontSize: 13.5,
      fontWeight: '600',
    },
    actionCardBtnTextDone: {
      color: '#10b981',
    },
    approvalSection: {
      paddingHorizontal: 14,
      paddingTop: 8,
      paddingBottom: 6,
      gap: 7,
      backgroundColor: atmosphere ? 'transparent' : C.bg,
    },
    sectionHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    sectionHeader: {
      fontSize: 13.5,
      fontWeight: '700',
      color: C.text,
      paddingLeft: 2,
    },
    sectionSender: {
      fontSize: 12,
      fontWeight: '600',
      color: C.blue,
      flexShrink: 1,
    },
    contextQuoteBox: {
      borderLeftWidth: 2.5,
      borderLeftColor: C.blue,
      backgroundColor: approvalDetailBg,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    contextQuoteText: {
      fontSize: 12.5,
      lineHeight: 17.5,
      color: C.text2,
    },
    approvalCard: {
      borderRadius: 18,
      backgroundColor: approvalBg,
      borderWidth: 1,
      borderColor: atmosphere ? atmosphere.glassBorder : (dark ? 'rgba(255,255,255,0.08)' : C.line),
      paddingHorizontal: 14,
      paddingVertical: 13,
      gap: 11,
    },
    approvalTopRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
    },
    approvalIconWrap: {
      paddingTop: 1,
      width: 22,
      alignItems: 'center',
    },
    approvalCopy: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    approvalTitle: {
      fontSize: 15,
      fontWeight: '600',
      color: C.text,
      lineHeight: 21,
    },
    approvalCaption: {
      fontSize: 12.5,
      color: C.text2,
      lineHeight: 17.5,
    },
    detailBox: {
      borderRadius: 12,
      backgroundColor: approvalDetailBg,
      overflow: 'hidden',
    },
    detailToggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 8,
    },
    detailPreviewText: {
      flex: 1,
      fontSize: 13,
      color: C.text2,
      lineHeight: 18,
    },
    detailChevron: {
      transform: [{ rotate: '0deg' }],
    },
    detailChevronOpen: {
      transform: [{ rotate: '180deg' }],
    },
    detailRowsList: {
      borderTopWidth: 1,
      borderTopColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
      paddingHorizontal: 12,
      paddingVertical: 8,
      gap: 6,
    },
    detailRowItem: {
      gap: 1,
    },
    detailRowLabel: {
      fontSize: 11,
      fontWeight: '600',
      color: C.text2,
    },
    detailRowValue: {
      fontSize: 12.5,
      color: C.text,
      lineHeight: 17,
    },
    dropdownMenu: {
      borderRadius: 12,
      backgroundColor: dark ? '#2e2e33' : C.cardRaised,
      borderWidth: 1,
      borderColor: dark ? 'rgba(255,255,255,0.12)' : C.line,
      overflow: 'hidden',
    },
    dropdownItem: {
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    dropdownItemBorder: {
      borderTopWidth: 1,
      borderTopColor: dark ? 'rgba(255,255,255,0.08)' : C.line,
    },
    dropdownItemText: {
      fontSize: 13.5,
      fontWeight: '500',
      color: C.text,
    },
    errorText: {
      fontSize: 12,
      color: C.red,
    },
    actionsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    splitBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      borderRadius: 999,
      backgroundColor: approvalBtnFill,
      overflow: 'hidden',
    },
    splitMain: {
      paddingLeft: 16,
      paddingRight: 12,
      paddingVertical: 9,
      alignItems: 'center',
      justifyContent: 'center',
    },
    splitMainText: {
      fontSize: 14,
      fontWeight: '600',
      color: dark ? '#82b6ff' : C.blue,
    },
    splitCaret: {
      paddingHorizontal: 10,
      paddingVertical: 9,
      borderLeftWidth: 1,
      borderLeftColor: dark ? 'rgba(130,182,255,0.22)' : 'rgba(37,99,235,0.18)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    denyBtn: {
      paddingHorizontal: 20,
      paddingVertical: 9,
      borderRadius: 999,
      backgroundColor: approvalDenyBg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    denyBtnText: {
      fontSize: 14,
      fontWeight: '600',
      color: C.text,
    },
    optionsList: {
      marginTop: 10,
      gap: 9,
      alignSelf: 'stretch',
    },
    optionsListContained: {
      marginTop: 11,
      paddingBottom: 2,
    },
    optionsCardShell: {
      marginTop: 6,
      width: '100%',
      maxWidth: 316,
      padding: 14,
      borderRadius: 22,
      backgroundColor: cardBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorder,
    },
    voiceCard: {
      marginTop: 6,
      width: '100%',
      maxWidth: 316,
      borderRadius: 22,
      padding: 16,
      gap: 14,
      backgroundColor: cardBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorder,
    },
    voiceGrid: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 8,
    },
    voiceColBtn: {
      flex: 1,
      minWidth: 0,
      alignItems: 'center',
      gap: 6,
    },
    voiceCircle: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: dark ? 'rgba(255,255,255,0.10)' : C.field,
      borderWidth: 2,
      borderColor: 'transparent',
      alignItems: 'center',
      justifyContent: 'center',
    },
    voiceCircleActive: {
      borderColor: C.blue,
      backgroundColor: dark ? 'rgba(59,130,246,0.18)' : 'rgba(37,99,235,0.10)',
    },
    voiceCircleBrowse: {
      backgroundColor: 'transparent',
      borderWidth: 1,
      borderColor: dark ? 'rgba(255,255,255,0.18)' : C.line,
    },
    voiceLabel: {
      color: C.text,
      fontSize: 12,
      fontWeight: '500',
      textAlign: 'center',
      width: '100%',
    },
    voiceLabelActive: {
      color: dark ? '#82b6ff' : C.blue,
      fontWeight: '600',
    },
    voiceConfirmBtn: {
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 14,
      backgroundColor: softBtnBg,
    },
    voiceConfirmBtnReady: {
      backgroundColor: dark ? 'rgba(255,255,255,0.20)' : C.blue,
    },
    voiceConfirmBtnDisabled: {
      opacity: 0.45,
    },
    voiceConfirmText: {
      color: C.text,
      fontSize: 14,
      fontWeight: '600',
    },
    voiceConfirmTextReady: {
      color: dark ? '#ffffff' : '#ffffff',
    },
    optionItemDashed: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 11,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: dashedBorder,
      backgroundColor: dark ? 'rgba(255,255,255,0.02)' : 'rgba(15,23,42,0.015)',
    },
    optionItemFilled: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderRadius: 13,
      borderWidth: 1,
      borderColor: dark ? 'rgba(255,255,255,0.12)' : C.line,
      backgroundColor: C.cardRaised,
    },
    optionItemSelected: {
      borderStyle: 'solid',
      borderColor: C.blue,
      backgroundColor: dark ? 'rgba(59,130,246,0.14)' : 'rgba(37,99,235,0.08)',
    },
    optionItemDimmed: {
      opacity: 0.45,
    },
    optionTextWrap: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    optionLabel: {
      fontSize: 14,
      fontWeight: '500',
      color: C.text,
      lineHeight: 19,
    },
    optionLabelSelected: {
      fontWeight: '600',
      color: dark ? '#82b6ff' : C.blue,
    },
    optionDesc: {
      fontSize: 12,
      color: C.text2,
      lineHeight: 16,
    },
    customTriggerText: {
      fontSize: 13.5,
      color: C.text2,
    },
    customRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    customInput: {
      flex: 1,
      minHeight: 38,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: C.line,
      backgroundColor: C.cardRaised,
      paddingHorizontal: 12,
      paddingVertical: 8,
      fontSize: 14,
      color: C.text,
    },
    customSendBtn: {
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 12,
      backgroundColor: C.blue,
    },
    customSendText: {
      fontSize: 13.5,
      fontWeight: '600',
      color: '#ffffff',
    },
    pressed: {
      opacity: 0.72,
    },
    disabled: {
      opacity: 0.5,
    },
    yoloWrap: {
      marginHorizontal: 14,
      marginBottom: 6,
      borderRadius: 12,
      backgroundColor: dark ? 'rgba(245,158,11,0.12)' : 'rgba(245,158,11,0.09)',
      borderWidth: 1,
      borderColor: dark ? 'rgba(245,158,11,0.28)' : 'rgba(217,119,6,0.24)',
      overflow: 'hidden',
    },
    yoloPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingHorizontal: 11,
      paddingVertical: 7,
    },
    yoloDot: {
      width: 7,
      height: 7,
      borderRadius: 3.5,
      backgroundColor: '#d97706',
    },
    yoloPillText: {
      flex: 1,
      color: dark ? '#fbbf24' : '#b45309',
      fontSize: 12,
      fontWeight: '600',
    },
    yoloChevron: {
      color: dark ? '#fbbf24' : '#b45309',
      fontSize: 14,
      fontWeight: '700',
    },
    yoloBody: {
      borderTopWidth: 0.5,
      borderTopColor: dark ? 'rgba(245,158,11,0.22)' : 'rgba(217,119,6,0.18)',
      paddingHorizontal: 11,
      paddingVertical: 8,
      gap: 6,
    },
    yoloRow: {
      gap: 1,
    },
    yoloRowTitle: {
      color: C.text,
      fontSize: 12,
      fontWeight: '600',
    },
    yoloRowSub: {
      color: C.text2,
      fontSize: 11,
    },
    yoloClearBtn: {
      alignSelf: 'flex-end',
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 8,
      backgroundColor: C.cardRaised,
    },
    yoloClearText: {
      color: C.text2,
      fontSize: 11,
      fontWeight: '500',
    },
    docCard: {
      width: '100%',
      maxWidth: 316,
      borderRadius: 22,
      backgroundColor: cardBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: cardBorder,
      overflow: 'hidden',
    },
    docPreviewInset: {
      paddingHorizontal: 4,
      paddingTop: 4,
    },
    docPreviewBox: {
      position: 'relative',
      maxHeight: 168,
      overflow: 'hidden',
      borderRadius: 18,
      borderTopLeftRadius: 6,
      paddingHorizontal: 14,
      paddingTop: 13,
      paddingBottom: 18,
      backgroundColor: docPreviewBg,
    },
    docFadeScrim: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: 34,
    },
    docLoadingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 14,
    },
    docLoadingText: {
      color: C.text2,
      fontSize: 11.5,
    },
    docLinesWrap: {
      gap: 4.5,
    },
    docLineH1: {
      color: C.text,
      fontSize: 13,
      fontWeight: '700',
      lineHeight: 17.5,
      marginBottom: 1,
    },
    docLineH2: {
      color: C.text,
      fontSize: 11.5,
      fontWeight: '700',
      lineHeight: 16,
      marginTop: 2,
    },
    docLineBullet: {
      color: C.text2,
      fontSize: 10.5,
      lineHeight: 14.5,
      paddingLeft: 2,
    },
    docLineBody: {
      color: C.text2,
      fontSize: 10.5,
      lineHeight: 14.5,
    },
    docInlineBold: {
      fontWeight: '700',
      color: C.text,
    },
    docInlineCode: {
      fontSize: 10,
      fontWeight: '600',
      backgroundColor: dark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)',
    },
    docMiniTable: {
      marginVertical: 3,
      borderRadius: 8,
      overflow: 'hidden',
      borderWidth: 0.5,
      borderColor: dark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.10)',
      backgroundColor: dark ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.02)',
    },
    docMiniTableHead: {
      flexDirection: 'row',
      gap: 6,
      paddingHorizontal: 7,
      paddingVertical: 4,
      backgroundColor: dark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)',
      borderBottomWidth: 0.5,
      borderBottomColor: dark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.08)',
    },
    docMiniTableHeadCell: {
      flex: 1,
      minWidth: 0,
      color: C.text,
      fontSize: 9.5,
      fontWeight: '700',
    },
    docMiniTableRow: {
      flexDirection: 'row',
      gap: 6,
      paddingHorizontal: 7,
      paddingVertical: 3.5,
      borderTopWidth: 0.5,
      borderTopColor: dark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)',
    },
    docMiniTableCell: {
      flex: 1,
      minWidth: 0,
      color: C.text2,
      fontSize: 9.5,
    },
    docFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 13,
      paddingVertical: 11,
    },
    docFooterMeta: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    docThumbWrap: {
      position: 'relative',
      width: '100%',
      aspectRatio: 16 / 9,
      backgroundColor: '#17191D',
      borderBottomWidth: 1,
      borderBottomColor: C.line,
      overflow: 'hidden',
    },
    docThumbImage: {
      width: '100%',
      height: '100%',
    },
    docThumbBadge: {
      position: 'absolute',
      right: 8,
      bottom: 8,
      paddingHorizontal: 7,
      paddingVertical: 3,
      borderRadius: 6,
      backgroundColor: 'rgba(15, 23, 42, 0.72)',
    },
    docThumbBadgeText: {
      color: '#FFFFFF',
      fontSize: 10,
      fontWeight: '700',
      letterSpacing: 0.4,
    },
    docFooterTitle: {
      color: C.text,
      fontSize: 14.5,
      fontWeight: '700',
      lineHeight: 19,
    },
    docFooterSub: {
      color: C.text2,
      fontSize: 11.5,
      fontWeight: '600',
      letterSpacing: 0.3,
    },
    docFooterChevron: {
      color: C.text2,
      fontSize: 18,
      fontWeight: '600',
      opacity: 0.75,
    },
  };
});
