import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, View } from 'react-native';
import { router } from 'expo-router';
import { dateTime, km, placeName, type RankingMode } from '@grocery/client';
import { useAppState } from '../../../state/app-state';
import { clubsNote, offlineNote, resultsAnnouncement, resultsState, splitOptions } from '../../../logic/results';
import { LocationChooser } from '../../../features/location-chooser';
import { StoreCard } from '../../../features/store-card';
import { ResultsMap } from '../../../features/results-map';
import { announce, Button, CardBody, Notice, Screen, Section, Segmented, Txt, styles } from '../../../ui/components';
import { space, useColors } from '../../../ui/theme';

/** the ranking modes, in the order of the segmented control (the web's labels and hints) */
const MODES: Array<{ id: RankingMode; label: string; hint: string }> = [
  { id: 'cheapest', label: 'הכי זול', hint: 'הסל המלא הזול ביותר ראשון; במחיר שווה — הקרוב יותר.' },
  { id: 'nearest', label: 'הכי קרוב', hint: 'החנות הקרובה ביותר שיש בה את כל הסל ראשונה; במרחק שווה — הזולה יותר.' },
  { id: 'balanced', label: 'משוקלל', hint: 'מחיר הסל ועלות הנסיעה יחד, לפי משקל המרחק שבחרתם בחשבון.' },
];

/** a new user's home: one card, two equal ways in (device location / address); the comparison starts as soon as a place exists */
function OnboardingCard() {
  const { radiusKm, basket, sampleBasket } = useAppState();
  return (
    <Section>
      <CardBody>
        <Txt variant="title3" accessibilityRole="header">
          איפה לחפש חנויות?
        </Txt>
        <Txt variant="subheadline" tone="secondaryLabel">
          נשווה את מחיר הסל בחנויות במרחק של עד {radiusKm} ק״מ. המיקום משמש רק לחיפוש החנויות הקרובות.
        </Txt>
        <LocationChooser />
        {basket.length > 0 ? (
          <Txt variant="footnote" tone="secondaryLabel" testID="onboarding-basket">
            {sampleBasket ? 'סל לדוגמה' : 'הסל שלכם'}: {basket.map((l) => l.nameHe).join(', ')}
          </Txt>
        ) : null}
      </CardBody>
    </Section>
  );
}

/** a card for an empty or problem state: a heading, the explanation and its actions */
function StateCard({ title, children, actions, testID }: { title: string; children?: React.ReactNode; actions?: React.ReactNode; testID?: string }) {
  return (
    <Section>
      <CardBody>
        <View testID={testID} style={{ gap: space.s }}>
          <Txt variant="headline" accessibilityRole="header">
            {title}
          </Txt>
          {children}
          {actions ? <View style={styles.noticeAction}>{actions}</View> : null}
        </View>
      </CardBody>
    </Section>
  );
}

export default function CompareScreen() {
  const { hydrated, launch, basket, sampleBasket, location, radiusKm, clubs, rankingMode, last, lastStale, update, compare, runCompare } = useAppState();
  const { loading, live, error, code, mismatch } = compare;
  const c = useColors();
  const retry = () => runCompare({ force: true });

  // a place but an empty basket: the app opens on the basket tab (README, Journeys)
  const routed = useRef(false);
  useEffect(() => {
    if (!launch || routed.current) return;
    routed.current = true;
    if (launch.action === 'basket') router.navigate('/basket');
  }, [launch]);

  // seconds since a (cold) comparison started: it can take ~15 s when prices are fetched live
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!loading) return setElapsed(0);
    const t0 = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [loading]);

  // VoiceOver / TalkBack hear the start and the end of a comparison (the web's polite live region)
  const announced = useRef(false);
  useEffect(() => {
    if (loading) {
      announced.current = true;
      announce(last ? 'מעדכנים את התוצאות…' : 'משווים מחירים בין חנויות…');
    } else if (announced.current) {
      announced.current = false;
      if (!error && last) announce(resultsAnnouncement(last));
    }
    // only the start and the end
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  // the store list is still loading for the first time: check again every 20 s instead of saying there are no stores
  const state = last ? resultsState(last) : null;
  useEffect(() => {
    if (state !== 'stores-loading' || loading) return;
    const id = setTimeout(retry, 20_000);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, loading, last]);

  if (!hydrated)
    return (
      <Screen>
        <ActivityIndicator color={c.secondaryLabel} accessibilityLabel="טוען" style={{ marginTop: space.xxl }} />
      </Screen>
    );

  const streaming = loading && !!live && live.options.length > 0;
  const { full, partial, cheapestIds } = splitOptions(last);
  const offline = offlineNote(code, last);
  const meta = last?.meta;
  const clubsText = last ? clubsNote(last, clubs.length) : null;
  const changeRange = <Button label="שינוי מיקום / טווח" onPress={() => router.push('/location')} />;

  return (
    <Screen refreshControl={location ? <RefreshControl refreshing={loading && !!last && !streaming} onRefresh={retry} tintColor={c.secondaryLabel} /> : undefined}>
      {!location ? <OnboardingCard /> : null}

      {location ? (
        <>
          {/* where, what and which clubs: each opens its own place; the results follow by themselves (auto-refresh) */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
            <Button icon="pin" label={placeName(location)} accessibilityLabel={`מיקום: ${placeName(location)}, עד ${radiusKm} ק״מ`} accessibilityHint="שינוי המיקום" onPress={() => router.push('/location')} testID="open-location-sheet" />
            <Button icon="basket" label={`${sampleBasket ? 'סל לדוגמה' : 'הסל'} (${basket.length})`} onPress={() => router.navigate('/basket')} testID="edit-basket" />
            <Button icon="clubs" label={`מועדונים${clubs.length > 0 ? ` (${clubs.length})` : ''}`} onPress={() => router.push('/clubs')} testID="open-clubs-sheet" />
          </View>
          <View style={{ gap: space.s }}>
            <Segmented options={MODES} value={rankingMode} onChange={(m) => update({ rankingMode: m })} label="סדר התוצאות" testID="ranking-mode" />
            <Txt variant="footnote" tone="secondaryLabel">
              {MODES.find((m) => m.id === rankingMode)?.hint}
            </Txt>
          </View>
        </>
      ) : null}

      {loading ? (
        <View style={{ gap: space.s }} testID="progress">
          <Txt variant="footnote" tone="secondaryLabel" style={{ textAlign: 'center' }}>
            {last && !streaming
              ? 'מעדכנים את התוצאות לפי ההגדרות החדשות…'
              : elapsed < 6
                ? 'משווים מחירים בין חנויות…'
                : 'מביאים מחירים עדכניים ממקור הנתונים… התוצאות יוצגו תוך שניות ספורות, גם אם לא כל החנויות יספיקו לענות.'}
            {elapsed >= 3 ? ` (${elapsed} שנ׳)` : ''}
          </Txt>
          {!last && !streaming ? <ActivityIndicator color={c.secondaryLabel} /> : null}
          {streaming ? (
            <View style={{ gap: space.s }} testID="live-results">
              <Txt variant="footnote" tone="secondaryLabel">
                {live!.options.length} חנויות עד עכשיו — הרשימה מתעדכנת
              </Txt>
              {live!.options.map((o) => (
                <StoreCard key={o.store.id} o={o} param="" live />
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      {offline ? (
        <Notice tone="warn" testID="offline-note" action={<Button label="נסו שוב" onPress={retry} />}>
          {offline}
        </Notice>
      ) : mismatch || (lastStale && !last && !loading && !!location) ? (
        <Notice tone="err" testID="result-mismatch" action={<Button label="נסו שוב" onPress={retry} disabled={!location || basket.length === 0} />}>
          {mismatch ? 'התקבלה תשובה בפורמט לא צפוי מהשרת (ייתכן שהאפליקציה והשרת הם בגרסאות שונות), ולכן לא ניתן להציג את התוצאות.' : 'התוצאה השמורה נוצרה בגרסה קודמת של האפליקציה ולא ניתן להציג אותה.'}
        </Notice>
      ) : error ? (
        <Notice tone="err" testID="compare-error" action={<Button label="נסו שוב" onPress={retry} />}>
          {error}
        </Notice>
      ) : null}

      {location && basket.length === 0 && !loading ? (
        <StateCard title="הסל ריק" testID="empty-basket" actions={<Button kind="primary" label="הוספת מוצרים" onPress={() => router.navigate('/basket')} />}>
          <Txt tone="secondaryLabel">הוסיפו מוצרים לסל, וההשוואה תתחיל מעצמה.</Txt>
        </StateCard>
      ) : null}

      {/* the previous result stays on screen, dimmed, while the new one loads (until streamed stores replace it) */}
      {last && meta && !streaming ? (
        <View style={{ gap: space.l, opacity: loading ? 0.5 : 1 }} accessibilityState={{ busy: loading }} testID={loading ? 'results-updating' : 'results'}>
          {last.partial && last.options.length > 0 ? (
            <Notice tone="warn" testID="partial-banner" action={<Button label="רענון התוצאות" onPress={retry} />}>
              חלק מהחנויות עדיין בטעינה ({last.pending.length} חנויות לא הספיקו לענות), ולכן התוצאות חלקיות. המחירים ממשיכים להיטען ברקע.
            </Notice>
          ) : null}
          {meta.failedChains.length > 0 ? <Notice tone="warn">לא הצלחנו לקבל נתונים מ: {meta.failedChains.map((f) => f.chainId).join(', ')}. התוצאות מבוססות על שאר הרשתות.</Notice> : null}
          {meta.provider === 'mock' ? <Notice testID="demo-banner">מצב דמו: המחירים, החנויות, המבצעים ומועדוני הלקוחות הם נתוני דמו, לא נתונים אמיתיים.</Notice> : null}
          {meta.storesLoading ? (
            <Notice tone="info" testID="stores-loading">
              טוענים נתוני חנויות — זה קורה פעם אחת בלבד ועלול להימשך כמה דקות. {last.options.length === 0 ? 'המסך יתרענן אוטומטית.' : 'התוצאות עשויות להיות חלקיות עד לסיום הטעינה.'}
            </Notice>
          ) : meta.locationsRefining ? (
            <Notice testID="locations-refining">מיקומי החנויות מתעדכנים ברקע לכתובת המדויקת; המרחקים עשויים להשתפר — משכו למטה לרענון בעוד כמה דקות.</Notice>
          ) : null}
          {meta.notFoundNearby.length > 0 ? <Notice tone="warn" testID="not-found-nearby">לא נמצאו בסביבה (לא נכללו בחישוב): {meta.notFoundNearby.map((n) => n.nameHe).join(', ')}.</Notice> : null}
          {clubsText ? <Notice testID="clubs-note">{clubsText}</Notice> : null}
          {meta.promotionsIncluded === false ? <Notice testID="no-promos-note">המחירים המוצגים אינם כוללים מבצעים או הטבות מועדון.</Notice> : null}
          {meta.approximateLocations ? <Notice testID="approx-note">מיקומי חלק מהסניפים משוערים (לפי מרכז העיר), ולכן גם המרחקים משוערים.</Notice> : null}
          {meta.unknownProductIds.length > 0 ? <Notice tone="warn">{meta.unknownProductIds.length} מוצרים בסל לא זוהו ולא נכללו בחישוב.</Notice> : null}

          {state === 'stores-loading' ? (
            <StateCard title="טוענים נתוני חנויות…">
              <ActivityIndicator color={c.secondaryLabel} />
            </StateCard>
          ) : state === 'still-loading' ? (
            <StateCard title="המחירים עדיין בטעינה" testID="partial-banner" actions={<Button kind="primary" label="נסו שוב" onPress={retry} />}>
              <Txt>
                מקור הנתונים לא הספיק לענות בזמן{last.pending.length > 0 ? ` (${last.pending.length} חנויות עדיין בטעינה)` : ''}. הבקשות ממשיכות ברקע, ולכן ניסיון נוסף בעוד כמה שניות יהיה מהיר יותר.
              </Txt>
            </StateCard>
          ) : state === 'no-full-basket' ? (
            <StateCard
              title="אין חנות בטווח שיש בה את כל הסל"
              testID="no-full-basket"
              actions={
                <>
                  <Button label="שינוי רדיוס" onPress={() => router.push('/location')} />
                  <Button label="עריכת הסל" onPress={() => router.navigate('/basket')} />
                </>
              }
            >
              <Txt>
                בדקנו {meta.fullBasket.checkedStores} חנויות בטווח, ובאף אחת מהן לא נמצאו כל הפריטים.
                {partial.length > 0 ? ' למטה מופיעות חנויות שיש בהן חלק מהסל, עם הסכום של המוצרים הזמינים בלבד.' : ' אנחנו ממליצים רק על חנות אחת שבה אפשר לקנות את הסל כולו.'}
              </Txt>
              <Txt variant="subheadline" tone="secondaryLabel">
                הפריטים שחוסמים:
              </Txt>
              {meta.fullBasket.blockers.map((b) => (
                <Txt key={b.productId} variant="subheadline" testID="blocker">
                  • {b.nameHe} — חסר ב-{b.missingInStores} מתוך {b.checkedStores} החנויות שנבדקו
                </Txt>
              ))}
              <Txt variant="subheadline">נסו להגדיל את הרדיוס, או להסיר מהסל את הפריטים האלה.</Txt>
            </StateCard>
          ) : state === 'nothing-found' ? (
            <StateCard title="לא נמצא אף פריט מהסל בסביבה" testID="nothing-found" actions={changeRange}>
              <Txt tone="secondaryLabel">נסו להגדיל את הרדיוס או לבחור מוצרים אחרים.</Txt>
            </StateCard>
          ) : state === 'no-stores-demo' ? (
            <StateCard title="אין נתוני דמו באזור שבחרתם" testID="no-stores-demo" actions={changeRange}>
              <Txt>
                האפליקציה פועלת כרגע במצב דמו: מקור הנתונים הוא נתוני דמו בלבד ולא מחירים אמיתיים, והחנויות בו נמצאות רק בערים: {meta.coverage.cities.join(', ') || '—'}.
                {meta.coverage.nearestStoreKm !== null ? ` החנות הקרובה ביותר בנתוני הדמו נמצאת ב${meta.coverage.nearestStoreCity ?? 'עיר אחרת'}, כ-${km(meta.coverage.nearestStoreKm)} מהמיקום שבחרתם.` : ''}
              </Txt>
            </StateCard>
          ) : state === 'no-stores-data' ? (
            <StateCard title="אין עדיין נתוני חנויות" testID="no-stores-data" actions={<Button label="נסו שוב" onPress={retry} />}>
              <Txt tone="secondaryLabel">רשימת החנויות ריקה, ייתכן שהטעינה נכשלה. נסו שוב בעוד מספר דקות.</Txt>
            </StateCard>
          ) : state === 'no-stores' ? (
            <StateCard title="לא נמצאו חנויות בטווח" testID="no-stores-real" actions={changeRange}>
              <Txt>
                לא נמצאו חנויות במרחק של עד {radiusKm} ק״מ מ{location?.label ?? 'המיקום שבחרתם'}.
                {meta.coverage.nearestStoreKm !== null ? ` החנות הקרובה ביותר נמצאת ב${meta.coverage.nearestStoreCity ?? 'עיר אחרת'}, כ-${km(meta.coverage.nearestStoreKm)} משם.` : ''}
              </Txt>
              <Txt tone="secondaryLabel">נסו להגדיל את רדיוס החיפוש או לבחור מיקום אחר.</Txt>
            </StateCard>
          ) : state === 'no-results' ? (
            <StateCard title="לא נמצאו תוצאות" actions={changeRange}>
              <Txt tone="secondaryLabel">נסו להגדיל את רדיוס החיפוש או לשנות את הסל.</Txt>
            </StateCard>
          ) : (
            <View style={{ gap: space.m }} accessibilityLabel="חנויות עם כל הסל">
              {location ? <ResultsMap user={location} full={full} partial={partial} /> : null}
              <Txt variant="footnote" tone="secondaryLabel" accessibilityRole="header" style={{ paddingHorizontal: space.l }}>
                חנויות עם כל הסל
              </Txt>
              {full.map((o) => (
                <StoreCard key={o.store.id} o={o} param={String(last.options.indexOf(o))} cheapest={cheapestIds.has(o.store.id)} />
              ))}
            </View>
          )}

          {/* stores that lack some items: always after every full basket, in their own group, never compared as full totals */}
          {partial.length > 0 && state !== 'stores-loading' && state !== 'still-loading' ? (
            <View style={{ gap: space.m }} testID="partial-group">
              <Txt variant="headline" accessibilityRole="header">
                חנויות שחסרים בהן מוצרים
              </Txt>
              <Txt variant="footnote" tone="secondaryLabel">
                בחנויות האלה אין את כל הסל. הסכום של כל אחת הוא רק עבור המוצרים הזמינים בה, ולכן הוא אינו סכום של סל מלא ואינו מושווה לסלים המלאים.
              </Txt>
              {partial.map((o) => (
                <StoreCard key={o.store.id} o={o} param={String(last.options.indexOf(o))} />
              ))}
            </View>
          ) : null}

          {last.options.length > 0 ? (
            <Txt variant="footnote" tone="secondaryLabel">
              המחירים כוללים מע״מ{meta.promotionsIncluded === false ? ', ללא מבצעים' : ''}. נוצר ב-{dateTime(meta.generatedAt)}.
            </Txt>
          ) : null}

          {/* stores with no known location: only when asked for, never mixed into the ranking, no distance */}
          {meta.unlocatedStores.requested ? (
            <View style={{ gap: space.m }} testID="unlocated-section">
              <Txt variant="headline" accessibilityRole="header">
                חנויות ללא מיקום ידוע
              </Txt>
              {last.unlocatedOptions.length === 0 ? (
                <Txt variant="footnote" tone="secondaryLabel" testID="unlocated-empty">
                  {meta.unlocatedStores.candidates === 0 ? 'אין סניפים ללא מיקום ידוע של הרשתות שבטווח.' : `נבדקו ${meta.unlocatedStores.checked} סניפים ללא מיקום ידוע; באף אחד מהם אין את כל הסל.`}
                </Txt>
              ) : (
                <>
                  <Txt variant="footnote" tone="secondaryLabel">
                    מיקום הסניפים האלה לא ידוע, ולכן לא ניתן לחשב מרחק או עלות נסיעה. הם מדורגים ביניהם לפי מחיר בלבד.
                  </Txt>
                  {last.unlocatedOptions.map((o, i) => (
                    <StoreCard key={o.store.id} o={o} param={`u${i}`} />
                  ))}
                </>
              )}
            </View>
          ) : null}
        </View>
      ) : null}
    </Screen>
  );
}
