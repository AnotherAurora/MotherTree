import {
  computeBaseTentacleDamage,
  type BaseTentacleDamageBreakdown,
  type BaseTentacleMode,
} from "@/lib/path-carver/base-tentacle-damage";
import { ceilRealmMastery } from "@/lib/path-carver/effective-value-scalar";
import { TEAM_SLOT_COUNT } from "@/lib/path-carver/keyflare-harmony";
import {
  resolvePureRealmMasteryBonus,
} from "@/lib/path-carver/pure-realm-mastery-bonus";
import { DEFAULT_ACCOUNT_LEVEL } from "@/lib/path-carver/team-max-hp";

/** RTM 28 — Support.Multiply Tentacle Damage (flat). */
export const RTM_BASE_RED_TENTACLE_DAMAGE_ID = 28;
export const RTM_BASE_RED_TENTACLE_DAMAGE_SCALAR = 1.25;

/** RTM 26 — Defender.Shield × team Max HP. */
export const RTM_BASE_WHITE_TENTACLE_SHIELD_ID = 26;
export const RTM_BASE_WHITE_TENTACLE_SHIELD_RATE = 0.08;

/** RTM 42 — Defender.Shield from Realm Mastery. */
export const RTM_WHITE_TENTACLE_SHIELD_FROM_RM_ID = 42;
export const RTM_WHITE_TENTACLE_SHIELD_FROM_RM_RATE = 0.0001;

/** RTM 29 — Special.Hit = Tentacle Attack (flat). */
export const RTM_BASE_RED_TENTACLE_ATTACK_ID = 29;
export const RTM_BASE_RED_TENTACLE_ATTACK_SCALAR = 0.5;

/** RTM 43 — Special.Hit from Realm Mastery. */
export const RTM_RED_TENTACLE_ATTACK_FROM_RM_ID = 43;
export const RTM_RED_TENTACLE_ATTACK_FROM_RM_RATE = 0.0002;

/** RTM 34 — Benthos Support.Multiply Tentacle Damage (flat, same scalar as 28). */
export const RTM_BENTHOS_BASE_RED_TENTACLE_DAMAGE_ID = 34;

/** RTM 44 — Benthos Support.Multiply Tentacle Damage × Realm Mastery. */
export const RTM_BENTHOS_RED_TENTACLE_DAMAGE_FROM_RM_ID = 44;
export const RTM_BENTHOS_RED_TENTACLE_DAMAGE_FROM_RM_RATE = 0.00025;

/** RTM 32 — Benthos Defender.Shield × team Max HP. */
export const RTM_BENTHOS_BASE_WHITE_TENTACLE_SHIELD_ID = 32;
export const RTM_BENTHOS_BASE_WHITE_TENTACLE_SHIELD_RATE = 0.25;

/** RTM 45 — Benthos Defender.Shield from Realm Mastery. */
export const RTM_BENTHOS_WHITE_TENTACLE_SHIELD_FROM_RM_ID = 45;
export const RTM_BENTHOS_WHITE_TENTACLE_SHIELD_FROM_RM_RATE = 0.00025;

/** RTM 36 — Benthos Special.Hit = Tentacle Attack (flat). */
export const RTM_BENTHOS_BASE_RED_TENTACLE_ATTACK_ID = 36;
export const RTM_BENTHOS_BASE_RED_TENTACLE_ATTACK_SCALAR = 1;

/** Soulforge points per ATK slot (UI dropdown 0–10). */
export const SOULFORGE_MIN = 0;
export const SOULFORGE_MAX = 10;

/** Each Soulforge point adds this fraction to paired ATK. */
export const SOULFORGE_ATK_PER_POINT = 0.03;

export type AequorRealmMode = BaseTentacleMode;

export type AequorAtkSlot = {
  atk: number;
  soulforge: number;
};

export type ComputeAequorRealmCalculatorInput = {
  mode?: AequorRealmMode;
  teamMaxHp: number;
  atkSlots: readonly AequorAtkSlot[];
  damageAmpTotal: number;
  realmMastery: number;
  accountLevel: number;
  primordiaChaos: boolean;
  pureRealm: boolean;
  chaosAwakeners: number;
};

export type AequorRealmCalculatorResult = {
  mode: AequorRealmMode;
  chaosComboStacks: number;
  isPure: boolean;
  /** Flat Realm Mastery added by Pure Realm (Benthos only). */
  realmMasteryBonus: number;
  effectiveAtks: number[];
  tentacle: BaseTentacleDamageBreakdown;
  baseRedTentacleDamage: number;
  redTentacleDamageFromRm: number;
  /** RTM 44 multiplier fraction (benthos); 0 in aequor. */
  redTentacleDamageFromRmMultiplier: number;
  totalRedTentacleDamage: number;
  baseWhiteTentacleShield: number;
  whiteTentacleShieldFromRm: number;
  totalWhiteTentacleShield: number;
  baseRedTentacleAttack: number;
  redTentacleAttackFromRm: number;
  totalRedTentacleAttack: number;
};

/**
 * Per-slot ATK after Soulforge: ceil(atk × (1 + soulforge × 0.03)).
 */
export function applySoulforgeAtk(atk: number, soulforge: number): number {
  const sf = Math.min(
    SOULFORGE_MAX,
    Math.max(SOULFORGE_MIN, Math.floor(soulforge)),
  );
  const base = Number.isFinite(atk) && atk > 0 ? atk : 0;
  return Math.ceil(base * (1 + sf * SOULFORGE_ATK_PER_POINT));
}

export function resolveAequorRealmFlags(input: {
  primordiaChaos: boolean;
  pureRealm: boolean;
  chaosAwakeners: number;
}): { chaosComboStacks: number; isPure: boolean } {
  if (input.primordiaChaos) {
    return { chaosComboStacks: 0, isPure: false };
  }
  const chaos = Math.min(3, Math.max(0, Math.floor(input.chaosAwakeners)));
  return { chaosComboStacks: chaos, isPure: input.pureRealm };
}

/** RTM 26 */
export function computeBaseWhiteTentacleShield(teamMaxHp: number): number {
  return Math.ceil(RTM_BASE_WHITE_TENTACLE_SHIELD_RATE * Math.max(0, teamMaxHp));
}

/** RTM 32 */
export function computeBenthosBaseWhiteTentacleShield(
  teamMaxHp: number,
): number {
  return Math.ceil(
    RTM_BENTHOS_BASE_WHITE_TENTACLE_SHIELD_RATE * Math.max(0, teamMaxHp),
  );
}

/** RTM 42 — RM input is ceiled first (e.g. 8.1 → 9). */
export function computeWhiteTentacleShieldFromRm(
  teamMaxHp: number,
  realmMastery: number,
  isPure: boolean,
): number {
  const rateMult = isPure ? 2 : 1;
  const hp = Math.max(0, teamMaxHp);
  const rm = Math.max(0, ceilRealmMastery(realmMastery));
  return Math.ceil(hp * (RTM_WHITE_TENTACLE_SHIELD_FROM_RM_RATE * rm * rateMult));
}

/** RTM 45 — RM input is ceiled first (e.g. 8.1 → 9). */
export function computeBenthosWhiteTentacleShieldFromRm(
  teamMaxHp: number,
  realmMastery: number,
  isPure: boolean,
): number {
  const rateMult = isPure ? 2 : 1;
  const hp = Math.max(0, teamMaxHp);
  const rm = Math.max(0, ceilRealmMastery(realmMastery));
  return Math.ceil(
    hp * (RTM_BENTHOS_WHITE_TENTACLE_SHIELD_FROM_RM_RATE * rm * rateMult),
  );
}

/**
 * RTM 43 — tag Special.Hit = Tentacle Attack is percent:
 * ceil(product × 100) / 100 (same as scaleRealmValueScalar).
 * RM input is ceiled first (e.g. 8.1 → 9).
 */
export function computeRedTentacleAttackFromRm(
  realmMastery: number,
  isPure: boolean,
): number {
  const scalarMult = isPure ? 2 : 1;
  const rm = Math.max(0, ceilRealmMastery(realmMastery));
  const product = RTM_RED_TENTACLE_ATTACK_FROM_RM_RATE * scalarMult * rm;
  return Math.ceil(product * 100) / 100;
}

/**
 * RTM 44 multiplier — Support.Multiply Tentacle Damage is percent:
 * ceil(rate × pureMult × ceil(RM) × 100) / 100.
 */
export function computeBenthosRedTentacleDamageFromRmMultiplier(
  realmMastery: number,
  isPure: boolean,
): number {
  const scalarMult = isPure ? 2 : 1;
  const rm = Math.max(0, ceilRealmMastery(realmMastery));
  const product =
    RTM_BENTHOS_RED_TENTACLE_DAMAGE_FROM_RM_RATE * scalarMult * rm;
  return Math.ceil(product * 100) / 100;
}

/** RTM 44 applied: ceil(multiplier × Base Tentacle Damage). */
export function computeBenthosRedTentacleDamageFromRm(
  baseTentacleDamage: number,
  realmMastery: number,
  isPure: boolean,
): number {
  const multiplier = computeBenthosRedTentacleDamageFromRmMultiplier(
    realmMastery,
    isPure,
  );
  return Math.ceil(multiplier * Math.max(0, baseTentacleDamage));
}

/** RTM 28 / 34 applied: ceil(1.25 × Base Tentacle Damage). */
export function computeBaseRedTentacleDamage(
  baseTentacleDamage: number,
): number {
  return Math.ceil(
    RTM_BASE_RED_TENTACLE_DAMAGE_SCALAR * Math.max(0, baseTentacleDamage),
  );
}

/**
 * Public Aequor / Benthos Aequor Realm calculator.
 * Aequor: Base Tentacle + RTM 28/26/42/29/43.
 * Benthos: Base Tentacle + RTM 34/44/32/45/36.
 */
export function computeAequorRealmCalculator(
  input: ComputeAequorRealmCalculatorInput,
): AequorRealmCalculatorResult {
  const mode: AequorRealmMode = input.mode === "benthos" ? "benthos" : "aequor";
  const { chaosComboStacks, isPure } = resolveAequorRealmFlags(input);
  const realmMasteryBonus = resolvePureRealmMasteryBonus(
    isPure,
    mode === "benthos",
  );
  const effectiveRealmMastery = input.realmMastery + realmMasteryBonus;

  const slots = input.atkSlots.slice(0, TEAM_SLOT_COUNT);
  while (slots.length < TEAM_SLOT_COUNT) {
    slots.push({ atk: 0, soulforge: 0 });
  }

  const effectiveAtks = slots.map((s) =>
    applySoulforgeAtk(s.atk, s.soulforge),
  );

  const accountLevel =
    Number.isFinite(input.accountLevel) && input.accountLevel >= 1
      ? input.accountLevel
      : DEFAULT_ACCOUNT_LEVEL;

  const tentacle = computeBaseTentacleDamage({
    mode,
    awakeners: effectiveAtks.map((atk) => ({ atk })),
    teamMaxHp: Math.max(0, input.teamMaxHp),
    chaosComboStacks,
    damageAmpTotal: Math.max(0, input.damageAmpTotal),
    accountLevel,
    atkPer: 0,
  });

  const baseRedTentacleDamage = computeBaseRedTentacleDamage(
    tentacle.valueScalar,
  );

  if (mode === "benthos") {
    const redTentacleDamageFromRmMultiplier =
      computeBenthosRedTentacleDamageFromRmMultiplier(
        effectiveRealmMastery,
        isPure,
      );
    const redTentacleDamageFromRm = computeBenthosRedTentacleDamageFromRm(
      tentacle.valueScalar,
      effectiveRealmMastery,
      isPure,
    );
    const baseWhiteTentacleShield = computeBenthosBaseWhiteTentacleShield(
      input.teamMaxHp,
    );
    const whiteTentacleShieldFromRm = computeBenthosWhiteTentacleShieldFromRm(
      input.teamMaxHp,
      effectiveRealmMastery,
      isPure,
    );
    const baseRedTentacleAttack = RTM_BENTHOS_BASE_RED_TENTACLE_ATTACK_SCALAR;

    return {
      mode,
      chaosComboStacks,
      isPure,
      realmMasteryBonus,
      effectiveAtks,
      tentacle,
      baseRedTentacleDamage,
      redTentacleDamageFromRm,
      redTentacleDamageFromRmMultiplier,
      totalRedTentacleDamage: baseRedTentacleDamage + redTentacleDamageFromRm,
      baseWhiteTentacleShield,
      whiteTentacleShieldFromRm,
      totalWhiteTentacleShield:
        baseWhiteTentacleShield + whiteTentacleShieldFromRm,
      baseRedTentacleAttack,
      redTentacleAttackFromRm: 0,
      totalRedTentacleAttack: baseRedTentacleAttack,
    };
  }

  const baseWhiteTentacleShield = computeBaseWhiteTentacleShield(
    input.teamMaxHp,
  );
  const whiteTentacleShieldFromRm = computeWhiteTentacleShieldFromRm(
    input.teamMaxHp,
    input.realmMastery,
    isPure,
  );
  const baseRedTentacleAttack = RTM_BASE_RED_TENTACLE_ATTACK_SCALAR;
  const redTentacleAttackFromRm = computeRedTentacleAttackFromRm(
    input.realmMastery,
    isPure,
  );

  return {
    mode,
    chaosComboStacks,
    isPure,
    realmMasteryBonus,
    effectiveAtks,
    tentacle,
    baseRedTentacleDamage,
    redTentacleDamageFromRm: 0,
    redTentacleDamageFromRmMultiplier: 0,
    totalRedTentacleDamage: baseRedTentacleDamage,
    baseWhiteTentacleShield,
    whiteTentacleShieldFromRm,
    totalWhiteTentacleShield:
      baseWhiteTentacleShield + whiteTentacleShieldFromRm,
    baseRedTentacleAttack,
    redTentacleAttackFromRm,
    totalRedTentacleAttack: baseRedTentacleAttack + redTentacleAttackFromRm,
  };
}
