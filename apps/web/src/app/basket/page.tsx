'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Minus, Plus, X } from 'lucide-react';
import { LargeTitle } from '@/components/AppBar';
import { sizeText, useAppState } from '@/lib/state';
import { errorText } from '@/lib/errors';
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
        if (!cancelled) setSearchError(errorText(e));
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
      setMsg({ kind: 'err', text: `טעינת הסלים השמורים נכשלה. ${errorText(e)}` });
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
      setMsg({ kind: 'err', text: `שמירת הסל נכשלה. ${errorText(e)}` });
    }
  }

  async function remove(id: string) {
    try {
      await api.deleteBasket(id);
      await loadSaved();
    } catch (e) {
      setMsg({ kind: 'err', text: `מחיקת הסל נכשלה. ${errorText(e)}` });
    }
  }

  return (
    <>
      <LargeTitle text="בנו את הסל">בנו את הסל</LargeTitle>
      {msg && <div className={`notice ${msg.kind}`} role={msg.kind === 'err' ? 'alert' : 'status'}>{msg.text}</div>}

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
          <ul className="list inset" style={{ marginTop: 8 }}>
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
                  {/* the visible word first, then the product for a screen reader (WCAG 2.5.3: the name contains the label) */}
                  <button className="small" disabled={inBasket} onClick={() => addProduct(p)}>
                    {inBasket ? 'בסל' : 'הוספה'}
                    <span className="sr-only"> {inBasket ? `: ${p.nameHe}` : `${p.nameHe} לסל`}</span>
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
          <ul className="list inset">
            {basket.map((l) => (
              <li key={l.productId} className="row spread">
                <div className="grow">
                  {l.nameHe} {l.isWeighted && <span className="badge">ק״ג</span>}
                  {last?.meta.notFoundNearby?.some((n) => n.productId === l.productId) && (
                    <span className="badge warn" data-testid="not-found-badge" title="לא נמצא באף חנות בטווח בהשוואה האחרונה">לא נמצא בסביבה</span>
                  )}
                </div>
                <div className="qty" role="group" aria-label={`כמות ${l.nameHe}`}>
                  <button aria-label={`הפחת ${l.nameHe}`} onClick={() => changeQty(l.productId, -1)}><Minus className="icon" aria-hidden="true" /></button>
                  {/* the new quantity is spoken after a tap on − / + */}
                  <span className="num" aria-live="polite" aria-atomic="true"><span className="sr-only">כמות </span>{l.qty}</span>
                  <button aria-label={`הוסף ${l.nameHe}`} onClick={() => changeQty(l.productId, 1)}><Plus className="icon" aria-hidden="true" /></button>
                </div>
                <button className="icon-btn plain" onClick={() => removeLine(l.productId)} aria-label={`הסר ${l.nameHe}`}><X className="icon" aria-hidden="true" /></button>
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
              aria-label="שם לשמירת הסל"
              style={{ flex: 1 }}
            />
            <button onClick={save} disabled={!basketName.trim()}>שמירה</button>
          </div>
        )}
      </div>

      {saved.length > 0 && (
        <div className="card">
          <h2>סלים שמורים</h2>
          <ul className="list inset">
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
                  טעינה<span className="sr-only"> הסל {b.name}</span>
                </button>
                <button className="small" onClick={() => remove(b.id)}>
                  מחיקה<span className="sr-only"> הסל {b.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Link href="/" className="btn primary block" aria-disabled={basket.length === 0}>
        השוואת מחירים
        <ChevronRight className="icon dir" aria-hidden="true" />
      </Link>
    </>
  );
}
