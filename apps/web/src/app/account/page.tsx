'use client';

import { useState } from 'react';
import { LargeTitle } from '@/components/AppBar';
import { useAppState } from '@/lib/state';
import { errorText } from '@/lib/errors';

export default function AccountPage() {
  const { api } = useAppState();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<{ kind: 'err' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(mode: 'register' | 'login') {
    setBusy(true);
    setMsg(null);
    try {
      const r = mode === 'register' ? await api.register({ email, password }) : await api.login({ email, password });
      setMsg({ kind: 'info', text: `מחובר כ-${r.user.email ?? ''}. הסלים שלכם יסונכרנו בין מכשירים.` });
    } catch (e) {
      setMsg({ kind: 'err', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <LargeTitle text="חשבון">חשבון</LargeTitle>
      <p className="muted">אפשר להשתמש באפליקציה ללא הרשמה. הרשמה מאפשרת לסנכרן סלים שמורים בין מכשירים.</p>
      <div className="card">
        {msg && <div className={`notice ${msg.kind}`}>{msg.text}</div>}
        <label style={{ marginBottom: 12 }}>
          אימייל
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </label>
        <label>
          סיסמה (לפחות 8 תווים)
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </label>
        <div className="btn-row">
          <button className="primary" disabled={busy || !email || password.length < 8} onClick={() => submit('register')}>
            הרשמה
          </button>
          <button disabled={busy || !email || password.length < 8} onClick={() => submit('login')}>
            התחברות
          </button>
        </div>
      </div>
    </>
  );
}
