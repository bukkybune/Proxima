import { WIDGET_ART, widgetGap, widgetSvg, type WidgetArt } from '@/data/widget-art';

type Point = [x: number, y: number];

const PERSON = { jpeg: null, mood: '🔥' };
const art = (km: WidgetArt['km'], distance: string | null = null): WidgetArt => ({
  me: PERSON,
  them: PERSON,
  distance,
  km,
});
const miles = (count: number) => count / 0.621371;

/** Moves a point as one `transform` does. */
function moved([x, y]: Point, transform: string): Point {
  const steps = [...transform.matchAll(/(\w+)\(([^)]*)\)/g)].reverse();
  return steps.reduce<Point>(
    ([a, b], [, kind, text]) => {
      const [p, q = 0, r = 0] = text.split(' ').map(Number);
      if (kind === 'translate') return [a + p, b + q];
      if (kind === 'scale') return [a * p, b * p];
      const [cos, sin] = [Math.cos((p * Math.PI) / 180), Math.sin((p * Math.PI) / 180)];
      return [q + (a - q) * cos - (b - r) * sin, r + (a - q) * sin + (b - r) * cos];
    },
    [x, y]
  );
}

/** Points along a path of M and C with plain numbers. */
function along(path: string): Point[] {
  const numbers = path.match(/-?[\d.]+/g)!.map(Number);
  const all: Point[] = [];
  let [x0, y0] = numbers;
  for (let i = 2; i + 5 < numbers.length; i += 6) {
    const [x1, y1, x2, y2, x3, y3] = numbers.slice(i, i + 6);
    for (let t = 0; t <= 1; t += 0.02) {
      const on = (a: number, b: number, c: number, d: number) =>
        (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * d;
      all.push([on(x0, x1, x2, x3), on(y0, y1, y2, y3)]);
    }
    [x0, y0] = [x3, y3];
  }
  return all;
}

/** The pen around each heart, as it is drawn. */
function pens(svg: string): [Point[], Point[]] {
  const hearts = [...svg.matchAll(/<g transform="([^"]* 53 49\))">(.*?)<\/g>/g)];
  expect(hearts).toHaveLength(2);
  return hearts.map(([, transform, inside]) => {
    const path = inside.match(/<path d="(M49\.8[^"]*)"/)![1];
    return along(path).map((point) => moved(point, transform));
  }) as [Point[], Point[]];
}

/** The box of the words, in the air around the letters. */
function wordsOf(svg: string): Point[] {
  const group = svg.match(/<g transform="(translate[^"]*)" fill="#4A1F36">(.*?)<\/g>/)!;
  const last = Number([...group[2].matchAll(/translate\(([\d.]+) 0\)/g)].at(-1)![1]) + 8;
  const corners: Point[] = [];
  for (let x = 0; x <= last; x += 2) for (const y of [-13.5, -7, 0]) corners.push([x, y]);
  return corners.map((point) => moved(point, group[1]));
}

const closest = (one: Point[], other: Point[]) =>
  Math.min(...one.flatMap(([a, b]) => other.map(([c, d]) => Math.hypot(a - c, b - d))));

describe('how far apart the hearts are', () => {
  it('grows with the distance, clearly from step to step, and then stays', () => {
    const steps = [0, 5, 50, 300, 2_000, 6_000].map((count) => widgetGap(miles(count)));
    steps.slice(1).forEach((gap, i) => expect(gap - steps[i]).toBeGreaterThan(14));
    let last = widgetGap(0);
    for (let km = 6; km < 8_000; km = Math.ceil(km * 1.1)) {
      expect(widgetGap(km)).toBeGreaterThan(last);
      last = widgetGap(km);
    }
    expect(widgetGap(20_000)).toBe(widgetGap(miles(5_500)));
    // As wide as without a pair, which is the whole drawing.
    expect(widgetGap(20_000)).toBe(widgetGap('no pair'));
    // Anything strange is still a place to be.
    expect(widgetGap(1)).toBe(widgetGap(6));
    expect(widgetGap(-1)).toBe(widgetGap(0));
  });

  it('is in the middle when nobody knows', () => {
    const gap = widgetGap('unknown');
    expect(gap).toBeGreaterThan(widgetGap(6) + 30);
    expect(gap).toBeLessThan(widgetGap('no pair') - 30);
    expect(widgetSvg(art('unknown'))).toContain('stroke-dasharray="8 9"');
  });

  it('touches only for a kiss, without a line, and with a tiny heart', () => {
    const svg = widgetSvg(art(0, 'so close'));
    const [mine, theirs] = pens(svg);
    expect(closest(mine, theirs)).toBeLessThan(1);
    // They touch, and do not lie on each other.
    const reach = Math.max(...mine.map(([x]) => x)) - Math.min(...theirs.map(([x]) => x));
    expect(reach).toBeLessThan(8);
    expect(svg).not.toContain('dasharray');
    expect(svg).toContain('M10 18C4 14');
    expect(widgetSvg(art(6, '4 mi'))).not.toContain('M10 18C4 14');
  });
});

describe('at any distance', () => {
  const WORDS: [number, string][] = [
    [0, 'so close'],
    [6, '4 mi'],
    [6, '6 km'],
    [22, '14 mi'],
    [30, '30 km'],
    [100, '100 km'],
    [140, '90 mi'],
    [480, '300 mi'],
    [1_600, '1,000 mi'],
    [3_220, '2,000 mi'],
    [20_000, '20,000 km'],
  ];

  it.each(WORDS)('has room for the words at %i km, "%s"', (km, distance) => {
    const svg = widgetSvg(art(km, distance));
    const words = wordsOf(svg);
    for (const pen of pens(svg)) expect(closest(words, pen)).toBeGreaterThan(3);
    for (const [x, y] of words) {
      expect(x).toBeGreaterThan(2);
      expect(y).toBeGreaterThan(2);
      expect(y).toBeLessThan(WIDGET_ART.height - 2);
    }
  });

  it.each([0, 6, 80, 480, 3_220, 20_000, 'unknown', 'no pair'] as const)(
    'cuts nothing off and keeps one heart plainly higher (%s)',
    (km) => {
      const svg = widgetSvg(art(km));
      const [mine, theirs] = pens(svg);
      for (const [x, y] of [...mine, ...theirs]) {
        expect(x).toBeGreaterThan(1);
        expect(x).toBeLessThan(WIDGET_ART.width - 1);
        expect(y).toBeGreaterThan(1);
        expect(y).toBeLessThan(WIDGET_ART.height - 1);
      }
      const top = (pen: Point[]) => Math.min(...pen.map(([, y]) => y));
      expect(top(theirs) - top(mine)).toBeGreaterThan(18);
      expect(top(theirs) - top(mine)).toBeLessThan(27);
      // The moods, 46 wide and high, on the outer sides.
      const badges = [...svg.matchAll(/<g transform="translate\(([\d.]+) (\d+)\)"><path d="M24 0/g)];
      expect(badges).toHaveLength(2);
      for (const [, x, y] of badges) {
        expect(Number(x) + 46).toBeLessThanOrEqual(WIDGET_ART.width);
        expect(Number(y) + 46).toBeLessThanOrEqual(WIDGET_ART.height);
      }
      expect(Number(badges[1][1]) - Number(badges[0][1]) - 46).toBeGreaterThan(100);
      // The same size in every state.
      expect(svg.match(/scale\(0\.91\) rotate\(-?\d+ 53 49\)/g)).toHaveLength(2);
    }
  );

  it.each([6, 22, 80, 480, 3_220, 20_000, 'unknown', 'no pair'] as const)(
    'has a line that runs down from mine to theirs and touches neither (%s)',
    (km) => {
      const svg = widgetSvg(art(km));
      const [, d, place] = svg.match(/<path d="([^"]*)" transform="([^"]*)"[^>]*dasharray/)!;
      const points = [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) =>
        moved([Number(x), Number(y)], place)
      );
      const [start, end] = [points[0], points.at(-1)!];
      expect(end[1] - start[1]).toBeGreaterThan(typeof km === 'number' && km < 80 ? 3 : 12);
      for (const pen of pens(svg)) expect(closest([start, end], pen)).toBeGreaterThan(4);
    }
  );
});
