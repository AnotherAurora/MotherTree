-- Remove Silver manifestation rows that were not derived from an existing
-- active Gold manifestation row with the same relic + tag.
--
-- Rusted Saw and Rusty Lancet had their Gold rows soft-deleted in live data, so
-- they must not expose Silver-only rows. Every Silver row must mirror a tag
-- used by its family's active Gold tier, with only the value changed.

DELETE FROM public.relic_tag_manifestation s
USING public.relic r, public.tag t
WHERE s.relic_id = r.id
  AND s.tag_id = t.id
  AND s.tier = 'Silver'::public.relic_tier
  AND s.deleted_at IS NULL
  AND r.name IN ('Rusted Saw', 'Rusty Lancet')
  AND t.tag_name IN (
    'Support.Crimson Furnace',
    'Attacker.Active Damage.Strike'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.relic_tag_manifestation g
    WHERE g.relic_id = s.relic_id
      AND g.tag_id = s.tag_id
      AND g.tier = 'Gold'::public.relic_tier
      AND g.deleted_at IS NULL
  );
