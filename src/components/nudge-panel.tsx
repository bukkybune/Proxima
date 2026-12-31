import { useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';

import { RisingEmoji } from '@/components/motion';
import { SettledButton } from '@/components/settled-button';
import { HAND_LINE, colors, corners, fonts, useBoard } from '@/components/theme';
import { AppText, ErrorText, usePressStyle } from '@/components/ui';
import { timeAgo } from '@/lib/dates';
import { useNotifications } from '@/state/notifications';
import { useGotNudges, useSendNudge } from '@/state/nudges';
import { useIsStill } from '@/state/reduce-motion';
import { useAction } from '@/state/use-action';
import { NUDGES, type NudgeKind, type Nudges } from '@/types/nudges';

type NudgePanelProps = { partner: string; pairedAt: string; nudges: Nudges };

/** What they nudged, and the two ways to nudge them. */
export function NudgePanel({ partner, pairedAt, nudges }: NudgePanelProps) {
  const got = useGotNudges(nudges.got);
  const { sent } = nudges;
  const hasNudged = got.length > 0 || Boolean(sent.thinking || sent.did_it);
  return (
    <View style={styles.panel}>
      {got.map(({ kind, sent_at }) => (
        <AppText key={kind} accessibilityLiveRegion="polite" style={styles.got}>
          {`${partner}: ${NUDGES[kind].emoji} ${beforeTime(NUDGES[kind].words)} ${timeAgo(sent_at)}`}
        </AppText>
      ))}
      <AppText accessibilityRole="header" style={styles.title}>
        {`Nudge ${partner}`}
      </AppText>
      <NudgeButtons pairedAt={pairedAt} sent={sent} />
      <NotificationQuestion partner={partner} isDue={hasNudged} />
    </View>
  );
}

/** No comma after a question mark. */
const beforeTime = (words: string) => (words.endsWith('?') ? words : `${words},`);

const KINDS: NudgeKind[] = ['thinking', 'did_it'];
const CORNERS = { thinking: corners(20, 16, 22, 17), did_it: corners(16, 21, 17, 20) };

function NudgeButtons({ pairedAt, sent }: Pick<Nudges, 'sent'> & { pairedAt: string }) {
  const send = useSendNudge(pairedAt);
  const [error, setError] = useState<Awaited<ReturnType<typeof send>>>(null);
  return (
    <>
      <View style={styles.buttons}>
        {KINDS.map((kind) => (
          <NudgeButton
            key={kind}
            kind={kind}
            isSent={sent[kind] !== null}
            onSend={async () => {
              setError(null);
              setError(await send(kind));
            }}
          />
        ))}
      </View>
      <ErrorText code={error} />
    </>
  );
}

type NudgeButtonProps = { kind: NudgeKind; isSent: boolean; onSend: () => Promise<void> };

const WIDTH = 140;
const RISE = { size: 40, bottom: 66 };

/** The emoji rises with the tap. "Sent" waits until that is true. */
function NudgeButton({ kind, isSent, onSend }: NudgeButtonProps) {
  const { at } = useBoard();
  const { fontScale } = useWindowDimensions();
  const isStill = useIsStill();
  const { busy, run } = useAction();
  const [rising, setRising] = useState(false);
  const { emoji, words } = NUDGES[kind];
  const title = isSent ? 'Sent' : words;
  const press = usePressStyle([styles.button, CORNERS[kind], { minHeight: at(64) }]);

  function tap() {
    if (!isStill) setRising(true);
    void run(() => onSend().then(() => null));
  }

  return (
    // With large text they stand under each other.
    <View style={[styles.box, { flexBasis: WIDTH * fontScale }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isSent ? `${words}, sent` : words}
        accessibilityState={{ disabled: isSent || busy }}
        accessibilityLiveRegion="polite"
        disabled={isSent || busy}
        onPress={tap}
        style={press}>
        <AppText style={styles.words}>{`${emoji} ${title}`}</AppText>
      </Pressable>
      {rising && !isStill ? (
        <View style={[styles.rising, { bottom: at(RISE.bottom) }]}>
          <RisingEmoji emoji={emoji} size={at(RISE.size)} onDone={() => setRising(false)} />
        </View>
      ) : null}
    </View>
  );
}

type NotificationQuestionProps = { partner: string; isDue: boolean };

/** Once for each person on this phone, when they know what a nudge is. */
function NotificationQuestion({ partner, isDue }: NotificationQuestionProps) {
  const { isReady, isOn, hasAnswered, store } = useNotifications();
  const { error, run } = useAction();
  if (!isReady) return null;
  if (!isDue || isOn || hasAnswered) return <ErrorText code={error} />;
  return (
    <View style={styles.question}>
      <AppText style={styles.ask}>
        {`Get a notification when ${partner} nudges you?`}
      </AppText>
      <View style={styles.answers}>
        {/* They come where another button was a moment ago. */}
        <SettledButton kind="small" title="Turn on" onPress={() => void run(store.turnOn)} />
        <SettledButton kind="white" title="Not now" onPress={store.decline} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 12 },
  got: { fontFamily: fonts.hand, fontSize: 21, lineHeight: 21 * HAND_LINE },
  title: { fontFamily: fonts.hand, fontSize: 26, lineHeight: 32 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  box: { flexGrow: 1, flexShrink: 1 },
  button: {
    paddingHorizontal: 8,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.pink,
  },
  words: { fontFamily: fonts.semiBold, textAlign: 'center' },
  rising: { position: 'absolute', left: 0, right: 0, alignItems: 'center', pointerEvents: 'none' },
  question: { gap: 8 },
  ask: { fontFamily: fonts.hand, fontSize: 21, lineHeight: 21 * HAND_LINE },
  answers: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
});
