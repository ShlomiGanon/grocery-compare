import { Pressable, useColorScheme, View } from 'react-native';
import { router } from 'expo-router';
import { km, money, num, storeAddress, type CompareOption, type UnlocatedOption } from '@grocery/client';
import { chainLook } from '../logic/chain-look';
import { speakable } from '../logic/results';
import { Badge, Icon, Money, Txt, styles } from '../ui/components';
import { RADIUS, space, useColors } from '../ui/theme';

/** width of the chain stripe (the web's 6 px) */
const STRIPE = 6;

/**
 * One store in the results: rank, the generic store icon (no chain logos), chain · branch, where it is, the total (labelled partial
 * when items are missing), "הכי זול" as words with a check (never colour alone), the comparison line, badges and the explanation.
 * The chain's colours follow the web: a two-band stripe on the leading edge, an 8 % / 14 % tint, and the name in the brand colour only
 * where it passes 4.5:1. The chain's name is always written, so colour never carries meaning alone (HIG Color).
 * The whole card opens the per-item breakdown (pushed in the השוואה stack); the screen reader hears it as one button.
 */
export function StoreCard({ o, param, cheapest, live }: { o: CompareOption | UnlocatedOption; param: string; cheapest?: boolean; live?: boolean }) {
  const c = useColors();
  const look = chainLook(o.store, useColorScheme() === 'dark' ? 'dark' : 'light');
  const partial = !o.complete;
  const unlocated = o.distanceKm === null;
  const where = unlocated
    ? `${storeAddress(o.store)} · מיקום לא ידוע, אין נתוני מרחק`
    : o.store.locationPrecision === 'city'
      ? `${storeAddress(o.store)} · מיקום משוער`
      : `${storeAddress(o.store)} · ${km(o.distanceKm)}`;
  const badges: Array<{ text: string; said?: string; tone: 'warning' | 'club' | 'tint'; icon?: 'warning' | 'tag' }> = [];
  if (partial) badges.push({ text: `${o.missingItems.length} מתוך ${o.basketItemCount} מוצרים לא זמינים`, tone: 'warning' });
  if (o.savings > 0) badges.push({ text: `חיסכון ${money(o.savings)}`, said: `חיסכון ${num(o.savings)} שקלים`, tone: 'tint', icon: 'tag' });
  if ('clubSavings' in o && o.clubSavings > 0) badges.push({ text: `מועדון ${money(o.clubSavings)}`, said: `חיסכון מועדון ${num(o.clubSavings)} שקלים`, tone: 'club' });
  if (o.unreliableItemCount > 0) badges.push({ text: `${o.unreliableItemCount} מחירים פחות אמינים`, tone: 'warning' });
  if (o.staleItemCount > 0) badges.push({ text: `${o.staleItemCount} מחירים לא מעודכנים`, tone: 'warning', icon: 'warning' });

  const label = [
    `${live ? 'דירוג נוכחי' : 'מקום'} ${o.rank}`,
    `${look.name} ${o.store.name}`,
    where,
    `${partial ? 'סכום חלקי ' : 'סה״כ '}${num(o.finalTotal)} שקלים`,
    cheapest ? 'הכי זול' : null,
    speakable(o.comparisonLine),
    ...badges.map((b) => b.said ?? b.text),
    partial ? `לא זמינים כאן: ${o.missingItems.map((m) => m.nameHe).join(', ')}` : null,
    speakable(o.explanation),
  ]
    .filter(Boolean)
    .join('. ');

  return (
    <Pressable
      onPress={live ? undefined : () => router.push({ pathname: '/compare/store/[index]', params: { index: param } })}
      disabled={live}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={live ? undefined : "פירוט מוצר-מוצר"}
      testID={partial ? 'partial-card' : 'option-card'}
      style={({ pressed }) => [
        {
          backgroundColor: pressed ? c.tertiaryFill : (look.background ?? c.secondaryBackground),
          borderRadius: RADIUS.card,
          padding: space.l,
          paddingStart: look.branded ? space.l + STRIPE : space.l,
          gap: space.s,
          overflow: 'hidden',
        },
      ]}
    >
      {look.stripe ? (
        // the leading edge (the right in RTL): the chain's two colours, top and bottom, as on the web's store rows
        <View style={{ position: 'absolute', top: 0, bottom: 0, start: 0, width: STRIPE }} testID="chain-stripe">
          <View style={{ flex: 1, backgroundColor: look.stripe[0] }} />
          <View style={{ flex: 1, backgroundColor: look.stripe[1] }} />
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.m }}>
        <Txt variant="headline" tone="secondaryLabel" style={[styles.tabular, { minWidth: 18 }]}>
          {o.rank}
        </Txt>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c.tertiaryFill, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="cart" size={18} color={c.secondaryLabel} />
        </View>
        <View style={styles.grow}>
          <Txt variant="headline">
            <Txt style={look.nameColor ? { color: look.nameColor } : undefined}>{look.name}</Txt> <Txt tone="secondaryLabel">· {o.store.name}</Txt>
          </Txt>
          <Txt variant="footnote" tone="secondaryLabel">
            {where}
          </Txt>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          {partial ? (
            <Txt variant="caption" tone="secondaryLabel">
              סכום חלקי
            </Txt>
          ) : null}
          <Money value={o.finalTotal} variant="title3" />
        </View>
        {live ? null : <Icon name="chevron" size={14} color={c.secondaryLabel} />}
      </View>
      {cheapest ? (
        <View style={{ flexDirection: 'row' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: c.tint, borderRadius: RADIUS.pill, paddingHorizontal: space.s, minHeight: 24 }} testID="cheapest-badge">
            <Icon name="check" size={13} color={c.onTint} />
            <Txt variant="footnote" style={{ color: c.onTint, fontWeight: '600' }}>
              הכי זול
            </Txt>
          </View>
        </View>
      ) : null}
      <Txt variant="subheadline" style={styles.tabular}>
        {o.comparisonLine}
      </Txt>
      {badges.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
          {badges.map((b) => (
            <Badge key={b.text} text={b.text} tone={b.tone} icon={b.icon} />
          ))}
        </View>
      )}
      {partial ? (
        <Txt variant="footnote" tone="secondaryLabel">
          לא זמינים כאן: {o.missingItems.map((m) => m.nameHe).join(', ')}
        </Txt>
      ) : null}
      <Txt variant="footnote" tone="secondaryLabel">
        {o.explanation}
      </Txt>
    </Pressable>
  );
}

