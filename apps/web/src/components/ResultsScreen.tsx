'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { AlertTriangle, ChevronRight, RefreshCw, ShoppingBasket, Users } from 'lucide-react';
import type { CompareOption, CompareResponse, RankingMode } from '@/lib/types';
import { dateTime, km, storeAddress, useAppState } from '@/lib/state';
import { fixed2 } from '@/lib/format';
import { Money, Speakable } from '@/components/Money';
import { LargeTitle } from '@/components/AppBar';
import { Sheet } from '@/components/Sheet';
import { ClubSettings, OnboardingCard } from '@/components/Settings';
import { StoreRow } from '@/components/StoreRow';
import { Segmented } from '@/components/Segmented';
import { useFlip } from '@/lib/motion';

/** the ranking modes, in the order of the segmented control */
const MODES: Array<{ id: RankingMode; label: string; hint: string }> = [
  { id: 'cheapest', label: 'הכי זול', hint: 'הסל המלא הזול ביותר ראשון; במחיר שווה — הקרוב יותר.' },
  { id: 'nearest', label: 'הכי קרוב', hint: 'החנות הקרובה ביותר שיש בה את כל הסל ראשונה; במרחק שווה — הזולה יותר.' },
  { id: 'balanced', label: 'משוקלל', hint: 'מחיר הסל ועלות הנסיעה יחד, לפי משקל המרחק שבחרתם במסך המיקום.' },
];

function RankingModeControl({ mode, onChange }: { mode: RankingMode; onChange: (m: RankingMode) => void }) {
  return (
    <div>
      <Segmented options={MODES} value={mode} onChange={onChange} label="סדר התוצאות" testId="ranking-mode" />
      <p className="muted" style={{ marginTop: 0 }}>{MODES.find((m) => m.id === mode)?.hint}</p>
    </div>
  );
}

/**
 * Results that arrive while the comparison still runs: in the order the stores first appeared (rows do not jump around as better
 * stores arrive); re-sorted by the ranking only when the user asks or when loading finishes.
 */
function LiveResults({ live, order, onSort }: { live: CompareResponse; order: string[]; onSort: () => void }) {
  const pos = (id: string) => (order.indexOf(id) < 0 ? order.length : order.indexOf(id));
  const rows = [...live.options].sort((a, b) => pos(a.store.id) - pos(b.store.id));
  const sorted = rows.every((o, i) => o.rank === i + 1);
  return (
    <div data-testid="live-results">
      <div className="row spread" style={{ marginBottom: 8 }}>
        <span className="muted">{rows.length} חנויות עד עכשיו — הרשימה מתעדכנת</span>
        {!sorted && <button className="small" onClick={onSort}>מיון לפי הדירוג</button>}
      </div>
      <ol className="store-list" aria-label="חנויות שנמצאו עד עכשיו">
        {rows.map((o, i) => (
          <li key={o.store.id}>
            <StoreRow
              store={o.store}
              rank={o.rank}
              rankLabel="דירוג נוכחי"
              testId="live-card"
              index={i}
              total={o.finalTotal}
              where={
                <>
                  {storeAddress(o.store)}
                  {o.store.locationPrecision === 'city' ? <> · <span className="badge">מיקום משוער</span></> : <> · {km(o.distanceKm)}</>}
                  {!o.complete && <> · <span className="badge warn">{o.missingItems.length} מתוך {o.basketItemCount} מוצרים לא זמינים</span></>}
                </>
              }
            />
          </li>
        ))}
      </ol>
      <div className="card skeleton-card" aria-hidden="true">
        <div className="skeleton skeleton-line" style={{ width: '60%' }} />
        <div className="skeleton skeleton-line" style={{ width: '40%' }} />
      </div>
    </div>
  );
}

/** placeholder cards in the shape of the results, shown while a first comparison runs */
function ResultsSkeleton() {
  return (
    <div aria-hidden="true" data-testid="results-skeleton">
      <div className="map skeleton" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="card skeleton-card">
          <div className="row">
            <div className="skeleton skeleton-circle" />
            <div className="grow">
              <div className="skeleton skeleton-line" style={{ width: '60%' }} />
              <div className="skeleton skeleton-line" style={{ width: '40%' }} />
            </div>
            <div className="skeleton skeleton-line" style={{ width: 70, height: 22 }} />
          </div>
          <div className="skeleton skeleton-line" style={{ width: '90%', marginTop: 12 }} />
          <div className="skeleton skeleton-line" style={{ width: '75%' }} />
        </div>
      ))}
    </div>
  );
}

/** one store card; a store with missing items says so, and its total is labelled as partial */
function OptionCard({ o, idx, index, cheapest }: { o: CompareOption; idx: number; index: number; cheapest: boolean }) {
  const partial = !o.complete;
  return (
    <StoreRow
      store={o.store}
      rank={o.rank}
      testId={partial ? 'partial-card' : 'option-card'}
      index={index}
      total={o.finalTotal}
      partial={partial}
      cheapest={cheapest}
      where={
        <>
          {storeAddress(o.store)}
          {o.store.locationPrecision === 'city' ? <> · <span className="badge" data-testid="approx-location">מיקום משוער</span></> : <> · {km(o.distanceKm)}</>}
        </>
      }
    >
      {/* the store next to the others: vs. the cheapest total and the nearest store */}
      <p className="comparison-line tabular" data-testid="comparison-line"><Speakable text={o.comparisonLine} /></p>

      {(partial || o.savings > 0 || o.clubSavings > 0 || o.unreliableItemCount > 0 || o.staleItemCount > 0 || o.promoData?.state === 'not_current') && (
        <div className="store-badges">
          {partial && (
            <span className="badge warn" data-testid="missing-badge">
              {o.missingItems.length} מתוך {o.basketItemCount} מוצרים לא זמינים
            </span>
          )}
          {o.savings > 0 && <span className="badge ok">חיסכון <Money value={o.savings} /></span>}
          {/* the club share of the saving, named in words; the colour only repeats it */}
          {o.clubSavings > 0 && <span className="badge club" data-testid="club-savings">חיסכון מועדון <Money value={o.clubSavings} /></span>}
          {o.promoData?.state === 'not_current' && (
            <span className="badge warn" data-testid="promos-not-current"><AlertTriangle className="icon" aria-hidden="true" />מבצעים לא עדכניים · מחיר רגיל</span>
          )}
          {o.unreliableItemCount > 0 && (
            <span className="badge warn" data-testid="unreliable-badge">{o.unreliableItemCount} מחירים פחות אמינים</span>
          )}
          {o.staleItemCount > 0 && (
            <span className="badge warn"><AlertTriangle className="icon" aria-hidden="true" />{o.staleItemCount} מחירים לא מעודכנים</span>
          )}
        </div>
      )}
      {partial && <p className="muted" style={{ margin: '0 0 8px' }}>לא זמינים כאן: {o.missingItems.map((m) => m.nameHe).join(', ')}</p>}

      <p style={{ margin: '4px 0 0', font: 'var(--text-subheadline)' }}><Speakable text={o.explanation} /></p>

      <details>
        <summary>
          <span>
            פירוט הציון<span className="sr-only"> — {o.store.chainName} {o.store.name}</span>
          </span>
        </summary>
        <table className="kv">
          <tbody>
            <tr><td>{partial ? 'סכום חלקי (רק המוצרים הזמינים)' : 'סה״כ לתשלום'}</td><td><Money value={o.scoreBreakdown.finalTotal} /></td></tr>
            <tr>
              <td>{o.store.locationPrecision === 'city' ? 'עלות נסיעה (מרחק משוער בתוך העיר)' : `עלות נסיעה (${km(o.scoreBreakdown.roundTripKm)} הלוך-חזור)`}</td>
              <td><Money value={o.scoreBreakdown.distanceCost} /></td>
            </tr>
            {o.scoreBreakdown.reliabilityPenalty > 0 && (
              <tr><td>קנס מחירים פחות אמינים</td><td><Money value={o.scoreBreakdown.reliabilityPenalty} /></td></tr>
            )}
            <tr><td><strong>ציון (נמוך = טוב)</strong></td><td className="num"><strong>{fixed2(o.score)}</strong></td></tr>
          </tbody>
        </table>
      </details>

      <Link href={`/store/${idx}`} className="disclosure">
        <span>
          פירוט מוצר-מוצר<span className="sr-only"> — {o.store.chainName} {o.store.name}</span>
        </span>
        <ChevronRight className="icon dir" aria-hidden="true" />
      </Link>
    </StoreRow>
  );
}

/**
 * a list of option cards (an <ol>: a screen reader says "list, 5 items" and each card has its own heading) that slides rows to
 * their new places when the ranking changes (FLIP, spring)
 */
function OptionList({ options, indexOf, cheapestIds, label }: { options: CompareOption[]; indexOf: (o: CompareOption) => number; cheapestIds: Set<string>; label: string }) {
  const ref = useFlip<HTMLOListElement>([options.map((o) => o.store.id).join()]);
  return (
    <ol ref={ref} className="store-list" aria-label={label}>
      {options.map((o, i) => (
        <li key={o.store.id} data-flip-key={o.store.id}>
          <OptionCard o={o} idx={indexOf(o)} index={i} cheapest={cheapestIds.has(o.store.id)} />
        </li>
      ))}
    </ol>
  );
}

const NO_IDS = new Set<string>();

const ResultsMap = dynamic(() => import('@/components/ResultsMap'), {
  ssr: false,
  loading: () => <div className="map" />,
});

/** a saved result older than this is compared again when the app opens (newer ones are shown as they are) */
export const RESULT_FRESH_MS = 15 * 60_000;

export default function ResultsScreen() {
  const { api, hydrated, basket, sampleBasket, location, recentLocations, radiusKm, clubs, rankingMode, last, lastStale, update, compare, runCompare } = useAppState();
  const [sheet, setSheet] = useState<'clubs' | null>(null);
  const { loading, live, error, mismatch } = compare;
  const started = useRef(false);
  const [elapsed, setElapsed] = useState(0);
  // streaming: the order stores first appeared in (rows never jump while loading)
  const [order, setOrder] = useState<string[]>([]);

  // progress while a (cold) comparison runs: it can take ~15 s when prices are fetched live
  useEffect(() => {
    if (!loading) {
      setElapsed(0);
      // keep the same (empty) array when there is nothing to clear: a new [] is a state change, and it re-rendered the whole
      // results once more right after they opened (Phase 9, render cost)
      setOrder((o) => (o.length ? [] : o));
      return;
    }
    const t0 = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [loading]);
  useEffect(() => {
    if (live) setOrder((o) => [...o, ...live.options.map((x) => x.store.id).filter((id) => !o.includes(id))]);
  }, [live]);

  const retry = () => runCompare({ force: true });

  // one polite live region, always in the DOM (a region added together with its text is often not announced): "updating" when a
  // comparison starts (the auto-refresh after a settings change included), then what came out of it
  const [announce, setAnnounce] = useState('');
  const announced = useRef(false);
  useEffect(() => {
    if (loading) {
      announced.current = true;
      setAnnounce(last ? 'מעדכנים את התוצאות…' : 'משווים מחירים בין חנויות…');
      return;
    }
    if (!announced.current) return; // a result already on screen when the page opened is not news
    announced.current = false;
    if (error || !last) return setAnnounce(''); // an error has its own alert
    const full = last.options.filter((o) => o.complete);
    const best = full.length ? full.reduce((a, b) => (b.finalTotal < a.finalTotal ? b : a)) : null;
    setAnnounce(
      best
        ? `התוצאות עודכנו: ${full.length} חנויות עם כל הסל. הזולה: ${best.store.chainName} ${best.store.name}, ${fixed2(best.finalTotal)} שקלים.`
        : last.options.length
          ? `התוצאות עודכנו: אין חנות עם כל הסל; ${last.options.length} חנויות עם חלק מהסל.`
          : 'התוצאות עודכנו: לא נמצאו חנויות.',
    );
    // only the start and the end of a comparison are announced
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  // a new user (no location, no basket, nothing compared yet) starts with a sample basket, so the first comparison needs no typing
  const sampleAsked = useRef(false);
  const newUser = hydrated && !location && !last && basket.length === 0 && recentLocations.length === 0;
  useEffect(() => {
    if (!newUser || sampleAsked.current) return;
    sampleAsked.current = true;
    api
      .sampleBasket()
      .then((r) => {
        if (r.items.length) update({ basket: r.items.map((i) => ({ productId: i.productId, nameHe: i.nameHe, qty: i.qty })), sampleBasket: true });
      })
      .catch(() => undefined); // without it the user builds a basket themselves (the empty-basket card says how)
  }, [newUser, api, update]);

  // on opening: a saved location (and a basket) means the comparison runs by itself — a returning user needs no tap. A result
  // that is recent and answers exactly these settings is shown as it is. A new user's first comparison starts the moment the
  // onboarding card gives a location.
  useEffect(() => {
    if (!hydrated || started.current || !location || basket.length === 0) return;
    started.current = true;
    const fresh = !!last && Date.now() - Date.parse(last.meta.generatedAt) < RESULT_FRESH_MS;
    runCompare({ force: !fresh });
  }, [hydrated, location, basket.length, last, runCompare]);

  // the onboarding card goes away once it gives a location, and the focused control (its button or field) goes with it: focus
  // moves to the page title, so the keyboard and the screen reader carry on from the top of the results, not from <body>
  const onboarding = useRef(false);
  if (hydrated && !location) onboarding.current = true;
  useEffect(() => {
    if (!location || !onboarding.current) return;
    onboarding.current = false;
    const a = document.activeElement;
    if (a && a !== document.body && a.isConnected) return;
    const h = document.querySelector<HTMLElement>('main h1');
    if (!h) return;
    h.tabIndex = -1;
    h.focus();
  }, [location]);

  const meta = last?.meta;
  const nothingYet = !!meta && meta.storesLoading && last!.options.length === 0;

  // the store list is still loading for the first time: check again every 20 s instead of telling the user there are no stores
  useEffect(() => {
    if (!nothingYet || loading) return;
    const id = setTimeout(() => runCompare({ force: true }), 20_000);
    return () => clearTimeout(id);
  }, [nothingYet, loading, runCompare, last]);

  const streaming = loading && !!live && live.options.length > 0;
  // stable per result, so the map is only rebuilt when the result changes
  const full = useMemo(() => last?.options.filter((o) => o.complete) ?? [], [last]);
  const partial = useMemo(() => last?.options.filter((o) => !o.complete) ?? [], [last]);
  const indexOf = (o: CompareOption) => last!.options.indexOf(o);
  // "הכי זול": the full basket(s) with the lowest total, whatever the ranking mode
  const minFull = full.length ? Math.min(...full.map((o) => o.finalTotal)) : null;
  const cheapestIds = new Set(full.filter((o) => o.finalTotal === minFull).map((o) => o.store.id));

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="results-announcer">{announce}</div>
      <div className="title-row">
        <LargeTitle text="השוואת סל">השוואת סל</LargeTitle>
        {location && (
          <button onClick={retry} disabled={loading || basket.length === 0} className="small">
            <RefreshCw className="icon" aria-hidden="true" />
            רענון
          </button>
        )}
      </div>

      {/* no location yet: one card, two equal ways to give one; nothing else competes with it */}
      {hydrated && !location && <OnboardingCard />}

      {/* the location is in the bar (AppShell); basket and clubs change here; the results follow by themselves (auto-refresh) */}
      {location && (
        <div className="settings-chips">
          <Link href="/basket" className="btn small" data-testid="edit-basket">
            <ShoppingBasket className="icon" aria-hidden="true" />
            <span>{sampleBasket ? 'סל לדוגמה' : 'הסל'} ({basket.length})</span>
          </Link>
          <button type="button" className="small" onClick={() => setSheet('clubs')} data-testid="open-clubs-sheet" aria-haspopup="dialog">
            <Users className="icon" aria-hidden="true" />
            <span>מועדונים{clubs.length > 0 ? ` (${clubs.length})` : ''}</span>
          </button>
        </div>
      )}
      <Sheet open={sheet === 'clubs'} onClose={() => setSheet(null)} title="מועדוני לקוחות" testId="clubs-sheet">
        <ClubSettings inSheet />
      </Sheet>

      {location && <RankingModeControl mode={rankingMode} onChange={(m) => update({ rankingMode: m })} />}

      {loading && (
        <div data-testid="progress">
          {/* the announcer above speaks for this line (it changes every second while the timer runs) */}
          <p className="muted" style={{ textAlign: 'center' }}>
            {last && !streaming
              ? 'מעדכנים את התוצאות לפי ההגדרות החדשות…'
              : elapsed < 6
                ? 'משווים מחירים בין חנויות…'
                : 'מביאים מחירים עדכניים ממקור הנתונים… התוצאות יוצגו תוך שניות ספורות, גם אם לא כל החנויות יספיקו לענות.'}
            {elapsed >= 3 && <span className="num"> ({elapsed} שנ׳)</span>}
          </p>
          {streaming ? (
            <LiveResults live={live!} order={order} onSort={() => setOrder(live!.options.map((o) => o.store.id))} />
          ) : (
            !last && <ResultsSkeleton />
          )}
        </div>
      )}

      {(mismatch || (lastStale && !last && !loading && !!location)) && (
        <div className="notice err" role="alert" data-testid="result-mismatch">
          {mismatch
            ? 'התקבלה תשובה בפורמט לא צפוי מהשרת (ייתכן שהאפליקציה והשרת הם בגרסאות שונות), ולכן לא ניתן להציג את התוצאות.'
            : 'התוצאה השמורה נוצרה בגרסה קודמת של האפליקציה ולא ניתן להציג אותה.'}{' '}
          <button className="small" onClick={retry} disabled={!location || basket.length === 0}>נסו שוב</button>
        </div>
      )}
      {error && !mismatch && (
        <div className="notice err" role="alert" data-testid="compare-error">
          {error} <button className="small" onClick={retry}>נסו שוב</button>
        </div>
      )}

      {hydrated && location && basket.length === 0 && !loading && (
        <div className="card" data-testid="empty-basket">
          <h2>הסל ריק</h2>
          <p className="muted">הוסיפו מוצרים לסל, וההשוואה תתחיל מעצמה.</p>
          <Link href="/basket" className="btn primary">הוספת מוצרים</Link>
        </div>
      )}

      {/* the previous result stays on screen, dimmed, while the settings' new result loads (until streamed stores replace it) */}
      {last && meta && !streaming && (
        <div className={loading ? 'dimmed' : undefined} aria-busy={loading} data-testid={loading ? 'results-updating' : 'results'}>
          {last.partial && last.options.length > 0 && (
            <div className="notice warn" role="status" data-testid="partial-banner">
              <p>
                חלק מהחנויות עדיין בטעינה ({last.pending.length} חנויות לא הספיקו לענות), ולכן התוצאות חלקיות. המחירים ממשיכים להיטען ברקע.
              </p>
              <button className="small" onClick={retry}>רענון התוצאות</button>
            </div>
          )}
          {meta.failedChains.length > 0 && (
            <div className="notice warn">
              לא הצלחנו לקבל נתונים מ: {meta.failedChains.map((f) => f.chainId).join(', ')}. התוצאות מבוססות על שאר הרשתות.
            </div>
          )}
          {meta.provider === 'mock' && (
            <div className="notice" data-testid="demo-banner">מצב דמו: המחירים, החנויות, המבצעים ומועדוני הלקוחות הם נתוני דמו, לא נתונים אמיתיים.</div>
          )}
          {meta.storesLoading && (
            <div className="notice info" data-testid="stores-loading">
              טוענים נתוני חנויות — זה קורה פעם אחת בלבד ועלול להימשך כמה דקות.{' '}
              {last.options.length === 0 ? 'העמוד יתרענן אוטומטית.' : 'התוצאות עשויות להיות חלקיות עד לסיום הטעינה.'}
            </div>
          )}
          {!meta.storesLoading && meta.locationsRefining && (
            <div className="notice" data-testid="locations-refining">
              מיקומי החנויות מתעדכנים ברקע לכתובת המדויקת; המרחקים עשויים להשתפר — רעננו בעוד כמה דקות.
            </div>
          )}
          {meta.notFoundNearby.length > 0 && (
            <div className="notice warn" data-testid="not-found-nearby">
              לא נמצאו בסביבה (לא נכללו בחישוב): {meta.notFoundNearby.map((n) => n.nameHe).join(', ')}.
            </div>
          )}
          {/* the user chose clubs: say why they did not change a price, never leave a silent no-op */}
          {clubs.length > 0 && meta.clubs.chains.length > 0 && meta.clubs.chains.every((c) => !c.clubData) ? (
            <div className="notice" data-testid="clubs-no-data">לרשתות שבאזור אין נתוני מועדון במקור המחירים, ולכן המועדונים שבחרתם לא השפיעו על המחירים.</div>
          ) : clubs.length > 0 && last.options.length > 0 && last.options.every((o) => o.clubSavings === 0) ? (
            <div className="notice" data-testid="clubs-no-effect">המועדונים שבחרתם לא שינו את המחירים כאן: בחנויות שנמצאו אין הנחות מועדון על מוצרי הסל.</div>
          ) : null}
          {meta.promotionsIncluded === false && (
            <div className="notice" data-testid="no-promos-note">
              המחירים המוצגים אינם כוללים מבצעים או הטבות מועדון.
            </div>
          )}
          {meta.approximateLocations && (
            <div className="notice" data-testid="approx-note">
              מיקומי חלק מהסניפים משוערים (לפי מרכז העיר), ולכן גם המרחקים משוערים.
            </div>
          )}
          {meta.unknownProductIds.length > 0 && (
            <div className="notice warn">
              {meta.unknownProductIds.length} מוצרים בסל לא זוהו ולא נכללו בחישוב.
            </div>
          )}

          {nothingYet ? (
            <div className="card" role="status">
              <div className="spinner" />
              <p className="muted" style={{ textAlign: 'center' }}>טוענים נתוני חנויות…</p>
            </div>
          ) : last.partial && last.options.length === 0 ? (
            <div className="card" data-testid="partial-banner">
              <h2>המחירים עדיין בטעינה</h2>
              <p>
                מקור הנתונים לא הספיק לענות בזמן{last.pending.length > 0 ? ` (${last.pending.length} חנויות עדיין בטעינה)` : ''}. הבקשות ממשיכות ברקע, ולכן
                ניסיון נוסף בעוד כמה שניות יהיה מהיר יותר.
              </p>
              <button className="primary" onClick={retry}>נסו שוב</button>
            </div>
          ) : full.length === 0 && meta.fullBasket.blockers.length > 0 ? (
            <div className="card" data-testid="no-full-basket">
              <h2>אין חנות בטווח שיש בה את כל הסל</h2>
              <p>
                בדקנו {meta.fullBasket.checkedStores} חנויות בטווח, ובאף אחת מהן לא נמצאו כל הפריטים.
                {partial.length > 0 ? ' למטה מופיעות חנויות שיש בהן חלק מהסל, עם הסכום של המוצרים הזמינים בלבד.' : ' אנחנו ממליצים רק על חנות אחת שבה אפשר לקנות את הסל כולו.'}
              </p>
              <p className="muted">הפריטים שחוסמים:</p>
              <ul className="list">
                {meta.fullBasket.blockers.map((b) => (
                  <li key={b.productId} data-testid="blocker">
                    <strong>{b.nameHe}</strong> — חסר ב-{b.missingInStores} מתוך {b.checkedStores} החנויות שנבדקו
                  </li>
                ))}
              </ul>
              <p>נסו להגדיל את הרדיוס, או להסיר מהסל את הפריטים האלה.</p>
              <Link href="/location" className="btn">שינוי רדיוס</Link> <Link href="/basket" className="btn">עריכת הסל</Link>
            </div>
          ) : last.options.length === 0 && meta.notFoundNearby.length > 0 ? (
            <div className="card" data-testid="nothing-found">
              <h2>לא נמצא אף פריט מהסל בסביבה</h2>
              <p className="muted">נסו להגדיל את הרדיוס או לבחור מוצרים אחרים.</p>
              <Link href="/location" className="btn">שינוי רדיוס</Link>
            </div>
          ) : meta.noStoresInRange && meta.provider === 'mock' ? (
            <div className="card" data-testid="no-stores-demo">
              <h2>אין נתוני דמו באזור שבחרתם</h2>
              <p>
                האפליקציה פועלת כרגע במצב דמו: מקור הנתונים הוא נתוני דמו בלבד ולא מחירים אמיתיים, והחנויות בו נמצאות רק בערים:{' '}
                <strong>{meta.coverage.cities.join(', ') || '—'}</strong>.
                {meta.coverage.nearestStoreKm !== null && <> החנות הקרובה ביותר בנתוני הדמו נמצאת ב{meta.coverage.nearestStoreCity ?? 'עיר אחרת'}, כ-{km(meta.coverage.nearestStoreKm)} מהמיקום שבחרתם.</>}
              </p>
              <p className="muted">כדי לקבל מחירים וחנויות אמיתיים בכל הארץ יש להפעיל את מקור הנתונים האמיתי (PRICE_PROVIDER=priceil, ראו README).</p>
              <Link href="/location" className="btn">שינוי מיקום</Link>
            </div>
          ) : meta.noStoresInRange && meta.coverage.totalStores === 0 ? (
            <div className="card" data-testid="no-stores-data">
              <h2>אין עדיין נתוני חנויות</h2>
              <p className="muted">רשימת החנויות ריקה, ייתכן שהטעינה נכשלה. נסו שוב בעוד מספר דקות.</p>
              <button onClick={retry}>נסו שוב</button>
            </div>
          ) : meta.noStoresInRange ? (
            <div className="card" data-testid="no-stores-real">
              <h2>לא נמצאו חנויות בטווח</h2>
              <p>
                לא נמצאו חנויות במרחק של עד {radiusKm} ק״מ מ{location?.label ?? 'המיקום שבחרתם'}.
                {meta.coverage.nearestStoreKm !== null && <> החנות הקרובה ביותר נמצאת ב{meta.coverage.nearestStoreCity ?? 'עיר אחרת'}, כ-{km(meta.coverage.nearestStoreKm)} משם.</>}
              </p>
              <p className="muted">נסו להגדיל את רדיוס החיפוש או לבחור מיקום אחר.</p>
              <Link href="/location" className="btn">שינוי מיקום / טווח</Link>
            </div>
          ) : last.options.length === 0 ? (
            <div className="card">
              <h2>לא נמצאו תוצאות</h2>
              <p className="muted">נסו להגדיל את רדיוס החיפוש או לשנות את הסל.</p>
              <Link href="/location" className="btn">שינוי מיקום / טווח</Link>
            </div>
          ) : (
            <>
              {/* the map shows the recommendations: stores that carry the whole basket */}
              {location && <ResultsMap user={location} options={full} partial={partial} />}
              <h2 className="sr-only" id="results-list" tabIndex={-1}>חנויות עם כל הסל</h2>
              <OptionList options={full} indexOf={indexOf} cheapestIds={cheapestIds} label="חנויות עם כל הסל" />
            </>
          )}

          {/* stores that lack some items: always after every full basket, in their own group, never compared as full totals */}
          {partial.length > 0 && !nothingYet && !(last.partial && last.options.length === 0) && (
            <section className="partial-group" data-testid="partial-group">
              <h2>חנויות שחסרים בהן מוצרים</h2>
              <p className="muted">
                בחנויות האלה אין את כל הסל. הסכום של כל אחת הוא רק עבור המוצרים הזמינים בה, ולכן הוא אינו סכום של סל מלא ואינו מושווה לסלים המלאים.
              </p>
              <OptionList options={partial} indexOf={indexOf} cheapestIds={NO_IDS} label="חנויות שחסרים בהן מוצרים" />
            </section>
          )}

          {last.options.length > 0 && (
            <p className="muted">
              המחירים כוללים מע״מ{meta.promotionsIncluded === false ? ', ללא מבצעים' : ''}. נוצר ב-{dateTime(meta.generatedAt)}.
            </p>
          )}

          {/* stores with no known location: only when asked for, never mixed into the ranking above, no distance, no map position */}
          {meta.unlocatedStores.requested && (
            <section data-testid="unlocated-section" style={{ marginTop: 32 }}>
              <h2>חנויות ללא מיקום ידוע</h2>
              {last.unlocatedOptions.length === 0 ? (
                <p className="muted" data-testid="unlocated-empty">
                  {meta.unlocatedStores.candidates === 0
                    ? 'אין סניפים ללא מיקום ידוע של הרשתות שבטווח.'
                    : `נבדקו ${meta.unlocatedStores.checked} סניפים ללא מיקום ידוע; באף אחד מהם אין את כל הסל.`}
                </p>
              ) : (
                <>
                  <p className="muted">מיקום הסניפים האלה לא ידוע, ולכן לא ניתן לחשב מרחק או עלות נסיעה. הם מדורגים ביניהם לפי מחיר בלבד.</p>
                  <ol className="store-list" aria-label="חנויות ללא מיקום ידוע">
                  {last.unlocatedOptions.map((o, idx) => (
                    <li key={o.store.id}>
                    <StoreRow
                      store={o.store}
                      rank={o.rank}
                      testId="unlocated-card"
                      index={idx}
                      total={o.finalTotal}
                      where={<>{storeAddress(o.store)} · <span className="badge warn" data-testid="unknown-location">מיקום לא ידוע · אין נתוני מרחק</span></>}
                    >
                      <p className="comparison-line tabular"><Speakable text={o.comparisonLine} /></p>
                      {(o.savings > 0 || o.clubSavings > 0 || o.unreliableItemCount > 0 || o.staleItemCount > 0) && (
                        <div className="store-badges">
                          {o.savings > 0 && <span className="badge ok">חיסכון <Money value={o.savings} /></span>}
                          {o.clubSavings > 0 && <span className="badge club">חיסכון מועדון <Money value={o.clubSavings} /></span>}
                          {o.unreliableItemCount > 0 && <span className="badge warn">{o.unreliableItemCount} מחירים פחות אמינים</span>}
                          {o.staleItemCount > 0 && <span className="badge warn"><AlertTriangle className="icon" aria-hidden="true" />{o.staleItemCount} מחירים לא מעודכנים</span>}
                        </div>
                      )}
                      <p style={{ margin: '4px 0 0', font: 'var(--text-subheadline)' }}><Speakable text={o.explanation} /></p>
                      <Link href={`/store/u${idx}`} className="disclosure">
                        <span>
                          פירוט מוצר-מוצר<span className="sr-only"> — {o.store.chainName} {o.store.name}</span>
                        </span>
                        <ChevronRight className="icon dir" aria-hidden="true" />
                      </Link>
                    </StoreRow>
                    </li>
                  ))}
                  </ol>
                </>
              )}
            </section>
          )}
        </div>
      )}
    </>
  );
}
