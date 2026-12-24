import { StatusBar } from 'expo-status-bar';
import { useIsFocused } from 'expo-router';
import { useEffect, type ComponentRef, type ReactNode, type Ref } from 'react';
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type PressableStateCallbackType,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Blob, RoundIcon, type RoundIconName } from '@/components/drawing';
import { FIXED_TEXT, GAP, MIN_TAP, colors, corners, fonts } from '@/components/theme';
import { useIsStill } from '@/state/reduce-motion';
import { ERROR_MESSAGES, type ErrorCode } from '@/types/pairing';

export function AppText({ style, ...props }: TextProps) {
  return <Text {...props} style={[styles.text, style]} />;
}

/** The clock and battery, readable on whatever the showing screen has behind them. */
export function StatusBarOn({ background }: { background: 'dark' | 'light' }) {
  const isFocused = useIsFocused();
  return isFocused ? <StatusBar style={background === 'dark' ? 'light' : 'dark'} /> : null;
}

/** For the states the root layout draws itself, before there is any screen. */
export function FullScreen({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={[
        styles.fullScreen,
        {
          paddingTop: insets.top + SPACE,
          paddingBottom: insets.bottom + SPACE,
          paddingLeft: insets.left + SPACE,
          paddingRight: insets.right + SPACE,
        },
      ]}>
      <StatusBar style="dark" />
      {children}
    </ScrollView>
  );
}

/** Shrinks under the finger. With motion reduced it fades instead. */
export function usePressStyle(style: StyleProp<ViewStyle>, disabled = false) {
  const isStill = useIsStill();
  return ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [
    style,
    pressed && (isStill ? styles.pressedStill : styles.pressed),
    disabled && styles.disabled,
  ];
}

type ButtonProps = {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  /** `main` once per screen at most. `small` and `white` sit next to or on top of something. */
  kind?: 'main' | 'soft' | 'small' | 'smallSoft' | 'white' | 'glass' | 'link';
  /** Before the title. */
  icon?: RoundIconName;
  /** When several on a screen have the same title. */
  label?: string;
  style?: StyleProp<ViewStyle>;
};

export function Button({ title, onPress, disabled = false, kind = 'soft', icon, label, style }: ButtonProps) {
  const isLink = kind === 'link';
  const pressStyle = usePressStyle([styles.button, styles[kind], icon && styles.withIcon, style], disabled);
  return (
    <Pressable
      accessibilityRole={isLink ? 'link' : 'button'}
      accessibilityLabel={label ?? title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={pressStyle}>
      {icon ? <RoundIcon name={icon} /> : null}
      <AppText
        style={[
          styles.buttonText,
          (kind === 'main' || kind === 'small' || kind === 'glass') && styles.onInk,
          kind === 'main' && styles.mainText,
          isLink && styles.linkText,
        ]}>
        {title}
      </AppText>
    </Pressable>
  );
}

type RoundButtonProps = {
  icon: RoundIconName;
  label: string;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
};

export const ROUND_BUTTON = 46;

export function RoundButton({ icon, label, onPress, style }: RoundButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={usePressStyle(style)}>
      <Blob width={ROUND_BUTTON} color={icon === 'plus' ? colors.white : colors.glass}>
        <RoundIcon name={icon} />
      </Blob>
    </Pressable>
  );
}

export type FieldRef = ComponentRef<typeof TextInput>;

type FieldProps = Omit<TextInputProps, 'style'> & {
  label: string;
  ref?: Ref<FieldRef>;
  isEmoji?: boolean;
};

export function Field({ label, ref, isEmoji = false, ...props }: FieldProps) {
  return (
    <View style={styles.field}>
      {/* The input carries the same label, so a screen reader would say it twice. */}
      <View aria-hidden>
        <AppText style={styles.label}>{label}</AppText>
      </View>
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        selectionColor={colors.onion}
        maxFontSizeMultiplier={isEmoji ? FIXED_TEXT.maxFontSizeMultiplier : undefined}
        {...props}
        style={[styles.input, isEmoji && styles.emojiInput]}
      />
    </View>
  );
}

type AnnouncementProps = { message: string | null; style?: TextProps['style'] };

/** A message that appears after an action. Read out by TalkBack and VoiceOver. */
export function Announcement({ message, style }: AnnouncementProps) {
  useEffect(() => {
    // Live regions only exist on Android.
    if (message && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(message);
  }, [message]);

  return (
    <View accessibilityLiveRegion="assertive" style={message ? null : styles.silent}>
      {message ? (
        <AppText accessibilityRole="alert" style={[styles.message, style]}>
          {message}
        </AppText>
      ) : null}
    </View>
  );
}

export function ErrorText({ code }: { code: ErrorCode | null }) {
  return <Announcement message={code ? ERROR_MESSAGES[code] : null} />;
}

const SPACE = 20;

const styles = StyleSheet.create({
  page: { backgroundColor: colors.page },
  fullScreen: { flexGrow: 1, justifyContent: 'center', gap: GAP },
  text: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 22, color: colors.ink },
  // Always there, because Android only reads changes. Empty, it takes up no room.
  silent: { marginTop: -GAP },
  message: { fontFamily: fonts.semiBold },
  pressed: { transform: [{ scale: 0.92 }] },
  pressedStill: { opacity: 0.7 },
  disabled: { opacity: 0.5 },
  button: {
    minHeight: 58,
    paddingHorizontal: 18,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    ...corners(19, 16, 21, 17),
  },
  withIcon: { flexDirection: 'row', gap: 4 },
  main: { backgroundColor: colors.ink },
  soft: { backgroundColor: colors.pink },
  small: { minHeight: 46, backgroundColor: colors.ink, ...corners(14, 11, 15, 12) },
  smallSoft: { minHeight: 46, backgroundColor: colors.pink, ...corners(14, 11, 15, 12) },
  white: { minHeight: 46, backgroundColor: colors.white, ...corners(14, 11, 15, 12) },
  glass: { minHeight: 46, backgroundColor: colors.glass, ...corners(14, 11, 15, 12) },
  link: { minHeight: MIN_TAP },
  buttonText: { fontFamily: fonts.semiBold, textAlign: 'center' },
  mainText: { fontSize: 17 },
  onInk: { color: colors.white },
  linkText: { textDecorationLine: 'underline' },
  field: { gap: 6 },
  label: { fontFamily: fonts.semiBold },
  input: {
    minHeight: 52,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1.5,
    borderColor: colors.onion,
    backgroundColor: colors.white,
    fontFamily: fonts.regular,
    fontSize: 17,
    color: colors.ink,
    ...corners(14, 11, 15, 12),
  },
  emojiInput: {
    alignSelf: 'flex-start',
    width: 84,
    minHeight: 60,
    paddingVertical: 6,
    // Emoji are not in Figtree, and Android cuts them off in a tight line.
    fontFamily: undefined,
    fontSize: 30,
    lineHeight: 40,
    textAlign: 'center',
  },
});
