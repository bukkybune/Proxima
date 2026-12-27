import { act, cleanup, fireEvent, screen } from 'expo-router/testing-library';
import * as Location from 'expo-location';
import { Alert } from 'react-native';

import { dayOf } from '@/lib/dates';

import {
  advance,
  appClient,
  codeOnScreen,
  openApp,
  otherPhone,
  press,
  server,
  settle,
  signUpOnScreen,
  startServer,
  type,
} from './harness';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

beforeAll(startServer, 60_000);
afterEach(async () => {
  server.intercept = null;
  await cleanup();
  await appClient().auth.signOut({ scope: 'local' });
});
afterAll(() => server.db.close());

const confirm = async (name: string) => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  alert.mockClear();
  await press(name);
  await act(async () => alert.mock.calls[0][2]?.[1].onPress?.());
  await settle();
};
const inDays = (days: number) => dayOf(Date.now() + days * 86_400_000);

/** A zone where it is noon or so by the server's clock, whenever this runs. */
function zoneAtNoon(): string {
  const ahead = 12 - new Date().getUTCHours();
  return ahead === 0 ? 'UTC' : `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`;
}

it('shows how far, till when and both up, and keeps where to itself', async () => {
  const tolu = otherPhone();
  await tolu.signUp('Tolu', 'tolu@example.com');
  await openApp();
  await signUpOnScreen('Ada', 'ada@example.com');
  await press('Create a code');
  await tolu.redeemInvite(codeOnScreen());

  /** What this phone is told. */
  let heard = '';
  server.intercept = async (path, init) => {
    const reply = await server.answer(path, init);
    heard += await reply.clone().text();
    return reply;
  };
  await advance(3_000);
  // The app said where its clock is by itself.
  const zones = await server.db.query<{ time_zone: string }>(
    'select time_zone from public.pair_members where time_zone is not null'
  );
  expect(zones.rows).toEqual([{ time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone }]);

  // Tolu is in Lagos. Ada uses her location, which is Nashville here.
  await tolu.savePlace(6.4541, 3.3947);
  await press('how far?');
  jest
    .mocked(Location.getForegroundPermissionsAsync)
    .mockResolvedValue({ granted: true } as Location.LocationPermissionResponse);
  await press('Use my location');
  expect(screen.getByText('Using your location while the app is open.')).toBeTruthy();
  await press('Back');
  expect(screen.getByLabelText(/^You are \d,\d+ miles apart$/)).toBeTruthy();
  const stored = await server.db.query('select north, east from public.pair_members order by north');
  expect(stored.rows).toEqual([
    { north: 129, east: 68 },
    { north: 723, east: -1736 },
  ]);

  await press('count the days?');
  await type('till', "Tolu's birthday");
  await fireEvent.press(screen.getAllByText(String(Number(inDays(0).slice(8)))).at(-1)!);
  await settle();
  await press('Save');
  expect(screen.getByLabelText("Today, Tolu's birthday")).toBeTruthy();

  // Tolu changes it while Ada has it open.
  await press("Today, Tolu's birthday");
  // The database's clock stands still here unless the test's does not.
  await advance(1_000);
  await tolu.saveCountdown('the trip', inDays(12));
  await type('till', 'my trip');
  await press('Save');
  expect(screen.getByLabelText('till').props.value).toBe('the trip');
  await press('Back');
  expect(screen.getByLabelText('12 days till the trip')).toBeTruthy();

  await server.db.query('update public.pair_members set time_zone = $1', [zoneAtNoon()]);
  server.intercept = null;
  await advance(15_000);
  expect(screen.getByLabelText("You're both up")).toBeTruthy();
  await tolu.setMood('😴', null);
  await advance(15_000);
  expect(screen.queryByLabelText("You're both up")).toBeNull();

  expect(heard).not.toMatch(/6\.45|3\.39|"(north|east|latitude|longitude)"/);

  // Without a place the distance is gone for both.
  await fireEvent.press(screen.getByLabelText(/miles apart$/));
  await settle();
  await confirm('Remove my place');
  await press('Back');
  expect(screen.queryByLabelText(/apart$/)).toBeNull();
  const theirs = await tolu.getMyStatus();
  expect(theirs).toMatchObject({ data: { pair: { home: { has_place: true, distance_km: null } } } });

  await tolu.unpair();
  await advance(16_000);
  expect(screen.queryByLabelText(/the trip|how far|both up/)).toBeNull();
  const left = await server.db.query('select 1 from public.countdowns union all select 1 from public.pair_members');
  expect(left.rows).toEqual([]);
});

it('takes a new countdown on the morning after, though the database still has the old one', async () => {
  // Past midnight on this phone, while it is still the day before somewhere.
  const now = new Date(Date.now() + 86_400_000);
  now.setUTCHours(6, 30, 0, 0);
  jest.setSystemTime(now);
  const tolu = otherPhone();
  await tolu.signUp('Tolu', 'tolu-2@example.com');
  await openApp();
  await signUpOnScreen('Ada', 'ada-2@example.com');
  await press('Create a code');
  await tolu.redeemInvite(codeOnScreen());
  await tolu.saveCountdown('the trip', inDays(-1));
  await advance(3_000);
  const status = await tolu.getMyStatus();
  expect(status).toMatchObject({ data: { pair: { home: { countdown: { words: 'the trip' } } } } });
  expect(screen.queryByLabelText(/the trip/)).toBeNull();
  await press('Settings');
  await press('Countdown');
  expect(screen.getByLabelText('till').props.value).toBe('');
  await type('till', 'the next one');
  await fireEvent.press(screen.getAllByText(String(Number(inDays(0).slice(8)))).at(-1)!);
  await settle();
  await press('Save');
  await press('Back');
  expect(screen.getByLabelText('Today, the next one')).toBeTruthy();
});
