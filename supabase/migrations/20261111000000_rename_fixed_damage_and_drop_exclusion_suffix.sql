-- Rename Attacker.Active Damage.Fixed Damage -> Attacker.Fixed Damage,
-- align ATM metadata labels, and drop the now-redundant
-- tag_default_interaction.exclusion_suffix carve-out.

DO $$
DECLARE
  fixed_id integer;
BEGIN
  SELECT id INTO fixed_id
  FROM public.tag
  WHERE tag_name = 'Attacker.Active Damage.Fixed Damage'
    AND deleted_at IS NULL;

  IF fixed_id IS NULL THEN
    RAISE NOTICE 'Tag Attacker.Active Damage.Fixed Damage not found; skipping rename.';
    RETURN;
  END IF;

  UPDATE public.tag
  SET tag_name = 'Attacker.Fixed Damage', updated_at = now()
  WHERE id = fixed_id;

  -- effectLabelFromTagName("Attacker.Fixed Damage") = "Fixed Damage".
  UPDATE public.awakener_tag_manifestation
  SET metadata = REPLACE(metadata, 'Active Damage.Fixed Damage', 'Fixed Damage'),
      updated_at = now()
  WHERE tag_id = fixed_id
    AND metadata LIKE '%Active Damage.Fixed Damage%';
END $$;

-- Every exclusion_suffix value pointed at tag 46 (now Attacker.Fixed Damage),
-- carving it out of the Attacker.Active Damage subtree. The rename makes those
-- rows subtree-independent, so the carve-out columns are redundant.
UPDATE public.tag_default_interaction
SET exclusion_suffix = NULL, updated_at = now()
WHERE exclusion_suffix IS NOT NULL;

ALTER TABLE public.tag_default_interaction
  DROP COLUMN IF EXISTS exclusion_suffix;
