import { useMemo } from 'react';
import { View } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import type { CompareOption } from '@grocery/client';
import { fitRegion, mapPins, mapSummary, type MapPin } from '../logic/map';
import { Txt } from '../ui/components';
import { RADIUS, space, useColors } from '../ui/theme';

/** the map's height: about a third of a phone screen, so the first store card still shows below it (the web's map is 280 px) */
const HEIGHT = 220;
const PIN = 28;

/**
 * Where the stores of a result are, above the list (the web's ResultsMap). The map repeats what the list says, so it is one picture:
 * VoiceOver / TalkBack hear the summary and move straight on to the list, and nothing inside the map is focusable. It is a still
 * picture inside the scrolling results (no pan, zoom, rotate or tilt), so dragging over it scrolls the page as everywhere else.
 * The system's map (Apple Maps on iOS, Google Maps on Android) draws its own legal notice. The pins carry the rank of their card;
 * stores that lack items are hollow grey pins under the filled ones, and a legend says so in words.
 */
export function ResultsMap({ user, full, partial }: { user: { lat: number; lng: number }; full: CompareOption[]; partial: CompareOption[] }) {
  const c = useColors();
  // the result's arrays are rebuilt on every render: key the pins by their content, so the map moves only when the result does
  const next = mapPins(full, partial);
  const key = JSON.stringify(next);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pins = useMemo(() => next, [key]);
  const region = useMemo(() => fitRegion(user, pins), [user.lat, user.lng, pins]);
  if (pins.length === 0) return null;
  const hasPartial = pins.some((p) => p.partial);

  return (
    <View style={{ gap: space.s }}>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={mapSummary(pins)}
        // the children are a picture of the list: hidden from the screen reader on both platforms
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        testID="results-map"
        style={{ height: HEIGHT, borderRadius: RADIUS.card, overflow: 'hidden', backgroundColor: c.tertiaryFill }}
      >
        <MapView
          style={{ flex: 1 }}
          // a new result moves the view (region is controlled); the user cannot move it, so it always shows every pin
          region={region}
          scrollEnabled={false}
          zoomEnabled={false}
          rotateEnabled={false}
          pitchEnabled={false}
          toolbarEnabled={false}
          showsPointsOfInterests={false}
          showsCompass={false}
        >
          <Marker coordinate={{ latitude: user.lat, longitude: user.lng }} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
            <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: c.tint, borderWidth: 3, borderColor: '#FFFFFF' }} />
          </Marker>
          {/* partial pins first, so the full-basket pins are drawn on top of them */}
          {[...pins.filter((p) => p.partial), ...pins.filter((p) => !p.partial)].map((p) => (
            <Marker key={p.key} coordinate={p.coordinate} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
              <Pin pin={p} />
            </Marker>
          ))}
        </MapView>
      </View>
      {hasPartial ? (
        // the hollow pin is explained in words (colour and shape never alone); the screen reader already heard it in the summary
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, paddingHorizontal: space.l }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden testID="map-legend">
          <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: c.tint }} />
          <Txt variant="footnote" tone="secondaryLabel">
            סל מלא
          </Txt>
          <View style={{ width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: c.secondaryLabel }} />
          <Txt variant="footnote" tone="secondaryLabel">
            חסרים מוצרים
          </Txt>
        </View>
      ) : null}
    </View>
  );
}

/** a numbered pin: filled in the tint colour for a full basket, hollow and grey for a store that lacks items */
function Pin({ pin }: { pin: MapPin }) {
  const c = useColors();
  return (
    <View
      style={{
        minWidth: PIN,
        height: PIN,
        borderRadius: PIN / 2,
        paddingHorizontal: 6,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pin.partial ? c.secondaryBackground : c.tint,
        borderWidth: 2,
        borderColor: pin.partial ? c.secondaryLabel : c.secondaryBackground,
      }}
    >
      <Txt variant="footnote" allowFontScaling={false} style={{ fontWeight: '700', color: pin.partial ? c.secondaryLabel : c.onTint }}>
        {pin.label}
      </Txt>
    </View>
  );
}
