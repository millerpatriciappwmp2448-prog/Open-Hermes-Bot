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
    paddingTop: 16,
    paddingHorizontal: 8,
    paddingBottom: 6,
    color: INK.label,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  card: {
    overflow: 'hidden',
    borderRadius: 18,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.border,
    shadowColor: '#0f172a',
    shadowOpacity: 0.045,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
  },
  row: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 15,
  },
  rowPressed: { backgroundColor: C.field },
  line: { borderTopWidth: 1, borderTopColor: C.hairline },
  rowCopy: { flex: 1 },
  rowName: { color: C.text, fontSize: 14, fontWeight: '500' },
  rowMeta: { marginTop: 2, color: INK.quiet, fontSize: 11.5, lineHeight: 16 },
  rowValue: { color: INK.quiet, fontSize: 12.5 },

  button: {
    minHeight: 46,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADIUS.pill,
    backgroundColor: C.paper,
    shadowColor: '#0f172a',
    shadowOpacity: 0.06,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  buttonPressed: { opacity: 0.86, transform: [{ scale: 0.985 }] },
  buttonDanger: { backgroundColor: C.cardRaised, borderWidth: 1, borderColor: C.border, shadowOpacity: 0 },
  buttonQuiet: { backgroundColor: C.field, borderWidth: 1, borderColor: C.hairline, shadowOpacity: 0 },
  buttonText: { color: INK.onPaper, fontSize: 14.5, fontWeight: '600' },

  hint: { marginTop: 8, paddingHorizontal: 6, color: INK.quiet, fontSize: 11.5, lineHeight: 17 },

  confirm: { paddingTop: T.space.xxl, paddingHorizontal: T.space.xxl, paddingBottom: T.space.xxxl },
  confirmTitle: { color: C.text, fontSize: 16, fontWeight: '600', letterSpacing: -0.3 },
  confirmMessage: { marginTop: T.space.sm, color: INK.quiet, fontSize: 11, lineHeight: 16 },
  confirmError: { marginTop: T.space.md, color: C.red, fontSize: 11, lineHeight: 16 },
  confirmButtons: { marginTop: T.space.xxl },

  segmented: { flexDirection: 'row', gap: 3, padding: 3, borderRadius: 12, backgroundColor: C.field },
  segment: { flex: 1, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
  segmentOn: {
    backgroundColor: C.cardRaised,
    shadowColor: '#0f172a',
    shadowOpacity: 0.06,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  segmentText: { color: INK.quiet, fontSize: 12.5, fontWeight: '600' },
  segmentTextOn: { color: C.text },

  field: { marginTop: 12 },
  fieldLabel: { color: INK.quiet, fontSize: 11.5, fontWeight: '600', marginBottom: 6 },
  fieldValue: {
    minHeight: 45,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 13,
    backgroundColor: C.field,
    color: C.text,
    fontSize: 14,
  },
}));
