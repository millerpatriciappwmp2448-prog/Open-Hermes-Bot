import { forwardRef, useCallback, useEffect, useRef, useState } from 'react';
import {
  Platform,
  TextInput,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';

/**
 * Hook returning uncontrolled-on-iOS props for `<TextInput>` that preserve native
 * UITextField `markedTextRange` during Chinese / CJK Pinyin IME composition on
 * Fabric while still honoring external `value` updates.
 */
export function useImeInputProps({
  value,
  defaultValue,
  onChangeText,
  onEndEditing,
  forwardedRef,
}: {
  value?: string;
  defaultValue?: string;
  onChangeText?: (text: string) => void;
  onEndEditing?: TextInputProps['onEndEditing'];
  forwardedRef?: React.ForwardedRef<TextInputInstance>;
}) {
  const innerRef = useRef<TextInputInstance | null>(null);
  const seed = value ?? defaultValue ?? '';
  const lastNativeTextRef = useRef<string>(seed);
  const initialDefaultRef = useRef<string>(seed);
  const [syncKey, setSyncKey] = useState(0);

  const ref = useCallback(
    (node: TextInputInstance | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === 'function') {
        forwardedRef(node);
      } else if (forwardedRef && typeof forwardedRef === 'object') {
        forwardedRef.current = node;
      }
    },
    [forwardedRef],
  );

  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    if (value === undefined || value === lastNativeTextRef.current) return;
    lastNativeTextRef.current = value;
    initialDefaultRef.current = value;
    try {
      (innerRef.current as unknown as { setNativeProps?: (props: Record<string, unknown>) => void } | null)
        ?.setNativeProps?.({ text: value });
    } catch {
      // Ignore if native view does not accept setNativeProps in tests or detached state.
    }
    setSyncKey(prev => prev + 1);
  }, [value]);

  const handleChangeText = useCallback(
    (next: string) => {
      lastNativeTextRef.current = next;
      onChangeText?.(next);
    },
    [onChangeText],
  );

  const handleEndEditing = useCallback(
    (event: Parameters<NonNullable<TextInputProps['onEndEditing']>>[0]) => {
      const committed = event?.nativeEvent?.text;
      if (typeof committed === 'string' && committed !== lastNativeTextRef.current) {
        lastNativeTextRef.current = committed;
        onChangeText?.(committed);
      }
      onEndEditing?.(event);
    },
    [onChangeText, onEndEditing],
  );

  if (Platform.OS !== 'ios') {
    return {
      ref,
      value,
      defaultValue,
      onChangeText,
      onEndEditing,
    };
  }

  return {
    syncKey,
    ref,
    defaultValue: initialDefaultRef.current,
    onChangeText: handleChangeText,
    onEndEditing: handleEndEditing,
  };
}

/**
 * Uncontrolled-on-iOS TextInput wrapper that preserves native UITextField
 * `markedTextRange` during Chinese / CJK Pinyin IME composition on Fabric,
 * while still supporting controlled `value` updates from outside the input.
 */
export const ImeTextInput = forwardRef<TextInputInstance, TextInputProps>(
  function ImeTextInput(
    { value, defaultValue, onChangeText, onEndEditing, ...rest },
    forwardedRef,
  ) {
    const { syncKey, ...imeProps } = useImeInputProps({
      value,
      defaultValue,
      onChangeText,
      onEndEditing,
      forwardedRef,
    });
    if (syncKey === undefined) {
      return <TextInput {...rest} {...imeProps} />;
    }
    return <TextInput key={syncKey} {...rest} {...imeProps} />;
  },
);
