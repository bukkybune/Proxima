import { StatusBar } from 'expo-status-bar';
import { useIsFocused } from 'expo-router';
import { useEffect, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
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

import { CutOut } from '@/components/cut-out';
import { Blob, ButtonIcon, RoundIcon, type ButtonIconName, type RoundIconName } from '@/components/drawing';
import { GAP, HAND_LINE, MIN_TAP, colors, corners, fonts } from '@/components/theme';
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

/** Pieces of cut-out paper with a pen line around them. */
const CUT_OUTS = {
  /** Once per screen at most. */
  main: { fill: colors.ink, pen: colors.onion, color: colors.white, height: 64, size: 28 },
  soft: { fill: colors.pink, pen: colors.onion, color: colors.ink, height: 52, size: 23 },
  /** As wide as `main`, for what a list is about. */
  wide: { fill: colors.pink, pen: colors.onion, color: colors.ink, height: 64, size: 26 },
  /** Only the pen line. */
  quiet: { fill: 'none', pen: colors.onion, color: colors.ink, height: 46, size: 21 },
  /** `main`, on onion. */
  bright: { fill: colors.white, pen: colors.pink, color: colors.ink, height: 60, size: 27 },
  /** Small, on onion. */
  brightTag: { fill: colors.white, pen: colors.pink, color: colors.ink, height: 46, size: 21 },
  /** Lies over other things. */
  tag: { fill: colors.white, pen: colors.onion, color: colors.ink, height: 46, size: 23 },
} as const;

type CutOutKind = keyof typeof CUT_OUTS;
/** `small`, `smallSoft` and `white` are plain, next to or on top of something. */
type PlainKind = 'small' | 'smallSoft' | 'white' | 'glass' | 'link' | 'lightLink';

type ButtonProps = {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  kind?: CutOutKind | PlainKind;
  /** Before the title of a cut-out. */
  icon?: ButtonIconName | null;
  /** When several on a screen have the same title. */
  label?: string;
  /** For a link that only has to be there. */
  isSmall?: boolean;
  style?: StyleProp<ViewStyle>;
};

const isCutOut = (kind: CutOutKind | PlainKind): kind is CutOutKind => Object.hasOwn(CUT_OUTS, kind);

export function Button({
  title,
  onPress,
  disabled = false,
  kind = 'soft',
  icon = kind === 'main' ? 'heart' : undefined,
  label,
  isSmall = false,
  style,
}: ButtonProps) {
  const isLink = kind === 'link' || kind === 'lightLink';
  const cutOut = isCutOut(kind) ? CUT_OUTS[kind] : null;
  const pressStyle = usePressStyle(
    [styles.button, styles[kind], cutOut && { minHeight: cutOut.height }, style],
    disabled
  );
  return (
    <Pressable
      accessibilityRole={isLink ? 'link' : 'button'}
      accessibilityLabel={label ?? title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={pressStyle}>
      {cutOut ? <CutOut fill={cutOut.fill} pen={cutOut.pen} height={cutOut.height} /> : null}
      {icon ? (
        <View>
          <ButtonIcon name={icon} />
        </View>
      ) : null}
      <AppText
        style={[
          styles.buttonText,
          (kind === 'small' || kind === 'glass' || kind === 'lightLink') && styles.onInk,
          isLink && styles.linkText,
          isSmall && styles.smallText,
          cutOut && [
            styles.cutOutText,
            { color: cutOut.color, fontSize: cutOut.size, lineHeight: cutOut.size * HAND_LINE },
          ],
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
  /** White, on a light page. On onion only the most important one is. */
  isWhite?: boolean;
  style?: StyleProp<ViewStyle>;
};

export const ROUND_BUTTON = 46;

export function RoundButton({ icon, label, onPress, isWhite = false, style }: RoundButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={usePressStyle(style)}>
      <Blob width={ROUND_BUTTON} color={isWhite ? colors.white : colors.glass}>
        <RoundIcon name={icon} color={isWhite ? colors.ink : colors.white} />
      </Blob>
    </Pressable>
  );
}

export type FieldRef = ComponentRef<typeof TextInput>;

type FieldProps = Omit<TextInputProps, 'style'> & {
  label: string;
  ref?: Ref<FieldRef>;
  /** For a code, with room between its letters. */
  isSpaced?: boolean;
};

/** For what must be read exactly: straight, with plain letters. */
export function Field({ label, ref, isSpaced = false, onFocus, onBlur, ...props }: FieldProps) {
  const [isFocused, setIsFocused] = useState(false);
  return (
    <View style={styles.field}>
      {/* The input carries the same label, so a screen reader would say it twice. */}
      <View aria-hidden>
        <AppText style={styles.label}>{label}</AppText>
      </View>
      <View>
        <CutOut
          fill={colors.white}
          pen={colors.onion}
          penWidth={isFocused ? 3.6 : 1.8}
          width={342}
          height={56}
        />
        <View>
          <TextInput
            ref={ref}
            accessibilityLabel={label}
            selectionColor={colors.onion}
            {...props}
            onFocus={(event) => {
              setIsFocused(true);
              onFocus?.(event);
            }}
            onBlur={(event) => {
              setIsFocused(false);
              onBlur?.(event);
            }}
            style={[styles.input, isSpaced && styles.spaced]}
          />
        </View>
      </View>
    </View>
  );
}

type AnnouncementProps = {
  message: string | null;
  style?: TextProps['style'];
  /** Where there is no gap of a page around it. */
  isInRow?: boolean;
};

/** A message that appears after an action. Read out by TalkBack and VoiceOver. */
export function Announcement({ message, style, isInRow = false }: AnnouncementProps) {
  useEffect(() => {
    // Live regions only exist on Android.
    if (message && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(message);
  }, [message]);

  return (
    <View accessibilityLiveRegion="assertive" style={message || isInRow ? null : styles.silent}>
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
    flexDirection: 'row',
    gap: 9,
    paddingHorizontal: 18,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The pen line goes a little further than the button.
  main: { marginTop: 10, marginHorizontal: 4, marginBottom: 4 },
  soft: { minWidth: 170, marginVertical: 4, marginHorizontal: 4, alignSelf: 'center' },
  wide: { marginVertical: 4, marginHorizontal: 4 },
  quiet: { marginVertical: 4, marginHorizontal: 4, paddingHorizontal: 26, alignSelf: 'flex-start' },
  bright: { marginVertical: 4, marginHorizontal: 4, minWidth: 190, alignSelf: 'center' },
  brightTag: { paddingVertical: 6, marginRight: 4 },
  tag: { paddingVertical: 6 },
  small: { minHeight: 46, backgroundColor: colors.ink, ...corners(14, 11, 15, 12) },
  smallSoft: { minHeight: 46, backgroundColor: colors.pink, ...corners(14, 11, 15, 12) },
  white: { minHeight: 46, backgroundColor: colors.white, ...corners(14, 11, 15, 12) },
  glass: { minHeight: 46, backgroundColor: colors.glass, ...corners(14, 11, 15, 12) },
  link: { minHeight: MIN_TAP },
  lightLink: { minHeight: MIN_TAP },
  buttonText: { fontFamily: fonts.semiBold, textAlign: 'center' },
  cutOutText: { flexShrink: 1, fontFamily: fonts.hand },
  onInk: { color: colors.white },
  smallText: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18, color: colors.inkSoft },
  linkText: { textDecorationLine: 'underline' },
  field: { marginHorizontal: 4, gap: 4 },
  label: { fontFamily: fonts.hand, fontSize: 20, lineHeight: 20 * HAND_LINE },
  input: {
    minHeight: 56,
    paddingHorizontal: 18,
    paddingVertical: 12,
    fontFamily: fonts.regular,
    fontSize: 17,
    color: colors.ink,
  },
  spaced: { fontFamily: fonts.semiBold, fontSize: 24, letterSpacing: 4 },
});
