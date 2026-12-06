import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n/I18nContext';
import type { ResourceValue } from '../ui/types';

export interface ResourceBarProps {
  resources: ResourceValue[];
  onOpenLedger?: () => void;
  /** Optional navigation/phase rail slot (rendered inside the ☰ menu drawer) */
  centerSlot?: ReactNode;
  /** Optional action buttons (e.g. Planet Orbit / Reset / Retry Auction) rendered inside the ☰ menu drawer */
  actions?: ReactNode;
  /** Optional title shown inside the ☰ menu drawer */
  menuTitle?: string;
  /** Optional custom navigation/content slot inside the ☰ menu drawer */
  menuSlot?: ReactNode;
  /** Optional extra items inside the ☰ menu drawer */
  menuItems?: ReactNode;
  /** Optional extra compact status pills shown on the minimal top bar alongside Credits */
  statusPills?: ResourceValue[];
  /** Optional round label shown inside the ☰ menu drawer */
  roundLabel?: string;
  /** Optional notice text displayed inside the ☰ menu drawer */
  notice?: string;
  /** Optional New Game callback rendered inside the ☰ menu drawer */
  onNewGame?: () => void;
}

export function ResourceBar({
  resources,
  onOpenLedger,
  centerSlot,
  actions,
  menuTitle = 'Thermal Frontier',
  menuSlot,
  menuItems,
  statusPills,
  roundLabel,
  notice,
  onNewGame,
}: ResourceBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { lang, setLang, t } = useI18n();
  const menuId = useId();
  const barRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (barRef.current && target && !barRef.current.contains(target)) {
        setMenuOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [menuOpen]);

  const creditsResources = resources.filter((r) => {
    const key = r.label.toLowerCase();
    return key === 'credits' || key === 'guthaben';
  });
  const visibleResources =
    creditsResources.length > 0
      ? [...creditsResources, ...(statusPills ?? [])]
      : [...resources.slice(0, 1), ...(statusPills ?? [])];

  const secondaryResources = resources.filter(
    (r) => !visibleResources.some((v) => v.label === r.label && v.value === r.value),
  );
  const detectedRound =
    roundLabel ??
    resources.find((r) => {
      const key = r.label.toLowerCase();
      return key === 'round' || key === 'runde';
    })?.value;

  return (
    <header className="tf-resource-bar tf-hud-bar" ref={barRef}>
      <div className="tf-hud-left">
        <button
          type="button"
          className={`tf-menu-toggle ${menuOpen ? 'is-open' : ''}`}
          aria-label={t.common.menu}
          aria-expanded={menuOpen}
          aria-controls={menuId}
          onClick={() => setMenuOpen((prev) => !prev)}
        >
          ☰
        </button>
        <div className="tf-lang-switch" role="group" aria-label={t.common.language}>
          <button
            type="button"
            className={`tf-lang-btn ${lang === 'de' ? 'is-active' : ''}`}
            onClick={() => setLang('de')}
            aria-pressed={lang === 'de'}
            title="Deutsch"
          >
            DE
          </button>
          <button
            type="button"
            className={`tf-lang-btn ${lang === 'en' ? 'is-active' : ''}`}
            onClick={() => setLang('en')}
            aria-pressed={lang === 'en'}
            title="English"
          >
            EN
          </button>
        </div>
      </div>

      <div className="tf-resource-list" aria-label="Current resources">
        {visibleResources.map((resource) => (
          <div className={`tf-resource tf-tone-${resource.tone}`} key={resource.label}>
            <span className="tf-resource-icon" aria-hidden="true">
              {resource.icon}
            </span>
            <span className="tf-resource-copy">
              <small>{resource.label}</small>
              <strong>{resource.value}</strong>
              {resource.detail && <em>{resource.detail}</em>}
            </span>
          </div>
        ))}
      </div>

      <div
        id={menuId}
        className={`tf-hud-menu-popover ${menuOpen ? 'is-open' : ''}`}
        role="region"
        aria-label="Game menu"
        hidden={!menuOpen}
        aria-hidden={!menuOpen}
      >
        <div className="tf-menu-header">
          <div className="tf-brand-lockup">
            <span className="tf-brand-mark" aria-hidden="true">
              TF
            </span>
            <span>
              <strong>{menuTitle}</strong>
            </span>
          </div>
          {detectedRound && (
            <span className="tf-pill tf-menu-round-pill">
              {t.common.round} {detectedRound}
            </span>
          )}
        </div>

        {secondaryResources.length > 0 && (
          <div className="tf-menu-stats-row">
            {secondaryResources.map((res) => (
              <span className="tf-menu-stat-chip" key={`menu-res-${res.label}`}>
                <span>{res.icon}</span>
                <small>{res.label}</small>
                <strong>{res.value}</strong>
              </span>
            ))}
          </div>
        )}

        {(centerSlot || menuSlot) && (
          <div
            className="tf-menu-nav-section"
            onClick={() => {
              // Keep menu responsive if user clicks a phase step
            }}
          >
            {centerSlot}
            {menuSlot}
          </div>
        )}

        {(actions || menuItems || onOpenLedger || onNewGame) && (
          <div className="tf-menu-actions-row">
            {onOpenLedger && (
              <button
                type="button"
                className="tf-btn tf-btn--quiet tf-menu-action-btn"
                onClick={() => {
                  onOpenLedger();
                  setMenuOpen(false);
                }}
                aria-label="Open company ledger"
              >
                📒 {lang === 'de' ? 'Kontoauszug' : 'Ledger'}
              </button>
            )}
            {onNewGame && (
              <button
                type="button"
                className="tf-btn tf-btn--quiet tf-menu-action-btn"
                onClick={() => {
                  onNewGame();
                  setMenuOpen(false);
                }}
              >
                {t.report.newCampaignButton}
              </button>
            )}
            {actions}
            {menuItems}
          </div>
        )}

        {notice && (
          <div className="tf-menu-notice" role="status">
            {notice}
          </div>
        )}
      </div>
    </header>
  );
}
