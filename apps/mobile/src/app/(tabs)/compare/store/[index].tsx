import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { dateTime, km, num, sizeText, storeAddress } from '@grocery/client';
import { useAppState } from '../../../../state/app-state';
import { speakable, storeAt } from '../../../../logic/results';
import { Badge, Button, CardBody, Money, Notice, Screen, Section, Separator, Txt, styles } from '../../../../ui/components';
import { space } from '../../../../ui/theme';

/** a label / amount line of the totals card */
function KV({ k, v, strong }: { k: string; v: number; strong?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 32 }} accessible accessibilityLabel={`${k}: ${num(v)} שקלים`}>
      <Txt variant={strong ? 'headline' : 'body'} style={styles.grow}>
        {k}
      </Txt>
      <Money value={v} variant={strong ? 'headline' : 'body'} />
    </View>
  );
}

/** the per-item breakdown of one store, pushed in the השוואה stack (the web's /store/[index]) */
export default function StoreDetailScreen() {
  const { index } = useLocalSearchParams<{ index: string }>();
  const { last } = useAppState();
  const found = storeAt(last, index);

  if (!last || !found)
    return (
      <Screen>
        <Notice action={<Button label="לתוצאות" onPress={() => router.back()} />}>לא נמצאו נתוני חנות. בצעו השוואה מחדש.</Notice>
      </Screen>
    );

  const { option: o } = found;
  const promos = last.meta.promotionsIncluded !== false;
  const title = `${o.store.chainName} · ${o.store.name}`;

  return (
    <Screen>
      <Stack.Screen options={{ title }} />
      <View style={{ gap: space.xs }}>
        <Txt variant="title2" accessibilityRole="header">
          {title}
        </Txt>
        <Txt variant="subheadline" tone="secondaryLabel">
          {storeAddress(o.store)}
          {o.distanceKm === null ? '' : o.store.locationPrecision === 'city' ? '' : ` · ${km(o.distanceKm)}`}
        </Txt>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
          {o.distanceKm === null ? <Badge tone="warning" text="מיקום לא ידוע · אין נתוני מרחק" /> : o.store.locationPrecision === 'city' ? <Badge text="מיקום משוער" /> : null}
        </View>
      </View>

      {!o.complete ? (
        <Notice tone="warn" testID="partial-store-note">
          {o.missingItems.length} מתוך {o.basketItemCount} מוצרים לא זמינים בחנות הזו: {o.missingItems.map((m) => m.nameHe).join(', ')}. הסכום כאן הוא רק עבור המוצרים הזמינים, ולכן הוא אינו סכום של סל מלא.
        </Notice>
      ) : null}
      <Txt variant="subheadline" accessibilityLabel={speakable(o.comparisonLine)} style={styles.tabular}>
        {o.comparisonLine}
      </Txt>

      <Section>
        <CardBody>
          <KV k={promos ? 'סכום לפני מבצעים' : 'סכום המוצרים'} v={o.subtotal} />
          {promos ? <KV k="חיסכון מבצעים" v={o.savings} /> : null}
          {'clubSavings' in o && o.clubSavings > 0 ? <KV k="מתוכו חיסכון מועדון" v={o.clubSavings} /> : null}
          <KV k={o.complete ? 'סה״כ לתשלום' : 'סכום חלקי לתשלום'} v={o.finalTotal} strong />
          <Txt variant="subheadline" accessibilityLabel={speakable(o.explanation)}>
            {o.explanation}
          </Txt>
        </CardBody>
      </Section>

      {o.appliedPromos.length > 0 ? (
        <Section title="מבצעים שהופעלו">
          {o.appliedPromos.map((p, i) => (
            <View key={p.promoId}>
              {i > 0 ? <Separator /> : null}
              <View style={[styles.row, { flexWrap: 'wrap' }]} accessible accessibilityLabel={`${p.label}${p.clubOnly ? ', מועדון' : ''}${p.scope === 'basket' ? ', על כל הסל' : ''}: חיסכון ${num(p.savings)} שקלים`}>
                <Txt style={styles.grow}>{p.label}</Txt>
                {p.clubOnly ? <Badge tone="club" text="מועדון" /> : null}
                {p.scope === 'basket' ? <Badge text="על כל הסל" /> : null}
                <Money value={-p.savings} />
              </View>
            </View>
          ))}
        </Section>
      ) : null}

      <Section title="פירוט פריטים" footer={promos ? undefined : 'המחירים אינם כוללים מבצעים או הטבות מועדון.'}>
        {o.items.map((it, i) => {
          const discounted = it.finalTotal !== it.regularTotal;
          return (
            <View key={it.productId} testID="item-row">
              {i > 0 ? <Separator /> : null}
              <View style={{ paddingHorizontal: space.l, paddingVertical: space.m, gap: space.xs }}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.s }}>
                  <Txt variant="headline" style={styles.grow}>
                    {it.nameHe}
                  </Txt>
                  {/* the struck price is said as "מחיר קודם", not only shown crossed out (never a visual-only meaning) */}
                  {discounted ? <Money value={it.regularTotal} strike tone="secondaryLabel" /> : null}
                  <Money value={it.finalTotal} />
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
                  {it.priceSource === 'name' ? <Badge tone="warning" text="מחיר לפי התאמת שם" /> : null}
                  {it.match?.sizeStatus === 'different' ? <Badge tone="warning" text="גודל שונה מהמבוקש" /> : null}
                  {it.priceSource === 'chain' ? <Badge tone="warning" text="מחיר מסניף אחר ברשת · זמינות בסניף לא מאומתת" /> : null}
                  {it.isStale ? <Badge tone="warning" icon="warning" text={`מחיר ישן (מעל ${last.meta.staleAfterHours} שעות)`} /> : null}
                </View>
                {it.match ? (
                  <Txt variant="footnote" tone="secondaryLabel" testID="matched-item">
                    המוצר שנמצא בחנות: {it.match.name}
                    {it.match.size ? ` (${sizeText(it.match.size)})` : ' (גודל לא ידוע)'} · מחיר מדף {num(it.match.listedPrice)} ₪
                    {it.match.sizeStatus === 'different' ? ` — המחיר מנורמל לפי מחיר ליחידה ל-${sizeText(it.match.requestedSize)} שביקשתם: ${num(it.unitPrice)} ₪` : ''}
                    {it.match.sizeStatus === 'incomparable' ? ' — לא ניתן להשוות גודל (יחידות מידה שונות), המחיר לא נורמל' : ''}
                    {it.match.sizeStatus === 'unknown' ? ' — לא ניתן לאמת את הגודל' : ''}
                  </Txt>
                ) : null}
                <Txt variant="footnote" tone="secondaryLabel" accessibilityLabel={`כמות ${num(it.qty)} כפול ${num(it.unitPrice)} שקלים. עודכן ${dateTime(it.priceUpdatedAt)}`}>
                  {num(it.qty)} × {num(it.unitPrice)} ₪ · עודכן {dateTime(it.priceUpdatedAt)}
                </Txt>
                {it.appliedPromos.map((p) => (
                  <Txt key={p.promoId} variant="footnote" tone="secondaryLabel" accessibilityLabel={`${p.label}${p.clubOnly ? ', מועדון' : ''}: חיסכון ${num(p.savings)} שקלים`}>
                    {p.label}
                    {p.clubOnly ? ' · מועדון' : ''} (−{num(p.savings)} ₪)
                  </Txt>
                ))}
              </View>
            </View>
          );
        })}
      </Section>
    </Screen>
  );
}
