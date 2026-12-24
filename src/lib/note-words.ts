import { dayLabel, dayOf, formatDay, formatTime, parseTimestamp } from '@/lib/dates';
import { ONLY_YOU } from '@/lib/goal-words';
import type { Envelope, Note } from '@/types/notes';

const phoneDay = (iso: string) => dayOf(parseTimestamp(iso));

/** "February 14 at 3:00 PM" or "today at 3:00 PM", on this phone's calendar and clock. */
export function openMoment(opensAt: string, today: string): string {
  const day = phoneDay(opensAt);
  return `${day === today ? 'today' : formatDay(day, today)} at ${formatTime(opensAt)}`;
}

/** After "until": "February 14, 3:00 PM" or "3:00 PM today". */
export function untilMoment(opensAt: string, today: string): string {
  const day = phoneDay(opensAt);
  const time = formatTime(opensAt);
  return day === today ? `${time} today` : `${formatDay(day, today)}, ${time}`;
}

/** Under the words: who and when. `name` is "You" for their own. */
export function noteLines(note: Note, name: string, today: string, isPaired: boolean): string[] {
  const day = phoneDay(note.at);
  const time = day === today ? formatTime(note.at) : dayLabel(day, today);
  if (note.waiting && note.opens_at) return [`sealed until ${untilMoment(note.opens_at, today)}`];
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

export const tooEarly = ({ opens_at }: Envelope, today: string): string =>
  `Nice try. It opens ${openMoment(opens_at, today)}.`;
