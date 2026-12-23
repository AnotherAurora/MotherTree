import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { SKEYDB_RELIC_SETS_COMMIT } from "../src/lib/assets/skeydb-base";

type RawBonus = {
  points: unknown;
  descriptionTemplate: unknown;
  descriptionArgs: unknown;
};

type RawSet = {
  name: unknown;
  sortOrder: unknown;
  bonuses: unknown;
};

type RawRelicSetsFile = {
  schemaVersion?: unknown;
  sets: Record<string, RawSet>;
};

type TrimmedRelicSetBonus = {
  points: number;
  descriptionTemplate: string;
  descriptionArgs: Record<string, unknown>;
};

type TrimmedRelicSet = {
  skeydbSetId: string;
  name: string;
  sortOrder: number;
  bonuses: TrimmedRelicSetBonus[];
};

type TrimmedRelicSetDescriptionsFile = {
  source: {
    repo: string;
    commit: string;
    path: string;
    license: string;
  };
  sets: TrimmedRelicSet[];
};

const REPO = "dansa/SKeyDB";
const SKEYDB_PATH = "src/data/public-v3/indexes/relic-sets.json";
const LICENSE = "CC BY-NC-SA 4.0";
const EXPECTED_SET_COUNT = 16;
const REQUIRED_BONUS_POINTS = [3, 6] as const;

const ROOT = resolve(process.cwd());
const OUTPUT_PATH = join(ROOT, "src/lib/assets/maps/relic-set-descriptions.json");
const RAW_URL = `https://raw.githubusercontent.com/${REPO}/${SKEYDB_RELIC_SETS_COMMIT}/${SKEYDB_PATH}`;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Recursively copy with sorted object keys for deterministic output. */
function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort((a, b) => a.localeCompare(b))) {
    out[key] = stableValue(value[key]);
  }
  return out;
}

function validateAndTrim(raw: unknown): TrimmedRelicSetDescriptionsFile {
  if (!isPlainObject(raw)) {
    throw new Error("SKeyDB relic-sets.json root is not an object");
  }
  const file = raw as RawRelicSetsFile;
  if (!isPlainObject(file.sets)) {
    throw new Error("SKeyDB relic-sets.json is missing a `sets` object");
  }

  const entries = Object.entries(file.sets);
  if (entries.length !== EXPECTED_SET_COUNT) {
    throw new Error(
      `Expected ${EXPECTED_SET_COUNT} relic sets, got ${entries.length}`,
    );
  }

  const sets: TrimmedRelicSet[] = [];
  for (const [skeydbSetId, rawSet] of entries) {
    if (!isPlainObject(rawSet)) {
      throw new Error(`Set ${skeydbSetId} is not an object`);
    }
    if (typeof rawSet.name !== "string" || rawSet.name.trim() === "") {
      throw new Error(`Set ${skeydbSetId} is missing a name`);
    }
    if (typeof rawSet.sortOrder !== "number" || !Number.isFinite(rawSet.sortOrder)) {
      throw new Error(`Set ${skeydbSetId} is missing a numeric sortOrder`);
    }
    if (!Array.isArray(rawSet.bonuses)) {
      throw new Error(`Set ${skeydbSetId} is missing a bonuses array`);
    }

    const bonuses: TrimmedRelicSetBonus[] = [];
    for (const rawBonus of rawSet.bonuses as RawBonus[]) {
      if (!isPlainObject(rawBonus)) {
        throw new Error(`Set ${skeydbSetId} has a non-object bonus`);
      }
      if (
        typeof rawBonus.points !== "number" ||
        !Number.isInteger(rawBonus.points)
      ) {
        throw new Error(`Set ${skeydbSetId} has a bonus with invalid points`);
      }
      if (typeof rawBonus.descriptionTemplate !== "string") {
        throw new Error(
          `Set ${skeydbSetId} ${rawBonus.points}-pt bonus is missing descriptionTemplate`,
        );
      }
      if (!isPlainObject(rawBonus.descriptionArgs)) {
        throw new Error(
          `Set ${skeydbSetId} ${rawBonus.points}-pt bonus is missing descriptionArgs`,
        );
      }
      bonuses.push({
        points: rawBonus.points,
        descriptionTemplate: rawBonus.descriptionTemplate,
        descriptionArgs: stableValue(rawBonus.descriptionArgs) as Record<
          string,
          unknown
        >,
      });
    }

    bonuses.sort((a, b) => a.points - b.points);
    const points = bonuses.map((bonus) => bonus.points);
    if (
      points.length !== REQUIRED_BONUS_POINTS.length ||
      points.some((value, index) => value !== REQUIRED_BONUS_POINTS[index])
    ) {
      throw new Error(
        `Set ${skeydbSetId} must have exactly ${REQUIRED_BONUS_POINTS.join("/")} bonuses (got ${points.join(", ") || "none"})`,
      );
    }

    sets.push({
      skeydbSetId,
      name: rawSet.name,
      sortOrder: rawSet.sortOrder,
      bonuses,
    });
  }

  sets.sort(
    (a, b) =>
      a.sortOrder - b.sortOrder || a.skeydbSetId.localeCompare(b.skeydbSetId),
  );

  return {
    source: {
      repo: REPO,
      commit: SKEYDB_RELIC_SETS_COMMIT,
      path: SKEYDB_PATH,
      license: LICENSE,
    },
    sets,
  };
}

async function main(): Promise<void> {
  console.log(`Fetching ${RAW_URL}`);
  const response = await fetch(RAW_URL);
  if (!response.ok) {
    throw new Error(
      `Failed to fetch ${RAW_URL}: ${response.status} ${response.statusText}`,
    );
  }
  const raw: unknown = await response.json();
  const trimmed = validateAndTrim(raw);
  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(trimmed, null, 2)}\n`, "utf8");
  console.log(
    `Wrote ${OUTPUT_PATH} (${trimmed.sets.length} sets, source ${SKEYDB_RELIC_SETS_COMMIT})`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
