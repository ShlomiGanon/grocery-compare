import { decodeFile, leaves, records } from '../../transparency/xml';
import type { ChainAdapter } from '../../transparency/adapters';
import { toPriceRecord, type ParsedItem } from './price-record';

/**
 * The items of a PriceFull or Price file, one at a time (docs/PHASE11_LAYER1_DESIGN.md, section 3). Shared by all chains: every
 * chain publishes the same schema, and the streaming reader handles gzip, the encodings and the BOMs, so the unpacked XML is never
 * held whole and nothing is written to disk. The adapter's normalizeItem hook, when it has one, is applied before validation.
 * Invalid items come out as issues (with their reason) for the fitness check; they are never dropped silently.
 */
export async function* parsePrices(bytes: Uint8Array | AsyncIterable<Uint8Array>, adapter?: Pick<ChainAdapter, 'normalizeItem'>): AsyncGenerator<ParsedItem> {
  for await (const node of records(decodeFile(bytes), 'Item')) yield toPriceRecord(leaves(node), { normalizeItem: adapter?.normalizeItem });
}
