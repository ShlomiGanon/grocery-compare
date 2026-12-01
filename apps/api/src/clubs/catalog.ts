import { readFileSync } from 'node:fs';
import type { Club } from '@grocery/shared';
import { isBasketProvider, type PriceProvider } from '../providers/price-provider';
import type { StoreRepository } from '../repos/stores';

/** data/clubs.json: per chain of the real source, whether that source supplies its club prices (docs/CLUBS_DATA.md) */
export interface ClubRegistryFile {
  chains: Array<{ chainId: string; nameHe?: string; has_club_data: boolean }>;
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
 *  - a basket source (PriceIL): the chains data/clubs.json marks has_club_data: true AND the source can supply club prices
 *    (capabilities.clubs); today no chain, because PriceIL supplies no club or promotion data
 */
export class ClubCatalog {
  private flags: Promise<Map<string, boolean>> | null = null;
  constructor(
    private d: { provider: PriceProvider; stores: StoreRepository; registry?: ClubRegistryFile; log?: Logger },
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
          if (p.capabilities.clubs) m.set(c.chainId, true);
          else this.d.log?.warn({ chainId: c.chainId }, 'clubs file marks a chain as having club data, but the price source supplies none; ignored');
        }
      } else for (const club of await p.listClubs()) m.set(club.chainId, true);
      return m;
    })();
    return this.flags;
  }

  async hasClubData(chainId: string): Promise<boolean> {
    return (await this.load()).get(chainId) ?? false;
  }

  /** every chain that has stores, with its club-data flag */
  async chains(): Promise<ChainClubInfo[]> {
    const flags = await this.load();
    return (await this.d.stores.chainsWithStores()).map((c) => ({ chainId: c.id, chainName: c.nameHe, clubData: flags.get(c.id) ?? false }));
  }

  /** the clubs a user can choose: only those of chains with club data */
  async clubs(): Promise<Club[]> {
    const flags = await this.load();
    return (await this.d.provider.listClubs()).filter((c) => flags.get(c.chainId));
  }

  /** club-data flags of the given chains (for a compare response) */
  async forChains(chains: Array<{ chainId: string; chainName: string }>): Promise<ChainClubInfo[]> {
    const flags = await this.load();
    const seen = new Set<string>();
    return chains.filter((c) => (seen.has(c.chainId) ? false : (seen.add(c.chainId), true))).map((c) => ({ ...c, clubData: flags.get(c.chainId) ?? false }));
  }
}
