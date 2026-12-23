import type { RelicTier } from "@/lib/assets/relic-tier-backgrounds";

/** One owned relic family at a specific tier. */
export type RelicHolding = {
  relicId: number;
  tier: RelicTier;
};

/** One candidate state transition: target tier and the tier it replaces (if any). */
export type RelicCandidateRef = {
  relicId: number;
  tier: RelicTier;
  replacedTier: RelicTier | null;
};

const TIER_ORDER: Record<RelicTier, number> = {
  Silver: 0,
  Gold: 1,
  Cursed: 2,
};

/** Relic Set points contributed by a held tier (Silver 1, Gold 2, Cursed 2). */
const TIER_SET_POINTS: Record<RelicTier, number> = {
  Silver: 1,
  Gold: 2,
  Cursed: 2,
};

export function relicTierPoints(tier: RelicTier): number {
  return TIER_SET_POINTS[tier];
}

export function isRelicTier(value: unknown): value is RelicTier {
  return value === "Silver" || value === "Gold" || value === "Cursed";
}

/** Order-independent, tier-aware identity for a catalog variant lookup. */
export function relicVariantKey(relicId: number, tier: RelicTier): string {
  return `${relicId}:${tier}`;
}

/** Order-independent candidate identity: relic + target tier + replaced state. */
export function relicCandidateKey(ref: RelicCandidateRef): string {
  return `${ref.relicId}:${ref.replacedTier ?? "none"}>${ref.tier}`;
}

export function sortRelicHoldings(
  holdings: readonly RelicHolding[],
): RelicHolding[] {
  return [...holdings].sort((left, right) => {
    if (left.relicId !== right.relicId) return left.relicId - right.relicId;
    return TIER_ORDER[left.tier] - TIER_ORDER[right.tier];
  });
}

/** Order-independent key for a set of holdings (includes every tier). */
export function relicHoldingsKey(holdings: readonly RelicHolding[]): string {
  return sortRelicHoldings(holdings)
    .map((holding) => relicVariantKey(holding.relicId, holding.tier))
    .join(",");
}

export function holdingTierOf(
  holdings: readonly RelicHolding[],
  relicId: number,
): RelicTier | null {
  const holding = holdings.find((entry) => entry.relicId === relicId);
  return holding?.tier ?? null;
}

/** Enforce family tier invariants: Gold families allow Silver/Gold; Cursed only Cursed. */
export function canHoldRelicTier(familyTier: string, tier: RelicTier): boolean {
  if (familyTier === "Cursed") return tier === "Cursed";
  if (familyTier === "Gold") return tier === "Silver" || tier === "Gold";
  return false;
}

/** Next available state for a family (or null when it is finished/irrelevant). */
export function nextRelicTier(
  familyTier: string,
  heldTier: RelicTier | null,
): RelicTier | null {
  if (familyTier === "Cursed") {
    return heldTier == null ? "Cursed" : null;
  }
  if (familyTier === "Gold") {
    if (heldTier == null) return "Silver";
    if (heldTier === "Silver") return "Gold";
    return null;
  }
  return null;
}

export type RelicStateTransition = {
  relicId: number;
  fromTier: RelicTier | null;
  toTier: RelicTier;
};

export function nextRelicTransition(
  holdings: readonly RelicHolding[],
  relicId: number,
  familyTier: string,
): RelicStateTransition | null {
  const fromTier = holdingTierOf(holdings, relicId);
  if (fromTier != null && !canHoldRelicTier(familyTier, fromTier)) {
    return null;
  }
  const toTier = nextRelicTier(familyTier, fromTier);
  if (toTier == null) return null;
  return { relicId, fromTier, toTier };
}

export function applyRelicTransition(
  holdings: readonly RelicHolding[],
  transition: Pick<RelicStateTransition, "relicId" | "toTier">,
): RelicHolding[] {
  const withoutRelic = holdings.filter(
    (holding) => holding.relicId !== transition.relicId,
  );
  return sortRelicHoldings([
    ...withoutRelic,
    { relicId: transition.relicId, tier: transition.toTier },
  ]);
}

/**
 * Select the next tier for a family. When `expectedTier` is supplied, a stale
 * card/transition that no longer matches the family's true next state is a no-op
 * (e.g. selecting Gold directly from the unowned state).
 */
export function advanceRelicHolding(
  holdings: readonly RelicHolding[],
  relicId: number,
  familyTier: string,
  expectedTier?: RelicTier,
): RelicHolding[] {
  const transition = nextRelicTransition(holdings, relicId, familyTier);
  if (transition == null) return [...holdings];
  if (expectedTier != null && transition.toTier !== expectedTier) {
    return [...holdings];
  }
  return applyRelicTransition(holdings, transition);
}

/** Deselecting steps down: Gold -> Silver, Silver -> removed, Cursed -> removed. */
export function deselectRelicHolding(
  holdings: readonly RelicHolding[],
  relicId: number,
): RelicHolding[] {
  const heldTier = holdingTierOf(holdings, relicId);
  if (heldTier == null) return [...holdings];
  if (heldTier === "Gold") {
    return sortRelicHoldings(
      holdings.map((holding) =>
        holding.relicId === relicId
          ? { ...holding, tier: "Silver" as const }
          : holding,
      ),
    );
  }
  return holdings.filter((holding) => holding.relicId !== relicId);
}

/** Holdings after applying a candidate transition (never holds both Silver and Gold). */
export function applyRelicCandidate(
  holdings: readonly RelicHolding[],
  candidate: Pick<RelicCandidateRef, "relicId" | "tier">,
): RelicHolding[] {
  return applyRelicTransition(holdings, {
    relicId: candidate.relicId,
    toTier: candidate.tier,
  });
}

export type RelicHoldingCatalogEntry = {
  relicId: number;
  tier: string;
  variants: Partial<Record<RelicTier, unknown>>;
};

/** Drop holdings that are invalid for the current catalog/family tier. */
export function sanitizeRelicHoldings(
  holdings: readonly RelicHolding[],
  catalog: readonly RelicHoldingCatalogEntry[],
): RelicHolding[] {
  const byRelicId = new Map(catalog.map((entry) => [entry.relicId, entry]));
  const seen = new Set<number>();
  const valid: RelicHolding[] = [];
  for (const holding of sortRelicHoldings(holdings)) {
    if (seen.has(holding.relicId)) continue;
    const entry = byRelicId.get(holding.relicId);
    if (!entry) continue;
    if (!canHoldRelicTier(entry.tier, holding.tier)) continue;
    if (entry.variants[holding.tier] == null) continue;
    seen.add(holding.relicId);
    valid.push(holding);
  }
  return valid;
}
