import type {
  CommanderId,
  CommanderProfile,
  DepotUpgradeTier,
  DrillSpeedTier,
  MarketExchangeHub,
  PermanentTechDefinition,
  PermanentTechUpgrades,
  PlanetConfig,
  RivalCompanyTemplate,
  RoverUpgradeTier,
} from './types';

export const PARCEL_BIOMES = ['volcanic', 'ice', 'forest', 'crystal', 'desert', 'basalt'] as const;
export type ParcelBiome = typeof PARCEL_BIOMES[number];

export const DEPTH_MARKERS = [0, 250, 500] as const;
export const MAX_DRILL_DEPTH_METERS = 500;
export const BASE_DRILL_SPEED_UNITS_PER_SEC = 3.6;
export const LAVA_RISE_DURATION_SECONDS = 3.2;

export const DRILL_UPGRADE_TIERS: readonly DrillSpeedTier[] = [
  {
    level: 1,
    name: 'Mk I Standard Auger',
    speedMultiplier: 1.0,
    upgradeCost: 0,
    description: 'Baseline rotary auger bit',
  },
  {
    level: 2,
    name: 'Mk II Carbide Tricone',
    speedMultiplier: 1.7,
    upgradeCost: 80,
    description: 'Tungsten-carbide teeth drill 1.7x faster',
  },
  {
    level: 3,
    name: 'Mk III Plasma-Tipped',
    speedMultiplier: 2.6,
    upgradeCost: 160,
    description: 'Superheated plasma cutter drills 2.6x faster',
  },
  {
    level: 4,
    name: 'Mk IV Quantum Bore',
    speedMultiplier: 3.8,
    upgradeCost: 260,
    description: 'Resonance bore head penetrates at 3.8x speed',
  },
] as const;

export const DEPOT_UPGRADE_TIERS: readonly DepotUpgradeTier[] = [
  {
    level: 1,
    name: 'Thermal Silo Mk I',
    storageCapacityTH: 500,
    upgradeCost: 90,
    description: 'Build initial 500 TH insulated surface depot',
  },
  {
    level: 2,
    name: 'Thermal Silo Mk II',
    storageCapacityTH: 900,
    upgradeCost: 140,
    description: 'Pressurized dual-tank depot (900 TH cap)',
  },
  {
    level: 3,
    name: 'Thermal Silo Mk III',
    storageCapacityTH: 1400,
    upgradeCost: 200,
    description: 'High-volume phase-change bank (1,400 TH cap)',
  },
  {
    level: 4,
    name: 'Thermal Silo Mk IV',
    storageCapacityTH: 2200,
    upgradeCost: 280,
    description: 'Industrial mega-accumulator (2,200 TH cap)',
  },
] as const;

export const ROVER_FLEET_COSTS = {
  initialRovers: 1,
  maxRovers: 6,
  costByUnitNumber: {
    1: 0,
    2: 75,
    3: 115,
    4: 165,
    5: 225,
    6: 295,
  } as Readonly<Record<number, number>>,
} as const;

export const ROVER_UPGRADE_TIERS: readonly RoverUpgradeTier[] = [
  {
    level: 1,
    name: 'Rover Chassis Mk I',
    capacityTH: 24,
    speedUnitsPerSec: 16,
    upgradeCost: 0,
    description: 'Baseline cryo-insulated hauler (24 TH, 16 u/s)',
  },
  {
    level: 2,
    name: 'Rover Chassis Mk II',
    capacityTH: 39,
    speedUnitsPerSec: 21,
    upgradeCost: 95,
    description: 'Pressurized cargo bay & boosted drive (39 TH, 21 u/s)',
  },
  {
    level: 3,
    name: 'Rover Chassis Mk III',
    capacityTH: 57,
    speedUnitsPerSec: 27,
    upgradeCost: 180,
    description: 'Twin-cell magnetic suspension hauler (57 TH, 27 u/s)',
  },
  {
    level: 4,
    name: 'Rover Chassis Mk IV',
    capacityTH: 84,
    speedUnitsPerSec: 34,
    upgradeCost: 290,
    description: 'Quantum-cooled express convoy rig (84 TH, 34 u/s)',
  },
] as const;

export const DUAL_MARKET_DEFAULTS: {
  west: MarketExchangeHub;
  east: MarketExchangeHub;
} = {
  west: {
    side: 'west',
    name: 'West Rim Exchange',
    x: 6,
    currentPricePerMWh: 105,
    basePrice: 105,
    amplitude: 45,
    periodSeconds: 95,
    phaseOffset: 0,
    priceTrend: 'rising',
    enabled: true,
  },
  east: {
    side: 'east',
    name: 'East Basin Exchange',
    x: 94,
    currentPricePerMWh: 140,
    basePrice: 115,
    amplitude: 55,
    periodSeconds: 130,
    phaseOffset: Math.PI * 0.85,
    priceTrend: 'falling',
    enabled: true,
  },
};

export const SIMULATION_DEFAULTS = {
  parcelCount: 24,
  parcelGridCols: 6,
  parcelGridRows: 4,
  parcelWidth: 100,
  parcelDepth: 100,
  maxDepthMeters: 500,
  startingBudget: 1_000,
  roundDurationSeconds: 600,
  auctionOpeningBid: 25,
  auctionMinimumIncrement: 10,
  auctionDefaultBidStep: 25,
  auctionDurationSeconds: 60,
  rivalBidCooldownSeconds: 4.5,
  maxParcelsPerCompany: 1,
  antiSnipeThresholdSeconds: 5,
  antiSnipeExtensionSeconds: 5,
  maxAuctionExtensions: 6,
  rivalCount: 3,
  surveyCosts: { 'surface-scanner': 40, 'deep-probe': 100, 'rover-scan': 30 },
  roverScanRadius: 22,
  roverScanCost: 30,
  echoScanCost: 35,
  echoScanRadiusX: 28,
  scanCarEchoRadiusX: 18,
  scanCarDropOffMinScans: 4,
  scanCarDropOffMaxScans: 6,
  scanCarDropOffSpreadX: 22,
  scanCarDeployCost: 150,
  maxScanCars: 8,
  scanCarSpeedUnitsPerSec: 14,
  scanCarCooldownSec: 3.6,
  scanCarPulseDurationSec: 1.4,
  depotX: 36,
  drillCostPerDistance: 1.5,
  rigRelocateCost: 250,
  diamondBonusOptions: [1_000, 2_000] as const,
  starterDrillHardnessMultiplier: 1,
  aquiferPenaltyCost: 40,
  faultPenaltyCost: 60,
  wellHeadStartPoint: { x: 50, y: 18 },
  maxWaypointsPerWell: 10,
  wellheadCapacityTH: 120,
  wellheadFloodBufferSeconds: 10,
  wellheadFloodWarnRatio: 0.25,
  storageCapacityTH: 500,
  exchangerBaseEfficiency: 0.94,
  exportCapacityMW: 150,
  baseMarketPrice: 100,
  marketAmplitude: 45,
  marketPeriodSeconds: 240,
  marketTrendPerSecond: 0.02,
  marketMinimumPrice: 20,
  marketMaximumPrice: 200,
  pipe: {
    basic: { capacity: 8, heatLossPerDistance: 0.003, pressureLossPerDistance: 0.01 },
    insulated: { capacity: 8, heatLossPerDistance: 0.001, pressureLossPerDistance: 0.01 },
    highPressure: { capacity: 14, heatLossPerDistance: 0.003, pressureLossPerDistance: 0.006 },
    return: { capacity: 10, heatLossPerDistance: 0.002, pressureLossPerDistance: 0.008 },
  },
} as const;

export const GEOLOGY_HARDNESS: Record<GeologyLayerType, number> = {
  ashstone: 0.7,
  basalt: 1.5,
  crystal: 1.2,
  fracture: 0.5,
  insulating: 1.1,
  granite: 1.8,
  sandstone: 0.8,
  shale: 0.9,
  permafrost: 0.6,
  obsidian: 1.6,
};

export type GeologyLayerType =
  | 'ashstone'
  | 'basalt'
  | 'crystal'
  | 'fracture'
  | 'insulating'
  | 'granite'
  | 'sandstone'
  | 'shale'
  | 'permafrost'
  | 'obsidian';

export const RIVAL_COMPANIES: RivalCompanyTemplate[] = [
  {
    id: 'rival-1',
    name: 'Caelum Dynamics',
    color: '#38bdf8',
    emblem: '◈',
    personality: 'analytical',
    startingBudget: 620,
    preferredBiomes: ['crystal', 'forest', 'ice'],
    riskTolerance: 0.45,
    maxSpendMultiplier: 0.55,
  },
  {
    id: 'rival-2',
    name: 'Vanguard Thermal',
    color: '#f97316',
    emblem: '▲',
    personality: 'aggressive',
    startingBudget: 760,
    preferredBiomes: ['volcanic', 'basalt'],
    riskTolerance: 0.82,
    maxSpendMultiplier: 0.75,
  },
  {
    id: 'rival-3',
    name: 'Helios GeoCorp',
    color: '#a855f7',
    emblem: '✦',
    personality: 'opportunist',
    startingBudget: 540,
    preferredBiomes: ['desert', 'volcanic', 'crystal'],
    riskTolerance: 0.6,
    maxSpendMultiplier: 0.62,
  },
];

export const DEFAULT_PERMANENT_UPGRADES: PermanentTechUpgrades = {
  plasmaCutterHead: false,
  stasisAquiferSeal: false,
  tachyonEchoArray: false,
  subspaceMagmaConduit: false,
};

export const ORBITAL_LOAN_DEFAULTS = {
  interestRate: 0.15,
  maxLimit: 1_000,
  increments: [250, 500] as const,
};

export const PLANET_UNLOCK_THRESHOLDS: Record<string, number> = {
  'zephyr-7': 0,
  'frost-3': 5_000,
  'magma-9': 12_000,
};

export const COMMANDER_PROFILES: CommanderProfile[] = [
  {
    id: 'solis',
    name: 'Cmdr. Talia Solis',
    corporation: 'Astral Relay Corps',
    title: 'Subspace Sensor Specialist',
    titleDe: 'Subraum-Sensor-Spezialistin',
    emblem: '🛰',
    color: '#22d3ee',
    perkSummary: '+20% Scan Car echo detection sweep range',
    perkSummaryDe: '+20% Scan-Car-Echo-Reichweite im Untergrund',
    rivalTemplate: {
      name: 'Astral Relay Corps',
      color: '#22d3ee',
      emblem: '🛰',
      personality: 'analytical',
      startingBudget: 660,
      preferredBiomes: ['crystal', 'ice', 'desert'],
      riskTolerance: 0.52,
      maxSpendMultiplier: 0.6,
    },
  },
  {
    id: 'ordo',
    name: 'Capt. Jaxen Ordo',
    corporation: 'Caelum Dynamics',
    title: 'Outer-Rim Convoy Captain',
    titleDe: 'Outer-Rim-Konvoi-Kapitän',
    emblem: '◈',
    color: '#38bdf8',
    perkSummary: 'Starts every shift with +1 bonus Transporter rover',
    perkSummaryDe: 'Startet jede Schicht mit +1 Bonus-Transporter',
    rivalTemplate: {
      name: 'Caelum Dynamics',
      color: '#38bdf8',
      emblem: '◈',
      personality: 'analytical',
      startingBudget: 620,
      preferredBiomes: ['crystal', 'forest', 'ice'],
      riskTolerance: 0.45,
      maxSpendMultiplier: 0.55,
    },
  },
  {
    id: 'kel',
    name: 'Dr. Soren Kel',
    corporation: 'Vanguard Thermal',
    title: 'Gatekeeper Xenogeologist',
    titleDe: 'Sprungtor-Xenogeologe',
    emblem: '▲',
    color: '#f97316',
    perkSummary: '+15% Diamond drill bonus & -20% Rig relocation cost',
    perkSummaryDe: '+15% Diamant-Bohrbonus & −20% Bohrpunkt-Verlegungskosten',
    rivalTemplate: {
      name: 'Vanguard Thermal',
      color: '#f97316',
      emblem: '▲',
      personality: 'aggressive',
      startingBudget: 760,
      preferredBiomes: ['volcanic', 'basalt'],
      riskTolerance: 0.82,
      maxSpendMultiplier: 0.75,
    },
  },
  {
    id: 'krell',
    name: 'Director Nyra Krell',
    corporation: 'Helios GeoCorp',
    title: 'Solaris Exchange Strategist',
    titleDe: 'Solaris-Börsenstrategin',
    emblem: '✦',
    color: '#a855f7',
    perkSummary: '+10% Resource Exchange payout & +€200 reserve capital',
    perkSummaryDe: '+10% Börsen-Vergütung & +€200 Startkapital-Reserve',
    rivalTemplate: {
      name: 'Helios GeoCorp',
      color: '#a855f7',
      emblem: '✦',
      personality: 'opportunist',
      startingBudget: 540,
      preferredBiomes: ['desert', 'volcanic', 'crystal'],
      riskTolerance: 0.6,
      maxSpendMultiplier: 0.62,
    },
  },
];

export function getCommanderProfile(id?: CommanderId): CommanderProfile {
  return COMMANDER_PROFILES.find((p) => p.id === id) ?? COMMANDER_PROFILES[0];
}

export function getRivalsForCommander(commanderId?: CommanderId): RivalCompanyTemplate[] {
  const activeId: CommanderId = commanderId ?? 'solis';
  const rivals = COMMANDER_PROFILES.filter((p) => p.id !== activeId);
  return rivals.map((profile, idx) => ({
    ...profile.rivalTemplate,
    id: (`rival-${idx + 1}`) as RivalCompanyTemplate['id'],
  }));
}

export const PERMANENT_TECH_CATALOG: PermanentTechDefinition[] = [
  {
    id: 'plasmaCutterHead',
    name: 'Plasma Cutter Head',
    nameDe: 'Plasma-Schneidkopf',
    icon: '⚡',
    cost: 600,
    description: 'Boreholes pierce critical blocking shear faults safely without collapse.',
    descriptionDe: 'Bohrlöcher durchstoßen kritische Verwerfungszonen ohne Einsturz.',
  },
  {
    id: 'stasisAquiferSeal',
    nameDe: 'Stasis-Aquifer-Siegel',
    name: 'Stasis Aquifer Seal',
    icon: '🛡',
    cost: 450,
    description: 'Halves pressurized aquifer breach fees and eliminates wellhead cooling loss.',
    descriptionDe: 'Halbiert Aquifer-Dichtungskosten und verhindert Wärmeverlust.',
  },
  {
    id: 'tachyonEchoArray',
    name: 'Tachyon Echo Array',
    nameDe: 'Tachyon-Echo-Array',
    icon: '📡',
    cost: 500,
    description: 'Expands Scan Car subsurface echo detection sweep radius by +35%.',
    descriptionDe: 'Erweitert den Echo-Scan-Radius aller Scan Cars um +35%.',
  },
  {
    id: 'subspaceMagmaConduit',
    name: 'Subspace Magma Conduit',
    nameDe: 'Subraum-Magma-Leitung',
    icon: '🔋',
    cost: 750,
    description: 'Increases Resource Exchange thermal payout on every haul by +12%.',
    descriptionDe: 'Steigert jeden Rohstoffbörsen-Verkaufserlös dauerhaft um +12%.',
  },
];

export interface PlanetInfo {
  id: string;
  name: string;
  sector: string;
  description: string;
  gravity: number;
  surfaceTemp: string;
  atmosphericPressure: number;
  geothermalIndex: number;
  volcanicActivity: string;
  primaryRisk: string;
}

export const ZEPHYR_7_PLANET: PlanetInfo = {
  id: 'zephyr-7',
  name: 'Zephyr-7',
  sector: 'Morrow Basin / Caldera Zone',
  description:
    'A geologically hyperactive planet rich with subterranean magma chambers, pressurized aquifers, and crystalline rock strata.',
  gravity: 0.88,
  surfaceTemp: '−45°C to +185°C',
  atmosphericPressure: 1.35,
  geothermalIndex: 9.6,
  volcanicActivity: 'Hyperactive Plumes',
  primaryRisk: 'Subsurface Aquifers & High-Pressure Magma Chambers',
};

export const ZEPHYR_7_CONFIG: PlanetConfig = {
  ...ZEPHYR_7_PLANET,
  subtitle: 'Caldera Rim · Playable Sector',
  unlocked: true,
  playable: true,
  thermalPotential: 'High',
  thermalPotentialRange: [160, 360],
  mineralPotential: 'Rich',
  mineralPotentialRange: [90, 280],
  terrainProfile: 'Varied',
  faultFrequency: 0.65,
  groundStabilityRange: [60, 92],
  roundDurationSeconds: SIMULATION_DEFAULTS.roundDurationSeconds,
  startingCash: SIMULATION_DEFAULTS.startingBudget,
  palette: {
    skyTop: '#081426',
    skyBottom: '#132a4a',
    surfaceAccent: '#f59e0b',
    terrainBase: '#28384e',
    thermalGlow: '#f97316',
    mineralAccent: '#818cf8',
    returnFluid: '#38bdf8',
    faultAccent: '#ef4444',
    cardAccent: '#fbbf24',
  },
  defaultLayers: [
    { type: 'ashstone', name: 'Porous Ashstone Crust', top: 0, bottom: 25, hardness: 0.7, color: '#4a3f35', thermalConductivity: 0.85 },
    { type: 'fracture', name: 'Fissured Fracture Zone', top: 25, bottom: 55, hardness: 0.5, color: '#3b2f2f', thermalConductivity: 1.05 },
    { type: 'obsidian', name: 'Deep Vitreous Obsidian', top: 55, bottom: 100, hardness: 1.6, color: '#1f1b24', thermalConductivity: 1.2 },
  ],
  biomeTemplates: [...PARCEL_BIOMES],
  competition: {
    rivalCount: 3,
    rivals: RIVAL_COMPANIES,
  },
};

export const FROST_3_CONFIG: PlanetConfig = {
  id: 'frost-3',
  name: 'Frost-3',
  sector: 'Cryo-Shelf / Boreal Trench',
  subtitle: 'Locked · Upcoming Cryo-Thermal World',
  description:
    'Thick glacial permafrost shielding deep hydrothermal vents. High drilling hardness with rich lithium brine deposits.',
  unlocked: false,
  playable: false,
  gravity: 1.05,
  surfaceTemp: '−110°C to −15°C',
  atmosphericPressure: 0.92,
  geothermalIndex: 6.4,
  volcanicActivity: 'Sub-Glacial Vents',
  primaryRisk: 'Cryo-Permafrost Fractures & Pressurized Brine Aquifers',
  thermalPotential: 'Medium',
  thermalPotentialRange: [130, 260],
  mineralPotential: 'Abundant',
  mineralPotentialRange: [140, 340],
  terrainProfile: 'Glacial',
  faultFrequency: 0.5,
  groundStabilityRange: [55, 85],
  roundDurationSeconds: SIMULATION_DEFAULTS.roundDurationSeconds,
  startingCash: 1_100,
  palette: {
    skyTop: '#07182c',
    skyBottom: '#163859',
    surfaceAccent: '#38bdf8',
    terrainBase: '#2a4560',
    thermalGlow: '#fb923c',
    mineralAccent: '#a78bfa',
    returnFluid: '#38bdf8',
    faultAccent: '#f43f5e',
    cardAccent: '#60a5fa',
  },
  defaultLayers: [
    { type: 'permafrost', name: 'Cryo-Permafrost Cap', top: 0, bottom: 30, hardness: 0.6, color: '#3a506b', thermalConductivity: 0.7 },
    { type: 'crystal', name: 'Glacial Quartz Shelf', top: 30, bottom: 65, hardness: 1.2, color: '#486581', thermalConductivity: 1.0 },
    { type: 'granite', name: 'Sub-Glacial Granite', top: 65, bottom: 100, hardness: 1.8, color: '#243b53', thermalConductivity: 1.15 },
  ],
  biomeTemplates: ['ice', 'crystal', 'basalt', 'forest', 'ice', 'crystal'],
  competition: {
    rivalCount: 3,
    rivals: RIVAL_COMPANIES,
  },
};

export const MAGMA_9_CONFIG: PlanetConfig = {
  id: 'magma-9',
  name: 'Magma-9',
  sector: 'Obsidian Belt / Core Rift',
  subtitle: 'Locked · Extreme Magmatic Frontier',
  description:
    'Volatile basaltic crust over superheated mantle plumes. Extreme energy yields balanced by dense seismic faults.',
  unlocked: false,
  playable: false,
  gravity: 1.18,
  surfaceTemp: '+80°C to +310°C',
  atmosphericPressure: 1.8,
  geothermalIndex: 9.9,
  volcanicActivity: 'Extreme Mantle Plumes',
  primaryRisk: 'Severe Seismic Faults & Superheated Blowouts',
  thermalPotential: 'Extreme',
  thermalPotentialRange: [240, 420],
  mineralPotential: 'Medium',
  mineralPotentialRange: [80, 220],
  terrainProfile: 'Volcanic',
  faultFrequency: 0.9,
  groundStabilityRange: [45, 78],
  roundDurationSeconds: SIMULATION_DEFAULTS.roundDurationSeconds,
  startingCash: 1_250,
  palette: {
    skyTop: '#160b1c',
    skyBottom: '#2d142c',
    surfaceAccent: '#f97316',
    terrainBase: '#3d2424',
    thermalGlow: '#ef4444',
    mineralAccent: '#818cf8',
    returnFluid: '#38bdf8',
    faultAccent: '#fbbf24',
    cardAccent: '#fb923c',
  },
  defaultLayers: [
    { type: 'basalt', name: 'Scorched Basalt Crust', top: 0, bottom: 25, hardness: 1.5, color: '#382a2a', thermalConductivity: 1.05 },
    { type: 'obsidian', name: 'Vitreous Mantle Glass', top: 25, bottom: 60, hardness: 1.6, color: '#24191e', thermalConductivity: 1.25 },
    { type: 'granite', name: 'Superheated Plutonic Base', top: 60, bottom: 100, hardness: 1.8, color: '#171114', thermalConductivity: 1.35 },
  ],
  biomeTemplates: ['volcanic', 'basalt', 'desert', 'volcanic', 'crystal', 'basalt'],
  competition: {
    rivalCount: 3,
    rivals: RIVAL_COMPANIES,
  },
};

export const PLANET_CONFIGS: PlanetConfig[] = [
  ZEPHYR_7_CONFIG,
  FROST_3_CONFIG,
  MAGMA_9_CONFIG,
];

export const PLANET_CONFIG_MAP: Record<string, PlanetConfig> = {
  [ZEPHYR_7_CONFIG.id]: ZEPHYR_7_CONFIG,
  [FROST_3_CONFIG.id]: FROST_3_CONFIG,
  [MAGMA_9_CONFIG.id]: MAGMA_9_CONFIG,
};
