import type { GameState } from '../game/types';
import {
  DEPOT_UPGRADE_TIERS,
  LAVA_RISE_DURATION_SECONDS,
  ROVER_UPGRADE_TIERS,
  SIMULATION_DEFAULTS,
} from './constants';
import { advanceWellDrilling, performUndergroundEchoScan } from './drilling';
import {
  calculateElectricityExport,
  cloneDualMarketDefaults,
  evaluateDualMarkets,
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
  TransportRoverDuty,
  TransportRoverEntity,
  WellRecord,
} from './types';

export const MW_PER_TH_PER_SEC = 108;
export const BASE_OPERATING_COST_PER_SECOND = 0.15;
export const RETURN_LOOP_OPERATING_COST_PER_SECOND = 0.05;
export const ROVER_MIN_DISPATCH_LOAD_FRACTION = 0.25;
export const WELLHEAD_FLOOD_BUFFER_SECONDS = SIMULATION_DEFAULTS.wellheadFloodBufferSeconds;
export const WELLHEAD_FLOOD_WARN_RATIO = SIMULATION_DEFAULTS.wellheadFloodWarnRatio;
export const FLOOD_CLEANUP_COST_PER_SECOND = 1.25;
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
  depotX?: number;
}

export function getDepotUpgradeTier(level: number): DepotUpgradeTier {
  const clamped = Math.max(
    1,
    Math.min(DEPOT_UPGRADE_TIERS.length, Math.floor(Number.isFinite(level) ? level : 1)),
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
  const depotLevel = options?.depotLevel ?? 1;
  const roverCapacityLevel = options?.roverCapacityLevel ?? 1;
  const dispatchPolicy: DispatchPolicy = options?.dispatchPolicy ?? 'auto';
  const depotX = options?.depotX ?? SIMULATION_DEFAULTS.depotX;
  const wellheadX = options?.wellheadX ?? SIMULATION_DEFAULTS.wellHeadStartPoint.x;
  const wellheadCapacityTH =
    options?.wellheadCapacityTH ?? SIMULATION_DEFAULTS.wellheadCapacityTH;
  const marketAllocations = normalizeMarketAllocations(options?.marketAllocations);
  const markets = cloneDualMarketDefaults();
  const initialRover = createTransportRover(
    'rover-1',
    'Hauler-1',
    depotX,
    roverCapacityLevel,
    markets,
    'depot',
  );
  const rovers = reconcileRoverDuties([initialRover], marketAllocations);
  const storageCapacityTH =
    options?.storageCapacityTH ?? getDepotUpgradeTier(depotLevel).storageCapacityTH;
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
    markets,
    rovers,
    scanCars: [],
    depotX,
    wellheadBufferTH: 0,
    wellheadCapacityTH,
    wellheadX,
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
}

function collectTappedReservoirs(state: GameState, wells: WellRecord[]): {
  refs: TappedReservoirRef[];
  activeWellCount: number;
} {
  const ownedIds = new Set<string>(state.ownedParcelIds ?? []);
  if (state.ownedParcelId) {
    ownedIds.add(state.ownedParcelId);
  }

  const flowByReservoirId = new Map<string, number>();
  let activeWellCount = 0;

  for (const well of wells) {
    if (well.status === 'active' && (well.lavaFillProgress01 ?? 1) >= 1) {
      const tapped = well.tappedReservoirIds ?? [];
      if (tapped.length > 0) {
        activeWellCount += 1;
        const perReservoirFlow =
          well.flowContribution > 0 ? well.flowContribution / tapped.length : Infinity;
        for (const resId of tapped) {
          flowByReservoirId.set(resId, (flowByReservoirId.get(resId) ?? 0) + perReservoirFlow);
        }
      }
    }
  }

  // Fallback for legacy single-well state without WellRecord entries
  if (flowByReservoirId.size === 0 && wells.length === 0) {
    const fallbackIds = new Set<string>(state.discoveredReservoirIds ?? []);
    if (state.activeReservoir) {
      fallbackIds.add(state.activeReservoir.id);
    }
    if (fallbackIds.size > 0) {
      activeWellCount = 1;
      for (const id of fallbackIds) {
        flowByReservoirId.set(id, Infinity);
      }
    }
  }

  const refs: TappedReservoirRef[] = [];
  state.parcels.forEach((parcel, parcelIndex) => {
    if (ownedIds.size > 0 && !ownedIds.has(parcel.id)) return;
    parcel.reservoirs.forEach((reservoir, reservoirIndex) => {
      if (flowByReservoirId.has(reservoir.id)) {
        const latestReservoir =
          state.activeReservoir && state.activeReservoir.id === reservoir.id
            ? state.activeReservoir
            : reservoir;
        const requested = flowByReservoirId.get(reservoir.id) ?? latestReservoir.flowPotential;
        const cappedRequested = Number.isFinite(requested)
          ? requested
          : latestReservoir.flowPotential;
        refs.push({
          parcelIndex,
          reservoirIndex,
          reservoir: latestReservoir,
          requestedFlow: Math.max(0, Math.min(cappedRequested, latestReservoir.flowPotential)),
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
    });
  }

  return { refs, activeWellCount };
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
  const discoveredSet = new Set<string>(state.discoveredReservoirIds ?? []);
  let newlyActivatedReservoir: Reservoir | undefined;
  let changed = false;

  const nextWells = wells.map((well) => {
    if (well.status === 'active' && (well.lavaFillProgress01 ?? 1) < 1) {
      changed = true;
      const cur = well.lavaFillProgress01 ?? 0;
      const nextFill = Math.min(1, cur + dt / LAVA_RISE_DURATION_SECONDS);
      return {
        ...well,
        lavaFillProgress01: nextFill,
      };
    }

    if (well.status !== 'drilling') return well;
    const parcel = findParcelForWell(state, well);
    if (!parcel) return well;
    changed = true;
    const updated = advanceWellDrilling(well, parcel, dt, drillSpeedLevel);
    if (updated.status !== 'drilling') {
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

  return {
    wells: changed ? nextWells : wells,
    discoveredReservoirIds: Array.from(discoveredSet),
    newlyActivatedReservoir,
  };
}

const VALID_SCAN_CAR_STATES = new Set(['driving', 'scanning', 'patrolling', 'idle']);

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
): { scanCars: ScanCarEntity[]; echoScans: EchoScanRecord[] } {
  if (scanCars.length === 0) {
    return { scanCars, echoScans: existingEchoScans };
  }

  const minX = 6;
  const maxX = 94;
  const speed = SIMULATION_DEFAULTS.scanCarSpeedUnitsPerSec;
  const cooldown = SIMULATION_DEFAULTS.scanCarCooldownSec;
  const pulseDuration = Math.max(0.1, SIMULATION_DEFAULTS.scanCarPulseDurationSec);
  const addedScans: EchoScanRecord[] = [];

  const nextScanCars = scanCars.map((rawCar, idx) => {
    const car = sanitizeScanCarEntity(rawCar, idx);

    if (car.state === 'driving') {
      const clampedTarget = Math.max(4, Math.min(96, car.targetX));
      const dist = Math.abs(clampedTarget - car.x);
      const step = speed * dt;
      const dir: 1 | -1 = clampedTarget >= car.x ? 1 : -1;

      if (step >= dist) {
        return {
          ...car,
          x: clampedTarget,
          targetX: clampedTarget,
          patrolDir: dir,
          state: 'scanning' as const,
          pulseProgress: 0,
          scanCooldownSec: 0,
        };
      }
      return {
        ...car,
        x: Math.round((car.x + dir * step) * 100) / 100,
        targetX: clampedTarget,
        patrolDir: dir,
      };
    }

    if (car.state === 'patrolling') {
      const nextCooldown = Math.max(0, car.scanCooldownSec - dt);
      let nextDir: 1 | -1 = car.patrolDir === -1 ? -1 : 1;
      let nextX = car.x + nextDir * speed * dt;

      if (nextX >= maxX) {
        nextX = maxX;
        nextDir = -1;
      } else if (nextX <= minX) {
        nextX = minX;
        nextDir = 1;
      }

      const roundedX = Math.round(nextX * 100) / 100;
      const nextTarget = nextDir === 1 ? maxX : minX;

      if (nextCooldown <= 0) {
        return {
          ...car,
          x: roundedX,
          targetX: nextTarget,
          patrolDir: nextDir,
          state: 'scanning' as const,
          pulseProgress: 0,
          scanCooldownSec: cooldown,
        };
      }

      return {
        ...car,
        x: roundedX,
        targetX: nextTarget,
        patrolDir: nextDir,
        scanCooldownSec: nextCooldown,
      };
    }

    if (car.state === 'scanning') {
      const nextPulse = Math.min(1, car.pulseProgress + dt / pulseDuration);
      if (nextPulse < 1) {
        return {
          ...car,
          pulseProgress: nextPulse,
        };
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
            radiusX: SIMULATION_DEFAULTS.scanCarEchoRadiusX,
            detectionScale: SCAN_CAR_LIVE_DETECTION_SCALE,
          },
        );
        addedScans.push(scan);
      }

      const resumePatrol = car.scanCooldownSec > 0;
      if (resumePatrol) {
        return {
          ...car,
          state: 'patrolling' as const,
          pulseProgress: 0,
          scanCooldownSec: cooldown,
          totalScansDone: car.totalScansDone + 1,
        };
      }

      const queue = car.pendingScanTargets ?? [];
      if (queue.length > 0) {
        const [nextTargetX, ...restTargets] = queue;
        const clampedNext = Math.max(6, Math.min(94, nextTargetX));
        return {
          ...car,
          targetX: clampedNext,
          patrolDir: clampedNext >= car.x ? (1 as const) : (-1 as const),
          state: 'driving' as const,
          pulseProgress: 0,
          scanCooldownSec: 0,
          pendingScanTargets: restTargets,
          totalScansDone: car.totalScansDone + 1,
        };
      }

      return {
        ...car,
        state: 'idle' as const,
        pulseProgress: 0,
        scanCooldownSec: 0,
        pendingScanTargets: [],
        totalScansDone: car.totalScansDone + 1,
      };
    }

    return car;
  });

  return {
    scanCars: nextScanCars,
    echoScans: addedScans.length > 0 ? [...existingEchoScans, ...addedScans] : existingEchoScans,
  };
}

interface RoverStepResult {
  rovers: TransportRoverEntity[];
  wellheadBufferTH: number;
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
    storageTankTH: number;
    storageCapacityTH: number;
    roverCapacityLevel: number;
    hasActiveSupply: boolean;
    marketAllocations: { west: number; east: number };
    markets: { west: MarketExchangeHub; east: MarketExchangeHub };
  },
): RoverStepResult {
  const tier = getRoverUpgradeTier(params.roverCapacityLevel);
  const reconciled = reconcileRoverDuties(rovers, params.marketAllocations);
  let wellheadTH = Math.max(0, params.wellheadBufferTH);
  let tankTH = Math.max(0, params.storageTankTH);
  const storageCapacityTH = Math.max(0, params.storageCapacityTH);
  let exportedMWh = 0;
  let revenue = 0;
  let deliveredTH = 0;
  let outboundConvoyMW = 0;

  const isCoLocated = Math.abs(params.wellheadX - params.depotX) <= 0.01;

  const addConvoyMW = (cargoTH: number, speedUnitsPerSec: number, targetHub: MarketExchangeHub) => {
    const legDist = Math.max(1, Math.abs(targetHub.x - params.wellheadX));
    const legSec = legDist / Math.max(1, speedUnitsPerSec);
    outboundConvoyMW += (cargoTH * MW_PER_TH_PER_SEC) / legSec;
  };

  /** Load primarily from wellheadBufferTH, then top up from depot or queue to_depot_load. */
  const resolveMarketLoadAtWellhead = (
    rover: TransportRoverEntity,
    duty: MarketExchangeSide,
  ): TransportRoverEntity => {
    const minDispatchTH = Math.min(
      rover.capacityTH,
      Math.max(1, rover.capacityTH * ROVER_MIN_DISPATCH_LOAD_FRACTION),
    );
    const availableWithDepot = rover.cargoTH + wellheadTH + tankTH;
    const canMeetMinFromWellhead = rover.cargoTH + wellheadTH >= minDispatchTH - 1e-6;
    const canMeetMinWithDepot = tankTH > 0 && availableWithDepot >= minDispatchTH - 1e-6;

    if (params.hasActiveSupply && !canMeetMinFromWellhead && !canMeetMinWithDepot) {
      return {
        ...rover,
        x: params.wellheadX,
        targetSide: duty,
        state: 'idle',
        cargoTH: rover.cargoTH,
      };
    }

    const takeExit = Math.min(Math.max(0, rover.capacityTH - rover.cargoTH), wellheadTH);
    wellheadTH = Math.max(0, wellheadTH - takeExit);
    let nextCargo = rover.cargoTH + takeExit;

    if (nextCargo < rover.capacityTH && tankTH > 0) {
      if (isCoLocated) {
        const takeDepot = Math.min(rover.capacityTH - nextCargo, tankTH);
        tankTH = Math.max(0, tankTH - takeDepot);
        nextCargo += takeDepot;
      } else if (!params.hasActiveSupply || nextCargo + tankTH >= minDispatchTH - 1e-6) {
        return {
          ...rover,
          x: params.wellheadX,
          targetSide: duty,
          state: 'to_depot_load',
          cargoTH: nextCargo,
        };
      }
    }

    const readyToDepart = params.hasActiveSupply
      ? nextCargo >= minDispatchTH - 1e-6
      : nextCargo > 0;

    if (readyToDepart) {
      addConvoyMW(nextCargo, rover.speedUnitsPerSec, params.markets[duty]);
      return {
        ...rover,
        x: params.wellheadX,
        targetSide: duty,
        state: 'outbound',
        cargoTH: nextCargo,
      };
    }

    return {
      ...rover,
      x: params.wellheadX,
      targetSide: duty,
      state: 'idle',
      cargoTH: nextCargo,
    };
  };

  /** Load from wellheadBufferTH into depot-bound vehicle when depot has free space. */
  const resolveDepotLoadAtWellhead = (rover: TransportRoverEntity): TransportRoverEntity => {
    const depotSpace = Math.max(0, storageCapacityTH - tankTH);
    const minDepotBatchTH = Math.min(
      rover.capacityTH,
      depotSpace,
      Math.max(10, rover.capacityTH * 0.2),
    );
    const potentialCargo = rover.cargoTH + Math.min(wellheadTH, depotSpace);
    const readyToBatch =
      !params.hasActiveSupply ||
      potentialCargo >= minDepotBatchTH - 1e-6 ||
      wellheadTH >= params.wellheadCapacityTH * 0.85;

    if (params.hasActiveSupply && depotSpace > 0 && !readyToBatch) {
      return {
        ...rover,
        x: params.wellheadX,
        state: 'idle',
        cargoTH: rover.cargoTH,
      };
    }

    const takeExit = Math.min(Math.max(0, rover.capacityTH - rover.cargoTH), wellheadTH, depotSpace);
    wellheadTH = Math.max(0, wellheadTH - takeExit);
    const nextCargo = rover.cargoTH + takeExit;

    if (nextCargo > 0) {
      if (isCoLocated) {
        const deposit = Math.min(nextCargo, Math.max(0, storageCapacityTH - tankTH));
        tankTH += deposit;
        const leftover = Math.max(0, nextCargo - deposit);
        return {
          ...rover,
          x: params.depotX,
          state: leftover > 0 ? 'to_depot_store' : 'idle',
          cargoTH: leftover,
        };
      }
      return {
        ...rover,
        x: params.wellheadX,
        state: 'to_depot_store',
        cargoTH: nextCargo,
      };
    }

    return {
      ...rover,
      x: params.wellheadX,
      state: 'idle',
      cargoTH: 0,
    };
  };

  const nextRovers = reconciled.map((rawRover) => {
    const capacityTH = Math.max(rawRover.capacityTH, tier.capacityTH);
    const speedUnitsPerSec = Math.max(rawRover.speedUnitsPerSec, tier.speedUnitsPerSec);
    const duty: TransportRoverDuty = rawRover.duty ?? 'depot';
    const rover: TransportRoverEntity =
      capacityTH !== rawRover.capacityTH || speedUnitsPerSec !== rawRover.speedUnitsPerSec
        ? { ...rawRover, capacityTH, speedUnitsPerSec, duty }
        : rawRover;
    const moveDist = rover.speedUnitsPerSec * params.dt;

    // 1. Outbound market delivery finishes regardless of duty change mid-flight
    if (rover.state === 'outbound') {
      const targetHub = params.markets[rover.targetSide];
      const move = moveRoverToward(rover.x, targetHub.x, moveDist);

      if (move.arrived) {
        const powerFactor = rover.cargoTH * MW_PER_TH_PER_SEC;
        const sale = calculateElectricityExport(powerFactor, 1, targetHub.currentPricePerMWh);
        exportedMWh += sale.mwhExported;
        revenue += sale.revenue;
        deliveredTH += rover.cargoTH;

        const ret = moveRoverToward(targetHub.x, params.wellheadX, move.leftoverDist);
        return {
          ...rover,
          x: ret.x,
          state: ret.arrived ? ('idle' as const) : ('returning' as const),
          cargoTH: 0,
          tripsCompleted: rover.tripsCompleted + 1,
          totalRevenueEarned: rover.totalRevenueEarned + sale.revenue,
        };
      }

      addConvoyMW(rover.cargoTH, rover.speedUnitsPerSec, targetHub);
      return {
        ...rover,
        x: move.x,
      };
    }

    // 2. Returning to wellheadX
    if (rover.state === 'returning') {
      const move = moveRoverToward(rover.x, params.wellheadX, moveDist);
      if (move.arrived) {
        return {
          ...rover,
          x: params.wellheadX,
          state: 'idle' as const,
        };
      }
      return {
        ...rover,
        x: move.x,
      };
    }

    // 3. Market-bound duty ('west' | 'east')
    if (duty === 'west' || duty === 'east') {
      const minDispatchTH = Math.min(
        rover.capacityTH,
        Math.max(1, rover.capacityTH * ROVER_MIN_DISPATCH_LOAD_FRACTION),
      );
      if (rover.state === 'to_depot_load') {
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
          addConvoyMW(nextCargo, rover.speedUnitsPerSec, params.markets[duty]);
          return {
            ...rover,
            x: params.depotX,
            targetSide: duty,
            state: 'outbound' as const,
            cargoTH: nextCargo,
          };
        }
        if (isCoLocated) {
          return { ...rover, x: params.wellheadX, targetSide: duty, state: 'idle' as const, cargoTH: nextCargo };
        }
        return { ...rover, x: params.depotX, targetSide: duty, state: 'to_wellhead' as const, cargoTH: nextCargo };
      }

      if (rover.state === 'to_depot_store') {
        // Switched from depot to market mid-haul: redirect cargo to market (top up if depot has stock)
        if (rover.cargoTH < rover.capacityTH && tankTH > 0) {
          return { ...rover, targetSide: duty, state: 'to_depot_load' as const };
        }
        const readyToRedirect = params.hasActiveSupply
          ? rover.cargoTH >= minDispatchTH - 1e-6
          : rover.cargoTH > 0;
        if (readyToRedirect) {
          addConvoyMW(rover.cargoTH, rover.speedUnitsPerSec, params.markets[duty]);
          return { ...rover, targetSide: duty, state: 'outbound' as const };
        }
      }

      // 'idle' or 'to_wellhead'
      if (Math.abs(rover.x - params.wellheadX) > 0.01) {
        const move = moveRoverToward(rover.x, params.wellheadX, moveDist);
        if (!move.arrived) {
          return { ...rover, x: move.x, targetSide: duty, state: 'to_wellhead' as const };
        }
      }
      return resolveMarketLoadAtWellhead(rover, duty);
    }

    // 4. Local Depot fallback duty ('depot')
    if (rover.state === 'to_depot_store' || (rover.state === 'to_depot_load' && rover.cargoTH > 0)) {
      const move = moveRoverToward(rover.x, params.depotX, moveDist);
      if (!move.arrived) {
        return { ...rover, x: move.x, state: 'to_depot_store' as const };
      }
      const depotSpace = Math.max(0, storageCapacityTH - tankTH);
      const deposit = Math.min(rover.cargoTH, depotSpace);
      tankTH += deposit;
      const leftover = Math.max(0, rover.cargoTH - deposit);
      if (leftover > 0) {
        return { ...rover, x: params.depotX, cargoTH: leftover, state: 'to_depot_store' as const };
      }
      if (isCoLocated) {
        return { ...rover, x: params.wellheadX, cargoTH: 0, state: 'idle' as const };
      }
      return { ...rover, x: params.depotX, cargoTH: 0, state: 'to_wellhead' as const };
    }

    // 'idle', 'to_wellhead', or empty 'to_depot_load'
    if (Math.abs(rover.x - params.wellheadX) > 0.01) {
      const move = moveRoverToward(rover.x, params.wellheadX, moveDist);
      if (!move.arrived) {
        return { ...rover, x: move.x, state: 'to_wellhead' as const };
      }
    }
    return resolveDepotLoadAtWellhead(rover);
  });

  return {
    rovers: nextRovers,
    wellheadBufferTH: wellheadTH,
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
    depotLevel: state.depotLevel ?? 1,
    roverCapacityLevel: state.roverCapacityLevel ?? 1,
    marketAllocations: state.marketAllocations,
  });

  const depotLevel = Math.max(base.depotLevel ?? 1, state.depotLevel ?? 1);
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

  return {
    ...base,
    depotLevel,
    roverCapacityLevel,
    dispatchPolicy: base.dispatchPolicy ?? 'auto',
    markets,
    rovers,
    scanCars,
    depotX,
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
    (w) => w.status === 'drilling' || (w.status === 'active' && (w.lavaFillProgress01 ?? 1) < 1),
  );
  const hasScanCars = currentPlant.scanCars.length > 0;
  if (!hasDrillingOrRising && !hasScanCars) {
    return state;
  }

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
  );

  const nextActiveReservoir = state.activeReservoir ?? drillResult.newlyActivatedReservoir;
  const nextWellheadX = resolveWellheadX(drillResult.wells, currentPlant.wellheadX);

  return {
    ...state,
    wells: drillResult.wells,
    discoveredReservoirIds: drillResult.discoveredReservoirIds,
    activeReservoir: nextActiveReservoir,
    scanCars: scanResult.scanCars,
    echoScans: scanResult.echoScans,
    elapsedSeconds: nextElapsed,
    plant: {
      ...currentPlant,
      wellheadX: nextWellheadX,
      scanCars: scanResult.scanCars,
    },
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
  const drillResult = stepLiveDrillingWells(state, state.wells ?? [], stepDt);
  const ownedParcel = findPrimaryOwnedParcel(state);
  const scanResult = stepScanCarEntities(
    currentPlant.scanCars,
    ownedParcel,
    stepDt,
    state.seed ?? 42,
    nextElapsed,
    state.echoScans ?? [],
  );

  // 2. Reservoir extraction -> hot pipe -> heat exchanger -> thermal depot
  const returnLoopActive = state.returnFluidLoopActive ?? currentPlant.returnFluidLoop.active;
  const circulationFactor = returnLoopActive ? 1 : 0.15;

  const { refs, activeWellCount } = collectTappedReservoirs(state, drillResult.wells);
  const updatedReservoirsById = new Map<string, Reservoir>();

  let totalRawWellFlow = 0;
  let totalFluidFlow = 0;
  let totalThermalOutput = 0;
  let totalStartingHeat = 0;
  let totalRemainingHeat = 0;

  for (const ref of refs) {
    totalStartingHeat += ref.reservoir.initialHeat;
    const requestedForStep = ref.requestedFlow * circulationFactor;
    const prod = produceFromReservoir(ref.reservoir, {
      flowRate: requestedForStep,
      seconds: stepDt,
    });
    updatedReservoirsById.set(ref.reservoir.id, prod.reservoir);
    totalRemainingHeat += prod.reservoir.remainingHeat;

    totalRawWellFlow += ref.reservoir.remainingHeat > 0 || prod.thermalOutput > 0 ? ref.requestedFlow : 0;
    totalFluidFlow += prod.fluidFlow;
    totalThermalOutput += prod.thermalOutput;
  }

  const weightDenom = refs.reduce((sum, ref) => {
    const res = updatedReservoirsById.get(ref.reservoir.id) ?? ref.reservoir;
    const flowUsed = res.remainingHeat > 0 ? Math.max(0.001, ref.requestedFlow * circulationFactor) : 0;
    return sum + flowUsed;
  }, 0);

  const avgWellTempC =
    totalFluidFlow > 0
      ? refs.reduce((sum, ref) => {
          const res = updatedReservoirsById.get(ref.reservoir.id) ?? ref.reservoir;
          return sum + deriveReservoirTemperature(res) * ref.requestedFlow * circulationFactor;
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
          return sum + res.pressure * (res.remainingHeat > 0 ? Math.max(0.001, ref.requestedFlow * circulationFactor) : 0);
        }, 0) / weightDenom
      : refs[0]?.reservoir.pressure ?? 60;

  const pipeType = currentPlant.hotPipe.type ?? state.pipeType ?? 'basic';
  const pipeLength = currentPlant.hotPipe.length || state.networkLength || 0;
  const exchangerUpgradeLevel = state.upgrades?.exchanger ?? currentPlant.heatExchanger.upgradeLevel ?? 0;

  const network = evaluateCirculationNetwork({
    wellFlow: totalRawWellFlow,
    wellheadTempC: avgWellTempC,
    hotPipeType: pipeType,
    hotPipeLength: pipeLength,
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

  const depotLevel = currentPlant.depotLevel;
  const tierCapacityTH = getDepotUpgradeTier(depotLevel).storageCapacityTH;
  const storageCapacityTH =
    depotLevel > 1
      ? Math.max(currentPlant.storageCapacityTH, tierCapacityTH)
      : currentPlant.storageCapacityTH || state.storageCapacity || tierCapacityTH;

  const wellheadX = resolveWellheadX(drillResult.wells, currentPlant.wellheadX);
  const wellheadCapacityTH =
    currentPlant.wellheadCapacityTH > 0
      ? currentPlant.wellheadCapacityTH
      : SIMULATION_DEFAULTS.wellheadCapacityTH;
  const currentWellheadTH = Math.max(0, currentPlant.wellheadBufferTH ?? 0);
  const rawWellheadTH = currentWellheadTH + exchangerOutputTH;
  const stepOverflowTH = Math.max(0, rawWellheadTH - wellheadCapacityTH);
  const bufferedWellheadTH = Math.min(wellheadCapacityTH, Math.max(0, rawWellheadTH));
  const nextOverflowTH = (currentPlant.overflowTH ?? 0) + stepOverflowTH;

  const currentTankTH = Math.max(0, currentPlant.storageTankTH ?? state.storageTherm ?? 0);

  // 3. Dual oscillating markets + transport rovers
  const nextMarkets = evaluateDualMarkets(nextElapsed, currentPlant.markets);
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
    storageTankTH: currentTankTH,
    storageCapacityTH,
    roverCapacityLevel: currentPlant.roverCapacityLevel,
    hasActiveSupply,
    marketAllocations: currentPlant.marketAllocations,
    markets: nextMarkets,
  });

  const nextWellheadBufferTH = roverStep.wellheadBufferTH;
  const nextStorageTankTH = roverStep.storageTankTH;
  const mwhExported = roverStep.exportedMWh;
  const revenueDelta = roverStep.revenue;

  // 3b. Wellhead lava flood buffer clock (10s grace while lava backs up at drill exit hole)
  const floodMaxSec =
    currentPlant.wellheadFloodMaxSec > 0
      ? currentPlant.wellheadFloodMaxSec
      : WELLHEAD_FLOOD_BUFFER_SECONDS;
  const floodWarnThresholdTH = wellheadCapacityTH * WELLHEAD_FLOOD_WARN_RATIO;
  const prevFloodTimer = Math.max(0, currentPlant.wellheadFloodTimerSec ?? 0);
  const lavaBackingUp =
    (nextWellheadBufferTH >= floodWarnThresholdTH && exchangerOutputTH > 0) ||
    stepOverflowTH > 0;
  let nextFloodTimer: number;
  if (lavaBackingUp) {
    nextFloodTimer = Math.min(floodMaxSec, prevFloodTimer + stepDt);
  } else if (prevFloodTimer > 0) {
    // Transporter cleared enough lava (or inflow stopped): clock slowly ticks back down to 0
    const drainRate = nextWellheadBufferTH < floodWarnThresholdTH * 0.35 ? 1.5 : 1.0;
    nextFloodTimer = Math.max(0, prevFloodTimer - stepDt * drainRate);
  } else {
    nextFloodTimer = 0;
  }
  const isLavaFlooding = nextFloodTimer >= floodMaxSec - 1e-6 && lavaBackingUp;
  const floodPenaltyDelta = isLavaFlooding ? FLOOD_CLEANUP_COST_PER_SECOND * stepDt : 0;
  const nextFloodPenaltyTotal = (currentPlant.floodPenaltyTotal ?? 0) + floodPenaltyDelta;

  const exportCapacityMW = currentPlant.exportCapacityMW || SIMULATION_DEFAULTS.exportCapacityMW;
  const electricalOutputMW = (exchangerOutputTH * MW_PER_TH_PER_SEC) / stepDt;
  const deliveredRateMW = (roverStep.deliveredTH * MW_PER_TH_PER_SEC) / stepDt;
  const hasMarketAllocation =
    currentPlant.marketAllocations.west > 0 || currentPlant.marketAllocations.east > 0;
  const rawExportRateMW =
    !hasMarketAllocation && roverStep.outboundConvoyMW <= 0
      ? deliveredRateMW
      : Math.max(roverStep.outboundConvoyMW, deliveredRateMW);
  const exportRateMW = Math.min(exportCapacityMW, rawExportRateMW);

  const activeTargetSide: MarketExchangeSide =
    currentPlant.marketAllocations.west > 0 && currentPlant.marketAllocations.east === 0
      ? 'west'
      : currentPlant.marketAllocations.east > 0 && currentPlant.marketAllocations.west === 0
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
    !hasLavaRisingWell &&
    scanResult.scanCars.length === 0
      ? 'idle'
      : 'running';
  if (nextRoundTimeRemaining <= 0) {
    nextOperatingState = 'completed';
  } else if (
    !hasDrillingWell &&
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

  // 5. Immutably sync updated reservoirs into parcels and wells
  const nextParcels: Parcel[] = state.parcels.map((parcel) => {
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

  const nextWells: WellRecord[] = drillResult.wells.map((well) => {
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

  const baseActiveReservoir = state.activeReservoir ?? drillResult.newlyActivatedReservoir;
  const nextActiveReservoir = baseActiveReservoir
    ? updatedReservoirsById.get(baseActiveReservoir.id) ?? baseActiveReservoir
    : undefined;

  const nextTotalExportedMWh = (currentPlant.totalExportedMWh ?? state.powerGeneratedMWh ?? 0) + mwhExported;
  const nextTotalRevenue = (currentPlant.totalExportRevenue ?? state.salesRevenue ?? 0) + revenueDelta;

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
    markets: nextMarkets,
    rovers: roverStep.rovers,
    scanCars: scanResult.scanCars,
    depotX: currentPlant.depotX,
    wellheadBufferTH: nextWellheadBufferTH,
    wellheadCapacityTH,
    wellheadX,
    marketAllocations: currentPlant.marketAllocations,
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
    notice = 'Lava flooding out at the drill hole! Send transport vehicles to haul it away!';
  } else if (nextFloodTimer > 0 && lavaBackingUp) {
    notice = `Lava rising at drill hole (${nextFloodTimer.toFixed(1)}s / ${Math.round(floodMaxSec)}s) — send transporters!`;
  } else if (stepOverflowTH > 0) {
    notice = 'Drill exit hole buffer full; excess heat vented while vehicles haul.';
  } else if (!hasMarketAllocation) {
    notice = `${nextTelemetry.temperatureC}°C · Exit hole ${Math.round(nextWellheadBufferTH)}/${wellheadCapacityTH} TH · Depot ${nextTelemetry.storageTankLevelTH}/${storageCapacityTH} TH.`;
  } else {
    notice = `${nextTelemetry.temperatureC}°C · ${nextPlant.exportRateMW} MW rover haul · ${nextMarkets[activeTargetSide].name} $${nextMarkets[activeTargetSide].currentPricePerMWh}/MWh.`;
  }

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
    cash: state.cash + revenueDelta - operatingCostDelta,
    costs: {
      ...state.costs,
      operating: state.costs.operating + operatingCostDelta,
    },
    powerGeneratedMWh: nextTotalExportedMWh,
    scanCars: scanResult.scanCars,
    echoScans: scanResult.echoScans,
    rovers: roverStep.rovers,
    markets: nextMarkets,
    marketAllocations: currentPlant.marketAllocations,
    depotLevel,
    roverCapacityLevel: currentPlant.roverCapacityLevel,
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
