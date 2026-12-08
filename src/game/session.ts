import {
  adjustBidStep,
  advanceAuction,
  createAuctionSet,
  finalizeCompanyParcelAssignments,
  getAvailableCash,
  getLeadingOpenParcelIdForBidder,
  placeBidInAuctionSet,
  settleAuction,
  tickAuctions,
  withdrawBidFromAuctionSet,
} from '../simulation/auction';
import {
  COMMANDER_PROFILES,
  DEFAULT_PERMANENT_UPGRADES,
  DEPOT_UPGRADE_TIERS,
  DRILL_UPGRADE_TIERS,
  ORBITAL_LOAN_DEFAULTS,
  PERMANENT_TECH_CATALOG,
  PLANET_UNLOCK_THRESHOLDS,
  RIVAL_COMPANIES,
  ROVER_FLEET_COSTS,
  ROVER_UPGRADE_TIERS,
  SIMULATION_DEFAULTS,
  ZEPHYR_7_CONFIG,
  getCommanderProfile,
  getRivalsForCommander,
} from '../simulation/constants';
import {
  addWaypoint,
  clearWaypoints,
  collectDiamondBonusesForWells,
  createLiveWellOrder,
  executeWellDrilling,
  getDrillSpeedTier,
  performUndergroundEchoScan,
  propagateConnectedPipeNetwork,
  startWellReamJob,
  summarizeParcelWells,
  undoWaypoint,
  validateDrillingPath,
} from '../simulation/drilling';
import { estimateParcelCreditPotential, generatePlanetParcels } from '../simulation/generation';
import {
  calculateThermMarketValue,
  cloneDualMarketDefaults,
  cloneSeededDualMarkets,
  DEFAULT_MARKET_PRICE_PER_MWH,
  evaluateDualMarkets,
  resolveAutoMarketAllocations,
} from '../simulation/market';
import type { PipeType } from '../simulation/pipes';
import { getPlanetConfig } from '../simulation/planets';
import { computePlantTelemetry, deriveReservoirTemperature } from '../simulation/reservoir';
import {
  TIME_BONUS_CREDITS_PER_MINUTE,
  settleGameState,
  type SettlementResult,
} from '../simulation/settlement';
import { performSurfaceScan, performSurvey } from '../simulation/survey';
import type {
  AuctionState,
  BidderId,
  CommanderId,
  DispatchPolicy,
  DrilledFieldHistoryEntry,
  MarketExchangeSide,
  Parcel,
  PermanentTechId,
  PermanentTechUpgrades,
  PipeTypeId,
  PlanetConfig,
  PlantChainState,
  PlantTelemetry,
  Point,
  Reservoir,
  ResourceDepletion,
  RoverScanResult,
  ScanCarEntity,
  SurveyResult,
  SurveyScanRecord,
  TransportRoverEntity,
  WellRecord,
} from '../simulation/types';
import {
  buildDropOffScanTargets,
  createInitialPlantChainState,
  createTransportRover,
  getDepotUpgradeTier,
  getRoverUpgradeTier,
  reconcileRoverDuties,
  resolveWellheadX,
  updateSimulation,
} from '../simulation/update';
import {
  GAME_SESSION_SCHEMA_VERSION,
  type GameState,
  type LedgerCategory,
  type LedgerEntry,
  type RoundCosts,
  type RoundPhase,
  type RoundSpeed,
  type RoundSummary,
  type SessionOptions,
} from './types';

export type { RoundCosts, RoundPhase, RoundSpeed, RoundSummary, SessionOptions };
export type RoundSession = GameState;

const DEFAULT_CASH = SIMULATION_DEFAULTS.startingBudget;
const DEFAULT_STORAGE = SIMULATION_DEFAULTS.storageCapacityTH;

export const DEFAULT_TELEMETRY: PlantTelemetry = {
  temperatureC: 320,
  powerMW: 120,
  heatExchangerEfficiency: SIMULATION_DEFAULTS.exchangerBaseEfficiency,
  storageTankLevelTH: 0,
  storageTankCapacityTH: DEFAULT_STORAGE,
  exportRateMW: 114,
  gridExportPrice: DEFAULT_MARKET_PRICE_PER_MWH,
  returnFluidLoopFlow: 8.5,
  returnFluidTemperature: 72,
  closedLoopPressureBar: 52,
  totalEnergyExportedMWh: 0,
  roundTimeRemainingSeconds: SIMULATION_DEFAULTS.roundDurationSeconds,
  thermalDepletionPercent: 0,
};

export const DEFAULT_DEPLETION: ResourceDepletion = {
  thermalDepletionPercent: 0,
  thermalRemainingPercent: 100,
  mineralsDepletionPercent: 0,
  stableGroundDepletionPercent: 0,
  stableGroundRemainingPercent: 100,
};

export const ZERO_DEPLETION: ResourceDepletion = DEFAULT_DEPLETION;

function resolvePlanet(options?: SessionOptions): PlanetConfig {
  if (options?.planetId) {
    return getPlanetConfig(options.planetId);
  }
  if (options?.planet && 'palette' in options.planet) {
    return options.planet;
  }
  if (options?.planet?.id) {
    return getPlanetConfig(options.planet.id);
  }
  return ZEPHYR_7_CONFIG;
}

function appendLedger(
  ledger: LedgerEntry[],
  kind: 'cost' | 'revenue',
  category: LedgerCategory,
  amount: number,
  balanceAfter: number,
  detail: string,
  timestampSeconds?: number,
): LedgerEntry[] {
  if (amount <= 0) return ledger;
  return [
    ...ledger,
    {
      kind,
      category,
      amount: Math.round(amount * 100) / 100,
      balanceAfter: Math.round(balanceAfter * 100) / 100,
      detail,
      timestampSeconds,
    },
  ];
}

function computeParcelStabilityBaseline(parcel?: Parcel): number {
  if (!parcel) return 100;
  const zones = parcel.surfaceFeatures?.stableZones ?? parcel.stableGround ?? [];
  if (zones.length === 0) return 100;
  return Math.round(zones.reduce((sum, z) => sum + z.stabilityScore, 0) / zones.length);
}

export function computePlayerNetWorth(session: Pick<RoundSession, 'cash' | 'permanentUpgrades'>): number {
  const perm = session.permanentUpgrades ?? DEFAULT_PERMANENT_UPGRADES;
  const investedTechValue = PERMANENT_TECH_CATALOG.reduce(
    (sum, def) => (perm[def.id] ? sum + def.cost : sum),
    0,
  );
  return Math.max(0, Math.round(session.cash + investedTechValue));
}

export function getUnlockedPlanetIds(netWorth: number, existing?: string[]): string[] {
  const unlocked = new Set<string>(['zephyr-7', ...(existing ?? [])]);
  if (netWorth >= (PLANET_UNLOCK_THRESHOLDS['frost-3'] ?? 5_000)) {
    unlocked.add('frost-3');
  }
  if (netWorth >= (PLANET_UNLOCK_THRESHOLDS['magma-9'] ?? 12_000)) {
    unlocked.add('magma-9');
  }
  return Array.from(unlocked);
}

export function buildInitialRivalNetWorth(
  commanderId: CommanderId = 'solis',
): Record<string, number> {
  const rivals = getRivalsForCommander(commanderId);
  const netWorth: Record<string, number> = {};
  for (const rival of rivals) {
    netWorth[rival.name] = rival.startingBudget;
  }
  return netWorth;
}

function applyCommanderStarterFleet(
  rovers: TransportRoverEntity[],
  commanderId: CommanderId,
  markets: PlantChainState['markets'],
  wellheadX: number,
  roverCapacityLevel: number,
): TransportRoverEntity[] {
  const base = rovers.filter((r) => r.id !== 'rover-bonus-ordo');
  if (commanderId !== 'ordo') {
    return base;
  }
  return [
    ...base,
    createTransportRover(
      'rover-bonus-ordo',
      `Hauler-${base.length + 1}`,
      wellheadX,
      roverCapacityLevel,
      markets,
      'depot',
    ),
  ];
}

export function createRoundSession(
  seed = 42,
  cash?: number,
  options?: SessionOptions,
): RoundSession {
  const planet = resolvePlanet(options);
  const commanderId: CommanderId = options?.commanderId ?? 'solis';
  const reserveBoost = commanderId === 'krell' && cash === undefined && options?.startingBudget === undefined ? 200 : 0;
  const startingCash = (cash ?? options?.startingBudget ?? planet.startingCash ?? DEFAULT_CASH) + reserveBoost;
  const parcels = generatePlanetParcels(planet, seed, SIMULATION_DEFAULTS.parcelCount, {
    planetSeed: seed,
  });
  const initialPhase: RoundPhase =
    options?.initialPhase ?? (options?.startAtPlanet ? 'planet' : 'auction');

  const rivals = getRivalsForCommander(commanderId);
  const auctions = createAuctionSet(parcels, {
    playerCash: startingCash,
    rivals,
    seed,
  });

  const selectedParcelId = parcels[0]?.id ?? null;
  const initialAuction = selectedParcelId ? auctions[selectedParcelId] : Object.values(auctions)[0];
  const roundDurationSeconds = planet.roundDurationSeconds ?? SIMULATION_DEFAULTS.roundDurationSeconds;
  const campaignRound = options?.campaignRound ?? 1;
  const marketSeed = seed + campaignRound * 7919;
  const hasExplicitStorage =
    typeof options?.storageCapacityTH === 'number' && options.storageCapacityTH > 0;
  const initialDepotLevel = hasExplicitStorage ? 1 : 0;
  const storageCapacity = hasExplicitStorage ? (options?.storageCapacityTH as number) : 0;

  const basePlant = createInitialPlantChainState({
    pipeType: 'basic',
    networkLength: 0,
    depotLevel: initialDepotLevel,
    storageCapacityTH: storageCapacity,
    exportCapacityMW: SIMULATION_DEFAULTS.exportCapacityMW,
    marketPricePerMWh: DEFAULT_MARKET_PRICE_PER_MWH,
    exchangerEfficiency: SIMULATION_DEFAULTS.exchangerBaseEfficiency,
    returnLoopActive: true,
    roundDurationSeconds,
    marketSeed,
  });
  const plant: PlantChainState = {
    ...basePlant,
    rovers: applyCommanderStarterFleet(
      basePlant.rovers,
      commanderId,
      basePlant.markets,
      basePlant.wellheadX,
      basePlant.roverCapacityLevel,
    ),
  };

  return {
    schemaVersion: GAME_SESSION_SCHEMA_VERSION,
    seed,
    planetId: planet.id,
    planet,
    phase: initialPhase,
    cash: startingCash,
    startingCash,
    ledger: [],
    parcels,
    auctions,
    auction: initialAuction,
    selectedParcelId,
    ownedParcelIds: [],
    ownedParcelId: undefined,
    companyParcels: {},
    assignedParcelByCompany: {},
    surveys: [],
    echoScans: [],
    surveyResults: [],
    roverScans: [],
    wells: [],
    drillPath: [],
    drillSnapToLayer: false,
    drillSpeedLevel: 1,
    scanCars: plant.scanCars,
    rovers: plant.rovers,
    markets: plant.markets,
    marketAllocations: plant.marketAllocations,
    depotLevel: plant.depotLevel,
    roverCapacityLevel: plant.roverCapacityLevel,
    discoveredReservoirIds: [],
    activeReservoir: undefined,
    startingHeat: 0,
    remainingHeat: 0,
    plant,
    plantTelemetry: {
      ...DEFAULT_TELEMETRY,
      temperatureC: 0,
      powerMW: 0,
      exportRateMW: 0,
      returnFluidLoopFlow: 0,
      closedLoopPressureBar: 0,
      storageTankCapacityTH: storageCapacity,
      roundTimeRemainingSeconds: roundDurationSeconds,
    },
    resourceDepletion: { ...ZERO_DEPLETION },
    storageTherm: 0,
    storageCapacity,
    pipeType: 'basic',
    networkLength: 0,
    pipeFlow: 0,
    pipeHeatLoss: 0,
    pipeOutletTemperature: 0,
    upgrades: { drill: 0, pipes: 0, exchanger: 0 },
    returnFluidLoopActive: true,
    lastOutput: 0,
    speed: 1,
    isPaused: false,
    elapsedSeconds: 0,
    roundDurationSeconds,
    currentPrice: DEFAULT_MARKET_PRICE_PER_MWH,
    salesRevenue: 0,
    costs: { land: 0, survey: 0, drilling: 0, pipes: 0, upgrades: 0, operating: 0 },
    powerGeneratedMWh: 0,
    settlement: undefined,
    campaignRound,
    totalCampaignProfit: options?.totalCampaignProfit ?? 0,
    careerRevenue: 0,
    roundHistory: [],
    campaignSeed: seed,
    drilledFieldHistory: {},
    selectedCommanderId: commanderId,
    permanentUpgrades: { ...DEFAULT_PERMANENT_UPGRADES },
    rivalNetWorth: buildInitialRivalNetWorth(commanderId),
    unlockedPlanetIds: getUnlockedPlanetIds(startingCash),
    debtPrincipal: 0,
    debtInterestRate: ORBITAL_LOAN_DEFAULTS.interestRate,
    loanLimit: ORBITAL_LOAN_DEFAULTS.maxLimit,
    telemetryHistory: [],
    notice:
      initialPhase === 'planet'
        ? `${planet.name} orbit established. Review planetary stats and launch round.`
        : 'Review the public clues and rival bids across all 24 sectors.',
  };
}

export function startNewGame(
  seed = 42,
  options?: SessionOptions,
): RoundSession {
  return createRoundSession(seed, options?.startingBudget, {
    ...options,
    initialPhase: options?.initialPhase ?? 'planet',
  });
}

export function continueGame(savedSession: RoundSession): RoundSession {
  return {
    ...savedSession,
    notice: `Resumed ${savedSession.planet.name} · Round ${savedSession.campaignRound}.`,
  };
}

export function resetGame(seed = 42, options?: SessionOptions): RoundSession {
  return startNewGame(seed, options);
}

/** Add testing/sandbox credits without distorting round sales revenue or profit. */
export function addTestCredits(
  session: RoundSession,
  amount = 1_000,
): RoundSession {
  if (!Number.isFinite(amount) || amount <= 0) return session;
  const grantAmount = Math.round(amount * 100) / 100;
  const nextCash = Math.round((session.cash + grantAmount) * 100) / 100;
  const nextStartingCash = Math.round((session.startingCash + grantAmount) * 100) / 100;

  const ledger = appendLedger(
    session.ledger,
    'revenue',
    'grant',
    grantAmount,
    nextCash,
    `Testing grant (+€${grantAmount.toLocaleString('en-US')})`,
    session.elapsedSeconds,
  );

  let nextAuctions = session.auctions;
  let nextAuction = session.auction;
  if (session.phase === 'auction' && session.auctions) {
    const available = getAvailableCash(session.auctions, nextCash, 'player');
    const updated: Record<string, AuctionState> = {};
    let changed = false;
    for (const [id, auc] of Object.entries(session.auctions)) {
      if (auc.status === 'open') {
        updated[id] = { ...auc, playerBudget: available };
        changed = true;
      } else {
        updated[id] = auc;
      }
    }
    if (changed) {
      nextAuctions = updated;
      const selectedId = session.selectedParcelId ?? session.auction?.parcelId;
      if (selectedId && updated[selectedId]) {
        nextAuction = updated[selectedId];
      } else if (session.auction?.status === 'open') {
        nextAuction = { ...session.auction, playerBudget: available };
      }
    }
  }

  return {
    ...session,
    cash: nextCash,
    startingCash: nextStartingCash,
    ledger,
    auctions: nextAuctions,
    auction: nextAuction,
    notice: `Testing grant: +€${grantAmount.toLocaleString('en-US')} credits added.`,
  };
}

export function launchPlanetSession(session: RoundSession): RoundSession {
  if (session.phase !== 'planet') return session;
  return {
    ...session,
    phase: 'auction',
    notice: 'Descent complete. Review the 6 parcel biomes and place your opening bid.',
  };
}

export function startRound(session: RoundSession): RoundSession {
  return session.phase === 'planet' ? launchPlanetSession(session) : session;
}

export function selectParcel(session: RoundSession, parcelId: string): RoundSession {
  if (session.phase !== 'auction') return session;
  const parcel = session.parcels.find((candidate) => candidate.id === parcelId);
  if (!parcel) return { ...session, notice: 'That parcel is not available.' };

  const auction = session.auctions[parcelId] ?? session.auction;
  return {
    ...session,
    selectedParcelId: parcelId,
    auction,
    notice: `${parcel.name ?? parcel.id} selected. Public clues guide value; hidden geology waits below.`,
  };
}

export function setAuctionBidStep(session: RoundSession, delta: number): RoundSession {
  if (session.phase !== 'auction') return session;
  const targetId = session.auction.parcelId;
  const updated = adjustBidStep(session.auction, delta);
  return {
    ...session,
    auction: updated,
    auctions: {
      ...session.auctions,
      [targetId]: updated,
    },
  };
}

export function advanceAuctionTime(session: RoundSession, elapsedSeconds: number): RoundSession {
  if (session.phase !== 'auction') return session;

  // Detect if caller manually mutated session.auction directly (compat with unit tests)
  const selectedId = session.selectedParcelId ?? session.auction.parcelId;
  let workingAuctions = session.auctions;
  if (session.auction && workingAuctions[selectedId] !== session.auction) {
    workingAuctions = {
      ...workingAuctions,
      [selectedId]: session.auction,
    };
  }

  const nextAuctions = tickAuctions(workingAuctions, elapsedSeconds, session.seed);
  const nextSelected = nextAuctions[selectedId] ?? advanceAuction(session.auction, elapsedSeconds, session.seed);

  return resolveAuctions({
    ...session,
    auctions: nextAuctions,
    auction: nextSelected,
  });
}

export function submitBid(
  session: RoundSession,
  amount: number,
  parcelId?: string,
): RoundSession {
  if (session.phase !== 'auction') return session;

  if (
    session.ownedParcelIds.length >= SIMULATION_DEFAULTS.maxParcelsPerCompany ||
    Boolean(session.ownedParcelId)
  ) {
    return {
      ...session,
      notice: 'You already secured your parcel for this round.',
    };
  }

  const targetId = parcelId ?? session.selectedParcelId ?? session.auction.parcelId;

  // Sync any direct mutation on session.auction into auctions map
  let workingAuctions = session.auctions;
  if (session.auction && session.auction.parcelId === targetId && workingAuctions[targetId] !== session.auction) {
    workingAuctions = { ...workingAuctions, [targetId]: session.auction };
  }

  const currentTarget = workingAuctions[targetId];
  if (!currentTarget) return session;
  const targetParcel = session.parcels.find((p) => p.id === targetId);
  if (targetParcel?.alreadyDrilled) {
    return {
      ...session,
      notice: 'This sector has already been drilled in an earlier round.',
    };
  }

  // Compat: if auction already ended with player winning, resolve immediately
  if (currentTarget.status === 'ended' && (currentTarget.winnerId ?? currentTarget.highBidder) === 'player') {
    return resolveAuctions({ ...session, auctions: workingAuctions, auction: currentTarget });
  }

  const activeLeadId = getLeadingOpenParcelIdForBidder(workingAuctions, 'player');
  if (activeLeadId && activeLeadId !== targetId) {
    return {
      ...session,
      notice: 'You already have an active bid on another parcel — wait to be outbid or withdraw first.',
    };
  }

  // Enforce total cash escrow across all active sector auctions
  const availableCash = getAvailableCash(workingAuctions, session.cash, 'player');
  const ownCommittedOnTarget = currentTarget.committedByBidder?.player ?? 0;
  if (amount > availableCash + ownCommittedOnTarget) {
    return {
      ...session,
      notice: 'That bid exceeds your uncommitted cash across active auctions.',
    };
  }

  const nextAuctions = placeBidInAuctionSet(workingAuctions, targetId, 'player', amount);
  const nextTarget = nextAuctions[targetId];
  if (nextAuctions === workingAuctions || nextTarget === currentTarget) {
    return {
      ...session,
      notice: 'That bid is below the next minimum or outside your budget.',
    };
  }

  const nextSelectedId = session.selectedParcelId ?? targetId;
  return resolveAuctions({
    ...session,
    selectedParcelId: nextSelectedId,
    auctions: nextAuctions,
    auction: nextAuctions[nextSelectedId] ?? nextTarget,
    notice: `You are leading on ${targetId} at €${amount}.`,
  });
}

export const placeBidOnParcel = submitBid;

export function withdrawFromAuction(session: RoundSession, parcelId?: string): RoundSession {
  if (session.phase !== 'auction') return session;
  const targetId = parcelId ?? session.selectedParcelId ?? session.auction.parcelId;
  const nextAuctions = withdrawBidFromAuctionSet(session.auctions, targetId, 'player');
  const nextTarget = nextAuctions[targetId];
  if (!nextTarget || nextTarget === session.auctions[targetId]) {
    return {
      ...session,
      notice:
        session.auction.highBidder === 'player'
          ? 'You hold the leading bid and cannot withdraw until outbid.'
          : 'Unable to withdraw from this parcel auction.',
    };
  }

  const selectedId = session.selectedParcelId ?? targetId;
  return resolveAuctions({
    ...session,
    auctions: nextAuctions,
    auction: nextAuctions[selectedId] ?? nextTarget,
    notice:
      nextTarget.status === 'ended'
        ? 'You withdrew. Another operator secured the parcel.'
        : 'You withdrew from this parcel auction.',
  });
}

export const withdrawFromParcelAuction = withdrawFromAuction;

/** Proceed manually from auction to survey once the player owns at least one parcel. */
export function proceedToSurvey(session: RoundSession): RoundSession {
  if (session.phase !== 'auction') return session;
  const settled = resolveAuctions(session);
  if (settled.phase === 'survey') return settled;

  const ownedId = settled.ownedParcelId ?? settled.ownedParcelIds[0];
  if (!ownedId) {
    return {
      ...settled,
      notice: 'Win at least one parcel in the auction before starting the surface survey.',
    };
  }

  // Close remaining open auctions cleanly with 1 parcel per company when advancing early
  const closedAuctions = finalizeCompanyParcelAssignments(
    settled.auctions,
    settled.parcels,
    settled.seed,
  );
  const { assignedParcelByCompany, companyParcels } = buildCompanyParcelMaps(closedAuctions);

  const parcel = settled.parcels.find((p) => p.id === ownedId);
  const stability = computeParcelStabilityBaseline(parcel);

  return {
    ...settled,
    phase: 'survey',
    selectedParcelId: ownedId,
    ownedParcelId: ownedId,
    companyParcels,
    assignedParcelByCompany,
    auctions: closedAuctions,
    auction: closedAuctions[ownedId] ?? settled.auction,
    resourceDepletion: {
      ...settled.resourceDepletion,
      stableGroundRemainingPercent: stability,
      stableGroundDepletionPercent: Math.max(0, 100 - stability),
    },
    notice: `${parcel?.name ?? ownedId} secured. Scan the surface before drilling.`,
  };
}

/** Transition cleanly into unified Live Operations (`phase: 'operate'`) from auction, survey, or drill. */
export function proceedToOperations(session: RoundSession): RoundSession {
  if (session.phase === 'operate' || session.phase === 'production') {
    return {
      ...session,
      phase: 'operate',
      isPaused: false,
      plant: {
        ...session.plant,
        operatingState: session.plant.operatingState === 'depleted' ? 'depleted' : 'running',
      },
    };
  }

  let working = session;
  let closedAuctions = working.auctions;
  if (working.phase === 'auction') {
    working = resolveAuctions(working);
    const ownedIdCheck = working.ownedParcelId ?? working.ownedParcelIds[0];
    if (!ownedIdCheck) {
      return {
        ...working,
        notice: 'Win at least one parcel in the auction before starting live operations.',
      };
    }
    closedAuctions = finalizeCompanyParcelAssignments(
      working.auctions,
      working.parcels,
      working.seed,
    );
  }

  const ownedId = working.ownedParcelId ?? working.ownedParcelIds[0];
  if (!ownedId) {
    return {
      ...working,
      notice: 'Acquire a parcel before starting live operations.',
    };
  }

  const { assignedParcelByCompany, companyParcels } = buildCompanyParcelMaps(closedAuctions);
  const parcel = working.parcels.find((p) => p.id === ownedId);
  const stability = computeParcelStabilityBaseline(parcel);
  const hasSeededMarkets =
    typeof working.plant.markets?.west?.marketSeed === 'number' &&
    typeof working.plant.markets?.east?.marketSeed === 'number';
  const nextMarkets = hasSeededMarkets
    ? working.plant.markets
    : evaluateDualMarkets(
        working.elapsedSeconds,
        cloneSeededDualMarkets(working.seed + working.campaignRound * 7919),
      );

  return {
    ...working,
    phase: 'operate',
    isPaused: false,
    selectedParcelId: ownedId,
    ownedParcelId: ownedId,
    companyParcels:
      Object.keys(companyParcels).length > 0 ? companyParcels : working.companyParcels,
    assignedParcelByCompany:
      Object.keys(assignedParcelByCompany).length > 0
        ? assignedParcelByCompany
        : working.assignedParcelByCompany,
    auctions: closedAuctions,
    auction: closedAuctions[ownedId] ?? working.auction,
    markets: nextMarkets,
    drillPath:
      working.drillPath.length > 0
        ? working.drillPath
        : [{ ...SIMULATION_DEFAULTS.wellHeadStartPoint }],
    resourceDepletion: {
      ...working.resourceDepletion,
      stableGroundRemainingPercent: stability,
      stableGroundDepletionPercent: Math.max(0, 100 - stability),
    },
    plant: {
      ...working.plant,
      markets: nextMarkets,
      operatingState: working.plant.operatingState === 'depleted' ? 'depleted' : 'running',
    },
    notice: `${parcel?.name ?? ownedId} live operations active. Scan, drill, and haul to West/East exchanges.`,
  };
}

/** Retry the auction phase with fresh timers if the player won 0 parcels across all 6 lots. */
export function retryAuction(session: RoundSession): RoundSession {
  if (session.phase !== 'auction' || session.ownedParcelIds.length > 0) return session;
  const freshAuctions = createAuctionSet(session.parcels, {
    playerCash: session.cash,
    rivals: session.planet.competition?.rivals ?? RIVAL_COMPANIES,
    seed: session.seed + 17,
  });
  const firstId = session.parcels[0]?.id ?? session.selectedParcelId;
  return {
    ...session,
    auctions: freshAuctions,
    auction: firstId ? freshAuctions[firstId] : session.auction,
    selectedParcelId: firstId,
    companyParcels: {},
    assignedParcelByCompany: {},
    notice: 'New auction round opened across all 24 sectors.',
  };
}

function buildCompanyParcelMaps(auctions: Record<string, AuctionState>): {
  assignedParcelByCompany: Record<BidderId, string>;
  companyParcels: Record<BidderId, string[]>;
} {
  const assignedParcelByCompany: Record<BidderId, string> = {};
  const companyParcels: Record<BidderId, string[]> = {};
  for (const [parcelId, auc] of Object.entries(auctions)) {
    if (auc.status !== 'ended') continue;
    const winner = auc.winnerId ?? auc.highBidder ?? null;
    if (!winner) continue;
    if (!assignedParcelByCompany[winner]) {
      assignedParcelByCompany[winner] = parcelId;
    }
    companyParcels[winner] = companyParcels[winner]
      ? [...companyParcels[winner], parcelId]
      : [parcelId];
  }
  return { assignedParcelByCompany, companyParcels };
}

function resolveAuctions(session: RoundSession): RoundSession {
  const maxParcelsPerCompany = SIMULATION_DEFAULTS.maxParcelsPerCompany;
  let cash = session.cash;
  let ledger = session.ledger;
  let landCost = session.costs.land;
  const ownedParcelIds = [...session.ownedParcelIds];
  let ownedParcelId = session.ownedParcelId;

  let updatedAuctions: Record<string, AuctionState> = { ...session.auctions };
  const newlyWonNames: string[] = [];

  for (const [parcelId, auc] of Object.entries(updatedAuctions)) {
    if (auc.status !== 'ended') continue;
    const settled = settleAuction(auc);
    updatedAuctions[parcelId] = settled;

    const winner = settled.winnerId ?? settled.highBidder;
    if (
      winner === 'player' &&
      !ownedParcelIds.includes(parcelId) &&
      ownedParcelIds.length < maxParcelsPerCompany
    ) {
      const price = settled.finalPrice ?? settled.currentBid;
      if (price <= cash) {
        cash -= price;
        landCost += price;
        ownedParcelIds.push(parcelId);
        if (!ownedParcelId) {
          ownedParcelId = parcelId;
        }
        const parcel = session.parcels.find((p) => p.id === parcelId);
        const label = parcel?.name ?? parcelId;
        newlyWonNames.push(label);
        ledger = appendLedger(
          ledger,
          'cost',
          'land',
          price,
          cash,
          `Won land rights for ${label}`,
          session.elapsedSeconds,
        );
      }
    }
  }

  // Sync playerBudget across remaining open auctions after deducting won parcel price
  if (newlyWonNames.length > 0) {
    const available = getAvailableCash(updatedAuctions, cash, 'player');
    for (const [id, auc] of Object.entries(updatedAuctions)) {
      if (auc.status === 'open') {
        updatedAuctions[id] = { ...auc, playerBudget: available };
      }
    }
  }

  // Enforce 1-parcel-per-company: as soon as player wins 1 parcel, assign 1 unclaimed parcel to each rival & close surplus
  if (ownedParcelIds.length >= maxParcelsPerCompany) {
    updatedAuctions = finalizeCompanyParcelAssignments(
      updatedAuctions,
      session.parcels,
      session.seed,
    );
  }

  const { assignedParcelByCompany, companyParcels } = buildCompanyParcelMaps(updatedAuctions);
  const allClosed = Object.values(updatedAuctions).every((auc) => auc.status === 'ended');
  const selectedId = session.selectedParcelId ?? session.auction.parcelId;
  const selectedEnded = updatedAuctions[selectedId]?.status === 'ended';

  let nextPhase: RoundPhase = session.phase;
  let notice = session.notice;

  if (allClosed) {
    if (ownedParcelIds.length > 0) {
      nextPhase = 'survey';
      const primaryId = ownedParcelId ?? ownedParcelIds[0];
      const primaryParcel = session.parcels.find((p) => p.id === primaryId);
      const stability = computeParcelStabilityBaseline(primaryParcel);
      return {
        ...session,
        phase: nextPhase,
        cash,
        ledger,
        auctions: updatedAuctions,
        auction: updatedAuctions[primaryId] ?? session.auction,
        selectedParcelId: primaryId,
        ownedParcelIds: [primaryId],
        ownedParcelId: primaryId,
        companyParcels,
        assignedParcelByCompany,
        costs: { ...session.costs, land: landCost },
        resourceDepletion: {
          ...session.resourceDepletion,
          stableGroundRemainingPercent: stability,
          stableGroundDepletionPercent: Math.max(0, 100 - stability),
        },
        notice: `${primaryParcel?.name ?? primaryId} secured. Deploy your surface survey before drilling.`,
      };
    }

    notice = 'All parcel auctions ended with rivals winning. Retry the auction to acquire land.';
  } else if (newlyWonNames.length > 0) {
    const anyOtherActivePlayerBid = Object.values(updatedAuctions).some(
      (auc) => auc.status === 'open' && auc.highBidder === 'player',
    );
    if (
      selectedEnded &&
      !anyOtherActivePlayerBid &&
      Object.values(updatedAuctions).filter((a) => a.status === 'ended').length === 1
    ) {
      const primaryId = ownedParcelId ?? ownedParcelIds[0];
      const primaryParcel = session.parcels.find((p) => p.id === primaryId);
      const stability = computeParcelStabilityBaseline(primaryParcel);
      return {
        ...session,
        phase: 'survey',
        cash,
        ledger,
        auctions: updatedAuctions,
        auction: updatedAuctions[primaryId] ?? session.auction,
        selectedParcelId: primaryId,
        ownedParcelIds: [primaryId],
        ownedParcelId: primaryId,
        companyParcels,
        assignedParcelByCompany,
        costs: { ...session.costs, land: landCost },
        resourceDepletion: {
          ...session.resourceDepletion,
          stableGroundRemainingPercent: stability,
          stableGroundDepletionPercent: Math.max(0, 100 - stability),
        },
        notice: `${newlyWonNames.join(', ')} secured! Proceed to Surface Survey or keep bidding.`,
      };
    }
    notice = `${newlyWonNames.join(', ')} secured! Remaining auctions still active.`;
  }

  return {
    ...session,
    phase: nextPhase,
    cash,
    ledger,
    auctions: updatedAuctions,
    auction: updatedAuctions[selectedId] ?? session.auction,
    ownedParcelIds,
    ownedParcelId,
    companyParcels,
    assignedParcelByCompany,
    costs: { ...session.costs, land: landCost },
    notice,
  };
}

/** Perform a 2D surface survey scan on the owned parcel without revealing hidden reservoirs. */
export function performSurfaceScanAt(
  session: RoundSession,
  target: Point,
  parcelId?: string,
  radius: number = SIMULATION_DEFAULTS.roverScanRadius,
): RoundSession {
  const activeParcelId = parcelId ?? session.ownedParcelId ?? session.ownedParcelIds[0];
  if (session.phase !== 'survey' || !activeParcelId) return session;

  const parcel = session.parcels.find((candidate) => candidate.id === activeParcelId);
  if (!parcel) return session;

  const cost = SIMULATION_DEFAULTS.roverScanCost;
  if (cost > session.cash) {
    return { ...session, notice: 'The surface scan cannot be purchased with the remaining budget.' };
  }

  const parcelScans = session.surveys.filter((s) => s.parcelId === parcel.id);
  const scanRecord: SurveyScanRecord = performSurfaceScan(
    parcel,
    target,
    radius,
    cost,
    parcelScans,
  );
  const compatResult = performSurvey(parcel, 'rover-scan', target);
  const compatRover: RoverScanResult = {
    scanPosition: scanRecord.center,
    radius: scanRecord.radius,
    hotspotsFound: scanRecord.revealedHotspots,
    mineralsFound: scanRecord.revealedMinerals,
    stableGroundFound: scanRecord.revealedStableZones,
    faultHintsFound: scanRecord.revealedFaultHints,
    timestamp: scanRecord.timestamp,
  };

  const nextCash = session.cash - cost;
  const ledger = appendLedger(
    session.ledger,
    'cost',
    'survey',
    cost,
    nextCash,
    `Surface scan at (${scanRecord.center.x}, ${scanRecord.center.y})`,
    session.elapsedSeconds,
  );

  return {
    ...session,
    cash: nextCash,
    ledger,
    surveys: [...session.surveys, scanRecord],
    surveyResults: [...session.surveyResults, compatResult],
    roverScans: [...session.roverScans, compatRover],
    costs: { ...session.costs, survey: session.costs.survey + cost },
    notice: `Surface scan complete (${scanRecord.coveragePercent}% coverage): ${scanRecord.revealedHotspots.length} hotspot(s), ${scanRecord.revealedMinerals.length} mineral(s), ${scanRecord.revealedFaultHints.length} fault trace(s).`,
  };
}

export function purchaseSurvey(
  session: RoundSession,
  type: SurveyResult['type'],
  target?: Point,
): RoundSession {
  const activeParcelId = session.ownedParcelId ?? session.ownedParcelIds[0];
  if (session.phase !== 'survey' || !activeParcelId) return session;
  const parcel = session.parcels.find((candidate) => candidate.id === activeParcelId);
  if (!parcel) return session;

  if (type === 'rover-scan') {
    return performSurfaceScanAt(session, target ?? { x: 50, y: 50 }, activeParcelId);
  }

  const result = performSurvey(parcel, type, target);
  if (result.cost > session.cash) {
    return { ...session, notice: 'The survey cannot be purchased with the remaining budget.' };
  }

  const nextCash = session.cash - result.cost;
  const ledger = appendLedger(
    session.ledger,
    'cost',
    'survey',
    result.cost,
    nextCash,
    `Purchased ${type}`,
    session.elapsedSeconds,
  );

  return {
    ...session,
    cash: nextCash,
    ledger,
    surveyResults: [...session.surveyResults, result],
    costs: { ...session.costs, survey: session.costs.survey + result.cost },
    notice:
      type === 'surface-scanner'
        ? 'Surface scanner complete. Surface temperature anomalies and fissures mapped.'
        : 'Gradient probe complete. Approximate subsurface profile mapped.',
  };
}

export function startRoverScan(session: RoundSession, target: Point): RoundSession {
  return performSurfaceScanAt(session, target);
}

export function selectOwnedParcel(session: RoundSession, parcelId: string): RoundSession {
  if (!session.ownedParcelIds.includes(parcelId)) return session;
  return {
    ...session,
    ownedParcelId: parcelId,
    selectedParcelId: parcelId,
  };
}

export function startDrilling(session: RoundSession): RoundSession {
  const activeParcelId = session.ownedParcelId ?? session.ownedParcelIds[0];
  if ((session.phase !== 'survey' && session.phase !== 'operate' && session.phase !== 'production') || !activeParcelId) {
    return session;
  }
  return {
    ...session,
    phase: 'drill',
    ownedParcelId: activeParcelId,
    drillPath: [{ ...SIMULATION_DEFAULTS.wellHeadStartPoint }],
    notice: 'Draw directional borehole path from surface down into underground thermal zones.',
  };
}

export const startNewWell = startDrilling;

export function toggleDrillSnapToLayer(session: RoundSession): RoundSession {
  return {
    ...session,
    drillSnapToLayer: !session.drillSnapToLayer,
    notice: !session.drillSnapToLayer
      ? 'Snap-to-layer enabled. Waypoints lock to strata boundaries.'
      : 'Snap-to-layer disabled. Freeform directional drilling active.',
  };
}

export function addDrillWaypoint(session: RoundSession, point: Point): RoundSession {
  if (session.phase !== 'drill') return session;
  const activeParcelId = session.ownedParcelId ?? session.ownedParcelIds[0];
  const parcel = session.parcels.find((p) => p.id === activeParcelId);
  if (!parcel) return session;
  const newPath = addWaypoint(session.drillPath, point, {
    snapEnabled: session.drillSnapToLayer,
    parcel,
  });
  return { ...session, drillPath: newPath };
}

export function undoDrillWaypoint(session: RoundSession): RoundSession {
  if (session.phase !== 'drill') return session;
  return { ...session, drillPath: undoWaypoint(session.drillPath) };
}

export function clearDrillWaypoints(session: RoundSession): RoundSession {
  if (session.phase !== 'drill') return session;
  return { ...session, drillPath: clearWaypoints({ ...SIMULATION_DEFAULTS.wellHeadStartPoint }) };
}

/**
 * Deploy the drilling-scene underground Echo Scan Car at surface `scanX` (0..100).
 * Debits cash, updates survey cost & ledger, and stores approximate EchoPing clues.
 */
export function deployEchoScanCar(session: RoundSession, scanX = 50): RoundSession {
  const activeParcelId = session.ownedParcelId ?? session.ownedParcelIds[0];
  if (
    (session.phase !== 'drill' &&
      session.phase !== 'survey' &&
      session.phase !== 'operate' &&
      session.phase !== 'production') ||
    !activeParcelId
  ) {
    return session;
  }

  const parcel = session.parcels.find((candidate) => candidate.id === activeParcelId);
  if (!parcel) return session;

  const cost = SIMULATION_DEFAULTS.echoScanCost;
  if (cost > session.cash) {
    return {
      ...session,
      notice: `Insufficient credits for Echo Scan Car (€${cost} required).`,
    };
  }

  const existingScans = session.echoScans ?? [];
  const scan = performUndergroundEchoScan(
    parcel,
    scanX,
    cost,
    session.seed + existingScans.length * 37,
    undefined,
    existingScans,
  );
  const nextCash = session.cash - cost;
  const ledger = appendLedger(
    session.ledger,
    'cost',
    'survey',
    cost,
    nextCash,
    `Echo Scan Car sweep at X=${Math.round(scan.scanX)}`,
    session.elapsedSeconds,
  );

  const thermalCount = scan.pings.filter((p) => p.kind === 'thermal').length;
  const mineralCount = scan.pings.filter((p) => p.kind === 'mineral').length;
  const faultCount = scan.pings.filter((p) => p.kind === 'fault').length;

  return {
    ...session,
    cash: nextCash,
    ledger,
    echoScans: [...existingScans, scan],
    costs: {
      ...session.costs,
      survey: session.costs.survey + cost,
    },
    notice: `Echo scan complete at X=${Math.round(scan.scanX)}: ${thermalCount} thermal, ${mineralCount} mineral, ${faultCount} fault echoes.`,
  };
}

/**
 * Buy & dispatch a live consumable Scan Car (`ScanCarEntity`) to `targetX` (4-6 random sweeps).
 * Always costs `scanCarDeployCost` (€150) logged under `'survey'` in `ledger`,
 * supports buying multiple concurrent Scan Cars (up to `maxScanCars`),
 * and disappears automatically once its scan sweeps finish.
 */
export function dispatchScanCar(
  session: RoundSession,
  targetX = 50,
): RoundSession {
  const activeParcelId = session.ownedParcelId ?? session.ownedParcelIds[0];
  if (
    (session.phase !== 'survey' &&
      session.phase !== 'drill' &&
      session.phase !== 'operate' &&
      session.phase !== 'production') ||
    !activeParcelId
  ) {
    return session;
  }

  const clampedX = Math.round(
    Math.max(4, Math.min(96, Number.isFinite(targetX) ? targetX : 50)) * 10,
  ) / 10;
  const currentCars = (session.plant.scanCars ?? session.scanCars ?? []).filter(
    (c) => c.state !== 'idle',
  );

  if (currentCars.length >= SIMULATION_DEFAULTS.maxScanCars) {
    return {
      ...session,
      notice: `Maximum ${SIMULATION_DEFAULTS.maxScanCars} active Scan Cars deployed. Wait for a scan to finish.`,
    };
  }

  const cost = SIMULATION_DEFAULTS.scanCarDeployCost;
  if (cost > session.cash) {
    return {
      ...session,
      notice: `Insufficient credits to deploy Scan Car (€${cost} required).`,
    };
  }

  const dropSeed =
    (session.seed ?? 42) +
    Math.round(session.elapsedSeconds * 31) +
    (session.echoScans?.length ?? 0) * 53 +
    currentCars.length * 19;
  const dropStops = buildDropOffScanTargets(clampedX, dropSeed);
  const firstStop = dropStops[0] ?? clampedX;
  const remainingStops = dropStops.slice(1);

  const existingIds = new Set(currentCars.map((c) => c.id));
  let seq = (session.echoScans?.length ?? 0) + currentCars.length + 1;
  while (existingIds.has(`scan-car-${seq}`)) {
    seq += 1;
  }
  const carId = `scan-car-${seq}`;

  const depotX = session.plant.depotX ?? SIMULATION_DEFAULTS.depotX;
  const newCar: ScanCarEntity = {
    id: carId,
    x: depotX,
    targetX: firstStop,
    state: 'driving',
    patrolDir: firstStop >= depotX ? 1 : -1,
    scanCooldownSec: 0,
    pulseProgress: 0,
    totalScansDone: 0,
    dropOffX: clampedX,
    pendingScanTargets: remainingStops,
  };

  const nextCars = [...currentCars, newCar];
  const nextCash = session.cash - cost;
  const ledger = appendLedger(
    session.ledger,
    'cost',
    'survey',
    cost,
    nextCash,
    `Bought Scan Car #${nextCars.length} near X=${Math.round(clampedX)} (${dropStops.length} sweeps)`,
    session.elapsedSeconds,
  );

  return {
    ...session,
    cash: nextCash,
    ledger,
    scanCars: nextCars,
    plant: {
      ...session.plant,
      scanCars: nextCars,
    },
    costs: {
      ...session.costs,
      survey: session.costs.survey + cost,
    },
    notice: `Scan Car #${nextCars.length} deployed near X=${Math.round(clampedX)} — ${dropStops.length} random sweeps (€${cost}).`,
  };
}

/**
 * Upgrade the rig's progressive drill bit speed tier (Levels 1 -> 4).
 * Logs upgrade spend to ledger and costs.upgrades for exact settlement accounting.
 */
export function purchaseDrillSpeedUpgrade(session: RoundSession): RoundSession {
  if (session.phase === 'settled' || session.phase === 'report') {
    return session;
  }

  const currentLevel = session.drillSpeedLevel ?? 1;
  const nextTier = DRILL_UPGRADE_TIERS.find((tier) => tier.level === currentLevel + 1);
  if (!nextTier) {
    const currentTier = getDrillSpeedTier(currentLevel);
    return {
      ...session,
      notice: `Drill rig already at maximum tier (${currentTier.name}).`,
    };
  }

  if (session.cash < nextTier.upgradeCost) {
    return {
      ...session,
      notice: `${nextTier.name} requires €${nextTier.upgradeCost} (outside remaining budget).`,
    };
  }

  const nextCash = session.cash - nextTier.upgradeCost;
  const ledger = appendLedger(
    session.ledger,
    'cost',
    'upgrades',
    nextTier.upgradeCost,
    nextCash,
    `Upgraded drill bit to ${nextTier.name} (Lv ${nextTier.level})`,
    session.elapsedSeconds,
  );

  return {
    ...session,
    cash: nextCash,
    ledger,
    drillSpeedLevel: nextTier.level,
    costs: {
      ...session.costs,
      upgrades: session.costs.upgrades + nextTier.upgradeCost,
    },
    notice: `Upgraded to ${nextTier.name} (${nextTier.speedMultiplier}x drill speed)!`,
  };
}

/**
 * Validate and execute a new directional well on the active owned parcel.
 * Supports multi-well architecture; keeps player in `'drill'` if dry/blocked with no active wells.
 */
export function drillWell(
  session: RoundSession,
  path: Point[],
  options?: { wellName?: string; parcelId?: string; proceedToOperate?: boolean },
): RoundSession {
  const activeParcelId = options?.parcelId ?? session.ownedParcelId ?? session.ownedParcelIds[0];
  if (session.phase !== 'drill' || !activeParcelId || path.length < 2) return session;

  const parcel = session.parcels.find((candidate) => candidate.id === activeParcelId);
  if (!parcel) return session;

  const perm = session.permanentUpgrades;
  const commanderId = session.selectedCommanderId ?? 'solis';
  const diamondBonusMultiplier = commanderId === 'kel' ? 1.15 : 1;

  const validation = validateDrillingPath(path, parcel, {
    snapEnabled: session.drillSnapToLayer,
    availableCash: session.cash,
    drillUpgradeLevel: session.upgrades.drill,
    drillSpeedLevel: session.drillSpeedLevel ?? 1,
    plasmaCutterHead: perm?.plasmaCutterHead,
    stasisAquiferSeal: perm?.stasisAquiferSeal,
    existingWells: session.wells,
    parentWells: session.wells,
  });

  if (!validation.valid && !validation.hitsBlockingFault) {
    return {
      ...session,
      notice: validation.reasons[0] ?? 'Invalid drilling path.',
    };
  }

  const wellIndex = session.wells.length + 1;
  const wellId = `well-${String(wellIndex).padStart(2, '0')}`;
  const wellName = options?.wellName ?? `W-${String(wellIndex).padStart(2, '0')}`;

  const execution = executeWellDrilling(wellId, wellName, path, parcel, {
    snapEnabled: session.drillSnapToLayer,
    availableCash: session.cash,
    drillUpgradeLevel: session.upgrades.drill,
    drillSpeedLevel: session.drillSpeedLevel ?? 1,
    plasmaCutterHead: perm?.plasmaCutterHead,
    stasisAquiferSeal: perm?.stasisAquiferSeal,
    existingWells: session.wells,
    parentWells: session.wells,
  });

  if (execution.cost > session.cash) {
    return { ...session, notice: 'That route is outside the remaining drilling budget.' };
  }

  const wellRecord: WellRecord = {
    id: execution.id,
    name: execution.name,
    parcelId: execution.parcelId,
    path: execution.path,
    totalLength: execution.totalLength,
    maxDepth: execution.maxDepth,
    cost: execution.cost,
    crossedLayers: execution.crossedLayers,
    intersectedFaults: execution.intersectedFaults,
    intersectedAquifers: execution.intersectedAquifers,
    tappedReservoirIds: execution.tappedReservoirIds,
    flowContribution: execution.flowContribution,
    wellheadTempC: execution.wellheadTempC,
    status: execution.status,
    drillProgress01: execution.drillProgress01 ?? 1,
    drillDurationSeconds: execution.drillDurationSeconds,
    lavaFillProgress01: execution.lavaFillProgress01 ?? (execution.status === 'active' ? 1 : 0),
    ...(execution.parentWellId
      ? {
          parentWellId: execution.parentWellId,
          branchFromPoint: execution.branchFromPoint,
        }
      : {}),
    ...(execution.connectedWellId
      ? {
          connectedWellId: execution.connectedWellId,
          connectToPoint: execution.connectToPoint,
        }
      : {}),
  };

  let cash = session.cash - execution.cost;
  let ledger = appendLedger(
    session.ledger,
    'cost',
    'drilling',
    execution.cost,
    cash,
    `Drilled ${wellName} (${execution.status}, ${Math.round(execution.maxDepth)}m)`,
    session.elapsedSeconds,
  );

  // Surface piping connection cost proportional to well length (for active wells)
  const pipeInstallCost =
    execution.status === 'active' ? Math.round(execution.totalLength * 0.4 * 100) / 100 : 0;
  if (pipeInstallCost > 0 && pipeInstallCost <= cash) {
    cash -= pipeInstallCost;
    ledger = appendLedger(
      ledger,
      'cost',
      'pipes',
      pipeInstallCost,
      cash,
      `Hot-fluid surface pipe hookup for ${wellName}`,
      session.elapsedSeconds,
    );
  }

  const nextWells = propagateConnectedPipeNetwork([...session.wells, wellRecord]);
  const propagatedRecord = nextWells.find((w) => w.id === wellRecord.id) ?? wellRecord;
  const wellSummary = summarizeParcelWells(nextWells);
  const discoveredReservoirIds = Array.from(
    new Set([...session.discoveredReservoirIds, ...wellSummary.tappedReservoirIds]),
  );

  // Mark intersected faults as revealed on parcel & claim any drilled diamond bonuses
  const baseUpdatedParcels = session.parcels.map((p) => {
    if (p.id !== parcel.id || !p.faults) return p;
    return {
      ...p,
      faults: p.faults.map((f) =>
        execution.intersectedFaults.includes(f.id) ? { ...f, revealed: true } : f,
      ),
    };
  });

  const diamondResult = collectDiamondBonusesForWells(
    baseUpdatedParcels,
    [wellRecord],
    diamondBonusMultiplier,
  );
  const updatedParcels = diamondResult.parcels;
  const diamondBonus = diamondResult.totalBonus;
  if (diamondBonus > 0) {
    for (const claim of diamondResult.claims) {
      cash += claim.bonusCash;
      ledger = appendLedger(
        ledger,
        'revenue',
        'sale',
        claim.bonusCash,
        cash,
        `${claim.mineral.name} drilled by ${wellName} (+€${claim.bonusCash.toLocaleString()} bonus)`,
        session.elapsedSeconds,
      );
    }
  }

  const tappedReservoirs = updatedParcels
    .filter((p) => p.id === parcel.id || session.ownedParcelIds.includes(p.id))
    .flatMap((p) => p.reservoirs)
    .filter((r) => discoveredReservoirIds.includes(r.id));

  const primaryReservoir = tappedReservoirs[0];
  const startingHeat = tappedReservoirs.reduce((sum, r) => sum + r.initialHeat, 0);
  const remainingHeat = tappedReservoirs.reduce((sum, r) => sum + r.remainingHeat, 0);
  const networkLength = nextWells
    .filter((w) => w.status === 'active')
    .reduce((sum, w) => sum + w.totalLength, 0);

  const shouldProceed =
    options?.proceedToOperate !== false &&
    (execution.status === 'active' || wellSummary.activeWellCount > 0);

  const nextPlant: PlantChainState = {
    ...session.plant,
    wellFlow: wellSummary.totalFlowContribution,
    wellheadX: resolveWellheadX(nextWells, session.plant.wellheadX),
    totalExportRevenue: (session.plant.totalExportRevenue ?? session.salesRevenue ?? 0) + diamondBonus,
    hotPipe: {
      ...session.plant.hotPipe,
      type: session.pipeType,
      length: networkLength,
      inletTempC: wellSummary.weightedWellheadTempC,
      outletTempC: wellSummary.weightedWellheadTempC,
    },
    operatingState: shouldProceed ? 'running' : session.plant.operatingState,
  };

  const initialTelemetry = primaryReservoir
    ? computePlantTelemetry(primaryReservoir, {
        flowRate: wellSummary.totalFlowContribution,
        heatExchangerEfficiency:
          SIMULATION_DEFAULTS.exchangerBaseEfficiency + session.upgrades.exchanger * 0.03,
        returnFluidLoop: session.returnFluidLoopActive,
        storageLevelTH: session.storageTherm,
        storageCapacityTH: session.storageCapacity,
        gridExportPrice: session.currentPrice,
        totalExportedMWh: session.powerGeneratedMWh,
        roundTimeRemainingSeconds: nextPlant.roundTimeRemainingSeconds,
      })
    : session.plantTelemetry;

  let notice: string;
  if (execution.status === 'blocked') {
    notice = `${wellName} struck an impenetrable fault and was blocked! Drill a detour path.`;
  } else if (execution.status === 'active') {
    const tempDisplay = Math.round(deriveReservoirTemperature(primaryReservoir ?? { temperature: execution.wellheadTempC, initialHeat: 1, remainingHeat: 1 }));
    notice =
      diamondBonus > 0
        ? `💎 ${wellName} tapped ${execution.tappedReservoirIds.length} reservoir(s) (${tempDisplay}°C) & drilled a Diamond (+€${diamondBonus.toLocaleString()} bonus)!`
        : `${wellName} tapped ${execution.tappedReservoirIds.length} reservoir(s) at ${execution.maxDepth}m (${tempDisplay}°C)! Geothermal loop ready.`;
  } else if (propagatedRecord.status === 'active') {
    notice =
      diamondBonus > 0
        ? `💎 ${wellName} connected to active pipe network & hit a Diamond vein (+€${diamondBonus.toLocaleString()} bonus)!`
        : `${wellName} connected to active pipe network! Hot lava loop ready.`;
  } else {
    notice =
      diamondBonus > 0
        ? `💎 ${wellName} hit a Diamond vein (+€${diamondBonus.toLocaleString()} bonus)!`
        : wellSummary.activeWellCount > 0
          ? `${wellName} missed all reservoirs (dry hole). Existing active wells remain online.`
          : `${wellName} missed all thermal reservoirs (dry hole). Drill another well to tap heat.`;
  }

  return {
    ...session,
    phase: shouldProceed ? 'operate' : 'drill',
    cash,
    salesRevenue: session.salesRevenue + diamondBonus,
    ledger,
    parcels: updatedParcels,
    wells: nextWells,
    drillPath: execution.path,
    discoveredReservoirIds,
    activeReservoir: primaryReservoir,
    startingHeat,
    remainingHeat,
    networkLength,
    plant: nextPlant,
    plantTelemetry: initialTelemetry,
    costs: {
      ...session.costs,
      drilling: session.costs.drilling + execution.cost,
      pipes: session.costs.pipes + pipeInstallCost,
    },
    notice,
  };
}

export function confirmDrillPath(session: RoundSession, path: Point[]): RoundSession {
  return drillWell(session, path);
}

/**
 * Start a live progressive drilling well order (`status: 'drilling'`, `drillProgress01: 0`)
 * supporting mid-pipe branching off `session.wells` and animated by `tickSession`.
 */
export function startLiveWellDrilling(
  session: RoundSession,
  points: Point[],
  options?: { wellName?: string; parcelId?: string },
): RoundSession {
  const activeParcelId = options?.parcelId ?? session.ownedParcelId ?? session.ownedParcelIds[0];
  if (
    (session.phase !== 'survey' &&
      session.phase !== 'drill' &&
      session.phase !== 'operate' &&
      session.phase !== 'production') ||
    !activeParcelId ||
    points.length < 2
  ) {
    return session;
  }

  const parcel = session.parcels.find((candidate) => candidate.id === activeParcelId);
  if (!parcel) return session;

  const drillSpeedLevel = session.drillSpeedLevel ?? 1;
  const validation = validateDrillingPath(points, parcel, {
    snapEnabled: session.drillSnapToLayer,
    availableCash: session.cash,
    drillUpgradeLevel: session.upgrades.drill,
    drillSpeedLevel,
    existingWells: session.wells,
    parentWells: session.wells,
  });

  if (!validation.valid && !validation.hitsBlockingFault) {
    return {
      ...session,
      notice: validation.reasons[0] ?? 'Invalid drilling path.',
    };
  }

  const wellIndex = session.wells.length + 1;
  const wellId = `well-${String(wellIndex).padStart(2, '0')}`;
  const wellName = options?.wellName ?? `W-${String(wellIndex).padStart(2, '0')}`;

  const perm = session.permanentUpgrades;
  const order = createLiveWellOrder(wellId, wellName, points, parcel, {
    snapEnabled: session.drillSnapToLayer,
    availableCash: session.cash,
    drillUpgradeLevel: session.upgrades.drill,
    drillSpeedLevel,
    plasmaCutterHead: perm?.plasmaCutterHead,
    stasisAquiferSeal: perm?.stasisAquiferSeal,
    existingWells: session.wells,
    parentWells: session.wells,
  });

  if (order.status === 'blocked' && order.cost === 0) {
    return {
      ...session,
      notice: order.validation.reasons[0] ?? 'Invalid drilling path.',
    };
  }

  if (order.cost > session.cash) {
    return { ...session, notice: 'That route is outside the remaining drilling budget.' };
  }

  const nextCash = session.cash - order.cost;
  const ledger = appendLedger(
    session.ledger,
    'cost',
    'drilling',
    order.cost,
    nextCash,
    `Started ${wellName} (${order.parentWellId ? 'branch' : 'surface'}, ${Math.round(order.maxDepth)}m)`,
    session.elapsedSeconds,
  );

  const wellRecord: WellRecord = {
    id: order.id,
    name: order.name,
    parcelId: order.parcelId,
    path: order.path,
    totalLength: order.totalLength,
    maxDepth: order.maxDepth,
    cost: order.cost,
    crossedLayers: order.crossedLayers,
    intersectedFaults: order.intersectedFaults,
    intersectedAquifers: order.intersectedAquifers,
    tappedReservoirIds: [],
    flowContribution: 0,
    wellheadTempC: 0,
    status: 'drilling',
    drillProgress01: 0,
    drillDurationSeconds: order.drillDurationSeconds,
    lavaFillProgress01: 0,
    ...(order.parentWellId
      ? {
          parentWellId: order.parentWellId,
          branchFromPoint: order.branchFromPoint,
        }
      : {}),
    ...(order.connectedWellId
      ? {
          connectedWellId: order.connectedWellId,
          connectToPoint: order.connectToPoint,
        }
      : {}),
  };

  const lastSurfaceWellX = session.wells
    .filter((w) => !w.parentWellId && w.path.length > 0)
    .slice(-1)[0]?.path[0]?.x;
  const nextRigX =
    !order.parentWellId && order.path[0]
      ? Math.round(Math.max(12, Math.min(88, order.path[0].x)) * 10) / 10
      : session.plant.rigX ?? lastSurfaceWellX ?? SIMULATION_DEFAULTS.wellHeadStartPoint.x;

  return {
    ...session,
    phase: session.phase === 'survey' ? 'operate' : session.phase,
    cash: nextCash,
    ledger,
    wells: [...session.wells, wellRecord],
    drillPath: [{ x: nextRigX, y: SIMULATION_DEFAULTS.wellHeadStartPoint.y }],
    plant: {
      ...session.plant,
      rigX: nextRigX,
      operatingState:
        session.plant.operatingState === 'completed' ? 'completed' : 'running',
    },
    costs: {
      ...session.costs,
      drilling: session.costs.drilling + order.cost,
    },
    notice: order.parentWellId
      ? `${wellName} branching live from ${order.parentWellId} (${order.drillDurationSeconds?.toFixed(1)}s)...`
      : `${wellName} rig spudded (${order.drillDurationSeconds?.toFixed(1)}s to ${Math.round(order.maxDepth)}m)...`,
  };
}

/**
 * Start a live point-to-point wide-bore reaming order on a completed well,
 * deducting `cash`, appending a `'drilling'` cost ledger entry, and transitioning
 * to `'operate'` so simulation ticks advance `activeReam`.
 */
export function startLiveWellReaming(
  session: RoundSession,
  wellId: string,
  start01: number,
  end01: number,
): RoundSession {
  const activeParcelId = session.ownedParcelId ?? session.ownedParcelIds[0];
  if (
    (session.phase !== 'survey' &&
      session.phase !== 'drill' &&
      session.phase !== 'operate' &&
      session.phase !== 'production') ||
    !activeParcelId
  ) {
    return session;
  }

  const parcel = session.parcels.find((candidate) => candidate.id === activeParcelId);
  if (!parcel) return session;

  const well = session.wells.find((candidate) => candidate.id === wellId);
  if (!well) {
    return { ...session, notice: 'Target borehole not found.' };
  }

  if (
    (well.status !== 'active' && well.status !== 'dry' && well.status !== 'depleted') ||
    (well.drillProgress01 !== undefined && well.drillProgress01 < 1)
  ) {
    return { ...session, notice: 'Only completed boreholes can be reamed.' };
  }

  if (well.activeReam) {
    return { ...session, notice: 'This borehole is already being reamed.' };
  }

  const reamParcel =
    session.parcels.find((candidate) => candidate.id === well.parcelId) ?? parcel;

  const result = startWellReamJob(well, reamParcel, start01, end01, {
    drillSpeedLevel: session.drillSpeedLevel ?? 1,
    drillUpgradeLevel: session.upgrades.drill,
  });

  if ('error' in result) {
    return { ...session, notice: result.error };
  }

  if (result.cost > session.cash) {
    return {
      ...session,
      notice: `Insufficient credits to ream wide bore (€${result.cost} required).`,
    };
  }

  const nextCash = session.cash - result.cost;
  const ledger = appendLedger(
    session.ledger,
    'cost',
    'drilling',
    result.cost,
    nextCash,
    `Started reaming wide bore on ${well.name}`,
    session.elapsedSeconds,
  );

  return {
    ...session,
    phase: 'operate',
    cash: nextCash,
    ledger,
    wells: session.wells.map((candidate) =>
      candidate.id === well.id ? result.well : candidate,
    ),
    plant: {
      ...session.plant,
      operatingState:
        session.plant.operatingState === 'completed' ? 'completed' : 'running',
    },
    costs: {
      ...session.costs,
      drilling: session.costs.drilling + result.cost,
    },
    notice: `Started reaming wide bore on ${well.name} (${result.well.activeReam?.durationSeconds.toFixed(1)}s)...`,
  };
}

/**
 * Relocates the single persistent surface drill starting point (`plant.rigX` & `drillPath[0].x`)
 * to `targetX` for `rigRelocateCost` ($250), logged under `'drilling'` in `ledger`.
 */
export function relocateDrillRig(
  session: RoundSession,
  targetX: number,
): RoundSession {
  const activeParcelId = session.ownedParcelId ?? session.ownedParcelIds[0];
  if (
    (session.phase !== 'survey' &&
      session.phase !== 'drill' &&
      session.phase !== 'operate' &&
      session.phase !== 'production') ||
    !activeParcelId
  ) {
    return session;
  }

  const clampedX = Math.round(
    Math.max(12, Math.min(88, Number.isFinite(targetX) ? targetX : 50)),
  );
  const lastSurfaceWellX = session.wells
    .filter((w) => !w.parentWellId && w.path.length > 0)
    .slice(-1)[0]?.path[0]?.x;
  const currentRigX =
    session.plant.rigX ?? lastSurfaceWellX ?? SIMULATION_DEFAULTS.wellHeadStartPoint.x;

  if (Math.abs(clampedX - currentRigX) < 1) {
    return {
      ...session,
      notice: `Drill starting point is already at X=${Math.round(currentRigX)}.`,
    };
  }

  const baseRelocateCost = SIMULATION_DEFAULTS.rigRelocateCost;
  const cost =
    (session.selectedCommanderId ?? 'solis') === 'kel'
      ? Math.round(baseRelocateCost * 0.8)
      : baseRelocateCost;
  if (cost > session.cash) {
    return {
      ...session,
      notice: `Insufficient credits to relocate drill starting point (€${cost} required).`,
    };
  }

  const nextCash = session.cash - cost;
  const ledger = appendLedger(
    session.ledger,
    'cost',
    'drilling',
    cost,
    nextCash,
    `Relocated drill starting point to X=${clampedX}`,
    session.elapsedSeconds,
  );

  return {
    ...session,
    cash: nextCash,
    ledger,
    drillPath: [{ x: clampedX, y: SIMULATION_DEFAULTS.wellHeadStartPoint.y }],
    plant: {
      ...session.plant,
      rigX: clampedX,
    },
    costs: {
      ...session.costs,
      drilling: session.costs.drilling + cost,
    },
    notice: `Drill starting point relocated to X=${clampedX} (-€${cost}).`,
  };
}

export function startOperation(session: RoundSession): RoundSession {
  if (session.phase !== 'operate' && session.phase !== 'production') return session;
  return {
    ...session,
    phase: 'operate',
    isPaused: false,
    plant: {
      ...session.plant,
      operatingState: session.plant.operatingState === 'depleted' ? 'depleted' : 'running',
    },
    notice: 'Operating. Watch thermal circulation, storage buffer, and grid export.',
  };
}

export function setSimulationSpeed(session: RoundSession, speed: RoundSpeed): RoundSession {
  return {
    ...session,
    speed,
    isPaused: speed === 0,
    plant: {
      ...session.plant,
      operatingState:
        speed === 0
          ? session.plant.operatingState === 'completed' || session.plant.operatingState === 'depleted'
            ? session.plant.operatingState
            : 'paused'
          : session.plant.operatingState === 'paused' || session.plant.operatingState === 'idle'
            ? 'running'
            : session.plant.operatingState,
    },
  };
}

export function toggleSimulationPause(session: RoundSession): RoundSession {
  const nextPaused = !session.isPaused;
  return {
    ...session,
    isPaused: nextPaused,
    plant: {
      ...session.plant,
      operatingState: nextPaused
        ? session.plant.operatingState === 'completed' || session.plant.operatingState === 'depleted'
          ? session.plant.operatingState
          : 'paused'
        : session.plant.operatingState === 'paused' || session.plant.operatingState === 'idle'
          ? 'running'
          : session.plant.operatingState,
    },
  };
}

export function toggleReturnFluidLoop(session: RoundSession): RoundSession {
  const nextLoop = !session.returnFluidLoopActive;
  const telemetry = session.activeReservoir
    ? computePlantTelemetry(session.activeReservoir, {
        flowRate: session.plant.wellFlow || session.activeReservoir.flowPotential,
        heatExchangerEfficiency:
          SIMULATION_DEFAULTS.exchangerBaseEfficiency + session.upgrades.exchanger * 0.03,
        returnFluidLoop: nextLoop,
        storageLevelTH: session.storageTherm,
        storageCapacityTH: session.storageCapacity,
        gridExportPrice: session.currentPrice,
        totalExportedMWh: session.powerGeneratedMWh,
        roundTimeRemainingSeconds: session.plant.roundTimeRemainingSeconds,
      })
    : session.plantTelemetry;

  return {
    ...session,
    returnFluidLoopActive: nextLoop,
    plant: {
      ...session.plant,
      returnFluidLoop: {
        ...session.plant.returnFluidLoop,
        active: nextLoop,
      },
    },
    plantTelemetry: telemetry,
    notice: nextLoop
      ? 'Return fluid loop reinjection active. Closed loop circulation stabilized.'
      : 'Return fluid pipe disconnected: continuous circulation throttled to 15%.',
  };
}

export function toggleExportActive(session: RoundSession): RoundSession {
  const nextExport = !(session.plant.exportActive !== false);
  const nextPolicy: DispatchPolicy = nextExport
    ? session.plant.dispatchPolicy === 'hold'
      ? 'auto'
      : session.plant.dispatchPolicy
    : 'hold';
  return {
    ...session,
    plant: {
      ...session.plant,
      exportActive: nextExport,
      dispatchPolicy: nextPolicy,
    },
    notice: nextExport
      ? 'Rover market dispatch enabled.'
      : 'Dispatch paused; buffering heat into thermal depot.',
  };
}

/** Set the transport rover dispatch policy (`'auto' | 'west' | 'east' | 'hold'`). */
export function setDispatchPolicy(
  session: RoundSession,
  policy: DispatchPolicy,
): RoundSession {
  const exportActive = policy !== 'hold';
  const currentRovers = session.plant.rovers ?? session.rovers ?? [];
  const totalRovers = currentRovers.length;
  const currentAllocations =
    session.plant.marketAllocations ?? session.marketAllocations ?? { west: 0, east: 0 };
  const markets = session.plant.markets ?? session.markets ?? cloneDualMarketDefaults();
  let nextAllocations = currentAllocations;
  let autoFollowBestMarket = false;

  if (policy === 'hold') {
    nextAllocations = { west: 0, east: 0 };
  } else if (policy === 'west') {
    nextAllocations = { west: totalRovers, east: 0 };
  } else if (policy === 'east') {
    nextAllocations = { west: 0, east: totalRovers };
  } else {
    autoFollowBestMarket = true;
    let assignedCount = Math.min(
      totalRovers,
      Math.max(0, currentAllocations.west + currentAllocations.east),
    );
    if (assignedCount <= 0 && totalRovers > 0) {
      assignedCount = totalRovers;
    }
    nextAllocations = resolveAutoMarketAllocations(markets, assignedCount);
  }

  const nextRovers = reconcileRoverDuties(currentRovers, nextAllocations);
  return {
    ...session,
    rovers: nextRovers,
    marketAllocations: nextAllocations,
    plant: {
      ...session.plant,
      dispatchPolicy: policy,
      autoFollowBestMarket,
      exportActive,
      marketAllocations: nextAllocations,
      rovers: nextRovers,
    },
    notice:
      policy === 'hold'
        ? 'Transport rovers on HOLD; thermal depot storing output.'
        : policy === 'auto'
          ? 'Transport rovers set to AUTO (best West/East exchange price).'
          : `Transport rovers locked to ${policy === 'west' ? 'West Rim' : 'East Basin'} Exchange.`,
  };
}

/** Allocate how many transport vehicles haul directly to `west` or `east` market exchanges (remainder defaults to `'depot'`). */
export function setMarketVehicleAllocation(
  session: RoundSession,
  side: MarketExchangeSide,
  count: number,
): RoundSession {
  if (session.phase === 'settled' || session.phase === 'report') {
    return session;
  }

  const currentRovers = session.plant.rovers ?? session.rovers ?? [];
  const currentAllocations =
    session.plant.marketAllocations ?? session.marketAllocations ?? { west: 0, east: 0 };
  const otherSide: MarketExchangeSide = side === 'west' ? 'east' : 'west';
  const otherCount = Math.max(
    0,
    Math.min(
      currentRovers.length,
      Math.floor(Number.isFinite(currentAllocations[otherSide]) ? currentAllocations[otherSide] : 0),
    ),
  );
  const requested = Number.isFinite(count) ? Math.floor(count) : 0;
  const clamped = Math.max(0, Math.min(currentRovers.length, requested));
  const adjustedOther = Math.min(otherCount, Math.max(0, currentRovers.length - clamped));

  const nextAllocations = {
    west: side === 'west' ? clamped : adjustedOther,
    east: side === 'east' ? clamped : adjustedOther,
  };
  const nextRovers = reconcileRoverDuties(currentRovers, nextAllocations);
  const depotFallbackCount = Math.max(
    0,
    nextRovers.length - nextAllocations.west - nextAllocations.east,
  );
  const nextDispatchPolicy: DispatchPolicy =
    nextAllocations.west === 0 && nextAllocations.east === 0
      ? 'hold'
      : nextAllocations.west > 0 && nextAllocations.east === 0
        ? 'west'
        : nextAllocations.east > 0 && nextAllocations.west === 0
          ? 'east'
          : 'auto';

  return {
    ...session,
    rovers: nextRovers,
    marketAllocations: nextAllocations,
    plant: {
      ...session.plant,
      marketAllocations: nextAllocations,
      rovers: nextRovers,
      dispatchPolicy: nextDispatchPolicy,
      autoFollowBestMarket: false,
      exportActive: nextAllocations.west + nextAllocations.east > 0,
    },
    notice: `Market vehicles: West ${nextAllocations.west} · East ${nextAllocations.east} · Depot ${depotFallbackCount}.`,
  };
}

/** Commission an additional Transport Rover up to `ROVER_FLEET_COSTS.maxRovers`. */
export function buyTransportRover(session: RoundSession): RoundSession {
  if (session.phase === 'settled' || session.phase === 'report') {
    return session;
  }
  const currentRovers = session.plant.rovers ?? session.rovers ?? [];
  if (currentRovers.length >= ROVER_FLEET_COSTS.maxRovers) {
    return {
      ...session,
      notice: `Transport rover fleet is already at max (${ROVER_FLEET_COSTS.maxRovers} rovers).`,
    };
  }

  const nextUnitNumber = currentRovers.length + 1;
  const cost = ROVER_FLEET_COSTS.costByUnitNumber[nextUnitNumber] ?? 295;
  if (session.cash < cost) {
    return {
      ...session,
      notice: `Hauler-${nextUnitNumber} requires €${cost} (outside remaining budget).`,
    };
  }

  const roverCapacityLevel = session.plant.roverCapacityLevel ?? session.roverCapacityLevel ?? 1;
  const depotX = session.plant.depotX ?? SIMULATION_DEFAULTS.depotX;
  const newRover = createTransportRover(
    `rover-${nextUnitNumber}`,
    `Hauler-${nextUnitNumber}`,
    depotX,
    roverCapacityLevel,
    session.plant.markets,
    'depot',
  );
  const marketAllocations =
    session.plant.marketAllocations ?? session.marketAllocations ?? { west: 0, east: 0 };
  const nextRovers = reconcileRoverDuties([...currentRovers, newRover], marketAllocations);
  const nextCash = session.cash - cost;
  const ledger = appendLedger(
    session.ledger,
    'cost',
    'upgrades',
    cost,
    nextCash,
    `Commissioned ${newRover.name} transport rover`,
    session.elapsedSeconds,
  );

  return {
    ...session,
    cash: nextCash,
    ledger,
    rovers: nextRovers,
    marketAllocations,
    plant: {
      ...session.plant,
      rovers: nextRovers,
      marketAllocations,
    },
    costs: {
      ...session.costs,
      upgrades: session.costs.upgrades + cost,
    },
    notice: `Commissioned ${newRover.name} (${newRover.capacityTH} TH, ${newRover.speedUnitsPerSec} u/s) for €${cost}.`,
  };
}

/** Upgrade transport rover cargo capacity and drive speed across all rovers using `ROVER_UPGRADE_TIERS`. */
export function upgradeRoverCapacity(session: RoundSession): RoundSession {
  if (session.phase === 'settled' || session.phase === 'report') {
    return session;
  }

  const currentLevel = session.plant.roverCapacityLevel ?? session.roverCapacityLevel ?? 1;
  const nextTier = ROVER_UPGRADE_TIERS.find((tier) => tier.level === currentLevel + 1);
  if (!nextTier) {
    const currentTier = getRoverUpgradeTier(currentLevel);
    return {
      ...session,
      notice: `Transport rovers already at maximum tier (${currentTier.name}).`,
    };
  }

  if (session.cash < nextTier.upgradeCost) {
    return {
      ...session,
      notice: `${nextTier.name} requires €${nextTier.upgradeCost} (outside remaining budget).`,
    };
  }

  const nextCash = session.cash - nextTier.upgradeCost;
  const currentRovers = session.plant.rovers ?? session.rovers ?? [];
  const nextRovers = currentRovers.map((rover) => ({
    ...rover,
    capacityTH: nextTier.capacityTH,
    speedUnitsPerSec: nextTier.speedUnitsPerSec,
  }));

  const ledger = appendLedger(
    session.ledger,
    'cost',
    'upgrades',
    nextTier.upgradeCost,
    nextCash,
    `Upgraded rovers to ${nextTier.name} (Lv ${nextTier.level})`,
    session.elapsedSeconds,
  );

  return {
    ...session,
    cash: nextCash,
    ledger,
    rovers: nextRovers,
    roverCapacityLevel: nextTier.level,
    plant: {
      ...session.plant,
      roverCapacityLevel: nextTier.level,
      rovers: nextRovers,
    },
    costs: {
      ...session.costs,
      upgrades: session.costs.upgrades + nextTier.upgradeCost,
    },
    notice: `Upgraded fleet to ${nextTier.name} (${nextTier.capacityTH} TH, ${nextTier.speedUnitsPerSec} u/s)!`,
  };
}

/** Build or upgrade Thermal Depot storage capacity using `DEPOT_UPGRADE_TIERS`. */
export function upgradeDepotCapacity(session: RoundSession): RoundSession {
  if (session.phase === 'settled' || session.phase === 'report') {
    return session;
  }

  const currentLevel = Math.max(0, session.plant.depotLevel ?? session.depotLevel ?? 0);
  const nextTier = DEPOT_UPGRADE_TIERS.find((tier) => tier.level === currentLevel + 1);
  if (!nextTier) {
    const currentTier = getDepotUpgradeTier(currentLevel);
    return {
      ...session,
      notice: `Thermal depot already at maximum tier (${currentTier.name}).`,
    };
  }

  if (session.cash < nextTier.upgradeCost) {
    return {
      ...session,
      notice: `${nextTier.name} requires €${nextTier.upgradeCost} (outside remaining budget).`,
    };
  }

  const nextCash = session.cash - nextTier.upgradeCost;
  const actionLabel =
    currentLevel === 0
      ? `Built ${nextTier.name} (${nextTier.storageCapacityTH} TH)`
      : `Upgraded depot to ${nextTier.name} (${nextTier.storageCapacityTH} TH)`;
  const ledger = appendLedger(
    session.ledger,
    'cost',
    'upgrades',
    nextTier.upgradeCost,
    nextCash,
    actionLabel,
    session.elapsedSeconds,
  );

  const refX = session.plant.rigX ?? session.plant.wellheadX ?? SIMULATION_DEFAULTS.wellHeadStartPoint.x;
  const baseDepotX = session.plant.depotX ?? SIMULATION_DEFAULTS.depotX;
  const nextDepotX =
    currentLevel === 0 && Math.abs(baseDepotX - refX) < 10
      ? refX >= 50
        ? 36
        : 64
      : baseDepotX;

  return {
    ...session,
    cash: nextCash,
    ledger,
    depotLevel: nextTier.level,
    storageCapacity: nextTier.storageCapacityTH,
    plant: {
      ...session.plant,
      depotLevel: nextTier.level,
      depotX: nextDepotX,
      storageCapacityTH: nextTier.storageCapacityTH,
    },
    plantTelemetry: {
      ...session.plantTelemetry,
      storageTankCapacityTH: nextTier.storageCapacityTH,
    },
    costs: {
      ...session.costs,
      upgrades: session.costs.upgrades + nextTier.upgradeCost,
    },
    notice:
      currentLevel === 0
        ? `Built depot ${nextTier.name} (${nextTier.storageCapacityTH} TH capacity)!`
        : `Upgraded depot to ${nextTier.name} (${nextTier.storageCapacityTH} TH capacity)!`,
  };
}

export function setPipeType(session: RoundSession, pipeType: PipeTypeId): RoundSession {
  return {
    ...session,
    pipeType,
    plant: {
      ...session.plant,
      hotPipe: {
        ...session.plant.hotPipe,
        type: pipeType,
      },
    },
  };
}

/** Update requested extraction rate (TU/s) across active wells, capped by tapped reservoir potential. */
export function setExtractionRate(session: RoundSession, rate: number): RoundSession {
  if (!Number.isFinite(rate)) return session;
  const requestedTotal = Math.max(0.5, Math.min(24, rate));
  const reservoirMap = new Map<string, Reservoir>();
  for (const parcel of session.parcels) {
    for (const res of parcel.reservoirs) {
      reservoirMap.set(res.id, res);
    }
  }

  const activeWells = session.wells.filter((w) => w.status === 'active');
  let totalMaxPotential = 0;
  const wellCapacities = new Map<string, number>();

  for (const well of activeWells) {
    const cap = well.tappedReservoirIds.reduce(
      (sum, id) => sum + Math.max(0, reservoirMap.get(id)?.flowPotential ?? 0),
      0,
    );
    const effectiveCap = cap > 0 ? cap : Math.max(1, well.flowContribution || 10);
    wellCapacities.set(well.id, effectiveCap);
    totalMaxPotential += effectiveCap;
  }

  const fallbackCap = session.activeReservoir?.flowPotential ?? 12;
  const cappedTotal =
    activeWells.length > 0
      ? Math.min(requestedTotal, Math.max(0.5, totalMaxPotential))
      : Math.min(requestedTotal, Math.max(0.5, fallbackCap));

  const nextWells = session.wells.map((well) => {
    if (well.status !== 'active') return well;
    const cap = wellCapacities.get(well.id) ?? cappedTotal;
    const share = totalMaxPotential > 0 ? (cap / totalMaxPotential) * cappedTotal : cappedTotal / activeWells.length;
    return {
      ...well,
      flowContribution: Math.round(share * 100) / 100,
    };
  });

  const effectiveFlow = session.returnFluidLoopActive ? cappedTotal : Math.round(cappedTotal * 0.15 * 100) / 100;
  const primaryReservoir = session.activeReservoir;
  const nextTelemetry = primaryReservoir
    ? computePlantTelemetry(primaryReservoir, {
        flowRate: cappedTotal,
        heatExchangerEfficiency:
          SIMULATION_DEFAULTS.exchangerBaseEfficiency + session.upgrades.exchanger * 0.03,
        returnFluidLoop: session.returnFluidLoopActive,
        storageLevelTH: session.storageTherm,
        storageCapacityTH: session.storageCapacity,
        gridExportPrice: session.currentPrice,
        totalExportedMWh: session.powerGeneratedMWh,
        roundTimeRemainingSeconds: session.plant.roundTimeRemainingSeconds,
      })
    : session.plantTelemetry;

  return {
    ...session,
    wells: nextWells,
    plant: {
      ...session.plant,
      wellFlow: Math.round(effectiveFlow * 10) / 10,
    },
    plantTelemetry: nextTelemetry,
    notice: `Extraction rate set to ${cappedTotal.toFixed(1)} TU/s.`,
  };
}

/** Deterministic frame-rate-independent simulation tick across active phases. */
export function tickSession(session: RoundSession, deltaTime: number): RoundSession {
  if (session.phase === 'auction') {
    if (session.isPaused || session.speed === 0) return session;
    return advanceAuctionTime(session, deltaTime * session.speed);
  }
  if (
    session.phase === 'drill' ||
    session.phase === 'operate' ||
    session.phase === 'production'
  ) {
    const next = updateSimulation(deltaTime, session);
    if (next === session) return next;
    return {
      ...next,
      scanCars: next.plant.scanCars ?? next.scanCars,
      rovers: next.plant.rovers ?? next.rovers,
      marketAllocations: next.plant.marketAllocations ?? next.marketAllocations,
      storageTherm: next.plant.storageTankTH ?? next.storageTherm,
    };
  }
  return session;
}

export function advanceOperation(
  session: RoundSession,
  elapsedSeconds: number,
  speed?: number,
): RoundSession {
  if ((session.phase !== 'operate' && session.phase !== 'production') || elapsedSeconds <= 0) {
    return session;
  }

  if (typeof speed === 'number') {
    const validSpeed: RoundSpeed = speed <= 0 ? 0 : speed >= 3 ? 3 : speed >= 2 ? 2 : 1;
    const stepped = updateSimulation(elapsedSeconds, {
      ...session,
      speed: validSpeed,
      isPaused: validSpeed === 0,
    });
    return {
      ...stepped,
      speed: session.speed,
      isPaused: session.isPaused,
    };
  }

  return updateSimulation(elapsedSeconds, session);
}

export function purchaseUpgrade(
  session: RoundSession,
  upgrade: 'drill' | 'pipes' | 'exchanger',
): RoundSession {
  if (
    session.phase === 'settled' ||
    session.phase === 'report' ||
    session.upgrades[upgrade] > 0
  ) {
    return session;
  }

  const prices = { drill: 120, pipes: 160, exchanger: 140 } as const;
  const price = prices[upgrade];
  if (session.cash < price) {
    return { ...session, notice: 'That upgrade is outside the remaining budget.' };
  }

  const nextCash = session.cash - price;
  const nextPipeType: PipeType = upgrade === 'pipes' ? 'insulated' : (session.pipeType as PipeType);
  const nextExchangerLevel =
    upgrade === 'exchanger' ? session.upgrades.exchanger + 1 : session.upgrades.exchanger;
  const ledger = appendLedger(
    session.ledger,
    'cost',
    'upgrades',
    price,
    nextCash,
    `Installed ${upgrade} upgrade`,
    session.elapsedSeconds,
  );

  return {
    ...session,
    cash: nextCash,
    ledger,
    pipeType: nextPipeType,
    upgrades: { ...session.upgrades, [upgrade]: 1 },
    plant: {
      ...session.plant,
      hotPipe: {
        ...session.plant.hotPipe,
        type: nextPipeType,
      },
      heatExchanger: {
        ...session.plant.heatExchanger,
        upgradeLevel: nextExchangerLevel,
        efficiency: Math.min(
          0.99,
          SIMULATION_DEFAULTS.exchangerBaseEfficiency + nextExchangerLevel * 0.03,
        ),
      },
    },
    costs: { ...session.costs, upgrades: session.costs.upgrades + price },
    notice: `${upgrade[0].toUpperCase()}${upgrade.slice(1)} upgrade installed.`,
  };
}

export function sellStoredTherm(
  session: RoundSession,
  amount = session.storageTherm,
): RoundSession {
  const sold = Math.min(session.storageTherm, Math.max(0, amount));
  if (sold <= 0) return session;
  const revenue = calculateThermMarketValue(sold, session.currentPrice);
  const nextCash = session.cash + revenue;
  const nextStorage = session.storageTherm - sold;
  const nextRevenue = session.salesRevenue + revenue;

  const ledger = appendLedger(
    session.ledger,
    'revenue',
    'sale',
    revenue,
    nextCash,
    `Sold ${Math.round(sold)} TH buffer to market`,
    session.elapsedSeconds,
  );

  return {
    ...session,
    cash: nextCash,
    ledger,
    storageTherm: nextStorage,
    salesRevenue: nextRevenue,
    plant: {
      ...session.plant,
      storageTankTH: nextStorage,
      totalExportRevenue: nextRevenue,
    },
    notice: `${Math.round(sold)} TH sold for €${Math.round(revenue)}.`,
  };
}

export function settleSession(
  session: RoundSession,
  options?: { includeTimeBonus?: boolean },
): SettlementResult {
  const syncedSession =
    session.salesRevenue > (session.plant?.totalExportRevenue ?? 0) ||
    session.powerGeneratedMWh > (session.plant?.totalExportedMWh ?? 0)
      ? {
          ...session,
          plant: {
            ...session.plant,
            totalExportRevenue: Math.max(session.plant?.totalExportRevenue ?? 0, session.salesRevenue),
            totalExportedMWh: Math.max(session.plant?.totalExportedMWh ?? 0, session.powerGeneratedMWh),
          },
        }
      : session;
  return settleGameState(syncedSession, options);
}

function reconcileLedgerForSettlement(
  session: RoundSession,
  settlement: SettlementResult,
): LedgerEntry[] {
  let ledger = [...session.ledger];
  const recordedSales = ledger
    .filter((entry) => entry.category === 'sale')
    .reduce((sum, entry) => sum + entry.amount, 0);
  const unrecordedSales = Math.max(0, Math.round((settlement.revenue - recordedSales) * 100) / 100);
  if (unrecordedSales > 0) {
    ledger = appendLedger(
      ledger,
      'revenue',
      'sale',
      unrecordedSales,
      session.cash,
      'Grid electricity export revenue',
      session.elapsedSeconds,
    );
  }

  const recordedOperating = ledger
    .filter((entry) => entry.category === 'operating')
    .reduce((sum, entry) => sum + entry.amount, 0);
  const unrecordedOperating = Math.max(
    0,
    Math.round((settlement.costs.operating - recordedOperating) * 100) / 100,
  );
  if (unrecordedOperating > 0) {
    ledger = appendLedger(
      ledger,
      'cost',
      'operating',
      unrecordedOperating,
      session.cash,
      'Geothermal plant operations & maintenance',
      session.elapsedSeconds,
    );
  }

  return ledger;
}

function updateRivalNetWorthForRound(
  session: RoundSession,
  existingWorth: Record<string, number>,
): Record<string, number> {
  const rivals = getRivalsForCommander(session.selectedCommanderId);
  const next: Record<string, number> = { ...existingWorth };
  const assigned = session.assignedParcelByCompany ?? {};

  rivals.forEach((rival, idx) => {
    const parcelId = assigned[rival.id];
    const parcel = parcelId ? session.parcels.find((p) => p.id === parcelId) : undefined;
    const gain = parcel
      ? Math.round(estimateParcelCreditPotential(parcel) * (0.42 + idx * 0.08))
      : Math.round(180 + session.campaignRound * 65 + idx * 45);
    const prev = next[rival.name] ?? rival.startingBudget;
    next[rival.name] = Math.max(0, prev + gain);
  });
  return next;
}

export function selectCommander(
  session: RoundSession,
  commanderId: CommanderId,
): RoundSession {
  const prevId: CommanderId = session.selectedCommanderId ?? 'solis';
  const profile = getCommanderProfile(commanderId);
  if (prevId === commanderId && session.selectedCommanderId === commanderId) {
    return session;
  }

  let nextCash = session.cash;
  let nextStartingCash = session.startingCash;
  if (session.phase === 'planet' && session.ledger.length === 0) {
    if (prevId === 'krell' && commanderId !== 'krell') {
      nextCash = Math.max(0, nextCash - 200);
      nextStartingCash = Math.max(0, nextStartingCash - 200);
    } else if (prevId !== 'krell' && commanderId === 'krell') {
      nextCash += 200;
      nextStartingCash += 200;
    }
  }

  const nextRovers =
    session.phase === 'planet'
      ? applyCommanderStarterFleet(
          session.plant.rovers,
          commanderId,
          session.plant.markets,
          session.plant.wellheadX,
          session.plant.roverCapacityLevel,
        )
      : session.plant.rovers;

  const rivals = getRivalsForCommander(commanderId);
  const nextAuctions =
    session.phase === 'planet'
      ? createAuctionSet(session.parcels, {
          playerCash: nextCash,
          rivals,
          seed: session.seed,
        })
      : session.auctions;
  const nextSelectedAuction = session.selectedParcelId
    ? nextAuctions[session.selectedParcelId] ?? session.auction
    : session.auction;

  return {
    ...session,
    selectedCommanderId: commanderId,
    cash: nextCash,
    startingCash: nextStartingCash,
    auctions: nextAuctions,
    auction: nextSelectedAuction,
    rovers: nextRovers,
    plant: {
      ...session.plant,
      rovers: nextRovers,
    },
    rivalNetWorth: buildInitialRivalNetWorth(commanderId),
    unlockedPlanetIds: getUnlockedPlanetIds(
      computePlayerNetWorth({ cash: nextCash, permanentUpgrades: session.permanentUpgrades }),
      session.unlockedPlanetIds,
    ),
    notice: `Commander active: ${profile.name} (${profile.corporation}).`,
  };
}

export function issueCreditLoan(
  session: RoundSession,
  amount: number,
): RoundSession {
  const cleanAmount = Math.round(Number.isFinite(amount) ? amount : 0);
  if (cleanAmount <= 0) return session;

  const principal = Math.max(0, session.debtPrincipal ?? 0);
  const limit = Math.max(0, session.loanLimit ?? ORBITAL_LOAN_DEFAULTS.maxLimit);
  const rate = session.debtInterestRate ?? ORBITAL_LOAN_DEFAULTS.interestRate;

  if (principal + cleanAmount > limit) {
    const available = Math.max(0, limit - principal);
    return {
      ...session,
      notice: `Orbital Credit Terminal limit reached (€${available} remaining credit line).`,
    };
  }

  const nextCash = session.cash + cleanAmount;
  const nextPrincipal = principal + cleanAmount;
  const ledger = appendLedger(
    session.ledger,
    'revenue',
    'loan',
    cleanAmount,
    nextCash,
    `Orbital Credit Line +€${cleanAmount} (${Math.round(rate * 100)}% interest at settlement)`,
    session.elapsedSeconds,
  );

  return {
    ...session,
    cash: nextCash,
    debtPrincipal: nextPrincipal,
    ledger,
    notice: `Orbital Credit Loan +€${cleanAmount} credited (Debt: €${nextPrincipal}, +${Math.round(rate * 100)}% at shift end).`,
  };
}

export function purchasePermanentTech(
  session: RoundSession,
  techId: PermanentTechId,
): RoundSession {
  const def = PERMANENT_TECH_CATALOG.find((item) => item.id === techId);
  if (!def) return session;

  const currentPerm: PermanentTechUpgrades = {
    ...DEFAULT_PERMANENT_UPGRADES,
    ...(session.permanentUpgrades ?? {}),
  };
  if (currentPerm[techId]) {
    return {
      ...session,
      notice: `${def.name} is already installed.`,
    };
  }

  if (def.cost > session.cash) {
    return {
      ...session,
      notice: `Need €${def.cost} for ${def.name} (€${Math.round(session.cash)} available).`,
    };
  }

  const nextCash = session.cash - def.cost;
  const nextPerm: PermanentTechUpgrades = {
    ...currentPerm,
    [techId]: true,
  };
  const ledger = appendLedger(
    session.ledger,
    'cost',
    'upgrades',
    def.cost,
    nextCash,
    `Installed Xenotech R&D: ${def.name}`,
    session.elapsedSeconds,
  );

  const unlocked = getUnlockedPlanetIds(
    computePlayerNetWorth({ cash: nextCash, permanentUpgrades: nextPerm }),
    session.unlockedPlanetIds,
  );

  return {
    ...session,
    cash: nextCash,
    ledger,
    permanentUpgrades: nextPerm,
    unlockedPlanetIds: unlocked,
    notice: `Xenotech R&D installed: ${def.name} (-€${def.cost}).`,
  };
}

export function unlockEligiblePlanets(session: RoundSession): RoundSession {
  const netWorth = computePlayerNetWorth(session);
  const nextUnlocked = getUnlockedPlanetIds(netWorth, session.unlockedPlanetIds);
  const currentSet = new Set(session.unlockedPlanetIds ?? ['zephyr-7']);
  const changed = nextUnlocked.some((id) => !currentSet.has(id));
  if (!changed && Array.isArray(session.unlockedPlanetIds)) {
    return session;
  }
  return {
    ...session,
    unlockedPlanetIds: nextUnlocked,
  };
}

export function completeSession(session: RoundSession): RoundSession {
  if (session.phase === 'settled' && session.settlement) {
    return session;
  }

  const settlement = settleSession(session, { includeTimeBonus: true });
  let nextCash = session.cash;
  let ledger = reconcileLedgerForSettlement(session, settlement);

  const timeBonus = Math.max(0, Math.round(settlement.timeBonus ?? 0));
  if (timeBonus > 0) {
    nextCash += timeBonus;
    const remainingSec = Math.max(
      0,
      Math.round(
        settlement.remainingTimeSeconds ?? session.plant?.roundTimeRemainingSeconds ?? 0,
      ),
    );
    const mins = Math.floor(remainingSec / 60);
    const secs = remainingSec % 60;
    const timeLabel = `${mins}:${String(secs).padStart(2, '0')}`;
    ledger = appendLedger(
      ledger,
      'revenue',
      'grant',
      timeBonus,
      nextCash,
      `Early finish time bonus (${timeLabel} remaining @ €${TIME_BONUS_CREDITS_PER_MINUTE}/min)`,
      session.elapsedSeconds,
    );
  }

  const loanPrincipal = Math.max(0, Math.round(session.debtPrincipal ?? 0));
  const loanInterest = Math.max(0, settlement.loanInterest ?? 0);
  const totalRepayment = loanPrincipal + loanInterest;
  if (totalRepayment > 0) {
    nextCash -= totalRepayment;
    ledger = appendLedger(
      ledger,
      'cost',
      'operating',
      totalRepayment,
      nextCash,
      `Orbital Credit repayment (€${loanPrincipal} principal + €${loanInterest} interest)`,
      session.elapsedSeconds,
    );
  }

  const netWorth = computePlayerNetWorth({
    cash: nextCash,
    permanentUpgrades: session.permanentUpgrades,
  });
  const unlockedPlanetIds = getUnlockedPlanetIds(netWorth, session.unlockedPlanetIds);

  const sign = settlement.profit >= 0 ? '+' : '−';
  const roiSign = settlement.profitPercentage >= 0 ? '+' : '';

  return {
    ...session,
    phase: 'settled',
    cash: nextCash,
    debtPrincipal: 0,
    unlockedPlanetIds,
    ledger,
    settlement,
    resourceDepletion: settlement.depletion,
    plant: {
      ...session.plant,
      operatingState: 'completed',
    },
    notice: `Round ${session.campaignRound} settled (${sign}€${Math.abs(Math.round(settlement.profit))}, ${roiSign}${settlement.profitPercentage}% ROI). Review report before continuing.`,
  };
}

export const completeRound = completeSession;

function buildRoundRecordUpdates(session: RoundSession) {
  const settled = session.settlement ?? settleSession(session);
  const alreadyRecorded = session.roundHistory.some((r) => r.round === session.campaignRound);
  const roundProfit = settled.profit;
  const roundRevenue = settled.revenue;

  const primaryParcelId =
    session.ownedParcelId ?? session.ownedParcelIds[0] ?? session.parcels[0]?.id ?? '';
  const currentParcel = session.parcels.find((p) => p.id === primaryParcelId);

  const nextTotalProfit = alreadyRecorded
    ? session.totalCampaignProfit
    : session.totalCampaignProfit + roundProfit;
  const nextCareerRevenue = alreadyRecorded
    ? session.careerRevenue
    : session.careerRevenue + roundRevenue;

  const roundSummary: RoundSummary = {
    round: session.campaignRound,
    parcelId: primaryParcelId,
    parcelName: currentParcel?.name ?? 'Geothermal Parcel',
    biome: currentParcel?.biome ?? 'volcanic',
    revenue: roundRevenue,
    costs: settled.totalCosts,
    profit: roundProfit,
    profitPercentage: settled.profitPercentage,
    roiPercent: settled.roiPercent,
    thermalDepletedPercent: settled.depletion.thermalDepletionPercent,
    mineralsDepletedPercent: settled.depletion.mineralsDepletionPercent,
    stableGroundScore: settled.depletion.stableGroundRemainingPercent,
    powerGeneratedMWh: settled.powerGeneratedMWh,
  };

  const nextHistory = alreadyRecorded
    ? session.roundHistory
    : [...session.roundHistory, roundSummary];

  let nextDrilledHistory: Record<number, DrilledFieldHistoryEntry> = {
    ...(session.drilledFieldHistory ?? {}),
  };

  if (!alreadyRecorded) {
    const recordParcelCell = (
      targetParcel: Parcel | undefined,
      drilledBy: 'player' | 'rival',
      earnedCredits?: number,
    ) => {
      if (!targetParcel) return;
      const idx =
        targetParcel.mapPosition?.cellIndex ??
        session.parcels.findIndex((candidate) => candidate.id === targetParcel.id);
      if (idx < 0) return;
      const cols = SIMULATION_DEFAULTS.parcelGridCols;
      const col = targetParcel.mapPosition?.col ?? idx % cols;
      const row = targetParcel.mapPosition?.row ?? Math.floor(idx / cols);
      const basePotential = estimateParcelCreditPotential(targetParcel);
      nextDrilledHistory[idx] = {
        cellIndex: idx,
        col,
        row,
        roundDrilled: session.campaignRound,
        drilledBy,
        lavaFieldCount: targetParcel.reservoirs.length,
        potentialCredits:
          earnedCredits !== undefined
            ? Math.max(basePotential, Math.round(earnedCredits))
            : basePotential,
        ...(earnedCredits !== undefined ? { earnedCredits: Math.round(earnedCredits) } : {}),
      };
    };

    if (currentParcel) {
      recordParcelCell(currentParcel, 'player', roundRevenue);
    }
    for (const [companyId, assignedParcelId] of Object.entries(
      session.assignedParcelByCompany ?? {},
    )) {
      if (companyId === 'player' || !assignedParcelId) continue;
      const rivalParcel = session.parcels.find((p) => p.id === assignedParcelId);
      recordParcelCell(rivalParcel, 'rival');
    }

    // Keep enough open neighbors available (reset quadrant archive cleanly if >= 16 of 24 sectors drilled)
    if (Object.keys(nextDrilledHistory).length >= 16) {
      nextDrilledHistory = {};
    }
  }

  const commanderId: CommanderId = session.selectedCommanderId ?? 'solis';
  const baseRivalWorth = session.rivalNetWorth ?? buildInitialRivalNetWorth(commanderId);
  const nextRivalWorth = alreadyRecorded
    ? baseRivalWorth
    : updateRivalNetWorthForRound(session, baseRivalWorth);

  const unlockedPlanetIds = getUnlockedPlanetIds(
    computePlayerNetWorth(session),
    session.unlockedPlanetIds,
  );

  return {
    nextTotalProfit,
    nextCareerRevenue,
    nextHistory,
    nextDrilledHistory,
    nextRivalWorth,
    unlockedPlanetIds,
  };
}

export function enterStationHub(session: RoundSession): RoundSession {
  const settledSession = session.settlement ? session : completeSession(session);
  const {
    nextTotalProfit,
    nextCareerRevenue,
    nextHistory,
    nextDrilledHistory,
    nextRivalWorth,
    unlockedPlanetIds,
  } = buildRoundRecordUpdates(settledSession);

  return {
    ...settledSession,
    phase: 'hub',
    totalCampaignProfit: nextTotalProfit,
    careerRevenue: nextCareerRevenue,
    roundHistory: nextHistory,
    drilledFieldHistory: nextDrilledHistory,
    rivalNetWorth: nextRivalWorth,
    unlockedPlanetIds,
    notice: 'Docked at Orbital Jump-Station Concourse. Review standings, R&D tech, or jump-ring worlds.',
  };
}

export function switchHubPlanet(
  session: RoundSession,
  planetId: string,
): RoundSession {
  const unlocked = getUnlockedPlanetIds(
    computePlayerNetWorth(session),
    session.unlockedPlanetIds,
  );
  if (!unlocked.includes(planetId)) {
    const req = PLANET_UNLOCK_THRESHOLDS[planetId] ?? 5_000;
    return {
      ...session,
      unlockedPlanetIds: unlocked,
      notice: `Sector locked — reach €${req.toLocaleString()} Net Worth to open the Jump-Ring to ${planetId}.`,
    };
  }

  const nextPlanet = getPlanetConfig(planetId, unlocked);
  const changed = nextPlanet.id !== session.planetId;

  return {
    ...session,
    planetId: nextPlanet.id,
    planet: nextPlanet,
    unlockedPlanetIds: unlocked,
    drilledFieldHistory: changed ? {} : session.drilledFieldHistory,
    notice: `Jump-Ring coordinates locked: ${nextPlanet.name}. Ready for next sector auction.`,
  };
}

export function advanceToNextRound(session: RoundSession): RoundSession {
  const {
    nextTotalProfit,
    nextCareerRevenue,
    nextHistory,
    nextDrilledHistory,
    nextRivalWorth,
    unlockedPlanetIds,
  } = buildRoundRecordUpdates(session);

  const nextRoundNumber = session.campaignRound + 1;
  const nextSeed = session.seed + session.campaignRound * 100;
  const campaignSeed = session.campaignSeed ?? session.seed;

  const activePlanet = getPlanetConfig(session.planetId, unlockedPlanetIds);
  const nextParcels = generatePlanetParcels(
    activePlanet,
    nextSeed,
    SIMULATION_DEFAULTS.parcelCount,
    {
      planetSeed: campaignSeed,
      drilledHistoryByCell: nextDrilledHistory,
    },
  );
  const commanderId: CommanderId = session.selectedCommanderId ?? 'solis';
  const krellReserveBoost = commanderId === 'krell' ? 200 : 0;
  const nextCash = Math.max(500, session.cash) + krellReserveBoost;

  const baseRivals = getRivalsForCommander(commanderId);
  const scaledRivals = baseRivals.map((rival, index) => ({
    ...rival,
    startingBudget: rival.startingBudget + session.campaignRound * (45 + index * 15),
  }));

  const nextAuctions = createAuctionSet(nextParcels, {
    playerCash: nextCash,
    rivals: scaledRivals,
    seed: nextSeed,
  });
  const firstParcelId =
    nextParcels.find((p) => !p.alreadyDrilled)?.id ?? nextParcels[0]?.id ?? null;

  const nextRoundDuration =
    activePlanet.roundDurationSeconds ?? SIMULATION_DEFAULTS.roundDurationSeconds;

  const baseFreshPlant = createInitialPlantChainState({
    pipeType: session.pipeType,
    networkLength: 0,
    depotLevel: 0,
    storageCapacityTH: 0,
    exportCapacityMW: SIMULATION_DEFAULTS.exportCapacityMW,
    marketPricePerMWh: DEFAULT_MARKET_PRICE_PER_MWH,
    exchangerEfficiency:
      SIMULATION_DEFAULTS.exchangerBaseEfficiency + session.upgrades.exchanger * 0.03,
    exchangerUpgradeLevel: session.upgrades.exchanger,
    returnLoopActive: true,
    roundDurationSeconds: nextRoundDuration,
    marketSeed: nextSeed + nextRoundNumber * 7919,
  });
  const freshPlant: PlantChainState = {
    ...baseFreshPlant,
    rovers: applyCommanderStarterFleet(
      baseFreshPlant.rovers,
      commanderId,
      baseFreshPlant.markets,
      baseFreshPlant.wellheadX,
      baseFreshPlant.roverCapacityLevel,
    ),
  };

  return {
    ...session,
    seed: nextSeed,
    planetId: activePlanet.id,
    planet: activePlanet,
    phase: 'auction',
    cash: nextCash,
    startingCash: nextCash,
    ledger: [],
    parcels: nextParcels,
    auctions: nextAuctions,
    auction: firstParcelId ? nextAuctions[firstParcelId] : session.auction,
    selectedParcelId: firstParcelId,
    ownedParcelIds: [],
    ownedParcelId: undefined,
    companyParcels: {},
    assignedParcelByCompany: {},
    surveys: [],
    echoScans: [],
    surveyResults: [],
    roverScans: [],
    wells: [],
    drillPath: [],
    drillSnapToLayer: false,
    drillSpeedLevel: session.drillSpeedLevel ?? 1,
    scanCars: freshPlant.scanCars,
    rovers: freshPlant.rovers,
    markets: freshPlant.markets,
    marketAllocations: freshPlant.marketAllocations,
    depotLevel: freshPlant.depotLevel,
    storageCapacity: freshPlant.storageCapacityTH,
    roverCapacityLevel: freshPlant.roverCapacityLevel,
    discoveredReservoirIds: [],
    activeReservoir: undefined,
    startingHeat: 0,
    remainingHeat: 0,
    plant: freshPlant,
    plantTelemetry: {
      ...DEFAULT_TELEMETRY,
      temperatureC: 0,
      powerMW: 0,
      exportRateMW: 0,
      returnFluidLoopFlow: 0,
      closedLoopPressureBar: 0,
      storageTankCapacityTH: freshPlant.storageCapacityTH,
      roundTimeRemainingSeconds: nextRoundDuration,
    },
    roundDurationSeconds: nextRoundDuration,
    resourceDepletion: { ...ZERO_DEPLETION },
    storageTherm: 0,
    networkLength: 0,
    pipeFlow: 0,
    pipeHeatLoss: 0,
    pipeOutletTemperature: 0,
    lastOutput: 0,
    elapsedSeconds: 0,
    salesRevenue: 0,
    costs: { land: 0, survey: 0, drilling: 0, pipes: 0, upgrades: 0, operating: 0 },
    powerGeneratedMWh: 0,
    settlement: undefined,
    campaignRound: nextRoundNumber,
    totalCampaignProfit: nextTotalProfit,
    careerRevenue: nextCareerRevenue,
    roundHistory: nextHistory,
    drilledFieldHistory: nextDrilledHistory,
    rivalNetWorth: nextRivalWorth,
    unlockedPlanetIds,
    debtPrincipal: 0,
    telemetryHistory: [],
    notice: `Round ${nextRoundNumber} initiated! 24 ${activePlanet.name} sectors open for bidding.`,
  };
}

export const SESSION_DEFAULTS = {
  cash: DEFAULT_CASH,
  storageCapacity: DEFAULT_STORAGE,
  pipeCostPerDistance: 0.4,
  roundDurationSeconds: SIMULATION_DEFAULTS.roundDurationSeconds,
} as const;
