import { act, renderRouter, screen, testRouter } from 'expo-router/testing-library';
import { Alert, Share } from 'react-native';

import {
  emitAuth,
  failed,
  fakeSession,
  ok,
  paired,
  pending,
  refused,
  resetFakes,
  supabase,
  unpaired,
  type RpcReply,
} from '@/test/fake-supabase';
import { press, settle, type } from '@/test/helpers';
import { ERROR_MESSAGES, type PairingStatus } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const EMAIL = 'ada@example.com';

async function open(url: string, status?: PairingStatus) {
  resetFakes({ session: status ? fakeSession() : null });
  if (status) supabase.rpc.mockResolvedValue(ok(status));
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
}

describe('/sign-in', () => {
  it('signs in with a trimmed email', async () => {
    await open('/sign-in');
    await type('Email', ` ${EMAIL} `);
    await type('Password', ' secret 1 ');
    await press('Sign in');
    expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({
      email: EMAIL,
      password: ' secret 1 ',
    });
    expect(screen).toHavePathname('/pair');
  });

  it('shows the error and turns the button back on', async () => {
    await open('/sign-in');
    const reply = pending<unknown>();
    supabase.auth.signInWithPassword.mockReturnValue(reply.promise);
    await type('Email', EMAIL);
    await press('Sign in');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
    await act(async () => reply.resolve({ error: { status: 400, code: 'invalid_credentials' } }));
    expect(screen.getByRole('alert')).toHaveTextContent(ERROR_MESSAGES.invalid_credentials);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });

  it('checks the email before sending', async () => {
    await open('/sign-in');
    await type('Email', 'ada');
    await press('Sign in');
    expect(screen.getByText(ERROR_MESSAGES.email_invalid)).toBeTruthy();
    expect(supabase.auth.signInWithPassword).not.toHaveBeenCalled();
  });
});

describe('/sign-up', () => {
  async function fill(name: string, email: string, password: string) {
    await type('Your name', name);
    await type('Email', email);
    await type('Password', password);
    await press('Create account');
  }

  it('goes straight to /pair when sign up returns a session', async () => {
    await open('/sign-up');
    supabase.auth.signUp.mockImplementation(async () => {
      emitAuth('SIGNED_IN', fakeSession());
      return { data: { session: fakeSession() }, error: null };
    });
    await fill(' Ada ', ` ${EMAIL} `, 'password');
    expect(supabase.auth.signUp).toHaveBeenCalledWith({
      email: EMAIL,
      password: 'password',
      options: { data: { display_name: 'Ada' } },
    });
    expect(screen).toHavePathname('/pair');
  });

  it('goes to /check-email without a session, then back to sign in with the email', async () => {
    await open('/sign-in');
    await press('Create an account');
    await fill('Ada', EMAIL, 'password');
    expect(screen).toHavePathname('/check-email');
    expect(
      screen.getByText(`We sent a link to ${EMAIL}. Open it, then come back and sign in.`)
    ).toBeTruthy();

    await press('Send it again');
    expect(supabase.auth.resend).toHaveBeenCalledWith({ type: 'signup', email: EMAIL });
    expect(screen.getByText('Sent.')).toBeTruthy();

    supabase.auth.resend.mockResolvedValue({
      error: { status: 429, code: 'over_email_send_rate_limit' },
    });
    await press('Send it again');
    expect(screen.queryByText('Sent.')).toBeNull();
    expect(screen.getByText(ERROR_MESSAGES.rate_limited)).toBeTruthy();

    expect(screen.getByText('Already have an account? Sign in instead.')).toBeTruthy();
    await press('Sign in');
    expect(screen).toHavePathname('/sign-in');
    expect(screen.getByLabelText('Email')).toHaveDisplayValue(EMAIL);
  });

  it.each([
    ['   ', EMAIL, 'password', 'name_invalid'],
    ['a'.repeat(41), EMAIL, 'password', 'name_invalid'],
    ['Ada', 'ada', 'password', 'email_invalid'],
    ['Ada', EMAIL, 'short77', 'weak_password'],
  ] as const)('refuses %j, %j, %j', async (name, email, password, error) => {
    await open('/sign-up');
    await fill(name, email, password);
    expect(screen.getByText(ERROR_MESSAGES[error])).toBeTruthy();
    expect(supabase.auth.signUp).not.toHaveBeenCalled();
  });

  it('accepts a name of 40 emoji', async () => {
    await open('/sign-up');
    await fill('\u{1F600}'.repeat(40), EMAIL, 'password');
    expect(supabase.auth.signUp).toHaveBeenCalled();
  });

  it('links back to sign in', async () => {
    await open('/sign-up');
    await press('I already have an account');
    expect(screen).toHavePathname('/sign-in');
  });
});

describe('/pair', () => {
  it('creates, shows and shares a code', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({
      action: 'sharedAction',
      activityType: undefined,
    });
    await open('/pair', unpaired());
    expect(screen.getByText('Hi Ada')).toBeTruthy();
    supabase.rpc.mockResolvedValue(ok(unpaired(true)));
    await press('Create a code');
    expect(screen.getByText('K7M4-2RXH')).toBeTruthy();
    expect(screen.getByText(/^Works until .*2026/)).toBeTruthy();
    await press('Share');
    expect(share).toHaveBeenCalledWith({
      message: 'Pair with me on Proxima. My code is K7M4-2RXH.',
    });
  });

  it('shows an error and keeps the old code', async () => {
    await open('/pair', unpaired(true));
    supabase.rpc.mockResolvedValue(failed(0));
    await press('Make a new code');
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    expect(screen.getByText('K7M4-2RXH')).toBeTruthy();
  });

  it('signs out even when Supabase returns an error', async () => {
    await open('/pair', unpaired());
    supabase.auth.signOut.mockResolvedValue({ error: { status: 403 } });
    await press('Sign out');
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(screen).toHavePathname('/sign-in');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('/enter-code', () => {
  it('cleans the code, shows a refusal, then pairs', async () => {
    await open('/pair', unpaired());
    await press('I have a code');
    supabase.rpc.mockResolvedValue(refused('code_not_found'));
    await type('Code', ' k7m4-2rxh');
    await press('Pair');
    expect(supabase.rpc).toHaveBeenLastCalledWith('redeem_invite', { p_code: 'K7M42RXH' });
    expect(screen.getByText(ERROR_MESSAGES.code_not_found)).toBeTruthy();
    supabase.rpc.mockResolvedValue(ok(paired()));
    await press('Pair');
    expect(screen).toHavePathname('/home');
  });

  it('sends one request for a double tap', async () => {
    await open('/enter-code', unpaired());
    const reply = pending<RpcReply>();
    supabase.rpc.mockClear().mockReturnValue(reply.promise);
    await press('Pair');
    await press('Pair');
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Pair' })).toBeDisabled();
  });

  it('goes back', async () => {
    await open('/pair', unpaired());
    await press('I have a code');
    await testRouter.back('/pair');
  });

  it('has its own way back when opened directly', async () => {
    await open('/enter-code', unpaired());
    await press('Back');
    expect(screen).toHavePathname('/pair');
  });
});

describe('/home', () => {
  it('shows both people and the date', async () => {
    await open('/home', paired());
    expect(screen.getByText('Ada')).toBeTruthy();
    expect(screen.getByText('Tolu')).toBeTruthy();
    expect(screen.getByText(/^Paired since .*2026/)).toBeTruthy();
  });

  it('asks before it unpairs', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await open('/home', paired());
    await press('Unpair');
    const [title, message, buttons] = alert.mock.calls[0];
    expect(`${title} ${message}`).toBe(
      'Unpair from Tolu? This happens right away for both of you.'
    );
    expect(buttons?.map((button) => button.text)).toEqual(['Cancel', 'Unpair']);
    expect(supabase.rpc).not.toHaveBeenCalledWith('unpair', undefined);

    supabase.rpc.mockResolvedValue(ok(unpaired()));
    await act(async () => buttons?.[1].onPress?.());
    await settle();
    expect(supabase.rpc).toHaveBeenLastCalledWith('unpair', undefined);
    expect(screen).toHavePathname('/pair');
  });

  it('refreshes when the partner has already unpaired', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    alert.mockClear();
    await open('/home', paired());
    await press('Unpair');
    supabase.rpc.mockResolvedValueOnce(refused('not_paired')).mockResolvedValue(ok(unpaired()));
    await act(async () => alert.mock.calls[0][2]?.[1].onPress?.());
    await settle();
    expect(screen).toHavePathname('/pair');
  });
});
