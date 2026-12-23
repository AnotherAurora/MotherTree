/**
 * Remote asset URLs for Morimens game art hosted in dansa/SKeyDB.
 *
 * Game assets (portraits, icons, etc.) are owned by Qookka Games and/or their
 * licensors and are not licensed by SKeyDB. Some posse / awakener material was
 * previously sourced via HuijiWiki under CC BY-NC-SA.
 *
 * @see https://github.com/dansa/SKeyDB
 * @see https://github.com/dansa/SKeyDB/blob/main/ASSET-NOTICE.md
 */

/** Pin to a specific SKeyDB commit so source paths stay stable.
 *  Refresh with: npm run sync:skeydb-assets (see docs/admin/updating-skeydb-assets.md). */
export const SKEYDB_COMMIT = "c8c05ed07db583ab1dbc9930080236a9799c9c20";

/**
 * Pin for bundled Relic Set descriptions (`relic-set-descriptions.json`).
 * Kept separate from `SKEYDB_COMMIT` so unrelated asset maps / lineup catalogs
 * do not drift when only set descriptions are refreshed. Bump both together
 * when updating SKeyDB.
 */
export const SKEYDB_RELIC_SETS_COMMIT =
  "299ed705c2945bb8a625a5dfb70ffa6077da7142";

const SKEYDB_ASSET_ROOT = `https://raw.githubusercontent.com/dansa/SKeyDB/${SKEYDB_COMMIT}/src/assets`;

/** Build a raw.githubusercontent.com URL under SKeyDB `src/assets/`. */
export function assetUrl(relativePath: string): string {
  const cleaned = relativePath.replace(/^\/+/, "").replace(/^src\/assets\//, "");
  return `${SKEYDB_ASSET_ROOT}/${cleaned}`;
}
