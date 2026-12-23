"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RelicTier } from "@/lib/assets/relic-tier-backgrounds";
import {
  buildRelicCandidate,
  compareRelicRankingRows,
  computeEligibleRelicCandidates,
  computeRelicCandidateStructure,
  computeRelicRanking,
  createRelicRankingContext,
  relicRankingOutputsKey,
  relicRankingStateKey,
  type RelicCandidate,
  type RelicRankingResult,
  type RelicRankingRow,
  type RelicTotalCache,
} from "@/lib/path-carver/relic-candidates";
import {
  applyRelicCandidate,
  relicCandidateKey,
  sortRelicHoldings,
  type RelicCandidateRef,
  type RelicHolding,
} from "@/lib/path-carver/relic-holdings";
import {
  changedRelicIds,
  clearKnownRelicPercentsForRelics,
  deriveNegligibleRelicRows,
  isNegligibleRelicCandidate,
  recordKnownRelicPercents,
  type RelicNegligibleRow,
} from "@/lib/path-carver/relic-negligible";
import {
  groupRelicCandidatesByEffect,
  relicDamageStateKey,
  type RelicCatalog,
} from "@/lib/path-carver/relic-manifestations";
import type { ManifestationApplyContext } from "@/lib/path-carver/manifestation-apply";
import type { TeamData } from "@/lib/team-data/types";
import type {
  RelicRankingInputs,
  RelicRankingWorkerRequest,
  RelicRankingWorkerResponse,
} from "@/components/relic-picker/relic-ranking.worker";

type UseRelicRankingArgs = {
  teamData: TeamData | null;
  relicCatalog: RelicCatalog | null;
  damageDealerAwakenerIds: readonly number[];
  holdings: readonly RelicHolding[];
  accountLevel: number;
  ownedPosseCount: number;
  hsr: boolean;
  /**
   * When false, the sweep only runs on demand through `recalculate`; team,
   * selection, and input changes do not trigger a recompute.
   */
  autoUpdate: boolean;
  /**
   * Candidates whose known Total Damage % is at or below this value are moved to
   * the Negligible section and skipped in later sweeps. `0`–`100`.
   */
  negligiblePercent: number;
  /**
   * Identity of the awakener lineup. When it changes, known relic percentages
   * and the Negligible set are cleared so the sweep is recalculated in full.
   */
  teamCompositionKey: string;
};

/** Identity of the team + holdings + inputs a ranking was computed for. */
type RequestContext = {
  teamData: TeamData;
  relicCatalog: RelicCatalog;
  damageDealerAwakenerIds: readonly number[];
  /** Damage state + damage-set points; ignores support picks that cannot affect results. */
  rankingStateKey: string;
  inputsKey: string;
  negligiblePercent: number;
};

type RankingOutcome = {
  context: RequestContext;
  result?: RelicRankingResult;
  error?: string;
};

type SweepPlan = {
  generation: number;
  context: RequestContext;
  applyContext: ManifestationApplyContext;
  holdings: readonly RelicHolding[];
  inputs: RelicRankingInputs;
  outputsKey: string;
  eligible: RelicCandidate[];
  /** member candidateKey → group size (candidates sharing its complete change). */
  groupSizeByKey: Map<string, number>;
  /** member candidateKey → representative candidateKey. */
  representativeOf: Map<string, string>;
  /** representative candidateKey → member candidateKeys. */
  membersByRepresentative: Map<string, string[]>;
  /** member candidateKey → resulting total. */
  rows: Map<string, number>;
  baselineTotal: number | null;
  outstanding: number;
  /** Candidate count shown in progress (excludes skipped negligible candidates). */
  progressTotal: number;
  /** Awakener lineup this sweep was started for; guards late stale results. */
  teamCompositionKey: string;
};

type SweepRequest = {
  context: RequestContext;
  holdings: readonly RelicHolding[];
  inputs: RelicRankingInputs;
};

export type RelicRankingProgress = {
  done: number;
  total: number;
};

export type { RelicNegligibleRow };

/** Ranking surface to render: totals/percentages may be frozen in manual mode. */
export type RelicRankingDisplay = {
  eligible: RelicCandidate[];
  baselineTotal: number | null;
  ranked: RelicRankingRow[];
};

export type RelicRankingState = {
  ranking: RelicRankingDisplay | null;
  /** True while a ranking for the current team/holdings is in flight. */
  computing: boolean;
  /** True when the displayed ranking predates the current team/holdings. */
  stale: boolean;
  /** True when the current team/holdings/inputs match a settled result. */
  upToDate: boolean;
  /** Recompute the ranking for the current team/holdings on demand. */
  recalculate: () => void;
  /** Eligible candidates evaluated so far in the in-flight sweep. */
  progress: RelicRankingProgress | null;
  error: string | null;
  /** Candidates skipped because their known impact is at or below the threshold. */
  negligible: RelicNegligibleRow[];
};

const MAX_WORKERS = 8;

function workerCount(): number {
  if (typeof navigator === "undefined") return 1;
  const hc = navigator.hardwareConcurrency;
  if (hc == null || hc < 2) return 1;
  return Math.max(1, Math.min(MAX_WORKERS, hc - 1));
}

function inputsKeyOf(
  accountLevel: number,
  ownedPosseCount: number,
  hsr: boolean,
): string {
  return `${accountLevel}:${ownedPosseCount}:${hsr ? 1 : 0}`;
}

function contextMatches(
  context: RequestContext,
  current: RequestContext,
): boolean {
  return (
    context.teamData === current.teamData &&
    context.relicCatalog === current.relicCatalog &&
    context.damageDealerAwakenerIds === current.damageDealerAwakenerIds &&
    context.rankingStateKey === current.rankingStateKey &&
    context.inputsKey === current.inputsKey &&
    context.negligiblePercent === current.negligiblePercent
  );
}

function buildRanking(plan: SweepPlan): RelicRankingResult {
  const baseline = plan.baselineTotal ?? 0;
  const ranked: RelicRankingRow[] = [];
  for (const candidate of plan.eligible) {
    const total = plan.rows.get(candidate.candidateKey);
    if (total == null) continue;
    ranked.push({
      entry: candidate.entry,
      tier: candidate.tier,
      replacedTier: candidate.replacedTier,
      candidateKey: candidate.candidateKey,
      total,
      percentIncrease:
        baseline > 0 ? ((total - baseline) / baseline) * 100 : null,
      groupSize: plan.groupSizeByKey.get(candidate.candidateKey),
      representativeKey:
        plan.representativeOf.get(candidate.candidateKey) ??
        candidate.candidateKey,
    });
  }
  ranked.sort(compareRelicRankingRows);
  return { eligible: plan.eligible, baselineTotal: baseline, ranked };
}

function negligibleRowKey(row: RelicNegligibleRow): string {
  return relicCandidateKey({
    relicId: row.entry.relicId,
    tier: row.tier,
    replacedTier: row.replacedTier,
  });
}

/**
 * Runs the per-candidate engine sweep across a persistent pool of Web Workers
 * so the main thread never blocks. Candidates are sharded, each worker keeps its
 * own total cache, and the main thread mirrors returned totals keyed by the
 * resulting tier-aware holdings so the just-picked state becomes the next
 * baseline for free.
 *
 * Results are published atomically when the whole sweep settles: partial chunk
 * results are never rendered, so the loading overlay stays up for the entire
 * run. Falls back to a synchronous main-thread run when Web Workers are
 * unavailable. Honors manual mode: with `autoUpdate` off, only
 * `recalculate()` starts a sweep; the selectable candidate list still follows
 * the current team/holdings via `computeRelicCandidateStructure`, with
 * percentages blanked and the baseline frozen until the sweep settles.
 */
export function useRelicRanking({
  teamData,
  relicCatalog,
  damageDealerAwakenerIds,
  holdings,
  accountLevel,
  ownedPosseCount,
  hsr,
  autoUpdate,
  negligiblePercent,
  teamCompositionKey,
}: UseRelicRankingArgs): RelicRankingState {
  const [outcome, setOutcome] = useState<RankingOutcome | null>(null);
  const [progress, setProgress] = useState<RelicRankingProgress | null>(null);
  const [inFlight, setInFlight] = useState(false);
  const [manualToken, setManualToken] = useState(0);
  const [negligible, setNegligible] = useState<RelicNegligibleRow[]>([]);

  const workersRef = useRef<Worker[]>([]);
  const messageHandlerRef = useRef<(message: RelicRankingWorkerResponse) => void>(
    () => {},
  );
  const generationRef = useRef(0);
  const requestIdRef = useRef(0);
  const mirrorRef = useRef<RelicTotalCache>(new Map());
  const fallbackCacheRef = useRef<RelicTotalCache>(new Map());
  // Latest Total Damage % per (relicId, tier) across sweeps. Retained across
  // gear/posse changes but cleared when the awakener lineup changes (see
  // `teamCompositionKey`), or for relic tiers whose holding state changed.
  const knownPercentRef = useRef<Map<string, number>>(new Map());
  const teamCompositionKeyRef = useRef(teamCompositionKey);
  const previousHoldingsRef = useRef<ReadonlyMap<number, RelicTier>>(new Map());
  const planRef = useRef<SweepPlan | null>(null);
  const runningRef = useRef(false);
  const pendingRef = useRef<SweepRequest | null>(null);
  const handledManualTokenRef = useRef(0);
  const startSweepRef = useRef<
    (
      context: RequestContext,
      holdings: readonly RelicHolding[],
      inputs: RelicRankingInputs,
    ) => void
  >(() => {});

  const recalculate = useCallback(() => {
    setManualToken((token) => token + 1);
  }, []);

  const canonicalHoldings = useMemo(
    () => sortRelicHoldings(holdings),
    [holdings],
  );
  const inputsKey = inputsKeyOf(accountLevel, ownedPosseCount, hsr);
  const rankingStateKey = useMemo(() => {
    if (teamData == null || relicCatalog == null) return "";
    const { applyContext } = createRelicRankingContext(
      teamData,
      damageDealerAwakenerIds,
    );
    return relicRankingStateKey({
      catalog: relicCatalog,
      holdings: canonicalHoldings,
      applyContext,
      inputs: { accountLevel, ownedPosseCount, hsr },
    });
  }, [
    teamData,
    relicCatalog,
    damageDealerAwakenerIds,
    canonicalHoldings,
    accountLevel,
    ownedPosseCount,
    hsr,
  ]);
  const currentContext = useMemo<RequestContext | null>(() => {
    if (teamData == null || relicCatalog == null) return null;
    return {
      teamData,
      relicCatalog,
      damageDealerAwakenerIds,
      rankingStateKey,
      inputsKey,
      negligiblePercent,
    };
  }, [
    teamData,
    relicCatalog,
    damageDealerAwakenerIds,
    rankingStateKey,
    inputsKey,
    negligiblePercent,
  ]);

  // Partial chunk results are intentionally not published; only the progress
  // counter updates mid-sweep. The full result is published in `finishSweep`.
  const reportProgress = useCallback((plan: SweepPlan) => {
    setProgress({ done: plan.rows.size, total: plan.progressTotal });
  }, []);

  const finishSweep = useCallback(
    (plan: SweepPlan, error?: string) => {
      if (planRef.current !== plan) return;
      planRef.current = null;
      runningRef.current = false;
      if (error != null) {
        setOutcome({ context: plan.context, error });
      } else {
        const result = buildRanking(plan);
        if (plan.teamCompositionKey === teamCompositionKeyRef.current) {
          recordKnownRelicPercents(knownPercentRef.current, result.ranked);
          setNegligible(
            deriveNegligibleRelicRows(
              plan.eligible,
              knownPercentRef.current,
              plan.context.negligiblePercent,
            ),
          );
        }
        setOutcome({ context: plan.context, result });
      }
      setProgress(null);
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (pending) {
        // Chain the latest queued request instead of piling onto busy workers.
        startSweepRef.current(
          pending.context,
          pending.holdings,
          pending.inputs,
        );
      } else {
        setInFlight(false);
      }
    },
    [],
  );

  const handleWorkerMessage = useCallback(
    (message: RelicRankingWorkerResponse) => {
      const plan = planRef.current;
      if (plan == null || message.generation !== plan.generation) return;

      if (message.type === "error") {
        finishSweep(plan, message.message);
        return;
      }

      // The worker resolves the realm/relevance-eligible candidate set. When the
      // (gated) relevance filter is off this matches the main-thread list;
      // reconcile defensively so the displayed eligible set stays exact.
      const matchesEligible =
        plan.eligible.length === message.eligibleCandidates.length &&
        plan.eligible.every(
          (candidate, index) =>
            candidate.candidateKey ===
            relicCandidateKey(message.eligibleCandidates[index]!),
        );
      if (!matchesEligible) {
        const byRelicId = new Map(
          plan.context.relicCatalog.entries.map((entry) => [
            entry.relicId,
            entry,
          ]),
        );
        plan.eligible = message.eligibleCandidates
          .map((ref) => {
            const entry = byRelicId.get(ref.relicId);
            if (!entry) return null;
            return buildRelicCandidate(entry, plan.holdings, ref);
          })
          .filter((candidate): candidate is RelicCandidate => candidate != null);
        const groups = groupRelicCandidatesByEffect(
          plan.eligible,
          plan.inputs,
          {
            catalog: plan.context.relicCatalog,
            applyContext: plan.applyContext,
            holdings: plan.holdings,
          },
        );
        plan.groupSizeByKey = groups.sizeOf;
        plan.representativeOf = groups.representativeOf;
        plan.membersByRepresentative = groups.membersByRepresentative;
      }

      if (message.baselineTotal != null && plan.baselineTotal == null) {
        plan.baselineTotal = message.baselineTotal;
        mirrorRef.current.set(
          `${plan.outputsKey}|${relicDamageStateKey({
            catalog: plan.context.relicCatalog,
            holdings: plan.holdings,
            applyContext: plan.applyContext,
            inputs: plan.inputs,
          })}`,
          message.baselineTotal,
        );
      }
      const candidateByKey = new Map(
        plan.eligible.map((candidate) => [candidate.candidateKey, candidate]),
      );
      for (const row of message.rows) {
        const representativeKey = relicCandidateKey(row);
        const memberKeys = plan.membersByRepresentative.get(representativeKey) ?? [
          representativeKey,
        ];
        for (const memberKey of memberKeys) {
          const member = candidateByKey.get(memberKey);
          if (!member) continue;
          plan.rows.set(memberKey, row.total);
          const resultingHoldings = applyRelicCandidate(
            plan.holdings,
            member,
          );
          mirrorRef.current.set(
            `${plan.outputsKey}|${relicDamageStateKey({
              catalog: plan.context.relicCatalog,
              holdings: resultingHoldings,
              applyContext: plan.applyContext,
              inputs: plan.inputs,
            })}`,
            row.total,
          );
        }
      }
      plan.outstanding -= 1;
      if (plan.outstanding <= 0) {
        finishSweep(plan);
      } else {
        reportProgress(plan);
      }
    },
    [finishSweep, reportProgress],
  );

  const startSweep = useCallback(
    (
      context: RequestContext,
      sweepHoldings: readonly RelicHolding[],
      inputs: RelicRankingInputs,
    ) => {
      if (runningRef.current) {
        pendingRef.current = {
          context,
          holdings: sweepHoldings,
          inputs,
        };
        setInFlight(true);
        return;
      }

      const { teamData, relicCatalog, damageDealerAwakenerIds } = context;
      const normalizedHoldings = sortRelicHoldings(sweepHoldings);
      const generation = ++generationRef.current;
      const outputsKey = relicRankingOutputsKey(inputs, relicCatalog);
      const { applyContext } = createRelicRankingContext(
        teamData,
        damageDealerAwakenerIds,
      );
      const groupingContext = {
        catalog: relicCatalog,
        applyContext,
        holdings: normalizedHoldings,
      };
      const eligible = computeEligibleRelicCandidates(
        applyContext,
        relicCatalog.entries,
        normalizedHoldings,
      );

      // No damage dealer ⇒ nothing to calculate; zero baseline, blank impact.
      if (damageDealerAwakenerIds.length === 0) {
        const groups = groupRelicCandidatesByEffect(
          eligible,
          inputs,
          groupingContext,
        );
        setOutcome({
          context,
          result: {
            eligible,
            baselineTotal: 0,
            ranked: eligible.map((candidate) => ({
              entry: candidate.entry,
              tier: candidate.tier,
              replacedTier: candidate.replacedTier,
              candidateKey: candidate.candidateKey,
              total: 0,
              percentIncrease: null,
              groupSize: groups.sizeOf.get(candidate.candidateKey),
              representativeKey:
                groups.representativeOf.get(candidate.candidateKey) ??
                candidate.candidateKey,
            })),
          },
        });
        setProgress(null);
        setInFlight(false);
        return;
      }

      const groups = groupRelicCandidatesByEffect(
        eligible,
        inputs,
        groupingContext,
      );
      // Candidates whose known impact is at/below the threshold are skipped:
      // they are neither seeded from cache nor sent to the workers.
      const skippedKeys = new Set<string>();
      for (const candidate of eligible) {
        if (
          isNegligibleRelicCandidate(
            candidate,
            knownPercentRef.current,
            context.negligiblePercent,
          )
        ) {
          skippedKeys.add(candidate.candidateKey);
        }
      }
      const rows = new Map<string, number>();
      const missingByRepresentative = new Map<string, RelicCandidate>();
      const candidateByKey = new Map(
        eligible.map((candidate) => [candidate.candidateKey, candidate]),
      );
      for (const candidate of eligible) {
        if (skippedKeys.has(candidate.candidateKey)) continue;
        const key = `${outputsKey}|${relicDamageStateKey({
          catalog: relicCatalog,
          holdings: candidate.resultingHoldings,
          applyContext,
          inputs,
        })}`;
        const cached = mirrorRef.current.get(key);
        if (cached != null) {
          rows.set(candidate.candidateKey, cached);
          continue;
        }
        const representativeKey =
          groups.representativeOf.get(candidate.candidateKey) ??
          candidate.candidateKey;
        if (!missingByRepresentative.has(representativeKey)) {
          const representative = candidateByKey.get(representativeKey);
          if (representative != null) {
            missingByRepresentative.set(representativeKey, representative);
          }
        }
      }
      const missing = [...missingByRepresentative.values()];
      const baselineCached = mirrorRef.current.get(
        `${outputsKey}|${relicDamageStateKey({
          catalog: relicCatalog,
          holdings: normalizedHoldings,
          applyContext,
          inputs,
        })}`,
      );

      const plan: SweepPlan = {
        generation,
        context,
        applyContext,
        holdings: normalizedHoldings,
        inputs,
        outputsKey,
        eligible,
        groupSizeByKey: groups.sizeOf,
        representativeOf: groups.representativeOf,
        membersByRepresentative: groups.membersByRepresentative,
        rows,
        baselineTotal: baselineCached ?? null,
        outstanding: 0,
        progressTotal: eligible.length - skippedKeys.size,
        teamCompositionKey: teamCompositionKeyRef.current,
      };
      planRef.current = plan;
      runningRef.current = true;
      setInFlight(true);

      const needBaseline = baselineCached == null;
      if (missing.length === 0 && !needBaseline) {
        finishSweep(plan);
        return;
      }

      const workers = workersRef.current;
      if (workers.length === 0) {
        // No worker available — degrade to a synchronous main-thread run.
        try {
          const result = computeRelicRanking({
            teamData,
            damageDealerAwakenerIds,
            relicCatalog,
            holdings: normalizedHoldings,
            inputs,
            totalCache: fallbackCacheRef.current,
          });
          planRef.current = null;
          runningRef.current = false;
          if (plan.teamCompositionKey === teamCompositionKeyRef.current) {
            recordKnownRelicPercents(knownPercentRef.current, result.ranked);
            setNegligible(
              deriveNegligibleRelicRows(
                result.eligible,
                knownPercentRef.current,
                context.negligiblePercent,
              ),
            );
          }
          setOutcome({ context, result });
        } catch (cause) {
          planRef.current = null;
          runningRef.current = false;
          setOutcome({
            context,
            error: cause instanceof Error ? cause.message : String(cause),
          });
        } finally {
          setProgress(null);
          setInFlight(false);
        }
        return;
      }

      // Balance by manifestation count (longest-processing-time first).
      const ordered = [...missing].sort(
        (a, b) =>
          (b.entry.variants[b.tier]?.manifestations.length ?? 0) -
          (a.entry.variants[a.tier]?.manifestations.length ?? 0),
      );
      const chunkCount = workers.length;
      const chunks: RelicCandidate[][] = Array.from(
        { length: chunkCount },
        () => [],
      );
      ordered.forEach((candidate, index) => {
        chunks[index % chunkCount].push(candidate);
      });

      const jobs: {
        worker: Worker;
        candidates: RelicCandidateRef[];
        includeBaseline: boolean;
      }[] = [];
      if (needBaseline) {
        let bestIndex = 0;
        for (let i = 1; i < chunks.length; i += 1) {
          if (chunks[i].length < chunks[bestIndex].length) bestIndex = i;
        }
        jobs.push({
          worker: workers[bestIndex],
          candidates: chunks[bestIndex].map(candidateRef),
          includeBaseline: true,
        });
        chunks[bestIndex] = [];
      }
      chunks.forEach((chunk, index) => {
        if (chunk.length === 0) return;
        jobs.push({
          worker: workers[index],
          candidates: chunk.map(candidateRef),
          includeBaseline: false,
        });
      });

      plan.outstanding = jobs.length;
      reportProgress(plan);
      for (const job of jobs) {
        const requestId = ++requestIdRef.current;
        const message: RelicRankingWorkerRequest = {
          type: "rankChunk",
          generation,
          requestId,
          holdings: plan.holdings.map((holding) => ({ ...holding })),
          candidates: job.candidates,
          inputs,
          includeBaseline: job.includeBaseline,
        };
        job.worker.postMessage(message);
      }
    },
    [finishSweep, reportProgress],
  );

  const requestSweep = useCallback(
    (
      context: RequestContext,
      sweepHoldings: readonly RelicHolding[],
      inputs: RelicRankingInputs,
    ) => {
      if (runningRef.current) {
        pendingRef.current = {
          context,
          holdings: sweepHoldings,
          inputs,
        };
        setInFlight(true);
        return;
      }
      startSweepRef.current(context, sweepHoldings, inputs);
    },
    [],
  );

  useEffect(() => {
    startSweepRef.current = startSweep;
  }, [startSweep]);

  // Create the worker pool once (client-only; effects never run during SSR).
  useEffect(() => {
    if (typeof Worker === "undefined") return;
    const count = workerCount();
    const workers: Worker[] = [];
    try {
      for (let i = 0; i < count; i += 1) {
        workers.push(
          new Worker(new URL("./relic-ranking.worker.ts", import.meta.url), {
            type: "module",
          }),
        );
      }
    } catch {
      for (const worker of workers) worker.terminate();
      return;
    }
    const onMessage = (event: MessageEvent<RelicRankingWorkerResponse>) => {
      messageHandlerRef.current(event.data);
    };
    for (const worker of workers) worker.addEventListener("message", onMessage);
    workersRef.current = workers;
    return () => {
      for (const worker of workers) {
        worker.removeEventListener("message", onMessage);
        worker.terminate();
      }
      workersRef.current = [];
    };
  }, []);

  useEffect(() => {
    messageHandlerRef.current = handleWorkerMessage;
  }, [handleWorkerMessage]);

  // New team data ⇒ reset caches, cancel any in-flight sweep, re-seed workers.
  useEffect(() => {
    if (teamData == null || relicCatalog == null) return;
    mirrorRef.current = new Map();
    fallbackCacheRef.current = new Map();
    generationRef.current += 1;
    planRef.current = null;
    runningRef.current = false;
    pendingRef.current = null;
    // The abandoned sweep never settles, so clear the busy flag explicitly;
    // stale progress snapshots stop matching the new context on their own.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- required on team change
    setInFlight(false);
    const message: RelicRankingWorkerRequest = {
      type: "init",
      teamData,
      relicCatalog,
      damageDealerAwakenerIds: [...damageDealerAwakenerIds],
    };
    for (const worker of workersRef.current) worker.postMessage(message);
  }, [teamData, relicCatalog, damageDealerAwakenerIds]);

  // Awakener lineup changed ⇒ known percentages / the Negligible set are stale.
  // Gear, posse, enlightenment, and DD changes intentionally keep them. Results
  // from a sweep that started under a previous lineup are ignored for
  // classification (see the `teamCompositionKey` guard on the plan).
  useEffect(() => {
    teamCompositionKeyRef.current = teamCompositionKey;
    knownPercentRef.current = new Map();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- required on lineup change
    setNegligible([]);
  }, [teamCompositionKey]);

  // Advancing/stepping down a relic makes its obsolete tier classification
  // stale. Clear every tier for changed families so the new next state is
  // evaluated and classified normally (e.g. negligible Silver does not hide Gold).
  useEffect(() => {
    const previous = previousHoldingsRef.current;
    const next = new Map(
      canonicalHoldings.map((holding) => [holding.relicId, holding.tier]),
    );
    previousHoldingsRef.current = next;
    const previousHoldings = [...previous].map(([relicId, tier]) => ({
      relicId,
      tier,
    }));
    const changed = changedRelicIds(previousHoldings, canonicalHoldings);
    if (changed.size === 0) return;
    clearKnownRelicPercentsForRelics(knownPercentRef.current, changed);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- required on holdings transition
    setNegligible((current) =>
      current.filter((row) => !changed.has(row.entry.relicId)),
    );
  }, [canonicalHoldings]);

  // Issue a sweep whenever the team/holdings/inputs change (auto mode), or on
  // demand when `recalculate` is called (manual mode).
  useEffect(() => {
    if (currentContext == null) return;

    const isManual = manualToken !== handledManualTokenRef.current;
    if (isManual) {
      handledManualTokenRef.current = manualToken;
    } else if (!autoUpdate) {
      // Manual mode: context changes must not trigger a sweep on their own.
      return;
    } else if (
      outcome != null &&
      contextMatches(outcome.context, currentContext)
    ) {
      // Holdings changed without changing damage state or damage-set points
      // (e.g. a support relic in a non-damage set): results are unchanged.
      return;
    }

    const handle = setTimeout(() => {
      requestSweep(currentContext, canonicalHoldings, {
        accountLevel,
        ownedPosseCount,
        hsr,
      });
    }, 0);
    return () => clearTimeout(handle);
  }, [
    currentContext,
    autoUpdate,
    manualToken,
    canonicalHoldings,
    accountLevel,
    ownedPosseCount,
    hsr,
    outcome,
    requestSweep,
  ]);

  // Manual mode: rebuild the selectable candidate list from the current
  // holdings/team without running the engine. Values stay frozen until
  // Calculate (and percentages are blanked while the result is stale).
  const manualStructure = useMemo(() => {
    if (autoUpdate || currentContext == null) return null;
    return computeRelicCandidateStructure({
      teamData: currentContext.teamData,
      damageDealerAwakenerIds: currentContext.damageDealerAwakenerIds,
      relicCatalog: currentContext.relicCatalog,
      holdings: canonicalHoldings,
      inputs: { accountLevel, ownedPosseCount, hsr },
    });
  }, [
    autoUpdate,
    currentContext,
    canonicalHoldings,
    accountLevel,
    ownedPosseCount,
    hsr,
  ]);

  const isCurrent =
    outcome != null &&
    currentContext != null &&
    contextMatches(outcome.context, currentContext) &&
    (outcome.result != null || outcome.error != null);

  const manualDisplay = useMemo<RelicRankingDisplay | null>(() => {
    if (autoUpdate || currentContext == null) return null;
    if (isCurrent && outcome?.result != null) return outcome.result;
    if (manualStructure == null) return null;
    const ranked: RelicRankingRow[] = manualStructure.eligible.map(
      (candidate) => ({
        entry: candidate.entry,
        tier: candidate.tier,
        replacedTier: candidate.replacedTier,
        candidateKey: candidate.candidateKey,
        total: 0,
        percentIncrease: null,
        groupSize: manualStructure.groups.sizeOf.get(candidate.candidateKey),
        representativeKey:
          manualStructure.groups.representativeOf.get(candidate.candidateKey) ??
          candidate.candidateKey,
      }),
    );
    ranked.sort(compareRelicRankingRows);
    return {
      eligible: manualStructure.eligible,
      baselineTotal: outcome?.result?.baselineTotal ?? null,
      ranked,
    };
  }, [autoUpdate, currentContext, isCurrent, outcome, manualStructure]);

  const noDamageDealer = damageDealerAwakenerIds.length === 0;
  const computing =
    !noDamageDealer &&
    (inFlight || (autoUpdate && currentContext != null && !isCurrent));
  const stale =
    !autoUpdate && currentContext != null && outcome != null && !isCurrent;
  // Results are only ever an outcome (a fully settled sweep); partial chunk
  // snapshots are never surfaced. In manual mode the live candidate structure
  // is shown even before the first sweep, with null values until Calculate.
  const ranking = autoUpdate
    ? outcome?.result != null && isCurrent
      ? outcome.result
      : null
    : manualDisplay;
  const error =
    outcome?.error != null && (isCurrent || !autoUpdate) ? outcome.error : null;

  const negligibleKeys = new Set(negligible.map(negligibleRowKey));
  const rankingWithoutNegligible =
    ranking != null && negligibleKeys.size > 0
      ? {
          ...ranking,
          ranked: ranking.ranked.filter(
            (row) => !negligibleKeys.has(row.candidateKey),
          ),
        }
      : ranking;

  return {
    ranking: rankingWithoutNegligible,
    computing,
    stale,
    upToDate: isCurrent,
    recalculate,
    progress: computing ? progress : null,
    error,
    negligible,
  };
}

function candidateRef(candidate: RelicCandidate): RelicCandidateRef {
  return {
    relicId: candidate.relicId,
    tier: candidate.tier,
    replacedTier: candidate.replacedTier,
  };
}
