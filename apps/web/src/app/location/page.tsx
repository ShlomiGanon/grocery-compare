'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAppState } from '@/lib/state';
import type { SettingsResponse } from '@/lib/types';
import { LargeTitle } from '@/components/AppBar';
import { ClubSettings, LocationSettings } from '@/components/Settings';

export default function LocationPage() {
  const { api, basket, location, distanceWeight, includeUnlocated, borrowedPriceRatio, rankingMode, last, update } = useAppState();
  const router = useRouter();

  // defaults and allowed ranges come from the server's configuration (.env): never hard-coded here
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [settingsFailed, setSettingsFailed] = useState(false);

  useEffect(() => {
    api.settings().then(setSettings).catch(() => setSettingsFailed(true));
  }, [api]);

  // a value saved under an older configuration that is outside today's range falls back to the server default
  useEffect(() => {
    if (!settings || borrowedPriceRatio === null) return;
    const { min, max } = settings.borrowedPriceRatio;
    if (borrowedPriceRatio < min || borrowedPriceRatio > max) update({ borrowedPriceRatio: null });
  }, [settings, borrowedPriceRatio, update]);
  const ratioRange = settings?.borrowedPriceRatio;
  const ratioDefault = ratioRange ? (ratioRange.default === 0 ? null : Math.min(ratioRange.max, Math.max(ratioRange.min, ratioRange.default))) : null;
  const ratioShown = borrowedPriceRatio ?? ratioDefault;

  // the first comparison is started here; after that the results follow every change by themselves (auto-refresh)
  function compare() {
    router.push('/');
  }

  return (
    <>
      <LargeTitle text="מיקום והעדפות">מיקום והעדפות</LargeTitle>

      <LocationSettings />
      <ClubSettings />

      <div className="card">
        <h2>מחיר מול מרחק</h2>
        <p className="muted" style={{ marginTop: 0 }} data-testid="weight-mode-note">
          {rankingMode === 'balanced' ? 'קובע את סדר התוצאות במצב "משוקלל".' : 'משפיע רק כשבוחרים בתוצאות את הסדר "משוקלל".'}
        </p>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={distanceWeight}
          onChange={(e) => update({ distanceWeight: Number(e.target.value) })}
          aria-label="משקל מחיר מול מרחק"
          aria-valuetext={`${Math.round((1 - distanceWeight) * 100)}% מחיר, ${Math.round(distanceWeight * 100)}% מרחק`}
        />
        <div className="row spread muted">
          <span>המחיר הנמוך ביותר</span>
          <span>הכי קרוב</span>
        </div>
      </div>

      <div className="card">
        <h2>חנויות ללא מיקום ידוע</h2>
        <label className="check-row">
          <input type="checkbox" checked={includeUnlocated} onChange={(e) => update({ includeUnlocated: e.target.checked })} data-testid="include-unlocated" />
          לכלול גם סניפים שמיקומם לא ידוע
        </label>
        <p className="muted">
          לחלק מהסניפים אין במקור הנתונים עיר או מיקום, ולכן לא ידוע כמה הם רחוקים. כשהאפשרות מסומנת, נבדקים גם סניפים כאלה של רשתות שיש להן סניף בטווח שבחרתם
          {settings ? ` (עד ${settings.unlocatedStores.maxPerComparison} סניפים בכל השוואה)` : ''}. הם מוצגים ברשימה נפרדת, מדורגים לפי מחיר בלבד, בלי מרחק ובלי מיקום במפה.
        </p>
      </div>

      <div className="card" data-testid="ratio-card">
        <h2>מחירים חריגים מסניף אחר</h2>
        <p className="muted">
          כשסניף לא מפרסם מחיר, המקור משלים מחיר מסניף אחר של הרשת. מחיר כזה שגבוה פי כמה מהמחיר שהחנויות עצמן גובות על אותו מוצר נחשב
          לא אמין, והמוצר נחשב חסר באותו סניף.
        </p>
        {ratioRange ? (
          <>
            <div className="row spread">
              <span>
                סף: {ratioShown === null ? <strong>כבוי</strong> : <strong className="num" data-testid="ratio-value">פי {ratioShown}</strong>}
                {borrowedPriceRatio === null && <span className="muted"> (ברירת המחדל)</span>}
              </span>
              {borrowedPriceRatio !== null && (
                <button className="small" onClick={() => update({ borrowedPriceRatio: null })}>
                  חזרה לברירת המחדל ({ratioRange.default === 0 ? 'כבוי' : `פי ${ratioRange.default}`})
                </button>
              )}
            </div>
            <input
              type="range"
              min={ratioRange.min}
              max={ratioRange.max}
              step={0.5}
              value={ratioShown ?? ratioRange.max}
              onChange={(e) => update({ borrowedPriceRatio: Number(e.target.value) })}
              aria-label="סף מחיר חריג מסניף אחר"
              aria-valuetext={ratioShown === null ? 'כבוי' : `פי ${ratioShown}`}
              data-testid="ratio-slider"
            />
            <div className="row spread muted">
              <span>פי {ratioRange.min} (מחמיר)</span>
              <span>פי {ratioRange.max} (מקל)</span>
            </div>
          </>
        ) : (
          <p className="muted">{settingsFailed ? 'לא ניתן לטעון את ההגדרות מהשרת; ההשוואה תשתמש בברירת המחדל שלו.' : 'טוען הגדרות…'}</p>
        )}
      </div>

      {basket.length === 0 && <div className="notice warn">הסל ריק — חזרו למסך הראשי והוסיפו מוצרים.</div>}
      {last && <p className="muted" data-testid="auto-refresh-note">התוצאות מתעדכנות אוטומטית לפי השינויים כאן.</p>}
      <button className="primary block" disabled={!location || basket.length === 0} onClick={compare}>
        {last ? 'לתוצאות' : 'השוואת חנויות'}
      </button>
    </>
  );
}
