import { useRouter, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HeaderScene, SHORT_HEADER, Underline } from '@/components/drawing';
import { FIXED_TEXT, GAP, HAND_LINE, colors, fonts, useBoard } from '@/components/theme';
import { RoundButton, StatusBarOn } from '@/components/ui';

/** Goes back, or to `fallback` when this screen was opened directly. */
export function useGoBack(fallback: Href = '/home') {
  const router = useRouter();
  return () => {
    if (router.canGoBack()) router.back();
    else router.replace(fallback);
  };
}

type PageTitleProps = {
  title: string;
  color?: string;
  underline?: string;
  /** The longer pen line. */
  isLong?: boolean;
};

/** Handwriting with a pen line under it. Shrinks to stay on one line. */
const TITLE = 38;

export function PageTitle({
  title,
  color = colors.white,
  underline,
  isLong = title.length > 8,
}: PageTitleProps) {
  const { at } = useBoard();
  return (
    <View>
      <Text
        {...FIXED_TEXT}
        accessibilityRole="header"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
        style={[styles.title, { fontSize: at(TITLE), lineHeight: at(TITLE * HAND_LINE), color }]}>
        {title}
      </Text>
      <View style={{ marginTop: -at(6) }}>
        <Underline isLong={isLong} color={underline} />
      </View>
    </View>
  );
}

type FormPageProps = { title: string; children: ReactNode; fallback?: Href };

/** A screen on the page colour, under a wavy header with a way back. Fits above the keyboard. */
export function FormPage({ title, children, fallback }: FormPageProps) {
  const insets = useSafeAreaInsets();
  const { at } = useBoard();
  const goBack = useGoBack(fallback);
  return (
    <KeyboardAvoidingView style={styles.page} behavior="padding">
      <StatusBarOn background="dark" />
      <ScrollView
        bounces={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom + 24 }}>
        <View style={{ minHeight: insets.top + at(SHORT_HEADER) }}>
          <HeaderScene height={SHORT_HEADER} top={insets.top} />
          <View
            style={[
              styles.header,
              { paddingTop: insets.top + at(20), paddingLeft: insets.left + at(18), gap: at(14) },
            ]}>
            <RoundButton icon="back" label="Back" onPress={goBack} />
            <View style={[styles.fill, { marginTop: -at(5) }]}>
              <PageTitle title={title} />
            </View>
          </View>
        </View>
        <View
          style={[
            styles.content,
            { paddingLeft: insets.left + at(20), paddingRight: insets.right + at(20) },
          ]}>
          {children}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.page },
  fill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'flex-start', paddingRight: 20 },
  title: { fontFamily: fonts.hand },
  content: { paddingTop: GAP, gap: GAP },
});
