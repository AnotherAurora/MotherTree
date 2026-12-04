/** Realm Mastery added by Pure Realm in supported realm modes. */
export const PURE_REALM_MASTERY_BONUS = 250;

export const PURE_REALM_MASTERY_BONUS_NOTE = `${PURE_REALM_MASTERY_BONUS} Realm Mastery was added.`;

/** Bonus applies only when the mode supports it and the realm is pure. */
export function resolvePureRealmMasteryBonus(
  isPure: boolean,
  applies: boolean,
): number {
  return isPure && applies ? PURE_REALM_MASTERY_BONUS : 0;
}
