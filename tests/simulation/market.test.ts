import { describe, expect, it } from 'vitest';
import {
  DUAL_MARKET_DEFAULTS,
  LAVA_RISE_DURATION_SECONDS,
  ROVER_UPGRADE_TIERS,
  SIMULATION_DEFAULTS,
  ZEPHYR_7_CONFIG,
} from '../../src/simulation/constants';
import { createLiveWellOrder } from '../../src/simulation/drilling';
import { generatePlanetParcels } from '../../src/simulation/generation';
import {
  calculateElectricityExport,
  DEFAULT_MARKET_PRICE_PER_MWH,
  evaluateDualMarkets,
  getMarketPricePerMWh,
  marketPriceAt,
  selectTargetMarketSide,
} from '../../src/simulation/market';
import {
  createInitialPlantChainState,
  createTransportRover,
  FLOOD_CLEANUP_COST_PER_SECOND,
  isDepletionStopCondition,
  isRoundEnded,
  MW_PER_TH_PER_SEC,
  reconcileRoverDuties,
  ROVER_MIN_DISPATCH_LOAD_FRACTION,
  updateSimulation,
} from '../../src/simulation/update';
import { settleGameState } from '../../src/simulation/settlement';
import type { GameState } from '../../src/game/types';

function makeOperateState(
  overrides?: Partial<GameState>,
  plantOptions?: Parameters<typeof createInitialPlantChainState>[0],
): GameState {
  const parcels = generatePlanetParcels(ZEPHYR_7_CONFIG, 42);
  const ownedParcel = parcels[0];
  const primaryRes = ownedParcel.reservoirs[0];
  const primaryBottomPoint = {
    x: primaryRes.center.x,
    y: Math.min(99, primaryRes.center.y + primaryRes.radius * 0.72),
  };
  const plant = createInitialPlantChainState({
    pipeType: 'insulated',
    networkLength: 35,
    storageCapacityTH: 500,
    exportCapacityMW: 150,
    roundDurationSeconds: 240,
    ...plantOptions,
  });

  return {
    schemaVersion: 2,
    seed: 42,
    planetId: ZEPHYR_7_CONFIG.id,
    planet: ZEPHYR_7_CONFIG,
    phase: 'operate',
    cash: 500,
    startingCash: 1000,
    ledger: [],
    parcels,
    auctions: {},
    auction: {
      parcelId: ownedParcel.id,
      status: 'ended',
      openingBid: 50,
      minimumIncrement: 10,
      currentBid: 200,
      highBidder: 'player',
      nextMinimumBid: 210,
      timeRemainingSeconds: 0,
      activeBidders: ['player'],
      withdrawnBidders: [],
      playerBudget: 800,
      rivalBudgets: [600, 700, 500],
      rivalMaxBids: [400, 450, 350],
    },
    selectedParcelId: ownedParcel.id,
    ownedParcelIds: [ownedParcel.id],
    ownedParcelId: ownedParcel.id,
    surveys: [],
    echoScans: [],
    surveyResults: [],
    roverScans: [],
    wells: [
      {
        id: 'well-1',
        name: 'Well Alpha',
        parcelId: ownedParcel.id,
        path: [{ x: 50, y: 18 }, primaryBottomPoint],
        totalLength: 60,
        maxDepth: primaryRes.depthMeters ?? 350,
        cost: 150,
        crossedLayers: ['ashstone', 'fracture', 'obsidian'],
        intersectedFaults: [],
        intersectedAquifers: [],
        tappedReservoirIds: [primaryRes.id],
        flowContribution: primaryRes.flowPotential,
        wellheadTempC: primaryRes.temperature,
        status: 'active',
      },
    ],
    drillPath: [{ x: 50, y: 18 }, primaryBottomPoint],
    drillSnapToLayer: false,
    drillSpeedLevel: 1,
    discoveredReservoirIds: [primaryRes.id],
    activeReservoir: primaryRes,
    startingHeat: primaryRes.initialHeat,
    remainingHeat: primaryRes.remainingHeat,
    plant,
    plantTelemetry: {
      temperatureC: primaryRes.temperature,
      powerMW: 0,
      heatExchangerEfficiency: 0.94,
      storageTankLevelTH: 0,
      storageTankCapacityTH: 500,
      exportRateMW: 0,
      gridExportPrice: plant.marketPricePerMWh,
      returnFluidLoopFlow: 0,
      returnFluidTemperature: 25,
      closedLoopPressureBar: 60,
      totalEnergyExportedMWh: 0,
    },
    resourceDepletion: {
      thermalDepletionPercent: 0,
      thermalRemainingPercent: 100,
      mineralsDepletionPercent: 0,
      stableGroundDepletionPercent: 0,
      stableGroundRemainingPercent: 100,
    },
    storageTherm: 0,
    storageCapacity: 500,
    pipeType: 'insulated',
    networkLength: 35,
    pipeFlow: 0,
    pipeHeatLoss: 0,
    pipeOutletTemperature: 0,
    upgrades: { drill: 0, pipes: 0, exchanger: 0 },
    returnFluidLoopActive: true,
    lastOutput: 0,
    speed: 1,
    isPaused: false,
    elapsedSeconds: 0,
    roundDurationSeconds: 240,
    currentPrice: plant.marketPricePerMWh,
    salesRevenue: 0,
    costs: { land: 200, survey: 30, drilling: 150, pipes: 40, upgrades: 0, operating: 0 },
    powerGeneratedMWh: 0,
    campaignRound: 1,
    totalCampaignProfit: 0,
    careerRevenue: 0,
    roundHistory: [],
    notice: 'Ready',
    ...overrides,
  };
}

describe('dual dynamic electricity markets, transport rovers, scan cars & unified updateSimulation', () => {
  it('provides compatible legacy market helpers and oscillating dual market evaluation', () => {
    expect(getMarketPricePerMWh()).toBe(DEFAULT_MARKET_PRICE_PER_MWH);
    expect(getMarketPricePerMWh({ marketPricePerMWh: 145 })).toBe(145);
    expect(getMarketPricePerMWh({ marketPricePerMWh: 999 })).toBe(200);

    expect(marketPriceAt(30)).toBe(marketPriceAt(30));
    expect(marketPriceAt(30)).not.toBe(marketPriceAt(90));

    const exported = calculateElectricityExport(100, 3600, 120);
    expect(exported.mwhExported).toBeCloseTo(100, 8);
    expect(exported.revenue).toBeCloseTo(12_000, 8);

    const t0 = evaluateDualMarkets(0);
    expect(t0.west.name).toBe('West Rim Exchange');
    expect(t0.east.name).toBe('East Basin Exchange');
    expect(t0.west.currentPricePerMWh).toBe(DUAL_MARKET_DEFAULTS.west.currentPricePerMWh);
    expect(t0.west.priceTrend).toBe('rising');
    expect(t0.east.currentPricePerMWh).toBe(DUAL_MARKET_DEFAULTS.east.currentPricePerMWh);
    expect(t0.east.priceTrend).toBe('falling');

    const westPeakTime = DUAL_MARKET_DEFAULTS.west.periodSeconds / 4;
    const atWestPeak = evaluateDualMarkets(westPeakTime, t0);
    expect(atWestPeak.west.currentPricePerMWh).toBeCloseTo(
      DUAL_MARKET_DEFAULTS.west.basePrice + DUAL_MARKET_DEFAULTS.west.amplitude,
      1,
    );
    expect(atWestPeak.west.priceTrend).toBe('steady');

    const westTroughTime = (DUAL_MARKET_DEFAULTS.west.periodSeconds * 3) / 4;
    const atWestTrough = evaluateDualMarkets(westTroughTime, atWestPeak);
    expect(atWestTrough.west.currentPricePerMWh).toBeCloseTo(
      DUAL_MARKET_DEFAULTS.west.basePrice - DUAL_MARKET_DEFAULTS.west.amplitude,
      1,
    );

    expect(selectTargetMarketSide(t0, 'auto')).toBe('east');
    expect(selectTargetMarketSide(t0, 'west')).toBe('west');
    expect(selectTargetMarketSide(atWestPeak, 'auto')).toBe('west');
  });

  it('initializes dual markets, exit hole buffer, no starter depot, separated depotX=36, marketAllocations, initial rover, and scanCars', () => {
    const plant = createInitialPlantChainState();
    expect(plant.depotLevel).toBe(0);
    expect(plant.storageCapacityTH).toBe(0);
    expect(plant.roverCapacityLevel).toBe(1);
    expect(plant.dispatchPolicy).toBe('auto');
    expect(plant.depotX).toBe(36);
    expect(plant.wellheadX).toBe(50);
    expect(plant.wellheadBufferTH).toBe(0);
    expect(plant.wellheadCapacityTH).toBe(120);
    expect(plant.marketAllocations).toEqual({ west: 0, east: 0 });
    expect(plant.overflowTH).toBe(0);
    expect(plant.scanCars).toEqual([]);
    expect(plant.markets.west.x).toBe(DUAL_MARKET_DEFAULTS.west.x);
    expect(plant.markets.east.x).toBe(DUAL_MARKET_DEFAULTS.east.x);
    expect(plant.rovers).toHaveLength(1);
    expect(plant.rovers[0].x).toBe(50);
    expect(plant.rovers[0].duty).toBe('depot');
    expect(plant.rovers[0].state).toBe('idle');
    expect(plant.rovers[0].capacityTH).toBe(ROVER_UPGRADE_TIERS[0].capacityTH);
    expect(plant.rovers[0].speedUnitsPerSec).toBe(ROVER_UPGRADE_TIERS[0].speedUnitsPerSec);
  });

  it('reconciles vehicle wheel allocations into west, east, and depot fallback duties', () => {
    const fleet = [
      createTransportRover('rover-1', 'Hauler-1'),
      createTransportRover('rover-2', 'Hauler-2'),
      createTransportRover('rover-3', 'Hauler-3'),
    ];

    const split = reconcileRoverDuties(fleet, { west: 1, east: 1 });
    expect(split.map((r) => r.duty)).toEqual(['west', 'east', 'depot']);
    expect(split[0].targetSide).toBe('west');
    expect(split[1].targetSide).toBe('east');

    const allEast = reconcileRoverDuties(split, { west: 0, east: 2 });
    expect(allEast.map((r) => r.duty)).toEqual(['east', 'east', 'depot']);

    const zeroed = reconcileRoverDuties(allEast, { west: 0, east: 0 });
    expect(zeroed.map((r) => r.duty)).toEqual(['depot', 'depot', 'depot']);
  });

  it('is frame-rate independent (1x30s matches 60x0.5s) and respects pause/speed', () => {
    const initial = makeOperateState(undefined, { marketAllocations: { west: 1, east: 0 } });

    const paused = updateSimulation(10, { ...initial, isPaused: true });
    expect(paused.elapsedSeconds).toBe(0);
    expect(paused.plant.operatingState).toBe('paused');
    expect(paused.remainingHeat).toBe(initial.remainingHeat);

    const speedZero = updateSimulation(10, { ...initial, speed: 0 });
    expect(speedZero.elapsedSeconds).toBe(0);
    expect(speedZero.plant.operatingState).toBe('paused');

    const single = updateSimulation(30, initial);
    let stepped = initial;
    for (let i = 0; i < 60; i++) {
      stepped = updateSimulation(0.5, stepped);
    }

    expect(stepped.elapsedSeconds).toBeCloseTo(single.elapsedSeconds, 6);
    expect(stepped.remainingHeat).toBeCloseTo(single.remainingHeat, 6);
    expect(stepped.salesRevenue).toBeCloseTo(single.salesRevenue, 6);
    expect(stepped.powerGeneratedMWh).toBeCloseTo(single.powerGeneratedMWh, 6);
    expect(stepped.costs.operating).toBeCloseTo(single.costs.operating, 6);
    expect(stepped.plant.rovers[0].tripsCompleted).toBe(single.plant.rovers[0].tripsCompleted);

    const fast = updateSimulation(10, { ...initial, speed: 3 });
    expect(fast.elapsedSeconds).toBeCloseTo(30, 6);
    expect(fast.salesRevenue).toBeCloseTo(single.salesRevenue, 6);
  });

  it('gates surface output on bottom-to-top lavaFillProgress01 and resolves wellheadX', () => {
    const base = makeOperateState();
    const wellAt24 = {
      ...base.wells[0],
      path: [{ x: 24, y: 18 }, base.wells[0].path[1]],
      lavaFillProgress01: 0,
    };
    const risingState: GameState = {
      ...base,
      wells: [wellAt24],
    };

    // Halfway through lava rise: no thermal energy has reached the exit hole yet
    const midRise = updateSimulation(LAVA_RISE_DURATION_SECONDS * 0.5, risingState);
    expect(midRise.wells[0].lavaFillProgress01 ?? 0).toBeGreaterThan(0);
    expect(midRise.wells[0].lavaFillProgress01 ?? 0).toBeLessThan(1);
    expect(midRise.plant.wellheadX).toBe(24);
    expect(midRise.plant.wellheadBufferTH).toBe(0);
    expect(midRise.remainingHeat).toBe(risingState.remainingHeat);

    // Once lava reaches 1.0, surface extraction begins and immediately loads vehicle / hole buffer
    const flowing = updateSimulation(LAVA_RISE_DURATION_SECONDS, midRise);
    expect(flowing.wells[0].lavaFillProgress01).toBe(1);
    expect(flowing.plant.wellheadBufferTH + flowing.plant.rovers[0].cargoTH).toBeGreaterThan(0);
    expect(flowing.remainingHeat).toBeLessThan(risingState.remainingHeat);
  });

  it('routes 0-allocated vehicles as depot haulers (wellhead -> depot) and tracks wellhead overflowTH', () => {
    const base = makeOperateState(undefined, {
      pipeType: 'insulated',
      networkLength: 35,
      storageCapacityTH: 80,
      wellheadCapacityTH: 120,
      marketAllocations: { west: 0, east: 0 },
    });
    const wellAt20 = {
      ...base.wells[0],
      path: [{ x: 20, y: 18 }, base.wells[0].path[1]],
    };
    const initial: GameState = {
      ...base,
      wells: [wellAt20],
      storageCapacity: 80,
    };

    // Step 0.5s: rover drives from depotX=36 -> wellheadX=20 ('to_wellhead') while wellhead fills
    const enRoute = updateSimulation(0.5, initial);
    expect(enRoute.plant.wellheadX).toBe(20);
    expect(enRoute.plant.rovers[0].duty).toBe('depot');
    expect(enRoute.plant.rovers[0].state).toBe('to_wellhead');

    // Step 60s: depot fills up to cap (80), wellhead fills up to 120, excess spills to overflowTH, 0 sales
    const buffered = updateSimulation(60, enRoute);
    expect(buffered.plant.storageTankTH).toBeCloseTo(80, 4);
    expect(buffered.plant.wellheadBufferTH).toBeCloseTo(120, 4);
    expect(buffered.plant.overflowTH).toBeGreaterThan(0);
    expect(buffered.plant.totalExportedMWh).toBe(0);
    expect(buffered.salesRevenue).toBe(0);
    expect(buffered.plant.rovers[0].tripsCompleted).toBe(0);

    // Allocate 1 vehicle to West Rim Exchange -> vehicle hauls exit hole + depot to West Rim
    const released = updateSimulation(15, {
      ...buffered,
      plant: { ...buffered.plant, marketAllocations: { west: 1, east: 0 } },
    });

    expect(released.plant.rovers[0].duty).toBe('west');
    expect(released.plant.rovers[0].tripsCompleted).toBeGreaterThanOrEqual(1);
    expect(released.plant.rovers[0].totalRevenueEarned).toBeGreaterThan(0);
    expect(released.plant.totalExportedMWh).toBeGreaterThan(0);
    expect(released.salesRevenue).toBeCloseTo(released.plant.totalExportRevenue, 6);
    expect(released.plant.exportRateMW).toBeLessThanOrEqual(released.plant.exportCapacityMW + 0.1);
  });

  it('executes Exit-Hole-Primary + Depot-Topup routing for market-bound vehicles when wellheadX != depotX', () => {
    const base = makeOperateState(undefined, {
      marketAllocations: { west: 1, east: 0 },
      depotX: 50,
      wellheadX: 20,
    });
    const preloaded: GameState = {
      ...base,
      wells: [],
      discoveredReservoirIds: [],
      activeReservoir: undefined,
      plant: {
        ...base.plant,
        wellheadX: 20,
        depotX: 50,
        wellheadBufferTH: 15,
        storageTankTH: 75,
        rovers: [
          {
            ...base.plant.rovers[0],
            x: 20,
            duty: 'west',
            targetSide: 'west',
            state: 'idle',
            cargoTH: 0,
            capacityTH: 80,
            speedUnitsPerSec: 16,
          },
        ],
      },
      storageTherm: 75,
    };

    // 1) At wellheadX=20: loads 15 TH from wellheadBufferTH (< 80 cap), transitions to 'to_depot_load'
    const afterWellheadLoad = updateSimulation(0.25, preloaded);
    expect(afterWellheadLoad.plant.wellheadBufferTH).toBe(0);
    expect(afterWellheadLoad.plant.rovers[0].cargoTH).toBe(15);
    expect(afterWellheadLoad.plant.rovers[0].state).toBe('to_depot_load');

    // 2) Drives 30 units (20 -> 50 at 16 u/s = 1.875s): arrives at depotX=50, tops up 65 TH -> outbound with 80 TH
    const afterDepotTopup = updateSimulation(2.0, afterWellheadLoad);
    expect(afterDepotTopup.plant.storageTankTH).toBe(10);
    expect(afterDepotTopup.plant.rovers[0].cargoTH).toBe(80);
    expect(afterDepotTopup.plant.rovers[0].state).toBe('outbound');

    // 3) Drives from depotX=50 to markets.west.x=6 (44 units / 16 u/s = 2.75s): sells 80 TH and starts returning
    const afterSale = updateSimulation(3.0, afterDepotTopup);
    expect(afterSale.plant.rovers[0].tripsCompleted).toBe(1);
    expect(afterSale.plant.rovers[0].cargoTH).toBe(0);
    expect(afterSale.plant.rovers[0].state).toBe('returning');
    expect(afterSale.salesRevenue).toBeGreaterThan(0);

    // 4) Returns to wellheadX=20, picks up remaining 10 TH from depot, sells it, then parks idle at wellheadX=20
    const drained = updateSimulation(10.0, afterSale);
    expect(drained.plant.rovers[0].tripsCompleted).toBe(2);
    expect(drained.plant.wellheadBufferTH).toBe(0);
    expect(drained.plant.storageTankTH).toBe(0);
    expect(drained.plant.rovers[0].state).toBe('idle');
    expect(drained.plant.rovers[0].x).toBe(20);
  });

  it('verifies exact rover arrival unit conversion math ((cargoTH * MW_PER_TH_PER_SEC) / 3600)', () => {
    const initial = makeOperateState();
    const cargoTH = 40;
    const preloaded: GameState = {
      ...initial,
      wells: [],
      discoveredReservoirIds: [],
      activeReservoir: undefined,
      plant: {
        ...initial.plant,
        storageTankTH: cargoTH,
        rovers: [
          {
            ...initial.plant.rovers[0],
            x: 90,
            targetSide: 'east',
            state: 'outbound',
            cargoTH,
          },
        ],
      },
      storageTherm: cargoTH,
    };

    // Distance from x=90 to east.x=94 is 4 units; at 16 u/s, 0.25s arrives exactly
    const arrived = updateSimulation(0.25, preloaded);
    const expectedMWh = (cargoTH * MW_PER_TH_PER_SEC) / 3600;
    const expectedPrice = arrived.plant.markets.east.currentPricePerMWh;
    const expectedRevenue = expectedMWh * expectedPrice;

    expect(arrived.plant.rovers[0].tripsCompleted).toBe(1);
    expect(arrived.plant.rovers[0].state).toBe('returning');
    expect(arrived.plant.rovers[0].cargoTH).toBe(0);
    expect(arrived.plant.totalExportedMWh).toBeCloseTo(expectedMWh, 8);
    expect(arrived.salesRevenue).toBeCloseTo(expectedRevenue, 6);
    expect(arrived.cash).toBeCloseTo(initial.cash + expectedRevenue, 6);
  });

  it('advances live drilling wells and free-roaming scan cars in updateSimulation', () => {
    const base = makeOperateState({
      wells: [],
      discoveredReservoirIds: [],
      activeReservoir: undefined,
    });
    const parcel = base.parcels[0];
    const targetRes = parcel.reservoirs[0];
    const liveWell = createLiveWellOrder(
      'well-live',
      'Live Borehole',
      [{ x: targetRes.center.x, y: 18 }, targetRes.center],
      parcel,
      { drillSpeedLevel: 2 },
    );
    expect(liveWell.status).toBe('drilling');

    const withEntities: GameState = {
      ...base,
      phase: 'drill',
      drillSpeedLevel: 2,
      wells: [liveWell],
      scanCars: [
        {
          id: 'car-1',
          x: 20,
          targetX: 48,
          state: 'driving',
          patrolDir: 1,
          scanCooldownSec: 0,
          pulseProgress: 0,
          totalScansDone: 0,
          dropOffX: 50,
          pendingScanTargets: [58],
        },
      ],
    };

    // Step partially to inspect in-progress drilling & scan car movement
    const mid = updateSimulation(1.0, withEntities);
    expect(mid.wells[0].status).toBe('drilling');
    expect(mid.wells[0].drillProgress01).toBeGreaterThan(0);
    expect(mid.wells[0].drillProgress01).toBeLessThan(1);
    expect(mid.scanCars![0].x).toBeCloseTo(20 + SIMULATION_DEFAULTS.scanCarSpeedUnitsPerSec * 1.0, 2);

    // Step long enough for drilling to finalize and consumable scan car to complete sweeps & disappear
    const finished = updateSimulation(20, mid);
    expect(finished.wells[0].status).toBe('active');
    expect(finished.wells[0].drillProgress01).toBe(1);
    expect(finished.discoveredReservoirIds).toContain(targetRes.id);
    expect(finished.scanCars).toHaveLength(0);
    expect((finished.echoScans ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it('flags reservoir depletion stop condition and round-end completion at 240s', () => {
    const initial = makeOperateState(undefined, { marketAllocations: { west: 0, east: 1 } });
    const tinyReservoir = {
      ...initial.parcels[0].reservoirs[0],
      initialHeat: 20,
      remainingHeat: 20,
    };
    const tinyParcels = initial.parcels.map((p, idx) =>
      idx === 0 ? { ...p, reservoirs: [tinyReservoir, p.reservoirs[1]] } : p,
    );

    const depleted = updateSimulation(30, {
      ...initial,
      parcels: tinyParcels,
      activeReservoir: tinyReservoir,
      startingHeat: 20,
      remainingHeat: 20,
    });
    expect(isDepletionStopCondition(depleted)).toBe(true);
    expect(depleted.plant.operatingState).toBe('depleted');
    expect(depleted.remainingHeat).toBe(0);
    expect(depleted.plant.wellheadBufferTH).toBe(0);
    expect(depleted.plant.storageTankTH).toBe(0);
    expect(depleted.salesRevenue).toBeGreaterThan(0);

    const ended = updateSimulation(240, initial);
    expect(isRoundEnded(ended)).toBe(true);
    expect(ended.plant.operatingState).toBe('completed');
    expect(ended.plant.roundTimeRemainingSeconds).toBe(0);
    expect(ended.settlement).toBeDefined();
  });

  it('accumulates at least minimum rover dispatch load during 50ms live ticks (preventing $1 micro-hauls) and delivers profitable 600s round', () => {
    const initial = makeOperateState(
      { roundDurationSeconds: 600 },
      { marketAllocations: { west: 0, east: 1 }, roundDurationSeconds: 600 },
    );

    const minExpectedCargo = initial.plant.rovers[0].capacityTH * ROVER_MIN_DISPATCH_LOAD_FRACTION;
    let sim = initial;
    let prevRevenue = 0;
    let prevTrips = 0;
    const tripRevenues: number[] = [];

    let depletedAtTripCount: number | null = null;

    // Simulate 120 seconds at 50ms (0.05s) frame steps — matching App's live loop
    for (let i = 0; i < 2400; i++) {
      const hadActiveHeatBefore = sim.remainingHeat > 0;
      sim = updateSimulation(0.05, sim);
      if (!hadActiveHeatBefore && depletedAtTripCount === null) {
        depletedAtTripCount = prevTrips;
      }
      const rover = sim.plant.rovers[0];
      if (rover.state === 'outbound' && sim.remainingHeat > 0) {
        expect(rover.cargoTH).toBeCloseTo(rover.capacityTH, 4);
      } else if (rover.state === 'outbound') {
        expect(rover.cargoTH).toBeGreaterThan(0);
      }
      if (rover.tripsCompleted > prevTrips) {
        tripRevenues.push(rover.totalRevenueEarned - prevRevenue);
        prevTrips = rover.tripsCompleted;
        prevRevenue = rover.totalRevenueEarned;
      }
    }

    expect(tripRevenues.length).toBeGreaterThanOrEqual(3);
    const activeSupplyTrips =
      depletedAtTripCount === null ? tripRevenues : tripRevenues.slice(0, depletedAtTripCount);
    expect(activeSupplyTrips.length).toBeGreaterThanOrEqual(3);
    for (const rev of activeSupplyTrips) {
      expect(rev).toBeGreaterThanOrEqual(35);
    }

    // Complete full 600s round and confirm positive net profit after round costs
    const completed = updateSimulation(481, sim);
    expect(isRoundEnded(completed)).toBe(true);
    const settlement = completed.settlement ?? settleGameState(completed);
    expect(settlement.revenue).toBeGreaterThan(settlement.totalCosts);
    expect(settlement.profit).toBeGreaterThan(1_000);
  });

  it('ticks 10s lava flood clock when lava backs up at drill hole, triggers flooding at 10s, and ticks down to 0 once hauled away', () => {
    // Co-locate wellhead with a full depot (10/10 TH) and 0 market allocations so lava backs up at wellheadX=20
    const base = makeOperateState(
      {
        storageCapacity: 10,
        storageTherm: 10,
      },
      {
        pipeType: 'insulated',
        networkLength: 35,
        storageCapacityTH: 10,
        wellheadCapacityTH: 120,
        marketAllocations: { west: 0, east: 0 },
        depotX: 20,
        wellheadX: 20,
      },
    );
    const wellAt20 = {
      ...base.wells[0],
      path: [{ x: 20, y: 18 }, base.wells[0].path[1]],
    };
    const backedUpStart: GameState = {
      ...base,
      wells: [wellAt20],
      storageCapacity: 10,
      storageTherm: 10,
      plant: {
        ...base.plant,
        wellheadX: 20,
        depotX: 20,
        storageCapacityTH: 10,
        storageTankTH: 10,
        wellheadBufferTH: 60, // Above 37.5% warn threshold (45 TH)
      },
    };

    // 5 seconds of uncollected lava backup -> ~5s on 10s flood clock, not flooding yet
    const midClock = updateSimulation(5, backedUpStart);
    expect(midClock.plant.wellheadFloodTimerSec).toBeCloseTo(5, 1);
    expect(midClock.plant.isLavaFlooding).toBe(false);

    // 7 more seconds -> reaches 10s cap and enters active flooding with cleanup penalty
    const flooded = updateSimulation(7, midClock);
    expect(flooded.plant.wellheadFloodTimerSec).toBeCloseTo(10, 4);
    expect(flooded.plant.isLavaFlooding).toBe(true);
    expect(flooded.plant.floodPenaltyTotal).toBeGreaterThan(0);

    // Buy/assign 2 transporters to West market and stop well inflow by marking well depleted or opening depot + fleet
    // Here we add 3 fast rovers to East & expand depot so haulers drain the wellhead below warn threshold
    const rescuedInput: GameState = {
      ...flooded,
      plant: {
        ...flooded.plant,
        marketAllocations: { west: 0, east: 3 },
        rovers: [
          { ...flooded.plant.rovers[0], capacityTH: 190, speedUnitsPerSec: 34 },
          createTransportRover('rover-2', 'Hauler-2', 20, 3, flooded.plant.markets, 'east'),
          createTransportRover('rover-3', 'Hauler-3', 20, 3, flooded.plant.markets, 'east'),
        ],
      },
    };

    const draining = updateSimulation(6, rescuedInput);
    expect(draining.plant.isLavaFlooding).toBe(false);
    expect(draining.plant.wellheadFloodTimerSec).toBeLessThan(10);

    const cleared = updateSimulation(10, draining);
    expect(cleared.plant.isLavaFlooding).toBe(false);
    expect(cleared.plant.wellheadFloodTimerSec).toBe(0);
  });

  it('keeps targeted multi-sweep Scan Car bounded across random stops, removes it when done, and sanitizes corrupted coordinates', () => {
    const base = makeOperateState();
    let state: GameState = {
      ...base,
      scanCars: [
        {
          id: 'scan-car-1',
          x: 36,
          targetX: 25,
          state: 'driving',
          patrolDir: -1,
          scanCooldownSec: 0,
          pulseProgress: 0,
          totalScansDone: 0,
          dropOffX: 50,
          pendingScanTargets: [42, 60, 75, 84],
        },
      ],
      plant: {
        ...base.plant,
        scanCars: [
          {
            id: 'scan-car-1',
            x: 36,
            targetX: 25,
            state: 'driving',
            patrolDir: -1,
            scanCooldownSec: 0,
            pulseProgress: 0,
            totalScansDone: 0,
            dropOffX: 50,
            pendingScanTargets: [42, 60, 75, 84],
          },
        ],
      },
    };

    const scanXs: number[] = [];
    for (let i = 0; i < 600; i += 1) {
      const prevLen = (state.echoScans ?? []).length;
      state = updateSimulation(0.05, state);
      for (const car of state.plant.scanCars) {
        expect(Number.isFinite(car.x)).toBe(true);
        expect(car.x).toBeGreaterThanOrEqual(4);
        expect(car.x).toBeLessThanOrEqual(96);
        expect(car.patrolDir === 1 || car.patrolDir === -1).toBe(true);
      }
      if ((state.echoScans ?? []).length > prevLen) {
        const added = (state.echoScans ?? []).slice(prevLen);
        for (const s of added) scanXs.push(s.scanX);
      }
    }

    expect(scanXs.length).toBe(5);
    expect(state.plant.scanCars).toHaveLength(0);
    expect(state.scanCars).toHaveLength(0);
    expect(Math.min(...scanXs)).toBeLessThan(35);
    expect(Math.max(...scanXs)).toBeGreaterThan(70);

    // Corrupted saved scan car fields (NaN / invalid patrolDir) self-heal cleanly
    const corrupted: GameState = {
      ...state,
      scanCars: [
        {
          id: 'scan-car-corrupt',
          x: Number.NaN,
          targetX: Number.NaN,
          state: 'driving',
          patrolDir: 0 as unknown as 1 | -1,
          scanCooldownSec: Number.NaN,
          pulseProgress: Number.NaN,
          totalScansDone: 2,
          pendingScanTargets: [60],
        },
      ],
      plant: {
        ...state.plant,
        scanCars: [
          {
            id: 'scan-car-corrupt',
            x: Number.NaN,
            targetX: Number.NaN,
            state: 'driving',
            patrolDir: 0 as unknown as 1 | -1,
            scanCooldownSec: Number.NaN,
            pulseProgress: Number.NaN,
            totalScansDone: 2,
            pendingScanTargets: [60],
          },
        ],
      },
    };
    const healed = updateSimulation(0.1, corrupted);
    expect(healed.plant.scanCars).toHaveLength(1);
    expect(Number.isFinite(healed.plant.scanCars[0].x)).toBe(true);
    expect(healed.plant.scanCars[0].patrolDir).toBe(1);
  });

  it('requires building a depot before depot-duty haulers store lava and keeps haulers at drilling holes until 100% full', () => {
    // Default setup: no depot (depotLevel 0, storageCapacityTH 0), rover at x=50
    const noDepotBase = makeOperateState(
      { storageCapacity: 0 },
      { depotLevel: 0, storageCapacityTH: 0, wellheadX: 50, marketAllocations: { west: 0, east: 0 } },
    );
    const t0: GameState = {
      ...noDepotBase,
      wells: [
        {
          ...noDepotBase.wells[0],
          path: [{ x: 50, y: 18 }, noDepotBase.wells[0].path[1]],
          flowContribution: 12,
        },
      ],
    };

    // Advance 8s without building a depot or assigning exchange trucks:
    // lava cannot silently enter non-existent depot and 10s flood timer advances cleanly
    const floodedCheck = updateSimulation(8, t0);
    expect(floodedCheck.plant.storageTankTH).toBe(0);
    expect(floodedCheck.plant.rovers[0].cargoTH).toBe(0);
    expect(floodedCheck.plant.wellheadBufferTH).toBeGreaterThan(0);
    expect(floodedCheck.plant.wellheadFloodTimerSec).toBeGreaterThan(0);

    // Once Depot is built at x=36 (storageCapacityTH 500), depot-duty hauler waits until FULL (80 TH)
    // before driving from x=50 to x=36
    const withDepot: GameState = {
      ...floodedCheck,
      storageCapacity: 500,
      plant: {
        ...floodedCheck.plant,
        depotLevel: 1,
        depotX: 36,
        storageCapacityTH: 500,
      },
    };
    const partialLoad = updateSimulation(0.1, withDepot);
    if (partialLoad.plant.rovers[0].cargoTH < 80 - 1e-6) {
      expect(partialLoad.plant.rovers[0].state).toBe('idle');
      expect(partialLoad.plant.rovers[0].x).toBe(50);
    }

    const afterFull = updateSimulation(10, partialLoad);
    expect(
      afterFull.plant.storageTankTH > 0 || afterFull.plant.rovers[0].state === 'to_depot_store',
    ).toBe(true);
  });

  it('fills one vehicle rapidly at the wellhead spout (~0.5s) while queueing the next vehicle cleanly', () => {
    const base = makeOperateState(undefined, {
      marketAllocations: { west: 0, east: 2 },
      depotX: 50,
      wellheadX: 50,
    });
    const r1 = createTransportRover('rover-1', 'Hauler-1', 50, 1, base.plant.markets, 'east');
    const r2 = createTransportRover('rover-2', 'Hauler-2', 50, 1, base.plant.markets, 'east');

    const startState: GameState = {
      ...base,
      wells: [],
      discoveredReservoirIds: [],
      activeReservoir: undefined,
      storageTherm: 0,
      plant: {
        ...base.plant,
        wellheadX: 50,
        depotX: 50,
        wellheadBufferTH: 120,
        storageTankTH: 0,
        marketAllocations: { west: 0, east: 2 },
        rovers: [r1, r2],
      },
    };

    // After 0.25s (~40 TH @ 160 TH/s): Rover 1 loads at spout, Rover 2 waits in queue with 0 cargo
    const midFill = updateSimulation(0.25, startState);
    expect(midFill.plant.rovers[0].state).toBe('idle');
    expect(midFill.plant.rovers[0].cargoTH).toBeCloseTo(40, 2);
    expect(midFill.plant.rovers[1].state).toBe('idle');
    expect(midFill.plant.rovers[1].cargoTH).toBe(0);
    expect(midFill.plant.wellheadBufferTH).toBeCloseTo(80, 2);

    // After another 0.25s (total 0.5s): Rover 1 finishes filling 80 TH and departs outbound,
    // clearing the spout so Rover 2 can immediately step up and begin filling
    const r1Departed = updateSimulation(0.25, midFill);
    expect(r1Departed.plant.rovers[0].state).toBe('outbound');
    expect(r1Departed.plant.rovers[0].cargoTH).toBeCloseTo(80, 2);
    expect(r1Departed.plant.wellheadBufferTH).toBeCloseTo(40, 2);

    // Next 0.25s: Rover 2 immediately claims the spout and fills the remaining 40 TH and departs
    const r2Filled = updateSimulation(0.25, r1Departed);
    expect(r2Filled.plant.rovers[1].state).toBe('outbound');
    expect(r2Filled.plant.rovers[1].cargoTH).toBeCloseTo(40, 2);
    expect(r2Filled.plant.wellheadBufferTH).toBe(0);
  });

  it('prioritizes drilling holes strictly before depot, supports multi-hole clearing, and deducts minus credits after 10s without transporter', () => {
    const base = makeOperateState(undefined, {
      marketAllocations: { west: 1, east: 0 },
      depotX: 50,
      wellheadX: 24,
    });
    const holeA = {
      id: 'hole-a',
      x: 24,
      bufferTH: 50,
      capacityTH: 120,
      floodTimerSec: 0,
      floodMaxSec: 10,
      isLavaFlooding: false,
    };
    const holeB = {
      id: 'hole-b',
      x: 76,
      bufferTH: 25,
      capacityTH: 120,
      floodTimerSec: 0,
      floodMaxSec: 10,
      isLavaFlooding: false,
    };
    const startAtDepot = createTransportRover('rover-1', 'Hauler-1', 50, 1, base.plant.markets, 'west');

    const startState: GameState = {
      ...base,
      wells: [],
      discoveredReservoirIds: [],
      activeReservoir: undefined,
      cash: 100,
      storageTherm: 200,
      plant: {
        ...base.plant,
        wellheadX: 24,
        depotX: 50,
        wellheadBufferTH: 75,
        wellheads: [holeA, holeB],
        storageTankTH: 200,
        marketAllocations: { west: 1, east: 0 },
        rovers: [startAtDepot],
      },
    };

    // Rover starts at depotX=50 with 200 TH in depot, but drives FIRST to drilling hole A (x=24)
    const drivingToHoleA = updateSimulation(0.5, startState);
    expect(drivingToHoleA.plant.rovers[0].state).toBe('to_wellhead');
    expect(drivingToHoleA.plant.rovers[0].x).toBeLessThan(50);
    expect(drivingToHoleA.plant.storageTankTH).toBe(200);

    // Reaches hole A (26u / 16u/s = 1.625s), drains all 50 TH at hole A, then heads to hole B BEFORE depot
    const afterHoleA = updateSimulation(2.25, drivingToHoleA);
    expect(afterHoleA.plant.wellheads?.[0].bufferTH).toBe(0);
    expect(afterHoleA.plant.rovers[0].cargoTH).toBeCloseTo(50, 2);
    expect(afterHoleA.plant.rovers[0].state).toBe('to_wellhead');
    expect(afterHoleA.plant.rovers[0].targetWellheadX).toBe(76);
    expect(afterHoleA.plant.storageTankTH).toBe(200);

    // Reaches hole B, scoops all 25 TH (75 TH total), then visits depot to top up remaining 5 TH -> 80 TH
    const afterHoleB = updateSimulation(4.0, afterHoleA);
    expect(afterHoleB.plant.wellheads?.[1].bufferTH).toBe(0);
    expect(afterHoleB.plant.wellheadBufferTH).toBe(0);

    const finishedSweep = updateSimulation(6.0, afterHoleB);
    expect(finishedSweep.plant.rovers[0].tripsCompleted).toBeGreaterThanOrEqual(1);
    expect(finishedSweep.plant.storageTankTH).toBeLessThan(200);

    // Next: unattended drilling hole with active well & full depot (no unblocked transporter on hole)
    const unattendedBase = makeOperateState(
      { cash: 20, storageCapacity: 10, storageTherm: 10 },
      {
        storageCapacityTH: 10,
        wellheadCapacityTH: 120,
        marketAllocations: { west: 0, east: 0 },
        depotX: 20,
        wellheadX: 20,
      },
    );
    const activeWell = {
      ...unattendedBase.wells[0],
      path: [{ x: 20, y: 18 }, unattendedBase.wells[0].path[1]],
    };
    const noTransporterState: GameState = {
      ...unattendedBase,
      cash: 20,
      wells: [activeWell],
      storageCapacity: 10,
      storageTherm: 10,
      plant: {
        ...unattendedBase.plant,
        wellheadX: 20,
        depotX: 20,
        storageCapacityTH: 10,
        storageTankTH: 10,
        wellheadBufferTH: 0,
        wellheadFloodTimerSec: 0,
        wellheads: [
          {
            id: 'hole-200',
            x: 20,
            bufferTH: 0,
            capacityTH: 120,
            floodTimerSec: 0,
            floodMaxSec: 10,
            isLavaFlooding: false,
          },
        ],
      },
    };

    // After 10s with no transporter serving the hole, timer reaches 10s and begins spillover
    const atTenSec = updateSimulation(10, noTransporterState);
    expect(atTenSec.plant.wellheadFloodTimerSec).toBeCloseTo(10, 3);
    expect(atTenSec.plant.isLavaFlooding).toBe(true);

    // After 5 more seconds of spillover @ -$8/s = -$40 penalty -> cash drops below $0 (minus credits!)
    const afterSpillover = updateSimulation(5, atTenSec);
    expect(afterSpillover.plant.floodPenaltyTotal).toBeGreaterThanOrEqual(
      FLOOD_CLEANUP_COST_PER_SECOND * 4.5,
    );
    expect(afterSpillover.cash).toBeLessThan(0);
  });

  it('organizes fleet across all active lava holes with distinct hole->depot, hole->market, and depot->market roles without piling onto 1 hole', () => {
    const base = makeOperateState(undefined, {
      marketAllocations: { west: 2, east: 2 },
      depotX: 50,
      wellheadX: 20,
    });
    const r1 = createTransportRover('rover-1', 'Hauler-1', 50, 1, base.plant.markets, 'west');
    const r2 = createTransportRover('rover-2', 'Hauler-2', 50, 1, base.plant.markets, 'west');
    const r3 = createTransportRover('rover-3', 'Hauler-3', 50, 1, base.plant.markets, 'east');
    const r4 = createTransportRover('rover-4', 'Hauler-4', 50, 1, base.plant.markets, 'east');
    const r5 = createTransportRover('rover-5', 'Hauler-5', 50, 1, base.plant.markets, 'depot');

    const res = base.parcels[0].reservoirs[0];
    const mkWell = (id: string, x: number) => ({
      ...base.wells[0],
      id,
      name: id,
      path: [{ x, y: 18 }, res.center],
      tappedReservoirIds: [res.id],
      status: 'active' as const,
      lavaFillProgress01: 1,
    });
    const holes = [
      { id: 'hole-a', x: 20, bufferTH: 40, capacityTH: 120, floodTimerSec: 0, floodMaxSec: 10, isLavaFlooding: false },
      { id: 'hole-b', x: 50, bufferTH: 40, capacityTH: 120, floodTimerSec: 0, floodMaxSec: 10, isLavaFlooding: false },
      { id: 'hole-c', x: 80, bufferTH: 40, capacityTH: 120, floodTimerSec: 0, floodMaxSec: 10, isLavaFlooding: false },
    ];

    const state3Holes: GameState = {
      ...base,
      wells: [mkWell('well-a', 20), mkWell('well-b', 50), mkWell('well-c', 80)],
      discoveredReservoirIds: [res.id],
      activeReservoir: res,
      storageTherm: 90,
      plant: {
        ...base.plant,
        wellheadX: 20,
        depotX: 50,
        wellheads: holes,
        storageTankTH: 90,
        marketAllocations: { west: 2, east: 2 },
        rovers: [r1, r2, r3, r4, r5],
      },
    };

    const stepped = updateSimulation(0.25, state3Holes);
    const fleet = stepped.plant.rovers;

    // Distinct roles exist: 1 hole_to_depot, >=2 hole_to_market covering remaining holes, and >=1 depot_to_market
    expect(fleet.filter((r) => r.routeRole === 'hole_to_depot')).toHaveLength(1);
    expect(fleet.filter((r) => r.routeRole === 'hole_to_market').length).toBeGreaterThanOrEqual(2);
    expect(fleet.filter((r) => r.routeRole === 'depot_to_market').length).toBeGreaterThanOrEqual(1);

    // Every single active lava hole (20, 50, 80) is covered by at least 1 transporter
    const coveredXs = new Set(
      fleet
        .filter((r) => r.routeRole !== 'depot_to_market' && r.assignedWellheadX !== undefined)
        .map((r) => r.assignedWellheadX),
    );
    expect(coveredXs.has(20)).toBe(true);
    expect(coveredXs.has(50)).toBe(true);
    expect(coveredXs.has(80)).toBe(true);

    // Zero pileups: no single hole has more than 2 rovers assigned out of 5
    for (const x of [20, 50, 80]) {
      const countAtX = fleet.filter((r) => r.assignedWellheadX === x).length;
      expect(countAtX).toBeLessThanOrEqual(2);
    }

    // Dynamic coverage: when 4 active holes exist with only 4 rovers and depot has stock,
    // ALL 4 holes get covered first before any depot_to_market shuttle runs
    const holeD = { id: 'hole-d', x: 88, bufferTH: 35, capacityTH: 120, floodTimerSec: 0, floodMaxSec: 10, isLavaFlooding: false };
    const state4Holes4Rovers: GameState = {
      ...state3Holes,
      wells: [...state3Holes.wells, mkWell('well-d', 88)],
      plant: {
        ...state3Holes.plant,
        wellheads: [...holes, holeD],
        marketAllocations: { west: 2, east: 1 },
        rovers: [r1, r2, r3, r5],
      },
    };
    const covered4 = updateSimulation(0.25, state4Holes4Rovers);
    const covered4Xs = new Set(covered4.plant.rovers.map((r) => r.assignedWellheadX));
    expect(covered4Xs.size).toBe(4);
    expect(covered4.plant.rovers.some((r) => r.routeRole === 'depot_to_market')).toBe(false);
  });
});
