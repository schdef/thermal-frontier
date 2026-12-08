import { describe, expect, it } from 'vitest';
import { addTestCredits as addTestCreditsFromIndex } from '../../src/game';
import {
  addTestCredits,
  advanceAuctionTime,
  advanceOperation,
  completeSession,
  confirmDrillPath,
  continueGame,
  createRoundSession,
  deployEchoScanCar,
  dispatchScanCar,
  performSurfaceScanAt,
  proceedToOperations,
  proceedToSurvey,
  purchaseDrillSpeedUpgrade,
  purchaseSurvey,
  relocateDrillRig,
  resetGame,
  retryAuction,
  selectParcel,
  sellStoredTherm,
  setMarketVehicleAllocation,
  settleSession,
  startLiveWellDrilling,
  startLiveWellReaming,
  startNewGame,
  startOperation,
  submitBid,
  tickSession,
} from '../../src/game/session';

describe('playable round session', () => {
  it('creates 24 deterministic parcels with 3 rival companies and switches selected auction', () => {
    const session = createRoundSession(42);
    expect(session.parcels).toHaveLength(24);
    expect(Object.keys(session.auctions)).toHaveLength(24);
    expect(session.auction.rivals).toHaveLength(3);

    const next = selectParcel(session, session.parcels[2].id);
    expect(next.auction.parcelId).toBe(session.parcels[2].id);
    expect(next.selectedParcelId).toBe(session.parcels[2].id);
  });

  it('tracks multi-parcel escrow, awards won parcel, charges surveys, and guards unaffordable purchases', () => {
    let session = createRoundSession(42, 1_000);
    session = submitBid(session, session.auction.nextMinimumBid);
    expect(session.auction.committedByBidder?.player).toBe(35);

    // Single-field active bid limit: bidding on another open parcel while leading is blocked with notice
    const blockedSecondBid = submitBid(
      session,
      session.auctions[session.parcels[1].id].nextMinimumBid,
      session.parcels[1].id,
    );
    expect(blockedSecondBid.notice).toBe(
      'You already have an active bid on another parcel — wait to be outbid or withdraw first.',
    );
    expect(blockedSecondBid.auctions[session.parcels[1].id].highBidder).toBeNull();

    // Force player win on selected parcel
    session = {
      ...session,
      auction: {
        ...session.auction,
        activeBidders: ['player'],
        status: 'ended',
        highBidder: 'player',
        winnerId: 'player',
        finalPrice: session.auction.currentBid,
      },
    };
    session = submitBid(session, session.auction.currentBid);
    expect(session.phase).toBe('survey');
    expect(session.ownedParcelIds).toEqual([session.parcels[0].id]);
    expect(session.ownedParcelId).toBe(session.parcels[0].id);
    expect(session.costs.land).toBe(35);
    expect(session.ledger.some((e) => e.category === 'land' && e.amount === 35)).toBe(true);

    // 1-parcel-per-company: all 4 operators received 1 distinct parcel, surplus closed
    expect(Object.keys(session.assignedParcelByCompany ?? {})).toHaveLength(4);
    expect(session.assignedParcelByCompany?.player).toBe(session.parcels[0].id);
    expect(session.companyParcels?.player).toEqual([session.parcels[0].id]);
    expect(Object.values(session.auctions).every((a) => a.status === 'ended')).toBe(true);

    // Guard against bidding again once 1 parcel is already owned (even if still in auction phase)
    const blockedBid = submitBid({ ...session, phase: 'auction' }, 100, session.parcels[1].id);
    expect(blockedBid.notice).toBe('You already secured your parcel for this round.');
    expect(blockedBid.cash).toBe(session.cash);

    const scanned = performSurfaceScanAt(session, { x: 40, y: 40 });
    expect(scanned.costs.survey).toBe(30);
    expect(scanned.surveys).toHaveLength(1);

    const scanner = purchaseSurvey(scanned, 'surface-scanner');
    expect(scanner.costs.survey).toBe(70);
    expect(purchaseSurvey({ ...scanner, cash: 0 }, 'deep-probe').notice).toContain('budget');
  });

  it('handles all 6 auctions closing without a player win and allows retrying', () => {
    let session = createRoundSession(42, 1_000);
    session = advanceAuctionTime(session, 65);
    expect(session.phase).toBe('auction');
    expect(session.ownedParcelIds).toHaveLength(0);
    expect(session.notice).toContain('Retry');

    const retried = retryAuction(session);
    expect(Object.values(retried.auctions).every((a) => a.status === 'open')).toBe(true);
  });

  it('drills into a finite reservoir, updates buffer/export, reconciles ledger, and settles', () => {
    let session = createRoundSession(42, 10_000);
    const parcel = session.parcels[0];
    session = {
      ...session,
      phase: 'drill',
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
      cash: 10_000,
    };
    const path = [{ x: parcel.reservoirs[0].center.x, y: 18 }, parcel.reservoirs[0].center];
    session = confirmDrillPath(session, path);
    expect(session.phase).toBe('operate');

    session = setMarketVehicleAllocation(session, 'west', 1);
    session = startOperation(session);
    const operated = advanceOperation(session, 60, 1);
    expect(operated.remainingHeat).toBeLessThan(operated.startingHeat);
    expect(operated.powerGeneratedMWh).toBeGreaterThan(0);

    // Test manual buffer sale if any storage remains
    const withBuffer = { ...operated, storageTherm: 50, plant: { ...operated.plant, storageTankTH: 50 } };
    const sold = sellStoredTherm(withBuffer, 50);
    expect(sold.salesRevenue).toBeGreaterThan(operated.salesRevenue);
    expect(settleSession(sold).profit).toBeTypeOf('number');

    const completed = completeSession(sold);
    expect(completed.phase).toBe('settled');
    expect(completed.ledger.some((e) => e.category === 'sale')).toBe(true);
  });

  it('supports startNewGame, continueGame, resetGame, and proceedToSurvey', () => {
    const fresh = startNewGame(77);
    expect(fresh.phase).toBe('planet');
    expect(fresh.planetId).toBe('zephyr-7');

    const resumed = continueGame({ ...fresh, phase: 'survey', ownedParcelId: fresh.parcels[0].id, ownedParcelIds: [fresh.parcels[0].id] });
    expect(resumed.notice).toContain('Resumed Zephyr-7');

    const reset = resetGame(88);
    expect(reset.seed).toBe(88);
    expect(reset.phase).toBe('planet');

    const blockedSurvey = proceedToSurvey(createRoundSession(42, 1_000));
    expect(blockedSurvey.phase).toBe('auction');
  });

  it('deploys Scan Car echo scan and purchases drill speed upgrades with exact ledger & settlement totals', () => {
    let session = createRoundSession(42, 1_000);
    const parcel = session.parcels[0];
    session = {
      ...session,
      phase: 'drill',
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
      cash: 600,
    };

    session = deployEchoScanCar(session, parcel.reservoirs[0].center.x);
    expect(session.echoScans).toHaveLength(1);
    expect(session.cash).toBe(565);
    expect(session.costs.survey).toBe(35);
    expect(session.ledger.at(-1)?.category).toBe('survey');

    session = purchaseDrillSpeedUpgrade(session); // Lv 2 ($80)
    expect(session.drillSpeedLevel).toBe(2);
    expect(session.cash).toBe(485);
    expect(session.costs.upgrades).toBe(80);
    expect(session.ledger.at(-1)?.category).toBe('upgrades');

    session = purchaseDrillSpeedUpgrade(session); // Lv 3 ($160)
    expect(session.drillSpeedLevel).toBe(3);
    expect(session.cash).toBe(325);
    expect(session.costs.upgrades).toBe(240);

    // Lv 4 costs $260 -> succeeds ($65 left)
    session = purchaseDrillSpeedUpgrade(session);
    expect(session.drillSpeedLevel).toBe(4);
    expect(session.cash).toBe(65);
    expect(session.costs.upgrades).toBe(500);

    // Already max tier -> no charge
    const maxed = purchaseDrillSpeedUpgrade(session);
    expect(maxed.cash).toBe(65);

    const settled = settleSession(maxed);
    expect(settled.costs.survey).toBe(35);
    expect(settled.costs.upgrades).toBe(500);
    expect(settled.totalCosts).toBe(535);
  });

  it('dispatches live scan cars, runs progressive live & branched drilling, and enters unified operations', () => {
    let session = createRoundSession(42, 3_000);
    const parcel = session.parcels[0];
    const blockedOps = proceedToOperations(session);
    expect(blockedOps.phase).toBe('auction');

    session = {
      ...session,
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
      phase: 'survey',
    };
    session = proceedToOperations(session);
    expect(session.phase).toBe('operate');
    expect(session.plant.operatingState).toBe('running');

    // Dispatch first Scan Car to drop-off point -> costs €150, queues 4-6 random scans around drop-off
    const res1 = parcel.reservoirs[0];
    session = dispatchScanCar(session, res1.center.x);
    expect(session.plant.scanCars).toHaveLength(1);
    expect(session.costs.survey).toBe(150);
    expect(session.ledger.at(-1)?.category).toBe('survey');
    const plannedStops = 1 + (session.plant.scanCars[0].pendingScanTargets?.length ?? 0);
    expect(plannedStops).toBeGreaterThanOrEqual(4);
    expect(plannedStops).toBeLessThanOrEqual(6);

    // Advance enough ticks for car to finish all 4-6 random sweeps and disappear from surface
    for (let i = 0; i < 160; i++) {
      session = tickSession(session, 0.25);
    }
    expect(session.plant.scanCars).toHaveLength(0);
    expect(session.scanCars).toHaveLength(0);
    expect((session.echoScans ?? []).length).toBe(plannedStops);
    const uniqueScanPositions = new Set((session.echoScans ?? []).map((s) => s.scanX));
    expect(uniqueScanPositions.size).toBeGreaterThanOrEqual(4);

    // Every Scan Car deployment always costs €150, and multiple concurrent cars can be bought
    const cashBeforeMulti = session.cash;
    session = dispatchScanCar(session, 25);
    expect(session.cash).toBe(cashBeforeMulti - 150);
    expect(session.plant.scanCars).toHaveLength(1);
    expect(session.plant.scanCars[0].state).toBe('driving');

    session = dispatchScanCar(session, 75);
    expect(session.cash).toBe(cashBeforeMulti - 300);
    expect(session.plant.scanCars).toHaveLength(2);

    // Start live drilling well from rig anchor; starting point persists at last drilled surface X
    session = startLiveWellDrilling(session, [
      { x: res1.center.x, y: 18 },
      { x: res1.center.x, y: res1.center.y },
    ]);
    expect(session.wells).toHaveLength(1);
    expect(session.wells[0].status).toBe('drilling');
    expect(session.wells[0].drillProgress01).toBe(0);
    expect(session.costs.drilling).toBeGreaterThan(0);
    expect(session.plant.rigX).toBe(res1.center.x);
    expect(session.drillPath[0].x).toBe(res1.center.x);

    // Tick until live well finishes drilling
    for (let i = 0; i < 120 && session.wells[0].status === 'drilling'; i++) {
      session = tickSession(session, 0.25);
    }
    expect(session.wells[0].status).toBe('active');
    expect(session.wells[0].drillProgress01).toBe(1);
    expect(session.discoveredReservoirIds).toContain(res1.id);

    // Start a mid-pipe branched live well off well-01
    const midY = Math.round((18 + res1.center.y) / 2);
    const res2 = parcel.reservoirs[1] ?? { ...res1, center: { x: Math.min(90, res1.center.x + 15), y: 70 } };
    session = startLiveWellDrilling(session, [
      { x: res1.center.x + 1, y: midY },
      { x: res2.center.x, y: res2.center.y },
    ]);
    expect(session.wells).toHaveLength(2);
    expect(session.wells[1].status).toBe('drilling');
    expect(session.wells[1].parentWellId).toBe(session.wells[0].id);
    expect(session.wells[1].branchFromPoint).toBeDefined();
  });

  it('adds +$1,000 testing credits via addTestCredits without inflating sales revenue or profit', () => {
    expect(addTestCreditsFromIndex).toBe(addTestCredits);

    const base = createRoundSession(42, 1_000);
    const granted = addTestCredits(base);

    expect(granted.cash).toBe(2_000);
    expect(granted.startingCash).toBe(2_000);
    expect(granted.salesRevenue).toBe(0);
    expect(granted.notice).toBe('Testing grant: +€1,000 credits added.');
    expect(granted.auction.playerBudget).toBe(2_000);

    const grantEntries = granted.ledger.filter((e) => e.category === 'grant');
    expect(grantEntries).toHaveLength(1);
    expect(grantEntries[0].kind).toBe('revenue');
    expect(grantEntries[0].amount).toBe(1_000);
    expect(grantEntries[0].balanceAfter).toBe(2_000);

    const settled = settleSession(granted);
    expect(settled.revenue).toBe(0);
    expect(settled.totalCosts).toBe(0);
    expect(settled.profit).toBe(0);

    // Even if a grant ledger entry exists alongside real costs/sales, settlement ignores 'grant'
    const withRealSurvey = purchaseSurvey(
      {
        ...granted,
        phase: 'survey',
        ownedParcelId: granted.parcels[0].id,
        ownedParcelIds: [granted.parcels[0].id],
      },
      'surface-scanner',
    );
    const settledAfterCost = settleSession(withRealSurvey);
    expect(settledAfterCost.revenue).toBe(0);
    expect(settledAfterCost.totalCosts).toBe(40);
    expect(settledAfterCost.profit).toBe(-40);

    // Non-positive or non-finite amounts are ignored
    expect(addTestCredits(granted, 0)).toBe(granted);
    expect(addTestCredits(granted, -500)).toBe(granted);
    expect(addTestCredits(granted, Number.NaN)).toBe(granted);
  });

  it('keeps a single persistent drill starting point and charges $250 to relocate it', () => {
    const session = createRoundSession(42, 1_000, { initialPhase: 'operate' });
    const ownedId = session.parcels[0].id;
    const ready = {
      ...session,
      ownedParcelId: ownedId,
      ownedParcelIds: [ownedId],
      selectedParcelId: ownedId,
    };

    expect(ready.plant.rigX).toBe(50);

    // Relocating to same X does not charge
    const sameSpot = relocateDrillRig(ready, 50);
    expect(sameSpot.cash).toBe(1_000);
    expect(sameSpot.plant.rigX).toBe(50);

    // Relocating to X=24 charges $250 and logs drilling cost
    const moved = relocateDrillRig(ready, 24);
    expect(moved.cash).toBe(750);
    expect(moved.plant.rigX).toBe(24);
    expect(moved.drillPath[0].x).toBe(24);
    expect(moved.costs.drilling).toBe(250);
    expect(moved.ledger.at(-1)).toMatchObject({
      kind: 'cost',
      category: 'drilling',
      amount: 250,
    });

    // Rejects relocation if cash < €250
    const broke = relocateDrillRig({ ...moved, cash: 200 }, 76);
    expect(broke.cash).toBe(200);
    expect(broke.plant.rigX).toBe(24);
    expect(broke.notice).toContain('€250');
  });

  it('awards a $1,000 or $2,000 diamond bonus into cash, revenue, and ledger upon live drilling completion', () => {
    let session = createRoundSession(42, 2_000, { initialPhase: 'operate' });
    const ownedParcel = session.parcels[0];
    const diamond = (ownedParcel.minerals ?? []).find((m) => m.type === 'diamond')!;
    expect(diamond).toBeDefined();
    expect(diamond.bonusCash === 1_000 || diamond.bonusCash === 2_000).toBe(true);

    session = {
      ...session,
      ownedParcelId: ownedParcel.id,
      ownedParcelIds: [ownedParcel.id],
      selectedParcelId: ownedParcel.id,
    };

    const spudded = startLiveWellDrilling(session, [
      { x: 50, y: 18 },
      { x: diamond.position.x, y: Math.min(95, diamond.position.y + 4) },
    ]);
    const cashRightAfterSpud = spudded.cash;
    const bonusAmount = diamond.bonusCash!;

    // Tick until well completes drilling (even if faults exist, try non-blocked shallow drill if needed)
    let sim = spudded;
    if (sim.wells[0].status === 'blocked') {
      // Branch/bypass near diamond directly if random seed placed a critical fault in straight path
      sim = startLiveWellDrilling(
        {
          ...session,
          parcels: session.parcels.map((p) =>
            p.id === ownedParcel.id ? { ...p, faults: [] } : p,
          ),
        },
        [
          { x: 50, y: 18 },
          { x: diamond.position.x, y: Math.min(95, diamond.position.y + 4) },
        ],
      );
    }
    const startCashAfterDrill = sim.cash;

    for (let i = 0; i < 160 && sim.wells[0]?.status === 'drilling'; i += 1) {
      sim = tickSession(sim, 0.25);
    }
    expect(sim.wells[0].status).not.toBe('drilling');
    expect(sim.cash).toBeGreaterThanOrEqual(startCashAfterDrill + bonusAmount - 15);
    expect(sim.salesRevenue).toBeGreaterThanOrEqual(bonusAmount);
    expect(sim.plant.totalExportRevenue).toBeGreaterThanOrEqual(bonusAmount);
    expect(
      sim.ledger.some(
        (entry) => entry.kind === 'revenue' && entry.category === 'sale' && entry.amount === bonusAmount,
      ),
    ).toBe(true);
    expect(cashRightAfterSpud).toBeGreaterThan(0);
  });

  it('credits remaining-time finish bonus (100/min) in completeSession, records ledger entry, and guards against double-crediting', () => {
    const base = createRoundSession(42, 1_000, { initialPhase: 'operate' });
    const parcel = base.parcels[0];
    const ready = {
      ...base,
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
      salesRevenue: 400,
      costs: { land: 200, survey: 0, drilling: 0, pipes: 0, upgrades: 0, operating: 0 },
      cash: 1_200,
      plant: {
        ...base.plant,
        totalExportRevenue: 400,
        roundTimeRemainingSeconds: 180, // 3:00 remaining -> +300 credits
      },
    };

    const settled = completeSession(ready);
    expect(settled.phase).toBe('settled');
    expect(settled.settlement?.revenue).toBe(400);
    expect(settled.settlement?.timeBonus).toBe(300);
    expect(settled.settlement?.remainingTimeSeconds).toBe(180);
    expect(settled.settlement?.profit).toBe(500); // 400 + 300 - 200
    expect(settled.cash).toBe(1_500); // 1200 + 300

    const bonusEntries = settled.ledger.filter(
      (entry) =>
        entry.kind === 'revenue' &&
        entry.category === 'grant' &&
        entry.detail.includes('Early finish time bonus'),
    );
    expect(bonusEntries).toHaveLength(1);
    expect(bonusEntries[0].amount).toBe(300);
    expect(bonusEntries[0].balanceAfter).toBe(1_500);

    // Calling completeSession again is idempotent (no double-crediting)
    const doubleSettled = completeSession(settled);
    expect(doubleSettled).toBe(settled);
    expect(doubleSettled.cash).toBe(1_500);

    // Zero remaining seconds yields zero time bonus and no bonus ledger entry
    const zeroTime = completeSession({
      ...ready,
      plant: {
        ...ready.plant,
        roundTimeRemainingSeconds: 0,
      },
    });
    expect(zeroTime.settlement?.timeBonus).toBeUndefined();
    expect(zeroTime.settlement?.profit).toBe(200);
    expect(zeroTime.cash).toBe(1_200);
    expect(
      zeroTime.ledger.some((entry) => entry.detail.includes('Early finish time bonus')),
    ).toBe(false);
  });

  it('starts live wide-bore reaming with budget/double-ream guards and completes via advanceOperation', () => {
    let session = createRoundSession(42, 5_000, { initialPhase: 'drill' });
    const parcel = session.parcels[0];
    const reservoir = parcel.reservoirs[0];
    session = {
      ...session,
      ownedParcelId: parcel.id,
      ownedParcelIds: [parcel.id],
    };

    // Drill a live well to completion first
    session = startLiveWellDrilling(session, [
      { x: reservoir.center.x, y: 18 },
      { x: reservoir.center.x, y: reservoir.center.y + 4 },
    ]);
    for (let i = 0; i < 80 && session.wells[0]?.status === 'drilling'; i += 1) {
      session = tickSession(session, 0.25);
    }
    const baseWell = session.wells[0];
    expect(baseWell.status).toBe('active');
    const baseFlow = baseWell.flowContribution;

    // Insufficient cash guard
    const broke = startLiveWellReaming({ ...session, cash: 5 }, baseWell.id, 0.1, 0.9);
    expect(broke.wells[0].activeReam).toBeUndefined();
    expect(broke.notice).toContain('Insufficient');

    // Start valid wide-bore reaming job
    const cashBefore = session.cash;
    const drillCostBefore = session.costs.drilling;
    const reaming = startLiveWellReaming(session, baseWell.id, 0.1, 0.9);
    expect(reaming.phase).toBe('operate');
    expect(reaming.wells[0].activeReam).toBeDefined();
    expect(reaming.wells[0].activeReam?.progress01).toBe(0);
    const reamCost = reaming.wells[0].activeReam!.cost;
    expect(reamCost).toBeGreaterThanOrEqual(25);
    expect(reaming.cash).toBe(cashBefore - reamCost);
    expect(reaming.costs.drilling).toBe(drillCostBefore + reamCost);
    expect(
      reaming.ledger.some(
        (entry) =>
          entry.kind === 'cost' &&
          entry.category === 'drilling' &&
          entry.amount === reamCost &&
          entry.detail === `Started reaming wide bore on ${baseWell.name}`,
      ),
    ).toBe(true);

    // Double-ream prevention while activeReam is in progress
    const doubleReam = startLiveWellReaming(reaming, baseWell.id, 0.0, 0.2);
    expect(doubleReam.cash).toBe(reaming.cash);
    expect(doubleReam.notice).toContain('already being reamed');

    // Complete via advanceOperation
    const duration = reaming.wells[0].activeReam!.durationSeconds;
    const completed = advanceOperation(reaming, duration + 1, 1);
    const widenedWell = completed.wells[0];
    expect(widenedWell.activeReam).toBeUndefined();
    expect(widenedWell.wideSpans).toEqual([{ start01: 0.1, end01: 0.9 }]);
    expect(widenedWell.wideFlowMultiplier).toBe(1.52);
    expect(widenedWell.flowContribution).toBe(Math.round(baseFlow * 1.52 * 100) / 100);
  });
});
