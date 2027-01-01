import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, cleanup, renderRouter, screen } from 'expo-router/testing-library';
import { Alert } from 'react-native';

import { redirectSystemPath } from '@/app/+native-intent';
import { secureSession } from '@/lib/secure-session';
import {
  bucket,
  emitAppState,
  emitAuth,
  failed,
  fakeSession,
  fresh,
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

const PASSWORD = 'password1';
/** Another address for each test, because the minute after an email outlives a screen. */
let email = '';
let count = 0;
beforeEach(() => {
  count += 1;
  email = `ada${count}@example.com`;
  resetFakes();
});

const refusal = (code: string, status = 400) => ({ data: {}, error: { status, code } });
const offline = { data: {}, error: { status: 0 } };

async function open(url = '/', status?: PairingStatus) {
  if (status) {
    resetFakes({ session: fakeSession() });
    supabase.rpc.mockResolvedValue(ok(status));
  }
  await renderRouter('./src/app', { initialUrl: url });
  await settle();
}

async function signUp(address = email) {
  await type('Your name', 'Ada');
  await type('Email', address);
  await type('Password (at least 8 characters)', PASSWORD);
  await press('Create account');
}

describe('/check-email', () => {
  async function openIt() {
    await open();
    await press('Create an account');
    await signUp();
    expect(screen).toHavePathname('/check-email');
  }

  const confirm = async (code = '123456') => {
    await type('Code', code);
    await press('Confirm');
  };
  const PICK = 'Password (at least 8 characters)';

  it.each(['123456', ' 1234 5678 ', '1234567890'])('takes %j, saves the password, and signs in', async (code) => {
    await openIt();
    expect(
      screen.getByText(`A code should be on its way to ${email}. It can take a minute. Look in spam too.`)
    ).toBeTruthy();
    await confirm(code);
    expect(fresh.auth.verifyOtp).toHaveBeenCalledWith({
      email,
      token: code.replaceAll(' ', ''),
      type: 'email',
    });
    expect(fresh.auth.updateUser).toHaveBeenCalledWith({ password: PASSWORD });
    expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({ email, password: PASSWORD });
    expect(supabase.auth.verifyOtp).not.toHaveBeenCalled();
    expect(screen).toHavePathname('/home');
  });

  it.each(['', '12345', '12345678901', 'abcdefgh'])('asks nobody about %j', async (code) => {
    await openIt();
    await confirm(code);
    expect(screen.getByText(ERROR_MESSAGES.email_code_wrong)).toBeTruthy();
    expect(fresh.auth.verifyOtp).not.toHaveBeenCalled();
  });

  it('lets nobody in until the password is saved', async () => {
    await openIt();
    fresh.auth.updateUser.mockResolvedValueOnce(offline).mockRejectedValueOnce(new Error('boom'));
    await confirm();
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    expect(screen.getByText('That code worked. Your password is not saved yet.')).toBeTruthy();
    await press('Save');
    expect(screen).toHavePathname('/check-email');
    expect(supabase.auth.signInWithPassword).not.toHaveBeenCalled();
    await press('Save');
    expect(fresh.auth.verifyOtp).toHaveBeenCalledTimes(1);
    expect(fresh.auth.updateUser).toHaveBeenCalledTimes(3);
    expect(screen).toHavePathname('/home');
  });

  it('asks for another password when the server refuses this one', async () => {
    await openIt();
    fresh.auth.updateUser.mockResolvedValueOnce(refusal('weak_password', 422));
    await confirm();
    expect(screen.getByText(ERROR_MESSAGES.weak_password)).toBeTruthy();
    await type(PICK, 'a better one');
    await press('Save');
    expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({ email, password: 'a better one' });
    expect(screen).toHavePathname('/home');
  });

  it('asks for a password when there is none at hand', async () => {
    await open(`/check-email?email=${email}`);
    await confirm();
    expect(screen.getByText('That code worked. Now pick a password.')).toBeTruthy();
    expect(fresh.auth.updateUser).not.toHaveBeenCalled();
    await press('Save');
    expect(screen.getByText(ERROR_MESSAGES.weak_password)).toBeTruthy();
    expect(screen).toHavePathname('/check-email');
    await type(PICK, 'my own password');
    await press('Save');
    expect(fresh.auth.updateUser).toHaveBeenCalledWith({ password: 'my own password' });
    expect(screen).toHavePathname('/home');
  });

  it('has the password of someone who came from Sign in', async () => {
    await open();
    supabase.auth.signInWithPassword.mockResolvedValueOnce(refusal('email_not_confirmed'));
    await type('Email', email);
    await type('Password', PASSWORD);
    await press('Sign in');
    fresh.auth.updateUser.mockResolvedValueOnce(refusal('same_password', 422));
    await confirm();
    expect(fresh.auth.updateUser).toHaveBeenCalledWith({ password: PASSWORD });
    expect(screen).toHavePathname('/home');
  });

  it('gets in with the password after the answer to a good code was lost', async () => {
    await openIt();
    fresh.auth.verifyOtp.mockResolvedValue(offline);
    await confirm();
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    fresh.auth.verifyOtp.mockResolvedValue(refusal('otp_expired', 403));
    await press('Confirm');
    expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({ email, password: PASSWORD });
    expect(screen).toHavePathname('/home');
  });

  it('does not call a code wrong while the connection is bad', async () => {
    await openIt();
    fresh.auth.verifyOtp.mockResolvedValue(offline);
    await confirm();
    fresh.auth.verifyOtp.mockResolvedValue(refusal('otp_expired', 403));
    supabase.auth.signInWithPassword.mockResolvedValueOnce(offline);
    await press('Confirm');
    expect(screen.queryByText(ERROR_MESSAGES.email_code_wrong)).toBeNull();
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    await press('Confirm');
    expect(screen).toHavePathname('/home');
  });

  it('does not try the password after a wrong code', async () => {
    await openIt();
    fresh.auth.verifyOtp.mockResolvedValue(refusal('otp_expired', 403));
    await confirm();
    expect(screen.getByText(ERROR_MESSAGES.email_code_wrong)).toBeTruthy();
    expect(supabase.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  // Only a new address is sent an email, so only that could fail.
  it.each([
    ['over_email_send_rate_limit', 429],
    ['email_address_not_authorized', 400],
    ['unexpected_failure', 500],
    ['request_timeout', 504],
  ])('looks the same after %s, and "Send it again" signs up again', async (code, status) => {
    supabase.auth.signUp.mockResolvedValueOnce({
      data: { session: null },
      error: { status, code },
    });
    await openIt();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/too many emails went out: try again in an hour/)).toBeTruthy();
    await advance(60_000);
    await press('Send it again');
    expect(supabase.auth.signUp).toHaveBeenCalledTimes(2);
    expect(supabase.auth.signUp.mock.calls[1]).toEqual(supabase.auth.signUp.mock.calls[0]);
    expect(supabase.auth.resend).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: 503 }, 'unexpected'],
    [{ status: 0 }, 'network'],
    [{ status: 429, code: 'over_request_rate_limit' }, 'rate_limited'],
  ] as const)('stays on Sign up for %j, which every address gets', async (error, message) => {
    await open('/sign-up');
    supabase.auth.signUp.mockResolvedValueOnce({ data: { session: null }, error });
    await signUp();
    expect(screen).toHavePathname('/sign-up');
    expect(screen.getByText(ERROR_MESSAGES[message])).toBeTruthy();
  });

  it('keeps what was typed for "Wrong address?"', async () => {
    await openIt();
    await press('Wrong address?');
    expect(screen).toHavePathname('/sign-up');
    expect(screen.getByLabelText('Your name')).toHaveDisplayValue('Ada');
    expect(screen.getByLabelText('Email')).toHaveDisplayValue(email);
    await type('Email', `new-${email}`);
    await press('Create account');
    expect(screen.getByText(new RegExp(`on its way to new-${email}`))).toBeTruthy();
  });

  it('leads to Sign in with the address', async () => {
    await openIt();
    await press('Try signing in');
    expect(screen).toHavePathname('/sign-in');
    expect(screen.getByLabelText('Email')).toHaveDisplayValue(email);
  });

  it('sends again after a minute, also after leaving and coming back', async () => {
    await openIt();
    expect(screen.getByLabelText('Send it again in 60 s')).toBeDisabled();
    await advance(18_000);
    await press('Wrong address?');
    await advance(2_000);
    supabase.auth.signUp.mockResolvedValue({
      ...refusal('over_email_send_rate_limit', 429),
      data: { session: null },
    });
    supabase.auth.signInWithPassword.mockResolvedValue(refusal('email_not_confirmed'));
    await press('I already have an account');
    await type('Email', email.toUpperCase());
    await press('Sign in');
    expect(screen).toHavePathname('/check-email');
    await advance(1_000);
    expect(screen.getByLabelText('Send it again in 39 s')).toBeDisabled();
    await advance(39_000);
    await press('Send it again');
    expect(supabase.auth.signUp).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Send it again in 60 s')).toBeDisabled();
  });
});

describe('/forgot-password', () => {
  async function openIt() {
    await open();
    await type('Email', email);
    await press('Forgot password?');
    expect(screen).toHavePathname('/forgot-password');
    expect(screen.getByLabelText('Email')).toHaveDisplayValue(email);
  }
  const isSent = () =>
    screen.queryByText(`If ${email} has an account, a code is on its way. Look in spam too.`) !== null;
  async function fill(code = '1234 5678', password = 'new password') {
    await type('Code', code);
    await type('New password (at least 8 characters)', password);
    await press('Save');
  }
  const calls = () =>
    (['verifyOtp', 'updateUser', 'signOut'] as const).map((name) => fresh.auth[name].mock.calls.length);

  it('saves it, signs out everywhere, and signs in here', async () => {
    await openIt();
    await press('Send a code');
    expect(supabase.auth.resetPasswordForEmail).toHaveBeenCalledWith(email);
    expect(isSent()).toBe(true);
    await fill();
    expect(fresh.auth.verifyOtp).toHaveBeenCalledWith({ email, token: '12345678', type: 'recovery' });
    expect(fresh.auth.updateUser).toHaveBeenCalledWith({ password: 'new password' });
    expect(fresh.auth.signOut).toHaveBeenCalledWith({ scope: 'global' });
    expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({ email, password: 'new password' });
    expect(supabase.auth.verifyOtp).not.toHaveBeenCalled();
    expect(screen).toHavePathname('/home');
  });

  it.each([
    ['over_email_send_rate_limit', 429],
    ['email_address_not_authorized', 400],
    ['user_not_found', 404],
    ['unexpected_failure', 500],
  ])('says the same after %s', async (code, status) => {
    await openIt();
    supabase.auth.resetPasswordForEmail.mockResolvedValue(refusal(code, status));
    await press('Send a code');
    expect(isSent()).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    [offline, 'network'],
    [refusal('email_address_invalid'), 'email_invalid'],
    [refusal('over_request_rate_limit', 429), 'rate_limited'],
  ] as const)('says %j', async (reply, error) => {
    await openIt();
    supabase.auth.resetPasswordForEmail.mockResolvedValue(reply);
    await press('Send a code');
    expect(isSent()).toBe(false);
    expect(screen.getByText(ERROR_MESSAGES[error])).toBeTruthy();
  });

  it('goes on with a code from before, without sending another', async () => {
    await openIt();
    await type('Email', '');
    await press('I have a code');
    expect(screen.getByText(ERROR_MESSAGES.email_invalid)).toBeTruthy();
    await type('Email', ` ${email}`);
    await press('I have a code');
    expect(screen.getByText(`Type the code from the email to ${email}.`)).toBeTruthy();
    expect(supabase.auth.resetPasswordForEmail).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Send it again')).toBeEnabled();
    await fill();
    expect(fresh.auth.verifyOtp).toHaveBeenCalledWith({ email, token: '12345678', type: 'recovery' });
    expect(screen).toHavePathname('/home');
  });

  it('does not use the code up for a password that is too short', async () => {
    await openIt();
    await press('Send a code');
    await fill('12345678', 'short');
    expect(screen.getByText(ERROR_MESSAGES.weak_password)).toBeTruthy();
    expect(calls()).toEqual([0, 0, 0]);
  });

  it('goes on from each step that failed', async () => {
    await openIt();
    await press('Send a code');
    fresh.auth.verifyOtp.mockResolvedValueOnce(refusal('otp_expired', 403));
    await fill();
    expect(screen.getByText(ERROR_MESSAGES.email_code_wrong)).toBeTruthy();

    fresh.auth.updateUser.mockResolvedValueOnce(refusal('weak_password', 422));
    await press('Save');
    expect(screen.getByText(ERROR_MESSAGES.weak_password)).toBeTruthy();
    // The code is used up, so nobody asks for it again.
    expect(screen.queryByLabelText('Code')).toBeNull();
    expect(screen.queryByLabelText(/Send it again/)).toBeNull();

    fresh.auth.updateUser.mockResolvedValueOnce(offline);
    await type('New password (at least 8 characters)', 'better password');
    await press('Save');
    // It had arrived after all.
    fresh.auth.updateUser.mockResolvedValueOnce(refusal('same_password', 422));
    fresh.auth.signOut.mockResolvedValueOnce({ error: { status: 0 } });
    await press('Save');
    expect(calls()).toEqual([2, 3, 1]);

    supabase.auth.signInWithPassword.mockResolvedValueOnce(offline);
    await press('Save');
    expect(calls()).toEqual([2, 3, 2]);
    expect(screen.getByText('Your new password is saved. Now sign in with it.')).toBeTruthy();
    await press('Sign in');
    expect(calls()).toEqual([2, 3, 2]);
    expect(screen).toHavePathname('/home');
  });

  it('asks for a new code when the sign-in from the last one is over', async () => {
    await openIt();
    await press('Send a code');
    fresh.auth.updateUser.mockResolvedValueOnce(offline);
    await fill();
    fresh.auth.updateUser.mockResolvedValueOnce(refusal('refresh_token_not_found'));
    await press('Save');
    expect(screen.getByText(ERROR_MESSAGES.email_code_wrong)).toBeTruthy();
    await fill('87654321');
    expect(calls()[0]).toBe(2);
    expect(screen).toHavePathname('/home');
  });
});

describe('/delete-account', () => {
  const remove = (...files: string[]) => ok({ remove: files });
  async function openIt(status = paired()) {
    await open('/', status);
    await press('Settings');
    await press('Delete my account');
    expect(screen).toHavePathname('/delete-account');
  }
  async function submit(password = PASSWORD) {
    await type('Your password', password);
    return pressAndConfirm('Delete my account');
  }

  beforeEach(() => {
    Object.assign(fresh, { storage: { from: () => bucket } });
  });

  it('says what goes, asks, and then leaves for good', async () => {
    await openIt();
    expect(
      screen.getByText(
        'This deletes your name, pictures, moods, goals and notes, for good. Tolu keeps what they made, and you are unpaired.'
      )
    ).toBeTruthy();
    fresh.rpc.mockResolvedValueOnce(remove('a', 'b')).mockResolvedValueOnce(remove('c'));
    const asked = await submit();
    expect(asked).toEqual({
      question: "Delete everything? This can't be undone.",
      buttons: ['Cancel', 'Delete'],
    });
    expect(fresh.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'user-a@example.com',
      password: PASSWORD,
    });
    expect(bucket.remove.mock.calls).toEqual([[['a', 'b']], [['c']]]);
    expect(fresh.rpc).toHaveBeenCalledTimes(3);
    expect(screen).toHavePathname('/sign-in');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says nothing about another person when solo', async () => {
    await openIt(unpaired());
    expect(
      screen.getByText('This deletes your name, pictures, moods, goals and notes, for good.')
    ).toBeTruthy();
  });

  it('deletes nothing without the right password', async () => {
    await openIt();
    fresh.auth.signInWithPassword.mockResolvedValue(refusal('invalid_credentials'));
    await submit();
    expect(screen.getByText(ERROR_MESSAGES.password_wrong)).toBeTruthy();
    await submit('');
    expect(screen.getByText(ERROR_MESSAGES.password_needed)).toBeTruthy();
    expect(fresh.rpc).not.toHaveBeenCalled();
  });

  it('goes on after each step that failed, without signing in again', async () => {
    await openIt();
    fresh.rpc.mockResolvedValueOnce(failed(0));
    await submit();
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    fresh.rpc.mockResolvedValueOnce(remove('a'));
    bucket.remove.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    await submit();
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    fresh.rpc.mockResolvedValueOnce(remove('a'));
    await submit();
    expect(fresh.auth.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(screen).toHavePathname('/sign-in');
  });

  it('stops when the same files come twice, and has not deleted the account', async () => {
    await openIt();
    fresh.rpc.mockResolvedValue(remove('a', 'b'));
    await submit();
    expect(fresh.rpc).toHaveBeenCalledTimes(2);
    expect(screen.getByText(ERROR_MESSAGES.unexpected)).toBeTruthy();
    expect(screen).toHavePathname('/delete-account');
  });

  it('types the password again for the database when the page stayed open', async () => {
    await openIt();
    fresh.rpc.mockResolvedValueOnce(failed(0));
    await submit();
    fresh.rpc.mockResolvedValueOnce(refused('password_needed'));
    await submit();
    expect(fresh.auth.signInWithPassword).toHaveBeenCalledTimes(2);
    expect(screen).toHavePathname('/sign-in');
  });

  it('asks the same sign-in again when the last answer was lost', async () => {
    await openIt();
    fresh.rpc.mockResolvedValueOnce(remove('a')).mockResolvedValueOnce(failed(0));
    await submit();
    expect(screen.getByText(ERROR_MESSAGES.network)).toBeTruthy();
    await submit();
    expect(fresh.auth.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(screen).toHavePathname('/sign-in');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('never says deleted with files left, when the password was changed elsewhere', async () => {
    await openIt();
    fresh.rpc.mockResolvedValueOnce(remove('a'));
    bucket.remove.mockResolvedValueOnce({ data: null, error: { status: 500 } });
    await submit();
    fresh.rpc.mockResolvedValueOnce(refused('password_needed'));
    fresh.auth.signInWithPassword.mockResolvedValue(refusal('invalid_credentials'));
    await submit();
    expect(screen.getByText(ERROR_MESSAGES.password_wrong)).toBeTruthy();
    expect(screen).toHavePathname('/delete-account');
    // And Sign in says why, because there is still an account.
    supabase.rpc.mockResolvedValue(refused('not_signed_in'));
    await advance(16_000);
    expect(screen.getByText(ERROR_MESSAGES.not_signed_in)).toBeTruthy();
  });

  it('does not ask them to sign in again when the app notices first', async () => {
    await openIt();
    const last = pending<RpcReply>();
    fresh.rpc.mockResolvedValueOnce(remove('a')).mockReturnValueOnce(last.promise);
    await submit();
    expect(screen.getByText('Deleting')).toBeTruthy();
    expect(screen.queryByLabelText('Back')).toBeNull();
    supabase.rpc.mockResolvedValue(refused('not_signed_in'));
    await advance(16_000);
    expect(screen).toHavePathname('/sign-in');
    expect(screen.queryByText(ERROR_MESSAGES.not_signed_in)).toBeNull();
    await act(async () => last.resolve(remove()));
    await settle();
    expect(screen).toHavePathname('/sign-in');

    // The next person is told as usual.
    supabase.rpc.mockResolvedValue(ok(unpaired()));
    await type('Email', email);
    await press('Sign in');
    supabase.rpc.mockResolvedValue(refused('not_signed_in'));
    await act(async () => emitAppState('background'));
    await act(async () => emitAppState('active'));
    await settle();
    expect(screen.getByText(ERROR_MESSAGES.not_signed_in)).toBeTruthy();
  });
});

describe('an invite link', () => {
  const LINK = 'proxima://enter-code?code=K7M42RXH';
  const KEY = 'proxima.invite.v1';
  let alert: jest.SpyInstance;
  beforeEach(() => {
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    alert.mockClear();
  });

  async function tap(path = LINK, initial = false) {
    let answer = '';
    await act(async () => {
      answer = redirectSystemPath({ path, initial });
    });
    await settle();
    return answer;
  }
  const code = () => screen.getByLabelText('Code');
  const signIn = async () => {
    await act(async () => emitAuth('SIGNED_IN', fakeSession()));
    await settle();
  };
  const closeApp = () => cleanup();

  // Nothing is left for the next test.
  afterEach(async () => {
    await cleanup();
    resetFakes({ session: fakeSession() });
    await renderRouter('./src/app', { initialUrl: '/' });
    await settle();
  });

  it.each([
    'proxima://check-email?email=victim%40example.com',
    'proxima://forgot-password?email=a@b.c',
    'proxima://delete-account',
    'proxima://enter-code',
    'proxima:///settings',
    'https://example.com/home',
    'exp://192.168.0.2:8081/--/check-email?email=a@b.c',
  ])('opens nothing but the app for %s', (path) => {
    expect(redirectSystemPath({ path, initial: true })).toBe('/');
    expect(redirectSystemPath({ path, initial: false })).toBe('');
  });

  it('opens nothing by a bare path on a phone', () => {
    const dev = globalThis as unknown as { __DEV__: boolean };
    dev.__DEV__ = false;
    try {
      expect(redirectSystemPath({ path: '/check-email?email=a@b.c', initial: true })).toBe('/');
    } finally {
      dev.__DEV__ = true;
    }
  });

  it('closes nothing that is open', async () => {
    await open('/', unpaired());
    expect(await tap('proxima://enter-code?code=nonsense')).toBe('');
    expect(await tap('proxima://enter-code?code=nonsense', true)).toBe('/');
    expect(screen).toHavePathname('/home');
    expect(await AsyncStorage.getItem(KEY)).toBeNull();
  });

  it('fills the code in for someone solo, who taps Pair', async () => {
    await open('/', unpaired());
    expect(await tap()).toBe('');
    expect(screen).toHavePathname('/enter-code');
    expect(code()).toHaveDisplayValue('K7M4-2RXH');
    expect(supabase.rpc).not.toHaveBeenCalledWith('redeem_invite', expect.anything());
    expect(await AsyncStorage.getItem(KEY)).toBeNull();
    // Tapped again after they changed it.
    await type('Code', 'K7');
    await tap();
    expect(code()).toHaveDisplayValue('K7M4-2RXH');
    await press('Pair');
    expect(supabase.rpc).toHaveBeenCalledWith('redeem_invite', { p_code: 'K7M42RXH' });
  });

  it('is empty when the page is opened by hand later', async () => {
    await open('/', unpaired());
    await tap();
    await press('Back');
    await press('Invite');
    await press('I have a code');
    expect(code()).toHaveDisplayValue('');
  });

  it('tells someone paired, over whatever they are writing', async () => {
    await open('/', paired());
    await press('Write');
    await type('A few words', 'half a thought');
    await tap();
    expect(alert).toHaveBeenCalledWith("You're already paired with Tolu.");
    expect(screen.getByLabelText('A few words')).toHaveDisplayValue('half a thought');
  });

  it('opens Sign up for someone new, and then the code', async () => {
    await tap(LINK, true);
    await open();
    await settle();
    // The app was started by it.
    expect(await tap(LINK)).toBe('');
    expect(screen).toHavePathname('/sign-up');
    expect(screen.getByText('Create your account first. Your code is kept.')).toBeTruthy();
    await signUp();
    await type('Code', '123456');
    await press('Confirm');
    expect(screen).toHavePathname('/enter-code');
    expect(code()).toHaveDisplayValue('K7M4-2RXH');
    await press('Back');
    expect(screen).toHavePathname('/home');
  });

  it('works for a guest, and for someone who signs in instead', async () => {
    await open();
    await skipSignIn('/');
    await tap();
    expect(screen).toHavePathname('/sign-up');
    await press('I already have an account');
    expect(screen.getByText('Your code is kept. Sign in, or create an account.')).toBeTruthy();
    await signIn();
    expect(screen).toHavePathname('/enter-code');
    expect(code()).toHaveDisplayValue('K7M4-2RXH');
  });

  it('survives closing the app between the link, the email and signing in', async () => {
    await open();
    await tap();
    expect(screen).toHavePathname('/sign-up');
    await closeApp();
    await open();
    expect(screen).toHavePathname('/sign-in');
    expect(screen.getByText('Your code is kept. Sign in, or create an account.')).toBeTruthy();
    supabase.auth.signInWithPassword.mockResolvedValueOnce(refusal('email_not_confirmed'));
    await type('Email', email);
    await type('Password', PASSWORD);
    await press('Sign in');
    await type('Code', '123456');
    await press('Confirm');
    expect(screen).toHavePathname('/enter-code');
    expect(code()).toHaveDisplayValue('K7M4-2RXH');
  });

  it('waits for a fresh answer, because the last pair may have ended', async () => {
    resetFakes({ session: fakeSession() });
    await secureSession.setItem('sb-test-auth-token', JSON.stringify(fakeSession()));
    // A new object each time, as from a server.
    supabase.rpc.mockImplementation(async () => ok(structuredClone(paired())));
    await open();
    await advance(3_000);
    await closeApp();
    supabase.rpc.mockResolvedValue(failed(0));
    await tap(LINK, true);
    await open();
    await advance(4_000);
    expect(screen.getByText(/^No internet/)).toBeTruthy();
    expect(alert).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(KEY)).not.toBeNull();
    supabase.rpc.mockResolvedValue(ok(unpaired()));
    await advance(16_000);
    expect(alert).not.toHaveBeenCalled();
    expect(screen).toHavePathname('/enter-code');
    expect(code()).toHaveDisplayValue('K7M4-2RXH');
  });

  it('leaves a half-typed sign-up as it is', async () => {
    await open();
    await press('Create an account');
    await type('Your name', 'Ada');
    await tap();
    expect(screen.getByLabelText('Your name')).toHaveDisplayValue('Ada');
    expect(screen.getByText('Create your account first. Your code is kept.')).toBeTruthy();
  });

  it('is forgotten after a day', async () => {
    const at = Date.now() - 24 * 60 * 60 * 1000;
    await open();
    await AsyncStorage.setItem(KEY, JSON.stringify({ code: 'K7M42RXH', at }));
    await closeApp();
    await open();
    expect(screen.queryByText(/Your code is kept/)).toBeNull();
  });

  it('is forgotten after signing out', async () => {
    await open('/', unpaired());
    await tap();
    await press('Back');
    await press('Settings');
    await press('Sign out');
    expect(screen).toHavePathname('/sign-in');
    expect(screen.queryByText(/Your code is kept/)).toBeNull();
    await signIn();
    expect(screen).toHavePathname('/home');
  });

  it('stays when the server ended the sign-in before it was opened', async () => {
    resetFakes({ session: fakeSession() });
    const first = pending<RpcReply>();
    supabase.rpc.mockReturnValueOnce(first.promise);
    await open();
    await tap();
    await act(async () => first.resolve(refused('not_signed_in')));
    await settle();
    expect(screen).toHavePathname('/sign-up');
  });

  it.each([
    ['solo', unpaired()],
    ['paired', paired()],
  ])('is old for good once it was opened, %s', async (_who, status) => {
    await open('/', status);
    await tap();
    await tap('proxima://enter-code?code=2222KKKK');
    const alerts = alert.mock.calls.length;
    await closeApp();
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 30 * 24 * 3600_000);
    await tap(LINK, true);
    await renderRouter('./src/app', { initialUrl: '/' });
    await settle();
    now.mockRestore();
    expect(screen).toHavePathname('/home');
    expect(alert).toHaveBeenCalledTimes(alerts);
  });

  it('does not tell someone paired again when Android hands out the old link', async () => {
    await open('/', paired());
    await tap();
    expect(alert).toHaveBeenCalledTimes(1);
    await closeApp();
    await tap(LINK, true);
    await renderRouter('./src/app', { initialUrl: '/' });
    await settle();
    expect(screen).toHavePathname('/home');
    expect(alert).toHaveBeenCalledTimes(1);
    // Tapped for real.
    await tap();
    expect(alert).toHaveBeenCalledTimes(2);
  });
});
