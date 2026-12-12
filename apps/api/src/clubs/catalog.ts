import { readFileSync } from 'node:fs';
import type { Club } from '@grocery/shared';
import { isBasketProvider, type PriceProvider } from '../providers/price-provider';
import type { StoreRepository } from '../repos/stores';
import { chainClubId } from '../transparency/promos';

/** data/clubs.json: per chain of the real source, whether club prices are supplied for it (docs/CLUBS_DATA.md) */
export interface ClubRegistryFile {
  chains: Array<{
    chainId: string;
    nameHe?: string;
    has_club_data: boolean;
    /** the chain's ClubID codes in its transparency files → the club names users choose from */
    clubs?: Array<{ code: string; nameHe: string }>;
    /** apply the chain's promotions on top of PriceIL's price (checked to be the regular price); false turns its promotions off */
    promo_on_top?: boolean;
  }>;
}

/** the chains whose transparency files are read, and whether a chain's last run failed (it then keeps regular prices) */
export interface ClubDataSource {
  chains: ReadonlySet<string>;
  chainFailed(chainId: string): boolean;
}

export interface ChainClubInfo {
  chainId: string;
  chainName: string;
  /** the source supplies this chain's club prices; without it a club never changes a price at this chain */
  clubData: boolean;
}

interface Logger {
  warn(obj: unknown, msg?: string): void;
}

/** reads data/clubs.json; a missing or broken file means "no chain has club data" (logged) */
export function loadClubRegistry(path: string, log?: Logger): ClubRegistryFile {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as ClubRegistryFile;
    return { chains: Array.isArray(raw.chains) ? raw.chains : [] };
  } catch (e) {
    log?.warn({ err: e instanceof Error ? e.message.replace(/[^ -~]/g, '?') : String(e) }, 'clubs file not read; no chain has club data');
    return { chains: [] };
  }
}

/**
 * Which chains have loyalty-club data, in the current mode:
 *  - demo data: the chains of the demo clubs (labelled as demo data in the UI)
 *  - a basket source (PriceIL): the chains data/clubs.json marks has_club_data: true AND whose club prices are supplied: by the chain's
 *    own transparency files (Phase 10; a chain whose last run failed has no club data until a run succeeds), or by the source itself
 *    (capabilities.clubs; PriceIL supplies none)
 */
export class ClubCatalog {
  private flags: Promise<Map<string, boolean>> | null = null;
  constructor(
    private d: { provider: PriceProvider; stores: StoreRepository; registry?: ClubRegistryFile; transparency?: ClubDataSource; log?: Logger },
  ) {}

  /** demo clubs and promotions are made-up data */
  get demo(): boolean {
    return this.d.provider.name === 'mock';
  }

  private load(): Promise<Map<string, boolean>> {
    this.flags ??= (async () => {
      const m = new Map<string, boolean>();
      const p = this.d.provider;
      if (isBasketProvider(p)) {
        for (const c of this.d.registry?.chains ?? []) {
          if (!c.has_club_data) continue;
          if (this.d.transparency?.chains.has(c.chainId) || p.capabilities.clubs) m.set(c.chainId, true);
          else this.d.log?.warn({ chainId: c.chainId }, 'clubs file marks a chain as having club data, but nothing supplies it (its transparency files are not read); ignored');
        }
      } else for (const club of await p.listClubs()) m.set(club.chainId, true);
      return m;
    })();
    return this.flags;
  }

  private flag(flags: Map<string, boolean>, chainId: string): boolean {
    return (flags.get(chainId) ?? false) && !this.d.transparency?.chainFailed(chainId);
  }

  async hasClubData(chainId: string): Promise<boolean> {
    return this.flag(await this.load(), chainId);
  }

  /** the chain's promotions may be applied on top of the regular price (data/clubs.json promo_on_top; default yes) */
  promoOnTop(chainId: string): boolean {
    return this.d.registry?.chains.find((c) => c.chainId === chainId)?.promo_on_top !== false;
  }

  /** every chain that has stores, with its club-data flag */
  async chains(): Promise<ChainClubInfo[]> {
    const flags = await this.load();
    return (await this.d.stores.chainsWithStores()).map((c) => ({ chainId: c.id, chainName: c.nameHe, clubData: this.flag(flags, c.id) }));
  }

  /** the clubs a user can choose: only those of chains with club data */
  async clubs(): Promise<Club[]> {
    const flags = await this.load();
    const fromFiles: Club[] = isBasketProvider(this.d.provider)
      ? (this.d.registry?.chains ?? []).filter((c) => this.d.transparency?.chains.has(c.chainId)).flatMap((c) => (c.clubs ?? []).map((k) => ({ id: chainClubId(c.chainId, k.code), chainId: c.chainId, nameHe: k.nameHe })))
      : [];
    return [...(await this.d.provider.listClubs()), ...fromFiles].filter((c) => this.flag(flags, c.chainId));
  }

  /** club-data flags of the given chains (for a compare response) */
  async forChains(chains: Array<{ chainId: string; chainName: string }>): Promise<ChainClubInfo[]> {
    const flags = await this.load();
    const seen = new Set<string>();
    return chains.filter((c) => (seen.has(c.chainId) ? false : (seen.add(c.chainId), true))).map((c) => ({ ...c, clubData: this.flag(flags, c.chainId) }));
  }
}
