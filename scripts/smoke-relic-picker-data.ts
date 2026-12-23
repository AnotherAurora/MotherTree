/**
 * Relic Picker data/loader smoke.
 * Run: npm run smoke:relic-picker-data
 *
 * 1) Selection validation (pure, rejects malformed input before Supabase reads)
 * 2) Selection-scoped team data parity vs the full-catalog build
 * 3) Live relic catalog parity vs the prior combined action path
 * 4) Page supported-awakener ids parity with the full-table computation
 * 5) Live import name-map parity
 * 6) Row/byte + local timing logs for the optimized reads
 *
 * Live checks skip (exit 0) when Supabase env vars are absent.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/database.types";
import type { PublicReadTable } from "../src/lib/public-read/allowlist";
import { resetPublicReadCacheForTests } from "../src/lib/public-read/cache";
import {
  fetchAllPublicTable,
  fetchPublicTableQuery,
} from "../src/lib/public-read/fetch";
import {
  buildPublicRelicCatalog,
  buildPublicTeamData,
  buildSupportedAwakenerIds,
  validatePublicTeamSelection,
  type PublicRelicCatalogSource,
  type PublicTeamCatalog,
  type PublicTeamSelection,
} from "../src/lib/public/relic-picker-data";
import {
  loadPublicRelicCatalogData,
  loadPublicRelicPickerTeamDataForSelection,
  loadPublicTeamCatalogForSelection,
  loadPublicTeamImportNameMaps,
} from "../src/lib/public/relic-picker-loader";
import { createAnonClient } from "../src/lib/supabase/anon";
import { createEmptySlots } from "../src/lib/simulator/types";
import { buildMotherTreeNameMaps } from "../src/lib/team-import/resolve-to-mothertree";
import { createManifestationApplyContext } from "../src/lib/path-carver/manifestation-apply";
import {
  buildRelicSetCards,
  type RelicCatalogEntry,
  type RelicSetDefinition,
} from "../src/lib/path-carver/relic-manifestations";
import {
  getRelicSetDescription,
  hasComputedRelicSetArg,
  RELIC_SET_DESCRIPTIONS,
  renderRelicSetBonusDescription,
  renderRelicSetDescriptionText,
} from "../src/lib/path-carver/relic-set-descriptions";
import type { Awakener } from "../src/lib/team-data/types";

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`  ok — ${msg}`);
}

function assertThrows(fn: () => unknown, pattern: RegExp, msg: string): void {
  let threw = false;
  try {
    fn();
  } catch (error) {
    threw = true;
    const text = error instanceof Error ? error.message : String(error);
    if (!pattern.test(text)) {
      throw new Error(`FAIL: ${msg} (unexpected error: ${text})`);
    }
  }
  if (!threw) throw new Error(`FAIL: ${msg} (did not throw)`);
  console.log(`  ok — ${msg}`);
}

function bytesOf(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value));
}

function emptySlot() {
  return createEmptySlots(1)[0]!;
}

const TABLES: PublicReadTable[] = [
  "awakener",
  "awakener_tag_manifestation",
  "awakener_local_manifestation_interaction",
  "wheel",
  "wheel_tag_manifestation",
  "covenant",
  "covenant_tag_manifestation",
  "covenant_stat_set",
  "posse",
  "posse_tag_manifestation",
  "realm",
  "realm_tag_manifestation",
  "tag",
  "tag_default_interaction",
  "copy_provider_group_member",
  "relic",
  "relic_set",
  "relic_set_tag_manifestation",
  "relic_tag_manifestation",
];

async function loadFullCatalog(
  client: SupabaseClient<Database>,
): Promise<PublicTeamCatalog> {
  const entries = await Promise.all(
    TABLES.map(async (table) => {
      const result = await fetchAllPublicTable(table, { client });
      if (!result.success) throw new Error(`${table}: ${result.error}`);
      return [table, result.data] as const;
    }),
  );
  const byTable = new Map(entries);
  return {
    awakeners: byTable.get("awakener")!,
    awakenersManifestations: byTable.get("awakener_tag_manifestation")!,
    awakenersLocalInteractions: byTable.get(
      "awakener_local_manifestation_interaction",
    )!,
    wheels: byTable.get("wheel")!,
    wheelManifestations: byTable.get("wheel_tag_manifestation")!,
    covenants: byTable.get("covenant")!,
    covenantManifestations: byTable.get("covenant_tag_manifestation")!,
    covenantStatSets: byTable.get("covenant_stat_set")!,
    posses: byTable.get("posse")!,
    posseManifestations: byTable.get("posse_tag_manifestation")!,
    realms: byTable.get("realm")!,
    realmManifestations: byTable.get("realm_tag_manifestation")!,
    tags: byTable.get("tag")!,
    defaultInteractions: byTable.get("tag_default_interaction")!,
    copyProviderMembers: byTable.get("copy_provider_group_member")!,
    relics: byTable.get("relic")!,
    relicSets: byTable.get("relic_set")!,
    relicSetManifestations: byTable.get("relic_set_tag_manifestation")!,
    relicManifestations: byTable.get("relic_tag_manifestation")!,
  } as unknown as PublicTeamCatalog;
}

function selectionValidationChecks(): void {
  console.log("1) Selection validation (pure)");
  const empty = emptySlot();
  const valid: PublicTeamSelection = {
    slots: [
      {
        ...empty,
        awakenerId: 1,
        wheel1Id: 2,
        wheel2Id: 3,
        covenantId: 4,
        covenantStatSetId: 5,
        awakenerEnlightenment: 999,
      },
    ],
    posseId: 6,
  };
  const validated = validatePublicTeamSelection(valid);
  assert(validated.slots.length === 1, "accepts a valid selection");
  assert(
    validated.slots[0]?.awakenerEnlightenment === 15,
    "clamps awakenerEnlightenment to the max breakpoint",
  );

  assertThrows(
    () =>
      validatePublicTeamSelection({
        slots: [empty, empty, empty, empty, empty],
        posseId: null,
      }),
    /at most 4 slots/,
    "rejects >4 slots",
  );
  for (const [field, value] of [
    ["awakenerId", 1.5],
    ["wheel1Id", "2"],
    ["wheel2Id", 0],
    ["covenantId", -1],
    ["covenantStatSetId", Number.POSITIVE_INFINITY],
  ] as const) {
    assertThrows(
      () =>
        validatePublicTeamSelection({
          slots: [{ ...empty, [field]: value }],
          posseId: null,
        }),
      /expected null or a positive integer/,
      `rejects invalid slot.${field}`,
    );
  }
  assertThrows(
    () => validatePublicTeamSelection({ slots: [], posseId: 2.5 }),
    /expected null or a positive integer/,
    "rejects invalid posseId",
  );
  assertThrows(
    () => validatePublicTeamSelection({ slots: [] }),
    /expected null or a positive integer/,
    "rejects missing posseId",
  );
}

function catalogBuilderChecks(): void {
  console.log("\n1b) Tiered relic catalog builder (pure)");
  const baseManifestation = {
    tag_id: 100,
    trigger_condition: null,
    value_scalar: 1,
    instance_count: 1,
    kind: "fixed" as const,
    base_formula: null,
    target_type: "aoe" as const,
    dependency_stat: null,
    is_accumulating: false,
    is_ignored: false,
  };
  const source: PublicRelicCatalogSource = {
    relics: [
      {
        id: 1,
        name: "Complete Gold Family",
        tier: "Gold",
        required_realm1: null,
        required_realm2: null,
        is_damage: true,
        relic_set_id: 1,
      },
      {
        id: 2,
        name: "Missing Silver",
        tier: "Gold",
        required_realm1: null,
        required_realm2: null,
        is_damage: true,
        relic_set_id: 1,
      },
      {
        id: 3,
        name: "Missing Gold",
        tier: "Gold",
        required_realm1: null,
        required_realm2: null,
        is_damage: true,
        relic_set_id: 1,
      },
      {
        id: 4,
        name: "Cursed Family",
        tier: "Cursed",
        required_realm1: null,
        required_realm2: null,
        is_damage: true,
        relic_set_id: 1,
      },
      {
        id: 5,
        name: "Missing Cursed",
        tier: "Cursed",
        required_realm1: null,
        required_realm2: null,
        is_damage: true,
        relic_set_id: 1,
      },
      {
        id: 6,
        name: "Zero Row Gold Family",
        tier: "Gold",
        required_realm1: null,
        required_realm2: null,
        is_damage: false,
        relic_set_id: 1,
      },
      {
        id: 7,
        name: "Zero Row Cursed Family",
        tier: "Cursed",
        required_realm1: null,
        required_realm2: null,
        is_damage: false,
        relic_set_id: 1,
      },
    ],
    relicSets: [
      {
        id: 1,
        name: "Test Set",
        is_damage: true,
        required_realm1: null,
        required_realm2: null,
      },
    ],
    relicSetManifestations: [
      {
        ...baseManifestation,
        id: 101,
        relic_set_id: 1,
        relic_requirement: 3,
        metadata: "3-set bonus",
      },
      {
        ...baseManifestation,
        id: 102,
        relic_set_id: 1,
        relic_requirement: 6,
        metadata: "6-set bonus",
      },
    ],
    relicManifestations: [
      {
        ...baseManifestation,
        id: 11,
        relic_id: 1,
        tier: "Silver",
        value_scalar: 0.5,
      },
      {
        ...baseManifestation,
        id: 12,
        relic_id: 1,
        tier: "Gold",
        value_scalar: 1,
      },
      {
        ...baseManifestation,
        id: 13,
        relic_id: 1,
        tier: "Silver",
        value_scalar: 99,
        is_ignored: true,
      },
      {
        ...baseManifestation,
        id: 21,
        relic_id: 2,
        tier: "Gold",
        value_scalar: 1,
      },
      {
        ...baseManifestation,
        id: 31,
        relic_id: 3,
        tier: "Silver",
        value_scalar: 0.5,
      },
      {
        ...baseManifestation,
        id: 41,
        relic_id: 4,
        tier: "Cursed",
        value_scalar: 2,
      },
      {
        ...baseManifestation,
        id: 51,
        relic_id: 5,
        tier: "Silver",
        value_scalar: 0.5,
      },
    ],
    tags: [{ id: 100, tag_name: "Support.Test", is_percent: false }],
  };

  const catalog = buildPublicRelicCatalog(source);
  assert(
    catalog.entries.length === 4 &&
      catalog.entries.some((entry) => entry.relicId === 1) &&
      catalog.entries.some((entry) => entry.relicId === 4) &&
      catalog.entries.some((entry) => entry.relicId === 6) &&
      catalog.entries.some((entry) => entry.relicId === 7),
    "keeps complete families and zero-row Gold/Cursed families",
  );
  assert(
    [2, 3, 5].every(
      (relicId) => !catalog.entries.some((entry) => entry.relicId === relicId),
    ),
    "still excludes partial families missing Silver/Gold/Cursed rows",
  );
  const zeroGold = catalog.entries.find((entry) => entry.relicId === 6)!;
  assert(
    zeroGold.variants.Silver?.manifestations.length === 0 &&
      zeroGold.variants.Gold?.manifestations.length === 0,
    "zero-row Gold family gets empty Silver and Gold variants",
  );
  const zeroCursed = catalog.entries.find((entry) => entry.relicId === 7)!;
  assert(
    zeroCursed.variants.Cursed?.manifestations.length === 0 &&
      zeroCursed.variants.Silver == null &&
      zeroCursed.variants.Gold == null,
    "zero-row Cursed family gets an empty Cursed variant only",
  );
  const goldFamily = catalog.entries.find((entry) => entry.relicId === 1)!;
  assert(
    goldFamily.variants.Silver?.manifestations.length === 1 &&
      goldFamily.variants.Silver?.manifestations[0]?.valueScalar === 0.5 &&
      goldFamily.variants.Gold?.manifestations[0]?.valueScalar === 1,
    "keeps Silver/Gold rows separate and drops ignored rows",
  );
  assert(
    goldFamily.relicSetId === 1,
    "carries the relic set membership on each family",
  );
  const cursedFamily = catalog.entries.find((entry) => entry.relicId === 4)!;
  assert(
    cursedFamily.variants.Cursed?.manifestations[0]?.valueScalar === 2 &&
      cursedFamily.variants.Silver == null &&
      cursedFamily.variants.Gold == null,
    "Cursed family owns only its Cursed variant",
  );
  assert(
    catalog.sets.length === 1 &&
      catalog.sets[0]?.name === "Test Set" &&
      catalog.sets[0]?.bonuses.length === 2 &&
      catalog.sets[0]?.bonuses[0]?.relicRequirement === 3 &&
      catalog.sets[0]?.bonuses[1]?.relicRequirement === 6,
    "builds set definitions with 3/6 bonus rows keyed by requirement",
  );
}

function relicSetDescriptionChecks(): void {
  console.log("\n1c) Bundled SKeyDB relic set descriptions (pure)");
  assert(
    RELIC_SET_DESCRIPTIONS.sets.length === 16,
    "bundled snapshot contains 16 sets",
  );
  assert(
    RELIC_SET_DESCRIPTIONS.sets.every(
      (set) =>
        set.bonuses.length === 2 &&
        set.bonuses[0]?.points === 3 &&
        set.bonuses[1]?.points === 6,
    ),
    "every bundled set has 3- and 6-point bonuses",
  );
  const inputs = { accountLevel: 50, ownedPosseCount: 50, hsr: false };
  assert(
    getRelicSetDescription("Execution", 3) != null &&
      getRelicSetDescription("  execution ", 3) ===
        getRelicSetDescription("Execution", 3),
    "description lookup normalizes name case and whitespace",
  );
  assert(
    getRelicSetDescription("Missing Set", 3) === null,
    "unknown set has no bundled description",
  );

  const flat = (view: ReturnType<typeof renderRelicSetBonusDescription>) =>
    view.segments.map((segment) => segment.text).join("");
  const execThree = renderRelicSetBonusDescription({
    setName: "Execution",
    points: 3,
    inputs,
  });
  const execSix = renderRelicSetBonusDescription({
    setName: "Execution",
    points: 6,
    inputs,
  });
  const execThreeHsr = renderRelicSetBonusDescription({
    setName: "Execution",
    points: 3,
    inputs: { ...inputs, hsr: true },
  });
  const execSixHsr = renderRelicSetBonusDescription({
    setName: "Execution",
    points: 6,
    inputs: { ...inputs, hsr: true },
  });
  assert(
    flat(execThree) === "At turn start, gain 26 STR." &&
      flat(execSix) === "At turn start, gain 77 STR.",
    "Execution resolves 26/77 at Lv 50 / Posse 50 (no HSR)",
  );
  assert(
    flat(execThreeHsr) === "At turn start, gain 52 STR." &&
      flat(execSixHsr) === "At turn start, gain 154 STR.",
    "Execution HSR doubles computed values after ceil (52/154)",
  );
  assert(
    execThree.segments.some(
      (segment) => segment.type === "value" && segment.text === "26",
    ) &&
      execThree.segments.some(
        (segment) => segment.type === "keyword" && segment.text === "STR",
      ),
    "resolved arg renders as value segment and {STR} as keyword segment",
  );
  assert(
    execThree.computed &&
      hasComputedRelicSetArg("Execution", 3) &&
      !hasComputedRelicSetArg("Supremacy", 3),
    "hasComputedRelicSetArg detects computed set args",
  );

  const origin = renderRelicSetBonusDescription({
    setName: "Origin",
    points: 3,
    inputs,
  });
  const caro = renderRelicSetBonusDescription({
    setName: "Caro",
    points: 3,
    inputs,
  });
  assert(
    origin.segments.some(
      (segment) => segment.type === "keyword" && segment.text === "Insight",
    ) &&
      !flat(origin).includes("{") &&
      !flat(origin).includes("derived:"),
    "{derived:Insight} renders as clean keyword text without braces",
  );
  assert(
    caro.segments.some(
      (segment) => segment.type === "keyword" && segment.text === "Devour",
    ) &&
      !flat(caro).includes("{") &&
      !flat(caro).includes("overlay:"),
    "{overlay:Devour} renders as clean keyword text without braces",
  );
  assert(
    renderRelicSetDescriptionText("Gain [Arg9].", {}, inputs) ===
      "Gain [Arg9].",
    "unknown arg placeholder is left untouched",
  );

  const fallback = renderRelicSetBonusDescription({
    setName: "Missing Set",
    points: 3,
    inputs,
    fallbackText: "Metadata label",
  });
  assert(
    fallback.usedFallback &&
      fallback.segments.length === 1 &&
      fallback.segments[0]?.text === "Metadata label",
    "missing description falls back to metadata labels",
  );
  const unavailable = renderRelicSetBonusDescription({
    setName: "Missing Set",
    points: 3,
    inputs,
  });
  assert(
    unavailable.usedFallback &&
      unavailable.segments.length === 1 &&
      unavailable.segments[0]?.text === "Description unavailable.",
    "missing description without labels shows unavailable text",
  );
}

function relicSetCardsChecks(): void {
  console.log("\n1d) Relic Set sidebar cards (pure)");
  const realms = [
    { id: 1, name: "Alpha", replace: null },
    { id: 2, name: "Beta", replace: null },
  ];
  const applyContext = createManifestationApplyContext(
    [{ id: 1, realmId: 1 } as Awakener],
    [1],
    new Map(),
    realms,
    [],
  );
  const emptyVariants = () => ({
    Silver: { tier: "Silver" as const, manifestations: [] },
    Gold: { tier: "Gold" as const, manifestations: [] },
  });
  const makeEntry = (
    relicId: number,
    name: string,
    relicSetId: number,
    extra: Partial<RelicCatalogEntry> = {},
  ): RelicCatalogEntry => ({
    relicId,
    name,
    tier: "Gold",
    requiredRealmId: null,
    requiredRealmId2: null,
    isDamage: true,
    relicSetId,
    variants: emptyVariants(),
    ...extra,
  });
  const makeSet = (
    setId: number,
    name: string,
    extra: Partial<RelicSetDefinition> = {},
  ): RelicSetDefinition => ({
    setId,
    name,
    isDamage: true,
    requiredRealmId: null,
    requiredRealmId2: null,
    bonuses: [],
    ...extra,
  });
  const catalog = {
    entries: [
      makeEntry(101, "Zeta Relic", 2, { isDamage: false }),
      makeEntry(102, "Alpha Relic", 2),
      makeEntry(103, "Held Relic", 2),
      makeEntry(104, "Locked Relic", 2, { requiredRealmId: 2 }),
      makeEntry(105, "Alpha Set Relic", 1),
      makeEntry(106, "Aardvark Relic", 4),
      makeEntry(107, "Hidden Set Relic", 3),
    ],
    sets: [
      makeSet(1, "Alpha Set"),
      makeSet(2, "Beta Set", { isDamage: false }),
      makeSet(3, "Locked Set", { requiredRealmId: 2 }),
      makeSet(4, "Aardvark Set"),
    ],
  };
  const holdings = [
    { relicId: 102, tier: "Gold" as const },
    { relicId: 103, tier: "Silver" as const },
    { relicId: 104, tier: "Gold" as const },
    { relicId: 105, tier: "Silver" as const },
    { relicId: 106, tier: "Silver" as const },
  ];
  const result = buildRelicSetCards({
    catalog,
    holdings,
    applyContext,
  });
  assert(
    result.cards.length === 3 &&
      result.hiddenSetCount === 1 &&
      result.hiddenSetNames[0] === "Locked Set",
    "filters out sets failing the set realm gate and reports hidden sets",
  );
  assert(
    result.cards.map((card) => card.name).join(",") ===
      "Beta Set,Aardvark Set,Alpha Set",
    "sorts cards by points desc, held count desc, name asc",
  );
  const beta = result.cards[0]!;
  assert(
    beta.points === 3 &&
      beta.activeBreakpoint === 3 &&
      beta.nextBreakpoint === 6,
    "Beta Set shows 3 points → 3 active / 6 next",
  );
  assert(
    beta.isDamage === false && beta.effectEnabled === false,
    "non-damage set stays visible with effect disabled",
  );
  assert(
    beta.heldRelicCount === 2,
    "heldRelicCount only counts held families passing their own realm gate",
  );
  assert(
    beta.relics.map((relic) => relic.entry.name).join(",") ===
      "Alpha Relic,Held Relic,Locked Relic,Zeta Relic",
    "relics order held first then unselected (name asc within groups)",
  );
  const lockedRelic = beta.relics.find(
    (relic) => relic.entry.relicId === 104,
  )!;
  assert(
    lockedRelic.realmGateMet === false && lockedRelic.heldTier === "Gold",
    "realm-locked relic keeps its held tier and unmet gate flag",
  );

  // Points above 6 stay actual in the view model (UI caps the progress bar).
  const overSixCatalog = {
    entries: [
      makeEntry(201, "Over A", 10),
      makeEntry(202, "Over B", 10),
      makeEntry(203, "Over C", 10),
      makeEntry(204, "Over D", 10),
    ],
    sets: [makeSet(10, "Over Set")],
  };
  const overSix = buildRelicSetCards({
    catalog: overSixCatalog,
    holdings: [201, 202, 203, 204].map((relicId) => ({
      relicId,
      tier: "Gold" as const,
    })),
    applyContext,
  });
  assert(
    overSix.cards[0]?.points === 8 &&
      overSix.cards[0]?.activeBreakpoint === 6 &&
      overSix.cards[0]?.nextBreakpoint === null &&
      overSix.cards[0]?.heldRelicCount === 4,
    "points above 6 keep actual points with 6 active and no next breakpoint",
  );
}

async function selectionValidationDoesNotReadCheck(): Promise<void> {
  let fromCalled = false;
  const fakeClient = {
    from() {
      fromCalled = true;
      throw new Error("Supabase should not be read for invalid selection");
    },
  } as unknown as SupabaseClient<Database>;
  let errorMessage = "";
  try {
    await loadPublicRelicPickerTeamDataForSelection(
      { slots: [emptySlot(), emptySlot(), emptySlot(), emptySlot(), emptySlot()], posseId: null },
      { client: fakeClient },
    );
  } catch (error) {
    errorMessage = error instanceof Error ? error.message : String(error);
  }
  assert(
    /at most 4 slots/.test(errorMessage) && !fromCalled,
    "invalid selection rejects without reading Supabase",
  );
}

async function main(): Promise<void> {
  console.log("smoke-relic-picker-data\n");
  selectionValidationChecks();
  catalogBuilderChecks();
  relicSetDescriptionChecks();
  relicSetCardsChecks();
  await selectionValidationDoesNotReadCheck();

  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  ) {
    console.log(
      "\nSkipping live checks: NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY not set.",
    );
    return;
  }

  const anon = createAnonClient();
  resetPublicReadCacheForTests();
  const fullCatalog = await loadFullCatalog(anon);
  if (
    fullCatalog.awakeners.length === 0 ||
    fullCatalog.wheels.length < 2 ||
    fullCatalog.covenants.length === 0
  ) {
    console.log("Skipping live parity checks: not enough catalog rows.");
    return;
  }

  const fullCatalogArrays: readonly (readonly unknown[])[] = [
    fullCatalog.awakeners,
    fullCatalog.awakenersManifestations,
    fullCatalog.awakenersLocalInteractions,
    fullCatalog.wheels,
    fullCatalog.wheelManifestations,
    fullCatalog.covenants,
    fullCatalog.covenantManifestations,
    fullCatalog.covenantStatSets,
    fullCatalog.posses,
    fullCatalog.posseManifestations,
    fullCatalog.realms,
    fullCatalog.realmManifestations,
    fullCatalog.tags,
    fullCatalog.defaultInteractions,
    fullCatalog.copyProviderMembers,
    fullCatalog.relics,
    fullCatalog.relicSets,
    fullCatalog.relicSetManifestations,
    fullCatalog.relicManifestations,
  ];
  const fullRows = fullCatalogArrays.reduce(
    (sum, data) => ({
      rows: sum.rows + data.length,
      bytes: sum.bytes + bytesOf(data),
    }),
    { rows: 0, bytes: 0 },
  );
  console.log(
    `\nFull catalog baseline: ${fullRows.rows} rows / ${Math.round(fullRows.bytes / 1024)} KB`,
  );

  const awakeners = fullCatalog.awakeners;
  const wheels = fullCatalog.wheels;
  const covenants = fullCatalog.covenants;
  const statSets = fullCatalog.covenantStatSets;
  const posses = fullCatalog.posses;
  const empty = emptySlot();

  const oneSlot: PublicTeamSelection = {
    slots: [
      {
        ...empty,
        awakenerId: awakeners[0]!.id,
        wheel1Id: wheels[0]!.id,
        wheel2Id: wheels[1]!.id,
        covenantId: covenants[0]!.id,
        covenantStatSetId: statSets[0]?.id ?? null,
        awakenerEnlightenment: 15,
      },
    ],
    posseId: posses[0]?.id ?? null,
  };

  const fourSlotSlots = createEmptySlots();
  awakeners.slice(0, 4).forEach((awakener, index) => {
    const slot = fourSlotSlots[index]!;
    slot.awakenerId = awakener.id;
    slot.wheel1Id = wheels[(index * 2) % wheels.length]!.id;
    slot.wheel2Id = wheels[(index * 2 + 1) % wheels.length]!.id;
    slot.covenantId = covenants[index % covenants.length]!.id;
    slot.covenantStatSetId =
      statSets[(index + 1) % Math.max(statSets.length, 1)]?.id ?? null;
    slot.awakenerEnlightenment = [0, 3, 7, 15][index]!;
  });
  const fourSlot: PublicTeamSelection = {
    slots: fourSlotSlots,
    posseId: posses[posses.length - 1]?.id ?? null,
  };

  const selections: [string, PublicTeamSelection][] = [
    ["empty", { slots: [], posseId: null }],
    ["1-slot with gear + posse", oneSlot],
    ["4-slot with gear + posse", fourSlot],
  ];

  console.log("\n2) Selection-scoped team data parity");
  for (const [label, selection] of selections) {
    const expected = buildPublicTeamData(selection, fullCatalog);
    const actual = await loadPublicRelicPickerTeamDataForSelection(selection, {
      client: anon,
    });
    assert(
      JSON.stringify(actual) === JSON.stringify(expected),
      `${label}: TeamData identical to full-catalog build`,
    );
  }

  console.log("\n3) Live relic catalog parity");
  const expectedCatalog = buildPublicRelicCatalog(fullCatalog);
  const tCatalogStart = performance.now();
  const actualCatalog = await loadPublicRelicCatalogData({ client: anon });
  const tCatalogMs = performance.now() - tCatalogStart;
  assert(
    JSON.stringify(actualCatalog) === JSON.stringify(expectedCatalog),
    "loadPublicRelicCatalog rows match previous combined path",
  );
  assert(
    actualCatalog.entries.every((entry) =>
      entry.tier === "Gold"
        ? entry.variants.Silver != null && entry.variants.Gold != null
        : entry.tier === "Cursed"
          ? entry.variants.Cursed != null
          : false,
    ),
    "live catalog carries complete tier variants (including projected tier)",
  );
  assert(
    actualCatalog.entries.every(
      (entry) => entry.relicSetId != null,
    ) && actualCatalog.sets.length === 16,
    "live catalog carries 16 relic sets and set membership for every family",
  );
  const silverFamilies = actualCatalog.entries.filter(
    (entry) => entry.variants.Silver != null,
  ).length;
  const goldFamilies = actualCatalog.entries.filter(
    (entry) => entry.variants.Gold != null,
  ).length;
  const cursedFamilies = actualCatalog.entries.filter(
    (entry) => entry.variants.Cursed != null,
  ).length;
  console.log(
    `  catalog: ${actualCatalog.entries.length} entries (${silverFamilies} Silver / ${goldFamilies} Gold / ${cursedFamilies} Cursed variants), ${actualCatalog.sets.length} sets / ${Math.round(bytesOf(actualCatalog) / 1024)} KB serialized (${tCatalogMs.toFixed(1)} ms incl. network)`,
  );

  console.log("\n4) Page supportedAwakenerIds parity");
  resetPublicReadCacheForTests();
  const supportedQuery = await fetchPublicTableQuery(
    "awakener_tag_manifestation",
    {
      columns: ["awakener_id", "verified"] as const,
      filters: [{ column: "verified", operator: "eq", value: true }],
      cache: false,
      client: anon,
    },
  );
  assert(supportedQuery.success, "lightweight ATM projection succeeded");
  if (!supportedQuery.success) return;
  const supportedIds = [
    ...buildSupportedAwakenerIds(supportedQuery.data),
  ].sort((a, b) => a - b);
  const expectedSupportedIds = [
    ...buildSupportedAwakenerIds(fullCatalog.awakenersManifestations),
  ].sort((a, b) => a - b);
  assert(
    JSON.stringify(supportedIds) === JSON.stringify(expectedSupportedIds),
    "supportedAwakenerIds matches full-table computation",
  );
  console.log(
    `  supported ATM projection: ${supportedQuery.data.length} rows / ${bytesOf(supportedQuery.data)} bytes`,
  );

  console.log("\n5) Live import name-map parity");
  const liveMaps = await loadPublicTeamImportNameMaps({ client: anon });
  const expectedMaps = buildMotherTreeNameMaps({
    awakeners: fullCatalog.awakeners.map((a) => ({
      value: a.id,
      label: a.name ?? `#${a.id}`,
    })),
    wheels: fullCatalog.wheels.map((w) => ({
      value: w.id,
      label: w.name ?? `#${w.id}`,
    })),
    covenants: fullCatalog.covenants.map((c) => ({
      value: c.id,
      label: c.name ?? `#${c.id}`,
    })),
    posses: fullCatalog.posses.map((p) => ({
      value: p.id,
      label: p.name ?? `#${p.id}`,
    })),
  });
  const mapPairs = (map: Map<string, number>) =>
    JSON.stringify([...map.entries()].sort(([a], [b]) => a.localeCompare(b)));
  for (const key of [
    "awakenerByName",
    "wheelByName",
    "covenantByName",
    "posseByName",
  ] as const) {
    assert(
      mapPairs(liveMaps[key]) === mapPairs(expectedMaps[key]),
      `${key} matches full-catalog map`,
    );
  }

  console.log("\n6) Cold selection-scoped team read metrics");
  resetPublicReadCacheForTests();
  const teamReadStart = performance.now();
  const scopedCatalog = await loadPublicTeamCatalogForSelection(fourSlot, {
    client: anon,
  });
  const teamReadMs = performance.now() - teamReadStart;
  const buildStart = performance.now();
  const teamData = buildPublicTeamData(fourSlot, scopedCatalog);
  const buildMs = performance.now() - buildStart;

  const scopedRows: [string, readonly unknown[]][] = [
    ["awakener", scopedCatalog.awakeners],
    ["awakener_tag_manifestation", scopedCatalog.awakenersManifestations],
    ["wheel", scopedCatalog.wheels],
    ["wheel_tag_manifestation", scopedCatalog.wheelManifestations],
    ["covenant", scopedCatalog.covenants],
    ["covenant_tag_manifestation", scopedCatalog.covenantManifestations],
    ["covenant_stat_set", scopedCatalog.covenantStatSets],
    ["posse", scopedCatalog.posses],
    ["posse_tag_manifestation", scopedCatalog.posseManifestations],
    ["awakener_local_manifestation_interaction", scopedCatalog.awakenersLocalInteractions],
  ];
  let scopedRowCount = 0;
  let scopedBytes = 0;
  for (const [table, rows] of scopedRows) {
    const bytes = bytesOf(rows);
    scopedRowCount += rows.length;
    scopedBytes += bytes;
    console.log(
      `  ${table}: ${rows.length} rows / ${Math.round(bytes / 1024)} KB`,
    );
  }
  console.log(
    `  scoped team catalog: ${scopedRowCount} rows / ${Math.round(scopedBytes / 1024)} KB` +
      ` (vs full ${fullRows.rows} rows / ${Math.round(fullRows.bytes / 1024)} KB)`,
  );
  console.log(
    `  cold-ish read ${teamReadMs.toFixed(1)} ms (incl. network), ` +
      `buildPublicTeamData ${buildMs.toFixed(1)} ms, TeamData ${Math.round(bytesOf(teamData) / 1024)} KB`,
  );

  resetPublicReadCacheForTests();
  console.log("\nAll smoke-relic-picker-data checks passed.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
