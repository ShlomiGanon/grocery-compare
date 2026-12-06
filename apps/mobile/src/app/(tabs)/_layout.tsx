import { NativeTabs } from 'expo-router/native-tabs';
import { useColors } from '../../ui/theme';

/**
 * Three top-level areas in the system tab bar (HIG Tab bars: few tabs, one-word labels, always visible): השוואה, סל, חשבון. The
 * first tab sits at the right edge in RTL. The native tab bar gives the platform look (Liquid Glass on current iOS, the navigation
 * bar on Android) and the screen reader's tab semantics.
 */
export default function TabsLayout() {
  const c = useColors();
  return (
    <NativeTabs tintColor={c.tint}>
      <NativeTabs.Trigger name="compare">
        <NativeTabs.Trigger.Label>השוואה</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'cart', selected: 'cart.fill' }} md="shopping_cart" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="basket">
        <NativeTabs.Trigger.Label>סל</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'basket', selected: 'basket.fill' }} md="shopping_basket" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="account">
        <NativeTabs.Trigger.Label>חשבון</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'person.crop.circle', selected: 'person.crop.circle.fill' }} md="person" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
