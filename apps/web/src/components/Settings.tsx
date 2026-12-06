'use client';

import { useEffect, useState } from 'react';
import { Check, History, LocateFixed, MapPin, Search } from 'lucide-react';
import { placeName, useAppState, type UserLocation } from '@/lib/state';
import { errorText } from '@/lib/errors';
import type { ClubsResponse, GeocodeResult } from '@/lib/types';

/**
 * The two ways to say where the user is: the device location or an address. The browser's location prompt is shown ONLY from
 * `useMyLocation`, i.e. when the user taps that button, never on page load (HIG Privacy: ask in context, when the feature is used).
 */
export function useLocationPicker(onChosen?: () => void) {
  const { api, setLocation } = useAppState();
  const [address, setAddress] = useState('');
  const [options, setOptions] = useState<GeocodeResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function choose(loc: UserLocation) {
    setLocation(loc);
    setOptions([]);
    onChosen?.();
  }

  function useMyLocation() {
    setError(null);
    if (!('geolocation' in navigator)) {
      setError('הדפדפן אינו תומך באיתור מיקום. הזינו כתובת ידנית.');
      return;
    }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setBusy(false);
        choose({ lat: pos.coords.latitude, lng: pos.coords.longitude, label: 'המיקום הנוכחי שלי' });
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
      // a single match is taken at once (one tap less); several are offered as a list
      if (r.items.length === 1) choose({ lat: r.items[0]!.location.lat, lng: r.items[0]!.location.lng, label: r.items[0]!.label });
      else setOptions(r.items);
      if (r.items.length === 0) setError('לא נמצאה כתובת. נסו לנסח אחרת (רחוב, עיר).');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return { address, setAddress, options, busy, error, useMyLocation, searchAddress, choose };
}

/** the address field, its matches and errors (shared by the onboarding card and the location settings) */
function AddressField({ picker, placeholder }: { picker: ReturnType<typeof useLocationPicker>; placeholder: string }) {
  const { address, setAddress, options, busy, error, searchAddress, choose } = picker;
  return (
    <>
      <form
        className="row"
        style={{ flexWrap: 'nowrap' }}
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          void searchAddress();
        }}
      >
        <input type="text" placeholder={placeholder} aria-label="כתובת או עיר" value={address} onChange={(e) => setAddress(e.target.value)} style={{ flex: 1 }} enterKeyHint="search" />
        <button type="submit" disabled={busy}>
          <Search className="icon" aria-hidden="true" />
          חיפוש
        </button>
      </form>
      {options.length > 0 && (
        <ul className="list inset rows" style={{ marginTop: 8 }} aria-label="כתובות שנמצאו">
          {options.map((o, i) => (
            <li key={i}>
              <button type="button" className="row-btn" onClick={() => choose({ lat: o.location.lat, lng: o.location.lng, label: o.label })}>
                <MapPin className="icon" aria-hidden="true" style={{ color: 'var(--secondary-label)' }} />
                <span className="grow">{o.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <div className="notice err" role="alert" style={{ marginTop: 8, marginBottom: 0 }}>{error}</div>}
    </>
  );
}

/**
 * Home for a user with no location yet: one card, two equal ways in (device location / address). Nothing is asked on load; the
 * comparison starts as soon as a location exists (the page does that).
 */
export function OnboardingCard() {
  const { radiusKm, basket, sampleBasket } = useAppState();
  const picker = useLocationPicker();
  return (
    <section className="card onboarding" aria-labelledby="onboarding-title" data-testid="onboarding">
      <h2 id="onboarding-title">איפה לחפש חנויות?</h2>
      <p className="muted">נשווה את מחיר הסל בחנויות במרחק של עד <span className="num">{radiusKm}</span> ק״מ. המיקום משמש רק לחיפוש החנויות הקרובות.</p>
      <div className="onboarding-options">
        <button type="button" className="block" onClick={picker.useMyLocation} disabled={picker.busy} data-testid="use-my-location">
          <LocateFixed className="icon" aria-hidden="true" />
          השתמש במיקום שלי
        </button>
        <div className="or" aria-hidden="true">או</div>
        <AddressField picker={picker} placeholder="הזינו כתובת או עיר" />
      </div>
      {basket.length > 0 && (
        <p className="muted" style={{ marginTop: 12, marginBottom: 0 }} data-testid="onboarding-basket">
          {sampleBasket ? 'סל לדוגמה' : 'הסל שלכם'}: {basket.map((l) => l.nameHe).join(', ')}
        </p>
      )}
    </section>
  );
}

/** the last places (newest first); the chosen one shows a checkmark, a tap on another switches to it */
export function RecentLocations({ onChosen }: { onChosen?: () => void }) {
  const { location, recentLocations, setLocation } = useAppState();
  if (recentLocations.length === 0) return null;
  const current = (l: UserLocation) => !!location && Math.abs(l.lat - location.lat) < 1e-4 && Math.abs(l.lng - location.lng) < 1e-4;
  return (
    <>
      <h3 className="section-header">מיקומים אחרונים</h3>
      <div className="card" style={{ paddingBlock: 0 }}>
        <ul className="list inset rows" data-testid="recent-locations">
          {recentLocations.map((l) => (
            <li key={`${l.lat},${l.lng}`}>
              <button
                type="button"
                className="row-btn"
                aria-current={current(l) ? 'true' : undefined}
                onClick={() => {
                  if (!current(l)) setLocation(l);
                  onChosen?.();
                }}
              >
                <History className="icon" aria-hidden="true" style={{ color: 'var(--secondary-label)' }} />
                <span className="grow">
                  {placeName(l)}
                  {l.area && l.label !== l.area && <span className="row-sub">{l.label}</span>}
                </span>
                {current(l) && <Check className="icon" aria-label="נבחר" style={{ color: 'var(--tint)' }} />}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

/** where the user is (GPS or an address), recent places and the search radius; on /location and in the location sheet */
export function LocationSettings({ onChosen }: { onChosen?: () => void } = {}) {
  const { location, radiusKm, update } = useAppState();
  const picker = useLocationPicker(onChosen);

  return (
    <>
      <div className="card">
        <h2>איפה אתם?</h2>
        <button onClick={picker.useMyLocation} disabled={picker.busy} className="block">
          <LocateFixed className="icon" aria-hidden="true" />
          השתמש במיקום שלי
        </button>
        <div style={{ marginTop: 12 }}>
          <AddressField picker={picker} placeholder="או הזינו כתובת / עיר" />
        </div>
        {location && <p className="notice info" style={{ marginTop: 12, marginBottom: 0 }}>מיקום נבחר: {location.label}</p>}
      </div>

      <RecentLocations onChosen={onChosen} />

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
          aria-valuetext={`${radiusKm} ק״מ`}
        />
      </div>
    </>
  );
}

const CLUBS_CACHE_KEY = 'gc_clubs_v1';

/** loyalty clubs: which can be chosen, and which chains have no club data; used on /location and in the clubs sheet */
export function ClubSettings({ inSheet = false }: { inSheet?: boolean } = {}) {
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
  const chainOf = (chainId: string) => clubsInfo?.chains.find((c) => c.chainId === chainId);
  const toggleClub = (id: string) => update({ clubs: clubs.includes(id) ? clubs.filter((c) => c !== id) : [...clubs, id] });

  return (
    <div className="card">
      {/* in the clubs sheet the sheet's own title says it (a screen reader would read the same heading twice) */}
      {!inSheet && <h2>מועדוני לקוחות</h2>}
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
          <p className="muted">מחיר מועדון נכלל רק כשהרשת מפרסמת אותו, ורק עבור מועדונים שסימנתם.</p>
          <ul className="list inset">
            {clubsInfo.items.map((c) => (
              <li key={c.id}>
                <label className="check-row">
                  <input type="checkbox" checked={clubs.includes(c.id)} onChange={() => toggleClub(c.id)} aria-describedby={`club-state-${c.id}`} />
                  {c.nameHe}
                </label>
                {/* what this chain's club data holds now, outside the label so the checkbox keeps a short name */}
                <p className="muted" id={`club-state-${c.id}`} data-testid="club-state" style={{ margin: '0 0 8px' }}>
                  {clubStateSentence(chainOf(c.chainId)?.clubDeals)}
                </p>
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

/** below this many club deals a chain's club is described as having few (the chains' files range from none to hundreds) */
const FEW_CLUB_DEALS = 20;

/** one sentence per state of a chain that has club data: deals available, few deals, or none in the source right now */
export function clubStateSentence(clubDeals: number | undefined): string {
  if (clubDeals === 0) return 'כרגע אין מבצעי מועדון במחירים שהרשת מפרסמת.';
  if (clubDeals !== undefined && clubDeals < FEW_CLUB_DEALS) return `כרגע מעט מבצעי מועדון ברשת (${clubDeals}), ולכן ההשפעה על המחיר קטנה.`;
  return 'מבצעי מועדון של הרשת נכללים במחירים.';
}
