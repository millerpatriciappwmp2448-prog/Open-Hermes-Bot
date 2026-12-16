import { t, useTranslation } from "../i18n";
import type { ReactNode } from 'react';
import {
  Pressable,
  Text,
  View,
  type KeyboardTypeOptions,
} from 'react-native';
import { ChevronIcon, CloseIcon } from './Icons';
import { ImeTextInput } from './ImeTextInput';
import { RADIUS, SPACE, themedStyles } from '../theme';

/** The head of a sheet: what it is, what it says, and the way out. */
export function SheetHeader({
  title,
  sub,
  onClose,
  back,
}: {
  title: string;
  sub?: string;
  onClose: () => void;
  back?: () => void;
}) {
  const { styles, INK } = useStyles();
  useTranslation();
  return (
    <View style={styles.head}>
      <View style={styles.headCopy}>
        <Text style={styles.headTitle}>{title}</Text>
        {sub ? <Text style={styles.headSub}>{sub}</Text> : null}
      </View>
      <Pressable style={styles.close} onPress={back ?? onClose} accessibilityLabel={back ? t("返回") : t("关闭")}>
        {back ? (
          <View style={{ transform: [{ rotate: '180deg' }] }}>
            <ChevronIcon size={14} color={INK.quiet} />
          </View>
        ) : (
          <CloseIcon />
        )}
      </Pressable>
    </View>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  const { styles } = useStyles();
  return <Text style={styles.section}>{children}</Text>;
}

export function Card({ children }: { children: ReactNode }) {
  const { styles } = useStyles();
  return <View style={styles.card}>{children}</View>;
}

type RowProps = {
  name: string;
  meta?: string;
  value?: string;
  valueColor?: string;
  onPress?: () => void;
  right?: ReactNode;
  line?: boolean;
  chevron?: boolean;
};

/** One line of a card: a name, an optional value, the way forward. */
export function Row({
  name,
  meta,
  value,
  valueColor,
  onPress,
  right,
  line,
  chevron = true,
}: RowProps) {
  const { styles } = useStyles();
  return (
    <Pressable
      style={({ pressed }) => [styles.row, line && styles.line, pressed && onPress && styles.rowPressed]}
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
    >
      <View style={styles.rowCopy}>
        <Text style={styles.rowName}>{name}</Text>
        {meta ? <Text style={styles.rowMeta}>{meta}</Text> : null}
      </View>
      {value ? <Text style={[styles.rowValue, valueColor ? { color: valueColor } : null]}>{value}</Text> : null}
      {right}
      {onPress && chevron ? <ChevronIcon size={12} /> : null}
    </Pressable>
  );
}

export function PrimaryButton({
  label,
  onPress,
  tone = 'paper',
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  tone?: 'paper' | 'danger' | 'quiet';
  disabled?: boolean;
}) {
  const { styles, C } = useStyles();
  return (
    <Pressable
      style={({ pressed }) => [
        styles.button,
        tone === 'danger' && styles.buttonDanger,
        tone === 'quiet' && styles.buttonQuiet,
        pressed && !disabled && styles.buttonPressed,
        disabled && { opacity: 0.45 },
      ]}
      onPress={onPress}
      disabled={disabled}
      accessibilityState={{ disabled }}
      accessibilityRole="button"
    >
      <Text
        style={[
          styles.buttonText,
          tone === 'danger' && { color: C.red },
          tone === 'quiet' && { color: C.text },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  const { styles } = useStyles();
  return <Text style={styles.hint}>{children}</Text>;
}

/**
 * A confirmation, drawn in the sheet that asks it. The app never hands a
 * question to the system: the same card answers on the phone and in the
 * browser, and the answer is the press.
 */
export function ConfirmBlock({
  title,
  message,
  confirmLabel,
  onCancel,
  onConfirm,
  busy = false,
  error,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
  busy?: boolean;
  error?: string;
}) {
  const { styles } = useStyles();
  useTranslation();
  return (
    <View style={styles.confirm}>
      <Text style={styles.confirmTitle}>{title}</Text>
      <Text style={styles.confirmMessage}>{message}</Text>
      {error ? <Text accessibilityRole="alert" style={styles.confirmError}>{error}</Text> : null}
      <View style={styles.confirmButtons}>
        <PrimaryButton label={busy ? t('正在处理…') : confirmLabel} tone="danger" disabled={busy} onPress={onConfirm} />
        <View style={{ height: 8 }} />
        <PrimaryButton label={t("取消")} tone="quiet" disabled={busy} onPress={onCancel} />
      </View>
    </View>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  const { styles } = useStyles();
  return (
    <View style={styles.segmented}>
      {options.map((option) => {
        const on = option.id === value;
        return (
          <Pressable
            key={option.id}
            style={[styles.segment, on && styles.segmentOn]}
            onPress={() => onChange(option.id)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
          >
            <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({
  label,
  value,
  onChange,
  placeholder,
  keyboard,
  secure,
  editable = true,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  keyboard?: KeyboardTypeOptions;
  secure?: boolean;
  editable?: boolean;
}) {
  const { styles, INK, scheme } = useStyles();
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <ImeTextInput keyboardAppearance={scheme}
        accessibilityLabel={label}
        editable={editable}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={INK.quiet}
        keyboardType={keyboard}
        secureTextEntry={secure}
        style={styles.fieldValue}
        autoCorrect={false}
        autoCapitalize="none"
      />
    </View>
  );
}

const useStyles = themedStyles(({ C, INK, T }) => ({
  head: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: T.space.xl,
    paddingTop: T.space.xl,
    paddingHorizontal: T.space.xxl,
  },
  headCopy: { flex: 1 },
  headTitle: { color: C.text, fontSize: 17, fontWeight: '600', letterSpacing: -0.3 },
  headSub: { marginTop: 3, color: INK.quiet, fontSize: 11, lineHeight: 15 },
  close: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: T.space.xxxl,
    backgroundColor: C.field2,
  },

  section: {
    paddingTop: T.space.lg,
    paddingHorizontal: 5,
    paddingBottom: 3,
    color: INK.label,
    fontSize: 8,
    fontWeight: '600',
    letterSpacing: 1.04,
    textTransform: 'uppercase',
  },
  card: {
    overflow: 'hidden',
    borderRadius: T.radius.sheetCard,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    shadowColor: '#0f172a',
    shadowOpacity: 0.03,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  row: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingVertical: 9,
    paddingHorizontal: 13,
  },
  rowPressed: { backgroundColor: C.field },
  line: { borderTopWidth: 1, borderTopColor: C.hairline },
  rowCopy: { flex: 1 },
  rowName: { color: C.text, fontSize: T.type.body, fontWeight: '500' },
  rowMeta: { marginTop: 1, color: INK.quiet, fontSize: T.type.badge },
  rowValue: { color: INK.quiet, fontSize: T.type.caption },

  button: {
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADIUS.pill,
    backgroundColor: C.paper,
  },
  buttonPressed: { opacity: 0.86, transform: [{ scale: 0.985 }] },
  buttonDanger: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  buttonQuiet: { backgroundColor: C.field },
  buttonText: { color: INK.onPaper, fontSize: 14, fontWeight: '600' },

  hint: { marginTop: 7, color: INK.quiet, fontSize: T.type.badge, lineHeight: 14 },

  confirm: { paddingTop: T.space.xxl, paddingHorizontal: T.space.xxl, paddingBottom: T.space.xxxl },
  confirmTitle: { color: C.text, fontSize: 16, fontWeight: '600', letterSpacing: -0.3 },
  confirmMessage: { marginTop: T.space.sm, color: INK.quiet, fontSize: 11, lineHeight: 16 },
  confirmError: { marginTop: T.space.md, color: C.red, fontSize: 11, lineHeight: 16 },
  confirmButtons: { marginTop: T.space.xxl },

  segmented: { flexDirection: 'row', gap: SPACE.xxs, padding: SPACE.xxs, borderRadius: 9, backgroundColor: C.field },
  segment: { flex: 1, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 7 },
  segmentOn: { backgroundColor: C.field2 },
  segmentText: { color: INK.quiet, fontSize: T.type.bodySm, fontWeight: '500' },
  segmentTextOn: { color: C.text },

  field: { marginTop: T.space.lg },
  fieldLabel: { color: INK.quiet, fontSize: T.type.badge, fontWeight: '600', marginBottom: T.space.xs },
  fieldValue: {
    minHeight: 44,
    paddingHorizontal: T.space.xl,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: T.radius.lg,
    backgroundColor: C.field,
    color: C.text,
    fontSize: 14,
  },
}));
