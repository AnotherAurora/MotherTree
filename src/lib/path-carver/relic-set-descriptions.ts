import relicSetDescriptionsJson from "@/lib/assets/maps/relic-set-descriptions.json";
import {
  resolveRelicValueScalar,
  type RelicBaseFormula,
} from "@/lib/path-carver/relic-research-curve";

/** One structured SKeyDB description arg (`descriptionArgs.ArgN`). */
export type SkeydbRelicSetArg = {
  kind: string;
  /** `fixed` arg literal. */
  value?: number | string;
  /** `computed` arg metadata (e.g. `formulaKey: "scaled"`). */
  formulaKey?: string;
  /** `computed` arg base formula (`esotericResearchDepth`, …). */
  baseFormula?: string | null;
  /** `computed` arg inputs; informational, the resolver uses the live inputs. */
  inputs?: readonly string[];
  /** `computed` arg multiplier. */
  multiplier?: number;
};

export type SkeydbRelicSetBonus = {
  points: number;
  descriptionTemplate: string;
  descriptionArgs: Record<string, SkeydbRelicSetArg>;
};

export type SkeydbRelicSetEntry = {
  skeydbSetId: string;
  name: string;
  sortOrder: number;
  bonuses: SkeydbRelicSetBonus[];
};

export type SkeydbRelicSetDescriptions = {
  source: {
    repo: string;
    commit: string;
    path: string;
    license: string;
  };
  sets: SkeydbRelicSetEntry[];
};

/** Bundled, trimmed snapshot of SKeyDB `relic-sets.json`. */
export const RELIC_SET_DESCRIPTIONS =
  relicSetDescriptionsJson as SkeydbRelicSetDescriptions;

function normalizeSetName(name: string): string {
  return name.trim().toLowerCase();
}

const descriptionByNormalizedName = new Map<string, SkeydbRelicSetEntry>();
for (const set of RELIC_SET_DESCRIPTIONS.sets) {
  descriptionByNormalizedName.set(normalizeSetName(set.name), set);
}

/** Bundled bonus for a set display name + point requirement, or null. */
export function getRelicSetDescription(
  setName: string,
  points: number,
): SkeydbRelicSetBonus | null {
  const set = descriptionByNormalizedName.get(normalizeSetName(setName));
  if (!set) return null;
  return set.bonuses.find((bonus) => bonus.points === points) ?? null;
}

const BASE_FORMULAS = new Set<string>([
  "accountStageGrowth",
  "esotericResearchDepth",
  "occultResearchDepth",
]);

function toBaseFormula(value: string | null | undefined): RelicBaseFormula | null {
  if (typeof value !== "string") return null;
  return BASE_FORMULAS.has(value) ? (value as RelicBaseFormula) : null;
}

export type RelicSetDescriptionRenderInputs = {
  accountLevel: number;
  ownedPosseCount: number;
  hsr: boolean;
};

export type RelicSetDescriptionSegment = {
  type: "text" | "keyword" | "value";
  text: string;
};

/** Resolve one `[ArgN]` placeholder; null when it cannot be resolved. */
function resolveArgText(
  arg: SkeydbRelicSetArg | undefined,
  inputs: RelicSetDescriptionRenderInputs,
): string | null {
  if (arg == null || typeof arg !== "object") return null;
  if (arg.kind === "fixed") {
    if (arg.value == null) return null;
    return String(arg.value);
  }
  if (arg.kind === "computed") {
    const multiplier = arg.multiplier;
    if (typeof multiplier !== "number" || !Number.isFinite(multiplier)) {
      return null;
    }
    const resolved = resolveRelicValueScalar({
      kind: "computed",
      baseFormula: toBaseFormula(arg.baseFormula),
      valueScalar: multiplier,
      accountLevel: inputs.accountLevel,
      ownedPosseCount: inputs.ownedPosseCount,
      hsr: inputs.hsr,
    });
    return String(Math.round(resolved));
  }
  return null;
}

const TOKEN_PATTERN = /\[([A-Za-z0-9_]+)\]|\{([^{}]*)\}|<Bold:([^<>]+)>/g;

function pushSegment(
  segments: RelicSetDescriptionSegment[],
  type: RelicSetDescriptionSegment["type"],
  text: string,
): void {
  if (!text) return;
  const last = segments[segments.length - 1];
  if (last && last.type === type && type === "text") {
    last.text += text;
    return;
  }
  segments.push({ type, text });
}

/**
 * Render a SKeyDB description template into styled segments:
 * - `[ArgN]` → resolved fixed/computed value (`value` segment; unknown args
 *   stay verbatim as text).
 * - `{Token}` / `{derived:Label}` / `{overlay:Label}` → keyword (`keyword`
 *   segment; label after the last `:`; braces removed).
 * - `<Bold:text>` → plain text (markup stripped).
 */
export function renderRelicSetDescription(
  template: string,
  args: Record<string, SkeydbRelicSetArg> | null | undefined,
  inputs: RelicSetDescriptionRenderInputs,
): RelicSetDescriptionSegment[] {
  const segments: RelicSetDescriptionSegment[] = [];
  let cursor = 0;
  TOKEN_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_PATTERN.exec(template)) !== null) {
    if (match.index > cursor) {
      pushSegment(segments, "text", template.slice(cursor, match.index));
    }
    const raw = match[0];
    const argName = match[1];
    const tokenContent = match[2];
    const boldContent = match[3];

    if (argName != null) {
      const resolved = resolveArgText(args?.[argName], inputs);
      if (resolved != null) {
        pushSegment(segments, "value", resolved);
      } else {
        pushSegment(segments, "text", raw);
      }
    } else if (tokenContent != null) {
      const trimmed = tokenContent.trim();
      if (!trimmed) {
        pushSegment(segments, "text", raw);
      } else {
        const colon = trimmed.lastIndexOf(":");
        const label =
          colon >= 0 ? trimmed.slice(colon + 1).trim() : trimmed;
        if (label) {
          pushSegment(segments, "keyword", label);
        } else {
          pushSegment(segments, "text", raw);
        }
      }
    } else if (boldContent != null) {
      pushSegment(segments, "text", boldContent);
    }
    cursor = match.index + raw.length;
  }
  if (cursor < template.length) {
    pushSegment(segments, "text", template.slice(cursor));
  }
  return segments;
}

/** Plain-text rendering (no styling) for tooltips / smoke checks. */
export function renderRelicSetDescriptionText(
  template: string,
  args: Record<string, SkeydbRelicSetArg> | null | undefined,
  inputs: RelicSetDescriptionRenderInputs,
): string {
  return renderRelicSetDescription(template, args, inputs)
    .map((segment) => segment.text)
    .join("");
}

/** True when the bundled bonus resolves at least one computed `[ArgN]`. */
export function hasComputedRelicSetArg(
  setName: string,
  points: number,
): boolean {
  const bonus = getRelicSetDescription(setName, points);
  if (!bonus) return false;
  return Object.values(bonus.descriptionArgs).some(
    (arg) => arg != null && arg.kind === "computed",
  );
}

export type RelicSetBonusDescriptionView = {
  segments: RelicSetDescriptionSegment[];
  computed: boolean;
  usedFallback: boolean;
};

/**
 * Resolve a set breakpoint for display: bundled SKeyDB description when
 * available, else the provided per-row metadata labels, else
 * "Description unavailable.".
 */
export function renderRelicSetBonusDescription(args: {
  setName: string;
  points: number;
  inputs: RelicSetDescriptionRenderInputs;
  fallbackText?: string | null;
}): RelicSetBonusDescriptionView {
  const bundled = getRelicSetDescription(args.setName, args.points);
  if (bundled) {
    return {
      segments: renderRelicSetDescription(
        bundled.descriptionTemplate,
        bundled.descriptionArgs,
        args.inputs,
      ),
      computed: hasComputedRelicSetArg(args.setName, args.points),
      usedFallback: false,
    };
  }
  const fallback = args.fallbackText?.trim();
  return {
    segments: [
      { type: "text", text: fallback ? fallback : "Description unavailable." },
    ],
    computed: false,
    usedFallback: true,
  };
}
