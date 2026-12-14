import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import Svg, { Circle, Path } from 'react-native-svg';
import type { MessageArtifact } from '../data';
import { t, useTranslation } from '../i18n';
import { decideMuseApproval, type MuseApprovalDecisionOption, type MuseApprovalPrompt } from '../museNative';
import { themedStyles } from '../theme';
import { CheckIcon, ChevronDownIcon, ShieldIcon } from './Icons';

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
  onResolved,
  onOpenModal,
  gatewayRequest,
}: {
  prompt: MuseApprovalPrompt;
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
      await decideMuseApproval(
        prompt.accountId,
        prompt.approvalId,
        decision,
        {
          alwaysScope: customScope || prompt.alwaysScope || (prompt.host ? 'destination_domain' : 'entity'),
          ...(typeof prompt.messageRevision === 'number' ? { expectedMessageRevision: prompt.messageRevision } : {}),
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

  return (
    <View testID={`muse-inline-approval-${prompt.approvalId}`} style={styles.approvalSection}>
      <Text testID="muse-inline-approval-header" style={styles.sectionHeader}>
        {t('需要审核')}
      </Text>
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

export function MuseInlineOptionsCard({
  artifact,
  disabled,
  locallySelectedText,
  onSelectOption,
}: {
  artifact: MessageArtifact;
  disabled?: boolean;
  locallySelectedText?: string;
  onSelectOption: (choice: string, artifact: MessageArtifact) => void;
}) {
  useTranslation();
  const { styles, C } = useStyles();
  const [customDraft, setCustomDraft] = useState('');
  const [showCustomInput, setShowCustomInput] = useState(false);

  const options = artifact.options || [];
  if (!options.length) return null;

  const chosenText = (locallySelectedText || artifact.selectedText || '').trim();
  const isLocked = Boolean(disabled || artifact.completed || chosenText);
  const isFilledStyle = artifact.buttonStyle === 'center_aligned_filled';

  const submitCustom = () => {
    const clean = customDraft.trim();
    if (!clean || isLocked) return;
    setCustomDraft('');
    setShowCustomInput(false);
    onSelectOption(clean, artifact);
  };

  return (
    <View
      testID={`muse-inline-options-${artifact.widgetId || artifact.id}`}
      style={styles.optionsList}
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
}

const useStyles = themedStyles(({ C }) => {
  const dark = C.paper === '#0d0e10' || C.bg === '#000000' || C.bg === '#0d0e10' || C.bg === '#121212';
  const approvalBg = dark ? '#262629' : '#f4f5f7';
  const approvalDetailBg = dark ? '#343438' : '#e8eaef';
  const approvalBtnFill = dark ? '#1f3654' : '#e0edff';
  const approvalDenyBg = dark ? '#37373b' : '#e5e7ec';
  const dashedBorder = dark ? 'rgba(255,255,255,0.22)' : 'rgba(60,60,67,0.22)';
  return {
    approvalSection: {
      paddingHorizontal: 14,
      paddingTop: 8,
      paddingBottom: 6,
      gap: 7,
      backgroundColor: C.bg,
    },
    sectionHeader: {
      fontSize: 13.5,
      fontWeight: '700',
      color: C.text,
      paddingLeft: 2,
    },
    approvalCard: {
      borderRadius: 18,
      backgroundColor: approvalBg,
      borderWidth: 1,
      borderColor: dark ? 'rgba(255,255,255,0.08)' : C.line,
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
      marginTop: 8,
      gap: 7,
      alignSelf: 'stretch',
    },
    optionItemDashed: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderRadius: 13,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: dashedBorder,
      backgroundColor: 'transparent',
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
  };
});
