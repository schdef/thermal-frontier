import { describe, expect, it } from 'vitest';
import {
  advanceOperation,
  buyTransportRover,
  confirmDrillPath,
  createRoundSession,
  drillWell,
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

    // Buy 2nd transport rover (€75) & upgrade fleet chassis (Lv 1 -> Lv 2: 39 TH, 21 u/s, €95)
    session = buyTransportRover(session);
    expect(session.plant.rovers).toHaveLength(2);
    expect(session.plant.rovers[1].duty).toBe('depot');
    expect(session.costs.upgrades).toBe(305);

    session = upgradeRoverCapacity(session);
    expect(session.roverCapacityLevel).toBe(2);
    expect(session.plant.roverCapacityLevel).toBe(2);
    expect(session.plant.rovers.every((r) => r.capacityTH === 39 && r.speedUnitsPerSec === 21)).toBe(true);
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

  it('connects dry wells and new surface wells into active pipes, splitting lava across surface exits without double-extracting heat', () => {
    // Compare single active well heat extraction vs connected active + dry surface well
    let baseSingle = createRoundSession(42, 10_000);
    const parcel = baseSingle.parcels[0];
    const reservoir = parcel.reservoirs[0];
    const activeX = reservoir.center.x;
    const dryX = activeX <= 65 ? activeX + 25 : activeX - 25;

    baseSingle = {
      ...baseSingle,
      phase: 'drill',
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
    };
    baseSingle = drillWell(baseSingle, [
      { x: activeX, y: 18 },
      { x: activeX, y: reservoir.center.y },
    ]);
    const singleAfterOps = advanceOperation(baseSingle, 12);
    const singleHeatRemaining =
      singleAfterOps.parcels
        .find((p) => p.id === parcel.id)!
        .reservoirs.find((r) => r.id === reservoir.id)!.remainingHeat;

    // 1. Dry well + Active well + Connecting pipe via drillWell -> activates both & splits lava across 2 surface exits
    let connected = createRoundSession(42, 10_000);
    connected = {
      ...connected,
      phase: 'drill',
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
    };
    connected = drillWell(
      connected,
      [
        { x: dryX, y: 18 },
        { x: dryX, y: 55 },
      ],
      { proceedToOperate: false },
    );
    expect(connected.wells[0].status).toBe('dry');

    connected = drillWell(
      connected,
      [
        { x: activeX, y: 18 },
        { x: activeX, y: reservoir.center.y },
      ],
      { proceedToOperate: false },
    );
    expect(connected.wells[1].status).toBe('active');

    connected = drillWell(connected, [
      { x: dryX, y: 45 },
      { x: activeX, y: 45 },
    ]);
    expect(connected.phase).toBe('operate');
    expect(connected.wells.every((w) => w.status === 'active')).toBe(true);
    expect(connected.wells[2].parentWellId).toBe(connected.wells[0].id);
    expect(connected.wells[2].connectedWellId).toBe(connected.wells[1].id);

    const connectedAfterOps = advanceOperation(connected, 12);
    const connectedHeatRemaining =
      connectedAfterOps.parcels
        .find((p) => p.id === parcel.id)!
        .reservoirs.find((r) => r.id === reservoir.id)!.remainingHeat;

    // Must not double-extract reservoir heat
    expect(connectedHeatRemaining).toBeCloseTo(singleHeatRemaining, 3);
    // Lava must exit out of BOTH surface wellheads (activeX and dryX)
    const exitXs = (connectedAfterOps.plant.wellheads ?? []).map((wh) => wh.x).sort((a, b) => a - b);
    expect(exitXs).toEqual([Math.min(activeX, dryX), Math.max(activeX, dryX)].map((x) => Math.round(x * 10) / 10));
    expect((connectedAfterOps.plant.wellheads ?? []).every((wh) => wh.bufferTH > 0)).toBe(true);

    // 2. Live surface well drilled directly into existing active pipe delivers lava to its own surface exit
    let liveDirect = createRoundSession(42, 10_000);
    liveDirect = {
      ...liveDirect,
      phase: 'drill',
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
    };
    liveDirect = drillWell(liveDirect, [
      { x: activeX, y: 18 },
      { x: activeX, y: reservoir.center.y },
    ]);
    const directSurfaceX = activeX >= 35 ? activeX - 20 : activeX + 20;
    liveDirect = startLiveWellDrilling(liveDirect, [
      { x: directSurfaceX, y: 18 },
      { x: activeX, y: 42 },
    ]);
    expect(liveDirect.wells[1].connectedWellId).toBe(liveDirect.wells[0].id);

    for (let i = 0; i < 60; i++) {
      liveDirect = tickSession(liveDirect, 0.25);
    }
    expect(liveDirect.wells[1].status).toBe('active');
    expect(liveDirect.wells[1].lavaFillProgress01).toBe(1);
    const directExits = (liveDirect.plant.wellheads ?? []).map((wh) => wh.x);
    expect(directExits).toContain(Math.round(directSurfaceX * 10) / 10);
    expect(directExits).toContain(Math.round(activeX * 10) / 10);

    // 3. Reservoir depletion propagates cleanly to connected non-tapping wells
    const nearlyDepletedParcels = liveDirect.parcels.map((p) =>
      p.id !== parcel.id
        ? p
        : {
            ...p,
            reservoirs: p.reservoirs.map((r) =>
              r.id === reservoir.id ? { ...r, remainingHeat: 0.01 } : r,
            ),
          },
    );
    let depleting: typeof liveDirect = {
      ...liveDirect,
      parcels: nearlyDepletedParcels,
      activeReservoir: { ...reservoir, remainingHeat: 0.01 },
    };
    for (let i = 0; i < 20; i++) {
      depleting = tickSession(depleting, 0.5);
    }
    expect(depleting.wells.every((w) => w.status === 'depleted')).toBe(true);
  });

  it('rebalances immediately on setDispatchPolicy(auto) from west/hold and tracks price flips while keeping unassigned rovers on Depot', () => {
    let session = createRoundSession(42, 10_000);
    const parcel = session.parcels[0];
    const reservoir = parcel.reservoirs[0];
    session = {
      ...session,
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
      phase: 'survey',
    };
    session = proceedToOperations(session);
    session = upgradeDepotCapacity(session);
    // Buy 2 more rovers -> 3 rovers total
    session = buyTransportRover(session);
    session = buyTransportRover(session);
    expect(session.plant.rovers).toHaveLength(3);

    // Drill active well
    session = drillWell(
      { ...session, phase: 'drill' },
      [
        { x: reservoir.center.x, y: 18 },
        { x: reservoir.center.x, y: reservoir.center.y },
      ],
    );

    // Start with manual allocation of 2 rovers to West (leaving 1 rover on Depot) while East pays more
    session = {
      ...session,
      plant: {
        ...session.plant,
        markets: {
          ...session.plant.markets,
          west: { ...session.plant.markets.west, currentPricePerMWh: 80 },
          east: { ...session.plant.markets.east, currentPricePerMWh: 150 },
        },
      },
    };
    session = setMarketVehicleAllocation(session, 'west', 2);
    expect(session.plant.autoFollowBestMarket).toBe(false);
    expect(session.plant.marketAllocations).toEqual({ west: 2, east: 0 });
    expect(session.rovers?.map((r) => r.duty)).toEqual(['west', 'west', 'depot']);

    // Switching to 'auto' immediately rebalances the 2 assigned rovers to East while keeping 3rd rover on Depot
    session = setDispatchPolicy(session, 'auto');
    expect(session.plant.dispatchPolicy).toBe('auto');
    expect(session.plant.autoFollowBestMarket).toBe(true);
    expect(session.plant.marketAllocations).toEqual({ west: 0, east: 2 });
    expect(session.rovers?.map((r) => r.duty)).toEqual(['east', 'east', 'depot']);

    // Switching to 'west' or 'hold' clears autoFollowBestMarket
    session = setDispatchPolicy(session, 'west');
    expect(session.plant.autoFollowBestMarket).toBe(false);
    expect(session.plant.marketAllocations).toEqual({ west: 3, east: 0 });

    session = setDispatchPolicy(session, 'hold');
    expect(session.plant.autoFollowBestMarket).toBe(false);
    expect(session.plant.marketAllocations).toEqual({ west: 0, east: 0 });

    // Switching from 'hold' to 'auto' assigns all rovers to the currently higher-paying exchange
    session = setDispatchPolicy(session, 'auto');
    expect(session.plant.autoFollowBestMarket).toBe(true);
    const expectedFromHold =
      session.plant.markets.west.currentPricePerMWh >
      session.plant.markets.east.currentPricePerMWh
        ? { west: 3, east: 0 }
        : { west: 0, east: 3 };
    expect(session.plant.marketAllocations).toEqual(expectedFromHold);

    // Tick with 2 assigned + 1 depot rover and verify live tick-by-tick best-exchange tracking
    session = setDispatchPolicy(session, 'hold');
    session = setMarketVehicleAllocation(session, 'west', 2);
    session = setDispatchPolicy(session, 'auto');
    let flipped = false;
    let prevLeader = session.plant.marketAllocations.west > 0 ? 'west' : 'east';
    for (let i = 0; i < 160; i += 1) {
      session = tickSession(session, 1);
      const { west, east } = session.plant.markets;
      const expectedBest = west.currentPricePerMWh > east.currentPricePerMWh ? 'west' : 'east';
      expect(session.plant.marketAllocations).toEqual(
        expectedBest === 'west' ? { west: 2, east: 0 } : { west: 0, east: 2 },
      );
      expect(session.plant.rovers[2].duty).toBe('depot');
      if (expectedBest !== prevLeader) {
        flipped = true;
        prevLeader = expectedBest;
      }
    }
    expect(flipped).toBe(true);
  });
});
