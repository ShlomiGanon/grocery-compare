import LOCALITIES from './localities.json';
import STREETS from './streets.json';

/**
 * City names in PriceIL's store data are messy (observed on the live API, 2002 stores, Nov 2026):
 *  - the same city is spelled several ways: "באר שבע" / "באר-שבע", "פתח תקוה" / "פתח תקווה" / "פתח-תקוה", "קריית" / "קרית"
 *  - 410 stores carry a numeric code instead of a name: these are the official CBS locality codes ("סמל יישוב": 7100 = אשקלון,
 *    469 = קרית עקרון, 3570 = אריאל), so they are looked up in the official list (localities.json, scripts/build-localities.mjs)
 *  - typos and abbreviations: "ראשל"צ", "ת"א", "כפרורדים", "גבעז זאב", "באקה גל-גרביה"
 *  - 254 stores have an empty / "unknown" city; their name or address often names the city, and about half carry a postcode
 *  - some say a place inside a city ("חוצות אשקלון")
 * The resolver turns all of that into ONE name per city (the official name whenever the city is a known locality), so every store
 * of a city gets the same city and the same centre. Official centres replace free-text geocoding of city names, which put towns on
 * same-named streets (e.g. אבן יהודה, מעלות, אריאל and אפרת all landed on streets in Jerusalem or Tel Aviv).
 */

export interface Locality {
  /** CBS locality code, without leading zeros */
  code: string;
  /** official Hebrew name */
  name: string;
  lat: number | null;
  lng: number | null;
}
export const OFFICIAL_LOCALITIES = LOCALITIES as Locality[];

/** words that are also city names but, in an address, mean something else ("שדרות" = boulevards) */
const AMBIGUOUS_IN_ADDRESS = new Set(['שדרות']);

/** spelling-insensitive key: quotes and hyphens removed, "תקווה" = "תקוה", "קריית" = "קרית", spaces collapsed */
export function cityKey(s: string | null | undefined): string {
  return (s ?? '')
    .replace(/["'״׳`]/g, '')
    .replace(/[-–—_.,|/()]/g, ' ')
    .replace(/וו/g, 'ו')
    .replace(/יי/g, 'י')
    .replace(/\s+/g, ' ')
    .trim();
}
/** cityKey without spaces: "כפרורדים" = "כפר ורדים" */
const squash = (s: string) => cityKey(s).replace(/ /g, '');

/**
 * Abbreviations, former names, alternative spellings and neighbourhoods that the feeds use as a city -> official name. Written in natural
 * spelling; looked up by the same normalization as the names they are compared with (see ALIAS_INDEX). Only unambiguous ones: a
 * neighbourhood name that exists in several cities ("רמות") is NOT listed. Every target must be an official name (checked by a test).
 */
const ALIASES: Record<string, string> = {
  'ת"א': 'תל אביב - יפו',
  'תל אביב': 'תל אביב - יפו',
  'תל אבית יפה': 'תל אביב - יפו', // typo in the feed
  'יפו': 'תל אביב - יפו',
  'רמת אביב': 'תל אביב - יפו',
  'רמת אביב א': 'תל אביב - יפו',
  'רמת אביב ג': 'תל אביב - יפו',
  'ראשל"צ': 'ראשון לציון',
  'פ"ת': 'פתח תקווה',
  'ב"ש': 'באר שבע',
  'ק"ש': 'קרית שמונה',
  'נצרת עילית': 'נוף הגליל', // renamed in 2019
  'נצרת עילית נוף הגליל': 'נוף הגליל',
  'טבעון': 'קרית טבעון',
  'יקנעם': 'יקנעם עילית',
  'יוקנעם': 'יקנעם עילית',
  'סכנין': "סח'נין",
  'טירת הכרמל': 'טירת כרמל',
  'דליית אל כרמל': 'דאלית אל-כרמל',
  'דלית אל כרמל': 'דאלית אל-כרמל',
  'אום אל פאחם': 'אום אל-פחם',
  'כפר ירכא': 'ירכא',
  'עפולה עילית': 'עפולה',
  'הרצליה פיתוח': 'הרצליה',
  'קרית חיים': 'חיפה',
  'קרית ספר': 'מודיעין עילית',
  'תל השומר': 'רמת גן',
  'רמת אפעל': 'רמת גן',
  'גבעת סביון': 'גני תקווה', // neighbourhood of Ganei Tikva (the feed's own CBS code 229 for such a store agrees)
  'כרכור': 'פרדס חנה-כרכור',
  'גבעת עדה': 'בנימינה-גבעת עדה',
  'צורן': 'קדימה-צורן',
  'גבעת אולגה': 'חדרה',
  'רעות': 'מודיעין-מכבים-רעות',
  'אאוטלט גן שמואל': 'גן שמואל',
};

/**
 * Names that are an official (small) locality AND a common neighbourhood or a second, bigger place: never mapped to the official
 * locality, the geocoder decides from context ("רמות" in the feeds is Ramot in Jerusalem or Be'er Sheva, not the moshav in the Golan;
 * "חצור" may be Hatzor HaGlilit or Hatzor-Ashdod).
 */
const AMBIGUOUS_NAMES = new Set(['רמות', 'חצור', 'גילה']);
/** a city name that is also a neighbourhood or another place elsewhere (רמות = a Jerusalem neighbourhood and a Golan moshav) */
export const isAmbiguousCityName = (name: string | null | undefined) => AMBIGUOUS_NAMES.has(cityKey(name));

/** abbreviations recognised as whole words inside a store NAME ("אקספרס ת\"א- פלורנטין", "פ\"ת - הקניון הגדול") */
const NAME_ABBREVIATIONS: Record<string, string> = { 'ת"א': 'תל אביב - יפו', 'פ"ת': 'פתח תקווה', 'ב"ש': 'באר שבע', 'ראשל"צ': 'ראשון לציון', 'ק"ש': 'קרית שמונה' };

/**
 * Number of differing letters between two names of the SAME length (a one-letter typo: "גבעז זאב"). Insertions and deletions are not
 * accepted: they turn real, different names into each other ("גורדון" street vs the moshav "ורדון").
 */
function substitutions(a: string, b: string): number {
  if (a.length !== b.length) return Infinity;
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

/** ALIASES by squashed key (same normalization as the names looked up) */
/** for tests: every alias target must be an official name */
export const cityAliases = (): Readonly<Record<string, string>> => ALIASES;
const ALIAS_INDEX = new Map(Object.entries(ALIASES).map(([k, v]) => [squash(k), v]));
/** "קיבוץ שפיים" / "מושב בית חנן": the settlement-type prefix is not part of the official name */
const SETTLEMENT_PREFIX = /^(קיבוץ|מושב|מושבה|כפר הנוער) /;

/** Lookup of official localities by code and by (fuzzy) name. */
export class OfficialLocalities {
  private byCode = new Map<string, Locality>();
  private byKey = new Map<string, Locality>();
  private bySquash = new Map<string, Locality>();
  /** first / any segment of a hyphenated official name ("מעלות" of "מעלות-תרשיחא"), only when unique */
  private bySegment = new Map<string, Locality | null>();

  constructor(list: Locality[] = OFFICIAL_LOCALITIES) {
    for (const l of list) {
      this.byCode.set(String(Number(l.code)), l);
      this.byKey.set(cityKey(l.name), l);
      this.bySquash.set(squash(l.name), l);
    }
    for (const l of list) {
      const parts = l.name.split(/\s*-\s*/).filter(Boolean);
      if (parts.length < 2) continue;
      for (const p of parts) {
        const k = squash(p);
        if (k.length < 3 || this.bySquash.has(k)) continue; // the segment is itself a locality: never redirect it
        this.bySegment.set(k, this.bySegment.has(k) ? null : l);
      }
    }
  }

  code(code: string | number): Locality | undefined {
    return this.byCode.get(String(Number(code)));
  }

  /**
   * The official locality a city NAME refers to: exact (spelling-insensitive), squashed ("כפרורדים"), a known abbreviation or alias,
   * a unique segment of a hyphenated official name ("מודיעין" -> "מודיעין-מכבים-רעות"), or a one-letter typo of a name of 7+ letters
   * when exactly one official name is that close ("גבעז זאב", "באקה גל-גרביה").
   */
  byName(name: string | null | undefined): Locality | undefined {
    const key = cityKey(name);
    if (!key || AMBIGUOUS_NAMES.has(key)) return undefined;
    const sq = key.replace(/ /g, '');
    const alias = ALIAS_INDEX.get(sq);
    if (alias) return this.byKey.get(cityKey(alias));
    if (SETTLEMENT_PREFIX.test(key)) return this.byName(key.replace(SETTLEMENT_PREFIX, ''));
    const exact = this.byKey.get(key) ?? this.bySquash.get(sq);
    if (exact) return exact;
    const seg = this.bySegment.get(sq);
    if (seg) return seg;
    if (sq.length >= 7) {
      let hit: Locality | undefined;
      for (const [k, l] of this.bySquash) {
        if (substitutions(sq, k) <= 1) {
          if (hit && hit !== l) return undefined; // two candidates: ambiguous
          hit = l;
        }
      }
      return hit;
    }
    return undefined;
  }
}

const isCode = (c: string) => /^\d+$/.test(c);
const isPlaceholder = (c: string) => !c || /^(unknown|null|undefined|n\/a)$/i.test(c);
/**
 * A usable postcode: 7 digits (current) or 5 digits (the pre-2013 format; the 7-digit codes extended them, so their first 5 digits
 * still agree), never the "0000000" placeholder.
 */
const postcode = (z: unknown) => {
  const s = String(z ?? '').trim();
  return /^(\d{7}|\d{5})$/.test(s) && !/^0+$/.test(s) ? s : null;
};
/** postcode prefix lengths learned, with the votes and agreement each needs (shorter = coarser = stricter) */
const POSTCODE_LEVELS = [
  { len: 5, min: 2, agree: 0.8 },
  { len: 4, min: 2, agree: 0.8 },
  { len: 3, min: 5, agree: 0.95 },
  { len: 2, min: 10, agree: 0.95 }, // e.g. 91-97 = Jerusalem: only used when nothing else names a city
];

export interface CityStore {
  city?: string | null;
  storeName?: string | null;
  address?: string | null;
  zipcode?: string | number | null;
  chainId?: string | null;
}

/**
 * Places that stores give as their "city" but that are not localities in the official list, with a verified centre. Without one,
 * the city NAME was geocoded as free text and the store's address geocode had nothing to be checked against.
 * Keys are matched (as whole words) against the city field and the store name.
 */
export const KNOWN_PLACES: Record<string, { lat: number; lng: number }> = {
  // Tzemach junction / Samakh, south shore of the Sea of Galilee (OpenStreetMap). Free-text geocoding put it near Jerusalem, 105 km off.
  'צמח': { lat: 32.7, lng: 35.5833 },
  // Emek Hefer industrial park (he.wikipedia infobox). Its street "האקליפטוס" was geocoded to moshav Gan Yoshiya, 11 km away.
  'פארק תעשיות עמק חפר': { lat: 32.40333, lng: 34.89764 },
};
const PLACE_KEYS = Object.keys(KNOWN_PLACES).map((name) => [cityKey(name), name] as const).sort((a, b) => b[0].length - a[0].length);
/** the known place named (as whole words) in any of these texts, longest name first */
const knownPlace = (...texts: Array<string | null | undefined>) => {
  for (const [key, name] of PLACE_KEYS) if (texts.some((t) => ` ${cityKey(t)} `.includes(` ${key} `))) return name;
  return null;
};

const FINAL: Record<string, string> = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
/**
 * The street name of an address, normalized for lookup in the official street list: quotes, final letters and niqqud folded,
 * a street-type word ("רחוב", "שד'", "דרך") dropped, the house number (before or after the street) and anything after it removed.
 * "שד' משה דיין 160" -> "משה דיינ"; "1 רח' הרצל" -> "הרצל". Null when nothing street-like is left.
 */
export function streetKey(address: string | null | undefined): string | null {
  let a = cityKey(address).replace(/[֑-ׇ]/g, '').replace(/[ךםןףץ]/g, (c) => FINAL[c]);
  a = a.replace(/^\d+[א-ת]?\s+/, '').replace(/^(רחוב|רח|שדרות|שד|דרך)\s+/, '');
  a = a.replace(/\s*\d.*$/, '').trim();
  return a.length >= 2 && /[א-ת]/.test(a) ? a : null;
}

/** official street names (data.gov.il, scripts/build-streets.mjs): street key -> official names of the localities that have it */
export class OfficialStreets {
  private index = new Map<string, Set<string>>();
  constructor(byCode: Record<string, string> = STREETS as Record<string, string>, localities: OfficialLocalities = new OfficialLocalities()) {
    for (const [code, names] of Object.entries(byCode)) {
      const city = localities.code(code)?.name;
      if (!city) continue;
      for (const n of names.split('|')) {
        const k = streetKey(n);
        if (k) (this.index.get(k) ?? this.index.set(k, new Set()).get(k)!).add(city);
      }
    }
  }
  /** official names of the localities that have a street of this address's name (empty when unknown) */
  citiesWith(address: string | null | undefined): Set<string> {
    const k = streetKey(address);
    return (k && this.index.get(k)) || new Set();
  }
}
let defaultStreets: OfficialStreets | null = null;

/** how a store's city was determined (logged as counts, and used to decide which signals may override which) */
export type CitySource = 'field' | 'code' | 'name' | 'postcode' | 'street';

export class CityResolver {
  /** key -> display spelling (the official name when the city is a known locality, else the most common spelling in the data) */
  private display = new Map<string, string>();
  private counts = new Map<string, number>();
  /** numeric code -> city key, learned from stores whose name or address names the city (only for codes not in the official list) */
  private codes = new Map<string, string>();
  /** postcode prefix (5 and 4 digits) -> city key, learned from stores whose city field or code is known */
  private postcodes = new Map<string, string>();
  /** postcode prefix (3 and 2 digits) -> city key -> votes: a coarse REGION, only used to confirm a street name */
  private regionVotes = new Map<string, Map<string, number>>();
  /** chain id -> city key -> number of its stores there (from every signal but the street list) */
  private chainCities = new Map<string, Map<string, number>>();
  private official: OfficialLocalities;
  private streets: OfficialStreets | null;

  /** `streets`: the official street list (default), or null to never place a store by its street name */
  constructor(stores: CityStore[], official: OfficialLocalities | Locality[] = new OfficialLocalities(), streets?: OfficialStreets | null) {
    this.official = official instanceof OfficialLocalities ? official : new OfficialLocalities(official);
    this.streets = streets === undefined ? (defaultStreets ??= new OfficialStreets()) : streets;
    const spellings = new Map<string, Map<string, number>>();
    for (const s of stores) {
      const raw = (s.city ?? '').trim();
      if (isCode(raw) || isPlaceholder(raw)) continue;
      const key = cityKey(raw);
      if (!key) continue;
      this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
      const m = spellings.get(key) ?? spellings.set(key, new Map()).get(key)!;
      const shown = raw.replace(/["״]/g, '').replace(/\s*-\s*/g, ' ').replace(/\s+/g, ' ');
      m.set(shown, (m.get(shown) ?? 0) + 1);
    }
    for (const [key, m] of spellings) {
      const off = this.official.byName(key);
      this.display.set(key, off?.name ?? [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0]);
    }

    // learn code -> city for codes the official list does not know: only when most stores with that code agree on a city named in
    // their own name/address
    const votes = new Map<string, Map<string, number>>();
    for (const s of stores) {
      const raw = (s.city ?? '').trim();
      if (!isCode(raw) || this.official.code(raw)) continue;
      const inferred = this.infer(s);
      if (!inferred) continue;
      const v = votes.get(raw) ?? votes.set(raw, new Map()).get(raw)!;
      v.set(inferred, (v.get(inferred) ?? 0) + 1);
    }
    for (const [code, v] of votes) {
      const total = [...v.values()].reduce((a, b) => a + b, 0);
      const [city, n] = [...v].sort((a, b) => b[1] - a[1])[0];
      if (n >= 2 && n / total >= 0.6) this.codes.set(code, city);
    }

    // learn postcode -> city from stores whose city comes from their own city field or code (never from inference). A postcode
    // prefix is trusted only when at least 2 stores share it and 80% of them agree (feeds contain the odd wrong postcode).
    const pv = new Map<string, Map<string, number>>();
    for (const s of stores) {
      const z = postcode(s.zipcode);
      if (!z || z.length !== 7) continue;
      const r = this.resolveDetailed(s, { usePostcode: false });
      if (!r || (r.source !== 'field' && r.source !== 'code')) continue;
      const key = cityKey(r.city);
      for (const { len } of POSTCODE_LEVELS) {
        const p = z.slice(0, len);
        const v = pv.get(p) ?? pv.set(p, new Map()).get(p)!;
        v.set(key, (v.get(key) ?? 0) + 1);
      }
    }
    for (const [p, v] of pv) if (p.length <= 3) this.regionVotes.set(p, v);
    for (const [p, v] of pv) {
      const level = POSTCODE_LEVELS.find((l) => l.len === p.length)!;
      const total = [...v.values()].reduce((a, b) => a + b, 0);
      const [city, n] = [...v].sort((a, b) => b[1] - a[1])[0];
      if (n >= level.min && n / total >= level.agree) this.postcodes.set(p, city);
    }

    // where each chain has stores (every signal except the street list itself): chains are regional, so a street name found in
    // several towns is decided by the one town the chain is known to be in
    for (const st of stores) {
      if (!st.chainId) continue;
      const r = this.resolveDetailed(st, { useStreets: false });
      if (!r) continue;
      const m = this.chainCities.get(st.chainId) ?? this.chainCities.set(st.chainId, new Map()).get(st.chainId)!;
      m.set(cityKey(r.city), (m.get(cityKey(r.city)) ?? 0) + 1);
    }
  }

  /** the cities a postcode's region (3-digit, else 2-digit prefix) plausibly belongs to: each with 2+ stores and 20%+ of the votes */
  private regionCities(z: unknown): Set<string> {
    const p = postcode(z);
    const out = new Set<string>();
    if (!p) return out;
    for (const len of [3, 2]) {
      const v = this.regionVotes.get(p.slice(0, len));
      if (!v) continue;
      const total = [...v.values()].reduce((a, b) => a + b, 0);
      for (const [city, n] of v) if (n >= 2 && n / total >= 0.2) out.add(city);
      if (out.size) return out;
    }
    return out;
  }

  /**
   * Last resort for a store with a street address and nothing else: the localities that have this street (official list), narrowed
   * by the store's postcode region, or (no usable postcode) by the cities the same chain has 2+ stores in. Placed only when exactly
   * one locality remains: a street name alone is never enough ("שדרות החוצבים" exists only in Arad; that store is in Mevaseret Zion).
   */
  private byStreet(s: CityStore): string | null {
    if (!this.streets) return null;
    const candidates = [...this.streets.citiesWith(s.address)].map(cityKey);
    if (!candidates.length) return null;
    const region = this.regionCities(s.zipcode);
    if (region.size) {
      const hit = candidates.filter((c) => region.has(c));
      return hit.length === 1 ? hit[0] : null;
    }
    const chain = new Set([...(this.chainCities.get(s.chainId ?? '') ?? [])].filter(([, n]) => n >= 2).map(([c]) => c));
    const hit = candidates.filter((c) => chain.has(c));
    return hit.length === 1 ? hit[0] : null;
  }

  /** the longest known city named, as whole words, in the store's name or address ("יוניברס אשקלון- פאור סנטר" -> אשקלון) */
  private infer(s: CityStore, exclude?: string): string | null {
    const find = (text: string, skipAmbiguous: boolean) => {
      const hay = ` ${cityKey(text)} `;
      let best: string | null = null;
      for (const key of this.display.keys()) {
        if (key === exclude || key.length < 3 || (best && key.length <= best.length)) continue;
        if (skipAmbiguous && AMBIGUOUS_IN_ADDRESS.has(key)) continue;
        if (hay.includes(` ${key} `)) best = key;
      }
      return best;
    };
    // the name is the more reliable of the two; an address like "שדרות בן גוריון 5" must not put a store in Sderot
    const hit = find(s.storeName ?? '', false) ?? find(s.address ?? '', true);
    if (hit) return hit;
    const words = ` ${cityKey(s.storeName)} `;
    for (const [abbr, city] of Object.entries(NAME_ABBREVIATIONS)) if (words.includes(` ${cityKey(abbr)} `)) return cityKey(city);
    return null;
  }

  /** a place inside a city ("חוצות אשקלון"): a name that is not itself a known city but ends or starts with one */
  private containing(key: string): string | null {
    if ((this.counts.get(key) ?? 0) >= 2 || this.official.byName(key)) return null;
    let best: string | null = null;
    for (const k of this.display.keys()) {
      if (k === key || k.length < 4 || (this.counts.get(k) ?? 0) < 3) continue;
      if ((key.endsWith(` ${k}`) || key.startsWith(`${k} `)) && (!best || k.length > best.length)) best = k;
    }
    return best;
  }

  /** the city a postcode points to (the longest learned prefix: 5, then 4, then 3 digits) */
  private byPostcode(z: unknown): string | null {
    const p = postcode(z);
    if (!p) return null;
    for (const { len } of POSTCODE_LEVELS) {
      const hit = this.postcodes.get(p.slice(0, len));
      if (hit) return hit;
    }
    return null;
  }

  private show(key: string): string {
    return this.display.get(key) ?? this.official.byName(key)?.name ?? key;
  }

  /** the canonical city name for a store and how it was found, or null when none can be determined */
  resolveDetailed(s: CityStore, o: { usePostcode?: boolean; useStreets?: boolean } = {}): { city: string; source: CitySource } | null {
    const usePostcode = o.usePostcode ?? true;
    const useStreets = (o.useStreets ?? true) && usePostcode;
    const raw = (s.city ?? '').trim();
    if (raw && !isCode(raw) && !isPlaceholder(raw)) {
      let key = cityKey(raw);
      key = this.containing(key) ?? key;
      if (!this.official.byName(key)) {
        // the field is not an official locality (a mall, a street, a neighbourhood, a regional council): a known place with a verified
        // centre, or an official city named in the store's own name/address, says more ("גורדון" + "גורדון תל-אביב" = Tel Aviv)
        const place = knownPlace(raw, s.storeName);
        if (place) return { city: place, source: 'field' };
        const named = this.infer(s, key);
        const official = named ? this.official.byName(this.show(named)) : undefined;
        if (official && cityKey(official.name) !== key) return { city: official.name, source: 'name' };
      }
      if (this.display.has(key)) return { city: this.display.get(key)!, source: 'field' };
      const off = this.official.byName(key);
      return { city: off?.name ?? raw.replace(/["״]/g, '').replace(/\s*-\s*/g, ' ').replace(/\s+/g, ' '), source: 'field' };
    }
    if (isCode(raw)) {
      const off = this.official.code(raw);
      if (off) return { city: off.name, source: 'code' };
      const learned = this.codes.get(raw);
      if (learned) return { city: this.show(learned), source: 'code' };
    }
    // no usable field or code: the city named in the store name/address, unless the store's own postcode clearly says otherwise
    // ("חשמונאים 91" with a Tel Aviv postcode is a street in Tel Aviv, not the town Hashmonaim)
    const inferred = this.infer(s);
    const byZip = usePostcode ? this.byPostcode(s.zipcode) : null;
    if (inferred && byZip && byZip !== inferred && this.official.byName(this.show(inferred)) !== this.official.byName(this.show(byZip))) return { city: this.show(byZip), source: 'postcode' };
    if (inferred) return { city: this.show(inferred), source: 'name' };
    if (byZip) return { city: this.show(byZip), source: 'postcode' };
    const byStreet = useStreets ? this.byStreet(s) : null;
    if (byStreet) return { city: this.show(byStreet), source: 'street' };
    return null;
  }

  /** the canonical city name for a store, or null when none can be determined (no name, unknown code, nothing in the name/address) */
  resolve(s: CityStore): string | null {
    return this.resolveDetailed(s)?.city ?? null;
  }

  /** official centre of a resolved city name, when it is a known locality with coordinates */
  centre(city: string): { lat: number; lng: number } | null {
    const place = KNOWN_PLACES[city];
    if (place) return place;
    const l = this.official.byName(city);
    return l && l.lat !== null && l.lng !== null ? { lat: l.lat, lng: l.lng } : null;
  }

  /** for logs and tests */
  get knownCities() {
    return [...this.display.values()];
  }
  get learnedCodes() {
    return new Map([...this.codes].map(([c, k]) => [c, this.show(k)]));
  }
  get learnedPostcodes() {
    return new Map([...this.postcodes].map(([p, k]) => [p, this.show(k)]));
  }
}
