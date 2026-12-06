-- Rename Support.Propagation Fiesta -> Support.Crimson Frenzy.
--
-- The in-game effect was renamed; the Caro realm ("Propagation Caro") and its
-- embryo ("Propagule Embryo") keep their names. Only the effect tag and the
-- stored metadata labels that embed it change.
--
-- ATM metadata is a snapshot built by buildAtmMetadata/effectLabelFromTagName
-- at insert time, so it does not follow a tag_name rename on its own.

DO $$
DECLARE
  frenzy_id integer;
BEGIN
  SELECT id INTO frenzy_id
  FROM public.tag
  WHERE tag_name = 'Support.Propagation Fiesta'
    AND deleted_at IS NULL;

  IF frenzy_id IS NULL THEN
    RAISE NOTICE 'Tag Support.Propagation Fiesta not found; skipping rename.';
    RETURN;
  END IF;

  UPDATE public.tag
  SET tag_name = 'Support.Crimson Frenzy', updated_at = now()
  WHERE id = frenzy_id;

  -- effectLabelFromTagName("Support.Crimson Frenzy") = "Crimson Frenzy".
  UPDATE public.awakener_tag_manifestation
  SET metadata = REPLACE(metadata, 'Propagation Fiesta', 'Crimson Frenzy'),
      updated_at = now()
  WHERE tag_id = frenzy_id
    AND metadata LIKE '%Propagation Fiesta%';

  UPDATE public.realm_tag_manifestation
  SET metadata = REPLACE(metadata, 'Propagation Fiesta', 'Crimson Frenzy'),
      updated_at = now()
  WHERE tag_id = frenzy_id
    AND metadata LIKE '%Propagation Fiesta%';

  UPDATE public.posse_tag_manifestation
  SET metadata = REPLACE(metadata, 'Propagation Fiesta', 'Crimson Frenzy'),
      updated_at = now()
  WHERE tag_id = frenzy_id
    AND metadata LIKE '%Propagation Fiesta%';

  UPDATE public.wheel_tag_manifestation
  SET metadata = REPLACE(metadata, 'Propagation Fiesta', 'Crimson Frenzy'),
      updated_at = now()
  WHERE tag_id = frenzy_id
    AND metadata LIKE '%Propagation Fiesta%';

  UPDATE public.covenant_tag_manifestation
  SET metadata = REPLACE(metadata, 'Propagation Fiesta', 'Crimson Frenzy'),
      updated_at = now()
  WHERE tag_id = frenzy_id
    AND metadata LIKE '%Propagation Fiesta%';

  UPDATE public.relic_tag_manifestation
  SET metadata = REPLACE(metadata, 'Propagation Fiesta', 'Crimson Frenzy'),
      updated_at = now()
  WHERE tag_id = frenzy_id
    AND metadata LIKE '%Propagation Fiesta%';
END $$;
