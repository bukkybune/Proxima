// The shapes of the paper look, copied from the approved boards and stretched to any size.
// All sizes are on the board. Only corners keep theirs, so a bigger sheet has the same folded corner.

type Shape = (width: number, height: number) => string;

/** A hand-cut sheet, without the corner that is folded over. */
export const paperPath: Shape = (w, h) =>
  `M3 4C${0.3 * w} 1 ${0.7 * w} 5 ${w - 3} 2L${w - 2} ${h - 24} ${w - 24} ${h - 3}` +
  `C${0.6 * w} ${h} ${0.3 * w} ${h - 5} 2 ${h - 2}Z`;

export const foldPath: Shape = (w, h) =>
  `M${w - 2} ${h - 24}L${w - 22} ${h - 22} ${w - 24} ${h - 3}Z`;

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
