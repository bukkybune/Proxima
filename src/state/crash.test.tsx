import * as Updates from 'expo-updates';
import { renderRouter, screen } from 'expo-router/testing-library';

import { fakeSession, ok, paired, resetFakes, supabase } from '@/test/fake-supabase';
import { advance, press, settle } from '@/test/helpers';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));
let mockIsExpoGo = false;
jest.mock('expo', () => ({ ...jest.requireActual('expo'), isRunningInExpoGo: () => mockIsExpoGo }));
jest.mock('expo-updates', () => ({
  isEnabled: true,
  checkForUpdateAsync: jest.fn(),
  fetchUpdateAsync: jest.fn(),
  reloadAsync: jest.fn(),
}));

/** What breaks when it is drawn: a screen, a provider, or nothing. */
let mockBroken: 'screen' | 'provider' | null = null;
const SECRET = 'undefined is not an object (evaluating status.pair)';
const mockBreak = (what: typeof mockBroken) => {
  if (mockBroken === what) throw new TypeError(SECRET);
};
jest.mock('@/components/home-goals', () => {
  const actual = jest.requireActual('@/components/home-goals');
  return {
    ...actual,
    HomeGoals: (props: object) => {
      mockBreak('screen');
      return actual.HomeGoals(props);
    },
  };
});
jest.mock('@/state/home-extras', () => {
  const actual = jest.requireActual('@/state/home-extras');
  return {
    ...actual,
    HomeExtrasProvider: (props: object) => {
      mockBreak('provider');
      return actual.HomeExtrasProvider(props);
    },
  };
});

const updates = jest.mocked(Updates);
const UPDATE = 'Update and start again';
const title = () => screen.queryByText('Something went wrong here.');

beforeEach(async () => {
  jest.useFakeTimers({ now: Date.now() + 3_600_000 });
  jest.spyOn(console, 'error').mockImplementation(() => {});
  resetFakes({ session: fakeSession() });
  supabase.rpc.mockImplementation(async () => ok(paired()));
  mockIsExpoGo = false;
  updates.checkForUpdateAsync.mockReset().mockResolvedValue({ isAvailable: false } as never);
  updates.fetchUpdateAsync.mockReset().mockResolvedValue({} as never);
  updates.reloadAsync.mockReset().mockResolvedValue();
});
afterEach(() => jest.restoreAllMocks());

async function open() {
  await renderRouter('./src/app', { initialUrl: '/home' });
  await settle();
}
/** Broken, tried again, and broken again. */
async function breakTwice() {
  mockBroken = 'provider';
  await open();
  await press('Try again');
}

it.each(['screen', 'provider'] as const)(
  'says so in a few words when a %s breaks, and opens again after a tap',
  async (what) => {
    mockBroken = what;
    await open();
    expect(title()).toBeTruthy();
    expect(JSON.stringify(screen.toJSON())).not.toMatch(/undefined|TypeError|evaluating/);
    expect(screen.queryByLabelText(UPDATE)).toBeNull();
    mockBroken = null;
    await press('Try again');
    await settle();
    expect(title()).toBeNull();
    expect(screen.getByLabelText('You and Tolu')).toBeTruthy();
  }
);

it('looks for a newer version when it breaks again, and starts with that', async () => {
  updates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true } as never);
  await breakTwice();
  expect(screen.getByText('It happened again. A newer version may help.')).toBeTruthy();
  expect(updates.checkForUpdateAsync).not.toHaveBeenCalled();
  await press(UPDATE);
  expect(updates.fetchUpdateAsync).toHaveBeenCalledTimes(1);
  expect(updates.reloadAsync).toHaveBeenCalledTimes(1);
});

it.each([
  ['there is none', () => {}],
  ['there is no internet', () => updates.checkForUpdateAsync.mockRejectedValue(new Error('x'))],
  ['the answer never comes', () => updates.checkForUpdateAsync.mockReturnValue(new Promise(() => {}))],
])('starts again all the same when %s', async (_name, change) => {
  change();
  await breakTwice();
  await press(UPDATE);
  await advance(16_000);
  expect(updates.fetchUpdateAsync).not.toHaveBeenCalled();
  expect(updates.reloadAsync).toHaveBeenCalledTimes(1);
});

it('can be tried again when even that fails', async () => {
  updates.reloadAsync.mockRejectedValue(new Error('no'));
  await breakTwice();
  await press(UPDATE);
  expect(screen.getByLabelText(UPDATE).props.accessibilityState.disabled).toBe(false);
  mockBroken = null;
  await press('Try again');
  await settle();
  expect(title()).toBeNull();
});

it('only tries again in Expo Go', async () => {
  mockIsExpoGo = true;
  await breakTwice();
  expect(title()).toBeTruthy();
  expect(screen.queryByLabelText(UPDATE)).toBeNull();
  expect(screen.getByLabelText('Try again')).toBeTruthy();
});
