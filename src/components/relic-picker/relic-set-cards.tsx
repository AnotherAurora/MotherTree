"use client";

import { useMemo } from "react";
import { X } from "lucide-react";
import { RelicTile } from "@/components/relics/relic-tile";
import type { RelicTier } from "@/lib/assets/relic-tier-backgrounds";
import {
  nextRelicTier,
  relicTierPoints,
  relicVariantKey,
} from "@/lib/path-carver/relic-holdings";
import {
  renderRelicSetBonusDescription,
  type RelicSetDescriptionSegment,
} from "@/lib/path-carver/relic-set-descriptions";
import type {
  RelicCatalogEntry,
  RelicSetCard,
  RelicSetCardRelic,
} from "@/lib/path-carver/relic-manifestations";
import { cn } from "@/lib/utils";

export type RelicCardMeta = {
  /** Multi-line `value tag` text for the native tooltip. */
  tooltip: string;
  skeydbUrl?: string;
};

/** Fallback short labels per set id → requirement → joined metadata text. */
export type RelicSetFallbackDescriptions = ReadonlyMap<
  number,
  Readonly<Record<number, string>>
>;

type RelicSetCardsProps = {
  cards: readonly RelicSetCard[];
  hiddenSetCount: number;
  hiddenSetNames?: readonly string[];
  hasTeamData: boolean;
  catalogReady: boolean;
  catalogError?: string | null;
  accountLevel: number;
  ownedPosseCount: number;
  hsr: boolean;
  realmNameById: Readonly<Record<number, string>>;
  disabled: boolean;
  relicCardMeta: ReadonlyMap<string, RelicCardMeta>;
  fallbackDescriptions: RelicSetFallbackDescriptions;
  onAdvance: (entry: RelicCatalogEntry, tier: RelicTier) => void;
  onStepDown: (relicId: number) => void;
};

type EffectView = {
  requirement: 3 | 6;
  segments: RelicSetDescriptionSegment[];
  computed: boolean;
};

function setPointLabel(points: number): string {
  return `${points} set point${points === 1 ? "" : "s"}`;
}

function requiredRealmLabel(
  entry: RelicCatalogEntry,
  realmNameById: Readonly<Record<number, string>>,
): string | null {
  const ids = [entry.requiredRealmId, entry.requiredRealmId2].filter(
    (id): id is number => id != null,
  );
  if (ids.length === 0) return null;
  const names = ids.map((id) => realmNameById[id] ?? `#${id}`);
  return names.join(" and ");
}

function Segments({ segments }: { segments: RelicSetDescriptionSegment[] }) {
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.type === "keyword") {
          return (
            <span
              key={index}
              className="font-medium text-[var(--mt-ember-deep)]"
            >
              {segment.text}
            </span>
          );
        }
        if (segment.type === "value") {
          return (
            <span
              key={index}
              className="font-semibold text-[var(--mt-ember-deep)]"
            >
              {segment.text}
            </span>
          );
        }
        return <span key={index}>{segment.text}</span>;
      })}
    </>
  );
}

function RelicSetRelicTile({
  cardName,
  relic,
  disabled,
  realmNameById,
  relicCardMeta,
  onAdvance,
  onStepDown,
}: {
  cardName: string;
  relic: RelicSetCardRelic;
  disabled: boolean;
  realmNameById: Readonly<Record<number, string>>;
  relicCardMeta: ReadonlyMap<string, RelicCardMeta>;
  onAdvance: (entry: RelicCatalogEntry, tier: RelicTier) => void;
  onStepDown: (relicId: number) => void;
}) {
  const { entry, heldTier, realmGateMet } = relic;
  const nextTier = nextRelicTier(entry.tier, heldTier);
  const metaTier: RelicTier | null =
    heldTier ?? nextTier ?? (entry.tier === "Gold" ? "Silver" : "Cursed");
  const meta = relicCardMeta.get(relicVariantKey(entry.relicId, metaTier));
  const realmLabel = requiredRealmLabel(entry, realmNameById);
  const supportNote = !entry.isDamage
    ? "Support relic — own effect excluded from damage calculation; counts toward set points only"
    : null;
  const effectTooltip = meta?.tooltip?.trim()
    ? meta.tooltip.trim()
    : "No modeled effect data — counts toward set points.";
  const tooltip = [
    effectTooltip,
    `Set: ${cardName}`,
    supportNote,
    realmLabel ? `Requires ${realmLabel} realm` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const isSelected = heldTier != null;
  const isTerminal = heldTier != null && nextTier == null;

  let ariaLabel: string;
  if (!realmGateMet) {
    ariaLabel = `Requires ${realmLabel ?? "unmet"} realm — ${entry.name} in ${cardName}`;
  } else if (heldTier == null && nextTier != null) {
    ariaLabel = `Add ${nextTier} ${entry.name} to ${cardName} (+${setPointLabel(relicTierPoints(nextTier))})`;
  } else if (heldTier === "Silver" && nextTier === "Gold") {
    ariaLabel = `Upgrade ${entry.name} to Gold (+1 set point)`;
  } else if (heldTier != null) {
    ariaLabel = `${heldTier} ${entry.name} selected in ${cardName} — use the step-down button to change`;
  } else {
    ariaLabel = `${entry.name} in ${cardName}`;
  }
  if (supportNote) ariaLabel += " — support relic";

  return (
    <li className="group relative shrink-0">
      <button
        type="button"
        onClick={() => {
          if (!realmGateMet || nextTier == null) return;
          onAdvance(entry, nextTier);
        }}
        disabled={disabled || !realmGateMet}
        aria-label={ariaLabel}
        aria-pressed={isSelected}
        aria-disabled={isTerminal || undefined}
        title={tooltip}
        onContextMenu={(event) => {
          if (!meta?.skeydbUrl) return;
          event.preventDefault();
          window.open(meta.skeydbUrl, "_blank", "noopener,noreferrer");
        }}
        className={cn(
          "relative flex cursor-pointer items-center justify-center rounded-md p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mt-ember)] disabled:cursor-not-allowed",
          !realmGateMet && "cursor-not-allowed",
        )}
      >
        <span className="relative inline-flex">
          <RelicTile
            relicName={entry.name}
            tier={metaTier}
            size={40}
            iconScale={0.78}
            alt={entry.name}
            className={cn(
              "transition-opacity",
              realmGateMet
                ? isSelected
                  ? undefined
                  : "opacity-45 grayscale group-hover:opacity-80"
                : "opacity-25 grayscale",
            )}
          />
        </span>
      </button>
      {heldTier != null && (
        <button
          type="button"
          onClick={() => onStepDown(entry.relicId)}
          disabled={disabled}
          aria-label={
            heldTier === "Gold"
              ? `Step down ${entry.name} to Silver`
              : `Remove ${entry.name} from ${cardName}`
          }
          title={heldTier === "Gold" ? "Step down to Silver" : "Remove relic"}
          className="absolute -right-1.5 -top-1.5 z-10 inline-flex h-4 w-4 items-center justify-center rounded-full border border-[var(--mt-border)] bg-[var(--mt-surface-strong)] text-[var(--mt-ink)] opacity-100 shadow-sm transition-opacity hover:bg-[rgb(255_245_235_/_0.9)] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mt-ember)] disabled:cursor-not-allowed disabled:opacity-50 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100"
        >
          <X aria-hidden="true" className="h-2.5 w-2.5" />
        </button>
      )}
    </li>
  );
}

function RelicSetCardItem({
  card,
  accountLevel,
  ownedPosseCount,
  hsr,
  realmNameById,
  fallbackDescriptions,
  disabled,
  relicCardMeta,
  onAdvance,
  onStepDown,
}: {
  card: RelicSetCard;
  accountLevel: number;
  ownedPosseCount: number;
  hsr: boolean;
  realmNameById: Readonly<Record<number, string>>;
  fallbackDescriptions: RelicSetFallbackDescriptions;
  disabled: boolean;
  relicCardMeta: ReadonlyMap<string, RelicCardMeta>;
  onAdvance: (entry: RelicCatalogEntry, tier: RelicTier) => void;
  onStepDown: (relicId: number) => void;
}) {
  const effects = useMemo<EffectView[]>(() => {
    const requirements: (3 | 6)[] = [3, 6];
    return requirements.map((requirement) => {
      const view = renderRelicSetBonusDescription({
        setName: card.name,
        points: requirement,
        inputs: { accountLevel, ownedPosseCount, hsr },
        fallbackText: fallbackDescriptions.get(card.setId)?.[requirement],
      });
      return {
        requirement,
        segments: view.segments,
        computed: view.computed,
      };
    });
  }, [
    card.setId,
    card.name,
    accountLevel,
    ownedPosseCount,
    hsr,
    fallbackDescriptions,
  ]);

  const hasComputed = effects.some((effect) => effect.computed);
  const pointsLabel =
    card.points > 6 ? `${card.points} pts` : `${Math.min(card.points, 6)}/6 pts`;
  const statusLabel = !card.effectEnabled
    ? "Effect off"
    : card.activeBreakpoint === 6
      ? "6-set active"
      : card.activeBreakpoint === 3
        ? "3-set active"
        : card.points <= 0
          ? "No bonus yet"
          : "Next 3-set";
  const statusTitle = !card.effectEnabled
    ? "Set effects are not applied in the damage calculation"
    : card.activeBreakpoint != null
      ? `${card.activeBreakpoint}-set bonus is active and applied in the calculation`
      : "No set bonus active yet";
  const filledSegments = Math.min(card.points, 6);

  return (
    <li>
      <article className="rounded-lg border border-[var(--mt-border)] bg-[rgb(255_245_235_/_0.35)] p-3">
        <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
          <div className="min-w-0">
            <h3
              className="truncate font-[family-name:var(--font-mother-display)] text-sm font-semibold text-[var(--mt-ink)]"
              title={card.name}
            >
              {card.name}
            </h3>
            <p className="mt-0.5 text-[10px] text-[var(--mt-ink-muted)]">
              {card.relics.length} {card.relics.length === 1 ? "relic" : "relics"}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
            <span
              className={cn(
                "rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums",
                card.effectEnabled && card.activeBreakpoint != null
                  ? "bg-[rgb(185_28_28_/_0.1)] text-[var(--mt-ember-deep)]"
                  : "bg-[rgb(42_28_22_/_0.08)] text-[var(--mt-ink-muted)]",
              )}
            >
              {pointsLabel}
            </span>
            <span
              title={statusTitle}
              className={cn(
                "rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                !card.effectEnabled
                  ? "bg-[rgb(42_28_22_/_0.08)] text-[var(--mt-ink-muted)]"
                  : card.activeBreakpoint != null
                    ? "bg-[rgb(185_28_28_/_0.1)] text-[var(--mt-ember-deep)]"
                    : "bg-[rgb(42_28_22_/_0.08)] text-[var(--mt-ink-muted)]",
              )}
            >
              {statusLabel}
            </span>
          </div>
        </div>

        <div
          role="progressbar"
          aria-label={`${card.name} set progress`}
          aria-valuemin={0}
          aria-valuemax={6}
          aria-valuenow={filledSegments}
          className="mt-2 flex gap-0.5"
        >
          {Array.from({ length: 6 }, (_, index) => (
            <span
              key={index}
              aria-hidden="true"
              className={cn(
                "h-1 flex-1 rounded-full",
                index < filledSegments
                  ? card.effectEnabled
                    ? "bg-[var(--mt-ember)]"
                    : "bg-[var(--mt-ink-muted)]"
                  : "bg-[rgb(42_28_22_/_0.1)]",
              )}
            />
          ))}
        </div>

        <div className="mt-3 space-y-1.5">
          {effects.map((effect) => {
            const active = card.activeBreakpoint === effect.requirement;
            const replaced =
              effect.requirement === 3 && card.activeBreakpoint === 6;
            return (
              <div
                key={effect.requirement}
                className={cn(
                  "flex items-start gap-2 rounded-md border p-2",
                  active
                    ? "border-[var(--mt-ember)] bg-[rgb(255_241_228_/_0.85)]"
                    : "border-[var(--mt-border)] bg-[rgb(255_245_235_/_0.35)]",
                  replaced && "opacity-60",
                )}
              >
                <span
                  aria-label={`${effect.requirement}-point bonus`}
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold",
                    active
                      ? "bg-[var(--mt-ember)] text-[rgb(255_248_240)]"
                      : "bg-[rgb(42_28_22_/_0.08)] text-[var(--mt-ink-muted)]",
                  )}
                >
                  {effect.requirement}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs leading-snug text-[var(--mt-ink)]">
                    <Segments segments={effect.segments} />
                  </p>
                  {replaced && (
                    <p className="mt-0.5 text-[10px] text-[var(--mt-ink-muted)]">
                      Replaced at 6 pts
                    </p>
                  )}
                </div>
              </div>
            );
          })}
          {hasComputed && (
            <p className="text-[10px] text-[var(--mt-ink-muted)]">
              Scaled for Lv {accountLevel} · Posse {ownedPosseCount}
              {hsr ? " · HSR" : ""}
            </p>
          )}
          {!card.effectEnabled && (
            <p className="text-[10px] text-[var(--mt-ink-muted)]">
              Not included in the damage calculation (support set).
            </p>
          )}
        </div>

        {card.relics.length === 0 ? (
          <p className="mt-3 text-[10px] text-[var(--mt-ink-muted)]">
            No relics modeled for this set.
          </p>
        ) : (
          <ul className="mt-4 grid grid-cols-7 justify-items-center gap-x-0.5 gap-y-2">
            {card.relics.map((relic) => (
              <RelicSetRelicTile
                key={relic.entry.relicId}
                cardName={card.name}
                relic={relic}
                disabled={disabled}
                realmNameById={realmNameById}
                relicCardMeta={relicCardMeta}
                onAdvance={onAdvance}
                onStepDown={onStepDown}
              />
            ))}
          </ul>
        )}
      </article>
    </li>
  );
}

export function RelicSetCards({
  cards,
  hiddenSetCount,
  hiddenSetNames = [],
  hasTeamData,
  catalogReady,
  catalogError,
  accountLevel,
  ownedPosseCount,
  hsr,
  realmNameById,
  disabled,
  relicCardMeta,
  fallbackDescriptions,
  onAdvance,
  onStepDown,
}: RelicSetCardsProps) {
  const showCards = hasTeamData && catalogReady;
  const prompt = !hasTeamData
    ? "Select a team to see available relic sets."
    : !catalogReady
      ? catalogError
        ? "Relic catalog unavailable."
        : "Loading relic catalog..."
      : cards.length === 0
        ? "No relic sets available for this team's realms."
        : null;

  return (
    <aside className="min-w-0 self-start rounded-xl border border-[var(--mt-border)] bg-[rgb(237_214_190)] lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto lg:overscroll-contain">
      <div className="rounded-t-xl border-b border-[var(--mt-border)] bg-[rgb(228_201_168)] p-4 lg:sticky lg:top-0 lg:z-10">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-[var(--mt-ink-muted)]">
            Relic Sets
          </p>
          {showCards && (
            <span className="text-[10px] tabular-nums text-[var(--mt-ink-muted)]">
              {cards.length} available
            </span>
          )}
        </div>
        <p className="mt-1 text-xs text-[var(--mt-ink-muted)]">
          Sorted by points toward 6-set. Click a relic to select; click a held
          relic to upgrade.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[var(--mt-ink-muted)]">
          <span className="inline-flex items-center gap-1">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-sm bg-zinc-700"
            />
            Selected
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-sm bg-zinc-500 opacity-45 grayscale"
            />
            Not selected
          </span>
        </div>
      </div>

      <div className="p-4 pt-3">
        {prompt != null ? (
          <p className="text-sm text-[var(--mt-ink-muted)]">{prompt}</p>
        ) : (
          <ul className="space-y-3">
            {cards.map((card) => (
              <RelicSetCardItem
                key={card.setId}
                card={card}
                accountLevel={accountLevel}
                ownedPosseCount={ownedPosseCount}
                hsr={hsr}
                realmNameById={realmNameById}
                fallbackDescriptions={fallbackDescriptions}
                disabled={disabled}
                relicCardMeta={relicCardMeta}
                onAdvance={onAdvance}
                onStepDown={onStepDown}
              />
            ))}
          </ul>
        )}
        {showCards && hiddenSetCount > 0 && (
          <p
            className="mt-3 text-xs text-[var(--mt-ink-muted)]"
            title={
              hiddenSetNames.length > 0 ? hiddenSetNames.join(", ") : undefined
            }
          >
            {hiddenSetCount} {hiddenSetCount === 1 ? "set" : "sets"}{" "}
            unavailable for this team&apos;s realms
          </p>
        )}
      </div>
    </aside>
  );
}
