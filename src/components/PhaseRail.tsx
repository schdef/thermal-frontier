import type { KeyboardEvent } from 'react';
import type { RoundPhase } from '../game/session';
import { useI18n } from '../i18n/I18nContext';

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
  { id: 'hub', number: '5', label: 'Station', shortLabel: 'Station', icon: '🛰' },
];

function normalizePhaseToStep(phase: RoundPhase): RoundPhase {
  if (phase === 'planet') return 'planet';
  if (phase === 'auction') return 'auction';
  if (phase === 'hub') return 'hub';
  if (phase === 'report' || phase === 'settled') return 'settled';
  return 'operate';
}

export function PhaseRail({ phase, onSelectPhase, disabledPhases = [] }: PhaseRailProps) {
  const { lang, t } = useI18n();
  const normalizedPhase = normalizePhaseToStep(phase);
  const currentIndex = PHASES.findIndex((item) => item.id === normalizedPhase);
  const labelFor = (id: RoundPhase): string => {
    if (id === 'planet') return t.phases.planet;
    if (id === 'auction') return t.phases.auction;
    if (id === 'operate') return t.phases.liveOps;
    if (id === 'hub') return t.phases.hub;
    return t.phases.report;
  };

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
        const localizedLabel = labelFor(item.id);

        return (
          <div
            className={`tf-phase-step tf-phase-step--${state} ${
              clickable ? 'is-clickable' : ''
            }`}
            key={item.id}
            title={localizedLabel}
            aria-label={localizedLabel}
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
              <strong>{localizedLabel}</strong>
              <small>
                {state === 'current'
                  ? lang === 'de'
                    ? 'Aktiv'
                    : 'Now'
                  : state === 'complete'
                    ? lang === 'de'
                      ? 'Fertig'
                      : 'Done'
                    : lang === 'de'
                      ? 'Danach'
                      : 'Next'}
              </small>
            </span>
          </div>
        );
      })}
    </nav>
  );
}
