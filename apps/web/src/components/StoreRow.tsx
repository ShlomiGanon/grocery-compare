'use client';

import type { CSSProperties, ReactNode } from 'react';
import { Check, ShoppingCart } from 'lucide-react';
import { chainStyle } from '@/lib/chain-style';
import { useCountUp } from '@/lib/motion';
import { money } from '@/lib/state';

/** a total that counts to a changed value (300 ms); the real value is in the DOM (.total) at once, the counting copy is aria-hidden */
export function Total({ value }: { value: number }) {
  const { shown, running } = useCountUp(value);
  return (
    <span className={`countup${running ? ' running' : ''}`}>
      <span className="total num">{money(value)}</span>
      {running && (
        <span className="countup-anim num" aria-hidden="true">
          {money(shown)}
        </span>
      )}
    </span>
  );
}

/** the chain's logo (28 px in the 36 px container) once approved in data/chains.json, else the generic cart icon */
export function ChainIcon({ logo }: { logo: string | null }) {
  return (
    <span className="chain-icon" aria-hidden="true">
      {logo ? <img src={logo} alt="" width={28} height={28} /> : <ShoppingCart className="icon" />}
    </span>
  );
}

export function CheapestBadge() {
  return (
    <span className="badge cheapest" data-testid="cheapest-badge">
      <Check className="icon" aria-hidden="true" />
      הכי זול
    </span>
  );
}

interface Props {
  store: { chainId: string; chainName: string; name: string };
  rank: number;
  rankLabel?: string;
  /** address / distance line under the name */
  where: ReactNode;
  total: number;
  partial?: boolean;
  cheapest?: boolean;
  testId: string;
  /** position in the list, for the entry stagger */
  index?: number;
  flipKey?: string;
  children?: ReactNode;
}

/**
 * One store in a result list (docs/DESIGN_BRIEF.md + Phase 6): the brand stripe on the leading edge in the chain's two colours,
 * the row tinted with its primary colour, the chain name in that colour where it passes 4.5:1 (else --label), the logo or the
 * generic icon, a tabular total, and "הכי זול" as text with a check icon (never colour alone).
 */
export function StoreRow({ store, rank, rankLabel, where, total, partial, cheapest, testId, index = 0, flipKey, children }: Props) {
  const cs = chainStyle(store);
  const style = { ...cs.style, '--i': index } as CSSProperties;
  return (
    <article className={`card store-row enter${cs.branded ? ' branded' : ''}`} style={style} data-testid={testId} data-flip-key={flipKey} data-chain={cs.match.id ?? 'generic'}>
      <div className="store-head">
        <div className="rank" aria-label={rankLabel}>{rank}</div>
        <ChainIcon logo={cs.match.logo} />
        <div className="grow">
          <div className="store-title">
            <strong className="chain-name">{cs.name}</strong> <span className="store-branch">· {store.name}</span>
          </div>
          <div className="muted" data-testid="store-where">{where}</div>
        </div>
        <div className="total-col">
          {partial && <div className="muted" data-testid="partial-total-label">סכום חלקי</div>}
          <Total value={total} />
        </div>
      </div>
      {cheapest && (
        <div className="store-badges">
          <CheapestBadge />
        </div>
      )}
      {children}
    </article>
  );
}
