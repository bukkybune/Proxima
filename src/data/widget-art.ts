// The widget as one drawing, from the approved board. Owned by the architect: see docs/widget.md.
// Android draws it with AndroidSVG 1.4, so only plain shapes, one clip path for each heart and JPEGs as
// data. Check any change on a phone.

import { colors } from '@/components/theme';

/** What the drawing takes up. It is scaled to the widget as a whole, and never above 1. */
export const WIDGET_ART = { width: 378, height: 130 };

export type WidgetHeart = {
  /** A JPEG, as base64. Without one the heart is pink. */
  jpeg: string | null;
  mood: string | null;
  /** For a heart nobody is in yet. */
  isDashed?: boolean;
};

export type WidgetArt = {
  me: WidgetHeart;
  them: WidgetHeart;
  /** As `distanceWords().shown`. */
  distance: string | null;
  /** How far apart the hearts are: a distance as in the status, or none. Not in a pair, all the way. */
  km: number | 'unknown' | 'no pair';
};

const HEART =
  'M55.1 93.3C25.4 71 3.2 53 4.2 29.7C5.3 13.8 18 4.2 29.7 4.2C41.3 4.2 49.8 11.7 53 21.2C57.2 10.6 66.8 3.2 79.5 4.2C93.3 5.3 102.8 17 101.8 31.8C100.7 53 82.7 70 55.1 93.3Z';
const PEN_LINE =
  'M49.8 15.9C43.5 3.2 31.8 -3.2 20.1 0C5.3 4.2 -4.2 18 -2.1 35C1.1 57.2 25.4 78.4 53 100.7C82.7 78.4 107.1 57.2 108.1 32.9C109.2 14.8 97.5 0 80.6 -2.1C67.8 -3.2 58.3 4.2 54.1 17';
/** The hearts of the board, a little smaller, so that one can be up and one down. */
const SIZE = 0.91;
/** Mine is higher and theirs lower, as on Home, but not as far. */
const UP = 9;
const DOWN = 31;
/** How far the hearts lean: away from each other as on Home, and towards each other for the kiss. */
const TURNS = { apart: [-9, 8], kiss: [14, -10] } as const;
/** Between the two hearts, whatever is between them. */
const MIDDLE = WIDGET_ART.width / 2;
/** Where that line is, beside the widest part of both. */
const LINE_Y = (UP + DOWN) / 2 + 47;

/** The closest that is not "so close", and where the hearts are all the way apart: 5,000 miles. */
const NEAR_KM = 6;
const FAR_KM = 8_050;
/** From the middle of one heart to the middle of the other. */
const NEAR = 124;
const FAR = 240;
/** Here the curves of the two hearts just meet. */
const KISS = 101;

/** Each ten times farther is about as much more room, whether that is a town or an ocean. */
export function widgetGap(km: WidgetArt['km']): number {
  if (km === 'no pair') return FAR;
  if (km === 'unknown') return (NEAR + FAR) / 2;
  if (km <= 0) return KISS;
  const part = Math.log(km / NEAR_KM) / Math.log(FAR_KM / NEAR_KM);
  // A little slower at first, so that friends in one region are not half an ocean apart.
  return NEAR + (FAR - NEAR) * Math.min(Math.max(part, 0), 1) ** 1.3;
}

const BLOB =
  'M24 0C37 0 46 9.5 46 22C46 36 36.5 46 22 46C9 46 0 36.5 0 24C0 10 10 0 24 0Z';

/** Patrick Hand at 20, for every letter a distance can have: how wide it is, then its shape. */
const LETTERS: Record<string, [number, string]> = {
  ' ': [4.6, ''],
  ',': [4, 'M3 -1.5Q3 -0.2 2.6 0.9Q2.4 1.2 2.1 1.5Q1.9 1.8 1.6 1.8Q0.9 1.8 0.9 1.1Q0.9 0.8 1 0.6Q1.6 -0.1 1.6 -1.5Q1.7 -2.1 2.3 -2.1Q2.8 -2.1 3 -1.5Z'],
  '0': [9, 'M0.6 -6.3Q0.6 -9 1.6 -11Q2.1 -12.1 2.9 -12.7Q3.7 -13.3 4.8 -13.3Q6.3 -13.3 7.3 -11.2Q8.3 -9.2 8.3 -6.4Q8.3 -3.6 7.4 -1.8Q6.5 0 4.8 0Q0.6 0 0.6 -6.3ZM4.6 -1.8Q5.3 -1.8 5.8 -2.6Q6.3 -3.3 6.5 -4.2Q6.6 -5.2 6.6 -6.7Q6.6 -8.2 6.2 -9.8Q6 -10.8 5.6 -11.3Q5.2 -11.9 4.6 -11.9Q3.9 -11.9 3.3 -10.9Q2.3 -9.2 2.3 -6.4Q2.3 -4.6 3 -3.2Q3.7 -1.8 4.6 -1.8Z'],
  '1': [7.3, 'M6.3 -0.9Q6.3 0 5.3 0Q5 0 4.9 -0.2Q4.7 -0.3 4.7 -0.7L4.6 -5.8Q4.6 -8.3 4.7 -10.6Q4 -10 3.4 -9.2Q2.7 -8.4 2.5 -8.1Q2.3 -7.9 1.9 -7.6Q1.5 -7.4 1.2 -7.4Q0.9 -7.4 0.7 -7.6Q0.5 -7.8 0.5 -8.1Q0.5 -8.5 1 -9Q1.5 -9.6 4.5 -12.7Q4.9 -13.2 5.6 -13.2Q6 -13.2 6.2 -13Q6.4 -12.8 6.4 -12.5L6.3 -7.1Z'],
  '2': [9.4, 'M5.9 0 2.9 0Q2.7 0 2.5 0Q0.5 0 0.5 -0.8Q0.5 -1.3 0.7 -1.8Q0.9 -2.3 1.1 -2.5Q1.3 -2.7 1.8 -3.3Q2.4 -3.9 2.6 -4.1Q2.9 -4.4 4.1 -5.6Q5.3 -6.7 5.9 -7.6Q6.5 -8.5 6.5 -9.6Q6.5 -11.1 5.2 -11.6Q4.9 -11.7 4.5 -11.7Q3.6 -11.7 2.8 -11Q2.4 -10.7 2.1 -10.7Q1.9 -10.7 1.8 -10.7Q1.3 -10.8 1.3 -11.4Q1.3 -12.2 2.4 -12.7Q3.6 -13.2 5 -13.2Q6.4 -13.2 7.3 -12.2Q8.2 -11.2 8.2 -9.7Q8.2 -7.6 6.9 -6Q6.2 -5.3 5.6 -4.7Q3.6 -2.8 2.9 -1.8Q3.8 -1.7 5.1 -1.7Q6.5 -1.7 8.4 -1.9Q8.7 -1.8 8.9 -1.6Q9.1 -1.4 9.1 -1.1Q9.1 -0.5 8.4 -0.2Q7.7 0 5.9 0Z'],
  '3': [9, 'M4.4 -11.7Q3.2 -11.7 2.2 -10.7Q1.9 -10.5 1.7 -10.5Q1.4 -10.5 1.3 -10.5Q0.8 -10.6 0.8 -11.1Q0.8 -12 1.9 -12.6Q2.9 -13.2 4.3 -13.2Q5.7 -13.2 6.7 -12.5Q7.6 -11.7 7.6 -10.5Q7.6 -9.3 7.4 -8.5Q7.1 -7.7 6.2 -7.2Q8.3 -6.4 8.3 -4.3Q8.3 -2.5 7.3 -1.3Q6.2 0 4.7 0Q3.1 0 2 -0.7Q0.8 -1.5 0.8 -2.4Q0.8 -2.6 1 -2.8Q1.2 -3 1.6 -3Q2 -3 2.4 -2.7Q2.9 -2.3 3.4 -2Q4 -1.6 4.7 -1.6Q6.7 -1.6 6.7 -4.1Q6.7 -5.1 6 -5.7Q5.3 -6.3 4 -6.3Q3.8 -6.3 3.7 -6.3Q3.5 -6.4 3.3 -6.5Q3.1 -6.7 3.1 -7Q3.1 -7.7 3.9 -7.8Q4.7 -7.9 5.3 -8.5Q6 -9.2 6 -10.2Q6 -10.7 5.5 -11.2Q5 -11.7 4.4 -11.7Z'],
  '4': [7.5, 'M5 -4.4Q4.3 -4.3 3 -4.3Q1.7 -4.3 1.2 -4.7Q0.7 -5.2 0.7 -6.7Q0.7 -8.1 0.9 -9.9Q1.2 -11.6 1.4 -12.5Q1.7 -13.3 2.5 -13.3Q3 -13.3 3.1 -12.8Q3.1 -12.7 3.1 -12.5Q3.1 -12.2 3 -11.7Q2.5 -8.2 2.5 -6.7Q2.5 -6.3 2.5 -6.1Q2.9 -6 3.5 -6Q4.1 -6 5.1 -6.1Q5.1 -6.6 5.1 -7.3Q5.1 -8 5.1 -8.5Q5.1 -8.9 5.3 -9.1Q5.4 -9.3 6 -9.3Q6.5 -9.3 6.7 -9.1Q6.8 -8.9 6.8 -8.6Q6.8 -8.2 6.8 -7.1Q6.7 -6 6.7 -0.9Q6.7 0 5.8 0Q5.8 0 5.7 0Q5 0 5 -1.2V-2.3Z'],
  '5': [8.5, 'M2.4 -8.6Q3.2 -8.9 4 -8.9Q4.8 -8.9 5.5 -8.7Q6.2 -8.4 6.8 -7.9Q7.4 -7.4 7.7 -6.6Q8.1 -5.7 8.1 -4.6Q8.1 -2.6 7 -1.3Q5.8 0 4.4 0Q2.9 0 1.8 -0.7Q0.7 -1.3 0.7 -2.1Q0.7 -2.5 0.8 -2.7Q0.9 -2.9 1.1 -3Q1.3 -3.1 1.5 -3.1Q1.7 -3.1 2 -2.9Q2.4 -2.7 3 -2.3Q3.6 -1.8 4.4 -1.8Q5.1 -1.8 5.7 -2.6Q6.3 -3.4 6.3 -4.4Q6.3 -7.1 3.9 -7.1Q3.4 -7.1 2.7 -7Q2 -6.9 1.8 -6.8Q1.6 -6.8 1.2 -7Q0.8 -7.4 0.8 -9.5Q0.8 -11.7 0.9 -12.3Q1 -12.9 1.3 -13Q1.7 -13.2 3.8 -13.2Q5.9 -13.2 7.1 -12.8Q7.5 -12.6 7.5 -12.1Q7.5 -11.7 7.3 -11.4Q7 -11.1 6.7 -11.2Q5.1 -11.5 3.4 -11.5Q2.9 -11.5 2.4 -11.5Q2.4 -10.7 2.4 -8.6Z'],
  '6': [8, 'M2.8 -6.8Q3.6 -7 4.5 -7Q5.4 -7 6.1 -6.6Q7.4 -5.7 7.4 -3.9Q7.4 0.1 3.5 0.1Q3.5 0.1 3.4 0.1Q2 0.1 1.4 -0.9Q0.8 -1.9 0.7 -3.5Q0.7 -7.3 3.6 -11.9Q4 -12.7 4.4 -13Q4.8 -13.2 5 -13.2Q5.2 -13.2 5.4 -13Q5.6 -12.9 5.6 -12.6Q5.6 -12.3 5.3 -11.9Q5 -11.5 4 -9.4Q2.9 -7.2 2.8 -6.8ZM3.1 -5.4Q2.8 -5.2 2.6 -5.1Q2.5 -4.9 2.4 -4.5Q2.2 -4.1 2.2 -3.4Q2.2 -2.7 2.6 -2.2Q3 -1.7 3.6 -1.7Q4.7 -1.7 5.3 -2.3Q5.9 -3 5.9 -3.8Q5.9 -4.6 5.4 -5Q5 -5.5 4.2 -5.5Q3.4 -5.5 3.1 -5.4Z'],
  '7': [9.9, 'M6.8 -7.2 6.6 -0.9Q6.6 -0.4 6.3 -0.2Q6 0 5.7 0Q5.1 0 5.1 -1.5Q5.1 -4.6 5.3 -7.2L3.3 -7.1Q3 -7.1 2.8 -7.3Q2.6 -7.6 2.6 -7.8Q2.6 -8.5 3.5 -8.5L5.4 -8.5L5.6 -11Q4.9 -11.2 2.1 -11.6Q1.1 -11.8 0.9 -11.9Q0.3 -12 0.3 -12.6Q0.3 -12.9 0.5 -13.1Q0.7 -13.3 1.1 -13.3Q1.5 -13.3 4.1 -12.9Q6.7 -12.5 7 -12.2Q7.1 -12.1 7.1 -11.5Q7.1 -11.2 7 -9.8Q6.9 -8.9 6.9 -8.6L7.9 -8.6Q8 -8.6 8.3 -8.6Q8.6 -8.6 8.8 -8.5Q9.1 -8.4 9.1 -8Q9.1 -7.6 8.8 -7.4Q8.5 -7.2 7.7 -7.2Z'],
  '8': [8.7, 'M7.8 -10.6Q7.8 -8.8 5.8 -7.5Q7 -6.3 7.5 -5.4Q8 -4.4 8 -3.1Q8 -1.8 7 -0.9Q5.9 0 4.3 0Q2.7 0 1.8 -0.8Q0.9 -1.6 0.9 -3.1Q0.9 -5.5 3.2 -7.3Q2.3 -7.8 1.7 -8.7Q1.1 -9.7 1.1 -10.8Q1.1 -11.9 2 -12.6Q2.9 -13.3 4.4 -13.3Q5.8 -13.3 6.8 -12.6Q7.8 -11.9 7.8 -10.6ZM2.5 -10.5Q2.5 -10.1 2.7 -9.8Q3 -9.4 3.2 -9.2Q3.5 -9 3.9 -8.8Q4.3 -8.5 4.4 -8.4Q5.1 -8.9 5.3 -9Q5.5 -9.2 5.8 -9.5Q6.1 -9.8 6.2 -10.1Q6.2 -10.3 6.2 -10.7Q6.2 -11.2 5.7 -11.6Q5.1 -11.9 4.5 -11.9Q4.5 -11.9 4.4 -11.9Q2.5 -11.7 2.5 -10.5ZM2.4 -3.3Q2.4 -3.2 2.4 -3.2Q2.4 -2.4 3 -2Q3.7 -1.5 4.7 -1.5Q5.6 -1.5 6 -2Q6.4 -2.5 6.3 -3.3Q6.3 -4 5.9 -4.7Q5.4 -5.4 4.4 -6.5Q3.4 -5.8 2.9 -4.9Q2.4 -4.1 2.4 -3.3Z'],
  '9': [7.3, 'M6.8 -10.4 6.8 -8.4Q6.8 -7.7 6.8 -4.6L6.8 -0.8Q6.8 -0.5 6.5 -0.2Q6.2 -0 5.9 -0Q5.6 -0 5.5 -0.3Q5.3 -0.5 5.3 -0.8Q5.2 -3.8 5.2 -6.9Q4.6 -6.2 3.1 -6.2Q2 -6.2 1.3 -7.4Q0.6 -8.5 0.6 -9.8Q0.6 -11.5 1.7 -12.4Q2.7 -13.3 4.4 -13.3Q6 -13.3 6.6 -12.1Q6.8 -11.7 6.8 -10.4ZM5.2 -9.9 5.2 -10.9Q5.2 -11.4 5.1 -11.6Q5.1 -11.7 4.9 -11.8Q4.8 -11.9 4.6 -11.9Q4.4 -11.9 4.1 -11.8Q3.8 -11.8 3.3 -11.6Q2.8 -11.4 2.5 -10.9Q2.1 -10.4 2.1 -9.6Q2.1 -8.8 2.5 -8.3Q2.9 -7.8 3.3 -7.8Q3.4 -7.8 3.6 -7.9Q4.8 -8.2 5.2 -8.5Z'],
  'c': [7.8, 'M6.6 -7.2Q6.5 -7.2 5.8 -7.4Q5.2 -7.6 5 -7.6Q3.9 -7.6 3 -6.8Q2.2 -5.9 2.2 -4.5Q2.2 -3.1 2.7 -2.5Q3.1 -1.8 4.2 -1.8Q4.7 -1.8 5.7 -2.3Q6.8 -2.8 7.1 -2.8Q7.3 -2.8 7.5 -2.6Q7.6 -2.5 7.6 -2.2Q7.6 -1.7 7 -1.2Q6.4 -0.7 5.5 -0.3Q4.6 0 3.9 0Q2.3 0 1.4 -1.2Q0.5 -2.5 0.5 -4.7Q0.5 -6 1.2 -7.1Q1.9 -8.2 3 -8.8Q4.1 -9.3 5.1 -9.3Q6.2 -9.3 6.8 -9.1Q7.4 -8.8 7.4 -8.4Q7.4 -8 7.2 -7.6Q7 -7.2 6.6 -7.2Z'],
  'e': [8, 'M3.6 -9.3Q4.7 -9.3 5.7 -8.6Q6.6 -8 6.6 -7.1Q6.6 -6.2 5.8 -5.3Q5.1 -4.5 3.8 -4.3Q3.2 -4.2 2.1 -4.2Q2.3 -2.5 2.9 -2Q3.1 -1.8 3.5 -1.8Q4.7 -1.8 5.6 -2.6Q6.4 -3.4 6.8 -3.4Q6.9 -3.4 7.2 -3.1Q7.6 -2.8 7.6 -2.5Q7.6 -2 6.3 -1Q5.7 -0.5 5 -0.2Q4.2 0.1 3.5 0.1Q1.7 0.1 0.9 -2.2Q0.4 -3.5 0.4 -5.2Q0.4 -6.9 1.2 -8.1Q2 -9.3 3.6 -9.3ZM3.7 -7.9Q3 -7.9 2.4 -7Q2.2 -6.7 2.1 -5.7Q4.9 -5.7 4.9 -7Q4.9 -7.9 3.7 -7.9Z'],
  'i': [4.5, 'M2.1 -12.6Q2.4 -12.6 2.8 -12.3Q3.1 -12 3.1 -11.6Q3.1 -11.2 2.7 -10.8Q2.4 -10.5 2 -10.5Q1.6 -10.5 1.3 -10.8Q1 -11.1 1 -11.6Q1 -12.6 2 -12.6Q2.1 -12.6 2.1 -12.6ZM2.9 -2.2 2.9 -0.8Q2.9 -0.4 2.6 -0.1Q2.3 0.1 2 0.1Q1.5 0.1 1.5 -0.4Q1.2 -6.8 1.2 -7.4Q1.2 -8.1 1.3 -9.1Q1.3 -9.5 1.7 -9.5Q2.8 -9.5 2.9 -8.6Q3 -8.2 3 -7.9L2.9 -6.6Z'],
  'k': [8.3, 'M7.9 -0.9Q7.9 0 7 0Q6.7 0 6.1 -1.7Q5.4 -3.5 4.4 -4.5Q4.3 -4.3 3.5 -3.7Q2.8 -3 2.7 -2.9V-0.9Q2.6 -0.6 2.6 -0.4Q2.5 -0.3 2.3 -0.1Q2.1 0 1.7 0Q1.2 0 1.2 -0.6Q1.2 -2.5 1 -6.4Q0.9 -10.3 0.9 -13.4Q0.9 -13.8 1.2 -14Q1.5 -14.2 1.8 -14.2Q2.3 -14.2 2.4 -13.7V-10.1Q2.4 -9.5 2.4 -9.2Q2.4 -8.8 2.4 -8.2Q2.5 -6.9 2.6 -5.2Q3.2 -5.7 4.1 -6.6Q5 -7.6 5.4 -8.2Q6.2 -9.4 6.8 -9.4Q6.9 -9.4 7.1 -9.3Q7.5 -9.1 7.5 -8.7Q7.5 -8.4 7.2 -7.9Q6.5 -6.7 5.6 -5.6Q6.5 -4.6 7.4 -2.8Q7.9 -1.6 7.9 -0.9Z'],
  'l': [5.3, 'M1.6 -14.2Q2.4 -14.2 2.4 -13.5Q2.4 -12.9 2.3 -10.6Q2.2 -8.4 2.2 -6.6Q2.2 -4.8 2.4 -3.7Q2.6 -1.7 3.1 -1.7Q3.5 -1.7 3.7 -2.4Q3.8 -2.6 4 -2.8Q4.3 -3 4.6 -3Q5.3 -3 5.3 -1.8Q5.3 -1.2 4.6 -0.5Q3.9 0.1 3.2 0.1Q2.6 0.1 2.1 -0.1Q1.7 -0.4 1.5 -0.8Q1.2 -1.3 1.1 -1.7Q0.9 -2.1 0.9 -2.8Q0.8 -3.8 0.7 -6Q0.7 -8.2 0.7 -10.2Q0.7 -12.2 0.7 -13Q0.8 -13.7 1 -13.9Q1.1 -14.2 1.6 -14.2Z'],
  'm': [13.6, 'M1.9 0Q1.4 0 1.3 -0.6Q1.3 -4.6 0.8 -7.8Q0.8 -8.2 1.1 -8.5Q1.4 -8.8 1.8 -8.8Q2.1 -8.8 2.3 -8.4Q3 -9.4 4.3 -9.4Q5.9 -9.4 6.7 -7.8Q7.7 -9.3 9.4 -9.3Q11 -9.3 11.8 -8Q12.4 -7.1 12.6 -5.8Q12.8 -4.5 12.8 -2Q12.8 -1 12.6 -0.5Q12.4 0 11.8 0Q11.3 0 11.3 -0.6L11.3 -3.1Q11.3 -7.6 9 -7.6Q8.2 -7.6 7.9 -7.1Q7.6 -6.5 7.5 -5.8Q7.5 -4.6 7.5 -3.6V-0.7Q7.5 -0.4 7.1 -0.2Q6.8 0 6.5 0Q6 0 5.9 -0.6L6 -4.7Q6 -6.9 5.2 -7.4Q4.9 -7.7 4.2 -7.7Q3.4 -7.7 3.1 -7.2Q2.7 -6.6 2.7 -5.4L2.8 -1.7Q2.8 0 1.9 0Z'],
  'o': [8.1, 'M4.3 -9.3Q5.7 -9.3 6.7 -7.9Q7.6 -6.6 7.6 -4.6Q7.6 -2.7 6.7 -1.3Q5.7 0 4.1 0Q2.6 0 1.6 -1.4Q0.6 -2.8 0.6 -4.5Q0.6 -6.6 1.5 -7.9Q2.5 -9.3 4.3 -9.3ZM4.1 -7.7Q3.2 -7.7 2.7 -6.8Q2.1 -5.9 2.1 -4.9Q2.1 -3.4 2.7 -2.6Q3.3 -1.8 4.1 -1.8Q5.5 -1.8 5.8 -3Q6 -3.6 6 -4.4Q6 -7.7 4.1 -7.7Z'],
  's': [7.7, 'M7 -7.9Q7 -7.6 6.8 -7.4Q6.5 -7.2 6.3 -7.2Q6.1 -7.2 6 -7.2Q5.9 -7.2 5.2 -7.6Q4.5 -7.9 4 -7.9Q3.4 -7.9 3 -7.6Q2.6 -7.3 2.6 -6.8Q2.6 -6.2 3 -5.9Q3.5 -5.6 4.7 -5.3Q5.9 -5.1 6.5 -4.7Q7.1 -4.3 7.1 -3.1Q7.1 -1.5 6.2 -0.8Q5.4 -0.1 4.1 -0.1Q2.9 -0.1 2 -0.4Q1.2 -0.8 1.2 -1.5Q1.2 -2.2 1.9 -2.2Q2.1 -2.2 2.8 -2Q3.5 -1.7 4.2 -1.7Q4.8 -1.7 5.2 -2.1Q5.5 -2.5 5.5 -3.1Q5.5 -3.7 5.1 -3.9Q4.6 -4.2 3.7 -4.3Q2.7 -4.5 2.3 -4.7Q1.1 -5.1 1.1 -6.8Q1.1 -8 1.9 -8.7Q2.8 -9.4 3.9 -9.4Q5 -9.4 6 -9Q7 -8.6 7 -7.9Z'],
};

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function heart(id: string, x: number, y: number, turn: number, { jpeg, isDashed }: WidgetHeart): string {
  const inside = isDashed
    ? `<path d="${HEART}" fill="${colors.white}" fill-opacity="0.35" stroke="${colors.white}" stroke-width="4" stroke-linejoin="round"/>` +
      `<path d="${HEART}" fill="none" stroke="${colors.onion}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="6 6"/>`
    : `<path d="${HEART}" fill="${colors.pink}" stroke="${colors.white}" stroke-width="7" stroke-linejoin="round"/>` +
      `<path d="${HEART}" fill="${colors.pink}"/>` +
      (jpeg
        ? `<clipPath id="${id}"><path d="${HEART}"/></clipPath>` +
          `<image x="0" y="0" width="106" height="98" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})" xlink:href="data:image/jpeg;base64,${jpeg}"/>`
        : '') +
      `<path d="${PEN_LINE}" fill="none" stroke="${colors.onion}" stroke-width="2" stroke-linecap="round"/>`;
  return `<g transform="translate(${x.toFixed(1)} ${y}) scale(${SIZE}) rotate(${turn} 53 49)">${inside}</g>`;
}

function badge(x: number, y: number, mood: string | null): string {
  if (!mood) return '';
  return (
    `<g transform="translate(${x.toFixed(1)} ${y})"><path d="${BLOB}" fill="${colors.white}"/>` +
    `<text x="23" y="32" font-size="25" text-anchor="middle">${escape(mood)}</text></g>`
  );
}

/** How far the pen around each heart reaches into the gap, both together. */
const PENS = 98;

/** How steep the line runs down from my heart to theirs: the shorter it is, the steeper. */
function slope(gap: number): number {
  const turn = (Math.atan2(DOWN - UP + 6, gap - PENS - 16) * 180) / Math.PI;
  return Math.round(Math.min(turn, 32));
}

/** The dashed line, as long as there is room for. Its wave gets lower with it, down to one stitch. */
function line(gap: number): string {
  const half = (gap - PENS) / 2 - 8;
  const wide = half / 54;
  const high = Math.min(wide, 1) ** 0.8;
  const at = (x: number, y: number) => `${(x * wide).toFixed(1)} ${(y * high).toFixed(1)}`;
  const d = `M${at(-54, 2)}C${at(-28, -12)} ${at(-6, 12)} ${at(16, 0)}S${at(42, -6)} ${at(54, 0)}`;
  const place = `translate(${MIDDLE + 1} ${LINE_Y}) rotate(${slope(gap)})`;
  const pen = `<path d="${d}" transform="${place}" fill="none" stroke-linecap="round" stroke-dasharray="8 9"`;
  return (
    `${pen} stroke="${colors.white}" stroke-width="6"/>` +
    `${pen} stroke="${colors.onion}" stroke-width="3"/>`
  );
}

const KISS_HEART =
  'M10 18C4 14 0 10 .4 5.5 1 .8 7.5-.2 10 5c2.6-5 9.2-4 9.6.6.3 4.4-3.8 8.5-9.6 12.4Z';

/** Pops up where the hearts meet. */
function kiss(): string {
  const place = `transform="translate(${MIDDLE + 1} ${DOWN - 19}) rotate(8) scale(0.9)"`;
  return (
    `<path d="${KISS_HEART}" ${place} fill="${colors.white}" stroke="${colors.white}" stroke-width="6" stroke-linejoin="round"/>` +
    `<path d="${KISS_HEART}" ${place} fill="${colors.pink}" stroke="${colors.onion}" stroke-width="1.8" stroke-linejoin="round"/>`
  );
}

/** Where the middle of the words is, on their baseline, and how they are turned. */
function wordsPlace(wide: number, gap: number, km: WidgetArt['km']): string {
  // Under my heart, where the kiss leaves it calm.
  if (km === 0) return `translate(${MIDDLE - 9} ${DOWN + 92}) rotate(4)`;
  // Along the line.
  if (wide + 8 <= gap - PENS) {
    const turn = Math.min(Math.round(slope(gap) * 0.7), 11);
    return `translate(${MIDDLE + 3} ${LINE_Y - 23}) rotate(${turn})`;
  }
  // No room there, but there is above the lower heart.
  return `translate(${MIDDLE + 20} ${DOWN - 10}) rotate(4)`;
}

/** Drawn, because the widget cannot count on the font. White around it, for any wallpaper. */
function distance(words: string, gap: number, km: WidgetArt['km']): string {
  let x = 0;
  let shapes = '';
  for (const letter of words) {
    const [width, shape] = LETTERS[letter] ?? [0, ''];
    if (shape) shapes += `<path d="${shape}" transform="translate(${x.toFixed(1)} 0)"/>`;
    x += width;
  }
  const place = `${wordsPlace(x, gap, km)} translate(${(-x / 2).toFixed(1)} 0)`;
  return (
    `<g transform="${place}" fill="${colors.white}" stroke="${colors.white}" stroke-width="4" stroke-linejoin="round">${shapes}</g>` +
    `<g transform="${place}" fill="${colors.ink}">${shapes}</g>`
  );
}

export function widgetSvg({ me, them, distance: words, km }: WidgetArt): string {
  const { width, height } = WIDGET_ART;
  const gap = widgetGap(km);
  const isKiss = km === 0;
  const [myTurn, theirTurn] = isKiss ? TURNS.kiss : TURNS.apart;
  // A heart's own middle is at 53.
  const [mine, theirs] = [-gap / 2, gap / 2].map((side) => MIDDLE + side - 53 * SIZE);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    (isKiss ? '' : line(gap)) +
    heart('me', mine, UP, myTurn, me) +
    heart('them', theirs, DOWN, theirTurn, them) +
    badge(mine - 16, UP - 8, me.mood) +
    badge(theirs + 69, DOWN - 14, them.mood) +
    (isKiss ? kiss() : '') +
    (words ? distance(words, gap, km) : '') +
    '</svg>'
  );
}
