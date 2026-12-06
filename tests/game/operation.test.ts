import { describe, expect, it } from 'vitest';
import {
  advanceOperation,
  buyTransportRover,
  confirmDrillPath,
  createRoundSession,
  proceedToOperations,
  purchaseUpgrade,
  setDispatchPolicy,
  setExtractionRate,
  setMarketVehicleAllocation,
  setSimulationSpeed,
  settleSession,
  startLiveWellDrilling,
  tickSession,
  toggleSimulationPause,
  upgradeDepotCapacity,
  upgradeRoverCapacity,
} from '../../src/game/session';

describe('networked operation & simulation loop', () => {
  it('routes produced heat through the closed circulation network and updates PlantChainState', () => {
    let session = createRoundSession(42, 10_000);
    const parcel = session.parcels[0];
    const reservoir = parcel.reservoirs[0];
    session = {
      ...session,
      phase: 'drill',
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
    };
    session = confirmDrillPath(session, [{ x: reservoir.center.x, y: 18 }, reservoir.center]);
    session = setMarketVehicleAllocation(session, 'west', 1);

    const operated = advanceOperation(session, 30);

    expect(operated.pipeFlow).toBeGreaterThan(0);
    expect(operated.pipeHeatLoss).toBeGreaterThanOrEqual(0);
    expect(operated.powerGeneratedMWh).toBeGreaterThan(0);
    expect(operated.salesRevenue).toBeGreaterThan(0);
    expect(operated.plant.roundTimeRemainingSeconds).toBe(570);
  });

  it('respects pause and speed multipliers via tickSession and completes at 600s', () => {
    let session = createRoundSession(42, 10_000);
    const parcel = session.parcels[0];
    const reservoir = parcel.reservoirs[0];
    session = {
      ...session,
      phase: 'drill',
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
    };
    session = confirmDrillPath(session, [{ x: reservoir.center.x, y: 18 }, reservoir.center]);

    session = toggleSimulationPause(session);
    const pausedTick = tickSession(session, 10);
    expect(pausedTick.elapsedSeconds).toBe(0);
    expect(pausedTick.plant.operatingState).toBe('paused');

    session = toggleSimulationPause(pausedTick);
    session = setSimulationSpeed(session, 3);
    const fastTick = tickSession(session, 10);
    expect(fastTick.elapsedSeconds).toBe(30);
    expect(fastTick.plant.roundTimeRemainingSeconds).toBe(570);

    const endTick = tickSession(fastTick, 200);
    expect(endTick.plant.operatingState).toBe('completed');
    expect(endTick.plant.roundTimeRemainingSeconds).toBe(0);
    expect(endTick.settlement).toBeDefined();
  });

  it('applies the three upgrades and updates ledger & PlantChainState', () => {
    const session = createRoundSession(42, 10_000);
    const upgraded = purchaseUpgrade(
      purchaseUpgrade(purchaseUpgrade(session, 'drill'), 'pipes'),
      'exchanger',
    );

    expect(upgraded.upgrades).toEqual({ drill: 1, pipes: 1, exchanger: 1 });
    expect(upgraded.costs.upgrades).toBe(420);
    expect(upgraded.pipeType).toBe('insulated');
    expect(upgraded.plant.hotPipe.type).toBe('insulated');
    expect(upgraded.plant.heatExchanger.upgradeLevel).toBe(1);
    expect(upgraded.ledger).toHaveLength(3);
  });

  it('adjusts extraction rate across active wells and updates plant flow & output', () => {
    let session = createRoundSession(42, 10_000);
    const parcel = session.parcels[0];
    const reservoir = parcel.reservoirs[0];
    session = {
      ...session,
      phase: 'drill',
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
    };
    session = confirmDrillPath(session, [{ x: reservoir.center.x, y: 18 }, reservoir.center]);
    session = setMarketVehicleAllocation(session, 'east', 1);

    const lowFlow = setExtractionRate(session, 3);
    expect(lowFlow.plant.wellFlow).toBe(3);
    const lowTick = tickSession(lowFlow, 25);

    const highFlow = setExtractionRate(session, 8);
    expect(highFlow.plant.wellFlow).toBe(8);
    const highTick = tickSession(highFlow, 25);

    expect(highTick.powerGeneratedMWh).toBeGreaterThan(lowTick.powerGeneratedMWh);
  });

  it('supports dispatch policies, buying & upgrading transport rovers, building/upgrading depot capacity, and rover sales', () => {
    let session = createRoundSession(42, 5_000);
    const parcel = session.parcels[0];
    const reservoir = parcel.reservoirs[0];
    session = {
      ...session,
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
      phase: 'survey',
    };
    session = proceedToOperations(session);
    expect(session.depotLevel).toBe(0);
    expect(session.storageCapacity).toBe(0);

    // Build initial Depot (Lv 0 -> Lv 1: 500 TH, €90) and upgrade to Lv 2 (900 TH, €140)
    session = upgradeDepotCapacity(session);
    expect(session.depotLevel).toBe(1);
    expect(session.plant.depotLevel).toBe(1);
    expect(session.storageCapacity).toBe(500);
    expect(session.plant.storageCapacityTH).toBe(500);
    expect(session.costs.upgrades).toBe(90);

    session = upgradeDepotCapacity(session);
    expect(session.depotLevel).toBe(2);
    expect(session.plant.depotLevel).toBe(2);
    expect(session.storageCapacity).toBe(900);
    expect(session.plant.storageCapacityTH).toBe(900);
    expect(session.costs.upgrades).toBe(230);

    // Buy 2nd transport rover (€75) & upgrade fleet chassis (Lv 1 -> Lv 2: 130 TH, 21 u/s, €95)
    session = buyTransportRover(session);
    expect(session.plant.rovers).toHaveLength(2);
    expect(session.plant.rovers[1].duty).toBe('depot');
    expect(session.costs.upgrades).toBe(305);

    session = upgradeRoverCapacity(session);
    expect(session.roverCapacityLevel).toBe(2);
    expect(session.plant.roverCapacityLevel).toBe(2);
    expect(session.plant.rovers.every((r) => r.capacityTH === 130 && r.speedUnitsPerSec === 21)).toBe(true);
    expect(session.costs.upgrades).toBe(400);

    // Hold policy stops dispatch, then East policy routes rovers to East Basin Exchange
    session = setDispatchPolicy(session, 'hold');
    expect(session.plant.dispatchPolicy).toBe('hold');
    expect(session.plant.exportActive).toBe(false);

    session = startLiveWellDrilling(session, [
      { x: reservoir.center.x, y: 18 },
      { x: reservoir.center.x, y: reservoir.center.y },
    ]);

    for (let i = 0; i < 180; i++) {
      session = tickSession(session, 0.25);
    }
    expect(session.wells[0].status).toBe('active');
    expect(session.storageTherm).toBeGreaterThan(0);
    expect(session.salesRevenue).toBe(0);

    session = setDispatchPolicy(session, 'east');
    expect(session.plant.dispatchPolicy).toBe('east');
    expect(session.plant.exportActive).toBe(true);

    for (let i = 0; i < 40; i++) {
      session = tickSession(session, 0.25);
    }
    expect(session.salesRevenue).toBeGreaterThan(0);
    expect(session.powerGeneratedMWh).toBeGreaterThan(0);
    expect(session.plant.rovers.some((r) => r.tripsCompleted > 0)).toBe(true);

    const settled = settleSession(session);
    expect(settled.costs.upgrades).toBe(400);
    expect(settled.revenue).toBeCloseTo(session.salesRevenue, 2);
  });

  it('supports up to 6 transport rovers, wheel market allocation clamping, and wellhead syncing', () => {
    let session = createRoundSession(42, 5_000);
    const parcel = session.parcels[0];
    const reservoir = parcel.reservoirs[0];
    session = {
      ...session,
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
      phase: 'survey',
    };
    session = proceedToOperations(session);

    // Buy up to max 6 rovers (75 + 115 + 165 + 225 + 295 = $875)
    for (let i = 0; i < 5; i++) {
      session = buyTransportRover(session);
    }
    expect(session.plant.rovers).toHaveLength(6);
    expect(session.rovers).toHaveLength(6);
    expect(session.costs.upgrades).toBe(875);
    expect(session.plant.rovers.every((r) => r.duty === 'depot')).toBe(true);

    // 7th rover purchase is blocked cleanly
    const capped = buyTransportRover(session);
    expect(capped.plant.rovers).toHaveLength(6);
    expect(capped.notice).toContain('max (6 rovers)');

    // Market wheel allocation clamps to [0, rovers.length - otherSideCount]
    session = setMarketVehicleAllocation(session, 'west', 4);
    expect(session.plant.marketAllocations).toEqual({ west: 4, east: 0 });
    expect(session.marketAllocations).toEqual({ west: 4, east: 0 });
    expect(session.rovers?.map((r) => r.duty)).toEqual([
      'west',
      'west',
      'west',
      'west',
      'depot',
      'depot',
    ]);

    // Requesting 5 on east while west has 4 auto-steals from west -> { west: 1, east: 5 }
    session = setMarketVehicleAllocation(session, 'east', 5);
    expect(session.plant.marketAllocations).toEqual({ west: 1, east: 5 });
    expect(session.rovers?.map((r) => r.duty)).toEqual([
      'west',
      'east',
      'east',
      'east',
      'east',
      'east',
    ]);

    // Increasing east by 1 when all vehicles are allocated auto-decrements west by 1 -> { west: 0, east: 6 }
    session = setMarketVehicleAllocation(session, 'east', 6);
    expect(session.plant.marketAllocations).toEqual({ west: 0, east: 6 });

    // Setting west to 1 auto-steals 1 from east -> { west: 1, east: 5 }, then reducing east to 2 leaves 3 rovers on depot fallback
    session = setMarketVehicleAllocation(session, 'west', 1);
    expect(session.plant.marketAllocations).toEqual({ west: 1, east: 5 });
    session = setMarketVehicleAllocation(session, 'east', 2);
    expect(session.plant.marketAllocations).toEqual({ west: 1, east: 2 });
    expect(session.rovers?.map((r) => r.duty)).toEqual([
      'west',
      'east',
      'east',
      'depot',
      'depot',
      'depot',
    ]);

    // Start live well and verify tickSession syncs wellheadX, wellheadBufferTH, lavaFillProgress01
    session = startLiveWellDrilling(session, [
      { x: 26, y: 18 },
      { x: reservoir.center.x, y: reservoir.center.y },
    ]);
    expect(session.wells[0].lavaFillProgress01).toBe(0);

    for (let i = 0; i < 180; i++) {
      session = tickSession(session, 0.25);
    }
    expect(session.wells[0].status).toBe('active');
    expect(session.wells[0].lavaFillProgress01).toBe(1);
    expect(session.plant.wellheadX).toBe(26);
    expect(session.salesRevenue).toBeGreaterThan(0);
  });
});
