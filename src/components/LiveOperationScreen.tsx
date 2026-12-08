import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n/I18nContext';
import {
  DEPOT_UPGRADE_TIERS,
  DEPTH_MARKERS,
  DRILL_UPGRADE_TIERS,
  LAVA_RISE_DURATION_SECONDS,
  MAX_DRILL_DEPTH_METERS,
  ORBITAL_LOAN_DEFAULTS,
  ROVER_FLEET_COSTS,
  ROVER_UPGRADE_TIERS,
  SIMULATION_DEFAULTS,
  ZEPHYR_7_CONFIG,
  type PlanetInfo,
} from '../simulation/constants';
import {
  DEFAULT_BRANCH_SNAP_TOLERANCE,
  DEFAULT_MIN_TOTAL_LENGTH,
  MIN_REAM_SPAN_FRACTION,
  WIDE_PIPE_MAX_FLOW_MULTIPLIER,
  addWaypoint,
  advanceWellDrilling,
  advanceWellLavaFill,
  clearWaypoints,
  computeWellWideFlowMultiplier,
  createLiveWellOrder,
  depthFromMeters,
  estimateDrillCost,
  estimateReamSpan,
  findBranchSnapTarget,
  findPipeConnectionTarget,
  findReamTargetOnWells,
  getConnectedWellComponents,
  getDrillHeadStateAtProgress,
  getDrillSpeedTier,
  getFullWellPathWithParent,
  getLavaFillPolylinePoints,
  getMineralDiamondBonus,
  isPipeWithinLavaBubble,
  propagateConnectedPipeNetwork,
  resolveDrillingPath,
  segmentDistance,
  slicePolylineByFraction,
  snapDrillPoint,
  startWellReamJob,
  undoWaypoint,
  validateDrillingPath,
  type BranchSnapResult,
  type DrillingOptions,
} from '../simulation/drilling';
import { generateCaldera7Parcels } from '../simulation/generation';
import { selectTargetMarketSide } from '../simulation/market';
import type {
  CommanderId,
  DispatchPolicy,
  EchoPing,
  EchoScanRecord,
  GeologyLayer,
  MarketExchangeHub,
  MarketExchangeSide,
  Parcel,
  PermanentTechUpgrades,
  PlanetConfig,
  PlantChainState,
  PlantTelemetry,
  Point,
  RoverScanResult,
  ScanCarEntity,
  SurveyScanRecord,
  TransportRoverDuty,
  TransportRoverEntity,
  WellRecord,
  WellheadExitState,
} from '../simulation/types';
import {
  FLOOD_CLEANUP_COST_PER_SECOND,
  createInitialPlantChainState,
  getDepotUpgradeTier,
  getRoverUpgradeTier,
} from '../simulation/update';

export interface LiveOperationScreenProps {
  cash: number;
  parcel?: Parcel;
  planet?: PlanetInfo | PlanetConfig;
  plant?: PlantChainState;
  telemetry?: PlantTelemetry;
  wells?: WellRecord[];
  discoveredReservoirIds?: string[];
  echoScans?: EchoScanRecord[];
  surveyScans?: SurveyScanRecord[];
  roverScans?: RoverScanResult[];
  drillSpeedLevel?: number;
  drillUpgradeLevel?: number;
  snapEnabled?: boolean;
  isPaused: boolean;
  speed: 1 | 2 | 3;
  initialPath?: Point[];
  permanentUpgrades?: PermanentTechUpgrades;
  selectedCommanderId?: CommanderId;
  debtPrincipal?: number;
  loanLimit?: number;
  loanInterestRate?: number;
  isShiftRevealActive?: boolean;
  showTutorial?: boolean;

  onDispatchScanCar?: (targetX: number) => void;
  onToggleSnap?: () => void;
  onStartDrilling?: (path: Point[]) => void;
  onStartReam?: (wellId: string, start01: number, end01: number) => void;
  onRelocateDrillRig?: (targetX: number) => void;
  onUpgradeDrillSpeed?: () => void;
  onSetDispatchPolicy?: (policy: DispatchPolicy) => void;
  onSetMarketVehicleAllocation?: (side: MarketExchangeSide, count: number) => void;
  onBuyRover?: () => void;
  onUpgradeRover?: () => void;
  onUpgradeDepot?: () => void;
  onAddTestCredits?: () => void;
  onRequestLoan?: (amount: number) => void;
  onDismissReveal?: () => void;
  onDismissTutorial?: () => void;
  onTogglePause: () => void;
  onSetSpeed: (speed: 1 | 2 | 3) => void;
  onFinishRound: () => void;
}

const SURFACE_Y = SIMULATION_DEFAULTS.wellHeadStartPoint.y;
const VB_X = 0;
const VB_Y = 0;
const DEFAULT_VB_W = 180;
const VB_H = 94;

const PARCEL_MARGIN_X = 15;
const WEST_EXCHANGE_WORLD_X = 7.5;
const WORLD_SURFACE_Y = SURFACE_Y;
const WORLD_BOTTOM_Y = 92;
const SIM_SUBSURFACE_SPAN = 100 - SURFACE_Y;
const WORLD_SUBSURFACE_SPAN = WORLD_BOTTOM_Y - WORLD_SURFACE_Y;

export function simXToWorldX(simX: number, vbWidth = DEFAULT_VB_W): number {
  const span = Math.max(20, vbWidth - PARCEL_MARGIN_X * 2);
  return PARCEL_MARGIN_X + (simX / 100) * span;
}

export function worldXToSimX(worldX: number, vbWidth = DEFAULT_VB_W): number {
  const span = Math.max(20, vbWidth - PARCEL_MARGIN_X * 2);
  return ((worldX - PARCEL_MARGIN_X) / span) * 100;
}

export function simYToWorldY(simY: number): number {
  if (simY <= SURFACE_Y) return simY;
  return WORLD_SURFACE_Y + ((simY - SURFACE_Y) / SIM_SUBSURFACE_SPAN) * WORLD_SUBSURFACE_SPAN;
}

export function worldYToSimY(worldY: number): number {
  if (worldY <= WORLD_SURFACE_Y) return worldY;
  return SURFACE_Y + ((worldY - WORLD_SURFACE_Y) / WORLD_SUBSURFACE_SPAN) * SIM_SUBSURFACE_SPAN;
}

function simPointToWorld(pt: Point, vbWidth = DEFAULT_VB_W): Point {
  return {
    x: simXToWorldX(pt.x, vbWidth),
    y: simYToWorldY(pt.y),
  };
}

function roverSimXToWorldX(
  simX: number,
  vbWidth = DEFAULT_VB_W,
  westSimX = 6,
  eastSimX = 94,
): number {
  const eastExchangeWorldX = vbWidth - WEST_EXCHANGE_WORLD_X;
  if (simX <= westSimX) return WEST_EXCHANGE_WORLD_X;
  if (simX >= eastSimX) return eastExchangeWorldX;
  const leftJoin = 15;
  const rightJoin = 85;
  if (simX < leftJoin) {
    const t = (simX - westSimX) / Math.max(0.1, leftJoin - westSimX);
    return (
      WEST_EXCHANGE_WORLD_X +
      t * (simXToWorldX(leftJoin, vbWidth) - WEST_EXCHANGE_WORLD_X)
    );
  }
  if (simX > rightJoin) {
    const t = (simX - rightJoin) / Math.max(0.1, eastSimX - rightJoin);
    return (
      simXToWorldX(rightJoin, vbWidth) +
      t * (eastExchangeWorldX - simXToWorldX(rightJoin, vbWidth))
    );
  }
  return simXToWorldX(simX, vbWidth);
}

const SURFACE_PADS = [
  { id: 'pad-west', label: 'West Pad', x: 24 },
  { id: 'pad-center', label: 'Center Pad', x: 50 },
  { id: 'pad-east', label: 'East Pad', x: 76 },
] as const;

const DEFAULT_LAYER_COLORS: Record<string, string> = {
  ashstone: '#5c4938',
  fracture: '#3d3342',
  obsidian: '#221c2b',
  basalt: '#2f3542',
  crystal: '#4b3f72',
  granite: '#27303f',
  sandstone: '#7c5d3f',
  shale: '#3e4a59',
  permafrost: '#3b5875',
  insulating: '#2d3748',
};

const TIER_ACCENT_COLORS: Record<number, string> = {
  1: '#94a3b8',
  2: '#38bdf8',
  3: '#f97316',
  4: '#c084fc',
};

interface DragState {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  isDragging: boolean;
  startedAsBranch: boolean;
}

interface ReamDraftState {
  wellId: string;
  startPoint: Point;
  start01: number;
  endPoint: Point | null;
  end01: number | null;
}

interface CashPopup {
  id: string;
  side: MarketExchangeSide;
  label: string;
}

interface FloodPenaltyPopup {
  id: string;
  x: number;
  label: string;
}

interface DiamondPopup {
  id: string;
  x: number;
  y: number;
  label: string;
}

interface StageToast {
  id: string;
  tone: 'positive' | 'warning' | 'danger' | 'scan';
  text: string;
}

function formatMMSS(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function clampPlotPoint(pt: Point): Point {
  const maxY = Math.min(99, depthFromMeters(MAX_DRILL_DEPTH_METERS));
  return {
    x: Math.round(Math.max(4, Math.min(96, pt.x)) * 10) / 10,
    y: Math.round(Math.max(SURFACE_Y, Math.min(maxY, pt.y)) * 10) / 10,
  };
}

function clientToSvgWorldPoint(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  vbWidth = DEFAULT_VB_W,
): Point {
  const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
  if (ctm && typeof svg.createSVGPoint === 'function') {
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const transformed = pt.matrixTransform(ctm.inverse());
    return { x: transformed.x, y: transformed.y };
  }
  const rect = svg.getBoundingClientRect();
  const width = rect.width || vbWidth;
  const height = rect.height || VB_H;
  const scale = Math.min(width / vbWidth, height / VB_H);
  const renderedW = vbWidth * scale;
  const renderedH = VB_H * scale;
  const offsetX = rect.left + (width - renderedW) / 2;
  const offsetY = rect.top + (height - renderedH) / 2;
  return {
    x: ((clientX - offsetX) / (renderedW || 1)) * vbWidth + VB_X,
    y: ((clientY - offsetY) / (renderedH || 1)) * VB_H + VB_Y,
  };
}

function clientToSimPoint(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  vbWidth = DEFAULT_VB_W,
): Point {
  const world = clientToSvgWorldPoint(svg, clientX, clientY, vbWidth);
  return {
    x: worldXToSimX(world.x, vbWidth),
    y: worldYToSimY(world.y),
  };
}

function layerFillColor(layer: GeologyLayer): string {
  return layer.color ?? DEFAULT_LAYER_COLORS[layer.type] ?? '#28384e';
}

function trendArrow(trend: MarketExchangeHub['priceTrend']): string {
  if (trend === 'rising') return '↗';
  if (trend === 'falling') return '↘';
  return '→';
}

function trendColor(trend: MarketExchangeHub['priceTrend']): string {
  if (trend === 'rising') return '#4ade80';
  if (trend === 'falling') return '#f97316';
  return '#94a3b8';
}

function dutyBadgeColor(duty: TransportRoverDuty | undefined): string {
  if (duty === 'west') return '#38bdf8';
  if (duty === 'east') return '#f59e0b';
  return '#34d399';
}

export function LiveOperationScreen({
  cash,
  parcel,
  planet,
  plant,
  telemetry,
  wells,
  discoveredReservoirIds = [],
  echoScans = [],
  surveyScans = [],
  roverScans = [],
  drillSpeedLevel,
  drillUpgradeLevel = 0,
  snapEnabled,
  isPaused,
  speed,
  initialPath,
  permanentUpgrades,
  selectedCommanderId = 'solis',
  debtPrincipal = 0,
  loanLimit = ORBITAL_LOAN_DEFAULTS.maxLimit,
  loanInterestRate = ORBITAL_LOAN_DEFAULTS.interestRate,
  isShiftRevealActive = false,
  showTutorial = false,
  onDispatchScanCar,
  onToggleSnap,
  onStartDrilling,
  onStartReam,
  onRelocateDrillRig,
  onUpgradeDrillSpeed,
  onSetDispatchPolicy,
  onSetMarketVehicleAllocation,
  onBuyRover,
  onUpgradeRover,
  onUpgradeDepot,
  onAddTestCredits,
  onRequestLoan,
  onDismissReveal,
  onDismissTutorial,
  onTogglePause,
  onSetSpeed,
  onFinishRound,
}: LiveOperationScreenProps) {
  const { lang } = useI18n();
  const isDe = lang === 'de';
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [vbWidth, setVbWidth] = useState<number>(DEFAULT_VB_W);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;

    const updateWidth = (width: number, height: number) => {
      if (width > 0 && height > 0) {
        const nextWidth = Math.max(
          110,
          Math.round((VB_H * width) / Math.max(1, height)),
        );
        setVbWidth((prev) => (prev === nextWidth ? prev : nextWidth));
      }
    };

    const rect = stage.getBoundingClientRect();
    updateWidth(rect.width, rect.height);

    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        updateWidth(entry.contentRect.width, entry.contentRect.height);
      }
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const worldParcelLeft = PARCEL_MARGIN_X;
  const worldParcelRight = vbWidth - PARCEL_MARGIN_X;
  const worldParcelWidth = Math.max(20, worldParcelRight - worldParcelLeft);
  const eastExchangeWorldX = vbWidth - WEST_EXCHANGE_WORLD_X;

  const [localBonusCredits, setLocalBonusCredits] = useState(0);
  const [localLoanAmount, setLocalLoanAmount] = useState(0);
  const [localSpentCredits, setLocalSpentCredits] = useState(0);
  const effectiveCash = Math.max(
    0,
    (onAddTestCredits ? cash : cash + localBonusCredits + localLoanAmount) -
      (onStartReam ? 0 : localSpentCredits),
  );
  const fallbackParcel = useMemo(() => generateCaldera7Parcels(42)[0], []);
  const activeParcel = parcel ?? fallbackParcel;

  const fallbackPlant = useMemo(() => createInitialPlantChainState(), []);
  const activePlant = plant ?? fallbackPlant;

  const palette = useMemo(() => {
    if (planet && 'palette' in planet && planet.palette) {
      return planet.palette;
    }
    return ZEPHYR_7_CONFIG.palette;
  }, [planet]);

  const [localSnap, setLocalSnap] = useState(false);
  const effectiveSnap = snapEnabled ?? localSnap;
  const handleToggleSnap = () => {
    if (onToggleSnap) {
      onToggleSnap();
    } else {
      setLocalSnap((prev) => !prev);
    }
  };

  const [localWells, setLocalWells] = useState<WellRecord[]>([]);
  const allWells = wells ?? localWells;
  const isWellsControlled = wells !== undefined || Boolean(onStartDrilling);

  const [localDrillLevel, setLocalDrillLevel] = useState(1);
  const effectiveDrillLevel = drillSpeedLevel ?? localDrillLevel;

  const [localMarketAllocations, setLocalMarketAllocations] = useState<{
    west: number;
    east: number;
  }>(() => ({
    west: activePlant.marketAllocations?.west ?? 0,
    east: activePlant.marketAllocations?.east ?? 0,
  }));

  const isAllocationControlled = Boolean(onSetMarketVehicleAllocation);
  const totalVehicles = Math.max(0, activePlant.rovers.length);

  const rawWestAllocation = isAllocationControlled
    ? activePlant.marketAllocations?.west ?? 0
    : localMarketAllocations.west;
  const rawEastAllocation = isAllocationControlled
    ? activePlant.marketAllocations?.east ?? 0
    : localMarketAllocations.east;

  const westAllocation = Math.max(0, Math.min(totalVehicles, Math.floor(rawWestAllocation)));
  const eastAllocation = Math.max(
    0,
    Math.min(totalVehicles - westAllocation, Math.floor(rawEastAllocation)),
  );
  const depotFallbackCount = Math.max(0, totalVehicles - westAllocation - eastAllocation);

  const handleSetMarketAllocation = (side: MarketExchangeSide, nextRawCount: number) => {
    const clamped = Math.max(0, Math.min(totalVehicles, Math.round(nextRawCount)));
    if (onSetMarketVehicleAllocation) {
      onSetMarketVehicleAllocation(side, clamped);
      return;
    }
    setLocalMarketAllocations((prev) => {
      const currentOther = side === 'west' ? prev.east : prev.west;
      const adjustedOther = Math.min(currentOther, Math.max(0, totalVehicles - clamped));
      return side === 'west'
        ? { west: clamped, east: adjustedOther }
        : { west: adjustedOther, east: clamped };
    });
  };

  const handleStepMarketAllocation = (side: MarketExchangeSide, delta: number) => {
    const current = side === 'west' ? westAllocation : eastAllocation;
    handleSetMarketAllocation(side, current + delta);
  };

  const handleWheelAllocation = (side: MarketExchangeSide, deltaY: number) => {
    if (deltaY === 0) return;
    handleStepMarketAllocation(side, deltaY < 0 ? 1 : -1);
  };

  const lastSurfaceWellX = useMemo(() => {
    const surfaceWells = allWells.filter((w) => !w.parentWellId && w.path.length > 0);
    return surfaceWells.length > 0 ? surfaceWells[surfaceWells.length - 1].path[0].x : undefined;
  }, [allWells]);

  const [localRigX, setLocalRigX] = useState<number>(() => {
    if (initialPath && initialPath[0] && initialPath[0].y <= SURFACE_Y + 2) {
      return initialPath[0].x;
    }
    return activePlant.rigX ?? lastSurfaceWellX ?? SIMULATION_DEFAULTS.wellHeadStartPoint.x;
  });

  const lockedRigX = onRelocateDrillRig
    ? activePlant.rigX ?? lastSurfaceWellX ?? SIMULATION_DEFAULTS.wellHeadStartPoint.x
    : localRigX;

  const defaultStart = useMemo<Point[]>(() => {
    if (initialPath && initialPath.length > 0) {
      return initialPath.map((pt, i) =>
        i === 0 ? { x: lockedRigX, y: Math.max(SURFACE_Y, pt.y) } : pt,
      );
    }
    return [{ x: lockedRigX, y: SURFACE_Y }];
  }, [initialPath, lockedRigX]);

  const [pathPoints, setPathPoints] = useState<Point[]>(defaultStart);
  const [hoverPoint, setHoverPoint] = useState<Point | null>(null);
  const [rawHoverPoint, setRawHoverPoint] = useState<Point | null>(null);
  const [scanTargetMode, setScanTargetMode] = useState(false);
  const [moveRigMode, setMoveRigMode] = useState(false);
  const [reamMode, setReamMode] = useState(false);
  const [reamDraft, setReamDraft] = useState<ReamDraftState | null>(null);
  const [loanModalOpen, setLoanModalOpen] = useState(false);
  const [localTutorialDismissed, setLocalTutorialDismissed] = useState(false);
  const [stageToast, setStageToast] = useState<StageToast | null>(null);

  useEffect(() => {
    setPathPoints((prev) => {
      if (prev.length === 0) return [{ x: lockedRigX, y: SURFACE_Y }];
      if (prev[0].y > SURFACE_Y + 2) return prev;
      if (Math.abs(prev[0].x - lockedRigX) < 0.05) return prev;
      return [{ x: lockedRigX, y: SURFACE_Y }, ...prev.slice(1)];
    });
  }, [lockedRigX]);
  const [cashPopups, setCashPopups] = useState<CashPopup[]>([]);
  const [penaltyPopups, setPenaltyPopups] = useState<FloodPenaltyPopup[]>([]);
  const [diamondPopups, setDiamondPopups] = useState<DiamondPopup[]>([]);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const prevTripsRef = useRef<Record<string, { trips: number; revenue: number }>>({});
  const prevFloodPenaltyRef = useRef<number>(activePlant.floodPenaltyTotal ?? 0);
  const prevWellStatusRef = useRef<Record<string, string>>({});
  const prevClaimedDiamondIdsRef = useRef<Set<string>>(
    new Set(
      (activeParcel.minerals ?? [])
        .filter((m) => m.claimedByWellId)
        .map((m) => m.id),
    ),
  );

  // Smooth 60fps visual progress interpolation for drilling wells, reaming spans & rising lava between simulation ticks
  const smoothDrillRef = useRef<Record<string, { progress: number; updatedAt: number }>>({});
  const [visualProgressMap, setVisualProgressMap] = useState<Record<string, number>>({});
  const smoothReamRef = useRef<Record<string, { progress: number; updatedAt: number }>>({});
  const [visualReamMap, setVisualReamMap] = useState<Record<string, number>>({});
  const smoothLavaRef = useRef<Record<string, { progress: number; updatedAt: number }>>({});
  const [visualLavaMap, setVisualLavaMap] = useState<Record<string, number>>({});

  const drillingWells = useMemo(
    () => allWells.filter((w) => w.status === 'drilling'),
    [allWells],
  );

  const reamingWells = useMemo(
    () => allWells.filter((w) => w.status !== 'drilling' && Boolean(w.activeReam)),
    [allWells],
  );

  const lavaRisingWells = useMemo(
    () =>
      allWells.filter(
        (w) => w.status === 'active' && (w.lavaFillProgress01 ?? 1) < 1,
      ),
    [allWells],
  );

  useEffect(() => {
    const now = performance.now();
    for (const well of drillingWells) {
      const simProgress = well.drillProgress01 ?? 0;
      const prev = smoothDrillRef.current[well.id];
      if (!prev || Math.abs(simProgress - prev.progress) > 1e-4) {
        smoothDrillRef.current[well.id] = { progress: simProgress, updatedAt: now };
      }
    }
  }, [drillingWells]);

  useEffect(() => {
    const now = performance.now();
    for (const well of reamingWells) {
      const simProgress = well.activeReam?.progress01 ?? 0;
      const prev = smoothReamRef.current[well.id];
      if (!prev || Math.abs(simProgress - prev.progress) > 1e-4) {
        smoothReamRef.current[well.id] = { progress: simProgress, updatedAt: now };
      }
    }
  }, [reamingWells]);

  useEffect(() => {
    const now = performance.now();
    for (const well of lavaRisingWells) {
      const simFill = well.lavaFillProgress01 ?? 0;
      const prev = smoothLavaRef.current[well.id];
      if (!prev || Math.abs(simFill - prev.progress) > 1e-4) {
        smoothLavaRef.current[well.id] = { progress: simFill, updatedAt: now };
      }
    }
  }, [lavaRisingWells]);

  useEffect(() => {
    if (
      (drillingWells.length === 0 && reamingWells.length === 0 && lavaRisingWells.length === 0) ||
      isPaused
    ) {
      return undefined;
    }

    let rafId = 0;
    const tickVisual = (now: number) => {
      if (drillingWells.length > 0) {
        const nextDrill: Record<string, number> = {};
        for (const well of drillingWells) {
          const simProgress = well.drillProgress01 ?? 0;
          const entry = smoothDrillRef.current[well.id];
          const duration = Math.max(0.5, well.drillDurationSeconds ?? 4);
          if (!entry) {
            nextDrill[well.id] = simProgress;
          } else {
            const dtSec = Math.max(0, (now - entry.updatedAt) / 1000);
            const maxLead = Math.min(1, entry.progress + (1.05 * speed) / duration);
            nextDrill[well.id] = Math.min(maxLead, entry.progress + (dtSec * speed) / duration);
          }
        }
        setVisualProgressMap(nextDrill);
      }

      if (reamingWells.length > 0) {
        const nextReam: Record<string, number> = {};
        for (const well of reamingWells) {
          const ream = well.activeReam;
          if (!ream) continue;
          const simProgress = ream.progress01 ?? 0;
          const entry = smoothReamRef.current[well.id];
          const duration = Math.max(0.5, ream.durationSeconds ?? 2);
          if (!entry) {
            nextReam[well.id] = simProgress;
          } else {
            const dtSec = Math.max(0, (now - entry.updatedAt) / 1000);
            const maxLead = Math.min(1, entry.progress + (1.05 * speed) / duration);
            nextReam[well.id] = Math.min(maxLead, entry.progress + (dtSec * speed) / duration);
          }
        }
        setVisualReamMap(nextReam);
      }

      if (lavaRisingWells.length > 0) {
        const nextLava: Record<string, number> = {};
        for (const well of lavaRisingWells) {
          const simFill = well.lavaFillProgress01 ?? 0;
          const entry = smoothLavaRef.current[well.id];
          if (!entry) {
            nextLava[well.id] = simFill;
          } else {
            const dtSec = Math.max(0, (now - entry.updatedAt) / 1000);
            const maxLead = Math.min(1, entry.progress + (1.05 * speed) / LAVA_RISE_DURATION_SECONDS);
            nextLava[well.id] = Math.min(
              maxLead,
              entry.progress + (dtSec * speed) / LAVA_RISE_DURATION_SECONDS,
            );
          }
        }
        setVisualLavaMap(nextLava);
      }

      rafId = window.requestAnimationFrame(tickVisual);
    };
    rafId = window.requestAnimationFrame(tickVisual);
    return () => window.cancelAnimationFrame(rafId);
  }, [drillingWells, reamingWells, lavaRisingWells, isPaused, speed]);

  // Local drilling, reaming & lava-rise fallback timer when screen is rendered standalone without App session
  useEffect(() => {
    if (isWellsControlled || isPaused) return undefined;
    const hasLocalWork = localWells.some(
      (w) =>
        w.status === 'drilling' ||
        Boolean(w.activeReam) ||
        (w.status === 'active' && (w.lavaFillProgress01 ?? 1) < 1),
    );
    if (!hasLocalWork) return undefined;

    const timer = window.setInterval(() => {
      const dt = 0.25 * speed;
      setLocalWells((prev) => {
        let completedAny = false;
        const next = prev.map((w) => {
          if (w.status === 'drilling' || w.activeReam) {
            const advanced = advanceWellDrilling(w, activeParcel, dt, effectiveDrillLevel);
            if (w.status === 'drilling' && advanced.status !== 'drilling') {
              completedAny = true;
            }
            return advanced;
          }
          if (w.status === 'active' && (w.lavaFillProgress01 ?? 1) < 1) {
            return advanceWellLavaFill(w, dt, LAVA_RISE_DURATION_SECONDS);
          }
          return w;
        });
        return completedAny ? propagateConnectedPipeNetwork(next) : next;
      });
    }, 250);
    return () => window.clearInterval(timer);
  }, [isWellsControlled, isPaused, localWells, activeParcel, speed, effectiveDrillLevel]);

  // Detect well completion notifications & standalone diamond bonus claims
  useEffect(() => {
    const prevMap = prevWellStatusRef.current;
    for (const well of allWells) {
      const prev = prevMap[well.id];
      if (prev === 'drilling' && well.status !== 'drilling') {
        if (!isWellsControlled && well.status !== 'blocked') {
          const est = estimateDrillCost(activeParcel, well.path, { snapEnabled: false });
          for (const hit of est.mineralHits) {
            const bonus = getMineralDiamondBonus(hit);
            if (bonus > 0 && !prevClaimedDiamondIdsRef.current.has(hit.id)) {
              prevClaimedDiamondIdsRef.current.add(hit.id);
              setLocalBonusCredits((b) => b + bonus);
              setDiamondPopups((curr) => [
                ...curr.slice(-4),
                {
                  id: `diamond-${hit.id}-${Date.now()}`,
                  x: hit.position.x,
                  y: hit.position.y,
                  label: `+€${bonus.toLocaleString()}`,
                },
              ]);
              setStageToast({
                id: `diamond-hit-${hit.id}`,
                tone: 'positive',
                text: isDe
                  ? `💎 ${hit.name} erbohrt! +€${bonus.toLocaleString()} Bonus!`
                  : `💎 ${hit.name} drilled! +€${bonus.toLocaleString()} bonus!`,
              });
            }
          }
        }
        if (well.status === 'active') {
          setStageToast({
            id: `well-done-${well.id}`,
            tone: 'positive',
            text: `${well.name} tapped thermal reservoir (+${well.flowContribution.toFixed(1)} TH/s) — lava rising to surface!`,
          });
        } else if (well.status === 'blocked') {
          setStageToast({
            id: `well-done-${well.id}`,
            tone: 'danger',
            text: `${well.name} blocked by fault — drill or branch around it.`,
          });
        } else {
          setStageToast({
            id: `well-done-${well.id}`,
            tone: 'warning',
            text: `${well.name} finished dry at ${Math.round(well.maxDepth)}m.`,
          });
        }
      }
      prevMap[well.id] = well.status;
    }
  }, [allWells, activeParcel, isWellsControlled]);

  // Detect newly claimed diamond deposits in controlled simulation sessions
  useEffect(() => {
    const newlyClaimed: DiamondPopup[] = [];
    const claimedNames: string[] = [];
    let totalBonus = 0;

    for (const mineral of activeParcel.minerals ?? []) {
      const bonus = getMineralDiamondBonus(mineral);
      if (bonus > 0 && mineral.claimedByWellId && !prevClaimedDiamondIdsRef.current.has(mineral.id)) {
        prevClaimedDiamondIdsRef.current.add(mineral.id);
        totalBonus += bonus;
        claimedNames.push(mineral.name);
        newlyClaimed.push({
          id: `diamond-${mineral.id}-${Date.now()}`,
          x: mineral.position.x,
          y: mineral.position.y,
          label: `+€${bonus.toLocaleString()}`,
        });
      }
    }

    if (newlyClaimed.length > 0) {
      setDiamondPopups((curr) => [...curr.slice(-4), ...newlyClaimed]);
      setStageToast({
        id: `diamond-toast-${Date.now()}`,
        tone: 'positive',
        text: isDe
          ? `💎 ${claimedNames.join(', ')} erbohrt! +€${totalBonus.toLocaleString()} Bonus!`
          : `💎 ${claimedNames.join(', ')} drilled! +€${totalBonus.toLocaleString()} bonus!`,
      });
      const ids = new Set(newlyClaimed.map((p) => p.id));
      const timer = window.setTimeout(() => {
        setDiamondPopups((curr) => curr.filter((p) => !ids.has(p.id)));
      }, 2200);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [activeParcel.minerals]);

  // Detect transport rover arrivals to pop +$ revenue badges over Exchanges
  useEffect(() => {
    const prevMap = prevTripsRef.current;
    const spawned: CashPopup[] = [];

    for (const rover of activePlant.rovers) {
      const prev = prevMap[rover.id];
      if (prev && rover.tripsCompleted > prev.trips) {
        const rawDelta = rover.totalRevenueEarned - prev.revenue;
        if (rawDelta > 0.01) {
          const formatted = rawDelta >= 1 ? Math.round(rawDelta).toString() : rawDelta.toFixed(2);
          spawned.push({
            id: `${rover.id}-${rover.tripsCompleted}-${Date.now()}`,
            side: rover.targetSide,
            label: `+€${formatted}`,
          });
        }
      }
      prevMap[rover.id] = {
        trips: rover.tripsCompleted,
        revenue: rover.totalRevenueEarned,
      };
    }

    if (spawned.length > 0) {
      setCashPopups((curr) => [...curr.slice(-6), ...spawned]);
      const ids = new Set(spawned.map((s) => s.id));
      const timer = window.setTimeout(() => {
        setCashPopups((curr) => curr.filter((p) => !ids.has(p.id)));
      }, 1700);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [activePlant.rovers]);

  const completedWells = useMemo(
    () =>
      allWells.filter(
        (w) =>
          (w.status === 'active' || w.status === 'dry' || w.status === 'depleted') &&
          (w.drillProgress01 === undefined || w.drillProgress01 >= 1),
      ),
    [allWells],
  );

  const drillOptions = useMemo<DrillingOptions>(
    () => ({
      snapEnabled: effectiveSnap,
      snapToLayer: effectiveSnap,
      availableCash: effectiveCash,
      drillSpeedLevel: effectiveDrillLevel,
      drillUpgradeLevel,
      plasmaCutterHead: permanentUpgrades?.plasmaCutterHead,
      stasisAquiferSeal: permanentUpgrades?.stasisAquiferSeal,
      existingWells: allWells,
      parentWells: completedWells,
    }),
    [
      effectiveSnap,
      effectiveCash,
      effectiveDrillLevel,
      drillUpgradeLevel,
      permanentUpgrades?.plasmaCutterHead,
      permanentUpgrades?.stasisAquiferSeal,
      allWells,
      completedWells,
    ],
  );

  const resolvedPath = useMemo(
    () => resolveDrillingPath(activeParcel, pathPoints, drillOptions),
    [activeParcel, pathPoints, drillOptions],
  );

  const estimate = useMemo(
    () =>
      estimateDrillCost(activeParcel, resolvedPath, {
        ...drillOptions,
        snapEnabled: false,
        snapToLayer: false,
        parentWells: undefined,
      }),
    [activeParcel, resolvedPath, drillOptions],
  );

  const validation = useMemo(
    () => validateDrillingPath(pathPoints, activeParcel, drillOptions),
    [pathPoints, activeParcel, drillOptions],
  );

  const isAtSurfaceRigStart =
    pathPoints.length === 0 || (pathPoints.length === 1 && pathPoints[0].y <= SURFACE_Y + 2);

  // Exit ream mode cleanly if no completed wells are available
  useEffect(() => {
    if (completedWells.length === 0 && (reamMode || reamDraft)) {
      setReamMode(false);
      setReamDraft(null);
    }
  }, [completedWells.length, reamMode, reamDraft]);

  const reamTargetWell = useMemo(
    () =>
      reamDraft
        ? completedWells.find((w) => w.id === reamDraft.wellId && !w.activeReam) ?? null
        : null,
    [reamDraft, completedWells],
  );

  const reamEstimate = useMemo(() => {
    if (!reamMode || !reamDraft || !reamTargetWell || reamDraft.end01 === null) {
      return null;
    }
    return estimateReamSpan(activeParcel, reamTargetWell, reamDraft.start01, reamDraft.end01, {
      drillSpeedLevel: effectiveDrillLevel,
      drillUpgradeLevel,
    });
  }, [reamMode, reamDraft, reamTargetWell, activeParcel, effectiveDrillLevel, drillUpgradeLevel]);

  const reamSpanFraction = reamEstimate
    ? Math.abs(reamEstimate.end01 - reamEstimate.start01)
    : 0;
  const isReamSpanTooShort = Boolean(
    reamEstimate && reamSpanFraction < MIN_REAM_SPAN_FRACTION,
  );
  const isReamAlreadyWidened = Boolean(
    reamEstimate && !isReamSpanTooShort && reamEstimate.newSpanCoverage01 < 0.01,
  );
  const isReamUnaffordable = Boolean(reamEstimate && reamEstimate.cost > effectiveCash);
  const canConfirmReam = Boolean(
    reamMode &&
      reamTargetWell &&
      reamEstimate &&
      !isReamSpanTooShort &&
      !isReamAlreadyWidened &&
      !isReamUnaffordable,
  );

  const reamHoverTarget = useMemo(() => {
    if (!reamMode || !rawHoverPoint || reamDraft) return null;
    return findReamTargetOnWells(rawHoverPoint, completedWells, { tolerance: 6 });
  }, [reamMode, rawHoverPoint, reamDraft, completedWells]);

  // Branch snap target while hovering before plotting segment 2 from the surface rig
  const branchHoverTarget: BranchSnapResult | null = useMemo(() => {
    if (!rawHoverPoint || !isAtSurfaceRigStart || scanTargetMode || moveRigMode || reamMode) return null;
    if (rawHoverPoint.y <= SURFACE_Y + 2) return null;
    return findBranchSnapTarget(rawHoverPoint, completedWells, DEFAULT_BRANCH_SNAP_TOLERANCE);
  }, [rawHoverPoint, isAtSurfaceRigStart, scanTargetMode, moveRigMode, reamMode, completedWells]);

  // Pipe-to-pipe connection snap target while plotting from an existing start/branch point
  const connectHoverTarget: BranchSnapResult | null = useMemo(() => {
    if (
      scanTargetMode ||
      moveRigMode ||
      reamMode ||
      !rawHoverPoint ||
      rawHoverPoint.y <= SURFACE_Y + 2 ||
      pathPoints.length < 1 ||
      branchHoverTarget
    ) {
      return null;
    }
    return findPipeConnectionTarget(rawHoverPoint, completedWells, {
      tolerance: DEFAULT_BRANCH_SNAP_TOLERANCE,
      excludePoint: pathPoints[0],
      minDistanceFromExclude: DEFAULT_MIN_TOTAL_LENGTH,
      preferDifferentFromWellId: validation.parentWellId,
    });
  }, [
    scanTargetMode,
    moveRigMode,
    reamMode,
    rawHoverPoint,
    pathPoints,
    branchHoverTarget,
    completedWells,
    validation.parentWellId,
  ]);

  const connectedSubmergedWellIds = useMemo(() => {
    const submergedIds = new Set<string>();
    const components = getConnectedWellComponents(allWells);
    for (const component of components) {
      const hasMatchedReservoirs = component.some((w) =>
        (w.tappedReservoirIds ?? []).some((id) =>
          activeParcel.reservoirs.some((res) => res.id === id),
        ),
      );
      const componentSubmerged = component.some((w) => {
        if (w.status !== 'active') return false;
        const matchedReservoirs = (w.tappedReservoirIds ?? [])
          .map((id) => activeParcel.reservoirs.find((res) => res.id === id))
          .filter((res): res is NonNullable<typeof res> => Boolean(res));
        if (matchedReservoirs.length > 0) {
          return matchedReservoirs.some((res) => isPipeWithinLavaBubble(w.path, res));
        }
        return !hasMatchedReservoirs;
      });
      if (componentSubmerged) {
        for (const w of component) {
          submergedIds.add(w.id);
        }
      }
    }
    return submergedIds;
  }, [allWells, activeParcel.reservoirs]);

  const isBranchedStart = useMemo(() => {
    if (pathPoints.length === 0) return false;
    return (
      pathPoints[0].y > SURFACE_Y + 2 ||
      Boolean(validation.parentWellId && validation.branchFromPoint)
    );
  }, [pathPoints, validation.parentWellId, validation.branchFromPoint]);

  // Fog-of-war: ONLY reveal formations intersected by completed wells or explicitly discovered
  const revealedSets = useMemo(() => {
    const reservoirIds = new Set<string>(discoveredReservoirIds);
    const mineralIds = new Set<string>();
    const aquiferIds = new Set<string>();
    const faultIds = new Set<string>();

    for (const well of allWells) {
      if (well.status === 'drilling') continue;
      for (const id of well.tappedReservoirIds) reservoirIds.add(id);
      for (const id of well.intersectedAquifers) aquiferIds.add(id);
      for (const id of well.intersectedFaults) faultIds.add(id);

      const est = estimateDrillCost(activeParcel, well.path, { snapEnabled: false });
      for (const m of est.mineralHits) mineralIds.add(m.id);
    }

    for (const fault of activeParcel.faults ?? []) {
      if (fault.revealed) faultIds.add(fault.id);
    }

    if (isShiftRevealActive) {
      for (const res of activeParcel.reservoirs) reservoirIds.add(res.id);
      for (const m of activeParcel.minerals ?? []) mineralIds.add(m.id);
    }

    return { reservoirIds, mineralIds, aquiferIds, faultIds };
  }, [allWells, activeParcel, discoveredReservoirIds, isShiftRevealActive]);

  const visibleEchoPings = useMemo<EchoPing[]>(() => {
    const byTarget = new Map<string, EchoPing>();
    for (const scan of echoScans) {
      for (const ping of scan.pings) {
        if (ping.targetId) {
          if (ping.kind === 'thermal' && revealedSets.reservoirIds.has(ping.targetId)) continue;
          if (ping.kind === 'mineral' && revealedSets.mineralIds.has(ping.targetId)) continue;
          if (ping.kind === 'fault' && revealedSets.faultIds.has(ping.targetId)) continue;
        }
        const key = ping.targetId ?? ping.id;
        const existing = byTarget.get(key);
        if (!existing) {
          byTarget.set(key, ping);
          continue;
        }
        const existingScanCount = existing.scanCount ?? 1;
        const nextScanCount = ping.scanCount ?? 1;
        const existingConfidence = existing.confidence ?? existing.strength;
        const nextConfidence = ping.confidence ?? ping.strength;
        if (
          nextScanCount > existingScanCount ||
          (nextScanCount === existingScanCount && nextConfidence >= existingConfidence)
        ) {
          byTarget.set(key, ping);
        }
      }
    }
    return Array.from(byTarget.values());
  }, [echoScans, revealedSets]);

  const surfaceClues = useMemo(() => {
    const thermal: Array<{ id: string; x: number }> = [];
    const minerals: Array<{ id: string; x: number }> = [];
    const faults: Array<{ id: string; x: number }> = [];

    for (const scan of surveyScans) {
      for (const h of scan.revealedHotspots) thermal.push({ id: h.id, x: h.position.x });
      for (const m of scan.revealedMinerals) {
        minerals.push({ id: m.id, x: m.surfacePosition?.x ?? m.position.x });
      }
      for (const f of scan.revealedFaultHints) faults.push({ id: f.id, x: f.position.x });
    }
    for (const r of roverScans) {
      for (const h of r.hotspotsFound) thermal.push({ id: h.id, x: h.position.x });
      for (const m of r.mineralsFound) {
        minerals.push({ id: m.id, x: m.surfacePosition?.x ?? m.position.x });
      }
      for (const f of r.faultHintsFound ?? []) faults.push({ id: f.id, x: f.position.x });
    }

    return { thermal, minerals, faults };
  }, [surveyScans, roverScans]);

  const snapBoundaries = useMemo(() => {
    const set = new Set<number>();
    for (const layer of activeParcel.layers) {
      if (layer.top > SURFACE_Y && layer.top < 100) set.add(layer.top);
      if (layer.bottom > SURFACE_Y && layer.bottom < 100) set.add(layer.bottom);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [activeParcel.layers]);

  const depthTicks = useMemo(() => {
    const set = new Set<number>([...DEPTH_MARKERS, 0, 250, MAX_DRILL_DEPTH_METERS]);
    return Array.from(set)
      .filter((m) => m <= MAX_DRILL_DEPTH_METERS)
      .sort((a, b) => a - b);
  }, []);

  const getProcessedPlotPoint = (raw: Point): Point => {
    const clamped = clampPlotPoint(raw);
    if (!effectiveSnap) return clamped;
    return snapDrillPoint(activeParcel, clamped, { snapEnabled: true });
  };

  const dispatchScanAt = (targetX: number) => {
    const clampedX = Math.round(Math.max(4, Math.min(96, targetX)) * 10) / 10;
    setScanTargetMode(false);
    setMoveRigMode(false);
    setReamMode(false);
    setReamDraft(null);
    if (onDispatchScanCar) {
      onDispatchScanCar(clampedX);
    }
    setStageToast({
      id: `scan-sent-${Date.now()}`,
      tone: 'scan',
      text: isDe
        ? `Scan-Auto #${activeScanCars.length + 1} bei X=${Math.round(clampedX)} (€${scanCarCost}) — verschwindet nach 4–6 Scans.`
        : `Scan Car #${activeScanCars.length + 1} deployed near X=${Math.round(clampedX)} (€${scanCarCost}) — disappears after 4–6 sweeps.`,
    });
  };

  const rigRelocateCost =
    selectedCommanderId === 'kel'
      ? Math.round(SIMULATION_DEFAULTS.rigRelocateCost * 0.8)
      : SIMULATION_DEFAULTS.rigRelocateCost;

  const handleRelocateRigAt = (targetX: number) => {
    const clampedX = Math.round(Math.max(12, Math.min(88, targetX)));
    setMoveRigMode(false);
    setReamMode(false);
    setReamDraft(null);
    if (Math.abs(clampedX - lockedRigX) < 1) {
      setStageToast({
        id: `rig-same-${Date.now()}`,
        tone: 'scan',
        text: isDe
          ? `Bohrstartpunkt befindet sich bereits bei X=${Math.round(lockedRigX)}.`
          : `Drill starting point is already at X=${Math.round(lockedRigX)}.`,
      });
      return;
    }
    if (effectiveCash < rigRelocateCost) {
      setStageToast({
        id: `rig-cash-${Date.now()}`,
        tone: 'warning',
        text: isDe
          ? `Nicht genug Guthaben zum Verlegen des Bohrpunkts (€${rigRelocateCost} nötig).`
          : `Insufficient credits to relocate drill starting point (€${rigRelocateCost} required).`,
      });
      return;
    }
    if (onRelocateDrillRig) {
      onRelocateDrillRig(clampedX);
    } else {
      setLocalRigX(clampedX);
    }
    setPathPoints([{ x: clampedX, y: SURFACE_Y }]);
    setStageToast({
      id: `rig-moved-${Date.now()}`,
      tone: 'positive',
      text: isDe
        ? `Bohrstartpunkt auf X=${clampedX} verlegt (-€${rigRelocateCost}).`
        : `Drill starting point moved to X=${clampedX} (-€${rigRelocateCost}).`,
    });
  };

  const findConnectTargetAt = (point: Point): BranchSnapResult | null =>
    point.y > SURFACE_Y + 2
      ? findPipeConnectionTarget(point, completedWells, {
          tolerance: DEFAULT_BRANCH_SNAP_TOLERANCE,
          excludePoint: pathPoints[0],
          minDistanceFromExclude: DEFAULT_MIN_TOTAL_LENGTH,
          preferDifferentFromWellId: validation.parentWellId,
        })
      : null;

  // SVG Pointer Handlers (Drilling + Branching + Pipe Widening + Scan Car Surface Click + Rig Relocation)
  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const raw = clientToSimPoint(svg, e.clientX, e.clientY, vbWidth);

    if (scanTargetMode) {
      dispatchScanAt(raw.x);
      return;
    }

    if (moveRigMode) {
      handleRelocateRigAt(raw.x);
      return;
    }

    try {
      svg.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore in test environments
    }

    if (reamMode) {
      setRawHoverPoint(raw);
      setHoverPoint(getProcessedPlotPoint(raw));

      if (!reamDraft) {
        const hitA = findReamTargetOnWells(raw, completedWells, { tolerance: 6 });
        if (!hitA) {
          setStageToast({
            id: `ream-miss-${Date.now()}`,
            tone: 'scan',
            text: isDe
              ? 'Tippe auf ein fertiges Bohrloch, um Punkt A zum Aufweiten zu setzen.'
              : 'Tap on a completed borehole to lock Point A for widening.',
          });
          return;
        }
        setReamDraft({
          wellId: hitA.well.id,
          startPoint: hitA.point,
          start01: hitA.fraction01,
          endPoint: null,
          end01: null,
        });
        dragRef.current = {
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          isDragging: false,
          startedAsBranch: false,
        };
        return;
      }

      const hitB = findReamTargetOnWells(raw, completedWells, {
        wellId: reamDraft.wellId,
        tolerance: 16,
      });
      if (!hitB) {
        setStageToast({
          id: `ream-same-well-${Date.now()}`,
          tone: 'warning',
          text: isDe
            ? 'Punkt B muss auf demselben Bohrloch liegen (oder „Leeren“ zum Neu-Wählen).'
            : 'Select Point B on the same borehole (or Clear to pick another pipe).',
        });
        return;
      }
      setReamDraft((prev) =>
        prev
          ? {
              ...prev,
              endPoint: hitB.point,
              end01: hitB.fraction01,
            }
          : prev,
      );
      dragRef.current = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        isDragging: false,
        startedAsBranch: false,
      };
      return;
    }

    let startedAsBranch = false;
    if (isAtSurfaceRigStart && raw.y > SURFACE_Y + 2) {
      const branchTarget = findBranchSnapTarget(
        raw,
        completedWells,
        DEFAULT_BRANCH_SNAP_TOLERANCE,
      );
      if (branchTarget) {
        startedAsBranch = true;
        setPathPoints([{ ...branchTarget.branchFromPoint }]);
      }
    }

    dragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      isDragging: false,
      startedAsBranch,
    };

    setRawHoverPoint(raw);
    setHoverPoint(getProcessedPlotPoint(raw));
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;

    const raw = clientToSimPoint(svg, e.clientX, e.clientY, vbWidth);
    const processed = getProcessedPlotPoint(raw);
    setRawHoverPoint(raw);
    setHoverPoint(processed);

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || scanTargetMode || moveRigMode) return;

    const screenDist = Math.hypot(
      e.clientX - drag.startClientX,
      e.clientY - drag.startClientY,
    );
    if (!drag.isDragging && screenDist > 6) {
      drag.isDragging = true;
    }

    if (reamMode) {
      if (drag.isDragging && reamDraft) {
        const proj = findReamTargetOnWells(raw, completedWells, {
          wellId: reamDraft.wellId,
          tolerance: Infinity,
        });
        if (proj) {
          setReamDraft((prev) =>
            prev
              ? {
                  ...prev,
                  endPoint: proj.point,
                  end01: proj.fraction01,
                }
              : prev,
          );
        }
      }
      return;
    }

    if (drag.isDragging) {
      setPathPoints((prev) => {
        if (prev.length >= SIMULATION_DEFAULTS.maxWaypointsPerWell) return prev;
        const last = prev[prev.length - 1];
        if (!last || segmentDistance(last, processed) < 8) return prev;

        if (prev.length >= 2) {
          const prevPrev = prev[prev.length - 2];
          const v1x = last.x - prevPrev.x;
          const v1y = last.y - prevPrev.y;
          const v2x = processed.x - last.x;
          const v2y = processed.y - last.y;
          const len1 = Math.hypot(v1x, v1y);
          const len2 = Math.hypot(v2x, v2y);
          if (len1 > 1e-4 && len2 > 1e-4) {
            const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (len1 * len2)));
            const angleDeg = (Math.acos(dot) * 180) / Math.PI;
            if (angleDeg < 8 && len1 + len2 < 24) {
              return [...prev.slice(0, -1), processed];
            }
          }
        }
        return [...prev, processed];
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;

    const svg = svgRef.current;
    try {
      svg?.releasePointerCapture?.(e.pointerId);
    } catch {
      // Ignore in test environments
    }

    if (!svg || scanTargetMode || moveRigMode) return;

    const raw = clientToSimPoint(svg, e.clientX, e.clientY, vbWidth);
    const processed = getProcessedPlotPoint(raw);

    if (reamMode) {
      if (!reamDraft) return;
      if (drag.isDragging) {
        const proj = findReamTargetOnWells(raw, completedWells, {
          wellId: reamDraft.wellId,
          tolerance: Infinity,
        });
        if (proj) {
          setReamDraft((prev) =>
            prev
              ? {
                  ...prev,
                  endPoint: proj.point,
                  end01: proj.fraction01,
                }
              : prev,
          );
        }
      } else if (reamDraft.endPoint === null) {
        setStageToast({
          id: `ream-point-a-${Date.now()}`,
          tone: 'scan',
          text: isDe
            ? 'Punkt A gesetzt — tippe oder ziehe entlang desselben Rohrs bis Punkt B.'
            : 'Point A locked — tap or drag along the same pipe to set Point B.',
        });
      }
      return;
    }

    if (!drag.isDragging) {
      // Drill starting point is locked to a single surface spot; do not move it for free on surface click
      if (raw.y <= SURFACE_Y + 2 && pathPoints.length <= 1) {
        setStageToast({
          id: `rig-locked-${Date.now()}`,
          tone: 'scan',
          text: isDe
            ? `Bohrstartpunkt bleibt bei X=${Math.round(lockedRigX)}. Nutze 'Bohrpunkt (€${rigRelocateCost})' zum Verlegen.`
            : `Drill starting point stays at X=${Math.round(lockedRigX)}. Click 'Move Rig (€${rigRelocateCost})' to relocate.`,
        });
        return;
      }

      // If starting a branch tap, lock onto the branch junction first without jumping further
      if (drag.startedAsBranch) {
        setStageToast({
          id: `branch-lock-${Date.now()}`,
          tone: 'scan',
          text: isDe
            ? 'Abzweig am Bohrloch gesetzt! Tippe oder ziehe weiter (oder zu einem anderen Rohr zum Verbinden).'
            : 'Branched off borehole! Tap or drag deeper to extend, or connect to another pipe.',
        });
        return;
      }
    }

    const connectTarget = findConnectTargetAt(raw);
    const targetPoint = connectTarget ? connectTarget.branchFromPoint : processed;
    const waypointOptions = {
      snapEnabled: !connectTarget && effectiveSnap,
      parcel: activeParcel,
      maxWaypoints: SIMULATION_DEFAULTS.maxWaypointsPerWell,
    };

    setPathPoints((prev) => {
      const last = prev[prev.length - 1];
      if (drag.isDragging) {
        if (connectTarget) {
          if (last && prev.length >= 2 && segmentDistance(last, targetPoint) <= 2) {
            return [...prev.slice(0, -1), { ...targetPoint }];
          }
        } else if (!last || segmentDistance(last, targetPoint) < 2) {
          return prev;
        }
      }
      return addWaypoint(prev, targetPoint, waypointOptions);
    });
  };

  const handleSelectSurfacePad = (padX: number) => {
    if (scanTargetMode) {
      dispatchScanAt(padX);
      return;
    }
    if (moveRigMode) {
      handleRelocateRigAt(padX);
      return;
    }
    if (reamMode) {
      return;
    }
    if (Math.abs(padX - lockedRigX) < 1) {
      setPathPoints((prev) =>
        prev.length <= 1 ? [{ x: lockedRigX, y: SURFACE_Y }] : [{ x: lockedRigX, y: SURFACE_Y }, ...prev.slice(1)],
      );
      return;
    }
    setStageToast({
      id: `pad-locked-${Date.now()}`,
      tone: 'scan',
      text: isDe
        ? `Bohrstartpunkt ist bei X=${Math.round(lockedRigX)}. Klicke 'Bohrpunkt (€${rigRelocateCost})' zum Verlegen.`
        : `Drill starting point is at X=${Math.round(lockedRigX)}. Click 'Move Rig (€${rigRelocateCost})' to relocate.`,
    });
  };

  const handleUndo = () => {
    if (reamMode && reamDraft) {
      if (reamDraft.endPoint !== null) {
        setReamDraft((prev) =>
          prev ? { ...prev, endPoint: null, end01: null } : null,
        );
      } else {
        setReamDraft(null);
      }
      return;
    }
    setPathPoints((prev) => undoWaypoint(prev));
  };

  const handleClear = () => {
    if (reamMode) {
      setReamDraft(null);
      return;
    }
    setPathPoints(clearWaypoints({ x: lockedRigX, y: SURFACE_Y }));
  };

  const handleConfirmReam = () => {
    if (!canConfirmReam || !reamTargetWell || !reamEstimate) return;
    if (onStartReam) {
      onStartReam(reamTargetWell.id, reamEstimate.start01, reamEstimate.end01);
    } else {
      const result = startWellReamJob(
        reamTargetWell,
        activeParcel,
        reamEstimate.start01,
        reamEstimate.end01,
        {
          drillSpeedLevel: effectiveDrillLevel,
          drillUpgradeLevel,
        },
      );
      if ('error' in result) {
        setStageToast({
          id: `ream-err-${Date.now()}`,
          tone: 'warning',
          text: result.error,
        });
        return;
      }
      setLocalWells((prev) =>
        prev.map((w) => (w.id === reamTargetWell.id ? result.well : w)),
      );
      setLocalSpentCredits((prev) => prev + result.cost);
    }
    setStageToast({
      id: `ream-started-${Date.now()}`,
      tone: 'positive',
      text: isDe
        ? `🔩 Rohr aufweiten auf ${reamTargetWell.name} gestartet (−€${reamEstimate.cost}, ×${reamEstimate.projectedMultiplier.toFixed(2)} Durchfluss)`
        : `🔩 Widening ${reamTargetWell.name} (−€${reamEstimate.cost}, ×${reamEstimate.projectedMultiplier.toFixed(2)} flow)`,
    });
    setReamDraft(null);
  };

  const canConfirmDrill =
    resolvedPath.length >= 2 && validation.valid && estimate.cost <= effectiveCash;

  const handleConfirmDrill = () => {
    if (!canConfirmDrill) return;

    if (onStartDrilling) {
      onStartDrilling(resolvedPath);
    } else {
      const idx = localWells.length + 1;
      const padded = String(idx).padStart(2, '0');
      const liveWell = createLiveWellOrder(
        `well-${padded}`,
        `W-${padded}`,
        resolvedPath,
        activeParcel,
        {
          ...drillOptions,
          snapEnabled: false,
          snapToLayer: false,
        },
      );
      setLocalWells((prev) => {
        const next = [...prev, liveWell];
        return liveWell.status !== 'drilling' ? propagateConnectedPipeNetwork(next) : next;
      });
      if (!liveWell.parentWellId && resolvedPath[0]) {
        setLocalRigX(resolvedPath[0].x);
      }
    }

    const nextAnchorX =
      !isBranchedStart && resolvedPath[0] ? resolvedPath[0].x : lockedRigX;
    setPathPoints([{ x: nextAnchorX, y: SURFACE_Y }]);
  };

  const handleAddTestCredits = () => {
    if (onAddTestCredits) {
      onAddTestCredits();
    } else {
      setLocalBonusCredits((prev) => prev + 1_000);
    }
    setStageToast({
      id: `test-grant-${Date.now()}`,
      tone: 'positive',
      text: isDe
        ? 'Test-Zuschuss: +€1.000 Guthaben hinzugefügt.'
        : 'Testing grant: +€1,000 credits added.',
    });
  };

  const handleBorrowLoan = (amount: number) => {
    if (debtPrincipal + amount > loanLimit) return;
    if (onRequestLoan) {
      onRequestLoan(amount);
    } else {
      setLocalLoanAmount((prev) => prev + amount);
    }
    setStageToast({
      id: `loan-${Date.now()}`,
      tone: 'scan',
      text: isDe
        ? `Orbital-Kredit +€${amount} erhalten (+${Math.round(loanInterestRate * 100)}% Zinsen am Schichtende).`
        : `Orbital Credit +€${amount} credited (+${Math.round(loanInterestRate * 100)}% interest at settlement).`,
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === ' ') {
        e.preventDefault();
        onTogglePause();
      } else if (e.key === '1') {
        onSetSpeed(1);
      } else if (e.key === '2') {
        onSetSpeed(2);
      } else if (e.key === '3') {
        onSetSpeed(3);
      } else if (e.key === 'q' || e.key === 'Q') {
        if (canUseScanCar) {
          setMoveRigMode(false);
          setReamMode(false);
          setReamDraft(null);
          setScanTargetMode((prev) => !prev);
        }
      } else if (e.key === 'm' || e.key === 'M') {
        if (effectiveCash >= rigRelocateCost) {
          setScanTargetMode(false);
          setReamMode(false);
          setReamDraft(null);
          setMoveRigMode((prev) => !prev);
        }
      } else if (e.key === 't' || e.key === 'T') {
        if (canAffordBuyRover) {
          onBuyRover?.();
        }
      } else if (e.key === 'z' || e.key === 'Z') {
        handleUndo();
      } else if (e.key === 'f' || e.key === 'F') {
        setLoanModalOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Economy, Upgrades & Market Metrics
  const currentDrillTier = getDrillSpeedTier(effectiveDrillLevel);
  const nextDrillTier = DRILL_UPGRADE_TIERS.find((t) => t.level === currentDrillTier.level + 1);
  const canAffordDrillUpgrade = Boolean(nextDrillTier && effectiveCash >= nextDrillTier.upgradeCost);

  const scanCarCost = SIMULATION_DEFAULTS.scanCarDeployCost;
  const maxScanCars = SIMULATION_DEFAULTS.maxScanCars;
  const activeScanCars = activePlant.scanCars.filter((c) => c.state !== 'idle');
  const scanCarsAtMax = activeScanCars.length >= maxScanCars;
  const canUseScanCar = !scanCarsAtMax && effectiveCash >= scanCarCost;

  const nextRoverNum = activePlant.rovers.length + 1;
  const canBuyMoreRovers = activePlant.rovers.length < ROVER_FLEET_COSTS.maxRovers;
  const nextRoverCost = ROVER_FLEET_COSTS.costByUnitNumber[nextRoverNum] ?? 0;
  const canAffordBuyRover = canBuyMoreRovers && effectiveCash >= nextRoverCost;

  const currentRoverTier = getRoverUpgradeTier(activePlant.roverCapacityLevel);
  const nextRoverTier = ROVER_UPGRADE_TIERS.find((t) => t.level === currentRoverTier.level + 1);
  const canAffordRoverUpgrade = Boolean(nextRoverTier && effectiveCash >= nextRoverTier.upgradeCost);

  const currentDepotTier = getDepotUpgradeTier(activePlant.depotLevel);
  const nextDepotTier = DEPOT_UPGRADE_TIERS.find((t) => t.level === currentDepotTier.level + 1);
  const canAffordDepotUpgrade = Boolean(nextDepotTier && effectiveCash >= nextDepotTier.upgradeCost);

  const hasDepot = activePlant.depotLevel > 0 && activePlant.storageCapacityTH > 0;
  const depotCapacityTH = hasDepot ? Math.max(1, activePlant.storageCapacityTH) : 0;
  const depotStoredTH = Math.max(0, activePlant.storageTankTH);
  const depotFill01 =
    hasDepot && depotCapacityTH > 0 ? Math.min(1, depotStoredTH / depotCapacityTH) : 0;
  const isDepotOverflowing =
    hasDepot && (depotFill01 >= 0.96 || activePlant.overflowTH > 0);

  const wellheadX = activePlant.wellheadX ?? SIMULATION_DEFAULTS.wellHeadStartPoint.x;
  const wellheadWorldX = simXToWorldX(wellheadX, vbWidth);
  const wellheadCapacityTH = Math.max(
    1,
    activePlant.wellheadCapacityTH ?? SIMULATION_DEFAULTS.wellheadCapacityTH,
  );
  const wellheadBufferTH = Math.max(0, activePlant.wellheadBufferTH ?? 0);
  const wellheadFill01 = Math.min(1, wellheadBufferTH / wellheadCapacityTH);
  const isWellheadOverflowing =
    wellheadFill01 >= 0.96 || activePlant.overflowTH > 0;
  const floodTimerSec = Math.max(0, activePlant.wellheadFloodTimerSec ?? 0);
  const floodMaxSec = Math.max(
    1,
    activePlant.wellheadFloodMaxSec ?? SIMULATION_DEFAULTS.wellheadFloodBufferSeconds,
  );
  const isLavaFlooding = Boolean(activePlant.isLavaFlooding);
  const rawWellheads = activePlant.wellheads ?? [];
  const singleHoleDesynced =
    rawWellheads.length === 1 &&
    (Math.abs((rawWellheads[0].floodTimerSec ?? 0) - floodTimerSec) > 0.01 ||
      Boolean(rawWellheads[0].isLavaFlooding) !== isLavaFlooding ||
      Math.abs((rawWellheads[0].bufferTH ?? 0) - wellheadBufferTH) > 0.01);
  const activeWellheads: WellheadExitState[] =
    rawWellheads.length > 0 && !singleHoleDesynced
      ? rawWellheads
      : [
          {
            id: `hole-${Math.round(wellheadX * 10)}`,
            x: wellheadX,
            bufferTH: wellheadBufferTH,
            capacityTH: wellheadCapacityTH,
            floodTimerSec,
            floodMaxSec,
            isLavaFlooding,
          },
        ];

  useEffect(() => {
    const total = Math.max(0, activePlant.floodPenaltyTotal ?? 0);
    const prev = prevFloodPenaltyRef.current;
    const step = FLOOD_CLEANUP_COST_PER_SECOND;
    if (Math.floor(total / step) > Math.floor(prev / step)) {
      const floodingHoles = activeWellheads.filter((wh) => wh.isLavaFlooding);
      const targets = floodingHoles.length > 0 ? floodingHoles : activeWellheads.slice(0, 1);
      const spawned = targets.map((wh, idx) => ({
        id: `penalty-${wh.id}-${Math.floor(total)}-${idx}-${Date.now()}`,
        x: wh.x,
        label: `-€${step}`,
      }));
      if (spawned.length > 0) {
        setPenaltyPopups((curr) => [...curr.slice(-6), ...spawned]);
        const ids = new Set(spawned.map((s) => s.id));
        const timer = window.setTimeout(() => {
          setPenaltyPopups((curr) => curr.filter((p) => !ids.has(p.id)));
        }, 1400);
        prevFloodPenaltyRef.current = total;
        return () => window.clearTimeout(timer);
      }
    }
    prevFloodPenaltyRef.current = total;
    return undefined;
  }, [activePlant.floodPenaltyTotal, activeWellheads]);

  const westHub = activePlant.markets.west;
  const eastHub = activePlant.markets.east;
  const bothMarketsFalling =
    westHub.priceTrend === 'falling' && eastHub.priceTrend === 'falling';
  const autoTargetSide = selectTargetMarketSide(activePlant.markets, activePlant.dispatchPolicy);

  const roundTimeRemaining =
    activePlant.roundTimeRemainingSeconds ??
    telemetry?.roundTimeRemainingSeconds ??
    SIMULATION_DEFAULTS.roundDurationSeconds;
  const hasTappedOrDepleted =
    discoveredReservoirIds.length > 0 ||
    allWells.some(
      (w) =>
        w.status === 'depleted' ||
        (w.tappedReservoirIds?.length ?? 0) > 0,
    );
  const isDepleted =
    activePlant.operatingState === 'depleted' && hasTappedOrDepleted;

  const rigX = useMemo(() => {
    if (drillingWells.length > 0) {
      const activeDrill = drillingWells[drillingWells.length - 1];
      if (!activeDrill.parentWellId && activeDrill.path[0]) {
        return activeDrill.path[0].x;
      }
    }
    return lockedRigX;
  }, [drillingWells, lockedRigX]);

  const rigWorldX = simXToWorldX(rigX, vbWidth);
  // Position Depot Silo cleanly at its actual simulation X (and keep separated if close to rig)
  const rawDepotWorldX = simXToWorldX(activePlant.depotX, vbWidth);
  const depotWorldX = Math.max(
    worldParcelLeft + 6,
    Math.min(worldParcelRight - 6, rawDepotWorldX),
  );
  // Choose Exit Hole Buffer Vat X near wellheadWorldX without overlapping Rig or built Depot
  const vatCandidates = [
    wellheadWorldX + 12.5,
    wellheadWorldX - 12.5,
    wellheadWorldX + 16.5,
    wellheadWorldX - 16.5,
    wellheadWorldX + 22,
    wellheadWorldX - 22,
    wellheadWorldX + 28,
    wellheadWorldX - 28,
  ];
  const vatWorldX =
    vatCandidates.find(
      (cx) =>
        cx >= worldParcelLeft + 6 &&
        cx <= worldParcelRight - 6 &&
        Math.abs(cx - rigWorldX) >= 12.5 &&
        (!hasDepot || Math.abs(cx - depotWorldX) >= 13.5),
    ) ??
    Math.max(
      worldParcelLeft + 6,
      Math.min(worldParcelRight - 6, wellheadWorldX + 13),
    );

  const polylineWorldPoints = resolvedPath
    .map((p) => {
      const w = simPointToWorld(p, vbWidth);
      return `${w.x},${w.y}`;
    })
    .join(' ');
  const drillBitColor = TIER_ACCENT_COLORS[currentDrillTier.level] ?? '#fbbf24';

  const plotError =
    resolvedPath.length >= 2 && !validation.valid
      ? validation.reasons[0]
      : resolvedPath.length >= 2 && estimate.cost > effectiveCash
        ? isDe
          ? `Nicht genug Guthaben (€${estimate.cost} > €${Math.round(effectiveCash)})`
          : `Insufficient cash (€${estimate.cost} > €${Math.round(effectiveCash)})`
        : null;
  const plotWarning = !plotError && validation.warnings.length > 0 ? validation.warnings[0] : null;

  const renderExchangeWheelSvg = (
    side: MarketExchangeSide,
    count: number,
    accentColor: string,
  ) => {
    const sideLabel = side === 'west' ? 'West' : 'East';
    const prevLabel = count > 0 ? String(count - 1) : '·';
    const nextLabel = count < totalVehicles ? String(count + 1) : '·';
    return (
      <g
        className={`tf-svg-wheel tf-svg-wheel--${side}`}
        transform="translate(0, 21.2) scale(1.18)"
        onWheel={(ev) => {
          ev.stopPropagation();
          handleWheelAllocation(side, ev.deltaY);
        }}
        onPointerDown={(ev) => ev.stopPropagation()}
      >
        {/* Housing */}
        <rect
          x="-5.4"
          y="0"
          width="10.8"
          height="13.8"
          rx="1.3"
          fill="#081426"
          stroke={accentColor}
          strokeWidth="0.36"
          opacity="0.96"
        />
        <text
          x="0"
          y="2.2"
          textAnchor="middle"
          fill="#94a3b8"
          fontSize="1.35"
          fontWeight="800"
        >
          TRUCKS
        </text>
        {/* Rotary Drum Window */}
        <g aria-label={`${sideLabel} allocated vehicles`}>
          <rect
            x="-2.2"
            y="3.0"
            width="4.4"
            height="9.4"
            rx="0.8"
            fill="#0f213a"
            stroke="#334155"
            strokeWidth="0.3"
          />
          {/* Prev count */}
          <text
            x="0"
            y="5.1"
            textAnchor="middle"
            fill="#64748b"
            fontSize="1.7"
            fontWeight="700"
            fontFamily="ui-monospace, monospace"
          >
            {prevLabel}
          </text>
          {/* Center highlighted band */}
          <rect
            x="-1.9"
            y="6.0"
            width="3.8"
            height="3.3"
            rx="0.5"
            fill={accentColor}
            opacity="0.22"
          />
          <text
            x="0"
            y="8.5"
            textAnchor="middle"
            className="tf-wheel-drum-current"
            fill="#ffffff"
            fontSize="2.6"
            fontWeight="900"
            fontFamily="ui-monospace, monospace"
          >
            {count}
          </text>
          {/* Next count */}
          <text
            x="0"
            y="11.4"
            textAnchor="middle"
            fill="#64748b"
            fontSize="1.7"
            fontWeight="700"
            fontFamily="ui-monospace, monospace"
          >
            {nextLabel}
          </text>
        </g>

        {/* Decrement (-) button */}
        <g
          className="tf-world-clickable"
          role="button"
          tabIndex={count <= 0 ? -1 : 0}
          aria-label={`Decrease ${sideLabel} vehicles`}
          aria-disabled={count <= 0}
          opacity={count <= 0 ? 0.35 : 1}
          onClick={(ev) => {
            ev.stopPropagation();
            if (count > 0) handleStepMarketAllocation(side, -1);
          }}
          onKeyDown={(ev) => {
            if ((ev.key === 'Enter' || ev.key === ' ') && count > 0) {
              ev.preventDefault();
              handleStepMarketAllocation(side, -1);
            }
          }}
        >
          <rect
            x="-4.9"
            y="5.0"
            width="2.3"
            height="5.2"
            rx="0.6"
            fill="#162d4e"
            stroke="#475569"
            strokeWidth="0.26"
          />
          <text
            x="-3.75"
            y="8.45"
            textAnchor="middle"
            fill="#e2e8f0"
            fontSize="2.4"
            fontWeight="900"
          >
            −
          </text>
        </g>

        {/* Increment (+) button */}
        <g
          className="tf-world-clickable"
          role="button"
          tabIndex={count >= totalVehicles ? -1 : 0}
          aria-label={`Increase ${sideLabel} vehicles`}
          aria-disabled={count >= totalVehicles}
          opacity={count >= totalVehicles ? 0.35 : 1}
          onClick={(ev) => {
            ev.stopPropagation();
            if (count < totalVehicles) handleStepMarketAllocation(side, 1);
          }}
          onKeyDown={(ev) => {
            if ((ev.key === 'Enter' || ev.key === ' ') && count < totalVehicles) {
              ev.preventDefault();
              handleStepMarketAllocation(side, 1);
            }
          }}
        >
          <rect
            x="2.6"
            y="5.0"
            width="2.3"
            height="5.2"
            rx="0.6"
            fill="#162d4e"
            stroke={accentColor}
            strokeWidth="0.26"
          />
          <text
            x="3.75"
            y="8.45"
            textAnchor="middle"
            fill="#ffffff"
            fontSize="2.4"
            fontWeight="900"
          >
            +
          </text>
        </g>
      </g>
    );
  };

  return (
    <section
      className="tf-screen tf-live-ops-screen"
      aria-labelledby="live-ops-heading"
    >
      <h1 id="live-ops-heading" className="sr-only">
        Live Geothermal Operations
      </h1>

      {/* ================================================================
          SINGLE-ROW COMPACT OPERATIONS SWIMLANE (Maximizes Living World Area)
          ================================================================ */}
      <header className="tf-ops-toolbar" aria-label="Operations control toolbar">
        <div className="tf-dock-row tf-ops-swimlane">
          {/* Scan Car + Spawn Transport Vehicle Group */}
          <div className="tf-dock-group">
            <button
              type="button"
              className={`tf-dock-pill tf-dock-pill--scan ${scanTargetMode ? 'is-active' : ''}`}
              disabled={!canUseScanCar}
              onClick={() => {
                setMoveRigMode(false);
                setReamMode(false);
                setReamDraft(null);
                setScanTargetMode((prev) => !prev);
              }}
              title={
                scanCarsAtMax
                  ? isDe
                    ? `Maximal ${maxScanCars} aktive Scan-Autos unterwegs`
                    : `Maximum ${maxScanCars} active Scan Cars deployed`
                  : isDe
                    ? `Scan-Auto kaufen (€${scanCarCost}) für 4–6 Scans am Ziel — verschwindet danach`
                    : `Buy & send a Scan Car (€${scanCarCost}) to run 4–6 scans around target — disappears when done`
              }
            >
              🚗{' '}
              {scanCarsAtMax
                ? `Scan Max (${activeScanCars.length}/${maxScanCars})`
                : activeScanCars.length > 0
                  ? `${isDe ? 'Scan-Auto' : 'Scan Car'} (€${scanCarCost}) [${activeScanCars.length}]`
                  : `${isDe ? 'Scan-Auto' : 'Scan Car'} (€${scanCarCost})`}
            </button>
            <button
              type="button"
              className="tf-dock-pill tf-dock-pill--upgrade"
              disabled={!canAffordBuyRover}
              onClick={() => onBuyRover?.()}
              title={
                isDe
                  ? `Weiteres Transportfahrzeug kaufen (bis zu ${ROVER_FLEET_COSTS.maxRovers})`
                  : `Spawn a transport vehicle (up to ${ROVER_FLEET_COSTS.maxRovers} vehicles)`
              }
            >
              {canBuyMoreRovers
                ? `🚚 + Transport (€${nextRoverCost})`
                : `🚚 Max (${activePlant.rovers.length}/${ROVER_FLEET_COSTS.maxRovers})`}
            </button>
          </div>

          {/* Drill Controls Group */}
          <div className="tf-dock-group">
            <button
              type="button"
              className={`tf-dock-pill tf-dock-pill--scan ${moveRigMode ? 'is-active' : ''}`}
              disabled={effectiveCash < rigRelocateCost}
              onClick={() => {
                setScanTargetMode(false);
                setReamMode(false);
                setReamDraft(null);
                setMoveRigMode((prev) => !prev);
              }}
              title={
                isDe
                  ? `Startbohrpunkt an andere Oberflächenposition verlegen (€${rigRelocateCost})`
                  : `Relocate drill starting point to another surface spot (€${rigRelocateCost})`
              }
            >
              {isDe ? `🏗️ Bohrpunkt (€${rigRelocateCost})` : `🏗️ Move Rig (€${rigRelocateCost})`}
            </button>
            <button
              type="button"
              className={`tf-dock-pill tf-dock-pill--ream ${reamMode ? 'is-active' : ''}`}
              disabled={completedWells.length === 0}
              aria-pressed={reamMode}
              onClick={() => {
                setScanTargetMode(false);
                setMoveRigMode(false);
                setReamMode((prev) => {
                  const next = !prev;
                  if (!next) setReamDraft(null);
                  return next;
                });
              }}
              title={
                isDe
                  ? `Punkt-zu-Punkt Rohr aufweiten (bis ×${WIDE_PIPE_MAX_FLOW_MULTIPLIER.toFixed(2)} Durchfluss)`
                  : `Widen an existing pipe section point-to-point (up to ×${WIDE_PIPE_MAX_FLOW_MULTIPLIER.toFixed(2)} flow)`
              }
            >
              {isDe ? '🔩 Rohr aufweiten' : '🔩 Widen Pipe'}
            </button>
            <button
              type="button"
              className={`tf-dock-pill tf-dock-pill--snap ${effectiveSnap ? 'is-active' : ''}`}
              onClick={handleToggleSnap}
              aria-pressed={effectiveSnap}
            >
              {isDe ? 'Einrasten' : 'Snap'}
            </button>
            <button
              type="button"
              className="tf-dock-pill tf-dock-pill--quiet"
              onClick={handleUndo}
              disabled={reamMode ? !reamDraft : pathPoints.length <= 1}
            >
              {isDe ? 'Zurück' : 'Undo'}
            </button>
            <button
              type="button"
              className="tf-dock-pill tf-dock-pill--quiet"
              onClick={handleClear}
              disabled={reamMode ? !reamDraft : pathPoints.length <= 1}
            >
              {isDe ? 'Leeren' : 'Clear'}
            </button>
            {reamMode ? (
              <button
                type="button"
                className="tf-dock-pill tf-dock-pill--drill"
                onClick={handleConfirmReam}
                disabled={!canConfirmReam}
              >
                {reamEstimate
                  ? isDe
                    ? `🔩 Aufweiten (€${reamEstimate.cost})`
                    : `🔩 Widen (€${reamEstimate.cost})`
                  : isDe
                    ? '🔩 Aufweiten'
                    : '🔩 Widen'}
              </button>
            ) : (
              <button
                type="button"
                className="tf-dock-pill tf-dock-pill--drill"
                onClick={handleConfirmDrill}
                disabled={!canConfirmDrill}
              >
                {isDe ? 'Bohren' : 'Drill'} (€{estimate.cost})
              </button>
            )}
            <button
              type="button"
              className="tf-dock-pill tf-dock-pill--upgrade"
              disabled={!canAffordDrillUpgrade}
              onClick={() => {
                if (onUpgradeDrillSpeed) {
                  onUpgradeDrillSpeed();
                } else if (nextDrillTier) {
                  setLocalDrillLevel(nextDrillTier.level);
                }
              }}
              title={nextDrillTier?.description ?? (isDe ? 'Bohranlage auf Maximalstufe' : 'Drill at max speed tier')}
            >
              {nextDrillTier
                ? `⚡ ${isDe ? 'Bohrer' : 'Drill'} ${nextDrillTier.name.split(' ').slice(0, 2).join(' ')} (€${nextDrillTier.upgradeCost})`
                : isDe
                  ? '⚡ Bohrer Max'
                  : '⚡ Drill Max'}
            </button>
          </div>

          {/* Dispatch + Upgrades Group */}
          <div className="tf-dock-group">
            <div className="tf-dispatch-segment" role="group" aria-label="Rover dispatch policy">
              {(
                [
                  { id: 'auto', label: 'Auto' },
                  { id: 'west', label: isDe ? '← Links' : '← West' },
                  { id: 'east', label: isDe ? 'Rechts →' : 'East →' },
                  { id: 'hold', label: isDe ? 'Stopp' : 'Hold' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`tf-dispatch-btn ${
                    opt.id === 'hold' ? 'is-hold' : ''
                  } ${
                    opt.id === 'hold' && bothMarketsFalling && activePlant.dispatchPolicy !== 'hold'
                      ? 'is-recommended'
                      : ''
                  } ${activePlant.dispatchPolicy === opt.id ? 'is-active' : ''}`}
                  title={
                    opt.id === 'hold'
                      ? isDe
                        ? 'Depot / Stopp: Lava im Depot puffern, wenn die Börsenpreise fallen'
                        : 'Depot / Hold: store lava in Depot when market prices dip'
                      : undefined
                  }
                  onClick={() => onSetDispatchPolicy?.(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {bothMarketsFalling && (
              <span
                className="tf-markets-falling-hint"
                role="status"
                title={
                  isDe
                    ? 'Beide Strombörsen fallen gleichzeitig — nutze Stopp/Depot, um Lava zu puffern'
                    : 'Both West & East prices are dipping — use Hold to park lava in Depot'
                }
              >
                {isDe
                  ? '📉 Beide Börsen fallen — Lava im Depot puffern'
                  : '📉 Both markets falling — park lava in Depot (Hold)'}
              </span>
            )}
            <span
              className="tf-depot-fallback-badge"
              title={
                isDe
                  ? 'Freie Fahrzeuge pendeln zwischen Bohrlöchern und Depot (Links/Rechts direkt an den Börsen einstellen)'
                  : 'Unassigned vehicles haul between Drill Holes and the Local Depot (adjust West/East wheels on the left & right exchanges)'
              }
            >
              🏠 {isDe ? 'Depot-Pendel' : 'Depot Fallback'}: {depotFallbackCount}
            </span>
            <button
              type="button"
              className="tf-dock-pill tf-dock-pill--upgrade"
              disabled={!canAffordRoverUpgrade}
              onClick={() => onUpgradeRover?.()}
              title={nextRoverTier?.description ?? 'Rover fleet at max tier'}
            >
              {nextRoverTier
                ? `🚚 Rover+ (€${nextRoverTier.upgradeCost})`
                : '🚚 Rover Max'}
            </button>
            <button
              type="button"
              className="tf-dock-pill tf-dock-pill--upgrade"
              disabled={!canAffordDepotUpgrade}
              onClick={() => onUpgradeDepot?.()}
              title={nextDepotTier?.description ?? 'Depot silo at max capacity'}
            >
              {nextDepotTier
                ? hasDepot
                  ? `🛢 Depot+ (€${nextDepotTier.upgradeCost})`
                  : `🛢 ${isDe ? 'Depot bauen' : 'Build Depot'} (€${nextDepotTier.upgradeCost})`
                : '🛢 Depot Max'}
            </button>
          </div>

          {/* Round Clock + Grant + Finish Group */}
          <div className="tf-dock-group tf-clock-group">
            <button
              type="button"
              className={`tf-clock-play ${isPaused ? 'is-paused' : ''}`}
              onClick={onTogglePause}
              aria-label={isPaused ? 'Resume simulation' : 'Pause simulation'}
            >
              {isPaused ? '▶' : '⏸'}
            </button>
            <div className="tf-clock-speeds" role="group" aria-label="Simulation speed">
              {([1, 2, 3] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`tf-clock-speed-btn ${speed === s ? 'is-active' : ''}`}
                  onClick={() => onSetSpeed(s)}
                >
                  {s}x
                </button>
              ))}
            </div>
            <span className="tf-clock-timer" aria-label="Round time remaining">
              {formatMMSS(roundTimeRemaining)}
            </span>
            <button
              type="button"
              className="tf-dock-pill tf-dock-pill--quiet"
              onClick={() => setLoanModalOpen(true)}
              title={
                isDe
                  ? 'Orbital-Kreditterminal (F)'
                  : 'Orbital Credit Terminal (F)'
              }
            >
              💳 {isDe ? 'Kredit' : 'Loan'}
            </button>
            <button
              type="button"
              className="tf-dock-pill tf-dock-pill--test-credits"
              onClick={handleAddTestCredits}
              title={
                isDe
                  ? 'Test-Zuschuss: +€1.000 Guthaben hinzufügen'
                  : 'Testing grant: add €1,000 credits'
              }
            >
              +1k
            </button>
            <button
              type="button"
              className="tf-dock-pill tf-dock-pill--finish"
              onClick={onFinishRound}
            >
              {isDe ? 'Abschließen ▶' : 'Finish ▶'}
            </button>
          </div>
        </div>
      </header>

      {/* ================================================================
          UNIFIED 2D EDGE-TO-EDGE FULL-WIDTH WORLD SVG (touch-action: none)
          ================================================================ */}
      <div className="tf-stage tf-live-world-stage" ref={stageRef}>
        {/* Floating Status / Mode Banners */}
        <div className="tf-world-hud-top">
          {isShiftRevealActive && (
            <div className="tf-shift-reveal-banner" role="status">
              <span>
                {isDe
                  ? '🛰 Schichtende Lidar-Aufklärung: Alle verbliebenen Lava- & Diamantvorkommen enthüllt!'
                  : '🛰 End-of-Shift Subsurface Lidar Reveal: All untouched magma pockets & diamonds exposed!'}
              </span>
              <button
                type="button"
                className="tf-dock-pill tf-dock-pill--finish"
                onClick={() => (onDismissReveal ? onDismissReveal() : onFinishRound())}
              >
                {isDe ? 'Zum Schichtbericht ▶' : 'Open Shift Report ▶'}
              </button>
            </div>
          )}

          {!isShiftRevealActive && roundTimeRemaining > 0 && roundTimeRemaining <= 60 && (
            <div className="tf-world-banner tf-world-banner--warning" role="status">
              <span>
                {isDe
                  ? `⏱ Letzte ${Math.ceil(roundTimeRemaining)}s der Schicht — bestehende Lava jetzt verkaufen!`
                  : `⏱ Final ${Math.ceil(roundTimeRemaining)}s extraction window — cash in stored lava now!`}
              </span>
            </div>
          )}

          {scanTargetMode && (
            <div className="tf-world-banner tf-world-banner--scan" role="status">
              <span>
                {isDe
                  ? `📡 Klicke irgendwo auf die Oberfläche, um ein Scan-Auto zu starten (€${scanCarCost})`
                  : `📡 Click anywhere on the surface horizon to deploy Scan Car (€${scanCarCost})`}
              </span>
              <button
                type="button"
                className="tf-world-banner-close"
                onClick={() => setScanTargetMode(false)}
                aria-label="Cancel scan target mode"
              >
                ✕
              </button>
            </div>
          )}

          {moveRigMode && !scanTargetMode && (
            <div className="tf-world-banner tf-world-banner--scan" role="status">
              <span>
                {isDe
                  ? `🏗️ Klicke auf einen Zielpunkt an der Oberfläche, um den Bohrer zu versetzen (€${rigRelocateCost})`
                  : `🏗️ Click any surface pad or horizon spot to move Drill Rig (€${rigRelocateCost})`}
              </span>
              <button
                type="button"
                className="tf-world-banner-close"
                onClick={() => setMoveRigMode(false)}
                aria-label="Cancel move rig mode"
              >
                ✕
              </button>
            </div>
          )}

          {reamMode && !scanTargetMode && !moveRigMode && (
            <div className="tf-world-banner tf-world-banner--scan" role="status">
              <span>
                {!reamDraft
                  ? isDe
                    ? '🔩 Rohr aufweiten: Tippe auf Punkt A eines fertigen Bohrlochs.'
                    : '🔩 Widen Pipe: Tap Point A on any completed borehole.'
                  : reamDraft.endPoint === null
                    ? isDe
                      ? '🔩 Punkt A gesetzt — tippe oder ziehe entlang desselben Rohrs zu Punkt B.'
                      : '🔩 Point A locked — tap or drag along the same pipe to set Point B.'
                    : reamEstimate
                      ? isDe
                        ? `🔩 Abschnitt bereit: €${reamEstimate.cost} · ×${reamEstimate.projectedMultiplier.toFixed(2)} Durchfluss — „Aufweiten“ klicken!`
                        : `🔩 Span ready: €${reamEstimate.cost} · ×${reamEstimate.projectedMultiplier.toFixed(2)} flow — click Widen!`
                      : ''}
              </span>
              <button
                type="button"
                className="tf-world-banner-close"
                onClick={() => {
                  setReamMode(false);
                  setReamDraft(null);
                }}
                aria-label="Cancel pipe widening mode"
              >
                ✕
              </button>
            </div>
          )}

          {!scanTargetMode && !moveRigMode && !reamMode && isDepleted && (
            <div className="tf-world-banner tf-world-banner--danger" role="status">
              <span>
                {isDe
                  ? '⚠ Aktive Reservoirs erschöpft — neues Lavafeld anbohren!'
                  : '⚠ Active reservoirs depleted — drill or branch to a new pocket!'}
              </span>
            </div>
          )}

          {!scanTargetMode && !moveRigMode && !reamMode && !isDepleted && isLavaFlooding && (
            <div className="tf-world-banner tf-world-banner--danger" role="status">
              <span>
                {isDe
                  ? `🌋 Lava-Überlauf am Bohrloch! −€${FLOOD_CLEANUP_COST_PER_SECOND}/s Minus-Credits — schicke Transporter!`
                  : `🌋 Lava flooding at drill hole! −€${FLOOD_CLEANUP_COST_PER_SECOND}/s minus credits — send transport vehicles!`}
              </span>
            </div>
          )}

          {!scanTargetMode && !moveRigMode && !reamMode && !isDepleted && !isLavaFlooding && floodTimerSec > 0.05 && (
            <div className="tf-world-banner tf-world-banner--warning" role="status">
              <span>
                {isDe
                  ? `🔥 Kein Transporter am Bohrloch (${floodTimerSec.toFixed(1)}s / ${Math.round(floodMaxSec)}s) — −€${FLOOD_CLEANUP_COST_PER_SECOND}/s Strafe droht!`
                  : `🔥 No transporter at drill hole (${floodTimerSec.toFixed(1)}s / ${Math.round(floodMaxSec)}s) — −€${FLOOD_CLEANUP_COST_PER_SECOND}/s spillover coming!`}
              </span>
            </div>
          )}

          {!scanTargetMode && !moveRigMode && !reamMode && !isDepleted && !isLavaFlooding && floodTimerSec <= 0.05 && stageToast && (
            <div
              className={`tf-world-banner tf-world-banner--${stageToast.tone}`}
              role="status"
            >
              <span>{stageToast.text}</span>
              <button
                type="button"
                className="tf-world-banner-close"
                onClick={() => setStageToast(null)}
                aria-label="Dismiss notification"
              >
                ✕
              </button>
            </div>
          )}
        </div>

        {/* Bottom-Left Live Plot Telemetry Pill */}
        {reamMode && reamDraft ? (
          <div
            className={`tf-world-plot-pill ${
              isReamSpanTooShort || isReamAlreadyWidened || isReamUnaffordable
                ? 'is-error'
                : canConfirmReam
                  ? 'is-valid'
                  : 'is-warning'
            }`}
            role="status"
          >
            {!reamEstimate ? (
              <span>
                {isDe
                  ? '🔩 Punkt A gesetzt — Punkt B auf demselben Rohr wählen'
                  : '🔩 Point A locked — pick Point B on same pipe'}
              </span>
            ) : isReamSpanTooShort ? (
              <span>
                {isDe
                  ? '⛔ Abschnitt zu kurz — wähle einen längeren Rohrabschnitt'
                  : '⛔ Section too short — drag a longer span'}
              </span>
            ) : isReamAlreadyWidened ? (
              <span>
                {isDe
                  ? '⛔ Abschnitt bereits vollständig aufgeweitet'
                  : '⛔ Section already widened'}
              </span>
            ) : isReamUnaffordable ? (
              <span>
                {isDe
                  ? `⛔ Nicht genug Guthaben (€${reamEstimate.cost} > €${Math.round(effectiveCash)})`
                  : `⛔ Insufficient cash (€${reamEstimate.cost} > €${Math.round(effectiveCash)})`}
              </span>
            ) : (
              <span>
                {isDe ? '🔩 Aufweiten' : '🔩 Widen'} · €{reamEstimate.cost} ·{' '}
                <strong>×{reamEstimate.projectedMultiplier.toFixed(2)}</strong>
              </span>
            )}
          </div>
        ) : (
          resolvedPath.length >= 2 && (
            <div
              className={`tf-world-plot-pill ${
                plotError ? 'is-error' : plotWarning ? 'is-warning' : 'is-valid'
              }`}
              role="status"
            >
              {plotError ? (
                <span>⛔ {plotError}</span>
              ) : (
                <span>
                  {isBranchedStart ? '🌿 Branch' : '🔩 Borehole'} · {estimate.maxDepthMeters}m ·{' '}
                  <strong>${estimate.cost}</strong>
                  {plotWarning ? ` · ⚠ ${plotWarning}` : ''}
                </span>
              )}
            </div>
          )
        )}

        {/* Bottom-Right Subtle Live Summary Strip */}
        <div className="tf-world-status-strip" aria-hidden="true">
          <span className="tf-world-mini-chip">
            Flow <strong>{activePlant.wellFlow.toFixed(1)}</strong> TH/s
          </span>
          <span className="tf-world-mini-chip">
            Fleet <strong>{activePlant.rovers.length}/{ROVER_FLEET_COSTS.maxRovers}</strong>
          </span>
          <span className="tf-world-mini-chip">
            {isDe ? 'Umsatz' : 'Sales'} <strong>€{Math.round(activePlant.totalExportRevenue)}</strong>
          </span>
        </div>

        <svg
          ref={svgRef}
          viewBox={`${VB_X} ${VB_Y} ${vbWidth} ${VB_H}`}
          preserveAspectRatio="xMidYMid meet"
          className={`tf-stage-svg tf-live-world-svg ${
            scanTargetMode || moveRigMode ? 'is-scan-mode' : reamMode ? 'is-ream-mode' : ''
          }`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => {
            setHoverPoint(null);
            setRawHoverPoint(null);
          }}
          xmlns="http://www.w3.org/2000/svg"
          role="img"
          aria-label="Unified 2D geothermal surface and subterranean operations map"
        >
          <defs>
            <linearGradient id="liveSkyGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={palette.skyTop} />
              <stop offset="70%" stopColor={palette.skyBottom} />
              <stop offset="100%" stopColor="#1e3a5f" />
            </linearGradient>

            <linearGradient id="liveRoadGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#334155" />
              <stop offset="100%" stopColor="#1e293b" />
            </linearGradient>

            <linearGradient id="liveCrustGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#1f4d3a" />
              <stop offset="50%" stopColor="#286149" />
              <stop offset="100%" stopColor="#1b4332" />
            </linearGradient>

            <linearGradient id="depotFillGrad" x1="0" y1="1" x2="0" y2="0">
              <stop offset="0%" stopColor="#ea580c" />
              <stop offset="60%" stopColor="#f97316" />
              <stop offset="100%" stopColor="#fbbf24" />
            </linearGradient>

            <linearGradient id="exitVatFillGrad" x1="0" y1="1" x2="0" y2="0">
              <stop offset="0%" stopColor="#dc2626" />
              <stop offset="55%" stopColor="#fb923c" />
              <stop offset="100%" stopColor="#fef08a" />
            </linearGradient>

            <radialGradient id="liveMagmaGlow" cx="45%" cy="40%" r="65%">
              <stop offset="0%" stopColor="#fef08a" />
              <stop offset="32%" stopColor="#f97316" />
              <stop offset="75%" stopColor="#dc2626" />
              <stop offset="100%" stopColor="#7f1d1d" />
            </radialGradient>

            <radialGradient id="liveAquiferGlow" cx="40%" cy="40%" r="65%">
              <stop offset="0%" stopColor="#a5f3fc" />
              <stop offset="55%" stopColor="#0284c7" />
              <stop offset="100%" stopColor="#0c4a6e" />
            </radialGradient>

            <radialGradient id="liveEchoThermal" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#fb923c" stopOpacity="0.46" />
              <stop offset="55%" stopColor="#f97316" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#f97316" stopOpacity="0" />
            </radialGradient>

            <radialGradient id="liveEchoMineral" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#c084fc" stopOpacity="0.46" />
              <stop offset="55%" stopColor="#818cf8" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#818cf8" stopOpacity="0" />
            </radialGradient>

            <radialGradient id="liveEchoFault" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.44" />
              <stop offset="55%" stopColor="#ef4444" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#ef4444" stopOpacity="0" />
            </radialGradient>

            <linearGradient id="liveCrystalGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#c7d2fe" />
              <stop offset="50%" stopColor="#818cf8" />
              <stop offset="100%" stopColor="#a855f7" />
            </linearGradient>

            <linearGradient id="liveDiamondGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="45%" stopColor="#67e8f9" />
              <stop offset="100%" stopColor="#06b6d4" />
            </linearGradient>

            <pattern id="liveFogGrid" width="8" height="8" patternUnits="userSpaceOnUse">
              <path
                d="M 8 0 L 0 0 0 8"
                fill="none"
                stroke="#94a3b8"
                strokeWidth="0.14"
                opacity="0.16"
              />
            </pattern>

            <mask
              id="liveGroundFogMask"
              maskUnits="userSpaceOnUse"
              x="0"
              y={WORLD_SURFACE_Y}
              width={vbWidth}
              height={VB_H - WORLD_SURFACE_Y}
            >
              <rect
                x="0"
                y={WORLD_SURFACE_Y}
                width={vbWidth}
                height={VB_H - WORLD_SURFACE_Y}
                fill="#ffffff"
              />
              {allWells
                .filter((well) => well.status !== 'planned' && well.path.length > 0)
                .map((well) => {
                  const isDrilling = well.status === 'drilling';
                  const progress = isDrilling
                    ? visualProgressMap[well.id] ?? well.drillProgress01 ?? 0
                    : 1;
                  const head = isDrilling
                    ? getDrillHeadStateAtProgress(well.path, activeParcel, progress)
                    : null;
                  const exploredSimPoints = head ? head.completedPoints : well.path;
                  if (exploredSimPoints.length === 0) return null;

                  const exploredWorldPts = exploredSimPoints
                    .map((pt) => {
                      const wp = simPointToWorld(pt, vbWidth);
                      return `${wp.x.toFixed(2)},${wp.y.toFixed(2)}`;
                    })
                    .join(' ');
                  const endSimPoint = head
                    ? head.position
                    : exploredSimPoints[exploredSimPoints.length - 1];
                  const endWorld = simPointToWorld(endSimPoint, vbWidth);

                  return (
                    <g key={`fog-cutout-${well.id}`}>
                      <polyline
                        points={exploredWorldPts}
                        fill="none"
                        stroke="#404040"
                        strokeWidth={20}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <circle cx={endWorld.x} cy={endWorld.y} r={15} fill="#404040" />
                      <polyline
                        points={exploredWorldPts}
                        fill="none"
                        stroke="#000000"
                        strokeWidth={15}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <circle cx={endWorld.x} cy={endWorld.y} r={11} fill="#000000" />
                    </g>
                  );
                })}
            </mask>

            <filter id="liveThermalBloom" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="1.6" result="blur" />
              <feComposite in="SourceGraphic" in2="blur" operator="over" />
            </filter>

            <clipPath id="liveWorldClip">
              <rect x="0" y="0" width={vbWidth} height={VB_H} />
            </clipPath>

            {activeParcel.reservoirs
              .filter((reservoir) => revealedSets.reservoirIds.has(reservoir.id))
              .map((reservoir) => {
                const clipId = `live-res-clip-${reservoir.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
                const cx = simXToWorldX(reservoir.center.x, vbWidth);
                const cy = simYToWorldY(reservoir.center.y);
                const rx = reservoir.radius * (worldParcelWidth / 100);
                const ry = reservoir.radius * 0.72 * (WORLD_SUBSURFACE_SPAN / SIM_SUBSURFACE_SPAN);
                return (
                  <clipPath key={clipId} id={clipId}>
                    <ellipse cx={cx} cy={cy} rx={rx} ry={ry} />
                  </clipPath>
                );
              })}
          </defs>

          {/* ==============================================================
              FULL-WIDTH EDGE-TO-EDGE SKY & UNDERGROUND ROCK STRATA (0..vbWidth)
              ============================================================== */}
          <g clipPath="url(#liveWorldClip)">
            {/* Surface Sky & Distant Peaks spanning 0..vbWidth */}
            <rect x="0" y="0" width={vbWidth} height={WORLD_SURFACE_Y} fill="url(#liveSkyGrad)" />
            <polygon
              points={`${vbWidth * 0.14},16 ${vbWidth * 0.26},4.8 ${vbWidth * 0.38},16`}
              fill="#1e3a5f"
              opacity="0.65"
            />
            <polygon
              points={`${vbWidth * 0.34},16 ${vbWidth * 0.48},3.2 ${vbWidth * 0.62},16`}
              fill="#162d4e"
              opacity="0.8"
            />
            <polygon
              points={`${vbWidth * 0.6},16 ${vbWidth * 0.74},5.2 ${vbWidth * 0.88},16`}
              fill="#1e3a5f"
              opacity="0.7"
            />

            {/* Full-Width Surface Crust Line */}
            <rect x="0" y="17.5" width={vbWidth} height="1.4" fill="url(#liveCrustGrad)" />
            <line
              x1="0"
              y1={WORLD_SURFACE_Y}
              x2={vbWidth}
              y2={WORLD_SURFACE_Y}
              stroke={scanTargetMode ? '#38bdf8' : palette.surfaceAccent}
              strokeWidth={scanTargetMode ? '0.65' : '0.45'}
              opacity="0.85"
            />

            {/* Surface-Projected Survey Clues */}
            {surfaceClues.thermal.map((clue) => {
              const cx = simXToWorldX(clue.x, vbWidth);
              return (
                <circle
                  key={`clue-th-${clue.id}`}
                  cx={cx}
                  cy="17.6"
                  r="1.1"
                  fill="#fb923c"
                  opacity="0.85"
                />
              );
            })}
            {surfaceClues.minerals.map((clue) => {
              const cx = simXToWorldX(clue.x, vbWidth);
              return (
                <polygon
                  key={`clue-min-${clue.id}`}
                  points={`${cx},15.8 ${cx + 0.9},17.4 ${cx - 0.9},17.4`}
                  fill="#818cf8"
                  opacity="0.85"
                />
              );
            })}
            {surfaceClues.faults.map((clue) => {
              const cx = simXToWorldX(clue.x, vbWidth);
              return (
                <path
                  key={`clue-flt-${clue.id}`}
                  d={`M ${cx - 0.8} 17 L ${cx + 0.5} 18.2`}
                  stroke="#ef4444"
                  strokeWidth="0.45"
                  fill="none"
                />
              );
            })}

            {/* Full-Width Geological Strata Layers (0..vbWidth) */}
            {activeParcel.layers.map((layer, idx) => {
              const startSimY = Math.max(SURFACE_Y, layer.top);
              const endSimY = Math.max(startSimY, layer.bottom);
              const startY = simYToWorldY(startSimY);
              const endY = simYToWorldY(endSimY);
              const height = endY - startY;
              if (height <= 0) return null;

              const fill = layerFillColor(layer);
              const hardnessLabel = `${(layer.hardness ?? 1).toFixed(1)}×`;

              return (
                <g key={`${layer.type}-${idx}`}>
                  <rect
                    x="0"
                    y={startY}
                    width={vbWidth}
                    height={height}
                    fill={fill}
                    opacity="0.96"
                  />
                  {idx > 0 && (
                    <path
                      d={`M 0 ${startY} Q ${vbWidth * 0.25} ${startY - 0.9}, ${vbWidth * 0.5} ${startY} T ${vbWidth} ${startY}`}
                      fill="none"
                      stroke={effectiveSnap ? '#38bdf8' : '#94a3b8'}
                      strokeWidth={effectiveSnap ? '0.42' : '0.28'}
                      strokeDasharray={effectiveSnap ? '2 1.2' : 'none'}
                      opacity={effectiveSnap ? '0.85' : '0.4'}
                    />
                  )}
                  <text
                    x={vbWidth - 2}
                    y={startY + Math.min(3.2, height * 0.3)}
                    textAnchor="end"
                    fill="#e2e8f0"
                    fontSize="2.0"
                    fontWeight="700"
                    opacity="0.52"
                  >
                    {layer.name ?? layer.type} · {hardnessLabel}
                  </text>
                </g>
              );
            })}

            {/* Full-Width Bottom Subsurface Base Strip */}
            <rect
              x="0"
              y={WORLD_BOTTOM_Y}
              width={vbWidth}
              height={VB_H - WORLD_BOTTOM_Y}
              fill="#0b1424"
            />

            {/* Full-Width Fog-of-War Exploration Grid */}
            <rect
              x="0"
              y={WORLD_SURFACE_Y}
              width={vbWidth}
              height={WORLD_BOTTOM_Y - WORLD_SURFACE_Y}
              fill="url(#liveFogGrid)"
            />

            {/* Subtle Parcel Boundary Guides inside continuous rock */}
            <line
              x1={worldParcelLeft}
              y1={WORLD_SURFACE_Y}
              x2={worldParcelLeft}
              y2={VB_H}
              stroke="#475569"
              strokeWidth="0.3"
              strokeDasharray="1.5 2"
              opacity="0.45"
            />
            <line
              x1={worldParcelRight}
              y1={WORLD_SURFACE_Y}
              x2={worldParcelRight}
              y2={VB_H}
              stroke="#475569"
              strokeWidth="0.3"
              strokeDasharray="1.5 2"
              opacity="0.45"
            />

            {/* Snap-to-layer Guides (under fog until explored or revealed) */}
            {effectiveSnap &&
              snapBoundaries.map((boundary) => {
                const wy = simYToWorldY(boundary);
                return (
                  <line
                    key={`snap-guide-${boundary}`}
                    x1="0"
                    y1={wy}
                    x2={vbWidth}
                    y2={wy}
                    stroke="#38bdf8"
                    strokeWidth="0.32"
                    strokeDasharray="1.8 1.5"
                    opacity="0.55"
                  />
                );
              })}

            {/* Ground Fog of War (hides unexplored strata & hardness until drilled; lifted on Shift-End Lidar Reveal) */}
            {!isShiftRevealActive && (
              <g
                className="tf-ground-fog-of-war"
                mask="url(#liveGroundFogMask)"
                pointerEvents="none"
              >
                <rect
                  x="0"
                  y={WORLD_SURFACE_Y}
                  width={vbWidth}
                  height={VB_H - WORLD_SURFACE_Y}
                  fill="#070f1d"
                  opacity="0.97"
                />
                <rect
                  x="0"
                  y={WORLD_SURFACE_Y}
                  width={vbWidth}
                  height={VB_H - WORLD_SURFACE_Y}
                  fill="url(#liveFogGrid)"
                  opacity="0.85"
                />
              </g>
            )}

            {/* Depth Axis Ticks & Labels along left parcel boundary (clear of West Exchange Wheel) */}
            {depthTicks.map((meters) => {
              const simY =
                meters === 0
                  ? SURFACE_Y
                  : Math.max(SURFACE_Y, Math.min(100, (meters / MAX_DRILL_DEPTH_METERS) * 100));
              const yPos = simYToWorldY(simY);
              const labelY =
                meters === 0 ? 20.6 : meters >= MAX_DRILL_DEPTH_METERS ? yPos - 0.9 : yPos - 0.8;
              return (
                <g key={`depth-tick-${meters}`}>
                  <line
                    x1={worldParcelLeft}
                    y1={yPos}
                    x2={worldParcelLeft + 1.0}
                    y2={yPos}
                    stroke="#64748b"
                    strokeWidth="0.4"
                  />
                  {meters > 0 && (
                    <line
                      x1="0"
                      y1={yPos}
                      x2={vbWidth}
                      y2={yPos}
                      stroke="#94a3b8"
                      strokeWidth="0.18"
                      strokeDasharray="1.5 2"
                      opacity="0.26"
                    />
                  )}
                  <text
                    x={worldParcelLeft + 1.2}
                    y={labelY}
                    textAnchor="start"
                    fill="#cbd5e1"
                    fontSize="2.1"
                    fontWeight="800"
                    fontFamily="ui-monospace, monospace"
                    opacity="0.85"
                  >
                    {meters}m
                  </text>
                </g>
              );
            })}

            {revealedSets.reservoirIds.size === 0 && visibleEchoPings.length === 0 && (
              <text
                x={vbWidth / 2}
                y="51"
                textAnchor="middle"
                fill="#94a3b8"
                fontSize="2.2"
                fontWeight="700"
                opacity="0.48"
              >
                Subsurface hidden until drilled · Deploy Scan Car or drill down
              </text>
            )}

            {/* Scan Car Active Sonar Beams & Expanding Pulse Waves (active cars only) */}
            {activeScanCars
              .filter((car) => car.state === 'scanning' || car.pulseProgress > 0)
              .map((car) => {
                const p = Math.max(0.05, Math.min(1, car.pulseProgress || 0.25));
                const safeCarX = Number.isFinite(car.x) ? Math.max(4, Math.min(96, car.x)) : 50;
                const liveRadiusX = SIMULATION_DEFAULTS.scanCarEchoRadiusX;
                const carWorldX = simXToWorldX(safeCarX, vbWidth);
                const leftConeX = Math.max(
                  0,
                  simXToWorldX(safeCarX - liveRadiusX, vbWidth),
                );
                const rightConeX = Math.min(
                  vbWidth,
                  simXToWorldX(safeCarX + liveRadiusX, vbWidth),
                );
                return (
                  <g key={`sonar-${car.id}`} className="tf-echo-sweep">
                    <polygon
                      points={`${carWorldX},${WORLD_SURFACE_Y} ${leftConeX},${WORLD_BOTTOM_Y} ${rightConeX},${WORLD_BOTTOM_Y}`}
                      fill="#38bdf8"
                      opacity={Math.max(0.03, 0.16 * (1 - p))}
                    />
                    {[0, 0.28, 0.56].map((offset, idx) => {
                      const ringP = Math.max(0, p - offset);
                      if (ringP <= 0) return null;
                      return (
                        <ellipse
                          key={`ring-${car.id}-${idx}`}
                          cx={carWorldX}
                          cy={WORLD_SURFACE_Y + 1.5}
                          rx={ringP * liveRadiusX * (worldParcelWidth / 100)}
                          ry={ringP * 62}
                          fill="none"
                          stroke="#38bdf8"
                          strokeWidth="0.6"
                          opacity={Math.max(0, (1 - ringP) * 0.85)}
                        />
                      );
                    })}
                  </g>
                );
              })}

            {/* Fuzzy Echo Ping Halos (Circles stay 100% round; shrink & sharpen as confidence grows) */}
            {visibleEchoPings.map((ping) => {
              const cx = simXToWorldX(ping.approxX, vbWidth);
              const cy = simYToWorldY(ping.approxY);
              const confidence = Math.max(
                0.2,
                Math.min(1, ping.confidence ?? ping.strength ?? 0.42),
              );
              const confidencePct = Math.round(confidence * 100);
              const haloRadius = Math.max(
                3.5,
                ping.radius * (WORLD_SUBSURFACE_SPAN / SIM_SUBSURFACE_SPAN) * 0.85 * (1.12 - confidence * 0.24),
              );
              const ringStrokeWidth = Number((0.35 + confidence * 0.55).toFixed(2));
              const ringDashArray =
                confidence >= 0.85 ? undefined : confidence >= 0.65 ? '2.2 1.0' : '1.1 1.5';
              const ringOpacity = Number((0.48 + confidence * 0.47).toFixed(2));
              const haloFill =
                ping.kind === 'thermal'
                  ? 'url(#liveEchoThermal)'
                  : ping.kind === 'mineral'
                    ? 'url(#liveEchoMineral)'
                    : 'url(#liveEchoFault)';
              const strokeColor =
                ping.kind === 'thermal'
                  ? '#fb923c'
                  : ping.kind === 'mineral'
                    ? '#c084fc'
                    : '#fbbf24';
              const labelText =
                ping.kind === 'thermal'
                  ? `~${ping.tempBand ?? 'Heat?'} · ${confidencePct}%`
                  : ping.kind === 'mineral'
                    ? `◆ Mineral · ${confidencePct}%`
                    : `⚠ Fault · ${confidencePct}%`;
              return (
                <g
                  key={ping.targetId ?? ping.id}
                  className={`tf-echo-ping tf-echo-ping--${ping.kind}`}
                  opacity={0.55 + Math.max(ping.strength, confidence) * 0.4}
                >
                  <circle cx={cx} cy={cy} r={haloRadius} fill={haloFill} />
                  <circle
                    cx={cx}
                    cy={cy}
                    r={haloRadius * 0.68}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={ringStrokeWidth}
                    strokeDasharray={ringDashArray}
                    opacity={ringOpacity}
                  />
                  <text
                    x={cx}
                    y={cy + 0.8}
                    textAnchor="middle"
                    fill={strokeColor}
                    fontSize="2.1"
                    fontWeight="800"
                  >
                    {labelText}
                  </text>
                </g>
              );
            })}

            {/* STRICT FOG-OF-WAR REVEALED SUBSURFACE FORMATIONS */}
            {(activeParcel.aquifers ?? [])
              .filter((aquifer) => revealedSets.aquiferIds.has(aquifer.id))
              .map((aquifer) => {
                const cx = simXToWorldX(aquifer.center.x, vbWidth);
                const cy = simYToWorldY(aquifer.center.y);
                return (
                  <g key={aquifer.id} className="tf-aquifer-pocket" filter="url(#liveThermalBloom)">
                    <ellipse
                      cx={cx}
                      cy={cy}
                      rx={aquifer.radiusX * (worldParcelWidth / 100)}
                      ry={aquifer.radiusY * (WORLD_SUBSURFACE_SPAN / SIM_SUBSURFACE_SPAN)}
                      fill="url(#liveAquiferGlow)"
                      stroke="#38bdf8"
                      strokeWidth="0.7"
                      opacity="0.9"
                    />
                    <text
                      x={cx}
                      y={cy + 0.9}
                      textAnchor="middle"
                      fill="#e0f2fe"
                      fontSize="2.2"
                      fontWeight="800"
                    >
                      AQUIFER
                    </text>
                  </g>
                );
              })}

            {(activeParcel.faults ?? [])
              .filter((fault) => revealedSets.faultIds.has(fault.id))
              .map((fault) => {
                const s = simPointToWorld(fault.start, vbWidth);
                const e = simPointToWorld(fault.end, vbWidth);
                const midX = (s.x + e.x) / 2;
                const midY = (s.y + e.y) / 2;
                return (
                  <g key={fault.id} className="tf-fault-obstacle">
                    <line
                      x1={s.x}
                      y1={s.y}
                      x2={e.x}
                      y2={e.y}
                      stroke={fault.blocksDrilling ? '#ef4444' : '#fbbf24'}
                      strokeWidth={Math.max(1.2, fault.thickness * 0.55)}
                      strokeLinecap="round"
                      strokeDasharray={fault.blocksDrilling ? 'none' : '2 1'}
                    />
                    <text
                      x={midX}
                      y={midY - 1.8}
                      textAnchor="middle"
                      fill="#fecaca"
                      fontSize="2.1"
                      fontWeight="800"
                    >
                      ⚠ {fault.label}
                    </text>
                  </g>
                );
              })}

            {activeParcel.reservoirs
              .filter((reservoir) => revealedSets.reservoirIds.has(reservoir.id))
              .map((reservoir) => {
                const cx = simXToWorldX(reservoir.center.x, vbWidth);
                const cy = simYToWorldY(reservoir.center.y);
                const rx = reservoir.radius * (worldParcelWidth / 100);
                const ry = reservoir.radius * 0.72 * (WORLD_SUBSURFACE_SPAN / SIM_SUBSURFACE_SPAN);
                const fillRatio =
                  reservoir.initialHeat > 0
                    ? Math.max(0, Math.min(1, reservoir.remainingHeat / reservoir.initialHeat))
                    : 0;
                const isDepletedRes = fillRatio <= 0.005;
                const lavaHeight = fillRatio * (ry * 2);
                const lavaTopY = cy + ry - lavaHeight;
                const clipId = `live-res-clip-${reservoir.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
                return (
                  <g
                    key={reservoir.id}
                    className="tf-magma-chamber"
                  >
                    <ellipse
                      cx={cx}
                      cy={cy}
                      rx={rx}
                      ry={ry}
                      fill="#351818"
                      stroke={isDepletedRes ? '#64748b' : '#fbbf24'}
                      strokeWidth="0.9"
                    />
                    <g clipPath={`url(#${clipId})`} className="tf-magma-level">
                      {!isDepletedRes && (
                        <rect
                          className="tf-magma-level-fill"
                          x={cx - rx - 1}
                          y={lavaTopY}
                          width={rx * 2 + 2}
                          height={lavaHeight + 1}
                          fill="url(#liveMagmaGlow)"
                          filter="url(#liveThermalBloom)"
                        />
                      )}
                      {fillRatio > 0.02 && fillRatio < 0.99 && (
                        <path
                          className="tf-magma-surface"
                          d={`M ${cx - rx} ${lavaTopY} Q ${cx - rx * 0.4} ${lavaTopY - 0.55}, ${cx} ${lavaTopY} T ${cx + rx} ${lavaTopY}`}
                          fill="none"
                          stroke="#fef08a"
                          strokeWidth="0.65"
                          opacity="0.95"
                        />
                      )}
                    </g>
                    <ellipse
                      cx={cx}
                      cy={cy}
                      rx={rx}
                      ry={ry}
                      fill="none"
                      stroke={isDepletedRes ? '#64748b' : '#fbbf24'}
                      strokeWidth="0.9"
                    />
                    <text
                      x={cx}
                      y={cy + 0.3}
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="2.3"
                      fontWeight="900"
                    >
                      {isDepletedRes ? 'EMPTY' : `${Math.round(reservoir.temperature)}°C`}
                    </text>
                    <text
                      x={cx}
                      y={cy + 2.5}
                      textAnchor="middle"
                      fill={isDepletedRes ? '#94a3b8' : '#fde68a'}
                      fontSize="1.65"
                      fontWeight="800"
                      fontFamily="ui-monospace, monospace"
                    >
                      {Math.round(fillRatio * 100)}%
                    </text>
                  </g>
                );
              })}

            {(activeParcel.minerals ?? [])
              .filter((mineral) => revealedSets.mineralIds.has(mineral.id))
              .map((mineral) => {
                const mx = simXToWorldX(mineral.position.x, vbWidth);
                const my = simYToWorldY(mineral.position.y);
                const diamondBonus = getMineralDiamondBonus(mineral);
                const isDiamond = diamondBonus > 0;
                return (
                  <g
                    key={mineral.id}
                    className={
                      isDiamond
                        ? 'tf-mineral-cluster tf-diamond-cluster'
                        : 'tf-mineral-cluster'
                    }
                  >
                    {isDiamond ? (
                      <>
                        <polygon
                          points={`${mx - 1.8},${my - 2.6} ${mx + 1.8},${my - 2.6} ${mx + 3.1},${my - 0.5} ${mx},${my + 3.2} ${mx - 3.1},${my - 0.5}`}
                          fill="url(#liveDiamondGrad)"
                          stroke="#ecfeff"
                          strokeWidth="0.55"
                        />
                        <line
                          x1={mx - 3.1}
                          y1={my - 0.5}
                          x2={mx + 3.1}
                          y2={my - 0.5}
                          stroke="#cffafe"
                          strokeWidth="0.35"
                        />
                        <text
                          x={mx}
                          y={my + 5.4}
                          textAnchor="middle"
                          fill="#67e8f9"
                          fontSize="2.1"
                          fontWeight="900"
                        >
                          {`💎 ${mineral.name} (+€${diamondBonus.toLocaleString()})`}
                        </text>
                      </>
                    ) : (
                      <>
                        <polygon
                          points={`${mx},${my - 3} ${mx + 2.2},${my + 0.5} ${mx},${my + 2.8} ${mx - 2.2},${my + 0.5}`}
                          fill="url(#liveCrystalGrad)"
                          stroke="#e0e7ff"
                          strokeWidth="0.45"
                        />
                        <text
                          x={mx}
                          y={my + 5.2}
                          textAnchor="middle"
                          fill="#c7d2fe"
                          fontSize="2.0"
                          fontWeight="700"
                        >
                          {mineral.name}
                        </text>
                      </>
                    )}
                  </g>
                );
              })}

            {/* Completed & Active Producing Boreholes (with bottom-to-top lava fill animation!) */}
            {allWells
              .filter((w) => w.status !== 'drilling')
              .map((well) => {
                const wellWorldPts = well.path
                  .map((p) => {
                    const wp = simPointToWorld(p, vbWidth);
                    return `${wp.x.toFixed(2)},${wp.y.toFixed(2)}`;
                  })
                  .join(' ');
                const isSubmergedInLava = connectedSubmergedWellIds.has(well.id);
                const lavaProgress = isSubmergedInLava
                  ? visualLavaMap[well.id] ?? well.lavaFillProgress01 ?? 1
                  : 0;
                const fullPath = isSubmergedInLava
                  ? getFullWellPathWithParent(well, allWells)
                  : [];
                const lavaFillPoints = isSubmergedInLava
                  ? getLavaFillPolylinePoints(fullPath, lavaProgress)
                  : [];
                const lavaWorldPts = lavaFillPoints
                  .map((p) => {
                    const wp = simPointToWorld(p, vbWidth);
                    return `${wp.x.toFixed(2)},${wp.y.toFixed(2)}`;
                  })
                  .join(' ');
                const lavaUpwardWorldPts = [...lavaFillPoints]
                  .reverse()
                  .map((p) => {
                    const wp = simPointToWorld(p, vbWidth);
                    return `${wp.x.toFixed(2)},${wp.y.toFixed(2)}`;
                  })
                  .join(' ');
                const lavaFrontWorld =
                  isSubmergedInLava && lavaFillPoints.length > 0 && lavaProgress < 1
                    ? simPointToWorld(lavaFillPoints[0], vbWidth)
                    : null;

                const basePipeColor = isSubmergedInLava
                  ? '#475569'
                  : well.status === 'blocked'
                    ? '#ef4444'
                    : '#64748b';
                const markerColor =
                  isSubmergedInLava && lavaProgress >= 1
                    ? '#fb923c'
                    : isSubmergedInLava
                      ? '#fbbf24'
                      : basePipeColor;

                const branchWorld = well.branchFromPoint
                  ? simPointToWorld(well.branchFromPoint, vbWidth)
                  : null;
                const connectWorld = well.connectToPoint
                  ? simPointToWorld(well.connectToPoint, vbWidth)
                  : null;
                const headWorld = well.path[0] ? simPointToWorld(well.path[0], vbWidth) : null;

                return (
                  <g key={well.id} className="tf-well-path">
                    {/* Casing outer shadow */}
                    <polyline
                      points={wellWorldPts}
                      fill="none"
                      stroke="#0f172a"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      opacity="0.72"
                    />
                    {/* Widened pipe outer casing & amber/gold bore wall */}
                    {(well.wideSpans ?? []).map((span, sIdx) => {
                      const spanPts = slicePolylineByFraction(
                        well.path,
                        span.start01,
                        span.end01,
                      );
                      if (spanPts.length < 2) return null;
                      const spanWorldPts = spanPts
                        .map((p) => {
                          const wp = simPointToWorld(p, vbWidth);
                          return `${wp.x.toFixed(2)},${wp.y.toFixed(2)}`;
                        })
                        .join(' ');
                      return (
                        <g key={`wide-${well.id}-${sIdx}`}>
                          <polyline
                            points={spanWorldPts}
                            fill="none"
                            stroke="#0f172a"
                            strokeWidth="4.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            opacity="0.88"
                            className="tf-well-wide-span"
                          />
                          <polyline
                            points={spanWorldPts}
                            fill="none"
                            stroke="#fbbf24"
                            strokeWidth="3.0"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            opacity="0.9"
                          />
                        </g>
                      );
                    })}
                    {/* Cooled borehole wall */}
                    <polyline
                      points={wellWorldPts}
                      fill="none"
                      stroke={basePipeColor}
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeDasharray={well.status === 'blocked' ? '2 1.2' : undefined}
                    />
                    {/* Bottom-to-top glowing lava column & unmistakable upward animated flow pulses */}
                    {isSubmergedInLava && lavaFillPoints.length >= 2 && (
                      <>
                        <polyline
                          points={lavaWorldPts}
                          fill="none"
                          stroke="#f97316"
                          strokeWidth="1.75"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className={!isPaused ? 'tf-pipe-erupting tf-lava-column' : 'tf-lava-column'}
                        />
                        {/* Thicker glowing lava flow & brighter upward pulse inside widened spans when filled */}
                        {lavaProgress >= 0.98 &&
                          (well.wideSpans ?? []).map((span, sIdx) => {
                            const spanPts = slicePolylineByFraction(
                              well.path,
                              span.start01,
                              span.end01,
                            );
                            if (spanPts.length < 2) return null;
                            const wideLavaPts = spanPts
                              .map((p) => {
                                const wp = simPointToWorld(p, vbWidth);
                                return `${wp.x.toFixed(2)},${wp.y.toFixed(2)}`;
                              })
                              .join(' ');
                            const wideLavaUpPts = [...spanPts]
                              .reverse()
                              .map((p) => {
                                const wp = simPointToWorld(p, vbWidth);
                                return `${wp.x.toFixed(2)},${wp.y.toFixed(2)}`;
                              })
                              .join(' ');
                            return (
                              <g key={`wide-lava-${well.id}-${sIdx}`}>
                                <polyline
                                  points={wideLavaPts}
                                  fill="none"
                                  stroke="#fb923c"
                                  strokeWidth="2.8"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  opacity="0.95"
                                />
                                <polyline
                                  points={wideLavaUpPts}
                                  fill="none"
                                  stroke="#fef08a"
                                  strokeWidth="1.45"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  strokeDasharray="2.4 3.6"
                                  opacity="0.98"
                                  className={
                                    isPaused ? 'tf-lava-flow-up is-paused' : 'tf-lava-flow-up'
                                  }
                                />
                              </g>
                            );
                          })}
                        <polyline
                          points={lavaUpwardWorldPts}
                          fill="none"
                          stroke="#fef08a"
                          strokeWidth="1.05"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeDasharray="2.4 3.6"
                          opacity="0.95"
                          className={isPaused ? 'tf-lava-flow-up is-paused' : 'tf-lava-flow-up'}
                        />
                        <polyline
                          points={lavaUpwardWorldPts}
                          fill="none"
                          stroke="#ffffff"
                          strokeWidth="0.55"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeDasharray="0.9 5.1"
                          opacity="0.88"
                          className={isPaused ? 'tf-lava-flow-up-fast is-paused' : 'tf-lava-flow-up-fast'}
                        />
                      </>
                    )}
                    {/* Active point-to-point reaming progress & animated rotary reamer drill bit */}
                    {well.activeReam && (() => {
                      const ream = well.activeReam;
                      const reamProgress = Math.max(
                        0,
                        Math.min(1, visualReamMap[well.id] ?? ream.progress01 ?? 0),
                      );
                      const targetPts = slicePolylineByFraction(
                        well.path,
                        ream.start01,
                        ream.end01,
                      );
                      if (targetPts.length < 2) return null;
                      const targetWorldPts = targetPts
                        .map((p) => {
                          const wp = simPointToWorld(p, vbWidth);
                          return `${wp.x.toFixed(2)},${wp.y.toFixed(2)}`;
                        })
                        .join(' ');
                      const activeEnd01 =
                        ream.start01 + (ream.end01 - ream.start01) * reamProgress;
                      const donePts = slicePolylineByFraction(
                        well.path,
                        ream.start01,
                        activeEnd01,
                      );
                      const doneWorldPts =
                        donePts.length >= 2
                          ? donePts
                              .map((p) => {
                                const wp = simPointToWorld(p, vbWidth);
                                return `${wp.x.toFixed(2)},${wp.y.toFixed(2)}`;
                              })
                              .join(' ')
                          : '';
                      const tipSim =
                        donePts.length > 0 ? donePts[donePts.length - 1] : targetPts[0];
                      const tipWorld = simPointToWorld(tipSim, vbWidth);
                      return (
                        <g className="tf-live-ream-well">
                          <polyline
                            points={targetWorldPts}
                            fill="none"
                            stroke="#fbbf24"
                            strokeWidth="3.5"
                            strokeDasharray="1.8 1.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            opacity="0.62"
                          />
                          {doneWorldPts && (
                            <polyline
                              points={doneWorldPts}
                              fill="none"
                              stroke="#fbbf24"
                              strokeWidth="3.2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              opacity="0.95"
                            />
                          )}
                          <g
                            className="tf-ream-bit"
                            transform={`translate(${tipWorld.x}, ${tipWorld.y})`}
                          >
                            <g className={isPaused ? '' : 'tf-drill-head-vibrate'}>
                              <circle
                                cx="0"
                                cy="0"
                                r="2.2"
                                fill="#fbbf24"
                                stroke="#081426"
                                strokeWidth="0.45"
                              />
                              <polygon
                                points="-2.5,0 0,-2.5 2.5,0 0,2.5"
                                fill="#fef08a"
                                stroke="#f97316"
                                strokeWidth="0.3"
                              />
                              <circle cx="-2.4" cy="-1.6" r="0.55" fill="#fef08a" className="tf-spark" />
                              <circle cx="2.4" cy="1.6" r="0.5" fill="#fb923c" className="tf-spark tf-spark-2" />
                            </g>
                          </g>
                        </g>
                      );
                    })()}
                    {/* Glowing rising lava meniscus front before reaching exit hole */}
                    {lavaFrontWorld && (
                      <circle
                        cx={lavaFrontWorld.x}
                        cy={lavaFrontWorld.y}
                        r="1.35"
                        fill="#fef08a"
                        stroke="#f97316"
                        strokeWidth="0.55"
                        className="tf-spark"
                      />
                    )}
                    {/* Branch collar or wellhead marker */}
                    {branchWorld ? (
                      <circle
                        cx={branchWorld.x}
                        cy={branchWorld.y}
                        r="1.35"
                        fill="#fbbf24"
                        stroke="#081426"
                        strokeWidth="0.4"
                      />
                    ) : (
                      headWorld && (
                        <circle
                          cx={headWorld.x}
                          cy={headWorld.y}
                          r="1.4"
                          fill={markerColor}
                          stroke="#081426"
                          strokeWidth="0.4"
                        />
                      )
                    )}
                    {/* Pipe-to-pipe connection collar */}
                    {connectWorld && (
                      <circle
                        cx={connectWorld.x}
                        cy={connectWorld.y}
                        r="1.35"
                        fill="#fbbf24"
                        stroke="#081426"
                        strokeWidth="0.4"
                        className="tf-pipe-connect-collar"
                      />
                    )}
                  </g>
                );
              })}

            {/* Live In-Progress Drilling Wells (Animated Drill Head + Sparks + Clear Offset Sign) */}
            {drillingWells.map((well) => {
              const progress =
                visualProgressMap[well.id] ?? well.drillProgress01 ?? 0;
              const drillHead = getDrillHeadStateAtProgress(
                well.path,
                activeParcel,
                progress,
              );
              const plannedWorldPts = well.path
                .map((p) => {
                  const wp = simPointToWorld(p, vbWidth);
                  return `${wp.x.toFixed(2)},${wp.y.toFixed(2)}`;
                })
                .join(' ');
              const completedWorldPts = drillHead.completedPoints
                .map((p) => {
                  const wp = simPointToWorld(p, vbWidth);
                  return `${wp.x.toFixed(2)},${wp.y.toFixed(2)}`;
                })
                .join(' ');
              const bitWorld = simPointToWorld(drillHead.position, vbWidth);

              const rad = (drillHead.angleDeg * Math.PI) / 180;
              const worldAngleDeg =
                (Math.atan2(
                  Math.sin(rad) * (WORLD_SUBSURFACE_SPAN / SIM_SUBSURFACE_SPAN),
                  Math.cos(rad) * (worldParcelWidth / 100),
                ) *
                  180) /
                Math.PI;

              // Offset badge >= 13 units horizontally + -4 vertically, flipping side near right edge
              const flipLeft = bitWorld.x > vbWidth - 42;
              const dirX = flipLeft ? -1 : 1;
              const badgeX = Math.max(
                worldParcelLeft + 6,
                Math.min(worldParcelRight - 6, bitWorld.x + dirX * 15),
              );
              const badgeY = Math.max(
                WORLD_SURFACE_Y + 3.2,
                Math.min(WORLD_BOTTOM_Y - 3, bitWorld.y - 4.5),
              );
              const leaderStartX = bitWorld.x + dirX * 2.4;
              const leaderStartY = bitWorld.y - 0.6;
              const leaderEndX = badgeX - dirX * 7.8;

              return (
                <g key={`drilling-${well.id}`} className="tf-live-drilling-well">
                  {/* Faint planned route */}
                  <polyline
                    points={plannedWorldPts}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="0.9"
                    strokeDasharray="1.6 1.4"
                    opacity="0.38"
                  />
                  {/* Cut borehole so far */}
                  {completedWorldPts && (
                    <polyline
                      points={completedWorldPts}
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth="1.65"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                  {/* Subtle leader line from drill bit to clear depth sign */}
                  <line
                    x1={leaderStartX}
                    y1={leaderStartY}
                    x2={leaderEndX}
                    y2={badgeY}
                    stroke="#38bdf8"
                    strokeWidth="0.28"
                    strokeDasharray="1 0.8"
                    opacity="0.68"
                  />
                  {/* Vibrating / Rotating Drill Head + Rock-Chip Sparks */}
                  <g
                    className="tf-drill-head"
                    transform={`translate(${bitWorld.x}, ${bitWorld.y}) rotate(${worldAngleDeg - 90})`}
                  >
                    <g className={isPaused ? '' : 'tf-drill-head-vibrate'}>
                      <polygon
                        points="-1.6,-1.8 1.6,-1.8 0,2.5"
                        fill={drillBitColor}
                        stroke="#081426"
                        strokeWidth="0.35"
                      />
                      <line x1="-1.2" y1="-0.8" x2="1.0" y2="0.4" stroke="#081426" strokeWidth="0.3" />
                      <circle cx="-2.1" cy="1.8" r="0.55" fill="#fbbf24" className="tf-spark" />
                      <circle cx="2.2" cy="1.5" r="0.5" fill="#f97316" className="tf-spark tf-spark-2" />
                      <circle cx="0.2" cy="3.1" r="0.45" fill="#fef08a" className="tf-spark" />
                    </g>
                  </g>
                  {/* Live depth & progress badge well clear of the drill bit */}
                  <g className="tf-drill-head-sign" transform={`translate(${badgeX}, ${badgeY})`}>
                    <rect
                      x="-8"
                      y="-2.3"
                      width="16"
                      height="4.4"
                      rx="1.2"
                      fill="#081426"
                      stroke="#38bdf8"
                      strokeWidth="0.35"
                      opacity="0.94"
                    />
                    <text
                      x="0"
                      y="0.6"
                      textAnchor="middle"
                      fill="#bae6fd"
                      fontSize="2.0"
                      fontWeight="900"
                      fontFamily="ui-monospace, monospace"
                    >
                      {drillHead.depthMeters}m·{Math.round(progress * 100)}%
                    </text>
                  </g>
                </g>
              );
            })}

            {/* Mid-Pipe Branch Snap Target Indicator */}
            {branchHoverTarget && (
              <g
                className="tf-branch-snap-indicator"
                transform={`translate(${simXToWorldX(branchHoverTarget.branchFromPoint.x, vbWidth)}, ${simYToWorldY(branchHoverTarget.branchFromPoint.y)})`}
              >
                <circle
                  cx="0"
                  cy="0"
                  r="3.1"
                  fill="rgba(56, 189, 248, 0.22)"
                  stroke="#fbbf24"
                  strokeWidth="0.55"
                  className="tf-branch-pulse"
                />
                <circle cx="0" cy="0" r="1.15" fill="#38bdf8" />
                <rect x="-5.5" y="-5.6" width="11" height="3" rx="0.8" fill="#081426" opacity="0.9" />
                <text
                  x="0"
                  y="-3.5"
                  textAnchor="middle"
                  fill="#fbbf24"
                  fontSize="1.9"
                  fontWeight="900"
                >
                  BRANCH
                </text>
              </g>
            )}

            {/* Pipe-to-Pipe Connect Snap Target Indicator */}
            {connectHoverTarget && (
              <g
                className="tf-connect-snap-indicator"
                transform={`translate(${simXToWorldX(connectHoverTarget.branchFromPoint.x, vbWidth)}, ${simYToWorldY(connectHoverTarget.branchFromPoint.y)})`}
              >
                <circle
                  cx="0"
                  cy="0"
                  r="3.1"
                  fill="rgba(34, 211, 238, 0.22)"
                  stroke="#fbbf24"
                  strokeWidth="0.55"
                  className="tf-branch-pulse"
                />
                <circle cx="0" cy="0" r="1.15" fill="#22d3ee" />
                <rect x="-6" y="-5.6" width="12" height="3" rx="0.8" fill="#081426" opacity="0.9" />
                <text
                  x="0"
                  y="-3.5"
                  textAnchor="middle"
                  fill="#67e8f9"
                  fontSize="1.9"
                  fontWeight="900"
                >
                  CONNECT
                </text>
              </g>
            )}

            {/* User Plotted Borehole Preview */}
            {!reamMode && resolvedPath.length >= 2 && (
              <g className="tf-planned-borehole">
                <polyline
                  points={polylineWorldPoints}
                  fill="none"
                  stroke={plotError ? '#ef4444' : '#38bdf8'}
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray="2.2 1.2"
                />
                {resolvedPath.map((pt, idx) => {
                  const wp = simPointToWorld(pt, vbWidth);
                  return (
                    <circle
                      key={`wp-${idx}`}
                      cx={wp.x}
                      cy={wp.y}
                      r={idx === 0 ? '1.35' : '0.95'}
                      fill={
                        idx === 0 && isBranchedStart
                          ? '#fbbf24'
                          : idx === resolvedPath.length - 1
                            ? '#fbbf24'
                            : '#e0f2fe'
                      }
                      stroke="#081426"
                      strokeWidth="0.35"
                    />
                  );
                })}
              </g>
            )}

            {/* Ream Hover Target & Draft Point A -> Point B Selection Overlay */}
            {reamHoverTarget && (
              <g
                className="tf-ream-hover-target"
                transform={`translate(${simXToWorldX(reamHoverTarget.point.x, vbWidth)}, ${simYToWorldY(reamHoverTarget.point.y)})`}
              >
                <circle
                  cx="0"
                  cy="0"
                  r="2.8"
                  fill="rgba(251, 191, 36, 0.2)"
                  stroke="#fbbf24"
                  strokeWidth="0.5"
                  className="tf-branch-pulse"
                />
                <circle cx="0" cy="0" r="1.1" fill="#fbbf24" />
              </g>
            )}

            {reamMode && reamDraft && (() => {
              const ptA = simPointToWorld(reamDraft.startPoint, vbWidth);
              const ptB = reamDraft.endPoint
                ? simPointToWorld(reamDraft.endPoint, vbWidth)
                : null;
              const draftSpanPts =
                reamTargetWell && reamDraft.end01 !== null
                  ? slicePolylineByFraction(
                      reamTargetWell.path,
                      reamDraft.start01,
                      reamDraft.end01,
                    )
                  : [];
              const draftWorldPts =
                draftSpanPts.length >= 2
                  ? draftSpanPts
                      .map((p) => {
                        const wp = simPointToWorld(p, vbWidth);
                        return `${wp.x.toFixed(2)},${wp.y.toFixed(2)}`;
                      })
                      .join(' ')
                  : '';
              const midSim =
                draftSpanPts.length > 0
                  ? draftSpanPts[Math.floor(draftSpanPts.length / 2)]
                  : reamDraft.endPoint ?? reamDraft.startPoint;
              const midWorld = simPointToWorld(midSim, vbWidth);
              const spanColor =
                isReamSpanTooShort || isReamAlreadyWidened || isReamUnaffordable
                  ? '#ef4444'
                  : '#22d3ee';

              return (
                <g className="tf-ream-draft-overlay">
                  {draftWorldPts && (
                    <polyline
                      points={draftWorldPts}
                      fill="none"
                      stroke={spanColor}
                      strokeWidth="3.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      opacity="0.86"
                    />
                  )}
                  <circle
                    cx={ptA.x}
                    cy={ptA.y}
                    r="1.9"
                    fill="#fbbf24"
                    stroke="#081426"
                    strokeWidth="0.45"
                  />
                  <text
                    x={ptA.x + 2.8}
                    y={ptA.y - 1.5}
                    fill="#fef08a"
                    fontSize="2.2"
                    fontWeight="900"
                  >
                    A
                  </text>
                  {ptB && (
                    <>
                      <circle
                        cx={ptB.x}
                        cy={ptB.y}
                        r="1.9"
                        fill={spanColor}
                        stroke="#081426"
                        strokeWidth="0.45"
                      />
                      <text
                        x={ptB.x + 2.8}
                        y={ptB.y - 1.5}
                        fill="#e0f2fe"
                        fontSize="2.2"
                        fontWeight="900"
                      >
                        B
                      </text>
                    </>
                  )}
                  {reamEstimate && (
                    <g
                      className="tf-ream-draft-badge"
                      transform={`translate(${Math.min(vbWidth - 22, midWorld.x + 6)}, ${Math.max(WORLD_SURFACE_Y + 4, midWorld.y - 3)})`}
                    >
                      <rect
                        x="-1"
                        y="-3.2"
                        width="21"
                        height="4.4"
                        rx="1.1"
                        fill="#081426"
                        stroke={spanColor}
                        strokeWidth="0.38"
                        opacity="0.94"
                      />
                      <text
                        x="9.5"
                        y="-0.3"
                        textAnchor="middle"
                        fill="#fef08a"
                        fontSize="2.0"
                        fontWeight="900"
                        fontFamily="ui-monospace, monospace"
                      >
                        €{reamEstimate.cost} · ×{reamEstimate.projectedMultiplier.toFixed(2)}
                      </text>
                    </g>
                  )}
                </g>
              );
            })()}

            {/* Hover Guide Preview Segment + Floating Drag -€cost Pill */}
            {(connectHoverTarget || (hoverPoint && hoverPoint.y > SURFACE_Y)) &&
              !scanTargetMode &&
              !moveRigMode &&
              !reamMode &&
              resolvedPath.length >= 1 &&
              !branchHoverTarget && (() => {
                const previewTarget = connectHoverTarget
                  ? connectHoverTarget.branchFromPoint
                  : hoverPoint!;
                const hx = simXToWorldX(previewTarget.x, vbWidth);
                const hy = simYToWorldY(previewTarget.y);
                const previewEst = estimateDrillCost(
                  activeParcel,
                  [...resolvedPath, previewTarget],
                  {
                    ...drillOptions,
                    snapEnabled: false,
                    snapToLayer: false,
                    parentWells: undefined,
                  },
                );
                return (
                  <g>
                    <line
                      x1={simXToWorldX(resolvedPath[resolvedPath.length - 1].x, vbWidth)}
                      y1={simYToWorldY(resolvedPath[resolvedPath.length - 1].y)}
                      x2={hx}
                      y2={hy}
                      stroke="#7dd3fc"
                      strokeWidth="0.65"
                      strokeDasharray="1.5 1.5"
                      opacity="0.52"
                    />
                    <g
                      className="tf-drag-cost-pill"
                      transform={`translate(${Math.min(vbWidth - 18, hx + 4)}, ${Math.max(SURFACE_Y + 4, hy - 3)})`}
                    >
                      <rect
                        x="-1"
                        y="-3.1"
                        width="14.5"
                        height="4.2"
                        rx="1.1"
                        fill="#081426"
                        stroke="#38bdf8"
                        strokeWidth="0.35"
                        opacity="0.92"
                      />
                      <text
                        x="6.2"
                        y="-0.3"
                        textAnchor="middle"
                        fill="#fde68a"
                        fontSize="2.2"
                        fontWeight="900"
                        fontFamily="ui-monospace, monospace"
                      >
                        −€{previewEst.cost}
                      </text>
                    </g>
                  </g>
                );
              })()}
          </g>

          {/* ==============================================================
              SURFACE HORIZON ROAD, BUILDINGS, EXIT VAT, DEPOT, RIG, VEHICLES
              ============================================================== */}

          {/* Full-Span Edge-to-Edge Surface Road connecting West Exchange <-> Parcel <-> East Exchange */}
          <rect x="0" y="15.8" width={vbWidth} height="1.9" fill="url(#liveRoadGrad)" />
          <line
            x1="2"
            y1="16.75"
            x2={vbWidth - 2}
            y2="16.75"
            stroke="#fbbf24"
            strokeWidth="0.25"
            strokeDasharray="2.2 1.8"
            opacity="0.6"
          />

          {/* Selectable Surface Entry Pads */}
          {SURFACE_PADS.map((pad) => {
            const padWorldX = simXToWorldX(pad.x, vbWidth);
            const isActivePad = !isBranchedStart && Math.abs(rigX - pad.x) < 6;
            const isRelocateTarget = moveRigMode && !isActivePad;
            return (
              <g
                key={pad.id}
                className="tf-world-clickable"
                data-pad-x={pad.x}
                onPointerDown={(ev) => {
                  ev.stopPropagation();
                  handleSelectSurfacePad(pad.x);
                }}
              >
                <rect
                  x={padWorldX - 3.6}
                  y={WORLD_SURFACE_Y - 0.9}
                  width="7.2"
                  height="1.9"
                  rx="0.5"
                  fill={isActivePad ? '#f59e0b' : isRelocateTarget ? '#0284c7' : '#334155'}
                  stroke={isActivePad ? '#fef08a' : isRelocateTarget ? '#38bdf8' : '#64748b'}
                  strokeWidth={isRelocateTarget ? '0.5' : '0.32'}
                />
              </g>
            );
          })}

          {/* LEFT (x=7.5): WEST RIM EXCHANGE BUILDING + TURMOIL VEHICLE WHEEL */}
          <g
            className="tf-market-exchange tf-market-exchange--west"
            transform={`translate(${WEST_EXCHANGE_WORLD_X}, 0)`}
          >
            <g
              className="tf-world-clickable"
              onPointerDown={(ev) => {
                ev.stopPropagation();
                if (scanTargetMode) {
                  dispatchScanAt(westHub.x);
                } else {
                  onSetDispatchPolicy?.('west');
                }
              }}
            >
              {/* Active target highlight */}
              {(westAllocation > 0 ||
                (autoTargetSide === 'west' && activePlant.dispatchPolicy !== 'hold')) && (
                <rect
                  x="-6.2"
                  y="4.5"
                  width="12.4"
                  height="13.2"
                  rx="1.5"
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="0.45"
                  strokeDasharray="1.5 1"
                  opacity="0.85"
                />
              )}
              {/* Trading tower & substation */}
              <rect x="-4.8" y="8" width="9.6" height="9.5" rx="0.9" fill="#162d4e" stroke="#38bdf8" strokeWidth="0.45" />
              <rect x="-3.4" y="6.2" width="6.8" height="2" rx="0.4" fill="#0f213a" stroke="#38bdf8" strokeWidth="0.3" />
              <line x1="0" y1="6.2" x2="0" y2="3.8" stroke="#bae6fd" strokeWidth="0.4" />
              <circle cx="0" cy="3.5" r="0.65" fill="#38bdf8" />
              {/* Windows */}
              <rect x="-3.5" y="10.2" width="2.4" height="2" rx="0.3" fill="#38bdf8" opacity="0.7" />
              <rect x="1.1" y="10.2" width="2.4" height="2" rx="0.3" fill="#fbbf24" opacity="0.7" />
              <rect x="-1.8" y="13.8" width="3.6" height="3.7" rx="0.3" fill="#081426" />
              {/* Live Price Tag & Trend Arrow */}
              <rect x="-5.4" y="0.6" width="10.8" height="4.2" rx="1.1" fill="#081426" stroke="#38bdf8" strokeWidth="0.38" />
              <text
                x="0"
                y="2.4"
                textAnchor="middle"
                fill="#94a3b8"
                fontSize="1.65"
                fontWeight="800"
              >
                WEST
              </text>
              <text
                x="0"
                y="4.2"
                textAnchor="middle"
                fill={trendColor(westHub.priceTrend)}
                fontSize="2.2"
                fontWeight="900"
                fontFamily="ui-monospace, monospace"
              >
                €{Math.round(westHub.currentPricePerMWh)} {trendArrow(westHub.priceTrend)}
              </text>
            </g>

            {/* Turmoil Vehicle Allocation Wheel right on West Exchange */}
            {renderExchangeWheelSvg('west', westAllocation, '#38bdf8')}
          </g>

          {/* RIGHT (x=vbWidth - 7.5): EAST BASIN EXCHANGE BUILDING + TURMOIL VEHICLE WHEEL */}
          <g
            className="tf-market-exchange tf-market-exchange--east"
            transform={`translate(${eastExchangeWorldX}, 0)`}
          >
            <g
              className="tf-world-clickable"
              onPointerDown={(ev) => {
                ev.stopPropagation();
                if (scanTargetMode) {
                  dispatchScanAt(eastHub.x);
                } else {
                  onSetDispatchPolicy?.('east');
                }
              }}
            >
              {(eastAllocation > 0 ||
                (autoTargetSide === 'east' && activePlant.dispatchPolicy !== 'hold')) && (
                <rect
                  x="-6.2"
                  y="4.5"
                  width="12.4"
                  height="13.2"
                  rx="1.5"
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="0.45"
                  strokeDasharray="1.5 1"
                  opacity="0.85"
                />
              )}
              <rect x="-4.8" y="8" width="9.6" height="9.5" rx="0.9" fill="#1e293b" stroke="#f59e0b" strokeWidth="0.45" />
              <rect x="-3.4" y="6.2" width="6.8" height="2" rx="0.4" fill="#0f213a" stroke="#f59e0b" strokeWidth="0.3" />
              <line x1="0" y1="6.2" x2="0" y2="3.8" stroke="#fde68a" strokeWidth="0.4" />
              <circle cx="0" cy="3.5" r="0.65" fill="#fbbf24" />
              <rect x="-3.5" y="10.2" width="2.4" height="2" rx="0.3" fill="#fb923c" opacity="0.8" />
              <rect x="1.1" y="10.2" width="2.4" height="2" rx="0.3" fill="#fbbf24" opacity="0.7" />
              <rect x="-1.8" y="13.8" width="3.6" height="3.7" rx="0.3" fill="#081426" />
              <rect x="-5.4" y="0.6" width="10.8" height="4.2" rx="1.1" fill="#081426" stroke="#f59e0b" strokeWidth="0.38" />
              <text
                x="0"
                y="2.4"
                textAnchor="middle"
                fill="#94a3b8"
                fontSize="1.65"
                fontWeight="800"
              >
                EAST
              </text>
              <text
                x="0"
                y="4.2"
                textAnchor="middle"
                fill={trendColor(eastHub.priceTrend)}
                fontSize="2.2"
                fontWeight="900"
                fontFamily="ui-monospace, monospace"
              >
                €{Math.round(eastHub.currentPricePerMWh)} {trendArrow(eastHub.priceTrend)}
              </text>
            </g>

            {/* Turmoil Vehicle Allocation Wheel right on East Exchange */}
            {renderExchangeWheelSvg('east', eastAllocation, '#f59e0b')}
          </g>

          {/* CENTER-LEFT: LOCAL DEPOT SILO + LOADING DOCK (Only rendered once built) */}
          {hasDepot && (
            <g className="tf-thermal-depot-silo" transform={`translate(${depotWorldX}, 0)`}>
              {/* Low surface manifold pipe to depot loading zone */}
              <line
                x1="3.6"
                y1="16.4"
                x2={simXToWorldX(activePlant.depotX, vbWidth) - depotWorldX}
                y2="16.4"
                stroke="#f97316"
                strokeWidth="0.5"
                opacity="0.75"
              />
              <rect x="3.9" y="13.8" width="1.6" height="3.7" rx="0.3" fill="#334155" stroke="#fbbf24" strokeWidth="0.25" />

              {/* Silo body */}
              <rect
                x="-3.6"
                y="6.2"
                width="7.2"
                height="11.3"
                rx="1.2"
                fill="#0f213a"
                stroke={isDepotOverflowing ? '#ef4444' : '#f97316'}
                strokeWidth={isDepotOverflowing ? '0.6' : '0.45'}
              />
              {/* Animated glowing orange fill bar */}
              {depotFill01 > 0.01 && (
                <rect
                  x="-2.8"
                  y={16.8 - depotFill01 * 9.6}
                  width="5.6"
                  height={depotFill01 * 9.6}
                  rx="0.6"
                  fill="url(#depotFillGrad)"
                />
              )}
              <line x1="-2.8" y1="10" x2="2.8" y2="10" stroke="#081426" strokeWidth="0.25" opacity="0.55" />
              <line x1="-2.8" y1="13.4" x2="2.8" y2="13.4" stroke="#081426" strokeWidth="0.25" opacity="0.55" />
              {/* TH / capacity badge */}
              <rect
                x="-6.4"
                y="1.6"
                width="12.8"
                height="3.8"
                rx="1"
                fill="#081426"
                stroke={isDepotOverflowing ? '#ef4444' : '#f97316'}
                strokeWidth="0.35"
              />
              <text
                x="0"
                y="3.3"
                textAnchor="middle"
                fill={isDepotOverflowing ? '#fecaca' : '#fed7aa'}
                fontSize="1.6"
                fontWeight="800"
              >
                {isDepotOverflowing ? '⚠ FULL!' : `DEPOT L${activePlant.depotLevel}`}
              </text>
              <text
                x="0"
                y="4.85"
                textAnchor="middle"
                fill="#ffffff"
                fontSize="1.85"
                fontWeight="900"
                fontFamily="ui-monospace, monospace"
              >
                {Math.round(depotStoredTH)}/{Math.round(depotCapacityTH)}
              </text>
            </g>
          )}

          {/* DRILL EXIT HOLE BUFFER VAT (anchored to wellheadX) */}
          <g className="tf-wellhead-buffer-vat">
            {/* Collar & riser manifold connecting wellheadX to Buffer Vat */}
            <path
              d={`M ${wellheadWorldX} ${WORLD_SURFACE_Y} L ${wellheadWorldX} 14.8 L ${vatWorldX} 14.8`}
              fill="none"
              stroke="#fb923c"
              strokeWidth="0.65"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {activeWellheads.map((hole) => {
              const holeWorldX = simXToWorldX(hole.x, vbWidth);
              const holeFloodTimer = Math.max(0, hole.floodTimerSec ?? 0);
              const holeFloodMax = Math.max(1, hole.floodMaxSec ?? floodMaxSec);
              const holeFlooding = Boolean(hole.isLavaFlooding);
              const holeProgress01 = Math.min(1, holeFloodTimer / holeFloodMax);
              return (
                <g key={hole.id}>
                  <circle
                    cx={holeWorldX}
                    cy={WORLD_SURFACE_Y - 0.3}
                    r="1.1"
                    fill={hole.bufferTH > 0 ? '#fbbf24' : '#64748b'}
                    stroke="#081426"
                    strokeWidth="0.35"
                  />
                  {(holeFloodTimer > 0.01 || holeFlooding) && (
                    <g className="tf-wellhead-flood-group">
                      <ellipse
                        className={holeFlooding ? 'tf-lava-flood-pool is-flooding' : 'tf-lava-flood-pool'}
                        cx={holeWorldX}
                        cy={WORLD_SURFACE_Y - 0.15}
                        rx={2.2 + holeProgress01 * (holeFlooding ? 7.5 : 4.0)}
                        ry={0.85 + holeProgress01 * (holeFlooding ? 1.5 : 0.7)}
                        fill="url(#exitVatFillGrad)"
                        stroke="#fef08a"
                        strokeWidth="0.32"
                      />
                      {holeFlooding && (
                        <g className="tf-lava-flood-spray">
                          <circle cx={holeWorldX - 1.6} cy={WORLD_SURFACE_Y - 1.9} r="0.6" fill="#fef08a" />
                          <circle cx={holeWorldX + 1.5} cy={WORLD_SURFACE_Y - 2.3} r="0.55" fill="#fb923c" />
                          <circle cx={holeWorldX + 0.2} cy={WORLD_SURFACE_Y - 2.8} r="0.5" fill="#fde047" />
                        </g>
                      )}
                      <g
                        className={holeFlooding ? 'tf-lava-flood-clock is-flooding' : 'tf-lava-flood-clock'}
                        transform={`translate(${holeWorldX}, 10.6)`}
                      >
                        {(() => {
                          const r = 2.9;
                          const circ = 2 * Math.PI * r;
                          const dashOffset = circ * (1 - holeProgress01);
                          return (
                            <>
                              <circle
                                cx="0"
                                cy="0"
                                r={r}
                                fill="#081426"
                                stroke="#334155"
                                strokeWidth="0.7"
                              />
                              <circle
                                cx="0"
                                cy="0"
                                r={r}
                                fill="none"
                                stroke={holeFlooding ? '#ef4444' : '#f97316'}
                                strokeWidth="0.75"
                                strokeDasharray={circ}
                                strokeDashoffset={dashOffset}
                                strokeLinecap="round"
                                transform="rotate(-90)"
                              />
                              <text
                                x="0"
                                y="0.7"
                                textAnchor="middle"
                                fill={holeFlooding ? '#fecaca' : '#fef08a'}
                                fontSize={holeFlooding ? '1.35' : '1.6'}
                                fontWeight="900"
                                fontFamily="ui-monospace, monospace"
                              >
                                {holeFlooding ? 'FLOOD!' : `${holeFloodTimer.toFixed(1)}s`}
                              </text>
                            </>
                          );
                        })()}
                      </g>
                    </g>
                  )}
                </g>
              );
            })}
            <g transform={`translate(${vatWorldX}, 0)`}>
              {/* Vat cylinder */}
              <rect
                x="-3.1"
                y="7.8"
                width="6.2"
                height="9.6"
                rx="1.1"
                fill="#0f213a"
                stroke={isWellheadOverflowing ? '#ef4444' : '#fbbf24'}
                strokeWidth={isWellheadOverflowing ? '0.55' : '0.42'}
              />
              {wellheadFill01 > 0.01 && (
                <rect
                  x="-2.4"
                  y={16.7 - wellheadFill01 * 8.1}
                  width="4.8"
                  height={wellheadFill01 * 8.1}
                  rx="0.6"
                  fill="url(#exitVatFillGrad)"
                />
              )}
              <line x1="-2.4" y1="11.2" x2="2.4" y2="11.2" stroke="#081426" strokeWidth="0.22" opacity="0.55" />
              <line x1="-2.4" y1="14.0" x2="2.4" y2="14.0" stroke="#081426" strokeWidth="0.22" opacity="0.55" />
              {/* Exit Buffer Readout */}
              <rect
                x="-5.8"
                y="2.9"
                width="11.6"
                height="3.8"
                rx="0.95"
                fill="#081426"
                stroke={isWellheadOverflowing ? '#ef4444' : '#fbbf24'}
                strokeWidth="0.34"
              />
              <text
                x="0"
                y="4.5"
                textAnchor="middle"
                fill={isWellheadOverflowing ? '#fecaca' : '#fde68a'}
                fontSize="1.5"
                fontWeight="800"
              >
                {isWellheadOverflowing ? 'EXIT FULL!' : 'EXIT VAT'}
              </text>
              <text
                x="0"
                y="6.05"
                textAnchor="middle"
                fill="#ffffff"
                fontSize="1.8"
                fontWeight="900"
                fontFamily="ui-monospace, monospace"
              >
                {Math.round(wellheadBufferTH)}/{Math.round(wellheadCapacityTH)}
              </text>
            </g>
          </g>

          {/* DRILLING RIG DERRICK (tracks active rigWorldX, compact footprint) */}
          <g className="tf-surface-rig" transform={`translate(${rigWorldX - 4.0}, 4.8)`}>
            <polygon
              points="3.2,12.7 1,1.2 5.4,1.2"
              fill="#94a3b8"
              stroke="#1e293b"
              strokeWidth="0.35"
            />
            <line x1="1.6" y1="5" x2="4.8" y2="5" stroke="#1e293b" strokeWidth="0.32" />
            <line x1="2.1" y1="9" x2="4.3" y2="9" stroke="#1e293b" strokeWidth="0.32" />
            <rect
              x="4.8"
              y="7.4"
              width="3.8"
              height="4.6"
              rx="0.6"
              fill="#e2e8f0"
              stroke="#334155"
              strokeWidth="0.32"
            />
            <rect x="5.6" y="8.4" width="2.2" height="1.8" rx="0.3" fill="#38bdf8" />
            {/* Tracks */}
            <rect x="0.3" y="11.8" width="8.4" height="1.4" rx="0.6" fill="#0f172a" stroke="#64748b" strokeWidth="0.28" />
            {drillingWells.length > 0 && (
              <circle cx="3.2" cy="1.1" r="0.85" fill="#fbbf24" className="tf-spark" />
            )}
          </g>

          {/* TRANSPORT VEHICLES (plant.rovers) driving along surface road (queued cleanly per wellhead spout) */}
          {(() => {
            const spoutRoverByHoleId = new Map<string, string>();
            const slotCounterByHoleId = new Map<string, number>();

            for (const hole of activeWellheads) {
              const idleHere = activePlant.rovers.filter(
                (r) =>
                  r.state === 'idle' &&
                  Math.abs(r.x - hole.x) <= 0.15 &&
                  !(r.duty === 'depot' && (!hasDepot || depotStoredTH >= depotCapacityTH - 1e-6)),
              );
              const firstSpout =
                idleHere.length > 0
                  ? idleHere.reduce((best, curr) => (curr.cargoTH > best.cargoTH ? curr : best), idleHere[0])
                  : undefined;
              if (firstSpout) {
                spoutRoverByHoleId.set(hole.id, firstSpout.id);
              }
              slotCounterByHoleId.set(hole.id, 1);
            }

            return activePlant.rovers.map((rover: TransportRoverEntity, idx: number) => {
              const matchedHole = activeWellheads.find(
                (h) => rover.state === 'idle' && Math.abs(rover.x - h.x) <= 0.15,
              );
              const matchedHoleWorldX = matchedHole
                ? simXToWorldX(matchedHole.x, vbWidth)
                : wellheadWorldX;
              const queueDir = matchedHoleWorldX > vbWidth * 0.35 ? -1 : 1;
              const baseWorldX = roverSimXToWorldX(rover.x, vbWidth, westHub.x, eastHub.x);
              let roverWorldX = baseWorldX;
              if (matchedHole) {
                const spoutOwner = spoutRoverByHoleId.get(matchedHole.id);
                if (spoutOwner && rover.id !== spoutOwner) {
                  const slot = slotCounterByHoleId.get(matchedHole.id) ?? 1;
                  slotCounterByHoleId.set(matchedHole.id, slot + 1);
                  const offsetX = queueDir * 6.8 * slot;
                  roverWorldX = Math.max(
                    worldParcelLeft + 4,
                    Math.min(worldParcelRight - 4, matchedHoleWorldX + offsetX),
                  );
                }
              }
              const laneY = 14.5 + (idx % 2) * 0.45;
              const hasCargo = rover.cargoTH > 0;
              const targetPullX =
                rover.state === 'returning' && rover.routeRole === 'depot_to_market'
                  ? activePlant.depotX
                  : rover.targetWellheadX ?? wellheadX;
              const facingRight =
                rover.state === 'outbound'
                  ? activePlant.markets[rover.targetSide].x >= rover.x
                  : rover.state === 'to_depot_store' || rover.state === 'to_depot_load'
                    ? activePlant.depotX >= rover.x
                    : matchedHole
                      ? queueDir < 0
                      : targetPullX >= rover.x;
              const beaconColor = dutyBadgeColor(rover.duty);

              const cargoWidth =
                2.6 * Math.max(0.18, Math.min(1, rover.cargoTH / Math.max(1, rover.capacityTH)));
              const cargoBayX = facingRight ? -3.2 : -0.2;
              const cargoCanisterX = facingRight ? -2.8 : 2.8 - cargoWidth;
              const cabX = facingRight ? 0.2 : -2.6;
              const windowX = facingRight ? 1.2 : -2.3;
              const beaconX = facingRight ? 0.9 : -0.9;
              const wheelRearX = facingRight ? -1.9 : 1.9;
              const wheelFrontX = facingRight ? 1.5 : -1.5;

              return (
                <g
                  key={rover.id}
                  className="tf-surface-rover"
                  transform={`translate(${roverWorldX}, ${laneY})`}
                >
                  {/* Cargo bay */}
                  <rect
                    x={cargoBayX}
                    y="-1.1"
                    width="3.4"
                    height="2.1"
                    rx="0.4"
                    fill="#334155"
                    stroke="#94a3b8"
                    strokeWidth="0.25"
                  />
                  {/* Glowing orange thermal canister scaled to cargo fraction */}
                  {hasCargo && (
                    <rect
                      x={cargoCanisterX}
                      y="-1.8"
                      width={cargoWidth}
                      height="1.2"
                      rx="0.35"
                      fill="#f97316"
                      stroke="#fef08a"
                      strokeWidth="0.25"
                    />
                  )}
                  {/* Cab */}
                  <rect
                    x={cabX}
                    y="-1.5"
                    width="2.4"
                    height="2.5"
                    rx="0.5"
                    fill="#f59e0b"
                    stroke="#fef3c7"
                    strokeWidth="0.25"
                  />
                  <rect x={windowX} y="-1.1" width="1.1" height="1" rx="0.2" fill="#0f172a" />
                  {/* Duty beacon */}
                  <circle cx={beaconX} cy="-1.75" r="0.42" fill={beaconColor} />
                  {/* Round Wheels */}
                  <circle cx={wheelRearX} cy="1.35" r="0.62" fill="#0f172a" stroke="#cbd5e1" strokeWidth="0.24" />
                  <circle cx={wheelFrontX} cy="1.35" r="0.62" fill="#0f172a" stroke="#cbd5e1" strokeWidth="0.24" />
                </g>
              );
            });
          })()}

          {/* SCAN CARS (plant.scanCars) driving/scanning/patrolling (only rendered while active) */}
          {activeScanCars.map((car: ScanCarEntity) => {
            const safeCarX = Number.isFinite(car.x) ? Math.max(4, Math.min(96, car.x)) : 50;
            const facingLeft = car.patrolDir < 0;
            const cabX = facingLeft ? -2.5 : 0.4;
            const mastPath = facingLeft
              ? 'M 2.2 -0.6 L 1.2 -2 L 0.2 -0.6'
              : 'M -2.2 -0.6 L -1.2 -2 L -0.2 -0.6';
            const beaconX = facingLeft ? 1.2 : -1.2;
            const beaconFill =
              car.state === 'scanning'
                ? '#4ade80'
                : car.state === 'idle'
                  ? '#fbbf24'
                  : '#38bdf8';
            return (
              <g
                key={car.id}
                className="tf-surface-scan-car"
                transform={`translate(${simXToWorldX(safeCarX, vbWidth)}, 13.8)`}
              >
                <rect
                  x="-3.2"
                  y="-0.6"
                  width="6.4"
                  height="2.1"
                  rx="0.6"
                  fill="#0284c7"
                  stroke="#bae6fd"
                  strokeWidth="0.32"
                />
                <rect x={cabX} y="-1.4" width="2.1" height="1.2" rx="0.3" fill="#e0f2fe" />
                <path d={mastPath} fill="none" stroke="#fbbf24" strokeWidth="0.38" />
                <circle cx={beaconX} cy="-2.1" r="0.55" fill={beaconFill} />
                <circle cx="-1.8" cy="1.75" r="0.6" fill="#0f172a" stroke="#94a3b8" strokeWidth="0.24" />
                <circle cx="1.8" cy="1.75" r="0.6" fill="#0f172a" stroke="#94a3b8" strokeWidth="0.24" />
              </g>
            );
          })}

          {/* Floating -$ Spillover Minus-Credit Popups over Flooding Drill Holes */}
          {penaltyPopups.map((pop) => {
            const popWorldX = simXToWorldX(pop.x, vbWidth);
            return (
              <g key={pop.id} transform={`translate(${popWorldX}, 5.2)`}>
                <g className="tf-cash-pop">
                  <rect
                    x="-4.6"
                    y="-2.4"
                    width="9.2"
                    height="3.2"
                    rx="1"
                    fill="#7f1d1d"
                    stroke="#f87171"
                    strokeWidth="0.3"
                  />
                  <text
                    x="0"
                    y="-0.1"
                    textAnchor="middle"
                    fill="#fecaca"
                    fontSize="2.1"
                    fontWeight="900"
                    fontFamily="ui-monospace, monospace"
                  >
                    {pop.label}
                  </text>
                </g>
              </g>
            );
          })}

          {/* Floating +$ Diamond Bonus Popups when drilling a diamond vein */}
          {diamondPopups.map((pop) => {
            const popWorldX = simXToWorldX(pop.x, vbWidth);
            const popWorldY = simYToWorldY(pop.y);
            return (
              <g
                key={pop.id}
                transform={`translate(${popWorldX}, ${popWorldY - 4})`}
              >
                <g className="tf-cash-pop">
                  <rect
                    x="-6.2"
                    y="-2.6"
                    width="12.4"
                    height="3.5"
                    rx="1.1"
                    fill="#083344"
                    stroke="#22d3ee"
                    strokeWidth="0.35"
                  />
                  <text
                    x="0"
                    y="-0.15"
                    textAnchor="middle"
                    fill="#67e8f9"
                    fontSize="2.1"
                    fontWeight="900"
                    fontFamily="ui-monospace, monospace"
                  >
                    {`💎 ${pop.label}`}
                  </text>
                </g>
              </g>
            );
          })}

          {/* Floating +$ Revenue Popups on Rover Arrival */}
          {cashPopups.map((pop) => {
            const popX =
              pop.side === 'west' ? WEST_EXCHANGE_WORLD_X : eastExchangeWorldX;
            return (
              <g
                key={pop.id}
                transform={`translate(${popX}, 6.5)`}
              >
                <g className="tf-cash-pop">
                  <rect
                    x="-4.8"
                    y="-2.4"
                    width="9.6"
                    height="3.2"
                    rx="1"
                    fill="#14532d"
                    stroke="#4ade80"
                    strokeWidth="0.3"
                  />
                  <text
                    x="0"
                    y="-0.1"
                    textAnchor="middle"
                    fill="#4ade80"
                    fontSize="2.2"
                    fontWeight="900"
                    fontFamily="ui-monospace, monospace"
                  >
                    {pop.label}
                  </text>
                </g>
              </g>
            );
          })}
        </svg>

        {showTutorial && !localTutorialDismissed && (
          <div className="tf-tutorial-card" role="dialog" aria-label={isDe ? 'Schicht-Einführung' : 'First-Shift Holotutorial'}>
            <div className="tf-tutorial-card-head">
              <span>{isDe ? '🛰 Holo-Briefing' : '🛰 First-Shift Holotutorial'}</span>
              <button
                type="button"
                className="tf-dock-pill tf-dock-pill--quiet"
                onClick={() => {
                  setLocalTutorialDismissed(true);
                  onDismissTutorial?.();
                }}
              >
                {isDe ? 'Tutorial überspringen' : 'Skip Tutorial'}
              </button>
            </div>
            <span>
              {isDe
                ? '1) Scan-Auto (Q) senden · 2) Ins Lavafeld bohren · 3) Links/Rechts-Räder steuern Transporter · Hotkeys: Space/1-3/Q/M/T/Z/F.'
                : '1) Send Scan Car (Q) · 2) Drill into lava bubble · 3) Dial Left/Right exchange wheels · Hotkeys: Space/1-3/Q/M/T/Z/F.'}
            </span>
          </div>
        )}
      </div>

      {loanModalOpen && (
        <div className="tf-loan-modal-backdrop" role="dialog" aria-modal="true" aria-label={isDe ? 'Orbital-Kreditterminal' : 'Orbital Credit Terminal'}>
          <div className="tf-loan-modal">
            <h2>💳 {isDe ? 'Orbital-Kreditterminal' : 'Orbital Credit Terminal'}</h2>
            <p>
              {isDe
                ? `Notfall-Liquidität aufnehmen (+${Math.round(loanInterestRate * 100)}% Zinsen beim Schichtabschluss). Aktuelle Schuld: €${Math.round(debtPrincipal)} / €${Math.round(loanLimit)}.`
                : `Draw emergency shift credit (+${Math.round(loanInterestRate * 100)}% interest settled at round end). Current debt: €${Math.round(debtPrincipal)} / €${Math.round(loanLimit)}.`}
            </p>
            <div className="tf-loan-actions">
              {ORBITAL_LOAN_DEFAULTS.increments.map((amt) => {
                const disabled = debtPrincipal + localLoanAmount + amt > loanLimit;
                return (
                  <button
                    key={amt}
                    type="button"
                    className="tf-btn tf-btn--cta"
                    disabled={disabled}
                    onClick={() => handleBorrowLoan(amt)}
                  >
                    +€{amt} {isDe ? 'Kredit' : 'Loan'}
                  </button>
                );
              })}
              <button
                type="button"
                className="tf-btn tf-btn--quiet"
                onClick={() => setLoanModalOpen(false)}
              >
                {isDe ? 'Schließen' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
