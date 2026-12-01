import type { ScoringConfig } from './types';

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * score = finalTotal + roundTripKm × costPerKm × effectiveWeight + reliabilityPenalty   (lower = better)
 *  roundTripKm     = oneWayKm × circuityFactor × tripMultiplier (2 = home→store→home)
 *  effectiveWeight = userWeight(0..1) × distanceWeightMax
 */
export function scoreStore(
  input: { finalTotal: number; distanceKm: number; reliabilityPenalty?: number; userDistanceWeight: number },
  cfg: ScoringConfig,
) {
  const roundTripKm = input.distanceKm * cfg.circuityFactor * cfg.tripMultiplier;
  const effectiveDistanceWeight = input.userDistanceWeight * cfg.distanceWeightMax;
  const distanceCost = roundTripKm * cfg.costPerKm * effectiveDistanceWeight;
  const reliability = input.reliabilityPenalty ?? 0;
  const score = input.finalTotal + distanceCost + reliability;
  return {
    score: r2(score),
    breakdown: {
      finalTotal: r2(input.finalTotal),
      distanceCost: r2(distanceCost),
      reliabilityPenalty: r2(reliability),
      roundTripKm: r2(roundTripKm),
      costPerKm: cfg.costPerKm,
      effectiveDistanceWeight: r2(effectiveDistanceWeight),
    },
  };
}
