import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui';
import type { PictureSource } from '@/lib/pictures';

type PictureSourcesProps = { disabled: boolean; onPick: (source: PictureSource) => void };

/** Camera or library, side by side until large text needs the room. */
export function PictureSources({ disabled, onPick }: PictureSourcesProps) {
  return (
    <View style={styles.row}>
      <Button
        title="Take a picture"
        disabled={disabled}
        onPress={() => onPick('camera')}
        style={styles.button}
      />
      <Button
        title="Choose a picture"
        disabled={disabled}
        onPress={() => onPick('library')}
        style={styles.button}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  button: { flexGrow: 1, flexBasis: 140, minWidth: 0, paddingHorizontal: 8, alignSelf: 'stretch' },
});
