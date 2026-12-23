# Relic Picker Page — AI Reference

**Status:** maintenance reference for the live `/relic-picker` page (not a plan).
**Scope:** the public relic picker route, its anon data path, relic source-kind engine semantics, the SKeyDB computed-arg formula (including HSR), candidate ranking, and the performance strategy.
**Related:** `.reference/simulator_calculation_pipeline_reference.md` (calculation engine), `.reference/relic_astral_reign_research.md` (relic origins).

> Read this before changing `/relic-picker`. It records decisions and the exact math so you do not have to reverse-engineer them. Where this file and the code disagree, the code wins. Engine internals (`computeReviewTagTotals`, Layer A/B, interactions, tag ids) live in the simulator calculation reference — link to it instead of restating it here.

---

## 1. What the page does

Public (`(public)` route group, anon-readable) tool at `src/app/(public)/relic-picker/page.tsx`.

1. Build a team exactly like Path Carver's Build step (4 slots, wheels, covenants, covenant sub-stat sets, posse, damage-dealer anchors) **without** Load / Next / Save. In-game team **Import** is kept.
2. Run the full Path Carver calculation (see `.reference/simulator_calculation_pipeline_reference.md` §1; not a shortcut) and show **Total Damage**. Every relic belongs to one **Relic Set**; held relics earn set points (Silver 1 / Gold 2 / Cursed 2), and the set's active 3-point / 6-point effect rows are injected into the calculation (§4.1).
3. Rank every eligible next state by **percent increase** to Total Damage. Gold families are offered Silver first, then Gold (replacing Silver; the percent is marginal over the current holdings), then leave the list; Cursed families add once and leave. Holdings are one `(relicId, tier)` per family. Candidate cards also show a compact set hint when the transition unlocks a 3-set or upgrades to a 6-set.

Inputs:

- `Account Level` (1–100, default 50) and `Owned Posse` (1–66, default 50), both clamped.
- `HSR` checkbox: doubles the resolved value of every `relic_tag_manifestation` row whose `kind` is `computed` (applied after the ceil). `fixed` rows are unaffected.

Eligibility: `relic.is_damage = true` AND (`relic.required_realm` is null OR the realm is present in the team's resolved realms after replacement). Selecting is unlimited and non-repeating.

Unsupported awakeners: an awakener with no `awakener_tag_manifestation` rows where `verified = true`. The page fetches a lightweight projection of the ATM table (`awakener_id, verified`, filtered to `verified = true` via the allowlisted public-read query helper) and flags those awakeners as `muted` + a **Not supported** pill in the slot dropdown (still selectable), shows a **Not supported** badge on their card, and renders an amber warning banner when the team contains one. Detection is informational only: `buildSupportedAwakenerIds` feeds `buildPublicAwakenerOptions`; a failed/truncated ATM read passes `null` (nothing greyed); and `buildPublicTeamData` also filters ATMs to `verified = true` for parity with the admin loader.

---

## 2. File responsibility map

| Concern | File |
| --- | --- |
| Page (server, loads options) | `src/app/(public)/relic-picker/page.tsx` |
| Client tool | `src/components/relic-picker/relic-picker.tsx` |
| Public server actions | `src/lib/actions/public-relic-picker.ts` |
| Selection-scoped/catalog/name-map public loaders | `src/lib/public/relic-picker-loader.ts` |
| Allowlisted → `TeamData` builder + option builders + relic catalog | `src/lib/public/relic-picker-data.ts` |
| Relic computed-arg formula + account curve | `src/lib/path-carver/relic-research-curve.ts` |
| Relic `Manifestation` injector + effect signature/grouping + Relic Set points/rows/summaries/hints + `buildRelicSetCards` view model | `src/lib/path-carver/relic-manifestations.ts` |
| Bundled SKeyDB set descriptions (lookup, `[ArgN]`/computed resolution, keyword tokens, fallback view) | `src/lib/path-carver/relic-set-descriptions.ts` + generated `src/lib/assets/maps/relic-set-descriptions.json` (by `scripts/generate-skeydb-relic-sets.ts` / `npm run generate:skeydb-relic-sets`) |
| Sidebar `Relic Sets` panel + set cards UI | `src/components/relic-picker/relic-set-cards.tsx` |
| Pure tier holdings/transitions + tier-aware keys | `src/lib/path-carver/relic-holdings.ts` |
| Negligible `(relicId, tier)` tracking helpers | `src/lib/path-carver/relic-negligible.ts` |
| Baseline + per-candidate ranking (+ cache + complete-change grouping) | `src/lib/path-carver/relic-candidates.ts` |
| Ranking Web Worker + client hook | `src/components/relic-picker/relic-ranking.worker.ts`, `src/components/relic-picker/use-relic-ranking.ts` |
| Relic tooltip rows (resolved value + tag name) | `src/lib/path-carver/relic-tooltip.ts` |
| Relic → SKeyDB deep link | `src/lib/assets/skeydb-relic-link.ts` + generated `src/lib/assets/maps/relic-skeydb-links.json` (by `scripts/generate-skeydb-asset-maps.ts`) |
| SKeyDB commit pins (assets vs Relic Set descriptions) | `src/lib/assets/skeydb-base.ts` (`SKEYDB_COMMIT`, `SKEYDB_RELIC_SETS_COMMIT`) |
| Damage-relevance closure (gated) | `src/lib/path-carver/damage-relevance.ts` |
| `tag.is_damage_relevant` generator | `scripts/sync-tag-damage-relevance.ts` (`npm run sync:damage-relevance`) |
| Smoke checks | `scripts/smoke-relic-formula.ts`, `scripts/smoke-damage-relevance.ts`, `scripts/smoke-damage-relevance-real.ts`, `scripts/smoke-relic-ranking-shards.ts`, `scripts/smoke-relic-picker-data.ts` (includes bundled descriptions + set-card builder + zero-row family coverage) |

---

## 3. Public data path (anon, no admin runtime)

A truly public page cannot use `loadTeamData` / `getSimulatorGearOptions` (admin-gated, `createAdminClient`). Instead:

- `loadPublicRelicPickerTeamData(selection)` validates the selection (max 4 slots, positive integer ids) before any read, then `loadPublicTeamCatalogForSelection` in `src/lib/public/relic-picker-loader.ts` uses selection-scoped reads via `fetchPublicTableQuery` (anon + RLS; projection/filters/pagination) plus the cached shared small tables (realm/RTM/tag/default interactions/copy groups/local interactions) to assemble only the needed `PublicTeamCatalog` subset. It returns `{ teamData }` (no relics, no relic catalog).
- `loadPublicRelicCatalog()` is a separate action that reads only `relic`, `relic_set`, `relic_tag_manifestation`, `relic_set_tag_manifestation`, and referenced `tag` rows live from Supabase (fresh per page mount) and returns a `RelicCatalog = { entries, sets }` bundle. Team edits do not resend the catalog; the client retries on catalog load error.
- `importTeamCodePublic(code)` validates code wrappers/length before any read, loads live id→name maps for only `awakener`/`wheel`/`covenant`/`posse`, and decodes with the bundled trimmed SKeyDB lineup catalogs generated at `SKEYDB_COMMIT` (`src/lib/team-import/generated/skeydb-lineup-catalogs.json`; no request-time GitHub fetch).
- `buildPublicTeamData(selection, catalog)` maps those rows to the engine's `TeamData` (mirrors `src/lib/team-data/load-team-data.ts`, and `src/lib/public/solo-awakener-totals.ts` for the mapping style). Base team data never contains relics. `TeamData`/`Manifestation` field semantics are in `.reference/simulator_calculation_pipeline_reference.md` §2.
- `buildPublicAwakenerOptions` / `buildPublicGearOptions` produce the exact shapes `BuildStep`/`AwakenerSlotRow` expect.
- The client injects relics and runs the math locally (no per-pick server calls, no rate-limit pressure).

Security: only tables/columns in `src/lib/public-read/allowlist.ts` are read. `covenant_stat_set` was added there (and granted to anon via a migration) because covenant sub-stat sets contribute base stats. `relic_set` and `relic_set_tag_manifestation` were added for Relic Sets (`relic.relic_set_id` is also in the `relic` projection); timestamps stay out of public projections. Do not read arbitrary columns; expand the allowlist + RLS deliberately.

---

## 4. Relic engine semantics

Relic rows are a dedicated `sourceKind: "relic"` and behave like realm rows (owner buckets in `.reference/simulator_calculation_pipeline_reference.md` §3.5; Layer A gate and interaction immunity in §4 / §6.2 / §10):

- **Affect others**: they stay in the Layer A provider pool and emit aftereffects, so they can amplify/convert other tags via `tag_default_interaction`.
- **Never affected**: `isInteractionImmuneSubject` returns true for relic rows, so no inbound `tag_default_interaction` ever scales a relic's own value. This is what keeps a relic's contribution from being inflated by awakener tags.

Where this is wired:

- `src/lib/team-data/types.ts` — `ManifestationSourceKind` includes `"relic"`.
- `src/lib/path-carver/effective-value-scalar.ts` — `isInteractionImmuneSubject`.
- `src/lib/path-carver/manifestation-apply.ts` — skips the `Attacker.*` damage-dealer gate for relic (relics have no owning awakener).
- `src/lib/path-carver/apply-interactions.ts` — owner key `"relic"`, source label, and owner→synthetic/id helpers (aftereffect stacks, tentacle pools, Active-Damage-to-Bleed).
- `src/lib/path-carver/all-tentacle-attack.ts` / `hit-tentacle-attack.ts` — owner-key parity for tentacle synthetics.
- `src/lib/path-carver/awakener-base-stats.ts` — `Special.Increase Base *` recipients treat relic like realm (team-wide).

Relic rows are injected by `buildRelicManifestations`, which sets `requiredRealmId` from `relic.required_realm` so the whole relic gates as a unit. `dependency_stat` is passed through: `team_max_hp` scales off team Max HP; other stats would scale off an owner awakener (none for relics). No current relic rows use a non-`team_max_hp` dependency (the only one, Rusty Lancet, is soft-deleted). Dependency-scaling precision is in `.reference/simulator_calculation_pipeline_reference.md` §3.1.

`relic_tag_manifestation.is_ignored` marks a negligible row. It is filtered in `buildPublicRelicCatalog` (allowlisted column), so ignored rows reach neither the engine nor the tooltip. A relic whose rows are **all** ignored stays eligible and ranks at `+0.00%`. The same filter applies to `relic_set_tag_manifestation.is_ignored` set rows.

`npm run smoke:relic-formula` asserts both "affects others" and "not affected" with a posse control.

### 4.1 Relic Sets

`relic_set` (`id`, `name` unique, `is_damage`, `required_realm1/2`) and `relic.relic_set_id` live in migration `20261223140000_add_relic_sets.sql`; the 16 sets use latest SKeyDB display names (Supremacy, Dominion, Discernment, …) and every relic is mapped from SKeyDB `setMemberships` (migration aborts if any relic is unmapped before `SET NOT NULL`). `relic_set_tag_manifestation` mirrors `relic_tag_manifestation` with `relic_set_id` + `relic_requirement` (3 / 6) replacing `relic_id` + `tier`; RLS/grant pattern is anon SELECT alive rows.

Point/gating rules (pure helpers in `relic-manifestations.ts` / `relic-holdings.ts`):

- **Points:** for each held relic that passes its own `required_realm1/2` gate via `realmRequirementMet`, add `Silver = 1`, `Gold = 2`, `Cursed = 2` to the set named by `entry.relicSetId`. A Gold upgrade adds +1; Cursed counts 2. Set points still accumulate even when `relic_set.is_damage = false` or the set's realm gate is unmet.
- **Set effect gating:** `is_damage = false` or an unmet `relic_set.required_realm1/2` excludes that set's effect rows from the calculation.
- **Non-damage relic own rows:** `is_damage = false` relics are support/set-point-only. Their own `relic_tag_manifestation` rows are never injected into the damage calculation, even if they target a damage-relevant tag; they still contribute set points (and can therefore activate a damage set's 3/6-point effect). Only held `is_damage = true` relic rows plus active damage-set rows enter the engine.
- **Replacement:** below 3 points no bonus; otherwise pick the exact highest `relic_requirement <= points` (so 6 replaces 3 and never stacks; a 6-point bonus with no representable rows does not fall back to 3).
- **Row injection:** set rows resolve with the same `resolveRelicValueScalar` / per-trigger ceil × `instance_count` folding as relic rows (`buildActiveRelicSetManifestations`), use `sourceKind: "relic"`, `sourceName` = set name, realm ids from the set, and collision-safe ids `9_000_000 + row.id`. `relic_set_tag_manifestation.metadata` stores a short effect label/description.
- **Seed omissions:** only representable clauses use existing MotherTree tags; abstract clauses are omitted until DB review (Dominion `{Ascension}`, Origin 33% Insight chance, Argent 33% Posse chance).

UI:

- **Sidebar `Relic Sets` panel** (sticky right column on `lg+`, stacks below the left column on mobile; team selection now sits above the warning/results area, not inside the sidebar) lists every realm-available set for the current team via `buildRelicSetCards` (`relic-manifestations.ts`): points desc → held relic count desc → name asc. Sets failing the set-level realm gate are hidden with a footer note (`{hiddenSetCount} sets unavailable for this team's realms`, hidden names in the title). No team / team loading shows the prompt instead of cards.
- **Each set card** shows name, point pill (`min(points, 6)/6 pts`; actual `N pts` above 6), status pill (`6-set active` / `3-set active` / `Next 3-set` / `No bonus yet`; `Effect off` for `is_damage = false` or unmet realm gate), 6-segment progress bar (capped at 6), and stacked 3/6-point effect rows from the bundled SKeyDB descriptions (`relic-set-descriptions.ts`; active breakpoint highlighted, 3-point row dimmed with `Replaced at 6 pts` when 6 is active). Computed args (Execution) resolve live from Account Level / Owned Posse / HSR with a `Scaled for Lv X · Posse Y [· HSR]` note; keyword tokens render as clean styled text. Sets with disabled effects keep full descriptions plus `Not included in the damage calculation (support set).` Missing bundled entries fall back to per-row `metadata` labels or `Description unavailable.`.
- **Relic strip per card**: all catalog families in the set (damage + support), selected/held first in color, unselected after greyed out. Clicking selects/upgrades (`advanceRelicHolding`); held Silver upgrades to Gold, held Gold/Cursed is terminal; a hover/focus/touch `×` step-down calls `deselectRelicHolding` (Gold → Silver, Silver/Cursed removed). Selected tiles carry no ring/tier badge, and realm-unmet tiles carry no lock overlay; they stay visible, dimmed, and disabled (`Requires {Realm} realm` tooltip/aria). Support relics are selectable for set points (not ranked by the sweep; `computeEligibleRelicCandidates` stays damage-only, and their own rows stay out of the damage calculation) and noted in their tooltip/aria (`own effect excluded from damage calculation; counts toward set points only`, no dot or legend marker). Zero-row families (Rusted Saw, Rusty Lancet) are included by `groupRelicManifestations` with empty tier variants, selectable for set points, and show `No modeled effect data — counts toward set points.`. Right-click opens SKeyDB at the resolved tier. Cards/tiles stay disabled while `rankingBusy`. The sidebar panel and its sticky header use opaque cream backgrounds so scrolling cards do not show through the header.
- **Ranked / negligible / selected cards** show the owning set name as a caption and include `Set: <name>` in their tooltip/title and aria-label.
- **Candidate hints** are computed from current vs candidate resulting holdings: crossing 3 points shows `Unlocks <Set> 3-set`; crossing 6 from ≥3 points shows `Upgrades <Set> 6-set`. Silver → Gold can cross a threshold (+1 point). Hints render under ranked/selectable/negligible cards and are included in the card title/aria-label. Support sets (`is_damage = false`) still emit hints because their breakpoints unlock in-game; only sets whose realm gate is unmet emit no hints. Hints are derived from current holdings in the component (not the sweep), so picking a support relic in a non-damage set updates them without invalidating the damage ranking.

---

## 5. Computed-arg formula (SKeyDB)

Source: `dansa/SKeyDB` commit `c8c05ed07db583ab1dbc9930080236a9799c9c20`, `src/data/public-v3/metadata/gameplay-math.json` (curve) and `src/domain/public-description-args.ts` (semantics). Vendored in `relic-research-curve.ts`.

Let `L = clamp(accountLevel, 1, 100)`, `P = clamp(ownedPosseCount, 0, 66)`, `bonus = min(99, min(P, 33) * 1 + max(P - 33, 0) * 2)` (SKeyDB `archiveMark`), `posseMult = 1 + bonus / 100`, `vs = relic_tag_manifestation.value_scalar` (the SKeyDB **per-trigger** multiplier), `n = relic_tag_manifestation.instance_count` (the row's max trigger count).

- `fixed` → `vs` (never doubled by HSR; `n` is ignored)
- `accountStageGrowth` → `ceil(stageGrow[L] * vs)`
- `esotericResearchDepth` → `ceil(stageGrow[L] * posseMult * vs)`
- `occultResearchDepth` → `ceil(stageGrow[L] * accountDamagePower[L]/100 * posseMult * vs)`
- HSR → the resolved `computed` value **doubled after the ceil** (e.g. Crimson Brooch at L=81, P=50: `ceil(1074 x 1.67 x 0.14) = 252` → `504` with HSR).

`buildRelicManifestations` folds the trigger count into the engine scalar (`valueScalar = ceil(base * vs) * n`, `Manifestation.instanceCount = 1`), so a computed row's total is `ceil(base * vs) * n` — the game grants an integer amount per trigger, then sums. It is **not** `ceil(base * vs * n)`: folding the count before the ceil loses up to `n - 1` points. The fold happens there rather than on `Manifestation.instanceCount` because the interaction pass seeds a modifier's value from the manifestation scalar alone; `instanceCount` only scales its final post-pass contribution, which would make a relic under-contribute whenever it amplifies another tag (e.g. `Support.STR Up` → `Attacker.Active Damage`).

`posseMult` is 1.67 at P=50 (1% for the first 33 posses, 2% for each beyond) and caps at 1.99 from P=66. `accountDamagePower` changed for levels 61-100 (L50 stays 206); `stageGrow` is unchanged.

The research notes' `Resolved default` lines are **per trigger**. At L=50, P=50, no HSR: Arcana Archive 203 x3 = 609, Arcana Relic 405 x3 = 1215, Blessed Blood 82, Deceased's Chrono 843 x3 = 2529, Neurotoxin 1349, Nettle Vest 675, Uncanny Salve 1012 x2 = 2024, Voyager's Parasol 164 x2 = 328, Crimson Brooch 115, Highest Honor 246, Iron Lock 62 x4 = 248, Filigree Agate 15 x15 = 225, Silent Prelude 13 x15 = 195. At L=87, P=56 (base 2035.23): Filigree Agate `ceil(2035.23 * 0.0175) = 36` x15 = 540; Silent Prelude `ceil(2035.23 * 0.015) = 31` x15 = 465. The research notes `.reference/relic_astral_reign_research.md` list all origins.

If you change the formula, update `relic-research-curve.ts` and the expected table in the smoke script together.

---

## 6. Ranking and performance

`computeRelicRanking` (in `relic-candidates.ts`):

- Baseline = engine total for `teamData` + current tier-aware holdings of `is_damage = true` relics (each held relic at its held tier only) + active damage-set effect rows for the current holdings. Non-damage relic own rows are excluded; their holdings still count toward set points.
- Each eligible candidate is evaluated as the team with its state advanced: unowned Gold → Silver added; held Silver → Gold replacing Silver (never both); Cursed → added, including active set effect rows for the resulting holdings. `percentIncrease` is always relative to the current baseline, so upgrades are true marginal effects over Silver.
- `relic_tag_manifestation.tier` (`Silver`/`Gold`/`Cursed`) owns each variant's rows. Gold families require both Silver and Gold variants; Cursed requires only Cursed. Set rows live in `relic_set_tag_manifestation` keyed by `relic_requirement` (3 / 6) and are selected by §4.1.
- Candidates with identical complete changes (same removed + added resolved manifestations **and** same removed + added active set manifestations from before/after holdings) are grouped (`relicCandidateChangeSignature` / `groupRelicCandidatesByEffect` in `relic-manifestations.ts`): only the representative is evaluated and its total is shared. Each ranked row carries `candidateKey`, `tier`, `replacedTier`, `groupSize`, and `representativeKey`. Upgrades adding the same Gold effect but replacing different Silver effects, or identical relic-row changes crossing different set thresholds, are never grouped.
- Cache keys / `outputsKey` include `relicCatalogIdentity(catalog)` (entries + set definitions + set rows) via `relicRankingOutputsKey(inputs, catalog)`; total-cache and mirror entries are keyed by `outputsKey|relicDamageStateKey(...)`. The damage-state key contains only tier-aware held `is_damage = true` relic ids plus the resolved active damage-set rows (`relicDamageStateKey` in `relic-manifestations.ts`), so set membership/set-row edits cannot serve stale totals and a support pick that does not change damage state reuses cached totals. Stale/current checks use `relicRankingStateKey`, which also includes damage-set points so a support pick that changes future candidate breakpoints still invalidates the displayed ranking.
- The worker protocol `init` message carries the full `RelicCatalog` bundle (`entries` + `sets`); sharding/parallel parity (`smoke:relic-ranking-shards`) is unchanged.
- Sorted by percent desc.

### 6.1 Why the sweep is expensive

The engine is **not** cheap per relic: `computeReviewTagTotals` walks the full interaction fixpoint (see `.reference/simulator_calculation_pipeline_reference.md` §1 / §3.4 / §6), and the sweep re-runs it for the baseline plus every candidate. The catalog now holds 112 relic families, so a single pick is ~1 baseline + tens of candidate engine runs (measured ~0.4–1.0 s each: ~23 s for a 32-candidate 4-awakener team, ~36 s for a fully geared team). Picking relics one by one is roughly `Σk` runs across the session. Running that synchronously on the main thread froze the page.

### 6.2 Performance strategy (current)

- Page ships only option lists; team `TeamData` is one cached anon action call per team/posse change, debounced 400 ms.
- **Worker pool**: `useRelicRanking` creates a persistent pool of `min(hardwareConcurrency - 1, 8)` module workers. `relic-ranking.worker.ts` receives `init` (team, once per team) then `rankChunk` messages and evaluates only its assigned candidate ids. `applyInteractionsForTeamData` runs with `collectSteps: false` from the ranking path.
- **Shard/fragment math**: `relic-candidates.ts` exposes the sweep as pure helpers — `createRelicRankingContext`, `computeEligibleRelicEntries`, `computeRelicCandidateTotals`, `compareRelicRankingRows`. `computeRelicRanking` is the sequential composition (fallback + Node smokes). Candidates are balanced across workers by manifestation count (longest-processing-time first); the baseline rides on the least-loaded chunk.
- **Effect grouping**: before sharding, eligible relics are grouped by resolved complete-change signature (`relicCandidateChangeSignature` / `groupRelicCandidatesByEffect`, including before/after active Relic Set manifestations); only one representative per group is sent to the workers and the returned total is expanded to every member (all member keys go into the mirror cache). This skips redundant engine runs for relics that resolve to the same effect set — including many that become identical once negligible `is_ignored` rows are dropped — while keeping set-threshold crossings separate.
- **Main-thread mirror cache**: the hook keeps `outputsKey|damageStateKey → total` (where `outputsKey` includes inputs + catalog identity and `damageStateKey` ignores non-damage relic own rows) for every returned baseline/candidate, so a just-picked damage relic becomes the next baseline, remove/re-add is free, and a support pick that does not change damage state hits the cache without starting an engine job.
- **Atomic results**: partial chunk results are never rendered; the engine's rows are published only when the whole sweep settles, so the loader overlay covers the expanded panel for the entire run. `progress {done,total}` still updates the counter mid-sweep (chunks only call `reportProgress`, not a live result publish). Add buttons stay disabled until the sweep settles.
- **Manual mode**: the hook tracks `inFlight` explicitly instead of inferring "computing" from a context mismatch; a running sweep queues only the latest pending request (queue-collapse). Only the newest sweep generation is applied.
- `totalsOnly` threads `collectSteps: false` into the engine, which skips all debug `steps` object construction (values unchanged; see the `steps` field in `.reference/simulator_calculation_pipeline_reference.md` §1). Default remains `true` for Review Tags.
- Fallback: if the browser lacks `Worker` (or construction throws), the hook runs the sequential `computeRelicRanking` on the main thread so behavior is unchanged.

### 6.3 Manual "Calculate" mode

The Relic Impact panel header has an **Auto-update** toggle (default on, persisted in `mt.relic-picker.inputs`). With it off, `useRelicRanking` ignores context changes for sweeps and only sweeps when `recalculate()` is called; the component shows a **Calculate** button (only in manual mode) and keeps the last Total Damage visible with a stale note until pressed. The hook tracks `inFlight` explicitly (instead of inferring "computing" from a context mismatch) so manual idle does not spin forever, and exposes `stale` so the UI can mark old results.

In manual mode the **selectable candidate list** still updates immediately from the current team/holdings via `computeRelicCandidateStructure` (`createRelicRankingContext` + `computeEligibleRelicCandidates` + effect grouping, no engine sweep). This keeps tier transitions usable (Silver → Gold appears, deselecting brings the removed option back) and also shows the list before the first Calculate. While the result is stale (or before any sweep), every percentage is blanked (`null` → `—`), the baseline Total Damage stays at the last calculated value, and the sweep only runs on Calculate. `upToDate` is exposed so Calculate stays enabled until the current context has a settled result.

### 6.4 Damage-relevance prefilter (gated OFF)

`damage-relevance.ts` computes the reverse closure from the seven `DAMAGE_CHANNEL_TAGS` over `tag_default_interaction` (rulebook in `.reference/simulator_calculation_pipeline_reference.md` §7), plus explicit `DAMAGE_SEED_TAG_IDS` for the code-driven synthetic hops (base-stat transfers, death resist, keyflare→posse, base tentacle, hit tentacle/TDU/crit, birth ritual, AD→bleed, trigger causes, copy providers). A generated mirror lives on `public.tag.is_damage_relevant` / `damage_relevance_reason` (`npm run sync:damage-relevance`; migration `20260917000000_add_is_damage_relevant_to_tag.sql`). The mirror is **not** read at runtime.

`DAMAGE_RELEVANCE_FILTER_ENABLED` in `relic-candidates.ts` is **false**. The closure is not yet a safe superset: `npm run smoke:damage-relevance-real` showed a manifest's *presence* couples tags outside the modifier→target graph (removing an irrelevant `Defender.Shield.Fixed` base changed `Attacker.Active Damage.Strike` through the owner/pool machinery). Enable it only after the closure models those couplings and the real-data parity smoke passes with the flag on. `smoke:damage-relevance` documents the intended closure rules and synthetic parity.

`smoke:damage-relevance-real` guards the enabled ranking path: it loads a real team and asserts `computeRelicRanking` baseline and every eligible relic total equal an unfiltered engine run.

### 6.5 Negligible relics (threshold)

The Relic Impact panel is paired with a **Negligible** panel holding a `Ignore ≤ N%` number input (0–100, default 1, persisted as `negligiblePercent` in `mt.relic-picker.inputs`). It is a session-only sweep filter, not a catalog property (contrast `relic_tag_manifestation.is_ignored`, §4/§7).

- After each finished sweep the hook records every evaluated `(relicId, tier)` candidate's Total Damage % (`knownPercentRef`). Any eligible candidate whose known percent is `<= negligiblePercent` is moved to the Negligible panel, rendered icon-only (still clickable to add, still right-click SKeyDB, with the owning set name caption/tooltip line like ranked cards), and excluded from subsequent sweeps: `startSweep` neither seeds them from the mirror cache nor sends them to the workers, and `progress.total` excludes them.
- Advancing/stepping down a relic clears its obsolete tier classification so the new next state is evaluated normally (a negligible Silver never hides its Gold upgrade). `null` percents (no damage dealer / zero baseline) are never classified.
- The set is **part of the sweep** but not part of `relicValueInputsKey`/`outputsKey` or the worker `inputs`: it lives in `RequestContext.negligiblePercent` for `contextMatches`/`stale` and in the sweep-trigger deps (so changing the input re-sweeps; lowering it returns relics to the main list, seeded from the mirror cache when still present). It is applied before sharding, so the worker protocol and `smoke:relic-ranking-shards` parity are unchanged.
- `useRelicRanking` clears `knownPercentRef` + `negligible` only when `teamCompositionKey` (the awakener lineup, `slots.map(s => s.awakenerId)`) changes. Wheel/covenant/posse/enlightenment/DD/account-level/HSR changes keep the set — gear changes therefore still skip previously-negligible relics.
- First sweep after a lineup change (or Import) is full. Manual mode applies threshold changes on the next Calculate (they mark results stale via `RequestContext`).

---

## 7. Extending

- Add a relic: no code change needed; `is_damage` + `required_realm1/2` drive eligibility, and `relic.relic_set_id` must reference a `relic_set` row. Ensure its `relic_tag_manifestation` rows resolve via the formula: `value_scalar` is the **per-trigger** multiplier and `instance_count` is the row's max trigger count (default 1). Rows carry `tier` (`Silver`/`Gold`/`Cursed`); Gold families need both Silver and Gold rows/confirmed values, Cursed families need only Cursed. **Zero-row families** (no `relic_tag_manifestation` rows at all) are kept in the catalog with empty tier variants so they remain selectable for set points (e.g. Rusted Saw, Rusty Lancet); partial families (some tiers present, a required tier missing) are still excluded. Non-damage relics are selectable in set cards for set points but stay out of the damage ranking sweep (`computeEligibleRelicCandidates` filters `entry.isDamage`); their own rows are also excluded from the baseline/candidate manifestations, while their holdings still contribute set points and can trigger a damage set's breakpoint effects.
- Add/edit a set: manage `relic_set` (`name` unique, `is_damage`, optional `required_realm1/2`) and `relic_set_tag_manifestation` rows keyed by `relic_requirement` (3 / 6) from the Admin Dashboard pages `/tables/relic_set` and `/tables/relic_set_tag_manifestation` (configured in `src/lib/schema-config.ts`); seed rows in a migration (no ad-hoc scripts). Prefer existing tags, mirror relic row conventions (`kind`/`base_formula`/`value_scalar` per trigger/`instance_count`/`is_accumulating`/`dependency_stat`), omit unrepresentable mechanics rather than faking a tag, and set `is_ignored = true` to drop a row from the catalog. The picker catalog projection/allowlist already covers the set tables; catalog identity automatically invalidates caches on edits.
- Bundled set descriptions: the sidebar's full 3/6-point text, keyword tokens, and computed-arg values come from the generated `src/lib/assets/maps/relic-set-descriptions.json` snapshot of SKeyDB `src/data/public-v3/indexes/relic-sets.json` (pinned by `SKEYDB_RELIC_SETS_COMMIT` in `skeydb-base.ts`; no runtime SKeyDB fetch). After bumping that pin (bump `SKEYDB_COMMIT` together when refreshing all SKeyDB data), run `npm run generate:skeydb-relic-sets` and commit the refreshed JSON. Set lookup is normalized by `relic_set.name`, so a renamed/new set without a bundled entry degrades to per-row `metadata` labels or `Description unavailable.` — edit the bundled snapshot or add the set to SKeyDB and regenerate; the damage calculation still uses the DB `relic_set_tag_manifestation` rows, not the display snapshot.
- New `base_formula`: extend `RelicBaseFormula` and `resolveRelicValueScalar`, then add a smoke case.
- Ignore a negligible row: set `relic_tag_manifestation.is_ignored = true` (admin inline edit). It is dropped in `buildPublicRelicCatalog` (engine + tooltip). Relics made fully ignored stay listed at `+0.00%` and group with any other zero-effect relic.
- Show a per-channel breakdown: `computeTotalDamage` already returns `byChannel`; the page currently shows only the total.
- Relic card tooltip + SKeyDB link: `relicCardMeta` in `relic-picker.tsx` precomputes each `(relicId, tier)` card's multi-line `<resolved value> <formatSearchTagLabel(tag_name)>` text (multi-trigger rows render `<per-trigger> × <instance_count> = <total>`) and a right-click deep link (`resolveSkeydbRelicUrl`) for the candidate/held tier. Ranking cards and held chips use the existing tier backgrounds (`RelicTile`). Percent rows (`tag.is_percent` or `dependency_stat = enemy_max_hp`) render `value×100%` via `formatTooltipValue`, mirroring `formatValueDisplay` on the Search page. It uses the engine's own `resolveRelicValueScalar` (per trigger) × `instance_count` and is display-only — it never touches `computeReviewTagTotals` or the worker sweep. Regenerate `relic-skeydb-links.json` with `npm run generate:skeydb-assets` (also run by `npm run sync:skeydb-assets`) after bumping the SKeyDB pin or relic names.
- Persisting holdings / sharing: keep it client-side unless a plan is amended.

---

## 8. Editor gotchas

- Do not reuse `loadTeamData` (admin) for this public page.
- Do not use `sourceKind: "posse"` for relics — posse is not interaction-immune and the value would be amplified.
- `teamData.tagsById` is shared; `ensureRelicTags` only fills missing stubs.
- `is_ignored` is enforced only in `buildPublicRelicCatalog` (for both relic and set rows); the engine itself does not skip ignored rows. Any new relic consumer must filter/group the same way.
- Set rows use the same `sourceKind: "relic"` semantics as relics; keep set manifestation ids in the `9_000_000 + row.id` band (`relicSetManifestationId`) so they never collide with relic row ids or negative synthetic ids.
- Do not enable `DAMAGE_RELEVANCE_FILTER_ENABLED` while `npm run smoke:damage-relevance-real` fails with it on — see §6.4.
- Keep `tag.is_damage_relevant` in sync with the interaction graph by re-running `npm run sync:damage-relevance` after editing `tag_default_interaction`.
- `typecheck` is only run on explicit request (see `AGENTS.md`); verify with `npm run smoke:relic-formula`, `npm run smoke:relic-picker-data`, `npm run smoke:relic-ranking-shards`, `npm run smoke:damage-relevance`, `npm run smoke:damage-relevance-real`, and `npm run lint`. Relic Set smoke coverage lives in `scripts/smoke-relic-formula.ts` (points Silver 1 / Gold 2 / Cursed 2, 3/6 replacement, set realm + `is_damage` gating, non-damage own-row exclusion, damage-state/ranking-state cache keys and support-pick cache reuse, ranking baseline/candidate set effects, grouping threshold separation) and `scripts/smoke-relic-picker-data.ts` (zero-row vs partial family variants, `buildRelicSetCards` realm filtering/sorting/points/held ordering, bundled description lookup + Execution resolved values 26/77 normal and 52/154 HSR at Lv 50 / Posse 50 + token stripping + missing-description fallback).
