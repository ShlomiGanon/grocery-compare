import { View } from 'react-native';
import { router } from 'expo-router';
import { Button, Txt } from '../ui/components';
import { space } from '../ui/theme';

/** a sheet's title and its "סיום" button (a sheet also closes with a downward swipe; the button is the way that always works) */
export function SheetHeader({ title }: { title: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.l, paddingTop: space.l, paddingBottom: space.s }}>
      <Txt variant="headline" accessibilityRole="header" style={{ flex: 1 }}>
        {title}
      </Txt>
      <Button kind="plain" label="סיום" onPress={() => router.back()} inSheet testID="sheet-done" />
    </View>
  );
}
