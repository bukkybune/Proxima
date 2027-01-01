import { chance, goalFacts, hasFreeSide, memoryDay, memoryRows, vary, type MemoryRow } from '@/lib/memory-rows';
import type { GoalMemory, Memory, MoodMemory, PictureMemory } from '@/types/memories';

const TODAY = '2026-12-24';

/** At noon on this phone. */
const noon = (day: string) => new Date(`${day}T12:00:00`).toISOString();
const picture = (id: string, day = TODAY): PictureMemory => ({
  kind: 'picture',
  id,
  at: noon(day),
  mine: true,
  shared: true,
  caption: null,
});
const mood = (id: string, day = TODAY): MoodMemory => ({
  kind: 'mood',
  id,
  at: noon(day),
  mine: true,
  shared: true,
  emoji: '🔥',
  words: null,
});
const goal = (id: string, rest: Partial<GoalMemory> = {}, day = TODAY): GoalMemory => ({
  kind: 'goal',
  id,
  at: noon(day),
  mine: true,
  shared: true,
  title: 'Save money',
  weeks: 5,
  todos: 14,
  pictures: [],
  ...rest,
});

/** `beside A m1 m2`, `pictures b c`, `moods m3`: capitals are large pictures. */
function shape(rows: MemoryRow[]): string[] {
  const name = ({ picture: { id }, isLarge }: { picture: PictureMemory; isLarge: boolean }) =>
    isLarge ? id.toUpperCase() : id;
  return rows.map((row) => {
    if (row.type === 'label') return row.text;
    if (row.type === 'goal') return `goal ${row.goal.id}`;
    if (row.type === 'question') return `question ${row.question.id}`;
    const pictures = row.type === 'beside' ? [row.placed] : row.type === 'pictures' ? row.placed : [];
    const moods = row.type === 'pictures' ? [] : row.moods;
    return [row.type, ...pictures.map(name), ...moods.map(({ id }) => id)].join(' ');
  });
}
const layout = (entries: Memory[], isNarrow = false) => shape(memoryRows(entries, TODAY, isNarrow));
const pictures = (ids: string) => [...ids].map((id) => picture(id));
const moods = (count: number) => Array.from({ length: count }, (_, i) => mood(`m${i + 1}`));

it.each([
  ['one picture', [...pictures('a')], ['pictures A']],
  ['one mood', moods(1), ['moods m1']],
  ['two pictures', pictures('ab'), ['pictures a b']],
  ['three pictures', pictures('abc'), ['pictures a b', 'pictures C']],
  ['a picture and a mood', [...pictures('a'), ...moods(1)], ['beside A m1']],
  ['a picture and four moods', [...pictures('a'), ...moods(4)], ['beside A m1 m2', 'moods m3 m4']],
  ['six moods', moods(6), ['moods m1 m2 m3 m4', 'moods m5 m6']],
  [
    'ten things',
    [...pictures('abcd'), ...moods(6)],
    ['beside A m1 m2', 'moods m3 m4 m5 m6', 'pictures b c', 'pictures d'],
  ],
  [
    'a goal, whatever the order',
    [...moods(1), ...pictures('a'), goal('g')],
    ['goal g', 'beside A m1'],
  ],
])('lays out a day with %s', (_name, entries: Memory[], rows) => {
  expect(layout(entries)).toEqual(['today', ...rows]);
});

it('puts things under each other when text is large', () => {
  expect(layout([...pictures('abc'), ...moods(3)], true)).toEqual([
    'today',
    'pictures A',
    'moods m1 m2',
    'moods m3',
    'pictures B',
    'pictures C',
  ]);
});

it('names the days, and changes side from one day to the next', () => {
  const rows = memoryRows(
    ['2026-12-24', '2026-12-23', '2026-12-22', '2025-12-31'].map((day) => picture(day, day)),
    TODAY
  );
  const labels = rows.flatMap((row) => (row.type === 'label' ? [row] : []));
  expect(labels.map(({ text }) => text)).toEqual([
    'today',
    'yesterday',
    'December 22',
    'December 31, 2025',
  ]);
  expect(labels[0].side).not.toBe(labels[1].side);
  expect(labels[0].side).toBe(labels[2].side);
  expect(labels.map(({ isFirst }) => isFirst)).toEqual([true, false, false, false]);
});

it('uses the day on this phone, also just after midnight', () => {
  const late = { ...picture('a'), at: new Date(2026, 11, 24, 0, 0, 1).toISOString() };
  expect(memoryDay(late)).toBe('2026-12-24');
});

it('knows a day that is all private, and where there is room for a doodle', () => {
  const hidden = { shared: false };
  const rows = memoryRows(
    [
      { ...picture('a'), ...hidden },
      { ...mood('m'), ...hidden },
      { ...picture('b', '2026-12-23'), ...hidden },
      { ...picture('c', '2026-12-23'), mine: false },
      picture('d', '2026-12-22'),
    ],
    TODAY
  );
  const labels = rows.flatMap((row) => (row.type === 'label' ? [row] : []));
  expect(labels.map(({ isPrivateDay }) => isPrivateDay)).toEqual([true, false, false]);
  // The last day has one picture, and a doodle beside that.
  expect(labels.map(({ doodle }) => doodle === null)).toEqual([false, false, true]);
  expect(rows.map((row) => row.type !== 'label' && hasFreeSide(row))).toEqual([
    ...[false, false, false, false, false],
    true,
  ]);
});

it('moves nothing when older days arrive or the page is loaded again', () => {
  const first = [picture('a'), mood('m'), picture('b')];
  const older = [picture('c', '2026-12-23'), goal('g', {}, '2026-12-22')];
  const before = memoryRows(first, TODAY);
  const after = memoryRows([...first, ...older], TODAY);
  expect(after.slice(0, before.length)).toEqual(before);
  expect(new Set(after.map(({ key }) => key)).size).toBe(after.length);
});

it('varies within bounds, always the same for the same entry', () => {
  const turns = Array.from({ length: 200 }, (_, i) => vary(`id-${i}`, 'turn', -3, 3));
  expect(Math.min(...turns)).toBeGreaterThanOrEqual(-3);
  expect(Math.max(...turns)).toBeLessThan(3);
  // Neighbours really differ.
  expect(new Set(turns.map((turn) => Math.round(turn))).size).toBeGreaterThan(5);
  expect(chance('a')).toBe(chance('a'));
});

it.each([
  [{ weeks: 5, todos: 14, shared: true }, '5 weeks, 14 to-dos, 1 very proud friend'],
  [{ weeks: 1, todos: 1, shared: false }, '1 week, 1 to-do'],
  [{ weeks: 0, todos: 0, shared: true }, '1 very proud friend'],
  [{ weeks: 0, todos: 0, shared: false }, ''],
])('tells what there is about a goal: %j', (rest, line) => {
  expect(goalFacts(goal('g', rest))).toBe(line);
});
