import type { ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';

import { HAND_LINE, colors, corners, fonts } from '@/components/theme';
import { canRestart, updateAndRestart } from '@/lib/updates';

// What is left when a screen or a provider broke. So nothing here is drawn, measured or asked for:
// only plain boxes and text, which hold up when the fonts are missing too.

/** Breaking again after this long is another story. */
const AGAIN_MS = 5 * 60_000;
let lastAt = -Infinity;

/** Whether this is not the first time in a while. */
const wasJustHere = () => Math.abs(Date.now() - lastAt) < AGAIN_MS;

/** Never says what broke: that is for nobody who sees this. */
export function CrashPage({ retry }: ErrorBoundaryProps) {
  const [isAgain] = useState(wasJustHere);
  const [isBusy, setIsBusy] = useState(false);
  const canUpdate = isAgain && canRestart();
  useEffect(() => {
    // Not while drawing: React draws something broken twice before it gives up.
    lastAt = Date.now();
    SplashScreen.hide();
  }, []);

  function restart() {
    setIsBusy(true);
    void updateAndRestart().then((isOnItsWay) => {
      if (!isOnItsWay) setIsBusy(false);
    });
  }

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <Text accessibilityRole="alert" style={styles.title}>
        Something went wrong here.
      </Text>
      {canUpdate ? (
        <Text style={styles.line}>It happened again. A newer version may help.</Text>
      ) : null}
      {canUpdate ? (
        <PlainButton
          title={isBusy ? 'One moment' : 'Update and start again'}
          isMain
          disabled={isBusy}
          onPress={restart}
        />
      ) : null}
      <PlainButton
        title="Try again"
        isMain={!canUpdate}
        disabled={isBusy}
        onPress={() => void retry()}
      />
    </ScrollView>
  );
}

type PlainButtonProps = { title: string; isMain: boolean; disabled: boolean; onPress: () => void };

function PlainButton({ title, isMain, disabled, onPress }: PlainButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, isMain && styles.main, disabled && styles.disabled]}>
      <Text style={[styles.buttonText, isMain && styles.onInk]}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  // In the middle, and with the largest text it scrolls.
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 28,
    gap: 16,
  },
  title: {
    textAlign: 'center',
    fontFamily: fonts.hand,
    fontSize: 30,
    lineHeight: 30 * HAND_LINE,
    color: colors.ink,
  },
  line: {
    textAlign: 'center',
    fontFamily: fonts.regular,
    fontSize: 16,
    lineHeight: 22,
    color: colors.inkSoft,
  },
  button: {
    minHeight: 52,
    minWidth: 190,
    paddingHorizontal: 24,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.pink,
    ...corners(18, 14, 19, 15),
  },
  main: { backgroundColor: colors.ink },
  disabled: { opacity: 0.5 },
  buttonText: {
    textAlign: 'center',
    fontFamily: fonts.hand,
    fontSize: 24,
    lineHeight: 24 * HAND_LINE,
    color: colors.ink,
  },
  onInk: { color: colors.white },
});
