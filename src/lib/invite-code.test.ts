import { cleanInviteCode, formatInviteCode } from '@/lib/invite-code';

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
