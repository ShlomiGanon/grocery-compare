import { useRef, type ReactNode } from 'react';
import { I18nManager, Platform, Pressable } from 'react-native';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { Icon, Txt } from '../ui/components';
import { MIN_TARGET, space, useColors } from '../ui/theme';

/** the width of the revealed delete action: wider than the 44 pt minimum, so the word fits at larger text sizes */
const ACTION_WIDTH = 88;

/**
 * Swipe to delete for a list row (HIG Lists: a swipe reveals the row's actions on its trailing edge). In RTL the trailing edge is
 * the left, so the row is swiped from left to right there. The gesture is only a shortcut: every row keeps its visible remove button
 * and its stepper, which is how VoiceOver, TalkBack, Switch Control and a keyboard remove a line (HIG Gestures: never the only way).
 * The revealed button says "מחיקה" in words, on the destructive colour (onDestructive keeps the word at 4.5:1 in both appearances).
 */
export function SwipeToDelete({ children, onDelete, testID }: { children: ReactNode; onDelete: () => void; testID?: string }) {
  const c = useColors();
  const ref = useRef<SwipeableMethods>(null);
  const action = () => (
    <Pressable
      onPress={() => {
        ref.current?.close();
        onDelete();
      }}
      // the row's own remove button is the accessible way; this revealed copy is not a second stop for the screen reader
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={testID ? `${testID}-action` : undefined}
      style={({ pressed }) => ({ width: ACTION_WIDTH, minHeight: MIN_TARGET, alignItems: 'center', justifyContent: 'center', gap: space.xs, backgroundColor: c.destructive, opacity: pressed ? 0.8 : 1 })}
    >
      <Icon name="trash" size={18} color={c.onDestructive} />
      <Txt variant="footnote" style={{ color: c.onDestructive, fontWeight: '600' }}>
        מחיקה
      </Txt>
    </Pressable>
  );
  // the trailing side: physical left in RTL, right in LTR
  // in a browser I18nManager does not know the layout is right to left; the page always is (app/_layout.tsx)
  const trailing = I18nManager.isRTL || Platform.OS === 'web' ? { renderLeftActions: action } : { renderRightActions: action };
  return (
    <ReanimatedSwipeable
      ref={ref}
      friction={2}
      overshootLeft={false}
      overshootRight={false}
      {...trailing}
      // the row is opaque, so the action shows only where the row has moved away
      childrenContainerStyle={{ backgroundColor: c.secondaryBackground }}
      testID={testID}
    >
      {children}
    </ReanimatedSwipeable>
  );
}
