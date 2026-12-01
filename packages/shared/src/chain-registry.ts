import raw from '../../../data/chains.json';
import { ChainRegistrySchema, type ChainRegistry } from './chains';

/** data/chains.json, validated once at load (the API tests check it against grocery.db) */
export const CHAIN_REGISTRY: ChainRegistry = ChainRegistrySchema.parse(raw);
