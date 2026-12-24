import { useWindowDimensions } from 'react-native';

// The approved look: docs/moods-and-pictures.md, section 7. Nothing else is added here.

export const colors = {
  onion: '#9C5575',
  patchLight: '#A55D7D',
  patchDark: '#904C6B',
  ink: '#4A1F36',
  inkSoft: '#74465C',
  pink: '#F6C9D6',
  page: '#FDF1F4',
  memories: '#F6CFDA',
  memoriesPatch: '#FBE3EA',
  white: '#FFFFFF',
  /** The folded corner of white and of pink paper. White paper is ruled in the same colour. */
  fold: '#F0D5DE',
  pinkFold: '#EDBCCB',
  /** The thin line between two rows, and the shadow and tape of a picture. */
  line: '#EFD3DD',
  shadow: 'rgba(74,31,54,0.18)',
  tape: 'rgba(156,85,117,0.42)',
  /** Buttons that sit on onion. */
  glass: 'rgba(255,255,255,0.18)',
  glassSoft: 'rgba(255,255,255,0.16)',
};

/** Android ignores `fontWeight` for these, so each weight is its own family. */
export const fonts = {
  hand: 'PatrickHand_400Regular',
  regular: 'Figtree_400Regular',
  medium: 'Figtree_500Medium',
  semiBold: 'Figtree_600SemiBold',
  bold: 'Figtree_700Bold',
};

/** Slightly uneven corners, clockwise from the top left. */
export function corners(topLeft: number, topRight: number, bottomRight: number, bottomLeft: number) {
  return {
    borderTopLeftRadius: topLeft,
    borderTopRightRadius: topRight,
    borderBottomRightRadius: bottomRight,
    borderBottomLeftRadius: bottomLeft,
  };
}

/** The boards are drawn this wide. */
export const BOARD_WIDTH = 390;

/** For text that sits at a fixed place in the drawing. All other text grows freely. */
export const FIXED_TEXT = { maxFontSizeMultiplier: 1.3 };

/** Patrick Hand's tails need a line this much taller than the letters, or they are cut off. */
export const HAND_LINE = 1.38;

/** Space between things stacked on a light page. */
export const GAP = 14;

/** Room for the finger, however small the phone. */
export const MIN_TAP = 44;

/** Turns a size on the boards into one on this phone. */
export function useBoard() {
  const { width } = useWindowDimensions();
  const scale = width / BOARD_WIDTH;
  return { width, scale, at: (size: number) => size * scale };
}

/** How much bigger the phone makes text at a fixed place. */
export function useTextSize(): number {
  return Math.min(useWindowDimensions().fontScale, FIXED_TEXT.maxFontSizeMultiplier);
}
