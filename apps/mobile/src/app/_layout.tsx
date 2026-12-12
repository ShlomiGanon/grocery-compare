import { useMemo } from 'react';
import { I18nManager, Platform, useColorScheme, View } from 'react-native';
import { DarkTheme, DefaultTheme, LocaleProvider, Stack, ThemeProvider, type NativeStackNavigationOptions } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { createMobileServices, type MobileServices } from '../platform';
import { AppStateProvider } from '../state/app-state';
import { Txt } from '../ui/components';
import { useColors } from '../ui/theme';

// Hebrew, right to left everywhere (the first tab at the right edge, back at the right, chevrons pointing left). A development or
// store build is RTL from the first frame (app.json: extra.forcesRTL through expo-localization); in Expo Go this takes effect from
// the second launch, because React Native applies forceRTL on the next start.
if (!I18nManager.isRTL) {
  I18nManager.allowRTL(true);
  I18nManager.forceRTL(true);
}
// In a browser, I18nManager does nothing: the page's own direction and language make the layout right to left (react-native-web
// follows the document's dir) and let the browser and screen readers treat the text as Hebrew.
if (Platform.OS === 'web' && typeof document !== 'undefined') {
  document.documentElement.dir = 'rtl';
  document.documentElement.lang = 'he';
}

/** the services are built once; a missing or bad EXPO_PUBLIC_API_URL is shown, not thrown on every render */
function build(): { services: MobileServices } | { error: string } {
  try {
    return { services: createMobileServices() };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

function ConfigError({ message }: { message: string }) {
  const c = useColors();
  return (
    <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 12, backgroundColor: c.systemBackground }}>
      <Txt variant="title2" accessibilityRole="header">
        האפליקציה לא הוגדרה
      </Txt>
      <Txt>כתובת השרת חסרה או שגויה, ולכן אי אפשר להשוות מחירים.</Txt>
      {/* for the developer who builds the app (README, "Running against a local API") */}
      <Txt variant="footnote" tone="secondaryLabel">
        {message}
      </Txt>
    </View>
  );
}

export default function RootLayout() {
  const built = useMemo(build, []);
  const c = useColors();
  const dark = useColorScheme() === 'dark';
  const base = dark ? DarkTheme : DefaultTheme;
  const theme = { ...base, colors: { ...base.colors, primary: c.tint, background: c.systemBackground, card: c.secondaryBackground, text: c.label, border: c.separator } };
  const sheet = { presentation: 'formSheet', sheetAllowedDetents: [0.6, 1], sheetGrabberVisible: true, headerShown: false, contentStyle: { backgroundColor: c.elevatedBackground } } satisfies NativeStackNavigationOptions;

  return (
    // gestures (swipe to delete in the basket) need the gesture root around everything
    <GestureHandlerRootView style={{ flex: 1 }}>
      <LocaleProvider direction="rtl">
        <ThemeProvider value={theme}>
          <StatusBar style="auto" />
          {'error' in built ? (
            <ConfigError message={built.error} />
          ) : (
            <AppStateProvider services={built.services}>
              <Stack>
                <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                {/* short, focused tasks as sheets from anywhere: where to compare from, and the loyalty clubs */}
                <Stack.Screen name="location" options={{ ...sheet, title: 'מיקום' }} />
                <Stack.Screen name="clubs" options={{ ...sheet, title: 'מועדוני לקוחות' }} />
              </Stack>
            </AppStateProvider>
          )}
        </ThemeProvider>
      </LocaleProvider>
    </GestureHandlerRootView>
  );
}
