import type { GameState, LedgerEntry } from '../game/types';
import {
  DEPOT_UPGRADE_TIERS,
  LAVA_RISE_DURATION_SECONDS,
  ROVER_UPGRADE_TIERS,
  SIMULATION_DEFAULTS,
} from './constants';
import {
  DEFAULT_SURFACE_MAX_Y,
  advanceWellDrilling,
  collectDiamondBonusesForWells,
  computeWellWideFlowMultiplier,
  getConnectedWellComponents,
  getPipeMinReachableHeat,
  isPipeWithinLavaBubble,
  performUndergroundEchoScan,
  propagateConnectedPipeNetwork,
  type DiamondBonusClaim,
} from './drilling';
import {
  calculateElectricityExport,
  cloneDualMarketDefaults,
  evaluateDualMarkets,
  resolveAutoMarketAllocations,
  selectTargetMarketSide,
} from './market';
import { evaluateCirculationNetwork } from './pipes';
import { randomBetween, seededRandom } from './random';
import { deriveReservoirTemperature, produceFromReservoir } from './reservoir';
import { settleGameState } from './settlement';
import type {
  DepotUpgradeTier,
  DispatchPolicy,
  EchoScanRecord,
  MarketExchangeHub,
  MarketExchangeSide,
  Parcel,
  PipeTypeId,
  PlantChainState,
  PlantOperatingState,
  PlantTelemetry,
  Reservoir,
  ResourceDepletion,
  RoverUpgradeTier,
  ScanCarEntity,
  ShiftTelemetrySample,
  TransportRoverDuty,
  TransportRoverEntity,
  TransportRoverRouteRole,
  WellRecord,
  WellheadExitState,
} from './types';

export const MW_PER_TH_PER_SEC = 108;
export const BASE_OPERATING_COST_PER_SECOND = 0.15;
export const RETURN_LOOP_OPERATING_COST_PER_SECOND = 0.05;
export const ROVER_MIN_DISPATCH_LOAD_FRACTION = 0.25;
export const WELLHEAD_LOAD_RATE_TH_PER_SEC = 160;
export const WELLHEAD_FLOOD_BUFFER_SECONDS = SIMULATION_DEFAULTS.wellheadFloodBufferSeconds;
export const WELLHEAD_FLOOD_WARN_RATIO = SIMULATION_DEFAULTS.wellheadFloodWarnRatio;
export const FLOOD_CLEANUP_COST_PER_SECOND = 8;
export const SCAN_CAR_LIVE_DETECTION_SCALE = 0.42;
export const SIM_MAX_SUBSTEP_SECONDS = 0.25;

export interface CreateInitialPlantChainOptions {
  pipeType?: PipeTypeId;
  networkLength?: number;
  storageCapacityTH?: number;
  wellheadCapacityTH?: number;
  wellheadX?: number;
  marketAllocations?: { west: number; east: number };
  exportCapacityMW?: number;
  marketPricePerMWh?: number;
  exchangerEfficiency?: number;
  exchangerUpgradeLevel?: number;
  returnLoopActive?: boolean;
  roundDurationSeconds?: number;
  exportActive?: boolean;
  depotLevel?: number;
  roverCapacityLevel?: number;
  dispatchPolicy?: DispatchPolicy;
  autoFollowBestMarket?: boolean;
  marketSeed?: number;
  depotX?: number;
}

const NO_DEPOT_TIER: DepotUpgradeTier = {
  level: 0,
  name: 'No Depot',
  storageCapacityTH: 0,
  upgradeCost: 0,
  description: 'Build a Thermal Depot to buffer lava on the surface',
};

export function getDepotUpgradeTier(level: number): DepotUpgradeTier {
  if (!Number.isFinite(level) || level <= 0) {
    return NO_DEPOT_TIER;
  }
  const clamped = Math.max(
    1,
    Math.min(DEPOT_UPGRADE_TIERS.length, Math.floor(level)),
  );
  return DEPOT_UPGRADE_TIERS[clamped - 1];
}

export function getRoverUpgradeTier(level: number): RoverUpgradeTier {
  const clamped = Math.max(
    1,
    Math.min(ROVER_UPGRADE_TIERS.length, Math.floor(Number.isFinite(level) ? level : 1)),
  );
  return ROVER_UPGRADE_TIERS[clamped - 1];
}

function normalizeMarketAllocations(allocations?: {
  west?: number;
  east?: number;
}): { west: number; east: number } {
  const west = Math.max(
    0,
    Math.floor(Number.isFinite(allocations?.west) ? (allocations?.west as number) : 0),
  );
  const east = Math.max(
    0,
    Math.floor(Number.isFinite(allocations?.east) ? (allocations?.east as number) : 0),
  );
  return { west, east };
}

/**
 * Assigns duties to fleet vehicles from market wheel allocations:
 * first `west` rovers get `'west'`, next `east` rovers get `'east'`,
 * and all remaining rovers fall back to `'depot'`.
 */
export function reconcileRoverDuties(
  rovers: TransportRoverEntity[],
  marketAllocations: { west: number; east: number },
): TransportRoverEntity[] {
  const { west, east } = normalizeMarketAllocations(marketAllocations);
  let changed = false;

  const next = rovers.map((rover, index) => {
    const duty: TransportRoverDuty =
      index < west ? 'west' : index < west + east ? 'east' : 'depot';
    const nextTargetSide: MarketExchangeSide =
      duty !== 'depot' && rover.state !== 'outbound' ? duty : rover.targetSide;

    if (rover.duty === duty && rover.targetSide === nextTargetSide) {
      return rover;
    }
    changed = true;
    return {
      ...rover,
      duty,
      targetSide: nextTargetSide,
    };
  });

  return changed ? next : rovers;
}

/**
 * Resolves the surface Drill Exit Hole X coordinate from the primary active well's `path[0].x`,
 * falling back to `fallbackX` or `SIMULATION_DEFAULTS.wellHeadStartPoint.x`.
 */
export function resolveWellheadX(wells: WellRecord[], fallbackX?: number): number {
  const surfaceActiveWell =
    wells.find((w) => w.status === 'active' && !w.parentWellId && w.path.length > 0) ??
    wells.find((w) => w.status === 'active' && w.path.length > 0);
  if (surfaceActiveWell) {
    return surfaceActiveWell.path[0].x;
  }
  return Number.isFinite(fallbackX)
    ? (fallbackX as number)
    : SIMULATION_DEFAULTS.wellHeadStartPoint.x;
}

/**
 * Walks any `parentWellId` chain up to the surface entry hole X coordinate for a well.
 */
export function resolveWellRootSurfaceX(well: WellRecord, allWells: WellRecord[]): number {
  const byId = new Map<string, WellRecord>();
  for (const w of allWells) {
    byId.set(w.id, w);
  }
  const visited = new Set<string>([well.id]);
  let current = well;
  while (current.parentWellId && !visited.has(current.parentWellId)) {
    const parent = byId.get(current.parentWellId);
    if (!parent) break;
    visited.add(parent.id);
    current = parent;
  }
  const rawX = current.path[0]?.x ?? SIMULATION_DEFAULTS.wellHeadStartPoint.x;
  return Math.round(Math.max(4, Math.min(96, rawX)) * 10) / 10;
}

export function createTransportRover(
  id: string,
  name: string,
  depotX: number = SIMULATION_DEFAULTS.depotX,
  roverCapacityLevel = 1,
  markets?: { west: MarketExchangeHub; east: MarketExchangeHub },
  duty: TransportRoverDuty = 'depot',
): TransportRoverEntity {
  const tier = getRoverUpgradeTier(roverCapacityLevel);
  const activeMarkets = markets ?? cloneDualMarketDefaults();
  return {
    id,
    name,
    x: depotX,
    targetSide:
      duty === 'west' || duty === 'east'
        ? duty
        : selectTargetMarketSide(activeMarkets, 'auto'),
    duty,
    state: 'idle',
    cargoTH: 0,
    capacityTH: tier.capacityTH,
    speedUnitsPerSec: tier.speedUnitsPerSec,
    tripsCompleted: 0,
    totalRevenueEarned: 0,
  };
}

export function createInitialPlantChainState(
  options?: CreateInitialPlantChainOptions,
): PlantChainState {
  const roundDuration = options?.roundDurationSeconds ?? SIMULATION_DEFAULTS.roundDurationSeconds;
  const returnActive = options?.returnLoopActive ?? true;
  const pipeType = options?.pipeType ?? 'basic';
  const networkLength = options?.networkLength ?? 0;
  const hasExplicitStorage =
    typeof options?.storageCapacityTH === 'number' && options.storageCapacityTH > 0;
  const depotLevel = options?.depotLevel ?? (hasExplicitStorage ? 1 : 0);
  const roverCapacityLevel = options?.roverCapacityLevel ?? 1;
  const dispatchPolicy: DispatchPolicy = options?.dispatchPolicy ?? 'auto';
  const depotX = options?.depotX ?? SIMULATION_DEFAULTS.depotX;
  const wellheadX = options?.wellheadX ?? SIMULATION_DEFAULTS.wellHeadStartPoint.x;
  const wellheadCapacityTH =
    options?.wellheadCapacityTH ?? SIMULATION_DEFAULTS.wellheadCapacityTH;
  const marketAllocations = normalizeMarketAllocations(options?.marketAllocations);
  const markets = cloneDualMarketDefaults(options?.marketSeed);
  const initialRoverX = depotLevel > 0 ? depotX : wellheadX;
  const initialRover = createTransportRover(
    'rover-1',
    'Hauler-1',
    initialRoverX,
    roverCapacityLevel,
    markets,
    'depot',
  );
  const rovers = reconcileRoverDuties([initialRover], marketAllocations);
  const storageCapacityTH =
    options?.storageCapacityTH ??
    (depotLevel <= 0 ? 0 : getDepotUpgradeTier(depotLevel).storageCapacityTH);
  const defaultTopPrice = Math.max(
    markets.west.currentPricePerMWh,
    markets.east.currentPricePerMWh,
  );

  return {
    wellFlow: 0,
    hotPipe: {
      type: pipeType,
      length: networkLength,
      flow: 0,
      inletTempC: 0,
      outletTempC: 0,
      heatLoss: 0,
      pressureDropBar: 0,
    },
    heatExchanger: {
      efficiency: options?.exchangerEfficiency ?? SIMULATION_DEFAULTS.exchangerBaseEfficiency,
      thermalInputTH: 0,
      electricalOutputMW: 0,
      steamOutputRatio: 0,
      upgradeLevel: options?.exchangerUpgradeLevel ?? 0,
    },
    storageTankTH: 0,
    storageCapacityTH,
    exportCapacityMW: options?.exportCapacityMW ?? SIMULATION_DEFAULTS.exportCapacityMW,
    exportRateMW: 0,
    exportActive: options?.exportActive ?? true,
    marketPricePerMWh: options?.marketPricePerMWh ?? defaultTopPrice,
    totalExportedMWh: 0,
    totalExportRevenue: 0,
    returnFluidLoop: {
      active: returnActive,
      flow: 0,
      returnTempC: 25,
      pressureBar: 0,
      reinjectionEfficiency: returnActive ? 1 : 0,
    },
    operatingState: 'idle',
    roundTimeRemainingSeconds: roundDuration,
    roundDurationSeconds: roundDuration,
    depotLevel,
    roverCapacityLevel,
    dispatchPolicy,
    autoFollowBestMarket: Boolean(options?.autoFollowBestMarket),
    markets,
    rovers,
    scanCars: [],
    depotX,
    rigX: SIMULATION_DEFAULTS.wellHeadStartPoint.x,
    wellheadBufferTH: 0,
    wellheadCapacityTH,
    wellheadX,
    wellheads: [
      {
        id: `hole-${Math.round(wellheadX * 10)}`,
        x: wellheadX,
        bufferTH: 0,
        capacityTH: wellheadCapacityTH,
        floodTimerSec: 0,
        floodMaxSec: WELLHEAD_FLOOD_BUFFER_SECONDS,
        isLavaFlooding: false,
      },
    ],
    marketAllocations,
    overflowTH: 0,
    wellheadFloodTimerSec: 0,
    wellheadFloodMaxSec: WELLHEAD_FLOOD_BUFFER_SECONDS,
    isLavaFlooding: false,
    floodPenaltyTotal: 0,
  };
}

export function isDepletionStopCondition(state: GameState): boolean {
  return state.plant?.operatingState === 'depleted';
}

export function isRoundEnded(state: GameState): boolean {
  return (
    state.plant?.operatingState === 'completed' ||
    (state.plant?.roundTimeRemainingSeconds ?? 0) <= 0
  );
}

interface TappedReservoirRef {
  parcelIndex: number;
  reservoirIndex: number;
  reservoir: Reservoir;
  requestedFlow: number;
  minReachableHeat: number;
  maxExtractionMultiplier?: number;
}

function collectTappedReservoirs(state: GameState, wells: WellRecord[]): {
  refs: TappedReservoirRef[];
  activeWellCount: number;
  submergedWellIds: Set<string>;
  hasUnsubmergedTappedHeat: boolean;
} {
  const ownedIds = new Set<string>(state.ownedParcelIds ?? []);
  if (state.ownedParcelId) {
    ownedIds.add(state.ownedParcelId);
  }

  const ownedReservoirById = new Map<string, Reservoir>();
  state.parcels.forEach((parcel) => {
    if (ownedIds.size > 0 && !ownedIds.has(parcel.id)) return;
    for (const reservoir of parcel.reservoirs) {
      const latest =
        state.activeReservoir && state.activeReservoir.id === reservoir.id
          ? state.activeReservoir
          : reservoir;
      ownedReservoirById.set(reservoir.id, latest);
    }
  });

  const allTappedReservoirIds = new Set<string>();
  const flowByReservoirId = new Map<string, number>();
  const maxWideBoostByResId = new Map<string, number>();
  const minReachableHeatByReservoirId = new Map<string, number>();
  const submergedWellIds = new Set<string>();

  for (const well of wells) {
    if (well.status === 'active' && (well.lavaFillProgress01 ?? 1) >= 1) {
      const tapped = well.tappedReservoirIds ?? [];
      for (const resId of tapped) {
        if (ownedReservoirById.has(resId)) {
          allTappedReservoirIds.add(resId);
        }
      }

      const submergedResIds = tapped.filter((resId) => {
        const res = ownedReservoirById.get(resId);
        return res ? isPipeWithinLavaBubble(well.path, res) : false;
      });

      if (submergedResIds.length > 0) {
        submergedWellIds.add(well.id);
        const wideBoost = computeWellWideFlowMultiplier(well);
        const perReservoirFlow =
          well.flowContribution > 0 ? well.flowContribution / submergedResIds.length : Infinity;
        for (const resId of submergedResIds) {
          flowByReservoirId.set(resId, (flowByReservoirId.get(resId) ?? 0) + perReservoirFlow);
          const prevBoost = maxWideBoostByResId.get(resId) ?? 1;
          maxWideBoostByResId.set(resId, Math.max(prevBoost, wideBoost));
          const res = ownedReservoirById.get(resId)!;
          const pipeMinHeat = getPipeMinReachableHeat(well.path, res);
          const prevMin = minReachableHeatByReservoirId.get(resId);
          minReachableHeatByReservoirId.set(
            resId,
            prevMin === undefined ? pipeMinHeat : Math.min(prevMin, pipeMinHeat),
          );
        }
      }
    }
  }

  let activeWellCount = submergedWellIds.size;

  // Fallback for legacy single-well state without WellRecord entries
  if (allTappedReservoirIds.size === 0 && wells.length === 0) {
    const fallbackIds = new Set<string>(state.discoveredReservoirIds ?? []);
    if (state.activeReservoir) {
      fallbackIds.add(state.activeReservoir.id);
    }
    if (fallbackIds.size > 0) {
      activeWellCount = 1;
      for (const id of fallbackIds) {
        allTappedReservoirIds.add(id);
        flowByReservoirId.set(id, Infinity);
        minReachableHeatByReservoirId.set(id, 0);
      }
    }
  }

  const refs: TappedReservoirRef[] = [];
  state.parcels.forEach((parcel, parcelIndex) => {
    if (ownedIds.size > 0 && !ownedIds.has(parcel.id)) return;
    parcel.reservoirs.forEach((reservoir, reservoirIndex) => {
      if (allTappedReservoirIds.has(reservoir.id)) {
        const latestReservoir =
          state.activeReservoir && state.activeReservoir.id === reservoir.id
            ? state.activeReservoir
            : reservoir;
        const maxWideBoost = maxWideBoostByResId.get(reservoir.id) ?? 1;
        const maxAllowedFlow = latestReservoir.flowPotential * maxWideBoost;
        const rawRequested = flowByReservoirId.get(reservoir.id);
        const requestedFlow =
          rawRequested === undefined
            ? 0
            : Math.max(
                0,
                Math.min(
                  Number.isFinite(rawRequested) ? rawRequested : maxAllowedFlow,
                  maxAllowedFlow,
                ),
              );
        const minReachableHeat =
          minReachableHeatByReservoirId.get(reservoir.id) ?? latestReservoir.remainingHeat;
        refs.push({
          parcelIndex,
          reservoirIndex,
          reservoir: latestReservoir,
          requestedFlow,
          minReachableHeat,
          maxExtractionMultiplier: maxWideBoost,
        });
      }
    });
  });

  // Fallback if activeReservoir is detached from parcels in legacy fixtures
  if (refs.length === 0 && wells.length === 0 && state.activeReservoir) {
    refs.push({
      parcelIndex: -1,
      reservoirIndex: -1,
      reservoir: state.activeReservoir,
      requestedFlow: state.activeReservoir.flowPotential,
      minReachableHeat: 0,
    });
  }

  const hasUnsubmergedTappedHeat =
    wells.length > 0 &&
    submergedWellIds.size === 0 &&
    refs.some((ref) => ref.reservoir.remainingHeat > 0);

  return { refs, activeWellCount, submergedWellIds, hasUnsubmergedTappedHeat };
}

/**
 * Derive the effective hot-pipe capacity multiplier across all submerged active wells.
 * Strictly returns `1` when all active wells are unwidened (`wideFlowMultiplier === 1`).
 */
function computeEffectiveWidePipeCapacityMultiplier(
  wells: WellRecord[],
  submergedWellIds: Set<string>,
): number {
  if (submergedWellIds.size === 0) return 1;
  const submergedWells = wells.filter((w) => submergedWellIds.has(w.id));
  if (submergedWells.length === 0) return 1;

  const multipliers = submergedWells.map((w) =>
    w.wideSpans && w.wideSpans.length > 0
      ? computeWellWideFlowMultiplier(w)
      : Math.max(1, w.wideFlowMultiplier ?? 1),
  );
  if (multipliers.every((m) => m <= 1 + 1e-9)) {
    return 1;
  }
  if (submergedWells.length === 1) {
    return multipliers[0];
  }

  let totalBaseFlow = 0;
  let totalBoostedFlow = 0;
  let maxMult = 1;
  for (let i = 0; i < submergedWells.length; i++) {
    const mult = multipliers[i];
    maxMult = Math.max(maxMult, mult);
    const flow = Math.max(0, submergedWells[i].flowContribution ?? 0);
    if (flow > 0) {
      totalBoostedFlow += flow;
      totalBaseFlow += flow / Math.max(1, mult);
    }
  }
  if (totalBaseFlow > 0) {
    return Math.max(1, Math.round((totalBoostedFlow / totalBaseFlow) * 1000) / 1000);
  }
  return maxMult;
}

function findParcelForWell(state: GameState, well: WellRecord): Parcel | undefined {
  return (
    state.parcels.find((p) => p.id === well.parcelId) ??
    state.parcels.find((p) => p.id === state.ownedParcelId) ??
    state.parcels[0]
  );
}

function findPrimaryOwnedParcel(state: GameState): Parcel | undefined {
  return (
    state.parcels.find((p) => p.id === state.ownedParcelId) ??
    state.parcels.find((p) => p.id === state.selectedParcelId) ??
    state.parcels[0]
  );
}

function stepLiveDrillingWells(
  state: GameState,
  wells: WellRecord[],
  dt: number,
): {
  wells: WellRecord[];
  discoveredReservoirIds: string[];
  newlyActivatedReservoir?: Reservoir;
} {
  const drillSpeedLevel = state.drillSpeedLevel ?? 1;
  const perm = state.permanentUpgrades;
  const discoveredSet = new Set<string>(state.discoveredReservoirIds ?? []);
  let newlyActivatedReservoir: Reservoir | undefined;
  let changed = false;
  let completedAny = false;

  const nextWells = wells.map((well) => {
    let workingWell = well;
    if (workingWell.status === 'active' && (workingWell.lavaFillProgress01 ?? 1) < 1) {
      changed = true;
      const cur = workingWell.lavaFillProgress01 ?? 0;
      const nextFill = Math.min(1, cur + dt / LAVA_RISE_DURATION_SECONDS);
      workingWell = {
        ...workingWell,
        lavaFillProgress01: nextFill,
      };
    }

    if (workingWell.activeReam) {
      const parcel = findParcelForWell(state, workingWell);
      if (parcel) {
        changed = true;
        const updated = advanceWellDrilling(workingWell, parcel, dt, drillSpeedLevel, {
          plasmaCutterHead: perm?.plasmaCutterHead,
          stasisAquiferSeal: perm?.stasisAquiferSeal,
        });
        if (!updated.activeReam) {
          completedAny = true;
        }
        workingWell = updated;
      }
    }

    if (workingWell.status !== 'drilling') return workingWell;
    const parcel = findParcelForWell(state, workingWell);
    if (!parcel) return workingWell;
    changed = true;
    const updated = advanceWellDrilling(workingWell, parcel, dt, drillSpeedLevel, {
      plasmaCutterHead: perm?.plasmaCutterHead,
      stasisAquiferSeal: perm?.stasisAquiferSeal,
    });
    if (updated.status !== 'drilling') {
      completedAny = true;
      for (const resId of updated.tappedReservoirIds ?? []) {
        discoveredSet.add(resId);
        if (!newlyActivatedReservoir) {
          newlyActivatedReservoir = parcel.reservoirs.find((r) => r.id === resId);
        }
      }
      if (updated.status === 'active' && updated.lavaFillProgress01 === undefined) {
        return {
          ...updated,
          lavaFillProgress01: 0,
        };
      }
    }
    return updated;
  });

  const finalWells = completedAny
    ? propagateConnectedPipeNetwork(nextWells)
    : changed
      ? nextWells
      : wells;

  return {
    wells: finalWells,
    discoveredReservoirIds: Array.from(discoveredSet),
    newlyActivatedReservoir,
  };
}

const VALID_SCAN_CAR_STATES = new Set(['driving', 'scanning', 'idle']);

/**
 * Normalizes a ScanCarEntity so corrupted, partial, or legacy saved values
 * can never introduce NaN coordinates or invalid directions that hide the SVG car.
 */
export function sanitizeScanCarEntity(
  car: Partial<ScanCarEntity> | null | undefined,
  index: number,
  fallbackX: number = SIMULATION_DEFAULTS.depotX,
): ScanCarEntity {
  const safeFallbackX = Math.max(4, Math.min(96, Number.isFinite(fallbackX) ? fallbackX : 50));
  const rawX = typeof car?.x === 'number' && Number.isFinite(car.x) ? car.x : safeFallbackX;
  const x = Math.round(Math.max(4, Math.min(96, rawX)) * 100) / 100;
  const rawTargetX =
    typeof car?.targetX === 'number' && Number.isFinite(car.targetX) ? car.targetX : x;
  const targetX = Math.round(Math.max(4, Math.min(96, rawTargetX)) * 100) / 100;
  const state =
    typeof car?.state === 'string' && VALID_SCAN_CAR_STATES.has(car.state)
      ? (car.state as ScanCarEntity['state'])
      : car?.state === ('patrolling' as string)
        ? 'idle'
        : 'idle';
  const patrolDir: 1 | -1 = car?.patrolDir === -1 ? -1 : 1;
  const scanCooldownSec =
    typeof car?.scanCooldownSec === 'number' && Number.isFinite(car.scanCooldownSec)
      ? Math.max(0, car.scanCooldownSec)
      : 0;
  const pulseProgress =
    typeof car?.pulseProgress === 'number' && Number.isFinite(car.pulseProgress)
      ? Math.max(0, Math.min(1, car.pulseProgress))
      : 0;
  const totalScansDone =
    typeof car?.totalScansDone === 'number' && Number.isFinite(car.totalScansDone)
      ? Math.max(0, Math.floor(car.totalScansDone))
      : 0;

  const dropOffX =
    typeof car?.dropOffX === 'number' && Number.isFinite(car.dropOffX)
      ? Math.round(Math.max(4, Math.min(96, car.dropOffX)) * 10) / 10
      : undefined;
  const pendingScanTargets = Array.isArray(car?.pendingScanTargets)
    ? car.pendingScanTargets
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
        .map((v) => Math.round(Math.max(6, Math.min(94, v)) * 10) / 10)
    : undefined;

  return {
    id:
      typeof car?.id === 'string' && car.id.trim().length > 0
        ? car.id
        : `scan-car-${index + 1}`,
    x,
    targetX,
    state,
    patrolDir,
    scanCooldownSec,
    pulseProgress,
    totalScansDone,
    ...(dropOffX !== undefined ? { dropOffX } : {}),
    ...(pendingScanTargets !== undefined ? { pendingScanTargets } : {}),
  };
}

/**
 * Builds 4 to 6 distinct random surface scan locations clustered around a drop-off X coordinate
 * (clamped to `[6, 94]`) so a dispatched Scan Car roams and runs multiple sweeps around the area.
 */
export function buildDropOffScanTargets(dropOffX: number, seed = 42): number[] {
  const anchor = Math.max(6, Math.min(94, Number.isFinite(dropOffX) ? dropOffX : 50));
  const minScans = SIMULATION_DEFAULTS.scanCarDropOffMinScans;
  const maxScans = SIMULATION_DEFAULTS.scanCarDropOffMaxScans;
  const spread = SIMULATION_DEFAULTS.scanCarDropOffSpreadX;
  const rng = seededRandom((seed ^ Math.round(anchor * 257) ^ 0x6c8e9cf5) >>> 0);
  const count = minScans + Math.floor(rng() * (maxScans - minScans + 1));

  const lo = Math.max(6, anchor - spread);
  const hi = Math.min(94, anchor + spread);
  const targets: number[] = [];

  for (let i = 0; i < count; i += 1) {
    let candidate = anchor;
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const raw =
        i === 0
          ? Math.max(lo, Math.min(hi, anchor + randomBetween(rng, -5, 5)))
          : randomBetween(rng, lo, hi);
      const rounded = Math.round(Math.max(6, Math.min(94, raw)) * 10) / 10;
      const prev = targets[targets.length - 1];
      const farEnoughFromPrev = prev === undefined || Math.abs(rounded - prev) >= 6;
      const distinctFromAll = targets.every((t) => Math.abs(rounded - t) >= 3.5);
      candidate = rounded;
      if (farEnoughFromPrev && distinctFromAll) {
        break;
      }
    }
    targets.push(candidate);
  }

  return targets;
}

export function sanitizeScanCarEntities(
  cars: unknown,
  fallbackX: number = SIMULATION_DEFAULTS.depotX,
): ScanCarEntity[] {
  if (!Array.isArray(cars) || cars.length === 0) {
    return [];
  }
  return cars.map((car, index) =>
    sanitizeScanCarEntity(car as Partial<ScanCarEntity>, index, fallbackX),
  );
}

function stepScanCarEntities(
  scanCars: ScanCarEntity[],
  parcel: Parcel | undefined,
  dt: number,
  seed: number,
  elapsedAfter: number,
  existingEchoScans: EchoScanRecord[],
  echoRadiusMultiplier = 1,
): { scanCars: ScanCarEntity[]; echoScans: EchoScanRecord[] } {
  if (scanCars.length === 0) {
    return { scanCars, echoScans: existingEchoScans };
  }

  const speed = SIMULATION_DEFAULTS.scanCarSpeedUnitsPerSec;
  const pulseDuration = Math.max(0.1, SIMULATION_DEFAULTS.scanCarPulseDurationSec);
  const addedScans: EchoScanRecord[] = [];

  const nextScanCars: ScanCarEntity[] = [];

  for (let idx = 0; idx < scanCars.length; idx += 1) {
    const car = sanitizeScanCarEntity(scanCars[idx], idx);
    if (car.state === 'idle') {
      continue;
    }

    if (car.state === 'driving') {
      const clampedTarget = Math.max(4, Math.min(96, car.targetX));
      const dist = Math.abs(clampedTarget - car.x);
      const step = speed * dt;
      const dir: 1 | -1 = clampedTarget >= car.x ? 1 : -1;

      if (step >= dist) {
        nextScanCars.push({
          ...car,
          x: clampedTarget,
          targetX: clampedTarget,
          patrolDir: dir,
          state: 'scanning' as const,
          pulseProgress: 0,
          scanCooldownSec: 0,
        });
      } else {
        nextScanCars.push({
          ...car,
          x: Math.round((car.x + dir * step) * 100) / 100,
          targetX: clampedTarget,
          patrolDir: dir,
        });
      }
      continue;
    }

    if (car.state === 'scanning') {
      const nextPulse = Math.min(1, car.pulseProgress + dt / pulseDuration);
      if (nextPulse < 1) {
        nextScanCars.push({
          ...car,
          pulseProgress: nextPulse,
        });
        continue;
      }

      if (parcel) {
        const scanSeed = seed + (car.totalScansDone + 1) * 97 + Math.round(car.x * 13);
        const scan = performUndergroundEchoScan(
          parcel,
          car.x,
          0,
          scanSeed,
          Math.round(elapsedAfter * 1000),
          [...existingEchoScans, ...addedScans],
          {
            radiusX:
              SIMULATION_DEFAULTS.scanCarEchoRadiusX *
              (Number.isFinite(echoRadiusMultiplier) && echoRadiusMultiplier > 0
                ? echoRadiusMultiplier
                : 1),
            detectionScale: SCAN_CAR_LIVE_DETECTION_SCALE,
          },
        );
        addedScans.push(scan);
      }

      const queue = car.pendingScanTargets ?? [];
      if (queue.length > 0) {
        const [nextTargetX, ...restTargets] = queue;
        const clampedNext = Math.max(6, Math.min(94, nextTargetX));
        nextScanCars.push({
          ...car,
          targetX: clampedNext,
          patrolDir: clampedNext >= car.x ? (1 as const) : (-1 as const),
          state: 'driving' as const,
          pulseProgress: 0,
          scanCooldownSec: 0,
          pendingScanTargets: restTargets,
          totalScansDone: car.totalScansDone + 1,
        });
        continue;
      }

      // Drop-off scan sweeps finished: consumable Scan Car disappears cleanly from surface
    }
  }

  return {
    scanCars: nextScanCars,
    echoScans: addedScans.length > 0 ? [...existingEchoScans, ...addedScans] : existingEchoScans,
  };
}

interface WorkingWellhead extends WellheadExitState {
  inflowTH: number;
  overflowTH: number;
}

/** Return whether a working wellhead is actively receiving lava inflow. */
function isHoleProducing(
  holeCount: number,
  hole: WorkingWellhead,
  hasActiveSupply: boolean,
): boolean {
  return holeCount === 1 ? hasActiveSupply || hole.inflowTH > 0 : hole.inflowTH > 0;
}

interface RoverStepResult {
  rovers: TransportRoverEntity[];
  wellheadBufferTH: number;
  wellheads: WorkingWellhead[];
  loadedTHByHoleId: Map<string, number>;
  activelyServedHoleIds: Set<string>;
  storageTankTH: number;
  exportedMWh: number;
  revenue: number;
  deliveredTH: number;
  outboundConvoyMW: number;
}

interface RoverMovementStep {
  x: number;
  arrived: boolean;
  leftoverDist: number;
}

function moveRoverToward(currentX: number, targetX: number, maxDist: number): RoverMovementStep {
  const dist = Math.abs(targetX - currentX);
  if (maxDist >= dist - 1e-9) {
    return {
      x: targetX,
      arrived: true,
      leftoverDist: Math.max(0, maxDist - dist),
    };
  }
  const dir = targetX >= currentX ? 1 : -1;
  return {
    x: Math.round((currentX + dir * maxDist) * 100) / 100,
    arrived: false,
    leftoverDist: 0,
  };
}

function stepTransportRovers(
  rovers: TransportRoverEntity[],
  params: {
    dt: number;
    wellheadX: number;
    depotX: number;
    wellheadBufferTH: number;
    wellheadCapacityTH: number;
    wellheads?: WorkingWellhead[];
    storageTankTH: number;
    storageCapacityTH: number;
    roverCapacityLevel: number;
    hasActiveSupply: boolean;
    marketAllocations: { west: number; east: number };
    markets: { west: MarketExchangeHub; east: MarketExchangeHub };
    revenueMultiplier?: number;
  },
): RoverStepResult {
  const tier = getRoverUpgradeTier(params.roverCapacityLevel);
  const reconciled = reconcileRoverDuties(rovers, params.marketAllocations);
  const holes: WorkingWellhead[] =
    params.wellheads && params.wellheads.length > 0
      ? params.wellheads.map((h) => ({ ...h, bufferTH: Math.max(0, h.bufferTH) }))
      : [
          {
            id: `hole-${Math.round(params.wellheadX * 10)}`,
            x: params.wellheadX,
            bufferTH: Math.max(0, params.wellheadBufferTH),
            capacityTH: Math.max(1, params.wellheadCapacityTH),
            inflowTH: params.hasActiveSupply ? 1 : 0,
            overflowTH: 0,
            floodTimerSec: 0,
            floodMaxSec: WELLHEAD_FLOOD_BUFFER_SECONDS,
            isLavaFlooding: false,
          },
        ];

  let tankTH = Math.max(0, params.storageTankTH);
  const storageCapacityTH = Math.max(0, params.storageCapacityTH);
  let exportedMWh = 0;
  let revenue = 0;
  let deliveredTH = 0;
  let outboundConvoyMW = 0;

  const maxLoadThisStep = Math.max(1e-6, WELLHEAD_LOAD_RATE_TH_PER_SEC * Math.max(0, params.dt));
  const loadedTHByHoleId = new Map<string, number>();
  const activelyServedHoleIds = new Set<string>();
  const spoutClaimedByHoleId = new Set<string>();
  const preClaimedSpoutRoverByHoleId = new Map<string, string>();

  // Pre-claim single-bay spout per drilling hole for partially loaded idle vehicles that can actually load
  const initialDepotSpace = Math.max(0, storageCapacityTH - tankTH);
  const initialHolesDryAndInactive =
    holes.reduce((s, h) => s + Math.max(0, h.bufferTH), 0) <= 1e-6 &&
    !holes.some((h) => h.inflowTH > 0 || h.overflowTH > 0);
  for (const hole of holes) {
    let preClaim: TransportRoverEntity | undefined;
    for (const r of reconciled) {
      if ((r.duty ?? 'depot') === 'depot') {
        if (initialDepotSpace <= 1e-6) continue;
        const effectiveCap = Math.max(r.capacityTH, tier.capacityTH);
        if (
          r.cargoTH >= Math.min(effectiveCap, initialDepotSpace) - 1e-6 ||
          (r.cargoTH > 0 && initialHolesDryAndInactive)
        ) {
          continue;
        }
      }
      if (
        Math.abs(r.x - hole.x) <= 0.05 &&
        r.state === 'idle' &&
        r.cargoTH > 0 &&
        r.cargoTH < Math.max(r.capacityTH, tier.capacityTH) - 1e-6
      ) {
        if (!preClaim || r.cargoTH > preClaim.cargoTH) {
          preClaim = r;
        }
      }
    }
    if (preClaim) {
      preClaimedSpoutRoverByHoleId.set(hole.id, preClaim.id);
    }
  }

  const canClaimSpoutAtHole = (holeId: string, roverId: string): boolean => {
    const preOwner = preClaimedSpoutRoverByHoleId.get(holeId);
    if (preOwner && preOwner !== roverId) return false;
    if (spoutClaimedByHoleId.has(holeId)) return false;
    spoutClaimedByHoleId.add(holeId);
    preClaimedSpoutRoverByHoleId.set(holeId, roverId);
    return true;
  };

  const sumWellheadTH = (): number => holes.reduce((s, h) => s + Math.max(0, h.bufferTH), 0);
  const anyHoleHasInflow = (): boolean => holes.some((h) => h.inflowTH > 0 || h.overflowTH > 0);
  const findHoleAtX = (x: number, tol = 0.05): WorkingWellhead | undefined =>
    holes.find((h) => Math.abs(h.x - x) <= tol);

  interface FleetAssignment {
    routeRole: TransportRoverRouteRole;
    assignedHole?: WorkingWellhead;
  }

  const assignTransporterFleet = (): {
    byRoverId: Map<string, FleetAssignment>;
    assignedCountByHoleId: Map<string, number>;
    activeHoles: WorkingWellhead[];
  } => {
    const rawActiveHoles = holes.filter(
      (h) =>
        h.inflowTH > 0 ||
        h.overflowTH > 0 ||
        h.bufferTH > 1e-6 ||
        h.isLavaFlooding ||
        h.floodTimerSec > 0,
    );
    const activeHoles = (rawActiveHoles.length > 0 ? rawActiveHoles : holes)
      .slice()
      .sort((a, b) => a.x - b.x || a.id.localeCompare(b.id));

    const assignedCountByHoleId = new Map<string, number>();
    for (const h of activeHoles) {
      assignedCountByHoleId.set(h.id, 0);
    }

    const byRoverId = new Map<string, FleetAssignment>();
    const depotSpace = Math.max(0, storageCapacityTH - tankTH);
    const matchesCoord = (coord: number | undefined, hole: WorkingWellhead): boolean =>
      coord !== undefined && Math.abs(coord - hole.x) <= 0.15;

    const depotRovers: TransportRoverEntity[] = [];
    const marketRovers: TransportRoverEntity[] = [];
    for (const r of reconciled) {
      if (r.duty === 'west' || r.duty === 'east') {
        marketRovers.push(r);
      } else {
        depotRovers.push(r);
      }
    }

    // 1. Depot-duty rovers always operate Hole -> Depot, spread round-robin across active holes
    for (const r of depotRovers) {
      let bestHole = activeHoles[0];
      let bestScore = -Infinity;
      for (const h of activeHoles) {
        const count = assignedCountByHoleId.get(h.id) ?? 0;
        const urgency = h.isLavaFlooding ? 1_000 : h.floodTimerSec * 25;
        const sticky = matchesCoord(r.assignedWellheadX ?? r.targetWellheadX, h) ? 12 : 0;
        const fill = Math.min(40, h.bufferTH * 0.4);
        const distPenalty = Math.abs(h.x - r.x) * 0.05;
        const score = -count * 2_000 + urgency + sticky + fill - distPenalty;
        if (score > bestScore) {
          bestScore = score;
          bestHole = h;
        }
      }
      byRoverId.set(r.id, { routeRole: 'hole_to_depot', assignedHole: bestHole });
      if (depotSpace > 1e-6) {
        assignedCountByHoleId.set(bestHole.id, (assignedCountByHoleId.get(bestHole.id) ?? 0) + 1);
      }
    }

    // 2. Market-duty rovers: cover every uncovered active hole FIRST (Hole -> Market)
    const remainingMarket = [...marketRovers];
    const uncoveredHoles = activeHoles
      .filter((h) => (assignedCountByHoleId.get(h.id) ?? 0) === 0)
      .sort((a, b) => {
        if (Boolean(a.isLavaFlooding) !== Boolean(b.isLavaFlooding)) {
          return a.isLavaFlooding ? -1 : 1;
        }
        if (Math.abs(b.floodTimerSec - a.floodTimerSec) > 0.25) {
          return b.floodTimerSec - a.floodTimerSec;
        }
        if (Math.abs(b.bufferTH - a.bufferTH) > 0.5) {
          return b.bufferTH - a.bufferTH;
        }
        return a.x - b.x;
      });

    for (const hole of uncoveredHoles) {
      if (remainingMarket.length === 0) break;
      let bestIdx = 0;
      let bestScore = -Infinity;
      for (let i = 0; i < remainingMarket.length; i += 1) {
        const r = remainingMarket[i];
        const sticky =
          r.routeRole !== 'depot_to_market' &&
          matchesCoord(r.assignedWellheadX ?? r.targetWellheadX, hole)
            ? 2_000
            : 0;
        const availability = r.state !== 'outbound' ? 500 : 0;
        const roleKeep = r.routeRole === 'hole_to_market' ? 80 : 0;
        const distPenalty = Math.abs(hole.x - r.x) * 1.2;
        const score = sticky + availability + roleKeep - distPenalty;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      const [picked] = remainingMarket.splice(bestIdx, 1);
      byRoverId.set(picked.id, { routeRole: 'hole_to_market', assignedHole: hole });
      assignedCountByHoleId.set(hole.id, (assignedCountByHoleId.get(hole.id) ?? 0) + 1);
    }

    // 3. Remaining market rovers once ALL active holes have coverage:
    //    assign Depot -> Market shuttles when depot has lava stored, otherwise balance across holes
    let depotToMarketCount = 0;
    const minDispatchRef = Math.max(1, tier.capacityTH * ROVER_MIN_DISPATCH_LOAD_FRACTION);
    const firstShuttleMinTH = params.hasActiveSupply ? minDispatchRef : 1e-6;
    for (const r of remainingMarket) {
      const urgentHole = activeHoles.find(
        (h) =>
          (h.isLavaFlooding || h.floodTimerSec >= 1.5 || h.bufferTH >= h.capacityTH * 0.65) &&
          (assignedCountByHoleId.get(h.id) ?? 0) < 2,
      );
      if (urgentHole) {
        byRoverId.set(r.id, { routeRole: 'hole_to_market', assignedHole: urgentHole });
        assignedCountByHoleId.set(
          urgentHole.id,
          (assignedCountByHoleId.get(urgentHole.id) ?? 0) + 1,
        );
        continue;
      }

      const depotThreshold =
        depotToMarketCount === 0
          ? firstShuttleMinTH
          : Math.max(50, minDispatchRef * 2) * depotToMarketCount;
      if (tankTH > depotThreshold) {
        byRoverId.set(r.id, { routeRole: 'depot_to_market', assignedHole: undefined });
        depotToMarketCount += 1;
        continue;
      }

      let bestHole = activeHoles[0];
      let bestScore = -Infinity;
      for (const h of activeHoles) {
        const count = assignedCountByHoleId.get(h.id) ?? 0;
        const sticky =
          r.routeRole !== 'depot_to_market' &&
          matchesCoord(r.assignedWellheadX ?? r.targetWellheadX, h)
            ? 25
            : 0;
        const urgency = h.isLavaFlooding ? 1_000 : h.floodTimerSec * 25;
        const fill = Math.min(40, h.bufferTH * 0.4);
        const distPenalty = Math.abs(h.x - r.x) * 0.05;
        const score = -count * 2_000 + urgency + sticky + fill - distPenalty;
        if (score > bestScore) {
          bestScore = score;
          bestHole = h;
        }
      }
      byRoverId.set(r.id, { routeRole: 'hole_to_market', assignedHole: bestHole });
      assignedCountByHoleId.set(bestHole.id, (assignedCountByHoleId.get(bestHole.id) ?? 0) + 1);
    }

    return { byRoverId, assignedCountByHoleId, activeHoles };
  };

  const fleetAssignment = assignTransporterFleet();

  const pickPriorityHole = (rover: TransportRoverEntity, excludeHoleId?: string): WorkingWellhead => {
    const assigned = fleetAssignment.byRoverId.get(rover.id);
    if (assigned?.assignedHole && assigned.assignedHole.id !== excludeHoleId) {
      return assigned.assignedHole;
    }

    const pool = holes.filter((h) => h.id !== excludeHoleId);
    const activePool = pool.length > 0 ? pool : holes;
    const withLava = activePool.filter((h) => h.bufferTH > 1e-6);
    const candidates =
      withLava.length > 0
        ? withLava
        : activePool.filter((h) => h.inflowTH > 0 || h.overflowTH > 0).length > 0
          ? activePool.filter((h) => h.inflowTH > 0 || h.overflowTH > 0)
          : activePool;

    if (rover.targetWellheadX !== undefined) {
      const locked = candidates.find((h) => Math.abs(h.x - rover.targetWellheadX!) <= 0.15);
      if (locked && (locked.bufferTH > 1e-6 || !candidates.some((c) => c.floodTimerSec > locked.floodTimerSec + 1))) {
        return locked;
      }
    }

    let best = candidates[0];
    let bestScore = -Infinity;
    for (const h of candidates) {
      const floodingBoost = h.isLavaFlooding ? 10_000 : h.floodTimerSec * 250;
      const busyPenalty =
        preClaimedSpoutRoverByHoleId.has(h.id) && preClaimedSpoutRoverByHoleId.get(h.id) !== rover.id
          ? -400
          : 0;
      const fillScore = Math.min(200, h.bufferTH * 1.5);
      const distPenalty = Math.abs(h.x - rover.x) * 0.4;
      const score = floodingBoost + busyPenalty + fillScore - distPenalty;
      if (score > bestScore) {
        bestScore = score;
        best = h;
      }
    }
    return best;
  };

  const addConvoyMW = (
    originX: number,
    cargoTH: number,
    speedUnitsPerSec: number,
    targetHub: MarketExchangeHub,
  ) => {
    const legDist = Math.max(1, Math.abs(targetHub.x - originX));
    const legSec = legDist / Math.max(1, speedUnitsPerSec);
    outboundConvoyMW += (cargoTH * MW_PER_TH_PER_SEC) / legSec;
  };

  /** Load at drilling holes strictly until FULL before departing (only flush remainder if hole dries up). */
  const resolveMarketLoadAtWellhead = (
    rover: TransportRoverEntity,
    hole: WorkingWellhead,
    duty: MarketExchangeSide,
  ): TransportRoverEntity => {
    activelyServedHoleIds.add(hole.id);
    const isHoleCoLocatedWithDepot = Math.abs(hole.x - params.depotX) <= 0.01;
    const holeStillProducing = isHoleProducing(holes.length, hole, params.hasActiveSupply);

    if (!canClaimSpoutAtHole(hole.id, rover.id)) {
      return {
        ...rover,
        x: hole.x,
        targetWellheadX: hole.x,
        targetSide: duty,
        state: 'idle',
        cargoTH: rover.cargoTH,
      };
    }

    const takeExit = Math.min(
      Math.max(0, rover.capacityTH - rover.cargoTH),
      hole.bufferTH,
      maxLoadThisStep,
    );
    if (takeExit > 0) {
      hole.bufferTH = Math.max(0, hole.bufferTH - takeExit);
      loadedTHByHoleId.set(hole.id, (loadedTHByHoleId.get(hole.id) ?? 0) + takeExit);
    }
    let nextCargo = rover.cargoTH + takeExit;

    // Wait at drilling hole until 100% FULL while this hole has lava or active inflow
    if (nextCargo < rover.capacityTH - 1e-6 && (hole.bufferTH > 1e-6 || holeStillProducing)) {
      return {
        ...rover,
        x: hole.x,
        targetWellheadX: hole.x,
        targetSide: duty,
        state: 'idle',
        cargoTH: nextCargo,
      };
    }

    // Hole is dry and inactive: check another uncovered hole with lava first
    if (nextCargo < rover.capacityTH - 1e-6) {
      const nextHoleWithLava = holes.find(
        (h) =>
          h.id !== hole.id &&
          h.bufferTH > 1e-6 &&
          ((fleetAssignment.assignedCountByHoleId.get(h.id) ?? 0) === 0 ||
            reconciled.length < fleetAssignment.activeHoles.length),
      );
      if (nextHoleWithLava) {
        return {
          ...rover,
          x: hole.x,
          targetWellheadX: nextHoleWithLava.x,
          targetSide: duty,
          state: 'to_wellhead',
          cargoTH: nextCargo,
        };
      }
    }

    // Drained all holes (no active supply left): top up from Depot if built & stocked
    if (nextCargo < rover.capacityTH - 1e-6 && tankTH > 0) {
      if (isHoleCoLocatedWithDepot) {
        const takeDepot = Math.min(rover.capacityTH - nextCargo, tankTH);
        tankTH = Math.max(0, tankTH - takeDepot);
        nextCargo += takeDepot;
      } else {
        return {
          ...rover,
          x: hole.x,
          targetWellheadX: undefined,
          targetSide: duty,
          state: 'to_depot_load',
          cargoTH: nextCargo,
        };
      }
    }

    const readyToDepart =
      nextCargo >= rover.capacityTH - 1e-6 ||
      (!holeStillProducing && hole.bufferTH <= 1e-6 && nextCargo > 0);

    if (readyToDepart) {
      addConvoyMW(hole.x, nextCargo, rover.speedUnitsPerSec, params.markets[duty]);
      return {
        ...rover,
        x: hole.x,
        targetWellheadX: undefined,
        targetSide: duty,
        state: 'outbound',
        cargoTH: nextCargo,
      };
    }

    return {
      ...rover,
      x: hole.x,
      targetWellheadX: hole.x,
      targetSide: duty,
      state: 'idle',
      cargoTH: nextCargo,
    };
  };

  /** Load at drilling hole into depot-bound vehicle strictly until FULL (or remaining depot cap) when depot exists. */
  const resolveDepotLoadAtWellhead = (
    rover: TransportRoverEntity,
    hole: WorkingWellhead,
  ): TransportRoverEntity => {
    const depotSpace = Math.max(0, storageCapacityTH - tankTH);
    if (depotSpace <= 1e-6) {
      return {
        ...rover,
        x: hole.x,
        targetWellheadX: hole.x,
        state: 'idle',
        cargoTH: rover.cargoTH,
      };
    }
    activelyServedHoleIds.add(hole.id);

    if (!canClaimSpoutAtHole(hole.id, rover.id)) {
      return {
        ...rover,
        x: hole.x,
        targetWellheadX: hole.x,
        state: 'idle',
        cargoTH: rover.cargoTH,
      };
    }

    const isHoleCoLocatedWithDepot = Math.abs(hole.x - params.depotX) <= 0.01;
    const maxCarryForDepot = Math.min(rover.capacityTH, depotSpace);
    const holeStillProducing = isHoleProducing(holes.length, hole, params.hasActiveSupply);

    const takeExit = Math.min(
      Math.max(0, maxCarryForDepot - rover.cargoTH),
      hole.bufferTH,
      maxLoadThisStep,
    );
    if (takeExit > 0) {
      hole.bufferTH = Math.max(0, hole.bufferTH - takeExit);
      loadedTHByHoleId.set(hole.id, (loadedTHByHoleId.get(hole.id) ?? 0) + takeExit);
    }
    const nextCargo = rover.cargoTH + takeExit;

    // Wait at drilling hole until FULL while lava is present or flowing
    if (nextCargo < maxCarryForDepot - 1e-6 && (hole.bufferTH > 1e-6 || holeStillProducing)) {
      return {
        ...rover,
        x: hole.x,
        targetWellheadX: hole.x,
        state: 'idle',
        cargoTH: nextCargo,
      };
    }

    if (
      nextCargo >= maxCarryForDepot - 1e-6 ||
      (!holeStillProducing && hole.bufferTH <= 1e-6 && nextCargo > 0)
    ) {
      if (isHoleCoLocatedWithDepot) {
        const deposit = Math.min(nextCargo, Math.max(0, storageCapacityTH - tankTH));
        tankTH += deposit;
        const leftover = Math.max(0, nextCargo - deposit);
        return {
          ...rover,
          x: params.depotX,
          targetWellheadX: hole.x,
          state: leftover > 0 ? 'to_depot_store' : 'idle',
          cargoTH: leftover,
        };
      }
      return {
        ...rover,
        x: hole.x,
        targetWellheadX: undefined,
        state: 'to_depot_store',
        cargoTH: nextCargo,
      };
    }

    return {
      ...rover,
      x: hole.x,
      targetWellheadX: hole.x,
      state: 'idle',
      cargoTH: nextCargo,
    };
  };

  const nextRovers = reconciled.map((rawRover) => {
    const capacityTH = Math.max(rawRover.capacityTH, tier.capacityTH);
    const speedUnitsPerSec = Math.max(rawRover.speedUnitsPerSec, tier.speedUnitsPerSec);
    const duty: TransportRoverDuty = rawRover.duty ?? 'depot';
    const assignment = fleetAssignment.byRoverId.get(rawRover.id);
    const routeRole: TransportRoverRouteRole =
      assignment?.routeRole ?? (duty === 'depot' ? 'hole_to_depot' : 'hole_to_market');
    const assignedHole = assignment?.assignedHole;
    const assignedWellheadX = assignedHole?.x;
    const rover: TransportRoverEntity = {
      ...rawRover,
      capacityTH,
      speedUnitsPerSec,
      duty,
      routeRole,
      assignedWellheadX,
    };
    const moveDist = rover.speedUnitsPerSec * params.dt;

    const moveAndStoreAtDepot = (currentRover: TransportRoverEntity): TransportRoverEntity => {
      const move = moveRoverToward(currentRover.x, params.depotX, moveDist);
      if (!move.arrived) {
        return {
          ...currentRover,
          x: move.x,
          targetWellheadX: undefined,
          state: 'to_depot_store' as const,
        };
      }
      const availableDepotSpace = Math.max(0, storageCapacityTH - tankTH);
      const deposit = Math.min(currentRover.cargoTH, availableDepotSpace);
      tankTH += deposit;
      const leftover = Math.max(0, currentRover.cargoTH - deposit);
      if (leftover > 0) {
        return {
          ...currentRover,
          x: params.depotX,
          targetWellheadX: undefined,
          cargoTH: leftover,
          state: 'to_depot_store' as const,
        };
      }
      const nextHole = assignedHole ?? pickPriorityHole(currentRover);
      if (Math.abs(nextHole.x - params.depotX) <= 0.01) {
        return {
          ...currentRover,
          x: nextHole.x,
          targetWellheadX: nextHole.x,
          cargoTH: 0,
          state: 'idle' as const,
        };
      }
      return {
        ...currentRover,
        x: params.depotX,
        targetWellheadX: nextHole.x,
        cargoTH: 0,
        state: 'to_wellhead' as const,
      };
    };

    // 1. Divert unassigned outbound rovers to depot when depot space is available;
    //    otherwise outbound market delivery finishes regardless of duty change mid-flight
    if (rover.state === 'outbound') {
      if (duty === 'depot' && Math.max(0, storageCapacityTH - tankTH) > 1e-6) {
        return moveAndStoreAtDepot(rover);
      }
      const targetHub = params.markets[rover.targetSide];
      const move = moveRoverToward(rover.x, targetHub.x, moveDist);

      if (move.arrived) {
        const powerFactor = rover.cargoTH * MW_PER_TH_PER_SEC;
        const sale = calculateElectricityExport(powerFactor, 1, targetHub.currentPricePerMWh);
        const revMult =
          Number.isFinite(params.revenueMultiplier) && (params.revenueMultiplier ?? 1) > 0
            ? params.revenueMultiplier!
            : 1;
        const earnedRevenue = Math.round(sale.revenue * revMult * 100) / 100;
        exportedMWh += sale.mwhExported;
        revenue += earnedRevenue;
        deliveredTH += rover.cargoTH;

        if (routeRole === 'depot_to_market' && (duty === 'west' || duty === 'east') && tankTH > 1e-6) {
          const ret = moveRoverToward(targetHub.x, params.depotX, move.leftoverDist);
          return {
            ...rover,
            x: ret.x,
            targetWellheadX: undefined,
            targetSide: duty,
            state: ret.arrived ? ('idle' as const) : ('returning' as const),
            cargoTH: 0,
            tripsCompleted: rover.tripsCompleted + 1,
            totalRevenueEarned: rover.totalRevenueEarned + earnedRevenue,
          };
        }

        const returnHole = assignedHole ?? pickPriorityHole(rover);
        const ret = moveRoverToward(targetHub.x, returnHole.x, move.leftoverDist);
        return {
          ...rover,
          x: ret.x,
          targetWellheadX: returnHole.x,
          targetSide: duty === 'west' || duty === 'east' ? duty : rover.targetSide,
          state: ret.arrived ? ('idle' as const) : ('returning' as const),
          cargoTH: 0,
          tripsCompleted: rover.tripsCompleted + 1,
          totalRevenueEarned: rover.totalRevenueEarned + earnedRevenue,
        };
      }

      addConvoyMW(rover.x, rover.cargoTH, rover.speedUnitsPerSec, targetHub);
      return {
        ...rover,
        x: move.x,
      };
    }

    // 2. Returning to assigned destination (depot shuttle OR assigned drilling hole)
    if (rover.state === 'returning') {
      if (routeRole === 'depot_to_market' && (duty === 'west' || duty === 'east') && tankTH > 1e-6) {
        const move = moveRoverToward(rover.x, params.depotX, moveDist);
        if (move.arrived) {
          return {
            ...rover,
            x: params.depotX,
            targetWellheadX: undefined,
            state: 'to_depot_load' as const,
          };
        }
        return {
          ...rover,
          x: move.x,
          targetWellheadX: undefined,
        };
      }

      const returnHole = assignedHole ?? pickPriorityHole(rover);
      const move = moveRoverToward(rover.x, returnHole.x, moveDist);
      if (move.arrived) {
        if (duty === 'west' || duty === 'east') {
          return resolveMarketLoadAtWellhead(
            {
              ...rover,
              x: returnHole.x,
              targetWellheadX: returnHole.x,
              state: 'idle' as const,
            },
            returnHole,
            duty,
          );
        }
        if (Math.max(0, storageCapacityTH - tankTH) > 1e-6) {
          return resolveDepotLoadAtWellhead(
            {
              ...rover,
              x: returnHole.x,
              targetWellheadX: returnHole.x,
              state: 'idle' as const,
            },
            returnHole,
          );
        }
        return {
          ...rover,
          x: params.depotX,
          targetWellheadX: undefined,
          state: 'idle' as const,
        };
      }
      return {
        ...rover,
        x: move.x,
        targetWellheadX: returnHole.x,
      };
    }

    // 3. Market-bound duty ('west' | 'east'):
    //    - 'depot_to_market': extra market transporters shuttle cleanly Depot -> Market when holes are covered
    //    - 'hole_to_market': haul from assigned drilling hole first, topping up from Depot only if needed
    if (duty === 'west' || duty === 'east') {
      const minDispatchTH = Math.min(
        rover.capacityTH,
        Math.max(1, rover.capacityTH * ROVER_MIN_DISPATCH_LOAD_FRACTION),
      );

      if (routeRole === 'depot_to_market') {
        const move = moveRoverToward(rover.x, params.depotX, moveDist);
        if (!move.arrived) {
          return {
            ...rover,
            x: move.x,
            targetWellheadX: undefined,
            targetSide: duty,
            state: 'to_depot_load' as const,
          };
        }
        const takeDepot = Math.min(Math.max(0, rover.capacityTH - rover.cargoTH), tankTH);
        tankTH = Math.max(0, tankTH - takeDepot);
        const nextCargo = rover.cargoTH + takeDepot;
        const readyToDepart = params.hasActiveSupply
          ? nextCargo >= minDispatchTH - 1e-6
          : nextCargo > 0;
        if (readyToDepart) {
          addConvoyMW(params.depotX, nextCargo, rover.speedUnitsPerSec, params.markets[duty]);
          return {
            ...rover,
            x: params.depotX,
            targetWellheadX: undefined,
            targetSide: duty,
            state: 'outbound' as const,
            cargoTH: nextCargo,
          };
        }
        return {
          ...rover,
          x: params.depotX,
          targetWellheadX: undefined,
          targetSide: duty,
          state: 'to_depot_load' as const,
          cargoTH: nextCargo,
        };
      }

      if (rover.state === 'to_depot_load') {
        // If empty and assigned hole (or an uncovered hole) now has urgent lava/flooding, divert to drilling hole first
        if (rover.cargoTH <= 1e-6) {
          const urgentHole =
            (assignedHole &&
            (assignedHole.isLavaFlooding ||
              assignedHole.floodTimerSec > 0 ||
              assignedHole.bufferTH >= minDispatchTH - 1e-6)
              ? assignedHole
              : holes.find(
                  (h) =>
                    (h.isLavaFlooding || h.floodTimerSec > 0 || h.bufferTH >= minDispatchTH - 1e-6) &&
                    ((fleetAssignment.assignedCountByHoleId.get(h.id) ?? 0) === 0 ||
                      reconciled.length <= 1),
                ));
          if (urgentHole) {
            const moveHole = moveRoverToward(rover.x, urgentHole.x, moveDist);
            if (!moveHole.arrived) {
              return {
                ...rover,
                x: moveHole.x,
                targetWellheadX: urgentHole.x,
                targetSide: duty,
                state: 'to_wellhead' as const,
              };
            }
            return resolveMarketLoadAtWellhead(rover, urgentHole, duty);
          }
        }

        const move = moveRoverToward(rover.x, params.depotX, moveDist);
        if (!move.arrived) {
          return { ...rover, x: move.x, targetSide: duty };
        }
        const takeDepot = Math.min(Math.max(0, rover.capacityTH - rover.cargoTH), tankTH);
        tankTH = Math.max(0, tankTH - takeDepot);
        const nextCargo = rover.cargoTH + takeDepot;
        const readyToDepart = params.hasActiveSupply
          ? nextCargo >= minDispatchTH - 1e-6
          : nextCargo > 0;
        if (readyToDepart) {
          addConvoyMW(params.depotX, nextCargo, rover.speedUnitsPerSec, params.markets[duty]);
          return {
            ...rover,
            x: params.depotX,
            targetWellheadX: undefined,
            targetSide: duty,
            state: 'outbound' as const,
            cargoTH: nextCargo,
          };
        }
        const nextHole = assignedHole ?? pickPriorityHole(rover);
        if (Math.abs(nextHole.x - params.depotX) <= 0.01) {
          return {
            ...rover,
            x: nextHole.x,
            targetWellheadX: nextHole.x,
            targetSide: duty,
            state: 'idle' as const,
            cargoTH: nextCargo,
          };
        }
        return {
          ...rover,
          x: params.depotX,
          targetWellheadX: nextHole.x,
          targetSide: duty,
          state: 'to_wellhead' as const,
          cargoTH: nextCargo,
        };
      }

      if (rover.state === 'to_depot_store') {
        // Switched from depot to market mid-haul: top up from assigned hole or depot if needed
        const holeWithLava =
          assignedHole && assignedHole.bufferTH > 1e-6
            ? assignedHole
            : holes.find((h) => h.bufferTH > 1e-6);
        if (rover.cargoTH < rover.capacityTH - 1e-6 && holeWithLava) {
          return {
            ...rover,
            targetWellheadX: holeWithLava.x,
            targetSide: duty,
            state: 'to_wellhead' as const,
          };
        }
        if (rover.cargoTH < rover.capacityTH && tankTH > 0) {
          return { ...rover, targetWellheadX: undefined, targetSide: duty, state: 'to_depot_load' as const };
        }
        const readyToRedirect = params.hasActiveSupply
          ? rover.cargoTH >= minDispatchTH - 1e-6
          : rover.cargoTH > 0;
        if (readyToRedirect) {
          addConvoyMW(rover.x, rover.cargoTH, rover.speedUnitsPerSec, params.markets[duty]);
          return { ...rover, targetWellheadX: undefined, targetSide: duty, state: 'outbound' as const };
        }
      }

      // 'idle' or 'to_wellhead'
      const holesTotal = sumWellheadTH();
      const allHolesEmpty = holesTotal <= 1e-6 && !params.hasActiveSupply && !anyHoleHasInflow();
      if (allHolesEmpty && rover.cargoTH < rover.capacityTH - 1e-6 && tankTH > 1e-6) {
        if (Math.abs(rover.x - params.depotX) > 0.01) {
          return {
            ...rover,
            targetWellheadX: undefined,
            targetSide: duty,
            state: 'to_depot_load' as const,
          };
        }
        const takeDepot = Math.min(Math.max(0, rover.capacityTH - rover.cargoTH), tankTH);
        tankTH = Math.max(0, tankTH - takeDepot);
        const nextCargo = rover.cargoTH + takeDepot;
        if (nextCargo > 0) {
          addConvoyMW(params.depotX, nextCargo, rover.speedUnitsPerSec, params.markets[duty]);
          return {
            ...rover,
            x: params.depotX,
            targetWellheadX: undefined,
            targetSide: duty,
            state: 'outbound' as const,
            cargoTH: nextCargo,
          };
        }
      }

      const holeAtCurrent = findHoleAtX(rover.x);
      const targetHole =
        rover.state === 'idle' &&
        holeAtCurrent &&
        (!assignedHole ||
          holeAtCurrent.id === assignedHole.id ||
          (rover.cargoTH > 0 && holeAtCurrent.bufferTH > 1e-6))
          ? holeAtCurrent
          : (assignedHole ?? pickPriorityHole(rover));

      if (Math.abs(rover.x - targetHole.x) > 0.01) {
        const move = moveRoverToward(rover.x, targetHole.x, moveDist);
        if (!move.arrived) {
          return {
            ...rover,
            x: move.x,
            targetWellheadX: targetHole.x,
            targetSide: duty,
            state: 'to_wellhead' as const,
          };
        }
      }
      return resolveMarketLoadAtWellhead(rover, targetHole, duty);
    }

    // 4. Local Depot duty ('depot' -> strictly 'hole_to_depot')
    if (rover.state === 'to_depot_store' || (rover.state === 'to_depot_load' && rover.cargoTH > 0)) {
      return moveAndStoreAtDepot(rover);
    }

    // 'idle', 'to_wellhead', or empty 'to_depot_load'
    const depotSpace = Math.max(0, storageCapacityTH - tankTH);
    if (depotSpace <= 1e-6) {
      if (rover.cargoTH > 0) {
        const move = moveRoverToward(rover.x, params.depotX, moveDist);
        return {
          ...rover,
          x: move.x,
          targetWellheadX: undefined,
          state: 'to_depot_store' as const,
        };
      }
      const move = moveRoverToward(rover.x, params.depotX, moveDist);
      return {
        ...rover,
        x: move.x,
        targetWellheadX: undefined,
        state: 'idle' as const,
      };
    }

    if (
      rover.cargoTH >= Math.min(rover.capacityTH, depotSpace) - 1e-6 ||
      (rover.cargoTH > 0 && sumWellheadTH() <= 1e-6 && !anyHoleHasInflow())
    ) {
      return moveAndStoreAtDepot(rover);
    }

    const holeAtCurrent = findHoleAtX(rover.x);
    const depotTargetHole =
      rover.state === 'idle' &&
      holeAtCurrent &&
      (!assignedHole || holeAtCurrent.id === assignedHole.id) &&
      (holeAtCurrent.bufferTH > 1e-6 || sumWellheadTH() <= 1e-6)
        ? holeAtCurrent
        : (assignedHole ?? pickPriorityHole(rover));

    if (Math.abs(rover.x - depotTargetHole.x) > 0.01) {
      const move = moveRoverToward(rover.x, depotTargetHole.x, moveDist);
      if (!move.arrived) {
        return {
          ...rover,
          x: move.x,
          targetWellheadX: depotTargetHole.x,
          state: 'to_wellhead' as const,
        };
      }
    }
    return resolveDepotLoadAtWellhead(rover, depotTargetHole);
  });

  return {
    rovers: nextRovers,
    wellheadBufferTH: sumWellheadTH(),
    wellheads: holes,
    loadedTHByHoleId,
    activelyServedHoleIds,
    storageTankTH: tankTH,
    exportedMWh,
    revenue,
    deliveredTH,
    outboundConvoyMW,
  };
}

function resolveCurrentPlant(state: GameState): PlantChainState {
  const base = state.plant ?? createInitialPlantChainState({
    pipeType: state.pipeType,
    networkLength: state.networkLength,
    storageCapacityTH: state.storageCapacity,
    returnLoopActive: state.returnFluidLoopActive,
    roundDurationSeconds: state.roundDurationSeconds,
    depotLevel: state.depotLevel ?? 0,
    roverCapacityLevel: state.roverCapacityLevel ?? 1,
    marketAllocations: state.marketAllocations,
  });

  const depotLevel = Math.max(0, base.depotLevel ?? state.depotLevel ?? 0);
  const roverCapacityLevel = Math.max(base.roverCapacityLevel ?? 1, state.roverCapacityLevel ?? 1);
  const depotX = base.depotX ?? SIMULATION_DEFAULTS.depotX;
  const wellheadX = resolveWellheadX(state.wells ?? [], base.wellheadX);
  const wellheadCapacityTH =
    base.wellheadCapacityTH > 0
      ? base.wellheadCapacityTH
      : SIMULATION_DEFAULTS.wellheadCapacityTH;
  const marketAllocations = normalizeMarketAllocations(
    base.marketAllocations ?? state.marketAllocations,
  );
  const markets = base.markets ?? state.markets ?? cloneDualMarketDefaults();
  const rawScanCars =
    state.scanCars && state.scanCars.length > (base.scanCars?.length ?? 0)
      ? state.scanCars
      : (base.scanCars?.length ?? 0) > 0
        ? base.scanCars
        : (state.scanCars ?? []);
  const scanCars = sanitizeScanCarEntities(rawScanCars, depotX);
  const rawRovers =
    state.rovers && state.rovers.length > (base.rovers?.length ?? 0)
      ? state.rovers
      : (base.rovers?.length ?? 0) > 0
        ? base.rovers
        : (state.rovers ?? [
            createTransportRover('rover-1', 'Hauler-1', depotX, roverCapacityLevel, markets, 'depot'),
          ]);
  const rovers = reconcileRoverDuties(rawRovers, marketAllocations);

  const lastSurfaceWellX = (state.wells ?? [])
    .filter((w) => !w.parentWellId && w.path.length > 0)
    .slice(-1)[0]?.path[0]?.x;
  const rigX =
    typeof base.rigX === 'number' && Number.isFinite(base.rigX)
      ? Math.max(12, Math.min(88, base.rigX))
      : lastSurfaceWellX ?? SIMULATION_DEFAULTS.wellHeadStartPoint.x;

  return {
    ...base,
    depotLevel,
    roverCapacityLevel,
    dispatchPolicy: base.dispatchPolicy ?? 'auto',
    autoFollowBestMarket: Boolean(base.autoFollowBestMarket),
    markets,
    rovers,
    scanCars,
    depotX,
    rigX,
    wellheadBufferTH: Math.max(0, base.wellheadBufferTH ?? 0),
    wellheadCapacityTH,
    wellheadX,
    marketAllocations,
    overflowTH: base.overflowTH ?? 0,
    wellheadFloodTimerSec: Math.max(0, base.wellheadFloodTimerSec ?? 0),
    wellheadFloodMaxSec:
      base.wellheadFloodMaxSec > 0 ? base.wellheadFloodMaxSec : WELLHEAD_FLOOD_BUFFER_SECONDS,
    isLavaFlooding: Boolean(base.isLavaFlooding),
    floodPenaltyTotal: Math.max(0, base.floodPenaltyTotal ?? 0),
  };
}

function stepDrillPhaseOnly(dt: number, state: GameState): GameState {
  const currentPlant = resolveCurrentPlant(state);
  const wells = state.wells ?? [];
  const hasDrillingOrRising = wells.some(
    (w) =>
      w.status === 'drilling' ||
      (w.status === 'active' && (w.lavaFillProgress01 ?? 1) < 1) ||
      Boolean(w.activeReam),
  );
  const hasScanCars = currentPlant.scanCars.length > 0;
  if (!hasDrillingOrRising && !hasScanCars) {
    return state;
  }

  const commanderId = state.selectedCommanderId ?? 'solis';
  const perm = state.permanentUpgrades;
  const echoRadiusMultiplier =
    (commanderId === 'solis' ? 1.2 : 1) * (perm?.tachyonEchoArray ? 1.35 : 1);
  const diamondBonusMultiplier = commanderId === 'kel' ? 1.15 : 1;

  const drillResult = stepLiveDrillingWells(state, wells, dt);
  const ownedParcel = findPrimaryOwnedParcel(state);
  const nextElapsed = state.elapsedSeconds + dt;
  const scanResult = stepScanCarEntities(
    currentPlant.scanCars,
    ownedParcel,
    dt,
    state.seed ?? 42,
    nextElapsed,
    state.echoScans ?? [],
    echoRadiusMultiplier,
  );

  const nextActiveReservoir = state.activeReservoir ?? drillResult.newlyActivatedReservoir;
  const nextWellheadX = resolveWellheadX(drillResult.wells, currentPlant.wellheadX);
  const diamondResult = collectDiamondBonusesForWells(
    state.parcels,
    drillResult.wells,
    diamondBonusMultiplier,
  );
  const diamondBonus = diamondResult.totalBonus;

  let nextCash = state.cash;
  let nextLedger: LedgerEntry[] = state.ledger ?? [];
  if (diamondBonus > 0) {
    for (const claim of diamondResult.claims) {
      nextCash += claim.bonusCash;
      nextLedger = [
        ...nextLedger,
        {
          kind: 'revenue',
          category: 'sale',
          amount: claim.bonusCash,
          balanceAfter: Math.round(nextCash * 100) / 100,
          detail: `${claim.mineral.name} drilled by ${claim.wellName} (+€${claim.bonusCash.toLocaleString()} bonus)`,
          timestampSeconds: Math.round(nextElapsed * 10) / 10,
        },
      ];
    }
  }
  const nextTotalExportRevenue =
    (currentPlant.totalExportRevenue ?? state.salesRevenue ?? 0) + diamondBonus;

  return {
    ...state,
    parcels: diamondResult.parcels,
    wells: drillResult.wells,
    discoveredReservoirIds: drillResult.discoveredReservoirIds,
    activeReservoir: nextActiveReservoir,
    scanCars: scanResult.scanCars,
    echoScans: scanResult.echoScans,
    elapsedSeconds: nextElapsed,
    cash: nextCash,
    salesRevenue: (state.salesRevenue ?? 0) + diamondBonus,
    ledger: nextLedger,
    plant: {
      ...currentPlant,
      wellheadX: nextWellheadX,
      scanCars: scanResult.scanCars,
      totalExportRevenue: nextTotalExportRevenue,
    },
    ...(diamondBonus > 0
      ? { notice: `💎 Diamond drilled! +€${diamondBonus.toLocaleString()} bonus credited!` }
      : {}),
  };
}

function stepOperateSingle(dt: number, state: GameState): GameState {
  const currentPlant = resolveCurrentPlant(state);
  if (currentPlant.operatingState === 'completed' || currentPlant.roundTimeRemainingSeconds <= 0) {
    return state;
  }

  const stepDt = Math.min(dt, Math.max(0, currentPlant.roundTimeRemainingSeconds));
  if (stepDt <= 0) {
    return state;
  }

  const nextElapsed = state.elapsedSeconds + stepDt;
  const nextRoundTimeRemaining = Math.max(0, currentPlant.roundTimeRemainingSeconds - stepDt);

  // 1. Live drilling & scan cars
  const commanderId = state.selectedCommanderId ?? 'solis';
  const perm = state.permanentUpgrades;
  const echoRadiusMultiplier =
    (commanderId === 'solis' ? 1.2 : 1) * (perm?.tachyonEchoArray ? 1.35 : 1);
  const revenueMultiplier =
    (commanderId === 'krell' ? 1.1 : 1) * (perm?.subspaceMagmaConduit ? 1.12 : 1);
  const diamondBonusMultiplier = commanderId === 'kel' ? 1.15 : 1;

  const drillResult = stepLiveDrillingWells(state, state.wells ?? [], stepDt);
  const ownedParcel = findPrimaryOwnedParcel(state);
  const scanResult = stepScanCarEntities(
    currentPlant.scanCars,
    ownedParcel,
    stepDt,
    state.seed ?? 42,
    nextElapsed,
    state.echoScans ?? [],
    echoRadiusMultiplier,
  );

  // 2. Reservoir extraction -> hot pipe -> heat exchanger -> thermal depot
  const returnLoopActive = state.returnFluidLoopActive ?? currentPlant.returnFluidLoop.active;
  const circulationFactor = returnLoopActive ? 1 : 0.15;

  const { refs, activeWellCount, submergedWellIds } =
    collectTappedReservoirs(state, drillResult.wells);
  const updatedReservoirsById = new Map<string, Reservoir>();

  let totalRawWellFlow = 0;
  let totalFluidFlow = 0;
  let totalThermalOutput = 0;
  let totalStartingHeat = 0;
  let totalRemainingHeat = 0;

  for (const ref of refs) {
    totalStartingHeat += ref.reservoir.initialHeat;
    if (ref.requestedFlow <= 0 || ref.reservoir.remainingHeat <= ref.minReachableHeat + 1e-6) {
      updatedReservoirsById.set(ref.reservoir.id, ref.reservoir);
      totalRemainingHeat += ref.reservoir.remainingHeat;
      continue;
    }

    const requestedForStep = ref.requestedFlow * circulationFactor;
    const prod = produceFromReservoir(ref.reservoir, {
      flowRate: requestedForStep,
      seconds: stepDt,
      maxExtractionMultiplier: ref.maxExtractionMultiplier,
    });
    const clampedRemaining = Math.max(ref.minReachableHeat, prod.reservoir.remainingHeat);
    const actualThermalOutput = Math.max(0, ref.reservoir.remainingHeat - clampedRemaining);
    const ratio = prod.thermalOutput > 0 ? actualThermalOutput / prod.thermalOutput : 0;
    const finalReservoir =
      clampedRemaining > prod.reservoir.remainingHeat
        ? {
            ...prod.reservoir,
            remainingHeat: clampedRemaining,
            temperature: deriveReservoirTemperature(ref.reservoir, clampedRemaining),
          }
        : prod.reservoir;

    updatedReservoirsById.set(ref.reservoir.id, finalReservoir);
    totalRemainingHeat += finalReservoir.remainingHeat;

    totalRawWellFlow += actualThermalOutput > 0 ? ref.requestedFlow : 0;
    totalFluidFlow += prod.fluidFlow * ratio;
    totalThermalOutput += actualThermalOutput;
  }

  const weightDenom = refs.reduce((sum, ref) => {
    const res = updatedReservoirsById.get(ref.reservoir.id) ?? ref.reservoir;
    const isProducing =
      ref.requestedFlow > 0 && res.remainingHeat > ref.minReachableHeat + 1e-6;
    const flowUsed = isProducing ? Math.max(0.001, ref.requestedFlow * circulationFactor) : 0;
    return sum + flowUsed;
  }, 0);

  const avgWellTempC =
    totalFluidFlow > 0
      ? refs.reduce((sum, ref) => {
          const res = updatedReservoirsById.get(ref.reservoir.id) ?? ref.reservoir;
          const isProducing =
            ref.requestedFlow > 0 && res.remainingHeat > ref.minReachableHeat + 1e-6;
          return isProducing
            ? sum + deriveReservoirTemperature(res) * ref.requestedFlow * circulationFactor
            : sum;
        }, 0) / Math.max(0.001, weightDenom)
      : refs.length > 0
        ? refs.reduce(
            (sum, ref) =>
              sum + deriveReservoirTemperature(updatedReservoirsById.get(ref.reservoir.id) ?? ref.reservoir),
            0,
          ) / refs.length
        : 0;

  const avgPressureBar =
    weightDenom > 0
      ? refs.reduce((sum, ref) => {
          const res = updatedReservoirsById.get(ref.reservoir.id) ?? ref.reservoir;
          const isProducing =
            ref.requestedFlow > 0 && res.remainingHeat > ref.minReachableHeat + 1e-6;
          return isProducing
            ? sum + res.pressure * Math.max(0.001, ref.requestedFlow * circulationFactor)
            : sum;
        }, 0) / weightDenom
      : refs[0]?.reservoir.pressure ?? 60;

  const pipeType = currentPlant.hotPipe.type ?? state.pipeType ?? 'basic';
  const pipeLength = currentPlant.hotPipe.length || state.networkLength || 0;
  const exchangerUpgradeLevel = state.upgrades?.exchanger ?? currentPlant.heatExchanger.upgradeLevel ?? 0;
  const hotPipeCapacityMultiplier = computeEffectiveWidePipeCapacityMultiplier(
    drillResult.wells,
    submergedWellIds,
  );

  const network = evaluateCirculationNetwork({
    wellFlow: totalRawWellFlow,
    wellheadTempC: avgWellTempC,
    hotPipeType: pipeType,
    hotPipeLength: pipeLength,
    hotPipeCapacityMultiplier,
    exchangerBaseEfficiency: SIMULATION_DEFAULTS.exchangerBaseEfficiency,
    exchangerUpgradeLevel,
    returnLoopActive,
    reservoirPressureBar: avgPressureBar,
  });

  const flowRetention = totalFluidFlow <= 0 ? 0 : Math.min(1, network.hotPipe.flow / totalFluidFlow);
  const tempRetention =
    avgWellTempC <= 0 ? 0 : Math.min(1, network.hotPipe.outletTempC / avgWellTempC);
  const exchangerOutputTH =
    totalThermalOutput * flowRetention * tempRetention * network.heatExchanger.efficiency;

  const depotLevel = Math.max(0, Math.floor(currentPlant.depotLevel ?? 0));
  const tierCapacityTH = getDepotUpgradeTier(depotLevel).storageCapacityTH;
  const storageCapacityTH =
    depotLevel <= 0 && currentPlant.storageCapacityTH <= 0
      ? 0
      : depotLevel > 1
        ? Math.max(currentPlant.storageCapacityTH, tierCapacityTH)
        : currentPlant.storageCapacityTH || state.storageCapacity || tierCapacityTH;

  const wellheadX = resolveWellheadX(drillResult.wells, currentPlant.wellheadX);
  const wellheadCapacityTH =
    currentPlant.wellheadCapacityTH > 0
      ? currentPlant.wellheadCapacityTH
      : SIMULATION_DEFAULTS.wellheadCapacityTH;
  const currentWellheadTH = Math.max(0, currentPlant.wellheadBufferTH ?? 0);
  const floodMaxSec =
    currentPlant.wellheadFloodMaxSec > 0
      ? currentPlant.wellheadFloodMaxSec
      : WELLHEAD_FLOOD_BUFFER_SECONDS;

  const connectedComponents = getConnectedWellComponents(drillResult.wells);
  const weightByHoleX = new Map<number, number>();
  for (const component of connectedComponents) {
    const submergedActive = component.filter(
      (w) =>
        w.status === 'active' &&
        (w.lavaFillProgress01 ?? 1) >= 1 &&
        submergedWellIds.has(w.id),
    );
    if (submergedActive.length === 0) continue;

    const componentFlow = submergedActive.reduce(
      (sum, w) => sum + Math.max(0.1, w.flowContribution || 1),
      0,
    );
    const surfaceExitXs = Array.from(
      new Set(
        component
          .filter(
            (w) =>
              w.status === 'active' &&
              (w.lavaFillProgress01 ?? 1) >= 1 &&
              !w.parentWellId &&
              w.path.length > 0 &&
              w.path[0].y <= DEFAULT_SURFACE_MAX_Y,
          )
          .map((w) => resolveWellRootSurfaceX(w, drillResult.wells)),
      ),
    );

    if (surfaceExitXs.length > 0) {
      const sharePerExit = componentFlow / surfaceExitXs.length;
      for (const holeX of surfaceExitXs) {
        weightByHoleX.set(holeX, (weightByHoleX.get(holeX) ?? 0) + sharePerExit);
      }
    } else {
      for (const w of submergedActive) {
        const holeX = resolveWellRootSurfaceX(w, drillResult.wells);
        weightByHoleX.set(
          holeX,
          (weightByHoleX.get(holeX) ?? 0) + Math.max(0.1, w.flowContribution || 1),
        );
      }
    }
  }

  const prevWellheads = currentPlant.wellheads ?? [];
  const prevHoleBufferSum = prevWellheads.reduce((s, wh) => s + Math.max(0, wh.bufferTH), 0);
  const singleHoleSyncOverride =
    prevWellheads.length === 1 &&
    Math.abs(prevWellheads[0].x - wellheadX) <= 0.5 &&
    Math.abs(prevHoleBufferSum - currentWellheadTH) > 0.01;

  let holeXs: number[] = Array.from(weightByHoleX.keys());
  if (holeXs.length === 0) {
    holeXs =
      prevWellheads.length > 0 && !singleHoleSyncOverride
        ? prevWellheads.map((wh) => wh.x)
        : [wellheadX];
  }

  const totalFlowWeight = Array.from(weightByHoleX.values()).reduce((s, v) => s + v, 0);
  let stepOverflowTH = 0;
  const workingWellheads: WorkingWellhead[] = holeXs.map((hx, idx) => {
    const prev = prevWellheads.find((wh) => Math.abs(wh.x - hx) <= 0.5);
    const isPrimaryFallback =
      !prev && prevWellheads.length === 0 && Math.abs(hx - currentPlant.wellheadX) <= 0.5;
    const baseBuffer =
      singleHoleSyncOverride && idx === 0
        ? currentWellheadTH
        : prev
          ? Math.max(0, prev.bufferTH)
          : isPrimaryFallback || (holeXs.length === 1 && prevWellheads.length === 0)
            ? currentWellheadTH
            : 0;
    const baseFloodTimer =
      singleHoleSyncOverride && idx === 0
        ? Math.max(0, currentPlant.wellheadFloodTimerSec ?? 0)
        : prev
          ? Math.max(0, prev.floodTimerSec)
          : isPrimaryFallback || (holeXs.length === 1 && prevWellheads.length === 0)
            ? Math.max(0, currentPlant.wellheadFloodTimerSec ?? 0)
            : 0;
    const holeCap = prev && prev.capacityTH > 0 ? prev.capacityTH : wellheadCapacityTH;
    const holeShare =
      weightByHoleX.size > 0 && totalFlowWeight > 0
        ? (weightByHoleX.get(hx) ?? 0) / totalFlowWeight
        : idx === 0
          ? 1
          : 0;
    const holeInflowTH = exchangerOutputTH * holeShare;
    const rawHoleTH = baseBuffer + holeInflowTH;
    const holeOverflowTH = Math.max(0, rawHoleTH - holeCap);
    stepOverflowTH += holeOverflowTH;
    return {
      id: prev?.id ?? `hole-${Math.round(hx * 10)}`,
      x: hx,
      bufferTH: Math.min(holeCap, Math.max(0, rawHoleTH)),
      capacityTH: holeCap,
      inflowTH: holeInflowTH,
      overflowTH: holeOverflowTH,
      floodTimerSec: baseFloodTimer,
      floodMaxSec: prev && prev.floodMaxSec > 0 ? prev.floodMaxSec : floodMaxSec,
      isLavaFlooding: Boolean(prev?.isLavaFlooding),
    };
  });

  const bufferedWellheadTH = workingWellheads.reduce((s, h) => s + h.bufferTH, 0);
  const nextOverflowTH = (currentPlant.overflowTH ?? 0) + stepOverflowTH;

  const currentTankTH = Math.max(0, currentPlant.storageTankTH ?? state.storageTherm ?? 0);

  // 3. Dual oscillating markets + transport rovers
  const nextMarkets = evaluateDualMarkets(nextElapsed, currentPlant.markets);
  const autoFollowBestMarket = Boolean(currentPlant.autoFollowBestMarket);
  let effectiveAllocations = currentPlant.marketAllocations;
  if (currentPlant.dispatchPolicy === 'auto' && autoFollowBestMarket) {
    const totalMarketAssigned =
      currentPlant.marketAllocations.west + currentPlant.marketAllocations.east;
    if (totalMarketAssigned > 0) {
      effectiveAllocations = resolveAutoMarketAllocations(nextMarkets, totalMarketAssigned);
    }
  }
  const allReservoirsDepleted = refs.length > 0 && totalRemainingHeat <= 0;
  const hasActiveSupply =
    totalThermalOutput > 0 &&
    refs.some((ref) => {
      const updated = updatedReservoirsById.get(ref.reservoir.id) ?? ref.reservoir;
      return updated.remainingHeat > 0;
    });

  const roverStep = stepTransportRovers(currentPlant.rovers, {
    dt: stepDt,
    wellheadX,
    depotX: currentPlant.depotX,
    wellheadBufferTH: bufferedWellheadTH,
    wellheadCapacityTH,
    wellheads: workingWellheads,
    storageTankTH: currentTankTH,
    storageCapacityTH,
    roverCapacityLevel: currentPlant.roverCapacityLevel,
    hasActiveSupply,
    marketAllocations: effectiveAllocations,
    markets: nextMarkets,
    revenueMultiplier,
  });

  const nextWellheadBufferTH = roverStep.wellheadBufferTH;
  const nextStorageTankTH = roverStep.storageTankTH;
  const mwhExported = roverStep.exportedMWh;
  const revenueDelta = roverStep.revenue;

  // 3b. Per-hole 10s lava flood buffer clock: ticks when no transporter is on the hole while lava rises
  let floodingHoleCount = 0;
  let lavaBackingUp = false;
  let nextFloodTimer = 0;

  const nextWellheads: WellheadExitState[] = roverStep.wellheads.map((wh) => {
    const holeMaxSec = wh.floodMaxSec > 0 ? wh.floodMaxSec : floodMaxSec;
    const holeLoadedTH = roverStep.loadedTHByHoleId.get(wh.id) ?? 0;
    const hasActiveTransporterOnHole =
      roverStep.activelyServedHoleIds.has(wh.id) || holeLoadedTH > 0;
    const holeHasFlow = wh.inflowTH > 0 || wh.overflowTH > 0;
    const holeBackingUp = holeHasFlow && !hasActiveTransporterOnHole;

    if (holeBackingUp) {
      lavaBackingUp = true;
    }

    let timer: number;
    if (holeBackingUp) {
      timer = Math.min(holeMaxSec, Math.max(0, wh.floodTimerSec) + stepDt);
    } else {
      timer = 0;
    }

    const holeFlooding = timer >= holeMaxSec - 1e-6 && holeBackingUp;
    if (holeFlooding) {
      floodingHoleCount += 1;
    }
    if (timer > nextFloodTimer) {
      nextFloodTimer = timer;
    }

    return {
      id: wh.id,
      x: wh.x,
      bufferTH: wh.bufferTH,
      capacityTH: wh.capacityTH,
      floodTimerSec: timer,
      floodMaxSec: holeMaxSec,
      isLavaFlooding: holeFlooding,
    };
  });

  const isLavaFlooding = floodingHoleCount > 0;
  const floodPenaltyDelta = floodingHoleCount * FLOOD_CLEANUP_COST_PER_SECOND * stepDt;
  const nextFloodPenaltyTotal = (currentPlant.floodPenaltyTotal ?? 0) + floodPenaltyDelta;

  const exportCapacityMW = currentPlant.exportCapacityMW || SIMULATION_DEFAULTS.exportCapacityMW;
  const electricalOutputMW = (exchangerOutputTH * MW_PER_TH_PER_SEC) / stepDt;
  const deliveredRateMW = (roverStep.deliveredTH * MW_PER_TH_PER_SEC) / stepDt;
  const hasMarketAllocation =
    effectiveAllocations.west > 0 || effectiveAllocations.east > 0;
  const rawExportRateMW =
    !hasMarketAllocation && roverStep.outboundConvoyMW <= 0
      ? deliveredRateMW
      : Math.max(roverStep.outboundConvoyMW, deliveredRateMW);
  const exportRateMW = Math.min(exportCapacityMW, rawExportRateMW);

  const activeTargetSide: MarketExchangeSide =
    effectiveAllocations.west > 0 && effectiveAllocations.east === 0
      ? 'west'
      : effectiveAllocations.east > 0 && effectiveAllocations.west === 0
        ? 'east'
        : selectTargetMarketSide(nextMarkets, currentPlant.dispatchPolicy);
  const marketPricePerMWh =
    mwhExported > 0
      ? Math.round((revenueDelta / mwhExported) * 10) / 10
      : nextMarkets[activeTargetSide].currentPricePerMWh;

  // 4. Operating costs
  const hasActiveRover = roverStep.rovers.some((r) => r.state !== 'idle');
  const plantWasActiveThisStep = totalThermalOutput > 0 || roverStep.deliveredTH > 0 || hasActiveRover;
  const operatingCostPerSecond =
    plantWasActiveThisStep && activeWellCount > 0
      ? activeWellCount * BASE_OPERATING_COST_PER_SECOND +
        (returnLoopActive ? RETURN_LOOP_OPERATING_COST_PER_SECOND : 0.05)
      : 0;
  const operatingCostDelta = operatingCostPerSecond * stepDt + floodPenaltyDelta;

  const hasDrillingWell = drillResult.wells.some((w) => w.status === 'drilling');
  const hasReamingWell = drillResult.wells.some((w) => Boolean(w.activeReam));
  const hasLavaRisingWell = drillResult.wells.some(
    (w) => w.status === 'active' && (w.lavaFillProgress01 ?? 1) < 1,
  );
  const hasDepletedWell = state.wells.some((w) => w.status === 'depleted');
  const hasCargoInTransit = roverStep.rovers.some((r) => r.cargoTH > 0);
  const isDepletedStop =
    allReservoirsDepleted &&
    nextWellheadBufferTH <= 0 &&
    nextStorageTankTH <= 0 &&
    !hasCargoInTransit;

  let nextOperatingState: PlantOperatingState =
    currentPlant.operatingState === 'idle' &&
    !hasDrillingWell &&
    !hasReamingWell &&
    !hasLavaRisingWell &&
    scanResult.scanCars.length === 0
      ? 'idle'
      : 'running';
  if (nextRoundTimeRemaining <= 0) {
    nextOperatingState = 'completed';
  } else if (
    !hasDrillingWell &&
    !hasReamingWell &&
    !hasLavaRisingWell &&
    ((refs.length > 0 && isDepletedStop) ||
      (refs.length === 0 &&
        hasDepletedWell &&
        nextWellheadBufferTH <= 0 &&
        nextStorageTankTH <= 0 &&
        !hasCargoInTransit))
  ) {
    nextOperatingState = 'depleted';
  }

  // 5. Immutably sync updated reservoirs + diamond bonus claims into parcels and wells
  const baseParcels: Parcel[] = state.parcels.map((parcel) => {
    let changed = false;
    const nextReservoirs = parcel.reservoirs.map((res) => {
      const updated = updatedReservoirsById.get(res.id);
      if (updated) {
        changed = true;
        return updated;
      }
      return res;
    });
    return changed ? { ...parcel, reservoirs: nextReservoirs } : parcel;
  });

  const updatedWells: WellRecord[] = drillResult.wells.map((well) => {
    if (well.status !== 'active' || (well.tappedReservoirIds?.length ?? 0) === 0) {
      return well;
    }
    const wellReservoirs = well.tappedReservoirIds
      .map((id) => updatedReservoirsById.get(id))
      .filter((r): r is Reservoir => Boolean(r));
    if (wellReservoirs.length === 0) return well;
    const allWellResDepleted = wellReservoirs.every((r) => r.remainingHeat <= 0);
    const avgWellResTemp =
      wellReservoirs.reduce((s, r) => s + r.temperature, 0) / wellReservoirs.length;
    return {
      ...well,
      wellheadTempC: Math.round(avgWellResTemp),
      status: allWellResDepleted ? 'depleted' : 'active',
    };
  });
  const nextWells: WellRecord[] = propagateConnectedPipeNetwork(updatedWells);

  const diamondResult = collectDiamondBonusesForWells(
    baseParcels,
    nextWells,
    diamondBonusMultiplier,
  );
  const nextParcels = diamondResult.parcels;
  const diamondBonus = diamondResult.totalBonus;

  const baseActiveReservoir = state.activeReservoir ?? drillResult.newlyActivatedReservoir;
  const nextActiveReservoir = baseActiveReservoir
    ? updatedReservoirsById.get(baseActiveReservoir.id) ?? baseActiveReservoir
    : undefined;

  const nextTotalExportedMWh = (currentPlant.totalExportedMWh ?? state.powerGeneratedMWh ?? 0) + mwhExported;
  const nextTotalRevenue =
    (currentPlant.totalExportRevenue ?? state.salesRevenue ?? 0) + revenueDelta + diamondBonus;

  const thermalDepletionPercent =
    totalStartingHeat > 0
      ? Math.min(100, Math.max(0, Math.round((1 - totalRemainingHeat / totalStartingHeat) * 100)))
      : state.resourceDepletion?.thermalDepletionPercent ?? 0;

  const nextResourceDepletion: ResourceDepletion = {
    ...(state.resourceDepletion ?? {
      thermalDepletionPercent: 0,
      thermalRemainingPercent: 100,
      mineralsDepletionPercent: 0,
      stableGroundDepletionPercent: 0,
      stableGroundRemainingPercent: 100,
    }),
    thermalDepletionPercent,
    thermalRemainingPercent: 100 - thermalDepletionPercent,
  };

  const nextPlant: PlantChainState = {
    wellFlow: network.effectiveWellFlow,
    hotPipe: network.hotPipe,
    heatExchanger: {
      efficiency: network.heatExchanger.efficiency,
      thermalInputTH: exchangerOutputTH,
      electricalOutputMW: Math.round(electricalOutputMW * 10) / 10,
      steamOutputRatio: network.heatExchanger.steamOutputRatio,
      upgradeLevel: exchangerUpgradeLevel,
    },
    storageTankTH: nextStorageTankTH,
    storageCapacityTH,
    exportCapacityMW,
    exportRateMW: Math.round(exportRateMW * 10) / 10,
    exportActive: currentPlant.exportActive,
    marketPricePerMWh,
    totalExportedMWh: nextTotalExportedMWh,
    totalExportRevenue: nextTotalRevenue,
    returnFluidLoop: network.returnFluidLoop,
    operatingState: nextOperatingState,
    roundTimeRemainingSeconds: nextRoundTimeRemaining,
    roundDurationSeconds: currentPlant.roundDurationSeconds,
    depotLevel,
    roverCapacityLevel: currentPlant.roverCapacityLevel,
    dispatchPolicy: currentPlant.dispatchPolicy,
    autoFollowBestMarket,
    markets: nextMarkets,
    rovers: roverStep.rovers,
    scanCars: scanResult.scanCars,
    depotX: currentPlant.depotX,
    rigX: currentPlant.rigX,
    wellheadBufferTH: nextWellheadBufferTH,
    wellheadCapacityTH,
    wellheadX,
    wellheads: nextWellheads,
    marketAllocations: effectiveAllocations,
    overflowTH: nextOverflowTH,
    wellheadFloodTimerSec: nextFloodTimer,
    wellheadFloodMaxSec: floodMaxSec,
    isLavaFlooding,
    floodPenaltyTotal: nextFloodPenaltyTotal,
  };

  const nextTelemetry: PlantTelemetry = {
    temperatureC: Math.round(network.hotPipe.outletTempC),
    powerMW: nextPlant.heatExchanger.electricalOutputMW,
    heatExchangerEfficiency: Math.round(network.heatExchanger.efficiency * 1000) / 1000,
    storageTankLevelTH: Math.round(nextStorageTankTH * 10) / 10,
    storageTankCapacityTH: storageCapacityTH,
    exportRateMW: nextPlant.exportRateMW,
    gridExportPrice: marketPricePerMWh,
    returnFluidLoopFlow: Math.round(network.returnFluidLoop.flow * 10) / 10,
    returnFluidTemperature: Math.round(network.returnFluidLoop.returnTempC),
    closedLoopPressureBar: Math.round(network.returnFluidLoop.pressureBar),
    totalEnergyExportedMWh: Math.round(nextTotalExportedMWh * 1000) / 1000,
    roundTimeRemainingSeconds: nextRoundTimeRemaining,
    thermalDepletionPercent,
  };

  let notice = state.notice;
  if (nextOperatingState === 'completed') {
    notice = 'Round time elapsed. Ready for round settlement.';
  } else if (nextOperatingState === 'depleted') {
    notice = 'All tapped thermal reservoirs depleted. Extraction stopped.';
  } else if (diamondBonus > 0) {
    const names = diamondResult.claims.map((c: DiamondBonusClaim) => c.mineral.name).join(', ');
    notice = `💎 Drilled ${names}! +€${diamondBonus.toLocaleString()} diamond bonus credited!`;
  } else if (
    refs.length === 0 &&
    nextWellheadBufferTH <= 0 &&
    nextStorageTankTH <= 0 &&
    !hasCargoInTransit
  ) {
    notice =
      state.notice ||
      'Scan subsurface or drill a borehole to tap thermal reservoirs.';
  } else if (!returnLoopActive) {
    notice = 'Return fluid pipe disconnected: continuous circulation heavily throttled.';
  } else if (isLavaFlooding) {
    notice = `Lava spilling over at drill hole! -€${FLOOD_CLEANUP_COST_PER_SECOND}/s credit penalty — send transporters!`;
  } else if (nextFloodTimer > 0 && lavaBackingUp) {
    notice = `No transporter at drill hole (${nextFloodTimer.toFixed(1)}s / ${Math.round(floodMaxSec)}s) — spillover penalty incoming!`;
  } else if (stepOverflowTH > 0) {
    notice = 'Drill exit hole buffer full; excess heat vented while vehicles haul.';
  } else if (!hasMarketAllocation) {
    notice = `${nextTelemetry.temperatureC}°C · Exit hole ${Math.round(nextWellheadBufferTH)}/${wellheadCapacityTH} TH · Depot ${nextTelemetry.storageTankLevelTH}/${storageCapacityTH} TH.`;
  } else {
    notice = `${nextTelemetry.temperatureC}°C · ${nextPlant.exportRateMW} MW rover haul · ${nextMarkets[activeTargetSide].name} €${nextMarkets[activeTargetSide].currentPricePerMWh}/MWh.`;
  }

  let nextCash = state.cash + revenueDelta - operatingCostDelta;
  let nextLedger: LedgerEntry[] = state.ledger ?? [];
  if (diamondBonus > 0) {
    for (const claim of diamondResult.claims) {
      nextCash += claim.bonusCash;
      nextLedger = [
        ...nextLedger,
        {
          kind: 'revenue',
          category: 'sale',
          amount: claim.bonusCash,
          balanceAfter: Math.round(nextCash * 100) / 100,
          detail: `${claim.mineral.name} drilled by ${claim.wellName} (+€${claim.bonusCash.toLocaleString()} bonus)`,
          timestampSeconds: Math.round(nextElapsed * 10) / 10,
        },
      ];
    }
  }

  const existingTelemetry = state.telemetryHistory ?? [];
  const lastSample = existingTelemetry[existingTelemetry.length - 1];
  const shouldRecordTelemetry =
    !lastSample ||
    nextElapsed - lastSample.tSec >= 5 - 1e-6 ||
    nextRoundTimeRemaining <= 0;
  const nextTelemetryHistory: ShiftTelemetrySample[] = shouldRecordTelemetry
    ? [
        ...existingTelemetry,
        {
          tSec: Math.round(nextElapsed * 10) / 10,
          cash: Math.round(nextCash * 100) / 100,
          revenue: Math.round(nextTotalRevenue * 100) / 100,
          westPrice: nextMarkets.west.currentPricePerMWh,
          eastPrice: nextMarkets.east.currentPricePerMWh,
          storedTH: Math.round(nextStorageTankTH * 10) / 10,
          spillPenaltyTotal: Math.round(nextFloodPenaltyTotal * 100) / 100,
        },
      ].slice(-150)
    : existingTelemetry;

  return {
    ...state,
    parcels: nextParcels,
    wells: nextWells,
    discoveredReservoirIds: drillResult.discoveredReservoirIds,
    activeReservoir: nextActiveReservoir,
    startingHeat: totalStartingHeat || state.startingHeat,
    remainingHeat: refs.length > 0 ? totalRemainingHeat : state.remainingHeat,
    plant: nextPlant,
    plantTelemetry: nextTelemetry,
    resourceDepletion: nextResourceDepletion,
    storageTherm: nextStorageTankTH,
    storageCapacity: storageCapacityTH,
    pipeFlow: network.hotPipe.flow,
    pipeHeatLoss: network.hotPipe.heatLoss,
    pipeOutletTemperature: network.hotPipe.outletTempC,
    lastOutput: exchangerOutputTH,
    elapsedSeconds: nextElapsed,
    currentPrice: marketPricePerMWh,
    salesRevenue: nextTotalRevenue,
    cash: nextCash,
    ledger: nextLedger,
    costs: {
      ...state.costs,
      operating: state.costs.operating + operatingCostDelta,
    },
    powerGeneratedMWh: nextTotalExportedMWh,
    scanCars: scanResult.scanCars,
    echoScans: scanResult.echoScans,
    rovers: roverStep.rovers,
    markets: nextMarkets,
    marketAllocations: effectiveAllocations,
    depotLevel,
    roverCapacityLevel: currentPlant.roverCapacityLevel,
    telemetryHistory: nextTelemetryHistory,
    notice,
  };
}

/**
 * Deterministic, frame-rate-independent simulation step for Geothermal Power Plant Ops.
 * Advances: live drilling + scan cars -> well extraction -> hot pipe -> heat exchanger ->
 * thermal depot -> transport rovers -> dual dynamic markets + return pipe.
 */
export function updateSimulation(deltaTime: number, state: GameState): GameState {
  if (!Number.isFinite(deltaTime) || deltaTime <= 0) {
    return state;
  }

  if (state.phase === 'drill') {
    if (state.isPaused || state.speed === 0) {
      return state;
    }
    let remaining = deltaTime * state.speed;
    let next = state;
    while (remaining > 1e-9) {
      const subDt = Math.min(SIM_MAX_SUBSTEP_SECONDS, remaining);
      const stepped = stepDrillPhaseOnly(subDt, next);
      if (stepped === next) return next;
      next = stepped;
      remaining -= subDt;
    }
    return next;
  }

  if (state.phase !== 'operate' && state.phase !== 'production') {
    return state;
  }

  const currentPlant = resolveCurrentPlant(state);

  if (currentPlant.operatingState === 'completed' || currentPlant.roundTimeRemainingSeconds <= 0) {
    return state;
  }

  if (state.isPaused || state.speed === 0) {
    if (currentPlant.operatingState === 'paused' || currentPlant.operatingState === 'depleted') {
      return state;
    }
    return {
      ...state,
      plant: {
        ...currentPlant,
        operatingState: 'paused',
      },
    };
  }

  const rawDt = deltaTime * state.speed;
  let remaining = Math.min(rawDt, Math.max(0, currentPlant.roundTimeRemainingSeconds));
  if (remaining <= 0) {
    return state;
  }

  let next = state;
  while (remaining > 0) {
    const subDt = Math.min(SIM_MAX_SUBSTEP_SECONDS, remaining);
    const stepped = stepOperateSingle(subDt, next);
    next = stepped;
    remaining -= subDt;
    if (next.plant.operatingState === 'completed') {
      break;
    }
  }

  if (next.plant.operatingState === 'completed') {
    return {
      ...next,
      settlement: settleGameState(next),
    };
  }

  return next;
}
