// react-native-maps' Expo config plugin (plain JavaScript, no types of its own), as app.config.ts uses it
declare module 'react-native-maps/app.plugin.js' {
  import type { ExpoConfig } from 'expo/config';
  const withReactNativeMaps: (config: ExpoConfig, props: { androidGoogleMapsApiKey?: string; iosGoogleMapsApiKey?: string }) => ExpoConfig;
  export default withReactNativeMaps;
}
