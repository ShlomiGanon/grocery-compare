import { describe, expect, it } from 'vitest';
import { auditPositions, type AuditStore } from './positions';

// real places (official centres) and real streets, Nov 2026
const JLM_RAMOT = { lat: 31.8156, lng: 35.1955 }; // Ramot, a Jerusalem neighbourhood (the moshav רמות is in the Golan, 123 km away)
const EILAT = { lat: 29.55, lng: 34.95 };
const HERZLIYA = { lat: 32.1663, lng: 34.8433 };
const TLV = { lat: 32.0809, lng: 34.7806 };
const at = (p: { lat: number; lng: number }, northKm: number) => ({ lat: p.lat + northKm / 111.2, lng: p.lng });
let n = 0;
const st = (city: string, address: string, p: { lat: number; lng: number } | null, name = 'x'): AuditStore => ({ id: String(++n), name, address, city, lat: p?.lat ?? null, lng: p?.lng ?? null, precision: p ? 'address' : 'unknown' });

describe('position audit: city labels are disambiguated, not compared blindly with the locality of the same name', () => {
  it('Ramot (Jerusalem) is resolved as a Jerusalem neighbourhood by its streets, not compared with the Golan moshav Ramot', () => {
    const r = auditPositions([st('רמות', 'צונדק 109', at(JLM_RAMOT, 0.3)), st('רמות', '90 דרך החורש', at(JLM_RAMOT, -0.2)), st('רמות', "שד' גולדן מאיר 255", JLM_RAMOT)]);
    expect(r.counts).toMatchObject({ outlier: 0, 'ok-context': 3 });
    expect(r.contextLabels).toEqual([expect.objectContaining({ label: 'רמות', reference: 'ירושלים', stores: 3 })]);
  });

  it('a real outlier is still reported: one Eilat store placed 279 km away while the other Eilat stores are in Eilat', () => {
    const r = auditPositions([st('אילת', 'התמרים 10', at(EILAT, 1)), st('אילת', 'הערבה 7', at(EILAT, -1)), st('אילת', 'שחמון 3', EILAT), st('אילת', 'דרך הערבה 7', at(EILAT, 279), 'BE שבעת הכוכבים')]);
    expect(r.counts.outlier).toBe(1);
    expect(r.rows[0]).toMatchObject({ name: 'BE שבעת הכוכבים', verdict: 'outlier', reference: 'אילת', basis: 'name', allowedKm: 12 }); // Eilat is one of the large cities (12 km)
    expect(r.rows[0].km).toBeGreaterThan(270);
  });

  it('a single store with a confident official label is never explained away by streets near its wrong position', () => {
    // "דימונה" placed in Tel Aviv on a street Tel Aviv has: the geocode is wrong, not the label
    const r = auditPositions([st('דימונה', 'דיזנגוף 100', TLV)]);
    expect(r.rows[0]).toMatchObject({ verdict: 'outlier', reference: 'דימונה' });
  });

  it('a label that is not a locality (a neighbourhood) is resolved by its streets to the locality around the stores', () => {
    const r = auditPositions([st('נווה עמל', '19 כצנלסון', at(HERZLIYA, -1)), st('נווה עמל', 'כצנלסון 40', at(HERZLIYA, -1.2))]);
    expect(r.counts).toMatchObject({ 'ok-context': 2, outlier: 0 });
    expect(r.contextLabels[0]).toMatchObject({ label: 'נווה עמל', reference: 'הרצליה' });
  });

  it('nothing known about a label: unverifiable, not ok and not an outlier; stores with no location are counted, not audited', () => {
    const r = auditPositions([st('מקום שאינו קיים', 'רחוב שאינו קיים 3', TLV), st('', '', null)]);
    expect(r.counts).toMatchObject({ unverifiable: 1, ok: 0, outlier: 0 });
    expect(r).toMatchObject({ total: 2, unlocated: 1 });
  });
});
