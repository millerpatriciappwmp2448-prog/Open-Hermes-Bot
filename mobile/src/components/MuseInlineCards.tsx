import { memo, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import type { MessageArtifact } from '../data';
import { t, useTranslation } from '../i18n';
import type { MuseYoloAuditEntry } from '../museApprovalPolicy';
import { decideMuseApproval, fetchMuseDocumentPreview, isMuseTextPreviewableFile, type MuseApprovalDecisionOption, type MuseApprovalPrompt } from '../museNative';
import { fetchMuseDocThumbnail, inferDocumentExtBadge, isVisualOfficeOrPdfDocument } from '../utils/museDocPreview';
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
});

type PreviewLine = {
  kind: 'h1' | 'h2' | 'bullet' | 'body';
  text: string;
};

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
}

function parsePreviewLines(raw: string): PreviewLine[] {
  const lines: PreviewLine[] = [];
  for (const row of raw.slice(0, 1200).split(/\r?\n/)) {
    const trimmed = row.trim();
    if (!trimmed || trimmed === '---' || trimmed === '***') continue;
    if (/^```/.test(trimmed)) continue;
    if (/^#\s+/.test(trimmed)) {
      const text = stripInlineMarkdown(trimmed.replace(/^#\s+/, ''));
      if (text) lines.push({ kind: 'h1', text });
    } else if (/^#{2,6}\s+/.test(trimmed)) {
      const text = stripInlineMarkdown(trimmed.replace(/^#{2,6}\s+/, ''));
      if (text) lines.push({ kind: 'h2', text });
    } else if (/^[-*•]\s+/.test(trimmed)) {
      const text = stripInlineMarkdown(trimmed.replace(/^[-*•]\s+/, ''));
      if (text) lines.push({ kind: 'bullet', text });
    } else {
      const text = stripInlineMarkdown(trimmed.replace(/^>\s?/, ''));
      if (text) lines.push({ kind: 'body', text });
    }
    if (lines.length >= 10) break;
  }
  return lines;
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
  const { styles, C } = useStyles();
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
  const parsedLines = previewText ? parsePreviewLines(previewText) : [];

  return (
    <Pressable
      testID={`muse-doc-card-${artifact.id}`}
      accessibilityRole="button"
      accessibilityLabel={`${artifact.name} ${ext}`}
      onPress={() => onOpen(artifact)}
      style={({ pressed }) => [styles.docCard, pressed && styles.pressed]}
    >
      {(parsedLines.length > 0 || loadingPreview) ? (
        <View style={styles.docPreviewBox}>
          {loadingPreview && !parsedLines.length ? (
            <View style={styles.docLoadingRow}>
              <ActivityIndicator size="small" color={C.text2} />
              <Text style={styles.docLoadingText}>{t('正在加载文档预览…')}</Text>
            </View>
          ) : (
            <View style={styles.docLinesWrap}>
              {parsedLines.map((line, i) => (
                <Text
                  key={i}
                  numberOfLines={line.kind === 'body' ? 3 : 2}
                  style={
                    line.kind === 'h1'
                      ? styles.docLineH1
                      : line.kind === 'h2'
                        ? styles.docLineH2
                        : line.kind === 'bullet'
                          ? styles.docLineBullet
                          : styles.docLineBody
                  }
                >
                  {line.kind === 'bullet' ? `• ${line.text}` : line.text}
                </Text>
              ))}
            </View>
          )}
        </View>
      ) : null}

      <MuseDocThumbnailBanner accountId={accountId} artifact={artifact} ext={ext} />
      <View style={styles.docFooter}>
        <DocumentTypeIcon ext={ext} />
        <View style={styles.docFooterMeta}>
          <Text numberOfLines={1} style={styles.docFooterTitle}>{artifact.name}</Text>
          <Text numberOfLines={1} style={styles.docFooterSub}>{subLabel}</Text>
        </View>
        <Text style={styles.docFooterChevron}>›</Text>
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
  const approvalBg = atmosphere ? atmosphere.glassSurface : (dark ? '#262629' : '#f4f5f7');
  const approvalDetailBg = dark ? (atmosphere ? 'rgba(255,255,255,0.08)' : '#343438') : '#e8eaef';
  const approvalBtnFill = dark ? '#1f3654' : '#e0edff';
  const approvalDenyBg = dark ? (atmosphere ? 'rgba(255,255,255,0.10)' : '#37373b') : '#e5e7ec';
  const dashedBorder = dark ? 'rgba(255,255,255,0.22)' : 'rgba(60,60,67,0.22)';
  return {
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
      maxWidth: 304,
      borderRadius: 18,
      backgroundColor: dark ? '#242529' : '#f4f5f7',
      borderWidth: 1,
      borderColor: dark ? 'rgba(255,255,255,0.1)' : C.line,
      overflow: 'hidden',
    },
    docPreviewBox: {
      maxHeight: 168,
      overflow: 'hidden',
      paddingHorizontal: 13,
      paddingTop: 12,
      paddingBottom: 9,
      backgroundColor: dark ? '#1d1e22' : '#ffffff',
      borderBottomWidth: 1,
      borderBottomColor: dark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)',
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
      gap: 4,
    },
    docLineH1: {
      color: C.text,
      fontSize: 13.5,
      fontWeight: '700',
      lineHeight: 18,
      marginBottom: 1,
    },
    docLineH2: {
      color: C.text,
      fontSize: 12,
      fontWeight: '700',
      lineHeight: 16.5,
      marginTop: 2,
    },
    docLineBullet: {
      color: C.text2,
      fontSize: 11,
      lineHeight: 15,
      paddingLeft: 4,
    },
    docLineBody: {
      color: C.text2,
      fontSize: 11,
      lineHeight: 15,
    },
    docFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      paddingHorizontal: 13,
      paddingVertical: 10,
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
