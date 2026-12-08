import { RIVAL_COMPANIES, SIMULATION_DEFAULTS } from './constants';
import { randomBetween, seededRandom } from './random';
import type {
  AuctionBidEvent,
  AuctionState,
  BidderId,
  Parcel,
  RivalBidderInfo,
  RivalCompany,
  RivalCompanyTemplate,
} from './types';

export interface CreateAuctionOptions {
  playerCash: number;
  rivalBudgets?: [number, number] | number[];
  rivals?: Array<RivalCompanyTemplate | RivalCompany | RivalBidderInfo>;
  openingBid?: number;
  minimumIncrement?: number;
  durationSeconds?: number;
  bidStep?: number;
  seed?: number;
  antiSnipeExtensionSeconds?: number;
}

export interface CreateAuctionSetOptions extends CreateAuctionOptions {}

const VALID_BID_STEPS = [10, 25, 50, 100, 250] as const;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function deriveParcelSeed(baseSeed: number, parcelId: string, salt = 0): number {
  const idHash = hashString(parcelId);
  return (Math.imul(baseSeed ^ idHash, 2654435761) + Math.imul(salt + 1, 1013904223)) >>> 0;
}

function resolveRivalTemplates(options: CreateAuctionOptions): RivalCompanyTemplate[] {
  if (options.rivals && options.rivals.length > 0) {
    return options.rivals.map((rival, index) => {
      const template = RIVAL_COMPANIES[index % RIVAL_COMPANIES.length];
      if ('preferredBiomes' in rival) {
        return {
          ...rival,
          startingBudget: options.rivalBudgets?.[index] ?? rival.startingBudget,
        };
      }
      return {
        ...template,
        id: rival.id,
        name: rival.name,
        startingBudget: options.rivalBudgets?.[index] ?? rival.budget,
      };
    });
  }

  if (options.rivalBudgets && options.rivalBudgets.length > 0) {
    return options.rivalBudgets.map((budget, index) => {
      const template = RIVAL_COMPANIES[index % RIVAL_COMPANIES.length];
      return {
        ...template,
        id: `rival-${index + 1}`,
        startingBudget: budget,
      };
    });
  }

  return RIVAL_COMPANIES.slice(0, SIMULATION_DEFAULTS.rivalCount).map((template) => ({
    ...template,
    preferredBiomes: [...template.preferredBiomes],
  }));
}

/**
 * Computes a deterministic seeded rival valuation for a parcel using ONLY
 * `parcel.publicClues`, `parcel.biome`, and rival preferences/budget.
 * Never reads hidden underground reservoirs, aquifers, faults, or minerals.
 */
export function calculateRivalValuation(
  parcel: Parcel,
  rival: Pick<
    RivalCompanyTemplate,
    'id' | 'personality' | 'preferredBiomes' | 'riskTolerance' | 'maxSpendMultiplier'
  >,
  remainingBudget: number,
  options?: {
    openingBid?: number;
    minimumIncrement?: number;
    seed?: number;
  },
): number {
  const openingBid = options?.openingBid ?? SIMULATION_DEFAULTS.auctionOpeningBid;
  const minimumIncrement = options?.minimumIncrement ?? SIMULATION_DEFAULTS.auctionMinimumIncrement;
  const budget = Math.max(0, Math.floor(remainingBudget));

  if (budget < openingBid + minimumIncrement) {
    return budget;
  }

  const baseSeed = options?.seed ?? hashString(parcel.id);
  const rng = seededRandom(deriveParcelSeed(baseSeed, `${parcel.id}:${rival.id}`, 17));

  const clues = parcel.publicClues;
  const tempScore = clamp((clues.surfaceTemperature + 35) / 220, 0.3, 1.3);
  const marketScore = clamp((85 - clues.marketDistance) / 65, 0.5, 1.25);
  const purityScore = clamp((clues.estimatedThermalPurity ?? 0.82) / 0.85, 0.75, 1.2);
  const fissureScore = clamp(0.85 + clues.visibleFissures * 0.06, 0.85, 1.15);

  const heatSignalBonus =
    clues.surfaceHeatSignal === 'high'
      ? 0.12
      : clues.surfaceHeatSignal === 'moderate'
        ? 0.04
        : clues.surfaceHeatSignal === 'low'
          ? -0.06
          : 0;

  const stabilityBonus =
    clues.stabilityHint === 'stable'
      ? 0.08
      : clues.stabilityHint === 'unstable'
        ? -0.08
        : 0;

  const riskLevel =
    clues.riskFactor === 'extreme'
      ? 0.9
      : clues.riskFactor === 'high'
        ? 0.7
        : clues.riskFactor === 'moderate'
          ? 0.4
          : clues.riskFactor === 'low'
            ? 0.15
            : clamp(clues.visibleFissures * 0.18, 0.15, 0.85);

  const prefersBiome = parcel.biome ? rival.preferredBiomes.includes(parcel.biome) : false;
  const biomeMultiplier = prefersBiome ? 1.25 : 0.88;

  const riskMismatch = Math.max(0, riskLevel - rival.riskTolerance);
  const riskMultiplier =
    rival.personality === 'aggressive'
      ? 1 + riskLevel * 0.14 - riskMismatch * 0.35
      : 1 - riskMismatch * 0.55;

  const seededFactor = randomBetween(rng, 0.88, 1.14);

  const clueComposite =
    tempScore * 0.35 +
    marketScore * 0.25 +
    purityScore * 0.25 +
    fissureScore * 0.15 +
    heatSignalBonus +
    stabilityBonus;

  const desirability = clamp(clueComposite * biomeMultiplier * riskMultiplier * seededFactor, 0.35, 1.35);

  const maxSpendCeiling = Math.max(openingBid + minimumIncrement, budget * rival.maxSpendMultiplier);
  const rawValuation =
    openingBid + (maxSpendCeiling - openingBid) * clamp(desirability / 1.15, 0.12, 1.0);

  return clamp(Math.round(rawValuation), openingBid + minimumIncrement, budget);
}

function getRivalIndex(state: AuctionState, bidder: BidderId): number {
  if (state.rivals && state.rivals.length > 0) {
    const idx = state.rivals.findIndex((rival) => rival.id === bidder);
    if (idx !== -1) return idx;
  }
  const match = /^rival-(\d+)$/.exec(bidder);
  if (!match) return -1;
  const idx = Number(match[1]) - 1;
  return idx >= 0 && idx < state.rivalBudgets.length ? idx : -1;
}

function syncRivalObjects(
  rivals: AuctionState['rivals'],
  rivalBudgets: number[],
): RivalCompany[] | RivalBidderInfo[] | undefined {
  if (!rivals) return undefined;
  return rivals.map((rival, index) => ({
    ...rival,
    budget: rivalBudgets[index] ?? rival.budget,
  })) as RivalCompany[] | RivalBidderInfo[];
}

export function settleAuction(state: AuctionState): AuctionState {
  if (state.status === 'ended') {
    return {
      ...state,
      winnerId: state.winnerId !== undefined ? state.winnerId : state.highBidder,
      finalPrice:
        state.finalPrice !== undefined
          ? state.finalPrice
          : state.highBidder
            ? state.currentBid
            : null,
    };
  }

  const winnerId = state.highBidder ?? null;
  const finalPrice = winnerId ? state.currentBid : null;

  return {
    ...state,
    status: 'ended',
    winnerId,
    finalPrice,
  };
}

export function createAuction(parcel: Parcel, options: CreateAuctionOptions): AuctionState {
  const openingBid = options.openingBid ?? SIMULATION_DEFAULTS.auctionOpeningBid;
  const minimumIncrement = options.minimumIncrement ?? SIMULATION_DEFAULTS.auctionMinimumIncrement;
  const bidStep = options.bidStep ?? SIMULATION_DEFAULTS.auctionDefaultBidStep;
  const durationSeconds = options.durationSeconds ?? SIMULATION_DEFAULTS.auctionDurationSeconds;
  const antiSnipeExtensionSeconds =
    options.antiSnipeExtensionSeconds ?? SIMULATION_DEFAULTS.antiSnipeExtensionSeconds;
  const seed = options.seed ?? hashString(parcel.id);

  const templates = resolveRivalTemplates(options);
  const rivalBudgets = templates.map((t) => Math.max(0, Math.floor(t.startingBudget)));

  const rivalMaxBids = templates.map((template, index) =>
    calculateRivalValuation(parcel, template, rivalBudgets[index], {
      openingBid,
      minimumIncrement,
      seed,
    }),
  );

  const rivals: RivalCompany[] = templates.map((template, index) => ({
    id: template.id,
    name: template.name,
    color: template.color,
    emblem: template.emblem,
    personality: template.personality,
    startingBudget: rivalBudgets[index],
    budget: rivalBudgets[index],
    maxBid: rivalMaxBids[index],
    aggressiveness: template.riskTolerance,
    preferredBiomes: [...template.preferredBiomes],
    riskTolerance: template.riskTolerance,
    maxSpendMultiplier: template.maxSpendMultiplier,
  }));

  const activeBidders: BidderId[] = ['player', ...rivals.map((r) => r.id)];
  const committedByBidder: Record<BidderId, number> = { player: 0 };
  const rivalCooldowns: Record<string, number> = {};
  for (const rival of rivals) {
    committedByBidder[rival.id] = 0;
    rivalCooldowns[rival.id] = 0;
  }

  if (parcel.alreadyDrilled) {
    return {
      parcelId: parcel.id,
      status: 'ended',
      openingBid,
      minimumIncrement,
      currentBid: openingBid,
      highBidder: null,
      nextMinimumBid: openingBid + minimumIncrement,
      bidStep,
      committedByBidder,
      timeRemainingSeconds: 0,
      extensionCount: 0,
      antiSnipeExtensionSeconds,
      rivalCooldowns,
      assignedParcelByCompany: {},
      activeBidders: [],
      withdrawnBidders: [...activeBidders],
      playerBudget: Math.max(0, options.playerCash),
      rivalBudgets,
      rivalMaxBids: rivalMaxBids.map(() => 0),
      rivals,
      winnerId: null,
      finalPrice: null,
      bidHistory: [],
    };
  }

  return {
    parcelId: parcel.id,
    status: 'open',
    openingBid,
    minimumIncrement,
    currentBid: openingBid,
    highBidder: null,
    nextMinimumBid: openingBid + minimumIncrement,
    bidStep,
    committedByBidder,
    timeRemainingSeconds: durationSeconds,
    extensionCount: 0,
    antiSnipeExtensionSeconds,
    rivalCooldowns,
    assignedParcelByCompany: {},
    activeBidders,
    withdrawnBidders: [],
    playerBudget: Math.max(0, options.playerCash),
    rivalBudgets,
    rivalMaxBids,
    rivals,
    winnerId: null,
    finalPrice: null,
    bidHistory: [],
  };
}

export function createAuctionSet(
  parcels: Parcel[],
  options: CreateAuctionSetOptions,
): Record<string, AuctionState> {
  const baseSeed = options.seed ?? 42;
  const auctions: Record<string, AuctionState> = {};

  parcels.forEach((parcel, index) => {
    const parcelSeed = deriveParcelSeed(baseSeed, parcel.id, index);
    auctions[parcel.id] = createAuction(parcel, {
      ...options,
      seed: parcelSeed,
    });
  });

  // Across larger 15-30 sector maps, focus each rival on their top ~5 preferred open sectors
  // and keep valuations low on unpreferred sectors so the player can calmly find cheap land.
  const openParcels = parcels.filter((p) => !p.alreadyDrilled && auctions[p.id]?.status === 'open');
  if (openParcels.length >= 10) {
    const firstOpen = auctions[openParcels[0].id];
    const rivalCount = firstOpen?.rivalBudgets.length ?? 0;
    for (let rIdx = 0; rIdx < rivalCount; rIdx += 1) {
      const ranked = openParcels
        .map((p) => ({
          id: p.id,
          val: auctions[p.id]?.rivalMaxBids[rIdx] ?? 0,
        }))
        .sort((a, b) => b.val - a.val);
      const topIds = new Set(ranked.slice(0, 5).map((entry) => entry.id));
      for (const p of openParcels) {
        if (topIds.has(p.id)) continue;
        const st = auctions[p.id];
        const minInterest = st.openingBid + st.minimumIncrement;
        const nextMaxBids = [...st.rivalMaxBids];
        // Slight calm valuation ceiling on non-targeted sectors so rivals withdraw cheaply.
        nextMaxBids[rIdx] = Math.min(nextMaxBids[rIdx] ?? minInterest, minInterest + st.minimumIncrement);
        const nextRivals = st.rivals?.map((rv, idx) =>
          idx === rIdx ? { ...rv, maxBid: nextMaxBids[rIdx] } : rv,
        ) as AuctionState['rivals'];
        auctions[p.id] = {
          ...st,
          rivalMaxBids: nextMaxBids,
          ...(nextRivals ? { rivals: nextRivals } : {}),
        };
      }
    }
  }

  return auctions;
}

export function createMultiParcelAuctions(
  parcels: Parcel[],
  options: {
    playerCash: number;
    rivalBudgets?: [number, number] | number[];
    seed?: number;
  },
): Record<string, AuctionState> {
  return createAuctionSet(parcels, options);
}

export function adjustBidStep(state: AuctionState, delta: number): AuctionState {
  const currentStep = state.bidStep ?? SIMULATION_DEFAULTS.auctionDefaultBidStep;
  const currentIndex = VALID_BID_STEPS.indexOf(currentStep as (typeof VALID_BID_STEPS)[number]);
  let nextIndex: number;
  if (currentIndex === -1) {
    nextIndex = delta > 0 ? 1 : 0;
  } else {
    nextIndex = Math.max(
      0,
      Math.min(VALID_BID_STEPS.length - 1, currentIndex + (delta > 0 ? 1 : -1)),
    );
  }
  return { ...state, bidStep: VALID_BID_STEPS[nextIndex] };
}

export function getSteppedBid(state: AuctionState, steps = 1): number {
  const step = state.bidStep ?? state.minimumIncrement;
  const target = state.currentBid + step * steps;
  return Math.max(state.nextMinimumBid, target);
}

export function placeBid(state: AuctionState, bidder: BidderId, amount: number): AuctionState {
  const requiredMinimum = Math.max(
    state.nextMinimumBid,
    state.currentBid + state.minimumIncrement,
  );

  if (
    state.status !== 'open' ||
    state.timeRemainingSeconds <= 0 ||
    !state.activeBidders.includes(bidder) ||
    !Number.isFinite(amount) ||
    amount < requiredMinimum
  ) {
    return state;
  }

  const committedByBidder: Record<BidderId, number> = {
    ...(state.committedByBidder ?? {}),
  };
  const ownPrevCommitted = committedByBidder[bidder] ?? 0;

  let nextPlayerBudget = state.playerBudget;
  const nextRivalBudgets = [...state.rivalBudgets];

  if (bidder === 'player') {
    const availableWithRefund = nextPlayerBudget + ownPrevCommitted;
    if (amount > availableWithRefund) {
      return state;
    }
  } else {
    const rivalIndex = getRivalIndex(state, bidder);
    if (rivalIndex === -1) return state;
    const availableWithRefund = (nextRivalBudgets[rivalIndex] ?? 0) + ownPrevCommitted;
    if (amount > availableWithRefund) {
      return state;
    }
  }

  // Refund the previous high bidder if a different bidder is taking the lead
  if (state.highBidder && state.highBidder !== bidder) {
    const prevBidder = state.highBidder;
    const prevCommitted = committedByBidder[prevBidder] ?? 0;
    committedByBidder[prevBidder] = 0;

    if (prevBidder === 'player') {
      nextPlayerBudget += prevCommitted;
    } else {
      const prevIndex = getRivalIndex(state, prevBidder);
      if (prevIndex !== -1) {
        nextRivalBudgets[prevIndex] = (nextRivalBudgets[prevIndex] ?? 0) + prevCommitted;
      }
    }
  }

  // Commit the new bid amount from the bidder's available funds
  committedByBidder[bidder] = amount;
  if (bidder === 'player') {
    nextPlayerBudget = Math.max(0, nextPlayerBudget + ownPrevCommitted - amount);
  } else {
    const rivalIndex = getRivalIndex(state, bidder);
    if (rivalIndex !== -1) {
      nextRivalBudgets[rivalIndex] = Math.max(
        0,
        (nextRivalBudgets[rivalIndex] ?? 0) + ownPrevCommitted - amount,
      );
    }
  }

  // Anti-sniping late-bid timer extension
  const extensionThreshold = SIMULATION_DEFAULTS.antiSnipeThresholdSeconds;
  const extensionSeconds =
    state.antiSnipeExtensionSeconds ?? SIMULATION_DEFAULTS.antiSnipeExtensionSeconds;
  const currentExtensions = state.extensionCount ?? 0;
  const shouldExtend =
    state.timeRemainingSeconds <= extensionThreshold &&
    currentExtensions < SIMULATION_DEFAULTS.maxAuctionExtensions;

  const nextTimeRemaining = shouldExtend
    ? state.timeRemainingSeconds + extensionSeconds
    : state.timeRemainingSeconds;
  const nextExtensionCount = shouldExtend ? currentExtensions + 1 : currentExtensions;

  const bidEvent: AuctionBidEvent = {
    bidderId: bidder,
    amount,
    timeRemainingSeconds: nextTimeRemaining,
  };

  return {
    ...state,
    currentBid: amount,
    highBidder: bidder,
    nextMinimumBid: amount + state.minimumIncrement,
    committedByBidder,
    timeRemainingSeconds: nextTimeRemaining,
    extensionCount: nextExtensionCount,
    lastBidTimeRemaining: state.timeRemainingSeconds,
    lastBidAtRemainingSeconds: nextTimeRemaining,
    playerBudget: nextPlayerBudget,
    rivalBudgets: nextRivalBudgets,
    rivals: syncRivalObjects(state.rivals, nextRivalBudgets),
    bidHistory: [...(state.bidHistory ?? []), bidEvent],
  };
}

export function withdrawBid(state: AuctionState, bidder: BidderId): AuctionState {
  if (state.status !== 'open' || !state.activeBidders.includes(bidder)) {
    return state;
  }
  // Current high bidder cannot abandon a committed leading bid
  if (state.highBidder === bidder) {
    return state;
  }

  const activeBidders = state.activeBidders.filter((active) => active !== bidder);
  const withdrawnBidders = state.withdrawnBidders.includes(bidder)
    ? state.withdrawnBidders
    : [...state.withdrawnBidders, bidder];

  const shouldClose =
    activeBidders.length === 0 ||
    (activeBidders.length === 1 && state.highBidder !== null && activeBidders[0] === state.highBidder);

  const next: AuctionState = {
    ...state,
    activeBidders,
    withdrawnBidders,
  };

  return shouldClose ? settleAuction(next) : next;
}

export function advanceAuction(
  state: AuctionState,
  elapsedSeconds: number,
  seed = 42,
  blockedBidders?: ReadonlySet<BidderId>,
): AuctionState {
  if (state.status !== 'open') return state;

  const dt = Math.max(0, elapsedSeconds);
  const remaining = Math.max(0, state.timeRemainingSeconds - dt);

  const rivalIds =
    state.rivals && state.rivals.length > 0
      ? state.rivals.map((r) => r.id)
      : state.rivalBudgets.map((_, index) => `rival-${index + 1}`);

  const rivalCooldowns: Record<string, number> = {
    ...(state.rivalCooldowns ?? {}),
  };
  for (const rivalId of rivalIds) {
    rivalCooldowns[rivalId] = Math.max(0, (rivalCooldowns[rivalId] ?? 0) - dt);
  }

  let next: AuctionState = {
    ...state,
    timeRemainingSeconds: remaining,
    rivalCooldowns,
  };

  if (remaining === 0) {
    return settleAuction(next);
  }

  const tickSignature = `${next.parcelId}:${Math.round(remaining * 10)}:${next.currentBid}:${next.bidHistory?.length ?? 0}:${next.rivalMaxBids.join(',')}`;
  const rng = seededRandom(deriveParcelSeed(seed, tickSignature, 31));

  // Deterministic Fisher-Yates shuffle (Mulberry32) so rival turn order varies fairly per tick
  const evalOrder = [...rivalIds];
  for (let i = evalOrder.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [evalOrder[i], evalOrder[j]] = [evalOrder[j], evalOrder[i]];
  }

  for (const bidder of evalOrder) {
    if (next.status !== 'open') break;
    if (!next.activeBidders.includes(bidder)) continue;
    if (next.highBidder === bidder) continue;
    if (
      next.assignedParcelByCompany?.[bidder] &&
      next.assignedParcelByCompany[bidder] !== next.parcelId
    ) {
      next = withdrawBid(next, bidder);
      continue;
    }
    if (blockedBidders?.has(bidder)) {
      continue;
    }

    const index = getRivalIndex(next, bidder);
    if (index === -1) continue;

    const maxValuation = next.rivalMaxBids[index] ?? 0;
    const availableBudget = next.rivalBudgets[index] ?? 0;
    const maxAllowed = Math.min(maxValuation, availableBudget);

    if (next.nextMinimumBid > maxAllowed) {
      next = withdrawBid(next, bidder);
      continue;
    }

    if ((rivalCooldowns[bidder] ?? 0) > 0) {
      continue;
    }

    const rivalMeta = next.rivals?.[index];
    const personality =
      rivalMeta && 'personality' in rivalMeta ? rivalMeta.personality : 'analytical';

    const baseRate =
      personality === 'aggressive'
        ? 0.36
        : personality === 'opportunist'
          ? remaining <= 10
            ? 0.38
            : 0.22
          : 0.30;

    const triggerProb = 1 - Math.pow(1 - clamp(baseRate, 0.1, 0.95), Math.max(0.25, dt));
    if (rng() > triggerProb) {
      continue;
    }

    const jumpBid = next.nextMinimumBid;

    const afterBid = placeBid(next, bidder, jumpBid);
    if (afterBid !== next) {
      rivalCooldowns[bidder] = SIMULATION_DEFAULTS.rivalBidCooldownSeconds;
      next = {
        ...afterBid,
        rivalCooldowns: { ...rivalCooldowns },
      };
    }
  }

  if (
    next.status === 'open' &&
    (next.timeRemainingSeconds <= 0 ||
      (next.activeBidders.length === 1 &&
        next.highBidder !== null &&
        next.activeBidders[0] === next.highBidder))
  ) {
    next = settleAuction(next);
  }

  return next;
}

function getWonParcelCountByBidder(auctions: Record<string, AuctionState>): Record<BidderId, number> {
  const counts: Record<BidderId, number> = {};
  for (const state of Object.values(auctions)) {
    if (state.status !== 'ended') continue;
    const winner = state.winnerId ?? state.highBidder ?? null;
    if (winner) {
      counts[winner] = (counts[winner] ?? 0) + 1;
    }
  }
  return counts;
}

function getAssignedParcelMap(auctions: Record<string, AuctionState>): Record<BidderId, string> {
  const assigned: Record<BidderId, string> = {};
  for (const [parcelId, state] of Object.entries(auctions)) {
    if (state.status !== 'ended') continue;
    const winner = state.winnerId ?? state.highBidder ?? null;
    if (winner && !assigned[winner]) {
      assigned[winner] = state.parcelId || parcelId;
    }
  }
  return assigned;
}

function syncBudgetsAcrossAuctions(
  auctions: Record<string, AuctionState>,
  playerBudget: number,
  rivalBudgets: number[],
): Record<string, AuctionState> {
  const assignedParcelByCompany = getAssignedParcelMap(auctions);
  const synced: Record<string, AuctionState> = {};
  for (const [id, state] of Object.entries(auctions)) {
    synced[id] = {
      ...state,
      playerBudget,
      rivalBudgets: [...rivalBudgets],
      rivals: syncRivalObjects(state.rivals, rivalBudgets),
      assignedParcelByCompany: { ...assignedParcelByCompany },
    };
  }
  return synced;
}

function refundBidderCommitmentOnState(
  state: AuctionState,
  bidder: BidderId,
): AuctionState {
  const committed = state.committedByBidder?.[bidder] ?? 0;
  const committedByBidder = { ...(state.committedByBidder ?? {}), [bidder]: 0 };
  let playerBudget = state.playerBudget;
  const rivalBudgets = [...state.rivalBudgets];

  if (committed > 0) {
    if (bidder === 'player') {
      playerBudget += committed;
    } else {
      const idx = getRivalIndex(state, bidder);
      if (idx !== -1) {
        rivalBudgets[idx] = (rivalBudgets[idx] ?? 0) + committed;
      }
    }
  }

  return {
    ...state,
    committedByBidder,
    playerBudget,
    rivalBudgets,
    rivals: syncRivalObjects(state.rivals, rivalBudgets),
  };
}

function forceWithdrawWinnerFromOpenAuction(
  state: AuctionState,
  winner: BidderId,
): AuctionState {
  if (state.status !== 'open') return state;
  if (state.highBidder !== winner) {
    return withdrawBid(state, winner);
  }

  const refunded = refundBidderCommitmentOnState(state, winner);
  const activeBidders = refunded.activeBidders.filter((id) => id !== winner);
  const withdrawnBidders = refunded.withdrawnBidders.includes(winner)
    ? refunded.withdrawnBidders
    : [...refunded.withdrawnBidders, winner];

  const reset: AuctionState = {
    ...refunded,
    currentBid: refunded.openingBid,
    highBidder: null,
    nextMinimumBid: refunded.openingBid + refunded.minimumIncrement,
    activeBidders,
    withdrawnBidders,
  };

  return activeBidders.length === 0 ? settleAuction(reset) : reset;
}

function withdrawWinnersFromOtherOpenAuctions(
  auctions: Record<string, AuctionState>,
  initialWinner: BidderId,
  wonParcelId: string,
): Record<string, AuctionState> {
  let working: Record<string, AuctionState> = { ...auctions };
  const wonParcelByWinner = getAssignedParcelMap(working);
  if (!wonParcelByWinner[initialWinner]) {
    wonParcelByWinner[initialWinner] = wonParcelId;
  }

  const queue: Array<{ winner: BidderId; parcelId: string }> = [
    { winner: initialWinner, parcelId: wonParcelId },
  ];
  const processedWinners = new Set<BidderId>();

  while (queue.length > 0) {
    const item = queue.shift()!;
    if (processedWinners.has(item.winner)) continue;
    processedWinners.add(item.winner);

    for (const otherId of Object.keys(working)) {
      if (otherId === item.parcelId) continue;
      const otherState = working[otherId];
      if (!otherState || otherState.status !== 'open') continue;

      let updatedOther = forceWithdrawWinnerFromOpenAuction(otherState, item.winner);
      if (updatedOther === otherState) continue;

      if (updatedOther.status === 'ended') {
        const cascadedWinner = updatedOther.winnerId ?? updatedOther.highBidder ?? null;
        if (cascadedWinner) {
          const existingWonParcel = wonParcelByWinner[cascadedWinner];
          if (existingWonParcel && existingWonParcel !== otherId) {
            // Cascaded winner already owns a parcel: strip them from otherState too
            const withoutItemWinner = forceWithdrawWinnerFromOpenAuction(otherState, item.winner);
            updatedOther =
              withoutItemWinner.status === 'open'
                ? forceWithdrawWinnerFromOpenAuction(withoutItemWinner, cascadedWinner)
                : {
                    ...refundBidderCommitmentOnState(withoutItemWinner, cascadedWinner),
                    highBidder: null,
                    winnerId: null,
                    finalPrice: null,
                    activeBidders: withoutItemWinner.activeBidders.filter(
                      (id) => id !== cascadedWinner,
                    ),
                    withdrawnBidders: withoutItemWinner.withdrawnBidders.includes(cascadedWinner)
                      ? withoutItemWinner.withdrawnBidders
                      : [...withoutItemWinner.withdrawnBidders, cascadedWinner],
                  };
          } else {
            wonParcelByWinner[cascadedWinner] = otherId;
            if (!processedWinners.has(cascadedWinner)) {
              queue.push({ winner: cascadedWinner, parcelId: otherId });
            }
          }
        }
      }

      working[otherId] = updatedOther;
      if (
        updatedOther.playerBudget !== otherState.playerBudget ||
        updatedOther.rivalBudgets.some((b, i) => b !== otherState.rivalBudgets[i])
      ) {
        working = syncBudgetsAcrossAuctions(
          working,
          updatedOther.playerBudget,
          updatedOther.rivalBudgets,
        );
      }
    }
  }

  const refState = working[wonParcelId] ?? Object.values(working)[0];
  return refState
    ? syncBudgetsAcrossAuctions(working, refState.playerBudget, refState.rivalBudgets)
    : working;
}

/** Return the parcel ID of the open auction currently led by `bidder`, or `null` if none. */
export function getLeadingOpenParcelIdForBidder(
  auctions: Record<string, AuctionState>,
  bidder: BidderId,
): string | null {
  for (const [parcelId, state] of Object.entries(auctions)) {
    if (state.status === 'open' && state.highBidder === bidder) {
      return state.parcelId || parcelId;
    }
  }
  return null;
}

function collectOpenLeadersByParcel(
  auctions: Record<string, AuctionState>,
  target = new Map<string, BidderId>(),
): Map<string, BidderId> {
  target.clear();
  for (const [parcelId, state] of Object.entries(auctions)) {
    if (state.status === 'open' && state.highBidder) {
      target.set(parcelId, state.highBidder);
    }
  }
  return target;
}

export function placeBidInAuctionSet(
  auctions: Record<string, AuctionState>,
  parcelId: string,
  bidder: BidderId,
  amount: number,
): Record<string, AuctionState> {
  const target = auctions[parcelId];
  if (!target) return auctions;

  const wonCounts = getWonParcelCountByBidder(auctions);
  if ((wonCounts[bidder] ?? 0) >= SIMULATION_DEFAULTS.maxParcelsPerCompany) {
    return auctions;
  }

  const activeLeadId = getLeadingOpenParcelIdForBidder(auctions, bidder);
  if (activeLeadId && activeLeadId !== parcelId) {
    return auctions;
  }

  const updated = placeBid(target, bidder, amount);
  if (updated === target) return auctions;

  return syncBudgetsAcrossAuctions(
    { ...auctions, [parcelId]: updated },
    updated.playerBudget,
    updated.rivalBudgets,
  );
}

export function withdrawBidFromAuctionSet(
  auctions: Record<string, AuctionState>,
  parcelId: string,
  bidder: BidderId,
): Record<string, AuctionState> {
  const target = auctions[parcelId];
  if (!target) return auctions;

  const updated = withdrawBid(target, bidder);
  if (updated === target) return auctions;

  let working: Record<string, AuctionState> = {
    ...auctions,
    [parcelId]: updated,
  };

  if (updated.status === 'ended') {
    const winner = updated.winnerId ?? updated.highBidder ?? null;
    if (winner) {
      working = withdrawWinnersFromOtherOpenAuctions(working, winner, parcelId);
    }
  }

  const refState = working[parcelId];
  return syncBudgetsAcrossAuctions(working, refState.playerBudget, refState.rivalBudgets);
}

export function tickAuctions(
  auctions: Record<string, AuctionState>,
  elapsedSeconds: number,
  seed = 42,
): Record<string, AuctionState> {
  let working: Record<string, AuctionState> = { ...auctions };
  let changed = false;
  const openLeaders = collectOpenLeadersByParcel(working);

  for (const parcelId of Object.keys(working)) {
    const current = working[parcelId];
    if (!current || current.status !== 'open') continue;

    const blockedBidders = new Set<BidderId>();
    for (const [leadParcelId, leader] of openLeaders.entries()) {
      if (leadParcelId !== parcelId) {
        blockedBidders.add(leader);
      }
    }

    const updated = advanceAuction(current, elapsedSeconds, seed, blockedBidders);
    if (updated === current) continue;

    changed = true;
    working[parcelId] = updated;
    if (
      updated.playerBudget !== current.playerBudget ||
      updated.rivalBudgets.some((b, i) => b !== current.rivalBudgets[i])
    ) {
      working = syncBudgetsAcrossAuctions(working, updated.playerBudget, updated.rivalBudgets);
    }

    if (updated.status === 'ended') {
      openLeaders.delete(parcelId);
      const winner = updated.winnerId ?? updated.highBidder ?? null;
      if (winner) {
        working = withdrawWinnersFromOtherOpenAuctions(working, winner, parcelId);
        collectOpenLeadersByParcel(working, openLeaders);
      }
    } else if (updated.highBidder) {
      openLeaders.set(parcelId, updated.highBidder);
    } else {
      openLeaders.delete(parcelId);
    }
  }

  if (!changed) return auctions;

  const refState = Object.values(working)[0];
  return refState
    ? syncBudgetsAcrossAuctions(working, refState.playerBudget, refState.rivalBudgets)
    : working;
}

export const tickAllAuctions = tickAuctions;

/**
 * Finalizes 1-parcel-per-company assignments across all parcels once the player
 * wins 1 parcel or when settling the auction round. Each company (player + rivals)
 * finishes with at most 1 parcel, and surplus remaining parcels are closed unassigned.
 */
export function finalizeCompanyParcelAssignments(
  auctions: Record<string, AuctionState>,
  parcels: Parcel[],
  seed = 42,
): Record<string, AuctionState> {
  const auctionKeys = Object.keys(auctions);
  if (auctionKeys.length === 0) return auctions;

  const orderedParcelIds = [
    ...parcels.map((p) => p.id).filter((id) => auctions[id] !== undefined),
    ...auctionKeys.filter((id) => !parcels.some((p) => p.id === id)),
  ];

  const firstState = auctions[orderedParcelIds[0]];
  const rivalIds: BidderId[] =
    firstState.rivals && firstState.rivals.length > 0
      ? firstState.rivals.map((r) => r.id)
      : firstState.rivalBudgets.map((_, index) => `rival-${index + 1}`);

  let working: Record<string, AuctionState> = {};
  for (const id of orderedParcelIds) {
    const st = auctions[id];
    working[id] = {
      ...st,
      committedByBidder: { ...(st.committedByBidder ?? {}) },
      rivalBudgets: [...st.rivalBudgets],
      activeBidders: [...st.activeBidders],
      withdrawnBidders: [...st.withdrawnBidders],
    };
  }

  const assignedParcelByCompany: Record<BidderId, string> = {};
  const claimedParcels = new Set<string>();

  // 1. Preserve already-ended winners (up to 1 parcel per company)
  for (const parcelId of orderedParcelIds) {
    const st = working[parcelId];
    if (st.status !== 'ended') continue;

    const settled = settleAuction(st);
    const winner = settled.winnerId ?? settled.highBidder ?? null;
    if (winner && !assignedParcelByCompany[winner]) {
      assignedParcelByCompany[winner] = parcelId;
      claimedParcels.add(parcelId);
      working[parcelId] = settled;
    } else if (winner) {
      const refunded = refundBidderCommitmentOnState(settled, winner);
      working[parcelId] = {
        ...refunded,
        highBidder: null,
        winnerId: null,
        finalPrice: null,
      };
      working = syncBudgetsAcrossAuctions(
        working,
        refunded.playerBudget,
        refunded.rivalBudgets,
      );
    } else {
      working[parcelId] = {
        ...settled,
        highBidder: null,
        winnerId: null,
        finalPrice: null,
      };
    }
  }

  // Withdraw any already-ended winners from remaining open auctions
  for (const [winner, parcelId] of Object.entries(assignedParcelByCompany)) {
    working = withdrawWinnersFromOtherOpenAuctions(working, winner, parcelId);
  }

  // 2. If settling with open auctions where player or a rival is leading and hasn't won yet,
  //    award their first leading open parcel cleanly.
  const companiesToCheckLeading: BidderId[] = ['player', ...rivalIds];
  for (const companyId of companiesToCheckLeading) {
    if (assignedParcelByCompany[companyId]) continue;

    const leadingParcelId = orderedParcelIds.find(
      (pid) =>
        !claimedParcels.has(pid) &&
        working[pid].status === 'open' &&
        working[pid].highBidder === companyId,
    );
    if (!leadingParcelId) continue;

    const settled = settleAuction(working[leadingParcelId]);
    working[leadingParcelId] = settled;
    assignedParcelByCompany[companyId] = leadingParcelId;
    claimedParcels.add(leadingParcelId);
    working = withdrawWinnersFromOtherOpenAuctions(working, companyId, leadingParcelId);
  }

  // 3. Assign 1 remaining unclaimed parcel to each rival that has not won a parcel yet
  const parcelById = new Map(parcels.map((p) => [p.id, p]));
  for (const rivalId of rivalIds) {
    if (assignedParcelByCompany[rivalId]) continue;

    const openCandidates = orderedParcelIds.filter(
      (pid) => !claimedParcels.has(pid) && !parcelById.get(pid)?.alreadyDrilled && working[pid].status === 'open',
    );
    const endedUnclaimedCandidates = orderedParcelIds.filter(
      (pid) => !claimedParcels.has(pid) && !parcelById.get(pid)?.alreadyDrilled && working[pid].status === 'ended',
    );
    const candidatePool = openCandidates.length > 0 ? openCandidates : endedUnclaimedCandidates;
    if (candidatePool.length === 0) break;

    let bestParcelId = candidatePool[0];
    let bestScore = -Infinity;
    for (const pid of candidatePool) {
      const candidateState = working[pid];
      const rivalIdx = getRivalIndex(candidateState, rivalId);
      const valuation = rivalIdx !== -1 ? (candidateState.rivalMaxBids[rivalIdx] ?? 0) : 0;
      const tieRng = seededRandom(deriveParcelSeed(seed, `${rivalId}:${pid}`, 71));
      const score = valuation + tieRng();
      if (score > bestScore) {
        bestScore = score;
        bestParcelId = pid;
      }
    }

    let targetState = working[bestParcelId];
    // Refund any previous bidder commitment on this parcel (defensive)
    for (const [bidder, committed] of Object.entries(targetState.committedByBidder ?? {})) {
      if (bidder !== rivalId && committed > 0) {
        targetState = refundBidderCommitmentOnState(targetState, bidder);
      }
    }

    const finalPrice = targetState.currentBid;
    const rivalIdx = getRivalIndex(targetState, rivalId);
    const prevCommitted = targetState.committedByBidder?.[rivalId] ?? 0;
    const delta = Math.max(0, finalPrice - prevCommitted);
    const nextRivalBudgets = [...targetState.rivalBudgets];
    if (rivalIdx !== -1) {
      nextRivalBudgets[rivalIdx] = Math.max(0, (nextRivalBudgets[rivalIdx] ?? 0) - delta);
    }

    const nextCommitted = {
      ...(targetState.committedByBidder ?? {}),
      [rivalId]: finalPrice,
    };

    working[bestParcelId] = {
      ...targetState,
      status: 'ended',
      highBidder: rivalId,
      winnerId: rivalId,
      finalPrice,
      committedByBidder: nextCommitted,
      rivalBudgets: nextRivalBudgets,
      rivals: syncRivalObjects(targetState.rivals, nextRivalBudgets),
    };
    assignedParcelByCompany[rivalId] = bestParcelId;
    claimedParcels.add(bestParcelId);
    working = syncBudgetsAcrossAuctions(
      working,
      working[bestParcelId].playerBudget,
      nextRivalBudgets,
    );
  }

  // 4. Close any surplus remaining parcels cleanly as unassigned (winnerId: null)
  for (const parcelId of orderedParcelIds) {
    if (claimedParcels.has(parcelId)) continue;
    let surplus = working[parcelId];
    for (const [bidder, committed] of Object.entries(surplus.committedByBidder ?? {})) {
      if (committed > 0) {
        surplus = refundBidderCommitmentOnState(surplus, bidder);
      }
    }
    working[parcelId] = {
      ...surplus,
      status: 'ended',
      highBidder: null,
      winnerId: null,
      finalPrice: null,
    };
    working = syncBudgetsAcrossAuctions(working, surplus.playerBudget, surplus.rivalBudgets);
  }

  const refState = working[orderedParcelIds[0]];
  return syncBudgetsAcrossAuctions(working, refState.playerBudget, refState.rivalBudgets);
}

export function getCommittedAmount(
  auctions: Record<string, AuctionState>,
  bidder: BidderId,
): number {
  let total = 0;
  for (const state of Object.values(auctions)) {
    total += state.committedByBidder?.[bidder] ?? 0;
  }
  return total;
}

export function getAvailableCash(
  auctions: Record<string, AuctionState>,
  totalBudget: number,
  bidder: BidderId = 'player',
): number {
  return Math.max(0, totalBudget - getCommittedAmount(auctions, bidder));
}
