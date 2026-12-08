import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LandAuctionScreen } from './components/LandAuctionScreen';
import { LiveOperationScreen } from './components/LiveOperationScreen';
import { NextActionCard } from './components/NextActionCard';
import { PhaseRail } from './components/PhaseRail';
import { PlanetSelectScreen } from './components/PlanetSelectScreen';
import { ResourceBar } from './components/ResourceBar';
import { RoundReportScreen } from './components/RoundReportScreen';
import { StationHubScreen } from './components/StationHubScreen';
import {
  addTestCredits,
  advanceAuctionTime,
  advanceToNextRound,
  buyTransportRover,
  completeSession,
  computePlayerNetWorth,
  continueGame,
  createRoundSession,
  dispatchScanCar,
  enterStationHub,
  getUnlockedPlanetIds,
  issueCreditLoan,
  launchPlanetSession,
  proceedToOperations,
  purchaseDrillSpeedUpgrade,
  purchasePermanentTech,
  relocateDrillRig,
  resetGame,
  retryAuction,
  selectCommander,
  selectParcel,
  setDispatchPolicy,
  setMarketVehicleAllocation,
  setSimulationSpeed,
  settleSession,
  startLiveWellDrilling,
  startLiveWellReaming,
  startNewGame,
  submitBid,
  switchHubPlanet,
  tickSession,
  toggleDrillSnapToLayer,
  toggleSimulationPause,
  upgradeDepotCapacity,
  upgradeRoverCapacity,
  withdrawFromAuction,
  type RoundPhase,
  type RoundSession,
} from './game/session';
import {
  clearSavedSession,
  hasSavedSession,
  loadSession,
  saveSession,
} from './game/storage';
import { LanguageProvider, useI18n } from './i18n/I18nContext';
import { estimateParcelCreditPotential } from './simulation/generation';
import { getAvailableCash, getCommittedAmount } from './simulation/auction';
import { SIMULATION_DEFAULTS } from './simulation/constants';
import type { RivalCompany } from './simulation/types';
import type { Parcel as UiParcel, ResourceValue } from './ui/types';

export interface AppProps {
  initialPhase?: RoundPhase;
}

function formatBidderLabel(
  bidderId: string | null | undefined,
  rivals: Array<{ id: string; name: string }> = [],
  playerLabel = 'You',
): string {
  if (!bidderId) return '—';
  if (bidderId === 'player') return playerLabel;
  const rival = rivals.find((r) => r.id === bidderId);
  return rival ? rival.name.split(' ')[0] : 'Rival';
}

function isLiveOpsPhase(phase: RoundPhase): boolean {
  return (
    phase === 'survey' ||
    phase === 'drill' ||
    phase === 'operate' ||
    phase === 'production'
  );
}

function AppInner({ initialPhase }: AppProps) {
  const { lang, money, t } = useI18n();
  const isDe = lang === 'de';
  const [hasSave, setHasSave] = useState<boolean>(() => hasSavedSession());
  const [shiftRevealActive, setShiftRevealActive] = useState(false);
  const [tutorialDone, setTutorialDone] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage?.getItem('thermal-frontier-tutorial-done') === '1';
    } catch {
      return false;
    }
  });
  const [session, setSession] = useState<RoundSession>(() => {
    const saved = loadSession();
    if (saved) {
      return initialPhase ? { ...saved, phase: initialPhase } : continueGame(saved);
    }
    return createRoundSession(42, undefined, {
      initialPhase: initialPhase ?? 'planet',
    });
  });

  const lastTickTimeRef = useRef<number>(Date.now());

  // 1s interval loop for Land Auction countdown
  useEffect(() => {
    if (session.isPaused || session.speed === 0) return undefined;
    if (session.phase !== 'auction') return undefined;
    if (session.ownedParcelIds.length > 0) return undefined;

    const timer = window.setInterval(() => {
      setSession((current) => {
        if (current.phase !== 'auction' || current.ownedParcelIds.length > 0) return current;
        const next = advanceAuctionTime(current, current.speed || 1);
        return next.phase === 'survey' ? { ...next, phase: 'auction' } : next;
      });
    }, 1_000);

    return () => window.clearInterval(timer);
  }, [session.isPaused, session.phase, session.speed, session.ownedParcelIds.length]);

  // Smooth 20fps (50ms) animation/simulation loop for Live Operations
  useEffect(() => {
    if (session.isPaused || session.speed === 0) return undefined;
    if (!['drill', 'operate', 'production', 'survey'].includes(session.phase)) {
      return undefined;
    }
    if (session.plant.operatingState === 'completed') {
      return undefined;
    }

    lastTickTimeRef.current = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      const elapsedSec = (now - lastTickTimeRef.current) / 1000;
      lastTickTimeRef.current = now;
      const dt = Math.min(0.1, Math.max(0.01, Number.isFinite(elapsedSec) ? elapsedSec : 0.05));

      setSession((current) => {
        if (
          current.isPaused ||
          current.speed === 0 ||
          current.plant.operatingState === 'completed' ||
          !isLiveOpsPhase(current.phase)
        ) {
          return current;
        }
        const active =
          current.phase === 'survey' ? proceedToOperations(current) : current;
        const stepped = tickSession(active, dt);
        if (
          stepped.plant.roundTimeRemainingSeconds <= 0 ||
          stepped.plant.operatingState === 'completed'
        ) {
          setShiftRevealActive(true);
          return stepped;
        }
        return stepped;
      });
    }, 50);

    return () => window.clearInterval(timer);
  }, [session.isPaused, session.phase, session.speed, session.plant.operatingState]);

  // Brief 3.5s End-of-Shift Subsurface Lidar Reveal before transitioning into settled Report
  useEffect(() => {
    if (!shiftRevealActive || !isLiveOpsPhase(session.phase)) return undefined;
    const timer = window.setTimeout(() => {
      setShiftRevealActive(false);
      setSession((curr) => completeSession(curr));
    }, 3_500);
    return () => window.clearTimeout(timer);
  }, [shiftRevealActive, session.phase]);

  // Persist session changes
  useEffect(() => {
    saveSession(session);
    setHasSave(true);
  }, [session]);

  const activeParcelId =
    session.ownedParcelId ??
    session.ownedParcelIds[0] ??
    session.selectedParcelId ??
    session.parcels[0]?.id;

  const activeParcel =
    session.parcels.find((p) => p.id === activeParcelId) ?? session.parcels[0];

  const selectedAuctionId =
    session.selectedParcelId ?? session.auction.parcelId ?? session.parcels[0]?.id;
  const activeAuction =
    (selectedAuctionId ? session.auctions[selectedAuctionId] : undefined) ??
    session.auction;

  const committedAuctionCash = useMemo(
    () => getCommittedAmount(session.auctions, 'player'),
    [session.auctions],
  );

  const availableAuctionCash = useMemo(
    () => getAvailableCash(session.auctions, session.cash, 'player'),
    [session.auctions, session.cash],
  );

  // Strictly public clues ONLY on auction parcel cards — never leak hidden reservoirs
  const uiParcels = useMemo<UiParcel[]>(() => {
    return session.parcels.map((parcel, index) => {
      const auc = session.auctions[parcel.id];
      const currentBid = auc?.currentBid ?? 50 + index * 10;
      const nextBid = auc?.nextMinimumBid ?? currentBid + 10;
      const bidder = formatBidderLabel(
        auc?.winnerId ?? auc?.highBidder,
        (auc?.rivals as Array<{ id: string; name: string }> | undefined) ?? [],
        t.common.player,
      );
      const timeLeftSeconds = Math.ceil(auc?.timeRemainingSeconds ?? 0);

      return {
        id: parcel.id,
        name: parcel.name ?? `Sector parcel ${index + 1}`,
        region: `${session.planet.name} · ${parcel.biome ?? 'Geothermal'}`,
        terrain: `${parcel.publicClues.visibleFissures} visible fissures · ${parcel.biome ?? 'basalt'} terrain`,
        clue: `${Math.round(parcel.publicClues.surfaceTemperature)}°C surface · ${parcel.publicClues.stabilityHint ?? 'moderate'}`,
        temperature: `${Math.round(parcel.publicClues.surfaceTemperature)}°C`,
        depth: `${parcel.publicClues.visibleFissures} fissures`,
        potential:
          parcel.publicClues.surfaceHeatSignal === 'high'
            ? 'High'
            : parcel.publicClues.surfaceHeatSignal === 'low'
              ? 'Low'
              : 'Medium',
        marketDistance: `${Math.round(parcel.publicClues.marketDistance)} km`,
        currentBid,
        nextBid,
        bidder,
        timeLeft: `${String(timeLeftSeconds).padStart(2, '0')}s`,
        trend: auc?.highBidder ? 'rising' : index % 2 ? 'watched' : 'steady',
        featured: index === 0,
      };
    });
  }, [session.auctions, session.parcels, session.planet.name]);

  const resources = useMemo<ResourceValue[]>(() => {
    return [
      {
        label: t.common.credits,
        value: money(session.cash),
        tone: 'signal',
        icon: '◈',
      },
      {
        label: isDe ? 'Lager' : 'Storage',
        value: `${Math.round(session.plant.storageTankTH ?? session.storageTherm)} TH`,
        tone: 'ember',
        icon: 'ϟ',
      },
      {
        label: 'Export',
        value: `${session.powerGeneratedMWh.toFixed(1)} MWh`,
        tone: 'ice',
        icon: '⚡',
      },
      {
        label: t.common.round,
        value: `0${session.campaignRound}`,
        tone: 'neutral',
        icon: '◷',
      },
    ];
  }, [
    isDe,
    money,
    session.campaignRound,
    session.cash,
    session.plant.storageTankTH,
    session.powerGeneratedMWh,
    session.storageTherm,
    t.common.credits,
    t.common.round,
  ]);

  const allAuctionsEndedWithoutParcel =
    session.phase === 'auction' &&
    session.ownedParcelIds.length === 0 &&
    Object.values(session.auctions).every((auc) => auc.status === 'ended');

  const disabledPhases = useMemo<RoundPhase[]>(() => {
    const disabled: RoundPhase[] = [];
    const ownsParcel =
      session.ownedParcelIds.length > 0 || Boolean(session.ownedParcelId);
    if (!ownsParcel) {
      disabled.push('survey', 'drill', 'operate', 'settled');
    }
    if (!session.settlement && session.phase !== 'hub') {
      disabled.push('hub');
    }
    return disabled;
  }, [session.ownedParcelId, session.ownedParcelIds.length, session.settlement, session.phase]);

  const playerNetWorth = useMemo(() => computePlayerNetWorth(session), [session]);
  const unlockedPlanetIds = useMemo(
    () => getUnlockedPlanetIds(playerNetWorth, session.unlockedPlanetIds),
    [playerNetWorth, session.unlockedPlanetIds],
  );

  // Handlers
  const handleStartRound = (planetId?: string) => {
    setSession((current) => {
      if (current.phase === 'planet') {
        return launchPlanetSession(current);
      }
      return createRoundSession(current.seed + 1, undefined, {
        planetId: planetId ?? current.planetId,
        initialPhase: 'auction',
        campaignRound: current.campaignRound,
        totalCampaignProfit: current.totalCampaignProfit,
      });
    });
  };

  const handleNewGame = () => {
    clearSavedSession();
    setHasSave(false);
    setSession(startNewGame(session.seed + 1, { initialPhase: 'auction' }));
  };

  const handleContinueSaved = () => {
    const saved = loadSession();
    if (saved) {
      setSession(continueGame(saved));
    }
  };

  const handleResetGame = () => {
    clearSavedSession();
    setHasSave(false);
    setSession(resetGame(42, { initialPhase: 'planet' }));
  };

  const handleSelectPhase = (targetPhase: RoundPhase) => {
    if (disabledPhases.includes(targetPhase)) return;
    if (targetPhase === 'settled') {
      setSession((curr) =>
        curr.settlement ? { ...curr, phase: 'settled' } : completeSession(curr),
      );
      return;
    }
    if (targetPhase === 'hub') {
      setSession((curr) => (curr.phase === 'hub' ? curr : enterStationHub(curr)));
      return;
    }
    if (isLiveOpsPhase(targetPhase)) {
      setSession((curr) => proceedToOperations(curr));
      return;
    }
    setSession((curr) => ({ ...curr, phase: targetPhase }));
  };

  const activeSettlement = useMemo(
    () =>
      session.phase === 'settled' || session.phase === 'report'
        ? session.settlement ?? settleSession(session)
        : session.settlement,
    [session],
  );

  const settlementLines = useMemo(() => {
    if (!activeSettlement) return [];
    return [
      {
        label: isDe ? 'Stromeinnahmen' : 'Electricity revenue',
        value: money(activeSettlement.revenue),
        tone: 'positive' as const,
      },
      ...((activeSettlement.timeBonus ?? 0) > 0
        ? [
            {
              label: isDe ? 'Zeitbonus (Restzeit)' : 'Time bonus (time left)',
              value: money(activeSettlement.timeBonus ?? 0),
              tone: 'positive' as const,
            },
          ]
        : []),
      {
        label: isDe ? 'Landrechte' : 'Land rights',
        value: `−${money(activeSettlement.costs.land)}`,
        tone: 'negative' as const,
      },
      {
        label: isDe ? 'Scans & Erkundung' : 'Surveys',
        value: `−${money(activeSettlement.costs.survey)}`,
        tone: 'negative' as const,
      },
      {
        label: isDe ? 'Bohrungen' : 'Drilling',
        value: `−${money(activeSettlement.costs.drilling)}`,
        tone: 'negative' as const,
      },
      {
        label: isDe ? 'Leitungen' : 'Pipes',
        value: `−${money(activeSettlement.costs.pipes)}`,
        tone: 'negative' as const,
      },
      {
        label: isDe ? 'Ausbau / Flotte' : 'Upgrades',
        value: `−${money(activeSettlement.costs.upgrades)}`,
        tone: 'negative' as const,
      },
      {
        label: isDe ? 'Betrieb & Strafen' : 'Operations',
        value: `−${money(activeSettlement.costs.operating)}`,
        tone: 'negative' as const,
      },
      ...((activeSettlement.loanInterest ?? 0) > 0
        ? [
            {
              label: isDe ? 'Orbital-Kreditzins' : 'Orbital Loan Interest',
              value: `−${money(activeSettlement.loanInterest ?? 0)}`,
              tone: 'negative' as const,
            },
          ]
        : []),
      {
        label: isDe ? 'Nettoergebnis' : 'Net profit',
        value: money(activeSettlement.profit),
        tone:
          activeSettlement.profit >= 0
            ? ('positive' as const)
            : ('negative' as const),
      },
    ];
  }, [activeSettlement, isDe, money]);

  let workspace: ReactNode;

  if (session.phase === 'planet') {
    workspace = (
      <PlanetSelectScreen
        currentPlanet={session.planet}
        campaignRound={session.campaignRound}
        playerCash={session.cash}
        hasSavedGame={hasSave}
        selectedCommanderId={session.selectedCommanderId}
        unlockedPlanetIds={unlockedPlanetIds}
        playerNetWorth={playerNetWorth}
        onSelectCommander={(commanderId) =>
          setSession((current) => selectCommander(current, commanderId))
        }
        onStartRound={handleStartRound}
        onNewGame={handleNewGame}
        onContinue={handleContinueSaved}
        onResetGame={handleResetGame}
      />
    );
  } else if (session.phase === 'hub') {
    workspace = (
      <StationHubScreen
        campaignRound={session.campaignRound}
        cash={session.cash}
        playerNetWorth={playerNetWorth}
        totalCampaignProfit={session.totalCampaignProfit}
        careerRevenue={session.careerRevenue}
        selectedCommanderId={session.selectedCommanderId}
        permanentUpgrades={session.permanentUpgrades}
        rivalNetWorth={session.rivalNetWorth}
        currentPlanetId={session.planetId}
        unlockedPlanetIds={unlockedPlanetIds}
        onPurchaseTech={(techId) =>
          setSession((current) => purchasePermanentTech(current, techId))
        }
        onSwitchPlanet={(planetId) =>
          setSession((current) => switchHubPlanet(current, planetId))
        }
        onLaunchNextAuction={() =>
          setSession((current) => advanceToNextRound(current))
        }
        onNewGame={handleNewGame}
        onResetGame={handleResetGame}
      />
    );
  } else if (session.phase === 'auction') {
    workspace = (
      <LandAuctionScreen
        parcels={uiParcels}
        rawParcels={session.parcels}
        auctions={session.auctions}
        rivals={(activeAuction.rivals as RivalCompany[] | undefined) ?? undefined}
        selectedCommanderId={session.selectedCommanderId}
        budget={availableAuctionCash}
        committedCash={committedAuctionCash}
        selectedParcelId={selectedAuctionId}
        currentBid={activeAuction.currentBid}
        timeRemainingSeconds={activeAuction.timeRemainingSeconds}
        isOpen={activeAuction.status === 'open'}
        auctionEnded={activeAuction.status === 'ended'}
        playerWon={
          session.ownedParcelIds.length > 0 ||
          (activeAuction.status === 'ended' &&
            activeAuction.winnerId === 'player')
        }
        highBidder={activeAuction.highBidder}
        onSelectParcel={(parcel) =>
          setSession((current) => selectParcel(current, parcel.id))
        }
        onBid={(parcel, customAmount) =>
          setSession((current) => {
            const next = submitBid(current, customAmount ?? parcel.nextBid, parcel.id);
            return next.phase === 'survey' ? { ...next, phase: 'auction' } : next;
          })
        }
        onWithdraw={(parcel) =>
          setSession((current) => {
            const next = withdrawFromAuction(current, parcel.id);
            return next.phase === 'survey' ? { ...next, phase: 'auction' } : next;
          })
        }
        onProceedToSurvey={() =>
          setSession((current) => proceedToOperations(current))
        }
        onProceedToOperations={() =>
          setSession((current) => proceedToOperations(current))
        }
      />
    );
  } else if (isLiveOpsPhase(session.phase)) {
    const parcelWells = session.wells.filter(
      (w) => w.parcelId === activeParcel.id,
    );
    const parcelScans = session.surveys.filter(
      (s) => s.parcelId === activeParcel.id,
    );
    const parcelEchoScans = (session.echoScans ?? []).filter(
      (scan) => scan.parcelId === activeParcel.id,
    );

    workspace = (
      <LiveOperationScreen
        cash={session.cash}
        parcel={activeParcel}
        planet={session.planet}
        plant={session.plant}
        telemetry={session.plantTelemetry}
        wells={parcelWells}
        discoveredReservoirIds={session.discoveredReservoirIds}
        echoScans={parcelEchoScans}
        surveyScans={parcelScans}
        roverScans={session.roverScans}
        drillSpeedLevel={session.drillSpeedLevel ?? 1}
        drillUpgradeLevel={session.upgrades.drill}
        snapEnabled={session.drillSnapToLayer}
        isPaused={session.isPaused}
        speed={session.speed === 0 ? 1 : session.speed}
        permanentUpgrades={session.permanentUpgrades}
        selectedCommanderId={session.selectedCommanderId}
        debtPrincipal={session.debtPrincipal}
        loanLimit={session.loanLimit}
        loanInterestRate={session.debtInterestRate}
        isShiftRevealActive={shiftRevealActive}
        showTutorial={!tutorialDone && session.campaignRound === 1}
        initialPath={
          session.drillPath.length > 0
            ? session.drillPath
            : [{ ...SIMULATION_DEFAULTS.wellHeadStartPoint }]
        }
        onDispatchScanCar={(targetX) =>
          setSession((current) => dispatchScanCar(current, targetX))
        }
        onToggleSnap={() =>
          setSession((current) => toggleDrillSnapToLayer(current))
        }
        onStartDrilling={(points) =>
          setSession((current) => startLiveWellDrilling(current, points))
        }
        onStartReam={(wellId, start01, end01) =>
          setSession((current) => startLiveWellReaming(current, wellId, start01, end01))
        }
        onRelocateDrillRig={(targetX) =>
          setSession((current) => relocateDrillRig(current, targetX))
        }
        onUpgradeDrillSpeed={() =>
          setSession((current) => purchaseDrillSpeedUpgrade(current))
        }
        onSetDispatchPolicy={(policy) =>
          setSession((current) => setDispatchPolicy(current, policy))
        }
        onSetMarketVehicleAllocation={(side, count) =>
          setSession((current) => setMarketVehicleAllocation(current, side, count))
        }
        onBuyRover={() =>
          setSession((current) => buyTransportRover(current))
        }
        onUpgradeRover={() =>
          setSession((current) => upgradeRoverCapacity(current))
        }
        onUpgradeDepot={() =>
          setSession((current) => upgradeDepotCapacity(current))
        }
        onAddTestCredits={() =>
          setSession((current) => addTestCredits(current, 1_000))
        }
        onRequestLoan={(amount) =>
          setSession((current) => issueCreditLoan(current, amount))
        }
        onDismissReveal={() => {
          setShiftRevealActive(false);
          setSession((current) => completeSession(current));
        }}
        onDismissTutorial={() => {
          setTutorialDone(true);
          try {
            window.localStorage?.setItem('thermal-frontier-tutorial-done', '1');
          } catch {
            // Ignore restricted storage environments.
          }
        }}
        onTogglePause={() =>
          setSession((current) => toggleSimulationPause(current))
        }
        onSetSpeed={(nextSpeed) =>
          setSession((current) => setSimulationSpeed(current, nextSpeed))
        }
        onFinishRound={() => {
          setShiftRevealActive(false);
          setSession((current) => completeSession(current));
        }}
      />
    );
  } else {
    const reportSettlement = activeSettlement ?? settleSession(session);
    const mineralsCount =
      'discoveredMineralsCount' in reportSettlement &&
      typeof reportSettlement.discoveredMineralsCount === 'number'
        ? reportSettlement.discoveredMineralsCount
        : settleSession(session).discoveredMineralsCount;

    workspace = (
      <RoundReportScreen
        campaignRound={session.campaignRound}
        totalProfit={reportSettlement.profit}
        profitPercentage={reportSettlement.profitPercentage}
        depletion={reportSettlement.depletion}
        lines={settlementLines}
        settlement={reportSettlement}
        telemetry={session.plantTelemetry}
        telemetryHistory={session.telemetryHistory}
        continueLabel={isDe ? 'Zur Orbitalstation ▶' : 'Continue ▶'}
        mineralsDiscovered={mineralsCount}
        groundStabilityScore={reportSettlement.depletion.stableGroundRemainingPercent}
        drilledLavaFields={activeParcel?.reservoirs.length}
        drilledCreditPotential={
          activeParcel
            ? Math.max(
                estimateParcelCreditPotential(activeParcel),
                Math.round(reportSettlement.revenue),
              )
            : undefined
        }
        selectedCommanderId={session.selectedCommanderId}
        rivalNetWorth={session.rivalNetWorth}
        onContinue={() =>
          setSession((current) => enterStationHub(current))
        }
        onNewGame={handleNewGame}
        onResetGame={handleResetGame}
      />
    );
  }

  return (
    <main
      className={`tf-app-shell game-shell game-shell--${session.phase}`}
      aria-labelledby="game-title"
    >
      <span id="game-title" className="sr-only">
        Thermal Frontier · {session.planet.name} · Round {session.campaignRound}
      </span>

      <div className="tf-shell-top">
        <ResourceBar
          resources={resources}
          menuTitle={`Thermal Frontier · ${session.planet.name}`}
          roundLabel={`0${session.campaignRound}`}
          notice={session.notice}
          onNewGame={handleNewGame}
          centerSlot={
            <PhaseRail
              phase={session.phase}
              disabledPhases={disabledPhases}
              onSelectPhase={handleSelectPhase}
            />
          }
          actions={
            <>
              {session.phase !== 'planet' && (
                <button
                  type="button"
                  className="tf-btn tf-btn--quiet tf-menu-action-btn"
                  onClick={() =>
                    setSession((curr) => ({ ...curr, phase: 'planet' }))
                  }
                  title={isDe ? 'Planeten-Orbit' : 'Planet Orbit'}
                >
                  🪐 {isDe ? 'Planet wechseln' : 'Planet Orbit'}
                </button>
              )}
              <button
                type="button"
                className="tf-btn tf-btn--quiet tf-menu-action-btn"
                onClick={handleResetGame}
              >
                {isDe ? 'Zurücksetzen' : 'Reset'}
              </button>
            </>
          }
          onOpenLedger={() =>
            setSession((current) => ({
              ...current,
              notice: isDe
                ? `Kontoauszug: ${current.ledger.length} Buchungen · Guthaben ${money(current.cash)}.`
                : `Ledger: ${current.ledger.length} entries · Balance ${money(current.cash)}.`,
            }))
          }
        />
        {allAuctionsEndedWithoutParcel && (
          <button
            type="button"
            className="tf-btn tf-btn--cta"
            style={{
              position: 'fixed',
              top: 42,
              right: 12,
              zIndex: 45,
              padding: '5px 12px',
              fontSize: 11,
            }}
            onClick={() => setSession((curr) => retryAuction(curr))}
          >
            {isDe ? 'Auktion neu starten' : 'Retry Auction'}
          </button>
        )}
        <NextActionCard phase={session.phase} notice={session.notice} />
      </div>

      <div className="tf-app-main">{workspace}</div>

      <span className="sr-only" aria-live="polite">
        {session.notice}
      </span>
    </main>
  );
}

function App(props: AppProps) {
  return (
    <LanguageProvider>
      <AppInner {...props} />
    </LanguageProvider>
  );
}

export default App;
