import { cleanInviteCode, codeInLink, formatInviteCode, inviteMessage } from '@/lib/invite-code';

it('shows a code in two halves', () => {
  expect(formatInviteCode('K7M42RXH')).toBe('K7M4-2RXH');
});

it.each(['K7M42RXH', 'K7M4-2RXH', ' k7m4 2rxh', 'k7m4\u20132rxh\n', 'K7M4\u20112RXH'])(
  'cleans %j',
  (input) => {
    expect(cleanInviteCode(input)).toBe('K7M42RXH');
  }
);

it('leaves wrong characters for the server to refuse', () => {
  expect(cleanInviteCode('abc!')).toBe('ABC!');
});

const HOUR = 60 * 60 * 1000;

it('finds the code in a whole pasted invite', () => {
  expect(cleanInviteCode(inviteMessage('K7M42RXH', 5 * HOUR))).toBe('K7M42RXH');
  expect(cleanInviteCode('my code: k7m4\u20112rxh.')).toBe('K7M42RXH');
});

it.each([
  [24 * HOUR - 1, '23 hours'],
  [2 * HOUR, '2 hours'],
  [2 * HOUR - 1, '1 hour'],
  [HOUR - 1, 'less than an hour'],
  [-1, 'less than an hour'],
])('says how long the code works with %p ms left', (msLeft, expected) => {
  expect(inviteMessage('K7M42RXH', msLeft)).toBe(
    'Pair with me on Proxima: https://bukkybune.github.io/proxima/#K7M4-2RXH\n' +
      `Or type this code in the app: K7M4-2RXH. It stops working in ${expected}.`
  );
});

it.each([
  ['proxima://enter-code?code=K7M42RXH', 'K7M42RXH'],
  ['proxima://enter-code?code=k7m4-2rxh', 'K7M42RXH'],
  ['exp://192.168.0.2:8081/--/enter-code?code=K7M42RXH', 'K7M42RXH'],
  ['/enter-code?from=page&code=K7M42RXH#top', 'K7M42RXH'],
  ['proxima://enter-code?code=', null],
  ['proxima://enter-code?code=K7M42RX', null],
  ['proxima://enter-code?code=K7M42RXH2', null],
  ['proxima://enter-code?code=AAAA0000', null],
  ['proxima://enter-code?code=%E0%A4%A', null],
  ['proxima://enter-code?code=../settings', null],
  ['proxima://enter-code?name=K7M42RXH', null],
  ['proxima://enter-code', undefined],
  ['proxima://', undefined],
  ['proxima://home?code=K7M42RXH', undefined],
  ['proxima://not-enter-code?code=K7M42RXH', undefined],
])('reads the link %s', (url, expected) => {
  expect(codeInLink(url)).toBe(expected);
});
