/** Canonical relic tier names used by MotherTree data. */
export type RelicTier = "Silver" | "Gold" | "Cursed";

/** Public paths for the normalized 80x80 relic tier frame backgrounds. */
export const RELIC_TIER_BACKGROUNDS: Record<RelicTier, string> = {
  Silver: "/relics/backgrounds/silver.webp",
  Gold: "/relics/backgrounds/gold.webp",
  Cursed: "/relics/backgrounds/cursed.webp",
};

const TIER_BY_KEY: Record<string, RelicTier> = {
  silver: "Silver",
  gold: "Gold",
  cursed: "Cursed",
};

/**
 * Resolve a relic tier background URL. Accepts tier strings case-insensitively
 * and returns undefined for unknown or blank values.
 */
export function resolveRelicTierBackgroundUrl(
  tier: string | null | undefined,
): string | undefined {
  if (!tier) return undefined;
  const resolved = TIER_BY_KEY[tier.trim().toLowerCase()];
  return resolved ? RELIC_TIER_BACKGROUNDS[resolved] : undefined;
}
