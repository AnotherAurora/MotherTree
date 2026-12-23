/**
 * Phase 3a.3 — instance_count × effective copies via copy_provider_group members.
 * hitCount applies after Layer B (per-hit interactions).
 * Run: npx tsx scripts/smoke-instances-copies.ts
 */
import { aggregateTagScalarsById } from "../src/lib/path-carver/aggregate-tag-scalars";
import { applyInteractions } from "../src/lib/path-carver/apply-interactions";
import {
  buildHitCountByManifestationKey,
  buildLayerAProviderPool,
  effectiveCopiesForManifestation,
  hitCountForManifestation,
  layerAContribution,
  manifestationHitCountKey,
} from "../src/lib/path-carver/copy-instances";
import { buildAwakenersById } from "../src/lib/path-carver/effective-value-scalar";
import { createManifestationApplyContext } from "../src/lib/path-carver/manifestation-apply";
import type {
  Awakener,
  DefaultInteraction,
  Manifestation,
  Tag,
} from "../src/lib/team-data/types";

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`  ok — ${msg}`);
}

function makeAwakener(partial: Partial<Awakener> & { id: number }): Awakener {
  return {
    name: partial.name ?? `A${partial.id}`,
    realm: partial.realm ?? "chaos",
    realmId: partial.realmId ?? 1,
    con: partial.con ?? null,
    atk: partial.atk ?? null,
    def: partial.def ?? null,
    keyflareRegen: partial.keyflareRegen ?? null,
    damageAmp: partial.damageAmp ?? null,
    critRate: partial.critRate ?? null,
    critDmg: partial.critDmg ?? null,
    realmMastery: partial.realmMastery ?? null,
    baseAliemus: partial.baseAliemus ?? null,
    aliemusRegen: partial.aliemusRegen ?? null,
    sigilYield: partial.sigilYield ?? null,
    deathResist: partial.deathResist ?? null,
    enlightenment: partial.enlightenment ?? 3,
    ...partial,
  };
}

function makeTag(
  id: number,
  tagName: string,
  opts: { isPercent?: boolean; isAdditive?: boolean; layer?: Tag["layer"] } = {},
): Tag {
  return {
    id,
    tagName,
    layer: opts.layer === undefined ? null : opts.layer,
    isPercent: opts.isPercent ?? false,
    isAdditive: opts.isAdditive ?? true,
  };
}

function makeManifestation(
  partial: Partial<Manifestation> & {
    id: number;
    tagId: number;
    tagName: string;
  },
): Manifestation {
  return {
    sourceKind: partial.sourceKind ?? "awakener",
    awakenerId: partial.awakenerId ?? 1,
    slotIndex: partial.slotIndex ?? 0,
    sourceName: partial.sourceName ?? "Test",
    valueScalar: partial.valueScalar ?? 0,
    instanceCount: 1,
    baseCopies: 1,
    copyProviderGroupId: null,
    copyProviderGroupName: null,
    copyProviderTagIds: [],
    dependencyStat: null,
    sourceType: partial.sourceType ?? "command card",
    targetType: partial.targetType ?? "aoe",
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
    isCreatedBase: false,
    triggerCondition: null,
    realmId: null,
    requiredRealmMode: null,
    dependencyRate: null,
    dependencyRateStat: null,
    pureBonusTarget: null,
    ...partial,
  };
}

function makeInteraction(
  partial: Partial<DefaultInteraction> & {
    id: number;
    modifierTagId: number;
    modifierTagName: string;
    targetTagId: number;
    targetTagName: string;
  },
): DefaultInteraction {
  return {
    mathOperation: partial.mathOperation ?? "add_scaled",
    defaultFactor: partial.defaultFactor ?? 1,
    buffTargetTypeRestriction: null,
    createsBase: partial.createsBase ?? false,
    amplifiesSubject: partial.amplifiesSubject ?? true,
    ...partial,
  };
}

function main(): void {
  console.log("smoke-instances-copies");

  const damageTag = makeTag(1, "Attacker.Active Damage");
  const providerTag = makeTag(56, "Support.Create.Command Card");
  const tagsById: Record<number, Tag> = {
    [damageTag.id]: damageTag,
    [providerTag.id]: providerTag,
  };

  const awakener = makeAwakener({ id: 1 });
  const awakenersById = buildAwakenersById([awakener]);

  // Provider pool tag contributes 1 (instance 1, copies 1).
  const providerM = makeManifestation({
    id: 10,
    tagId: providerTag.id,
    tagName: providerTag.tagName,
    valueScalar: 1,
    instanceCount: 1,
    baseCopies: 1,
  });

  // Damage ATM: scalar 10, instances 3, base copies 2, group → provider tag.
  const damageM = makeManifestation({
    id: 20,
    tagId: damageTag.id,
    tagName: damageTag.tagName,
    valueScalar: 10,
    instanceCount: 3,
    baseCopies: 2,
    copyProviderGroupId: 1,
    copyProviderGroupName: "Command Card Creates",
    copyProviderTagIds: [providerTag.id],
  });

  const applied = [providerM, damageM];
  const pool = buildLayerAProviderPool(applied, awakenersById, tagsById);
  assert(pool.get(providerTag.id) === 1, "provider poolContrib = 1");
  assert(
    effectiveCopiesForManifestation(damageM, pool) === 3,
    "effectiveCopies = 2 + floor(1) = 3",
  );
  assert(
    hitCountForManifestation(damageM, pool) === 9,
    "hitCount = 3 × 3 = 9",
  );
  assert(
    layerAContribution(damageM, awakenersById, tagsById, pool) === 90,
    "Layer A contribution 10 × hitCount 9 = 90",
  );

  const hitMap = buildHitCountByManifestationKey(applied, pool);
  assert(
    hitMap.get(manifestationHitCountKey(damageM)) === 9,
    "hitCount map damage = 9",
  );
  assert(
    hitMap.get(manifestationHitCountKey(providerM)) === 1,
    "hitCount map provider = 1",
  );
  assert(
    damageM.valueScalar === 10,
    "single-hit base stays 10 (no pre-scale before Layer B)",
  );

  // Same numeric id across sourceKind must not collide (ATM vs realm/wheel).
  {
    const atm = makeManifestation({
      id: 1,
      tagId: damageTag.id,
      tagName: damageTag.tagName,
      valueScalar: 1.5,
      instanceCount: 3,
      baseCopies: 1,
      sourceKind: "awakener",
    });
    const realm = makeManifestation({
      id: 1,
      tagId: providerTag.id,
      tagName: providerTag.tagName,
      valueScalar: 1,
      instanceCount: 1,
      baseCopies: 1,
      sourceKind: "realm",
      awakenerId: null,
    });
    const collidePool = buildLayerAProviderPool(
      [atm, realm],
      awakenersById,
      tagsById,
    );
    const collideMap = buildHitCountByManifestationKey(
      [atm, realm],
      collidePool,
    );
    assert(
      collideMap.get(manifestationHitCountKey(atm)) === 3,
      "composite key: ATM id 1 keeps hitCount 3",
    );
    assert(
      collideMap.get(manifestationHitCountKey(realm)) === 1,
      "composite key: realm id 1 stays hitCount 1",
    );
  }
  const applyContext = createManifestationApplyContext(
    [awakener],
    [awakener.id],
    new Map(),
  );
  const totals = aggregateTagScalarsById(
    applied,
    applyContext,
    [awakener],
    tagsById,
  );
  assert(totals.get(damageTag.id) === 90, "aggregate Layer A damage total = 90");
  assert(totals.get(providerTag.id) === 1, "aggregate provider total = 1");

  // Identity path: no group, 1×1 → hitCount 1.
  const plain = makeManifestation({
    id: 30,
    tagId: damageTag.id,
    tagName: damageTag.tagName,
    valueScalar: 5,
  });
  const plainPool = buildLayerAProviderPool([plain], awakenersById, tagsById);
  assert(
    hitCountForManifestation(plain, plainPool) === 1,
    "identity hitCount = 1",
  );

  // Layer B: single-hit base 10, hitCount 3, add_scaled +5 → 3×(10+5)=45 (not 35).
  console.log("\nadd_scaled after Layer B × hitCount");
  {
    const strUp = makeTag(30, "Support.STR Up");
    const active = makeTag(42, "Attacker.Active Damage");
    const layerBTags: Record<number, Tag> = {
      [strUp.id]: strUp,
      [active.id]: active,
    };
    const subject = makeManifestation({
      id: 100,
      tagId: active.id,
      tagName: active.tagName,
      valueScalar: 10,
      instanceCount: 3,
      baseCopies: 1,
    });
    const modifier = makeManifestation({
      id: 101,
      tagId: strUp.id,
      tagName: strUp.tagName,
      valueScalar: 5,
    });
    const manifests = [subject, modifier];
    const layerBPool = buildLayerAProviderPool(
      manifests,
      awakenersById,
      layerBTags,
    );
    const hitCountByKey = buildHitCountByManifestationKey(
      manifests,
      layerBPool,
    );
    assert(
      hitCountByKey.get(manifestationHitCountKey(subject)) === 3,
      "add_scaled case hitCount = 3",
    );
    assert(
      subject.valueScalar === 10,
      "add_scaled case: no pre-scale before amplify",
    );

    const result = applyInteractions({
      manifestations: manifests,
      appliedManifestations: manifests,
      defaultInteractions: [
        makeInteraction({
          id: 1,
          modifierTagId: strUp.id,
          modifierTagName: strUp.tagName,
          targetTagId: active.id,
          targetTagName: active.tagName,
          mathOperation: "add_scaled",
          defaultFactor: 1,
          amplifiesSubject: true,
          createsBase: false,
        }),
      ],
      tagsById: layerBTags,
      awakenersById,
      hitCountByManifestationKey: hitCountByKey,
    });
    assert(
      (result.totalsByTagId.get(active.id) ?? 0) === 45,
      `add_scaled 10+5 × hitCount 3 → 45 (got ${result.totalsByTagId.get(active.id)})`,
    );
    // Pre-scale bug would yield 3×10+5 = 35.
    assert(
      (result.totalsByTagId.get(active.id) ?? 0) !== 35,
      "not the pre-scale-before-amplify result 35",
    );
    const hitStep = result.steps.find(
      (s) => s.kind === "hitCount" && s.tagId === active.id,
    );
    assert(hitStep != null && hitStep.kind === "hitCount", "hitCount debug step present");
    if (hitStep?.kind === "hitCount") {
      assert(hitStep.finishedOnce === 15, "hitCount step finishedOnce = 15");
      assert(hitStep.hitCount === 3, "hitCount step hitCount = 3");
      assert(hitStep.after === 45, "hitCount step after = 45");
    }
  }

  console.log("\nCopied modifier propagates finalized hitCount");
  {
    const strUp = makeTag(30, "Support.STR Up");
    const active = makeTag(42, "Attacker.Active Damage");
    const copyProvider = makeTag(57, "Support.Copy.Provider");
    const copyTags: Record<number, Tag> = {
      [strUp.id]: strUp,
      [active.id]: active,
      [copyProvider.id]: copyProvider,
    };
    const provider = makeManifestation({
      id: 110,
      tagId: copyProvider.id,
      tagName: copyProvider.tagName,
      valueScalar: 2,
      sourceKind: "relic",
      awakenerId: null,
    });
    const subject = makeManifestation({
      id: 111,
      tagId: active.id,
      tagName: active.tagName,
      valueScalar: 10,
    });
    const modifier = makeManifestation({
      id: 112,
      tagId: strUp.id,
      tagName: strUp.tagName,
      valueScalar: 5,
      copyProviderGroupId: 1,
      copyProviderGroupName: "Copied STR Up",
      copyProviderTagIds: [copyProvider.id],
    });
    const manifests = [provider, subject, modifier];
    const pool = buildLayerAProviderPool(manifests, awakenersById, copyTags);
    const hitMap = buildHitCountByManifestationKey(manifests, pool);
    assert(
      hitMap.get(manifestationHitCountKey(modifier)) === 3,
      "copied modifier hitCount = 1 + floor(2) = 3",
    );
    const result = applyInteractions({
      manifestations: manifests,
      appliedManifestations: manifests,
      defaultInteractions: [
        makeInteraction({
          id: 1,
          modifierTagId: strUp.id,
          modifierTagName: strUp.tagName,
          targetTagId: active.id,
          targetTagName: active.tagName,
          mathOperation: "add_scaled",
          defaultFactor: 1,
        }),
      ],
      tagsById: copyTags,
      awakenersById,
      hitCountByManifestationKey: hitMap,
    });
    assert(
      (result.totalsByTagId.get(active.id) ?? 0) === 25,
      `copied add_scaled: 10 + 5×3 = 25 (got ${result.totalsByTagId.get(active.id)})`,
    );
    assert(
      (result.totalsByTagId.get(strUp.id) ?? 0) === 15,
      `copied modifier total = 15 (got ${result.totalsByTagId.get(strUp.id)})`,
    );
    assert(
      (result.totalsByTagId.get(active.id) ?? 0) !== 15,
      "copied modifier not single-hit 10 + 5 = 15",
    );
  }

  console.log("\nChain/timing: copied modifier uses finalized post-interaction total");
  {
    const providerTag = makeTag(104, "Support.Take Effect Again");
    const poisonSource = makeTag(3, "Attacker.Poison", {
      layer: "pre_add",
    });
    const poisonTrigger = makeTag(44, "Attacker.Poison Trigger", {
      layer: "post_add",
      isPercent: true,
    });
    const increaseGain = makeTag(
      45,
      "Support.Increase Gain.Poison Trigger",
      { layer: "post_add", isPercent: true },
    );
    const poisonDamage = makeTag(
      157,
      "Attacker.Non-Active Damage.Poison Damage",
    );
    const chainTags: Record<number, Tag> = {
      [providerTag.id]: providerTag,
      [poisonSource.id]: poisonSource,
      [poisonTrigger.id]: poisonTrigger,
      [increaseGain.id]: increaseGain,
      [poisonDamage.id]: poisonDamage,
    };
    const provider = makeManifestation({
      id: 201,
      tagId: providerTag.id,
      tagName: providerTag.tagName,
      valueScalar: 2,
      sourceKind: "relic",
      awakenerId: null,
    });
    const poisonSourceRow = makeManifestation({
      id: 202,
      tagId: poisonSource.id,
      tagName: poisonSource.tagName,
      valueScalar: 10,
    });
    const increaseGainRow = makeManifestation({
      id: 203,
      tagId: increaseGain.id,
      tagName: increaseGain.tagName,
      valueScalar: 0.25,
    });
    const copiedTriggerRow = makeManifestation({
      id: 204,
      tagId: poisonTrigger.id,
      tagName: poisonTrigger.tagName,
      valueScalar: 0.8,
      copyProviderGroupId: 2,
      copyProviderGroupName: "Xu Poison Trigger",
      copyProviderTagIds: [providerTag.id],
    });
    const uncopiedTriggerRow = makeManifestation({
      id: 205,
      tagId: poisonTrigger.id,
      tagName: poisonTrigger.tagName,
      valueScalar: 2,
    });
    const manifests = [
      provider,
      poisonSourceRow,
      increaseGainRow,
      copiedTriggerRow,
      uncopiedTriggerRow,
    ];
    const pool = buildLayerAProviderPool(manifests, awakenersById, chainTags);
    const hitMap = buildHitCountByManifestationKey(manifests, pool);
    assert(
      hitMap.get(manifestationHitCountKey(copiedTriggerRow)) === 3,
      "copied Poison Trigger hitCount = 3",
    );
    const result = applyInteractions({
      manifestations: manifests,
      appliedManifestations: manifests,
      defaultInteractions: [
        makeInteraction({
          id: 1,
          modifierTagId: increaseGain.id,
          modifierTagName: increaseGain.tagName,
          targetTagId: poisonTrigger.id,
          targetTagName: poisonTrigger.tagName,
          mathOperation: "multiply_one_plus",
          defaultFactor: 1,
        }),
        makeInteraction({
          id: 2,
          modifierTagId: poisonSource.id,
          modifierTagName: poisonSource.tagName,
          targetTagId: poisonDamage.id,
          targetTagName: poisonDamage.tagName,
          mathOperation: "add_scaled",
          defaultFactor: 1,
          createsBase: true,
          amplifiesSubject: false,
        }),
        makeInteraction({
          id: 3,
          modifierTagId: poisonTrigger.id,
          modifierTagName: poisonTrigger.tagName,
          targetTagId: poisonDamage.id,
          targetTagName: poisonDamage.tagName,
          mathOperation: "multiply_one_plus",
          defaultFactor: 1,
        }),
      ],
      tagsById: chainTags,
      awakenersById,
      hitCountByManifestationKey: hitMap,
    });
    assert(
      (result.totalsByTagId.get(poisonTrigger.id) ?? 0) === 6.5,
      `finalized tag 44 = 1.25×3 + 2.75 = 6.5 (got ${result.totalsByTagId.get(poisonTrigger.id)})`,
    );
    assert(
      (result.totalsByTagId.get(poisonDamage.id) ?? 0) === 75,
      `tag 157 uses finalized 6.5 → 10×(1+6.5)=75 (got ${result.totalsByTagId.get(poisonDamage.id)})`,
    );
    assert(
      (result.totalsByTagId.get(poisonDamage.id) ?? 0) !== 48,
      "not single-hit cohort 3.75 → 48",
    );
    assert(
      (result.totalsByTagId.get(poisonDamage.id) ?? 0) !== 68,
      "not naive pre-scaled 5.75 → 68",
    );
    const poisonOp = result.steps.find(
      (s) =>
        s.kind === "op" &&
        s.tagId === poisonDamage.id &&
        s.modifierTagName === poisonTrigger.tagName,
    );
    assert(
      poisonOp != null &&
        poisonOp.kind === "op" &&
        poisonOp.modifierValue === 6.5,
      `tag 157 op modifierValue = 6.5 (got ${poisonOp?.kind === "op" ? poisonOp.modifierValue : "missing"})`,
    );
  }

  console.log("\nCopied Bleed Trigger deferred closure");
  {
    const providerTag = makeTag(104, "Support.Take Effect Again");
    const activeTag = makeTag(1, "Attacker.Active Damage", {
      layer: "pre_add",
    });
    const bleedTag = makeTag(4, "Attacker.Bleed", { layer: "pre_add" });
    const bleedDamageTag = makeTag(
      158,
      "Attacker.Non-Active Damage.Bleed Damage",
    );
    const bleedTriggerTag = makeTag(156, "Attacker.Bleed Trigger", {
      layer: "post_add",
      isPercent: true,
    });
    const bleedTags: Record<number, Tag> = {
      [providerTag.id]: providerTag,
      [activeTag.id]: activeTag,
      [bleedTag.id]: bleedTag,
      [bleedDamageTag.id]: bleedDamageTag,
      [bleedTriggerTag.id]: bleedTriggerTag,
    };
    const provider = makeManifestation({
      id: 301,
      tagId: providerTag.id,
      tagName: providerTag.tagName,
      valueScalar: 2,
      sourceKind: "relic",
      awakenerId: null,
    });
    const activeRow = makeManifestation({
      id: 302,
      tagId: activeTag.id,
      tagName: activeTag.tagName,
      valueScalar: 101,
      interactionOverrides: [
        {
          id: 1,
          mode: "aftereffect",
          modifierTagId: null,
          modifierTagName: "",
          targetTagId: bleedTag.id,
          targetTagName: bleedTag.tagName,
          layer: "add",
          mathOperation: "multiply",
          valueScalar: 1,
          targetType: "aoe",
          dependencyStat: null,
          isDisabled: false,
        },
      ],
    });
    const copiedTriggerRow = makeManifestation({
      id: 303,
      tagId: bleedTriggerTag.id,
      tagName: bleedTriggerTag.tagName,
      valueScalar: 0.3,
      copyProviderGroupId: 3,
      copyProviderGroupName: "Helot Bleed Trigger",
      copyProviderTagIds: [providerTag.id],
    });
    const siblingTriggerRow = makeManifestation({
      id: 304,
      tagId: bleedTriggerTag.id,
      tagName: bleedTriggerTag.tagName,
      valueScalar: 0.3,
    });
    const manifests = [
      provider,
      activeRow,
      copiedTriggerRow,
      siblingTriggerRow,
    ];
    const pool = buildLayerAProviderPool(manifests, awakenersById, bleedTags);
    const hitMap = buildHitCountByManifestationKey(manifests, pool);
    const result = applyInteractions({
      manifestations: manifests,
      appliedManifestations: manifests,
      defaultInteractions: [
        makeInteraction({
          id: 1,
          modifierTagId: bleedTag.id,
          modifierTagName: bleedTag.tagName,
          targetTagId: bleedDamageTag.id,
          targetTagName: bleedDamageTag.tagName,
          mathOperation: "add_scaled",
          defaultFactor: 1,
          createsBase: true,
          amplifiesSubject: false,
        }),
        makeInteraction({
          id: 2,
          modifierTagId: bleedTriggerTag.id,
          modifierTagName: bleedTriggerTag.tagName,
          targetTagId: bleedDamageTag.id,
          targetTagName: bleedDamageTag.tagName,
          mathOperation: "multiply_one_plus",
          defaultFactor: 1,
        }),
      ],
      tagsById: bleedTags,
      awakenersById,
      hitCountByManifestationKey: hitMap,
    });
    assert(
      Math.abs((result.totalsByTagId.get(bleedTriggerTag.id) ?? 0) - 1.2) <
        1e-9,
      `tag 156 total = 0.9 + 0.3 = 1.2 (got ${result.totalsByTagId.get(bleedTriggerTag.id)})`,
    );
    assert(
      (result.totalsByTagId.get(bleedDamageTag.id) ?? 0) === 223,
      `Bleed Damage = ceil(101×(1+1.2)) = 223 (got ${result.totalsByTagId.get(bleedDamageTag.id)})`,
    );
    const deferredOp = result.steps.find(
      (s) =>
        s.kind === "op" &&
        s.tagId === bleedDamageTag.id &&
        s.subjectLabel === "Deferred amplify (closure)",
    );
    assert(
      deferredOp != null &&
        deferredOp.kind === "op" &&
        deferredOp.modifierValue === 1.2,
      `deferred amplify op modifierValue = 1.2 (got ${deferredOp?.kind === "op" ? deferredOp.modifierValue : "missing"})`,
    );
  }

  console.log("\nAll smoke-instances-copies checks passed.");
}

main();
