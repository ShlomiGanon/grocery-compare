import { useEffect, useRef, useState } from 'react';
import { Image, Platform, Text, View, type LayoutChangeEvent } from 'react-native';
import type { MapMarker, MapSurfaceProps } from './provider';
import { OSM_ATTRIBUTION, tileLayout } from './osm-tiles';

/**
 * OpenStreetMap drawn by React Native (D-49): the tiles that cover the view, as images, and the markers on top, each centred on its
 * point. No map SDK and no key, so it works in Expo Go and in every build. The view's size comes from its layout; until then nothing
 * is drawn. Inside it, left and right are the screen's (the app forces right-to-left, which would mirror the map otherwise).
 * OpenStreetMap's licence asks for the notice, so it is always shown in a corner.
 */
export function makeOsmSurface(tileUrl: string, userAgent: string) {
  return function OsmSurface<M extends MapMarker>({ region, markers, renderMarker, onReady, testID }: MapSurfaceProps<M>) {
    const [size, setSize] = useState<{ width: number; height: number } | null>(null);
    const ready = useRef(false);
    const onLayout = (e: LayoutChangeEvent) => {
      const { width, height } = e.nativeEvent.layout;
      if (width > 0 && height > 0 && (width !== size?.width || height !== size?.height)) setSize({ width, height });
    };
    useEffect(() => {
      if (size && !ready.current) {
        ready.current = true;
        onReady?.();
      }
    }, [size, onReady]);
    const layout = size ? tileLayout(region, size.width, size.height, tileUrl) : null;

    return (
      <View style={{ flex: 1, direction: 'ltr', overflow: 'hidden' }} onLayout={onLayout} testID={testID}>
        {layout?.tiles.map((t) => (
          // OpenStreetMap's tile policy asks every app to say who it is (User-Agent); tiles are cached by the image loader. A browser
          // sends its own User-Agent and Referer and may not set them, so the web build loads the plain URL.
          <Image key={t.key} source={Platform.OS === 'web' ? { uri: t.url } : { uri: t.url, headers: { 'User-Agent': userAgent } }} style={{ position: 'absolute', left: t.left, top: t.top, width: 256, height: 256 }} />
        ))}
        {layout
          ? markers.map((m) => {
              const at = layout.toBox(m.coordinate);
              return (
                <View key={m.key} style={{ position: 'absolute', left: at.left, top: at.top, transform: [{ translateX: '-50%' }, { translateY: '-50%' }] }}>
                  {renderMarker(m)}
                </View>
              );
            })
          : null}
        <View style={{ position: 'absolute', right: 0, bottom: 0, paddingHorizontal: 4, paddingVertical: 1, backgroundColor: 'rgba(255,255,255,0.8)', borderTopLeftRadius: 4 }}>
          <Text allowFontScaling={false} style={{ fontSize: 10, color: '#333333' }}>
            {OSM_ATTRIBUTION}
          </Text>
        </View>
      </View>
    );
  };
}
