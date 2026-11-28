import type { KeyboardEvent } from 'react';
import type { RoundPhase } from '../game/session';

export interface PhaseRailProps {
  phase: RoundPhase;
  onSelectPhase?: (phase: RoundPhase) => void;
  disabledPhases?: RoundPhase[];
}

export const PHASES: Array<{
  id: RoundPhase;
  number: string;
  label: string;
  shortLabel: string;
  icon: string;
}> = [
  { id: 'planet', number: '1', label: 'Planet', shortLabel: 'Planet', icon: '🪐' },
  { id: 'auction', number: '2', label: 'Auction', shortLabel: 'Auction', icon: '🔨' },
  { id: 'operate', number: '3', label: 'Live Ops', shortLabel: 'Live Ops', icon: '⚙' },
  { id: 'settled', number: '4', label: 'Report', shortLabel: 'Report', icon: '🏁' },
];

function normalizePhaseToStep(phase: RoundPhase): RoundPhase {
  if (phase === 'planet') return 'planet';
  if (phase === 'auction') return 'auction';
  if (phase === 'report' || phase === 'settled') return 'settled';
  return 'operate';
}

export function PhaseRail({ phase, onSelectPhase, disabledPhases = [] }: PhaseRailProps) {
  const normalizedPhase = normalizePhaseToStep(phase);
  const currentIndex = PHASES.findIndex((item) => item.id === normalizedPhase);

  const resolveTargetPhase = (itemId: RoundPhase): RoundPhase => {
    if (itemId !== 'operate') return itemId;
    if (!disabledPhases.includes('operate')) return 'operate';
    if (!disabledPhases.includes('drill')) return 'drill';
    if (!disabledPhases.includes('survey')) return 'survey';
    return 'operate';
  };

  const isItemDisabled = (itemId: RoundPhase, isCurrent: boolean): boolean => {
    if (isCurrent) return false;
    if (itemId === 'operate') {
      return (
        disabledPhases.includes('operate') &&
        disabledPhases.includes('drill') &&
        disabledPhases.includes('survey')
      );
    }
    return disabledPhases.includes(itemId);
  };

  const handleKeyDown = (
    e: KeyboardEvent<HTMLDivElement>,
    target: RoundPhase,
    disabled: boolean,
  ) => {
    if (!onSelectPhase || disabled) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelectPhase(target);
    }
  };

  return (
    <nav
      className="tf-phase-rail"
      aria-label="Round progress"
    >
      {PHASES.map((item, index) => {
        const state =
          index < currentIndex
            ? 'complete'
            : index === currentIndex
              ? 'current'
              : 'upcoming';
        const isDisabled = isItemDisabled(item.id, state === 'current');
        const clickable = Boolean(onSelectPhase) && !isDisabled;
        const targetPhase = resolveTargetPhase(item.id);

        return (
          <div
            className={`tf-phase-step tf-phase-step--${state} ${
              clickable ? 'is-clickable' : ''
            }`}
            key={item.id}
            title={item.label}
            aria-label={item.label}
            aria-current={state === 'current' ? 'step' : undefined}
            aria-disabled={isDisabled || undefined}
            onClick={() => clickable && onSelectPhase?.(targetPhase)}
            onKeyDown={(e) => handleKeyDown(e, targetPhase, isDisabled)}
            role={clickable ? 'button' : undefined}
            tabIndex={clickable ? 0 : undefined}
          >
            <span className="tf-phase-number" aria-hidden="true">
              {state === 'complete' ? '✓' : item.number}
            </span>
            <span className="tf-phase-copy">
              <strong>{item.label}</strong>
              <small>
                {state === 'current'
                  ? 'Now'
                  : state === 'complete'
                    ? 'Done'
                    : 'Next'}
              </small>
            </span>
          </div>
        );
      })}
    </nav>
  );
}
