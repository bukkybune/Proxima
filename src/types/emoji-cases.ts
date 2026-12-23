// Run by the app tests against emoji.ts and by the database tests against private.is_emoji.

export const EMOJI: [name: string, text: string][] = [
  ['a face', '😊'],
  ['a heart with its colour selector', '❤\ufe0f'],
  ['a heart without one', '❤'],
  ['a skin tone', '👋🏿'],
  ['a flag', '🇳🇬'],
  ['a flag made of tags', '🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}'],
  ['a flag made with a joiner', '🏳\ufe0f\u200d🌈'],
  ['a keycap', '1\ufe0f\u20e3'],
  ['a keycap without the selector', '#\u20e3'],
  ['a job with a skin tone', '👩🏽\u200d💻'],
  ['a family of four', '👨\u200d👩\u200d👧\u200d👦'],
  ['a kiss with two skin tones', '👩🏽\u200d❤\ufe0f\u200d💋\u200d👨🏿'],
  ['a person facing right', '🏃🏽\u200d♀\ufe0f\u200d➡\ufe0f'],
  ['the newest block', '\u{1fae0}'],
];

export const NOT_EMOJI: [name: string, text: string][] = [
  ['nothing', ''],
  ['a letter', 'a'],
  ['a digit', '1'],
  ['two emoji', '🔥🔥'],
  ['an emoji and a letter', '🔥a'],
  ['a space before', ' 🔥'],
  ['a line break after', '🔥\n'],
  ['only a joiner', '\u200d'],
  ['only a selector', '\ufe0f'],
  ['only a skin tone', '🏽'],
  ['half a flag', '🇳'],
  ['a joiner at the end', '🔥\u200d'],
  ['five joined', '👨\u200d👩\u200d👧\u200d👦\u200d👦'],
  ['a direction change', '\u202e🔥'],
  ['markup', '<b>'],
  ['a long text', '🔥'.repeat(2000)],
];
