/**
 * Account-level research curve + relic computed-arg resolution.
 *
 * Source: SKeyDB `dansa/SKeyDB` pinned commit
 * `c8c05ed07db583ab1dbc9930080236a9799c9c20`
 * `src/data/public-v3/metadata/gameplay-math.json` (accountLevelCurve, min 1 / max 100).
 * Formula semantics: `src/domain/public-description-args.ts`.
 *
 * `relic_tag_manifestation` stores `kind` + `base_formula` + `value_scalar`.
 * For `computed` rows `value_scalar` is the SKeyDB **per-trigger** multiplier
 * (e.g. `0.12` for a 3-trigger row); `fixed` rows store the literal absolute
 * value. The row's max trigger count lives in `instance_count` and is multiplied
 * into the resolved scalar by `buildRelicManifestations`, so a computed row
 * resolves to `ceil(base * value_scalar) * instance_count` (a per-trigger ceil,
 * then multiplied — matching the game's integer-per-trigger grant). This module
 * resolves a computed row into the per-trigger scalar:
 *
 *   accountStageGrowth     -> ceil(stageGrow * valueScalar)
 *   esotericResearchDepth  -> ceil(stageGrow * posseMult * valueScalar)
 *   occultResearchDepth    -> ceil(stageGrow * (accountDamagePower/100) * posseMult * valueScalar)
 *
 * `posseMult = 1 + archiveMarkBonus(ownedPosseCount) / 100`, where
 * archiveMarkBonus = min(99, min(P, 33) + max(P - 33, 0) * 2) (SKeyDB
 * `archiveMark`): 1% per posse for the first 33, 2% for each after, capped at
 * 99%. At P = 50 that is 1.67x; it maxes at P = 66.
 * `accountStageGrowth` intentionally receives no owned-posse bonus (SKeyDB).
 * HSR doubles the already-resolved value of a `computed` row (applied after the
 * ceil). `fixed` rows are never affected by HSR.
 */

export const RELIC_RESEARCH_CURVE_SOURCE = {
  repo: "dansa/SKeyDB",
  commit: "c8c05ed07db583ab1dbc9930080236a9799c9c20",
  path: "src/data/public-v3/metadata/gameplay-math.json",
} as const;

export type RelicBaseFormula =
  | "accountStageGrowth"
  | "esotericResearchDepth"
  | "occultResearchDepth";

export type RelicArgKind = "fixed" | "computed";

export const MIN_ACCOUNT_LEVEL = 1;
export const MAX_ACCOUNT_LEVEL = 100;
export const MIN_OWNED_POSSE_COUNT = 0;
/** Owned-posse bonus caps at 66 posses (33 at 1% + 33 at 2% = 99%). */
export const MAX_OWNED_POSSE_COUNT = 66;

/** SKeyDB `archiveMark` owned-posse bonus, in percent points (max 99). */
export const ARCHIVE_MARK = {
  firstTierCount: 33,
  firstTierPercent: 1,
  additionalPercent: 2,
  maxPercent: 99,
} as const;

export const DEFAULT_ACCOUNT_LEVEL = 50;
export const DEFAULT_OWNED_POSSE_COUNT = 50;

/** Index = accountLevel - 1. */
const STAGE_GROW: readonly number[] = [
  62, 65, 69, 72, 75, 78, 81, 85, 88, 91, 95, 98, 101, 105, 108, 113, 118, 123,
  129, 134, 139, 143, 148, 152, 157, 168, 179, 191, 203, 215, 224, 233, 243, 252,
  262, 274, 287, 301, 314, 329, 344, 360, 376, 393, 411, 426, 443, 458, 474, 490,
  512, 534, 557, 581, 605, 638, 669, 701, 743, 768, 787, 805, 824, 838, 858, 877,
  897, 917, 938, 959, 969, 980, 990, 1001, 1011, 1022, 1032, 1043, 1053, 1064,
  1074, 1085, 1095, 1106, 1116, 1127, 1137, 1148, 1158, 1169, 1179, 1190, 1200,
  1211, 1221, 1232, 1242, 1253, 1263, 1274,
];

/** Index = accountLevel - 1. */
const ACCOUNT_DAMAGE_POWER: readonly number[] = [
  113, 113, 114, 115, 115, 115, 116, 116, 116, 117, 118, 119, 120, 121, 122, 125,
  126, 129, 131, 132, 135, 139, 141, 144, 146, 148, 149, 150, 151, 153, 154, 154,
  155, 157, 158, 162, 165, 169, 174, 178, 182, 184, 188, 192, 196, 197, 199, 202,
  203, 206, 209, 213, 217, 221, 238, 247, 257, 265, 272, 281, 292.24, 303.93,
  316.087, 328.73, 341.879, 355.555, 369.777, 384.568, 399.951, 415.949,
  432.587, 449.89, 467.886, 486.601, 506.065, 526.308, 547.36, 569.254,
  592.025, 615.706, 640.334, 665.947, 692.585, 720.288, 749.1, 779.064,
  810.227, 842.636, 876.341, 911.395, 947.85, 985.765, 1025.195, 1066.203,
  1108.851, 1153.205, 1199.333, 1247.307, 1297.199, 1349.087,
];

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return max;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

export function clampAccountLevel(accountLevel: number): number {
  return clampInt(accountLevel, MIN_ACCOUNT_LEVEL, MAX_ACCOUNT_LEVEL);
}

export function clampOwnedPosseCount(ownedPosseCount: number): number {
  return clampInt(ownedPosseCount, MIN_OWNED_POSSE_COUNT, MAX_OWNED_POSSE_COUNT);
}

export function stageGrowForLevel(accountLevel: number): number {
  return STAGE_GROW[clampAccountLevel(accountLevel) - 1];
}

/**
 * SKeyDB `archiveMark` owned-posse research bonus, in percent points.
 * 1% per posse for the first 33, 2% for each beyond, capped at 99%.
 */
export function archiveMarkBonusPercent(ownedPosseCount: number): number {
  const posses = clampOwnedPosseCount(ownedPosseCount);
  const firstTier = Math.min(posses, ARCHIVE_MARK.firstTierCount);
  const additional = Math.max(posses - ARCHIVE_MARK.firstTierCount, 0);
  return Math.min(
    ARCHIVE_MARK.maxPercent,
    firstTier * ARCHIVE_MARK.firstTierPercent +
      additional * ARCHIVE_MARK.additionalPercent,
  );
}

/** Multiplier applied by the owned-posse research bonus (e.g. 1.67 at P = 50). */
export function ownedPosseMultiplier(ownedPosseCount: number): number {
  return 1 + archiveMarkBonusPercent(ownedPosseCount) / 100;
}

export function accountDamagePowerForLevel(accountLevel: number): number {
  return ACCOUNT_DAMAGE_POWER[clampAccountLevel(accountLevel) - 1];
}

export type ResolveRelicValueScalarInput = {
  kind: RelicArgKind;
  baseFormula: RelicBaseFormula | null;
  valueScalar: number | null;
  accountLevel: number;
  ownedPosseCount: number;
  hsr: boolean;
};

/**
 * Resolve one relic manifest row into its **per-trigger** scalar. `fixed` rows
 * return `value_scalar` unchanged; `computed` rows apply the account-level curve
 * and owned-posse research bonus, then ceil to a whole number. HSR doubles the
 * resolved `computed` value after the ceil; `fixed` rows are unaffected.
 *
 * The row's trigger count (`instance_count`) is **not** applied here —
 * `buildRelicManifestations` multiplies the per-trigger scalar by it when it
 * creates the engine manifestation, so the total is
 * `resolveRelicValueScalar(...) * instanceCount`.
 */
export function resolveRelicValueScalar(
  input: ResolveRelicValueScalarInput,
): number {
  const valueScalar = input.valueScalar;
  if (valueScalar == null || !Number.isFinite(valueScalar)) return 0;
  if (input.kind !== "computed" || input.baseFormula == null) {
    return valueScalar;
  }

  const level = clampAccountLevel(input.accountLevel);
  const stageGrow = STAGE_GROW[level - 1];
  const posseMult = ownedPosseMultiplier(input.ownedPosseCount);

  let base: number;
  switch (input.baseFormula) {
    case "accountStageGrowth":
      // No owned-posse bonus for account growth.
      base = stageGrow;
      break;
    case "esotericResearchDepth":
      base = stageGrow * posseMult;
      break;
    case "occultResearchDepth":
      base = stageGrow * (ACCOUNT_DAMAGE_POWER[level - 1] / 100) * posseMult;
      break;
    default:
      return valueScalar;
  }

  const resolved = Math.ceil(base * valueScalar - 1e-9);
  return input.hsr ? resolved * 2 : resolved;
}
