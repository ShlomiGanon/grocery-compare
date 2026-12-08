'use client';

import Link from 'next/link';
import { ChevronLeft, Tag } from 'lucide-react';
import { LargeTitle } from '@/components/AppBar';
import { ChainIcon, Total } from '@/components/StoreRow';
import { chainStyle } from '@/lib/chain-style';
import { useParams } from 'next/navigation';
import { dateTime, km, sizeText, storeAddress, timeOrDateTime, useAppState } from '@/lib/state';
import { Money, Speakable } from '@/components/Money';

export default function StoreDetailPage() {
  const { index } = useParams<{ index: string }>();
  const { hydrated, last } = useAppState();

  if (!hydrated)
    return (
      <div role="status" aria-label="טוען את פרטי החנות" data-testid="store-skeleton">
        <div className="skeleton skeleton-line" style={{ width: '55%', height: 24, margin: '8px 0 12px' }} />
        {[0, 1].map((c) => (
          <div key={c} className="card skeleton-card">
            {[0, 1, 2].map((i) => (
              <div key={i} className="row spread" style={{ marginBottom: 10 }}>
                <div className="skeleton skeleton-line" style={{ width: '50%' }} />
                <div className="skeleton skeleton-line" style={{ width: 60 }} />
              </div>
            ))}
          </div>
        ))}
      </div>
    );

  // "u3" = the 4th store with no known location (unlocatedOptions); a plain number = an option of the main ranking
  const unlocated = index.startsWith('u');
  const option = unlocated ? last?.unlocatedOptions[Number(index.slice(1))] : last?.options[Number(index)];
  if (!last || !option) {
    return (
      <div className="card">
        <p>לא נמצאו נתוני חנות. בצעו השוואה מחדש.</p>
        <Link href="/" className="btn">לתוצאות</Link>
      </div>
    );
  }
  const staleHours = last.meta.staleAfterHours;
  const cs = chainStyle(option.store);

  return (
    <>
      <Link href="/" className="back-link">
        <ChevronLeft className="icon dir" aria-hidden="true" />
        חזרה לתוצאות
      </Link>
      <div className="row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start', gap: 12 }}>
        <span style={{ marginTop: 8 }}><ChainIcon logo={cs.match.logo} /></span>
        <LargeTitle text={`${cs.name} · ${option.store.name}`}>
          {cs.name} · {option.store.name}
        </LargeTitle>
      </div>
      <p className="muted">
        {storeAddress(option.store)}
        {option.distanceKm === null ? (
          <span className="badge warn" style={{ marginInlineStart: 6 }} data-testid="unknown-location">מיקום לא ידוע · אין נתוני מרחק</span>
        ) : option.store.locationPrecision === 'city' ? (
          <span className="badge" style={{ marginInlineStart: 6 }}>מיקום משוער</span>
        ) : (
          <> · {km(option.distanceKm)}</>
        )}
      </p>

      {/* where the regular prices came from (owner decision 6, Phase 11): one plain text line, here only; text, not colour */}
      {option.priceSource && (
        <p className="muted" data-testid="price-source-line">
          {option.priceSource === 'files' && option.pricesPublishedAt ? `מחירים מקובץ הרשת, עודכן ${timeOrDateTime(option.pricesPublishedAt)}` : 'מחירים מספק חיצוני'}
        </p>
      )}

      {!option.complete && (
        <div className="notice warn" data-testid="partial-store-note">
          {option.missingItems.length} מתוך {option.basketItemCount} מוצרים לא זמינים בחנות הזו: {option.missingItems.map((m) => m.nameHe).join(', ')}.
          הסכום כאן הוא רק עבור המוצרים הזמינים, ולכן הוא אינו סכום של סל מלא.
        </div>
      )}
      {option.promoData?.state === 'not_current' && (
        <div className="notice warn" data-testid="promos-not-current-note">
          קובץ המבצעים של הסניף הזה אינו עדכני (ישן מ-36 שעות או שלא התקבל), ולכן המחירים כאן הם מחירים רגילים, בלי מבצעים והטבות מועדון.
        </div>
      )}
      <p className="comparison-line tabular"><Speakable text={option.comparisonLine} /></p>

      <div className="card">
        <table className="kv">
          <tbody>
            <tr><td>{last.meta.promotionsIncluded === false ? 'סכום המוצרים' : 'סכום לפני מבצעים'}</td><td><Money value={option.subtotal} /></td></tr>
            {last.meta.promotionsIncluded !== false && <tr><td>חיסכון מבצעים</td><td><Money value={option.savings} /></td></tr>}
            {option.clubSavings > 0 && (
              <tr><td>מתוכו חיסכון מועדון</td><td><Money value={option.clubSavings} /></td></tr>
            )}
            <tr><td><strong>{option.complete ? 'סה״כ לתשלום' : 'סכום חלקי לתשלום'}</strong></td><td><Total value={option.finalTotal} /></td></tr>
          </tbody>
        </table>
        <p style={{ marginBottom: 0, marginTop: 8, font: 'var(--text-subheadline)' }}><Speakable text={option.explanation} /></p>
      </div>

      {option.appliedPromos.length > 0 && (
        <div className="card">
          <h2>מבצעים שהופעלו</h2>
          <ul className="list inset">
            {option.appliedPromos.map((p) => (
              <li key={p.promoId} className="row spread">
                <span>
                  {p.label} {p.clubOnly && <span className="badge club">מועדון</span>}{' '}
                  {p.scope === 'basket' && <span className="badge">על כל הסל</span>}
                </span>
                <Money value={-p.savings} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card">
        <h2>פירוט פריטים</h2>
        {last.meta.promotionsIncluded === false && <p className="muted">המחירים אינם כוללים מבצעים או הטבות מועדון.</p>}
        <ul className="list inset">
          {option.items.map((it) => (
            <li key={it.productId} data-testid="item-row">
              <div className="row spread">
                <strong className="grow">
                  {it.nameHe}{' '}
                  {it.priceSource === 'name' && <span className="badge warn" data-testid="price-source-name">מחיר לפי התאמת שם</span>}
                  {it.match?.sizeStatus === 'different' && <span className="badge warn" data-testid="size-different">גודל שונה מהמבוקש</span>}
                  {it.priceSource === 'chain' && <span className="badge warn" data-testid="price-source-chain">מחיר מסניף אחר ברשת · זמינות בסניף לא מאומתת</span>}
                  {/* the tag is a word ("מבצע" / "מועדון") with an icon; its colour only repeats it */}
                  {it.promo && (
                    <span className={it.promo.clubOnly ? 'badge club' : 'badge ok'} data-testid="item-promo-tag">
                      <Tag className="icon" aria-hidden="true" />
                      {it.promo.clubOnly ? 'מועדון' : 'מבצע'}
                    </span>
                  )}
                </strong>
                <span>
                  {/* the struck price is said as "מחיר קודם", not only shown crossed out (never a visual-only meaning) */}
                  {it.finalTotal !== it.regularTotal && (
                    <>
                      <span className="sr-only">מחיר קודם </span>
                      <Money value={it.regularTotal} className="strike" /> <span className="sr-only">מחיר אחרי הנחה </span>
                    </>
                  )}
                  <Money value={it.finalTotal} />
                </span>
              </div>
              {it.match && (
                <div className="muted" data-testid="matched-item">
                  המוצר שנמצא בחנות: <strong>{it.match.name}</strong>
                  {it.match.size ? ` (${sizeText(it.match.size)})` : ' (גודל לא ידוע)'} · מחיר מדף <Money value={it.match.listedPrice} />
                  {it.match.sizeStatus === 'different' && (
                    <> — המחיר מנורמל לפי מחיר ליחידה ל-{sizeText(it.match.requestedSize)} שביקשתם: <Money value={it.unitPrice} /></>
                  )}
                  {it.match.sizeStatus === 'incomparable' && <> — לא ניתן להשוות גודל (יחידות מידה שונות), המחיר לא נורמל</>}
                  {it.match.sizeStatus === 'unknown' && <> — לא ניתן לאמת את הגודל</>}
                </div>
              )}
              <div className="muted">
                <span className="num">{it.qty}</span> <span aria-hidden="true">×</span><span className="sr-only">כפול</span> <Money value={it.unitPrice} />
                {it.clubPrice !== null && it.clubPrice !== undefined && it.clubPrice < it.unitPrice && (
                  <span data-testid="item-club-price">
                    {' · '}
                    <span className="sr-only">מחיר רגיל ליחידה </span>
                    <Money value={it.unitPrice} className="strike" /> מחיר מועדון ליחידה <Money value={it.clubPrice} />
                  </span>
                )}
                {it.promoEndsAt && <> · המבצע בתוקף עד {dateTime(it.promoEndsAt)}</>}
                {' · '}
                עודכן {dateTime(it.priceUpdatedAt)}
                {it.isStale && (
                  <span className="badge warn" style={{ marginInlineStart: 6 }}>
                    מחיר ישן (מעל {staleHours} שעות)
                  </span>
                )}
              </div>
              {it.appliedPromos.map((p) => (
                <div key={p.promoId} className="muted">
                  <Tag className="icon" aria-hidden="true" style={{ width: 14, height: 14, verticalAlign: '-2px' }} /> {p.label}{' '}
                  {p.clubOnly && <span className="badge club">מועדון</span>} (<Money value={-p.savings} />)
                </div>
              ))}
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
