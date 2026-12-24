import { useMemo, useState, type ReactNode } from 'react';
import { Image, Platform, StyleSheet, Text, View } from 'react-native';

import { Tape, type TapeProps } from '@/components/paper';
import { FIXED_TEXT, HAND_LINE, colors, fonts, useBoard } from '@/components/theme';
import { pictureShape } from '@/lib/picture-files';

type TapedPictureProps = {
  /** Without one it is still on its way, or was refused. */
  uri: string | null | undefined;
  /** On the board, with the paper around it. */
  width: number;
  /** Of the picture, on the board. Without it, all of the picture shows. */
  height?: number;
  turn?: number;
  tape?: TapeProps;
  caption?: string | null;
  /** Small, under the caption. */
  note?: string | null;
  /** In place of a picture. */
  children?: ReactNode;
};

const EDGE = 11;

/** A picture on white paper, held by a piece of tape. */
export function TapedPicture({
  uri,
  width,
  height,
  turn = -2,
  tape,
  caption,
  note,
  children,
}: TapedPictureProps) {
  const { at } = useBoard();
  const isWhole = height === undefined;
  const known = useShape(uri, isWhole);
  const shape = known ?? USUAL_SHAPE;
  const isFitted = isWhole && known === null;
  // A tall picture gets narrower paper, so that all of it fits on the screen.
  const inside = Math.min(width - 2 * EDGE, isWhole ? TALLEST * shape : Infinity);
  const size = { width: at(inside), height: at(height ?? inside / shape) };
  const paper = inside + 2 * EDGE;
  const hasWords = Boolean(caption || note);
  return (
    <View
      style={[
        styles.paper,
        { width: at(paper), padding: at(EDGE), paddingBottom: at(hasWords ? 6 : EDGE) },
        { transform: [{ rotate: `${turn}deg` }] },
      ]}>
      {uri ? (
        <Image
          testID="taped-picture"
          source={{ uri }}
          resizeMode={isFitted ? 'contain' : 'cover'}
          // Decoded at the size it is shown, or many of them would fill a small phone's memory.
          resizeMethod="resize"
          fadeDuration={0}
          style={[styles.picture, isFitted && styles.fitted, size]}
        />
      ) : (
        <View style={[styles.picture, styles.empty, size]}>{children}</View>
      )}
      {caption ? (
        <Text
          {...FIXED_TEXT}
          numberOfLines={isWhole ? undefined : 2}
          style={[styles.caption, { fontSize: at(20), lineHeight: at(20 * HAND_LINE) }]}>
          {caption}
        </Text>
      ) : null}
      {note ? <Note text={note} /> : null}
      <Tape {...(tape ?? { left: paper * 0.3, width: 64, turn: -3 })} />
    </View>
  );
}

/** A few small words that belong to what is above them. */
export function Note({ text, color = colors.inkSoft }: { text: string; color?: string }) {
  const { at } = useBoard();
  return (
    <Text
      {...FIXED_TEXT}
      style={[styles.note, { color, fontSize: at(16), lineHeight: at(16 * HAND_LINE) }]}>
      {text}
    </Text>
  );
}

const USUAL_SHAPE = 4 / 3;
/** On the board, for a whole picture. */
const TALLEST = 340;

/** Width over height. Null when the paper was here first: it keeps its size, and the picture fits in. */
function useShape(uri: string | null | undefined, isWhole: boolean): number | null {
  const [isPaperFirst] = useState(!uri);
  return useMemo(
    () => (isWhole && uri && !isPaperFirst ? pictureShape(uri) : null),
    [isPaperFirst, isWhole, uri]
  );
}

const styles = StyleSheet.create({
  paper: {
    backgroundColor: colors.white,
    borderRadius: 4,
    ...Platform.select({
      // Android draws a soft shadow again for every frame, which is slow with many of them.
      android: { elevation: 3, shadowColor: colors.ink },
      default: { boxShadow: `0px 3px 10px ${colors.shadow}` },
    }),
  },
  picture: { borderRadius: 2, backgroundColor: colors.pink },
  fitted: { backgroundColor: colors.white },
  empty: { alignItems: 'center', justifyContent: 'center' },
  caption: { marginTop: 4, fontFamily: fonts.hand, color: colors.ink },
  note: { fontFamily: fonts.hand },
});
