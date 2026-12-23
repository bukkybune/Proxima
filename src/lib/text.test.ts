import { isBlank, isSameEmoji, lastEmoji, readWords } from '@/lib/text';
import { EMOJI, NOT_EMOJI } from '@/types/emoji-cases';

it.each(EMOJI)('finds %s in what was typed', (_name, emoji) => {
  expect(lastEmoji(`so ${emoji}!`)).toBe(emoji);
});

it('keeps the last of several', () => {
  expect(lastEmoji('😊🔥')).toBe('🔥');
  expect(lastEmoji('😊 and 👩🏽\u200d💻')).toBe('👩🏽\u200d💻');
});

it.each(NOT_EMOJI.filter(([, text]) => !/\p{Extended_Pictographic}/u.test(text)))(
  'finds nothing in %s',
  (_name, text) => {
    expect(lastEmoji(text)).toBeNull();
  }
);

it('ignores the colour selector when comparing', () => {
  expect(isSameEmoji('❤\ufe0f', '❤')).toBe(true);
  expect(isSameEmoji('😊', '😴')).toBe(false);
});

it('tidies words', () => {
  expect(readWords('  second \n coffee ')).toEqual({ ok: true, words: 'second coffee' });
});

it.each([' ', '\u200b\u3164', '\ue000\uf8ff', '\u{f0000}\u{10ffff}', '\u{1d159}', '\u200d\ufe0f'])(
  'counts invisible text %j as empty',
  (text) => {
    expect(isBlank(text)).toBe(true);
    expect(readWords(text)).toEqual({ ok: true, words: null });
  }
);

it('does not count visible text as empty', () => {
  expect(isBlank('❤\ufe0f')).toBe(false);
  expect(isBlank('می\u200cخواهم')).toBe(false);
});

it('counts an emoji as one', () => {
  expect(readWords('😊'.repeat(40))).toMatchObject({ ok: true });
  expect(readWords('😊'.repeat(41))).toEqual({ ok: false, error: 'words_too_long' });
});
