import { describe, expect, it } from 'vitest';
import { ZEPHYR_7_CONFIG } from '../../src/simulation/constants';
import { createLiveWellOrder } from '../../src/simulation/drilling';
import { generatePlanetParcels } from '../../src/simulation/generation';
import {
  TIME_BONUS_CREDITS_PER_MINUTE,
  computeTimeBonusCredits,
  settleGameState,
  settleRound,
} from '../../src/simulation/settlement';
import { createInitialPlantChainState, updateSimulation } from '../../src/simulation/update';
import type { GameState, LedgerEntry } from '../../src/game/types';

function makeSettlementBaseState(): GameState {
  const parcels = generatePlanetParcels(ZEPHYR_7_CONFIG, 42);
  const parcel = parcels[0];
  const reservoir = parcel.reservoirs[0];
  const mineral = parcel.minerals![0];

  return {
    schemaVersion: 2,
    seed: 42,
    planetId: ZEPHYR_7_CONFIG.id,
    planet: ZEPHYR_7_CONFIG,
    phase: 'operate',
    cash: 600,
    startingCash: 1000,
    ledger: [],
    parcels,
    auctions: {},
    auction: {
      parcelId: parcel.id,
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
    selectedParcelId: parcel.id,
    ownedParcelIds: [parcel.id],
    ownedParcelId: parcel.id,
    surveys: [
      {
        id: 'scan-1',
        parcelId: parcel.id,
        center: mineral.surfacePosition ?? mineral.position,
        radius: 22,
        cost: 30,
        timestamp: 1,
        revealedHotspots: [],
        revealedMinerals: [mineral],
        revealedFaultHints: [],
        revealedStableZones: [],
        approximateThermalZones: [],
        coveragePercent: 18,
      },
    ],
    echoScans: [],
    surveyResults: [],
    roverScans: [],
    wells: [
      {
        id: 'well-1',
        name: 'Well 1',
        parcelId: parcel.id,
        path: [{ x: 50, y: 18 }, reservoir.center],
        totalLength: 60,
        maxDepth: reservoir.depthMeters ?? 360,
        cost: 150,
        crossedLayers: ['ashstone', 'fracture', 'obsidian'],
        intersectedFaults: parcel.faults?.slice(0, 1).map((f) => f.id) ?? [],
        intersectedAquifers: [],
        tappedReservoirIds: [reservoir.id],
        flowContribution: reservoir.flowPotential,
        wellheadTempC: reservoir.temperature,
        status: 'active',
      },
    ],
    drillPath: [{ x: 50, y: 18 }, reservoir.center],
    drillSnapToLayer: false,
    drillSpeedLevel: 1,
    discoveredReservoirIds: [reservoir.id],
    activeReservoir: reservoir,
    startingHeat: reservoir.initialHeat,
    remainingHeat: reservoir.remainingHeat,
    plant: createInitialPlantChainState({
      pipeType: 'insulated',
      networkLength: 30,
      marketAllocations: { west: 0, east: 1 },
      roundDurationSeconds: 240,
    }),
    plantTelemetry: {
      temperatureC: reservoir.temperature,
      powerMW: 0,
      heatExchangerEfficiency: 0.94,
      storageTankLevelTH: 0,
      storageTankCapacityTH: 500,
      exportRateMW: 0,
      gridExportPrice: 140,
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
    networkLength: 30,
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
    currentPrice: 140,
    salesRevenue: 0,
    costs: { land: 200, survey: 30, drilling: 150, pipes: 40, upgrades: 0, operating: 0 },
    powerGeneratedMWh: 0,
    campaignRound: 1,
    totalCampaignProfit: 0,
    careerRevenue: 0,
    roundHistory: [],
    notice: '',
  };
}

describe('round settlement (real computed metrics, zero hardcoded placeholders)', () => {
  it('returns an auditable ledger, profit, and zeroed defaults when untouched', () => {
    const result = settleRound({
      revenue: 1_000,
      costs: { land: 180, survey: 40, drilling: 100, pipes: 60, upgrades: 50, operating: 20 },
      remainingHeat: 400,
      startingHeat: 1_000,
      unsoldTH: 10,
      closingPrice: 50,
      overflowTH: 14.5,
      roverTripsCompleted: 7,
    });

    expect(result.totalCosts).toBe(450);
    expect(result.constructionCost).toBe(110);
    expect(result.profit).toBe(550);
    expect(result.depletionFraction).toBeCloseTo(0.6);
    expect(result.depletion.thermalDepletionPercent).toBe(60);
    expect(result.depletion.thermalRemainingPercent).toBe(40);
    expect(result.depletion.mineralsDepletionPercent).toBe(0);
    expect(result.depletion.stableGroundRemainingPercent).toBe(100);
    expect(result.unsoldTH).toBe(10);
    expect(result.overflowTH).toBe(14.5);
    expect(result.roverTripsCompleted).toBe(7);
    expect(result.unsoldValue).toBe(500);
    expect(result.roiPercent).toBeCloseTo(122.2, 1);

    const zeroDepletion = settleRound({
      revenue: 0,
      costs: { land: 100, survey: 0, drilling: 0, pipes: 0, upgrades: 0, operating: 0 },
      remainingHeat: 1_000,
      startingHeat: 1_000,
      unsoldTH: 0,
      closingPrice: 120,
    });
    expect(zeroDepletion.depletion.thermalDepletionPercent).toBe(0);
    expect(zeroDepletion.depletion.thermalRemainingPercent).toBe(100);
    expect(zeroDepletion.depletion.mineralsDepletionPercent).toBe(0);
    expect(zeroDepletion.depletion.stableGroundRemainingPercent).toBe(100);
  });

  it('computes real settlement metrics from GameState including minerals, stability, MW, and ROI', () => {
    const state = makeSettlementBaseState();
    const parcel = state.parcels[0];

    const run = updateSimulation(120, state);
    const settlement = settleGameState(run);

    expect(settlement.discoveredMineralsCount).toBeGreaterThanOrEqual(1);
    expect(settlement.totalMineralsCount).toBe(parcel.minerals!.length);
    expect(settlement.thermalExtractedTH).toBeGreaterThan(0);
    expect(settlement.depletion.thermalDepletionPercent).toBeGreaterThan(0);
    expect(settlement.powerGeneratedMWh).toBeGreaterThan(0);
    expect(settlement.revenue).toBeCloseTo(run.plant.rovers[0].totalRevenueEarned, 4);
    expect(settlement.roverTripsCompleted).toBe(run.plant.rovers[0].tripsCompleted);
    expect(settlement.avgOutputMW).toBeGreaterThan(0);
    expect(settlement.peakOutputMW).toBeGreaterThanOrEqual(settlement.avgOutputMW);
    expect(settlement.utilizationPercent).toBeGreaterThan(0);
    expect(settlement.wellsDrilled).toBe(1);
    expect(settlement.reservoirsTapped).toBe(1);
    expect(settlement.groundStabilityScore).toBeGreaterThanOrEqual(0);
    expect(settlement.groundStabilityScore).toBeLessThanOrEqual(100);
    expect(settlement.totalCosts).toBeCloseTo(
      run.costs.land +
        run.costs.survey +
        run.costs.drilling +
        run.costs.pipes +
        run.costs.upgrades +
        run.costs.operating,
      6,
    );
  });

  it('reconciles upgrade ledger entries (upgrades/upgrade), scanCars echoScan costs, depot overflow, and rover revenue', () => {
    const base = makeSettlementBaseState();
    const parcel = base.parcels[0];

    const upgradeLedger: LedgerEntry[] = [
      { kind: 'cost', category: 'upgrades', amount: 80, balanceAfter: 520, detail: 'Drill Speed Mk II' },
      { kind: 'cost', category: 'upgrades', amount: 95, balanceAfter: 425, detail: 'Rover Capacity Mk II' },
      { kind: 'cost', category: 'upgrades', amount: 90, balanceAfter: 335, detail: 'Thermal Depot Mk II' },
      { kind: 'cost', category: 'upgrade' as LedgerEntry['category'], amount: 85, balanceAfter: 250, detail: 'Second Rover' },
      { kind: 'cost', category: 'survey', amount: 35, balanceAfter: 215, detail: 'Scan Car Dispatch' },
    ];

    const state: GameState = {
      ...base,
      ledger: upgradeLedger,
      costs: { ...base.costs, survey: 30, upgrades: 0 },
      echoScans: [
        {
          id: 'echo-1',
          parcelId: parcel.id,
          scanX: 42,
          radiusX: 28,
          cost: 35,
          timestamp: 100,
          pings: [],
        },
        {
          id: 'echo-2',
          parcelId: parcel.id,
          scanX: 68,
          radiusX: 28,
          cost: 35,
          timestamp: 200,
          pings: [],
        },
      ],
      plant: {
        ...base.plant,
        wellheadBufferTH: 15,
        storageTankTH: 25,
        overflowTH: 12,
        totalExportedMWh: 0,
        totalExportRevenue: 0,
        rovers: [
          {
            ...base.plant.rovers[0],
            cargoTH: 10,
            tripsCompleted: 4,
            totalRevenueEarned: 185,
          },
          {
            id: 'rover-2',
            name: 'Hauler-2',
            x: 50,
            targetSide: 'west',
            state: 'idle',
            cargoTH: 0,
            capacityTH: 65,
            speedUnitsPerSec: 21,
            tripsCompleted: 3,
            totalRevenueEarned: 140,
          },
        ],
      },
      salesRevenue: 0,
    };

    const settlement = settleGameState(state);

    // Upgrades reconciled from both 'upgrades' (80+95+90) and 'upgrade' (85) = 350
    expect(settlement.costs.upgrades).toBe(350);
    // Survey reconciled with echoScans costs (35 + 35 = 70 > 35 ledger > 30 base)
    expect(settlement.costs.survey).toBe(70);
    // Rover earnings totaled across fleet (185 + 140 = 325)
    expect(settlement.revenue).toBe(325);
    expect(settlement.roverTripsCompleted).toBe(7);
    // Leftover exit-hole buffer (15) + depot (25) + in-transit cargo (10) counted in unsoldTH; vented overflow tracked separately
    expect(settlement.unsoldTH).toBe(50);
    expect(settlement.overflowTH).toBe(12);
    expect(settlement.unsoldValue).toBeCloseTo(50 * 140, 6);
    expect(settlement.totalCosts).toBe(200 + 70 + 150 + 40 + 350 + 0);
    expect(settlement.profit).toBe(325 - settlement.totalCosts);
  });

  it('settles full 240s round with live-drilled well and rover deliveries to dual markets', () => {
    const base = makeSettlementBaseState();
    const parcel = base.parcels[0];
    const reservoir = parcel.reservoirs[0];
    const liveWell = createLiveWellOrder(
      'well-live',
      'Well Live',
      [{ x: reservoir.center.x, y: 18 }, reservoir.center],
      parcel,
      { drillSpeedLevel: 2 },
    );

    const state: GameState = {
      ...base,
      wells: [liveWell],
      discoveredReservoirIds: [],
      activeReservoir: undefined,
      drillSpeedLevel: 2,
    };

    const ended = updateSimulation(240, state);
    expect(ended.plant.operatingState).toBe('completed');
    expect(ended.settlement).toBeDefined();
    expect(ended.plant.rovers[0].tripsCompleted).toBeGreaterThan(5);
    expect(ended.settlement!.roverTripsCompleted).toBe(ended.plant.rovers[0].tripsCompleted);
    expect(ended.settlement!.revenue).toBeGreaterThan(0);
    expect(ended.settlement!.reservoirsTapped).toBe(1);
    expect(ended.settlement!.wellsDrilled).toBe(1);
  });

  it('computes pro-rated early-finish time bonus credits at 100 per remaining minute', () => {
    expect(TIME_BONUS_CREDITS_PER_MINUTE).toBe(100);
    expect(computeTimeBonusCredits(0)).toBe(0);
    expect(computeTimeBonusCredits(-15)).toBe(0);
    expect(computeTimeBonusCredits(Number.NaN)).toBe(0);
    expect(computeTimeBonusCredits(Number.POSITIVE_INFINITY)).toBe(0);
    expect(computeTimeBonusCredits(30)).toBe(50);
    expect(computeTimeBonusCredits(60)).toBe(100);
    expect(computeTimeBonusCredits(90)).toBe(150);
    expect(computeTimeBonusCredits(150)).toBe(250);
    expect(computeTimeBonusCredits(180)).toBe(300);
    expect(computeTimeBonusCredits(600)).toBe(1_000);
  });

  it('includes timeBonus in settleRound profit and ROI without inflating operational revenue', () => {
    const withBonus = settleRound({
      revenue: 500,
      costs: { land: 200, survey: 50, drilling: 150, pipes: 0, upgrades: 0, operating: 0 },
      remainingHeat: 500,
      startingHeat: 1_000,
      unsoldTH: 0,
      closingPrice: 40,
      timeBonus: 300,
      remainingTimeSeconds: 180,
    });

    expect(withBonus.revenue).toBe(500);
    expect(withBonus.timeBonus).toBe(300);
    expect(withBonus.remainingTimeSeconds).toBe(180);
    expect(withBonus.totalCosts).toBe(400);
    expect(withBonus.profit).toBe(400); // 500 + 300 - 400
    expect(withBonus.profitPercentage).toBe(100);
    expect(withBonus.roiPercent).toBe(100);

    const zeroCostWithBonusOnly = settleRound({
      revenue: 0,
      costs: { land: 0, survey: 0, drilling: 0, pipes: 0, upgrades: 0, operating: 0 },
      remainingHeat: 1_000,
      startingHeat: 1_000,
      unsoldTH: 0,
      closingPrice: 40,
      timeBonus: 150,
      remainingTimeSeconds: 90,
    });
    expect(zeroCostWithBonusOnly.profit).toBe(150);
    expect(zeroCostWithBonusOnly.profitPercentage).toBe(100);
    expect(zeroCostWithBonusOnly.roiPercent).toBe(100);
  });

  it('only includes time bonus in settleGameState when includeTimeBonus is explicitly enabled', () => {
    const base = makeSettlementBaseState();
    const state: GameState = {
      ...base,
      salesRevenue: 600,
      plant: {
        ...base.plant,
        totalExportRevenue: 600,
        roundTimeRemainingSeconds: 150,
      },
    };

    const snapshot = settleGameState(state);
    expect(snapshot.timeBonus).toBeUndefined();
    expect(snapshot.remainingTimeSeconds).toBeUndefined();
    expect(snapshot.profit).toBe(600 - snapshot.totalCosts);

    const finalized = settleGameState(state, { includeTimeBonus: true });
    expect(finalized.revenue).toBe(600);
    expect(finalized.timeBonus).toBe(250);
    expect(finalized.remainingTimeSeconds).toBe(150);
    expect(finalized.profit).toBe(600 + 250 - finalized.totalCosts);
  });
});
