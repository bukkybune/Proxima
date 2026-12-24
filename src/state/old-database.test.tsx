import { renderRouter, screen } from 'expo-router/testing-library';

import {
  callsTo,
  fakeSession,
  ok,
  resetFakes,
  supabase,
  unpaired,
} from '@/test/fake-supabase';
import { advance, press, settle } from '@/test/helpers';
import { ERROR_MESSAGES } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

it('says so when the database is too old, and goes on by itself once it is not', async () => {
  resetFakes({ session: fakeSession() });
  supabase.rpc.mockImplementation(async () => ok({ ...unpaired(), level: 3 }));
  await renderRouter('./src/app');
  await settle();
  expect(screen.getByText(ERROR_MESSAGES.update_database)).toBeTruthy();
  expect(screen.getByLabelText('Sign out')).toBeTruthy();
  await press('Try again');
  expect(callsTo('get_my_status')).toBe(2);
  expect(screen.getByText(ERROR_MESSAGES.update_database)).toBeTruthy();
  expect(supabase.auth.signOut).not.toHaveBeenCalled();
  supabase.rpc.mockImplementation(async () => ok(unpaired()));
  await advance(15_000);
  expect(screen).toHavePathname('/home');
});
