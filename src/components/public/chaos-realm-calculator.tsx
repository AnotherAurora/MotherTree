"use client";

import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { CalculatorPendingHydration } from "@/components/public/calculator-pending-hydration";
import {
  isValidNumericInputString,
  parseNumericInput,
} from "@/components/public/diminishing-return-math";
import { MathInput } from "@/components/public/math-input";
import { PrimordiaChaosGuide } from "@/components/public/primordia-chaos-guide";
import { computeChaosRealmCalculator } from "@/lib/path-carver/chaos-realm-calculator";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "mt.calculators.chaos-realm";

type ChaosRealmMode = "chaos" | "primordia";

type StoredState = {
  mode: ChaosRealmMode;
  realmMastery: string;
};

function defaultState(): StoredState {
  return { mode: "chaos", realmMastery: "0" };
}

function isRealmMode(v: unknown): v is ChaosRealmMode {
  return v === "chaos" || v === "primordia";
}

function readStored(): StoredState | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null) return null;
    const o = parsed as Record<string, unknown>;
    if (
      typeof o.realmMastery !== "string" ||
      !isValidNumericInputString(o.realmMastery)
    ) {
      return null;
    }
    return {
      mode: isRealmMode(o.mode) ? o.mode : "chaos",
      realmMastery: o.realmMastery,
    };
  } catch {
    return null;
  }
}

const inputClassName = cn(
  "h-10 w-16 px-2 border-[var(--mt-border)] bg-[rgb(255_245_235_/_0.55)] text-[var(--mt-ink)] shadow-none tabular-nums",
  "placeholder:text-[var(--mt-ink-muted)]",
  "focus-visible:ring-[var(--mt-ember)]",
);

const sectionHeadingClass =
  "font-[family-name:var(--font-mother-display)] text-4xl font-semibold tracking-tight";

function formatScalar(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(value);
}

const MODE_OPTIONS: { value: ChaosRealmMode; label: string }[] = [
  { value: "chaos", label: "Chaos Realm" },
  { value: "primordia", label: "Primordia Chaos" },
];

export function ChaosRealmCalculator() {
  const [state, setState] = useState<StoredState>(defaultState);
  const [hydrated, setHydrated] = useState(false);
  const baseId = useId();
  const resultsId = useId();
  const modeGroupId = useId();
  const isPrimordia = state.mode === "primordia";

  useEffect(() => {
    const stored = readStored();
    if (stored) setState(stored);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota / private-mode failures.
    }
  }, [state, hydrated]);

  function onRealmMasteryChange(value: string) {
    if (!isValidNumericInputString(value)) return;
    setState((prev) => ({ ...prev, realmMastery: value }));
  }

  function onModeChange(mode: ChaosRealmMode) {
    setState((prev) => ({ ...prev, mode }));
  }

  function onModeKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const idx = MODE_OPTIONS.findIndex((o) => o.value === state.mode);
    if (idx < 0) return;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      onModeChange(MODE_OPTIONS[(idx + 1) % MODE_OPTIONS.length].value);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      onModeChange(
        MODE_OPTIONS[(idx - 1 + MODE_OPTIONS.length) % MODE_OPTIONS.length]
          .value,
      );
    }
  }

  const result = computeChaosRealmCalculator({
    realmMastery: parseNumericInput(state.realmMastery),
  });

  if (!hydrated) {
    return <CalculatorPendingHydration />;
  }

  return (
    <div className="space-y-6" aria-live="polite">
      <div className="space-y-2">
        <p
          id={`${modeGroupId}-label`}
          className="text-sm font-medium text-[var(--mt-ink-muted)]"
        >
          Realm mode
        </p>
        <div
          role="radiogroup"
          aria-labelledby={`${modeGroupId}-label`}
          className="inline-flex max-w-full flex-wrap rounded-lg border-2 border-[var(--mt-border)] bg-[rgb(255_245_235_/_0.35)] p-1"
          onKeyDown={onModeKeyDown}
        >
          {MODE_OPTIONS.map((option) => {
            const selected = state.mode === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => onModeChange(option.value)}
                className={cn(
                  sectionHeadingClass,
                  "rounded-md px-3 py-1.5 text-left transition-colors sm:px-4",
                  selected
                    ? "bg-[rgb(184_148_32)] text-[var(--mt-cream,#fff8f0)] shadow-sm"
                    : "text-[var(--mt-ink-muted)] hover:bg-[rgb(255_245_235_/_0.7)] hover:text-[var(--mt-ink)]",
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      {isPrimordia ? (
        <PrimordiaChaosGuide />
      ) : (
        <>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor={`${baseId}-rm`}
                className="min-w-[11rem] text-base text-[var(--mt-ink)]"
              >
                Realm Mastery:
              </label>
              <MathInput
                id={`${baseId}-rm`}
                inputMode="decimal"
                autoComplete="off"
                value={state.realmMastery}
                onValueChange={onRealmMasteryChange}
                className={inputClassName}
                aria-describedby={resultsId}
              />
            </div>
          </div>

          <div
            id={resultsId}
            className="space-y-3 text-base text-[var(--mt-ink)]"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-[11rem]">Base Aliemus Per Posse:</span>
              <span className="font-semibold tabular-nums">
                {formatScalar(result.baseAliemusPerPosse)}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-[11rem]">Aliemus Per Posse from RM:</span>
              <span className="font-semibold tabular-nums">
                {formatScalar(result.aliemusPerPosseFromRm)}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-[11rem]">RM needed for +1:</span>
              <span className="font-semibold tabular-nums">
                {formatScalar(result.rmNeededForNextAliemusPerPosse)}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-[11rem]">Total Aliemus Per Posse:</span>
              <span className="font-semibold tabular-nums">
                {formatScalar(result.totalAliemusPerPosse)}
              </span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
