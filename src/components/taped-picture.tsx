import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { FIXED_TEXT, HAND_LINE, colors, fonts, useBoard } from '@/components/theme';

type TapedPictureProps = {
  /** Undefined while it is on its way. */
  uri: string | undefined;
  /** On the board. */
  width: number;
  /** Shows the whole picture instead of a strip of it. */
  isWhole?: boolean;
  caption?: string;
};

/** On the board, for the strip. */
const STRIP = 82;
const EDGE = 11;

/** A picture on white paper, held by a piece of tape. */
export function TapedPicture({ uri, width, isWhole = false, caption }: TapedPictureProps) {
  const { at } = useBoard();
  const shape = useShape(isWhole ? uri : undefined);
  // A tall picture gets narrower paper, so that all of it fits on the screen.
  const inside = Math.min(at(width - 2 * EDGE), isWhole ? at(TALLEST) * shape : Infinity);
  const height = isWhole ? inside / shape : at(STRIP);
  const paper = inside + 2 * at(EDGE);
  return (
    <View
      style={[
        styles.paper,
        { width: paper, padding: at(EDGE), paddingBottom: caption ? at(6) : at(EDGE) },
      ]}>
      {uri ? (
        <Image
          testID="proof-picture"
          source={{ uri }}
          resizeMode="cover"
          style={[styles.picture, { width: inside, height }]}
        />
      ) : (
        <View style={[styles.picture, { width: inside, height }]} />
      )}
      {caption ? (
        <Text
          {...FIXED_TEXT}
          style={[styles.caption, { fontSize: at(20), lineHeight: at(20 * HAND_LINE) }]}>
          {caption}
        </Text>
      ) : null}
      <View
        style={[
          styles.tape,
          { left: paper * 0.3, top: -at(13), width: at(64), height: at(25) },
        ]}
      />
    </View>
  );
}

const USUAL_SHAPE = 4 / 3;
/** On the board, for a whole picture. */
const TALLEST = 340;

/** Width over height. */
function useShape(uri: string | undefined): number {
  const [shape, setShape] = useState(USUAL_SHAPE);
  useEffect(() => {
    if (!uri) return;
    let isHere = true;
    Image.getSize(
      uri,
      (width, height) => {
        if (isHere && width > 0 && height > 0) setShape(width / height);
      },
      () => {}
    );
    return () => {
      isHere = false;
    };
  }, [uri]);
  return shape;
}

const styles = StyleSheet.create({
  paper: {
    backgroundColor: colors.white,
    borderRadius: 4,
    boxShadow: `0px 3px 10px ${colors.shadow}`,
    transform: [{ rotate: '-2deg' }],
  },
  picture: { borderRadius: 2, backgroundColor: colors.pink },
  caption: { marginTop: 4, fontFamily: fonts.hand, color: colors.ink },
  tape: {
    position: 'absolute',
    backgroundColor: colors.tape,
    transform: [{ rotate: '-3deg' }],
  },
});
