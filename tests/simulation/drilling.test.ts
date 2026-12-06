import { describe, expect, it } from 'vitest';
import {
  addWaypoint,
  advanceWellDrilling,
  advanceWellLavaFill,
  calculateDrillDurationSeconds,
  checkAquiferCollisions,
  checkFaultCollisions,
  checkMineralCollisions,
  checkReservoirCollisions,
  clearWaypoints,
  collectDiamondBonusesForWells,
  createLiveWellOrder,
  depthFromMeters,
  depthInMeters,
  detectCrossedLayers,
  drillPath,
  estimateDrillCost,
  executeWellDrilling,
  getDrillHeadStateAtProgress,
  getDrillSpeedTier,
  getFullWellPathWithParent,
  getLavaFillPolylinePoints,
  getMaxPipeDepthInReservoir,
  getMineralDiamondBonus,
  getPipeMinReachableHeat,
  getReservoirLavaTopY,
  getRevealedWellHeadState,
  isPipeWithinLavaBubble,
  performUndergroundEchoScan,
  segmentIntersectsCircle,
  segmentIntersectsEllipse,
  segmentIntersectsRect,
  snapDrillPoint,
  snapToLayer,
  summarizeParcelWells,
  undoWaypoint,
  validateDrillingPath,
} from '../../src/simulation/drilling';
import { LAVA_RISE_DURATION_SECONDS, SIMULATION_DEFAULTS } from '../../src/simulation/constants';
import { generateCaldera7Parcels } from '../../src/simulation/generation';
import type { Parcel } from '../../src/simulation/types';

function makeDeterministicTestParcel(): Parcel {
  const base = generateCaldera7Parcels(4)[0];
  return {
    ...base,
    layers: [
      { type: 'ashstone', top: 0, bottom: 25, hardness: 0.7 },
      { type: 'fracture', top: 25, bottom: 55, hardness: 0.5 },
      { type: 'obsidian', top: 55, bottom: 100, hardness: 1.6 },
    ],
    reservoirs: [
      {
        id: 'res-primary',
        center: { x: 60, y: 75 },
        radius: 10,
        initialTemperature: 310,
        temperature: 310,
        pressure: 90,
        flowPotential: 12,
        maxExtractionRate: 14,
        remainingHeat: 1200,
        initialHeat: 1200,
      },
      {
        id: 'res-secondary',
        center: { x: 25, y: 65 },
        radius: 8,
        initialTemperature: 245,
        temperature: 245,
        pressure: 65,
        flowPotential: 8,
        maxExtractionRate: 10,
        remainingHeat: 700,
        initialHeat: 700,
      },
    ],
    aquifers: [
      {
        id: 'aq-1',
        center: { x: 35, y: 40 },
        radiusX: 14,
        radiusY: 5,
        depthMeters: 200,
        waterVolume: 800,
        hazardLevel: 'moderate',
      },
    ],
    faults: [
      {
        id: 'fault-minor',
        start: { x: 70, y: 35 },
        end: { x: 82, y: 45 },
        thickness: 2,
        depthMeters: 175,
        severity: 'minor',
        costPenalty: 30,
        blocksDrilling: false,
        label: 'Minor Slip Seam',
      },
      {
        id: 'fault-critical',
        start: { x: 42, y: 50 },
        end: { x: 54, y: 50 },
        thickness: 4,
        depthMeters: 250,
        severity: 'critical',
        costPenalty: 90,
        blocksDrilling: true,
        label: 'Impenetrable Shear Fault',
      },
    ],
    minerals: [
      {
        id: 'min-1',
        type: 'quartz',
        name: 'High-Purity Quartz',
        position: { x: 60, y: 45 },
        depthMeters: 225,
        abundance: 60,
        value: 180,
      },
    ],
  };
}

describe('manual drilling & segment-aware geometry', () => {
  it('detects ALL geological layers crossed by a single long segment (not vertex-only)', () => {
    const parcel = makeDeterministicTestParcel();
    // Only endpoints at y=10 (ashstone) and y=80 (obsidian) -> must still detect fracture (25..55)
    const path = [
      { x: 10, y: 10 },
      { x: 10, y: 80 },
    ];
    const layers = detectCrossedLayers(parcel, path);
    expect(layers).toEqual(['ashstone', 'fracture', 'obsidian']);

    const estimate = estimateDrillCost(parcel, path);
    expect(estimate.distance).toBe(70);
    expect(estimate.crossedLayers).toEqual(['ashstone', 'fracture', 'obsidian']);
    expect(estimate.maxDepthMeters).toBe(400);
  });

  it('performs accurate analytical segment-vs-circle, ellipse, and rect intersections', () => {
    // Segment passes straight through circle without either endpoint inside
    expect(segmentIntersectsCircle({ x: 0, y: 50 }, { x: 100, y: 50 }, { x: 50, y: 50 }, 5)).toBe(true);
    expect(segmentIntersectsCircle({ x: 0, y: 60 }, { x: 100, y: 60 }, { x: 50, y: 50 }, 5)).toBe(false);

    // Thin ellipse missed by coarse point sampling (length 100, radiusY 2) is caught analytically
    expect(segmentIntersectsEllipse({ x: 50, y: 0 }, { x: 50, y: 100 }, { x: 50, y: 47 }, 10, 2)).toBe(true);
    expect(segmentIntersectsEllipse({ x: 0, y: 40 }, { x: 100, y: 40 }, { x: 50, y: 50 }, 10, 4)).toBe(false);

    // Rect slab intersection
    expect(
      segmentIntersectsRect({ x: 10, y: 50 }, { x: 90, y: 50 }, { x: 40, y: 40, width: 20, height: 20 }),
    ).toBe(true);
    expect(
      segmentIntersectsRect({ x: 10, y: 10 }, { x: 90, y: 30 }, { x: 40, y: 40, width: 20, height: 20 }),
    ).toBe(false);
  });

  it('detects Reservoir, Aquifer, MineralDeposit, and FaultObstacle intersections along segments', () => {
    const parcel = makeDeterministicTestParcel();

    // Passes through aq-1 (35,40) without ending inside it
    const aquiferPath = [
      { x: 35, y: 18 },
      { x: 35, y: 70 },
    ];
    expect(checkAquiferCollisions(parcel, aquiferPath).map((a) => a.id)).toContain('aq-1');

    // Passes through min-1 (60,45) and res-primary (60,75)
    const mineralAndReservoirPath = [
      { x: 60, y: 18 },
      { x: 60, y: 80 },
    ];
    expect(checkMineralCollisions(parcel, mineralAndReservoirPath).map((m) => m.id)).toContain('min-1');
    expect(checkReservoirCollisions(parcel, mineralAndReservoirPath).map((r) => r.id)).toContain('res-primary');

    // Crosses fault-minor (70,35 -> 82,45)
    const minorFaultPath = [
      { x: 76, y: 18 },
      { x: 76, y: 60 },
    ];
    expect(checkFaultCollisions(parcel, minorFaultPath).map((f) => f.id)).toContain('fault-minor');
  });

  it('requires pipes to enter inside the drawn reservoir ellipse and ignores the outer vertical skirt', () => {
    const parcel = makeDeterministicTestParcel();
    const res = parcel.reservoirs[0]; // center (60, 75), radius 10
    const skirtY = res.center.y + res.radius * 0.85; // 83.5: inside radius (10) but outside 0.72 * 0.9 * radius (6.48)

    const outerSkirtPath = [
      { x: res.center.x - res.radius, y: skirtY },
      { x: res.center.x + res.radius, y: skirtY },
    ];
    expect(checkReservoirCollisions(parcel, outerSkirtPath)).toHaveLength(0);

    const interiorPath = [
      { x: res.center.x - res.radius, y: res.center.y + res.radius * 0.5 },
      { x: res.center.x + res.radius, y: res.center.y + res.radius * 0.5 },
    ];
    expect(checkReservoirCollisions(parcel, interiorPath).map((r) => r.id)).toContain(res.id);

    // Pipe reaching inside the outer 95% edge of the drawn ellipse still taps the reservoir
    const edgeRimPath = [
      { x: 50, y: 18 },
      { x: res.center.x + res.radius * 0.95, y: res.center.y },
    ];
    expect(checkReservoirCollisions(parcel, edgeRimPath).map((r) => r.id)).toContain(res.id);
  });

  it('validates surface start, parcel bounds, hairpin reversals, disconnected segments, and blocking faults', () => {
    const parcel = makeDeterministicTestParcel();

    // Valid straight route
    const validRes = validateDrillingPath(
      [
        { x: 60, y: 18 },
        { x: 60, y: 75 },
      ],
      parcel,
    );
    expect(validRes.valid).toBe(true);
    expect(validRes.reasons).toHaveLength(0);

    // Invalid: starts deep underground
    const undergroundStart = validateDrillingPath(
      [
        { x: 60, y: 35 },
        { x: 60, y: 75 },
      ],
      parcel,
    );
    expect(undergroundStart.valid).toBe(false);
    expect(undergroundStart.reasons.some((r) => r.toLowerCase().includes('surface'))).toBe(true);

    // Invalid: out of bounds (x > 100 or depth > 500m)
    const oob = validateDrillingPath(
      [
        { x: 50, y: 18 },
        { x: 105, y: 110 },
      ],
      parcel,
    );
    expect(oob.valid).toBe(false);
    expect(oob.outOfBounds).toBe(true);

    // Invalid: hairpin reversal (< 30 deg interior angle)
    const hairpin = validateDrillingPath(
      [
        { x: 50, y: 18 },
        { x: 50, y: 60 },
        { x: 52, y: 20 },
      ],
      parcel,
    );
    expect(hairpin.valid).toBe(false);
    expect(hairpin.reasons.some((r) => r.toLowerCase().includes('hairpin'))).toBe(true);

    // Invalid: degenerate / disconnected zero-length segment
    const degenerate = validateDrillingPath(
      [
        { x: 50, y: 18 },
        { x: 50, y: 18 },
        { x: 50, y: 60 },
      ],
      parcel,
    );
    expect(degenerate.valid).toBe(false);

    // Invalid: hits critical blocking fault (42,50 -> 54,50)
    const blocked = validateDrillingPath(
      [
        { x: 48, y: 18 },
        { x: 48, y: 75 },
      ],
      parcel,
    );
    expect(blocked.valid).toBe(false);
    expect(blocked.hitsBlockingFault).toBe(true);

    // Invalid: unaffordable
    const unaffordable = validateDrillingPath(
      [
        { x: 60, y: 18 },
        { x: 60, y: 75 },
      ],
      parcel,
      { availableCash: 10 },
    );
    expect(unaffordable.valid).toBe(false);
    expect(unaffordable.unaffordable).toBe(true);
  });

  it('preserves player intent when snapping is enabled and keeps raw coords when disabled', () => {
    const parcel = makeDeterministicTestParcel();

    // Near boundary y=25 -> snaps y to 25 while preserving x
    expect(snapToLayer(parcel, { x: 63.4, y: 24.2 }, 5, true)).toEqual({ x: 63.4, y: 25 });
    // Far from boundaries -> preserves player intent
    expect(snapToLayer(parcel, { x: 63.4, y: 40.5 }, 5, true)).toEqual({ x: 63.4, y: 40.5 });
    // Snap disabled -> exact raw pointer coords even near boundary
    expect(snapToLayer(parcel, { x: 63.4, y: 24.2 }, 5, false)).toEqual({ x: 63.4, y: 24.2 });
    expect(
      snapDrillPoint(parcel, { x: 63.4, y: 24.2 }, { snapEnabled: false }),
    ).toEqual({ x: 63.4, y: 24.2 });

    expect(depthInMeters(50)).toBe(250);
    expect(depthFromMeters(250)).toBe(50);
  });

  it('prices drilling using segment rock hardness, depth, turn bends, and aquifer/fault penalties', () => {
    const parcel = makeDeterministicTestParcel();

    const straight = estimateDrillCost(parcel, [
      { x: 60, y: 18 },
      { x: 60, y: 75 },
    ]);
    const bent = estimateDrillCost(parcel, [
      { x: 60, y: 18 },
      { x: 75, y: 45 },
      { x: 60, y: 75 },
    ]);
    expect(bent.turnCount).toBe(1);
    expect(bent.cost).toBeGreaterThan(straight.cost);

    // Crossing aquifer adds penalty
    const withAquifer = estimateDrillCost(parcel, [
      { x: 35, y: 18 },
      { x: 35, y: 70 },
    ]);
    const withoutAquifer = estimateDrillCost(parcel, [
      { x: 20, y: 18 },
      { x: 20, y: 70 },
    ]);
    expect(withAquifer.aquiferCollisions.length).toBe(1);
    expect(withAquifer.cost).toBeGreaterThan(withoutAquifer.cost);

    // Deeper segment through hard obsidian (1.6) costs more per unit than shallow soft ashstone (0.7)
    const shallow = estimateDrillCost(parcel, [
      { x: 10, y: 0 },
      { x: 10, y: 20 },
    ]);
    const deep = estimateDrillCost(parcel, [
      { x: 10, y: 18 },
      { x: 10, y: 95 },
    ]);
    expect(deep.cost / deep.distance).toBeGreaterThan(shallow.cost / shallow.distance);
  });

  it('executes multi-well drilling with active, dry, and blocked outcomes', () => {
    const parcel = makeDeterministicTestParcel();

    const well1 = executeWellDrilling(
      'well-1',
      'Primary Injector',
      [
        { x: 60, y: 18 },
        { x: 60, y: 75 },
      ],
      parcel,
    );
    expect(well1.status).toBe('active');
    expect(well1.tappedReservoirIds).toEqual(['res-primary']);
    expect(well1.discoveredMineralIds).toContain('min-1');
    expect(well1.flowContribution).toBe(12);
    expect(well1.wellheadTempC).toBe(310);

    const well2 = executeWellDrilling(
      'well-2',
      'Western Producer',
      [
        { x: 25, y: 18 },
        { x: 25, y: 65 },
      ],
      parcel,
      { existingWells: [well1] },
    );
    expect(well2.status).toBe('active');
    expect(well2.tappedReservoirIds).toEqual(['res-secondary']);
    expect(well2.flowContribution).toBe(8);

    const dryWell = executeWellDrilling(
      'well-3',
      'Dry Wildcat',
      [
        { x: 90, y: 18 },
        { x: 90, y: 80 },
      ],
      parcel,
    );
    expect(dryWell.status).toBe('dry');
    expect(dryWell.tappedReservoirIds).toEqual([]);
    expect(dryWell.flowContribution).toBe(0);
    expect(dryWell.cost).toBeGreaterThan(0);

    const blockedWell = executeWellDrilling(
      'well-4',
      'Faulted Borehole',
      [
        { x: 48, y: 18 },
        { x: 48, y: 75 },
      ],
      parcel,
    );
    expect(blockedWell.status).toBe('blocked');
    expect(blockedWell.intersectedFaults).toContain('fault-critical');
    expect(blockedWell.flowContribution).toBe(0);

    const summary = summarizeParcelWells([well1, well2, dryWell, blockedWell]);
    expect(summary.wellCount).toBe(4);
    expect(summary.activeWellCount).toBe(2);
    expect(summary.dryWellCount).toBe(1);
    expect(summary.blockedWellCount).toBe(1);
    expect(summary.totalFlowContribution).toBe(20);
    expect(summary.tappedReservoirIds).toEqual(['res-primary', 'res-secondary']);
  });

  it('maintains drillPath and waypoint helper compatibility', () => {
    const parcel = generateCaldera7Parcels(5)[0];
    const path = [
      { x: parcel.reservoirs[0].center.x, y: 0 },
      { x: parcel.reservoirs[0].center.x, y: parcel.reservoirs[0].center.y },
    ];
    const result = drillPath(parcel, path);
    expect(result.revealedReservoirIds).toContain(parcel.reservoirs[0].id);
    expect(result.cost).toBeGreaterThan(0);

    let waypoints = clearWaypoints({ x: 50, y: 18 });
    waypoints = addWaypoint(waypoints, { x: 50, y: 24 }, { parcel, snapEnabled: true });
    expect(waypoints[1]).toEqual({ x: 50, y: 25 });
    waypoints = undoWaypoint(waypoints);
    expect(waypoints).toHaveLength(1);
  });

  it('performs subsurface echo scan with jittered clues and no exact reservoir leaks', () => {
    const parcel = makeDeterministicTestParcel();
    const scan1 = performUndergroundEchoScan(parcel, 60, 35, 42, 1000);
    const scan2 = performUndergroundEchoScan(parcel, 60, 35, 42, 1000);

    expect(scan1).toEqual(scan2);
    expect(scan1.cost).toBe(35);

    const thermalPings = scan1.pings.filter((p) => p.kind === 'thermal');
    const mineralPings = scan1.pings.filter((p) => p.kind === 'mineral');
    const faultPings = scan1.pings.filter((p) => p.kind === 'fault');

    expect(thermalPings.length).toBe(1); // res-primary at x=60 is in range; res-secondary at x=25 is out of range (35 > 28)
    expect(mineralPings.length).toBe(1);
    expect(faultPings.length).toBeGreaterThanOrEqual(1);

    const primaryRes = parcel.reservoirs[0];
    expect(thermalPings[0].id).not.toContain(primaryRes.id);
    expect(thermalPings[0].tempBand).toMatch(/^\d+–\d+°C$/);
    expect(
      thermalPings[0].approxX !== primaryRes.center.x ||
        thermalPings[0].approxY !== primaryRes.center.y,
    ).toBe(true);
    expect(thermalPings[0].targetId).toBe(primaryRes.id);
    expect(thermalPings[0].scanCount).toBe(1);
    expect(thermalPings[0].confidence).toBe(0.42);
  });

  it('increases echo finding confidence and shrinks jitter & halo radius across repeated scan sweeps', () => {
    const parcel = makeDeterministicTestParcel();
    const primaryRes = parcel.reservoirs[0];
    const scans = [];
    const pings = [];

    for (let i = 0; i < 4; i++) {
      const scan = performUndergroundEchoScan(parcel, 60, 35, 42, 1000 + i * 100, scans);
      scans.push(scan);
      const thermal = scan.pings.find((p) => p.targetId === primaryRes.id)!;
      expect(thermal).toBeDefined();
      pings.push(thermal);
    }

    expect(pings.map((p) => p.scanCount)).toEqual([1, 2, 3, 4]);
    expect(pings.map((p) => p.confidence)).toEqual([0.42, 0.7, 0.84, 0.92]);

    // Halo radius shrinks monotonically as confidence increases
    expect(pings[1].radius).toBeLessThan(pings[0].radius);
    expect(pings[2].radius).toBeLessThan(pings[1].radius);
    expect(pings[3].radius).toBeLessThan(pings[2].radius);

    // Same seed at scan 4 has strictly tighter jitter offset than at scan 1,
    // and converges monotonically along the same quadrant without jumping across the reservoir
    const dx1 = pings[0].approxX - primaryRes.center.x;
    const dy1 = pings[0].approxY - primaryRes.center.y;
    const dx4 = pings[3].approxX - primaryRes.center.x;
    const dy4 = pings[3].approxY - primaryRes.center.y;
    const dist1 = Math.hypot(dx1, dy1);
    const dist4 = Math.hypot(dx4, dy4);
    expect(dist1).toBeLessThanOrEqual(1.8);
    expect(dist4).toBeLessThan(dist1);
    expect(Math.sign(dx4) === 0 || Math.sign(dx4) === Math.sign(dx1)).toBe(true);
    expect(Math.sign(dy4) === 0 || Math.sign(dy4) === Math.sign(dy1)).toBe(true);
    // Even on scan 1, drilling straight to the echo center lands inside the reservoir hitbox
    expect(
      checkReservoirCollisions(parcel, [
        { x: 50, y: 18 },
        { x: pings[0].approxX, y: pings[0].approxY },
      ]).some((r) => r.id === primaryRes.id),
    ).toBe(true);

    // Live scan car detectionScale produces a realistic high chance of finding nothing on individual sweeps
    let emptyScans = 0;
    const totalTrials = 25;
    for (let i = 0; i < totalTrials; i += 1) {
      const sweep = performUndergroundEchoScan(
        parcel,
        55 + (i % 5) * 3,
        0,
        100 + i * 37,
        2000 + i * 100,
        [],
        { radiusX: SIMULATION_DEFAULTS.scanCarEchoRadiusX, detectionScale: 0.42 },
      );
      if (sweep.pings.length === 0) emptyScans += 1;
    }
    expect(emptyScans).toBeGreaterThanOrEqual(5);
    expect(emptyScans).toBeLessThan(totalTrials);
  });

  it('computes progressive drilling durations across upgrade tiers and interpolates drill head state', () => {
    const parcel = makeDeterministicTestParcel();
    const path = [
      { x: 50, y: 18 },
      { x: 55, y: 50 },
      { x: 60, y: 80 },
    ];

    expect(getDrillSpeedTier(1).speedMultiplier).toBe(1.0);
    expect(getDrillSpeedTier(4).speedMultiplier).toBe(3.8);
    expect(getDrillSpeedTier(99).level).toBe(4);

    const durMk1 = calculateDrillDurationSeconds(path, parcel, 1);
    const durMk2 = calculateDrillDurationSeconds(path, parcel, 2);
    const durMk4 = calculateDrillDurationSeconds(path, parcel, 4);

    expect(durMk1).toBeGreaterThan(5);
    expect(durMk1).toBeLessThan(20);
    expect(durMk2).toBeLessThan(durMk1);
    expect(durMk4).toBeLessThan(durMk2);

    const startState = getDrillHeadStateAtProgress(path, parcel, 0);
    expect(startState.position).toEqual({ x: 50, y: 18 });
    expect(startState.currentLayerName).toBe('ashstone');

    const midState = getDrillHeadStateAtProgress(path, parcel, 0.5);
    expect(midState.position.y).toBeGreaterThan(30);
    expect(midState.position.y).toBeLessThan(65);
    expect(midState.depthMeters).toBe(depthInMeters(midState.position.y));
    expect(midState.completedPoints.length).toBeGreaterThanOrEqual(2);

    const endState = getDrillHeadStateAtProgress(path, parcel, 1);
    expect(endState.position).toEqual({ x: 60, y: 80 });
    expect(endState.currentLayerName).toBe('obsidian');
    expect(endState.completedPoints).toEqual(path);
  });

  it('supports mid-pipe branching from completed parent wells while rejecting disconnected mid-rock starts', () => {
    const parcel = makeDeterministicTestParcel();

    const trunkWell = executeWellDrilling(
      'well-trunk',
      'Trunk Well',
      [
        { x: 60, y: 18 },
        { x: 60, y: 80 },
      ],
      parcel,
    );
    expect(trunkWell.status).toBe('active');

    // Start near (60, 58) within 4 units -> snaps to (60, 58) on trunkWell and taps res-secondary (clearing fault-critical at y=50)
    const branchValidation = validateDrillingPath(
      [
        { x: 57.5, y: 58 },
        { x: 25, y: 65 },
      ],
      parcel,
      { parentWells: [trunkWell] },
    );
    expect(branchValidation.valid).toBe(true);
    expect(branchValidation.parentWellId).toBe('well-trunk');
    expect(branchValidation.branchFromPoint).toEqual({ x: 60, y: 58 });

    // Start far from trunkWell (> 4 units) in mid-rock -> rejected
    const disconnectedBranch = validateDrillingPath(
      [
        { x: 50, y: 58 },
        { x: 25, y: 65 },
      ],
      parcel,
      { parentWells: [trunkWell] },
    );
    expect(disconnectedBranch.valid).toBe(false);
    expect(disconnectedBranch.reasons.some((r) => r.toLowerCase().includes('surface'))).toBe(true);

    // Execute branch well -> records parentWellId, branchFromPoint, snapped path[0], and lower cost than full surface well
    const branchWell = executeWellDrilling(
      'well-branch',
      'Lateral Branch',
      [
        { x: 58, y: 58 },
        { x: 25, y: 65 },
      ],
      parcel,
      { parentWells: [trunkWell] },
    );
    expect(branchWell.status).toBe('active');
    expect(branchWell.parentWellId).toBe('well-trunk');
    expect(branchWell.branchFromPoint).toEqual({ x: 60, y: 58 });
    expect(branchWell.path[0]).toEqual({ x: 60, y: 58 });
    expect(branchWell.tappedReservoirIds).toEqual(['res-secondary']);
  });

  it('runs live drilling orders smoothly over time, supports branching & fault blocking, and exposes DrillHeadState', () => {
    const parcel = makeDeterministicTestParcel();

    const trunkWell = executeWellDrilling(
      'well-trunk',
      'Trunk Well',
      [
        { x: 60, y: 18 },
        { x: 60, y: 80 },
      ],
      parcel,
    );

    const liveOrder = createLiveWellOrder(
      'well-live-1',
      'Live Primary',
      [
        { x: 60, y: 18 },
        { x: 60, y: 75 },
      ],
      parcel,
      { drillSpeedLevel: 1 },
    );
    expect(liveOrder.status).toBe('drilling');
    expect(liveOrder.drillProgress01).toBe(0);
    expect(liveOrder.drillDurationSeconds).toBeGreaterThan(10);
    expect(liveOrder.tappedReservoirIds).toEqual([]);
    expect(liveOrder.flowContribution).toBe(0);

    // Mid-way step: still drilling, drill head tracks partial borehole
    const midWell = advanceWellDrilling(liveOrder, parcel, 5, 1);
    expect(midWell.status).toBe('drilling');
    expect(midWell.drillProgress01).toBeGreaterThan(0);
    expect(midWell.drillProgress01).toBeLessThan(1);

    const headState = getRevealedWellHeadState(midWell, parcel);
    expect(headState.progress01).toBeCloseTo(midWell.drillProgress01 ?? 0, 4);
    expect(headState.position.y).toBeGreaterThan(18);
    expect(headState.position.y).toBeLessThan(75);

    // Finish drilling at upgraded speed Mk IV
    const doneWell = advanceWellDrilling(midWell, parcel, 20, 4);
    expect(doneWell.status).toBe('active');
    expect(doneWell.drillProgress01).toBe(1);
    expect(doneWell.lavaFillProgress01).toBe(0);
    expect(doneWell.tappedReservoirIds).toEqual(['res-primary']);
    expect(doneWell.flowContribution).toBe(12);

    // Live branched well finalizes properly to active
    const liveBranch = createLiveWellOrder(
      'well-live-branch',
      'Live Branch',
      [
        { x: 59, y: 58 },
        { x: 25, y: 65 },
      ],
      parcel,
      { parentWells: [trunkWell], drillSpeedLevel: 2 },
    );
    expect(liveBranch.status).toBe('drilling');
    expect(liveBranch.lavaFillProgress01).toBe(0);
    expect(liveBranch.parentWellId).toBe('well-trunk');
    expect(liveBranch.branchFromPoint).toEqual({ x: 60, y: 58 });

    const doneBranch = advanceWellDrilling(liveBranch, parcel, 60, 2);
    expect(doneBranch.status).toBe('active');
    expect(doneBranch.lavaFillProgress01).toBe(0);
    expect(doneBranch.parentWellId).toBe('well-trunk');
    expect(doneBranch.tappedReservoirIds).toEqual(['res-secondary']);

    // Live order hitting critical fault starts drilling and finalizes to 'blocked'
    const faultOrder = createLiveWellOrder(
      'well-live-fault',
      'Faulted Live',
      [
        { x: 48, y: 18 },
        { x: 48, y: 75 },
      ],
      parcel,
    );
    expect(faultOrder.status).toBe('drilling');
    expect(faultOrder.lavaFillProgress01).toBe(0);
    const blockedDone = advanceWellDrilling(faultOrder, parcel, 120, 1);
    expect(blockedDone.status).toBe('blocked');
    expect(blockedDone.drillProgress01).toBe(1);
    expect(blockedDone.lavaFillProgress01).toBe(0);
    expect(blockedDone.flowContribution).toBe(0);
  });

  it('tracks lavaFillProgress01 across executeWellDrilling, createLiveWellOrder, advanceWellDrilling, and advanceWellLavaFill', () => {
    const parcel = makeDeterministicTestParcel();

    // executeWellDrilling preserves backward-compatible lavaFillProgress01 (1 for active, 0 for dry/blocked)
    const instantActive = executeWellDrilling(
      'well-inst-active',
      'Instant Active',
      [
        { x: 60, y: 18 },
        { x: 60, y: 75 },
      ],
      parcel,
    );
    expect(instantActive.status).toBe('active');
    expect(instantActive.lavaFillProgress01).toBe(1);

    const instantDry = executeWellDrilling(
      'well-inst-dry',
      'Instant Dry',
      [
        { x: 90, y: 18 },
        { x: 90, y: 80 },
      ],
      parcel,
    );
    expect(instantDry.status).toBe('dry');
    expect(instantDry.lavaFillProgress01).toBe(0);

    const instantBlocked = executeWellDrilling(
      'well-inst-blocked',
      'Instant Blocked',
      [
        { x: 48, y: 18 },
        { x: 48, y: 75 },
      ],
      parcel,
    );
    expect(instantBlocked.status).toBe('blocked');
    expect(instantBlocked.lavaFillProgress01).toBe(0);

    // Live well starts with lavaFillProgress01: 0, completes drilling still at 0, then rises via advanceWellLavaFill
    const live = createLiveWellOrder(
      'well-lava-rise',
      'Rising Lava Well',
      [
        { x: 60, y: 18 },
        { x: 60, y: 75 },
      ],
      parcel,
    );
    expect(live.lavaFillProgress01).toBe(0);

    // Advancing lava fill while still drilling is a no-op
    expect(advanceWellLavaFill(live, 1.0)).toBe(live);

    const completed = advanceWellDrilling(live, parcel, 60, 1);
    expect(completed.status).toBe('active');
    expect(completed.lavaFillProgress01).toBe(0);

    const halfFilled = advanceWellLavaFill(completed, LAVA_RISE_DURATION_SECONDS / 2);
    expect(halfFilled.lavaFillProgress01).toBeCloseTo(0.5, 5);

    const fullFilled = advanceWellLavaFill(halfFilled, LAVA_RISE_DURATION_SECONDS);
    expect(fullFilled.lavaFillProgress01).toBe(1);

    // Already at 1 -> unchanged
    expect(advanceWellLavaFill(fullFilled, 1.0)).toBe(fullFilled);
    // Dry / blocked wells do not fill
    expect(advanceWellLavaFill(instantDry, 2.0)).toBe(instantDry);
    expect(advanceWellLavaFill(instantBlocked, 2.0)).toBe(instantBlocked);
  });

  it('traces parent-stem chains and slices bottom-to-top lava fill polylines', () => {
    const parcel = makeDeterministicTestParcel();

    const trunk = executeWellDrilling(
      'well-trunk',
      'Trunk',
      [
        { x: 60, y: 18 },
        { x: 60, y: 80 },
      ],
      parcel,
    );
    const branch1 = executeWellDrilling(
      'well-branch-1',
      'Branch 1',
      [
        { x: 59, y: 58 },
        { x: 40, y: 60 },
        { x: 25, y: 65 },
      ],
      parcel,
      { parentWells: [trunk] },
    );
    const branch2 = executeWellDrilling(
      'well-branch-2',
      'Branch 2',
      [
        { x: 40, y: 60 },
        { x: 30, y: 80 },
      ],
      parcel,
      { parentWells: [trunk, branch1] },
    );

    const allWells = [trunk, branch1, branch2];

    // Trunk returns its own path
    expect(getFullWellPathWithParent(trunk, allWells)).toEqual([
      { x: 60, y: 18 },
      { x: 60, y: 80 },
    ]);

    // Single-hop branch splices at branchFromPoint (60, 58) without trunk's deeper tail (60, 80)
    const fullBranch1 = getFullWellPathWithParent(branch1, allWells);
    expect(fullBranch1).toEqual([
      { x: 60, y: 18 },
      { x: 60, y: 58 },
      { x: 40, y: 60 },
      { x: 25, y: 65 },
    ]);

    // Multi-hop grandchild traces trunk -> branch1 -> branch2
    const fullBranch2 = getFullWellPathWithParent(branch2, allWells);
    expect(fullBranch2).toEqual([
      { x: 60, y: 18 },
      { x: 60, y: 58 },
      { x: 40, y: 60 },
      { x: 30, y: 80 },
    ]);

    // Missing parent degrades gracefully to own path
    expect(getFullWellPathWithParent(branch1, [])).toEqual(branch1.path);

    // Bottom-to-top lava fill slicing on straight 2-point path
    const straight = [
      { x: 60, y: 18 },
      { x: 60, y: 78 },
    ];
    expect(getLavaFillPolylinePoints(straight, 0)).toEqual([]);
    expect(getLavaFillPolylinePoints(straight, 0.5)).toEqual([
      { x: 60, y: 48 },
      { x: 60, y: 78 },
    ]);
    expect(getLavaFillPolylinePoints(straight, 1)).toEqual(straight);

    // Bottom-to-top lava fill slicing across spliced parent + branch polyline:
    // Segment lengths: (60,18)->(60,58) = 40, (60,58)->(60,68) = 10, total = 50
    const spliced = [
      { x: 60, y: 18 },
      { x: 60, y: 58 },
      { x: 60, y: 68 },
    ];
    // At 10% (5 units from bottom tip): inside bottom branch only
    expect(getLavaFillPolylinePoints(spliced, 0.1)).toEqual([
      { x: 60, y: 63 },
      { x: 60, y: 68 },
    ]);
    // At 50% (25 units from bottom tip): spans bottom branch (10u) + 15u up parent stem -> y=43
    expect(getLavaFillPolylinePoints(spliced, 0.5)).toEqual([
      { x: 60, y: 43 },
      { x: 60, y: 58 },
      { x: 60, y: 68 },
    ]);
    // At 100%: full spliced polyline from surface to bottom tip
    expect(getLavaFillPolylinePoints(spliced, 1)).toEqual(spliced);
  });

  it('claims $1,000 or $2,000 one-time diamond bonus when completed unblocked wells drill through diamonds', () => {
    const baseParcel = makeDeterministicTestParcel();
    const parcelWithDiamonds = {
      ...baseParcel,
      minerals: [
        ...baseParcel.minerals!,
        {
          id: 'diamond-1k',
          type: 'diamond' as const,
          name: 'Diamond Deposit',
          position: { x: 25, y: 50 },
          depthMeters: 250,
          abundance: 75,
          value: 1_000,
          bonusCash: 1_000,
        },
        {
          id: 'diamond-2k',
          type: 'diamond' as const,
          name: 'Flawless Diamond Vein',
          position: { x: 88, y: 55 },
          depthMeters: 275,
          abundance: 95,
          value: 2_000,
          bonusCash: 2_000,
        },
      ],
    };

    expect(getMineralDiamondBonus(parcelWithDiamonds.minerals![0])).toBe(0);
    expect(getMineralDiamondBonus(parcelWithDiamonds.minerals![1])).toBe(1_000);
    expect(getMineralDiamondBonus(parcelWithDiamonds.minerals![2])).toBe(2_000);

    const hittingWell = executeWellDrilling(
      'well-d1',
      'W-01',
      [
        { x: 25, y: 18 },
        { x: 25, y: 55 },
      ],
      parcelWithDiamonds,
    );
    const secondHitSameDiamond = executeWellDrilling(
      'well-d2',
      'W-02',
      [
        { x: 25, y: 18 },
        { x: 25, y: 56 },
      ],
      parcelWithDiamonds,
    );

    const firstPass = collectDiamondBonusesForWells([parcelWithDiamonds], [hittingWell]);
    expect(firstPass.totalBonus).toBe(1_000);
    expect(firstPass.claims).toHaveLength(1);
    expect(firstPass.claims[0].mineral.claimedByWellId).toBe('well-d1');

    // Re-drilling the same diamond does not double-pay
    const repeatPass = collectDiamondBonusesForWells(firstPass.parcels, [
      hittingWell,
      secondHitSameDiamond,
    ]);
    expect(repeatPass.totalBonus).toBe(0);
    expect(repeatPass.claims).toHaveLength(0);

    // Hitting the 2k diamond yields $2,000
    const hit2k = executeWellDrilling(
      'well-d3',
      'W-03',
      [
        { x: 88, y: 18 },
        { x: 88, y: 60 },
      ],
      repeatPass.parcels[0],
    );
    const secondDiamondPass = collectDiamondBonusesForWells(repeatPass.parcels, [hit2k]);
    expect(secondDiamondPass.totalBonus).toBe(2_000);
  });

  it('requires pipes to physically sit within live molten lava inside the reservoir bubble', () => {
    const parcel = makeDeterministicTestParcel();
    const res = parcel.reservoirs[0]; // center (60, 75), radius 10 => ry = 7.2
    const ry = res.radius * 0.72;

    // Outside bubble completely -> cannot reach any heat
    const outsidePath = [
      { x: 60, y: 18 },
      { x: 60, y: res.center.y - ry - 2 },
    ];
    expect(getMaxPipeDepthInReservoir(outsidePath, res)).toBeNull();
    expect(getPipeMinReachableHeat(outsidePath, res)).toBe(res.initialHeat);
    expect(isPipeWithinLavaBubble(outsidePath, res)).toBe(false);
    expect(checkReservoirCollisions(parcel, outsidePath)).toHaveLength(0);

    // Pipe reaching middle of bubble can consume the top 50% (down to remainingHeat = 600)
    const midPath = [
      { x: 60, y: 18 },
      { x: 60, y: res.center.y },
    ];
    expect(getMaxPipeDepthInReservoir(midPath, res)).toBeCloseTo(res.center.y, 4);
    expect(getPipeMinReachableHeat(midPath, res)).toBeCloseTo(res.initialHeat * 0.5, 2);
    expect(isPipeWithinLavaBubble(midPath, res)).toBe(true);

    // Partially drained bubble (40% heat left => lavaTopY below midPath tip):
    // shallow pipe entering empty upper cavity is dry and does NOT tap the reservoir
    const partialRes = {
      ...res,
      remainingHeat: res.initialHeat * 0.4,
    };
    const lavaTopY = getReservoirLavaTopY(partialRes);
    const emptyUpperCavityPath = [
      { x: 60, y: 18 },
      { x: 60, y: lavaTopY - 0.8 },
    ];
    const partialParcel: Parcel = {
      ...parcel,
      reservoirs: [partialRes, parcel.reservoirs[1]],
    };
    expect(isPipeWithinLavaBubble(emptyUpperCavityPath, partialRes)).toBe(false);
    expect(checkReservoirCollisions(partialParcel, emptyUpperCavityPath)).toHaveLength(0);

    const upperWell = executeWellDrilling('w-upper', 'W-UP', emptyUpperCavityPath, partialParcel);
    expect(upperWell.status).toBe('dry');
    expect(upperWell.tappedReservoirIds).toEqual([]);

    // Deeper pipe reaching into remaining 40% molten zone taps & activates cleanly
    const submergedPath = [
      { x: 60, y: 18 },
      { x: 60, y: lavaTopY + 1.5 },
    ];
    expect(isPipeWithinLavaBubble(submergedPath, partialRes)).toBe(true);
    const deepWell = executeWellDrilling('w-deep', 'W-DEEP', submergedPath, partialParcel);
    expect(deepWell.status).toBe('active');
    expect(deepWell.tappedReservoirIds).toEqual([res.id]);
  });
});
