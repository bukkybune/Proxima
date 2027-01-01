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
import { advance, press, pressAndConfirm, settle, skipSignIn, type } from '@/test/helpers';
import { ERROR_MESSAGES, type PairingStatus } from '@/types/pairing';

jest.mock('@/lib/supabase', () => jest.requireActual('@/test/fake-supabase'));

const EMAIL = 'ada@example.com';

async function open(url: string, status?: PairingStatus) {
  resetFakes({ session: status ? fakeSession() : null });
  if (status) supabase.rpc.mockResolvedValue(ok(status));
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
  await skipSignIn(url);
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
    expect(screen).toHavePathname('/home');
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

  it('offers the confirmation email again when the email is not confirmed', async () => {
    await open('/sign-in');
    expect(screen.queryByText('Send it again')).toBeNull();
    supabase.auth.signInWithPassword.mockResolvedValue({
      error: { status: 400, code: 'email_not_confirmed' },
    });
    await type('Email', ` ${EMAIL}`);
    await press('Sign in');
    expect(screen.getByText(ERROR_MESSAGES.email_not_confirmed)).toBeTruthy();
    await press('Send it again');
    expect(supabase.auth.resend).toHaveBeenCalledWith({ type: 'signup', email: EMAIL });
    expect(screen.getByText('Sent.')).toBeTruthy();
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
    await type('Password (at least 8 characters)', password);
    await press('Create account');
  }

  it('goes straight to /home when sign up returns a session', async () => {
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
    expect(screen).toHavePathname('/home');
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

    await press('Sign in');
    expect(screen).toHavePathname('/sign-in');
    expect(screen.getByLabelText('Email')).toHaveDisplayValue(EMAIL);
  });

  it.each([
    ['   ', EMAIL, 'password', 'name_invalid'],
    ['\u200b\u3164\u202e\ufe0f', EMAIL, 'password', 'name_invalid'],
    ['\ue000\u{1d159}', EMAIL, 'password', 'name_invalid'],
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

  it('says why when it was reached from Invite, until they have a code', async () => {
    await open('/');
    await press('Invite');
    expect(screen.getByText('Create an account to invite someone.')).toBeTruthy();
    await press('I have a code');
    expect(screen.queryByText('Create an account to invite someone.')).toBeNull();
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
    expect(
      screen.getByText('Create a code and send it to one person, or enter the code they sent you.')
    ).toBeTruthy();
    supabase.rpc.mockResolvedValue(ok(unpaired(true)));
    await press('Create a code');
    expect(screen.getByRole('alert')).toHaveTextContent('Your code is ready.');
    expect(screen.getByText('K7M4-2RXH')).toBeTruthy();
    expect(screen.getByText('Send this code to one person.')).toBeTruthy();
    expect(screen.getByText(/^Works until .*2026/)).toBeTruthy();
    await press('Share');
    expect(share).toHaveBeenCalledWith({
      message: expect.stringMatching(/^Pair with me on Proxima, .* tap Invite, .* enter K7M4-2RXH\. It stops/),
    });
  });

  it('shows an error and keeps the old code', async () => {
    await open('/pair', unpaired(true));
    supabase.rpc.mockResolvedValue(failed(0));
    await pressAndConfirm('Make a new code');
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    expect(screen.getByText('K7M4-2RXH')).toBeTruthy();
  });

  it('asks before it replaces a code', async () => {
    await open('/pair', unpaired(true));
    const newer = unpaired(true);
    newer.invite!.code = '22223333';
    supabase.rpc.mockResolvedValue(ok(newer));
    const { question, buttons } = await pressAndConfirm('Make a new code');
    expect(question).toBe('Make a new code? The old one will stop working.');
    expect(buttons).toEqual(['Cancel', 'Make new code']);
    expect(screen.getByText('2222-3333')).toBeTruthy();
    expect(screen.getByText('Your code is ready.')).toBeTruthy();
  });

  it('says so when the code runs out on screen', async () => {
    await open('/pair', unpaired(true));
    supabase.rpc.mockResolvedValue(ok(unpaired()));
    await advance(3_000);
    expect(screen.getByRole('alert')).toHaveTextContent('Your code expired. Create a new one.');
  });

  it('opens /enter-code once for a double tap', async () => {
    await open('/pair', unpaired());
    const button = screen.getByLabelText('I have a code');
    await act(async () => {
      button.props.onClick({ nativeEvent: {} });
      button.props.onClick({ nativeEvent: {} });
    });
    expect(screen).toHavePathname('/enter-code');
    await testRouter.back('/pair');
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

describe('/settings', () => {
  it('shows both names and the date', async () => {
    await open('/settings', paired());
    expect(screen.getByText('Ada and Tolu')).toBeTruthy();
    expect(screen.getByText(/^Paired since .*2026/)).toBeTruthy();
    // The one that can't be taken back comes last, and nothing promises what is not there.
    const names = (role: 'button' | 'link') =>
      screen.getAllByRole(role).map(({ props }) => props.accessibilityLabel);
    expect(names('button')).toEqual(['Back', 'Distance', 'Countdown']);
    expect(names('link')).toEqual(['Sign out', 'Unpair']);
    expect(screen.queryByText(/delete/i)).toBeNull();
  });

  it('shows one name, and no unpair, when solo', async () => {
    await open('/settings', unpaired());
    expect(screen.getByText('Ada')).toBeTruthy();
    expect(screen.queryByText('Unpair')).toBeNull();
    expect(screen.queryByText(/^Paired since/)).toBeNull();
    expect(screen.queryByLabelText(/^(Distance|Countdown)$/)).toBeNull();
  });

  it('asks before it unpairs, then stays', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await open('/settings', paired());
    await press('Unpair');
    expect(alert).toHaveBeenCalled();
    expect(supabase.rpc).not.toHaveBeenCalledWith('unpair', undefined);

    supabase.rpc.mockResolvedValue(ok(unpaired()));
    const { question, buttons } = await pressAndConfirm('Unpair');
    expect(question).toBe(
      "Unpair from Tolu? This happens right away for both of you. You each keep what you made. You won't see each other's things any more, not even if you pair again. To pair again, you'll need a new code."
    );
    expect(buttons).toEqual(['Cancel', 'Unpair']);
    expect(supabase.rpc).toHaveBeenLastCalledWith('unpair', undefined);
    expect(screen.queryByText('Unpair')).toBeNull();
  });

  it('refreshes when the partner has already unpaired', async () => {
    await open('/settings', paired());
    supabase.rpc.mockResolvedValueOnce(refused('not_paired')).mockResolvedValue(ok(unpaired()));
    await pressAndConfirm('Unpair');
    expect(screen.queryByText('Unpair')).toBeNull();
    expect(screen.getByText('Ada')).toBeTruthy();
  });

  it('signs out even when Supabase returns an error', async () => {
    await open('/settings', unpaired());
    supabase.auth.signOut.mockResolvedValue({ error: { status: 403 } });
    await press('Sign out');
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(screen).toHavePathname('/sign-in');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

it('moves between tabs from the bottom bar', async () => {
  await open('/', unpaired());
  await press('Notes');
  expect(screen).toHavePathname('/notes');
  expect(screen.getByRole('tab', { name: 'Notes', selected: true })).toBeTruthy();
  await press('Home');
  expect(screen).toHavePathname('/home');
});
