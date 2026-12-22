import { AuthRetryableFetchError } from '@supabase/supabase-js';
import { act, renderRouter, screen, testRouter } from 'expo-router/testing-library';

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
  expect(screen).toHavePathname('/pair');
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
  expect(screen).toHavePathname('/pair');
});

it('tries the saved session again by itself, and keeps the message until it works', async () => {
  const offline = { data: { session: null }, error: new AuthRetryableFetchError('offline', 0) };
  supabase.auth.getSession.mockResolvedValue(offline);
  await open();
  await advance(10_000);
  expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
  supabase.auth.getSession.mockResolvedValue({ data: { session: fakeSession() }, error: null });
  await advance(5_000);
  expect(screen).toHavePathname('/pair');
});

describe('signed out', () => {
  it.each(['/', '/pair', '/enter-code', '/home'])('sends %s to /sign-in', async (url) => {
    await open(url);
    expect(screen).toHavePathname('/sign-in');
  });

  it('allows /sign-up', async () => {
    await open('/sign-up');
    expect(screen).toHavePathname('/sign-up');
  });

  it('allows /check-email', async () => {
    await open('/check-email?email=ada@example.com');
    expect(screen).toHavePathname('/check-email');
  });
});

describe('unpaired', () => {
  beforeEach(() => resetFakes({ session: fakeSession() }));

  it.each(['/', '/sign-in', '/sign-up', '/check-email', '/home'])(
    'sends %s to /pair',
    async (url) => {
      await open(url);
      expect(screen).toHavePathname('/pair');
    }
  );

  it('allows /enter-code', async () => {
    await open('/enter-code');
    expect(screen).toHavePathname('/enter-code');
  });
});

describe('paired', () => {
  beforeEach(() => {
    resetFakes({ session: fakeSession() });
    supabase.rpc.mockResolvedValue(ok(paired()));
  });

  it.each(['/', '/sign-in', '/sign-up', '/check-email', '/pair', '/enter-code'])(
    'sends %s to /home',
    async (url) => {
      await open(url);
      expect(screen).toHavePathname('/home');
    }
  );
});

it('moves through every state without a tap', async () => {
  await open();
  expect(screen).toHavePathname('/sign-in');
  await act(async () => emitAuth('SIGNED_IN', fakeSession()));
  expect(screen).toHavePathname('/pair');
  await testRouter.push('/enter-code');

  supabase.rpc.mockResolvedValue(ok(paired()));
  await act(async () => emitAppState('background'));
  await act(async () => emitAppState('active'));
  expect(screen).toHavePathname('/home');
  expect(testRouter.canGoBack()).toBe(false);

  supabase.rpc.mockResolvedValue(ok(unpaired()));
  await act(async () => emitAppState('background'));
  await act(async () => emitAppState('active'));
  expect(screen).toHavePathname('/pair');

  await act(async () => emitAuth('SIGNED_OUT', null));
  expect(screen).toHavePathname('/sign-in');
});

it('keeps the last status when a later refresh fails', async () => {
  resetFakes({ session: fakeSession() });
  supabase.rpc.mockResolvedValue(ok(paired()));
  await open();
  supabase.rpc.mockResolvedValue(failed(0));
  await act(async () => emitAppState('background'));
  await act(async () => emitAppState('active'));
  expect(callsTo('get_my_status')).toBe(2);
  expect(screen.getByText("You're paired with Tolu.")).toBeTruthy();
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
  expect(screen).toHavePathname('/pair');
});

it('signs out and says why when the server no longer knows the user', async () => {
  resetFakes({ session: fakeSession() });
  supabase.rpc.mockResolvedValue(refused('not_signed_in'));
  await open();
  expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(screen).toHavePathname('/sign-in');
  expect(screen.getByText(ERROR_MESSAGES.not_signed_in)).toBeTruthy();
});
