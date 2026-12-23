import type { RelicTier } from "@/lib/assets/relic-tier-backgrounds";
import {
  relicVariantKey,
  type RelicCandidateRef,
  type RelicHolding,
} from "@/lib/path-carver/relic-holdings";
import type { RelicCatalogEntry } from "@/lib/path-carver/relic-manifestations";

/** Latest known Total Damage % keyed by `(relicId, tier)`. */
export type KnownRelicPercents = Map<string, number>;

/** A candidate moved to the Negligible section (percent captured when classified). */
export type RelicNegligibleRow = {
  entry: RelicCatalogEntry;
  tier: RelicTier;
  replacedTier: RelicTier | null;
  percentIncrease: number;
};

export function isNegligibleRelicCandidate(
  candidate: Pick<RelicCandidateRef, "relicId" | "tier">,
  knownPercents: ReadonlyMap<string, number>,
  threshold: number,
): boolean {
  const percent = knownPercents.get(
    relicVariantKey(candidate.relicId, candidate.tier),
  );
  return percent != null && percent <= threshold;
}

/** Record the latest percent for every evaluated `(relicId, tier)` candidate. */
export function recordKnownRelicPercents(
  knownPercents: KnownRelicPercents,
  ranked: readonly {
    entry: RelicCatalogEntry;
    tier: RelicTier;
    percentIncrease: number | null;
  }[],
): void {
  for (const row of ranked) {
    if (row.percentIncrease != null) {
      knownPercents.set(
        relicVariantKey(row.entry.relicId, row.tier),
        row.percentIncrease,
      );
    }
  }
}

/** Eligible candidates whose known percent puts them at or below the threshold. */
export function deriveNegligibleRelicRows(
  eligible: readonly {
    entry: RelicCatalogEntry;
    relicId: number;
    tier: RelicTier;
    replacedTier: RelicTier | null;
  }[],
  knownPercents: ReadonlyMap<string, number>,
  threshold: number,
): RelicNegligibleRow[] {
  const rows: RelicNegligibleRow[] = [];
  for (const candidate of eligible) {
    const percent = knownPercents.get(
      relicVariantKey(candidate.relicId, candidate.tier),
    );
    if (percent != null && percent <= threshold) {
      rows.push({
        entry: candidate.entry,
        tier: candidate.tier,
        replacedTier: candidate.replacedTier,
        percentIncrease: percent,
      });
    }
  }
  return rows;
}

export function changedRelicIds(
  previousHoldings: readonly RelicHolding[],
  nextHoldings: readonly RelicHolding[],
): Set<number> {
  const previousById = new Map(
    previousHoldings.map((holding) => [holding.relicId, holding.tier]),
  );
  const nextById = new Map(
    nextHoldings.map((holding) => [holding.relicId, holding.tier]),
  );
  const changed = new Set<number>();
  for (const relicId of new Set([...previousById.keys(), ...nextById.keys()])) {
    if (previousById.get(relicId) !== nextById.get(relicId)) {
      changed.add(relicId);
    }
  }
  return changed;
}

/**
 * Clear known impacts for every tier of advancing/stepping-down relic families
 * so the new next state is always evaluated and classified normally.
 */
export function clearKnownRelicPercentsForRelics(
  knownPercents: KnownRelicPercents,
  relicIds: Iterable<number>,
): void {
  for (const relicId of relicIds) {
    knownPercents.delete(relicVariantKey(relicId, "Silver"));
    knownPercents.delete(relicVariantKey(relicId, "Gold"));
    knownPercents.delete(relicVariantKey(relicId, "Cursed"));
  }
}
