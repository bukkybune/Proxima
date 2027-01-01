import { DOODLE, type Doodle } from '@/types/notes';

// A stroke is its points in one row: x, y, x, y, on a sheet of DOODLE. While the finger is down this
// runs beside the screen, not with the rest of the app.

/** How far a point may be from the line without it, before it is needed. */
const THIN = 3;
/** Curves are rounded from this far before a point, and sharp corners hardly. */
const SOFT = 40;
const SHARP = 8;

const tidy = (value: number): number => {
  'worklet';
  return Math.round(value * 10) / 10;
};

export function startOf(points: number[]): string {
  'worklet';
  return `M${points[0]} ${points[1]}`;
}

/** The way around the point before the one at `i`, which has to be known for it. */
export function cornerBefore(points: number[], i: number): string {
  'worklet';
  const [ax, ay, x, y, bx, by] = points.slice(i * 2 - 4, i * 2 + 2);
  const before = Math.hypot(x - ax, y - ay) || 1;
  const after = Math.hypot(bx - x, by - y) || 1;
  const bend = ((x - ax) * (bx - x) + (y - ay) * (by - y)) / (before * after);
  const most = bend < 0.5 ? SHARP : SOFT;
  const [near, far] = [Math.min(0.5, most / before), Math.min(0.5, most / after)];
  const from = `${tidy(x + (ax - x) * near)} ${tidy(y + (ay - y) * near)}`;
  return `L${from}Q${x} ${y} ${tidy(x + (bx - x) * far)} ${tidy(y + (by - y) * far)}`;
}

/** With round ends, the shortest line there is looks like a dot. */
export function endOf(points: number[]): string {
  'worklet';
  return points.length === 2 ? 'l.1 0' : `L${points.at(-2)} ${points.at(-1)}`;
}

export function strokePath(points: number[]): string {
  'worklet';
  let path = startOf(points);
  // A dot is a little wider than a line, or eyes would hardly be seen.
  if (points.length === 2) return `${path}m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0`;
  for (let i = 2; i < points.length / 2; i += 1) path += cornerBefore(points, i);
  return path + endOf(points);
}

/** Leaves out every point that the line does not need. */
export function thin(points: number[]): number[] {
  'worklet';
  const last = points.length / 2 - 1;
  if (last < 2) return points.slice();
  const isKept: boolean[] = [true];
  isKept[last] = true;
  const parts = [[0, last]];
  while (parts.length > 0) {
    const [from, to] = parts.pop()!;
    const [ax, ay] = [points[from * 2], points[from * 2 + 1]];
    const [dx, dy] = [points[to * 2] - ax, points[to * 2 + 1] - ay];
    const length = dx * dx + dy * dy;
    let most = THIN;
    let farthest = -1;
    for (let i = from + 1; i < to; i += 1) {
      const [px, py] = [points[i * 2] - ax, points[i * 2 + 1] - ay];
      const along = length === 0 ? 0 : Math.min(1, Math.max(0, (px * dx + py * dy) / length));
      const away = Math.hypot(px - along * dx, py - along * dy);
      if (away > most) {
        most = away;
        farthest = i;
      }
    }
    if (farthest > 0) {
      isKept[farthest] = true;
      parts.push([from, farthest], [farthest, to]);
    }
  }
  return points.filter((_, i) => isKept[Math.floor(i / 2)]);
}

export const pointsIn = (doodle: Doodle): number =>
  doodle.reduce((sum, stroke) => sum + (stroke.length - 1) / 2, 0);

/** With fewer points left than this, hardly a line fits. */
const LEAST = 20;

export const isFull = (doodle: Doodle): boolean =>
  doodle.length >= DOODLE.strokes || pointsIn(doodle) > DOODLE.points - LEAST;

/** As much of it as fits. */
export function addStroke(doodle: Doodle, color: number, points: number[]): Doodle {
  if (isFull(doodle) || points.length < 2) return doodle;
  const room = DOODLE.points - pointsIn(doodle);
  return [...doodle, [color, ...thin(points).slice(0, room * 2)]];
}

function isStroke(value: unknown): value is number[] {
  if (!Array.isArray(value) || value.length < 3 || value.length % 2 === 0) return false;
  const isIn = (number: unknown, most: number) =>
    Number.isInteger(number) && (number as number) >= 0 && (number as number) <= most;
  return value.every((number, i) =>
    isIn(number, i === 0 ? 1 : i % 2 === 1 ? DOODLE.width : DOODLE.height)
  );
}

/** What can be drawn of it, whatever came. Never trusted, although the database checked it. */
export function cleanDoodle(value: unknown): Doodle {
  if (!Array.isArray(value)) return [];
  const clean: Doodle = [];
  let points = 0;
  for (const stroke of value.slice(0, DOODLE.strokes)) {
    if (!isStroke(stroke)) continue;
    points += (stroke.length - 1) / 2;
    if (points > DOODLE.points) break;
    clean.push(stroke);
  }
  return clean;
}
