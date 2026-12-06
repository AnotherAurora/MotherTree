-- Refresh relic manifestation values for SKeyDB pin c8c05ed0 (archiveMark
-- owned-posse curve) and add rows for the 21 new Astral Reign relics
-- (public.relic ids 92-112).
--
-- Rows are keyed by relic name + tag name + the currently stored value, so no
-- numeric ids are hardcoded. Computed rows store the SKeyDB per-trigger
-- multiplier with the row's trigger count already folded in; see
-- src/lib/path-carver/relic-research-curve.ts.
--
-- Encoding for new rows (same as the 20260914 seed):
--   fixed    -> kind='fixed',    value_scalar = literal (percentages as fractions)
--   computed -> kind='computed', base_formula = SKeyDB formula, value_scalar = multiplier
-- trigger_condition stays NULL; all caveats live in metadata.

-- ---------------------------------------------------------------------------
-- 1. Existing rows whose SKeyDB computed multiplier changed.
-- ---------------------------------------------------------------------------
WITH changes(relic_name, tag_name, old_value, new_value) AS (
  VALUES
    ('Crimson Brooch', 'Support.STR Up', 0.1, 0.14),
    ('Deceased''s Chrono', 'Attacker.Counter', 1.05, 1.5),
    ('Filigree Agate', 'Support.STR Up', 0.225, 0.2625),
    ('Highest Honor', 'Support.STR Up', 0.22, 0.3),
    ('Iron Lock', 'Support.STR Up', 0.25, 0.3),
    ('Jade Imprint', 'Support.Create.Command Card', 3, 6),
    ('Omen Ritual Bird', 'Support.STR Up', 0.05, 0.1),
    ('Our Home', 'Support.STR Up', 0.1, 0.14),
    ('Prophet''s Lamp', 'Attacker.Poison', 0.15, 0.3),
    ('Prophet''s Lamp', 'Attacker.Counter', 0.075, 0.15),
    ('Sparganum', 'Support.Tentacle Damage Up', 0.1, 0.13),
    ('Silent Prelude', 'Support.STR Up', 0.1875, 0.225),
    ('Swarm Mind', 'Support.STR Up', 0.05, 0.1),
    ('Tiny Music Box', 'Support.STR Up', 0.07, 0.09),
    ('Preserved Butterfly', 'Defender.Shield', 0.3, 0.6)
)
UPDATE public.relic_tag_manifestation m
SET value_scalar = c.new_value::double precision,
    updated_at = now()
FROM changes c
JOIN public.relic r ON r.name = c.relic_name AND r.deleted_at IS NULL
JOIN public.tag t ON t.tag_name = c.tag_name AND t.deleted_at IS NULL
WHERE m.relic_id = r.id
  AND m.tag_id = t.id
  AND m.deleted_at IS NULL
  AND m.value_scalar = c.old_value::double precision;

-- Omen Ritual Bird's cap arg became computed (was a fixed 200).
UPDATE public.relic_tag_manifestation m
SET value_scalar = 0.25,
    kind = 'computed'::public.relic_arg_kind,
    base_formula = 'esotericResearchDepth'::public.relic_base_formula,
    is_permanent = false,
    metadata = 'At turn start, max Temporary STR (computed cap)',
    updated_at = now()
FROM public.relic r, public.tag t
WHERE r.name = 'Omen Ritual Bird'
  AND r.deleted_at IS NULL
  AND t.tag_name = 'Support.STR Up'
  AND t.deleted_at IS NULL
  AND m.relic_id = r.id
  AND m.tag_id = t.id
  AND m.deleted_at IS NULL
  AND m.kind = 'fixed'::public.relic_arg_kind
  AND m.value_scalar = 200;

-- Tiny Music Box's temporary-STR trigger cap dropped from 10 to 5 per turn,
-- which keeps the stored 0.04 x 5 = 0.2 value unchanged.
UPDATE public.relic_tag_manifestation m
SET metadata = 'Temporary on Exhaust card, up to 5/turn',
    updated_at = now()
FROM public.relic r, public.tag t
WHERE r.name = 'Tiny Music Box'
  AND r.deleted_at IS NULL
  AND t.tag_name = 'Support.STR Up'
  AND t.deleted_at IS NULL
  AND m.relic_id = r.id
  AND m.tag_id = t.id
  AND m.deleted_at IS NULL
  AND m.value_scalar = 0.2
  AND m.metadata = 'Triggered 10 times';

-- ---------------------------------------------------------------------------
-- 2. New row for an existing relic: Sacred Agony gained Arg5 (Tentacle DMG).
-- ---------------------------------------------------------------------------
INSERT INTO public.relic_tag_manifestation (
  relic_id, tag_id, trigger_condition, value_scalar, target_type, kind,
  base_formula, is_accumulating, is_permanent, dependency_stat, metadata
)
SELECT
  r.id,
  t.id,
  NULL,
  0.1,
  'aoe'::public.target_type,
  'computed'::public.relic_arg_kind,
  'esotericResearchDepth'::public.relic_base_formula,
  true,
  false,
  NULL,
  'Tentacle DMG when >1 Permanent Tentacle, lose 1 (esoteric 0.1)'
FROM public.relic r
JOIN public.tag t ON t.tag_name = 'Support.Tentacle Damage Up' AND t.deleted_at IS NULL
WHERE r.name = 'Sacred Agony'
  AND r.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.relic_tag_manifestation x
    WHERE x.relic_id = r.id AND x.tag_id = t.id AND x.deleted_at IS NULL
  );

-- ---------------------------------------------------------------------------
-- 3. New Astral Reign relics (public.relic 92-112).
--
-- Values follow the relic picker's "maximum possible value" convention:
-- per-trigger amount x max trigger count. Conditional doublings that the
-- existing seed did not bake in (Boss, Devour, Raging Waves, Dimension
-- Shuttle tripling) stay out of value_scalar and are noted in metadata.
-- ---------------------------------------------------------------------------
WITH rows(
  relic_name, tag_name, value_scalar, target_type, kind, base_formula,
  is_accumulating, is_permanent, dependency_stat, metadata
) AS (
  VALUES
    -- Candle Tears
    ('Candle Tears', 'Support.Embryo Fusion', '80', 'aoe', 'fixed', NULL, 'true', 'false', NULL, 'After each Tentacle attack, +4 x 20/turn; Raging Waves doubles to 160'),
    -- Spyglass
    ('Spyglass', 'Support.Tentacle Damage Up', '0.105', 'aoe', 'computed', 'esotericResearchDepth', 'true', 'false', NULL, '0.0175 per 100 Embryo Fusion consumed, up to 6/turn'),
    -- Portable Faith
    ('Portable Faith', 'Support.Increase Gain.Shield', '0.5', 'aoe', 'fixed', NULL, 'false', 'false', NULL, 'Aequor Shield/Heal grants Caro +10% base Shield/Heal per trigger, cap +50%'),
    ('Portable Faith', 'Support.Increase Gain.Heal', '0.5', 'aoe', 'fixed', NULL, 'false', 'false', NULL, 'Aequor Shield/Heal grants Caro +10% base Shield/Heal per trigger, cap +50%'),
    -- Sanguine Glory
    ('Sanguine Glory', 'Support.Aliemus', '60', 'aoe', 'fixed', NULL, 'false', 'false', NULL, 'Direct Embryo on Aequor Awakener, 3-turn CD'),
    ('Sanguine Glory', 'Support.Crimson Frenzy', '60', 'aoe', 'fixed', NULL, 'false', 'false', NULL, 'Direct Embryo on Aequor Awakener, 3-turn CD'),
    -- Folded Route
    ('Folded Route', 'Support.Increase Gain.Tentacle Damage', '1', 'aoe', 'fixed', NULL, 'false', 'false', NULL, 'Tentacle DMG +4% per 1% Max HP Crimson Furnace consumed, cap +100%'),
    -- Sunken Artifact
    ('Sunken Artifact', 'Support.Crimson Frenzy', '40', 'aoe', 'fixed', NULL, 'true', 'false', NULL, 'At turn start: 4 per Permanent Tentacle, cap 40'),
    -- Sinful Smelting
    ('Sinful Smelting', 'Defender.Max HP Up', '0.1', 'aoe', 'fixed', NULL, 'false', 'false', NULL, 'Max HP +10%'),
    ('Sinful Smelting', 'Support.Generate Permanent Tentacle', '2', 'aoe', 'fixed', NULL, 'false', 'false', NULL, 'Tentacle Limit +2 (approximated as 2 permanent tentacles)'),
    ('Sinful Smelting', 'Support.Crimson Furnace', '0.05', 'aoe', 'fixed', NULL, 'false', 'false', 'team_max_hp', 'Crimson Furnace = 5% of lost HP at turn start (approximated as 5% team Max HP)'),
    ('Sinful Smelting', 'Support.Generate Temporary Tentacle', '1', 'aoe', 'fixed', NULL, 'false', 'false', NULL, 'At turn start'),
    ('Sinful Smelting', 'Support.Arithmetica', '-1', 'single', 'fixed', NULL, 'false', 'false', NULL, 'Arithmetica Limit -1'),
    ('Sinful Smelting', 'Support.Draw', '-1', 'aoe', 'fixed', NULL, 'false', 'false', NULL, 'Turn-start draw count -1'),
    -- Effective Vision
    ('Effective Vision', 'Support.Final Damage', '1.2', 'aoe', 'fixed', NULL, 'false', 'false', NULL, '60 Vision stacks -> 60 Singularity Beacon x 2% (approximated as Final DMG)'),
    -- Chronicle of Changes
    ('Chronicle of Changes', 'Support.Tentacle Damage Up', '0.16', 'aoe', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, 'Annihilation charge, Tentacle DMG +0.16'),
    -- Cabin Chronometer
    ('Cabin Chronometer', 'Support.Final Damage', '0.36', 'aoe', 'fixed', NULL, 'true', 'false', NULL, '6 Beacon x 3/turn x 2% (Dimension Shuttle tripling not applied)'),
    -- Swelling Chorus
    ('Swelling Chorus', 'Special.All Tentacle Attack', '6', 'aoe', 'fixed', NULL, 'false', 'false', NULL, 'Dimension Shuttle -> 6 Tentacle Gathering'),
    -- Kindly Mineral
    ('Kindly Mineral', 'Support.Final Damage', '0.36', 'aoe', 'fixed', NULL, 'true', 'false', NULL, '6 Temporary Prism x 3 triggers x 2%'),
    -- Hyperspectrum
    ('Hyperspectrum', 'Support.Final Damage', '0.6', 'aoe', 'fixed', NULL, 'true', 'false', NULL, 'Ultra Awakeners +10% x 6 stacks'),
    -- Weathervane
    ('Weathervane', 'Support.Generate Permanent Tentacle', '-1', 'aoe', 'fixed', NULL, 'false', 'false', NULL, 'Tentacle Limit -1 (approximated as -1 permanent tentacle)'),
    ('Weathervane', 'Support.Final Damage', '0.4', 'aoe', 'fixed', NULL, 'false', 'false', NULL, '10 Temporary Prism x 2 procs x 2%; Ultra Space limit +1 not modeled'),
    ('Weathervane', 'Support.Tentacle Damage Up', '0.075', 'aoe', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, 'Start-of-turn effect triggered a second time after Ultra Round'),
    -- Bird-Eating Spider
    ('Bird-Eating Spider', 'Support.Crimson Frenzy', '40', 'aoe', 'fixed', NULL, 'true', 'false', NULL, '20 per Caro Exalt, doubled on Devour'),
    -- Blooming Hour
    ('Blooming Hour', 'Support.Final Damage', '0.32', 'aoe', 'fixed', NULL, 'false', 'false', NULL, '16 Temporary Singularity Prism x 2%'),
    -- Crossed Shears
    ('Crossed Shears', 'Support.Crimson Frenzy', '100', 'aoe', 'fixed', NULL, 'true', 'false', NULL, '50 x 2/turn when a Command Card enters Ultra Space'),
    -- Causality
    ('Causality', 'Support.Take Effect Again', '2', 'aoe', 'fixed', NULL, 'false', 'false', NULL, 'Next Caro Command Card, 3-turn CD'),
    -- Thought Shuttle
    ('Thought Shuttle', 'Support.Final Damage', '1.6', 'aoe', 'fixed', NULL, 'false', 'false', NULL, '40 Beacon on card + Temporary copy = 80 x 2%'),
    -- Old Friend
    ('Old Friend', 'Support.Embryo Fusion', '30', 'aoe', 'fixed', NULL, 'true', 'false', NULL, 'At turn start'),
    ('Old Friend', 'Support.Create.Command Card', '3', 'single', 'fixed', NULL, 'false', 'false', NULL, '3 Scions of Purity with Fleeting after Ultra Round'),
    -- Lady Ian
    ('Lady Ian', 'Support.Create.Command Card', '4', 'single', 'fixed', NULL, 'false', 'false', NULL, '1 Basic Copy per Awakener; 50%-of-Crimson-Furnace heal not modeled')
)
INSERT INTO public.relic_tag_manifestation (
  relic_id, tag_id, trigger_condition, value_scalar, target_type, kind,
  base_formula, is_accumulating, is_permanent, dependency_stat, metadata
)
SELECT
  r.id,
  t.id,
  NULL,
  v.value_scalar::double precision,
  v.target_type::public.target_type,
  v.kind::public.relic_arg_kind,
  NULLIF(v.base_formula, '')::public.relic_base_formula,
  v.is_accumulating::boolean,
  v.is_permanent::boolean,
  NULLIF(v.dependency_stat, '')::public.all_stats,
  v.metadata
FROM rows v
JOIN public.relic r ON r.name = v.relic_name AND r.deleted_at IS NULL
JOIN public.tag t ON t.tag_name = v.tag_name AND t.deleted_at IS NULL
WHERE NOT EXISTS (
  SELECT 1 FROM public.relic_tag_manifestation x
  WHERE x.relic_id = r.id AND x.tag_id = t.id AND x.deleted_at IS NULL
);
