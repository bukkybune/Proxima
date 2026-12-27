import { EMOJI_SOURCE, isEmoji, QUICK_MOODS } from './emoji';
import { EMOJI, NOT_EMOJI } from './emoji-cases';

it.each(EMOJI)('accepts %s', (_name, text) => expect(isEmoji(text)).toBe(true));
it.each(NOT_EMOJI)('refuses %s', (_name, text) => expect(isEmoji(text)).toBe(false));

it('accepts the six quick ones', () => {
  expect(QUICK_MOODS.map(({ emoji }) => emoji).filter((emoji) => !isEmoji(emoji))).toEqual([]);
});

it('finds each emoji whole in a longer text', () => {
  const found = `a${EMOJI.map(([, text]) => text).join(' b ')}`.match(new RegExp(EMOJI_SOURCE, 'gu'));
  expect(found).toEqual(EMOJI.map(([, text]) => text));
});
