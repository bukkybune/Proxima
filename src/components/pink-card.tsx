import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { SettledButton } from '@/components/settled-button';
import { colors, corners, fonts, useBoard } from '@/components/theme';
import { AppText, Button } from '@/components/ui';
import { dayWords } from '@/lib/goal-words';
import type { Suggestion } from '@/types/goals';

type PinkCardProps = { line: string; words: string; day?: string | null; children: ReactNode };

/** One thing to answer or to do next. */
export function PinkCard({ line, words, day, children }: PinkCardProps) {
  const { at } = useBoard();
  return (
    <View style={[styles.card, { marginHorizontal: at(20) }]}>
      <View accessible style={styles.words}>
        <AppText style={styles.line}>{line}</AppText>
        <AppText style={styles.title}>{words}</AppText>
        {day ? <AppText style={styles.line}>{day}</AppText> : null}
      </View>
      <View style={styles.buttons}>{children}</View>
    </View>
  );
}

type SuggestionCardProps = {
  partner: string;
  suggestion: Suggestion;
  /** Named where it is not clear from the page. */
  goalTitle?: string;
  isBusy: boolean;
  onAnswer: (add: boolean) => void;
};

export function SuggestionCard({
  partner,
  suggestion: { id, words, day },
  goalTitle,
  isBusy,
  onAnswer,
}: SuggestionCardProps) {
  return (
    <PinkCard
      line={`${partner} suggested${goalTitle ? ` for ${goalTitle}` : ''}`}
      words={words}
      day={dayWords(day)}>
      {/* The next suggestion comes in the same place, where a second tap would answer it. */}
      <SettledButton
        key={`add ${id}`}
        kind="small"
        title="Add"
        label={`Add: ${words}`}
        disabled={isBusy}
        onPress={() => onAnswer(true)}
        style={styles.button}
      />
      <SettledButton
        key={`no ${id}`}
        kind="white"
        title="No"
        label={`No: ${words}`}
        disabled={isBusy}
        onPress={() => onAnswer(false)}
        style={styles.button}
      />
    </PinkCard>
  );
}

/** The way to suggest something, on the other person's side. */
export function IdeaCard({ partner, onPress }: { partner: string; onPress: () => void }) {
  return (
    <PinkCard line={`Got an idea for ${partner}?`} words="Suggest a to-do">
      <Button kind="small" title="Suggest" onPress={onPress} style={styles.button} />
    </PinkCard>
  );
}

const styles = StyleSheet.create({
  card: {
    paddingTop: 11,
    paddingRight: 14,
    paddingBottom: 12,
    paddingLeft: 16,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.pink,
    ...corners(22, 18, 24, 19),
  },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 150 },
  line: { fontFamily: fonts.hand, fontSize: 17, lineHeight: 22 },
  title: { fontFamily: fonts.bold, lineHeight: 20 },
  buttons: { flexDirection: 'row', gap: 8 },
  button: { minHeight: 44, paddingHorizontal: 16 },
});
