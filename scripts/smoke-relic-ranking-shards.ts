/**
 * Sharded ranking parity smoke.
 * Run: npm run smoke:relic-ranking-shards
 *
 * The Relic Picker runs its candidate sweep across a pool of Web Workers. Each
 * worker evaluates a disjoint subset of candidates with its own total cache via
 * `computeRelicCandidateTotals`. This asserts that merging those shards (and
 * sorting with the shared comparator) reproduces the single-shard and
 * sequential `computeRelicRanking` results for add, upgrade, downgrade-source,
 * and Cursed holdings states.
 * Skips (exit 0) when Supabase env vars are absent.
 */
import {
  candidateRefOf,
  compareRelicRankingRows,
  computeEligibleRelicCandidates,
  computeRelicCandidateTotals,
  computeRelicRanking,
  createRelicRankingContext,
  type RelicCandidate,
  type RelicRankingRow,
} from "../src/lib/path-carver/relic-candidates";
import {
  deselectRelicHolding,
  relicCandidateKey,
  type RelicCandidateRef,
  type RelicHolding,
} from "../src/lib/path-carver/relic-holdings";
import {
  relicDamageStateKey,
  type RelicCatalog,
  type RelicValueInputs,
} from "../src/lib/path-carver/relic-manifestations";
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
}

/** Candidate subset size kept small so the smoke stays well under the 1-minute mark. */
const CANDIDATE_LIMIT = 4;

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

type SweepArgs = {
  teamData: TeamData;
  damageDealerAwakenerIds: number[];
  relicCatalog: RelicCatalog;
  holdings: RelicHolding[];
  inputs: RelicValueInputs;
};

/** Reference: one call over all subset candidates (single worker). */
function referenceRows(
  args: SweepArgs & { candidates: RelicCandidateRef[] },
): { baselineTotal: number | null; rows: Map<string, number> } {
  const { teamData, damageDealerAwakenerIds, relicCatalog } = args;
  const { applyContext } = createRelicRankingContext(
    teamData,
    damageDealerAwakenerIds,
  );
  const eligible = computeEligibleRelicCandidates(
    applyContext,
    relicCatalog.entries,
    args.holdings,
  );
  const result = computeRelicCandidateTotals({
    teamData,
    applyContext,
    relicCatalog,
    eligibleCandidates: eligible.map(candidateRefOf),
    holdings: args.holdings,
    candidates: args.candidates,
    inputs: args.inputs,
    totalCache: new Map(),
    includeBaseline: true,
  });
  const rows = new Map<string, number>();
  for (const row of result.rows) rows.set(relicCandidateKey(row), row.total);
  return { baselineTotal: result.baselineTotal, rows };
}

/** Mimic the worker pool: partition candidates across N workers, merge rows. */
function shardedRows(
  args: SweepArgs & { candidates: RelicCandidateRef[]; shardCount: number },
): { baselineTotal: number | null; rows: Map<string, number> } {
  const { teamData, damageDealerAwakenerIds, relicCatalog, candidates } = args;
  const { applyContext } = createRelicRankingContext(
    teamData,
    damageDealerAwakenerIds,
  );
  const eligible = computeEligibleRelicCandidates(
    applyContext,
    relicCatalog.entries,
    args.holdings,
  );
  const eligibleCandidates = eligible.map(candidateRefOf);

  const shards: RelicCandidateRef[][] = Array.from(
    { length: args.shardCount },
    () => [],
  );
  candidates.forEach((candidate, index) => {
    shards[index % args.shardCount].push(candidate);
  });

  let baselineTotal: number | null = null;
  const rows = new Map<string, number>();
  shards.forEach((shard, index) => {
    const result = computeRelicCandidateTotals({
      teamData,
      applyContext,
      relicCatalog,
      eligibleCandidates,
      holdings: args.holdings,
      candidates: shard,
      inputs: args.inputs,
      totalCache: new Map(),
      includeBaseline: index === 0,
    });
    if (result.baselineTotal != null) baselineTotal = result.baselineTotal;
    for (const row of result.rows) {
      rows.set(relicCandidateKey(row), row.total);
    }
  });
  return { baselineTotal, rows };
}

function rankedFromRows(
  candidates: RelicCandidate[],
  baselineTotal: number | null,
  rows: Map<string, number>,
): RelicRankingRow[] {
  const baseline = baselineTotal ?? 0;
  const ranked: RelicRankingRow[] = [];
  for (const candidate of candidates) {
    const total = rows.get(candidate.candidateKey);
    if (total == null) continue;
    ranked.push({
      entry: candidate.entry,
      tier: candidate.tier,
      replacedTier: candidate.replacedTier,
      candidateKey: candidate.candidateKey,
      total,
      percentIncrease:
        baseline > 0 ? ((total - baseline) / baseline) * 100 : null,
    });
  }
  ranked.sort(compareRelicRankingRows);
  return ranked;
}

function assertRankedEqual(
  actual: readonly RelicRankingRow[],
  expected: readonly RelicRankingRow[],
  label: string,
): void {
  assert(
    actual.length === expected.length,
    `${label} length ${actual.length} === ${expected.length}`,
  );
  for (let i = 0; i < actual.length; i += 1) {
    const a = actual[i]!;
    const b = expected[i]!;
    assert(
      a.candidateKey === b.candidateKey &&
        a.total === b.total &&
        a.percentIncrease === b.percentIncrease,
      `${label} #${i} ${a.candidateKey}:${a.total}/${a.percentIncrease} === ` +
        `${b.candidateKey}:${b.total}/${b.percentIncrease}`,
    );
  }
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
  const awakeners = catalog.awakeners.slice(0, 4);
  if (awakeners.length === 0) {
    console.log("Skipping: no awakeners in catalog.");
    return;
  }

  const slots = createEmptySlots();
  awakeners.forEach((awakener, index) => {
    slots[index].awakenerId = awakener.id;
  });
  const posseId = catalog.posses[0]?.id ?? null;
  const teamData = buildPublicTeamData({ slots, posseId }, catalog);
  const relicCatalog = buildPublicRelicCatalog(catalog);
  const damageDealerAwakenerIds = awakeners.map((a) => a.id);
  const inputs = { accountLevel: 50, ownedPosseCount: 50, hsr: false };
  const { applyContext } = createRelicRankingContext(
    teamData,
    damageDealerAwakenerIds,
  );

  const supportEntry = relicCatalog.entries.find((entry) => {
    if (entry.isDamage || entry.relicSetId == null) return false;
    const set = relicCatalog.sets.find((item) => item.setId === entry.relicSetId);
    return set != null && !set.isDamage;
  });
  if (supportEntry != null) {
    const tier = supportEntry.tier === "Cursed" ? "Cursed" : "Gold";
    const baseKey = relicDamageStateKey({
      catalog: relicCatalog,
      holdings: [],
      applyContext,
      inputs,
    });
    const supportKey = relicDamageStateKey({
      catalog: relicCatalog,
      holdings: [{ relicId: supportEntry.relicId, tier }],
      applyContext,
      inputs,
    });
    assert(
      baseKey === supportKey,
      "support-set relic holding does not change the damage state key",
    );
  }

  const unowned = computeEligibleRelicCandidates(
    applyContext,
    relicCatalog.entries,
    [],
  );
  assert(unowned.length > 0, "expected at least one eligible candidate");

  const firstSilver = unowned.find(
    (candidate) => candidate.tier === "Silver" && candidate.replacedTier === null,
  );
  const firstCursed = unowned.find(
    (candidate) => candidate.tier === "Cursed" && candidate.replacedTier === null,
  );
  const firstGoldHeld = unowned.find(
    (candidate) =>
      candidate.entry.tier === "Gold" &&
      candidate.entry.variants.Gold != null,
  );

  const scenarios: { label: string; holdings: RelicHolding[] }[] = [
    { label: "add", holdings: [] },
  ];
  if (firstSilver != null) {
    const silverHeld: RelicHolding[] = [
      { relicId: firstSilver.entry.relicId, tier: "Silver" },
    ];
    scenarios.push({ label: "upgrade", holdings: silverHeld });
    // Deselecting Gold steps down to Silver, which should offer Gold again.
    const goldHeld: RelicHolding[] = [
      { relicId: firstSilver.entry.relicId, tier: "Gold" },
    ];
    scenarios.push({
      label: "downgrade",
      holdings: deselectRelicHolding(goldHeld, firstSilver.entry.relicId),
    });
  }
  if (firstCursed != null) {
    scenarios.push({
      label: "cursed-held",
      holdings: [{ relicId: firstCursed.entry.relicId, tier: "Cursed" }],
    });
  } else if (firstGoldHeld != null) {
    scenarios.push({
      label: "gold-held",
      holdings: [{ relicId: firstGoldHeld.entry.relicId, tier: "Gold" }],
    });
  }

  let checked = 0;

  for (const scenario of scenarios) {
    const eligible = computeEligibleRelicCandidates(
      applyContext,
      relicCatalog.entries,
      scenario.holdings,
    );
    const candidates = eligible.slice(0, CANDIDATE_LIMIT);
    assert(candidates.length > 0, `${scenario.label}: expected candidate subset`);
    assert(
      candidates.every(
        (candidate) =>
          candidate.tier !== "Gold" ||
          candidate.replacedTier === "Silver" ||
          scenario.holdings.length === 0,
      ),
      `${scenario.label}: Gold candidates replace Silver`,
    );
    const candidateRefs = candidates.map(candidateRefOf);
    const sweepArgs: SweepArgs = {
      teamData,
      damageDealerAwakenerIds,
      relicCatalog,
      holdings: scenario.holdings,
      inputs,
    };
    const reference = referenceRows({ ...sweepArgs, candidates: candidateRefs });
    const expected = rankedFromRows(
      candidates,
      reference.baselineTotal,
      reference.rows,
    );

    // Sequential computeRelicRanking over the same candidate families plus the
    // currently held families (baseline needs their manifestations).
    const miniCatalogById = new Map(
      candidates.map((candidate) => [candidate.entry.relicId, candidate.entry]),
    );
    const catalogById = new Map(
      relicCatalog.entries.map((entry) => [entry.relicId, entry]),
    );
    for (const holding of scenario.holdings) {
      const heldEntry = catalogById.get(holding.relicId);
      if (heldEntry) miniCatalogById.set(heldEntry.relicId, heldEntry);
    }
    const miniEntries = [...miniCatalogById.values()];
    const miniCatalog: RelicCatalog = {
      entries: miniEntries,
      sets: relicCatalog.sets,
    };
    const sequential = computeRelicRanking({
      teamData,
      damageDealerAwakenerIds,
      relicCatalog: miniCatalog,
      holdings: scenario.holdings,
      inputs,
    });
    assertRankedEqual(
      sequential.ranked,
      expected,
      `${scenario.label} sequential`,
    );

    for (const shardCount of [1, 2, 3, 8]) {
      const sharded = shardedRows({
        ...sweepArgs,
        candidates: candidateRefs,
        shardCount,
      });
      const actual = rankedFromRows(
        candidates,
        sharded.baselineTotal,
        sharded.rows,
      );
      assertRankedEqual(
        actual,
        expected,
        `${scenario.label} shards=${shardCount}`,
      );
      checked += actual.length;
    }
  }

  console.log(
    `Sharded parity OK: ${checked} rows across ${scenarios.length} scenarios (${scenarios
      .map((scenario) => scenario.label)
      .join(", ")}).`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
