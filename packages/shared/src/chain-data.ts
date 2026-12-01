import raw from '../../../data/chains.json';
import type { ChainRegistry } from './chain-match';

/**
 * data/chains.json as plain data, for the web app (`@grocery/shared/chain-data`): no runtime validation in the browser; the API
 * test suite validates the same file with ChainRegistrySchema and checks it against grocery.db.
 */
export const CHAIN_DATA = raw as ChainRegistry;
