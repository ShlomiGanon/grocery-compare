import MapView, { Marker, PROVIDER_GOOGLE } from 'react-native-maps';
import type { MapMarker, MapSurfaceProps } from './provider';

/**
 * Google Maps through react-native-maps (D-49): a still map (no pan, zoom, rotate or tilt) of the region, with the markers drawn by
 * the caller, centred on their points. The SDK draws Google's own legal notice. Only used when the build has a key for the platform
 * (see GoogleMapsProvider.availability); the native map is freed by react-native-maps when the surface unmounts.
 */
export function GoogleSurface<M extends MapMarker>({ region, markers, renderMarker, onReady, testID }: MapSurfaceProps<M>) {
  return (
    <MapView
      provider={PROVIDER_GOOGLE}
      style={{ flex: 1 }}
      testID={testID}
      // a new region moves the view (controlled); the user cannot move it, so it always shows every marker
      region={region}
      onMapReady={onReady}
      scrollEnabled={false}
      zoomEnabled={false}
      rotateEnabled={false}
      pitchEnabled={false}
      toolbarEnabled={false}
      showsPointsOfInterests={false}
      showsCompass={false}
    >
      {markers.map((m) => (
        <Marker key={m.key} coordinate={m.coordinate} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
          {renderMarker(m)}
        </Marker>
      ))}
    </MapView>
  );
}
