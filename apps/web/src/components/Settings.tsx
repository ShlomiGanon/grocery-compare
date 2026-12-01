'use client';

import { useEffect, useState } from 'react';
import { LocateFixed, MapPin, Search } from 'lucide-react';
import { useAppState } from '@/lib/state';
import { errorText } from '@/lib/errors';
import type { ClubsResponse, GeocodeResult } from '@/lib/types';

/** where the user is (GPS or an address) and the search radius; used on /location and in the results page's location sheet */
export function LocationSettings() {
  const { api, location, radiusKm, update } = useAppState();
  const [address, setAddress] = useState('');
  const [options, setOptions] = useState<GeocodeResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <>
      <div className="card">
        <h2>איפה אתם?</h2>
        <button onClick={useMyLocation} disabled={busy} className="block">
          <LocateFixed className="icon" aria-hidden="true" />
          השתמשו במיקום שלי
        </button>
        <div className="row" style={{ marginTop: 12, flexWrap: 'nowrap' }}>
          <input
            type="text"
            placeholder="או הזינו כתובת / עיר"
            aria-label="כתובת או עיר"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && searchAddress()}
            style={{ flex: 1 }}
          />
          <button onClick={searchAddress} disabled={busy}>
            <Search className="icon" aria-hidden="true" />
            חיפוש
          </button>
        </div>
        {options.length > 0 && (
          <ul className="list inset" style={{ marginTop: 8 }}>
            {options.map((o, i) => (
              <li key={i}>
                <button
                  className="plain"
                  style={{ width: '100%', justifyContent: 'flex-start', paddingInline: 0, fontWeight: 400, color: 'var(--label)' }}
                  onClick={() => {
                    update({ location: { lat: o.location.lat, lng: o.location.lng, label: o.label } });
                    setOptions([]);
                  }}
                >
                  <MapPin className="icon" aria-hidden="true" style={{ color: 'var(--secondary-label)' }} />
                  {o.label}
                </button>
              </li>
            ))}
          </ul>
        )}
        {error && <div className="notice err" style={{ marginTop: 8, marginBottom: 0 }}>{error}</div>}
        {location && <p className="notice info" style={{ marginTop: 12, marginBottom: 0 }}>מיקום נבחר: {location.label}</p>}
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
    </>
  );
}

const CLUBS_CACHE_KEY = 'gc_clubs_v1';

/** loyalty clubs: which can be chosen, and which chains have no club data; used on /location and in the clubs sheet */
export function ClubSettings() {
  const { api, clubs, update } = useAppState();
  // which clubs can be chosen, and which chains have no club data (docs/CLUBS_DATA.md); null while loading
  const [clubsInfo, setClubsInfo] = useState<ClubsResponse | null>(null);
  const [clubsFailed, setClubsFailed] = useState(false);
  // the last answer of this session is shown at once (no "loading" flash on a return visit), then refreshed in the background
  useEffect(() => {
    try {
      const cached = sessionStorage.getItem(CLUBS_CACHE_KEY);
      if (cached) setClubsInfo(JSON.parse(cached) as ClubsResponse);
    } catch {
      /* storage unavailable: just wait for the answer */
    }
    api
      .clubs()
      .then((r) => {
        setClubsInfo(r);
        setClubsFailed(false);
        try {
          sessionStorage.setItem(CLUBS_CACHE_KEY, JSON.stringify(r));
        } catch {
          /* not cached */
        }
      })
      .catch(() => setClubsFailed(true));
  }, [api]);

  // a club saved earlier that can no longer be chosen (its chain has no club data in this mode) is dropped, not kept invisibly
  useEffect(() => {
    if (!clubsInfo) return;
    const valid = clubs.filter((id) => clubsInfo.items.some((c) => c.id === id));
    if (valid.length !== clubs.length) update({ clubs: valid });
  }, [clubsInfo, clubs, update]);
  const chainsWithoutData = clubsInfo?.chains.filter((c) => !c.clubData) ?? [];
  const toggleClub = (id: string) => update({ clubs: clubs.includes(id) ? clubs.filter((c) => c !== id) : [...clubs, id] });

  return (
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
            <p className="notice" data-testid="clubs-demo-note" style={{ background: 'var(--tertiary-fill)' }}>
              נתוני דמו: המועדונים והמבצעים כאן הם נתוני הדגמה, לא מחירים אמיתיים.
            </p>
          )}
          <p className="muted">מחירי מועדון יחושבו רק עבור מועדונים שסימנתם.</p>
          <ul className="list inset">
            {clubsInfo.items.map((c) => (
              <li key={c.id}>
                <label className="check-row">
                  <input type="checkbox" checked={clubs.includes(c.id)} onChange={() => toggleClub(c.id)} />
                  {c.nameHe}
                </label>
              </li>
            ))}
          </ul>
          {chainsWithoutData.length > 0 && (
            <ul className="list inset" data-testid="no-club-data-chains" style={{ marginTop: 4 }}>
              {chainsWithoutData.map((c) => (
                <li key={c.chainId}>
                  <label className="check-row muted">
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
  );
}
