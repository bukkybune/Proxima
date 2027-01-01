import { StyleSheet, Text } from 'react-native';

import { FIXED_TEXT, colors, fonts } from '@/components/theme';
import { formatSeen } from '@/lib/dates';
import { usePairingStatus } from '@/state/pairing-status';
import { useToday } from '@/state/today';

/** Above the bottom bar, for as long as what is on the page may not be true any more. */
export function OldLine() {
  const { isOld, statusAt } = usePairingStatus();
  // After midnight "3:40 PM" would be about the wrong day.
  const today = useToday();
  if (!isOld || statusAt === null) return null;
  return (
    <Text
      {...FIXED_TEXT}
      accessibilityLiveRegion="polite"
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.7}
      style={styles.line}>
      {`No internet. This is from ${formatSeen(statusAt, today)}.`}
    </Text>
  );
}

const styles = StyleSheet.create({
  line: {
    paddingHorizontal: 20,
    paddingTop: 7,
    paddingBottom: 3,
    textAlign: 'center',
    fontFamily: fonts.hand,
    fontSize: 19,
    lineHeight: 24,
    color: colors.ink,
    backgroundColor: colors.page,
  },
});
