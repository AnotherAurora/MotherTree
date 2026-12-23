import type { RelicTier } from "@/lib/assets/relic-tier-backgrounds";
import { resolveRelicValueScalar } from "@/lib/path-carver/relic-research-curve";
import {
  getRelicTierVariant,
  type RelicCatalogEntry,
  type RelicValueInputs,
} from "@/lib/path-carver/relic-manifestations";

export type RelicTooltipRow = {
  /** Total absolute scalar the engine applies (per-trigger × instanceCount). */
  value: number;
  /** Per-trigger scalar (computed rows only). */
  perTrigger: number;
  /** Max trigger count for the row (`relic_tag_manifestation.instance_count`). */
  instanceCount: number;
  tagName: string;
  /** Stored scalar is a fraction displayed as percent points (×100 + `%`). */
  isPercent: boolean;
};

/**
 * Resolve a relic's manifestation rows to the exact scalars the engine applies
 * (same `resolveRelicValueScalar` call as `buildRelicManifestations`, which then
 * folds the row's `instance_count` into the manifestation scalar), for the Relic
 * Picker tooltip. Pure and O(rows); independent of the ranking sweep.
 */
export function resolveRelicTooltipRows(
  entry: RelicCatalogEntry,
  tier: RelicTier,
  inputs: RelicValueInputs,
): RelicTooltipRow[] {
  const variant = getRelicTierVariant(entry, tier);
  if (!variant) return [];
  return variant.manifestations.map((row) => {
    const perTrigger = resolveRelicValueScalar({
      kind: row.kind,
      baseFormula: row.baseFormula,
      valueScalar: row.valueScalar,
      accountLevel: inputs.accountLevel,
      ownedPosseCount: inputs.ownedPosseCount,
      hsr: inputs.hsr,
    });
    const instanceCount = row.instanceCount ?? 1;
    return {
      perTrigger,
      instanceCount,
      value: perTrigger * instanceCount,
      tagName: row.tagName,
      isPercent: row.isPercent,
    };
  });
}
