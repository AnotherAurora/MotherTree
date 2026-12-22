"use server";

import { headers } from "next/headers";
import type { ActionResult } from "@/lib/actions/crud";
import { checkPublicRateLimit } from "@/lib/public-read/rate-limit";
import {
  validatePublicTeamSelection,
  type PublicTeamSelection,
} from "@/lib/public/relic-picker-data";
import {
  loadPublicRelicCatalogData,
  loadPublicRelicPickerTeamDataForSelection,
  loadPublicTeamImportNameMaps,
} from "@/lib/public/relic-picker-loader";
import type { RelicCatalogEntry } from "@/lib/path-carver/relic-manifestations";
import {
  importIngameTeamFromCode,
  normalizeIngameCode,
} from "@/lib/team-import";
import type { ImportTeamResult } from "@/lib/team-import";
import type { TeamData } from "@/lib/team-data/types";

/** Interactive tool: allow a generous per-IP budget on top of in-process caching. */
const RELIC_PICKER_RATE_LIMIT_PER_MINUTE = 240;

async function clientIpKey(): Promise<string> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return `ip:${first}`;
  }
  const realIp = h.get("x-real-ip")?.trim();
  if (realIp) return `ip:${realIp}`;
  return "ip:unknown";
}

async function guardRateLimit(): Promise<void> {
  const rate = checkPublicRateLimit(
    await clientIpKey(),
    RELIC_PICKER_RATE_LIMIT_PER_MINUTE,
  );
  if (!rate.ok) {
    throw new Error(
      `Rate limit exceeded. Retry in ${Math.ceil(rate.retryAfterMs / 1000)}s`,
    );
  }
}

export type RelicPickerTeamBundle = {
  teamData: TeamData;
};

/**
 * Public team-data loader. The returned `TeamData` excludes relics; the client
 * injects candidate relics and runs the Path Carver totals locally. Only rows
 * for the selected awakeners/gear are read from Supabase.
 */
export async function loadPublicRelicPickerTeamData(
  selection: PublicTeamSelection,
): Promise<ActionResult<RelicPickerTeamBundle>> {
  try {
    // Validate before rate-limit headers or any Supabase read.
    const validatedSelection = validatePublicTeamSelection(selection);
    await guardRateLimit();
    const teamData = await loadPublicRelicPickerTeamDataForSelection(
      validatedSelection,
    );
    return { success: true, data: { teamData } };
  } catch (error) {
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to load relic picker team data",
    };
  }
}

/**
 * Live relic catalog loader (relic + manifestation + referenced tags only).
 * Called once per page mount; team edits do not resend the catalog.
 */
export async function loadPublicRelicCatalog(): Promise<
  ActionResult<RelicCatalogEntry[]>
> {
  try {
    await guardRateLimit();
    const relicCatalog = await loadPublicRelicCatalogData();
    return { success: true, data: relicCatalog };
  } catch (error) {
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to load relic catalog",
    };
  }
}

/** Public in-game team import (no admin runtime required). */
export async function importTeamCodePublic(
  code: string,
): Promise<ActionResult<ImportTeamResult>> {
  try {
    // Reject invalid/oversized codes before any Supabase or bundled-catalog work.
    const normalizedCode = normalizeIngameCode(code);
    await guardRateLimit();
    const nameMaps = await loadPublicTeamImportNameMaps();
    const result = await importIngameTeamFromCode(normalizedCode, nameMaps);
    return { success: true, data: result };
  } catch (error) {
    return {
      success: false,
      error:
        error instanceof Error ? error.message : "Failed to import team code",
    };
  }
}
