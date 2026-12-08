import { NativeTabs } from 'expo-router/native-tabs';
import { TabsDirection } from '../../ui/tabs-direction';
import { useColors } from '../../ui/theme';

/**
 * Three top-level areas in the system tab bar (HIG Tab bars: few tabs, one-word labels, always visible): השוואה, סל, חשבון. The
 * first tab sits at the right edge in RTL. The native tab bar gives the platform look (Liquid Glass on current iOS, the navigation
 * bar on Android) and the screen reader's tab semantics. Filled SF Symbols, as the HIG prefers for tab bars. In a browser the tabs are
 * Radix Tabs, which set their own direction: TabsDirection makes them, and everything inside them, right to left.
 */
export default function TabsLayout() {
  const c = useColors();
  return (
    <TabsDirection>
      <NativeTabs tintColor={c.tint}>
        <NativeTabs.Trigger name="compare">
          <NativeTabs.Trigger.Label>השוואה</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf="cart.fill" md="shopping_cart" />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="basket">
          <NativeTabs.Trigger.Label>סל</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf="basket.fill" md="shopping_basket" />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="account">
          <NativeTabs.Trigger.Label>חשבון</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf="person.crop.circle.fill" md="person" />
        </NativeTabs.Trigger>
      </NativeTabs>
    </TabsDirection>
  );
}
