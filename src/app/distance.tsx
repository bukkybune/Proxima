import { useEffect, useRef, useState } from 'react';
import { Alert, Keyboard, Linking, StyleSheet, View } from 'react-native';

import { Chip, Chips } from '@/components/chips';
import { FormPage, usePageScroll } from '@/components/page';
import { PaperSheet } from '@/components/paper';
import { HAND_LINE, colors, fonts } from '@/components/theme';
import { AppText, Button, ErrorText, Field } from '@/components/ui';
import { searchCities, type City } from '@/lib/cities';
import type { PlaceSource } from '@/lib/home-storage';
import { useHomeExtras, useOpened } from '@/state/home-extras';
import { usePairingStatus } from '@/state/pairing-status';
import { useAction } from '@/state/use-action';

const CITY_LIST = 'https://www.geonames.org/';

export default function DistancePage() {
  useOpened('distance');
  const { status } = usePairingStatus();
  const { home, source, isReady, store } = useHomeExtras();
  const { busy, error, run } = useAction();
  const [input, setInput] = useState('');
  const found = useCities(input);
  const cities = found ?? [];
  const { scroll, scrollTo } = usePageScroll();
  const fieldTop = useRef(0);
  // The keyboard leaves little room, and the cities are under the field.
  const hasCities = cities.length > 0;
  useEffect(() => {
    if (hasCities) scrollTo(fieldTop.current);
  }, [hasCities, scrollTo]);
  const partner = status?.pair?.partner.display_name;
  if (!home || !isReady) return <FormPage title="How far apart">{null}</FormPage>;

  const isSharing = home.has_place && source?.from === 'phone';

  function pick(city: City) {
    Keyboard.dismiss();
    void run(async () => {
      const failure = await store.pickCity(city);
      if (!failure) setInput('');
      return failure;
    });
  }

  function askToRemove() {
    Alert.alert('Remove your place?', 'The distance goes away for both of you.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void run(store.removePlace) },
    ]);
  }

  return (
    <FormPage title="How far apart" scroll={scroll}>
      <PaperSheet>
        <AppText style={styles.promise}>
          {`${partner} only sees the distance, never where you are.`}
        </AppText>
      </PaperSheet>
      {home.has_place ? (
        <View style={styles.now}>
          <AppText accessibilityLiveRegion="polite" style={styles.using}>
            {usingWords(source)}
          </AppText>
          {home.distance_km === null ? (
            <AppText>{`It shows on Home once ${partner} adds a place too.`}</AppText>
          ) : null}
        </View>
      ) : null}
      {isSharing ? (
        <View>
          <Button title="Stop sharing" onPress={store.stop} />
          <AppText style={styles.center}>{`Your last place stays. ${partner} isn't told.`}</AppText>
        </View>
      ) : (
        <Button
          kind={home.has_place ? 'soft' : 'main'}
          title="Use my location"
          disabled={busy}
          onPress={() => void run(store.sharePhone)}
        />
      )}
      <ErrorText code={error} />
      <View
        onLayout={({ nativeEvent }) => {
          fieldTop.current = nativeEvent.layout.y;
        }}>
        <Field
          label="pick a city"
          autoCorrect={false}
          autoCapitalize="words"
          returnKeyType="search"
          value={input}
          onChangeText={setInput}
        />
      </View>
      {found && !hasCities ? (
        <AppText accessibilityLiveRegion="polite" style={styles.none}>
          No city found.
        </AppText>
      ) : null}
      {hasCities ? (
        <Chips>
          {cities.map((city, index) => (
            <Chip
              key={city.label}
              title={city.label}
              index={index}
              isChosen={false}
              onPress={() => {
                if (!busy) pick(city);
              }}
            />
          ))}
        </Chips>
      ) : null}
      {home.has_place ? (
        <Button
          kind="quiet"
          title="Remove my place"
          icon="bin"
          disabled={busy}
          onPress={askToRemove}
          style={styles.remove}
        />
      ) : null}
      <Button
        kind="link"
        title="City list: GeoNames, CC BY 4.0"
        isSmall
        onPress={() => void Linking.openURL(CITY_LIST).catch(() => {})}
      />
    </FormPage>
  );
}

function usingWords(source: PlaceSource | null): string {
  if (source?.from === 'phone') return 'Using your location while the app is open.';
  if (source?.from === 'city') return `Using ${source.name}.`;
  return 'Using your last place.';
}

/** What fits what was typed. Null until that is known, or when too little was typed. */
function useCities(input: string): City[] | null {
  const [found, setFound] = useState<City[] | null>(null);
  useEffect(() => {
    let isHere = true;
    // An answer about older letters is dropped. Until the next is here, the last one stays.
    const show = (cities: City[] | null) => {
      if (isHere) setFound(cities);
    };
    searchCities(input).then(show, () => show(null));
    return () => {
      isHere = false;
    };
  }, [input]);
  return input ? found : null;
}

const styles = StyleSheet.create({
  promise: { fontFamily: fonts.hand, fontSize: 25, lineHeight: 25 * HAND_LINE },
  now: { gap: 2, paddingHorizontal: 4 },
  using: { fontFamily: fonts.hand, fontSize: 24, lineHeight: 24 * HAND_LINE },
  center: { textAlign: 'center', color: colors.inkSoft },
  none: { paddingHorizontal: 4 },
  remove: { alignSelf: 'center' },
});
