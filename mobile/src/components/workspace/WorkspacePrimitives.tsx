import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t, useTranslation } from '../../i18n';
import { ACCENTS, themedStyles } from '../../theme';

export function WorkspaceErrorBanner({
  message,
  onRetry,
  retryLabel,
  testID,
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  testID?: string;
}) {
  const { styles } = useStyles();
  useTranslation();
  return (
    <View testID={testID} style={styles.errorCard}>
      <Text accessibilityRole="alert" style={styles.errorText}>
        {message}
      </Text>
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          onPress={onRetry}
          style={({ pressed }) => [styles.smallPillBtn, pressed && styles.pressed]}
        >
          <Text style={styles.smallPillBtnText}>{retryLabel || t('重试')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function WorkspaceLoadingRow({
  label,
  color,
  testID,
}: {
  label: string;
  color?: string;
  testID?: string;
}) {
  const { styles, C } = useStyles();
  return (
    <View testID={testID} style={styles.loadingRow}>
      <ActivityIndicator size="small" color={color || C.blue} />
      <Text style={styles.loadingText}>{label}</Text>
    </View>
  );
}

export function WorkspaceEmptyState({
  message,
  icon,
  accentColor,
  action,
  compact = false,
  testID,
}: {
  message: string;
  icon?: ReactNode;
  accentColor?: string;
  action?: ReactNode;
  compact?: boolean;
  testID?: string;
}) {
  const { styles } = useStyles();
  const tint = accentColor || ACCENTS.blue;
  if (compact) {
    return (
      <View testID={testID} style={styles.emptyCompactCard}>
        <Text style={styles.emptyCompactText}>{message}</Text>
        {action}
      </View>
    );
  }
  return (
    <View testID={testID} style={styles.emptyCard}>
      {icon ? (
        <View style={[styles.emptyIconRing, { backgroundColor: `${tint}18` }]}>
          {icon}
        </View>
      ) : null}
      <Text style={styles.emptyText}>{message}</Text>
      {action}
    </View>
  );
}

export function WorkspaceQuotaBar({
  percent,
  showPercent = false,
  tintColor,
  dangerThreshold = 15,
}: {
  percent: number;
  showPercent?: boolean;
  tintColor?: string;
  dangerThreshold?: number;
}) {
  const { styles, C } = useStyles();
  const clamped = Math.max(0, Math.min(100, percent));
  const fillColor = clamped <= dangerThreshold ? C.red : tintColor || ACCENTS.blue;
  return (
    <View style={styles.quotaRow}>
      <View style={styles.quotaTrack}>
        <View
          style={[
            styles.quotaFill,
            { width: `${Math.max(4, clamped)}%`, backgroundColor: fillColor },
          ]}
        />
      </View>
      {showPercent ? (
        <Text style={[styles.quotaPctText, clamped <= dangerThreshold && { color: C.red }]}>
          {clamped}%
        </Text>
      ) : null}
    </View>
  );
}

export function WorkspaceSectionHeader({
  title,
  count,
  right,
}: {
  title: string;
  count?: number;
  right?: ReactNode;
}) {
  const { styles } = useStyles();
  return (
    <View style={styles.sectionHeaderRow}>
      <Text style={styles.sectionHeaderTitle}>
        {title}
        {typeof count === 'number' ? ` · ${count}` : ''}
      </Text>
      {right}
    </View>
  );
}

export function WorkspaceActionPill({
  label,
  icon,
  primary = false,
  danger = false,
  disabled = false,
  onPress,
  testID,
}: {
  label: string;
  icon?: ReactNode;
  primary?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const { styles, C } = useStyles();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionPill,
        primary && styles.actionPillPrimary,
        disabled && styles.disabled,
        pressed && !disabled && styles.pressed,
      ]}
    >
      {icon}
      <Text
        style={[
          styles.actionPillText,
          primary && styles.actionPillPrimaryText,
          danger && !primary && { color: C.red },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function WorkspaceStatusBadge({
  label,
  online,
  accentColor,
  dot = false,
}: {
  label: string;
  online?: boolean;
  accentColor?: string;
  dot?: boolean;
}) {
  const { styles, INK } = useStyles();
  const isOnline = online === true;
  const badgeStyle = isOnline
    ? styles.statusPillOnline
    : accentColor
      ? { backgroundColor: `${accentColor}18`, borderColor: `${accentColor}38` }
      : undefined;
  const textStyle = isOnline
    ? styles.statusTextOnline
    : accentColor
      ? { color: accentColor }
      : undefined;
  return (
    <View style={[styles.statusPill, badgeStyle]}>
      {dot ? (
        <View
          style={[
            styles.statusDot,
            { backgroundColor: isOnline ? ACCENTS.emerald : accentColor || INK.meta },
          ]}
        />
      ) : null}
      <Text numberOfLines={1} style={[styles.statusText, textStyle]}>
        {label}
      </Text>
    </View>
  );
}

export interface WorkspaceKeyValueRow {
  label: string;
  value: string;
  mono?: boolean;
  tone?: 'default' | 'success' | 'danger';
}

export function WorkspaceKeyValueCard({
  title,
  icon,
  rows,
}: {
  title?: string;
  icon?: ReactNode;
  rows: WorkspaceKeyValueRow[];
}) {
  const { styles, C } = useStyles();
  return (
    <View style={styles.sectionCard}>
      {title ? (
        <View style={styles.sectionCardHead}>
          {icon}
          <Text style={styles.sectionCardTitle}>{title}</Text>
        </View>
      ) : null}
      <View style={styles.kvList}>
        {rows.map((row, idx) => (
          <View key={`${row.label}:${idx}`} style={[styles.kvRow, idx === 0 && styles.kvRowFirst]}>
            <Text style={styles.kvLabel}>{row.label}</Text>
            <Text
              numberOfLines={1}
              style={[
                styles.kvValue,
                row.mono && styles.kvMono,
                row.tone === 'success' && { color: ACCENTS.emerald },
                row.tone === 'danger' && { color: C.red },
              ]}
            >
              {row.value}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const useStyles = themedStyles(({ C, INK, T }) => ({
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: T.space.md,
    paddingHorizontal: T.space.xl,
    paddingVertical: T.space.lg,
    borderRadius: T.radius.lg,
    backgroundColor: `${C.red}14`,
    borderWidth: 1,
    borderColor: `${C.red}38`,
  },
  errorText: { flex: 1, color: C.red, fontSize: T.type.bodySm, lineHeight: 17 },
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
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: T.space.md,
    paddingVertical: 14,
  },
  loadingText: { color: INK.quiet, fontSize: T.type.bodySm },
  emptyCard: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: T.space.section,
    paddingHorizontal: T.space.xxl,
    borderRadius: T.radius.sheetCard,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: T.space.lg,
    shadowColor: '#0f172a',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  emptyIconRing: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: { color: INK.quiet, fontSize: T.type.bodySm, textAlign: 'center', lineHeight: 18 },
  emptyCompactCard: {
    padding: T.space.xl,
    borderRadius: T.radius.card,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: T.space.md,
  },
  emptyCompactText: { color: INK.quiet, fontSize: T.type.bodySm, lineHeight: 17 },
  quotaRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7 },
  quotaTrack: { flex: 1, height: 4.5, borderRadius: 99, backgroundColor: C.line, overflow: 'hidden' },
  quotaFill: { height: 4.5, borderRadius: 99 },
  quotaPctText: { color: INK.quiet, fontSize: T.type.badge, fontWeight: '700', fontVariant: ['tabular-nums'] },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: T.space.xs,
    gap: T.space.md,
  },
  sectionHeaderTitle: { color: INK.quiet, fontSize: T.type.bodySm, fontWeight: '700' },
  actionPill: {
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
  actionPillPrimary: { backgroundColor: C.paper, borderColor: C.paper },
  actionPillText: { color: C.text, fontSize: T.type.bodySm, fontWeight: '600' },
  actionPillPrimaryText: { color: INK.onPaper, fontSize: T.type.bodySm, fontWeight: '600' },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: T.space.xs,
    paddingHorizontal: 7,
    paddingVertical: T.space.xxs,
    borderRadius: T.radius.pill,
    backgroundColor: C.field,
    borderWidth: 1,
    borderColor: C.hairline,
    maxWidth: 136,
  },
  statusPillOnline: {
    backgroundColor: `${ACCENTS.emerald}16`,
    borderColor: `${ACCENTS.emerald}40`,
  },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { color: INK.quiet, fontSize: T.type.badge, fontWeight: '600', flexShrink: 1 },
  statusTextOnline: { color: ACCENTS.emerald },
  sectionCard: {
    padding: T.space.xl,
    borderRadius: T.radius.card,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    gap: 9,
    shadowColor: '#0f172a',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  sectionCardHead: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  sectionCardTitle: { color: C.text, fontSize: T.type.body, fontWeight: '700' },
  kvList: { gap: T.space.sm },
  kvRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: T.space.md,
    paddingTop: T.space.sm,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  kvRowFirst: { paddingTop: 0, borderTopWidth: 0 },
  kvLabel: { color: INK.quiet, fontSize: T.type.caption },
  kvValue: { color: C.text, fontSize: T.type.bodySm, fontWeight: '600', maxWidth: '64%', textAlign: 'right' },
  kvMono: { fontVariant: ['tabular-nums'] },
  disabled: { opacity: 0.45 },
  pressed: { opacity: T.motion.pressOpacity, transform: [{ scale: 0.96 }] },
}));
