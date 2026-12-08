import { SIMULATION_DEFAULTS, ZEPHYR_7_CONFIG } from '../simulation/constants';
import { getPlanetConfig } from '../simulation/planets';
import {
  createInitialPlantChainState,
  getRoverUpgradeTier,
  reconcileRoverDuties,
  resolveWellheadX,
  sanitizeScanCarEntities,
} from '../simulation/update';
import { createRoundSession, type RoundSession, ZERO_DEPLETION } from './session';
import { GAME_SESSION_SCHEMA_VERSION, type RoundPhase, type SaveSlotInfo } from './types';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const ROUND_SESSION_KEY = 'thermal-frontier:round-session';

const VALID_PHASES: RoundPhase[] = [
  'planet',
  'auction',
  'survey',
  'drill',
  'operate',
  'production',
  'report',
  'settled',
  'hub',
];

function browserStorage(): StorageLike | undefined {
  return typeof window === 'undefined' ? undefined : window.localStorage;
}

export function saveSession(
  session: RoundSession,
  storage: StorageLike | undefined = browserStorage(),
): void {
  if (!storage) return;
  const payload: RoundSession = {
    ...session,
    schemaVersion: GAME_SESSION_SCHEMA_VERSION,
  };
  storage.setItem(ROUND_SESSION_KEY, JSON.stringify(payload));
}

export function loadSession(
  storage: StorageLike | undefined = browserStorage(),
): RoundSession | undefined {
  if (!storage) return undefined;
  const serialized = storage.getItem(ROUND_SESSION_KEY);
  if (!serialized) return undefined;

  try {
    const raw = JSON.parse(serialized) as Partial<RoundSession> & { planet?: { id?: string } };
    if (
      !raw ||
      !Array.isArray(raw.parcels) ||
      !raw.auction ||
      !VALID_PHASES.includes((raw.phase ?? '') as RoundPhase)
    ) {
      return undefined;
    }

    const planetId = raw.planetId ?? raw.planet?.id ?? ZEPHYR_7_CONFIG.id;
    const planet = getPlanetConfig(planetId);
    const defaults = createRoundSession(raw.seed ?? 42, raw.cash ?? planet.startingCash, {
      planetId: planet.id,
    });

    const ownedParcelIds = Array.isArray(raw.ownedParcelIds)
      ? raw.ownedParcelIds
      : raw.ownedParcelId
        ? [raw.ownedParcelId]
        : [];

    const auctions =
      raw.auctions && Object.keys(raw.auctions).length > 0
        ? raw.auctions
        : {
            ...defaults.auctions,
            [raw.auction.parcelId]: raw.auction,
          };

    const targetDuration =
      planet.roundDurationSeconds ?? SIMULATION_DEFAULTS.roundDurationSeconds;
    const rawDuration = raw.roundDurationSeconds ?? raw.plant?.roundDurationSeconds;
    const isLegacyShortDuration =
      typeof rawDuration === 'number' && rawDuration > 0 && rawDuration < targetDuration;
    const roundDurationSeconds = isLegacyShortDuration
      ? targetDuration
      : (rawDuration ?? targetDuration);

    const initialDepotLevel =
      typeof raw.depotLevel === 'number' && raw.depotLevel >= 0
        ? Math.floor(raw.depotLevel)
        : typeof raw.plant?.depotLevel === 'number' && raw.plant.depotLevel >= 0
          ? Math.floor(raw.plant.depotLevel)
          : defaults.depotLevel;
    const initialRoverLevel =
      typeof raw.roverCapacityLevel === 'number' && raw.roverCapacityLevel >= 1
        ? Math.floor(raw.roverCapacityLevel)
        : typeof raw.plant?.roverCapacityLevel === 'number' && raw.plant.roverCapacityLevel >= 1
          ? Math.floor(raw.plant.roverCapacityLevel)
          : 1;

    const wells = Array.isArray(raw.wells) ? raw.wells : [];
    const rawAllocations = raw.plant?.marketAllocations ?? raw.marketAllocations;
    const marketAllocations = {
      west:
        typeof rawAllocations?.west === 'number' && Number.isFinite(rawAllocations.west)
          ? Math.max(0, Math.floor(rawAllocations.west))
          : 0,
      east:
        typeof rawAllocations?.east === 'number' && Number.isFinite(rawAllocations.east)
          ? Math.max(0, Math.floor(rawAllocations.east))
          : 0,
    };

    const initialPlant = createInitialPlantChainState({
      pipeType: raw.pipeType ?? 'basic',
      networkLength: raw.networkLength ?? 0,
      storageCapacityTH:
        typeof raw.storageCapacity === 'number' ? raw.storageCapacity : defaults.storageCapacity,
      wellheadCapacityTH:
        typeof raw.plant?.wellheadCapacityTH === 'number' && raw.plant.wellheadCapacityTH > 0
          ? raw.plant.wellheadCapacityTH
          : SIMULATION_DEFAULTS.wellheadCapacityTH,
      wellheadX: resolveWellheadX(wells, raw.plant?.wellheadX),
      marketAllocations,
      returnLoopActive: raw.returnFluidLoopActive ?? true,
      roundDurationSeconds,
      depotLevel: initialDepotLevel,
      roverCapacityLevel: initialRoverLevel,
    });

    const rawRovers =
      Array.isArray(raw.plant?.rovers) && raw.plant.rovers.length > 0
        ? raw.plant.rovers
        : Array.isArray(raw.rovers) && raw.rovers.length > 0
          ? raw.rovers
          : initialPlant.rovers;
    const tier = getRoverUpgradeTier(initialRoverLevel);
    const normalizedRovers = reconcileRoverDuties(rawRovers, marketAllocations).map((r) => ({
      ...r,
      capacityTH: tier.capacityTH,
      speedUnitsPerSec: tier.speedUnitsPerSec,
      cargoTH:
        typeof r.cargoTH === 'number' && Number.isFinite(r.cargoTH)
          ? Math.max(0, Math.min(r.cargoTH, tier.capacityTH))
          : 0,
    }));

    const migratedPlantRemainingSeconds =
      raw.plant &&
      isLegacyShortDuration &&
      raw.plant.operatingState !== 'completed' &&
      typeof raw.plant.roundTimeRemainingSeconds === 'number'
        ? Math.min(
            targetDuration,
            Math.max(0, raw.plant.roundTimeRemainingSeconds + (targetDuration - rawDuration)),
          )
        : raw.plant?.roundTimeRemainingSeconds;

    const plant = raw.plant
      ? {
          ...initialPlant,
          ...raw.plant,
          roundDurationSeconds,
          ...(typeof migratedPlantRemainingSeconds === 'number'
            ? { roundTimeRemainingSeconds: migratedPlantRemainingSeconds }
            : {}),
          depotLevel:
            typeof raw.plant.depotLevel === 'number' && raw.plant.depotLevel >= 0
              ? Math.floor(raw.plant.depotLevel)
              : initialPlant.depotLevel,
          roverCapacityLevel:
            typeof raw.plant.roverCapacityLevel === 'number' && raw.plant.roverCapacityLevel >= 1
              ? Math.floor(raw.plant.roverCapacityLevel)
              : initialPlant.roverCapacityLevel,
          dispatchPolicy: raw.plant.dispatchPolicy ?? initialPlant.dispatchPolicy,
          autoFollowBestMarket:
            typeof raw.plant.autoFollowBestMarket === 'boolean'
              ? raw.plant.autoFollowBestMarket
              : initialPlant.autoFollowBestMarket,
          markets:
            raw.plant.markets?.west && raw.plant.markets?.east
              ? raw.plant.markets
              : initialPlant.markets,
          rovers: normalizedRovers,
          scanCars: sanitizeScanCarEntities(
            Array.isArray(raw.plant.scanCars)
              ? raw.plant.scanCars
              : Array.isArray(raw.scanCars)
                ? raw.scanCars
                : initialPlant.scanCars,
            typeof raw.plant.depotX === 'number' ? raw.plant.depotX : initialPlant.depotX,
          ),
          depotX: typeof raw.plant.depotX === 'number' ? raw.plant.depotX : initialPlant.depotX,
          rigX:
            typeof raw.plant.rigX === 'number' && Number.isFinite(raw.plant.rigX)
              ? Math.max(12, Math.min(88, raw.plant.rigX))
              : wells
                  .filter((w) => !w.parentWellId && w.path.length > 0)
                  .slice(-1)[0]?.path[0]?.x ?? initialPlant.rigX,
          wellheadBufferTH:
            typeof raw.plant.wellheadBufferTH === 'number' &&
            Number.isFinite(raw.plant.wellheadBufferTH)
              ? Math.max(0, raw.plant.wellheadBufferTH)
              : initialPlant.wellheadBufferTH,
          wellheadCapacityTH:
            typeof raw.plant.wellheadCapacityTH === 'number' && raw.plant.wellheadCapacityTH > 0
              ? raw.plant.wellheadCapacityTH
              : initialPlant.wellheadCapacityTH,
          wellheadX:
            typeof raw.plant.wellheadX === 'number' && Number.isFinite(raw.plant.wellheadX)
              ? raw.plant.wellheadX
              : initialPlant.wellheadX,
          ...(Array.isArray(raw.plant.wellheads)
            ? {
                wellheads: raw.plant.wellheads
                  .filter((wh) => wh && typeof wh.x === 'number' && Number.isFinite(wh.x))
                  .map((wh, idx) => ({
                    id: typeof wh.id === 'string' && wh.id.trim() ? wh.id : `wellhead-${idx + 1}`,
                    x: Math.max(4, Math.min(96, wh.x)),
                    bufferTH:
                      typeof wh.bufferTH === 'number' && Number.isFinite(wh.bufferTH)
                        ? Math.max(0, wh.bufferTH)
                        : 0,
                    capacityTH:
                      typeof wh.capacityTH === 'number' &&
                      Number.isFinite(wh.capacityTH) &&
                      wh.capacityTH > 0
                        ? wh.capacityTH
                        : SIMULATION_DEFAULTS.wellheadCapacityTH,
                    floodTimerSec:
                      typeof wh.floodTimerSec === 'number' && Number.isFinite(wh.floodTimerSec)
                        ? Math.max(0, wh.floodTimerSec)
                        : 0,
                    floodMaxSec:
                      typeof wh.floodMaxSec === 'number' &&
                      Number.isFinite(wh.floodMaxSec) &&
                      wh.floodMaxSec > 0
                        ? wh.floodMaxSec
                        : SIMULATION_DEFAULTS.wellheadFloodBufferSeconds,
                    isLavaFlooding: Boolean(wh.isLavaFlooding),
                  })),
              }
            : {}),
          marketAllocations,
          overflowTH: typeof raw.plant.overflowTH === 'number' ? raw.plant.overflowTH : 0,
          wellheadFloodTimerSec:
            typeof raw.plant.wellheadFloodTimerSec === 'number' &&
            Number.isFinite(raw.plant.wellheadFloodTimerSec)
              ? Math.max(0, raw.plant.wellheadFloodTimerSec)
              : initialPlant.wellheadFloodTimerSec,
          wellheadFloodMaxSec:
            typeof raw.plant.wellheadFloodMaxSec === 'number' &&
            Number.isFinite(raw.plant.wellheadFloodMaxSec) &&
            raw.plant.wellheadFloodMaxSec > 0
              ? raw.plant.wellheadFloodMaxSec
              : initialPlant.wellheadFloodMaxSec,
          isLavaFlooding:
            typeof raw.plant.isLavaFlooding === 'boolean'
              ? raw.plant.isLavaFlooding
              : initialPlant.isLavaFlooding,
          floodPenaltyTotal:
            typeof raw.plant.floodPenaltyTotal === 'number' &&
            Number.isFinite(raw.plant.floodPenaltyTotal)
              ? Math.max(0, raw.plant.floodPenaltyTotal)
              : initialPlant.floodPenaltyTotal,
        }
      : initialPlant;

    const assignedParcelByCompany =
      raw.assignedParcelByCompany && typeof raw.assignedParcelByCompany === 'object'
        ? raw.assignedParcelByCompany
        : {};
    const companyParcels =
      raw.companyParcels && typeof raw.companyParcels === 'object'
        ? raw.companyParcels
        : {};

    return {
      ...defaults,
      ...raw,
      schemaVersion: GAME_SESSION_SCHEMA_VERSION,
      planetId: planet.id,
      planet,
      startingCash: raw.startingCash ?? raw.cash ?? defaults.startingCash,
      ledger: Array.isArray(raw.ledger) ? raw.ledger : [],
      auctions,
      selectedParcelId: raw.selectedParcelId ?? raw.auction.parcelId ?? defaults.selectedParcelId,
      ownedParcelIds,
      companyParcels,
      assignedParcelByCompany,
      surveys: Array.isArray(raw.surveys) ? raw.surveys : [],
      echoScans: Array.isArray(raw.echoScans) ? raw.echoScans : [],
      surveyResults: Array.isArray(raw.surveyResults) ? raw.surveyResults : [],
      roverScans: Array.isArray(raw.roverScans) ? raw.roverScans : [],
      wells,
      drillPath: Array.isArray(raw.drillPath) ? raw.drillPath : [],
      drillSnapToLayer: raw.drillSnapToLayer ?? false,
      drillSpeedLevel:
        typeof raw.drillSpeedLevel === 'number' && raw.drillSpeedLevel >= 1
          ? Math.floor(raw.drillSpeedLevel)
          : 1,
      scanCars: plant.scanCars,
      rovers: plant.rovers,
      markets: plant.markets,
      marketAllocations: plant.marketAllocations,
      depotLevel: plant.depotLevel,
      roverCapacityLevel: plant.roverCapacityLevel,
      discoveredReservoirIds: Array.isArray(raw.discoveredReservoirIds) ? raw.discoveredReservoirIds : [],
      costs: { ...defaults.costs, ...raw.costs },
      upgrades: { ...defaults.upgrades, ...raw.upgrades },
      plant,
      plantTelemetry:
        raw.plantTelemetry &&
        isLegacyShortDuration &&
        typeof migratedPlantRemainingSeconds === 'number'
          ? {
              ...raw.plantTelemetry,
              roundTimeRemainingSeconds: migratedPlantRemainingSeconds,
            }
          : (raw.plantTelemetry ?? defaults.plantTelemetry),
      resourceDepletion: raw.resourceDepletion ?? { ...ZERO_DEPLETION },
      returnFluidLoopActive: raw.returnFluidLoopActive ?? true,
      speed: raw.speed ?? 1,
      isPaused: raw.isPaused ?? false,
      roundDurationSeconds,
      campaignRound: raw.campaignRound ?? 1,
      totalCampaignProfit: raw.totalCampaignProfit ?? 0,
      careerRevenue: raw.careerRevenue ?? 0,
      roundHistory: Array.isArray(raw.roundHistory) ? raw.roundHistory : [],
      campaignSeed: typeof raw.campaignSeed === 'number' ? raw.campaignSeed : (raw.seed ?? defaults.seed),
      drilledFieldHistory:
        raw.drilledFieldHistory && typeof raw.drilledFieldHistory === 'object'
          ? raw.drilledFieldHistory
          : {},
      selectedCommanderId: raw.selectedCommanderId ?? defaults.selectedCommanderId,
      permanentUpgrades:
        raw.permanentUpgrades && typeof raw.permanentUpgrades === 'object'
          ? {
              ...defaults.permanentUpgrades,
              ...raw.permanentUpgrades,
            }
          : defaults.permanentUpgrades,
      rivalNetWorth:
        raw.rivalNetWorth && typeof raw.rivalNetWorth === 'object'
          ? raw.rivalNetWorth
          : defaults.rivalNetWorth,
      unlockedPlanetIds: Array.isArray(raw.unlockedPlanetIds)
        ? Array.from(new Set(['zephyr-7', ...raw.unlockedPlanetIds]))
        : defaults.unlockedPlanetIds,
      debtPrincipal:
        typeof raw.debtPrincipal === 'number' && Number.isFinite(raw.debtPrincipal)
          ? Math.max(0, raw.debtPrincipal)
          : 0,
      debtInterestRate:
        typeof raw.debtInterestRate === 'number' && Number.isFinite(raw.debtInterestRate)
          ? Math.max(0, raw.debtInterestRate)
          : defaults.debtInterestRate,
      loanLimit:
        typeof raw.loanLimit === 'number' && Number.isFinite(raw.loanLimit)
          ? Math.max(0, raw.loanLimit)
          : defaults.loanLimit,
      telemetryHistory: Array.isArray(raw.telemetryHistory) ? raw.telemetryHistory : [],
      powerGeneratedMWh: raw.powerGeneratedMWh ?? 0,
    } as RoundSession;
  } catch {
    return undefined;
  }
}

export function hasSavedSession(
  storage: StorageLike | undefined = browserStorage(),
): boolean {
  return loadSession(storage) !== undefined;
}

export function getSaveSlotInfo(
  storage: StorageLike | undefined = browserStorage(),
): SaveSlotInfo {
  const session = loadSession(storage);
  if (!session) {
    return {
      hasSave: false,
      schemaVersion: GAME_SESSION_SCHEMA_VERSION,
      planetId: ZEPHYR_7_CONFIG.id,
      campaignRound: 1,
      phase: 'planet',
      cash: SIMULATION_DEFAULTS.startingBudget,
    };
  }
  return {
    hasSave: true,
    schemaVersion: session.schemaVersion,
    planetId: session.planetId,
    campaignRound: session.campaignRound,
    phase: session.phase,
    cash: session.cash,
  };
}

export function clearSavedSession(
  storage: StorageLike | undefined = browserStorage(),
): void {
  storage?.removeItem(ROUND_SESSION_KEY);
}

export const saveRoundSession = saveSession;
export const loadRoundSession = loadSession;
export const clearRoundSession = clearSavedSession;
