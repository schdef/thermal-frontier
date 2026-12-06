import {
  BASE_DRILL_SPEED_UNITS_PER_SEC,
  DRILL_UPGRADE_TIERS,
  GEOLOGY_HARDNESS,
  LAVA_RISE_DURATION_SECONDS,
  MAX_DRILL_DEPTH_METERS,
  SIMULATION_DEFAULTS,
} from './constants';
import { randomBetween, seededRandom } from './random';
import type {
  Aquifer,
  DrillHeadState,
  DrillSpeedTier,
  EchoPing,
  EchoScanRecord,
  FaultObstacle,
  GeologyLayer,
  MineralDeposit,
  Parcel,
  PathValidationResult,
  Point,
  Reservoir,
  StableGroundZone,
  WellRecord,
  WellStatus,
} from './types';

export const DEFAULT_SURFACE_MAX_Y = 22;
export const DEFAULT_BRANCH_SNAP_TOLERANCE = 4;
export const DEFAULT_MIN_TURN_ANGLE_DEG = 30;
export const DEFAULT_MIN_SEGMENT_LENGTH = 0.5;
export const DEFAULT_MIN_TOTAL_LENGTH = 3;
export const DEFAULT_MINERAL_HIT_RADIUS = 6;
export const TURN_BEND_THRESHOLD_DEG = 5;
export const TURN_BEND_COST = 15;
export const DEPTH_SURCHARGE_AT_MAX_DEPTH = 30;

export interface RectZone {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DrillingOptions {
  snapToLayer?: boolean;
  snapEnabled?: boolean;
  snapThreshold?: number;
  gridStepX?: number;
  gridStepY?: number;
  surfaceMaxY?: number;
  branchTolerance?: number;
  minTurnAngleDeg?: number;
  minSegmentLength?: number;
  minTotalLength?: number;
  maxWaypoints?: number;
  maxDepthMeters?: number;
  availableCash?: number;
  mineralHitRadius?: number;
  drillUpgradeLevel?: number;
  drillSpeedLevel?: number;
  allowSevereFault?: boolean;
  existingWells?: WellRecord[];
  parentWells?: WellRecord[];
}

export interface DrillEstimate {
  distance: number;
  cost: number;
  crossedLayers: string[];
  aquiferCollisions: Aquifer[];
  faultCollisions: FaultObstacle[];
  mineralHits: MineralDeposit[];
  turnCount: number;
  reachesMagma: boolean;
  depthMeters: number;
  maxDepthMeters: number;
}

export interface DrillResult extends DrillEstimate {
  revealedReservoirIds: string[];
  discoveredMineralIds: string[];
  path: Point[];
  aquiferBreached: boolean;
  lavaTapped: boolean;
  hitReservoir?: Reservoir;
  validation: PathValidationResult;
}

export interface WellExecutionResult extends WellRecord {
  discoveredMineralIds: string[];
  discoveredMinerals: MineralDeposit[];
  tappedReservoirs: Reservoir[];
  aquiferBreached: boolean;
  validation: PathValidationResult;
}

export interface MultiWellSummary {
  wellCount: number;
  activeWellCount: number;
  dryWellCount: number;
  blockedWellCount: number;
  totalLength: number;
  totalCost: number;
  totalFlowContribution: number;
  weightedWellheadTempC: number;
  tappedReservoirIds: string[];
  intersectedFaultIds: string[];
  intersectedAquiferIds: string[];
}

export function depthInMeters(y: number): number {
  return Math.round(Math.max(0, y) * 5);
}

export function depthFromMeters(meters: number): number {
  return Math.max(0, Math.min(100, meters / 5));
}

export function snapToLayer(
  parcel: Parcel,
  point: Point,
  threshold = 5,
  snapEnabled = true,
): Point {
  if (!snapEnabled) {
    return { x: point.x, y: point.y };
  }

  const boundaries: number[] = [];
  for (const layer of parcel.layers) {
    boundaries.push(layer.top);
    boundaries.push(layer.bottom);
  }

  let closestBoundary = point.y;
  let minDiff = Infinity;

  for (const b of boundaries) {
    const diff = Math.abs(point.y - b);
    if (diff < minDiff && diff <= threshold) {
      minDiff = diff;
      closestBoundary = b;
    }
  }

  return { x: point.x, y: closestBoundary };
}

export function snapDrillPoint(
  parcel: Parcel,
  point: Point,
  options?: {
    snapEnabled?: boolean;
    snapToLayer?: boolean;
    threshold?: number;
    gridStepX?: number;
    gridStepY?: number;
  },
): Point {
  const enabled = options?.snapEnabled ?? options?.snapToLayer ?? true;
  if (!enabled) {
    return { x: point.x, y: point.y };
  }

  const threshold = options?.threshold ?? 5;
  const layerSnapped = snapToLayer(parcel, point, threshold, true);

  const snappedX =
    options?.gridStepX && options.gridStepX > 0
      ? Math.round(point.x / options.gridStepX) * options.gridStepX
      : point.x;

  const didSnapToLayer = layerSnapped.y !== point.y;
  const snappedY =
    !didSnapToLayer && options?.gridStepY && options.gridStepY > 0
      ? Math.round(point.y / options.gridStepY) * options.gridStepY
      : layerSnapped.y;

  return { x: snappedX, y: snappedY };
}

export function segmentDistance(first: Point, second: Point): number {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

export function distanceToSegment(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return segmentDistance(point, start);
  const projection = Math.max(
    0,
    Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared),
  );
  return segmentDistance(point, {
    x: start.x + projection * dx,
    y: start.y + projection * dy,
  });
}

export function segmentIntersectsCircle(
  start: Point,
  end: Point,
  center: Point,
  radius: number,
): boolean {
  if (radius < 0) return false;
  return distanceToSegment(center, start, end) <= radius;
}

export function segmentIntersectsEllipse(
  start: Point,
  end: Point,
  center: Point,
  radiusX: number,
  radiusY: number,
): boolean {
  if (radiusX <= 0 || radiusY <= 0) return false;

  const u = (start.x - center.x) / radiusX;
  const v = (start.y - center.y) / radiusY;
  const du = (end.x - start.x) / radiusX;
  const dv = (end.y - start.y) / radiusY;

  const a = du * du + dv * dv;
  const b = 2 * (u * du + v * dv);
  const c = u * u + v * v;

  const t = a === 0 ? 0 : Math.max(0, Math.min(1, -b / (2 * a)));
  const minDistSq = a * t * t + b * t + c;
  return minDistSq <= 1.0 + 1e-9;
}

export function segmentIntersectsRect(start: Point, end: Point, rect: RectZone): boolean {
  if (rect.width < 0 || rect.height < 0) return false;
  const minX = rect.x;
  const maxX = rect.x + rect.width;
  const minY = rect.y;
  const maxY = rect.y + rect.height;

  const dx = end.x - start.x;
  const dy = end.y - start.y;

  let t0 = 0;
  let t1 = 1;

  const p = [-dx, dx, -dy, dy];
  const q = [start.x - minX, maxX - start.x, start.y - minY, maxY - start.y];

  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-12) {
      if (q[i] < 0) return false;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }

  return t0 <= t1;
}

export function segmentIntersectsSegment(
  a1: Point,
  a2: Point,
  b1: Point,
  b2: Point,
): boolean {
  const o1 = orientation(a1, a2, b1);
  const o2 = orientation(a1, a2, b2);
  const o3 = orientation(b1, b2, a1);
  const o4 = orientation(b1, b2, a2);

  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && pointOnSegment(b1, a1, a2)) return true;
  if (o2 === 0 && pointOnSegment(b2, a1, a2)) return true;
  if (o3 === 0 && pointOnSegment(a1, b1, b2)) return true;
  if (o4 === 0 && pointOnSegment(a2, b1, b2)) return true;

  return false;
}

export function distanceBetweenSegments(
  a1: Point,
  a2: Point,
  b1: Point,
  b2: Point,
): number {
  if (segmentIntersectsSegment(a1, a2, b1, b2)) return 0;
  return Math.min(
    distanceToSegment(a1, b1, b2),
    distanceToSegment(a2, b1, b2),
    distanceToSegment(b1, a1, a2),
    distanceToSegment(b2, a1, a2),
  );
}

export function getSegmentLayerOverlaps(
  parcel: Parcel,
  start: Point,
  end: Point,
): Array<{ layer: GeologyLayer; length: number }> {
  const len = segmentDistance(start, end);
  if (len === 0) return [];

  const minY = Math.min(start.y, end.y);
  const maxY = Math.max(start.y, end.y);
  const dy = maxY - minY;

  if (dy < 1e-9) {
    const exactMatch =
      parcel.layers.find(
        (layer) =>
          start.y >= layer.top &&
          (start.y < layer.bottom || (start.y === layer.bottom && layer.bottom === 100)),
      ) ?? parcel.layers.find((layer) => start.y >= layer.top && start.y <= layer.bottom);
    return exactMatch ? [{ layer: exactMatch, length: len }] : [];
  }

  const overlaps: Array<{ layer: GeologyLayer; length: number }> = [];
  for (const layer of parcel.layers) {
    const overlapY = Math.min(maxY, layer.bottom) - Math.max(minY, layer.top);
    if (overlapY > 1e-9) {
      overlaps.push({ layer, length: len * (overlapY / dy) });
    }
  }
  return overlaps;
}

export function detectCrossedLayers(parcel: Parcel, path: Point[]): string[] {
  if (path.length === 0) return [];

  const crossedSet = new Set<string>();
  if (path.length === 1) {
    const y = path[0].y;
    for (const layer of parcel.layers) {
      if (y >= layer.top && y <= layer.bottom) {
        crossedSet.add(layer.type);
      }
    }
    return Array.from(crossedSet);
  }

  for (let i = 1; i < path.length; i++) {
    const overlaps = getSegmentLayerOverlaps(parcel, path[i - 1], path[i]);
    for (const { layer } of overlaps) {
      crossedSet.add(layer.type);
    }
  }

  // Preserve geological strata order
  const ordered: string[] = [];
  for (const layer of parcel.layers) {
    if (crossedSet.has(layer.type) && !ordered.includes(layer.type)) {
      ordered.push(layer.type);
    }
  }
  for (const type of crossedSet) {
    if (!ordered.includes(type)) ordered.push(type);
  }
  return ordered;
}

export function checkAquiferCollisions(parcel: Parcel, path: Point[]): Aquifer[] {
  if (!parcel.aquifers || parcel.aquifers.length === 0 || path.length < 2) return [];

  return parcel.aquifers.filter((aquifer) =>
    path.slice(1).some((point, index) =>
      segmentIntersectsEllipse(path[index], point, aquifer.center, aquifer.radiusX, aquifer.radiusY),
    ),
  );
}

export function checkFaultCollisions(parcel: Parcel, path: Point[]): FaultObstacle[] {
  if (!parcel.faults || parcel.faults.length === 0 || path.length < 2) return [];

  return parcel.faults.filter((fault) => {
    const halfThickness = Math.max(0.5, fault.thickness / 2);
    return path.slice(1).some(
      (point, index) =>
        distanceBetweenSegments(path[index], point, fault.start, fault.end) <= halfThickness,
    );
  });
}

export const RESERVOIR_VERTICAL_ASPECT = 0.72;
export const RESERVOIR_BOTTOM_DRAIN_TOLERANCE = 0.05;

/**
 * Top Y coordinate of the live molten lava surface inside a reservoir ellipse
 * (drains top-down proportional to `remainingHeat / initialHeat`, matching the
 * rendered subsurface fill in LiveOperationScreen & TurmoilDrillingScreen).
 */
export function getReservoirLavaTopY(
  reservoir: Pick<Reservoir, 'center' | 'radius' | 'initialHeat' | 'remainingHeat'>,
): number {
  const ry = Math.max(0, reservoir.radius) * RESERVOIR_VERTICAL_ASPECT;
  const fillRatio =
    reservoir.initialHeat > 0
      ? Math.max(0, Math.min(1, reservoir.remainingHeat / reservoir.initialHeat))
      : 0;
  return reservoir.center.y + ry - fillRatio * (ry * 2);
}

/**
 * Compute the deepest Y coordinate along `path` that lies inside the drawn
 * reservoir ellipse (`rx = radius`, `ry = radius * 0.72`), or `null` if no
 * segment of `path` enters the ellipse.
 */
export function getMaxPipeDepthInReservoir(
  path: Point[],
  reservoir: Pick<Reservoir, 'center' | 'radius'>,
): number | null {
  if (path.length < 2 || reservoir.radius <= 0) return null;

  const rx = reservoir.radius;
  const ry = reservoir.radius * RESERVOIR_VERTICAL_ASPECT;
  if (rx <= 0 || ry <= 0) return null;

  let maxY: number | null = null;

  for (let i = 1; i < path.length; i++) {
    const p0 = path[i - 1];
    const p1 = path[i];
    const u0 = (p0.x - reservoir.center.x) / rx;
    const v0 = (p0.y - reservoir.center.y) / ry;
    const du = (p1.x - p0.x) / rx;
    const dv = (p1.y - p0.y) / ry;

    const a = du * du + dv * dv;
    const b = 2 * (u0 * du + v0 * dv);
    const c = u0 * u0 + v0 * v0;

    if (a <= 1e-12) {
      if (c <= 1 + 1e-9) {
        const segMaxY = Math.max(p0.y, p1.y);
        maxY = maxY === null ? segMaxY : Math.max(maxY, segMaxY);
      }
      continue;
    }

    const disc = b * b - 4 * a * (c - 1);
    if (disc < -1e-9) continue;

    const sqrtDisc = Math.sqrt(Math.max(0, disc));
    const t1 = (-b - sqrtDisc) / (2 * a);
    const t2 = (-b + sqrtDisc) / (2 * a);
    const tEnter = Math.max(0, Math.min(t1, t2));
    const tExit = Math.min(1, Math.max(t1, t2));

    if (tEnter <= tExit + 1e-9) {
      const yEnter = p0.y + tEnter * (p1.y - p0.y);
      const yExit = p0.y + tExit * (p1.y - p0.y);
      const segMaxY = Math.max(yEnter, yExit);
      maxY = maxY === null ? segMaxY : Math.max(maxY, segMaxY);
    }
  }

  return maxY;
}

/**
 * Lowest `remainingHeat` reachable by `path` before the draining lava surface
 * drops below the deepest pipe point inside the reservoir bubble.
 */
export function getPipeMinReachableHeat(
  path: Point[],
  reservoir: Pick<Reservoir, 'center' | 'radius' | 'initialHeat'>,
): number {
  const initialHeat = Math.max(0, reservoir.initialHeat);
  if (initialHeat <= 0) return 0;

  const maxY = getMaxPipeDepthInReservoir(path, reservoir);
  if (maxY === null) return initialHeat;

  const ry = reservoir.radius * RESERVOIR_VERTICAL_ASPECT;
  if (ry <= 0) return initialHeat;

  const chamberBottomY = reservoir.center.y + ry;
  const rawMinFill = Math.max(0, Math.min(1, (chamberBottomY - maxY) / (2 * ry)));
  const minFill = rawMinFill <= RESERVOIR_BOTTOM_DRAIN_TOLERANCE ? 0 : rawMinFill;
  return initialHeat * minFill;
}

/**
 * True only while `path` is physically submerged within the remaining molten lava
 * inside `reservoir`'s ellipse bubble (below `lavaTopY` and with remaining heat > 0).
 */
export function isPipeWithinLavaBubble(
  path: Point[],
  reservoir: Pick<Reservoir, 'center' | 'radius' | 'initialHeat' | 'remainingHeat'>,
): boolean {
  if (reservoir.initialHeat <= 0 || reservoir.remainingHeat <= 0) return false;
  return reservoir.remainingHeat > getPipeMinReachableHeat(path, reservoir) + 1e-6;
}

export function checkReservoirCollisions(parcel: Parcel, path: Point[]): Reservoir[] {
  if (path.length < 2) return [];

  return parcel.reservoirs.filter((reservoir) => isPipeWithinLavaBubble(path, reservoir));
}

export function checkMineralCollisions(
  parcel: Parcel,
  path: Point[],
  hitRadius = DEFAULT_MINERAL_HIT_RADIUS,
): MineralDeposit[] {
  if (!parcel.minerals || parcel.minerals.length === 0 || path.length < 2) return [];

  return parcel.minerals.filter((mineral) =>
    path.slice(1).some((point, index) =>
      segmentIntersectsCircle(path[index], point, mineral.position, hitRadius),
    ),
  );
}

export interface DiamondBonusClaim {
  parcelId: string;
  wellId: string;
  wellName: string;
  mineral: MineralDeposit;
  bonusCash: number;
}

/**
 * Return the one-time bonus payout ($1,000 or $2,000) for drilling into a diamond deposit,
 * or `0` for non-diamond minerals.
 */
export function getMineralDiamondBonus(mineral: MineralDeposit): number {
  const isDiamond =
    mineral.type === 'diamond' || /diamond/i.test(mineral.name);
  if (!isDiamond) return 0;
  if (mineral.bonusCash === 2_000 || mineral.bonusCash === 1_000) {
    return mineral.bonusCash;
  }
  return mineral.value >= 1_500 ? 2_000 : 1_000;
}

/**
 * Inspect completed unblocked boreholes across parcels and claim any previously uncollected
 * diamond veins they intersect, returning updated parcels and claim records.
 */
export function collectDiamondBonusesForWells(
  parcels: Parcel[],
  wells: WellRecord[],
): { parcels: Parcel[]; claims: DiamondBonusClaim[]; totalBonus: number } {
  const completedWells = wells.filter(
    (w) =>
      (w.status === 'active' || w.status === 'dry' || w.status === 'depleted') &&
      (w.drillProgress01 === undefined || w.drillProgress01 >= 1) &&
      w.path.length >= 2,
  );
  if (completedWells.length === 0 || parcels.length === 0) {
    return { parcels, claims: [], totalBonus: 0 };
  }

  const claims: DiamondBonusClaim[] = [];
  let parcelsChanged = false;

  const nextParcels = parcels.map((parcel) => {
    const parcelWells = completedWells.filter((w) => w.parcelId === parcel.id);
    if (parcelWells.length === 0 || !parcel.minerals || parcel.minerals.length === 0) {
      return parcel;
    }

    let parcelChanged = false;
    const nextMinerals = parcel.minerals.map((mineral) => {
      if (mineral.claimedByWellId || (mineral.depletedAmount ?? 0) >= 100) {
        return mineral;
      }
      const bonusCash = getMineralDiamondBonus(mineral);
      if (bonusCash <= 0) {
        return mineral;
      }

      const hittingWell = parcelWells.find((well) =>
        well.path.slice(1).some((pt, idx) =>
          segmentIntersectsCircle(well.path[idx], pt, mineral.position, DEFAULT_MINERAL_HIT_RADIUS),
        ),
      );
      if (!hittingWell) {
        return mineral;
      }

      parcelChanged = true;
      parcelsChanged = true;
      const updatedMineral: MineralDeposit = {
        ...mineral,
        claimedByWellId: hittingWell.id,
        depletedAmount: 100,
      };
      claims.push({
        parcelId: parcel.id,
        wellId: hittingWell.id,
        wellName: hittingWell.name,
        mineral: updatedMineral,
        bonusCash,
      });
      return updatedMineral;
    });

    if (!parcelChanged) {
      return parcel;
    }

    const updatedFeatures = parcel.surfaceFeatures
      ? {
          ...parcel.surfaceFeatures,
          mineralHints: parcel.surfaceFeatures.mineralHints.map((hint) => {
            const match = nextMinerals.find((m) => m.id === hint.id);
            return match ?? hint;
          }),
        }
      : undefined;

    return {
      ...parcel,
      minerals: nextMinerals,
      ...(updatedFeatures ? { surfaceFeatures: updatedFeatures } : {}),
    };
  });

  const totalBonus = claims.reduce((sum, c) => sum + c.bonusCash, 0);
  return {
    parcels: parcelsChanged ? nextParcels : parcels,
    claims,
    totalBonus,
  };
}

export function checkStableZoneCollisions(parcel: Parcel, path: Point[]): StableGroundZone[] {
  if (!parcel.stableGround || parcel.stableGround.length === 0 || path.length < 2) return [];

  return parcel.stableGround.filter((zone) => {
    const rect: RectZone = {
      x: zone.x,
      y: zone.y ?? 0,
      width: zone.width,
      height: zone.height ?? SIMULATION_DEFAULTS.parcelDepth,
    };
    return path.slice(1).some((point, index) =>
      segmentIntersectsRect(path[index], point, rect),
    );
  });
}

export interface BranchSnapResult {
  parentWellId: string;
  branchFromPoint: Point;
  distance: number;
}

/**
 * Find the closest point along any completed/active parent well path within `tolerance` units.
 */
export function findBranchSnapTarget(
  startPoint: Point,
  parentWells: WellRecord[] | undefined,
  tolerance = DEFAULT_BRANCH_SNAP_TOLERANCE,
): BranchSnapResult | null {
  if (!parentWells || parentWells.length === 0) return null;

  let best: BranchSnapResult | null = null;
  for (const well of parentWells) {
    const isCompleted =
      (well.status === 'active' || well.status === 'dry' || well.status === 'depleted') &&
      (well.drillProgress01 === undefined || well.drillProgress01 >= 1);
    if (!isCompleted || well.path.length < 2) continue;

    for (let i = 1; i < well.path.length; i++) {
      const a = well.path[i - 1];
      const b = well.path[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lenSq = dx * dx + dy * dy;
      const t =
        lenSq === 0
          ? 0
          : Math.max(0, Math.min(1, ((startPoint.x - a.x) * dx + (startPoint.y - a.y) * dy) / lenSq));
      const proj = {
        x: Math.round((a.x + t * dx) * 100) / 100,
        y: Math.round((a.y + t * dy) * 100) / 100,
      };
      const dist = segmentDistance(startPoint, proj);
      if (dist <= tolerance && (!best || dist < best.distance)) {
        best = {
          parentWellId: well.id,
          branchFromPoint: proj,
          distance: dist,
        };
      }
    }
  }

  return best;
}

function resolveDrillingPathWithBranch(
  parcel: Parcel,
  path: Point[],
  options?: DrillingOptions,
): {
  processedPath: Point[];
  parentWellId?: string;
  branchFromPoint?: Point;
} {
  const snap = Boolean(options?.snapEnabled ?? options?.snapToLayer);
  const surfaceMaxY = options?.surfaceMaxY ?? DEFAULT_SURFACE_MAX_Y;
  const branchTolerance = options?.branchTolerance ?? DEFAULT_BRANCH_SNAP_TOLERANCE;

  const basePath = path.map((pt, index) =>
    index === 0 || !snap
      ? { x: pt.x, y: pt.y }
      : snapDrillPoint(parcel, pt, {
          snapEnabled: true,
          threshold: options?.snapThreshold,
          gridStepX: options?.gridStepX,
          gridStepY: options?.gridStepY,
        }),
  );

  if (basePath.length > 0 && basePath[0].y > surfaceMaxY && options?.parentWells?.length) {
    const branchTarget = findBranchSnapTarget(basePath[0], options.parentWells, branchTolerance);
    if (branchTarget) {
      basePath[0] = { ...branchTarget.branchFromPoint };
      return {
        processedPath: basePath,
        parentWellId: branchTarget.parentWellId,
        branchFromPoint: { ...branchTarget.branchFromPoint },
      };
    }
  }

  return { processedPath: basePath };
}

export function resolveDrillingPath(
  parcel: Parcel,
  path: Point[],
  options?: DrillingOptions,
): Point[] {
  return resolveDrillingPathWithBranch(parcel, path, options).processedPath;
}

export function estimateDrillCost(
  parcel: Parcel,
  path: Point[],
  options?: DrillingOptions,
): DrillEstimate {
  if (path.length === 0) {
    return {
      distance: 0,
      cost: 0,
      crossedLayers: [],
      aquiferCollisions: [],
      faultCollisions: [],
      mineralHits: [],
      turnCount: 0,
      reachesMagma: false,
      depthMeters: 0,
      maxDepthMeters: 0,
    };
  }

  const processedPath = resolveDrillingPath(parcel, path, options);

  let distance = 0;
  let hardnessWeightedDistance = 0;

  for (let i = 1; i < processedPath.length; i++) {
    const segLen = segmentDistance(processedPath[i - 1], processedPath[i]);
    distance += segLen;

    const overlaps = getSegmentLayerOverlaps(parcel, processedPath[i - 1], processedPath[i]);
    if (overlaps.length === 0) {
      hardnessWeightedDistance += segLen;
    } else {
      let coveredLength = 0;
      for (const { layer, length } of overlaps) {
        const layerHardness =
          layer.hardness ?? GEOLOGY_HARDNESS[layer.type] ?? 1;
        hardnessWeightedDistance += length * layerHardness;
        coveredLength += length;
      }
      if (segLen > coveredLength + 1e-6) {
        hardnessWeightedDistance += segLen - coveredLength;
      }
    }
  }

  const crossedLayers = detectCrossedLayers(parcel, processedPath);
  const aquiferCollisions = checkAquiferCollisions(parcel, processedPath);
  const faultCollisions = checkFaultCollisions(parcel, processedPath);
  const mineralHits = checkMineralCollisions(
    parcel,
    processedPath,
    options?.mineralHitRadius ?? DEFAULT_MINERAL_HIT_RADIUS,
  );
  const turnAnalysis = analyzePathTurns(
    processedPath,
    options?.minTurnAngleDeg ?? DEFAULT_MIN_TURN_ANGLE_DEG,
  );

  const maxY = Math.max(0, ...processedPath.map((point) => point.y));
  const maxDepthMeters = depthInMeters(maxY);
  const finalPoint = processedPath[processedPath.length - 1];
  const depthMeters = finalPoint ? depthInMeters(finalPoint.y) : 0;

  const drillDiscount = Math.min(0.4, Math.max(0, options?.drillUpgradeLevel ?? 0) * 0.1);
  const drillingBaseCost =
    (hardnessWeightedDistance * SIMULATION_DEFAULTS.drillCostPerDistance +
      (maxDepthMeters / MAX_DRILL_DEPTH_METERS) * DEPTH_SURCHARGE_AT_MAX_DEPTH +
      turnAnalysis.turnCount * TURN_BEND_COST) *
    (1 - drillDiscount);

  const aquiferPenalty = aquiferCollisions.length * SIMULATION_DEFAULTS.aquiferPenaltyCost;
  const faultPenalty = faultCollisions.reduce(
    (sum, fault) => sum + (fault.costPenalty ?? SIMULATION_DEFAULTS.faultPenaltyCost),
    0,
  );

  const cost =
    processedPath.length < 2
      ? 0
      : Math.round(drillingBaseCost + aquiferPenalty + faultPenalty);

  const hitReservoirs = checkReservoirCollisions(parcel, processedPath);

  return {
    distance,
    cost,
    crossedLayers,
    aquiferCollisions,
    faultCollisions,
    mineralHits,
    turnCount: turnAnalysis.turnCount,
    reachesMagma: hitReservoirs.length > 0,
    depthMeters,
    maxDepthMeters,
  };
}

export function validateDrillingPath(
  points: Point[],
  parcel: Parcel,
  options?: DrillingOptions,
): PathValidationResult & {
  warnings: string[];
  parentWellId?: string;
  branchFromPoint?: Point;
} {
  const surfaceMaxY = options?.surfaceMaxY ?? DEFAULT_SURFACE_MAX_Y;
  const branchTolerance = options?.branchTolerance ?? DEFAULT_BRANCH_SNAP_TOLERANCE;
  const minTurnAngleDeg = options?.minTurnAngleDeg ?? DEFAULT_MIN_TURN_ANGLE_DEG;
  const minSegmentLength = options?.minSegmentLength ?? DEFAULT_MIN_SEGMENT_LENGTH;
  const minTotalLength = options?.minTotalLength ?? DEFAULT_MIN_TOTAL_LENGTH;
  const maxWaypoints = options?.maxWaypoints ?? SIMULATION_DEFAULTS.maxWaypointsPerWell;
  const maxDepthLimitMeters = options?.maxDepthMeters ?? MAX_DRILL_DEPTH_METERS;

  const reasons: string[] = [];
  const warnings: string[] = [];

  if (!Array.isArray(points) || points.length === 0) {
    return {
      valid: false,
      reasons: ['Drilling path is empty; start at the surface wellhead.'],
      warnings,
      outOfBounds: false,
      hitsBlockingFault: false,
      tooShort: true,
      unaffordable: false,
      totalLength: 0,
      maxDepthMeters: 0,
      estimatedCost: 0,
      crossedLayers: [],
      intersectedFaults: [],
      intersectedAquifers: [],
    };
  }

  const hasInvalidCoord = points.some(
    (pt) => !pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y),
  );
  if (hasInvalidCoord) {
    return {
      valid: false,
      reasons: ['Drilling path contains disconnected or non-finite coordinates.'],
      warnings,
      outOfBounds: true,
      hitsBlockingFault: false,
      tooShort: points.length < 2,
      unaffordable: false,
      totalLength: 0,
      maxDepthMeters: 0,
      estimatedCost: 0,
      crossedLayers: [],
      intersectedFaults: [],
      intersectedAquifers: [],
    };
  }

  const { processedPath, parentWellId, branchFromPoint } = resolveDrillingPathWithBranch(
    parcel,
    points,
    options,
  );
  const estimate = estimateDrillCost(parcel, processedPath, {
    ...options,
    snapEnabled: false,
    snapToLayer: false,
    parentWells: undefined,
  });

  const outOfBounds = processedPath.some(
    (pt) =>
      pt.x < 0 ||
      pt.x > SIMULATION_DEFAULTS.parcelWidth ||
      pt.y < 0 ||
      pt.y > SIMULATION_DEFAULTS.parcelDepth ||
      depthInMeters(pt.y) > maxDepthLimitMeters,
  );
  if (outOfBounds) {
    reasons.push(
      `Drilling path extends outside parcel boundaries (x: 0..${SIMULATION_DEFAULTS.parcelWidth}, depth: 0..${maxDepthLimitMeters}m).`,
    );
  }

  const isBranchedStart = Boolean(parentWellId && branchFromPoint);
  if (processedPath[0].y > surfaceMaxY && !isBranchedStart) {
    reasons.push(
      `Wellhead must start at the surface entry zone (y <= ${surfaceMaxY}, got ${processedPath[0].y.toFixed(1)}) or branch within ${branchTolerance} units of an existing borehole.`,
    );
  }

  const hasZeroLengthSegment = processedPath
    .slice(1)
    .some((pt, idx) => segmentDistance(processedPath[idx], pt) < minSegmentLength);
  if (hasZeroLengthSegment) {
    reasons.push(
      `Path contains disconnected or degenerate segments shorter than ${minSegmentLength} units.`,
    );
  }

  const tooShort = processedPath.length < 2 || estimate.distance < minTotalLength;
  if (tooShort) {
    reasons.push(
      processedPath.length < 2
        ? 'Drilling path requires at least 2 waypoints from surface to target.'
        : `Drilling path is too short (${estimate.distance.toFixed(1)} < ${minTotalLength}).`,
    );
  }

  if (processedPath.length > maxWaypoints) {
    reasons.push(
      `Drilling path exceeds maximum allowed ${maxWaypoints} waypoints.`,
    );
  }

  const turnAnalysis = analyzePathTurns(processedPath, minTurnAngleDeg);
  if (turnAnalysis.violations.length > 0) {
    const worst = turnAnalysis.violations[0];
    reasons.push(
      `Turn at waypoint ${worst.vertexIndex} (${worst.interiorAngleDeg.toFixed(1)}°) is sharper than minimum ${minTurnAngleDeg}° turning angle (hairpin reversal).`,
    );
  }

  const blockingFaults = estimate.faultCollisions.filter((fault) => isBlockingFault(fault));
  const hitsBlockingFault = !options?.allowSevereFault && blockingFaults.length > 0;
  if (hitsBlockingFault) {
    reasons.push(
      `Path intersects blocking fault: ${blockingFaults.map((f) => `${f.label} (${f.severity})`).join(', ')}.`,
    );
  }

  for (const fault of estimate.faultCollisions) {
    if (!isBlockingFault(fault)) {
      warnings.push(
        `Fault hazard crossed: ${fault.label} (${fault.severity}, +€${fault.costPenalty} penalty).`,
      );
    }
  }
  for (const aquifer of estimate.aquiferCollisions) {
    warnings.push(
      `Pressurized aquifer breached (${aquifer.hazardLevel} hazard, +€${SIMULATION_DEFAULTS.aquiferPenaltyCost} sealing cost).`,
    );
  }

  const unaffordable =
    typeof options?.availableCash === 'number' && estimate.cost > options.availableCash;
  if (unaffordable) {
    reasons.push(
      `Estimated drilling cost (€${estimate.cost}) exceeds available cash (€${options.availableCash}).`,
    );
  }

  return {
    valid: reasons.length === 0,
    reasons,
    warnings,
    outOfBounds,
    hitsBlockingFault,
    tooShort,
    unaffordable,
    totalLength: estimate.distance,
    maxDepthMeters: estimate.maxDepthMeters,
    estimatedCost: estimate.cost,
    crossedLayers: estimate.crossedLayers,
    intersectedFaults: estimate.faultCollisions,
    intersectedAquifers: estimate.aquiferCollisions,
    ...(parentWellId ? { parentWellId, branchFromPoint } : {}),
  };
}

export function drillPath(
  parcel: Parcel,
  path: Point[],
  options?: DrillingOptions,
): DrillResult {
  const processedPath = resolveDrillingPath(parcel, path, options);
  const validation = validateDrillingPath(processedPath, parcel, {
    ...options,
    snapEnabled: false,
    snapToLayer: false,
  });
  const estimate = estimateDrillCost(parcel, processedPath, {
    ...options,
    snapEnabled: false,
    snapToLayer: false,
  });

  const hitReservoirs = validation.valid
    ? checkReservoirCollisions(parcel, processedPath)
    : [];

  const revealedReservoirIds = hitReservoirs.map((reservoir) => reservoir.id);
  const discoveredMineralIds = validation.valid
    ? estimate.mineralHits.map((mineral) => mineral.id)
    : [];

  return {
    ...estimate,
    revealedReservoirIds,
    discoveredMineralIds,
    path: processedPath,
    aquiferBreached: estimate.aquiferCollisions.length > 0,
    lavaTapped: hitReservoirs.length > 0,
    hitReservoir: hitReservoirs[0],
    validation,
  };
}

function evaluateCompletedWellExecution(
  wellId: string,
  name: string,
  processedPath: Point[],
  parcel: Parcel,
  options?: DrillingOptions,
  branchMeta?: { parentWellId?: string; branchFromPoint?: Point },
): WellExecutionResult {
  const drillSpeedLevel = options?.drillSpeedLevel ?? options?.drillUpgradeLevel ?? 1;
  const drillDurationSeconds = calculateDrillDurationSeconds(
    processedPath,
    parcel,
    drillSpeedLevel,
  );
  const validation = validateDrillingPath(processedPath, parcel, {
    ...options,
    snapEnabled: false,
    snapToLayer: false,
    surfaceMaxY: branchMeta?.parentWellId
      ? Math.max(options?.surfaceMaxY ?? DEFAULT_SURFACE_MAX_Y, processedPath[0]?.y ?? 0)
      : options?.surfaceMaxY,
    parentWells: undefined,
  });
  const estimate = estimateDrillCost(parcel, processedPath, {
    ...options,
    snapEnabled: false,
    snapToLayer: false,
    parentWells: undefined,
  });

  const intersectedFaultIds = estimate.faultCollisions.map((f) => f.id);
  const intersectedAquiferIds = estimate.aquiferCollisions.map((a) => a.id);
  const aquiferBreached = intersectedAquiferIds.length > 0;
  const branchFields = branchMeta?.parentWellId
    ? {
        parentWellId: branchMeta.parentWellId,
        branchFromPoint: branchMeta.branchFromPoint,
      }
    : {};

  if (!validation.valid) {
    const cost = validation.hitsBlockingFault ? estimate.cost : 0;
    return {
      id: wellId,
      name,
      parcelId: parcel.id,
      path: processedPath,
      totalLength: estimate.distance,
      maxDepth: estimate.maxDepthMeters,
      cost,
      crossedLayers: estimate.crossedLayers,
      intersectedFaults: intersectedFaultIds,
      intersectedAquifers: intersectedAquiferIds,
      tappedReservoirIds: [],
      flowContribution: 0,
      wellheadTempC: 0,
      status: 'blocked',
      drillProgress01: 1,
      drillDurationSeconds,
      lavaFillProgress01: 0,
      ...branchFields,
      discoveredMineralIds: [],
      discoveredMinerals: [],
      tappedReservoirs: [],
      aquiferBreached,
      validation,
    };
  }

  const tappedReservoirs = checkReservoirCollisions(parcel, processedPath);
  const tappedReservoirIds = tappedReservoirs.map((r) => r.id);
  const discoveredMinerals = estimate.mineralHits;
  const discoveredMineralIds = discoveredMinerals.map((m) => m.id);

  if (tappedReservoirs.length === 0) {
    return {
      id: wellId,
      name,
      parcelId: parcel.id,
      path: processedPath,
      totalLength: estimate.distance,
      maxDepth: estimate.maxDepthMeters,
      cost: estimate.cost,
      crossedLayers: estimate.crossedLayers,
      intersectedFaults: intersectedFaultIds,
      intersectedAquifers: intersectedAquiferIds,
      tappedReservoirIds: [],
      flowContribution: 0,
      wellheadTempC: 0,
      status: 'dry',
      drillProgress01: 1,
      drillDurationSeconds,
      lavaFillProgress01: 0,
      ...branchFields,
      discoveredMineralIds,
      discoveredMinerals,
      tappedReservoirs: [],
      aquiferBreached,
      validation,
    };
  }

  const totalFlow = tappedReservoirs.reduce((sum, r) => sum + Math.max(0, r.flowPotential), 0);
  const weightedTemp =
    totalFlow > 0
      ? tappedReservoirs.reduce((sum, r) => sum + r.temperature * Math.max(0, r.flowPotential), 0) /
        totalFlow
      : tappedReservoirs.reduce((sum, r) => sum + r.temperature, 0) / tappedReservoirs.length;

  const aquiferCoolingFactor = aquiferBreached ? 0.95 : 1;
  const wellheadTempC = Math.round(weightedTemp * aquiferCoolingFactor * 10) / 10;
  const status: WellStatus = 'active';

  return {
    id: wellId,
    name,
    parcelId: parcel.id,
    path: processedPath,
    totalLength: estimate.distance,
    maxDepth: estimate.maxDepthMeters,
    cost: estimate.cost,
    crossedLayers: estimate.crossedLayers,
    intersectedFaults: intersectedFaultIds,
    intersectedAquifers: intersectedAquiferIds,
    tappedReservoirIds,
    flowContribution: totalFlow,
    wellheadTempC,
    status,
    drillProgress01: 1,
    drillDurationSeconds,
    lavaFillProgress01: status === 'active' ? 1 : 0,
    ...branchFields,
    discoveredMineralIds,
    discoveredMinerals,
    tappedReservoirs,
    aquiferBreached,
    validation,
  };
}

export function executeWellDrilling(
  wellId: string,
  name: string,
  points: Point[],
  parcel: Parcel,
  options?: DrillingOptions,
): WellExecutionResult {
  const { processedPath, parentWellId, branchFromPoint } = resolveDrillingPathWithBranch(
    parcel,
    points,
    options,
  );
  const branchMeta = parentWellId
    ? { parentWellId, branchFromPoint }
    : undefined;
  if (branchMeta) {
    return evaluateCompletedWellExecution(wellId, name, processedPath, parcel, options, branchMeta);
  }
  return evaluateCompletedWellExecution(wellId, name, processedPath, parcel, options);
}

/**
 * Create a live drilling well order (`status: 'drilling'`, `drillProgress01: 0`)
 * with pre-evaluated path geometry, cost, and optional parent-well branching metadata.
 */
export function createLiveWellOrder(
  wellId: string,
  name: string,
  points: Point[],
  parcel: Parcel,
  options?: DrillingOptions,
): WellExecutionResult {
  const { processedPath, parentWellId, branchFromPoint } = resolveDrillingPathWithBranch(
    parcel,
    points,
    options,
  );
  const drillSpeedLevel = options?.drillSpeedLevel ?? options?.drillUpgradeLevel ?? 1;
  const validation = validateDrillingPath(processedPath, parcel, {
    ...options,
    snapEnabled: false,
    snapToLayer: false,
    surfaceMaxY: parentWellId
      ? Math.max(options?.surfaceMaxY ?? DEFAULT_SURFACE_MAX_Y, processedPath[0]?.y ?? 0)
      : options?.surfaceMaxY,
    parentWells: undefined,
  });
  const estimate = estimateDrillCost(parcel, processedPath, {
    ...options,
    snapEnabled: false,
    snapToLayer: false,
    parentWells: undefined,
  });
  const drillDurationSeconds = calculateDrillDurationSeconds(
    processedPath,
    parcel,
    drillSpeedLevel,
  );

  const intersectedFaultIds = estimate.faultCollisions.map((f) => f.id);
  const intersectedAquiferIds = estimate.aquiferCollisions.map((a) => a.id);
  const aquiferBreached = intersectedAquiferIds.length > 0;
  const branchFields = parentWellId ? { parentWellId, branchFromPoint } : {};

  if (!validation.valid && !validation.hitsBlockingFault) {
    return {
      id: wellId,
      name,
      parcelId: parcel.id,
      path: processedPath,
      totalLength: estimate.distance,
      maxDepth: estimate.maxDepthMeters,
      cost: 0,
      crossedLayers: estimate.crossedLayers,
      intersectedFaults: intersectedFaultIds,
      intersectedAquifers: intersectedAquiferIds,
      tappedReservoirIds: [],
      flowContribution: 0,
      wellheadTempC: 0,
      status: 'blocked',
      drillProgress01: 0,
      drillDurationSeconds: 0,
      lavaFillProgress01: 0,
      ...branchFields,
      discoveredMineralIds: [],
      discoveredMinerals: [],
      tappedReservoirs: [],
      aquiferBreached,
      validation,
    };
  }

  return {
    id: wellId,
    name,
    parcelId: parcel.id,
    path: processedPath,
    totalLength: estimate.distance,
    maxDepth: estimate.maxDepthMeters,
    cost: estimate.cost,
    crossedLayers: estimate.crossedLayers,
    intersectedFaults: intersectedFaultIds,
    intersectedAquifers: intersectedAquiferIds,
    tappedReservoirIds: [],
    flowContribution: 0,
    wellheadTempC: 0,
    status: 'drilling',
    drillProgress01: 0,
    drillDurationSeconds,
    lavaFillProgress01: 0,
    ...branchFields,
    discoveredMineralIds: [],
    discoveredMinerals: [],
    tappedReservoirs: [],
    aquiferBreached,
    validation,
  };
}

/**
 * Advance a live drilling well by `dt` seconds using `BASE_DRILL_SPEED_UNITS_PER_SEC`,
 * `drillSpeedLevel`, and crossed rock layer hardness. Finalizes to `'active' | 'dry' | 'blocked'`
 * once `drillProgress01 >= 1`.
 */
export function advanceWellDrilling(
  well: WellRecord,
  parcel: Parcel,
  dt: number,
  drillSpeedLevel = 1,
): WellRecord {
  if (well.status !== 'drilling') {
    return well;
  }

  const duration = Math.max(
    0.1,
    calculateDrillDurationSeconds(well.path, parcel, drillSpeedLevel),
  );
  const deltaProgress = dt > 0 && Number.isFinite(dt) ? dt / duration : 0;
  const nextProgress = Math.min(1, Math.max(0, (well.drillProgress01 ?? 0) + deltaProgress));

  if (nextProgress < 1) {
    return {
      ...well,
      drillProgress01: nextProgress,
      drillDurationSeconds: duration,
      lavaFillProgress01: well.lavaFillProgress01 ?? 0,
    };
  }

  const finalized = evaluateCompletedWellExecution(
    well.id,
    well.name,
    well.path,
    parcel,
    { drillSpeedLevel },
    well.parentWellId
      ? { parentWellId: well.parentWellId, branchFromPoint: well.branchFromPoint }
      : undefined,
  );

  return {
    ...well,
    ...finalized,
    cost: well.cost > 0 ? well.cost : finalized.cost,
    drillProgress01: 1,
    drillDurationSeconds: duration,
    lavaFillProgress01: 0,
  };
}

/**
 * Smoothly advance bottom-to-top lava fill progress `[0, 1]` for an active well.
 */
export function advanceWellLavaFill(
  well: WellRecord,
  dt: number,
  riseDurationSeconds = LAVA_RISE_DURATION_SECONDS,
): WellRecord {
  if (well.status !== 'active') {
    return well;
  }

  const current = Math.max(0, well.lavaFillProgress01 ?? 0);
  if (current >= 1) {
    return well;
  }

  const delta = dt > 0 && Number.isFinite(dt) ? dt : 0;
  if (delta === 0) {
    return well.lavaFillProgress01 === current
      ? well
      : { ...well, lavaFillProgress01: current };
  }

  const duration = Number.isFinite(riseDurationSeconds)
    ? Math.max(1e-6, riseDurationSeconds)
    : LAVA_RISE_DURATION_SECONDS;

  return {
    ...well,
    lavaFillProgress01: Math.min(1, current + delta / duration),
  };
}

function slicePathUpToBranchPoint(path: Point[], branchPoint: Point): Point[] {
  if (path.length === 0) return [];
  if (path.length === 1) return [{ x: path[0].x, y: path[0].y }];

  let bestSegIdx = 1;
  let minDist = Infinity;
  for (let i = 1; i < path.length; i++) {
    const dist = distanceToSegment(branchPoint, path[i - 1], path[i]);
    if (dist < minDist) {
      minDist = dist;
      bestSegIdx = i;
    }
  }

  const prefix = path.slice(0, bestSegIdx).map((pt) => ({ x: pt.x, y: pt.y }));
  const last = prefix[prefix.length - 1];
  if (!last || segmentDistance(last, branchPoint) > 1e-6) {
    prefix.push({ x: branchPoint.x, y: branchPoint.y });
  }
  return prefix;
}

/**
 * Trace any `parentWellId` chain up to the surface entry pad and splice at
 * `branchFromPoint`, returning the continuous path from surface -> reservoir tip.
 */
export function getFullWellPathWithParent(
  well: WellRecord,
  allWells: WellRecord[],
): Point[] {
  if (!Array.isArray(well.path) || well.path.length === 0) {
    return [];
  }

  const wellById = new Map<string, WellRecord>();
  for (const candidate of allWells) {
    wellById.set(candidate.id, candidate);
  }

  const chain: WellRecord[] = [well];
  const visited = new Set<string>([well.id]);
  let current = well;

  while (current.parentWellId) {
    if (visited.has(current.parentWellId)) break;
    const parent = wellById.get(current.parentWellId);
    if (!parent || !Array.isArray(parent.path) || parent.path.length === 0) break;
    visited.add(parent.id);
    chain.unshift(parent);
    current = parent;
  }

  const combined: Point[] = [];
  const appendPoint = (pt: Point) => {
    const last = combined[combined.length - 1];
    if (!last || segmentDistance(last, pt) > 1e-6) {
      combined.push({ x: pt.x, y: pt.y });
    }
  };

  for (let i = 0; i < chain.length - 1; i++) {
    const parent = chain[i];
    const child = chain[i + 1];
    const branchPoint = child.branchFromPoint ?? child.path[0];
    const stemPoints = branchPoint
      ? slicePathUpToBranchPoint(parent.path, branchPoint)
      : parent.path;
    for (const pt of stemPoints) {
      appendPoint(pt);
    }
  }

  const leaf = chain[chain.length - 1];
  for (const pt of leaf.path) {
    appendPoint(pt);
  }

  return combined;
}

/**
 * Slice `fullPath` from the bottom tip (`fullPath[last]`) upward toward the
 * surface (`fullPath[0]`) proportional to `lavaFillProgress01` (`0..1`).
 */
export function getLavaFillPolylinePoints(
  fullPath: Point[],
  lavaFillProgress01: number,
): Point[] {
  const p = Math.max(0, Math.min(1, Number.isFinite(lavaFillProgress01) ? lavaFillProgress01 : 0));
  if (!Array.isArray(fullPath) || fullPath.length === 0 || p <= 0) {
    return [];
  }
  if (fullPath.length === 1 || p >= 1) {
    return fullPath.map((pt) => ({ x: pt.x, y: pt.y }));
  }

  const segLengths: number[] = [];
  let totalLength = 0;
  for (let i = 1; i < fullPath.length; i++) {
    const len = segmentDistance(fullPath[i - 1], fullPath[i]);
    segLengths.push(len);
    totalLength += len;
  }

  if (totalLength <= 1e-9) {
    return fullPath.map((pt) => ({ x: pt.x, y: pt.y }));
  }

  const targetFillLength = totalLength * p;
  let accumulated = 0;
  const reversed: Point[] = [
    { x: fullPath[fullPath.length - 1].x, y: fullPath[fullPath.length - 1].y },
  ];

  for (let i = segLengths.length - 1; i >= 0; i--) {
    const segLen = segLengths[i];
    const topEnd = fullPath[i];
    const bottomEnd = fullPath[i + 1];

    if (accumulated + segLen >= targetFillLength - 1e-9) {
      const localDist = Math.max(0, Math.min(segLen, targetFillLength - accumulated));
      const t = segLen > 1e-9 ? localDist / segLen : 1;
      const frontPoint: Point =
        t >= 1 - 1e-9
          ? { x: topEnd.x, y: topEnd.y }
          : {
              x: bottomEnd.x + (topEnd.x - bottomEnd.x) * t,
              y: bottomEnd.y + (topEnd.y - bottomEnd.y) * t,
            };
      if (segmentDistance(reversed[reversed.length - 1], frontPoint) > 1e-6) {
        reversed.push(frontPoint);
      }
      break;
    }

    accumulated += segLen;
    if (segmentDistance(reversed[reversed.length - 1], topEnd) > 1e-6) {
      reversed.push({ x: topEnd.x, y: topEnd.y });
    }
  }

  return reversed.reverse();
}

/**
 * Return the live `DrillHeadState` at `well.drillProgress01` for real-time SVG drill-head rendering.
 */
export function getRevealedWellHeadState(well: WellRecord, parcel: Parcel): DrillHeadState {
  const progress =
    well.status === 'drilling'
      ? well.drillProgress01 ?? 0
      : well.drillProgress01 ?? 1;
  return getDrillHeadStateAtProgress(well.path, parcel, progress);
}

export function summarizeParcelWells(wells: WellRecord[]): MultiWellSummary {
  const tappedSet = new Set<string>();
  const faultSet = new Set<string>();
  const aquiferSet = new Set<string>();

  let activeWellCount = 0;
  let dryWellCount = 0;
  let blockedWellCount = 0;
  let totalLength = 0;
  let totalCost = 0;
  let totalFlowContribution = 0;
  let weightedTempSum = 0;

  for (const well of wells) {
    totalLength += well.totalLength;
    totalCost += well.cost;
    for (const id of well.tappedReservoirIds) tappedSet.add(id);
    for (const id of well.intersectedFaults) faultSet.add(id);
    for (const id of well.intersectedAquifers) aquiferSet.add(id);

    if (well.status === 'active') {
      activeWellCount++;
      totalFlowContribution += well.flowContribution;
      weightedTempSum += well.wellheadTempC * well.flowContribution;
    } else if (well.status === 'dry') {
      dryWellCount++;
    } else if (well.status === 'blocked') {
      blockedWellCount++;
    }
  }

  return {
    wellCount: wells.length,
    activeWellCount,
    dryWellCount,
    blockedWellCount,
    totalLength,
    totalCost,
    totalFlowContribution,
    weightedWellheadTempC:
      totalFlowContribution > 0 ? Math.round((weightedTempSum / totalFlowContribution) * 10) / 10 : 0,
    tappedReservoirIds: Array.from(tappedSet),
    intersectedFaultIds: Array.from(faultSet),
    intersectedAquiferIds: Array.from(aquiferSet),
  };
}

export function addWaypoint(
  currentPath: Point[],
  newPoint: Point,
  options?: {
    snapToLayer?: boolean;
    snapEnabled?: boolean;
    parcel?: Parcel;
    maxWaypoints?: number;
  },
): Point[] {
  const max = options?.maxWaypoints ?? SIMULATION_DEFAULTS.maxWaypointsPerWell;
  if (currentPath.length >= max) return currentPath;

  const snap = Boolean(options?.snapEnabled ?? options?.snapToLayer);
  const targetPoint =
    snap && options?.parcel
      ? snapDrillPoint(options.parcel, newPoint, { snapEnabled: true })
      : { x: newPoint.x, y: newPoint.y };

  const last = currentPath[currentPath.length - 1];
  if (last && segmentDistance(last, targetPoint) < DEFAULT_MIN_SEGMENT_LENGTH) {
    return currentPath;
  }

  return [...currentPath, targetPoint];
}

export function undoWaypoint(currentPath: Point[]): Point[] {
  if (currentPath.length <= 1) return currentPath;
  return currentPath.slice(0, -1);
}

export function clearWaypoints(
  startingSurfacePoint: Point = SIMULATION_DEFAULTS.wellHeadStartPoint,
): Point[] {
  return [{ ...startingSurfacePoint }];
}

export interface EchoScanOptions {
  /** Override horizontal scan cone radius (defaults to `SIMULATION_DEFAULTS.echoScanRadiusX`). */
  radiusX?: number;
  /**
   * Probability scaling in `[0, 1]` for detecting in-range targets.
   * When `< 1`, each formation rolls a distance-attenuated detection check so scans have a realistic
   * chance of returning no signal (higher near dead zones or cone edges). Defaults to `1`.
   */
  detectionScale?: number;
}

function hashTargetId(targetId: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < targetId.length; i += 1) {
    h ^= targetId.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function computeEchoScanConfidence(
  targetId: string,
  priorPingCounts: Map<string, number>,
): {
  scanCount: number;
  confidence: number;
  jitterScale: number;
  radiusScale: number;
} {
  const prevCount = priorPingCounts.get(targetId) ?? 0;
  const scanCount = prevCount + 1;
  const confidence = Math.round(Math.min(0.98, 1 - 0.58 * Math.pow(0.52, scanCount - 1)) * 100) / 100;
  // Smoothly shrinks toward 0 as confidence approaches 1.0 (1.0 at scan 1 -> ~0.03 at max confidence)
  const jitterScale = Math.max(0.02, (1 - confidence) / 0.58);
  return {
    scanCount,
    confidence,
    jitterScale,
    radiusScale: 1.25 - confidence * 0.45,
  };
}

/**
 * Perform a subsurface echo scan from a surface scan-car position `scanX` (0..100).
 * Returns approximate jittered echoes for formations within horizontal sweep radius
 * without ever exposing exact reservoir coordinates, IDs, or heat inventory.
 *
 * Repeated scans of the same target use a deterministic per-target offset direction and
 * monotonically shrink jitter toward the true center so echoes converge instead of jumping.
 */
export function performUndergroundEchoScan(
  parcel: Parcel,
  scanX: number,
  cost: number = SIMULATION_DEFAULTS.echoScanCost,
  seed = 42,
  timestamp = Date.now(),
  existingEchoScans?: EchoScanRecord[],
  options?: EchoScanOptions,
): EchoScanRecord {
  const clampedX = Math.max(0, Math.min(100, scanX));
  const radiusX = Math.max(4, options?.radiusX ?? SIMULATION_DEFAULTS.echoScanRadiusX);
  const detectionScale =
    typeof options?.detectionScale === 'number' && Number.isFinite(options.detectionScale)
      ? Math.max(0, Math.min(1, options.detectionScale))
      : 1;
  const detectRng = seededRandom((seed ^ Math.round(clampedX * 131) ^ 0x9e3779b9) >>> 0);
  const priorPingCounts = new Map<string, number>();
  for (const record of existingEchoScans ?? []) {
    for (const ping of record.pings ?? []) {
      if (ping.targetId) {
        priorPingCounts.set(ping.targetId, (priorPingCounts.get(ping.targetId) ?? 0) + 1);
      }
    }
  }
  const pings: EchoPing[] = [];

  const passesDetectionRoll = (dx: number): boolean => {
    if (detectionScale >= 1) return true;
    const proximity = Math.max(0.1, 1 - dx / (radiusX + 2));
    // Distance-attenuated chance: e.g. with detectionScale=0.42 -> ~18% at edge up to ~42% overhead
    const chance = Math.min(0.95, detectionScale * (0.38 + proximity * 0.62));
    return detectRng() <= chance;
  };

  (parcel.reservoirs ?? []).forEach((res, idx) => {
    const dx = Math.abs(res.center.x - clampedX);
    if (dx <= radiusX && passesDetectionRoll(dx)) {
      const { scanCount, confidence, jitterScale, radiusScale } = computeEchoScanConfidence(
        res.id,
        priorPingCounts,
      );
      // Deterministic per-target jitter ray: converges steadily inward and stays tightly inside reservoir
      const targetRng = seededRandom((hashTargetId(res.id) ^ 0x51f15e1d) >>> 0);
      const dirX = targetRng() >= 0.5 ? 1 : -1;
      const dirY = targetRng() >= 0.5 ? 1 : -1;
      const maxBaseX = Math.max(0.5, Math.min(1.4, res.radius * 0.18));
      const maxBaseY = Math.max(0.5, Math.min(1.1, res.radius * 0.72 * 0.18));
      const jitterX = dirX * randomBetween(targetRng, maxBaseX * 0.55, maxBaseX) * jitterScale;
      const jitterY = dirY * randomBetween(targetRng, maxBaseY * 0.55, maxBaseY) * jitterScale;
      const approxX = Math.round(Math.max(4, Math.min(96, res.center.x + jitterX)) * 10) / 10;
      const approxY = Math.round(Math.max(24, Math.min(94, res.center.y + jitterY)) * 10) / 10;
      const strength = Math.round(Math.max(0.25, Math.min(1, 1 - dx / (radiusX + 4))) * 100) / 100;
      const lowBand = Math.max(100, Math.floor((res.temperature - 25) / 40) * 40);
      pings.push({
        id: `echo-thermal-${Math.round(clampedX)}-${idx + 1}`,
        targetId: res.id,
        kind: 'thermal',
        approxX,
        approxY,
        radius: Math.round(Math.max(6, res.radius * 1.05) * radiusScale * 10) / 10,
        strength,
        scanCount,
        confidence,
        tempBand: `${lowBand}–${lowBand + 60}°C`,
        label: 'Thermal Anomaly Echo',
      });
    }
  });

  (parcel.minerals ?? []).forEach((mineral, idx) => {
    const dx = Math.abs(mineral.position.x - clampedX);
    if (dx <= radiusX && passesDetectionRoll(dx)) {
      const { scanCount, confidence, jitterScale, radiusScale } = computeEchoScanConfidence(
        mineral.id,
        priorPingCounts,
      );
      const targetRng = seededRandom((hashTargetId(mineral.id) ^ 0x3b8d9a21) >>> 0);
      const dirX = targetRng() >= 0.5 ? 1 : -1;
      const dirY = targetRng() >= 0.5 ? 1 : -1;
      const jitterX = dirX * randomBetween(targetRng, 1.4, 3.0) * jitterScale;
      const jitterY = dirY * randomBetween(targetRng, 1.4, 3.0) * jitterScale;
      const approxX = Math.round(Math.max(4, Math.min(96, mineral.position.x + jitterX)) * 10) / 10;
      const approxY = Math.round(Math.max(22, Math.min(92, mineral.position.y + jitterY)) * 10) / 10;
      const strength = Math.round(Math.max(0.25, Math.min(1, 1 - dx / (radiusX + 4))) * 100) / 100;
      pings.push({
        id: `echo-mineral-${Math.round(clampedX)}-${idx + 1}`,
        targetId: mineral.id,
        kind: 'mineral',
        approxX,
        approxY,
        radius: Math.round(9 * radiusScale * 10) / 10,
        strength,
        scanCount,
        confidence,
        label: mineral.type === 'diamond' ? 'Diamond Vein Resonance' : 'Mineral Vein Resonance',
      });
    }
  });

  (parcel.faults ?? []).forEach((fault, idx) => {
    const minX = Math.min(fault.start.x, fault.end.x);
    const maxX = Math.max(fault.start.x, fault.end.x);
    const dx =
      clampedX >= minX && clampedX <= maxX
        ? 0
        : Math.min(Math.abs(clampedX - minX), Math.abs(clampedX - maxX));
    if (dx <= radiusX && passesDetectionRoll(dx)) {
      const { scanCount, confidence, jitterScale, radiusScale } = computeEchoScanConfidence(
        fault.id,
        priorPingCounts,
      );
      const midX = (fault.start.x + fault.end.x) / 2;
      const midY = (fault.start.y + fault.end.y) / 2;
      const targetRng = seededRandom((hashTargetId(fault.id) ^ 0x7c4e2b19) >>> 0);
      const dirX = targetRng() >= 0.5 ? 1 : -1;
      const dirY = targetRng() >= 0.5 ? 1 : -1;
      const jitterX = dirX * randomBetween(targetRng, 1.2, 2.8) * jitterScale;
      const jitterY = dirY * randomBetween(targetRng, 1.2, 2.8) * jitterScale;
      const approxX = Math.round(Math.max(4, Math.min(96, midX + jitterX)) * 10) / 10;
      const approxY = Math.round(Math.max(22, Math.min(92, midY + jitterY)) * 10) / 10;
      const strength = Math.round(Math.max(0.3, Math.min(1, 1 - dx / (radiusX + 4))) * 100) / 100;
      pings.push({
        id: `echo-fault-${Math.round(clampedX)}-${idx + 1}`,
        targetId: fault.id,
        kind: 'fault',
        approxX,
        approxY,
        radius: Math.round(10 * radiusScale * 10) / 10,
        strength,
        scanCount,
        confidence,
        label: fault.severity === 'critical' ? 'Severe Shear Fault Echo' : 'Fault Seam Echo',
      });
    }
  });

  return {
    id: `echo-scan-${parcel.id}-${Math.round(clampedX)}-${timestamp}`,
    parcelId: parcel.id,
    scanX: Math.round(clampedX * 10) / 10,
    radiusX,
    cost,
    timestamp,
    pings,
  };
}

/** Return the DrillSpeedTier descriptor for a 1-based drill speed level. */
export function getDrillSpeedTier(level: number): DrillSpeedTier {
  const clamped = Math.max(
    1,
    Math.min(DRILL_UPGRADE_TIERS.length, Math.floor(Number.isFinite(level) ? level : 1)),
  );
  return DRILL_UPGRADE_TIERS[clamped - 1];
}

/**
 * Compute progressive drilling execution time (seconds) based on segment lengths,
 * crossed rock layer hardness, and active drill bit speed tier.
 */
export function calculateDrillDurationSeconds(
  points: Point[],
  parcel: Parcel,
  drillSpeedLevel = 1,
): number {
  if (!Array.isArray(points) || points.length < 2) return 0;

  let hardnessWeightedDistance = 0;
  for (let i = 1; i < points.length; i++) {
    const segLen = segmentDistance(points[i - 1], points[i]);
    if (segLen <= 0) continue;
    const overlaps = getSegmentLayerOverlaps(parcel, points[i - 1], points[i]);
    if (overlaps.length === 0) {
      hardnessWeightedDistance += segLen;
    } else {
      let covered = 0;
      for (const { layer, length } of overlaps) {
        const hardness = layer.hardness ?? GEOLOGY_HARDNESS[layer.type] ?? 1;
        hardnessWeightedDistance += length * hardness;
        covered += length;
      }
      if (segLen > covered + 1e-6) {
        hardnessWeightedDistance += segLen - covered;
      }
    }
  }

  const tier = getDrillSpeedTier(drillSpeedLevel);
  const effectiveSpeed = BASE_DRILL_SPEED_UNITS_PER_SEC * tier.speedMultiplier;
  return Math.round((hardnessWeightedDistance / Math.max(0.1, effectiveSpeed)) * 100) / 100;
}

/**
 * Interpolate drill head position, heading angle, depth, current geological layer,
 * and completed polyline vertices at normalized progress [0..1].
 */
export function getDrillHeadStateAtProgress(
  points: Point[],
  parcel: Parcel,
  progress01: number,
): DrillHeadState {
  const p = Math.max(0, Math.min(1, Number.isFinite(progress01) ? progress01 : 0));

  const layerNameAtY = (y: number): string => {
    const found = parcel.layers.find((layer) => y >= layer.top && y <= layer.bottom);
    return found?.name ?? found?.type ?? 'Surface Overburden';
  };

  if (!Array.isArray(points) || points.length === 0) {
    const start = { ...SIMULATION_DEFAULTS.wellHeadStartPoint };
    return {
      position: start,
      angleDeg: 90,
      depthMeters: depthInMeters(start.y),
      currentLayerName: layerNameAtY(start.y),
      completedPoints: [start],
      progress01: p,
    };
  }

  if (points.length === 1) {
    const pt = { x: points[0].x, y: points[0].y };
    return {
      position: pt,
      angleDeg: 90,
      depthMeters: depthInMeters(pt.y),
      currentLayerName: layerNameAtY(pt.y),
      completedPoints: [pt],
      progress01: p,
    };
  }

  const segmentLengths: number[] = [];
  let totalLength = 0;
  for (let i = 1; i < points.length; i++) {
    const len = segmentDistance(points[i - 1], points[i]);
    segmentLengths.push(len);
    totalLength += len;
  }

  if (totalLength <= 1e-9) {
    const pt = { x: points[0].x, y: points[0].y };
    return {
      position: pt,
      angleDeg: 90,
      depthMeters: depthInMeters(pt.y),
      currentLayerName: layerNameAtY(pt.y),
      completedPoints: [pt],
      progress01: p,
    };
  }

  const targetDist = totalLength * p;
  let accumulated = 0;
  const completedPoints: Point[] = [{ x: points[0].x, y: points[0].y }];

  for (let i = 0; i < segmentLengths.length; i++) {
    const segLen = segmentLengths[i];
    const start = points[i];
    const end = points[i + 1];

    if (accumulated + segLen >= targetDist - 1e-9 || i === segmentLengths.length - 1) {
      const localDist = Math.max(0, Math.min(segLen, targetDist - accumulated));
      const t = segLen > 1e-9 ? localDist / segLen : 1;
      const position: Point = {
        x: Math.round((start.x + (end.x - start.x) * t) * 100) / 100,
        y: Math.round((start.y + (end.y - start.y) * t) * 100) / 100,
      };
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const angleDeg =
        Math.hypot(dx, dy) > 1e-9
          ? Math.round(((Math.atan2(dy, dx) * 180) / Math.PI) * 10) / 10
          : 90;

      const lastCompleted = completedPoints[completedPoints.length - 1];
      if (!lastCompleted || segmentDistance(lastCompleted, position) > 1e-6) {
        completedPoints.push(position);
      }

      return {
        position,
        angleDeg,
        depthMeters: depthInMeters(position.y),
        currentLayerName: layerNameAtY(position.y),
        completedPoints,
        progress01: p,
      };
    }

    accumulated += segLen;
    completedPoints.push({ x: end.x, y: end.y });
  }

  const last = points[points.length - 1];
  return {
    position: { x: last.x, y: last.y },
    angleDeg: 90,
    depthMeters: depthInMeters(last.y),
    currentLayerName: layerNameAtY(last.y),
    completedPoints: points.map((pt) => ({ x: pt.x, y: pt.y })),
    progress01: p,
  };
}

function isBlockingFault(fault: FaultObstacle): boolean {
  return (
    fault.blocksDrilling ||
    fault.severity === 'critical' ||
    (fault.severity as string) === 'severe'
  );
}

function analyzePathTurns(
  path: Point[],
  minTurnAngleDeg: number,
): {
  turnCount: number;
  violations: Array<{ vertexIndex: number; interiorAngleDeg: number }>;
} {
  let turnCount = 0;
  const violations: Array<{ vertexIndex: number; interiorAngleDeg: number }> = [];

  for (let i = 1; i < path.length - 1; i++) {
    const dx1 = path[i].x - path[i - 1].x;
    const dy1 = path[i].y - path[i - 1].y;
    const dx2 = path[i + 1].x - path[i].x;
    const dy2 = path[i + 1].y - path[i].y;

    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    if (len1 < 1e-9 || len2 < 1e-9) continue;

    const dot = Math.max(-1, Math.min(1, (dx1 * dx2 + dy1 * dy2) / (len1 * len2)));
    const deflectionDeg = (Math.acos(dot) * 180) / Math.PI;
    const interiorAngleDeg = 180 - deflectionDeg;

    if (deflectionDeg > TURN_BEND_THRESHOLD_DEG) {
      turnCount++;
    }
    if (interiorAngleDeg < minTurnAngleDeg - 1e-6) {
      violations.push({ vertexIndex: i, interiorAngleDeg });
    }
  }

  return { turnCount, violations };
}

function orientation(p: Point, q: Point, r: Point): number {
  const val = (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);
  if (Math.abs(val) < 1e-9) return 0;
  return val > 0 ? 1 : 2;
}

function pointOnSegment(pt: Point, a: Point, b: Point): boolean {
  return (
    pt.x <= Math.max(a.x, b.x) + 1e-9 &&
    pt.x >= Math.min(a.x, b.x) - 1e-9 &&
    pt.y <= Math.max(a.y, b.y) + 1e-9 &&
    pt.y >= Math.min(a.y, b.y) - 1e-9
  );
}
