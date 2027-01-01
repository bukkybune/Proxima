import { AuthRetryableFetchError } from '@supabase/supabase-js';
import { act, renderRouter, screen, testRouter } from 'expo-router/testing-library';
import * as SplashScreen from 'expo-splash-screen';
import { AccessibilityInfo, BackHandler } from 'react-native';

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
import { advance, press, settle, skipSignIn, type } from '@/test/helpers';
import { ERROR_MESSAGES } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn(async () => true),
  hide: jest.fn(),
}));

const launch = async (initialUrl = '/') => {
  await renderRouter('./src/app', { initialUrl });
  await settle();
};
const open = async (initialUrl = '/') => {
  await launch(initialUrl);
  await skipSignIn(initialUrl);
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
    expect(screen).toHavePathname('/sign-in');
    expect(screen.queryByRole('alert')).toBeNull();
    await press('Continue as guest');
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
const GUESTS_ONLY = [
  '/sign-up',
  '/sign-in',
  '/check-email?email=ada@example.com',
  '/forgot-password',
];
const SOLO_ONLY = ['/pair', '/enter-code'];
const GOAL_SCREENS = ['/edit-list', '/edit-goal'];

describe.each([
  ['a guest', null, [...EVERYONES, ...GUESTS_ONLY], [...SOLO_ONLY, ...GOAL_SCREENS, '/edit-todo', '/did-it', '/todo', '/memory', '/settings', '/delete-account', '/write-note', '/distance', '/countdown', '/picture/them']],
  [
    'someone solo',
    unpaired(),
    [...EVERYONES, ...SOLO_ONLY, ...GOAL_SCREENS, '/settings', '/delete-account'],
    [...GUESTS_ONLY, '/picture/them', '/write-note', '/distance', '/countdown'],
  ],
  [
    'someone paired',
    paired(),
    [...EVERYONES, ...GOAL_SCREENS, '/settings', '/delete-account', '/picture/them', '/write-note', '/write-note?seal=1', '/distance', '/countdown'],
    [...GUESTS_ONLY, ...SOLO_ONLY],
  ],
])('%s', (_who, status, allowed, sentHome) => {
  beforeEach(() => {
    resetFakes({ session: status ? fakeSession() : null });
    if (status) supabase.rpc.mockResolvedValue(ok(status));
  });

  it(status ? 'lands on /home, without a code first' : 'lands on /sign-in', async () => {
    await launch();
    if (!status) {
      expect(screen).toHavePathname('/sign-in');
      await press('Continue as guest');
    }
    expect(screen).toHavePathname('/home');
    expect(testRouter.canGoBack()).toBe(false);
  });

  it.each(allowed)('may open %s', async (url) => {
    await open(url === '/home' ? '/' : url);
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

  it('goes to /home when solo, unless they asked to pair', async () => {
    await launch();
    await signIn();
    expect(screen).toHavePathname('/home');
    expect(testRouter.canGoBack()).toBe(false);
    expect(screen.getByLabelText('Invite')).toBeTruthy();
  });

  it('goes to /home after making an account from Sign in', async () => {
    await launch();
    await press('Create an account');
    expect(screen.queryByText('Create an account to invite someone.')).toBeNull();
    await signIn();
    expect(screen).toHavePathname('/home');
  });

  it('has nothing behind the first Sign in, until they go on as a guest', async () => {
    const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => {});
    const listeners: Parameters<typeof BackHandler.addEventListener>[1][] = [];
    const add = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, listener) => {
      listeners.push(listener);
      const remove = () => void listeners.splice(listeners.indexOf(listener), 1);
      return { remove } as ReturnType<typeof BackHandler.addEventListener>;
    });
    // The newest listener that takes it wins, as on Android.
    const pressAndroidBack = async () => {
      await act(async () => void [...listeners].reverse().some((listener) => listener({} as never)));
      await settle();
    };
    await launch();
    expect(screen.queryByLabelText('Back')).toBeNull();
    await pressAndroidBack();
    expect(exit).toHaveBeenCalledTimes(1);
    expect(screen).toHavePathname('/sign-in');

    // Making an account can still be backed out of, to Sign in.
    await press('Create an account');
    await press('Back');
    expect(screen).toHavePathname('/sign-in');
    expect(screen.queryByLabelText('Back')).toBeNull();

    await press('Continue as guest');
    expect(screen).toHavePathname('/home');
    await press('Sign in');
    expect(screen.queryByText('Continue as guest')).toBeNull();
    await press('Back');
    expect(screen).toHavePathname('/home');
    expect(exit).toHaveBeenCalledTimes(1);
    exit.mockRestore();
    add.mockRestore();
  });

  it('forgets Invite when they go back and just sign in', async () => {
    await open();
    await press('Invite');
    await press('Back');
    await press('Sign in');
    await signIn();
    expect(screen).toHavePathname('/home');
  });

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
    expect(screen).toHavePathname('/sign-in');
    await press('Continue as guest');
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
  expect(screen).toHavePathname('/sign-in');
  await press('Continue as guest');
  expect(screen.getByText('Hi there')).toBeTruthy();
});

it('offers a guest a way to sign in on Home, and nobody else', async () => {
  resetFakes();
  await open();
  expect(screen).toHavePathname('/home');
  await press('Sign in');
  expect(screen).toHavePathname('/sign-in');
  supabase.rpc.mockResolvedValue(ok(paired()));
  await act(async () => emitAuth('SIGNED_IN', fakeSession()));
  await settle();
  expect(screen).toHavePathname('/home');
  expect(screen.queryByLabelText('Sign in')).toBeNull();
  expect(screen.getByLabelText('Settings')).toBeTruthy();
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
  await launch();
  expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(screen).toHavePathname('/sign-in');
  expect(screen.getByText(ERROR_MESSAGES.not_signed_in)).toBeTruthy();
  await press('Continue as guest');
  expect(screen).toHavePathname('/home');
});

describe('the next person on this phone', () => {
  beforeEach(() => resetFakes({ session: fakeSession() }));

  const leave: [string, () => Promise<void>][] = [
    ['the server signs them out', async () => {
      supabase.rpc.mockResolvedValue(refused('not_signed_in'));
      await act(async () => emitAppState('background'));
      await act(async () => emitAppState('active'));
    }],
    ['their session ends', () => act(async () => emitAuth('SIGNED_OUT', null))],
    ['someone else signs in', () => act(async () => emitAuth('SIGNED_IN', fakeSession('user-b')))],
  ];

  it.each(leave)('sees no words left on /mood after %s', async (_how, go) => {
    await open();
    await press('Write');
    await type('A few words', 'private words');
    await go();
    await settle();
    supabase.rpc.mockResolvedValue(ok(unpaired()));
    await act(async () => emitAuth('SIGNED_IN', fakeSession('user-b')));
    await settle();
    // Whatever is on top, going back never finds the old screen.
    while (testRouter.canGoBack()) await press('Back');
    expect(screen).toHavePathname('/home');
    expect(screen.queryByDisplayValue('private words')).toBeNull();
    await press('Write');
    expect(screen.getByLabelText('A few words')).toHaveDisplayValue('');
  });

  it.each(leave)('sees no picture left on /new-picture after %s', async (_how, go) => {
    await open();
    await press('Your picture, Add a picture');
    await press('Choose a picture');
    await type('Add a few words', 'private words');
    await go();
    await settle();
    supabase.rpc.mockResolvedValue(ok(unpaired()));
    await act(async () => emitAuth('SIGNED_IN', fakeSession('user-b')));
    await settle();
    while (testRouter.canGoBack()) await press('Back');
    await press('Your picture, Add a picture');
    expect(screen.queryByLabelText('Save')).toBeNull();
    expect(screen.queryByDisplayValue('private words')).toBeNull();
  });
});

it('closes the app, and moves nothing, on Android Back while a sign-in waits', async () => {
  const handlers: ((event: never) => boolean | null | undefined)[] = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    handlers.push(handler as (typeof handlers)[number]);
    return { remove: () => handlers.splice(handlers.indexOf(handler as never), 1) } as unknown as ReturnType<
      typeof BackHandler.addEventListener
    >;
  });
  const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => true);
  await open();
  await press('Invite');
  const reply = pending<RpcReply>();
  supabase.rpc.mockReturnValue(reply.promise);
  await act(async () => emitAuth('SIGNED_IN', fakeSession()));
  expect(screen.getByText('Loading')).toBeTruthy();
  await act(async () => {
    for (const handler of [...handlers].reverse()) if (handler(undefined as never)) break;
  });
  expect(exit).toHaveBeenCalledTimes(1);
  await act(async () => reply.resolve(ok(unpaired())));
  await settle();
  expect(screen).toHavePathname('/pair');
});

describe('the splash screen', () => {
  const hide = jest.mocked(SplashScreen.hide);
  beforeEach(() => {
    resetFakes({ session: fakeSession() });
    hide.mockClear();
  });

  it('stays until the first status', async () => {
    const reply = pending<RpcReply>();
    supabase.rpc.mockReturnValue(reply.promise);
    await open();
    expect(hide).not.toHaveBeenCalled();
    await act(async () => reply.resolve(ok(unpaired())));
    expect(hide).toHaveBeenCalled();
  });

  it('goes when the first load fails', async () => {
    supabase.rpc.mockResolvedValue(failed(0));
    await open();
    expect(hide).toHaveBeenCalled();
  });

  it('goes at once for a guest', async () => {
    resetFakes();
    await open();
    expect(hide).toHaveBeenCalled();
  });

  it('goes after 5 seconds, whatever happens', async () => {
    supabase.rpc.mockReturnValue(pending<RpcReply>().promise);
    await open();
    await advance(4_900);
    expect(hide).not.toHaveBeenCalled();
    await advance(200);
    expect(hide).toHaveBeenCalled();
  });
});
