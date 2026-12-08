import { describe, expect, it } from 'vitest';
import {
  advanceAuction,
  calculateRivalValuation,
  createAuction,
  createAuctionSet,
  finalizeCompanyParcelAssignments,
  getAvailableCash,
  getCommittedAmount,
  getLeadingOpenParcelIdForBidder,
  placeBid,
  placeBidInAuctionSet,
  tickAllAuctions,
  tickAuctions,
  withdrawBid,
  withdrawBidFromAuctionSet,
} from '../../src/simulation/auction';
import { RIVAL_COMPANIES, SIMULATION_DEFAULTS } from '../../src/simulation/constants';
import { generateCaldera7Parcels } from '../../src/simulation/generation';

describe('live ascending multi-parcel auctions', () => {
  it('initializes all 24 parcels with all 3 rival companies and seeded valuations', () => {
    const parcels = generateCaldera7Parcels(42);
    const auctions = createAuctionSet(parcels, { playerCash: 1_000, seed: 42 });

    expect(Object.keys(auctions)).toHaveLength(24);
    for (const parcel of parcels) {
      const state = auctions[parcel.id];
      expect(state.status).toBe('open');
      expect(state.timeRemainingSeconds).toBe(SIMULATION_DEFAULTS.auctionDurationSeconds);
      expect(state.timeRemainingSeconds).toBe(60);
      expect(state.rivals).toHaveLength(3);
      expect(state.rivals?.map((r) => r.name)).toEqual(RIVAL_COMPANIES.map((c) => c.name));
      expect(state.activeBidders).toEqual(['player', 'rival-1', 'rival-2', 'rival-3']);
      expect(state.rivalBudgets).toEqual([620, 760, 540]);
      expect(state.rivalCooldowns).toEqual({
        'rival-1': 0,
        'rival-2': 0,
        'rival-3': 0,
      });
      expect(state.committedByBidder).toEqual({
        player: 0,
        'rival-1': 0,
        'rival-2': 0,
        'rival-3': 0,
      });
    }
  });

  it('computes rival valuations strictly from publicClues, preferredBiomes, riskTolerance, and budget without leaking hidden reservoirs', () => {
    const parcel = generateCaldera7Parcels(7)[0];
    const tamperedParcel = {
      ...parcel,
      reservoirs: parcel.reservoirs.map((r) => ({
        ...r,
        temperature: 999,
        initialHeat: 99_999,
        remainingHeat: 99_999,
      })),
    };

    for (const rival of RIVAL_COMPANIES) {
      const baseVal = calculateRivalValuation(parcel, rival, rival.startingBudget, { seed: 99 });
      const tamperedVal = calculateRivalValuation(tamperedParcel, rival, rival.startingBudget, {
        seed: 99,
      });
      expect(tamperedVal).toBe(baseVal);
      expect(baseVal).toBeGreaterThanOrEqual(
        SIMULATION_DEFAULTS.auctionOpeningBid + SIMULATION_DEFAULTS.auctionMinimumIncrement,
      );
      expect(baseVal).toBeLessThanOrEqual(rival.startingBudget);
    }

    // Preferred biome boosts valuation vs non-preferred biome given identical clues
    const volcanicParcel = { ...parcel, biome: 'volcanic' as const };
    const iceParcel = { ...parcel, biome: 'ice' as const };
    const vanguard = RIVAL_COMPANIES[1]; // prefers volcanic & basalt
    expect(
      calculateRivalValuation(volcanicParcel, vanguard, vanguard.startingBudget, { seed: 12 }),
    ).toBeGreaterThan(
      calculateRivalValuation(iceParcel, vanguard, vanguard.startingBudget, { seed: 12 }),
    );
  });

  it('validates minimum increment and player affordability, and refunds outbid commitments via committedByBidder', () => {
    const parcels = generateCaldera7Parcels(10);
    const parcel = parcels[0];
    let state = createAuction(parcel, { playerCash: 200, seed: 10 });

    // Reject below nextMinimumBid
    const tooLow = placeBid(state, 'player', state.nextMinimumBid - 1);
    expect(tooLow).toBe(state);

    // Reject above playerCash
    const tooExpensive = placeBid(state, 'player', 201);
    expect(tooExpensive).toBe(state);

    // Player bids 60 -> committed 60, remaining available 140
    state = placeBid(state, 'player', 60);
    expect(state.currentBid).toBe(60);
    expect(state.highBidder).toBe('player');
    expect(state.committedByBidder?.player).toBe(60);
    expect(state.playerBudget).toBe(140);

    // Player raises own bid to 80 -> total committed 80, remaining available 120
    state = placeBid(state, 'player', 80);
    expect(state.committedByBidder?.player).toBe(80);
    expect(state.playerBudget).toBe(120);

    // Rival-1 outbids player at 90 -> player's 80 is refunded!
    state = placeBid(state, 'rival-1', 90);
    expect(state.highBidder).toBe('rival-1');
    expect(state.committedByBidder?.player).toBe(0);
    expect(state.playerBudget).toBe(200);
    expect(state.committedByBidder?.['rival-1']).toBe(90);
    expect(state.rivalBudgets[0]).toBe(RIVAL_COMPANIES[0].startingBudget - 90);
  });

  it('enforces single-field active bid limit and refunds committed escrow when outbid so player can rebid elsewhere', () => {
    const parcels = generateCaldera7Parcels(11);
    let auctions = createAuctionSet(parcels, { playerCash: 300, seed: 11 });
    const p1 = parcels[0].id;
    const p2 = parcels[1].id;
    const p3 = parcels[2].id;

    // Player bids 150 on p1 -> committed 150, available 150, actively leading p1
    auctions = placeBidInAuctionSet(auctions, p1, 'player', 150);
    expect(getLeadingOpenParcelIdForBidder(auctions, 'player')).toBe(p1);
    expect(getCommittedAmount(auctions, 'player')).toBe(150);
    expect(getAvailableCash(auctions, 300, 'player')).toBe(150);

    // Cannot place a second open bid on p2 or p3 while still leading p1
    expect(placeBidInAuctionSet(auctions, p2, 'player', 150)).toBe(auctions);
    expect(placeBidInAuctionSet(auctions, p3, 'player', 60)).toBe(auctions);

    // Rival-2 outbids player on p1 -> player regains all 300 cash and can now bid on p2
    auctions = placeBidInAuctionSet(auctions, p1, 'rival-2', 160);
    expect(getLeadingOpenParcelIdForBidder(auctions, 'player')).toBeNull();
    expect(getCommittedAmount(auctions, 'player')).toBe(0);
    expect(getAvailableCash(auctions, 300, 'player')).toBe(300);

    auctions = placeBidInAuctionSet(auctions, p2, 'player', 150);
    expect(getLeadingOpenParcelIdForBidder(auctions, 'player')).toBe(p2);
    expect(getCommittedAmount(auctions, 'player')).toBe(150);
    expect(getAvailableCash(auctions, 300, 'player')).toBe(150);
    expect(auctions[p2].playerBudget).toBe(150);

    // Expire p1 and p2 -> rival-2 wins p1 at 160, player wins p2 at 150
    auctions = {
      ...auctions,
      [p1]: advanceAuction(auctions[p1], auctions[p1].timeRemainingSeconds, 11),
      [p2]: advanceAuction(auctions[p2], auctions[p2].timeRemainingSeconds, 11),
    };
    expect(auctions[p1].status).toBe('ended');
    expect(auctions[p1].winnerId).toBe('rival-2');
    expect(auctions[p1].finalPrice).toBe(160);
    expect(auctions[p2].status).toBe('ended');
    expect(auctions[p2].winnerId).toBe('player');
    expect(auctions[p2].finalPrice).toBe(150);
    expect(getAvailableCash(auctions, 300, 'player')).toBe(150);
  });

  it('triggers anti-sniping extension when bid arrives within threshold, capped at maxAuctionExtensions', () => {
    const parcel = generateCaldera7Parcels(5)[0];
    let state = createAuction(parcel, {
      playerCash: 1_000,
      durationSeconds: SIMULATION_DEFAULTS.antiSnipeThresholdSeconds,
    });

    // Bid at exactly threshold (5s) extends by 5s -> 10s, extensionCount = 1
    state = placeBid(state, 'player', state.nextMinimumBid);
    expect(state.timeRemainingSeconds).toBe(10);
    expect(state.extensionCount).toBe(1);

    // Advance down to 3s and bid repeatedly up to maxAuctionExtensions (6)
    for (let ext = 2; ext <= SIMULATION_DEFAULTS.maxAuctionExtensions; ext += 1) {
      state = { ...state, timeRemainingSeconds: 3 };
      state = placeBid(state, 'rival-2', state.nextMinimumBid);
      expect(state.extensionCount).toBe(ext);
      expect(state.timeRemainingSeconds).toBe(3 + SIMULATION_DEFAULTS.antiSnipeExtensionSeconds);
      // Alternate high bidder so player can bid next
      state = { ...state, timeRemainingSeconds: 3 };
      if (ext < SIMULATION_DEFAULTS.maxAuctionExtensions) {
        ext += 1;
        state = placeBid(state, 'player', state.nextMinimumBid);
        expect(state.extensionCount).toBe(ext);
        expect(state.timeRemainingSeconds).toBe(3 + SIMULATION_DEFAULTS.antiSnipeExtensionSeconds);
      }
    }

    // One more late bid must NOT extend past maxAuctionExtensions
    state = { ...state, timeRemainingSeconds: 2 };
    state = placeBid(state, 'player', state.nextMinimumBid);
    expect(state.extensionCount).toBe(SIMULATION_DEFAULTS.maxAuctionExtensions);
    expect(state.timeRemainingSeconds).toBe(2);
  });

  it('produces identical deterministic rival bids for identical seeds and drops rivals exceeding budget/valuation', () => {
    const parcelsA = generateCaldera7Parcels(42);
    const parcelsB = generateCaldera7Parcels(42);

    let setA = createAuctionSet(parcelsA, { playerCash: 1_000, seed: 42 });
    let setB = createAuctionSet(parcelsB, { playerCash: 1_000, seed: 42 });

    for (let t = 0; t < 15; t += 1) {
      setA = tickAllAuctions(setA, 1, 42);
      setB = tickAllAuctions(setB, 1, 42);
    }

    for (const parcel of parcelsA) {
      expect(setA[parcel.id].currentBid).toBe(setB[parcel.id].currentBid);
      expect(setA[parcel.id].highBidder).toBe(setB[parcel.id].highBidder);
      expect(setA[parcel.id].bidHistory).toEqual(setB[parcel.id].bidHistory);
      expect(setA[parcel.id].withdrawnBidders).toEqual(setB[parcel.id].withdrawnBidders);
      expect(setA[parcel.id].rivalBudgets.every((b) => b >= 0)).toBe(true);
    }

    // Low rival budgets cause immediate withdrawal once player bids above them
    const lowParcel = parcelsA[0];
    let lowState = createAuction(lowParcel, {
      playerCash: 500,
      rivalBudgets: [20, 30, 40],
      seed: 1,
    });
    lowState = placeBid(lowState, 'player', lowState.nextMinimumBid);
    lowState = advanceAuction(lowState, 1, 1);
    expect(lowState.withdrawnBidders).toHaveLength(3);
    expect(lowState.withdrawnBidders).toEqual(
      expect.arrayContaining(['rival-1', 'rival-2', 'rival-3']),
    );
    expect(lowState.status).toBe('ended');
    expect(lowState.winnerId).toBe('player');
    expect(lowState.finalPrice).toBe(lowState.openingBid + lowState.minimumIncrement);
    expect(lowState.finalPrice).toBe(35);
  });

  it('settles all 6 auctions cleanly when countdown expires or all competitors withdraw', () => {
    const parcels = generateCaldera7Parcels(33);
    let auctions = createAuctionSet(parcels, { playerCash: 1_000, seed: 33 });

    // Withdraw player from parcel 0
    auctions = withdrawBidFromAuctionSet(auctions, parcels[0].id, 'player');
    expect(auctions[parcels[0].id].withdrawnBidders).toContain('player');
    expect(auctions[parcels[0].id].activeBidders).not.toContain('player');

    // Run ticks until all 6 auctions settle (either via countdown expiry or rival fold)
    for (let step = 0; step < 80; step += 1) {
      auctions = tickAuctions(auctions, 1, 33);
      if (Object.values(auctions).every((a) => a.status === 'ended')) break;
    }

    for (const parcel of parcels) {
      const finished = auctions[parcel.id];
      expect(finished.status).toBe('ended');
      if (finished.highBidder) {
        expect(finished.winnerId).toBe(finished.highBidder);
        expect(finished.finalPrice).toBe(finished.currentBid);
      } else {
        expect(finished.winnerId).toBeNull();
        expect(finished.finalPrice).toBeNull();
      }
      // Cannot withdraw once ended or place new bids
      expect(withdrawBid(finished, 'player')).toBe(finished);
      expect(placeBid(finished, 'player', finished.nextMinimumBid)).toBe(finished);
    }

    // Explicit countdown expiration test when multiple active bidders remain
    let timerState = createAuction(parcels[1], {
      playerCash: 1_000,
      durationSeconds: 10,
      seed: 33,
    });
    timerState = placeBid(timerState, 'player', 200);
    timerState = advanceAuction(timerState, 10, 33);
    expect(timerState.timeRemainingSeconds).toBe(0);
    expect(timerState.status).toBe('ended');
    expect(timerState.winnerId).toBe('player');
    expect(timerState.finalPrice).toBe(200);
  });

  it('enforces rivalBidCooldownSeconds (2.5s) in advanceAuction while remaining deterministic', () => {
    const parcel = generateCaldera7Parcels(77)[0];
    // Single rival with large valuation so we can observe cooldown gating cleanly
    let state = createAuction(parcel, {
      playerCash: 1_000,
      rivalBudgets: [900],
      rivals: [RIVAL_COMPANIES[1]],
      seed: 77,
    });

    // Advance in 1s ticks until the rival places its first bid
    let bidCountAfterFirst = 0;
    for (let step = 0; step < 20; step += 1) {
      state = advanceAuction(state, 1, 77);
      if ((state.bidHistory?.length ?? 0) > 0) {
        bidCountAfterFirst = state.bidHistory!.length;
        break;
      }
    }
    expect(bidCountAfterFirst).toBe(1);
    const rivalId = RIVAL_COMPANIES[1].id;
    expect(state.rivalCooldowns?.[rivalId]).toBe(SIMULATION_DEFAULTS.rivalBidCooldownSeconds);
    expect(state.lastBidAtRemainingSeconds).toBe(state.timeRemainingSeconds);

    // Outbid the rival as player so the rival would want to counter-bid
    state = placeBid(state, 'player', state.nextMinimumBid);
    const countAfterPlayerBid = state.bidHistory!.length;

    // Tick 1s -> cooldown drops by 1s; rival MUST NOT bid while cooldown > 0
    const cdStart = SIMULATION_DEFAULTS.rivalBidCooldownSeconds;
    state = advanceAuction(state, 1, 77);
    expect(state.rivalCooldowns?.[rivalId]).toBeCloseTo(cdStart - 1, 5);
    expect(state.bidHistory).toHaveLength(countAfterPlayerBid);

    // Tick (cdStart - 1.5)s -> cooldown drops to 0.5; rival STILL MUST NOT bid
    state = advanceAuction(state, cdStart - 1.5, 77);
    expect(state.rivalCooldowns?.[rivalId]).toBeCloseTo(0.5, 5);
    expect(state.bidHistory).toHaveLength(countAfterPlayerBid);

    // Tick 0.5s -> cooldown reaches 0; now rival can consider bidding again
    state = advanceAuction(state, 0.5, 77);
    expect(state.rivalCooldowns?.[rivalId]).toBeGreaterThanOrEqual(0);
    // Continue ticks to confirm calmer rival resumes bidding once cooldown <= 0
    for (let step = 0; step < 20; step += 1) {
      if (state.highBidder === rivalId) break;
      state = advanceAuction(state, 1, 77);
    }
    expect(state.highBidder).toBe(rivalId);
    expect(state.bidHistory!.length).toBeGreaterThan(countAfterPlayerBid);
  });

  it('enforces single-field active bid limit and 1-parcel-per-company in placeBidInAuctionSet, tickAuctions, and withdrawBidFromAuctionSet', () => {
    const parcels = generateCaldera7Parcels(21);
    let auctions = createAuctionSet(parcels, { playerCash: 1_000, seed: 21 });
    const [p1, p2, p3] = parcels.map((p) => p.id);

    // Player leads on p1; attempting a simultaneous bid on p2 is rejected
    auctions = placeBidInAuctionSet(auctions, p1, 'player', 100);
    expect(auctions[p1].highBidder).toBe('player');
    expect(placeBidInAuctionSet(auctions, p2, 'player', 100)).toBe(auctions);
    expect(auctions[p2].highBidder).toBeNull();
    expect(getCommittedAmount(auctions, 'player')).toBe(100);

    // Withdraw all 3 rivals from p1 so player immediately wins p1 via withdrawBidFromAuctionSet
    auctions = withdrawBidFromAuctionSet(auctions, p1, 'rival-1');
    auctions = withdrawBidFromAuctionSet(auctions, p1, 'rival-2');
    auctions = withdrawBidFromAuctionSet(auctions, p1, 'rival-3');

    expect(auctions[p1].status).toBe('ended');
    expect(auctions[p1].winnerId).toBe('player');
    expect(auctions[p1].finalPrice).toBe(100);

    // Player is automatically withdrawn from p2 & p3
    expect(auctions[p2].withdrawnBidders).toContain('player');
    expect(auctions[p2].activeBidders).not.toContain('player');
    expect(auctions[p2].highBidder).toBeNull();
    expect(auctions[p3].withdrawnBidders).toContain('player');
    expect(getCommittedAmount(auctions, 'player')).toBe(100);
    expect(getAvailableCash(auctions, 1_000, 'player')).toBe(900);

    // New bid from player on p3 is rejected because player already won 1 parcel
    const rejected = placeBidInAuctionSet(auctions, p3, 'player', auctions[p3].nextMinimumBid);
    expect(rejected).toBe(auctions);

    // Running tickAuctions until all parcels settle never gives any company > 1 parcel
    // AND never allows any bidder to lead > 1 open parcel simultaneously
    for (let step = 0; step < 80; step += 1) {
      auctions = tickAuctions(auctions, 1, 21);
      const openLeadsByBidder: Record<string, number> = {};
      for (const auc of Object.values(auctions)) {
        if (auc.status === 'open' && auc.highBidder) {
          openLeadsByBidder[auc.highBidder] = (openLeadsByBidder[auc.highBidder] ?? 0) + 1;
          expect(openLeadsByBidder[auc.highBidder]).toBe(1);
        }
      }
      if (Object.values(auctions).every((a) => a.status === 'ended')) break;
    }

    const winCounts: Record<string, number> = {};
    for (const auc of Object.values(auctions)) {
      if (auc.winnerId) {
        winCounts[auc.winnerId] = (winCounts[auc.winnerId] ?? 0) + 1;
      }
    }
    for (const count of Object.values(winCounts)) {
      expect(count).toBeLessThanOrEqual(SIMULATION_DEFAULTS.maxParcelsPerCompany);
    }
  });

  it('finalizeCompanyParcelAssignments gives player and all 3 rivals 1 parcel each and closes surplus parcels', () => {
    const parcels = generateCaldera7Parcels(55);
    let auctions = createAuctionSet(parcels, { playerCash: 1_000, seed: 55 });
    const p1 = parcels[0].id;

    // Player bids on p1 and wins p1 cleanly
    auctions = placeBidInAuctionSet(auctions, p1, 'player', 120);
    auctions = withdrawBidFromAuctionSet(auctions, p1, 'rival-1');
    auctions = withdrawBidFromAuctionSet(auctions, p1, 'rival-2');
    auctions = withdrawBidFromAuctionSet(auctions, p1, 'rival-3');
    expect(auctions[p1].status).toBe('ended');
    expect(auctions[p1].winnerId).toBe('player');

    // Finalize immediately once player wins 1 parcel
    const finalizedA = finalizeCompanyParcelAssignments(auctions, parcels, 55);
    const finalizedB = finalizeCompanyParcelAssignments(auctions, parcels, 55);
    expect(finalizedA).toEqual(finalizedB);

    const winners: string[] = [];
    const unassigned: string[] = [];
    for (const parcel of parcels) {
      const state = finalizedA[parcel.id];
      expect(state.status).toBe('ended');
      if (state.winnerId) {
        winners.push(state.winnerId);
        expect(state.finalPrice).toBe(state.currentBid);
      } else {
        unassigned.push(parcel.id);
        expect(state.winnerId).toBeNull();
        expect(state.finalPrice).toBeNull();
      }
    }

    // All 4 companies (player + 3 rivals) finish with 1 parcel each; 20 surplus parcels unassigned
    expect(winners).toHaveLength(4);
    expect(winners).toEqual(expect.arrayContaining(['player', 'rival-1', 'rival-2', 'rival-3']));
    expect(new Set(winners).size).toBe(4);
    expect(unassigned).toHaveLength(20);
    expect(finalizedA[p1].assignedParcelByCompany?.player).toBe(p1);
    expect(Object.keys(finalizedA[p1].assignedParcelByCompany ?? {})).toHaveLength(4);
  });

  it('skips alreadyDrilled sectors and leaves uncontested cheap fields across 24 parcels', () => {
    const baseParcels = generateCaldera7Parcels(88);
    const parcelsWithDrilled = baseParcels.map((p, idx) =>
      idx === 0 || idx === 5
        ? {
            ...p,
            alreadyDrilled: true,
            previousRoundInfo: {
              cellIndex: idx,
              col: idx % 6,
              row: Math.floor(idx / 6),
              roundDrilled: 1,
              drilledBy: idx === 0 ? ('player' as const) : ('rival' as const),
              lavaFieldCount: 7,
              potentialCredits: 2_600,
              earnedCredits: idx === 0 ? 2_800 : undefined,
            },
          }
        : p,
    );

    let auctions = createAuctionSet(parcelsWithDrilled, { playerCash: 1_000, seed: 88 });
    expect(auctions[parcelsWithDrilled[0].id].status).toBe('ended');
    expect(auctions[parcelsWithDrilled[0].id].winnerId).toBeNull();
    expect(auctions[parcelsWithDrilled[5].id].status).toBe('ended');

    // Run 30s of calmer ticks across all 24 parcels: plenty of open parcels stay cheap/uncontested
    for (let t = 0; t < 30; t += 1) {
      auctions = tickAuctions(auctions, 1, 88);
    }
    const lowCostOpen = parcelsWithDrilled.filter(
      (p) => !p.alreadyDrilled && auctions[p.id].status === 'open' && auctions[p.id].currentBid <= 45,
    );
    expect(lowCostOpen.length).toBeGreaterThanOrEqual(10);

    // Finalizing ignores alreadyDrilled slots
    const finalized = finalizeCompanyParcelAssignments(auctions, parcelsWithDrilled, 88);
    expect(finalized[parcelsWithDrilled[0].id].winnerId).toBeNull();
    expect(finalized[parcelsWithDrilled[5].id].winnerId).toBeNull();
  });

  it('prevents rivals from simultaneously leading 2 open parcels during tickAuctions and restores eligibility once outbid', () => {
    const parcels = generateCaldera7Parcels(33).slice(0, 4);
    let auctions = createAuctionSet(parcels, { playerCash: 1_000, seed: 33 });
    const [p1, p2] = parcels.map((p) => p.id);

    // Rival-1 is leading on p1; cannot simultaneously bid on p2 via placeBidInAuctionSet or tickAuctions
    auctions = placeBidInAuctionSet(auctions, p1, 'rival-1', 50);
    expect(getLeadingOpenParcelIdForBidder(auctions, 'rival-1')).toBe(p1);
    expect(placeBidInAuctionSet(auctions, p2, 'rival-1', 50)).toBe(auctions);

    // Tick only p1 and p2 (close p3/p4 so test focuses on p1/p2 competition)
    auctions = {
      ...auctions,
      [parcels[2].id]: { ...auctions[parcels[2].id], status: 'ended', winnerId: null, finalPrice: null },
      [parcels[3].id]: { ...auctions[parcels[3].id], status: 'ended', winnerId: null, finalPrice: null },
    };

    for (let step = 0; step < 15; step += 1) {
      auctions = tickAuctions(auctions, 1, 33);
      const openLeaders = new Set<string>();
      for (const auc of Object.values(auctions)) {
        if (auc.status === 'open' && auc.highBidder) {
          expect(openLeaders.has(auc.highBidder)).toBe(false);
          openLeaders.add(auc.highBidder);
        }
      }
    }

    // Outbid rival-1 on p1 as player -> rival-1 regains eligibility to lead another open parcel (e.g. p2)
    if (auctions[p1].status === 'open' && auctions[p1].highBidder === 'rival-1') {
      auctions = placeBidInAuctionSet(auctions, p1, 'player', auctions[p1].nextMinimumBid);
    }
    expect(getLeadingOpenParcelIdForBidder(auctions, 'rival-1')).not.toBe(p1);
    if (auctions[p2].status === 'open' && auctions[p2].highBidder !== 'rival-1') {
      const rebid = placeBidInAuctionSet(auctions, p2, 'rival-1', auctions[p2].nextMinimumBid);
      expect(rebid).not.toBe(auctions);
      expect(getLeadingOpenParcelIdForBidder(rebid, 'rival-1')).toBe(p2);
    }
  });
});
