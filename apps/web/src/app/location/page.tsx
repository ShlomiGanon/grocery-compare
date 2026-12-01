'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAppState } from '@/lib/state';
import { errorText } from '@/lib/errors';
import type { ClubsResponse, GeocodeResult, SettingsResponse } from '@/lib/types';

export default function LocationPage() {
  const { api, basket, location, radiusKm, clubs, distanceWeight, includeUnlocated, borrowedPriceRatio, rankingMode, last, update } = useAppState();
  const router = useRouter();

  const [address, setAddress] = useState('');
  const [options, setOptions] = useState<GeocodeResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // which clubs can be chosen, and which chains have no club data (docs/CLUBS_DATA.md); null while loading
  const [clubsInfo, setClubsInfo] = useState<ClubsResponse | null>(null);
  const [clubsFailed, setClubsFailed] = useState(false);
  // defaults and allowed ranges come from the server's configuration (.env): never hard-coded here
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [settingsFailed, setSettingsFailed] = useState(false);

  useEffect(() => {
    api.clubs().then(setClubsInfo).catch(() => setClubsFailed(true));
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

  function useMyLocation() {
    setError(null);
    if (!('geolocation' in navigator)) {
      setError('הדפדפן אינו תומך באיתור מיקום. הזינו כתובת ידנית.');
      return;
    }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        update({ location: { lat: pos.coords.latitude, lng: pos.coords.longitude, label: 'המיקום הנוכחי שלי' } });
        setBusy(false);
      },
      () => {
        setBusy(false);
        setError('לא הצלחנו לאתר את המיקום. אפשרו גישה למיקום או הזינו כתובת ידנית.');
      },
      { enableHighAccuracy: false, timeout: 10000 },
    );
  }

  async function searchAddress() {
    if (address.trim().length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.geocode(address.trim());
      setOptions(r.items);
      if (r.items.length === 0) setError('לא נמצאה כתובת. נסו לנסח אחרת (רחוב, עיר).');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  // a club saved earlier that can no longer be chosen (its chain has no club data in this mode) is dropped, not kept invisibly
  useEffect(() => {
    if (!clubsInfo) return;
    const valid = clubs.filter((id) => clubsInfo.items.some((c) => c.id === id));
    if (valid.length !== clubs.length) update({ clubs: valid });
  }, [clubsInfo, clubs, update]);
  const chainsWithoutData = clubsInfo?.chains.filter((c) => !c.clubData) ?? [];

  function toggleClub(id: string) {
    update({ clubs: clubs.includes(id) ? clubs.filter((c) => c !== id) : [...clubs, id] });
  }

  // the first comparison is started here; after that the results follow every change by themselves (auto-refresh)
  function compare() {
    router.push(last ? '/results' : '/results?run=1');
  }

  return (
    <>
      <h1>מיקום והעדפות</h1>

      <div className="card">
        <h2>איפה אתם?</h2>
        <button onClick={useMyLocation} disabled={busy}>📍 השתמשו במיקום שלי</button>
        <div className="row" style={{ marginTop: 10 }}>
          <input
            type="text"
            placeholder="או הזינו כתובת / עיר"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && searchAddress()}
            style={{ flex: 1 }}
          />
          <button onClick={searchAddress} disabled={busy}>חיפוש</button>
        </div>
        {options.length > 0 && (
          <ul className="list" style={{ marginTop: 8 }}>
            {options.map((o, i) => (
              <li key={i}>
                <button
                  className="small"
                  onClick={() => {
                    update({ location: { lat: o.location.lat, lng: o.location.lng, label: o.label } });
                    setOptions([]);
                  }}
                >
                  {o.label}
                </button>
              </li>
            ))}
          </ul>
        )}
        {error && <div className="notice err" style={{ marginTop: 8 }}>{error}</div>}
        {location && <p className="notice info" style={{ marginTop: 8 }}>מיקום נבחר: {location.label}</p>}
      </div>

      <div className="card">
        <h2>טווח חיפוש: <span className="num">{radiusKm}</span> ק״מ</h2>
        <input
          type="range"
          min={1}
          max={30}
          step={1}
          value={radiusKm}
          onChange={(e) => update({ radiusKm: Number(e.target.value) })}
          aria-label="רדיוס חיפוש בק״מ"
        />
      </div>

      <div className="card">
        <h2>מועדוני לקוחות</h2>
        {clubsFailed ? (
          <p className="muted" data-testid="clubs-failed">לא ניתן לטעון כרגע את נתוני המועדונים, ולכן ההשוואה תחושב בלי הנחות מועדון.</p>
        ) : !clubsInfo ? (
          <p className="muted">טוען מועדונים…</p>
        ) : clubsInfo.items.length === 0 ? (
          // no chain has club data in this mode (real prices today): one sentence, never an empty list
          <p className="muted" data-testid="no-clubs-note">למקור המחירים הנוכחי אין נתוני מועדון לקוחות לאף רשת, ולכן המחירים מוצגים בלי הנחות מועדון.</p>
        ) : (
          <>
            {clubsInfo.demo && (
              <p className="notice" data-testid="clubs-demo-note">
                נתוני דמו: המועדונים והמבצעים כאן הם נתוני הדגמה, לא מחירים אמיתיים.
              </p>
            )}
            <p className="muted">מחירי מועדון יחושבו רק עבור מועדונים שסימנתם.</p>
            {clubsInfo.items.map((c) => (
              <label key={c.id} className="row" style={{ padding: '4px 0' }}>
                <input type="checkbox" checked={clubs.includes(c.id)} onChange={() => toggleClub(c.id)} />
                {c.nameHe}
              </label>
            ))}
            {chainsWithoutData.length > 0 && (
              <ul className="list" data-testid="no-club-data-chains" style={{ marginTop: 4 }}>
                {chainsWithoutData.map((c) => (
                  <li key={c.chainId}>
                    <label className="row muted">
                      <input type="checkbox" disabled aria-describedby={`no-club-${c.chainId}`} />
                      {c.chainName} — <span id={`no-club-${c.chainId}`}>אין נתוני מועדון לרשת זו</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>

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
        />
        <div className="row spread muted">
          <span>המחיר הנמוך ביותר</span>
          <span>הכי קרוב</span>
        </div>
      </div>

      <div className="card">
        <h2>חנויות ללא מיקום ידוע</h2>
        <label className="row" style={{ padding: '4px 0' }}>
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
      <button className="primary" disabled={!location || basket.length === 0} onClick={compare}>
        {last ? 'לתוצאות' : 'השוואת חנויות'}
      </button>
    </>
  );
}
