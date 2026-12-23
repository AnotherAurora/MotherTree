/**
 * Relic Picker smoke — computed-arg formula + relic ranking behavior.
 * Run: npx tsx scripts/smoke-relic-formula.ts
 *
 * Formula cases are the SKeyDB resolved defaults documented in
 * `.reference/relic_astral_reign_research.md`
 * (accountLevel 50, ownedPosseCount 50, no HSR).
 */
import type { RelicTier } from "../src/lib/assets/relic-tier-backgrounds";
import { computeReviewTagTotals } from "../src/lib/path-carver/aggregate-tag-scalars";
import { createManifestationApplyContext } from "../src/lib/path-carver/manifestation-apply";
import {
  computeEligibleRelicCandidates,
  computeRelicRanking,
  createRelicRankingContext,
  relicRankingOutputsKey,
  relicRankingStateKey,
} from "../src/lib/path-carver/relic-candidates";
import {
  advanceRelicHolding,
  applyRelicCandidate,
  deselectRelicHolding,
  holdingTierOf,
  nextRelicTier,
  nextRelicTransition,
  relicCandidateKey,
  relicHoldingsKey,
  relicVariantKey,
  type RelicHolding,
} from "../src/lib/path-carver/relic-holdings";
import {
  buildActiveRelicSetManifestations,
  buildRelicManifestations,
  computeRelicSetCandidateHints,
  groupRelicCandidatesByEffect,
  relicDamageStateKey,
  relicEffectSignature,
  relicSetManifestationId,
  relicSetPointsForHoldings,
  relicSetSummaries,
  selectRelicSetBonus,
  type RelicCatalog,
  type RelicCatalogEntry,
  type RelicRtmRow,
  type RelicSetDefinition,
} from "../src/lib/path-carver/relic-manifestations";
import {
  clearKnownRelicPercentsForRelics,
  deriveNegligibleRelicRows,
  isNegligibleRelicCandidate,
  recordKnownRelicPercents,
} from "../src/lib/path-carver/relic-negligible";
import {
  resolveRelicValueScalar,
  type RelicBaseFormula,
} from "../src/lib/path-carver/relic-research-curve";
import { computeTotalDamage } from "../src/lib/path-carver/total-damage";
import { resolveRelicTooltipRows } from "../src/lib/path-carver/relic-tooltip";
import {
  createEmptyTeamData,
  type Awakener,
  type DefaultInteraction,
  type Manifestation,
  type Tag,
  type TeamData,
} from "../src/lib/team-data/types";

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`  ok — ${msg}`);
}

function formula(
  kind: "fixed" | "computed",
  baseFormula: RelicBaseFormula | null,
  valueScalar: number,
  opts: { accountLevel?: number; ownedPosseCount?: number; hsr?: boolean } = {},
): number {
  return resolveRelicValueScalar({
    kind,
    baseFormula,
    valueScalar,
    accountLevel: opts.accountLevel ?? 50,
    ownedPosseCount: opts.ownedPosseCount ?? 50,
    hsr: opts.hsr ?? false,
  });
}

console.log("Unit — resolved relic values (Account Lv 50, 50 posses)");
{
  // Per-trigger multipliers: these match the research file's `Resolved default`
  // rows exactly. The DB also stores the row's trigger count (`instance_count`),
  // which the engine applies after the per-trigger ceil (see the next block).
  const cases: Array<[string, number]> = [
    ["Arcana Archive (occult 0.12)", formula("computed", "occultResearchDepth", 0.12)],
    ["Arcana Relic (occult 0.24)", formula("computed", "occultResearchDepth", 0.24)],
    ["Blessed Blood (esoteric 0.1)", formula("computed", "esotericResearchDepth", 0.1)],
    ["Crimson Brooch (esoteric 0.14)", formula("computed", "esotericResearchDepth", 0.14)],
    ["Dearest Babe (esoteric 0.075)", formula("computed", "esotericResearchDepth", 0.075)],
    ["Deceased's Chrono (occult 0.5)", formula("computed", "occultResearchDepth", 0.5)],
    ["Filigree Agate (esoteric 0.0175)", formula("computed", "esotericResearchDepth", 0.0175)],
    ["Forgotten Prelude (occult 0.3)", formula("computed", "occultResearchDepth", 0.3)],
    ["Guardian Hand (esoteric 0.25)", formula("computed", "esotericResearchDepth", 0.25)],
    ["Highest Honor (esoteric 0.3)", formula("computed", "esotericResearchDepth", 0.3)],
    ["Hyperstring Pocketwatch (esoteric 0.4)", formula("computed", "esotericResearchDepth", 0.4)],
    ["Iron Lock (esoteric 0.075)", formula("computed", "esotericResearchDepth", 0.075)],
    ["Nameless Appendage (esoteric 0.16)", formula("computed", "esotericResearchDepth", 0.16)],
    ["Nettle Vest (occult 0.4)", formula("computed", "occultResearchDepth", 0.4)],
    ["Neurotoxin (occult 0.8)", formula("computed", "occultResearchDepth", 0.8)],
    ["Our Home (esoteric 0.07)", formula("computed", "esotericResearchDepth", 0.07)],
    ["Phantom Hand (esoteric 0.12)", formula("computed", "esotericResearchDepth", 0.12)],
    ["Preserved Butterfly (esoteric 0.3)", formula("computed", "esotericResearchDepth", 0.3)],
    ["Prophet's Lamp (occult 0.3)", formula("computed", "occultResearchDepth", 0.3)],
    ["Prophet's Lamp (occult 0.15)", formula("computed", "occultResearchDepth", 0.15)],
    ["Silent Prelude (esoteric 0.015)", formula("computed", "esotericResearchDepth", 0.015)],
    ["Sparganum (esoteric 0.13)", formula("computed", "esotericResearchDepth", 0.13)],
    ["Swarm Mind (esoteric 0.02)", formula("computed", "esotericResearchDepth", 0.02)],
    [
      "Swarm Mind (accountStageGrowth 0.005)",
      formula("computed", "accountStageGrowth", 0.005),
    ],
    ["Tiny Music Box (esoteric 0.09)", formula("computed", "esotericResearchDepth", 0.09)],
    ["Tiny Music Box (esoteric 0.04)", formula("computed", "esotericResearchDepth", 0.04)],
    ["Uncanny Salve (occult 0.6)", formula("computed", "occultResearchDepth", 0.6)],
    ["Voyager's Parasol (esoteric 0.2)", formula("computed", "esotericResearchDepth", 0.2)],
    ["Weathervane (esoteric 0.0375)", formula("computed", "esotericResearchDepth", 0.0375)],
    ["Fixed 2", formula("fixed", null, 2)],
  ];
  const expected = [
    203, 405, 82, 115, 62, 843, 15, 506, 205, 246, 328, 62, 131, 675, 1349, 58,
    99, 246, 506, 253, 13, 107, 17, 3, 74, 33, 1012, 164, 31, 2,
  ];
  cases.forEach(([label, value], index) => {
    assert(value === expected[index], `${label} = ${expected[index]} (got ${value})`);
  });
}

console.log(
  "\nUnit — per-trigger ceil × instance_count (Account Lv 50, 50 posses)",
);
{
  // The game grants an integer amount per trigger, then sums: the resolver ceils
  // the per-trigger scalar and `buildRelicManifestations` multiplies by
  // `instance_count`. This is NOT the same as ceil(base × perTrigger × count).
  const cases: Array<[string, number, number, number]> = [
    ["Arcana Archive (occult 0.12 x3)", formula("computed", "occultResearchDepth", 0.12), 3, 609],
    ["Arcana Relic (occult 0.24 x3)", formula("computed", "occultResearchDepth", 0.24), 3, 1215],
    ["Dearest Babe (esoteric 0.075 x3)", formula("computed", "esotericResearchDepth", 0.075), 3, 186],
    ["Deceased's Chrono (occult 0.5 x3)", formula("computed", "occultResearchDepth", 0.5), 3, 2529],
    ["Filigree Agate (esoteric 0.0175 x15)", formula("computed", "esotericResearchDepth", 0.0175), 15, 225],
    ["Forgotten Prelude (occult 0.3 x2)", formula("computed", "occultResearchDepth", 0.3), 2, 1012],
    ["Hierophant's Staff (occult 0.06 x5)", formula("computed", "occultResearchDepth", 0.06), 5, 510],
    ["Iron Lock (esoteric 0.075 x4)", formula("computed", "esotericResearchDepth", 0.075), 4, 248],
    ["Our Home (esoteric 0.07 x2)", formula("computed", "esotericResearchDepth", 0.07), 2, 116],
    ["Safe Passage (occult 0.06 x3)", formula("computed", "occultResearchDepth", 0.06), 3, 306],
    ["Silent Prelude (esoteric 0.015 x15)", formula("computed", "esotericResearchDepth", 0.015), 15, 195],
    ["Spyglass (esoteric 0.0175 x6)", formula("computed", "esotericResearchDepth", 0.0175), 6, 90],
    ["Swarm Mind (esoteric 0.02 x5)", formula("computed", "esotericResearchDepth", 0.02), 5, 85],
    ["Tiny Music Box (esoteric 0.04 x5)", formula("computed", "esotericResearchDepth", 0.04), 5, 165],
    ["Uncanny Salve (occult 0.6 x2)", formula("computed", "occultResearchDepth", 0.6), 2, 2024],
    ["Voyager's Parasol (esoteric 0.2 x2)", formula("computed", "esotericResearchDepth", 0.2), 2, 328],
    ["Weathervane (esoteric 0.0375 x2)", formula("computed", "esotericResearchDepth", 0.0375), 2, 62],
  ];
  for (const [label, perTrigger, count, expected] of cases) {
    const total = perTrigger * count;
    assert(
      total === expected,
      `${label}: ${perTrigger} x ${count} = ${expected} (got ${total})`,
    );
  }
}

console.log("\nUnit — owned-posse bonus caps at 66 posses");
{
  // P = 66 ⇒ posseMult 1.99. P = 80 clamps to 66.
  const esoteric66 = formula("computed", "esotericResearchDepth", 0.1, {
    ownedPosseCount: 66,
  });
  const esoteric80 = formula("computed", "esotericResearchDepth", 0.1, {
    ownedPosseCount: 80,
  });
  const esoteric66Hsr = formula("computed", "esotericResearchDepth", 0.1, {
    ownedPosseCount: 66,
    hsr: true,
  });
  const occult66 = formula("computed", "occultResearchDepth", 0.8, {
    ownedPosseCount: 66,
  });
  assert(esoteric66 === 98, `esoteric 0.1 at P=66 = 98 (got ${esoteric66})`);
  assert(esoteric66Hsr === 196, `esoteric 0.1 at P=66 HSR = 196 (got ${esoteric66Hsr})`);
  assert(occult66 === 1607, `occult 0.8 at P=66 = 1607 (got ${occult66})`);
  assert(
    esoteric80 === esoteric66,
    `P=80 clamps to P=66 (${esoteric80} vs ${esoteric66})`,
  );
}

console.log("\nUnit — accountStageGrowth ignores posse; HSR doubles computed rows");
{
  const noPosse = formula("computed", "accountStageGrowth", 0.005, {
    ownedPosseCount: 1,
  });
  const fullPosse = formula("computed", "accountStageGrowth", 0.005, {
    ownedPosseCount: 50,
  });
  assert(noPosse === fullPosse, `accountStageGrowth posse-independent (${noPosse})`);

  const esotericNormal = formula("computed", "esotericResearchDepth", 0.1);
  const esotericHsr = formula("computed", "esotericResearchDepth", 0.1, {
    hsr: true,
  });
  // Normal: ceil(490 x 1.67 x 0.1) = 82. HSR: 82 x 2 = 164 (doubling after ceil).
  assert(esotericNormal === 82, `esoteric normal 82 (got ${esotericNormal})`);
  assert(esotericHsr === 164, `esoteric HSR 164 (got ${esotericHsr})`);

  // Fixed rows ignore HSR.
  const fixedNormal = formula("fixed", null, 2);
  const fixedHsr = formula("fixed", null, 2, { hsr: true });
  assert(fixedNormal === fixedHsr, `fixed HSR-immune (${fixedNormal} vs ${fixedHsr})`);
}

console.log("\nUnit — Crimson Brooch esoteric 0.14 at Account Lv 81 / 50 posses");
{
  // Normal: ceil(1074 x 1.67 x 0.14) = ceil(251.101) = 252. HSR: 252 x 2 = 504.
  const crimsonNormal = formula("computed", "esotericResearchDepth", 0.14, {
    accountLevel: 81,
    ownedPosseCount: 50,
  });
  const crimsonHsr = formula("computed", "esotericResearchDepth", 0.14, {
    accountLevel: 81,
    ownedPosseCount: 50,
    hsr: true,
  });
  assert(crimsonNormal === 252, `Crimson Brooch normal 252 (got ${crimsonNormal})`);
  assert(crimsonHsr === 504, `Crimson Brooch HSR 504 (got ${crimsonHsr})`);
}

function makeTag(
  id: number,
  tagName: string,
  opts: { isPercent?: boolean; isAdditive?: boolean; layer?: Tag["layer"] } = {},
): Tag {
  return {
    id,
    tagName,
    layer: opts.layer ?? "add",
    isPercent: opts.isPercent ?? false,
    isAdditive: opts.isAdditive ?? true,
  };
}

function makeAwakener(id: number): Awakener {
  return {
    id,
    name: `A${id}`,
    realm: "chaos",
    realmId: 1,
    con: 100,
    atk: 100,
    def: 100,
    keyflareRegen: 0,
    damageAmp: 0,
    critRate: 0,
    critDmg: 0,
    realmMastery: 0,
    baseAliemus: 0,
    aliemusRegen: 0,
    sigilYield: 0,
    deathResist: 0,
    enlightenment: 3,
  };
}

function makeActiveDamageManifestation(tag: Tag, value: number): Manifestation {
  return {
    id: 500,
    sourceKind: "awakener",
    awakenerId: 1,
    slotIndex: 0,
    sourceName: "A1",
    tagId: tag.id,
    tagName: tag.tagName,
    triggerCondition: null,
    valueScalar: value,
    instanceCount: 1,
    baseCopies: 1,
    copyProviderGroupId: null,
    copyProviderGroupName: null,
    copyProviderTagIds: [],
    dependencyStat: null,
    sourceType: null,
    targetType: "aoe",
    buffTargetTypeRestriction: null,
    metadata: null,
    isAccumulating: false,
    requiredEnlightenment: null,
    requiredAwakenerId: null,
    requiredAwakenerName: null,
    requiredRealm: null,
    requiredRealm2: null,
    requiredRealmId: null,
    requiredRealmId2: null,
    replacesManifestationId: null,
    interactionOverrides: [],
    isBaseStatTransfer: false,
    isCreatedBase: false,
    realmId: null,
    requiredRealmMode: null,
    dependencyRate: null,
    dependencyRateStat: null,
    pureBonusTarget: null,
  };
}

function ampInteraction(
  id: number,
  modifier: Tag,
  target: Tag,
): DefaultInteraction {
  return {
    id,
    modifierTagId: modifier.id,
    modifierTagName: modifier.tagName,
    targetTagId: target.id,
    targetTagName: target.tagName,
    mathOperation: "multiply_one_plus",
    defaultFactor: 1,
    buffTargetTypeRestriction: null,
    createsBase: false,
    amplifiesSubject: true,
  };
}

function makeRtmRow(
  input: Pick<RelicRtmRow, "id" | "tagId" | "tagName"> & Partial<RelicRtmRow>,
): RelicRtmRow {
  return {
    triggerCondition: null,
    valueScalar: 0,
    instanceCount: 1,
    kind: "fixed",
    baseFormula: null,
    targetType: "aoe",
    dependencyStat: null,
    isAccumulating: false,
    isPercent: false,
    ...input,
  };
}

function makeFamilyEntry(
  base: {
    relicId: number;
    name: string;
    tier?: string;
    requiredRealmId?: number | null;
    requiredRealmId2?: number | null;
    isDamage?: boolean;
    relicSetId?: number | null;
  },
  variantRows: Partial<Record<RelicTier, RelicRtmRow[]>>,
): RelicCatalogEntry {
  const variants: RelicCatalogEntry["variants"] = {};
  for (const tier of ["Silver", "Gold", "Cursed"] as const) {
    const rows = variantRows[tier];
    if (rows) variants[tier] = { tier, manifestations: rows };
  }
  return {
    relicId: base.relicId,
    name: base.name,
    tier: base.tier ?? "Gold",
    requiredRealmId: base.requiredRealmId ?? null,
    requiredRealmId2: base.requiredRealmId2 ?? null,
    isDamage: base.isDamage ?? true,
    relicSetId: base.relicSetId ?? null,
    variants,
  };
}

function makeCatalog(
  entries: RelicCatalogEntry[],
  sets: RelicSetDefinition[] = [],
): RelicCatalog {
  return { entries, sets };
}

function candidateFor(
  entry: RelicCatalogEntry,
  tier: RelicTier,
  replacedTier: RelicTier | null = null,
) {
  const ref = { relicId: entry.relicId, tier, replacedTier };
  return { entry, ...ref, candidateKey: relicCandidateKey(ref) };
}

function directTeamTotal(
  teamData: TeamData,
  damageDealerAwakenerIds: readonly number[],
  relics: readonly Manifestation[],
): number {
  const merged: TeamData = {
    ...teamData,
    manifestations: [...teamData.manifestations, ...relics],
  };
  const applyContext = createManifestationApplyContext(
    merged.awakeners,
    damageDealerAwakenerIds,
    new Map(),
    merged.realms,
    merged.manifestations,
  );
  const { totalsByTagId } = computeReviewTagTotals(merged, applyContext, {
    totalsOnly: true,
  });
  return computeTotalDamage(totalsByTagId, merged.tagsById).total;
}

console.log(
  "\nIntegration — Filigree Agate / Silent Prelude at Account Lv 87 / 56 posses",
);
{
  // Regression: each trigger grants ceil(base × per-trigger), then the total is
  // that × instance_count. base = 1137 × 1.79 = 2035.23.
  //   Filigree Agate: ceil(2035.23 × 0.0175) = 36 → 36 × 15 = 540
  //   Silent Prelude: ceil(2035.23 × 0.015)  = 31 → 31 × 15 = 465
  //
  // `buildRelicManifestations` folds the trigger count into `valueScalar` and
  // leaves `Manifestation.instanceCount = 1`, because the interaction pass seeds
  // modifier values from the manifestation scalar only.
  const strTag = makeTag(3, "Support.STR Up");
  const activeTag = makeTag(1, "Attacker.Active Damage", { layer: "pre_add" });
  const inputs = { accountLevel: 87, ownedPosseCount: 56, hsr: false };
  const awakeners = [makeAwakener(1)];

  const makeStrRelic = (
    relicId: number,
    name: string,
    valueScalar: number,
  ): RelicCatalogEntry => {
    const rows = [
      makeRtmRow({
        id: relicId * 1000,
        tagId: strTag.id,
        tagName: strTag.tagName,
        valueScalar,
        instanceCount: 15,
        kind: "computed",
        baseFormula: "esotericResearchDepth",
      }),
    ];
    return makeFamilyEntry({ relicId, name }, { Gold: rows });
  };

  const cases: Array<[string, number, number, number]> = [
    ["Filigree Agate", 0.0175, 36, 540],
    ["Silent Prelude", 0.015, 31, 465],
  ];
  for (const [name, valueScalar, perTrigger, total] of cases) {
    const relic = makeStrRelic(1, name, valueScalar);
    const injected = buildRelicManifestations(relic, "Gold", inputs);
    assert(
      injected[0]?.valueScalar === total,
      `${name} folded value ${total} (got ${injected[0]?.valueScalar})`,
    );
    assert(
      injected[0]?.instanceCount === 1,
      `${name} manifestation instanceCount 1 (got ${injected[0]?.instanceCount})`,
    );

    const teamData: TeamData = {
      ...createEmptyTeamData(),
      awakeners,
      tagsById: { [strTag.id]: strTag },
      manifestations: injected,
    };
    const { applyContext } = createRelicRankingContext(teamData, [1]);
    const { totalsByTagId } = computeReviewTagTotals(teamData, applyContext, {
      totalsOnly: true,
    });
    assert(
      totalsByTagId.get(strTag.id) === total,
      `${name} engine total ${total} (got ${totalsByTagId.get(strTag.id)})`,
    );

    const tooltip = resolveRelicTooltipRows(relic, "Gold", inputs)[0]!;
    assert(
      tooltip.perTrigger === perTrigger &&
        tooltip.instanceCount === 15 &&
        tooltip.value === total,
      `${name} tooltip ${perTrigger} x 15 = ${total} (got ${tooltip.perTrigger}, ${tooltip.instanceCount}, ${tooltip.value})`,
    );

    // Interaction regression: the relic's full folded value must drive its
    // modifier effect (`add_scaled` factor 1), not just one trigger.
    const interactionData: TeamData = {
      ...createEmptyTeamData(),
      awakeners,
      tagsById: { [activeTag.id]: activeTag, [strTag.id]: strTag },
      manifestations: [makeActiveDamageManifestation(activeTag, 1000), ...injected],
      defaultInteractions: [
        {
          id: 4,
          modifierTagId: strTag.id,
          modifierTagName: strTag.tagName,
          targetTagId: activeTag.id,
          targetTagName: activeTag.tagName,
          mathOperation: "add_scaled",
          defaultFactor: 1,
          buffTargetTypeRestriction: null,
          createsBase: false,
          amplifiesSubject: true,
        },
      ],
    };
    const interactionTotals = computeReviewTagTotals(
      interactionData,
      createManifestationApplyContext(
        awakeners,
        [1],
        new Map(),
        [],
        interactionData.manifestations,
      ),
      { totalsOnly: true },
    ).totalsByTagId;
    assert(
      interactionTotals.get(activeTag.id) === 1000 + total,
      `${name} adds full ${total} into Active Damage (got ${interactionTotals.get(activeTag.id)})`,
    );
  }
}

console.log("\nIntegration — relic amplifies an awakener damage tag (affects others)");
{
  const activeTag = makeTag(1, "Attacker.Active Damage", { layer: "pre_add" });
  const ampTag = makeTag(2, "Support.Damage AMP", { isPercent: true });
  const strTag = makeTag(3, "Support.STR Up");

  const tagsById: Record<number, Tag> = {
    [activeTag.id]: activeTag,
    [ampTag.id]: ampTag,
    [strTag.id]: strTag,
  };

  const awakeners = [makeAwakener(1)];
  const teamData: TeamData = {
    ...createEmptyTeamData(),
    awakeners,
    tagsById,
    manifestations: [makeActiveDamageManifestation(activeTag, 1000)],
    defaultInteractions: [ampInteraction(1, ampTag, activeTag)],
  };

  const ampRows = [
    makeRtmRow({
      id: 9001,
      tagId: ampTag.id,
      tagName: ampTag.tagName,
      valueScalar: 0.5,
      isPercent: true,
    }),
  ];
  const ampRelic = makeFamilyEntry(
    { relicId: 1, name: "Weeping Pipe" },
    { Silver: ampRows, Gold: ampRows },
  );
  const strRows = [
    makeRtmRow({
      id: 9002,
      tagId: strTag.id,
      tagName: strTag.tagName,
      valueScalar: 100,
    }),
  ];
  const strRelic = makeFamilyEntry(
    { relicId: 2, name: "No-Interaction Relic" },
    { Silver: strRows, Gold: strRows },
  );

  const result = computeRelicRanking({
    teamData,
    damageDealerAwakenerIds: [1],
    relicCatalog: makeCatalog([ampRelic, strRelic]),
    holdings: [],
    inputs: { accountLevel: 50, ownedPosseCount: 50, hsr: false },
  });

  assert(
    result.baselineTotal === 1000,
    `baseline Active Damage 1000 (got ${result.baselineTotal})`,
  );
  const ampRow = result.ranked.find((r) => r.entry.relicId === 1);
  assert(ampRow != null, "amp relic ranked");
  assert(ampRow?.total === 1500, `amp relic total 1500 (got ${ampRow?.total})`);
  assert(
    ampRow != null && Math.abs((ampRow.percentIncrease ?? 0) - 50) < 1e-9,
    `amp relic +50% (got ${ampRow?.percentIncrease})`,
  );
  assert(
    result.ranked[0]?.entry.relicId === 1,
    "amp relic sorted above no-op relic",
  );

  // buildRelicManifestations carries the relic source kind + realm gate.
  const injected = buildRelicManifestations(ampRelic, "Silver", {
    accountLevel: 50,
    ownedPosseCount: 50,
    hsr: false,
  });
  assert(injected[0]?.sourceKind === "relic", "injected sourceKind=relic");

  // No damage dealer ⇒ zero baseline and blank (null) impacts, no engine sweep.
  const noDealer = computeRelicRanking({
    teamData,
    damageDealerAwakenerIds: [],
    relicCatalog: makeCatalog([ampRelic, strRelic]),
    holdings: [],
    inputs: { accountLevel: 50, ownedPosseCount: 50, hsr: false },
  });
  assert(
    noDealer.baselineTotal === 0,
    `no damage dealer baseline 0 (got ${noDealer.baselineTotal})`,
  );
  assert(
    noDealer.ranked.length === 2 &&
      noDealer.ranked.every((row) => row.percentIncrease === null),
    "no damage dealer ⇒ every relic impact blank",
  );
}

console.log(
  "\nIntegration — relic value is not amplified by awakener tags (realm-like immunity)",
);
{
  const activeTag = makeTag(1, "Attacker.Active Damage", { layer: "pre_add" });
  const ampTag = makeTag(2, "Support.Damage AMP", { isPercent: true });
  const boostTag = makeTag(4, "Support.Boost AMP", { isPercent: true });
  const tagsById: Record<number, Tag> = {
    [activeTag.id]: activeTag,
    [ampTag.id]: ampTag,
    [boostTag.id]: boostTag,
  };

  const relicRows = [
    makeRtmRow({
      id: 9001,
      tagId: ampTag.id,
      tagName: ampTag.tagName,
      valueScalar: 0.5,
      isPercent: true,
    }),
  ];
  const relicEntry = makeFamilyEntry(
    { relicId: 1, name: "Weeping Pipe" },
    { Silver: relicRows, Gold: relicRows },
  );
  const relicAmp = buildRelicManifestations(relicEntry, "Gold", {
    accountLevel: 50,
    ownedPosseCount: 50,
    hsr: false,
  })[0]!;

  const runAmpScalar = (ampManifestation: Manifestation): number => {
    const manifestations: Manifestation[] = [
      makeActiveDamageManifestation(activeTag, 1000),
      ampManifestation,
      {
        ...makeActiveDamageManifestation(boostTag, 1),
        id: 501,
      },
    ];
    const awakeners = [makeAwakener(1)];
    const teamData: TeamData = {
      ...createEmptyTeamData(),
      awakeners,
      tagsById,
      manifestations,
      defaultInteractions: [
        ampInteraction(1, ampTag, activeTag),
        // boostTag → ampTag: would inflate the amp if it were not immune.
        ampInteraction(2, boostTag, ampTag),
      ],
    };
    const { totalsByTagId } = computeReviewTagTotals(
      teamData,
      createManifestationApplyContext(awakeners, [1], new Map(), [], manifestations),
    );
    return totalsByTagId.get(ampTag.id) ?? 0;
  };

  const relicScalar = runAmpScalar(relicAmp);
  assert(
    relicScalar === 0.5,
    `relic Support.Damage AMP stays 0.5 (got ${relicScalar})`,
  );

  const posseScalar = runAmpScalar({
    ...relicAmp,
    sourceKind: "posse",
  });
  assert(
    posseScalar > 0.5,
    `posse control Support.Damage AMP is amplified > 0.5 (got ${posseScalar})`,
  );
}

console.log("\nIntegration — identical-effect relics group and share one total");
{
  const activeTag = makeTag(1, "Attacker.Active Damage", { layer: "pre_add" });
  const ampTag = makeTag(2, "Support.Damage AMP", { isPercent: true });
  const strTag = makeTag(3, "Support.STR Up");
  const tagsById: Record<number, Tag> = {
    [activeTag.id]: activeTag,
    [ampTag.id]: ampTag,
    [strTag.id]: strTag,
  };

  const awakeners = [makeAwakener(1)];
  const teamData: TeamData = {
    ...createEmptyTeamData(),
    awakeners,
    tagsById,
    manifestations: [makeActiveDamageManifestation(activeTag, 1000)],
    defaultInteractions: [ampInteraction(1, ampTag, activeTag)],
  };
  const inputs = { accountLevel: 50, ownedPosseCount: 50, hsr: false };

  const makeAmpRelic = (
    relicId: number,
    name: string,
    rowId: number,
  ): RelicCatalogEntry => {
    const rows = [
      makeRtmRow({
        id: rowId,
        tagId: ampTag.id,
        tagName: ampTag.tagName,
        valueScalar: 0.5,
        isPercent: true,
      }),
    ];
    return makeFamilyEntry({ relicId, name }, { Silver: rows, Gold: rows });
  };
  const ampRelic = makeAmpRelic(1, "Weeping Pipe", 9001);
  const ampClone = makeAmpRelic(2, "Weeping Pipe (copy)", 9002);
  const strRows = [
    makeRtmRow({
      id: 9003,
      tagId: strTag.id,
      tagName: strTag.tagName,
      valueScalar: 100,
    }),
  ];
  const strRelic = makeFamilyEntry(
    { relicId: 3, name: "No-Interaction Relic" },
    { Silver: strRows, Gold: strRows },
  );
  const ampCand = candidateFor(ampRelic, "Silver");
  const cloneCand = candidateFor(ampClone, "Silver");
  const strCand = candidateFor(strRelic, "Silver");

  const groups = groupRelicCandidatesByEffect(
    [ampCand, cloneCand, strCand],
    inputs,
  );
  assert(
    groups.representativeOf.get(cloneCand.candidateKey) ===
      ampCand.candidateKey,
    "clone maps to the first catalog representative",
  );
  assert(
    groups.sizeOf.get(ampCand.candidateKey) === 2,
    `amp group size 2 (got ${groups.sizeOf.get(ampCand.candidateKey)})`,
  );
  assert(
    groups.sizeOf.get(strCand.candidateKey) === 1,
    "distinct effect has its own group",
  );
  assert(
    relicEffectSignature(ampRelic, "Silver", inputs) ===
      relicEffectSignature(ampClone, "Silver", inputs),
    "identical effects share a signature",
  );
  assert(
    relicEffectSignature(ampRelic, "Silver", inputs) !==
      relicEffectSignature(strRelic, "Silver", inputs),
    "different effects have different signatures",
  );

  const result = computeRelicRanking({
    teamData,
    damageDealerAwakenerIds: [1],
    relicCatalog: makeCatalog([ampRelic, ampClone, strRelic]),
    holdings: [],
    inputs,
  });
  const rowA = result.ranked.find((r) => r.entry.relicId === ampRelic.relicId);
  const rowB = result.ranked.find((r) => r.entry.relicId === ampClone.relicId);
  assert(rowA != null && rowB != null, "both grouped relics are ranked");
  assert(
    rowA?.total === 1500 && rowB?.total === 1500,
    `grouped relics share total 1500 (got ${rowA?.total}, ${rowB?.total})`,
  );
  assert(
    rowA?.groupSize === 2 && rowB?.groupSize === 2,
    `grouped relics report groupSize 2 (got ${rowA?.groupSize}, ${rowB?.groupSize})`,
  );
  assert(
    rowA?.representativeKey === ampCand.candidateKey &&
      rowB?.representativeKey === ampCand.candidateKey,
    `grouped candidates share representative ${ampCand.candidateKey} (got ${rowA?.representativeKey}, ${rowB?.representativeKey})`,
  );
  const strRow = result.ranked.find((r) => r.entry.relicId === strRelic.relicId);
  assert(
    strRow?.total === 1000 && strRow?.groupSize === 1,
    `distinct relic unaffected by grouping (got ${strRow?.total}, size ${strRow?.groupSize})`,
  );
  assert(
    strRow?.representativeKey === strCand.candidateKey,
    `distinct relic is its own representative (got ${strRow?.representativeKey})`,
  );

  // Selecting one member must not disturb the other member's ranking.
  const afterPick = computeRelicRanking({
    teamData,
    damageDealerAwakenerIds: [1],
    relicCatalog: makeCatalog([ampRelic, ampClone, strRelic]),
    holdings: [{ relicId: ampRelic.relicId, tier: "Silver" }],
    inputs,
  });
  const cloneAfter = afterPick.ranked.find(
    (r) => r.entry.relicId === ampClone.relicId,
  );
  // Ground truth: engine total for the selected relic + this member, unfiltered.
  const { applyContext } = createRelicRankingContext(teamData, [1]);
  const expectedCloneTotal = (() => {
    const merged: TeamData = {
      ...teamData,
      manifestations: [
        ...teamData.manifestations,
        ...buildRelicManifestations(ampRelic, "Silver", inputs),
        ...buildRelicManifestations(ampClone, "Silver", inputs),
      ],
    };
    const { totalsByTagId } = computeReviewTagTotals(merged, applyContext, {
      totalsOnly: true,
    });
    return computeTotalDamage(totalsByTagId, merged.tagsById).total;
  })();
  assert(
    cloneAfter != null && cloneAfter.total === expectedCloneTotal,
    `remaining group member matches unfiltered total (got ${cloneAfter?.total}, expected ${expectedCloneTotal})`,
  );
  assert(
    cloneAfter?.groupSize === 1,
    `selected member leaves the unselected clone with its own group (got ${cloneAfter?.groupSize})`,
  );
}

console.log("\nUnit — Silver/Gold holding transitions and invariants");
{
  assert(nextRelicTier("Gold", null) === "Silver", "Gold family unowned -> Silver");
  assert(
    nextRelicTier("Gold", "Silver") === "Gold",
    "Gold family held Silver -> Gold",
  );
  assert(nextRelicTier("Gold", "Gold") === null, "Gold family held Gold -> finished");
  assert(nextRelicTier("Cursed", null) === "Cursed", "Cursed unowned -> Cursed");
  assert(nextRelicTier("Cursed", "Cursed") === null, "Cursed held -> finished");

  const directGold = advanceRelicHolding([], 1, "Gold", "Gold");
  assert(directGold.length === 0, "selecting Gold directly from unowned is invalid");
  const heldSilver = advanceRelicHolding([], 1, "Gold", "Silver");
  assert(
    heldSilver.length === 1 &&
      holdingTierOf(heldSilver, 1) === "Silver",
    "unowned Gold family adds Silver",
  );
  const heldGold = advanceRelicHolding(heldSilver, 1, "Gold", "Gold");
  assert(
    heldGold.length === 1 && holdingTierOf(heldGold, 1) === "Gold",
    "Silver replaces with Gold (never holds both)",
  );
  const impossible = applyRelicCandidate(
    [{ relicId: 1, tier: "Silver" }],
    { relicId: 1, tier: "Gold" },
  );
  assert(
    impossible.length === 1 && impossible[0]?.tier === "Gold",
    "applying Gold candidate replaces Silver",
  );
  const steppedDown = deselectRelicHolding(heldGold, 1);
  assert(
    steppedDown.length === 1 && holdingTierOf(steppedDown, 1) === "Silver",
    "deselecting Gold steps down to Silver",
  );
  const removed = deselectRelicHolding(steppedDown, 1);
  assert(removed.length === 0, "deselecting Silver removes it");
  const cursed = advanceRelicHolding([], 2, "Cursed", "Cursed");
  assert(
    cursed.length === 1 && holdingTierOf(cursed, 2) === "Cursed",
    "Cursed family adds Cursed",
  );
  assert(
    deselectRelicHolding(cursed, 2).length === 0,
    "deselecting Cursed removes it",
  );
  assert(
    nextRelicTransition(heldSilver, 1, "Cursed") === null,
    "invalid family/tier holding has no transition",
  );
  assert(
    relicHoldingsKey([
      { relicId: 2, tier: "Gold" },
      { relicId: 1, tier: "Silver" },
    ]) ===
      relicHoldingsKey([
        { relicId: 1, tier: "Silver" },
        { relicId: 2, tier: "Gold" },
      ]),
    "holdings keys are tier-aware and order-independent",
  );
  assert(
    relicVariantKey(1, "Silver") !== relicVariantKey(1, "Gold"),
    "variant keys distinguish tiers",
  );
}

console.log(
  "\nIntegration — Silver baseline, Gold upgrade, cache and negligible isolation",
);
{
  const activeTag = makeTag(1, "Attacker.Active Damage", { layer: "pre_add" });
  const ampTag = makeTag(2, "Support.Damage AMP", { isPercent: true });
  const tagsById: Record<number, Tag> = {
    [activeTag.id]: activeTag,
    [ampTag.id]: ampTag,
  };
  const awakeners = [makeAwakener(1)];
  const teamData: TeamData = {
    ...createEmptyTeamData(),
    awakeners,
    tagsById,
    manifestations: [makeActiveDamageManifestation(activeTag, 1000)],
    defaultInteractions: [ampInteraction(1, ampTag, activeTag)],
  };
  const inputs = { accountLevel: 50, ownedPosseCount: 50, hsr: false };
  const relic = makeFamilyEntry(
    { relicId: 1, name: "Upgrade Relic" },
    {
      Silver: [
        makeRtmRow({
          id: 9101,
          tagId: ampTag.id,
          tagName: ampTag.tagName,
          valueScalar: 0.25,
          isPercent: true,
        }),
      ],
      Gold: [
        makeRtmRow({
          id: 9102,
          tagId: ampTag.id,
          tagName: ampTag.tagName,
          valueScalar: 0.5,
          isPercent: true,
        }),
      ],
    },
  );
  const totalCache = new Map<string, number>();
  const singleRelicCatalog = makeCatalog([relic]);

  const unowned = computeRelicRanking({
    teamData,
    damageDealerAwakenerIds: [1],
    relicCatalog: singleRelicCatalog,
    holdings: [],
    inputs,
    totalCache,
  });
  assert(
    unowned.ranked.length === 1 &&
      unowned.ranked[0]?.tier === "Silver" &&
      unowned.ranked[0]?.replacedTier === null,
    "unowned Gold family offers Silver only",
  );
  assert(
    unowned.ranked[0]?.total === 1250 &&
      Math.abs((unowned.ranked[0]?.percentIncrease ?? 0) - 25) < 1e-9,
    `unowned Silver total 1250 (+25%), got ${unowned.ranked[0]?.total}/${unowned.ranked[0]?.percentIncrease}`,
  );

  const silverHeld: RelicHolding[] = [{ relicId: 1, tier: "Silver" }];
  const upgrade = computeRelicRanking({
    teamData,
    damageDealerAwakenerIds: [1],
    relicCatalog: singleRelicCatalog,
    holdings: silverHeld,
    inputs,
    totalCache,
  });
  assert(
    upgrade.baselineTotal === 1250,
    `Silver baseline is 1250 (got ${upgrade.baselineTotal})`,
  );
  assert(
    upgrade.ranked.length === 1 &&
      upgrade.ranked[0]?.tier === "Gold" &&
      upgrade.ranked[0]?.replacedTier === "Silver",
    "Silver holding offers Gold upgrade only",
  );
  assert(
    upgrade.ranked[0]?.total === 1500,
    `Gold upgrade total 1500 (got ${upgrade.ranked[0]?.total})`,
  );
  const directGoldTotal = directTeamTotal(
    teamData,
    [1],
    buildRelicManifestations(relic, "Gold", inputs),
  );
  assert(
    upgrade.ranked[0]?.total === directGoldTotal,
    `Gold upgrade equals direct Gold-only team total ${directGoldTotal} (got ${upgrade.ranked[0]?.total})`,
  );
  assert(
    Math.abs((upgrade.ranked[0]?.percentIncrease ?? 0) - 20) < 1e-9,
    `Gold upgrade % is marginal over Silver baseline +20% (got ${upgrade.ranked[0]?.percentIncrease})`,
  );

  const goldHeld = computeRelicRanking({
    teamData,
    damageDealerAwakenerIds: [1],
    relicCatalog: singleRelicCatalog,
    holdings: [{ relicId: 1, tier: "Gold" }],
    inputs,
    totalCache,
  });
  assert(
    goldHeld.ranked.length === 0 && goldHeld.baselineTotal === 1500,
    "Gold holding finishes family and removes candidate while retaining baseline",
  );

  // Cache keys include tier + catalog identity and never collide across damage states.
  const cacheContext = createRelicRankingContext(teamData, [1]).applyContext;
  const outputsKey = relicRankingOutputsKey(inputs, singleRelicCatalog);
  const silverKey = `${outputsKey}|${relicDamageStateKey({
    catalog: singleRelicCatalog,
    holdings: silverHeld,
    applyContext: cacheContext,
    inputs,
  })}`;
  const goldKey = `${outputsKey}|${relicDamageStateKey({
    catalog: singleRelicCatalog,
    holdings: [{ relicId: 1, tier: "Gold" }],
    applyContext: cacheContext,
    inputs,
  })}`;
  assert(
    totalCache.has(silverKey) && totalCache.has(goldKey),
    "cache stores distinct Silver and Gold damage-state entries",
  );

  // Negligible Silver classification is keyed by tier and does not hide Gold.
  const knownPercents = new Map<string, number>();
  recordKnownRelicPercents(knownPercents, unowned.ranked);
  assert(
    isNegligibleRelicCandidate({ relicId: 1, tier: "Silver" }, knownPercents, 30),
    "negligible threshold classifies Silver candidate",
  );
  assert(
    !isNegligibleRelicCandidate({ relicId: 1, tier: "Gold" }, knownPercents, 30),
    "Gold candidate is not collided with Silver classification",
  );
  const eligibleAfterSilver = computeEligibleRelicCandidates(
    createRelicRankingContext(teamData, [1]).applyContext,
    singleRelicCatalog.entries,
    silverHeld,
  );
  assert(
    deriveNegligibleRelicRows(eligibleAfterSilver, knownPercents, 30).length === 0 &&
      eligibleAfterSilver.length === 1 &&
      eligibleAfterSilver[0]?.tier === "Gold",
    "negligible Silver evaluation does not suppress Gold upgrade",
  );
  clearKnownRelicPercentsForRelics(knownPercents, [1]);
  assert(
    knownPercents.size === 0,
    "advancing/stepping down clears obsolete tier classification",
  );

  // Two upgrades with equal Gold effects but different replaced Silver effects
  // must not share a group/total.
  const relicB = makeFamilyEntry(
    { relicId: 2, name: "Upgrade Relic B" },
    {
      Silver: [
        makeRtmRow({
          id: 9201,
          tagId: ampTag.id,
          tagName: ampTag.tagName,
          valueScalar: 0.1,
          isPercent: true,
        }),
      ],
      Gold: [
        makeRtmRow({
          id: 9202,
          tagId: ampTag.id,
          tagName: ampTag.tagName,
          valueScalar: 0.5,
          isPercent: true,
        }),
      ],
    },
  );
  const bothSilver: RelicHolding[] = [
    { relicId: 1, tier: "Silver" },
    { relicId: 2, tier: "Silver" },
  ];
  const upgradeGroups = groupRelicCandidatesByEffect(
    computeEligibleRelicCandidates(
      createRelicRankingContext(teamData, [1]).applyContext,
      [relic, relicB],
      bothSilver,
    ),
    inputs,
    {
      catalog: makeCatalog([relic, relicB]),
      applyContext: createRelicRankingContext(teamData, [1]).applyContext,
      holdings: bothSilver,
    },
  );
  assert(
    [...upgradeGroups.sizeOf.values()].every((size) => size === 1),
    "upgrades with different replaced Silver effects are not grouped",
  );
  const bothUpgrade = computeRelicRanking({
    teamData,
    damageDealerAwakenerIds: [1],
    relicCatalog: makeCatalog([relic, relicB]),
    holdings: bothSilver,
    inputs,
  });
  const rowUpgradeA = bothUpgrade.ranked.find(
    (r) => r.entry.relicId === relic.relicId,
  );
  const rowUpgradeB = bothUpgrade.ranked.find(
    (r) => r.entry.relicId === relicB.relicId,
  );
  const directUpgradeA = directTeamTotal(teamData, [1], [
    ...buildRelicManifestations(relic, "Gold", inputs),
    ...buildRelicManifestations(relicB, "Silver", inputs),
  ]);
  const directUpgradeB = directTeamTotal(teamData, [1], [
    ...buildRelicManifestations(relic, "Silver", inputs),
    ...buildRelicManifestations(relicB, "Gold", inputs),
  ]);
  assert(
    rowUpgradeA?.total === directUpgradeA &&
      rowUpgradeB?.total === directUpgradeB &&
      rowUpgradeA?.total !== rowUpgradeB?.total,
    `upgrade totals are per replaced Silver effect (${rowUpgradeA?.total} vs ${rowUpgradeB?.total})`,
  );
  assert(
    rowUpgradeA?.groupSize === 1 && rowUpgradeB?.groupSize === 1,
    "upgrade rows report separate groups",
  );
}

console.log("\nIntegration — Relic Set points, thresholds, gating, ranking, grouping");
{
  const activeTag = makeTag(1, "Attacker.Active Damage", { layer: "pre_add" });
  const ampTag = makeTag(2, "Support.Damage AMP", { isPercent: true });
  const tagsById: Record<number, Tag> = {
    [activeTag.id]: activeTag,
    [ampTag.id]: ampTag,
  };
  const awakeners = [makeAwakener(1)];
  const teamData: TeamData = {
    ...createEmptyTeamData(),
    awakeners,
    tagsById,
    manifestations: [makeActiveDamageManifestation(activeTag, 1000)],
    defaultInteractions: [ampInteraction(1, ampTag, activeTag)],
  };
  const inputs = { accountLevel: 50, ownedPosseCount: 50, hsr: false };
  const applyContext = createRelicRankingContext(teamData, [1]).applyContext;

  const emptyGoldFamily = (relicId: number, name: string, relicSetId: number) =>
    makeFamilyEntry({ relicId, name, relicSetId }, { Silver: [], Gold: [] });
  const emptyCursedFamily = (relicId: number, name: string, relicSetId: number) =>
    makeFamilyEntry({ relicId, name, tier: "Cursed", relicSetId }, { Cursed: [] });

  const ampRow = (id: number, valueScalar: number): RelicRtmRow =>
    makeRtmRow({
      id,
      tagId: ampTag.id,
      tagName: ampTag.tagName,
      valueScalar,
      isPercent: true,
    });

  const supremacySet: RelicSetDefinition = {
    setId: 1,
    name: "Supremacy",
    isDamage: true,
    requiredRealmId: null,
    requiredRealmId2: null,
    bonuses: [
      { relicRequirement: 3, manifestations: [ampRow(9301, 0.1)] },
      { relicRequirement: 6, manifestations: [ampRow(9302, 0.4)] },
    ],
  };
  const relics = [
    emptyGoldFamily(1, "Set Relic A", 1),
    emptyGoldFamily(2, "Set Relic B", 1),
    emptyGoldFamily(3, "Set Relic C", 1),
    emptyCursedFamily(4, "Set Cursed", 1),
  ];
  const catalog = makeCatalog(relics, [supremacySet]);

  const pointsFor = (holdings: RelicHolding[]) =>
    relicSetPointsForHoldings(catalog, holdings, applyContext).get(1) ?? 0;
  assert(
    pointsFor([{ relicId: 1, tier: "Silver" }]) === 1,
    "Silver relic contributes 1 set point",
  );
  assert(
    pointsFor([{ relicId: 1, tier: "Gold" }]) === 2,
    "Gold relic contributes 2 set points (upgrade adds +1)",
  );
  assert(
    pointsFor([{ relicId: 4, tier: "Cursed" }]) === 2,
    "Cursed relic contributes 2 set points",
  );
  assert(
    pointsFor([
      { relicId: 1, tier: "Gold" },
      { relicId: 2, tier: "Gold" },
      { relicId: 3, tier: "Silver" },
    ]) === 5,
    "set points add across held relics",
  );

  const fourPoints: RelicHolding[] = [
    { relicId: 1, tier: "Silver" },
    { relicId: 2, tier: "Gold" },
    { relicId: 3, tier: "Silver" },
  ];
  const sixPoints: RelicHolding[] = [
    { relicId: 1, tier: "Gold" },
    { relicId: 2, tier: "Gold" },
    { relicId: 4, tier: "Cursed" },
  ];
  assert(
    pointsFor(fourPoints) === 4 && pointsFor(sixPoints) === 6,
    "threshold fixtures total 4 and 6 set points",
  );
  assert(
    selectRelicSetBonus(supremacySet, 2) === null,
    "below 3 points no set bonus is active",
  );
  assert(
    selectRelicSetBonus(supremacySet, 4)?.relicRequirement === 3,
    "4 points selects the 3-point bonus",
  );
  assert(
    selectRelicSetBonus(supremacySet, 6)?.relicRequirement === 6,
    "6 points selects the 6-point bonus",
  );
  assert(
    selectRelicSetBonus(supremacySet, 9)?.relicRequirement === 6,
    "above 6 points keeps the 6-point bonus",
  );

  const threePointRows = buildActiveRelicSetManifestations(
    catalog,
    fourPoints,
    applyContext,
    inputs,
  );
  assert(
    threePointRows.length === 1 &&
      threePointRows[0]?.valueScalar === 0.1 &&
      threePointRows[0]?.id === relicSetManifestationId(9301) &&
      threePointRows[0]?.sourceKind === "relic" &&
      threePointRows[0]?.sourceName === "Supremacy",
    "4 points applies only the 3-point set row with a collision-safe id",
  );
  const sixPointRows = buildActiveRelicSetManifestations(
    catalog,
    sixPoints,
    applyContext,
    inputs,
  );
  assert(
    sixPointRows.length === 1 &&
      sixPointRows[0]?.valueScalar === 0.4 &&
      sixPointRows[0]?.id === relicSetManifestationId(9302),
    "6 points replaces the 3-point set row (never both)",
  );

  // Empty 6-point rows must still replace 3-point rows (no fallback).
  const emptySix = selectRelicSetBonus(
    {
      ...supremacySet,
      bonuses: [
        supremacySet.bonuses[0]!,
        { relicRequirement: 6, manifestations: [] },
      ],
    },
    6,
  );
  assert(
    emptySix?.relicRequirement === 6 && emptySix.manifestations.length === 0,
    "6-point bonus with no representable rows does not fall back to 3-point rows",
  );

  const summaryAt4 = relicSetSummaries(catalog, fourPoints, applyContext)[0];
  const summaryAt6 = relicSetSummaries(catalog, sixPoints, applyContext)[0];
  assert(
    summaryAt4?.points === 4 &&
      summaryAt4.activeBreakpoint === 3 &&
      summaryAt4.nextBreakpoint === 6 &&
      summaryAt4.effectEnabled === true,
    "summary shows 4/6 with 3-set active and 6 next",
  );
  assert(
    summaryAt6?.points === 6 &&
      summaryAt6.activeBreakpoint === 6 &&
      summaryAt6.nextBreakpoint === null,
    "summary shows 6-set active",
  );

  const unlockThree = computeRelicSetCandidateHints({
    catalog,
    applyContext,
    holdings: [
      { relicId: 1, tier: "Silver" },
      { relicId: 2, tier: "Silver" },
    ],
    candidate: { relicId: 1, tier: "Gold" },
  });
  assert(
    unlockThree.length === 1 &&
      unlockThree[0]?.text === "Unlocks Supremacy 3-set",
    "Silver -> Gold crossing 3 points reports Unlocks Supremacy 3-set",
  );
  const noHint = computeRelicSetCandidateHints({
    catalog,
    applyContext,
    holdings: [
      { relicId: 1, tier: "Gold" },
      { relicId: 2, tier: "Gold" },
    ],
    candidate: { relicId: 3, tier: "Silver" },
  });
  assert(noHint.length === 0, "4 -> 5 points does not report a threshold hint");
  const upgradeSix = computeRelicSetCandidateHints({
    catalog,
    applyContext,
    holdings: [
      { relicId: 1, tier: "Gold" },
      { relicId: 2, tier: "Gold" },
    ],
    candidate: { relicId: 4, tier: "Cursed" },
  });
  assert(
    upgradeSix.length === 1 &&
      upgradeSix[0]?.text === "Upgrades Supremacy 6-set",
    "4 -> 6 points reports Upgrades Supremacy 6-set",
  );

  // Set gating: realm gate and is_damage gate hide effect rows while points stay.
  const realmGatedSet: RelicSetDefinition = {
    ...supremacySet,
    setId: 2,
    name: "Realm Gated",
    requiredRealmId: 999,
  };
  const realmGatedCatalog = makeCatalog(
    [
      emptyGoldFamily(11, "Realm Gated Relic A", 2),
      emptyGoldFamily(12, "Realm Gated Relic B", 2),
    ],
    [realmGatedSet],
  );
  const realmGatedHoldings: RelicHolding[] = [
    { relicId: 11, tier: "Gold" },
    { relicId: 12, tier: "Gold" },
  ];
  assert(
    (relicSetPointsForHoldings(
      realmGatedCatalog,
      realmGatedHoldings,
      applyContext,
    ).get(2) ?? 0) === 4,
    "set points still accumulate when the set realm gate is unmet",
  );
  assert(
    buildActiveRelicSetManifestations(
      realmGatedCatalog,
      realmGatedHoldings,
      applyContext,
      inputs,
    ).length === 0,
    "unmet set realm gate excludes set effect rows",
  );
  assert(
    relicSetSummaries(realmGatedCatalog, realmGatedHoldings, applyContext)[0]
      ?.effectEnabled === false,
    "summary marks realm-gated set effect disabled",
  );
  assert(
    computeRelicSetCandidateHints({
      catalog: realmGatedCatalog,
      applyContext,
      holdings: [{ relicId: 11, tier: "Silver" }],
      candidate: { relicId: 11, tier: "Gold" },
    }).length === 0,
    "realm-gated set does not emit threshold hints",
  );

  const nonDamageSet: RelicSetDefinition = {
    ...supremacySet,
    setId: 3,
    name: "Non Damage Set",
    isDamage: false,
  };
  const nonDamageCatalog = makeCatalog(
    [
      emptyGoldFamily(21, "Non Damage Relic", 3),
      emptyGoldFamily(22, "Non Damage Relic B", 3),
    ],
    [nonDamageSet],
  );
  const nonDamageHoldings: RelicHolding[] = [
    { relicId: 21, tier: "Gold" },
  ];
  assert(
    (relicSetPointsForHoldings(
      nonDamageCatalog,
      nonDamageHoldings,
      applyContext,
    ).get(3) ?? 0) === 2,
    "is_damage=false still counts set points",
  );
  assert(
    buildActiveRelicSetManifestations(
      nonDamageCatalog,
      nonDamageHoldings,
      applyContext,
      inputs,
    ).length === 0,
    "is_damage=false excludes set effect rows",
  );
  const nonDamageUnlockThree = computeRelicSetCandidateHints({
    catalog: nonDamageCatalog,
    applyContext,
    holdings: nonDamageHoldings,
    candidate: { relicId: 22, tier: "Silver" },
  });
  assert(
    nonDamageUnlockThree.length === 1 &&
      nonDamageUnlockThree[0]?.text === "Unlocks Non Damage Set 3-set",
    "is_damage=false set still emits threshold hints when realm is available",
  );

  // Non-damage relics are support/set-point-only: their own rows never enter
  // the damage calculation, even when they target a damage-relevant tag.
  const supportOwnEffectRow = (id: number): RelicRtmRow =>
    makeRtmRow({
      id,
      tagId: ampTag.id,
      tagName: ampTag.tagName,
      valueScalar: 0.5,
      isPercent: true,
    });
  const supportDamageSetRelic = makeFamilyEntry(
    {
      relicId: 51,
      name: "Support Damage Set Relic",
      isDamage: false,
      relicSetId: 1,
    },
    {
      Silver: [supportOwnEffectRow(9601)],
      Gold: [supportOwnEffectRow(9602)],
    },
  );
  const supportNonDamageSetRelic = makeFamilyEntry(
    {
      relicId: 52,
      name: "Support Non Damage Set Relic",
      isDamage: false,
      relicSetId: 3,
    },
    {
      Silver: [supportOwnEffectRow(9603)],
      Gold: [supportOwnEffectRow(9604)],
    },
  );
  const supportCatalog = makeCatalog(
    [...relics, supportDamageSetRelic, supportNonDamageSetRelic],
    [supremacySet, nonDamageSet],
  );
  const supportDamageState = (holdings: RelicHolding[]) =>
    relicDamageStateKey({
      catalog: supportCatalog,
      holdings,
      applyContext,
      inputs,
    });
  const supportRankingState = (holdings: RelicHolding[]) =>
    relicRankingStateKey({
      catalog: supportCatalog,
      holdings,
      applyContext,
      inputs,
    });
  const supportNonDamageSetHolding: RelicHolding[] = [
    { relicId: 52, tier: "Gold" },
  ];
  const supportDamageSetHolding: RelicHolding[] = [
    { relicId: 51, tier: "Gold" },
  ];
  assert(
    supportDamageState([]) === supportDamageState(supportNonDamageSetHolding),
    "support relic in a non-damage set does not change damage state",
  );
  assert(
    supportRankingState([]) ===
      supportRankingState(supportNonDamageSetHolding),
    "support relic in a non-damage set does not change ranking state",
  );
  assert(
    supportDamageState([]) === supportDamageState(supportDamageSetHolding),
    "support relic below damage-set threshold does not change damage state",
  );
  assert(
    supportRankingState([]) !== supportRankingState(supportDamageSetHolding),
    "support relic damage-set points update ranking state for candidate thresholds",
  );
  const supportBaseline = computeRelicRanking({
    teamData,
    damageDealerAwakenerIds: [1],
    relicCatalog: supportCatalog,
    holdings: supportDamageSetHolding,
    inputs,
  });
  assert(
    supportBaseline.baselineTotal === 1000,
    `support relic own amp row is excluded from baseline (got ${supportBaseline.baselineTotal})`,
  );
  const supportThresholdBaseline = computeRelicRanking({
    teamData,
    damageDealerAwakenerIds: [1],
    relicCatalog: supportCatalog,
    holdings: [
      { relicId: 1, tier: "Gold" },
      { relicId: 51, tier: "Gold" },
    ],
    inputs,
  });
  assert(
    supportThresholdBaseline.baselineTotal === 1100 &&
      supportDamageState([
        { relicId: 1, tier: "Gold" },
        { relicId: 51, tier: "Gold" },
      ]) !== supportDamageState([{ relicId: 1, tier: "Gold" }]),
    `support relic crossing a damage-set threshold applies set effect, not own row (got ${supportThresholdBaseline.baselineTotal})`,
  );
  const supportCandidate = computeRelicRanking({
    teamData,
    damageDealerAwakenerIds: [1],
    relicCatalog: supportCatalog,
    holdings: supportDamageSetHolding,
    inputs,
  }).ranked.find((row) => row.entry.relicId === 2);
  assert(
    supportCandidate?.total === 1100,
    `support relic points unlock a candidate's 3-set effect while own row stays excluded (got ${supportCandidate?.total})`,
  );
  const supportCache = new Map<string, number>();
  computeRelicRanking({
    teamData,
    damageDealerAwakenerIds: [1],
    relicCatalog: supportCatalog,
    holdings: [],
    inputs,
    totalCache: supportCache,
  });
  const cacheSizeWithSupport = supportCache.size;
  const supportCacheRanking = computeRelicRanking({
    teamData,
    damageDealerAwakenerIds: [1],
    relicCatalog: supportCatalog,
    holdings: supportNonDamageSetHolding,
    inputs,
    totalCache: supportCache,
  });
  assert(
    supportCache.size === cacheSizeWithSupport &&
      supportCacheRanking.baselineTotal === 1000,
    "support relic in a non-damage set reuses all cached damage totals",
  );

  // Held relic's own realm gate still suppresses its set points.
  const ownRealmGatedRelic = makeFamilyEntry(
    {
      relicId: 31,
      name: "Own-Gated Relic",
      requiredRealmId: 999,
      relicSetId: 1,
    },
    { Silver: [], Gold: [] },
  );
  const ownGateCatalog = makeCatalog([ownRealmGatedRelic], [supremacySet]);
  assert(
    (relicSetPointsForHoldings(
      ownGateCatalog,
      [{ relicId: 31, tier: "Gold" }],
      applyContext,
    ).get(1) ?? 0) === 0,
    "held relic invalid under its own realm gate contributes no set points",
  );

  // Ranking includes active set effects in baseline and candidate totals.
  const baselineRanking = computeRelicRanking({
    teamData,
    damageDealerAwakenerIds: [1],
    relicCatalog: catalog,
    holdings: [
      { relicId: 1, tier: "Silver" },
      { relicId: 2, tier: "Gold" },
      { relicId: 3, tier: "Silver" },
    ],
    inputs,
  });
  assert(
    baselineRanking.baselineTotal === 1100,
    `4-point baseline includes 10% 3-set effect (got ${baselineRanking.baselineTotal})`,
  );
  const upgradeToSix = baselineRanking.ranked.find(
    (row) => row.entry.relicId === 4,
  );
  assert(
    upgradeToSix?.total === 1400,
    `candidate crossing to 6 points uses 6-point effect (got ${upgradeToSix?.total})`,
  );
  assert(
    upgradeToSix != null &&
      Math.abs((upgradeToSix.percentIncrease ?? 0) - (300 / 1100) * 100) < 1e-9,
    "percent increase is marginal over set-effect baseline",
  );

  // Effect grouping must separate identical relic-row changes when their set
  // threshold crossings differ.
  const setOne: RelicSetDefinition = {
    setId: 10,
    name: "Set One",
    isDamage: true,
    requiredRealmId: null,
    requiredRealmId2: null,
    bonuses: [
      { relicRequirement: 3, manifestations: [ampRow(9401, 0.5)] },
    ],
  };
  const setTwo: RelicSetDefinition = {
    setId: 11,
    name: "Set Two",
    isDamage: true,
    requiredRealmId: null,
    requiredRealmId2: null,
    bonuses: [
      { relicRequirement: 3, manifestations: [ampRow(9402, 0.8)] },
    ],
  };
  const sameRelicRow = (id: number): RelicRtmRow[] => [
    makeRtmRow({
      id,
      tagId: ampTag.id,
      tagName: ampTag.tagName,
      valueScalar: 0.05,
      isPercent: true,
    }),
  ];
  const groupCatalog = makeCatalog(
    [
      makeFamilyEntry(
        { relicId: 41, name: "Held One", relicSetId: 10 },
        { Silver: [], Gold: [] },
      ),
      makeFamilyEntry(
        { relicId: 42, name: "Held Two", relicSetId: 11 },
        { Silver: [], Gold: [] },
      ),
      makeFamilyEntry(
        { relicId: 43, name: "Candidate One", relicSetId: 10 },
        { Silver: sameRelicRow(9501), Gold: sameRelicRow(9501) },
      ),
      makeFamilyEntry(
        { relicId: 44, name: "Candidate Two", relicSetId: 11 },
        { Silver: sameRelicRow(9502), Gold: sameRelicRow(9502) },
      ),
    ],
    [setOne, setTwo],
  );
  const groupHoldings: RelicHolding[] = [
    { relicId: 41, tier: "Gold" },
    { relicId: 42, tier: "Gold" },
  ];
  const groupContext = {
    catalog: groupCatalog,
    applyContext,
    holdings: groupHoldings,
  };
  const groupEligible = computeEligibleRelicCandidates(
    applyContext,
    groupCatalog.entries,
    groupHoldings,
  );
  assert(
    groupEligible.length === 2 &&
      groupEligible.every((candidate) => candidate.tier === "Silver"),
    "grouping fixture exposes the two Silver candidates",
  );
  const noSetContextGroups = groupRelicCandidatesByEffect(
    groupEligible,
    inputs,
  );
  assert(
    [...noSetContextGroups.sizeOf.values()].every((size) => size === 2),
    "without set context identical relic-row changes would group",
  );
  const setGroups = groupRelicCandidatesByEffect(
    groupEligible,
    inputs,
    groupContext,
  );
  assert(
    [...setGroups.sizeOf.values()].every((size) => size === 1),
    "identical relic-row changes crossing different sets are not grouped",
  );
  const setGroupRanking = computeRelicRanking({
    teamData,
    damageDealerAwakenerIds: [1],
    relicCatalog: groupCatalog,
    holdings: groupHoldings,
    inputs,
  });
  const candidateOneRow = setGroupRanking.ranked.find(
    (row) => row.entry.relicId === 43,
  );
  const candidateTwoRow = setGroupRanking.ranked.find(
    (row) => row.entry.relicId === 44,
  );
  assert(
    candidateOneRow?.total === 1550 && candidateTwoRow?.total === 1850,
    `threshold-crossing candidates keep distinct totals (${candidateOneRow?.total}, ${candidateTwoRow?.total})`,
  );
  assert(
    candidateOneRow?.groupSize === 1 && candidateTwoRow?.groupSize === 1,
    "ranking reports separate groups for different set crossings",
  );
}

console.log("\nAll relic smoke checks passed.");
