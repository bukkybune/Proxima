import { useTheme } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useEffect, type ComponentRef, type ReactNode, type Ref } from 'react';
import {
  AccessibilityInfo,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type TextProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ERROR_MESSAGES, type ErrorCode } from '@/types/pairing';

/** Text in the system theme's own colour, so it can be read in light and dark. */
export function AppText({ style, ...props }: TextProps) {
  const { colors } = useTheme();
  return <Text {...props} style={[styles.text, { color: colors.text }, style]} />;
}

/** A route's body. Scrolls, and shrinks above the keyboard. */
export function Screen({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  return (
    <KeyboardAvoidingView
      style={styles.fill}
      behavior="padding"
      keyboardVerticalOffset={headerHeight}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.content,
          {
            paddingBottom: insets.bottom + SPACE,
            paddingLeft: insets.left + SPACE,
            paddingRight: insets.right + SPACE,
          },
        ]}>
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** For the states the root layout draws itself, where there is no header. */
export function FullScreen({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.content,
        styles.centered,
        {
          paddingTop: insets.top + SPACE,
          paddingBottom: insets.bottom + SPACE,
          paddingLeft: insets.left + SPACE,
          paddingRight: insets.right + SPACE,
        },
      ]}>
      {children}
    </ScrollView>
  );
}

export type FieldRef = ComponentRef<typeof TextInput>;

type FieldProps = Omit<TextInputProps, 'style'> & { label: string; ref?: Ref<FieldRef> };

export function Field({ label, ref, ...props }: FieldProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.field}>
      {/* The input carries the same label, so a screen reader would say it twice. */}
      <AppText importantForAccessibility="no">{label}</AppText>
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        {...props}
        style={[styles.input, { color: colors.text, borderColor: colors.text }]}
      />
    </View>
  );
}

type ButtonProps = {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  role?: 'button' | 'link';
};

export function Button({ title, onPress, disabled = false, role = 'button' }: ButtonProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        role === 'button' && { borderWidth: 1, borderColor: colors.text },
        (pressed || disabled) && styles.faded,
      ]}>
      <AppText style={role === 'link' ? styles.link : styles.buttonText}>{title}</AppText>
    </Pressable>
  );
}

/** A message that appears after an action. Read out by TalkBack and VoiceOver. */
export function Announcement({ message }: { message: string | null }) {
  useEffect(() => {
    // Live regions only exist on Android.
    if (message && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(message);
  }, [message]);

  return (
    <View accessibilityLiveRegion="assertive">
      {message ? <AppText accessibilityRole="alert">{message}</AppText> : null}
    </View>
  );
}

export function ErrorText({ code }: { code: ErrorCode | null }) {
  return <Announcement message={code ? ERROR_MESSAGES[code] : null} />;
}

const SPACE = 16;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, paddingTop: SPACE, gap: SPACE },
  centered: { justifyContent: 'center' },
  text: { fontSize: 16 },
  field: { gap: 4 },
  input: { minHeight: 48, borderWidth: 1, paddingHorizontal: 12, fontSize: 16 },
  button: {
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { textAlign: 'center' },
  link: { textAlign: 'center', textDecorationLine: 'underline' },
  faded: { opacity: 0.5 },
});
