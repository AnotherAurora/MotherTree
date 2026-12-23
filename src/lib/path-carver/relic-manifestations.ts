import type { RelicTier } from "@/lib/assets/relic-tier-backgrounds";
import {
  resolveRelicValueScalar,
  type RelicArgKind,
  type RelicBaseFormula,
} from "@/lib/path-carver/relic-research-curve";
import {
  DEFAULT_COPY_INSTANCE_FIELDS,
  NON_REALM_MANIFESTATION_FIELDS,
  type AllStats,
  type Manifestation,
  type Tag,
  type TargetType,
} from "@/lib/team-data/types";

/** One `relic_tag_manifestation` row reduced to the fields the engine needs. */
export type RelicRtmRow = {
  /** `relic_tag_manifestation.id`. */
  id: number;
  tagId: number;
  tagName: string;
  triggerCondition: number | null;
  valueScalar: number | null;
  /**
   * Max trigger count for this row (`relic_tag_manifestation.instance_count`).
   * Multiplied into the resolved per-trigger scalar by
   * `buildRelicManifestations`; `Manifestation.instanceCount` stays 1. Defaults
   * to 1.
   */
  instanceCount?: number;
  kind: RelicArgKind;
  baseFormula: RelicBaseFormula | null;
  targetType: TargetType | null;
  dependencyStat: AllStats | null;
  isAccumulating: boolean;
  /**
   * Row value is a percent (tag `is_percent`, or a `enemy_max_hp` dependency).
   * Display-only: the engine consumes the raw scalar unchanged.
   */
  isPercent: boolean;
};

/** One tier variant owned by a relic family. */
export type RelicTierVariant = {
  tier: RelicTier;
  manifestations: RelicRtmRow[];
};

/** One relic family with its tier variants, resolved from the public catalog. */
export type RelicCatalogEntry = {
  relicId: number;
  name: string;
  /** Family classification: `Gold` (Silver + Gold) or `Cursed`. */
  tier: string;
  requiredRealmId: number | null;
  requiredRealmId2: number | null;
  isDamage: boolean;
  variants: Partial<Record<RelicTier, RelicTierVariant>>;
};

export type RelicValueInputs = {
  accountLevel: number;
  ownedPosseCount: number;
  /** Doubles the resolved value of `computed` relic rows; `fixed` rows are unaffected. */
  hsr: boolean;
};

export function getRelicTierVariant(
  entry: RelicCatalogEntry,
  tier: RelicTier,
): RelicTierVariant | undefined {
  return entry.variants[tier];
}

export const RELIC_TIER_DISPLAY_ORDER: readonly RelicTier[] = [
  "Silver",
  "Gold",
  "Cursed",
];

/**
 * Relic rows are absolute providers: the engine marks `sourceKind: "relic"`
 * interaction-immune, so a relic's value affects other tags but is never
 * amplified by awakener/gear tags. `requiredRealmId` / `requiredRealmId2` carry
 * the relic-wide realm gate(s) onto every row so `isManifestationApplied`
 * filters as a unit.
 *
 * `instance_count` is folded into `valueScalar` here rather than carried on
 * `Manifestation.instanceCount`. The interaction pass seeds a modifier's value
 * from the manifestation scalar alone (`effectiveManifestationScalar`), so an
 * `instanceCount > 1` would only scale the post-pass contribution and the relic
 * would under-contribute whenever it amplifies another tag. Folding restores the
 * total the engine saw before the per-trigger split while keeping the
 * integer-per-trigger ceil.
 */
export function buildRelicManifestations(
  entry: RelicCatalogEntry,
  tier: RelicTier,
  inputs: RelicValueInputs,
): Manifestation[] {
  const variant = getRelicTierVariant(entry, tier);
  if (!variant) return [];
  const rows: Manifestation[] = [];
  for (const row of variant.manifestations) {
    const perTrigger = resolveRelicValueScalar({
      kind: row.kind,
      baseFormula: row.baseFormula,
      valueScalar: row.valueScalar,
      accountLevel: inputs.accountLevel,
      ownedPosseCount: inputs.ownedPosseCount,
      hsr: inputs.hsr,
    });
    const instanceCount = row.instanceCount ?? 1;
    rows.push({
      id: row.id,
      sourceKind: "relic",
      awakenerId: null,
      slotIndex: null,
      sourceName: entry.name,
      tagId: row.tagId,
      tagName: row.tagName,
      triggerCondition: row.triggerCondition,
      valueScalar: perTrigger * instanceCount,
      ...DEFAULT_COPY_INSTANCE_FIELDS,
      instanceCount: 1,
      dependencyStat: row.dependencyStat,
      sourceType: null,
      targetType: row.targetType,
      buffTargetTypeRestriction: null,
      metadata: null,
      isAccumulating: row.isAccumulating,
      requiredEnlightenment: null,
      requiredAwakenerId: null,
      requiredAwakenerName: null,
      requiredRealm: null,
      requiredRealm2: null,
      requiredRealmId: entry.requiredRealmId,
      requiredRealmId2: entry.requiredRealmId2,
      replacesManifestationId: null,
      interactionOverrides: [],
      isBaseStatTransfer: false,
      isCreatedBase: false,
      ...NON_REALM_MANIFESTATION_FIELDS,
    });
  }
  return rows;
}

/**
 * Opaque key for the effect a single tier applies for a given input set. Two
 * variants with the same signature resolve to identical engine manifestations.
 *
 * Derived from the *resolved* manifestations to stay in lockstep with the
 * engine; display/identity fields (`id`, names) and the already-satisfied
 * `requiredRealmId` gate are intentionally excluded.
 */
export function relicEffectSignature(
  entry: RelicCatalogEntry,
  tier: RelicTier,
  inputs: RelicValueInputs,
): string {
  const parts = buildRelicManifestations(entry, tier, inputs).map((m) =>
    [
      m.tagId,
      m.triggerCondition ?? "",
      m.valueScalar ?? "",
      m.dependencyStat ?? "",
      m.targetType ?? "",
      m.isAccumulating ? 1 : 0,
    ].join("\u0001"),
  );
  parts.sort();
  return parts.join("\u0002");
}

/**
 * Signature of a candidate's complete change: manifestations removed (when
 * replacing a held tier) plus manifestations added. Unrelated upgrades that add
 * the same Gold rows are NOT grouped unless they also remove the same rows.
 */
export function relicCandidateChangeSignature(
  candidate: {
    entry: RelicCatalogEntry;
    tier: RelicTier;
    replacedTier: RelicTier | null;
  },
  inputs: RelicValueInputs,
): string {
  const removed =
    candidate.replacedTier != null
      ? relicEffectSignature(candidate.entry, candidate.replacedTier, inputs)
      : "";
  const added = relicEffectSignature(candidate.entry, candidate.tier, inputs);
  return `${removed}\u0003${added}`;
}

export type RelicEffectGroups = {
  /** member candidateKey → representative candidateKey (first in catalog order). */
  representativeOf: Map<string, string>;
  /** representative candidateKey → member candidateKeys (catalog order). */
  membersByRepresentative: Map<string, string[]>;
  /** member candidateKey → number of candidates sharing its complete change. */
  sizeOf: Map<string, number>;
};

/**
 * Group candidates whose complete change (removed + added manifestations) is
 * identical. Only the first candidate becomes the representative; the engine
 * total is shared with members of that complete change.
 */
export function groupRelicCandidatesByEffect(
  candidates: readonly {
    entry: RelicCatalogEntry;
    tier: RelicTier;
    replacedTier: RelicTier | null;
    candidateKey: string;
  }[],
  inputs: RelicValueInputs,
): RelicEffectGroups {
  const representativeOf = new Map<string, string>();
  const membersByRepresentative = new Map<string, string[]>();
  const sizeOf = new Map<string, number>();
  const representativeBySignature = new Map<string, string>();

  for (const candidate of candidates) {
    const signature = relicCandidateChangeSignature(candidate, inputs);
    let representativeKey = representativeBySignature.get(signature);
    if (representativeKey == null) {
      representativeKey = candidate.candidateKey;
      representativeBySignature.set(signature, representativeKey);
      membersByRepresentative.set(representativeKey, []);
    }
    membersByRepresentative.get(representativeKey)!.push(candidate.candidateKey);
    representativeOf.set(candidate.candidateKey, representativeKey);
  }
  for (const members of membersByRepresentative.values()) {
    for (const memberKey of members) sizeOf.set(memberKey, members.length);
  }

  return { representativeOf, membersByRepresentative, sizeOf };
}

/**
 * Ensure every tag referenced by the relic catalog exists in `tagsById`.
 * Public `tag` reads normally cover these; stubs guard against a missing row.
 */
export function ensureRelicTags(
  tagsById: Record<number, Tag>,
  entries: Iterable<RelicCatalogEntry>,
): void {
  for (const entry of entries) {
    for (const tier of RELIC_TIER_DISPLAY_ORDER) {
      const variant = entry.variants[tier];
      if (!variant) continue;
      for (const row of variant.manifestations) {
        if (tagsById[row.tagId] == null) {
          tagsById[row.tagId] = {
            id: row.tagId,
            tagName: row.tagName || `Missing.Tag.${row.tagId}`,
            layer: null,
            isPercent: false,
            isAdditive: true,
          };
        }
      }
    }
  }
}

/** Group flat tiered relic manifestation rows into complete family variants. */
export function groupRelicManifestations(
  entries: readonly {
    relicId: number;
    name: string;
    tier: string;
    requiredRealmId: number | null;
    requiredRealmId2: number | null;
    isDamage: boolean;
  }[],
  rows: readonly (RelicRtmRow & {
    relicId: number;
    tier: RelicTier;
    isIgnored?: boolean;
  })[],
): RelicCatalogEntry[] {
  const rowsByRelicId = new Map<number, Map<RelicTier, RelicRtmRow[]>>();
  for (const row of rows) {
    const { relicId, tier, isIgnored, ...rtmRow } = row;
    let byTier = rowsByRelicId.get(relicId);
    if (!byTier) {
      byTier = new Map();
      rowsByRelicId.set(relicId, byTier);
    }
    let list = byTier.get(tier);
    if (!list) {
      list = [];
      byTier.set(tier, list);
    }
    // A tier with only ignored rows still exists as a variant (it simply
    // resolves to zero manifestations), matching the pre-tier behavior.
    if (!isIgnored) list.push(rtmRow);
  }

  const result: RelicCatalogEntry[] = [];
  for (const entry of entries) {
    const byTier = rowsByRelicId.get(entry.relicId);
    if (entry.tier === "Gold") {
      if (!byTier?.has("Silver") || !byTier.has("Gold")) continue;
      result.push({
        ...entry,
        variants: {
          Silver: {
            tier: "Silver",
            manifestations: byTier.get("Silver") ?? [],
          },
          Gold: {
            tier: "Gold",
            manifestations: byTier.get("Gold") ?? [],
          },
        },
      });
      continue;
    }
    if (entry.tier === "Cursed") {
      if (!byTier?.has("Cursed")) continue;
      result.push({
        ...entry,
        variants: {
          Cursed: {
            tier: "Cursed",
            manifestations: byTier.get("Cursed") ?? [],
          },
        },
      });
    }
  }
  return result;
}
