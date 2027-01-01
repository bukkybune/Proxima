import { useRouter } from 'expo-router';
import { useCallback, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HomeScene, PanelEdge, TitleHeart } from '@/components/drawing';
import { BothUp, CountdownSlip, Distance, WidgetWhisper } from '@/components/home-extras';
import { Heart, heartHeight } from '@/components/heart';
import { HomeGoals, PanelRow } from '@/components/home-goals';
import { MoodBadge, QuickMoods, sayMood, sayPicture } from '@/components/mood';
import { QuestionRow } from '@/components/question-row';
import { NudgeSign } from '@/components/nudge-sign';
import { Beat, FlowingPath, FlyingEmoji } from '@/components/motion';
import {
  BOARD_WIDTH,
  FIXED_TEXT,
  HAND_LINE,
  MIN_TAP,
  colors,
  fonts,
  useBoard,
  useTextSize,
} from '@/components/theme';
import { Button, ErrorText, RoundButton, StatusBarOn, usePressStyle } from '@/components/ui';
import { slipOf } from '@/lib/countdown';
import { isSameEmoji, lengthOf } from '@/lib/text';
import { useCelebration, useHomeExtras } from '@/state/home-extras';
import { usePassingError } from '@/state/message';
import { useFreshStatus, usePairingStatus } from '@/state/pairing-status';
import { useIsStill } from '@/state/reduce-motion';
import { useSession } from '@/state/session';
import { useSharing, type ShownMood } from '@/state/sharing';
import { useToday } from '@/state/today';
import { useWidgetOffer } from '@/state/widget-offer';

/** Where the light panel starts on the board. */
const PANEL_TOP = 602;
const HEART = 216;
const BADGE = 48;
const PARTNER_WIDTH = 128;
/** The empty heart has no picture to stay clear of. */
const NOBODY_WIDTH = 150;
const LONG_WORDS = 24;
/** More letters than this run into the doodles. */
const ROOM_FOR_WORDS = 14;

export default function Home() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { at } = useBoard();
  const { session, setGoal } = useSession();
  const { status, isOld } = usePairingStatus();
  const { me, them, setMood } = useSharing();
  useFreshStatus();
  const isStill = useIsStill();
  const textSize = useTextSize();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [error, setError] = usePassingError();
  const [flight, setFlight] = useState<{ emoji: string; count: number } | null>(null);
  const taps = useRef(0);

  const { home, whisper } = useHomeExtras();
  const isWidgetOffered = useWidgetOffer();
  const slip = slipOf(home, useToday());
  const isCountdownToday = slip?.page === '/countdown' && slip.words.isToday;
  const isCelebrating = useCelebration(isCountdownToday ? (home?.countdown?.day ?? null) : null);
  const km = home?.distance_km ?? null;
  // Three lines of their own words reach the distance, and with large text the whisper too.
  const hasTwoLines = km !== null || (whisper === 'distance' && textSize > 1);

  const isGuest = session.phase !== 'signedIn';
  const partner = status?.pair?.partner.display_name ?? null;
  const land = useCallback(() => setFlight(null), []);

  const { top } = insets;
  /** Everything drawn on the board sits below the status bar. */
  const place = (left: number, y: number) =>
    ({ position: 'absolute', left: at(left), top: top + at(y) }) as const;

  const isCrowded = (mood: ShownMood | null) =>
    lengthOf(mood?.words ?? '') * textSize > ROOM_FOR_WORDS;

  async function choose(emoji: string) {
    if (me.mood && isSameEmoji(me.mood.emoji, emoji)) return;
    taps.current += 1;
    const tap = taps.current;
    setError(null);
    if (partner && !isStill) setFlight({ emoji, count: tap });
    const failure = await setMood(emoji, me.mood?.words ?? null);
    // Only the last tap still matters.
    if (tap === taps.current) setError(failure);
  }

  const pressStyle = usePressStyle(null);
  const wordsPressStyle = usePressStyle([place(256, 106), styles.mine, { width: at(122) }]);

  const openMood = () => router.navigate('/mood');

  return (
    <View style={styles.fill}>
      <StatusBarOn background="dark" />
      <ScrollView
        ref={scroll}
        bounces={false}
        contentContainerStyle={styles.scroll}
        // Only grows when there is no spare room, and then the message is behind the bar.
        onContentSizeChange={() => {
          if (error) scroll.current?.scrollToEnd({ animated: !isStill });
        }}>
        <View style={{ height: top + at(PANEL_TOP) }}>
          <HomeScene
            top={top}
            isCrowdedMine={isCrowded(me.mood)}
            isCrowdedTheirs={isCrowded(them.mood)}
            hasCountdown={slip !== null || whisper === 'countdown'}
            hasWidgetWhisper={isWidgetOffered}
          />
          <View style={place(22, 14)}>
            <Title
              me={status?.me.display_name ?? null}
              partner={partner}
              maxWidth={at(isGuest ? 230 : 292)}
            />
          </View>
          {isGuest ? (
            <Button
              kind="glass"
              title="Sign in"
              onPress={() => {
                setGoal(null);
                router.navigate('/sign-in');
              }}
              style={{ position: 'absolute', right: at(18), top: top + at(20) }}
            />
          ) : (
            <RoundButton
              icon="gear"
              label="Settings"
              onPress={() => router.navigate('/settings')}
              style={{ position: 'absolute', right: at(18), top: top + at(20) }}
            />
          )}

          <View aria-hidden style={[place(0, 0), styles.untouchable]}>
            <Svg width={at(BOARD_WIDTH)} height={at(300)} viewBox={`0 0 ${BOARD_WIDTH} 300`}>
              <FlowingPath
                d="M250 206C268 204 279 213 287 224C297 238 306 250 303 274"
                fill="none"
                stroke={colors.white}
                strokeWidth={3}
                strokeLinecap="round"
              />
            </Svg>
          </View>

          <View style={[place(18, 96), { transform: [{ rotate: '-5deg' }] }]}>
            <Beat>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={sayPicture('Your', me, 'Add a picture')}
                onPress={() => router.navigate(me.picture ? '/picture/me' : '/new-picture')}
                style={pressStyle}>
                <Heart
                  width={at(HEART)}
                  uri={me.picture?.uri}
                  text={me.picture ? undefined : 'Add a picture'}
                />
              </Pressable>
            </Beat>
          </View>

          <View style={[place(152, 290), { transform: [{ rotate: '4deg' }] }]}>
            <Beat late>
              {partner ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={sayPicture(`${partner}'s`, them)}
                  onPress={() => router.navigate('/picture/them')}
                  style={pressStyle}>
                  <Heart
                    width={at(HEART)}
                    uri={them.picture?.uri}
                    text={them.picture ? undefined : 'No picture yet'}
                  />
                </Pressable>
              ) : (
                <Heart isDashed width={at(HEART)} />
              )}
            </Beat>
          </View>
          {partner ? null : (
            <View
              style={[
                place(152, 290),
                styles.invite,
                { width: at(HEART), height: heartHeight(at(HEART)), paddingBottom: at(22) },
              ]}>
              <Button
                kind="white"
                title="Invite"
                onPress={() => {
                  if (isGuest) setGoal('pair');
                  router.navigate(isGuest ? '/sign-up' : '/pair');
                }}
                style={styles.inviteButton}
              />
            </View>
          )}

          {/* The words next to the heart are the same button, so this one is not read out. */}
          <Pressable aria-hidden focusable={false} onPress={openMood} style={place(12, 86)}>
            <MoodBadge mood={me.mood} size={at(BADGE)} />
          </Pressable>
          <View aria-hidden style={[place(332, 276), styles.untouchable]}>
            <MoodBadge mood={them.mood} size={at(BADGE)} />
          </View>

          <NudgeSign partner={partner} nudge={status?.pair?.nudges.got[0] ?? null} top={top} />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={sayMood('You', me.mood)}
            accessibilityHint="Change your mood"
            onPress={openMood}
            style={wordsPressStyle}>
            <Person name="You" words={me.mood?.words ?? null} lines={hasTwoLines ? 2 : 3} />
          </Pressable>
          <View accessible style={[place(22, 397), { width: at(partner ? PARTNER_WIDTH : NOBODY_WIDTH) }]}>
            <Person
              name={partner ?? 'Your person'}
              words={partner ? (them.mood?.words ?? null) : 'whenever you like'}
              lines={4}
            />
          </View>

          {home?.both_up && !isOld ? <BothUp top={top} /> : null}
          <Distance km={km} isWhisper={whisper === 'distance'} top={top} />
          <CountdownSlip
            slip={slip}
            isWhisper={whisper === 'countdown'}
            isCelebrating={isCelebrating}
            top={top}
          />
          {isWidgetOffered ? <WidgetWhisper top={top} /> : null}

          <View style={[place(18, 534), { right: at(18) }]}>
            <QuickMoods
              chosen={me.mood?.emoji ?? null}
              onChoose={(emoji) => void choose(emoji)}
              onOther={() => router.navigate({ pathname: '/mood', params: { choose: '1' } })}
            />
          </View>
          {flight && !isStill ? (
            <FlyingEmoji
              key={flight.count}
              emoji={flight.emoji}
              scale={at(1)}
              top={top}
              onDone={land}
            />
          ) : null}
        </View>

        <PanelEdge />
        <View style={[styles.panel, { paddingHorizontal: at(20), paddingTop: at(12) }]}>
          <HomeGoals onError={setError}>
            <QuestionRow>
              <PanelRow title="How are you?" line="Any emoji and a few words">
                <Button kind="small" title="Write" onPress={openMood} />
              </PanelRow>
            </QuestionRow>
          </HomeGoals>
          <ErrorText code={error} />
        </View>
      </ScrollView>
    </View>
  );
}

type TitleProps = { me: string | null; partner: string | null; maxWidth: number };

function Title({ me, partner, maxWidth }: TitleProps) {
  const { at } = useBoard();
  const style = [styles.title, { fontSize: at(36), lineHeight: at(36 * HAND_LINE) }];
  if (!partner) {
    return (
      <Text
        {...FIXED_TEXT}
        accessibilityRole="header"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
        style={[style, { maxWidth }]}>
        {me ? `Hi ${me}` : 'Hi there'}
      </Text>
    );
  }
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={`You and ${partner}`}
      style={[styles.titleRow, { maxWidth, gap: at(9) }]}>
      <Text {...FIXED_TEXT} style={[style, styles.keepsSize]}>
        You
      </Text>
      <View style={styles.keepsSize}>
        <TitleHeart size={at(27)} />
      </View>
      <Text
        {...FIXED_TEXT}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
        style={[style, styles.shrinks]}>
        {partner}
      </Text>
    </View>
  );
}

type PersonProps = { name: string; words: string | null; lines: number };

function Person({ name, words, lines }: PersonProps) {
  const { at } = useBoard();
  // Three lines at full size would run into the dashed line.
  const isLong = words !== null && lengthOf(words) > LONG_WORDS;
  const size = isLong ? 17 : 21;
  return (
    <>
      <Text
        {...FIXED_TEXT}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
        style={[styles.name, { fontSize: at(21), lineHeight: at(27) }]}>
        {name}
      </Text>
      {words ? (
        <Text
          maxFontSizeMultiplier={isLong ? 1.1 : FIXED_TEXT.maxFontSizeMultiplier}
          numberOfLines={lines}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          style={[styles.words, { fontSize: at(size), lineHeight: at(size * HAND_LINE) }]}>
          {words}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scroll: { flexGrow: 1, backgroundColor: colors.onion },
  untouchable: { pointerEvents: 'none' },
  invite: { alignItems: 'center', justifyContent: 'center', pointerEvents: 'box-none' },
  inviteButton: { minWidth: 92 },
  mine: { minHeight: MIN_TAP },
  panel: { flexGrow: 1, paddingBottom: 6, gap: 12, backgroundColor: colors.page },
  title: { fontFamily: fonts.hand, color: colors.white },
  titleRow: { flexDirection: 'row', alignItems: 'center' },
  keepsSize: { flexShrink: 0 },
  shrinks: { flexShrink: 1 },
  name: { fontFamily: fonts.bold, color: colors.white },
  words: { fontFamily: fonts.hand, color: colors.white },
});
