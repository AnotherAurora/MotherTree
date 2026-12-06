import type { Awakener, Manifestation, RealmLookupRow } from "@/lib/team-data/types";
import { CHAOS_REALM_ID } from "@/lib/team-data/realm";
import {
  resolveTeamRealms,
  type TeamRealmResolution,
} from "@/lib/team-data/resolve-team-realms";
import { getTriggerCount } from "@/lib/path-carver/trigger-condition";

export type ManifestationApplyReason =
  | "realm"
  | "realm.mode"
  | "required_awakener"
  | "attacker.not_damage_dealer"
  | "trigger_condition"
  | "enemy_max_hp";

export type ManifestationApplyResult = {
  applied: boolean;
  reason: ManifestationApplyReason | null;
  /** Apply-times from Cause→When; null when ungated. */
  triggerTimes: number | null;
};

export type ManifestationApplyContext = {
  /** Resolved team realms (replace / family / combo / purity). */
  teamRealms: TeamRealmResolution;
  /** Effective realm ids after replacement (debug / legacy). */
  teamRealmIds: Set<number>;
  /** Chaos-lineage exclusive team (chaos and/or primordia only). */
  teamIsChaosOnly: boolean;
  teamAwakenerIds: Set<number>;
  /** Build-step anchors with isDamageDealer === true. */
  damageDealerAwakenerIds: Set<number>;
  /** When tag id → apply-times. Missing / unknown When → 0. */
  triggerCounts: ReadonlyMap<number, number>;
  /**
   * Combo RTM ids suppressed by prefer-effective dedupe
   * (same familyId + tagId as an effective combo row).
   */
  suppressedRealmComboIds: ReadonlySet<number>;
};

export function getTeamRealmIds(awakeners: Awakener[]): Set<number> {
  const realmIds = new Set<number>();
  for (const awakener of awakeners) {
    if (awakener.realmId != null) realmIds.add(awakener.realmId);
  }
  return realmIds;
}

/**
 * Prefer effective-realm combo RTMs; suppress replaced-base peers for the same
 * (familyId, tagId). When no effective peer exists, replaced-base combo stays.
 */
export function computeSuppressedRealmComboIds(
  manifestations: Iterable<Manifestation>,
  teamRealms: TeamRealmResolution,
): ReadonlySet<number> {
  if (teamRealms.chaosComboStacks <= 0) return new Set();

  type Candidate = {
    id: number;
    effective: boolean;
    familyId: number;
    tagId: number;
  };
  const candidates: Candidate[] = [];
  for (const m of manifestations) {
    if (m.sourceKind !== "realm") continue;
    if ((m.requiredRealmMode ?? "present") !== "combo") continue;
    const realmId = m.realmId;
    if (realmId == null) continue;
    if (!teamRealms.satisfiesRequiredRealm(realmId, "present")) continue;
    candidates.push({
      id: m.id,
      effective: teamRealms.effectiveRealmIds.has(realmId),
      familyId: teamRealms.familyIdOf(realmId),
      tagId: m.tagId,
    });
  }

  const byKey = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const key = `${c.familyId}:${c.tagId}`;
    const list = byKey.get(key);
    if (list) list.push(c);
    else byKey.set(key, [c]);
  }

  const suppressed = new Set<number>();
  for (const group of byKey.values()) {
    if (!group.some((c) => c.effective)) continue;
    for (const c of group) {
      if (!c.effective) suppressed.add(c.id);
    }
  }
  return suppressed;
}

export function createManifestationApplyContext(
  awakeners: Awakener[],
  damageDealerAwakenerIds: Iterable<number> = [],
  triggerCounts: ReadonlyMap<number, number> = new Map(),
  realms: Iterable<RealmLookupRow> = [],
  manifestations: Iterable<Manifestation> = [],
): ManifestationApplyContext {
  const teamRealms = resolveTeamRealms(
    awakeners.map((a) => a.realmId),
    realms,
  );
  return {
    teamRealms,
    teamRealmIds: teamRealms.effectiveRealmIds,
    teamIsChaosOnly: teamRealms.satisfiesRequiredRealm(
      CHAOS_REALM_ID,
      "exclusive",
    ),
    teamAwakenerIds: new Set(awakeners.map((a) => a.id)),
    damageDealerAwakenerIds: new Set(damageDealerAwakenerIds),
    triggerCounts,
    suppressedRealmComboIds: computeSuppressedRealmComboIds(
      manifestations,
      teamRealms,
    ),
  };
}

export function realmRequirementMet(
  requiredId: number,
  ctx: ManifestationApplyContext,
): boolean {
  if (requiredId === CHAOS_REALM_ID) {
    return ctx.teamRealms.satisfiesRequiredRealm(requiredId, "exclusive");
  }
  return ctx.teamRealms.satisfiesRequiredRealm(requiredId, "present");
}

function realmAndRequiredAwakenerPass(
  m: Manifestation,
  ctx: ManifestationApplyContext,
): ManifestationApplyResult {
  if (
    m.requiredAwakenerId != null &&
    !ctx.teamAwakenerIds.has(m.requiredAwakenerId)
  ) {
    return { applied: false, reason: "required_awakener", triggerTimes: null };
  }

  const requiredRealmIds = [m.requiredRealmId, m.requiredRealmId2].filter(
    (realmId): realmId is number => realmId != null,
  );

  if (requiredRealmIds.length === 0) {
    return { applied: true, reason: null, triggerTimes: null };
  }

  // Covenant required_realm1/required_realm2 use AND: every non-null realm must match.
  // Note: chaos + another realm (e.g. chaos + ultra) can never both be satisfied —
  // chaos exclusive means no other families on the team, so such rows always stay unapplied.
  const realmsOk = requiredRealmIds.every((requiredId) =>
    realmRequirementMet(requiredId, ctx),
  );
  if (!realmsOk) {
    return { applied: false, reason: "realm", triggerTimes: null };
  }

  return { applied: true, reason: null, triggerTimes: null };
}

/**
 * RTM apply: present/exclusive require realm_id ∈ effectiveRealmIds.
 * Combo: family present (replacer counts) + chaosComboStacks > 0, with
 * prefer-effective dedupe via suppressedRealmComboIds.
 */
function realmTagManifestationPass(
  m: Manifestation,
  ctx: ManifestationApplyContext,
): ManifestationApplyResult {
  const realmId = m.realmId;
  if (realmId == null) {
    return { applied: false, reason: "realm", triggerTimes: null };
  }

  const mode = m.requiredRealmMode ?? "present";

  if (mode === "combo") {
    if (!ctx.teamRealms.satisfiesRequiredRealm(realmId, "present")) {
      return { applied: false, reason: "realm", triggerTimes: null };
    }
    if (ctx.teamRealms.chaosComboStacks <= 0) {
      return { applied: false, reason: "realm.mode", triggerTimes: null };
    }
    if (ctx.suppressedRealmComboIds.has(m.id)) {
      return { applied: false, reason: "realm.mode", triggerTimes: null };
    }
    return { applied: true, reason: null, triggerTimes: null };
  }

  if (!ctx.teamRealms.effectiveRealmIds.has(realmId)) {
    return { applied: false, reason: "realm", triggerTimes: null };
  }

  if (mode === "present") {
    return { applied: true, reason: null, triggerTimes: null };
  }
  // exclusive
  if (!ctx.teamRealms.isPure(realmId)) {
    return { applied: false, reason: "realm.mode", triggerTimes: null };
  }
  return { applied: true, reason: null, triggerTimes: null };
}

function isAttackerTag(tagName: string): boolean {
  return tagName.startsWith("Attacker.");
}

/**
 * Layer A — which manifestations enter team tag totals.
 * Posse skips target_type and damage-dealer gates (realm / required_awakener only).
 * Realm RTM: effective + mode + trigger only (Attacker.* always applies when mode OK).
 * Attacker.* (any target_type) on non-realm requires the owner awakener to be a damage dealer.
 * Base-stat transfer synthetics always apply.
 * Non-null trigger_condition also requires Cause→When count > 0.
 */
export function evaluateManifestationApply(
  m: Manifestation,
  ctx: ManifestationApplyContext,
): ManifestationApplyResult {
  // enemy_max_hp rows are %-of-enemy-max-HP references kept for the Search page
  // only; they never enter team totals or interactions.
  if (m.dependencyStat === "enemy_max_hp") {
    return { applied: false, reason: "enemy_max_hp", triggerTimes: null };
  }

  if (m.isBaseStatTransfer) {
    return { applied: true, reason: null, triggerTimes: null };
  }

  if (m.sourceKind === "realm") {
    const realmPass = realmTagManifestationPass(m, ctx);
    if (!realmPass.applied) return realmPass;

    const triggerTimes = getTriggerCount(m, ctx.triggerCounts);
    if (triggerTimes != null && triggerTimes <= 0) {
      return { applied: false, reason: "trigger_condition", triggerTimes: 0 };
    }

    return { applied: true, reason: null, triggerTimes };
  }

  const base = realmAndRequiredAwakenerPass(m, ctx);
  if (!base.applied) return base;

  // Posse and relic: skip target_type and damage-dealer gates.
  if (
    m.sourceKind !== "posse" &&
    m.sourceKind !== "relic" &&
    isAttackerTag(m.tagName)
  ) {
    const ownerId = m.awakenerId;
    if (
      ownerId == null ||
      !ctx.damageDealerAwakenerIds.has(ownerId)
    ) {
      return {
        applied: false,
        reason: "attacker.not_damage_dealer",
        triggerTimes: null,
      };
    }
  }

  const triggerTimes = getTriggerCount(m, ctx.triggerCounts);
  if (triggerTimes != null && triggerTimes <= 0) {
    return { applied: false, reason: "trigger_condition", triggerTimes: 0 };
  }

  return {
    applied: true,
    reason: null,
    triggerTimes,
  };
}

export function isManifestationApplied(
  m: Manifestation,
  ctx: ManifestationApplyContext,
): boolean {
  return evaluateManifestationApply(m, ctx).applied;
}
