import { DUAL_MARKET_DEFAULTS, SIMULATION_DEFAULTS } from './constants';
import { seededRandom } from './random';
import type {
  DispatchPolicy,
  MarketExchangeHub,
  MarketExchangeSide,
  MarketPriceTrend,
} from './types';

export const DEFAULT_MARKET_PRICE_PER_MWH = 120;
const MARKET_WALK_SEGMENT_SECONDS = 16;
const MARKET_TREND_DERIVATIVE_HALF_STEP_SECONDS = 0.5;
const MARKET_TREND_SLOPE_THRESHOLD = 0.2;

export interface MarketPriceConfig {
  mode?: 'stable' | 'dynamic';
  marketPricePerMWh?: number;
}

export function marketPriceAt(seconds: number): number {
  const phase = (Math.max(0, seconds) / SIMULATION_DEFAULTS.marketPeriodSeconds) * Math.PI * 2;
  const raw =
    SIMULATION_DEFAULTS.baseMarketPrice +
    Math.sin(phase) * SIMULATION_DEFAULTS.marketAmplitude +
    Math.max(0, seconds) * SIMULATION_DEFAULTS.marketTrendPerSecond;
  return Math.min(
    SIMULATION_DEFAULTS.marketMaximumPrice,
    Math.max(SIMULATION_DEFAULTS.marketMinimumPrice, raw),
  );
}

/**
 * Return the active electricity market price ($/MWh).
 * MVP defaults to a stable configurable `marketPricePerMWh` (120 $/MWh)
 * unless `mode: 'dynamic'` is explicitly selected.
 */
export function getMarketPricePerMWh(
  config?: MarketPriceConfig,
  elapsedSeconds = 0,
): number {
  if (config?.mode === 'dynamic') {
    return marketPriceAt(elapsedSeconds);
  }
  const configured = config?.marketPricePerMWh ?? DEFAULT_MARKET_PRICE_PER_MWH;
  return Math.min(
    SIMULATION_DEFAULTS.marketMaximumPrice,
    Math.max(SIMULATION_DEFAULTS.marketMinimumPrice, configured),
  );
}

function deriveHubMarketSeed(baseSeed: number, side: MarketExchangeSide): number {
  const normalized = Math.floor(Number.isFinite(baseSeed) ? baseSeed : 42) | 0;
  const sideSalt = side === 'west' ? 0x517cc1b7 : 0x9e3779b9;
  return (Math.imul(normalized, 2654435761) ^ sideSalt) >>> 0;
}

function sampleWalkSegmentValue(marketSeed: number, segmentIndex: number): number {
  const mixed =
    (Math.imul((marketSeed ^ Math.imul(segmentIndex + 1, 0x9e3779b1)) >>> 0, 0x85ebca6b) +
      0xc2b2ae35) >>>
    0;
  const rng = seededRandom(mixed);
  rng();
  return rng() * 2 - 1;
}

function clampMarketPrice(rawPrice: number): number {
  return Math.min(
    SIMULATION_DEFAULTS.marketMaximumPrice,
    Math.max(SIMULATION_DEFAULTS.marketMinimumPrice, rawPrice),
  );
}

/**
 * Evaluates a C^1-smooth seeded piecewise cosine-interpolated random walk price
 * scaled around `hub.basePrice ± hub.amplitude` at `elapsedSeconds`.
 */
function evaluateSeededHubPrice(hub: MarketExchangeHub, elapsedSeconds: number): number {
  const t = Math.max(0, Number.isFinite(elapsedSeconds) ? elapsedSeconds : 0);
  const seed = Math.floor(hub.marketSeed ?? 0) >>> 0;
  const segIndex = Math.floor(t / MARKET_WALK_SEGMENT_SECONDS);
  const u = (t - segIndex * MARKET_WALK_SEGMENT_SECONDS) / MARKET_WALK_SEGMENT_SECONDS;
  const v0 = sampleWalkSegmentValue(seed, segIndex);
  const v1 = sampleWalkSegmentValue(seed, segIndex + 1);
  const ease = 0.5 * (1 - Math.cos(Math.PI * u));
  const normalized = v0 + (v1 - v0) * ease;
  return clampMarketPrice(hub.basePrice + normalized * hub.amplitude);
}

function classifyMarketTrend(slope: number): MarketPriceTrend {
  return slope > MARKET_TREND_SLOPE_THRESHOLD
    ? 'rising'
    : slope < -MARKET_TREND_SLOPE_THRESHOLD
      ? 'falling'
      : 'steady';
}

/**
 * Return fresh West/East exchange hubs initialized with independent per-side
 * random-walk seeds evaluated at `t = 0`.
 */
export function cloneSeededDualMarkets(seed: number): {
  west: MarketExchangeHub;
  east: MarketExchangeHub;
} {
  const westHub: MarketExchangeHub = {
    ...DUAL_MARKET_DEFAULTS.west,
    marketSeed: deriveHubMarketSeed(seed, 'west'),
  };
  const eastHub: MarketExchangeHub = {
    ...DUAL_MARKET_DEFAULTS.east,
    marketSeed: deriveHubMarketSeed(seed, 'east'),
  };
  return {
    west: evaluateHubMarket(westHub, 0),
    east: evaluateHubMarket(eastHub, 0),
  };
}

/** Return a fresh mutable clone of the default (or seeded when `marketSeed` is provided) West/East exchange hubs. */
export function cloneDualMarketDefaults(marketSeed?: number): {
  west: MarketExchangeHub;
  east: MarketExchangeHub;
} {
  if (typeof marketSeed === 'number' && Number.isFinite(marketSeed)) {
    return cloneSeededDualMarkets(marketSeed);
  }
  return {
    west: { ...DUAL_MARKET_DEFAULTS.west },
    east: { ...DUAL_MARKET_DEFAULTS.east },
  };
}

/** Evaluate a single market exchange hub's smooth price and trend at `elapsedSeconds`. */
export function evaluateHubMarket(
  hub: MarketExchangeHub,
  elapsedSeconds: number,
): MarketExchangeHub {
  if (!hub.enabled) {
    return {
      ...hub,
      priceTrend: 'steady',
    };
  }

  const t = Math.max(0, Number.isFinite(elapsedSeconds) ? elapsedSeconds : 0);

  if (typeof hub.marketSeed === 'number' && Number.isFinite(hub.marketSeed)) {
    const clampedPrice = evaluateSeededHubPrice(hub, t);
    const currentPricePerMWh = Math.round(clampedPrice * 10) / 10;
    const tLow = Math.max(0, t - MARKET_TREND_DERIVATIVE_HALF_STEP_SECONDS);
    const tHigh = t + MARKET_TREND_DERIVATIVE_HALF_STEP_SECONDS;
    const slope =
      (evaluateSeededHubPrice(hub, tHigh) - evaluateSeededHubPrice(hub, tLow)) / (tHigh - tLow);
    return {
      ...hub,
      currentPricePerMWh,
      priceTrend: classifyMarketTrend(slope),
    };
  }

  const period = Math.max(1, hub.periodSeconds);
  const angularFrequency = (Math.PI * 2) / period;
  const phase = t * angularFrequency + hub.phaseOffset;

  const clampedPrice = clampMarketPrice(hub.basePrice + Math.sin(phase) * hub.amplitude);
  const currentPricePerMWh = Math.round(clampedPrice * 10) / 10;

  const slope = hub.amplitude * angularFrequency * Math.cos(phase);

  return {
    ...hub,
    currentPricePerMWh,
    priceTrend: classifyMarketTrend(slope),
  };
}

/**
 * Evaluate both West Rim Exchange and East Basin Exchange prices and trends
 * deterministically at `elapsedSeconds` using `DUAL_MARKET_DEFAULTS` as fallback.
 */
export function evaluateDualMarkets(
  elapsedSeconds: number,
  prevMarkets?: { west?: MarketExchangeHub; east?: MarketExchangeHub },
): { west: MarketExchangeHub; east: MarketExchangeHub } {
  const westHub = prevMarkets?.west ?? DUAL_MARKET_DEFAULTS.west;
  const eastHub = prevMarkets?.east ?? DUAL_MARKET_DEFAULTS.east;

  return {
    west: evaluateHubMarket(westHub, elapsedSeconds),
    east: evaluateHubMarket(eastHub, elapsedSeconds),
  };
}

/** Choose which exchange hub a rover should target under the active dispatch policy. */
export function selectTargetMarketSide(
  markets: { west: MarketExchangeHub; east: MarketExchangeHub },
  dispatchPolicy: DispatchPolicy,
): MarketExchangeSide {
  if (dispatchPolicy === 'west' && markets.west.enabled) {
    return 'west';
  }
  if (dispatchPolicy === 'east' && markets.east.enabled) {
    return 'east';
  }
  if (markets.west.enabled && !markets.east.enabled) {
    return 'west';
  }
  if (markets.east.enabled && !markets.west.enabled) {
    return 'east';
  }
  return markets.west.currentPricePerMWh > markets.east.currentPricePerMWh ? 'west' : 'east';
}

/**
 * Resolves single-side market vehicle allocations targeting the highest-paying enabled
 * exchange for `assignedCount` market-assigned rovers.
 */
export function resolveAutoMarketAllocations(
  markets: { west: MarketExchangeHub; east: MarketExchangeHub },
  assignedCount: number,
): { west: number; east: number } {
  const count = Math.max(0, Math.floor(Number.isFinite(assignedCount) ? assignedCount : 0));
  if (count <= 0) {
    return { west: 0, east: 0 };
  }
  const bestSide = selectTargetMarketSide(markets, 'auto');
  return bestSide === 'west' ? { west: count, east: 0 } : { west: 0, east: count };
}

export function calculateThermMarketValue(therm: number, currentPrice: number): number {
  return (Math.max(0, therm) * Math.max(0, currentPrice)) / 100;
}

/** Unrounded electricity export calculation for frame-rate-independent simulation steps. */
export function calculateElectricityExport(
  megawatts: number,
  durationSeconds: number,
  pricePerMWh = DEFAULT_MARKET_PRICE_PER_MWH,
): { mwhExported: number; revenue: number } {
  const hours = Math.max(0, durationSeconds) / 3600;
  const mwhExported = Math.max(0, megawatts) * hours;
  const revenue = mwhExported * Math.max(0, pricePerMWh);
  return { mwhExported, revenue };
}

export function exportPowerToGrid(
  megawatts: number,
  durationSeconds: number,
  pricePerMWh = DEFAULT_MARKET_PRICE_PER_MWH,
): { mwhExported: number; revenue: number } {
  const { mwhExported, revenue } = calculateElectricityExport(
    megawatts,
    durationSeconds,
    pricePerMWh,
  );
  return {
    mwhExported,
    revenue: Math.round(revenue * 100) / 100,
  };
}
