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
  computeWellWideFlowMultiplier,
  computeWidenedCoverage01,
  createLiveWellOrder,
  depthFromMeters,
  depthInMeters,
  detectCrossedLayers,
  drillPath,
  estimateDrillCost,
  estimateReamSpan,
  executeWellDrilling,
  findPipeConnectionTarget,
  findReamTargetOnWells,
  getConnectedWellComponents,
  getConnectedWellIds,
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
  measurePathCumulativeDistances,
  mergeWidePipeSpans,
  MIN_REAM_SPAN_FRACTION,
  performUndergroundEchoScan,
  projectPointOntoWellPath,
  propagateConnectedPipeNetwork,
  segmentIntersectsCircle,
  segmentIntersectsEllipse,
  segmentIntersectsRect,
  slicePolylineByFraction,
  snapDrillPoint,
  snapToLayer,
  startWellReamJob,
  summarizeParcelWells,
  undoWaypoint,
  validateDrillingPath,
  WIDE_PIPE_MAX_FLOW_MULTIPLIER,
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

  it('allows any pipe inside a live lava bubble to drain 100% while blocking outside or empty bubbles', () => {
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

    // Pipe reaching inside upper half of bubble can drain all 100% (minReachableHeat = 0)
    const upperBubblePath = [
      { x: 60, y: 18 },
      { x: 60, y: res.center.y - ry * 0.5 },
    ];
    expect(getMaxPipeDepthInReservoir(upperBubblePath, res)).toBeCloseTo(res.center.y - ry * 0.5, 4);
    expect(getPipeMinReachableHeat(upperBubblePath, res)).toBe(0);
    expect(isPipeWithinLavaBubble(upperBubblePath, res)).toBe(true);

    // Even when visual lava sits in the lower 40% (lavaTopY below pipe tip), a pipe inside the bubble still taps & drains
    const partialRes = {
      ...res,
      remainingHeat: res.initialHeat * 0.4,
    };
    const lavaTopY = getReservoirLavaTopY(partialRes);
    expect(lavaTopY).toBeGreaterThan(upperBubblePath[1].y);
    const partialParcel: Parcel = {
      ...parcel,
      reservoirs: [partialRes, parcel.reservoirs[1]],
    };
    expect(isPipeWithinLavaBubble(upperBubblePath, partialRes)).toBe(true);
    expect(checkReservoirCollisions(partialParcel, upperBubblePath).map((r) => r.id)).toContain(res.id);

    const activeUpperWell = executeWellDrilling('w-upper', 'W-UP', upperBubblePath, partialParcel);
    expect(activeUpperWell.status).toBe('active');
    expect(activeUpperWell.tappedReservoirIds).toEqual([res.id]);

    // Completely depleted bubble (0 heat) is not active/consumable even inside ellipse
    const emptyRes = { ...res, remainingHeat: 0 };
    const emptyParcel: Parcel = {
      ...parcel,
      reservoirs: [emptyRes, parcel.reservoirs[1]],
    };
    expect(isPipeWithinLavaBubble(upperBubblePath, emptyRes)).toBe(false);
    expect(executeWellDrilling('w-empty', 'W-EMPTY', upperBubblePath, emptyParcel).status).toBe('dry');
  });

  it('snaps connecting pipes at start and end, activates connected dry wells, and handles depletion & cycles safely', () => {
    const parcel = makeDeterministicTestParcel();
    const res = parcel.reservoirs[0]; // (60, 75)

    // 1. Active surface well (x=60) and dry surface well (x=90)
    const activeWell = executeWellDrilling(
      'well-active',
      'Active',
      [
        { x: 60, y: 18 },
        { x: 60, y: res.center.y },
      ],
      parcel,
    );
    const dryWell = executeWellDrilling(
      'well-dry',
      'Dry',
      [
        { x: 90, y: 18 },
        { x: 90, y: 70 },
      ],
      parcel,
    );
    expect(activeWell.status).toBe('active');
    expect(dryWell.status).toBe('dry');

    // findPipeConnectionTarget respects excludePoint/minDistanceFromExclude and preferDifferentFromWellId
    const targetDiff = findPipeConnectionTarget({ x: 61, y: 50 }, [activeWell, dryWell], {
      tolerance: 5,
      preferDifferentFromWellId: 'well-active',
    });
    expect(targetDiff?.parentWellId).toBe('well-active');
    const excluded = findPipeConnectionTarget({ x: 90, y: 50 }, [dryWell], {
      tolerance: 5,
      excludePoint: { x: 90, y: 50 },
      minDistanceFromExclude: 12,
    });
    expect(excluded).toBeNull();

    // 2. Drill connecting pipe starting near dryWell (91, 50) and ending near activeWell (61, 50)
    const connectorValidation = validateDrillingPath(
      [
        { x: 91, y: 50 },
        { x: 61, y: 50 },
      ],
      parcel,
      { parentWells: [activeWell, dryWell] },
    );
    expect(connectorValidation.valid).toBe(true);
    expect(connectorValidation.parentWellId).toBe('well-dry');
    expect(connectorValidation.branchFromPoint).toEqual({ x: 90, y: 50 });
    expect(connectorValidation.connectedWellId).toBe('well-active');
    expect(connectorValidation.connectToPoint).toEqual({ x: 60, y: 50 });

    const connector = executeWellDrilling(
      'well-conn',
      'Connector',
      [
        { x: 91, y: 50 },
        { x: 61, y: 50 },
      ],
      parcel,
      { parentWells: [activeWell, dryWell] },
    );
    expect(connector.parentWellId).toBe('well-dry');
    expect(connector.connectedWellId).toBe('well-active');
    expect(connector.status).toBe('dry');

    // Live order + advanceWellDrilling also preserve connectedWellId & connectToPoint
    const liveConn = createLiveWellOrder(
      'well-conn-live',
      'Live Conn',
      [
        { x: 91, y: 50 },
        { x: 61, y: 50 },
      ],
      parcel,
      { parentWells: [activeWell, dryWell] },
    );
    expect(liveConn.connectedWellId).toBe('well-active');
    expect(liveConn.connectToPoint).toEqual({ x: 60, y: 50 });
    const finishedLive = advanceWellDrilling(liveConn, parcel, 120, 1);
    expect(finishedLive.connectedWellId).toBe('well-active');
    expect(finishedLive.connectToPoint).toEqual({ x: 60, y: 50 });

    // 3. Propagate connected pipe network activates both dryWell and connector without double counting flow
    const propagated = propagateConnectedPipeNetwork([activeWell, dryWell, connector]);
    expect(propagated.map((w) => w.status)).toEqual(['active', 'active', 'active']);
    const pDry = propagated.find((w) => w.id === 'well-dry')!;
    const pConn = propagated.find((w) => w.id === 'well-conn')!;
    expect(pDry.flowContribution).toBe(0);
    expect(pDry.wellheadTempC).toBe(activeWell.wellheadTempC);
    expect(pDry.lavaFillProgress01).toBe(0);
    expect(pConn.flowContribution).toBe(0);
    expect(pConn.lavaFillProgress01).toBe(0);

    // Already-active non-tapping well keeps existing lavaFillProgress01
    const withPartialFill = propagated.map((w) =>
      w.id === 'well-dry' ? { ...w, lavaFillProgress01: 0.6 } : w,
    );
    const rePropagated = propagateConnectedPipeNetwork(withPartialFill);
    expect(rePropagated.find((w) => w.id === 'well-dry')?.lavaFillProgress01).toBe(0.6);

    // getConnectedWellIds returns full component
    const ids = getConnectedWellIds('well-dry', propagated);
    expect(ids).toEqual(new Set(['well-active', 'well-dry', 'well-conn']));

    // 4. Direct surface well drilled into existing active pipe connects without parentWellId
    const directSurfaceWell = executeWellDrilling(
      'well-direct',
      'Direct Connect',
      [
        { x: 25, y: 18 },
        { x: 61, y: 48 },
      ],
      parcel,
      { parentWells: [activeWell] },
    );
    expect(directSurfaceWell.parentWellId).toBeUndefined();
    expect(directSurfaceWell.connectedWellId).toBe('well-active');
    expect(directSurfaceWell.connectToPoint).toEqual({ x: 60, y: 48 });

    // 5. Depletion propagation & cycle safety
    const depletedActive = { ...propagated[0], status: 'depleted' as const };
    const cyclicDry = {
      ...propagated[1],
      connectedWellId: 'well-conn',
      connectToPoint: { x: 75, y: 50 },
    };
    const cyclicGraph = [depletedActive, cyclicDry, propagated[2]];
    const comps = getConnectedWellComponents(cyclicGraph);
    expect(comps).toHaveLength(1);
    const afterDepletion = propagateConnectedPipeNetwork(cyclicGraph);
    expect(afterDepletion.every((w) => w.status === 'depleted')).toBe(true);
  });

  it('prioritizes pipe connection snapping over nearby rock layer snapping when snapEnabled is true', () => {
    const parcel = makeDeterministicTestParcel();
    // Layer boundary in makeDeterministicTestParcel is at y=55.
    // Existing pipe ends at (60, 50), 5 units above the layer boundary.
    const existingPipe = executeWellDrilling(
      'well-pipe-near-layer',
      'Pipe Near Layer',
      [
        { x: 60, y: 18 },
        { x: 60, y: 50 },
      ],
      parcel,
    );

    // Raw endpoint (61, 52) is within 5 units of both the pipe tip (dist ~2.24)
    // and the layer boundary y=55 (dist 3). Layer snapping to (61, 55) would pull
    // it 5.10 units away from (60, 50) and miss the pipe connection if applied first.
    const rawPath = [
      { x: 56, y: 18 },
      { x: 61, y: 52 },
    ];
    const validation = validateDrillingPath(rawPath, parcel, {
      parentWells: [existingPipe],
      snapEnabled: true,
    });
    expect(validation.valid).toBe(true);
    expect(validation.connectedWellId).toBe('well-pipe-near-layer');
    expect(validation.connectToPoint).toEqual({ x: 60, y: 50 });

    const connectedWell = executeWellDrilling(
      'well-connect-priority',
      'Connect Priority',
      rawPath,
      parcel,
      {
        parentWells: [existingPipe],
        snapEnabled: true,
      },
    );
    expect(connectedWell.connectedWellId).toBe('well-pipe-near-layer');
    expect(connectedWell.connectToPoint).toEqual({ x: 60, y: 50 });
    expect(connectedWell.path[connectedWell.path.length - 1]).toEqual({ x: 60, y: 50 });
  });

  it('measures, projects, slices polylines, and merges/computes wide pipe spans accurately', () => {
    const path = [
      { x: 50, y: 18 },
      { x: 50, y: 48 }, // length 30
      { x: 80, y: 48 }, // length 30 -> total 60
    ];

    const measured = measurePathCumulativeDistances(path);
    expect(measured.totalLength).toBeCloseTo(60, 6);
    expect(measured.cumulative).toEqual([0, 30, 60]);

    const proj = projectPointOntoWellPath({ x: 52, y: 33 }, path);
    expect(proj).not.toBeNull();
    expect(proj!.point.x).toBeCloseTo(50, 6);
    expect(proj!.point.y).toBeCloseTo(33, 6);
    expect(proj!.fraction01).toBeCloseTo(0.25, 6);
    expect(proj!.distance).toBeCloseTo(2, 6);

    // Swaps start/end, clamps to [0, 1], and interpolates mid-segment endpoints around the bend
    const sliced = slicePolylineByFraction(path, 0.75, 0.25);
    expect(sliced).toEqual([
      { x: 50, y: 33 },
      { x: 50, y: 48 },
      { x: 65, y: 48 },
    ]);
    expect(slicePolylineByFraction(path, -0.5, 1.5)).toEqual(path);

    // Span sorting, clamping, and merging (gap <= 0.005)
    let spans = mergeWidePipeSpans(undefined, { start01: 0.7, end01: 0.4 });
    spans = mergeWidePipeSpans(spans, { start01: 0.704, end01: 1.2 });
    expect(spans).toEqual([{ start01: 0.4, end01: 1 }]);
    expect(computeWidenedCoverage01(spans)).toBeCloseTo(0.6, 6);

    const farSpans = mergeWidePipeSpans([{ start01: 0.1, end01: 0.3 }], {
      start01: 0.32,
      end01: 0.52,
    });
    expect(farSpans).toEqual([
      { start01: 0.1, end01: 0.3 },
      { start01: 0.32, end01: 0.52 },
    ]);
    expect(computeWidenedCoverage01(farSpans)).toBeCloseTo(0.4, 6);
    expect(computeWellWideFlowMultiplier({ wideSpans: undefined })).toBe(1);
    expect(computeWellWideFlowMultiplier({ wideSpans: [{ start01: 0, end01: 1 }] })).toBe(
      WIDE_PIPE_MAX_FLOW_MULTIPLIER,
    );
    expect(computeWellWideFlowMultiplier({ wideSpans: farSpans })).toBe(1.26);
  });

  it('targets completed wells for reaming, estimates spans, validates jobs, and advances partial/full reams', () => {
    const parcel = makeDeterministicTestParcel();
    const res = parcel.reservoirs[0];
    const activeWell = executeWellDrilling(
      'well-ream-1',
      'Ream Target',
      [
        { x: res.center.x, y: 18 },
        { x: res.center.x, y: res.center.y + 4 },
      ],
      parcel,
    );
    const drillingWell = {
      ...activeWell,
      id: 'well-drilling',
      status: 'drilling' as const,
      drillProgress01: 0.4,
    };
    const reamingWell = {
      ...activeWell,
      id: 'well-reaming',
      activeReam: { start01: 0.1, end01: 0.5, progress01: 0.2, durationSeconds: 2, cost: 40 },
    };

    // Only completed wells without activeReam are targeted; options.wellId restricts strictly
    expect(
      findReamTargetOnWells(
        { x: res.center.x + 1, y: 40 },
        [drillingWell, reamingWell, activeWell],
      )?.well.id,
    ).toBe('well-ream-1');
    expect(
      findReamTargetOnWells(
        { x: res.center.x + 1, y: 40 },
        [activeWell],
        { wellId: 'other-well' },
      ),
    ).toBeNull();

    // Estimate & start partial span [0.2, 0.7] (coverage 0.5)
    const partialEst = estimateReamSpan(parcel, activeWell, 0.2, 0.7);
    expect(partialEst.newSpanCoverage01).toBeCloseTo(0.5, 6);
    expect(partialEst.cost).toBeGreaterThanOrEqual(25);
    expect(partialEst.durationSeconds).toBeGreaterThanOrEqual(1.2);
    expect(partialEst.projectedMultiplier).toBe(1.325);

    // Reject too-short span or non-completed bore
    expect(startWellReamJob(activeWell, parcel, 0.2, 0.2 + MIN_REAM_SPAN_FRACTION * 0.5)).toEqual({
      error: expect.any(String),
    });
    expect(startWellReamJob(drillingWell, parcel, 0.1, 0.6)).toEqual({
      error: expect.any(String),
    });

    const startedPartial = startWellReamJob(activeWell, parcel, 0.2, 0.7);
    expect('well' in startedPartial).toBe(true);
    if (!('well' in startedPartial)) return;

    expect(startedPartial.well.activeReam?.progress01).toBe(0);
    expect(startedPartial.well.cost).toBe(activeWell.cost + startedPartial.cost);

    // Reject double-ream
    expect(startWellReamJob(startedPartial.well, parcel, 0.0, 0.2)).toEqual({
      error: expect.any(String),
    });

    // Advance halfway
    const halfDuration = startedPartial.well.activeReam!.durationSeconds * 0.5;
    const midReam = advanceWellDrilling(startedPartial.well, parcel, halfDuration);
    expect(midReam.activeReam?.progress01).toBeCloseTo(0.5, 5);
    expect(midReam.wideSpans).toBeUndefined();

    // Finish partial ream
    const donePartial = advanceWellDrilling(midReam, parcel, halfDuration + 0.5);
    expect(donePartial.activeReam).toBeUndefined();
    expect(donePartial.wideSpans).toEqual([{ start01: 0.2, end01: 0.7 }]);
    expect(donePartial.wideFlowMultiplier).toBe(1.325);
    expect(donePartial.flowContribution).toBe(
      Math.round(activeWell.flowContribution * 1.325 * 100) / 100,
    );

    // Estimate completely redundant sub-span -> newSpanCoverage01 < 0.01 & multiplier stays same
    const redundantEst = estimateReamSpan(parcel, donePartial, 0.25, 0.65);
    expect(redundantEst.newSpanCoverage01).toBe(0);
    expect(redundantEst.projectedMultiplier).toBe(1.325);
    expect(startWellReamJob(donePartial, parcel, 0.25, 0.65)).toEqual({
      error: expect.any(String),
    });

    // Ream remaining spans to cover [0, 1] -> full 1.65x boost without compounding
    const startedRemainingA = startWellReamJob(donePartial, parcel, 0, 0.2);
    expect('well' in startedRemainingA).toBe(true);
    if (!('well' in startedRemainingA)) return;
    const afterA = advanceWellDrilling(
      startedRemainingA.well,
      parcel,
      startedRemainingA.well.activeReam!.durationSeconds + 0.5,
    );
    const startedRemainingB = startWellReamJob(afterA, parcel, 0.7, 1);
    expect('well' in startedRemainingB).toBe(true);
    if (!('well' in startedRemainingB)) return;
    const afterFull = advanceWellDrilling(
      startedRemainingB.well,
      parcel,
      startedRemainingB.well.activeReam!.durationSeconds + 0.5,
    );
    expect(afterFull.wideSpans).toEqual([{ start01: 0, end01: 1 }]);
    expect(afterFull.wideFlowMultiplier).toBe(WIDE_PIPE_MAX_FLOW_MULTIPLIER);
    expect(afterFull.flowContribution).toBe(
      Math.round(activeWell.flowContribution * WIDE_PIPE_MAX_FLOW_MULTIPLIER * 100) / 100,
    );
  });
});
