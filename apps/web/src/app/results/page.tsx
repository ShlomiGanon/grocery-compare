'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { errorCode, errorText } from '@/lib/errors';
import type { CompareResponse } from '@/lib/types';
import { dateTime, km, money, storeAddress, useAppState } from '@/lib/state';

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
      {rows.map((o) => (
        <div key={o.store.id} className="card" data-testid="live-card">
          <div className="row">
            <div className="rank" aria-label={`דירוג נוכחי ${o.rank}`}>{o.rank}</div>
            <div className="grow">
              <strong>{o.store.chainName}</strong> · {o.store.name}
              <div className="muted">
                {storeAddress(o.store)}
                {o.store.locationPrecision === 'city' ? <> · <span className="badge">מיקום משוער</span></> : <> · {km(o.distanceKm)}</>}
              </div>
            </div>
            <div className="total num">{money(o.finalTotal)}</div>
          </div>
        </div>
      ))}
      <div className="card skeleton-card" aria-hidden="true">
        <div className="skeleton skeleton-line" style={{ width: '60%' }} />
        <div className="skeleton skeleton-line" style={{ width: '40%' }} />
      </div>
    </div>
  );
}

/** placeholder cards in the shape of the results, shown while a comparison runs */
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

const ResultsMap = dynamic(() => import('@/components/ResultsMap'), {
  ssr: false,
  loading: () => <div className="map" />,
});

export default function ResultsPage() {
  const { api, hydrated, basket, location, radiusKm, clubs, distanceWeight, includeUnlocated, borrowedPriceRatio, last, lastStale, update } = useAppState();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const [elapsed, setElapsed] = useState(0);
  const [mismatch, setMismatch] = useState(false);
  // streaming: the latest intermediate answer, and the order stores first appeared in (rows never jump while loading)
  const [live, setLive] = useState<CompareResponse | null>(null);
  const [order, setOrder] = useState<string[]>([]);

  // progress while a (cold) comparison runs: it can take ~30 s when prices are fetched live
  useEffect(() => {
    if (!loading) {
      setElapsed(0);
      return;
    }
    const t0 = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [loading]);

  const run = useCallback(async () => {
    if (!location || basket.length === 0) return;
    setLoading(true);
    setError(null);
    setMismatch(false);
    setLive(null);
    setOrder([]);
    const onProgress = (p: CompareResponse) => {
      setLive(p);
      setOrder((o) => [...o, ...p.options.map((x) => x.store.id).filter((id) => !o.includes(id))]);
    };
    try {
      const res = await api.compareLive({
        items: basket.map((l) => ({ productId: l.productId, qty: l.qty })),
        location: { lat: location.lat, lng: location.lng },
        radiusKm,
        // borrowedPriceRatio null = the server's configured default
        preferences: { clubs, distanceWeight, includeUnlocated, ...(borrowedPriceRatio !== null ? { borrowedPriceRatio } : {}) },
        topN: 5,
      }, onProgress);
      update({ last: res });
      // Best-effort persistence of preferences (do not block or fail the comparison).
      api.savePreferences({ clubs, distanceWeight, radiusKm, includeUnlocated, ...(borrowedPriceRatio !== null ? { borrowedPriceRatio } : {}) }).catch(() => undefined);
    } catch (e) {
      setError(errorText(e));
      setMismatch(errorCode(e) === 'BAD_RESPONSE');
    } finally {
      setLoading(false);
      setLive(null);
    }
  }, [api, basket, location, radiusKm, clubs, distanceWeight, includeUnlocated, borrowedPriceRatio, update]);

  useEffect(() => {
    if (!hydrated || started.current) return;
    started.current = true;
    if (new URLSearchParams(window.location.search).get('run') === '1') {
      window.history.replaceState(null, '', '/results');
      void run();
    }
  }, [hydrated, run]);

  const meta = last?.meta;
  const nothingYet = !!meta && meta.storesLoading && last!.options.length === 0;

  // the store list is still loading for the first time: check again every 20 s instead of telling the user there are no stores
  useEffect(() => {
    if (!nothingYet || loading) return;
    const id = setTimeout(() => void run(), 20_000);
    return () => clearTimeout(id);
  }, [nothingYet, loading, run, last]);

  return (
    <>
      <div className="row spread">
        <h1>תוצאות</h1>
        <button onClick={() => void run()} disabled={loading || !location || basket.length === 0}>רענון</button>
      </div>

      {loading && (
        <div data-testid="progress">
          <p className="muted" role="status" style={{ textAlign: 'center' }}>
            {elapsed < 6
              ? 'משווים מחירים בין חנויות…'
              : 'מביאים מחירים עדכניים ממקור הנתונים… התוצאות יוצגו תוך שניות ספורות, גם אם לא כל החנויות יספיקו לענות.'}
            {elapsed >= 3 && <span className="num"> ({elapsed} שנ׳)</span>}
          </p>
          {live && live.options.length > 0 ? (
            <LiveResults live={live} order={order} onSort={() => setOrder(live.options.map((o) => o.store.id))} />
          ) : (
            <ResultsSkeleton />
          )}
        </div>
      )}

      {(mismatch || (lastStale && !last && !loading)) && (
        <div className="notice err" role="alert" data-testid="result-mismatch">
          {mismatch
            ? 'התקבלה תשובה בפורמט לא צפוי מהשרת (ייתכן שהאפליקציה והשרת הם בגרסאות שונות), ולכן לא ניתן להציג את התוצאות.'
            : 'התוצאה השמורה נוצרה בגרסה קודמת של האפליקציה ולא ניתן להציג אותה.'}{' '}
          <button className="small" onClick={() => void run()} disabled={!location || basket.length === 0}>נסו שוב</button>
        </div>
      )}
      {error && !mismatch && (
        <div className="notice err" role="alert" data-testid="compare-error">
          {error} <button className="small" onClick={() => void run()}>נסו שוב</button>
        </div>
      )}

      {!loading && !last && !error && !lastStale && (
        <div className="card">
          <p>עדיין לא בוצעה השוואה.</p>
          <Link href="/location" className="btn primary">למיקום והעדפות</Link>
        </div>
      )}

      {/* never show the previous result under a running comparison: it may be for another basket, place or price source */}
      {last && meta && !loading && (
        <>
          {last.partial && last.options.length > 0 && (
            <div className="notice warn" role="status" data-testid="partial-banner">
              <p>
                חלק מהחנויות עדיין בטעינה ({last.pending.length} חנויות לא הספיקו לענות), ולכן התוצאות חלקיות. המחירים ממשיכים להיטען ברקע.
              </p>
              <button className="small" onClick={() => void run()}>רענון התוצאות</button>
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
              <button className="primary" onClick={() => void run()}>נסו שוב</button>
            </div>
          ) : last.options.length === 0 && meta.fullBasket.blockers.length > 0 ? (
            <div className="card" data-testid="no-full-basket">
              <h2>אין חנות בטווח שיש בה את כל הסל</h2>
              <p>
                בדקנו {meta.fullBasket.checkedStores} חנויות בטווח, ובאף אחת מהן לא נמצאו כל הפריטים. אנחנו ממליצים רק על חנות אחת שבה אפשר לקנות את הסל כולו.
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
              <Link href="/location" className="btn">שינוי רדיוס</Link> <Link href="/" className="btn">עריכת הסל</Link>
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
              <button onClick={() => void run()}>נסו שוב</button>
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
              {location && <ResultsMap user={location} options={last.options} />}
              {last.options.map((o, idx) => (
                <div key={o.store.id + o.rank} className="card" data-testid="option-card">
                  <div className="row">
                    <div className="rank">{o.rank}</div>
                    <div className="grow">
                      <strong>{o.store.chainName}</strong> · {o.store.name}
                      <div className="muted" data-testid="store-where">
                        {storeAddress(o.store)}
                        {o.store.locationPrecision === 'city' ? <> · <span className="badge" data-testid="approx-location">מיקום משוער</span></> : <> · {km(o.distanceKm)}</>}
                      </div>
                    </div>
                    <div className="total num">{money(o.finalTotal)}</div>
                  </div>

                  <div className="row" style={{ margin: '8px 0' }}>
                    {o.savings > 0 && <span className="badge ok">חיסכון {money(o.savings)}</span>}
                    {o.clubSavings > 0 && <span className="badge club">מועדון {money(o.clubSavings)}</span>}
                    {o.unreliableItemCount > 0 && (
                      <span className="badge warn" data-testid="unreliable-badge">{o.unreliableItemCount} מחירים פחות אמינים</span>
                    )}
                    {o.staleItemCount > 0 && (
                      <span className="badge warn">⚠ {o.staleItemCount} מחירים לא מעודכנים</span>
                    )}
                  </div>

                  <p style={{ margin: '4px 0 8px' }}>{o.explanation}</p>

                  <details>
                    <summary>פירוט הציון</summary>
                    <table className="kv">
                      <tbody>
                        <tr><td>סה״כ לתשלום</td><td className="num">{money(o.scoreBreakdown.finalTotal)}</td></tr>
                        <tr>
                          <td>{o.store.locationPrecision === 'city' ? 'עלות נסיעה (מרחק משוער בתוך העיר)' : `עלות נסיעה (${km(o.scoreBreakdown.roundTripKm)} הלוך-חזור)`}</td>
                          <td className="num">{money(o.scoreBreakdown.distanceCost)}</td>
                        </tr>
                        {o.scoreBreakdown.reliabilityPenalty > 0 && (
                          <tr><td>קנס מחירים פחות אמינים</td><td className="num">{money(o.scoreBreakdown.reliabilityPenalty)}</td></tr>
                        )}
                        <tr><td><strong>ציון (נמוך = טוב)</strong></td><td className="num"><strong>{o.score.toFixed(2)}</strong></td></tr>
                      </tbody>
                    </table>
                  </details>

                  <div style={{ marginTop: 10 }}>
                    <Link href={`/store/${idx}`} className="btn">פירוט מוצר-מוצר</Link>
                  </div>
                </div>
              ))}
              <p className="muted">
                המחירים כוללים מע״מ{meta.promotionsIncluded === false ? ', ללא מבצעים' : ''}. נוצר ב-{dateTime(meta.generatedAt)}.
              </p>
            </>
          )}

          {/* stores with no known location: only when asked for, never mixed into the ranking above, no distance, no map position */}
          {meta.unlocatedStores.requested && (
            <section data-testid="unlocated-section" style={{ marginTop: 16 }}>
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
                  {last.unlocatedOptions.map((o, idx) => (
                    <div key={o.store.id} className="card" data-testid="unlocated-card">
                      <div className="row">
                        <div className="rank">{o.rank}</div>
                        <div className="grow">
                          <strong>{o.store.chainName}</strong> · {o.store.name}
                          <div className="muted">
                            {storeAddress(o.store)} · <span className="badge warn" data-testid="unknown-location">מיקום לא ידוע · אין נתוני מרחק</span>
                          </div>
                        </div>
                        <div className="total num">{money(o.finalTotal)}</div>
                      </div>
                      <div className="row" style={{ margin: '8px 0' }}>
                        {o.savings > 0 && <span className="badge ok">חיסכון {money(o.savings)}</span>}
                        {o.unreliableItemCount > 0 && <span className="badge warn">{o.unreliableItemCount} מחירים פחות אמינים</span>}
                        {o.staleItemCount > 0 && <span className="badge warn">⚠ {o.staleItemCount} מחירים לא מעודכנים</span>}
                      </div>
                      <p style={{ margin: '4px 0 8px' }}>{o.explanation}</p>
                      <Link href={`/store/u${idx}`} className="btn">פירוט מוצר-מוצר</Link>
                    </div>
                  ))}
                </>
              )}
            </section>
          )}
        </>
      )}
    </>
  );
}
