// The shapes of the paper look, copied from the approved boards and stretched to any size.
// All sizes are on the board. Only corners keep theirs, so a bigger sheet has the same folded corner.

type Shape = (width: number, height: number) => string;

/** A hand-cut sheet, without the corner that is folded over. */
export const paperPath: Shape = (w, h) =>
  `M3 4C${0.3 * w} 1 ${0.7 * w} 5 ${w - 3} 2L${w - 2} ${h - 24} ${w - 24} ${h - 3}` +
  `C${0.6 * w} ${h} ${0.3 * w} ${h - 5} 2 ${h - 2}Z`;

export const foldPath: Shape = (w, h) =>
  `M${w - 2} ${h - 24}L${w - 22} ${h - 22} ${w - 24} ${h - 3}Z`;

/** Where a switch slides, 58 by 32. */
export const switchPath =
  'M17 3.2C26 1.8 35 2.4 42 3C51 3.8 56.4 9 56 16.4C55.6 24 50 28.8 41.6 29.2C33 29.8 24 29.6 16 29C7.4 28.4 2 23.4 2.2 15.8C2.4 8.4 8.4 4.4 17 3.2Z';

/** The small paper with the countdown, 122 wide. */
export const slipPath = (h: number) =>
  `M3 4C40 1 80 5 119 2L120 ${h - 4}C82 ${h - 1} 42 ${h - 5} 2 ${h - 2}Z`;

/** An envelope, 266 by 158. All of these fit on each other. */
export const ENVELOPE = {
  body: 'M5 8C80 3 180 6 261 4 264 54 262 104 263 152 180 156 90 152 4 155 2 104 6 56 5 8Z',
  /** The front, with its edge where the flap was. */
  pocket:
    'M5 8C48 44 92 80 133 104 174 78 220 42 261 4 264 54 262 104 263 152 180 156 90 152 4 155 2 104 6 56 5 8Z',
  folds: 'M5 152C48 122 76 104 104 82M262 150C220 124 190 104 162 82',
  edge: 'M6 9C48 44 92 80 133 104 174 78 220 42 261 6',
  flap: 'M6 9C48 44 92 80 133 104 174 78 220 42 261 6 180 6 90 4 6 9Z',
};

/** The onion page of a goal that was reached. */
export const onionPath: Shape = (w, h) =>
  `M4 5C${0.31 * w} 1 ${0.66 * w} 7 ${w - 4} 3L${w - 2} ${h - 6}` +
  `C${0.66 * w} ${h - 1} ${0.34 * w} ${h - 7} 3 ${h - 3}Z`;

/** One ruled line, at `y`. */
export const rulePath: Shape = (w, y) =>
  `M16 ${y}C${0.3 * w} ${y - 1} ${0.7 * w} ${y + 1} ${w - 16} ${y}`;

/** A piece cut out of coloured paper. */
export const cutPath: Shape = (w, h) =>
  `M8 5C${0.3 * w} 1 ${0.65 * w} 6 ${w - 7} 3C${w - 1} ${0.3 * h} ${w - 4} ${0.7 * h} ${w - 5} ${h - 4}` +
  `C${0.7 * w} ${h} ${0.3 * w} ${h - 6} 5 ${h - 3}C1 ${0.7 * h} 5 ${0.3 * h} 8 5Z`;

/** The loose pen line around it. It does not quite meet its own start. */
export const penPath: Shape = (w, h) =>
  `M14 -2C${0.35 * w} -4 ${0.7 * w} 1 ${w + 1} -2C${w + 4} ${0.35 * h} ${w} ${0.7 * h} ${w + 2} ${h + 2}` +
  `C${0.7 * w} ${h + 5} ${0.3 * w} ${h - 1} -1 ${h + 3}C-4 ${0.6 * h} 1 ${0.3 * h} -1 1`;

/** Where a list could be. */
export const dashedPath: Shape = (w, h) =>
  `M6 6C${0.3 * w} 3 ${0.66 * w} 8 ${w - 6} 4L${w - 5} ${h - 6}` +
  `C${0.66 * w} ${h - 2} ${0.36 * w} ${h - 8} 5 ${h - 5}Z`;
