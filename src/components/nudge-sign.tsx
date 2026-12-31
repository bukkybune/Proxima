import { useRouter } from 'expo-router';
import { Pressable } from 'react-native';

import { Blob } from '@/components/drawing';
import { Emoji } from '@/components/mood';
import { PopOnChange } from '@/components/motion';
import { MIN_TAP, colors, useBoard } from '@/components/theme';
import { usePressStyle } from '@/components/ui';
import { NUDGES, type NudgeKind, type Nudges } from '@/types/nudges';

const SIZE = 44;
const PLACE = { left: 322, top: 420 };

const SAID: Record<NudgeKind, string> = {
  thinking: 'is thinking of you',
  did_it: 'asks, did you do it?',
};

type NudgeSignProps = { partner: string | null; nudge: Nudges['got'][number] | null; top: number };

/** On the lower edge of their heart, until this person looks. */
export function NudgeSign({ partner, nudge, top }: NudgeSignProps) {
  const router = useRouter();
  const { at } = useBoard();
  // Room for the finger around it on a small phone, with the drawing in its place.
  const extra = Math.max(0, (MIN_TAP - at(SIZE)) / 2);
  const press = usePressStyle({ padding: extra });
  return (
    <PopOnChange
      value={nudge && `${nudge.kind} ${nudge.sent_at}`}
      style={{
        position: 'absolute',
        left: at(PLACE.left) - extra,
        top: top + at(PLACE.top) - extra,
      }}>
      {nudge ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${partner} ${SAID[nudge.kind]}`}
          onPress={() => router.navigate('/picture/them')}
          style={press}>
          <Blob width={at(SIZE)} color={colors.white}>
            <Emoji emoji={NUDGES[nudge.kind].emoji} size={at(SIZE * 0.5625)} />
          </Blob>
        </Pressable>
      ) : null}
    </PopOnChange>
  );
}
