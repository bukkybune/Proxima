import { dayLabel, dayNumber, dayOf, parseTimestamp } from '@/lib/dates';
import type { GoalMemory, Memory, MoodMemory, PictureMemory, QuestionMemory } from '@/types/memories';

// Puts memories on the page. Everything follows from the entry's id and its day, so nothing moves
// when more arrives.

type Side = 'left' | 'right';

export type PlacedPicture = {
  picture: PictureMemory;
  isLarge: boolean;
  side: Side;
};

/** One piece of the page that is drawn and dropped as a whole. */
export type MemoryRow = {
  key: string;
  /** Nobody else sees anything of this day, so its label says that once for all of it. */
  isPrivateDay: boolean;
} & (
  | {
      type: 'label';
      text: string;
      side: Side;
      turn: number;
      isFirst: boolean;
      /** Which one goes beside it, from 0 up to 1. Null when the next row has one already. */
      doodle: number | null;
    }
  | { type: 'goal'; goal: GoalMemory }
  | { type: 'question'; question: QuestionMemory; side: Side }
  /** A large picture with up to two moods on its other side. */
  | { type: 'beside'; placed: PlacedPicture; moods: MoodMemory[] }
  | { type: 'pictures'; placed: PlacedPicture[] }
  /** `isWide` gives large words more room. */
  | { type: 'moods'; moods: MoodMemory[]; side: Side; isWide: boolean }
);

type WithoutDay<Row> = Row extends MemoryRow ? Omit<Row, 'isPrivateDay'> : never;
type Row = WithoutDay<MemoryRow>;

/** A number from 0 up to 1 that is always the same for the same text. */
export function chance(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  }
  // Mixes the last letters in, or names that differ only there would look alike.
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return ((hash ^ (hash >>> 13)) >>> 0) / 2 ** 32;
}

/** From `low` to `high`, for one property of one entry. */
export const vary = (id: string, property: string, low: number, high: number) =>
  low + chance(`${property} ${id}`) * (high - low);

export const memoryDay = ({ at }: Memory): string => dayOf(parseTimestamp(at));

const BESIDE = 2;
const MOODS_IN_A_ROW = 4;

const inGroups = <Item>(items: Item[], size: number): Item[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size)
  );

/** `isNarrow` when large text leaves no room for things beside each other. */
export function memoryRows(entries: Memory[], today: string, isNarrow = false): MemoryRow[] {
  const days = new Map<string, Memory[]>();
  for (const entry of entries) {
    const day = memoryDay(entry);
    days.set(day, [...(days.get(day) ?? []), entry]);
  }
  return [...days].flatMap(([day, all], index) => {
    const isPrivateDay = all.every(({ mine, shared }) => mine && !shared);
    const rows = [
      ...all
        .filter((entry) => entry.kind === 'goal')
        .map((goal): Row => ({ type: 'goal', key: `goal ${goal.id}`, goal })),
      ...picturesAndMoods(
        day,
        all.filter((entry) => entry.kind === 'picture'),
        all.filter((entry) => entry.kind === 'mood'),
        isNarrow
      ),
      ...all
        .filter((entry) => entry.kind === 'question')
        .map((question, i): Row => ({
          type: 'question',
          key: `question ${question.id}`,
          question,
          side: i % 2 === 0 ? otherSide(sideOf(day)) : sideOf(day),
        })),
    ];
    const first = label(day, today, index === 0, !hasFreeSide(rows[0]));
    return [first, ...rows].map((row): MemoryRow => ({ ...row, isPrivateDay }));
  });
}

/** Left and right in turn. */
const sideOf = (day: string): Side => (dayNumber(day) % 2 === 0 ? 'left' : 'right');
const otherSide = (side: Side): Side => (side === 'left' ? 'right' : 'left');

/** Whether one side has nothing on it, so that a doodle fits there without touching any words. */
export function hasFreeSide(row: Row): boolean {
  if (row.type === 'pictures') return row.placed.length === 1;
  return row.type === 'moods' && row.moods.length < MOODS_IN_A_ROW;
}

function label(day: string, today: string, isFirst: boolean, hasDoodle: boolean): Row {
  const side = sideOf(day);
  const turn = vary(day, 'label', 2, 3) * (side === 'left' ? -1 : 1);
  // Another one every day.
  const doodle = hasDoodle ? (dayNumber(day) % 3) / 3 : null;
  return { type: 'label', key: `label ${day}`, text: dayLabel(day, today), side, turn, isFirst, doodle };
}

function picturesAndMoods(
  day: string,
  pictures: PictureMemory[],
  moods: MoodMemory[],
  isNarrow: boolean
): Row[] {
  const side = sideOf(day);
  const large = (picture: PictureMemory, on: Side): PlacedPicture => ({
    picture,
    isLarge: true,
    side: on,
  });
  const alone = (placed: PlacedPicture): Row => ({
    type: 'pictures',
    key: `pictures ${placed.picture.id}`,
    placed: [placed],
  });
  const moodRows = (some: MoodMemory[]) =>
    inGroups(some, isNarrow ? BESIDE : MOODS_IN_A_ROW).map(
      (group): Row => ({
        type: 'moods',
        key: `moods ${group[0].id}`,
        moods: group,
        side,
        isWide: isNarrow,
      })
    );

  if (isNarrow) {
    const [first, ...rest] = pictures.map((picture, i) =>
      alone(large(picture, i % 2 === 0 ? side : otherSide(side)))
    );
    return [...(first ? [first] : []), ...moodRows(moods), ...rest];
  }

  const hasBeside = pictures.length > 0 && moods.length > 0;
  const rows: Row[] = [];
  if (hasBeside) {
    const placed = large(pictures[0], side);
    const beside = moods.slice(0, BESIDE);
    rows.push({ type: 'beside', key: `beside ${placed.picture.id}`, placed, moods: beside });
  }
  rows.push(...moodRows(hasBeside ? moods.slice(BESIDE) : moods));
  for (const group of inGroups(hasBeside ? pictures.slice(1) : pictures, 2)) {
    if (group.length === 1) {
      // Without moods the odd one out is large. Beside a large one it stays small.
      const on = otherSide(side);
      const isOnly = pictures.length === 1;
      rows.push(alone({ ...large(group[0], isOnly ? side : on), isLarge: !hasBeside }));
    } else {
      rows.push({
        type: 'pictures',
        key: `pictures ${group[0].id}`,
        placed: group.map((picture, i) => ({
          picture,
          isLarge: false,
          side: i === 0 ? 'left' : 'right',
        })),
      });
    }
  }
  return rows;
}

/** The last line of a goal's page: only what there is. */
export function goalFacts({ weeks, todos, shared }: GoalMemory): string {
  const count = (n: number, one: string) => n > 0 && `${n} ${n === 1 ? one : `${one}s`}`;
  return [count(weeks, 'week'), count(todos, 'to-do'), shared && '1 very proud friend']
    .filter(Boolean)
    .join(', ');
}
