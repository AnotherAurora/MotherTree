import {
  applyInteractionsForTeamData,
  type ScalarMathStep,
} from "@/lib/path-carver/apply-interactions";
import {
  buildBaseStatTransferManifestations,
  computeAwakenerTotalBaseStats,
} from "@/lib/path-carver/awakener-base-stats";
import {
  DEFENDER_BASE_DEATH_RESIST_TAG_ID,
  DEFENDER_MAX_HP_UP_TAG_ID,
  IN_MISSION_DEATH_RESIST_TAG_ID,
  buildDeathResistDerivedManifestations,
} from "@/lib/path-carver/death-resist-trigger";
import {
  buildAwakenersById,
  sumTeamRealmMastery,
  type EffectiveScalarOptions,
} from "@/lib/path-carver/effective-value-scalar";
import {
  POSSE_EFFECT_MULTIPLIER,
  isDoublePosseActive,
  scalePosseManifestations,
} from "@/lib/path-carver/double-posse";
import {
  SPECIAL_INCREASE_POSSE_KEYFLARE_COST_TAG_ID,
  SUPPORT_KEYFLARE_TAG_ID,
  buildKeyflareToPosseManifestation,
  computeKeyflareToPosse,
} from "@/lib/path-carver/keyflare-to-posse";
import {
  SUPPORT_DAMAGE_AMP_TAG_ID,
  buildBaseTentacleDamageManifestation,
  computeBaseTentacleDamage,
  isSupersededBaseTentacleRtm,
  resolveBaseTentacleMode,
} from "@/lib/path-carver/base-tentacle-damage";
import {
  buildKeyflareHarmonyManifestation,
  computeKeyflareHarmonyScalar,
} from "@/lib/path-carver/keyflare-harmony";
import {
  buildHitCountByManifestationKey,
  buildLayerAProviderPool,
  layerAContribution,
} from "@/lib/path-carver/copy-instances";
import {
  createManifestationApplyContext,
  isManifestationApplied,
  type ManifestationApplyContext,
} from "@/lib/path-carver/manifestation-apply";
import {
  DEFAULT_ACCOUNT_LEVEL,
  SPECIAL_ADDITIONAL_TEAM_MAX_HP_TAG_ID,
  computeTeamMaxHp,
  type TeamMaxHpResult,
} from "@/lib/path-carver/team-max-hp";
import {
  SPECIAL_CAUSE_LEMURIAN_TAG_ID,
  mergeLemurianSynergyTriggerCounts,
} from "@/lib/path-carver/lemurian-synergy";
import {
  buildTriggerCounts,
  triggerApplyMultiplier,
} from "@/lib/path-carver/trigger-condition";
import type {
  Awakener,
  Manifestation,
  RealmLookupRow,
  Tag,
  TeamData,
} from "@/lib/team-data/types";

export type ReviewTagTotals = {
  totalsByTagId: Map<number, number>;
  steps: ScalarMathStep[];
  /**
   * Team data with total base stats on awakeners and synthetic base-stat
   * transfer manifestations appended (for Review Tags debug / display).
   */
  reviewTeamData: TeamData;
  /** When tag id → apply-times (from Cause totals). */
  triggerCounts: Map<number, number>;
  /** Team Max HP breakdown (baseline + Max HP Up bonus). */
  teamMaxHp: TeamMaxHpResult;
};

/** Clone with value_scalar × multiplier (for N trigger applications). */
export function scaleManifestationByTrigger(
  m: Manifestation,
  multiplier: number,
): Manifestation {
  if (multiplier === 1 || m.valueScalar == null) return m;
  return { ...m, valueScalar: m.valueScalar * multiplier };
}

function sumCauseTotals(
  manifestations: readonly Manifestation[],
  awakenersById: ReadonlyMap<number, Awakener>,
  tagsById: Readonly<Record<number, Tag>>,
  scalarOpts?: EffectiveScalarOptions,
): Map<number, number> {
  const pool = buildLayerAProviderPool(
    manifestations,
    awakenersById,
    tagsById,
    scalarOpts,
  );
  const totals = new Map<number, number>();
  for (const m of manifestations) {
    const scalar = layerAContribution(
      m,
      awakenersById,
      tagsById,
      pool,
      scalarOpts,
    );
    if (scalar === 0) continue;
    totals.set(m.tagId, (totals.get(m.tagId) ?? 0) + scalar);
  }
  return totals;
}

/** Sum Layer A Max HP Up (tag 130) before interactions — no teamMaxHp context yet. */
function sumMaxHpUpTotal(
  manifestations: readonly Manifestation[],
  awakenersById: ReadonlyMap<number, Awakener>,
  tagsById: Readonly<Record<number, Tag>>,
  scalarOpts: EffectiveScalarOptions | undefined,
  providerPool: ReadonlyMap<number, number>,
): number {
  let total = 0;
  for (const m of manifestations) {
    if (m.tagId !== DEFENDER_MAX_HP_UP_TAG_ID) continue;
    total += layerAContribution(
      m,
      awakenersById,
      tagsById,
      providerPool,
      scalarOpts,
    );
  }
  return total;
}

/**
 * Flat Max HP from Special.Additional Team Max HP (tag 185), dependency-scaled
 * (e.g. dependency_stat=con → ceil(con × value_scalar)). Added to final team Max
 * HP without the Max HP Up multiplier.
 */
function sumAdditionalMaxHpTotal(
  manifestations: readonly Manifestation[],
  awakenersById: ReadonlyMap<number, Awakener>,
  tagsById: Readonly<Record<number, Tag>>,
  scalarOpts: EffectiveScalarOptions | undefined,
  providerPool: ReadonlyMap<number, number>,
): number {
  let total = 0;
  for (const m of manifestations) {
    if (m.tagId !== SPECIAL_ADDITIONAL_TEAM_MAX_HP_TAG_ID) continue;
    total += layerAContribution(
      m,
      awakenersById,
      tagsById,
      providerPool,
      scalarOpts,
    );
  }
  return total;
}

/** Base Layer A sums only (no interactions). Uses dependency-scaled effective scalars. */
export function aggregateTagScalarsById(
  manifestations: Manifestation[],
  applyContext: ManifestationApplyContext,
  awakeners: readonly Awakener[] = [],
  tagsById: Readonly<Record<number, Tag>> = {},
  teamMaxHp?: number | null,
): Map<number, number> {
  const awakenersById = buildAwakenersById(awakeners);
  const scalarOpts: EffectiveScalarOptions = {
    teamMaxHp,
    realmMasteryTotal: sumTeamRealmMastery(awakeners),
    teamRealms: applyContext.teamRealms,
  };
  const applied: Manifestation[] = [];
  for (const m of manifestations) {
    if (!isManifestationApplied(m, applyContext)) continue;
    const mult = triggerApplyMultiplier(m, applyContext.triggerCounts);
    if (mult === 0) continue;
    applied.push(scaleManifestationByTrigger(m, mult));
  }
  const pool = buildLayerAProviderPool(
    applied,
    awakenersById,
    tagsById,
    scalarOpts,
  );
  const totals = new Map<number, number>();
  for (const m of applied) {
    const scalar = layerAContribution(
      m,
      awakenersById,
      tagsById,
      pool,
      scalarOpts,
    );
    if (scalar === 0) continue;
    totals.set(m.tagId, (totals.get(m.tagId) ?? 0) + scalar);
  }
  return totals;
}

/**
 * Review Tags totals:
 * Layer A null-trigger → total base stats → Keyflare Harmony + transfers +
 * Death Resist Cause + Max HP Up from DR → Keyflare→Create.Posse →
 * Cause→When counts → Layer A triggered (×N) → team Max HP →
 * Base Tentacle Damage (aequor/benthos) → Layer B.
 */
export type ReviewTagTotalsOptions = {
  /**
   * Skip the returned `steps` array. The engine still computes every total; this
   * only avoids materializing the debug/display step list for callers (e.g. the
   * Relic Picker ranking sweep) that never read it.
   */
  totalsOnly?: boolean;
};

export function computeReviewTagTotals(
  teamData: TeamData,
  applyContext: ManifestationApplyContext,
  options: ReviewTagTotalsOptions = {},
): ReviewTagTotals {
  // Support.Double Posse (tag 53): double the equipped posse's rows up front so
  // the multiplier flows through provider pools, Cause→When counts, and Layer B.
  const doublePosseActive = isDoublePosseActive(
    teamData.manifestations,
    applyContext,
  );
  const manifestations = scalePosseManifestations(
    teamData.manifestations,
    doublePosseActive ? POSSE_EFFECT_MULTIPLIER : 1,
  );
  const scaledPosseRowCount = doublePosseActive
    ? manifestations.filter(
        (m, i) => m.valueScalar !== teamData.manifestations[i]?.valueScalar,
      ).length
    : 0;

  // Pass 1: null-trigger only (ignore trigger gate — column is null).
  const appliedNullTrigger = manifestations.filter(
    (m) =>
      !m.isBaseStatTransfer &&
      m.triggerCondition == null &&
      isManifestationApplied(m, applyContext),
  );

  const totalAwakeners = computeAwakenerTotalBaseStats(
    teamData,
    appliedNullTrigger,
  );
  const baseTransfers = buildBaseStatTransferManifestations(
    totalAwakeners,
    teamData.tagsById,
  );

  const harmonyBreakdown = computeKeyflareHarmonyScalar(totalAwakeners);
  const harmonySynth = buildKeyflareHarmonyManifestation(
    harmonyBreakdown.valueScalar,
    teamData.tagsById,
  );
  const transfers = [
    ...baseTransfers,
    ...(harmonySynth ? [harmonySynth] : []),
  ];

  const awakenersById = buildAwakenersById(totalAwakeners);
  const earlyScalarOpts: EffectiveScalarOptions = {
    realmMasteryTotal: sumTeamRealmMastery(totalAwakeners),
    teamRealms: applyContext.teamRealms,
  };
  // Full tag 12 Layer A total: ATM/other + base-stat transfers (not awakener column alone).
  const earlyProviderPool = buildLayerAProviderPool(
    [...appliedNullTrigger, ...transfers],
    awakenersById,
    teamData.tagsById,
    earlyScalarOpts,
  );
  let baseDeathResistTotal = 0;
  let directInMissionTotal = 0;
  for (const m of [...appliedNullTrigger, ...transfers]) {
    const scalar = layerAContribution(
      m,
      awakenersById,
      teamData.tagsById,
      earlyProviderPool,
      earlyScalarOpts,
    );
    if (scalar === 0) continue;
    if (m.tagId === DEFENDER_BASE_DEATH_RESIST_TAG_ID) {
      baseDeathResistTotal += scalar;
    } else if (m.tagId === IN_MISSION_DEATH_RESIST_TAG_ID) {
      directInMissionTotal += scalar;
    }
  }
  const derived = buildDeathResistDerivedManifestations(
    baseDeathResistTotal,
    directInMissionTotal,
    teamData.tagsById,
  );

  // Keyflare → Create.Posse (non-consuming; before Cause→When).
  // Includes Keyflare Harmony synthetic in transfers.
  let keyflareTotal = 0;
  let posseCostIncrease = 0;
  for (const m of [...appliedNullTrigger, ...transfers, ...derived]) {
    const scalar = layerAContribution(
      m,
      awakenersById,
      teamData.tagsById,
      earlyProviderPool,
      earlyScalarOpts,
    );
    if (scalar === 0) continue;
    if (m.tagId === SUPPORT_KEYFLARE_TAG_ID) keyflareTotal += scalar;
    else if (m.tagId === SPECIAL_INCREASE_POSSE_KEYFLARE_COST_TAG_ID) {
      posseCostIncrease += scalar;
    }
  }
  const keyflareToPosse = computeKeyflareToPosse({
    keyflareTotal,
    costIncrease: posseCostIncrease,
  });
  const keyflarePosseSynth = buildKeyflareToPosseManifestation(
    keyflareToPosse.posseCreated,
    teamData.tagsById,
  );
  const allTransfers = [
    ...transfers,
    ...derived,
    ...(keyflarePosseSynth ? [keyflarePosseSynth] : []),
  ];

  const harmonySteps: ScalarMathStep[] =
    harmonyBreakdown.valueScalar !== 0
      ? [
          {
            kind: "special",
            label: "Keyflare Harmony",
            detail:
              `sum=${harmonyBreakdown.sumKeyflare}` +
              ` avg=${harmonyBreakdown.teamAverage}` +
              ` perNonExalted=${harmonyBreakdown.perNonExalted}` +
              ` scalar=${harmonyBreakdown.valueScalar}`,
          },
        ]
      : [];

  const keyflareSteps: ScalarMathStep[] =
    keyflareTotal > 0 ||
    posseCostIncrease > 0 ||
    keyflareToPosse.posseCreated > 0
      ? [
          {
            kind: "special",
            label: "Keyflare → Create.Posse",
            detail:
              `keyflare=${keyflareToPosse.keyflareTotal}` +
              ` costIncrease=${keyflareToPosse.costIncrease}` +
              ` costPerPosse=${keyflareToPosse.costPerPosse}` +
              ` created=${keyflareToPosse.posseCreated}` +
              ` (Keyflare unchanged)`,
          },
        ]
      : [];

  const doublePosseSteps: ScalarMathStep[] =
    scaledPosseRowCount > 0
      ? [
          {
            kind: "special",
            label: "Support.Double Posse",
            detail:
              `posseMultiplier=${POSSE_EFFECT_MULTIPLIER}` +
              ` posseRows=${scaledPosseRowCount}`,
          },
        ]
      : [];

  const causeTotals = sumCauseTotals(
    [...appliedNullTrigger, ...allTransfers],
    awakenersById,
    teamData.tagsById,
    earlyScalarOpts,
  );
  const triggerCounts = buildTriggerCounts(causeTotals);
  const lemurianCount = Math.floor(
    causeTotals.get(SPECIAL_CAUSE_LEMURIAN_TAG_ID) ?? 0,
  );
  const lemurianBreakdown = mergeLemurianSynergyTriggerCounts(
    triggerCounts,
    lemurianCount,
  );
  const lemurianSteps: ScalarMathStep[] =
    lemurianBreakdown.tier > 0
      ? [
          {
            kind: "special",
            label: "Lemurian Synergy",
            detail:
              `count=${lemurianBreakdown.lemurianCount}` +
              ` others=${lemurianBreakdown.others}` +
              ` tier=${lemurianBreakdown.tier}`,
          },
        ]
      : [];
  const applyWithTriggers: ManifestationApplyContext = {
    ...applyContext,
    triggerCounts,
  };

  // Pass 2: triggered rows — same Layer A gates + count > 0, scaled ×N.
  const appliedTriggered: Manifestation[] = [];
  for (const m of manifestations) {
    if (m.isBaseStatTransfer) continue;
    if (m.triggerCondition == null) continue;
    if (!isManifestationApplied(m, applyWithTriggers)) continue;
    const mult = triggerApplyMultiplier(m, triggerCounts);
    appliedTriggered.push(scaleManifestationByTrigger(m, mult));
  }

  const appliedBeforeTentacle = [
    ...appliedNullTrigger,
    ...allTransfers,
    ...appliedTriggered,
  ];

  const postTriggerProviderPool = buildLayerAProviderPool(
    appliedBeforeTentacle,
    awakenersById,
    teamData.tagsById,
    earlyScalarOpts,
  );
  // Pre-interaction Max HP Up (includes DR-reduction synthetic + record rows).
  const maxHpUpTotal = sumMaxHpUpTotal(
    appliedBeforeTentacle,
    awakenersById,
    teamData.tagsById,
    earlyScalarOpts,
    postTriggerProviderPool,
  );
  // Special.Additional Team Max HP — flat, dependency-scaled, exempt from Max HP Up.
  const additionalMaxHp = sumAdditionalMaxHpTotal(
    appliedBeforeTentacle,
    awakenersById,
    teamData.tagsById,
    earlyScalarOpts,
    postTriggerProviderPool,
  );
  const teamMaxHp = computeTeamMaxHp({
    awakeners: totalAwakeners,
    maxHpUpTotal,
    additionalMaxHp,
  });
  const additionalMaxHpSteps: ScalarMathStep[] =
    additionalMaxHp !== 0
      ? [
          {
            kind: "special",
            label: "Special.Additional Team Max HP",
            detail: `flat=${additionalMaxHp} (exempt from Max HP Up)`,
          },
        ]
      : [];

  // Base Tentacle Damage (aequor / benthos) after team Max HP.
  const tentacleMode = resolveBaseTentacleMode(
    applyContext.teamRealms.effectiveRealmIds,
  );
  let tentacleSynth: Manifestation | null = null;
  let tentacleSteps: ScalarMathStep[] = [];
  if (tentacleMode != null) {
    const baseTentacleAmpSource = [...appliedNullTrigger, ...baseTransfers];
    const baseTentacleAmpPool = buildLayerAProviderPool(
      baseTentacleAmpSource,
      awakenersById,
      teamData.tagsById,
      earlyScalarOpts,
    );
    let damageAmpTotal = 0;
    for (const m of baseTentacleAmpSource) {
      if (m.tagId !== SUPPORT_DAMAGE_AMP_TAG_ID) continue;
      damageAmpTotal += layerAContribution(
        m,
        awakenersById,
        teamData.tagsById,
        baseTentacleAmpPool,
        earlyScalarOpts,
      );
    }
    const tentacleBreakdown = computeBaseTentacleDamage({
      mode: tentacleMode,
      awakeners: totalAwakeners,
      accountLevel: DEFAULT_ACCOUNT_LEVEL,
      teamMaxHp: teamMaxHp.finalMaxHp,
      chaosComboStacks: applyContext.teamRealms.chaosComboStacks,
      damageAmpTotal,
    });
    tentacleSynth = buildBaseTentacleDamageManifestation(
      tentacleBreakdown,
      teamData.tagsById,
    );
    if (tentacleSynth != null) {
      tentacleSteps = [
        {
          kind: "special",
          label: "Base Tentacle Damage",
          detail:
            `mode=${tentacleBreakdown.mode}` +
            ` rawAtk=${tentacleBreakdown.rawAtk}` +
            ` hpShare=${tentacleBreakdown.hpShare}` +
            ` chaosShare=${tentacleBreakdown.chaosShare}` +
            ` hpTerm=${tentacleBreakdown.hpTerm}` +
            ` base=${tentacleBreakdown.baseAmount}` +
            ` amp=${tentacleBreakdown.damageAmpTotal}` +
            ` scalar=${tentacleBreakdown.valueScalar}`,
        },
      ];
    }
  }

  const applied = [
    ...(tentacleSynth != null
      ? appliedBeforeTentacle.filter((m) => !isSupersededBaseTentacleRtm(m))
      : appliedBeforeTentacle),
    ...(tentacleSynth ? [tentacleSynth] : []),
  ];

  const fullScalarOpts: EffectiveScalarOptions = {
    teamMaxHp: teamMaxHp.finalMaxHp,
    realmMasteryTotal: sumTeamRealmMastery(totalAwakeners),
    teamRealms: applyContext.teamRealms,
  };
  const providerPool = buildLayerAProviderPool(
    applied,
    awakenersById,
    teamData.tagsById,
    fullScalarOpts,
  );
  // Layer B runs on single-hit bases; hitCount multiplies at subject merge
  // (emits hitCount Scalar Sum steps when ≠ 1).
  const hitCountByManifestationKey = buildHitCountByManifestationKey(
    applied,
    providerPool,
  );

  const reviewTransfers = [
    ...allTransfers,
    ...(tentacleSynth ? [tentacleSynth] : []),
  ];
  const reviewTeamData: TeamData = {
    ...teamData,
    awakeners: totalAwakeners,
    manifestations: [
      ...manifestations.filter(
        (m) =>
          !m.isBaseStatTransfer &&
          !(tentacleSynth != null && isSupersededBaseTentacleRtm(m)),
      ),
      ...reviewTransfers,
    ],
  };
  reviewTeamData.summary = {
    ...teamData.summary,
    awakenerCount: totalAwakeners.length,
    manifestationCount: reviewTeamData.manifestations.length,
  };

  const result = applyInteractionsForTeamData(
    reviewTeamData,
    applied,
    teamMaxHp.finalMaxHp,
    applyContext.teamRealms,
    hitCountByManifestationKey,
    options.totalsOnly !== true,
  );
  return {
    totalsByTagId: result.totalsByTagId,
    steps: options.totalsOnly
      ? []
      : [
          ...harmonySteps,
          ...keyflareSteps,
          ...doublePosseSteps,
          ...lemurianSteps,
          ...additionalMaxHpSteps,
          ...tentacleSteps,
          ...result.steps,
        ],
    reviewTeamData,
    triggerCounts,
    teamMaxHp,
  };
}

export function aggregateTagScalarsForAwakeners(
  manifestations: Manifestation[],
  awakeners: Awakener[],
  damageDealerAwakenerIds: Iterable<number> = [],
  realms: Iterable<RealmLookupRow> = [],
  tagsById: Readonly<Record<number, Tag>> = {},
  teamMaxHp?: number | null,
): Map<number, number> {
  return aggregateTagScalarsById(
    manifestations,
    createManifestationApplyContext(
      awakeners,
      damageDealerAwakenerIds,
      new Map(),
      realms,
      manifestations,
    ),
    awakeners,
    tagsById,
    teamMaxHp,
  );
}

export function getScalarForTag(
  totals: Map<number, number>,
  tagId: number,
): number {
  return totals.get(tagId) ?? 0;
}
