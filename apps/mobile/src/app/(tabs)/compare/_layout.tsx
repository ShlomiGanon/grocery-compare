import { Stack } from 'expo-router';
import { useColors } from '../../../ui/theme';
import { webHeaderOptions } from '../../../ui/web-header';

/** the compare tab's navigation stack: a large title that collapses into the bar on scroll (HIG Navigation bars) */
export default function Layout() {
  const c = useColors();
  return (
    <Stack screenOptions={{ ...webHeaderOptions, headerLargeTitleEnabled: true, headerLargeTitleShadowVisible: false, headerShadowVisible: false, headerLargeStyle: { backgroundColor: c.systemBackground }, headerStyle: { backgroundColor: c.systemBackground }, headerTintColor: c.tint, headerTitleStyle: { color: c.label }, contentStyle: { backgroundColor: c.systemBackground } }}>
      <Stack.Screen name="index" options={{ title: 'השוואת סל' }} />
      <Stack.Screen name="store/[index]" options={{ title: 'פירוט חנות', headerLargeTitleEnabled: false, headerBackTitle: 'תוצאות' }} />
    </Stack>
  );
}
