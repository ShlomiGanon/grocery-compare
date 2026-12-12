import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { errorText, num, sizeText, type Product, type SavedBasket } from '@grocery/client';
import { useAppState } from '../../../state/app-state';
import { SwipeToDelete } from '../../../features/swipe-to-delete';
import { Badge, Button, CardBody, Field, Icon, Notice, Screen, Section, Separator, Stepper, Txt, styles } from '../../../ui/components';
import { MIN_TARGET, space, useColors } from '../../../ui/theme';

/** the basket: product search in the navigation bar, quantity steppers, saved baskets, and the way back to the comparison */
export default function BasketScreen() {
  const { api, basket, addProduct, changeQty, removeLine, setBasket, last, location } = useAppState();
  const c = useColors();
  const [text, setText] = useState('');
  const [results, setResults] = useState<Product[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedBasket[]>([]);
  const [basketName, setBasketName] = useState('');
  const [msg, setMsg] = useState<{ tone: 'err' | 'info'; text: string } | null>(null);

  // search as you type, after a short pause (the web's 250 ms)
  useEffect(() => {
    const t = text.trim();
    if (!t) {
      setResults([]);
      setSearchError(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const h = setTimeout(async () => {
      try {
        const r = await api.searchProducts(t, 10);
        if (!cancelled) {
          setResults(r.items);
          setSearchError(null);
        }
      } catch (e) {
        if (!cancelled) setSearchError(errorText(e));
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(h);
    };
  }, [text, api]);

  async function loadSaved() {
    try {
      setSaved((await api.listBaskets()).items);
    } catch {
      /* offline: the saved baskets are on the server; the basket itself is on the device */
    }
  }
  useEffect(() => {
    void loadSaved();
    // once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save() {
    if (!basketName.trim() || basket.length === 0) return;
    try {
      await api.saveBasket({ name: basketName.trim(), items: basket.map((l) => ({ productId: l.productId, nameHe: l.nameHe, qty: l.qty })) });
      setBasketName('');
      setMsg({ tone: 'info', text: 'הסל נשמר' });
      await loadSaved();
    } catch (e) {
      setMsg({ tone: 'err', text: `שמירת הסל נכשלה. ${errorText(e)}` });
    }
  }
  async function remove(id: string) {
    try {
      await api.deleteBasket(id);
      await loadSaved();
    } catch (e) {
      setMsg({ tone: 'err', text: `מחיקת הסל נכשלה. ${errorText(e)}` });
    }
  }

  return (
    <Screen>
      {/* the search field lives in the navigation bar (HIG Search fields); typing shows matches above the basket */}
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            placeholder: 'חפשו מוצר לפי שם או ברקוד',
            hideWhenScrolling: false,
            autoCapitalize: 'none',
            onChangeText: (e) => setText(e.nativeEvent.text),
            onCancelButtonPress: () => setText(''),
          },
        }}
      />
      {msg ? <Notice tone={msg.tone}>{msg.text}</Notice> : null}

      {text.trim() ? (
        <Section title="תוצאות חיפוש">
          {searching ? <ActivityIndicator color={c.secondaryLabel} style={{ padding: space.l }} accessibilityLabel="מחפש" /> : null}
          {searchError ? (
            <CardBody>
              <Notice tone="err">{searchError}</Notice>
            </CardBody>
          ) : null}
          {!searching && !searchError && results.length === 0 ? (
            <CardBody>
              <Txt tone="secondaryLabel">לא נמצאו מוצרים</Txt>
            </CardBody>
          ) : null}
          {results.map((p, i) => {
            const inBasket = basket.some((l) => l.productId === p.id);
            const detail = [p.brand, p.size ? sizeText(p.size) : null, p.isWeighted ? 'במשקל' : null].filter(Boolean).join(' · ');
            return (
              <View key={p.id}>
                {i > 0 ? <Separator /> : null}
                <Pressable
                  onPress={() => addProduct(p)}
                  disabled={inBasket}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: inBasket }}
                  // the visible word first, then the product (the name contains the label)
                  accessibilityLabel={inBasket ? `בסל: ${p.nameHe}` : `הוספה: ${p.nameHe} לסל`}
                  accessibilityHint={detail || undefined}
                  style={({ pressed }) => [styles.row, pressed ? { backgroundColor: c.tertiaryFill } : null]}
                >
                  <View style={styles.grow}>
                    <Txt>{p.nameHe}</Txt>
                    {detail ? (
                      <Txt variant="footnote" tone="secondaryLabel">
                        {detail}
                      </Txt>
                    ) : null}
                  </View>
                  {inBasket ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <Icon name="check" size={16} color={c.tint} />
                      <Txt variant="subheadline" tone="secondaryLabel">
                        בסל
                      </Txt>
                    </View>
                  ) : (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <Icon name="plus" size={16} color={c.tint} />
                      <Txt variant="subheadline" tone="tint">
                        הוספה
                      </Txt>
                    </View>
                  )}
                </Pressable>
              </View>
            );
          })}
        </Section>
      ) : null}

      <Section title={`הסל שלי (${basket.length})`} footer={basket.length === 0 ? undefined : 'הכמות יורדת ב־1 (או ב־0.5 ק״ג למוצר במשקל); בכמות 0 המוצר יוצא מהסל. אפשר גם להחליק שורה ימינה כדי למחוק אותה.'}>
        {basket.length === 0 ? (
          <CardBody>
            <Txt tone="secondaryLabel">הסל ריק. חפשו מוצרים בשדה החיפוש למעלה והוסיפו אותם.</Txt>
          </CardBody>
        ) : (
          basket.map((l, i) => {
            const notFound = last?.meta.notFoundNearby?.some((n) => n.productId === l.productId);
            return (
              <View key={l.productId}>
                {i > 0 ? <Separator /> : null}
                {/* swipe toward the trailing edge to delete (a shortcut; the remove button and the stepper stay the way for everyone) */}
                <SwipeToDelete onDelete={() => removeLine(l.productId)} testID={`basket-line-${l.productId}`}>
                  <View style={[styles.row, { flexWrap: 'wrap' }]}>
                    <View style={[styles.grow, { minWidth: 120, gap: 2 }]}>
                      <Txt>{l.nameHe}</Txt>
                      <View style={{ flexDirection: 'row', gap: space.xs, flexWrap: 'wrap' }}>
                        {l.isWeighted ? <Badge text="ק״ג" /> : null}
                        {notFound ? <Badge tone="warning" text="לא נמצא בסביבה" /> : null}
                      </View>
                    </View>
                    <Stepper
                      label={`כמות ${l.nameHe}`}
                      valueText={l.isWeighted ? `${num(l.qty)} ק״ג` : num(l.qty)}
                      onStep={(d) => changeQty(l.productId, d)}
                      decreaseLabel={`הפחת ${l.nameHe}`}
                      increaseLabel={`הוסף ${l.nameHe}`}
                    />
                    <Pressable
                      onPress={() => removeLine(l.productId)}
                      accessibilityRole="button"
                      accessibilityLabel={`הסר ${l.nameHe}`}
                      style={{ width: MIN_TARGET, height: MIN_TARGET, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Icon name="close" size={18} color={c.secondaryLabel} />
                    </Pressable>
                  </View>
                </SwipeToDelete>
              </View>
            );
          })
        )}
      </Section>

      {basket.length > 0 ? (
        <Section title="שמירת הסל">
          <CardBody>
            <View style={{ flexDirection: 'row', gap: space.s, alignItems: 'center' }}>
              <Field value={basketName} onChangeText={setBasketName} placeholder="שם לשמירת הסל" accessibilityLabel="שם לשמירת הסל" returnKeyType="done" onSubmitEditing={() => void save()} style={{ flex: 1 }} />
              <Button label="שמירה" onPress={() => void save()} disabled={!basketName.trim()} />
            </View>
          </CardBody>
        </Section>
      ) : null}

      {saved.length > 0 ? (
        <Section title="סלים שמורים">
          {saved.map((b, i) => (
            <View key={b.id}>
              {i > 0 ? <Separator /> : null}
              <View style={[styles.row, { flexWrap: 'wrap' }]}>
                <Txt style={styles.grow}>
                  {b.name} <Txt tone="secondaryLabel">({b.items.length} פריטים)</Txt>
                </Txt>
                <Button kind="plain" label="טעינה" accessibilityLabel={`טעינה: הסל ${b.name}`} onPress={() => setBasket(b.items.map((x) => ({ productId: x.productId, nameHe: x.nameHe, qty: x.qty })))} />
                <Button kind="destructive" label="מחיקה" accessibilityLabel={`מחיקה: הסל ${b.name}`} onPress={() => void remove(b.id)} />
              </View>
            </View>
          ))}
        </Section>
      ) : null}

      <Button
        kind="primary"
        block
        label="השוואת מחירים"
        disabled={basket.length === 0}
        accessibilityHint={location ? undefined : 'קודם בוחרים מיקום במסך ההשוואה'}
        onPress={() => router.navigate('/compare')}
        testID="go-compare"
      />
    </Screen>
  );
}
