/**
 * Public (anon / allowlisted) Relic Picker loaders.
 *
 * - Team data is loaded with selection-scoped reads so a team edit only parses
 *   rows for the selected awakeners/gear (no full 17-table catalog load).
 * - The relic catalog is loaded separately via its own live action so team
 *   edits do not resend it.
 * - Import only needs live MotherTree id→name maps for four tables.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import type { RelicCatalog } from "@/lib/path-carver/relic-manifestations";
import {
  buildPublicRelicCatalog,
  buildPublicTeamData,
  validatePublicTeamSelection,
  type PublicRelicCatalogSource,
  type PublicTeamCatalog,
  type PublicTeamSelection,
} from "@/lib/public/relic-picker-data";
import {
  fetchAllPublicTable,
  fetchPublicTableQuery,
  type PublicReadFilter,
  type PublicReadFilterValue,
} from "@/lib/public-read/fetch";
import type {
  PublicColumn,
  PublicReadTable,
  PublicRow,
} from "@/lib/public-read/allowlist";
import {
  buildMotherTreeNameMaps,
  type MotherTreeNameMaps,
} from "@/lib/team-import/resolve-to-mothertree";
import type { TeamData } from "@/lib/team-data/types";

type LoaderOptions = {
  /** Optional client (defaults to anon). Used by smoke tests. */
  client?: SupabaseClient<Database>;
};

const RELIC_CATALOG_COLUMNS = [
  "id",
  "name",
  "tier",
  "required_realm1",
  "required_realm2",
  "is_damage",
  "relic_set_id",
] as const satisfies readonly PublicColumn<"relic">[];

const RELIC_SET_CATALOG_COLUMNS = [
  "id",
  "name",
  "is_damage",
  "required_realm1",
  "required_realm2",
] as const satisfies readonly PublicColumn<"relic_set">[];

const RELIC_SET_MANIFESTATION_CATALOG_COLUMNS = [
  "id",
  "relic_set_id",
  "relic_requirement",
  "tag_id",
  "trigger_condition",
  "value_scalar",
  "instance_count",
  "kind",
  "base_formula",
  "target_type",
  "dependency_stat",
  "is_accumulating",
  "is_ignored",
  "metadata",
] as const satisfies readonly PublicColumn<"relic_set_tag_manifestation">[];

const RELIC_MANIFESTATION_CATALOG_COLUMNS = [
  "id",
  "relic_id",
  "tag_id",
  "tier",
  "trigger_condition",
  "value_scalar",
  "instance_count",
  "kind",
  "base_formula",
  "target_type",
  "dependency_stat",
  "is_accumulating",
  "is_ignored",
] as const satisfies readonly PublicColumn<"relic_tag_manifestation">[];

const RELIC_TAG_CATALOG_COLUMNS = [
  "id",
  "tag_name",
  "is_percent",
] as const satisfies readonly PublicColumn<"tag">[];

const IMPORT_NAME_COLUMNS = ["id", "name"] as const;

function uniqueSortedIds(
  values: readonly (number | null | undefined)[],
): number[] {
  const ids = new Set<number>();
  for (const value of values) {
    if (value != null) ids.add(value);
  }
  return [...ids].sort((left, right) => left - right);
}

function inFilter(column: string, ids: readonly number[]): PublicReadFilter {
  return { column, operator: "in", value: ids };
}

function eqFilter(
  column: string,
  value: PublicReadFilterValue,
): PublicReadFilter {
  return { column, operator: "eq", value };
}

async function fetchCachedAll<T extends PublicReadTable>(
  table: T,
  client?: SupabaseClient<Database>,
): Promise<PublicRow<T>[]> {
  const result = await fetchAllPublicTable(
    table,
    client != null ? { client } : {},
  );
  if (!result.success) {
    throw new Error(`Failed to load ${table}: ${result.error}`);
  }
  return result.data;
}

async function fetchScoped<T extends PublicReadTable>(
  table: T,
  filters: readonly PublicReadFilter[],
  client?: SupabaseClient<Database>,
): Promise<PublicRow<T>[]> {
  if (filters.length === 0) return [];
  const result = await fetchPublicTableQuery(table, {
    filters,
    cache: false,
    ...(client != null ? { client } : {}),
  });
  if (!result.success) {
    throw new Error(`Failed to load ${table}: ${result.error}`);
  }
  return result.data;
}

/**
 * Load only the rows needed to build `TeamData` for the given selection.
 * Shared small tables keep the 5-minute in-process cache; selection-scoped
 * reads are fresh on every call.
 */
export async function loadPublicTeamCatalogForSelection(
  rawSelection: unknown,
  options: LoaderOptions = {},
): Promise<PublicTeamCatalog> {
  const selection = validatePublicTeamSelection(rawSelection);
  const client = options.client;

  const awakenerIds = uniqueSortedIds(
    selection.slots.map((slot) => slot.awakenerId),
  );
  const wheelIds = uniqueSortedIds(
    selection.slots.flatMap((slot) => [slot.wheel1Id, slot.wheel2Id]),
  );
  const covenantIds = uniqueSortedIds(
    selection.slots.map((slot) => slot.covenantId),
  );
  const covenantStatSetIds = uniqueSortedIds(
    selection.slots.map((slot) => slot.covenantStatSetId),
  );
  const posseId = selection.posseId;

  const [
    realms,
    realmManifestations,
    tags,
    defaultInteractions,
    copyProviderMembers,
    awakenersLocalInteractions,
    awakeners,
    awakenersManifestations,
    wheels,
    wheelManifestations,
    covenants,
    covenantManifestations,
    covenantStatSets,
    posses,
    posseManifestations,
  ] = await Promise.all([
    fetchCachedAll("realm", client),
    fetchCachedAll("realm_tag_manifestation", client),
    fetchCachedAll("tag", client),
    fetchCachedAll("tag_default_interaction", client),
    fetchCachedAll("copy_provider_group_member", client),
    fetchCachedAll("awakener_local_manifestation_interaction", client),
    fetchScoped(
      "awakener",
      awakenerIds.length > 0 ? [inFilter("id", awakenerIds)] : [],
      client,
    ),
    fetchScoped(
      "awakener_tag_manifestation",
      awakenerIds.length > 0
        ? [
            inFilter("awakener_id", awakenerIds),
            eqFilter("verified", true),
          ]
        : [],
      client,
    ),
    fetchScoped(
      "wheel",
      wheelIds.length > 0 ? [inFilter("id", wheelIds)] : [],
      client,
    ),
    fetchScoped(
      "wheel_tag_manifestation",
      wheelIds.length > 0 ? [inFilter("wheel_id", wheelIds)] : [],
      client,
    ),
    fetchScoped(
      "covenant",
      covenantIds.length > 0 ? [inFilter("id", covenantIds)] : [],
      client,
    ),
    fetchScoped(
      "covenant_tag_manifestation",
      covenantIds.length > 0 ? [inFilter("covenant_id", covenantIds)] : [],
      client,
    ),
    fetchScoped(
      "covenant_stat_set",
      covenantStatSetIds.length > 0 ? [inFilter("id", covenantStatSetIds)] : [],
      client,
    ),
    fetchScoped(
      "posse",
      posseId != null ? [eqFilter("id", posseId)] : [],
      client,
    ),
    fetchScoped(
      "posse_tag_manifestation",
      posseId != null ? [eqFilter("posse_id", posseId)] : [],
      client,
    ),
  ]);

  return {
    awakeners,
    awakenersManifestations,
    awakenersLocalInteractions,
    wheels,
    wheelManifestations,
    covenants,
    covenantManifestations,
    covenantStatSets,
    posses,
    posseManifestations,
    realms,
    realmManifestations,
    tags,
    defaultInteractions,
    copyProviderMembers,
    relics: [],
    relicSets: [],
    relicSetManifestations: [],
    relicManifestations: [],
  };
}

/** Selection-scoped `TeamData` for the Relic Picker (excludes relics). */
export async function loadPublicRelicPickerTeamDataForSelection(
  rawSelection: unknown,
  options: LoaderOptions = {},
): Promise<TeamData> {
  const selection = validatePublicTeamSelection(rawSelection);
  const catalog = await loadPublicTeamCatalogForSelection(selection, options);
  return buildPublicTeamData(selection, catalog);
}

/**
 * Live relic catalog from `relic`, `relic_tag_manifestation`, `relic_set`,
 * `relic_set_tag_manifestation`, and the `tag` rows referenced by either
 * manifestation table. Fetched fresh per call so admin edits appear on the
 * next page load without a redeploy.
 */
export async function loadPublicRelicCatalogData(
  options: LoaderOptions = {},
): Promise<RelicCatalog> {
  const client = options.client;
  const [
    relicsResult,
    manifestationsResult,
    relicSetsResult,
    relicSetManifestationsResult,
  ] = await Promise.all([
    fetchPublicTableQuery("relic", {
      columns: RELIC_CATALOG_COLUMNS,
      orderBy: "id",
      cache: false,
      ...(client != null ? { client } : {}),
    }),
    fetchPublicTableQuery("relic_tag_manifestation", {
      columns: RELIC_MANIFESTATION_CATALOG_COLUMNS,
      orderBy: "id",
      cache: false,
      ...(client != null ? { client } : {}),
    }),
    fetchPublicTableQuery("relic_set", {
      columns: RELIC_SET_CATALOG_COLUMNS,
      orderBy: "id",
      cache: false,
      ...(client != null ? { client } : {}),
    }),
    fetchPublicTableQuery("relic_set_tag_manifestation", {
      columns: RELIC_SET_MANIFESTATION_CATALOG_COLUMNS,
      orderBy: "id",
      cache: false,
      ...(client != null ? { client } : {}),
    }),
  ]);

  if (!relicsResult.success) {
    throw new Error(`Failed to load relic: ${relicsResult.error}`);
  }
  if (!manifestationsResult.success) {
    throw new Error(
      `Failed to load relic_tag_manifestation: ${manifestationsResult.error}`,
    );
  }
  if (!relicSetsResult.success) {
    throw new Error(`Failed to load relic_set: ${relicSetsResult.error}`);
  }
  if (!relicSetManifestationsResult.success) {
    throw new Error(
      `Failed to load relic_set_tag_manifestation: ${relicSetManifestationsResult.error}`,
    );
  }

  const tagIds = uniqueSortedIds([
    ...manifestationsResult.data.map((row) => row.tag_id),
    ...relicSetManifestationsResult.data.map((row) => row.tag_id),
  ]);
  let tags: PublicRelicCatalogSource["tags"] = [];
  if (tagIds.length > 0) {
    const tagsResult = await fetchPublicTableQuery("tag", {
      columns: RELIC_TAG_CATALOG_COLUMNS,
      filters: [inFilter("id", tagIds)],
      orderBy: "id",
      cache: false,
      ...(client != null ? { client } : {}),
    });
    if (!tagsResult.success) {
      throw new Error(`Failed to load tag: ${tagsResult.error}`);
    }
    tags = tagsResult.data;
  }

  return buildPublicRelicCatalog({
    relics: relicsResult.data,
    relicSets: relicSetsResult.data,
    relicSetManifestations: relicSetManifestationsResult.data,
    relicManifestations: manifestationsResult.data,
    tags,
  });
}

function toNameOptions(
  rows: readonly { id: number; name: string | null }[],
): { value: number; label: string }[] {
  return rows.map((row) => ({
    value: row.id,
    label: row.name ?? `#${row.id}`,
  }));
}

/**
 * Live id→name maps for in-game team import. Only `awakener`, `wheel`,
 * `covenant`, and `posse` names are needed to resolve an imported team.
 */
export async function loadPublicTeamImportNameMaps(
  options: LoaderOptions = {},
): Promise<MotherTreeNameMaps> {
  const client = options.client;
  const shared = {
    columns: IMPORT_NAME_COLUMNS,
    cache: false,
    ...(client != null ? { client } : {}),
  };
  const [awakeners, wheels, covenants, posses] = await Promise.all([
    fetchPublicTableQuery("awakener", shared),
    fetchPublicTableQuery("wheel", shared),
    fetchPublicTableQuery("covenant", shared),
    fetchPublicTableQuery("posse", shared),
  ]);

  if (!awakeners.success) {
    throw new Error(`Failed to load awakener: ${awakeners.error}`);
  }
  if (!wheels.success) {
    throw new Error(`Failed to load wheel: ${wheels.error}`);
  }
  if (!covenants.success) {
    throw new Error(`Failed to load covenant: ${covenants.error}`);
  }
  if (!posses.success) {
    throw new Error(`Failed to load posse: ${posses.error}`);
  }

  return buildMotherTreeNameMaps({
    awakeners: toNameOptions(awakeners.data),
    wheels: toNameOptions(wheels.data),
    covenants: toNameOptions(covenants.data),
    posses: toNameOptions(posses.data),
  });
}
