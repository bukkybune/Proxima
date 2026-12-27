import { dayWords, flagLine, longestWaiting, todoLine, weekWords } from '@/lib/goal-words';
import { goalOf, sideOf, todoOf } from '@/test/fake-supabase';

const MINE = { isMine: true, partner: 'Tolu' };
const THEIRS = { isMine: false, partner: 'Tolu' };
const SOLO = { isMine: true, partner: null };
const shown = goalOf('Get a job', []);
const hidden = goalOf('Get a job', [], { shared: false });

it('says a day, or nothing', () => {
  expect(dayWords(5)).toBe('by Friday');
  expect(dayWords(null)).toBeNull();
});

it.each([
  ['own, open', todoOf('a', { day: 5 }), shown, MINE, 'by Friday, for Get a job'],
  ['own, open, no day', todoOf('a'), shown, MINE, 'for Get a job'],
  ['own, open, for no goal', todoOf('a'), null, MINE, null],
  ['private', todoOf('a', { shared: false, day: 1 }), hidden, MINE, 'by Monday, only you see this, for Get a job'],
  ['private, for no goal', todoOf('a', { shared: false }), null, MINE, 'only you see this'],
  ['solo', todoOf('a', { shared: false }), hidden, SOLO, 'for Get a job'],
  ['own, waiting', todoOf('a', { state: 'waiting' }), shown, MINE, 'waiting for Tolu'],
  ['theirs, open', todoOf('a', { day: 7 }), shown, THEIRS, 'by Sunday, for Get a job'],
  ['theirs, waiting', todoOf('a', { state: 'waiting' }), shown, THEIRS, "Tolu says it's done"],
  ['checked by them', todoOf('a', { state: 'done', checked_by: 'them' }), shown, MINE, 'Tolu checked it'],
  ['checked by me', todoOf('a', { state: 'done', checked_by: 'me' }), shown, THEIRS, 'you checked it'],
  ['private and done', todoOf('a', { state: 'done', checked_by: 'me', shared: false }), hidden, MINE, 'you checked it, only you see this'],
  ['checked by someone gone', todoOf('a', { state: 'done' }), shown, SOLO, 'checked off'],
] as const)('%s', (_name, todo, goal, who, expected) => {
  expect(todoLine(todo, goal, who)).toBe(expected);
});

it.each([
  [0, 4, '4 to go and the week is yours', 'Tolu is getting started'],
  [1, 4, '3 to go and the week is yours', 'Tolu is on the way'],
  [2, 4, '2 to go and the week is yours', 'Tolu is halfway there'],
  [3, 4, '1 to go and the week is yours', 'Tolu is almost there'],
  [4, 4, 'The week is yours', 'Tolu did it all'],
])('beside the flag with %d of %d done', (done, total, own, theirs) => {
  const side = { ...sideOf(), done, total };
  expect(flagLine(side, false, MINE)).toBe(own);
  expect(flagLine(side, false, THEIRS)).toBe(theirs);
});

it('counts one that waits as on the way', () => {
  expect(flagLine({ ...sideOf(), total: 3 }, true, THEIRS)).toBe('Tolu is on the way');
});

it("says the week on Home, and leaves out a side with nothing", () => {
  const some = { ...sideOf(), done: 3, total: 5 };
  const nothing = sideOf();
  expect(weekWords(some, { ...some, done: 2 }, 'Tolu')).toBe('You 3 of 5, Tolu 2 of 5');
  expect(weekWords(some, nothing, 'Tolu')).toBe('You 3 of 5');
  expect(weekWords(nothing, some, 'Tolu')).toBe('Tolu 3 of 5');
  expect(weekWords(nothing, nothing, 'Tolu')).toBe('Add a to-do');
  const goalOnly = sideOf(goalOf('one', []));
  expect(weekWords(goalOnly, nothing, 'Tolu')).toBe('Add a to-do');
  expect(weekWords(goalOnly, null, null)).toBe('Add a to-do');
  expect(weekWords(some, null, null)).toBe('3 of 5');
  expect(weekWords(nothing, null, null)).toBe('Add a to-do');
});

it('finds the one that has waited longest', () => {
  const at = (hour: number) => `2026-12-23T${hour}:00:00.123456+00:00`;
  const side = sideOf(
    goalOf('one', [todoOf('late', { state: 'waiting', said_at: at(16) }), todoOf('open')]),
    goalOf('two', [todoOf('early', { state: 'waiting', said_at: at(12) })])
  );
  expect(longestWaiting(side)?.words).toBe('early');
  expect(longestWaiting(sideOf())).toBeNull();
  expect(longestWaiting(null)).toBeNull();
});
