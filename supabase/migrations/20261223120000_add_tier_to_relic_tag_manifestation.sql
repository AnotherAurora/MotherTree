-- Silver tier for the relic picker.
--
-- 1. Add `relic_tag_manifestation.tier` (Silver / Gold / Cursed).
-- 2. Backfill existing rows from their parent relic family without changing
--    any values: Gold family rows -> Gold, Cursed family rows -> Cursed.
-- 3. Seed exact Silver rows (SKeyDB pin c8c05ed0 Silver variants, using the
--    same MotherTree row encoding/flags as the existing Gold/Cursed rows).
--    Rows are independent per tier; nothing is derived at runtime.

CREATE TYPE public.relic_tier AS ENUM ('Silver', 'Gold', 'Cursed');

ALTER TABLE public.relic_tag_manifestation
  ADD COLUMN IF NOT EXISTS tier public.relic_tier;

UPDATE public.relic_tag_manifestation m
SET tier = CASE
    WHEN r.tier = 'Cursed' THEN 'Cursed'::public.relic_tier
    ELSE 'Gold'::public.relic_tier
  END,
  updated_at = now()
FROM public.relic r
WHERE m.relic_id = r.id
  AND m.tier IS NULL;

ALTER TABLE public.relic_tag_manifestation
  ALTER COLUMN tier SET NOT NULL;

-- Seed Silver rows for every Gold family. Skip a relic if it already has any
-- live Silver rows (all rows for that relic are inserted in this statement).
WITH rows(
  relic_name, tag_name, value_scalar, target_type, kind, base_formula,
  is_accumulating, is_permanent, dependency_stat, trigger_tag, instance_count,
  is_ignored, metadata
) AS (
  VALUES
    ('Alfonso''s Artifact', 'Support.Create.Insight', 1, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Place 1 Insight card in hand'),
    ('Arcana Archive', 'Attacker.Counter', 0.06, 'aoe', 'computed', 'occultResearchDepth', 'false', 'false', NULL, NULL, 3, 'false', 'Triggered 3 times'),
    ('Arcana Relic', 'Attacker.Poison', 0.12, 'aoe', 'computed', 'occultResearchDepth', 'false', 'false', NULL, NULL, 3, 'false', 'Triggered 3 times'),
    ('Arcane Gloves', 'Support.Draw', 2, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', E'Draw 1 when hand <= 3\nTriggered 2 times'),
    ('Bird-Eating Spider', 'Support.Crimson Frenzy', 20, 'aoe', 'fixed', NULL, 'true', 'false', NULL, NULL, 1, 'false', '10 per Caro Exalt, doubled on Devour'),
    ('Blessed Blood', 'Defender.Heal', 0.05, 'aoe', 'computed', 'esotericResearchDepth', 'true', 'false', NULL, NULL, 1, 'false', 'At turn end'),
    ('Bloody Pebble', 'Special.Active Damage to Bleed', 0.15, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', '15% of Active DMG as Bleed'),
    ('Blooming Hour', 'Support.Enhance', 8, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', ''),
    ('Brand-New Wallet', 'Support.Draw', 2, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After Keyflare Rouse'),
    ('Brand-New Wallet', 'Support.Keyflare', 100, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After Keyflare Rouse'),
    ('Cabin Chronometer', 'Support.Enhance', 9, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', ''),
    ('Candle Tears', 'Support.Embryo Fusion', 80, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', ''),
    ('Causality', 'Support.Take Effect Again', 1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Next Caro Command Card, 3-turn CD'),
    ('Celestial Astrolabe', 'Support.Base Damage', 0.2, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After 2 Rouse'),
    ('Celestial Astrolabe', 'Support.Keyflare', 200, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After 2 Rouse'),
    ('Chant of the Tides', 'Support.Generate Permanent Tentacle', 1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Battle start'),
    ('Chronicle of Changes', 'Support.Tentacle Damage Up', 0.08, 'aoe', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, NULL, 1, 'false', 'Annihilation charge, Tentacle DMG +0.08'),
    ('Chronometric Device', 'Support.Keyflare', 250, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Second Posse each turn'),
    ('Chronometric Device', 'Support.Aliemus', 5, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Second Posse each turn'),
    ('Crimson Brooch', 'Support.STR Up', 0.07, 'aoe', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, NULL, 1, 'false', 'Battle start'),
    ('Crossed Shears', 'Support.Crimson Frenzy', 50, 'aoe', 'fixed', NULL, 'true', 'false', NULL, NULL, 1, 'false', '25 x 2/turn when a Command Card enters Ultra Space'),
    ('Dearest Babe', 'Support.Crimson Furnace', 0.0375, 'single', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, NULL, 3, 'false', 'Triggered 3 times'),
    ('Deceased''s Chrono', 'Attacker.Counter', 0.25, 'aoe', 'computed', 'occultResearchDepth', 'false', 'false', NULL, NULL, 3, 'false', 'Triggered 3 times'),
    ('Differential Engine', 'Support.Arithmetica', 3, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After Exalt 4 times'),
    ('Doctor''s Case', 'Support.Damage AMP', 0.25, 'aoe', 'fixed', NULL, 'true', 'false', NULL, NULL, 1, 'false', 'At turn start, HP<50%'),
    ('Doctor''s Case', 'Support.Draw', 1, 'single', 'fixed', NULL, 'true', 'false', NULL, NULL, 1, 'false', 'At turn start, HP<25%'),
    ('Doctor''s Case', 'Support.Arithmetica', 1, 'single', 'fixed', NULL, 'true', 'false', NULL, NULL, 1, 'false', 'At turn start, HP<25%'),
    ('Easter Moment', 'Support.Aliemus', 10, 'aoe', 'fixed', NULL, 'true', 'false', NULL, NULL, 1, 'false', 'At turn start'),
    ('Effective Vision', 'Support.Enhance', 0.6, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', '60 Vision stacks -> 30 Singularity Beacons (approx as 0.6 Enhance)'),
    ('Filigree Agate', 'Support.STR Up', 0.00875, 'aoe', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, NULL, 15, 'false', 'Triggered 15 times'),
    ('Fleeting Beauty', 'Support.Keyflare', 400, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Assume 4 Exalt'),
    ('Folded Route', 'Support.Tentacle Damage Up', 0.125, 'aoe', 'fixed', NULL, 'false', 'false', 'team_max_hp', NULL, 1, 'false', 'Tentacle DMG +2% per 1% Max HP consumed, cap +50%'),
    ('Foreign Stamp Album', 'Support.Keyflare', 100, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After Keyflare Rouse'),
    ('Forgotten Loom', 'Support.Realm Mastery', 100, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After battle starts'),
    ('Forgotten Loom', 'Support.Increase Gain.Poison', 0.1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Awakener and Relic Poison effects +10%'),
    ('Forgotten Prelude', 'Attacker.Counter', 0.15, 'aoe', 'computed', 'occultResearchDepth', 'false', 'false', NULL, NULL, 2, 'false', 'After 2 Rouse'),
    ('Forgotten Prelude', 'Support.Keyflare', 100, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Keyflare Rouse'),
    ('Forsaken Blood', 'Support.Base Damage', 0.35, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'All Awakeners'),
    ('Gilded Reverie', 'Support.Aliemus', 10, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'First Devour each turn'),
    ('Guardian Hand', 'Defender.Shield', 0.125, 'aoe', 'computed', 'esotericResearchDepth', 'true', 'false', NULL, NULL, 1, 'false', 'At turn start, HP<25%'),
    ('Harford''s Elixir', 'Support.Damage AMP', 0.5, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'At 1 HP'),
    ('Hierophant''s Staff', 'Support.Damage AMP', 0.15, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Battle start'),
    ('Hierophant''s Staff', 'Attacker.Poison', 0.03, 'aoe', 'computed', 'occultResearchDepth', 'false', 'false', NULL, NULL, 5, 'true', 'Triggered 5 times'),
    ('Highest Honor', 'Support.STR Up', 0.15, 'aoe', 'computed', 'esotericResearchDepth', 'true', 'false', NULL, NULL, 1, 'false', 'At turn start, HP<25%'),
    ('Hyperspectrum', 'Support.Final Damage', 0.3, 'aoe', 'fixed', NULL, 'true', 'false', NULL, NULL, 1, 'false', 'Ultra Awakeners +5% x 6 stacks'),
    ('Hyperstring Pocketwatch', 'Defender.Shield', 0.2, 'aoe', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, NULL, 1, 'false', 'From Annihilation, 3-turn CD'),
    ('In Twilight', 'Support.Keyflare', -750, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'At turn end, if Keyflare is full, consume 750 to add Silver Key Gleam'),
    ('In Twilight', 'Support.Create.Posse', 1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Silver Key Gleam: choose 1 random Posse to release immediately'),
    ('Iron Lock', 'Support.STR Up', 0.0375, 'aoe', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, NULL, 4, 'false', 'After 4 Exalt'),
    ('Kaleidoscope', 'Support.Damage AMP', 0.75, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Battle start + Triggered 4 times'),
    ('Kindly Mineral', 'Support.Enhance', 9, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', ''),
    ('Laurel Cufflinks', 'Support.Aliemus', 10, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After Keyflare Rouse'),
    ('Laurel Cufflinks', 'Support.Keyflare', 100, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After Keyflare Rouse'),
    ('Lemurian Delight', 'Special.All Tentacle Attack', 1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Raging Waves stance, 3-turn CD'),
    ('Lucky Rabbit''s Paw', 'Support.Keyflare', 250, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Refund 25% of consumed Keyflare'),
    ('Luminous Hourglass', 'Support.Take Effect Again', 1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'First non-derived Command Card after Ultra Round'),
    ('Malignant Child', 'Defender.Debuff.Weakness', 1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After battle starts, doubled in Boss'),
    ('Malignant Child', 'Support.Base Damage', 0.15, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'All Awakeners'),
    ('Mute Jukebox', 'Support.Arithmetica', 2, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', NULL),
    ('Mute Jukebox', 'Support.Create.Command Card', 1, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', NULL),
    ('Mythag Insignia', 'Support.Arithmetica', 2, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After Keyflare Rouse'),
    ('Mythag Insignia', 'Support.Keyflare', 100, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After Keyflare Rouse'),
    ('Nameless Appendage', 'Defender.STR Down', 0.08, 'aoe', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, NULL, 1, 'false', 'Tranquil Sea stance, 3-turn CD'),
    ('Nettle Vest', 'Attacker.Counter', 0.2, 'aoe', 'computed', 'occultResearchDepth', 'false', 'false', NULL, NULL, 1, 'false', 'Battle start, doubled in Boss'),
    ('Neurotoxin', 'Attacker.Poison', 0.4, 'aoe', 'computed', 'occultResearchDepth', 'false', 'false', NULL, NULL, 1, 'false', 'Battle start, doubled in Boss'),
    ('Old Friend', 'Support.Embryo Fusion', 15, 'aoe', 'fixed', NULL, 'true', 'false', NULL, NULL, 1, 'false', 'At turn start'),
    ('Old Friend', 'Support.Embryo Fusion', 15, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', ''),
    ('Other Tongue', 'Attacker.Poison', 0.4, 'aoe', 'computed', 'occultResearchDepth', 'false', 'false', NULL, NULL, 1, 'false', ''),
    ('Our Home', 'Support.STR Up', 0.035, 'aoe', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, NULL, 2, 'false', 'After 2 Rouse'),
    ('Our Home', 'Support.Keyflare', 200, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'true', 'After 2 Rouse'),
    ('Phantom Hand', 'Defender.STR Down', 0.06, 'aoe', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, NULL, 1, 'false', 'Battle start; Crimson Furnace 3-turn CD'),
    ('Plague Record', 'Support.Increase Gain.Base Embryo Fusion Regen', 1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Embryo Fusion automatic gain +100%'),
    ('Portable Faith', 'Support.Increase Gain.Shield', 0.25, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Aequor Shield/Heal grants Caro +10% base Shield/Heal per trigger, cap +50%'),
    ('Portable Faith', 'Support.Increase Gain.Heal', 0.25, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Aequor Shield/Heal grants Caro +10% base Shield/Heal per trigger, cap +50%'),
    ('Preserved Butterfly', 'Defender.Shield', 0.3, 'aoe', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, NULL, 1, 'false', 'After Keyflare Rouse'),
    ('Preserved Butterfly', 'Support.Keyflare', 100, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After Keyflare Rouse'),
    ('Prophet''s Lamp', 'Attacker.Poison', 0.15, 'aoe', 'computed', 'occultResearchDepth', 'false', 'false', NULL, NULL, 1, 'false', 'First Posse each turn'),
    ('Prophet''s Lamp', 'Attacker.Counter', 0.075, 'aoe', 'computed', 'occultResearchDepth', 'false', 'false', NULL, NULL, 1, 'false', 'First Posse each turn'),
    ('Proto Battery', 'Support.Aliemus', 5, 'aoe', 'fixed', NULL, 'true', 'false', NULL, NULL, 1, 'false', 'At turn start'),
    ('Putney Morning Post', 'Support.Damage AMP', 0.15, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Battle start'),
    ('Putney Morning Post', 'Support.Arithmetica', 1, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'true', 'First Counter each turn'),
    ('Radium Jawbone', 'Attacker.Fixed Damage', 0.15, 'aoe', 'fixed', NULL, 'false', 'false', 'team_max_hp', NULL, 1, 'false', 'Pure DMG = 15% team Max HP after Exalt'),
    ('Radium Jawbone', 'Attacker.Poison Trigger', 0.15, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Trigger 15% Poison after Exalt'),
    ('Relic of the Past', 'Support.Keyflare', 500, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Battle start and after Death Resistance'),
    ('Relic of the Past', 'Support.Keyflare', 500, 'aoe', 'fixed', NULL, 'false', 'false', NULL, 'Special.When.Death Resist Trigger', 1, 'false', NULL),
    ('Rhind Papyrus', 'Support.Damage AMP', 0.15, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Battle start'),
    ('Rhind Papyrus', 'Support.Draw', 1, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'true', 'First Poison each turn'),
    ('Rite of Spring', 'Support.Debuff.Vulnerability', 1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After battle starts, doubled in Boss'),
    ('Rite of Spring', 'Support.Base Damage', 0.15, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'All Awakeners'),
    ('Ritual Dagger', 'Attacker.Fixed Damage', 0.25, 'aoe', 'fixed', NULL, 'false', 'false', 'team_max_hp', NULL, 1, 'false', 'Pure DMG = 25% team Max HP when attacked'),
    ('Ritual Dagger', 'Attacker.Counter Trigger', 0.5, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', NULL),
    ('Safe Passage', 'Support.Damage AMP', 0.15, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Battle start'),
    ('Safe Passage', 'Attacker.Counter', 0.03, 'aoe', 'computed', 'occultResearchDepth', 'false', 'false', NULL, NULL, 3, 'true', 'Triggered 3 times'),
    ('Sanguine Glory', 'Support.Aliemus', 30, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Direct Embryo on Aequor Awakener, 3-turn CD'),
    ('Sanguine Glory', 'Support.Crimson Frenzy', 30, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Direct Embryo on Aequor Awakener, 3-turn CD'),
    ('Serpent''s Husk', 'Support.Increase Gain.Heal', 0.1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'HP Recovery base effect +20%'),
    ('Serpent''s Husk', 'Support.Increase Gain.Shield', 0.1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Shield base effect +20%'),
    ('Silent Prelude', 'Support.STR Up', 0.0075, 'aoe', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, NULL, 15, 'false', 'Triggered 15 times'),
    ('Silver Tongue', 'Support.Keyflare', 400, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Triggered 4 times'),
    ('Solar Disc', 'Support.Realm Mastery', 50, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After battle starts'),
    ('Solar Disc', 'Support.Draw', 1, 'single', 'fixed', NULL, 'true', 'false', NULL, NULL, 1, 'false', 'Start of odd turns'),
    ('Solar Disc', 'Support.Arithmetica', 1, 'single', 'fixed', NULL, 'true', 'false', NULL, NULL, 1, 'false', 'Start of even turns'),
    ('Sparganum', 'Support.Tentacle Damage Up', 0.065, 'aoe', 'computed', 'esotericResearchDepth', 'true', 'false', NULL, NULL, 1, 'false', 'At turn end in Surging Tides, 3-turn CD'),
    ('Spatial Deflector', 'Defender.Debuff.Weakness', 1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Battle start; after Annihilation'),
    ('Spatial Deflector', 'Support.Debuff.Vulnerability', 1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Battle start; after Annihilation'),
    ('Spyglass', 'Support.Tentacle Damage Up', 0.00875, 'aoe', 'computed', 'esotericResearchDepth', 'true', 'false', NULL, NULL, 6, 'false', '0.00875 per 100 Embryo Fusion consumed, up to 6/turn'),
    ('Stellar Brew', 'Support.Take Effect Again', 1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After 5 Exalts'),
    ('Submersible Helm', 'Support.Debuff.Tentacle Vulnerability', 0.2, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Triggered 20 times'),
    ('Sunken Artifact', 'Support.Crimson Frenzy', 20, 'aoe', 'fixed', NULL, 'true', 'false', NULL, NULL, 1, 'false', 'At turn start: 2 per Permanent Tentacle, cap 20'),
    ('Swelling Chorus', 'Attacker.Tentacle', 6, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Dimension Shuttle -> 6 Tentacle Gathering'),
    ('Thought Shuttle', 'Support.Enhance', 20, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', ''),
    ('Tilted Scales', 'Support.Aliemus', 3, 'aoe', 'fixed', NULL, 'true', 'false', NULL, NULL, 1, 'false', 'Before turn end'),
    ('Time Scarab', 'Support.Aliemus', 50, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Annihilation, 3-turn CD'),
    ('Tiny Music Box', 'Support.STR Up', 0.045, 'aoe', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, NULL, 1, 'false', 'Battle start'),
    ('Tiny Music Box', 'Support.STR Up', 0.02, 'aoe', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, NULL, 5, 'false', 'Temporary on Exhaust card, up to 5/turn'),
    ('Trigon Prism', 'Support.Draw.Command Card', 1, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Card enters Ultra Space, up to 2/turn'),
    ('True North Compass', 'Support.Draw', 1, 'aoe', 'fixed', NULL, 'true', 'false', NULL, NULL, 1, 'false', 'At turn start'),
    ('Truth Unbound', 'Support.Realm Mastery', 100, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After battle starts'),
    ('Truth Unbound', 'Support.Increase Gain.Counter', 0.1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Awakener and Relic Counter DMG +20%'),
    ('Uncanny Salve', 'Attacker.Poison', 0.3, 'aoe', 'computed', 'occultResearchDepth', 'false', 'false', NULL, NULL, 2, 'false', 'After 2 Rouse'),
    ('Uncanny Salve', 'Support.Keyflare', 100, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Keyflare Rouse'),
    ('Veil of the Nameless Deity', 'Support.Aliemus', 20, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', '4 different Awakeners consecutive, 3-turn CD'),
    ('Vision Corrector', 'Support.Final Damage', 0.15, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'Inaccurate: doesn''t show it is just 5 hits first five attacks each turn'),
    ('Vitality Injection', 'Support.Arithmetica', 1, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', NULL),
    ('Voyager''s Parasol', 'Defender.Heal', 0.1, 'aoe', 'computed', 'esotericResearchDepth', 'false', 'false', NULL, NULL, 2, 'false', 'After 2 Rouse'),
    ('Voyager''s Parasol', 'Support.Keyflare', 100, 'single', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'After Keyflare Rouse'),
    ('Weeping Pipe', 'Support.Base Damage', 0.3, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'All Awakeners Base DMG +30%'),
    ('Yellow Snail', 'Special.All Tentacle Attack', 0.5, 'aoe', 'fixed', NULL, 'false', 'false', NULL, NULL, 1, 'false', 'First Posse each turn, 50% DMG')
)
INSERT INTO public.relic_tag_manifestation (
  relic_id, tag_id, tier, trigger_condition, value_scalar, target_type, kind,
  base_formula, is_accumulating, is_permanent, dependency_stat, instance_count,
  is_ignored, metadata
)
SELECT
  r.id,
  t.id,
  'Silver'::public.relic_tier,
  tr.id,
  v.value_scalar::double precision,
  v.target_type::public.target_type,
  v.kind::public.relic_arg_kind,
  NULLIF(v.base_formula, '')::public.relic_base_formula,
  v.is_accumulating::boolean,
  v.is_permanent::boolean,
  NULLIF(v.dependency_stat, '')::public.all_stats,
  v.instance_count::integer,
  v.is_ignored::boolean,
  v.metadata
FROM rows v
JOIN public.relic r ON r.name = v.relic_name AND r.deleted_at IS NULL
JOIN public.tag t ON t.tag_name = v.tag_name AND t.deleted_at IS NULL
LEFT JOIN public.tag tr ON tr.tag_name = v.trigger_tag AND tr.deleted_at IS NULL
WHERE NOT EXISTS (
  SELECT 1 FROM public.relic_tag_manifestation x
  WHERE x.relic_id = r.id
    AND x.tier = 'Silver'::public.relic_tier
    AND x.deleted_at IS NULL
);
