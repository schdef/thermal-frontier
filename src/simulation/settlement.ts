import type { GameState } from '../game/types';
import type { FaultObstacle, Parcel, ResourceDepletion, RoundSettlement } from './types';

/** Bonus credits awarded per remaining minute when finishing a round early. */
export const TIME_BONUS_CREDITS_PER_MINUTE = 100;

/**
 * Compute pro-rated early-finish bonus credits from remaining round seconds
 * (100 credits per minute remaining).
 */
export function computeTimeBonusCredits(remainingSeconds: number): number {
  if (!Number.isFinite(remainingSeconds) || remainingSeconds <= 0) {
    return 0;
  }
  return Math.round((remainingSeconds / 60) * TIME_BONUS_CREDITS_PER_MINUTE);
}

export interface RoundCosts {
  land: number;
  survey: number;
  drilling: number;
  pipes: number;
  upgrades: number;
  operating: number;
}

export interface SettlementInput {
  revenue: number;
  costs: RoundCosts;
  remainingHeat: number;
  startingHeat: number;
  unsoldTH: number;
  closingPrice: number;
  mineralsDepletedPercent?: number;
  discoveredMineralsCount?: number;
  totalMineralsCount?: number;
  stableGroundScore?: number;
  powerGeneratedMWh?: number;
  avgOutputMW?: number;
  peakOutputMW?: number;
  exportCapacityMW?: number;
  elapsedOperatingSeconds?: number;
  wellsDrilled?: number;
  reservoirsTapped?: number;
  thermalExtractedTH?: number;
  overflowTH?: number;
  roverTripsCompleted?: number;
  loanPrincipal?: number;
  loanInterest?: number;
  timeBonus?: number;
  remainingTimeSeconds?: number;
}

export interface SettlementResult extends RoundSettlement {
  constructionCost: number;
  thermalExtractedTH: number;
  discoveredMineralsCount: number;
  totalMineralsCount: number;
  groundStabilityScore: number;
  avgOutputMW: number;
  peakOutputMW: number;
  utilizationPercent: number;
  unsoldTH: number;
  overflowTH: number;
  roverTripsCompleted: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundToOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

export function settleRound(input: SettlementInput): SettlementResult {
  const safeCosts: RoundCosts = {
    land: Math.max(0, input.costs.land),
    survey: Math.max(0, input.costs.survey),
    drilling: Math.max(0, input.costs.drilling),
    pipes: Math.max(0, input.costs.pipes),
    upgrades: Math.max(0, input.costs.upgrades),
    operating: Math.max(0, input.costs.operating),
  };

  const loanPrincipal = Math.max(0, Math.round(input.loanPrincipal ?? 0));
  const loanInterest = Math.max(0, Math.round(input.loanInterest ?? 0));
  const constructionCost = safeCosts.pipes + safeCosts.upgrades;
  const totalCosts =
    safeCosts.land +
    safeCosts.survey +
    safeCosts.drilling +
    safeCosts.pipes +
    safeCosts.upgrades +
    safeCosts.operating +
    loanInterest;
  const revenue = Math.max(0, input.revenue);
  const timeBonus = Math.max(0, Math.round(input.timeBonus ?? 0));
  const profit = revenue + timeBonus - totalCosts;

  const profitPercentage =
    totalCosts > 0
      ? Math.round((profit / totalCosts) * 100)
      : revenue + timeBonus > 0
        ? 100
        : 0;

  const roiPercent =
    totalCosts > 0
      ? roundToOneDecimal((profit / totalCosts) * 100)
      : revenue + timeBonus > 0
        ? 100
        : 0;

  const startingHeat = Math.max(0, input.startingHeat);
  const remainingHeat = clamp(input.remainingHeat, 0, startingHeat || Number.MAX_SAFE_INTEGER);
  const thermalExtractedTH =
    input.thermalExtractedTH ?? (startingHeat > 0 ? Math.max(0, startingHeat - remainingHeat) : 0);

  const depletionFraction =
    startingHeat <= 0 ? 0 : clamp(1 - remainingHeat / startingHeat, 0, 1);

  const thermalDepletionPercent = clamp(Math.round(depletionFraction * 100), 0, 100);
  const thermalRemainingPercent = 100 - thermalDepletionPercent;

  const discoveredMineralsCount = Math.max(0, input.discoveredMineralsCount ?? 0);
  const totalMineralsCount = Math.max(0, input.totalMineralsCount ?? 0);

  const mineralsDepletionPercent = clamp(
    Math.round(
      input.mineralsDepletedPercent ??
        (totalMineralsCount > 0 ? (discoveredMineralsCount / totalMineralsCount) * 100 : 0),
    ),
    0,
    100,
  );

  const groundStabilityScore = clamp(
    Math.round(input.stableGroundScore ?? 100),
    0,
    100,
  );
  const stableGroundDepletionPercent = 100 - groundStabilityScore;

  const depletion: ResourceDepletion = {
    thermalDepletionPercent,
    thermalRemainingPercent,
    mineralsDepletionPercent,
    stableGroundDepletionPercent,
    stableGroundRemainingPercent: groundStabilityScore,
  };

  const powerGeneratedMWh = Math.max(0, input.powerGeneratedMWh ?? 0);
  const activeHours = Math.max(0, input.elapsedOperatingSeconds ?? 0) / 3600;
  const computedAvgMW = activeHours > 0 ? powerGeneratedMWh / activeHours : 0;
  const avgOutputMW = roundToOneDecimal(Math.max(0, input.avgOutputMW ?? computedAvgMW));
  const peakOutputMW = roundToOneDecimal(Math.max(avgOutputMW, input.peakOutputMW ?? avgOutputMW));
  const exportCapacityMW = Math.max(0, input.exportCapacityMW ?? 0);
  const utilizationPercent =
    exportCapacityMW > 0
      ? roundToOneDecimal(clamp((avgOutputMW / exportCapacityMW) * 100, 0, 100))
      : 0;

  const unsoldTH = Math.max(0, input.unsoldTH);
  const overflowTH = Math.max(0, input.overflowTH ?? 0);
  const roverTripsCompleted = Math.max(0, Math.round(input.roverTripsCompleted ?? 0));

  return {
    totalCosts,
    constructionCost,
    revenue,
    profit,
    profitPercentage,
    roiPercent,
    depletionFraction,
    thermalExtractedTH: roundToOneDecimal(thermalExtractedTH),
    unsoldTH: roundToOneDecimal(unsoldTH),
    overflowTH: roundToOneDecimal(overflowTH),
    roverTripsCompleted,
    unsoldValue: unsoldTH * Math.max(0, input.closingPrice),
    costs: safeCosts,
    depletion,
    discoveredMineralsCount,
    totalMineralsCount,
    groundStabilityScore,
    avgOutputMW,
    peakOutputMW,
    utilizationPercent,
    powerGeneratedMWh: roundToOneDecimal(powerGeneratedMWh),
    wellsDrilled: Math.max(0, input.wellsDrilled ?? 0),
    reservoirsTapped: Math.max(0, input.reservoirsTapped ?? 0),
    ...(loanPrincipal > 0 ? { loanPrincipal, loanInterest } : {}),
    ...(timeBonus > 0 ? { timeBonus } : {}),
    ...(typeof input.remainingTimeSeconds === 'number' &&
    Number.isFinite(input.remainingTimeSeconds) &&
    input.remainingTimeSeconds > 0
      ? { remainingTimeSeconds: Math.round(input.remainingTimeSeconds) }
      : {}),
  };
}

function getOwnedParcels(state: GameState): Parcel[] {
  const ownedIds = new Set<string>(state.ownedParcelIds ?? []);
  if (state.ownedParcelId) {
    ownedIds.add(state.ownedParcelId);
  }
  return state.parcels.filter((p) => ownedIds.has(p.id));
}

function computeDiscoveredMinerals(state: GameState, ownedParcels: Parcel[]): {
  discoveredCount: number;
  totalCount: number;
  depletedPercent: number;
} {
  const allMinerals = ownedParcels.flatMap((p) => p.minerals ?? []);
  const discoveredIds = new Set<string>();

  for (const scan of state.surveys ?? []) {
    for (const mineral of scan.revealedMinerals ?? []) {
      discoveredIds.add(mineral.id);
    }
  }
  for (const scan of state.roverScans ?? []) {
    for (const mineral of scan.mineralsFound ?? []) {
      discoveredIds.add(mineral.id);
    }
  }
  for (const result of state.surveyResults ?? []) {
    for (const mineral of result.minerals ?? []) {
      discoveredIds.add(mineral.id);
    }
  }

  // Also count mineral deposits intersected or closely passed by completed drilled wells
  for (const well of state.wells ?? []) {
    if (well.status === 'planned' || well.status === 'drilling') continue;
    for (const mineral of allMinerals) {
      for (const pt of well.path) {
        if (Math.hypot(pt.x - mineral.position.x, pt.y - mineral.position.y) <= 10) {
          discoveredIds.add(mineral.id);
        }
      }
    }
  }

  const totalCount = allMinerals.length;
  const discoveredCount = discoveredIds.size;

  const avgDepletedAmount =
    totalCount > 0
      ? allMinerals.reduce((sum, m) => sum + (m.depletedAmount ?? 0), 0) / totalCount
      : 0;
  const depletedPercent =
    avgDepletedAmount > 0
      ? clamp(Math.round(avgDepletedAmount), 0, 100)
      : totalCount > 0
        ? Math.round((discoveredCount / totalCount) * 100)
        : 0;

  return { discoveredCount, totalCount, depletedPercent };
}

function computeGroundStabilityScore(state: GameState, ownedParcels: Parcel[]): number {
  const zones = ownedParcels.flatMap(
    (p) => p.surfaceFeatures?.stableZones ?? p.stableGround ?? [],
  );
  const baseStability =
    zones.length > 0
      ? zones.reduce((sum, z) => sum + z.stabilityScore, 0) / zones.length
      : 100;

  const faultMap = new Map<string, FaultObstacle>();
  for (const parcel of ownedParcels) {
    for (const fault of parcel.faults ?? []) {
      faultMap.set(fault.id, fault);
    }
  }

  let penalty = 0;
  for (const well of state.wells ?? []) {
    for (const faultId of well.intersectedFaults ?? []) {
      const fault = faultMap.get(faultId);
      if (!fault) {
        penalty += 8;
      } else if (fault.severity === 'critical') {
        penalty += 22;
      } else if (fault.severity === 'major') {
        penalty += 12;
      } else {
        penalty += 5;
      }
    }
    penalty += (well.intersectedAquifers?.length ?? 0) * 6;
  }

  return clamp(Math.round(baseStability - penalty), 0, 100);
}

function sumLedgerCost(state: GameState, categories: string[]): number {
  const allowed = new Set(categories);
  return (state.ledger ?? [])
    .filter(
      (entry) =>
        entry.category !== 'grant' &&
        entry.kind === 'cost' &&
        allowed.has(entry.category as string),
    )
    .reduce((sum, entry) => sum + Math.max(0, entry.amount), 0);
}

/**
 * Compute an auditable RoundSettlement directly from real GameState metrics.
 */
export function settleGameState(
  state: GameState,
  options?: { includeTimeBonus?: boolean },
): SettlementResult {
  const ownedParcels = getOwnedParcels(state);

  const tappedReservoirIds = new Set<string>();
  for (const well of state.wells ?? []) {
    if (well.status === 'planned' || well.status === 'drilling') continue;
    for (const id of well.tappedReservoirIds ?? []) {
      tappedReservoirIds.add(id);
    }
  }
  for (const id of state.discoveredReservoirIds ?? []) {
    tappedReservoirIds.add(id);
  }

  const tappedReservoirs = ownedParcels
    .flatMap((p) => p.reservoirs)
    .filter((r) => tappedReservoirIds.has(r.id));

  let startingHeat = state.startingHeat;
  let remainingHeat = state.remainingHeat;

  if (tappedReservoirs.length > 0) {
    startingHeat = tappedReservoirs.reduce((sum, r) => sum + r.initialHeat, 0);
    remainingHeat = tappedReservoirs.reduce((sum, r) => sum + r.remainingHeat, 0);
  } else if (state.activeReservoir) {
    startingHeat = state.activeReservoir.initialHeat;
    remainingHeat = state.activeReservoir.remainingHeat;
  }

  const { discoveredCount, totalCount, depletedPercent } = computeDiscoveredMinerals(
    state,
    ownedParcels,
  );
  const stabilityScore = computeGroundStabilityScore(state, ownedParcels);

  const rovers = state.plant?.rovers ?? state.rovers ?? [];
  const roverRevenueTotal = rovers.reduce(
    (sum, rover) => sum + Math.max(0, rover.totalRevenueEarned),
    0,
  );
  const roverTripsCompleted = rovers.reduce(
    (sum, rover) => sum + Math.max(0, rover.tripsCompleted),
    0,
  );
  const inTransitCargoTH = rovers.reduce(
    (sum, rover) => sum + Math.max(0, rover.cargoTH),
    0,
  );

  const revenue = Math.max(
    state.plant?.totalExportRevenue ?? 0,
    state.salesRevenue ?? 0,
    roverRevenueTotal,
  );
  const powerGeneratedMWh = Math.max(
    state.plant?.totalExportedMWh ?? 0,
    state.powerGeneratedMWh ?? 0,
  );
  const elapsedOperatingSeconds = state.elapsedSeconds;
  const activeHours = elapsedOperatingSeconds > 0 ? elapsedOperatingSeconds / 3600 : 0;
  const avgOutputMW = activeHours > 0 ? powerGeneratedMWh / activeHours : 0;
  const peakOutputMW = Math.max(
    avgOutputMW,
    state.plant?.exportRateMW ?? 0,
    state.plant?.heatExchanger?.electricalOutputMW ?? 0,
    state.plantTelemetry?.powerMW ?? 0,
  );

  const drilledWells = (state.wells ?? []).filter((w) => w.status !== 'planned');
  const wellsDrilled =
    drilledWells.length > 0
      ? drilledWells.length
      : state.drillPath && state.drillPath.length >= 2
        ? 1
        : 0;

  const echoScanCostTotal = (state.echoScans ?? []).reduce(
    (sum, scan) => sum + Math.max(0, scan.cost),
    0,
  );
  const ledgerLandTotal = sumLedgerCost(state, ['land']);
  const ledgerSurveyTotal = sumLedgerCost(state, ['survey']);
  const ledgerDrillingTotal = sumLedgerCost(state, ['drilling']);
  const ledgerPipesTotal = sumLedgerCost(state, ['pipes']);
  const ledgerUpgradeTotal = sumLedgerCost(state, ['upgrades', 'upgrade']);
  const ledgerOperatingTotal = sumLedgerCost(state, ['operating']);

  const effectiveCosts: RoundCosts = {
    land: Math.max(state.costs.land, ledgerLandTotal),
    survey: Math.max(state.costs.survey, ledgerSurveyTotal, echoScanCostTotal),
    drilling: Math.max(state.costs.drilling, ledgerDrillingTotal),
    pipes: Math.max(state.costs.pipes, ledgerPipesTotal),
    upgrades: Math.max(state.costs.upgrades, ledgerUpgradeTotal),
    operating: Math.max(state.costs.operating, ledgerOperatingTotal),
  };

  const wellheadBufferTH = Math.max(0, state.plant?.wellheadBufferTH ?? 0);
  const depotTankTH = state.plant?.storageTankTH ?? state.storageTherm ?? 0;
  const unsoldTH = Math.max(0, wellheadBufferTH + depotTankTH + inTransitCargoTH);
  const overflowTH = Math.max(0, state.plant?.overflowTH ?? 0);

  const markets = state.plant?.markets ?? state.markets;
  const bestEnabledMarketPrice = markets
    ? Math.max(
        markets.west.enabled ? markets.west.currentPricePerMWh : 0,
        markets.east.enabled ? markets.east.currentPricePerMWh : 0,
      )
    : 0;
  const closingPrice = Math.max(
    state.plant?.marketPricePerMWh ?? 0,
    state.currentPrice ?? 0,
    bestEnabledMarketPrice,
  );

  const loanPrincipal = Math.max(0, Math.round(state.debtPrincipal ?? 0));
  const loanInterest =
    loanPrincipal > 0 ? Math.round(loanPrincipal * (state.debtInterestRate ?? 0.15)) : 0;

  const includeTimeBonus = options?.includeTimeBonus === true;
  const remainingSec = includeTimeBonus
    ? Math.max(0, state.plant?.roundTimeRemainingSeconds ?? 0)
    : 0;
  const timeBonus = includeTimeBonus ? computeTimeBonusCredits(remainingSec) : 0;

  return settleRound({
    revenue,
    costs: effectiveCosts,
    startingHeat,
    remainingHeat,
    unsoldTH,
    closingPrice,
    mineralsDepletedPercent: depletedPercent,
    discoveredMineralsCount: discoveredCount,
    totalMineralsCount: totalCount,
    stableGroundScore: stabilityScore,
    powerGeneratedMWh,
    avgOutputMW,
    peakOutputMW,
    exportCapacityMW: state.plant?.exportCapacityMW ?? 150,
    elapsedOperatingSeconds,
    wellsDrilled,
    reservoirsTapped: tappedReservoirIds.size,
    overflowTH,
    roverTripsCompleted,
    loanPrincipal,
    loanInterest,
    ...(includeTimeBonus
      ? { timeBonus, remainingTimeSeconds: remainingSec }
      : {}),
  });
}
