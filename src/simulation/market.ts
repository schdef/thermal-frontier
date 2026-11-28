import { DUAL_MARKET_DEFAULTS, SIMULATION_DEFAULTS } from './constants';
import type {
  DispatchPolicy,
  MarketExchangeHub,
  MarketExchangeSide,
  MarketPriceTrend,
} from './types';

export const DEFAULT_MARKET_PRICE_PER_MWH = 120;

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

/** Return a fresh mutable clone of the default West/East exchange hubs. */
export function cloneDualMarketDefaults(): {
  west: MarketExchangeHub;
  east: MarketExchangeHub;
} {
  return {
    west: { ...DUAL_MARKET_DEFAULTS.west },
    east: { ...DUAL_MARKET_DEFAULTS.east },
  };
}

/** Evaluate a single market exchange hub's smooth oscillating price and trend at `elapsedSeconds`. */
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
  const period = Math.max(1, hub.periodSeconds);
  const angularFrequency = (Math.PI * 2) / period;
  const phase = t * angularFrequency + hub.phaseOffset;

  const rawPrice = hub.basePrice + Math.sin(phase) * hub.amplitude;
  const clampedPrice = Math.min(
    SIMULATION_DEFAULTS.marketMaximumPrice,
    Math.max(SIMULATION_DEFAULTS.marketMinimumPrice, rawPrice),
  );
  const currentPricePerMWh = Math.round(clampedPrice * 10) / 10;

  const slope = hub.amplitude * angularFrequency * Math.cos(phase);
  const priceTrend: MarketPriceTrend =
    slope > 0.2 ? 'rising' : slope < -0.2 ? 'falling' : 'steady';

  return {
    ...hub,
    currentPricePerMWh,
    priceTrend,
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
