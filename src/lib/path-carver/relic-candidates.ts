import type { RelicTier } from "@/lib/assets/relic-tier-backgrounds";
import { computeReviewTagTotals } from "@/lib/path-carver/aggregate-tag-scalars";
import {
  computeDamageRelevance,
  filterTeamDataToRelevance,
  filterManifestationsToRelevance,
} from "@/lib/path-carver/damage-relevance";
import {
  createManifestationApplyContext,
  realmRequirementMet,
  type ManifestationApplyContext,
} from "@/lib/path-carver/manifestation-apply";
import {
  applyRelicCandidate,
  applyRelicTransition,
  nextRelicTransition,
  relicCandidateKey,
  relicVariantKey,
  sortRelicHoldings,
  type RelicCandidateRef,
  type RelicHolding,
} from "@/lib/path-carver/relic-holdings";
import {
  buildActiveRelicSetManifestations,
  buildRelicManifestations,
  getRelicTierVariant,
  groupRelicCandidatesByEffect,
  relicDamageStateKey,
  relicSetPointsForHoldings,
  type RelicCatalog,
  type RelicCatalogEntry,
  type RelicEffectGroups,
  type RelicValueInputs,
} from "@/lib/path-carver/relic-manifestations";
import { computeTotalDamage } from "@/lib/path-carver/total-damage";
import type { Manifestation, TeamData } from "@/lib/team-data/types";

/** A materialized eligible next-state candidate (includes catalog metadata). */
export type RelicCandidate = {
  entry: RelicCatalogEntry;
  relicId: number;
  tier: RelicTier;
  replacedTier: RelicTier | null;
  candidateKey: string;
  resultingHoldings: RelicHolding[];
};

export function candidateRefOf(candidate: RelicCandidateRef): RelicCandidateRef {
  return {
    relicId: candidate.relicId,
    tier: candidate.tier,
    replacedTier: candidate.replacedTier,
  };
}

export function buildRelicCandidate(
  entry: RelicCatalogEntry,
  holdings: readonly RelicHolding[],
  ref: RelicCandidateRef,
): RelicCandidate {
  return {
    entry,
    relicId: ref.relicId,
    tier: ref.tier,
    replacedTier: ref.replacedTier,
    candidateKey: relicCandidateKey(ref),
    resultingHoldings: applyRelicCandidate(holdings, ref),
  };
}

export type RelicRankingRow = {
  entry: RelicCatalogEntry;
  /** Candidate target tier (Silver while unowned, Gold while Silver is held). */
  tier: RelicTier;
  /** Held tier replaced by this candidate, or null for an add. */
  replacedTier: RelicTier | null;
  /** Tier-aware candidate identity (relic + target tier + replaced state). */
  candidateKey: string;
  total: number;
  /** Percent change vs the current baseline total. `null` when baseline is 0. */
  percentIncrease: number | null;
  /**
   * Number of candidates sharing this candidate's complete change (including
   * itself). `> 1` means the impact was computed once and shared. Undefined
   * treated as 1.
   */
  groupSize?: number;
  /**
   * `candidateKey` of the group representative whose total this row shares.
   * Equals the row's own `candidateKey` for ungrouped candidates.
   */
  representativeKey?: string;
};

export type RelicRankingResult = {
  /** Eligible next-state candidates for the current holdings. */
  eligible: RelicCandidate[];
  baselineTotal: number;
  ranked: RelicRankingRow[];
};

/** Cache of finalized Total Damage by tier-aware holdings key. */
export type RelicTotalCache = Map<string, number>;

/** Candidate totals for a shard of the sweep (worker-friendly, plain data). */
export type RelicCandidateTotalRow = RelicCandidateRef & {
  total: number;
};

/**
 * Damage-relevance prefilter.
 *
 * OFF by default. The reverse closure over `tag_default_interaction` is not yet a
 * safe superset of everything the engine reads: real-data parity
 * (`npm run smoke:damage-relevance-real`) showed a manifest's *presence* couples
 * tags outside the modifier→target graph (e.g. a `Defender.Shield.Fixed` base
 * changes `Attacker.Active Damage.Strike` through the owner/pool machinery).
 * Until the closure models those couplings and the real-data parity smoke
 * passes, keep this off. `damage-relevance.ts`, the generated
 * `tag.is_damage_relevant` mirror, its generator, and both smokes remain in place
 * so this can be turned on once proven.
 *
 * The Relic Picker still gets the main-thread unblock (Web Worker),
 * `totalsOnly`, and hoisted per-team setup.
 */
export const DAMAGE_RELEVANCE_FILTER_ENABLED = false;

export function relicValueInputsKey(inputs: RelicValueInputs): string {
  return `${inputs.accountLevel}:${inputs.ownedPosseCount}:${inputs.hsr ? 1 : 0}`;
}

function fnv1aHash(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Deterministic identity for the resolved catalog (entries + set definitions +
 * set rows). Cache keys include this so set membership or set-row edits can
 * never serve stale totals from a previous catalog.
 */
export function relicCatalogIdentity(catalog: RelicCatalog): string {
  const payload = JSON.stringify({
    entries: [...catalog.entries]
      .map((entry) => ({
        relicId: entry.relicId,
        name: entry.name,
        tier: entry.tier,
        requiredRealmId: entry.requiredRealmId,
        requiredRealmId2: entry.requiredRealmId2,
        isDamage: entry.isDamage,
        relicSetId: entry.relicSetId,
        variants: Object.entries(entry.variants)
          .filter(([, variant]) => variant != null)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([tier, variant]) => ({
            tier,
            manifestations: variant!.manifestations.map((row) => [
              row.id,
              row.tagId,
              row.triggerCondition,
              row.valueScalar,
              row.instanceCount ?? 1,
              row.kind,
              row.baseFormula,
              row.targetType,
              row.dependencyStat,
              row.isAccumulating,
              row.isPercent,
            ]),
          })),
      }))
      .sort((left, right) => left.relicId - right.relicId),
    sets: [...catalog.sets]
      .map((set) => ({
        setId: set.setId,
        name: set.name,
        isDamage: set.isDamage,
        requiredRealmId: set.requiredRealmId,
        requiredRealmId2: set.requiredRealmId2,
        bonuses: [...set.bonuses]
          .sort((left, right) => left.relicRequirement - right.relicRequirement)
          .map((bonus) => ({
            relicRequirement: bonus.relicRequirement,
            manifestations: bonus.manifestations.map((row) => [
              row.id,
              row.tagId,
              row.triggerCondition,
              row.valueScalar,
              row.instanceCount ?? 1,
              row.kind,
              row.baseFormula,
              row.targetType,
              row.dependencyStat,
              row.isAccumulating,
              row.isPercent,
            ]),
          })),
      }))
      .sort((left, right) => left.setId - right.setId),
  });
  return `${fnv1aHash(payload, 0x811c9dc5)}-${fnv1aHash(payload, 0x9e3779b9)}-${payload.length.toString(36)}`;
}

/** Total-cache / mirror-cache key prefix for a sweep (inputs + catalog). */
export function relicRankingOutputsKey(
  inputs: RelicValueInputs,
  catalog: RelicCatalog,
): string {
  return `${relicValueInputsKey(inputs)}|catalog:${relicCatalogIdentity(catalog)}`;
}

/**
 * Identity of the ranking state used for stale/current checks. In addition to
 * `relicDamageStateKey` it includes set points for every damage set, because
 * support relics change which breakpoint a future candidate would cross even
 * when the current baseline has the same active set effects.
 */
export function relicRankingStateKey(args: {
  catalog: RelicCatalog;
  holdings: readonly RelicHolding[];
  applyContext: ManifestationApplyContext;
  inputs: RelicValueInputs;
}): string {
  const { catalog, holdings, applyContext } = args;
  const points = relicSetPointsForHoldings(catalog, holdings, applyContext);
  const damageSetPoints = catalog.sets
    .filter((set) => set.isDamage)
    .map((set) => `${set.setId}:${points.get(set.setId) ?? 0}`)
    .sort()
    .join(",");
  return `${relicDamageStateKey(args)}|damageSetPoints:${damageSetPoints}`;
}

/** Sort ranked rows: percent desc, then name, then candidate key. Shared by worker + main thread. */
export function compareRelicRankingRows(
  a: RelicRankingRow,
  b: RelicRankingRow,
): number {
  const av = a.percentIncrease ?? -Infinity;
  const bv = b.percentIncrease ?? -Infinity;
  if (bv !== av) return bv - av;
  const byName = a.entry.name.localeCompare(b.entry.name);
  if (byName !== 0) return byName;
  return a.candidateKey.localeCompare(b.candidateKey);
}

export type RelicRankingContext = {
  teamData: TeamData;
  applyContext: ManifestationApplyContext;
};

/**
 * Per-team setup independent of the candidate under test. Safe to build once
 * per team and reuse across every sweep (the engine never mutates it).
 */
export function createRelicRankingContext(
  teamData: TeamData,
  damageDealerAwakenerIds: readonly number[],
): RelicRankingContext {
  return {
    teamData,
    applyContext: createManifestationApplyContext(
      teamData.awakeners,
      damageDealerAwakenerIds,
      new Map(),
      teamData.realms,
      teamData.manifestations,
    ),
  };
}

/**
 * Eligible next-state candidates: family-level damage/realm eligibility plus
 * the pure holdings transition (Gold family: unowned -> Silver, Silver -> Gold,
 * Gold -> finished; Cursed: unowned -> Cursed, Cursed -> finished).
 */
export function computeEligibleRelicCandidates(
  applyContext: ManifestationApplyContext,
  relicCatalog: readonly RelicCatalogEntry[],
  holdings: readonly RelicHolding[],
): RelicCandidate[] {
  const normalizedHoldings = sortRelicHoldings(holdings);
  const candidates: RelicCandidate[] = [];
  for (const entry of relicCatalog) {
    if (!entry.isDamage) continue;
    if (
      entry.requiredRealmId != null &&
      !realmRequirementMet(entry.requiredRealmId, applyContext)
    ) {
      continue;
    }
    if (
      entry.requiredRealmId2 != null &&
      !realmRequirementMet(entry.requiredRealmId2, applyContext)
    ) {
      continue;
    }
    const transition = nextRelicTransition(
      normalizedHoldings,
      entry.relicId,
      entry.tier,
    );
    if (!transition) continue;
    if (!getRelicTierVariant(entry, transition.toTier)) continue;
    if (
      transition.fromTier != null &&
      !getRelicTierVariant(entry, transition.fromTier)
    ) {
      continue;
    }
    const ref: RelicCandidateRef = {
      relicId: entry.relicId,
      tier: transition.toTier,
      replacedTier: transition.fromTier,
    };
    candidates.push({
      entry,
      relicId: entry.relicId,
      tier: ref.tier,
      replacedTier: ref.replacedTier,
      candidateKey: relicCandidateKey(ref),
      resultingHoldings: applyRelicTransition(normalizedHoldings, transition),
    });
  }
  return candidates;
}

function computeTotalForSelection(
  teamData: TeamData,
  applyContext: ManifestationApplyContext,
  manifestations: Manifestation[],
): number {
  const merged: TeamData = {
    ...teamData,
    manifestations: [...teamData.manifestations, ...manifestations],
  };
  const { totalsByTagId } = computeReviewTagTotals(merged, applyContext, {
    totalsOnly: true,
  });
  return computeTotalDamage(totalsByTagId, merged.tagsById).total;
}

function getCachedTotal(
  cache: RelicTotalCache | undefined,
  key: string,
  compute: () => number,
): number {
  if (cache) {
    const hit = cache.get(key);
    if (hit != null) return hit;
  }
  const value = compute();
  cache?.set(key, value);
  return value;
}

type RelicManifestationResolver = {
  manifestationsOf: (relicId: number, tier: RelicTier) => Manifestation[];
  manifestationsForHoldings: (
    holdings: readonly RelicHolding[],
  ) => Manifestation[];
  manifestationsForCandidateChange: (
    candidate: RelicCandidateRef,
    holdings: readonly RelicHolding[],
  ) => Manifestation[];
};

function createRelicManifestationResolver(
  catalog: RelicCatalog,
  applyContext: ManifestationApplyContext,
  inputs: RelicValueInputs,
): RelicManifestationResolver {
  const byRelicId = new Map(
    catalog.entries.map((entry) => [entry.relicId, entry]),
  );
  const relicCache = new Map<string, Manifestation[]>();
  const holdingsCache = new Map<string, Manifestation[]>();
  const manifestationsOf = (
    relicId: number,
    tier: RelicTier,
  ): Manifestation[] => {
    const key = relicVariantKey(relicId, tier);
    let rows = relicCache.get(key);
    if (rows == null) {
      const entry = byRelicId.get(relicId);
      rows = entry ? buildRelicManifestations(entry, tier, inputs) : [];
      relicCache.set(key, rows);
    }
    return rows;
  };
  const manifestationsForHoldings = (
    holdings: readonly RelicHolding[],
  ): Manifestation[] => {
    const key = relicDamageStateKey({
      catalog,
      holdings,
      applyContext,
      inputs,
    });
    let rows = holdingsCache.get(key);
    if (rows == null) {
      rows = [];
      for (const holding of sortRelicHoldings(holdings)) {
        // Non-damage relics are support/set-point-only: their own rows never
        // enter the damage calculation. Active damage-set rows still do.
        if (byRelicId.get(holding.relicId)?.isDamage !== true) continue;
        rows.push(...manifestationsOf(holding.relicId, holding.tier));
      }
      rows.push(
        ...buildActiveRelicSetManifestations(
          catalog,
          holdings,
          applyContext,
          inputs,
        ),
      );
      holdingsCache.set(key, rows);
    }
    return rows;
  };
  const manifestationsForCandidateChange = (
    candidate: RelicCandidateRef,
    holdings: readonly RelicHolding[],
  ): Manifestation[] => {
    const rows: Manifestation[] = [];
    if (byRelicId.get(candidate.relicId)?.isDamage === true) {
      if (candidate.replacedTier != null) {
        rows.push(
          ...manifestationsOf(candidate.relicId, candidate.replacedTier),
        );
      }
      rows.push(...manifestationsOf(candidate.relicId, candidate.tier));
    }
    // Include the resulting set effects so the (gated) relevance closure sees
    // tags unlocked or upgraded by this candidate. Baseline set rows are
    // already included via manifestationsForHoldings(holdings).
    rows.push(
      ...buildActiveRelicSetManifestations(
        catalog,
        applyRelicCandidate(holdings, candidate),
        applyContext,
        inputs,
      ),
    );
    return rows;
  };
  return {
    manifestationsOf,
    manifestationsForHoldings,
    manifestationsForCandidateChange,
  };
}

type PreparedRelicSweep = {
  eligible: RelicCandidateRef[];
  filteredTeamData: TeamData;
  relevantManifestationsForHoldings: (
    holdings: readonly RelicHolding[],
  ) => Manifestation[];
  outputsKey: string;
};

/**
 * Shared per-sweep setup: relevance closure over team + baseline holdings +
 * every eligible candidate's complete change, so the filtered tag/interaction
 * set is stable for the whole sweep. Disabled by default (see
 * DAMAGE_RELEVANCE_FILTER_ENABLED).
 */
function prepareRelicSweep(args: {
  teamData: TeamData;
  applyContext: ManifestationApplyContext;
  relicCatalog: RelicCatalog;
  eligibleCandidates: readonly RelicCandidateRef[];
  holdings: readonly RelicHolding[];
  inputs: RelicValueInputs;
}): PreparedRelicSweep {
  const {
    teamData,
    applyContext,
    relicCatalog,
    eligibleCandidates,
    holdings,
    inputs,
  } = args;
  const resolver = createRelicManifestationResolver(
    relicCatalog,
    applyContext,
    inputs,
  );

  const relevance = DAMAGE_RELEVANCE_FILTER_ENABLED
    ? computeDamageRelevance({
        tagsById: teamData.tagsById,
        defaultInteractions: teamData.defaultInteractions,
        manifestations: [
          ...teamData.manifestations,
          ...resolver.manifestationsForHoldings(holdings),
          ...eligibleCandidates.flatMap((candidate) =>
            resolver.manifestationsForCandidateChange(candidate, holdings),
          ),
        ],
      })
    : null;

  const filteredTeamData = relevance
    ? filterTeamDataToRelevance(teamData, relevance)
    : teamData;

  // A candidate whose complete change is outside the closure can contribute 0.
  const eligible =
    relevance == null
      ? [...eligibleCandidates]
      : eligibleCandidates.filter((candidate) =>
          resolver
            .manifestationsForCandidateChange(candidate, holdings)
            .some((m) => relevance.tagIds.has(m.tagId)),
        );

  const relevantManifestationsForHoldings = (
    currentHoldings: readonly RelicHolding[],
  ): Manifestation[] => {
    const rows = resolver.manifestationsForHoldings(currentHoldings);
    return relevance ? filterManifestationsToRelevance(rows, relevance) : rows;
  };

  return {
    eligible,
    filteredTeamData,
    relevantManifestationsForHoldings,
    outputsKey: relicRankingOutputsKey(inputs, relicCatalog),
  };
}

export type RelicCandidateStructure = {
  eligible: RelicCandidate[];
  groups: RelicEffectGroups;
};

/**
 * Candidate eligibility + effect grouping for a holdings state, without running
 * the engine. Used by manual mode to update the selectable relic list while
 * values stay frozen until Calculate.
 */
export function computeRelicCandidateStructure(args: {
  teamData: TeamData;
  damageDealerAwakenerIds: readonly number[];
  relicCatalog: RelicCatalog;
  holdings: readonly RelicHolding[];
  inputs: RelicValueInputs;
}): RelicCandidateStructure {
  const normalizedHoldings = sortRelicHoldings(args.holdings);
  const { applyContext } = createRelicRankingContext(
    args.teamData,
    args.damageDealerAwakenerIds,
  );
  let eligible = computeEligibleRelicCandidates(
    applyContext,
    args.relicCatalog.entries,
    normalizedHoldings,
  );
  if (DAMAGE_RELEVANCE_FILTER_ENABLED) {
    const sweep = prepareRelicSweep({
      teamData: args.teamData,
      applyContext,
      relicCatalog: args.relicCatalog,
      eligibleCandidates: eligible.map(candidateRefOf),
      holdings: normalizedHoldings,
      inputs: args.inputs,
    });
    const relevant = new Set(sweep.eligible.map(relicCandidateKey));
    eligible = eligible.filter((candidate) =>
      relevant.has(candidate.candidateKey),
    );
  }
  return {
    eligible,
    groups: groupRelicCandidatesByEffect(eligible, args.inputs, {
      catalog: args.relicCatalog,
      applyContext,
      holdings: normalizedHoldings,
    }),
  };
}

export type RelicCandidateTotalsArgs = {
  teamData: TeamData;
  applyContext: ManifestationApplyContext;
  relicCatalog: RelicCatalog;
  /** Precomputed eligible candidates for this holdings state (drives relevance). */
  eligibleCandidates: readonly RelicCandidateRef[];
  /** Current holdings (baseline). */
  holdings: readonly RelicHolding[];
  /** Candidates to evaluate in this shard. */
  candidates: readonly RelicCandidateRef[];
  inputs: RelicValueInputs;
  totalCache?: RelicTotalCache;
  includeBaseline: boolean;
};

export type RelicCandidateTotalsResult = {
  baselineTotal: number | null;
  eligible: RelicCandidateRef[];
  rows: RelicCandidateTotalRow[];
};

/**
 * Compute Total Damage for a subset of eligible candidate transitions (plus the
 * baseline when requested). Pure: identical inputs produce identical results, so
 * shards can run in parallel workers and be merged on the main thread.
 */
export function computeRelicCandidateTotals(
  args: RelicCandidateTotalsArgs,
): RelicCandidateTotalsResult {
  const {
    teamData,
    applyContext,
    relicCatalog,
    eligibleCandidates,
    holdings,
    candidates,
    inputs,
    totalCache,
    includeBaseline,
  } = args;
  const normalizedHoldings = sortRelicHoldings(holdings);

  const eligibleKeys = new Set(eligibleCandidates.map(relicCandidateKey));
  const sweep = prepareRelicSweep({
    teamData,
    applyContext,
    relicCatalog,
    eligibleCandidates,
    holdings: normalizedHoldings,
    inputs,
  });

  let baselineTotal: number | null = null;
  if (includeBaseline) {
    const key = `${sweep.outputsKey}|${relicDamageStateKey({
      catalog: relicCatalog,
      holdings: normalizedHoldings,
      applyContext,
      inputs,
    })}`;
    baselineTotal = getCachedTotal(totalCache, key, () =>
      computeTotalForSelection(
        sweep.filteredTeamData,
        applyContext,
        sweep.relevantManifestationsForHoldings(normalizedHoldings),
      ),
    );
  }

  // Only evaluate candidates that survived the relevance filter; a filtered-out
  // transition contributes nothing, matching the unfiltered sweep's eligible set.
  const relevantEligibleKeys = new Set(sweep.eligible.map(relicCandidateKey));
  const evaluated: RelicCandidateRef[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const key = relicCandidateKey(candidate);
    if (
      !eligibleKeys.has(key) ||
      !relevantEligibleKeys.has(key) ||
      seen.has(key)
    ) {
      continue;
    }
    seen.add(key);
    evaluated.push(candidate);
  }

  const rows: RelicCandidateTotalRow[] = evaluated.map((candidate) => {
    const resultingHoldings = applyRelicCandidate(normalizedHoldings, candidate);
    const key = `${sweep.outputsKey}|${relicDamageStateKey({
      catalog: relicCatalog,
      holdings: resultingHoldings,
      applyContext,
      inputs,
    })}`;
    const total = getCachedTotal(totalCache, key, () =>
      computeTotalForSelection(
        sweep.filteredTeamData,
        applyContext,
        sweep.relevantManifestationsForHoldings(resultingHoldings),
      ),
    );
    return { ...candidate, total };
  });

  return { baselineTotal, eligible: sweep.eligible, rows };
}

/**
 * Baseline total (with current holdings applied) plus each eligible next-state
 * candidate's resulting total. Candidate totals are "the team with this
 * candidate's state advanced" relative to the current baseline (so a Gold
 * upgrade replaces Silver and includes neither both nor an additive delta).
 *
 * `totalCache` is keyed by `outputsKey|damageStateKey`, so the candidate that
 * was just selected becomes the next baseline for free and support-relic picks
 * that do not change damage state reuse cached totals.
 */
export function computeRelicRanking(args: {
  teamData: TeamData;
  damageDealerAwakenerIds: readonly number[];
  relicCatalog: RelicCatalog;
  holdings: readonly RelicHolding[];
  inputs: RelicValueInputs;
  totalCache?: RelicTotalCache;
}): RelicRankingResult {
  const {
    teamData,
    damageDealerAwakenerIds,
    relicCatalog,
    holdings,
    inputs,
    totalCache,
  } = args;
  const normalizedHoldings = sortRelicHoldings(holdings);

  const { applyContext } = createRelicRankingContext(
    teamData,
    damageDealerAwakenerIds,
  );
  const eligibleAll = computeEligibleRelicCandidates(
    applyContext,
    relicCatalog.entries,
    normalizedHoldings,
  );

  // Candidates with identical complete changes (removed + added + set
  // threshold effects) share one engine run; the first catalog entry of each
  // group is evaluated.
  const groupingContext = {
    catalog: relicCatalog,
    applyContext,
    holdings: normalizedHoldings,
  };
  const groups = groupRelicCandidatesByEffect(
    eligibleAll,
    inputs,
    groupingContext,
  );

  // No damage dealer ⇒ nothing to calculate. Report a zero baseline and a list
  // of eligible candidates with blank impact rather than sweeping the engine.
  if (damageDealerAwakenerIds.length === 0) {
    return {
      eligible: eligibleAll,
      baselineTotal: 0,
      ranked: eligibleAll.map((candidate) => ({
        entry: candidate.entry,
        tier: candidate.tier,
        replacedTier: candidate.replacedTier,
        candidateKey: candidate.candidateKey,
        total: 0,
        percentIncrease: null,
        groupSize: groups.sizeOf.get(candidate.candidateKey),
        representativeKey:
          groups.representativeOf.get(candidate.candidateKey) ??
          candidate.candidateKey,
      })),
    };
  }

  const eligibleCandidates = eligibleAll.map(candidateRefOf);
  const candidateByKey = new Map(
    eligibleAll.map((candidate) => [candidate.candidateKey, candidate]),
  );
  const representativeCandidates: RelicCandidateRef[] = [];
  for (const representativeKey of groups.membersByRepresentative.keys()) {
    const candidate = candidateByKey.get(representativeKey);
    if (candidate) representativeCandidates.push(candidateRefOf(candidate));
  }

  const { baselineTotal, eligible, rows } = computeRelicCandidateTotals({
    teamData,
    applyContext,
    relicCatalog,
    eligibleCandidates,
    holdings: normalizedHoldings,
    candidates: representativeCandidates,
    inputs,
    totalCache,
    includeBaseline: true,
  });

  const baseline = baselineTotal ?? 0;
  const totalByCandidateKey = new Map(
    rows.map((row) => [relicCandidateKey(row), row.total]),
  );
  const representativeKeys = new Set(
    eligible.map((candidate) => relicCandidateKey(candidate)),
  );
  const eligibleCandidatesByKey = new Map(
    eligibleAll.map((candidate) => [candidate.candidateKey, candidate]),
  );
  const ranked: RelicRankingRow[] = [];
  for (const candidate of eligibleAll) {
    const representativeKey =
      groups.representativeOf.get(candidate.candidateKey) ??
      candidate.candidateKey;
    if (!representativeKeys.has(representativeKey)) continue;
    const total = totalByCandidateKey.get(representativeKey);
    if (total == null) continue;
    // Defensive: the representative must be in the eligible set this sweep saw.
    if (!eligibleCandidatesByKey.has(candidate.candidateKey)) continue;
    ranked.push({
      entry: candidate.entry,
      tier: candidate.tier,
      replacedTier: candidate.replacedTier,
      candidateKey: candidate.candidateKey,
      total,
      percentIncrease:
        baseline > 0 ? ((total - baseline) / baseline) * 100 : null,
      groupSize: groups.sizeOf.get(candidate.candidateKey),
      representativeKey,
    });
  }
  ranked.sort(compareRelicRankingRows);

  return { eligible: eligibleAll, baselineTotal: baseline, ranked };
}
