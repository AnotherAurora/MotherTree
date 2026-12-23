/**
 * Real-data smoke — copied-modifier propagation (Tag 104 Take Effect Again).
 * Run: npx tsx --env-file=.env.local scripts/smoke-copy-modifier-propagation.ts
 * Skips (exit 0) when Supabase env vars are absent.
 */
import {
  computeReviewTagTotals,
} from "../src/lib/path-carver/aggregate-tag-scalars";
import { createManifestationApplyContext } from "../src/lib/path-carver/manifestation-apply";
import {
  buildRelicManifestations,
  type RelicValueInputs,
} from "../src/lib/path-carver/relic-manifestations";
import { computeTotalDamage } from "../src/lib/path-carver/total-damage";
import {
  buildPublicRelicCatalog,
  buildPublicTeamData,
  type PublicTeamCatalog,
} from "../src/lib/public/relic-picker-data";
import type { PublicReadTable } from "../src/lib/public-read/allowlist";
import { fetchAllPublicTable } from "../src/lib/public-read/fetch";
import { createAnonClient } from "../src/lib/supabase/anon";
import { createEmptySlots } from "../src/lib/simulator/types";
import type { TeamData } from "../src/lib/team-data/types";

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`  ok — ${msg}`);
}

function closeTo(actual: number | undefined, expected: number, msg: string): void {
  assert(
    actual != null && Math.abs(actual - expected) < 1e-9,
    `${msg} (got ${actual})`,
  );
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

async function loadCatalog(): Promise<PublicTeamCatalog> {
  const client = createAnonClient();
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

type Setup = {
  catalog: PublicTeamCatalog;
  relicCatalog: ReturnType<typeof buildPublicRelicCatalog>;
  inputs: RelicValueInputs;
};

type EvalResult = {
  total: number;
  totalsByTagId: Map<number, number>;
  steps: ReturnType<typeof computeReviewTagTotals>["steps"];
};

function evaluate(
  setup: Setup,
  awakenerName: string,
  relics: Array<{ name: string; tier: "Silver" | "Gold" }>,
): EvalResult {
  const awakener = setup.catalog.awakeners.find(
    (row) => row.name === awakenerName,
  );
  if (!awakener) throw new Error(`Missing awakener: ${awakenerName}`);
  const slots = createEmptySlots();
  slots[0].awakenerId = awakener.id;
  slots[0].awakenerEnlightenment = 0;
  const base = buildPublicTeamData({ slots, posseId: null }, setup.catalog);
  const byName = new Map(
    setup.relicCatalog.entries.map((entry) => [entry.name, entry]),
  );
  const relicRows = relics.flatMap((relic) => {
    const entry = byName.get(relic.name);
    if (!entry) throw new Error(`Missing relic: ${relic.name}`);
    return buildRelicManifestations(entry, relic.tier, setup.inputs);
  });
  const merged: TeamData = {
    ...base,
    manifestations: [...base.manifestations, ...relicRows],
  };
  const applyContext = createManifestationApplyContext(
    merged.awakeners,
    [awakener.id],
    new Map(),
    merged.realms,
    merged.manifestations,
  );
  const { totalsByTagId, steps } = computeReviewTagTotals(
    merged,
    applyContext,
  );
  const total = computeTotalDamage(totalsByTagId, merged.tagsById).total;
  return { total, totalsByTagId, steps };
}

async function main(): Promise<void> {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  ) {
    console.log(
      "Skipping: NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY not set.",
    );
    return;
  }

  const catalog = await loadCatalog();
  const setup: Setup = {
    catalog,
    relicCatalog: buildPublicRelicCatalog(catalog),
    inputs: { accountLevel: 50, ownedPosseCount: 50, hsr: false },
  };

  console.log("Helot: Catena E0 totals");
  {
    const base = evaluate(setup, "Helot: Catena", []);
    assert(base.total === 19499, `Base total 19499 (got ${base.total})`);

    const stellarGold = evaluate(setup, "Helot: Catena", [
      { name: "Stellar Brew", tier: "Gold" },
    ]);
    assert(
      stellarGold.total === 31146,
      `Stellar Brew Gold total 31146 (got ${stellarGold.total})`,
    );
    closeTo(
      stellarGold.totalsByTagId.get(156),
      1.2,
      "tag 156 Bleed Trigger total = 1.2",
    );
    assert(
      stellarGold.totalsByTagId.get(158) === 22456,
      `tag 158 Bleed Damage = 22456 (got ${stellarGold.totalsByTagId.get(158)})`,
    );
    assert(
      stellarGold.totalsByTagId.get(4) === 10207,
      `tag 4 Bleed = 10207 (got ${stellarGold.totalsByTagId.get(4)})`,
    );
    assert(
      stellarGold.totalsByTagId.get(1) === 4368,
      `tag 1 Active Damage.Strike = 4368 (got ${stellarGold.totalsByTagId.get(1)})`,
    );
    assert(
      stellarGold.totalsByTagId.get(104) === 2,
      `tag 104 = 2 (got ${stellarGold.totalsByTagId.get(104)})`,
    );
    const deferredOp = stellarGold.steps.find(
      (step) =>
        step.kind === "op" &&
        step.tagId === 158 &&
        step.subjectLabel === "Deferred amplify (closure)",
    );
    assert(
      deferredOp != null &&
        deferredOp.kind === "op" &&
        deferredOp.modifierValue === 1.2 &&
        deferredOp.after === 22456,
      "deferred amplify debug shows modifierValue 1.2 → 22456",
    );

    const bloodyGold = evaluate(setup, "Helot: Catena", [
      { name: "Bloody Pebble", tier: "Gold" },
    ]);
    assert(
      bloodyGold.total === 22651,
      `Bloody Pebble Gold total 22651 (got ${bloodyGold.total})`,
    );

    const combined = evaluate(setup, "Helot: Catena", [
      { name: "Stellar Brew", tier: "Gold" },
      { name: "Bloody Pebble", tier: "Gold" },
    ]);
    assert(
      combined.total === 36882,
      `Stellar Brew Gold + Bloody Pebble Gold total 36882 (got ${combined.total})`,
    );
    assert(
      combined.totalsByTagId.get(158) === 28192,
      `combined tag 158 = 28192 (got ${combined.totalsByTagId.get(158)})`,
    );
    const conversionStep = combined.steps.find(
      (step) =>
        step.kind === "special" &&
        step.detail.includes("bleedDamage=2607"),
    );
    assert(
      conversionStep != null,
      "conversion detail shows bleedDamage=2607",
    );
    const convertedAmplify = combined.steps.find(
      (step) =>
        step.kind === "op" &&
        step.tagId === 158 &&
        step.subjectLabel === "Active Damage to Bleed amplify",
    );
    assert(
      convertedAmplify != null &&
        convertedAmplify.kind === "op" &&
        convertedAmplify.after === 5736,
      "amplified converted Bleed Damage = 5736",
    );
  }

  console.log("\nXu E0 + Stellar Brew Gold");
  {
    const xuBase = evaluate(setup, "Xu", []);
    assert(
      xuBase.totalsByTagId.get(157) === 1820,
      `base Xu Poison Damage 1820 unchanged (got ${xuBase.totalsByTagId.get(157)})`,
    );

    const xuGold = evaluate(setup, "Xu", [
      { name: "Stellar Brew", tier: "Gold" },
    ]);
    assert(
      xuGold.totalsByTagId.get(44) === 6.5,
      `tag 44 Poison Trigger total = 6.5 (got ${xuGold.totalsByTagId.get(44)})`,
    );
    assert(
      xuGold.totalsByTagId.get(157) === 2873,
      `tag 157 Poison Damage = 2873 (got ${xuGold.totalsByTagId.get(157)})`,
    );
    assert(
      xuGold.totalsByTagId.get(45) === 0.25,
      `tag 45 = 0.25 (got ${xuGold.totalsByTagId.get(45)})`,
    );
    assert(
      xuGold.totalsByTagId.get(104) === 2,
      `tag 104 = 2 (got ${xuGold.totalsByTagId.get(104)})`,
    );
    const poisonOp = xuGold.steps.find(
      (step) =>
        step.kind === "op" &&
        step.tagId === 157 &&
        step.modifierTagName === "Attacker.Poison Trigger",
    );
    assert(
      poisonOp != null &&
        poisonOp.kind === "op" &&
        poisonOp.modifierValue === 6.5 &&
        poisonOp.after === 2873,
      "Poison Damage debug shows modifierValue 6.5 → 2873",
    );
  }

  console.log("\nAll copy-modifier propagation checks passed.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
