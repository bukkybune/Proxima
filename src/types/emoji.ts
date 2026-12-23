// The one rule for what counts as a single emoji. Owned by the architect: see
// docs/moods-and-pictures.md. The database has the same rule, and both sides test emoji-cases.ts.

const PICTOGRAPH =
  '[\\u00A9\\u00AE\\u203C\\u2049\\u2122\\u2139\\u2194-\\u2199\\u21A9\\u21AA\\u231A-\\u23FF\\u24C2' +
  '\\u25AA-\\u25FE\\u2600-\\u27BF\\u2934\\u2935\\u2B05-\\u2B55\\u3030\\u303D\\u3297\\u3299' +
  '\\u{1F004}\\u{1F0CF}\\u{1F170}-\\u{1F19A}\\u{1F201}-\\u{1F3FA}\\u{1F400}-\\u{1FAFF}]';

/** A picture, then maybe a colour or skin tone. Tags only follow the black flag, as in England's. */
const PART =
  '(?:\\u{1F3F4}[\\u{E0020}-\\u{E007E}]{1,6}\\u{E007F}|' +
  PICTOGRAPH +
  '(?:\\uFE0F|[\\u{1F3FB}-\\u{1F3FF}])?)';

/** A flag, a keycap, or up to four parts held together by joiners. Use it with the `u` flag. */
export const EMOJI_SOURCE =
  '(?:[\\u{1F1E6}-\\u{1F1FF}]{2}|[0-9#*]\\uFE0F?\\u20E3|' +
  `${PART}(?:\\u200D${PART}){0,3})`;

const ONE_EMOJI = new RegExp(`^${EMOJI_SOURCE}$`, 'u');

export function isEmoji(text: string): boolean {
  return ONE_EMOJI.test(text);
}

/** The six on Home, in the design's order. `label` is what a screen reader says. */
export const QUICK_MOODS = [
  { emoji: '😊', label: 'Happy' },
  { emoji: '😴', label: 'Sleepy' },
  { emoji: '😩', label: 'Stressed' },
  { emoji: '🥰', label: 'Loved' },
  { emoji: '🤒', label: 'Sick' },
  { emoji: '🔥', label: 'On it' },
] as const;
