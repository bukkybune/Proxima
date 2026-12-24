import { act, renderRouter, screen } from 'expo-router/testing-library';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import {
  fakeSession,
  goalOf,
  goals,
  goalsRpc,
  ok,
  okGoals,
  paired,
  resetFakes,
  sideOf,
  supabase,
  todoOf,
} from '@/test/fake-supabase';
import { advance, press, settle, skipSignIn } from '@/test/helpers';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

let change: (isStill: boolean) => void;

type GoalsAnswer = Parameters<typeof goalsRpc.mockImplementation>[0];

async function open(isStill: boolean, url = '/', answerGoals?: GoalsAnswer) {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(isStill);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((name, listener) => {
    if (name === 'reduceMotionChanged') change = listener as typeof change;
    return { remove: jest.fn() } as unknown as ReturnType<typeof AccessibilityInfo.addEventListener>;
  });
  resetFakes({ session: fakeSession() });
  if (answerGoals) goalsRpc.mockImplementation(answerGoals);
  supabase.rpc.mockImplementation(async (name) => {
    const status = paired();
    const emoji = name === 'set_mood' ? '🔥' : '😊';
    status.me.mood = { emoji, words: null, set_at: '2026-12-23T16:00:00+00:00' };
    return ok(status);
  });
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
  await skipSignIn(url);
}

/** How many parts with this test id are animated right now. */
const moving = (testID: string) =>
  screen
    .queryAllByTestId(testID, { includeHiddenElements: true })
    .filter((node) => 'animationName' in (StyleSheet.flatten(node.props.style) ?? {})).length;

it('beats, flies, pops and wiggles', async () => {
  const repeat = jest.spyOn(Reanimated, 'withRepeat');
  await open(false);
  expect(moving('beat')).toBe(2);
  expect(repeat).toHaveBeenCalled();
  expect(moving('pop')).toBe(0);
  await press('On it');
  expect(moving('pop')).toBe(1);
  expect(screen.getByTestId('fly', { includeHiddenElements: true })).toBeTruthy();
  await advance(1_100);
  expect(screen.queryByTestId('fly', { includeHiddenElements: true })).toBeNull();
});

it('is still when motion is reduced, and the badge just changes', async () => {
  const repeat = jest.spyOn(Reanimated, 'withRepeat').mockClear();
  await open(true);
  await press('On it');
  expect(moving('beat') + moving('pop') + moving('wiggle')).toBe(0);
  expect(repeat).not.toHaveBeenCalled();
  expect(screen.queryByTestId('fly', { includeHiddenElements: true })).toBeNull();
  expect(screen.getAllByText('🔥', { includeHiddenElements: true })).toHaveLength(2);
});

it('follows the setting while the app is open', async () => {
  await open(false);
  await act(async () => change(true));
  expect(moving('beat')).toBe(0);
  await act(async () => change(false));
  expect(moving('beat')).toBe(2);
});

it('stops the endless ones on a screen that is covered', async () => {
  await open(false);
  await press('Write');
  expect(moving('beat')).toBe(0);
});

it.each([
  ['drifts along the trail and pops the heart that was just checked off', false],
  ['keeps the trail still when motion is reduced', true],
])('%s', async (_name, isStill) => {
  const repeat = jest.spyOn(Reanimated, 'withRepeat').mockClear();
  await open(isStill, '/goals/goal?id=goal-Read-more', async (name) => {
    const state = name === 'move_todo' ? 'done' : 'open';
    return okGoals(
      goals({ mine: sideOf(goalOf('Read more', [todoOf('10 pages', { shared: false, state })])) })
    );
  });
  expect(
    screen.getAllByTestId(isStill ? 'still-flow' : 'flow', { includeHiddenElements: true })
  ).toHaveLength(1);
  expect(repeat.mock.calls.length > 0).toBe(!isStill);
  expect(moving('pop')).toBe(0);
  await press('Done: 10 pages');
  expect(moving('pop')).toBe(isStill ? 0 : 1);
  expect(screen.getByText('The week is yours')).toBeTruthy();
});
