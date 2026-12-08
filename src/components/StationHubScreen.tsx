import { useI18n } from '../i18n/I18nContext';
import {
  DEFAULT_PERMANENT_UPGRADES,
  ORBITAL_LOAN_DEFAULTS,
  PERMANENT_TECH_CATALOG,
  PLANET_CONFIGS,
  PLANET_UNLOCK_THRESHOLDS,
  getCommanderProfile,
  getRivalsForCommander,
} from '../simulation/constants';
import type {
  CommanderId,
  PermanentTechId,
  PermanentTechUpgrades,
} from '../simulation/types';

export interface StationHubScreenProps {
  campaignRound: number;
  cash: number;
  playerNetWorth: number;
  totalCampaignProfit: number;
  careerRevenue: number;
  selectedCommanderId?: CommanderId;
  permanentUpgrades?: PermanentTechUpgrades;
  rivalNetWorth?: Record<string, number>;
  currentPlanetId: string;
  unlockedPlanetIds?: string[];
  onPurchaseTech: (techId: PermanentTechId) => void;
  onSwitchPlanet: (planetId: string) => void;
  onLaunchNextAuction: () => void;
  onNewGame?: () => void;
  onResetGame?: () => void;
}

export function StationHubScreen({
  campaignRound,
  cash,
  playerNetWorth,
  totalCampaignProfit,
  careerRevenue,
  selectedCommanderId = 'solis',
  permanentUpgrades = DEFAULT_PERMANENT_UPGRADES,
  rivalNetWorth = {},
  currentPlanetId,
  unlockedPlanetIds = ['zephyr-7'],
  onPurchaseTech,
  onSwitchPlanet,
  onLaunchNextAuction,
  onNewGame,
  onResetGame,
}: StationHubScreenProps) {
  const { lang, money, signedMoney } = useI18n();
  const isDe = lang === 'de';
  const playerProfile = getCommanderProfile(selectedCommanderId);
  const rivals = getRivalsForCommander(selectedCommanderId);

  const standings = [
    {
      id: 'player',
      name: playerProfile.name,
      corp: `${playerProfile.corporation} (${isDe ? 'Du' : 'You'})`,
      emblem: playerProfile.emblem,
      color: playerProfile.color,
      netWorth: playerNetWorth,
      isPlayer: true,
    },
    ...rivals.map((rival) => ({
      id: rival.id,
      name: rival.name,
      corp: isDe ? 'KI-Konkurrent' : 'AI Competitor',
      emblem: rival.emblem,
      color: rival.color,
      netWorth: rivalNetWorth[rival.name] ?? rival.startingBudget,
      isPlayer: false,
    })),
  ].sort((a, b) => b.netWorth - a.netWorth);

  return (
    <section className="tf-screen tf-station-hub-screen" aria-labelledby="station-hub-heading">
      <header className="tf-hub-top-bar">
        <div className="tf-hub-title-wrap">
          <span className="tf-hub-badge" aria-hidden="true">
            🛰
          </span>
          <div>
            <h1 id="station-hub-heading">
              {isDe
                ? 'Orbitales Sprungtor-Konkurszentrum (Station Hub)'
                : 'Orbital Jump-Station Concourse'}
            </h1>
            <p>
              {isDe
                ? `Schicht ${campaignRound} abgeschlossen · Rüste Xenotech-Forschung auf oder wähle eine neue Sprungtor-Welt.`
                : `Shift ${campaignRound} complete · Upgrade permanent Xenotech R&D or lock Jump-Ring coordinates for Round ${campaignRound + 1}.`}
            </p>
          </div>
        </div>

        <div className="tf-screen-meta-pills">
          <span className="tf-pill tf-pill--cash">
            <span>◈</span>
            <strong>{money(cash)}</strong>
          </span>
          <span className="tf-pill">
            <span>⭐</span>
            <strong>
              {isDe ? 'Vermögen' : 'Net Worth'}: {money(playerNetWorth)}
            </strong>
          </span>
        </div>
      </header>

      {/* Interstellar Syndicate Standings */}
      <div className="tf-hub-standings" aria-label={isDe ? 'Interstellare Rangliste' : 'Syndicate Standings'}>
        {standings.map((entry, idx) => (
          <div
            key={entry.id}
            className={`tf-hub-standing-card ${entry.isPlayer ? 'is-player' : ''}`}
          >
            <div className="tf-hub-standing-meta">
              <span className="tf-hub-standing-name">
                #{idx + 1} {entry.emblem} {entry.name}
              </span>
              <span className="tf-hub-standing-corp">{entry.corp}</span>
            </div>
            <strong className="tf-hub-standing-worth">{money(entry.netWorth)}</strong>
          </div>
        ))}
      </div>

      {/* Main Concourse Modules */}
      <div className="tf-hub-modules-grid">
        <div className="tf-hub-col">
          {/* Xenotech & Plasma R&D Lab */}
          <article className="tf-hub-panel">
            <div className="tf-hub-panel-head">
              <h2>{isDe ? '🔬 Xenotech & Plasma F&E-Labor' : '🔬 Xenotech & Plasma R&D Lab'}</h2>
              <small style={{ color: 'var(--tf-text-muted)', fontSize: 10 }}>
                {isDe ? 'Dauerhafte Kampagnen-Upgrades' : 'Permanent campaign modules'}
              </small>
            </div>
            <div className="tf-hub-tech-grid">
              {PERMANENT_TECH_CATALOG.map((tech) => {
                const owned = Boolean(permanentUpgrades[tech.id]);
                const canAfford = cash >= tech.cost;
                return (
                  <div
                    key={tech.id}
                    className={`tf-hub-tech-card ${owned ? 'is-owned' : ''}`}
                  >
                    <div>
                      <div className="tf-hub-tech-title">
                        <span>{tech.icon}</span>
                        <span>{isDe ? tech.nameDe : tech.name}</span>
                      </div>
                      <p className="tf-hub-tech-desc">
                        {isDe ? tech.descriptionDe : tech.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      className={`tf-hub-tech-btn ${owned ? 'is-owned' : ''}`}
                      disabled={owned || !canAfford}
                      onClick={() => onPurchaseTech(tech.id)}
                    >
                      {owned
                        ? isDe
                          ? 'Installiert ✓'
                          : 'Installed ✓'
                        : `${isDe ? 'Kaufen' : 'Install'} (${money(tech.cost)})`}
                    </button>
                  </div>
                );
              })}
            </div>
          </article>

          {/* Orbital Credit Terminal */}
          <article className="tf-hub-panel">
            <div className="tf-hub-panel-head">
              <h2>{isDe ? '💳 Orbital-Kreditterminal' : '💳 Orbital Credit Terminal'}</h2>
              <small style={{ color: 'var(--tf-text-muted)', fontSize: 10 }}>
                {isDe
                  ? `Schicht-Notkredite (F): +${Math.round(ORBITAL_LOAN_DEFAULTS.interestRate * 100)}% Zinsen`
                  : `Live shift emergency credit (Hotkey F): +${Math.round(ORBITAL_LOAN_DEFAULTS.interestRate * 100)}% settlement interest`}
              </small>
            </div>
            <div className="tf-hub-vault-metrics">
              <div className="tf-hub-vault-stat">
                <span>{isDe ? 'Gesamt-Gewinn' : 'Campaign Profit'}</span>
                <strong>{signedMoney(totalCampaignProfit)}</strong>
              </div>
              <div className="tf-hub-vault-stat">
                <span>{isDe ? 'Gesamt-Umsatz' : 'Career Revenue'}</span>
                <strong>{money(careerRevenue)}</strong>
              </div>
              <div className="tf-hub-vault-stat">
                <span>{isDe ? 'Kreditrahmen' : 'Credit Line Limit'}</span>
                <strong>{money(ORBITAL_LOAN_DEFAULTS.maxLimit)}</strong>
              </div>
            </div>
          </article>
        </div>

        <div className="tf-hub-col">
          {/* Jump-Ring Transit Bay */}
          <article className="tf-hub-panel">
            <div className="tf-hub-panel-head">
              <h2>{isDe ? '🌀 Sprungtor-Transitbucht' : '🌀 Jump-Ring Transit Bay'}</h2>
            </div>
            <div className="tf-hub-planet-list">
              {PLANET_CONFIGS.map((planet) => {
                const isUnlocked = unlockedPlanetIds.includes(planet.id);
                const isActive = planet.id === currentPlanetId;
                const threshold = PLANET_UNLOCK_THRESHOLDS[planet.id] ?? 0;
                return (
                  <div
                    key={planet.id}
                    className={`tf-hub-planet-row ${isActive ? 'is-active' : ''}`}
                  >
                    <div className="tf-hub-planet-info">
                      <strong>
                        {planet.id === 'zephyr-7' ? '🌋' : planet.id === 'frost-3' ? '❄️' : '🔥'}{' '}
                        {planet.name}
                      </strong>
                      <small>
                        {isUnlocked
                          ? `${planet.sector} · ${planet.thermalPotential} (${planet.thermalPotentialRange[0]}–${planet.thermalPotentialRange[1]}°C)`
                          : isDe
                            ? `🔒 Freischaltung ab ${money(threshold)} Gesamtvermögen`
                            : `🔒 Unlocks at ${money(threshold)} Campaign Net Worth`}
                      </small>
                    </div>
                    <button
                      type="button"
                      className={`tf-hub-tech-btn ${isActive ? 'is-owned' : ''}`}
                      disabled={!isUnlocked || isActive}
                      onClick={() => onSwitchPlanet(planet.id)}
                    >
                      {isActive
                        ? isDe
                          ? 'Ziel aktiv ✓'
                          : 'Target Locked ✓'
                        : isUnlocked
                          ? isDe
                            ? 'Anfliegen'
                            : 'Select World'
                          : isDe
                            ? 'Gesperrt'
                            : 'Locked'}
                    </button>
                  </div>
                );
              })}
            </div>
          </article>

          {/* Command Bridge */}
          <article className="tf-hub-panel">
            <div className="tf-hub-panel-head">
              <h2>{isDe ? '🧭 Kommandobrücke' : '🧭 Command Bridge'}</h2>
            </div>
            <p className="tf-hub-tech-desc">
              {isDe
                ? `Nächste Expedition: 24 Sektoren auf ${currentPlanetId.toUpperCase()} — alle Vorrunden-Funde bleiben markiert.`
                : `Next deployment: 24 connected sectors on ${currentPlanetId.toUpperCase()} — all previous-round thermal belt clues stay charted.`}
            </p>
            <button
              type="button"
              className="tf-btn-report-continue"
              style={{ marginLeft: 0 }}
              onClick={onLaunchNextAuction}
            >
              {isDe
                ? `Runde ${campaignRound + 1} Auktion starten ▶`
                : `Launch Round ${campaignRound + 1} Auction ▶`}
            </button>
          </article>
        </div>
      </div>

      <footer className="tf-hub-footer">
        <div className="tf-report-footer-secondary">
          {onNewGame && (
            <button type="button" className="tf-btn tf-btn--quiet" onClick={onNewGame}>
              {isDe ? 'Neues Spiel' : 'New Game'}
            </button>
          )}
          {onResetGame && (
            <button type="button" className="tf-btn tf-btn--quiet" onClick={onResetGame}>
              {isDe ? 'Zurücksetzen' : 'Reset'}
            </button>
          )}
        </div>
      </footer>
    </section>
  );
}
