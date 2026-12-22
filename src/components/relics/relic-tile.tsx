import { AssetIcon } from "@/lib/assets/asset-icon";
import { resolveRelicTierBackgroundUrl } from "@/lib/assets/relic-tier-backgrounds";
import { resolveSkeydbAssetUrl } from "@/lib/assets/resolve-asset-url";
import { cn } from "@/lib/utils";

const DEFAULT_ICON_SCALE = 0.72;

type RelicTileProps = {
  relicName: string;
  tier?: string | null;
  /** Square tile edge length in pixels. */
  size?: number;
  /** Foreground icon width/height as a fraction of the tile. */
  iconScale?: number;
  /** Defaults to the relic name; pass an empty string for decorative tiles. */
  alt?: string;
  className?: string;
};

/**
 * A relic icon layered over its tier frame background. The frame is purely
 * decorative and can be combined with any relic at render time.
 */
export function RelicTile({
  relicName,
  tier,
  size = 56,
  iconScale = DEFAULT_ICON_SCALE,
  alt,
  className,
}: RelicTileProps) {
  const backgroundUrl = resolveRelicTierBackgroundUrl(tier);
  const iconUrl = resolveSkeydbAssetUrl("relic", relicName);
  const safeIconScale = Number.isFinite(iconScale)
    ? Math.min(1, Math.max(0, iconScale))
    : DEFAULT_ICON_SCALE;
  const iconSize = `${safeIconScale * 100}%`;

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-zinc-900 bg-cover bg-center bg-no-repeat",
        className,
      )}
      style={{
        width: size,
        height: size,
        backgroundImage: backgroundUrl ? `url("${backgroundUrl}")` : undefined,
      }}
    >
      {iconUrl && (
        <span
          className="flex items-center justify-center"
          style={{ width: iconSize, height: iconSize }}
        >
          <AssetIcon
            src={iconUrl}
            alt={alt ?? relicName}
            size={Math.round(size * safeIconScale)}
            className="size-full rounded-none object-contain drop-shadow-[0_1px_2px_rgb(0_0_0_/_0.45)]"
          />
        </span>
      )}
    </span>
  );
}
