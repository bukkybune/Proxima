import { Alert, StyleSheet, View } from 'react-native';

import { Answers } from '@/components/answers';
import { PartTitle } from '@/components/goals-page';
import { FormPage, useGoBack } from '@/components/page';
import { PaperField, PaperWords } from '@/components/paper';
import { AppText, Button, ErrorText } from '@/components/ui';
import { isBlank } from '@/lib/text';
import { useHomeExtras } from '@/state/home-extras';
import { usePairingStatus } from '@/state/pairing-status';
import { useQuestions } from '@/state/questions';
import { useAction } from '@/state/use-action';
import type { Question } from '@/types/more';
import type { PairingStatus } from '@/types/pairing';

export default function QuestionPage() {
  const { status } = usePairingStatus();
  const pair = status?.pair;
  // Another pair has its own questions.
  return pair ? <Questions key={pair.paired_at} pair={pair} /> : null;
}

function Questions({ pair }: { pair: NonNullable<PairingStatus['pair']> }) {
  const goBack = useGoBack();
  const { store } = useHomeExtras();
  const { page, drafts, loadError, load, write, send, takeBack } = useQuestions(pair.paired_at);
  const partner = pair.partner.display_name;
  const skip = (day: string) => () => {
    store.skipQuestion(day);
    goBack();
  };
  const card = { partner, write, send, takeBack };
  return (
    <FormPage title="Question of the day">
      {page ? (
        <>
          <Card
            key={page.today.day}
            {...card}
            question={page.today}
            draft={drafts[page.today.day] ?? ''}
            skipWords="Not today"
            onSkip={skip(page.today.day)}
          />
          {page.yesterday ? (
            <View style={styles.yesterday}>
              <PartTitle text="Yesterday" />
              <Card
                key={page.yesterday.day}
                {...card}
                question={page.yesterday}
                draft={drafts[page.yesterday.day] ?? ''}
                skipWords="Skip this one"
                onSkip={skip(page.yesterday.day)}
              />
            </View>
          ) : null}
        </>
      ) : null}
      {loadError ? (
        <>
          <ErrorText code={loadError} />
          <Button title="Try again" onPress={() => void load()} />
        </>
      ) : null}
    </FormPage>
  );
}

type CardProps = Pick<ReturnType<typeof useQuestions>, 'write' | 'send' | 'takeBack'> & {
  question: Question;
  draft: string;
  partner: string;
  skipWords: string;
  onSkip: () => void;
};

/** One question: its field, or what both have said. */
function Card({ question, draft, partner, write, send, takeBack, skipWords, onSkip }: CardProps) {
  const { busy, error, run } = useAction();
  const { day, words, mine, theirs, they_answered: theyAnswered } = question;

  function askToTakeBack(id: string) {
    Alert.alert(
      'Take back your answer?',
      "It goes away for both of you, and you can't answer this one again.",
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Take back', style: 'destructive', onPress: () => void run(() => takeBack(id)) },
      ]
    );
  }

  if (mine) {
    const said = [{ name: 'You', words: mine.words }];
    return (
      <View style={styles.card}>
        <PaperWords words={words}>
          <Answers all={theirs ? [...said, { name: partner, words: theirs.words }] : said} />
        </PaperWords>
        {theirs ? null : (
          <AppText accessibilityLiveRegion="polite" style={styles.line}>
            {`${partner} hasn't answered yet.`}
          </AppText>
        )}
        <ErrorText code={error} />
        {mine.words === null ? null : (
          <Button
            kind="link"
            isSmall
            title="Take back"
            disabled={busy}
            onPress={() => askToTakeBack(mine.id)}
          />
        )}
      </View>
    );
  }
  return (
    <View style={styles.card}>
      <PaperWords words={words} />
      {theyAnswered ? <AppText style={styles.line}>{`${partner} has answered.`}</AppText> : null}
      <PaperField label="your answer" value={draft} onChangeText={(text) => write(day, text)} />
      <ErrorText code={error} />
      {isBlank(draft) ? null : (
        <Button kind="main" title="Send" disabled={busy} onPress={() => void run(() => send(day))} />
      )}
      <Button kind="link" isSmall title={skipWords} onPress={onSkip} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10 },
  yesterday: { paddingTop: 14, gap: 4 },
  line: { textAlign: 'center' },
});
