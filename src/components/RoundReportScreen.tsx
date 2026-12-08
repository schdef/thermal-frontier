import { useState } from 'react';
import { AlienAvatar } from './AlienAvatar';
import { useI18n } from '../i18n/I18nContext';
import { getCommanderProfile, getRivalsForCommander } from '../simulation/constants';
import type {
  CommanderId,
  PlantTelemetry,
  ResourceDepletion,
  RoundSettlement,
  ShiftTelemetrySample,
} from '../simulation/types';
import type { SettlementLine } from '../ui/types';

export interface RoundReportScreenProps {
  campaignRound: number;
  totalProfit: number;
  profitPercentage: number;
  depletion: ResourceDepletion;
  lines: SettlementLine[];
  settlement?: RoundSettlement;
  telemetry?: PlantTelemetry;
  telemetryHistory?: ShiftTelemetrySample[];
  continueLabel?: string;
  mineralsDiscovered?: number;
  groundStabilityScore?: number;
  drilledLavaFields?: number;
  drilledCreditPotential?: number;
  selectedCommanderId?: CommanderId;
  rivalNetWorth?: Record<string, number>;
  onContinue: () => void;
  onNewGame?: () => void;
  onResetGame?: () => void;
}

function formatSignedPercent(pct: number): string {
  const rounded = Math.round(pct);
  return rounded >= 0 ? `+${rounded}%` : `${rounded}%`;
}

export function RoundReportScreen({
  campaignRound,
  totalProfit,
  profitPercentage = 0,
  depletion,
  lines,
  settlement,
  telemetry,
  telemetryHistory = [],
  continueLabel,
  mineralsDiscovered,
  groundStabilityScore,
  drilledLavaFields,
  drilledCreditPotential,
  selectedCommanderId = 'solis',
  rivalNetWorth = {},
  onContinue,
  onNewGame,
  onResetGame,
}: RoundReportScreenProps) {
  const [activeTab, setActiveTab] = useState<'overview' | 'telemetry' | 'expenses'>('overview');
  const { lang, signedMoney, money } = useI18n();
  const isDe = lang === 'de';
  const playerProfile = getCommanderProfile(selectedCommanderId);
  const rivals = getRivalsForCommander(selectedCommanderId);
  const isPositive = totalProfit > 0;
  const isNegative = totalProfit < 0;
  const profitClass = isPositive
    ? 'is-positive'
    : isNegative
      ? 'is-negative'
      : 'is-neutral';

  const thermalPercent = Math.max(
    0,
    Math.min(100, Math.round(depletion?.thermalDepletionPercent ?? 0)),
  );
  const mineralsPercent = Math.max(
    0,
    Math.min(100, Math.round(depletion?.mineralsDepletionPercent ?? 0)),
  );
  const groundPercent = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        groundStabilityScore ??
          depletion?.stableGroundRemainingPercent ??
          100 - (depletion?.stableGroundDepletionPercent ?? 0),
      ),
    ),
  );

  const roiPercent = settlement?.roiPercent ?? profitPercentage;
  const exportedMWh = Math.round(
    settlement?.powerGeneratedMWh ?? telemetry?.totalEnergyExportedMWh ?? 0,
  );
  const efficiencyPct = Math.round(
    (telemetry?.heatExchangerEfficiency ?? 0.94) * 100,
  );
  const wellsCount = settlement?.wellsDrilled ?? 1;

  const feedbackHeadline = isPositive
    ? roiPercent >= 25
      ? isDe
        ? 'Starke Geothermie-Rendite!'
        : 'Strong geothermal return!'
      : isDe
        ? 'Profitable Förderrunde.'
        : 'Profitable extraction round.'
    : isDe
      ? 'Betriebskosten überstiegen den Umsatz.'
      : 'Operating costs exceeded revenue.';

  const feedbackBody = isPositive
    ? thermalPercent >= 75
      ? isDe
        ? 'Hohe Reservoir-Ausschöpfung — wähle nächste Runde Nachbarfelder in aktiven Hitzegürteln.'
        : 'Reservoir depletion is high — watch reinjection return flow and survey neighboring hot belt sectors next round.'
      : isDe
        ? 'Saubere Bohrung und Transporter-Taktung hielten deine Marge gesund.'
        : 'Balanced well placement and market timing kept margins healthy.'
    : isDe
      ? 'Nutze in der nächsten Auktion günstige Felder nahe ertragreicher Vorrunden-Sektoren.'
      : 'Survey carefully before bidding high, avoid overflow/fault penalties, and target rich neighbors next round.';

  return (
    <section
      className="tf-screen tf-round-report-screen"
      aria-labelledby="report-heading"
    >
      {/* Top Header Row */}
      <header className="tf-screen-top-row">
        <div className="tf-screen-title-group">
          <span className="tf-screen-badge-icon" aria-hidden="true">
            🏁
          </span>
          <div className="tf-screen-title-copy">
            <h1 id="report-heading">{isDe ? 'Rundenbericht' : 'Round Report'}</h1>
            <span>
              {isDe ? 'Deine Leistung in dieser Runde' : 'Your performance this round'}
            </span>
          </div>
        </div>

        <div className="tf-report-tabs" role="tablist" aria-label={isDe ? 'Berichts-Ansichten' : 'Report Views'}>
          {(
            [
              { id: 'overview', label: isDe ? 'Übersicht' : 'Overview' },
              { id: 'telemetry', label: isDe ? 'Telemetrie' : 'Telemetry' },
              { id: 'expenses', label: isDe ? 'Ausgaben' : 'Expenses' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`tf-report-tab-btn ${activeTab === tab.id ? 'is-active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="tf-screen-meta-pills">
          <span className="tf-pill">
            {isDe ? `Runde ${campaignRound} abgeschlossen` : `Round ${campaignRound} Completed`}
          </span>
        </div>
      </header>

      {activeTab === 'telemetry' && (() => {
        const samples =
          telemetryHistory.length >= 2
            ? telemetryHistory
            : [
                {
                  tSec: 0,
                  cash: 1_000,
                  revenue: 0,
                  westPrice: 40,
                  eastPrice: 40,
                  storedTH: 0,
                  spillPenaltyTotal: 0,
                },
                {
                  tSec: 60,
                  cash: Math.round(totalProfit + 1_000),
                  revenue: Math.round(settlement?.revenue ?? 0),
                  westPrice: Math.round(telemetry?.gridExportPrice ?? 42),
                  eastPrice: Math.round((telemetry?.gridExportPrice ?? 40) * 0.96),
                  storedTH: Math.round(telemetry?.storageTankLevelTH ?? 0),
                  spillPenaltyTotal: 0,
                },
              ];
        const maxT = Math.max(1, samples[samples.length - 1].tSec);
        const maxVal = Math.max(
          100,
          ...samples.flatMap((s) => [s.revenue, s.cash, s.storedTH]),
        );
        const toPts = (pick: (s: ShiftTelemetrySample) => number) =>
          samples
            .map((s) => {
              const x = 16 + (s.tSec / maxT) * 368;
              const y = 132 - Math.max(0, Math.min(1, pick(s) / maxVal)) * 112;
              return `${x.toFixed(1)},${y.toFixed(1)}`;
            })
            .join(' ');
        const maxPrice = Math.max(10, ...samples.flatMap((s) => [s.westPrice, s.eastPrice]));
        const toPricePts = (pick: (s: ShiftTelemetrySample) => number) =>
          samples
            .map((s) => {
              const x = 16 + (s.tSec / maxT) * 368;
              const y = 132 - Math.max(0, Math.min(1, pick(s) / maxPrice)) * 112;
              return `${x.toFixed(1)},${y.toFixed(1)}`;
            })
            .join(' ');
        const peakRev = Math.max(...samples.map((s) => s.revenue));
        const totalSpill = samples[samples.length - 1]?.spillPenaltyTotal ?? 0;

        return (
          <div className="tf-report-analytics-card">
            <strong>
              {isDe
                ? '📈 Schicht-Telemetrie (Credits, Umsatz & Börsenpreise)'
                : '📈 Shift Telemetry Graph (Credits, Revenue & Market Prices)'}
            </strong>
            <svg viewBox="0 0 400 148" className="tf-telemetry-svg" role="img" aria-label="Shift telemetry chart">
              <line x1="16" y1="20" x2="16" y2="132" stroke="#334155" strokeWidth="1" />
              <line x1="16" y1="132" x2="384" y2="132" stroke="#334155" strokeWidth="1" />
              <polyline fill="none" stroke="#22c55e" strokeWidth="2.4" points={toPts((s) => s.revenue)} />
              <polyline fill="none" stroke="#38bdf8" strokeWidth="2" points={toPts((s) => s.cash)} />
              <polyline fill="none" stroke="#fbbf24" strokeWidth="1.6" strokeDasharray="4 3" points={toPricePts((s) => s.westPrice)} />
              <polyline fill="none" stroke="#f97316" strokeWidth="1.6" strokeDasharray="2 3" points={toPricePts((s) => s.eastPrice)} />
            </svg>
            <div className="tf-telemetry-legend">
              <span style={{ color: '#22c55e' }}>● {isDe ? 'Umsatz' : 'Revenue'}: {money(peakRev)}</span>
              <span style={{ color: '#38bdf8' }}>● {isDe ? 'Guthaben' : 'Cash'}</span>
              <span style={{ color: '#fbbf24' }}>--- West (€/MWh)</span>
              <span style={{ color: '#f97316' }}>··· East (€/MWh)</span>
              <span>🌋 {isDe ? 'Überlauf-Strafen' : 'Spill Penalties'}: {money(totalSpill)}</span>
            </div>
          </div>
        );
      })()}

      {activeTab === 'expenses' && (() => {
        const cats = [
          { label: isDe ? 'Landrechte' : 'Land Lease', amount: settlement?.costs.land ?? 0, color: '#38bdf8' },
          { label: isDe ? 'Scan Cars & Scans' : 'Survey / Scans', amount: settlement?.costs.survey ?? 0, color: '#22d3ee' },
          { label: isDe ? 'Bohrungen' : 'Drilling', amount: settlement?.costs.drilling ?? 0, color: '#f97316' },
          { label: isDe ? 'Leitungen' : 'Pipes', amount: settlement?.costs.pipes ?? 0, color: '#a855f7' },
          { label: isDe ? 'Ausbau & Depot' : 'Upgrades & Fleet', amount: settlement?.costs.upgrades ?? 0, color: '#eab308' },
          { label: isDe ? 'Betrieb & Strafen' : 'Operations', amount: settlement?.costs.operating ?? 0, color: '#ef4444' },
          ...(settlement?.loanInterest && settlement.loanInterest > 0
            ? [{ label: isDe ? 'Kreditzinsen' : 'Loan Interest', amount: settlement.loanInterest, color: '#f43f5e' }]
            : []),
        ];
        const totalExpense = Math.max(1, cats.reduce((s, c) => s + Math.max(0, c.amount), 0));
        const r = 44;
        const circ = 2 * Math.PI * r;
        let offset = 0;

        return (
          <div className="tf-report-analytics-card">
            <strong>{isDe ? '🍩 Ausgaben-Verteilung nach Kategorie' : '🍩 Expense Breakdown by Category'}</strong>
            <div className="tf-expense-breakdown-grid">
              <svg width="120" height="120" viewBox="0 0 120 120" role="img" aria-label="Expense donut chart">
                <circle cx="60" cy="60" r={r} fill="none" stroke="#0f172a" strokeWidth="18" />
                {cats.map((c) => {
                  const seg = (Math.max(0, c.amount) / totalExpense) * circ;
                  const dash = `${seg} ${circ}`;
                  const segOffset = -offset;
                  offset += seg;
                  return seg > 0 ? (
                    <circle
                      key={c.label}
                      cx="60"
                      cy="60"
                      r={r}
                      fill="none"
                      stroke={c.color}
                      strokeWidth="18"
                      strokeDasharray={dash}
                      strokeDashoffset={segOffset}
                      transform="rotate(-90 60 60)"
                    />
                  ) : null;
                })}
                <text x="60" y="63" textAnchor="middle" fill="#f8fafc" fontSize="11" fontWeight="900">
                  {money(cats.reduce((s, c) => s + Math.max(0, c.amount), 0))}
                </text>
              </svg>
              <div className="tf-expense-bars">
                {cats.map((c) => {
                  const pct = Math.min(100, Math.round((Math.max(0, c.amount) / totalExpense) * 100));
                  return (
                    <div key={c.label} className="tf-expense-bar-row">
                      <span>{c.label}</span>
                      <div className="tf-expense-bar-track">
                        <div
                          className="tf-expense-bar-fill"
                          style={{ width: `${pct}%`, background: c.color }}
                        />
                      </div>
                      <strong>{money(c.amount)} ({pct}%)</strong>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Main Two-Column Zero-Scroll Report Body */}
      {activeTab === 'overview' && (
      <div className="tf-report-body">
        {/* Left Column: Profit Hero + Performance + Financial Breakdown */}
        <div className="tf-report-col">
          <article className="tf-report-card tf-report-card--profit">
            <div className="tf-report-hero-top">
              <div className="tf-report-hero-player">
                <AlienAvatar
                  characterId={playerProfile.id}
                  size={52}
                  mood={isPositive ? 'happy' : 'sad'}
                  accentColor={playerProfile.color}
                  label={playerProfile.name}
                />
                <div className="tf-profit-hero-left">
                  <span className="tf-card-label">
                    {isDe ? '⭐ Gesamtgewinn' : '⭐ Total Profit'}
                  </span>
                  <div className={`tf-giant-profit-number ${profitClass}`}>
                    {signedMoney(totalProfit)}
                  </div>
                </div>
              </div>

              <div
                className={`tf-profit-badge-pill ${
                  profitPercentage >= 0 ? 'is-positive' : 'is-negative'
                }`}
              >
                <span aria-hidden="true">
                  {profitPercentage >= 0 ? '⬆' : '⬇'}
                </span>
                <strong>{formatSignedPercent(profitPercentage)}</strong>
              </div>
            </div>

            <div className="tf-report-kpis-row">
              <div className="tf-kpi-chip">
                <span>ROI</span>
                <strong>{formatSignedPercent(roiPercent)}</strong>
              </div>
              <div className="tf-kpi-chip">
                <span>{isDe ? 'Exportiert' : 'Exported'}</span>
                <strong>{exportedMWh} MWh</strong>
              </div>
              <div className="tf-kpi-chip">
                <span>{isDe ? 'Effizienz' : 'Efficiency'}</span>
                <strong>{efficiencyPct}%</strong>
              </div>
              <div className="tf-kpi-chip">
                <span>{isDe ? 'Bohrungen' : 'Wells'}</span>
                <strong>{wellsCount}</strong>
              </div>
              {typeof drilledLavaFields === 'number' && (
                <div className="tf-kpi-chip">
                  <span>{isDe ? 'Lavafelder' : 'Lava Fields'}</span>
                  <strong>🔥 {drilledLavaFields}</strong>
                </div>
              )}
              {typeof drilledCreditPotential === 'number' && (
                <div className="tf-kpi-chip">
                  <span>{isDe ? 'Feld-Potenzial' : 'Field Potential'}</span>
                  <strong>{money(drilledCreditPotential)}</strong>
                </div>
              )}
            </div>
          </article>

          <div className="tf-report-financial-ledger">
            <h2 className="tf-ledger-heading">
              {isDe ? 'Einnahmen & Kosten' : 'Revenue & Cost Breakdown'}
            </h2>
            <div className="tf-ledger-lines-grid">
              {lines.map((line, idx) => (
                <div
                  key={`${line.label}-${idx}`}
                  className={`tf-ledger-line tf-tone-${line.tone ?? 'muted'}`}
                >
                  <span className="tf-ledger-label">{line.label}</span>
                  <strong className="tf-ledger-value">{line.value}</strong>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Column: Resource Depletion Bars + Constructive Feedback */}
        <div className="tf-report-col">
          <article className="tf-report-card tf-report-card--depletion">
            <span className="tf-card-label">
              {isDe ? 'Ressourcen-Verbrauch' : 'Resource Depletion'}
            </span>

            <div className="tf-depletion-bars-stack">
              <div>
                <div className="tf-depletion-label">
                  <span>{isDe ? '🔥 Wärmeenergie' : '🔥 Thermal Energy'}</span>
                  <span className="tf-depletion-sub">
                    ({100 - thermalPercent}% {isDe ? 'übrig' : 'left'})
                  </span>
                  <strong className="tf-depletion-percent">
                    {thermalPercent}%
                  </strong>
                </div>
                <div className="tf-progress-track">
                  <div
                    className="tf-progress-fill tf-fill--thermal"
                    style={{ width: `${thermalPercent}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="tf-depletion-label">
                  <span>{isDe ? '💎 Minerale' : '💎 Minerals'}</span>
                  {typeof mineralsDiscovered === 'number' && (
                    <span className="tf-depletion-sub">
                      ({mineralsDiscovered} {isDe ? 'gefunden' : 'found'})
                    </span>
                  )}
                  <strong className="tf-depletion-percent">
                    {mineralsPercent}%
                  </strong>
                </div>
                <div className="tf-progress-track">
                  <div
                    className="tf-progress-fill tf-fill--minerals"
                    style={{ width: `${mineralsPercent}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="tf-depletion-label">
                  <span>{isDe ? '🌱 Bodenstabilität' : '🌱 Stable Ground'}</span>
                  <strong className="tf-depletion-percent">
                    {groundPercent}%
                  </strong>
                </div>
                <div className="tf-progress-track">
                  <div
                    className="tf-progress-fill tf-fill--ground"
                    style={{ width: `${groundPercent}%` }}
                  />
                </div>
              </div>
            </div>
          </article>

            <div className="tf-report-feedback-card">
              <strong>{feedbackHeadline}</strong>
              <p>{feedbackBody}</p>
            </div>

            <div
              className="tf-report-aliens-strip"
              aria-label={isDe ? 'Alien-Konkurrenten & Reaktionen' : 'Alien Operators Standing / Round End Reactions'}
            >
              {rivals.slice(0, 3).map((rival) => {
                const worth = Math.round(rivalNetWorth[rival.name] ?? rival.startingBudget);
                const rivalMood = isPositive ? 'competitive' : 'happy';
                const reaction = isPositive
                  ? isDe
                    ? '„Wir holen auf!“'
                    : '“We’ll out-drill you!”'
                  : isDe
                    ? '„Hehe, mehr Magma für uns!“'
                    : '“Hehe, our magma now!”';

                return (
                  <div key={rival.id} className="tf-report-alien-chip">
                    <AlienAvatar
                      characterId={rival.name}
                      size={30}
                      mood={rivalMood}
                      accentColor={rival.color}
                    />
                    <div className="tf-report-alien-meta">
                      <strong>{rival.name.split(' ')[0]}</strong>
                      <span>{reaction}</span>
                      <b>{money(worth)}</b>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Bottom Action Footer */}
      <footer className="tf-report-footer-action">
        {(onNewGame || onResetGame) && (
          <div className="tf-report-footer-secondary">
            {onNewGame && (
              <button
                type="button"
                className="tf-btn tf-btn--quiet"
                onClick={onNewGame}
              >
                {isDe ? 'Neues Spiel' : 'New Game'}
              </button>
            )}
            {onResetGame && (
              <button
                type="button"
                className="tf-btn tf-btn--quiet"
                onClick={onResetGame}
              >
                {isDe ? 'Zurücksetzen' : 'Reset'}
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          className="tf-btn-report-continue"
          onClick={onContinue}
        >
          {continueLabel ?? (isDe ? 'Weiter ▶' : 'Continue ▶')}
        </button>
      </footer>
    </section>
  );
}
