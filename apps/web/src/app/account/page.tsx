'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, LogOut, UserRound } from 'lucide-react';
import { LargeTitle } from '@/components/AppBar';
import { RecentLocations } from '@/components/Settings';
import { useAppState } from '@/lib/state';
import { errorText } from '@/lib/errors';
import type { MeResponse, RankingMode } from '@/lib/types';

const MODES: Array<{ id: RankingMode; label: string }> = [
  { id: 'cheapest', label: 'הכי זול' },
  { id: 'nearest', label: 'הכי קרוב' },
  { id: 'balanced', label: 'משוקלל' },
];

/** sign up / log in (anonymous use needs neither); logging in carries this device's baskets and settings into the account */
function SignIn({ onSignedIn }: { onSignedIn: (me: MeResponse, note: string) => void }) {
  const { api } = useAppState();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(mode: 'register' | 'login') {
    setBusy(true);
    setError(null);
    try {
      const r = mode === 'register' ? await api.register({ email, password }) : await api.login({ email, password });
      const moved = r.merged && (r.merged.baskets > 0 || r.merged.preferences);
      onSignedIn(
        r.user,
        mode === 'register'
          ? 'החשבון נוצר. הסלים וההעדפות שלכם נשמרים בו.'
          : moved
            ? `התחברתם. ${r.merged!.baskets > 0 ? `${r.merged!.baskets} סלים ` : ''}${r.merged!.baskets > 0 && r.merged!.preferences ? 'והעדפות ' : r.merged!.preferences ? 'העדפות ' : ''}מהמכשיר הזה צורפו לחשבון.`
            : 'התחברתם. ההעדפות שלכם נטענו.',
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const ready = !busy && !!email && password.length >= 8;
  return (
    <div className="card">
      <p className="muted" style={{ marginTop: 0 }}>אפשר להשתמש באפליקציה ללא הרשמה. עם חשבון, הסלים וההעדפות זמינים בכל מכשיר.</p>
      {error && <div className="notice err" role="alert">{error}</div>}
      <label style={{ marginBottom: 12 }}>
        אימייל
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      </label>
      <label>
        סיסמה (לפחות 8 תווים)
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
      </label>
      <div className="btn-row">
        <button className="primary" disabled={!ready} onClick={() => submit('login')}>
          התחברות
        </button>
        <button disabled={!ready} onClick={() => submit('register')}>
          הרשמה
        </button>
      </div>
    </div>
  );
}

export default function AccountPage() {
  const { api, rankingMode, radiusKm, includeUnlocated, update, reloadPreferences } = useAppState();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    api.me().then(setMe).catch(() => setMe(null));
  }, [api]);
  const signedIn = !!me && !me.isAnonymous;

  async function logout() {
    await api.logout();
    // the account's places stay with the account, not on a signed-out device; the basket stays
    update({ location: null, recentLocations: [], last: null, lastRequestKey: null, clubs: [] });
    setNote('התנתקתם. הסל נשאר במכשיר הזה.');
    setMe(null);
    api.me().then(setMe).catch(() => undefined);
  }

  return (
    <>
      <LargeTitle text="חשבון">חשבון</LargeTitle>
      {note && <div className="notice info" role="status" data-testid="account-note">{note}</div>}

      {signedIn ? (
        <>
          <h2 className="section-header">מחובר</h2>
          <div className="card" style={{ paddingBlock: 0 }} data-testid="signed-in">
            <div className="kv-row">
              <UserRound className="icon" aria-hidden="true" style={{ color: 'var(--secondary-label)' }} />
              <span className="grow">אימייל</span>
              <span className="row-value" dir="ltr" data-testid="account-email">{me!.email}</span>
            </div>
          </div>
        </>
      ) : (
        <SignIn
          onSignedIn={(u, text) => {
            setMe(u);
            setNote(text);
            void reloadPreferences(); // the account's (merged) preferences replace this device's
          }}
        />
      )}

      <h2 className="section-header">העדפות</h2>
      <div className="card" data-testid="account-preferences">
        <p style={{ margin: '0 0 8px', font: 'var(--text-subheadline)' }} id="acct-mode">סדר התוצאות</p>
        <div className="segmented" role="radiogroup" aria-labelledby="acct-mode" data-testid="account-ranking">
          {MODES.map((m) => (
            <button key={m.id} type="button" role="radio" aria-checked={rankingMode === m.id} onClick={() => update({ rankingMode: m.id })}>
              {m.label}
            </button>
          ))}
        </div>
        <p style={{ margin: '16px 0 0', font: 'var(--text-subheadline)' }}>
          טווח חיפוש: <span className="num" data-testid="account-radius">{radiusKm}</span> ק״מ
        </p>
        <input type="range" min={1} max={30} step={1} value={radiusKm} onChange={(e) => update({ radiusKm: Number(e.target.value) })} aria-label="רדיוס חיפוש בק״מ" />
        <label className="check-row" style={{ borderTop: '0.5px solid var(--separator)', marginTop: 8 }}>
          <input type="checkbox" checked={includeUnlocated} onChange={(e) => update({ includeUnlocated: e.target.checked })} />
          לכלול סניפים שמיקומם לא ידוע
        </label>
      </div>

      <RecentLocations />

      <div className="card" style={{ paddingBlock: 0 }}>
        <ul className="list inset rows">
          <li>
            <Link href="/location" className="row-btn" style={{ color: 'var(--label)', textDecoration: 'none', display: 'flex', alignItems: 'center' }}>
              <span className="grow">כל ההעדפות (מועדונים, מחיר מול מרחק)</span>
              <ChevronRight className="icon dir" aria-hidden="true" style={{ color: 'var(--secondary-label)' }} />
            </Link>
          </li>
        </ul>
      </div>
      <p className="muted" style={{ margin: '-16px 16px 24px' }}>ההעדפות נשמרות אוטומטית{signedIn ? ' בחשבון ומופיעות בכל מכשיר שתתחברו ממנו' : ' במכשיר הזה'}.</p>

      {/* destructive: its own group at the end, red text, never the filled primary button */}
      {signedIn && (
        <div className="card" style={{ paddingBlock: 0 }}>
          <button type="button" className="row-btn destructive" onClick={logout} data-testid="logout">
            <LogOut className="icon dir" aria-hidden="true" />
            התנתקות
          </button>
        </div>
      )}
    </>
  );
}
