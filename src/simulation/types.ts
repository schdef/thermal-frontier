import type { GeologyLayerType, ParcelBiome } from './constants';

export interface Point {
  x: number;
  y: number;
}

export type PipeTypeId = 'basic' | 'insulated' | 'highPressure' | 'return';

export interface GeologyLayer {
  type: GeologyLayerType;
  top: number;
  bottom: number;
  hardness: number;
  name?: string;
  depthStartMeters?: number;
  depthEndMeters?: number;
  color?: string;
  thermalConductivity?: number;
}

export interface Aquifer {
  id: string;
  center: Point;
  radiusX: number;
  radiusY: number;
  depthMeters: number;
  waterVolume: number;
  hazardLevel: 'low' | 'moderate' | 'high';
}

export type FaultSeverity = 'minor' | 'major' | 'critical';

/** Subsurface fault line or rock obstacle encountered during directional drilling. */
export interface FaultObstacle {
  id: string;
  start: Point;
  end: Point;
  thickness: number;
  depthMeters: number;
  severity: FaultSeverity;
  costPenalty: number;
  blocksDrilling: boolean;
  label: string;
  revealed?: boolean;
}

/** Approximate surface-level fault marker discoverable during Surface Survey. */
export interface FaultHint {
  id: string;
  faultId: string;
  position: Point;
  severity: FaultSeverity;
  label: string;
}

export interface MineralDeposit {
  id: string;
  type: 'lithium' | 'quartz' | 'silica' | 'rare-earth' | 'copper' | 'diamond';
  name: string;
  /** Subsurface position (x: 0..100, y: 0..100 depth axis). */
  position: Point;
  /** Top-down surface coordinates (x: 0..100, y: 0..100) for surface survey scans. */
  surfacePosition?: Point;
  depthMeters: number;
  abundance: number;
  value: number;
  /** Instant cash bonus awarded when a borehole drills into this diamond vein ($1,000 or $2,000). */
  bonusCash?: number;
  /** Well ID that claimed this vein's one-time drilling bonus. */
  claimedByWellId?: string;
  depletedAmount?: number;
}

export interface StableGroundZone {
  id: string;
  x: number;
  y?: number;
  width: number;
  height?: number;
  stabilityScore: number;
  label: string;
}

export interface ThermalHotspot {
  id: string;
  position: Point;
  surfaceTemperature: number;
  intensity: number;
  type: 'vent' | 'fumarole' | 'thermal-anomaly';
}

export interface WaterPoolFeature {
  id: string;
  position: Point;
  radius: number;
  depthHintMeters: number;
}

/** Approximate thermal anomaly hint revealed by surface survey without exposing hidden reservoirs. */
export interface ThermalZoneHint {
  id: string;
  center: Point;
  radius: number;
  intensityLabel: 'low' | 'medium' | 'high';
  approxTempRangeC: [number, number];
}

export interface ParcelSurfaceFeatures {
  hotspots: ThermalHotspot[];
  mineralHints: MineralDeposit[];
  faultMarkers: FaultHint[];
  stableZones: StableGroundZone[];
  waterPools: WaterPoolFeature[];
}

export interface RoverScanResult {
  scanPosition: Point;
  radius: number;
  hotspotsFound: ThermalHotspot[];
  mineralsFound: MineralDeposit[];
  stableGroundFound: StableGroundZone[];
  faultHintsFound?: FaultHint[];
  timestamp: number;
}

/** Surface survey scan record; never exposes exact hidden Reservoir coordinates or heat inventory. */
export interface SurveyScanRecord {
  id: string;
  parcelId: string;
  center: Point;
  radius: number;
  cost: number;
  timestamp: number;
  revealedHotspots: ThermalHotspot[];
  revealedMinerals: MineralDeposit[];
  revealedFaultHints: FaultHint[];
  revealedStableZones: StableGroundZone[];
  approximateThermalZones: ThermalZoneHint[];
  coveragePercent: number;
}

export interface Reservoir {
  id: string;
  center: Point;
  radius: number;
  /** Baseline temperature when untapped; used to compute depletion cooling without dt compounding. */
  initialTemperature?: number;
  temperature: number;
  pressure: number;
  flowPotential: number;
  maxExtractionRate?: number;
  remainingHeat: number;
  initialHeat: number;
  name?: string;
  type?: 'magma' | 'hydrothermal' | 'deep-mantle';
  depthMeters?: number;
}

export interface ParcelPublicClues {
  surfaceTemperature: number;
  marketDistance: number;
  visibleFissures: number;
  estimatedThermalPurity?: number;
  subsurfaceDescription?: string;
  riskFactor?: 'low' | 'moderate' | 'high' | 'extreme';
  surfaceHeatSignal?: 'low' | 'moderate' | 'high';
  mineralHint?: string;
  stabilityHint?: 'unstable' | 'moderate' | 'stable';
}

export interface DrilledFieldHistoryEntry {
  cellIndex: number;
  col: number;
  row: number;
  roundDrilled: number;
  drilledBy: 'player' | 'rival';
  lavaFieldCount: number;
  potentialCredits: number;
  earnedCredits?: number;
}

export interface Parcel {
  id: string;
  name?: string;
  planetId?: string;
  biome?: ParcelBiome;
  mapPosition?: { col: number; row: number; cellIndex: number };
  thermalBeltScore?: number;
  alreadyDrilled?: boolean;
  previousRoundInfo?: DrilledFieldHistoryEntry;
  publicClues: ParcelPublicClues;
  surfaceFeatures?: ParcelSurfaceFeatures;
  layers: GeologyLayer[];
  reservoirs: Reservoir[];
  aquifers?: Aquifer[];
  faults?: FaultObstacle[];
  minerals?: MineralDeposit[];
  stableGround?: StableGroundZone[];
  hotspots?: ThermalHotspot[];
  roverScans?: RoverScanResult[];
}

export type BidderId = 'player' | 'rival-1' | 'rival-2' | 'rival-3' | string;

export type RivalPersonality = 'aggressive' | 'analytical' | 'opportunist';

export interface RivalBidderInfo {
  id: BidderId;
  name: string;
  budget: number;
  maxBid: number;
  aggressiveness: number;
}

export interface RivalCompany extends RivalBidderInfo {
  color: string;
  emblem: string;
  personality: RivalPersonality;
  startingBudget: number;
  preferredBiomes: ParcelBiome[];
  riskTolerance: number;
  maxSpendMultiplier: number;
}

export interface AuctionBidEvent {
  bidderId: BidderId;
  amount: number;
  timeRemainingSeconds: number;
}

export interface AuctionState {
  parcelId: string;
  status: 'open' | 'won' | 'lost' | 'ended';
  openingBid: number;
  minimumIncrement: number;
  currentBid: number;
  highBidder: BidderId | null;
  nextMinimumBid: number;
  bidStep?: number;
  /** Escrow/committed bid amount per bidder so outbid amounts are refunded cleanly. */
  committedByBidder?: Record<BidderId, number>;
  timeRemainingSeconds: number;
  extensionCount?: number;
  antiSnipeExtensionSeconds?: number;
  lastBidTimeRemaining?: number;
  /** Remaining-seconds timestamp of the most recent bid (for pacing/cooldowns). */
  lastBidAtRemainingSeconds?: number;
  /** Per-rival remaining cooldown seconds before that rival can bid again on this parcel. */
  rivalCooldowns?: Record<string, number>;
  /** Tracks which parcel each company/bidder has already won/assigned (1-parcel-per-company rule). */
  assignedParcelByCompany?: Record<BidderId, string>;
  activeBidders: BidderId[];
  withdrawnBidders: BidderId[];
  playerBudget: number;
  rivalBudgets: number[];
  rivalMaxBids: number[];
  rivals?: RivalCompany[] | RivalBidderInfo[];
  winnerId?: BidderId | null;
  finalPrice?: number | null;
  bidHistory?: AuctionBidEvent[];
}

export interface SurveyResult {
  type: 'surface-scanner' | 'deep-probe' | 'rover-scan';
  cost: number;
  revealed: string[];
  uncertainty: number;
  temperatureRange?: [number, number];
  pressureRange?: [number, number];
  exactReservoirInventory?: number;
  hotspots?: ThermalHotspot[];
  minerals?: MineralDeposit[];
  stableGround?: StableGroundZone[];
  faultHints?: FaultHint[];
  approximateThermalZones?: ThermalZoneHint[];
  coordinates?: Point;
  strataHint?: string;
  aquiferHazard?: string;
}

export type WellStatus = 'planned' | 'drilling' | 'active' | 'dry' | 'depleted' | 'blocked';

export type EchoPingKind = 'thermal' | 'mineral' | 'fault';

/** Approximate subsurface echo ping returned by the drilling-scene Scan Car (never leaks exact reservoir coords/IDs). */
export interface EchoPing {
  id: string;
  targetId?: string;
  kind: EchoPingKind;
  approxX: number;
  approxY: number;
  radius: number;
  strength: number;
  scanCount?: number;
  confidence?: number;
  tempBand?: string;
  label?: string;
}

export interface EchoScanRecord {
  id: string;
  parcelId: string;
  scanX: number;
  radiusX: number;
  cost: number;
  timestamp: number;
  pings: EchoPing[];
}

export interface DrillSpeedTier {
  level: number;
  name: string;
  speedMultiplier: number;
  upgradeCost: number;
  description: string;
}

export interface DepotUpgradeTier {
  level: number;
  name: string;
  storageCapacityTH: number;
  upgradeCost: number;
  description: string;
}

export interface RoverUpgradeTier {
  level: number;
  name: string;
  capacityTH: number;
  speedUnitsPerSec: number;
  upgradeCost: number;
  description: string;
}

export type ScanCarState = 'driving' | 'scanning' | 'idle';

/** Free-roaming or dispatchable surface seismic/echo scan car entity. */
export interface ScanCarEntity {
  id: string;
  x: number;
  targetX: number;
  state: ScanCarState;
  patrolDir: 1 | -1;
  scanCooldownSec: number;
  pulseProgress: number;
  totalScansDone: number;
  /** Surface X anchor where the scan car was dropped off for a multi-stop random sweep. */
  dropOffX?: number;
  /** Remaining queued random surface X locations to scan around `dropOffX`. */
  pendingScanTargets?: number[];
}

export type MarketExchangeSide = 'west' | 'east';

export type MarketPriceTrend = 'rising' | 'falling' | 'steady';

export interface MarketExchangeHub {
  side: MarketExchangeSide;
  name: string;
  x: number;
  currentPricePerMWh: number;
  basePrice: number;
  amplitude: number;
  periodSeconds: number;
  phaseOffset: number;
  /** Optional per-round RNG seed enabling a smooth seeded random walk instead of the legacy sine wave. */
  marketSeed?: number;
  priceTrend: MarketPriceTrend;
  enabled: boolean;
}

export type TransportRoverDuty = 'west' | 'east' | 'depot';

export type TransportRoverRouteRole = 'hole_to_depot' | 'hole_to_market' | 'depot_to_market';

export type TransportRoverState =
  | 'idle'
  | 'to_wellhead'
  | 'to_depot_load'
  | 'outbound'
  | 'to_depot_store'
  | 'returning';

export interface TransportRoverEntity {
  id: string;
  name: string;
  x: number;
  targetSide: MarketExchangeSide;
  /** Surface X of the specific drilling hole currently targeted during pickup/queuing. */
  targetWellheadX?: number;
  duty?: TransportRoverDuty;
  /** Assigned organizational route role (`hole_to_depot`, `hole_to_market`, or `depot_to_market`). */
  routeRole?: TransportRoverRouteRole;
  /** Stable assigned surface drill-hole X coordinate preventing all rovers from piling onto 1 hole. */
  assignedWellheadX?: number;
  state: TransportRoverState;
  cargoTH: number;
  capacityTH: number;
  speedUnitsPerSec: number;
  tripsCompleted: number;
  totalRevenueEarned: number;
}

export interface WellheadExitState {
  id: string;
  x: number;
  bufferTH: number;
  capacityTH: number;
  floodTimerSec: number;
  floodMaxSec: number;
  isLavaFlooding: boolean;
}

export type DispatchPolicy = 'auto' | 'west' | 'east' | 'hold';

export interface DrillHeadState {
  position: Point;
  angleDeg: number;
  depthMeters: number;
  currentLayerName: string;
  completedPoints: Point[];
  progress01: number;
}

export interface WidePipeSpan {
  start01: number;
  end01: number;
}

export interface ActiveReamOrder {
  start01: number;
  end01: number;
  progress01: number;
  durationSeconds: number;
  cost: number;
}

export interface WellRecord {
  id: string;
  name: string;
  parcelId: string;
  path: Point[];
  totalLength: number;
  maxDepth: number;
  cost: number;
  crossedLayers: string[];
  intersectedFaults: string[];
  intersectedAquifers: string[];
  tappedReservoirIds: string[];
  flowContribution: number;
  wellheadTempC: number;
  status: WellStatus;
  /** Parent well ID when branching off an existing borehole. */
  parentWellId?: string;
  /** Branch takeoff coordinates along the parent well path. */
  branchFromPoint?: Point;
  /** Existing well ID connected at the end of this drilled pipe. */
  connectedWellId?: string;
  /** Connection coordinates along the target well path. */
  connectToPoint?: Point;
  /** Live drilling progress in [0, 1] (`1` when finished). */
  drillProgress01?: number;
  /** Total expected drilling duration in seconds at the active drill speed. */
  drillDurationSeconds?: number;
  /** Bottom-to-top lava pipe fill progress in [0, 1] (`1` = flowing out at surface exit hole). */
  lavaFillProgress01?: number;
  /** Widened point-to-point borehole spans as normalized path fractions [0, 1]. */
  wideSpans?: WidePipeSpan[];
  /** Active point-to-point reaming job currently widening a borehole span. */
  activeReam?: ActiveReamOrder;
  /** Cached flow multiplier (>= 1.0) derived from `wideSpans`. */
  wideFlowMultiplier?: number;
}

export interface PathValidationResult {
  valid: boolean;
  reasons: string[];
  outOfBounds: boolean;
  hitsBlockingFault: boolean;
  tooShort: boolean;
  unaffordable: boolean;
  totalLength: number;
  maxDepthMeters: number;
  estimatedCost: number;
  crossedLayers: string[];
  intersectedFaults: FaultObstacle[];
  intersectedAquifers: Aquifer[];
  connectedWellId?: string;
  connectToPoint?: Point;
}

export interface PlantTelemetry {
  temperatureC: number;
  powerMW: number;
  heatExchangerEfficiency: number;
  storageTankLevelTH: number;
  storageTankCapacityTH: number;
  exportRateMW: number;
  gridExportPrice: number;
  returnFluidLoopFlow: number;
  returnFluidTemperature: number;
  closedLoopPressureBar: number;
  totalEnergyExportedMWh: number;
  roundTimeRemainingSeconds?: number;
  thermalDepletionPercent?: number;
}

export type PlantOperatingState = 'idle' | 'running' | 'paused' | 'depleted' | 'completed';

/** Unified closed-loop production chain: well -> hot pipe -> exchanger -> depot -> transport rovers -> dual markets + return loop. */
export interface PlantChainState {
  wellFlow: number;
  hotPipe: {
    type: PipeTypeId;
    length: number;
    flow: number;
    inletTempC: number;
    outletTempC: number;
    heatLoss: number;
    pressureDropBar: number;
  };
  heatExchanger: {
    efficiency: number;
    thermalInputTH: number;
    electricalOutputMW: number;
    steamOutputRatio: number;
    upgradeLevel: number;
  };
  storageTankTH: number;
  storageCapacityTH: number;
  exportCapacityMW: number;
  exportRateMW: number;
  /** Legacy instant-export flag kept optional for backward compatibility; rover dispatch defaults to `dispatchPolicy: 'auto'`. */
  exportActive?: boolean;
  marketPricePerMWh: number;
  totalExportedMWh: number;
  totalExportRevenue: number;
  returnFluidLoop: {
    active: boolean;
    flow: number;
    returnTempC: number;
    pressureBar: number;
    reinjectionEfficiency: number;
  };
  operatingState: PlantOperatingState;
  roundTimeRemainingSeconds: number;
  roundDurationSeconds: number;
  depotLevel: number;
  roverCapacityLevel: number;
  dispatchPolicy: DispatchPolicy;
  /** When true under `dispatchPolicy === 'auto'`, market-assigned rovers dynamically follow whichever exchange pays more. */
  autoFollowBestMarket?: boolean;
  markets: {
    west: MarketExchangeHub;
    east: MarketExchangeHub;
  };
  rovers: TransportRoverEntity[];
  scanCars: ScanCarEntity[];
  depotX: number;
  /** Persistent drill rig starting point on the surface (moves only when relocated for a fee). */
  rigX?: number;
  wellheadBufferTH: number;
  wellheadCapacityTH: number;
  wellheadX: number;
  wellheads?: WellheadExitState[];
  marketAllocations: {
    west: number;
    east: number;
  };
  overflowTH: number;
  wellheadFloodTimerSec: number;
  wellheadFloodMaxSec: number;
  isLavaFlooding: boolean;
  floodPenaltyTotal: number;
}

export interface ProductionSnapshot {
  timestampSeconds: number;
  wellFlow: number;
  wellheadTempC: number;
  powerMW: number;
  storageTankTH: number;
  exportRateMW: number;
  marketPricePerMWh: number;
  revenueDelta: number;
  remainingHeatFraction: number;
}

export interface ResourceDepletion {
  thermalDepletionPercent: number;
  thermalRemainingPercent: number;
  mineralsDepletionPercent: number;
  stableGroundDepletionPercent: number;
  stableGroundRemainingPercent: number;
}

/** Real computed round settlement report (no hardcoded placeholder percentages). */
export interface RoundSettlement {
  totalCosts: number;
  revenue: number;
  profit: number;
  profitPercentage: number;
  roiPercent: number;
  depletionFraction: number;
  unsoldValue: number;
  costs: {
    land: number;
    survey: number;
    drilling: number;
    pipes: number;
    upgrades: number;
    operating: number;
  };
  depletion: ResourceDepletion;
  powerGeneratedMWh: number;
  wellsDrilled: number;
  reservoirsTapped: number;
  loanPrincipal?: number;
  loanInterest?: number;
  timeBonus?: number;
  remainingTimeSeconds?: number;
}

export interface PlanetPalette {
  skyTop: string;
  skyBottom: string;
  surfaceAccent: string;
  terrainBase: string;
  thermalGlow: string;
  mineralAccent: string;
  returnFluid: string;
  faultAccent: string;
  cardAccent: string;
}

export interface PlanetLayerDefinition {
  type: GeologyLayerType;
  name: string;
  top: number;
  bottom: number;
  hardness: number;
  color: string;
  thermalConductivity?: number;
}

export interface RivalCompanyTemplate {
  id: BidderId;
  name: string;
  color: string;
  emblem: string;
  personality: RivalPersonality;
  startingBudget: number;
  preferredBiomes: ParcelBiome[];
  riskTolerance: number;
  maxSpendMultiplier: number;
}

export interface PlanetConfig {
  id: string;
  name: string;
  sector: string;
  subtitle: string;
  description: string;
  unlocked: boolean;
  playable: boolean;
  gravity: number;
  surfaceTemp: string;
  atmosphericPressure: number;
  geothermalIndex: number;
  volcanicActivity: string;
  primaryRisk: string;
  thermalPotential: 'Low' | 'Medium' | 'High' | 'Extreme';
  thermalPotentialRange: [number, number];
  mineralPotential: 'Low' | 'Medium' | 'Rich' | 'Abundant';
  mineralPotentialRange: [number, number];
  terrainProfile: string;
  faultFrequency: number;
  groundStabilityRange: [number, number];
  roundDurationSeconds: number;
  startingCash: number;
  palette: PlanetPalette;
  defaultLayers: PlanetLayerDefinition[];
  biomeTemplates: ParcelBiome[];
  competition: {
    rivalCount: number;
    rivals: RivalCompanyTemplate[];
  };
}

export type CommanderId = 'solis' | 'ordo' | 'kel' | 'krell';

export type PermanentTechId =
  | 'plasmaCutterHead'
  | 'stasisAquiferSeal'
  | 'tachyonEchoArray'
  | 'subspaceMagmaConduit';

export type PermanentTechUpgrades = Record<PermanentTechId, boolean>;

export interface CommanderProfile {
  id: CommanderId;
  name: string;
  corporation: string;
  title: string;
  titleDe: string;
  emblem: string;
  color: string;
  perkSummary: string;
  perkSummaryDe: string;
  rivalTemplate: Omit<RivalCompanyTemplate, 'id'>;
}

export interface PermanentTechDefinition {
  id: PermanentTechId;
  name: string;
  nameDe: string;
  icon: string;
  cost: number;
  description: string;
  descriptionDe: string;
}

export interface ShiftTelemetrySample {
  tSec: number;
  cash: number;
  revenue: number;
  westPrice: number;
  eastPrice: number;
  storedTH: number;
  spillPenaltyTotal: number;
}
