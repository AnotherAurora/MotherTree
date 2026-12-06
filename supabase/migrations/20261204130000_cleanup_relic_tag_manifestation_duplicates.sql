-- Soft-delete duplicate relic_tag_manifestation rows so each relic/tag pair has
-- a single live row. Rows are keyed by relic name + tag name + stored value +
-- metadata; no numeric ids are hardcoded.
--
-- Duplicates confirmed on the live table:
--   Phantom Hand      / Defender.STR Down / 0.12 / metadata NULL
--   Lucky Rabbit's Paw / Support.Keyflare / 500  / metadata 'WIP for P Chaos'
--
-- Relic of the Past's two Support.Keyflare rows are intentionally left alone:
-- their trigger_condition differs (NULL vs 89), so they are distinct effects.

UPDATE public.relic_tag_manifestation m
SET deleted_at = now(),
    updated_at = now()
FROM public.relic r, public.tag t
WHERE r.name = 'Phantom Hand'
  AND r.deleted_at IS NULL
  AND t.tag_name = 'Defender.STR Down'
  AND t.deleted_at IS NULL
  AND m.relic_id = r.id
  AND m.tag_id = t.id
  AND m.deleted_at IS NULL
  AND m.value_scalar = 0.12
  AND m.metadata IS NULL;

UPDATE public.relic_tag_manifestation m
SET deleted_at = now(),
    updated_at = now()
FROM public.relic r, public.tag t
WHERE r.name = 'Lucky Rabbit''s Paw'
  AND r.deleted_at IS NULL
  AND t.tag_name = 'Support.Keyflare'
  AND t.deleted_at IS NULL
  AND m.relic_id = r.id
  AND m.tag_id = t.id
  AND m.deleted_at IS NULL
  AND m.value_scalar = 500
  AND m.metadata = 'WIP for P Chaos';
