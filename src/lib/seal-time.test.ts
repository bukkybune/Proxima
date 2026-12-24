import {
  firstTime,
  hourAfter,
  isTooFar,
  minutesAfter,
  momentOf,
  otherHalf,
  partsOf,
} from '@/lib/seal-time';

const at = (hour: number, minutes = 0) => hour * 60 + minutes;
const written = (time: number) => {
  const { hour, minutes, half } = partsOf(time);
  return `${hour}:${minutes} ${half}`;
};

/** What a phone in that zone says, whatever zone this machine is in. */
const phoneIn = (timeZone: string) => (moment: number) => {
  const shown = new Date(moment).toLocaleString('sv-SE', { timeZone });
  return (moment - Date.parse(`${shown.replace(' ', 'T')}Z`)) / 60_000;
};
const CHICAGO = phoneIn('America/Chicago');
const LAGOS = phoneIn('Africa/Lagos');
const LONG_AGO = 0;
const moment = (day: string, time: number, phone = CHICAGO, now = LONG_AGO) =>
  new Date(momentOf(day, time, now, phone)).toISOString();

it.each([
  [0, '12:00 AM'],
  [at(9), '9:00 AM'],
  [at(12, 5), '12:05 PM'],
  [at(23, 55), '11:55 PM'],
])('writes %d minutes as %s', (time, text) => {
  expect(written(time)).toBe(text);
});

describe('the arrows', () => {
  it.each([
    [at(11), '12:00 PM', '10:00 AM'],
    [at(23), '12:00 AM', '10:00 PM'],
    [at(0), '1:00 AM', '11:00 PM'],
    [at(12, 30), '1:30 PM', '11:30 AM'],
  ])('go around the hours from %d', (time, up, down) => {
    expect(written(hourAfter(time, 1))).toBe(up);
    expect(written(hourAfter(time, -1))).toBe(down);
  });

  it('go around the minutes in fives, within the hour', () => {
    expect(written(minutesAfter(at(3, 55), 1))).toBe('3:00 AM');
    expect(written(minutesAfter(at(3), -1))).toBe('3:55 AM');
    expect(written(minutesAfter(at(23, 55), 1))).toBe('11:00 PM');
  });

  it('change AM to PM and back', () => {
    expect(written(otherHalf(at(0)))).toBe('12:00 PM');
    expect(otherHalf(otherHalf(at(15, 20)))).toBe(at(15, 20));
  });
});

describe('the first time', () => {
  const on = (hour: number, minutes: number, seconds = 0) =>
    written(firstTime('2026-12-24', '2026-12-24', new Date(2026, 11, 24, hour, minutes, seconds)));

  it('is 9:00 AM on another day', () => {
    expect(written(firstTime('2026-12-25', '2026-12-24'))).toBe('9:00 AM');
  });

  it.each([
    [on(18, 0), '6:05 PM'],
    [on(18, 0, 1), '6:10 PM'],
    [on(18, 4), '6:10 PM'],
    [on(11, 57), '12:05 PM'],
    [on(23, 48), '11:55 PM'],
    [on(23, 58), '11:55 PM'],
  ])('is at least five minutes away today: %s', (time, expected) => {
    expect(time).toBe(expected);
  });
});

describe('the moment', () => {
  it('is the same clock time at different moments in Chicago and Lagos', () => {
    expect(moment('2027-02-14', at(15))).toBe('2027-02-14T21:00:00.000Z');
    expect(moment('2027-07-04', at(15))).toBe('2027-07-04T20:00:00.000Z');
    expect(moment('2027-02-14', at(15), LAGOS)).toBe('2027-02-14T14:00:00.000Z');
    expect(moment('2027-02-14', 0, LAGOS)).toBe('2027-02-13T23:00:00.000Z');
  });

  it('is an hour later for a time that is skipped when clocks go forward', () => {
    expect(moment('2027-03-14', at(1, 55))).toBe('2027-03-14T07:55:00.000Z');
    // 3:30 AM on the new time.
    expect(moment('2027-03-14', at(2, 30))).toBe('2027-03-14T08:30:00.000Z');
    expect(moment('2027-03-14', at(3))).toBe('2027-03-14T08:00:00.000Z');
    expect(moment('2027-03-14', at(23, 55))).toBe('2027-03-15T04:55:00.000Z');
  });

  it('is the first that is still to come of a time that comes twice when clocks go back', () => {
    const [first, second] = ['2026-11-01T06:30:00.000Z', '2026-11-01T07:30:00.000Z'];
    const from = (now: string) => moment('2026-11-01', at(1, 30), CHICAGO, Date.parse(now));
    expect(from('2026-10-20T00:00:00Z')).toBe(first);
    expect(from('2026-11-01T06:45:00Z')).toBe(second);
    // Both have passed.
    expect(from('2026-11-01T08:00:00Z')).toBe(first);
    expect(moment('2026-11-01', at(2))).toBe('2026-11-01T08:00:00.000Z');
    expect(moment('2026-11-01', 0)).toBe('2026-11-01T05:00:00.000Z');
  });

  it('is what this phone shows', () => {
    const shown = new Date(momentOf('2027-02-14', at(15, 5)));
    expect([shown.getDate(), shown.getHours(), shown.getMinutes()]).toEqual([14, 15, 5]);
  });

  it('can be at most 366 days ahead', () => {
    const now = Date.parse('2027-03-01T12:00:00Z');
    expect(isTooFar(Date.parse('2028-03-01T12:00:00Z'), now)).toBe(false);
    expect(isTooFar(Date.parse('2028-03-01T12:05:00Z'), now)).toBe(true);
  });
});
