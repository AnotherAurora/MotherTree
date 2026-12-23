import type { RelicTier } from "@/lib/assets/relic-tier-backgrounds";
import {
  realmRequirementMet,
  type ManifestationApplyContext,
} from "@/lib/path-carver/manifestation-apply";
import {
  applyRelicCandidate,
  relicTierPoints,
  sortRelicHoldings,
  type RelicHolding,
} from "@/lib/path-carver/relic-holdings";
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
  /** `relic_tag_manifestation.id` / `relic_set_tag_manifestation.id`. */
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
  metadata?: string | null;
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
  /** Relic Set membership (latest SKeyDB `setMemberships`). */
  relicSetId: number | null;
  variants: Partial<Record<RelicTier, RelicTierVariant>>;
};

/** One breakpoint bonus owned by a Relic Set (e.g. 3 or 6 points). */
export type RelicSetBonus = {
  relicRequirement: number;
  manifestations: RelicRtmRow[];
};

/** One relic set with its gating and breakpoint rows. */
export type RelicSetDefinition = {
  setId: number;
  name: string;
  isDamage: boolean;
  requiredRealmId: number | null;
  requiredRealmId2: number | null;
  bonuses: RelicSetBonus[];
};

/** Extended public relic catalog: families + Relic Set definitions. */
export type RelicCatalog = {
  entries: RelicCatalogEntry[];
  sets: RelicSetDefinition[];
};

export type RelicValueInputs = {
  accountLevel: number;
  ownedPosseCount: number;
  /** Doubles the resolved value of `computed` relic rows; `fixed` rows are unaffected. */
  hsr: boolean;
};

/**
 * Set-row manifestation ids live in a positive band well above DB row ids so
 * they never collide with `relic_tag_manifestation.id` or the negative
 * synthetic-id bands used by the engine.
 */
export const RELIC_SET_MANIFESTATION_ID_OFFSET = 9_000_000;

export function relicSetManifestationId(rowId: number): number {
  return RELIC_SET_MANIFESTATION_ID_OFFSET + rowId;
}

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
  return variant.manifestations.map((row) =>
    buildRelicManifestationRow(row, {
      id: row.id,
      name: entry.name,
      requiredRealmId: entry.requiredRealmId,
      requiredRealmId2: entry.requiredRealmId2,
      inputs,
    }),
  );
}

function buildRelicManifestationRow(
  row: RelicRtmRow,
  options: {
    id: number;
    name: string;
    requiredRealmId: number | null;
    requiredRealmId2: number | null;
    inputs: RelicValueInputs;
  },
): Manifestation {
  const perTrigger = resolveRelicValueScalar({
    kind: row.kind,
    baseFormula: row.baseFormula,
    valueScalar: row.valueScalar,
    accountLevel: options.inputs.accountLevel,
    ownedPosseCount: options.inputs.ownedPosseCount,
    hsr: options.inputs.hsr,
  });
  const instanceCount = row.instanceCount ?? 1;
  return {
    id: options.id,
    sourceKind: "relic",
    awakenerId: null,
    slotIndex: null,
    sourceName: options.name,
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
    metadata: row.metadata ?? null,
    isAccumulating: row.isAccumulating,
    requiredEnlightenment: null,
    requiredAwakenerId: null,
    requiredAwakenerName: null,
    requiredRealm: null,
    requiredRealm2: null,
    requiredRealmId: options.requiredRealmId,
    requiredRealmId2: options.requiredRealmId2,
    replacesManifestationId: null,
    interactionOverrides: [],
    isBaseStatTransfer: false,
    isCreatedBase: false,
    ...NON_REALM_MANIFESTATION_FIELDS,
  };
}

export function relicRealmGateMet(
  entry: Pick<RelicCatalogEntry, "requiredRealmId" | "requiredRealmId2">,
  applyContext: ManifestationApplyContext,
): boolean {
  if (
    entry.requiredRealmId != null &&
    !realmRequirementMet(entry.requiredRealmId, applyContext)
  ) {
    return false;
  }
  if (
    entry.requiredRealmId2 != null &&
    !realmRequirementMet(entry.requiredRealmId2, applyContext)
  ) {
    return false;
  }
  return true;
}

export function relicSetRealmGateMet(
  set: Pick<RelicSetDefinition, "requiredRealmId" | "requiredRealmId2">,
  applyContext: ManifestationApplyContext,
): boolean {
  if (
    set.requiredRealmId != null &&
    !realmRequirementMet(set.requiredRealmId, applyContext)
  ) {
    return false;
  }
  if (
    set.requiredRealmId2 != null &&
    !realmRequirementMet(set.requiredRealmId2, applyContext)
  ) {
    return false;
  }
  return true;
}

/**
 * Set points contributed by held relics: each held relic valid under its own
 * realm gate adds Silver=1, Gold=2, Cursed=2 to its catalog set membership.
 */
export function relicSetPointsForHoldings(
  catalog: Pick<RelicCatalog, "entries">,
  holdings: readonly RelicHolding[],
  applyContext: ManifestationApplyContext,
): Map<number, number> {
  const entriesById = new Map(
    catalog.entries.map((entry) => [entry.relicId, entry]),
  );
  const points = new Map<number, number>();
  for (const holding of sortRelicHoldings(holdings)) {
    const entry = entriesById.get(holding.relicId);
    if (entry == null || entry.relicSetId == null) continue;
    if (!relicRealmGateMet(entry, applyContext)) continue;
    points.set(
      entry.relicSetId,
      (points.get(entry.relicSetId) ?? 0) + relicTierPoints(holding.tier),
    );
  }
  return points;
}

/**
 * Pick the exact highest reached requirement <= points. This deliberately does
 * not merge or fall back: once 6 is reached its rows replace the 3-point rows
 * (even if the 6-point bonus has no representable rows yet).
 */
export function selectRelicSetBonus(
  set: RelicSetDefinition,
  points: number,
): RelicSetBonus | null {
  let selected: RelicSetBonus | null = null;
  for (const bonus of set.bonuses) {
    if (bonus.relicRequirement > points) continue;
    if (
      selected == null ||
      bonus.relicRequirement > selected.relicRequirement
    ) {
      selected = bonus;
    }
  }
  return selected;
}

export function buildRelicSetBonusManifestations(
  set: RelicSetDefinition,
  bonus: RelicSetBonus,
  inputs: RelicValueInputs,
): Manifestation[] {
  return bonus.manifestations.map((row) =>
    buildRelicManifestationRow(row, {
      id: relicSetManifestationId(row.id),
      name: set.name,
      requiredRealmId: set.requiredRealmId,
      requiredRealmId2: set.requiredRealmId2,
      inputs,
    }),
  );
}

export function isRelicSetEffectEnabled(
  set: Pick<RelicSetDefinition, "isDamage" | "requiredRealmId" | "requiredRealmId2">,
  applyContext: ManifestationApplyContext,
): boolean {
  return set.isDamage && relicSetRealmGateMet(set, applyContext);
}

/** Active set effect rows for the held relics (3-point replaced by 6-point). */
export function buildActiveRelicSetManifestations(
  catalog: RelicCatalog,
  holdings: readonly RelicHolding[],
  applyContext: ManifestationApplyContext,
  inputs: RelicValueInputs,
): Manifestation[] {
  const points = relicSetPointsForHoldings(catalog, holdings, applyContext);
  const rows: Manifestation[] = [];
  for (const set of catalog.sets) {
    if (!isRelicSetEffectEnabled(set, applyContext)) continue;
    const setPoints = points.get(set.setId) ?? 0;
    const bonus = selectRelicSetBonus(set, setPoints);
    if (bonus == null) continue;
    rows.push(...buildRelicSetBonusManifestations(set, bonus, inputs));
  }
  return rows;
}

export const RELIC_SET_BREAKPOINTS = [3, 6] as const;

export type RelicSetSummary = {
  setId: number;
  name: string;
  points: number;
  /** Highest reached breakpoint (3 or 6), or null below 3 points. */
  activeBreakpoint: 3 | 6 | null;
  /** Next unreached breakpoint, or null once 6 is active. */
  nextBreakpoint: 3 | 6 | null;
  /** False when `is_damage = false` or the set's realm gate is not met. */
  effectEnabled: boolean;
};

/** Active/near-active set summary for the picker UI (points > 0 only). */
export function relicSetSummaries(
  catalog: Pick<RelicCatalog, "entries" | "sets">,
  holdings: readonly RelicHolding[],
  applyContext: ManifestationApplyContext,
): RelicSetSummary[] {
  const pointsBySet = relicSetPointsForHoldings(
    catalog,
    holdings,
    applyContext,
  );
  const summaries: RelicSetSummary[] = [];
  for (const set of catalog.sets) {
    const points = pointsBySet.get(set.setId) ?? 0;
    if (points <= 0) continue;
    const activeBreakpoint: 3 | 6 | null =
      points >= 6 ? 6 : points >= 3 ? 3 : null;
    const nextBreakpoint: 3 | 6 | null =
      points < 3 ? 3 : points < 6 ? 6 : null;
    summaries.push({
      setId: set.setId,
      name: set.name,
      points,
      activeBreakpoint,
      nextBreakpoint,
      effectEnabled: isRelicSetEffectEnabled(set, applyContext),
    });
  }
  const rank = (summary: RelicSetSummary): number =>
    summary.activeBreakpoint === 6
      ? 2
      : summary.activeBreakpoint === 3
        ? 1
        : 0;
  summaries.sort((a, b) => {
    const byRank = rank(b) - rank(a);
    if (byRank !== 0) return byRank;
    if (b.points !== a.points) return b.points - a.points;
    return a.name.localeCompare(b.name);
  });
  return summaries;
}

export type RelicSetCardRelic = {
  entry: RelicCatalogEntry;
  /** Relic's own `required_realm1/2` gate. */
  realmGateMet: boolean;
  /** Selected tier (even if realm locked; displayed locked). */
  heldTier: RelicTier | null;
};

export type RelicSetCard = {
  setId: number;
  name: string;
  isDamage: boolean;
  /** `set.isDamage && set realm gate met` (effects applied in calculation). */
  effectEnabled: boolean;
  /** Set points contributed by held relics passing their own realm gates. */
  points: number;
  activeBreakpoint: 3 | 6 | null;
  nextBreakpoint: 3 | 6 | null;
  /** Held families that pass their own realm gate (sort tie-break). */
  heldRelicCount: number;
  /** Every catalog family in the set (damage + support), held first. */
  relics: RelicSetCardRelic[];
};

export type RelicSetCardsResult = {
  cards: RelicSetCard[];
  /** Sets hidden because their set-level realm gate is unmet. */
  hiddenSetCount: number;
  /** Names of the hidden sets (for the sidebar footer title). */
  hiddenSetNames: string[];
};

/**
 * Sidebar view model: all realm-available Relic Sets for the current team,
 * sorted by points toward 6 → held relic count → name. Non-damage sets stay
 * visible with `effectEnabled = false`; their relics remain selectable for set
 * points. Relics failing their own realm gate stay listed as locked.
 */
export function buildRelicSetCards(args: {
  catalog: Pick<RelicCatalog, "entries" | "sets">;
  holdings: readonly RelicHolding[];
  applyContext: ManifestationApplyContext;
}): RelicSetCardsResult {
  const { catalog, holdings, applyContext } = args;
  const pointsBySet = relicSetPointsForHoldings(
    catalog,
    holdings,
    applyContext,
  );

  const heldTierByRelicId = new Map<number, RelicTier>();
  for (const holding of sortRelicHoldings(holdings)) {
    heldTierByRelicId.set(holding.relicId, holding.tier);
  }

  const entriesBySetId = new Map<number, RelicCatalogEntry[]>();
  for (const entry of catalog.entries) {
    if (entry.relicSetId == null) continue;
    let list = entriesBySetId.get(entry.relicSetId);
    if (!list) {
      list = [];
      entriesBySetId.set(entry.relicSetId, list);
    }
    list.push(entry);
  }

  const cards: RelicSetCard[] = [];
  const hiddenSetNames: string[] = [];
  for (const set of catalog.sets) {
    if (!relicSetRealmGateMet(set, applyContext)) {
      hiddenSetNames.push(set.name);
      continue;
    }
    const points = pointsBySet.get(set.setId) ?? 0;
    const activeBreakpoint: 3 | 6 | null =
      points >= 6 ? 6 : points >= 3 ? 3 : null;
    const nextBreakpoint: 3 | 6 | null =
      points < 3 ? 3 : points < 6 ? 6 : null;

    const relics: RelicSetCardRelic[] = (entriesBySetId.get(set.setId) ?? [])
      .map((entry) => ({
        entry,
        realmGateMet: relicRealmGateMet(entry, applyContext),
        heldTier: heldTierByRelicId.get(entry.relicId) ?? null,
      }))
      .sort((left, right) => {
        const leftHeld = left.heldTier != null ? 0 : 1;
        const rightHeld = right.heldTier != null ? 0 : 1;
        if (leftHeld !== rightHeld) return leftHeld - rightHeld;
        const byName = left.entry.name.localeCompare(right.entry.name);
        if (byName !== 0) return byName;
        return left.entry.relicId - right.entry.relicId;
      });

    const heldRelicCount = relics.filter(
      (relic) => relic.realmGateMet && relic.heldTier != null,
    ).length;

    cards.push({
      setId: set.setId,
      name: set.name,
      isDamage: set.isDamage,
      effectEnabled: isRelicSetEffectEnabled(set, applyContext),
      points,
      activeBreakpoint,
      nextBreakpoint,
      heldRelicCount,
      relics,
    });
  }

  cards.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.heldRelicCount !== a.heldRelicCount) {
      return b.heldRelicCount - a.heldRelicCount;
    }
    const byName = a.name.localeCompare(b.name);
    if (byName !== 0) return byName;
    return a.setId - b.setId;
  });

  return {
    cards,
    hiddenSetCount: hiddenSetNames.length,
    hiddenSetNames,
  };
}

export type RelicSetCandidateHint = {
  setId: number;
  setName: string;
  kind: "unlock" | "upgrade";
  requirement: 3 | 6;
  /** Compact UI label, e.g. `Unlocks Supremacy 3-set`. */
  text: string;
};

/**
 * Set breakpoint hints for one candidate state transition, computed from the
 * current holdings vs the candidate's resulting holdings.
 */
export function computeRelicSetCandidateHints(args: {
  catalog: Pick<RelicCatalog, "entries" | "sets">;
  applyContext: ManifestationApplyContext;
  holdings: readonly RelicHolding[];
  candidate: { relicId: number; tier: RelicTier };
  beforePoints?: ReadonlyMap<number, number>;
}): RelicSetCandidateHint[] {
  const {
    catalog,
    applyContext,
    holdings,
    candidate,
    beforePoints,
  } = args;
  const before =
    beforePoints ?? relicSetPointsForHoldings(catalog, holdings, applyContext);
  const after = relicSetPointsForHoldings(
    catalog,
    applyRelicCandidate(holdings, candidate),
    applyContext,
  );
  const hints: RelicSetCandidateHint[] = [];
  for (const set of catalog.sets) {
    // Hints reflect in-game set breakpoints (including support sets whose
    // effects are excluded from the damage calculation), so only the realm
    // gate hides them.
    if (!relicSetRealmGateMet(set, applyContext)) continue;
    const beforeValue = before.get(set.setId) ?? 0;
    const afterValue = after.get(set.setId) ?? 0;
    if (afterValue <= beforeValue) continue;
    if (beforeValue < 6 && afterValue >= 6) {
      const kind = beforeValue >= 3 ? "upgrade" : "unlock";
      hints.push({
        setId: set.setId,
        setName: set.name,
        kind,
        requirement: 6,
        text: `${kind === "upgrade" ? "Upgrades" : "Unlocks"} ${set.name} 6-set`,
      });
      continue;
    }
    if (beforeValue < 3 && afterValue >= 3) {
      hints.push({
        setId: set.setId,
        setName: set.name,
        kind: "unlock",
        requirement: 3,
        text: `Unlocks ${set.name} 3-set`,
      });
    }
  }
  return hints;
}

function manifestationEffectSignature(m: Manifestation): string {
  return [
    m.tagId,
    m.triggerCondition ?? "",
    m.valueScalar ?? "",
    m.dependencyStat ?? "",
    m.targetType ?? "",
    m.isAccumulating ? 1 : 0,
  ].join("\u0001");
}

/**
 * Identity of everything a held-relic state contributes to the damage engine:
 * own rows of held `is_damage = true` relics (tier-aware) plus active
 * damage-set manifestations. Non-damage relic rows are excluded, and set rows
 * only enter when their set is a damage set and its realm gate is met, so a
 * support relic that does not change a damage-set breakpoint keeps the same
 * key (and cache hits).
 */
export function relicDamageStateKey(args: {
  catalog: RelicCatalog;
  holdings: readonly RelicHolding[];
  applyContext: ManifestationApplyContext;
  inputs: RelicValueInputs;
}): string {
  const { catalog, holdings, applyContext, inputs } = args;
  const entriesById = new Map(
    catalog.entries.map((entry) => [entry.relicId, entry]),
  );
  const ownPart = sortRelicHoldings(holdings)
    .filter((holding) => entriesById.get(holding.relicId)?.isDamage === true)
    .map((holding) => `${holding.relicId}:${holding.tier}`)
    .join(",");
  const setPart = buildActiveRelicSetManifestations(
    catalog,
    holdings,
    applyContext,
    inputs,
  )
    .map((row) => `${row.id}\u0001${manifestationEffectSignature(row)}`)
    .sort()
    .join("\u0002");
  return `${ownPart}|sets:${setPart}`;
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
  const parts = buildRelicManifestations(entry, tier, inputs).map(
    manifestationEffectSignature,
  );
  parts.sort();
  return parts.join("\u0002");
}

export type RelicEffectGroupingContext = {
  catalog: RelicCatalog;
  applyContext: ManifestationApplyContext;
  holdings: readonly RelicHolding[];
};

function countSignatures(rows: readonly Manifestation[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const signature = manifestationEffectSignature(row);
    counts.set(signature, (counts.get(signature) ?? 0) + 1);
  }
  return counts;
}

function setEffectChangeSignature(
  context: RelicEffectGroupingContext,
  candidate: {
    relicId: number;
    tier: RelicTier;
  },
  inputs: RelicValueInputs,
): string {
  const beforeRows = buildActiveRelicSetManifestations(
    context.catalog,
    context.holdings,
    context.applyContext,
    inputs,
  );
  const afterRows = buildActiveRelicSetManifestations(
    context.catalog,
    applyRelicCandidate(context.holdings, candidate),
    context.applyContext,
    inputs,
  );
  const beforeCounts = countSignatures(beforeRows);
  const afterCounts = countSignatures(afterRows);
  const removed: string[] = [];
  const added: string[] = [];
  for (const [signature, count] of beforeCounts) {
    const diff = count - (afterCounts.get(signature) ?? 0);
    for (let i = 0; i < diff; i += 1) removed.push(signature);
  }
  for (const [signature, count] of afterCounts) {
    const diff = count - (beforeCounts.get(signature) ?? 0);
    for (let i = 0; i < diff; i += 1) added.push(signature);
  }
  removed.sort();
  added.sort();
  return `${removed.join("\u0002")}\u0004${added.join("\u0002")}`;
}

/**
 * Signature of a candidate's complete change: manifestations removed (when
 * replacing a held tier) plus manifestations added, plus the removed/added
 * active Relic Set effects computed from before/after holdings. Unrelated
 * upgrades that add the same Gold rows are NOT grouped unless they also remove
 * the same rows and cause the same set transitions.
 */
export function relicCandidateChangeSignature(
  candidate: {
    relicId: number;
    entry: RelicCatalogEntry;
    tier: RelicTier;
    replacedTier: RelicTier | null;
  },
  inputs: RelicValueInputs,
  context?: RelicEffectGroupingContext,
): string {
  const removed =
    candidate.replacedTier != null
      ? relicEffectSignature(candidate.entry, candidate.replacedTier, inputs)
      : "";
  const added = relicEffectSignature(candidate.entry, candidate.tier, inputs);
  const setChange = context
    ? setEffectChangeSignature(context, candidate, inputs)
    : "";
  return `${removed}\u0003${added}\u0003${setChange}`;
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
 * Group candidates whose complete change (removed + added manifestations,
 * including Relic Set threshold changes) is identical. Only the first candidate
 * becomes the representative; the engine total is shared with members of that
 * complete change.
 */
export function groupRelicCandidatesByEffect(
  candidates: readonly {
    relicId?: number;
    entry: RelicCatalogEntry;
    tier: RelicTier;
    replacedTier: RelicTier | null;
    candidateKey: string;
  }[],
  inputs: RelicValueInputs,
  context?: RelicEffectGroupingContext,
): RelicEffectGroups {
  const representativeOf = new Map<string, string>();
  const membersByRepresentative = new Map<string, string[]>();
  const sizeOf = new Map<string, number>();
  const representativeBySignature = new Map<string, string>();

  for (const candidate of candidates) {
    const signature = relicCandidateChangeSignature(
      {
        relicId: candidate.relicId ?? candidate.entry.relicId,
        entry: candidate.entry,
        tier: candidate.tier,
        replacedTier: candidate.replacedTier,
      },
      inputs,
      context,
    );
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
 * Ensure every tag referenced by the relic catalog (relic rows + set bonus
 * rows) exists in `tagsById`. Public `tag` reads normally cover these; stubs
 * guard against a missing row.
 */
export function ensureRelicTags(
  tagsById: Record<number, Tag>,
  entries: Iterable<RelicCatalogEntry>,
  sets: Iterable<RelicSetDefinition> = [],
): void {
  const ensure = (row: RelicRtmRow) => {
    if (tagsById[row.tagId] == null) {
      tagsById[row.tagId] = {
        id: row.tagId,
        tagName: row.tagName || `Missing.Tag.${row.tagId}`,
        layer: null,
        isPercent: false,
        isAdditive: true,
      };
    }
  };
  for (const entry of entries) {
    for (const tier of RELIC_TIER_DISPLAY_ORDER) {
      const variant = entry.variants[tier];
      if (!variant) continue;
      for (const row of variant.manifestations) ensure(row);
    }
  }
  for (const set of sets) {
    for (const bonus of set.bonuses) {
      for (const row of bonus.manifestations) ensure(row);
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
    relicSetId?: number | null;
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
    const relicSetId = entry.relicSetId ?? null;
    // A family with zero manifestation rows at all still exists in the catalog
    // with empty tier variants so it can be selected for set points (e.g.
    // Rusted Saw / Rusty Lancet). Families with partial rows keep the strict
    // Silver+Gold / Cursed completeness requirement below.
    const hasNoRowsAtAll = byTier == null;
    if (entry.tier === "Gold") {
      if (!hasNoRowsAtAll && (!byTier?.has("Silver") || !byTier.has("Gold"))) {
        continue;
      }
      result.push({
        ...entry,
        relicSetId,
        variants: {
          Silver: {
            tier: "Silver",
            manifestations: byTier?.get("Silver") ?? [],
          },
          Gold: {
            tier: "Gold",
            manifestations: byTier?.get("Gold") ?? [],
          },
        },
      });
      continue;
    }
    if (entry.tier === "Cursed") {
      if (!hasNoRowsAtAll && !byTier?.has("Cursed")) continue;
      result.push({
        ...entry,
        relicSetId,
        variants: {
          Cursed: {
            tier: "Cursed",
            manifestations: byTier?.get("Cursed") ?? [],
          },
        },
      });
    }
  }
  return result;
}

/** Group flat `relic_set_tag_manifestation` rows into set bonus definitions. */
export function groupRelicSetManifestations(
  sets: readonly {
    setId: number;
    name: string;
    isDamage: boolean;
    requiredRealmId: number | null;
    requiredRealmId2: number | null;
  }[],
  rows: readonly (RelicRtmRow & {
    relicSetId: number;
    relicRequirement: number;
    isIgnored?: boolean;
  })[],
): RelicSetDefinition[] {
  const rowsBySetId = new Map<number, Map<number, RelicRtmRow[]>>();
  for (const row of rows) {
    const { relicSetId, relicRequirement, isIgnored, ...rtmRow } = row;
    let byRequirement = rowsBySetId.get(relicSetId);
    if (!byRequirement) {
      byRequirement = new Map();
      rowsBySetId.set(relicSetId, byRequirement);
    }
    let list = byRequirement.get(relicRequirement);
    if (!list) {
      list = [];
      byRequirement.set(relicRequirement, list);
    }
    if (!isIgnored) list.push(rtmRow);
  }
  return sets.map((set) => {
    const byRequirement = rowsBySetId.get(set.setId);
    const bonuses: RelicSetBonus[] = [];
    if (byRequirement) {
      for (const requirement of [...byRequirement.keys()].sort(
        (left, right) => left - right,
      )) {
        bonuses.push({
          relicRequirement: requirement,
          manifestations: byRequirement.get(requirement) ?? [],
        });
      }
    }
    return { ...set, bonuses };
  });
}
