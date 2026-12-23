import {
  awakenerStatForDependency,
  buildAwakenersById,
  effectiveManifestationScalar,
  effectiveOverrideFactor,
  isInteractionImmuneSubject,
  isPercentDependencyStat,
  sumTeamRealmMastery,
  type EffectiveScalarOptions,
} from "@/lib/path-carver/effective-value-scalar";
import { manifestationHitCountKey } from "@/lib/path-carver/copy-instances";
import { combineSameTagScalar } from "@/lib/path-carver/combine-same-tag-scalar";
import {
  ATTACKER_POISON_FIXED_TAG_ID,
  ATTACKER_TENTACLE_TAG_ID,
  buildHitTentacleSynthetics,
  collectPrePoolTentacleAttackBuckets,
  combineTentacleHitPoisonScalarForOwner,
  combineTduFamilyPoolBreakdown,
  computeHitTentacleProduct,
  isHitTentacleSkipModifier,
  SPECIAL_TENTACLE_HIT_POISON_TAG_ID,
  TENTACLE_TDU_FAMILY_POOL_LABEL,
} from "@/lib/path-carver/hit-tentacle-attack";
import {
  applyBirthRitualSacrificeConversion,
  SPECIAL_BIRTH_RITUAL_TAG_ID,
} from "@/lib/path-carver/birth-ritual-sacrifice";
import {
  applyActiveDamageToBleedConversion,
  ATTACKER_NON_ACTIVE_DAMAGE_BLEED_DAMAGE_TAG_ID,
  SPECIAL_ACTIVE_DAMAGE_TO_BLEED_TAG_ID,
} from "@/lib/path-carver/active-damage-to-bleed";
import { applyAllTentacleAttackHop } from "@/lib/path-carver/all-tentacle-attack";
import {
  computeTentacleCritDamage,
  computeTentacleCritRate,
  formatTentacleCritDetail,
  TENTACLE_CRIT_DAMAGE_LABEL,
  TENTACLE_CRIT_RATE_LABEL,
} from "@/lib/path-carver/tentacle-crit";
import { matchesDemandTag } from "@/lib/simulator/tag-matching";
import type { TeamRealmResolution } from "@/lib/team-data/resolve-team-realms";
import {
  DEFAULT_COPY_INSTANCE_FIELDS,
  NON_REALM_MANIFESTATION_FIELDS,
  type Awakener,
  type AwakenerLocalManifestationInteraction,
  type DefaultInteraction,
  type Layer,
  type Manifestation,
  type OperationType,
  type SourceType,
  type Tag,
  type TargetType,
  type TeamData,
} from "@/lib/team-data/types";

/** Multi-pass chain limit until values stabilize. Documented for Phase 2a/2b/2c. */
export const INTERACTION_MAX_PASSES = 8;

/** @deprecated Prefer subject-centric evaluation; kept for Attacker.* checks. */
export function isLeafManifestation(m: Manifestation): boolean {
  return m.tagName.startsWith("Attacker.");
}

export function isAttackerTagName(tagName: string): boolean {
  return tagName.startsWith("Attacker.");
}

/** Existence-gated targets: interactions must not invent these without Layer A base. */
export function isAttackerOrDefenderTag(tagName: string): boolean {
  return (
    tagName.startsWith("Attacker.") || tagName.startsWith("Defender.")
  );
}

/**
 * Amplify rows require Layer A / created-base presence.
 * Create rows (createsBase) may invent Support and Attacker/Defender targets.
 */
export function requiresTargetBasePresence(
  interaction: DefaultInteraction,
  _targetTagName: string,
): boolean {
  return !interaction.createsBase;
}

const TEAM_POOL_OWNER = "*team*";
const REALM_OWNER = "realm";
const DEFERRED_CREATE_SUBJECT_KEY = "deferred-create";
const DEFERRED_CREATE_SUBJECT_LABEL = "Deferred create (closure)";
const DEFERRED_STACK_AMPLIFY_SUBJECT_KEY = "deferred-stack-amplify";
const DEFERRED_STACK_AMPLIFY_SUBJECT_LABEL =
  "Deferred stack amplify (closure0)";
const DEFERRED_AMPLIFY_SUBJECT_KEY = "deferred-amplify";
const DEFERRED_AMPLIFY_SUBJECT_LABEL = "Deferred amplify (closure)";
const AD_TO_BLEED_AMPLIFY_SUBJECT_KEY = "active-damage-to-bleed-amplify";
const AD_TO_BLEED_AMPLIFY_SUBJECT_LABEL = "Active Damage to Bleed amplify";
const HIT_TENTACLE_SUBJECT_LABEL = "Hit = Tentacle Attack";
const TENTACLE_HIT_POISON_SUBJECT_LABEL = "Tentacle Hit = Poison";
const TENTACLE_TDU_POOL_SUBJECT_LABEL = "Tentacle TDU pool";
const SPECIAL_HIT_TENTACLE_ATTACK = "Special.Hit = Tentacle Attack";
const SPECIAL_TENTACLE_HIT_POISON = "Special.Tentacle Hit = Poison";
const TENTACLE_TDU_POOL_ID_OFFSET = 6_000_000;
const TENTACLE_POISON_FIXED_ID_OFFSET = 6_200_000;

const ATTACKER_POISON_FIXED = "Attacker.Poison.Fixed";
const TENTACLE = "Attacker.Tentacle";

const DEBUFF_CORROSION = "Support.Debuff.Corrosion";
const DEBUFF_ANCIENT_EMBERS = "Support.Debuff.Ancient Embers";
/**
 * Debuff stacks converted to damage via `creates_base` (debuff ×3 → damage).
 * Their damage create must defer past the subject loop so it reads the
 * finalized stack — Increase Gain, local unique_scaling, hitCount copies —
 * not the Layer A single-hit scalar. Scoped to Corrosion / Ancient Embers.
 */
const DEFERRED_DEBUFF_STACK_TAG_NAMES = new Set<string>([
  DEBUFF_CORROSION,
  DEBUFF_ANCIENT_EMBERS,
]);

type OwnerKey = string;
type OwnerTotals = Map<OwnerKey, Map<number, number>>;

/**
 * Authoritative snapshots for refinement / deferred hops. Locked keys are
 * owner + tag buckets represented by finalized synthetic rows; interactions
 * targeting them are skipped so inbound ops (e.g. 45 → 44) are not re-applied.
 */
type ModifierResolutionContext = {
  lockedOwnerValues: OwnerTotals;
  lockedKeys: ReadonlySet<string>;
};

function modifierLockKey(owner: OwnerKey, tagId: number): string {
  return `${owner}\u0000${tagId}`;
}

function isLockedModifierTarget(
  modifierResolution: ModifierResolutionContext | undefined,
  owner: OwnerKey,
  tagId: number,
): boolean {
  if (modifierResolution == null) return false;
  return modifierResolution.lockedKeys.has(modifierLockKey(owner, tagId));
}

/** Subject refinement keeps its own tag unlocked (its row is not a snapshot). */
function modifierResolutionExcludingTag(
  modifierResolution: ModifierResolutionContext,
  tagId: number,
): ModifierResolutionContext {
  const suffix = `\u0000${tagId}`;
  const lockedKeys = new Set<string>();
  for (const key of modifierResolution.lockedKeys) {
    if (!key.endsWith(suffix)) lockedKeys.add(key);
  }
  return {
    lockedOwnerValues: modifierResolution.lockedOwnerValues,
    lockedKeys,
  };
}

/** Placeholder until Phase 1/2 stamps the owning subject path. */
const UNSET_SUBJECT_KEY = "unset";
const UNSET_SUBJECT_LABEL = "unset";
const PHASE1_CREATE_SUBJECT_KEY = "phase1-create";
const PHASE1_CREATE_SUBJECT_LABEL = "Phase 1 create (team)";

export type ScalarMathStep =
  | {
      kind: "base";
      tagId: number;
      tagName: string;
      owner: string;
      /** Effective scalar after dependency_stat scaling (Phase 2b). */
      scalar: number;
      /** Raw value_scalar before dependency_stat scaling. */
      rawScalar: number;
      sourceLabel: string;
      /** Subject path key (sourceKind:id) for debug regrouping. */
      subjectKey: string;
      /** Subject path display label for debug regrouping. */
      subjectLabel: string;
      /** ATM / manifestation metadata for subject-header debug display. */
      metadata: string | null;
    }
  | {
      kind: "op";
      tagId: number;
      tagName: string;
      owner: string;
      op: OperationType;
      modifierTagName: string;
      modifierValue: number;
      factor: number;
      before: number;
      afterRaw: number;
      after: number;
      rounded: boolean;
      pass: number;
      /** Modifier manifestation sources that drove this op (for debug display). */
      effectSources: string[];
      /**
       * Set when this op came from an interaction with buff_target_type_restriction
       * that matched the leaf context (Phase 2b). Skipped restrictions emit no step.
       */
      buffRestrictionMet?: SourceType;
      /** Leaf source_type context for the run that produced this op. */
      leafContext?: SourceType | null;
      /** Effective layer band for this op (local unique_scaling layer wins when set). */
      layer: Layer | null;
      /**
       * Phase 3b / 3h — unique_scaling / direct_modifier provenance for Review Tags debug.
       * Absent for plain tag_default_interaction ops.
       */
      uniqueScaling?: "patch" | "invent" | "base_stat" | "direct_modifier";
      /** Subject path key (sourceKind:id or phase1-create) for debug regrouping. */
      subjectKey: string;
      /** Subject path display label for debug regrouping. */
      subjectLabel: string;
    }
  | {
      kind: "hitCount";
      tagId: number;
      tagName: string;
      owner: string;
      sourceLabel: string;
      /** Subject value after Layer B (single-hit). */
      finishedOnce: number;
      hitCount: number;
      /** finishedOnce × hitCount. */
      after: number;
      /** Compact instances × copies note. */
      detail: string;
      /** Subject path key (sourceKind:id) for debug regrouping. */
      subjectKey: string;
      /** Subject path display label for debug regrouping. */
      subjectLabel: string;
    }
  | {
      kind: "aftereffect";
      /** Target tag receiving the emit. */
      tagId: number;
      tagName: string;
      owner: string;
      op: OperationType;
      finishedOnce: number;
      factor: number;
      /** op(finishedOnce, factor) — not op(folded, factor). */
      contribution: number;
      hitCount: number;
      /** contribution × hitCount, merged via is_additive. */
      merged: number;
      before: number;
      after: number;
      layer: Layer | null;
      targetType: TargetType;
      /** True when this write invented isCreatedBase on the owner. */
      invented: boolean;
      sourceLabel: string;
      subjectKey: string;
      subjectLabel: string;
      /** Parent ATM metadata (source subject) for debug display. */
      metadata: string | null;
    }
  | { kind: "special"; label: string; detail: string }
  | {
      kind: "total";
      tagId: number;
      tagName: string;
      total: number;
      /** Same default as merge helpers: missing tag → additive. */
      isAdditive: boolean;
      isPercent: boolean;
    };

export type ApplyInteractionsInput = {
  manifestations: Manifestation[];
  /** Layer A applied manifestations only. */
  appliedManifestations: Manifestation[];
  defaultInteractions: DefaultInteraction[];
  tagsById: Record<number, Tag>;
  /** Awakener id → row for dependency_stat scaling. */
  awakenersById: ReadonlyMap<number, Awakener>;
  /** Awakener id → display name for debug source labels. */
  awakenerNamesById?: ReadonlyMap<number, string>;
  /**
   * Leaf / demand source_type for this calculation path (Option B).
   * When set (including explicitly null), restricted interactions gate on it.
   * Omit only for internal sub-calls that already baked context in.
   */
  leafContext?: SourceType | null;
  /** Final team Max HP for dependency_stat=team_max_hp resolution. */
  teamMaxHp?: number | null;
  /** Team sum of total-base realmMastery for realm rows. */
  realmMasteryTotal?: number;
  /** Team realm resolution for realm pure / combo scaling. */
  teamRealms?: TeamRealmResolution;
  /**
   * sourceKind:id → instance_count × effectiveCopies.
   * Applied after each Layer B subject path at merge (finishedOnce × hitCount).
   * Missing keys (synthetics / transfers) default to 1.
   */
  hitCountByManifestationKey?: ReadonlyMap<string, number>;
  /**
   * When false, skip building the debug `steps` trace entirely. Values are
   * unchanged; callers that only read `totalsByTagId` (e.g. the Relic Picker
   * ranking sweep) avoid the allocation cost. Defaults to true.
   */
  collectSteps?: boolean;
};

export type ApplyInteractionsResult = {
  /** Post-interaction team totals by tag id. */
  totalsByTagId: Map<number, number>;
  /** Step-by-step Scalar Sum calculation trace for debug UI. */
  steps: ScalarMathStep[];
};

type MathOpResult = {
  raw: number;
  after: number;
  rounded: boolean;
};

function hitCountForSubject(
  m: Manifestation,
  hitCountByManifestationKey: ReadonlyMap<string, number> | undefined,
): number {
  return hitCountByManifestationKey?.get(manifestationHitCountKey(m)) ?? 1;
}

function formatHitCountDetail(m: Manifestation, hitCount: number): string {
  const copies =
    m.instanceCount !== 0 ? hitCount / m.instanceCount : hitCount;
  const copiesLabel = Number.isInteger(copies)
    ? String(copies)
    : String(copies);
  return `instances ${m.instanceCount} × copies ${copiesLabel}`;
}

function ownerKeyFor(m: Manifestation): OwnerKey {
  if (m.sourceKind === "posse") return "posse";
  if (m.sourceKind === "relic") return "relic";
  if (m.sourceKind === "realm") return REALM_OWNER;
  if (m.awakenerId != null) return `awakener:${m.awakenerId}`;
  return `orphan:${m.sourceKind}:${m.id}`;
}

/**
 * A target_type=self Birth Ritual subject is scoped to its owning awakener.
 * Only rows that resolve to an awakener qualify — posse / realm (awakenersId
 * null) are always treated as team scope, even if labeled self.
 */
function isSelfBirthRitualSubject(m: Manifestation): boolean {
  return (
    m.tagId === SPECIAL_BIRTH_RITUAL_TAG_ID &&
    m.targetType === "self" &&
    m.awakenerId != null
  );
}

/** Accumulate a finished self Birth Ritual amount into the owner's self bucket. */
function recordBirthRitualSelf(
  totals: Map<OwnerKey, number>,
  subject: Manifestation,
  owner: OwnerKey,
  amount: number,
): void {
  if (amount === 0 || !isSelfBirthRitualSubject(subject)) return;
  const current = totals.get(owner) ?? 0;
  totals.set(owner, current + amount);
}

/**
 * A target_type=self tag-181 subject is scoped to its owning awakener.
 * Only rows that resolve to an awakener qualify — posse / realm (awakenerId
 * null) are always treated as team scope, even if labeled self.
 */
function isSelfActiveDamageToBleedSubject(m: Manifestation): boolean {
  return (
    m.tagId === SPECIAL_ACTIVE_DAMAGE_TO_BLEED_TAG_ID &&
    m.targetType === "self" &&
    m.awakenerId != null
  );
}

/** Accumulate a finished self tag-181 amount into the owner's self bucket. */
function recordActiveDamageToBleedSelf(
  totals: Map<OwnerKey, number>,
  subject: Manifestation,
  owner: OwnerKey,
  amount: number,
): void {
  if (amount === 0 || !isSelfActiveDamageToBleedSubject(subject)) return;
  const current = totals.get(owner) ?? 0;
  totals.set(owner, current + amount);
}

function sourceLabelFor(
  m: Manifestation,
  awakenerNamesById?: ReadonlyMap<number, string>,
): string {
  if (m.sourceKind === "posse") {
    return m.sourceName ?? "posse";
  }
  if (m.sourceKind === "relic") {
    return m.sourceName != null ? `relic:${m.sourceName}` : "relic";
  }
  if (m.sourceKind === "realm") {
    return m.sourceName != null ? `realm:${m.sourceName}` : "realm";
  }

  const awakenerName =
    m.awakenerId != null
      ? (awakenerNamesById?.get(m.awakenerId) ?? `#${m.awakenerId}`)
      : null;

  if (m.sourceKind === "awakener") {
    return (
      m.sourceName ??
      awakenerName ??
      `awakener #${m.id}`
    );
  }

  const entityName = m.sourceName ?? m.sourceKind;
  if (awakenerName != null) {
    return `${entityName} (${awakenerName})`;
  }
  return m.sourceName != null ? entityName : `${entityName} #${m.id}`;
}

function effectSourcesFromManifests(
  manifests: Manifestation[],
  awakenerNamesById?: ReadonlyMap<number, string>,
): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const m of manifests) {
    const label = sourceLabelFor(m, awakenerNamesById);
    if (seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
  }
  return labels;
}

/** Pass ranks: pre_add=0, add|null=1, post_add=2. */
function layerRank(layer: Layer | null | undefined): number {
  if (layer === "pre_add") return 0;
  if (layer === "post_add") return 2;
  // "add" and null share the additive band.
  return 1;
}

function opTiebreak(op: OperationType): number {
  return op === "add_scaled" ? 0 : 1;
}

/** Null sorts after numbers (posse / realm / created-base often have both null). */
function compareNullLast(
  a: number | null | undefined,
  b: number | null | undefined,
): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a - b;
}

/**
 * Phase 3c subject order: slotIndex → awakenerId → tagId → sourceKind → id.
 * Null last on slotIndex / awakenerId.
 */
function compareSubjects(a: Manifestation, b: Manifestation): number {
  const slot = compareNullLast(a.slotIndex, b.slotIndex);
  if (slot !== 0) return slot;
  const awakener = compareNullLast(a.awakenerId, b.awakenerId);
  if (awakener !== 0) return awakener;
  if (a.tagId !== b.tagId) return a.tagId - b.tagId;
  if (a.sourceKind !== b.sourceKind) {
    return a.sourceKind < b.sourceKind ? -1 : 1;
  }
  return a.id - b.id;
}

function isCreatesBaseEdge(interaction: DefaultInteraction): boolean {
  return interaction.createsBase && !interaction.amplifiesSubject;
}

/** Invent edges write only the exact target_tag_id (no prefix fan-out). */
function exactCreateTargetTag(
  interaction: DefaultInteraction,
  tagsById: Record<number, Tag>,
): Tag | null {
  if (interaction.targetTagId == null) return null;
  return tagsById[interaction.targetTagId] ?? null;
}

/**
 * Create (invent) → exact target_tag_id.
 * Amplify / other → prefix target (tag + descendants).
 */
function targetsForInteraction(
  interaction: DefaultInteraction,
  tagsById: Record<number, Tag>,
): Tag[] {
  if (isCreatesBaseEdge(interaction)) {
    const tag = exactCreateTargetTag(interaction, tagsById);
    return tag ? [tag] : [];
  }
  if (!interaction.targetTagName) return [];
  return matchingTargetTags(tagsById, interaction.targetTagName);
}

/** Aftereffect contribution: op(finishedOnce, factor). `before` is not in the op. */
function aftereffectContribution(
  finishedOnce: number,
  factor: number,
  op: OperationType,
): number {
  if (op === "add_scaled") return finishedOnce + factor;
  return finishedOnce * factor;
}

function aftereffectRowsFor(
  m: Manifestation,
): AwakenerLocalManifestationInteraction[] {
  return m.interactionOverrides
    .filter(
      (row) =>
        row.mode === "aftereffect" &&
        !row.isDisabled &&
        row.targetTagId != null,
    )
    .sort(
      (a, b) =>
        layerRank(a.layer) - layerRank(b.layer) || a.id - b.id,
    );
}

function collectClosure0(applied: Manifestation[]): Set<number> {
  const closure0 = new Set<number>();
  for (const m of applied) {
    for (const row of aftereffectRowsFor(m)) {
      if (row.targetTagId != null) closure0.add(row.targetTagId);
    }
  }
  return closure0;
}

/**
 * Debuff stacks converted to damage via `creates_base` (Corrosion / Ancient
 * Embers). Their damage create must run after the subject loop so it reads the
 * finalized stack (Increase Gain + local unique_scaling + hitCount copies),
 * not the Layer A single-hit scalar. Seeded only when the debuff is on the team.
 */
function collectDebuffStackCreateSeeds(
  applied: Manifestation[],
  defaultInteractions: DefaultInteraction[],
  tagsById: Record<number, Tag>,
): Set<number> {
  const seeds = new Set<number>();
  for (const interaction of defaultInteractions) {
    if (!isCreatesBaseEdge(interaction)) continue;
    const modifierTagId = interaction.modifierTagId;
    if (modifierTagId == null) continue;
    const tagName = tagsById[modifierTagId]?.tagName;
    if (tagName == null || !DEFERRED_DEBUFF_STACK_TAG_NAMES.has(tagName)) {
      continue;
    }
    if (!applied.some((m) => m.tagId === modifierTagId)) continue;
    seeds.add(modifierTagId);
  }
  return seeds;
}

function amplifyTargetIntersectsClosure(
  interaction: DefaultInteraction,
  closure: ReadonlySet<number>,
  tagsById: Record<number, Tag>,
): boolean {
  if (!interaction.targetTagName) return false;
  for (const tag of matchingTargetTags(tagsById, interaction.targetTagName)) {
    if (closure.has(tag.id)) return true;
  }
  return false;
}

type AftereffectClosure = {
  closure0: Set<number>;
  closure: Set<number>;
  deferredCreates: DefaultInteraction[];
  /** Amplifies targeting aftereffect sinks (Increase → Poison/Bleed). */
  deferredStackAmplifies: DefaultInteraction[];
  /** Amplifies targeting created bases (Trigger → Damage). */
  deferredCreateAmplifies: DefaultInteraction[];
};

/**
 * Option A look-ahead: closure0 = aftereffect targets, plus the debuff stacks
 * (Corrosion / Ancient Embers) that create damage via `creates_base`; expand via
 * creates_base (exact modifier match; invent target = exact target_tag_id).
 * Split amplifies:
 * - stack: target intersects closure0 (run on combined stack before create)
 * - create: target intersects closure\closure0 (thin hop on Damage synthetics)
 * Empty closure0 → pull nothing (3b path).
 */
function buildAftereffectClosure(
  applied: Manifestation[],
  defaultInteractions: DefaultInteraction[],
  amplifyRows: DefaultInteraction[],
  tagsById: Record<number, Tag>,
): AftereffectClosure {
  const closure0 = collectClosure0(applied);
  for (const seedTagId of collectDebuffStackCreateSeeds(
    applied,
    defaultInteractions,
    tagsById,
  )) {
    closure0.add(seedTagId);
  }
  if (closure0.size === 0) {
    return {
      closure0,
      closure: new Set(),
      deferredCreates: [],
      deferredStackAmplifies: [],
      deferredCreateAmplifies: [],
    };
  }

  const closure = new Set(closure0);
  const deferredCreates: DefaultInteraction[] = [];
  const deferredCreateIds = new Set<number>();
  const createEdges = defaultInteractions.filter(isCreatesBaseEdge);

  let grew = true;
  while (grew) {
    grew = false;
    for (const interaction of createEdges) {
      if (interaction.modifierTagId == null) continue;
      if (!closure.has(interaction.modifierTagId)) continue;
      if (!deferredCreateIds.has(interaction.id)) {
        deferredCreateIds.add(interaction.id);
        deferredCreates.push(interaction);
        grew = true;
      }
      const createTargetId = interaction.targetTagId;
      if (createTargetId == null || closure.has(createTargetId)) continue;
      if (tagsById[createTargetId] == null) continue;
      closure.add(createTargetId);
      grew = true;
    }
  }

  const closureCreated = new Set(
    [...closure].filter((id) => !closure0.has(id)),
  );
  const deferredStackAmplifies = amplifyRows.filter((interaction) =>
    amplifyTargetIntersectsClosure(interaction, closure0, tagsById),
  );
  const deferredCreateAmplifies = amplifyRows.filter((interaction) =>
    amplifyTargetIntersectsClosure(interaction, closureCreated, tagsById),
  );

  return {
    closure0,
    closure,
    deferredCreates,
    deferredStackAmplifies,
    deferredCreateAmplifies,
  };
}

function tagNamesForIds(
  ids: Iterable<number>,
  tagsById: Record<number, Tag>,
): string[] {
  return [...ids]
    .map((id) => tagsById[id]?.tagName ?? `#${id}`)
    .sort((a, b) => a.localeCompare(b));
}

function ownerHasLayerATag(
  applied: Manifestation[],
  owner: OwnerKey,
  tagId: number,
): boolean {
  for (const m of applied) {
    if (m.isCreatedBase) continue;
    if (ownerKeyFor(m) === owner && m.tagId === tagId) return true;
  }
  return false;
}

function snapshotCombinedModifier(
  ownerValues: OwnerTotals,
  tag: Tag,
): Manifestation | null {
  const combined = combineTagAcrossOwners(
    ownerValues,
    tag.id,
    tag,
    ownerValues.keys(),
  );
  if (combined === 0) return null;
  return buildCreatedBaseManifestation(tag, combined);
}

/**
 * Per-owner closure0 stack snapshot for deferred stack amplify.
 * Preserves awakener ownership so target_type=self modifiers apply.
 */
function buildOwnerStackSnapshot(
  tag: Tag,
  owner: OwnerKey,
  value: number,
): Manifestation | null {
  if (value === 0) return null;
  const awakenerId = awakenerIdFromOwnerKey(owner);
  const base = buildCreatedBaseManifestation(tag, value);
  if (awakenerId != null) {
    return {
      ...base,
      sourceKind: "awakener",
      awakenerId,
      sourceName: "(aftereffect stack)",
    };
  }
  if (owner === "posse") {
    return { ...base, sourceKind: "posse", sourceName: "(aftereffect stack)" };
  }
  if (owner === "relic") {
    return { ...base, sourceKind: "relic", sourceName: "(aftereffect stack)" };
  }
  if (owner === REALM_OWNER) {
    return { ...base, sourceKind: "realm", sourceName: "(aftereffect stack)" };
  }
  return { ...base, sourceName: "(aftereffect stack)" };
}

const HOP_4D_FINALIZED_SNAPSHOT_ID_OFFSET = 6_100_000;

function hop4dFinalizedSnapshotId(owner: OwnerKey, tagId: number): number {
  const awakenerId = awakenerIdFromOwnerKey(owner);
  if (awakenerId != null) {
    return -(HOP_4D_FINALIZED_SNAPSHOT_ID_OFFSET + awakenerId * 1000 + tagId);
  }
  if (owner === REALM_OWNER) {
    return -(HOP_4D_FINALIZED_SNAPSHOT_ID_OFFSET + 1_000_000 + tagId);
  }
  if (owner === "posse") {
    return -(HOP_4D_FINALIZED_SNAPSHOT_ID_OFFSET + 2_000_000 + tagId);
  }
  if (owner === "relic") {
    return -(HOP_4D_FINALIZED_SNAPSHOT_ID_OFFSET + 5_000_000 + tagId);
  }
  if (owner === TEAM_POOL_OWNER) {
    return -(HOP_4D_FINALIZED_SNAPSHOT_ID_OFFSET + 3_000_000 + tagId);
  }
  return -(HOP_4D_FINALIZED_SNAPSHOT_ID_OFFSET + 4_000_000 + tagId);
}

function finalizedSnapshotTargetType(
  sourceManifestations: readonly Manifestation[],
  owner: OwnerKey,
  tagId: number,
): TargetType {
  let sawOwnerMatch = false;
  for (const m of sourceManifestations) {
    if (m.tagId !== tagId) continue;
    if (ownerKeyFor(m) !== owner) continue;
    sawOwnerMatch = true;
    if (m.targetType === "self") return "self";
  }
  return sawOwnerMatch ? "aoe" : "aoe";
}

function buildHop4dFinalizedSnapshot(
  tag: Tag,
  owner: OwnerKey,
  value: number,
  sourceManifestations: readonly Manifestation[],
  sourceName = "(hop 4d finalized)",
): Manifestation | null {
  const snapshot = buildOwnerStackSnapshot(tag, owner, value);
  if (snapshot == null) return null;
  return {
    ...snapshot,
    id: hop4dFinalizedSnapshotId(owner, tag.id),
    sourceName,
    targetType: finalizedSnapshotTargetType(sourceManifestations, owner, tag.id),
  };
}

type FinalizedModifierSnapshots = {
  manifests: Manifestation[];
  lockedKeys: Set<string>;
  lockedOwnerValues: OwnerTotals;
};

/**
 * Build per-owner finalized modifier snapshots from merged owner totals.
 * Preserves owner key / sourceKind / self-vs-aoe target type and marks each
 * snapshot bucket locked so inbound interactions do not run against it again.
 */
function buildFinalizedModifierSnapshots(
  ownerValues: OwnerTotals,
  tagsById: Record<number, Tag>,
  sourceManifestations: readonly Manifestation[],
  options: {
    excludeTagIds?: ReadonlySet<number>;
    sourceName?: string;
  } = {},
): FinalizedModifierSnapshots {
  const manifests: Manifestation[] = [];
  const lockedKeys = new Set<string>();
  const lockedOwnerValues: OwnerTotals = new Map();
  const sourceName = options.sourceName ?? "(finalized)";
  for (const [owner, tagMap] of ownerValues) {
    for (const [tagId, value] of tagMap) {
      if (value === 0) continue;
      if (options.excludeTagIds?.has(tagId)) continue;
      const tag = tagsById[tagId];
      if (!tag) continue;
      const snapshot = buildHop4dFinalizedSnapshot(
        tag,
        owner,
        value,
        sourceManifestations,
        sourceName,
      );
      if (snapshot == null) continue;
      manifests.push(snapshot);
      const snapshotOwner = ownerKeyFor(snapshot);
      lockedKeys.add(modifierLockKey(snapshotOwner, tagId));
      let ownerMap = lockedOwnerValues.get(snapshotOwner);
      if (!ownerMap) {
        ownerMap = new Map();
        lockedOwnerValues.set(snapshotOwner, ownerMap);
      }
      ownerMap.set(tagId, value);
      // Keep non-awakeners' self/aoe scoping owner bucket intact too.
      if (snapshotOwner !== owner) {
        let lockedOwnerMap = lockedOwnerValues.get(owner);
        if (!lockedOwnerMap) {
          lockedOwnerMap = new Map();
          lockedOwnerValues.set(owner, lockedOwnerMap);
        }
        lockedOwnerMap.set(tagId, value);
      }
    }
  }
  return { manifests, lockedKeys, lockedOwnerValues };
}

function tentacleTduPoolManifestationId(owner: OwnerKey): number {
  const awakenerId = awakenerIdFromOwnerKey(owner);
  if (awakenerId != null) return -(TENTACLE_TDU_POOL_ID_OFFSET + 100 + awakenerId);
  if (owner === REALM_OWNER) return -(TENTACLE_TDU_POOL_ID_OFFSET + 1);
  if (owner === "posse") return -(TENTACLE_TDU_POOL_ID_OFFSET + 2);
  if (owner === "relic") return -(TENTACLE_TDU_POOL_ID_OFFSET + 4);
  return -(TENTACLE_TDU_POOL_ID_OFFSET + 3);
}

function tentaclePoisonFixedManifestationId(owner: OwnerKey): number {
  const awakenerId = awakenerIdFromOwnerKey(owner);
  if (awakenerId != null) {
    return -(TENTACLE_POISON_FIXED_ID_OFFSET + 100 + awakenerId);
  }
  if (owner === REALM_OWNER) return -(TENTACLE_POISON_FIXED_ID_OFFSET + 1);
  if (owner === "posse") return -(TENTACLE_POISON_FIXED_ID_OFFSET + 2);
  if (owner === "relic") return -(TENTACLE_POISON_FIXED_ID_OFFSET + 4);
  return -(TENTACLE_POISON_FIXED_ID_OFFSET + 3);
}

/**
 * Per-owner Tentacle bucket for the default (non-Hit) TDU pool hop.
 * Hits use their own channel synthetics. Other owners keep posse/realm/
 * awakener so ownerKeyFor matches the snapshot bucket.
 */
function buildTentaclePoolSynthetic(
  tag: Tag,
  owner: OwnerKey,
  value: number,
): Manifestation {
  const base = buildCreatedBaseManifestation(tag, value);
  const awakenerId = awakenerIdFromOwnerKey(owner);
  if (awakenerId != null) {
    return {
      ...base,
      id: tentacleTduPoolManifestationId(owner),
      sourceKind: "awakener",
      awakenerId,
      sourceName: TENTACLE_TDU_POOL_SUBJECT_LABEL,
      sourceType: null,
    };
  }
  if (owner === "posse") {
    return {
      ...base,
      id: tentacleTduPoolManifestationId(owner),
      sourceKind: "posse",
      sourceName: TENTACLE_TDU_POOL_SUBJECT_LABEL,
      sourceType: null,
    };
  }
  if (owner === "relic") {
    return {
      ...base,
      id: tentacleTduPoolManifestationId(owner),
      sourceKind: "relic",
      sourceName: TENTACLE_TDU_POOL_SUBJECT_LABEL,
      sourceType: null,
    };
  }
  if (owner === REALM_OWNER) {
    return {
      ...base,
      id: tentacleTduPoolManifestationId(owner),
      sourceKind: "realm",
      sourceName: TENTACLE_TDU_POOL_SUBJECT_LABEL,
      sourceType: null,
    };
  }
  return {
    ...base,
    id: tentacleTduPoolManifestationId(owner),
    sourceName: TENTACLE_TDU_POOL_SUBJECT_LABEL,
    sourceType: null,
  };
}

function buildTentaclePoisonFixedSynthetic(
  tag: Tag,
  owner: OwnerKey,
  value: number,
): Manifestation {
  const base = buildCreatedBaseManifestation(tag, value);
  const awakenerId = awakenerIdFromOwnerKey(owner);
  if (awakenerId != null) {
    return {
      ...base,
      id: tentaclePoisonFixedManifestationId(owner),
      sourceKind: "awakener",
      awakenerId,
      sourceName: TENTACLE_HIT_POISON_SUBJECT_LABEL,
      sourceType: null,
      metadata: "Special.Tentacle Hit = Poison",
    };
  }
  if (owner === "posse") {
    return {
      ...base,
      id: tentaclePoisonFixedManifestationId(owner),
      sourceKind: "posse",
      sourceName: TENTACLE_HIT_POISON_SUBJECT_LABEL,
      sourceType: null,
      metadata: "Special.Tentacle Hit = Poison",
    };
  }
  if (owner === "relic") {
    return {
      ...base,
      id: tentaclePoisonFixedManifestationId(owner),
      sourceKind: "relic",
      sourceName: TENTACLE_HIT_POISON_SUBJECT_LABEL,
      sourceType: null,
      metadata: "Special.Tentacle Hit = Poison",
    };
  }
  if (owner === REALM_OWNER) {
    return {
      ...base,
      id: tentaclePoisonFixedManifestationId(owner),
      sourceKind: "realm",
      sourceName: TENTACLE_HIT_POISON_SUBJECT_LABEL,
      sourceType: null,
      metadata: "Special.Tentacle Hit = Poison",
    };
  }
  return {
    ...base,
    id: tentaclePoisonFixedManifestationId(owner),
    sourceName: TENTACLE_HIT_POISON_SUBJECT_LABEL,
    sourceType: null,
    metadata: "Special.Tentacle Hit = Poison",
  };
}

function getOwnerValue(
  ownerValues: OwnerTotals,
  owner: OwnerKey,
  tagId: number,
): number {
  return ownerValues.get(owner)?.get(tagId) ?? 0;
}

/** True if owner already has this tag in the bucket map (non-zero or explicit key). */
function ownerHasTag(
  ownerValues: OwnerTotals,
  owner: OwnerKey,
  tagId: number,
): boolean {
  const map = ownerValues.get(owner);
  if (!map) return false;
  return (map.get(tagId) ?? 0) !== 0 || map.has(tagId);
}

/** Layer A base-presence for one owner (ignores *team*). */
function isBasePresent(
  base: OwnerTotals,
  owner: OwnerKey,
  tagId: number,
): boolean {
  if (owner === TEAM_POOL_OWNER) return false;
  return ownerHasTag(base, owner, tagId);
}

/**
 * Owners that may receive Attacker/Defender ops: only Layer A base-present.
 * For Support/other targets, use collectOwnersWithTarget (current/next).
 */
function collectBasePresentOwners(
  base: OwnerTotals,
  tagId: number,
): Set<OwnerKey> {
  const owners = new Set<OwnerKey>();
  for (const [owner, map] of base) {
    if (owner === TEAM_POOL_OWNER) continue;
    if ((map.get(tagId) ?? 0) !== 0 || map.has(tagId)) owners.add(owner);
  }
  return owners;
}

function setOwnerValue(
  ownerValues: OwnerTotals,
  owner: OwnerKey,
  tagId: number,
  value: number,
): void {
  let map = ownerValues.get(owner);
  if (!map) {
    map = new Map();
    ownerValues.set(owner, map);
  }
  if (value === 0) {
    map.delete(tagId);
  } else {
    map.set(tagId, value);
  }
}

function addOwnerValue(
  ownerValues: OwnerTotals,
  owner: OwnerKey,
  tagId: number,
  delta: number,
): void {
  if (delta === 0) return;
  setOwnerValue(
    ownerValues,
    owner,
    tagId,
    getOwnerValue(ownerValues, owner, tagId) + delta,
  );
}

/** Combine same-tag values per tag.is_additive (Layer A seed + post-pass merge). */
function mergeOwnerValue(
  ownerValues: OwnerTotals,
  owner: OwnerKey,
  tag: Tag | undefined,
  tagId: number,
  incoming: number,
): void {
  if (incoming === 0) return;
  const current = ownerValues.get(owner)?.get(tagId);
  const combined = combineSameTagScalar(
    current,
    incoming,
    tag?.isAdditive !== false,
    tag?.isPercent === true,
  );
  setOwnerValue(ownerValues, owner, tagId, combined);
}

/** Collapse a tag's values across owners using is_additive (in-pass modifier modValue). */
function combineTagAcrossOwners(
  ownerValues: OwnerTotals,
  tagId: number,
  tag: Tag | undefined,
  owners: Iterable<OwnerKey>,
): number {
  let combined: number | undefined;
  for (const owner of owners) {
    const v = getOwnerValue(ownerValues, owner, tagId);
    if (v === 0) continue;
    combined = combineSameTagScalar(
      combined,
      v,
      tag?.isAdditive !== false,
      tag?.isPercent === true,
    );
  }
  return combined ?? 0;
}

function sumTeamTag(ownerValues: OwnerTotals, tagId: number): number {
  let total = 0;
  for (const map of ownerValues.values()) {
    total += map.get(tagId) ?? 0;
  }
  return total;
}

function cloneOwnerTotals(source: OwnerTotals): OwnerTotals {
  const clone: OwnerTotals = new Map();
  for (const [owner, map] of source) {
    clone.set(owner, new Map(map));
  }
  return clone;
}

function ownerTotalsEqual(a: OwnerTotals, b: OwnerTotals): boolean {
  const owners = new Set([...a.keys(), ...b.keys()]);
  for (const owner of owners) {
    const mapA = a.get(owner) ?? new Map();
    const mapB = b.get(owner) ?? new Map();
    const tagIds = new Set([...mapA.keys(), ...mapB.keys()]);
    for (const tagId of tagIds) {
      if ((mapA.get(tagId) ?? 0) !== (mapB.get(tagId) ?? 0)) return false;
    }
  }
  return true;
}

function roundUpAfterMultiply(
  value: number,
  targetIsPercent: boolean,
): number {
  if (targetIsPercent) return Math.ceil(value * 100) / 100;
  return Math.ceil(value);
}

function applyMathOp(
  targetValue: number,
  modifierValue: number,
  factor: number,
  op: OperationType,
  targetIsPercent: boolean,
): MathOpResult {
  let raw: number;
  switch (op) {
    case "add_scaled":
      raw = targetValue + modifierValue * factor;
      return { raw, after: raw, rounded: false };
    case "presence_multiply":
      raw = targetValue * factor;
      break;
    case "multiply_one_plus": {
      const contribution = modifierValue * factor;
      if (targetIsPercent) {
        raw = (1 + targetValue) * (1 + contribution) - 1;
      } else {
        raw = targetValue * (1 + contribution);
      }
      break;
    }
    case "multiply": {
      const contribution = modifierValue * factor;
      if (targetIsPercent) {
        raw = (1 + targetValue) * contribution - 1;
      } else {
        raw = targetValue * contribution;
      }
      break;
    }
    default: {
      const _exhaustive: never = op;
      return _exhaustive;
    }
  }
  const after = roundUpAfterMultiply(raw, targetIsPercent);
  return { raw, after, rounded: after !== raw };
}

function applyOpAndRecord(
  next: OwnerTotals,
  owner: OwnerKey,
  target: Tag,
  modifierTagName: string,
  modifierValue: number,
  factor: number,
  op: OperationType,
  steps: ScalarMathStep[],
  pass: number,
  modifierTagId: number | null,
  presenceApplied: Set<string>,
  effectSources: string[],
  modifierLayer: Layer | null,
  buffRestrictionMet?: SourceType,
  leafContext?: SourceType | null,
  uniqueScaling?: "patch" | "invent" | "base_stat" | "direct_modifier",
  presenceBandRank?: number,
  collectSteps: boolean = true,
): void {
  if (op === "presence_multiply" && modifierTagId != null) {
    // Once per (modifier, target tag[, band]) this pass — not per owner bucket.
    const bandSuffix =
      presenceBandRank != null ? `:band${presenceBandRank}` : "";
    const key = `${modifierTagId}:${target.id}${bandSuffix}`;
    if (presenceApplied.has(key)) return;
    presenceApplied.add(key);
  }

  const before = getOwnerValue(next, owner, target.id);
  const result = applyMathOp(
    before,
    modifierValue,
    factor,
    op,
    target.isPercent,
  );
  if (result.after === before) return;
  setOwnerValue(next, owner, target.id, result.after);
  if (!collectSteps) return;
  steps.push({
    kind: "op",
    tagId: target.id,
    tagName: target.tagName,
    owner,
    op,
    modifierTagName,
    modifierValue,
    factor,
    before,
    afterRaw: result.raw,
    after: result.after,
    rounded: result.rounded,
    pass,
    effectSources,
    layer: modifierLayer,
    subjectKey: UNSET_SUBJECT_KEY,
    subjectLabel: UNSET_SUBJECT_LABEL,
    ...(buffRestrictionMet != null ? { buffRestrictionMet } : {}),
    ...(leafContext !== undefined ? { leafContext } : {}),
    ...(uniqueScaling != null ? { uniqueScaling } : {}),
  });
}

function interactionTargetsTagName(
  interaction: DefaultInteraction,
  tagName: string,
): boolean {
  if (!interaction.targetTagName) return false;
  return matchesDemandTag(tagName, interaction.targetTagName);
}

function matchingTargetTags(
  tagsById: Record<number, Tag>,
  targetTagName: string,
): Tag[] {
  const result: Tag[] = [];
  for (const tag of Object.values(tagsById)) {
    if (!matchesDemandTag(tag.tagName, targetTagName)) continue;
    result.push(tag);
  }
  return result;
}

/**
 * unique_scaling locals on ATM rows (target manifestation), keyed by
 * incoming modifier_tag_id. Aftereffect rows are skipped here (emitted after
 * the source subject finishes post_add).
 * value_scalar overrides interaction default_factor.
 */
function findTargetOverride(
  appliedManifestations: Manifestation[],
  owner: OwnerKey,
  targetTagId: number,
  modifierTagId: number,
): AwakenerLocalManifestationInteraction | null {
  let found: AwakenerLocalManifestationInteraction | null = null;
  for (const m of appliedManifestations) {
    if (ownerKeyFor(m) !== owner) continue;
    if (m.tagId !== targetTagId) continue;
    for (const override of m.interactionOverrides) {
      if (override.mode !== "unique_scaling") continue;
      if (override.modifierTagId !== modifierTagId) continue;
      if (override.isDisabled) return override;
      found = override;
    }
  }
  return found;
}

/** Local layer wins; null local → modifier tag layer; null-mod base-stat → add. */
function effectiveUniqueScalingLayer(
  local: AwakenerLocalManifestationInteraction,
  tagsById: Record<number, Tag>,
): Layer | null {
  if (local.layer != null) return local.layer;
  if (local.modifierTagId == null) return "add";
  return tagsById[local.modifierTagId]?.layer ?? null;
}

function effectiveInteractionLayerForOwner(
  override: AwakenerLocalManifestationInteraction | null,
  modifierTagLayer: Layer | null,
): Layer | null {
  if (override != null && override.mode === "unique_scaling") {
    if (override.layer != null) return override.layer;
  }
  return modifierTagLayer;
}

function ownerMatchesInteractionBand(
  override: AwakenerLocalManifestationInteraction | null,
  modifierTagLayer: Layer | null,
  bandRank: number,
): boolean {
  return (
    layerRank(effectiveInteractionLayerForOwner(override, modifierTagLayer)) ===
    bandRank
  );
}

function hasMatchingDefaultForUniqueScaling(
  modifierTagId: number,
  targetTagName: string,
  interactions: DefaultInteraction[],
): boolean {
  for (const interaction of interactions) {
    if (interaction.modifierTagId !== modifierTagId) continue;
    if (!interaction.targetTagName) continue;
    if (!matchesDemandTag(targetTagName, interaction.targetTagName)) continue;
    return true;
  }
  return false;
}

/** Awakener base-stat as unique_scaling modifierValue (percent deps → percentage points). */
function baseStatUniqueScalingModifierValue(
  awakener: Awakener | null,
  dependencyStat: NonNullable<AwakenerLocalManifestationInteraction["dependencyStat"]>,
  teamMaxHp?: number | null,
): number {
  if (dependencyStat === "team_max_hp") {
    return teamMaxHp ?? 0;
  }
  const raw =
    awakener != null
      ? (awakenerStatForDependency(awakener, dependencyStat) ?? 0)
      : 0;
  if (isPercentDependencyStat(dependencyStat)) {
    // Percentage points; scrub binary float (0.036*100 → 3.5999… → 3.6).
    return Number((raw * 100).toFixed(10));
  }
  return raw;
}

function awakenerIdFromOwnerKey(owner: OwnerKey): number | null {
  const match = /^awakener:(\d+)$/.exec(owner);
  if (!match) return null;
  return Number(match[1]);
}

function resolveOpAndFactor(
  interaction: DefaultInteraction,
  override: AwakenerLocalManifestationInteraction | null,
  ownerAwakener: Awakener | null,
  tagIsPercent = false,
  teamMaxHp?: number | null,
): { op: OperationType; factor: number; disabled: boolean } {
  if (override?.isDisabled) {
    return {
      op: interaction.mathOperation,
      factor: interaction.defaultFactor ?? 0,
      disabled: true,
    };
  }

  const op = override?.mathOperation ?? interaction.mathOperation;
  const factor = effectiveOverrideFactor(
    override,
    interaction.defaultFactor,
    ownerAwakener,
    tagIsPercent,
    teamMaxHp,
  );

  return { op, factor, disabled: false };
}

function effectiveModifierTargetType(
  m: Manifestation,
  modifierTagId: number,
): TargetType | null {
  for (const override of m.interactionOverrides) {
    if (override.modifierTagId !== modifierTagId) continue;
    if (override.targetType != null) return override.targetType;
  }
  return m.targetType;
}

function collectModifierManifestations(
  appliedManifestations: Manifestation[],
  modifierTagId: number,
): Manifestation[] {
  return appliedManifestations.filter((m) => m.tagId === modifierTagId);
}

/** Phase 3b.1 — unique_scaling invent: Modifier Tag matches exact + descendants. */
function collectModifierManifestationsByPrefix(
  appliedManifestations: Manifestation[],
  modifierTagName: string,
): Manifestation[] {
  return appliedManifestations.filter((m) =>
    matchesDemandTag(m.tagName, modifierTagName),
  );
}

function matchingModifierTagIds(
  tagsById: Record<number, Tag>,
  modifierTagName: string,
): number[] {
  const ids: number[] = [];
  for (const tag of Object.values(tagsById)) {
    if (matchesDemandTag(tag.tagName, modifierTagName)) ids.push(tag.id);
  }
  return ids;
}

function sumTeamTagPrefix(
  ownerValues: OwnerTotals,
  tagIds: readonly number[],
): number {
  let total = 0;
  for (const tagId of tagIds) {
    total += sumTeamTag(ownerValues, tagId);
  }
  return total;
}

/**
 * Resolves the modifier value for a target owner under self/non-self scoping rules.
 *
 * Scoping rules:
 * - targetOwner receives their own modifier bucket in full (both self and non-self rows).
 * - targetOwner receives teammates' non-self (aoe/team-wide) modifier rows only (self rows excluded).
 * - TEAM_POOL_OWNER (synthesized or created base modifiers) is always included.
 * - When targetOwner is TEAM_POOL_OWNER (e.g. writeToTeamPool), only non-self modifier rows from all owners
 *   plus TEAM_POOL_OWNER are included.
 */
function computeScopedModifierValue(
  current: OwnerTotals,
  appliedManifestations: Manifestation[],
  modifierTagId: number,
  tagsById: Record<number, Tag>,
  targetOwner: OwnerKey | typeof TEAM_POOL_OWNER,
  awakenersById?: ReadonlyMap<number, Awakener>,
  scalarOpts?: EffectiveScalarOptions,
  modifierResolution?: ModifierResolutionContext,
): number {
  const modifierTag = tagsById[modifierTagId];
  const modifierManifests = collectModifierManifestations(
    appliedManifestations,
    modifierTagId,
  );

  if (modifierManifests.length === 0) {
    let combined: number | undefined;
    for (const [owner, map] of current) {
      const v = map.get(modifierTagId) ?? 0;
      if (v === 0) continue;
      combined = combineSameTagScalar(
        combined,
        v,
        modifierTag?.isAdditive !== false,
        modifierTag?.isPercent === true,
      );
    }
    return combined ?? 0;
  }

  const manifestsByOwner = new Map<OwnerKey, Manifestation[]>();
  for (const m of modifierManifests) {
    const owner = ownerKeyFor(m);
    let list = manifestsByOwner.get(owner);
    if (!list) {
      list = [];
      manifestsByOwner.set(owner, list);
    }
    list.push(m);
  }

  let combined: number | undefined;

  for (const [owner, manifests] of manifestsByOwner) {
    if (owner === targetOwner) {
      const v = getOwnerValue(current, owner, modifierTagId);
      if (v !== 0) {
        combined = combineSameTagScalar(
          combined,
          v,
          modifierTag?.isAdditive !== false,
          modifierTag?.isPercent === true,
        );
      }
    } else {
      const nonSelfRows = manifests.filter(
        (m) => effectiveModifierTargetType(m, modifierTagId) !== "self",
      );
      if (nonSelfRows.length === 0) continue;

      if (nonSelfRows.length === manifests.length) {
        const v = getOwnerValue(current, owner, modifierTagId);
        if (v !== 0) {
          combined = combineSameTagScalar(
            combined,
            v,
            modifierTag?.isAdditive !== false,
            modifierTag?.isPercent === true,
          );
        }
      } else {
        let ownerNonSelf: number | undefined;
        for (const m of nonSelfRows) {
          const rowOwner = ownerKeyFor(m);
          const scalar = isLockedModifierTarget(
            modifierResolution,
            rowOwner,
            modifierTagId,
          )
            ? (modifierResolution?.lockedOwnerValues
                .get(rowOwner)
                ?.get(modifierTagId) ?? 0)
            : effectiveManifestationScalar(
                m,
                awakenersById ?? new Map(),
                tagsById,
                scalarOpts,
              );
          if (scalar === 0) continue;
          ownerNonSelf = combineSameTagScalar(
            ownerNonSelf,
            scalar,
            modifierTag?.isAdditive !== false,
            modifierTag?.isPercent === true,
          );
        }
        if (ownerNonSelf != null && ownerNonSelf !== 0) {
          combined = combineSameTagScalar(
            combined,
            ownerNonSelf,
            modifierTag?.isAdditive !== false,
            modifierTag?.isPercent === true,
          );
        }
      }
    }
  }

  const teamVal = getOwnerValue(current, TEAM_POOL_OWNER, modifierTagId);
  if (teamVal !== 0) {
    combined = combineSameTagScalar(
      combined,
      teamVal,
      modifierTag?.isAdditive !== false,
      modifierTag?.isPercent === true,
    );
  }

  return combined ?? 0;
}

function computeScopedPrefixModifierValue(
  current: OwnerTotals,
  appliedManifestations: Manifestation[],
  matchingTagIds: readonly number[],
  tagsById: Record<number, Tag>,
  rootModifierTag: Tag | undefined,
  targetOwner: OwnerKey,
  awakenersById?: ReadonlyMap<number, Awakener>,
  scalarOpts?: EffectiveScalarOptions,
  modifierResolution?: ModifierResolutionContext,
): number {
  let combined: number | undefined;
  for (const tagId of matchingTagIds) {
    const partial = computeScopedModifierValue(
      current,
      appliedManifestations,
      tagId,
      tagsById,
      targetOwner,
      awakenersById,
      scalarOpts,
      modifierResolution,
    );
    if (partial === 0) continue;
    combined = combineSameTagScalar(
      combined,
      partial,
      rootModifierTag?.isAdditive !== false,
      rootModifierTag?.isPercent === true,
    );
  }
  return combined ?? 0;
}

function collectOwnersWithTarget(
  current: OwnerTotals,
  next: OwnerTotals,
  targetId: number,
): Set<OwnerKey> {
  const ownersWithTarget = new Set<OwnerKey>();
  for (const [owner, map] of next) {
    if (owner === TEAM_POOL_OWNER) continue;
    if ((map.get(targetId) ?? 0) !== 0 || map.has(targetId)) {
      ownersWithTarget.add(owner);
    }
  }
  for (const [owner, map] of current) {
    if (owner === TEAM_POOL_OWNER) continue;
    if (map.has(targetId)) ownersWithTarget.add(owner);
  }
  return ownersWithTarget;
}

/**
 * presence_multiply is boolean presence: for each matched target tag, multiply
 * every existing owner bucket in place by factor. At most once per
 * (modifier, target tag) this pass. Descendants match via prefix unless excluded.
 * Targets that require base-presence: only multiply base-present owner buckets
 * (no *team* amplify — avoids dual-base tracks).
 */
function applyPresenceMultiplyOnce(
  interaction: DefaultInteraction,
  appliedManifestations: Manifestation[],
  base: OwnerTotals,
  current: OwnerTotals,
  next: OwnerTotals,
  targets: Tag[],
  modifierTagId: number,
  modifierTagName: string,
  modifierTagIsPercent: boolean,
  steps: ScalarMathStep[],
  pass: number,
  presenceApplied: Set<string>,
  effectSources: string[],
  awakenersById: ReadonlyMap<number, Awakener>,
  modifierLayer: Layer | null,
  buffRestrictionMet: SourceType | undefined,
  leafContext: SourceType | null | undefined,
  bandRank: number,
  teamMaxHp?: number | null,
  collectSteps: boolean = true,
  modifierResolution?: ModifierResolutionContext,
): void {
  for (const target of targets) {
    const presenceKey = `${modifierTagId}:${target.id}:band${bandRank}`;
    if (presenceApplied.has(presenceKey)) continue;

    const requireBase = requiresTargetBasePresence(
      interaction,
      target.tagName,
    );
    const ownersWithTarget = requireBase
      ? collectBasePresentOwners(base, target.id)
      : collectOwnersWithTarget(current, next, target.id);

    const ownersInBand = new Set<OwnerKey>();
    for (const owner of ownersWithTarget) {
      if (isLockedModifierTarget(modifierResolution, owner, target.id)) {
        continue;
      }
      const override = findTargetOverride(
        appliedManifestations,
        owner,
        target.id,
        modifierTagId,
      );
      if (!ownerMatchesInteractionBand(override, modifierLayer, bandRank)) {
        continue;
      }
      ownersInBand.add(owner);
    }

    if (requireBase && ownersInBand.size === 0) continue;

    const teamTargetLocked = isLockedModifierTarget(
      modifierResolution,
      TEAM_POOL_OWNER,
      target.id,
    );
    const teamHasTarget =
      !requireBase &&
      !teamTargetLocked &&
      (getOwnerValue(next, TEAM_POOL_OWNER, target.id) !== 0 ||
        getOwnerValue(current, TEAM_POOL_OWNER, target.id) !== 0);

    // *team* residual uses modifier tag layer (no local row).
    const teamMatchesBand =
      layerRank(modifierLayer) === bandRank && teamHasTarget;

    if (
      !requireBase &&
      ownersInBand.size === 0 &&
      !teamMatchesBand
    ) {
      continue;
    }

    let factor = interaction.defaultFactor ?? 0;
    let allDisabled = ownersInBand.size > 0;
    let patchKind: "patch" | undefined;

    if (ownersInBand.size === 0) {
      allDisabled = false;
    } else {
      for (const owner of ownersInBand) {
        const override = findTargetOverride(
          appliedManifestations,
          owner,
          target.id,
          modifierTagId,
        );
        if (override?.isDisabled) continue;
        allDisabled = false;
        if (override != null) patchKind = "patch";
        const ownerAwakenerId = awakenerIdFromOwnerKey(owner);
        const ownerAwakener =
          ownerAwakenerId != null
            ? (awakenersById.get(ownerAwakenerId) ?? null)
            : null;
        const resolved = resolveOpAndFactor(
          interaction,
          override,
          ownerAwakener,
          modifierTagIsPercent,
          teamMaxHp,
        );
        factor = resolved.factor;
        break;
      }
    }

    if (allDisabled) continue;

    foldTeamPoolIntoCanonicalOwner(next, base, target.id, requireBase);

    const bucketOwners: OwnerKey[] = [];
    if (requireBase) {
      for (const owner of ownersInBand) {
        const value = getOwnerValue(next, owner, target.id);
        if (value !== 0) bucketOwners.push(owner);
      }
    } else {
      for (const owner of ownersInBand) {
        const value = getOwnerValue(next, owner, target.id);
        if (value != null && value !== 0) bucketOwners.push(owner);
      }
      if (
        teamMatchesBand &&
        getOwnerValue(next, TEAM_POOL_OWNER, target.id) !== 0
      ) {
        bucketOwners.push(TEAM_POOL_OWNER);
      }
    }
    if (bucketOwners.length === 0) continue;

    let combinedBefore = 0;
    for (const owner of bucketOwners) {
      combinedBefore += getOwnerValue(next, owner, target.id);
    }
    if (combinedBefore === 0) continue;

    presenceApplied.add(presenceKey);

    let combinedAfterRaw = 0;
    let combinedAfter = 0;
    let rounded = false;
    for (const owner of bucketOwners) {
      const before = getOwnerValue(next, owner, target.id);
      const result = applyMathOp(
        before,
        1,
        factor,
        "presence_multiply",
        target.isPercent,
      );
      setOwnerValue(next, owner, target.id, result.after);
      combinedAfterRaw += result.raw;
      combinedAfter += result.after;
      if (result.rounded) rounded = true;
    }

    if (combinedAfter === combinedBefore) continue;

    const stepLayer =
      patchKind != null
        ? effectiveInteractionLayerForOwner(
            findTargetOverride(
              appliedManifestations,
              bucketOwners[0]!,
              target.id,
              modifierTagId,
            ),
            modifierLayer,
          )
        : modifierLayer;

    if (collectSteps) steps.push({
      kind: "op",
      tagId: target.id,
      tagName: target.tagName,
      owner: TEAM_POOL_OWNER,
      op: "presence_multiply",
      modifierTagName,
      modifierValue: 1,
      factor,
      before: combinedBefore,
      afterRaw: combinedAfterRaw,
      after: combinedAfter,
      rounded,
      pass,
      effectSources,
      layer: stepLayer,
      subjectKey: UNSET_SUBJECT_KEY,
      subjectLabel: UNSET_SUBJECT_LABEL,
      ...(buffRestrictionMet != null ? { buffRestrictionMet } : {}),
      ...(leafContext !== undefined ? { leafContext } : {}),
      ...(patchKind != null ? { uniqueScaling: patchKind } : {}),
    });
  }
}

/**
 * If *team* holds a residual for a base-required target, fold into the
 * lexicographically first base-present owner and clear *team*.
 */
function foldTeamPoolIntoCanonicalOwner(
  next: OwnerTotals,
  base: OwnerTotals,
  targetId: number,
  requireBase: boolean,
): void {
  if (!requireBase) return;
  const teamVal = getOwnerValue(next, TEAM_POOL_OWNER, targetId);
  if (teamVal === 0) return;
  const owners = [...collectBasePresentOwners(base, targetId)].sort();
  if (owners.length === 0) {
    setOwnerValue(next, TEAM_POOL_OWNER, targetId, 0);
    return;
  }
  const canonical = owners[0]!;
  addOwnerValue(next, canonical, targetId, teamVal);
  setOwnerValue(next, TEAM_POOL_OWNER, targetId, 0);
}

/**
 * Apply one interaction onto `next`, reading modifier values from `current`
 * and starting target values from `next` (which begins as a clone of base each
 * pass, then accumulates earlier ops in this pass).
 *
 * Phase 2b: if buff_target_type_restriction is set, apply only when leafContext
 * matches; otherwise skip silently (no dual-branch / no debug line).
 *
 * Existence gate: creates_base may invent any target (including Attacker/Defender).
 * Amplify rows require Layer A / created-base presence.
 * Create rows write into *team* (synthetic channel), never into subject owner buckets.
 */
function applyInteractionOnto(
  interaction: DefaultInteraction,
  appliedManifestations: Manifestation[],
  base: OwnerTotals,
  current: OwnerTotals,
  next: OwnerTotals,
  tagsById: Record<number, Tag>,
  steps: ScalarMathStep[],
  pass: number,
  presenceApplied: Set<string>,
  awakenersById: ReadonlyMap<number, Awakener>,
  leafContext: SourceType | null | undefined,
  bandRank: number,
  awakenerNamesById?: ReadonlyMap<number, string>,
  teamMaxHp?: number | null,
  collectSteps: boolean = true,
  modifierResolution?: ModifierResolutionContext,
): void {
  const modifierTagId = interaction.modifierTagId;
  if (modifierTagId == null) return;

  const targets = targetsForInteraction(interaction, tagsById);
  if (targets.length === 0) return;

  const restriction = interaction.buffTargetTypeRestriction;
  if (restriction != null) {
    // Option B: gate on subject manifestation source_type for this path.
    if (leafContext !== restriction) return;
  }
  const buffRestrictionMet =
    restriction != null ? restriction : undefined;

  const modifierTagName =
    tagsById[modifierTagId]?.tagName ??
    interaction.modifierTagName ??
    `#${modifierTagId}`;
  const modifierTagIsPercent = tagsById[modifierTagId]?.isPercent === true;
  const modifierLayer = tagsById[modifierTagId]?.layer ?? null;

  const modifierManifests = collectModifierManifestations(
    appliedManifestations,
    modifierTagId,
  );
  // Allow chain hops through synthesized Support modifiers (e.g. Fiamma → Final
  // Damage → Active Damage) even when Final Damage has no Layer A manifestation.
  const synthesizedModifierValue = sumTeamTag(current, modifierTagId);
  if (modifierManifests.length === 0 && synthesizedModifierValue === 0) return;

  const effectSources =
    modifierManifests.length > 0
      ? effectSourcesFromManifests(modifierManifests, awakenerNamesById)
      : ["(synthesized)"];

  // Boolean presence: one unified pass, never self+non-self double multiply.
  if (interaction.mathOperation === "presence_multiply") {
    if (modifierManifests.length === 0) return;
    applyPresenceMultiplyOnce(
      interaction,
      appliedManifestations,
      base,
      current,
      next,
      targets,
      modifierTagId,
      modifierTagName,
      modifierTagIsPercent,
      steps,
      pass,
      presenceApplied,
      effectSources,
      awakenersById,
      modifierLayer,
      buffRestrictionMet,
      leafContext,
      bandRank,
      teamMaxHp,
      collectSteps,
      modifierResolution,
    );
    return;
  }

  for (const target of targets) {
    const requireBase = requiresTargetBasePresence(
      interaction,
      target.tagName,
    );
    const ownersWithTarget = requireBase
      ? collectBasePresentOwners(base, target.id)
      : collectOwnersWithTarget(current, next, target.id);

    const ownersInBand = new Set<OwnerKey>();
    for (const owner of ownersWithTarget) {
      if (isLockedModifierTarget(modifierResolution, owner, target.id)) {
        continue;
      }
      const override = findTargetOverride(
        appliedManifestations,
        owner,
        target.id,
        modifierTagId,
      );
      if (!ownerMatchesInteractionBand(override, modifierLayer, bandRank)) {
        continue;
      }
      ownersInBand.add(owner);
    }

    const teamMatchesBand =
      layerRank(modifierLayer) === bandRank &&
      !isLockedModifierTarget(modifierResolution, TEAM_POOL_OWNER, target.id);
    const writeToTeamPool =
      interaction.createsBase && !interaction.amplifiesSubject;

    if (!writeToTeamPool) {
      foldTeamPoolIntoCanonicalOwner(next, base, target.id, requireBase);
    }

    if (writeToTeamPool) {
      if (!teamMatchesBand) continue;
      const modValue = computeScopedModifierValue(
        current,
        appliedManifestations,
        modifierTagId,
        tagsById,
        TEAM_POOL_OWNER,
        awakenersById,
        undefined,
        modifierResolution,
      );
      if (modValue === 0) continue;
      applyOpAndRecord(
        next,
        TEAM_POOL_OWNER,
        target,
        modifierTagName,
        modValue,
        interaction.defaultFactor ?? 0,
        interaction.mathOperation,
        steps,
        pass,
        modifierTagId,
        presenceApplied,
        effectSources,
        modifierLayer,
        buffRestrictionMet,
        leafContext,
        undefined,
        undefined,
        collectSteps,
      );
      continue;
    }

    for (const owner of ownersInBand) {
      if (requireBase && !isBasePresent(base, owner, target.id)) continue;

      const override = findTargetOverride(
        appliedManifestations,
        owner,
        target.id,
        modifierTagId,
      );
      if (override?.isDisabled) continue;

      const modValue = computeScopedModifierValue(
        current,
        appliedManifestations,
        modifierTagId,
        tagsById,
        owner,
        awakenersById,
        undefined,
        modifierResolution,
      );
      if (modValue === 0) continue;

      const ownerAwakenerId = awakenerIdFromOwnerKey(owner);
      const ownerAwakener =
        ownerAwakenerId != null
          ? (awakenersById.get(ownerAwakenerId) ?? null)
          : null;
      const resolved = resolveOpAndFactor(
        interaction,
        override,
        ownerAwakener,
        modifierTagIsPercent,
        teamMaxHp,
      );
      if (resolved.disabled) continue;

      const applyLayer = effectiveInteractionLayerForOwner(
        override,
        modifierLayer,
      );

      applyOpAndRecord(
        next,
        owner,
        target,
        modifierTagName,
        resolved.op === "presence_multiply" ? 1 : modValue,
        resolved.factor,
        resolved.op,
        steps,
        pass,
        modifierTagId,
        presenceApplied,
        effectSources,
        applyLayer,
        buffRestrictionMet,
        leafContext,
        override != null ? "patch" : undefined,
        bandRank,
        collectSteps,
      );
    }

    if (
      !requireBase &&
      teamMatchesBand &&
      getOwnerValue(next, TEAM_POOL_OWNER, target.id) !== 0
    ) {
      const modValue = computeScopedModifierValue(
        current,
        appliedManifestations,
        modifierTagId,
        tagsById,
        TEAM_POOL_OWNER,
        awakenersById,
        undefined,
        modifierResolution,
      );
      if (modValue !== 0) {
        applyOpAndRecord(
          next,
          TEAM_POOL_OWNER,
          target,
          modifierTagName,
          modValue,
          interaction.defaultFactor ?? 0,
          interaction.mathOperation,
          steps,
          pass,
          modifierTagId,
          presenceApplied,
          effectSources,
          modifierLayer,
          buffRestrictionMet,
          leafContext,
          undefined,
          undefined,
          collectSteps,
        );
      }
    }
  }
}

type RunInteractionsOptions = {
  appliedManifestations: Manifestation[];
  defaultInteractions: DefaultInteraction[];
  tagsById: Record<number, Tag>;
  awakenersById: ReadonlyMap<number, Awakener>;
  leafContext: SourceType | null;
  awakenerNamesById?: ReadonlyMap<number, string>;
  /** When false, skip recording base steps (caller already recorded them). */
  recordBaseSteps: boolean;
  /** When false, skip recording all steps (totals-only callers). */
  collectSteps: boolean;
  /**
   * Phase 3b — invent unique_scaling with no matching default (subject path).
   * Off for Phase 1 unrestricted creates.
   */
  applyUniqueScalingInvents: boolean;
  /**
   * Defaults used to infer invent vs patch (full rulebook when set).
   * Defaults to `defaultInteractions`.
   */
  uniqueScalingMatchInteractions?: DefaultInteraction[];
  teamMaxHp?: number | null;
  realmMasteryTotal?: number;
  teamRealms?: TeamRealmResolution;
  /** Locked finalized snapshots for refinement / deferred hops. */
  modifierResolution?: ModifierResolutionContext;
};

type RunInteractionsResult = {
  ownerValues: OwnerTotals;
  steps: ScalarMathStep[];
};

const LAYER_BANDS: Array<Layer | null> = ["pre_add", "add", "post_add"];

/**
 * Phase 3b — invent unique_scaling when no matching tag_default_interaction.
 * Tag-mod and base-stat (null modifier) paths. Aftereffect ignored.
 * Target scope = attached manifestation only.
 */
function applyUniqueScalingInvents(
  appliedManifestations: Manifestation[],
  defaultInteractions: DefaultInteraction[],
  base: OwnerTotals,
  current: OwnerTotals,
  next: OwnerTotals,
  tagsById: Record<number, Tag>,
  steps: ScalarMathStep[],
  pass: number,
  presenceApplied: Set<string>,
  awakenersById: ReadonlyMap<number, Awakener>,
  leafContext: SourceType | null | undefined,
  bandRank: number,
  awakenerNamesById?: ReadonlyMap<number, string>,
  teamMaxHp?: number | null,
  collectSteps: boolean = true,
  modifierResolution?: ModifierResolutionContext,
): void {
  for (const m of appliedManifestations) {
    if (m.interactionOverrides.length === 0) continue;
    const owner = ownerKeyFor(m);
    const target = tagsById[m.tagId];
    if (!target) continue;
    if (isLockedModifierTarget(modifierResolution, owner, m.tagId)) continue;
    if (!isBasePresent(base, owner, m.tagId)) continue;

    const ownerAwakener =
      m.awakenerId != null
        ? (awakenersById.get(m.awakenerId) ?? null)
        : null;

    for (const local of m.interactionOverrides) {
      if (local.mode === "direct_modifier") {
        if (local.isDisabled) continue;
        const applyLayer = effectiveUniqueScalingLayer(local, tagsById);
        if (layerRank(applyLayer) !== bandRank) continue;

        const modifierTagId = local.modifierTagId;
        const modifierTag =
          modifierTagId != null ? tagsById[modifierTagId] : undefined;
        const modifierTagName =
          modifierTag?.tagName ?? local.modifierTagName ?? "direct_modifier";

        let modValue = 1;
        const factor = local.valueScalar ?? 0;
        if (local.dependencyStat != null) {
          modValue = baseStatUniqueScalingModifierValue(
            ownerAwakener,
            local.dependencyStat,
            teamMaxHp,
          );
        }

        const op = local.mathOperation ?? "multiply_one_plus";
        applyOpAndRecord(
          next,
          owner,
          target,
          modifierTagName,
          modValue,
          factor,
          op,
          steps,
          pass,
          modifierTagId,
          presenceApplied,
          [sourceLabelFor(m, awakenerNamesById)],
          applyLayer,
          undefined,
          leafContext,
          "direct_modifier",
          bandRank,
          collectSteps,
        );
        continue;
      }

      if (local.mode !== "unique_scaling") continue;

      const applyLayer = effectiveUniqueScalingLayer(local, tagsById);
      if (layerRank(applyLayer) !== bandRank) continue;

      // Base-stat invent (null modifier_tag_id)
      if (local.modifierTagId == null) {
        if (local.dependencyStat == null) continue;
        if (local.isDisabled) continue; // no default → no-op

        const modValue = baseStatUniqueScalingModifierValue(
          ownerAwakener,
          local.dependencyStat,
          teamMaxHp,
        );
        const factor = local.valueScalar ?? 1;
        const op = local.mathOperation ?? "multiply_one_plus";
        const modLabel = `base_stat:${local.dependencyStat}`;

        applyOpAndRecord(
          next,
          owner,
          target,
          modLabel,
          modValue,
          factor,
          op,
          steps,
          pass,
          null,
          presenceApplied,
          [sourceLabelFor(m, awakenerNamesById)],
          applyLayer,
          undefined,
          leafContext,
          "base_stat",
          bandRank,
          collectSteps,
        );
        continue;
      }

      // Tag-mod: invent only when no matching default (else patch path).
      if (
        hasMatchingDefaultForUniqueScaling(
          local.modifierTagId,
          m.tagName,
          defaultInteractions,
        )
      ) {
        continue;
      }
      if (local.isDisabled) continue; // no default + disabled → no-op

      const modifierTagId = local.modifierTagId;
      const modifierTag = tagsById[modifierTagId];
      const modifierTagName =
        modifierTag?.tagName ?? local.modifierTagName ?? `#${modifierTagId}`;
      const modifierTagIsPercent = modifierTag?.isPercent === true;

      const matchingTagIds = matchingModifierTagIds(
        tagsById,
        modifierTagName,
      );
      const modifierManifests = collectModifierManifestationsByPrefix(
        appliedManifestations,
        modifierTagName,
      );
      const synthesizedModifierValue = sumTeamTagPrefix(
        current,
        matchingTagIds,
      );
      if (modifierManifests.length === 0 && synthesizedModifierValue === 0) {
        continue;
      }

      const effectSources =
        modifierManifests.length > 0
          ? effectSourcesFromManifests(modifierManifests, awakenerNamesById)
          : ["(synthesized)"];

      const modValue = computeScopedPrefixModifierValue(
        current,
        appliedManifestations,
        matchingTagIds,
        tagsById,
        modifierTag,
        owner,
        awakenersById,
        undefined,
        modifierResolution,
      );
      if (modValue === 0) continue;

      const op = local.mathOperation ?? "multiply_one_plus";
      const factor = effectiveOverrideFactor(
        local,
        1,
        ownerAwakener,
        modifierTagIsPercent,
        teamMaxHp,
      );

      applyOpAndRecord(
        next,
        owner,
        target,
        modifierTagName,
        op === "presence_multiply" ? 1 : modValue,
        factor,
        op,
        steps,
        pass,
        modifierTagId,
        presenceApplied,
        effectSources,
        applyLayer,
        undefined,
        leafContext,
        "invent",
        bandRank,
        collectSteps,
      );
    }
  }
}

function scalarOptionsFrom(
  partial: Pick<
    EffectiveScalarOptions,
    "teamMaxHp" | "realmMasteryTotal" | "teamRealms"
  >,
): EffectiveScalarOptions {
  return {
    teamMaxHp: partial.teamMaxHp,
    realmMasteryTotal: partial.realmMasteryTotal,
    teamRealms: partial.teamRealms,
  };
}

/**
 * Cohort for subject M: all applied manifests except same-tagId siblings, plus M.
 */
function cohortForSubject(
  applied: Manifestation[],
  subject: Manifestation,
): Manifestation[] {
  return applied.filter(
    (m) =>
      (m.sourceKind === subject.sourceKind && m.id === subject.id) ||
      m.tagId !== subject.tagId,
  );
}

type RefinementPlan = {
  affectedModifierTags: Set<number>;
  affectedSubjectTags: Set<number>;
};

/**
 * Copied rows that act as modifiers (directly or via local unique_scaling) and
 * the transitively affected subject tags. Empty when no copied modifier rows
 * participate, preserving the unchanged fast path for normal teams.
 */
function buildRefinementPlan(
  manifestations: readonly Manifestation[],
  hitCountByKey: ReadonlyMap<string, number> | undefined,
  defaultInteractions: readonly DefaultInteraction[],
  tagsById: Record<number, Tag>,
): RefinementPlan {
  const affectedModifierTags = new Set<number>();
  const affectedSubjectTags = new Set<number>();
  const copiedTags = new Set<number>();
  for (const m of manifestations) {
    if (hitCountForSubject(m, hitCountByKey) !== 1) {
      copiedTags.add(m.tagId);
    }
  }
  if (copiedTags.size === 0) {
    return { affectedModifierTags, affectedSubjectTags };
  }

  const edges = new Map<number, Set<number>>();
  const modifierTagIds = new Set<number>();
  const addEdge = (modifierTagId: number, targetTagId: number) => {
    modifierTagIds.add(modifierTagId);
    let targets = edges.get(modifierTagId);
    if (!targets) {
      targets = new Set();
      edges.set(modifierTagId, targets);
    }
    targets.add(targetTagId);
  };

  for (const interaction of defaultInteractions) {
    const modifierTagId = interaction.modifierTagId;
    if (modifierTagId == null) continue;
    for (const target of targetsForInteraction(interaction, tagsById)) {
      addEdge(modifierTagId, target.id);
    }
  }

  for (const m of manifestations) {
    if (m.interactionOverrides.length === 0) continue;
    for (const override of m.interactionOverrides) {
      if (override.mode !== "unique_scaling" || override.isDisabled) continue;
      if (override.modifierTagId != null) {
        addEdge(override.modifierTagId, m.tagId);
      } else if (override.modifierTagName) {
        for (const modifierTagId of matchingModifierTagIds(
          tagsById,
          override.modifierTagName,
        )) {
          addEdge(modifierTagId, m.tagId);
        }
      }
    }
  }

  for (const tagId of copiedTags) {
    if (modifierTagIds.has(tagId)) affectedModifierTags.add(tagId);
  }
  if (affectedModifierTags.size === 0) {
    return { affectedModifierTags, affectedSubjectTags };
  }

  const queue: number[] = [];
  for (const tagId of affectedModifierTags) {
    affectedSubjectTags.add(tagId);
    queue.push(tagId);
  }
  while (queue.length > 0) {
    const modifierTagId = queue.pop()!;
    for (const targetTagId of edges.get(modifierTagId) ?? []) {
      affectedSubjectTags.add(targetTagId);
      if (
        modifierTagIds.has(targetTagId) &&
        !affectedModifierTags.has(targetTagId)
      ) {
        affectedModifierTags.add(targetTagId);
        queue.push(targetTagId);
      }
    }
  }

  return { affectedModifierTags, affectedSubjectTags };
}

/**
 * Single-path interaction run for one subject leafContext (Option B).
 * Uses dependency-scaled effective scalars for base contributions and overrides.
 */
function runInteractionsForLeafContext(
  options: RunInteractionsOptions,
): RunInteractionsResult {
  const steps: ScalarMathStep[] = [];
  const base: OwnerTotals = new Map();

  const eligibleManifestations = options.appliedManifestations.filter(
    (m) =>
      m.buffTargetTypeRestriction == null ||
      m.buffTargetTypeRestriction === options.leafContext,
  );

  for (const m of eligibleManifestations) {
    const raw = m.valueScalar ?? 0;
    const scalar = effectiveManifestationScalar(
      m,
      options.awakenersById,
      options.tagsById,
      scalarOptionsFrom(options),
    );
    if (scalar === 0 && raw === 0) continue;
    if (scalar === 0) continue;
    mergeOwnerValue(
      base,
      ownerKeyFor(m),
      options.tagsById[m.tagId],
      m.tagId,
      scalar,
    );
    if (options.recordBaseSteps && options.collectSteps) {
      const sourceLabel = sourceLabelFor(m, options.awakenerNamesById);
      steps.push({
        kind: "base",
        tagId: m.tagId,
        tagName: m.tagName,
        owner: ownerKeyFor(m),
        scalar,
        rawScalar: raw,
        sourceLabel,
        subjectKey: manifestationHitCountKey(m),
        subjectLabel: sourceLabel,
        metadata: m.metadata,
      });
    }
  }

  const interactionsInIdOpOrder = [...options.defaultInteractions]
    .filter((interaction) => interaction.modifierTagId != null)
    .sort(
      (a, b) =>
        opTiebreak(a.mathOperation) - opTiebreak(b.mathOperation) ||
        a.id - b.id,
    );

  let current = cloneOwnerTotals(base);
  let lastPassOpSteps: ScalarMathStep[] = [];

  for (let pass = 0; pass < INTERACTION_MAX_PASSES; pass++) {
    const next = cloneOwnerTotals(base);
    const passOpSteps: ScalarMathStep[] = [];
    const presenceApplied = new Set<string>();

    for (const band of LAYER_BANDS) {
      const bandRank = layerRank(band);
      for (const interaction of interactionsInIdOpOrder) {
        applyInteractionOnto(
          interaction,
          eligibleManifestations,
          base,
          current,
          next,
          options.tagsById,
          passOpSteps,
          pass,
          presenceApplied,
          options.awakenersById,
          options.leafContext,
          bandRank,
          options.awakenerNamesById,
          options.teamMaxHp,
          options.collectSteps,
          options.modifierResolution,
        );
      }
      if (options.applyUniqueScalingInvents) {
        applyUniqueScalingInvents(
          eligibleManifestations,
          options.uniqueScalingMatchInteractions ??
            options.defaultInteractions,
          base,
          current,
          next,
          options.tagsById,
          passOpSteps,
          pass,
          presenceApplied,
          options.awakenersById,
          options.leafContext,
          bandRank,
          options.awakenerNamesById,
          options.teamMaxHp,
          options.collectSteps,
          options.modifierResolution,
        );
      }
    }

    lastPassOpSteps = passOpSteps;

    if (ownerTotalsEqual(next, current)) {
      current = next;
      break;
    }
    current = next;
  }

  if (options.collectSteps) steps.push(...lastPassOpSteps);

  return { ownerValues: current, steps };
}

function sumOwnerTotalsToTagMap(
  ownerValues: OwnerTotals,
  tagsById: Record<number, Tag>,
): Map<number, number> {
  const totalsByTagId = new Map<number, number>();
  for (const map of ownerValues.values()) {
    for (const [tagId, value] of map) {
      if (value === 0) continue;
      const tag = tagsById[tagId];
      const current = totalsByTagId.get(tagId);
      totalsByTagId.set(
        tagId,
        combineSameTagScalar(
          current,
          value,
          tag?.isAdditive !== false,
          tag?.isPercent === true,
        ),
      );
    }
  }
  return totalsByTagId;
}

/**
 * Stable negative id for creates_base synthetics (avoids collision with base-stat transfers).
 */
export function createdBaseManifestationId(tagId: number): number {
  return -(900_000 + tagId);
}

function buildCreatedBaseManifestation(
  tag: Tag,
  value: number,
): Manifestation {
  return {
    id: createdBaseManifestationId(tag.id),
    sourceKind: "posse",
    awakenerId: null,
    slotIndex: null,
    sourceName: "(created base)",
    tagId: tag.id,
    tagName: tag.tagName,
    triggerCondition: null,
    valueScalar: value,
    ...DEFAULT_COPY_INSTANCE_FIELDS,
    dependencyStat: null,
    sourceType: null,
    targetType: "aoe",
    buffTargetTypeRestriction: null,
    metadata: null,
    isAccumulating: false,
    requiredEnlightenment: null,
    requiredAwakenerId: null,
    requiredAwakenerName: null,
    requiredRealm: null,
    requiredRealm2: null,
    requiredRealmId: null,
    requiredRealmId2: null,
    replacesManifestationId: null,
    interactionOverrides: [],
    isBaseStatTransfer: false,
    isCreatedBase: true,
    ...NON_REALM_MANIFESTATION_FIELDS,
  };
}

/** Distinct id band so tag-181 synthetics never collide with created-base ids. */
const AD_TO_BLEED_SYNTHETIC_ID_OFFSET = 6_900_000;

function activeDamageToBleedSyntheticId(
  tagId: number,
  owner: OwnerKey,
): number {
  const awakenerId = awakenerIdFromOwnerKey(owner);
  if (awakenerId != null) {
    return -(AD_TO_BLEED_SYNTHETIC_ID_OFFSET + awakenerId * 1000 + tagId);
  }
  return -(AD_TO_BLEED_SYNTHETIC_ID_OFFSET + 900_000 + tagId);
}

/**
 * Synthetic Bleed Damage base written by Special.Active Damage to Bleed.
 * Preserves the conversion scope owner (awakener:N vs team/posse) so the thin
 * trigger amplify reads it at the correct owner key.
 */
function buildActiveDamageToBleedSynthetic(
  tag: Tag,
  owner: OwnerKey,
  value: number,
  targetType: TargetType,
): Manifestation {
  const base = buildCreatedBaseManifestation(tag, value);
  const awakenerId = awakenerIdFromOwnerKey(owner);
  return {
    ...base,
    id: activeDamageToBleedSyntheticId(tag.id, owner),
    sourceKind:
      awakenerId != null
        ? "awakener"
        : owner === "relic"
          ? "relic"
          : "posse",
    awakenerId,
    sourceName: "(Active Damage to Bleed)",
    targetType,
  };
}

/** Exact target_tag_id set for creates_base materialization (no prefix). */
function collectExactCreateTargetIds(
  interactions: DefaultInteraction[],
): Set<number> {
  const ids = new Set<number>();
  for (const interaction of interactions) {
    if (interaction.targetTagId != null) ids.add(interaction.targetTagId);
  }
  return ids;
}

/** Prefix-expanded targets for amplify bookkeeping. */
function collectAmplifyTargetIds(
  interactions: DefaultInteraction[],
  tagsById: Record<number, Tag>,
): Set<number> {
  const ids = new Set<number>();
  for (const interaction of interactions) {
    if (interaction.targetTagId != null) {
      ids.add(interaction.targetTagId);
    }
    for (const tag of Object.values(tagsById)) {
      if (
        interaction.targetTagName &&
        matchesDemandTag(tag.tagName, interaction.targetTagName)
      ) {
        ids.add(tag.id);
      }
    }
  }
  return ids;
}

/**
 * Layer B — apply tag_default_interaction (+ unique_scaling / aftereffect).
 *
 * Matching: exact modifier; creates_base invent = exact target_tag_id;
 * amplifies_subject = prefix target (tag + descendants).
 * Self-scope: modifier target_type=self only updates same-owner tags.
 * Pass order (Phase 2c): modifier tag.layer — pre_add → add/null → post_add;
 * within rank add_scaled then other ops then id.
 *
 * Pipeline (Phase 3c + stack amplify):
 * 0. Look-ahead: closure0 = aftereffect targets; expand via creates_base
 *    (exact modifier; invent exact target_tag_id); pull those creates; split amplifies into
 *    closure0 (stack) vs closure\\closure0 (create/Trigger).
 *    Empty closure0 → pull nothing (3b path).
 * 1. Other unrestricted creates_base (excluding pulled closure edges).
 * 2. Shared owner totals (aftereffect sinks + deferred create/amplify).
 * 3. Each subject (slotIndex → awakenerId → tagId → sourceKind → id; null last):
 *    finish single-hit → aftereffect from finishedOnce (merge × hitCount) →
 *    own-tag finishedOnce × hitCount. unique_scaling stays in-band.
 * 4a. Deferred stack amplify on combined per-owner closure0 totals
 *    (Increase → Poison/Bleed); replace owner totals.
 * 4b. Deferred thin create (combined stack, *team* OK).
 * 4c. Deferred thin amplify on created synthetics (Trigger → Damage;
 *    leafContext = synthetic sourceType null). Not a subject loop.
 * 4f. Special.All Tentacle Attack: team Generate Temporary + Permanent pool
 *    × holder multiplier → Attacker.Tentacle on holder owner (target_type
 *    inherited from Special ATM). Runs after deferred hops, before 4d.
 * 4d. Tentacle TDU pool: default Attacker.Tentacle (RTM, Generate) ×
 *    (Unique TDU + TDU + TDU.Fixed) from finalized owner totals; Hit channels
 *    ceil(hits×factor×pool) separately (realm Hit summed; each non-realm Hit
 *    row own channel). Then × (1 + Tentacle Crit Damage) (multiply_one_plus).
 *    Skip TDU-family TDI on Tentacle subjects; remaining Tentacle TDI
 *    (Vulnerability) runs on post-crit pooled synthetics against finalized
 *    non-Tentacle snapshots, then merge. Tentacle Crit Rate is display-only.
 *    Corrosion / Ancient Embers are creates_base interactions (debuff ×3 →
 *    damage), but their stacks are deferred (closure seed) so the create reads
 *    the finalized debuff — Increase Gain, local unique_scaling, hitCount copies.
 *
 * Phase 2b.1: isBaseStatTransfer / realm / Support isCreatedBase subjects contribute
 * absolute scalar only (no inbound ops) but remain in other subjects' cohorts as modifiers.
 * Exception: Base Tentacle Damage synthetic (realm-sourced) receives inbound amplify.
 * is_additive: Layer A same-tag seed + in-pass modifier collapse, and post-pass
 * subject merge (sum vs multiply; percent multiplicative uses (1+v) fold-back).
 */
export function applyInteractions(
  input: ApplyInteractionsInput,
): ApplyInteractionsResult {
  const awakenersById = input.awakenersById;
  const applied = input.appliedManifestations;
  const steps: ScalarMathStep[] = [];
  const collectSteps = input.collectSteps !== false;
  const scalarOpts = scalarOptionsFrom(input);
  const hitCountByKey = input.hitCountByManifestationKey;

  // Record every applied manifestation's base once (raw vs effective).
  for (const m of applied) {
    const raw = m.valueScalar ?? 0;
    const scalar = effectiveManifestationScalar(
      m,
      awakenersById,
      input.tagsById,
      scalarOpts,
    );
    if (scalar === 0) continue;
    if (!collectSteps) continue;
    const sourceLabel = sourceLabelFor(m, input.awakenerNamesById);
    steps.push({
      kind: "base",
      tagId: m.tagId,
      tagName: m.tagName,
      owner: ownerKeyFor(m),
      scalar,
      rawScalar: raw,
      sourceLabel,
      subjectKey: manifestationHitCountKey(m),
      subjectLabel: sourceLabel,
      metadata: m.metadata,
    });
  }

  // XOR filters: create = createsBase && !amplifiesSubject; amplify = amplifiesSubject && !createsBase.
  // Both-true → amplify only; both-false → neither.
  const unrestrictedCreates = input.defaultInteractions.filter(
    (i) =>
      i.createsBase &&
      !i.amplifiesSubject &&
      i.buffTargetTypeRestriction == null,
  );
  const restrictedCreates = input.defaultInteractions.filter(
    (i) =>
      i.createsBase &&
      !i.amplifiesSubject &&
      i.buffTargetTypeRestriction != null,
  );
  const amplifyInteractions = input.defaultInteractions.filter(
    (i) => i.amplifiesSubject && !i.createsBase,
  );
  // Both-true soft-warned rows: treat as amplify (require invent off via createsBase still true —
  // prefer invent-off: include with createsBase forced conceptually by requiring base).
  // Include both-true as amplify with createsBase left as-is only if we strip invent:
  const bothTrueAmplify = input.defaultInteractions.filter(
    (i) => i.amplifiesSubject && i.createsBase,
  );
  const amplifyRows =
    bothTrueAmplify.length === 0
      ? amplifyInteractions
      : [
          ...amplifyInteractions,
          ...bothTrueAmplify.map((i) => ({ ...i, createsBase: false })),
        ];

  const lookAhead = buildAftereffectClosure(
    applied,
    input.defaultInteractions,
    amplifyRows,
    input.tagsById,
  );
  const deferredCreateIds = new Set(
    lookAhead.deferredCreates.map((i) => i.id),
  );
  const deferredAmplifyIds = new Set([
    ...lookAhead.deferredStackAmplifies.map((i) => i.id),
    ...lookAhead.deferredCreateAmplifies.map((i) => i.id),
  ]);
  const unrestrictedCreatesLive = unrestrictedCreates.filter(
    (i) => !deferredCreateIds.has(i.id),
  );
  const restrictedCreatesLive = restrictedCreates.filter(
    (i) => !deferredCreateIds.has(i.id),
  );
  const amplifyRowsLive = amplifyRows.filter(
    (i) => !deferredAmplifyIds.has(i.id),
  );

  if (collectSteps && lookAhead.closure0.size > 0) {
    const closure0Names = tagNamesForIds(
      lookAhead.closure0,
      input.tagsById,
    );
    const closureNames = tagNamesForIds(lookAhead.closure, input.tagsById);
    steps.push({
      kind: "special",
      label: "look-ahead closure",
      detail: `closure0={${closure0Names.join(", ")}}; closure={${closureNames.join(", ")}}`,
    });
  }

  const opSteps: ScalarMathStep[] = [];
  const createdSynthetics: Manifestation[] = [];
  /** Support created bases merged before Phase 2 subject loop. */
  const phase1StaticContributions: Array<{
    owner: OwnerKey;
    tag: Tag;
    tagId: number;
    value: number;
  }> = [];

  // Phase 1 — unrestricted materialize into *team*, emit synthetics
  // (excluding creates_base edges pulled into the deferred hop).
  if (unrestrictedCreatesLive.length > 0 && applied.length > 0) {
    // Phase 1 runs before the subject loop: scale copied modifier rows
    // (effectiveScalar × hitCount) directly on the base. Inbound amp
    // interactions on create modifiers stay outside Phase 1.
    const phase1ModifierTagIds = new Set(
      unrestrictedCreatesLive
        .map((i) => i.modifierTagId)
        .filter((id): id is number => id != null),
    );
    const phase1Applied = applied.map((m) => {
      if (!phase1ModifierTagIds.has(m.tagId)) return m;
      const hitCount = hitCountForSubject(m, hitCountByKey);
      if (hitCount === 1) return m;
      const effective = effectiveManifestationScalar(
        m,
        awakenersById,
        input.tagsById,
        scalarOpts,
      );
      return {
        ...m,
        valueScalar: effective * hitCount,
        dependencyStat: null,
        dependencyRate: null,
        dependencyRateStat: null,
        pureBonusTarget: null,
        requiredRealmMode: null,
      };
    });
    const createResult = runInteractionsForLeafContext({
      appliedManifestations: phase1Applied,
      defaultInteractions: unrestrictedCreatesLive,
      tagsById: input.tagsById,
      awakenersById,
      leafContext: null,
      awakenerNamesById: input.awakenerNamesById,
            recordBaseSteps: false,
            collectSteps,
      applyUniqueScalingInvents: false,
      teamMaxHp: input.teamMaxHp,
      realmMasteryTotal: input.realmMasteryTotal,
      teamRealms: input.teamRealms,
    });

    const createTargetIds = collectExactCreateTargetIds(
      unrestrictedCreatesLive,
    );

    for (const tagId of createTargetIds) {
      const teamVal = getOwnerValue(
        createResult.ownerValues,
        TEAM_POOL_OWNER,
        tagId,
      );
      if (teamVal === 0) continue;
      const tag = input.tagsById[tagId];
      if (!tag) continue;

      const synthetic = buildCreatedBaseManifestation(tag, teamVal);
      createdSynthetics.push(synthetic);

      if (isAttackerOrDefenderTag(tag.tagName)) {
        // Attacker/Defender created bases become Phase 2 subjects (merged there).
      } else {
        // Support created bases: merge absolute into totals now (immune subjects).
        phase1StaticContributions.push({
          owner: ownerKeyFor(synthetic),
          tag,
          tagId,
          value: teamVal,
        });
      }
    }

    for (const step of createResult.steps) {
      if (step.kind !== "op") continue;
      if (createTargetIds.has(step.tagId)) {
        opSteps.push({
          ...step,
          subjectKey: PHASE1_CREATE_SUBJECT_KEY,
          subjectLabel: PHASE1_CREATE_SUBJECT_LABEL,
        });
      }
    }
  }

  const phase2Applied = [...applied, ...createdSynthetics];

  const subjects = phase2Applied
    .filter((m) => {
      const scalar = effectiveManifestationScalar(
        m,
        awakenersById,
        input.tagsById,
        scalarOpts,
      );
      return scalar !== 0;
    })
    .sort(compareSubjects);

  const refinementPlan = buildRefinementPlan(
    phase2Applied,
    hitCountByKey,
    input.defaultInteractions,
    input.tagsById,
  );

  type SubjectRecord = {
    subject: Manifestation;
    tag: Tag | undefined;
    owner: OwnerKey;
    hitCount: number;
    sourceLabel: string;
    subjectKey: string;
    finishedOnce: number;
    immune: boolean;
    opSteps: ScalarMathStep[];
  };

  type AftereffectEntry = {
    writeOwner: OwnerKey;
    targetId: number;
    target: Tag;
    row: AwakenerLocalManifestationInteraction;
    op: OperationType;
    factor: number;
    contribution: number;
    merged: number;
  };

  const subjectInteractionsFor = (
    subject: Manifestation,
  ): DefaultInteraction[] => {
    const tentacleAmplifyLive =
      subject.tagId === ATTACKER_TENTACLE_TAG_ID
        ? amplifyRowsLive.filter(
            (i) => !isHitTentacleSkipModifier(i.modifierTagId),
          )
        : amplifyRowsLive;
    return [...restrictedCreatesLive, ...tentacleAmplifyLive];
  };

  const aftereffectEntriesFor = (
    subject: Manifestation,
    finishedOnce: number,
    hitCount: number,
  ): AftereffectEntry[] => {
    const writeOwner = ownerKeyFor(subject);
    const ownerAwakener =
      subject.awakenerId != null
        ? (awakenersById.get(subject.awakenerId) ?? null)
        : null;
    const entries: AftereffectEntry[] = [];
    for (const row of aftereffectRowsFor(subject)) {
      const targetId = row.targetTagId;
      if (targetId == null) continue;
      const target = input.tagsById[targetId];
      if (!target) continue;
      const factor = effectiveOverrideFactor(
        row,
        1,
        ownerAwakener,
        target.isPercent,
        input.teamMaxHp,
      );
      const op = row.mathOperation ?? "multiply";
      const contribution = aftereffectContribution(finishedOnce, factor, op);
      const merged = contribution * hitCount;
      if (merged === 0) continue;
      entries.push({
        writeOwner,
        targetId,
        target,
        row,
        op,
        factor,
        contribution,
        merged,
      });
    }
    return entries;
  };

  const subjectRecords: SubjectRecord[] = [];
  for (const subject of subjects) {
    const hitCount = hitCountForSubject(subject, hitCountByKey);
    const owner = ownerKeyFor(subject);
    const tag = input.tagsById[subject.tagId];
    const sourceLabel = sourceLabelFor(subject, input.awakenerNamesById);
    const subjectKey = manifestationHitCountKey(subject);

    // Immune: absolute scalar only (Support created bases already merged in Phase 1).
    if (isInteractionImmuneSubject(subject)) {
      if (subject.isCreatedBase) continue;
      const scalar = effectiveManifestationScalar(
        subject,
        awakenersById,
        input.tagsById,
        scalarOpts,
      );
      subjectRecords.push({
        subject,
        tag,
        owner,
        hitCount,
        sourceLabel,
        subjectKey,
        finishedOnce: scalar,
        immune: true,
        opSteps: [],
      });
      continue;
    }

    const cohort = cohortForSubject(phase2Applied, subject);
    const result = runInteractionsForLeafContext({
      appliedManifestations: cohort,
      defaultInteractions: subjectInteractionsFor(subject),
      tagsById: input.tagsById,
      awakenersById,
      leafContext: subject.sourceType,
      awakenerNamesById: input.awakenerNamesById,
      recordBaseSteps: false,
      collectSteps,
      applyUniqueScalingInvents: true,
      uniqueScalingMatchInteractions: input.defaultInteractions,
      teamMaxHp: input.teamMaxHp,
      realmMasteryTotal: input.realmMasteryTotal,
      teamRealms: input.teamRealms,
    });
    const finishedOnce = getOwnerValue(
      result.ownerValues,
      owner,
      subject.tagId,
    );
    const recordOpSteps: ScalarMathStep[] = [];
    for (const step of result.steps) {
      if (step.kind !== "op") continue;
      if (
        step.tagId === subject.tagId ||
        step.buffRestrictionMet != null
      ) {
        recordOpSteps.push({
          ...step,
          subjectKey,
          subjectLabel: sourceLabel,
        });
      }
    }
    subjectRecords.push({
      subject,
      tag,
      owner,
      hitCount,
      sourceLabel,
      subjectKey,
      finishedOnce,
      immune: false,
      opSteps: recordOpSteps,
    });
  }

  type MergedState = {
    mergedOwnerValues: OwnerTotals;
    birthRitualSelfByOwner: Map<OwnerKey, number>;
    adToBleedSelfByOwner: Map<OwnerKey, number>;
    aftereffectSteps: ScalarMathStep[];
  };

  const buildMergedState = (
    records: readonly SubjectRecord[],
    collectAfterSteps: boolean,
  ): MergedState => {
    const merged: OwnerTotals = new Map();
    const birthSelf = new Map<OwnerKey, number>();
    const adToBleedSelf = new Map<OwnerKey, number>();
    const afterSteps: ScalarMathStep[] = [];
    for (const contribution of phase1StaticContributions) {
      mergeOwnerValue(
        merged,
        contribution.owner,
        contribution.tag,
        contribution.tagId,
        contribution.value,
      );
    }
    for (const record of records) {
      for (const entry of aftereffectEntriesFor(
        record.subject,
        record.finishedOnce,
        record.hitCount,
      )) {
        const alreadyHas =
          ownerHasTag(merged, entry.writeOwner, entry.targetId) ||
          ownerHasLayerATag(applied, entry.writeOwner, entry.targetId);
        const invented = !alreadyHas;
        const before = getOwnerValue(merged, entry.writeOwner, entry.targetId);
        mergeOwnerValue(
          merged,
          entry.writeOwner,
          entry.target,
          entry.targetId,
          entry.merged,
        );
        if (collectAfterSteps) {
          afterSteps.push({
            kind: "aftereffect",
            tagId: entry.targetId,
            tagName: entry.target.tagName,
            owner: entry.writeOwner,
            op: entry.op,
            finishedOnce: record.finishedOnce,
            factor: entry.factor,
            contribution: entry.contribution,
            hitCount: record.hitCount,
            merged: entry.merged,
            before,
            after: getOwnerValue(merged, entry.writeOwner, entry.targetId),
            layer: entry.row.layer,
            targetType: entry.row.targetType,
            invented,
            sourceLabel: record.sourceLabel,
            subjectKey: record.subjectKey,
            subjectLabel: record.sourceLabel,
            metadata: record.subject.metadata,
          });
        }
      }
      const contribution = record.finishedOnce * record.hitCount;
      if (contribution !== 0) {
        mergeOwnerValue(
          merged,
          record.owner,
          record.tag,
          record.subject.tagId,
          contribution,
        );
        recordBirthRitualSelf(
          birthSelf,
          record.subject,
          record.owner,
          contribution,
        );
        recordActiveDamageToBleedSelf(
          adToBleedSelf,
          record.subject,
          record.owner,
          contribution,
        );
      }
    }
    return {
      mergedOwnerValues: merged,
      birthRitualSelfByOwner: birthSelf,
      adToBleedSelfByOwner: adToBleedSelf,
      aftereffectSteps: afterSteps,
    };
  };

  let finalRecords = subjectRecords;
  let mergedState = buildMergedState(finalRecords, false);

  const hasRefinableSubjects = subjectRecords.some(
    (record) =>
      !record.immune &&
      refinementPlan.affectedSubjectTags.has(record.subject.tagId),
  );
  if (
    refinementPlan.affectedModifierTags.size > 0 &&
    hasRefinableSubjects
  ) {
    for (let iter = 0; iter < INTERACTION_MAX_PASSES; iter++) {
      const snapshots = buildFinalizedModifierSnapshots(
        mergedState.mergedOwnerValues,
        input.tagsById,
        phase2Applied,
        { sourceName: "(finalized)" },
      );
      const baseResolution: ModifierResolutionContext = {
        lockedOwnerValues: snapshots.lockedOwnerValues,
        lockedKeys: snapshots.lockedKeys,
      };
      let changed = false;
      const nextRecords = finalRecords.map((record) => {
        if (
          record.immune ||
          !refinementPlan.affectedSubjectTags.has(record.subject.tagId)
        ) {
          return record;
        }
        const cohort = [
          ...snapshots.manifests.filter(
            (m) => m.tagId !== record.subject.tagId,
          ),
          record.subject,
        ];
        const result = runInteractionsForLeafContext({
          appliedManifestations: cohort,
          defaultInteractions: subjectInteractionsFor(record.subject),
          tagsById: input.tagsById,
          awakenersById,
          leafContext: record.subject.sourceType,
          awakenerNamesById: input.awakenerNamesById,
          recordBaseSteps: false,
          collectSteps: false,
          applyUniqueScalingInvents: true,
          uniqueScalingMatchInteractions: input.defaultInteractions,
          teamMaxHp: input.teamMaxHp,
          realmMasteryTotal: input.realmMasteryTotal,
          teamRealms: input.teamRealms,
          modifierResolution: modifierResolutionExcludingTag(
            baseResolution,
            record.subject.tagId,
          ),
        });
        const finishedOnce = getOwnerValue(
          result.ownerValues,
          record.owner,
          record.subject.tagId,
        );
        if (finishedOnce !== record.finishedOnce) changed = true;
        return { ...record, finishedOnce };
      });
      const nextMergedState = buildMergedState(nextRecords, false);
      const ownerTotalsMatch = ownerTotalsEqual(
        nextMergedState.mergedOwnerValues,
        mergedState.mergedOwnerValues,
      );
      finalRecords = nextRecords;
      mergedState = nextMergedState;
      if (!changed || ownerTotalsMatch) break;
    }

    // Final converged pass emits op steps with finalized modifier values.
    const finalSnapshots = buildFinalizedModifierSnapshots(
      mergedState.mergedOwnerValues,
      input.tagsById,
      phase2Applied,
      { sourceName: "(finalized)" },
    );
    const finalBaseResolution: ModifierResolutionContext = {
      lockedOwnerValues: finalSnapshots.lockedOwnerValues,
      lockedKeys: finalSnapshots.lockedKeys,
    };
    finalRecords = finalRecords.map((record) => {
      if (
        record.immune ||
        !refinementPlan.affectedSubjectTags.has(record.subject.tagId)
      ) {
        return record;
      }
      const cohort = [
        ...finalSnapshots.manifests.filter(
          (m) => m.tagId !== record.subject.tagId,
        ),
        record.subject,
      ];
      const result = runInteractionsForLeafContext({
        appliedManifestations: cohort,
        defaultInteractions: subjectInteractionsFor(record.subject),
        tagsById: input.tagsById,
        awakenersById,
        leafContext: record.subject.sourceType,
        awakenerNamesById: input.awakenerNamesById,
        recordBaseSteps: false,
        collectSteps,
        applyUniqueScalingInvents: true,
        uniqueScalingMatchInteractions: input.defaultInteractions,
        teamMaxHp: input.teamMaxHp,
        realmMasteryTotal: input.realmMasteryTotal,
        teamRealms: input.teamRealms,
        modifierResolution: modifierResolutionExcludingTag(
          finalBaseResolution,
          record.subject.tagId,
        ),
      });
      const finishedOnce = getOwnerValue(
        result.ownerValues,
        record.owner,
        record.subject.tagId,
      );
      const nextOpSteps: ScalarMathStep[] = [];
      for (const step of result.steps) {
        if (step.kind !== "op") continue;
        if (
          step.tagId === record.subject.tagId ||
          step.buffRestrictionMet != null
        ) {
          nextOpSteps.push({
            ...step,
            subjectKey: record.subjectKey,
            subjectLabel: record.sourceLabel,
          });
        }
      }
      return { ...record, finishedOnce, opSteps: nextOpSteps };
    });
    mergedState = buildMergedState(finalRecords, collectSteps);
  } else {
    mergedState = buildMergedState(finalRecords, collectSteps);
  }

  const mergedOwnerValues = mergedState.mergedOwnerValues;
  const birthRitualSelfByOwner = mergedState.birthRitualSelfByOwner;
  const adToBleedSelfByOwner = mergedState.adToBleedSelfByOwner;
  const aftereffectSteps = mergedState.aftereffectSteps;
  for (const record of finalRecords) {
    for (const step of record.opSteps) opSteps.push(step);
  }
  const hitCountSteps: ScalarMathStep[] = [];
  if (collectSteps) {
    for (const record of finalRecords) {
      if (record.hitCount === 1 || record.finishedOnce === 0) continue;
      hitCountSteps.push({
        kind: "hitCount",
        tagId: record.subject.tagId,
        tagName: record.subject.tagName,
        owner: record.owner,
        sourceLabel: record.sourceLabel,
        finishedOnce: record.finishedOnce,
        hitCount: record.hitCount,
        after: record.finishedOnce * record.hitCount,
        detail: formatHitCountDetail(record.subject, record.hitCount),
        subjectKey: record.subjectKey,
        subjectLabel: record.sourceLabel,
      });
    }
  }

  const deferredSynthetics: Manifestation[] = [];

  // 4a — Deferred stack amplify on combined per-owner closure0 totals
  // (Increase → Poison/Bleed) before create snapshots the stack.
  if (lookAhead.deferredStackAmplifies.length > 0) {
    const stackSnapshots: Manifestation[] = [];
    const snapshotKeys: Array<{ owner: OwnerKey; tagId: number }> = [];
    for (const [owner, tagMap] of mergedOwnerValues) {
      for (const tagId of lookAhead.closure0) {
        const value = tagMap.get(tagId) ?? 0;
        if (value === 0) continue;
        const tag = input.tagsById[tagId];
        if (!tag) continue;
        const snapshot = buildOwnerStackSnapshot(tag, owner, value);
        if (snapshot == null) continue;
        stackSnapshots.push(snapshot);
        snapshotKeys.push({ owner, tagId });
      }
    }

    if (stackSnapshots.length > 0) {
      const finalized4a = buildFinalizedModifierSnapshots(
        mergedOwnerValues,
        input.tagsById,
        phase2Applied,
        { excludeTagIds: lookAhead.closure0, sourceName: "(finalized)" },
      );
      const thinApplied = [...finalized4a.manifests, ...stackSnapshots];
      const amplifyResult = runInteractionsForLeafContext({
        appliedManifestations: thinApplied,
        defaultInteractions: lookAhead.deferredStackAmplifies,
        tagsById: input.tagsById,
        awakenersById,
        leafContext: null,
        awakenerNamesById: input.awakenerNamesById,
        recordBaseSteps: false,
        collectSteps,
        applyUniqueScalingInvents: false,
        teamMaxHp: input.teamMaxHp,
        realmMasteryTotal: input.realmMasteryTotal,
        teamRealms: input.teamRealms,
        modifierResolution: {
          lockedOwnerValues: finalized4a.lockedOwnerValues,
          lockedKeys: finalized4a.lockedKeys,
        },
      });

      const amplifyTargetIds = collectAmplifyTargetIds(
        lookAhead.deferredStackAmplifies,
        input.tagsById,
      );
      for (const step of amplifyResult.steps) {
        if (step.kind !== "op") continue;
        if (amplifyTargetIds.has(step.tagId)) {
          opSteps.push({
            ...step,
            subjectKey: DEFERRED_STACK_AMPLIFY_SUBJECT_KEY,
            subjectLabel: DEFERRED_STACK_AMPLIFY_SUBJECT_LABEL,
            leafContext: null,
          });
        }
      }

      for (const { owner, tagId } of snapshotKeys) {
        setOwnerValue(
          mergedOwnerValues,
          owner,
          tagId,
          getOwnerValue(amplifyResult.ownerValues, owner, tagId),
        );
      }
    }
  }

  // 4b — Deferred Option A thin create from (amplified) combined closure0 stacks.
  if (lookAhead.deferredCreates.length > 0) {
    const modifierTagIds = new Set<number>();
    for (const interaction of lookAhead.deferredCreates) {
      if (interaction.modifierTagId != null) {
        modifierTagIds.add(interaction.modifierTagId);
      }
    }
    const snapshots: Manifestation[] = [];
    for (const tagId of modifierTagIds) {
      const tag = input.tagsById[tagId];
      if (!tag) continue;
      const snapshot = snapshotCombinedModifier(mergedOwnerValues, tag);
      if (snapshot != null) snapshots.push(snapshot);
    }

    if (snapshots.length > 0) {
      const createResult = runInteractionsForLeafContext({
        appliedManifestations: snapshots,
        defaultInteractions: lookAhead.deferredCreates,
        tagsById: input.tagsById,
        awakenersById,
        leafContext: null,
        awakenerNamesById: input.awakenerNamesById,
        recordBaseSteps: false,
        collectSteps,
        applyUniqueScalingInvents: false,
        teamMaxHp: input.teamMaxHp,
        realmMasteryTotal: input.realmMasteryTotal,
        teamRealms: input.teamRealms,
      });

      const createTargetIds = collectExactCreateTargetIds(
        lookAhead.deferredCreates,
      );

      for (const tagId of createTargetIds) {
        const teamVal = getOwnerValue(
          createResult.ownerValues,
          TEAM_POOL_OWNER,
          tagId,
        );
        if (teamVal === 0) continue;
        const tag = input.tagsById[tagId];
        if (!tag) continue;
        deferredSynthetics.push(buildCreatedBaseManifestation(tag, teamVal));
      }

      for (const step of createResult.steps) {
        if (step.kind !== "op") continue;
        if (createTargetIds.has(step.tagId)) {
          opSteps.push({
            ...step,
            subjectKey: DEFERRED_CREATE_SUBJECT_KEY,
            subjectLabel: DEFERRED_CREATE_SUBJECT_LABEL,
          });
        }
      }
    }
  }

  // 4c — Deferred thin amplify on created synthetics (Trigger → Damage).
  if (
    deferredSynthetics.length > 0 &&
    lookAhead.deferredCreateAmplifies.length > 0
  ) {
    const finalized4c = buildFinalizedModifierSnapshots(
      mergedOwnerValues,
      input.tagsById,
      phase2Applied,
      { excludeTagIds: lookAhead.closure0, sourceName: "(finalized)" },
    );
    const thinApplied = [
      ...finalized4c.manifests,
      ...deferredSynthetics,
    ];
    const amplifyResult = runInteractionsForLeafContext({
      appliedManifestations: thinApplied,
      defaultInteractions: lookAhead.deferredCreateAmplifies,
      tagsById: input.tagsById,
      awakenersById,
      leafContext: null,
      awakenerNamesById: input.awakenerNamesById,
            recordBaseSteps: false,
            collectSteps,
      applyUniqueScalingInvents: false,
      teamMaxHp: input.teamMaxHp,
      realmMasteryTotal: input.realmMasteryTotal,
      teamRealms: input.teamRealms,
      modifierResolution: {
        lockedOwnerValues: finalized4c.lockedOwnerValues,
        lockedKeys: finalized4c.lockedKeys,
      },
    });

    const amplifyTargetIds = collectAmplifyTargetIds(
      lookAhead.deferredCreateAmplifies,
      input.tagsById,
    );
    for (const step of amplifyResult.steps) {
      if (step.kind !== "op") continue;
      if (amplifyTargetIds.has(step.tagId)) {
        opSteps.push({
          ...step,
          subjectKey: DEFERRED_AMPLIFY_SUBJECT_KEY,
          subjectLabel: DEFERRED_AMPLIFY_SUBJECT_LABEL,
          leafContext: null,
        });
      }
    }

    for (const synthetic of deferredSynthetics) {
      const tag = input.tagsById[synthetic.tagId];
      const value = getOwnerValue(
        amplifyResult.ownerValues,
        ownerKeyFor(synthetic),
        synthetic.tagId,
      );
      if (value === 0) continue;
      mergeOwnerValue(
        mergedOwnerValues,
        ownerKeyFor(synthetic),
        tag,
        synthetic.tagId,
        value,
      );
    }
  } else {
    for (const synthetic of deferredSynthetics) {
      const tag = input.tagsById[synthetic.tagId];
      const scalar = synthetic.valueScalar ?? 0;
      if (scalar === 0) continue;
      mergeOwnerValue(
        mergedOwnerValues,
        ownerKeyFor(synthetic),
        tag,
        synthetic.tagId,
        scalar,
      );
    }
  }

  const { steps: allTentacleAttackSteps, synthetics: allTentacleAttackSynthetics } =
    applyAllTentacleAttackHop({
      ownerValues: mergedOwnerValues,
      appliedManifestations: applied,
      tagsById: input.tagsById,
      awakenersById,
      awakenerNamesById: input.awakenerNamesById,
      teamMaxHp: input.teamMaxHp,
      realmMasteryTotal: input.realmMasteryTotal,
      teamRealms: input.teamRealms,
    });

  const hitTentacleSteps: ScalarMathStep[] = [];
  const hitSynthetics = buildHitTentacleSynthetics(
    applied,
    awakenersById,
    input.tagsById,
    hitCountByKey,
    scalarOpts,
  );
  const tentacleTag = input.tagsById[ATTACKER_TENTACLE_TAG_ID];
  const tentacleUnits = new Map<OwnerKey, number>();
  if (tentacleTag != null) {
    for (const [owner, map] of mergedOwnerValues) {
      if (owner === TEAM_POOL_OWNER) continue;
      const units = map.get(tentacleTag.id) ?? 0;
      if (units !== 0) tentacleUnits.set(owner, units);
    }
  }
  const prePoolTentacleBuckets = collectPrePoolTentacleAttackBuckets(
    mergedOwnerValues,
    hitSynthetics,
  );

  if (
    tentacleTag != null &&
    (tentacleUnits.size > 0 || hitSynthetics.length > 0)
  ) {
    const tentacle = tentacleTag;
    const tentacleAmplify = amplifyRows.filter(
      (i) =>
        interactionTargetsTagName(i, TENTACLE) &&
        !isHitTentacleSkipModifier(i.modifierTagId),
    );

    // Layer B subject loop has already finalized TDU-family totals (incl.
    // unique_scaling and TDU-prefix amplifies). Do not rebuild from a warmup
    // snapshot — that path skipped unique_scaling and dropped Fixed TDU.
    const tentaclePoolApplied = [
      ...applied,
      ...createdSynthetics,
      ...deferredSynthetics,
      ...allTentacleAttackSynthetics,
    ];
    const hitCountedScalarByManifestationKey = new Map<string, number>();
    for (const record of finalRecords) {
      hitCountedScalarByManifestationKey.set(
        record.subjectKey,
        record.finishedOnce * record.hitCount,
      );
    }
    const tentacleCritInput = {
      awakeners: [...awakenersById.values()],
      appliedManifestations: tentaclePoolApplied,
      awakenersById,
      tagsById: input.tagsById,
      scalarOpts,
      hitCountedScalarByManifestationKey,
    };
    const tentacleCritDamage = computeTentacleCritDamage(tentacleCritInput);
    const tentacleCritRate = computeTentacleCritRate(tentacleCritInput);
    const tduOwnerValues = mergedOwnerValues;
    const finalized4d = buildFinalizedModifierSnapshots(
      mergedOwnerValues,
      input.tagsById,
      tentaclePoolApplied,
      {
        excludeTagIds: new Set([ATTACKER_TENTACLE_TAG_ID]),
        sourceName: "(hop 4d finalized)",
      },
    );
    const finalizedModifierSnapshots = finalized4d.manifests;
    const tentacleModifierResolution: ModifierResolutionContext = {
      lockedOwnerValues: finalized4d.lockedOwnerValues,
      lockedKeys: finalized4d.lockedKeys,
    };

    const detailParts: string[] = [];
    const hitDetailParts: string[] = [];
    const poisonDetailParts: string[] = [];

    const emitTentacleProduct = (
      owner: OwnerKey,
      productSynthetic: Manifestation,
      before: number,
      factor: number,
      pool: number,
      product: number,
      subjectLabel: string,
      write: "set" | "merge",
    ): void => {
      const sourceLabel = sourceLabelFor(
        productSynthetic,
        input.awakenerNamesById,
      );
      const subjectKey = manifestationHitCountKey(productSynthetic);
      hitTentacleSteps.push({
        kind: "base",
        tagId: tentacle.id,
        tagName: tentacle.tagName,
        owner,
        scalar: before,
        rawScalar: before,
        sourceLabel,
        subjectKey,
        subjectLabel,
        metadata: productSynthetic.metadata,
      });
      const pushPoolOp = (
        modifierTagName: string,
        modifierValue: number,
        opBefore: number,
        afterRaw: number,
        after: number,
      ): void => {
        if (after === opBefore && afterRaw === opBefore) return;
        hitTentacleSteps.push({
          kind: "op",
          tagId: tentacle.id,
          tagName: tentacle.tagName,
          owner,
          op: "multiply",
          modifierTagName,
          modifierValue,
          factor: 1,
          before: opBefore,
          afterRaw,
          after,
          rounded: after !== afterRaw,
          pass: 0,
          effectSources: [subjectLabel],
          layer: "add",
          leafContext: null,
          subjectKey,
          subjectLabel,
        });
      };
      if (product !== before) {
        const tduAfterRaw = before * pool;
        if (factor === 1) {
          pushPoolOp(
            TENTACLE_TDU_FAMILY_POOL_LABEL,
            pool,
            before,
            tduAfterRaw,
            product,
          );
        } else {
          pushPoolOp(
            TENTACLE_TDU_FAMILY_POOL_LABEL,
            pool,
            before,
            tduAfterRaw,
            tduAfterRaw,
          );
          pushPoolOp(
            SPECIAL_HIT_TENTACLE_ATTACK,
            factor,
            tduAfterRaw,
            tduAfterRaw * factor,
            product,
          );
        }
      }

      let afterCrit = product;
      let critSynthetic = productSynthetic;
      if (product !== 0 && tentacleCritDamage.total > 0) {
        const critAfterRaw = product * (1 + tentacleCritDamage.total);
        afterCrit = Math.ceil(critAfterRaw - 1e-10);
        hitTentacleSteps.push({
          kind: "op",
          tagId: tentacle.id,
          tagName: tentacle.tagName,
          owner,
          op: "multiply_one_plus",
          modifierTagName: TENTACLE_CRIT_DAMAGE_LABEL,
          modifierValue: tentacleCritDamage.total,
          factor: 1,
          before: product,
          afterRaw: critAfterRaw,
          after: afterCrit,
          rounded: afterCrit !== critAfterRaw,
          pass: 0,
          effectSources: [subjectLabel],
          layer: "add",
          leafContext: null,
          subjectKey,
          subjectLabel,
        });
        if (afterCrit !== product) {
          critSynthetic = { ...productSynthetic, valueScalar: afterCrit };
        }
      }

      let finished = afterCrit;
      if (afterCrit !== 0 && tentacleAmplify.length > 0) {
        const cohort = cohortForSubject(
          [...finalizedModifierSnapshots, critSynthetic],
          critSynthetic,
        );
        const amplifyResult = runInteractionsForLeafContext({
          appliedManifestations: cohort,
          defaultInteractions: tentacleAmplify,
          tagsById: input.tagsById,
          awakenersById,
          leafContext: null,
          awakenerNamesById: input.awakenerNamesById,
          recordBaseSteps: false,
        collectSteps,
          applyUniqueScalingInvents: true,
          uniqueScalingMatchInteractions: input.defaultInteractions,
          teamMaxHp: input.teamMaxHp,
          realmMasteryTotal: input.realmMasteryTotal,
          teamRealms: input.teamRealms,
          modifierResolution: tentacleModifierResolution,
        });
        finished = getOwnerValue(
          amplifyResult.ownerValues,
          owner,
          productSynthetic.tagId,
        );
        for (const step of amplifyResult.steps) {
          if (step.kind !== "op") continue;
          if (step.tagId !== productSynthetic.tagId) continue;
          hitTentacleSteps.push({
            ...step,
            subjectKey,
            subjectLabel,
            leafContext: null,
          });
        }
      }

      if (write === "set") {
        setOwnerValue(mergedOwnerValues, owner, tentacle.id, finished);
      } else if (finished !== 0) {
        mergeOwnerValue(
          mergedOwnerValues,
          owner,
          tentacle,
          tentacle.id,
          finished,
        );
      }
    };

    const poisonFixedTag = input.tagsById[ATTACKER_POISON_FIXED_TAG_ID];
    const poisonFixedAmplify = amplifyRows.filter((i) =>
      interactionTargetsTagName(i, ATTACKER_POISON_FIXED),
    );
    if (
      poisonFixedTag != null &&
      input.tagsById[SPECIAL_TENTACLE_HIT_POISON_TAG_ID] != null &&
      prePoolTentacleBuckets.length > 0
    ) {
      const attacksByOwner = new Map<OwnerKey, number>();
      const ownerBucketDetails = new Map<OwnerKey, string[]>();
      for (const bucket of prePoolTentacleBuckets) {
        attacksByOwner.set(
          bucket.owner,
          (attacksByOwner.get(bucket.owner) ?? 0) + bucket.attacks,
        );
        const label =
          bucket.kind === "existing_tentacle"
            ? `existing=${bucket.attacks}`
            : `hit:${bucket.channelLabel}=${bucket.attacks}`;
        const details = ownerBucketDetails.get(bucket.owner) ?? [];
        details.push(label);
        ownerBucketDetails.set(bucket.owner, details);
      }

      for (const owner of [...attacksByOwner.keys()].sort()) {
        const attacks = attacksByOwner.get(owner) ?? 0;
        if (attacks === 0) continue;
        const factor = combineTentacleHitPoisonScalarForOwner(
          applied,
          owner,
          awakenersById,
          input.tagsById,
          scalarOpts,
        );
        if (factor === 0) continue;
        const product = attacks * factor;
        if (product === 0) continue;
        const productSynthetic = buildTentaclePoisonFixedSynthetic(
          poisonFixedTag,
          owner,
          product,
        );
        const sourceLabel = sourceLabelFor(
          productSynthetic,
          input.awakenerNamesById,
        );
        const subjectKey = manifestationHitCountKey(productSynthetic);
        hitTentacleSteps.push({
          kind: "base",
          tagId: poisonFixedTag.id,
          tagName: poisonFixedTag.tagName,
          owner,
          scalar: product,
          rawScalar: product,
          sourceLabel,
          subjectKey,
          subjectLabel: TENTACLE_HIT_POISON_SUBJECT_LABEL,
          metadata: productSynthetic.metadata,
        });
        hitTentacleSteps.push({
          kind: "op",
          tagId: poisonFixedTag.id,
          tagName: poisonFixedTag.tagName,
          owner,
          op: "multiply",
          modifierTagName: SPECIAL_TENTACLE_HIT_POISON,
          modifierValue: factor,
          factor: 1,
          before: attacks,
          afterRaw: product,
          after: product,
          rounded: false,
          pass: 0,
          effectSources: [TENTACLE_HIT_POISON_SUBJECT_LABEL],
          layer: "add",
          leafContext: null,
          subjectKey,
          subjectLabel: TENTACLE_HIT_POISON_SUBJECT_LABEL,
        });

        let finished = product;
        if (poisonFixedAmplify.length > 0) {
          const cohort = cohortForSubject(
            [...finalizedModifierSnapshots, productSynthetic],
            productSynthetic,
          );
          const amplifyResult = runInteractionsForLeafContext({
            appliedManifestations: cohort,
            defaultInteractions: poisonFixedAmplify,
            tagsById: input.tagsById,
            awakenersById,
            leafContext: null,
            awakenerNamesById: input.awakenerNamesById,
            recordBaseSteps: false,
        collectSteps,
            applyUniqueScalingInvents: true,
            uniqueScalingMatchInteractions: input.defaultInteractions,
            teamMaxHp: input.teamMaxHp,
            realmMasteryTotal: input.realmMasteryTotal,
            teamRealms: input.teamRealms,
            modifierResolution: tentacleModifierResolution,
          });
          finished = getOwnerValue(
            amplifyResult.ownerValues,
            owner,
            productSynthetic.tagId,
          );
          for (const step of amplifyResult.steps) {
            if (step.kind !== "op") continue;
            if (step.tagId !== productSynthetic.tagId) continue;
            hitTentacleSteps.push({
              ...step,
              subjectKey,
              subjectLabel: TENTACLE_HIT_POISON_SUBJECT_LABEL,
              leafContext: null,
            });
          }
        }

        mergeOwnerValue(
          mergedOwnerValues,
          owner,
          poisonFixedTag,
          poisonFixedTag.id,
          finished,
        );
        poisonDetailParts.push(
          `${owner} attacks=${attacks} factor=${factor} product=${product}` +
            ` buckets=[${(ownerBucketDetails.get(owner) ?? []).join(", ")}]` +
            (finished !== product ? ` finished=${finished}` : ""),
        );
      }
    }

    for (const owner of [...tentacleUnits.keys()].sort()) {
      const units = tentacleUnits.get(owner) ?? 0;
      if (units === 0) continue;
      const poolBreakdown = combineTduFamilyPoolBreakdown(
        tduOwnerValues,
        tentaclePoolApplied,
        owner,
        input.tagsById,
      );
      const pool = poolBreakdown.total;
      const product = computeHitTentacleProduct(units, 1, pool);
      const productSynthetic = buildTentaclePoolSynthetic(
        tentacle,
        owner,
        product,
      );
      detailParts.push(
        `${owner} units=${units} pool=${pool}` +
          ` (Unique=${poolBreakdown.unique}+TDU=${poolBreakdown.tdu}+Fixed=${poolBreakdown.fixed})` +
          ` product=${product}`,
      );
      emitTentacleProduct(
        owner,
        productSynthetic,
        units,
        1,
        pool,
        product,
        TENTACLE_TDU_POOL_SUBJECT_LABEL,
        "set",
      );
    }

    for (const hit of hitSynthetics) {
      const owner = ownerKeyFor(hit.manifestation);
      const poolBreakdown = combineTduFamilyPoolBreakdown(
        tduOwnerValues,
        tentaclePoolApplied,
        owner,
        input.tagsById,
      );
      const pool = poolBreakdown.total;
      const product = computeHitTentacleProduct(hit.hits, hit.factor, pool);
      const productSynthetic = {
        ...hit.manifestation,
        valueScalar: product,
      };
      const hitLine =
        `${owner} channel=${hit.channelLabel} hits=${hit.hits}` +
        ` attacks=${hit.attacks} factor=${hit.factor}` +
        ` pool=${pool} (Unique=${poolBreakdown.unique}+TDU=${poolBreakdown.tdu}+Fixed=${poolBreakdown.fixed})` +
        ` product=${product}`;
      detailParts.push(hitLine);
      hitDetailParts.push(hitLine);
      emitTentacleProduct(
        owner,
        productSynthetic,
        hit.hits,
        hit.factor,
        pool,
        product,
        HIT_TENTACLE_SUBJECT_LABEL,
        "merge",
      );
    }

    if (detailParts.length > 0) {
      hitTentacleSteps.push({
        kind: "special",
        label: TENTACLE_TDU_POOL_SUBJECT_LABEL,
        detail: detailParts.join("; "),
      });
    }
    if (hitDetailParts.length > 0) {
      hitTentacleSteps.push({
        kind: "special",
        label: "Special.Hit = Tentacle Attack",
        detail: hitDetailParts.join("; "),
      });
    }
    if (poisonDetailParts.length > 0) {
      hitTentacleSteps.push({
        kind: "special",
        label: SPECIAL_TENTACLE_HIT_POISON,
        detail: poisonDetailParts.join("; "),
      });
    }
    hitTentacleSteps.push({
      kind: "special",
      label: TENTACLE_CRIT_RATE_LABEL,
      detail: formatTentacleCritDetail(tentacleCritRate),
    });
    hitTentacleSteps.push({
      kind: "special",
      label: TENTACLE_CRIT_DAMAGE_LABEL,
      detail: formatTentacleCritDetail(tentacleCritDamage),
    });
  }

  if (collectSteps) {
    steps.push(
      ...opSteps,
      ...aftereffectSteps,
      ...hitCountSteps,
      ...allTentacleAttackSteps,
      ...hitTentacleSteps,
    );
  }

  // Hop — Special.Active Damage to Bleed (tag 181): convert a fraction of the
  // finalized Active Damage family (no Tentacle) into Bleed Damage, then apply
  // the thin Bleed Trigger amplify once to the converted amount. Runs before
  // Birth Ritual (4e) because both consume the finalized Active Damage totals.
  const adToBleed = applyActiveDamageToBleedConversion({
    ownerValues: mergedOwnerValues,
    selfByOwner: adToBleedSelfByOwner,
    tagsById: input.tagsById,
  });
  if (collectSteps) steps.push(...adToBleed.steps);

  const bleedDamageTag =
    input.tagsById[ATTACKER_NON_ACTIVE_DAMAGE_BLEED_DAMAGE_TAG_ID];
  if (bleedDamageTag != null) {
    const convertedSynthetics: Manifestation[] = [];
    if (adToBleed.result.team.conversion !== 0) {
      convertedSynthetics.push(
        buildActiveDamageToBleedSynthetic(
          bleedDamageTag,
          "posse",
          adToBleed.result.team.conversion,
          "aoe",
        ),
      );
    }
    for (const [owner, scope] of adToBleed.result.selfByOwner) {
      if (scope.conversion === 0) continue;
      convertedSynthetics.push(
        buildActiveDamageToBleedSynthetic(
          bleedDamageTag,
          owner,
          scope.conversion,
          "self",
        ),
      );
    }

    if (convertedSynthetics.length > 0) {
      const adToBleedAmplifies = amplifyRows.filter((i) =>
        interactionTargetsTagName(i, bleedDamageTag.tagName),
      );

      if (adToBleedAmplifies.length > 0) {
        const finalized4g = buildFinalizedModifierSnapshots(
          mergedOwnerValues,
          input.tagsById,
          phase2Applied,
          {
            excludeTagIds: new Set([bleedDamageTag.id]),
            sourceName: "(finalized)",
          },
        );
        const thinApplied = [
          ...finalized4g.manifests,
          ...convertedSynthetics,
        ];
        const amplifyResult = runInteractionsForLeafContext({
          appliedManifestations: thinApplied,
          defaultInteractions: adToBleedAmplifies,
          tagsById: input.tagsById,
          awakenersById,
          leafContext: null,
          awakenerNamesById: input.awakenerNamesById,
          recordBaseSteps: false,
        collectSteps,
          applyUniqueScalingInvents: false,
          teamMaxHp: input.teamMaxHp,
          realmMasteryTotal: input.realmMasteryTotal,
          teamRealms: input.teamRealms,
          modifierResolution: {
            lockedOwnerValues: finalized4g.lockedOwnerValues,
            lockedKeys: finalized4g.lockedKeys,
          },
        });

        for (const synthetic of convertedSynthetics) {
          const owner = ownerKeyFor(synthetic);
          mergeOwnerValue(
            mergedOwnerValues,
            owner,
            bleedDamageTag,
            synthetic.tagId,
            getOwnerValue(amplifyResult.ownerValues, owner, synthetic.tagId),
          );
        }

        const amplifyTargetIds = collectAmplifyTargetIds(
          adToBleedAmplifies,
          input.tagsById,
        );
        for (const step of amplifyResult.steps) {
          if (step.kind !== "op") continue;
          if (!amplifyTargetIds.has(step.tagId)) continue;
          if (!collectSteps) continue;
          steps.push({
            ...step,
            subjectKey: AD_TO_BLEED_AMPLIFY_SUBJECT_KEY,
            subjectLabel: AD_TO_BLEED_AMPLIFY_SUBJECT_LABEL,
          });
        }
      } else {
        for (const synthetic of convertedSynthetics) {
          mergeOwnerValue(
            mergedOwnerValues,
            ownerKeyFor(synthetic),
            bleedDamageTag,
            synthetic.tagId,
            synthetic.valueScalar ?? 0,
          );
        }
      }
    }
  }

  const { steps: birthRitualSteps } = applyBirthRitualSacrificeConversion({
    ownerValues: mergedOwnerValues,
    selfByOwner: birthRitualSelfByOwner,
    tagsById: input.tagsById,
  });
  if (collectSteps) steps.push(...birthRitualSteps);

  const totalsByTagId = sumOwnerTotalsToTagMap(
    mergedOwnerValues,
    input.tagsById,
  );

  if (collectSteps) {
    for (const [tagId, total] of totalsByTagId) {
      const tag = input.tagsById[tagId];
      steps.push({
        kind: "total",
        tagId,
        tagName: tag?.tagName ?? `#${tagId}`,
        total,
        isAdditive: tag?.isAdditive !== false,
        isPercent: tag?.isPercent === true,
      });
    }
  }

  return { totalsByTagId, steps };
}

export function applyInteractionsForTeamData(
  teamData: TeamData,
  appliedManifestations: Manifestation[],
  teamMaxHp?: number | null,
  teamRealms?: TeamRealmResolution,
  hitCountByManifestationKey?: ReadonlyMap<string, number>,
  collectSteps: boolean = true,
): ApplyInteractionsResult {
  const awakenerNamesById = new Map<number, string>();
  for (const awakener of teamData.awakeners) {
    awakenerNamesById.set(
      awakener.id,
      awakener.name ?? `#${awakener.id}`,
    );
  }
  return applyInteractions({
    manifestations: teamData.manifestations,
    appliedManifestations,
    defaultInteractions: teamData.defaultInteractions,
    tagsById: teamData.tagsById,
    awakenersById: buildAwakenersById(teamData.awakeners),
    awakenerNamesById,
    teamMaxHp,
    realmMasteryTotal: sumTeamRealmMastery(teamData.awakeners),
    teamRealms,
    hitCountByManifestationKey,
    collectSteps,
  });
}
