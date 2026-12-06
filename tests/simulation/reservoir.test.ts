import { describe, expect, it } from 'vitest';
import { ZEPHYR_7_CONFIG } from '../../src/simulation/constants';
import { generateCaldera7Parcels, generatePlanetParcels } from '../../src/simulation/generation';
import {
  computePlantTelemetry,
  deriveReservoirTemperature,
  produceFromReservoir,
} from '../../src/simulation/reservoir';
import type { Reservoir } from '../../src/simulation/types';
import { createInitialPlantChainState, updateSimulation } from '../../src/simulation/update';
import type { GameState } from '../../src/game/types';

describe('finite reservoirs & deterministic temperature curve', () => {
  it('consumes thermal inventory and lowers output as the reservoir depletes', () => {
    const reservoir = generateCaldera7Parcels(6)[0].reservoirs[0];
    const first = produceFromReservoir(reservoir, { flowRate: 10, seconds: 60 });
    const second = produceFromReservoir(first.reservoir, { flowRate: 10, seconds: 60 });

    expect(first.thermalOutput).toBeGreaterThan(0);
    expect(second.thermalOutput).toBeGreaterThan(0);
    expect(first.reservoir.remainingHeat).toBeLessThan(reservoir.remainingHeat);
    expect(second.thermalOutput).toBeLessThan(first.thermalOutput);
    expect(first.temperature).toBeCloseTo(
      deriveReservoirTemperature(reservoir, first.reservoir.remainingHeat),
      8,
    );
  });

  it('produces identical remainingHeat and temperature across 1x60s vs 60x1s ticks (no exponential compounding bug)', () => {
    const base = generateCaldera7Parcels(12)[0].reservoirs[0];
    const singleStep = produceFromReservoir(base, { flowRate: 8, seconds: 60 });

    let stepped = base;
    let totalExtracted = 0;
    for (let i = 0; i < 60; i++) {
      const res = produceFromReservoir(stepped, { flowRate: 8, seconds: 1 });
      stepped = res.reservoir;
      totalExtracted += res.thermalOutput;
    }

    expect(stepped.remainingHeat).toBeCloseTo(singleStep.reservoir.remainingHeat, 6);
    expect(stepped.temperature).toBeCloseTo(singleStep.temperature, 6);
    expect(totalExtracted).toBeCloseTo(singleStep.thermalOutput, 6);
  });

  it('never replenishes, never goes negative, and stops automatically when depleted', () => {
    const reservoir = generateCaldera7Parcels(7)[0].reservoirs[0];
    const result = produceFromReservoir(reservoir, { flowRate: 1_000_000, seconds: 1_000_000 });

    expect(result.reservoir.remainingHeat).toBe(0);
    expect(result.thermalOutput).toBeCloseTo(reservoir.remainingHeat, 8);
    expect(result.depleted).toBe(true);

    const afterDepletion = produceFromReservoir(result.reservoir, { flowRate: 10, seconds: 30 });
    expect(afterDepletion.thermalOutput).toBe(0);
    expect(afterDepletion.fluidFlow).toBe(0);
    expect(afterDepletion.depleted).toBe(true);
    expect(afterDepletion.reservoir.remainingHeat).toBe(0);

    const telemetry = computePlantTelemetry(afterDepletion.reservoir, { flowRate: 10 });
    expect(telemetry.powerMW).toBe(0);
    expect(telemetry.exportRateMW).toBe(0);
    expect(telemetry.returnFluidLoopFlow).toBe(0);
    expect(telemetry.thermalDepletionPercent).toBe(100);
  });

  it('enforces maxExtractionRate when lower than flowPotential', () => {
    const base: Reservoir = {
      id: 'res-capped',
      center: { x: 50, y: 70 },
      radius: 10,
      initialTemperature: 300,
      temperature: 300,
      pressure: 80,
      flowPotential: 12,
      maxExtractionRate: 4,
      initialHeat: 1_000,
      remainingHeat: 1_000,
    };
    const capped = produceFromReservoir(base, { flowRate: 12, seconds: 10 });
    const uncapped = produceFromReservoir({ ...base, maxExtractionRate: 12 }, { flowRate: 12, seconds: 10 });

    expect(capped.fluidFlow).toBe(4);
    expect(capped.thermalOutput).toBeLessThan(uncapped.thermalOutput);
  });

  it('drains residual Thermal Depot inventory via rovers once tapped reservoirs deplete', () => {
    const parcels = generatePlanetParcels(ZEPHYR_7_CONFIG, 42);
    const parcel = parcels[0];
    const tinyReservoir: Reservoir = {
      ...parcel.reservoirs[0],
      initialHeat: 8,
      remainingHeat: 8,
    };
    const updatedParcels = parcels.map((p, idx) =>
      idx === 0 ? { ...p, reservoirs: [tinyReservoir, p.reservoirs[1]] } : p,
    );
    const plant = {
      ...createInitialPlantChainState({
        pipeType: 'insulated',
        networkLength: 20,
        marketAllocations: { west: 0, east: 1 },
      }),
      operatingState: 'running' as const,
    };

    const state: GameState = {
      schemaVersion: 2,
      seed: 42,
      planetId: ZEPHYR_7_CONFIG.id,
      planet: ZEPHYR_7_CONFIG,
      phase: 'operate',
      cash: 500,
      startingCash: 1000,
      ledger: [],
      parcels: updatedParcels,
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
      surveys: [],
      surveyResults: [],
      roverScans: [],
      wells: [
        {
          id: 'well-tiny',
          name: 'Well Tiny',
          parcelId: parcel.id,
          path: [
            { x: 50, y: 18 },
            {
              x: tinyReservoir.center.x,
              y: Math.min(99, tinyReservoir.center.y + tinyReservoir.radius * 0.72),
            },
          ],
          totalLength: 60,
          maxDepth: 350,
          cost: 120,
          crossedLayers: ['ashstone'],
          intersectedFaults: [],
          intersectedAquifers: [],
          tappedReservoirIds: [tinyReservoir.id],
          flowContribution: tinyReservoir.flowPotential,
          wellheadTempC: tinyReservoir.temperature,
          status: 'active',
        },
      ],
      drillPath: [
        { x: 50, y: 18 },
        {
          x: tinyReservoir.center.x,
          y: Math.min(99, tinyReservoir.center.y + tinyReservoir.radius * 0.72),
        },
      ],
      drillSnapToLayer: false,
      discoveredReservoirIds: [tinyReservoir.id],
      activeReservoir: tinyReservoir,
      startingHeat: 8,
      remainingHeat: 8,
      plant,
      plantTelemetry: {
        temperatureC: tinyReservoir.temperature,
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
      networkLength: 20,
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
      costs: { land: 200, survey: 30, drilling: 120, pipes: 20, upgrades: 0, operating: 0 },
      powerGeneratedMWh: 0,
      campaignRound: 1,
      totalCampaignProfit: 0,
      careerRevenue: 0,
      roundHistory: [],
      notice: '',
    };

    // Residual inventory is drained from both exit hole and depot once reservoir depletes
    const afterDrain = updateSimulation(15, state);
    expect(afterDrain.remainingHeat).toBe(0);
    expect(afterDrain.plant.wellheadBufferTH).toBe(0);
    expect(afterDrain.plant.storageTankTH).toBe(0);
    expect(afterDrain.plant.rovers[0].tripsCompleted).toBeGreaterThanOrEqual(1);
    expect(afterDrain.salesRevenue).toBeGreaterThan(0);
    expect(afterDrain.plant.operatingState).toBe('depleted');
  });

  it('gates reservoir extraction until bottom-to-top lavaFillProgress01 reaches 1', () => {
    const parcels = generatePlanetParcels(ZEPHYR_7_CONFIG, 42);
    const parcel = parcels[0];
    const reservoir = parcel.reservoirs[0];
    const plant = createInitialPlantChainState({ pipeType: 'insulated', networkLength: 20 });

    const state: GameState = {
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
      surveys: [],
      surveyResults: [],
      roverScans: [],
      wells: [
        {
          id: 'well-rising',
          name: 'Well Rising',
          parcelId: parcel.id,
          path: [{ x: 25, y: 18 }, reservoir.center],
          totalLength: 60,
          maxDepth: 350,
          cost: 120,
          crossedLayers: ['ashstone'],
          intersectedFaults: [],
          intersectedAquifers: [],
          tappedReservoirIds: [reservoir.id],
          flowContribution: reservoir.flowPotential,
          wellheadTempC: reservoir.temperature,
          status: 'active',
          lavaFillProgress01: 0,
        },
      ],
      drillPath: [{ x: 50, y: 18 }, reservoir.center],
      drillSnapToLayer: false,
      discoveredReservoirIds: [reservoir.id],
      activeReservoir: reservoir,
      startingHeat: reservoir.initialHeat,
      remainingHeat: reservoir.remainingHeat,
      plant,
      plantTelemetry: {
        temperatureC: reservoir.temperature,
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
      networkLength: 20,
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
      costs: { land: 200, survey: 30, drilling: 120, pipes: 20, upgrades: 0, operating: 0 },
      powerGeneratedMWh: 0,
      campaignRound: 1,
      totalCampaignProfit: 0,
      careerRevenue: 0,
      roundHistory: [],
      notice: '',
    };

    const rising = updateSimulation(2.0, state);
    expect(rising.wells[0].lavaFillProgress01).toBeLessThan(1);
    expect(rising.remainingHeat).toBe(reservoir.remainingHeat);
    expect(rising.plant.wellheadBufferTH).toBe(0);

    const surfaced = updateSimulation(2.0, rising);
    expect(surfaced.wells[0].lavaFillProgress01).toBe(1);
    expect(surfaced.remainingHeat).toBeLessThan(reservoir.remainingHeat);
    expect(surfaced.plant.wellheadBufferTH).toBeGreaterThan(0);
  });

  it('stops consuming lava once the reservoir surface drops below the pipe tip and resumes only when drilled deeper', () => {
    const parcels = generatePlanetParcels(ZEPHYR_7_CONFIG, 42);
    const parcel = parcels[0];
    const targetRes: Reservoir = {
      ...parcel.reservoirs[0],
      initialHeat: 200,
      remainingHeat: 200,
    };
    const updatedParcels = parcels.map((p, idx) =>
      idx === 0 ? { ...p, reservoirs: [targetRes, ...p.reservoirs.slice(1)] } : p,
    );
    const plant = {
      ...createInitialPlantChainState({
        pipeType: 'insulated',
        networkLength: 20,
        marketAllocations: { west: 0, east: 1 },
      }),
      operatingState: 'running' as const,
    };

    const shallowState: GameState = {
      schemaVersion: 2,
      seed: 42,
      planetId: ZEPHYR_7_CONFIG.id,
      planet: ZEPHYR_7_CONFIG,
      phase: 'operate',
      cash: 500,
      startingCash: 1000,
      ledger: [],
      parcels: updatedParcels,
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
      surveys: [],
      surveyResults: [],
      roverScans: [],
      wells: [
        {
          id: 'well-mid',
          name: 'W-01',
          parcelId: parcel.id,
          path: [{ x: targetRes.center.x, y: 18 }, { x: targetRes.center.x, y: targetRes.center.y }],
          totalLength: 55,
          maxDepth: 375,
          cost: 100,
          crossedLayers: ['ashstone'],
          intersectedFaults: [],
          intersectedAquifers: [],
          tappedReservoirIds: [targetRes.id],
          flowContribution: targetRes.flowPotential,
          wellheadTempC: targetRes.temperature,
          status: 'active',
          lavaFillProgress01: 1,
        },
      ],
      drillPath: [{ x: targetRes.center.x, y: 18 }, { x: targetRes.center.x, y: targetRes.center.y }],
      drillSnapToLayer: false,
      discoveredReservoirIds: [targetRes.id],
      activeReservoir: targetRes,
      startingHeat: 200,
      remainingHeat: 200,
      plant,
      plantTelemetry: {
        temperatureC: targetRes.temperature,
        powerMW: 0,
        heatExchangerEfficiency: 0.94,
        storageTankLevelTH: 0,
        storageTankCapacityTH: 0,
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
      storageCapacity: 0,
      pipeType: 'insulated',
      networkLength: 20,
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
      costs: { land: 200, survey: 30, drilling: 100, pipes: 20, upgrades: 0, operating: 0 },
      powerGeneratedMWh: 0,
      campaignRound: 1,
      totalCampaignProfit: 0,
      careerRevenue: 0,
      roundHistory: [],
      notice: '',
    };

    // Single large step and fine ticks must both halt at 50% (100 TH) — never below pipe tip!
    const singleBig = updateSimulation(120, shallowState);
    let stepped = shallowState;
    for (let i = 0; i < 240; i++) {
      stepped = updateSimulation(0.5, stepped);
    }
    expect(singleBig.remainingHeat).toBeCloseTo(100, 4);
    expect(stepped.remainingHeat).toBeCloseTo(100, 4);
    expect(stepped.plant.operatingState).toBe('running');
    expect(stepped.notice).toContain('Pipe above lava level');

    // Out-of-bubble pipe with stale tappedReservoirIds consumes 0 lava
    const outOfBubbleState: GameState = {
      ...shallowState,
      wells: [
        {
          ...shallowState.wells[0],
          path: [{ x: targetRes.center.x, y: 18 }, { x: targetRes.center.x, y: 24 }],
        },
      ],
    };
    const outTick = updateSimulation(30, outOfBubbleState);
    expect(outTick.remainingHeat).toBe(200);

    // Extending via deeper branch into bottom half resumes consumption all the way to 0
    const deepBranchState: GameState = {
      ...stepped,
      wells: [
        ...stepped.wells,
        {
          id: 'well-deep-branch',
          name: 'W-02',
          parcelId: parcel.id,
          parentWellId: 'well-mid',
          branchFromPoint: { x: targetRes.center.x, y: targetRes.center.y - 4 },
          path: [
            { x: targetRes.center.x, y: targetRes.center.y - 4 },
            { x: targetRes.center.x, y: Math.min(99, targetRes.center.y + targetRes.radius * 0.72) },
          ],
          totalLength: 14,
          maxDepth: 420,
          cost: 40,
          crossedLayers: ['obsidian'],
          intersectedFaults: [],
          intersectedAquifers: [],
          tappedReservoirIds: [targetRes.id],
          flowContribution: targetRes.flowPotential,
          wellheadTempC: targetRes.temperature,
          status: 'active',
          lavaFillProgress01: 1,
        },
      ],
    };
    const finished = updateSimulation(120, deepBranchState);
    expect(finished.remainingHeat).toBe(0);
    expect(finished.plant.operatingState).toBe('depleted');
  });
});
