import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PageTitle } from '@/components/page';
import { colors, fonts, useBoard } from '@/components/theme';
import { AppText, StatusBarOn } from '@/components/ui';

type ComingPageProps = {
  title: string;
  line: string;
  /** Where the line starts, on the board. */
  lineTop: number;
  background: string;
  titleColor: string;
  lineColor: string;
  underline?: string;
  isLong?: boolean;
  /** `top` is the room for the status bar. */
  renderScene: (top: number) => ReactNode;
};

/** A tab that says it is not here yet, on its approved background. */
export function ComingPage(props: ComingPageProps) {
  const { title, line, lineTop, background, titleColor, lineColor, renderScene } = props;
  const { top } = useSafeAreaInsets();
  const { at } = useBoard();
  return (
    <View style={[styles.fill, { backgroundColor: background }]}>
      <StatusBarOn background={titleColor === colors.white ? 'dark' : 'light'} />
      {renderScene(top)}
      <ScrollView
        bounces={false}
        contentContainerStyle={{
          paddingTop: top + at(15),
          paddingHorizontal: at(22),
          paddingBottom: 24,
        }}>
        <View style={{ minHeight: at(lineTop - 15) }}>
          <PageTitle title={title} color={titleColor} underline={props.underline} isLong={props.isLong} />
        </View>
        <AppText style={[styles.line, { color: lineColor }]}>{line}</AppText>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  line: { fontFamily: fonts.hand, fontSize: 24, lineHeight: 33 },
});
