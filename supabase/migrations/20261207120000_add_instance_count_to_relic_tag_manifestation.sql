-- Relic computed-arg rounding: value_scalar becomes the SKeyDB per-trigger
-- multiplier and instance_count carries the row's max trigger count. The
-- engine applies instance_count via Manifestation.instanceCount, so a row
-- resolves to ceil(base * value_scalar) * instance_count.
--
-- Historical data drifted: the committed seed stores per-trigger values while
-- the live DB has per-trigger * trigger-count folded into value_scalar. This
-- migration is keyed by relic name + tag name and sets both columns explicitly,
-- so it produces the same result on either prior state.

ALTER TABLE public.relic_tag_manifestation
  ADD COLUMN IF NOT EXISTS instance_count integer NOT NULL DEFAULT 1;

ALTER TABLE public.relic_tag_manifestation
  DROP CONSTRAINT IF EXISTS relic_tag_manifestation_instance_count_check;

ALTER TABLE public.relic_tag_manifestation
  ADD CONSTRAINT relic_tag_manifestation_instance_count_check
  CHECK (instance_count >= 1);

WITH rows(relic_name, tag_name, metadata_prefix, value_scalar, instance_count) AS (
  VALUES
    ('Arcana Archive',      'Attacker.Counter',           ''::text,                    0.12::double precision, 3),
    ('Arcana Relic',        'Attacker.Poison',            '',                          0.24,                   3),
    ('Dearest Babe',        'Support.Crimson Furnace',    '',                          0.075,                  3),
    ('Deceased''s Chrono',  'Attacker.Counter',           '',                          0.5,                    3),
    ('Filigree Agate',      'Support.STR Up',             '',                          0.0175,                 15),
    ('Forgotten Prelude',   'Attacker.Counter',           '',                          0.3,                    2),
    ('Hierophant''s Staff', 'Attacker.Poison',            '',                          0.06,                   5),
    ('Iron Lock',           'Support.STR Up',             '',                          0.075,                  4),
    ('Our Home',            'Support.STR Up',             '',                          0.07,                   2),
    ('Safe Passage',        'Attacker.Counter',           '',                          0.06,                   3),
    ('Silent Prelude',      'Support.STR Up',             '',                          0.015,                  15),
    ('Spyglass',            'Support.Tentacle Damage Up', '',                          0.0175,                 6),
    ('Swarm Mind',          'Support.STR Up',             '',                          0.02,                   5),
    ('Tiny Music Box',      'Support.STR Up',             'Temporary on Exhaust card', 0.04,                   5),
    ('Uncanny Salve',       'Attacker.Poison',            '',                          0.6,                    2),
    ('Voyager''s Parasol',  'Defender.Heal',              '',                          0.2,                    2),
    ('Weathervane',         'Support.Tentacle Damage Up', '',                          0.0375,                 2)
)
UPDATE public.relic_tag_manifestation m
SET value_scalar = v.value_scalar,
    instance_count = v.instance_count,
    updated_at = now()
FROM rows v
JOIN public.relic r ON r.name = v.relic_name AND r.deleted_at IS NULL
JOIN public.tag t ON t.tag_name = v.tag_name AND t.deleted_at IS NULL
WHERE m.relic_id = r.id
  AND m.tag_id = t.id
  AND m.deleted_at IS NULL
  AND (v.metadata_prefix = '' OR m.metadata LIKE v.metadata_prefix || '%');
