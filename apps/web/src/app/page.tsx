'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { sizeText, useAppState } from '@/lib/state';
import type { Product, SavedBasket } from '@/lib/types';

export default function SearchAndBasketPage() {
  const { api, basket, addProduct, changeQty, removeLine, setBasket, last } = useAppState();
  const [text, setText] = useState('');
  const [results, setResults] = useState<Product[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [saved, setSaved] = useState<SavedBasket[]>([]);
  const [basketName, setBasketName] = useState('');
  const [msg, setMsg] = useState<{ kind: 'err' | 'info'; text: string } | null>(null);

  // Debounced autocomplete
  useEffect(() => {
    const t = text.trim();
    if (!t) {
      setResults([]);
      setSearchError(null);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const h = setTimeout(async () => {
      try {
        const r = await api.searchProducts(t, 10);
        if (!cancelled) {
          setResults(r.items);
          setSearchError(null);
        }
      } catch (e) {
        if (!cancelled) setSearchError(e instanceof Error ? e.message : 'שגיאת חיפוש');
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(h);
    };
  }, [text, api]);

  async function loadSaved() {
    try {
      setSaved((await api.listBaskets()).items);
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'שגיאה בטעינת סלים' });
    }
  }
  useEffect(() => {
    void loadSaved();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save() {
    if (!basketName.trim() || basket.length === 0) return;
    try {
      await api.saveBasket({
        name: basketName.trim(),
        items: basket.map((l) => ({ productId: l.productId, nameHe: l.nameHe, qty: l.qty })),
      });
      setBasketName('');
      setMsg({ kind: 'info', text: 'הסל נשמר' });
      await loadSaved();
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'שמירה נכשלה' });
    }
  }

  async function remove(id: string) {
    try {
      await api.deleteBasket(id);
      await loadSaved();
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'מחיקה נכשלה' });
    }
  }

  return (
    <>
      <h1>בנו את הסל</h1>
      {msg && <div className={`notice ${msg.kind}`}>{msg.text}</div>}

      <div className="card">
        <input
          type="search"
          placeholder="חפשו מוצר לפי שם או ברקוד…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="חיפוש מוצר"
        />
        {searching && <div className="muted" style={{ marginTop: 8 }}>מחפש…</div>}
        {searchError && <div className="notice err" style={{ marginTop: 8 }}>{searchError}</div>}
        {!searching && !searchError && text.trim() && results.length === 0 && (
          <div className="muted" style={{ marginTop: 8 }}>לא נמצאו מוצרים</div>
        )}
        {results.length > 0 && (
          <ul className="list" style={{ marginTop: 8 }}>
            {results.map((p) => {
              const inBasket = basket.some((l) => l.productId === p.id);
              return (
                <li key={p.id} className="row spread">
                  <div className="grow">
                    {p.nameHe}
                    <div className="muted">
                      {[p.brand, p.size ? sizeText(p.size) : null, p.isWeighted ? 'במשקל' : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                  <button className="small" disabled={inBasket} onClick={() => addProduct(p)}>
                    {inBasket ? 'בסל' : 'הוספה'}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="card">
        <h2>הסל שלי ({basket.length})</h2>
        {basket.length === 0 ? (
          <p className="muted">הסל ריק. חפשו מוצרים והוסיפו אותם.</p>
        ) : (
          <ul className="list">
            {basket.map((l) => (
              <li key={l.productId} className="row spread">
                <div className="grow">
                  {l.nameHe} {l.isWeighted && <span className="badge">ק״ג</span>}
                  {last?.meta.notFoundNearby?.some((n) => n.productId === l.productId) && (
                    <span className="badge warn" data-testid="not-found-badge" title="לא נמצא באף חנות בטווח בהשוואה האחרונה">לא נמצא בסביבה</span>
                  )}
                </div>
                <div className="qty">
                  <button aria-label="הפחת" onClick={() => changeQty(l.productId, -1)}>−</button>
                  <span className="num">{l.qty}</span>
                  <button aria-label="הוסף" onClick={() => changeQty(l.productId, 1)}>+</button>
                </div>
                <button className="small" onClick={() => removeLine(l.productId)} aria-label="הסר">✕</button>
              </li>
            ))}
          </ul>
        )}
        {basket.length > 0 && (
          <div className="row" style={{ marginTop: 10 }}>
            <input
              type="text"
              placeholder="שם לשמירת הסל"
              value={basketName}
              onChange={(e) => setBasketName(e.target.value)}
              style={{ flex: 1 }}
            />
            <button onClick={save} disabled={!basketName.trim()}>שמירה</button>
          </div>
        )}
      </div>

      {saved.length > 0 && (
        <div className="card">
          <h2>סלים שמורים</h2>
          <ul className="list">
            {saved.map((b) => (
              <li key={b.id} className="row spread">
                <div className="grow">
                  {b.name} <span className="muted">({b.items.length} פריטים)</span>
                </div>
                <button
                  className="small"
                  onClick={() =>
                    setBasket(b.items.map((i) => ({ productId: i.productId, nameHe: i.nameHe, qty: i.qty })))
                  }
                >
                  טעינה
                </button>
                <button className="small" onClick={() => remove(b.id)}>מחיקה</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Link href="/location" className="btn primary" aria-disabled={basket.length === 0}>
        המשך למיקום והעדפות ←
      </Link>
    </>
  );
}
