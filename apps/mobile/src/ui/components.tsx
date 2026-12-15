import { type ReactNode } from 'react';
import { AccessibilityInfo, I18nManager, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps, type TextProps, type ViewStyle } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { money, num } from '@grocery/client';
import { MIN_TARGET, RADIUS, space, type, useColors, type Colors } from './theme';

// ---------- text ----------

type Variant = keyof typeof type;
/** text in one of the HIG styles; `tone` picks a semantic colour (never a raw one) */
export function Txt({ variant = 'body', tone = 'label', style, ...rest }: TextProps & { variant?: Variant; tone?: keyof Colors }) {
  const c = useColors();
  return <Text {...rest} style={[type[variant], { color: c[tone] }, style]} />;
}

/** a price: "12.90 ₪" on screen, "12.90 שקלים" for VoiceOver / TalkBack (a sign is read inconsistently by speech) */
export function Money({ value, variant = 'body', strike, tone }: { value: number; variant?: Variant; strike?: boolean; tone?: keyof Colors }) {
  return (
    <Txt variant={variant} tone={tone} accessibilityLabel={`${strike ? 'מחיר קודם ' : ''}${num(value)} שקלים`} style={[styles.tabular, strike && styles.strike]}>
      {money(value)}
    </Txt>
  );
}

// ---------- icons ----------

/** SF Symbols on iPhone (licensed for apps on Apple platforms), Material Symbols on Android; directional ones mirror in RTL */
const ICONS = {
  chevron: { ios: 'chevron.forward', android: 'chevron_right', mirror: true },
  location: { ios: 'location.fill', android: 'my_location' },
  pin: { ios: 'mappin.and.ellipse', android: 'location_on' },
  cart: { ios: 'cart', android: 'shopping_cart' },
  basket: { ios: 'basket', android: 'shopping_basket' },
  clubs: { ios: 'person.2', android: 'group' },
  check: { ios: 'checkmark', android: 'check' },
  history: { ios: 'clock.arrow.circlepath', android: 'history' },
  search: { ios: 'magnifyingglass', android: 'search' },
  person: { ios: 'person.crop.circle', android: 'person' },
  logout: { ios: 'rectangle.portrait.and.arrow.right', android: 'logout', mirror: true },
  warning: { ios: 'exclamationmark.triangle', android: 'warning' },
  tag: { ios: 'tag', android: 'sell' },
  minus: { ios: 'minus', android: 'remove' },
  plus: { ios: 'plus', android: 'add' },
  close: { ios: 'xmark', android: 'close' },
  trash: { ios: 'trash', android: 'delete' },
} as const;
export type IconName = keyof typeof ICONS;

/** decorative by default (hidden from the screen reader): the control around it carries the name */
export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color: string }) {
  const icon = ICONS[name];
  // SF Symbols' ".forward" glyphs mirror by themselves in a right-to-left layout; Material glyphs (Android, and the web build, which
  // draws the same Material Symbols font) do not. In a browser I18nManager does not know the layout is RTL; the page always is.
  const flip = 'mirror' in icon && icon.mirror && ((Platform.OS === 'android' && I18nManager.isRTL) || Platform.OS === 'web');
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" style={flip ? styles.flip : undefined}>
      <SymbolView name={{ ios: icon.ios, android: icon.android, web: icon.android }} size={size} tintColor={color} />
    </View>
  );
}

// ---------- layout ----------

/** a scrolling screen on the page background; under a large-title navigation bar the content insets adjust by themselves */
export function Screen({ children, inSheet, refreshControl }: { children: ReactNode; inSheet?: boolean; refreshControl?: React.ComponentProps<typeof ScrollView>['refreshControl'] }) {
  const c = useColors(inSheet);
  return (
    <ScrollView
      style={{ backgroundColor: c.systemBackground }}
      contentContainerStyle={styles.screen}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={refreshControl}
    >
      {children}
    </ScrollView>
  );
}

/** a grouped inset list section: an optional header (footnote, secondary label), rows on a card, an optional footer */
export function Section({ title, footer, children, inSheet, style }: { title?: string; footer?: ReactNode; children: ReactNode; inSheet?: boolean; style?: ViewStyle }) {
  const c = useColors(inSheet);
  return (
    <View style={[styles.section, style]}>
      {title ? (
        <Txt variant="footnote" tone="secondaryLabel" accessibilityRole="header" style={styles.sectionHeader}>
          {title}
        </Txt>
      ) : null}
      <View style={[styles.card, { backgroundColor: c.secondaryBackground }]}>{children}</View>
      {typeof footer === 'string' ? (
        <Txt variant="footnote" tone="secondaryLabel" style={styles.sectionFooter}>
          {footer}
        </Txt>
      ) : (
        footer
      )}
    </View>
  );
}

/** padding inside a card for content that is not a row */
export const CardBody = ({ children }: { children: ReactNode }) => <View style={styles.cardBody}>{children}</View>;

/** a hairline between rows, inset to the text start */
export function Separator({ inSheet }: { inSheet?: boolean }) {
  const c = useColors(inSheet);
  return <View style={[styles.separator, { backgroundColor: c.separator }]} />;
}

/**
 * A list row: >= 44 pt, the whole row is the target; ends with a disclosure chevron when it opens another view, or a checkmark when
 * it is the chosen option (said as "נבחר", never shown by colour alone). Pressed rows flash the fill.
 */
export function Row({
  title,
  subtitle,
  icon,
  value,
  onPress,
  disclosure,
  checked,
  destructive,
  accessibilityLabel,
  accessibilityHint,
  inSheet,
  testID,
}: {
  title: string;
  subtitle?: string;
  icon?: IconName;
  value?: string;
  onPress?: () => void;
  disclosure?: boolean;
  checked?: boolean;
  destructive?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  inSheet?: boolean;
  testID?: string;
}) {
  const c = useColors(inSheet);
  const color = destructive ? c.destructive : c.label;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityState={checked !== undefined ? { selected: checked } : undefined}
      accessibilityLabel={accessibilityLabel ?? [title, subtitle, value, checked ? 'נבחר' : null].filter(Boolean).join(', ')}
      accessibilityHint={accessibilityHint}
      testID={testID}
      style={({ pressed }) => [styles.row, pressed && onPress ? { backgroundColor: c.tertiaryFill } : null]}
    >
      {icon ? <Icon name={icon} color={destructive ? c.destructive : c.secondaryLabel} /> : null}
      <View style={styles.grow}>
        <Txt style={{ color }}>{title}</Txt>
        {subtitle ? (
          <Txt variant="footnote" tone="secondaryLabel">
            {subtitle}
          </Txt>
        ) : null}
      </View>
      {value ? <Txt tone="secondaryLabel">{value}</Txt> : null}
      {checked ? <Icon name="check" color={c.tint} /> : null}
      {disclosure ? <Icon name="chevron" size={14} color={c.secondaryLabel} /> : null}
    </Pressable>
  );
}

// ---------- controls ----------

/**
 * A pill button, >= 44 pt high: `primary` = tint fill (one per screen), `secondary` = fill with tint text, `plain` = text only,
 * `destructive` = red text (never the filled primary). Labels start with a verb.
 */
export function Button({
  label,
  onPress,
  kind = 'secondary',
  icon,
  disabled,
  block,
  accessibilityLabel,
  accessibilityHint,
  inSheet,
  testID,
}: {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'plain' | 'destructive';
  icon?: IconName;
  disabled?: boolean;
  block?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  inSheet?: boolean;
  testID?: string;
}) {
  const c = useColors(inSheet);
  const bg = kind === 'primary' ? c.tint : kind === 'secondary' ? c.tertiaryFill : 'transparent';
  const fg = kind === 'primary' ? c.onTint : kind === 'secondary' ? c.tintOnFill : kind === 'destructive' ? c.destructive : c.tint;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      testID={testID}
      hitSlop={4}
      style={({ pressed }) => [styles.button, block && styles.block, { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.75 : 1 }]}
    >
      {icon ? <Icon name={icon} size={18} color={fg} /> : null}
      <Text style={[type.headline, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * Segmented control: 2–5 equal segments, >= 44 pt. A radio group for the screen reader; the selected segment is marked by its lifted
 * fill, a 3:1 edge and a heavier weight together (never colour alone).
 */
export function Segmented<T extends string>({ options, value, onChange, label, inSheet, testID }: { options: ReadonlyArray<{ id: T; label: string }>; value: T; onChange: (v: T) => void; label: string; inSheet?: boolean; testID?: string }) {
  const c = useColors(inSheet);
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} testID={testID} style={[styles.segmented, { backgroundColor: c.tertiaryFill }]}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable
            key={o.id}
            onPress={() => onChange(o.id)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={o.label}
            style={[styles.segment, on && { backgroundColor: c.segmentSelected, borderColor: c.segmentEdge, borderWidth: StyleSheet.hairlineWidth * 2 }]}
          >
            <Text numberOfLines={2} style={[type.subheadline, { color: c.label, fontWeight: on ? '600' : '400', textAlign: 'center' }]}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * A stepper (quantity, radius, weight): − value +, each button >= 44 pt. For VoiceOver / TalkBack it is one adjustable element
 * (swipe up / down), and the new value is announced; no layout animation (a frequent action).
 */
export function Stepper({ label, valueText, onStep, canDecrease = true, canIncrease = true, decreaseLabel = 'הפחתה', increaseLabel = 'הוספה', inSheet, testID }: {
  label: string;
  valueText: string;
  onStep: (dir: 1 | -1) => void;
  canDecrease?: boolean;
  canIncrease?: boolean;
  decreaseLabel?: string;
  increaseLabel?: string;
  inSheet?: boolean;
  testID?: string;
}) {
  const c = useColors(inSheet);
  const step = (dir: 1 | -1) => {
    if ((dir === 1 && !canIncrease) || (dir === -1 && !canDecrease)) return;
    onStep(dir);
  };
  const btn = (dir: 1 | -1) => {
    const enabled = dir === 1 ? canIncrease : canDecrease;
    return (
      <Pressable
        onPress={() => step(dir)}
        disabled={!enabled}
        accessibilityLabel={dir === 1 ? increaseLabel : decreaseLabel}
        hitSlop={4}
        style={({ pressed }) => [styles.stepBtn, { backgroundColor: pressed ? c.separator : c.tertiaryFill, opacity: enabled ? 1 : 0.4 }]}
      >
        <Icon name={dir === 1 ? 'plus' : 'minus'} size={16} color={c.tintOnFill} />
      </Pressable>
    );
  };
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: valueText }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
      testID={testID}
      style={styles.stepper}
    >
      {btn(-1)}
      <Txt style={[styles.tabular, styles.stepValue]}>{valueText}</Txt>
      {btn(1)}
    </View>
  );
}

/** a text field: >= 44 pt, 17 pt text, a 3:1 edge so it is visible on the card and the page */
export function Field(props: TextInputProps & { inSheet?: boolean }) {
  const c = useColors(props.inSheet);
  return (
    <TextInput
      placeholderTextColor={c.secondaryLabel}
      {...props}
      style={[type.body, styles.field, { color: c.label, borderColor: c.fieldEdge, backgroundColor: c.secondaryBackground }, props.style]}
    />
  );
}

// ---------- status ----------

const TONE = { info: { color: 'tint', icon: null }, warn: { color: 'warning', icon: 'warning' }, err: { color: 'destructive', icon: 'warning' }, plain: { color: 'secondaryLabel', icon: null } } as const;

/** a message box; an error is an alert for the screen reader. The text itself says what happened (the colour only repeats it). */
export function Notice({ tone = 'plain', children, action, testID }: { tone?: keyof typeof TONE; children: ReactNode; action?: ReactNode; testID?: string }) {
  const c = useColors();
  const t = TONE[tone];
  return (
    <View testID={testID} accessibilityRole={tone === 'err' ? 'alert' : undefined} style={[styles.notice, { backgroundColor: c.secondaryBackground, borderColor: c[t.color] }]}>
      <View style={styles.noticeRow}>
        {t.icon ? <Icon name={t.icon} size={18} color={c[t.color]} /> : null}
        <Txt variant="subheadline" style={styles.grow}>
          {children}
        </Txt>
      </View>
      {action ? <View style={styles.noticeAction}>{action}</View> : null}
    </View>
  );
}

/** a small label in a semantic colour, always with words (never colour alone) */
export function Badge({ text, tone = 'secondaryLabel', icon }: { text: string; tone?: 'secondaryLabel' | 'warning' | 'club' | 'tint'; icon?: IconName }) {
  const c = useColors();
  return (
    <View style={[styles.badge, { borderColor: c[tone] }]}>
      {icon ? <Icon name={icon} size={12} color={c[tone]} /> : null}
      <Txt variant="caption" tone={tone} style={{ fontWeight: '600' }}>
        {text}
      </Txt>
    </View>
  );
}

/** speak a short status (the end of a comparison, a changed quantity): the native counterpart of the web's polite live region */
export const announce = (text: string) => {
  if (text) AccessibilityInfo.announceForAccessibility(text);
};

export const styles = StyleSheet.create({
  screen: { paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: space.xxl * 2, gap: space.l },
  section: { gap: space.s - 2 },
  sectionHeader: { paddingHorizontal: space.l, textTransform: 'none' },
  sectionFooter: { paddingHorizontal: space.l },
  card: { borderRadius: RADIUS.card, overflow: 'hidden' },
  cardBody: { padding: space.l, gap: space.m },
  separator: { height: StyleSheet.hairlineWidth, marginStart: space.l },
  row: { minHeight: MIN_TARGET, paddingHorizontal: space.l, paddingVertical: space.m - 2, flexDirection: 'row', alignItems: 'center', gap: space.m },
  grow: { flex: 1 },
  button: { minHeight: MIN_TARGET, paddingHorizontal: space.l + 2, paddingVertical: space.s + 2, borderRadius: RADIUS.pill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.s, alignSelf: 'flex-start' },
  block: { alignSelf: 'stretch' },
  segmented: { flexDirection: 'row', borderRadius: 10, padding: 2, gap: 2 },
  segment: { flex: 1, minHeight: MIN_TARGET, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.xs },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: space.s },
  stepBtn: { width: MIN_TARGET, height: MIN_TARGET, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center' },
  stepValue: { minWidth: 36, textAlign: 'center' },
  field: { minHeight: MIN_TARGET, borderWidth: 1, borderRadius: 10, paddingHorizontal: space.m, paddingVertical: space.s },
  notice: { borderRadius: RADIUS.card, borderStartWidth: 4, padding: space.m, gap: space.s },
  noticeRow: { flexDirection: 'row', gap: space.s, alignItems: 'flex-start' },
  noticeAction: { flexDirection: 'row', gap: space.s, flexWrap: 'wrap' },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 3, borderWidth: 1, borderRadius: RADIUS.pill, paddingHorizontal: 6, paddingVertical: 1 },
  tabular: { fontVariant: ['tabular-nums'] },
  strike: { textDecorationLine: 'line-through' },
  flip: { transform: [{ scaleX: -1 }] },
});
