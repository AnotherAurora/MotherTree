"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { AlertTriangle, ChevronDown, ChevronRight } from "lucide-react";
import {
  RelicSetCards,
  type RelicCardMeta,
  type RelicSetFallbackDescriptions,
} from "@/components/relic-picker/relic-set-cards";
import {
  RelicTeamBuilder,
  RelicTeamSetup,
} from "@/components/relic-picker/relic-team-builder";
import { useNativeChangeCommit } from "@/components/relic-picker/use-native-change-commit";
import { useRelicRanking } from "@/components/relic-picker/use-relic-ranking";
import { RelicTile } from "@/components/relics/relic-tile";
import { ImportTeamModal } from "@/components/path-carver/import-team-modal";
import { CalculatorPendingHydration } from "@/components/public/calculator-pending-hydration";
import { ScammingLoader } from "@/components/public/scamming-loader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { RelicTier } from "@/lib/assets/relic-tier-backgrounds";
import { resolveSkeydbRelicUrl } from "@/lib/assets/skeydb-relic-link";
import {
  importTeamCodePublic,
  loadPublicRelicCatalog,
  loadPublicRelicPickerTeamData,
} from "@/lib/actions/public-relic-picker";
import {
  advanceRelicHolding,
  deselectRelicHolding,
  relicCandidateKey,
  relicVariantKey,
  sanitizeRelicHoldings,
  type RelicHolding,
} from "@/lib/path-carver/relic-holdings";
import {
  clampAccountLevel,
  DEFAULT_ACCOUNT_LEVEL,
  DEFAULT_OWNED_POSSE_COUNT,
  MAX_OWNED_POSSE_COUNT,
} from "@/lib/path-carver/relic-research-curve";
import {
  createRelicRankingContext,
  type RelicRankingRow,
} from "@/lib/path-carver/relic-candidates";
import {
  buildRelicSetCards,
  computeRelicSetCandidateHints,
  RELIC_TIER_DISPLAY_ORDER,
  relicSetPointsForHoldings,
  type RelicCatalog,
  type RelicCatalogEntry,
} from "@/lib/path-carver/relic-manifestations";
import { resolveRelicTooltipRows } from "@/lib/path-carver/relic-tooltip";
import type { AnchoredAwakenerState } from "@/lib/path-carver/types";
import { formatSearchTagLabel } from "@/lib/public/search-filter-options";
import type { PublicAwakenerOption } from "@/lib/public/relic-picker-data";
import { createEmptySlots } from "@/lib/simulator/types";
import type { SimulatorGearOptions, SlotState } from "@/lib/simulator/types";
import type { TeamData } from "@/lib/team-data/types";
import type { ImportTeamResult } from "@/lib/team-import";
import { formatIngameImportWarningMessage } from "@/lib/team-import";
import { cn } from "@/lib/utils";

type RelicPickerProps = {
  awakenerOptions: PublicAwakenerOption[];
  gearOptions: SimulatorGearOptions;
  realmNameById: Record<number, string>;
};

const MIN_OWNED_POSSE_COUNT = 1;

const MIN_NEGLIGIBLE_PERCENT = 0;
const MAX_NEGLIGIBLE_PERCENT = 100;
const DEFAULT_NEGLIGIBLE_PERCENT = 1;

const subscribeNoop = () => () => {};

function clampOwnedPosseCount(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_OWNED_POSSE_COUNT;
  return Math.max(
    MIN_OWNED_POSSE_COUNT,
    Math.min(MAX_OWNED_POSSE_COUNT, Math.floor(value)),
  );
}

function clampNegligiblePercent(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_NEGLIGIBLE_PERCENT;
  return Math.max(
    MIN_NEGLIGIBLE_PERCENT,
    Math.min(MAX_NEGLIGIBLE_PERCENT, value),
  );
}

const RESEARCH_INPUTS_STORAGE_KEY = "mt.relic-picker.inputs";

type StoredResearchInputs = {
  accountLevel: number;
  ownedPosseCount: number;
  autoUpdate: boolean;
  negligiblePercent: number;
  warningCollapsed: boolean;
};

function readStoredResearchInputs(): StoredResearchInputs | null {
  try {
    const raw = window.localStorage.getItem(RESEARCH_INPUTS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null) return null;
    const o = parsed as Record<string, unknown>;
    const accountLevel =
      typeof o.accountLevel === "number" && Number.isFinite(o.accountLevel)
        ? clampAccountLevel(o.accountLevel)
        : DEFAULT_ACCOUNT_LEVEL;
    const ownedPosseCount =
      typeof o.ownedPosseCount === "number" &&
      Number.isFinite(o.ownedPosseCount)
        ? clampOwnedPosseCount(o.ownedPosseCount)
        : DEFAULT_OWNED_POSSE_COUNT;
    const autoUpdate = typeof o.autoUpdate === "boolean" ? o.autoUpdate : false;
    const negligiblePercent =
      typeof o.negligiblePercent === "number" &&
      Number.isFinite(o.negligiblePercent)
        ? clampNegligiblePercent(o.negligiblePercent)
        : DEFAULT_NEGLIGIBLE_PERCENT;
    const warningCollapsed =
      typeof o.warningCollapsed === "boolean" ? o.warningCollapsed : false;
    return {
      accountLevel,
      ownedPosseCount,
      autoUpdate,
      negligiblePercent,
      warningCollapsed,
    };
  } catch {
    return null;
  }
}

function formatPercent(value: number | null): string {
  if (value == null) return "—";
  if (!Number.isFinite(value)) return "∞";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
}

function formatTotal(value: number): string {
  return Math.ceil(value).toLocaleString("en-US");
}

/**
 * Mirrors the Search page formatter (`formatValueDisplay` in
 * `src/lib/public/search-results.ts`): percent rows store a fraction, so scale
 * to percent points and trim float noise.
 */
function formatTooltipValue(value: number, isPercent: boolean): string {
  if (!isPercent) return String(value);
  const pct = Math.round(value * 100 * 1e10) / 1e10;
  return `${pct}%`;
}

/** A ranked relic card: optional percent label above a clickable tiered icon. */
function RankedRelicButton({
  entry,
  tier,
  replacedTier,
  meta,
  disabled,
  showPercent,
  percentIncrease,
  setHint,
  setName,
  groupNote,
  widthClass,
  onAdd,
}: {
  entry: RelicCatalogEntry;
  tier: RelicTier;
  replacedTier: RelicTier | null;
  meta: RelicCardMeta | undefined;
  disabled: boolean;
  showPercent: boolean;
  percentIncrease: number | null;
  setHint?: string | null;
  setName?: string | null;
  groupNote?: string | null;
  widthClass: string;
  onAdd: (entry: RelicCatalogEntry, tier: RelicTier) => void;
}) {
  const actionLabel =
    replacedTier != null
      ? `Upgrade to ${tier} ${entry.name}`
      : `Add ${tier} ${entry.name}`;
  const setLine = setName ? `Set: ${setName}` : null;
  const title = [meta?.tooltip, setLine, setHint, groupNote]
    .filter(Boolean)
    .join("\n");
  const ariaLabel = [actionLabel, setLine, setHint, groupNote]
    .filter(Boolean)
    .join(" — ");
  return (
    <button
      type="button"
      onClick={() => onAdd(entry, tier)}
      disabled={disabled}
      title={title || actionLabel}
      aria-label={ariaLabel}
      onContextMenu={(event) => {
        if (!meta?.skeydbUrl) return;
        event.preventDefault();
        window.open(meta.skeydbUrl, "_blank", "noopener,noreferrer");
      }}
      className={`flex ${widthClass} cursor-pointer flex-col items-center gap-1 rounded-md border border-transparent p-1 hover:border-[var(--mt-border)] hover:bg-[rgb(255_245_235_/_0.4)] focus-visible:border-[var(--mt-border)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50`}
    >
      {showPercent && (
        <span className="text-xs font-medium tabular-nums text-[var(--mt-ember-deep)]">
          {formatPercent(percentIncrease)}
        </span>
      )}
      <RelicTile
        relicName={entry.name}
        tier={tier}
        size={56}
        iconScale={0.78}
        alt={entry.name}
      />
      {setName && (
        <span className="max-w-full text-center text-[11px] font-medium leading-snug text-[var(--mt-ink)]">
          {setName}
        </span>
      )}
      {setHint && (
        <span className="max-w-full text-center text-[10px] font-medium leading-tight text-[var(--mt-ember-deep)]">
          {setHint}
        </span>
      )}
    </button>
  );
}

/** Ranked cards sharing one complete change, flattened into a display group. */
type DisplayRelicGroup = {
  representativeKey: string;
  percentIncrease: number | null;
  members: RelicRankingRow[];
};

type RankedDisplayItem = {
  row: RelicRankingRow;
  groupSize: number;
};

/** One contiguous horizontal run of a group's cards, in list-relative pixels. */
type RankedGroupBoard = {
  key: string;
  left: number;
  top: number;
  width: number;
  height: number;
};

const GROUP_BOARD_PADDING = 4;
const GROUP_BOARD_SAME_ROW_TOLERANCE = 4;
const GROUP_BOARD_RUN_GAP = 16;

export function RelicPicker({
  awakenerOptions,
  gearOptions,
  realmNameById,
}: RelicPickerProps) {
  const [slots, setSlots] = useState<SlotState[]>(() => createEmptySlots());
  const [anchoredAwakeners, setAnchoredAwakeners] = useState<
    AnchoredAwakenerState[]
  >([]);
  const [posseId, setPosseId] = useState<number | null>(null);

  const [initialResearchInputs] = useState<StoredResearchInputs | null>(() =>
    typeof window === "undefined" ? null : readStoredResearchInputs(),
  );
  const [accountLevelText, setAccountLevelText] = useState(
    String(initialResearchInputs?.accountLevel ?? DEFAULT_ACCOUNT_LEVEL),
  );
  const [ownedPosseText, setOwnedPosseText] = useState(
    String(initialResearchInputs?.ownedPosseCount ?? DEFAULT_OWNED_POSSE_COUNT),
  );
  const [accountLevel, setAccountLevel] = useState(
    initialResearchInputs?.accountLevel ?? DEFAULT_ACCOUNT_LEVEL,
  );
  const [ownedPosseCount, setOwnedPosseCount] = useState(
    initialResearchInputs?.ownedPosseCount ?? DEFAULT_OWNED_POSSE_COUNT,
  );
  const [hsr, setHsr] = useState(false);
  const [autoUpdate, setAutoUpdate] = useState(
    initialResearchInputs?.autoUpdate ?? false,
  );
  const [negligiblePercentText, setNegligiblePercentText] = useState(
    String(
      initialResearchInputs?.negligiblePercent ?? DEFAULT_NEGLIGIBLE_PERCENT,
    ),
  );
  const [negligiblePercent, setNegligiblePercent] = useState(
    initialResearchInputs?.negligiblePercent ?? DEFAULT_NEGLIGIBLE_PERCENT,
  );
  const [negligibleOpen, setNegligibleOpen] = useState(false);
  const [warningCollapsed, setWarningCollapsed] = useState(
    initialResearchInputs?.warningCollapsed ?? false,
  );
  // False during SSR and the hydration render, then true on the client so the
  // restored localStorage values only mount after hydration.
  const hydrated = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );

  const [holdings, setHoldings] = useState<RelicHolding[]>([]);

  const [teamData, setTeamData] = useState<TeamData | null>(null);
  const [relicCatalog, setRelicCatalog] = useState<RelicCatalog | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogRequestVersion, setCatalogRequestVersion] = useState(0);
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamError, setTeamError] = useState<string | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importWarning, setImportWarning] = useState<string | null>(null);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(
        RESEARCH_INPUTS_STORAGE_KEY,
        JSON.stringify({
          accountLevel,
          ownedPosseCount,
          autoUpdate,
          negligiblePercent,
          warningCollapsed,
        }),
      );
    } catch {
      // Ignore quota / private-mode failures.
    }
  }, [
    accountLevel,
    ownedPosseCount,
    autoUpdate,
    negligiblePercent,
    warningCollapsed,
    hydrated,
  ]);

  const commitAccountLevel = useCallback(
    (value: string) => {
      const parsed = Number.parseInt(value, 10);
      if (Number.isNaN(parsed)) {
        setAccountLevelText(String(accountLevel));
        return;
      }
      const next = clampAccountLevel(parsed);
      setAccountLevel(next);
      setAccountLevelText(String(next));
    },
    [accountLevel],
  );

  const commitOwnedPosseCount = useCallback(
    (value: string) => {
      const parsed = Number.parseInt(value, 10);
      if (Number.isNaN(parsed)) {
        setOwnedPosseText(String(ownedPosseCount));
        return;
      }
      const next = clampOwnedPosseCount(parsed);
      setOwnedPosseCount(next);
      setOwnedPosseText(String(next));
    },
    [ownedPosseCount],
  );

  const commitNegligiblePercent = useCallback(
    (value: string) => {
      const parsed = Number.parseFloat(value);
      if (Number.isNaN(parsed)) {
        setNegligiblePercentText(String(negligiblePercent));
        return;
      }
      const next = clampNegligiblePercent(parsed);
      setNegligiblePercent(next);
      setNegligiblePercentText(String(next));
    },
    [negligiblePercent],
  );

  const negligiblePercentInputRef = useNativeChangeCommit(
    commitNegligiblePercent,
  );

  const teamCompositionKey = useMemo(
    () => slots.map((slot) => slot.awakenerId ?? 0).join(","),
    [slots],
  );

  const damageDealerAwakenerIds = useMemo(() => {
    const ids: number[] = [];
    for (const anchor of anchoredAwakeners) {
      if (anchor.isDamageDealer) ids.push(anchor.awakenerId);
    }
    return ids;
  }, [anchoredAwakeners]);

  const hasAwakener = useMemo(
    () => slots.some((slot) => slot.awakenerId != null),
    [slots],
  );

  const hasFourAwakeners = useMemo(
    () => slots.filter((slot) => slot.awakenerId != null).length >= 4,
    [slots],
  );

  const hasDamageDealer = damageDealerAwakenerIds.length > 0;

  // Awakeners on the team that have no verified ATM rows yet (still usable, but
  // their relic results may be incomplete).
  const unsupportedSelectedNames = useMemo(() => {
    const byId = new Map(
      awakenerOptions.map((option) => [option.value, option]),
    );
    const seen = new Set<number>();
    const names: string[] = [];
    for (const slot of slots) {
      const id = slot.awakenerId;
      if (id == null || seen.has(id)) continue;
      seen.add(id);
      const option = byId.get(id);
      if (option?.muted) names.push(option.label);
    }
    return names;
  }, [awakenerOptions, slots]);

  // Only expose team data while the team has at least one awakener.
  const activeTeamData = hasAwakener ? teamData : null;

  // Load the relic catalog once per mount, independently of team edits.
  useEffect(() => {
    let cancelled = false;
    setCatalogError(null);

    void (async () => {
      try {
        const result = await loadPublicRelicCatalog();
        if (cancelled) return;
        if (!result.success) {
          setCatalogError(result.error);
          return;
        }
        setRelicCatalog(result.data);
      } catch (error) {
        if (cancelled) return;
        setCatalogError(
          error instanceof Error
            ? error.message
            : "Failed to load relic catalog",
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [catalogRequestVersion]);

  const retryRelicCatalog = useCallback(() => {
    setCatalogError(null);
    setCatalogRequestVersion((version) => version + 1);
  }, []);

  useEffect(() => {
    if (!hasAwakener) return;

    let cancelled = false;

    const handle = setTimeout(async () => {
      if (cancelled) return;
      setTeamLoading(true);
      setTeamError(null);
      const result = await loadPublicRelicPickerTeamData({ slots, posseId });
      if (cancelled) return;
      setTeamLoading(false);
      if (!result.success) {
        setTeamError(result.error);
        return;
      }
      setTeamData(result.data.teamData);
    }, 400);

    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [slots, posseId, hasAwakener]);

  // Ignore holdings that are no longer valid for the current catalog.
  const visibleHoldings = useMemo(() => {
    if (!relicCatalog) return holdings;
    return sanitizeRelicHoldings(holdings, relicCatalog.entries);
  }, [holdings, relicCatalog]);

  const relicEntryById = useMemo(
    () =>
      new Map(
        (relicCatalog?.entries ?? []).map((entry) => [entry.relicId, entry]),
      ),
    [relicCatalog],
  );

  const selectedHoldings = useMemo(
    () =>
      visibleHoldings.flatMap((holding) => {
        const entry = relicEntryById.get(holding.relicId);
        return entry ? [{ ...holding, entry }] : [];
      }),
    [visibleHoldings, relicEntryById],
  );

  // Display-only tooltip + SKeyDB deep link per (relicId, tier). Depends
  // solely on the catalog and research inputs; never feeds the ranking sweep.
  const relicCardMeta = useMemo(() => {
    const map = new Map<string, RelicCardMeta>();
    if (!relicCatalog) return map;
    const inputs = { accountLevel, ownedPosseCount, hsr };
    for (const entry of relicCatalog.entries) {
      for (const tier of RELIC_TIER_DISPLAY_ORDER) {
        if (!entry.variants[tier]) continue;
        const tooltip = resolveRelicTooltipRows(entry, tier, inputs)
          .map((row) => {
            const label = formatSearchTagLabel(row.tagName);
            if (row.instanceCount > 1) {
              return `${formatTooltipValue(row.perTrigger, row.isPercent)} × ${row.instanceCount} = ${formatTooltipValue(row.value, row.isPercent)} ${label}`;
            }
            return `${formatTooltipValue(row.value, row.isPercent)} ${label}`;
          })
          .join("\n");
        map.set(relicVariantKey(entry.relicId, tier), {
          tooltip,
          skeydbUrl: resolveSkeydbRelicUrl(entry.name, tier),
        });
      }
    }
    return map;
  }, [relicCatalog, accountLevel, ownedPosseCount, hsr]);

  const {
    ranking,
    computing,
    stale,
    upToDate,
    recalculate,
    progress,
    error: rankingError,
    negligible,
  } = useRelicRanking({
    teamData: activeTeamData,
    relicCatalog,
    damageDealerAwakenerIds,
    holdings: visibleHoldings,
    accountLevel,
    ownedPosseCount,
    hsr,
    autoUpdate,
    negligiblePercent,
    teamCompositionKey,
  });

  const handleImport = useCallback((result: ImportTeamResult) => {
    // Clear the previous team first: slots replace awakener/wheel/covenant, and
    // the anchored damage-dealer flags + holdings are dropped outright.
    setSlots(result.slots);
    setAnchoredAwakeners([]);
    setHoldings([]);
    setPosseId(result.posseId);
    setImportWarning(formatIngameImportWarningMessage(result.warnings));
  }, []);

  function handleAddRelic(entry: RelicCatalogEntry, tier: RelicTier) {
    setHoldings((prev) =>
      advanceRelicHolding(prev, entry.relicId, entry.tier, tier),
    );
  }

  function handleStepDownRelic(relicId: number) {
    setHoldings((prev) => deselectRelicHolding(prev, relicId));
  }

  const visibleRanking = activeTeamData && relicCatalog ? ranking : null;
  const baselineTotal = visibleRanking?.baselineTotal ?? null;
  const rankedRows = visibleRanking?.ranked ?? [];
  // Keep candidates that share a complete change adjacent. Sorted by percent
  // then name, so group members may be interleaved with other same-percent
  // candidates; collecting by representative and emitting first-seen order
  // pulls each group together.
  const displayGroups = useMemo<DisplayRelicGroup[]>(() => {
    const byRepresentative = new Map<string, DisplayRelicGroup>();
    const groups: DisplayRelicGroup[] = [];
    for (const row of rankedRows) {
      const representativeKey = row.representativeKey ?? row.candidateKey;
      let group = byRepresentative.get(representativeKey);
      if (group == null) {
        group = {
          representativeKey,
          percentIncrease: row.percentIncrease,
          members: [],
        };
        byRepresentative.set(representativeKey, group);
        groups.push(group);
      }
      group.members.push(row);
    }
    return groups;
  }, [rankedRows]);

  // Flatten groups so every card is an ordinary flex item: grouped cards keep
  // their normal grid slot and wrap naturally instead of shifting neighbours.
  const displayItems = useMemo<RankedDisplayItem[]>(() => {
    const items: RankedDisplayItem[] = [];
    for (const group of displayGroups) {
      for (const row of group.members) {
        items.push({ row, groupSize: group.members.length });
      }
    }
    return items;
  }, [displayGroups]);

  const rankedListRef = useRef<HTMLUListElement | null>(null);
  const rankedCardRefs = useRef(new Map<string, HTMLLIElement>());
  const [groupBoards, setGroupBoards] = useState<RankedGroupBoard[]>([]);

  useLayoutEffect(() => {
    const list = rankedListRef.current;
    if (!list) {
      setGroupBoards((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    const measure = () => {
      const listRect = list.getBoundingClientRect();
      const next: RankedGroupBoard[] = [];

      for (const group of displayGroups) {
        if (group.members.length < 2) continue;
        const boxes: {
          key: string;
          left: number;
          top: number;
          right: number;
          bottom: number;
        }[] = [];
        for (const member of group.members) {
          const el = rankedCardRefs.current.get(member.candidateKey);
          if (!el) continue;
          const rect = el.getBoundingClientRect();
          boxes.push({
            key: member.candidateKey,
            left: rect.left - listRect.left,
            top: rect.top - listRect.top,
            right: rect.right - listRect.left,
            bottom: rect.bottom - listRect.top,
          });
        }
        if (boxes.length < 2) continue;

        boxes.sort((a, b) => a.top - b.top || a.left - b.left);
        const rows: (typeof boxes)[] = [];
        for (const box of boxes) {
          const row = rows.find(
            (candidate) =>
              Math.abs(candidate[0]!.top - box.top) <=
              GROUP_BOARD_SAME_ROW_TOLERANCE,
          );
          if (row) row.push(box);
          else rows.push([box]);
        }

        let runIndex = 0;
        for (const row of rows) {
          row.sort((a, b) => a.left - b.left);
          let run: typeof boxes | null = null;
          let runRight = -Infinity;
          const emitRun = () => {
            if (!run || run.length === 0) return;
            let left = Infinity;
            let top = Infinity;
            let right = -Infinity;
            let bottom = -Infinity;
            for (const item of run) {
              left = Math.min(left, item.left);
              top = Math.min(top, item.top);
              right = Math.max(right, item.right);
              bottom = Math.max(bottom, item.bottom);
            }
            next.push({
              key: `${group.representativeKey}-${runIndex++}`,
              left: left - GROUP_BOARD_PADDING,
              top: top - GROUP_BOARD_PADDING,
              width: right - left + GROUP_BOARD_PADDING * 2,
              height: bottom - top + GROUP_BOARD_PADDING * 2,
            });
            run = null;
          };
          for (const box of row) {
            if (run != null && box.left <= runRight + GROUP_BOARD_RUN_GAP) {
              run.push(box);
              runRight = Math.max(runRight, box.right);
            } else {
              emitRun();
              run = [box];
              runRight = box.right;
            }
          }
          emitRun();
        }
      }

      setGroupBoards((prev) => {
        if (
          prev.length === next.length &&
          prev.every(
            (board, index) =>
              board.key === next[index]!.key &&
              Math.abs(board.left - next[index]!.left) < 0.5 &&
              Math.abs(board.top - next[index]!.top) < 0.5 &&
              Math.abs(board.width - next[index]!.width) < 0.5 &&
              Math.abs(board.height - next[index]!.height) < 0.5,
          )
        ) {
          return prev;
        }
        return next;
      });
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [displayItems, displayGroups]);

  const rankingApplyContext = useMemo(() => {
    if (!activeTeamData) return null;
    return createRelicRankingContext(activeTeamData, damageDealerAwakenerIds)
      .applyContext;
  }, [activeTeamData, damageDealerAwakenerIds]);

  const relicSetCardsResult = useMemo(() => {
    if (!relicCatalog || !rankingApplyContext) return null;
    return buildRelicSetCards({
      catalog: relicCatalog,
      holdings: visibleHoldings,
      applyContext: rankingApplyContext,
    });
  }, [relicCatalog, visibleHoldings, rankingApplyContext]);

  const relicSetFallbackDescriptions =
    useMemo<RelicSetFallbackDescriptions>(() => {
      const map = new Map<number, Readonly<Record<number, string>>>();
      for (const set of relicCatalog?.sets ?? []) {
        const byRequirement: Record<number, string> = {};
        for (const bonus of set.bonuses) {
          const labels = bonus.manifestations
            .map((row) => row.metadata?.trim())
            .filter((label): label is string => Boolean(label));
          if (labels.length > 0) {
            byRequirement[bonus.relicRequirement] = labels.join(" · ");
          }
        }
        map.set(set.setId, byRequirement);
      }
      return map;
    }, [relicCatalog]);

  const setNameBySetId = useMemo(
    () =>
      new Map((relicCatalog?.sets ?? []).map((set) => [set.setId, set.name])),
    [relicCatalog],
  );

  const setNameForEntry = (entry: RelicCatalogEntry): string | null =>
    entry.relicSetId != null
      ? (setNameBySetId.get(entry.relicSetId) ?? null)
      : null;

  const relicSetHintByCandidateKey = useMemo(() => {
    const hints = new Map<string, string>();
    if (!relicCatalog || !rankingApplyContext) return hints;
    const beforePoints = relicSetPointsForHoldings(
      relicCatalog,
      visibleHoldings,
      rankingApplyContext,
    );
    const hintFor = (entry: RelicCatalogEntry, tier: RelicTier): string =>
      computeRelicSetCandidateHints({
        catalog: relicCatalog,
        applyContext: rankingApplyContext,
        holdings: visibleHoldings,
        candidate: { relicId: entry.relicId, tier },
        beforePoints,
      })
        .map((hint) => hint.text)
        .join(" · ");
    for (const row of rankedRows) {
      const hint = hintFor(row.entry, row.tier);
      if (hint) hints.set(row.candidateKey, hint);
    }
    for (const row of negligible) {
      const candidateKey = relicCandidateKey({
        relicId: row.entry.relicId,
        tier: row.tier,
        replacedTier: row.replacedTier,
      });
      const hint = hintFor(row.entry, row.tier);
      if (hint) hints.set(candidateKey, hint);
    }
    return hints;
  }, [
    relicCatalog,
    rankingApplyContext,
    visibleHoldings,
    rankedRows,
    negligible,
  ]);

  // Busy while team data loads or a ranking sweep is in flight. Add buttons stay
  // disabled, results are withheld until the sweep fully settles, and the panel
  // stays expanded so the loader reads as inside the section. In manual mode
  // idle, no sweep is running, so the last results stay interactive.
  const rankingBusy = computing;
  const impactLoading =
    hasDamageDealer && (computing || (autoUpdate && teamLoading));
  const canCalculate = activeTeamData != null && relicCatalog != null;
  const calculateDisabled = computing || !canCalculate || upToDate;
  const manualPreview =
    !autoUpdate &&
    !rankingBusy &&
    baselineTotal == null &&
    rankedRows.length > 0;

  if (!hydrated) {
    return <CalculatorPendingHydration />;
  }

  return (
    <div className="space-y-6">
      <RelicTeamSetup
        gearOptions={gearOptions}
        posseId={posseId}
        onPosseChange={setPosseId}
        accountLevelText={accountLevelText}
        onAccountLevelTextChange={setAccountLevelText}
        onCommitAccountLevel={commitAccountLevel}
        ownedPosseText={ownedPosseText}
        onOwnedPosseTextChange={setOwnedPosseText}
        onCommitOwnedPosseCount={commitOwnedPosseCount}
        hsr={hsr}
        onHsrChange={setHsr}
        importing={importing}
        onImportOpen={() => setImportOpen(true)}
        showImportGuidance={!hasFourAwakeners}
      />

      {hasAwakener && !hasDamageDealer && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <AlertTriangle
            aria-hidden="true"
            className="mt-0.5 h-4 w-4 shrink-0"
          />
          <div>
            <p className="font-medium">Select a Damage Dealer</p>
            <p className="mt-0.5 text-amber-800">
              Tick the <span className="font-semibold">DD</span> box on one of
              your awakeners below to calculate relic impact.
            </p>
          </div>
        </div>
      )}

      {unsupportedSelectedNames.length > 0 && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <AlertTriangle
            aria-hidden="true"
            className="mt-0.5 h-4 w-4 shrink-0"
          />
          <div>
            <p className="font-medium">Unsupported awakeners on this team</p>
            <p className="mt-0.5 text-amber-800">
              {unsupportedSelectedNames.join(", ")}{" "}
              {unsupportedSelectedNames.length === 1 ? "has" : "have"} no
              verified manifestation data yet, so relic results may be
              incomplete.
            </p>
          </div>
        </div>
      )}

      <RelicTeamBuilder
        slots={slots}
        anchoredAwakeners={anchoredAwakeners}
        awakenerOptions={awakenerOptions}
        gearOptions={gearOptions}
        onSlotsChange={setSlots}
        onAnchoredChange={setAnchoredAwakeners}
        highlightDamageDealer={hasAwakener && !hasDamageDealer}
      />

      <div
        role="note"
        className="rounded-xl border border-[rgb(185_28_28_/_0.35)] bg-[var(--mt-surface-strong)] px-4 py-3 text-sm text-[var(--mt-ink)]"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-[rgb(185_28_28)]"
            />
            <p className="font-semibold text-[rgb(185_28_28)]">
              Damage Approximation Warning
            </p>
          </div>
          <button
            type="button"
            onClick={() => setWarningCollapsed((value) => !value)}
            aria-expanded={!warningCollapsed}
            aria-controls="burst-damage-warning-body"
            aria-label={
              warningCollapsed
                ? "Expand damage approximation warning"
                : "Minimize damage approximation warning"
            }
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[rgb(185_28_28)] transition-colors hover:bg-[rgb(185_28_28_/_0.08)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(185_28_28_/_0.4)]"
          >
            {warningCollapsed ? (
              <ChevronRight aria-hidden="true" className="h-4 w-4" />
            ) : (
              <ChevronDown aria-hidden="true" className="h-4 w-4" />
            )}
          </button>
        </div>
        {!warningCollapsed && (
          <div id="burst-damage-warning-body" className="mt-2 space-y-2">
            <p>
              This should be used for reference only. There are many known
              factors which will cause the damage number to be very inaccurate.
            </p>
            <div>
              <p>The biggest factors are:</p>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                <li>
                  Awakeners whose burst turn damage increases as the turn goes
                  on
                </li>
                <li>Effects which apply to only one card / awakener</li>
              </ul>
            </div>
            <p>
              This tool does not skip the fact that you have to{" "}
              <strong>READ</strong> the relic conditions and decide that part
              for yourself.
            </p>
            <p>
              More details can be found in the{" "}
              <Link
                href="/manual/search"
                className="font-medium underline underline-offset-2"
              >
                Manual
              </Link>
              .
            </p>
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="min-w-0 space-y-6">
          <div className="rounded-xl border border-[var(--mt-border)] bg-[var(--mt-surface)] p-4 text-center">
            <p className="text-xs font-medium uppercase tracking-wide text-[var(--mt-ink-muted)]">
              Total Burst Damage Approximation
            </p>
            <p className="mt-1 text-3xl font-semibold tabular-nums text-[var(--mt-ink)]">
              {baselineTotal == null || !hasDamageDealer
                ? "—"
                : formatTotal(baselineTotal)}
            </p>
            {teamError && (
              <p className="mt-2 text-xs text-red-600">{teamError}</p>
            )}
            {rankingError && (
              <p className="mt-2 text-xs text-red-600">{rankingError}</p>
            )}
            {importWarning && (
              <p className="mt-2 text-xs text-amber-700">{importWarning}</p>
            )}
          </div>

          <div
            className={cn(
              "relative rounded-xl border border-[var(--mt-border)] bg-[var(--mt-surface)] p-4",
              impactLoading && "min-h-[13rem]",
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <p className="text-xs font-medium uppercase tracking-wide text-[var(--mt-ink-muted)]">
                Relic Impact (by Total Damage %)
              </p>
              <div className="flex items-center gap-3">
                <label
                  className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--mt-ink)]"
                  title="Automatically recalculate relic impact on every change"
                >
                  <input
                    type="checkbox"
                    role="switch"
                    checked={autoUpdate}
                    onChange={(event) => setAutoUpdate(event.target.checked)}
                    className="h-4 w-4 rounded border-[var(--mt-border)] accent-[var(--mt-ember)]"
                  />
                  Auto-update
                </label>
                {!autoUpdate && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={recalculate}
                    disabled={calculateDisabled}
                    title="Calculate relic impact for the current team"
                    className="border-[var(--mt-border)] bg-[rgb(255_245_235_/_0.55)] text-[var(--mt-ink)] hover:bg-[rgb(255_245_235_/_0.9)] focus-visible:ring-[var(--mt-ember)]"
                  >
                    Calculate
                  </Button>
                )}
              </div>
            </div>

            {rankedRows.length > 0 && (
              <p className="mt-1 text-xs text-[var(--mt-ink-muted)]">
                Hover a relic for its resolved effects · Right-click to open it
                on SKeyDB.
              </p>
            )}

            {stale && !rankingBusy && (
              <p className="mt-2 text-xs text-amber-700">
                Selections changed — press Calculate to update percentages and
                totals.
              </p>
            )}
            {manualPreview && (
              <p className="mt-2 text-xs text-[var(--mt-ink-muted)]">
                Select relics freely, then press Calculate to compute impact and
                percentages.
              </p>
            )}

            {!hasAwakener ? (
              <p className="mt-3 text-sm text-[var(--mt-ink-muted)]">
                Select at least one Awakener to compare relics.
              </p>
            ) : !relicCatalog ? (
              catalogError ? (
                <div className="mt-3 space-y-2 text-sm">
                  <p role="alert" className="text-red-600">
                    Could not load relic catalog: {catalogError}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={retryRelicCatalog}
                    className="border-[var(--mt-border)] bg-[rgb(255_245_235_/_0.55)] text-[var(--mt-ink)] hover:bg-[rgb(255_245_235_/_0.9)] focus-visible:ring-[var(--mt-ember)]"
                  >
                    Retry
                  </Button>
                </div>
              ) : (
                <p className="mt-3 text-sm text-[var(--mt-ink-muted)]">
                  Loading relic catalog...
                </p>
              )
            ) : !hasDamageDealer ? (
              <p className="mt-3 text-sm text-[var(--mt-ink-muted)]">
                Select a Damage Dealer to compare relic impact.
              </p>
            ) : rankedRows.length > 0 ? (
              <div className="relative mt-3">
                {groupBoards.map((board) => (
                  <div
                    key={board.key}
                    aria-hidden="true"
                    className="pointer-events-none absolute z-0 rounded-md border border-[var(--mt-border)] bg-[rgb(255_245_235_/_0.4)]"
                    style={{
                      left: board.left,
                      top: board.top,
                      width: board.width,
                      height: board.height,
                    }}
                  />
                ))}
                <ul
                  ref={rankedListRef}
                  className="relative z-10 flex flex-wrap gap-3"
                >
                  {displayItems.map(({ row, groupSize }) => {
                    const candidateKey = row.candidateKey;
                    return (
                      <li
                        key={candidateKey}
                        ref={(el) => {
                          if (el) rankedCardRefs.current.set(candidateKey, el);
                          else rankedCardRefs.current.delete(candidateKey);
                        }}
                        className="w-[76px]"
                      >
                        <RankedRelicButton
                          entry={row.entry}
                          tier={row.tier}
                          replacedTier={row.replacedTier}
                          meta={relicCardMeta.get(
                            relicVariantKey(row.entry.relicId, row.tier),
                          )}
                          disabled={rankingBusy}
                          showPercent
                          percentIncrease={row.percentIncrease}
                          setHint={relicSetHintByCandidateKey.get(candidateKey)}
                          setName={setNameForEntry(row.entry)}
                          groupNote={
                            groupSize > 1
                              ? `${groupSize} relics with the same effect`
                              : null
                          }
                          widthClass="w-full"
                          onAdd={handleAddRelic}
                        />
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : visibleRanking && !rankingBusy ? (
              <p className="mt-3 text-sm text-[var(--mt-ink-muted)]">
                {negligible.length > 0
                  ? "All remaining damage relics are negligible."
                  : "No eligible damage relics for this team."}
              </p>
            ) : !visibleRanking && !rankingBusy ? (
              <p className="mt-3 text-sm text-[var(--mt-ink-muted)]">
                Press Calculate to see relic impact.
              </p>
            ) : null}

            {impactLoading && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 rounded-xl bg-[var(--mt-surface)]">
                <ScammingLoader size="lg" />
                {computing && progress && (
                  <p className="text-xs text-[var(--mt-ink-muted)]">
                    {progress.done}/{progress.total} evaluated
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[var(--mt-border)] bg-[var(--mt-surface)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <button
                type="button"
                aria-expanded={negligibleOpen}
                aria-controls="negligible-relics-content"
                onClick={() => setNegligibleOpen((open) => !open)}
                className="flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-[var(--mt-ink-muted)] hover:text-[var(--mt-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mt-ember)]"
              >
                {negligibleOpen ? (
                  <ChevronDown aria-hidden="true" className="h-4 w-4" />
                ) : (
                  <ChevronRight aria-hidden="true" className="h-4 w-4" />
                )}
                Negligible Relics ({negligible.length})
              </button>
              <label
                className="flex items-center gap-2 text-xs font-medium text-[var(--mt-ink)]"
                title="Relics at or below this Total Damage % move here and are skipped in later calculations"
              >
                Ignore ≤
                <Input
                  ref={negligiblePercentInputRef}
                  type="number"
                  min={MIN_NEGLIGIBLE_PERCENT}
                  max={MAX_NEGLIGIBLE_PERCENT}
                  step={0.1}
                  autoComplete="off"
                  aria-label="Negligible relic threshold percent"
                  value={negligiblePercentText}
                  onChange={(event) =>
                    setNegligiblePercentText(event.target.value)
                  }
                  onBlur={(event) =>
                    commitNegligiblePercent(event.currentTarget.value)
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                  className="w-20 border-[var(--mt-border)] bg-[rgb(255_245_235_/_0.55)] text-[var(--mt-ink)] focus-visible:ring-[var(--mt-ember)]"
                />
                %
              </label>
            </div>
            {negligibleOpen && (
              <div id="negligible-relics-content">
                {negligible.length === 0 ? (
                  <p className="mt-3 text-sm text-[var(--mt-ink-muted)]">
                    No negligible relics.
                  </p>
                ) : (
                  <ul className="mt-3 flex flex-wrap gap-3">
                    {negligible.map((row) => (
                      <li
                        key={relicCandidateKey({
                          relicId: row.entry.relicId,
                          tier: row.tier,
                          replacedTier: row.replacedTier,
                        })}
                        className="w-[76px]"
                      >
                        <RankedRelicButton
                          entry={row.entry}
                          tier={row.tier}
                          replacedTier={row.replacedTier}
                          meta={relicCardMeta.get(
                            relicVariantKey(row.entry.relicId, row.tier),
                          )}
                          disabled={rankingBusy}
                          showPercent={false}
                          percentIncrease={row.percentIncrease}
                          setHint={relicSetHintByCandidateKey.get(
                            relicCandidateKey({
                              relicId: row.entry.relicId,
                              tier: row.tier,
                              replacedTier: row.replacedTier,
                            }),
                          )}
                          setName={setNameForEntry(row.entry)}
                          widthClass="w-full"
                          onAdd={handleAddRelic}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[var(--mt-border)] bg-[var(--mt-surface)] p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-[var(--mt-ink-muted)]">
              Selected Relics ({selectedHoldings.length})
            </p>
            {selectedHoldings.length === 0 ? (
              <p className="mt-2 text-sm text-[var(--mt-ink-muted)]">
                No relics selected yet.
              </p>
            ) : (
              <ul className="mt-3 flex flex-wrap gap-3">
                {selectedHoldings.map(({ relicId, tier, entry }) => {
                  const meta = relicCardMeta.get(
                    relicVariantKey(relicId, tier),
                  );
                  const setName = setNameForEntry(entry);
                  const setLine = setName ? `Set: ${setName}` : null;
                  const removeLabel =
                    tier === "Gold" ? "Remove — returns to Silver" : "Remove";
                  const actionTitle = [removeLabel, meta?.tooltip, setLine]
                    .filter(Boolean)
                    .join("\n");
                  const ariaLabel =
                    tier === "Gold"
                      ? `Remove ${entry.name} — returns to Silver`
                      : `Remove ${entry.name}`;
                  return (
                    <li
                      key={relicVariantKey(relicId, tier)}
                      className="w-[76px]"
                    >
                      <button
                        type="button"
                        onClick={() => handleStepDownRelic(relicId)}
                        disabled={rankingBusy}
                        title={actionTitle}
                        aria-label={
                          setLine ? `${ariaLabel} — ${setLine}` : ariaLabel
                        }
                        onContextMenu={(event) => {
                          if (!meta?.skeydbUrl) return;
                          event.preventDefault();
                          window.open(
                            meta.skeydbUrl,
                            "_blank",
                            "noopener,noreferrer",
                          );
                        }}
                        className="flex w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-transparent p-1 hover:border-[var(--mt-border)] hover:bg-[rgb(255_245_235_/_0.4)] focus-visible:border-[var(--mt-border)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <RelicTile
                          relicName={entry.name}
                          tier={tier}
                          size={56}
                          iconScale={0.78}
                          alt={entry.name}
                        />
                        {setName && (
                          <span className="max-w-full text-center text-[9px] leading-tight text-[var(--mt-ink-muted)]">
                            {setName}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <RelicSetCards
          cards={relicSetCardsResult?.cards ?? []}
          hiddenSetCount={relicSetCardsResult?.hiddenSetCount ?? 0}
          hiddenSetNames={relicSetCardsResult?.hiddenSetNames ?? []}
          hasTeamData={activeTeamData != null}
          catalogReady={relicCatalog != null}
          catalogError={catalogError}
          accountLevel={accountLevel}
          ownedPosseCount={ownedPosseCount}
          hsr={hsr}
          realmNameById={realmNameById}
          disabled={rankingBusy}
          relicCardMeta={relicCardMeta}
          fallbackDescriptions={relicSetFallbackDescriptions}
          onAdvance={handleAddRelic}
          onStepDown={handleStepDownRelic}
        />
      </div>

      <ImportTeamModal
        open={importOpen}
        onOpenChange={setImportOpen}
        onImport={handleImport}
        importing={importing}
        onImportingChange={setImporting}
        importCode={importTeamCodePublic}
      />
    </div>
  );
}
