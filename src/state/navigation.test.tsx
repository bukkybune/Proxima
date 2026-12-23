import { AuthRetryableFetchError } from '@supabase/supabase-js';
import { act, renderRouter, screen, testRouter } from 'expo-router/testing-library';
import { AccessibilityInfo } from 'react-native';

import {
  callsTo,
  emitAppState,
  emitAuth,
  failed,
  fakeSession,
  ok,
  paired,
  pending,
  refused,
  resetFakes,
  setConfigured,
  supabase,
  unpaired,
  type RpcReply,
} from '@/test/fake-supabase';
import { advance, press, settle } from '@/test/helpers';
import { ERROR_MESSAGES } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const open = async (initialUrl = '/') => {
  await renderRouter('./src/app', { initialUrl });
  await settle();
};

beforeEach(() => resetFakes());

it('shows only the setup message when not configured', async () => {
  setConfigured(false);
  await open();
  expect(screen.getByText('Add your Supabase details to .env, then restart.')).toBeTruthy();
  expect(supabase.auth.getSession).not.toHaveBeenCalled();
});

it('shows Loading until the saved session is read', async () => {
  supabase.auth.getSession.mockReturnValue(pending().promise);
  await open();
  expect(screen.getByText('Loading')).toBeTruthy();
});

it('shows Loading until the first status arrives', async () => {
  resetFakes({ session: fakeSession() });
  const reply = pending<RpcReply>();
  supabase.rpc.mockReturnValue(reply.promise);
  await open();
  expect(screen.getByText('Loading')).toBeTruthy();
  await act(async () => reply.resolve(ok(unpaired())));
  expect(screen).toHavePathname('/home');
});

describe('when the first load fails', () => {
  beforeEach(() => {
    resetFakes({ session: fakeSession() });
    supabase.rpc.mockResolvedValue(failed(0));
  });

  it('can try again', async () => {
    await open();
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    supabase.rpc.mockResolvedValue(ok(paired()));
    await press('Try again');
    expect(screen).toHavePathname('/home');
  });

  it('can sign out', async () => {
    await open();
    await press('Sign out');
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(screen).toHavePathname('/home');
    expect(screen.getByText('Hi there')).toBeTruthy();
  });
});

it('keeps someone signed in when their session cannot be renewed offline', async () => {
  supabase.auth.getSession.mockResolvedValueOnce({
    data: { session: null },
    error: new AuthRetryableFetchError('offline', 0),
  });
  await open();
  expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
  await act(async () => emitAuth('TOKEN_REFRESHED', fakeSession()));
  expect(screen).toHavePathname('/home');
});

it('tries the saved session again by itself, and keeps the message until it works', async () => {
  const offline = { data: { session: null }, error: new AuthRetryableFetchError('offline', 0) };
  supabase.auth.getSession.mockResolvedValue(offline);
  await open();
  await advance(10_000);
  expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
  supabase.auth.getSession.mockResolvedValue({ data: { session: fakeSession() }, error: null });
  await advance(5_000);
  expect(screen).toHavePathname('/home');
});

const EVERYONES = [
  '/home',
  '/goals',
  '/memories',
  '/notes',
  '/picture/me',
  '/mood',
  '/new-picture',
];
const GUESTS_ONLY = ['/sign-up', '/sign-in', '/check-email?email=ada@example.com'];
const SOLO_ONLY = ['/pair', '/enter-code'];

describe.each([
  ['a guest', null, [...EVERYONES, ...GUESTS_ONLY], [...SOLO_ONLY, '/settings', '/picture/them']],
  [
    'someone solo',
    unpaired(),
    [...EVERYONES, ...SOLO_ONLY, '/settings'],
    [...GUESTS_ONLY, '/picture/them'],
  ],
  [
    'someone paired',
    paired(),
    [...EVERYONES, '/settings', '/picture/them'],
    [...GUESTS_ONLY, ...SOLO_ONLY],
  ],
])('%s', (_who, status, allowed, sentHome) => {
  beforeEach(() => {
    resetFakes({ session: status ? fakeSession() : null });
    if (status) supabase.rpc.mockResolvedValue(ok(status));
  });

  it('lands on /home, without a code or a sign-in first', async () => {
    await open();
    expect(screen).toHavePathname('/home');
    expect(testRouter.canGoBack()).toBe(false);
  });

  it.each(allowed)('may open %s', async (url) => {
    await open(url);
    expect(screen).toHavePathname(url.split('?')[0]);
  });

  it.each(sentHome)('is sent from %s to /home', async (url) => {
    await open(url);
    expect(screen).toHavePathname('/home');
  });
});

describe('signing in as a guest', () => {
  const signIn = async (session = fakeSession()) => {
    await act(async () => emitAuth('SIGNED_IN', session));
    await settle();
  };

  it('goes on to /pair when solo, with Home behind it', async () => {
    await open();
    await press('Invite');
    expect(screen).toHavePathname('/sign-up');
    await signIn();
    expect(screen).toHavePathname('/pair');
    await press('Back');
    expect(screen).toHavePathname('/home');
    expect(testRouter.canGoBack()).toBe(false);
  });

  it('goes on to /pair from a screen on top of another', async () => {
    await open();
    await press('Invite');
    await press('I already have an account');
    await press('Create an account');
    await signIn();
    expect(screen).toHavePathname('/pair');
    await press('Back');
    expect(screen).toHavePathname('/home');
  });

  it('goes on to /enter-code after "I have a code", with Home behind it', async () => {
    await open();
    await press('Invite');
    await press('I have a code');
    expect(
      screen.getByText('Create your account first, then enter the code.')
    ).toBeTruthy();
    await press('I already have an account');
    await signIn();
    expect(screen).toHavePathname('/enter-code');
    await press('Back');
    expect(screen).toHavePathname('/home');
  });

  it('goes to /home when paired', async () => {
    await open('/sign-in');
    supabase.rpc.mockResolvedValue(ok(paired()));
    await signIn();
    expect(screen).toHavePathname('/home');
    expect(screen.getByLabelText('You and Tolu')).toBeTruthy();
  });

  it('forgets "I have a code" after signing out', async () => {
    await open('/sign-up');
    await press('I have a code');
    await signIn();
    await testRouter.push('/settings');
    await press('Sign out');
    expect(screen).toHavePathname('/home');
    await press('Invite');
    await signIn(fakeSession('user-b'));
    expect(screen).toHavePathname('/pair');
  });
});

it('moves through every state without a tap', async () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
  resetFakes({ session: fakeSession() });
  await open();
  await press('Invite');
  await press('I have a code');
  expect(screen).toHavePathname('/enter-code');

  supabase.rpc.mockResolvedValue(ok(paired()));
  await act(async () => emitAppState('background'));
  await act(async () => emitAppState('active'));
  await settle();
  expect(screen).toHavePathname('/home');
  expect(announce).toHaveBeenCalledWith("You're paired with Tolu.", { queue: true });
  await testRouter.push('/picture/them');

  supabase.rpc.mockResolvedValue(ok(unpaired()));
  await act(async () => emitAppState('background'));
  await act(async () => emitAppState('active'));
  await settle();
  expect(screen).toHavePathname('/home');
  expect(announce).toHaveBeenCalledTimes(1);

  await testRouter.push('/settings');
  await act(async () => emitAuth('SIGNED_OUT', null));
  await settle();
  expect(screen).toHavePathname('/home');
  expect(screen.getByText('Hi there')).toBeTruthy();
});

it('keeps the last status when a later refresh fails', async () => {
  resetFakes({ session: fakeSession() });
  supabase.rpc.mockResolvedValue(ok(paired()));
  await open();
  supabase.rpc.mockResolvedValue(failed(0));
  await act(async () => emitAppState('background'));
  await act(async () => emitAppState('active'));
  expect(callsTo('get_my_status')).toBe(2);
  expect(screen.getByLabelText('You and Tolu')).toBeTruthy();
});

it('clears the status, and ignores a late answer, when the user changes', async () => {
  resetFakes({ session: fakeSession('user-a') });
  supabase.rpc.mockResolvedValueOnce(ok(paired()));
  await open();
  const late = pending<RpcReply>();
  const fresh = pending<RpcReply>();
  supabase.rpc.mockReturnValueOnce(late.promise).mockReturnValueOnce(fresh.promise);
  await act(async () => emitAppState('background'));
  await act(async () => emitAppState('active'));

  await act(async () => emitAuth('SIGNED_IN', fakeSession('user-b')));
  expect(screen.getByText('Loading')).toBeTruthy();
  expect(screen.queryByText(/Tolu/)).toBeNull();
  await act(async () => late.resolve(refused('not_signed_in')));
  expect(supabase.auth.signOut).not.toHaveBeenCalled();
  await act(async () => fresh.resolve(ok(unpaired())));
  expect(screen).toHavePathname('/home');
  expect(screen.queryByText(/Tolu/)).toBeNull();
});

it('signs out and says why when the server no longer knows the user', async () => {
  resetFakes({ session: fakeSession() });
  supabase.rpc.mockResolvedValue(refused('not_signed_in'));
  await open();
  expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(screen).toHavePathname('/sign-in');
  expect(screen.getByText(ERROR_MESSAGES.not_signed_in)).toBeTruthy();
  await press('Back');
  expect(screen).toHavePathname('/home');
});
