import { maxKmFromCentre } from '../geocode/store-locator';
import { cityKey, isAmbiguousCityName, KNOWN_PLACES, OFFICIAL_LOCALITIES, OfficialLocalities, OfficialStreets, type Locality } from '../providers/priceil/cities';
import { haversineKm } from '../repos/stores';

/**
 * Position audit: is every placed store plausibly where its city label says it is?
 *
 * A city label is not always a locality: "רמות" is a Jerusalem neighbourhood AND a Golan moshav, "גבעת טל" a Rosh HaAyin neighbourhood.
 * Comparing every store with the official locality of the same name produces false positives, so each LABEL is judged as a group:
 *
 *  1. cluster: the median position of all stores that carry the label (a few bad geocodes cannot move a median far).
 *  2. candidates: official localities of that name, known places (KNOWN_PLACES), and the localities whose official street list has
 *     the group's streets (parent-municipality evidence: Ramot's "צונדק", "דרך החורש" are Jerusalem streets).
 *  3. reference: the named locality when the cluster lies inside its radius (the normal case). Otherwise, when the name may legitimately
 *     mean something else (ambiguous, not an official locality, or a group of 2+ stores whose consensus is far from the official place),
 *     the street-supported candidate whose radius contains the cluster: the label is then a neighbourhood or a part of that locality.
 *     A single store with a confident official label is never explained away this way: its geocode, not the label, is suspect.
 *  4. every store is then checked against the reference with the same radius the store sync uses (maxKmFromCentre).
 */

export interface AuditStore {
  id: string;
  name: string;
  address: string;
  city: string;
  lat: number | null;
  lng: number | null;
  precision: string;
}
export type Verdict = 'ok' | 'ok-context' | 'outlier' | 'unverifiable';
export interface AuditRow {
  id: string;
  name: string;
  city: string;
  verdict: Verdict;
  /** the place the store was checked against, and why it was chosen */
  reference: string | null;
  basis: 'name' | 'known-place' | 'streets' | null;
  km: number | null;
  allowedKm: number | null;
}
export interface AuditReport {
  total: number;
  unlocated: number;
  counts: Record<Verdict, number>;
  /** labels resolved through context, e.g. "רמות" -> ירושלים (streets: צונדק, דרך החורש) */
  contextLabels: Array<{ label: string; reference: string; stores: number; evidence: string[] }>;
  rows: AuditRow[];
}

type Candidate = { name: string; centre: { lat: number; lng: number }; basis: 'name' | 'known-place' | 'streets'; votes: number; evidence: Set<string> };

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

export function auditPositions(stores: AuditStore[], deps: { localities?: Locality[]; streets?: OfficialStreets } = {}): AuditReport {
  const all = deps.localities ?? OFFICIAL_LOCALITIES;
  const list = new OfficialLocalities(all);
  const streets = deps.streets ?? (defaultStreets ??= new OfficialStreets());
  const byExactName = new Map<string, Locality[]>();
  for (const l of all) if (l.lat !== null && l.lng !== null) (byExactName.get(cityKey(l.name)) ?? byExactName.set(cityKey(l.name), []).get(cityKey(l.name))!).push(l);
  const centreOf = (name: string) => {
    const l = all.find((x) => x.name === name);
    return l && l.lat !== null && l.lng !== null ? { lat: l.lat, lng: l.lng } : null;
  };

  const located = stores.filter((s): s is AuditStore & { lat: number; lng: number } => s.lat !== null && s.lng !== null);
  const groups = new Map<string, typeof located>();
  for (const s of located) (groups.get(cityKey(s.city)) ?? groups.set(cityKey(s.city), []).get(cityKey(s.city))!).push(s);

  const rows: AuditRow[] = [];
  const contextLabels: AuditReport['contextLabels'] = [];
  for (const [key, group] of groups) {
    const label = group[0].city;
    const cluster = { lat: median(group.map((s) => s.lat)), lng: median(group.map((s) => s.lng)) };

    const candidates = new Map<string, Candidate>();
    const add = (name: string, centre: { lat: number; lng: number } | null, basis: Candidate['basis'], evidence?: string) => {
      if (!centre) return;
      const c = candidates.get(name) ?? candidates.set(name, { name, centre, basis, votes: 0, evidence: new Set() }).get(name)!;
      if (basis === 'streets') {
        c.votes++;
        if (evidence) c.evidence.add(evidence);
      } else c.basis = basis; // a name or known-place match outranks street evidence for the same locality
    };
    const official = list.byName(label);
    if (KNOWN_PLACES[label]) add(label, KNOWN_PLACES[label], 'known-place');
    if (official && official.lat !== null && official.lng !== null) add(official.name, { lat: official.lat, lng: official.lng }, 'name');
    for (const l of byExactName.get(key) ?? []) add(l.name, { lat: l.lat!, lng: l.lng! }, 'name');
    for (const s of group) for (const city of streets.citiesWith(s.address)) add(city, centreOf(city), 'streets', s.address);

    const inside = (c: Candidate) => haversineKm(c.centre, cluster) <= maxKmFromCentre(c.name);
    const named = [...candidates.values()].filter((c) => c.basis !== 'streets');
    let ref = named.find(inside) ?? null;
    let viaContext = false;
    const nameMayMeanSomethingElse = isAmbiguousCityName(label) || !official || (group.length >= 2 && !ref);
    if (!ref && nameMayMeanSomethingElse) {
      const withStreets = group.filter((s) => streets.citiesWith(s.address).size > 0).length;
      const need = Math.max(1, Math.ceil(withStreets * 0.3));
      const supported = [...candidates.values()].filter((c) => c.votes >= need && inside(c)).sort((a, b) => b.votes - a.votes || haversineKm(a.centre, cluster) - haversineKm(b.centre, cluster));
      if (supported[0]) {
        ref = supported[0];
        viaContext = true;
        contextLabels.push({ label, reference: ref.name, stores: group.length, evidence: [...ref.evidence].slice(0, 5) });
      }
    }
    // no candidate contains the cluster: check against the named place anyway, so real outliers are reported
    ref ??= named[0] ?? null;

    for (const s of group) {
      if (!ref) {
        rows.push({ id: s.id, name: s.name, city: s.city, verdict: 'unverifiable', reference: null, basis: null, km: null, allowedKm: null });
        continue;
      }
      const km = Math.round(haversineKm(ref.centre, s) * 10) / 10;
      const allowedKm = maxKmFromCentre(ref.name);
      const verdict: Verdict = km > allowedKm ? 'outlier' : viaContext ? 'ok-context' : 'ok';
      rows.push({ id: s.id, name: s.name, city: s.city, verdict, reference: ref.name, basis: ref.basis, km, allowedKm });
    }
  }
  const counts: Record<Verdict, number> = { ok: 0, 'ok-context': 0, outlier: 0, unverifiable: 0 };
  for (const r of rows) counts[r.verdict]++;
  rows.sort((a, b) => (b.km ?? -1) - (a.km ?? -1));
  return { total: stores.length, unlocated: stores.length - located.length, counts, contextLabels, rows };
}

let defaultStreets: OfficialStreets | null = null;
