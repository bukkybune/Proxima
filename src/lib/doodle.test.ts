import { addStroke, cleanDoodle, isFull, pointsIn, strokePath, thin } from '@/lib/doodle';

describe('a line', () => {
  it('is a dot, a straight line, a soft curve and a sharp corner', () => {
    expect(strokePath([5, 6])).toBe('M5 6m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0');
    expect(strokePath([0, 0, 100, 0])).toBe('M0 0L100 0');
    // Rounded from 40 before it.
    expect(strokePath([0, 0, 100, 0, 200, 20])).toBe('M0 0L60 0Q100 0 139.2 7.8L200 20');
    expect(strokePath([0, 0, 100, 0, 100, 100])).toBe('M0 0L92 0Q100 0 100 8L100 100');
    // The same place twice is nothing to divide by.
    expect(strokePath([1, 1, 1, 1, 1, 1])).not.toMatch(/NaN|Infinity/);
  });

  it('loses the points it does not need, and keeps its shape and its ends', () => {
    expect(thin([0, 0, 50, 1, 100, 0, 100, 50, 101, 100])).toEqual([0, 0, 100, 0, 101, 100]);
    expect(thin([7, 7])).toEqual([7, 7]);
    const round = Array.from({ length: 200 }, (_, i) => [
      Math.round(500 + 200 * Math.cos(i / 31.7)),
      Math.round(300 + 200 * Math.sin(i / 31.7)),
    ]).flat();
    const kept = thin(round);
    expect(kept.length).toBeLessThan(round.length / 5);
    expect(kept.slice(0, 2)).toEqual(round.slice(0, 2));
    expect(kept.slice(-2)).toEqual(round.slice(-2));
  });
});

describe('the limits', () => {
  /** Up and down, so that no point can go. */
  const zigzag = (count: number) =>
    Array.from({ length: count }, (_, i) => [i % 1000, i % 2 ? 500 : 0]).flat();

  it('takes 40 lines and 1000 points, and nothing after that', () => {
    let lines = cleanDoodle([]);
    for (let i = 0; i < 45; i += 1) lines = addStroke(lines, 1, [i, i]);
    expect(lines).toHaveLength(40);
    expect(isFull(lines)).toBe(true);

    const long = addStroke(addStroke([], 0, zigzag(900)), 1, zigzag(300));
    expect(pointsIn(long)).toBe(1000);
    expect(isFull(long)).toBe(true);
    expect(addStroke(long, 0, [1, 1])).toBe(long);
    expect(cleanDoodle(long)).toEqual(long);
  });
});

it('draws only what is right, whatever came', () => {
  const good = [0, 0, 0, 1000, 600];
  const odd = [
    [2, 1, 1],
    [0, 1],
    [0, 1, 1, 1],
    [0, 1001, 1],
    [0, 1, 601],
    [0, -1, 1],
    [0, 1.5, 1],
    [0, '1', 1],
    [0, null, 1],
    [0, NaN, 1],
    'M0 0',
    null,
    {},
    [],
  ];
  expect(cleanDoodle([...odd, good])).toEqual([good]);
  for (const value of [null, undefined, 'x', 5, {}, { length: 1, 0: good }]) {
    expect(cleanDoodle(value)).toEqual([]);
  }
  expect(cleanDoodle(Array(60).fill(good))).toHaveLength(40);
});
