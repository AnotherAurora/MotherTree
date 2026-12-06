-- Rename existing required_realm to required_realm1 and add required_realm2.
-- Every relic row carries up to two realm requirements, so both columns live on
-- public.relic rather than on each relic–tag pairing.

-- Step 1: Rename required_realm to required_realm1 (safe for remote + local)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'relic'
      AND column_name = 'required_realm'
  ) THEN
    ALTER TABLE public.relic
      RENAME COLUMN required_realm TO required_realm1;
  END IF;
END $$;

-- Step 2: Rename the legacy FK constraint to match the renamed column.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    WHERE c.relname = 'relic'
      AND con.conname = 'relic_required_realm_fkey'
  ) THEN
    ALTER TABLE public.relic
      RENAME CONSTRAINT relic_required_realm_fkey TO relic_required_realm1_fkey;
  END IF;
END $$;

-- Step 3: Add required_realm2 as a nullable FK to realm.
-- Use `integer` (not `public.realm`, which resolves to the realm table's
-- composite row type) to match required_realm1 and the other realm FK columns.
ALTER TABLE public.relic
  ADD COLUMN IF NOT EXISTS required_realm2 integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    WHERE c.relname = 'relic'
      AND con.conname = 'relic_required_realm2_fkey'
  ) THEN
    ALTER TABLE public.relic
      ADD CONSTRAINT relic_required_realm2_fkey
      FOREIGN KEY (required_realm2) REFERENCES public.realm(id);
  END IF;
END $$;

-- Step 4: Comments
COMMENT ON COLUMN public.relic.required_realm1 IS 'First required realm (renamed from required_realm)';
COMMENT ON COLUMN public.relic.required_realm2 IS 'Second required realm (AND with required_realm1 when both non-null)';
