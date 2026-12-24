import { dayLabel, dayOf, formatDay, formatTime, parseTimestamp } from '@/lib/dates';
import { ONLY_YOU } from '@/lib/goal-words';
import type { Envelope, Note } from '@/types/notes';

const phoneDay = (iso: string) => dayOf(parseTimestamp(iso));

/** "February 14", when something opens on this phone's calendar. */
export const openDay = (opensAt: string, today: string): string =>
  formatDay(phoneDay(opensAt), today);

/** Under the words: who and when. `name` is "You" for their own. */
export function noteLines(note: Note, name: string, today: string, isPaired: boolean): string[] {
  const day = phoneDay(note.at);
  const time = day === today ? formatTime(note.at) : dayLabel(day, today);
  if (note.waiting && note.opens_at) return [`sealed until ${openDay(note.opens_at, today)}`];
  const isSealed = note.opens_at !== null;
  const line = isSealed ? `${name}, sealed ${dayLabel(day, today)}` : `${name}, ${time}`;
  return note.mine && !note.shared && isPaired ? [line, ONLY_YOU] : [line];
}

/** For a screen reader, which does not see the marks of a quote or whose side it is on. */
export function sayNote(note: Note, name: string, lines: string[]): string {
  const quote = note.said_by ? `a quote, said by ${note.said_by}` : 'a quote';
  const when = lines.map((line) => line.replace(`${name}, `, ''));
  return [`${name} wrote`, note.words, ...(note.quote ? [quote] : []), ...when].join(', ');
}

export function tooEarly({ opens_at }: Envelope, today: string): string {
  const isToday = phoneDay(opens_at) === today;
  const when = isToday ? `today at ${formatTime(opens_at)}` : openDay(opens_at, today);
  return `Nice try. It opens ${when}.`;
}
